/**
 * Teacher Controller
 * Handles CRUD operations, search, filters, profile details,
 * and referential integrity for Faculty/Teacher master catalog.
 */

const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { pool } = require('../config/db');

const BCRYPT_SALT_ROUNDS = 12;

/**
 * @route   GET /api/teachers
 * @desc    Retrieve all teachers with user linkage, account status & course offering counts
 * @access  Admin only
 */
const getAllTeachers = async (req, res) => {
  try {
    const { search, department, status } = req.query;
    const conditions = [];
    const params = [];

    // 1. Department filter
    if (department && department.trim() && department.trim() !== 'all') {
      conditions.push('t.department = ?');
      params.push(department.trim());
    }

    // 2. Account Status filter (active / inactive)
    if (status && status.trim() && status.trim() !== 'all') {
      if (status.trim() === 'active') {
        conditions.push('u.is_active = 1');
      } else if (status.trim() === 'inactive') {
        conditions.push('u.is_active = 0');
      }
    }

    // 3. Search query (matches teacher_code, first_name, last_name, department, email)
    if (search && search.trim()) {
      const term = `%${search.trim()}%`;
      conditions.push(
        '(t.teacher_code LIKE ? OR t.first_name LIKE ? OR t.last_name LIKE ? OR t.department LIKE ? OR u.email LIKE ? OR CONCAT(t.first_name, " ", t.last_name) LIKE ?)'
      );
      params.push(term, term, term, term, term, term);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [rows] = await pool.query(
      `SELECT 
        t.teacher_id,
        t.user_id,
        t.teacher_code,
        t.first_name,
        t.last_name,
        t.phone,
        t.department,
        t.designation,
        t.created_at,
        t.updated_at,
        u.email,
        u.is_active,
        u.role,
        u.last_login,
        COUNT(ss.semester_subject_id) AS offering_count
      FROM teachers t
      JOIN users u ON t.user_id = u.user_id
      LEFT JOIN semester_subjects ss ON t.teacher_id = ss.teacher_id
      ${whereClause}
      GROUP BY t.teacher_id, u.user_id
      ORDER BY t.teacher_code ASC`,
      params
    );

    return res.status(200).json({
      status: 'success',
      data: rows
    });
  } catch (error) {
    console.error('Error in getAllTeachers:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve teachers.'
    });
  }
};

/**
 * @route   GET /api/teachers/unlinked-users
 * @desc    Retrieve user accounts with role 'Teacher' that do not yet have a profile in teachers table
 * @access  Admin only
 */
const getUnlinkedTeacherUsers = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT u.user_id, u.email, u.created_at
       FROM users u
       LEFT JOIN teachers t ON u.user_id = t.user_id
       WHERE u.role = 'Teacher' AND t.teacher_id IS NULL AND u.is_active = 1
       ORDER BY u.email ASC`
    );

    return res.status(200).json({
      status: 'success',
      data: rows
    });
  } catch (error) {
    console.error('Error in getUnlinkedTeacherUsers:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve unlinked teacher user accounts.'
    });
  }
};

/**
 * @route   GET /api/teachers/:id
 * @desc    Retrieve detailed teacher profile with linked user details & assigned semester course offerings
 * @access  Admin only
 */
const getTeacherById = async (req, res) => {
  try {
    const teacherId = req.validatedIds.id;

    // 1. Fetch Teacher & User details
    const [rows] = await pool.query(
      `SELECT 
        t.teacher_id,
        t.user_id,
        t.teacher_code,
        t.first_name,
        t.last_name,
        t.phone,
        t.department,
        t.designation,
        t.created_at,
        t.updated_at,
        u.email,
        u.is_active,
        u.role,
        u.last_login
      FROM teachers t
      JOIN users u ON t.user_id = u.user_id
      WHERE t.teacher_id = ?`,
      [teacherId]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Teacher with ID ${teacherId} not found.`
      });
    }

    const teacher = rows[0];

    // 2. Fetch Assigned Course Offerings
    const [offerings] = await pool.query(
      `SELECT 
        ss.semester_subject_id,
        ss.semester_id,
        ss.subject_id,
        ss.faculty_name,
        s.term_name,
        s.semester_number,
        sub.subject_code,
        sub.subject_name,
        sub.credits,
        sub.department AS subject_department,
        ay.year_name
      FROM semester_subjects ss
      JOIN semesters s ON ss.semester_id = s.semester_id
      JOIN subjects sub ON ss.subject_id = sub.subject_id
      JOIN academic_years ay ON s.academic_year_id = ay.year_id
      WHERE ss.teacher_id = ?
      ORDER BY ay.start_date DESC, s.semester_number ASC`,
      [teacherId]
    );

    teacher.offerings = offerings;
    teacher.offering_count = offerings.length;

    return res.status(200).json({
      status: 'success',
      data: teacher
    });
  } catch (error) {
    console.error('Error in getTeacherById:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve teacher details.'
    });
  }
};

