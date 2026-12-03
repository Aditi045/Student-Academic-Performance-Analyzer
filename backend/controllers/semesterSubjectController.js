/**
 * Semester Subject Controller
 * Handles course offerings (assigning subjects to semesters, teacher assignments,
 * academic integrity protection, and detailed offering inquiries).
 */
const { pool } = require('../config/db');

const BASE_OFFERING_SELECT = `
  SELECT 
    ss.semester_subject_id,
    ss.semester_id,
    s.academic_year_id,
    s.semester_number,
    s.term_name,
    ay.year_name,
    ss.subject_id,
    sub.subject_code,
    sub.subject_name,
    sub.credits,
    sub.department,
    ss.teacher_id,
    t.teacher_code,
    t.first_name AS teacher_first_name,
    t.last_name AS teacher_last_name,
    t.department AS teacher_department,
    t.designation AS teacher_designation,
    u.email AS teacher_email,
    COALESCE(NULLIF(TRIM(ss.faculty_name), ''), CONCAT(t.first_name, ' ', t.last_name)) AS resolved_faculty_name,
    ss.faculty_name,
    ss.created_at,
    ss.updated_at,
    (SELECT COUNT(*) FROM student_semesters enr WHERE enr.semester_id = ss.semester_id) AS enrollment_count,
    (SELECT COUNT(*) FROM assessments a WHERE a.semester_subject_id = ss.semester_subject_id) AS assessment_count,
    (SELECT COUNT(*) FROM attendance_sessions ats WHERE ats.semester_subject_id = ss.semester_subject_id) AS session_count
  FROM semester_subjects ss
  JOIN semesters s ON ss.semester_id = s.semester_id
  JOIN academic_years ay ON s.academic_year_id = ay.year_id
  JOIN subjects sub ON ss.subject_id = sub.subject_id
  LEFT JOIN teachers t ON ss.teacher_id = t.teacher_id
  LEFT JOIN users u ON t.user_id = u.user_id
`;

/**
 * @route   POST /api/semester-subjects
 * @desc    Assign a subject to a semester (optionally assigning a Teacher profile)
 * @access  Admin only
 */
const assignSubjectToSemester = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const { semester_id, subject_id, academic_year_id, teacher_id, faculty_name } = req.body;
    const semId = parseInt(semester_id, 10);
    const subId = parseInt(subject_id, 10);

    await conn.beginTransaction();

    // 1. Verify semester exists & matches academic_year_id if provided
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

    // 2. Verify subject exists
    const [subjectRows] = await conn.query(
      'SELECT subject_id, subject_code, subject_name FROM subjects WHERE subject_id = ?',
      [subId]
    );

    if (subjectRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'error',
        message: `Subject with ID ${subId} not found.`
      });
    }

    // 3. Verify teacher exists if teacher_id provided
    let resolvedTeacherId = null;
    let resolvedFacultyName = faculty_name && String(faculty_name).trim() ? String(faculty_name).trim() : null;

    if (teacher_id !== undefined && teacher_id !== null && teacher_id !== '') {
      const parsedTeacherId = parseInt(teacher_id, 10);
      const [teacherRows] = await conn.query(
        'SELECT teacher_id, first_name, last_name FROM teachers WHERE teacher_id = ?',
        [parsedTeacherId]
      );

      if (teacherRows.length === 0) {
        await conn.rollback();
        return res.status(404).json({
          status: 'error',
          message: `Teacher with ID ${parsedTeacherId} not found.`
        });
      }

      resolvedTeacherId = parsedTeacherId;
      if (!resolvedFacultyName) {
        resolvedFacultyName = `${teacherRows[0].first_name} ${teacherRows[0].last_name}`.trim();
      }
    }

    // 4. Check duplicate assignment
    const [existing] = await conn.query(
      'SELECT semester_subject_id FROM semester_subjects WHERE semester_id = ? AND subject_id = ?',
      [semId, subId]
    );

    if (existing.length > 0) {
      await conn.rollback();
      return res.status(409).json({
        status: 'error',
        message: `Subject '${subjectRows[0].subject_code}' is already assigned to semester '${semesterRows[0].term_name}'.`
      });
    }

    // 5. Insert mapping
    const [insertResult] = await conn.query(
      `INSERT INTO semester_subjects (semester_id, subject_id, teacher_id, faculty_name)
       VALUES (?, ?, ?, ?)`,
      [semId, subId, resolvedTeacherId, resolvedFacultyName]
    );

    await conn.commit();

    const [rows] = await pool.query(
      `${BASE_OFFERING_SELECT} WHERE ss.semester_subject_id = ?`,
      [insertResult.insertId]
    );

    return res.status(201).json({
      status: 'success',
      message: 'Subject successfully assigned to semester',
      data: rows[0]
    });
  } catch (error) {
    await conn.rollback().catch(() => {});
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'This subject is already assigned to this semester.'
      });
    }
    return res.status(500).json({
      status: 'error',
      message: 'Failed to assign subject to semester.'
    });
  } finally {
    conn.release();
  }
};

