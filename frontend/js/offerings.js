/**
 * Course Offerings Management Module
 * Student Academic Performance Analyzer - Admin Console
 *
 * Manages semester-subject course offerings (/api/semester-subjects):
 * - Server-paginated, searchable, filterable, sortable directory
 * - Dynamic Academic Year -> Semester cascading selection
 * - Teacher profile assignment & reassignment (/api/teachers)
 * - Historical academic record protection on edit & delete
 * - Offering details modal with enrolled students & dependency counts
 */

(function () {
  'use strict';

  let offeringsList = [];
  let academicYearsList = [];
  let semestersList = [];
  let subjectsList = [];
  let teachersList = [];

  let paginationState = { total: 0, page: 1, limit: 50, totalPages: 1 };
  let statsState = { total_offerings: 0, assigned_teachers: 0, unassigned_offerings: 0, enrolled_students: 0 };

  let currentSearch = '';
  let currentAyFilter = 'all';
  let currentSemFilter = 'all';
  let currentDeptFilter = 'all';
  let currentTeacherFilter = 'all';
  let currentSort = 'term-desc';
  let currentPage = 1;
  let currentLimit = 50;

  let isCreating = false;
  let isUpdating = false;
  let isDeleting = false;
  let activeDetailsId = null;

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
      currentDeptFilter !== 'all' ||
      currentTeacherFilter !== 'all'
    );
  }

  // --- Reference Data Loading ---

  async function loadReferenceData() {
    const [ayRes, semRes, subRes, tchRes] = await Promise.all([
      window.API.get('/api/academic-years').catch(() => ({ ok: false })),
      window.API.get('/api/semesters').catch(() => ({ ok: false })),
      window.API.get('/api/subjects').catch(() => ({ ok: false })),
      window.API.get('/api/teachers').catch(() => ({ ok: false }))
    ]);

    if (ayRes.ok && Array.isArray(ayRes.data?.data)) academicYearsList = ayRes.data.data;
    if (semRes.ok && Array.isArray(semRes.data?.data)) semestersList = semRes.data.data;
    if (subRes.ok && Array.isArray(subRes.data?.data)) subjectsList = subRes.data.data;
    if (tchRes.ok && Array.isArray(tchRes.data?.data)) teachersList = tchRes.data.data;

    populateFilterDropdowns();
  }

  function populateFilterDropdowns() {
    const aySelect = document.getElementById('off-filter-ay');
    if (aySelect) {
      const saved = currentAyFilter;
      aySelect.innerHTML = '<option value="all">All Academic Years</option>';
      academicYearsList.forEach(ay => {
        const opt = document.createElement('option');
        opt.value = String(ay.year_id);
        opt.textContent = ay.year_name;
        aySelect.appendChild(opt);
      });
      aySelect.value = academicYearsList.some(a => String(a.year_id) === saved) ? saved : 'all';
      if (aySelect.value === 'all') currentAyFilter = 'all';
    }

    populateSemesterFilterDropdown();

    const deptSelect = document.getElementById('off-filter-dept');
    if (deptSelect) {
      const saved = currentDeptFilter;
      const depts = Array.from(new Set(subjectsList.map(s => (s.department || '').trim()).filter(Boolean))).sort();
      deptSelect.innerHTML = '<option value="all">All Departments</option>';
      depts.forEach(d => {
        const opt = document.createElement('option');
        opt.value = d;
        opt.textContent = d;
        deptSelect.appendChild(opt);
      });
      deptSelect.value = depts.includes(saved) ? saved : 'all';
      if (deptSelect.value === 'all') currentDeptFilter = 'all';
    }

    const tchSelect = document.getElementById('off-filter-teacher');
    if (tchSelect) {
      const saved = currentTeacherFilter;
      tchSelect.innerHTML = '<option value="all">All Teachers</option><option value="unassigned">Unassigned Only</option><option value="assigned">Assigned Only</option>';
      teachersList.forEach(t => {
        const opt = document.createElement('option');
        opt.value = String(t.teacher_id);
        opt.textContent = `${t.first_name} ${t.last_name} (${t.teacher_code})`;
        tchSelect.appendChild(opt);
      });
      const valid = ['all', 'unassigned', 'assigned', ...teachersList.map(t => String(t.teacher_id))];
      tchSelect.value = valid.includes(saved) ? saved : 'all';
      if (tchSelect.value === 'all') currentTeacherFilter = 'all';
    }
  }

  function populateSemesterFilterDropdown() {
    const semSelect = document.getElementById('off-filter-sem');
    if (!semSelect) return;

    const saved = currentSemFilter;
    const filteredSems = currentAyFilter === 'all'
      ? semestersList
      : semestersList.filter(s => String(s.academic_year_id) === currentAyFilter);

    semSelect.innerHTML = '<option value="all">All Semesters</option>';
    filteredSems.forEach(s => {
      const opt = document.createElement('option');
      opt.value = String(s.semester_id);
      opt.textContent = `${s.term_name} (${s.year_name})`;
      semSelect.appendChild(opt);
    });

    semSelect.value = filteredSems.some(s => String(s.semester_id) === saved) ? saved : 'all';
    if (semSelect.value === 'all') currentSemFilter = 'all';
  }

  function populateModalYearAndSemester(aySelectEl, semSelectEl, selectedAyId = '', selectedSemId = '') {
    if (!aySelectEl || !semSelectEl) return;

    aySelectEl.innerHTML = '<option value="">-- Select Academic Year --</option>';
    academicYearsList.forEach(ay => {
      const opt = document.createElement('option');
      opt.value = String(ay.year_id);
      opt.textContent = ay.year_name;
      aySelectEl.appendChild(opt);
    });

    if (selectedAyId) {
      aySelectEl.value = String(selectedAyId);
    } else if (academicYearsList.length === 1) {
      aySelectEl.value = String(academicYearsList[0].year_id);
    }

    syncModalSemesters(aySelectEl.value, semSelectEl, selectedSemId);
  }

  function syncModalSemesters(ayId, semSelectEl, selectedSemId = '') {
    if (!semSelectEl) return;
    const matching = ayId
      ? semestersList.filter(s => String(s.academic_year_id) === String(ayId))
      : [];

    semSelectEl.innerHTML = matching.length > 0
      ? '<option value="">-- Select Semester --</option>'
      : '<option value="">-- Select Academic Year First --</option>';

    matching.forEach(s => {
      const opt = document.createElement('option');
      opt.value = String(s.semester_id);
      opt.textContent = `Sem ${s.semester_number}: ${s.term_name}`;
      semSelectEl.appendChild(opt);
    });

    if (selectedSemId && matching.some(s => String(s.semester_id) === String(selectedSemId))) {
      semSelectEl.value = String(selectedSemId);
    }
  }

  function populateSubjectDropdown(selectEl, selectedSubId = '') {
    if (!selectEl) return;
    selectEl.innerHTML = '<option value="">-- Select Master Subject --</option>';
    subjectsList.forEach(sub => {
      const opt = document.createElement('option');
      opt.value = String(sub.subject_id);
      opt.textContent = `${sub.subject_code} — ${sub.subject_name} (${sub.department})`;
      selectEl.appendChild(opt);
    });
    if (selectedSubId) selectEl.value = String(selectedSubId);
  }

  function populateTeacherDropdown(selectEl, selectedTeacherId = '') {
    if (!selectEl) return;
    selectEl.innerHTML = '<option value="">Unassigned (No Teacher Assigned)</option>';
    teachersList.forEach(t => {
      const opt = document.createElement('option');
      opt.value = String(t.teacher_id);
      opt.textContent = `${t.first_name} ${t.last_name} (${t.teacher_code} • ${t.department})`;
      selectEl.appendChild(opt);
    });
    selectEl.value = selectedTeacherId ? String(selectedTeacherId) : '';
  }

  // --- Data Loading ---

  async function loadOfferings() {
    const tableLoading = document.getElementById('off-table-loading');
    const tableCard = document.getElementById('off-table-card');
    const tableWrapper = document.getElementById('off-table-wrapper');
    const paginationBar = document.getElementById('off-pagination-bar');
    const emptyState = document.getElementById('off-empty-state');
    const noResultsState = document.getElementById('off-no-results-state');
    const errorState = document.getElementById('off-error-state');

    try {
      if (tableLoading) tableLoading.style.display = 'flex';
      if (errorState) errorState.style.display = 'none';
      if (noResultsState) noResultsState.style.display = 'none';

      await loadReferenceData();

      const params = new URLSearchParams();
      params.set('paginate', '1');
      params.set('page', String(currentPage));
      params.set('limit', String(currentLimit));
      params.set('sort', currentSort);
      if (currentSearch) params.set('search', currentSearch);
      if (currentAyFilter !== 'all') params.set('academic_year_id', currentAyFilter);
      if (currentSemFilter !== 'all') params.set('semester_id', currentSemFilter);
      if (currentDeptFilter !== 'all') params.set('department', currentDeptFilter);
      if (currentTeacherFilter !== 'all') params.set('teacher_id', currentTeacherFilter);

      const res = await window.API.get(`/api/semester-subjects?${params.toString()}`);

      if (!res.ok || !res.data?.data || !Array.isArray(res.data.data.offerings)) {
        throw new Error(res.data?.message || res.message || 'Failed to load course offerings.');
      }

      const payload = res.data.data;
      offeringsList = payload.offerings;
      paginationState = payload.pagination || { total: offeringsList.length, page: 1, limit: currentLimit, totalPages: 1 };
      statsState = payload.stats || { total_offerings: 0, assigned_teachers: 0, unassigned_offerings: 0, enrolled_students: 0 };

      if (currentPage > paginationState.totalPages && paginationState.totalPages >= 1) {
        currentPage = paginationState.totalPages;
        return loadOfferings();
      }

      updateKPICards();

      if (statsState.total_offerings === 0 && !hasActiveFilters()) {
        if (tableCard) tableCard.style.display = 'none';
        if (emptyState) emptyState.style.display = 'block';
        if (noResultsState) noResultsState.style.display = 'none';
      } else {
        if (emptyState) emptyState.style.display = 'none';
        if (tableCard) tableCard.style.display = 'block';

        if (offeringsList.length === 0) {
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
      console.error('loadOfferings error:', err);
      if (emptyState) emptyState.style.display = 'none';
      if (tableCard) tableCard.style.display = 'block';
      if (tableWrapper) tableWrapper.style.display = 'none';
      if (paginationBar) paginationBar.style.display = 'none';
      if (errorState) {
        errorState.style.display = 'flex';
        const msgEl = document.getElementById('off-error-message');
        if (msgEl) msgEl.textContent = err.message || 'Unable to load course offerings.';
      }
      window.Toast?.error('Data Load Error', err.message || 'Unable to load course offerings.');
    } finally {
      if (tableLoading) tableLoading.style.display = 'none';
    }
  }

  function updateKPICards() {
    const totalEl = document.getElementById('kpi-off-total');
    const teachersEl = document.getElementById('kpi-off-teachers');
    const unassignedEl = document.getElementById('kpi-off-unassigned');
    const studentsEl = document.getElementById('kpi-off-students');

    if (totalEl) totalEl.textContent = statsState.total_offerings;
    if (teachersEl) teachersEl.textContent = statsState.assigned_teachers;
    if (unassignedEl) unassignedEl.textContent = statsState.unassigned_offerings;
    if (studentsEl) studentsEl.textContent = statsState.enrolled_students;
  }

  function updateRecordsBadge() {
    const badge = document.getElementById('off-records-count-badge');
    if (!badge) return;
    const filteredTotal = paginationState.total;
    const dbTotal = statsState.total_offerings;
    badge.textContent = filteredTotal === dbTotal
      ? `${dbTotal} Offering${dbTotal === 1 ? '' : 's'}`
      : `Showing ${filteredTotal} of ${dbTotal} Offerings`;
  }

  function renderTable() {
    const tbody = document.getElementById('off-table-body');
    if (!tbody) return;

    tbody.innerHTML = '';
    const fragment = document.createDocumentFragment();

    offeringsList.forEach(off => {
      const tr = document.createElement('tr');
      tr.setAttribute('data-id', off.semester_subject_id);

      const hasTeacher = Boolean(off.teacher_id);
      const teacherDisplay = hasTeacher
        ? `${off.teacher_first_name} ${off.teacher_last_name}`.trim()
        : (off.faculty_name || '');

      const teacherCellHtml = hasTeacher
        ? `<div style="display: flex; align-items: center; gap: 8px;">
            <div class="avatar avatar-sm avatar-teacher" style="width: 1.75rem; height: 1.75rem; font-size: 0.6875rem;">
              ${escapeHTML(((off.teacher_first_name?.[0] || '') + (off.teacher_last_name?.[0] || '')).toUpperCase() || 'FA')}
            </div>
            <div>
              <div style="font-weight: 600; font-size: 0.8125rem; color: var(--color-slate-900); white-space: nowrap;">${escapeHTML(teacherDisplay)}</div>
              <div style="font-size: 0.7rem; color: var(--color-slate-500); font-family: var(--font-mono);">${escapeHTML(off.teacher_code)}</div>
            </div>
          </div>`
        : (teacherDisplay
            ? `<span class="badge badge-info" style="font-size: 0.7rem;">${escapeHTML(teacherDisplay)}</span>`
            : `<span class="badge badge-warning" style="font-size: 0.7rem;"><span class="status-dot status-dot-amber"></span>Unassigned</span>`);

      const enrCount = parseInt(off.enrollment_count, 10) || 0;

      tr.innerHTML = `
        <td>
          <span style="font-family: var(--font-mono); font-size: 0.75rem; font-weight: 600; color: var(--color-slate-600);">#${escapeHTML(off.semester_subject_id)}</span>
        </td>
        <td>
          <div style="font-weight: 600; font-size: 0.8125rem; color: var(--color-slate-900); white-space: nowrap;">${escapeHTML(off.term_name)}</div>
          <div style="font-size: 0.72rem; color: var(--color-slate-500);">${escapeHTML(off.year_name)} &bull; Sem ${escapeHTML(off.semester_number)}</div>
        </td>
        <td>
          <div style="display: flex; align-items: center; gap: 8px;">
            <span style="font-family: var(--font-mono); font-weight: 700; color: var(--color-primary-700); background: rgba(37,99,235,0.08); padding: 2px 7px; border-radius: var(--radius-sm); border: 1px solid rgba(37,99,235,0.18); font-size: 0.75rem; white-space: nowrap;">
              ${escapeHTML(off.subject_code)}
            </span>
            <div>
              <div style="font-weight: 600; font-size: 0.8125rem; color: var(--color-slate-900);">${escapeHTML(off.subject_name)}</div>
              <div style="font-size: 0.72rem; color: var(--color-slate-500);">${escapeHTML(off.department)}</div>
            </div>
          </div>
        </td>
        <td>
          <span style="font-weight: 600; font-size: 0.8125rem;">${parseFloat(off.credits || 0).toFixed(1)}</span>
        </td>
        <td>${teacherCellHtml}</td>
        <td>
          <span class="badge ${enrCount > 0 ? 'badge-success' : 'badge-neutral'}" style="font-size: 0.7rem;">
            ${enrCount} Student${enrCount === 1 ? '' : 's'}
          </span>
        </td>
        <td style="text-align: right;">
          <div style="display: inline-flex; align-items: center; gap: var(--space-1); justify-content: flex-end;">
            <button type="button" class="btn-icon btn-action-view" title="View Offering Details" data-view-offering="${off.semester_subject_id}" aria-label="View offering ${escapeHTML(off.subject_code)}">
              <span data-icon="eye" data-width="15" data-height="15"></span>
            </button>
            <button type="button" class="btn-icon btn-action-edit" title="Edit Offering / Assign Teacher" data-edit-offering="${off.semester_subject_id}" aria-label="Edit offering ${escapeHTML(off.subject_code)}">
              <span data-icon="edit" data-width="15" data-height="15"></span>
            </button>
            <button type="button" class="btn-icon btn-action-delete text-danger" title="Remove Offering" data-delete-offering="${off.semester_subject_id}" aria-label="Delete offering ${escapeHTML(off.subject_code)}">
              <span data-icon="trash-2" data-width="15" data-height="15"></span>
            </button>
          </div>
        </td>
      `;

      fragment.appendChild(tr);
    });

    tbody.appendChild(fragment);
    window.Icons?.renderAll?.(tbody);
  }

  function renderPagination() {
    const summaryEl = document.getElementById('off-pagination-summary');
    const prevBtn = document.getElementById('off-prev-page');
    const nextBtn = document.getElementById('off-next-page');
    const numbersEl = document.getElementById('off-page-numbers');

    const { total, page, limit, totalPages } = paginationState;
    const startItem = total === 0 ? 0 : (page - 1) * limit + 1;
    const endItem = Math.min(total, page * limit);

    if (summaryEl) summaryEl.textContent = `Showing ${startItem}–${endItem} of ${total} offering${total === 1 ? '' : 's'} (Page ${page} of ${totalPages})`;
    if (prevBtn) prevBtn.disabled = page <= 1;
    if (nextBtn) nextBtn.disabled = page >= totalPages;

    if (numbersEl) {
      numbersEl.innerHTML = '';
      const maxButtons = 5;
      let startPage = Math.max(1, page - Math.floor(maxButtons / 2));
      let endPage = Math.min(totalPages, startPage + maxButtons - 1);
      if (endPage - startPage + 1 < maxButtons) startPage = Math.max(1, endPage - maxButtons + 1);

      for (let p = startPage; p <= endPage; p++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `pagination-btn${p === page ? ' is-active' : ''}`;
        btn.textContent = String(p);
        btn.addEventListener('click', () => {
          if (p !== currentPage) {
            currentPage = p;
            loadOfferings();
          }
        });
        numbersEl.appendChild(btn);
      }
    }
  }

  // --- Create Offering Modal ---

  async function openCreateModal() {
    const modal = document.getElementById('modal-create-offering');
    if (!modal) return;

    clearValidationErrors(modal);
    document.getElementById('form-create-offering')?.reset();

    await loadReferenceData();

    populateModalYearAndSemester(
      document.getElementById('off-create-ay'),
      document.getElementById('off-create-sem')
    );
    populateSubjectDropdown(document.getElementById('off-create-subject'));
    populateTeacherDropdown(document.getElementById('off-create-teacher'));

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
  }

  function closeCreateModal() {
    const modal = document.getElementById('modal-create-offering');
    if (modal) {
      modal.classList.remove('is-open');
      document.body.style.overflow = '';
      clearValidationErrors(modal);
    }
  }

  async function handleCreateOffering() {
    if (isCreating) return;
    const modal = document.getElementById('modal-create-offering');
    if (!modal) return;

    clearValidationErrors(modal);

    const aySelect = document.getElementById('off-create-ay');
    const semSelect = document.getElementById('off-create-sem');
    const subSelect = document.getElementById('off-create-subject');
    const tchSelect = document.getElementById('off-create-teacher');
    const facultyInput = document.getElementById('off-create-faculty-name');
    const submitBtn = document.getElementById('off-create-submit-btn');

    const ayVal = aySelect?.value;
    const semVal = semSelect?.value;
    const subVal = subSelect?.value;
    const tchVal = tchSelect?.value;
    const facultyVal = (facultyInput?.value || '').trim();

    let hasError = false;
    if (!ayVal) {
      setFieldError(aySelect, document.getElementById('off-create-ay-error'), 'Please select an academic year.');
      hasError = true;
    }
    if (!semVal) {
      setFieldError(semSelect, document.getElementById('off-create-sem-error'), 'Please select a semester.');
      hasError = true;
    }
    if (!subVal) {
      setFieldError(subSelect, document.getElementById('off-create-subject-error'), 'Please select a subject.');
      hasError = true;
    }
    if (hasError) return;

    const payload = {
      academic_year_id: parseInt(ayVal, 10),
      semester_id: parseInt(semVal, 10),
      subject_id: parseInt(subVal, 10),
      teacher_id: tchVal ? parseInt(tchVal, 10) : null,
      faculty_name: facultyVal || null
    };

    try {
      isCreating = true;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span class="status-dot pulsing"></span> Creating...';
      }

      const res = await window.API.post('/api/semester-subjects', payload);
      if (!res.ok) {
        const msg = res.data?.message || 'Failed to create course offering.';
        if (res.status === 409) {
          setFieldError(subSelect, document.getElementById('off-create-subject-error'), msg);
        } else if (res.status === 400) {
          setFieldError(semSelect, document.getElementById('off-create-sem-error'), msg);
        } else {
          window.Toast?.error('Creation Failed', msg);
        }
        return;
      }

      closeCreateModal();
      window.Toast?.success('Offering Created', 'Subject offering assigned to semester successfully.');
      await loadOfferings();
    } catch (err) {
      window.Toast?.error('Error', err.message || 'An unexpected error occurred.');
    } finally {
      isCreating = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<span>Create Offering</span>';
      }
    }
  }

  // --- Edit / Assign Teacher Modal ---

  async function openEditModal(offeringId) {
    const modal = document.getElementById('modal-edit-offering');
    if (!modal) return;

    clearValidationErrors(modal);
    await loadReferenceData();

    let off = offeringsList.find(o => o.semester_subject_id === parseInt(offeringId, 10));
    if (!off) {
      const res = await window.API.get(`/api/semester-subjects/${offeringId}`).catch(() => ({ ok: false }));
      if (res.ok && res.data?.data) off = res.data.data;
    }
    if (!off) {
      window.Toast?.error('Not Found', 'Course offering not found.');
      return;
    }

    document.getElementById('off-edit-id').value = off.semester_subject_id;
    document.getElementById('off-edit-id-display').value = `#${off.semester_subject_id}`;

    const aySelect = document.getElementById('off-edit-ay');
    const semSelect = document.getElementById('off-edit-sem');
    const subSelect = document.getElementById('off-edit-subject');
    const tchSelect = document.getElementById('off-edit-teacher');
    const facultyInput = document.getElementById('off-edit-faculty-name');
    const lockedNotice = document.getElementById('off-edit-locked-notice');

    populateModalYearAndSemester(aySelect, semSelect, off.academic_year_id, off.semester_id);
    populateSubjectDropdown(subSelect, off.subject_id);
    populateTeacherDropdown(tchSelect, off.teacher_id);
    if (facultyInput) facultyInput.value = off.faculty_name || '';

    const hasDeps = (parseInt(off.assessment_count, 10) || 0) > 0 || (parseInt(off.session_count, 10) || 0) > 0;
    if (aySelect) aySelect.disabled = hasDeps;
    if (semSelect) semSelect.disabled = hasDeps;
    if (subSelect) subSelect.disabled = hasDeps;
    if (lockedNotice) lockedNotice.style.display = hasDeps ? 'flex' : 'none';

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
  }

  function closeEditModal() {
    const modal = document.getElementById('modal-edit-offering');
    if (modal) {
      modal.classList.remove('is-open');
      document.body.style.overflow = '';
      clearValidationErrors(modal);
    }
  }

  async function handleEditOffering() {
    if (isUpdating) return;
    const modal = document.getElementById('modal-edit-offering');
    if (!modal) return;

    clearValidationErrors(modal);

    const id = document.getElementById('off-edit-id')?.value;
    const aySelect = document.getElementById('off-edit-ay');
    const semSelect = document.getElementById('off-edit-sem');
    const subSelect = document.getElementById('off-edit-subject');
    const tchSelect = document.getElementById('off-edit-teacher');
    const facultyInput = document.getElementById('off-edit-faculty-name');
    const submitBtn = document.getElementById('off-edit-submit-btn');

    const payload = {
      teacher_id: tchSelect?.value ? parseInt(tchSelect.value, 10) : null,
      faculty_name: (facultyInput?.value || '').trim() || null
    };

    if (semSelect && !semSelect.disabled) {
      if (!semSelect.value) {
        setFieldError(semSelect, document.getElementById('off-edit-sem-error'), 'Please select a semester.');
        return;
      }
      payload.semester_id = parseInt(semSelect.value, 10);
      if (aySelect?.value) payload.academic_year_id = parseInt(aySelect.value, 10);
    }

    if (subSelect && !subSelect.disabled) {
      if (!subSelect.value) {
        setFieldError(subSelect, document.getElementById('off-edit-subject-error'), 'Please select a subject.');
        return;
      }
      payload.subject_id = parseInt(subSelect.value, 10);
    }

    try {
      isUpdating = true;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span class="status-dot pulsing"></span> Saving...';
      }

      const res = await window.API.put(`/api/semester-subjects/${id}`, payload);
      if (!res.ok) {
        const msg = res.data?.message || 'Failed to update course offering.';
        if (res.status === 409) {
          setFieldError(subSelect, document.getElementById('off-edit-subject-error'), msg);
          window.Toast?.error('Update Blocked', msg);
        } else {
          window.Toast?.error('Update Failed', msg);
        }
        return;
      }

      closeEditModal();
      window.Toast?.success('Offering Updated', 'Course offering & teacher assignment saved.');
      await loadOfferings();
    } catch (err) {
      window.Toast?.error('Error', err.message || 'An unexpected error occurred.');
    } finally {
      isUpdating = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<span>Save Changes</span>';
      }
    }
  }

  // --- Details Modal ---

  async function openDetailsModal(offeringId) {
    const modal = document.getElementById('modal-details-offering');
    if (!modal) return;

    activeDetailsId = parseInt(offeringId, 10);
    const loadingEl = document.getElementById('off-details-loading');
    const contentEl = document.getElementById('off-details-content');

    if (loadingEl) loadingEl.style.display = 'flex';
    if (contentEl) contentEl.style.display = 'none';

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    try {
      const res = await window.API.get(`/api/semester-subjects/${offeringId}`);
      if (!res.ok || !res.data?.data) {
        throw new Error(res.data?.message || 'Failed to fetch offering details.');
      }

      const off = res.data.data;
      document.getElementById('off-details-code').textContent = off.subject_code;
      document.getElementById('off-details-subject-name').textContent = off.subject_name;
      document.getElementById('off-details-id').textContent = `#${off.semester_subject_id}`;
      document.getElementById('off-details-term').textContent = `${off.term_name} (${off.year_name})`;
      document.getElementById('off-details-dept').textContent = off.department;
      document.getElementById('off-details-credits').textContent = parseFloat(off.credits || 0).toFixed(1);

      const hasTeacher = Boolean(off.teacher_id);
      const teacherLabel = hasTeacher
        ? `${off.teacher_first_name} ${off.teacher_last_name} (${off.teacher_code})`
        : (off.faculty_name || 'Unassigned');

      document.getElementById('off-details-teacher-name').textContent = teacherLabel;
      document.getElementById('off-details-teacher-badge-wrap').innerHTML = hasTeacher
        ? '<span class="badge badge-success"><span class="status-dot"></span>Teacher Assigned</span>'
        : '<span class="badge badge-warning"><span class="status-dot status-dot-amber"></span>Unassigned</span>';

      const deps = off.dependency_counts || {};
      const students = Array.isArray(off.enrolled_students) ? off.enrolled_students : [];

      document.getElementById('off-details-enr-count').textContent = String(students.length);
      document.getElementById('off-details-asm-count').textContent = String(deps.assessments ?? off.assessment_count ?? 0);
      document.getElementById('off-details-sess-count').textContent = String(deps.attendance_sessions ?? off.session_count ?? 0);
      document.getElementById('off-details-students-badge').textContent = `${students.length} Student${students.length === 1 ? '' : 's'}`;

      const emptyBox = document.getElementById('off-details-students-empty');
      const tableWrap = document.getElementById('off-details-students-table-wrap');
      const tbody = document.getElementById('off-details-students-tbody');

      if (students.length === 0) {
        if (emptyBox) emptyBox.style.display = 'flex';
        if (tableWrap) tableWrap.style.display = 'none';
      } else {
        if (emptyBox) emptyBox.style.display = 'none';
        if (tableWrap) tableWrap.style.display = 'block';
        if (tbody) {
          tbody.innerHTML = '';
          students.forEach(st => {
            const tr = document.createElement('tr');
            const badgeClass = st.enrollment_status === 'Completed'
              ? 'badge-success'
              : (st.enrollment_status === 'Dropped' ? 'badge-danger' : 'badge-info');
            tr.innerHTML = `
              <td><span style="font-family: var(--font-mono); font-weight: 700; color: var(--color-primary-700);">${escapeHTML(st.roll_number)}</span></td>
              <td><strong>${escapeHTML(st.first_name)} ${escapeHTML(st.last_name)}</strong></td>
              <td><span class="badge ${badgeClass}" style="font-size: 0.6875rem;">${escapeHTML(st.enrollment_status)}</span></td>
              <td>${escapeHTML(formatDisplayDate(st.enrollment_date))}</td>
            `;
            tbody.appendChild(tr);
          });
        }
      }

      if (loadingEl) loadingEl.style.display = 'none';
      if (contentEl) contentEl.style.display = 'block';
      window.Icons?.renderAll?.(modal);
    } catch (err) {
      if (loadingEl) loadingEl.style.display = 'none';
      window.Toast?.error('Error', err.message || 'Unable to load offering details.');
      closeDetailsModal();
    }
  }

  function closeDetailsModal() {
    const modal = document.getElementById('modal-details-offering');
    if (modal) {
      modal.classList.remove('is-open');
      document.body.style.overflow = '';
    }
  }

  // --- Delete Modal ---

  async function openDeleteModal(offeringId) {
    const modal = document.getElementById('modal-delete-offering');
    if (!modal) return;

    const off = offeringsList.find(o => o.semester_subject_id === parseInt(offeringId, 10));
    if (!off) return;

    document.getElementById('off-delete-id').value = off.semester_subject_id;
    document.getElementById('off-delete-subject').textContent = `${off.subject_code} (${off.subject_name})`;
    document.getElementById('off-delete-term').textContent = `${off.term_name} (${off.year_name})`;

    const checkingBox = document.getElementById('off-delete-checking');
    const blockedBox = document.getElementById('off-delete-blocked-box');
    const normalWarn = document.getElementById('off-delete-normal-warning');
    const errBox = document.getElementById('off-delete-error-notice');
    const confirmBtn = document.getElementById('off-delete-confirm-btn');

    if (errBox) { errBox.style.display = 'none'; errBox.textContent = ''; }
    if (blockedBox) blockedBox.style.display = 'none';
    if (normalWarn) normalWarn.style.display = 'none';
    if (confirmBtn) { confirmBtn.style.display = 'none'; confirmBtn.disabled = true; }
    if (checkingBox) checkingBox.style.display = 'flex';

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    let deps = {
      assessments: parseInt(off.assessment_count, 10) || 0,
      attendance_sessions: parseInt(off.session_count, 10) || 0,
      marks: 0,
      attendance_records: 0
    };

    try {
      const res = await window.API.get(`/api/semester-subjects/${off.semester_subject_id}`);
      if (res.ok && res.data?.data?.dependency_counts) {
        deps = res.data.data.dependency_counts;
      }
    } finally {
      if (checkingBox) checkingBox.style.display = 'none';
    }

    const blocked = deps.assessments > 0 || deps.attendance_sessions > 0 || deps.marks > 0 || deps.attendance_records > 0;

    if (blocked) {
      if (blockedBox) {
        blockedBox.style.display = 'flex';
        blockedBox.innerHTML = `
          <span data-icon="alert-triangle" data-width="18" data-height="18" style="flex-shrink: 0; margin-top: 2px;"></span>
          <div>
            <strong>Removal Blocked by Referential Integrity:</strong><br>
            This offering has <strong>${deps.assessments}</strong> assessment(s), <strong>${deps.attendance_sessions}</strong> attendance session(s), <strong>${deps.marks}</strong> mark record(s), and <strong>${deps.attendance_records}</strong> attendance record(s). Remove dependent records first before deleting this offering.
          </div>
        `;
      }
      if (confirmBtn) confirmBtn.style.display = 'none';
    } else {
      if (normalWarn) normalWarn.style.display = 'flex';
      if (confirmBtn) {
        confirmBtn.style.display = 'inline-flex';
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = '<span>Remove Offering</span>';
      }
    }

    window.Icons?.renderAll?.(modal);
  }

  function closeDeleteModal() {
    const modal = document.getElementById('modal-delete-offering');
    if (modal) {
      modal.classList.remove('is-open');
      document.body.style.overflow = '';
    }
  }

  async function handleDeleteOffering() {
    if (isDeleting) return;
    const id = document.getElementById('off-delete-id')?.value;
    const confirmBtn = document.getElementById('off-delete-confirm-btn');
    const errBox = document.getElementById('off-delete-error-notice');
    if (!id) return;

    try {
      isDeleting = true;
      if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.innerHTML = '<span class="status-dot pulsing"></span> Removing...';
      }

      const res = await window.API.delete(`/api/semester-subjects/${id}`);
      if (!res.ok) {
        const msg = res.data?.message || 'Failed to remove course offering.';
        if (errBox) { errBox.style.display = 'flex'; errBox.textContent = msg; }
        return;
      }

      closeDeleteModal();
      window.Toast?.success('Offering Removed', 'Course offering removed from semester.');
      await loadOfferings();
    } catch (err) {
      if (errBox) { errBox.style.display = 'flex'; errBox.textContent = err.message || 'An error occurred.'; }
    } finally {
      isDeleting = false;
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = '<span>Remove Offering</span>';
      }
    }
  }

  // --- Event Bindings ---

  function bindEvents() {
    const searchInput = document.getElementById('off-search-input');
    if (searchInput) {
      let timer;
      searchInput.addEventListener('input', (e) => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          currentSearch = (e.target.value || '').trim();
          currentPage = 1;
          loadOfferings();
        }, 220);
      });
    }

    document.getElementById('off-filter-ay')?.addEventListener('change', (e) => {
      currentAyFilter = e.target.value;
      currentSemFilter = 'all';
      populateSemesterFilterDropdown();
      currentPage = 1;
      loadOfferings();
    });

    document.getElementById('off-filter-sem')?.addEventListener('change', (e) => {
      currentSemFilter = e.target.value;
      currentPage = 1;
      loadOfferings();
    });

    document.getElementById('off-filter-dept')?.addEventListener('change', (e) => {
      currentDeptFilter = e.target.value;
      currentPage = 1;
      loadOfferings();
    });

    document.getElementById('off-filter-teacher')?.addEventListener('change', (e) => {
      currentTeacherFilter = e.target.value;
      currentPage = 1;
      loadOfferings();
    });

    document.getElementById('off-sort-select')?.addEventListener('change', (e) => {
      currentSort = e.target.value;
      currentPage = 1;
      loadOfferings();
    });

    document.getElementById('off-page-size-select')?.addEventListener('change', (e) => {
      currentLimit = parseInt(e.target.value, 10) || 50;
      currentPage = 1;
      loadOfferings();
    });

    document.getElementById('off-prev-page')?.addEventListener('click', () => {
      if (currentPage > 1) { currentPage -= 1; loadOfferings(); }
    });
    document.getElementById('off-next-page')?.addEventListener('click', () => {
      if (currentPage < paginationState.totalPages) { currentPage += 1; loadOfferings(); }
    });

    function resetFilters() {
      currentSearch = '';
      currentAyFilter = 'all';
      currentSemFilter = 'all';
      currentDeptFilter = 'all';
      currentTeacherFilter = 'all';
      currentSort = 'term-desc';
      currentPage = 1;

      if (searchInput) searchInput.value = '';
      const ayEl = document.getElementById('off-filter-ay');
      const deptEl = document.getElementById('off-filter-dept');
      const tchEl = document.getElementById('off-filter-teacher');
      const sortEl = document.getElementById('off-sort-select');
      if (ayEl) ayEl.value = 'all';
      populateSemesterFilterDropdown();
      if (deptEl) deptEl.value = 'all';
      if (tchEl) tchEl.value = 'all';
      if (sortEl) sortEl.value = 'term-desc';
      loadOfferings();
    }

    document.getElementById('btn-off-reset-filters')?.addEventListener('click', resetFilters);
    document.getElementById('btn-off-clear-filters')?.addEventListener('click', resetFilters);
    document.getElementById('btn-refresh-offerings')?.addEventListener('click', loadOfferings);
    document.getElementById('btn-off-retry')?.addEventListener('click', loadOfferings);

    // Table Actions
    document.getElementById('off-table-body')?.addEventListener('click', (e) => {
      const viewBtn = e.target.closest('[data-view-offering]');
      const editBtn = e.target.closest('[data-edit-offering]');
      const delBtn = e.target.closest('[data-delete-offering]');

      if (viewBtn) openDetailsModal(viewBtn.getAttribute('data-view-offering'));
      else if (editBtn) openEditModal(editBtn.getAttribute('data-edit-offering'));
      else if (delBtn) openDeleteModal(delBtn.getAttribute('data-delete-offering'));
    });

    // Create Modal cascading & teacher sync
    document.querySelectorAll('[data-open-modal="modal-create-offering"]').forEach(btn => {
      btn.addEventListener('click', openCreateModal);
    });
    document.getElementById('btn-create-off-empty-state')?.addEventListener('click', openCreateModal);

    document.getElementById('off-create-ay')?.addEventListener('change', (e) => {
      syncModalSemesters(e.target.value, document.getElementById('off-create-sem'));
    });

    document.getElementById('off-create-teacher')?.addEventListener('change', (e) => {
      const t = teachersList.find(item => String(item.teacher_id) === String(e.target.value));
      const fnInput = document.getElementById('off-create-faculty-name');
      if (fnInput) fnInput.value = t ? `${t.first_name} ${t.last_name}`.trim() : '';
    });

    document.getElementById('off-create-submit-btn')?.addEventListener('click', handleCreateOffering);
    document.getElementById('form-create-offering')?.addEventListener('submit', (e) => {
      e.preventDefault();
      handleCreateOffering();
    });

    // Edit Modal cascading & teacher sync
    document.getElementById('off-edit-ay')?.addEventListener('change', (e) => {
      syncModalSemesters(e.target.value, document.getElementById('off-edit-sem'));
    });

    document.getElementById('off-edit-teacher')?.addEventListener('change', (e) => {
      const t = teachersList.find(item => String(item.teacher_id) === String(e.target.value));
      const fnInput = document.getElementById('off-edit-faculty-name');
      if (fnInput) fnInput.value = t ? `${t.first_name} ${t.last_name}`.trim() : '';
    });

    document.getElementById('off-edit-submit-btn')?.addEventListener('click', handleEditOffering);
    document.getElementById('form-edit-offering')?.addEventListener('submit', (e) => {
      e.preventDefault();
      handleEditOffering();
    });

    document.getElementById('btn-off-details-edit')?.addEventListener('click', () => {
      const id = activeDetailsId;
      closeDetailsModal();
      if (id) openEditModal(id);
    });

    document.getElementById('off-delete-confirm-btn')?.addEventListener('click', handleDeleteOffering);

    document.querySelectorAll('[data-close-modal="modal-create-offering"]').forEach(b => b.addEventListener('click', closeCreateModal));
    document.querySelectorAll('[data-close-modal="modal-edit-offering"]').forEach(b => b.addEventListener('click', closeEditModal));
    document.querySelectorAll('[data-close-modal="modal-details-offering"]').forEach(b => b.addEventListener('click', closeDetailsModal));
    document.querySelectorAll('[data-close-modal="modal-delete-offering"]').forEach(b => b.addEventListener('click', closeDeleteModal));

    ['modal-create-offering', 'modal-edit-offering', 'modal-details-offering', 'modal-delete-offering'].forEach(id => {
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
    loadOfferings();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.Offerings = {
    init,
    reload: loadOfferings,
    getOfferings: () => offeringsList,
    openCreateModal,
    openEditModal,
    openDetailsModal,
    openDeleteModal
  };
})();
