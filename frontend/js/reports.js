/**
 * Unified Reports & Analytics Frontend Module
 * Phase 7.5 - Unified Reports & Analytics Module
 *
 * Shared, role-aware reporting workspace mounted into:
 * - Admin Console (#view-reports): Institution Reports (all 4 tabs + threshold config)
 * - Teacher Portal (#view-tch-reports): Teaching Reports (Overview, Academic Performance, Attendance)
 * - Student Portal (#view-stu-reports): My Academic Reports (Overview, Academic Performance, Attendance)
 */

(function () {
  'use strict';

  let initialized = false;
  let currentRole = null;
  let activeTab = 'overview'; // 'overview' | 'academic-performance' | 'attendance' | 'enrollment'
  let currentPage = 1;
  const pageLimit = 15;

  let filterOptions = {
    academic_years: [],
    semesters: [],
    subjects: [],
    offerings: [],
    assessments: [],
    students: [],
    threshold_percentage: 75.00
  };

  let lastPayload = null;
  let isLoading = false;
  let isExporting = false;
  let isSavingThreshold = false;

  function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatDate(val) {
    if (!val) return '—';
    const d = new Date(val);
    if (isNaN(d.getTime())) return String(val);
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function formatScore(val) {
    if (val === null || val === undefined || isNaN(Number(val))) return '—';
    return Number(val).toFixed(2);
  }

  function formatPct(val) {
    if (val === null || val === undefined || isNaN(Number(val))) return 'Not Evaluated';
    return `${Number(val).toFixed(2)}%`;
  }

  function renderAttBadge(status) {
    if (status === 'Eligible' || status === 'Present') return `<span class="badge badge-success">${escapeHTML(status)}</span>`;
    if (status === 'Low Attendance' || status === 'Absent') return `<span class="badge badge-danger">${escapeHTML(status)}</span>`;
    if (status === 'Late') return `<span class="badge badge-warning">Late</span>`;
    if (status === 'Excused') return `<span class="badge badge-info">Excused</span>`;
    return `<span class="badge badge-neutral">${escapeHTML(status || 'Not Evaluated')}</span>`;
  }

  function getRoleLabels(role) {
    if (role === 'Admin') {
      return {
        breadcrumb: 'Portal / Admin Console / Reports & Analytics',
        title: 'Institution Reports & Analytics',
        desc: 'Database-driven academic performance, attendance eligibility, and enrollment analytics with PDF & Excel exports.'
      };
    }
    if (role === 'Teacher') {
      return {
        breadcrumb: 'Portal / Faculty Desk / Teaching Reports',
        title: 'Teaching Reports & Analytics',
        desc: 'Course-scoped academic marks, assessment breakdowns, and attendance reports strictly for your assigned offerings.'
      };
    }
    return {
      breadcrumb: 'Portal / Student Desk / My Academic Reports',
      title: 'My Academic Reports & Analytics',
      desc: 'Personal semester performance, assessment results, and verified attendance reports with PDF & Excel exports.'
    };
  }

  function renderWorkspaceShell() {
    const mount = document.getElementById('reports-workspace-mount');
    if (!mount) return false;

    const labels = getRoleLabels(currentRole);
    const isAdmin = currentRole === 'Admin';
    const showStudentFilter = currentRole === 'Admin' || currentRole === 'Teacher';

    const existingModal = document.getElementById('modal-rep-detail');
    if (existingModal && existingModal.parentElement === document.body) {
      existingModal.remove();
    }

    mount.innerHTML = `
      <div class="view-header" style="flex-wrap: wrap; gap: var(--space-3);">
        <div class="view-title-group">
          <div style="font-size: var(--font-size-xs); color: var(--color-slate-500); font-weight: var(--font-weight-medium); margin-bottom: 2px;">
            ${escapeHTML(labels.breadcrumb)}
          </div>
          <h1 class="view-title">${escapeHTML(labels.title)}</h1>
          <p class="view-desc">${escapeHTML(labels.desc)}</p>
        </div>
        <div class="view-actions" style="display: flex; gap: var(--space-2); flex-wrap: wrap;">
          <button type="button" class="btn btn-secondary btn-sm" id="btn-rep-export-pdf">
            <span data-icon="file-text" data-width="15" data-height="15"></span>
            <span>Export PDF</span>
          </button>
          <button type="button" class="btn btn-primary btn-sm" id="btn-rep-export-excel">
            <span data-icon="download" data-width="15" data-height="15"></span>
            <span>Export Excel</span>
          </button>
        </div>
      </div>

      <!-- Report Category Tabs + Configurable Threshold -->
      <div class="data-table-card" style="padding: var(--space-3) var(--space-4); margin-bottom: var(--space-4); display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--space-3);">
        <div role="tablist" aria-label="Report Categories" style="display: flex; gap: var(--space-2); flex-wrap: wrap;">
          <button type="button" role="tab" class="btn btn-sm btn-primary rep-tab-btn" data-rep-tab="overview" id="tab-rep-overview">Reports Overview</button>
          <button type="button" role="tab" class="btn btn-sm btn-secondary rep-tab-btn" data-rep-tab="academic-performance" id="tab-rep-academic">Academic Performance</button>
          <button type="button" role="tab" class="btn btn-sm btn-secondary rep-tab-btn" data-rep-tab="attendance" id="tab-rep-attendance">Attendance Analysis</button>
          ${isAdmin ? '<button type="button" role="tab" class="btn btn-sm btn-secondary rep-tab-btn" data-rep-tab="enrollment" id="tab-rep-enrollment">Enrollment Reports</button>' : ''}
        </div>

        <div style="display: flex; align-items: center; gap: var(--space-2); flex-wrap: wrap;">
          <span style="font-size: var(--font-size-xs); color: var(--color-slate-600); font-weight: 600;">Attendance Threshold:</span>
          ${isAdmin ? `
            <input type="number" id="rep-threshold-input" class="form-input" min="0" max="100" step="0.5" value="75.00" style="width: 86px; padding: 5px 8px; font-size: var(--font-size-xs);" aria-label="Attendance threshold percentage">
            <span style="font-size: var(--font-size-xs); color: var(--color-slate-500);">%</span>
            <button type="button" class="btn btn-secondary btn-xs" id="btn-rep-save-threshold">Save Policy</button>
          ` : `
            <span class="badge badge-neutral" id="rep-threshold-readonly">75.00% (Configurable)</span>
          `}
        </div>
      </div>

      <!-- Unified Filter Panel -->
      <section class="data-table-card" style="padding: var(--space-4); margin-bottom: var(--space-4);" aria-label="Report Filters">
        <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(175px, 1fr)); gap: var(--space-3); margin-bottom: var(--space-3);">
          <div>
            <label for="rep-filter-ay" style="display: block; font-size: 11px; font-weight: 600; color: var(--color-slate-500); margin-bottom: 4px;">Academic Year</label>
            <select id="rep-filter-ay" class="table-filter-select" style="width: 100%;"><option value="all">All Academic Years</option></select>
          </div>
          <div>
            <label for="rep-filter-sem" style="display: block; font-size: 11px; font-weight: 600; color: var(--color-slate-500); margin-bottom: 4px;">Semester</label>
            <select id="rep-filter-sem" class="table-filter-select" style="width: 100%;"><option value="all">All Semesters</option></select>
          </div>
          <div>
            <label for="rep-filter-sub" style="display: block; font-size: 11px; font-weight: 600; color: var(--color-slate-500); margin-bottom: 4px;">Subject</label>
            <select id="rep-filter-sub" class="table-filter-select" style="width: 100%;"><option value="all">All Subjects</option></select>
          </div>
          <div>
            <label for="rep-filter-off" style="display: block; font-size: 11px; font-weight: 600; color: var(--color-slate-500); margin-bottom: 4px;">Course Offering</label>
            <select id="rep-filter-off" class="table-filter-select" style="width: 100%;"><option value="all">All Offerings</option></select>
          </div>
          <div id="rep-wrap-ass">
            <label for="rep-filter-ass" style="display: block; font-size: 11px; font-weight: 600; color: var(--color-slate-500); margin-bottom: 4px;">Assessment</label>
            <select id="rep-filter-ass" class="table-filter-select" style="width: 100%;"><option value="all">All Assessments</option></select>
          </div>
          ${showStudentFilter ? `
            <div>
              <label for="rep-filter-stu" style="display: block; font-size: 11px; font-weight: 600; color: var(--color-slate-500); margin-bottom: 4px;">Student</label>
              <select id="rep-filter-stu" class="table-filter-select" style="width: 100%;"><option value="all">All Authorized Students</option></select>
            </div>
          ` : ''}
          <div id="rep-wrap-eval" style="display: none;">
            <label for="rep-filter-eval" style="display: block; font-size: 11px; font-weight: 600; color: var(--color-slate-500); margin-bottom: 4px;">Evaluation Status</label>
            <select id="rep-filter-eval" class="table-filter-select" style="width: 100%;">
              <option value="all">All Results</option>
              <option value="graded">Graded Only</option>
              <option value="pending">Pending Only</option>
            </select>
          </div>
          <div id="rep-wrap-att-status" style="display: none;">
            <label for="rep-filter-att-status" style="display: block; font-size: 11px; font-weight: 600; color: var(--color-slate-500); margin-bottom: 4px;">Attendance Status</label>
            <select id="rep-filter-att-status" class="table-filter-select" style="width: 100%;">
              <option value="all">All Statuses</option>
              <option value="Present">Present</option>
              <option value="Late">Late</option>
              <option value="Absent">Absent</option>
              <option value="Excused">Excused</option>
              <option value="Unmarked">Unmarked</option>
            </select>
          </div>
          ${isAdmin ? `
            <div id="rep-wrap-enr-status" style="display: none;">
              <label for="rep-filter-enr-status" style="display: block; font-size: 11px; font-weight: 600; color: var(--color-slate-500); margin-bottom: 4px;">Enrollment Status</label>
              <select id="rep-filter-enr-status" class="table-filter-select" style="width: 100%;">
                <option value="all">All Enrollment Statuses</option>
                <option value="Enrolled">Enrolled</option>
                <option value="Completed">Completed</option>
                <option value="Dropped">Dropped</option>
              </select>
            </div>
            <div id="rep-wrap-stu-status" style="display: none;">
              <label for="rep-filter-stu-status" style="display: block; font-size: 11px; font-weight: 600; color: var(--color-slate-500); margin-bottom: 4px;">Student Status</label>
              <select id="rep-filter-stu-status" class="table-filter-select" style="width: 100%;">
                <option value="all">All Student Statuses</option>
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
                <option value="Graduated">Graduated</option>
                <option value="Suspended">Suspended</option>
              </select>
            </div>
          ` : ''}
          <div>
            <label for="rep-filter-date-from" style="display: block; font-size: 11px; font-weight: 600; color: var(--color-slate-500); margin-bottom: 4px;">Date From</label>
            <input type="date" id="rep-filter-date-from" class="form-input" style="padding: 6px 10px; font-size: var(--font-size-xs);">
          </div>
          <div>
            <label for="rep-filter-date-to" style="display: block; font-size: 11px; font-weight: 600; color: var(--color-slate-500); margin-bottom: 4px;">Date To</label>
            <input type="date" id="rep-filter-date-to" class="form-input" style="padding: 6px 10px; font-size: var(--font-size-xs);">
          </div>
          <div>
            <label for="rep-filter-search" style="display: block; font-size: 11px; font-weight: 600; color: var(--color-slate-500); margin-bottom: 4px;">Search</label>
            <input type="search" id="rep-filter-search" class="form-input" placeholder="Code, student, assessment..." style="padding: 6px 10px; font-size: var(--font-size-xs);">
          </div>
        </div>

        <div style="display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: var(--space-2);">
          <div id="rep-active-filters-bar" style="display: flex; align-items: center; gap: var(--space-1-5); flex-wrap: wrap; font-size: var(--font-size-xs); color: var(--color-slate-500);">
            <span>Active Filters: None (All Authorized Records)</span>
          </div>
          <div style="display: flex; gap: var(--space-2);">
            <button type="button" class="btn btn-secondary btn-sm" id="btn-rep-reset">Reset</button>
            <button type="button" class="btn btn-primary btn-sm" id="btn-rep-apply">Apply Filters</button>
          </div>
        </div>
      </section>

      <!-- Loading State -->
      <div id="rep-loading" class="table-loading-state" style="display: none;">
        <span data-icon="refresh-cw" data-width="24" data-height="24" class="pulsing"></span>
        <p style="margin: 0; font-size: var(--font-size-sm); color: var(--color-slate-600);">Aggregating verified database records...</p>
      </div>

      <!-- Error State -->
      <div id="rep-error-banner" class="data-table-card" style="display: none; padding: var(--space-4); margin-bottom: var(--space-4); border-color: #fecaca; background: #fef2f2;">
        <div style="display: flex; align-items: center; justify-content: space-between; gap: var(--space-3); flex-wrap: wrap;">
          <div>
            <strong style="color: #991b1b; font-size: var(--font-size-sm);">Report Query Error</strong>
            <div id="rep-error-text" style="color: #b91c1c; font-size: var(--font-size-xs); margin-top: 2px;">Unable to load report data.</div>
          </div>
          <button type="button" class="btn btn-secondary btn-xs" id="btn-rep-retry">Retry</button>
        </div>
      </div>

      <!-- Dynamic Report Body -->
      <div id="rep-body-container"></div>

      <!-- Detailed Report Viewer Modal -->
      <div id="modal-rep-detail" class="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="rep-detail-modal-title">
        <div class="modal-dialog modal-dialog-md">
          <div class="modal-header">
            <h3 id="rep-detail-modal-title" class="modal-title">Detailed Report Record</h3>
            <button type="button" class="btn-icon" id="btn-rep-detail-close-x" aria-label="Close detail viewer">
              <span data-icon="x" data-width="18" data-height="18"></span>
            </button>
          </div>
          <div class="modal-body" id="rep-detail-modal-body"></div>
          <div class="modal-footer">
            <button type="button" class="btn btn-primary btn-sm" id="btn-rep-detail-close">Close</button>
          </div>
        </div>
      </div>
    `;

    const detailModal = document.getElementById('modal-rep-detail');
    if (detailModal && detailModal.parentElement !== document.body) {
      document.body.appendChild(detailModal);
    }

    if (window.Icons?.renderAll) {
      window.Icons.renderAll(mount);
      if (detailModal) window.Icons.renderAll(detailModal);
    }
    return true;
  }

  function updateFilterVisibility() {
    const toggle = (id, show) => {
      const el = document.getElementById(id);
      if (el) el.style.display = show ? 'block' : 'none';
    };
    toggle('rep-wrap-ass', activeTab === 'academic-performance' || activeTab === 'overview');
    toggle('rep-wrap-eval', activeTab === 'academic-performance');
    toggle('rep-wrap-att-status', activeTab === 'attendance' || activeTab === 'overview');
    toggle('rep-wrap-enr-status', activeTab === 'enrollment');
    toggle('rep-wrap-stu-status', activeTab === 'enrollment');

    document.querySelectorAll('.rep-tab-btn').forEach(btn => {
      const isAct = btn.getAttribute('data-rep-tab') === activeTab;
      btn.classList.toggle('btn-primary', isAct);
      btn.classList.toggle('btn-secondary', !isAct);
    });
  }

  function populateSelect(id, placeholder, items, getValue, getLabel) {
    const el = document.getElementById(id);
    if (!el) return;
    const prev = el.value || 'all';
    el.innerHTML = `<option value="all">${escapeHTML(placeholder)}</option>`;
    (items || []).forEach(item => {
      const opt = document.createElement('option');
      opt.value = String(getValue(item));
      opt.textContent = getLabel(item);
      el.appendChild(opt);
    });
    if (Array.from(el.options).some(o => o.value === prev)) {
      el.value = prev;
    }
  }

  function syncCascadingDropdowns() {
    const ayVal = document.getElementById('rep-filter-ay')?.value || 'all';
    const semFilterList = (filterOptions.semesters || []).filter(s =>
      ayVal === 'all' || String(s.academic_year_id) === String(ayVal)
    );
    populateSelect('rep-filter-sem', 'All Semesters', semFilterList, s => s.semester_id, s => `${s.term_name} (${s.year_name})`);

    const semVal = document.getElementById('rep-filter-sem')?.value || 'all';
    const subVal = document.getElementById('rep-filter-sub')?.value || 'all';
    const offFilterList = (filterOptions.offerings || []).filter(o => {
      if (ayVal !== 'all' && String(o.academic_year_id) !== String(ayVal)) return false;
      if (semVal !== 'all' && String(o.semester_id) !== String(semVal)) return false;
      if (subVal !== 'all' && String(o.subject_id) !== String(subVal)) return false;
      return true;
    });
    populateSelect('rep-filter-off', 'All Offerings', offFilterList, o => o.semester_subject_id, o => `${o.subject_code} — ${o.subject_name} (${o.term_name})`);

    const offVal = document.getElementById('rep-filter-off')?.value || 'all';
    const assFilterList = (filterOptions.assessments || []).filter(a =>
      offVal === 'all' || String(a.semester_subject_id) === String(offVal)
    );
    populateSelect('rep-filter-ass', 'All Assessments', assFilterList, a => a.assessment_id, a => `${a.subject_code}: ${a.assessment_name}`);
  }

  function collectFilterParams(includePagination = true) {
    const params = new URLSearchParams();
    const read = (id) => document.getElementById(id)?.value || '';

    const ay = read('rep-filter-ay');
    const sem = read('rep-filter-sem');
    const sub = read('rep-filter-sub');
    const off = read('rep-filter-off');
    const ass = read('rep-filter-ass');
    const stu = read('rep-filter-stu');
    const ev = read('rep-filter-eval');
    const att = read('rep-filter-att-status');
    const enr = read('rep-filter-enr-status');
    const stuSt = read('rep-filter-stu-status');
    const dFrom = read('rep-filter-date-from');
    const dTo = read('rep-filter-date-to');
    const search = read('rep-filter-search').trim();

    if (ay && ay !== 'all') params.set('academic_year_id', ay);
    if (sem && sem !== 'all') params.set('semester_id', sem);
    if (sub && sub !== 'all') params.set('subject_id', sub);
    if (off && off !== 'all') params.set('semester_subject_id', off);
    if (ass && ass !== 'all' && (activeTab === 'academic-performance' || activeTab === 'overview')) params.set('assessment_id', ass);
    if (stu && stu !== 'all') params.set('student_id', stu);
    if (ev && ev !== 'all' && activeTab === 'academic-performance') params.set('evaluation_status', ev);
    if (att && att !== 'all' && (activeTab === 'attendance' || activeTab === 'overview')) params.set('attendance_status', att);
    if (enr && enr !== 'all' && activeTab === 'enrollment') params.set('enrollment_status', enr);
    if (stuSt && stuSt !== 'all' && activeTab === 'enrollment') params.set('student_status', stuSt);
    if (dFrom) params.set('date_from', dFrom);
    if (dTo) params.set('date_to', dTo);
    if (search) params.set('search', search);

    if (includePagination) {
      params.set('page', String(currentPage));
      params.set('limit', String(pageLimit));
    }
    return params;
  }

  function renderActiveFilterChips() {
    const bar = document.getElementById('rep-active-filters-bar');
    if (!bar) return;

    const chips = [];
    const selectedText = (id) => {
      const el = document.getElementById(id);
      if (!el || !el.value || el.value === 'all') return null;
      return el.options[el.selectedIndex]?.textContent || el.value;
    };

    const map = [
      ['Year', selectedText('rep-filter-ay')],
      ['Semester', selectedText('rep-filter-sem')],
      ['Subject', selectedText('rep-filter-sub')],
      ['Offering', selectedText('rep-filter-off')],
      ['Assessment', (activeTab === 'academic-performance' || activeTab === 'overview') ? selectedText('rep-filter-ass') : null],
      ['Student', selectedText('rep-filter-stu')],
      ['Evaluation', activeTab === 'academic-performance' ? selectedText('rep-filter-eval') : null],
      ['Attendance', (activeTab === 'attendance' || activeTab === 'overview') ? selectedText('rep-filter-att-status') : null],
      ['Enrollment', activeTab === 'enrollment' ? selectedText('rep-filter-enr-status') : null],
      ['Student Status', activeTab === 'enrollment' ? selectedText('rep-filter-stu-status') : null],
      ['From', document.getElementById('rep-filter-date-from')?.value || null],
      ['To', document.getElementById('rep-filter-date-to')?.value || null],
      ['Search', document.getElementById('rep-filter-search')?.value.trim() || null]
    ];

    map.forEach(([label, val]) => {
      if (val) {
        chips.push(`<span class="badge badge-neutral">${escapeHTML(label)}: ${escapeHTML(val)}</span>`);
      }
    });

    bar.innerHTML = chips.length > 0
      ? `<span style="font-weight: 600; color: var(--color-slate-600);">Active Filters:</span> ${chips.join(' ')}`
      : '<span>Active Filters: None (All Authorized Records)</span>';
  }

  async function loadFilters() {
    const res = await window.API.get('/api/reports/filters');
    if (!res.ok || !res.data?.data) return;
    filterOptions = res.data.data;

    populateSelect('rep-filter-ay', 'All Academic Years', filterOptions.academic_years, y => y.year_id, y => y.year_name);
    populateSelect('rep-filter-sub', 'All Subjects', filterOptions.subjects, s => s.subject_id, s => `${s.subject_code} — ${s.subject_name}`);
    if (currentRole === 'Admin' || currentRole === 'Teacher') {
      populateSelect('rep-filter-stu', 'All Authorized Students', filterOptions.students, s => s.student_id, s => `${s.roll_number} — ${s.first_name} ${s.last_name}`);
    }
    syncCascadingDropdowns();

    const thrInput = document.getElementById('rep-threshold-input');
    if (thrInput && filterOptions.stored_threshold_percentage !== undefined) {
      thrInput.value = Number(filterOptions.stored_threshold_percentage).toFixed(2);
    }
    const thrReadonly = document.getElementById('rep-threshold-readonly');
    if (thrReadonly && filterOptions.stored_threshold_percentage !== undefined) {
      thrReadonly.textContent = `${Number(filterOptions.stored_threshold_percentage).toFixed(2)}% (Configurable)`;
    }
  }

  async function loadActiveReport() {
    if (isLoading) return;
    const dFrom = document.getElementById('rep-filter-date-from')?.value;
    const dTo = document.getElementById('rep-filter-date-to')?.value;
    if (dFrom && dTo && dFrom > dTo) {
      window.Toast?.error('Invalid Date Range', 'Date From cannot be later than Date To.', 3000);
      return;
    }

    isLoading = true;
    const loadingEl = document.getElementById('rep-loading');
    const errEl = document.getElementById('rep-error-banner');
    if (loadingEl) loadingEl.style.display = 'block';
    if (errEl) errEl.style.display = 'none';
    renderActiveFilterChips();

    try {
      const qs = collectFilterParams(true).toString();
      const res = await window.API.get(`/api/reports/${activeTab}?${qs}`);
      if (!res.ok || !res.data?.data) {
        if (errEl) errEl.style.display = 'block';
        const errText = document.getElementById('rep-error-text');
        if (errText) errText.textContent = res.data?.errors?.[0] || res.message || 'Unable to generate report.';
        return;
      }

      lastPayload = res.data.data;
      renderActiveTabContent(lastPayload);
    } catch (err) {
      console.error('Report load error:', err);
      if (errEl) errEl.style.display = 'block';
    } finally {
      if (loadingEl) loadingEl.style.display = 'none';
      isLoading = false;
    }
  }

  function renderProgressBars(items, valueKey, labelFn, rightTextFn, colorFn) {
    if (!items || items.length === 0) {
      return '<p class="text-muted text-sm" style="margin: 0;">No records available to visualize.</p>';
    }
    return items.map(item => {
      const raw = item[valueKey];
      const hasVal = raw !== null && raw !== undefined && !isNaN(Number(raw));
      const width = hasVal ? Math.min(100, Math.max(0, Number(raw))) : 0;
      const color = colorFn ? colorFn(item, hasVal) : (hasVal ? '#2563eb' : '#cbd5e1');
      return `
        <div style="margin-bottom: var(--space-3);">
          <div style="display: flex; justify-content: space-between; font-size: var(--font-size-xs); margin-bottom: 4px; gap: 8px;">
            <span style="font-weight: 600; color: var(--color-slate-800);">${labelFn(item)}</span>
            <span class="font-mono" style="color: var(--color-slate-600); flex-shrink: 0;">${rightTextFn(item, hasVal)}</span>
          </div>
          <div style="height: 10px; background: var(--color-slate-100); border-radius: var(--radius-full); overflow: hidden;">
            <div style="height: 100%; width: ${width}%; background: ${color}; border-radius: var(--radius-full); transition: width 0.3s ease;"></div>
          </div>
        </div>
      `;
    }).join('');
  }

  function renderPaginationBar(pagination) {
    if (!pagination || pagination.total === 0) return '';
    return `
      <div style="display: flex; align-items: center; justify-content: space-between; padding: var(--space-3) var(--space-4); border-top: 1px solid var(--color-slate-100); flex-wrap: wrap; gap: var(--space-2);">
        <span style="font-size: var(--font-size-xs); color: var(--color-slate-500);">
          Showing page <strong>${pagination.page}</strong> of <strong>${pagination.totalPages}</strong> (${pagination.total} total records)
        </span>
        <div style="display: flex; gap: var(--space-2);">
          <button type="button" class="btn btn-secondary btn-xs" id="btn-rep-prev-page" ${pagination.page <= 1 ? 'disabled' : ''}>Previous</button>
          <button type="button" class="btn btn-secondary btn-xs" id="btn-rep-next-page" ${pagination.page >= pagination.totalPages ? 'disabled' : ''}>Next</button>
        </div>
      </div>
    `;
  }

  function bindPaginationControls() {
    document.getElementById('btn-rep-prev-page')?.addEventListener('click', () => {
      if (currentPage > 1) {
        currentPage -= 1;
        loadActiveReport();
      }
    });
    document.getElementById('btn-rep-next-page')?.addEventListener('click', () => {
      if (lastPayload?.pagination && currentPage < lastPayload.pagination.totalPages) {
        currentPage += 1;
        loadActiveReport();
      }
    });
  }

  function openDetailModal(title, rows) {
    const modal = document.getElementById('modal-rep-detail');
    const titleEl = document.getElementById('rep-detail-modal-title');
    const bodyEl = document.getElementById('rep-detail-modal-body');
    if (!modal || !bodyEl) return;

    if (titleEl) titleEl.textContent = title;
    bodyEl.innerHTML = `
      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(180px, 1fr)); gap: var(--space-3);">
        ${rows.map(([k, v]) => `
          <div>
            <div style="font-size: var(--font-size-xs); color: var(--color-slate-500);">${escapeHTML(k)}</div>
            <div style="font-weight: 600; color: var(--color-slate-900); margin-top: 2px; word-break: break-word;">${v}</div>
          </div>
        `).join('')}
      </div>
    `;
    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
  }

  function closeDetailModal() {
    const modal = document.getElementById('modal-rep-detail');
    if (modal && modal.classList.contains('is-open')) {
      modal.classList.remove('is-open');
      document.body.style.overflow = '';
    }
  }

  function renderOverviewTab(data) {
    const k = data.kpis || {};
    const att = k.attendance || {};
    const sems = data.semester_comparison || [];
    const subs = data.subject_comparison || [];

    const roleCards = currentRole === 'Admin'
      ? `
        <div class="metric-card accent-admin">
          <div class="metric-header"><span class="metric-label">Total / Active Students</span></div>
          <div class="metric-value">${k.total_students ?? 0}</div>
          <div class="metric-trend trend-neutral"><span>${k.active_students ?? 0} active &bull; ${k.enrolled_students ?? 0} in scope</span></div>
        </div>
        <div class="metric-card accent-teacher">
          <div class="metric-header"><span class="metric-label">Course Offerings</span></div>
          <div class="metric-value">${k.course_offerings ?? 0}</div>
          <div class="metric-trend trend-neutral"><span>${k.assessments_evaluated ?? 0} graded &bull; ${k.assessments_pending ?? 0} pending</span></div>
        </div>
      `
      : (currentRole === 'Teacher'
        ? `
          <div class="metric-card accent-teacher">
            <div class="metric-header"><span class="metric-label">Assigned Offerings</span></div>
            <div class="metric-value">${k.assigned_offerings ?? 0}</div>
            <div class="metric-trend trend-neutral"><span>${k.enrolled_students ?? 0} enrolled students</span></div>
          </div>
          <div class="metric-card accent-admin">
            <div class="metric-header"><span class="metric-label">Assessment Grading</span></div>
            <div class="metric-value">${k.assessments_evaluated ?? 0}</div>
            <div class="metric-trend trend-neutral"><span>${k.assessments_pending ?? 0} pending evaluations</span></div>
          </div>
        `
        : `
          <div class="metric-card accent-student">
            <div class="metric-header"><span class="metric-label">Enrolled Subjects</span></div>
            <div class="metric-value">${k.enrolled_subjects ?? 0}</div>
            <div class="metric-trend trend-neutral"><span>Across ${k.enrolled_semesters ?? 0} semester(s)</span></div>
          </div>
          <div class="metric-card accent-admin">
            <div class="metric-header"><span class="metric-label">Assessments Completed</span></div>
            <div class="metric-value">${k.assessments_evaluated ?? 0}</div>
            <div class="metric-trend trend-neutral"><span>${k.assessments_pending ?? 0} pending evaluation</span></div>
          </div>
        `);

    const isEmpty = sems.length === 0 && subs.length === 0 && (k.assessments_evaluated || 0) === 0 && (att.total_records_marked || 0) === 0;

    if (isEmpty) {
      return `
        <section class="metric-cards-grid" style="margin-bottom: var(--space-5);">
          ${roleCards}
          <div class="metric-card accent-student">
            <div class="metric-header"><span class="metric-label">Average Marks</span></div>
            <div class="metric-value" style="font-size: 1.4rem;">Not Evaluated</div>
            <div class="metric-trend trend-neutral"><span>No graded marks yet</span></div>
          </div>
          <div class="metric-card accent-success">
            <div class="metric-header"><span class="metric-label">Overall Attendance</span></div>
            <div class="metric-value" style="font-size: 1.4rem;">Not Evaluated</div>
            <div class="metric-trend trend-neutral"><span>0 evaluated sessions</span></div>
          </div>
        </section>
        <div id="rep-empty-state" class="empty-state-card">
          <div class="empty-state-icon-wrap"><span data-icon="bar-chart-2" data-width="26" data-height="26"></span></div>
          <h3 class="empty-state-title">No Academic Report Data Available</h3>
          <p class="empty-state-desc">No course offerings, marks, or attendance sessions match your current role scope and filter selection.</p>
        </div>
      `;
    }

    return `
      <section class="metric-cards-grid" style="margin-bottom: var(--space-4);">
        ${roleCards}
        <div class="metric-card accent-student">
          <div class="metric-header"><span class="metric-label">Average Marks %</span></div>
          <div class="metric-value" style="font-size: 1.5rem;">${formatPct(k.overall_marks_percentage)}</div>
          <div class="metric-trend trend-neutral"><span>${formatScore(k.overall_marks_obtained)} / ${formatScore(k.overall_max_marks_evaluated)} evaluated</span></div>
        </div>
        <div class="metric-card accent-success">
          <div class="metric-header"><span class="metric-label">Evaluated Attendance</span></div>
          <div class="metric-value" style="font-size: 1.5rem;">${formatPct(att.attendance_percentage)}</div>
          <div class="metric-trend trend-neutral"><span>${att.attended_count ?? 0}/${att.evaluated_count ?? 0} attended (${att.excused_count ?? 0} excused)</span></div>
        </div>
      </section>

      <div class="data-table-card" style="padding: var(--space-3) var(--space-4); margin-bottom: var(--space-5); font-size: var(--font-size-xs); color: var(--color-slate-600);">
        <strong>Calculation Methodology:</strong> ${escapeHTML(data.calculation_notes?.marks || '')} ${escapeHTML(data.calculation_notes?.attendance || '')} <em>${escapeHTML(data.threshold_note || '')}</em>
      </div>

      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: var(--space-5); margin-bottom: var(--space-5);">
        <section class="data-table-card" style="padding: var(--space-4);">
          <h2 style="margin: 0 0 var(--space-3) 0; font-size: var(--font-size-md); font-weight: 700; color: var(--color-slate-900);">Subject-Wise Marks Comparison</h2>
          ${renderProgressBars(
            subs,
            'marks_percentage',
            s => `${escapeHTML(s.subject_code)} — ${escapeHTML(s.subject_name)} (${escapeHTML(s.term_name)})`,
            (s, hasVal) => hasVal ? `${Number(s.marks_percentage).toFixed(2)}%` : 'Not Evaluated',
            (_, hasVal) => hasVal ? '#0284c7' : '#cbd5e1'
          )}
        </section>

        <section class="data-table-card" style="padding: var(--space-4);">
          <h2 style="margin: 0 0 var(--space-3) 0; font-size: var(--font-size-md); font-weight: 700; color: var(--color-slate-900);">Subject-Wise Attendance Comparison</h2>
          ${renderProgressBars(
            subs,
            'attendance_percentage',
            s => `${escapeHTML(s.subject_code)} — ${escapeHTML(s.subject_name)}`,
            (s, hasVal) => hasVal ? `${Number(s.attendance_percentage).toFixed(2)}%` : 'Not Evaluated',
            (s, hasVal) => !hasVal ? '#cbd5e1' : (Number(s.attendance_percentage) >= Number(data.threshold_percentage) ? '#16a34a' : '#dc2626')
          )}
        </section>
      </div>

      <section class="data-table-card">
        <div class="table-toolbar" style="justify-content: space-between;">
          <h2 style="margin: 0; font-size: var(--font-size-md); font-weight: 700; color: var(--color-slate-900);">Semester-Wise Academic &amp; Attendance Comparison</h2>
          <span class="badge badge-neutral">${sems.length} Semester(s)</span>
        </div>
        <div class="table-responsive-wrapper">
          <table class="data-table data-table-compact">
            <thead>
              <tr>
                <th>Semester</th>
                <th>Enrolled</th>
                <th>Graded / Pending</th>
                <th>Marks Avg %</th>
                <th>Attendance %</th>
                <th>Standing</th>
              </tr>
            </thead>
            <tbody>
              ${sems.length === 0 ? '<tr><td colspan="6" class="text-center text-muted">No semester records found.</td></tr>' : sems.map(s => `
                <tr>
                  <td><strong>${escapeHTML(s.term_name)}</strong> <span style="font-size: var(--font-size-xs); color: var(--color-slate-500);">(${escapeHTML(s.year_name)})</span></td>
                  <td>${s.enrolled_students}</td>
                  <td>${s.assessments_evaluated} / ${s.assessments_pending}</td>
                  <td><strong>${formatPct(s.marks_percentage)}</strong></td>
                  <td><strong>${formatPct(s.attendance_percentage)}</strong></td>
                  <td>${renderAttBadge(s.attendance_status)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>
    `;
  }

  function renderAcademicPerformanceTab(data) {
    const s = data.summary || {};
    const subj = data.subject_summary || [];
    const ass = data.assessment_summary || [];
    const stuSum = data.student_summary || [];
    const details = data.detailed_records || [];

    return `
      <section class="metric-cards-grid" style="margin-bottom: var(--space-4);">
        <div class="metric-card accent-student">
          <div class="metric-header"><span class="metric-label">Overall Marks %</span></div>
          <div class="metric-value" style="font-size: 1.5rem;">${formatPct(s.overall_percentage)}</div>
          <div class="metric-trend trend-neutral"><span>${formatScore(s.total_marks_obtained)} / ${formatScore(s.total_max_marks_evaluated)}</span></div>
        </div>
        <div class="metric-card accent-success">
          <div class="metric-header"><span class="metric-label">Graded / Pending</span></div>
          <div class="metric-value">${s.assessments_evaluated ?? 0} / ${s.assessments_pending ?? 0}</div>
          <div class="metric-trend trend-neutral"><span>${s.unique_assessments ?? 0} unique assessments</span></div>
        </div>
        <div class="metric-card accent-admin">
          <div class="metric-header"><span class="metric-label">Highest Performance</span></div>
          <div class="metric-value" style="font-size: 1.5rem;">${formatPct(s.highest_percentage)}</div>
          <div class="metric-trend trend-neutral"><span>Peak graded score %</span></div>
        </div>
        <div class="metric-card accent-warning">
          <div class="metric-header"><span class="metric-label">Lowest Performance</span></div>
          <div class="metric-value" style="font-size: 1.5rem;">${formatPct(s.lowest_percentage)}</div>
          <div class="metric-trend trend-neutral"><span>Minimum graded score %</span></div>
        </div>
      </section>

      <div class="data-table-card" style="padding: var(--space-3) var(--space-4); margin-bottom: var(--space-5); font-size: var(--font-size-xs); color: var(--color-slate-600);">
        <strong>Marks Formula:</strong> ${escapeHTML(data.calculation_note || '')}
      </div>

      <section class="data-table-card" style="margin-bottom: var(--space-5);">
        <div class="table-toolbar" style="justify-content: space-between;">
          <h2 style="margin: 0; font-size: var(--font-size-md); font-weight: 700;">Subject-Wise Marks Performance</h2>
          <span class="badge badge-neutral">${subj.length} Subject(s)</span>
        </div>
        <div class="table-responsive-wrapper">
          <table class="data-table data-table-compact">
            <thead>
              <tr>
                <th>Subject</th>
                <th>Semester</th>
                <th>Graded / Pending</th>
                <th>Obtained / Max</th>
                <th>Average %</th>
                <th>High %</th>
                <th>Low %</th>
              </tr>
            </thead>
            <tbody>
              ${subj.length === 0 ? '<tr><td colspan="7" class="text-center text-muted">No subject marks records match these filters.</td></tr>' : subj.map(r => `
                <tr>
                  <td><span class="font-mono" style="font-weight: 700;">${escapeHTML(r.subject_code)}</span> ${escapeHTML(r.subject_name)}</td>
                  <td>${escapeHTML(r.term_name)} (${escapeHTML(r.year_name)})</td>
                  <td>${r.assessments_evaluated} / ${r.assessments_pending}</td>
                  <td class="font-mono">${r.assessments_evaluated > 0 ? `${formatScore(r.total_marks_obtained)} / ${formatScore(r.total_max_marks_evaluated)}` : '—'}</td>
                  <td><strong>${formatPct(r.average_percentage)}</strong></td>
                  <td>${formatPct(r.highest_percentage)}</td>
                  <td>${formatPct(r.lowest_percentage)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>

      <section class="data-table-card" style="margin-bottom: var(--space-5);">
        <div class="table-toolbar" style="justify-content: space-between;">
          <h2 style="margin: 0; font-size: var(--font-size-md); font-weight: 700;">Assessment-Wise Analysis</h2>
          <span class="badge badge-neutral">${ass.length} Assessment(s)</span>
        </div>
        <div class="table-responsive-wrapper">
          <table class="data-table data-table-compact">
            <thead>
              <tr>
                <th>Subject</th>
                <th>Assessment</th>
                <th>Date</th>
                <th>Max / Weight</th>
                <th>Graded / Pending</th>
                <th>Avg Score</th>
                <th>High / Low</th>
                <th>Avg %</th>
              </tr>
            </thead>
            <tbody>
              ${ass.length === 0 ? '<tr><td colspan="8" class="text-center text-muted">No assessments found.</td></tr>' : ass.map(a => `
                <tr>
                  <td><span class="font-mono" style="font-weight: 700;">${escapeHTML(a.subject_code)}</span></td>
                  <td><strong>${escapeHTML(a.assessment_name)}</strong> <span class="badge badge-neutral">${escapeHTML(a.assessment_type)}</span></td>
                  <td>${formatDate(a.assessment_date)}</td>
                  <td class="font-mono">${formatScore(a.max_marks)} (${Number(a.weightage_percentage).toFixed(0)}%)</td>
                  <td>${a.graded_count} / ${a.pending_count}</td>
                  <td class="font-mono">${a.average_score !== null ? formatScore(a.average_score) : '—'}</td>
                  <td class="font-mono">${a.highest_score !== null ? `${formatScore(a.highest_score)} / ${formatScore(a.lowest_score)}` : '—'}</td>
                  <td><strong>${formatPct(a.average_percentage)}</strong></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>

      ${(currentRole === 'Admin' || currentRole === 'Teacher') ? `
        <section class="data-table-card" style="margin-bottom: var(--space-5);">
          <div class="table-toolbar" style="justify-content: space-between;">
            <h2 style="margin: 0; font-size: var(--font-size-md); font-weight: 700;">Student-Wise Academic Summary</h2>
            <span class="badge badge-neutral">${stuSum.length} Student(s)</span>
          </div>
          <div class="table-responsive-wrapper">
            <table class="data-table data-table-compact">
              <thead>
                <tr>
                  <th>Roll No</th>
                  <th>Student Name</th>
                  <th>Status</th>
                  <th>Graded / Pending</th>
                  <th>Obtained / Max</th>
                  <th>Overall %</th>
                </tr>
              </thead>
              <tbody>
                ${stuSum.length === 0 ? '<tr><td colspan="6" class="text-center text-muted">No student performance rows available.</td></tr>' : stuSum.map(st => `
                  <tr>
                    <td class="font-mono"><strong>${escapeHTML(st.roll_number)}</strong></td>
                    <td>${escapeHTML(st.first_name)} ${escapeHTML(st.last_name)}</td>
                    <td><span class="badge badge-neutral">${escapeHTML(st.student_status)}</span></td>
                    <td>${st.assessments_evaluated} / ${st.assessments_pending}</td>
                    <td class="font-mono">${st.assessments_evaluated > 0 ? `${formatScore(st.total_marks_obtained)} / ${formatScore(st.total_max_marks_evaluated)}` : '—'}</td>
                    <td><strong>${formatPct(st.percentage)}</strong></td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </section>
      ` : ''}

      <section class="data-table-card">
        <div class="table-toolbar" style="justify-content: space-between;">
          <h2 style="margin: 0; font-size: var(--font-size-md); font-weight: 700;">Detailed Assessment Marks Viewer</h2>
          <span class="badge badge-neutral">${data.pagination?.total ?? details.length} Records</span>
        </div>
        <div class="table-responsive-wrapper">
          <table class="data-table data-table-compact">
            <thead>
              <tr>
                <th>Student</th>
                <th>Subject</th>
                <th>Assessment</th>
                <th>Obtained / Max</th>
                <th>%</th>
                <th>Status</th>
                <th style="text-align: right;">Inspect</th>
              </tr>
            </thead>
            <tbody>
              ${details.length === 0 ? '<tr><td colspan="7" class="text-center text-muted">No detailed assessment records found.</td></tr>' : details.map((r, idx) => `
                <tr>
                  <td><span class="font-mono" style="font-size: var(--font-size-xs); font-weight: 700;">${escapeHTML(r.roll_number)}</span> ${escapeHTML(r.student_name)}</td>
                  <td><span class="font-mono" style="font-weight: 600;">${escapeHTML(r.subject_code)}</span></td>
                  <td>${escapeHTML(r.assessment_name)}</td>
                  <td class="font-mono">${r.evaluation_status === 'Graded' ? `${formatScore(r.marks_obtained)} / ${formatScore(r.max_marks)}` : `Not Graded / ${formatScore(r.max_marks)}`}</td>
                  <td>${r.evaluation_status === 'Graded' ? `<strong>${formatPct(r.percentage)}</strong>` : '<span class="text-muted">—</span>'}</td>
                  <td>${r.evaluation_status === 'Graded' ? '<span class="badge badge-success">Graded</span>' : '<span class="badge badge-warning">Pending</span>'}</td>
                  <td style="text-align: right;"><button type="button" class="btn btn-secondary btn-xs btn-rep-inspect-mark" data-idx="${idx}">View</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        ${renderPaginationBar(data.pagination)}
      </section>
    `;
  }

  function renderAttendanceTab(data) {
    const s = data.summary || {};
    const subj = data.subject_summary || [];
    const lowList = data.low_attendance_students || [];
    const hist = data.session_history || [];

    return `
      <section class="metric-cards-grid" style="margin-bottom: var(--space-4);">
        <div class="metric-card accent-student">
          <div class="metric-header"><span class="metric-label">Overall Attendance %</span></div>
          <div class="metric-value" style="font-size: 1.5rem;">${formatPct(s.attendance_percentage)}</div>
          <div class="metric-trend trend-neutral"><span>${escapeHTML(s.eligibility_status || 'Not Evaluated')}</span></div>
        </div>
        <div class="metric-card accent-success">
          <div class="metric-header"><span class="metric-label">Attended / Evaluated</span></div>
          <div class="metric-value">${s.attended_count ?? 0} / ${s.evaluated_count ?? 0}</div>
          <div class="metric-trend trend-neutral"><span>${s.present_count ?? 0} Present &bull; ${s.late_count ?? 0} Late</span></div>
        </div>
        <div class="metric-card accent-warning">
          <div class="metric-header"><span class="metric-label">Absent / Excused</span></div>
          <div class="metric-value">${s.absent_count ?? 0} / ${s.excused_count ?? 0}</div>
          <div class="metric-trend trend-neutral"><span>Excused excluded from denominator</span></div>
        </div>
        <div class="metric-card accent-danger">
          <div class="metric-header"><span class="metric-label">Below ${Number(data.threshold_percentage || 75).toFixed(1)}%</span></div>
          <div class="metric-value">${s.low_attendance_count ?? 0}</div>
          <div class="metric-trend trend-neutral"><span>Course-level alerts</span></div>
        </div>
      </section>

      <div class="data-table-card" style="padding: var(--space-3) var(--space-4); margin-bottom: var(--space-5); font-size: var(--font-size-xs); color: var(--color-slate-600);">
        <strong>Attendance Formula:</strong> ${escapeHTML(data.calculation_note || '')} <em>${escapeHTML(data.threshold_note || '')}</em>
      </div>

      <section class="data-table-card" style="margin-bottom: var(--space-5);">
        <div class="table-toolbar" style="justify-content: space-between;">
          <h2 style="margin: 0; font-size: var(--font-size-md); font-weight: 700;">Subject-Wise Attendance Summary</h2>
          <span class="badge badge-neutral">${subj.length} Subject(s)</span>
        </div>
        <div class="table-responsive-wrapper">
          <table class="data-table data-table-compact">
            <thead>
              <tr>
                <th>Subject</th>
                <th>Semester</th>
                <th>Present</th>
                <th>Late</th>
                <th>Absent</th>
                <th>Excused</th>
                <th>Evaluated</th>
                <th>Attendance %</th>
                <th>Eligibility</th>
              </tr>
            </thead>
            <tbody>
              ${subj.length === 0 ? '<tr><td colspan="9" class="text-center text-muted">No attendance records match these filters.</td></tr>' : subj.map(r => `
                <tr>
                  <td><span class="font-mono" style="font-weight: 700;">${escapeHTML(r.subject_code)}</span> ${escapeHTML(r.subject_name)}</td>
                  <td>${escapeHTML(r.term_name)}</td>
                  <td>${r.present_count}</td>
                  <td>${r.late_count}</td>
                  <td>${r.absent_count}</td>
                  <td>${r.excused_count}</td>
                  <td>${r.evaluated_count}</td>
                  <td><strong>${formatPct(r.attendance_percentage)}</strong></td>
                  <td>${renderAttBadge(r.eligibility_status)}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>

      <section class="data-table-card" style="margin-bottom: var(--space-5);">
        <div class="table-toolbar" style="justify-content: space-between;">
          <h2 style="margin: 0; font-size: var(--font-size-md); font-weight: 700;">Low-Attendance Report (&lt; ${Number(data.threshold_percentage || 75).toFixed(2)}%)</h2>
          <span class="badge badge-danger">${lowList.length} Flagged</span>
        </div>
        <div class="table-responsive-wrapper">
          <table class="data-table data-table-compact">
            <thead>
              <tr>
                <th>Roll No</th>
                <th>Student</th>
                <th>Subject</th>
                <th>Semester</th>
                <th>Attended / Evaluated</th>
                <th>Excused</th>
                <th>Attendance %</th>
              </tr>
            </thead>
            <tbody>
              ${lowList.length === 0 ? '<tr><td colspan="7" class="text-center text-muted">No evaluated students are below the configured threshold.</td></tr>' : lowList.map(r => `
                <tr>
                  <td class="font-mono"><strong>${escapeHTML(r.roll_number)}</strong></td>
                  <td>${escapeHTML(r.student_name)}</td>
                  <td><span class="font-mono">${escapeHTML(r.subject_code)}</span> ${escapeHTML(r.subject_name)}</td>
                  <td>${escapeHTML(r.term_name)}</td>
                  <td>${r.attended_count} / ${r.evaluated_count}</td>
                  <td>${r.excused_count}</td>
                  <td><span class="badge badge-danger">${formatPct(r.attendance_percentage)}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>

      <section class="data-table-card">
        <div class="table-toolbar" style="justify-content: space-between;">
          <h2 style="margin: 0; font-size: var(--font-size-md); font-weight: 700;">Session-Wise Attendance History</h2>
          <span class="badge badge-neutral">${data.pagination?.total ?? hist.length} Records</span>
        </div>
        <div class="table-responsive-wrapper">
          <table class="data-table data-table-compact">
            <thead>
              <tr>
                <th>Date</th>
                <th>Subject</th>
                <th>Type</th>
                <th>Student</th>
                <th>Topic</th>
                <th>Status</th>
                <th style="text-align: right;">Inspect</th>
              </tr>
            </thead>
            <tbody>
              ${hist.length === 0 ? '<tr><td colspan="7" class="text-center text-muted">No attendance session logs found.</td></tr>' : hist.map((r, idx) => `
                <tr>
                  <td>${formatDate(r.session_date)}</td>
                  <td><span class="font-mono" style="font-weight: 600;">${escapeHTML(r.subject_code)}</span></td>
                  <td><span class="badge badge-neutral">${escapeHTML(r.session_type)}</span></td>
                  <td><span class="font-mono" style="font-size: var(--font-size-xs);">${escapeHTML(r.roll_number)}</span> ${escapeHTML(r.student_name)}</td>
                  <td>${escapeHTML(r.topic_covered || '—')}</td>
                  <td>${renderAttBadge(r.status)}</td>
                  <td style="text-align: right;"><button type="button" class="btn btn-secondary btn-xs btn-rep-inspect-att" data-idx="${idx}">View</button></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        ${renderPaginationBar(data.pagination)}
      </section>
    `;
  }

  function renderEnrollmentTab(data) {
    const s = data.summary || {};
    const sems = data.semester_enrollments || [];
    const offs = data.offering_enrollments || [];
    const tchs = data.teacher_assignments || [];
    const det = data.detailed_enrollments || [];

    return `
      <section class="metric-cards-grid" style="margin-bottom: var(--space-4);">
        <div class="metric-card accent-admin">
          <div class="metric-header"><span class="metric-label">Master Students</span></div>
          <div class="metric-value">${s.total_students ?? 0}</div>
          <div class="metric-trend trend-neutral"><span>${s.active_students ?? 0} Active &bull; ${s.graduated_students ?? 0} Graduated</span></div>
        </div>
        <div class="metric-card accent-success">
          <div class="metric-header"><span class="metric-label">Semester Enrollments</span></div>
          <div class="metric-value">${s.total_enrollments ?? 0}</div>
          <div class="metric-trend trend-neutral"><span>${s.active_enrolled ?? 0} Enrolled &bull; ${s.completed_enrollments ?? 0} Completed</span></div>
        </div>
        <div class="metric-card accent-teacher">
          <div class="metric-header"><span class="metric-label">Course Offerings</span></div>
          <div class="metric-value">${s.total_offerings ?? 0}</div>
          <div class="metric-trend trend-neutral"><span>${s.assigned_offerings ?? 0} Assigned &bull; ${s.unassigned_offerings ?? 0} Unassigned</span></div>
        </div>
        <div class="metric-card accent-student">
          <div class="metric-header"><span class="metric-label">Faculty Directory</span></div>
          <div class="metric-value">${s.total_teachers ?? 0}</div>
          <div class="metric-trend trend-neutral"><span>${s.inactive_students ?? 0} Inactive &bull; ${s.suspended_students ?? 0} Suspended</span></div>
        </div>
      </section>

      <div style="display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: var(--space-5); margin-bottom: var(--space-5);">
        <section class="data-table-card">
          <div class="table-toolbar" style="justify-content: space-between;">
            <h2 style="margin: 0; font-size: var(--font-size-md); font-weight: 700;">Semester Enrollments</h2>
          </div>
          <div class="table-responsive-wrapper">
            <table class="data-table data-table-compact">
              <thead><tr><th>Semester</th><th>Students</th><th>Enrolled / Comp / Drop</th><th>Offerings</th></tr></thead>
              <tbody>
                ${sems.length === 0 ? '<tr><td colspan="4" class="text-center text-muted">No semesters configured.</td></tr>' : sems.map(r => `
                  <tr>
                    <td><strong>${escapeHTML(r.term_name)}</strong> <span style="font-size: var(--font-size-xs); color: var(--color-slate-500);">(${escapeHTML(r.year_name)})</span></td>
                    <td><strong>${r.students_enrolled}</strong></td>
                    <td>${r.active_enrolled} / ${r.completed_count} / ${r.dropped_count}</td>
                    <td>${r.offerings_count}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </section>

        <section class="data-table-card">
          <div class="table-toolbar" style="justify-content: space-between;">
            <h2 style="margin: 0; font-size: var(--font-size-md); font-weight: 700;">Teacher Assignment Summary</h2>
          </div>
          <div class="table-responsive-wrapper">
            <table class="data-table data-table-compact">
              <thead><tr><th>Faculty</th><th>Dept</th><th>Offerings</th><th>Unique Students</th></tr></thead>
              <tbody>
                ${tchs.length === 0 ? '<tr><td colspan="4" class="text-center text-muted">No faculty records found.</td></tr>' : tchs.map(t => `
                  <tr>
                    <td><span class="font-mono" style="font-size: var(--font-size-xs); font-weight: 700;">${escapeHTML(t.teacher_code)}</span> ${escapeHTML(t.teacher_name)}</td>
                    <td>${escapeHTML(t.department)}</td>
                    <td>${t.assigned_offerings}</td>
                    <td>${t.unique_students_taught}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </section>
      </div>

      <section class="data-table-card" style="margin-bottom: var(--space-5);">
        <div class="table-toolbar" style="justify-content: space-between;">
          <h2 style="margin: 0; font-size: var(--font-size-md); font-weight: 700;">Course Offering Enrollments</h2>
          <span class="badge badge-neutral">${offs.length} Offerings</span>
        </div>
        <div class="table-responsive-wrapper">
          <table class="data-table data-table-compact">
            <thead><tr><th>Subject</th><th>Semester</th><th>Assigned Teacher</th><th>Credits</th><th>Enrolled Students</th><th>Assess. / Sessions</th></tr></thead>
            <tbody>
              ${offs.length === 0 ? '<tr><td colspan="6" class="text-center text-muted">No course offerings found.</td></tr>' : offs.map(o => `
                <tr>
                  <td><span class="font-mono" style="font-weight: 700;">${escapeHTML(o.subject_code)}</span> ${escapeHTML(o.subject_name)}</td>
                  <td>${escapeHTML(o.term_name)} (${escapeHTML(o.year_name)})</td>
                  <td>${o.instructor_name ? escapeHTML(o.instructor_name) : '<span class="text-muted">Unassigned</span>'}</td>
                  <td>${o.credits}</td>
                  <td><strong>${o.enrolled_students_count}</strong></td>
                  <td>${o.assessments_count} / ${o.sessions_count}</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
      </section>

      <section class="data-table-card">
        <div class="table-toolbar" style="justify-content: space-between;">
          <h2 style="margin: 0; font-size: var(--font-size-md); font-weight: 700;">Detailed Student Semester Enrollments</h2>
          <span class="badge badge-neutral">${data.pagination?.total ?? det.length} Enrollments</span>
        </div>
        <div class="table-responsive-wrapper">
          <table class="data-table data-table-compact">
            <thead><tr><th>Roll No</th><th>Student</th><th>Student Status</th><th>Semester</th><th>Enrolled Date</th><th>Enrollment Status</th></tr></thead>
            <tbody>
              ${det.length === 0 ? '<tr><td colspan="6" class="text-center text-muted">No enrollment records match these filters.</td></tr>' : det.map(r => `
                <tr>
                  <td class="font-mono"><strong>${escapeHTML(r.roll_number)}</strong></td>
                  <td>${escapeHTML(r.student_name)}</td>
                  <td><span class="badge badge-neutral">${escapeHTML(r.student_status)}</span></td>
                  <td>${escapeHTML(r.term_name)} (${escapeHTML(r.year_name)})</td>
                  <td>${formatDate(r.enrollment_date)}</td>
                  <td><span class="badge badge-success">${escapeHTML(r.enrollment_status)}</span></td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        ${renderPaginationBar(data.pagination)}
      </section>
    `;
  }

  function renderActiveTabContent(data) {
    const container = document.getElementById('rep-body-container');
    if (!container) return;

    if (activeTab === 'overview') container.innerHTML = renderOverviewTab(data);
    else if (activeTab === 'academic-performance') container.innerHTML = renderAcademicPerformanceTab(data);
    else if (activeTab === 'attendance') container.innerHTML = renderAttendanceTab(data);
    else if (activeTab === 'enrollment') container.innerHTML = renderEnrollmentTab(data);

    if (window.Icons?.renderAll) window.Icons.renderAll(container);
    bindPaginationControls();

    container.querySelectorAll('.btn-rep-inspect-mark').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-idx'));
        const row = lastPayload?.detailed_records?.[idx];
        if (!row) return;
        openDetailModal(`Assessment Mark Detail — ${row.subject_code}`, [
          ['Student', `${escapeHTML(row.roll_number)} — ${escapeHTML(row.student_name)}`],
          ['Term', `${escapeHTML(row.term_name)} (${escapeHTML(row.year_name)})`],
          ['Subject', `${escapeHTML(row.subject_code)} — ${escapeHTML(row.subject_name)}`],
          ['Assessment', `${escapeHTML(row.assessment_name)} (${escapeHTML(row.assessment_type)})`],
          ['Date', escapeHTML(formatDate(row.assessment_date))],
          ['Score', row.evaluation_status === 'Graded' ? `${formatScore(row.marks_obtained)} / ${formatScore(row.max_marks)}` : `Pending (Max ${formatScore(row.max_marks)})`],
          ['Percentage', escapeHTML(formatPct(row.percentage))],
          ['Weightage', `${Number(row.weightage_percentage).toFixed(0)}%`],
          ['Grade', escapeHTML(row.grade || 'Not recorded')],
          ['Remarks', escapeHTML(row.remarks || '—')]
        ]);
      });
    });

    container.querySelectorAll('.btn-rep-inspect-att').forEach(btn => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.getAttribute('data-idx'));
        const row = lastPayload?.session_history?.[idx];
        if (!row) return;
        openDetailModal(`Attendance Session Detail — ${row.subject_code}`, [
          ['Student', `${escapeHTML(row.roll_number)} — ${escapeHTML(row.student_name)}`],
          ['Term', `${escapeHTML(row.term_name)} (${escapeHTML(row.year_name)})`],
          ['Subject', `${escapeHTML(row.subject_code)} — ${escapeHTML(row.subject_name)}`],
          ['Session Date', escapeHTML(formatDate(row.session_date))],
          ['Session Type', escapeHTML(row.session_type)],
          ['Topic Covered', escapeHTML(row.topic_covered || '—')],
          ['Attendance Status', renderAttBadge(row.status)],
          ['Remarks', escapeHTML(row.remarks || '—')]
        ]);
      });
    });
  }

  async function downloadExport(format) {
    if (isExporting) return;
    isExporting = true;

    const btn = document.getElementById(format === 'pdf' ? 'btn-rep-export-pdf' : 'btn-rep-export-excel');
    const originalText = btn?.innerHTML || '';
    if (btn) {
      btn.disabled = true;
      btn.textContent = format === 'pdf' ? 'Generating PDF...' : 'Generating Excel...';
    }

    try {
      const params = collectFilterParams(false);
      params.set('report_type', activeTab);
      const token = sessionStorage.getItem('auth_token');
      const res = await fetch(`/api/reports/export/${format}?${params.toString()}`, {
        headers: token ? { Authorization: `Bearer ${token}` } : {}
      });

      if (res.status === 401) {
        window.Auth?.clearSession();
        window.location.href = '/login?error=session_expired';
        return;
      }

      if (!res.ok) {
        const errJson = await res.json().catch(() => ({}));
        window.Toast?.error('Export Failed', errJson.message || 'Unable to export report.', 3500);
        return;
      }

      const blob = await res.blob();
      const disposition = res.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="([^"]+)"/);
      const filename = match ? match[1] : `report_${activeTab}.${format === 'pdf' ? 'pdf' : 'xlsx'}`;

      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);

      window.Toast?.success('Export Ready', `Downloaded ${filename}`, 3000);
      if (res.headers.get('X-Export-Truncated') === 'true') {
        const limitVal = res.headers.get('X-Export-Limit') || '5000';
        const totalVal = res.headers.get('X-Export-Total-Rows') || 'more';
        window.Toast?.warning(
          'Export Row Limit Reached',
          `Detailed rows capped at ${limitVal} of ${totalVal} matching records. Narrow filters to export smaller subsets.`,
          5500
        );
      }
    } catch (err) {
      console.error('Report export failed:', err);
      window.Toast?.error('Export Error', 'Unexpected error during file download.', 3500);
    } finally {
      isExporting = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = originalText;
      }
    }
  }

  async function saveThresholdSetting() {
    if (isSavingThreshold) return;
    const input = document.getElementById('rep-threshold-input');
    const val = Number(input?.value);
    if (isNaN(val) || val < 0 || val > 100) {
      window.Toast?.error('Invalid Threshold', 'Threshold must be between 0 and 100.', 3000);
      return;
    }

    isSavingThreshold = true;
    const btn = document.getElementById('btn-rep-save-threshold');
    if (btn) btn.disabled = true;

    try {
      const res = await window.API.put('/api/reports/settings', {
        attendance_threshold_percentage: val
      });
      if (!res.ok) {
        window.Toast?.error('Update Failed', res.data?.message || 'Unable to update threshold.', 3000);
        return;
      }
      window.Toast?.success('Threshold Updated', `Attendance threshold set to ${val.toFixed(2)}%`, 2500);
      await loadActiveReport();
    } finally {
      isSavingThreshold = false;
      if (btn) btn.disabled = false;
    }
  }

  function bindEvents() {
    document.querySelectorAll('.rep-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        const nextTab = btn.getAttribute('data-rep-tab');
        if (nextTab) {
          switchTab(nextTab);
        }
      });
    });

    document.getElementById('rep-filter-ay')?.addEventListener('change', syncCascadingDropdowns);
    document.getElementById('rep-filter-sem')?.addEventListener('change', syncCascadingDropdowns);
    document.getElementById('rep-filter-sub')?.addEventListener('change', syncCascadingDropdowns);
    document.getElementById('rep-filter-off')?.addEventListener('change', syncCascadingDropdowns);

    document.getElementById('btn-rep-apply')?.addEventListener('click', () => {
      currentPage = 1;
      loadActiveReport();
    });

    document.getElementById('btn-rep-reset')?.addEventListener('click', () => {
      ['rep-filter-ay', 'rep-filter-sem', 'rep-filter-sub', 'rep-filter-off', 'rep-filter-ass', 'rep-filter-stu', 'rep-filter-eval', 'rep-filter-att-status', 'rep-filter-enr-status', 'rep-filter-stu-status'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = 'all';
      });
      ['rep-filter-date-from', 'rep-filter-date-to', 'rep-filter-search'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = '';
      });
      syncCascadingDropdowns();
      currentPage = 1;
      loadActiveReport();
    });

    document.getElementById('btn-rep-retry')?.addEventListener('click', loadActiveReport);
    document.getElementById('btn-rep-export-pdf')?.addEventListener('click', () => downloadExport('pdf'));
    document.getElementById('btn-rep-export-excel')?.addEventListener('click', () => downloadExport('excel'));
    document.getElementById('btn-rep-save-threshold')?.addEventListener('click', saveThresholdSetting);

    document.getElementById('btn-rep-detail-close')?.addEventListener('click', closeDetailModal);
    document.getElementById('btn-rep-detail-close-x')?.addEventListener('click', closeDetailModal);
    document.getElementById('modal-rep-detail')?.addEventListener('click', (e) => {
      if (e.target.id === 'modal-rep-detail') closeDetailModal();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeDetailModal();
    });
  }

  function switchTab(tabName) {
    if (tabName === 'enrollment' && currentRole !== 'Admin') {
      tabName = 'overview';
    }
    activeTab = tabName;
    currentPage = 1;
    updateFilterVisibility();
    loadActiveReport();
  }

  async function init() {
    const expectedRole = document.body.getAttribute('data-expected-role');
    const cachedUser = window.Auth?.getUser?.();
    if (cachedUser && expectedRole && cachedUser.role !== expectedRole) return;
    if (!document.getElementById('reports-workspace-mount')) return;

    currentRole = cachedUser?.role || expectedRole;
    if (!renderWorkspaceShell()) return;
    bindEvents();
    updateFilterVisibility();
    initialized = true;

    // Load filter options; report payload is loaded on view entry or immediately if #reports hash active
    await loadFilters();
    if (window.location.hash === '#reports') {
      await loadActiveReport();
    }
  }

  async function reload() {
    if (!initialized) {
      await init();
    } else {
      await loadFilters();
      await loadActiveReport();
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.Reports = {
    reload,
    switchTab,
    getActiveTab: () => activeTab
  };
})();
