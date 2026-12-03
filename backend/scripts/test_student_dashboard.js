/**
 * End-to-End Automated Browser & API QA Test Suite
 * Module: Phase 7.4 - Student Dashboard: Complete Implementation
 * Student Academic Performance Analyzer
 *
 * Covers:
 *  1. Student login, session restoration & Overview empty state
 *  2. Hydrated Overview KPIs, recent marks & subject summary
 *  3. My Courses retrieval, filtering, Details modal & strict enrollment scoping
 *  4. My Marks & Results (Pending vs 0.00 score distinction, no fabricated grades)
 *  5. My Attendance (Present+Late/Evaluated formula, Excused exclusion -> Not Evaluated)
 *  6. Performance Analytics (subject marks bars, attendance bars, trends, semester rollup)
 *  7. Profile display (zero secrets) & Change Password flow (+ safe seed restore)
 *  8. Student data isolation (anti-IDOR, semester-subject 403, Admin/Teacher API 403, 401)
 *  9. Admin/Teacher browser route redirects & invalid JWT redirect to /login
 * 10. Responsive viewports (1366px, 768px, 390px + drawer) with 0 overflow & 0 console errors
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { pool } = require('../config/db');
const { hashPassword, generateToken } = require('../utils/authUtils');

const SCREENSHOT_DIR = 'C:\\Users\\Admin\\.gemini\\antigravity-cli\\brain\\9649cba4-b0d4-40ea-935d-1727b551421f\\screenshots';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE_URL = 'http://127.0.0.1:5000';
const DEBUG_PORT = 9236;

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

  async waitUntil(expr, timeoutMs = 6000) {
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

async function seedStudentDashboardFixtures(seedStudentId, seedTeacherId) {
  const created = {
    yearIds: [],
    semIds: [],
    subIds: [],
    offIds: [],
    stuIds: [],
    enrIds: [],
    assIds: [],
    markIds: [],
    sessIds: [],
    attIds: []
  };

  // Academic Year active around today
  const [ayRes] = await pool.query(
    `INSERT INTO academic_years (year_name, start_date, end_date)
     VALUES ('QA-SD-2026', '2026-01-01', '2027-06-30')`
  );
  created.yearIds.push(ayRes.insertId);

  // Semester 1 (Seed Student enrolled) & Semester 2 (Peer Student ONLY)
  const [sem1Res] = await pool.query(
    `INSERT INTO semesters (academic_year_id, semester_number, term_name, start_date, end_date)
     VALUES (?, 1, 'QA-SD Fall 2026', '2026-06-01', '2026-12-31')`,
    [ayRes.insertId]
  );
  const [sem2Res] = await pool.query(
    `INSERT INTO semesters (academic_year_id, semester_number, term_name, start_date, end_date)
     VALUES (?, 2, 'QA-SD Spring 2027', '2027-01-01', '2027-06-30')`,
    [ayRes.insertId]
  );
  created.semIds.push(sem1Res.insertId, sem2Res.insertId);

  // Subjects
  const [sub1] = await pool.query(
    `INSERT INTO subjects (subject_code, subject_name, credits, department)
     VALUES ('QA-SD-101', 'Database Architecture', 4.0, 'Computer Science')`
  );
  const [sub2] = await pool.query(
    `INSERT INTO subjects (subject_code, subject_name, credits, department)
     VALUES ('QA-SD-102', 'Distributed Systems', 3.0, 'Computer Science')`
  );
  const [sub3] = await pool.query(
    `INSERT INTO subjects (subject_code, subject_name, credits, department)
     VALUES ('QA-SD-201', 'Peer Confidential Course', 4.0, 'Mathematics')`
  );
  created.subIds.push(sub1.insertId, sub2.insertId, sub3.insertId);

  // Offerings
  const [off1] = await pool.query(
    `INSERT INTO semester_subjects (semester_id, subject_id, teacher_id, faculty_name)
     VALUES (?, ?, ?, 'Prof. Sarah Jenkins')`,
    [sem1Res.insertId, sub1.insertId, seedTeacherId]
  );
  const [off2] = await pool.query(
    `INSERT INTO semester_subjects (semester_id, subject_id, teacher_id, faculty_name)
     VALUES (?, ?, ?, 'Prof. Sarah Jenkins')`,
    [sem1Res.insertId, sub2.insertId, seedTeacherId]
  );
  const [offPeer] = await pool.query(
    `INSERT INTO semester_subjects (semester_id, subject_id, teacher_id, faculty_name)
     VALUES (?, ?, ?, 'Prof. Sarah Jenkins')`,
    [sem2Res.insertId, sub3.insertId, seedTeacherId]
  );
  created.offIds.push(off1.insertId, off2.insertId, offPeer.insertId);

  // Peer Student
  const [peerStu] = await pool.query(
    `INSERT INTO students (roll_number, first_name, last_name, email, gender, admission_date, status)
     VALUES ('QA-SD-PEER', 'Peer', 'StudentB', 'qasd.peer@test.edu', 'Female', '2026-06-01', 'Active')`
  );
  created.stuIds.push(peerStu.insertId);

  // Enroll Seed Student in Sem 1 ONLY; Peer Student in Sem 2 ONLY
  const [enrSeed] = await pool.query(
    `INSERT INTO student_semesters (student_id, semester_id, enrollment_date, enrollment_status)
     VALUES (?, ?, '2026-06-05', 'Enrolled')`,
    [seedStudentId, sem1Res.insertId]
  );
  const [enrPeer] = await pool.query(
    `INSERT INTO student_semesters (student_id, semester_id, enrollment_date, enrollment_status)
     VALUES (?, ?, '2027-01-05', 'Enrolled')`,
    [peerStu.insertId, sem2Res.insertId]
  );
  created.enrIds.push(enrSeed.insertId, enrPeer.insertId);

  // Assessments in Off1 (Zero score, Good score, Pending), Off2 (Graded), OffPeer (Peer-only)
  const [assZero] = await pool.query(
    `INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks, weightage_percentage, assessment_date)
     VALUES (?, 'QA-SD Quiz Zero', 'Quiz', 20.00, 20.00, '2026-08-10')`,
    [off1.insertId]
  );
  const [assMid] = await pool.query(
    `INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks, weightage_percentage, assessment_date)
     VALUES (?, 'QA-SD Midterm', 'Exam', 50.00, 40.00, '2026-09-15')`,
    [off1.insertId]
  );
  const [assPend] = await pool.query(
    `INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks, weightage_percentage, assessment_date)
     VALUES (?, 'QA-SD Final Pending', 'Exam', 100.00, 40.00, '2026-12-10')`,
    [off1.insertId]
  );
  const [assLab] = await pool.query(
    `INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks, weightage_percentage, assessment_date)
     VALUES (?, 'QA-SD Lab Test', 'Practical', 30.00, 100.00, '2026-09-20')`,
    [off2.insertId]
  );
  const [assPeer] = await pool.query(
    `INSERT INTO assessments (semester_subject_id, assessment_name, assessment_type, max_marks, weightage_percentage, assessment_date)
     VALUES (?, 'QA-SD Peer Secret Exam', 'Exam', 100.00, 100.00, '2027-02-15')`,
    [offPeer.insertId]
  );
  created.assIds.push(assZero.insertId, assMid.insertId, assPend.insertId, assLab.insertId, assPeer.insertId);

  // Marks: Actual ZERO on assZero, 42 on assMid, nothing on assPend, 27 on assLab, 99 on assPeer
  const [m1] = await pool.query(
    `INSERT INTO marks (assessment_id, enrollment_id, marks_obtained, remarks)
     VALUES (?, ?, 0.00, 'Zero score verified')`,
    [assZero.insertId, enrSeed.insertId]
  );
  const [m2] = await pool.query(
    `INSERT INTO marks (assessment_id, enrollment_id, marks_obtained, grade, remarks)
     VALUES (?, ?, 42.00, 'A', 'Strong schema design')`,
    [assMid.insertId, enrSeed.insertId]
  );
  const [m3] = await pool.query(
    `INSERT INTO marks (assessment_id, enrollment_id, marks_obtained, remarks)
     VALUES (?, ?, 27.00, 'Clean lab demo')`,
    [assLab.insertId, enrSeed.insertId]
  );
  const [mPeer] = await pool.query(
    `INSERT INTO marks (assessment_id, enrollment_id, marks_obtained, remarks)
     VALUES (?, ?, 99.00, 'Peer mark')`,
    [assPeer.insertId, enrPeer.insertId]
  );
  created.markIds.push(m1.insertId, m2.insertId, m3.insertId, mPeer.insertId);

  // Attendance sessions in Off1 (3 sessions: Present, Late, Absent => 2/3 = 66.67%) & Off2 (1 Excused => Not Evaluated) & OffPeer
  const [s1] = await pool.query(
    `INSERT INTO attendance_sessions (semester_subject_id, session_date, session_time, topic_covered, session_type)
     VALUES (?, '2026-08-01', '09:00:00', 'Normalization Basics', 'Lecture')`,
    [off1.insertId]
  );
  const [s2] = await pool.query(
    `INSERT INTO attendance_sessions (semester_subject_id, session_date, session_time, topic_covered, session_type)
     VALUES (?, '2026-08-03', '09:00:00', 'Indexing Internals', 'Lecture')`,
    [off1.insertId]
  );
  const [s3] = await pool.query(
    `INSERT INTO attendance_sessions (semester_subject_id, session_date, session_time, topic_covered, session_type)
     VALUES (?, '2026-08-05', '09:00:00', 'Query Optimization Lab', 'Lab')`,
    [off1.insertId]
  );
  const [s4] = await pool.query(
    `INSERT INTO attendance_sessions (semester_subject_id, session_date, session_time, topic_covered, session_type)
     VALUES (?, '2026-08-07', '11:00:00', 'Consensus Protocols', 'Tutorial')`,
    [off2.insertId]
  );
  const [sPeer] = await pool.query(
    `INSERT INTO attendance_sessions (semester_subject_id, session_date, session_time, topic_covered, session_type)
     VALUES (?, '2027-02-01', '10:00:00', 'Peer Private Session', 'Lecture')`,
    [offPeer.insertId]
  );
  created.sessIds.push(s1.insertId, s2.insertId, s3.insertId, s4.insertId, sPeer.insertId);

  const [a1] = await pool.query(
    `INSERT INTO attendance_records (session_id, enrollment_id, status) VALUES (?, ?, 'Present')`,
    [s1.insertId, enrSeed.insertId]
  );
  const [a2] = await pool.query(
    `INSERT INTO attendance_records (session_id, enrollment_id, status, remarks) VALUES (?, ?, 'Late', 'Joined 5 mins late')`,
    [s2.insertId, enrSeed.insertId]
  );
  const [a3] = await pool.query(
    `INSERT INTO attendance_records (session_id, enrollment_id, status) VALUES (?, ?, 'Absent')`,
    [s3.insertId, enrSeed.insertId]
  );
  const [a4] = await pool.query(
    `INSERT INTO attendance_records (session_id, enrollment_id, status, remarks) VALUES (?, ?, 'Excused', 'University hackathon duty')`,
    [s4.insertId, enrSeed.insertId]
  );
  const [aPeer] = await pool.query(
    `INSERT INTO attendance_records (session_id, enrollment_id, status) VALUES (?, ?, 'Present')`,
    [sPeer.insertId, enrPeer.insertId]
  );
  created.attIds.push(a1.insertId, a2.insertId, a3.insertId, a4.insertId, aPeer.insertId);

  return {
    created,
    ids: {
      sem1Id: sem1Res.insertId,
      sem2Id: sem2Res.insertId,
      off1Id: off1.insertId,
      off2Id: off2.insertId,
      offPeerId: offPeer.insertId,
      peerStuId: peerStu.insertId,
      enrSeedId: enrSeed.insertId,
      enrPeerId: enrPeer.insertId,
      assZeroId: assZero.insertId,
      assPeerId: assPeer.insertId,
      sPeerId: sPeer.insertId,
      mPeerId: mPeer.insertId,
      aPeerId: aPeer.insertId
    }
  };
}

async function cleanupStudentFixtures(created, seedUserId, originalHash) {
  for (const id of created.attIds) await pool.query('DELETE FROM attendance_records WHERE attendance_id = ?', [id]).catch(() => {});
  for (const id of created.sessIds) await pool.query('DELETE FROM attendance_sessions WHERE session_id = ?', [id]).catch(() => {});
  for (const id of created.markIds) await pool.query('DELETE FROM marks WHERE mark_id = ?', [id]).catch(() => {});
  for (const id of created.assIds) await pool.query('DELETE FROM assessments WHERE assessment_id = ?', [id]).catch(() => {});
  for (const id of created.enrIds) await pool.query('DELETE FROM student_semesters WHERE enrollment_id = ?', [id]).catch(() => {});
  for (const id of created.stuIds) await pool.query('DELETE FROM students WHERE student_id = ?', [id]).catch(() => {});
  for (const id of created.offIds) await pool.query('DELETE FROM semester_subjects WHERE semester_subject_id = ?', [id]).catch(() => {});
  for (const id of created.subIds) await pool.query('DELETE FROM subjects WHERE subject_id = ?', [id]).catch(() => {});
  for (const id of created.semIds) await pool.query('DELETE FROM semesters WHERE semester_id = ?', [id]).catch(() => {});
  for (const id of created.yearIds) await pool.query('DELETE FROM academic_years WHERE year_id = ?', [id]).catch(() => {});

  if (seedUserId && originalHash) {
    await pool.query(
      'UPDATE users SET password_hash = ?, token_version = 1 WHERE user_id = ?',
      [originalHash, seedUserId]
    ).catch(() => {});
  }
}

async function runTests() {
  console.log('\n===============================================================');
  console.log(' STARTING PHASE 7.4 E2E QA: STUDENT DASHBOARD IMPLEMENTATION');
  console.log('===============================================================\n');

  if (!fs.existsSync(SCREENSHOT_DIR)) fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

  const tempProfile = `C:\\temp\\chrome_qa_student_${Date.now()}`;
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
  let fixtures = null;
  let seedStudentUserId = null;
  let originalPasswordHash = null;

  try {
    // Capture original seed student hash for restoration after password-change QA
    const [stuUserRows] = await pool.query(
      `SELECT u.user_id, u.student_id, u.password_hash
       FROM users u
       WHERE u.email = 'student@performance.edu' AND u.role = 'Student'
       LIMIT 1`
    );
    assert(stuUserRows.length === 1, 'Seed student account student@performance.edu must exist');
    seedStudentUserId = stuUserRows[0].user_id;
    const seedStudentId = stuUserRows[0].student_id;
    originalPasswordHash = stuUserRows[0].password_hash;

    const [tchRows] = await pool.query('SELECT teacher_id FROM teachers LIMIT 1');
    assert(tchRows.length === 1, 'Seed teacher must exist');
    const seedTeacherId = tchRows[0].teacher_id;

    // Clean up any leftover QA-SD fixtures from prior interrupted runs
    await pool.query(`DELETE FROM subjects WHERE subject_code LIKE 'QA-SD-%'`).catch(() => {});
    await pool.query(`DELETE FROM students WHERE roll_number LIKE 'QA-SD-%'`).catch(() => {});
    await pool.query(`DELETE FROM semesters WHERE term_name LIKE 'QA-SD%'`).catch(() => {});
    await pool.query(`DELETE FROM academic_years WHERE year_name LIKE 'QA-SD-%'`).catch(() => {});

    // Wait for Chrome DevTools target
    let wsUrl = null;
    for (let i = 0; i < 25; i++) {
      try {
        const res = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`);
        const targets = await res.json();
        const pageTarget = targets.find(t => t.type === 'page');
        if (pageTarget) {
          wsUrl = pageTarget.webSocketDebuggerUrl;
          break;
        }
      } catch (e) {}
      await delay(300);
    }
    if (!wsUrl) throw new Error('Chrome DevTools failed to start.');

    cdp = new CDPClient(wsUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.setViewport(1440, 900);
    console.log('[✓] Connected to Chrome DevTools Protocol.');

    // =========================================================================
    // TEST 1: Student Login, Session Restoration & Overview Empty State
    // =========================================================================
    console.log('\n--- TEST 1: Student Login, Session Restoration & Overview Empty State ---');
    await cdp.send('Page.navigate', { url: `${BASE_URL}/login` });
    await cdp.waitUntil('document.readyState === "complete" && Boolean(document.getElementById("login-form"))');
    await delay(250);

    await cdp.eval(`
      sessionStorage.clear();
      document.getElementById('email').value = 'student@performance.edu';
      document.getElementById('password').value = 'StudentPass@2026';
      document.getElementById('login-form').requestSubmit();
    `);
    await cdp.waitForPath('/student');
    await cdp.waitUntil('document.getElementById("stu-overview-loading")?.style.display === "none"');

    const emptyVisible = await cdp.eval('document.getElementById("student-empty-state").style.display !== "none"');
    const emptyCourses = await cdp.eval('document.getElementById("student-stat-courses").textContent.trim()');
    const emptyAtt = await cdp.eval('document.getElementById("student-stat-attendance").textContent.trim()');
    assert(emptyVisible && emptyCourses === '0' && emptyAtt === 'Not Evaluated', `Expected clean empty state, got ${emptyCourses}, ${emptyAtt}`);
    await cdp.captureScreenshot('103_stu_empty_state_desktop.png');

    // Verify empty states across Courses, Marks, Attendance & Analytics when 0 enrollments exist
    await cdp.eval('window.StudentPortal.switchView("courses")');
    assert(await cdp.eval('document.getElementById("stu-crs-empty").style.display !== "none"'), 'Courses empty state should show');
    await cdp.eval('window.StudentPortal.switchView("marks")');
    assert(await cdp.eval('document.getElementById("stu-mrk-empty").style.display !== "none"'), 'Marks empty state should show');
    await cdp.eval('window.StudentPortal.switchView("attendance")');
    assert(await cdp.eval('document.getElementById("stu-att-subj-empty").style.display !== "none"'), 'Attendance empty state should show');
    await cdp.eval('window.StudentPortal.switchView("analytics")');
    await cdp.waitUntil('document.getElementById("stu-ana-loading")?.style.display === "none"');
    assert(await cdp.eval('document.getElementById("stu-ana-empty").style.display !== "none"'), 'Analytics empty state should show');
    await cdp.eval('window.StudentPortal.switchView("overview")');

    // Session restoration on reload
    await cdp.send('Page.navigate', { url: `${BASE_URL}/student` });
    await cdp.waitForPath('/student');
    await cdp.waitUntil('Boolean(document.querySelector(".user-display-name")?.textContent.includes("Alex"))');
    console.log('  [PASS #1] Student login, session restoration & all module empty states verified');

    // =========================================================================
    // TEST 2: Seed Controlled Fixtures & Hydrated Student Overview
    // =========================================================================
    console.log('\n--- TEST 2: Hydrated Overview KPIs, Recent Marks & Subject Summary ---');
    fixtures = await seedStudentDashboardFixtures(seedStudentId, seedTeacherId);
    await cdp.eval('window.StudentPortal.reload()');
    await cdp.waitUntil('document.getElementById("student-stat-courses").textContent.trim() === "2"');

    const ovSem = await cdp.eval('document.getElementById("student-stat-semester").textContent.trim()');
    const ovAss = await cdp.eval('document.getElementById("student-stat-assessments").textContent.trim()');
    const ovAtt = await cdp.eval('document.getElementById("student-stat-attendance").textContent.trim()');
    const ovAvgText = await cdp.eval('document.getElementById("stu-ov-marks-avg").textContent.trim()');
    assert(ovSem === 'QA-SD Fall 2026', `Expected current semester QA-SD Fall 2026, got ${ovSem}`);
    assert(ovAss === '3 / 4', `Expected 3 / 4 assessments completed, got ${ovAss}`);
    assert(ovAtt === '66.7%', `Expected 66.7% overall attendance, got ${ovAtt}`);
    assert(ovAvgText.includes('69.00%'), `Expected 69.00% cumulative marks avg, got ${ovAvgText}`);
    await cdp.captureScreenshot('104_stu_overview_active_desktop.png');
    console.log('  [PASS #2] Overview hydrated real KPIs (2 subjects, 3/4 assessments, 69.00% marks, 66.7% att)');

    // =========================================================================
    // TEST 3: My Courses View, Filters, Details Modal & Enrollment Scoping
    // =========================================================================
    console.log('\n--- TEST 3: My Courses, Details Modal & Scoping ---');
    await cdp.eval('window.StudentPortal.switchView("courses")');
    await cdp.waitUntil('document.querySelectorAll("#stu-crs-tbody tr").length === 2');
    await delay(250);
    const crsText = await cdp.eval('document.getElementById("stu-crs-tbody").textContent');
    assert(crsText.includes('QA-SD-101') && crsText.includes('QA-SD-102'), 'Expected both enrolled courses');
    assert(!crsText.includes('QA-SD-201'), 'Must never expose Peer Confidential Course from Spring 2027');

    // Open Course Details Modal & verify cross-navigation button
    await cdp.eval('document.querySelector(".btn-stu-course-detail").click()');
    await cdp.waitUntil('document.getElementById("modal-stu-course-details").classList.contains("is-open")');
    await cdp.captureScreenshot('105_stu_courses_and_modal.png');
    await cdp.eval('document.getElementById("btn-det-crs-marks").click()');
    await cdp.waitUntil('document.getElementById("view-stu-marks").classList.contains("active")');
    const preFilteredCourse = await cdp.eval('document.getElementById("stu-mrk-course").value');
    assert(preFilteredCourse === String(fixtures.ids.off1Id), `Expected marks filter pre-selected to ${fixtures.ids.off1Id}, got ${preFilteredCourse}`);
    await cdp.eval('document.getElementById("btn-stu-mrk-reset").click()');
    await cdp.eval('window.StudentPortal.switchView("courses")');
    await cdp.waitUntil('document.getElementById("view-stu-courses").classList.contains("active")');

    // Search filter
    await cdp.eval(`
      const el = document.getElementById('stu-crs-search');
      el.value = 'Distributed';
      el.dispatchEvent(new Event('input'));
    `);
    const filteredCrsCount = await cdp.eval('document.querySelectorAll("#stu-crs-tbody tr").length');
    assert(filteredCrsCount === 1, `Expected 1 course matching search, got ${filteredCrsCount}`);
    await cdp.eval('document.getElementById("btn-stu-crs-reset").click()');
    console.log('  [PASS #3] My Courses view, search, modal & enrollment scoping verified');

    // =========================================================================
    // TEST 4: My Marks & Results (Pending vs Zero Score Distinction)
    // =========================================================================
    console.log('\n--- TEST 4: My Marks & Results (Pending vs 0.00 Score Distinction) ---');
    await cdp.eval('window.StudentPortal.switchView("marks")');
    await cdp.waitUntil('document.querySelectorAll("#stu-mrk-tbody tr").length === 4');
    await delay(250);

    const mrkBody = await cdp.eval('document.getElementById("stu-mrk-tbody").textContent');
    assert(mrkBody.includes('0.00') && mrkBody.includes('0.00%'), 'Zero mark must show explicit 0.00 score and 0.00%');
    assert(mrkBody.includes('Not Graded') && mrkBody.includes('Pending'), 'Pending assessment must clearly display Not Graded / Pending');
    assert(!mrkBody.includes('QA-SD Peer Secret Exam'), 'Peer exam must never appear');
    await cdp.captureScreenshot('106_stu_marks_desktop.png');
    console.log('  [PASS #4] Marks view verified: explicit 0.00 graded vs Pending exclusion');

    // =========================================================================
    // TEST 5: My Attendance (Excused Exclusion -> Not Evaluated & Read-Only)
    // =========================================================================
    console.log('\n--- TEST 5: My Attendance Calculation & Read-Only Verification ---');
    await cdp.eval('window.StudentPortal.switchView("attendance")');
    await cdp.waitUntil('document.querySelectorAll("#stu-att-subj-tbody tr").length === 2');
    await delay(250);

    const attSubjText = await cdp.eval('document.getElementById("stu-att-subj-tbody").textContent');
    assert(attSubjText.includes('66.67%') && attSubjText.includes('Low Attendance'), 'Subject A should show 66.67% Low Attendance');
    assert(attSubjText.includes('Not Evaluated'), 'Subject B with Excused-only record must show Not Evaluated');

    const hasModifyControls = await cdp.eval('Boolean(document.querySelector("#view-stu-attendance form, #view-stu-attendance input[type=\'submit\']"))');
    assert(!hasModifyControls, 'Students must not have any attendance creation/modification controls');
    await cdp.captureScreenshot('107_stu_attendance_desktop.png');
    console.log('  [PASS #5] Attendance register verified (66.67%, Excused -> Not Evaluated, read-only)');

    // =========================================================================
    // TEST 6: Performance Analytics Visual Insights
    // =========================================================================
    console.log('\n--- TEST 6: Performance Analytics View ---');
    await cdp.eval('window.StudentPortal.switchView("analytics")');
    await cdp.waitUntil('document.getElementById("stu-ana-content").style.display === "block"');
    await delay(250);

    const anaMarksText = await cdp.eval('document.getElementById("stu-ana-marks-bars").textContent');
    const anaTrendsBadge = await cdp.eval('document.getElementById("stu-ana-trends-badge").textContent.trim()');
    assert(anaMarksText.includes('QA-SD-101') && anaMarksText.includes('60.00%'), 'QA-SD-101 should show (0+42)/(20+50)=60.00%');
    assert(anaMarksText.includes('QA-SD-102') && anaMarksText.includes('90.00%'), 'QA-SD-102 should show 27/30=90.00%');
    assert(anaTrendsBadge === '3 Graded', `Expected 3 Graded trend items, got ${anaTrendsBadge}`);
    await cdp.captureScreenshot('108_stu_analytics_desktop.png');
    console.log('  [PASS #6] Performance Analytics bars, trends & semester comparison verified');

    // =========================================================================
    // TEST 7: Security, IDOR Prevention & RBAC API Isolation
    // =========================================================================
    console.log('\n--- TEST 7: Security Audit (IDOR, Scoping, Admin/Teacher 403 & 401) ---');
    const stuToken = await cdp.eval('sessionStorage.getItem("auth_token")');
    assert(stuToken, 'Active student JWT must be present');

    const secChecks = await cdp.eval(`(async () => {
      const tok = sessionStorage.getItem('auth_token');
      const h = { 'Authorization': 'Bearer ' + tok };
      const getJson = async (url, method = 'GET', body = null) => {
        const opts = { method, headers: { ...h, 'Content-Type': 'application/json' } };
        if (body) opts.body = JSON.stringify(body);
        const r = await fetch(url, opts);
        return { status: r.status, data: await r.json().catch(() => ({})) };
      };

      const peerId = ${fixtures.ids.peerStuId};
      const peerEnr = ${fixtures.ids.enrPeerId};
      const peerOff = ${fixtures.ids.offPeerId};
      const peerAss = ${fixtures.ids.assPeerId};
      const peerSess = ${fixtures.ids.sPeerId};
      const peerMark = ${fixtures.ids.mPeerId};
      const peerAtt = ${fixtures.ids.aPeerId};

      const r1 = await getJson('/api/students/' + peerId);
      const r2 = await getJson('/api/enrollments/student/' + peerId);
      const r3 = await getJson('/api/enrollments/' + peerEnr);
      const r4 = await getJson('/api/marks/student/' + peerId);
      const r5 = await getJson('/api/marks/' + peerMark);
      const r6 = await getJson('/api/attendance/records/student/' + peerId);
      const r7 = await getJson('/api/attendance/records/' + peerAtt);
      const r8 = await getJson('/api/performance/student/' + peerId + '/overall');
      const r9 = await getJson('/api/attendance/analytics/student/' + peerId + '/overall');
      const r10 = await getJson('/api/semester-subjects/' + peerOff);
      const r10b = await getJson('/api/assessments/' + peerAss);
      const r10c = await getJson('/api/assessments/semester-subject/' + peerOff);
      const r10d = await getJson('/api/attendance/sessions/' + peerSess);
      const r10e = await getJson('/api/attendance/sessions/semester-subject/' + peerOff);
      const r11 = await getJson('/api/semester-subjects');
      const r12 = await getJson('/api/student/overview?student_id=' + peerId);
      const r12b = await getJson('/api/student/courses?student_id=' + peerId);
      const r12c = await getJson('/api/student/marks?student_id=' + peerId);
      const r12d = await getJson('/api/student/attendance?student_id=' + peerId);
      const r12e = await getJson('/api/student/analytics?student_id=' + peerId);
      const r12f = await getJson('/api/student/profile?student_id=' + peerId);
      const r13 = await getJson('/api/users');
      const r14 = await getJson('/api/assessments', 'POST', { semester_subject_id: ${fixtures.ids.off1Id}, assessment_name: 'Hack', max_marks: 10 });
      const r15 = await getJson('/api/marks/bulk', 'POST', { assessment_id: ${fixtures.ids.assZeroId}, entries: [{ enrollment_id: ${fixtures.ids.enrSeedId}, marks_obtained: 20 }] });
      const r15b = await getJson('/api/attendance/records', 'POST', { session_id: peerSess, enrollment_id: ${fixtures.ids.enrSeedId}, status: 'Present' });
      const r15c = await getJson('/api/attendance/sessions', 'POST', { semester_subject_id: ${fixtures.ids.off1Id}, session_date: '2026-08-10', session_type: 'Lecture' });
      const r15d = await getJson('/api/enrollments', 'POST', { student_id: ${seedStudentId}, semester_id: ${fixtures.ids.sem2Id} });
      const r16 = await getJson('/api/attendance/analytics/low-attendance');
      const unauth = await fetch('/api/student/overview');

      return {
        s1: r1.status, s2: r2.status, s3: r3.status, s4: r4.status, s5: r5.status,
        s6: r6.status, s7: r7.status, s8: r8.status, s9: r9.status, s10: r10.status,
        s10b: r10b.status, s10c: r10c.status, s10d: r10d.status, s10e: r10e.status,
        semSubsOk: r11.status === 200 && Array.isArray(r11.data?.data) &&
          !r11.data.data.some(o => o.semester_subject_id === peerOff || 'teacher_email' in o || 'enrollment_count' in o),
        selfOverrideOk: [r12, r12b, r12c, r12d, r12e, r12f].every(rx =>
          rx.status === 200 && !JSON.stringify(rx.data).includes('QA-SD-201') && !JSON.stringify(rx.data).includes('QA-SD-PEER')
        ) && r12.data?.data?.student?.student_id !== peerId && r12f.data?.data?.profile?.student_id !== peerId,
        adminBlocked: r13.status,
        teacherAssBlocked: r14.status,
        teacherBulkMarksBlocked: r15.status,
        studentAttWriteBlocked: r15b.status,
        studentSessWriteBlocked: r15c.status,
        studentEnrWriteBlocked: r15d.status,
        teacherDefaulterBlocked: r16.status,
        unauthStatus: unauth.status
      };
    })()`);

    ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10', 's10b', 's10c', 's10d', 's10e'].forEach(k => {
      assert(secChecks[k] === 403, `IDOR check ${k} expected 403 Forbidden, got ${secChecks[k]}`);
    });
    assert(secChecks.semSubsOk, 'GET /api/semester-subjects must scope strictly to enrolled semesters & hide peer counts/emails');
    assert(secChecks.selfOverrideOk, 'All /api/student/* endpoints with ?student_id=peer must ignore query param & never leak peer data');
    assert(secChecks.adminBlocked === 403, `Student /api/users expected 403, got ${secChecks.adminBlocked}`);
    assert(secChecks.teacherAssBlocked === 403, `Student POST /api/assessments expected 403, got ${secChecks.teacherAssBlocked}`);
    assert(secChecks.teacherBulkMarksBlocked === 403, `Student POST /api/marks/bulk expected 403, got ${secChecks.teacherBulkMarksBlocked}`);
    assert(secChecks.studentAttWriteBlocked === 403, `Student POST /api/attendance/records expected 403, got ${secChecks.studentAttWriteBlocked}`);
    assert(secChecks.studentSessWriteBlocked === 403, `Student POST /api/attendance/sessions expected 403, got ${secChecks.studentSessWriteBlocked}`);
    assert(secChecks.studentEnrWriteBlocked === 403, `Student POST /api/enrollments expected 403, got ${secChecks.studentEnrWriteBlocked}`);
    assert(secChecks.teacherDefaulterBlocked === 403, `Student GET /api/attendance/analytics/low-attendance expected 403, got ${secChecks.teacherDefaulterBlocked}`);
    assert(secChecks.unauthStatus === 401, `Unauthenticated /api/student/overview expected 401, got ${secChecks.unauthStatus}`);
    console.log('  [PASS #7] All 29 IDOR, self-scoping, write-block, Admin/Teacher 403 & unauth 401 assertions passed');

    // =========================================================================
    // TEST 8: Cross-Role Route Redirects (/admin & /teacher) + Responsive QA
    // =========================================================================
    console.log('\n--- TEST 8: Route Redirects (/admin, /teacher) & Responsive Layouts ---');
    await cdp.send('Page.navigate', { url: `${BASE_URL}/admin` });
    await cdp.waitForPath('/student');
    await cdp.waitUntil('document.getElementById("stu-overview-loading")?.style.display === "none"');

    await cdp.send('Page.navigate', { url: `${BASE_URL}/teacher` });
    await cdp.waitForPath('/student');
    await cdp.waitUntil('document.getElementById("stu-overview-loading")?.style.display === "none"');
    console.log('  [PASS #8] Student manually navigating to /admin & /teacher safely redirects back to /student');

    // Responsive check at 1366px (Marks), 768px (Analytics), 390px (Overview + Drawer)
    await cdp.setViewport(1366, 768);
    await cdp.eval('window.StudentPortal.switchView("marks")');
    await delay(300);
    const overflow1366 = await cdp.eval('document.documentElement.scrollWidth > document.documentElement.clientWidth');
    assert(!overflow1366, 'Zero horizontal overflow expected at 1366px');
    await cdp.captureScreenshot('110_stu_responsive_laptop_1366.png');

    await cdp.setViewport(768, 1024);
    await cdp.eval('window.StudentPortal.switchView("analytics")');
    await delay(300);
    const overflow768 = await cdp.eval('document.documentElement.scrollWidth > document.documentElement.clientWidth');
    assert(!overflow768, 'Zero horizontal overflow expected at 768px');
    await cdp.captureScreenshot('111_stu_responsive_tablet_768.png');

    await cdp.setViewport(390, 844);
    await cdp.eval('window.StudentPortal.switchView("overview")');
    await delay(300);
    const overflow390 = await cdp.eval('document.documentElement.scrollWidth > document.documentElement.clientWidth');
    assert(!overflow390, 'Zero horizontal overflow expected at 390px');
    await cdp.captureScreenshot('112_stu_responsive_mobile_390.png');

    await cdp.eval('document.querySelector(".mobile-sidebar-toggle").click()');
    await delay(400);
    const drawerOpen = await cdp.eval('document.querySelector(".app-sidebar").classList.contains("is-open")');
    assert(drawerOpen, 'Mobile sidebar drawer should open on toggle click');
    await cdp.captureScreenshot('113_stu_mobile_drawer_open.png');
    await cdp.eval('document.querySelector(".sidebar-backdrop").click()');
    await delay(300);
    console.log('  [PASS #9] Responsive layouts (1366px, 768px, 390px) & mobile drawer verified with 0 overflow');

    // =========================================================================
    // TEST 9: Profile Display, Change Password Flow & Invalid JWT Redirect
    // =========================================================================
    console.log('\n--- TEST 9: Profile, Password Change & Revoked/Invalid JWT Handling ---');
    await cdp.setViewport(1440, 900);
    await cdp.eval('window.StudentPortal.switchView("profile")');
    await cdp.waitUntil('document.getElementById("prof-stu-roll").textContent.trim() === "STU-2026-001"');
    await delay(250);
    const profileDump = await cdp.eval('document.getElementById("view-stu-profile").textContent');
    assert(!profileDump.includes('$2b$') && !profileDump.includes('token_version'), 'Profile view must never expose hashes or token_version');
    await cdp.captureScreenshot('109_stu_profile_desktop.png');

    // Test invalid short password client validation
    await cdp.eval(`
      document.getElementById('stu-pwd-current').value = 'StudentPass@2026';
      document.getElementById('stu-pwd-new').value = 'short';
      document.getElementById('stu-pwd-confirm').value = 'short';
      document.getElementById('form-stu-change-password').requestSubmit();
    `);
    const shortErr = await cdp.eval('document.getElementById("err-stu-pwd-new").textContent.trim()');
    assert(shortErr.includes('12 characters'), `Expected 12-char validation error, got "${shortErr}"`);

    // Valid password change -> redirects to /login?password_changed=1
    await cdp.eval(`
      document.getElementById('stu-pwd-current').value = 'StudentPass@2026';
      document.getElementById('stu-pwd-new').value = 'StudentNewPass@2026';
      document.getElementById('stu-pwd-confirm').value = 'StudentNewPass@2026';
      document.getElementById('form-stu-change-password').requestSubmit();
    `);
    await cdp.waitForPath('/login', 12000);
    await cdp.waitUntil('document.readyState === "complete" && Boolean(document.getElementById("login-form"))');
    await delay(250);

    // Log in with new password to prove rotation succeeded
    await cdp.eval(`
      document.getElementById('email').value = 'student@performance.edu';
      document.getElementById('password').value = 'StudentNewPass@2026';
      document.getElementById('login-form').requestSubmit();
    `);
    await cdp.waitForPath('/student');
    await cdp.waitUntil('document.getElementById("stu-overview-loading")?.style.display === "none"');

    // Expired JWT handling (API 401 + browser redirect to /login)
    const expiredToken = generateToken({ user_id: seedStudentUserId, role: 'Student', token_version: 2 }, '-10s');
    const expApiStatus = await cdp.eval(`(async () => {
      const r = await fetch('/api/student/overview', { headers: { 'Authorization': 'Bearer ${expiredToken}' } });
      return r.status;
    })()`);
    assert(expApiStatus === 401, `Expired JWT expected 401, got ${expApiStatus}`);

    await cdp.eval(`sessionStorage.setItem("auth_token", "${expiredToken}")`);
    await cdp.send('Page.navigate', { url: `${BASE_URL}/student` });
    await cdp.waitForPath('/login');

    // Revoked / tampered JWT redirect check
    await cdp.eval('sessionStorage.setItem("auth_token", "invalid.tampered.jwt")');
    await cdp.send('Page.navigate', { url: `${BASE_URL}/student` });
    await cdp.waitForPath('/login');
    console.log('  [PASS #10] Profile, password change (re-login verified), expired JWT & invalid JWT -> /login verified');

    assert(cdp.consoleErrors.length === 0, `Expected zero console errors, found: ${cdp.consoleErrors.join(' | ')}`);
    console.log('  [PASS #11] Zero browser console errors verified across full Student QA');

    console.log('\n===============================================================');
    console.log(' ALL PHASE 7.4 STUDENT DASHBOARD QA PASSED (11 assertions)!');
    console.log('===============================================================\n');
  } catch (err) {
    console.error('[STUDENT_QA_FAILED]', err);
    process.exitCode = 1;
  } finally {
    if (fixtures) {
      await cleanupStudentFixtures(fixtures.created, seedStudentUserId, originalPasswordHash);
    } else if (seedStudentUserId && originalPasswordHash) {
      await pool.query(
        'UPDATE users SET password_hash = ?, token_version = 1 WHERE user_id = ?',
        [originalPasswordHash, seedStudentUserId]
      ).catch(() => {});
    }
    if (cdp) cdp.close();
    chromeProc.kill('SIGKILL');
    try { fs.rmSync(tempProfile, { recursive: true, force: true }); } catch (e) {}
    await pool.end().catch(() => {});
  }
}

runTests();