/**
 * @route   GET /api/semester-subjects
 * @desc    View course offerings with optional filtering, search, sorting, and optional pagination
 * @access  Admin, Teacher, Student
 */
const getAllSemesterSubjects = async (req, res) => {
  try {
    const {
      semester_id,
      subject_id,
      academic_year_id,
      department,
      teacher_id,
      search,
      sort,
      paginate,
      page = 1,
      limit = 50
    } = req.query;

    const conditions = [];
    const params = [];

    if (semester_id && semester_id !== 'all') {
      const semId = parseInt(semester_id, 10);
      if (!isNaN(semId) && semId > 0) {
        conditions.push('ss.semester_id = ?');
        params.push(semId);
      }
    }

    if (subject_id && subject_id !== 'all') {
      const subId = parseInt(subject_id, 10);
      if (!isNaN(subId) && subId > 0) {
        conditions.push('ss.subject_id = ?');
        params.push(subId);
      }
    }

    if (academic_year_id && academic_year_id !== 'all') {
      const ayId = parseInt(academic_year_id, 10);
      if (!isNaN(ayId) && ayId > 0) {
        conditions.push('s.academic_year_id = ?');
        params.push(ayId);
      }
    }

    if (department && department !== 'all' && department.trim()) {
      conditions.push('sub.department = ?');
      params.push(department.trim());
    }

    if (teacher_id && teacher_id !== 'all') {
      if (teacher_id === 'unassigned') {
        conditions.push('ss.teacher_id IS NULL');
      } else if (teacher_id === 'assigned') {
        conditions.push('ss.teacher_id IS NOT NULL');
      } else {
        const tId = parseInt(teacher_id, 10);
        if (!isNaN(tId) && tId > 0) {
          conditions.push('ss.teacher_id = ?');
          params.push(tId);
        }
      }
    }

    if (search && search.trim()) {
      const term = `%${search.trim()}%`;
      conditions.push(
        `(CAST(ss.semester_subject_id AS CHAR) LIKE ? OR sub.subject_code LIKE ? OR sub.subject_name LIKE ? OR sub.department LIKE ? OR s.term_name LIKE ? OR ay.year_name LIKE ? OR ss.faculty_name LIKE ? OR t.teacher_code LIKE ? OR CONCAT(t.first_name, ' ', t.last_name) LIKE ?)`
      );
      params.push(term, term, term, term, term, term, term, term, term);
    }

    // Teacher & Student isolation
    const scopeConditions = [];
    const scopeParams = [];
    if (req.user && req.user.role === 'Teacher') {
      conditions.push('ss.teacher_id = ?');
      params.push(req.user.teacher_id);
      scopeConditions.push('ss.teacher_id = ?');
      scopeParams.push(req.user.teacher_id);
    } else if (req.user && req.user.role === 'Student') {
      const stuScope = 'ss.semester_id IN (SELECT DISTINCT semester_id FROM student_semesters WHERE student_id = ?)';
      conditions.push(stuScope);
      params.push(req.user.student_id);
      scopeConditions.push(stuScope);
      scopeParams.push(req.user.student_id);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
    const scopeWhereClause = scopeConditions.length > 0 ? `WHERE ${scopeConditions.join(' AND ')}` : '';

    let orderByClause = 'ay.start_date DESC, s.semester_number ASC, sub.subject_code ASC';
    if (sort === 'id-asc') {
      orderByClause = 'ss.semester_subject_id ASC';
    } else if (sort === 'id-desc') {
      orderByClause = 'ss.semester_subject_id DESC';
    } else if (sort === 'code-asc') {
      orderByClause = 'sub.subject_code ASC, ay.start_date DESC';
    } else if (sort === 'code-desc') {
      orderByClause = 'sub.subject_code DESC, ay.start_date DESC';
    } else if (sort === 'name-asc') {
      orderByClause = 'sub.subject_name ASC';
    } else if (sort === 'credits-desc') {
      orderByClause = 'sub.credits DESC, sub.subject_code ASC';
    } else if (sort === 'enrollments-desc') {
      orderByClause = 'enrollment_count DESC, sub.subject_code ASC';
    } else if (sort === 'term-desc') {
      orderByClause = 'ay.start_date DESC, s.semester_number DESC, sub.subject_code ASC';
    }

    const usePagination = paginate === '1' || paginate === 'true';

    if (!usePagination) {
      const [rows] = await pool.query(
        `${BASE_OFFERING_SELECT} ${whereClause} ORDER BY ${orderByClause}`,
        params
      );

      const safeRows = (req.user && req.user.role === 'Student')
        ? rows.map(({ enrollment_count, teacher_email, ...rest }) => rest)
        : rows;

      return res.status(200).json({
        status: 'success',
        data: safeRows
      });
    }

    const pageNum = Math.max(1, parseInt(page, 10) || 1);
    const limitNum = Math.min(100, Math.max(1, parseInt(limit, 10) || 50));
    const offset = (pageNum - 1) * limitNum;

    const [countRows] = await pool.query(
      `SELECT COUNT(*) AS total
       FROM semester_subjects ss
       JOIN semesters s ON ss.semester_id = s.semester_id
       JOIN academic_years ay ON s.academic_year_id = ay.year_id
       JOIN subjects sub ON ss.subject_id = sub.subject_id
       LEFT JOIN teachers t ON ss.teacher_id = t.teacher_id
       ${whereClause}`,
      params
    );
    const total = parseInt(countRows[0].total, 10) || 0;

    const [statsRows] = await pool.query(
      `SELECT
        COUNT(*) AS total_offerings,
        COUNT(DISTINCT CASE WHEN ss.teacher_id IS NOT NULL THEN ss.teacher_id END) AS assigned_teachers,
        SUM(CASE WHEN ss.teacher_id IS NULL THEN 1 ELSE 0 END) AS unassigned_offerings,
        (SELECT COUNT(DISTINCT enr.student_id)
         FROM student_semesters enr
         WHERE enr.semester_id IN (
           SELECT DISTINCT ss2.semester_id FROM semester_subjects ss2 ${scopeWhereClause.replace(/ss\./g, 'ss2.')}
         )) AS enrolled_students
       FROM semester_subjects ss
       ${scopeWhereClause}`,
      [...scopeParams, ...scopeParams]
    );

    const [rows] = await pool.query(
      `${BASE_OFFERING_SELECT} ${whereClause} ORDER BY ${orderByClause} LIMIT ? OFFSET ?`,
      [...params, limitNum, offset]
    );

    const isStudent = req.user && req.user.role === 'Student';
    const safeRows = isStudent
      ? rows.map(({ enrollment_count, teacher_email, ...rest }) => rest)
      : rows;

    const st = statsRows[0] || {};

    return res.status(200).json({
      status: 'success',
      data: {
        offerings: safeRows,
        pagination: {
          total,
          page: pageNum,
          limit: limitNum,
          totalPages: Math.ceil(total / limitNum) || 1
        },
        stats: {
          total_offerings: parseInt(st.total_offerings, 10) || 0,
          assigned_teachers: parseInt(st.assigned_teachers, 10) || 0,
          unassigned_offerings: parseInt(st.unassigned_offerings, 10) || 0,
          enrolled_students: isStudent ? null : (parseInt(st.enrolled_students, 10) || 0)
        }
      }
    });
  } catch (error) {
    console.error('getAllSemesterSubjects error:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve semester subjects.'
    });
  }
};

