/**
 * Admin User Accounts & Role Assignment Controller
 * Phase 7.2 - Task 7
 *
 * Manages institutional login accounts in `users`, role assignment, profile linking
 * to `students` / `teachers`, account activation/deactivation with atomic `token_version`
 * revocation, and secure Admin-initiated password resets.
 *
 * Security Invariants:
 * - Never selects or returns `password_hash` or `token_version` in API responses.
 * - Uses existing `hashPassword` (bcryptjs, 12 rounds) from authUtils.
 * - Enforces single-role/single-profile linkage consistency.
 * - Protects against self-deactivation/self-demotion and last-active-Admin lockout.
 */

const { pool } = require('../config/db');
const { hashPassword } = require('../utils/authUtils');
const { getMongoStatus, mongoose } = require('../config/mongodb');

const SAFE_USER_SELECT = `
  SELECT
    u.user_id,
    u.email,
    u.role,
    u.student_id,
    u.is_active,
    u.last_login,
    u.created_at,
    u.updated_at,
    stu.roll_number AS student_roll_number,
    stu.first_name AS student_first_name,
    stu.last_name AS student_last_name,
    stu.status AS student_status,
    t.teacher_id,
    t.teacher_code,
    t.first_name AS teacher_first_name,
    t.last_name AS teacher_last_name,
    t.department AS teacher_department,
    t.designation AS teacher_designation,
    CASE
      WHEN u.role = 'Student' AND stu.student_id IS NOT NULL THEN CONCAT(stu.first_name, ' ', stu.last_name)
      WHEN u.role = 'Teacher' AND t.teacher_id IS NOT NULL THEN CONCAT(t.first_name, ' ', t.last_name)
      ELSE NULL
    END AS linked_profile_name,
    CASE
      WHEN u.role = 'Student' AND stu.student_id IS NOT NULL THEN stu.roll_number
      WHEN u.role = 'Teacher' AND t.teacher_id IS NOT NULL THEN t.teacher_code
      ELSE NULL
    END AS linked_profile_code,
    CASE
      WHEN u.role = 'Admin' THEN 1
      WHEN u.role = 'Student' AND stu.student_id IS NOT NULL THEN 1
      WHEN u.role = 'Teacher' AND t.teacher_id IS NOT NULL THEN 1
      ELSE 0
    END AS is_linked
  FROM users u
  LEFT JOIN students stu ON u.student_id = stu.student_id
  LEFT JOIN teachers t ON u.user_id = t.user_id
`;

function sanitizeUserRow(row) {
  if (!row) return null;
  return {
    user_id: row.user_id,
    email: row.email,
    role: row.role,
    student_id: row.student_id,
    teacher_id: row.teacher_id || null,
    is_active: Boolean(row.is_active),
    last_login: row.last_login,
    created_at: row.created_at,
    updated_at: row.updated_at,
    student_roll_number: row.student_roll_number || null,
    student_status: row.student_status || null,
    teacher_code: row.teacher_code || null,
    teacher_department: row.teacher_department || null,
    teacher_designation: row.teacher_designation || null,
    linked_profile_name: row.linked_profile_name || null,
    linked_profile_code: row.linked_profile_code || null,
    is_linked: Boolean(row.is_linked)
  };
}

async function writeAuditEvent(event, actorUserId, actorRole, targetUserId, details, req) {
  try {
    const mongoStatus = getMongoStatus();
    if (mongoStatus.connected && mongoose.connection.readyState === 1) {
      await mongoose.connection.db.collection('audit_logs').insertOne({
        event,
        actor_user_id: actorUserId,
        actor_role: actorRole,
        target_user_id: targetUserId,
        details,
        timestamp: new Date(),
        ip: req.ip || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1'
      });
    }
  } catch (err) {
    console.warn('[AUDIT_WARNING] Failed to persist user account audit event:', err.message);
  }
}

/**
 * @route   GET /api/users
 * @desc    List paginated user accounts with safe profile linkage and KPI stats
 * @access  Admin only
 */
