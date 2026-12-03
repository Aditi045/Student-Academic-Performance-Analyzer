/**
 * Student Semester Enrollments Management Module
 * Student Academic Performance Analyzer - Admin Console
 *
 * Manages student semester registrations (/api/enrollments):
 * - Server-paginated, searchable, filterable, sortable directory
 * - Individual enrollment with Active-student validation & term consistency
 * - Transactional Bulk Enrollment (/api/enrollments/bulk) with explicit partial-success report
 * - Derived Semester Course Offerings preview in enrollment details
 * - Trigger-protected Edit & dependency-checked Delete
 */

(function () {
  'use strict';

  let enrollmentsList = [];
  let academicYearsList = [];
  let semestersList = [];
  let studentsList = [];
  let offeringsRefList = [];

  let paginationState = { total: 0, page: 1, limit: 50, totalPages: 1 };
  let statsState = { total_enrollments: 0, active_enrolled: 0, completed_count: 0, dropped_count: 0, semesters_covered: 0 };

  let currentSearch = '';
  let currentAyFilter = 'all';
  let currentSemFilter = 'all';
  let currentStatusFilter = 'all';
  let currentSort = 'term-desc';
  let currentPage = 1;
  let currentLimit = 50;

  let bulkSelectedIds = new Set();
  let bulkStudentSearch = '';
  let bulkEnrolledStudentIds = new Set();

  let isCreating = false;
  let isBulkSubmitting = false;
  let isUpdating = false;
  let isDeleting = false;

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
    if (typeof val === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(val.trim())) {
      return val.trim();
    }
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

  function clearValidationErrors(modalEl) {
    if (!modalEl) return;
    modalEl.querySelectorAll('.form-error-msg').forEach(el => { el.textContent = ''; });
    modalEl.querySelectorAll('.form-input, .table-filter-select').forEach(el => el.classList.remove('is-invalid'));
  }

  function setFieldError(inputEl, errorEl, msg) {
    if (inputEl) inputEl.classList.add('is-invalid');
    if (errorEl) errorEl.textContent = msg;
  }

  function hasActiveFilters() {
    return (
      Boolean(currentSearch) ||
      currentAyFilter !== 'all' ||
      currentSemFilter !== 'all' ||
      currentStatusFilter !== 'all'
    );
  }

  function renderEnrollmentStatusBadge(status) {
    if (status === 'Enrolled') {
      return '<span class="badge badge-success"><span class="status-dot status-dot-green"></span>Enrolled</span>';
    }
    if (status === 'Completed') {
      return '<span class="badge badge-info"><span class="status-dot status-dot-blue"></span>Completed</span>';
    }
    if (status === 'Dropped') {
      return '<span class="badge badge-danger"><span class="status-dot status-dot-red"></span>Dropped</span>';
    }
    return `<span class="badge badge-neutral">${escapeHTML(status || 'Unknown')}</span>`;
  }

  function renderStudentStatusPill(status) {
    if (status === 'Active') return '<span class="badge badge-success" style="font-size: 0.65rem;">Active</span>';
    if (status === 'Graduated') return '<span class="badge badge-info" style="font-size: 0.65rem;">Graduated</span>';
    if (status === 'Suspended') return '<span class="badge badge-danger" style="font-size: 0.65rem;">Suspended</span>';
    return `<span class="badge badge-warning" style="font-size: 0.65rem;">${escapeHTML(status || 'Inactive')}</span>`;
  }

  // --- Reference Data ---

  async function loadAllStudentsReference() {
    const collected = [];
    let page = 1;
    let totalPages = 1;

    do {
      const res = await window.API.get(`/api/students?limit=100&page=${page}&sort=roll-asc`).catch(() => ({ ok: false }));
      if (!res.ok) break;
      const chunk = res.data?.data?.students;
      if (Array.isArray(chunk)) collected.push(...chunk);
      totalPages = res.data?.data?.pagination?.totalPages || 1;
      page++;
    } while (page <= totalPages && page <= 10);

    return collected;
  }

  async function loadReferenceData() {
    const [ayRes, semRes, offRes, allStudents] = await Promise.all([
      window.API.get('/api/academic-years').catch(() => ({ ok: false })),
      window.API.get('/api/semesters').catch(() => ({ ok: false })),
      window.API.get('/api/semester-subjects').catch(() => ({ ok: false })),
      loadAllStudentsReference()
    ]);

    if (ayRes.ok && Array.isArray(ayRes.data?.data)) academicYearsList = ayRes.data.data;
    if (semRes.ok && Array.isArray(semRes.data?.data)) semestersList = semRes.data.data;
    if (offRes.ok && Array.isArray(offRes.data?.data)) offeringsRefList = offRes.data.data;
    if (Array.isArray(allStudents)) studentsList = allStudents;

    populateFilterDropdowns();
  }

  function populateFilterDropdowns() {
    const aySelect = document.getElementById('enr-filter-ay');
    if (aySelect) {
      const saved = currentAyFilter;
      aySelect.innerHTML = '<option value="all">All Academic Years</option>';
      academicYearsList.forEach(ay => {
        const opt = document.createElement('option');
        opt.value = String(ay.year_id);
        opt.textContent = ay.is_active ? `${ay.year_name} (Active)` : ay.year_name;
        aySelect.appendChild(opt);
      });
      aySelect.value = academicYearsList.some(a => String(a.year_id) === saved) ? saved : 'all';
    }

    syncSemesterFilterDropdown();
  }

  function syncSemesterFilterDropdown() {
    const semSelect = document.getElementById('enr-filter-sem');
    if (!semSelect) return;

    const saved = currentSemFilter;
    semSelect.innerHTML = '<option value="all">All Semesters</option>';

    const filteredSems = currentAyFilter === 'all'
      ? semestersList
      : semestersList.filter(s => String(s.academic_year_id) === String(currentAyFilter));

    filteredSems.forEach(s => {
      const opt = document.createElement('option');
      opt.value = String(s.semester_id);
      opt.textContent = `${s.term_name} (${s.year_name || ''})`;
      semSelect.appendChild(opt);
    });

    const stillExists = filteredSems.some(s => String(s.semester_id) === saved);
    currentSemFilter = stillExists ? saved : 'all';
    semSelect.value = currentSemFilter;
  }

  function populateModalAcademicYears(selectEl, preferredAyId) {
    if (!selectEl) return;
    selectEl.innerHTML = '<option value="">Select Academic Year...</option>';
    academicYearsList.forEach(ay => {
      const opt = document.createElement('option');
      opt.value = String(ay.year_id);
      opt.textContent = ay.is_active ? `${ay.year_name} (Active)` : ay.year_name;
      selectEl.appendChild(opt);
    });
    if (preferredAyId && academicYearsList.some(a => String(a.year_id) === String(preferredAyId))) {
      selectEl.value = String(preferredAyId);
    } else {
      const activeAy = academicYearsList.find(a => a.is_active);
      if (activeAy) selectEl.value = String(activeAy.year_id);
    }
  }

  function syncModalSemesters(ayId, semSelectEl, preferredSemId) {
    if (!semSelectEl) return;
    semSelectEl.innerHTML = '';

    if (!ayId) {
      semSelectEl.innerHTML = '<option value="">Select Academic Year first...</option>';
      return;
    }

    const matching = semestersList.filter(s => String(s.academic_year_id) === String(ayId));
    if (matching.length === 0) {
      semSelectEl.innerHTML = '<option value="">No semesters found for this year</option>';
      return;
    }

    semSelectEl.innerHTML = '<option value="">Select Semester...</option>';
    matching.forEach(s => {
      const opt = document.createElement('option');
      opt.value = String(s.semester_id);
      opt.textContent = `Sem ${s.semester_number} — ${s.term_name}`;
      semSelectEl.appendChild(opt);
    });

    if (preferredSemId && matching.some(s => String(s.semester_id) === String(preferredSemId))) {
      semSelectEl.value = String(preferredSemId);
    } else if (matching.length === 1) {
      semSelectEl.value = String(matching[0].semester_id);
    }
  }

  // --- Data Loading ---

  async function loadEnrollments() {
    const emptyState = document.getElementById('enr-empty-state');
    const noResultsState = document.getElementById('enr-no-results-state');
    const errorState = document.getElementById('enr-error-state');
    const tableCard = document.getElementById('enr-table-card');
    const tableWrapper = document.getElementById('enr-table-wrapper');
    const paginationBar = document.getElementById('enr-pagination-bar');
    const tableLoading = document.getElementById('enr-table-loading');

    if (errorState) errorState.style.display = 'none';
    if (tableLoading) tableLoading.style.display = 'flex';

    try {
      await loadReferenceData();

      const params = new URLSearchParams();
      params.set('paginate', '1');
      params.set('page', String(currentPage));
      params.set('limit', String(currentLimit));
      params.set('sort', currentSort);
      if (currentSearch) params.set('search', currentSearch);
      if (currentAyFilter !== 'all') params.set('academic_year_id', currentAyFilter);
      if (currentSemFilter !== 'all') params.set('semester_id', currentSemFilter);
      if (currentStatusFilter !== 'all') params.set('status', currentStatusFilter);

      const res = await window.API.get(`/api/enrollments?${params.toString()}`);

      if (!res.ok) {
        throw new Error(res.data?.message || 'Failed to load student enrollments.');
      }

      const payload = res.data?.data || {};
      enrollmentsList = Array.isArray(payload.enrollments) ? payload.enrollments : [];
      paginationState = payload.pagination || { total: enrollmentsList.length, page: 1, limit: currentLimit, totalPages: 1 };
      statsState = payload.stats || { total_enrollments: 0, active_enrolled: 0, completed_count: 0, dropped_count: 0, semesters_covered: 0 };

      updateKPICards();

      const totalInDb = parseInt(statsState.total_enrollments, 10) || 0;

      if (totalInDb === 0 && !hasActiveFilters()) {
        if (tableCard) tableCard.style.display = 'none';
        if (emptyState) emptyState.style.display = 'block';
        if (noResultsState) noResultsState.style.display = 'none';
      } else {
        if (emptyState) emptyState.style.display = 'none';
        if (tableCard) tableCard.style.display = 'block';

        if (enrollmentsList.length === 0) {
          if (tableWrapper) tableWrapper.style.display = 'none';
          if (paginationBar) paginationBar.style.display = 'none';
          if (noResultsState) noResultsState.style.display = 'block';
          updateRecordsBadge();
        } else {
          if (noResultsState) noResultsState.style.display = 'none';
          if (tableWrapper) tableWrapper.style.display = 'block';
          if (paginationBar) paginationBar.style.display = 'flex';
          renderTable();
          renderPagination();
          updateRecordsBadge();
        }
      }
    } catch (err) {
      console.error('loadEnrollments error:', err);
      if (emptyState) emptyState.style.display = 'none';
      if (tableCard) tableCard.style.display = 'block';
      if (tableWrapper) tableWrapper.style.display = 'none';
      if (paginationBar) paginationBar.style.display = 'none';
      if (errorState) {
        errorState.style.display = 'flex';
        const msgEl = document.getElementById('enr-error-message');
        if (msgEl) msgEl.textContent = err.message || 'Unable to load student enrollments.';
      }
      window.Toast?.error('Data Load Error', err.message || 'Unable to load student enrollments.');
    } finally {
      if (tableLoading) tableLoading.style.display = 'none';
    }
  }

  function updateKPICards() {
    const totalEl = document.getElementById('kpi-enr-total');
    const activeEl = document.getElementById('kpi-enr-active');
    const compEl = document.getElementById('kpi-enr-completed');
    const semEl = document.getElementById('kpi-enr-semesters');

    if (totalEl) totalEl.textContent = statsState.total_enrollments ?? 0;
    if (activeEl) activeEl.textContent = statsState.active_enrolled ?? 0;
    if (compEl) compEl.textContent = statsState.completed_count ?? 0;
    if (semEl) semEl.textContent = statsState.semesters_covered ?? 0;
  }

  function updateRecordsBadge() {
    const badge = document.getElementById('enr-records-count-badge');
    if (!badge) return;
    const filteredTotal = paginationState.total;
    const dbTotal = statsState.total_enrollments;
    badge.textContent = filteredTotal === dbTotal
      ? `${dbTotal} Enrollment${dbTotal === 1 ? '' : 's'}`
      : `Showing ${filteredTotal} of ${dbTotal} Enrollments`;
  }

  function renderTable() {
    const tbody = document.getElementById('enr-table-body');
    if (!tbody) return;

    tbody.innerHTML = '';
    const fragment = document.createDocumentFragment();

    enrollmentsList.forEach(enr => {
      const tr = document.createElement('tr');
      tr.setAttribute('data-id', enr.enrollment_id);

      const fullName = `${enr.first_name || ''} ${enr.last_name || ''}`.trim();
      const initials = ((enr.first_name?.[0] || '') + (enr.last_name?.[0] || '')).toUpperCase() || 'ST';
      const offCount = parseInt(enr.offering_count, 10) || 0;
      const stuStatusNote = enr.student_status && enr.student_status !== 'Active'
        ? ` <span style="font-size: 0.68rem; color: var(--color-amber-700);">(${escapeHTML(enr.student_status)})</span>`
        : '';

      tr.innerHTML = `
        <td>
          <span style="font-family: var(--font-mono); font-size: 0.75rem; font-weight: 600; color: var(--color-slate-600);">#${escapeHTML(enr.enrollment_id)}</span>
        </td>
        <td>
          <div style="display: flex; align-items: center; gap: 10px;">
            <div class="avatar avatar-sm avatar-student" style="width: 1.85rem; height: 1.85rem; font-size: 0.7rem; flex-shrink: 0;">
              ${escapeHTML(initials)}
            </div>
            <div style="min-width: 0;">
              <div style="font-weight: 600; font-size: 0.8125rem; color: var(--color-slate-900); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 210px;">
                ${escapeHTML(fullName)}${stuStatusNote}
              </div>
              <div style="font-size: 0.72rem; color: var(--color-slate-500); font-family: var(--font-mono);">
                ${escapeHTML(enr.roll_number)} &bull; ID #${escapeHTML(enr.student_id)}
              </div>
            </div>
          </div>
        </td>
        <td>
          <div style="font-weight: 600; font-size: 0.8125rem; color: var(--color-slate-900); white-space: nowrap;">${escapeHTML(enr.term_name)}</div>
          <div style="font-size: 0.72rem; color: var(--color-slate-500); white-space: nowrap;">${escapeHTML(enr.year_name)} &bull; Sem ${escapeHTML(enr.semester_number)}</div>
        </td>
        <td>
          <span style="font-size: 0.8125rem; color: var(--color-slate-700); white-space: nowrap;">${escapeHTML(formatDisplayDate(enr.enrollment_date))}</span>
        </td>
        <td>
          <span class="badge ${offCount > 0 ? 'badge-info' : 'badge-neutral'}" style="font-size: 0.72rem;" title="Derived from Semester Course Offerings">
            ${offCount} Subject${offCount === 1 ? '' : 's'}
          </span>
        </td>
        <td>
          ${renderEnrollmentStatusBadge(enr.enrollment_status)}
        </td>
        <td>
          <div style="display: inline-flex; align-items: center; gap: var(--space-1); justify-content: flex-end; width: 100%;">
            <button type="button" class="btn-icon btn-enr-view" data-id="${escapeHTML(enr.enrollment_id)}" title="View Enrollment & Eligible Offerings" aria-label="View enrollment ${escapeHTML(fullName)}">
              <span data-icon="eye" data-width="15" data-height="15"></span>
            </button>
            <button type="button" class="btn-icon btn-enr-edit" data-id="${escapeHTML(enr.enrollment_id)}" title="Edit Enrollment" aria-label="Edit enrollment ${escapeHTML(fullName)}">
              <span data-icon="edit" data-width="15" data-height="15"></span>
            </button>
            <button type="button" class="btn-icon text-danger btn-enr-delete" data-id="${escapeHTML(enr.enrollment_id)}" title="Remove Enrollment" aria-label="Delete enrollment ${escapeHTML(fullName)}">
              <span data-icon="trash-2" data-width="15" data-height="15"></span>
            </button>
          </div>
        </td>
      `;

      fragment.appendChild(tr);
    });

    tbody.appendChild(fragment);
    window.Icons?.renderAll?.(tbody);

    tbody.querySelectorAll('.btn-enr-view').forEach(btn => {
      btn.addEventListener('click', () => openDetailsModal(btn.getAttribute('data-id')));
    });
    tbody.querySelectorAll('.btn-enr-edit').forEach(btn => {
      btn.addEventListener('click', () => openEditModal(btn.getAttribute('data-id')));
    });
    tbody.querySelectorAll('.btn-enr-delete').forEach(btn => {
      btn.addEventListener('click', () => openDeleteModal(btn.getAttribute('data-id')));
    });
  }

  function renderPagination() {
    const summaryEl = document.getElementById('enr-pagination-summary');
    const pagesContainer = document.getElementById('enr-page-numbers');
    const prevBtn = document.getElementById('enr-prev-page');
    const nextBtn = document.getElementById('enr-next-page');

    const { total, page, limit, totalPages } = paginationState;
    const startItem = total === 0 ? 0 : (page - 1) * limit + 1;
    const endItem = Math.min(page * limit, total);

    if (summaryEl) {
      summaryEl.textContent = `Showing ${startItem}–${endItem} of ${total} enrollment${total === 1 ? '' : 's'}`;
    }

    if (prevBtn) {
      prevBtn.disabled = page <= 1;
      prevBtn.onclick = () => {
        if (currentPage > 1) {
          currentPage--;
          loadEnrollments();
        }
      };
    }

    if (nextBtn) {
      nextBtn.disabled = page >= totalPages;
      nextBtn.onclick = () => {
        if (currentPage < totalPages) {
          currentPage++;
          loadEnrollments();
        }
      };
    }

    if (pagesContainer) {
      pagesContainer.innerHTML = '';
      const maxButtons = 5;
      let startPage = Math.max(1, page - Math.floor(maxButtons / 2));
      let endPage = Math.min(totalPages, startPage + maxButtons - 1);
      if (endPage - startPage + 1 < maxButtons) {
        startPage = Math.max(1, endPage - maxButtons + 1);
      }

      for (let p = startPage; p <= endPage; p++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `btn btn-sm ${p === page ? 'btn-primary' : 'btn-secondary'}`;
        btn.style.minWidth = '28px';
        btn.style.height = '28px';
        btn.style.padding = '0 6px';
        btn.textContent = String(p);
        btn.addEventListener('click', () => {
          if (p !== currentPage) {
            currentPage = p;
            loadEnrollments();
          }
        });
        pagesContainer.appendChild(btn);
      }
    }
  }

  // --- Create Individual Enrollment Modal ---

  function updateCreateOfferingsHint(semId) {
    const hintEl = document.getElementById('enr-create-offerings-hint');
    if (!hintEl) return;

    if (!semId) {
      hintEl.textContent = 'Students gain eligibility for all Course Offerings assigned to this semester.';
      return;
    }

    const semOffers = offeringsRefList.filter(o => String(o.semester_id) === String(semId));
    if (semOffers.length === 0) {
      hintEl.innerHTML = 'No course offerings exist in this semester yet. You can still enroll the student and assign offerings afterward.';
    } else {
      const codes = semOffers.slice(0, 5).map(o => escapeHTML(o.subject_code)).join(', ');
      const extra = semOffers.length > 5 ? ` +${semOffers.length - 5} more` : '';
      hintEl.innerHTML = `<strong>${semOffers.length} subject offering${semOffers.length === 1 ? '' : 's'}</strong> active in this semester: ${codes}${extra}.`;
    }
  }

  async function openCreateModal() {
    const modal = document.getElementById('modal-create-enrollment');
    if (!modal) return;

    await loadReferenceData();

    const form = document.getElementById('form-create-enrollment');
    if (form) form.reset();
    clearValidationErrors(modal);

    const aySelect = document.getElementById('enr-create-ay');
    const semSelect = document.getElementById('enr-create-sem');
    const stuSelect = document.getElementById('enr-create-student');
    const dateInput = document.getElementById('enr-create-date');
    const statusSelect = document.getElementById('enr-create-status');

    const prefAy = currentAyFilter !== 'all' ? currentAyFilter : '';
    populateModalAcademicYears(aySelect, prefAy);

    const prefSem = currentSemFilter !== 'all' ? currentSemFilter : '';
    syncModalSemesters(aySelect?.value, semSelect, prefSem);
    updateCreateOfferingsHint(semSelect?.value);

    if (stuSelect) {
      stuSelect.innerHTML = '<option value="">Select Student...</option>';
      studentsList.forEach(stu => {
        const opt = document.createElement('option');
        opt.value = String(stu.student_id);
        const name = `${stu.first_name} ${stu.last_name}`.trim();
        opt.textContent = stu.status === 'Active'
          ? `${stu.roll_number} — ${name}`
          : `${stu.roll_number} — ${name} [${stu.status} - Ineligible]`;
        opt.setAttribute('data-status', stu.status);
        stuSelect.appendChild(opt);
      });
    }

    if (dateInput) dateInput.value = getTodayInputDate();
    if (statusSelect) statusSelect.value = 'Enrolled';

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    setTimeout(() => stuSelect?.focus(), 60);
  }

  function closeCreateModal() {
    const modal = document.getElementById('modal-create-enrollment');
    if (modal) modal.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  async function handleCreateEnrollment() {
    if (isCreating) return;
    const modal = document.getElementById('modal-create-enrollment');
    clearValidationErrors(modal);

    const ayEl = document.getElementById('enr-create-ay');
    const semEl = document.getElementById('enr-create-sem');
    const stuEl = document.getElementById('enr-create-student');
    const dateEl = document.getElementById('enr-create-date');
    const statusEl = document.getElementById('enr-create-status');

    const ayId = ayEl?.value;
    const semId = semEl?.value;
    const stuId = stuEl?.value;
    const dateVal = dateEl?.value || getTodayInputDate();
    const statusVal = statusEl?.value || 'Enrolled';

    let valid = true;
    if (!ayId) {
      setFieldError(ayEl, document.getElementById('enr-create-ay-error'), 'Please select an academic year.');
      valid = false;
    }
    if (!semId) {
      setFieldError(semEl, document.getElementById('enr-create-sem-error'), 'Please select a semester.');
      valid = false;
    }
    if (!stuId) {
      setFieldError(stuEl, document.getElementById('enr-create-student-error'), 'Please select a student.');
      valid = false;
    } else {
      const stu = studentsList.find(s => String(s.student_id) === String(stuId));
      if (stu && stu.status !== 'Active') {
        setFieldError(stuEl, document.getElementById('enr-create-student-error'), `Cannot enroll student: Academic status is '${stu.status}'. Only Active students can be enrolled.`);
        valid = false;
      }
    }

    if (!valid) return;

    const btn = document.getElementById('enr-create-submit-btn');
    const origHtml = btn ? btn.innerHTML : '';
    isCreating = true;
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner spinner-sm" style="border-top-color: #fff;"></span> Enrolling...';
    }

    try {
      const res = await window.API.post('/api/enrollments', {
        student_id: parseInt(stuId, 10),
        semester_id: parseInt(semId, 10),
        academic_year_id: parseInt(ayId, 10),
        enrollment_date: dateVal,
        enrollment_status: statusVal
      });

      if (!res.ok) {
        const msg = res.data?.message || 'Failed to enroll student.';
        if (res.status === 409) {
          setFieldError(semEl, document.getElementById('enr-create-sem-error'), msg);
        } else if (msg.toLowerCase().includes('active') || msg.toLowerCase().includes('student')) {
          setFieldError(stuEl, document.getElementById('enr-create-student-error'), msg);
        } else {
          window.Toast?.error('Enrollment Error', msg);
        }
        return;
      }

      closeCreateModal();
      window.Toast?.success('Student Enrolled', 'Student has been enrolled into the selected semester.');
      await loadEnrollments();
      if (typeof window.Offerings?.reload === 'function') window.Offerings.reload();
      if (typeof window.Dashboard?.loadOverview === 'function') window.Dashboard.loadOverview();
    } catch (err) {
      window.Toast?.error('Request Failed', err.message || 'Unable to enroll student.');
    } finally {
      isCreating = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  }

  // --- Bulk Enrollment Modal ---

  async function refreshBulkExistingSet(semId) {
    bulkEnrolledStudentIds = new Set();
    if (!semId) {
      renderBulkStudentList();
      return;
    }

    try {
      const res = await window.API.get(`/api/enrollments?semester_id=${encodeURIComponent(semId)}`);
      if (res.ok && Array.isArray(res.data?.data)) {
        res.data.data.forEach(e => bulkEnrolledStudentIds.add(Number(e.student_id)));
      }
    } catch (_) {
      // Non-fatal UI hint failure
    }
    renderBulkStudentList();
  }

  function updateBulkSelectedCount() {
    const countEl = document.getElementById('enr-bulk-selected-count');
    if (countEl) countEl.textContent = `${bulkSelectedIds.size} selected`;
  }

  function getFilteredBulkStudents() {
    const q = bulkStudentSearch.trim().toLowerCase();
    if (!q) return studentsList;
    return studentsList.filter(stu => {
      const fullName = `${stu.first_name || ''} ${stu.last_name || ''}`.toLowerCase();
      return (
        String(stu.student_id).includes(q) ||
        (stu.roll_number || '').toLowerCase().includes(q) ||
        fullName.includes(q) ||
        (stu.email || '').toLowerCase().includes(q)
      );
    });
  }

  function renderBulkStudentList() {
    const listEl = document.getElementById('enr-bulk-student-list');
    if (!listEl) return;

    const visible = getFilteredBulkStudents();
    updateBulkSelectedCount();

    if (visible.length === 0) {
      listEl.innerHTML = `
        <div style="padding: var(--space-5); text-align: center; color: var(--color-slate-500); font-size: var(--font-size-sm);">
          ${studentsList.length === 0 ? 'No students exist in the directory yet.' : 'No students match your filter.'}
        </div>
      `;
      return;
    }

    listEl.innerHTML = '';
    const fragment = document.createDocumentFragment();

    visible.forEach(stu => {
      const id = Number(stu.student_id);
      const isChecked = bulkSelectedIds.has(id);
      const alreadyEnrolled = bulkEnrolledStudentIds.has(id);
      const fullName = `${stu.first_name || ''} ${stu.last_name || ''}`.trim();

      const label = document.createElement('label');
      label.style.cssText = 'display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: 9px 12px; border-bottom: 1px solid var(--color-slate-100); cursor: pointer; background: ' + (isChecked ? 'rgba(59, 130, 246, 0.04)' : '#fff') + ';';

      label.innerHTML = `
        <div style="display: flex; align-items: center; gap: 10px; min-width: 0;">
          <input type="checkbox" class="enr-bulk-checkbox" value="${id}" ${isChecked ? 'checked' : ''} style="width: 16px; height: 16px; accent-color: var(--color-primary); flex-shrink: 0;">
          <div style="min-width: 0;">
            <div style="font-weight: 600; font-size: 0.8125rem; color: var(--color-slate-900); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
              ${escapeHTML(fullName)}
            </div>
            <div style="font-size: 0.72rem; color: var(--color-slate-500); font-family: var(--font-mono); white-space: nowrap; overflow: hidden; text-overflow: ellipsis;">
              ${escapeHTML(stu.roll_number)} &bull; ${escapeHTML(stu.email || 'No email')}
            </div>
          </div>
        </div>
        <div style="display: flex; align-items: center; gap: 6px; flex-shrink: 0;">
          ${alreadyEnrolled ? '<span class="badge badge-neutral" style="font-size: 0.65rem;">Already Enrolled</span>' : ''}
          ${renderStudentStatusPill(stu.status)}
        </div>
      `;

      const cb = label.querySelector('.enr-bulk-checkbox');
      cb.addEventListener('change', () => {
        if (cb.checked) {
          bulkSelectedIds.add(id);
          label.style.background = 'rgba(59, 130, 246, 0.04)';
        } else {
          bulkSelectedIds.delete(id);
          label.style.background = '#fff';
        }
        updateBulkSelectedCount();
      });

      fragment.appendChild(label);
    });

    listEl.appendChild(fragment);
  }

  async function openBulkModal() {
    const modal = document.getElementById('modal-bulk-enroll');
    if (!modal) return;

    await loadReferenceData();

    const form = document.getElementById('form-bulk-enroll');
    if (form) form.reset();
    clearValidationErrors(modal);

    bulkSelectedIds = new Set();
    bulkStudentSearch = '';
    const searchInput = document.getElementById('enr-bulk-student-search');
    if (searchInput) searchInput.value = '';

    const resultBox = document.getElementById('enr-bulk-result-box');
    if (resultBox) resultBox.style.display = 'none';

    const aySelect = document.getElementById('enr-bulk-ay');
    const semSelect = document.getElementById('enr-bulk-sem');
    const dateInput = document.getElementById('enr-bulk-date');

    const prefAy = currentAyFilter !== 'all' ? currentAyFilter : '';
    populateModalAcademicYears(aySelect, prefAy);

    const prefSem = currentSemFilter !== 'all' ? currentSemFilter : '';
    syncModalSemesters(aySelect?.value, semSelect, prefSem);
    if (dateInput) dateInput.value = getTodayInputDate();

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    await refreshBulkExistingSet(semSelect?.value);
  }

  function closeBulkModal() {
    const modal = document.getElementById('modal-bulk-enroll');
    if (modal) modal.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  function renderBulkResultPanel(payload, httpOk) {
    const box = document.getElementById('enr-bulk-result-box');
    const summaryEl = document.getElementById('enr-bulk-result-summary');
    const detailsEl = document.getElementById('enr-bulk-result-details');
    if (!box || !summaryEl || !detailsEl) return;

    const batch = payload?.data || {};
    const summary = batch.summary || {};
    const succeeded = Array.isArray(batch.succeeded) ? batch.succeeded : [];
    const failed = Array.isArray(batch.failed) ? batch.failed : [];

    box.style.display = 'block';

    if (succeeded.length > 0 && failed.length === 0) {
      box.style.background = 'rgba(16, 185, 129, 0.08)';
      box.style.borderColor = 'rgba(16, 185, 129, 0.35)';
      summaryEl.style.color = '#065f46';
    } else if (succeeded.length > 0 && failed.length > 0) {
      box.style.background = 'rgba(245, 158, 11, 0.09)';
      box.style.borderColor = 'rgba(245, 158, 11, 0.35)';
      summaryEl.style.color = '#92400e';
    } else {
      box.style.background = 'rgba(239, 68, 68, 0.08)';
      box.style.borderColor = 'rgba(239, 68, 68, 0.35)';
      summaryEl.style.color = '#991b1b';
    }

    summaryEl.textContent = payload?.message || `Batch processed: ${summary.succeeded_count || succeeded.length} succeeded, ${summary.failed_count || failed.length} failed.`;

    let html = '';
    if (succeeded.length > 0) {
      html += `<div style="margin-bottom: 6px; font-weight: 600; color: #065f46;">Enrolled (${succeeded.length}):</div><ul style="margin: 0 0 8px 18px; padding: 0; color: #065f46;">`;
      succeeded.forEach(s => {
        html += `<li>${escapeHTML(s.roll_number || '')} — ${escapeHTML(s.name || 'Student #' + s.student_id)} (Enrollment #${escapeHTML(s.enrollment_id)})</li>`;
      });
      html += '</ul>';
    }
    if (failed.length > 0) {
      html += `<div style="margin-bottom: 6px; font-weight: 600; color: #991b1b;">Rejected / Skipped with Reason (${failed.length}):</div><ul style="margin: 0 0 0 18px; padding: 0; color: #991b1b;">`;
      failed.forEach(f => {
        const label = f.roll_number ? `${f.roll_number} — ${f.name || ''}` : (f.name || `Student #${f.student_id}`);
        html += `<li><strong>${escapeHTML(label)}</strong>: ${escapeHTML(f.reason)}</li>`;
      });
      html += '</ul>';
    }

    detailsEl.innerHTML = html;
  }

  async function handleBulkEnroll() {
    if (isBulkSubmitting) return;
    const modal = document.getElementById('modal-bulk-enroll');
    clearValidationErrors(modal);

    const ayEl = document.getElementById('enr-bulk-ay');
    const semEl = document.getElementById('enr-bulk-sem');
    const dateEl = document.getElementById('enr-bulk-date');
    const studentsErrEl = document.getElementById('enr-bulk-students-error');

    const ayId = ayEl?.value;
    const semId = semEl?.value;
    const dateVal = dateEl?.value || getTodayInputDate();

    let valid = true;
    if (!ayId) {
      setFieldError(ayEl, document.getElementById('enr-bulk-ay-error'), 'Please select an academic year.');
      valid = false;
    }
    if (!semId) {
      setFieldError(semEl, document.getElementById('enr-bulk-sem-error'), 'Please select a target semester.');
      valid = false;
    }
    if (bulkSelectedIds.size === 0) {
      if (studentsErrEl) studentsErrEl.textContent = 'Select at least one student to enroll.';
      valid = false;
    }
    if (!valid) return;

    const btn = document.getElementById('enr-bulk-submit-btn');
    const origHtml = btn ? btn.innerHTML : '';
    isBulkSubmitting = true;
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner spinner-sm" style="border-top-color: #fff;"></span> Enrolling Batch...';
    }

    try {
      const res = await window.API.post('/api/enrollments/bulk', {
        student_ids: Array.from(bulkSelectedIds),
        semester_id: parseInt(semId, 10),
        academic_year_id: parseInt(ayId, 10),
        enrollment_date: dateVal
      });

      const batchData = res.data?.data;
      if (batchData && (Array.isArray(batchData.succeeded) || Array.isArray(batchData.failed))) {
        renderBulkResultPanel(res.data, res.ok);
        const okCount = batchData.succeeded?.length || 0;
        const failCount = batchData.failed?.length || 0;

        if (okCount > 0) {
          await refreshBulkExistingSet(semId);
          await loadEnrollments();
          if (typeof window.Offerings?.reload === 'function') window.Offerings.reload();
          if (typeof window.Dashboard?.loadOverview === 'function') window.Dashboard.loadOverview();
        }

        if (okCount > 0 && failCount === 0) {
          window.Toast?.success('Bulk Enrollment Complete', `${okCount} student(s) enrolled.`);
        } else if (okCount > 0 && failCount > 0) {
          window.Toast?.warning('Partial Bulk Enrollment', `${okCount} enrolled, ${failCount} failed. Review batch summary.`);
        } else {
          window.Toast?.error('Bulk Enrollment Rejected', res.data?.message || 'No students were enrolled.');
        }
      } else if (!res.ok) {
        window.Toast?.error('Bulk Enrollment Error', res.data?.message || 'Bulk enrollment failed.');
      }
    } catch (err) {
      window.Toast?.error('Request Failed', err.message || 'Unable to execute bulk enrollment.');
    } finally {
      isBulkSubmitting = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  }

  // --- Edit Enrollment Modal ---

  async function openEditModal(enrollmentId) {
    const enr = enrollmentsList.find(item => String(item.enrollment_id) === String(enrollmentId));
    if (!enr) return;

    const modal = document.getElementById('modal-edit-enrollment');
    if (!modal) return;

    await loadReferenceData();
    clearValidationErrors(modal);

    const idInput = document.getElementById('enr-edit-id');
    const studentDisplay = document.getElementById('enr-edit-student-display');
    const aySelect = document.getElementById('enr-edit-ay');
    const semSelect = document.getElementById('enr-edit-sem');
    const dateInput = document.getElementById('enr-edit-date');
    const statusSelect = document.getElementById('enr-edit-status');
    const lockedNotice = document.getElementById('enr-edit-locked-notice');

    if (idInput) idInput.value = enr.enrollment_id;
    if (studentDisplay) {
      studentDisplay.value = `${enr.roll_number} — ${enr.first_name} ${enr.last_name} (ID #${enr.student_id})`;
    }

    populateModalAcademicYears(aySelect, enr.academic_year_id);
    syncModalSemesters(enr.academic_year_id, semSelect, enr.semester_id);
    if (dateInput) dateInput.value = toInputDate(enr.enrollment_date);
    if (statusSelect) statusSelect.value = enr.enrollment_status || 'Enrolled';

    const marksCount = parseInt(enr.marks_count, 10) || 0;
    const attCount = parseInt(enr.attendance_count, 10) || 0;
    const isLocked = marksCount > 0 || attCount > 0;

    if (aySelect) aySelect.disabled = isLocked;
    if (semSelect) semSelect.disabled = isLocked;
    if (lockedNotice) lockedNotice.style.display = isLocked ? 'flex' : 'none';

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
  }

  function closeEditModal() {
    const modal = document.getElementById('modal-edit-enrollment');
    if (modal) modal.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  async function handleEditEnrollment() {
    if (isUpdating) return;
    const modal = document.getElementById('modal-edit-enrollment');
    clearValidationErrors(modal);

    const enrId = document.getElementById('enr-edit-id')?.value;
    const ayEl = document.getElementById('enr-edit-ay');
    const semEl = document.getElementById('enr-edit-sem');
    const dateEl = document.getElementById('enr-edit-date');
    const statusEl = document.getElementById('enr-edit-status');

    if (!semEl?.value) {
      setFieldError(semEl, document.getElementById('enr-edit-sem-error'), 'Please select a semester.');
      return;
    }

    const btn = document.getElementById('enr-edit-submit-btn');
    const origHtml = btn ? btn.innerHTML : '';
    isUpdating = true;
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner spinner-sm" style="border-top-color: #fff;"></span> Saving...';
    }

    try {
      const payload = {
        enrollment_date: dateEl?.value || undefined,
        enrollment_status: statusEl?.value || undefined
      };
      if (semEl && !semEl.disabled) {
        payload.semester_id = parseInt(semEl.value, 10);
        if (ayEl?.value) payload.academic_year_id = parseInt(ayEl.value, 10);
      }

      const res = await window.API.put(`/api/enrollments/${encodeURIComponent(enrId)}`, payload);

      if (!res.ok) {
        const msg = res.data?.message || 'Failed to update enrollment.';
        if (res.status === 409) {
          setFieldError(semEl, document.getElementById('enr-edit-sem-error'), msg);
        } else {
          window.Toast?.error('Update Failed', msg);
        }
        return;
      }

      closeEditModal();
      window.Toast?.success('Enrollment Updated', 'Student semester enrollment changes saved.');
      await loadEnrollments();
      if (typeof window.Offerings?.reload === 'function') window.Offerings.reload();
    } catch (err) {
      window.Toast?.error('Request Failed', err.message || 'Unable to update enrollment.');
    } finally {
      isUpdating = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  }

  // --- Details Modal ---

  async function openDetailsModal(enrollmentId) {
    const modal = document.getElementById('modal-details-enrollment');
    if (!modal) return;

    const loadingEl = document.getElementById('enr-details-loading');
    const contentEl = document.getElementById('enr-details-content');

    if (loadingEl) loadingEl.style.display = 'flex';
    if (contentEl) contentEl.style.display = 'none';

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    try {
      const res = await window.API.get(`/api/enrollments/${encodeURIComponent(enrollmentId)}`);
      if (!res.ok) {
        throw new Error(res.data?.message || 'Failed to load enrollment details.');
      }

      const enr = res.data?.data;
      if (!enr) throw new Error('Enrollment record missing.');

      const fullName = `${enr.first_name || ''} ${enr.last_name || ''}`.trim();
      const offerings = Array.isArray(enr.semester_offerings) ? enr.semester_offerings : [];
      const deps = enr.dependency_counts || { marks: 0, attendance_records: 0 };

      const setText = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
      };

      setText('enr-details-student-name', fullName || '—');
      setText('enr-details-id', `#${enr.enrollment_id}`);
      setText('enr-details-roll', enr.roll_number || '—');
      setText('enr-details-term', `${enr.term_name} (${enr.year_name})`);
      setText('enr-details-date', formatDisplayDate(enr.enrollment_date));
      setText('enr-details-offerings-count', String(offerings.length));
      setText('enr-details-marks-count', String(deps.marks || 0));
      setText('enr-details-att-count', String(deps.attendance_records || 0));
      setText('enr-details-offerings-badge', `${offerings.length} Subject${offerings.length === 1 ? '' : 's'}`);

      const statusWrap = document.getElementById('enr-details-status-wrap');
      if (statusWrap) statusWrap.innerHTML = renderEnrollmentStatusBadge(enr.enrollment_status);

      const emptyOffEl = document.getElementById('enr-details-offerings-empty');
      const wrapOffEl = document.getElementById('enr-details-offerings-table-wrap');
      const tbody = document.getElementById('enr-details-offerings-tbody');

      if (offerings.length === 0) {
        if (emptyOffEl) emptyOffEl.style.display = 'flex';
        if (wrapOffEl) wrapOffEl.style.display = 'none';
      } else {
        if (emptyOffEl) emptyOffEl.style.display = 'none';
        if (wrapOffEl) wrapOffEl.style.display = 'block';
        if (tbody) {
          tbody.innerHTML = offerings.map(o => `
            <tr>
              <td style="font-family: var(--font-mono); font-weight: 600;">${escapeHTML(o.subject_code)}</td>
              <td style="font-weight: 500; color: var(--color-slate-900);">${escapeHTML(o.subject_name)}</td>
              <td>${escapeHTML(o.credits)}</td>
              <td>${escapeHTML(o.department || '—')}</td>
              <td>${escapeHTML(o.instructor_name || 'Unassigned')}</td>
            </tr>
          `).join('');
        }
      }

      if (loadingEl) loadingEl.style.display = 'none';
      if (contentEl) contentEl.style.display = 'block';
    } catch (err) {
      closeDetailsModal();
      window.Toast?.error('Details Error', err.message || 'Unable to load enrollment details.');
    }
  }

  function closeDetailsModal() {
    const modal = document.getElementById('modal-details-enrollment');
    if (modal) modal.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  // --- Delete Enrollment Modal ---

  async function openDeleteModal(enrollmentId) {
    const enr = enrollmentsList.find(item => String(item.enrollment_id) === String(enrollmentId));
    if (!enr) return;

    const modal = document.getElementById('modal-delete-enrollment');
    if (!modal) return;

    const idEl = document.getElementById('enr-delete-id');
    const studentEl = document.getElementById('enr-delete-student');
    const termEl = document.getElementById('enr-delete-term');
    const checkingEl = document.getElementById('enr-delete-checking');
    const normalWarnEl = document.getElementById('enr-delete-normal-warning');
    const blockedEl = document.getElementById('enr-delete-blocked-box');
    const errEl = document.getElementById('enr-delete-error-notice');
    const confirmBtn = document.getElementById('enr-delete-confirm-btn');

    if (idEl) idEl.value = enr.enrollment_id;
    if (studentEl) studentEl.textContent = `${enr.first_name} ${enr.last_name} (${enr.roll_number})`;
    if (termEl) termEl.textContent = `${enr.term_name} (${enr.year_name})`;

    if (checkingEl) checkingEl.style.display = 'flex';
    if (normalWarnEl) normalWarnEl.style.display = 'none';
    if (blockedEl) {
      blockedEl.style.display = 'none';
      blockedEl.innerHTML = '';
    }
    if (errEl) {
      errEl.style.display = 'none';
      errEl.textContent = '';
    }
    if (confirmBtn) confirmBtn.disabled = true;

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    try {
      const res = await window.API.get(`/api/enrollments/${encodeURIComponent(enrollmentId)}`);
      const deps = res.ok
        ? (res.data?.data?.dependency_counts || { marks: 0, attendance_records: 0 })
        : { marks: parseInt(enr.marks_count, 10) || 0, attendance_records: parseInt(enr.attendance_count, 10) || 0 };

      if (checkingEl) checkingEl.style.display = 'none';

      const marks = parseInt(deps.marks, 10) || 0;
      const att = parseInt(deps.attendance_records, 10) || 0;

      if (marks > 0 || att > 0) {
        if (blockedEl) {
          blockedEl.style.display = 'flex';
          blockedEl.innerHTML = `
            <span style="flex-shrink: 0; font-weight: 700;">Blocked:</span>
            <div>
              Cannot delete this enrollment because historical academic records depend on it:
              <strong>${marks}</strong> mark record(s) and <strong>${att}</strong> attendance record(s).
            </div>
          `;
        }
        if (confirmBtn) confirmBtn.disabled = true;
      } else {
        if (normalWarnEl) normalWarnEl.style.display = 'flex';
        if (confirmBtn) confirmBtn.disabled = false;
      }
    } catch (_) {
      if (checkingEl) checkingEl.style.display = 'none';
      if (normalWarnEl) normalWarnEl.style.display = 'flex';
      if (confirmBtn) confirmBtn.disabled = false;
    }
  }

  function closeDeleteModal() {
    const modal = document.getElementById('modal-delete-enrollment');
    if (modal) modal.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  async function handleDeleteEnrollment() {
    if (isDeleting) return;
    const enrId = document.getElementById('enr-delete-id')?.value;
    if (!enrId) return;

    const btn = document.getElementById('enr-delete-confirm-btn');
    const errEl = document.getElementById('enr-delete-error-notice');
    const origHtml = btn ? btn.innerHTML : '';

    isDeleting = true;
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner spinner-sm" style="border-top-color: #fff;"></span> Deleting...';
    }

    try {
      const res = await window.API.delete(`/api/enrollments/${encodeURIComponent(enrId)}`);
      if (!res.ok) {
        if (errEl) {
          errEl.style.display = 'block';
          errEl.textContent = res.data?.message || 'Cannot delete enrollment.';
        }
        window.Toast?.error('Deletion Blocked', res.data?.message || 'Cannot delete enrollment.');
        return;
      }

      closeDeleteModal();
      window.Toast?.success('Enrollment Removed', 'Student semester enrollment deleted.');
      await loadEnrollments();
      if (typeof window.Offerings?.reload === 'function') window.Offerings.reload();
      if (typeof window.Dashboard?.loadOverview === 'function') window.Dashboard.loadOverview();
    } catch (err) {
      if (errEl) {
        errEl.style.display = 'block';
        errEl.textContent = err.message || 'Delete request failed.';
      }
    } finally {
      isDeleting = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  }

  // --- Event Binding & Init ---

  function resetFilters() {
    currentSearch = '';
    currentAyFilter = 'all';
    currentSemFilter = 'all';
    currentStatusFilter = 'all';
    currentSort = 'term-desc';
    currentPage = 1;

    const sInput = document.getElementById('enr-search-input');
    const aySel = document.getElementById('enr-filter-ay');
    const semSel = document.getElementById('enr-filter-sem');
    const stSel = document.getElementById('enr-filter-status');
    const sortSel = document.getElementById('enr-sort-select');

    if (sInput) sInput.value = '';
    if (aySel) aySel.value = 'all';
    syncSemesterFilterDropdown();
    if (semSel) semSel.value = 'all';
    if (stSel) stSel.value = 'all';
    if (sortSel) sortSel.value = 'term-desc';

    loadEnrollments();
  }

  function bindEvents() {
    document.getElementById('btn-refresh-enrollments')?.addEventListener('click', () => loadEnrollments());
    document.getElementById('btn-open-create-enrollment')?.addEventListener('click', () => openCreateModal());
    document.getElementById('btn-create-enr-empty-state')?.addEventListener('click', () => openCreateModal());
    document.getElementById('btn-open-bulk-enroll')?.addEventListener('click', () => openBulkModal());
    document.getElementById('btn-bulk-enr-empty-state')?.addEventListener('click', () => openBulkModal());
    document.getElementById('btn-enr-reset-filters')?.addEventListener('click', resetFilters);
    document.getElementById('btn-enr-clear-filters')?.addEventListener('click', resetFilters);
    document.getElementById('btn-enr-retry')?.addEventListener('click', () => loadEnrollments());

    let searchTimer = null;
    document.getElementById('enr-search-input')?.addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        currentSearch = e.target.value.trim();
        currentPage = 1;
        loadEnrollments();
      }, 260);
    });

    document.getElementById('enr-filter-ay')?.addEventListener('change', (e) => {
      currentAyFilter = e.target.value;
      currentPage = 1;
      syncSemesterFilterDropdown();
      loadEnrollments();
    });

    document.getElementById('enr-filter-sem')?.addEventListener('change', (e) => {
      currentSemFilter = e.target.value;
      currentPage = 1;
      loadEnrollments();
    });

    document.getElementById('enr-filter-status')?.addEventListener('change', (e) => {
      currentStatusFilter = e.target.value;
      currentPage = 1;
      loadEnrollments();
    });

    document.getElementById('enr-sort-select')?.addEventListener('change', (e) => {
      currentSort = e.target.value;
      currentPage = 1;
      loadEnrollments();
    });

    document.getElementById('enr-page-size-select')?.addEventListener('change', (e) => {
      currentLimit = parseInt(e.target.value, 10) || 50;
      currentPage = 1;
      loadEnrollments();
    });

    // Create modal listeners
    document.getElementById('enr-create-ay')?.addEventListener('change', (e) => {
      const semEl = document.getElementById('enr-create-sem');
      syncModalSemesters(e.target.value, semEl);
      updateCreateOfferingsHint(semEl?.value);
    });
    document.getElementById('enr-create-sem')?.addEventListener('change', (e) => {
      updateCreateOfferingsHint(e.target.value);
    });
    document.getElementById('enr-create-submit-btn')?.addEventListener('click', handleCreateEnrollment);
    document.getElementById('form-create-enrollment')?.addEventListener('submit', (e) => {
      e.preventDefault();
      handleCreateEnrollment();
    });

    // Bulk modal listeners
    document.getElementById('enr-bulk-ay')?.addEventListener('change', async (e) => {
      const semEl = document.getElementById('enr-bulk-sem');
      syncModalSemesters(e.target.value, semEl);
      await refreshBulkExistingSet(semEl?.value);
    });
    document.getElementById('enr-bulk-sem')?.addEventListener('change', async (e) => {
      await refreshBulkExistingSet(e.target.value);
    });
    document.getElementById('enr-bulk-student-search')?.addEventListener('input', (e) => {
      bulkStudentSearch = e.target.value;
      renderBulkStudentList();
    });
    document.getElementById('btn-enr-bulk-select-active')?.addEventListener('click', () => {
      getFilteredBulkStudents().forEach(stu => {
        if (stu.status === 'Active' && !bulkEnrolledStudentIds.has(Number(stu.student_id))) {
          bulkSelectedIds.add(Number(stu.student_id));
        }
      });
      renderBulkStudentList();
    });
    document.getElementById('btn-enr-bulk-clear')?.addEventListener('click', () => {
      bulkSelectedIds.clear();
      renderBulkStudentList();
    });
    document.getElementById('enr-bulk-submit-btn')?.addEventListener('click', handleBulkEnroll);
    document.getElementById('form-bulk-enroll')?.addEventListener('submit', (e) => {
      e.preventDefault();
      handleBulkEnroll();
    });

    // Edit modal listeners
    document.getElementById('enr-edit-ay')?.addEventListener('change', (e) => {
      syncModalSemesters(e.target.value, document.getElementById('enr-edit-sem'));
    });
    document.getElementById('enr-edit-submit-btn')?.addEventListener('click', handleEditEnrollment);
    document.getElementById('form-edit-enrollment')?.addEventListener('submit', (e) => {
      e.preventDefault();
      handleEditEnrollment();
    });

    document.getElementById('enr-delete-confirm-btn')?.addEventListener('click', handleDeleteEnrollment);

    document.querySelectorAll('[data-close-modal="modal-create-enrollment"]').forEach(b => b.addEventListener('click', closeCreateModal));
    document.querySelectorAll('[data-close-modal="modal-bulk-enroll"]').forEach(b => b.addEventListener('click', closeBulkModal));
    document.querySelectorAll('[data-close-modal="modal-edit-enrollment"]').forEach(b => b.addEventListener('click', closeEditModal));
    document.querySelectorAll('[data-close-modal="modal-details-enrollment"]').forEach(b => b.addEventListener('click', closeDetailsModal));
    document.querySelectorAll('[data-close-modal="modal-delete-enrollment"]').forEach(b => b.addEventListener('click', closeDeleteModal));

    [
      'modal-create-enrollment',
      'modal-bulk-enroll',
      'modal-edit-enrollment',
      'modal-details-enrollment',
      'modal-delete-enrollment'
    ].forEach(id => {
      const m = document.getElementById(id);
      if (m) {
        m.addEventListener('click', (e) => {
          if (e.target === m) {
            m.classList.remove('is-open');
            document.body.style.overflow = '';
          }
        });
      }
    });

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeCreateModal();
        closeBulkModal();
        closeEditModal();
        closeDetailsModal();
        closeDeleteModal();
      }
    });
  }

  function init() {
    const cachedUser = window.Auth?.getUser?.();
    if (cachedUser && cachedUser.role !== 'Admin') return;

    bindEvents();
    loadEnrollments();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.Enrollments = {
    init,
    reload: loadEnrollments,
    getEnrollments: () => enrollmentsList,
    openCreateModal,
    openBulkModal,
    openEditModal,
    openDetailsModal,
    openDeleteModal
  };
})();
