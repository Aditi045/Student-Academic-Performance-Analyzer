/**
 * Report Request Validators
 * Validates query filters, pagination, date ranges, report types, and threshold configuration.
 * Prevents malformed inputs and SQL injection attempts before database queries execute.
 */

const VALID_REPORT_TYPES = ['overview', 'academic-performance', 'attendance', 'enrollment'];
const VALID_ATTENDANCE_STATUSES = ['Present', 'Late', 'Absent', 'Excused', 'Unmarked'];
const VALID_ENROLLMENT_STATUSES = ['Enrolled', 'Completed', 'Dropped'];
const VALID_STUDENT_STATUSES = ['Active', 'Inactive', 'Graduated', 'Suspended'];
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;

function parsePositiveIntStrict(raw, fieldName, errors) {
  if (raw === undefined || raw === null || raw === '' || raw === 'all') {
    return null;
  }
  const str = String(raw).trim();
  if (!/^\d+$/.test(str)) {
    errors.push(`${fieldName} must be a positive integer or 'all'.`);
    return null;
  }
  const num = parseInt(str, 10);
  if (!Number.isSafeInteger(num) || num <= 0) {
    errors.push(`${fieldName} must be a positive integer.`);
    return null;
  }
  return num;
}

function parseDateStrict(raw, fieldName, errors) {
  if (raw === undefined || raw === null || raw === '') {
    return null;
  }
  const str = String(raw).trim();
  if (!DATE_REGEX.test(str)) {
    errors.push(`${fieldName} must be in YYYY-MM-DD format.`);
    return null;
  }
  const parsed = new Date(`${str}T00:00:00Z`);
  if (isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== str) {
    errors.push(`${fieldName} is not a valid calendar date.`);
    return null;
  }
  return str;
}

/**
 * Middleware validating query parameters for all /api/reports endpoints.
 */
