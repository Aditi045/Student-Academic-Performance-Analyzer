/**
 * Idempotent SY Computer Engineering (AY 2026-27, Module III / Semester III)
 * Demonstration Dataset Seeder
 *
 * Rules & Guarantees:
 * - Never deletes or overwrites existing Admin, Teacher, or Student accounts/passwords.
 * - Reuses existing Academic Year (2026-27) and Semester III without overwriting dates/names.
 * - Reuses existing Subject CS2304 and existing Teacher/Student profiles intact.
 * - Uses bcryptjs (12 rounds) and high-entropy random secrets for newly provisioned teacher accounts.
 * - Never prints passwords, password hashes, or .env secrets to stdout/stderr.
 * - Writes newly provisioned demo teacher credentials (if any) ONLY to gitignored `demo-credentials.local.json`.
 * - Fully idempotent: running multiple times produces zero duplicate records.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
require('dotenv').config();

const { pool } = require('../config/db');

const BCRYPT_SALT_ROUNDS = 12;
const CREDENTIALS_FILE = path.resolve(__dirname, '../../demo-credentials.local.json');

// Syllabus: SY Computer Engineering AY 2026-27 (Module III) - 8 subjects, 20 credits
// Note: `subjects` table supports (subject_code, subject_name, credits, department).
// Syllabus metadata (category, th, lab, tut) is documented here and in reports without altering schema.
const SYLLABUS_SUBJECTS = [
  { code: 'CS2305', name: 'Data Structures-I', credits: 4.0, department: 'Computer Science', category: 'PCC', th: 3, lab: 2, tut: 0 },
  { code: 'CS2302', name: 'Logic Design and Microprocessor', credits: 3.0, department: 'Computer Science', category: 'PCC', th: 2, lab: 2, tut: 0 },
  { code: 'CS2303', name: 'Object Oriented Programming', credits: 3.0, department: 'Computer Science', category: 'PCC', th: 2, lab: 2, tut: 0 },
  { code: 'CS2304', name: 'Database Management System', credits: 3.0, department: 'Computer Science', category: 'PCC', th: 2, lab: 2, tut: 0 },
  { code: 'MM0705', name: 'Discrete Mathematics', credits: 3.0, department: 'Mathematics', category: 'MDM', th: 2, lab: 0, tut: 1 },
  { code: 'HS2002', name: 'From Campus To Corporate – 1', credits: 2.0, department: 'Humanities & Management', category: 'HSS', th: 2, lab: 0, tut: 0 },
  { code: 'HS2001', name: 'Reasoning And Aptitude Development – 3', credits: 1.0, department: 'Humanities & Management', category: 'AEC', th: 0, lab: 0, tut: 1 },
  { code: 'CS2306', name: 'Design Thinking – 1', credits: 1.0, department: 'Computer Science', category: 'VSEC', th: 0, lab: 0, tut: 1 }
];

// Faculty from supplied timetable (Staff ID used as teacher_code)
const TIMETABLE_TEACHERS = [
  { code: '12360', first_name: 'Vijayendra Sanjay', last_name: 'Gaikwad', department: 'Computer Science', designation: 'Assistant Professor', email: 'vijayendra.gaikwad.12360@example.com' },
  { code: '12349', first_name: 'Dipak Dattatray', last_name: 'Badgujar', department: 'Computer Science', designation: 'Assistant Professor', email: 'dipak.badgujar.12349@example.com' },
  { code: '12045', first_name: 'Punam Gopal', last_name: 'Thakare', department: 'Computer Science', designation: 'Assistant Professor', email: 'punam.thakare.12045@example.com' },
  { code: '12274', first_name: 'Sonali Dadarao', last_name: 'Deshmukh', department: 'Computer Science', designation: 'Assistant Professor', email: 'sonali.deshmukh.12274@example.com' },
  { code: '11972', first_name: 'Kirti Sanjay', last_name: 'Korabu', department: 'Computer Science', designation: 'Assistant Professor', email: 'kirti.korabu.11972@example.com' },
  { code: '12179', first_name: 'Sanyukta Santosh', last_name: 'Deshmukh', department: 'Computer Science', designation: 'Assistant Professor', email: 'sanyukta.deshmukh.12179@example.com' },
  { code: '11069', first_name: 'Amol Ashok', last_name: 'Bhilare', department: 'Computer Science', designation: 'Assistant Professor', email: 'amol.bhilare.11069@example.com' },
  { code: '12090', first_name: 'Ashwini Ajay', last_name: 'Deshpande', department: 'Computer Science', designation: 'Assistant Professor', email: 'ashwini.deshpande.12090@example.com' },
  { code: '12320', first_name: 'Dr. Vinod Vijaykumar', last_name: 'Kimbahune', department: 'Computer Science', designation: 'Professor', email: 'vinod.kimbahune.12320@example.com' },
  { code: '12194', first_name: 'Jyoti Hindurao', last_name: 'Yadav', department: 'Computer Science', designation: 'Assistant Professor', email: 'jyoti.yadav.12194@example.com' },
  { code: '12288', first_name: 'Raghim M', last_name: 'Nasri', department: 'Computer Science', designation: 'Assistant Professor', email: 'raghim.nasri.12288@example.com' }
];

// 3 Fictional Demonstration Students (profile-only; existing student login accounts preserved separately)
const DEMO_STUDENTS = [
  {
    roll_number: 'DEMO-SE-001',
    first_name: 'Demo',
    last_name: 'Student A',
    email: 'demo.student.a@example.com',
    phone: '+91-9000000001',
    date_of_birth: '2006-03-15',
    gender: 'Male',
    admission_date: '2025-08-01',
    status: 'Active'
  },
  {
    roll_number: 'DEMO-SE-002',
    first_name: 'Demo',
    last_name: 'Student B',
    email: 'demo.student.b@example.com',
    phone: '+91-9000000002',
    date_of_birth: '2006-07-22',
    gender: 'Female',
    admission_date: '2025-08-01',
    status: 'Active'
  },
  {
    roll_number: 'DEMO-SE-003',
    first_name: 'Demo',
    last_name: 'Student C',
    email: 'demo.student.c@example.com',
    phone: '+91-9000000003',
    date_of_birth: '2006-11-09',
    gender: 'Other',
    admission_date: '2025-08-01',
    status: 'Active'
  }
];

function generateTemporaryPassword() {
  return crypto.randomBytes(14).toString('base64url') + '!Aa1';
}

function loadExistingCredentialsFile() {
  try {
    if (fs.existsSync(CREDENTIALS_FILE)) {
      const raw = fs.readFileSync(CREDENTIALS_FILE, 'utf8');
      return JSON.parse(raw);
    }
  } catch (_) {}
  return { note: 'Local temporary credentials for newly provisioned demonstration teacher accounts only. Gitignored.', provisioned_teachers: [] };
}

async function seedDemoData() {
  console.log('===============================================================');
  console.log('   SY COMPUTER ENGINEERING (AY 2026-27 SEM III) DEMO SEEDER    ');
  console.log('===============================================================\n');

  const conn = await pool.getConnection();
  const newlyProvisionedTeachers = [];
  const summary = {
    academicYear: null,
    semester: null,
    subjectsCreated: 0,
    subjectsReused: 0,
    teachersCreated: 0,
    teachersReused: 0,
    offeringsCreated: 0,
    offeringsReused: 0,
    studentsCreated: 0,
    studentsReused: 0,
    enrollmentsCreated: 0,
    enrollmentsReused: 0,
    assessmentsCreated: 0,
    assessmentsReused: 0,
    marksCreated: 0,
    marksReused: 0,
    sessionsCreated: 0,
    sessionsReused: 0,
    attendanceCreated: 0,
    attendanceReused: 0
  };

  try {
    await conn.beginTransaction();

    // -------------------------------------------------------------------------
    // 1. Academic Year: 2026-27 (Reuse if present, never overwrite)
    // -------------------------------------------------------------------------
    let [ayRows] = await conn.query(
      'SELECT year_id, year_name, start_date, end_date FROM academic_years WHERE year_name = ? LIMIT 1',
      ['2026-27']
    );

    let yearId;
    if (ayRows.length > 0) {
      yearId = ayRows[0].year_id;
      summary.academicYear = { ...ayRows[0], action: 'reused' };
      console.log(`[REUSE] Academic Year '${ayRows[0].year_name}' (year_id=${yearId})`);
    } else {
      const [ayIns] = await conn.query(
        'INSERT INTO academic_years (year_name, start_date, end_date) VALUES (?, ?, ?)',
        ['2026-27', '2026-08-08', '2027-07-01']
      );
      yearId = ayIns.insertId;
      summary.academicYear = { year_id: yearId, year_name: '2026-27', start_date: '2026-08-08', end_date: '2027-07-01', action: 'created' };
      console.log(`[CREATE] Academic Year '2026-27' (year_id=${yearId})`);
    }

    // -------------------------------------------------------------------------
    // 2. Semester III (Reuse if present, never overwrite)
    // -------------------------------------------------------------------------
    let [semRows] = await conn.query(
      'SELECT semester_id, academic_year_id, semester_number, term_name, start_date, end_date FROM semesters WHERE academic_year_id = ? AND semester_number = ? LIMIT 1',
      [yearId, 3]
    );

    let semesterId;
    if (semRows.length > 0) {
      semesterId = semRows[0].semester_id;
      summary.semester = { ...semRows[0], action: 'reused' };
      console.log(`[REUSE] Semester ${semRows[0].semester_number} '${semRows[0].term_name}' (semester_id=${semesterId})`);
    } else {
      const [semIns] = await conn.query(
        'INSERT INTO semesters (academic_year_id, semester_number, term_name, start_date, end_date) VALUES (?, ?, ?, ?, ?)',
        [yearId, 3, 'Semester III (SY Comp Module III)', '2026-08-24', '2026-12-07']
      );
      semesterId = semIns.insertId;
      summary.semester = { semester_id: semesterId, academic_year_id: yearId, semester_number: 3, term_name: 'Semester III (SY Comp Module III)', action: 'created' };
      console.log(`[CREATE] Semester III (semester_id=${semesterId})`);
    }

    // -------------------------------------------------------------------------
    // 3. Subjects (8 subjects, 20 credits total)
    // -------------------------------------------------------------------------
    const subjectIdByCode = new Map();
    for (const sub of SYLLABUS_SUBJECTS) {
      const [existing] = await conn.query(
        'SELECT subject_id, subject_code, subject_name, credits, department FROM subjects WHERE subject_code = ? LIMIT 1',
        [sub.code]
      );
      if (existing.length > 0) {
        subjectIdByCode.set(sub.code, existing[0].subject_id);
        summary.subjectsReused += 1;
        console.log(`[REUSE] Subject ${sub.code} — '${existing[0].subject_name}' (${existing[0].credits} cr, subject_id=${existing[0].subject_id})`);
      } else {
        const [ins] = await conn.query(
          'INSERT INTO subjects (subject_code, subject_name, credits, department) VALUES (?, ?, ?, ?)',
          [sub.code, sub.name, sub.credits, sub.department]
        );
        subjectIdByCode.set(sub.code, ins.insertId);
        summary.subjectsCreated += 1;
        console.log(`[CREATE] Subject ${sub.code} — '${sub.name}' (${sub.credits} cr, subject_id=${ins.insertId})`);
      }
    }

    // -------------------------------------------------------------------------
    // 4. Teachers (11 timetable teachers; existing teacher@performance.edu preserved)
    // -------------------------------------------------------------------------
    const teacherIdByCode = new Map();
    for (const tch of TIMETABLE_TEACHERS) {
      const [existingTch] = await conn.query(
        'SELECT teacher_id, user_id, teacher_code, first_name, last_name FROM teachers WHERE teacher_code = ? LIMIT 1',
        [tch.code]
      );
      if (existingTch.length > 0) {
        teacherIdByCode.set(tch.code, existingTch[0].teacher_id);
        summary.teachersReused += 1;
        console.log(`[REUSE] Teacher ${tch.code} — ${existingTch[0].first_name} ${existingTch[0].last_name} (teacher_id=${existingTch[0].teacher_id})`);
        continue;
      }

      // Check if an unlinked Teacher user account already exists with this email
      let userId;
      const [existingUser] = await conn.query(
        'SELECT user_id, role FROM users WHERE email = ? LIMIT 1',
        [tch.email]
      );
      if (existingUser.length > 0) {
        if (existingUser[0].role !== 'Teacher') {
          throw new Error(`Email ${tch.email} belongs to non-Teacher account.`);
        }
        userId = existingUser[0].user_id;
      } else {
        const tempPassword = generateTemporaryPassword();
        const passwordHash = await bcrypt.hash(tempPassword, BCRYPT_SALT_ROUNDS);
        const [uIns] = await conn.query(
          `INSERT INTO users (email, password_hash, role, student_id, is_active, token_version)
           VALUES (?, ?, 'Teacher', NULL, 1, 1)`,
          [tch.email, passwordHash]
        );
        userId = uIns.insertId;
        newlyProvisionedTeachers.push({
          staff_id: tch.code,
          name: `${tch.first_name} ${tch.last_name}`,
          email: tch.email,
          temporary_password: tempPassword
        });
      }

      const [tIns] = await conn.query(
        `INSERT INTO teachers (user_id, teacher_code, first_name, last_name, phone, department, designation)
         VALUES (?, ?, ?, ?, NULL, ?, ?)`,
        [userId, tch.code, tch.first_name, tch.last_name, tch.department, tch.designation]
      );
      teacherIdByCode.set(tch.code, tIns.insertId);
      summary.teachersCreated += 1;
      console.log(`[CREATE] Teacher ${tch.code} — ${tch.first_name} ${tch.last_name} (teacher_id=${tIns.insertId})`);
    }

    // -------------------------------------------------------------------------
    // 5. Course Offerings in Semester III (semester_subjects)
    //    Schema enforces UNIQUE (semester_id, subject_id) with single teacher_id FK.
    //    - CS2304 reuses existing offering (semester_subject_id=389, Prof. Sarah Jenkins)
    //      so existing teacher@performance.edu portal login remains functional.
    //    - Multi-load subjects link Theory (or primary Tutorial) teacher_id and list
    //      co-instructors in faculty_name.
    //    - MM0705, HS2002, HS2001 remain unassigned (teacher_id = NULL) per timetable.
    // -------------------------------------------------------------------------
    const offeringPlan = [
      { code: 'CS2304', teacherCode: null, facultyName: null, reuseOnlyNote: true },
      { code: 'CS2303', teacherCode: '12360', facultyName: 'Vijayendra Sanjay Gaikwad (Th); Punam Gopal Thakare (Lab)' },
      { code: 'CS2305', teacherCode: '11069', facultyName: 'Amol Ashok Bhilare (Th); Sonali Deshmukh, Kirti Korabu (Lab)' },
      { code: 'CS2302', teacherCode: '12320', facultyName: 'Dr. Vinod Vijaykumar Kimbahune (Th); Raghim M Nasri (Lab)' },
      { code: 'CS2306', teacherCode: '12179', facultyName: 'Sanyukta Santosh Deshmukh, Jyoti Hindurao Yadav (Tut)' },
      { code: 'MM0705', teacherCode: null, facultyName: null },
      { code: 'HS2002', teacherCode: null, facultyName: null },
      { code: 'HS2001', teacherCode: null, facultyName: null }
    ];

    const offeringIdByCode = new Map();
    for (const item of offeringPlan) {
      const subjectId = subjectIdByCode.get(item.code);
      const [existingOff] = await conn.query(
        'SELECT semester_subject_id, teacher_id, faculty_name FROM semester_subjects WHERE semester_id = ? AND subject_id = ? LIMIT 1',
        [semesterId, subjectId]
      );
      if (existingOff.length > 0) {
        offeringIdByCode.set(item.code, existingOff[0].semester_subject_id);
        summary.offeringsReused += 1;
        console.log(`[REUSE] Offering ${item.code} (semester_subject_id=${existingOff[0].semester_subject_id}, teacher_id=${existingOff[0].teacher_id})`);
      } else {
        const teacherId = item.teacherCode ? teacherIdByCode.get(item.teacherCode) : null;
        const [offIns] = await conn.query(
          'INSERT INTO semester_subjects (semester_id, subject_id, teacher_id, faculty_name) VALUES (?, ?, ?, ?)',
          [semesterId, subjectId, teacherId, item.facultyName]
        );
        offeringIdByCode.set(item.code, offIns.insertId);
        summary.offeringsCreated += 1;
        console.log(`[CREATE] Offering ${item.code} (semester_subject_id=${offIns.insertId}, teacher_id=${teacherId || 'NULL'})`);
      }
    }

    // -------------------------------------------------------------------------
    // 6. Demo Students + Preserve & Enroll Existing Active Students in Sem III
    // -------------------------------------------------------------------------
    const studentIdByRoll = new Map();
    for (const stu of DEMO_STUDENTS) {
      const [existingStu] = await conn.query(
        'SELECT student_id, roll_number, first_name, last_name, status FROM students WHERE roll_number = ? LIMIT 1',
        [stu.roll_number]
      );
      if (existingStu.length > 0) {
        studentIdByRoll.set(stu.roll_number, existingStu[0].student_id);
        summary.studentsReused += 1;
        console.log(`[REUSE] Student ${stu.roll_number} — ${existingStu[0].first_name} ${existingStu[0].last_name} (student_id=${existingStu[0].student_id})`);
      } else {
        const [stuIns] = await conn.query(
          `INSERT INTO students (roll_number, first_name, last_name, email, phone, date_of_birth, gender, admission_date, status)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [stu.roll_number, stu.first_name, stu.last_name, stu.email, stu.phone, stu.date_of_birth, stu.gender, stu.admission_date, stu.status]
        );
        studentIdByRoll.set(stu.roll_number, stuIns.insertId);
        summary.studentsCreated += 1;
        console.log(`[CREATE] Student ${stu.roll_number} — ${stu.first_name} ${stu.last_name} (student_id=${stuIns.insertId})`);
      }
    }

    // Include existing Active students (e.g. STU-2026-001 and 1262070092) without modifying them
    const [allActiveStudents] = await conn.query(
      "SELECT student_id, roll_number, first_name, last_name FROM students WHERE status = 'Active' ORDER BY student_id ASC"
    );

    const enrollmentIdByRoll = new Map();
    for (const stu of allActiveStudents) {
      studentIdByRoll.set(stu.roll_number, stu.student_id);
      const [existingEnr] = await conn.query(
        'SELECT enrollment_id FROM student_semesters WHERE student_id = ? AND semester_id = ? LIMIT 1',
        [stu.student_id, semesterId]
      );
      if (existingEnr.length > 0) {
        enrollmentIdByRoll.set(stu.roll_number, existingEnr[0].enrollment_id);
        summary.enrollmentsReused += 1;
        console.log(`[REUSE] Enrollment ${stu.roll_number} in Sem III (enrollment_id=${existingEnr[0].enrollment_id})`);
      } else {
        const [enrIns] = await conn.query(
          `INSERT INTO student_semesters (student_id, semester_id, enrollment_date, enrollment_status)
           VALUES (?, ?, '2026-08-24', 'Enrolled')`,
          [stu.student_id, semesterId]
        );
        enrollmentIdByRoll.set(stu.roll_number, enrIns.insertId);
        summary.enrollmentsCreated += 1;
        console.log(`[CREATE] Enrollment ${stu.roll_number} in Sem III (enrollment_id=${enrIns.insertId})`);
      }
    }

    // Helper for idempotent assessment creation
    async function ensureAssessment(subjectCode, spec) {
      const semSubId = offeringIdByCode.get(subjectCode);
      const [existing] = await conn.query(
        'SELECT assessment_id FROM assessments WHERE semester_subject_id = ? AND assessment_name = ? LIMIT 1',
        [semSubId, spec.name]
      );
      if (existing.length > 0) {
        summary.assessmentsReused += 1;
        return existing[0].assessment_id;
      }
      const [ins] = await conn.query(
        `INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks, weightage_percentage, assessment_date)
         VALUES (?, ?, ?, ?, ?, ?)`,
        [semSubId, spec.name, spec.type, spec.max, spec.weightage, spec.date]
      );
      summary.assessmentsCreated += 1;
      return ins.insertId;
    }

    // Helper for idempotent mark creation (grade left NULL per policy)
    async function ensureMark(assessmentId, rollNumber, obtained, remarks) {
      const enrollmentId = enrollmentIdByRoll.get(rollNumber);
      if (!enrollmentId) return;
      const [existing] = await conn.query(
        'SELECT mark_id FROM marks WHERE assessment_id = ? AND enrollment_id = ? LIMIT 1',
        [assessmentId, enrollmentId]
      );
      if (existing.length > 0) {
        summary.marksReused += 1;
        return;
      }
      await conn.query(
        'INSERT INTO marks (assessment_id, enrollment_id, marks_obtained, grade, remarks) VALUES (?, ?, ?, NULL, ?)',
        [assessmentId, enrollmentId, obtained, remarks]
      );
      summary.marksCreated += 1;
    }

    // Helper for idempotent attendance session + records
    async function ensureSession(subjectCode, spec) {
      const semSubId = offeringIdByCode.get(subjectCode);
      const [existing] = await conn.query(
        'SELECT session_id FROM attendance_sessions WHERE semester_subject_id = ? AND session_date = ? AND session_time = ? LIMIT 1',
        [semSubId, spec.date, spec.time]
      );
      let sessionId;
      if (existing.length > 0) {
        sessionId = existing[0].session_id;
        summary.sessionsReused += 1;
      } else {
        const [ins] = await conn.query(
          `INSERT INTO attendance_sessions (semester_subject_id, session_date, session_time, topic_covered, session_type)
           VALUES (?, ?, ?, ?, ?)`,
          [semSubId, spec.date, spec.time, spec.topic, spec.type]
        );
        sessionId = ins.insertId;
        summary.sessionsCreated += 1;
      }

      for (const [roll, status, remarks] of spec.records) {
        const enrollmentId = enrollmentIdByRoll.get(roll);
        if (!enrollmentId) continue;
        const [exRec] = await conn.query(
          'SELECT attendance_id FROM attendance_records WHERE session_id = ? AND enrollment_id = ? LIMIT 1',
          [sessionId, enrollmentId]
        );
        if (exRec.length > 0) {
          summary.attendanceReused += 1;
        } else {
          await conn.query(
            'INSERT INTO attendance_records (session_id, enrollment_id, status, remarks) VALUES (?, ?, ?, ?)',
            [sessionId, enrollmentId, status, remarks]
          );
          summary.attendanceCreated += 1;
        }
      }
    }

    // -------------------------------------------------------------------------
    // 7. Assessments & Marks (High, Average, Low, Verified 0.00, and Pending)
    // -------------------------------------------------------------------------
    // CS2304 (DBMS - Prof. Sarah Jenkins / teacher@performance.edu)
    const dbmsMid = await ensureAssessment('CS2304', {
      name: '[DEMO] Mid-Term Examination', type: 'Exam', max: 50.00, weightage: 40.00, date: '2026-10-12'
    });
    await ensureMark(dbmsMid, 'STU-2026-001', 44.00, '[DEMO] High attainment sample');
    await ensureMark(dbmsMid, '1262070092', 46.50, '[DEMO] High attainment sample');
    await ensureMark(dbmsMid, 'DEMO-SE-001', 45.00, '[DEMO] High score pattern');
    await ensureMark(dbmsMid, 'DEMO-SE-002', 33.00, '[DEMO] Average score pattern');
    await ensureMark(dbmsMid, 'DEMO-SE-003', 14.00, '[DEMO] Low score pattern');

    const dbmsQuiz = await ensureAssessment('CS2304', {
      name: '[DEMO] SQL & Normalization Quiz', type: 'Quiz', max: 20.00, weightage: 20.00, date: '2026-10-28'
    });
    await ensureMark(dbmsQuiz, 'STU-2026-001', 17.00, '[DEMO] High quiz performance');
    await ensureMark(dbmsQuiz, '1262070092', 15.00, '[DEMO] Good SQL query design');
    await ensureMark(dbmsQuiz, 'DEMO-SE-001', 18.50, '[DEMO] High quiz score');
    await ensureMark(dbmsQuiz, 'DEMO-SE-002', 12.00, '[DEMO] Average quiz score');
    await ensureMark(dbmsQuiz, 'DEMO-SE-003', 0.00, '[DEMO] Verified zero score (0.00/20)');

    const dbmsLab = await ensureAssessment('CS2304', {
      name: '[DEMO] DBMS Practical Assignment 1', type: 'Practical', max: 25.00, weightage: 20.00, date: '2026-11-10'
    });
    await ensureMark(dbmsLab, 'STU-2026-001', 21.00, '[DEMO] Completed ER & DDL lab');
    await ensureMark(dbmsLab, '1262070092', 23.00, '[DEMO] Complete schema & triggers lab');
    await ensureMark(dbmsLab, 'DEMO-SE-001', 22.00, '[DEMO] High lab score');
    await ensureMark(dbmsLab, 'DEMO-SE-002', 16.00, '[DEMO] Average lab score');
    await ensureMark(dbmsLab, 'DEMO-SE-003', 8.00, '[DEMO] Low lab score');

    // Pending assessment (0 marks rows)
    await ensureAssessment('CS2304', {
      name: '[DEMO] End-Semester Mini Project', type: 'Project', max: 50.00, weightage: 20.00, date: '2026-12-01'
    });

    // CS2305 (Data Structures-I)
    const dsiTest = await ensureAssessment('CS2305', {
      name: '[DEMO] Unit Test 1: Arrays & Linked Lists', type: 'Exam', max: 30.00, weightage: 50.00, date: '2026-10-08'
    });
    await ensureMark(dsiTest, 'STU-2026-001', 26.00, '[DEMO] High score pattern');
    await ensureMark(dsiTest, '1262070092', 27.00, '[DEMO] High score pattern');
    await ensureMark(dsiTest, 'DEMO-SE-001', 25.00, '[DEMO] High score pattern');
    await ensureMark(dsiTest, 'DEMO-SE-002', 19.00, '[DEMO] Average score pattern');
    await ensureMark(dsiTest, 'DEMO-SE-003', 9.00, '[DEMO] Low score pattern');

    await ensureAssessment('CS2305', {
      name: '[DEMO] Trees & Graphs Lab Evaluation', type: 'Practical', max: 25.00, weightage: 50.00, date: '2026-11-26'
    });

    // CS2303 (OOP)
    const oopMid = await ensureAssessment('CS2303', {
      name: '[DEMO] OOP Mid-Sem Test', type: 'Exam', max: 40.00, weightage: 60.00, date: '2026-10-15'
    });
    await ensureMark(oopMid, 'STU-2026-001', 31.00, '[DEMO] Good OOP concepts');
    await ensureMark(oopMid, '1262070092', 35.00, '[DEMO] Strong OOP design');
    await ensureMark(oopMid, 'DEMO-SE-001', 36.00, '[DEMO] High score pattern');
    await ensureMark(oopMid, 'DEMO-SE-002', 24.00, '[DEMO] Average score pattern');
    await ensureMark(oopMid, 'DEMO-SE-003', 12.00, '[DEMO] Low score pattern');

    // -------------------------------------------------------------------------
    // 8. Attendance Sessions & Records (Present, Late, Absent, Excused)
    // -------------------------------------------------------------------------
    await ensureSession('CS2304', {
      date: '2026-10-05', time: '09:00:00', type: 'Lecture', topic: '[DEMO] ER Modeling & Relational Algebra',
      records: [
        ['STU-2026-001', 'Present', '[DEMO] On time'],
        ['1262070092', 'Present', '[DEMO] On time'],
        ['DEMO-SE-001', 'Present', '[DEMO] On time'],
        ['DEMO-SE-002', 'Present', '[DEMO] On time'],
        ['DEMO-SE-003', 'Absent', '[DEMO] Unexcused absence']
      ]
    });

    await ensureSession('CS2304', {
      date: '2026-10-14', time: '11:00:00', type: 'Lab', topic: '[DEMO] SQL Joins & Subqueries Lab',
      records: [
        ['STU-2026-001', 'Present', '[DEMO] Lab completed'],
        ['1262070092', 'Present', '[DEMO] Lab completed'],
        ['DEMO-SE-001', 'Present', '[DEMO] Lab completed'],
        ['DEMO-SE-002', 'Late', '[DEMO] Arrived 15 mins late'],
        ['DEMO-SE-003', 'Late', '[DEMO] Arrived 20 mins late']
      ]
    });

    await ensureSession('CS2304', {
      date: '2026-11-02', time: '09:00:00', type: 'Lecture', topic: '[DEMO] Transactions & Concurrency Control',
      records: [
        ['STU-2026-001', 'Late', '[DEMO] Arrived 10 mins late'],
        ['1262070092', 'Present', '[DEMO] On time'],
        ['DEMO-SE-001', 'Present', '[DEMO] On time'],
        ['DEMO-SE-002', 'Absent', '[DEMO] Absent'],
        ['DEMO-SE-003', 'Absent', '[DEMO] Absent']
      ]
    });

    await ensureSession('CS2304', {
      date: '2026-11-18', time: '11:00:00', type: 'Lab', topic: '[DEMO] Indexing & B+ Trees Practical',
      records: [
        ['STU-2026-001', 'Excused', '[DEMO] Approved hackathon duty leave'],
        ['1262070092', 'Late', '[DEMO] Arrived 10 mins late'],
        ['DEMO-SE-001', 'Present', '[DEMO] Lab completed'],
        ['DEMO-SE-002', 'Excused', '[DEMO] Medical certificate submitted'],
        ['DEMO-SE-003', 'Absent', '[DEMO] Absent']
      ]
    });

    await ensureSession('CS2305', {
      date: '2026-10-06', time: '10:00:00', type: 'Lecture', topic: '[DEMO] Stacks, Queues & Applications',
      records: [
        ['STU-2026-001', 'Present', '[DEMO] On time'],
        ['1262070092', 'Present', '[DEMO] On time'],
        ['DEMO-SE-001', 'Present', '[DEMO] On time'],
        ['DEMO-SE-002', 'Present', '[DEMO] On time'],
        ['DEMO-SE-003', 'Absent', '[DEMO] Absent']
      ]
    });

    await ensureSession('CS2305', {
      date: '2026-11-04', time: '14:00:00', type: 'Lab', topic: '[DEMO] Binary Search Tree Implementation',
      records: [
        ['STU-2026-001', 'Present', '[DEMO] Lab completed'],
        ['1262070092', 'Excused', '[DEMO] Approved technical workshop'],
        ['DEMO-SE-001', 'Late', '[DEMO] Arrived late'],
        ['DEMO-SE-002', 'Absent', '[DEMO] Absent'],
        ['DEMO-SE-003', 'Absent', '[DEMO] Absent']
      ]
    });

    await ensureSession('CS2303', {
      date: '2026-10-09', time: '10:00:00', type: 'Lecture', topic: '[DEMO] Inheritance & Polymorphism',
      records: [
        ['STU-2026-001', 'Present', '[DEMO] On time'],
        ['1262070092', 'Present', '[DEMO] On time'],
        ['DEMO-SE-001', 'Present', '[DEMO] On time'],
        ['DEMO-SE-002', 'Late', '[DEMO] Arrived late'],
        ['DEMO-SE-003', 'Absent', '[DEMO] Absent']
      ]
    });

    await ensureSession('CS2303', {
      date: '2026-11-06', time: '14:00:00', type: 'Lab', topic: '[DEMO] Exception Handling & Generics',
      records: [
        ['STU-2026-001', 'Absent', '[DEMO] Absent'],
        ['1262070092', 'Present', '[DEMO] Lab completed'],
        ['DEMO-SE-001', 'Present', '[DEMO] Lab completed'],
        ['DEMO-SE-002', 'Present', '[DEMO] Lab completed'],
        ['DEMO-SE-003', 'Excused', '[DEMO] Medical excuse']
      ]
    });

    await conn.commit();

    // Persist newly provisioned demo teacher credentials ONLY to gitignored local file
    if (newlyProvisionedTeachers.length > 0) {
      const credsDoc = loadExistingCredentialsFile();
      const existingByCode = new Map((credsDoc.provisioned_teachers || []).map(t => [t.staff_id, t]));
      for (const item of newlyProvisionedTeachers) {
        existingByCode.set(item.staff_id, item);
      }
      credsDoc.updated_at = new Date().toISOString();
      credsDoc.provisioned_teachers = Array.from(existingByCode.values());
      fs.writeFileSync(CREDENTIALS_FILE, JSON.stringify(credsDoc, null, 2), { encoding: 'utf8', mode: 0o600 });
      console.log(`\n[SECURITY] Wrote ${newlyProvisionedTeachers.length} new demo teacher credential(s) to gitignored local file: demo-credentials.local.json`);
    }

    console.log('\n--- Summary ---');
    console.log(JSON.stringify(summary, null, 2));
    console.log('\n[✓] Demonstration dataset seeding completed cleanly.');
  } catch (error) {
    await conn.rollback().catch(() => {});
    console.error('[ERROR] Seeding failed:', error.message);
    process.exitCode = 1;
  } finally {
    conn.release();
    await pool.end();
  }
}

seedDemoData();
