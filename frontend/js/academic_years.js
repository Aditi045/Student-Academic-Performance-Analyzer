/**
 * Academic Year Management Module
 * Student Academic Performance Analyzer
 *
 * Capabilities:
 * - Real database-driven CRUD operations via REST API (/api/academic-years)
 * - Safe DOM generation avoiding unsafe innerHTML for dynamic database text
 * - Client-side instantaneous search and status filtering
 * - Strict date validation (order, valid format, uniqueness)
 * - Foreign-key constraint protection and informative error reporting
 * - Automatic Active Term detection and synchronization with dashboard shell
 */

(function () {
  'use strict';

  let academicYearsList = [];
  let currentSearchQuery = '';
  let currentStatusFilter = 'all';

  // Format date string to YYYY-MM-DD for date inputs
  function formatDateForInput(dateVal) {
    if (!dateVal) return '';
    if (typeof dateVal === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dateVal)) {
      return dateVal;
    }
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return '';
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

  // Format date string for human readable display
  function formatDateDisplay(dateVal) {
    if (!dateVal) return '—';
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return String(dateVal);
    return d.toLocaleDateString('en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  }

  // Calculate duration in days between two dates
  function calculateDurationDays(startVal, endVal) {
    const s = new Date(startVal);
    const e = new Date(endVal);
    if (isNaN(s.getTime()) || isNaN(e.getTime())) return '—';
    const diffTime = e.getTime() - s.getTime();
    const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
    return diffDays > 0 ? `${diffDays} days` : '1 day';
  }

  // Evaluate active/upcoming/completed status relative to today's date
  function getAcademicYearStatus(startVal, endVal) {
    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    const s = new Date(startVal);
    const startDate = new Date(s.getFullYear(), s.getMonth(), s.getDate());
    const e = new Date(endVal);
    const endDate = new Date(e.getFullYear(), e.getMonth(), e.getDate());

    if (today < startDate) {
      return { key: 'upcoming', label: 'Upcoming', badgeClass: 'badge-info' };
    } else if (today > endDate) {
      return { key: 'completed', label: 'Completed', badgeClass: 'badge-neutral' };
    } else {
      return { key: 'active', label: 'Active (Current)', badgeClass: 'badge-success' };
    }
  }

  // Clear modal validation error messages
  function clearValidationErrors(modalEl) {
    if (!modalEl) return;
    modalEl.querySelectorAll('.form-error-msg').forEach(el => el.textContent = '');
    modalEl.querySelectorAll('.form-input').forEach(el => el.classList.remove('is-invalid'));
  }

  // Set field validation error
  function setFieldError(inputEl, errorEl, message) {
    if (inputEl) inputEl.classList.add('is-invalid');
    if (errorEl) errorEl.textContent = message;
  }

  /**
   * Loads academic years from backend API
   */
  async function loadAcademicYears() {
    const loadingEl = document.getElementById('ay-table-loading');
    const tableBodyEl = document.getElementById('ay-table-body');
    const countBadgeEl = document.getElementById('ay-records-count-badge');
    const kpiEl = document.getElementById('kpi-academic-years-count');
    const kpiDescEl = document.getElementById('kpi-academic-years-desc');

    if (loadingEl) loadingEl.style.display = 'flex';

    try {
      const res = await window.API.get('/api/academic-years');

      if (res.ok && res.data && Array.isArray(res.data.data)) {
        academicYearsList = res.data.data;

        // Update Overview KPI Card
        if (kpiEl) kpiEl.textContent = academicYearsList.length;
        if (kpiDescEl) {
          kpiDescEl.textContent = academicYearsList.length === 1
            ? '1 configured academic term'
            : `${academicYearsList.length} configured academic terms`;
        }

        // Update Count Badge
        if (countBadgeEl) {
          countBadgeEl.textContent = academicYearsList.length === 1
            ? '1 Academic Year'
            : `${academicYearsList.length} Academic Years`;
        }

        // Update Shell Topbar Term Indicator
        updateShellActiveTerm(academicYearsList);

        // Render Data Table
        renderAcademicYearsTable();
      } else {
        if (kpiEl) kpiEl.textContent = '—';
        if (kpiDescEl) kpiDescEl.textContent = 'Failed to load records';
        if (tableBodyEl) {
          tableBodyEl.innerHTML = `<tr><td colspan="6" class="text-center text-muted" style="padding: 2rem;">Error retrieving academic years. Please check your connection.</td></tr>`;
        }
      }
    } catch (err) {
      console.error('Failed to load academic years:', err);
      if (kpiEl) kpiEl.textContent = '—';
      if (kpiDescEl) kpiDescEl.textContent = 'Connection error';
      if (window.Toast) {
        window.Toast.error('Load Error', 'Failed to retrieve academic years from server.');
      }
    } finally {
      if (loadingEl) loadingEl.style.display = 'none';
    }
  }

  /**
   * Synchronizes active term status in the Topbar Header
   */
  function updateShellActiveTerm(years) {
    const termDot = document.getElementById('active-term-dot');
    const termText = document.getElementById('active-term-text');
    if (!termText) return;

    if (!Array.isArray(years) || years.length === 0) {
      termText.textContent = 'No Active Academic Term';
      if (termDot) termDot.className = 'status-dot status-dot-neutral';
      return;
    }

    const now = new Date();
    const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

    const activeYear = years.find(y => {
      const s = new Date(y.start_date);
      const startDate = new Date(s.getFullYear(), s.getMonth(), s.getDate());
      const e = new Date(y.end_date);
      const endDate = new Date(e.getFullYear(), e.getMonth(), e.getDate());
      return today >= startDate && today <= endDate;
    });

    if (activeYear) {
      termText.textContent = `${activeYear.year_name} • Term Active`;
      if (termDot) termDot.className = 'status-dot pulsing';
    } else {
      termText.textContent = 'No Active Academic Term';
      if (termDot) termDot.className = 'status-dot status-dot-neutral';
    }
  }

  /**
   * Renders the academic years table with safe DOM nodes
   */
  function renderAcademicYearsTable() {
    const tableBody = document.getElementById('ay-table-body');
    const tableCard = document.getElementById('ay-table-card');
    const emptyState = document.getElementById('ay-empty-state');
    const noResultsState = document.getElementById('ay-no-results-state');

    if (!tableBody) return;

    // Filter records
    const filtered = academicYearsList.filter(year => {
      // 1. Search Query
      if (currentSearchQuery) {
        const query = currentSearchQuery.toLowerCase();
        const nameMatches = year.year_name.toLowerCase().includes(query);
        if (!nameMatches) return false;
      }

      // 2. Status Filter
      if (currentStatusFilter !== 'all') {
        const status = getAcademicYearStatus(year.start_date, year.end_date);
        if (status.key !== currentStatusFilter) return false;
      }

      return true;
    });

    // Handle Empty States
    if (academicYearsList.length === 0) {
      if (tableCard) tableCard.style.display = 'none';
      if (emptyState) emptyState.style.display = 'flex';
      if (noResultsState) noResultsState.style.display = 'none';
      return;
    }

    if (filtered.length === 0) {
      if (tableCard) tableCard.style.display = 'block';
      if (tableBody) tableBody.innerHTML = '';
      if (emptyState) emptyState.style.display = 'none';
      if (noResultsState) noResultsState.style.display = 'flex';
      return;
    }

    // Records exist to display
    if (tableCard) tableCard.style.display = 'block';
    if (emptyState) emptyState.style.display = 'none';
    if (noResultsState) noResultsState.style.display = 'none';

    // Clear previous rows
    tableBody.innerHTML = '';

    filtered.forEach(year => {
      const status = getAcademicYearStatus(year.start_date, year.end_date);
      const isCurrentActive = status.key === 'active';

      const tr = document.createElement('tr');
      if (isCurrentActive) tr.classList.add('row-active');

      // 1. Academic Year Name
      const tdName = document.createElement('td');
      const nameWrap = document.createElement('div');
      nameWrap.style.display = 'flex';
      nameWrap.style.alignItems = 'center';
      nameWrap.style.gap = '0.625rem';

      const iconWrap = document.createElement('div');
      iconWrap.className = 'metric-icon-wrap';
      iconWrap.style.width = '1.875rem';
      iconWrap.style.height = '1.875rem';
      iconWrap.style.borderRadius = 'var(--radius-sm)';
      iconWrap.style.color = isCurrentActive ? 'var(--color-success)' : 'var(--color-slate-500)';
      iconWrap.innerHTML = window.Icons ? window.Icons.render('calendar', { width: 14, height: 14 }) : '';

      const nameText = document.createElement('strong');
      nameText.style.color = 'var(--color-slate-900)';
      nameText.style.fontSize = 'var(--font-size-sm)';
      nameText.textContent = year.year_name;

      nameWrap.appendChild(iconWrap);
      nameWrap.appendChild(nameText);
      tdName.appendChild(nameWrap);

      // 2. Start Date
      const tdStart = document.createElement('td');
      tdStart.style.fontFamily = 'var(--font-mono)';
      tdStart.style.fontSize = 'var(--font-size-xs)';
      tdStart.textContent = formatDateDisplay(year.start_date);

      // 3. End Date
      const tdEnd = document.createElement('td');
      tdEnd.style.fontFamily = 'var(--font-mono)';
      tdEnd.style.fontSize = 'var(--font-size-xs)';
      tdEnd.textContent = formatDateDisplay(year.end_date);

      // 4. Duration
      const tdDuration = document.createElement('td');
      tdDuration.style.fontSize = 'var(--font-size-xs)';
      tdDuration.style.color = 'var(--color-slate-500)';
      tdDuration.textContent = calculateDurationDays(year.start_date, year.end_date);

      // 5. Status Badge
      const tdStatus = document.createElement('td');
      const badge = document.createElement('span');
      badge.className = `badge ${status.badgeClass}`;

      if (isCurrentActive) {
        const dot = document.createElement('span');
        dot.className = 'status-dot pulsing';
        badge.appendChild(dot);
      } else if (status.key === 'upcoming') {
        const dot = document.createElement('span');
        dot.className = 'status-dot status-dot-neutral';
        badge.appendChild(dot);
      }

      const statusText = document.createTextNode(status.label);
      badge.appendChild(statusText);
      tdStatus.appendChild(badge);

      // 6. Actions
      const tdActions = document.createElement('td');
      const actionsWrap = document.createElement('div');
      actionsWrap.className = 'table-actions';

      // Edit Button
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-secondary btn-xs action-edit-ay';
      editBtn.setAttribute('title', `Edit ${year.year_name}`);
      editBtn.setAttribute('data-id', year.year_id);
      editBtn.innerHTML = `${window.Icons ? window.Icons.render('edit', { width: 13, height: 13 }) : ''}<span>Edit</span>`;
      editBtn.addEventListener('click', () => openEditModal(year.year_id));

      // Delete Button
      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'btn btn-danger-outline btn-xs action-delete-ay';
      deleteBtn.setAttribute('title', `Delete ${year.year_name}`);
      deleteBtn.setAttribute('data-id', year.year_id);
      deleteBtn.innerHTML = `${window.Icons ? window.Icons.render('trash-2', { width: 13, height: 13 }) : ''}<span>Delete</span>`;
      deleteBtn.addEventListener('click', () => openDeleteModal(year.year_id));

      actionsWrap.appendChild(editBtn);
      actionsWrap.appendChild(deleteBtn);
      tdActions.appendChild(actionsWrap);

      // Append row columns
      tr.appendChild(tdName);
      tr.appendChild(tdStart);
      tr.appendChild(tdEnd);
      tr.appendChild(tdDuration);
      tr.appendChild(tdStatus);
      tr.appendChild(tdActions);

      tableBody.appendChild(tr);
    });
  }

  /**
   * Opens the Create Academic Year Modal
   */
  function openCreateModal() {
    const modal = document.getElementById('modal-create-ay');
    if (!modal) return;

    clearValidationErrors(modal);

    const nameInput = document.getElementById('ay-create-name');
    const startInput = document.getElementById('ay-create-start');
    const endInput = document.getElementById('ay-create-end');

    if (nameInput) nameInput.value = '';
    if (startInput) startInput.value = '';
    if (endInput) endInput.value = '';

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    if (nameInput) setTimeout(() => nameInput.focus(), 100);
  }

  /**
   * Handles submission of the Create Academic Year form
   */
  async function handleCreateSubmit(e) {
    if (e) e.preventDefault();

    const modal = document.getElementById('modal-create-ay');
    const submitBtn = document.getElementById('ay-create-submit-btn');
    const nameInput = document.getElementById('ay-create-name');
    const startInput = document.getElementById('ay-create-start');
    const endInput = document.getElementById('ay-create-end');

    const nameError = document.getElementById('ay-create-name-error');
    const startError = document.getElementById('ay-create-start-error');
    const endError = document.getElementById('ay-create-end-error');

    clearValidationErrors(modal);

    const yearName = nameInput ? nameInput.value.trim() : '';
    const startDate = startInput ? startInput.value.trim() : '';
    const endDate = endInput ? endInput.value.trim() : '';

    let hasErrors = false;

    // Validate year_name
    if (!yearName) {
      setFieldError(nameInput, nameError, 'Academic Year name is required.');
      hasErrors = true;
    } else if (yearName.length > 20) {
      setFieldError(nameInput, nameError, 'Academic Year name cannot exceed 20 characters.');
      hasErrors = true;
    }

    // Validate start_date
    if (!startDate) {
      setFieldError(startInput, startError, 'Start date is required.');
      hasErrors = true;
    }

    // Validate end_date
    if (!endDate) {
      setFieldError(endInput, endError, 'End date is required.');
      hasErrors = true;
    } else if (startDate && endDate && endDate <= startDate) {
      setFieldError(endInput, endError, 'End date must be strictly after the start date.');
      hasErrors = true;
    }

    if (hasErrors) return;

    // Submit payload
    if (submitBtn) submitBtn.classList.add('loading');

    try {
      const res = await window.API.post('/api/academic-years', {
        year_name: yearName,
        start_date: startDate,
        end_date: endDate
      });

      if (res.ok && res.status === 201) {
        if (window.Toast) {
          window.Toast.success('Academic Year Created', `Successfully initialized ${yearName}.`);
        }
        modal.classList.remove('is-open');
        document.body.style.overflow = '';
        await loadAcademicYears();
      } else if (res.status === 409) {
        setFieldError(nameInput, nameError, res.data?.message || `Academic year '${yearName}' already exists.`);
        if (window.Toast) {
          window.Toast.warning('Duplicate Entry', res.data?.message || 'An academic year with this name already exists.');
        }
      } else if (res.status === 400 && res.data?.errors) {
        const errorMsgs = res.data.errors.join(', ');
        setFieldError(endInput, endError, errorMsgs);
        if (window.Toast) window.Toast.error('Validation Error', errorMsgs);
      } else {
        if (window.Toast) {
          window.Toast.error('Creation Failed', res.data?.message || 'Unable to create academic year.');
        }
      }
    } catch (err) {
      console.error('Error creating academic year:', err);
      if (window.Toast) {
        window.Toast.error('Network Error', 'Server communication failure during creation.');
      }
    } finally {
      if (submitBtn) submitBtn.classList.remove('loading');
    }
  }

  /**
   * Opens the Edit Academic Year Modal
   */
  function openEditModal(yearId) {
    const modal = document.getElementById('modal-edit-ay');
    if (!modal) return;

    const record = academicYearsList.find(y => y.year_id === Number(yearId));
    if (!record) {
      if (window.Toast) window.Toast.error('Not Found', 'Academic year record not found.');
      return;
    }

    clearValidationErrors(modal);

    const idInput = document.getElementById('ay-edit-id');
    const nameInput = document.getElementById('ay-edit-name');
    const startInput = document.getElementById('ay-edit-start');
    const endInput = document.getElementById('ay-edit-end');

    if (idInput) idInput.value = record.year_id;
    if (nameInput) nameInput.value = record.year_name;
    if (startInput) startInput.value = formatDateForInput(record.start_date);
    if (endInput) endInput.value = formatDateForInput(record.end_date);

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    if (nameInput) setTimeout(() => nameInput.focus(), 100);
  }

  /**
   * Handles submission of the Edit Academic Year form
   */
  async function handleEditSubmit(e) {
    if (e) e.preventDefault();

    const modal = document.getElementById('modal-edit-ay');
    const submitBtn = document.getElementById('ay-edit-submit-btn');
    const idInput = document.getElementById('ay-edit-id');
    const nameInput = document.getElementById('ay-edit-name');
    const startInput = document.getElementById('ay-edit-start');
    const endInput = document.getElementById('ay-edit-end');

    const nameError = document.getElementById('ay-edit-name-error');
    const startError = document.getElementById('ay-edit-start-error');
    const endError = document.getElementById('ay-edit-end-error');

    clearValidationErrors(modal);

    const yearId = idInput ? Number(idInput.value) : 0;
    const yearName = nameInput ? nameInput.value.trim() : '';
    const startDate = startInput ? startInput.value.trim() : '';
    const endDate = endInput ? endInput.value.trim() : '';

    let hasErrors = false;

    if (!yearName) {
      setFieldError(nameInput, nameError, 'Academic Year name cannot be empty.');
      hasErrors = true;
    } else if (yearName.length > 20) {
      setFieldError(nameInput, nameError, 'Academic Year name cannot exceed 20 characters.');
      hasErrors = true;
    }

    if (!startDate) {
      setFieldError(startInput, startError, 'Start date is required.');
      hasErrors = true;
    }

    if (!endDate) {
      setFieldError(endInput, endError, 'End date is required.');
      hasErrors = true;
    } else if (startDate && endDate && endDate <= startDate) {
      setFieldError(endInput, endError, 'End date must be strictly after the start date.');
      hasErrors = true;
    }

    if (hasErrors) return;

    if (submitBtn) submitBtn.classList.add('loading');

    try {
      const res = await window.API.put(`/api/academic-years/${yearId}`, {
        year_name: yearName,
        start_date: startDate,
        end_date: endDate
      });

      if (res.ok && res.status === 200) {
        if (window.Toast) {
          window.Toast.success('Academic Year Updated', `Updated ${yearName} details successfully.`);
        }
        modal.classList.remove('is-open');
        document.body.style.overflow = '';
        await loadAcademicYears();
      } else if (res.status === 409) {
        setFieldError(nameInput, nameError, res.data?.message || 'Another academic year with this name already exists.');
        if (window.Toast) {
          window.Toast.warning('Name Conflict', res.data?.message || 'Name conflict.');
        }
      } else if (res.status === 400 && res.data?.errors) {
        const errorMsgs = res.data.errors.join(', ');
        setFieldError(endInput, endError, errorMsgs);
        if (window.Toast) window.Toast.error('Validation Error', errorMsgs);
      } else {
        if (window.Toast) {
          window.Toast.error('Update Failed', res.data?.message || 'Failed to update academic year.');
        }
      }
    } catch (err) {
      console.error('Error updating academic year:', err);
      if (window.Toast) {
        window.Toast.error('Network Error', 'Server communication failure during update.');
      }
    } finally {
      if (submitBtn) submitBtn.classList.remove('loading');
    }
  }

  /**
   * Opens the Delete Academic Year Confirmation Modal
   */
  function openDeleteModal(yearId) {
    const modal = document.getElementById('modal-delete-ay');
    if (!modal) return;

    const record = academicYearsList.find(y => y.year_id === Number(yearId));
    if (!record) {
      if (window.Toast) window.Toast.error('Not Found', 'Academic year record not found.');
      return;
    }

    const idInput = document.getElementById('ay-delete-id');
    const nameSpan = document.getElementById('ay-delete-name');
    const errorNotice = document.getElementById('ay-delete-error-notice');

    if (idInput) idInput.value = record.year_id;
    if (nameSpan) nameSpan.textContent = record.year_name;
    if (errorNotice) {
      errorNotice.style.display = 'none';
      errorNotice.textContent = '';
    }

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
  }

  /**
   * Handles deletion of the Academic Year
   */
  async function handleDeleteSubmit(e) {
    if (e) e.preventDefault();

    const modal = document.getElementById('modal-delete-ay');
    const submitBtn = document.getElementById('ay-delete-confirm-btn');
    const idInput = document.getElementById('ay-delete-id');
    const errorNotice = document.getElementById('ay-delete-error-notice');

    const yearId = idInput ? Number(idInput.value) : 0;
    if (!yearId) return;

    if (submitBtn) submitBtn.classList.add('loading');

    try {
      const res = await window.API.delete(`/api/academic-years/${yearId}`);

      if (res.ok && res.status === 200) {
        if (window.Toast) {
          window.Toast.success('Academic Year Deleted', 'The academic year has been permanently removed.');
        }
        modal.classList.remove('is-open');
        document.body.style.overflow = '';
        await loadAcademicYears();
      } else if (res.status === 409) {
        // Relational Integrity Constraint Violation: Associated Semesters exist
        const errorMsg = res.data?.message || 'Cannot delete academic year: related semesters or course offerings exist.';
        if (errorNotice) {
          errorNotice.textContent = errorMsg;
          errorNotice.style.display = 'block';
        }
        if (window.Toast) {
          window.Toast.error('Deletion Blocked', errorMsg, 4000);
        }
      } else {
        const errorMsg = res.data?.message || 'Failed to delete academic year.';
        if (errorNotice) {
          errorNotice.textContent = errorMsg;
          errorNotice.style.display = 'block';
        }
        if (window.Toast) {
          window.Toast.error('Delete Failed', errorMsg);
        }
      }
    } catch (err) {
      console.error('Error deleting academic year:', err);
      if (window.Toast) {
        window.Toast.error('Network Error', 'Server communication failure during deletion.');
      }
    } finally {
      if (submitBtn) submitBtn.classList.remove('loading');
    }
  }

  /**
   * Initializes event listeners and binds UI controls
   */
  function initAcademicYearsModule() {
    // 1. Search Filter Listener
    const searchInput = document.getElementById('ay-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        currentSearchQuery = e.target.value.trim();
        renderAcademicYearsTable();
      });
    }

    // 2. Status Dropdown Filter Listener
    const statusFilter = document.getElementById('ay-status-filter');
    if (statusFilter) {
      statusFilter.addEventListener('change', (e) => {
        currentStatusFilter = e.target.value;
        renderAcademicYearsTable();
      });
    }

    // 3. Clear Filters Action
    const clearFiltersBtn = document.getElementById('btn-ay-clear-filters');
    if (clearFiltersBtn) {
      clearFiltersBtn.addEventListener('click', () => {
        if (searchInput) searchInput.value = '';
        if (statusFilter) statusFilter.value = 'all';
        currentSearchQuery = '';
        currentStatusFilter = 'all';
        renderAcademicYearsTable();
      });
    }

    // 4. Refresh Button
    const refreshBtn = document.getElementById('btn-refresh-ay-table');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        refreshBtn.classList.add('loading');
        await loadAcademicYears();
        refreshBtn.classList.remove('loading');
        if (window.Toast) window.Toast.info('Refreshed', 'Academic years updated from database.', 1500);
      });
    }

    // 5. Open Create Modal Triggers
    const openCreateBtns = [
      document.getElementById('btn-open-create-ay-modal'),
      document.getElementById('btn-create-ay-empty-state'),
      document.getElementById('btn-quick-new-ay')
    ];
    openCreateBtns.forEach(btn => {
      if (btn) {
        btn.addEventListener('click', (e) => {
          e.preventDefault();
          openCreateModal();
        });
      }
    });

    // 6. Modal Close Buttons
    document.querySelectorAll('[data-close-modal]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        const modalId = btn.getAttribute('data-close-modal');
        const modal = document.getElementById(modalId);
        if (modal) {
          modal.classList.remove('is-open');
          document.body.style.overflow = '';
        }
      });
    });

    // Close modal on backdrop click
    ['modal-create-ay', 'modal-edit-ay', 'modal-delete-ay'].forEach(id => {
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

    // Close on Escape key
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        ['modal-create-ay', 'modal-edit-ay', 'modal-delete-ay'].forEach(id => {
          const modal = document.getElementById(id);
          if (modal && modal.classList.contains('is-open')) {
            modal.classList.remove('is-open');
            document.body.style.overflow = '';
          }
        });
      }
    });

    // 7. Form Submissions
    const createForm = document.getElementById('form-create-ay');
    if (createForm) {
      createForm.addEventListener('submit', handleCreateSubmit);
    }
    const createBtn = document.getElementById('ay-create-submit-btn');
    if (createBtn) {
      createBtn.addEventListener('click', handleCreateSubmit);
    }

    const editForm = document.getElementById('form-edit-ay');
    if (editForm) {
      editForm.addEventListener('submit', handleEditSubmit);
    }
    const editBtn = document.getElementById('ay-edit-submit-btn');
    if (editBtn) {
      editBtn.addEventListener('click', handleEditSubmit);
    }

    const deleteBtn = document.getElementById('ay-delete-confirm-btn');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', handleDeleteSubmit);
    }

    // 8. Initial Load
    loadAcademicYears();
  }

  // Export module to window
  window.AcademicYears = {
    init: initAcademicYearsModule,
    reload: loadAcademicYears,
    openCreateModal,
    openEditModal,
    openDeleteModal
  };

  // Auto-init on DOMContentLoaded if inside admin page
  document.addEventListener('DOMContentLoaded', () => {
    if (document.body.getAttribute('data-expected-role') === 'Admin') {
      initAcademicYearsModule();
    }
  });

})();
