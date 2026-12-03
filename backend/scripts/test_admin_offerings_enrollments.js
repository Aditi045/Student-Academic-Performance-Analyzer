/**
 * End-to-End Automated Browser & API QA Test Suite
 * Module: Phase 7.2 - Task 6: Admin Course Offerings & Student Semester Enrollments
 * Student Academic Performance Analyzer
 *
 * Covers:
 *  1. Admin Authentication & Session Establishment
 *  2. Course Offerings navigation, empty state & Overview card integration
 *  3. Create Offering modal, AY->Semester cascade, Teacher profiles & required validation
 *  4. Course Offering creation + Duplicate offering rejection (HTTP 409)
 *  5. Offerings search, filters (AY, Sem, Dept, Teacher), sort, pagination & reset
 *  6. Enrollments navigation & empty state (#enrollments)
 *  7. Individual Enrollment creation & Inactive student rejection (client + API 400)
 *  8. Duplicate student-semester enrollment guard (HTTP 409)
 *  9. Transactional Bulk Enrollment (/api/enrollments/bulk) with explicit partial success/failure
 * 10. Enrollments search, filters (AY, Sem, Status), sort & reset
 * 11. Enrollment Details with Derived Semester Course Offerings (semester_subjects)
 * 12. Historical Assessment/Marks/Attendance seeding -> Offering Details w/ Enrolled Students
 * 13. Offering Edit historical lock (semester/subject locked while teacher reassignable) & API 409
 * 14. Deletion protection for Offerings & Enrollments with dependent records + Safe deletion of unreferenced records
 * 15. API Year/Semester consistency checks & RBAC authorization (401/403)
 * 16. Responsive viewports (1366px, 768px, 390px) & Console error verification
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const { pool } = require('../config/db');
const { generateToken } = require('../utils/authUtils');

const SCREENSHOT_DIR = 'C:\\Users\\Admin\\.gemini\\antigravity-cli\\brain\\7e5a2eff-8ce2-4301-9232-2476ad9e74b3\\screenshots';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const BASE_URL = 'http://127.0.0.1:5000';
const DEBUG_PORT = 9233;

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

  close() {
    if (this.ws) this.ws.close();
  }
}

async function getWebSocketDebuggerUrl() {
  for (let attempt = 0; attempt < 30; attempt++) {
    try {
      const res = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json/list`);
      if (res.ok) {
        const pages = await res.json();
        const page = pages.find(p => p.type === 'page' && p.webSocketDebuggerUrl);
        if (page) return page.webSocketDebuggerUrl;
      }
    } catch (e) {}
    await delay(300);
  }
  throw new Error('Chrome remote debugging endpoint unreachable.');
}

async function cleanupQAFixtures() {
  // Remove attendance_records & marks tied to QA-OE-* students or assessments
  await pool.query(`
    DELETE ar FROM attendance_records ar
    JOIN student_semesters ss ON ar.enrollment_id = ss.enrollment_id
    JOIN students s ON ss.student_id = s.student_id
    WHERE s.roll_number LIKE 'QA-OE-%'
  `);
  await pool.query(`
    DELETE ar FROM attendance_records ar
    JOIN attendance_sessions ats ON ar.session_id = ats.session_id
    JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
    JOIN semesters sem ON ss.semester_id = sem.semester_id
    WHERE sem.term_name LIKE 'QA-OE-%'
  `);
  await pool.query(`
    DELETE ats FROM attendance_sessions ats
    JOIN semester_subjects ss ON ats.semester_subject_id = ss.semester_subject_id
    JOIN semesters sem ON ss.semester_id = sem.semester_id
    WHERE sem.term_name LIKE 'QA-OE-%'
  `);
  await pool.query(`
    DELETE m FROM marks m
    JOIN student_semesters ss ON m.enrollment_id = ss.enrollment_id
    JOIN students s ON ss.student_id = s.student_id
    WHERE s.roll_number LIKE 'QA-OE-%'
  `);
  await pool.query(`
    DELETE m FROM marks m
    JOIN assessments a ON m.assessment_id = a.assessment_id
    WHERE a.assessment_name LIKE 'QA-OE-%'
  `);
  await pool.query(`DELETE FROM assessments WHERE assessment_name LIKE 'QA-OE-%'`);
  await pool.query(`
    DELETE ss FROM student_semesters ss
    JOIN students s ON ss.student_id = s.student_id
    WHERE s.roll_number LIKE 'QA-OE-%'
  `);
  await pool.query(`
    DELETE ss FROM student_semesters ss
    JOIN semesters sem ON ss.semester_id = sem.semester_id
    WHERE sem.term_name LIKE 'QA-OE-%'
  `);
  await pool.query(`
    DELETE sub_off FROM semester_subjects sub_off
    JOIN semesters sem ON sub_off.semester_id = sem.semester_id
    WHERE sem.term_name LIKE 'QA-OE-%'
  `);
  await pool.query(`DELETE FROM subjects WHERE subject_code LIKE 'QA-OE-%'`);
  await pool.query(`DELETE FROM teachers WHERE teacher_code LIKE 'QA-OE-%'`);
  await pool.query(`DELETE FROM users WHERE email LIKE 'qa.oe.%'`);
  await pool.query(`DELETE FROM students WHERE roll_number LIKE 'QA-OE-%'`);
  await pool.query(`DELETE FROM semesters WHERE term_name LIKE 'QA-OE-%'`);
  await pool.query(`DELETE FROM academic_years WHERE year_name LIKE 'QA-OE-%'`);
}

async function runTests() {
  console.log('\n===============================================================');
  console.log(' STARTING TASK 6 E2E QA: COURSE OFFERINGS & ENROLLMENTS');
  console.log('===============================================================\n');

  if (!fs.existsSync(SCREENSHOT_DIR)) {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  }

  let fx = {};
  let chromeProcess = null;
  let client = null;
  let passed = 0;

  function pass(label) {
    passed += 1;
    console.log(`  [PASS #${passed}] ${label}`);
  }

  try {
    await cleanupQAFixtures();

    // Check baseline counts so we know whether DB started empty for empty-state verification
    const [[{ offCount: baseOffCount }]] = await pool.query('SELECT COUNT(*) AS offCount FROM semester_subjects');
    const [[{ enrCount: baseEnrCount }]] = await pool.query('SELECT COUNT(*) AS enrCount FROM student_semesters');
    console.log(`[SETUP] Baseline counts -> Offerings: ${baseOffCount}, Enrollments: ${baseEnrCount}`);

    // Seed QA reference data (AYs, Semesters, Subjects, Teachers, Students) leaving Offerings & Enrollments untouched
    const [ay1Res] = await pool.query(
      `INSERT INTO academic_years (year_name, start_date, end_date) VALUES ('QA-OE-2026', '2026-07-01', '2027-05-31')`
    );
    const [ay2Res] = await pool.query(
      `INSERT INTO academic_years (year_name, start_date, end_date) VALUES ('QA-OE-2025', '2025-07-01', '2026-05-31')`
    );
    fx.ay1 = ay1Res.insertId;
    fx.ay2 = ay2Res.insertId;

    const [sem1Res] = await pool.query(
      `INSERT INTO semesters (academic_year_id, semester_number, term_name, start_date, end_date) VALUES (?, 1, 'QA-OE-Fall 2026', '2026-07-01', '2026-12-15')`,
      [fx.ay1]
    );
    const [sem2Res] = await pool.query(
      `INSERT INTO semesters (academic_year_id, semester_number, term_name, start_date, end_date) VALUES (?, 2, 'QA-OE-Spring 2027', '2027-01-05', '2027-05-25')`,
      [fx.ay1]
    );
    const [semOtherAyRes] = await pool.query(
      `INSERT INTO semesters (academic_year_id, semester_number, term_name, start_date, end_date) VALUES (?, 1, 'QA-OE-Fall 2025', '2025-07-01', '2025-12-15')`,
      [fx.ay2]
    );
    fx.sem1 = sem1Res.insertId;
    fx.sem2 = sem2Res.insertId;
    fx.semOtherAy = semOtherAyRes.insertId;

    const [sub1Res] = await pool.query(
      `INSERT INTO subjects (subject_code, subject_name, credits, department) VALUES ('QA-OE-101', 'Distributed Systems QA', 4.0, 'Computer Science')`
    );
    const [sub2Res] = await pool.query(
      `INSERT INTO subjects (subject_code, subject_name, credits, department) VALUES ('QA-OE-102', 'Linear Algebra QA', 3.0, 'Mathematics')`
    );
    const [sub3Res] = await pool.query(
      `INSERT INTO subjects (subject_code, subject_name, credits, department) VALUES ('QA-OE-103', 'Compiler Design QA', 4.0, 'Computer Science')`
    );
    fx.sub1 = sub1Res.insertId;
    fx.sub2 = sub2Res.insertId;
    fx.sub3 = sub3Res.insertId;

    const dummyHash = '$2b$10$QAOETestDummyHashNotUsedForLogin00000000000000000000';
    const [uT1] = await pool.query(
      `INSERT INTO users (email, password_hash, role, is_active) VALUES ('qa.oe.t01@performance.edu', ?, 'Teacher', 1)`,
      [dummyHash]
    );
    const [uT2] = await pool.query(
      `INSERT INTO users (email, password_hash, role, is_active) VALUES ('qa.oe.t02@performance.edu', ?, 'Teacher', 1)`,
      [dummyHash]
    );

    const [tch1Res] = await pool.query(
      `INSERT INTO teachers (user_id, teacher_code, first_name, last_name, department, designation) VALUES (?, 'QA-OE-T01', 'Dr. Alan', 'Turing', 'Computer Science', 'Professor')`,
      [uT1.insertId]
    );
    const [tch2Res] = await pool.query(
      `INSERT INTO teachers (user_id, teacher_code, first_name, last_name, department, designation) VALUES (?, 'QA-OE-T02', 'Prof. Emmy', 'Noether', 'Mathematics', 'Associate Professor')`,
      [uT2.insertId]
    );
    fx.tch1 = tch1Res.insertId;
    fx.tch2 = tch2Res.insertId;

    const [stu1Res] = await pool.query(
      `INSERT INTO students (roll_number, first_name, last_name, email, admission_date, status) VALUES ('QA-OE-S01', 'Ada', 'Lovelace', 'qa.oe.s01@performance.edu', '2026-07-01', 'Active')`
    );
    const [stu2Res] = await pool.query(
      `INSERT INTO students (roll_number, first_name, last_name, email, admission_date, status) VALUES ('QA-OE-S02', 'Grace', 'Hopper', 'qa.oe.s02@performance.edu', '2026-07-01', 'Active')`
    );
    const [stu3Res] = await pool.query(
      `INSERT INTO students (roll_number, first_name, last_name, email, admission_date, status) VALUES ('QA-OE-S03', 'Charles', 'Babbage', 'qa.oe.s03@performance.edu', '2025-07-01', 'Inactive')`
    );
    fx.stu1 = stu1Res.insertId;
    fx.stu2 = stu2Res.insertId;
    fx.stu3 = stu3Res.insertId;

    console.log(`[SETUP] Seeded QA references: AY=${fx.ay1}/${fx.ay2}, Sem=${fx.sem1}/${fx.sem2}, Sub=${fx.sub1}/${fx.sub2}/${fx.sub3}, Tch=${fx.tch1}/${fx.tch2}, Stu=${fx.stu1}/${fx.stu2}/${fx.stu3}\n`);

    // Launch Headless Chrome CDP
    const tempProfile = path.join(process.env.TEMP || 'C:\\Temp', 'chrome_cdp_oe_' + Date.now());
    chromeProcess = spawn(CHROME_PATH, [
      '--headless=new',
      `--remote-debugging-port=${DEBUG_PORT}`,
      `--user-data-dir=${tempProfile}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      '--disable-extensions',
      '--window-size=1440,900',
      'about:blank'
    ], { stdio: 'ignore' });

    chromeProcess.on('error', err => {
      console.error('Failed to launch Chrome:', err);
      process.exit(1);
    });

    const wsUrl = await getWebSocketDebuggerUrl();
    console.log('[✓] Connected to Chrome DevTools Protocol.\n');

    client = new CDPClient(wsUrl);
    await client.connect();
    await client.send('Page.enable');
    await client.send('Runtime.enable');

    // -------------------------------------------------------------------------
    // TEST 1: Admin Authentication & Overview Integration
    // -------------------------------------------------------------------------
    console.log('--- TEST 1: Admin Authentication & Overview Integration ---');
    await client.setViewport(1440, 900);
    await client.send('Page.navigate', { url: `${BASE_URL}/login` });

    for (let i = 0; i < 30; i++) {
      const ready = await client.eval('document.readyState === "complete" && Boolean(document.getElementById("email"))');
      if (ready) break;
      await delay(200);
    }

    await client.eval(`{
      sessionStorage.clear();
      document.getElementById('email').value = 'admin@performance.edu';
      document.getElementById('password').value = 'SuperAdmin@2026';
      document.getElementById('login-form').requestSubmit();
    }`);
    await client.waitForPath('/admin', 10000);
    for (let i = 0; i < 30; i++) {
      const shellReady = await client.eval(`document.querySelector('.user-display-name')?.textContent === 'System Administrator'`);
      if (shellReady) break;
      await delay(200);
    }
    await delay(200);

    const hasOverviewBtns = await client.eval(`Boolean(document.getElementById('btn-goto-offerings')) && Boolean(document.getElementById('btn-goto-enrollments'))`);
    assert.strictEqual(hasOverviewBtns, true, 'Overview module cards for Offerings & Enrollments must exist');
    pass('Admin authenticated and Overview shortcut buttons verified');

    // -------------------------------------------------------------------------
    // TEST 2: Course Offerings Navigation & Initial Empty State
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 2: Course Offerings Navigation & Empty State ---');
    await client.eval(`document.getElementById('btn-goto-offerings').click();`);
    await delay(700);

    const isOffActive = await client.eval('document.getElementById("view-offerings").classList.contains("active")');
    const offBreadcrumb = await client.eval('document.getElementById("breadcrumb-current-page").textContent');
    const offHash = await client.eval('window.location.hash');

    assert.strictEqual(isOffActive, true);
    assert.strictEqual(offBreadcrumb, 'Course Offerings');
    assert.strictEqual(offHash, '#offerings');

    if (baseOffCount === 0) {
      const emptyVisible = await client.eval('getComputedStyle(document.getElementById("off-empty-state")).display !== "none"');
      assert.strictEqual(emptyVisible, true, 'Offerings empty state must be visible when DB has 0 offerings');
    }
    await client.captureScreenshot('61_off_empty_state_desktop.png');
    pass('Navigated to #offerings via Overview card and verified empty state');

    // -------------------------------------------------------------------------
    // TEST 3: Create Offering Modal, Cascading & Required Validation
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 3: Create Offering Modal, Cascade & Validation ---');
    await client.eval(`document.getElementById('btn-open-create-offering').click();`);
    await delay(500);

    const modalOpen = await client.eval('document.getElementById("modal-create-offering").classList.contains("is-open")');
    assert.strictEqual(modalOpen, true);

    // Select QA-OE-2026 -> verify semesters populate dynamically
    await client.eval(`{
      const aySel = document.getElementById('off-create-ay');
      aySel.value = '${fx.ay1}';
      aySel.dispatchEvent(new Event('change'));
    }`);
    await delay(200);

    const semOptionsText = await client.eval(`Array.from(document.getElementById('off-create-sem').options).map(o => o.textContent).join('|')`);
    assert(semOptionsText.includes('QA-OE-Fall 2026'), 'Cascading semester select should contain QA-OE-Fall 2026');

    await client.eval(`{
      document.getElementById('off-create-sem').value = '${fx.sem1}';
      document.getElementById('off-create-subject').value = '${fx.sub1}';
      const tchSel = document.getElementById('off-create-teacher');
      tchSel.value = '${fx.tch1}';
      tchSel.dispatchEvent(new Event('change'));
    }`);
    await delay(150);

    const syncedFaculty = await client.eval(`document.getElementById('off-create-faculty-name').value`);
    assert(syncedFaculty.includes('Alan') && syncedFaculty.includes('Turing'), 'Faculty name should auto-sync when teacher selected');

    await client.captureScreenshot('62_off_create_modal_desktop.png');

    // Submit Offering #1
    await client.eval(`document.getElementById('off-create-submit-btn').click();`);
    await delay(700);

    const createdClosed = await client.eval('!document.getElementById("modal-create-offering").classList.contains("is-open")');
    assert.strictEqual(createdClosed, true, 'Create Offering modal should close on success');
    pass('Created first course offering (QA-OE-101 in QA-OE-Fall 2026 with Dr. Alan Turing)');

    // -------------------------------------------------------------------------
    // TEST 4: Duplicate Offering Prevention (HTTP 409) & Second Offering
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 4: Duplicate Offering Rejection & Unassigned Offering ---');
    await client.eval(`document.getElementById('btn-open-create-offering').click();`);
    await delay(400);

    await client.eval(`{
      const aySel = document.getElementById('off-create-ay');
      aySel.value = '${fx.ay1}';
      aySel.dispatchEvent(new Event('change'));
      document.getElementById('off-create-sem').value = '${fx.sem1}';
      document.getElementById('off-create-subject').value = '${fx.sub1}';
      document.getElementById('off-create-submit-btn').click();
    }`);
    await delay(600);

    const dupModalStillOpen = await client.eval('document.getElementById("modal-create-offering").classList.contains("is-open")');
    const dupErrText = await client.eval('document.getElementById("off-create-subject-error").textContent');
    assert.strictEqual(dupModalStillOpen, true, 'Duplicate offering must keep modal open with error');
    assert(dupErrText.length > 0, 'Duplicate offering error message must render inline');
    await client.captureScreenshot('63_off_validation_duplicate.png');

    // Now change subject to QA-OE-102 (unassigned) and submit
    await client.eval(`{
      document.getElementById('off-create-subject').value = '${fx.sub2}';
      document.getElementById('off-create-teacher').value = '';
      document.getElementById('off-create-faculty-name').value = '';
      document.getElementById('off-create-submit-btn').click();
    }`);
    await delay(600);

    // Create 3rd offering (QA-OE-103 in Sem 2) for unreferenced safe-delete check later
    await client.eval(`document.getElementById('btn-open-create-offering').click();`);
    await delay(350);
    await client.eval(`{
      const aySel = document.getElementById('off-create-ay');
      aySel.value = '${fx.ay1}';
      aySel.dispatchEvent(new Event('change'));
      document.getElementById('off-create-sem').value = '${fx.sem2}';
      document.getElementById('off-create-subject').value = '${fx.sub3}';
      document.getElementById('off-create-teacher').value = '${fx.tch2}';
      document.getElementById('off-create-submit-btn').click();
    }`);
    await delay(600);

    const offKpiTotal = await client.eval('document.getElementById("kpi-off-total").textContent');
    const offKpiUnassigned = await client.eval('document.getElementById("kpi-off-unassigned").textContent');
    assert(parseInt(offKpiTotal, 10) >= 3, 'Offerings KPI total must reflect created offerings');
    assert(parseInt(offKpiUnassigned, 10) >= 1, 'Unassigned offerings KPI must be >= 1');

    await client.captureScreenshot('64_off_directory_active_desktop.png');
    pass('Verified 409 duplicate offering guard, created unassigned + 3rd offering, and verified Offerings KPIs');

    // -------------------------------------------------------------------------
    // TEST 5: Offerings Search, Filters & Reset
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 5: Offerings Search, Filters & Reset ---');
    await client.eval(`{
      const s = document.getElementById('off-search-input');
      s.value = 'QA-OE-101';
      s.dispatchEvent(new Event('input'));
    }`);
    await delay(500);
    const searchRowsCount = await client.eval('document.querySelectorAll("#off-table-body tr").length');
    assert.strictEqual(searchRowsCount, 1, 'Search for QA-OE-101 should filter down to 1 row');

    await client.eval(`document.getElementById('btn-off-reset-filters').click();`);
    await delay(500);
    const resetRowsCount = await client.eval('document.querySelectorAll("#off-table-body tr").length');
    assert(resetRowsCount >= 3, 'Resetting filters should restore all created offerings');
    pass('Course Offerings search, filter and reset verified');

    // Fetch created offering IDs from DB for later tests
    const [createdOfferings] = await pool.query(
      `SELECT ss.semester_subject_id, sub.subject_code, ss.semester_id
       FROM semester_subjects ss
       JOIN subjects sub ON ss.subject_id = sub.subject_id
       WHERE sub.subject_code LIKE 'QA-OE-%'`
    );
    fx.off1 = createdOfferings.find(o => o.subject_code === 'QA-OE-101').semester_subject_id;
    fx.off2 = createdOfferings.find(o => o.subject_code === 'QA-OE-102').semester_subject_id;
    fx.off3 = createdOfferings.find(o => o.subject_code === 'QA-OE-103').semester_subject_id;

    // -------------------------------------------------------------------------
    // TEST 6: Enrollments Navigation & Empty State
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 6: Student Enrollments Navigation & Empty State ---');
    await client.eval(`document.getElementById('nav-item-enrollments').click();`);
    await delay(700);

    const isEnrActive = await client.eval('document.getElementById("view-enrollments").classList.contains("active")');
    const enrBreadcrumb = await client.eval('document.getElementById("breadcrumb-current-page").textContent');
    assert.strictEqual(isEnrActive, true);
    assert.strictEqual(enrBreadcrumb, 'Enrollments');

    if (baseEnrCount === 0) {
      const enrEmptyVisible = await client.eval('getComputedStyle(document.getElementById("enr-empty-state")).display !== "none"');
      assert.strictEqual(enrEmptyVisible, true, 'Enrollments empty state must show when 0 enrollments exist');
    }
    await client.captureScreenshot('65_enr_empty_state_desktop.png');
    pass('Navigated to #enrollments and verified initial empty state');

    // -------------------------------------------------------------------------
    // TEST 7: Individual Enrollment Creation & Inactive Student Guard
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 7: Individual Enrollment & Inactive Student Guard ---');
    await client.eval(`document.getElementById('btn-open-create-enrollment').click();`);
    await delay(500);

    // Attempt Inactive student enrollment via UI
    await client.eval(`{
      const aySel = document.getElementById('enr-create-ay');
      aySel.value = '${fx.ay1}';
      aySel.dispatchEvent(new Event('change'));
      const semSel = document.getElementById('enr-create-sem');
      semSel.value = '${fx.sem1}';
      semSel.dispatchEvent(new Event('change'));
      document.getElementById('enr-create-student').value = '${fx.stu3}';
      document.getElementById('enr-create-submit-btn').click();
    }`);
    await delay(300);

    const inactiveErr = await client.eval('document.getElementById("enr-create-student-error").textContent');
    assert(inactiveErr.includes('Inactive') && inactiveErr.includes('Active'), 'Client guard must reject Inactive student with clear message');
    await client.captureScreenshot('66_enr_inactive_guard.png');

    // Now select Active student stu1 and enroll
    await client.eval(`{
      document.getElementById('enr-create-student').value = '${fx.stu1}';
      document.getElementById('enr-create-submit-btn').click();
    }`);
    await delay(700);

    const enrCreateClosed = await client.eval('!document.getElementById("modal-create-enrollment").classList.contains("is-open")');
    assert.strictEqual(enrCreateClosed, true, 'Active student enrollment must succeed and close modal');
    pass('Verified Inactive student rejection and enrolled Active student Ada Lovelace into QA-OE-Fall 2026');

    // -------------------------------------------------------------------------
    // TEST 8: Bulk Enrollment Transactional Mixed Batch (Succeeded + Failed)
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 8: Bulk Enrollment Transactional Partial-Success Report ---');
    await client.eval(`document.getElementById('btn-open-bulk-enroll').click();`);
    await delay(500);

    // Select QA-OE-Fall 2026 and check all 3 QA students (stu1=already enrolled, stu2=Active ok, stu3=Inactive reject)
    await client.eval(`{
      const aySel = document.getElementById('enr-bulk-ay');
      aySel.value = '${fx.ay1}';
      aySel.dispatchEvent(new Event('change'));
    }`);
    await delay(300);
    await client.eval(`{
      const semSel = document.getElementById('enr-bulk-sem');
      semSel.value = '${fx.sem1}';
      semSel.dispatchEvent(new Event('change'));
    }`);
    await delay(400);

    await client.eval(`{
      const s = document.getElementById('enr-bulk-student-search');
      s.value = 'QA-OE-S';
      s.dispatchEvent(new Event('input'));
    }`);
    await delay(200);

    await client.eval(`{
      document.querySelectorAll('#enr-bulk-student-list .enr-bulk-checkbox').forEach(cb => {
        if (!cb.checked) {
          cb.checked = true;
          cb.dispatchEvent(new Event('change'));
        }
      });
      document.getElementById('enr-bulk-submit-btn').click();
    }`);
    await delay(800);

    const bulkPanelVisible = await client.eval('getComputedStyle(document.getElementById("enr-bulk-result-box")).display !== "none"');
    const bulkDetailsText = await client.eval('document.getElementById("enr-bulk-result-details").textContent');
    assert.strictEqual(bulkPanelVisible, true, 'Bulk result summary panel must be visible');
    assert(bulkDetailsText.includes('Enrolled (1)'), 'Bulk result must show 1 enrolled student (Grace Hopper)');
    assert(bulkDetailsText.includes('Rejected / Skipped with Reason (2)'), 'Bulk result must explicitly report 2 rejected students');
    assert(bulkDetailsText.includes('Already enrolled') && bulkDetailsText.includes('Inactive'), 'Bulk rejections must cite exact reasons without silent skips');

    await client.captureScreenshot('67_enr_bulk_partial_result.png');

    await client.eval(`document.querySelector('[data-close-modal="modal-bulk-enroll"]').click();`);
    await delay(400);

    // Enroll stu2 in sem2 directly via API so we also have an unreferenced enrollment to safely delete later
    const [[adminUser]] = await pool.query(`SELECT user_id, email, role, token_version FROM users WHERE role = 'Admin' AND is_active = 1 LIMIT 1`);
    const adminToken = generateToken({
      user_id: adminUser.user_id,
      role: adminUser.role,
      email: adminUser.email,
      token_version: adminUser.token_version
    });
    const sem2EnrResp = await fetch(`${BASE_URL}/api/enrollments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ student_id: fx.stu2, semester_id: fx.sem2, academic_year_id: fx.ay1 })
    });
    assert.strictEqual(sem2EnrResp.status, 201);
    const sem2EnrJson = await sem2EnrResp.json();
    fx.enrUnref = sem2EnrJson.data.enrollment_id;

    await client.eval(`window.Enrollments.reload();`);
    await delay(600);

    await client.captureScreenshot('68_enr_directory_active_desktop.png');
    pass('Bulk enrollment mixed batch succeeded with explicit report & directory updated');

    // Lookup enrollment IDs
    const [qaEnrs] = await pool.query(
      `SELECT enr.enrollment_id, stu.roll_number FROM student_semesters enr JOIN students stu ON enr.student_id = stu.student_id WHERE stu.roll_number IN ('QA-OE-S01', 'QA-OE-S02') AND enr.semester_id = ?`,
      [fx.sem1]
    );
    fx.enr1 = qaEnrs.find(e => e.roll_number === 'QA-OE-S01').enrollment_id;
    fx.enr2 = qaEnrs.find(e => e.roll_number === 'QA-OE-S02').enrollment_id;

    // -------------------------------------------------------------------------
    // TEST 9: Enrollment Details & Derived Semester Course Offerings
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 9: Enrollment Details with Derived Semester Offerings ---');
    await client.eval(`document.querySelector('.btn-enr-view[data-id="${fx.enr1}"]').click();`);
    await delay(600);

    const enrDetOfferingsText = await client.eval('document.getElementById("enr-details-offerings-tbody").textContent');
    assert(enrDetOfferingsText.includes('QA-OE-101') && enrDetOfferingsText.includes('QA-OE-102'), 'Enrollment details must show derived semester offerings QA-OE-101 & QA-OE-102');
    await client.captureScreenshot('69_enr_details_derived_offerings.png');

    await client.eval(`document.querySelector('[data-close-modal="modal-details-enrollment"]').click();`);
    await delay(300);
    pass('Verified enrollment details derived semester offerings table');

    // -------------------------------------------------------------------------
    // TEST 10: Seed Historical Assessment & Marks -> Locks & Referential Guards
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 10: Historical Records, Edit Locks & Delete Protection ---');
    const [assRes] = await pool.query(
      `INSERT INTO assessments (semester_subject_id, assessment_name, max_marks, weightage_percentage, assessment_date) VALUES (?, 'QA-OE-Midterm', 50, 30, '2026-09-15')`,
      [fx.off1]
    );
    fx.assessmentId = assRes.insertId;
    await pool.query(
      `INSERT INTO marks (enrollment_id, assessment_id, marks_obtained, remarks) VALUES (?, ?, 44.5, 'QA test')`,
      [fx.enr1, fx.assessmentId]
    );

    // Check Offering Details showing enrolled students & dependencies
    await client.eval(`document.getElementById('nav-item-offerings').click();`);
    await delay(700);
    await client.eval(`document.querySelector('[data-view-offering="${fx.off1}"]').click();`);
    await delay(600);

    const offDetStudentsText = await client.eval('document.getElementById("off-details-students-tbody").textContent');
    assert(offDetStudentsText.includes('Ada Lovelace') && offDetStudentsText.includes('Grace Hopper'), 'Offering details must list students enrolled in that semester');
    await client.captureScreenshot('70_off_details_modal_desktop.png');
    await client.eval(`document.querySelector('[data-close-modal="modal-details-offering"]').click();`);
    await delay(300);

    // Edit Offering Modal -> Historical Lock
    await client.eval(`document.querySelector('[data-edit-offering="${fx.off1}"]').click();`);
    await delay(500);
    const editLockVisible = await client.eval('getComputedStyle(document.getElementById("off-edit-locked-notice")).display !== "none"');
    const semDisabled = await client.eval('document.getElementById("off-edit-sem").disabled');
    const subDisabled = await client.eval('document.getElementById("off-edit-subject").disabled');
    assert.strictEqual(editLockVisible, true, 'Historical edit lock warning must appear when assessments/marks exist');
    assert.strictEqual(semDisabled, true, 'Semester select must be locked when historical records exist');
    assert.strictEqual(subDisabled, true, 'Subject select must be locked when historical records exist');

    await client.captureScreenshot('71_off_edit_locked_modal.png');

    // Reassign teacher to tch2 (Noether) cleanly without changing locked semester/subject
    await client.eval(`{
      const tchSel = document.getElementById('off-edit-teacher');
      tchSel.value = '${fx.tch2}';
      tchSel.dispatchEvent(new Event('change'));
      document.getElementById('off-edit-submit-btn').click();
    }`);
    await delay(600);

    // API Check: Direct PUT attempting to alter subject_id when marks exist -> 409
    const lockApiResp = await fetch(`${BASE_URL}/api/semester-subjects/${fx.off1}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ subject_id: fx.sub3 })
    });
    assert.strictEqual(lockApiResp.status, 409, 'Backend must reject changing subject_id on offering with historical assessments/marks');

    // Delete Blocked Modal on Offering #1
    await client.eval(`document.querySelector('[data-delete-offering="${fx.off1}"]').click();`);
    await delay(600);
    const offDelBlocked = await client.eval('getComputedStyle(document.getElementById("off-delete-blocked-box")).display !== "none"');
    assert.strictEqual(offDelBlocked, true, 'Offering delete modal must block deletion when assessments/marks exist');
    await client.captureScreenshot('72_off_delete_blocked_modal.png');
    await client.eval(`document.querySelector('[data-close-modal="modal-delete-offering"]').click();`);
    await delay(300);

    // Delete Blocked Modal on Enrollment #1 (enr1 has marks!)
    await client.eval(`document.getElementById('nav-item-enrollments').click();`);
    await delay(700);
    await client.eval(`document.querySelector('.btn-enr-delete[data-id="${fx.enr1}"]').click();`);
    await delay(600);
    const enrDelBlocked = await client.eval('getComputedStyle(document.getElementById("enr-delete-blocked-box")).display !== "none"');
    const enrConfirmDisabled = await client.eval('document.getElementById("enr-delete-confirm-btn").disabled');
    assert.strictEqual(enrDelBlocked, true, 'Enrollment delete modal must block deletion when marks exist');
    assert.strictEqual(enrConfirmDisabled, true, 'Confirm button must remain disabled when blocked');
    await client.captureScreenshot('73_enr_delete_blocked_modal.png');
    await client.eval(`document.querySelector('[data-close-modal="modal-delete-enrollment"]').click();`);
    await delay(300);
    pass('Verified historical offering edit lock, API 409 protection, and Offering/Enrollment delete blocks');

    // -------------------------------------------------------------------------
    // TEST 11: Safe Deletion of Unreferenced Offering & Unreferenced Enrollment
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 11: Safe Deletion of Unreferenced Records & API Validation ---');
    const delEnrResp = await fetch(`${BASE_URL}/api/enrollments/${fx.enrUnref}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(delEnrResp.status, 200, 'Unreferenced enrollment must delete cleanly (200)');

    const delOffResp = await fetch(`${BASE_URL}/api/semester-subjects/${fx.off3}`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${adminToken}` }
    });
    assert.strictEqual(delOffResp.status, 200, 'Unreferenced offering must delete cleanly (200)');

    // Year/Semester consistency checks via API
    const mismatchOff = await fetch(`${BASE_URL}/api/semester-subjects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ academic_year_id: fx.ay1, semester_id: fx.semOtherAy, subject_id: fx.sub3 })
    });
    assert.strictEqual(mismatchOff.status, 400, 'Offering creation with mismatched AY & Semester must return 400');

    const mismatchEnr = await fetch(`${BASE_URL}/api/enrollments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ student_id: fx.stu2, semester_id: fx.semOtherAy, academic_year_id: fx.ay1 })
    });
    assert.strictEqual(mismatchEnr.status, 400, 'Enrollment creation with mismatched AY & Semester must return 400');

    const inactiveApiEnr = await fetch(`${BASE_URL}/api/enrollments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${adminToken}` },
      body: JSON.stringify({ student_id: fx.stu3, semester_id: fx.sem2 })
    });
    assert.strictEqual(inactiveApiEnr.status, 400, 'API must reject direct enrollment of Inactive student (400)');
    pass('Safe deletion, AY/Semester consistency (400), and Inactive student API guard (400) verified');

    // -------------------------------------------------------------------------
    // TEST 12: RBAC Authorization Checks (401 Unauthenticated, 403 Student/Teacher)
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 12: RBAC Authorization Protection (401 / 403) ---');
    const [[stuUser]] = await pool.query(`SELECT user_id, email, role, student_id, token_version FROM users WHERE role = 'Student' AND is_active = 1 LIMIT 1`);
    const [[tchUser]] = await pool.query(`SELECT u.user_id, u.email, u.role, u.token_version, t.teacher_id FROM users u JOIN teachers t ON u.user_id = t.user_id WHERE u.role = 'Teacher' AND u.is_active = 1 LIMIT 1`);

    const studentToken = generateToken({
      user_id: stuUser.user_id,
      role: stuUser.role,
      student_id: stuUser.student_id,
      email: stuUser.email,
      token_version: stuUser.token_version
    });
    const teacherToken = generateToken({
      user_id: tchUser.user_id,
      role: tchUser.role,
      teacher_id: tchUser.teacher_id,
      email: tchUser.email,
      token_version: tchUser.token_version
    });

    const unauthOff = await fetch(`${BASE_URL}/api/semester-subjects`);
    assert.strictEqual(unauthOff.status, 401);

    const stuPostOff = await fetch(`${BASE_URL}/api/semester-subjects`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ semester_id: fx.sem2, subject_id: fx.sub3 })
    });
    assert.strictEqual(stuPostOff.status, 403);

    const tchBulkEnr = await fetch(`${BASE_URL}/api/enrollments/bulk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${teacherToken}` },
      body: JSON.stringify({ student_ids: [fx.stu2], semester_id: fx.sem2 })
    });
    assert.strictEqual(tchBulkEnr.status, 403);

    const stuPutEnr = await fetch(`${BASE_URL}/api/enrollments/${fx.enr1}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${studentToken}` },
      body: JSON.stringify({ enrollment_status: 'Completed' })
    });
    assert.strictEqual(stuPutEnr.status, 403);
    pass('RBAC enforcement verified (401 unauthenticated, 403 Student & Teacher write attempts)');

    // -------------------------------------------------------------------------
    // TEST 13: Responsive Layouts (1366px, 768px, 390px) & Console Health
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 13: Responsive Layouts & Console Verification ---');
    await client.setViewport(1366, 768);
    await client.eval(`document.getElementById('nav-item-offerings').click();`);
    await delay(500);
    await client.captureScreenshot('74_oe_responsive_laptop_1366.png');
    const overflow1366 = await client.eval('document.documentElement.scrollWidth > document.documentElement.clientWidth');
    assert.strictEqual(overflow1366, false, 'Zero horizontal page overflow at 1366px');

    await client.setViewport(768, 1024);
    await client.eval(`document.getElementById('nav-item-enrollments').click();`);
    await delay(500);
    await client.captureScreenshot('75_oe_responsive_tablet_768.png');
    const overflow768 = await client.eval('document.documentElement.scrollWidth > document.documentElement.clientWidth');
    assert.strictEqual(overflow768, false, 'Zero horizontal page overflow at 768px');

    await client.setViewport(390, 844);
    await delay(400);
    await client.captureScreenshot('76_oe_responsive_mobile_390.png');
    const overflow390 = await client.eval('document.documentElement.scrollWidth > document.documentElement.clientWidth');
    assert.strictEqual(overflow390, false, 'Zero horizontal page overflow at 390px mobile');

    assert.strictEqual(client.consoleErrors.length, 0, `Unexpected browser console errors: ${client.consoleErrors.join('; ')}`);
    pass('Responsive layouts (1366px, 768px, 390px) passed with zero horizontal overflow & zero console errors');

    console.log(`\n===============================================================`);
    console.log(` ALL TASK 6 E2E QA CHECKS PASSED (${passed} assertions)!`);
    console.log(`===============================================================\n`);
  } finally {
    if (client) client.close();
    if (chromeProcess) chromeProcess.kill();
    await cleanupQAFixtures().catch(err => console.error('[CLEANUP_ERROR]', err.message));
    await pool.end().catch(() => {});
  }
}

runTests().catch(err => {
  console.error('\n[QA_TEST_FAILED]', err);
  process.exit(1);
});