const getAllUsers = async (req, res) => {
  try {
    const {
      search,
      role,
      status,
      linkage,
      sort = 'id-desc',
      page = 1,
      limit = 50
    } = req.query;

    const conditions = [];
    const params = [];

    if (role && role !== 'all' && ['Admin', 'Teacher', 'Student'].includes(role)) {
      conditions.push('u.role = ?');
      params.push(role);
    }

    if (status && status !== 'all') {
      if (status === 'active') {
        conditions.push('u.is_active = 1');
      } else if (status === 'disabled' || status === 'inactive') {
        conditions.push('u.is_active = 0');
      }
    }

    if (linkage && linkage !== 'all') {
      if (linkage === 'linked') {
        conditions.push(
          `(u.role = 'Admin' OR (u.role = 'Student' AND stu.student_id IS NOT NULL) OR (u.role = 'Teacher' AND t.teacher_id IS NOT NULL))`
        );
      } else if (linkage === 'unlinked') {
        conditions.push(
          `((u.role = 'Student' AND stu.student_id IS NULL) OR (u.role = 'Teacher' AND t.teacher_id IS NULL))`
        );
      }
    }

    if (search && search.trim()) {
      const term = `%${search.trim()}%`;
      conditions.push(
        `(CAST(u.user_id AS CHAR) LIKE ? OR u.email LIKE ? OR stu.roll_number LIKE ? OR CONCAT(stu.first_name, ' ', stu.last_name) LIKE ? OR t.teacher_code LIKE ? OR CONCAT(t.first_name, ' ', t.last_name) LIKE ?)`
      );
      params.push(term, term, term, term, term, term);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    let orderByClause = 'u.user_id DESC';
    if (sort === 'created-desc') orderByClause = 'u.created_at DESC, u.user_id DESC';
    else if (sort === 'created-asc') orderByClause = 'u.created_at ASC, u.user_id ASC';
    else if (sort === 'email-asc') orderByClause = 'u.email ASC';
    else if (sort === 'email-desc') orderByClause = 'u.email DESC';
    else if (sort === 'last-login-desc') orderByClause = 'u.last_login DESC, u.user_id DESC';

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const offset = (pageNum - 1) * limitNum;

    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM users u
       LEFT JOIN students stu ON u.student_id = stu.student_id
       LEFT JOIN teachers t ON u.user_id = t.user_id
       ${whereClause}`,
      params
    );
    const total = parseInt(countRows[0].total, 10) || 0;

    const [statsRows] = await pool.query(
      `SELECT
        COUNT(*) AS total_accounts,
        SUM(CASE WHEN u.is_active = 1 THEN 1 ELSE 0 END) AS active_accounts,
        SUM(CASE WHEN u.is_active = 0 THEN 1 ELSE 0 END) AS disabled_accounts,
        SUM(CASE WHEN u.role = 'Admin' THEN 1 ELSE 0 END) AS admin_count,
        SUM(CASE WHEN u.role = 'Teacher' THEN 1 ELSE 0 END) AS teacher_count,
        SUM(CASE WHEN u.role = 'Student' THEN 1 ELSE 0 END) AS student_count,
        SUM(CASE WHEN (u.role = 'Student' AND stu.student_id IS NULL) OR (u.role = 'Teacher' AND t.teacher_id IS NULL) THEN 1 ELSE 0 END) AS unlinked_accounts
       FROM users u
       LEFT JOIN students stu ON u.student_id = stu.student_id
       LEFT JOIN teachers t ON u.user_id = t.user_id`
    );

    const [rows] = await pool.query(
      `${SAFE_USER_SELECT} ${whereClause} ORDER BY ${orderByClause} LIMIT ? OFFSET ?`,
      [...params, limitNum, offset]
    );

    const st = statsRows[0] || {};
    return res.status(200).json({
      status: 'success',
      data: {
        users: rows.map(sanitizeUserRow),
        pagination: {
          total,
          page: pageNum,
          limit: limitNum,
          totalPages: Math.ceil(total / limitNum) || 1
        },
        stats: {
          total_accounts: parseInt(st.total_accounts, 10) || 0,
          active_accounts: parseInt(st.active_accounts, 10) || 0,
          disabled_accounts: parseInt(st.disabled_accounts, 10) || 0,
          admin_count: parseInt(st.admin_count, 10) || 0,
          teacher_count: parseInt(st.teacher_count, 10) || 0,
          student_count: parseInt(st.student_count, 10) || 0,
          unlinked_accounts: parseInt(st.unlinked_accounts, 10) || 0
        }
      }
    });
  } catch (error) {
    console.error('getAllUsers error:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve user accounts.'
    });
  }
};

/**
 * @route   GET /api/users/linkable-profiles
 * @desc    Retrieve unlinked Student and Teacher profiles for safe account creation/linking
 * @access  Admin only
 */
const getLinkableProfiles = async (req, res) => {
  try {
    const [unlinkedStudents] = await pool.query(
      `SELECT s.student_id, s.roll_number, s.first_name, s.last_name, s.email, s.status
       FROM students s
       LEFT JOIN users u ON s.student_id = u.student_id
       WHERE u.user_id IS NULL
       ORDER BY s.roll_number ASC`
    );

    // Note: Under 02_auth_rbac.sql, teachers.user_id is NOT NULL UNIQUE, so unlinked_teachers is
    // normally empty unless user_id linkage becomes nullable in a future migration.
    const [unlinkedTeachers] = await pool.query(
      `SELECT t.teacher_id, t.teacher_code, t.first_name, t.last_name, t.department, t.designation
       FROM teachers t
       LEFT JOIN users u ON t.user_id = u.user_id
       WHERE u.user_id IS NULL
       ORDER BY t.teacher_code ASC`
    );

    const [[{ total_teachers }]] = await pool.query('SELECT COUNT(*) AS total_teachers FROM teachers');

    return res.status(200).json({
      status: 'success',
      data: {
        unlinked_students: unlinkedStudents,
        unlinked_teachers: unlinkedTeachers,
        total_teachers: parseInt(total_teachers, 10) || 0,
        schema_notes: {
          teacher_requires_existing_user: true,
          email_password_reset_supported: false
        }
      }
    });
  } catch (error) {
    console.error('getLinkableProfiles error:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve linkable academic profiles.'
    });
  }
};

/**
 * @route   GET /api/users/:id
 * @desc    Retrieve single user account details and linked academic profile (never returns secrets)
 * @access  Admin only
 */
const getUserById = async (req, res) => {
  try {
    const userId = req.validatedUserId;

    const [rows] = await pool.query(
      `${SAFE_USER_SELECT} WHERE u.user_id = ?`,
      [userId]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `User account with ID ${userId} not found.`
      });
    }

    const user = sanitizeUserRow(rows[0]);

    // Check whether this account is the last active Admin so UI can clearly indicate protection
    if (user.role === 'Admin' && user.is_active) {
      const [[{ activeAdmins }]] = await pool.query(
        `SELECT COUNT(*) AS activeAdmins FROM users WHERE role = 'Admin' AND is_active = 1`
      );
      user.is_last_active_admin = parseInt(activeAdmins, 10) <= 1;
    } else {
      user.is_last_active_admin = false;
    }

    return res.status(200).json({
      status: 'success',
      data: user
    });
  } catch (error) {
    console.error('getUserById error:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve user account details.'
    });
  }
};

/**
 * @route   POST /api/users
 * @desc    Create a new user account (Admin, Teacher, or Student) with optional profile linkage
 * @access  Admin only
 */
const createUser = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { email, password, role, student_id, teacher_id, is_active = true } = req.body;
    const normalizedEmail = email.trim().toLowerCase();
    const stuId = student_id ? parseInt(student_id, 10) : null;
    const tchId = teacher_id ? parseInt(teacher_id, 10) : null;

    await conn.beginTransaction();

    // 1. Validate unique email
    const [existingEmail] = await conn.query(
      'SELECT user_id FROM users WHERE email = ?',
      [normalizedEmail]
    );
    if (existingEmail.length > 0) {
      await conn.rollback();
      return res.status(409).json({
        status: 'error',
        message: `An account with email '${normalizedEmail}' already exists.`
      });
    }

    // 2. Enforce strict Role & Profile Compatibility Rules
    if (role === 'Admin' && (stuId !== null || tchId !== null)) {
      await conn.rollback();
      return res.status(400).json({
        status: 'error',
        message: 'Admin accounts cannot be linked to Student or Teacher profiles.'
      });
    }

    if (role === 'Student' && tchId !== null) {
      await conn.rollback();
      return res.status(400).json({
        status: 'error',
        message: 'Student accounts cannot be linked to a Teacher profile.'
      });
    }

    if (role === 'Teacher' && stuId !== null) {
      await conn.rollback();
      return res.status(400).json({
        status: 'error',
        message: 'Teacher accounts cannot be linked to a Student profile.'
      });
    }

    // 3. Validate Student linkage if provided
    if (role === 'Student' && stuId !== null) {
      const [stuRows] = await conn.query(
        'SELECT student_id, roll_number, first_name, last_name FROM students WHERE student_id = ?',
        [stuId]
      );
      if (stuRows.length === 0) {
        await conn.rollback();
        return res.status(404).json({
          status: 'error',
          message: `Student profile with ID ${stuId} does not exist.`
        });
      }

      const [existingLink] = await conn.query(
        'SELECT user_id, email FROM users WHERE student_id = ?',
        [stuId]
      );
      if (existingLink.length > 0) {
        await conn.rollback();
        return res.status(409).json({
          status: 'error',
          message: `Student '${stuRows[0].first_name} ${stuRows[0].last_name}' (${stuRows[0].roll_number}) is already linked to account '${existingLink[0].email}'.`
        });
      }
    }

    // 4. Validate Teacher linkage if provided (checks duplicate linkage under NOT NULL user_id FK)
    if (role === 'Teacher' && tchId !== null) {
      const [tchRows] = await conn.query(
        `SELECT t.teacher_id, t.teacher_code, t.first_name, t.last_name, u.email AS linked_email
         FROM teachers t
         LEFT JOIN users u ON t.user_id = u.user_id
         WHERE t.teacher_id = ?`,
        [tchId]
      );
      if (tchRows.length === 0) {
        await conn.rollback();
        return res.status(404).json({
          status: 'error',
          message: `Teacher profile with ID ${tchId} does not exist.`
        });
      }
      if (tchRows[0].linked_email) {
        await conn.rollback();
        return res.status(409).json({
          status: 'error',
          message: `Teacher '${tchRows[0].first_name} ${tchRows[0].last_name}' (${tchRows[0].teacher_code}) is already linked to account '${tchRows[0].linked_email}'.`
        });
      }
    }

    // 5. Hash password with bcryptjs (12 rounds) and create account
    const pwdHash = await hashPassword(password);
    const activeFlag = (is_active === false || is_active === 0) ? 0 : 1;

    const [ins] = await conn.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES (?, ?, ?, ?, ?, 1)`,
      [normalizedEmail, pwdHash, role, role === 'Student' ? stuId : null, activeFlag]
    );

    const newUserId = ins.insertId;

    if (role === 'Teacher' && tchId !== null) {
      await conn.query('UPDATE teachers SET user_id = ? WHERE teacher_id = ?', [newUserId, tchId]);
    }

    await conn.commit();

    await writeAuditEvent('USER_ACCOUNT_CREATED', req.user.user_id, req.user.role, newUserId, { role, student_id: stuId }, req);

    const [createdRows] = await pool.query(`${SAFE_USER_SELECT} WHERE u.user_id = ?`, [newUserId]);

    return res.status(201).json({
      status: 'success',
      message: `${role} account '${normalizedEmail}' created successfully.`,
      data: sanitizeUserRow(createdRows[0])
    });
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error('createUser error:', error);
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'Duplicate email or already-linked profile detected.'
      });
    }
    return res.status(500).json({
      status: 'error',
      message: 'Failed to create user account.'
    });
  } finally {
    conn.release();
  }
};

