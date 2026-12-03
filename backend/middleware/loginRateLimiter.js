/**
 * Login Rate Limiting Middleware
 * Phase 6: Authentication & Security Foundation
 *
 * Capabilities:
 * - In-memory sliding window rate limiter to protect against brute-force attacks
 * - Configurable window duration and maximum failed attempt threshold
 * - Tracks attempts per client IP and targeted email identifier
 * - Automatically expires attempts after window duration (does not permanently lock accounts)
 * - Returns HTTP 429 Too Many Requests with Retry-After header
 * - Safe generic messages without revealing account existence
 */

class LoginRateLimiter {
  /**
   * @param {Object} [options]
   * @param {number} [options.windowMs=900000] - Window duration in ms (default: 15 minutes)
   * @param {number} [options.maxAttempts=5] - Maximum failed attempts allowed in window
   * @param {string} [options.message] - Custom error message
   */
  constructor(options = {}) {
    this.windowMs = options.windowMs || 15 * 60 * 1000; // 15 minutes default
    this.maxAttempts = options.maxAttempts || 5; // 5 failed attempts default
    this.message = options.message || 'Too many failed login attempts. Please try again after 15 minutes.';
    this.attempts = new Map();

    // Periodic cleanup every 5 minutes to prevent memory leaks
    this.cleanupInterval = setInterval(() => {
      this.cleanup();
    }, 5 * 60 * 1000);

    if (this.cleanupInterval.unref) {
      this.cleanupInterval.unref();
    }
  }

  /**
   * Computes the rate-limiting key based on client IP and target email
   * @param {import('express').Request} req
   * @returns {string}
   */
  getClientKey(req) {
    const ip = req.ip || req.headers['x-forwarded-for'] || req.socket?.remoteAddress || '127.0.0.1';
    const email = req.body?.email && typeof req.body.email === 'string'
      ? req.body.email.trim().toLowerCase()
      : 'unknown';
    return `${ip}:${email}`;
  }

  /**
   * Checks if a client is currently rate limited
   * @param {string} key
   * @returns {boolean}
   */
  isRateLimited(key) {
    const record = this.attempts.get(key);
    if (!record) return false;

    const now = Date.now();
    if (now >= record.resetAt) {
      this.attempts.delete(key);
      return false;
    }

    return record.count >= this.maxAttempts;
  }

  /**
   * Records a failed authentication attempt
   * @param {string} key
   */
  recordFailedAttempt(key) {
    const now = Date.now();
    const record = this.attempts.get(key);

    if (!record || now >= record.resetAt) {
      this.attempts.set(key, {
        count: 1,
        resetAt: now + this.windowMs
      });
    } else {
      record.count += 1;
    }
  }

  /**
   * Resets the attempt counter (called on successful login)
   * @param {string} key
   */
  resetAttempts(key) {
    this.attempts.delete(key);
  }

  /**
   * Returns remaining cooldown in milliseconds
   * @param {string} key
   * @returns {number}
   */
  getRemainingCooldownMs(key) {
    const record = this.attempts.get(key);
    if (!record) return 0;
    return Math.max(0, record.resetAt - Date.now());
  }

  /**
   * Cleans up expired entries
   */
  cleanup() {
    const now = Date.now();
    for (const [key, record] of this.attempts.entries()) {
      if (now >= record.resetAt) {
        this.attempts.delete(key);
      }
    }
  }

  /**
   * Express middleware factory
   * @returns {import('express').RequestHandler}
   */
  middleware() {
    return (req, res, next) => {
      const key = this.getClientKey(req);

      if (this.isRateLimited(key)) {
        const remainingSeconds = Math.ceil(this.getRemainingCooldownMs(key) / 1000);
        res.setHeader('Retry-After', remainingSeconds);
        return res.status(429).json({
          success: false,
          message: this.message,
          retryAfterSeconds: remainingSeconds
        });
      }

      // Attach limiter helpers to req for the controller to record failures or reset on success
      req.loginRateLimiter = {
        key,
        recordFailedAttempt: () => this.recordFailedAttempt(key),
        resetAttempts: () => this.resetAttempts(key)
      };

      next();
    };
  }
}

// Default pre-configured singleton instance
const defaultLoginLimiter = new LoginRateLimiter();

module.exports = {
  LoginRateLimiter,
  loginRateLimiter: defaultLoginLimiter.middleware(),
  defaultLoginLimiter
};