function validateReportFilters(req, res, next) {
  const errors = [];
  const q = req.query || {};

  const academic_year_id = parsePositiveIntStrict(q.academic_year_id, 'academic_year_id', errors);
  const semester_id = parsePositiveIntStrict(q.semester_id, 'semester_id', errors);
  const subject_id = parsePositiveIntStrict(q.subject_id, 'subject_id', errors);
  const semester_subject_id = parsePositiveIntStrict(q.semester_subject_id, 'semester_subject_id', errors);
  const assessment_id = parsePositiveIntStrict(q.assessment_id, 'assessment_id', errors);
  const student_id = parsePositiveIntStrict(q.student_id, 'student_id', errors);

  let attendance_status = null;
  if (q.attendance_status !== undefined && q.attendance_status !== '' && q.attendance_status !== 'all') {
    const val = String(q.attendance_status).trim();
    if (!VALID_ATTENDANCE_STATUSES.includes(val)) {
      errors.push(`attendance_status must be one of: ${VALID_ATTENDANCE_STATUSES.join(', ')}.`);
    } else {
      attendance_status = val;
    }
  }

  let enrollment_status = null;
  if (q.enrollment_status !== undefined && q.enrollment_status !== '' && q.enrollment_status !== 'all') {
    const val = String(q.enrollment_status).trim();
    if (!VALID_ENROLLMENT_STATUSES.includes(val)) {
      errors.push(`enrollment_status must be one of: ${VALID_ENROLLMENT_STATUSES.join(', ')}.`);
    } else {
      enrollment_status = val;
    }
  }

  let student_status = null;
  if (q.student_status !== undefined && q.student_status !== '' && q.student_status !== 'all') {
    const val = String(q.student_status).trim();
    if (!VALID_STUDENT_STATUSES.includes(val)) {
      errors.push(`student_status must be one of: ${VALID_STUDENT_STATUSES.join(', ')}.`);
    } else {
      student_status = val;
    }
  }

  let evaluation_status = null;
  if (q.evaluation_status !== undefined && q.evaluation_status !== '' && q.evaluation_status !== 'all') {
    const val = String(q.evaluation_status).trim().toLowerCase();
    if (!['graded', 'pending'].includes(val)) {
      errors.push("evaluation_status must be 'graded', 'pending', or 'all'.");
    } else {
      evaluation_status = val;
    }
  }

  const date_from = parseDateStrict(q.date_from, 'date_from', errors);
  const date_to = parseDateStrict(q.date_to, 'date_to', errors);
  if (date_from && date_to && date_from > date_to) {
    errors.push('date_from cannot be later than date_to.');
  }

  let threshold = null;
  if (q.threshold !== undefined && q.threshold !== null && q.threshold !== '') {
    const str = String(q.threshold).trim();
    if (!/^\d+(\.\d{1,2})?$/.test(str)) {
      errors.push('threshold must be a valid number between 0 and 100.');
    } else {
      const num = parseFloat(str);
      if (isNaN(num) || num < 0 || num > 100) {
        errors.push('threshold must be between 0 and 100.');
      } else {
        threshold = parseFloat(num.toFixed(2));
      }
    }
  }

  let search = null;
  if (q.search !== undefined && q.search !== null && String(q.search).trim() !== '') {
    const s = String(q.search).trim();
    if (s.length > 100) {
      errors.push('search query cannot exceed 100 characters.');
    } else {
      search = s;
    }
  }

  let page = 1;
  if (q.page !== undefined && q.page !== '') {
    const pStr = String(q.page).trim();
    if (!/^\d+$/.test(pStr) || parseInt(pStr, 10) < 1) {
      errors.push('page must be an integer >= 1.');
    } else {
      page = parseInt(pStr, 10);
    }
  }

  let limit = 25;
  if (q.limit !== undefined && q.limit !== '') {
    const lStr = String(q.limit).trim();
    if (!/^\d+$/.test(lStr) || parseInt(lStr, 10) < 1 || parseInt(lStr, 10) > 100) {
      errors.push('limit must be an integer between 1 and 100.');
    } else {
      limit = parseInt(lStr, 10);
    }
  }

  let report_type = 'overview';
  if (q.report_type !== undefined && q.report_type !== '') {
    const rt = String(q.report_type).trim();
    if (!VALID_REPORT_TYPES.includes(rt)) {
      errors.push(`report_type must be one of: ${VALID_REPORT_TYPES.join(', ')}.`);
    } else {
      report_type = rt;
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid report filter parameters.',
      errors
    });
  }

  req.reportFilters = {
    academic_year_id,
    semester_id,
    subject_id,
    semester_subject_id,
    assessment_id,
    student_id,
    attendance_status,
    enrollment_status,
    student_status,
    evaluation_status,
    date_from,
    date_to,
    threshold,
    search,
    page,
    limit,
    report_type
  };

  next();
}

/**
 * Validates Admin threshold update body for PUT /api/reports/settings.
 */
function validateThresholdUpdate(req, res, next) {
  const { attendance_threshold_percentage } = req.body || {};
  if (attendance_threshold_percentage === undefined || attendance_threshold_percentage === null || attendance_threshold_percentage === '') {
    return res.status(400).json({
      status: 'error',
      message: 'attendance_threshold_percentage is required.'
    });
  }

  const num = Number(attendance_threshold_percentage);
  if (isNaN(num) || !isFinite(num) || num < 0 || num > 100) {
    return res.status(400).json({
      status: 'error',
      message: 'attendance_threshold_percentage must be a valid number between 0 and 100.'
    });
  }

  req.validatedThreshold = parseFloat(num.toFixed(2));
  next();
}

module.exports = {
  VALID_REPORT_TYPES,
  VALID_ATTENDANCE_STATUSES,
  VALID_ENROLLMENT_STATUSES,
  VALID_STUDENT_STATUSES,
  validateReportFilters,
  validateThresholdUpdate
};