/**
 * @route   PUT /api/users/:id
 * @desc    Update user email, role (only when profile consistency allows), and/or student profile link
 * @access  Admin only
 */
const updateUser = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const userId = req.validatedUserId;
    const { email, role, student_id, teacher_id } = req.body;

    await conn.beginTransaction();

    const [existingRows] = await conn.query(
      `SELECT u.user_id, u.email, u.role, u.student_id, u.is_active, t.teacher_id
       FROM users u
       LEFT JOIN teachers t ON u.user_id = t.user_id
       WHERE u.user_id = ? FOR UPDATE`,
      [userId]
    );

    if (existingRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'error',
        message: `User account with ID ${userId} not found.`
      });
    }

    const current = existingRows[0];
    const nextRole = role !== undefined ? role : current.role;

    // 1. Validate email uniqueness if changing
    if (email !== undefined) {
      const normalizedEmail = email.trim().toLowerCase();
      if (normalizedEmail !== current.email.toLowerCase()) {
        const [dup] = await conn.query(
          'SELECT user_id FROM users WHERE email = ? AND user_id != ?',
          [normalizedEmail, userId]
        );
        if (dup.length > 0) {
          await conn.rollback();
          return res.status(409).json({
            status: 'error',
            message: `Another account already uses email '${normalizedEmail}'.`
          });
        }
      }
    }

    // 2. Prevent self-demotion and last-active-Admin demotion
    if (nextRole !== current.role && current.role === 'Admin') {
      if (userId === req.user.user_id) {
        await conn.rollback();
        return res.status(400).json({
          status: 'error',
          message: 'You cannot demote your own currently authenticated Admin account.'
        });
      }

      if (current.is_active) {
        const [[{ activeAdmins }]] = await conn.query(
          `SELECT COUNT(*) AS activeAdmins FROM users WHERE role = 'Admin' AND is_active = 1`
        );
        if (parseInt(activeAdmins, 10) <= 1) {
          await conn.rollback();
          return res.status(409).json({
            status: 'error',
            message: 'Cannot change the role of the last active Admin account.'
          });
        }
      }
    }

    // 3. Enforce Role-Profile Compatibility on Role Transition
    if (current.teacher_id && nextRole !== 'Teacher') {
      await conn.rollback();
      return res.status(409).json({
        status: 'error',
        message: 'Cannot change role of an account linked to a Faculty profile. Faculty profiles are permanently bound to Teacher accounts.'
      });
    }

    const explicitUnlinkStudent = student_id === null || student_id === '';
    if (current.student_id && nextRole !== 'Student' && !explicitUnlinkStudent) {
      await conn.rollback();
      return res.status(409).json({
        status: 'error',
        message: 'Cannot convert a Student account with a linked Student profile into another role. Unlink the Student profile first.'
      });
    }

    if (nextRole === 'Admin' && student_id !== undefined && !explicitUnlinkStudent) {
      await conn.rollback();
      return res.status(400).json({
        status: 'error',
        message: 'Admin accounts cannot be linked to a Student profile.'
      });
    }

    if (nextRole === 'Admin' && teacher_id !== undefined && teacher_id !== null && teacher_id !== '') {
      await conn.rollback();
      return res.status(400).json({
        status: 'error',
        message: 'Admin accounts cannot be linked to a Teacher profile.'
      });
    }

    if (nextRole === 'Student' && teacher_id !== undefined && teacher_id !== null && teacher_id !== '') {
      await conn.rollback();
      return res.status(400).json({
        status: 'error',
        message: 'Student accounts cannot be linked to a Teacher profile.'
      });
    }

    if (nextRole === 'Teacher' && student_id !== undefined && !explicitUnlinkStudent) {
      await conn.rollback();
      return res.status(400).json({
        status: 'error',
        message: 'Teacher accounts cannot be linked to a Student profile.'
      });
    }

    // 4. Validate target student_id if linking/re-linking Student profile
    let nextStudentId = current.student_id;
    if (nextRole !== 'Student') {
      nextStudentId = null;
    } else if (student_id !== undefined) {
      if (explicitUnlinkStudent) {
        nextStudentId = null;
      } else {
        const parsedStuId = parseInt(student_id, 10);
        const [stuRows] = await conn.query(
          'SELECT student_id, roll_number, first_name, last_name FROM students WHERE student_id = ?',
          [parsedStuId]
        );
        if (stuRows.length === 0) {
          await conn.rollback();
          return res.status(404).json({
            status: 'error',
            message: `Student profile with ID ${parsedStuId} does not exist.`
          });
        }
        const [dupLink] = await conn.query(
          'SELECT user_id, email FROM users WHERE student_id = ? AND user_id != ?',
          [parsedStuId, userId]
        );
        if (dupLink.length > 0) {
          await conn.rollback();
          return res.status(409).json({
            status: 'error',
            message: `Student '${stuRows[0].first_name} ${stuRows[0].last_name}' is already linked to account '${dupLink[0].email}'.`
          });
        }
        nextStudentId = parsedStuId;
      }
    }

    // 5. Reject linking an already-linked Teacher profile when switching or updating Teacher
    if (teacher_id !== undefined && teacher_id !== null && teacher_id !== '') {
      const parsedTchId = parseInt(teacher_id, 10);
      const [tchRows] = await conn.query(
        'SELECT teacher_id, user_id, teacher_code FROM teachers WHERE teacher_id = ?',
        [parsedTchId]
      );
      if (tchRows.length === 0) {
        await conn.rollback();
        return res.status(404).json({
          status: 'error',
          message: `Teacher profile with ID ${parsedTchId} does not exist.`
        });
      }
      if (tchRows[0].user_id !== userId) {
        await conn.rollback();
        return res.status(409).json({
          status: 'error',
          message: `Teacher profile '${tchRows[0].teacher_code}' is already linked to another user account.`
        });
      }
    }

    // 6. Apply changes (rotate token_version if role or student linkage changes to revoke stale claims)
    const setClauses = [];
    const updateParams = [];

    if (email !== undefined) {
      setClauses.push('email = ?');
      updateParams.push(email.trim().toLowerCase());
    }
    if (role !== undefined) {
      setClauses.push('role = ?');
      updateParams.push(nextRole);
    }
    if (student_id !== undefined || nextRole !== 'Student') {
      setClauses.push('student_id = ?');
      updateParams.push(nextStudentId);
    }

    if (nextRole !== current.role || nextStudentId !== current.student_id) {
      setClauses.push('token_version = token_version + 1');
    }

    if (setClauses.length > 0) {
      updateParams.push(userId);
      await conn.query(`UPDATE users SET ${setClauses.join(', ')} WHERE user_id = ?`, updateParams);
    }

    await conn.commit();

    await writeAuditEvent('USER_ACCOUNT_UPDATED', req.user.user_id, req.user.role, userId, { nextRole, nextStudentId }, req);

    const [updatedRows] = await pool.query(`${SAFE_USER_SELECT} WHERE u.user_id = ?`, [userId]);

    return res.status(200).json({
      status: 'success',
      message: 'User account updated successfully.',
      data: sanitizeUserRow(updatedRows[0])
    });
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error('updateUser error:', error);
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'Email address or linked Student profile is already in use by another account.'
      });
    }
    return res.status(500).json({
      status: 'error',
      message: 'Failed to update user account.'
    });
  } finally {
    conn.release();
  }
};

