/**
 * Student Semester Enrollment Controller
 * Manages individual and bulk student semester registrations, derived subject offerings,
 * status updates, and referential integrity protection.
 */
const { pool } = require('../config/db');
const { checkStudentAccess } = require('../utils/rbacUtils');

const BASE_ENROLLMENT_SELECT = `
  SELECT 
    enr.enrollment_id,
    enr.student_id,
    stu.roll_number,
    stu.first_name,
    stu.last_name,
    stu.email,
    stu.status AS student_status,
    enr.semester_id,
    sem.academic_year_id,
    sem.semester_number,
    sem.term_name,
    ay.year_name,
    enr.enrollment_date,
    enr.enrollment_status,
    enr.created_at,
    enr.updated_at,
    (SELECT COUNT(*) FROM semester_subjects sub_off WHERE sub_off.semester_id = enr.semester_id) AS offering_count,
    (SELECT COUNT(*) FROM marks m WHERE m.enrollment_id = enr.enrollment_id) AS marks_count,
    (SELECT COUNT(*) FROM attendance_records ar WHERE ar.enrollment_id = enr.enrollment_id) AS attendance_count
  FROM student_semesters enr
  JOIN students stu ON enr.student_id = stu.student_id
  JOIN semesters sem ON enr.semester_id = sem.semester_id
  JOIN academic_years ay ON sem.academic_year_id = ay.year_id
`;

/**
 * @route   POST /api/enrollments
 * @desc    Enroll an Active student into a semester
 * @access  Admin only
 */
const enrollStudentInSemester = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { student_id, semester_id, academic_year_id, enrollment_date, enrollment_status } = req.body;
    const stuId = parseInt(student_id, 10);
    const semId = parseInt(semester_id, 10);

    await conn.beginTransaction();

    // 1. Verify student exists and is Active
    const [studentRows] = await conn.query(
      'SELECT student_id, roll_number, first_name, last_name, status FROM students WHERE student_id = ?',
      [stuId]
    );

    if (studentRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'error',
        message: `Student with ID ${stuId} not found.`
      });
    }

    const stu = studentRows[0];
    if (stu.status !== 'Active') {
      await conn.rollback();
      return res.status(400).json({
        status: 'error',
        message: `Cannot enroll student '${stu.first_name} ${stu.last_name}' (${stu.roll_number}): Academic status is '${stu.status}'. Only Active students can be enrolled.`
      });
    }

    // 2. Verify semester exists and matches academic_year_id if provided
    const [semesterRows] = await conn.query(
      'SELECT semester_id, academic_year_id, term_name FROM semesters WHERE semester_id = ?',
      [semId]
    );

    if (semesterRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'error',
        message: `Semester with ID ${semId} not found.`
      });
    }

    if (academic_year_id !== undefined && academic_year_id !== null && academic_year_id !== '') {
      if (Number(semesterRows[0].academic_year_id) !== parseInt(academic_year_id, 10)) {
        await conn.rollback();
        return res.status(400).json({
          status: 'error',
          message: `Selected semester '${semesterRows[0].term_name}' does not belong to the specified Academic Year.`
        });
      }
    }

    // 3. Prevent duplicate enrollment
    const [existing] = await conn.query(
      'SELECT enrollment_id FROM student_semesters WHERE student_id = ? AND semester_id = ?',
      [stuId, semId]
    );

    if (existing.length > 0) {
      await conn.rollback();
      return res.status(409).json({
        status: 'error',
        message: `Student '${stu.first_name} ${stu.last_name}' (${stu.roll_number}) is already enrolled in semester '${semesterRows[0].term_name}'.`
      });
    }

    const regDate = enrollment_date || new Date().toISOString().split('T')[0];
    const status = enrollment_status || 'Enrolled';

    // 4. Insert enrollment
    const [insertResult] = await conn.query(
      `INSERT INTO student_semesters (student_id, semester_id, enrollment_date, enrollment_status)
       VALUES (?, ?, ?, ?)`,
      [stuId, semId, regDate, status]
    );

    await conn.commit();

    const [rows] = await pool.query(
      `${BASE_ENROLLMENT_SELECT} WHERE enr.enrollment_id = ?`,
      [insertResult.insertId]
    );

    return res.status(201).json({
      status: 'success',
      message: 'Student successfully enrolled in semester',
      data: rows[0]
    });
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'This student is already enrolled in this semester.'
      });
    }
    return res.status(500).json({
      status: 'error',
      message: 'Failed to enroll student in semester.'
    });
  } finally {
    conn.release();
  }
};

