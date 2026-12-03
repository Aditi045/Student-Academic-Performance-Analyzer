/**
 * Student Portal Controller (Self-Scoped Student Dashboard APIs)
 *
 * Security & Isolation:
 * - Identity is derived exclusively from req.user.student_id & req.user.user_id
 *   (validated on every request by authenticate + authorize('Student')).
 * - Any student_id supplied in query/body is ignored; no URL :student_id param exists.
 * - Parameterized SQL queries only; zero password_hash or token_version exposure.
 * - Zero fabricated grades or hard-coded grading thresholds.
 * - Attendance follows institutional Excused-exclusion rubric:
 *     Attended = Present + Late
 *     Evaluated = Present + Late + Absent
 *     If Evaluated === 0 -> attendance_percentage = null, eligibility_status = "Not Evaluated".
 */
const { pool } = require('../config/db');

const DEFAULT_ATTENDANCE_THRESHOLD = 75.00;

function parsePositiveInt(val) {
  if (val === undefined || val === null || val === '' || val === 'all') return null;
  const num = parseInt(val, 10);
  return !isNaN(num) && num > 0 ? num : null;
}

function parseThreshold(val) {
  if (val === undefined || val === null || val === '') return DEFAULT_ATTENDANCE_THRESHOLD;
  const num = parseFloat(val);
  if (isNaN(num) || num < 0 || num > 100) return DEFAULT_ATTENDANCE_THRESHOLD;
  return parseFloat(num.toFixed(2));
}

function computeAttendanceMetrics(row, threshold = DEFAULT_ATTENDANCE_THRESHOLD) {
  const totalMarked = parseInt(row.total_records_marked, 10) || 0;
  const presentCount = parseInt(row.present_count, 10) || 0;
  const lateCount = parseInt(row.late_count, 10) || 0;
  const absentCount = parseInt(row.absent_count, 10) || 0;
  const excusedCount = parseInt(row.excused_count, 10) || 0;
  const attendedCount = presentCount + lateCount;
  const evaluatedCount = attendedCount + absentCount;

  const percentage = evaluatedCount > 0
    ? parseFloat(((attendedCount / evaluatedCount) * 100).toFixed(2))
    : null;

  let eligibilityStatus = 'Not Evaluated';
  if (evaluatedCount > 0 && percentage !== null) {
    eligibilityStatus = percentage >= threshold ? 'Eligible' : 'Low Attendance / Ineligible';
  }

  return {
    total_records_marked: totalMarked,
    present_count: presentCount,
    late_count: lateCount,
    absent_count: absentCount,
    excused_count: excusedCount,
    attended_count: attendedCount,
    evaluated_count: evaluatedCount,
    attendance_percentage: percentage,
    threshold_percentage: threshold,
    eligibility_status: eligibilityStatus
  };
}

