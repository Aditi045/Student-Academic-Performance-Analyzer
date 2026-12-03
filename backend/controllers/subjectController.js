/**
 * Subject Controller
 * Handles CRUD operations for Curriculum Subjects/Courses.
 */
const { pool } = require('../config/db');

/**
 * @route   POST /api/subjects
 * @desc    Create a new course / subject
 */
const createSubject = async (req, res) => {
  try {
    const { subject_code, subject_name, credits, department } = req.body;
    const trimmedCode = subject_code.trim().toUpperCase();

    // Check unique subject_code
    const [existing] = await pool.query(
      'SELECT subject_id FROM subjects WHERE subject_code = ?',
      [trimmedCode]
    );

    if (existing.length > 0) {
      return res.status(409).json({
        status: 'error',
        message: `Subject with code '${trimmedCode}' already exists.`
      });
    }

    const numCredits = parseFloat(credits !== undefined ? credits : 3.0);

    const [insertResult] = await pool.query(
      `INSERT INTO subjects (subject_code, subject_name, credits, department)
       VALUES (?, ?, ?, ?)`,
      [trimmedCode, subject_name.trim(), numCredits, department.trim()]
    );

    const [rows] = await pool.query(
      'SELECT s.*, 0 AS offering_count FROM subjects s WHERE s.subject_id = ?',
      [insertResult.insertId]
    );

    return res.status(201).json({
      status: 'success',
      message: 'Subject created successfully',
      data: rows[0]
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'A subject with this code already exists.'
      });
    }
    return res.status(500).json({
      status: 'error',
      message: 'Failed to create subject.'
    });
  }
};

/**
 * @route   GET /api/subjects
 * @desc    Retrieve all subjects (optional department filter or search)
 */
const getAllSubjects = async (req, res) => {
  try {
    const { department, search } = req.query;
    const conditions = [];
    const params = [];

    if (department && department.trim()) {
      conditions.push('s.department = ?');
      params.push(department.trim());
    }

    if (search && search.trim()) {
      const searchTerm = `%${search.trim()}%`;
      conditions.push('(s.subject_code LIKE ? OR s.subject_name LIKE ? OR s.department LIKE ?)');
      params.push(searchTerm, searchTerm, searchTerm);
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [rows] = await pool.query(
      `SELECT s.*, COUNT(ss.semester_subject_id) AS offering_count
       FROM subjects s
       LEFT JOIN semester_subjects ss ON s.subject_id = ss.subject_id
       ${whereClause}
       GROUP BY s.subject_id
       ORDER BY s.subject_code ASC`,
      params
    );

    return res.status(200).json({
      status: 'success',
      data: rows
    });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve subjects.'
    });
  }
};

/**
 * @route   GET /api/subjects/:id
 * @desc    Retrieve a subject by subject_id
 */
const getSubjectById = async (req, res) => {
  try {
    const subjectId = req.validatedIds.id;

    const [rows] = await pool.query(
      `SELECT s.*, COUNT(ss.semester_subject_id) AS offering_count
       FROM subjects s
       LEFT JOIN semester_subjects ss ON s.subject_id = ss.subject_id
       WHERE s.subject_id = ?
       GROUP BY s.subject_id`,
      [subjectId]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Subject with ID ${subjectId} not found.`
      });
    }

    return res.status(200).json({
      status: 'success',
      data: rows[0]
    });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve subject.'
    });
  }
};

/**
 * @route   PUT /api/subjects/:id
 * @desc    Update subject details
 */
const updateSubject = async (req, res) => {
  try {
    const subjectId = req.validatedIds.id;

    const [existing] = await pool.query(
      'SELECT * FROM subjects WHERE subject_id = ?',
      [subjectId]
    );

    if (existing.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Subject with ID ${subjectId} not found.`
      });
    }

    const { subject_code, subject_name, credits, department } = req.body;

    if (subject_code && subject_code.trim().toUpperCase() !== existing[0].subject_code) {
      const trimmedCode = subject_code.trim().toUpperCase();
      const [conflicts] = await pool.query(
        'SELECT subject_id FROM subjects WHERE subject_code = ? AND subject_id != ?',
        [trimmedCode, subjectId]
      );
      if (conflicts.length > 0) {
        return res.status(409).json({
          status: 'error',
          message: `Another subject with code '${trimmedCode}' already exists.`
        });
      }
    }

    const fields = [];
    const params = [];

    if (subject_code !== undefined) {
      fields.push('subject_code = ?');
      params.push(subject_code.trim().toUpperCase());
    }
    if (subject_name !== undefined) {
      fields.push('subject_name = ?');
      params.push(subject_name.trim());
    }
    if (credits !== undefined) {
      fields.push('credits = ?');
      params.push(parseFloat(credits));
    }
    if (department !== undefined) {
      fields.push('department = ?');
      params.push(department.trim());
    }

    params.push(subjectId);

    await pool.query(
      `UPDATE subjects SET ${fields.join(', ')} WHERE subject_id = ?`,
      params
    );

    const [updated] = await pool.query(
      `SELECT s.*, COUNT(ss.semester_subject_id) AS offering_count
       FROM subjects s
       LEFT JOIN semester_subjects ss ON s.subject_id = ss.subject_id
       WHERE s.subject_id = ?
       GROUP BY s.subject_id`,
      [subjectId]
    );

    return res.status(200).json({
      status: 'success',
      message: 'Subject updated successfully',
      data: updated[0]
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'A subject with this code already exists.'
      });
    }
    return res.status(500).json({
      status: 'error',
      message: 'Failed to update subject.'
    });
  }
};

/**
 * @route   DELETE /api/subjects/:id
 * @desc    Delete a subject only if no semester-subject mappings exist
 */
const deleteSubject = async (req, res) => {
  try {
    const subjectId = req.validatedIds.id;

    const [existing] = await pool.query(
      'SELECT * FROM subjects WHERE subject_id = ?',
      [subjectId]
    );

    if (existing.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Subject with ID ${subjectId} not found.`
      });
    }

    // Check mappings in semester_subjects
    const [mappings] = await pool.query(
      'SELECT COUNT(*) AS count FROM semester_subjects WHERE subject_id = ?',
      [subjectId]
    );

    if (mappings[0].count > 0) {
      return res.status(409).json({
        status: 'error',
        message: `Cannot delete subject: It is offered in ${mappings[0].count} semester offering(s). Foreign-key integrity prevents deletion.`
      });
    }

    await pool.query('DELETE FROM subjects WHERE subject_id = ?', [subjectId]);

    return res.status(200).json({
      status: 'success',
      message: `Subject '${existing[0].subject_name}' (${existing[0].subject_code}) deleted successfully.`,
      data: { subject_id: subjectId }
    });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: 'Failed to delete subject.'
    });
  }
};

module.exports = {
  createSubject,
  getAllSubjects,
  getSubjectById,
  updateSubject,
  deleteSubject
};
