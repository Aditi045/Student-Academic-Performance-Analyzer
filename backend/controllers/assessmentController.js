/**
 * Assessment Controller
 * Manages assessment evaluation components for semester subject offerings.
 * Enforces business constraints and guards database integrity.
 */
const { pool } = require('../config/db');
const { checkTeacherOfferingAccess, checkTeacherAssessmentAccess } = require('../utils/rbacUtils');

/**
 * @route   POST /api/assessments
 * @desc    Create a new assessment for a semester-subject offering
 */
const createAssessment = async (req, res) => {
  try {
    const {
      semester_subject_id,
      assessment_name,
      assessment_type,
      max_marks,
      weightage_percentage,
      assessment_date
    } = req.body;

    const semSubId = parseInt(semester_subject_id, 10);
    const trimmedName = assessment_name.trim();
    const type = assessment_type || 'Exam';
    const numMaxMarks = parseFloat(max_marks);
    const numWeightage = weightage_percentage !== undefined ? parseFloat(weightage_percentage) : 100.00;
    const dateVal = assessment_date || null;

    // 1. Verify semester_subject exists
    const [subOffering] = await pool.query(
      `SELECT ss.semester_subject_id, ss.semester_id, s.subject_name, s.subject_code, sem.term_name
       FROM semester_subjects ss
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN semesters sem ON ss.semester_id = sem.semester_id
       WHERE ss.semester_subject_id = ?`,
      [semSubId]
    );

    if (subOffering.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Semester subject offering with ID ${semSubId} not found.`
      });
    }

    // Teacher authorization: verify offering is assigned to teacher
    if (req.user && req.user.role === 'Teacher') {
      const access = await checkTeacherOfferingAccess(req.user.teacher_id, semSubId);
      if (!access.allowed) {
        return res.status(access.status).json({
          status: 'error',
          message: access.message
        });
      }
    }

    // 2. Check for duplicate assessment name in this semester-subject offering
    const [existing] = await pool.query(
      'SELECT assessment_id FROM assessments WHERE semester_subject_id = ? AND assessment_name = ?',
      [semSubId, trimmedName]
    );

    if (existing.length > 0) {
      return res.status(409).json({
        status: 'error',
        message: `Assessment '${trimmedName}' already exists for subject '${subOffering[0].subject_name}' in '${subOffering[0].term_name}'.`
      });
    }

    // 3. Insert assessment
    const [result] = await pool.query(
      `INSERT INTO assessments (
        semester_subject_id,
        assessment_name,
        assessment_type,
        max_marks,
        weightage_percentage,
        assessment_date
      ) VALUES (?, ?, ?, ?, ?, ?)`,
      [semSubId, trimmedName, type, numMaxMarks, numWeightage, dateVal]
    );

    const newId = result.insertId;

    // 4. Return created assessment with detailed metadata
    const [rows] = await pool.query(
      `SELECT 
        a.assessment_id,
        a.semester_subject_id,
        a.assessment_name,
        a.assessment_type,
        a.max_marks,
        a.weightage_percentage,
        a.assessment_date,
        a.created_at,
        a.updated_at,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        sem.semester_id,
        sem.term_name,
        sem.semester_number,
        ay.year_name
       FROM assessments a
       JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN semesters sem ON ss.semester_id = sem.semester_id
       JOIN academic_years ay ON sem.academic_year_id = ay.year_id
       WHERE a.assessment_id = ?`,
      [newId]
    );

    res.status(201).json({
      status: 'success',
      message: 'Assessment created successfully.',
      data: rows[0]
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'An assessment with this name already exists for this subject offering.'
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
      message: 'Failed to create assessment.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/assessments
 * @desc    Get all assessments (supports query filters)
 */
const getAllAssessments = async (req, res) => {
  try {
    const { semester_subject_id, assessment_type, semester_id } = req.query;

    let query = `
      SELECT 
        a.assessment_id,
        a.semester_subject_id,
        a.assessment_name,
        a.assessment_type,
        a.max_marks,
        a.weightage_percentage,
        a.assessment_date,
        a.created_at,
        a.updated_at,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        sem.semester_id,
        sem.term_name,
        sem.semester_number,
        ay.year_name
      FROM assessments a
      JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
      JOIN subjects s ON ss.subject_id = s.subject_id
      JOIN semesters sem ON ss.semester_id = sem.semester_id
      JOIN academic_years ay ON sem.academic_year_id = ay.year_id
      WHERE 1=1
    `;
    const params = [];

    if (semester_subject_id) {
      query += ' AND a.semester_subject_id = ?';
      params.push(parseInt(semester_subject_id, 10));
    }

    if (assessment_type) {
      query += ' AND a.assessment_type = ?';
      params.push(assessment_type);
    }

    if (semester_id) {
      query += ' AND sem.semester_id = ?';
      params.push(parseInt(semester_id, 10));
    }

    // Role-based record isolation
    if (req.user && req.user.role === 'Teacher') {
      query += ' AND ss.teacher_id = ?';
      params.push(req.user.teacher_id);
    } else if (req.user && req.user.role === 'Student') {
      query += ' AND ss.semester_id IN (SELECT DISTINCT semester_id FROM student_semesters WHERE student_id = ?)';
      params.push(req.user.student_id);
    }

    query += ' ORDER BY a.created_at DESC, a.assessment_id DESC';

    const [rows] = await pool.query(query, params);

    res.status(200).json({
      status: 'success',
      count: rows.length,
      data: rows
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve assessments.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/assessments/:id
 * @desc    Get assessment by ID
 */
const getAssessmentById = async (req, res) => {
  try {
    const id = req.validatedIds?.id || parseInt(req.params.id, 10);

    const [rows] = await pool.query(
      `SELECT 
        a.assessment_id,
        a.semester_subject_id,
        a.assessment_name,
        a.assessment_type,
        a.max_marks,
        a.weightage_percentage,
        a.assessment_date,
        a.created_at,
        a.updated_at,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        sem.semester_id,
        sem.term_name,
        sem.semester_number,
        ay.year_name
       FROM assessments a
       JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN semesters sem ON ss.semester_id = sem.semester_id
       JOIN academic_years ay ON sem.academic_year_id = ay.year_id
       WHERE a.assessment_id = ?`,
      [id]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Assessment with ID ${id} not found.`
      });
    }

    // Teacher authorization check
    if (req.user && req.user.role === 'Teacher') {
      const access = await checkTeacherAssessmentAccess(req.user.teacher_id, id);
      if (!access.allowed) {
        return res.status(access.status).json({
          status: 'error',
          message: access.message
        });
      }
    }

    // Student authorization check: student must be enrolled in the semester of this assessment's offering
    if (req.user && req.user.role === 'Student') {
      const [enrolled] = await pool.query(
        `SELECT 1 FROM student_semesters ss
         JOIN semester_subjects sub ON ss.semester_id = sub.semester_id
         JOIN assessments a ON sub.semester_subject_id = a.semester_subject_id
         WHERE a.assessment_id = ? AND ss.student_id = ?
         LIMIT 1`,
        [id, req.user.student_id]
      );
      if (enrolled.length === 0) {
        return res.status(403).json({
          status: 'error',
          message: 'Forbidden: You are not enrolled in the semester offering for this assessment.'
        });
      }
    }

    res.status(200).json({
      status: 'success',
      data: rows[0]
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve assessment.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/assessments/semester-subject/:semester_subject_id
 * @desc    Get all assessments for a specific semester-subject offering
 */
const getAssessmentsBySemesterSubject = async (req, res) => {
  try {
    const semSubId = req.validatedIds?.semester_subject_id || parseInt(req.params.semester_subject_id, 10);

    const [offering] = await pool.query(
      'SELECT semester_subject_id FROM semester_subjects WHERE semester_subject_id = ?',
      [semSubId]
    );

    if (offering.length === 0) {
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

    // Student authorization check: student must be enrolled in the semester of this offering
    if (req.user && req.user.role === 'Student') {
      const [enrolled] = await pool.query(
        `SELECT 1 FROM student_semesters ss
         JOIN semester_subjects sub ON ss.semester_id = sub.semester_id
         WHERE sub.semester_subject_id = ? AND ss.student_id = ?
         LIMIT 1`,
        [semSubId, req.user.student_id]
      );
      if (enrolled.length === 0) {
        return res.status(403).json({
          status: 'error',
          message: 'Forbidden: You are not enrolled in the semester offering for this subject.'
        });
      }
    }

    const [rows] = await pool.query(
      `SELECT 
        a.assessment_id,
        a.semester_subject_id,
        a.assessment_name,
        a.assessment_type,
        a.max_marks,
        a.weightage_percentage,
        a.assessment_date,
        a.created_at,
        a.updated_at,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        sem.semester_id,
        sem.term_name
       FROM assessments a
       JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN semesters sem ON ss.semester_id = sem.semester_id
       WHERE a.semester_subject_id = ?
       ORDER BY a.created_at ASC, a.assessment_id ASC`,
      [semSubId]
    );

    res.status(200).json({
      status: 'success',
      count: rows.length,
      data: rows
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve assessments for semester-subject offering.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   PUT /api/assessments/:id
 * @desc    Update assessment details (guarded against max_marks violation)
 */
const updateAssessment = async (req, res) => {
  try {
    const id = req.validatedIds?.id || parseInt(req.params.id, 10);
    const {
      assessment_name,
      assessment_type,
      max_marks,
      weightage_percentage,
      assessment_date
    } = req.body;

    // 1. Verify assessment exists
    const [existing] = await pool.query(
      'SELECT * FROM assessments WHERE assessment_id = ?',
      [id]
    );

    if (existing.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Assessment with ID ${id} not found.`
      });
    }

    // Teacher authorization check
    if (req.user && req.user.role === 'Teacher') {
      const access = await checkTeacherAssessmentAccess(req.user.teacher_id, id);
      if (!access.allowed) {
        return res.status(access.status).json({
          status: 'error',
          message: access.message
        });
      }
    }

    const current = existing[0];

    // 2. Check duplicate name if name changed
    if (assessment_name && assessment_name.trim().toLowerCase() !== current.assessment_name.toLowerCase()) {
      const [duplicate] = await pool.query(
        'SELECT assessment_id FROM assessments WHERE semester_subject_id = ? AND assessment_name = ? AND assessment_id != ?',
        [current.semester_subject_id, assessment_name.trim(), id]
      );

      if (duplicate.length > 0) {
        return res.status(409).json({
          status: 'error',
          message: `Assessment '${assessment_name.trim()}' already exists for this subject offering.`
        });
      }
    }

    // 3. Build update fields
    const updates = [];
    const params = [];

    if (assessment_name !== undefined) {
      updates.push('assessment_name = ?');
      params.push(assessment_name.trim());
    }

    if (assessment_type !== undefined) {
      updates.push('assessment_type = ?');
      params.push(assessment_type);
    }

    if (max_marks !== undefined) {
      updates.push('max_marks = ?');
      params.push(parseFloat(max_marks));
    }

    if (weightage_percentage !== undefined) {
      updates.push('weightage_percentage = ?');
      params.push(parseFloat(weightage_percentage));
    }

    if (assessment_date !== undefined) {
      updates.push('assessment_date = ?');
      params.push(assessment_date || null);
    }

    params.push(id);

    // 4. Execute update (trg_before_update_assessments will fire if max_marks < any existing marks_obtained)
    await pool.query(
      `UPDATE assessments SET ${updates.join(', ')} WHERE assessment_id = ?`,
      params
    );

    // 5. Return updated record
    const [updated] = await pool.query(
      `SELECT 
        a.assessment_id,
        a.semester_subject_id,
        a.assessment_name,
        a.assessment_type,
        a.max_marks,
        a.weightage_percentage,
        a.assessment_date,
        a.created_at,
        a.updated_at,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        sem.semester_id,
        sem.term_name
       FROM assessments a
       JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN semesters sem ON ss.semester_id = sem.semester_id
       WHERE a.assessment_id = ?`,
      [id]
    );

    res.status(200).json({
      status: 'success',
      message: 'Assessment updated successfully.',
      data: updated[0]
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'An assessment with this name already exists for this subject offering.'
      });
    }

    if (error.sqlState === '45000' || error.code === 'ER_SIGNAL_EXCEPTION') {
      return res.status(400).json({
        status: 'error',
        message: error.sqlMessage || 'Integrity Violation: Cannot reduce assessment max_marks below an existing marks_obtained record.'
      });
    }

    res.status(500).json({
      status: 'error',
      message: 'Failed to update assessment.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   DELETE /api/assessments/:id
 * @desc    Delete assessment only if no marks records depend on it
 */
const deleteAssessment = async (req, res) => {
  try {
    const id = req.validatedIds?.id || parseInt(req.params.id, 10);

    // 1. Verify assessment exists
    const [existing] = await pool.query(
      'SELECT assessment_id, assessment_name FROM assessments WHERE assessment_id = ?',
      [id]
    );

    if (existing.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Assessment with ID ${id} not found.`
      });
    }

    // Teacher authorization check
    if (req.user && req.user.role === 'Teacher') {
      const access = await checkTeacherAssessmentAccess(req.user.teacher_id, id);
      if (!access.allowed) {
        return res.status(access.status).json({
          status: 'error',
          message: access.message
        });
      }
    }

    // 2. Check for dependent marks records
    const [marks] = await pool.query(
      'SELECT COUNT(*) AS marks_count FROM marks WHERE assessment_id = ?',
      [id]
    );

    const marksCount = marks[0].marks_count;
    if (marksCount > 0) {
      return res.status(409).json({
        status: 'error',
        message: `Cannot delete assessment '${existing[0].assessment_name}' (ID ${id}) because it has ${marksCount} associated student mark record(s). Please delete dependent marks first.`
      });
    }

    // 3. Delete assessment
    await pool.query('DELETE FROM assessments WHERE assessment_id = ?', [id]);

    res.status(200).json({
      status: 'success',
      message: `Assessment '${existing[0].assessment_name}' (ID ${id}) deleted successfully.`
    });
  } catch (error) {
    if (error.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({
        status: 'error',
        message: 'Cannot delete assessment because dependent records reference it.'
      });
    }

    res.status(500).json({
      status: 'error',
      message: 'Failed to delete assessment.',
      error: 'An internal server error occurred.'
    });
  }
};

module.exports = {
  createAssessment,
  getAllAssessments,
  getAssessmentById,
  getAssessmentsBySemesterSubject,
  updateAssessment,
  deleteAssessment
};
