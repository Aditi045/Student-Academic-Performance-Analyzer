/**
 * Student Controller
 * Handles CRUD business logic for Student entity using MySQL connection pool.
 * Fully parameterized SQL queries prevent SQL injection.
 * Supports authentication user account linkage, detailed enrollment history,
 * performance/attendance overview summaries, and strict referential integrity.
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const { pool } = require('../config/db');
const { checkStudentAccess } = require('../utils/rbacUtils');

const BCRYPT_SALT_ROUNDS = 12;

/**
 * @route   POST /api/students
 * @desc    Add a new student profile and optionally link/provision an authentication account
 * @access  Admin only
 */
const createStudent = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const {
      roll_number,
      first_name,
      last_name,
      email,
      phone,
      date_of_birth,
      gender,
      admission_date,
      status,
      user_id,
      provision_user,
      password
    } = req.body;

    const trimmedRoll = roll_number.trim().toUpperCase();
    const trimmedEmail = email.trim().toLowerCase();

    await conn.beginTransaction();

    // 1. Check for existing roll_number or email in students table
    const [existing] = await conn.query(
      'SELECT student_id, roll_number, email FROM students WHERE roll_number = ? OR email = ?',
      [trimmedRoll, trimmedEmail]
    );

    if (existing.length > 0) {
      await conn.rollback();
      const conflictField = existing[0].roll_number.toLowerCase() === trimmedRoll.toLowerCase()
        ? `roll number '${trimmedRoll}'`
        : `email '${trimmedEmail}'`;

      return res.status(409).json({
        status: 'error',
        message: `Student with this ${conflictField} already exists.`
      });
    }

    // 2. Pre-validate requested user account linkage before inserting student
    let targetExistingUserId = null;
    let shouldInsertNewUser = false;

    if (user_id !== undefined && user_id !== null && user_id !== '') {
      const parsedUid = parseInt(user_id, 10);
      const [uRows] = await conn.query(
        'SELECT user_id, email, role, student_id FROM users WHERE user_id = ?',
        [parsedUid]
      );

      if (uRows.length === 0) {
        await conn.rollback();
        return res.status(404).json({
          status: 'error',
          message: `User account with ID ${parsedUid} does not exist.`
        });
      }

      const u = uRows[0];
      if (u.role !== 'Student') {
        await conn.rollback();
        return res.status(400).json({
          status: 'error',
          message: `User account '${u.email}' has role '${u.role}'. Only users with role 'Student' can be linked to a student profile.`
        });
      }

      if (u.student_id) {
        await conn.rollback();
        return res.status(409).json({
          status: 'error',
          message: `User account '${u.email}' is already linked to another student profile.`
        });
      }

      targetExistingUserId = parsedUid;
    } else if (provision_user) {
      const [existingUser] = await conn.query(
        'SELECT user_id, email, role, student_id FROM users WHERE email = ?',
        [trimmedEmail]
      );

      if (existingUser.length > 0) {
        const u = existingUser[0];
        if (u.role !== 'Student') {
          await conn.rollback();
          return res.status(400).json({
            status: 'error',
            message: `User account with email '${trimmedEmail}' exists with role '${u.role}' and cannot be linked to a student profile.`
          });
        }

        if (u.student_id) {
          await conn.rollback();
          return res.status(409).json({
            status: 'error',
            message: `User account '${trimmedEmail}' is already linked to another student profile.`
          });
        }

        targetExistingUserId = u.user_id;
      } else {
        shouldInsertNewUser = true;
      }
    }

    // 3. Insert new student record
    const [insertResult] = await conn.query(
      `INSERT INTO students (
        roll_number,
        first_name,
        last_name,
        email,
        phone,
        date_of_birth,
        gender,
        admission_date,
        status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        trimmedRoll,
        first_name.trim(),
        last_name.trim(),
        trimmedEmail,
        phone && String(phone).trim() ? String(phone).trim() : null,
        date_of_birth || null,
        gender || null,
        admission_date,
        status || 'Active'
      ]
    );

    const newStudentId = insertResult.insertId;

    // 4. Perform atomic User Authentication Account Linkage / Provisioning
    if (targetExistingUserId) {
      await conn.query('UPDATE users SET student_id = ? WHERE user_id = ?', [newStudentId, targetExistingUserId]);
    } else if (shouldInsertNewUser) {
      let pwdHash;
      if (password && typeof password === 'string' && password.trim().length >= 12) {
        pwdHash = await bcrypt.hash(password.trim(), BCRYPT_SALT_ROUNDS);
      } else {
        const randomSecret = crypto.randomBytes(32).toString('hex') + '!Aa1';
        pwdHash = await bcrypt.hash(randomSecret, BCRYPT_SALT_ROUNDS);
      }

      await conn.query(
        `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
         VALUES (?, ?, 'Student', ?, 1, 1)`,
        [trimmedEmail, pwdHash, newStudentId]
      );
    }

    await conn.commit();

    // 5. Fetch newly created student with sanitized linked account metadata
    const [rows] = await conn.query(
      `SELECT 
        s.*,
        u.user_id,
        u.email AS user_email,
        u.is_active AS user_is_active,
        u.last_login,
        0 AS enrollment_count
      FROM students s
      LEFT JOIN users u ON s.student_id = u.student_id
      WHERE s.student_id = ?`,
      [newStudentId]
    );

    return res.status(201).json({
      status: 'success',
      message: 'Student created successfully',
      data: rows[0]
    });
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error('createStudent error:', error);
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'A student with this roll number or email already exists.'
      });
    }

    return res.status(500).json({
      status: 'error',
      message: 'An unexpected error occurred while creating the student.'
    });
  } finally {
    conn.release();
  }
};

/**
 * @route   GET /api/students
 * @desc    Retrieve all students with optional search, status/account/year filtering, sorting, and pagination
 * @access  Admin, Teacher
 */
const getAllStudents = async (req, res) => {
  try {
    const { status, account_status, gender, admission_year, search, sort, page = 1, limit = 50 } = req.query;

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const offset = (pageNum - 1) * limitNum;

    const conditions = [];
    const params = [];

    // 1. Academic Status filter
    if (status && ['Active', 'Inactive', 'Graduated', 'Suspended'].includes(status)) {
      conditions.push('s.status = ?');
      params.push(status);
    }

    // 2. Account Status filter
    if (account_status && account_status !== 'all') {
      if (account_status === 'active') {
        conditions.push('u.is_active = 1');
      } else if (account_status === 'inactive') {
        conditions.push('u.is_active = 0');
      } else if (account_status === 'unlinked') {
        conditions.push('u.user_id IS NULL');
      } else if (account_status === 'linked') {
        conditions.push('u.user_id IS NOT NULL');
      }
    }

    // 3. Gender filter
    if (gender && ['Male', 'Female', 'Other'].includes(gender)) {
      conditions.push('s.gender = ?');
      params.push(gender);
    }

    // 4. Admission Year filter
    if (admission_year && admission_year !== 'all') {
      const parsedYear = parseInt(admission_year, 10);
      if (!isNaN(parsedYear) && parsedYear >= 1900 && parsedYear <= 2100) {
        conditions.push('YEAR(s.admission_date) = ?');
        params.push(parsedYear);
      }
    }

    // 5. Search filter (student_id, roll_number, first_name, last_name, full name, email, phone)
    if (search && search.trim()) {
      const searchTerm = `%${search.trim()}%`;
      conditions.push('(CAST(s.student_id AS CHAR) LIKE ? OR s.roll_number LIKE ? OR s.first_name LIKE ? OR s.last_name LIKE ? OR CONCAT(s.first_name, " ", s.last_name) LIKE ? OR s.email LIKE ? OR s.phone LIKE ?)');
      params.push(searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, searchTerm, searchTerm);
    }

    // 6. Teacher record-level isolation: only students in teacher's assigned offerings
    const scopeConditions = [];
    const scopeParams = [];
    if (req.user && req.user.role === 'Teacher') {
      const teacherFilterSql = `s.student_id IN (
        SELECT DISTINCT ss.student_id 
        FROM student_semesters ss
        JOIN semester_subjects sub ON ss.semester_id = sub.semester_id
        WHERE sub.teacher_id = ?
      )`;
      conditions.push(teacherFilterSql);
      params.push(req.user.teacher_id);
      scopeConditions.push(teacherFilterSql);
      scopeParams.push(req.user.teacher_id);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const scopeWhereClause = scopeConditions.length > 0 ? `WHERE ${scopeConditions.join(' AND ')}` : '';

    // Total count for pagination
    const [countRows] = await pool.query(
      `SELECT COUNT(DISTINCT s.student_id) AS total 
       FROM students s 
       LEFT JOIN users u ON s.student_id = u.student_id
       ${whereClause}`,
      params
    );
    const total = countRows[0].total;

    // Overall summary stats (respecting Teacher isolation scope)
    const [statsRows] = await pool.query(
      `SELECT 
        COUNT(DISTINCT s.student_id) AS total_students,
        COUNT(DISTINCT CASE WHEN s.status = 'Active' THEN s.student_id END) AS active_students,
        COUNT(DISTINCT CASE WHEN s.status = 'Inactive' THEN s.student_id END) AS inactive_students,
        COUNT(DISTINCT CASE WHEN s.status = 'Graduated' THEN s.student_id END) AS graduated_students,
        COUNT(DISTINCT CASE WHEN s.status = 'Suspended' THEN s.student_id END) AS suspended_students,
        COUNT(DISTINCT CASE WHEN u.user_id IS NOT NULL THEN s.student_id END) AS linked_accounts,
        COUNT(DISTINCT CASE WHEN ss.enrollment_id IS NOT NULL THEN s.student_id END) AS enrolled_students
       FROM students s
       LEFT JOIN users u ON s.student_id = u.student_id
       LEFT JOIN student_semesters ss ON s.student_id = ss.student_id
       ${scopeWhereClause}`,
      scopeParams
    );

    const [yearRows] = await pool.query(
      `SELECT DISTINCT YEAR(s.admission_date) AS admission_year
       FROM students s
       ${scopeWhereClause}
       ORDER BY admission_year DESC`,
      scopeParams
    );

    // Sorting logic
    let orderByClause = 's.student_id ASC';
    if (sort === 'id-asc') {
      orderByClause = 's.student_id ASC';
    } else if (sort === 'id-desc') {
      orderByClause = 's.student_id DESC';
    } else if (sort === 'roll-asc') {
      orderByClause = 's.roll_number ASC';
    } else if (sort === 'roll-desc') {
      orderByClause = 's.roll_number DESC';
    } else if (sort === 'name-asc') {
      orderByClause = 's.first_name ASC, s.last_name ASC';
    } else if (sort === 'name-desc') {
      orderByClause = 's.first_name DESC, s.last_name DESC';
    } else if (sort === 'date-desc') {
      orderByClause = 's.admission_date DESC, s.student_id DESC';
    } else if (sort === 'date-asc') {
      orderByClause = 's.admission_date ASC, s.student_id ASC';
    } else if (sort === 'enrollments-desc') {
      orderByClause = 'enrollment_count DESC, s.student_id ASC';
    } else if (sort === 'status-asc') {
      orderByClause = 's.status ASC, s.roll_number ASC';
    }

    // Query students with joined user account status & enrollment counts
    const [students] = await pool.query(
      `SELECT 
        s.student_id,
        s.roll_number,
        s.first_name,
        s.last_name,
        s.email,
        s.phone,
        s.date_of_birth,
        s.gender,
        s.admission_date,
        s.status,
        s.created_at,
        s.updated_at,
        u.user_id,
        u.email AS user_email,
        u.is_active AS user_is_active,
        u.last_login,
        COUNT(DISTINCT ss.enrollment_id) AS enrollment_count
      FROM students s
      LEFT JOIN users u ON s.student_id = u.student_id
      LEFT JOIN student_semesters ss ON s.student_id = ss.student_id
      ${whereClause}
      GROUP BY s.student_id, u.user_id
      ORDER BY ${orderByClause}
      LIMIT ? OFFSET ?`,
      [...params, limitNum, offset]
    );

    const stats = statsRows[0] || {};

    return res.status(200).json({
      status: 'success',
      data: {
        students,
        pagination: {
          total,
          page: pageNum,
          limit: limitNum,
          totalPages: Math.ceil(total / limitNum) || 1
        },
        stats: {
          total_students: parseInt(stats.total_students, 10) || 0,
          active_students: parseInt(stats.active_students, 10) || 0,
          inactive_students: parseInt(stats.inactive_students, 10) || 0,
          graduated_students: parseInt(stats.graduated_students, 10) || 0,
          suspended_students: parseInt(stats.suspended_students, 10) || 0,
          linked_accounts: parseInt(stats.linked_accounts, 10) || 0,
          enrolled_students: parseInt(stats.enrolled_students, 10) || 0,
          admission_years: yearRows.map(r => r.admission_year).filter(Boolean)
        }
      }
    });
  } catch (error) {
    console.error('getAllStudents error:', error);
    return res.status(500).json({
      status: 'error',
      message: 'An unexpected error occurred while retrieving students.'
    });
  }
};

/**
 * @route   GET /api/students/unlinked-users
 * @desc    Retrieve unlinked student users for account linkage
 * @access  Admin only
 */
const getUnlinkedStudentUsers = async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT u.user_id, u.email, u.created_at
       FROM users u
       WHERE u.role = 'Student' AND u.student_id IS NULL AND u.is_active = 1
       ORDER BY u.email ASC`
    );

    return res.status(200).json({
      status: 'success',
      data: rows
    });
  } catch (error) {
    console.error('getUnlinkedStudentUsers error:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve unlinked student user accounts.'
    });
  }
};

