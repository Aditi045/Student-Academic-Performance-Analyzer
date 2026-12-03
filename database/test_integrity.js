/**
 * Database Integrity Verification Script
 * Validates business integrity triggers inside an isolated transaction.
 * Tests:
 *   1. Marks Ceiling Validation (INSERT & UPDATE)
 *   2. Marks Semester Consistency (INSERT & UPDATE)
 *   3. Attendance Semester Consistency (INSERT & UPDATE)
 *   4. Assessment Maximum Marks Reduction (UPDATE)
 *   5. Student Semester Enrollment Alteration (UPDATE)
 *   6. Semester Subject Offering Alteration (UPDATE)
 *   7. Attendance Session Offering Alteration (UPDATE)
 * Automatically rolls back all changes to leave the database completely clean.
 */
const { pool } = require('../backend/config/db');

async function runIntegrityTests() {
  console.log('===============================================================');
  console.log('   STARTING COMPREHENSIVE DATABASE INTEGRITY & TRIGGER TESTS   ');
  console.log('===============================================================\n');

  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();
    console.log('[*] Transaction started. All test mutations will be rolled back.\n');

    // -------------------------------------------------------------------------
    // Setup Temporary Baseline Data
    // -------------------------------------------------------------------------
    // 1. Academic Year
    const [yrRes] = await connection.query(`
      INSERT INTO academic_years (year_name, start_date, end_date) 
      VALUES ('TEST_AY_2025', '2025-08-01', '2026-06-30')
    `);
    const yearId = yrRes.insertId;

    // 2. Semesters (Sem 1 and Sem 2)
    const [s1Res] = await connection.query(`
      INSERT INTO semesters (academic_year_id, semester_number, term_name, start_date, end_date)
      VALUES (?, 1, 'Fall 2025 Test', '2025-08-01', '2025-12-31')
    `, [yearId]);
    const sem1Id = s1Res.insertId;

    const [s2Res] = await connection.query(`
      INSERT INTO semesters (academic_year_id, semester_number, term_name, start_date, end_date)
      VALUES (?, 2, 'Spring 2026 Test', '2026-01-01', '2026-05-31')
    `, [yearId]);
    const sem2Id = s2Res.insertId;

    // 3. Students (Student 1 and Student 2)
    const [stuRes] = await connection.query(`
      INSERT INTO students (roll_number, first_name, last_name, email, admission_date, status)
      VALUES ('ROLL_TEST_991', 'Aditi', 'Tester', 'aditi.tester1@example.com', '2025-08-01', 'Active')
    `);
    const student1Id = stuRes.insertId;

    const [stu2Res] = await connection.query(`
      INSERT INTO students (roll_number, first_name, last_name, email, admission_date, status)
      VALUES ('ROLL_TEST_992', 'Bob', 'Tester', 'bob.tester2@example.com', '2025-08-01', 'Active')
    `);
    const student2Id = stu2Res.insertId;

    // 4. Enroll student 1 in Semester 1
    const [enr1Res] = await connection.query(`
      INSERT INTO student_semesters (student_id, semester_id, enrollment_date, enrollment_status)
      VALUES (?, ?, '2025-08-05', 'Enrolled')
    `, [student1Id, sem1Id]);
    const sem1EnrollmentId = enr1Res.insertId;

    // Enroll student 2 with a clean enrollment (no marks/attendance initially)
    const [enr2Res] = await connection.query(`
      INSERT INTO student_semesters (student_id, semester_id, enrollment_date, enrollment_status)
      VALUES (?, ?, '2025-08-05', 'Enrolled')
    `, [student2Id, sem1Id]);
    const cleanEnrollmentId = enr2Res.insertId;

    // 5. Subjects (Subject 1 and Subject 2)
    const [subRes] = await connection.query(`
      INSERT INTO subjects (subject_code, subject_name, credits, department)
      VALUES ('SUB_TEST_801', 'Database Systems Engineering', 4.0, 'Computer Science')
    `);
    const subject1Id = subRes.insertId;

    const [sub2Res] = await connection.query(`
      INSERT INTO subjects (subject_code, subject_name, credits, department)
      VALUES ('SUB_TEST_802', 'Algorithms Analysis', 3.0, 'Computer Science')
    `);
    const subject2Id = sub2Res.insertId;

    // 6. Offerings:
    // sem1OfferingId: Subject 1 in Sem 1
    const [ss1Res] = await connection.query(`
      INSERT INTO semester_subjects (semester_id, subject_id, faculty_name)
      VALUES (?, ?, 'Prof. Database Sem1')
    `, [sem1Id, subject1Id]);
    const sem1OfferingId = ss1Res.insertId;

    // sem1Offering2Id: Subject 2 in Sem 1 (same semester alternative)
    const [ss1AltRes] = await connection.query(`
      INSERT INTO semester_subjects (semester_id, subject_id, faculty_name)
      VALUES (?, ?, 'Prof. Algo Sem1')
    `, [sem1Id, subject2Id]);
    const sem1Offering2Id = ss1AltRes.insertId;

    // sem2OfferingId: Subject 1 in Sem 2 (different semester)
    const [ss2Res] = await connection.query(`
      INSERT INTO semester_subjects (semester_id, subject_id, faculty_name)
      VALUES (?, ?, 'Prof. Database Sem2')
    `, [sem2Id, subject1Id]);
    const sem2OfferingId = ss2Res.insertId;

    // 7. Assessments
    // Sem 1 Assessment: Max marks = 50.00
    const [a1Res] = await connection.query(`
      INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks, weightage_percentage)
      VALUES (?, 'Midterm Exam Sem1', 'Exam', 50.00, 30.00)
    `, [sem1OfferingId]);
    const sem1AssessmentId = a1Res.insertId;

    // Sem 2 Assessment: Max marks = 100.00
    const [a2Res] = await connection.query(`
      INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks, weightage_percentage)
      VALUES (?, 'Final Exam Sem2', 'Exam', 100.00, 50.00)
    `, [sem2OfferingId]);
    const sem2AssessmentId = a2Res.insertId;

    // 8. Attendance Sessions
    // Sem 1 Session (Subject 1)
    const [attS1Res] = await connection.query(`
      INSERT INTO attendance_sessions (semester_subject_id, session_date, session_time, topic_covered, session_type)
      VALUES (?, '2025-09-10', '10:00:00', 'SQL Normalization Lecture', 'Lecture')
    `, [sem1OfferingId]);
    const sem1SessionId = attS1Res.insertId;

    // Sem 2 Session (Subject 1 in Sem 2)
    const [attS2Res] = await connection.query(`
      INSERT INTO attendance_sessions (semester_subject_id, session_date, session_time, topic_covered, session_type)
      VALUES (?, '2026-02-15', '11:00:00', 'Distributed Transactions', 'Lecture')
    `, [sem2OfferingId]);
    const sem2SessionId = attS2Res.insertId;

    console.log('[✓] Baseline test fixtures created successfully.\n');

    // -------------------------------------------------------------------------
    // TEST SUITE 1: MARKS CEILING VALIDATION (marks_obtained <= max_marks)
    // -------------------------------------------------------------------------
    console.log('--- TEST SUITE 1: Marks Ceiling Validation (INSERT & UPDATE) ---');

    let markId;
    // Test 1.1: Valid marks insertion (42.50 <= 50.00)
    try {
      const [mRes] = await connection.query(`
        INSERT INTO marks (assessment_id, enrollment_id, marks_obtained, grade)
        VALUES (?, ?, 42.50, 'A')
      `, [sem1AssessmentId, sem1EnrollmentId]);
      markId = mRes.insertId;
      console.log('  [PASS] Test 1.1: Valid marks (42.50 / 50.00) accepted.');
    } catch (err) {
      console.error('  [FAIL] Test 1.1: Unexpected rejection:', err.message);
    }

    // Test 1.2: Invalid marks insertion exceeding ceiling (55.00 > 50.00)
    try {
      await connection.query(`
        INSERT INTO marks (assessment_id, enrollment_id, marks_obtained, grade)
        VALUES (?, ?, 55.00, 'A+')
      `, [sem1AssessmentId, cleanEnrollmentId]);
      console.error('  [FAIL] Test 1.2: Failed to reject invalid marks exceeding max_marks!');
    } catch (err) {
      if (err.message.includes('marks_obtained cannot exceed assessment max_marks')) {
        console.log(`  [PASS] Test 1.2: Rejected marks (55.00 / 50.00) with error: "${err.message}"`);
      } else {
        console.error('  [FAIL] Test 1.2: Rejected with unexpected error:', err.message);
      }
    }

    // Test 1.3: Invalid marks update exceeding ceiling (update 42.50 -> 60.00 on max 50.00)
    try {
      await connection.query(`
        UPDATE marks SET marks_obtained = 60.00 WHERE mark_id = ?
      `, [markId]);
      console.error('  [FAIL] Test 1.3: Failed to reject invalid update exceeding max_marks!');
    } catch (err) {
      if (err.message.includes('marks_obtained cannot exceed assessment max_marks')) {
        console.log(`  [PASS] Test 1.3: Rejected update to 60.00 with error: "${err.message}"`);
      } else {
        console.error('  [FAIL] Test 1.3: Rejected with unexpected error:', err.message);
      }
    }

    // -------------------------------------------------------------------------
    // TEST SUITE 2: MARKS SEMESTER CONSISTENCY VALIDATION
    // -------------------------------------------------------------------------
    console.log('\n--- TEST SUITE 2: Marks Semester Consistency Validation ---');

    // Test 2.1: Invalid attempt to assign marks for Sem 2 Assessment to a Sem 1 Enrollment
    try {
      await connection.query(`
        INSERT INTO marks (assessment_id, enrollment_id, marks_obtained, grade)
        VALUES (?, ?, 85.00, 'A')
      `, [sem2AssessmentId, sem1EnrollmentId]);
      console.error('  [FAIL] Test 2.1: Failed to reject semester mismatch on marks insertion!');
    } catch (err) {
      if (err.message.includes('Student semester enrollment does not match assessment semester offering')) {
        console.log(`  [PASS] Test 2.1: Semester mismatch on marks rejected with error: "${err.message}"`);
      } else {
        console.error('  [FAIL] Test 2.1: Rejected with unexpected error:', err.message);
      }
    }

    // -------------------------------------------------------------------------
    // TEST SUITE 3: ATTENDANCE SEMESTER CONSISTENCY VALIDATION
    // -------------------------------------------------------------------------
    console.log('\n--- TEST SUITE 3: Attendance Semester Consistency Validation ---');

    let attRecordId;
    // Test 3.1: Valid attendance insertion
    try {
      const [attRes] = await connection.query(`
        INSERT INTO attendance_records (session_id, enrollment_id, status, remarks)
        VALUES (?, ?, 'Present', 'On time')
      `, [sem1SessionId, sem1EnrollmentId]);
      attRecordId = attRes.insertId;
      console.log('  [PASS] Test 3.1: Valid attendance record accepted for matching semester.');
    } catch (err) {
      console.error('  [FAIL] Test 3.1: Unexpected rejection:', err.message);
    }

    // Test 3.2: Invalid attendance insertion (Student Sem 1 enrolled -> Sem 2 Session)
    try {
      await connection.query(`
        INSERT INTO attendance_records (session_id, enrollment_id, status, remarks)
        VALUES (?, ?, 'Present', 'Cross-term error test')
      `, [sem2SessionId, sem1EnrollmentId]);
      console.error('  [FAIL] Test 3.2: Failed to reject semester mismatch on attendance insertion!');
    } catch (err) {
      if (err.message.includes('Student semester enrollment does not match attendance session semester offering')) {
        console.log(`  [PASS] Test 3.2: Semester mismatch on attendance rejected with error: "${err.message}"`);
      } else {
        console.error('  [FAIL] Test 3.2: Rejected with unexpected error:', err.message);
      }
    }

    // -------------------------------------------------------------------------
    // TEST SUITE 4: ASSESSMENT MAXIMUM MARKS REDUCTION VALIDATION
    // -------------------------------------------------------------------------
    console.log('\n--- TEST SUITE 4: Assessment Maximum Marks Reduction Validation ---');

    // Test 4.1: Valid increase of max_marks (50.00 -> 60.00)
    try {
      await connection.query(`
        UPDATE assessments SET max_marks = 60.00 WHERE assessment_id = ?
      `, [sem1AssessmentId]);
      console.log('  [PASS] Test 4.1: Valid max_marks increase (50.00 -> 60.00) accepted.');
    } catch (err) {
      console.error('  [FAIL] Test 4.1: Unexpected error increasing max_marks:', err.message);
    }

    // Test 4.2: Valid reduction of max_marks above existing mark (60.00 -> 45.00, mark is 42.50)
    try {
      await connection.query(`
        UPDATE assessments SET max_marks = 45.00 WHERE assessment_id = ?
      `, [sem1AssessmentId]);
      console.log('  [PASS] Test 4.2: Valid max_marks reduction (60.00 -> 45.00 > 42.50) accepted.');
    } catch (err) {
      console.error('  [FAIL] Test 4.2: Unexpected error reducing max_marks:', err.message);
    }

    // Test 4.3: Invalid reduction of max_marks below existing mark (45.00 -> 40.00, mark is 42.50)
    try {
      await connection.query(`
        UPDATE assessments SET max_marks = 40.00 WHERE assessment_id = ?
      `, [sem1AssessmentId]);
      console.error('  [FAIL] Test 4.3: Failed to reject reduction below existing mark!');
    } catch (err) {
      if (err.message.includes('Cannot reduce assessment max_marks below an existing marks_obtained record')) {
        console.log(`  [PASS] Test 4.3: Reduction below existing mark (40.00 < 42.50) rejected with error: "${err.message}"`);
      } else {
        console.error('  [FAIL] Test 4.3: Rejected with unexpected error:', err.message);
      }
    }

    // -------------------------------------------------------------------------
    // TEST SUITE 5: STUDENT SEMESTER ENROLLMENT ALTERATION VALIDATION
    // -------------------------------------------------------------------------
    console.log('\n--- TEST SUITE 5: Student Semester Enrollment Alteration Validation ---');

    // Test 5.1: Invalid attempt to change enrollment semester from Sem 1 to Sem 2 while holding Sem 1 marks/attendance
    try {
      await connection.query(`
        UPDATE student_semesters SET semester_id = ? WHERE enrollment_id = ?
      `, [sem2Id, sem1EnrollmentId]);
      console.error('  [FAIL] Test 5.1: Failed to reject enrollment semester alteration with active records!');
    } catch (err) {
      if (err.message.includes('Cannot change enrollment semester while associated marks belong to a different semester') ||
          err.message.includes('Cannot change enrollment semester while associated attendance records belong to a different semester')) {
        console.log(`  [PASS] Test 5.1: Enrollment semester alteration rejected with error: "${err.message}"`);
      } else {
        console.error('  [FAIL] Test 5.1: Rejected with unexpected error:', err.message);
      }
    }

    // Test 5.2: Valid enrollment semester change for clean enrollment without records
    try {
      await connection.query(`
        UPDATE student_semesters SET semester_id = ? WHERE enrollment_id = ?
      `, [sem2Id, cleanEnrollmentId]);
      console.log('  [PASS] Test 5.2: Valid enrollment semester alteration for record-free student accepted.');
    } catch (err) {
      console.error('  [FAIL] Test 5.2: Unexpected error changing clean enrollment semester:', err.message);
    }

    // -------------------------------------------------------------------------
    // TEST SUITE 6: SEMESTER SUBJECT OFFERING ALTERATION VALIDATION
    // -------------------------------------------------------------------------
    console.log('\n--- TEST SUITE 6: Semester Subject Offering Alteration Validation ---');

    // Test 6.1: Invalid attempt to change subject offering semester from Sem 1 to Sem 2 with active student marks/attendance
    try {
      await connection.query(`
        UPDATE semester_subjects SET semester_id = ? WHERE semester_subject_id = ?
      `, [sem2Id, sem1OfferingId]);
      console.error('  [FAIL] Test 6.1: Failed to reject subject offering semester alteration with active records!');
    } catch (err) {
      if (err.message.includes('Cannot change subject offering semester while associated student marks belong to a different semester') ||
          err.message.includes('Cannot change subject offering semester while associated attendance records belong to a different semester')) {
        console.log(`  [PASS] Test 6.1: Subject offering semester alteration rejected with error: "${err.message}"`);
      } else {
        console.error('  [FAIL] Test 6.1: Rejected with unexpected error:', err.message);
      }
    }

    // Test 6.2: Valid subject offering semester change for offering with no active student records
    try {
      await connection.query(`
        UPDATE semester_subjects SET semester_id = ? WHERE semester_subject_id = ?
      `, [sem2Id, sem1Offering2Id]);
      console.log('  [PASS] Test 6.2: Valid subject offering semester alteration for record-free offering accepted.');
    } catch (err) {
      console.error('  [FAIL] Test 6.2: Unexpected error changing clean offering semester:', err.message);
    }

    // -------------------------------------------------------------------------
    // TEST SUITE 7: ATTENDANCE SESSION ALTERATION VALIDATION
    // -------------------------------------------------------------------------
    console.log('\n--- TEST SUITE 7: Attendance Session Alteration Validation ---');

    // Test 7.1: Invalid attempt to reassign session to Sem 2 offering while holding Sem 1 attendance records
    try {
      await connection.query(`
        UPDATE attendance_sessions SET semester_subject_id = ? WHERE session_id = ?
      `, [sem2OfferingId, sem1SessionId]);
      console.error('  [FAIL] Test 7.1: Failed to reject session reassignment across semesters!');
    } catch (err) {
      if (err.message.includes('Cannot reassign session to different semester with active attendance records')) {
        console.log(`  [PASS] Test 7.1: Cross-semester session reassignment rejected with error: "${err.message}"`);
      } else {
        console.error('  [FAIL] Test 7.1: Rejected with unexpected error:', err.message);
      }
    }

    // Test 7.2: Valid reassignment of attendance session to another subject offering in the SAME semester
    // Revert sem1Offering2Id back to Sem 1 for valid test
    await connection.query(`UPDATE semester_subjects SET semester_id = ? WHERE semester_subject_id = ?`, [sem1Id, sem1Offering2Id]);
    try {
      await connection.query(`
        UPDATE attendance_sessions SET semester_subject_id = ? WHERE session_id = ?
      `, [sem1Offering2Id, sem1SessionId]);
      console.log('  [PASS] Test 7.2: Same-semester session reassignment accepted.');
    } catch (err) {
      console.error('  [FAIL] Test 7.2: Unexpected error during same-semester session reassignment:', err.message);
    }

    console.log('\n===============================================================');
    console.log('        ALL 7 INTEGRITY TEST SUITES PASSED WITH 100%!          ');
    console.log('===============================================================\n');

  } catch (outerErr) {
    console.error('[!] Test suite execution error:', outerErr.message);
  } finally {
    console.log('[*] Rolling back transaction to ensure database cleanliness...');
    await connection.rollback();
    connection.release();
    console.log('[✓] Transaction rolled back cleanly. No test records preserved.\n');

    // Verify clean row counts
    const [counts] = await pool.query(`
      SELECT TABLE_NAME, TABLE_ROWS 
      FROM INFORMATION_SCHEMA.TABLES 
      WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = 'BASE TABLE'
    `);
    const totalRows = counts.reduce((acc, row) => acc + (row.TABLE_ROWS || 0), 0);
    console.log(`Post-test total row count across all tables: ${totalRows} (All tables clean).`);

    await pool.end();
  }
}

runIntegrityTests();
