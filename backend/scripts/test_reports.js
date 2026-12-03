/**
 * End-to-End Automated API & Browser QA Test Suite
 * Module: Phase 7.5 - Unified Reports & Analytics Module
 * Student Academic Performance Analyzer
 *
 * Covers all 20 required test areas + responsive Chrome DevTools QA & screenshots (114-124):
 *  1-4.   Admin Overview, Academic Performance, Attendance & Enrollment Reports
 *  5-6.   Teacher assigned-offering reports & unauthorized offering/student/enrollment 403
 *  7-8.   Student personal reports & peer IDOR / offering / enrollment 403
 *  9-10.  Filter validation (400) & multi-filter combinations
 *  11.    Empty datasets (NULL metrics, "Not Evaluated", browser empty state)
 *  12-14. Pending vs 0.00 marks, Excused attendance exclusion, 0 evaluated = Not Evaluated
 *  15.    Configurable attendance threshold (Admin PUT /api/reports/settings + query override + restore)
 *  16-17. Real PDF & Excel binary export verification (headers, ExcelJS parse, auth 403)
 *  18-19. Invalid/expired JWT (401) & SQL injection attempts in filters
 *  20.    Pagination & large-result slice verification
 *  21.    Browser UI, Detail Modal, Download triggers, 1366px/768px/390px responsive QA & 0 console errors
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const ExcelJS = require('exceljs');
const { pool } = require('../config/db');
const { hashPassword, generateToken } = require('../utils/authUtils');

const SCREENSHOT_DIR = process.env.QA_SCREENSHOT_DIR || 'C:\\Users\\Admin\\.gemini\\antigravity-cli\\brain\\bc77d9c0-bcde-4cba-9b2b-34e21cd75e2d\\screenshots';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE_URL = 'http://127.0.0.1:5000';
const DEBUG_PORT = 9237;

async function ensureServerRunning() {
  try {
    const res = await fetch(`${BASE_URL}/api/health`);
    if (res.ok) return null;
  } catch (e) {}

  const serverProc = spawn('node', [path.join(__dirname, '../server.js')], {
    cwd: path.join(__dirname, '../..'),
    stdio: 'ignore'
  });

  for (let i = 0; i < 30; i++) {
    try {
      const res = await fetch(`${BASE_URL}/api/health`);
      if (res.ok) return serverProc;
    } catch (e) {}
    await delay(250);
  }
  serverProc.kill('SIGKILL');
  throw new Error('Backend server failed to start on port 5000.');
}

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.msgId = 0;
    this.pending = new Map();
    this.consoleErrors = [];
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = err => reject(err);
      this.ws.onmessage = event => {
        const msg = JSON.parse(event.data);
        if (msg.method === 'Runtime.consoleAPICalled' && msg.params?.type === 'error') {
          this.consoleErrors.push(msg.params.args?.map(a => a.value || a.description).join(' '));
        }
        if (msg.method === 'Runtime.exceptionThrown') {
          this.consoleErrors.push(msg.params?.exceptionDetails?.text || 'Uncaught exception');
        }
        if (msg.id && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) reject(new Error(msg.error.message));
          else resolve(msg.result);
        }
      };
    });
  }

  send(method, params = {}) {
    return new Promise((resolve, reject) => {
      const id = ++this.msgId;
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async eval(expr) {
    const res = await this.send('Runtime.evaluate', {
      expression: expr,
      returnByValue: true,
      awaitPromise: true
    });
    if (res.exceptionDetails) {
      console.error('[EVAL_EXCEPTION]', expr.substring(0, 120), res.exceptionDetails.exception?.description || res.exceptionDetails.text);
    }
    return res.result?.value;
  }

  async setViewport(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: 1,
      mobile: width < 600
    });
    await delay(350);
  }

  async captureScreenshot(filename) {
    const res = await this.send('Page.captureScreenshot', { format: 'png' });
    const buffer = Buffer.from(res.data, 'base64');
    const fullPath = path.join(SCREENSHOT_DIR, filename);
    fs.writeFileSync(fullPath, buffer);
    console.log(`  [SCREENSHOT] Saved: ${filename} (${buffer.length} bytes)`);
    return fullPath;
  }

  async waitForPath(expectedPath, timeoutMs = 10000) {
    const startTime = Date.now();
    while (Date.now() - startTime < timeoutMs) {
      try {
        const curPath = await this.eval('window.location.pathname');
        if (curPath === expectedPath) return true;
      } catch (e) {}
      await delay(250);
    }
    const finalPath = await this.eval('window.location.pathname').catch(() => 'unknown');
    throw new Error(`Timed out waiting for path "${expectedPath}". Current path is "${finalPath}".`);
  }

  async waitUntil(expr, timeoutMs = 8000) {
    const startTime = Date.now();
    while (Date.now() - startTime < timeoutMs) {
      try {
        if (await this.eval(expr)) return true;
      } catch (e) {}
      await delay(150);
    }
    throw new Error(`Timed out waiting for condition: ${expr}`);
  }

  close() {
    if (this.ws) this.ws.close();
  }
}

async function apiFetch(endpoint, token, method = 'GET', body = null) {
  const headers = {};
  if (token) headers['Authorization'] = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${BASE_URL}${endpoint}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined
  });
  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    return { status: res.status, headers: res.headers, data: await res.json() };
  }
  const arrBuf = await res.arrayBuffer();
  return { status: res.status, headers: res.headers, buffer: Buffer.from(arrBuf) };
}

async function cleanupReportsFixtures() {
  await pool.query(`DELETE FROM attendance_records WHERE remarks LIKE 'QA-REP-%'`).catch(() => {});
  await pool.query(`
    DELETE ar FROM attendance_records ar
    JOIN attendance_sessions ats ON ar.session_id = ats.session_id
    JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
    JOIN semesters sem ON ss.semester_id = sem.semester_id
    WHERE sem.term_name LIKE 'QA-REP%' OR ats.topic_covered LIKE 'QA-REP-%'
  `).catch(() => {});
  await pool.query(`DELETE FROM attendance_sessions WHERE topic_covered LIKE 'QA-REP-%'`).catch(() => {});
  await pool.query(`
    DELETE ats FROM attendance_sessions ats
    JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
    JOIN semesters sem ON ss.semester_id = sem.semester_id
    WHERE sem.term_name LIKE 'QA-REP%'
  `).catch(() => {});
  await pool.query(`DELETE FROM marks WHERE remarks LIKE 'QA-REP-%'`).catch(() => {});
  await pool.query(`
    DELETE m FROM marks m
    JOIN assessments a ON m.assessment_id = a.assessment_id
    WHERE a.assessment_name LIKE 'QA-REP-%'
  `).catch(() => {});
  await pool.query(`DELETE FROM assessments WHERE assessment_name LIKE 'QA-REP-%'`).catch(() => {});
  await pool.query(`
    DELETE a FROM assessments a
    JOIN semester_subjects ss ON a.semester_subject_id = ss.semester_subject_id
    JOIN semesters sem ON ss.semester_id = sem.semester_id
    WHERE sem.term_name LIKE 'QA-REP%'
  `).catch(() => {});
  await pool.query(`
    DELETE ss FROM semester_subjects ss
    JOIN semesters sem ON ss.semester_id = sem.semester_id
    WHERE sem.term_name LIKE 'QA-REP%'
  `).catch(() => {});
  await pool.query(`
    DELETE ss FROM semester_subjects ss
    JOIN subjects sub ON ss.subject_id = sub.subject_id
    WHERE sub.subject_code LIKE 'QA-REP-%'
  `).catch(() => {});
  await pool.query(`
    DELETE enr FROM student_semesters enr
    JOIN semesters sem ON enr.semester_id = sem.semester_id
    WHERE sem.term_name LIKE 'QA-REP%'
  `).catch(() => {});
  await pool.query(`
    DELETE enr FROM student_semesters enr
    JOIN students stu ON enr.student_id = stu.student_id
    WHERE stu.roll_number LIKE 'QA-REP-%'
  `).catch(() => {});
  await pool.query(`DELETE FROM students WHERE roll_number LIKE 'QA-REP-%'`).catch(() => {});
  await pool.query(`DELETE FROM subjects WHERE subject_code LIKE 'QA-REP-%'`).catch(() => {});
  await pool.query(`DELETE FROM teachers WHERE teacher_code LIKE 'QA-REP-%'`).catch(() => {});
  await pool.query(`DELETE FROM users WHERE email LIKE 'qa.rep.%'`).catch(() => {});
  await pool.query(`DELETE FROM semesters WHERE term_name LIKE 'QA-REP%'`).catch(() => {});
  await pool.query(`DELETE FROM academic_years WHERE year_name LIKE 'QA-REP-%'`).catch(() => {});
}

async function seedReportsFixtures(seedStudentId, seedTeacherId) {
  const created = {
    yearIds: [], semIds: [], subIds: [], offIds: [],
    stuIds: [], userIds: [], tchIds: [], enrIds: [],
    assIds: [], markIds: [], sessIds: [], attIds: []
  };

  // Academic Year
  const [ayRes] = await pool.query(
    `INSERT INTO academic_years (year_name, start_date, end_date) VALUES ('QA-REP-2026', '2026-01-01', '2027-06-30')`
  );
  created.yearIds.push(ayRes.insertId);

  // Sem 1 (Seed Student & Peer Student), Sem 2 (Empty Semester for empty filter check)
  const [sem1Res] = await pool.query(
    `INSERT INTO semesters (academic_year_id, semester_number, term_name, start_date, end_date)
     VALUES (?, 1, 'QA-REP Fall 2026', '2026-07-01', '2026-12-31')`,
    [ayRes.insertId]
  );
  const [sem2Res] = await pool.query(
    `INSERT INTO semesters (academic_year_id, semester_number, term_name, start_date, end_date)
     VALUES (?, 2, 'QA-REP Empty Sem', '2027-01-01', '2027-05-31')`,
    [ayRes.insertId]
  );
  created.semIds.push(sem1Res.insertId, sem2Res.insertId);

  // Second Teacher (to verify Teacher A cannot access Teacher B offering)
  const pwHash = await hashPassword('QaRepPass@2026');
  const [uTch2] = await pool.query(
    `INSERT INTO users (email, password_hash, role, is_active, token_version)
     VALUES ('qa.rep.teacher2@test.edu', ?, 'Teacher', 1, 1)`,
    [pwHash]
  );
  created.userIds.push(uTch2.insertId);
  const [tch2] = await pool.query(
    `INSERT INTO teachers (user_id, teacher_code, first_name, last_name, department, designation)
     VALUES (?, 'QA-REP-T2', 'Grace', 'Hopper', 'Mathematics', 'Professor')`,
    [uTch2.insertId]
  );
  created.tchIds.push(tch2.insertId);

  // Peer Student + Inactive Graduated Student + Unrelated Student
  const [peerStu] = await pool.query(
    `INSERT INTO students (roll_number, first_name, last_name, email, gender, admission_date, status)
     VALUES ('QA-REP-S2', 'Peer', 'Scholar', 'qa.rep.peer@test.edu', 'Female', '2026-07-01', 'Active')`
  );
  const [gradStu] = await pool.query(
    `INSERT INTO students (roll_number, first_name, last_name, email, gender, admission_date, status)
     VALUES ('QA-REP-S3', 'Grad', 'Alumni', 'qa.rep.grad@test.edu', 'Male', '2023-07-01', 'Graduated')`
  );
  created.stuIds.push(peerStu.insertId, gradStu.insertId);

  // Subjects
  const [sub1] = await pool.query(
    `INSERT INTO subjects (subject_code, subject_name, credits, department)
     VALUES ('QA-REP-101', 'Algorithms Analysis', 4.0, 'Computer Science')`
  );
  const [sub2] = await pool.query(
    `INSERT INTO subjects (subject_code, subject_name, credits, department)
     VALUES ('QA-REP-102', 'Operating Systems', 3.0, 'Computer Science')`
  );
  const [subT2] = await pool.query(
    `INSERT INTO subjects (subject_code, subject_name, credits, department)
     VALUES ('QA-REP-201', 'Linear Algebra Sec2', 4.0, 'Mathematics')`
  );
  created.subIds.push(sub1.insertId, sub2.insertId, subT2.insertId);

  // Offerings: off1 & off2 -> seedTeacher, offT2 -> tch2 (in sem2 so seedTeacher doesn't teach peer in sem2 if peer only in sem2? Wait: put peer in sem1 & gradStu in sem2!)
  const [off1] = await pool.query(
    `INSERT INTO semester_subjects (semester_id, subject_id, teacher_id, faculty_name)
     VALUES (?, ?, ?, 'Prof. Seed Faculty')`,
    [sem1Res.insertId, sub1.insertId, seedTeacherId]
  );
  const [off2] = await pool.query(
    `INSERT INTO semester_subjects (semester_id, subject_id, teacher_id, faculty_name)
     VALUES (?, ?, ?, 'Prof. Seed Faculty')`,
    [sem1Res.insertId, sub2.insertId, seedTeacherId]
  );
  const [offT2] = await pool.query(
    `INSERT INTO semester_subjects (semester_id, subject_id, teacher_id, faculty_name)
     VALUES (?, ?, ?, 'Prof. Grace Hopper')`,
    [sem2Res.insertId, subT2.insertId, tch2.insertId]
  );
  created.offIds.push(off1.insertId, off2.insertId, offT2.insertId);

  // Enrollments: Seed Student & Peer in Sem 1; Grad Student in Sem 2 (unrelated to seedTeacher)
  const [enrSeed] = await pool.query(
    `INSERT INTO student_semesters (student_id, semester_id, enrollment_date, enrollment_status)
     VALUES (?, ?, '2026-07-05', 'Enrolled')`,
    [seedStudentId, sem1Res.insertId]
  );
  const [enrPeer] = await pool.query(
    `INSERT INTO student_semesters (student_id, semester_id, enrollment_date, enrollment_status)
     VALUES (?, ?, '2026-07-05', 'Enrolled')`,
    [peerStu.insertId, sem1Res.insertId]
  );
  const [enrGrad] = await pool.query(
    `INSERT INTO student_semesters (student_id, semester_id, enrollment_date, enrollment_status)
     VALUES (?, ?, '2027-01-05', 'Completed')`,
    [gradStu.insertId, sem2Res.insertId]
  );
  created.enrIds.push(enrSeed.insertId, enrPeer.insertId, enrGrad.insertId);

  // Assessments:
  // off1: assZero (20), assMid (50), assPend (100)
  // off2: assOs (40)
  // offT2: assT2 (100)
  // Plus 20 extra assessments on off2 for pagination test (> 25 detailed records!)
  const [assZero] = await pool.query(
    `INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks, weightage_percentage, assessment_date)
     VALUES (?, 'QA-REP-Quiz Zero', 'Quiz', 20.00, 20.00, '2026-08-10')`,
    [off1.insertId]
  );
  const [assMid] = await pool.query(
    `INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks, weightage_percentage, assessment_date)
     VALUES (?, 'QA-REP-Midterm', 'Exam', 50.00, 40.00, '2026-09-15')`,
    [off1.insertId]
  );
  const [assPend] = await pool.query(
    `INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks, weightage_percentage, assessment_date)
     VALUES (?, 'QA-REP-Final Pending', 'Exam', 100.00, 40.00, '2026-12-05')`,
    [off1.insertId]
  );
  const [assOs] = await pool.query(
    `INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks, weightage_percentage, assessment_date)
     VALUES (?, 'QA-REP-OS Lab', 'Practical', 40.00, 100.00, '2026-09-20')`,
    [off2.insertId]
  );
  const [assT2] = await pool.query(
    `INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks, weightage_percentage, assessment_date)
     VALUES (?, 'QA-REP-T2 Exam', 'Exam', 100.00, 100.00, '2027-02-15')`,
    [offT2.insertId]
  );
  created.assIds.push(assZero.insertId, assMid.insertId, assPend.insertId, assOs.insertId, assT2.insertId);

  // Add 15 extra graded assessments on off2 so pagination (limit=10) spans multiple pages
  for (let i = 1; i <= 15; i++) {
    const day = String(i).padStart(2, '0');
    const [extraAss] = await pool.query(
      `INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks, weightage_percentage, assessment_date)
       VALUES (?, ?, 'Assignment', 10.00, 5.00, ?)`,
      [off2.insertId, `QA-REP-Drill-${day}`, `2026-10-${day}`]
    );
    created.assIds.push(extraAss.insertId);
    const [mSeed] = await pool.query(
      `INSERT INTO marks (assessment_id, enrollment_id, marks_obtained, remarks) VALUES (?, ?, 8.00, 'QA-REP-drill')`,
      [extraAss.insertId, enrSeed.insertId]
    );
    created.markIds.push(mSeed.insertId);
  }

  // Marks: Seed Student -> 0/20 (Quiz Zero), 40/50 (Midterm), Pending (Final), 32/40 (OS Lab), + 15x(8/10)
  // Peer Student -> 18/20 (Quiz Zero), 45/50 (Midterm)
  // Grad Student -> 95/100 (T2 Exam)
  const markInserts = [
    [assZero.insertId, enrSeed.insertId, 0.00, null, 'QA-REP-zero'],
    [assMid.insertId, enrSeed.insertId, 40.00, 'A', 'QA-REP-mid'],
    [assOs.insertId, enrSeed.insertId, 32.00, null, 'QA-REP-os'],
    [assZero.insertId, enrPeer.insertId, 18.00, null, 'QA-REP-peer1'],
    [assMid.insertId, enrPeer.insertId, 45.00, 'A+', 'QA-REP-peer2'],
    [assT2.insertId, enrGrad.insertId, 95.00, 'S', 'QA-REP-t2']
  ];
  for (const [aid, eid, score, grade, rem] of markInserts) {
    const [mr] = await pool.query(
      `INSERT INTO marks (assessment_id, enrollment_id, marks_obtained, grade, remarks) VALUES (?, ?, ?, ?, ?)`,
      [aid, eid, score, grade, rem]
    );
    created.markIds.push(mr.insertId);
  }

  // Attendance sessions:
  // off1: 4 sessions -> Seed Student: Present, Late, Absent, Present => 3/4 = 75.00%
  //                   Peer Student: Present, Absent, Absent, Absent => 1/4 = 25.00%
  // off2: 1 session  -> Seed Student: Excused => 0 evaluated => Not Evaluated!
  // offT2: 1 session -> Grad Student: Present
  const sessSpecs = [
    [off1.insertId, '2026-08-01', '09:00:00', 'QA-REP-Algo-1', 'Lecture'],
    [off1.insertId, '2026-08-03', '09:00:00', 'QA-REP-Algo-2', 'Lecture'],
    [off1.insertId, '2026-08-05', '09:00:00', 'QA-REP-Algo-3', 'Lab'],
    [off1.insertId, '2026-08-07', '09:00:00', 'QA-REP-Algo-4', 'Tutorial'],
    [off2.insertId, '2026-08-08', '11:00:00', 'QA-REP-OS-1', 'Lecture'],
    [offT2.insertId, '2027-02-01', '10:00:00', 'QA-REP-T2-1', 'Lecture']
  ];
  const sessIds = [];
  for (const [oid, dt, tm, top, tp] of sessSpecs) {
    const [sr] = await pool.query(
      `INSERT INTO attendance_sessions (semester_subject_id, session_date, session_time, topic_covered, session_type)
       VALUES (?, ?, ?, ?, ?)`,
      [oid, dt, tm, top, tp]
    );
    sessIds.push(sr.insertId);
    created.sessIds.push(sr.insertId);
  }

  const attSpecs = [
    [sessIds[0], enrSeed.insertId, 'Present', 'QA-REP-1'],
    [sessIds[1], enrSeed.insertId, 'Late', 'QA-REP-2'],
    [sessIds[2], enrSeed.insertId, 'Absent', 'QA-REP-3'],
    [sessIds[3], enrSeed.insertId, 'Present', 'QA-REP-4'],
    [sessIds[4], enrSeed.insertId, 'Excused', 'QA-REP-exc'],
    [sessIds[0], enrPeer.insertId, 'Present', 'QA-REP-p1'],
    [sessIds[1], enrPeer.insertId, 'Absent', 'QA-REP-p2'],
    [sessIds[2], enrPeer.insertId, 'Absent', 'QA-REP-p3'],
    [sessIds[3], enrPeer.insertId, 'Absent', 'QA-REP-p4'],
    [sessIds[5], enrGrad.insertId, 'Present', 'QA-REP-g1']
  ];
  for (const [sid, eid, st, rem] of attSpecs) {
    const [ar] = await pool.query(
      `INSERT INTO attendance_records (session_id, enrollment_id, status, remarks) VALUES (?, ?, ?, ?)`,
      [sid, eid, st, rem]
    );
    created.attIds.push(ar.insertId);
  }

  return {
    created,
    ids: {
      ayId: ayRes.insertId,
      sem1Id: sem1Res.insertId,
      sem2Id: sem2Res.insertId,
      off1Id: off1.insertId,
      off2Id: off2.insertId,
      offT2Id: offT2.insertId,
      sub1Id: sub1.insertId,
      sub2Id: sub2.insertId,
      assZeroId: assZero.insertId,
      assMidId: assMid.insertId,
      assPendId: assPend.insertId,
      assT2Id: assT2.insertId,
      seedStuId: seedStudentId,
      peerStuId: peerStu.insertId,
      gradStuId: gradStu.insertId,
      tch2Id: tch2.insertId
    }
  };
}

async function runTests() {
  console.log('\n===============================================================');
  console.log(' STARTING PHASE 7.5 E2E QA: UNIFIED REPORTS & ANALYTICS MODULE');
  console.log('===============================================================\n');

  if (!fs.existsSync(SCREENSHOT_DIR)) fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  const tempProfile = `C:\\temp\\chrome_qa_reports_${Date.now()}`;
  fs.mkdirSync(tempProfile, { recursive: true });

  const chromeProc = spawn(CHROME_PATH, [
    '--headless=new',
    '--disable-gpu',
    '--no-sandbox',
    `--remote-debugging-port=${DEBUG_PORT}`,
    `--user-data-dir=${tempProfile}`,
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-extensions',
    '--window-size=1440,900',
    'about:blank'
  ], { stdio: 'ignore' });

  let cdp = null;
  let serverProc = null;
  let fixtures = null;
  let originalThreshold = '75.00';

  try {
    serverProc = await ensureServerRunning();
    await cleanupReportsFixtures();

    const [[thrRow]] = await pool.query(
      `SELECT setting_value FROM system_settings WHERE setting_key = 'attendance_threshold_percentage' LIMIT 1`
    );
    if (thrRow) originalThreshold = thrRow.setting_value;

    const [[adminUser]] = await pool.query(`SELECT user_id, email, role, token_version FROM users WHERE email = 'admin@performance.edu' LIMIT 1`);
    const [[teacherUser]] = await pool.query(
      `SELECT u.user_id, u.email, u.role, u.token_version, t.teacher_id
       FROM users u JOIN teachers t ON u.user_id = t.user_id
       WHERE u.email = 'teacher@performance.edu' LIMIT 1`
    );
    const [[studentUser]] = await pool.query(
      `SELECT user_id, email, role, student_id, token_version FROM users WHERE email = 'student@performance.edu' LIMIT 1`
    );
    assert(adminUser && teacherUser && studentUser, 'Seed Admin, Teacher, and Student users must exist');

    const adminToken = generateToken({ user_id: adminUser.user_id, role: 'Admin', token_version: adminUser.token_version });
    const teacherToken = generateToken({ user_id: teacherUser.user_id, role: 'Teacher', token_version: teacherUser.token_version });
    const studentToken = generateToken({ user_id: studentUser.user_id, role: 'Student', token_version: studentUser.token_version });

    // =========================================================================
    // TEST 1: Empty Database State Verification (Before Seeding Fixtures)
    // =========================================================================
    console.log('--- TEST 1: Empty Dataset Verification ---');
    const emptyOv = await apiFetch('/api/reports/overview', adminToken);
    assert(emptyOv.status === 200, `Expected 200 on empty overview, got ${emptyOv.status}`);
    assert(emptyOv.data.data.kpis.overall_marks_percentage === null, 'Empty marks must return null');
    assert(emptyOv.data.data.kpis.attendance.attendance_percentage === null, 'Empty attendance must return null');
    assert(emptyOv.data.data.kpis.attendance.eligibility_status === 'Not Evaluated', 'Empty attendance must be Not Evaluated');

    const emptyAcad = await apiFetch('/api/reports/academic-performance', studentToken);
    assert(emptyAcad.status === 200 && emptyAcad.data.data.summary.highest_percentage === null && emptyAcad.data.data.summary.lowest_percentage === null,
      'Empty academic performance must return null highest/lowest percentages');
    console.log('  [PASS #1] Empty dataset returns null metrics and "Not Evaluated"');

    // =========================================================================
    // SEED CONTROLLED FIXTURES
    // =========================================================================
    fixtures = await seedReportsFixtures(studentUser.student_id, teacherUser.teacher_id);

    // =========================================================================
    // TEST 2: Admin Reports (Overview, Academic Performance, Attendance, Enrollment)
    // =========================================================================
    console.log('\n--- TEST 2: Admin Overview, Academic, Attendance & Enrollment Reports ---');
    const admOv = await apiFetch(`/api/reports/overview?academic_year_id=${fixtures.ids.ayId}`, adminToken);
    assert(admOv.status === 200, 'Admin overview should succeed');
    assert(admOv.data.data.kpis.total_students === 3, `Expected 3 total students, got ${admOv.data.data.kpis.total_students}`);
    assert(admOv.data.data.kpis.active_students === 2, `Expected 2 active students, got ${admOv.data.data.kpis.active_students}`);
    assert(admOv.data.data.kpis.assessments_evaluated === 21, `Expected 21 graded evaluations, got ${admOv.data.data.kpis.assessments_evaluated}`);
    assert(admOv.data.data.kpis.assessments_pending === 18, `Expected 18 pending evaluations (Seed Final, Peer Final, Peer OS Lab + 15 Peer Drills), got ${admOv.data.data.kpis.assessments_pending}`);

    const admAcad = await apiFetch(`/api/reports/academic-performance?academic_year_id=${fixtures.ids.ayId}&limit=10&page=1`, adminToken);
    assert(admAcad.status === 200);
    // Total marks obtained across all 21 graded rows: 0 + 40 + 32 + 120 + 18 + 45 + 95 = 350; max = 20+50+40+150+20+50+100 = 430 -> 81.40%
    assert(admAcad.data.data.summary.total_marks_obtained === 350, `Expected 350 total obtained, got ${admAcad.data.data.summary.total_marks_obtained}`);
    assert(admAcad.data.data.summary.total_max_marks_evaluated === 430, `Expected 430 max evaluated, got ${admAcad.data.data.summary.total_max_marks_evaluated}`);
    assert(admAcad.data.data.summary.lowest_percentage === 0, `Expected lowest_percentage 0 (from verified 0.00 mark), got ${admAcad.data.data.summary.lowest_percentage}`);
    assert(admAcad.data.data.summary.highest_percentage === 95, `Expected highest_percentage 95, got ${admAcad.data.data.summary.highest_percentage}`);
    assert(admAcad.data.data.detailed_records.length === 10 && admAcad.data.data.pagination.total === 39 && admAcad.data.data.pagination.totalPages === 4,
      `Expected page 1 of 4 (39 total rows), got ${admAcad.data.data.detailed_records.length} / ${admAcad.data.data.pagination.total}`);

    const admPage2 = await apiFetch(`/api/reports/academic-performance?academic_year_id=${fixtures.ids.ayId}&limit=10&page=2`, adminToken);
    assert(admPage2.status === 200 && admPage2.data.data.detailed_records.length === 10, 'Page 2 should return 10 rows');

    const admAtt = await apiFetch(`/api/reports/attendance?academic_year_id=${fixtures.ids.ayId}`, adminToken);
    assert(admAtt.status === 200);
    // Evaluated across all 3 students: Seed off1 (3/4), Peer off1 (1/4), Seed off2 (0/0 Excused), Grad offT2 (1/1) => Attended=5, Evaluated=9 => 55.56%
    assert(admAtt.data.data.summary.attended_count === 5 && admAtt.data.data.summary.evaluated_count === 9 && admAtt.data.data.summary.excused_count === 1,
      `Expected 5/9 attended (1 excused), got ${admAtt.data.data.summary.attended_count}/${admAtt.data.data.summary.evaluated_count}`);
    assert(admAtt.data.data.low_attendance_students.length === 1 && admAtt.data.data.low_attendance_students[0].roll_number === 'QA-REP-S2',
      'At 75% threshold, only Peer (25%) is below 75%; Seed (75.00%) is Eligible; Seed off2 (Not Evaluated) is excluded');

    const admEnr = await apiFetch(`/api/reports/enrollment?academic_year_id=${fixtures.ids.ayId}`, adminToken);
    assert(admEnr.status === 200);
    assert(admEnr.data.data.summary.total_enrollments === 3 && admEnr.data.data.summary.total_offerings === 3,
      'Enrollment report should show exact unique counts (3 enrollments, 3 offerings)');
    console.log('  [PASS #2] Admin Overview, Academic, Attendance, Enrollment & Pagination verified');

    // =========================================================================
    // TEST 3: Configurable Threshold Update & Query Override
    // =========================================================================
    console.log('\n--- TEST 3: Configurable Attendance Threshold ---');
    const setRes = await apiFetch('/api/reports/settings', adminToken, 'PUT', { attendance_threshold_percentage: 80 });
    assert(setRes.status === 200 && setRes.data.data.attendance_threshold_percentage === 80, 'Threshold update to 80% should succeed');

    const admAtt80 = await apiFetch(`/api/reports/attendance?academic_year_id=${fixtures.ids.ayId}`, adminToken);
    assert(admAtt80.data.data.low_attendance_students.length === 2,
      `At 80% threshold, both Seed (75%) and Peer (25%) should be flagged, got ${admAtt80.data.data.low_attendance_students.length}`);

    const overrideAtt60 = await apiFetch(`/api/reports/attendance?academic_year_id=${fixtures.ids.ayId}&threshold=60`, adminToken);
    assert(overrideAtt60.data.data.low_attendance_students.length === 1, 'Query override threshold=60 should flag only Peer (25%)');

    // Restore original threshold (75.00%)
    await apiFetch('/api/reports/settings', adminToken, 'PUT', { attendance_threshold_percentage: Number(originalThreshold) });
    console.log('  [PASS #3] Admin configurable threshold & query override verified');

    // =========================================================================
    // TEST 4: Teacher Scoping & Unauthorized Offering/Student/Enrollment Blocks
    // =========================================================================
    console.log('\n--- TEST 4: Teacher Isolation & Authorization ---');
    const tchOv = await apiFetch('/api/reports/overview', teacherToken);
    assert(tchOv.status === 200 && tchOv.data.data.kpis.assigned_offerings === 2 && tchOv.data.data.kpis.enrolled_students === 2,
      'Teacher overview must include only own 2 offerings and 2 enrolled students (never Graduated student in offT2)');
    assert(!JSON.stringify(tchOv.data).includes('QA-REP-201'), 'Teacher report must never expose Teacher 2 offering');

    const tchAcad = await apiFetch('/api/reports/academic-performance', teacherToken);
    assert(tchAcad.status === 200 && !JSON.stringify(tchAcad.data).includes('QA-REP-S3') && !JSON.stringify(tchAcad.data).includes('QA-REP-T2'),
      'Teacher academic performance must contain only assigned offerings and enrolled students');
    const tchAtt = await apiFetch('/api/reports/attendance', teacherToken);
    assert(tchAtt.status === 200 && tchAtt.data.data.low_attendance_students.length === 1 && tchAtt.data.data.low_attendance_students[0].roll_number === 'QA-REP-S2',
      'Teacher attendance report must scope low-attendance alerts to assigned offerings only');

    const tchBlockOff = await apiFetch(`/api/reports/academic-performance?semester_subject_id=${fixtures.ids.offT2Id}`, teacherToken);
    const tchBlockAss = await apiFetch(`/api/reports/academic-performance?assessment_id=${fixtures.ids.assT2Id}`, teacherToken);
    const tchBlockStu = await apiFetch(`/api/reports/attendance?student_id=${fixtures.ids.gradStuId}`, teacherToken);
    const tchBlockEnr = await apiFetch('/api/reports/enrollment', teacherToken);
    const tchBlockSet = await apiFetch('/api/reports/settings', teacherToken, 'PUT', { attendance_threshold_percentage: 50 });
    assert(tchBlockOff.status === 403 && tchBlockAss.status === 403 && tchBlockStu.status === 403 && tchBlockEnr.status === 403 && tchBlockSet.status === 403,
      `Teacher unauthorized access must return 403: got ${tchBlockOff.status}, ${tchBlockAss.status}, ${tchBlockStu.status}, ${tchBlockEnr.status}, ${tchBlockSet.status}`);
    console.log('  [PASS #4] Teacher offering/student/enrollment/settings 403 isolation verified');

    // =========================================================================
    // TEST 5: Student Personal Reports, IDOR Blocks & Pending vs 0.00 Clarity
    // =========================================================================
    console.log('\n--- TEST 5: Student Isolation, Pending vs 0.00 & Excused Handling ---');
    const stuOv = await apiFetch('/api/reports/overview', studentToken);
    assert(stuOv.status === 200 && stuOv.data.data.semester_comparison.length === 1 && !JSON.stringify(stuOv.data).includes('QA-REP-S2'),
      'Student overview must show personal semester progress and never leak peer data');

    const stuAcad = await apiFetch('/api/reports/academic-performance', studentToken);
    assert(stuAcad.status === 200);
    // Seed Student: 0/20 + 40/50 + 32/40 + 15*(8/10) = 192 / 260 = 73.85%; 18 graded, 1 pending
    assert(stuAcad.data.data.summary.assessments_evaluated === 18 && stuAcad.data.data.summary.assessments_pending === 1,
      `Expected 18 graded and 1 pending, got ${stuAcad.data.data.summary.assessments_evaluated}/${stuAcad.data.data.summary.assessments_pending}`);
    assert(stuAcad.data.data.summary.total_marks_obtained === 192 && stuAcad.data.data.summary.total_max_marks_evaluated === 260,
      'Pending 100-mark final must be excluded from denominator (max=260, not 360)');
    assert(!JSON.stringify(stuAcad.data).includes('QA-REP-S2') && !JSON.stringify(stuAcad.data).includes('QA-REP-T2'),
      'Student report must never contain peer or unenrolled data');

    const stuAtt = await apiFetch('/api/reports/attendance', studentToken);
    assert(stuAtt.status === 200);
    const osAttSubj = stuAtt.data.data.subject_summary.find(s => s.subject_code === 'QA-REP-102');
    assert(osAttSubj && osAttSubj.excused_count === 1 && osAttSubj.evaluated_count === 0 && osAttSubj.attendance_percentage === null && osAttSubj.eligibility_status === 'Not Evaluated',
      'Excused-only course must show Not Evaluated (null %), not 0% or 100%');

    const stuIdorPeer = await apiFetch(`/api/reports/overview?student_id=${fixtures.ids.peerStuId}`, studentToken);
    const stuIdorOff = await apiFetch(`/api/reports/academic-performance?semester_subject_id=${fixtures.ids.offT2Id}`, studentToken);
    const stuIdorAss = await apiFetch(`/api/reports/academic-performance?assessment_id=${fixtures.ids.assT2Id}`, studentToken);
    const stuBlockEnr = await apiFetch('/api/reports/enrollment', studentToken);
    const stuBlockSet = await apiFetch('/api/reports/settings', studentToken, 'PUT', { attendance_threshold_percentage: 50 });
    assert(stuIdorPeer.status === 403 && stuIdorOff.status === 403 && stuIdorAss.status === 403 && stuBlockEnr.status === 403 && stuBlockSet.status === 403,
      'Student peer/unenrolled/enrollment/settings access must return 403');
    console.log('  [PASS #5] Student personal calculations, Pending/Excused rules & 403 isolation verified');

    // =========================================================================
    // TEST 6: Filter Validation, Combined Filters, SQLi & Auth Checks
    // =========================================================================
    console.log('\n--- TEST 6: Filter Validation, Combined Filters, SQL Injection & Auth ---');
    const badDate = await apiFetch('/api/reports/attendance?date_from=2026-12-31&date_to=2026-01-01', adminToken);
    const sqliId = await apiFetch('/api/reports/academic-performance?academic_year_id=1%20OR%201=1', adminToken);
    const badEnum = await apiFetch('/api/reports/attendance?attendance_status=Hacked', adminToken);
    const badThr = await apiFetch('/api/reports/attendance?threshold=150', adminToken);
    assert(badDate.status === 400 && sqliId.status === 400 && badEnum.status === 400 && badThr.status === 400,
      'Invalid date range, SQLi ID, invalid enum & out-of-range threshold must return 400');

    const sqliSearch = await apiFetch(`/api/reports/academic-performance?search=${encodeURIComponent("' OR '1'='1")}`, adminToken);
    assert(sqliSearch.status === 200 && sqliSearch.data.data.detailed_records.length === 0,
      'Parameterized search with SQLi string must safely return 0 rows without error');

    const combo = await apiFetch(
      `/api/reports/academic-performance?academic_year_id=${fixtures.ids.ayId}&semester_id=${fixtures.ids.sem1Id}&semester_subject_id=${fixtures.ids.off1Id}&evaluation_status=graded&date_from=2026-09-01&date_to=2026-09-30`,
      adminToken
    );
    assert(combo.status === 200 && combo.data.data.detailed_records.length === 2,
      `Combined filters should return 2 Midterm rows, got ${combo.data.data.detailed_records.length}`);

    const unauth = await apiFetch('/api/reports/overview', null);
    const expiredTok = generateToken({ user_id: adminUser.user_id, role: 'Admin', token_version: adminUser.token_version }, '-10s');
    const expRes = await apiFetch('/api/reports/overview', expiredTok);
    const badTokRes = await apiFetch('/api/reports/overview', 'invalid.jwt.token');
    assert(unauth.status === 401 && expRes.status === 401 && badTokRes.status === 401, 'Missing, expired, and tampered JWTs must return 401');
    console.log('  [PASS #6] Filter validation, combined filters, SQLi resistance & 401 auth verified');

    // =========================================================================
    // TEST 7: PDF & Excel Binary Exports + Authorization
    // =========================================================================
    console.log('\n--- TEST 7: PDF & Excel Exports Verification ---');
    const pdfRes = await apiFetch(`/api/reports/export/pdf?report_type=academic-performance&academic_year_id=${fixtures.ids.ayId}`, adminToken);
    assert(pdfRes.status === 200 && pdfRes.headers.get('content-type').includes('application/pdf'), 'Expected 200 application/pdf');
    assert(pdfRes.buffer.slice(0, 5).toString('utf8') === '%PDF-', 'Exported PDF must start with %PDF- magic header');
    assert(pdfRes.buffer.length > 2500, `PDF buffer too small: ${pdfRes.buffer.length}`);

    const xlsxRes = await apiFetch(`/api/reports/export/excel?report_type=academic-performance&academic_year_id=${fixtures.ids.ayId}`, adminToken);
    assert(xlsxRes.status === 200 && xlsxRes.headers.get('content-type').includes('spreadsheetml'), 'Expected 200 XLSX content-type');
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(xlsxRes.buffer);
    assert(wb.getWorksheet('Summary') && wb.getWorksheet('Subject Marks Summary') && wb.getWorksheet('Detailed Marks'),
      'XLSX workbook must contain Summary, Subject Marks Summary, and Detailed Marks worksheets');
    const sumSheetText = JSON.stringify(wb.getWorksheet('Summary').getSheetValues());
    assert(!sumSheetText.includes('$2b$') && !sumSheetText.includes('token_version'), 'Excel export must never leak secrets');
    const detailSheet = wb.getWorksheet('Detailed Marks');
    assert(typeof detailSheet.getRow(2).getCell(11).value === 'number', 'Max Marks in Excel must be stored as a numeric type');

    // Unauthorized export checks
    const tchExpEnr = await apiFetch('/api/reports/export/pdf?report_type=enrollment', teacherToken);
    const stuExpPeer = await apiFetch(`/api/reports/export/excel?report_type=attendance&student_id=${fixtures.ids.peerStuId}`, studentToken);
    assert(tchExpEnr.status === 403 && stuExpPeer.status === 403, 'Unauthorized PDF/Excel exports must return 403');
    console.log(`  [PASS #7] Real PDF (${pdfRes.buffer.length} bytes) & multi-sheet XLSX (${xlsxRes.buffer.length} bytes) exports + 403 guards verified`);

    // =========================================================================
    // TEST 8: Browser QA (Admin, Teacher, Student UI + Modals + Downloads + Responsive)
    // =========================================================================
    console.log('\n--- TEST 8: Headless Chrome Browser & Responsive QA ---');
    let wsUrl = null;
    for (let i = 0; i < 25; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`);
        const targets = await res.json();
        const pageTarget = targets.find(t => t.type === 'page');
        if (pageTarget) { wsUrl = pageTarget.webSocketDebuggerUrl; break; }
      } catch (e) {}
      await delay(300);
    }
    if (!wsUrl) throw new Error('Chrome DevTools failed to start.');

    cdp = new CDPClient(wsUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.setViewport(1440, 900);

    // 8A: Admin Reports Views
    const adminPwd = process.env.ADMIN_PASSWORD || 'SuperAdmin@2026';
    await cdp.send('Page.navigate', { url: `${BASE_URL}/login` });
    await cdp.waitUntil('document.readyState === "complete" && Boolean(document.getElementById("login-form"))');
    await cdp.eval(`
      sessionStorage.clear();
      document.getElementById('email').value = ${JSON.stringify(adminUser.email)};
      document.getElementById('password').value = ${JSON.stringify(adminPwd)};
      document.getElementById('login-form').requestSubmit();
    `);
    await cdp.waitForPath('/admin');
    await cdp.waitUntil('Boolean(document.getElementById("nav-item-reports"))');
    await cdp.eval('document.getElementById("nav-item-reports").click()');
    await cdp.waitUntil('document.getElementById("view-reports").classList.contains("active") && document.getElementById("rep-loading").style.display === "none" && document.getElementById("rep-body-container").textContent.includes("QA-REP-101")');
    await delay(250);
    await cdp.captureScreenshot('114_rep_admin_overview_desktop.png');

    // Academic Performance tab + Detail Modal
    await cdp.eval('document.getElementById("tab-rep-academic").click()');
    await cdp.waitUntil('document.getElementById("rep-loading").style.display === "none" && Boolean(document.querySelector(".btn-rep-inspect-mark"))');
    await delay(250);
    await cdp.captureScreenshot('115_rep_admin_academic_desktop.png');

    await cdp.eval('document.querySelector(".btn-rep-inspect-mark").click()');
    await cdp.waitUntil('document.getElementById("modal-rep-detail").classList.contains("is-open")');
    await delay(200);
    await cdp.captureScreenshot('116_rep_detail_modal.png');
    await cdp.eval('document.getElementById("btn-rep-detail-close").click()');

    // Test browser download buttons (PDF + Excel)
    await cdp.eval('document.getElementById("btn-rep-export-pdf").click()');
    await cdp.waitUntil('document.body.textContent.includes("Export Ready")');
    await cdp.eval('document.getElementById("btn-rep-export-excel").click()');
    await delay(400);

    // Attendance tab
    await cdp.eval('document.getElementById("tab-rep-attendance").click()');
    await cdp.waitUntil('document.getElementById("rep-loading").style.display === "none" && document.getElementById("rep-body-container").textContent.includes("Low-Attendance Report")');
    await delay(250);
    await cdp.captureScreenshot('117_rep_admin_attendance_desktop.png');

    // Enrollment tab
    await cdp.eval('document.getElementById("tab-rep-enrollment").click()');
    await cdp.waitUntil('document.getElementById("rep-loading").style.display === "none" && document.getElementById("rep-body-container").textContent.includes("Teacher Assignment Summary")');
    await delay(250);
    await cdp.captureScreenshot('118_rep_admin_enrollment_desktop.png');

    // Empty state via non-matching search filter
    await cdp.eval('document.getElementById("tab-rep-overview").click()');
    await cdp.waitUntil('document.getElementById("rep-loading").style.display === "none"');
    await cdp.eval(`
      const searchEl = document.getElementById('rep-filter-search');
      searchEl.value = 'QA-NO-MATCH-XYZ';
      document.getElementById('btn-rep-apply').click();
    `);
    await cdp.waitUntil('document.getElementById("rep-loading").style.display === "none" && Boolean(document.getElementById("rep-empty-state"))');
    await delay(200);
    await cdp.captureScreenshot('121_rep_empty_state_desktop.png');
    await cdp.eval('document.getElementById("btn-rep-reset").click()');
    await cdp.waitUntil('document.getElementById("rep-loading").style.display === "none" && document.getElementById("rep-body-container").textContent.includes("QA-REP-101")');

    // Responsive viewports (Admin Academic Performance)
    await cdp.eval('document.getElementById("tab-rep-academic").click()');
    await cdp.waitUntil('document.getElementById("rep-loading").style.display === "none"');

    await cdp.setViewport(1366, 768);
    assert(!(await cdp.eval('document.documentElement.scrollWidth > document.documentElement.clientWidth')), 'Zero overflow at 1366px');
    await cdp.captureScreenshot('122_rep_responsive_laptop_1366.png');

    await cdp.setViewport(768, 1024);
    assert(!(await cdp.eval('document.documentElement.scrollWidth > document.documentElement.clientWidth')), 'Zero overflow at 768px');
    await cdp.captureScreenshot('123_rep_responsive_tablet_768.png');

    await cdp.setViewport(390, 844);
    assert(!(await cdp.eval('document.documentElement.scrollWidth > document.documentElement.clientWidth')), 'Zero overflow at 390px');
    await cdp.captureScreenshot('124_rep_responsive_mobile_390.png');
    await cdp.setViewport(1440, 900);

    // 8B: Teacher Reports View
    await cdp.eval('sessionStorage.clear();');
    await cdp.send('Page.navigate', { url: `${BASE_URL}/login` });
    await cdp.waitUntil('document.readyState === "complete" && Boolean(document.getElementById("login-form"))');
    await cdp.eval(`
      sessionStorage.clear();
      document.getElementById('email').value = 'teacher@performance.edu';
      document.getElementById('password').value = 'TeacherPass@2026';
      document.getElementById('login-form').requestSubmit();
    `);
    await cdp.waitForPath('/teacher');
    await cdp.waitUntil('Boolean(document.getElementById("nav-tch-reports"))');
    await cdp.eval('document.getElementById("nav-tch-reports").click()');
    await cdp.waitUntil('document.getElementById("view-tch-reports").classList.contains("active") && document.getElementById("rep-loading").style.display === "none" && document.getElementById("rep-body-container").textContent.includes("QA-REP-101")');
    assert(!(await cdp.eval('Boolean(document.getElementById("tab-rep-enrollment"))')), 'Teacher must not see Enrollment Reports tab');
    await delay(250);
    await cdp.captureScreenshot('119_rep_teacher_reports_desktop.png');

    // 8C: Student Reports View
    await cdp.eval('sessionStorage.clear();');
    await cdp.send('Page.navigate', { url: `${BASE_URL}/login` });
    await cdp.waitUntil('document.readyState === "complete" && Boolean(document.getElementById("login-form"))');
    await cdp.eval(`
      sessionStorage.clear();
      document.getElementById('email').value = 'student@performance.edu';
      document.getElementById('password').value = 'StudentPass@2026';
      document.getElementById('login-form').requestSubmit();
    `);
    await cdp.waitForPath('/student');
    await cdp.waitUntil('Boolean(document.getElementById("nav-stu-reports"))');
    await cdp.eval('document.getElementById("nav-stu-reports").click()');
    await cdp.waitUntil('document.getElementById("view-stu-reports").classList.contains("active") && document.getElementById("rep-loading").style.display === "none" && document.getElementById("rep-body-container").textContent.includes("QA-REP-101")');
    assert(!(await cdp.eval('Boolean(document.getElementById("rep-filter-stu"))')), 'Student must not have Student selector dropdown');
    assert(!(await cdp.eval('Boolean(document.getElementById("tab-rep-enrollment"))')), 'Student must not see Enrollment Reports tab');
    await delay(250);
    await cdp.captureScreenshot('120_rep_student_reports_desktop.png');

    assert(cdp.consoleErrors.length === 0, `Expected 0 console errors, found: ${cdp.consoleErrors.join(' | ')}`);
    console.log('  [PASS #8] Admin, Teacher, Student UI, Detail Modal, Exports, Empty State & Responsive QA (0 errors, 0 overflow)');

    console.log('\n===============================================================');
    console.log(' ALL PHASE 7.5 REPORTS & ANALYTICS QA PASSED (8 suites / 21 checks)!');
    console.log('===============================================================\n');
  } catch (err) {
    console.error('[REPORTS_QA_FAILED]', err);
    process.exitCode = 1;
  } finally {
    await pool.query(
      `UPDATE system_settings SET setting_value = ? WHERE setting_key = 'attendance_threshold_percentage'`,
      [originalThreshold]
    ).catch(() => {});
    await cleanupReportsFixtures();
    if (cdp) cdp.close();
    chromeProc.kill('SIGKILL');
    if (serverProc) serverProc.kill('SIGKILL');
    try { fs.rmSync(tempProfile, { recursive: true, force: true }); } catch (e) {}
    await pool.end().catch(() => {});
  }
}

runTests();
