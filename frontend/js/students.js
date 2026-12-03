/**
 * Student Management Module
 * Student Academic Performance Analyzer - Admin Console
 *
 * Capabilities:
 * - Server-driven directory listing via GET /api/students (search, filters, sorting, pagination)
 * - Live summary KPI cards synced from database totals
 * - Add Student modal with validation, normalization, double-submit guard, and optional account linkage
 * - Edit Student modal with immutable Student ID, unique conflict protection, and account status toggle
 * - Student Details modal reusing /api/students/:id, /api/performance/student/:id/overall, and /api/attendance/analytics/student/:id/overall
 * - Safe Deletion modal checking enrollments, marks, and attendance records; blocks deletion and offers deactivation
 */

(function () {
  'use strict';

  let studentsList = [];
  let unlinkedUsersList = [];
  let paginationState = { total: 0, page: 1, limit: 50, totalPages: 1 };
  let statsState = {
    total_students: 0,
    active_students: 0,
    linked_accounts: 0,
    enrolled_students: 0,
    admission_years: []
  };

  let currentSearchQuery = '';
  let currentStatusFilter = 'all';
  let currentAccountFilter = 'all';
  let currentYearFilter = 'all';
  let currentGenderFilter = 'all';
  let currentSort = 'roll-asc';
  let currentPage = 1;
  let currentLimit = 50;

  let isCreating = false;
  let isUpdating = false;
  let isDeleting = false;
  let activeDetailsStudentId = null;

  const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  const PHONE_REGEX = /^[+]?[\d\s\-()]{7,20}$/;
  const ROLL_REGEX = /^[A-Za-z0-9_\-/]+$/;

  // --- Helper Functions ---

  function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatDateInput(value) {
    if (!value) return '';
    if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return value;
    }
    const d = new Date(value);
    if (isNaN(d.getTime())) return '';
    const yr = d.getFullYear();
    const mo = String(d.getMonth() + 1).padStart(2, '0');
    const dy = String(d.getDate()).padStart(2, '0');
    return `${yr}-${mo}-${dy}`;
  }

  function formatDisplayDate(value) {
    if (!value) return '—';
    const iso = formatDateInput(value);
    if (!iso) return '—';
    const [y, m, d] = iso.split('-').map(Number);
    const dt = new Date(y, m - 1, d);
    return dt.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  }

  function extractYear(value) {
    const iso = formatDateInput(value);
    return iso ? iso.substring(0, 4) : '—';
  }

  function getStatusBadgeHtml(status) {
    switch (status) {
      case 'Active':
        return '<span class="badge badge-success"><span class="status-dot"></span>Active</span>';
      case 'Graduated':
        return '<span class="badge badge-info"><span class="status-dot" style="background-color: var(--color-info); box-shadow: 0 0 0 2px rgba(2,132,199,0.2);"></span>Graduated</span>';
      case 'Suspended':
        return '<span class="badge badge-danger"><span class="status-dot" style="background-color: var(--color-danger); box-shadow: 0 0 0 2px rgba(220,38,38,0.2);"></span>Suspended</span>';
      case 'Inactive':
      default:
        return `<span class="badge badge-neutral"><span class="status-dot status-dot-neutral"></span>${escapeHTML(status || 'Inactive')}</span>`;
    }
  }

  function getAccountBadgeHtml(stu) {
    if (!stu.user_id) {
      return '<span class="badge badge-neutral" title="No portal user account linked yet"><span class="status-dot status-dot-neutral"></span>Unlinked</span>';
    }
    const isActive = stu.user_is_active === 1 || stu.user_is_active === true;
    if (isActive) {
      return `<span class="badge badge-success" title="Linked User #${escapeHTML(stu.user_id)} (Login enabled)"><span class="status-dot"></span>Linked</span>`;
    }
    return `<span class="badge badge-warning" title="Linked User #${escapeHTML(stu.user_id)} (Login disabled)"><span class="status-dot status-dot-amber"></span>Disabled</span>`;
  }

  function clearValidationErrors(modalEl) {
    if (!modalEl) return;
    modalEl.querySelectorAll('.form-error-msg').forEach(el => { el.textContent = ''; });
    modalEl.querySelectorAll('.form-input, .table-filter-select').forEach(el => el.classList.remove('is-invalid'));
  }

  function setFieldError(inputEl, errorEl, message) {
    if (inputEl) inputEl.classList.add('is-invalid');
    if (errorEl) errorEl.textContent = message;
  }

  function hasActiveFilters() {
    return (
      Boolean(currentSearchQuery) ||
      currentStatusFilter !== 'all' ||
      currentAccountFilter !== 'all' ||
      currentYearFilter !== 'all' ||
      currentGenderFilter !== 'all'
    );
  }

  // --- Data Fetching ---

  async function loadStudents() {
    const tableLoading = document.getElementById('stu-table-loading');
    const tableCard = document.getElementById('stu-table-card');
    const tableWrapper = document.getElementById('stu-table-wrapper');
    const paginationBar = document.getElementById('stu-pagination-bar');
    const emptyState = document.getElementById('stu-empty-state');
    const noResultsState = document.getElementById('stu-no-results-state');
    const errorState = document.getElementById('stu-error-state');

    try {
      if (tableLoading) tableLoading.style.display = 'flex';
      if (errorState) errorState.style.display = 'none';
      if (noResultsState) noResultsState.style.display = 'none';

      const params = new URLSearchParams();
      params.set('page', String(currentPage));
      params.set('limit', String(currentLimit));
      params.set('sort', currentSort);
      if (currentSearchQuery) params.set('search', currentSearchQuery);
      if (currentStatusFilter !== 'all') params.set('status', currentStatusFilter);
      if (currentAccountFilter !== 'all') params.set('account_status', currentAccountFilter);
      if (currentYearFilter !== 'all') params.set('admission_year', currentYearFilter);
      if (currentGenderFilter !== 'all') params.set('gender', currentGenderFilter);

      const res = await window.API.get(`/api/students?${params.toString()}`);

      if (!res.ok || !res.data || !res.data.data || !Array.isArray(res.data.data.students)) {
        throw new Error(res.data?.message || res.message || 'Failed to retrieve student records.');
      }

      const payload = res.data.data;
      studentsList = payload.students;
      paginationState = payload.pagination || { total: studentsList.length, page: 1, limit: currentLimit, totalPages: 1 };
      statsState = payload.stats || {
        total_students: paginationState.total,
        active_students: studentsList.filter(s => s.status === 'Active').length,
        linked_accounts: studentsList.filter(s => Boolean(s.user_id)).length,
        enrolled_students: studentsList.filter(s => (parseInt(s.enrollment_count, 10) || 0) > 0).length,
        admission_years: []
      };

      // Clamp page if totalPages shrank (e.g. after deleting last item on page 2)
      if (currentPage > paginationState.totalPages && paginationState.totalPages >= 1) {
        currentPage = paginationState.totalPages;
        return loadStudents();
      }

      populateYearFilter(statsState.admission_years || []);
      updateKPICards();

      const totalInDb = statsState.total_students;

      if (totalInDb === 0 && !hasActiveFilters()) {
        if (tableCard) tableCard.style.display = 'none';
        if (emptyState) emptyState.style.display = 'block';
        if (noResultsState) noResultsState.style.display = 'none';
      } else {
        if (emptyState) emptyState.style.display = 'none';
        if (tableCard) tableCard.style.display = 'block';

        if (studentsList.length === 0) {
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
      console.error('Failed to load students:', err);
      if (emptyState) emptyState.style.display = 'none';
      if (tableCard) tableCard.style.display = 'block';
      if (tableWrapper) tableWrapper.style.display = 'none';
      if (paginationBar) paginationBar.style.display = 'none';
      if (errorState) {
        errorState.style.display = 'flex';
        const msgEl = document.getElementById('stu-error-message');
        if (msgEl) msgEl.textContent = err.message || 'Unable to retrieve student directory.';
      }
      if (window.Toast) {
        window.Toast.error('Data Load Error', err.message || 'Unable to retrieve student directory.');
      }
    } finally {
      if (tableLoading) tableLoading.style.display = 'none';
    }
  }

  function populateYearFilter(years) {
    const yearSelect = document.getElementById('stu-filter-year');
    if (!yearSelect) return;

    const savedVal = currentYearFilter;
    yearSelect.innerHTML = '<option value="all">All Years</option>';

    years.forEach(yr => {
      const opt = document.createElement('option');
      opt.value = String(yr);
      opt.textContent = String(yr);
      yearSelect.appendChild(opt);
    });

    if (years.map(String).includes(savedVal)) {
      yearSelect.value = savedVal;
    } else {
      yearSelect.value = 'all';
      currentYearFilter = 'all';
    }
  }

  function updateKPICards() {
    const totalEl = document.getElementById('kpi-stu-total');
    const activeEl = document.getElementById('kpi-stu-active');
    const linkedEl = document.getElementById('kpi-stu-linked');
    const enrolledEl = document.getElementById('kpi-stu-enrolled');

    if (totalEl) totalEl.textContent = statsState.total_students;
    if (activeEl) activeEl.textContent = statsState.active_students;
    if (linkedEl) linkedEl.textContent = statsState.linked_accounts;
    if (enrolledEl) enrolledEl.textContent = statsState.enrolled_students;

    // Sync Overview KPI if present
    const overviewKpi = document.getElementById('kpi-students-count');
    const overviewDesc = document.getElementById('kpi-students-desc');
    if (overviewKpi) overviewKpi.textContent = statsState.total_students;
    if (overviewDesc) {
      overviewDesc.textContent = statsState.total_students === 1
        ? '1 student record in master catalog'
        : `${statsState.total_students} registered students in catalog`;
    }
  }

  function updateRecordsBadge() {
    const badge = document.getElementById('stu-records-count-badge');
    if (!badge) return;
    const filteredTotal = paginationState.total;
    const dbTotal = statsState.total_students;
    if (filteredTotal === dbTotal) {
      badge.textContent = `${dbTotal} Student${dbTotal === 1 ? '' : 's'}`;
    } else {
      badge.textContent = `Showing ${filteredTotal} of ${dbTotal} Students`;
    }
  }

  function renderTable() {
    const tableBody = document.getElementById('stu-table-body');
    if (!tableBody) return;

    tableBody.innerHTML = '';
    const fragment = document.createDocumentFragment();

    studentsList.forEach(stu => {
      const tr = document.createElement('tr');
      tr.setAttribute('data-id', stu.student_id);

      const initials = ((stu.first_name?.[0] || '') + (stu.last_name?.[0] || '')).toUpperCase() || 'ST';
      const subParts = [];
      if (stu.gender) subParts.push(escapeHTML(stu.gender));
      const enrCount = parseInt(stu.enrollment_count, 10) || 0;
      subParts.push(`${enrCount} enrollment${enrCount === 1 ? '' : 's'}`);

      tr.innerHTML = `
        <td>
          <span style="font-family: var(--font-mono); font-size: 0.75rem; font-weight: 600; color: var(--color-slate-600);">
            #${escapeHTML(stu.student_id)}
          </span>
        </td>
        <td>
          <span style="font-family: var(--font-mono); font-weight: 700; color: var(--color-primary-700); background: rgba(2,132,199,0.08); padding: 3px 8px; border-radius: var(--radius-sm); border: 1px solid rgba(2,132,199,0.2); font-size: 0.78rem; letter-spacing: 0.02em; white-space: nowrap; display: inline-block;">
            ${escapeHTML(stu.roll_number)}
          </span>
        </td>
        <td>
          <div style="display: flex; align-items: center; gap: var(--space-2);">
            <div class="avatar avatar-sm avatar-student" style="font-size: 0.75rem; font-weight: 700;">
              ${escapeHTML(initials)}
            </div>
            <div>
              <div style="font-weight: 600; color: var(--color-slate-900); font-size: 0.875rem; white-space: nowrap;">
                ${escapeHTML(stu.first_name)} ${escapeHTML(stu.last_name)}
              </div>
              <div style="font-size: 0.72rem; color: var(--color-slate-500); white-space: nowrap;">
                ${subParts.join(' &bull; ')}
              </div>
            </div>
          </div>
        </td>
        <td>
          <span class="cell-ellipsis" title="${escapeHTML(stu.email)}" style="font-size: 0.8125rem; color: var(--color-slate-700);">
            ${escapeHTML(stu.email)}
          </span>
        </td>
        <td>
          <span style="font-size: 0.8125rem; color: var(--color-slate-600); white-space: nowrap;">
            ${escapeHTML(stu.phone || '—')}
          </span>
        </td>
        <td>
          <span style="font-size: 0.8125rem; font-weight: 600; color: var(--color-slate-700);" title="Admitted ${escapeHTML(formatDisplayDate(stu.admission_date))}">
            ${escapeHTML(extractYear(stu.admission_date))}
          </span>
        </td>
        <td>
          ${getStatusBadgeHtml(stu.status)}
        </td>
        <td>
          ${getAccountBadgeHtml(stu)}
        </td>
        <td style="text-align: right;">
          <div style="display: inline-flex; align-items: center; gap: var(--space-1); justify-content: flex-end;">
            <button type="button" class="btn-icon btn-action-view" title="View Student Details &amp; Academics" data-view-student="${stu.student_id}" aria-label="View ${escapeHTML(stu.first_name)} ${escapeHTML(stu.last_name)}">
              <span data-icon="eye" data-width="15" data-height="15"></span>
            </button>
            <button type="button" class="btn-icon btn-action-edit" title="Edit Student Profile" data-edit-student="${stu.student_id}" aria-label="Edit ${escapeHTML(stu.first_name)} ${escapeHTML(stu.last_name)}">
              <span data-icon="edit" data-width="15" data-height="15"></span>
            </button>
            <button type="button" class="btn-icon btn-action-delete text-danger" title="Delete Student Profile" data-delete-student="${stu.student_id}" aria-label="Delete ${escapeHTML(stu.first_name)} ${escapeHTML(stu.last_name)}">
              <span data-icon="trash-2" data-width="15" data-height="15"></span>
            </button>
          </div>
        </td>
      `;

      fragment.appendChild(tr);
    });

    tableBody.appendChild(fragment);

    if (window.Icons && typeof window.Icons.renderAll === 'function') {
      window.Icons.renderAll(tableBody);
    }
  }

  function renderPagination() {
    const summaryEl = document.getElementById('stu-pagination-summary');
    const prevBtn = document.getElementById('stu-prev-page');
    const nextBtn = document.getElementById('stu-next-page');
    const numbersEl = document.getElementById('stu-page-numbers');

    const { total, page, limit, totalPages } = paginationState;
    const startItem = total === 0 ? 0 : (page - 1) * limit + 1;
    const endItem = Math.min(total, page * limit);

    if (summaryEl) {
      summaryEl.textContent = `Showing ${startItem}–${endItem} of ${total} student${total === 1 ? '' : 's'} (Page ${page} of ${totalPages})`;
    }

    if (prevBtn) prevBtn.disabled = page <= 1;
    if (nextBtn) nextBtn.disabled = page >= totalPages;

    if (numbersEl) {
      numbersEl.innerHTML = '';
      const maxButtons = 5;
      let startPage = Math.max(1, page - Math.floor(maxButtons / 2));
      let endPage = Math.min(totalPages, startPage + maxButtons - 1);
      if (endPage - startPage + 1 < maxButtons) {
        startPage = Math.max(1, endPage - maxButtons + 1);
      }

      for (let p = startPage; p <= endPage; p++) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = `pagination-btn${p === page ? ' is-active' : ''}`;
        btn.textContent = String(p);
        btn.setAttribute('aria-label', `Page ${p}`);
        btn.addEventListener('click', () => {
          if (p !== currentPage) {
            currentPage = p;
            loadStudents();
          }
        });
        numbersEl.appendChild(btn);
      }
    }
  }

  // --- Modal 1: Add Student ---

  async function openCreateModal() {
    const modal = document.getElementById('modal-create-student');
    if (!modal) return;

    clearValidationErrors(modal);
    document.getElementById('form-create-student')?.reset();

    // Default admission date to today
    const admInput = document.getElementById('stu-create-admission-date');
    if (admInput) {
      admInput.value = new Date().toISOString().substring(0, 10);
    }

    // Default status to Active
    const statusSelect = document.getElementById('stu-create-status');
    if (statusSelect) statusSelect.value = 'Active';

    // Default linkage mode to profile only
    const modeNone = document.getElementById('stu-create-mode-none');
    if (modeNone) modeNone.checked = true;
    toggleAccountLinkMode('none');

    // Fetch unlinked student user accounts
    try {
      const res = await window.API.get('/api/students/unlinked-users');
      if (res.ok && Array.isArray(res.data?.data)) {
        unlinkedUsersList = res.data.data;
        populateUnlinkedUsersDropdown();
      }
    } catch (e) {
      console.warn('Failed to load unlinked student users:', e);
    }

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    const modalBody = modal.querySelector('.modal-body');
    if (modalBody) modalBody.scrollTop = 0;

    setTimeout(() => {
      document.getElementById('stu-create-roll')?.focus();
    }, 100);
  }

  function populateUnlinkedUsersDropdown() {
    const select = document.getElementById('stu-create-user-id');
    if (!select) return;

    select.innerHTML = '<option value="">Select unlinked student user account...</option>';
    if (unlinkedUsersList.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No unlinked Student user accounts available';
      opt.disabled = true;
      select.appendChild(opt);
      return;
    }

    unlinkedUsersList.forEach(u => {
      const opt = document.createElement('option');
      opt.value = u.user_id;
      opt.textContent = `${u.email} (User ID #${u.user_id})`;
      select.appendChild(opt);
    });
  }

  function toggleAccountLinkMode(mode) {
    const noneBox = document.getElementById('stu-none-group');
    const provBox = document.getElementById('stu-provision-group');
    const linkBox = document.getElementById('stu-link-group');

    if (noneBox) noneBox.style.display = mode === 'none' ? 'flex' : 'none';
    if (provBox) provBox.style.display = mode === 'provision' ? 'block' : 'none';
    if (linkBox) linkBox.style.display = mode === 'link' ? 'block' : 'none';
  }

  function closeCreateModal() {
    const modal = document.getElementById('modal-create-student');
    if (modal) {
      modal.classList.remove('is-open');
      document.body.style.overflow = '';
      clearValidationErrors(modal);
    }
  }

  async function handleCreateStudent() {
    if (isCreating) return;
    const modal = document.getElementById('modal-create-student');
    if (!modal) return;

    clearValidationErrors(modal);

    const rollInput = document.getElementById('stu-create-roll');
    const admInput = document.getElementById('stu-create-admission-date');
    const firstInput = document.getElementById('stu-create-first-name');
    const lastInput = document.getElementById('stu-create-last-name');
    const emailInput = document.getElementById('stu-create-email');
    const phoneInput = document.getElementById('stu-create-phone');
    const dobInput = document.getElementById('stu-create-dob');
    const genderSelect = document.getElementById('stu-create-gender');
    const statusSelect = document.getElementById('stu-create-status');
    const passwordInput = document.getElementById('stu-create-password');
    const userSelect = document.getElementById('stu-create-user-id');
    const submitBtn = document.getElementById('stu-create-submit-btn');

    const mode = document.querySelector('input[name="stu_account_mode"]:checked')?.value || 'none';

    const rollVal = (rollInput?.value || '').trim().toUpperCase();
    const admVal = (admInput?.value || '').trim();
    const firstVal = (firstInput?.value || '').trim();
    const lastVal = (lastInput?.value || '').trim();
    const emailVal = (emailInput?.value || '').trim().toLowerCase();
    const phoneVal = (phoneInput?.value || '').trim();
    const dobVal = (dobInput?.value || '').trim();
    const genderVal = genderSelect?.value || '';
    const statusVal = statusSelect?.value || 'Active';

    let hasError = false;

    if (!rollVal) {
      setFieldError(rollInput, document.getElementById('stu-create-roll-error'), 'PRN / Roll number is required.');
      hasError = true;
    } else if (rollVal.length > 30) {
      setFieldError(rollInput, document.getElementById('stu-create-roll-error'), 'PRN / Roll number cannot exceed 30 characters.');
      hasError = true;
    } else if (!ROLL_REGEX.test(rollVal)) {
      setFieldError(rollInput, document.getElementById('stu-create-roll-error'), 'Only letters, numbers, hyphens, underscores, and slashes are allowed.');
      hasError = true;
    }

    if (!admVal) {
      setFieldError(admInput, document.getElementById('stu-create-admission-date-error'), 'Admission date is required.');
      hasError = true;
    }

    if (!firstVal) {
      setFieldError(firstInput, document.getElementById('stu-create-first-name-error'), 'First name is required.');
      hasError = true;
    } else if (firstVal.length > 50) {
      setFieldError(firstInput, document.getElementById('stu-create-first-name-error'), 'First name cannot exceed 50 characters.');
      hasError = true;
    }

    if (!lastVal) {
      setFieldError(lastInput, document.getElementById('stu-create-last-name-error'), 'Last name is required.');
      hasError = true;
    } else if (lastVal.length > 50) {
      setFieldError(lastInput, document.getElementById('stu-create-last-name-error'), 'Last name cannot exceed 50 characters.');
      hasError = true;
    }

    if (!emailVal) {
      setFieldError(emailInput, document.getElementById('stu-create-email-error'), 'Email address is required.');
      hasError = true;
    } else if (!EMAIL_REGEX.test(emailVal)) {
      setFieldError(emailInput, document.getElementById('stu-create-email-error'), 'Please enter a valid email address.');
      hasError = true;
    } else if (emailVal.length > 100) {
      setFieldError(emailInput, document.getElementById('stu-create-email-error'), 'Email cannot exceed 100 characters.');
      hasError = true;
    }

    if (phoneVal) {
      if (!PHONE_REGEX.test(phoneVal)) {
        setFieldError(phoneInput, document.getElementById('stu-create-phone-error'), 'Please enter a valid phone number (7–20 digits, spaces, +, -, or parentheses).');
        hasError = true;
      }
    }

    const payload = {
      roll_number: rollVal,
      first_name: firstVal,
      last_name: lastVal,
      email: emailVal,
      phone: phoneVal || null,
      date_of_birth: dobVal || null,
      gender: genderVal || null,
      admission_date: admVal,
      status: statusVal
    };

    if (mode === 'provision') {
      payload.provision_user = true;
      const pwdVal = (passwordInput?.value || '').trim();
      if (pwdVal) {
        if (pwdVal.length < 12) {
          setFieldError(passwordInput, document.getElementById('stu-create-password-error'), 'Password must be at least 12 characters.');
          hasError = true;
        } else {
          payload.password = pwdVal;
        }
      }
    } else if (mode === 'link') {
      const uid = userSelect?.value;
      if (!uid) {
        setFieldError(userSelect, document.getElementById('stu-create-user-error'), 'Please select an unlinked Student user account.');
        hasError = true;
      } else {
        payload.user_id = parseInt(uid, 10);
      }
    }

    if (hasError) return;

    try {
      isCreating = true;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span class="status-dot pulsing"></span> Registering...';
      }

      const res = await window.API.post('/api/students', payload);

      if (!res.ok) {
        const errorMsg = res.data?.message || res.message || 'Failed to register student.';
        if (res.status === 409) {
          const lower = errorMsg.toLowerCase();
          if (lower.includes('roll')) {
            setFieldError(rollInput, document.getElementById('stu-create-roll-error'), errorMsg);
          } else if (lower.includes('email') || lower.includes('user')) {
            if (mode === 'link') {
              setFieldError(userSelect, document.getElementById('stu-create-user-error'), errorMsg);
            } else {
              setFieldError(emailInput, document.getElementById('stu-create-email-error'), errorMsg);
            }
          } else {
            window.Toast?.error('Duplicate Conflict', errorMsg);
          }
        } else if (res.status === 400 && Array.isArray(res.data?.errors)) {
          window.Toast?.error('Validation Error', res.data.errors[0] || errorMsg);
        } else {
          window.Toast?.error('Registration Failed', errorMsg);
        }
        return;
      }

      closeCreateModal();
      if (window.Toast) {
        window.Toast.success(
          'Student Registered',
          `Student '${payload.first_name} ${payload.last_name}' (${payload.roll_number}) registered successfully.`
        );
      }
      await loadStudents();
    } catch (err) {
      console.error('Create student error:', err);
      window.Toast?.error('Error', err.message || 'An unexpected error occurred.');
    } finally {
      isCreating = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<span>Register Student</span>';
      }
    }
  }

  // --- Modal 2: Edit Student ---

  async function openEditModal(studentId) {
    const modal = document.getElementById('modal-edit-student');
    if (!modal) return;

    clearValidationErrors(modal);

    let stu = studentsList.find(s => s.student_id === parseInt(studentId, 10));
    if (!stu) {
      try {
        const res = await window.API.get(`/api/students/${studentId}`);
        if (res.ok && res.data?.data) stu = res.data.data;
      } catch (e) {
        console.error('Failed to load student for edit:', e);
      }
    }

    if (!stu) {
      window.Toast?.error('Not Found', 'Student profile could not be retrieved.');
      return;
    }

    document.getElementById('stu-edit-id').value = stu.student_id;
    document.getElementById('stu-edit-student-id-display').value = `#${stu.student_id}`;
    document.getElementById('stu-edit-roll').value = stu.roll_number || '';
    document.getElementById('stu-edit-admission-date').value = formatDateInput(stu.admission_date);
    document.getElementById('stu-edit-first-name').value = stu.first_name || '';
    document.getElementById('stu-edit-last-name').value = stu.last_name || '';
    document.getElementById('stu-edit-email').value = stu.email || '';
    document.getElementById('stu-edit-phone').value = stu.phone || '';
    document.getElementById('stu-edit-dob').value = formatDateInput(stu.date_of_birth);
    document.getElementById('stu-edit-gender').value = stu.gender || '';
    document.getElementById('stu-edit-status').value = stu.status || 'Active';

    const accInfoEl = document.getElementById('stu-edit-account-info');
    const userActiveWrap = document.getElementById('stu-edit-user-active-wrap');
    const userActiveSelect = document.getElementById('stu-edit-user-active');

    if (stu.user_id) {
      if (accInfoEl) {
        accInfoEl.textContent = `User ID #${stu.user_id} (${stu.user_email || stu.email})`;
      }
      if (userActiveWrap) userActiveWrap.style.display = 'flex';
      if (userActiveSelect) {
        userActiveSelect.value = (stu.user_is_active === 1 || stu.user_is_active === true) ? '1' : '0';
      }
    } else {
      if (accInfoEl) {
        accInfoEl.textContent = 'No portal user account linked (managed in Task 7)';
      }
      if (userActiveWrap) userActiveWrap.style.display = 'none';
    }

    toggleEditStatusAuthNote(stu.status || 'Active', Boolean(stu.user_id));

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    const modalBody = modal.querySelector('.modal-body');
    if (modalBody) modalBody.scrollTop = 0;

    setTimeout(() => {
      document.getElementById('stu-edit-first-name')?.focus();
    }, 100);
  }

  function toggleEditStatusAuthNote(statusVal, hasLinkedUser) {
    const noteEl = document.getElementById('stu-edit-status-auth-note');
    if (!noteEl) return;
    noteEl.style.display = (hasLinkedUser && statusVal !== 'Active') ? 'flex' : 'none';
  }

  function closeEditModal() {
    const modal = document.getElementById('modal-edit-student');
    if (modal) {
      modal.classList.remove('is-open');
      document.body.style.overflow = '';
      clearValidationErrors(modal);
    }
  }

  async function handleEditStudent() {
    if (isUpdating) return;
    const modal = document.getElementById('modal-edit-student');
    if (!modal) return;

    clearValidationErrors(modal);

    const studentId = document.getElementById('stu-edit-id')?.value;
    const rollInput = document.getElementById('stu-edit-roll');
    const admInput = document.getElementById('stu-edit-admission-date');
    const firstInput = document.getElementById('stu-edit-first-name');
    const lastInput = document.getElementById('stu-edit-last-name');
    const emailInput = document.getElementById('stu-edit-email');
    const phoneInput = document.getElementById('stu-edit-phone');
    const dobInput = document.getElementById('stu-edit-dob');
    const genderSelect = document.getElementById('stu-edit-gender');
    const statusSelect = document.getElementById('stu-edit-status');
    const userActiveWrap = document.getElementById('stu-edit-user-active-wrap');
    const userActiveSelect = document.getElementById('stu-edit-user-active');
    const submitBtn = document.getElementById('stu-edit-submit-btn');

    const rollVal = (rollInput?.value || '').trim().toUpperCase();
    const admVal = (admInput?.value || '').trim();
    const firstVal = (firstInput?.value || '').trim();
    const lastVal = (lastInput?.value || '').trim();
    const emailVal = (emailInput?.value || '').trim().toLowerCase();
    const phoneVal = (phoneInput?.value || '').trim();
    const dobVal = (dobInput?.value || '').trim();
    const genderVal = genderSelect?.value || '';
    const statusVal = statusSelect?.value || 'Active';

    let hasError = false;

    if (!rollVal) {
      setFieldError(rollInput, document.getElementById('stu-edit-roll-error'), 'PRN / Roll number is required.');
      hasError = true;
    } else if (rollVal.length > 30) {
      setFieldError(rollInput, document.getElementById('stu-edit-roll-error'), 'PRN / Roll number cannot exceed 30 characters.');
      hasError = true;
    } else if (!ROLL_REGEX.test(rollVal)) {
      setFieldError(rollInput, document.getElementById('stu-edit-roll-error'), 'Only letters, numbers, hyphens, underscores, and slashes are allowed.');
      hasError = true;
    }

    if (!admVal) {
      setFieldError(admInput, document.getElementById('stu-edit-admission-date-error'), 'Admission date is required.');
      hasError = true;
    }

    if (!firstVal) {
      setFieldError(firstInput, document.getElementById('stu-edit-first-name-error'), 'First name is required.');
      hasError = true;
    } else if (firstVal.length > 50) {
      setFieldError(firstInput, document.getElementById('stu-edit-first-name-error'), 'First name cannot exceed 50 characters.');
      hasError = true;
    }

    if (!lastVal) {
      setFieldError(lastInput, document.getElementById('stu-edit-last-name-error'), 'Last name is required.');
      hasError = true;
    } else if (lastVal.length > 50) {
      setFieldError(lastInput, document.getElementById('stu-edit-last-name-error'), 'Last name cannot exceed 50 characters.');
      hasError = true;
    }

    if (!emailVal) {
      setFieldError(emailInput, document.getElementById('stu-edit-email-error'), 'Email address is required.');
      hasError = true;
    } else if (!EMAIL_REGEX.test(emailVal)) {
      setFieldError(emailInput, document.getElementById('stu-edit-email-error'), 'Please enter a valid email address.');
      hasError = true;
    }

    if (phoneVal && !PHONE_REGEX.test(phoneVal)) {
      setFieldError(phoneInput, document.getElementById('stu-edit-phone-error'), 'Please enter a valid phone number (7–20 digits).');
      hasError = true;
    }

    if (hasError) return;

    const payload = {
      roll_number: rollVal,
      first_name: firstVal,
      last_name: lastVal,
      email: emailVal,
      phone: phoneVal || null,
      date_of_birth: dobVal || null,
      gender: genderVal || null,
      admission_date: admVal,
      status: statusVal
    };

    if (userActiveWrap && userActiveWrap.style.display !== 'none' && userActiveSelect) {
      payload.user_is_active = userActiveSelect.value === '1';
    }

    try {
      isUpdating = true;
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span class="status-dot pulsing"></span> Saving...';
      }

      const res = await window.API.put(`/api/students/${studentId}`, payload);

      if (!res.ok) {
        const errorMsg = res.data?.message || res.message || 'Failed to update student profile.';
        if (res.status === 409) {
          if (errorMsg.toLowerCase().includes('roll')) {
            setFieldError(rollInput, document.getElementById('stu-edit-roll-error'), errorMsg);
          } else if (errorMsg.toLowerCase().includes('email')) {
            setFieldError(emailInput, document.getElementById('stu-edit-email-error'), errorMsg);
          } else {
            window.Toast?.error('Duplicate Conflict', errorMsg);
          }
        } else {
          window.Toast?.error('Update Failed', errorMsg);
        }
        return;
      }

      closeEditModal();
      if (window.Toast) {
        window.Toast.success(
          'Student Updated',
          `Profile for '${payload.first_name} ${payload.last_name}' saved successfully.`
        );
      }
      await loadStudents();
    } catch (err) {
      console.error('Update student error:', err);
      window.Toast?.error('Error', err.message || 'An unexpected error occurred.');
    } finally {
      isUpdating = false;
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<span>Save Changes</span>';
      }
    }
  }

  // --- Modal 3: Student Details & Academic Summary ---

  async function openDetailsModal(studentId) {
    const modal = document.getElementById('modal-details-student');
    if (!modal) return;

    activeDetailsStudentId = parseInt(studentId, 10);

    const loadingEl = document.getElementById('stu-details-loading');
    const contentEl = document.getElementById('stu-details-content');

    if (loadingEl) loadingEl.style.display = 'flex';
    if (contentEl) contentEl.style.display = 'none';

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    try {
      // Reuse existing student, performance, and attendance APIs in parallel
      const [stuRes, perfRes, attRes] = await Promise.all([
        window.API.get(`/api/students/${studentId}`),
        window.API.get(`/api/performance/student/${studentId}/overall`).catch(() => ({ ok: false })),
        window.API.get(`/api/attendance/analytics/student/${studentId}/overall`).catch(() => ({ ok: false }))
      ]);

      if (!stuRes.ok || !stuRes.data?.data) {
        throw new Error(stuRes.data?.message || 'Failed to retrieve student details.');
      }

      const stu = stuRes.data.data;
      const perfData = perfRes.ok ? perfRes.data : null;
      const attData = attRes.ok ? attRes.data : null;

      const initials = ((stu.first_name?.[0] || '') + (stu.last_name?.[0] || '')).toUpperCase() || 'ST';
      document.getElementById('stu-details-avatar').textContent = initials;
      document.getElementById('stu-details-name').textContent = `${stu.first_name} ${stu.last_name}`;
      document.getElementById('stu-details-id').textContent = `#${stu.student_id}`;
      document.getElementById('stu-details-roll').textContent = stu.roll_number;
      document.getElementById('stu-details-admission').textContent = formatDisplayDate(stu.admission_date);

      const statusBadge = document.getElementById('stu-details-status-badge');
      if (statusBadge) {
        statusBadge.outerHTML = `<span id="stu-details-status-badge">${getStatusBadgeHtml(stu.status)}</span>`;
      }

      const authPillWrap = document.getElementById('stu-details-auth-pill-wrap');
      if (authPillWrap) {
        authPillWrap.innerHTML = getAccountBadgeHtml(stu);
      }

      const emailEl = document.getElementById('stu-details-email');
      if (emailEl) {
        emailEl.textContent = stu.email || '—';
        emailEl.title = stu.email || '';
      }
      document.getElementById('stu-details-phone').textContent = stu.phone || '—';
      document.getElementById('stu-details-gender').textContent = stu.gender || 'Not specified';
      document.getElementById('stu-details-dob').textContent = formatDisplayDate(stu.date_of_birth);
      document.getElementById('stu-details-user-id').textContent = stu.user_id
        ? `#${stu.user_id} (${stu.user_is_active ? 'Active' : 'Disabled'})`
        : 'Not Linked';
      document.getElementById('stu-details-last-login').textContent = stu.last_login
        ? new Date(stu.last_login).toLocaleString()
        : (stu.user_id ? 'Never logged in' : '—');

      // Academic Summary
      const enrollments = Array.isArray(stu.enrollments) ? stu.enrollments : [];
      const subjects = Array.isArray(stu.subject_enrollments) ? stu.subject_enrollments : [];

      const perfSummary = perfData?.summary || stu.performance_summary || {};
      const attSummary = attData?.overall_summary || stu.attendance_summary || {};

      const totalAssessments = parseInt(perfSummary.total_assessments_taken ?? perfSummary.total_assessments ?? 0, 10) || 0;
      const totalSessions = parseInt(attSummary.total_records_marked ?? attSummary.total_sessions ?? 0, 10) || 0;

      const noAcademicsEl = document.getElementById('stu-details-no-academics');
      const academicsBodyEl = document.getElementById('stu-details-academics-body');

      if (enrollments.length === 0 && totalAssessments === 0 && totalSessions === 0) {
        if (noAcademicsEl) noAcademicsEl.style.display = 'flex';
        if (academicsBodyEl) academicsBodyEl.style.display = 'none';
      } else {
        if (noAcademicsEl) noAcademicsEl.style.display = 'none';
        if (academicsBodyEl) academicsBodyEl.style.display = 'block';

        // Enrollment KPI
        document.getElementById('stu-details-enr-count').textContent = String(enrollments.length);
        document.getElementById('stu-details-sub-count-sub').textContent = `${subjects.length} offered subject${subjects.length === 1 ? '' : 's'}`;

        // Performance KPI (from /api/performance/student/:id/overall)
        const perfPctEl = document.getElementById('stu-details-perf-pct');
        const perfSubEl = document.getElementById('stu-details-perf-sub');
        const perfBarWrap = document.getElementById('stu-details-perf-bar-wrap');
        const perfBar = document.getElementById('stu-details-perf-bar');

        if (totalAssessments > 0 && perfSummary.overall_percentage !== null && perfSummary.overall_percentage !== undefined) {
          const pct = parseFloat(perfSummary.overall_percentage);
          perfPctEl.textContent = `${pct.toFixed(2)}%`;
          const classification = perfSummary.classification ? ` • ${perfSummary.classification}` : '';
          perfSubEl.textContent = `${totalAssessments} assessment${totalAssessments === 1 ? '' : 's'}${classification}`;
          if (perfBarWrap && perfBar) {
            perfBarWrap.style.display = 'block';
            perfBar.style.width = `${Math.min(100, Math.max(0, pct))}%`;
          }
        } else {
          perfPctEl.textContent = '—';
          perfSubEl.textContent = 'No assessments evaluated yet';
          if (perfBarWrap) perfBarWrap.style.display = 'none';
        }

        // Attendance KPI (from /api/attendance/analytics/student/:id/overall)
        const attPctEl = document.getElementById('stu-details-att-pct');
        const attSubEl = document.getElementById('stu-details-att-sub');
        const attBarWrap = document.getElementById('stu-details-att-bar-wrap');
        const attBar = document.getElementById('stu-details-att-bar');

        if (totalSessions > 0 && attSummary.attendance_percentage !== null && attSummary.attendance_percentage !== undefined) {
          const attPct = parseFloat(attSummary.attendance_percentage);
          attPctEl.textContent = `${attPct.toFixed(2)}%`;
          attPctEl.style.color = attPct >= 75 ? 'var(--color-success-text)' : 'var(--color-danger)';
          const elig = attSummary.eligibility_status ? ` • ${attSummary.eligibility_status}` : '';
          attSubEl.textContent = `${totalSessions} session${totalSessions === 1 ? '' : 's'} marked${elig}`;
          if (attBarWrap && attBar) {
            attBarWrap.style.display = 'block';
            attBar.style.width = `${Math.min(100, Math.max(0, attPct))}%`;
            attBar.style.backgroundColor = attPct >= 75 ? 'var(--color-success)' : 'var(--color-danger)';
          }
        } else {
          attPctEl.textContent = '—';
          attPctEl.style.color = 'var(--color-slate-700)';
          attSubEl.textContent = totalSessions > 0 ? `${totalSessions} excused session(s)` : 'No sessions recorded yet';
          if (attBarWrap) attBarWrap.style.display = 'none';
        }

        // Render Enrollments Table
        document.getElementById('stu-details-enrollments-badge').textContent = `${enrollments.length} Semester${enrollments.length === 1 ? '' : 's'}`;
        const enrTbody = document.getElementById('stu-details-enrollments-tbody');
        if (enrTbody) {
          enrTbody.innerHTML = '';
          enrollments.forEach(enr => {
            const row = document.createElement('tr');
            const badgeClass = enr.enrollment_status === 'Completed'
              ? 'badge-success'
              : (enr.enrollment_status === 'Dropped' ? 'badge-danger' : 'badge-info');
            row.innerHTML = `
              <td><strong>${escapeHTML(enr.year_name)}</strong></td>
              <td>${escapeHTML(enr.term_name)} (Sem ${escapeHTML(enr.semester_number)})</td>
              <td>${escapeHTML(formatDisplayDate(enr.enrollment_date))}</td>
              <td><span class="badge ${badgeClass}" style="font-size: 0.6875rem;">${escapeHTML(enr.enrollment_status)}</span></td>
            `;
            enrTbody.appendChild(row);
          });
        }

        // Render Subject Offerings Table
        const subSection = document.getElementById('stu-details-subjects-section');
        const subBadge = document.getElementById('stu-details-subjects-badge');
        const subTbody = document.getElementById('stu-details-subjects-tbody');
        if (subjects.length > 0 && subSection && subTbody) {
          subSection.style.display = 'block';
          if (subBadge) subBadge.textContent = `${subjects.length} Subject${subjects.length === 1 ? '' : 's'}`;
          subTbody.innerHTML = '';
          subjects.forEach(sub => {
            const row = document.createElement('tr');
            row.innerHTML = `
              <td><span class="badge badge-neutral" style="font-size: 0.7rem;">${escapeHTML(sub.term_name)}</span></td>
              <td><span style="font-family: var(--font-mono); font-weight: 700; color: var(--color-primary-700); white-space: nowrap;">${escapeHTML(sub.subject_code)}</span></td>
              <td><span style="font-weight: 600; color: var(--color-slate-900);">${escapeHTML(sub.subject_name)}</span></td>
              <td>${parseFloat(sub.credits || 0).toFixed(1)}</td>
              <td style="white-space: nowrap;">${escapeHTML(sub.instructor_name || 'TBA')}</td>
            `;
            subTbody.appendChild(row);
          });
        } else if (subSection) {
          subSection.style.display = 'none';
        }
      }

      if (loadingEl) loadingEl.style.display = 'none';
      if (contentEl) contentEl.style.display = 'block';

      if (window.Icons && typeof window.Icons.renderAll === 'function') {
        window.Icons.renderAll(modal);
      }
    } catch (err) {
      console.error('Student details error:', err);
      if (loadingEl) loadingEl.style.display = 'none';
      window.Toast?.error('Error', err.message || 'Failed to load student details.');
      closeDetailsModal();
    }
  }

  function closeDetailsModal() {
    const modal = document.getElementById('modal-details-student');
    if (modal) {
      modal.classList.remove('is-open');
      document.body.style.overflow = '';
    }
  }

  // --- Modal 4: Safe Student Deletion ---

  async function openDeleteModal(studentId) {
    const modal = document.getElementById('modal-delete-student');
    if (!modal) return;

    const stu = studentsList.find(s => s.student_id === parseInt(studentId, 10));
    if (!stu) {
      window.Toast?.error('Not Found', 'Student profile could not be found.');
      return;
    }

    document.getElementById('stu-delete-id').value = stu.student_id;
    document.getElementById('stu-delete-name').textContent = `${stu.first_name} ${stu.last_name}`;
    document.getElementById('stu-delete-roll').textContent = stu.roll_number;
    document.getElementById('stu-delete-id-badge').textContent = `#${stu.student_id}`;

    const checkingBox = document.getElementById('stu-delete-checking');
    const blockedBox = document.getElementById('stu-delete-blocked-box');
    const normalWarning = document.getElementById('stu-delete-normal-warning');
    const errorNotice = document.getElementById('stu-delete-error-notice');
    const confirmBtn = document.getElementById('stu-delete-confirm-btn');
    const deactivateBtn = document.getElementById('btn-stu-deactivate-instead');

    if (errorNotice) {
      errorNotice.style.display = 'none';
      errorNotice.textContent = '';
    }
    if (blockedBox) blockedBox.style.display = 'none';
    if (normalWarning) normalWarning.style.display = 'none';
    if (deactivateBtn) deactivateBtn.style.display = 'none';
    if (confirmBtn) {
      confirmBtn.style.display = 'none';
      confirmBtn.disabled = true;
    }
    if (checkingBox) checkingBox.style.display = 'flex';

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    if (window.Icons && typeof window.Icons.renderAll === 'function') {
      window.Icons.renderAll(modal);
    }

    // Query authoritative dependency counts (enrollments, marks, attendance)
    let deps = {
      enrollments: parseInt(stu.enrollment_count, 10) || 0,
      marks: 0,
      attendance_records: 0
    };

    try {
      const res = await window.API.get(`/api/students/${stu.student_id}`);
      if (res.ok && res.data?.data?.dependency_counts) {
        deps = res.data.data.dependency_counts;
      }
    } catch (e) {
      console.warn('Dependency check fallback:', e);
    } finally {
      if (checkingBox) checkingBox.style.display = 'none';
    }

    const hasDependencies = (deps.enrollments > 0 || deps.marks > 0 || deps.attendance_records > 0);

    if (hasDependencies) {
      const items = [];
      if (deps.enrollments > 0) items.push(`<strong>${deps.enrollments}</strong> semester enrollment(s)`);
      if (deps.marks > 0) items.push(`<strong>${deps.marks}</strong> assessment mark record(s)`);
      if (deps.attendance_records > 0) items.push(`<strong>${deps.attendance_records}</strong> attendance record(s)`);

      if (blockedBox) {
        blockedBox.style.display = 'flex';
        blockedBox.innerHTML = `
          <span data-icon="alert-triangle" data-width="18" data-height="18" style="flex-shrink: 0; margin-top: 2px;"></span>
          <div>
            <strong>Deletion Blocked to Preserve Academic Integrity:</strong><br>
            This student has ${items.join(', ')}. Academic history cannot be deleted or cascade-removed.<br>
            <span style="display: inline-block; margin-top: 4px;">Recommendation: Set the student's academic status to <strong>Inactive</strong> instead.</span>
          </div>
        `;
      }
      if (deactivateBtn && stu.status !== 'Inactive') {
        deactivateBtn.style.display = 'inline-flex';
        deactivateBtn.disabled = false;
      }
      if (confirmBtn) confirmBtn.style.display = 'none';
    } else {
      if (normalWarning) normalWarning.style.display = 'flex';
      if (confirmBtn) {
        confirmBtn.style.display = 'inline-flex';
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = '<span>Delete Student Profile</span>';
      }
    }

    if (window.Icons && typeof window.Icons.renderAll === 'function') {
      window.Icons.renderAll(modal);
    }
  }

  function closeDeleteModal() {
    const modal = document.getElementById('modal-delete-student');
    if (modal) {
      modal.classList.remove('is-open');
      document.body.style.overflow = '';
    }
  }

  async function handleDeactivateInstead() {
    const studentId = document.getElementById('stu-delete-id')?.value;
    const deactivateBtn = document.getElementById('btn-stu-deactivate-instead');
    if (!studentId) return;

    try {
      if (deactivateBtn) {
        deactivateBtn.disabled = true;
        deactivateBtn.innerHTML = '<span class="status-dot pulsing"></span> Deactivating...';
      }

      const res = await window.API.put(`/api/students/${studentId}`, { status: 'Inactive' });
      if (!res.ok) {
        throw new Error(res.data?.message || 'Failed to deactivate student.');
      }

      closeDeleteModal();
      window.Toast?.success('Student Deactivated', 'Academic history preserved and student status set to Inactive.');
      await loadStudents();
    } catch (err) {
      window.Toast?.error('Action Failed', err.message || 'Unable to deactivate student.');
    } finally {
      if (deactivateBtn) {
        deactivateBtn.disabled = false;
        deactivateBtn.innerHTML = '<span>Deactivate Instead</span>';
      }
    }
  }

  async function handleDeleteStudent() {
    if (isDeleting) return;
    const studentId = document.getElementById('stu-delete-id')?.value;
    const confirmBtn = document.getElementById('stu-delete-confirm-btn');
    const errorNotice = document.getElementById('stu-delete-error-notice');
    const deactivateBtn = document.getElementById('btn-stu-deactivate-instead');

    if (!studentId) return;

    try {
      isDeleting = true;
      if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.innerHTML = '<span class="status-dot pulsing"></span> Deleting...';
      }

      const res = await window.API.delete(`/api/students/${studentId}`);

      if (!res.ok) {
        const errorMsg = res.data?.message || 'Failed to delete student.';
        if (errorNotice) {
          errorNotice.style.display = 'flex';
          errorNotice.textContent = errorMsg;
        }
        if (res.status === 409 && deactivateBtn) {
          deactivateBtn.style.display = 'inline-flex';
        }
        return;
      }

      closeDeleteModal();
      window.Toast?.success(
        'Student Profile Deleted',
        'Student profile deleted successfully. Any linked user authentication account has been preserved.'
      );
      await loadStudents();
    } catch (err) {
      console.error('Delete student error:', err);
      if (errorNotice) {
        errorNotice.style.display = 'flex';
        errorNotice.textContent = err.message || 'An unexpected error occurred.';
      }
    } finally {
      isDeleting = false;
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = '<span>Delete Student Profile</span>';
      }
    }
  }

  // --- Event Bindings ---

  function bindEvents() {
    // 1. Search with debounce
    const searchInput = document.getElementById('stu-search-input');
    if (searchInput) {
      let debounceTimeout;
      searchInput.addEventListener('input', (e) => {
        clearTimeout(debounceTimeout);
        debounceTimeout = setTimeout(() => {
          currentSearchQuery = (e.target.value || '').trim();
          currentPage = 1;
          loadStudents();
        }, 220);
      });
    }

    // 2. Filters
    const statusFilter = document.getElementById('stu-filter-status');
    if (statusFilter) {
      statusFilter.addEventListener('change', (e) => {
        currentStatusFilter = e.target.value;
        currentPage = 1;
        loadStudents();
      });
    }

    const accountFilter = document.getElementById('stu-filter-account');
    if (accountFilter) {
      accountFilter.addEventListener('change', (e) => {
        currentAccountFilter = e.target.value;
        currentPage = 1;
        loadStudents();
      });
    }

    const yearFilter = document.getElementById('stu-filter-year');
    if (yearFilter) {
      yearFilter.addEventListener('change', (e) => {
        currentYearFilter = e.target.value;
        currentPage = 1;
        loadStudents();
      });
    }

    const genderFilter = document.getElementById('stu-filter-gender');
    if (genderFilter) {
      genderFilter.addEventListener('change', (e) => {
        currentGenderFilter = e.target.value;
        currentPage = 1;
        loadStudents();
      });
    }

    const sortSelect = document.getElementById('stu-sort-select');
    if (sortSelect) {
      sortSelect.addEventListener('change', (e) => {
        currentSort = e.target.value;
        currentPage = 1;
        loadStudents();
      });
    }

    const pageSizeSelect = document.getElementById('stu-page-size-select');
    if (pageSizeSelect) {
      pageSizeSelect.addEventListener('change', (e) => {
        currentLimit = parseInt(e.target.value, 10) || 50;
        currentPage = 1;
        loadStudents();
      });
    }

    const prevBtn = document.getElementById('stu-prev-page');
    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        if (currentPage > 1) {
          currentPage -= 1;
          loadStudents();
        }
      });
    }

    const nextBtn = document.getElementById('stu-next-page');
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        if (currentPage < paginationState.totalPages) {
          currentPage += 1;
          loadStudents();
        }
      });
    }

    function resetAllFilters() {
      currentSearchQuery = '';
      currentStatusFilter = 'all';
      currentAccountFilter = 'all';
      currentYearFilter = 'all';
      currentGenderFilter = 'all';
      currentSort = 'roll-asc';
      currentPage = 1;

      if (searchInput) searchInput.value = '';
      if (statusFilter) statusFilter.value = 'all';
      if (accountFilter) accountFilter.value = 'all';
      if (yearFilter) yearFilter.value = 'all';
      if (genderFilter) genderFilter.value = 'all';
      if (sortSelect) sortSelect.value = 'roll-asc';

      loadStudents();
    }

    document.getElementById('btn-stu-reset-filters')?.addEventListener('click', resetAllFilters);
    document.getElementById('btn-stu-clear-filters')?.addEventListener('click', resetAllFilters);
    document.getElementById('btn-stu-retry')?.addEventListener('click', loadStudents);

    // 3. Table Row Action Delegation
    const tableBody = document.getElementById('stu-table-body');
    if (tableBody) {
      tableBody.addEventListener('click', (e) => {
        const viewBtn = e.target.closest('[data-view-student]');
        const editBtn = e.target.closest('[data-edit-student]');
        const deleteBtn = e.target.closest('[data-delete-student]');

        if (viewBtn) {
          e.preventDefault();
          openDetailsModal(viewBtn.getAttribute('data-view-student'));
        } else if (editBtn) {
          e.preventDefault();
          openEditModal(editBtn.getAttribute('data-edit-student'));
        } else if (deleteBtn) {
          e.preventDefault();
          openDeleteModal(deleteBtn.getAttribute('data-delete-student'));
        }
      });
    }

    // 4. Create Modal Triggers & Submit
    document.querySelectorAll('[data-open-modal="modal-create-student"]').forEach(btn => {
      btn.addEventListener('click', openCreateModal);
    });
    document.getElementById('btn-create-stu-empty-state')?.addEventListener('click', openCreateModal);

    document.querySelectorAll('input[name="stu_account_mode"]').forEach(radio => {
      radio.addEventListener('change', (e) => toggleAccountLinkMode(e.target.value));
    });

    document.getElementById('stu-create-submit-btn')?.addEventListener('click', handleCreateStudent);
    document.getElementById('form-create-student')?.addEventListener('submit', (e) => {
      e.preventDefault();
      handleCreateStudent();
    });

    // 5. Edit Modal Triggers & Submit
    document.getElementById('stu-edit-status')?.addEventListener('change', (e) => {
      const hasLinked = document.getElementById('stu-edit-user-active-wrap')?.style.display !== 'none';
      toggleEditStatusAuthNote(e.target.value, hasLinked);
    });

    document.getElementById('stu-edit-submit-btn')?.addEventListener('click', handleEditStudent);
    document.getElementById('form-edit-student')?.addEventListener('submit', (e) => {
      e.preventDefault();
      handleEditStudent();
    });

    // 6. Details Modal -> Edit shortcut
    document.getElementById('btn-stu-details-edit')?.addEventListener('click', () => {
      const targetId = activeDetailsStudentId;
      closeDetailsModal();
      if (targetId) openEditModal(targetId);
    });

    // 7. Delete & Deactivate Actions
    document.getElementById('stu-delete-confirm-btn')?.addEventListener('click', handleDeleteStudent);
    document.getElementById('btn-stu-deactivate-instead')?.addEventListener('click', handleDeactivateInstead);

    // 8. Close Modal Buttons
    document.querySelectorAll('[data-close-modal="modal-create-student"]').forEach(btn => {
      btn.addEventListener('click', closeCreateModal);
    });
    document.querySelectorAll('[data-close-modal="modal-edit-student"]').forEach(btn => {
      btn.addEventListener('click', closeEditModal);
    });
    document.querySelectorAll('[data-close-modal="modal-details-student"]').forEach(btn => {
      btn.addEventListener('click', closeDetailsModal);
    });
    document.querySelectorAll('[data-close-modal="modal-delete-student"]').forEach(btn => {
      btn.addEventListener('click', closeDeleteModal);
    });

    // 9. Backdrop & Escape Closing
    ['modal-create-student', 'modal-edit-student', 'modal-details-student', 'modal-delete-student'].forEach(id => {
      const modal = document.getElementById(id);
      if (modal) {
        modal.addEventListener('click', (e) => {
          if (e.target === modal) {
            modal.classList.remove('is-open');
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
    loadStudents();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.Students = {
    init,
    reload: loadStudents,
    getStudents: () => studentsList,
    openCreateModal,
    openEditModal,
    openDetailsModal,
    openDeleteModal,
    setPage: (p) => { currentPage = Math.max(1, parseInt(p, 10) || 1); loadStudents(); }
  };
})();
