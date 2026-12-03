/**
 * Student Validation Middleware
 * Validates request payload for Student REST endpoints.
 */

// Regular expressions for validations
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^[+]?[\d\s\-()]{7,20}$/;
const ROLL_REGEX = /^[A-Za-z0-9_\-/]+$/;
const DATE_REGEX = /^\d{4}-\d{2}-\d{2}$/;
const VALID_GENDERS = ['Male', 'Female', 'Other'];
const VALID_STATUSES = ['Active', 'Inactive', 'Graduated', 'Suspended'];

/**
 * Helper to validate YYYY-MM-DD calendar date strictly.
 */
function isValidCalendarDate(dateStr) {
  if (typeof dateStr !== 'string' || !DATE_REGEX.test(dateStr)) return false;
  const parsed = Date.parse(dateStr);
  if (isNaN(parsed)) return false;
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/**
 * Validates payload for creating a new student.
 */
const validateCreateStudent = (req, res, next) => {
  const {
    roll_number,
    first_name,
    last_name,
    email,
    phone,
    date_of_birth,
    gender,
    admission_date,
    status,
    user_id,
    provision_user,
    password
  } = req.body;

  const errors = [];

  // Required string validations
  if (!roll_number || typeof roll_number !== 'string' || !roll_number.trim()) {
    errors.push('roll_number is required and cannot be empty.');
  } else if (roll_number.trim().length > 30) {
    errors.push('roll_number cannot exceed 30 characters.');
  } else if (!ROLL_REGEX.test(roll_number.trim())) {
    errors.push('roll_number can only contain letters, numbers, hyphens, underscores, and slashes.');
  }

  if (!first_name || typeof first_name !== 'string' || !first_name.trim()) {
    errors.push('first_name is required and cannot be empty.');
  } else if (first_name.trim().length > 50) {
    errors.push('first_name cannot exceed 50 characters.');
  }

  if (!last_name || typeof last_name !== 'string' || !last_name.trim()) {
    errors.push('last_name is required and cannot be empty.');
  } else if (last_name.trim().length > 50) {
    errors.push('last_name cannot exceed 50 characters.');
  }

  // Email format validation
  if (!email || typeof email !== 'string' || !email.trim()) {
    errors.push('email is required and cannot be empty.');
  } else if (!EMAIL_REGEX.test(email.trim())) {
    errors.push('email format is invalid. Please provide a valid email address.');
  } else if (email.trim().length > 100) {
    errors.push('email cannot exceed 100 characters.');
  }

  // Admission Date validation
  if (!admission_date) {
    errors.push('admission_date is required in YYYY-MM-DD format.');
  } else if (!isValidCalendarDate(admission_date)) {
    errors.push('admission_date must be a valid date in YYYY-MM-DD format.');
  }

  // Optional fields validation
  if (phone !== undefined && phone !== null && String(phone).trim() !== '') {
    if (typeof phone !== 'string' || phone.trim().length > 20) {
      errors.push('phone cannot exceed 20 characters.');
    } else if (!PHONE_REGEX.test(phone.trim())) {
      errors.push('phone format is invalid. Must contain 7 to 20 digits, spaces, parentheses, or hyphens.');
    }
  }

  if (date_of_birth !== undefined && date_of_birth !== null && date_of_birth !== '') {
    if (!isValidCalendarDate(date_of_birth)) {
      errors.push('date_of_birth must be a valid date in YYYY-MM-DD format.');
    }
  }

  if (gender !== undefined && gender !== null && gender !== '' && !VALID_GENDERS.includes(gender)) {
    errors.push(`gender must be one of: ${VALID_GENDERS.join(', ')}.`);
  }

  if (status !== undefined && status !== null && status !== '' && !VALID_STATUSES.includes(status)) {
    errors.push(`status must be one of: ${VALID_STATUSES.join(', ')}.`);
  }

  // Account linkage validations (if provided)
  if (user_id !== undefined && user_id !== null && user_id !== '') {
    const numUid = parseInt(user_id, 10);
    if (isNaN(numUid) || numUid <= 0 || String(numUid) !== String(user_id).trim()) {
      errors.push('user_id must be a positive integer.');
    }
  }

  if (provision_user !== undefined && typeof provision_user !== 'boolean') {
    errors.push('provision_user must be a boolean.');
  }

  if (password !== undefined && password !== null && password !== '') {
    if (typeof password !== 'string' || password.trim().length < 12) {
      errors.push('password must be at least 12 characters.');
    }
  }

  if (errors.length > 0) {
    return res.status(400).json({
      status: 'error',
      message: 'Validation failed',
      errors
    });
  }

  next();
};

/**
 * Validates payload for updating an existing student.
 */
const validateUpdateStudent = (req, res, next) => {
  const {
    roll_number,
    first_name,
    last_name,
    email,
    phone,
    date_of_birth,
    gender,
    admission_date,
    status,
    user_is_active
  } = req.body;

  const errors = [];
  const allowedKeys = [
    'roll_number',
    'first_name',
    'last_name',
    'email',
    'phone',
    'date_of_birth',
    'gender',
    'admission_date',
    'status',
    'user_is_active'
  ];

  const providedKeys = Object.keys(req.body).filter(k => allowedKeys.includes(k));
  if (providedKeys.length === 0) {
    return res.status(400).json({
      status: 'error',
      message: 'Please provide at least one valid field to update.'
    });
  }

  if (roll_number !== undefined) {
    if (!roll_number || typeof roll_number !== 'string' || !roll_number.trim()) {
      errors.push('roll_number cannot be empty.');
    } else if (roll_number.trim().length > 30) {
      errors.push('roll_number cannot exceed 30 characters.');
    } else if (!ROLL_REGEX.test(roll_number.trim())) {
      errors.push('roll_number can only contain letters, numbers, hyphens, underscores, and slashes.');
    }
  }

  if (first_name !== undefined) {
    if (!first_name || typeof first_name !== 'string' || !first_name.trim()) {
      errors.push('first_name cannot be empty.');
    } else if (first_name.trim().length > 50) {
      errors.push('first_name cannot exceed 50 characters.');
    }
  }

  if (last_name !== undefined) {
    if (!last_name || typeof last_name !== 'string' || !last_name.trim()) {
      errors.push('last_name cannot be empty.');
    } else if (last_name.trim().length > 50) {
      errors.push('last_name cannot exceed 50 characters.');
    }
  }

  if (email !== undefined) {
    if (!email || typeof email !== 'string' || !email.trim()) {
      errors.push('email cannot be empty.');
    } else if (!EMAIL_REGEX.test(email.trim())) {
      errors.push('email format is invalid.');
    } else if (email.trim().length > 100) {
      errors.push('email cannot exceed 100 characters.');
    }
  }

  if (phone !== undefined && phone !== null && String(phone).trim() !== '') {
    if (typeof phone !== 'string' || phone.trim().length > 20) {
      errors.push('phone cannot exceed 20 characters.');
    } else if (!PHONE_REGEX.test(phone.trim())) {
      errors.push('phone format is invalid. Must contain 7 to 20 digits, spaces, parentheses, or hyphens.');
    }
  }

  if (date_of_birth !== undefined && date_of_birth !== null && date_of_birth !== '') {
    if (!isValidCalendarDate(date_of_birth)) {
      errors.push('date_of_birth must be a valid date in YYYY-MM-DD format.');
    }
  }

  if (gender !== undefined && gender !== null && gender !== '' && !VALID_GENDERS.includes(gender)) {
    errors.push(`gender must be one of: ${VALID_GENDERS.join(', ')}.`);
  }

  if (admission_date !== undefined) {
    if (!isValidCalendarDate(admission_date)) {
      errors.push('admission_date must be a valid date in YYYY-MM-DD format.');
    }
  }

  if (status !== undefined && !VALID_STATUSES.includes(status)) {
    errors.push(`status must be one of: ${VALID_STATUSES.join(', ')}.`);
  }

  if (user_is_active !== undefined && typeof user_is_active !== 'boolean' && user_is_active !== 0 && user_is_active !== 1 && user_is_active !== '0' && user_is_active !== '1') {
    errors.push('user_is_active must be a boolean or 0/1.');
  }

  if (errors.length > 0) {
    return res.status(400).json({
      status: 'error',
      message: 'Validation failed',
      errors
    });
  }

  next();
};

/**
 * Validates ID route parameter.
 */
const validateStudentId = (req, res, next) => {
  const { id } = req.params;
  const numId = parseInt(id, 10);

  if (isNaN(numId) || numId <= 0 || String(numId) !== String(id)) {
    return res.status(400).json({
      status: 'error',
      message: 'Invalid student ID parameter. Must be a positive integer.'
    });
  }

  req.validatedStudentId = numId;
  next();
};

module.exports = {
  validateCreateStudent,
  validateUpdateStudent,
  validateStudentId
};