/**
 * @route   POST /api/enrollments/bulk
 * @desc    Transactional bulk enrollment of multiple students into a semester.
 *          Explicitly reports all succeeded and failed records without silently skipping failures.
 * @access  Admin only
 */
const bulkEnrollStudents = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { student_ids, semester_id, academic_year_id, enrollment_date, enrollment_status } = req.body;
    const semId = parseInt(semester_id, 10);
    const regDate = enrollment_date || new Date().toISOString().split('T')[0];
    const status = enrollment_status || 'Enrolled';

    await conn.beginTransaction();

    // 1. Verify semester exists & matches academic_year_id if provided
    const [semRows] = await conn.query(
      `SELECT s.semester_id, s.academic_year_id, s.term_name, s.semester_number, ay.year_name
       FROM semesters s
       JOIN academic_years ay ON s.academic_year_id = ay.year_id
       WHERE s.semester_id = ?`,
      [semId]
    );

    if (semRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'error',
        message: `Semester with ID ${semId} not found.`
      });
    }

    const semester = semRows[0];

    if (academic_year_id !== undefined && academic_year_id !== null && academic_year_id !== '') {
      if (Number(semester.academic_year_id) !== parseInt(academic_year_id, 10)) {
        await conn.rollback();
        return res.status(400).json({
          status: 'error',
          message: `Selected semester '${semester.term_name}' does not belong to the specified Academic Year.`
        });
      }
    }

    // 2. Fetch candidate students & existing enrollments for this semester
    const parsedIds = student_ids.map(id => parseInt(id, 10));
    const uniqueIds = Array.from(new Set(parsedIds));

    const [studentRows] = await conn.query(
      'SELECT student_id, roll_number, first_name, last_name, status FROM students WHERE student_id IN (?)',
      [uniqueIds]
    );
    const studentMap = new Map(studentRows.map(s => [s.student_id, s]));

    const [existingEnr] = await conn.query(
      'SELECT student_id FROM student_semesters WHERE semester_id = ? AND student_id IN (?)',
      [semId, uniqueIds]
    );
    const alreadyEnrolledSet = new Set(existingEnr.map(e => e.student_id));

    const succeeded = [];
    const failed = [];
    const seenInBatch = new Set();

    for (const stuId of parsedIds) {
      if (seenInBatch.has(stuId)) {
        const s = studentMap.get(stuId);
        failed.push({
          student_id: stuId,
          roll_number: s?.roll_number || null,
          name: s ? `${s.first_name} ${s.last_name}` : null,
          code: 'DUPLICATE_IN_REQUEST',
          reason: 'Duplicate student ID in batch request.'
        });
        continue;
      }
      seenInBatch.add(stuId);

      const stu = studentMap.get(stuId);
      if (!stu) {
        failed.push({
          student_id: stuId,
          roll_number: null,
          name: null,
          code: 'NOT_FOUND',
          reason: `Student with ID ${stuId} does not exist.`
        });
        continue;
      }

      const fullName = `${stu.first_name} ${stu.last_name}`;

      if (stu.status !== 'Active') {
        failed.push({
          student_id: stuId,
          roll_number: stu.roll_number,
          name: fullName,
          student_status: stu.status,
          code: 'INACTIVE_STUDENT',
          reason: `Academic status is '${stu.status}'. Only Active students can be enrolled.`
        });
        continue;
      }

      if (alreadyEnrolledSet.has(stuId)) {
        failed.push({
          student_id: stuId,
          roll_number: stu.roll_number,
          name: fullName,
          student_status: stu.status,
          code: 'DUPLICATE_ENROLLMENT',
          reason: `Already enrolled in ${semester.term_name}.`
        });
        continue;
      }

      await conn.query('SAVEPOINT sp_stu_batch');
      try {
        const [ins] = await conn.query(
          `INSERT INTO student_semesters (student_id, semester_id, enrollment_date, enrollment_status)
           VALUES (?, ?, ?, ?)`,
          [stuId, semId, regDate, status]
        );
        await conn.query('RELEASE SAVEPOINT sp_stu_batch');

        alreadyEnrolledSet.add(stuId);
        succeeded.push({
          enrollment_id: ins.insertId,
          student_id: stuId,
          roll_number: stu.roll_number,
          name: fullName,
          enrollment_date: regDate,
          enrollment_status: status
        });
      } catch (rowError) {
        await conn.query('ROLLBACK TO SAVEPOINT sp_stu_batch').catch(() => {});
        await conn.query('RELEASE SAVEPOINT sp_stu_batch').catch(() => {});
        failed.push({
          student_id: stuId,
          roll_number: stu.roll_number,
          name: fullName,
          student_status: stu.status,
          code: rowError.code === 'ER_DUP_ENTRY' ? 'DUPLICATE_ENROLLMENT' : 'INSERT_FAILED',
          reason: rowError.code === 'ER_DUP_ENTRY'
            ? `Already enrolled in ${semester.term_name}.`
            : (rowError.sqlState === '45000' ? rowError.message : 'Database constraint prevented enrollment.')
        });
      }
    }

    if (succeeded.length > 0) {
      await conn.commit();
    } else {
      await conn.rollback();
    }

    const summary = {
      requested: parsedIds.length,
      succeeded_count: succeeded.length,
      failed_count: failed.length
    };

    let httpStatus = 201;
    let resStatus = 'success';
    let message = `Successfully enrolled ${succeeded.length} student(s) into ${semester.term_name}.`;

    if (succeeded.length > 0 && failed.length > 0) {
      httpStatus = 207;
      resStatus = 'partial';
      message = `Enrolled ${succeeded.length} student(s); ${failed.length} student(s) could not be enrolled.`;
    } else if (succeeded.length === 0) {
      httpStatus = failed.every(f => f.code === 'DUPLICATE_ENROLLMENT') ? 409 : 400;
      resStatus = 'error';
      message = `No students were enrolled (${failed.length} failed).`;
    }

    return res.status(httpStatus).json({
      status: resStatus,
      message,
      data: {
        semester,
        summary,
        succeeded,
        failed
      }
    });
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error('bulkEnrollStudents error:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to process bulk enrollment.'
    });
  } finally {
    conn.release();
  }
};

