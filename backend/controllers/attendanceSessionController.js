/**
 * Attendance Session Controller
 * Manages class attendance sessions conducted for semester subject offerings.
 * Enforces uniqueness, validates offerings, and prevents deletion when records depend on it.
 */
const { pool } = require('../config/db');
const { checkTeacherOfferingAccess, checkTeacherSessionAccess } = require('../utils/rbacUtils');

/**
 * @route   POST /api/attendance/sessions
 * @desc    Create a new attendance session for a subject offering
 */
const createSession = async (req, res) => {
  try {
    const {
      semester_subject_id,
      session_date,
      session_time,
      topic_covered,
      session_type
    } = req.body;

    const semSubId = parseInt(semester_subject_id, 10);
    const dateVal = session_date.trim();
    const timeVal = session_time ? session_time.trim() : null;
    const topicVal = topic_covered ? topic_covered.trim() : null;
    const typeVal = session_type || 'Lecture';

    // 1. Verify semester-subject offering exists
    const [subOffering] = await pool.query(
      `SELECT ss.semester_subject_id, ss.semester_id, s.subject_code, s.subject_name, sem.term_name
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

    // 2. Prevent duplicate session on same date & time for this offering
    const [existing] = await pool.query(
      `SELECT session_id FROM attendance_sessions 
       WHERE semester_subject_id = ? AND session_date = ? 
         AND ((session_time = ? AND ? IS NOT NULL) OR (session_time IS NULL AND ? IS NULL))`,
      [semSubId, dateVal, timeVal, timeVal, timeVal]
    );

    if (existing.length > 0) {
      return res.status(409).json({
        status: 'error',
        message: `An attendance session already exists for subject '${subOffering[0].subject_name}' on date '${dateVal}'${timeVal ? ` at '${timeVal}'` : ''}.`
      });
    }

    // 3. Insert attendance session
    const [result] = await pool.query(
      `INSERT INTO attendance_sessions (
        semester_subject_id,
        session_date,
        session_time,
        topic_covered,
        session_type
      ) VALUES (?, ?, ?, ?, ?)`,
      [semSubId, dateVal, timeVal, topicVal, typeVal]
    );

    const newId = result.insertId;

    // 4. Retrieve newly created session with detailed metadata
    const [rows] = await pool.query(
      `SELECT 
        ats.session_id,
        ats.semester_subject_id,
        ats.session_date,
        ats.session_time,
        ats.topic_covered,
        ats.session_type,
        ats.created_at,
        ats.updated_at,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        sem.semester_id,
        sem.term_name,
        sem.semester_number,
        ay.year_name
       FROM attendance_sessions ats
       JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN semesters sem ON ss.semester_id = sem.semester_id
       JOIN academic_years ay ON sem.academic_year_id = ay.year_id
       WHERE ats.session_id = ?`,
      [newId]
    );

    res.status(201).json({
      status: 'success',
      message: 'Attendance session created successfully.',
      data: rows[0]
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'An attendance session already exists for this subject offering on this date and time.'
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
      message: 'Failed to create attendance session.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/attendance/sessions
 * @desc    Get all attendance sessions (supports query filters)
 */
const getAllSessions = async (req, res) => {
  try {
    const { semester_subject_id, semester_id, session_date, session_type } = req.query;

    let query = `
      SELECT 
        ats.session_id,
        ats.semester_subject_id,
        ats.session_date,
        ats.session_time,
        ats.topic_covered,
        ats.session_type,
        ats.created_at,
        ats.updated_at,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        sem.semester_id,
        sem.term_name,
        sem.semester_number,
        ay.year_name,
        COUNT(ar.attendance_id) AS total_records_marked
      FROM attendance_sessions ats
      JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
      JOIN subjects s ON ss.subject_id = s.subject_id
      JOIN semesters sem ON ss.semester_id = sem.semester_id
      JOIN academic_years ay ON sem.academic_year_id = ay.year_id
      LEFT JOIN attendance_records ar ON ats.session_id = ar.session_id
      WHERE 1=1
    `;
    const params = [];

    if (semester_subject_id) {
      query += ' AND ats.semester_subject_id = ?';
      params.push(parseInt(semester_subject_id, 10));
    }

    if (semester_id) {
      query += ' AND sem.semester_id = ?';
      params.push(parseInt(semester_id, 10));
    }

    if (session_date) {
      query += ' AND ats.session_date = ?';
      params.push(session_date);
    }

    if (session_type) {
      query += ' AND ats.session_type = ?';
      params.push(session_type);
    }

    // Role-based record isolation
    if (req.user && req.user.role === 'Teacher') {
      query += ' AND ss.teacher_id = ?';
      params.push(req.user.teacher_id);
    } else if (req.user && req.user.role === 'Student') {
      query += ' AND ss.semester_id IN (SELECT DISTINCT semester_id FROM student_semesters WHERE student_id = ?)';
      params.push(req.user.student_id);
    }

    query += `
      GROUP BY 
        ats.session_id,
        ats.semester_subject_id,
        ats.session_date,
        ats.session_time,
        ats.topic_covered,
        ats.session_type,
        ats.created_at,
        ats.updated_at,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        sem.semester_id,
        sem.term_name,
        sem.semester_number,
        ay.year_name
      ORDER BY ats.session_date DESC, ats.session_time DESC, ats.session_id DESC
    `;

    const [rows] = await pool.query(query, params);

    res.status(200).json({
      status: 'success',
      count: rows.length,
      data: rows
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve attendance sessions.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/attendance/sessions/:id
 * @desc    Get attendance session by ID
 */
const getSessionById = async (req, res) => {
  try {
    const id = req.validatedIds?.id || parseInt(req.params.id, 10);

    const [rows] = await pool.query(
      `SELECT 
        ats.session_id,
        ats.semester_subject_id,
        ats.session_date,
        ats.session_time,
        ats.topic_covered,
        ats.session_type,
        ats.created_at,
        ats.updated_at,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        sem.semester_id,
        sem.term_name,
        sem.semester_number,
        ay.year_name,
        COUNT(ar.attendance_id) AS total_records_marked
       FROM attendance_sessions ats
       JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN semesters sem ON ss.semester_id = sem.semester_id
       JOIN academic_years ay ON sem.academic_year_id = ay.year_id
       LEFT JOIN attendance_records ar ON ats.session_id = ar.session_id
       WHERE ats.session_id = ?
       GROUP BY 
        ats.session_id,
        ats.semester_subject_id,
        ats.session_date,
        ats.session_time,
        ats.topic_covered,
        ats.session_type,
        ats.created_at,
        ats.updated_at,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        sem.semester_id,
        sem.term_name,
        sem.semester_number,
        ay.year_name`,
      [id]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Attendance session with ID ${id} not found.`
      });
    }

    // Teacher authorization check
    if (req.user && req.user.role === 'Teacher') {
      const access = await checkTeacherSessionAccess(req.user.teacher_id, id);
      if (!access.allowed) {
        return res.status(access.status).json({
          status: 'error',
          message: access.message
        });
      }
    }

    // Student authorization check: student must be enrolled in the semester of this session's offering
    if (req.user && req.user.role === 'Student') {
      const [enrolled] = await pool.query(
        `SELECT 1 FROM student_semesters ss
         JOIN semester_subjects sub ON ss.semester_id = sub.semester_id
         JOIN attendance_sessions s ON sub.semester_subject_id = s.semester_subject_id
         WHERE s.session_id = ? AND ss.student_id = ?
         LIMIT 1`,
        [id, req.user.student_id]
      );
      if (enrolled.length === 0) {
        return res.status(403).json({
          status: 'error',
          message: 'Forbidden: You are not enrolled in the semester offering for this attendance session.'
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
      message: 'Failed to retrieve attendance session.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/attendance/sessions/semester-subject/:semester_subject_id
 * @desc    Get all attendance sessions for a specific semester-subject offering
 */
const getSessionsBySemesterSubject = async (req, res) => {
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
        ats.session_id,
        ats.semester_subject_id,
        ats.session_date,
        ats.session_time,
        ats.topic_covered,
        ats.session_type,
        ats.created_at,
        ats.updated_at,
        s.subject_code,
        s.subject_name,
        sem.term_name,
        COUNT(ar.attendance_id) AS total_records_marked
       FROM attendance_sessions ats
       JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN semesters sem ON ss.semester_id = sem.semester_id
       LEFT JOIN attendance_records ar ON ats.session_id = ar.session_id
       WHERE ats.semester_subject_id = ?
       GROUP BY 
        ats.session_id,
        ats.semester_subject_id,
        ats.session_date,
        ats.session_time,
        ats.topic_covered,
        ats.session_type,
        ats.created_at,
        ats.updated_at,
        s.subject_code,
        s.subject_name,
        sem.term_name
       ORDER BY ats.session_date ASC, ats.session_time ASC`,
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
      message: 'Failed to retrieve sessions for subject offering.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   PUT /api/attendance/sessions/:id
 * @desc    Update attendance session details
 */
const updateSession = async (req, res) => {
  try {
    const id = req.validatedIds?.id || parseInt(req.params.id, 10);
    const {
      semester_subject_id,
      session_date,
      session_time,
      topic_covered,
      session_type
    } = req.body;

    // 1. Verify session exists
    const [existing] = await pool.query(
      'SELECT * FROM attendance_sessions WHERE session_id = ?',
      [id]
    );

    if (existing.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Attendance session with ID ${id} not found.`
      });
    }

    // Teacher authorization check
    if (req.user && req.user.role === 'Teacher') {
      const access = await checkTeacherSessionAccess(req.user.teacher_id, id);
      if (!access.allowed) {
        return res.status(access.status).json({
          status: 'error',
          message: access.message
        });
      }
    }

    const current = existing[0];
    const targetSemSubId = semester_subject_id !== undefined ? parseInt(semester_subject_id, 10) : current.semester_subject_id;
    const targetDate = session_date !== undefined ? session_date.trim() : current.session_date;
    const targetTime = session_time !== undefined ? (session_time ? session_time.trim() : null) : current.session_time;

    // 2. Check offering exists if changed
    if (semester_subject_id !== undefined && targetSemSubId !== current.semester_subject_id) {
      if (req.user && req.user.role === 'Teacher') {
        const offAccess = await checkTeacherOfferingAccess(req.user.teacher_id, targetSemSubId);
        if (!offAccess.allowed) {
          return res.status(offAccess.status).json({
            status: 'error',
            message: offAccess.message
          });
        }
      }

      const [offering] = await pool.query(
        'SELECT semester_subject_id FROM semester_subjects WHERE semester_subject_id = ?',
        [targetSemSubId]
      );

      if (offering.length === 0) {
        return res.status(404).json({
          status: 'error',
          message: `Semester subject offering with ID ${targetSemSubId} not found.`
        });
      }
    }

    // 3. Check duplicate session on target date/time
    const [duplicate] = await pool.query(
      `SELECT session_id FROM attendance_sessions 
       WHERE semester_subject_id = ? AND session_date = ? 
         AND ((session_time = ? AND ? IS NOT NULL) OR (session_time IS NULL AND ? IS NULL))
         AND session_id != ?`,
      [targetSemSubId, targetDate, targetTime, targetTime, targetTime, id]
    );

    if (duplicate.length > 0) {
      return res.status(409).json({
        status: 'error',
        message: 'Another attendance session already exists for this subject offering on the specified date and time.'
      });
    }

    // 4. Build update fields
    const updates = [];
    const params = [];

    if (semester_subject_id !== undefined) {
      updates.push('semester_subject_id = ?');
      params.push(targetSemSubId);
    }

    if (session_date !== undefined) {
      updates.push('session_date = ?');
      params.push(targetDate);
    }

    if (session_time !== undefined) {
      updates.push('session_time = ?');
      params.push(targetTime);
    }

    if (topic_covered !== undefined) {
      updates.push('topic_covered = ?');
      params.push(topic_covered ? topic_covered.trim() : null);
    }

    if (session_type !== undefined) {
      updates.push('session_type = ?');
      params.push(session_type);
    }

    params.push(id);

    // 5. Execute update (trg_before_update_attendance_sessions prevents reassigning session to different semester with active records)
    await pool.query(
      `UPDATE attendance_sessions SET ${updates.join(', ')} WHERE session_id = ?`,
      params
    );

    // 6. Return updated session
    const [updated] = await pool.query(
      `SELECT 
        ats.session_id,
        ats.semester_subject_id,
        ats.session_date,
        ats.session_time,
        ats.topic_covered,
        ats.session_type,
        ats.created_at,
        ats.updated_at,
        s.subject_code,
        s.subject_name,
        sem.term_name
       FROM attendance_sessions ats
       JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN semesters sem ON ss.semester_id = sem.semester_id
       WHERE ats.session_id = ?`,
      [id]
    );

    res.status(200).json({
      status: 'success',
      message: 'Attendance session updated successfully.',
      data: updated[0]
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'Another session already exists for this offering on this date and time.'
      });
    }

    if (error.sqlState === '45000' || error.code === 'ER_SIGNAL_EXCEPTION') {
      return res.status(400).json({
        status: 'error',
        message: error.sqlMessage || 'Integrity Violation: Cannot reassign session to different semester with active attendance records.'
      });
    }

    res.status(500).json({
      status: 'error',
      message: 'Failed to update attendance session.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   DELETE /api/attendance/sessions/:id
 * @desc    Delete attendance session only if no attendance records depend on it
 */
const deleteSession = async (req, res) => {
  try {
    const id = req.validatedIds?.id || parseInt(req.params.id, 10);

    // 1. Verify session exists
    const [existing] = await pool.query(
      'SELECT session_id, session_date, session_time FROM attendance_sessions WHERE session_id = ?',
      [id]
    );

    if (existing.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Attendance session with ID ${id} not found.`
      });
    }

    // Teacher authorization check
    if (req.user && req.user.role === 'Teacher') {
      const access = await checkTeacherSessionAccess(req.user.teacher_id, id);
      if (!access.allowed) {
        return res.status(access.status).json({
          status: 'error',
          message: access.message
        });
      }
    }

    // 2. Check for dependent attendance records
    const [records] = await pool.query(
      'SELECT COUNT(*) AS records_count FROM attendance_records WHERE session_id = ?',
      [id]
    );

    const recordsCount = records[0].records_count;
    if (recordsCount > 0) {
      return res.status(409).json({
        status: 'error',
        message: `Cannot delete attendance session (ID ${id}) because it has ${recordsCount} associated attendance record(s). Please delete dependent attendance records first.`
      });
    }

    // 3. Delete session
    await pool.query('DELETE FROM attendance_sessions WHERE session_id = ?', [id]);

    res.status(200).json({
      status: 'success',
      message: `Attendance session (ID ${id}) deleted successfully.`
    });
  } catch (error) {
    if (error.code === 'ER_ROW_IS_REFERENCED_2') {
      return res.status(409).json({
        status: 'error',
        message: 'Cannot delete attendance session because dependent records reference it.'
      });
    }

    res.status(500).json({
      status: 'error',
      message: 'Failed to delete attendance session.',
      error: 'An internal server error occurred.'
    });
  }
};

module.exports = {
  createSession,
  getAllSessions,
  getSessionById,
  getSessionsBySemesterSubject,
  updateSession,
  deleteSession
};
