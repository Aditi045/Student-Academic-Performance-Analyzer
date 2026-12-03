/**
 * Marks Controller
 * Handles student assessment mark recording, updates, queries, and integrity enforcement.
 */
const { pool } = require('../config/db');
const {
  checkStudentAccess,
  checkTeacherMarksEntryAccess,
  checkTeacherAssessmentAccess,
  checkTeacherMarkItemAccess
} = require('../utils/rbacUtils');

/**
 * @route   POST /api/marks
 * @desc    Enter marks for a student enrollment in an assessment
 */
const enterMarks = async (req, res) => {
  try {
    const {
      assessment_id,
      enrollment_id,
      marks_obtained,
      grade,
      remarks
    } = req.body;

    const assId = parseInt(assessment_id, 10);
    const enrId = parseInt(enrollment_id, 10);
    const numMarks = parseFloat(marks_obtained);
    const gradeVal = grade ? grade.trim() : null;
    const remarksVal = remarks ? remarks.trim() : null;

    // 1. Verify assessment exists
    const [assessmentRows] = await pool.query(
      `SELECT a.assessment_id, a.assessment_name, a.max_marks, a.semester_subject_id, ss.semester_id, s.subject_name
       FROM assessments a
       JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       WHERE a.assessment_id = ?`,
      [assId]
    );

    if (assessmentRows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Assessment with ID ${assId} not found.`
      });
    }

    // 2. Verify enrollment exists
    const [enrollmentRows] = await pool.query(
      `SELECT enr.enrollment_id, enr.student_id, enr.semester_id, stu.roll_number, stu.first_name, stu.last_name
       FROM student_semesters enr
       JOIN students stu ON enr.student_id = stu.student_id
       WHERE enr.enrollment_id = ?`,
      [enrId]
    );

    if (enrollmentRows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Student semester enrollment with ID ${enrId} not found.`
      });
    }

    // Teacher record-level isolation check
    if (req.user && req.user.role === 'Teacher') {
      const access = await checkTeacherMarksEntryAccess(req.user.teacher_id, assId, enrId);
      if (!access.allowed) {
        return res.status(access.status).json({
          status: 'error',
          message: access.message
        });
      }
    }

    // 3. Prevent duplicate marks for same student enrollment & assessment
    const [duplicate] = await pool.query(
      'SELECT mark_id FROM marks WHERE assessment_id = ? AND enrollment_id = ?',
      [assId, enrId]
    );

    if (duplicate.length > 0) {
      return res.status(409).json({
        status: 'error',
        message: `Marks have already been entered for student '${enrollmentRows[0].first_name} ${enrollmentRows[0].last_name}' (${enrollmentRows[0].roll_number}) in assessment '${assessmentRows[0].assessment_name}'. Use PUT /api/marks/:id to update.`
      });
    }

    // 4. Insert marks (triggers trg_before_insert_marks will enforce max_marks ceiling & semester alignment)
    const [result] = await pool.query(
      `INSERT INTO marks (
        assessment_id,
        enrollment_id,
        marks_obtained,
        grade,
        remarks
      ) VALUES (?, ?, ?, ?, ?)`,
      [assId, enrId, numMarks, gradeVal, remarksVal]
    );

    const newMarkId = result.insertId;

    // 5. Fetch full details of created mark
    const [rows] = await pool.query(
      `SELECT 
        m.mark_id,
        m.assessment_id,
        m.enrollment_id,
        m.marks_obtained,
        m.grade,
        m.remarks,
        m.created_at,
        m.updated_at,
        a.assessment_name,
        a.assessment_type,
        a.max_marks,
        a.weightage_percentage,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        sem.semester_id,
        sem.term_name,
        sem.semester_number,
        stu.student_id,
        stu.roll_number,
        stu.first_name,
        stu.last_name,
        ss.teacher_id,
        ROUND((m.marks_obtained / a.max_marks) * 100, 2) AS percentage
       FROM marks m
       JOIN assessments a ON m.assessment_id = a.assessment_id
       JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN student_semesters enr ON m.enrollment_id = enr.enrollment_id
       JOIN students stu ON enr.student_id = stu.student_id
       JOIN semesters sem ON enr.semester_id = sem.semester_id
       WHERE m.mark_id = ?`,
      [newMarkId]
    );

    res.status(201).json({
      status: 'success',
      message: 'Marks recorded successfully.',
      data: rows[0]
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'Marks already exist for this student and assessment.',
        error: error.sqlMessage
      });
    }

    if (error.sqlState === '45000' || error.code === 'ER_SIGNAL_EXCEPTION') {
      return res.status(400).json({
        status: 'error',
        message: error.sqlMessage || 'Integrity constraint violated.'
      });
    }

    res.status(500).json({
      status: 'error',
      message: 'Failed to record marks.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/marks
 * @desc    Get all marks (supports filtering by student, assessment, semester, subject)
 */
const getAllMarks = async (req, res) => {
  try {
    const {
      student_id,
      assessment_id,
      enrollment_id,
      semester_id,
      semester_subject_id
    } = req.query;

    let query = `
      SELECT 
        m.mark_id,
        m.assessment_id,
        m.enrollment_id,
        m.marks_obtained,
        m.grade,
        m.remarks,
        m.created_at,
        m.updated_at,
        a.assessment_name,
        a.assessment_type,
        a.max_marks,
        a.weightage_percentage,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        s.credits,
        sem.semester_id,
        sem.term_name,
        sem.semester_number,
        stu.student_id,
        stu.roll_number,
        stu.first_name,
        stu.last_name,
        ROUND((m.marks_obtained / a.max_marks) * 100, 2) AS percentage
      FROM marks m
      JOIN assessments a ON m.assessment_id = a.assessment_id
      JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
      JOIN subjects s ON ss.subject_id = s.subject_id
      JOIN student_semesters enr ON m.enrollment_id = enr.enrollment_id
      JOIN students stu ON enr.student_id = stu.student_id
      JOIN semesters sem ON enr.semester_id = sem.semester_id
      WHERE 1=1
    `;
    const params = [];

    if (student_id && (!req.user || req.user.role !== 'Student')) {
      query += ' AND stu.student_id = ?';
      params.push(parseInt(student_id, 10));
    }

    if (assessment_id) {
      query += ' AND m.assessment_id = ?';
      params.push(parseInt(assessment_id, 10));
    }

    if (enrollment_id) {
      query += ' AND m.enrollment_id = ?';
      params.push(parseInt(enrollment_id, 10));
    }

    if (semester_id) {
      query += ' AND sem.semester_id = ?';
      params.push(parseInt(semester_id, 10));
    }

    if (semester_subject_id) {
      query += ' AND ss.semester_subject_id = ?';
      params.push(parseInt(semester_subject_id, 10));
    }

    // Role-based record isolation
    if (req.user && req.user.role === 'Student') {
      query += ' AND stu.student_id = ?';
      params.push(req.user.student_id);
    } else if (req.user && req.user.role === 'Teacher') {
      query += ' AND ss.teacher_id = ?';
      params.push(req.user.teacher_id);
    }

    query += ' ORDER BY sem.semester_number ASC, s.subject_code ASC, a.assessment_name ASC';

    const [rows] = await pool.query(query, params);

    res.status(200).json({
      status: 'success',
      count: rows.length,
      data: rows
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve marks.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/marks/:id
 * @desc    Get mark record by ID
 */
const getMarkById = async (req, res) => {
  try {
    const id = req.validatedIds?.id || parseInt(req.params.id, 10);

    const [rows] = await pool.query(
      `SELECT 
        m.mark_id,
        m.assessment_id,
        m.enrollment_id,
        m.marks_obtained,
        m.grade,
        m.remarks,
        m.created_at,
        m.updated_at,
        a.assessment_name,
        a.assessment_type,
        a.max_marks,
        a.weightage_percentage,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        s.credits,
        sem.semester_id,
        sem.term_name,
        sem.semester_number,
        stu.student_id,
        stu.roll_number,
        stu.first_name,
        stu.last_name,
        ss.teacher_id,
        ROUND((m.marks_obtained / a.max_marks) * 100, 2) AS percentage
       FROM marks m
       JOIN assessments a ON m.assessment_id = a.assessment_id
       JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN student_semesters enr ON m.enrollment_id = enr.enrollment_id
       JOIN students stu ON enr.student_id = stu.student_id
       JOIN semesters sem ON enr.semester_id = sem.semester_id
       WHERE m.mark_id = ?`,
      [id]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Marks record with ID ${id} not found.`
      });
    }

    const markItem = rows[0];

    // Student isolation: must belong to the requesting student
    if (req.user && req.user.role === 'Student' && markItem.student_id !== req.user.student_id) {
      return res.status(403).json({
        status: 'error',
        message: 'Forbidden: You can only view your own marks records.'
      });
    }

    // Teacher isolation: must belong to an offering taught by the teacher
    if (req.user && req.user.role === 'Teacher' && markItem.teacher_id !== req.user.teacher_id) {
      return res.status(403).json({
        status: 'error',
        message: 'Forbidden: This mark record belongs to an offering not assigned to you.'
      });
    }

    res.status(200).json({
      status: 'success',
      data: rows[0]
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve mark record.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/marks/student/:student_id
 * @desc    Get all marks for a specific student across all semesters
 */
const getMarksByStudent = async (req, res) => {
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

    // Verify student exists
    const [student] = await pool.query(
      'SELECT student_id, roll_number, first_name, last_name FROM students WHERE student_id = ?',
      [studentId]
    );

    if (student.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Student with ID ${studentId} not found.`
      });
    }

    let marksQuery = `SELECT 
        m.mark_id,
        m.assessment_id,
        m.enrollment_id,
        m.marks_obtained,
        m.grade,
        m.remarks,
        m.created_at,
        m.updated_at,
        a.assessment_name,
        a.assessment_type,
        a.max_marks,
        a.weightage_percentage,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        s.credits,
        sem.semester_id,
        sem.term_name,
        sem.semester_number,
        ROUND((m.marks_obtained / a.max_marks) * 100, 2) AS percentage
       FROM marks m
       JOIN assessments a ON m.assessment_id = a.assessment_id
       JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN student_semesters enr ON m.enrollment_id = enr.enrollment_id
       JOIN semesters sem ON enr.semester_id = sem.semester_id
       WHERE enr.student_id = ?`;

    const marksParams = [studentId];

    // If teacher, only return marks for assessments in offerings taught by this teacher
    if (req.user && req.user.role === 'Teacher') {
      marksQuery += ' AND ss.teacher_id = ?';
      marksParams.push(req.user.teacher_id);
    }

    marksQuery += ' ORDER BY sem.semester_number ASC, s.subject_code ASC, a.assessment_name ASC';

    const [rows] = await pool.query(marksQuery, marksParams);

    res.status(200).json({
      status: 'success',
      student: student[0],
      count: rows.length,
      data: rows
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve student marks.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/marks/assessment/:assessment_id
 * @desc    Get all marks for a specific assessment
 */
const getMarksByAssessment = async (req, res) => {
  try {
    const assessmentId = req.validatedIds?.assessment_id || parseInt(req.params.assessment_id, 10);

    // Verify assessment exists
    const [assessment] = await pool.query(
      `SELECT a.assessment_id, a.assessment_name, a.assessment_type, a.max_marks, s.subject_name, sem.term_name
       FROM assessments a
       JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN semesters sem ON ss.semester_id = sem.semester_id
       WHERE a.assessment_id = ?`,
      [assessmentId]
    );

    if (assessment.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Assessment with ID ${assessmentId} not found.`
      });
    }

    // Teacher authorization check
    if (req.user && req.user.role === 'Teacher') {
      const access = await checkTeacherAssessmentAccess(req.user.teacher_id, assessmentId);
      if (!access.allowed) {
        return res.status(access.status).json({
          status: 'error',
          message: access.message
        });
      }
    }

    const [rows] = await pool.query(
      `SELECT 
        m.mark_id,
        m.assessment_id,
        m.enrollment_id,
        m.marks_obtained,
        m.grade,
        m.remarks,
        m.created_at,
        m.updated_at,
        stu.student_id,
        stu.roll_number,
        stu.first_name,
        stu.last_name,
        ROUND((m.marks_obtained / ?) * 100, 2) AS percentage
       FROM marks m
       JOIN student_semesters enr ON m.enrollment_id = enr.enrollment_id
       JOIN students stu ON enr.student_id = stu.student_id
       WHERE m.assessment_id = ?
       ORDER BY stu.roll_number ASC`,
      [assessment[0].max_marks, assessmentId]
    );

    res.status(200).json({
      status: 'success',
      assessment: assessment[0],
      count: rows.length,
      data: rows
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve assessment marks.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   PUT /api/marks/:id
 * @desc    Update marks, grade, or remarks (guarded against max_marks violation)
 */
const updateMarks = async (req, res) => {
  try {
    const id = req.validatedIds?.id || parseInt(req.params.id, 10);
    const { marks_obtained, grade, remarks } = req.body;

    // 1. Verify mark exists
    const [existing] = await pool.query(
      'SELECT mark_id, assessment_id, enrollment_id, marks_obtained FROM marks WHERE mark_id = ?',
      [id]
    );

    if (existing.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Marks record with ID ${id} not found.`
      });
    }

    // Teacher authorization check
    if (req.user && req.user.role === 'Teacher') {
      const access = await checkTeacherMarkItemAccess(req.user.teacher_id, id);
      if (!access.allowed) {
        return res.status(access.status).json({
          status: 'error',
          message: access.message
        });
      }
    }

    // 2. Build updates
    const updates = [];
    const params = [];

    if (marks_obtained !== undefined) {
      updates.push('marks_obtained = ?');
      params.push(parseFloat(marks_obtained));
    }

    if (grade !== undefined) {
      updates.push('grade = ?');
      params.push(grade ? grade.trim() : null);
    }

    if (remarks !== undefined) {
      updates.push('remarks = ?');
      params.push(remarks ? remarks.trim() : null);
    }

    params.push(id);

    // 3. Execute update (trg_before_update_marks enforces max_marks ceiling)
    await pool.query(
      `UPDATE marks SET ${updates.join(', ')} WHERE mark_id = ?`,
      params
    );

    // 4. Return updated record
    const [updated] = await pool.query(
      `SELECT 
        m.mark_id,
        m.assessment_id,
        m.enrollment_id,
        m.marks_obtained,
        m.grade,
        m.remarks,
        m.created_at,
        m.updated_at,
        a.assessment_name,
        a.max_marks,
        ROUND((m.marks_obtained / a.max_marks) * 100, 2) AS percentage
       FROM marks m
       JOIN assessments a ON m.assessment_id = a.assessment_id
       WHERE m.mark_id = ?`,
      [id]
    );

    res.status(200).json({
      status: 'success',
      message: 'Marks updated successfully.',
      data: updated[0]
    });
  } catch (error) {
    if (error.sqlState === '45000' || error.code === 'ER_SIGNAL_EXCEPTION') {
      return res.status(400).json({
        status: 'error',
        message: error.sqlMessage || 'Integrity Violation: marks_obtained cannot exceed assessment max_marks.'
      });
    }

    res.status(500).json({
      status: 'error',
      message: 'Failed to update marks.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   DELETE /api/marks/:id
 * @desc    Delete a mark record
 */
const deleteMarks = async (req, res) => {
  try {
    const id = req.validatedIds?.id || parseInt(req.params.id, 10);

    const [existing] = await pool.query(
      'SELECT mark_id FROM marks WHERE mark_id = ?',
      [id]
    );

    if (existing.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Marks record with ID ${id} not found.`
      });
    }

    // Teacher authorization check
    if (req.user && req.user.role === 'Teacher') {
      const access = await checkTeacherMarkItemAccess(req.user.teacher_id, id);
      if (!access.allowed) {
        return res.status(access.status).json({
          status: 'error',
          message: access.message
        });
      }
    }

    await pool.query('DELETE FROM marks WHERE mark_id = ?', [id]);

    res.status(200).json({
      status: 'success',
      message: `Marks record with ID ${id} deleted successfully.`
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to delete marks record.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   POST /api/marks/bulk
 * @desc    Atomically save or update student marks in bulk for one assessment (per-row savepoints)
 * @access  Admin, Teacher (assigned offering only)
 */
const bulkEnterMarks = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const assId = parseInt(req.body.assessment_id, 10);
    const { entries } = req.body;

    await conn.beginTransaction();

    // 1. Verify assessment & offering
    const [assessmentRows] = await conn.query(
      `SELECT a.assessment_id, a.assessment_name, a.max_marks, a.semester_subject_id,
              ss.semester_id, ss.teacher_id
       FROM assessments a
       JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
       WHERE a.assessment_id = ?`,
      [assId]
    );

    if (assessmentRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'error',
        message: `Assessment with ID ${assId} not found.`
      });
    }

    const assessment = assessmentRows[0];

    if (req.user && req.user.role === 'Teacher' && Number(assessment.teacher_id) !== Number(req.user.teacher_id)) {
      await conn.rollback();
      return res.status(403).json({
        status: 'error',
        message: 'Forbidden: This assessment belongs to an offering not assigned to you.'
      });
    }

    const maxMarks = parseFloat(assessment.max_marks);
    const enrollmentIds = Array.from(new Set(entries.map(e => parseInt(e.enrollment_id, 10))));

    const [enrRows] = await conn.query(
      `SELECT enr.enrollment_id, enr.student_id, enr.semester_id, stu.roll_number, stu.first_name, stu.last_name
       FROM student_semesters enr
       JOIN students stu ON enr.student_id = stu.student_id
       WHERE enr.enrollment_id IN (?)`,
      [enrollmentIds]
    );
    const enrMap = new Map(enrRows.map(r => [r.enrollment_id, r]));

    const [existingMarks] = await conn.query(
      'SELECT mark_id, enrollment_id FROM marks WHERE assessment_id = ? AND enrollment_id IN (?)',
      [assId, enrollmentIds]
    );
    const existingMarkMap = new Map(existingMarks.map(m => [m.enrollment_id, m.mark_id]));

    const succeeded = [];
    const failed = [];
    let createdCount = 0;
    let updatedCount = 0;

    for (const item of entries) {
      const enrId = parseInt(item.enrollment_id, 10);
      const score = parseFloat(item.marks_obtained);
      const gradeVal = item.grade !== undefined && item.grade !== null && String(item.grade).trim() ? String(item.grade).trim() : null;
      const remarksVal = item.remarks !== undefined && item.remarks !== null && String(item.remarks).trim() ? String(item.remarks).trim() : null;

      const enr = enrMap.get(enrId);
      if (!enr) {
        failed.push({ enrollment_id: enrId, code: 'NOT_FOUND', reason: `Enrollment #${enrId} not found.` });
        continue;
      }

      const fullName = `${enr.first_name} ${enr.last_name}`;
      if (Number(enr.semester_id) !== Number(assessment.semester_id)) {
        failed.push({
          enrollment_id: enrId,
          roll_number: enr.roll_number,
          name: fullName,
          code: 'SEMESTER_MISMATCH',
          reason: `Student enrollment semester (${enr.semester_id}) does not match offering semester (${assessment.semester_id}).`
        });
        continue;
      }

      if (score < 0 || score > maxMarks) {
        failed.push({
          enrollment_id: enrId,
          roll_number: enr.roll_number,
          name: fullName,
          code: 'EXCEEDS_MAX_MARKS',
          reason: `Marks (${score}) must be between 0 and max_marks (${maxMarks}).`
        });
        continue;
      }

      await conn.query('SAVEPOINT sp_mark_batch');
      try {
        const existingId = existingMarkMap.get(enrId);
        let markId = existingId;
        let action = 'updated';

        if (existingId) {
          await conn.query(
            'UPDATE marks SET marks_obtained = ?, grade = ?, remarks = ? WHERE mark_id = ?',
            [score, gradeVal, remarksVal, existingId]
          );
          updatedCount++;
        } else {
          const [ins] = await conn.query(
            'INSERT INTO marks (assessment_id, enrollment_id, marks_obtained, grade, remarks) VALUES (?, ?, ?, ?, ?)',
            [assId, enrId, score, gradeVal, remarksVal]
          );
          markId = ins.insertId;
          existingMarkMap.set(enrId, markId);
          action = 'created';
          createdCount++;
        }

        await conn.query('RELEASE SAVEPOINT sp_mark_batch');
        succeeded.push({
          mark_id: markId,
          enrollment_id: enrId,
          roll_number: enr.roll_number,
          name: fullName,
          marks_obtained: score,
          action
        });
      } catch (rowErr) {
        await conn.query('ROLLBACK TO SAVEPOINT sp_mark_batch').catch(() => {});
        await conn.query('RELEASE SAVEPOINT sp_mark_batch').catch(() => {});
        failed.push({
          enrollment_id: enrId,
          roll_number: enr.roll_number,
          name: fullName,
          code: 'INTEGRITY_ERROR',
          reason: rowErr.sqlMessage || 'Database trigger or constraint rejected this score.'
        });
      }
    }

    if (succeeded.length > 0) {
      await conn.commit();
    } else {
      await conn.rollback();
    }

    let httpStatus = 200;
    let resStatus = 'success';
    let message = `Saved ${succeeded.length} mark record(s) (${createdCount} created, ${updatedCount} updated).`;

    if (succeeded.length > 0 && failed.length > 0) {
      httpStatus = 207;
      resStatus = 'partial';
      message = `Saved ${succeeded.length} record(s); ${failed.length} entry(s) failed validation.`;
    } else if (succeeded.length === 0) {
      httpStatus = 400;
      resStatus = 'error';
      message = failed[0]?.reason || 'No mark entries could be saved.';
    }

    return res.status(httpStatus).json({
      status: resStatus,
      message,
      data: {
        assessment_id: assId,
        max_marks: maxMarks,
        summary: {
          requested: entries.length,
          created_count: createdCount,
          updated_count: updatedCount,
          failed_count: failed.length
        },
        succeeded,
        failed
      }
    });
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error('bulkEnterMarks error:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to save marks batch.'
    });
  } finally {
    conn.release();
  }
};

module.exports = {
  enterMarks,
  bulkEnterMarks,
  getAllMarks,
  getMarkById,
  getMarksByStudent,
  getMarksByAssessment,
  updateMarks,
  deleteMarks
};
