/**
 * Attendance Analytics Controller
 * Computes SQL-driven attendance metrics, subject-wise and semester-wise percentages,
 * and low-attendance defaulters based on configurable thresholds.
 *
 * Attendance Calculation Rubric:
 * - Attended Sessions = Present + Late
 * - Evaluated Sessions = Present + Late + Absent (Excused sessions are deducted from denominator)
 * - If Evaluated Sessions == 0: attendance_percentage is NULL and eligibility_status is "Not Evaluated"
 *   (including when all records are Excused or when zero records exist).
 * - If Evaluated Sessions > 0: attendance_percentage = ((Present + Late) / (Present + Late + Absent)) * 100
 */
const { pool } = require('../config/db');
const { checkStudentAccess, checkTeacherOfferingAccess } = require('../utils/rbacUtils');

const DEFAULT_THRESHOLD = 75.00;

/**
 * Helper to determine attendance eligibility status.
 * Returns 'Not Evaluated' when evaluatedCount is 0 or percentage is null.
 */
const getEligibilityStatus = (percentage, evaluatedCount, threshold = DEFAULT_THRESHOLD) => {
  if (evaluatedCount === 0 || percentage === null || percentage === undefined) {
    return 'Not Evaluated';
  }
  const p = parseFloat(percentage);
  return p >= threshold ? 'Eligible' : 'Low Attendance / Ineligible';
};

/**
 * Helper to format percentage (null if evaluatedCount is 0).
 */
const formatPercentage = (val, evaluatedCount) => {
  if (evaluatedCount === 0 || val === null || val === undefined) {
    return null;
  }
  return parseFloat(val);
};

/**
 * @route   GET /api/attendance/analytics/student/:student_id/overall
 * @desc    Get overall attendance analytics for a student across all semesters
 */
