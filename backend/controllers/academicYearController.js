/**
 * Academic Year Controller
 * Handles CRUD operations for Academic Years using MySQL connection pool.
 */
const { pool } = require('../config/db');

/**
 * @route   POST /api/academic-years
 * @desc    Create a new academic calendar year
 */
const createAcademicYear = async (req, res) => {
  try {
    const { year_name, start_date, end_date } = req.body;
    const trimmedName = year_name.trim();

    // Check unique year_name
    const [existing] = await pool.query(
      'SELECT year_id FROM academic_years WHERE year_name = ?',
      [trimmedName]
    );

    if (existing.length > 0) {
      return res.status(409).json({
        status: 'error',
        message: `Academic year '${trimmedName}' already exists.`
      });
    }

    const [insertResult] = await pool.query(
      'INSERT INTO academic_years (year_name, start_date, end_date) VALUES (?, ?, ?)',
      [trimmedName, start_date, end_date]
    );

    const [rows] = await pool.query(
      'SELECT * FROM academic_years WHERE year_id = ?',
      [insertResult.insertId]
    );

    return res.status(201).json({
      status: 'success',
      message: 'Academic year created successfully',
      data: rows[0]
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'An academic year with this name already exists.'
      });
    }
    return res.status(500).json({
      status: 'error',
      message: 'Failed to create academic year.'
    });
  }
};

/**
 * @route   GET /api/academic-years
 * @desc    Retrieve all academic years
 */
const getAllAcademicYears = async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT * FROM academic_years ORDER BY start_date DESC');
    return res.status(200).json({
      status: 'success',
      data: rows
    });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve academic years.'
    });
  }
};

/**
 * @route   GET /api/academic-years/:id
 * @desc    Retrieve an academic year by year_id
 */
const getAcademicYearById = async (req, res) => {
  try {
    const yearId = req.validatedIds.id;
    const [rows] = await pool.query(
      'SELECT * FROM academic_years WHERE year_id = ?',
      [yearId]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Academic year with ID ${yearId} not found.`
      });
    }

    return res.status(200).json({
      status: 'success',
      data: rows[0]
    });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve academic year.'
    });
  }
};

/**
 * @route   PUT /api/academic-years/:id
 * @desc    Update academic year details
 */
const updateAcademicYear = async (req, res) => {
  try {
    const yearId = req.validatedIds.id;

    const [existing] = await pool.query(
      'SELECT * FROM academic_years WHERE year_id = ?',
      [yearId]
    );

    if (existing.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Academic year with ID ${yearId} not found.`
      });
    }

    const { year_name, start_date, end_date } = req.body;

    // Check unique conflict if year_name is changing
    if (year_name && year_name.trim() !== existing[0].year_name) {
      const [conflicts] = await pool.query(
        'SELECT year_id FROM academic_years WHERE year_name = ? AND year_id != ?',
        [year_name.trim(), yearId]
      );
      if (conflicts.length > 0) {
        return res.status(409).json({
          status: 'error',
          message: `Another academic year with name '${year_name.trim()}' already exists.`
        });
      }
    }

    const fields = [];
    const params = [];

    if (year_name !== undefined) {
      fields.push('year_name = ?');
      params.push(year_name.trim());
    }
    if (start_date !== undefined) {
      fields.push('start_date = ?');
      params.push(start_date);
    }
    if (end_date !== undefined) {
      fields.push('end_date = ?');
      params.push(end_date);
    }

    params.push(yearId);

    await pool.query(
      `UPDATE academic_years SET ${fields.join(', ')} WHERE year_id = ?`,
      params
    );

    const [updated] = await pool.query(
      'SELECT * FROM academic_years WHERE year_id = ?',
      [yearId]
    );

    return res.status(200).json({
      status: 'success',
      message: 'Academic year updated successfully',
      data: updated[0]
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'An academic year with this name already exists.'
      });
    }
    return res.status(500).json({
      status: 'error',
      message: 'Failed to update academic year.'
    });
  }
};

/**
 * @route   DELETE /api/academic-years/:id
 * @desc    Delete academic year only if no related semesters exist
 */
const deleteAcademicYear = async (req, res) => {
  try {
    const yearId = req.validatedIds.id;

    const [existing] = await pool.query(
      'SELECT * FROM academic_years WHERE year_id = ?',
      [yearId]
    );

    if (existing.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Academic year with ID ${yearId} not found.`
      });
    }

    // Check related semesters
    const [semesters] = await pool.query(
      'SELECT COUNT(*) AS count FROM semesters WHERE academic_year_id = ?',
      [yearId]
    );

    if (semesters[0].count > 0) {
      return res.status(409).json({
        status: 'error',
        message: `Cannot delete academic year: ${semesters[0].count} semester(s) are associated with it. Foreign-key integrity prevents deletion.`
      });
    }

    await pool.query('DELETE FROM academic_years WHERE year_id = ?', [yearId]);

    return res.status(200).json({
      status: 'success',
      message: `Academic year '${existing[0].year_name}' (ID: ${yearId}) deleted successfully.`,
      data: { year_id: yearId }
    });
  } catch (error) {
    return res.status(500).json({
      status: 'error',
      message: 'Failed to delete academic year.'
    });
  }
};

module.exports = {
  createAcademicYear,
  getAllAcademicYears,
  getAcademicYearById,
  updateAcademicYear,
  deleteAcademicYear
};
