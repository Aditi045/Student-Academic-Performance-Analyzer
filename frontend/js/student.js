/**
 * Student Portal Dashboard Controller
 * Student Academic Performance Analyzer
 *
 * Implements all 6 Student Dashboard sections using exclusively self-scoped
 * backend APIs (/api/student/*) derived from the authenticated JWT:
 * 1. Overview (KPIs, Recent Marks, Subject Academic Summary, Honest Empty State)
 * 2. My Courses (Enrolled Semesters/Subjects, Search/Filter, Details Modal)
 * 3. My Marks & Results (Subject Summary + Assessment Marks, Pending vs 0 clarity)
 * 4. My Attendance (Read-only Subject Summary & Session History, Excused exclusion)
 * 5. Performance Analytics (Subject Marks, Assessment Trends, Attendance Bars)
 * 6. Profile / Account (Read-only profile details + Change Password flow)
 */

(function () {
  'use strict';

  const VIEW_MAP = {
    overview: { elId: 'view-stu-overview', navId: 'nav-stu-overview', label: 'Overview' },
    courses: { elId: 'view-stu-courses', navId: 'nav-stu-courses', label: 'My Courses' },
    marks: { elId: 'view-stu-marks', navId: 'nav-stu-marks', label: 'My Marks & Results' },
    attendance: { elId: 'view-stu-attendance', navId: 'nav-stu-attendance', label: 'My Attendance' },
    analytics: { elId: 'view-stu-analytics', navId: 'nav-stu-analytics', label: 'Performance Analytics' },
    reports: { elId: 'view-stu-reports', navId: 'nav-stu-reports', label: 'My Academic Reports' },
    profile: { elId: 'view-stu-profile', navId: 'nav-stu-profile', label: 'Profile / Account' }
  };

  let overviewData = null;
  let coursesData = { enrollments: [], courses: [] };
  let marksData = { enrollments: [], summary: null, subject_summaries: [], assessments: [] };
  let attendanceData = { enrollments: [], summary: null, subjects: [], sessions: [] };
  let analyticsData = null;
  let profileData = null;

  let activeLoadPromise = null;
  let activeModalCourse = null;
  let isChangingPassword = false;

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

  function formatDisplayTime(val) {
    if (!val) return '';
    const str = String(val);
    return str.length >= 5 ? str.slice(0, 5) : str;
  }

  function formatDateTime(val) {
    if (!val) return 'Current session';
    const d = new Date(val);
    if (isNaN(d.getTime())) return String(val);
    return d.toLocaleString(undefined, {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit'
    });
  }

  function formatScore(val) {
    if (val === null || val === undefined || isNaN(Number(val))) return '—';
    return Number(val).toFixed(2);
  }

  function formatPct(val) {
    if (val === null || val === undefined || isNaN(Number(val))) return '—';
    return `${Number(val).toFixed(2)}%`;
  }

  function renderEligibilityBadge(status) {
    if (status === 'Eligible') {
      return '<span class="badge badge-success">Eligible</span>';
    }
    if (status === 'Low Attendance / Ineligible') {
      return '<span class="badge badge-danger">Low Attendance</span>';
    }
    return '<span class="badge badge-neutral">Not Evaluated</span>';
  }

  function renderAttendanceStatusBadge(status) {
    if (status === 'Present') return '<span class="badge badge-success">Present</span>';
    if (status === 'Late') return '<span class="badge badge-warning">Late</span>';
    if (status === 'Absent') return '<span class="badge badge-danger">Absent</span>';
    if (status === 'Excused') return '<span class="badge badge-info">Excused</span>';
    return '<span class="badge badge-neutral">Unmarked</span>';
  }

  function populateSemesterDropdown(selectEl, enrollments) {
    if (!selectEl) return;
    const prev = selectEl.value || 'all';
    selectEl.innerHTML = '<option value="all">All Enrolled Semesters</option>';
    (enrollments || []).forEach(e => {
      const opt = document.createElement('option');
      opt.value = String(e.semester_id);
      opt.textContent = `${e.term_name} (${e.year_name})`;
      selectEl.appendChild(opt);
    });
    if (Array.from(selectEl.options).some(o => o.value === prev)) {
      selectEl.value = prev;
    }
  }

  function populateCourseDropdown(selectEl, courses, semesterFilter = 'all') {
    if (!selectEl) return;
    const prev = selectEl.value || 'all';
    selectEl.innerHTML = '<option value="all">All Subjects</option>';
    (courses || []).forEach(c => {
      if (semesterFilter !== 'all' && String(c.semester_id) !== String(semesterFilter)) return;
      const opt = document.createElement('option');
      opt.value = String(c.semester_subject_id);
      opt.textContent = `${c.subject_code} — ${c.subject_name} (${c.term_name})`;
      selectEl.appendChild(opt);
    });
    if (Array.from(selectEl.options).some(o => o.value === prev)) {
      selectEl.value = prev;
    }
  }

  // --- View Routing ---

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
    else if (target === 'marks') renderMarksView();
    else if (target === 'attendance') renderAttendanceView();
    else if (target === 'analytics') loadAnalytics();
    else if (target === 'reports') window.Reports?.reload?.();
    else if (target === 'profile') renderProfileView();
  }

  // --- Data Fetching ---

  async function loadAllStudentData() {
    if (activeLoadPromise) return activeLoadPromise;

    const overviewLoading = document.getElementById('stu-overview-loading');
    const overviewErr = document.getElementById('stu-overview-error');
    if (overviewLoading && !overviewData) overviewLoading.style.display = 'block';
    if (overviewErr) overviewErr.style.display = 'none';

    activeLoadPromise = (async () => {
      try {
        const [ovRes, crsRes, mrkRes, attRes, anaRes, profRes] = await Promise.all([
          window.API.get('/api/student/overview'),
          window.API.get('/api/student/courses'),
          window.API.get('/api/student/marks'),
          window.API.get('/api/student/attendance'),
          window.API.get('/api/student/analytics'),
          window.API.get('/api/student/profile')
        ]);

        if (ovRes.ok && ovRes.data?.data) {
          overviewData = ovRes.data.data;
        } else if (overviewErr) {
          overviewErr.style.display = 'block';
          const msgEl = document.getElementById('stu-overview-error-msg');
          if (msgEl) msgEl.textContent = ovRes.message || 'Could not retrieve student overview.';
        }

        if (crsRes.ok && crsRes.data?.data) {
          coursesData = crsRes.data.data;
        }
        if (mrkRes.ok && mrkRes.data?.data) {
          marksData = mrkRes.data.data;
        }
        if (attRes.ok && attRes.data?.data) {
          attendanceData = attRes.data.data;
        }
        if (anaRes.ok && anaRes.data?.data) {
          analyticsData = anaRes.data.data;
        }
        if (profRes.ok && profRes.data?.data) {
          profileData = profRes.data.data;
        }

        populateAllDropdowns();
        updateTopbarTermPill();
        renderOverview();
        renderCoursesView();
        renderMarksView();
        renderAttendanceView();
        renderAnalyticsView();
        renderProfileView();
      } catch (err) {
        console.error('Student data initialization error:', err);
        if (overviewErr) overviewErr.style.display = 'block';
      } finally {
        if (overviewLoading) overviewLoading.style.display = 'none';
        activeLoadPromise = null;
      }
    })();

    return activeLoadPromise;
  }

  function updateTopbarTermPill() {
    const pillText = document.getElementById('active-term-text');
    const pillDot = document.getElementById('active-term-dot');
    if (!pillText || !pillDot) return;

    const enrollments = coursesData.enrollments || overviewData?.enrollments || [];
    const now = new Date();
    const activeEnr = enrollments.find(e => {
      if (!e.ay_start_date || !e.ay_end_date) return false;
      const start = new Date(e.ay_start_date);
      const end = new Date(e.ay_end_date);
      return !isNaN(start.getTime()) && !isNaN(end.getTime()) && now >= start && now <= end;
    });

    if (activeEnr) {
      pillText.textContent = `${activeEnr.year_name} • Term Active`;
      pillDot.className = 'status-dot pulsing';
    } else {
      pillText.textContent = 'No Active Academic Term';
      pillDot.className = 'status-dot status-dot-neutral';
    }
  }

  function populateAllDropdowns() {
    const enrollments = coursesData.enrollments || overviewData?.enrollments || [];
    const courses = coursesData.courses || [];

    populateSemesterDropdown(document.getElementById('stu-crs-semester'), enrollments);
    populateSemesterDropdown(document.getElementById('stu-mrk-semester'), enrollments);
    populateSemesterDropdown(document.getElementById('stu-att-semester'), enrollments);
    populateSemesterDropdown(document.getElementById('stu-ana-semester'), enrollments);

    const mrkSem = document.getElementById('stu-mrk-semester')?.value || 'all';
    populateCourseDropdown(document.getElementById('stu-mrk-course'), courses, mrkSem);

    const attSem = document.getElementById('stu-att-semester')?.value || 'all';
    populateCourseDropdown(document.getElementById('stu-att-course'), courses, attSem);
  }

  // --- View 1: Overview ---

  function renderOverview() {
    const emptyEl = document.getElementById('student-empty-state');
    const contentEl = document.getElementById('stu-overview-content');

    const kpiCourses = document.getElementById('student-stat-courses');
    const kpiCoursesDesc = document.getElementById('student-stat-courses-desc');
    const kpiSem = document.getElementById('student-stat-semester');
    const kpiSemDesc = document.getElementById('student-stat-semester-desc');
    const kpiAss = document.getElementById('student-stat-assessments');
    const kpiAssDesc = document.getElementById('student-stat-assessments-desc');
    const kpiAtt = document.getElementById('student-stat-attendance');
    const kpiAttDesc = document.getElementById('student-stat-attendance-desc');

    if (!overviewData) return;

    const sum = overviewData.summary;
    const curSem = overviewData.current_semester;
    const attSum = sum.attendance_summary;

    if (kpiCourses) kpiCourses.textContent = String(sum.enrolled_subjects);
    if (kpiCoursesDesc) {
      kpiCoursesDesc.textContent = sum.enrolled_subjects > 0
        ? `Across ${sum.enrolled_semesters} enrolled semester(s)`
        : '0 active enrollments';
    }

    if (kpiSem) {
      kpiSem.textContent = curSem ? curSem.term_name : '—';
    }
    if (kpiSemDesc) {
      kpiSemDesc.textContent = curSem
        ? `${curSem.year_name} • ${curSem.enrollment_status}`
        : 'No semester enrollment';
    }

    if (kpiAss) {
      kpiAss.textContent = `${sum.assessments_completed} / ${sum.assessments_total}`;
    }
    if (kpiAssDesc) {
      kpiAssDesc.textContent = sum.assessments_total > 0
        ? `${sum.assessments_pending} pending evaluation`
        : 'No assessments published';
    }

    if (kpiAtt) {
      kpiAtt.textContent = attSum && attSum.evaluated_count > 0 && attSum.attendance_percentage !== null
        ? `${attSum.attendance_percentage.toFixed(1)}%`
        : 'Not Evaluated';
    }
    if (kpiAttDesc) {
      if (attSum && attSum.evaluated_count > 0) {
        kpiAttDesc.textContent = `${attSum.attended_count}/${attSum.evaluated_count} evaluated attended (${attSum.excused_count} excused)`;
      } else if (attSum && attSum.excused_count > 0) {
        kpiAttDesc.textContent = `${attSum.excused_count} excused leave(s) — 0 evaluated`;
      } else {
        kpiAttDesc.textContent = 'No sessions evaluated';
      }
    }

    // Notification dot if any enrolled course has low attendance (< 75%)
    const notifDot = document.getElementById('stu-notif-dot');
    const hasLowAtt = (overviewData.subject_summary || []).some(
      s => s.attendance_status === 'Low Attendance / Ineligible'
    );
    if (notifDot) notifDot.style.display = hasLowAtt ? 'block' : 'none';

    const hasEnrollments = sum.enrolled_semesters > 0 || sum.enrolled_subjects > 0;
    if (!hasEnrollments) {
      if (emptyEl) emptyEl.style.display = 'block';
      if (contentEl) contentEl.style.display = 'none';
      return;
    }

    if (emptyEl) emptyEl.style.display = 'none';
    if (contentEl) contentEl.style.display = 'block';

    // Cumulative Marks Average & Standing banner
    const avgEl = document.getElementById('stu-ov-marks-avg');
    if (avgEl) {
      avgEl.textContent = sum.overall_marks_percentage !== null
        ? `${sum.overall_marks_percentage.toFixed(2)}% (${sum.overall_marks_obtained.toFixed(2)} / ${sum.overall_max_marks.toFixed(2)})`
        : 'Not Evaluated';
    }

    const standingEl = document.getElementById('stu-ov-att-standing');
    if (standingEl && attSum) {
      standingEl.innerHTML = renderEligibilityBadge(attSum.eligibility_status);
    }

    // Recent Marks table
    const recentMarks = overviewData.recent_marks || [];
    const recentEmpty = document.getElementById('stu-ov-marks-empty');
    const recentWrap = document.getElementById('stu-ov-marks-wrap');
    const recentTbody = document.getElementById('stu-ov-recent-marks-tbody');

    if (recentMarks.length === 0) {
      if (recentEmpty) recentEmpty.style.display = 'block';
      if (recentWrap) recentWrap.style.display = 'none';
    } else {
      if (recentEmpty) recentEmpty.style.display = 'none';
      if (recentWrap) recentWrap.style.display = 'block';
      if (recentTbody) {
        recentTbody.innerHTML = recentMarks.map(m => `
          <tr>
            <td>
              <div class="font-mono" style="font-weight: 600; font-size: var(--font-size-xs); color: var(--color-slate-800);">${escapeHTML(m.subject_code)}</div>
              <div style="font-size: var(--font-size-xs); color: var(--color-slate-500);">${escapeHTML(m.subject_name)}</div>
            </td>
            <td>
              <div style="font-weight: 500;">${escapeHTML(m.assessment_name)}</div>
              <div style="font-size: var(--font-size-xs); color: var(--color-slate-500);">${escapeHTML(m.assessment_type)}</div>
            </td>
            <td class="font-mono">${formatScore(m.marks_obtained)} / ${formatScore(m.max_marks)}</td>
            <td><span class="badge badge-student">${formatPct(m.percentage)}</span></td>
          </tr>
        `).join('');
      }
    }

    // Subject Summary table
    const subjList = overviewData.subject_summary || [];
    const subjEmpty = document.getElementById('stu-ov-subj-empty');
    const subjWrap = document.getElementById('stu-ov-subj-wrap');
    const subjTbody = document.getElementById('stu-ov-subj-tbody');

    if (subjList.length === 0) {
      if (subjEmpty) subjEmpty.style.display = 'block';
      if (subjWrap) subjWrap.style.display = 'none';
    } else {
      if (subjEmpty) subjEmpty.style.display = 'none';
      if (subjWrap) subjWrap.style.display = 'block';
      if (subjTbody) {
        subjTbody.innerHTML = subjList.map(s => `
          <tr>
            <td>
              <div class="font-mono" style="font-weight: 600; font-size: var(--font-size-xs);">${escapeHTML(s.subject_code)}</div>
              <div style="font-size: var(--font-size-xs); color: var(--color-slate-600);">${escapeHTML(s.subject_name)}</div>
            </td>
            <td>${s.percentage !== null ? `<span style="font-weight: 600;">${s.percentage.toFixed(2)}%</span>` : '<span class="text-muted">Not Evaluated</span>'}</td>
            <td>${s.attendance_percentage !== null ? `<span style="font-weight: 600;">${s.attendance_percentage.toFixed(1)}%</span> <span style="font-size: var(--font-size-xs); color: var(--color-slate-500);">(${s.attended_count}/${s.evaluated_sessions})</span>` : '<span class="text-muted">Not Evaluated</span>'}</td>
            <td>${renderEligibilityBadge(s.attendance_status)}</td>
          </tr>
        `).join('');
      }
    }
  }

  // --- View 2: My Courses ---

  function getFilteredCourses() {
    const search = (document.getElementById('stu-crs-search')?.value || '').trim().toLowerCase();
    const semFilter = document.getElementById('stu-crs-semester')?.value || 'all';
    const all = coursesData.courses || [];

    return all.filter(c => {
      if (semFilter !== 'all' && String(c.semester_id) !== String(semFilter)) return false;
      if (search) {
        const hay = `${c.subject_code} ${c.subject_name} ${c.department} ${c.term_name} ${c.year_name} ${c.instructor_name || ''}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });
  }

  function renderCoursesView() {
    const tbody = document.getElementById('stu-crs-tbody');
    const emptyEl = document.getElementById('stu-crs-empty');
    const emptyDesc = document.getElementById('stu-crs-empty-desc');
    const clearBtn = document.getElementById('btn-stu-crs-clear');
    const wrapEl = document.getElementById('stu-crs-table-wrap');
    const badgeEl = document.getElementById('stu-crs-count-badge');

    const totalAll = (coursesData.courses || []).length;
    const filtered = getFilteredCourses();

    if (badgeEl) badgeEl.textContent = `${filtered.length} Course${filtered.length === 1 ? '' : 's'}`;

    if (filtered.length === 0) {
      if (wrapEl) wrapEl.style.display = 'none';
      if (emptyEl) emptyEl.style.display = 'block';
      const hasFilters = Boolean((document.getElementById('stu-crs-search')?.value || '').trim()) ||
        (document.getElementById('stu-crs-semester')?.value || 'all') !== 'all';
      if (emptyDesc) {
        emptyDesc.textContent = totalAll === 0
          ? 'You are not currently enrolled in any semester course offerings.'
          : 'No enrolled courses match your current search or semester filter.';
      }
      if (clearBtn) clearBtn.style.display = hasFilters ? 'inline-flex' : 'none';
      return;
    }

    if (emptyEl) emptyEl.style.display = 'none';
    if (wrapEl) wrapEl.style.display = 'block';

    if (tbody) {
      tbody.innerHTML = filtered.map(c => `
        <tr>
          <td><span class="font-mono" style="font-weight: 700; color: var(--color-slate-900);">${escapeHTML(c.subject_code)}</span></td>
          <td>
            <div style="font-weight: 600; color: var(--color-slate-900);">${escapeHTML(c.subject_name)}</div>
            <div style="font-size: var(--font-size-xs); color: var(--color-slate-500);">${escapeHTML(c.department)}</div>
          </td>
          <td>${escapeHTML(c.credits)}</td>
          <td>
            <div style="font-weight: 500;">${escapeHTML(c.term_name)}</div>
            <div style="font-size: var(--font-size-xs); color: var(--color-slate-500);">${escapeHTML(c.year_name)}</div>
          </td>
          <td>${c.instructor_name ? escapeHTML(c.instructor_name) : '<span class="text-muted">Not Assigned</span>'}</td>
          <td><span class="badge badge-neutral">${c.assessments_completed} / ${c.assessments_total} graded</span></td>
          <td style="text-align: right;">
            <button type="button" class="btn btn-secondary btn-xs btn-stu-course-detail" data-ss-id="${c.semester_subject_id}">Details</button>
          </td>
        </tr>
      `).join('');

      tbody.querySelectorAll('.btn-stu-course-detail').forEach(btn => {
        btn.addEventListener('click', () => {
          const ssId = Number(btn.getAttribute('data-ss-id'));
          const course = (coursesData.courses || []).find(item => item.semester_subject_id === ssId);
          if (course) openCourseDetailModal(course);
        });
      });
    }
  }

  function openCourseDetailModal(course) {
    activeModalCourse = course;
    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    set('det-crs-code', course.subject_code);
    set('det-crs-name', course.subject_name);
    set('det-crs-credits', `${course.credits} Credits • ${course.department}`);
    set('det-crs-term', `${course.term_name} (${course.year_name})`);
    set('det-crs-teacher', course.instructor_name
      ? `${course.instructor_name}${course.teacher_designation ? ` (${course.teacher_designation})` : ''}`
      : 'Instructor not yet assigned');
    set('det-crs-ass-count', `${course.assessments_completed} / ${course.assessments_total} Assessments Graded`);
    set('det-crs-sess-count', `${course.sessions_total} Sessions Conducted`);

    const statusWrap = document.getElementById('det-crs-enr-status');
    if (statusWrap) {
      statusWrap.innerHTML = `<span class="badge badge-student">${escapeHTML(course.enrollment_status)}</span> <span style="font-size: var(--font-size-xs); color: var(--color-slate-500);">since ${formatDisplayDate(course.enrollment_date)}</span>`;
    }

    const modal = document.getElementById('modal-stu-course-details');
    if (modal) {
      modal.classList.add('is-open');
      document.body.style.overflow = 'hidden';
    }
  }

  // --- View 3: My Marks & Results ---

  function renderMarksView() {
    const sum = marksData.summary || {
      assessments_total: 0,
      assessments_evaluated: 0,
      assessments_pending: 0,
      total_marks_obtained: 0,
      total_max_marks_evaluated: 0,
      overall_percentage: null
    };

    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    set('stu-mrk-kpi-avg', sum.overall_percentage !== null ? `${sum.overall_percentage.toFixed(2)}%` : 'Not Evaluated');
    set('stu-mrk-kpi-totals', `${sum.total_marks_obtained.toFixed(2)} / ${sum.total_max_marks_evaluated.toFixed(2)} evaluated marks`);
    set('stu-mrk-kpi-graded', String(sum.assessments_evaluated));
    set('stu-mrk-kpi-pending', String(sum.assessments_pending));
    set('stu-mrk-kpi-total', String(sum.assessments_total));

    const semFilter = document.getElementById('stu-mrk-semester')?.value || 'all';
    const courseFilter = document.getElementById('stu-mrk-course')?.value || 'all';
    const statusFilter = document.getElementById('stu-mrk-status')?.value || 'all';
    const search = (document.getElementById('stu-mrk-search')?.value || '').trim().toLowerCase();

    // Subject summary table
    const subjFiltered = (marksData.subject_summaries || []).filter(s => {
      if (semFilter !== 'all' && String(s.semester_id) !== String(semFilter)) return false;
      if (courseFilter !== 'all' && String(s.semester_subject_id) !== String(courseFilter)) return false;
      return true;
    });

    const subjEmpty = document.getElementById('stu-mrk-subj-empty');
    const subjWrap = document.getElementById('stu-mrk-subj-wrap');
    const subjTbody = document.getElementById('stu-mrk-subj-tbody');

    if (subjFiltered.length === 0) {
      if (subjEmpty) subjEmpty.style.display = 'block';
      if (subjWrap) subjWrap.style.display = 'none';
    } else {
      if (subjEmpty) subjEmpty.style.display = 'none';
      if (subjWrap) subjWrap.style.display = 'block';
      if (subjTbody) {
        subjTbody.innerHTML = subjFiltered.map(s => `
          <tr>
            <td>
              <span class="font-mono" style="font-weight: 700;">${escapeHTML(s.subject_code)}</span>
              <span style="margin-left: 6px; color: var(--color-slate-700);">${escapeHTML(s.subject_name)}</span>
            </td>
            <td>${escapeHTML(s.term_name)} <span style="font-size: var(--font-size-xs); color: var(--color-slate-500);">(${escapeHTML(s.year_name)})</span></td>
            <td>${s.assessments_evaluated} / ${s.assessments_total}</td>
            <td class="font-mono">${s.assessments_evaluated > 0 ? `${s.total_marks_obtained.toFixed(2)} / ${s.total_max_marks_evaluated.toFixed(2)}` : '—'}</td>
            <td>${s.percentage !== null ? `<strong>${s.percentage.toFixed(2)}%</strong>` : '<span class="text-muted">—</span>'}</td>
            <td>${s.assessments_evaluated > 0 ? '<span class="badge badge-success">Evaluated</span>' : '<span class="badge badge-neutral">Pending Evaluation</span>'}</td>
          </tr>
        `).join('');
      }
    }

    // Assessment-wise table
    const assFiltered = (marksData.assessments || []).filter(a => {
      if (semFilter !== 'all' && String(a.semester_id) !== String(semFilter)) return false;
      if (courseFilter !== 'all' && String(a.semester_subject_id) !== String(courseFilter)) return false;
      if (statusFilter === 'graded' && a.evaluation_status !== 'Graded') return false;
      if (statusFilter === 'pending' && a.evaluation_status !== 'Pending') return false;
      if (search) {
        const hay = `${a.subject_code} ${a.subject_name} ${a.assessment_name} ${a.assessment_type}`.toLowerCase();
        if (!hay.includes(search)) return false;
      }
      return true;
    });

    set('stu-mrk-table-badge', `${assFiltered.length} Record${assFiltered.length === 1 ? '' : 's'}`);
    const emptyEl = document.getElementById('stu-mrk-empty');
    const wrapEl = document.getElementById('stu-mrk-table-wrap');
    const tbody = document.getElementById('stu-mrk-tbody');

    if (assFiltered.length === 0) {
      if (emptyEl) emptyEl.style.display = 'block';
      if (wrapEl) wrapEl.style.display = 'none';
      return;
    }

    if (emptyEl) emptyEl.style.display = 'none';
    if (wrapEl) wrapEl.style.display = 'block';

    if (tbody) {
      tbody.innerHTML = assFiltered.map(a => {
        const isGraded = a.evaluation_status === 'Graded';
        const scoreCell = isGraded
          ? `<span class="font-mono" style="font-weight: 700; color: var(--color-slate-900);">${formatScore(a.marks_obtained)}</span>`
          : '<span class="text-muted">Not Graded</span>';
        const pctCell = isGraded && a.percentage !== null
          ? `<span class="badge badge-student">${a.percentage.toFixed(2)}%</span>`
          : '<span class="text-muted">—</span>';
        const gradeParts = [];
        if (a.grade) gradeParts.push(`<span class="badge badge-neutral">${escapeHTML(a.grade)}</span>`);
        if (a.remarks) gradeParts.push(`<span style="font-size: var(--font-size-xs); color: var(--color-slate-600);">${escapeHTML(a.remarks)}</span>`);
        const gradeRemarksHtml = gradeParts.length > 0 ? gradeParts.join(' ') : '<span class="text-muted">—</span>';
        const statusBadge = isGraded
          ? '<span class="badge badge-success">Graded</span>'
          : '<span class="badge badge-warning">Pending</span>';

        return `
          <tr>
            <td>
              <div class="font-mono" style="font-weight: 700; font-size: var(--font-size-xs);">${escapeHTML(a.subject_code)}</div>
              <div style="font-size: var(--font-size-xs); color: var(--color-slate-500);">${escapeHTML(a.subject_name)}</div>
            </td>
            <td>
              <div style="font-weight: 600;">${escapeHTML(a.assessment_name)}</div>
              <div style="font-size: var(--font-size-xs); color: var(--color-slate-500);">${escapeHTML(a.assessment_type)} &bull; Weight ${Number(a.weightage_percentage).toFixed(0)}%</div>
            </td>
            <td>${formatDisplayDate(a.assessment_date)}</td>
            <td>${scoreCell}</td>
            <td class="font-mono">${formatScore(a.max_marks)}</td>
            <td>${pctCell}</td>
            <td>${gradeRemarksHtml}</td>
            <td>${statusBadge}</td>
          </tr>
        `;
      }).join('');
    }
  }

  // --- View 4: My Attendance ---

  function renderAttendanceView() {
    const sum = attendanceData.summary || {
      present_count: 0,
      late_count: 0,
      absent_count: 0,
      excused_count: 0,
      attended_count: 0,
      evaluated_count: 0,
      attendance_percentage: null,
      eligibility_status: 'Not Evaluated'
    };

    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    set(
      'stu-att-kpi-pct',
      sum.evaluated_count > 0 && sum.attendance_percentage !== null
        ? `${sum.attendance_percentage.toFixed(2)}%`
        : 'Not Evaluated'
    );
    set('stu-att-kpi-eligibility', sum.eligibility_status);
    set('stu-att-kpi-attended', `${sum.attended_count} / ${sum.evaluated_count}`);
    set('stu-att-kpi-breakdown', `${sum.present_count} Present • ${sum.late_count} Late`);
    set('stu-att-kpi-absent', String(sum.absent_count));
    set('stu-att-kpi-excused', String(sum.excused_count));

    const semFilter = document.getElementById('stu-att-semester')?.value || 'all';
    const courseFilter = document.getElementById('stu-att-course')?.value || 'all';
    const statusFilter = document.getElementById('stu-att-status')?.value || 'all';

    // Subject summary table
    const subjFiltered = (attendanceData.subjects || []).filter(s => {
      if (semFilter !== 'all' && String(s.semester_id) !== String(semFilter)) return false;
      if (courseFilter !== 'all' && String(s.semester_subject_id) !== String(courseFilter)) return false;
      return true;
    });

    const subjEmpty = document.getElementById('stu-att-subj-empty');
    const subjWrap = document.getElementById('stu-att-subj-wrap');
    const subjTbody = document.getElementById('stu-att-subj-tbody');

    if (subjFiltered.length === 0) {
      if (subjEmpty) subjEmpty.style.display = 'block';
      if (subjWrap) subjWrap.style.display = 'none';
    } else {
      if (subjEmpty) subjEmpty.style.display = 'none';
      if (subjWrap) subjWrap.style.display = 'block';
      if (subjTbody) {
        subjTbody.innerHTML = subjFiltered.map(s => `
          <tr>
            <td>
              <div class="font-mono" style="font-weight: 700; font-size: var(--font-size-xs);">${escapeHTML(s.subject_code)}</div>
              <div style="font-size: var(--font-size-xs); color: var(--color-slate-600);">${escapeHTML(s.subject_name)}</div>
            </td>
            <td>${escapeHTML(s.term_name)}</td>
            <td>${s.present_count}</td>
            <td>${s.late_count}</td>
            <td>${s.absent_count}</td>
            <td>${s.excused_count}</td>
            <td>${s.evaluated_count}</td>
            <td>${s.evaluated_count > 0 && s.attendance_percentage !== null ? `<strong>${s.attendance_percentage.toFixed(2)}%</strong>` : '<span class="text-muted">Not Evaluated</span>'}</td>
            <td>${renderEligibilityBadge(s.eligibility_status)}</td>
          </tr>
        `).join('');
      }
    }

    // Sessions table
    const sessFiltered = (attendanceData.sessions || []).filter(r => {
      if (semFilter !== 'all' && String(r.semester_id) !== String(semFilter)) return false;
      if (courseFilter !== 'all' && String(r.semester_subject_id) !== String(courseFilter)) return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      return true;
    });

    set('stu-att-sess-badge', `${sessFiltered.length} Session${sessFiltered.length === 1 ? '' : 's'}`);
    const emptyEl = document.getElementById('stu-att-empty');
    const wrapEl = document.getElementById('stu-att-sess-wrap');
    const tbody = document.getElementById('stu-att-sess-tbody');

    if (sessFiltered.length === 0) {
      if (emptyEl) emptyEl.style.display = 'block';
      if (wrapEl) wrapEl.style.display = 'none';
      return;
    }

    if (emptyEl) emptyEl.style.display = 'none';
    if (wrapEl) wrapEl.style.display = 'block';

    if (tbody) {
      tbody.innerHTML = sessFiltered.map(s => `
        <tr>
          <td>
            <div style="font-weight: 600;">${formatDisplayDate(s.session_date)}</div>
            <div class="font-mono" style="font-size: var(--font-size-xs); color: var(--color-slate-500);">${formatDisplayTime(s.session_time) || '—'}</div>
          </td>
          <td>
            <div class="font-mono" style="font-weight: 700; font-size: var(--font-size-xs);">${escapeHTML(s.subject_code)}</div>
            <div style="font-size: var(--font-size-xs); color: var(--color-slate-500);">${escapeHTML(s.subject_name)}</div>
          </td>
          <td><span class="badge badge-neutral">${escapeHTML(s.session_type)}</span></td>
          <td>${s.topic_covered ? escapeHTML(s.topic_covered) : '<span class="text-muted">—</span>'}</td>
          <td>${renderAttendanceStatusBadge(s.status)}</td>
          <td>${s.remarks ? escapeHTML(s.remarks) : '<span class="text-muted">—</span>'}</td>
        </tr>
      `).join('');
    }
  }

  // --- View 5: Performance Analytics ---

  async function loadAnalytics() {
    const semVal = document.getElementById('stu-ana-semester')?.value || 'all';
    const loadingEl = document.getElementById('stu-ana-loading');
    if (loadingEl) loadingEl.style.display = 'block';

    const query = semVal !== 'all' ? `?semester_id=${encodeURIComponent(semVal)}` : '';
    const res = await window.API.get(`/api/student/analytics${query}`);
    if (loadingEl) loadingEl.style.display = 'none';

    if (res.ok && res.data?.data) {
      analyticsData = res.data.data;
    }
    renderAnalyticsView();
  }

  function renderAnalyticsView() {
    const emptyEl = document.getElementById('stu-ana-empty');
    const contentEl = document.getElementById('stu-ana-content');

    if (!analyticsData || !analyticsData.overall || analyticsData.overall.enrolled_subjects === 0) {
      if (emptyEl) emptyEl.style.display = 'block';
      if (contentEl) contentEl.style.display = 'none';
      return;
    }

    if (emptyEl) emptyEl.style.display = 'none';
    if (contentEl) contentEl.style.display = 'block';

    const ov = analyticsData.overall;
    const att = ov.attendance_summary;

    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    set('stu-ana-kpi-marks', ov.overall_marks_percentage !== null ? `${ov.overall_marks_percentage.toFixed(2)}%` : 'Not Evaluated');
    set('stu-ana-kpi-marks-sub', `${ov.overall_marks_obtained.toFixed(2)} / ${ov.overall_max_marks.toFixed(2)} marks`);
    set('stu-ana-kpi-att', att && att.evaluated_count > 0 && att.attendance_percentage !== null ? `${att.attendance_percentage.toFixed(2)}%` : 'Not Evaluated');
    set('stu-ana-kpi-att-sub', att ? att.eligibility_status : 'Not Evaluated');
    set('stu-ana-kpi-credits', String(ov.total_credits));
    set('stu-ana-kpi-subjects', `${ov.enrolled_subjects} enrolled subject(s)`);
    set('stu-ana-kpi-eval', `${ov.assessments_evaluated} / ${ov.assessments_total}`);

    // Subject Marks Bars
    const marksBarsEl = document.getElementById('stu-ana-marks-bars');
    const marksComp = analyticsData.subject_marks_comparison || [];
    if (marksBarsEl) {
      if (marksComp.length === 0) {
        marksBarsEl.innerHTML = '<p class="text-muted text-sm">No subject marks records yet.</p>';
      } else {
        marksBarsEl.innerHTML = marksComp.map(s => {
          const hasPct = s.percentage !== null && s.assessments_evaluated > 0;
          const width = hasPct ? Math.min(100, Math.max(0, s.percentage)) : 0;
          const color = hasPct ? '#0284c7' : '#cbd5e1';
          const rightText = hasPct
            ? `${s.percentage.toFixed(2)}% (${s.total_marks_obtained.toFixed(1)}/${s.total_max_marks_evaluated.toFixed(1)})`
            : 'Pending Evaluation';
          return `
            <div style="margin-bottom: var(--space-3);">
              <div style="display: flex; justify-content: space-between; font-size: var(--font-size-xs); margin-bottom: 4px; gap: 8px;">
                <span style="font-weight: 600; color: var(--color-slate-800);">${escapeHTML(s.subject_code)} — ${escapeHTML(s.subject_name)}</span>
                <span class="font-mono" style="color: var(--color-slate-600); flex-shrink: 0;">${rightText}</span>
              </div>
              <div style="height: 10px; background: var(--color-slate-100); border-radius: var(--radius-full); overflow: hidden;">
                <div style="height: 100%; width: ${width}%; background: ${color}; border-radius: var(--radius-full); transition: width 0.3s ease;"></div>
              </div>
            </div>
          `;
        }).join('');
      }
    }

    // Subject Attendance Bars
    const attBarsEl = document.getElementById('stu-ana-att-bars');
    const attComp = analyticsData.subject_attendance_comparison || [];
    if (attBarsEl) {
      if (attComp.length === 0) {
        attBarsEl.innerHTML = '<p class="text-muted text-sm">No attendance data recorded yet.</p>';
      } else {
        attBarsEl.innerHTML = attComp.map(s => {
          const hasEval = s.evaluated_count > 0 && s.attendance_percentage !== null;
          const width = hasEval ? Math.min(100, Math.max(0, s.attendance_percentage)) : 0;
          const color = !hasEval
            ? '#cbd5e1'
            : (s.attendance_percentage >= 75 ? '#16a34a' : '#dc2626');
          const rightText = hasEval
            ? `${s.attendance_percentage.toFixed(1)}% (${s.attended_count}/${s.evaluated_count})`
            : `Not Evaluated (${s.excused_count} Excused)`;
          return `
            <div style="margin-bottom: var(--space-3);">
              <div style="display: flex; justify-content: space-between; font-size: var(--font-size-xs); margin-bottom: 4px; gap: 8px;">
                <span style="font-weight: 600; color: var(--color-slate-800);">${escapeHTML(s.subject_code)} — ${escapeHTML(s.subject_name)}</span>
                <span class="font-mono" style="color: var(--color-slate-600); flex-shrink: 0;">${rightText}</span>
              </div>
              <div style="height: 10px; background: var(--color-slate-100); border-radius: var(--radius-full); overflow: hidden;">
                <div style="height: 100%; width: ${width}%; background: ${color}; border-radius: var(--radius-full); transition: width 0.3s ease;"></div>
              </div>
            </div>
          `;
        }).join('');
      }
    }

    // Assessment Trends
    const trends = analyticsData.assessment_trends || [];
    const trendsBadge = document.getElementById('stu-ana-trends-badge');
    const trendsEmpty = document.getElementById('stu-ana-trends-empty');
    const trendsBarsEl = document.getElementById('stu-ana-trends-bars');
    if (trendsBadge) trendsBadge.textContent = `${trends.length} Graded`;

    if (trends.length === 0) {
      if (trendsEmpty) trendsEmpty.style.display = 'block';
      if (trendsBarsEl) trendsBarsEl.innerHTML = '';
    } else {
      if (trendsEmpty) trendsEmpty.style.display = 'none';
      if (trendsBarsEl) {
        trendsBarsEl.innerHTML = trends.map((t, idx) => {
          const pct = Math.min(100, Math.max(0, t.percentage));
          return `
            <div style="display: grid; grid-template-columns: minmax(140px, 240px) 1fr 120px; align-items: center; gap: var(--space-3); padding: 6px 0; border-bottom: 1px solid var(--color-slate-100);">
              <div style="min-width: 0;">
                <div style="font-size: var(--font-size-xs); font-weight: 600; color: var(--color-slate-800); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">#${idx + 1} ${escapeHTML(t.subject_code)}: ${escapeHTML(t.assessment_name)}</div>
                <div style="font-size: 11px; color: var(--color-slate-500);">${formatDisplayDate(t.assessment_date)}</div>
              </div>
              <div style="height: 10px; background: var(--color-slate-100); border-radius: var(--radius-full); overflow: hidden;">
                <div style="height: 100%; width: ${pct}%; background: linear-gradient(90deg, #0284c7, #2563eb); border-radius: var(--radius-full);"></div>
              </div>
              <div class="font-mono" style="text-align: right; font-size: var(--font-size-xs); font-weight: 600; color: var(--color-slate-800);">
                ${t.marks_obtained.toFixed(1)}/${t.max_marks.toFixed(1)} (${t.percentage.toFixed(1)}%)
              </div>
            </div>
          `;
        }).join('');
      }
    }

    // Semester Comparison table
    const semTbody = document.getElementById('stu-ana-sem-tbody');
    const semComp = analyticsData.semester_comparison || [];
    if (semTbody) {
      semTbody.innerHTML = semComp.map(s => `
        <tr>
          <td>
            <div style="font-weight: 600;">${escapeHTML(s.term_name)}</div>
            <div style="font-size: var(--font-size-xs); color: var(--color-slate-500);">${escapeHTML(s.year_name)}</div>
          </td>
          <td>${s.subjects_count}</td>
          <td>${s.assessments_evaluated}</td>
          <td>${s.marks_percentage !== null ? `<strong>${s.marks_percentage.toFixed(2)}%</strong>` : '<span class="text-muted">Not Evaluated</span>'}</td>
          <td>${s.attended_count} / ${s.evaluated_sessions}</td>
          <td>${s.attendance_percentage !== null ? `<strong>${s.attendance_percentage.toFixed(2)}%</strong>` : '<span class="text-muted">Not Evaluated</span>'}</td>
        </tr>
      `).join('');
    }
  }

  // --- View 6: Profile & Password Change ---

  function renderProfileView() {
    if (!profileData || !profileData.profile) return;
    const p = profileData.profile;
    const acc = p.account || {};
    const set = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    set('prof-stu-name', `${p.first_name || ''} ${p.last_name || ''}`.trim() || '—');
    set('prof-stu-roll', p.roll_number || '—');
    set('prof-stu-email', acc.email || p.email || '—');
    set('prof-stu-role', acc.role || 'Student');
    set('prof-stu-phone', p.phone || 'Not provided');
    set('prof-stu-gender', p.gender || 'Not specified');
    set('prof-stu-admission', formatDisplayDate(p.admission_date));
    set('prof-stu-last-login', formatDateTime(acc.last_login));

    const acadEl = document.getElementById('prof-stu-academic-status');
    if (acadEl) {
      const cls = p.academic_status === 'Active' ? 'badge-success' : 'badge-neutral';
      acadEl.innerHTML = `<span class="badge ${cls}">${escapeHTML(p.academic_status || '—')}</span>`;
    }

    const accEl = document.getElementById('prof-stu-account-status');
    if (accEl) {
      const cls = acc.account_status === 'Active' ? 'badge-success' : 'badge-danger';
      accEl.innerHTML = `<span class="badge ${cls}">${escapeHTML(acc.account_status || 'Active')}</span>`;
    }
  }

  function clearPwdFormErrors() {
    ['stu-pwd-current', 'stu-pwd-new', 'stu-pwd-confirm'].forEach(id => {
      document.getElementById(id)?.classList.remove('is-invalid');
    });
    ['err-stu-pwd-current', 'err-stu-pwd-new', 'err-stu-pwd-confirm'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = '';
    });
    const alertEl = document.getElementById('stu-pwd-form-alert');
    if (alertEl) {
      alertEl.style.display = 'none';
      alertEl.textContent = '';
    }
  }

  function showPwdAlert(msg, isSuccess = false) {
    const alertEl = document.getElementById('stu-pwd-form-alert');
    if (!alertEl) return;
    alertEl.style.display = 'block';
    alertEl.style.background = isSuccess ? '#f0fdf4' : '#fef2f2';
    alertEl.style.border = `1px solid ${isSuccess ? '#bbf7d0' : '#fecaca'}`;
    alertEl.style.color = isSuccess ? '#166534' : '#991b1b';
    alertEl.textContent = msg;
  }

  async function handleChangePassword(e) {
    if (e) e.preventDefault();
    if (isChangingPassword) return;
    clearPwdFormErrors();

    const curInput = document.getElementById('stu-pwd-current');
    const newInput = document.getElementById('stu-pwd-new');
    const confInput = document.getElementById('stu-pwd-confirm');
    const submitBtn = document.getElementById('btn-stu-change-pwd-submit');

    const curPwd = curInput?.value || '';
    const newPwd = newInput?.value || '';
    const confPwd = confInput?.value || '';

    let hasErr = false;
    if (!curPwd) {
      curInput?.classList.add('is-invalid');
      const el = document.getElementById('err-stu-pwd-current');
      if (el) el.textContent = 'Current password is required.';
      hasErr = true;
    }
    if (!newPwd || newPwd.length < 12) {
      newInput?.classList.add('is-invalid');
      const el = document.getElementById('err-stu-pwd-new');
      if (el) el.textContent = 'New password must be at least 12 characters long.';
      hasErr = true;
    } else if (curPwd && newPwd === curPwd) {
      newInput?.classList.add('is-invalid');
      const el = document.getElementById('err-stu-pwd-new');
      if (el) el.textContent = 'New password cannot match current password.';
      hasErr = true;
    }
    if (!confPwd || confPwd !== newPwd) {
      confInput?.classList.add('is-invalid');
      const el = document.getElementById('err-stu-pwd-confirm');
      if (el) el.textContent = 'Confirmation password must match new password.';
      hasErr = true;
    }
    if (hasErr) return;

    isChangingPassword = true;
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Updating Password...';
    }

    try {
      const res = await window.API.post('/api/auth/change-password', {
        current_password: curPwd,
        new_password: newPwd
      });

      if (!res.ok) {
        const msg = res.data?.errors?.[0] || res.data?.message || res.message || 'Failed to update password.';
        showPwdAlert(msg, false);
        window.Toast?.error('Password Update Failed', msg, 3500);
        return;
      }

      document.getElementById('form-stu-change-password')?.reset();
      showPwdAlert('Password updated cleanly! Redirecting to sign in again...', true);
      window.Toast?.success('Password Changed', 'Previous sessions revoked. Redirecting to login...', 2500);

      setTimeout(() => {
        window.Auth?.clearSession();
        window.location.href = '/login?password_changed=1';
      }, 900);
    } finally {
      isChangingPassword = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = 'Update Password & Re-Authenticate';
      }
    }
  }

  // --- Event Binding ---

  function bindEvents() {
    Object.entries(VIEW_MAP).forEach(([key, cfg]) => {
      document.getElementById(cfg.navId)?.addEventListener('click', (e) => {
        e.preventDefault();
        switchView(key);
      });
    });

    document.getElementById('btn-stu-dropdown-courses')?.addEventListener('click', () => {
      document.querySelector('.user-dropdown-menu')?.classList.remove('is-open');
      switchView('courses');
    });
    document.getElementById('btn-stu-dropdown-profile')?.addEventListener('click', () => {
      document.querySelector('.user-dropdown-menu')?.classList.remove('is-open');
      switchView('profile');
    });
    document.getElementById('btn-stu-alerts')?.addEventListener('click', () => {
      const lowList = (overviewData?.subject_summary || []).filter(
        s => s.attendance_status === 'Low Attendance / Ineligible'
      );
      if (lowList.length > 0) {
        const codes = lowList.map(s => `${s.subject_code} (${s.attendance_percentage}%)`).join(', ');
        window.Toast?.warning('Low Attendance Alert', `Below 75% in: ${codes}`, 4500);
      } else {
        window.Toast?.info('Academic Standing', 'No low-attendance alerts across evaluated subjects.', 3000);
      }
    });

    // Overview Quick Actions & Retry
    document.getElementById('btn-stu-overview-retry')?.addEventListener('click', loadAllStudentData);
    document.getElementById('btn-stu-empty-profile')?.addEventListener('click', () => switchView('profile'));
    document.getElementById('btn-stu-qa-courses')?.addEventListener('click', () => switchView('courses'));
    document.getElementById('btn-stu-qa-marks')?.addEventListener('click', () => switchView('marks'));
    document.getElementById('btn-stu-qa-attendance')?.addEventListener('click', () => switchView('attendance'));
    document.getElementById('btn-stu-qa-analytics')?.addEventListener('click', () => switchView('analytics'));
    document.getElementById('btn-stu-ov-view-all-marks')?.addEventListener('click', () => switchView('marks'));
    document.getElementById('btn-stu-ov-view-analytics')?.addEventListener('click', () => switchView('analytics'));

    // Courses filters
    document.getElementById('stu-crs-search')?.addEventListener('input', renderCoursesView);
    document.getElementById('stu-crs-semester')?.addEventListener('change', renderCoursesView);
    const resetCourses = () => {
      const sEl = document.getElementById('stu-crs-search');
      const semEl = document.getElementById('stu-crs-semester');
      if (sEl) sEl.value = '';
      if (semEl) semEl.value = 'all';
      renderCoursesView();
    };
    document.getElementById('btn-stu-crs-reset')?.addEventListener('click', resetCourses);
    document.getElementById('btn-stu-crs-clear')?.addEventListener('click', resetCourses);

    // Course Detail modal actions
    document.getElementById('btn-det-crs-marks')?.addEventListener('click', () => {
      document.getElementById('modal-stu-course-details')?.classList.remove('is-open');
      document.body.style.overflow = '';
      if (activeModalCourse) {
        const semEl = document.getElementById('stu-mrk-semester');
        if (semEl) semEl.value = String(activeModalCourse.semester_id);
        populateCourseDropdown(document.getElementById('stu-mrk-course'), coursesData.courses, semEl?.value || 'all');
        const crsEl = document.getElementById('stu-mrk-course');
        if (crsEl) crsEl.value = String(activeModalCourse.semester_subject_id);
      }
      switchView('marks');
    });
    document.getElementById('btn-det-crs-att')?.addEventListener('click', () => {
      document.getElementById('modal-stu-course-details')?.classList.remove('is-open');
      document.body.style.overflow = '';
      if (activeModalCourse) {
        const semEl = document.getElementById('stu-att-semester');
        if (semEl) semEl.value = String(activeModalCourse.semester_id);
        populateCourseDropdown(document.getElementById('stu-att-course'), coursesData.courses, semEl?.value || 'all');
        const crsEl = document.getElementById('stu-att-course');
        if (crsEl) crsEl.value = String(activeModalCourse.semester_subject_id);
      }
      switchView('attendance');
    });

    // Marks filters
    document.getElementById('stu-mrk-search')?.addEventListener('input', renderMarksView);
    document.getElementById('stu-mrk-semester')?.addEventListener('change', (e) => {
      populateCourseDropdown(document.getElementById('stu-mrk-course'), coursesData.courses, e.target.value);
      renderMarksView();
    });
    document.getElementById('stu-mrk-course')?.addEventListener('change', renderMarksView);
    document.getElementById('stu-mrk-status')?.addEventListener('change', renderMarksView);
    document.getElementById('btn-stu-mrk-reset')?.addEventListener('click', () => {
      const s = document.getElementById('stu-mrk-search');
      const sem = document.getElementById('stu-mrk-semester');
      const st = document.getElementById('stu-mrk-status');
      if (s) s.value = '';
      if (sem) sem.value = 'all';
      populateCourseDropdown(document.getElementById('stu-mrk-course'), coursesData.courses, 'all');
      const crs = document.getElementById('stu-mrk-course');
      if (crs) crs.value = 'all';
      if (st) st.value = 'all';
      renderMarksView();
    });

    // Attendance filters
    document.getElementById('stu-att-semester')?.addEventListener('change', (e) => {
      populateCourseDropdown(document.getElementById('stu-att-course'), coursesData.courses, e.target.value);
      renderAttendanceView();
    });
    document.getElementById('stu-att-course')?.addEventListener('change', renderAttendanceView);
    document.getElementById('stu-att-status')?.addEventListener('change', renderAttendanceView);
    document.getElementById('btn-stu-att-reset')?.addEventListener('click', () => {
      const sem = document.getElementById('stu-att-semester');
      const st = document.getElementById('stu-att-status');
      if (sem) sem.value = 'all';
      populateCourseDropdown(document.getElementById('stu-att-course'), coursesData.courses, 'all');
      const crs = document.getElementById('stu-att-course');
      if (crs) crs.value = 'all';
      if (st) st.value = 'all';
      renderAttendanceView();
    });

    // Analytics events
    document.getElementById('stu-ana-semester')?.addEventListener('change', loadAnalytics);
    document.getElementById('btn-stu-ana-refresh')?.addEventListener('click', loadAnalytics);

    // Password change
    document.getElementById('form-stu-change-password')?.addEventListener('submit', handleChangePassword);

    // Modal closers
    ['modal-stu-course-details'].forEach(modalId => {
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

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const crsModal = document.getElementById('modal-stu-course-details');
        if (crsModal && crsModal.classList.contains('is-open')) {
          crsModal.classList.remove('is-open');
          document.body.style.overflow = '';
        }
      }
    });

    window.addEventListener('hashchange', () => {
      const h = window.location.hash.replace('#', '');
      if (VIEW_MAP[h]) switchView(h);
    });
  }

  function init() {
    const cachedUser = window.Auth?.getUser?.();
    if (cachedUser && cachedUser.role !== 'Student') return;

    bindEvents();
    const initialHash = window.location.hash.replace('#', '');
    if (VIEW_MAP[initialHash]) {
      switchView(initialHash);
    } else {
      switchView('overview');
    }
    loadAllStudentData();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.StudentPortal = {
    switchView,
    reload: loadAllStudentData
  };
})();
