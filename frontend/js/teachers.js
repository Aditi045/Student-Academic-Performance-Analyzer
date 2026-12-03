/**
 * Teacher Management Module
 * Student Academic Performance Analyzer - Admin Console
 *
 * Capabilities:
 * - Load and render faculty profiles from GET /api/teachers
 * - Relational offering count (offering_count) from semester_subjects join
 * - Real-time client search (by teacher code, name, department, email, phone)
 * - Multi-criteria filtering (by department, account status, offering usage)
 * - Sorting by code, name, department, and offering count
 * - Summary KPI cards (Total Faculty, Active Accounts, Departments, In Offerings)
 * - Dynamic department dropdown aggregation from live database records
 * - Register Faculty modal with dual linkage options:
 *     * Option A: Provision new secure user account (with email & optional password)
 *     * Option B: Link existing unlinked Teacher user account from GET /api/teachers/unlinked-users
 *     * Strict validation: Code (uppercase, unique), Name, Department, Phone format
 * - Edit Faculty modal with pre-filled inputs, status toggle, and conflict prevention
 * - Teacher Details modal with full profile, account metadata, and assigned course offerings
 * - Safe Delete modal with Foreign-Key RESTRICT protection (HTTP 409):
 *     * Application referential integrity check: blocks deletion if assigned to semester offerings
 *     * Preserves linked authentication user accounts upon profile deletion
 * - Full XSS prevention via safe DOM construction
 */

