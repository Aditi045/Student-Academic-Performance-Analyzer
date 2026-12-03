/**
 * Authentication Input Validation Middleware
 * Phase 6: Authentication & Security Foundation
 */

/**
 * Validates request payload for login endpoint
 */
const validateLogin = (req, res, next) => {
  const { email, password } = req.body;
  const errors = [];

  if (!email || typeof email !== 'string' || !email.trim()) {
    errors.push('email is required and cannot be empty.');
  }

  if (!password || typeof password !== 'string') {
    errors.push('password is required.');
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      message: 'Validation failed.',
      errors
    });
  }

  next();
};

/**
 * Validates request payload for change-password endpoint
 */
const validateChangePassword = (req, res, next) => {
  const { current_password, new_password } = req.body;
  const errors = [];

  if (!current_password || typeof current_password !== 'string') {
    errors.push('current_password is required.');
  }

  if (!new_password || typeof new_password !== 'string') {
    errors.push('new_password is required.');
  } else if (new_password.length < 12) {
    errors.push('new_password must be at least 12 characters long.');
  } else if (current_password && new_password === current_password) {
    errors.push('new_password cannot be identical to the current password.');
  }

  if (errors.length > 0) {
    return res.status(400).json({
      success: false,
      message: 'Validation failed.',
      errors
    });
  }

  next();
};

module.exports = {
  validateLogin,
  validateChangePassword
};