/**
 * @route   GET /api/enrollments
 * @desc    View enrollments with optional filters, search, sorting, and optional pagination
 * @access  Admin, Teacher, Student
 */
const getAllEnrollments = async (req, res) => {
  try {
    const {
      student_id,
      semester_id,
      academic_year_id,
      status,
      search,
      sort,
      paginate,
      page = 1,
      limit = 50
    } = req.query;

    const conditions = [];
    const params = [];

    if (student_id && (!req.user || req.user.role !== 'Student')) {
      const stuId = parseInt(student_id, 10);
      if (!isNaN(stuId) && stuId > 0) {
        conditions.push('enr.student_id = ?');
        params.push(stuId);
      }
    }

    if (semester_id && semester_id !== 'all') {
      const semId = parseInt(semester_id, 10);
      if (!isNaN(semId) && semId > 0) {
        conditions.push('enr.semester_id = ?');
        params.push(semId);
      }
    }

    if (academic_year_id && academic_year_id !== 'all') {
      const ayId = parseInt(academic_year_id, 10);
      if (!isNaN(ayId) && ayId > 0) {
        conditions.push('sem.academic_year_id = ?');
        params.push(ayId);
      }
    }

    if (status && status !== 'all' && ['Enrolled', 'Completed', 'Dropped'].includes(status)) {
      conditions.push('enr.enrollment_status = ?');
      params.push(status);
    }

    if (search && search.trim()) {
      const term = `%${search.trim()}%`;
      conditions.push(
        `(CAST(stu.student_id AS CHAR) LIKE ? OR stu.roll_number LIKE ? OR stu.first_name LIKE ? OR stu.last_name LIKE ? OR CONCAT(stu.first_name, ' ', stu.last_name) LIKE ? OR stu.email LIKE ?)`
      );
      params.push(term, term, term, term, term, term);
    }

    // Role-based record-level isolation
    const scopeConditions = [];
    const scopeParams = [];
    if (req.user && req.user.role === 'Student') {
      conditions.push('enr.student_id = ?');
      params.push(req.user.student_id);
      scopeConditions.push('enr.student_id = ?');
      scopeParams.push(req.user.student_id);
    } else if (req.user && req.user.role === 'Teacher') {
      const teacherCond = `enr.semester_id IN (SELECT DISTINCT semester_id FROM semester_subjects WHERE teacher_id = ?)`;
      conditions.push(teacherCond);
      params.push(req.user.teacher_id);
      scopeConditions.push(teacherCond);
      scopeParams.push(req.user.teacher_id);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const scopeWhereClause = scopeConditions.length > 0 ? `WHERE ${scopeConditions.join(' AND ')}` : '';

    let orderByClause = 'ay.start_date DESC, sem.semester_number ASC, stu.roll_number ASC';
    if (sort === 'date-desc') {
      orderByClause = 'enr.enrollment_date DESC, enr.enrollment_id DESC';
    } else if (sort === 'date-asc') {
      orderByClause = 'enr.enrollment_date ASC, enr.enrollment_id ASC';
    } else if (sort === 'roll-asc') {
      orderByClause = 'stu.roll_number ASC, ay.start_date DESC';
    } else if (sort === 'roll-desc') {
      orderByClause = 'stu.roll_number DESC, ay.start_date DESC';
    } else if (sort === 'name-asc') {
      orderByClause = 'stu.first_name ASC, stu.last_name ASC';
    } else if (sort === 'id-desc') {
      orderByClause = 'enr.enrollment_id DESC';
    }

    const usePagination = paginate === '1' || paginate === 'true';

    if (!usePagination) {
      const [rows] = await pool.query(
        `${BASE_ENROLLMENT_SELECT} ${whereClause} ORDER BY ${orderByClause}`,
        params
      );

      return res.status(200).json({
        status: 'success',
        data: rows
      });
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const offset = (pageNum - 1) * limitNum;

    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM student_semesters enr
       JOIN students stu ON enr.student_id = stu.student_id
       JOIN semesters sem ON enr.semester_id = sem.semester_id
       JOIN academic_years ay ON sem.academic_year_id = ay.year_id
       ${whereClause}`,
      params
    );
    const total = parseInt(countRows[0].total, 10) || 0;

    const [statsRows] = await pool.query(
      `SELECT
        COUNT(*) AS total_enrollments,
        SUM(CASE WHEN enr.enrollment_status = 'Enrolled' THEN 1 ELSE 0 END) AS active_enrolled,
        SUM(CASE WHEN enr.enrollment_status = 'Completed' THEN 1 ELSE 0 END) AS completed_count,
        SUM(CASE WHEN enr.enrollment_status = 'Dropped' THEN 1 ELSE 0 END) AS dropped_count,
        COUNT(DISTINCT enr.semester_id) AS semesters_covered
       FROM student_semesters enr
       ${scopeWhereClause}`,
      scopeParams
    );

    const [rows] = await pool.query(
      `${BASE_ENROLLMENT_SELECT} ${whereClause} ORDER BY ${orderByClause} LIMIT ? OFFSET ?`,
      [...params, limitNum, offset]
    );

    const st = statsRows[0] || {};

    return res.status(200).json({
      status: 'success',
      data: {
        enrollments: rows,
        pagination: {
          total,
          page: pageNum,
          limit: limitNum,
          totalPages: Math.ceil(total / limitNum) || 1
        },
        stats: {
          total_enrollments: parseInt(st.total_enrollments, 10) || 0,
          active_enrolled: parseInt(st.active_enrolled, 10) || 0,
          completed_count: parseInt(st.completed_count, 10) || 0,
          dropped_count: parseInt(st.dropped_count, 10) || 0,
          semesters_covered: parseInt(st.semesters_covered, 10) || 0
        }
      }
    });
  } catch (error) {
    console.error('getAllEnrollments error:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve enrollments.'
    });
  }
};

/**
 * @route   GET /api/enrollments/:id
 * @desc    View single enrollment with derived semester subject offerings and dependency counts
 * @access  Admin, Teacher, Student
 */
const getEnrollmentById = async (req, res) => {
  try {
    const enrollmentId = req.validatedIds.id;

    const [rows] = await pool.query(
      `${BASE_ENROLLMENT_SELECT} WHERE enr.enrollment_id = ?`,
      [enrollmentId]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Enrollment with ID ${enrollmentId} not found.`
      });
    }

    const enrollment = rows[0];

    const access = await checkStudentAccess(req, enrollment.student_id);
    if (!access.allowed) {
      return res.status(access.status).json({
        status: 'error',
        message: access.message
      });
    }

    // Derived subject offerings for this semester (student subject eligibility comes from semester_subjects)
    const [offerings] = await pool.query(
      `SELECT
        ss.semester_subject_id,
        ss.subject_id,
        sub.subject_code,
        sub.subject_name,
        sub.credits,
        sub.department,
        ss.teacher_id,
        t.teacher_code,
        COALESCE(CONCAT(t.first_name, ' ', t.last_name), ss.faculty_name) AS instructor_name
       FROM semester_subjects ss
       JOIN subjects sub ON ss.subject_id = sub.subject_id
       LEFT JOIN teachers t ON ss.teacher_id = t.teacher_id
       WHERE ss.semester_id = ?
       ORDER BY sub.subject_code ASC`,
      [enrollment.semester_id]
    );

    enrollment.semester_offerings = offerings;
    enrollment.dependency_counts = {
      marks: parseInt(enrollment.marks_count, 10) || 0,
      attendance_records: parseInt(enrollment.attendance_count, 10) || 0
    };

    return res.status(200).json({
      status: 'success',
      data: enrollment
    });
  } catch (error) {
    console.error('getEnrollmentById error:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve enrollment details.'
    });
  }
};

