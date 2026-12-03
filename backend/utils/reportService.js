/**
 * Unified Reports & Analytics SQL Service
 * Phase 7.5 - Unified Reports & Analytics Module
 *
 * Centralizes RBAC scope resolution, threshold lookup, and SQL-aggregated queries
 * for both JSON report endpoints and PDF/Excel export generators.
 *
 * Calculation Rules:
 * 1. Marks & Performance:
 *    - Percentage = (SUM(marks_obtained) / SUM(evaluated max_marks)) * 100
 *      computed strictly over graded assessments (m.mark_id IS NOT NULL).
 *    - Pending assessments (m.mark_id IS NULL) are excluded from denominators and never treated as 0.
 *    - Highest / lowest scores and percentages are NULL when zero marks exist.
 *    - Letter grades are only shown when explicitly stored in marks.grade.
 * 2. Attendance:
 *    - Attended = Present + Late
 *    - Evaluated = Present + Late + Absent (Excused is excluded from denominator)
 *    - Percentage = (Attended / Evaluated) * 100 when Evaluated > 0, else NULL ("Not Evaluated")
 *    - Low-attendance threshold defaults to system_settings.attendance_threshold_percentage (75.00%),
 *      clearly marked as a configurable institutional setting rather than an official VIT rule.
 */

const { pool } = require('../config/db');
const {
  checkStudentAccess,
  checkTeacherOfferingAccess,
  checkTeacherAssessmentAccess
} = require('./rbacUtils');

const DEFAULT_ATTENDANCE_THRESHOLD = 75.00;
const EXPORT_ROW_LIMIT = 5000;

