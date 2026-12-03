/**
 * Authentication Routes
 * Phase 6: Authentication & Role-Based Access Control (RBAC)
 *
 * Base URL: /api/auth
 */

const express = require('express');
const router = express.Router();

const authController = require('../controllers/authController');
const { authenticate, loginRateLimiter } = require('../middleware/authMiddleware');
const { validateLogin, validateChangePassword } = require('../middleware/authValidator');

// Public route protected by brute-force login rate limiter
router.post('/login', loginRateLimiter, validateLogin, authController.login);

// Protected routes requiring valid JWT authentication
router.get('/me', authenticate, authController.getMe);
router.post('/logout', authenticate, authController.logout);
router.post('/change-password', authenticate, validateChangePassword, authController.changePassword);

module.exports = router;
