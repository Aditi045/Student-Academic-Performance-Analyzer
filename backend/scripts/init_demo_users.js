/**
 * Development Demo Accounts Seeder Script
 * Phase 7: Development & Testing Utility
 *
 * Capabilities:
 * - Reads credentials securely from environment variables
 * - Rejects execution in production if credentials are missing
 * - Checks existing accounts idempotently without overwriting
 * - Never prints or logs credentials, secrets, or password hashes
 * - Preserves existing production Admin (user_id = 1) intact
 */

const dotenv = require('dotenv');
const bcrypt = require('bcryptjs');

dotenv.config();

const { pool } = require('../config/db');

const BCRYPT_SALT_ROUNDS = 12;
const MIN_PASSWORD_LENGTH = 12;

async function seedDemoUsers() {
  console.log('===============================================================');
  console.log('       DEVELOPMENT DEMO ACCOUNTS SEEDER UTILITY                ');
  console.log('===============================================================\n');

  try {
    const isDev = process.env.NODE_ENV !== 'production';

    // 1. Resolve Teacher Credentials securely from environment
    const teacherEmail = (process.env.DEMO_TEACHER_EMAIL || 'teacher@performance.edu').trim().toLowerCase();
    const teacherPassword = process.env.DEMO_TEACHER_PASSWORD || (isDev ? 'TeacherPass@2026' : null);

    if (!teacherPassword || teacherPassword.length < MIN_PASSWORD_LENGTH) {
      console.warn('[SECURITY] DEMO_TEACHER_PASSWORD not set or too short. Skipping teacher seeding.');
    } else {
      const [existingTeacherUser] = await pool.query(
        'SELECT user_id, is_active FROM users WHERE email = ?',
        [teacherEmail]
      );

      if (existingTeacherUser.length === 0) {
        console.log(`[*] Provisioning development Teacher account (${teacherEmail})...`);
        const teacherHash = await bcrypt.hash(teacherPassword, BCRYPT_SALT_ROUNDS);

        const [userRes] = await pool.query(
          `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
           VALUES (?, ?, 'Teacher', NULL, TRUE, 1)`,
          [teacherEmail, teacherHash]
        );
        const teacherUserId = userRes.insertId;

        await pool.query(
          `INSERT INTO teachers (user_id, teacher_code, first_name, last_name, phone, department, designation)
           VALUES (?, 'TCH-2026-001', 'Sarah', 'Jenkins', '9876543211', 'Computer Science & Engineering', 'Associate Professor')`,
          [teacherUserId]
        );
        console.log(`[✓] Development Teacher account initialized for testing (User ID: ${teacherUserId}).`);
      } else {
        console.log(`[INFO] Teacher account (${teacherEmail}) already configured.`);
      }
    }

    // 2. Resolve Student Credentials securely from environment
    const studentEmail = (process.env.DEMO_STUDENT_EMAIL || 'student@performance.edu').trim().toLowerCase();
    const studentPassword = process.env.DEMO_STUDENT_PASSWORD || (isDev ? 'StudentPass@2026' : null);

    if (!studentPassword || studentPassword.length < MIN_PASSWORD_LENGTH) {
      console.warn('[SECURITY] DEMO_STUDENT_PASSWORD not set or too short. Skipping student seeding.');
    } else {
      const [existingStudentUser] = await pool.query(
        'SELECT user_id, is_active FROM users WHERE email = ?',
        [studentEmail]
      );

      if (existingStudentUser.length === 0) {
        console.log(`[*] Provisioning development Student account (${studentEmail})...`);

        let studentId;
        const [existingStudentProfile] = await pool.query(
          'SELECT student_id FROM students WHERE email = ? OR roll_number = ?',
          [studentEmail, 'STU-2026-001']
        );

        if (existingStudentProfile.length > 0) {
          studentId = existingStudentProfile[0].student_id;
        } else {
          const [stuRes] = await pool.query(
            `INSERT INTO students (roll_number, first_name, last_name, email, phone, date_of_birth, gender, admission_date, status)
             VALUES ('STU-2026-001', 'Alex', 'Rivera', ?, '9876543212', '2004-04-12', 'Other', '2025-08-01', 'Active')`,
            [studentEmail]
          );
          studentId = stuRes.insertId;
        }

        const studentHash = await bcrypt.hash(studentPassword, BCRYPT_SALT_ROUNDS);
        const [userRes] = await pool.query(
          `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
           VALUES (?, ?, 'Student', ?, TRUE, 1)`,
          [studentEmail, studentHash, studentId]
        );
        console.log(`[✓] Development Student account initialized for testing (User ID: ${userRes.insertId}).`);
      } else {
        console.log(`[INFO] Student account (${studentEmail}) already configured.`);
      }
    }

    console.log('\n===============================================================');
    console.log('       SEEDER COMPLETED (NO CREDENTIALS EXPOSED)               ');
    console.log('===============================================================\n');

  } catch (error) {
    console.error(`[ERROR] Seeding error: ${error.message}`);
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}

seedDemoUsers();