/**
 * @route   GET /api/semester-subjects/:id
 * @desc    View single course offering with teacher profile, dependency counts, and enrolled students
 * @access  Admin, Teacher, Student
 */
const getSemesterSubjectById = async (req, res) => {
  try {
    const mappingId = req.validatedIds.id;

    const [rows] = await pool.query(
      `${BASE_OFFERING_SELECT} WHERE ss.semester_subject_id = ?`,
      [mappingId]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Semester-subject mapping with ID ${mappingId} not found.`
      });
    }

    const offering = rows[0];

    // Teacher isolation check
    if (req.user && req.user.role === 'Teacher' && offering.teacher_id !== req.user.teacher_id) {
      return res.status(403).json({
        status: 'error',
        message: 'Forbidden: You are not assigned to teach this semester subject offering.'
      });
    }

    // Student isolation check: student must be enrolled in this offering's semester
    if (req.user && req.user.role === 'Student') {
      const [enrCheck] = await pool.query(
        'SELECT 1 FROM student_semesters WHERE student_id = ? AND semester_id = ? LIMIT 1',
        [req.user.student_id, offering.semester_id]
      );
      if (enrCheck.length === 0) {
        return res.status(403).json({
          status: 'error',
          message: 'Forbidden: You are not enrolled in this semester subject offering.'
        });
      }
      delete offering.enrollment_count;
      delete offering.teacher_email;
    } else {
      const [marksRows] = await pool.query(
        `SELECT COUNT(*) AS count
         FROM marks m
         JOIN assessments a ON m.assessment_id = a.assessment_id
         WHERE a.semester_subject_id = ?`,
        [mappingId]
      );

      const [attRows] = await pool.query(
        `SELECT COUNT(*) AS count
         FROM attendance_records ar
         JOIN attendance_sessions ats ON ar.session_id = ats.session_id
         WHERE ats.semester_subject_id = ?`,
        [mappingId]
      );

      offering.dependency_counts = {
        assessments: parseInt(offering.assessment_count, 10) || 0,
        attendance_sessions: parseInt(offering.session_count, 10) || 0,
        marks: parseInt(marksRows[0].count, 10) || 0,
        attendance_records: parseInt(attRows[0].count, 10) || 0
      };
    }

    // Enrolled students in this offering's semester (not exposed if Student role queries another student)
    if (!req.user || req.user.role !== 'Student') {
      const [students] = await pool.query(
        `SELECT
          enr.enrollment_id,
          enr.student_id,
          stu.roll_number,
          stu.first_name,
          stu.last_name,
          stu.status AS student_status,
          enr.enrollment_status,
          enr.enrollment_date
         FROM student_semesters enr
         JOIN students stu ON enr.student_id = stu.student_id
         WHERE enr.semester_id = ?
         ORDER BY stu.roll_number ASC`,
        [offering.semester_id]
      );
      offering.enrolled_students = students;
    }

    return res.status(200).json({
      status: 'success',
      data: offering
    });
  } catch (error) {
    console.error('getSemesterSubjectById error:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve semester-subject mapping.'
    });
  }
};

/**
 * @route   PUT /api/semester-subjects/:id
 * @desc    Update course offering details & assign/change responsible Teacher profile
 *          Blocks changing semester_id or subject_id if assessments, sessions, marks, or attendance exist.
 * @access  Admin only
 */
const updateSemesterSubject = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const mappingId = req.validatedIds.id;
    const { semester_id, subject_id, academic_year_id, teacher_id, faculty_name } = req.body;

    await conn.beginTransaction();

    const [existingRows] = await conn.query(
      'SELECT * FROM semester_subjects WHERE semester_subject_id = ?',
      [mappingId]
    );

    if (existingRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'error',
        message: `Course offering with ID ${mappingId} not found.`
      });
    }

    const current = existingRows[0];

    // Check historical academic dependencies
    const [asmRows] = await conn.query('SELECT COUNT(*) AS c FROM assessments WHERE semester_subject_id = ?', [mappingId]);
    const [sessRows] = await conn.query('SELECT COUNT(*) AS c FROM attendance_sessions WHERE semester_subject_id = ?', [mappingId]);
    const [marksRows] = await conn.query(
      'SELECT COUNT(*) AS c FROM marks m JOIN assessments a ON m.assessment_id = a.assessment_id WHERE a.semester_subject_id = ?',
      [mappingId]
    );
    const [attRows] = await conn.query(
      'SELECT COUNT(*) AS c FROM attendance_records ar JOIN attendance_sessions ats ON ar.session_id = ats.session_id WHERE ats.semester_subject_id = ?',
      [mappingId]
    );

    const asmCount = parseInt(asmRows[0].c, 10) || 0;
    const sessCount = parseInt(sessRows[0].c, 10) || 0;
    const marksCount = parseInt(marksRows[0].c, 10) || 0;
    const attCount = parseInt(attRows[0].c, 10) || 0;
    const hasAcademicRecords = asmCount > 0 || sessCount > 0 || marksCount > 0 || attCount > 0;

    const nextSemId = semester_id !== undefined ? parseInt(semester_id, 10) : current.semester_id;
    const nextSubId = subject_id !== undefined ? parseInt(subject_id, 10) : current.subject_id;

    if ((nextSemId !== current.semester_id || nextSubId !== current.subject_id) && hasAcademicRecords) {
      await conn.rollback();
      return res.status(409).json({
        status: 'error',
        message: `Cannot change semester or subject on an offering with existing academic records (${asmCount} assessment(s), ${sessCount} session(s), ${marksCount} mark(s), ${attCount} attendance record(s)). Only teacher assignment may be updated.`,
        dependencies: {
          assessments: asmCount,
          attendance_sessions: sessCount,
          marks: marksCount,
          attendance_records: attCount
        }
      });
    }

    // Validate semester & academic year consistency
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
          message: `Selected semester '${semRows[0].term_name}' does not belong to the specified Academic Year.`
        });
      }
    }

    // Validate subject exists
    const [subRows] = await conn.query(
      'SELECT subject_id, subject_code FROM subjects WHERE subject_id = ?',
      [nextSubId]
    );
    if (subRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'error',
        message: `Subject with ID ${nextSubId} not found.`
      });
    }

    // Check unique (semester_id, subject_id) conflict
    if (nextSemId !== current.semester_id || nextSubId !== current.subject_id) {
      const [dupRows] = await conn.query(
        'SELECT semester_subject_id FROM semester_subjects WHERE semester_id = ? AND subject_id = ? AND semester_subject_id != ?',
        [nextSemId, nextSubId, mappingId]
      );
      if (dupRows.length > 0) {
        await conn.rollback();
        return res.status(409).json({
          status: 'error',
          message: `Subject '${subRows[0].subject_code}' is already offered in semester '${semRows[0].term_name}'.`
        });
      }
    }

    // Resolve teacher_id and faculty_name
    const fields = [];
    const params = [];

    if (semester_id !== undefined) {
      fields.push('semester_id = ?');
      params.push(nextSemId);
    }
    if (subject_id !== undefined) {
      fields.push('subject_id = ?');
      params.push(nextSubId);
    }

    let autoFacultyName = undefined;
    if (teacher_id !== undefined) {
      if (teacher_id === null || teacher_id === '') {
        fields.push('teacher_id = ?');
        params.push(null);
        if (faculty_name === undefined) {
          autoFacultyName = null;
        }
      } else {
        const parsedTid = parseInt(teacher_id, 10);
        const [tRows] = await conn.query(
          'SELECT teacher_id, first_name, last_name FROM teachers WHERE teacher_id = ?',
          [parsedTid]
        );
        if (tRows.length === 0) {
          await conn.rollback();
          return res.status(404).json({
            status: 'error',
            message: `Teacher with ID ${parsedTid} not found.`
          });
        }
        fields.push('teacher_id = ?');
        params.push(parsedTid);
        if (faculty_name === undefined || !String(faculty_name).trim()) {
          autoFacultyName = `${tRows[0].first_name} ${tRows[0].last_name}`.trim();
        }
      }
    }

    if (faculty_name !== undefined && faculty_name !== null && String(faculty_name).trim() !== '') {
      fields.push('faculty_name = ?');
      params.push(String(faculty_name).trim());
    } else if (autoFacultyName !== undefined) {
      fields.push('faculty_name = ?');
      params.push(autoFacultyName);
    } else if (faculty_name === null || faculty_name === '') {
      fields.push('faculty_name = ?');
      params.push(null);
    }

    if (fields.length > 0) {
      params.push(mappingId);
      await conn.query(
        `UPDATE semester_subjects SET ${fields.join(', ')} WHERE semester_subject_id = ?`,
        params
      );
    }

    await conn.commit();

    const [updatedRows] = await pool.query(
      `${BASE_OFFERING_SELECT} WHERE ss.semester_subject_id = ?`,
      [mappingId]
    );

    return res.status(200).json({
      status: 'success',
      message: 'Course offering updated successfully',
      data: updatedRows[0]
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
        message: 'This subject is already assigned to the target semester.'
      });
    }
    console.error('updateSemesterSubject error:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to update course offering.'
    });
  } finally {
    conn.release();
  }
};

/**
 * @route   DELETE /api/semester-subjects/:id
 * @desc    Remove a mapping only if no assessments, sessions, marks, or attendance depend on it
 * @access  Admin only
 */
const removeSemesterSubject = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const mappingId = req.validatedIds.id;

    await conn.beginTransaction();

    const [existing] = await conn.query(
      'SELECT * FROM semester_subjects WHERE semester_subject_id = ?',
      [mappingId]
    );

    if (existing.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'error',
        message: `Semester-subject mapping with ID ${mappingId} not found.`
      });
    }

    // Check dependent assessments, attendance sessions, marks & attendance records
    const [assessments] = await conn.query(
      'SELECT COUNT(*) AS count FROM assessments WHERE semester_subject_id = ?',
      [mappingId]
    );
    const [sessions] = await conn.query(
      'SELECT COUNT(*) AS count FROM attendance_sessions WHERE semester_subject_id = ?',
      [mappingId]
    );
    const [marks] = await conn.query(
      'SELECT COUNT(*) AS count FROM marks m JOIN assessments a ON m.assessment_id = a.assessment_id WHERE a.semester_subject_id = ?',
      [mappingId]
    );
    const [attRecords] = await conn.query(
      'SELECT COUNT(*) AS count FROM attendance_records ar JOIN attendance_sessions ats ON ar.session_id = ats.session_id WHERE ats.semester_subject_id = ?',
      [mappingId]
    );

    const assessmentCount = parseInt(assessments[0].count, 10) || 0;
    const sessionCount = parseInt(sessions[0].count, 10) || 0;
    const marksCount = parseInt(marks[0].count, 10) || 0;
    const attCount = parseInt(attRecords[0].count, 10) || 0;

    if (assessmentCount > 0 || sessionCount > 0 || marksCount > 0 || attCount > 0) {
      await conn.rollback();
      return res.status(409).json({
        status: 'error',
        message: `Cannot remove offering: It has ${assessmentCount} assessment(s) and ${sessionCount} attendance session(s) depending on it. Foreign-key integrity prevents deletion.`,
        dependencies: {
          assessments: assessmentCount,
          attendance_sessions: sessionCount,
          marks: marksCount,
          attendance_records: attCount
        }
      });
    }

    await conn.query('DELETE FROM semester_subjects WHERE semester_subject_id = ?', [mappingId]);
    await conn.commit();

    return res.status(200).json({
      status: 'success',
      message: `Semester-subject mapping (ID: ${mappingId}) removed successfully.`,
      data: { semester_subject_id: mappingId }
    });
  } catch (error) {
    await conn.rollback().catch(() => {});
    return res.status(500).json({
      status: 'error',
      message: 'Failed to remove semester-subject mapping.'
    });
  } finally {
    conn.release();
  }
};

module.exports = {
  assignSubjectToSemester,
  getAllSemesterSubjects,
  getSemesterSubjectById,
  updateSemesterSubject,
  removeSemesterSubject
};