/**
 * @route   GET /api/enrollments/student/:studentId
 * @desc    View enrollments for a particular student
 * @access  Admin, Teacher, Student
 */
const getEnrollmentsByStudent = async (req, res) => {
  try {
    const studentId = req.validatedIds.studentId;

    const access = await checkStudentAccess(req, studentId);
    if (!access.allowed) {
      return res.status(access.status).json({
        status: 'error',
        message: access.message
      });
    }

    const [studentRows] = await pool.query(
      'SELECT student_id, roll_number, first_name, last_name FROM students WHERE student_id = ?',
      [studentId]
    );

    if (studentRows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Student with ID ${studentId} not found.`
      });
    }

    const [rows] = await pool.query(
      `SELECT 
        enr.enrollment_id,
        enr.semester_id,
        sem.academic_year_id,
        sem.semester_number,
        sem.term_name,
        ay.year_name,
        enr.enrollment_date,
        enr.enrollment_status,
        enr.created_at
       FROM student_semesters enr
       JOIN semesters sem ON enr.semester_id = sem.semester_id
       JOIN academic_years ay ON sem.academic_year_id = ay.year_id
       WHERE enr.student_id = ?
       ORDER BY ay.start_date DESC, sem.semester_number ASC`,
      [studentId]
    );

    return res.status(200).json({
      status: 'success',
      data: {
        student: studentRows[0],
        enrollments: rows
      }
    });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve student enrollments.'
    });
  }
};

/**
 * @route   PUT /api/enrollments/:id
 * @desc    Update enrollment details (protected by triggers if semester changes)
 * @access  Admin only
 */
const updateEnrollment = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const enrollmentId = req.validatedIds.id;

    await conn.beginTransaction();

    const [existing] = await conn.query(
      'SELECT * FROM student_semesters WHERE enrollment_id = ?',
      [enrollmentId]
    );

    if (existing.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'error',
        message: `Enrollment with ID ${enrollmentId} not found.`
      });
    }

    const { semester_id, academic_year_id, enrollment_date, enrollment_status } = req.body;

    if (semester_id !== undefined) {
      const nextSemId = parseInt(semester_id, 10);
      const [semRows] = await conn.query(
        'SELECT semester_id, academic_year_id, term_name FROM semesters WHERE semester_id = ?',
        [nextSemId]
      );
      if (semRows.length === 0) {
        await conn.rollback();
        return res.status(404).json({
          status: 'error',
          message: `Semester with ID ${nextSemId} not found.`
        });
      }
      if (academic_year_id !== undefined && academic_year_id !== null && academic_year_id !== '') {
        if (Number(semRows[0].academic_year_id) !== parseInt(academic_year_id, 10)) {
          await conn.rollback();
          return res.status(400).json({
            status: 'error',
            message: `Target semester '${semRows[0].term_name}' does not belong to the specified Academic Year.`
          });
        }
      }

      if (nextSemId !== existing[0].semester_id) {
        const [conflicts] = await conn.query(
          'SELECT enrollment_id FROM student_semesters WHERE student_id = ? AND semester_id = ? AND enrollment_id != ?',
          [existing[0].student_id, nextSemId, enrollmentId]
        );

        if (conflicts.length > 0) {
          await conn.rollback();
          return res.status(409).json({
            status: 'error',
            message: 'Student is already enrolled in the specified target semester.'
          });
        }
      }
    }

    const fields = [];
    const params = [];

    if (semester_id !== undefined) {
      fields.push('semester_id = ?');
      params.push(parseInt(semester_id, 10));
    }
    if (enrollment_date !== undefined) {
      fields.push('enrollment_date = ?');
      params.push(enrollment_date);
    }
    if (enrollment_status !== undefined) {
      fields.push('enrollment_status = ?');
      params.push(enrollment_status);
    }

    params.push(enrollmentId);

    await conn.query(
      `UPDATE student_semesters SET ${fields.join(', ')} WHERE enrollment_id = ?`,
      params
    );

    await conn.commit();

    const [updated] = await pool.query(
      `${BASE_ENROLLMENT_SELECT} WHERE enr.enrollment_id = ?`,
      [enrollmentId]
    );

    return res.status(200).json({
      status: 'success',
      message: 'Enrollment updated successfully',
      data: updated[0]
    });
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error.sqlState === '45000') {
      return res.status(409).json({
        status: 'error',
        message: error.message
      });
    }

    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'This student is already enrolled in the target semester.'
      });
    }

    return res.status(500).json({
      status: 'error',
      message: 'Failed to update enrollment.'
    });
  } finally {
    conn.release();
  }
};

/**
 * @route   DELETE /api/enrollments/:id
 * @desc    Delete enrollment only if no marks or attendance records depend on it
 * @access  Admin only
 */
const deleteEnrollment = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const enrollmentId = req.validatedIds.id;

    await conn.beginTransaction();

    const [existing] = await conn.query(
      'SELECT * FROM student_semesters WHERE enrollment_id = ?',
      [enrollmentId]
    );

    if (existing.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'error',
        message: `Enrollment with ID ${enrollmentId} not found.`
      });
    }

    const [marks] = await conn.query(
      'SELECT COUNT(*) AS count FROM marks WHERE enrollment_id = ?',
      [enrollmentId]
    );
    const [attendance] = await conn.query(
      'SELECT COUNT(*) AS count FROM attendance_records WHERE enrollment_id = ?',
      [enrollmentId]
    );

    const marksCount = parseInt(marks[0].count, 10) || 0;
    const attCount = parseInt(attendance[0].count, 10) || 0;

    if (marksCount > 0 || attCount > 0) {
      await conn.rollback();
      return res.status(409).json({
        status: 'error',
        message: `Cannot delete enrollment: Student has ${marksCount} marks record(s) and ${attCount} attendance record(s) in this semester. Integrity constraints prevent deletion.`,
        dependencies: {
          marks: marksCount,
          attendance_records: attCount
        }
      });
    }

    await conn.query('DELETE FROM student_semesters WHERE enrollment_id = ?', [enrollmentId]);
    await conn.commit();

    return res.status(200).json({
      status: 'success',
      message: `Enrollment (ID: ${enrollmentId}) deleted successfully.`,
      data: { enrollment_id: enrollmentId }
    });
  } catch (error) {
    await conn.rollback().catch(() => {});
    return res.status(500).json({
      status: 'error',
      message: 'Failed to delete enrollment.'
    });
  } finally {
    conn.release();
  }
};

module.exports = {
  enrollStudentInSemester,
  bulkEnrollStudents,
  getAllEnrollments,
  getEnrollmentById,
  getEnrollmentsByStudent,
  updateEnrollment,
  deleteEnrollment
};