async function fetchSafeStudentProfile(studentId, userId) {
  const [rows] = await pool.query(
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
      s.status AS academic_status,
      s.created_at,
      s.updated_at,
      u.user_id,
      u.email AS account_email,
      u.role,
      u.is_active AS account_is_active,
      u.last_login,
      u.created_at AS account_created_at
     FROM students s
     LEFT JOIN users u ON u.student_id = s.student_id AND u.user_id = ?
     WHERE s.student_id = ?`,
    [userId, studentId]
  );

  if (rows.length === 0) return null;
  const r = rows[0];
  return {
    student_id: r.student_id,
    roll_number: r.roll_number,
    first_name: r.first_name,
    last_name: r.last_name,
    email: r.email,
    phone: r.phone,
    date_of_birth: r.date_of_birth,
    gender: r.gender,
    admission_date: r.admission_date,
    academic_status: r.academic_status,
    created_at: r.created_at,
    account: {
      user_id: r.user_id,
      email: r.account_email || r.email,
      role: r.role || 'Student',
      account_status: r.account_is_active ? 'Active' : 'Disabled',
      last_login: r.last_login,
      created_at: r.account_created_at
    }
  };
}

async function fetchStudentEnrollments(studentId) {
  const [rows] = await pool.query(
    `SELECT
      enr.enrollment_id,
      enr.semester_id,
      enr.enrollment_date,
      enr.enrollment_status,
      sem.academic_year_id,
      sem.semester_number,
      sem.term_name,
      sem.start_date AS semester_start_date,
      sem.end_date AS semester_end_date,
      ay.year_name,
      ay.start_date AS ay_start_date,
      ay.end_date AS ay_end_date
     FROM student_semesters enr
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     WHERE enr.student_id = ?
     ORDER BY ay.start_date DESC, sem.semester_number DESC`,
    [studentId]
  );

  return rows;
}

function resolveCurrentSemester(enrollments) {
  if (!Array.isArray(enrollments) || enrollments.length === 0) return null;
  const now = new Date();
  const activeByDate = enrollments.find(e => {
    if (e.enrollment_status !== 'Enrolled') return false;
    const start = new Date(e.semester_start_date);
    const end = new Date(e.semester_end_date);
    return !isNaN(start.getTime()) && !isNaN(end.getTime()) && now >= start && now <= end;
  });
  if (activeByDate) return activeByDate;

  const activeEnrolled = enrollments.find(e => e.enrollment_status === 'Enrolled');
  return activeEnrolled || enrollments[0];
}

async function fetchStudentCourses(studentId, filters = {}) {
  const conditions = ['enr.student_id = ?'];
  const params = [studentId];

  const semId = parsePositiveInt(filters.semester_id);
  if (semId) {
    conditions.push('enr.semester_id = ?');
    params.push(semId);
  }

  const ayId = parsePositiveInt(filters.academic_year_id);
  if (ayId) {
    conditions.push('sem.academic_year_id = ?');
    params.push(ayId);
  }

  if (filters.search && String(filters.search).trim()) {
    const term = `%${String(filters.search).trim()}%`;
    conditions.push(
      `(sub.subject_code LIKE ? OR sub.subject_name LIKE ? OR sub.department LIKE ? OR sem.term_name LIKE ? OR ay.year_name LIKE ? OR COALESCE(NULLIF(TRIM(ss.faculty_name), ''), CONCAT(t.first_name, ' ', t.last_name)) LIKE ?)`
    );
    params.push(term, term, term, term, term, term);
  }

  const [rows] = await pool.query(
    `SELECT
      enr.enrollment_id,
      enr.enrollment_status,
      enr.enrollment_date,
      ss.semester_subject_id,
      ss.semester_id,
      sem.semester_number,
      sem.term_name,
      sem.start_date AS semester_start_date,
      sem.end_date AS semester_end_date,
      sem.academic_year_id,
      ay.year_name,
      sub.subject_id,
      sub.subject_code,
      sub.subject_name,
      sub.credits,
      sub.department,
      ss.teacher_id,
      t.teacher_code,
      t.department AS teacher_department,
      t.designation AS teacher_designation,
      COALESCE(NULLIF(TRIM(ss.faculty_name), ''), CONCAT(t.first_name, ' ', t.last_name)) AS instructor_name,
      (SELECT COUNT(*) FROM assessments a WHERE a.semester_subject_id = ss.semester_subject_id) AS assessments_total,
      (SELECT COUNT(*) FROM marks m JOIN assessments a2 ON m.assessment_id = a2.assessment_id WHERE a2.semester_subject_id = ss.semester_subject_id AND m.enrollment_id = enr.enrollment_id) AS assessments_completed,
      (SELECT COUNT(*) FROM attendance_sessions ats WHERE ats.semester_subject_id = ss.semester_subject_id) AS sessions_total
     FROM student_semesters enr
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     LEFT JOIN teachers t ON ss.teacher_id = t.teacher_id
     WHERE ${conditions.join(' AND ')}
     ORDER BY ay.start_date DESC, sem.semester_number DESC, sub.subject_code ASC`,
    params
  );

  return rows.map(r => ({
    ...r,
    credits: parseFloat(r.credits),
    assessments_total: parseInt(r.assessments_total, 10) || 0,
    assessments_completed: parseInt(r.assessments_completed, 10) || 0,
    sessions_total: parseInt(r.sessions_total, 10) || 0
  }));
}

async function fetchStudentAttendanceAggregates(studentId, filters = {}) {
  const threshold = parseThreshold(filters.threshold);
  const conditions = ['enr.student_id = ?'];
  const params = [studentId];

  const semId = parsePositiveInt(filters.semester_id);
  if (semId) {
    conditions.push('enr.semester_id = ?');
    params.push(semId);
  }

  const semSubId = parsePositiveInt(filters.semester_subject_id);
  if (semSubId) {
    conditions.push('ss.semester_subject_id = ?');
    params.push(semSubId);
  }

  const [subjectRows] = await pool.query(
    `SELECT
      ss.semester_subject_id,
      ss.semester_id,
      sem.term_name,
      sem.semester_number,
      ay.year_name,
      s.subject_id,
      s.subject_code,
      s.subject_name,
      s.credits,
      COALESCE(NULLIF(TRIM(ss.faculty_name), ''), CONCAT(t.first_name, ' ', t.last_name)) AS instructor_name,
      COUNT(ar.attendance_id) AS total_records_marked,
      COALESCE(SUM(CASE WHEN ar.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Late' THEN 1 ELSE 0 END), 0) AS late_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Excused' THEN 1 ELSE 0 END), 0) AS excused_count
     FROM student_semesters enr
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects s ON ss.subject_id = s.subject_id
     LEFT JOIN teachers t ON ss.teacher_id = t.teacher_id
     LEFT JOIN attendance_sessions ats ON ats.semester_subject_id = ss.semester_subject_id
     LEFT JOIN attendance_records ar ON ar.session_id = ats.session_id AND ar.enrollment_id = enr.enrollment_id
     WHERE ${conditions.join(' AND ')}
     GROUP BY ss.semester_subject_id, ss.semester_id, sem.term_name, sem.semester_number, ay.year_name, s.subject_id, s.subject_code, s.subject_name, s.credits, instructor_name
     ORDER BY ay.start_date DESC, sem.semester_number DESC, s.subject_code ASC`,
    params
  );

  const subjects = subjectRows.map(r => ({
    semester_subject_id: r.semester_subject_id,
    semester_id: r.semester_id,
    term_name: r.term_name,
    semester_number: r.semester_number,
    year_name: r.year_name,
    subject_id: r.subject_id,
    subject_code: r.subject_code,
    subject_name: r.subject_name,
    credits: parseFloat(r.credits),
    instructor_name: r.instructor_name || null,
    ...computeAttendanceMetrics(r, threshold)
  }));

  const totals = subjects.reduce((acc, s) => {
    acc.total_records_marked += s.total_records_marked;
    acc.present_count += s.present_count;
    acc.late_count += s.late_count;
    acc.absent_count += s.absent_count;
    acc.excused_count += s.excused_count;
    return acc;
  }, { total_records_marked: 0, present_count: 0, late_count: 0, absent_count: 0, excused_count: 0 });

  const overallSummary = computeAttendanceMetrics(totals, threshold);

  return { summary: overallSummary, subjects };
}

async function fetchStudentSubjectMarksSummaries(studentId, filters = {}) {
  const conditions = ['enr.student_id = ?'];
  const params = [studentId];

  const semId = parsePositiveInt(filters.semester_id);
  if (semId) {
    conditions.push('enr.semester_id = ?');
    params.push(semId);
  }

  const semSubId = parsePositiveInt(filters.semester_subject_id);
  if (semSubId) {
    conditions.push('ss.semester_subject_id = ?');
    params.push(semSubId);
  }

  const [rows] = await pool.query(
    `SELECT
      ss.semester_subject_id,
      ss.semester_id,
      sem.term_name,
      sem.semester_number,
      ay.year_name,
      s.subject_id,
      s.subject_code,
      s.subject_name,
      s.credits,
      COALESCE(NULLIF(TRIM(ss.faculty_name), ''), CONCAT(t.first_name, ' ', t.last_name)) AS instructor_name,
      COUNT(a.assessment_id) AS assessments_total,
      COUNT(m.mark_id) AS assessments_evaluated,
      COALESCE(SUM(CASE WHEN m.mark_id IS NOT NULL THEN m.marks_obtained ELSE 0 END), 0) AS total_marks_obtained,
      COALESCE(SUM(CASE WHEN m.mark_id IS NOT NULL THEN a.max_marks ELSE 0 END), 0) AS total_max_marks_evaluated
     FROM student_semesters enr
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects s ON ss.subject_id = s.subject_id
     LEFT JOIN teachers t ON ss.teacher_id = t.teacher_id
     LEFT JOIN assessments a ON a.semester_subject_id = ss.semester_subject_id
     LEFT JOIN marks m ON m.assessment_id = a.assessment_id AND m.enrollment_id = enr.enrollment_id
     WHERE ${conditions.join(' AND ')}
     GROUP BY ss.semester_subject_id, ss.semester_id, sem.term_name, sem.semester_number, ay.year_name, s.subject_id, s.subject_code, s.subject_name, s.credits, instructor_name
     ORDER BY ay.start_date DESC, sem.semester_number DESC, s.subject_code ASC`,
    params
  );

  return rows.map(r => {
    const totalAss = parseInt(r.assessments_total, 10) || 0;
    const evaluated = parseInt(r.assessments_evaluated, 10) || 0;
    const obtained = parseFloat(r.total_marks_obtained) || 0;
    const maxEval = parseFloat(r.total_max_marks_evaluated) || 0;
    const percentage = evaluated > 0 && maxEval > 0
      ? parseFloat(((obtained / maxEval) * 100).toFixed(2))
      : null;

    return {
      semester_subject_id: r.semester_subject_id,
      semester_id: r.semester_id,
      term_name: r.term_name,
      semester_number: r.semester_number,
      year_name: r.year_name,
      subject_id: r.subject_id,
      subject_code: r.subject_code,
      subject_name: r.subject_name,
      credits: parseFloat(r.credits),
      instructor_name: r.instructor_name || null,
      assessments_total: totalAss,
      assessments_evaluated: evaluated,
      assessments_pending: Math.max(0, totalAss - evaluated),
      total_marks_obtained: obtained,
      total_max_marks_evaluated: maxEval,
      percentage
    };
  });
}

/**
 * @route   GET /api/student/overview
 * @desc    Overview KPIs, current semester, recent results, and subject summary for authenticated student
 * @access  Student only (derived from req.user.student_id)
 */
const getStudentOverview = async (req, res) => {
  try {
    const studentId = req.user.student_id;
    const profile = await fetchSafeStudentProfile(studentId, req.user.user_id);
    if (!profile) {
      return res.status(404).json({ status: 'error', message: 'Authenticated student profile not found.' });
    }

    const enrollments = await fetchStudentEnrollments(studentId);
    const currentSemester = resolveCurrentSemester(enrollments);
    const courses = await fetchStudentCourses(studentId);
    const subjectMarks = await fetchStudentSubjectMarksSummaries(studentId);
    const attendanceAgg = await fetchStudentAttendanceAggregates(studentId);

    const [recentMarkRows] = await pool.query(
      `SELECT
        m.mark_id,
        m.assessment_id,
        m.marks_obtained,
        m.grade,
        m.remarks,
        m.updated_at AS graded_at,
        a.assessment_name,
        a.assessment_type,
        a.max_marks,
        a.weightage_percentage,
        a.assessment_date,
        s.subject_code,
        s.subject_name,
        sem.semester_id,
        sem.term_name,
        ay.year_name,
        ROUND((m.marks_obtained / a.max_marks) * 100, 2) AS percentage
       FROM student_semesters enr
       JOIN marks m ON enr.enrollment_id = m.enrollment_id
       JOIN assessments a ON m.assessment_id = a.assessment_id
       JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN semesters sem ON ss.semester_id = sem.semester_id
       JOIN academic_years ay ON sem.academic_year_id = ay.year_id
       WHERE enr.student_id = ?
       ORDER BY COALESCE(a.assessment_date, DATE(m.updated_at)) DESC, m.mark_id DESC
       LIMIT 6`,
      [studentId]
    );

    const totalAssessments = subjectMarks.reduce((acc, s) => acc + s.assessments_total, 0);
    const completedAssessments = subjectMarks.reduce((acc, s) => acc + s.assessments_evaluated, 0);
    const totalObtained = subjectMarks.reduce((acc, s) => acc + s.total_marks_obtained, 0);
    const totalMaxEval = subjectMarks.reduce((acc, s) => acc + s.total_max_marks_evaluated, 0);
    const overallMarksPct = completedAssessments > 0 && totalMaxEval > 0
      ? parseFloat(((totalObtained / totalMaxEval) * 100).toFixed(2))
      : null;

    const attByOffering = new Map(attendanceAgg.subjects.map(a => [a.semester_subject_id, a]));
    const subjectSummary = subjectMarks.map(sm => {
      const att = attByOffering.get(sm.semester_subject_id);
      return {
        ...sm,
        attended_count: att ? att.attended_count : 0,
        evaluated_sessions: att ? att.evaluated_count : 0,
        excused_count: att ? att.excused_count : 0,
        attendance_percentage: att ? att.attendance_percentage : null,
        attendance_status: att ? att.eligibility_status : 'Not Evaluated'
      };
    });

    return res.status(200).json({
      status: 'success',
      data: {
        student: profile,
        current_semester: currentSemester,
        enrollments,
        summary: {
          enrolled_semesters: enrollments.length,
          enrolled_subjects: courses.length,
          assessments_total: totalAssessments,
          assessments_completed: completedAssessments,
          assessments_pending: Math.max(0, totalAssessments - completedAssessments),
          overall_marks_obtained: parseFloat(totalObtained.toFixed(2)),
          overall_max_marks: parseFloat(totalMaxEval.toFixed(2)),
          overall_marks_percentage: overallMarksPct,
          attendance_summary: attendanceAgg.summary
        },
        recent_marks: recentMarkRows.map(r => ({
          ...r,
          marks_obtained: parseFloat(r.marks_obtained),
          max_marks: parseFloat(r.max_marks),
          weightage_percentage: parseFloat(r.weightage_percentage),
          percentage: r.percentage !== null ? parseFloat(r.percentage) : null,
          evaluation_status: 'Graded'
        })),
        subject_summary: subjectSummary
      }
    });
  } catch (error) {
    console.error('getStudentOverview error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to load student overview.' });
  }
};

/**
 * @route   GET /api/student/courses
 * @desc    Enrolled semesters and subjects for the authenticated student
 * @access  Student only
 */
const getStudentCourses = async (req, res) => {
  try {
    const studentId = req.user.student_id;
    const enrollments = await fetchStudentEnrollments(studentId);
    const courses = await fetchStudentCourses(studentId, req.query);

    return res.status(200).json({
      status: 'success',
      data: {
        enrollments,
        courses,
        total_courses: courses.length
      }
    });
  } catch (error) {
    console.error('getStudentCourses error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to retrieve enrolled courses.' });
  }
};

/**
 * @route   GET /api/student/marks
 * @desc    Assessment-wise marks & pending assessments and subject-wise summaries
 * @access  Student only
 */
const getStudentMarks = async (req, res) => {
  try {
    const studentId = req.user.student_id;
    const enrollments = await fetchStudentEnrollments(studentId);

    const conditions = ['enr.student_id = ?'];
    const params = [studentId];

    const semId = parsePositiveInt(req.query.semester_id);
    if (semId) {
      conditions.push('sem.semester_id = ?');
      params.push(semId);
    }

    const semSubId = parsePositiveInt(req.query.semester_subject_id);
    if (semSubId) {
      conditions.push('ss.semester_subject_id = ?');
      params.push(semSubId);
    }

    if (req.query.status === 'graded') {
      conditions.push('m.mark_id IS NOT NULL');
    } else if (req.query.status === 'pending') {
      conditions.push('m.mark_id IS NULL');
    }

    if (req.query.search && String(req.query.search).trim()) {
      const term = `%${String(req.query.search).trim()}%`;
      conditions.push('(s.subject_code LIKE ? OR s.subject_name LIKE ? OR a.assessment_name LIKE ?)');
      params.push(term, term, term);
    }

    const [assessmentRows] = await pool.query(
      `SELECT
        a.assessment_id,
        a.semester_subject_id,
        a.assessment_name,
        a.assessment_type,
        a.max_marks,
        a.weightage_percentage,
        a.assessment_date,
        a.created_at,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        s.credits,
        sem.semester_id,
        sem.semester_number,
        sem.term_name,
        ay.year_name,
        m.mark_id,
        m.marks_obtained,
        m.grade,
        m.remarks,
        m.updated_at AS graded_at
       FROM student_semesters enr
       JOIN semesters sem ON enr.semester_id = sem.semester_id
       JOIN academic_years ay ON sem.academic_year_id = ay.year_id
       JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN assessments a ON a.semester_subject_id = ss.semester_subject_id
       LEFT JOIN marks m ON m.assessment_id = a.assessment_id AND m.enrollment_id = enr.enrollment_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY ay.start_date DESC, sem.semester_number DESC, s.subject_code ASC, COALESCE(a.assessment_date, DATE(a.created_at)) DESC, a.assessment_id DESC`,
      params
    );

    const assessments = assessmentRows.map(r => {
      const isGraded = r.mark_id !== null && r.marks_obtained !== null;
      const maxMarks = parseFloat(r.max_marks);
      const obtained = isGraded ? parseFloat(r.marks_obtained) : null;
      const pct = isGraded && maxMarks > 0
        ? parseFloat(((obtained / maxMarks) * 100).toFixed(2))
        : null;

      return {
        assessment_id: r.assessment_id,
        semester_subject_id: r.semester_subject_id,
        assessment_name: r.assessment_name,
        assessment_type: r.assessment_type,
        max_marks: maxMarks,
        weightage_percentage: parseFloat(r.weightage_percentage),
        assessment_date: r.assessment_date,
        subject_id: r.subject_id,
        subject_code: r.subject_code,
        subject_name: r.subject_name,
        credits: parseFloat(r.credits),
        semester_id: r.semester_id,
        semester_number: r.semester_number,
        term_name: r.term_name,
        year_name: r.year_name,
        mark_id: r.mark_id || null,
        marks_obtained: obtained,
        percentage: pct,
        evaluation_status: isGraded ? 'Graded' : 'Pending',
        grade: r.grade || null,
        remarks: r.remarks || null,
        graded_at: r.graded_at || null
      };
    });

    const subjectSummaries = await fetchStudentSubjectMarksSummaries(studentId, req.query);
    const totalAssessments = subjectSummaries.reduce((acc, s) => acc + s.assessments_total, 0);
    const totalGraded = subjectSummaries.reduce((acc, s) => acc + s.assessments_evaluated, 0);
    const totalObtained = subjectSummaries.reduce((acc, s) => acc + s.total_marks_obtained, 0);
    const totalMaxEval = subjectSummaries.reduce((acc, s) => acc + s.total_max_marks_evaluated, 0);
    const overallPct = totalGraded > 0 && totalMaxEval > 0
      ? parseFloat(((totalObtained / totalMaxEval) * 100).toFixed(2))
      : null;

    return res.status(200).json({
      status: 'success',
      data: {
        enrollments,
        summary: {
          assessments_total: totalAssessments,
          assessments_evaluated: totalGraded,
          assessments_pending: Math.max(0, totalAssessments - totalGraded),
          total_marks_obtained: parseFloat(totalObtained.toFixed(2)),
          total_max_marks_evaluated: parseFloat(totalMaxEval.toFixed(2)),
          overall_percentage: overallPct
        },
        subject_summaries: subjectSummaries,
        assessments
      }
    });
  } catch (error) {
    console.error('getStudentMarks error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to retrieve student marks and results.' });
  }
};

/**
 * @route   GET /api/student/attendance
 * @desc    Subject-wise attendance summaries and session history for authenticated student
 * @access  Student only
 */
const getStudentAttendance = async (req, res) => {
  try {
    const studentId = req.user.student_id;
    const threshold = parseThreshold(req.query.threshold);
    const enrollments = await fetchStudentEnrollments(studentId);
    const { summary, subjects } = await fetchStudentAttendanceAggregates(studentId, req.query);

    const conditions = ['enr.student_id = ?'];
    const params = [studentId];

    const semId = parsePositiveInt(req.query.semester_id);
    if (semId) {
      conditions.push('sem.semester_id = ?');
      params.push(semId);
    }

    const semSubId = parsePositiveInt(req.query.semester_subject_id);
    if (semSubId) {
      conditions.push('ss.semester_subject_id = ?');
      params.push(semSubId);
    }

    if (req.query.status && ['Present', 'Absent', 'Late', 'Excused'].includes(req.query.status)) {
      conditions.push('ar.status = ?');
      params.push(req.query.status);
    } else if (req.query.status === 'Unmarked') {
      conditions.push('ar.attendance_id IS NULL');
    }

    const [sessionRows] = await pool.query(
      `SELECT
        ats.session_id,
        ats.semester_subject_id,
        ats.session_date,
        ats.session_time,
        ats.session_type,
        ats.topic_covered,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        sem.semester_id,
        sem.term_name,
        sem.semester_number,
        ay.year_name,
        ar.attendance_id,
        ar.status AS attendance_status,
        ar.remarks
       FROM student_semesters enr
       JOIN semesters sem ON enr.semester_id = sem.semester_id
       JOIN academic_years ay ON sem.academic_year_id = ay.year_id
       JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN attendance_sessions ats ON ats.semester_subject_id = ss.semester_subject_id
       LEFT JOIN attendance_records ar ON ar.session_id = ats.session_id AND ar.enrollment_id = enr.enrollment_id
       WHERE ${conditions.join(' AND ')}
       ORDER BY ats.session_date DESC, ats.session_time DESC, ats.session_id DESC`,
      params
    );

    const sessions = sessionRows.map(r => ({
      session_id: r.session_id,
      semester_subject_id: r.semester_subject_id,
      session_date: r.session_date,
      session_time: r.session_time,
      session_type: r.session_type,
      topic_covered: r.topic_covered,
      subject_id: r.subject_id,
      subject_code: r.subject_code,
      subject_name: r.subject_name,
      semester_id: r.semester_id,
      term_name: r.term_name,
      year_name: r.year_name,
      attendance_id: r.attendance_id || null,
      status: r.attendance_status || 'Unmarked',
      remarks: r.remarks || null
    }));

    return res.status(200).json({
      status: 'success',
      data: {
        enrollments,
        threshold_percentage: threshold,
        summary,
        subjects,
        sessions
      }
    });
  } catch (error) {
    console.error('getStudentAttendance error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to retrieve student attendance.' });
  }
};

/**
 * @route   GET /api/student/analytics
 * @desc    Real DB-computed performance & attendance comparison analytics for authenticated student
 * @access  Student only
 */
const getStudentAnalytics = async (req, res) => {
  try {
    const studentId = req.user.student_id;
    const threshold = parseThreshold(req.query.threshold);
    const enrollments = await fetchStudentEnrollments(studentId);
    const subjectMarks = await fetchStudentSubjectMarksSummaries(studentId, req.query);
    const attendanceAgg = await fetchStudentAttendanceAggregates(studentId, req.query);

    const trendConditions = ['enr.student_id = ?'];
    const trendParams = [studentId];
    const semId = parsePositiveInt(req.query.semester_id);
    if (semId) {
      trendConditions.push('sem.semester_id = ?');
      trendParams.push(semId);
    }

    const [trendRows] = await pool.query(
      `SELECT
        a.assessment_id,
        a.assessment_name,
        a.assessment_type,
        a.max_marks,
        a.assessment_date,
        m.marks_obtained,
        m.updated_at AS graded_at,
        s.subject_code,
        s.subject_name,
        sem.semester_id,
        sem.term_name,
        ROUND((m.marks_obtained / a.max_marks) * 100, 2) AS percentage
       FROM student_semesters enr
       JOIN marks m ON enr.enrollment_id = m.enrollment_id
       JOIN assessments a ON m.assessment_id = a.assessment_id
       JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN semesters sem ON ss.semester_id = sem.semester_id
       WHERE ${trendConditions.join(' AND ')}
       ORDER BY COALESCE(a.assessment_date, DATE(m.updated_at)) ASC, a.assessment_id ASC`,
      trendParams
    );

    const totalCredits = subjectMarks.reduce((acc, s) => acc + s.credits, 0);
    const totalAssessments = subjectMarks.reduce((acc, s) => acc + s.assessments_total, 0);
    const totalGraded = subjectMarks.reduce((acc, s) => acc + s.assessments_evaluated, 0);
    const totalObtained = subjectMarks.reduce((acc, s) => acc + s.total_marks_obtained, 0);
    const totalMaxEval = subjectMarks.reduce((acc, s) => acc + s.total_max_marks_evaluated, 0);
    const overallMarksPct = totalGraded > 0 && totalMaxEval > 0
      ? parseFloat(((totalObtained / totalMaxEval) * 100).toFixed(2))
      : null;

    // Build semester comparison rollups
    const semMap = new Map();
    enrollments.forEach(e => {
      if (semId && e.semester_id !== semId) return;
      semMap.set(e.semester_id, {
        semester_id: e.semester_id,
        term_name: e.term_name,
        semester_number: e.semester_number,
        year_name: e.year_name,
        subjects_count: 0,
        assessments_evaluated: 0,
        marks_obtained: 0,
        max_marks_evaluated: 0,
        marks_percentage: null,
        attended_count: 0,
        evaluated_sessions: 0,
        excused_count: 0,
        attendance_percentage: null,
        attendance_status: 'Not Evaluated'
      });
    });

    subjectMarks.forEach(sm => {
      const entry = semMap.get(sm.semester_id);
      if (!entry) return;
      entry.subjects_count += 1;
      entry.assessments_evaluated += sm.assessments_evaluated;
      entry.marks_obtained += sm.total_marks_obtained;
      entry.max_marks_evaluated += sm.total_max_marks_evaluated;
    });

    attendanceAgg.subjects.forEach(sa => {
      const entry = semMap.get(sa.semester_id);
      if (!entry) return;
      entry.attended_count += sa.attended_count;
      entry.evaluated_sessions += sa.evaluated_count;
      entry.excused_count += sa.excused_count;
    });

    const semesterComparison = Array.from(semMap.values()).map(entry => {
      const marksPct = entry.assessments_evaluated > 0 && entry.max_marks_evaluated > 0
        ? parseFloat(((entry.marks_obtained / entry.max_marks_evaluated) * 100).toFixed(2))
        : null;
      const attPct = entry.evaluated_sessions > 0
        ? parseFloat(((entry.attended_count / entry.evaluated_sessions) * 100).toFixed(2))
        : null;
      const attStatus = entry.evaluated_sessions > 0
        ? (attPct >= threshold ? 'Eligible' : 'Low Attendance / Ineligible')
        : 'Not Evaluated';
      return {
        ...entry,
        marks_obtained: parseFloat(entry.marks_obtained.toFixed(2)),
        max_marks_evaluated: parseFloat(entry.max_marks_evaluated.toFixed(2)),
        marks_percentage: marksPct,
        attendance_percentage: attPct,
        attendance_status: attStatus
      };
    });

    return res.status(200).json({
      status: 'success',
      data: {
        enrollments,
        overall: {
          enrolled_subjects: subjectMarks.length,
          total_credits: parseFloat(totalCredits.toFixed(1)),
          assessments_total: totalAssessments,
          assessments_evaluated: totalGraded,
          overall_marks_obtained: parseFloat(totalObtained.toFixed(2)),
          overall_max_marks: parseFloat(totalMaxEval.toFixed(2)),
          overall_marks_percentage: overallMarksPct,
          attendance_summary: attendanceAgg.summary
        },
        subject_marks_comparison: subjectMarks,
        assessment_trends: trendRows.map(t => ({
          ...t,
          marks_obtained: parseFloat(t.marks_obtained),
          max_marks: parseFloat(t.max_marks),
          percentage: parseFloat(t.percentage)
        })),
        subject_attendance_comparison: attendanceAgg.subjects,
        semester_comparison: semesterComparison
      }
    });
  } catch (error) {
    console.error('getStudentAnalytics error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to compute student analytics.' });
  }
};

/**
 * @route   GET /api/student/profile
 * @desc    Safe profile and account summary for authenticated student
 * @access  Student only
 */
const getStudentProfile = async (req, res) => {
  try {
    const profile = await fetchSafeStudentProfile(req.user.student_id, req.user.user_id);
    if (!profile) {
      return res.status(404).json({ status: 'error', message: 'Student profile not found.' });
    }

    const enrollments = await fetchStudentEnrollments(req.user.student_id);

    return res.status(200).json({
      status: 'success',
      data: {
        profile,
        enrollments
      }
    });
  } catch (error) {
    console.error('getStudentProfile error:', error);
    return res.status(500).json({ status: 'error', message: 'Failed to retrieve student profile.' });
  }
};

module.exports = {
  getStudentOverview,
  getStudentCourses,
  getStudentMarks,
  getStudentAttendance,
  getStudentAnalytics,
  getStudentProfile
};