async function getStoredAttendanceThreshold() {
  try {
    const [rows] = await pool.query(
      'SELECT setting_value, updated_at FROM system_settings WHERE setting_key = ? LIMIT 1',
      ['attendance_threshold_percentage']
    );
    if (rows.length > 0) {
      const parsed = parseFloat(rows[0].setting_value);
      if (!isNaN(parsed) && parsed >= 0 && parsed <= 100) {
        return {
          threshold: parseFloat(parsed.toFixed(2)),
          updated_at: rows[0].updated_at || null
        };
      }
    }
  } catch (err) {
    // Fallback cleanly to default if table not yet queried
  }
  return { threshold: DEFAULT_ATTENDANCE_THRESHOLD, updated_at: null };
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
    eligibilityStatus = percentage >= threshold ? 'Eligible' : 'Low Attendance';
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

/**
 * Resolves and strictly enforces role-based scope & parameter ownership checks.
 */
async function resolveReportScope(req, filters) {
  const user = req.user;
  if (!user || !user.role) {
    return { errorStatus: 401, errorMessage: 'Authentication required.' };
  }

  const stored = await getStoredAttendanceThreshold();
  const effectiveThreshold = filters.threshold !== null ? filters.threshold : stored.threshold;

  const scope = {
    role: user.role,
    userId: user.user_id,
    email: user.email,
    teacherId: user.teacher_id || null,
    studentId: user.student_id || null,
    effectiveStudentId: null,
    threshold: effectiveThreshold,
    storedThreshold: stored.threshold,
    thresholdSource: filters.threshold !== null ? 'query_override' : 'system_settings',
    thresholdNote: `Configurable threshold (${effectiveThreshold.toFixed(2)}%, default 75.00% — institutional setting, not an official VIT rule).`
  };

  if (user.role === 'Student') {
    if (!user.student_id) {
      return { errorStatus: 403, errorMessage: 'Forbidden: No linked student profile found.' };
    }
    if (filters.student_id !== null && filters.student_id !== Number(user.student_id)) {
      return { errorStatus: 403, errorMessage: 'Forbidden: Students can only access their own academic reports.' };
    }
    if (filters.semester_subject_id !== null) {
      const [offRows] = await pool.query(
        'SELECT semester_id FROM semester_subjects WHERE semester_subject_id = ?',
        [filters.semester_subject_id]
      );
      if (offRows.length === 0) {
        return { errorStatus: 404, errorMessage: 'Course offering not found.' };
      }
      const [enrRows] = await pool.query(
        'SELECT 1 FROM student_semesters WHERE student_id = ? AND semester_id = ? LIMIT 1',
        [user.student_id, offRows[0].semester_id]
      );
      if (enrRows.length === 0) {
        return { errorStatus: 403, errorMessage: 'Forbidden: You are not enrolled in this course offering.' };
      }
    }
    if (filters.assessment_id !== null) {
      const [assRows] = await pool.query(
        `SELECT ss.semester_id
         FROM assessments a
         JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
         WHERE a.assessment_id = ?`,
        [filters.assessment_id]
      );
      if (assRows.length === 0) {
        return { errorStatus: 404, errorMessage: 'Assessment not found.' };
      }
      const [enrRows] = await pool.query(
        'SELECT 1 FROM student_semesters WHERE student_id = ? AND semester_id = ? LIMIT 1',
        [user.student_id, assRows[0].semester_id]
      );
      if (enrRows.length === 0) {
        return { errorStatus: 403, errorMessage: 'Forbidden: You are not enrolled in this assessment offering.' };
      }
    }
    scope.effectiveStudentId = Number(user.student_id);
  } else if (user.role === 'Teacher') {
    if (!user.teacher_id) {
      return { errorStatus: 403, errorMessage: 'Forbidden: No linked teacher profile found.' };
    }
    if (filters.semester_subject_id !== null) {
      const access = await checkTeacherOfferingAccess(user.teacher_id, filters.semester_subject_id);
      if (!access.allowed) {
        return { errorStatus: access.status, errorMessage: access.message };
      }
    }
    if (filters.assessment_id !== null) {
      const access = await checkTeacherAssessmentAccess(user.teacher_id, filters.assessment_id);
      if (!access.allowed) {
        return { errorStatus: access.status, errorMessage: access.message };
      }
    }
    if (filters.student_id !== null) {
      const access = await checkStudentAccess(req, filters.student_id);
      if (!access.allowed) {
        return { errorStatus: access.status, errorMessage: access.message };
      }
      scope.effectiveStudentId = filters.student_id;
    }
  } else if (user.role === 'Admin') {
    scope.effectiveStudentId = filters.student_id || null;
  } else {
    return { errorStatus: 403, errorMessage: 'Forbidden: Unrecognized role.' };
  }

  return scope;
}

/**
 * Shared parameterized WHERE clause builder for offering-linked academic queries.
 */
function buildAcademicScopeWhere(scope, filters, opts = {}) {
  const {
    ayAlias = 'ay',
    semAlias = 'sem',
    subAlias = 'sub',
    ssAlias = 'ss',
    enrAlias = 'enr',
    stuAlias = 'stu',
    assAlias = null,
    dateColumn = null,
    includeStudentFilter = true
  } = opts;

  const conditions = [];
  const params = [];

  if (scope.role === 'Teacher') {
    conditions.push(`${ssAlias}.teacher_id = ?`);
    params.push(scope.teacherId);
  } else if (scope.role === 'Student') {
    conditions.push(`${enrAlias}.student_id = ?`);
    params.push(scope.studentId);
  }

  if (includeStudentFilter && scope.role !== 'Student' && scope.effectiveStudentId) {
    conditions.push(`${enrAlias}.student_id = ?`);
    params.push(scope.effectiveStudentId);
  }

  if (filters.academic_year_id) {
    conditions.push(`${semAlias}.academic_year_id = ?`);
    params.push(filters.academic_year_id);
  }
  if (filters.semester_id) {
    conditions.push(`${semAlias}.semester_id = ?`);
    params.push(filters.semester_id);
  }
  if (filters.subject_id) {
    conditions.push(`${ssAlias}.subject_id = ?`);
    params.push(filters.subject_id);
  }
  if (filters.semester_subject_id) {
    conditions.push(`${ssAlias}.semester_subject_id = ?`);
    params.push(filters.semester_subject_id);
  }
  if (assAlias && filters.assessment_id) {
    conditions.push(`${assAlias}.assessment_id = ?`);
    params.push(filters.assessment_id);
  }
  if (filters.enrollment_status && enrAlias) {
    conditions.push(`${enrAlias}.enrollment_status = ?`);
    params.push(filters.enrollment_status);
  }
  if (filters.student_status && stuAlias) {
    conditions.push(`${stuAlias}.status = ?`);
    params.push(filters.student_status);
  }
  if (dateColumn && filters.date_from) {
    conditions.push(`${dateColumn} >= ?`);
    params.push(filters.date_from);
  }
  if (dateColumn && filters.date_to) {
    conditions.push(`${dateColumn} <= ?`);
    params.push(filters.date_to);
  }
  if (filters.search) {
    const term = `%${filters.search}%`;
    const searchParts = [
      `${subAlias}.subject_code LIKE ?`,
      `${subAlias}.subject_name LIKE ?`,
      `${semAlias}.term_name LIKE ?`,
      `${ayAlias}.year_name LIKE ?`
    ];
    params.push(term, term, term, term);
    if (stuAlias) {
      searchParts.push(`${stuAlias}.roll_number LIKE ?`, `CONCAT(${stuAlias}.first_name, ' ', ${stuAlias}.last_name) LIKE ?`);
      params.push(term, term);
    }
    if (assAlias) {
      searchParts.push(`${assAlias}.assessment_name LIKE ?`);
      params.push(term);
    }
    conditions.push(`(${searchParts.join(' OR ')})`);
  }

  return {
    whereSql: conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '',
    conditions,
    params
  };
}

/**
 * Fetches role-scoped dropdown options for filter controls.
 */
async function fetchReportFiltersData(scope) {
  let ayQuery;
  let ayParams = [];
  let semQuery;
  let semParams = [];
  let subQuery;
  let subParams = [];
  let offQuery;
  let offParams = [];
  let assQuery;
  let assParams = [];
  let students = [];

  if (scope.role === 'Admin') {
    ayQuery = 'SELECT year_id, year_name, start_date, end_date FROM academic_years ORDER BY start_date DESC';
    semQuery = `SELECT sem.semester_id, sem.academic_year_id, sem.semester_number, sem.term_name, ay.year_name
                FROM semesters sem JOIN academic_years ay ON sem.academic_year_id = ay.year_id
                ORDER BY ay.start_date DESC, sem.semester_number ASC`;
    subQuery = 'SELECT subject_id, subject_code, subject_name, credits, department FROM subjects ORDER BY subject_code ASC';
    offQuery = `SELECT ss.semester_subject_id, ss.semester_id, ss.subject_id, sem.academic_year_id,
                       sub.subject_code, sub.subject_name, sem.term_name, ay.year_name,
                       COALESCE(NULLIF(TRIM(ss.faculty_name), ''), CONCAT(t.first_name, ' ', t.last_name)) AS instructor_name
                FROM semester_subjects ss
                JOIN semesters sem ON ss.semester_id = sem.semester_id
                JOIN academic_years ay ON sem.academic_year_id = ay.year_id
                JOIN subjects sub ON ss.subject_id = sub.subject_id
                LEFT JOIN teachers t ON ss.teacher_id = t.teacher_id
                ORDER BY ay.start_date DESC, sem.semester_number ASC, sub.subject_code ASC`;
    assQuery = `SELECT a.assessment_id, a.semester_subject_id, a.assessment_name, a.assessment_type, a.max_marks,
                       sub.subject_code, sem.term_name
                FROM assessments a
                JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
                JOIN subjects sub ON ss.subject_id = sub.subject_id
                JOIN semesters sem ON ss.semester_id = sem.semester_id
                ORDER BY a.assessment_date DESC, a.assessment_id DESC`;
    const [stuRows] = await pool.query(
      'SELECT student_id, roll_number, first_name, last_name, status FROM students ORDER BY roll_number ASC'
    );
    students = stuRows;
  } else if (scope.role === 'Teacher') {
    ayQuery = `SELECT DISTINCT ay.year_id, ay.year_name, ay.start_date, ay.end_date
               FROM semester_subjects ss
               JOIN semesters sem ON ss.semester_id = sem.semester_id
               JOIN academic_years ay ON sem.academic_year_id = ay.year_id
               WHERE ss.teacher_id = ?
               ORDER BY ay.start_date DESC`;
    ayParams = [scope.teacherId];

    semQuery = `SELECT DISTINCT sem.semester_id, sem.academic_year_id, sem.semester_number, sem.term_name, ay.year_name, ay.start_date
                FROM semester_subjects ss
                JOIN semesters sem ON ss.semester_id = sem.semester_id
                JOIN academic_years ay ON sem.academic_year_id = ay.year_id
                WHERE ss.teacher_id = ?
                ORDER BY ay.start_date DESC, sem.semester_number ASC`;
    semParams = [scope.teacherId];

    subQuery = `SELECT DISTINCT sub.subject_id, sub.subject_code, sub.subject_name, sub.credits, sub.department
                FROM semester_subjects ss
                JOIN subjects sub ON ss.subject_id = sub.subject_id
                WHERE ss.teacher_id = ?
                ORDER BY sub.subject_code ASC`;
    subParams = [scope.teacherId];

    offQuery = `SELECT ss.semester_subject_id, ss.semester_id, ss.subject_id, sem.academic_year_id,
                       sub.subject_code, sub.subject_name, sem.term_name, ay.year_name,
                       COALESCE(NULLIF(TRIM(ss.faculty_name), ''), CONCAT(t.first_name, ' ', t.last_name)) AS instructor_name
                FROM semester_subjects ss
                JOIN semesters sem ON ss.semester_id = sem.semester_id
                JOIN academic_years ay ON sem.academic_year_id = ay.year_id
                JOIN subjects sub ON ss.subject_id = sub.subject_id
                LEFT JOIN teachers t ON ss.teacher_id = t.teacher_id
                WHERE ss.teacher_id = ?
                ORDER BY ay.start_date DESC, sem.semester_number ASC, sub.subject_code ASC`;
    offParams = [scope.teacherId];

    assQuery = `SELECT a.assessment_id, a.semester_subject_id, a.assessment_name, a.assessment_type, a.max_marks,
                       sub.subject_code, sem.term_name
                FROM assessments a
                JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
                JOIN subjects sub ON ss.subject_id = sub.subject_id
                JOIN semesters sem ON ss.semester_id = sem.semester_id
                WHERE ss.teacher_id = ?
                ORDER BY a.assessment_date DESC, a.assessment_id DESC`;
    assParams = [scope.teacherId];

    const [stuRows] = await pool.query(
      `SELECT DISTINCT stu.student_id, stu.roll_number, stu.first_name, stu.last_name, stu.status
       FROM students stu
       JOIN student_semesters enr ON stu.student_id = enr.student_id
       JOIN semester_subjects ss ON enr.semester_id = ss.semester_id
       WHERE ss.teacher_id = ?
       ORDER BY stu.roll_number ASC`,
      [scope.teacherId]
    );
    students = stuRows;
  } else {
    ayQuery = `SELECT DISTINCT ay.year_id, ay.year_name, ay.start_date, ay.end_date
               FROM student_semesters enr
               JOIN semesters sem ON enr.semester_id = sem.semester_id
               JOIN academic_years ay ON sem.academic_year_id = ay.year_id
               WHERE enr.student_id = ?
               ORDER BY ay.start_date DESC`;
    ayParams = [scope.studentId];

    semQuery = `SELECT DISTINCT sem.semester_id, sem.academic_year_id, sem.semester_number, sem.term_name, ay.year_name, ay.start_date
                FROM student_semesters enr
                JOIN semesters sem ON enr.semester_id = sem.semester_id
                JOIN academic_years ay ON sem.academic_year_id = ay.year_id
                WHERE enr.student_id = ?
                ORDER BY ay.start_date DESC, sem.semester_number ASC`;
    semParams = [scope.studentId];

    subQuery = `SELECT DISTINCT sub.subject_id, sub.subject_code, sub.subject_name, sub.credits, sub.department
                FROM student_semesters enr
                JOIN semester_subjects ss ON enr.semester_id = ss.semester_id
                JOIN subjects sub ON ss.subject_id = sub.subject_id
                WHERE enr.student_id = ?
                ORDER BY sub.subject_code ASC`;
    subParams = [scope.studentId];

    offQuery = `SELECT DISTINCT ss.semester_subject_id, ss.semester_id, ss.subject_id, sem.academic_year_id,
                       sub.subject_code, sub.subject_name, sem.term_name, ay.year_name,
                       ay.start_date, sem.semester_number,
                       COALESCE(NULLIF(TRIM(ss.faculty_name), ''), CONCAT(t.first_name, ' ', t.last_name)) AS instructor_name
                FROM student_semesters enr
                JOIN semester_subjects ss ON enr.semester_id = ss.semester_id
                JOIN semesters sem ON ss.semester_id = sem.semester_id
                JOIN academic_years ay ON sem.academic_year_id = ay.year_id
                JOIN subjects sub ON ss.subject_id = sub.subject_id
                LEFT JOIN teachers t ON ss.teacher_id = t.teacher_id
                WHERE enr.student_id = ?
                ORDER BY ay.start_date DESC, sem.semester_number ASC, sub.subject_code ASC`;
    offParams = [scope.studentId];

    assQuery = `SELECT DISTINCT a.assessment_id, a.semester_subject_id, a.assessment_name, a.assessment_type, a.max_marks,
                       a.assessment_date, sub.subject_code, sem.term_name
                FROM student_semesters enr
                JOIN semester_subjects ss ON enr.semester_id = ss.semester_id
                JOIN assessments a ON a.semester_subject_id = ss.semester_subject_id
                JOIN subjects sub ON ss.subject_id = sub.subject_id
                JOIN semesters sem ON ss.semester_id = sem.semester_id
                WHERE enr.student_id = ?
                ORDER BY a.assessment_date DESC, a.assessment_id DESC`;
    assParams = [scope.studentId];
  }

  const [[academicYears], [semesters], [subjects], [offerings], [assessments]] = await Promise.all([
    pool.query(ayQuery, ayParams),
    pool.query(semQuery, semParams),
    pool.query(subQuery, subParams),
    pool.query(offQuery, offParams),
    pool.query(assQuery, assParams)
  ]);

  return {
    academic_years: academicYears,
    semesters,
    subjects,
    offerings,
    assessments,
    students,
    threshold_percentage: scope.threshold,
    stored_threshold_percentage: scope.storedThreshold,
    threshold_note: scope.thresholdNote
  };
}

/**
 * Generates Overview Analytics & KPIs scoped by role.
 */
async function fetchOverviewReport(scope, filters) {
  // 1. Role-specific Entity KPIs (using separate non-inflating queries)
  let entityStats = {};

  if (scope.role === 'Admin') {
    const [[stuCounts]] = await pool.query(
      `SELECT
        COUNT(*) AS total_students,
        COALESCE(SUM(CASE WHEN status = 'Active' THEN 1 ELSE 0 END), 0) AS active_students
       FROM students`
    );
    const scopeEnr = buildAcademicScopeWhere(scope, filters, { includeStudentFilter: true });
    const [[enrCounts]] = await pool.query(
      `SELECT
        COUNT(DISTINCT enr.student_id) AS enrolled_students,
        COUNT(DISTINCT ss.semester_subject_id) AS course_offerings
       FROM student_semesters enr
       JOIN students stu ON enr.student_id = stu.student_id
       JOIN semesters sem ON enr.semester_id = sem.semester_id
       JOIN academic_years ay ON sem.academic_year_id = ay.year_id
       LEFT JOIN semester_subjects ss ON ss.semester_id = sem.semester_id
       LEFT JOIN subjects sub ON ss.subject_id = sub.subject_id
       ${scopeEnr.whereSql}`,
      scopeEnr.params
    );
    entityStats = {
      total_students: parseInt(stuCounts.total_students, 10) || 0,
      active_students: parseInt(stuCounts.active_students, 10) || 0,
      enrolled_students: parseInt(enrCounts.enrolled_students, 10) || 0,
      course_offerings: parseInt(enrCounts.course_offerings, 10) || 0
    };
  } else if (scope.role === 'Teacher') {
    // Build offering-scoped filter safely
    const tConds = ['ss.teacher_id = ?'];
    const tParams = [scope.teacherId];
    if (filters.academic_year_id) { tConds.push('sem.academic_year_id = ?'); tParams.push(filters.academic_year_id); }
    if (filters.semester_id) { tConds.push('sem.semester_id = ?'); tParams.push(filters.semester_id); }
    if (filters.subject_id) { tConds.push('ss.subject_id = ?'); tParams.push(filters.subject_id); }
    if (filters.semester_subject_id) { tConds.push('ss.semester_subject_id = ?'); tParams.push(filters.semester_subject_id); }

    const [[offStats]] = await pool.query(
      `SELECT COUNT(DISTINCT ss.semester_subject_id) AS assigned_offerings
       FROM semester_subjects ss
       JOIN semesters sem ON ss.semester_id = sem.semester_id
       WHERE ${tConds.join(' AND ')}`,
      tParams
    );

    const scopeEnr = buildAcademicScopeWhere(scope, filters, { includeStudentFilter: true });
    const [[stuStats]] = await pool.query(
      `SELECT COUNT(DISTINCT enr.student_id) AS enrolled_students
       FROM semester_subjects ss
       JOIN semesters sem ON ss.semester_id = sem.semester_id
       JOIN academic_years ay ON sem.academic_year_id = ay.year_id
       JOIN subjects sub ON ss.subject_id = sub.subject_id
       JOIN student_semesters enr ON enr.semester_id = ss.semester_id
       JOIN students stu ON enr.student_id = stu.student_id
       ${scopeEnr.whereSql}`,
      scopeEnr.params
    );

    entityStats = {
      assigned_offerings: parseInt(offStats.assigned_offerings, 10) || 0,
      enrolled_students: parseInt(stuStats.enrolled_students, 10) || 0
    };
  } else {
    const scopeStu = buildAcademicScopeWhere(scope, filters, { includeStudentFilter: false });
    const [[stuStats]] = await pool.query(
      `SELECT
        COUNT(DISTINCT enr.semester_id) AS enrolled_semesters,
        COUNT(DISTINCT ss.semester_subject_id) AS enrolled_subjects
       FROM student_semesters enr
       JOIN students stu ON enr.student_id = stu.student_id
       JOIN semesters sem ON enr.semester_id = sem.semester_id
       JOIN academic_years ay ON sem.academic_year_id = ay.year_id
       LEFT JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
       LEFT JOIN subjects sub ON ss.subject_id = sub.subject_id
       ${scopeStu.whereSql}`,
      scopeStu.params
    );
    entityStats = {
      enrolled_semesters: parseInt(stuStats.enrolled_semesters, 10) || 0,
      enrolled_subjects: parseInt(stuStats.enrolled_subjects, 10) || 0
    };
  }

  // 2. Marks Aggregation (Graded vs Pending strictly separated)
  const marksWhere = buildAcademicScopeWhere(scope, filters, {
    assAlias: 'a',
    dateColumn: 'a.assessment_date'
  });

  const [[marksOverall]] = await pool.query(
    `SELECT
      COUNT(*) AS total_expected_evaluations,
      COUNT(m.mark_id) AS assessments_evaluated,
      COALESCE(SUM(CASE WHEN m.mark_id IS NULL THEN 1 ELSE 0 END), 0) AS assessments_pending,
      COALESCE(SUM(CASE WHEN m.mark_id IS NOT NULL THEN m.marks_obtained ELSE 0 END), 0) AS total_marks_obtained,
      COALESCE(SUM(CASE WHEN m.mark_id IS NOT NULL THEN a.max_marks ELSE 0 END), 0) AS total_max_marks_evaluated
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     JOIN assessments a ON a.semester_subject_id = ss.semester_subject_id
     LEFT JOIN marks m ON m.assessment_id = a.assessment_id AND m.enrollment_id = enr.enrollment_id
     ${marksWhere.whereSql}`,
    marksWhere.params
  );

  const evalCount = parseInt(marksOverall.assessments_evaluated, 10) || 0;
  const pendCount = parseInt(marksOverall.assessments_pending, 10) || 0;
  const totalObtained = parseFloat(marksOverall.total_marks_obtained) || 0;
  const totalMaxEval = parseFloat(marksOverall.total_max_marks_evaluated) || 0;
  const overallMarksPct = evalCount > 0 && totalMaxEval > 0
    ? parseFloat(((totalObtained / totalMaxEval) * 100).toFixed(2))
    : null;

  // 3. Attendance Aggregation
  const attWhere = buildAcademicScopeWhere(scope, filters, {
    dateColumn: 'ats.session_date'
  });
  const attExtra = [];
  const attParams = [...attWhere.params];
  if (filters.attendance_status) {
    if (filters.attendance_status === 'Unmarked') {
      attExtra.push('ar.attendance_id IS NULL');
    } else {
      attExtra.push('ar.status = ?');
      attParams.push(filters.attendance_status);
    }
  }
  const attConditions = [...attWhere.conditions, ...attExtra];
  const attWhereSql = attConditions.length > 0 ? `WHERE ${attConditions.join(' AND ')}` : '';

  const [[attOverall]] = await pool.query(
    `SELECT
      COUNT(ar.attendance_id) AS total_records_marked,
      COALESCE(SUM(CASE WHEN ar.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Late' THEN 1 ELSE 0 END), 0) AS late_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Excused' THEN 1 ELSE 0 END), 0) AS excused_count
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     JOIN attendance_sessions ats ON ats.semester_subject_id = ss.semester_subject_id
     LEFT JOIN attendance_records ar ON ar.session_id = ats.session_id AND ar.enrollment_id = enr.enrollment_id
     ${attWhereSql}`,
    attParams
  );

  const attendanceSummary = computeAttendanceMetrics(attOverall, scope.threshold);

  // 4. Semester Comparison (Marks + Attendance merged cleanly via two non-multiplying queries)
  const [semMarksRows] = await pool.query(
    `SELECT
      sem.semester_id,
      sem.term_name,
      sem.semester_number,
      ay.year_name,
      COUNT(DISTINCT enr.student_id) AS enrolled_students,
      COUNT(m.mark_id) AS assessments_evaluated,
      COALESCE(SUM(CASE WHEN m.mark_id IS NULL AND a.assessment_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS assessments_pending,
      COALESCE(SUM(CASE WHEN m.mark_id IS NOT NULL THEN m.marks_obtained ELSE 0 END), 0) AS total_marks_obtained,
      COALESCE(SUM(CASE WHEN m.mark_id IS NOT NULL THEN a.max_marks ELSE 0 END), 0) AS total_max_marks_evaluated
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     LEFT JOIN assessments a ON a.semester_subject_id = ss.semester_subject_id
     LEFT JOIN marks m ON m.assessment_id = a.assessment_id AND m.enrollment_id = enr.enrollment_id
     ${marksWhere.whereSql}
     GROUP BY sem.semester_id, sem.term_name, sem.semester_number, ay.year_name, ay.start_date
     ORDER BY ay.start_date DESC, sem.semester_number ASC`,
    marksWhere.params
  );

  const [semAttRows] = await pool.query(
    `SELECT
      sem.semester_id,
      COUNT(ar.attendance_id) AS total_records_marked,
      COALESCE(SUM(CASE WHEN ar.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Late' THEN 1 ELSE 0 END), 0) AS late_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Excused' THEN 1 ELSE 0 END), 0) AS excused_count
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     LEFT JOIN attendance_sessions ats ON ats.semester_subject_id = ss.semester_subject_id
     LEFT JOIN attendance_records ar ON ar.session_id = ats.session_id AND ar.enrollment_id = enr.enrollment_id
     ${attWhereSql}
     GROUP BY sem.semester_id`,
    attParams
  );

  const semAttMap = new Map(semAttRows.map(r => [r.semester_id, computeAttendanceMetrics(r, scope.threshold)]));
  const semesterComparison = semMarksRows.map(r => {
    const ev = parseInt(r.assessments_evaluated, 10) || 0;
    const obt = parseFloat(r.total_marks_obtained) || 0;
    const maxEv = parseFloat(r.total_max_marks_evaluated) || 0;
    const att = semAttMap.get(r.semester_id) || computeAttendanceMetrics({}, scope.threshold);
    return {
      semester_id: r.semester_id,
      term_name: r.term_name,
      semester_number: r.semester_number,
      year_name: r.year_name,
      enrolled_students: parseInt(r.enrolled_students, 10) || 0,
      assessments_evaluated: ev,
      assessments_pending: parseInt(r.assessments_pending, 10) || 0,
      marks_percentage: ev > 0 && maxEv > 0 ? parseFloat(((obt / maxEv) * 100).toFixed(2)) : null,
      attendance_percentage: att.attendance_percentage,
      evaluated_sessions: att.evaluated_count,
      attendance_status: att.eligibility_status
    };
  });

  // 5. Subject Comparison (Marks + Attendance merged cleanly)
  const [subMarksRows] = await pool.query(
    `SELECT
      ss.semester_subject_id,
      sem.semester_id,
      sem.term_name,
      ay.year_name,
      sub.subject_id,
      sub.subject_code,
      sub.subject_name,
      sub.credits,
      COALESCE(NULLIF(TRIM(ss.faculty_name), ''), CONCAT(t.first_name, ' ', t.last_name)) AS instructor_name,
      COUNT(DISTINCT enr.student_id) AS enrolled_students,
      COUNT(m.mark_id) AS assessments_evaluated,
      COALESCE(SUM(CASE WHEN m.mark_id IS NULL AND a.assessment_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS assessments_pending,
      COALESCE(SUM(CASE WHEN m.mark_id IS NOT NULL THEN m.marks_obtained ELSE 0 END), 0) AS total_marks_obtained,
      COALESCE(SUM(CASE WHEN m.mark_id IS NOT NULL THEN a.max_marks ELSE 0 END), 0) AS total_max_marks_evaluated
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     LEFT JOIN teachers t ON ss.teacher_id = t.teacher_id
     LEFT JOIN assessments a ON a.semester_subject_id = ss.semester_subject_id
     LEFT JOIN marks m ON m.assessment_id = a.assessment_id AND m.enrollment_id = enr.enrollment_id
     ${marksWhere.whereSql}
     GROUP BY ss.semester_subject_id, sem.semester_id, sem.term_name, ay.year_name, ay.start_date, sem.semester_number, sub.subject_id, sub.subject_code, sub.subject_name, sub.credits, instructor_name
     ORDER BY ay.start_date DESC, sem.semester_number ASC, sub.subject_code ASC`,
    marksWhere.params
  );

  const [subAttRows] = await pool.query(
    `SELECT
      ss.semester_subject_id,
      COUNT(ar.attendance_id) AS total_records_marked,
      COALESCE(SUM(CASE WHEN ar.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Late' THEN 1 ELSE 0 END), 0) AS late_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Excused' THEN 1 ELSE 0 END), 0) AS excused_count
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     LEFT JOIN attendance_sessions ats ON ats.semester_subject_id = ss.semester_subject_id
     LEFT JOIN attendance_records ar ON ar.session_id = ats.session_id AND ar.enrollment_id = enr.enrollment_id
     ${attWhereSql}
     GROUP BY ss.semester_subject_id`,
    attParams
  );

  const subAttMap = new Map(subAttRows.map(r => [r.semester_subject_id, computeAttendanceMetrics(r, scope.threshold)]));
  const subjectComparison = subMarksRows.map(r => {
    const ev = parseInt(r.assessments_evaluated, 10) || 0;
    const obt = parseFloat(r.total_marks_obtained) || 0;
    const maxEv = parseFloat(r.total_max_marks_evaluated) || 0;
    const att = subAttMap.get(r.semester_subject_id) || computeAttendanceMetrics({}, scope.threshold);
    return {
      semester_subject_id: r.semester_subject_id,
      semester_id: r.semester_id,
      term_name: r.term_name,
      year_name: r.year_name,
      subject_code: r.subject_code,
      subject_name: r.subject_name,
      credits: parseFloat(r.credits),
      instructor_name: r.instructor_name || null,
      enrolled_students: parseInt(r.enrolled_students, 10) || 0,
      assessments_evaluated: ev,
      assessments_pending: parseInt(r.assessments_pending, 10) || 0,
      marks_percentage: ev > 0 && maxEv > 0 ? parseFloat(((obt / maxEv) * 100).toFixed(2)) : null,
      attendance_percentage: att.attendance_percentage,
      evaluated_sessions: att.evaluated_count,
      attendance_status: att.eligibility_status
    };
  });

  return {
    role: scope.role,
    threshold_percentage: scope.threshold,
    threshold_note: scope.thresholdNote,
    calculation_notes: {
      marks: 'Marks percentage = (SUM(marks_obtained) / SUM(evaluated max_marks)) * 100 across graded records only; pending assessments are excluded and not counted as 0.',
      attendance: 'Attendance percentage = ((Present + Late) / (Present + Late + Absent)) * 100; Excused sessions are excluded from the denominator; 0 evaluated sessions = Not Evaluated.'
    },
    kpis: {
      ...entityStats,
      assessments_evaluated: evalCount,
      assessments_pending: pendCount,
      overall_marks_obtained: parseFloat(totalObtained.toFixed(2)),
      overall_max_marks_evaluated: parseFloat(totalMaxEval.toFixed(2)),
      overall_marks_percentage: overallMarksPct,
      attendance: attendanceSummary
    },
    semester_comparison: semesterComparison,
    subject_comparison: subjectComparison
  };
}

/**
 * Generates Academic Performance Report (Subject, Semester, Assessment, Student & Paginated Detail).
 */
async function fetchAcademicPerformanceReport(scope, filters, { forExport = false } = {}) {
  const baseWhere = buildAcademicScopeWhere(scope, filters, {
    assAlias: 'a',
    dateColumn: 'a.assessment_date'
  });

  const detailConditions = [...baseWhere.conditions];
  const detailParams = [...baseWhere.params];
  if (filters.evaluation_status === 'graded') {
    detailConditions.push('m.mark_id IS NOT NULL');
  } else if (filters.evaluation_status === 'pending') {
    detailConditions.push('m.mark_id IS NULL');
  }
  const detailWhereSql = detailConditions.length > 0 ? `WHERE ${detailConditions.join(' AND ')}` : '';

  // 1. Overall Summary
  const [[sumRow]] = await pool.query(
    `SELECT
      COUNT(DISTINCT a.assessment_id) AS unique_assessments,
      COUNT(*) AS total_evaluations,
      COUNT(m.mark_id) AS assessments_evaluated,
      COALESCE(SUM(CASE WHEN m.mark_id IS NULL THEN 1 ELSE 0 END), 0) AS assessments_pending,
      COUNT(DISTINCT CASE WHEN m.mark_id IS NOT NULL THEN enr.student_id END) AS students_evaluated,
      COALESCE(SUM(CASE WHEN m.mark_id IS NOT NULL THEN m.marks_obtained ELSE 0 END), 0) AS total_marks_obtained,
      COALESCE(SUM(CASE WHEN m.mark_id IS NOT NULL THEN a.max_marks ELSE 0 END), 0) AS total_max_marks_evaluated,
      MAX(CASE WHEN m.mark_id IS NOT NULL AND a.max_marks > 0 THEN ROUND((m.marks_obtained / a.max_marks) * 100, 2) ELSE NULL END) AS highest_percentage,
      MIN(CASE WHEN m.mark_id IS NOT NULL AND a.max_marks > 0 THEN ROUND((m.marks_obtained / a.max_marks) * 100, 2) ELSE NULL END) AS lowest_percentage
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     JOIN assessments a ON a.semester_subject_id = ss.semester_subject_id
     LEFT JOIN marks m ON m.assessment_id = a.assessment_id AND m.enrollment_id = enr.enrollment_id
     ${detailWhereSql}`,
    detailParams
  );

  const evaluated = parseInt(sumRow.assessments_evaluated, 10) || 0;
  const obtained = parseFloat(sumRow.total_marks_obtained) || 0;
  const maxEval = parseFloat(sumRow.total_max_marks_evaluated) || 0;
  const overallPct = evaluated > 0 && maxEval > 0
    ? parseFloat(((obtained / maxEval) * 100).toFixed(2))
    : null;

  // 2. Subject-Wise Summary
  const [subjectRows] = await pool.query(
    `SELECT
      ss.semester_subject_id,
      sem.semester_id,
      sem.term_name,
      ay.year_name,
      sub.subject_code,
      sub.subject_name,
      sub.credits,
      COUNT(*) AS total_evaluations,
      COUNT(m.mark_id) AS assessments_evaluated,
      COALESCE(SUM(CASE WHEN m.mark_id IS NULL THEN 1 ELSE 0 END), 0) AS assessments_pending,
      COALESCE(SUM(CASE WHEN m.mark_id IS NOT NULL THEN m.marks_obtained ELSE 0 END), 0) AS total_marks_obtained,
      COALESCE(SUM(CASE WHEN m.mark_id IS NOT NULL THEN a.max_marks ELSE 0 END), 0) AS total_max_marks_evaluated,
      MAX(CASE WHEN m.mark_id IS NOT NULL AND a.max_marks > 0 THEN ROUND((m.marks_obtained / a.max_marks) * 100, 2) ELSE NULL END) AS highest_percentage,
      MIN(CASE WHEN m.mark_id IS NOT NULL AND a.max_marks > 0 THEN ROUND((m.marks_obtained / a.max_marks) * 100, 2) ELSE NULL END) AS lowest_percentage
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     JOIN assessments a ON a.semester_subject_id = ss.semester_subject_id
     LEFT JOIN marks m ON m.assessment_id = a.assessment_id AND m.enrollment_id = enr.enrollment_id
     ${detailWhereSql}
     GROUP BY ss.semester_subject_id, sem.semester_id, sem.term_name, ay.year_name, ay.start_date, sem.semester_number, sub.subject_code, sub.subject_name, sub.credits
     ORDER BY ay.start_date DESC, sem.semester_number ASC, sub.subject_code ASC`,
    detailParams
  );

  // 3. Assessment-Wise Summary
  const [assessmentRows] = await pool.query(
    `SELECT
      a.assessment_id,
      a.semester_subject_id,
      a.assessment_name,
      a.assessment_type,
      a.max_marks,
      a.weightage_percentage,
      a.assessment_date,
      sub.subject_code,
      sub.subject_name,
      sem.term_name,
      ay.year_name,
      COUNT(*) AS expected_submissions,
      COUNT(m.mark_id) AS graded_count,
      COALESCE(SUM(CASE WHEN m.mark_id IS NULL THEN 1 ELSE 0 END), 0) AS pending_count,
      ROUND(AVG(m.marks_obtained), 2) AS average_score,
      MAX(m.marks_obtained) AS highest_score,
      MIN(m.marks_obtained) AS lowest_score
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     JOIN assessments a ON a.semester_subject_id = ss.semester_subject_id
     LEFT JOIN marks m ON m.assessment_id = a.assessment_id AND m.enrollment_id = enr.enrollment_id
     ${detailWhereSql}
     GROUP BY a.assessment_id, a.semester_subject_id, a.assessment_name, a.assessment_type, a.max_marks, a.weightage_percentage, a.assessment_date, sub.subject_code, sub.subject_name, sem.term_name, ay.year_name, ay.start_date
     ORDER BY COALESCE(a.assessment_date, DATE(a.created_at)) DESC, a.assessment_id DESC`,
    detailParams
  );

  // 4. Student-Wise Summary (Admin & Teacher only; Student sees self-summary)
  let studentRows = [];
  if (scope.role === 'Admin' || scope.role === 'Teacher') {
    const [sRows] = await pool.query(
      `SELECT
        stu.student_id,
        stu.roll_number,
        stu.first_name,
        stu.last_name,
        stu.status AS student_status,
        COUNT(*) AS assessments_expected,
        COUNT(m.mark_id) AS assessments_evaluated,
        COALESCE(SUM(CASE WHEN m.mark_id IS NULL THEN 1 ELSE 0 END), 0) AS assessments_pending,
        COALESCE(SUM(CASE WHEN m.mark_id IS NOT NULL THEN m.marks_obtained ELSE 0 END), 0) AS total_marks_obtained,
        COALESCE(SUM(CASE WHEN m.mark_id IS NOT NULL THEN a.max_marks ELSE 0 END), 0) AS total_max_marks_evaluated
       FROM student_semesters enr
       JOIN students stu ON enr.student_id = stu.student_id
       JOIN semesters sem ON enr.semester_id = sem.semester_id
       JOIN academic_years ay ON sem.academic_year_id = ay.year_id
       JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
       JOIN subjects sub ON ss.subject_id = sub.subject_id
       JOIN assessments a ON a.semester_subject_id = ss.semester_subject_id
       LEFT JOIN marks m ON m.assessment_id = a.assessment_id AND m.enrollment_id = enr.enrollment_id
       ${detailWhereSql}
       GROUP BY stu.student_id, stu.roll_number, stu.first_name, stu.last_name, stu.status
       ORDER BY stu.roll_number ASC`,
      detailParams
    );
    studentRows = sRows;
  }

  // 5. Detailed Paginated Marks Rows
  const [[countRow]] = await pool.query(
    `SELECT COUNT(*) AS total
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     JOIN assessments a ON a.semester_subject_id = ss.semester_subject_id
     LEFT JOIN marks m ON m.assessment_id = a.assessment_id AND m.enrollment_id = enr.enrollment_id
     ${detailWhereSql}`,
    detailParams
  );
  const totalRecords = parseInt(countRow.total, 10) || 0;
  const limitNum = forExport ? EXPORT_ROW_LIMIT : filters.limit;
  const pageNum = forExport ? 1 : filters.page;
  const offset = (pageNum - 1) * limitNum;

  const [detailRows] = await pool.query(
    `SELECT
      stu.student_id,
      stu.roll_number,
      stu.first_name,
      stu.last_name,
      sem.semester_id,
      sem.term_name,
      ay.year_name,
      ss.semester_subject_id,
      sub.subject_code,
      sub.subject_name,
      a.assessment_id,
      a.assessment_name,
      a.assessment_type,
      a.max_marks,
      a.weightage_percentage,
      a.assessment_date,
      m.mark_id,
      m.marks_obtained,
      m.grade,
      m.remarks,
      m.updated_at AS graded_at
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     JOIN assessments a ON a.semester_subject_id = ss.semester_subject_id
     LEFT JOIN marks m ON m.assessment_id = a.assessment_id AND m.enrollment_id = enr.enrollment_id
     ${detailWhereSql}
     ORDER BY ay.start_date DESC, sem.semester_number ASC, sub.subject_code ASC, COALESCE(a.assessment_date, DATE(a.created_at)) DESC, stu.roll_number ASC
     LIMIT ? OFFSET ?`,
    [...detailParams, limitNum, offset]
  );

  return {
    role: scope.role,
    calculation_note: 'Percentages are computed as (SUM(marks_obtained) / SUM(evaluated max_marks)) * 100 over graded submissions only. Pending assessments are excluded from denominators and never treated as zero.',
    ...(forExport ? {
      export_meta: {
        row_limit: EXPORT_ROW_LIMIT,
        total_rows: totalRecords,
        exported_rows: detailRows.length,
        truncated: totalRecords > EXPORT_ROW_LIMIT
      }
    } : {}),
    summary: {
      unique_assessments: parseInt(sumRow.unique_assessments, 10) || 0,
      total_evaluations: parseInt(sumRow.total_evaluations, 10) || 0,
      assessments_evaluated: evaluated,
      assessments_pending: parseInt(sumRow.assessments_pending, 10) || 0,
      students_evaluated: parseInt(sumRow.students_evaluated, 10) || 0,
      total_marks_obtained: parseFloat(obtained.toFixed(2)),
      total_max_marks_evaluated: parseFloat(maxEval.toFixed(2)),
      overall_percentage: overallPct,
      highest_percentage: sumRow.highest_percentage !== null ? parseFloat(sumRow.highest_percentage) : null,
      lowest_percentage: sumRow.lowest_percentage !== null ? parseFloat(sumRow.lowest_percentage) : null
    },
    subject_summary: subjectRows.map(r => {
      const ev = parseInt(r.assessments_evaluated, 10) || 0;
      const obt = parseFloat(r.total_marks_obtained) || 0;
      const maxE = parseFloat(r.total_max_marks_evaluated) || 0;
      return {
        semester_subject_id: r.semester_subject_id,
        semester_id: r.semester_id,
        term_name: r.term_name,
        year_name: r.year_name,
        subject_code: r.subject_code,
        subject_name: r.subject_name,
        credits: parseFloat(r.credits),
        total_evaluations: parseInt(r.total_evaluations, 10) || 0,
        assessments_evaluated: ev,
        assessments_pending: parseInt(r.assessments_pending, 10) || 0,
        total_marks_obtained: parseFloat(obt.toFixed(2)),
        total_max_marks_evaluated: parseFloat(maxE.toFixed(2)),
        average_percentage: ev > 0 && maxE > 0 ? parseFloat(((obt / maxE) * 100).toFixed(2)) : null,
        highest_percentage: r.highest_percentage !== null ? parseFloat(r.highest_percentage) : null,
        lowest_percentage: r.lowest_percentage !== null ? parseFloat(r.lowest_percentage) : null
      };
    }),
    assessment_summary: assessmentRows.map(a => {
      const maxM = parseFloat(a.max_marks);
      const graded = parseInt(a.graded_count, 10) || 0;
      const avgS = a.average_score !== null ? parseFloat(a.average_score) : null;
      return {
        assessment_id: a.assessment_id,
        semester_subject_id: a.semester_subject_id,
        assessment_name: a.assessment_name,
        assessment_type: a.assessment_type,
        max_marks: maxM,
        weightage_percentage: parseFloat(a.weightage_percentage),
        assessment_date: a.assessment_date,
        subject_code: a.subject_code,
        subject_name: a.subject_name,
        term_name: a.term_name,
        year_name: a.year_name,
        expected_submissions: parseInt(a.expected_submissions, 10) || 0,
        graded_count: graded,
        pending_count: parseInt(a.pending_count, 10) || 0,
        average_score: avgS,
        highest_score: a.highest_score !== null ? parseFloat(a.highest_score) : null,
        lowest_score: a.lowest_score !== null ? parseFloat(a.lowest_score) : null,
        average_percentage: graded > 0 && avgS !== null && maxM > 0
          ? parseFloat(((avgS / maxM) * 100).toFixed(2))
          : null
      };
    }),
    student_summary: studentRows.map(s => {
      const ev = parseInt(s.assessments_evaluated, 10) || 0;
      const obt = parseFloat(s.total_marks_obtained) || 0;
      const maxE = parseFloat(s.total_max_marks_evaluated) || 0;
      return {
        student_id: s.student_id,
        roll_number: s.roll_number,
        first_name: s.first_name,
        last_name: s.last_name,
        student_status: s.student_status,
        assessments_expected: parseInt(s.assessments_expected, 10) || 0,
        assessments_evaluated: ev,
        assessments_pending: parseInt(s.assessments_pending, 10) || 0,
        total_marks_obtained: parseFloat(obt.toFixed(2)),
        total_max_marks_evaluated: parseFloat(maxE.toFixed(2)),
        percentage: ev > 0 && maxE > 0 ? parseFloat(((obt / maxE) * 100).toFixed(2)) : null
      };
    }),
    detailed_records: detailRows.map(r => {
      const isGraded = r.mark_id !== null && r.marks_obtained !== null;
      const maxM = parseFloat(r.max_marks);
      const obt = isGraded ? parseFloat(r.marks_obtained) : null;
      return {
        student_id: r.student_id,
        roll_number: r.roll_number,
        student_name: `${r.first_name} ${r.last_name}`.trim(),
        semester_id: r.semester_id,
        term_name: r.term_name,
        year_name: r.year_name,
        semester_subject_id: r.semester_subject_id,
        subject_code: r.subject_code,
        subject_name: r.subject_name,
        assessment_id: r.assessment_id,
        assessment_name: r.assessment_name,
        assessment_type: r.assessment_type,
        assessment_date: r.assessment_date,
        max_marks: maxM,
        weightage_percentage: parseFloat(r.weightage_percentage),
        mark_id: r.mark_id || null,
        marks_obtained: obt,
        percentage: isGraded && maxM > 0 ? parseFloat(((obt / maxM) * 100).toFixed(2)) : null,
        evaluation_status: isGraded ? 'Graded' : 'Pending',
        grade: r.grade || null,
        remarks: r.remarks || null
      };
    }),
    pagination: {
      total: totalRecords,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.max(1, Math.ceil(totalRecords / limitNum))
    }
  };
}

/**
 * Generates Attendance Report (Overall, Subject-wise, Student-wise, Low-Attendance & Session History).
 */
async function fetchAttendanceReport(scope, filters, { forExport = false } = {}) {
  const baseWhere = buildAcademicScopeWhere(scope, filters, {
    dateColumn: 'ats.session_date'
  });

  const extraConds = [...baseWhere.conditions];
  const extraParams = [...baseWhere.params];
  if (filters.attendance_status) {
    if (filters.attendance_status === 'Unmarked') {
      extraConds.push('ar.attendance_id IS NULL');
    } else {
      extraConds.push('ar.status = ?');
      extraParams.push(filters.attendance_status);
    }
  }
  const whereSql = extraConds.length > 0 ? `WHERE ${extraConds.join(' AND ')}` : '';

  // 1. Overall Summary
  const [[sumRow]] = await pool.query(
    `SELECT
      COUNT(DISTINCT ats.session_id) AS unique_sessions,
      COUNT(ar.attendance_id) AS total_records_marked,
      COALESCE(SUM(CASE WHEN ar.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Late' THEN 1 ELSE 0 END), 0) AS late_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Excused' THEN 1 ELSE 0 END), 0) AS excused_count,
      COALESCE(SUM(CASE WHEN ar.attendance_id IS NULL THEN 1 ELSE 0 END), 0) AS unmarked_count
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     JOIN attendance_sessions ats ON ats.semester_subject_id = ss.semester_subject_id
     LEFT JOIN attendance_records ar ON ar.session_id = ats.session_id AND ar.enrollment_id = enr.enrollment_id
     ${whereSql}`,
    extraParams
  );

  const overallMetrics = {
    unique_sessions: parseInt(sumRow.unique_sessions, 10) || 0,
    unmarked_count: parseInt(sumRow.unmarked_count, 10) || 0,
    ...computeAttendanceMetrics(sumRow, scope.threshold)
  };

  // 2. Subject-Wise Attendance Summary
  const [subjectRows] = await pool.query(
    `SELECT
      ss.semester_subject_id,
      sem.semester_id,
      sem.term_name,
      ay.year_name,
      sub.subject_code,
      sub.subject_name,
      COUNT(DISTINCT ats.session_id) AS total_sessions,
      COUNT(ar.attendance_id) AS total_records_marked,
      COALESCE(SUM(CASE WHEN ar.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Late' THEN 1 ELSE 0 END), 0) AS late_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Excused' THEN 1 ELSE 0 END), 0) AS excused_count
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     JOIN attendance_sessions ats ON ats.semester_subject_id = ss.semester_subject_id
     LEFT JOIN attendance_records ar ON ar.session_id = ats.session_id AND ar.enrollment_id = enr.enrollment_id
     ${whereSql}
     GROUP BY ss.semester_subject_id, sem.semester_id, sem.term_name, ay.year_name, ay.start_date, sem.semester_number, sub.subject_code, sub.subject_name
     ORDER BY ay.start_date DESC, sem.semester_number ASC, sub.subject_code ASC`,
    extraParams
  );

  const subjectSummary = subjectRows.map(r => ({
    semester_subject_id: r.semester_subject_id,
    semester_id: r.semester_id,
    term_name: r.term_name,
    year_name: r.year_name,
    subject_code: r.subject_code,
    subject_name: r.subject_name,
    total_sessions: parseInt(r.total_sessions, 10) || 0,
    ...computeAttendanceMetrics(r, scope.threshold)
  }));

  // 3. Student-Wise Attendance Summary & Low-Attendance List
  // Group by (student, semester_subject) for accurate low-attendance detection per course
  const [studentCourseRows] = await pool.query(
    `SELECT
      stu.student_id,
      stu.roll_number,
      stu.first_name,
      stu.last_name,
      sem.semester_id,
      sem.term_name,
      ay.year_name,
      ss.semester_subject_id,
      sub.subject_code,
      sub.subject_name,
      COUNT(ar.attendance_id) AS total_records_marked,
      COALESCE(SUM(CASE WHEN ar.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Late' THEN 1 ELSE 0 END), 0) AS late_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_count,
      COALESCE(SUM(CASE WHEN ar.status = 'Excused' THEN 1 ELSE 0 END), 0) AS excused_count
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     JOIN attendance_sessions ats ON ats.semester_subject_id = ss.semester_subject_id
     LEFT JOIN attendance_records ar ON ar.session_id = ats.session_id AND ar.enrollment_id = enr.enrollment_id
     ${whereSql}
     GROUP BY stu.student_id, stu.roll_number, stu.first_name, stu.last_name, sem.semester_id, sem.term_name, ay.year_name, ss.semester_subject_id, sub.subject_code, sub.subject_name
     ORDER BY stu.roll_number ASC, sub.subject_code ASC`,
    extraParams
  );

  const studentSummary = studentCourseRows.map(r => ({
    student_id: r.student_id,
    roll_number: r.roll_number,
    student_name: `${r.first_name} ${r.last_name}`.trim(),
    semester_id: r.semester_id,
    term_name: r.term_name,
    year_name: r.year_name,
    semester_subject_id: r.semester_subject_id,
    subject_code: r.subject_code,
    subject_name: r.subject_name,
    ...computeAttendanceMetrics(r, scope.threshold)
  }));

  const lowAttendanceStudents = studentSummary
    .filter(s => s.evaluated_count > 0 && s.attendance_percentage !== null && s.attendance_percentage < scope.threshold)
    .sort((a, b) => a.attendance_percentage - b.attendance_percentage || a.roll_number.localeCompare(b.roll_number));

  overallMetrics.low_attendance_count = lowAttendanceStudents.length;

  // 4. Paginated Session-Wise Attendance History
  const [[countRow]] = await pool.query(
    `SELECT COUNT(*) AS total
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     JOIN attendance_sessions ats ON ats.semester_subject_id = ss.semester_subject_id
     LEFT JOIN attendance_records ar ON ar.session_id = ats.session_id AND ar.enrollment_id = enr.enrollment_id
     ${whereSql}`,
    extraParams
  );

  const totalSessions = parseInt(countRow.total, 10) || 0;
  const limitNum = forExport ? EXPORT_ROW_LIMIT : filters.limit;
  const pageNum = forExport ? 1 : filters.page;
  const offset = (pageNum - 1) * limitNum;

  const [sessionRows] = await pool.query(
    `SELECT
      ats.session_id,
      ats.session_date,
      ats.session_time,
      ats.session_type,
      ats.topic_covered,
      ss.semester_subject_id,
      sub.subject_code,
      sub.subject_name,
      sem.semester_id,
      sem.term_name,
      ay.year_name,
      stu.student_id,
      stu.roll_number,
      stu.first_name,
      stu.last_name,
      ar.attendance_id,
      ar.status AS attendance_status,
      ar.remarks
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN semester_subjects ss ON ss.semester_id = enr.semester_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     JOIN attendance_sessions ats ON ats.semester_subject_id = ss.semester_subject_id
     LEFT JOIN attendance_records ar ON ar.session_id = ats.session_id AND ar.enrollment_id = enr.enrollment_id
     ${whereSql}
     ORDER BY ats.session_date DESC, ats.session_time DESC, ats.session_id DESC, stu.roll_number ASC
     LIMIT ? OFFSET ?`,
    [...extraParams, limitNum, offset]
  );

  return {
    role: scope.role,
    threshold_percentage: scope.threshold,
    threshold_note: scope.thresholdNote,
    calculation_note: 'Attended = Present + Late; Evaluated = Present + Late + Absent; Excused sessions are excluded from the denominator; 0 Evaluated = Not Evaluated.',
    ...(forExport ? {
      export_meta: {
        row_limit: EXPORT_ROW_LIMIT,
        total_rows: totalSessions,
        exported_rows: sessionRows.length,
        truncated: totalSessions > EXPORT_ROW_LIMIT
      }
    } : {}),
    summary: overallMetrics,
    subject_summary: subjectSummary,
    student_summary: studentSummary,
    low_attendance_students: lowAttendanceStudents,
    session_history: sessionRows.map(r => ({
      session_id: r.session_id,
      session_date: r.session_date,
      session_time: r.session_time,
      session_type: r.session_type,
      topic_covered: r.topic_covered || null,
      semester_subject_id: r.semester_subject_id,
      subject_code: r.subject_code,
      subject_name: r.subject_name,
      semester_id: r.semester_id,
      term_name: r.term_name,
      year_name: r.year_name,
      student_id: r.student_id,
      roll_number: r.roll_number,
      student_name: `${r.first_name} ${r.last_name}`.trim(),
      attendance_id: r.attendance_id || null,
      status: r.attendance_status || 'Unmarked',
      remarks: r.remarks || null
    })),
    pagination: {
      total: totalSessions,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.max(1, Math.ceil(totalSessions / limitNum))
    }
  };
}

/**
 * Generates Admin-only Enrollment & Academic Structure Report.
 */
async function fetchEnrollmentReport(scope, filters, { forExport = false } = {}) {
  // 1. Unique Master Student Status Counts
  const stuConds = [];
  const stuParams = [];
  if (filters.student_status) {
    stuConds.push('status = ?');
    stuParams.push(filters.student_status);
  }
  const stuWhereSql = stuConds.length > 0 ? `WHERE ${stuConds.join(' AND ')}` : '';
  const [stuStatusRows] = await pool.query(
    `SELECT status, COUNT(*) AS count FROM students ${stuWhereSql} GROUP BY status ORDER BY status ASC`,
    stuParams
  );
  const stuStatusMap = { Active: 0, Inactive: 0, Graduated: 0, Suspended: 0 };
  stuStatusRows.forEach(r => { stuStatusMap[r.status] = parseInt(r.count, 10) || 0; });
  const totalMasterStudents = Object.values(stuStatusMap).reduce((a, b) => a + b, 0);

  // 2. Enrollment Status Breakdown (filtered by AY, semester, student, enrollment_status, date range, search)
  const enrConds = [];
  const enrParams = [];
  if (filters.academic_year_id) { enrConds.push('sem.academic_year_id = ?'); enrParams.push(filters.academic_year_id); }
  if (filters.semester_id) { enrConds.push('enr.semester_id = ?'); enrParams.push(filters.semester_id); }
  if (filters.student_id) { enrConds.push('enr.student_id = ?'); enrParams.push(filters.student_id); }
  if (filters.enrollment_status) { enrConds.push('enr.enrollment_status = ?'); enrParams.push(filters.enrollment_status); }
  if (filters.student_status) { enrConds.push('stu.status = ?'); enrParams.push(filters.student_status); }
  if (filters.date_from) { enrConds.push('enr.enrollment_date >= ?'); enrParams.push(filters.date_from); }
  if (filters.date_to) { enrConds.push('enr.enrollment_date <= ?'); enrParams.push(filters.date_to); }
  if (filters.search) {
    const term = `%${filters.search}%`;
    enrConds.push('(stu.roll_number LIKE ? OR CONCAT(stu.first_name, " ", stu.last_name) LIKE ? OR sem.term_name LIKE ? OR ay.year_name LIKE ?)');
    enrParams.push(term, term, term, term);
  }
  const enrWhereSql = enrConds.length > 0 ? `WHERE ${enrConds.join(' AND ')}` : '';

  const [enrStatusRows] = await pool.query(
    `SELECT enr.enrollment_status, COUNT(*) AS count
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     ${enrWhereSql}
     GROUP BY enr.enrollment_status`,
    enrParams
  );
  const enrStatusMap = { Enrolled: 0, Completed: 0, Dropped: 0 };
  enrStatusRows.forEach(r => { enrStatusMap[r.enrollment_status] = parseInt(r.count, 10) || 0; });
  const totalEnrollments = Object.values(enrStatusMap).reduce((a, b) => a + b, 0);

  // 3. Semester-Wise Enrollment Counts (distinct students + offering count via subquery)
  const semConds = [];
  const semParams = [];
  if (filters.academic_year_id) { semConds.push('sem.academic_year_id = ?'); semParams.push(filters.academic_year_id); }
  if (filters.semester_id) { semConds.push('sem.semester_id = ?'); semParams.push(filters.semester_id); }
  const semWhereSql = semConds.length > 0 ? `WHERE ${semConds.join(' AND ')}` : '';

  const [semesterEnrollments] = await pool.query(
    `SELECT
      sem.semester_id,
      sem.semester_number,
      sem.term_name,
      ay.year_name,
      (SELECT COUNT(DISTINCT enr.student_id) FROM student_semesters enr WHERE enr.semester_id = sem.semester_id) AS students_enrolled,
      (SELECT COUNT(*) FROM student_semesters enr WHERE enr.semester_id = sem.semester_id AND enr.enrollment_status = 'Enrolled') AS active_enrolled,
      (SELECT COUNT(*) FROM student_semesters enr WHERE enr.semester_id = sem.semester_id AND enr.enrollment_status = 'Completed') AS completed_count,
      (SELECT COUNT(*) FROM student_semesters enr WHERE enr.semester_id = sem.semester_id AND enr.enrollment_status = 'Dropped') AS dropped_count,
      (SELECT COUNT(*) FROM semester_subjects ss WHERE ss.semester_id = sem.semester_id) AS offerings_count
     FROM semesters sem
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     ${semWhereSql}
     ORDER BY ay.start_date DESC, sem.semester_number ASC`,
    semParams
  );

  // 4. Subject Offering Enrollment & Faculty Summary
  const offConds = [];
  const offParams = [];
  if (filters.academic_year_id) { offConds.push('sem.academic_year_id = ?'); offParams.push(filters.academic_year_id); }
  if (filters.semester_id) { offConds.push('sem.semester_id = ?'); offParams.push(filters.semester_id); }
  if (filters.subject_id) { offConds.push('ss.subject_id = ?'); offParams.push(filters.subject_id); }
  if (filters.semester_subject_id) { offConds.push('ss.semester_subject_id = ?'); offParams.push(filters.semester_subject_id); }
  const offWhereSql = offConds.length > 0 ? `WHERE ${offConds.join(' AND ')}` : '';

  const [offeringSummaries] = await pool.query(
    `SELECT
      ss.semester_subject_id,
      sem.semester_id,
      sem.term_name,
      ay.year_name,
      sub.subject_id,
      sub.subject_code,
      sub.subject_name,
      sub.credits,
      sub.department,
      ss.teacher_id,
      t.teacher_code,
      COALESCE(NULLIF(TRIM(ss.faculty_name), ''), CONCAT(t.first_name, ' ', t.last_name)) AS instructor_name,
      (SELECT COUNT(DISTINCT enr.student_id) FROM student_semesters enr WHERE enr.semester_id = ss.semester_id) AS enrolled_students_count,
      (SELECT COUNT(*) FROM assessments a WHERE a.semester_subject_id = ss.semester_subject_id) AS assessments_count,
      (SELECT COUNT(*) FROM attendance_sessions ats WHERE ats.semester_subject_id = ss.semester_subject_id) AS sessions_count
     FROM semester_subjects ss
     JOIN semesters sem ON ss.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     JOIN subjects sub ON ss.subject_id = sub.subject_id
     LEFT JOIN teachers t ON ss.teacher_id = t.teacher_id
     ${offWhereSql}
     ORDER BY ay.start_date DESC, sem.semester_number ASC, sub.subject_code ASC`,
    offParams
  );

  const assignedOfferings = offeringSummaries.filter(o => o.teacher_id !== null).length;
  const unassignedOfferings = offeringSummaries.length - assignedOfferings;

  // 5. Teacher Assignment Summaries (using distinct counts)
  const [teacherSummaries] = await pool.query(
    `SELECT
      t.teacher_id,
      t.teacher_code,
      t.first_name,
      t.last_name,
      t.department,
      t.designation,
      COUNT(DISTINCT ss.semester_subject_id) AS assigned_offerings,
      COUNT(DISTINCT ss.semester_id) AS semesters_covered,
      (SELECT COUNT(DISTINCT enr.student_id)
       FROM student_semesters enr
       WHERE enr.semester_id IN (
         SELECT DISTINCT ss2.semester_id FROM semester_subjects ss2 WHERE ss2.teacher_id = t.teacher_id
       )) AS unique_students_taught
     FROM teachers t
     LEFT JOIN semester_subjects ss ON ss.teacher_id = t.teacher_id
     GROUP BY t.teacher_id, t.teacher_code, t.first_name, t.last_name, t.department, t.designation
     ORDER BY t.teacher_code ASC`
  );

  // 6. Paginated Detailed Enrollments
  const [[countRow]] = await pool.query(
    `SELECT COUNT(*) AS total
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     ${enrWhereSql}`,
    enrParams
  );
  const totalDetail = parseInt(countRow.total, 10) || 0;
  const limitNum = forExport ? EXPORT_ROW_LIMIT : filters.limit;
  const pageNum = forExport ? 1 : filters.page;
  const offset = (pageNum - 1) * limitNum;

  const [detailedEnrollments] = await pool.query(
    `SELECT
      enr.enrollment_id,
      enr.enrollment_date,
      enr.enrollment_status,
      stu.student_id,
      stu.roll_number,
      stu.first_name,
      stu.last_name,
      stu.email,
      stu.status AS student_status,
      sem.semester_id,
      sem.term_name,
      sem.semester_number,
      ay.year_name,
      (SELECT COUNT(*) FROM semester_subjects ss WHERE ss.semester_id = enr.semester_id) AS semester_subjects_count
     FROM student_semesters enr
     JOIN students stu ON enr.student_id = stu.student_id
     JOIN semesters sem ON enr.semester_id = sem.semester_id
     JOIN academic_years ay ON sem.academic_year_id = ay.year_id
     ${enrWhereSql}
     ORDER BY ay.start_date DESC, sem.semester_number ASC, stu.roll_number ASC
     LIMIT ? OFFSET ?`,
    [...enrParams, limitNum, offset]
  );

  return {
    role: scope.role,
    ...(forExport ? {
      export_meta: {
        row_limit: EXPORT_ROW_LIMIT,
        total_rows: totalDetail,
        exported_rows: detailedEnrollments.length,
        truncated: totalDetail > EXPORT_ROW_LIMIT
      }
    } : {}),
    summary: {
      total_students: totalMasterStudents,
      active_students: stuStatusMap.Active,
      inactive_students: stuStatusMap.Inactive,
      graduated_students: stuStatusMap.Graduated,
      suspended_students: stuStatusMap.Suspended,
      total_enrollments: totalEnrollments,
      active_enrolled: enrStatusMap.Enrolled,
      completed_enrollments: enrStatusMap.Completed,
      dropped_enrollments: enrStatusMap.Dropped,
      total_offerings: offeringSummaries.length,
      assigned_offerings: assignedOfferings,
      unassigned_offerings: unassignedOfferings,
      total_teachers: teacherSummaries.length
    },
    student_status_breakdown: Object.entries(stuStatusMap).map(([status, count]) => ({ status, count })),
    enrollment_status_breakdown: Object.entries(enrStatusMap).map(([status, count]) => ({ status, count })),
    semester_enrollments: semesterEnrollments.map(r => ({
      ...r,
      students_enrolled: parseInt(r.students_enrolled, 10) || 0,
      active_enrolled: parseInt(r.active_enrolled, 10) || 0,
      completed_count: parseInt(r.completed_count, 10) || 0,
      dropped_count: parseInt(r.dropped_count, 10) || 0,
      offerings_count: parseInt(r.offerings_count, 10) || 0
    })),
    offering_enrollments: offeringSummaries.map(r => ({
      ...r,
      credits: parseFloat(r.credits),
      enrolled_students_count: parseInt(r.enrolled_students_count, 10) || 0,
      assessments_count: parseInt(r.assessments_count, 10) || 0,
      sessions_count: parseInt(r.sessions_count, 10) || 0
    })),
    teacher_assignments: teacherSummaries.map(r => ({
      teacher_id: r.teacher_id,
      teacher_code: r.teacher_code,
      teacher_name: `${r.first_name} ${r.last_name}`.trim(),
      department: r.department,
      designation: r.designation || null,
      assigned_offerings: parseInt(r.assigned_offerings, 10) || 0,
      semesters_covered: parseInt(r.semesters_covered, 10) || 0,
      unique_students_taught: parseInt(r.unique_students_taught, 10) || 0
    })),
    detailed_enrollments: detailedEnrollments.map(r => ({
      enrollment_id: r.enrollment_id,
      enrollment_date: r.enrollment_date,
      enrollment_status: r.enrollment_status,
      student_id: r.student_id,
      roll_number: r.roll_number,
      student_name: `${r.first_name} ${r.last_name}`.trim(),
      email: r.email,
      student_status: r.student_status,
      semester_id: r.semester_id,
      term_name: r.term_name,
      year_name: r.year_name,
      semester_subjects_count: parseInt(r.semester_subjects_count, 10) || 0
    })),
    pagination: {
      total: totalDetail,
      page: pageNum,
      limit: limitNum,
      totalPages: Math.max(1, Math.ceil(totalDetail / limitNum))
    }
  };
}

module.exports = {
  DEFAULT_ATTENDANCE_THRESHOLD,
  getStoredAttendanceThreshold,
  resolveReportScope,
  fetchReportFiltersData,
  fetchOverviewReport,
  fetchAcademicPerformanceReport,
  fetchAttendanceReport,
  fetchEnrollmentReport
};