/**
 * @route   POST /api/teachers
 * @desc    Create a new teacher profile and link to an existing or provisioned user account
 * @access  Admin only
 */
const createTeacher = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const {
      teacher_code,
      first_name,
      last_name,
      phone,
      department,
      designation,
      user_id,
      email,
      password
    } = req.body;

    const trimmedCode = teacher_code.trim().toUpperCase();

    await conn.beginTransaction();

    // 1. Check unique teacher_code
    const [existingCode] = await conn.query(
      'SELECT teacher_id FROM teachers WHERE teacher_code = ?',
      [trimmedCode]
    );

    if (existingCode.length > 0) {
      await conn.rollback();
      return res.status(409).json({
        status: 'error',
        message: `Teacher with code '${trimmedCode}' already exists.`
      });
    }

    let targetUserId = null;

    // 2. Resolve User Account Linkage
    if (user_id) {
      const parsedUid = parseInt(user_id, 10);
      const [userRows] = await conn.query(
        'SELECT user_id, email, role, is_active FROM users WHERE user_id = ?',
        [parsedUid]
      );

      if (userRows.length === 0) {
        await conn.rollback();
        return res.status(404).json({
          status: 'error',
          message: `User account with ID ${parsedUid} does not exist.`
        });
      }

      const u = userRows[0];
      if (u.role !== 'Teacher') {
        await conn.rollback();
        return res.status(400).json({
          status: 'error',
          message: `User account '${u.email}' has role '${u.role}'. Only users with role 'Teacher' can be linked to a teacher profile.`
        });
      }

      // Check if user is already linked to another teacher profile
      const [linkedRows] = await conn.query(
        'SELECT teacher_id FROM teachers WHERE user_id = ?',
        [parsedUid]
      );

      if (linkedRows.length > 0) {
        await conn.rollback();
        return res.status(409).json({
          status: 'error',
          message: `User account '${u.email}' is already linked to a faculty profile.`
        });
      }

      targetUserId = parsedUid;
    } else if (email && email.trim()) {
      const normalizedEmail = email.trim().toLowerCase();

      const [existingUser] = await conn.query(
        'SELECT user_id, email, role, is_active FROM users WHERE email = ?',
        [normalizedEmail]
      );

      if (existingUser.length > 0) {
        const u = existingUser[0];
        if (u.role !== 'Teacher') {
          await conn.rollback();
          return res.status(400).json({
            status: 'error',
            message: `User account with email '${normalizedEmail}' exists with role '${u.role}', which cannot be linked to a teacher profile.`
          });
        }

        const [linkedTeacher] = await conn.query(
          'SELECT teacher_id FROM teachers WHERE user_id = ?',
          [u.user_id]
        );

        if (linkedTeacher.length > 0) {
          await conn.rollback();
          return res.status(409).json({
            status: 'error',
            message: `A teacher profile is already linked to user account '${normalizedEmail}'.`
          });
        }

        targetUserId = u.user_id;
      } else {
        // Securely provision new user account for Teacher
        let pwdHash;
        if (password && typeof password === 'string' && password.trim().length >= 12) {
          pwdHash = await bcrypt.hash(password.trim(), BCRYPT_SALT_ROUNDS);
        } else {
          // Cryptographically secure random 32-byte secret (never exposed or hardcoded)
          const randomSecret = crypto.randomBytes(32).toString('hex') + '!Aa1';
          pwdHash = await bcrypt.hash(randomSecret, BCRYPT_SALT_ROUNDS);
        }

        const [userInsert] = await conn.query(
          `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
           VALUES (?, ?, 'Teacher', NULL, 1, 1)`,
          [normalizedEmail, pwdHash]
        );

        targetUserId = userInsert.insertId;
      }
    } else {
      await conn.rollback();
      return res.status(400).json({
        status: 'error',
        message: 'Either a valid user_id or email address is required to link an authentication account.'
      });
    }

    // 3. Insert into teachers table
    const cleanPhone = phone && phone.trim() ? phone.trim() : null;
    const cleanDesignation = designation && designation.trim() ? designation.trim() : null;

    const [insertResult] = await conn.query(
      `INSERT INTO teachers (
        user_id,
        teacher_code,
        first_name,
        last_name,
        phone,
        department,
        designation
      ) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        targetUserId,
        trimmedCode,
        first_name.trim(),
        last_name.trim(),
        cleanPhone,
        department.trim(),
        cleanDesignation
      ]
    );

    await conn.commit();

    // 4. Retrieve created teacher with user context
    const [createdRows] = await pool.query(
      `SELECT 
        t.teacher_id,
        t.user_id,
        t.teacher_code,
        t.first_name,
        t.last_name,
        t.phone,
        t.department,
        t.designation,
        t.created_at,
        t.updated_at,
        u.email,
        u.is_active,
        u.role,
        u.last_login,
        0 AS offering_count
      FROM teachers t
      JOIN users u ON t.user_id = u.user_id
      WHERE t.teacher_id = ?`,
      [insertResult.insertId]
    );

    return res.status(201).json({
      status: 'success',
      message: 'Teacher profile registered successfully',
      data: createdRows[0]
    });
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error('Error in createTeacher:', error);
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'A teacher with this code or linked user account already exists.'
      });
    }
    return res.status(500).json({
      status: 'error',
      message: 'Failed to create teacher profile.'
    });
  } finally {
    conn.release();
  }
};

/**
 * @route   PUT /api/teachers/:id
 * @desc    Update teacher profile details & linked user account status
 * @access  Admin only
 */
const updateTeacher = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const teacherId = req.validatedIds.id;

    await conn.beginTransaction();

    // 1. Check teacher exists
    const [existing] = await conn.query(
      'SELECT * FROM teachers WHERE teacher_id = ?',
      [teacherId]
    );

    if (existing.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'error',
        message: `Teacher with ID ${teacherId} not found.`
      });
    }

    const {
      teacher_code,
      first_name,
      last_name,
      phone,
      department,
      designation,
      is_active
    } = req.body;

    // 2. Check unique teacher_code if changing
    if (teacher_code && teacher_code.trim().toUpperCase() !== existing[0].teacher_code) {
      const trimmedCode = teacher_code.trim().toUpperCase();
      const [conflicts] = await conn.query(
        'SELECT teacher_id FROM teachers WHERE teacher_code = ? AND teacher_id != ?',
        [trimmedCode, teacherId]
      );

      if (conflicts.length > 0) {
        await conn.rollback();
        return res.status(409).json({
          status: 'error',
          message: `Another teacher with code '${trimmedCode}' already exists.`
        });
      }
    }

    // 3. Update teacher profile fields
    const fields = [];
    const params = [];

    if (teacher_code !== undefined) {
      fields.push('teacher_code = ?');
      params.push(teacher_code.trim().toUpperCase());
    }
    if (first_name !== undefined) {
      fields.push('first_name = ?');
      params.push(first_name.trim());
    }
    if (last_name !== undefined) {
      fields.push('last_name = ?');
      params.push(last_name.trim());
    }
    if (phone !== undefined) {
      fields.push('phone = ?');
      params.push(phone && phone.trim() ? phone.trim() : null);
    }
    if (department !== undefined) {
      fields.push('department = ?');
      params.push(department.trim());
    }
    if (designation !== undefined) {
      fields.push('designation = ?');
      params.push(designation && designation.trim() ? designation.trim() : null);
    }

    if (fields.length > 0) {
      params.push(teacherId);
      await conn.query(
        `UPDATE teachers SET ${fields.join(', ')} WHERE teacher_id = ?`,
        params
      );
    }

    // 4. Update linked user account active status if provided (rotate token_version on deactivation)
    if (is_active !== undefined) {
      const activeVal = (is_active === true || is_active === 1 || is_active === '1') ? 1 : 0;
      await conn.query(
        activeVal === 0
          ? 'UPDATE users SET is_active = 0, token_version = token_version + 1 WHERE user_id = ?'
          : 'UPDATE users SET is_active = 1 WHERE user_id = ?',
        [existing[0].user_id]
      );
    }

    await conn.commit();

    // 5. Retrieve updated record
    const [updatedRows] = await pool.query(
      `SELECT 
        t.teacher_id,
        t.user_id,
        t.teacher_code,
        t.first_name,
        t.last_name,
        t.phone,
        t.department,
        t.designation,
        t.created_at,
        t.updated_at,
        u.email,
        u.is_active,
        u.role,
        u.last_login,
        COUNT(ss.semester_subject_id) AS offering_count
      FROM teachers t
      JOIN users u ON t.user_id = u.user_id
      LEFT JOIN semester_subjects ss ON t.teacher_id = ss.teacher_id
      WHERE t.teacher_id = ?
      GROUP BY t.teacher_id, u.user_id`,
      [teacherId]
    );

    return res.status(200).json({
      status: 'success',
      message: 'Teacher profile updated successfully',
      data: updatedRows[0]
    });
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error('Error in updateTeacher:', error);
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'A teacher with this code already exists.'
      });
    }
    return res.status(500).json({
      status: 'error',
      message: 'Failed to update teacher profile.'
    });
  } finally {
    conn.release();
  }
};

/**
 * @route   DELETE /api/teachers/:id
 * @desc    Safely delete teacher profile if no semester course offerings exist
 *          Does NOT delete the linked authentication user account
 * @access  Admin only
 */
const deleteTeacher = async (req, res) => {
  try {
    const teacherId = req.validatedIds.id;

    // 1. Check teacher exists
    const [existing] = await pool.query(
      'SELECT * FROM teachers WHERE teacher_id = ?',
      [teacherId]
    );

    if (existing.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Teacher with ID ${teacherId} not found.`
      });
    }

    const teacher = existing[0];

    // 2. Referential integrity guard: Check assigned semester offerings
    const [offerings] = await pool.query(
      'SELECT COUNT(*) AS count FROM semester_subjects WHERE teacher_id = ?',
      [teacherId]
    );

    if (offerings[0].count > 0) {
      return res.status(409).json({
        status: 'error',
        message: `Cannot delete teacher: The faculty member is currently assigned to ${offerings[0].count} semester course offering(s). Please reassign or remove these course offerings before deleting the teacher profile.`
      });
    }

    // 3. Delete from teachers table only (User account preserved)
    await pool.query('DELETE FROM teachers WHERE teacher_id = ?', [teacherId]);

    return res.status(200).json({
      status: 'success',
      message: `Teacher profile for '${teacher.first_name} ${teacher.last_name}' (${teacher.teacher_code}) deleted successfully. Associated user account preserved.`,
      data: {
        teacher_id: teacherId,
        user_id: teacher.user_id,
        user_account_preserved: true
      }
    });
  } catch (error) {
    console.error('Error in deleteTeacher:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to delete teacher profile.'
    });
  }
};

module.exports = {
  getAllTeachers,
  getUnlinkedTeacherUsers,
  getTeacherById,
  createTeacher,
  updateTeacher,
  deleteTeacher
};
