/**
 * Performance Controller
 * Computes student and class academic performance using SQL aggregation.
 * Calculates total marks obtained, total max marks, percentages, GPA/classification,
 * and handles edge cases (zero marks, unsubmitted assessments) gracefully.
 */
const { pool } = require('../config/db');
const { checkStudentAccess, checkTeacherOfferingAccess } = require('../utils/rbacUtils');

/**
 * Helper to assign performance classification from percentage.
 */
const getClassification = (percentage) => {
  const p = parseFloat(percentage);
  if (isNaN(p) || p <= 0) return 'Not Evaluated';
  if (p >= 90) return 'Distinction (A+)';
  if (p >= 80) return 'First Class with Distinction (A)';
  if (p >= 70) return 'First Class (B+)';
  if (p >= 60) return 'Higher Second Class (B)';
  if (p >= 50) return 'Second Class (C)';
  if (p >= 40) return 'Pass Class (D)';
  return 'Fail (F)';
};

/**
 * @route   GET /api/performance/student/:student_id/overall
 * @desc    Get overall academic performance for a student across all semesters
 */
const getStudentOverallPerformance = async (req, res) => {
  try {
    const studentId = req.validatedIds?.student_id || parseInt(req.params.student_id, 10);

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

    // 2. Compute overall performance aggregation
    const [overallRows] = await pool.query(
      `SELECT 
        COUNT(m.mark_id) AS total_assessments_taken,
        COALESCE(SUM(m.marks_obtained), 0) AS total_marks_obtained,
        COALESCE(SUM(a.max_marks), 0) AS total_max_marks,
        CASE 
          WHEN COALESCE(SUM(a.max_marks), 0) > 0 
          THEN ROUND((SUM(m.marks_obtained) / SUM(a.max_marks)) * 100, 2)
          ELSE 0.00 
        END AS overall_percentage
       FROM student_semesters enr
       JOIN marks m ON enr.enrollment_id = m.enrollment_id
       JOIN assessments a ON m.assessment_id = a.assessment_id
       WHERE enr.student_id = ?`,
      [studentId]
    );

    const overall = overallRows[0];
    const totalMarks = parseFloat(overall.total_marks_obtained);
    const totalMax = parseFloat(overall.total_max_marks);
    const percentage = parseFloat(overall.overall_percentage);

    // 3. Semester-wise breakdown
    const [semesterRows] = await pool.query(
      `SELECT 
        sem.semester_id,
        sem.term_name,
        sem.semester_number,
        ay.year_name,
        enr.enrollment_id,
        enr.enrollment_status,
        COUNT(m.mark_id) AS assessments_taken,
        COALESCE(SUM(m.marks_obtained), 0) AS total_marks_obtained,
        COALESCE(SUM(a.max_marks), 0) AS total_max_marks,
        CASE 
          WHEN COALESCE(SUM(a.max_marks), 0) > 0 
          THEN ROUND((SUM(m.marks_obtained) / SUM(a.max_marks)) * 100, 2)
          ELSE 0.00 
        END AS percentage
       FROM student_semesters enr
       JOIN semesters sem ON enr.semester_id = sem.semester_id
       JOIN academic_years ay ON sem.academic_year_id = ay.year_id
       LEFT JOIN marks m ON enr.enrollment_id = m.enrollment_id
       LEFT JOIN assessments a ON m.assessment_id = a.assessment_id
       WHERE enr.student_id = ?
       GROUP BY sem.semester_id, sem.term_name, sem.semester_number, ay.year_name, enr.enrollment_id, enr.enrollment_status
       ORDER BY sem.semester_number ASC`,
      [studentId]
    );

    const semesters = semesterRows.map(s => ({
      ...s,
      total_marks_obtained: parseFloat(s.total_marks_obtained),
      total_max_marks: parseFloat(s.total_max_marks),
      percentage: parseFloat(s.percentage),
      classification: getClassification(s.percentage)
    }));

    // 4. Subject-wise breakdown
    const [subjectRows] = await pool.query(
      `SELECT 
        s.subject_id,
        s.subject_code,
        s.subject_name,
        s.credits,
        COUNT(m.mark_id) AS assessments_taken,
        COALESCE(SUM(m.marks_obtained), 0) AS total_marks_obtained,
        COALESCE(SUM(a.max_marks), 0) AS total_max_marks,
        CASE 
          WHEN COALESCE(SUM(a.max_marks), 0) > 0 
          THEN ROUND((SUM(m.marks_obtained) / SUM(a.max_marks)) * 100, 2)
          ELSE 0.00 
        END AS percentage
       FROM student_semesters enr
       JOIN marks m ON enr.enrollment_id = m.enrollment_id
       JOIN assessments a ON m.assessment_id = a.assessment_id
       JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       WHERE enr.student_id = ?
       GROUP BY s.subject_id, s.subject_code, s.subject_name, s.credits
       ORDER BY s.subject_code ASC`,
      [studentId]
    );

    const subjects = subjectRows.map(sub => ({
      ...sub,
      total_marks_obtained: parseFloat(sub.total_marks_obtained),
      total_max_marks: parseFloat(sub.total_max_marks),
      percentage: parseFloat(sub.percentage),
      classification: getClassification(sub.percentage)
    }));

    res.status(200).json({
      status: 'success',
      student,
      summary: {
        total_assessments_taken: overall.total_assessments_taken,
        total_marks_obtained: totalMarks,
        total_max_marks: totalMax,
        overall_percentage: percentage,
        classification: getClassification(percentage)
      },
      semester_breakdown: semesters,
      subject_breakdown: subjects
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to compute student overall performance.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/performance/student/:student_id/semester/:semester_id
 * @desc    Get academic performance for a student in a specific semester
 */
const getStudentSemesterPerformance = async (req, res) => {
  try {
    const studentId = req.validatedIds?.student_id || parseInt(req.params.student_id, 10);
    const semesterId = req.validatedIds?.semester_id || parseInt(req.params.semester_id, 10);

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
      'SELECT enrollment_id, enrollment_status, enrollment_date FROM student_semesters WHERE student_id = ? AND semester_id = ?',
      [studentId, semesterId]
    );

    if (enrollmentRows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Student '${studentRows[0].first_name} ${studentRows[0].last_name}' is not enrolled in semester '${semesterRows[0].term_name}'.`
      });
    }

    const enrollmentId = enrollmentRows[0].enrollment_id;

    // 4. Aggregate semester total for this enrollment
    const [summaryRows] = await pool.query(
      `SELECT 
        COUNT(m.mark_id) AS total_assessments_taken,
        COALESCE(SUM(m.marks_obtained), 0) AS total_marks_obtained,
        COALESCE(SUM(a.max_marks), 0) AS total_max_marks,
        CASE 
          WHEN COALESCE(SUM(a.max_marks), 0) > 0 
          THEN ROUND((SUM(m.marks_obtained) / SUM(a.max_marks)) * 100, 2)
          ELSE 0.00 
        END AS percentage
       FROM marks m
       JOIN assessments a ON m.assessment_id = a.assessment_id
       WHERE m.enrollment_id = ?`,
      [enrollmentId]
    );

    const summary = summaryRows[0];
    const totalMarks = parseFloat(summary.total_marks_obtained);
    const totalMax = parseFloat(summary.total_max_marks);
    const percentage = parseFloat(summary.percentage);

    // 5. Subject-wise breakdown for this semester
    const [subjects] = await pool.query(
      `SELECT 
        ss.semester_subject_id,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        s.credits,
        COUNT(m.mark_id) AS assessments_taken,
        COALESCE(SUM(m.marks_obtained), 0) AS total_marks_obtained,
        COALESCE(SUM(a.max_marks), 0) AS total_max_marks,
        CASE 
          WHEN COALESCE(SUM(a.max_marks), 0) > 0 
          THEN ROUND((SUM(m.marks_obtained) / SUM(a.max_marks)) * 100, 2)
          ELSE 0.00 
        END AS percentage
       FROM semester_subjects ss
       JOIN subjects s ON ss.subject_id = s.subject_id
       LEFT JOIN assessments a ON ss.semester_subject_id = a.semester_subject_id
       LEFT JOIN marks m ON a.assessment_id = m.assessment_id AND m.enrollment_id = ?
       WHERE ss.semester_id = ?
       GROUP BY ss.semester_subject_id, s.subject_id, s.subject_code, s.subject_name, s.credits
       ORDER BY s.subject_code ASC`,
      [enrollmentId, semesterId]
    );

    // 6. Individual marks list for this semester
    const [marksList] = await pool.query(
      `SELECT 
        m.mark_id,
        m.assessment_id,
        a.assessment_name,
        a.assessment_type,
        a.max_marks,
        a.weightage_percentage,
        m.marks_obtained,
        m.grade,
        m.remarks,
        s.subject_code,
        s.subject_name,
        ROUND((m.marks_obtained / a.max_marks) * 100, 2) AS percentage
       FROM marks m
       JOIN assessments a ON m.assessment_id = a.assessment_id
       JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       WHERE m.enrollment_id = ?
       ORDER BY s.subject_code ASC, a.assessment_name ASC`,
      [enrollmentId]
    );

    res.status(200).json({
      status: 'success',
      student: studentRows[0],
      semester: semesterRows[0],
      enrollment: enrollmentRows[0],
      summary: {
        total_assessments_taken: summary.total_assessments_taken,
        total_marks_obtained: totalMarks,
        total_max_marks: totalMax,
        percentage,
        classification: getClassification(percentage)
      },
      subjects: subjects.map(sub => ({
        ...sub,
        total_marks_obtained: parseFloat(sub.total_marks_obtained),
        total_max_marks: parseFloat(sub.total_max_marks),
        percentage: parseFloat(sub.percentage),
        classification: getClassification(sub.percentage)
      })),
      marks_details: marksList
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to compute semester performance.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/performance/semester-subject/:semester_subject_id
 * @desc    Get class performance analytics for a specific subject offering
 */
const getSubjectOfferingPerformance = async (req, res) => {
  try {
    const semSubId = req.validatedIds?.semester_subject_id || parseInt(req.params.semester_subject_id, 10);

    // 1. Verify offering exists
    const [offeringRows] = await pool.query(
      `SELECT 
        ss.semester_subject_id,
        ss.semester_id,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        s.credits,
        sem.term_name,
        sem.semester_number,
        ay.year_name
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

    // Teacher authorization check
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

    // 2. Count enrolled students in this semester
    const [enrolledStudents] = await pool.query(
      'SELECT COUNT(*) AS total_enrolled FROM student_semesters WHERE semester_id = ?',
      [offering.semester_id]
    );

    // 3. Assessment-level statistics
    const [assessmentStats] = await pool.query(
      `SELECT 
        a.assessment_id,
        a.assessment_name,
        a.assessment_type,
        a.max_marks,
        a.weightage_percentage,
        COUNT(m.mark_id) AS submissions_count,
        COALESCE(ROUND(AVG(m.marks_obtained), 2), 0) AS average_score,
        COALESCE(MAX(m.marks_obtained), 0) AS highest_score,
        COALESCE(MIN(m.marks_obtained), 0) AS lowest_score,
        CASE 
          WHEN a.max_marks > 0 
          THEN ROUND((COALESCE(AVG(m.marks_obtained), 0) / a.max_marks) * 100, 2)
          ELSE 0.00 
        END AS average_percentage
       FROM assessments a
       LEFT JOIN marks m ON a.assessment_id = m.assessment_id
       WHERE a.semester_subject_id = ?
       GROUP BY a.assessment_id, a.assessment_name, a.assessment_type, a.max_marks, a.weightage_percentage
       ORDER BY a.created_at ASC`,
      [semSubId]
    );

    // 4. Overall subject offering statistics across students
    const [overallStats] = await pool.query(
      `SELECT 
        COUNT(DISTINCT m.enrollment_id) AS graded_students_count,
        COALESCE(ROUND(AVG(m.marks_obtained / a.max_marks * 100), 2), 0) AS class_average_percentage,
        COALESCE(ROUND(MAX(m.marks_obtained / a.max_marks * 100), 2), 0) AS highest_percentage,
        COALESCE(ROUND(MIN(m.marks_obtained / a.max_marks * 100), 2), 0) AS lowest_percentage
       FROM assessments a
       JOIN marks m ON a.assessment_id = m.assessment_id
       WHERE a.semester_subject_id = ?`,
      [semSubId]
    );

    const stats = overallStats[0];

    // 5. Student-wise performance breakdown in this subject offering
    const [studentPerfRows] = await pool.query(
      `SELECT
        stu.student_id,
        stu.roll_number,
        stu.first_name,
        stu.last_name,
        enr.enrollment_id,
        COUNT(m.mark_id) AS assessments_taken,
        COALESCE(SUM(m.marks_obtained), 0) AS total_marks_obtained,
        COALESCE(SUM(CASE WHEN m.mark_id IS NOT NULL THEN a.max_marks ELSE 0 END), 0) AS total_max_marks,
        CASE
          WHEN COALESCE(SUM(CASE WHEN m.mark_id IS NOT NULL THEN a.max_marks ELSE 0 END), 0) > 0
          THEN ROUND((SUM(m.marks_obtained) / SUM(CASE WHEN m.mark_id IS NOT NULL THEN a.max_marks ELSE 0 END)) * 100, 2)
          ELSE NULL
        END AS percentage
       FROM student_semesters enr
       JOIN students stu ON enr.student_id = stu.student_id
       LEFT JOIN assessments a ON a.semester_subject_id = ?
       LEFT JOIN marks m ON m.assessment_id = a.assessment_id AND m.enrollment_id = enr.enrollment_id
       WHERE enr.semester_id = ?
       GROUP BY stu.student_id, stu.roll_number, stu.first_name, stu.last_name, enr.enrollment_id
       ORDER BY stu.roll_number ASC`,
      [semSubId, offering.semester_id]
    );

    res.status(200).json({
      status: 'success',
      subject_offering: offering,
      class_summary: {
        total_students_enrolled: enrolledStudents[0].total_enrolled,
        students_evaluated: stats.graded_students_count,
        class_average_percentage: parseFloat(stats.class_average_percentage),
        highest_percentage: parseFloat(stats.highest_percentage),
        lowest_percentage: parseFloat(stats.lowest_percentage)
      },
      assessments: assessmentStats.map(a => ({
        ...a,
        average_score: parseFloat(a.average_score),
        highest_score: parseFloat(a.highest_score),
        lowest_score: parseFloat(a.lowest_score),
        average_percentage: parseFloat(a.average_percentage)
      })),
      students: studentPerfRows.map(sp => ({
        student_id: sp.student_id,
        roll_number: sp.roll_number,
        first_name: sp.first_name,
        last_name: sp.last_name,
        enrollment_id: sp.enrollment_id,
        assessments_taken: parseInt(sp.assessments_taken, 10) || 0,
        total_marks_obtained: parseFloat(sp.total_marks_obtained) || 0,
        total_max_marks: parseFloat(sp.total_max_marks) || 0,
        percentage: sp.percentage !== null ? parseFloat(sp.percentage) : null
      }))
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to compute subject offering performance.',
      error: 'An internal server error occurred.'
    });
  }
};

module.exports = {
  getStudentOverallPerformance,
  getStudentSemesterPerformance,
  getSubjectOfferingPerformance
};