/**
 * @route   PATCH /api/users/:id/status
 * @desc    Enable or disable an account; disabling atomically increments token_version to revoke JWTs
 * @access  Admin only
 */
const updateUserStatus = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const userId = req.validatedUserId;
    const nextActive = Boolean(req.body.is_active === true || req.body.is_active === 1);

    await conn.beginTransaction();

    const [rows] = await conn.query(
      'SELECT user_id, email, role, is_active FROM users WHERE user_id = ? FOR UPDATE',
      [userId]
    );

    if (rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'error',
        message: `User account with ID ${userId} not found.`
      });
    }

    const target = rows[0];

    if (!nextActive && userId === req.user.user_id) {
      await conn.rollback();
      return res.status(400).json({
        status: 'error',
        message: 'Self-deactivation blocked: You cannot disable your own active Admin account.'
      });
    }

    if (!nextActive && target.role === 'Admin' && target.is_active) {
      const [[{ activeAdmins }]] = await conn.query(
        `SELECT COUNT(*) AS activeAdmins FROM users WHERE role = 'Admin' AND is_active = 1`
      );
      if (parseInt(activeAdmins, 10) <= 1) {
        await conn.rollback();
        return res.status(409).json({
          status: 'error',
          message: 'Cannot deactivate the last active Admin account.'
        });
      }
    }

    // Increment token_version when disabling so all previously issued JWTs become invalid permanently
    await conn.query(
      nextActive
        ? 'UPDATE users SET is_active = 1 WHERE user_id = ?'
        : 'UPDATE users SET is_active = 0, token_version = token_version + 1 WHERE user_id = ?',
      [userId]
    );

    await conn.commit();

    await writeAuditEvent(
      nextActive ? 'USER_ACCOUNT_ENABLED' : 'USER_ACCOUNT_DISABLED',
      req.user.user_id,
      req.user.role,
      userId,
      { email: target.email, is_active: nextActive },
      req
    );

    const [updatedRows] = await pool.query(`${SAFE_USER_SELECT} WHERE u.user_id = ?`, [userId]);

    return res.status(200).json({
      status: 'success',
      message: nextActive
        ? `Account '${target.email}' has been enabled.`
        : `Account '${target.email}' disabled and all active JWT sessions revoked.`,
      data: sanitizeUserRow(updatedRows[0])
    });
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error('updateUserStatus error:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to update account status.'
    });
  } finally {
    conn.release();
  }
};

