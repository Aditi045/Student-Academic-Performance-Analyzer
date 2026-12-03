/**
 * Authentication Controller
 * Phase 6: Authentication & Role-Based Access Control (RBAC)
 *
 * Endpoints:
 * - POST /api/auth/login            : Authenticate user & issue signed JWT
 * - GET  /api/auth/me               : Retrieve current authenticated user profile
 * - POST /api/auth/logout           : Invalidate current and all past tokens
 * - POST /api/auth/change-password  : Update password and atomically rotate token version
 */

const { pool } = require('../config/db');
const { getMongoStatus, mongoose } = require('../config/mongodb');
const {
  hashPassword,
  comparePassword,
  generateToken,
  GENERIC_AUTH_ERROR_MESSAGE
} = require('../utils/authUtils');

/**
 * Authenticates user credentials and returns a signed JWT.
 * POST /api/auth/login
 */
const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    // 1. Validate required fields
    if (!email || !password || typeof email !== 'string' || typeof password !== 'string') {
      return res.status(400).json({
        success: false,
        message: 'Email and password are required.'
      });
    }

    // 2. Normalize email
    const normalizedEmail = email.trim().toLowerCase();

    // 3. Authoritative user lookup via parameterized SQL
    const [userRows] = await pool.query(
      `SELECT user_id, email, password_hash, role, student_id, is_active, token_version 
       FROM users 
       WHERE email = ?`,
      [normalizedEmail]
    );

    // 4. Constant generic response if user is not found (prevents user enumeration)
    if (userRows.length === 0) {
      if (req.loginRateLimiter) {
        req.loginRateLimiter.recordFailedAttempt();
      }
      return res.status(401).json({
        success: false,
        message: GENERIC_AUTH_ERROR_MESSAGE
      });
    }

    const user = userRows[0];

    // 5. Verify password hash using bcryptjs
    const isPasswordValid = await comparePassword(password, user.password_hash);
    if (!isPasswordValid) {
      if (req.loginRateLimiter) {
        req.loginRateLimiter.recordFailedAttempt();
      }
      return res.status(401).json({
        success: false,
        message: GENERIC_AUTH_ERROR_MESSAGE
      });
    }

    // 6. Account status verification (reject deactivated accounts)
    if (!user.is_active) {
      if (req.loginRateLimiter) {
        req.loginRateLimiter.recordFailedAttempt();
      }
      return res.status(401).json({
        success: false,
        message: 'Account is deactivated. Please contact an administrator.'
      });
    }

    // 7. Role & Profile Consistency Verification
    let teacherId = null;

    if (user.role === 'Admin') {
      // Admin accounts must never be linked to a student academic profile
      if (user.student_id !== null) {
        return res.status(401).json({
          success: false,
          message: 'Authentication failed. Inconsistent Admin account profile.'
        });
      }
    } else if (user.role === 'Student') {
      // Student accounts must have a valid non-null student_id
      if (!user.student_id) {
        return res.status(401).json({
          success: false,
          message: 'Authentication failed. Student account is not linked to a student profile.'
        });
      }

      // Verify student profile exists and is active in students table
      const [studentRows] = await pool.query(
        'SELECT student_id, status FROM students WHERE student_id = ?',
        [user.student_id]
      );

      if (studentRows.length === 0) {
        return res.status(401).json({
          success: false,
          message: 'Authentication failed. Linked student profile was not found.'
        });
      }

      const stu = studentRows[0];
      if (stu.status !== 'Active') {
        return res.status(401).json({
          success: false,
          message: `Authentication failed. Linked student profile is ${stu.status.toLowerCase()}.`
        });
      }
    } else if (user.role === 'Teacher') {
      // Teacher accounts must have a linked faculty profile in teachers table
      const [teacherRows] = await pool.query(
        'SELECT teacher_id, teacher_code, department FROM teachers WHERE user_id = ?',
        [user.user_id]
      );

      if (teacherRows.length === 0) {
        return res.status(401).json({
          success: false,
          message: 'Authentication failed. Linked teacher profile was not found.'
        });
      }

      teacherId = teacherRows[0].teacher_id;
    } else {
      return res.status(401).json({
        success: false,
        message: 'Authentication failed. Unrecognized account role.'
      });
    }

    // 8. Generate JWT token with authoritative claims
    const token = generateToken({
      user_id: user.user_id,
      role: user.role,
      token_version: user.token_version
    });

    // 9. Update last_login timestamp in MySQL
    await pool.query(
      'UPDATE users SET last_login = CURRENT_TIMESTAMP WHERE user_id = ?',
      [user.user_id]
    );

    // 10. Reset rate-limiting counter on successful authentication
    if (req.loginRateLimiter) {
      req.loginRateLimiter.resetAttempts();
    }

    // 11. Return sanitized user profile and token (never expose password_hash)
    return res.status(200).json({
      success: true,
      message: 'Login successful.',
      token,
      user: {
        user_id: user.user_id,
        email: user.email,
        role: user.role,
        student_id: user.student_id,
        teacher_id: teacherId
      }
    });

  } catch (error) {
    console.error('[AUTH_CONTROLLER_LOGIN_ERROR] Database or unexpected error during login.');
    return res.status(500).json({
      success: false,
      message: 'Internal server error occurred during authentication.'
    });
  }
};

