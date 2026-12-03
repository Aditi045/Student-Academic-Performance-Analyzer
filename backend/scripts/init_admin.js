/**
 * Initial Admin Account Seeder Script
 * Phase 6: Authentication & Role-Based Access Control (RBAC)
 *
 * Capabilities:
 * - Reads ADMIN_EMAIL and ADMIN_PASSWORD from .env
 * - Enforces minimum 12-character password strength rule
 * - Normalizes email (trim and lowercase)
 * - Hashes password using bcryptjs with 12 salt rounds
 * - Checks for existing account idempotently (no overwrites)
 * - Safe parameterized SQL execution
 * - Never logs or exposes credentials or password hashes
 */

const dotenv = require('dotenv');
const bcrypt = require('bcryptjs');

// Ensure environment variables are loaded
dotenv.config();

const { pool } = require('../config/db');

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const BCRYPT_SALT_ROUNDS = 12;
const MIN_PASSWORD_LENGTH = 12;

async function seedAdmin() {
  console.log('===============================================================');
  console.log('       INITIAL ADMIN ACCOUNT SEEDER (student_performance_db)   ');
  console.log('===============================================================\n');

  try {
    const rawEmail = process.env.ADMIN_EMAIL;
    const rawPassword = process.env.ADMIN_PASSWORD;

    // 1. Validate presence of environment variables
    if (!rawEmail || !rawPassword) {
      console.error('[ERROR] Missing required environment variables.');
      console.error('        Both ADMIN_EMAIL and ADMIN_PASSWORD must be configured in .env.');
      process.exitCode = 1;
      return;
    }

    // 2. Normalize and validate email
    const email = rawEmail.trim().toLowerCase();
    if (!EMAIL_REGEX.test(email)) {
      console.error('[ERROR] Validation failed: ADMIN_EMAIL is not a valid email address.');
      process.exitCode = 1;
      return;
    }

    // 3. Validate password strength (minimum 12 characters)
    if (typeof rawPassword !== 'string' || rawPassword.length < MIN_PASSWORD_LENGTH) {
      console.error(`[ERROR] Validation failed: ADMIN_PASSWORD must be at least ${MIN_PASSWORD_LENGTH} characters long.`);
      process.exitCode = 1;
      return;
    }

    // 4. Verify database connectivity
    const [dbCheck] = await pool.query('SELECT DATABASE() AS current_db');
    const currentDb = dbCheck[0]?.current_db;
    if (!currentDb) {
      console.error('[ERROR] Unable to connect to MySQL database.');
      process.exitCode = 1;
      return;
    }

    // 5. Check if user with this email already exists
    const [existingUsers] = await pool.query(
      'SELECT user_id, email, role, is_active, token_version FROM users WHERE email = ?',
      [email]
    );

    if (existingUsers.length > 0) {
      const existing = existingUsers[0];
      console.log(`[INFO] Admin account with email [${existing.email}] already exists.`);
      console.log(`       User ID: ${existing.user_id} | Role: ${existing.role} | Active: ${Boolean(existing.is_active)}`);
      console.log('[INFO] Existing account preserved. No modifications or password overwrites made.\n');
      console.log('===============================================================');
      console.log('   SEEDER COMPLETED: NO CHANGES REQUIRED (IDEMPOTENT)          ');
      console.log('===============================================================\n');
      return;
    }

    // 6. Generate bcryptjs password hash with 12 salt rounds
    console.log(`[*] Generating secure password hash (bcryptjs, ${BCRYPT_SALT_ROUNDS} salt rounds)...`);
    const passwordHash = await bcrypt.hash(rawPassword, BCRYPT_SALT_ROUNDS);

    // 7. Insert the initial admin user using parameterized SQL
    const [insertResult] = await pool.query(
      `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
       VALUES (?, ?, 'Admin', NULL, TRUE, 1)`,
      [email, passwordHash]
    );

    console.log('[✓] Initial Admin account created successfully!\n');
    console.log('--- Account Details ---');
    console.log(`  User ID       : ${insertResult.insertId}`);
    console.log(`  Email         : ${email}`);
    console.log(`  Role          : Admin`);
    console.log(`  Student ID    : NULL`);
    console.log(`  Active Status : TRUE (1)`);
    console.log(`  Token Version : 1`);
    console.log(`  Password Hash : [SECURED - BCRYPT 12 ROUNDS]\n`);
    console.log('===============================================================');
    console.log('   INITIAL ADMIN SETUP COMPLETED SUCCESSFULLY!                 ');
    console.log('===============================================================\n');
  } catch (error) {
    console.error(`[ERROR] Database error during admin seeding: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

seedAdmin();