/**
 * @route   POST /api/users/:id/reset-password
 * @desc    Admin-initiated direct password reset with bcryptjs hashing and atomic token_version increment
 * @access  Admin only
 */
const resetUserPassword = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const userId = req.validatedUserId;
    const { new_password } = req.body;

    await conn.beginTransaction();

    const [rows] = await conn.query(
      'SELECT user_id, email, role FROM users WHERE user_id = ? FOR UPDATE',
      [userId]
    );

    if (rows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'error',
        message: `User account with ID ${userId} not found.`
      });
    }

    const pwdHash = await hashPassword(new_password);

    await conn.query(
      'UPDATE users SET password_hash = ?, token_version = token_version + 1 WHERE user_id = ?',
      [pwdHash, userId]
    );

    await conn.commit();

    await writeAuditEvent('USER_PASSWORD_RESET_BY_ADMIN', req.user.user_id, req.user.role, userId, { target_email: rows[0].email }, req);

    return res.status(200).json({
      status: 'success',
      message: `Password updated for '${rows[0].email}'. All prior JWT sessions have been invalidated.`,
      data: {
        user_id: rows[0].user_id,
        email: rows[0].email,
        sessions_revoked: true
      }
    });
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error('resetUserPassword error:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to reset user password.'
    });
  } finally {
    conn.release();
  }
};

module.exports = {
  getAllUsers,
  getLinkableProfiles,
  getUserById,
  createUser,
  updateUser,
  updateUserStatus,
  resetUserPassword
};
