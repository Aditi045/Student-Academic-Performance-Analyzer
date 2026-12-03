/**
 * Teacher Portal Dashboard Module
 * Student Academic Performance Analyzer
 *
 * Implements all 8 Faculty workspace views strictly scoped via JWT & backend RBAC:
 * 1. Overview (KPIs, Quick Actions, Assigned Courses, Recent Assessments & Sessions)
 * 2. My Courses (Assigned Offerings, AY/Sem filter, Roster & Details modal, Deep links)
 * 3. Student Roster (Authorized enrolled students, Search/Filters, Semester Summary modal)
 * 4. Assessments (Create, Edit, Delete with duplicate/trigger error handling)
 * 5. Marks Entry (Spreadsheet gradebook, max_marks validation, single + bulk save)
 * 6. Attendance Register (Session Create/Edit, Mark All Present, single + bulk roll call)
 * 7. Performance & Attendance Analytics (Real-data bar chart, Student attainment, Defaulters)
 * 8. Profile / Account (Faculty details & self-service password rotation)
 */

(function () {
  'use strict';

  const VIEW_MAP = {
    overview: { elId: 'view-tch-overview', navId: 'nav-tch-overview', label: 'Overview' },
    courses: { elId: 'view-tch-courses', navId: 'nav-tch-courses', label: 'My Courses' },
    roster: { elId: 'view-tch-roster', navId: 'nav-tch-roster', label: 'Student Roster' },
    assessments: { elId: 'view-tch-assessments', navId: 'nav-tch-assessments', label: 'Assessments' },
    marks: { elId: 'view-tch-marks', navId: 'nav-tch-marks', label: 'Marks' },
    attendance: { elId: 'view-tch-attendance', navId: 'nav-tch-attendance', label: 'Attendance' },
    analytics: { elId: 'view-tch-analytics', navId: 'nav-tch-analytics', label: 'Performance Analytics' },
    reports: { elId: 'view-tch-reports', navId: 'nav-tch-reports', label: 'Teaching Reports' },
    profile: { elId: 'view-tch-profile', navId: 'nav-tch-profile', label: 'Profile / Account' }
  };

  let currentUser = null;
  let assignedOfferings = [];
  let teacherAssessments = [];
  let teacherSessions = [];
  let teacherEnrollments = [];

  // Course Roster cache keyed by semester_subject_id
  let offeringDetailCache = new Map();

  // Marks Workspace State
  let marksRoster = [];
  let marksExistingMap = new Map(); // enrollment_id -> mark row
  let activeMarksAssessment = null;
  let isSavingMarks = false;

  // Attendance Workspace State
  let attRoster = [];
  let attExistingMap = new Map(); // enrollment_id -> attendance row
  let activeAttSession = null;
  let isSavingAtt = false;

  // Modal Locks
  let isSavingAss = false;
  let isDeletingAss = false;
  let isSavingSess = false;

  function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatDisplayDate(val) {
    if (!val) return '—';
    const d = new Date(val);
    if (isNaN(d.getTime())) return String(val);
    return d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function toInputDate(val) {
    if (!val) return '';
    if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) return val.trim();
    const d = new Date(val);
    if (isNaN(d.getTime())) return '';
    const yyyy = d.getFullYear();
    const mm = String(d.getMonth() + 1).padStart(2, '0');
    const dd = String(d.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }

  function getTodayInputDate() {
    return toInputDate(new Date());
  }

  function clearModalErrors(modalEl) {
    if (!modalEl) return;
    modalEl.querySelectorAll('.form-error-msg').forEach(el => { el.textContent = ''; });
    modalEl.querySelectorAll('.form-input, .table-filter-select').forEach(el => el.classList.remove('is-invalid'));
  }

  function setFieldError(inputEl, errEl, msg) {
    if (inputEl) inputEl.classList.add('is-invalid');
    if (errEl) errEl.textContent = msg;
  }

  // --- View Switching & Routing ---

  function switchView(viewName) {
    const target = VIEW_MAP[viewName] ? viewName : 'overview';

    Object.values(VIEW_MAP).forEach(cfg => {
      const viewEl = document.getElementById(cfg.elId);
      const navEl = document.getElementById(cfg.navId);
      if (viewEl) {
        viewEl.classList.remove('active');
        viewEl.style.display = 'none';
      }
      if (navEl) navEl.classList.remove('active');
    });

    const activeCfg = VIEW_MAP[target];
    const activeViewEl = document.getElementById(activeCfg.elId);
    const activeNavEl = document.getElementById(activeCfg.navId);
    const breadcrumbEl = document.getElementById('breadcrumb-current-page');

    if (activeViewEl) {
      activeViewEl.classList.add('active');
      activeViewEl.style.display = 'block';
    }
    if (activeNavEl) activeNavEl.classList.add('active');
    if (breadcrumbEl) breadcrumbEl.textContent = activeCfg.label;
    window.location.hash = target;

    if (target === 'courses') renderCoursesView();
    else if (target === 'roster') renderRosterView();
    else if (target === 'assessments') renderAssessmentsView();
    else if (target === 'marks') syncMarksSelectors();
    else if (target === 'attendance') syncAttendanceSelectors();
    else if (target === 'analytics') loadAnalyticsForSelectedCourse();
    else if (target === 'reports') window.Reports?.reload?.();
    else if (target === 'profile') renderProfileView();
  }

  // --- Core Data Loading ---

  async function loadAllTeacherData() {
    const [meRes, offRes, assRes, sessRes, enrRes] = await Promise.all([
      window.API.get('/api/auth/me').catch(() => ({ ok: false })),
      window.API.get('/api/semester-subjects').catch(() => ({ ok: false })),
      window.API.get('/api/assessments').catch(() => ({ ok: false })),
      window.API.get('/api/attendance/sessions').catch(() => ({ ok: false })),
      window.API.get('/api/enrollments').catch(() => ({ ok: false }))
    ]);

    if (meRes.ok && meRes.data?.user) {
      currentUser = meRes.data.user;
    }

    assignedOfferings = (offRes.ok && Array.isArray(offRes.data?.data)) ? offRes.data.data : [];
    teacherAssessments = (assRes.ok && Array.isArray(assRes.data?.data)) ? assRes.data.data : [];
    teacherSessions = (sessRes.ok && Array.isArray(sessRes.data?.data)) ? sessRes.data.data : [];
    teacherEnrollments = (enrRes.ok && Array.isArray(enrRes.data?.data)) ? enrRes.data.data : [];
    offeringDetailCache.clear();

    updateTopbarTermPill();
    populateAllCourseSelectors();
    renderOverview();
    renderProfileView();

    const activeHash = window.location.hash.replace('#', '');
    if (activeHash === 'courses') renderCoursesView();
    else if (activeHash === 'roster') renderRosterView();
    else if (activeHash === 'assessments') renderAssessmentsView();
    else if (activeHash === 'analytics') loadAnalyticsForSelectedCourse();
  }

  function updateTopbarTermPill() {
    const pillText = document.getElementById('active-term-text');
    const pillDot = document.getElementById('active-term-dot');
    if (!pillText) return;

    if (assignedOfferings.length > 0) {
      const first = assignedOfferings[0];
      pillText.textContent = `${first.term_name} • ${first.year_name}`;
      if (pillDot) pillDot.className = 'status-dot status-dot-green';
    } else {
      pillText.textContent = 'No Assigned Offerings';
      if (pillDot) pillDot.className = 'status-dot status-dot-neutral';
    }
  }

  function populateAllCourseSelectors() {
    const courseSelectIds = [
      'tch-roster-course',
      'tch-ass-course',
      'tch-marks-course',
      'tch-att-course',
      'tch-ana-course',
      'tch-ass-form-course',
      'tch-sess-form-course'
    ];

    courseSelectIds.forEach(id => {
      const sel = document.getElementById(id);
      if (!sel) return;
      const saved = sel.value;
      const hasAllOption = id === 'tch-roster-course' || id === 'tch-ass-course';
      sel.innerHTML = hasAllOption
        ? '<option value="all">All Assigned Courses</option>'
        : '<option value="">Select Assigned Course...</option>';

      assignedOfferings.forEach(off => {
        const opt = document.createElement('option');
        opt.value = String(off.semester_subject_id);
        opt.textContent = `${off.subject_code} — ${off.subject_name} (${off.term_name})`;
        sel.appendChild(opt);
      });

      if (saved && Array.from(sel.options).some(o => o.value === saved)) {
        sel.value = saved;
      } else if (!hasAllOption && assignedOfferings.length > 0 && (id === 'tch-marks-course' || id === 'tch-att-course' || id === 'tch-ana-course')) {
        sel.value = String(assignedOfferings[0].semester_subject_id);
      }
    });

    // Populate Courses View AY & Semester filters
    const ayFilter = document.getElementById('tch-courses-ay');
    const semFilter = document.getElementById('tch-courses-sem');

    if (ayFilter) {
      const savedAy = ayFilter.value || 'all';
      const seenAys = new Map();
      assignedOfferings.forEach(o => seenAys.set(String(o.academic_year_id), o.year_name));
      ayFilter.innerHTML = '<option value="all">All Academic Years</option>';
      seenAys.forEach((name, id) => {
        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = name;
        ayFilter.appendChild(opt);
      });
      ayFilter.value = seenAys.has(savedAy) ? savedAy : 'all';
    }

    if (semFilter) {
      const savedSem = semFilter.value || 'all';
      const seenSems = new Map();
      assignedOfferings.forEach(o => seenSems.set(String(o.semester_id), `${o.term_name} (${o.year_name})`));
      semFilter.innerHTML = '<option value="all">All Semesters</option>';
      seenSems.forEach((label, id) => {
        const opt = document.createElement('option');
        opt.value = id;
        opt.textContent = label;
        semFilter.appendChild(opt);
      });
      semFilter.value = seenSems.has(savedSem) ? savedSem : 'all';
    }
  }

  // --- View 1: Overview ---

  function renderOverview() {
    const uniqueStudentIds = new Set(teacherEnrollments.map(e => Number(e.student_id)));

    const offCountEl = document.getElementById('teacher-stat-offerings');
    const offDescEl = document.getElementById('teacher-stat-offerings-desc');
    const stuCountEl = document.getElementById('teacher-stat-students');
    const stuDescEl = document.getElementById('teacher-stat-students-desc');
    const assCountEl = document.getElementById('teacher-stat-assessments');
    const assDescEl = document.getElementById('teacher-stat-assessments-desc');
    const attCountEl = document.getElementById('teacher-stat-attendance');
    const attDescEl = document.getElementById('teacher-stat-attendance-desc');

    if (offCountEl) offCountEl.textContent = String(assignedOfferings.length);
    if (offDescEl) offDescEl.textContent = assignedOfferings.length === 1 ? '1 active course offering' : `${assignedOfferings.length} assigned offerings`;

    if (stuCountEl) stuCountEl.textContent = String(uniqueStudentIds.size);
    if (stuDescEl) stuDescEl.textContent = `${teacherEnrollments.length} semester enrollment(s)`;

    if (assCountEl) assCountEl.textContent = String(teacherAssessments.length);
    if (assDescEl) assDescEl.textContent = teacherAssessments.length > 0 ? 'Active graded evaluations' : 'No assessments configured';

    if (attCountEl) attCountEl.textContent = String(teacherSessions.length);
    if (attDescEl) attDescEl.textContent = teacherSessions.length > 0 ? 'Logged lecture/lab sessions' : 'No sessions logged yet';

    const emptyBox = document.getElementById('teacher-empty-state');
    const gridEl = document.getElementById('tch-overview-courses-grid');

    if (assignedOfferings.length === 0) {
      if (emptyBox) emptyBox.style.display = 'block';
      if (gridEl) gridEl.style.display = 'none';
    } else {
      if (emptyBox) emptyBox.style.display = 'none';
      if (gridEl) {
        gridEl.style.display = 'grid';
        gridEl.innerHTML = assignedOfferings.slice(0, 6).map(off => renderOfferingCardHtml(off)).join('');
        bindCourseCardButtons(gridEl);
        window.Icons?.renderAll?.(gridEl);
      }
    }

    // Recent Assessments
    const ovAssEmpty = document.getElementById('tch-ov-assessments-empty');
    const ovAssWrap = document.getElementById('tch-ov-assessments-wrap');
    const ovAssBody = document.getElementById('tch-ov-assessments-tbody');

    if (teacherAssessments.length === 0) {
      if (ovAssEmpty) ovAssEmpty.style.display = 'block';
      if (ovAssWrap) ovAssWrap.style.display = 'none';
    } else {
      if (ovAssEmpty) ovAssEmpty.style.display = 'none';
      if (ovAssWrap) ovAssWrap.style.display = 'block';
      if (ovAssBody) {
        ovAssBody.innerHTML = teacherAssessments.slice(0, 5).map(a => `
          <tr>
            <td><strong>${escapeHTML(a.assessment_name)}</strong> <span class="badge badge-neutral" style="font-size: 0.65rem;">${escapeHTML(a.assessment_type)}</span></td>
            <td><span style="font-family: var(--font-mono); font-size: 0.75rem;">${escapeHTML(a.subject_code)}</span></td>
            <td>${escapeHTML(a.max_marks)}</td>
            <td>${escapeHTML(formatDisplayDate(a.assessment_date))}</td>
          </tr>
        `).join('');
      }
    }

    // Recent Sessions
    const ovSessEmpty = document.getElementById('tch-ov-sessions-empty');
    const ovSessWrap = document.getElementById('tch-ov-sessions-wrap');
    const ovSessBody = document.getElementById('tch-ov-sessions-tbody');

    if (teacherSessions.length === 0) {
      if (ovSessEmpty) ovSessEmpty.style.display = 'block';
      if (ovSessWrap) ovSessWrap.style.display = 'none';
    } else {
      if (ovSessEmpty) ovSessEmpty.style.display = 'none';
      if (ovSessWrap) ovSessWrap.style.display = 'block';
      if (ovSessBody) {
        ovSessBody.innerHTML = teacherSessions.slice(0, 5).map(s => `
          <tr>
            <td>${escapeHTML(formatDisplayDate(s.session_date))}${s.session_time ? ` <small style="color: var(--color-slate-500);">${escapeHTML(String(s.session_time).slice(0, 5))}</small>` : ''}</td>
            <td><span style="font-family: var(--font-mono); font-size: 0.75rem;">${escapeHTML(s.subject_code)}</span></td>
            <td><span class="badge badge-info" style="font-size: 0.65rem;">${escapeHTML(s.session_type)}</span></td>
            <td>${escapeHTML(s.topic_covered || '—')}</td>
          </tr>
        `).join('');
      }
    }
  }

  function renderOfferingCardHtml(off) {
    const enrCount = parseInt(off.enrollment_count, 10) || 0;
    const assCount = parseInt(off.assessment_count, 10) || 0;
    const sessCount = parseInt(off.session_count, 10) || 0;

    return `
      <div class="module-card">
        <div>
          <div style="display: flex; align-items: center; justify-content: space-between; margin-bottom: var(--space-2);">
            <span style="font-family: var(--font-mono); font-weight: 700; font-size: 0.75rem; color: var(--role-teacher-text); background: var(--role-teacher-bg); padding: 2px 8px; border-radius: var(--radius-sm);">
              ${escapeHTML(off.subject_code)}
            </span>
            <span class="badge badge-neutral" style="font-size: 0.68rem;">${parseFloat(off.credits || 0).toFixed(1)} Credits</span>
          </div>
          <div class="module-card-title">${escapeHTML(off.subject_name)}</div>
          <div class="module-card-desc" style="margin-bottom: var(--space-3);">
            ${escapeHTML(off.term_name)} &bull; ${escapeHTML(off.year_name)}<br>
            <strong>${enrCount}</strong> Students &bull; <strong>${assCount}</strong> Assessments &bull; <strong>${sessCount}</strong> Sessions
          </div>
        </div>
        <div class="module-card-status" style="gap: 6px; flex-wrap: wrap;">
          <button type="button" class="btn btn-secondary btn-xs btn-tch-course-details" data-off-id="${off.semester_subject_id}">Roster</button>
          <button type="button" class="btn btn-secondary btn-xs btn-tch-course-ass" data-off-id="${off.semester_subject_id}">Assessments</button>
          <button type="button" class="btn btn-secondary btn-xs btn-tch-course-marks" data-off-id="${off.semester_subject_id}">Marks</button>
          <button type="button" class="btn btn-primary btn-xs btn-tch-course-att" data-off-id="${off.semester_subject_id}">Attendance</button>
        </div>
      </div>
    `;
  }

  function bindCourseCardButtons(container) {
    container.querySelectorAll('.btn-tch-course-details').forEach(btn => {
      btn.addEventListener('click', () => openCourseDetailsModal(btn.getAttribute('data-off-id')));
    });
    container.querySelectorAll('.btn-tch-course-ass').forEach(btn => {
      btn.addEventListener('click', () => {
        const offId = btn.getAttribute('data-off-id');
        const sel = document.getElementById('tch-ass-course');
        if (sel) sel.value = offId;
        switchView('assessments');
      });
    });
    container.querySelectorAll('.btn-tch-course-marks').forEach(btn => {
      btn.addEventListener('click', () => {
        const offId = btn.getAttribute('data-off-id');
        const sel = document.getElementById('tch-marks-course');
        if (sel) sel.value = offId;
        switchView('marks');
      });
    });
    container.querySelectorAll('.btn-tch-course-att').forEach(btn => {
      btn.addEventListener('click', () => {
        const offId = btn.getAttribute('data-off-id');
        const sel = document.getElementById('tch-att-course');
        if (sel) sel.value = offId;
        switchView('attendance');
      });
    });
  }

  // --- View 2: My Courses ---

  function renderCoursesView() {
    const emptyEl = document.getElementById('tch-courses-empty');
    const noResEl = document.getElementById('tch-courses-no-results');
    const cardEl = document.getElementById('tch-courses-card');
    const listWrap = document.getElementById('tch-courses-list-wrap');
    const gridEl = document.getElementById('tch-courses-grid');
    const badgeEl = document.getElementById('tch-courses-badge');

    const q = (document.getElementById('tch-courses-search')?.value || '').trim().toLowerCase();
    const ayVal = document.getElementById('tch-courses-ay')?.value || 'all';
    const semVal = document.getElementById('tch-courses-sem')?.value || 'all';

    if (assignedOfferings.length === 0) {
      if (cardEl) cardEl.style.display = 'none';
      if (emptyEl) emptyEl.style.display = 'block';
      if (noResEl) noResEl.style.display = 'none';
      return;
    }

    if (emptyEl) emptyEl.style.display = 'none';
    if (cardEl) cardEl.style.display = 'block';

    const filtered = assignedOfferings.filter(off => {
      if (ayVal !== 'all' && String(off.academic_year_id) !== ayVal) return false;
      if (semVal !== 'all' && String(off.semester_id) !== semVal) return false;
      if (q) {
        const hay = `${off.subject_code} ${off.subject_name} ${off.term_name} ${off.year_name} ${off.department}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (badgeEl) badgeEl.textContent = `${filtered.length} Course${filtered.length === 1 ? '' : 's'}`;

    if (filtered.length === 0) {
      if (listWrap) listWrap.style.display = 'none';
      if (noResEl) noResEl.style.display = 'block';
      return;
    }

    if (noResEl) noResEl.style.display = 'none';
    if (listWrap) listWrap.style.display = 'block';
    if (gridEl) {
      gridEl.innerHTML = filtered.map(renderOfferingCardHtml).join('');
      bindCourseCardButtons(gridEl);
      window.Icons?.renderAll?.(gridEl);
    }
  }

  async function openCourseDetailsModal(offeringId) {
    const modal = document.getElementById('modal-tch-course-details');
    if (!modal) return;

    const loadingEl = document.getElementById('tch-cd-loading');
    const contentEl = document.getElementById('tch-cd-content');

    if (loadingEl) loadingEl.style.display = 'flex';
    if (contentEl) contentEl.style.display = 'none';
    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    try {
      const res = await window.API.get(`/api/semester-subjects/${encodeURIComponent(offeringId)}`);
      if (!res.ok) throw new Error(res.data?.message || 'Unable to fetch course details.');

      const off = res.data?.data;
      offeringDetailCache.set(Number(offeringId), off);

      document.getElementById('tch-cd-subject').textContent = `${off.subject_code} — ${off.subject_name}`;
      document.getElementById('tch-cd-term').textContent = `${off.term_name} (${off.year_name}) • ${off.credits} Credits`;

      const students = Array.isArray(off.enrolled_students) ? off.enrolled_students : [];
      const tbody = document.getElementById('tch-cd-tbody');
      if (tbody) {
        tbody.innerHTML = students.length === 0
          ? '<tr><td colspan="4" style="text-align: center; color: var(--color-slate-500); padding: 18px;">No students enrolled in this semester yet.</td></tr>'
          : students.map(s => `
              <tr>
                <td style="font-family: var(--font-mono); font-weight: 600;">${escapeHTML(s.roll_number)}</td>
                <td><strong>${escapeHTML(s.first_name)} ${escapeHTML(s.last_name)}</strong></td>
                <td><span class="badge badge-success">${escapeHTML(s.enrollment_status)}</span></td>
                <td>${escapeHTML(formatDisplayDate(s.enrollment_date))}</td>
              </tr>
            `).join('');
      }

      if (loadingEl) loadingEl.style.display = 'none';
      if (contentEl) contentEl.style.display = 'block';
    } catch (err) {
      modal.classList.remove('is-open');
      document.body.style.overflow = '';
      window.Toast?.error('Access Error', err.message || 'Unable to load course roster.');
    }
  }

  // --- View 3: Student Roster ---

  function renderRosterView() {
    const emptyEl = document.getElementById('tch-roster-empty');
    const noResEl = document.getElementById('tch-roster-no-results');
    const cardEl = document.getElementById('tch-roster-card');
    const wrapEl = document.getElementById('tch-roster-table-wrap');
    const tbody = document.getElementById('tch-roster-tbody');
    const badgeEl = document.getElementById('tch-roster-badge');

    const q = (document.getElementById('tch-roster-search')?.value || '').trim().toLowerCase();
    const courseFilter = document.getElementById('tch-roster-course')?.value || 'all';
    const statusFilter = document.getElementById('tch-roster-status')?.value || 'all';

    if (teacherEnrollments.length === 0) {
      if (cardEl) cardEl.style.display = 'none';
      if (emptyEl) emptyEl.style.display = 'block';
      if (noResEl) noResEl.style.display = 'none';
      return;
    }

    if (emptyEl) emptyEl.style.display = 'none';
    if (cardEl) cardEl.style.display = 'block';

    let targetSemesterId = null;
    if (courseFilter !== 'all') {
      const off = assignedOfferings.find(o => String(o.semester_subject_id) === courseFilter);
      if (off) targetSemesterId = Number(off.semester_id);
    }

    const filtered = teacherEnrollments.filter(enr => {
      if (targetSemesterId !== null && Number(enr.semester_id) !== targetSemesterId) return false;
      if (statusFilter !== 'all' && enr.enrollment_status !== statusFilter) return false;
      if (q) {
        const hay = `${enr.roll_number} ${enr.first_name} ${enr.last_name} ${enr.email || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (badgeEl) badgeEl.textContent = `${filtered.length} Student${filtered.length === 1 ? '' : 's'}`;

    if (filtered.length === 0) {
      if (wrapEl) wrapEl.style.display = 'none';
      if (noResEl) noResEl.style.display = 'block';
      return;
    }

    if (noResEl) noResEl.style.display = 'none';
    if (wrapEl) wrapEl.style.display = 'block';
    if (tbody) {
      tbody.innerHTML = filtered.map(enr => `
        <tr>
          <td style="font-family: var(--font-mono); font-weight: 600;">${escapeHTML(enr.roll_number)}</td>
          <td><strong>${escapeHTML(enr.first_name)} ${escapeHTML(enr.last_name)}</strong></td>
          <td style="font-size: var(--font-size-xs); color: var(--color-slate-600);">${escapeHTML(enr.email || '—')}</td>
          <td>${escapeHTML(enr.term_name)} <small style="color: var(--color-slate-500);">(${escapeHTML(enr.year_name)})</small></td>
          <td><span class="badge ${enr.enrollment_status === 'Enrolled' ? 'badge-success' : 'badge-neutral'}">${escapeHTML(enr.enrollment_status)}</span></td>
          <td><span class="badge ${enr.student_status === 'Active' ? 'badge-success' : 'badge-warning'}">${escapeHTML(enr.student_status)}</span></td>
          <td style="text-align: right;">
            <button type="button" class="btn btn-secondary btn-xs btn-tch-stu-summary" data-stu-id="${enr.student_id}" data-sem-id="${enr.semester_id}">
              View Summary
            </button>
          </td>
        </tr>
      `).join('');

      tbody.querySelectorAll('.btn-tch-stu-summary').forEach(btn => {
        btn.addEventListener('click', () => openStudentSummaryModal(
          btn.getAttribute('data-stu-id'),
          btn.getAttribute('data-sem-id')
        ));
      });
    }
  }

  async function openStudentSummaryModal(studentId, semesterId) {
    const modal = document.getElementById('modal-tch-student-summary');
    if (!modal) return;

    const loadingEl = document.getElementById('tch-ss-loading');
    const contentEl = document.getElementById('tch-ss-content');

    if (loadingEl) loadingEl.style.display = 'flex';
    if (contentEl) contentEl.style.display = 'none';
    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    try {
      const [perfRes, attRes] = await Promise.all([
        window.API.get(`/api/performance/student/${encodeURIComponent(studentId)}/semester/${encodeURIComponent(semesterId)}`),
        window.API.get(`/api/attendance/analytics/student/${encodeURIComponent(studentId)}/semester/${encodeURIComponent(semesterId)}`)
      ]);

      if (!perfRes.ok) throw new Error(perfRes.data?.message || 'Unable to load authorized student performance.');
      if (!attRes.ok) throw new Error(attRes.data?.message || 'Unable to load authorized student attendance.');

      const perf = perfRes.data;
      const att = attRes.data;

      document.getElementById('tch-ss-name').textContent = `${perf.student.first_name} ${perf.student.last_name} (${perf.student.roll_number})`;
      document.getElementById('tch-ss-meta').textContent = `${perf.semester.term_name} (${perf.semester.year_name}) • Status: ${perf.enrollment.enrollment_status}`;

      const marksPctText = perf.summary.total_assessments_taken > 0
        ? `${Number(perf.summary.percentage).toFixed(2)}%`
        : 'Not Evaluated';
      document.getElementById('tch-ss-marks-pct').textContent = marksPctText;

      const attPctText = (att.summary.evaluated_count > 0 && att.summary.attendance_percentage !== null)
        ? `${Number(att.summary.attendance_percentage).toFixed(2)}%`
        : 'Not Evaluated';
      document.getElementById('tch-ss-att-pct').textContent = attPctText;

      const attBySubject = new Map((att.subjects || []).map(s => [s.semester_subject_id, s]));
      const tbody = document.getElementById('tch-ss-tbody');
      if (tbody) {
        const subRows = perf.subjects || [];
        tbody.innerHTML = subRows.length === 0
          ? '<tr><td colspan="4" style="text-align: center; color: var(--color-slate-500);">No subjects recorded.</td></tr>'
          : subRows.map(sub => {
              const sAtt = attBySubject.get(sub.semester_subject_id);
              const attLabel = (sAtt && sAtt.evaluated_count > 0 && sAtt.attendance_percentage !== null)
                ? `${Number(sAtt.attendance_percentage).toFixed(2)}%`
                : 'Not Evaluated';
              const mPctLabel = sub.assessments_taken > 0 ? `${Number(sub.percentage).toFixed(2)}%` : 'Not Evaluated';
              return `
                <tr>
                  <td><strong>${escapeHTML(sub.subject_code)}</strong> ${escapeHTML(sub.subject_name)}</td>
                  <td>${escapeHTML(sub.total_marks_obtained)} / ${escapeHTML(sub.total_max_marks)}</td>
                  <td>${escapeHTML(mPctLabel)}</td>
                  <td>${escapeHTML(attLabel)}</td>
                </tr>
              `;
            }).join('');
      }

      if (loadingEl) loadingEl.style.display = 'none';
      if (contentEl) contentEl.style.display = 'block';
    } catch (err) {
      modal.classList.remove('is-open');
      document.body.style.overflow = '';
      window.Toast?.error('Authorization / Data Error', err.message || 'Unable to load student academic summary.');
    }
  }

  // --- View 4: Assessments Management ---

  function renderAssessmentsView() {
    const emptyEl = document.getElementById('tch-ass-empty');
    const noResEl = document.getElementById('tch-ass-no-results');
    const cardEl = document.getElementById('tch-ass-card');
    const wrapEl = document.getElementById('tch-ass-table-wrap');
    const tbody = document.getElementById('tch-ass-tbody');
    const badgeEl = document.getElementById('tch-ass-badge');

    const q = (document.getElementById('tch-ass-search')?.value || '').trim().toLowerCase();
    const courseFilter = document.getElementById('tch-ass-course')?.value || 'all';
    const typeFilter = document.getElementById('tch-ass-type')?.value || 'all';

    if (teacherAssessments.length === 0) {
      if (cardEl) cardEl.style.display = 'none';
      if (emptyEl) emptyEl.style.display = 'block';
      if (noResEl) noResEl.style.display = 'none';
      return;
    }

    if (emptyEl) emptyEl.style.display = 'none';
    if (cardEl) cardEl.style.display = 'block';

    const filtered = teacherAssessments.filter(a => {
      if (courseFilter !== 'all' && String(a.semester_subject_id) !== courseFilter) return false;
      if (typeFilter !== 'all' && a.assessment_type !== typeFilter) return false;
      if (q) {
        const hay = `${a.assessment_name} ${a.subject_code} ${a.subject_name} ${a.term_name}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (badgeEl) badgeEl.textContent = `${filtered.length} Assessment${filtered.length === 1 ? '' : 's'}`;

    if (filtered.length === 0) {
      if (wrapEl) wrapEl.style.display = 'none';
      if (noResEl) noResEl.style.display = 'block';
      return;
    }

    if (noResEl) noResEl.style.display = 'none';
    if (wrapEl) wrapEl.style.display = 'block';
    if (tbody) {
      tbody.innerHTML = filtered.map(a => `
        <tr data-ass-id="${a.assessment_id}">
          <td style="font-family: var(--font-mono); font-size: 0.75rem;">#${escapeHTML(a.assessment_id)}</td>
          <td>
            <div style="font-weight: 600; color: var(--color-slate-900);">${escapeHTML(a.assessment_name)}</div>
            <span class="badge badge-info" style="font-size: 0.65rem;">${escapeHTML(a.assessment_type)}</span>
          </td>
          <td>
            <div style="font-weight: 600;">${escapeHTML(a.subject_code)} — ${escapeHTML(a.subject_name)}</div>
            <div style="font-size: 0.72rem; color: var(--color-slate-500);">${escapeHTML(a.term_name)} (${escapeHTML(a.year_name)})</div>
          </td>
          <td><strong>${escapeHTML(a.max_marks)}</strong></td>
          <td>${escapeHTML(a.weightage_percentage)}%</td>
          <td>${escapeHTML(formatDisplayDate(a.assessment_date))}</td>
          <td style="text-align: right;">
            <div style="display: inline-flex; align-items: center; gap: 4px;">
              <button type="button" class="btn btn-secondary btn-xs btn-tch-ass-enter-marks" data-id="${a.assessment_id}" data-off="${a.semester_subject_id}">Marks &rarr;</button>
              <button type="button" class="btn-icon btn-tch-ass-edit" data-id="${a.assessment_id}" title="Edit Assessment"><span data-icon="edit" data-width="15" data-height="15"></span></button>
              <button type="button" class="btn-icon text-danger btn-tch-ass-del" data-id="${a.assessment_id}" title="Delete Assessment"><span data-icon="trash-2" data-width="15" data-height="15"></span></button>
            </div>
          </td>
        </tr>
      `).join('');

      window.Icons?.renderAll?.(tbody);

      tbody.querySelectorAll('.btn-tch-ass-enter-marks').forEach(btn => {
        btn.addEventListener('click', () => {
          const offSel = document.getElementById('tch-marks-course');
          if (offSel) offSel.value = btn.getAttribute('data-off');
          switchView('marks');
          setTimeout(() => {
            const assSel = document.getElementById('tch-marks-assessment');
            if (assSel) {
              assSel.value = btn.getAttribute('data-id');
              loadMarksSheetForAssessment();
            }
          }, 50);
        });
      });

      tbody.querySelectorAll('.btn-tch-ass-edit').forEach(btn => {
        btn.addEventListener('click', () => openAssessmentModal(btn.getAttribute('data-id')));
      });

      tbody.querySelectorAll('.btn-tch-ass-del').forEach(btn => {
        btn.addEventListener('click', () => openDeleteAssessmentModal(btn.getAttribute('data-id')));
      });
    }
  }

  function openAssessmentModal(editAssessmentId = null) {
    if (assignedOfferings.length === 0) {
      window.Toast?.warning('No Assigned Courses', 'You need an assigned course offering before creating assessments.');
      return;
    }

    const modal = document.getElementById('modal-tch-assessment');
    if (!modal) return;
    clearModalErrors(modal);

    const idInput = document.getElementById('tch-ass-form-id');
    const titleEl = document.getElementById('tch-ass-modal-title');
    const courseSel = document.getElementById('tch-ass-form-course');
    const nameInput = document.getElementById('tch-ass-form-name');
    const typeSel = document.getElementById('tch-ass-form-type');
    const maxInput = document.getElementById('tch-ass-form-max');
    const weightInput = document.getElementById('tch-ass-form-weight');
    const dateInput = document.getElementById('tch-ass-form-date');

    if (editAssessmentId) {
      const a = teacherAssessments.find(item => String(item.assessment_id) === String(editAssessmentId));
      if (!a) return;
      idInput.value = a.assessment_id;
      titleEl.textContent = 'Edit Assessment';
      courseSel.value = String(a.semester_subject_id);
      courseSel.disabled = true;
      nameInput.value = a.assessment_name;
      typeSel.value = a.assessment_type;
      maxInput.value = a.max_marks;
      weightInput.value = a.weightage_percentage;
      dateInput.value = toInputDate(a.assessment_date);
    } else {
      idInput.value = '';
      titleEl.textContent = 'Create Course Assessment';
      courseSel.disabled = false;
      const filterCourse = document.getElementById('tch-ass-course')?.value;
      courseSel.value = (filterCourse && filterCourse !== 'all') ? filterCourse : String(assignedOfferings[0].semester_subject_id);
      nameInput.value = '';
      typeSel.value = 'Exam';
      maxInput.value = '100';
      weightInput.value = '25';
      dateInput.value = getTodayInputDate();
    }

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
  }

  async function handleSubmitAssessment() {
    if (isSavingAss) return;
    const modal = document.getElementById('modal-tch-assessment');
    clearModalErrors(modal);

    const editId = document.getElementById('tch-ass-form-id')?.value;
    const courseEl = document.getElementById('tch-ass-form-course');
    const nameEl = document.getElementById('tch-ass-form-name');
    const typeEl = document.getElementById('tch-ass-form-type');
    const maxEl = document.getElementById('tch-ass-form-max');
    const weightEl = document.getElementById('tch-ass-form-weight');
    const dateEl = document.getElementById('tch-ass-form-date');

    const nameVal = (nameEl?.value || '').trim();
    const maxVal = parseFloat(maxEl?.value);
    const weightVal = parseFloat(weightEl?.value);

    let valid = true;
    if (!editId && !courseEl?.value) {
      setFieldError(courseEl, document.getElementById('tch-ass-form-course-error'), 'Select an assigned course.');
      valid = false;
    }
    if (!nameVal) {
      setFieldError(nameEl, document.getElementById('tch-ass-form-name-error'), 'Assessment name is required.');
      valid = false;
    }
    if (isNaN(maxVal) || maxVal <= 0 || maxVal > 999.99) {
      setFieldError(maxEl, document.getElementById('tch-ass-form-max-error'), 'Max marks must be between 0.5 and 999.99.');
      valid = false;
    }
    if (isNaN(weightVal) || weightVal <= 0 || weightVal > 100) {
      setFieldError(weightEl, document.getElementById('tch-ass-form-weight-error'), 'Weightage must be between 0.01 and 100.');
      valid = false;
    }
    if (!valid) return;

    const btn = document.getElementById('btn-tch-ass-form-submit');
    isSavingAss = true;
    if (btn) btn.disabled = true;

    try {
      const payload = {
        assessment_name: nameVal,
        assessment_type: typeEl?.value || 'Exam',
        max_marks: maxVal,
        weightage_percentage: weightVal,
        assessment_date: dateEl?.value || null
      };
      if (!editId) payload.semester_subject_id = parseInt(courseEl.value, 10);

      const res = editId
        ? await window.API.put(`/api/assessments/${encodeURIComponent(editId)}`, payload)
        : await window.API.post('/api/assessments', payload);

      if (!res.ok) {
        const msg = res.data?.message || 'Unable to save assessment.';
        if (res.status === 409) {
          setFieldError(nameEl, document.getElementById('tch-ass-form-name-error'), msg);
        } else if (msg.toLowerCase().includes('max_marks')) {
          setFieldError(maxEl, document.getElementById('tch-ass-form-max-error'), msg);
        } else {
          window.Toast?.error('Assessment Error', msg);
        }
        return;
      }

      modal.classList.remove('is-open');
      document.body.style.overflow = '';
      window.Toast?.success(editId ? 'Assessment Updated' : 'Assessment Created', `Assessment '${nameVal}' saved.`);
      await loadAllTeacherData();
    } finally {
      isSavingAss = false;
      if (btn) btn.disabled = false;
    }
  }

  function openDeleteAssessmentModal(assessmentId) {
    const a = teacherAssessments.find(item => String(item.assessment_id) === String(assessmentId));
    if (!a) return;
    const modal = document.getElementById('modal-tch-delete-assessment');
    document.getElementById('tch-del-ass-id').value = a.assessment_id;
    document.getElementById('tch-del-ass-name').textContent = `${a.assessment_name} (${a.subject_code})`;
    const errBox = document.getElementById('tch-del-ass-error');
    if (errBox) { errBox.style.display = 'none'; errBox.textContent = ''; }
    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
  }

  async function handleConfirmDeleteAssessment() {
    if (isDeletingAss) return;
    const id = document.getElementById('tch-del-ass-id')?.value;
    const btn = document.getElementById('btn-tch-del-ass-confirm');
    const errBox = document.getElementById('tch-del-ass-error');
    if (!id) return;

    isDeletingAss = true;
    if (btn) btn.disabled = true;

    try {
      const res = await window.API.delete(`/api/assessments/${encodeURIComponent(id)}`);
      if (!res.ok) {
        if (errBox) {
          errBox.style.display = 'flex';
          errBox.textContent = res.data?.message || 'Cannot delete assessment.';
        }
        return;
      }
      document.getElementById('modal-tch-delete-assessment').classList.remove('is-open');
      document.body.style.overflow = '';
      window.Toast?.success('Assessment Deleted', 'Assessment removed cleanly.');
      await loadAllTeacherData();
    } finally {
      isDeletingAss = false;
      if (btn) btn.disabled = false;
    }
  }

  // --- View 5: Marks Entry & Gradebook ---

  function syncMarksSelectors() {
    const courseSel = document.getElementById('tch-marks-course');
    const assSel = document.getElementById('tch-marks-assessment');
    if (!courseSel || !assSel) return;

    const courseId = courseSel.value;
    const prevAss = assSel.value;
    const matching = teacherAssessments.filter(a => String(a.semester_subject_id) === String(courseId));

    assSel.innerHTML = '<option value="">Select Assessment...</option>';
    matching.forEach(a => {
      const opt = document.createElement('option');
      opt.value = String(a.assessment_id);
      opt.textContent = `${a.assessment_name} (${a.assessment_type} • Max ${a.max_marks})`;
      assSel.appendChild(opt);
    });

    if (prevAss && matching.some(a => String(a.assessment_id) === prevAss)) {
      assSel.value = prevAss;
    } else if (matching.length > 0) {
      assSel.value = String(matching[0].assessment_id);
    }

    loadMarksSheetForAssessment();
  }

  async function loadMarksSheetForAssessment() {
    const courseId = document.getElementById('tch-marks-course')?.value;
    const assId = document.getElementById('tch-marks-assessment')?.value;
    const promptEl = document.getElementById('tch-marks-prompt');
    const wrapEl = document.getElementById('tch-marks-table-wrap');
    const loadingEl = document.getElementById('tch-marks-loading');
    const saveAllBtn = document.getElementById('btn-tch-marks-save-all');
    const metaBadge = document.getElementById('tch-marks-meta-badge');
    const bannerEl = document.getElementById('tch-marks-feedback-banner');

    if (bannerEl) bannerEl.style.display = 'none';

    if (!courseId || !assId) {
      activeMarksAssessment = null;
      if (promptEl) promptEl.style.display = 'block';
      if (wrapEl) wrapEl.style.display = 'none';
      if (saveAllBtn) saveAllBtn.disabled = true;
      if (metaBadge) metaBadge.textContent = 'Select a course & assessment';
      return;
    }

    activeMarksAssessment = teacherAssessments.find(a => String(a.assessment_id) === String(assId)) || null;
    if (promptEl) promptEl.style.display = 'none';
    if (wrapEl) wrapEl.style.display = 'none';
    if (loadingEl) loadingEl.style.display = 'flex';

    try {
      const [offRes, marksRes] = await Promise.all([
        window.API.get(`/api/semester-subjects/${encodeURIComponent(courseId)}`),
        window.API.get(`/api/marks/assessment/${encodeURIComponent(assId)}`)
      ]);

      if (!offRes.ok) throw new Error(offRes.data?.message || 'Unable to load course roster.');
      if (!marksRes.ok) throw new Error(marksRes.data?.message || 'Unable to load assessment marks.');

      marksRoster = Array.isArray(offRes.data?.data?.enrolled_students) ? offRes.data.data.enrolled_students : [];
      const existingMarks = Array.isArray(marksRes.data?.data) ? marksRes.data.data : [];
      marksExistingMap = new Map(existingMarks.map(m => [Number(m.enrollment_id), m]));

      const maxMarks = parseFloat(activeMarksAssessment?.max_marks || 100);
      if (metaBadge) {
        metaBadge.textContent = `Max Marks: ${maxMarks} • ${existingMarks.length}/${marksRoster.length} Graded`;
      }

      renderMarksTable(maxMarks);
      if (wrapEl) wrapEl.style.display = marksRoster.length > 0 ? 'block' : 'none';
      if (marksRoster.length === 0 && promptEl) {
        promptEl.style.display = 'block';
        promptEl.querySelector('.empty-state-title').textContent = 'No Enrolled Students';
        promptEl.querySelector('.empty-state-desc').textContent = 'No students are enrolled in this semester offering yet.';
      }
      if (saveAllBtn) saveAllBtn.disabled = marksRoster.length === 0;
    } catch (err) {
      window.Toast?.error('Marks Load Error', err.message || 'Unable to load marks worksheet.');
    } finally {
      if (loadingEl) loadingEl.style.display = 'none';
    }
  }

  function renderMarksTable(maxMarks) {
    const tbody = document.getElementById('tch-marks-tbody');
    if (!tbody) return;

    tbody.innerHTML = marksRoster.map(stu => {
      const existing = marksExistingMap.get(Number(stu.enrollment_id));
      const scoreVal = existing ? existing.marks_obtained : '';
      const pct = existing && maxMarks > 0 ? `${((Number(existing.marks_obtained) / maxMarks) * 100).toFixed(1)}%` : '—';
      const remarksVal = existing?.remarks || '';
      const stateBadge = existing
        ? '<span class="badge badge-success">Saved</span>'
        : '<span class="badge badge-neutral">Pending</span>';

      return `
        <tr data-enr-id="${stu.enrollment_id}" data-mark-id="${existing ? existing.mark_id : ''}">
          <td style="font-family: var(--font-mono); font-weight: 600;">${escapeHTML(stu.roll_number)}</td>
          <td><strong>${escapeHTML(stu.first_name)} ${escapeHTML(stu.last_name)}</strong></td>
          <td>
            <input type="number" class="form-input tch-mark-score-input" min="0" max="${maxMarks}" step="0.5"
              value="${escapeHTML(scoreVal)}" placeholder="0 – ${maxMarks}" style="width: 120px; height: 32px; padding: 4px 8px;">
          </td>
          <td class="tch-mark-pct-cell">${escapeHTML(pct)}</td>
          <td>
            <input type="text" class="form-input tch-mark-remarks-input" maxlength="255"
              value="${escapeHTML(remarksVal)}" placeholder="Optional remarks" style="height: 32px; padding: 4px 8px;">
          </td>
          <td class="tch-mark-status-cell">${stateBadge}</td>
          <td style="text-align: right;">
            <button type="button" class="btn btn-secondary btn-xs btn-tch-mark-row-save">Save</button>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('tr').forEach(tr => {
      const scoreInput = tr.querySelector('.tch-mark-score-input');
      const pctCell = tr.querySelector('.tch-mark-pct-cell');
      const statusCell = tr.querySelector('.tch-mark-status-cell');
      const rowSaveBtn = tr.querySelector('.btn-tch-mark-row-save');

      scoreInput?.addEventListener('input', () => {
        const raw = scoreInput.value.trim();
        if (raw === '') {
          scoreInput.classList.remove('is-invalid');
          pctCell.textContent = '—';
          return;
        }
        const num = parseFloat(raw);
        if (isNaN(num) || num < 0 || num > maxMarks) {
          scoreInput.classList.add('is-invalid');
          pctCell.textContent = 'Invalid';
          statusCell.innerHTML = `<span class="badge badge-danger">Max ${maxMarks}</span>`;
        } else {
          scoreInput.classList.remove('is-invalid');
          pctCell.textContent = `${((num / maxMarks) * 100).toFixed(1)}%`;
          statusCell.innerHTML = '<span class="badge badge-warning">Edited</span>';
        }
      });

      rowSaveBtn?.addEventListener('click', () => handleSingleMarkSave(tr, maxMarks));
    });
  }

  async function handleSingleMarkSave(tr, maxMarks) {
    if (!activeMarksAssessment) return;
    const enrId = parseInt(tr.getAttribute('data-enr-id'), 10);
    const markId = tr.getAttribute('data-mark-id');
    const scoreInput = tr.querySelector('.tch-mark-score-input');
    const remarksInput = tr.querySelector('.tch-mark-remarks-input');
    const statusCell = tr.querySelector('.tch-mark-status-cell');
    const bannerEl = document.getElementById('tch-marks-feedback-banner');

    const raw = scoreInput.value.trim();
    const num = parseFloat(raw);
    if (raw === '' || isNaN(num) || num < 0 || num > maxMarks) {
      scoreInput.classList.add('is-invalid');
      statusCell.innerHTML = `<span class="badge badge-danger">0–${maxMarks} only</span>`;
      if (bannerEl) {
        bannerEl.style.display = 'flex';
        bannerEl.textContent = `Validation Error: Marks must be between 0 and assessment maximum (${maxMarks}).`;
      }
      return;
    }

    if (bannerEl) bannerEl.style.display = 'none';

    const payload = markId
      ? { marks_obtained: num, remarks: remarksInput.value.trim() || null }
      : {
          assessment_id: Number(activeMarksAssessment.assessment_id),
          enrollment_id: enrId,
          marks_obtained: num,
          remarks: remarksInput.value.trim() || null
        };

    const res = markId
      ? await window.API.put(`/api/marks/${encodeURIComponent(markId)}`, payload)
      : await window.API.post('/api/marks', payload);

    if (!res.ok) {
      if (bannerEl) {
        bannerEl.style.display = 'flex';
        bannerEl.textContent = res.data?.message || 'Failed to save mark.';
      }
      window.Toast?.error('Marks Error', res.data?.message || 'Failed to save mark.');
      return;
    }

    const saved = res.data?.data;
    if (saved) {
      tr.setAttribute('data-mark-id', String(saved.mark_id));
      marksExistingMap.set(enrId, saved);
    }
    statusCell.innerHTML = '<span class="badge badge-success">Saved</span>';
    window.Toast?.success('Marks Saved', 'Student mark saved cleanly.');
  }

  async function handleBulkSaveMarks() {
    if (isSavingMarks || !activeMarksAssessment) return;
    const maxMarks = parseFloat(activeMarksAssessment.max_marks);
    const tbody = document.getElementById('tch-marks-tbody');
    const bannerEl = document.getElementById('tch-marks-feedback-banner');
    const btn = document.getElementById('btn-tch-marks-save-all');

    const entries = [];
    let hasInvalid = false;

    tbody.querySelectorAll('tr').forEach(tr => {
      const enrId = parseInt(tr.getAttribute('data-enr-id'), 10);
      const scoreInput = tr.querySelector('.tch-mark-score-input');
      const remarksInput = tr.querySelector('.tch-mark-remarks-input');
      const statusCell = tr.querySelector('.tch-mark-status-cell');
      const raw = scoreInput.value.trim();

      if (raw === '') return; // Allow partial grading of entered rows
      const num = parseFloat(raw);
      if (isNaN(num) || num < 0 || num > maxMarks) {
        scoreInput.classList.add('is-invalid');
        statusCell.innerHTML = `<span class="badge badge-danger">Invalid (0–${maxMarks})</span>`;
        hasInvalid = true;
      } else {
        scoreInput.classList.remove('is-invalid');
        entries.push({
          enrollment_id: enrId,
          marks_obtained: num,
          remarks: remarksInput.value.trim() || null
        });
      }
    });

    if (hasInvalid) {
      if (bannerEl) {
        bannerEl.style.display = 'flex';
        bannerEl.textContent = `Validation failed: One or more scores exceed max marks (${maxMarks}) or are negative.`;
      }
      return;
    }

    if (entries.length === 0) {
      window.Toast?.warning('No Marks Entered', 'Enter at least one student mark before saving.');
      return;
    }

    if (bannerEl) bannerEl.style.display = 'none';
    isSavingMarks = true;
    if (btn) btn.disabled = true;

    try {
      const res = await window.API.post('/api/marks/bulk', {
        assessment_id: Number(activeMarksAssessment.assessment_id),
        entries
      });

      if (!res.ok) {
        if (bannerEl) {
          bannerEl.style.display = 'flex';
          bannerEl.textContent = res.data?.message || 'Bulk save rejected.';
        }
        window.Toast?.error('Bulk Save Failed', res.data?.message || 'Bulk marks save failed.');
        return;
      }

      window.Toast?.success('Marks Saved', res.data?.message || 'Marks batch saved cleanly.');
      await loadMarksSheetForAssessment();
    } finally {
      isSavingMarks = false;
      if (btn) btn.disabled = false;
    }
  }

  // --- View 6: Attendance Management ---

  function syncAttendanceSelectors() {
    const courseSel = document.getElementById('tch-att-course');
    const sessSel = document.getElementById('tch-att-session');
    if (!courseSel || !sessSel) return;

    const courseId = courseSel.value;
    const prevSess = sessSel.value;
    const matching = teacherSessions.filter(s => String(s.semester_subject_id) === String(courseId));

    sessSel.innerHTML = '<option value="">Select Session...</option>';
    matching.forEach(s => {
      const opt = document.createElement('option');
      opt.value = String(s.session_id);
      const timeStr = s.session_time ? ` ${String(s.session_time).slice(0, 5)}` : '';
      opt.textContent = `${formatDisplayDate(s.session_date)}${timeStr} — ${s.session_type}${s.topic_covered ? ` (${s.topic_covered})` : ''}`;
      sessSel.appendChild(opt);
    });

    if (prevSess && matching.some(s => String(s.session_id) === prevSess)) {
      sessSel.value = prevSess;
    } else if (matching.length > 0) {
      sessSel.value = String(matching[0].session_id);
    }

    loadAttendanceRollCall();
  }

  async function loadAttendanceRollCall() {
    const courseId = document.getElementById('tch-att-course')?.value;
    const sessId = document.getElementById('tch-att-session')?.value;
    const promptEl = document.getElementById('tch-att-prompt');
    const wrapEl = document.getElementById('tch-att-table-wrap');
    const loadingEl = document.getElementById('tch-att-loading');
    const saveAllBtn = document.getElementById('btn-tch-att-save-all');
    const editSessBtn = document.getElementById('btn-tch-open-edit-session');
    const markAllBtn = document.getElementById('btn-tch-mark-all-present');

    if (!courseId || !sessId) {
      activeAttSession = null;
      if (promptEl) promptEl.style.display = 'block';
      if (wrapEl) wrapEl.style.display = 'none';
      if (saveAllBtn) saveAllBtn.disabled = true;
      if (editSessBtn) editSessBtn.disabled = true;
      if (markAllBtn) markAllBtn.disabled = true;
      updateAttendanceSummaryBadges();
      return;
    }

    activeAttSession = teacherSessions.find(s => String(s.session_id) === String(sessId)) || null;
    if (editSessBtn) editSessBtn.disabled = !activeAttSession;

    if (promptEl) promptEl.style.display = 'none';
    if (wrapEl) wrapEl.style.display = 'none';
    if (loadingEl) loadingEl.style.display = 'flex';

    try {
      const [offRes, recRes] = await Promise.all([
        window.API.get(`/api/semester-subjects/${encodeURIComponent(courseId)}`),
        window.API.get(`/api/attendance/records/session/${encodeURIComponent(sessId)}`)
      ]);

      if (!offRes.ok) throw new Error(offRes.data?.message || 'Unable to load roster.');
      if (!recRes.ok) throw new Error(recRes.data?.message || 'Unable to load session attendance.');

      attRoster = Array.isArray(offRes.data?.data?.enrolled_students) ? offRes.data.data.enrolled_students : [];
      const existingRecs = Array.isArray(recRes.data?.data) ? recRes.data.data : [];
      attExistingMap = new Map(existingRecs.map(r => [Number(r.enrollment_id), r]));

      renderAttendanceTable();
      updateAttendanceSummaryBadges();

      if (wrapEl) wrapEl.style.display = attRoster.length > 0 ? 'block' : 'none';
      if (saveAllBtn) saveAllBtn.disabled = attRoster.length === 0;
      if (markAllBtn) markAllBtn.disabled = attRoster.length === 0;
    } catch (err) {
      window.Toast?.error('Attendance Error', err.message || 'Unable to load attendance roll call.');
    } finally {
      if (loadingEl) loadingEl.style.display = 'none';
    }
  }

  function renderAttendanceTable() {
    const tbody = document.getElementById('tch-att-tbody');
    if (!tbody) return;

    tbody.innerHTML = attRoster.map(stu => {
      const existing = attExistingMap.get(Number(stu.enrollment_id));
      const statusVal = existing ? existing.status : 'Present';
      const remarksVal = existing?.remarks || '';
      const stateBadge = existing
        ? '<span class="badge badge-success">Recorded</span>'
        : '<span class="badge badge-neutral">Unmarked</span>';

      return `
        <tr data-enr-id="${stu.enrollment_id}" data-att-id="${existing ? existing.attendance_id : ''}">
          <td style="font-family: var(--font-mono); font-weight: 600;">${escapeHTML(stu.roll_number)}</td>
          <td><strong>${escapeHTML(stu.first_name)} ${escapeHTML(stu.last_name)}</strong></td>
          <td>
            <select class="form-input tch-att-status-select" style="height: 32px; padding: 4px 8px;">
              <option value="Present" ${statusVal === 'Present' ? 'selected' : ''}>Present</option>
              <option value="Late" ${statusVal === 'Late' ? 'selected' : ''}>Late</option>
              <option value="Absent" ${statusVal === 'Absent' ? 'selected' : ''}>Absent</option>
              <option value="Excused" ${statusVal === 'Excused' ? 'selected' : ''}>Excused</option>
            </select>
          </td>
          <td>
            <input type="text" class="form-input tch-att-remarks-input" maxlength="255"
              value="${escapeHTML(remarksVal)}" placeholder="Optional remarks" style="height: 32px; padding: 4px 8px;">
          </td>
          <td class="tch-att-state-cell">${stateBadge}</td>
          <td style="text-align: right;">
            <button type="button" class="btn btn-secondary btn-xs btn-tch-att-row-save">Save</button>
          </td>
        </tr>
      `;
    }).join('');

    tbody.querySelectorAll('tr').forEach(tr => {
      tr.querySelector('.tch-att-status-select')?.addEventListener('change', () => {
        updateAttendanceSummaryBadges();
      });
      tr.querySelector('.btn-tch-att-row-save')?.addEventListener('click', () => handleSingleAttSave(tr));
    });
  }

  function updateAttendanceSummaryBadges() {
    const bar = document.getElementById('tch-att-summary-badges');
    if (!bar) return;

    if (!activeAttSession) {
      bar.innerHTML = '<span class="badge badge-neutral">Select a session</span>';
      return;
    }

    const counts = { Present: 0, Late: 0, Absent: 0, Excused: 0 };
    document.querySelectorAll('#tch-att-tbody .tch-att-status-select').forEach(sel => {
      if (counts[sel.value] !== undefined) counts[sel.value]++;
    });

    bar.innerHTML = `
      <span class="badge badge-success">Present: ${counts.Present}</span>
      <span class="badge badge-info">Late: ${counts.Late}</span>
      <span class="badge badge-danger">Absent: ${counts.Absent}</span>
      <span class="badge badge-neutral">Excused: ${counts.Excused}</span>
    `;
  }

  async function handleSingleAttSave(tr) {
    if (!activeAttSession) return;
    const enrId = parseInt(tr.getAttribute('data-enr-id'), 10);
    const attId = tr.getAttribute('data-att-id');
    const statusSel = tr.querySelector('.tch-att-status-select');
    const remarksInput = tr.querySelector('.tch-att-remarks-input');
    const stateCell = tr.querySelector('.tch-att-state-cell');

    const payload = attId
      ? { status: statusSel.value, remarks: remarksInput.value.trim() || null }
      : {
          session_id: Number(activeAttSession.session_id),
          enrollment_id: enrId,
          status: statusSel.value,
          remarks: remarksInput.value.trim() || null
        };

    const res = attId
      ? await window.API.put(`/api/attendance/records/${encodeURIComponent(attId)}`, payload)
      : await window.API.post('/api/attendance/records', payload);

    if (!res.ok) {
      window.Toast?.error('Attendance Error', res.data?.message || 'Unable to save attendance record.');
      return;
    }

    const saved = res.data?.data;
    if (saved) {
      tr.setAttribute('data-att-id', String(saved.attendance_id));
      attExistingMap.set(enrId, saved);
    }
    stateCell.innerHTML = '<span class="badge badge-success">Recorded</span>';
    window.Toast?.success('Saved', 'Attendance record saved.');
  }

  async function handleBulkSaveAttendance() {
    if (isSavingAtt || !activeAttSession) return;
    const entries = [];

    document.querySelectorAll('#tch-att-tbody tr').forEach(tr => {
      const enrId = parseInt(tr.getAttribute('data-enr-id'), 10);
      const statusVal = tr.querySelector('.tch-att-status-select')?.value || 'Present';
      const remarksVal = tr.querySelector('.tch-att-remarks-input')?.value.trim() || null;
      entries.push({ enrollment_id: enrId, status: statusVal, remarks: remarksVal });
    });

    if (entries.length === 0) return;

    const btn = document.getElementById('btn-tch-att-save-all');
    isSavingAtt = true;
    if (btn) btn.disabled = true;

    try {
      const res = await window.API.post('/api/attendance/records/bulk', {
        session_id: Number(activeAttSession.session_id),
        entries
      });

      if (!res.ok) {
        window.Toast?.error('Save Failed', res.data?.message || 'Failed to save roll call.');
        return;
      }

      window.Toast?.success('Roll Call Saved', res.data?.message || 'Attendance roll call saved.');
      await loadAttendanceRollCall();
    } finally {
      isSavingAtt = false;
      if (btn) btn.disabled = false;
    }
  }

  function openSessionModal(editSession = null) {
    if (assignedOfferings.length === 0) {
      window.Toast?.warning('No Assigned Courses', 'You need an assigned course offering to schedule a session.');
      return;
    }

    const modal = document.getElementById('modal-tch-session');
    if (!modal) return;
    clearModalErrors(modal);

    const idInput = document.getElementById('tch-sess-form-id');
    const titleEl = document.getElementById('tch-sess-modal-title');
    const courseSel = document.getElementById('tch-sess-form-course');
    const dateInput = document.getElementById('tch-sess-form-date');
    const timeInput = document.getElementById('tch-sess-form-time');
    const typeSel = document.getElementById('tch-sess-form-type');
    const topicInput = document.getElementById('tch-sess-form-topic');

    if (editSession) {
      idInput.value = editSession.session_id;
      titleEl.textContent = 'Edit Attendance Session';
      courseSel.value = String(editSession.semester_subject_id);
      courseSel.disabled = true;
      dateInput.value = toInputDate(editSession.session_date);
      timeInput.value = editSession.session_time ? String(editSession.session_time).slice(0, 5) : '';
      typeSel.value = editSession.session_type || 'Lecture';
      topicInput.value = editSession.topic_covered || '';
    } else {
      idInput.value = '';
      titleEl.textContent = 'Schedule Attendance Session';
      courseSel.disabled = false;
      const curCourse = document.getElementById('tch-att-course')?.value;
      courseSel.value = curCourse || String(assignedOfferings[0].semester_subject_id);
      dateInput.value = getTodayInputDate();
      timeInput.value = '09:30';
      typeSel.value = 'Lecture';
      topicInput.value = '';
    }

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
  }

  async function handleSubmitSession() {
    if (isSavingSess) return;
    const modal = document.getElementById('modal-tch-session');
    clearModalErrors(modal);

    const editId = document.getElementById('tch-sess-form-id')?.value;
    const courseEl = document.getElementById('tch-sess-form-course');
    const dateEl = document.getElementById('tch-sess-form-date');
    const timeEl = document.getElementById('tch-sess-form-time');
    const typeEl = document.getElementById('tch-sess-form-type');
    const topicEl = document.getElementById('tch-sess-form-topic');

    if (!dateEl?.value) {
      setFieldError(dateEl, document.getElementById('tch-sess-form-date-error'), 'Session date is required.');
      return;
    }

    const payload = {
      session_date: dateEl.value,
      session_time: timeEl?.value || null,
      session_type: typeEl?.value || 'Lecture',
      topic_covered: (topicEl?.value || '').trim() || null
    };
    if (!editId) payload.semester_subject_id = parseInt(courseEl.value, 10);

    const btn = document.getElementById('btn-tch-sess-form-submit');
    isSavingSess = true;
    if (btn) btn.disabled = true;

    try {
      const res = editId
        ? await window.API.put(`/api/attendance/sessions/${encodeURIComponent(editId)}`, payload)
        : await window.API.post('/api/attendance/sessions', payload);

      if (!res.ok) {
        const msg = res.data?.message || 'Unable to save session.';
        setFieldError(dateEl, document.getElementById('tch-sess-form-date-error'), msg);
        return;
      }

      const savedSess = res.data?.data;
      modal.classList.remove('is-open');
      document.body.style.overflow = '';
      window.Toast?.success(editId ? 'Session Updated' : 'Session Created', 'Attendance session saved.');
      await loadAllTeacherData();
      if (savedSess) {
        const courseSel = document.getElementById('tch-att-course');
        if (courseSel) courseSel.value = String(savedSess.semester_subject_id);
        syncAttendanceSelectors();
        const sessSel = document.getElementById('tch-att-session');
        if (sessSel) {
          sessSel.value = String(savedSess.session_id);
          loadAttendanceRollCall();
        }
      }
    } finally {
      isSavingSess = false;
      if (btn) btn.disabled = false;
    }
  }

  // --- View 7: Analytics ---

  async function loadAnalyticsForSelectedCourse() {
    const courseId = document.getElementById('tch-ana-course')?.value;
    const threshold = Math.min(100, Math.max(0, parseFloat(document.getElementById('tch-ana-threshold')?.value || '75')));
    const loadingEl = document.getElementById('tch-ana-loading');
    const emptyEl = document.getElementById('tch-ana-empty');
    const contentEl = document.getElementById('tch-ana-content');

    if (!courseId || assignedOfferings.length === 0) {
      if (contentEl) contentEl.style.display = 'none';
      if (emptyEl) emptyEl.style.display = 'block';
      return;
    }

    if (emptyEl) emptyEl.style.display = 'none';
    if (contentEl) contentEl.style.display = 'none';
    if (loadingEl) loadingEl.style.display = 'flex';

    try {
      const [perfRes, attRes] = await Promise.all([
        window.API.get(`/api/performance/semester-subject/${encodeURIComponent(courseId)}`),
        window.API.get(`/api/attendance/analytics/semester-subject/${encodeURIComponent(courseId)}?threshold=${encodeURIComponent(threshold)}`)
      ]);

      if (!perfRes.ok) throw new Error(perfRes.data?.message || 'Unable to compute performance analytics.');
      if (!attRes.ok) throw new Error(attRes.data?.message || 'Unable to compute attendance analytics.');

      const perf = perfRes.data;
      const att = attRes.data;

      // Top KPIs
      document.getElementById('ana-kpi-avg-marks').textContent = perf.class_summary.students_evaluated > 0
        ? `${Number(perf.class_summary.class_average_percentage).toFixed(2)}%`
        : 'Not Evaluated';
      document.getElementById('ana-kpi-evaluated').textContent = `${perf.class_summary.students_evaluated} of ${perf.class_summary.total_students_enrolled} students graded`;

      document.getElementById('ana-kpi-hi-lo').textContent = perf.class_summary.students_evaluated > 0
        ? `${Number(perf.class_summary.highest_percentage).toFixed(1)}% / ${Number(perf.class_summary.lowest_percentage).toFixed(1)}%`
        : '—';

      document.getElementById('ana-kpi-avg-att').textContent = (att.class_summary.evaluated_count > 0 && att.class_summary.class_average_percentage !== null)
        ? `${Number(att.class_summary.class_average_percentage).toFixed(2)}%`
        : 'Not Evaluated';
      document.getElementById('ana-kpi-sessions').textContent = `${att.class_summary.total_sessions_conducted} session(s) conducted`;

      document.getElementById('ana-kpi-defaulters').textContent = String(att.class_summary.low_attendance_count);
      document.getElementById('ana-kpi-threshold-label').textContent = `Below ${threshold}% evaluated attendance`;

      // Assessment-wise real bar chart
      const barsEl = document.getElementById('tch-ana-ass-bars');
      const assList = perf.assessments || [];
      if (barsEl) {
        if (assList.length === 0) {
          barsEl.innerHTML = '<div style="color: var(--color-slate-500); font-size: var(--font-size-sm); padding: 12px 0;">No assessments created for this course yet.</div>';
        } else {
          barsEl.innerHTML = assList.map(a => {
            const pct = a.submissions_count > 0 ? Math.min(100, Math.max(0, Number(a.average_percentage))) : 0;
            const label = a.submissions_count > 0 ? `${pct.toFixed(1)}% (Avg ${a.average_score}/${a.max_marks})` : 'No marks entered';
            return `
              <div style="margin-bottom: 12px;">
                <div style="display: flex; justify-content: space-between; font-size: 0.8rem; margin-bottom: 4px;">
                  <strong>${escapeHTML(a.assessment_name)}</strong>
                  <span style="color: var(--color-slate-600);">${escapeHTML(label)}</span>
                </div>
                <div style="height: 10px; background: var(--color-slate-100); border-radius: 999px; overflow: hidden;">
                  <div style="width: ${pct}%; height: 100%; background: var(--role-teacher-accent, #059669); border-radius: 999px; transition: width 0.3s ease;"></div>
                </div>
              </div>
            `;
          }).join('');
        }
      }

      // Low-Attendance Defaulters
      const defList = att.low_attendance_students || [];
      const defEmpty = document.getElementById('tch-ana-defaulters-empty');
      const defWrap = document.getElementById('tch-ana-defaulters-wrap');
      const defBody = document.getElementById('tch-ana-defaulters-tbody');
      if (defList.length === 0) {
        if (defEmpty) defEmpty.style.display = 'block';
        if (defWrap) defWrap.style.display = 'none';
      } else {
        if (defEmpty) defEmpty.style.display = 'none';
        if (defWrap) defWrap.style.display = 'block';
        if (defBody) {
          defBody.innerHTML = defList.map(d => `
            <tr>
              <td style="font-family: var(--font-mono); font-weight: 600;">${escapeHTML(d.roll_number)}</td>
              <td><strong>${escapeHTML(d.first_name)} ${escapeHTML(d.last_name)}</strong></td>
              <td>${d.attended_count}/${d.evaluated_count}</td>
              <td><span class="badge badge-danger">${Number(d.attendance_percentage).toFixed(2)}%</span></td>
            </tr>
          `).join('');
        }
      }

      // Combined Student-wise Performance & Attendance table
      const perfStudents = perf.students || [];
      const attMap = new Map((att.students || []).map(s => [Number(s.enrollment_id), s]));
      const stuBadge = document.getElementById('tch-ana-stu-badge');
      const stuBody = document.getElementById('tch-ana-stu-tbody');

      if (stuBadge) stuBadge.textContent = `${perfStudents.length} Enrolled`;
      if (stuBody) {
        stuBody.innerHTML = perfStudents.length === 0
          ? '<tr><td colspan="7" style="text-align: center; color: var(--color-slate-500); padding: 18px;">No enrolled students in this semester.</td></tr>'
          : perfStudents.map(sp => {
              const sa = attMap.get(Number(sp.enrollment_id));
              const marksLabel = sp.assessments_taken > 0 && sp.percentage !== null
                ? `${Number(sp.percentage).toFixed(2)}% (${sp.total_marks_obtained}/${sp.total_max_marks})`
                : 'Not Evaluated';
              const attLabel = (sa && sa.evaluated_count > 0 && sa.attendance_percentage !== null)
                ? `${Number(sa.attendance_percentage).toFixed(2)}%`
                : 'Not Evaluated';

              const lowAtt = sa && sa.evaluated_count > 0 && sa.attendance_percentage < threshold;
              const lowPerf = sp.assessments_taken > 0 && sp.percentage !== null && sp.percentage < 50;
              const attentionBadge = (lowAtt || lowPerf)
                ? `<span class="badge badge-warning">Attention Needed</span>`
                : (sp.assessments_taken === 0 && (!sa || sa.evaluated_count === 0)
                    ? '<span class="badge badge-neutral">Not Evaluated</span>'
                    : '<span class="badge badge-success">On Track</span>');

              return `
                <tr>
                  <td style="font-family: var(--font-mono); font-weight: 600;">${escapeHTML(sp.roll_number)}</td>
                  <td><strong>${escapeHTML(sp.first_name)} ${escapeHTML(sp.last_name)}</strong></td>
                  <td>${sp.assessments_taken}</td>
                  <td><strong>${escapeHTML(marksLabel)}</strong></td>
                  <td>${sa ? sa.evaluated_count : 0}</td>
                  <td><strong>${escapeHTML(attLabel)}</strong></td>
                  <td>${attentionBadge}</td>
                </tr>
              `;
            }).join('');
      }

      if (contentEl) contentEl.style.display = 'block';
    } catch (err) {
      window.Toast?.error('Analytics Error', err.message || 'Unable to compute course analytics.');
      if (emptyEl) emptyEl.style.display = 'block';
    } finally {
      if (loadingEl) loadingEl.style.display = 'none';
    }
  }

  // --- View 8: Profile / Account ---

  function renderProfileView() {
    const prof = currentUser?.profile || {};
    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val || '—';
    };
    setText('tch-prof-code', prof.teacher_code);
    setText('tch-prof-dept', prof.department);
    setText('tch-prof-desig', prof.designation || 'Faculty');
    setText('tch-prof-courses-count', String(assignedOfferings.length));
  }

  async function handleChangePassword() {
    const curEl = document.getElementById('tch-pwd-current');
    const newEl = document.getElementById('tch-pwd-new');
    const curErr = document.getElementById('tch-pwd-current-error');
    const newErr = document.getElementById('tch-pwd-new-error');
    if (curErr) curErr.textContent = '';
    if (newErr) newErr.textContent = '';

    const curPwd = curEl?.value || '';
    const newPwd = newEl?.value || '';

    if (!curPwd) {
      setFieldError(curEl, curErr, 'Current password is required.');
      return;
    }
    if (newPwd.length < 12) {
      setFieldError(newEl, newErr, 'New password must be at least 12 characters long.');
      return;
    }

    const res = await window.API.post('/api/auth/change-password', {
      current_password: curPwd,
      new_password: newPwd
    });

    if (!res.ok) {
      setFieldError(curEl, curErr, res.data?.message || 'Password change failed.');
      return;
    }

    window.Toast?.success('Password Updated', 'Password rotated. Re-authenticate with your new password.');
    setTimeout(() => window.Auth?.logout?.(), 900);
  }

  // --- Event Binding & Init ---

  function bindEvents() {
    Object.entries(VIEW_MAP).forEach(([viewName, cfg]) => {
      document.getElementById(cfg.navId)?.addEventListener('click', (e) => {
        e.preventDefault();
        switchView(viewName);
      });
    });

    document.getElementById('btn-tch-quick-courses')?.addEventListener('click', () => switchView('courses'));
    document.getElementById('btn-tch-quick-assessments')?.addEventListener('click', () => switchView('assessments'));
    document.getElementById('btn-tch-quick-marks')?.addEventListener('click', () => switchView('marks'));
    document.getElementById('btn-tch-quick-attendance')?.addEventListener('click', () => switchView('attendance'));
    document.getElementById('btn-tch-ov-view-assessments')?.addEventListener('click', () => switchView('assessments'));
    document.getElementById('btn-tch-ov-view-sessions')?.addEventListener('click', () => switchView('attendance'));
    document.getElementById('btn-tch-dropdown-courses')?.addEventListener('click', () => switchView('courses'));
    document.getElementById('btn-tch-alerts')?.addEventListener('click', () => switchView('analytics'));

    // My Courses filters
    document.getElementById('btn-tch-courses-refresh')?.addEventListener('click', loadAllTeacherData);
    document.getElementById('btn-tch-courses-retry')?.addEventListener('click', loadAllTeacherData);
    document.getElementById('tch-courses-search')?.addEventListener('input', renderCoursesView);
    document.getElementById('tch-courses-ay')?.addEventListener('change', renderCoursesView);
    document.getElementById('tch-courses-sem')?.addEventListener('change', renderCoursesView);
    const resetCourses = () => {
      document.getElementById('tch-courses-search').value = '';
      document.getElementById('tch-courses-ay').value = 'all';
      document.getElementById('tch-courses-sem').value = 'all';
      renderCoursesView();
    };
    document.getElementById('btn-tch-courses-reset')?.addEventListener('click', resetCourses);
    document.getElementById('btn-tch-courses-clear')?.addEventListener('click', resetCourses);

    // Roster filters
    document.getElementById('btn-tch-roster-refresh')?.addEventListener('click', loadAllTeacherData);
    document.getElementById('btn-tch-roster-retry')?.addEventListener('click', loadAllTeacherData);
    document.getElementById('tch-roster-search')?.addEventListener('input', renderRosterView);
    document.getElementById('tch-roster-course')?.addEventListener('change', renderRosterView);
    document.getElementById('tch-roster-status')?.addEventListener('change', renderRosterView);
    const resetRoster = () => {
      document.getElementById('tch-roster-search').value = '';
      document.getElementById('tch-roster-course').value = 'all';
      document.getElementById('tch-roster-status').value = 'all';
      renderRosterView();
    };
    document.getElementById('btn-tch-roster-reset')?.addEventListener('click', resetRoster);
    document.getElementById('btn-tch-roster-clear')?.addEventListener('click', resetRoster);

    // Assessments events
    document.getElementById('btn-tch-ass-refresh')?.addEventListener('click', loadAllTeacherData);
    document.getElementById('btn-tch-ass-retry')?.addEventListener('click', loadAllTeacherData);
    document.getElementById('btn-tch-open-create-ass')?.addEventListener('click', () => openAssessmentModal(null));
    document.getElementById('btn-tch-ass-empty-create')?.addEventListener('click', () => openAssessmentModal(null));
    document.getElementById('btn-tch-ass-form-submit')?.addEventListener('click', handleSubmitAssessment);
    document.getElementById('btn-tch-del-ass-confirm')?.addEventListener('click', handleConfirmDeleteAssessment);
    document.getElementById('tch-ass-search')?.addEventListener('input', renderAssessmentsView);
    document.getElementById('tch-ass-course')?.addEventListener('change', renderAssessmentsView);
    document.getElementById('tch-ass-type')?.addEventListener('change', renderAssessmentsView);
    const resetAss = () => {
      document.getElementById('tch-ass-search').value = '';
      document.getElementById('tch-ass-course').value = 'all';
      document.getElementById('tch-ass-type').value = 'all';
      renderAssessmentsView();
    };
    document.getElementById('btn-tch-ass-reset')?.addEventListener('click', resetAss);
    document.getElementById('btn-tch-ass-clear')?.addEventListener('click', resetAss);

    // Marks events
    document.getElementById('tch-marks-course')?.addEventListener('change', syncMarksSelectors);
    document.getElementById('tch-marks-assessment')?.addEventListener('change', loadMarksSheetForAssessment);
    document.getElementById('btn-tch-marks-save-all')?.addEventListener('click', handleBulkSaveMarks);

    // Attendance events
    document.getElementById('tch-att-course')?.addEventListener('change', syncAttendanceSelectors);
    document.getElementById('tch-att-session')?.addEventListener('change', loadAttendanceRollCall);
    document.getElementById('btn-tch-open-create-session')?.addEventListener('click', () => openSessionModal(null));
    document.getElementById('btn-tch-open-edit-session')?.addEventListener('click', () => {
      if (activeAttSession) openSessionModal(activeAttSession);
    });
    document.getElementById('btn-tch-sess-form-submit')?.addEventListener('click', handleSubmitSession);
    document.getElementById('btn-tch-mark-all-present')?.addEventListener('click', () => {
      document.querySelectorAll('#tch-att-tbody .tch-att-status-select').forEach(sel => {
        sel.value = 'Present';
      });
      updateAttendanceSummaryBadges();
    });
    document.getElementById('btn-tch-att-save-all')?.addEventListener('click', handleBulkSaveAttendance);

    // Analytics events
    document.getElementById('tch-ana-course')?.addEventListener('change', loadAnalyticsForSelectedCourse);
    document.getElementById('tch-ana-threshold')?.addEventListener('change', loadAnalyticsForSelectedCourse);
    document.getElementById('btn-tch-ana-refresh')?.addEventListener('click', loadAnalyticsForSelectedCourse);

    // Profile change password
    document.getElementById('btn-tch-change-pwd-submit')?.addEventListener('click', handleChangePassword);

    // Modal closers
    [
      'modal-tch-course-details',
      'modal-tch-student-summary',
      'modal-tch-assessment',
      'modal-tch-delete-assessment',
      'modal-tch-session'
    ].forEach(modalId => {
      document.querySelectorAll(`[data-close-modal="${modalId}"]`).forEach(btn => {
        btn.addEventListener('click', () => {
          document.getElementById(modalId)?.classList.remove('is-open');
          document.body.style.overflow = '';
        });
      });
      const backdrop = document.getElementById(modalId);
      if (backdrop) {
        backdrop.addEventListener('click', (e) => {
          if (e.target === backdrop) {
            backdrop.classList.remove('is-open');
            document.body.style.overflow = '';
          }
        });
      }
    });

    window.addEventListener('hashchange', () => {
      const h = window.location.hash.replace('#', '');
      if (VIEW_MAP[h]) switchView(h);
    });
  }

  function init() {
    const cachedUser = window.Auth?.getUser?.();
    if (cachedUser && cachedUser.role !== 'Teacher') return;

    bindEvents();
    const initialHash = window.location.hash.replace('#', '');
    if (VIEW_MAP[initialHash]) {
      switchView(initialHash);
    } else {
      switchView('overview');
    }
    loadAllTeacherData();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.TeacherPortal = {
    switchView,
    reload: loadAllTeacherData
  };
})();
