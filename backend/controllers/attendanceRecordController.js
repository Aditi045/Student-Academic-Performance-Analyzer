/**
 * Attendance Record Controller
 * Manages individual student attendance marking, retrieval, status updates, and deletions.
 * Enforces uniqueness, validates enrollments, and guards semester consistency.
 */
const { pool } = require('../config/db');
const {
  checkStudentAccess,
  checkTeacherAttendanceRecordAccess,
  checkTeacherSessionAccess,
  checkTeacherAttendanceItemAccess
} = require('../utils/rbacUtils');

/**
 * @route   POST /api/attendance/records
 * @desc    Mark attendance for a student enrollment in a session
 */
const markAttendance = async (req, res) => {
  try {
    const {
      session_id,
      enrollment_id,
      status,
      remarks
    } = req.body;

    const sessId = parseInt(session_id, 10);
    const enrId = parseInt(enrollment_id, 10);
    const statusVal = status || 'Present';
    const remarksVal = remarks ? remarks.trim() : null;

    // 1. Verify session exists
    const [sessionRows] = await pool.query(
      `SELECT ats.session_id, ats.session_date, ats.session_time, ats.session_type, ats.semester_subject_id,
              s.subject_code, s.subject_name, sem.semester_id, sem.term_name
       FROM attendance_sessions ats
       JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN semesters sem ON ss.semester_id = sem.semester_id
       WHERE ats.session_id = ?`,
      [sessId]
    );

    if (sessionRows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Attendance session with ID ${sessId} not found.`
      });
    }

    // 2. Verify enrollment exists
    const [enrollmentRows] = await pool.query(
      `SELECT enr.enrollment_id, enr.student_id, enr.semester_id,
              stu.roll_number, stu.first_name, stu.last_name, sem.term_name
       FROM student_semesters enr
       JOIN students stu ON enr.student_id = stu.student_id
       JOIN semesters sem ON enr.semester_id = sem.semester_id
       WHERE enr.enrollment_id = ?`,
      [enrId]
    );

    if (enrollmentRows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Student semester enrollment with ID ${enrId} not found.`
      });
    }

    // Teacher authorization check
    if (req.user && req.user.role === 'Teacher') {
      const access = await checkTeacherAttendanceRecordAccess(req.user.teacher_id, sessId, enrId);
      if (!access.allowed) {
        return res.status(access.status).json({
          status: 'error',
          message: access.message
        });
      }
    }

    const session = sessionRows[0];
    const enrollment = enrollmentRows[0];

    // 3. Prevent duplicate attendance record for same session and student enrollment
    const [duplicate] = await pool.query(
      'SELECT attendance_id, status FROM attendance_records WHERE session_id = ? AND enrollment_id = ?',
      [sessId, enrId]
    );

    if (duplicate.length > 0) {
      return res.status(409).json({
        status: 'error',
        message: `Attendance has already been marked as '${duplicate[0].status}' for student '${enrollment.first_name} ${enrollment.last_name}' (${enrollment.roll_number}) in this session. Use PUT /api/attendance/records/:id to update.`
      });
    }

    // 4. Insert attendance record (trigger trg_before_insert_attendance_records validates semester consistency)
    const [result] = await pool.query(
      `INSERT INTO attendance_records (
        session_id,
        enrollment_id,
        status,
        remarks
      ) VALUES (?, ?, ?, ?)`,
      [sessId, enrId, statusVal, remarksVal]
    );

    const newId = result.insertId;

    // 5. Retrieve created record with full details
    const [rows] = await pool.query(
      `SELECT 
        ar.attendance_id,
        ar.session_id,
        ar.enrollment_id,
        ar.status,
        ar.remarks,
        ar.created_at,
        ar.updated_at,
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
        stu.student_id,
        stu.roll_number,
        stu.first_name,
        stu.last_name,
        ss.teacher_id
       FROM attendance_records ar
       JOIN attendance_sessions ats ON ar.session_id = ats.session_id
       JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN student_semesters enr ON ar.enrollment_id = enr.enrollment_id
       JOIN students stu ON enr.student_id = stu.student_id
       JOIN semesters sem ON enr.semester_id = sem.semester_id
       WHERE ar.attendance_id = ?`,
      [newId]
    );

    res.status(201).json({
      status: 'success',
      message: 'Attendance recorded successfully.',
      data: rows[0]
    });
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(409).json({
        status: 'error',
        message: 'Attendance record already exists for this student and session.'
      });
    }

    if (error.sqlState === '45000' || error.code === 'ER_SIGNAL_EXCEPTION') {
      return res.status(400).json({
        status: 'error',
        message: error.sqlMessage || 'Integrity constraint violated: Semester mismatch.'
      });
    }

    res.status(500).json({
      status: 'error',
      message: 'Failed to record attendance.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/attendance/records
 * @desc    Get all attendance records (supports filters)
 */
const getAllRecords = async (req, res) => {
  try {
    const {
      session_id,
      enrollment_id,
      student_id,
      status,
      semester_subject_id
    } = req.query;

    let query = `
      SELECT 
        ar.attendance_id,
        ar.session_id,
        ar.enrollment_id,
        ar.status,
        ar.remarks,
        ar.created_at,
        ar.updated_at,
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
        stu.student_id,
        stu.roll_number,
        stu.first_name,
        stu.last_name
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

    if (session_id) {
      query += ' AND ar.session_id = ?';
      params.push(parseInt(session_id, 10));
    }

    if (enrollment_id) {
      query += ' AND ar.enrollment_id = ?';
      params.push(parseInt(enrollment_id, 10));
    }

    if (student_id && (!req.user || req.user.role !== 'Student')) {
      query += ' AND stu.student_id = ?';
      params.push(parseInt(student_id, 10));
    }

    if (status) {
      query += ' AND ar.status = ?';
      params.push(status);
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

    query += ' ORDER BY ats.session_date DESC, ats.session_time DESC, stu.roll_number ASC';

    const [rows] = await pool.query(query, params);

    res.status(200).json({
      status: 'success',
      count: rows.length,
      data: rows
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve attendance records.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/attendance/records/:id
 * @desc    Get attendance record by ID
 */
const getRecordById = async (req, res) => {
  try {
    const id = req.validatedIds?.id || parseInt(req.params.id, 10);

    const [rows] = await pool.query(
      `SELECT 
        ar.attendance_id,
        ar.session_id,
        ar.enrollment_id,
        ar.status,
        ar.remarks,
        ar.created_at,
        ar.updated_at,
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
        stu.student_id,
        stu.roll_number,
        stu.first_name,
        stu.last_name,
        ss.teacher_id
       FROM attendance_records ar
       JOIN attendance_sessions ats ON ar.session_id = ats.session_id
       JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN student_semesters enr ON ar.enrollment_id = enr.enrollment_id
       JOIN students stu ON enr.student_id = stu.student_id
       JOIN semesters sem ON enr.semester_id = sem.semester_id
       WHERE ar.attendance_id = ?`,
      [id]
    );

    if (rows.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Attendance record with ID ${id} not found.`
      });
    }

    const recordItem = rows[0];

    // Student isolation: must belong to the requesting student
    if (req.user && req.user.role === 'Student' && recordItem.student_id !== req.user.student_id) {
      return res.status(403).json({
        status: 'error',
        message: 'Forbidden: You can only view your own attendance records.'
      });
    }

    // Teacher isolation: must belong to an offering taught by the teacher
    if (req.user && req.user.role === 'Teacher' && recordItem.teacher_id !== req.user.teacher_id) {
      return res.status(403).json({
        status: 'error',
        message: 'Forbidden: This attendance record belongs to an offering not assigned to you.'
      });
    }

    res.status(200).json({
      status: 'success',
      data: rows[0]
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve attendance record.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/attendance/records/student/:student_id
 * @desc    Get attendance records for a specific student across all sessions
 */
const getRecordsByStudent = async (req, res) => {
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

    let attQuery = `SELECT 
        ar.attendance_id,
        ar.session_id,
        ar.enrollment_id,
        ar.status,
        ar.remarks,
        ar.created_at,
        ar.updated_at,
        ats.session_date,
        ats.session_time,
        ats.session_type,
        ats.topic_covered,
        s.subject_id,
        s.subject_code,
        s.subject_name,
        sem.semester_id,
        sem.term_name,
        sem.semester_number
       FROM attendance_records ar
       JOIN attendance_sessions ats ON ar.session_id = ats.session_id
       JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN student_semesters enr ON ar.enrollment_id = enr.enrollment_id
       JOIN semesters sem ON enr.semester_id = sem.semester_id
       WHERE enr.student_id = ?`;

    const attParams = [studentId];

    if (req.user && req.user.role === 'Teacher') {
      attQuery += ' AND ss.teacher_id = ?';
      attParams.push(req.user.teacher_id);
    }

    attQuery += ' ORDER BY ats.session_date DESC, ats.session_time DESC';

    const [rows] = await pool.query(attQuery, attParams);

    res.status(200).json({
      status: 'success',
      student: student[0],
      count: rows.length,
      data: rows
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve student attendance records.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   GET /api/attendance/records/session/:session_id
 * @desc    Get attendance records for a specific session
 */
const getRecordsBySession = async (req, res) => {
  try {
    const sessionId = req.validatedIds?.session_id || parseInt(req.params.session_id, 10);

    // Verify session exists
    const [session] = await pool.query(
      `SELECT ats.session_id, ats.session_date, ats.session_time, ats.session_type, ats.topic_covered,
              s.subject_code, s.subject_name, sem.term_name
       FROM attendance_sessions ats
       JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
       JOIN subjects s ON ss.subject_id = s.subject_id
       JOIN semesters sem ON ss.semester_id = sem.semester_id
       WHERE ats.session_id = ?`,
      [sessionId]
    );

    if (session.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Attendance session with ID ${sessionId} not found.`
      });
    }

    // Teacher isolation: must belong to an offering assigned to this teacher
    if (req.user && req.user.role === 'Teacher') {
      const access = await checkTeacherSessionAccess(req.user.teacher_id, sessionId);
      if (!access.allowed) {
        return res.status(access.status).json({
          status: 'error',
          message: access.message
        });
      }
    }

    const [rows] = await pool.query(
      `SELECT 
        ar.attendance_id,
        ar.session_id,
        ar.enrollment_id,
        ar.status,
        ar.remarks,
        ar.created_at,
        ar.updated_at,
        stu.student_id,
        stu.roll_number,
        stu.first_name,
        stu.last_name,
        stu.email
       FROM attendance_records ar
       JOIN student_semesters enr ON ar.enrollment_id = enr.enrollment_id
       JOIN students stu ON enr.student_id = stu.student_id
       WHERE ar.session_id = ?
       ORDER BY stu.roll_number ASC`,
      [sessionId]
    );

    res.status(200).json({
      status: 'success',
      session: session[0],
      count: rows.length,
      data: rows
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to retrieve session attendance records.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   PUT /api/attendance/records/:id
 * @desc    Update attendance status or remarks
 */
const updateAttendance = async (req, res) => {
  try {
    const id = req.validatedIds?.id || parseInt(req.params.id, 10);
    const { status, remarks } = req.body;

    // 1. Verify record exists
    const [existing] = await pool.query(
      'SELECT attendance_id, session_id, enrollment_id, status FROM attendance_records WHERE attendance_id = ?',
      [id]
    );

    if (existing.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Attendance record with ID ${id} not found.`
      });
    }

    // Teacher isolation: verify record belongs to an offering taught by this teacher
    if (req.user && req.user.role === 'Teacher') {
      const access = await checkTeacherAttendanceItemAccess(req.user.teacher_id, id);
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

    if (status !== undefined) {
      updates.push('status = ?');
      params.push(status);
    }

    if (remarks !== undefined) {
      updates.push('remarks = ?');
      params.push(remarks ? remarks.trim() : null);
    }

    params.push(id);

    // 3. Execute update
    await pool.query(
      `UPDATE attendance_records SET ${updates.join(', ')} WHERE attendance_id = ?`,
      params
    );

    // 4. Return updated record
    const [updated] = await pool.query(
      `SELECT 
        ar.attendance_id,
        ar.session_id,
        ar.enrollment_id,
        ar.status,
        ar.remarks,
        ar.created_at,
        ar.updated_at,
        ats.session_date,
        ats.session_time,
        stu.roll_number,
        stu.first_name,
        stu.last_name,
        ss.teacher_id
       FROM attendance_records ar
       JOIN attendance_sessions ats ON ar.session_id = ats.session_id
       JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
       JOIN student_semesters enr ON ar.enrollment_id = enr.enrollment_id
       JOIN students stu ON enr.student_id = stu.student_id
       WHERE ar.attendance_id = ?`,
      [id]
    );

    res.status(200).json({
      status: 'success',
      message: 'Attendance record updated successfully.',
      data: updated[0]
    });
  } catch (error) {
    if (error.sqlState === '45000' || error.code === 'ER_SIGNAL_EXCEPTION') {
      return res.status(400).json({
        status: 'error',
        message: error.sqlMessage || 'Integrity constraint violated.'
      });
    }

    res.status(500).json({
      status: 'error',
      message: 'Failed to update attendance record.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   DELETE /api/attendance/records/:id
 * @desc    Delete attendance record
 */
const deleteAttendance = async (req, res) => {
  try {
    const id = req.validatedIds?.id || parseInt(req.params.id, 10);

    const [existing] = await pool.query(
      'SELECT attendance_id FROM attendance_records WHERE attendance_id = ?',
      [id]
    );

    if (existing.length === 0) {
      return res.status(404).json({
        status: 'error',
        message: `Attendance record with ID ${id} not found.`
      });
    }

    // Teacher isolation: verify record belongs to an offering taught by this teacher
    if (req.user && req.user.role === 'Teacher') {
      const access = await checkTeacherAttendanceItemAccess(req.user.teacher_id, id);
      if (!access.allowed) {
        return res.status(access.status).json({
          status: 'error',
          message: access.message
        });
      }
    }

    await pool.query('DELETE FROM attendance_records WHERE attendance_id = ?', [id]);

    res.status(200).json({
      status: 'success',
      message: `Attendance record with ID ${id} deleted successfully.`
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Failed to delete attendance record.',
      error: 'An internal server error occurred.'
    });
  }
};

/**
 * @route   POST /api/attendance/records/bulk
 * @desc    Atomically save or update student attendance roll-call for one session (per-row savepoints)
 * @access  Admin, Teacher (assigned offering only)
 */
const bulkMarkAttendance = async (req, res) => {
  const conn = await pool.getConnection();
  try {
    const sessId = parseInt(req.body.session_id, 10);
    const { entries } = req.body;

    await conn.beginTransaction();

    // 1. Verify session & offering
    const [sessionRows] = await conn.query(
      `SELECT ats.session_id, ats.semester_subject_id, ss.semester_id, ss.teacher_id
       FROM attendance_sessions ats
       JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
       WHERE ats.session_id = ?`,
      [sessId]
    );

    if (sessionRows.length === 0) {
      await conn.rollback();
      return res.status(404).json({
        status: 'error',
        message: `Attendance session with ID ${sessId} not found.`
      });
    }

    const session = sessionRows[0];

    if (req.user && req.user.role === 'Teacher' && Number(session.teacher_id) !== Number(req.user.teacher_id)) {
      await conn.rollback();
      return res.status(403).json({
        status: 'error',
        message: 'Forbidden: This session belongs to an offering not assigned to you.'
      });
    }

    const enrollmentIds = Array.from(new Set(entries.map(e => parseInt(e.enrollment_id, 10))));
    const [enrRows] = await conn.query(
      `SELECT enr.enrollment_id, enr.student_id, enr.semester_id, stu.roll_number, stu.first_name, stu.last_name
       FROM student_semesters enr
       JOIN students stu ON enr.student_id = stu.student_id
       WHERE enr.enrollment_id IN (?)`,
      [enrollmentIds]
    );
    const enrMap = new Map(enrRows.map(r => [r.enrollment_id, r]));

    const [existingRecs] = await conn.query(
      'SELECT attendance_id, enrollment_id FROM attendance_records WHERE session_id = ? AND enrollment_id IN (?)',
      [sessId, enrollmentIds]
    );
    const existingMap = new Map(existingRecs.map(r => [r.enrollment_id, r.attendance_id]));

    const succeeded = [];
    const failed = [];
    let createdCount = 0;
    let updatedCount = 0;

    for (const item of entries) {
      const enrId = parseInt(item.enrollment_id, 10);
      const statusVal = item.status;
      const remarksVal = item.remarks !== undefined && item.remarks !== null && String(item.remarks).trim() ? String(item.remarks).trim() : null;

      const enr = enrMap.get(enrId);
      if (!enr) {
        failed.push({ enrollment_id: enrId, code: 'NOT_FOUND', reason: `Enrollment #${enrId} not found.` });
        continue;
      }

      const fullName = `${enr.first_name} ${enr.last_name}`;
      if (Number(enr.semester_id) !== Number(session.semester_id)) {
        failed.push({
          enrollment_id: enrId,
          roll_number: enr.roll_number,
          name: fullName,
          code: 'SEMESTER_MISMATCH',
          reason: `Student enrollment semester (${enr.semester_id}) does not match session semester (${session.semester_id}).`
        });
        continue;
      }

      await conn.query('SAVEPOINT sp_att_batch');
      try {
        const existingId = existingMap.get(enrId);
        let attendanceId = existingId;
        let action = 'updated';

        if (existingId) {
          await conn.query(
            'UPDATE attendance_records SET status = ?, remarks = ? WHERE attendance_id = ?',
            [statusVal, remarksVal, existingId]
          );
          updatedCount++;
        } else {
          const [ins] = await conn.query(
            'INSERT INTO attendance_records (session_id, enrollment_id, status, remarks) VALUES (?, ?, ?, ?)',
            [sessId, enrId, statusVal, remarksVal]
          );
          attendanceId = ins.insertId;
          existingMap.set(enrId, attendanceId);
          action = 'created';
          createdCount++;
        }

        await conn.query('RELEASE SAVEPOINT sp_att_batch');
        succeeded.push({
          attendance_id: attendanceId,
          enrollment_id: enrId,
          roll_number: enr.roll_number,
          name: fullName,
          status: statusVal,
          action
        });
      } catch (rowErr) {
        await conn.query('ROLLBACK TO SAVEPOINT sp_att_batch').catch(() => {});
        await conn.query('RELEASE SAVEPOINT sp_att_batch').catch(() => {});
        failed.push({
          enrollment_id: enrId,
          roll_number: enr.roll_number,
          name: fullName,
          code: 'INTEGRITY_ERROR',
          reason: rowErr.sqlMessage || 'Database trigger or constraint rejected this attendance record.'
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
    let message = `Saved ${succeeded.length} attendance record(s) (${createdCount} created, ${updatedCount} updated).`;

    if (succeeded.length > 0 && failed.length > 0) {
      httpStatus = 207;
      resStatus = 'partial';
      message = `Saved ${succeeded.length} record(s); ${failed.length} failed.`;
    } else if (succeeded.length === 0) {
      httpStatus = 400;
      resStatus = 'error';
      message = failed[0]?.reason || 'No attendance entries could be saved.';
    }

    return res.status(httpStatus).json({
      status: resStatus,
      message,
      data: {
        session_id: sessId,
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
    console.error('bulkMarkAttendance error:', error);
    return res.status(500).json({
      status: 'error',
      message: 'Failed to save attendance roll call.'
    });
  } finally {
    conn.release();
  }
};

module.exports = {
  markAttendance,
  bulkMarkAttendance,
  getAllRecords,
  getRecordById,
  getRecordsByStudent,
  getRecordsBySession,
  updateAttendance,
  deleteAttendance
};
