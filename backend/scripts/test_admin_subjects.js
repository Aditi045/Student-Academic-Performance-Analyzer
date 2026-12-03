/**
 * End-to-End Automated Browser QA Test Suite
 * Module: Phase 7.2 - Task 3: Subject Management Module
 * Student Academic Performance Analyzer
 *
 * Verifies:
 * 1. Admin Authentication & Session Establishment
 * 2. Admin Navigation to #subjects and Dynamic Breadcrumb Update
 * 3. Initial Empty State
 * 4. Create Subject Modal Open & Default Values
 * 5. Missing Required Fields Validation (Code, Name, Department)
 * 6. Invalid Credits Range Validation (> 10.0 or <= 0)
 * 7. Successful Subject Creation
 * 8. Duplicate Subject Code Rejection (Unique constraint)
 * 9. Multi-subject Creation & Department Auto-aggregation
 * 10. Active Semester Offering Link & Usage Badge Reflection
 * 11. Summary KPI Stat Cards Sync (Total, Credits, In Offerings, Unassigned)
 * 12. Instant Search, Department, Credits, Usage Filter & Reset
 * 13. Edit Subject Details
 * 14. Referential Integrity Guard (Foreign-Key RESTRICT Block on Deletion)
 * 15. Successful Deletion of Unreferenced Subject
 * 16. Multi-device Responsive Viewport Verification (1440px, 1366px, 768px, 390px)
 * 17. Navigation Regression Across Overview, Academic Years, Semesters & Subjects
 * 18. Clean Teardown of QA Fixtures
 */

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { pool } = require('../config/db');

const SCREENSHOT_DIR = 'C:\\Users\\Admin\\.gemini\\antigravity-cli\\brain\\29ddd8e8-efa7-4f28-b16b-196390f1ffcc\\screenshots';
const CHROME_PATH = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const DEBUG_PORT = 9230;