(function () {
  'use strict';

  let teachersList = [];
  let unlinkedUsersList = [];
  let currentSearchQuery = '';
  let currentDeptFilter = 'all';
  let currentStatusFilter = 'all';
  let currentUsageFilter = 'all';
  let currentSort = 'code-asc';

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

  function clearValidationErrors(modalEl) {
    if (!modalEl) return;
    modalEl.querySelectorAll('.form-error-msg').forEach(el => el.textContent = '');
    modalEl.querySelectorAll('.form-input, .table-filter-select').forEach(el => el.classList.remove('is-invalid'));
  }

  function setFieldError(inputEl, errorEl, message) {
    if (inputEl) inputEl.classList.add('is-invalid');
    if (errorEl) errorEl.textContent = message;
  }

  // --- API Data Fetching ---

  /**
   * Loads all teachers from backend
   */
  async function loadTeachers() {
    const tableLoading = document.getElementById('tch-table-loading');
    const tableCard = document.getElementById('tch-table-card');
    const emptyState = document.getElementById('tch-empty-state');
    const noResultsState = document.getElementById('tch-no-results-state');

    try {
      if (tableLoading) tableLoading.style.display = 'flex';

      const res = await window.API.get('/api/teachers');

      if (!res.ok || !res.data || !Array.isArray(res.data.data)) {
        throw new Error(res.data?.message || 'Failed to fetch teachers from database.');
      }

      teachersList = res.data.data;

      // Update Department Filter options dynamically
      populateDepartmentFilter();

      // Update Top Summary KPI Cards
      updateKPICards();

      if (teachersList.length === 0) {
        if (tableCard) tableCard.style.display = 'none';
        if (emptyState) emptyState.style.display = 'block';
        if (noResultsState) noResultsState.style.display = 'none';
      } else {
        if (emptyState) emptyState.style.display = 'none';
        if (tableCard) tableCard.style.display = 'block';
        filterAndRender();
      }
    } catch (err) {
      console.error('Failed to load teachers:', err);
      if (window.Toast) {
        window.Toast.error('Data Load Error', err.message || 'Unable to retrieve faculty directory.');
      }
    } finally {
      if (tableLoading) tableLoading.style.display = 'none';
    }
  }

  /**
   * Aggregates distinct departments to populate the department filter dropdown
   */
  function populateDepartmentFilter() {
    const deptSelect = document.getElementById('tch-filter-dept');
    if (!deptSelect) return;

    const savedVal = deptSelect.value;
    const departments = Array.from(new Set(
      teachersList
        .map(t => (t.department || '').trim())
        .filter(Boolean)
    )).sort();

    // Preserve the first "All Departments" option
    deptSelect.innerHTML = '<option value="all">All Departments</option>';

    departments.forEach(dept => {
      const opt = document.createElement('option');
      opt.value = dept;
      opt.textContent = dept;
      deptSelect.appendChild(opt);
    });

    if (departments.includes(savedVal)) {
      deptSelect.value = savedVal;
    } else {
      deptSelect.value = 'all';
      currentDeptFilter = 'all';
    }
  }

  /**
   * Updates Top Metric Summary KPI Cards
   */
  function updateKPICards() {
    const totalEl = document.getElementById('kpi-tch-total');
    const activeEl = document.getElementById('kpi-tch-active');
    const deptsEl = document.getElementById('kpi-tch-depts');
    const assignedEl = document.getElementById('kpi-tch-assigned');

    const totalCount = teachersList.length;
    const activeCount = teachersList.filter(t => t.is_active === 1 || t.is_active === true).length;
    const distinctDepts = new Set(teachersList.map(t => (t.department || '').trim()).filter(Boolean)).size;
    const assignedCount = teachersList.filter(t => (parseInt(t.offering_count, 10) || 0) > 0).length;

    if (totalEl) totalEl.textContent = totalCount;
    if (activeEl) activeEl.textContent = activeCount;
    if (deptsEl) deptsEl.textContent = distinctDepts;
    if (assignedEl) assignedEl.textContent = assignedCount;

    // Also update Overview KPI if present
    const overviewKpi = document.getElementById('kpi-teachers-count');
    const overviewDesc = document.getElementById('kpi-teachers-desc');
    if (overviewKpi) overviewKpi.textContent = totalCount;
    if (overviewDesc) {
      overviewDesc.textContent = totalCount === 1 ? '1 faculty member in directory' : `${totalCount} faculty members in directory`;
    }
  }

  /**
   * Applies client search, department filter, status filter, usage filter, sorting and renders rows
   */
  function filterAndRender() {
    const tableBody = document.getElementById('tch-table-body');
    const recordsBadge = document.getElementById('tch-records-count-badge');
    const noResultsState = document.getElementById('tch-no-results-state');

    if (!tableBody) return;

    let filtered = teachersList.filter(t => {
      // 1. Search Query
      if (currentSearchQuery) {
        const q = currentSearchQuery.toLowerCase();
        const code = (t.teacher_code || '').toLowerCase();
        const first = (t.first_name || '').toLowerCase();
        const last = (t.last_name || '').toLowerCase();
        const fullName = `${first} ${last}`;
        const dept = (t.department || '').toLowerCase();
        const email = (t.email || '').toLowerCase();
        const phone = (t.phone || '').toLowerCase();
        const desig = (t.designation || '').toLowerCase();
        if (
          !code.includes(q) &&
          !first.includes(q) &&
          !last.includes(q) &&
          !fullName.includes(q) &&
          !dept.includes(q) &&
          !email.includes(q) &&
          !phone.includes(q) &&
          !desig.includes(q)
        ) {
          return false;
        }
      }

      // 2. Department Filter
      if (currentDeptFilter !== 'all') {
        if ((t.department || '').trim() !== currentDeptFilter) {
          return false;
        }
      }

      // 3. Status Filter (active / inactive)
      if (currentStatusFilter !== 'all') {
        const isActive = t.is_active === 1 || t.is_active === true;
        if (currentStatusFilter === 'active' && !isActive) return false;
        if (currentStatusFilter === 'inactive' && isActive) return false;
      }

      // 4. Usage in Offerings Filter
      if (currentUsageFilter !== 'all') {
        const offCount = parseInt(t.offering_count, 10) || 0;
        if (currentUsageFilter === 'assigned' && offCount === 0) return false;
        if (currentUsageFilter === 'unassigned' && offCount > 0) return false;
      }

      return true;
    });

    // 5. Sorting
    filtered.sort((a, b) => {
      if (currentSort === 'code-asc') {
        return (a.teacher_code || '').localeCompare(b.teacher_code || '');
      } else if (currentSort === 'code-desc') {
        return (b.teacher_code || '').localeCompare(a.teacher_code || '');
      } else if (currentSort === 'name-asc') {
        const nameA = `${a.first_name || ''} ${a.last_name || ''}`.trim();
        const nameB = `${b.first_name || ''} ${b.last_name || ''}`.trim();
        return nameA.localeCompare(nameB);
      } else if (currentSort === 'name-desc') {
        const nameA = `${a.first_name || ''} ${a.last_name || ''}`.trim();
        const nameB = `${b.first_name || ''} ${b.last_name || ''}`.trim();
        return nameB.localeCompare(nameA);
      } else if (currentSort === 'dept-asc') {
        return (a.department || '').localeCompare(b.department || '');
      } else if (currentSort === 'offerings-desc') {
        return (parseInt(b.offering_count, 10) || 0) - (parseInt(a.offering_count, 10) || 0);
      } else if (currentSort === 'offerings-asc') {
        return (parseInt(a.offering_count, 10) || 0) - (parseInt(b.offering_count, 10) || 0);
      }
      return 0;
    });

    // Update Records Count Badge
    if (recordsBadge) {
      if (filtered.length === teachersList.length) {
        recordsBadge.textContent = `${filtered.length} Faculty Member${filtered.length === 1 ? '' : 's'}`;
      } else {
        recordsBadge.textContent = `Showing ${filtered.length} of ${teachersList.length} Faculty Members`;
      }
    }

    // Toggle No Search Results State
    if (filtered.length === 0 && teachersList.length > 0) {
      tableBody.innerHTML = '';
      if (noResultsState) noResultsState.style.display = 'block';
      return;
    } else {
      if (noResultsState) noResultsState.style.display = 'none';
    }

    // Render Table Rows Safely
    tableBody.innerHTML = '';
    const fragment = document.createDocumentFragment();

    filtered.forEach(tch => {
      const tr = document.createElement('tr');
      tr.setAttribute('data-id', tch.teacher_id);

      const offCount = parseInt(tch.offering_count, 10) || 0;
      const isActive = tch.is_active === 1 || tch.is_active === true;
      const initials = ((tch.first_name?.[0] || '') + (tch.last_name?.[0] || '')).toUpperCase() || 'FA';

      // Usage badge
      let usageBadgeHtml;
      if (offCount > 0) {
        usageBadgeHtml = `<span class="badge badge-success" title="Assigned to ${offCount} semester course offering(s)">
          <span class="status-dot"></span>
          ${offCount} Offering${offCount > 1 ? 's' : ''}
        </span>`;
      } else {
        usageBadgeHtml = `<span class="badge badge-neutral" title="No course offerings assigned currently">
          <span class="status-dot status-dot-neutral"></span>
          None
        </span>`;
      }

      // Status badge
      const statusBadgeHtml = isActive
        ? `<span class="badge badge-success"><span class="status-dot"></span>Active</span>`
        : `<span class="badge badge-neutral"><span class="status-dot status-dot-neutral"></span>Inactive</span>`;

      tr.innerHTML = `
        <td>
          <span style="font-family: var(--font-mono); font-weight: 700; color: var(--color-primary-700); background: rgba(37,99,235,0.08); padding: 3px 8px; border-radius: var(--radius-sm); border: 1px solid rgba(37,99,235,0.18); font-size: 0.8125rem; letter-spacing: 0.02em;">
            ${escapeHTML(tch.teacher_code)}
          </span>
        </td>
        <td>
          <div style="display: flex; align-items: center; gap: var(--space-2);">
            <div class="avatar avatar-sm avatar-teacher" style="font-size: 0.75rem; font-weight: 700;">
              ${escapeHTML(initials)}
            </div>
            <div>
              <div style="font-weight: 600; color: var(--color-slate-900); font-size: 0.875rem;">
                ${escapeHTML(tch.first_name)} ${escapeHTML(tch.last_name)}
              </div>
              <div style="font-size: 0.75rem; color: var(--color-slate-500);">
                ${escapeHTML(tch.designation || 'Faculty Member')}
              </div>
            </div>
          </div>
        </td>
        <td>
          <span class="badge badge-neutral" style="font-size: 0.75rem; font-weight: 500;">
            ${escapeHTML(tch.department)}
          </span>
        </td>
        <td>
          <span style="font-size: 0.8125rem; color: var(--color-slate-700);">
            ${escapeHTML(tch.email)}
          </span>
        </td>
        <td>
          <span style="font-size: 0.8125rem; color: var(--color-slate-600);">
            ${escapeHTML(tch.phone || '—')}
          </span>
        </td>
        <td>
          ${usageBadgeHtml}
        </td>
        <td>
          ${statusBadgeHtml}
        </td>
        <td style="text-align: right;">
          <div style="display: inline-flex; align-items: center; gap: var(--space-1); justify-content: flex-end;">
            <button type="button" class="btn-icon btn-action-view" title="View Faculty Profile &amp; Offerings" data-view-teacher="${tch.teacher_id}" aria-label="View ${escapeHTML(tch.first_name)} ${escapeHTML(tch.last_name)}">
              <span data-icon="eye" data-width="15" data-height="15"></span>
            </button>
            <button type="button" class="btn-icon btn-action-edit" title="Edit Faculty Details" data-edit-teacher="${tch.teacher_id}" aria-label="Edit ${escapeHTML(tch.first_name)} ${escapeHTML(tch.last_name)}">
              <span data-icon="edit" data-width="15" data-height="15"></span>
            </button>
            <button type="button" class="btn-icon btn-action-delete text-danger" title="Delete Faculty Profile" data-delete-teacher="${tch.teacher_id}" aria-label="Delete ${escapeHTML(tch.first_name)} ${escapeHTML(tch.last_name)}">
              <span data-icon="trash-2" data-width="15" data-height="15"></span>
            </button>
          </div>
        </td>
      `;

      fragment.appendChild(tr);
    });

    tableBody.appendChild(fragment);

    // Re-render SVG icons in table rows
    if (window.Icons && typeof window.Icons.renderAll === 'function') {
      window.Icons.renderAll(tableBody);
    }
  }

  // --- Modal 1: Register New Faculty ---

  async function openCreateModal() {
    const modal = document.getElementById('modal-create-teacher');
    if (!modal) return;

    clearValidationErrors(modal);
    document.getElementById('form-create-teacher')?.reset();

    // Default to provision new account mode
    const modeProvisionRadio = document.getElementById('tch-create-mode-provision');
    const modeLinkRadio = document.getElementById('tch-create-mode-link');
    if (modeProvisionRadio) modeProvisionRadio.checked = true;

    toggleAccountLinkMode('provision');

    // Fetch unlinked teacher accounts in the background
    try {
      const res = await window.API.get('/api/teachers/unlinked-users');
      if (res.ok && Array.isArray(res.data?.data)) {
        unlinkedUsersList = res.data.data;
        populateUnlinkedUsersDropdown();
      }
    } catch (e) {
      console.warn('Failed to load unlinked users:', e);
    }

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    const modalBody = modal.querySelector('.modal-body');
    if (modalBody) modalBody.scrollTop = 0;

    setTimeout(() => {
      document.getElementById('tch-create-code')?.focus();
    }, 100);
  }

  function populateUnlinkedUsersDropdown() {
    const select = document.getElementById('tch-create-user-id');
    if (!select) return;

    select.innerHTML = '<option value="">Select unlinked faculty account...</option>';
    if (unlinkedUsersList.length === 0) {
      const opt = document.createElement('option');
      opt.value = '';
      opt.textContent = 'No unlinked Teacher accounts available';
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
    const provisionBox = document.getElementById('tch-provision-group');
    const linkBox = document.getElementById('tch-link-group');

    if (mode === 'provision') {
      if (provisionBox) provisionBox.style.display = 'block';
      if (linkBox) linkBox.style.display = 'none';
    } else {
      if (provisionBox) provisionBox.style.display = 'none';
      if (linkBox) linkBox.style.display = 'block';
    }
  }

  function closeCreateModal() {
    const modal = document.getElementById('modal-create-teacher');
    if (modal) {
      modal.classList.remove('is-open');
      document.body.style.overflow = '';
      clearValidationErrors(modal);
    }
  }

  async function handleCreateTeacher() {
    const modal = document.getElementById('modal-create-teacher');
    if (!modal) return;

    clearValidationErrors(modal);

    const codeInput = document.getElementById('tch-create-code');
    const firstNameInput = document.getElementById('tch-create-first-name');
    const lastNameInput = document.getElementById('tch-create-last-name');
    const deptInput = document.getElementById('tch-create-dept');
    const designationInput = document.getElementById('tch-create-designation');
    const phoneInput = document.getElementById('tch-create-phone');
    const submitBtn = document.getElementById('tch-create-submit-btn');

    const mode = document.querySelector('input[name="tch_account_mode"]:checked')?.value || 'provision';
    const emailInput = document.getElementById('tch-create-email');
    const passwordInput = document.getElementById('tch-create-password');
    const userSelect = document.getElementById('tch-create-user-id');

    const codeVal = (codeInput?.value || '').trim().toUpperCase();
    const firstNameVal = (firstNameInput?.value || '').trim();
    const lastNameVal = (lastNameInput?.value || '').trim();
    const deptVal = (deptInput?.value || '').trim();
    const designationVal = (designationInput?.value || '').trim();
    const phoneVal = (phoneInput?.value || '').trim();

    let hasError = false;

    // Validate Teacher Code
    if (!codeVal) {
      setFieldError(codeInput, document.getElementById('tch-create-code-error'), 'Teacher code is required.');
      hasError = true;
    } else if (codeVal.length < 2 || codeVal.length > 30) {
      setFieldError(codeInput, document.getElementById('tch-create-code-error'), 'Teacher code must be between 2 and 30 characters.');
      hasError = true;
    } else if (!/^[A-Z0-9_\-]+$/.test(codeVal)) {
      setFieldError(codeInput, document.getElementById('tch-create-code-error'), 'Teacher code can only contain letters, numbers, hyphens, and underscores.');
      hasError = true;
    }

    // Validate First Name
    if (!firstNameVal) {
      setFieldError(firstNameInput, document.getElementById('tch-create-first-name-error'), 'First name is required.');
      hasError = true;
    } else if (firstNameVal.length > 50) {
      setFieldError(firstNameInput, document.getElementById('tch-create-first-name-error'), 'First name cannot exceed 50 characters.');
      hasError = true;
    }

    // Validate Last Name
    if (!lastNameVal) {
      setFieldError(lastNameInput, document.getElementById('tch-create-last-name-error'), 'Last name is required.');
      hasError = true;
    } else if (lastNameVal.length > 50) {
      setFieldError(lastNameInput, document.getElementById('tch-create-last-name-error'), 'Last name cannot exceed 50 characters.');
      hasError = true;
    }

    // Validate Department
    if (!deptVal) {
      setFieldError(deptInput, document.getElementById('tch-create-dept-error'), 'Department is required.');
      hasError = true;
    } else if (deptVal.length > 50) {
      setFieldError(deptInput, document.getElementById('tch-create-dept-error'), 'Department cannot exceed 50 characters.');
      hasError = true;
    }

    // Validate Phone format (if provided)
    if (phoneVal) {
      const phoneRegex = /^[+]?[\d\s\-()]{7,20}$/;
      if (!phoneRegex.test(phoneVal)) {
        setFieldError(phoneInput, document.getElementById('tch-create-phone-error'), 'Please enter a valid phone number (7-20 digits).');
        hasError = true;
      }
    }

    // Validate Account Linkage
    const payload = {
      teacher_code: codeVal,
      first_name: firstNameVal,
      last_name: lastNameVal,
      department: deptVal,
      designation: designationVal || null,
      phone: phoneVal || null
    };

    if (mode === 'provision') {
      const emailVal = (emailInput?.value || '').trim();
      const pwdVal = (passwordInput?.value || '').trim();

      if (!emailVal) {
        setFieldError(emailInput, document.getElementById('tch-create-email-error'), 'Email address is required for user account.');
        hasError = true;
      } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal)) {
        setFieldError(emailInput, document.getElementById('tch-create-email-error'), 'Please enter a valid email address.');
        hasError = true;
      } else {
        payload.email = emailVal;
      }

      if (pwdVal) {
        if (pwdVal.length < 12) {
          setFieldError(passwordInput, document.getElementById('tch-create-password-error'), 'Password must be at least 12 characters.');
          hasError = true;
        } else {
          payload.password = pwdVal;
        }
      }
    } else {
      const userIdVal = userSelect?.value;
      if (!userIdVal) {
        setFieldError(userSelect, document.getElementById('tch-create-user-error'), 'Please select an existing unlinked Teacher user account.');
        hasError = true;
      } else {
        payload.user_id = parseInt(userIdVal, 10);
      }
    }

    if (hasError) return;

    // Send POST Request
    try {
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span class="status-dot pulsing"></span> Registering...';
      }

      const res = await window.API.post('/api/teachers', payload);

      if (!res.ok) {
        const errorMsg = res.data?.message || 'Failed to register faculty member.';

        if (res.status === 409) {
          if (errorMsg.toLowerCase().includes('code')) {
            setFieldError(codeInput, document.getElementById('tch-create-code-error'), errorMsg);
          } else if (errorMsg.toLowerCase().includes('email') || errorMsg.toLowerCase().includes('user')) {
            setFieldError(emailInput, document.getElementById('tch-create-email-error'), errorMsg);
          } else {
            window.Toast?.error('Duplicate Conflict', errorMsg);
          }
        } else {
          window.Toast?.error('Registration Failed', errorMsg);
        }
        return;
      }

      // Success
      closeCreateModal();
      if (window.Toast) {
        window.Toast.success(
          'Faculty Registered',
          `Teacher '${payload.first_name} ${payload.last_name}' (${payload.teacher_code}) successfully enrolled.`
        );
      }
      await loadTeachers();
    } catch (err) {
      console.error('Create teacher error:', err);
      window.Toast?.error('Error', err.message || 'An unexpected error occurred.');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<span>Register Faculty</span>';
      }
    }
  }

  // --- Modal 2: Edit Faculty Details ---

  async function openEditModal(teacherId) {
    const modal = document.getElementById('modal-edit-teacher');
    if (!modal) return;

    clearValidationErrors(modal);

    let tch = teachersList.find(t => t.teacher_id === parseInt(teacherId, 10));

    // Fallback: fetch from API if not in cache
    if (!tch) {
      try {
        const res = await window.API.get(`/api/teachers/${teacherId}`);
        if (res.ok && res.data?.data) {
          tch = res.data.data;
        }
      } catch (e) {
        console.error('Failed to fetch teacher details:', e);
      }
    }

    if (!tch) {
      window.Toast?.error('Not Found', 'Teacher profile could not be retrieved.');
      return;
    }

    document.getElementById('tch-edit-id').value = tch.teacher_id;
    document.getElementById('tch-edit-code').value = tch.teacher_code || '';
    document.getElementById('tch-edit-first-name').value = tch.first_name || '';
    document.getElementById('tch-edit-last-name').value = tch.last_name || '';
    document.getElementById('tch-edit-dept').value = tch.department || '';
    document.getElementById('tch-edit-designation').value = tch.designation || '';
    document.getElementById('tch-edit-phone').value = tch.phone || '';
    const editEmailEl = document.getElementById('tch-edit-email');
    if (editEmailEl) editEmailEl.textContent = tch.email || '—';
    document.getElementById('tch-edit-status').value = (tch.is_active === 1 || tch.is_active === true) ? '1' : '0';

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    const modalBody = modal.querySelector('.modal-body');
    if (modalBody) modalBody.scrollTop = 0;

    setTimeout(() => {
      document.getElementById('tch-edit-first-name')?.focus();
    }, 100);
  }

  function closeEditModal() {
    const modal = document.getElementById('modal-edit-teacher');
    if (modal) {
      modal.classList.remove('is-open');
      document.body.style.overflow = '';
      clearValidationErrors(modal);
    }
  }

  async function handleEditTeacher() {
    const modal = document.getElementById('modal-edit-teacher');
    if (!modal) return;

    clearValidationErrors(modal);

    const teacherId = document.getElementById('tch-edit-id')?.value;
    const codeInput = document.getElementById('tch-edit-code');
    const firstNameInput = document.getElementById('tch-edit-first-name');
    const lastNameInput = document.getElementById('tch-edit-last-name');
    const deptInput = document.getElementById('tch-edit-dept');
    const designationInput = document.getElementById('tch-edit-designation');
    const phoneInput = document.getElementById('tch-edit-phone');
    const statusSelect = document.getElementById('tch-edit-status');
    const submitBtn = document.getElementById('tch-edit-submit-btn');

    const codeVal = (codeInput?.value || '').trim().toUpperCase();
    const firstNameVal = (firstNameInput?.value || '').trim();
    const lastNameVal = (lastNameInput?.value || '').trim();
    const deptVal = (deptInput?.value || '').trim();
    const designationVal = (designationInput?.value || '').trim();
    const phoneVal = (phoneInput?.value || '').trim();
    const statusVal = statusSelect?.value === '1';

    let hasError = false;

    if (!codeVal) {
      setFieldError(codeInput, document.getElementById('tch-edit-code-error'), 'Teacher code is required.');
      hasError = true;
    } else if (codeVal.length < 2 || codeVal.length > 30) {
      setFieldError(codeInput, document.getElementById('tch-edit-code-error'), 'Teacher code must be between 2 and 30 characters.');
      hasError = true;
    }

    if (!firstNameVal) {
      setFieldError(firstNameInput, document.getElementById('tch-edit-first-name-error'), 'First name is required.');
      hasError = true;
    } else if (firstNameVal.length > 50) {
      setFieldError(firstNameInput, document.getElementById('tch-edit-first-name-error'), 'First name cannot exceed 50 characters.');
      hasError = true;
    }

    if (!lastNameVal) {
      setFieldError(lastNameInput, document.getElementById('tch-edit-last-name-error'), 'Last name is required.');
      hasError = true;
    } else if (lastNameVal.length > 50) {
      setFieldError(lastNameInput, document.getElementById('tch-edit-last-name-error'), 'Last name cannot exceed 50 characters.');
      hasError = true;
    }

    if (!deptVal) {
      setFieldError(deptInput, document.getElementById('tch-edit-dept-error'), 'Department is required.');
      hasError = true;
    } else if (deptVal.length > 50) {
      setFieldError(deptInput, document.getElementById('tch-edit-dept-error'), 'Department cannot exceed 50 characters.');
      hasError = true;
    }

    if (phoneVal) {
      const phoneRegex = /^[+]?[\d\s\-()]{7,20}$/;
      if (!phoneRegex.test(phoneVal)) {
        setFieldError(phoneInput, document.getElementById('tch-edit-phone-error'), 'Please enter a valid phone number (7-20 digits).');
        hasError = true;
      }
    }

    if (hasError) return;

    const payload = {
      teacher_code: codeVal,
      first_name: firstNameVal,
      last_name: lastNameVal,
      department: deptVal,
      designation: designationVal || null,
      phone: phoneVal || null,
      is_active: statusVal
    };

    try {
      if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.innerHTML = '<span class="status-dot pulsing"></span> Saving...';
      }

      const res = await window.API.put(`/api/teachers/${teacherId}`, payload);

      if (!res.ok) {
        const errorMsg = res.data?.message || 'Failed to update faculty details.';
        if (res.status === 409) {
          setFieldError(codeInput, document.getElementById('tch-edit-code-error'), errorMsg);
        } else {
          window.Toast?.error('Update Error', errorMsg);
        }
        return;
      }

      closeEditModal();
      if (window.Toast) {
        window.Toast.success(
          'Profile Updated',
          `Teacher '${payload.first_name} ${payload.last_name}' updated successfully.`
        );
      }
      await loadTeachers();
    } catch (err) {
      console.error('Update teacher error:', err);
      window.Toast?.error('Error', err.message || 'An unexpected error occurred.');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<span>Save Changes</span>';
      }
    }
  }

  // --- Modal 3: View Details & Assigned Offerings ---

  async function openDetailsModal(teacherId) {
    const modal = document.getElementById('modal-details-teacher');
    if (!modal) return;

    const loadingEl = document.getElementById('tch-details-loading');
    const contentEl = document.getElementById('tch-details-content');

    if (loadingEl) loadingEl.style.display = 'flex';
    if (contentEl) contentEl.style.display = 'none';

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    try {
      const res = await window.API.get(`/api/teachers/${teacherId}`);

      if (!res.ok || !res.data || !res.data.data) {
        throw new Error(res.data?.message || 'Failed to retrieve teacher details.');
      }

      const tch = res.data.data;
      const initials = ((tch.first_name?.[0] || '') + (tch.last_name?.[0] || '')).toUpperCase() || 'FA';
      const isActive = tch.is_active === 1 || tch.is_active === true;

      // Populate Header & Profile
      document.getElementById('tch-details-avatar').textContent = initials;
      document.getElementById('tch-details-name').textContent = `${tch.first_name} ${tch.last_name}`;
      document.getElementById('tch-details-code').textContent = tch.teacher_code;
      document.getElementById('tch-details-designation').textContent = tch.designation || 'Faculty Member';
      document.getElementById('tch-details-dept').textContent = tch.department;

      const statusBadge = document.getElementById('tch-details-status-badge');
      if (statusBadge) {
        statusBadge.className = `badge ${isActive ? 'badge-success' : 'badge-neutral'}`;
        statusBadge.innerHTML = `<span class="status-dot ${isActive ? '' : 'status-dot-neutral'}"></span>${isActive ? 'Active' : 'Inactive'}`;
      }

      // Populate Contact & User Metadata
      document.getElementById('tch-details-email').textContent = tch.email || '—';
      document.getElementById('tch-details-phone').textContent = tch.phone || '—';
      document.getElementById('tch-details-user-id').textContent = `#${tch.user_id}`;
      document.getElementById('tch-details-created').textContent = tch.created_at ? new Date(tch.created_at).toLocaleDateString() : '—';
      document.getElementById('tch-details-last-login').textContent = tch.last_login ? new Date(tch.last_login).toLocaleString() : 'Never logged in';

      // Populate Offerings
      const offerings = tch.offerings || [];
      const offeringsCountBadge = document.getElementById('tch-details-offerings-count');
      if (offeringsCountBadge) {
        offeringsCountBadge.textContent = `${offerings.length} Offering${offerings.length === 1 ? '' : 's'}`;
      }

      const offeringsEmpty = document.getElementById('tch-details-offerings-empty');
      const offeringsTableCard = document.getElementById('tch-details-offerings-table-card');
      const offeringsTbody = document.getElementById('tch-details-offerings-tbody');

      if (offerings.length === 0) {
        if (offeringsEmpty) offeringsEmpty.style.display = 'block';
        if (offeringsTableCard) offeringsTableCard.style.display = 'none';
      } else {
        if (offeringsEmpty) offeringsEmpty.style.display = 'none';
        if (offeringsTableCard) offeringsTableCard.style.display = 'block';

        if (offeringsTbody) {
          offeringsTbody.innerHTML = '';
          offerings.forEach(off => {
            const row = document.createElement('tr');
            row.innerHTML = `
              <td>
                <span class="badge badge-neutral" style="font-size: 0.75rem;">
                  ${escapeHTML(off.term_name)} (${escapeHTML(off.year_name)})
                </span>
              </td>
              <td>
                <span style="font-family: var(--font-mono); font-weight: 700; color: var(--color-primary-700); font-size: 0.8125rem;">
                  ${escapeHTML(off.subject_code)}
                </span>
              </td>
              <td>
                <div style="font-weight: 600; color: var(--color-slate-900); font-size: 0.8125rem;">
                  ${escapeHTML(off.subject_name)}
                </div>
              </td>
              <td>
                <span style="font-weight: 600; font-size: 0.8125rem;">${parseFloat(off.credits || 0).toFixed(1)}</span>
              </td>
              <td>
                <span style="font-size: 0.75rem; color: var(--color-slate-600);">${escapeHTML(off.subject_department || '—')}</span>
              </td>
            `;
            offeringsTbody.appendChild(row);
          });
        }
      }

      if (loadingEl) loadingEl.style.display = 'none';
      if (contentEl) contentEl.style.display = 'block';

      // Re-render icons if needed
      if (window.Icons && typeof window.Icons.renderAll === 'function') {
        window.Icons.renderAll(contentEl);
      }
    } catch (err) {
      console.error('Details load error:', err);
      if (loadingEl) loadingEl.style.display = 'none';
      window.Toast?.error('Error', err.message || 'Failed to load teacher details.');
      closeDetailsModal();
    }
  }

  function closeDetailsModal() {
    const modal = document.getElementById('modal-details-teacher');
    if (modal) {
      modal.classList.remove('is-open');
      document.body.style.overflow = '';
    }
  }

  // --- Modal 4: Delete Faculty Profile ---

  function openDeleteModal(teacherId) {
    const modal = document.getElementById('modal-delete-teacher');
    if (!modal) return;

    const tch = teachersList.find(t => t.teacher_id === parseInt(teacherId, 10));
    if (!tch) {
      window.Toast?.error('Not Found', 'Teacher profile could not be found.');
      return;
    }

    const offCount = parseInt(tch.offering_count, 10) || 0;

    document.getElementById('tch-delete-id').value = tch.teacher_id;
    document.getElementById('tch-delete-name').textContent = `${tch.first_name} ${tch.last_name}`;
    document.getElementById('tch-delete-code').textContent = tch.teacher_code;

    const blockedBox = document.getElementById('tch-delete-blocked-box');
    const normalWarning = document.getElementById('tch-delete-normal-warning');
    const errorNotice = document.getElementById('tch-delete-error-notice');
    const confirmBtn = document.getElementById('tch-delete-confirm-btn');

    if (errorNotice) {
      errorNotice.style.display = 'none';
      errorNotice.textContent = '';
    }

    // Check application referential integrity guard
    if (offCount > 0) {
      if (blockedBox) {
        blockedBox.style.display = 'flex';
        blockedBox.innerHTML = `
          <span data-icon="alert-triangle" data-width="18" data-height="18" style="flex-shrink: 0; margin-top: 2px;"></span>
          <div>
            <strong>Deletion Blocked by Referential Integrity:</strong><br>
            This faculty member is currently assigned as instructor to <strong>${offCount} semester course offering(s)</strong>.
            To maintain historical academic records, delete or reassign all associated course offerings before removing this faculty profile.
          </div>
        `;
      }
      if (normalWarning) normalWarning.style.display = 'none';
      if (confirmBtn) {
        confirmBtn.style.display = 'none';
      }
    } else {
      if (blockedBox) blockedBox.style.display = 'none';
      if (normalWarning) normalWarning.style.display = 'flex';
      if (confirmBtn) {
        confirmBtn.style.display = 'inline-flex';
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = '<span>Delete Faculty Profile</span>';
      }
    }

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    // Render icons in alert box
    if (window.Icons && typeof window.Icons.renderAll === 'function') {
      window.Icons.renderAll(modal);
    }
  }

  function closeDeleteModal() {
    const modal = document.getElementById('modal-delete-teacher');
    if (modal) {
      modal.classList.remove('is-open');
      document.body.style.overflow = '';
    }
  }

  async function handleDeleteTeacher() {
    const teacherId = document.getElementById('tch-delete-id')?.value;
    const confirmBtn = document.getElementById('tch-delete-confirm-btn');
    const errorNotice = document.getElementById('tch-delete-error-notice');

    if (!teacherId) return;

    try {
      if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.innerHTML = '<span class="status-dot pulsing"></span> Deleting...';
      }

      const res = await window.API.delete(`/api/teachers/${teacherId}`);

      if (!res.ok) {
        const errorMsg = res.data?.message || 'Failed to delete teacher.';
        if (errorNotice) {
          errorNotice.style.display = 'block';
          errorNotice.textContent = errorMsg;
        } else {
          window.Toast?.error('Deletion Failed', errorMsg);
        }
        return;
      }

      closeDeleteModal();
      if (window.Toast) {
        window.Toast.success(
          'Faculty Profile Deleted',
          'Teacher profile was deleted successfully. User authentication account has been preserved.'
        );
      }
      await loadTeachers();
    } catch (err) {
      console.error('Delete teacher error:', err);
      if (errorNotice) {
        errorNotice.style.display = 'block';
        errorNotice.textContent = err.message || 'An unexpected error occurred.';
      } else {
        window.Toast?.error('Error', err.message || 'An unexpected error occurred.');
      }
    } finally {
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = '<span>Delete Faculty Profile</span>';
      }
    }
  }

  // --- Event Bindings ---

  function bindEvents() {
    // 1. Search with debounce
    const searchInput = document.getElementById('tch-search-input');
    if (searchInput) {
      let debounceTimeout;
      searchInput.addEventListener('input', (e) => {
        clearTimeout(debounceTimeout);
        debounceTimeout = setTimeout(() => {
          currentSearchQuery = (e.target.value || '').trim();
          filterAndRender();
        }, 200);
      });
    }

    // 2. Department filter
    const deptFilter = document.getElementById('tch-filter-dept');
    if (deptFilter) {
      deptFilter.addEventListener('change', (e) => {
        currentDeptFilter = e.target.value;
        filterAndRender();
      });
    }

    // 3. Status filter
    const statusFilter = document.getElementById('tch-filter-status');
    if (statusFilter) {
      statusFilter.addEventListener('change', (e) => {
        currentStatusFilter = e.target.value;
        filterAndRender();
      });
    }

    // 4. Usage filter
    const usageFilter = document.getElementById('tch-filter-usage');
    if (usageFilter) {
      usageFilter.addEventListener('change', (e) => {
        currentUsageFilter = e.target.value;
        filterAndRender();
      });
    }

    // 5. Sort select
    const sortSelect = document.getElementById('tch-sort-select');
    if (sortSelect) {
      sortSelect.addEventListener('change', (e) => {
        currentSort = e.target.value;
        filterAndRender();
      });
    }

    // 6. Reset Filters button
    const clearFiltersBtn = document.getElementById('btn-tch-clear-filters');
    const resetFiltersBtn = document.getElementById('btn-tch-reset-filters');

    function resetAllFilters() {
      currentSearchQuery = '';
      currentDeptFilter = 'all';
      currentStatusFilter = 'all';
      currentUsageFilter = 'all';
      currentSort = 'code-asc';

      if (searchInput) searchInput.value = '';
      if (deptFilter) deptFilter.value = 'all';
      if (statusFilter) statusFilter.value = 'all';
      if (usageFilter) usageFilter.value = 'all';
      if (sortSelect) sortSelect.value = 'code-asc';

      filterAndRender();
    }

    if (clearFiltersBtn) clearFiltersBtn.addEventListener('click', resetAllFilters);
    if (resetFiltersBtn) resetFiltersBtn.addEventListener('click', resetAllFilters);

    // 7. Table Actions via Event Delegation
    const tableBody = document.getElementById('tch-table-body');
    if (tableBody) {
      tableBody.addEventListener('click', (e) => {
        const viewBtn = e.target.closest('[data-view-teacher]');
        const editBtn = e.target.closest('[data-edit-teacher]');
        const deleteBtn = e.target.closest('[data-delete-teacher]');

        if (viewBtn) {
          e.preventDefault();
          const id = viewBtn.getAttribute('data-view-teacher');
          openDetailsModal(id);
        } else if (editBtn) {
          e.preventDefault();
          const id = editBtn.getAttribute('data-edit-teacher');
          openEditModal(id);
        } else if (deleteBtn) {
          e.preventDefault();
          const id = deleteBtn.getAttribute('data-delete-teacher');
          openDeleteModal(id);
        }
      });
    }

    // 8. Open Create Modal Buttons
    document.querySelectorAll('[data-open-modal="modal-create-teacher"]').forEach(btn => {
      btn.addEventListener('click', openCreateModal);
    });

    const createEmptyBtn = document.getElementById('btn-create-tch-empty-state');
    if (createEmptyBtn) createEmptyBtn.addEventListener('click', openCreateModal);

    // 9. Account linkage mode toggles in create modal
    document.querySelectorAll('input[name="tch_account_mode"]').forEach(radio => {
      radio.addEventListener('change', (e) => {
        toggleAccountLinkMode(e.target.value);
      });
    });

    // 10. Submit Create
    const createSubmitBtn = document.getElementById('tch-create-submit-btn');
    if (createSubmitBtn) {
      createSubmitBtn.addEventListener('click', handleCreateTeacher);
    }
    const createForm = document.getElementById('form-create-teacher');
    if (createForm) {
      createForm.addEventListener('submit', (e) => {
        e.preventDefault();
        handleCreateTeacher();
      });
    }

    // 11. Submit Edit
    const editSubmitBtn = document.getElementById('tch-edit-submit-btn');
    if (editSubmitBtn) {
      editSubmitBtn.addEventListener('click', handleEditTeacher);
    }
    const editForm = document.getElementById('form-edit-teacher');
    if (editForm) {
      editForm.addEventListener('submit', (e) => {
        e.preventDefault();
        handleEditTeacher();
      });
    }

    // 12. Submit Delete
    const deleteConfirmBtn = document.getElementById('tch-delete-confirm-btn');
    if (deleteConfirmBtn) {
      deleteConfirmBtn.addEventListener('click', handleDeleteTeacher);
    }

    // 13. Close Modal buttons
    document.querySelectorAll('[data-close-modal="modal-create-teacher"]').forEach(btn => {
      btn.addEventListener('click', closeCreateModal);
    });
    document.querySelectorAll('[data-close-modal="modal-edit-teacher"]').forEach(btn => {
      btn.addEventListener('click', closeEditModal);
    });
    document.querySelectorAll('[data-close-modal="modal-details-teacher"]').forEach(btn => {
      btn.addEventListener('click', closeDetailsModal);
    });
    document.querySelectorAll('[data-close-modal="modal-delete-teacher"]').forEach(btn => {
      btn.addEventListener('click', closeDeleteModal);
    });

    // 14. Close on Backdrop Click
    ['modal-create-teacher', 'modal-edit-teacher', 'modal-details-teacher', 'modal-delete-teacher'].forEach(id => {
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

    // 15. Close on Escape Key
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeCreateModal();
        closeEditModal();
        closeDetailsModal();
        closeDeleteModal();
      }
    });
  }

  // --- Module Initialization ---

  function init() {
    const cachedUser = window.Auth?.getUser?.();
    if (cachedUser && cachedUser.role !== 'Admin') return;
    bindEvents();
    loadTeachers();
  }

  // Auto-init when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Export module interface
  window.Teachers = {
    init,
    reload: loadTeachers,
    getTeachers: () => teachersList,
    openCreateModal,
    openEditModal,
    openDetailsModal,
    openDeleteModal
  };

})();
