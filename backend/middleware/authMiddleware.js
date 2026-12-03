/**
 * Authentication and Role-Based Access Control (RBAC) Middleware
 * Phase 6: Authentication & Security Foundation
 *
 * Capabilities:
 * - JWT Bearer token authentication & cryptographic signature validation
 * - Invalidation tracking via database `token_version` check
 * - Inactive account rejection
 * - Role-specific profile integrity validation:
 *     - Admin: strictly no student association
 *     - Student: non-null student_id verified against active student master
 *     - Teacher: validated teacher profile linked through teachers.user_id
 * - Role authorization enforcement (HTTP 403)
 * - Safe error handling with zero credential/token leakage
 */

const { pool } = require('../config/db');
const { verifyToken } = require('../utils/authUtils');
const { loginRateLimiter, LoginRateLimiter } = require('./loginRateLimiter');

/**
 * Authentication Middleware
 * Validates JWT, database token_version, user activity status, and profile integrity.
 * Attaches verified user context to req.user.
 */
async function authenticate(req, res, next) {
  try {
    const authHeader = req.headers.authorization;

    // 1. Validate presence of Authorization header
    if (!authHeader || typeof authHeader !== 'string') {
      return res.status(401).json({
        success: false,
        message: 'Authentication required. Authorization header is missing.'
      });
    }

    // 2. Validate Bearer scheme format
    const parts = authHeader.trim().split(/\s+/);
    if (parts.length !== 2 || parts[0] !== 'Bearer' || !parts[1]) {
      return res.status(401).json({
        success: false,
        message: 'Authentication failed. Malformed Authorization header. Expected format: Bearer <token>'
      });
    }

    const token = parts[1];

    // 3. Cryptographically verify JWT signature and expiration
    let decoded;
    try {
      decoded = verifyToken(token);
    } catch (jwtErr) {
      if (jwtErr.name === 'TokenExpiredError') {
        return res.status(401).json({
          success: false,
          message: 'Authentication failed. Token has expired. Please log in again.'
        });
      }
      return res.status(401).json({
        success: false,
        message: 'Authentication failed. Invalid token signature or payload.'
      });
    }

    const { user_id, role, token_version } = decoded;

    if (!user_id || !role || token_version === undefined || token_version === null) {
      return res.status(401).json({
        success: false,
        message: 'Authentication failed. Incomplete token payload.'
      });
    }

    // 4. Query authoritative user record from MySQL
    const [userRows] = await pool.query(
      `SELECT user_id, email, role, student_id, is_active, token_version, last_login 
       FROM users 
       WHERE user_id = ?`,
      [user_id]
    );

    if (userRows.length === 0) {
      return res.status(401).json({
        success: false,
        message: 'Authentication failed. User account does not exist.'
      });
    }

    const user = userRows[0];

    // 5. Reject inactive user accounts
    if (!user.is_active) {
      return res.status(401).json({
        success: false,
        message: 'Authentication failed. User account is deactivated.'
      });
    }

    // 6. Token revocation / invalidation check (token_version mismatch)
    if (Number(token_version) !== Number(user.token_version)) {
      return res.status(401).json({
        success: false,
        message: 'Authentication failed. Token has been revoked. Please log in again.'
      });
    }

    // 7. Reject role tampering (token role vs database role mismatch)
    if (role !== user.role) {
      return res.status(401).json({
        success: false,
        message: 'Authentication failed. User role does not match current profile.'
      });
    }

    // 8. Strict Role-Specific Profile Validation
    let studentProfile = null;
    let teacherProfile = null;
    let teacher_id = null;

    if (user.role === 'Admin') {
      // Admin accounts must never be linked to a student academic profile
      if (user.student_id !== null) {
        return res.status(401).json({
          success: false,
          message: 'Authentication failed. Inconsistent Admin account configuration.'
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

      // Verify student profile exists in students table and is Active
      const [studentRows] = await pool.query(
        `SELECT student_id, roll_number, first_name, last_name, email, status 
         FROM students 
         WHERE student_id = ?`,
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

      studentProfile = stu;
    } else if (user.role === 'Teacher') {
      // Teacher accounts must have a linked faculty profile in teachers table
      const [teacherRows] = await pool.query(
        `SELECT teacher_id, user_id, teacher_code, first_name, last_name, phone, department, designation 
         FROM teachers 
         WHERE user_id = ?`,
        [user.user_id]
      );

      if (teacherRows.length === 0) {
        return res.status(401).json({
          success: false,
          message: 'Authentication failed. Linked teacher profile was not found.'
        });
      }

      teacherProfile = teacherRows[0];
      teacher_id = teacherProfile.teacher_id;
    } else {
      return res.status(401).json({
        success: false,
        message: 'Authentication failed. Unrecognized user role.'
      });
    }

    // 9. Attach sanitized, authoritative user context to request
    req.user = {
      user_id: user.user_id,
      email: user.email,
      role: user.role,
      student_id: user.student_id,
      teacher_id,
      token_version: user.token_version,
      last_login: user.last_login,
      studentProfile,
      teacherProfile
    };

    next();
  } catch (error) {
    console.error('[AUTH_MIDDLEWARE_ERROR] Unexpected internal error during authentication.');
    return res.status(500).json({
      success: false,
      message: 'Internal server error occurred during authentication.'
    });
  }
}

/**
 * Role-Based Access Control (RBAC) Authorization Middleware
 * Verifies that the authenticated user possesses at least one of the allowed roles.
 *
 * @param  {...string} allowedRoles - e.g. 'Admin', 'Teacher', 'Student'
 * @returns {import('express').RequestHandler}
 */
function authorize(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({
        success: false,
        message: 'Authentication required. No user context found.'
      });
    }

    if (!allowedRoles.includes(req.user.role)) {
      return res.status(403).json({
        success: false,
        message: 'Forbidden: Insufficient permissions to access this resource.'
      });
    }

    next();
  };
}

module.exports = {
  authenticate,
  authorize,
  loginRateLimiter,
  LoginRateLimiter
};
