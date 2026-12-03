/**
 * Subject Management Module
 * Student Academic Performance Analyzer - Admin Console
 *
 * Capabilities:
 * - Load and render master subjects from GET /api/subjects
 * - Relational offering count (offering_count) from semester_subjects join
 * - Real-time client search (by subject code, name, department)
 * - Multi-criteria filtering (by department, credit range, offering usage)
 * - Sorting by code, name, credits, and offering count
 * - Summary KPI cards (Total Subjects, Total Credits, In Offerings, Unassigned)
 * - Dynamic department dropdown aggregation from live database records
 * - Create Subject modal with strict client & server validations:
 *     * Subject Code (uppercase, max 20 characters, unique check)
 *     * Subject Name (required, max 100 characters)
 *     * Department (required, max 50 characters)
 *     * Credits (0.1 to 10.0, step 0.5)
 *     * Double-submission prevention and loading states
 * - Edit Subject modal with pre-filled inputs and conflict prevention
 * - Delete Subject modal with Foreign-Key RESTRICT protection (HTTP 409):
 *     * Visual block if assigned to semester course offerings (semester_subjects)
 *     * Explanatory blocker notice with exact offering counts
 * - Full XSS prevention via safe DOM construction
 */

(function () {
  'use strict';

  let subjectsList = [];
  let currentSearchQuery = '';
  let currentDeptFilter = 'all';
  let currentCreditsFilter = 'all';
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
   * Loads all subjects from backend
   */
  async function loadSubjects() {
    const tableLoading = document.getElementById('sub-table-loading');
    const tableCard = document.getElementById('sub-table-card');
    const emptyState = document.getElementById('sub-empty-state');
    const noResultsState = document.getElementById('sub-no-results-state');

    try {
      if (tableLoading) tableLoading.style.display = 'flex';

      const res = await window.API.get('/api/subjects');

      if (!res.ok || !res.data || !Array.isArray(res.data.data)) {
        throw new Error(res.data?.message || 'Failed to fetch subjects from database.');
      }

      subjectsList = res.data.data;

      // Update Department Filter options dynamically
      populateDepartmentFilter();

      // Update Top Summary KPI Cards
      updateKPICards();

      if (subjectsList.length === 0) {
        if (tableCard) tableCard.style.display = 'none';
        if (emptyState) emptyState.style.display = 'block';
        if (noResultsState) noResultsState.style.display = 'none';
      } else {
        if (emptyState) emptyState.style.display = 'none';
        if (tableCard) tableCard.style.display = 'block';
        filterAndRender();
      }
    } catch (err) {
      console.error('Failed to load subjects:', err);
      if (window.Toast) {
        window.Toast.error('Data Load Error', err.message || 'Unable to retrieve subjects.');
      }
    } finally {
      if (tableLoading) tableLoading.style.display = 'none';
    }
  }

  /**
   * Aggregates distinct departments to populate the department filter dropdown
   */
  function populateDepartmentFilter() {
    const deptSelect = document.getElementById('sub-filter-dept');
    if (!deptSelect) return;

    const savedVal = deptSelect.value;
    const departments = Array.from(new Set(
      subjectsList
        .map(s => (s.department || '').trim())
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

    if (savedVal && departments.includes(savedVal)) {
      deptSelect.value = savedVal;
      currentDeptFilter = savedVal;
    } else {
      deptSelect.value = 'all';
      currentDeptFilter = 'all';
    }
  }

  /**
   * Calculates and updates the 4 institutional summary KPI metric cards
   */
  function updateKPICards() {
    const totalEl = document.getElementById('kpi-sub-total');
    const creditsEl = document.getElementById('kpi-sub-credits');
    const creditsDescEl = document.getElementById('kpi-sub-credits-desc');
    const assignedEl = document.getElementById('kpi-sub-assigned');
    const unassignedEl = document.getElementById('kpi-sub-unassigned');

    const totalCount = subjectsList.length;
    let totalCredits = 0;
    let assignedCount = 0;
    let unassignedCount = 0;

    subjectsList.forEach(s => {
      const cr = parseFloat(s.credits) || 0;
      totalCredits += cr;
      const offCount = parseInt(s.offering_count, 10) || 0;
      if (offCount > 0) {
        assignedCount++;
      } else {
        unassignedCount++;
      }
    });

    if (totalEl) totalEl.textContent = totalCount;
    if (creditsEl) creditsEl.textContent = `${totalCredits.toFixed(1)}`;
    if (creditsDescEl) {
      const avg = totalCount > 0 ? (totalCredits / totalCount).toFixed(1) : '0.0';
      creditsDescEl.textContent = `Average ${avg} credits per course`;
    }
    if (assignedEl) assignedEl.textContent = assignedCount;
    if (unassignedEl) unassignedEl.textContent = unassignedCount;

    // Also update Overview KPI if present
    const overviewKpi = document.getElementById('kpi-subjects-count');
    const overviewDesc = document.getElementById('kpi-subjects-desc');
    if (overviewKpi) overviewKpi.textContent = totalCount;
    if (overviewDesc) {
      overviewDesc.textContent = totalCount === 1 ? '1 subject in curriculum catalog' : `${totalCount} subjects in curriculum catalog`;
    }
  }

  /**
   * Applies client search, department filter, credits filter, usage filter, sorting and renders rows
   */
  function filterAndRender() {
    const tableBody = document.getElementById('sub-table-body');
    const recordsBadge = document.getElementById('sub-records-count-badge');
    const noResultsState = document.getElementById('sub-no-results-state');
    const tableCard = document.getElementById('sub-table-card');

    if (!tableBody) return;

    let filtered = subjectsList.filter(s => {
      // 1. Search Query
      if (currentSearchQuery) {
        const q = currentSearchQuery.toLowerCase();
        const code = (s.subject_code || '').toLowerCase();
        const name = (s.subject_name || '').toLowerCase();
        const dept = (s.department || '').toLowerCase();
        if (!code.includes(q) && !name.includes(q) && !dept.includes(q)) {
          return false;
        }
      }

      // 2. Department Filter
      if (currentDeptFilter !== 'all') {
        if ((s.department || '').trim() !== currentDeptFilter) {
          return false;
        }
      }

      // 3. Credits Filter
      if (currentCreditsFilter !== 'all') {
        const cr = parseFloat(s.credits) || 0;
        if (currentCreditsFilter === '1-2' && (cr < 0.1 || cr > 2.5)) return false;
        if (currentCreditsFilter === '3-4' && (cr < 2.6 || cr > 4.5)) return false;
        if (currentCreditsFilter === '5+' && cr < 4.6) return false;
      }

      // 4. Usage in Offerings Filter
      if (currentUsageFilter !== 'all') {
        const offCount = parseInt(s.offering_count, 10) || 0;
        if (currentUsageFilter === 'in-offerings' && offCount === 0) return false;
        if (currentUsageFilter === 'unassigned' && offCount > 0) return false;
      }

      return true;
    });

    // 5. Sorting
    filtered.sort((a, b) => {
      if (currentSort === 'code-asc') {
        return (a.subject_code || '').localeCompare(b.subject_code || '');
      } else if (currentSort === 'code-desc') {
        return (b.subject_code || '').localeCompare(a.subject_code || '');
      } else if (currentSort === 'name-asc') {
        return (a.subject_name || '').localeCompare(b.subject_name || '');
      } else if (currentSort === 'credits-desc') {
        return (parseFloat(b.credits) || 0) - (parseFloat(a.credits) || 0);
      } else if (currentSort === 'credits-asc') {
        return (parseFloat(a.credits) || 0) - (parseFloat(b.credits) || 0);
      } else if (currentSort === 'offerings-desc') {
        return (parseInt(b.offering_count, 10) || 0) - (parseInt(a.offering_count, 10) || 0);
      }
      return 0;
    });

    // Update Records Count Badge
    if (recordsBadge) {
      if (filtered.length === subjectsList.length) {
        recordsBadge.textContent = `${filtered.length} Subject${filtered.length === 1 ? '' : 's'}`;
      } else {
        recordsBadge.textContent = `Showing ${filtered.length} of ${subjectsList.length} Subjects`;
      }
    }

    // Toggle No Search Results State
    if (filtered.length === 0 && subjectsList.length > 0) {
      tableBody.innerHTML = '';
      if (noResultsState) noResultsState.style.display = 'block';
      return;
    } else {
      if (noResultsState) noResultsState.style.display = 'none';
    }

    // Render Table Rows Safely
    tableBody.innerHTML = '';
    const fragment = document.createDocumentFragment();

    filtered.forEach(sub => {
      const tr = document.createElement('tr');
      tr.setAttribute('data-id', sub.subject_id);

      const offCount = parseInt(sub.offering_count, 10) || 0;
      const numCredits = parseFloat(sub.credits) || 0;

      // Usage badge
      let usageBadgeHtml;
      if (offCount > 0) {
        usageBadgeHtml = `<span class="badge badge-success" title="Associated with ${offCount} semester offering(s)">
          <span class="status-dot"></span>
          ${offCount} Offering${offCount > 1 ? 's' : ''}
        </span>`;
      } else {
        usageBadgeHtml = `<span class="badge badge-neutral" title="Not yet assigned to any semester offering">
          <span class="status-dot status-dot-neutral"></span>
          Unassigned
        </span>`;
      }

      tr.innerHTML = `
        <td>
          <div style="display: flex; align-items: center; gap: var(--space-2);">
            <span style="font-family: var(--font-mono); font-weight: 700; color: var(--color-primary-700); background: rgba(37,99,235,0.08); padding: 3px 8px; border-radius: var(--radius-sm); border: 1px solid rgba(37,99,235,0.18); font-size: 0.8125rem; letter-spacing: 0.02em;">
              ${escapeHTML(sub.subject_code)}
            </span>
          </div>
        </td>
        <td>
          <div style="font-weight: 600; color: var(--color-slate-900); font-size: 0.875rem;">
            ${escapeHTML(sub.subject_name)}
          </div>
        </td>
        <td>
          <span class="badge badge-neutral" style="font-size: 0.75rem; font-weight: 500;">
            ${escapeHTML(sub.department)}
          </span>
        </td>
        <td>
          <div style="display: flex; align-items: baseline; gap: 4px;">
            <span style="font-weight: 700; color: var(--color-slate-900); font-size: 0.875rem;">${numCredits.toFixed(1)}</span>
            <span style="font-size: 0.75rem; color: var(--color-slate-500); font-weight: 500;">Credits</span>
          </div>
        </td>
        <td>
          ${usageBadgeHtml}
        </td>
        <td style="text-align: right;">
          <div style="display: inline-flex; align-items: center; gap: var(--space-1); justify-content: flex-end;">
            <button type="button" class="btn-icon btn-action-edit" title="Edit Subject Details" data-edit-subject="${sub.subject_id}" aria-label="Edit ${escapeHTML(sub.subject_name)}">
              <span data-icon="edit" data-width="15" data-height="15"></span>
            </button>
            <button type="button" class="btn-icon btn-action-delete text-danger" title="Delete Subject" data-delete-subject="${sub.subject_id}" aria-label="Delete ${escapeHTML(sub.subject_name)}">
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

  // --- Modal Handlers: CREATE SUBJECT ---

  function openCreateModal() {
    const modal = document.getElementById('modal-create-subject');
    const form = document.getElementById('form-create-subject');
    if (!modal || !form) return;

    form.reset();
    clearValidationErrors(modal);

    // Default credits to 3.0
    const creditsInput = document.getElementById('sub-create-credits');
    if (creditsInput) creditsInput.value = '3.0';

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    const codeInput = document.getElementById('sub-create-code');
    if (codeInput) {
      setTimeout(() => codeInput.focus(), 100);
    }
  }

  function closeCreateModal() {
    const modal = document.getElementById('modal-create-subject');
    if (!modal) return;
    modal.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  async function handleCreateSubject() {
    const modal = document.getElementById('modal-create-subject');
    const codeInput = document.getElementById('sub-create-code');
    const nameInput = document.getElementById('sub-create-name');
    const deptInput = document.getElementById('sub-create-dept');
    const creditsInput = document.getElementById('sub-create-credits');
    const submitBtn = document.getElementById('sub-create-submit-btn');

    const codeErr = document.getElementById('sub-create-code-error');
    const nameErr = document.getElementById('sub-create-name-error');
    const deptErr = document.getElementById('sub-create-dept-error');
    const creditsErr = document.getElementById('sub-create-credits-error');

    clearValidationErrors(modal);

    const code = (codeInput?.value || '').trim().toUpperCase();
    const name = (nameInput?.value || '').trim();
    const dept = (deptInput?.value || '').trim();
    const creditsVal = parseFloat(creditsInput?.value);

    let hasErrors = false;

    // 1. Validate Code
    if (!code) {
      setFieldError(codeInput, codeErr, 'Subject/Course code is required.');
      hasErrors = true;
    } else if (code.length > 20) {
      setFieldError(codeInput, codeErr, 'Subject code cannot exceed 20 characters.');
      hasErrors = true;
    }

    // 2. Validate Name
    if (!name) {
      setFieldError(nameInput, nameErr, 'Subject name cannot be empty.');
      hasErrors = true;
    } else if (name.length > 100) {
      setFieldError(nameInput, nameErr, 'Subject name cannot exceed 100 characters.');
      hasErrors = true;
    }

    // 3. Validate Department
    if (!dept) {
      setFieldError(deptInput, deptErr, 'Academic department is required.');
      hasErrors = true;
    } else if (dept.length > 50) {
      setFieldError(deptInput, deptErr, 'Department cannot exceed 50 characters.');
      hasErrors = true;
    }

    // 4. Validate Credits
    if (isNaN(creditsVal) || creditsVal <= 0.0 || creditsVal > 10.0) {
      setFieldError(creditsInput, creditsErr, 'Credits must be a positive number between 0.1 and 10.0.');
      hasErrors = true;
    }

    if (hasErrors) return;

    // Check duplicate code client-side
    const exists = subjectsList.some(s => (s.subject_code || '').toUpperCase() === code);
    if (exists) {
      setFieldError(codeInput, codeErr, `Subject code '${code}' is already registered in the curriculum.`);
      return;
    }

    // Lock Submit Button
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span>Creating Subject...</span>';
    }

    try {
      const res = await window.API.post('/api/subjects', {
        subject_code: code,
        subject_name: name,
        department: dept,
        credits: creditsVal
      });

      if (!res.ok) {
        if (res.status === 409) {
          setFieldError(codeInput, codeErr, res.data?.message || `A subject with code '${code}' already exists.`);
          return;
        }
        if (res.data?.errors && Array.isArray(res.data.errors)) {
          window.Toast?.error('Validation Failed', res.data.errors.join(' '));
          return;
        }
        throw new Error(res.data?.message || 'Failed to create subject.');
      }

      window.Toast?.success('Subject Created', `Subject '${code}' - '${name}' registered successfully.`);
      closeCreateModal();
      await loadSubjects();
    } catch (err) {
      console.error('Error creating subject:', err);
      window.Toast?.error('Creation Failed', err.message || 'Unable to register subject.');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<span>Create Subject</span>';
      }
    }
  }

  // --- Modal Handlers: EDIT SUBJECT ---

  function openEditModal(subjectId) {
    const modal = document.getElementById('modal-edit-subject');
    const form = document.getElementById('form-edit-subject');
    const idInput = document.getElementById('sub-edit-id');
    const codeInput = document.getElementById('sub-edit-code');
    const nameInput = document.getElementById('sub-edit-name');
    const deptInput = document.getElementById('sub-edit-dept');
    const creditsInput = document.getElementById('sub-edit-credits');

    if (!modal || !form) return;

    const sub = subjectsList.find(s => String(s.subject_id) === String(subjectId));
    if (!sub) {
      window.Toast?.error('Not Found', 'Subject record could not be found.');
      return;
    }

    clearValidationErrors(modal);

    if (idInput) idInput.value = sub.subject_id;
    if (codeInput) codeInput.value = sub.subject_code || '';
    if (nameInput) nameInput.value = sub.subject_name || '';
    if (deptInput) deptInput.value = sub.department || '';
    if (creditsInput) creditsInput.value = parseFloat(sub.credits) || 3.0;

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    if (nameInput) {
      setTimeout(() => nameInput.focus(), 100);
    }
  }

  function closeEditModal() {
    const modal = document.getElementById('modal-edit-subject');
    if (!modal) return;
    modal.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  async function handleEditSubject() {
    const modal = document.getElementById('modal-edit-subject');
    const idInput = document.getElementById('sub-edit-id');
    const codeInput = document.getElementById('sub-edit-code');
    const nameInput = document.getElementById('sub-edit-name');
    const deptInput = document.getElementById('sub-edit-dept');
    const creditsInput = document.getElementById('sub-edit-credits');
    const submitBtn = document.getElementById('sub-edit-submit-btn');

    const codeErr = document.getElementById('sub-edit-code-error');
    const nameErr = document.getElementById('sub-edit-name-error');
    const deptErr = document.getElementById('sub-edit-dept-error');
    const creditsErr = document.getElementById('sub-edit-credits-error');

    clearValidationErrors(modal);

    const subjectId = idInput?.value;
    const code = (codeInput?.value || '').trim().toUpperCase();
    const name = (nameInput?.value || '').trim();
    const dept = (deptInput?.value || '').trim();
    const creditsVal = parseFloat(creditsInput?.value);

    let hasErrors = false;

    if (!subjectId) {
      window.Toast?.error('Error', 'Missing Subject ID.');
      return;
    }

    if (!code) {
      setFieldError(codeInput, codeErr, 'Subject code is required.');
      hasErrors = true;
    } else if (code.length > 20) {
      setFieldError(codeInput, codeErr, 'Subject code cannot exceed 20 characters.');
      hasErrors = true;
    }

    if (!name) {
      setFieldError(nameInput, nameErr, 'Subject name cannot be empty.');
      hasErrors = true;
    } else if (name.length > 100) {
      setFieldError(nameInput, nameErr, 'Subject name cannot exceed 100 characters.');
      hasErrors = true;
    }

    if (!dept) {
      setFieldError(deptInput, deptErr, 'Department cannot be empty.');
      hasErrors = true;
    } else if (dept.length > 50) {
      setFieldError(deptInput, deptErr, 'Department cannot exceed 50 characters.');
      hasErrors = true;
    }

    if (isNaN(creditsVal) || creditsVal <= 0.0 || creditsVal > 10.0) {
      setFieldError(creditsInput, creditsErr, 'Credits must be between 0.1 and 10.0.');
      hasErrors = true;
    }

    if (hasErrors) return;

    // Check duplicate code client-side excluding current record
    const conflict = subjectsList.some(s =>
      String(s.subject_id) !== String(subjectId) &&
      (s.subject_code || '').toUpperCase() === code
    );
    if (conflict) {
      setFieldError(codeInput, codeErr, `Subject code '${code}' is already used by another course.`);
      return;
    }

    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.innerHTML = '<span>Saving Changes...</span>';
    }

    try {
      const res = await window.API.put(`/api/subjects/${subjectId}`, {
        subject_code: code,
        subject_name: name,
        department: dept,
        credits: creditsVal
      });

      if (!res.ok) {
        if (res.status === 409) {
          setFieldError(codeInput, codeErr, res.data?.message || `A subject with code '${code}' already exists.`);
          return;
        }
        if (res.data?.errors && Array.isArray(res.data.errors)) {
          window.Toast?.error('Validation Failed', res.data.errors.join(' '));
          return;
        }
        throw new Error(res.data?.message || 'Failed to update subject.');
      }

      window.Toast?.success('Subject Updated', `Subject '${code}' updated successfully.`);
      closeEditModal();
      await loadSubjects();
    } catch (err) {
      console.error('Error updating subject:', err);
      window.Toast?.error('Update Failed', err.message || 'Unable to update subject.');
    } finally {
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.innerHTML = '<span>Save Changes</span>';
      }
    }
  }

  // --- Modal Handlers: DELETE SUBJECT ---

  function openDeleteModal(subjectId) {
    const modal = document.getElementById('modal-delete-subject');
    const idInput = document.getElementById('sub-delete-id');
    const codeDisplay = document.getElementById('sub-delete-code');
    const nameDisplay = document.getElementById('sub-delete-name');
    const blockedNotice = document.getElementById('sub-delete-blocked-box');
    const normalNotice = document.getElementById('sub-delete-normal-warning');
    const errorNotice = document.getElementById('sub-delete-error-notice');
    const confirmBtn = document.getElementById('sub-delete-confirm-btn');

    if (!modal) return;

    const sub = subjectsList.find(s => String(s.subject_id) === String(subjectId));
    if (!sub) {
      window.Toast?.error('Not Found', 'Subject record could not be found.');
      return;
    }

    if (idInput) idInput.value = sub.subject_id;
    if (codeDisplay) codeDisplay.textContent = sub.subject_code || '—';
    if (nameDisplay) nameDisplay.textContent = sub.subject_name || '—';

    if (errorNotice) {
      errorNotice.style.display = 'none';
      errorNotice.innerHTML = '';
    }

    const offCount = parseInt(sub.offering_count, 10) || 0;

    if (offCount > 0) {
      // Deletion is blocked by foreign-key constraint in semester_subjects
      if (blockedNotice) {
        blockedNotice.style.display = 'flex';
        blockedNotice.innerHTML = `
          <span data-icon="alert-triangle" data-width="16" data-height="16" style="flex-shrink: 0; margin-top: 2px;"></span>
          <div>
            <strong>Deletion Blocked (Foreign-Key Integrity):</strong> This subject is currently offered in <strong>${offCount} semester course offering(s)</strong> (<code>semester_subjects</code>). MySQL foreign-key constraint <code>fk_sem_subj_subject</code> prohibits deleting master subjects that are referenced by active academic offerings.
          </div>
        `;
      }
      if (normalNotice) normalNotice.style.display = 'none';
      if (confirmBtn) {
        confirmBtn.disabled = true;
        confirmBtn.style.opacity = '0.5';
        confirmBtn.style.cursor = 'not-allowed';
        confirmBtn.setAttribute('title', 'Cannot delete: referenced in semester offerings.');
      }
    } else {
      // Safe to delete
      if (blockedNotice) blockedNotice.style.display = 'none';
      if (normalNotice) normalNotice.style.display = 'flex';
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.style.opacity = '1';
        confirmBtn.style.cursor = 'pointer';
        confirmBtn.removeAttribute('title');
      }
    }

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    // Re-render icon in blocked box if needed
    if (window.Icons && typeof window.Icons.renderAll === 'function') {
      window.Icons.renderAll(modal);
    }
  }

  function closeDeleteModal() {
    const modal = document.getElementById('modal-delete-subject');
    if (!modal) return;
    modal.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  async function handleDeleteSubject() {
    const idInput = document.getElementById('sub-delete-id');
    const confirmBtn = document.getElementById('sub-delete-confirm-btn');
    const errorNotice = document.getElementById('sub-delete-error-notice');

    const subjectId = idInput?.value;
    if (!subjectId) return;

    if (confirmBtn) {
      confirmBtn.disabled = true;
      confirmBtn.innerHTML = '<span>Deleting Subject...</span>';
    }

    try {
      const res = await window.API.delete(`/api/subjects/${subjectId}`);

      if (!res.ok) {
        if (res.status === 409) {
          const msg = res.data?.message || 'Cannot delete subject: Foreign-key integrity prevents deletion.';
          if (errorNotice) {
            errorNotice.style.display = 'flex';
            errorNotice.innerHTML = `
              <span data-icon="alert-triangle" data-width="16" data-height="16" style="flex-shrink: 0; margin-top: 2px;"></span>
              <div><strong>Referential Restriction:</strong> ${escapeHTML(msg)}</div>
            `;
            if (window.Icons) window.Icons.renderAll(errorNotice);
          }
          window.Toast?.error('Deletion Blocked', msg);
          return;
        }
        throw new Error(res.data?.message || 'Failed to delete subject.');
      }

      window.Toast?.success('Subject Deleted', res.data?.message || 'Subject deleted successfully.');
      closeDeleteModal();
      await loadSubjects();
    } catch (err) {
      console.error('Error deleting subject:', err);
      if (errorNotice) {
        errorNotice.style.display = 'flex';
        errorNotice.innerHTML = `
          <span data-icon="alert-circle" data-width="16" data-height="16" style="flex-shrink: 0; margin-top: 2px;"></span>
          <div>${escapeHTML(err.message || 'Unable to delete subject.')}</div>
        `;
        if (window.Icons) window.Icons.renderAll(errorNotice);
      }
      window.Toast?.error('Deletion Error', err.message || 'Failed to delete subject.');
    } finally {
      if (confirmBtn) {
        confirmBtn.disabled = false;
        confirmBtn.innerHTML = '<span>Delete Subject</span>';
      }
    }
  }

  // --- Event Binding ---

  function bindEvents() {
    // 1. Search Input (Debounced)
    const searchInput = document.getElementById('sub-search-input');
    if (searchInput) {
      let debounceTimer = null;
      searchInput.addEventListener('input', (e) => {
        clearTimeout(debounceTimer);
        debounceTimer = setTimeout(() => {
          currentSearchQuery = e.target.value.trim();
          filterAndRender();
        }, 150);
      });
    }

    // 2. Department Filter Dropdown
    const deptSelect = document.getElementById('sub-filter-dept');
    if (deptSelect) {
      deptSelect.addEventListener('change', (e) => {
        currentDeptFilter = e.target.value;
        filterAndRender();
      });
    }

    // 3. Credits Filter Dropdown
    const creditsSelect = document.getElementById('sub-filter-credits');
    if (creditsSelect) {
      creditsSelect.addEventListener('change', (e) => {
        currentCreditsFilter = e.target.value;
        filterAndRender();
      });
    }

    // 4. Usage Filter Dropdown
    const usageSelect = document.getElementById('sub-filter-usage');
    if (usageSelect) {
      usageSelect.addEventListener('change', (e) => {
        currentUsageFilter = e.target.value;
        filterAndRender();
      });
    }

    // 5. Sort Select
    const sortSelect = document.getElementById('sub-sort-select');
    if (sortSelect) {
      sortSelect.addEventListener('change', (e) => {
        currentSort = e.target.value;
        filterAndRender();
      });
    }

    // 6. Reset Filters Button
    const resetBtn = document.getElementById('btn-sub-clear-filters');
    if (resetBtn) {
      resetBtn.addEventListener('click', () => {
        currentSearchQuery = '';
        currentDeptFilter = 'all';
        currentCreditsFilter = 'all';
        currentUsageFilter = 'all';
        currentSort = 'code-asc';

        if (searchInput) searchInput.value = '';
        if (deptSelect) deptSelect.value = 'all';
        if (creditsSelect) creditsSelect.value = 'all';
        if (usageSelect) usageSelect.value = 'all';
        if (sortSelect) sortSelect.value = 'code-asc';

        filterAndRender();
      });
    }

    // 7. Open Create Modal triggers
    document.querySelectorAll('[data-open-modal="modal-create-subject"]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.preventDefault();
        openCreateModal();
      });
    });

    const emptyCreateBtn = document.getElementById('btn-create-sub-empty-state');
    if (emptyCreateBtn) {
      emptyCreateBtn.addEventListener('click', openCreateModal);
    }

    // 8. Submit Create Form
    const createSubmitBtn = document.getElementById('sub-create-submit-btn');
    if (createSubmitBtn) {
      createSubmitBtn.addEventListener('click', (e) => {
        e.preventDefault();
        handleCreateSubject();
      });
    }

    const createForm = document.getElementById('form-create-subject');
    if (createForm) {
      createForm.addEventListener('submit', (e) => {
        e.preventDefault();
        handleCreateSubject();
      });
    }

    // Auto-uppercase subject code on input
    const createCodeInput = document.getElementById('sub-create-code');
    if (createCodeInput) {
      createCodeInput.addEventListener('input', (e) => {
        const start = e.target.selectionStart;
        const end = e.target.selectionEnd;
        e.target.value = e.target.value.toUpperCase();
        e.target.setSelectionRange(start, end);
      });
    }

    const editCodeInput = document.getElementById('sub-edit-code');
    if (editCodeInput) {
      editCodeInput.addEventListener('input', (e) => {
        const start = e.target.selectionStart;
        const end = e.target.selectionEnd;
        e.target.value = e.target.value.toUpperCase();
        e.target.setSelectionRange(start, end);
      });
    }

    // 9. Submit Edit Form
    const editSubmitBtn = document.getElementById('sub-edit-submit-btn');
    if (editSubmitBtn) {
      editSubmitBtn.addEventListener('click', (e) => {
        e.preventDefault();
        handleEditSubject();
      });
    }

    const editForm = document.getElementById('form-edit-subject');
    if (editForm) {
      editForm.addEventListener('submit', (e) => {
        e.preventDefault();
        handleEditSubject();
      });
    }

    // 10. Table Action Delegations (Edit and Delete)
    const tableBody = document.getElementById('sub-table-body');
    if (tableBody) {
      tableBody.addEventListener('click', (e) => {
        const editBtn = e.target.closest('[data-edit-subject]');
        if (editBtn) {
          e.preventDefault();
          const subId = editBtn.getAttribute('data-edit-subject');
          openEditModal(subId);
          return;
        }

        const deleteBtn = e.target.closest('[data-delete-subject]');
        if (deleteBtn) {
          e.preventDefault();
          const subId = deleteBtn.getAttribute('data-delete-subject');
          openDeleteModal(subId);
          return;
        }
      });
    }

    // 11. Confirm Delete Subject
    const confirmDeleteBtn = document.getElementById('sub-delete-confirm-btn');
    if (confirmDeleteBtn) {
      confirmDeleteBtn.addEventListener('click', (e) => {
        e.preventDefault();
        handleDeleteSubject();
      });
    }

    // 12. Modal Close Buttons via [data-close-modal]
    document.querySelectorAll('[data-close-modal="modal-create-subject"]').forEach(btn => {
      btn.addEventListener('click', closeCreateModal);
    });

    document.querySelectorAll('[data-close-modal="modal-edit-subject"]').forEach(btn => {
      btn.addEventListener('click', closeEditModal);
    });

    document.querySelectorAll('[data-close-modal="modal-delete-subject"]').forEach(btn => {
      btn.addEventListener('click', closeDeleteModal);
    });

    // 13. Close on Backdrop Click
    ['modal-create-subject', 'modal-edit-subject', 'modal-delete-subject'].forEach(id => {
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

    // 14. Close on Escape Key
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closeCreateModal();
        closeEditModal();
        closeDeleteModal();
      }
    });
  }

  // --- Module Initialization ---

  function init() {
    const cachedUser = window.Auth?.getUser?.();
    if (cachedUser && cachedUser.role !== 'Admin') return;

    bindEvents();
    loadSubjects();
  }

  // Auto-init when DOM is ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  // Export module interface
  window.Subjects = {
    init,
    reload: loadSubjects,
    getSubjects: () => subjectsList
  };

})();