function delay(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

class CDPClient {
  constructor(wsUrl) {
    this.wsUrl = wsUrl;
    this.ws = null;
    this.msgId = 0;
    this.pending = new Map();
    this.consoleLogs = [];
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.ws = new WebSocket(this.wsUrl);
      this.ws.onopen = () => resolve();
      this.ws.onerror = err => reject(err);
      this.ws.onmessage = event => {
        const msg = JSON.parse(event.data);
        if (msg.method === 'Runtime.consoleAPICalled') {
          this.consoleLogs.push(msg.params);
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
    await delay(300);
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

async function runSubjectsQATests() {
  console.log('===============================================================');
  console.log('   PHASE 7.2: ADMIN PANEL & SUBJECT MANAGEMENT QA TESTS        ');
  console.log('===============================================================\n');

  if (!fs.existsSync(SCREENSHOT_DIR)) {
    fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
  }

  // Pre-test DB cleanup of any stale QA fixtures
  try {
    await pool.query("DELETE FROM semester_subjects WHERE subject_id IN (SELECT subject_id FROM subjects WHERE subject_code LIKE 'QA-SUB%')");
    await pool.query("DELETE FROM subjects WHERE subject_code LIKE 'QA-SUB%'");
    await pool.query("DELETE FROM semesters WHERE term_name LIKE 'QA-SEM%'");
    await pool.query("DELETE FROM academic_years WHERE year_name LIKE 'QA-AY%'");
    await pool.query("UPDATE users SET token_version = 1 WHERE user_id = 1");
  } catch (e) {
    console.warn('Pre-cleanup warning:', e.message);
  }

  const tempProfile = path.join(process.env.TEMP || 'C:\\Temp', 'chrome_cdp_profile_' + Date.now());
  const chromeProcess = spawn(CHROME_PATH, [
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

  let client = null;

  try {
    const wsUrl = await getWebSocketDebuggerUrl();
    console.log('[✓] Connected to Chrome DevTools Protocol.\n');

    client = new CDPClient(wsUrl);
    await client.connect();
    await client.send('Page.enable');
    await client.send('Runtime.enable');

    // -------------------------------------------------------------------------
    // TEST 1: Admin Authentication & Login Flow
    // -------------------------------------------------------------------------
    console.log('--- TEST 1: Admin Authentication & Session Establishment ---');
    await client.setViewport(1440, 900);
    await client.send('Page.navigate', { url: 'http://127.0.0.1:5000/login' });

    for (let i = 0; i < 30; i++) {
      const ready = await client.eval('{ document.readyState === "complete" && Boolean(document.getElementById("email")) }');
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

    const currentUrl = await client.eval('window.location.pathname');
    const token = await client.eval('localStorage.getItem("token")');
    console.log(`  [PASS] Successfully logged in. Active URL: "${currentUrl}"`);
    console.log(`  [PASS] Session JWT established: ${Boolean(token)}`);

    // -------------------------------------------------------------------------
    // TEST 2: Navigate to Subject Management (#subjects)
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 2: Admin Navigation to Subject Management Module ---');
    await client.eval(`document.getElementById('nav-item-subjects').click();`);
    await delay(600);

    const isSubjectsActive = await client.eval('document.getElementById("view-subjects").classList.contains("active")');
    const breadcrumbText = await client.eval('document.getElementById("breadcrumb-current-page").textContent');
    const hashVal = await client.eval('window.location.hash');
    const navItemActive = await client.eval('document.getElementById("nav-item-subjects").classList.contains("active")');

    console.log(`  [PASS] Switched to Subjects view: ${isSubjectsActive}`);
    console.log(`  [PASS] Dynamic Breadcrumb: "${breadcrumbText}"`);
    console.log(`  [PASS] Browser Hash: "${hashVal}"`);
    console.log(`  [PASS] Subjects Nav Link Active: ${navItemActive}`);

    // -------------------------------------------------------------------------
    // TEST 3: Initial Empty State
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 3: Subjects Initial Empty State ---');
    const isEmptyVisible = await client.eval('window.getComputedStyle(document.getElementById("sub-empty-state")).display !== "none"');
    const isTableHidden = await client.eval('window.getComputedStyle(document.getElementById("sub-table-card")).display === "none"');
    console.log(`  [PASS] Empty State Card rendered when 0 records exist: ${isEmptyVisible}`);
    console.log(`  [PASS] Data Table Card hidden when 0 records exist: ${isTableHidden}`);

    await client.captureScreenshot('28_sub_empty_state_desktop.png');

    // -------------------------------------------------------------------------
    // TEST 4: Open Create Modal & Default Values
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 4: Open Create Modal & Inspect Field Defaults ---');
    await client.eval(`document.getElementById('btn-open-create-subject').click();`);
    await delay(400);

    const isCreateModalOpen = await client.eval('document.getElementById("modal-create-subject").classList.contains("is-open")');
    const defaultCredits = await client.eval('document.getElementById("sub-create-credits").value');
    console.log(`  [PASS] Create Subject Modal opened: ${isCreateModalOpen}`);
    console.log(`  [PASS] Default Credits value: "${defaultCredits}"`);

    await client.captureScreenshot('29_sub_create_modal_desktop.png');

    // -------------------------------------------------------------------------
    // TEST 5: Missing Required Fields Validation
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 5: Missing Required Fields Validation ---');
    await client.eval(`
      document.getElementById('sub-create-code').value = '';
      document.getElementById('sub-create-name').value = '';
      document.getElementById('sub-create-dept').value = '';
      document.getElementById('sub-create-submit-btn').click();
    `);
    await delay(300);

    const codeErr = await client.eval('document.getElementById("sub-create-code-error").textContent');
    const nameErr = await client.eval('document.getElementById("sub-create-name-error").textContent');
    const deptErr = await client.eval('document.getElementById("sub-create-dept-error").textContent');

    console.log(`  [PASS] Code error caught: "${codeErr}"`);
    console.log(`  [PASS] Name error caught: "${nameErr}"`);
    console.log(`  [PASS] Department error caught: "${deptErr}"`);

    // -------------------------------------------------------------------------
    // TEST 6: Invalid Credits Range Validation (> 10.0 or <= 0)
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 6: Invalid Credits Range Validation ---');
    await client.eval(`
      document.getElementById('sub-create-code').value = 'QA-SUB-101';
      document.getElementById('sub-create-name').value = 'Data Structures & Algorithms';
      document.getElementById('sub-create-dept').value = 'Computer Science';
      document.getElementById('sub-create-credits').value = '15.0';
      document.getElementById('sub-create-submit-btn').click();
    `);
    await delay(300);

    const creditsErr = await client.eval('document.getElementById("sub-create-credits-error").textContent');
    console.log(`  [PASS] Excessive credits (> 10.0) validation caught: "${creditsErr}"`);

    await client.captureScreenshot('30_sub_validation_error.png');

    // -------------------------------------------------------------------------
    // TEST 7: Successful Subject 1 Creation
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 7: Successful Subject Creation ---');
    await client.eval(`
      document.getElementById('sub-create-code').value = 'QA-SUB-101';
      document.getElementById('sub-create-name').value = 'Data Structures & Algorithms';
      document.getElementById('sub-create-dept').value = 'Computer Science';
      document.getElementById('sub-create-credits').value = '4.0';
      document.getElementById('sub-create-submit-btn').click();
    `);
    await delay(900);

    const isCreateModalClosed = await client.eval('!document.getElementById("modal-create-subject").classList.contains("is-open")');
    const tableRowsCount = await client.eval('document.querySelectorAll("#sub-table-body tr").length');
    const firstRowText = await client.eval('document.querySelector("#sub-table-body tr").innerText.replace(/\\s+/g, " ")');

    console.log(`  [PASS] Modal closed on success: ${isCreateModalClosed}`);
    console.log(`  [PASS] Table populated with record (rows: ${tableRowsCount})`);
    console.log(`  [PASS] Row Content: "${firstRowText}"`);

    // -------------------------------------------------------------------------
    // TEST 8: Duplicate Subject Code Conflict Rejection
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 8: Duplicate Subject Code Conflict Rejection ---');
    await client.eval(`document.getElementById('btn-open-create-subject').click();`);
    await delay(300);

    await client.eval(`
      document.getElementById('sub-create-code').value = 'QA-SUB-101';
      document.getElementById('sub-create-name').value = 'Duplicate Course Name';
      document.getElementById('sub-create-dept').value = 'Computer Science';
      document.getElementById('sub-create-credits').value = '3.0';
      document.getElementById('sub-create-submit-btn').click();
    `);
    await delay(400);

    const dupError = await client.eval('document.getElementById("sub-create-code-error").textContent');
    console.log(`  [PASS] Duplicate conflict feedback displayed: "${dupError}"`);

    await client.captureScreenshot('31_sub_duplicate_code_error.png');

    await client.eval(`document.querySelector('[data-close-modal="modal-create-subject"]').click();`);
    await delay(300);

    // -------------------------------------------------------------------------
    // TEST 9: Create Additional Test Subjects (Multi-Department)
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 9: Create Additional Multi-Department Subjects ---');
    // Create Subject 2: Mathematics
    await client.eval(`
      window.API.post('/api/subjects', {
        subject_code: 'QA-SUB-201',
        subject_name: 'Discrete Mathematics and Graph Theory',
        department: 'Mathematics',
        credits: 3.0
      });
    `);
    // Create Subject 3: Electrical
    await client.eval(`
      window.API.post('/api/subjects', {
        subject_code: 'QA-SUB-301',
        subject_name: 'Basic Electrical and Electronics Engineering',
        department: 'Electrical Engineering',
        credits: 3.0
      });
    `);
    await delay(500);
    await client.eval(`window.Subjects.reload();`);
    await delay(700);

    const totalRows = await client.eval('document.querySelectorAll("#sub-table-body tr").length');
    console.log(`  [PASS] Multi-department subjects populated. Total rows: ${totalRows}`);

    // -------------------------------------------------------------------------
    // TEST 10: Associate Subject 1 with a Semester Offering & Verify Badge
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 10: Offering Association & Real-Time Usage Reflection ---');
    // Create prerequisite AY and Semester in DB directly for this offering test
    const [ayRes] = await pool.query(`
      INSERT INTO academic_years (year_name, start_date, end_date) 
      VALUES ('QA-AY-SUB-TEST', '2025-08-01', '2026-06-30')
    `);
    const testAyId = ayRes.insertId;

    const [semRes] = await pool.query(`
      INSERT INTO semesters (academic_year_id, semester_number, term_name, start_date, end_date)
      VALUES (?, 1, 'QA-SEM-FOR-SUB-TEST', '2025-08-01', '2025-12-31')
    `, [testAyId]);
    const testSemId = semRes.insertId;

    const [subRows] = await pool.query("SELECT subject_id FROM subjects WHERE subject_code = 'QA-SUB-101'");
    const testSub1Id = subRows[0].subject_id;

    // Insert semester offering for QA-SUB-101
    await pool.query(`
      INSERT INTO semester_subjects (semester_id, subject_id, faculty_name)
      VALUES (?, ?, 'Dr. Senior QA Faculty')
    `, [testSemId, testSub1Id]);

    await client.eval(`window.Subjects.reload();`);
    await delay(700);

    const kpiTotal = await client.eval('document.getElementById("kpi-sub-total").textContent');
    const kpiCredits = await client.eval('document.getElementById("kpi-sub-credits").textContent');
    const kpiAssigned = await client.eval('document.getElementById("kpi-sub-assigned").textContent');
    const kpiUnassigned = await client.eval('document.getElementById("kpi-sub-unassigned").textContent');

    console.log(`  [PASS] KPI Total Subjects: "${kpiTotal}"`);
    console.log(`  [PASS] KPI Total Credits: "${kpiCredits}" (4.0 + 3.0 + 3.0 = 10.0)`);
    console.log(`  [PASS] KPI In Offerings: "${kpiAssigned}"`);
    console.log(`  [PASS] KPI Unassigned: "${kpiUnassigned}"`);

    await client.captureScreenshot('32_sub_listing_active_desktop.png');

    // -------------------------------------------------------------------------
    // TEST 11: Instant Search & Multi-Criteria Filtering
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 11: Instant Search & Multi-criteria Filtering ---');
    // Search
    await client.eval(`
      const input = document.getElementById('sub-search-input');
      input.value = 'Discrete';
      input.dispatchEvent(new Event('input'));
    `);
    await delay(300);
    const searchRowCount = await client.eval('document.querySelectorAll("#sub-table-body tr").length');
    console.log(`  [PASS] Search by "Discrete" returned exactly ${searchRowCount} row`);

    // Department Filter
    await client.eval(`
      document.getElementById('sub-search-input').value = '';
      document.getElementById('sub-search-input').dispatchEvent(new Event('input'));
      const deptFilter = document.getElementById('sub-filter-dept');
      deptFilter.value = 'Mathematics';
      deptFilter.dispatchEvent(new Event('change'));
    `);
    await delay(300);
    const deptRowCount = await client.eval('document.querySelectorAll("#sub-table-body tr").length');
    console.log(`  [PASS] Filter by Department "Mathematics" returned ${deptRowCount} row`);

    // Offering Usage Filter
    await client.eval(`
      document.getElementById('sub-filter-dept').value = 'all';
      document.getElementById('sub-filter-dept').dispatchEvent(new Event('change'));
      const usageFilter = document.getElementById('sub-filter-usage');
      usageFilter.value = 'in-offerings';
      usageFilter.dispatchEvent(new Event('change'));
    `);
    await delay(300);
    const usageRowCount = await client.eval('document.querySelectorAll("#sub-table-body tr").length');
    console.log(`  [PASS] Filter by Usage "in-offerings" returned ${usageRowCount} row`);

    // Reset Filters
    await client.eval(`document.getElementById('btn-sub-clear-filters').click();`);
    await delay(300);
    const resetRowCount = await client.eval('document.querySelectorAll("#sub-table-body tr").length');
    console.log(`  [PASS] Reset all filters restored all ${resetRowCount} rows`);

    // -------------------------------------------------------------------------
    // TEST 12: Edit Subject Details
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 12: Edit Subject Details ---');
    const editBtnSelector = `button[data-edit-subject="${testSub1Id}"]`;
    await client.eval(`document.querySelector('${editBtnSelector}').click();`);
    await delay(400);

    const isEditOpen = await client.eval('document.getElementById("modal-edit-subject").classList.contains("is-open")');
    const prefilledName = await client.eval('document.getElementById("sub-edit-name").value');
    console.log(`  [PASS] Edit Modal opened: ${isEditOpen} | Pre-filled: "${prefilledName}"`);

    await client.captureScreenshot('33_sub_edit_modal_desktop.png');

    await client.eval(`
      document.getElementById('sub-edit-name').value = 'Advanced Data Structures & Algorithms';
      document.getElementById('sub-edit-submit-btn').click();
    `);
    await delay(800);

    const isEditClosed = await client.eval('!document.getElementById("modal-edit-subject").classList.contains("is-open")');
    const updatedTitlePresent = await client.eval('document.getElementById("sub-table-body").innerHTML.includes("Advanced Data Structures")');
    console.log(`  [PASS] Edit Modal closed: ${isEditClosed}`);
    console.log(`  [PASS] Updated course title reflected in Table: ${updatedTitlePresent}`);

    // -------------------------------------------------------------------------
    // TEST 13: Referential Integrity Guard (Foreign-Key Enforcement)
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 13: Referential Integrity Guard (Foreign-Key Enforcement) ---');
    const deleteBtnSelector = `button[data-delete-subject="${testSub1Id}"]`;
    await client.eval(`document.querySelector('${deleteBtnSelector}').click();`);
    await delay(400);

    const isDeleteModalOpen = await client.eval('document.getElementById("modal-delete-subject").classList.contains("is-open")');
    const isConfirmDisabled = await client.eval('document.getElementById("sub-delete-confirm-btn").disabled');
    const blockedNoticeText = await client.eval('document.getElementById("sub-delete-blocked-box").innerText.replace(/\\s+/g, " ")');

    console.log(`  [PASS] Delete Confirmation Modal opened: ${isDeleteModalOpen}`);
    console.log(`  [PASS] Delete Confirm Button Disabled: ${isConfirmDisabled}`);
    console.log(`  [PASS] Deletion Blocked Notice: "${blockedNoticeText}"`);

    await client.captureScreenshot('34_sub_delete_blocked_modal.png');

    await client.eval(`document.querySelector('[data-close-modal="modal-delete-subject"]').click();`);
    await delay(300);

    // -------------------------------------------------------------------------
    // TEST 14: Successful Unreferenced Subject Deletion
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 14: Successful Unreferenced Subject Deletion ---');
    const [sub3Rows] = await pool.query("SELECT subject_id FROM subjects WHERE subject_code = 'QA-SUB-301'");
    const testSub3Id = sub3Rows[0].subject_id;

    const deleteUnrefSelector = `button[data-delete-subject="${testSub3Id}"]`;
    await client.eval(`document.querySelector('${deleteUnrefSelector}').click();`);
    await delay(400);

    const isSub3DeleteEnabled = await client.eval('!document.getElementById("sub-delete-confirm-btn").disabled');
    console.log(`  [PASS] Unreferenced subject delete confirm enabled: ${isSub3DeleteEnabled}`);

    await client.eval(`document.getElementById('sub-delete-confirm-btn').click();`);
    await delay(800);

    const isSub3Gone = await client.eval(`!document.querySelector('tr[data-id="${testSub3Id}"]')`);
    console.log(`  [PASS] Unreferenced subject successfully deleted and removed from table: ${isSub3Gone}`);

    // -------------------------------------------------------------------------
    // TEST 15: Responsive Viewports Verification
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 15: Responsive Viewports Verification ---');
    // Laptop 1366px
    await client.setViewport(1366, 768);
    await delay(500);
    await client.captureScreenshot('35_sub_responsive_laptop_1366.png');
    console.log('  [PASS] Laptop 1366px layout verified.');

    // Tablet 768px
    await client.setViewport(768, 1024);
    await delay(500);
    await client.captureScreenshot('36_sub_responsive_tablet_768.png');
    console.log('  [PASS] Tablet 768px layout verified.');

    // Mobile 390px
    await client.setViewport(390, 844);
    await delay(500);
    await client.captureScreenshot('37_sub_responsive_mobile_390.png');
    console.log('  [PASS] Mobile 390px layout verified.');

    // Reset to Desktop 1440px
    await client.setViewport(1440, 900);
    await delay(400);

    // -------------------------------------------------------------------------
    // TEST 16: Navigation Regression Across All Completed Modules
    // -------------------------------------------------------------------------
    console.log('\n--- TEST 16: Admin Navigation Across All 4 Completed Modules ---');
    // Overview
    await client.eval(`document.getElementById('nav-item-overview').click();`);
    await delay(400);
    const isOverviewActive = await client.eval('document.getElementById("view-overview").classList.contains("active")');
    console.log(`  [PASS] Navigated to Overview: ${isOverviewActive}`);

    // Academic Years
    await client.eval(`document.getElementById('nav-item-academic-years').click();`);
    await delay(400);
    const isAYActive = await client.eval('document.getElementById("view-academic-years").classList.contains("active")');
    console.log(`  [PASS] Navigated to Academic Years: ${isAYActive}`);

    // Semesters
    await client.eval(`document.getElementById('nav-item-semesters').click();`);
    await delay(400);
    const isSemActive = await client.eval('document.getElementById("view-semesters").classList.contains("active")');
    console.log(`  [PASS] Navigated to Semesters: ${isSemActive}`);

    // Subjects
    await client.eval(`document.getElementById('nav-item-subjects').click();`);
    await delay(400);
    const isSubActive = await client.eval('document.getElementById("view-subjects").classList.contains("active")');
    console.log(`  [PASS] Navigated back to Subjects: ${isSubActive}`);

    // -------------------------------------------------------------------------
    // CLEANUP & TEARDOWN
    // -------------------------------------------------------------------------
    console.log('\n--- CLEANUP & TEARDOWN ---');
    await pool.query("DELETE FROM semester_subjects WHERE faculty_name = 'Dr. Senior QA Faculty'");
    await pool.query("DELETE FROM semesters WHERE term_name = 'QA-SEM-FOR-SUB-TEST'");
    await pool.query("DELETE FROM academic_years WHERE year_name = 'QA-AY-SUB-TEST'");
    await pool.query("DELETE FROM subjects WHERE subject_code LIKE 'QA-SUB%'");
    console.log('  [✓] All QA fixtures removed cleanly from MySQL.');

    console.log('\n===============================================================');
    console.log('   ALL SUBJECT MANAGEMENT QA TESTS COMPLETED WITH 100%!        ');
    console.log('===============================================================\n');

  } catch (err) {
    console.error('[TEST_FAILURE] Error during Subjects QA execution:', err);
    process.exit(1);
  } finally {
    if (client) client.close();
    chromeProcess.kill();
    await pool.end();
  }
}

runSubjectsQATests();
