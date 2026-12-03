/**
 * Teacher Validation Middleware
 * Validates request payload for Teacher REST endpoints.
 */

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_REGEX = /^[+]?[\d\s\-()]{7,20}$/;

/**
 * Validates positive integer route parameter ID.
 */
const validateId = (paramName = 'id') => {
  return (req, res, next) => {
    const rawVal = req.params[paramName];
    const parsedId = parseInt(rawVal, 10);

    if (isNaN(parsedId) || parsedId <= 0 || String(parsedId) !== String(rawVal).trim()) {
      return res.status(400).json({
        status: 'error',
        message: `Invalid identifier '${rawVal}' for parameter '${paramName}'. Must be a positive integer.`
      });
    }

    if (!req.validatedIds) {
      req.validatedIds = {};
    }
    req.validatedIds[paramName] = parsedId;
    next();
  };
};

/**
 * Validates payload for creating a new teacher.
 */
const validateCreateTeacher = (req, res, next) => {
  const {
    teacher_code,
    first_name,
    last_name,
    phone,
    department,
    designation,
    user_id,
    email
  } = req.body;

  const errors = [];

  // 1. Teacher Code
  if (!teacher_code || typeof teacher_code !== 'string' || !teacher_code.trim()) {
    errors.push('teacher_code is required and cannot be empty.');
  } else if (teacher_code.trim().length > 30) {
    errors.push('teacher_code cannot exceed 30 characters.');
  }

  // 2. First Name & Last Name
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

  // 3. Department
  if (!department || typeof department !== 'string' || !department.trim()) {
    errors.push('department is required and cannot be empty.');
  } else if (department.trim().length > 50) {
    errors.push('department cannot exceed 50 characters.');
  }

  // 4. Designation
  if (designation !== undefined && designation !== null) {
    if (typeof designation !== 'string') {
      errors.push('designation must be a string.');
    } else if (designation.trim().length > 50) {
      errors.push('designation cannot exceed 50 characters.');
    }
  }

  // 5. Phone validation
  if (phone !== undefined && phone !== null && phone.trim() !== '') {
    if (typeof phone !== 'string' || phone.trim().length > 20) {
      errors.push('phone cannot exceed 20 characters.');
    } else if (!PHONE_REGEX.test(phone.trim())) {
      errors.push('phone format is invalid. Must contain 7 to 20 digits, spaces, or hyphens.');
    }
  }

  // 6. Account Linkage: Either user_id or email
  if (!user_id && (!email || !email.trim())) {
    errors.push('Either a linked user_id or a valid email address is required.');
  } else {
    if (user_id !== undefined && user_id !== null) {
      const parsedUserId = parseInt(user_id, 10);
      if (isNaN(parsedUserId) || parsedUserId <= 0) {
        errors.push('user_id must be a positive integer.');
      }
    }

    if (email !== undefined && email !== null && email.trim() !== '') {
      if (typeof email !== 'string' || !EMAIL_REGEX.test(email.trim())) {
        errors.push('email format is invalid. Please provide a valid email address.');
      } else if (email.trim().length > 100) {
        errors.push('email cannot exceed 100 characters.');
      }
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
 * Validates payload for updating an existing teacher.
 */
const validateUpdateTeacher = (req, res, next) => {
  const {
    teacher_code,
    first_name,
    last_name,
    phone,
    department,
    designation,
    is_active
  } = req.body;

  const errors = [];

  const providedKeys = Object.keys(req.body).filter(k =>
    ['teacher_code', 'first_name', 'last_name', 'phone', 'department', 'designation', 'is_active'].includes(k)
  );

  if (providedKeys.length === 0) {
    return res.status(400).json({
      status: 'error',
      message: 'Please provide at least one valid field to update.'
    });
  }

  if (teacher_code !== undefined) {
    if (!teacher_code || typeof teacher_code !== 'string' || !teacher_code.trim()) {
      errors.push('teacher_code cannot be empty.');
    } else if (teacher_code.trim().length > 30) {
      errors.push('teacher_code cannot exceed 30 characters.');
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

  if (department !== undefined) {
    if (!department || typeof department !== 'string' || !department.trim()) {
      errors.push('department cannot be empty.');
    } else if (department.trim().length > 50) {
      errors.push('department cannot exceed 50 characters.');
    }
  }

  if (designation !== undefined && designation !== null) {
    if (typeof designation !== 'string') {
      errors.push('designation must be a string.');
    } else if (designation.trim().length > 50) {
      errors.push('designation cannot exceed 50 characters.');
    }
  }

  if (phone !== undefined && phone !== null && phone.trim() !== '') {
    if (typeof phone !== 'string' || phone.trim().length > 20) {
      errors.push('phone cannot exceed 20 characters.');
    } else if (!PHONE_REGEX.test(phone.trim())) {
      errors.push('phone format is invalid. Must contain 7 to 20 digits, spaces, or hyphens.');
    }
  }

  if (is_active !== undefined) {
    if (typeof is_active !== 'boolean' && is_active !== 0 && is_active !== 1) {
      errors.push('is_active must be a boolean or 0/1 integer.');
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

module.exports = {
  validateId,
  validateCreateTeacher,
  validateUpdateTeacher
};