/**
 * Returns authenticated user's profile context.
 * GET /api/auth/me
 */
const getMe = async (req, res) => {
  try {
    // req.user is guaranteed to exist and be validated by authenticate middleware
    const { user_id, email, role, student_id, teacher_id, token_version, last_login, studentProfile, teacherProfile } = req.user;

    return res.status(200).json({
      success: true,
      user: {
        user_id,
        email,
        role,
        student_id,
        teacher_id,
        token_version,
        account_status: 'Active',
        last_login,
        profile: studentProfile || teacherProfile || null
      }
    });
  } catch (error) {
    console.error('[AUTH_CONTROLLER_GETME_ERROR] Error fetching user profile.');
    return res.status(500).json({
      success: false,
      message: 'Internal server error retrieving user profile.'
    });
  }
};

/**
 * Invalidates current and all past tokens by incrementing token_version.
 * POST /api/auth/logout
 */
const logout = async (req, res) => {
  try {
    const userId = req.user.user_id;

    // 1. Authoritative token revocation in MySQL
    await pool.query(
      'UPDATE users SET token_version = token_version + 1 WHERE user_id = ?',
      [userId]
    );

    // 2. Optional MongoDB audit logging (non-blocking, failure does not revert logout)
    try {
      const mongoStatus = getMongoStatus();
      if (mongoStatus.connected && mongoose.connection.readyState === 1) {
        await mongoose.connection.db.collection('audit_logs').insertOne({
          user_id: userId,
          role: req.user.role,
          event: 'USER_LOGOUT',
          timestamp: new Date(),
          ip: req.ip || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1'
        });
      }
    } catch (mongoError) {
      console.warn('[AUDIT_WARNING] Failed to write MongoDB logout audit event:', mongoError.message);
    }

    return res.status(200).json({
      success: true,
      message: 'Logged out successfully. All active sessions have been invalidated.'
    });

  } catch (error) {
    console.error('[AUTH_CONTROLLER_LOGOUT_ERROR] Error during logout.');
    return res.status(500).json({
      success: false,
      message: 'Internal server error occurred during logout.'
    });
  }
};

/**
 * Changes user password and atomically rotates token_version.
 * POST /api/auth/change-password
 */
const changePassword = async (req, res) => {
  try {
    const userId = req.user.user_id;
    const { current_password, new_password } = req.body;

    // 1. Validation
    if (!current_password || !new_password) {
      return res.status(400).json({
        success: false,
        message: 'Both current_password and new_password are required.'
      });
    }

    if (typeof new_password !== 'string' || new_password.length < 12) {
      return res.status(400).json({
        success: false,
        message: 'New password must be at least 12 characters long.'
      });
    }

    if (current_password === new_password) {
      return res.status(400).json({
        success: false,
        message: 'New password cannot be identical to the current password.'
      });
    }

    // 2. Fetch current password hash from MySQL
    const [userRows] = await pool.query(
      'SELECT password_hash FROM users WHERE user_id = ?',
      [userId]
    );

    if (userRows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'User account not found.'
      });
    }

    const currentHash = userRows[0].password_hash;

    // 3. Verify current password
    const isCurrentValid = await comparePassword(current_password, currentHash);
    if (!isCurrentValid) {
      return res.status(400).json({
        success: false,
        message: 'Current password is incorrect.'
      });
    }

    // 4. Hash new password with 12 rounds
    const newHash = await hashPassword(new_password);

    // 5. Atomically update password and increment token_version
    await pool.query(
      `UPDATE users 
       SET password_hash = ?, token_version = token_version + 1, updated_at = CURRENT_TIMESTAMP 
       WHERE user_id = ?`,
      [newHash, userId]
    );

    return res.status(200).json({
      success: true,
      message: 'Password changed successfully. All previous sessions have been invalidated. Please log in again.'
    });

  } catch (error) {
    console.error('[AUTH_CONTROLLER_CHANGE_PW_ERROR] Error updating password.');
    return res.status(500).json({
      success: false,
      message: 'Internal server error occurred while changing password.'
    });
  }
};

module.exports = {
  login,
  getMe,
  logout,
  changePassword
};
