/**
 * Semester Controller
 * Handles CRUD operations for Semesters under Academic Years.
 */
const { pool } = require('../config/db');

/**
 * Safely format a date to YYYY-MM-DD string without UTC timezone shift.
 */
const formatDateStr = (d) => {
  if (!d) return '';
  if (typeof d === 'string') return d.substring(0, 10);
  if (d instanceof Date) {
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }
  return String(d).substring(0, 10);
};

/**
 * @route   POST /api/semesters
 * @desc    Create a new semester under an academic year
 */
const createSemester = async (req, res) => {
  try {
    const { academic_year_id, semester_number, term_name, start_date, end_date } = req.body;

    // 1. Verify parent academic year exists
    const [yearRows] = await pool.query(
      'SELECT year_id, year_name, DATE_FORMAT(start_date, "%Y-%m-%d") AS start_date, DATE_FORMAT(end_date, "%Y-%m-%d") AS end_date FROM academic_years WHERE year_id = ?',
      [academic_year_id]
    );

    if (yearRows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Academic year with ID ${academic_year_id} does not exist.`
      });
    }

    const ay = yearRows[0];
    const ayStart = formatDateStr(ay.start_date);
    const ayEnd = formatDateStr(ay.end_date);

    // Validate that semester dates fall within academic year boundary
    if (start_date < ayStart || end_date > ayEnd) {
      return res.status(400).json({
        status: 'error',
        message: `Semester dates (${start_date} to ${end_date}) must fall within the academic year '${ay.year_name}' date range (${ayStart} to ${ayEnd}).`
      });
    }

    // 2. Check unique (academic_year_id, semester_number)
    const [existingSem] = await pool.query(
      'SELECT semester_id FROM semesters WHERE academic_year_id = ? AND semester_number = ?',
      [academic_year_id, semester_number]
    );

    if (existingSem.length > 0) {
      return res.status(409).json({
        status: 'error',
        message: `Semester ${semester_number} already exists for academic year '${ay.year_name}'.`
      });
    }

    // 3. Insert semester
    const [insertResult] = await pool.query(
      `INSERT INTO semesters (
        academic_year_id,
        semester_number,
        term_name,
        start_date,
        end_date
      ) VALUES (?, ?, ?, ?, ?)`,
      [academic_year_id, semester_number, term_name.trim(), start_date, end_date]
    );

    const [rows] = await pool.query(
      `SELECT s.*, ay.year_name 
       FROM semesters s 
       JOIN academic_years ay ON s.academic_year_id = ay.year_id 
       WHERE s.semester_id = ?`,
      [insertResult.insertId]
    );

    return res.status(201).json({
      status: 'success',
      message: 'Semester created successfully',
      data: rows[0]
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'This semester number already exists for the specified academic year.'
      });
    }
    return res.status(500).json({
      status: 'error',
      message: 'Failed to create semester.'
    });
  }
};

/**
 * @route   GET /api/semesters
 * @desc    Retrieve all semesters (optional filter by academic_year_id)
 */
const getAllSemesters = async (req, res) => {
  try {
    const { academic_year_id } = req.query;
    const conditions = [];
    const params = [];

    if (academic_year_id) {
      const yearId = parseInt(academic_year_id, 10);
      if (!isNaN(yearId) && yearId > 0) {
        conditions.push('s.academic_year_id = ?');
        params.push(yearId);
      }
    }

    const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

    const [rows] = await pool.query(
      `SELECT s.*, ay.year_name, ay.start_date AS ay_start_date, ay.end_date AS ay_end_date
       FROM semesters s 
       JOIN academic_years ay ON s.academic_year_id = ay.year_id 
       ${whereClause}
       ORDER BY ay.start_date DESC, s.semester_number ASC`,
      params
    );

    return res.status(200).json({
      status: 'success',
      data: rows
    });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve semesters.'
    });
  }
};

/**
 * @route   GET /api/semesters/:id
 * @desc    Retrieve a semester by semester_id
 */
const getSemesterById = async (req, res) => {
  try {
    const semesterId = req.validatedIds.id;

    const [rows] = await pool.query(
      `SELECT s.*, ay.year_name 
       FROM semesters s 
       JOIN academic_years ay ON s.academic_year_id = ay.year_id 
       WHERE s.semester_id = ?`,
      [semesterId]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Semester with ID ${semesterId} not found.`
      });
    }

    return res.status(200).json({
      status: 'success',
      data: rows[0]
    });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve semester.'
    });
  }
};

/**
 * @route   PUT /api/semesters/:id
 * @desc    Update semester details
 */
