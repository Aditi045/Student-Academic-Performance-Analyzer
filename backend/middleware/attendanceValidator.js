/**
 * Attendance Validation Middleware
 * Validates request payloads and route parameters for attendance sessions, records, and analytics.
 */

const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const TIME_REGEX = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;
const VALID_SESSION_TYPES = ['Lecture', 'Lab', 'Tutorial'];
const VALID_ATTENDANCE_STATUSES = ['Present', 'Absent', 'Late', 'Excused'];

/**
 * Validates integer route parameters.
 */
const validateId = (paramName = 'id') => (req, res, next) => {
  const value = req.params[paramName];
  const numId = parseInt(value, 10);

  if (isNaN(numId) || numId <= 0 || String(numId) !== String(value)) {
    return res.status(400).json({
      status: 'error',
      message: `Invalid '${paramName}' parameter. Must be a positive integer.`
    });
  }

  req.validatedIds = req.validatedIds || {};
  req.validatedIds[paramName] = numId;
  next();
};

/**
 * Validates Attendance Session creation payload.
 */
const validateCreateSession = (req, res, next) => {
  const {
    semester_subject_id,
    session_date,
    session_time,
    topic_covered,
    session_type
  } = req.body;

  const errors = [];

  const semSubId = parseInt(semester_subject_id, 10);
  if (isNaN(semSubId) || semSubId <= 0) {
    errors.push('semester_subject_id is required and must be a positive integer.');
  }

  if (!session_date || typeof session_date !== 'string' || !DATE_REGEX.test(session_date) || isNaN(Date.parse(session_date))) {
    errors.push('session_date is required and must be a valid date in YYYY-MM-DD format.');
  }

  if (session_time !== undefined && session_time !== null && session_time !== '') {
    if (typeof session_time !== 'string' || !TIME_REGEX.test(session_time)) {
      errors.push('session_time must be in HH:MM or HH:MM:SS format (24-hour clock).');
    }
  }

  if (topic_covered !== undefined && topic_covered !== null) {
    if (typeof topic_covered !== 'string' || topic_covered.length > 255) {
      errors.push('topic_covered cannot exceed 255 characters.');
    }
  }

  if (session_type !== undefined && session_type !== null) {
    if (!VALID_SESSION_TYPES.includes(session_type)) {
      errors.push(`session_type must be one of: ${VALID_SESSION_TYPES.join(', ')}.`);
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Attendance Session update payload.
 */
const validateUpdateSession = (req, res, next) => {
  const {
    semester_subject_id,
    session_date,
    session_time,
    topic_covered,
    session_type
  } = req.body;

  const errors = [];
  const allowedKeys = ['semester_subject_id', 'session_date', 'session_time', 'topic_covered', 'session_type'];
  const providedKeys = Object.keys(req.body).filter(k => allowedKeys.includes(k));

  if (providedKeys.length === 0) {
    return res.status(400).json({
      status: 'error',
      message: 'Please provide at least one valid field to update (semester_subject_id, session_date, session_time, topic_covered, session_type).'
    });
  }

  if (semester_subject_id !== undefined) {
    const semSubId = parseInt(semester_subject_id, 10);
    if (isNaN(semSubId) || semSubId <= 0) {
      errors.push('semester_subject_id must be a positive integer.');
    }
  }

  if (session_date !== undefined) {
    if (!session_date || typeof session_date !== 'string' || !DATE_REGEX.test(session_date) || isNaN(Date.parse(session_date))) {
      errors.push('session_date must be a valid date in YYYY-MM-DD format.');
    }
  }

  if (session_time !== undefined && session_time !== null && session_time !== '') {
    if (typeof session_time !== 'string' || !TIME_REGEX.test(session_time)) {
      errors.push('session_time must be in HH:MM or HH:MM:SS format (24-hour clock).');
    }
  }

  if (topic_covered !== undefined && topic_covered !== null) {
    if (typeof topic_covered !== 'string' || topic_covered.length > 255) {
      errors.push('topic_covered cannot exceed 255 characters.');
    }
  }

  if (session_type !== undefined && session_type !== null) {
    if (!VALID_SESSION_TYPES.includes(session_type)) {
      errors.push(`session_type must be one of: ${VALID_SESSION_TYPES.join(', ')}.`);
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Attendance Record creation payload.
 */
const validateMarkAttendance = (req, res, next) => {
  const {
    session_id,
    enrollment_id,
    status,
    remarks
  } = req.body;

  const errors = [];

  const sessId = parseInt(session_id, 10);
  if (isNaN(sessId) || sessId <= 0) {
    errors.push('session_id is required and must be a positive integer.');
  }

  const enrId = parseInt(enrollment_id, 10);
  if (isNaN(enrId) || enrId <= 0) {
    errors.push('enrollment_id is required and must be a positive integer.');
  }

  if (status !== undefined && status !== null) {
    if (!VALID_ATTENDANCE_STATUSES.includes(status)) {
      errors.push(`status must be one of: ${VALID_ATTENDANCE_STATUSES.join(', ')}.`);
    }
  }

  if (remarks !== undefined && remarks !== null) {
    if (typeof remarks !== 'string' || remarks.length > 255) {
      errors.push('remarks cannot exceed 255 characters.');
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Attendance Record update payload.
 */
const validateUpdateAttendance = (req, res, next) => {
  const { status, remarks } = req.body;
  const errors = [];
  const allowedKeys = ['status', 'remarks'];
  const provided = Object.keys(req.body).filter(k => allowedKeys.includes(k));

  if (provided.length === 0) {
    return res.status(400).json({
      status: 'error',
      message: 'Please provide at least one valid field to update (status, remarks).'
    });
  }

  if (status !== undefined) {
    if (!VALID_ATTENDANCE_STATUSES.includes(status)) {
      errors.push(`status must be one of: ${VALID_ATTENDANCE_STATUSES.join(', ')}.`);
    }
  }

  if (remarks !== undefined && remarks !== null) {
    if (typeof remarks !== 'string' || remarks.length > 255) {
      errors.push('remarks cannot exceed 255 characters.');
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: 'Validation failed', errors });
  }

  next();
};

/**
 * Validates Bulk Attendance Record payload.
 */
const validateBulkMarkAttendance = (req, res, next) => {
  const { session_id, entries } = req.body;
  const errors = [];

  const sessId = parseInt(session_id, 10);
  if (isNaN(sessId) || sessId <= 0) {
    errors.push('session_id is required and must be a positive integer.');
  }

  if (!Array.isArray(entries) || entries.length === 0) {
    errors.push('entries must be a non-empty array of attendance statuses.');
  } else if (entries.length > 200) {
    errors.push('Maximum 200 attendance entries can be saved in a single batch.');
  } else {
    entries.forEach((item, idx) => {
      if (!item || typeof item !== 'object') {
        errors.push(`Entry #${idx + 1} must be an object.`);
        return;
      }
      const enrId = parseInt(item.enrollment_id, 10);
      if (isNaN(enrId) || enrId <= 0) {
        errors.push(`Entry #${idx + 1}: valid enrollment_id is required.`);
      }
      if (!item.status || !VALID_ATTENDANCE_STATUSES.includes(item.status)) {
        errors.push(`Entry #${idx + 1}: status must be one of ${VALID_ATTENDANCE_STATUSES.join(', ')}.`);
      }
      if (item.remarks !== undefined && item.remarks !== null && (typeof item.remarks !== 'string' || item.remarks.length > 255)) {
        errors.push(`Entry #${idx + 1}: remarks cannot exceed 255 characters.`);
      }
    });
  }

  if (errors.length > 0) {
    return res.status(400).json({ status: 'error', message: errors[0], errors });
  }

  next();
};

module.exports = {
  validateId,
  validateCreateSession,
  validateUpdateSession,
  validateMarkAttendance,
  validateBulkMarkAttendance,
  validateUpdateAttendance
};