/**
 * @route   GET /api/students/:id
 * @desc    Retrieve single student by student_id with enrollments, performance & attendance summaries
 * @access  Admin, Teacher, Student
 */
const getStudentById = async (req, res) => {
  try {
    const studentId = req.validatedStudentId;

    // RBAC & Record-level authorization check
    const access = await checkStudentAccess(req, studentId);
    if (!access.allowed) {
      return res.status(access.status).json({
        status: 'error',
        message: access.message
      });
    }

    // 1. Fetch student & linked user details
    const [rows] = await pool.query(
      `SELECT 
        s.*,
        u.user_id,
        u.email AS user_email,
        u.is_active AS user_is_active,
        u.role AS user_role,
        u.last_login
      FROM students s
      LEFT JOIN users u ON s.student_id = u.student_id
      WHERE s.student_id = ?`,
      [studentId]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Student with ID ${studentId} not found.`
      });
    }

    const student = rows[0];

    // 2. Fetch student semester enrollments
    const [enrollments] = await pool.query(
      `SELECT 
        ss.enrollment_id,
        ss.semester_id,
        ss.enrollment_date,
        ss.enrollment_status,
        s.term_name,
        s.semester_number,
        ay.year_name,
        ay.start_date AS ay_start_date,
        ay.end_date AS ay_end_date
      FROM student_semesters ss
      JOIN semesters s ON ss.semester_id = s.semester_id
      JOIN academic_years ay ON s.academic_year_id = ay.year_id
      WHERE ss.student_id = ?
      ORDER BY ay.start_date DESC, s.semester_number DESC`,
      [studentId]
    );

    student.enrollments = enrollments;
    student.enrollment_count = enrollments.length;

    // 2b. Fetch subject offerings across the student's enrolled semesters
    const [subjectEnrollments] = await pool.query(
      `SELECT 
        ss.enrollment_id,
        ss.semester_id,
        sem.term_name,
        sem.semester_number,
        ay.year_name,
        sub_off.semester_subject_id,
        sub.subject_id,
        sub.subject_code,
        sub.subject_name,
        sub.credits,
        sub.department,
        COALESCE(CONCAT(t.first_name, ' ', t.last_name), sub_off.faculty_name) AS instructor_name
      FROM student_semesters ss
      JOIN semesters sem ON ss.semester_id = sem.semester_id
      JOIN academic_years ay ON sem.academic_year_id = ay.year_id
      JOIN semester_subjects sub_off ON ss.semester_id = sub_off.semester_id
      JOIN subjects sub ON sub_off.subject_id = sub.subject_id
      LEFT JOIN teachers t ON sub_off.teacher_id = t.teacher_id
      WHERE ss.student_id = ?
      ORDER BY ay.start_date DESC, sem.semester_number ASC, sub.subject_code ASC`,
      [studentId]
    );
    student.subject_enrollments = subjectEnrollments;

    // 3. Performance overview summary
    const [perfRows] = await pool.query(
      `SELECT 
        COUNT(m.mark_id) AS total_assessments,
        COALESCE(SUM(m.marks_obtained), 0) AS total_obtained,
        COALESCE(SUM(a.max_marks), 0) AS total_max
      FROM marks m
      JOIN assessments a ON m.assessment_id = a.assessment_id
      JOIN student_semesters ss ON m.enrollment_id = ss.enrollment_id
      WHERE ss.student_id = ?`,
      [studentId]
    );

    const totalAssessments = parseInt(perfRows[0].total_assessments, 10) || 0;
    const totalObtained = parseFloat(perfRows[0].total_obtained) || 0;
    const totalMax = parseFloat(perfRows[0].total_max) || 0;
    const overallPercentage = totalMax > 0 ? parseFloat(((totalObtained / totalMax) * 100).toFixed(2)) : null;

    student.performance_summary = {
      total_assessments: totalAssessments,
      total_obtained: totalObtained,
      total_max: totalMax,
      overall_percentage: overallPercentage
    };

    // 4. Attendance overview summary
    const [attRows] = await pool.query(
      `SELECT 
        COUNT(*) AS total_sessions,
        COALESCE(SUM(CASE WHEN ar.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Late' THEN 1 ELSE 0 END), 0) AS late_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Excused' THEN 1 ELSE 0 END), 0) AS excused_count
      FROM attendance_records ar
      JOIN student_semesters ss ON ar.enrollment_id = ss.enrollment_id
      WHERE ss.student_id = ?`,
      [studentId]
    );

    const totalSessions = parseInt(attRows[0].total_sessions, 10) || 0;
    const presentCount = parseInt(attRows[0].present_count, 10) || 0;
    const lateCount = parseInt(attRows[0].late_count, 10) || 0;
    const absentCount = parseInt(attRows[0].absent_count, 10) || 0;
    const excusedCount = parseInt(attRows[0].excused_count, 10) || 0;
    const effectiveTotal = totalSessions - excusedCount;
    const attendancePercentage = effectiveTotal > 0
      ? parseFloat((((presentCount + lateCount) / effectiveTotal) * 100).toFixed(2))
      : null;

    student.attendance_summary = {
      total_sessions: totalSessions,
      present_count: presentCount,
      late_count: lateCount,
      absent_count: absentCount,
      excused_count: excusedCount,
      attendance_percentage: attendancePercentage
    };

    student.dependency_counts = {
      enrollments: enrollments.length,
      marks: totalAssessments,
      attendance_records: totalSessions
    };

    return res.status(200).json({
      status: 'success',
      data: student
    });
  } catch (error) {
    console.error('getStudentById error:', error);
    return res.status(500).json({
      status: 'error',
      message: 'An unexpected error occurred while retrieving the student.'
    });
  }
};

/**
 * @route   PUT /api/students/:id
 * @desc    Update student details and linked account status atomically
 * @access  Admin only
 */
const updateStudent = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const studentId = req.validatedStudentId;

    await conn.beginTransaction();

    // 1. Verify student exists
    const [existingStudent] = await conn.query(
      'SELECT * FROM students WHERE student_id = ?',
      [studentId]
    );

    if (existingStudent.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'error',
        message: `Student with ID ${studentId} not found.`
      });
    }

    const {
      roll_number,
      first_name,
      last_name,
      email,
      phone,
      date_of_birth,
      gender,
      admission_date,
      status,
      user_is_active
    } = req.body;

    // 2. Check unique conflicts if roll_number or email is changing
    const checkConditions = [];
    const checkParams = [];

    if (roll_number && roll_number.trim().toUpperCase() !== existingStudent[0].roll_number) {
      checkConditions.push('roll_number = ?');
      checkParams.push(roll_number.trim().toUpperCase());
    }

    if (email && email.trim().toLowerCase() !== existingStudent[0].email.toLowerCase()) {
      checkConditions.push('email = ?');
      checkParams.push(email.trim().toLowerCase());
    }

    if (checkConditions.length > 0) {
      const [conflicts] = await conn.query(
        `SELECT student_id, roll_number, email FROM students WHERE (${checkConditions.join(' OR ')}) AND student_id != ?`,
        [...checkParams, studentId]
      );

      if (conflicts.length > 0) {
        await conn.rollback();
        const isRollConflict = roll_number && conflicts[0].roll_number.toUpperCase() === roll_number.trim().toUpperCase();
        return res.status(409).json({
          status: 'error',
          message: isRollConflict
            ? `Another student already exists with roll number '${roll_number.trim().toUpperCase()}'.`
            : `Another student already exists with email '${email.trim().toLowerCase()}'.`
        });
      }
    }

    // Check linked user email uniqueness if email is changing
    const [linkedUserRows] = await conn.query(
      'SELECT user_id, email FROM users WHERE student_id = ?',
      [studentId]
    );

    if (email !== undefined && linkedUserRows.length > 0) {
      const normalizedEmail = email.trim().toLowerCase();
      const [userEmailConflict] = await conn.query(
        'SELECT user_id FROM users WHERE email = ? AND user_id != ?',
        [normalizedEmail, linkedUserRows[0].user_id]
      );
      if (userEmailConflict.length > 0) {
        await conn.rollback();
        return res.status(409).json({
          status: 'error',
          message: `Another authentication user account already uses email '${normalizedEmail}'.`
        });
      }
    }

    // 3. Build dynamic update set
    const updateFields = [];
    const updateParams = [];

    if (roll_number !== undefined) {
      updateFields.push('roll_number = ?');
      updateParams.push(roll_number.trim().toUpperCase());
    }
    if (first_name !== undefined) {
      updateFields.push('first_name = ?');
      updateParams.push(first_name.trim());
    }
    if (last_name !== undefined) {
      updateFields.push('last_name = ?');
      updateParams.push(last_name.trim());
    }
    if (email !== undefined) {
      updateFields.push('email = ?');
      updateParams.push(email.trim().toLowerCase());
    }
    if (phone !== undefined) {
      updateFields.push('phone = ?');
      updateParams.push(phone && String(phone).trim() ? String(phone).trim() : null);
    }
    if (date_of_birth !== undefined) {
      updateFields.push('date_of_birth = ?');
      updateParams.push(date_of_birth || null);
    }
    if (gender !== undefined) {
      updateFields.push('gender = ?');
      updateParams.push(gender || null);
    }
    if (admission_date !== undefined) {
      updateFields.push('admission_date = ?');
      updateParams.push(admission_date);
    }
    if (status !== undefined) {
      updateFields.push('status = ?');
      updateParams.push(status);
    }

    if (updateFields.length > 0) {
      updateParams.push(studentId);
      await conn.query(
        `UPDATE students SET ${updateFields.join(', ')} WHERE student_id = ?`,
        updateParams
      );
    }

    // 4. Update linked user account if exists (invalidate JWT token_version when disabling login)
    if (linkedUserRows.length > 0) {
      const deactivatedLogin = user_is_active !== undefined && !(user_is_active === true || user_is_active === 1 || user_is_active === '1');
      const deactivatedStudentStatus = status !== undefined && status !== 'Active' && existingStudent[0].status === 'Active';

      if (user_is_active !== undefined) {
        const activeVal = deactivatedLogin ? 0 : 1;
        await conn.query(
          activeVal === 0
            ? 'UPDATE users SET is_active = 0, token_version = token_version + 1 WHERE student_id = ?'
            : 'UPDATE users SET is_active = 1 WHERE student_id = ?',
          [studentId]
        );
      } else if (deactivatedStudentStatus) {
        await conn.query('UPDATE users SET token_version = token_version + 1 WHERE student_id = ?', [studentId]);
      }

      if (email !== undefined) {
        await conn.query('UPDATE users SET email = ? WHERE student_id = ?', [email.trim().toLowerCase(), studentId]);
      }
    }

    await conn.commit();

    // 5. Fetch updated student
    const [updatedRows] = await pool.query(
      `SELECT 
        s.*,
        u.user_id,
        u.email AS user_email,
        u.is_active AS user_is_active,
        u.last_login,
        COUNT(DISTINCT ss.enrollment_id) AS enrollment_count
      FROM students s
      LEFT JOIN users u ON s.student_id = u.student_id
      LEFT JOIN student_semesters ss ON s.student_id = ss.student_id
      WHERE s.student_id = ?
      GROUP BY s.student_id, u.user_id`,
      [studentId]
    );

    return res.status(200).json({
      status: 'success',
      message: 'Student updated successfully',
      data: updatedRows[0]
    });
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error('updateStudent error:', error);
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'A student or user account with this roll number or email already exists.'
      });
    }

    return res.status(500).json({
      status: 'error',
      message: 'An unexpected error occurred while updating the student.'
    });
  } finally {
    conn.release();
  }
};

/**
 * @route   DELETE /api/students/:id
 * @desc    Delete a student only when no dependent academic records exist
 *          (semester enrollments, marks, attendance records).
 *          Never cascade-deletes academic history. Preserves linked user authentication account.
 * @access  Admin only
 */
const deleteStudent = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const studentId = req.validatedStudentId;

    await conn.beginTransaction();

    // 1. Verify student exists
    const [existing] = await conn.query(
      'SELECT student_id, roll_number, first_name, last_name, status FROM students WHERE student_id = ?',
      [studentId]
    );

    if (existing.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'error',
        message: `Student with ID ${studentId} not found.`
      });
    }

    // 2. Check all dependent academic records (enrollments, marks, attendance)
    const [enrollments] = await conn.query(
      'SELECT COUNT(*) AS enrollmentCount FROM student_semesters WHERE student_id = ?',
      [studentId]
    );
    const [marksRows] = await conn.query(
      `SELECT COUNT(*) AS marksCount
       FROM marks m
       JOIN student_semesters ss ON m.enrollment_id = ss.enrollment_id
       WHERE ss.student_id = ?`,
      [studentId]
    );
    const [attRows] = await conn.query(
      `SELECT COUNT(*) AS attendanceCount
       FROM attendance_records ar
       JOIN student_semesters ss ON ar.enrollment_id = ss.enrollment_id
       WHERE ss.student_id = ?`,
      [studentId]
    );

    const enrollmentCount = parseInt(enrollments[0].enrollmentCount, 10) || 0;
    const marksCount = parseInt(marksRows[0].marksCount, 10) || 0;
    const attendanceCount = parseInt(attRows[0].attendanceCount, 10) || 0;

    if (enrollmentCount > 0 || marksCount > 0 || attendanceCount > 0) {
      await conn.rollback();
      const parts = [];
      if (enrollmentCount > 0) parts.push(`${enrollmentCount} semester enrollment(s)`);
      if (marksCount > 0) parts.push(`${marksCount} assessment mark record(s)`);
      if (attendanceCount > 0) parts.push(`${attendanceCount} attendance record(s)`);

      return res.status(409).json({
        status: 'error',
        message: `Cannot delete student: Found ${parts.join(', ')}. Academic history cannot be deleted. Consider setting the student's academic status to 'Inactive' instead.`,
        dependencies: {
          enrollments: enrollmentCount,
          marks: marksCount,
          attendance_records: attendanceCount
        }
      });
    }

    // 3. Delete student record only (users.student_id is SET NULL by MySQL ON DELETE SET NULL)
    await conn.query('DELETE FROM students WHERE student_id = ?', [studentId]);
    await conn.commit();

    return res.status(200).json({
      status: 'success',
      message: `Student '${existing[0].first_name} ${existing[0].last_name}' (ID: ${studentId}) deleted successfully. Associated user account preserved.`,
      data: {
        student_id: studentId,
        roll_number: existing[0].roll_number,
        user_account_preserved: true
      }
    });
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error('deleteStudent error:', error);
    if (error.code === 'ER_ROW_IS_REFERENCED' || error.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({
        status: 'error',
        message: 'Cannot delete student due to existing foreign-key constraints in dependent tables. Consider setting status to Inactive instead.'
      });
    }

    return res.status(500).json({
      status: 'error',
      message: 'An unexpected error occurred while deleting the student.'
    });
  } finally {
    conn.release();
  }
};

module.exports = {
  createStudent,
  getAllStudents,
  getUnlinkedStudentUsers,
  getStudentById,
  updateStudent,
  deleteStudent
};
