/**
 * Authentication and Security Utilities
 * Phase 6: Authentication & Role-Based Access Control (RBAC)
 *
 * Capabilities:
 * - Password hashing and verification via bcryptjs (12 salt rounds)
 * - Cryptographically signed JWT token generation & verification
 * - JWT Secret validation
 * - Generic authentication error messaging to prevent account enumeration
 */

const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const dotenv = require('dotenv');

dotenv.config();

const BCRYPT_SALT_ROUNDS = 12;
const MIN_JWT_SECRET_LENGTH = 32;
const DEFAULT_JWT_EXPIRES_IN = '24h';
const GENERIC_AUTH_ERROR_MESSAGE = 'Invalid email or password.';

/**
 * Validates that JWT_SECRET is configured and sufficiently strong.
 * Throws an error if JWT_SECRET is missing or too short.
 */
function validateJwtSecret() {
  const secret = process.env.JWT_SECRET;
  if (!secret || typeof secret !== 'string') {
    throw new Error('JWT_SECRET is not configured in the environment.');
  }
  if (secret.length < MIN_JWT_SECRET_LENGTH) {
    throw new Error(`JWT_SECRET must be at least ${MIN_JWT_SECRET_LENGTH} characters long.`);
  }
  return secret;
}

/**
 * Hashes a plaintext password using bcryptjs with 12 salt rounds.
 * @param {string} password - Plaintext password
 * @returns {Promise<string>} - Hashed password
 */
async function hashPassword(password) {
  if (!password || typeof password !== 'string') {
    throw new Error('Password must be a non-empty string.');
  }
  return bcrypt.hash(password, BCRYPT_SALT_ROUNDS);
}

/**
 * Compares a plaintext password against a stored bcrypt hash.
 * @param {string} password - Plaintext password
 * @param {string} hashedPassword - Stored bcrypt hash
 * @returns {Promise<boolean>} - True if matching, false otherwise
 */
async function comparePassword(password, hashedPassword) {
  if (!password || !hashedPassword) {
    return false;
  }
  try {
    return await bcrypt.compare(password, hashedPassword);
  } catch (error) {
    return false;
  }
}

/**
 * Generates a signed JWT access token.
 * Payload includes strictly: user_id, role, token_version.
 * Passwords, password hashes, or unnecessary personal data are never included.
 *
 * @param {Object} payload
 * @param {number} payload.user_id - Unique user ID
 * @param {string} payload.role - 'Admin' | 'Teacher' | 'Student'
 * @param {number} payload.token_version - Integer version for token invalidation
 * @param {string} [customExpiresIn] - Optional custom expiration duration
 * @returns {string} - Signed JWT string
 */
function generateToken(payload, customExpiresIn) {
  if (!payload || typeof payload !== 'object') {
    throw new Error('Token payload must be an object.');
  }

  const { user_id, role, token_version } = payload;

  if (!user_id || !role || token_version === undefined || token_version === null) {
    throw new Error('Token payload must contain user_id, role, and token_version.');
  }

  const secret = validateJwtSecret();
  const expiresIn = customExpiresIn || process.env.JWT_EXPIRES_IN || DEFAULT_JWT_EXPIRES_IN;

  // Strict payload with no sensitive information
  const safePayload = {
    user_id: Number(user_id),
    role: String(role),
    token_version: Number(token_version)
  };

  return jwt.sign(safePayload, secret, {
    expiresIn,
    algorithm: 'HS256'
  });
}

/**
 * Verifies and decodes a signed JWT access token.
 * @param {string} token - JWT string
 * @param {string} [customSecret] - Optional override secret for testing
 * @returns {Object} - Decoded token payload
 * @throws {jwt.TokenExpiredError | jwt.JsonWebTokenError}
 */
function verifyToken(token, customSecret) {
  if (!token || typeof token !== 'string') {
    throw new Error('Token must be a non-empty string.');
  }

  const secret = customSecret || validateJwtSecret();
  return jwt.verify(token, secret, {
    algorithms: ['HS256']
  });
}

module.exports = {
  BCRYPT_SALT_ROUNDS,
  MIN_JWT_SECRET_LENGTH,
  DEFAULT_JWT_EXPIRES_IN,
  GENERIC_AUTH_ERROR_MESSAGE,
  validateJwtSecret,
  hashPassword,
  comparePassword,
  generateToken,
  verifyToken
};
