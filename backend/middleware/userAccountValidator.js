/**
 * User Accounts & Role Assignment Validation Middleware
 * Phase 7.2 - Task 7
 *
 * Reuses the repository's password policy (minimum 12 characters, matching authValidator.js)
 * and validates email format, roles, linkage IDs, and status payloads.
 */

const VALID_ROLES = ['Admin', 'Teacher', 'Student'];
const PASSWORD_MIN_LENGTH = 12;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const validateUserIdParam = (req, res, next) => {
  const id = parseInt(req.params.id, 10);
  if (isNaN(id) || id <= 0 || String(id) !== String(req.params.id).trim()) {
    return res.status(400).json({
      status: 'error',
      message: 'Valid numeric user ID parameter is required.'
    });
  }
  req.validatedUserId = id;
  next();
};

const parseOptionalPositiveInt = (val, fieldName, errors) => {
  if (val === undefined || val === null || val === '') return null;
  const parsed = Number(val);
  if (!Number.isInteger(parsed) || parsed <= 0) {
    errors.push(`${fieldName} must be a positive integer when provided.`);
    return undefined;
  }
  return parsed;
};

const validateCreateUser = (req, res, next) => {
  const { email, password, role, student_id, teacher_id, is_active } = req.body;
  const errors = [];

  if (!email || typeof email !== 'string' || !email.trim()) {
    errors.push('Email address is required.');
  } else if (!EMAIL_REGEX.test(email.trim())) {
    errors.push('Email address must be a valid format.');
  } else if (email.trim().length > 100) {
    errors.push('Email address must not exceed 100 characters.');
  }

  if (!password || typeof password !== 'string') {
    errors.push('Password is required.');
  } else if (password.length < PASSWORD_MIN_LENGTH) {
    errors.push(`Password must be at least ${PASSWORD_MIN_LENGTH} characters long.`);
  } else if (password.length > 128) {
    errors.push('Password must not exceed 128 characters.');
  }

  if (!role || !VALID_ROLES.includes(role)) {
    errors.push(`Role must be one of: ${VALID_ROLES.join(', ')}.`);
  }

  parseOptionalPositiveInt(student_id, 'student_id', errors);
  parseOptionalPositiveInt(teacher_id, 'teacher_id', errors);

  if (is_active !== undefined && typeof is_active !== 'boolean' && is_active !== 0 && is_active !== 1) {
    errors.push('is_active must be a boolean.');
  }

  if (errors.length > 0) {
    return res.status(400).json({
      status: 'error',
      message: errors[0],
      errors
    });
  }

  next();
};

const validateUpdateUser = (req, res, next) => {
  const { email, role, student_id, teacher_id } = req.body;
  const errors = [];

  if (email === undefined && role === undefined && student_id === undefined && teacher_id === undefined) {
    errors.push('Provide at least one updatable field (email, role, or profile linkage).');
  }

  if (email !== undefined) {
    if (typeof email !== 'string' || !email.trim()) {
      errors.push('Email address cannot be empty.');
    } else if (!EMAIL_REGEX.test(email.trim())) {
      errors.push('Email address must be a valid format.');
    } else if (email.trim().length > 100) {
      errors.push('Email address must not exceed 100 characters.');
    }
  }

  if (role !== undefined && !VALID_ROLES.includes(role)) {
    errors.push(`Role must be one of: ${VALID_ROLES.join(', ')}.`);
  }

  if (student_id !== undefined && student_id !== null && student_id !== '') {
    parseOptionalPositiveInt(student_id, 'student_id', errors);
  }
  if (teacher_id !== undefined && teacher_id !== null && teacher_id !== '') {
    parseOptionalPositiveInt(teacher_id, 'teacher_id', errors);
  }

  if (errors.length > 0) {
    return res.status(400).json({
      status: 'error',
      message: errors[0],
      errors
    });
  }

  next();
};

const validateUpdateUserStatus = (req, res, next) => {
  const { is_active } = req.body;
  if (typeof is_active !== 'boolean' && is_active !== 0 && is_active !== 1) {
    return res.status(400).json({
      status: 'error',
      message: 'is_active must be explicitly provided as a boolean.'
    });
  }
  next();
};

const validateResetUserPassword = (req, res, next) => {
  const { new_password } = req.body;
  const errors = [];

  if (!new_password || typeof new_password !== 'string') {
    errors.push('new_password is required.');
  } else if (new_password.length < PASSWORD_MIN_LENGTH) {
    errors.push(`New password must be at least ${PASSWORD_MIN_LENGTH} characters long.`);
  } else if (new_password.length > 128) {
    errors.push('New password must not exceed 128 characters.');
  }

  if (errors.length > 0) {
    return res.status(400).json({
      status: 'error',
      message: errors[0],
      errors
    });
  }

  next();
};

module.exports = {
  VALID_ROLES,
  PASSWORD_MIN_LENGTH,
  validateUserIdParam,
  validateCreateUser,
  validateUpdateUser,
  validateUpdateUserStatus,
  validateResetUserPassword
};