const updateSemester = async (req, res) => {
  try {
    const semesterId = req.validatedIds.id;

    const [existing] = await pool.query(
      'SELECT * FROM semesters WHERE semester_id = ?',
      [semesterId]
    );

    if (existing.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Semester with ID ${semesterId} not found.`
      });
    }

    const { academic_year_id, semester_number, term_name, start_date, end_date } = req.body;

    const targetYearId = academic_year_id !== undefined ? academic_year_id : existing[0].academic_year_id;
    const targetSemNum = semester_number !== undefined ? semester_number : existing[0].semester_number;

    // Verify parent academic year exists and validate date boundary
    const [ayRows] = await pool.query(
      'SELECT year_id, year_name, DATE_FORMAT(start_date, "%Y-%m-%d") AS start_date, DATE_FORMAT(end_date, "%Y-%m-%d") AS end_date FROM academic_years WHERE year_id = ?',
      [targetYearId]
    );

    if (ayRows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Academic year with ID ${targetYearId} does not exist.`
      });
    }

    const ay = ayRows[0];
    const ayStart = formatDateStr(ay.start_date);
    const ayEnd = formatDateStr(ay.end_date);

    const effStart = start_date !== undefined ? start_date : formatDateStr(existing[0].start_date);
    const effEnd = end_date !== undefined ? end_date : formatDateStr(existing[0].end_date);

    if (effStart < ayStart || effEnd > ayEnd) {
      return res.status(400).json({
        status: 'error',
        message: `Semester dates (${effStart} to ${effEnd}) must fall within the academic year '${ay.year_name}' date range (${ayStart} to ${ayEnd}).`
      });
    }

    // Check unique conflict if year or semester_number is changing
    if (targetYearId !== existing[0].academic_year_id || targetSemNum !== existing[0].semester_number) {
      const [conflicts] = await pool.query(
        'SELECT semester_id FROM semesters WHERE academic_year_id = ? AND semester_number = ? AND semester_id != ?',
        [targetYearId, targetSemNum, semesterId]
      );

      if (conflicts.length > 0) {
        return res.status(409).json({
          status: 'error',
          message: `Semester ${targetSemNum} already exists for academic year ID ${targetYearId}.`
        });
      }
    }

    const fields = [];
    const params = [];

    if (academic_year_id !== undefined) {
      fields.push('academic_year_id = ?');
      params.push(academic_year_id);
    }
    if (semester_number !== undefined) {
      fields.push('semester_number = ?');
      params.push(semester_number);
    }
    if (term_name !== undefined) {
      fields.push('term_name = ?');
      params.push(term_name.trim());
    }
    if (start_date !== undefined) {
      fields.push('start_date = ?');
      params.push(start_date);
    }
    if (end_date !== undefined) {
      fields.push('end_date = ?');
      params.push(end_date);
    }

    params.push(semesterId);

    await pool.query(
      `UPDATE semesters SET ${fields.join(', ')} WHERE semester_id = ?`,
      params
    );

    const [updated] = await pool.query(
      `SELECT s.*, ay.year_name 
       FROM semesters s 
       JOIN academic_years ay ON s.academic_year_id = ay.year_id 
       WHERE s.semester_id = ?`,
      [semesterId]
    );

    return res.status(200).json({
      status: 'success',
      message: 'Semester updated successfully',
      data: updated[0]
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'This semester number already exists for the specified academic year.'
      });
    }
    return res.status(500).json({
      status: 'error',
      message: 'Failed to update semester.'
    });
  }
};

/**
 * @route   DELETE /api/semesters/:id
 * @desc    Delete semester only if no dependent records exist (semester_subjects, student_semesters)
 */
const deleteSemester = async (req, res) => {
  try {
    const semesterId = req.validatedIds.id;

    const [existing] = await pool.query(
      'SELECT * FROM semesters WHERE semester_id = ?',
      [semesterId]
    );

    if (existing.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Semester with ID ${semesterId} not found.`
      });
    }

    // Check dependent semester_subjects
    const [subOfferings] = await pool.query(
      'SELECT COUNT(*) AS count FROM semester_subjects WHERE semester_id = ?',
      [semesterId]
    );

    // Check dependent student_semesters (enrollments)
    const [enrollments] = await pool.query(
      'SELECT COUNT(*) AS count FROM student_semesters WHERE semester_id = ?',
      [semesterId]
    );

    const offeringCount = subOfferings[0].count;
    const enrollmentCount = enrollments[0].count;

    if (offeringCount > 0 || enrollmentCount > 0) {
      return res.status(409).json({
        status: 'error',
        message: `Cannot delete semester: It has ${offeringCount} subject offering(s) and ${enrollmentCount} student enrollment(s) associated with it. Foreign-key integrity prevents deletion.`
      });
    }

    await pool.query('DELETE FROM semesters WHERE semester_id = ?', [semesterId]);

    return res.status(200).json({
      status: 'success',
      message: `Semester ID ${semesterId} ('${existing[0].term_name}') deleted successfully.`,
      data: { semester_id: semesterId }
    });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: 'Failed to delete semester.'
    });
  }
};

module.exports = {
  createSemester,
  getAllSemesters,
  getSemesterById,
  updateSemester,
  deleteSemester
};