const getStudentOverallAttendance = async (req, res) => {
  try {
    const studentId = req.validatedIds?.student_id || parseInt(req.params.student_id, 10);
    const threshold = req.query.threshold ? parseFloat(req.query.threshold) : DEFAULT_THRESHOLD;

    // RBAC & Record-level student access check
    const access = await checkStudentAccess(req, studentId);
    if (!access.allowed) {
      return res.status(access.status).json({
        status: 'error',
        message: access.message
      });
    }

    // 1. Verify student exists
    const [studentRows] = await pool.query(
      `SELECT student_id, roll_number, first_name, last_name, email, admission_date, status
       FROM students
       WHERE student_id = ?`,
      [studentId]
    );

    if (studentRows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Student with ID ${studentId} not found.`
      });
    }

    const student = studentRows[0];

    // 2. Compute overall attendance metrics
    const [overallRows] = await pool.query(
      `SELECT 
        COUNT(ar.attendance_id) AS total_records_marked,
        COALESCE(SUM(CASE WHEN ar.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Late' THEN 1 ELSE 0 END), 0) AS late_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Excused' THEN 1 ELSE 0 END), 0) AS excused_count,
        COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late') THEN 1 ELSE 0 END), 0) AS attended_count,
        COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END), 0) AS evaluated_count,
        CASE 
          WHEN COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END), 0) > 0
          THEN ROUND((SUM(CASE WHEN ar.status IN ('Present', 'Late') THEN 1 ELSE 0 END) / 
                      SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END)) * 100, 2)
          ELSE NULL
        END AS attendance_percentage
       FROM student_semesters enr
       LEFT JOIN attendance_records ar ON enr.enrollment_id = ar.enrollment_id
       WHERE enr.student_id = ?`,
      [studentId]
    );

    const overall = overallRows[0];
    const totalMarked = parseInt(overall.total_records_marked, 10);
    const evaluatedCount = parseInt(overall.evaluated_count, 10);
    const percentage = formatPercentage(overall.attendance_percentage, evaluatedCount);

    // 3. Semester-wise breakdown
    const [semesterRows] = await pool.query(
      `SELECT 
        sem.semester_id,
        sem.term_name,
        sem.semester_number,
        ay.year_name,
        enr.enrollment_id,
        COUNT(ar.attendance_id) AS total_records_marked,
        COALESCE(SUM(CASE WHEN ar.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Late' THEN 1 ELSE 0 END), 0) AS late_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Excused' THEN 1 ELSE 0 END), 0) AS excused_count,
        COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late') THEN 1 ELSE 0 END), 0) AS attended_count,
        COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END), 0) AS evaluated_count,
        CASE 
          WHEN COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END), 0) > 0
          THEN ROUND((SUM(CASE WHEN ar.status IN ('Present', 'Late') THEN 1 ELSE 0 END) / 
                      SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END)) * 100, 2)
          ELSE NULL
        END AS attendance_percentage
       FROM student_semesters enr
       JOIN semesters sem ON enr.semester_id = sem.semester_id
       JOIN academic_years ay ON sem.academic_year_id = ay.year_id
       LEFT JOIN attendance_records ar ON enr.enrollment_id = ar.enrollment_id
       WHERE enr.student_id = ?
       GROUP BY sem.semester_id, sem.term_name, sem.semester_number, ay.year_name, enr.enrollment_id
       ORDER BY sem.semester_number ASC`,
      [studentId]
    );

    const semesters = semesterRows.map(s => {
      const sEvaluated = parseInt(s.evaluated_count, 10);
      const sPercentage = formatPercentage(s.attendance_percentage, sEvaluated);
      return {
        ...s,
        total_records_marked: parseInt(s.total_records_marked, 10),
        present_count: parseInt(s.present_count, 10),
        late_count: parseInt(s.late_count, 10),
        absent_count: parseInt(s.absent_count, 10),
        excused_count: parseInt(s.excused_count, 10),
        attended_count: parseInt(s.attended_count, 10),
        evaluated_count: sEvaluated,
        attendance_percentage: sPercentage,
        eligibility_status: getEligibilityStatus(sPercentage, sEvaluated, threshold)
      };
    });

    // 4. Subject-wise breakdown
    const [subjectRows] = await pool.query(
      `SELECT 
        s.subject_id,
        s.subject_code,
        s.subject_name,
        s.credits,
        COUNT(ar.attendance_id) AS total_records_marked,
        COALESCE(SUM(CASE WHEN ar.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Late' THEN 1 ELSE 0 END), 0) AS late_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Excused' THEN 1 ELSE 0 END), 0) AS excused_count,
        COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late') THEN 1 ELSE 0 END), 0) AS attended_count,
        COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END), 0) AS evaluated_count,
        CASE 
          WHEN COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END), 0) > 0
          THEN ROUND((SUM(CASE WHEN ar.status IN ('Present', 'Late') THEN 1 ELSE 0 END) / 
                      SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END)) * 100, 2)
          ELSE NULL
        END AS attendance_percentage
       FROM student_semesters enr
       JOIN attendance_records ar ON enr.enrollment_id = ar.enrollment_id
       JOIN attendance_sessions ats ON ar.session_id = ats.session_id
       JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       WHERE enr.student_id = ?
       GROUP BY s.subject_id, s.subject_code, s.subject_name, s.credits
       ORDER BY s.subject_code ASC`,
      [studentId]
    );

    const subjects = subjectRows.map(sub => {
      const subEvaluated = parseInt(sub.evaluated_count, 10);
      const subPercentage = formatPercentage(sub.attendance_percentage, subEvaluated);
      return {
        ...sub,
        total_records_marked: parseInt(sub.total_records_marked, 10),
        present_count: parseInt(sub.present_count, 10),
        late_count: parseInt(sub.late_count, 10),
        absent_count: parseInt(sub.absent_count, 10),
        excused_count: parseInt(sub.excused_count, 10),
        attended_count: parseInt(sub.attended_count, 10),
        evaluated_count: subEvaluated,
        attendance_percentage: subPercentage,
        eligibility_status: getEligibilityStatus(subPercentage, subEvaluated, threshold)
      };
    });

    res.status(200).json({
      status: 'success',
      student,
      summary: {
        total_records_marked: totalMarked,
        present_count: parseInt(overall.present_count, 10),
        late_count: parseInt(overall.late_count, 10),
        absent_count: parseInt(overall.absent_count, 10),
        excused_count: parseInt(overall.excused_count, 10),
        attended_count: parseInt(overall.attended_count, 10),
        evaluated_count: evaluatedCount,
        attendance_percentage: percentage,
        threshold_percentage: threshold,
        eligibility_status: getEligibilityStatus(percentage, evaluatedCount, threshold),
        calculation_rule: 'Percentage = ((Present + Late) / (Present + Late + Absent)) * 100 when Evaluated Sessions > 0, else null with status "Not Evaluated". Excused sessions are excluded from denominator.'
      },
      semester_breakdown: semesters,
      subject_breakdown: subjects
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to compute student attendance analytics.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/attendance/analytics/student/:student_id/semester/:semester_id
 * @desc    Get student attendance analytics for a specific semester
 */
const getStudentSemesterAttendance = async (req, res) => {
  try {
    const studentId = req.validatedIds?.student_id || parseInt(req.params.student_id, 10);
    const semesterId = req.validatedIds?.semester_id || parseInt(req.params.semester_id, 10);
    const threshold = req.query.threshold ? parseFloat(req.query.threshold) : DEFAULT_THRESHOLD;

    // RBAC & Record-level student access check
    const access = await checkStudentAccess(req, studentId);
    if (!access.allowed) {
      return res.status(access.status).json({
        status: 'error',
        message: access.message
      });
    }

    // Teacher isolation: verify teacher teaches offering in this semester for this student
    if (req.user && req.user.role === 'Teacher') {
      const [tCheck] = await pool.query(
        `SELECT 1 FROM student_semesters ss
         JOIN semester_subjects sub ON ss.semester_id = sub.semester_id
         WHERE ss.student_id = ? AND ss.semester_id = ? AND sub.teacher_id = ?
         LIMIT 1`,
        [studentId, semesterId, req.user.teacher_id]
      );
      if (tCheck.length === 0) {
        return res.status(403).json({
          status: 'error',
          message: 'Forbidden: You do not teach any offerings in this semester for this student.'
        });
      }
    }

    // 1. Verify student exists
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

    // 2. Verify semester exists
    const [semesterRows] = await pool.query(
      `SELECT sem.semester_id, sem.term_name, sem.semester_number, ay.year_name
       FROM semesters sem
       JOIN academic_years ay ON sem.academic_year_id = ay.year_id
       WHERE sem.semester_id = ?`,
      [semesterId]
    );

    if (semesterRows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Semester with ID ${semesterId} not found.`
      });
    }

    // 3. Verify student enrollment in this semester
    const [enrollmentRows] = await pool.query(
      'SELECT enrollment_id, enrollment_status FROM student_semesters WHERE student_id = ? AND semester_id = ?',
      [studentId, semesterId]
    );

    if (enrollmentRows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Student '${studentRows[0].first_name} ${studentRows[0].last_name}' is not enrolled in semester '${semesterRows[0].term_name}'.`
      });
    }

    const enrollmentId = enrollmentRows[0].enrollment_id;

    // 4. Semester summary
    const [summaryRows] = await pool.query(
      `SELECT 
        COUNT(ar.attendance_id) AS total_records_marked,
        COALESCE(SUM(CASE WHEN ar.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Late' THEN 1 ELSE 0 END), 0) AS late_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Excused' THEN 1 ELSE 0 END), 0) AS excused_count,
        COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late') THEN 1 ELSE 0 END), 0) AS attended_count,
        COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END), 0) AS evaluated_count,
        CASE 
          WHEN COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END), 0) > 0
          THEN ROUND((SUM(CASE WHEN ar.status IN ('Present', 'Late') THEN 1 ELSE 0 END) / 
                      SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END)) * 100, 2)
          ELSE NULL
        END AS attendance_percentage
       FROM attendance_records ar
       WHERE ar.enrollment_id = ?`,
      [enrollmentId]
    );

    const summary = summaryRows[0];
    const totalMarked = parseInt(summary.total_records_marked, 10);
    const evaluatedCount = parseInt(summary.evaluated_count, 10);
    const percentage = formatPercentage(summary.attendance_percentage, evaluatedCount);

    // 5. Subject breakdown in this semester
    const [subjects] = await pool.query(
      `SELECT 
        ss.semester_subject_id,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        s.credits,
        COUNT(ar.attendance_id) AS total_records_marked,
        COALESCE(SUM(CASE WHEN ar.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Late' THEN 1 ELSE 0 END), 0) AS late_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Excused' THEN 1 ELSE 0 END), 0) AS excused_count,
        COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late') THEN 1 ELSE 0 END), 0) AS attended_count,
        COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END), 0) AS evaluated_count,
        CASE 
          WHEN COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END), 0) > 0
          THEN ROUND((SUM(CASE WHEN ar.status IN ('Present', 'Late') THEN 1 ELSE 0 END) / 
                      SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END)) * 100, 2)
          ELSE NULL
        END AS attendance_percentage
       FROM semester_subjects ss
       JOIN subjects s ON ss.subject_id = s.subject_id
       LEFT JOIN attendance_sessions ats ON ss.semester_subject_id = ats.semester_subject_id
       LEFT JOIN attendance_records ar ON ats.session_id = ar.session_id AND ar.enrollment_id = ?
       WHERE ss.semester_id = ?
       GROUP BY ss.semester_subject_id, s.subject_id, s.subject_code, s.subject_name, s.credits
       ORDER BY s.subject_code ASC`,
      [enrollmentId, semesterId]
    );

    // 6. Detailed session records for this student in this semester
    const [records] = await pool.query(
      `SELECT 
        ar.attendance_id,
        ar.session_id,
        ar.status,
        ar.remarks,
        ats.session_date,
        ats.session_time,
        ats.session_type,
        ats.topic_covered,
        s.subject_code,
        s.subject_name
       FROM attendance_records ar
       JOIN attendance_sessions ats ON ar.session_id = ats.session_id
       JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       WHERE ar.enrollment_id = ?
       ORDER BY ats.session_date ASC, ats.session_time ASC`,
      [enrollmentId]
    );

    res.status(200).json({
      status: 'success',
      student: studentRows[0],
      semester: semesterRows[0],
      enrollment: enrollmentRows[0],
      summary: {
        total_records_marked: totalMarked,
        present_count: parseInt(summary.present_count, 10),
        late_count: parseInt(summary.late_count, 10),
        absent_count: parseInt(summary.absent_count, 10),
        excused_count: parseInt(summary.excused_count, 10),
        attended_count: parseInt(summary.attended_count, 10),
        evaluated_count: evaluatedCount,
        attendance_percentage: percentage,
        threshold_percentage: threshold,
        eligibility_status: getEligibilityStatus(percentage, evaluatedCount, threshold)
      },
      subjects: subjects.map(sub => {
        const subEvaluated = parseInt(sub.evaluated_count, 10);
        const subPercentage = formatPercentage(sub.attendance_percentage, subEvaluated);
        return {
          ...sub,
          total_records_marked: parseInt(sub.total_records_marked, 10),
          present_count: parseInt(sub.present_count, 10),
          late_count: parseInt(sub.late_count, 10),
          absent_count: parseInt(sub.absent_count, 10),
          excused_count: parseInt(sub.excused_count, 10),
          attended_count: parseInt(sub.attended_count, 10),
          evaluated_count: subEvaluated,
          attendance_percentage: subPercentage,
          eligibility_status: getEligibilityStatus(subPercentage, subEvaluated, threshold)
        };
      }),
      attendance_records: records
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to compute semester attendance analytics.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/attendance/analytics/semester-subject/:semester_subject_id
 * @desc    Get class attendance analytics for a specific semester-subject offering
 */
const getSubjectOfferingAttendance = async (req, res) => {
  try {
    const semSubId = req.validatedIds?.semester_subject_id || parseInt(req.params.semester_subject_id, 10);
    const threshold = req.query.threshold ? parseFloat(req.query.threshold) : DEFAULT_THRESHOLD;

    // 1. Verify offering exists
    const [offeringRows] = await pool.query(
      `SELECT ss.semester_subject_id, ss.semester_id, s.subject_id, s.subject_code, s.subject_name, s.credits,
              sem.term_name, sem.semester_number, ay.year_name
       FROM semester_subjects ss
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN semesters sem ON ss.semester_id = sem.semester_id
       JOIN academic_years ay ON sem.academic_year_id = ay.year_id
       WHERE ss.semester_subject_id = ?`,
      [semSubId]
    );

    if (offeringRows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Semester subject offering with ID ${semSubId} not found.`
      });
    }

    // Teacher isolation check
    if (req.user && req.user.role === 'Teacher') {
      const access = await checkTeacherOfferingAccess(req.user.teacher_id, semSubId);
      if (!access.allowed) {
        return res.status(access.status).json({
          status: 'error',
          message: access.message
        });
      }
    }

    const offering = offeringRows[0];

    // 2. Count enrolled students
    const [enrolledRows] = await pool.query(
      'SELECT COUNT(*) AS total_enrolled FROM student_semesters WHERE semester_id = ?',
      [offering.semester_id]
    );
    const totalEnrolled = enrolledRows[0].total_enrolled;

    // 3. Count total sessions conducted
    const [sessionRows] = await pool.query(
      'SELECT COUNT(*) AS total_sessions FROM attendance_sessions WHERE semester_subject_id = ?',
      [semSubId]
    );
    const totalSessions = sessionRows[0].total_sessions;

    // 4. Class-wide overall attendance percentages across all sessions
    const [classStats] = await pool.query(
      `SELECT 
        COUNT(ar.attendance_id) AS total_records_marked,
        COALESCE(SUM(CASE WHEN ar.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Late' THEN 1 ELSE 0 END), 0) AS late_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Excused' THEN 1 ELSE 0 END), 0) AS excused_count,
        COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END), 0) AS evaluated_count,
        CASE 
          WHEN COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END), 0) > 0
          THEN ROUND((SUM(CASE WHEN ar.status IN ('Present', 'Late') THEN 1 ELSE 0 END) / 
                      SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END)) * 100, 2)
          ELSE NULL
        END AS class_average_percentage
       FROM attendance_sessions ats
       JOIN attendance_records ar ON ats.session_id = ar.session_id
       WHERE ats.semester_subject_id = ?`,
      [semSubId]
    );

    const stats = classStats[0];
    const classEvaluated = parseInt(stats.evaluated_count, 10);
    const classAvgPercentage = formatPercentage(stats.class_average_percentage, classEvaluated);

    // 5. Individual student attendance breakdown in this subject offering
    const [students] = await pool.query(
      `SELECT 
        stu.student_id,
        stu.roll_number,
        stu.first_name,
        stu.last_name,
        enr.enrollment_id,
        COUNT(ar.attendance_id) AS total_records_marked,
        COALESCE(SUM(CASE WHEN ar.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Late' THEN 1 ELSE 0 END), 0) AS late_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Excused' THEN 1 ELSE 0 END), 0) AS excused_count,
        COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late') THEN 1 ELSE 0 END), 0) AS attended_count,
        COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END), 0) AS evaluated_count,
        CASE 
          WHEN COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END), 0) > 0
          THEN ROUND((SUM(CASE WHEN ar.status IN ('Present', 'Late') THEN 1 ELSE 0 END) / 
                      SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END)) * 100, 2)
          ELSE NULL
        END AS attendance_percentage
       FROM student_semesters enr
       JOIN students stu ON enr.student_id = stu.student_id
       LEFT JOIN (
         SELECT ar_inner.enrollment_id, ar_inner.attendance_id, ar_inner.status
         FROM attendance_records ar_inner
         JOIN attendance_sessions ats_inner ON ar_inner.session_id = ats_inner.session_id
         WHERE ats_inner.semester_subject_id = ?
       ) ar ON enr.enrollment_id = ar.enrollment_id
       WHERE enr.semester_id = ?
       GROUP BY stu.student_id, stu.roll_number, stu.first_name, stu.last_name, enr.enrollment_id
       ORDER BY stu.roll_number ASC`,
      [semSubId, offering.semester_id]
    );

    const studentList = students.map(s => {
      const sEvaluated = parseInt(s.evaluated_count, 10);
      const sPercentage = formatPercentage(s.attendance_percentage, sEvaluated);
      return {
        ...s,
        total_records_marked: parseInt(s.total_records_marked, 10),
        present_count: parseInt(s.present_count, 10),
        late_count: parseInt(s.late_count, 10),
        absent_count: parseInt(s.absent_count, 10),
        excused_count: parseInt(s.excused_count, 10),
        attended_count: parseInt(s.attended_count, 10),
        evaluated_count: sEvaluated,
        attendance_percentage: sPercentage,
        eligibility_status: getEligibilityStatus(sPercentage, sEvaluated, threshold)
      };
    });

    const lowAttendanceStudents = studentList.filter(
      s => s.evaluated_count > 0 && s.attendance_percentage !== null && s.attendance_percentage < threshold
    );

    res.status(200).json({
      status: 'success',
      subject_offering: offering,
      class_summary: {
        total_students_enrolled: totalEnrolled,
        total_sessions_conducted: totalSessions,
        total_records_marked: parseInt(stats.total_records_marked, 10),
        present_count: parseInt(stats.present_count, 10),
        late_count: parseInt(stats.late_count, 10),
        absent_count: parseInt(stats.absent_count, 10),
        excused_count: parseInt(stats.excused_count, 10),
        evaluated_count: classEvaluated,
        class_average_percentage: classAvgPercentage,
        threshold_percentage: threshold,
        low_attendance_count: lowAttendanceStudents.length
      },
      students: studentList,
      low_attendance_students: lowAttendanceStudents
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to compute class attendance analytics.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/attendance/analytics/low-attendance
 * @desc    Get all students with attendance below threshold (default 75%)
 */
const getLowAttendanceStudents = async (req, res) => {
  try {
    const threshold = req.query.threshold !== undefined ? parseFloat(req.query.threshold) : DEFAULT_THRESHOLD;
    const { semester_id, semester_subject_id } = req.query;

    if (isNaN(threshold) || threshold < 0 || threshold > 100) {
      return res.status(400).json({
        status: 'error',
        message: 'threshold must be a number between 0 and 100.'
      });
    }

    let query = `
      SELECT 
        stu.student_id,
        stu.roll_number,
        stu.first_name,
        stu.last_name,
        stu.email,
        sem.semester_id,
        sem.term_name,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        COUNT(ar.attendance_id) AS total_records_marked,
        COALESCE(SUM(CASE WHEN ar.status = 'Present' THEN 1 ELSE 0 END), 0) AS present_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Late' THEN 1 ELSE 0 END), 0) AS late_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Absent' THEN 1 ELSE 0 END), 0) AS absent_count,
        COALESCE(SUM(CASE WHEN ar.status = 'Excused' THEN 1 ELSE 0 END), 0) AS excused_count,
        COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late') THEN 1 ELSE 0 END), 0) AS attended_count,
        COALESCE(SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END), 0) AS evaluated_count,
        ROUND((SUM(CASE WHEN ar.status IN ('Present', 'Late') THEN 1 ELSE 0 END) / 
               SUM(CASE WHEN ar.status IN ('Present', 'Late', 'Absent') THEN 1 ELSE 0 END)) * 100, 2) AS attendance_percentage
      FROM attendance_records ar
      JOIN attendance_sessions ats ON ar.session_id = ats.session_id
      JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
      JOIN subjects s ON ss.subject_id = s.subject_id
      JOIN student_semesters enr ON ar.enrollment_id = enr.enrollment_id
      JOIN students stu ON enr.student_id = stu.student_id
      JOIN semesters sem ON enr.semester_id = sem.semester_id
      WHERE 1=1
    `;
    const params = [];

    if (semester_id) {
      query += ' AND sem.semester_id = ?';
      params.push(parseInt(semester_id, 10));
    }

    if (semester_subject_id) {
      query += ' AND ss.semester_subject_id = ?';
      params.push(parseInt(semester_subject_id, 10));
    }

    if (req.user && req.user.role === 'Teacher') {
      query += ' AND ss.teacher_id = ?';
      params.push(req.user.teacher_id);
    }

    query += `
      GROUP BY 
        stu.student_id, stu.roll_number, stu.first_name, stu.last_name, stu.email,
        sem.semester_id, sem.term_name, s.subject_id, s.subject_code, s.subject_name
      HAVING 
        evaluated_count > 0 
        AND attendance_percentage < ?
      ORDER BY attendance_percentage ASC, stu.roll_number ASC
    `;
    params.push(threshold);

    const [rows] = await pool.query(query, params);

    res.status(200).json({
      status: 'success',
      threshold_percentage: threshold,
      defaulters_count: rows.length,
      data: rows.map(r => ({
        ...r,
        total_records_marked: parseInt(r.total_records_marked, 10),
        present_count: parseInt(r.present_count, 10),
        late_count: parseInt(r.late_count, 10),
        absent_count: parseInt(r.absent_count, 10),
        excused_count: parseInt(r.excused_count, 10),
        attended_count: parseInt(r.attended_count, 10),
        evaluated_count: parseInt(r.evaluated_count, 10),
        attendance_percentage: r.attendance_percentage !== null ? parseFloat(r.attendance_percentage) : null,
        eligibility_status: 'Low Attendance / Ineligible'
      }))
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve low-attendance students.',
      error: 'An internal server error occurred.'
    });
  }
};

module.exports = {
  getStudentOverallAttendance,
  getStudentSemesterAttendance,
  getSubjectOfferingAttendance,
  getLowAttendanceStudents
};
