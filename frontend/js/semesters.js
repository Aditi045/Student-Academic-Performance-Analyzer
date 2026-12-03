/**
 * Semester Management Module
 * Student Academic Performance Analyzer - Admin Console
 *
 * Capabilities:
 * - Load and render semesters from GET /api/semesters
 * - Populate parent Academic Years from GET /api/academic-years
 * - Dynamic status evaluation (Active / Upcoming / Completed)
 * - Real-time client search (by term name, semester number, academic year)
 * - Multi-criteria filtering (by status and parent academic year)
 * - Calculate duration and institutional KPI cards
 * - Create Semester modal with strict client & server validations:
 *     * Required fields check
 *     * Valid semester_number (1–12)
 *     * end_date > start_date
 *     * Dates must fall within selected Academic Year boundaries
 *     * Uniqueness check (academic_year_id + semester_number)
 * - Edit Semester modal with pre-filled inputs and boundary checks
 * - Safe Delete confirmation with Foreign-Key RESTRICT violation notices (HTTP 409)
 * - Full XSS prevention via safe DOM construction
 */

(function () {
  'use strict';

  let semestersList = [];
  let academicYearsList = [];
  let currentSearchQuery = '';
  let currentStatusFilter = 'all';
  let currentYearFilter = 'all';

  // --- Helper Functions ---

  function formatDateForInput(dateVal) {
    if (!dateVal) return '';
    const d = new Date(dateVal);
    if (isNaN(d.getTime())) return '';
    const year = d.getFullYear();
    const month = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${year}-${month}-${day}`;
  }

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

  function calculateDurationDays(startVal, endVal) {
    const s = new Date(startVal);
    const e = new Date(endVal);
    if (isNaN(s.getTime()) || isNaN(e.getTime())) return '—';
    const diffTime = e.getTime() - s.getTime();
    const diffDays = Math.round(diffTime / (1000 * 60 * 60 * 24));
    return diffDays > 0 ? `${diffDays} days` : '1 day';
  }

  function getSemesterStatus(startVal, endVal) {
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
   * Loads academic years to populate dropdowns
   */
  async function loadAcademicYears() {
    try {
      const res = await window.API.get('/api/academic-years');
      if (res.ok && res.data && Array.isArray(res.data.data)) {
        academicYearsList = res.data.data;
        populateAcademicYearDropdowns();
      }
    } catch (err) {
      console.warn('Failed to load academic years for dropdowns:', err);
    }
  }

  /**
   * Populates filter dropdown and modal selects with academic years
   */
  function populateAcademicYearDropdowns() {
    const filterSelect = document.getElementById('sem-filter-ay');
    const createSelect = document.getElementById('sem-create-ay');
    const editSelect = document.getElementById('sem-edit-ay');

    // 1. Populate Table Filter
    if (filterSelect) {
      const currentVal = filterSelect.value;
      filterSelect.innerHTML = '<option value="all">All Academic Years</option>';
      academicYearsList.forEach(ay => {
        const opt = document.createElement('option');
        opt.value = ay.year_id;
        opt.textContent = ay.year_name;
        filterSelect.appendChild(opt);
      });
      if (currentVal && Array.from(filterSelect.options).some(o => o.value === currentVal)) {
        filterSelect.value = currentVal;
      }
    }

    // 2. Populate Create Modal Dropdown
    if (createSelect) {
      createSelect.innerHTML = '<option value="">-- Select Academic Calendar Year --</option>';
      if (academicYearsList.length === 0) {
        createSelect.innerHTML = '<option value="">No academic years available (Create one first)</option>';
      } else {
        academicYearsList.forEach(ay => {
          const opt = document.createElement('option');
          opt.value = ay.year_id;
          opt.textContent = `${ay.year_name} (${formatDateDisplay(ay.start_date)} - ${formatDateDisplay(ay.end_date)})`;
          opt.setAttribute('data-start', formatDateForInput(ay.start_date));
          opt.setAttribute('data-end', formatDateForInput(ay.end_date));
          createSelect.appendChild(opt);
        });
      }
    }

    // 3. Populate Edit Modal Dropdown
    if (editSelect) {
      editSelect.innerHTML = '<option value="">-- Select Academic Calendar Year --</option>';
      academicYearsList.forEach(ay => {
        const opt = document.createElement('option');
        opt.value = ay.year_id;
        opt.textContent = `${ay.year_name} (${formatDateDisplay(ay.start_date)} - ${formatDateDisplay(ay.end_date)})`;
        opt.setAttribute('data-start', formatDateForInput(ay.start_date));
        opt.setAttribute('data-end', formatDateForInput(ay.end_date));
        editSelect.appendChild(opt);
      });
    }
  }

  /**
   * Loads semesters from backend API
   */
  async function loadSemesters() {
    const loadingEl = document.getElementById('sem-table-loading');
    const tableBodyEl = document.getElementById('sem-table-body');
    const countBadgeEl = document.getElementById('sem-records-count-badge');

    if (loadingEl) loadingEl.style.display = 'flex';

    try {
      // Always refresh academic years list for dropdowns and boundary validations
      await loadAcademicYears();

      const res = await window.API.get('/api/semesters');

      if (res.ok && res.data && Array.isArray(res.data.data)) {
        semestersList = res.data.data;

        // Update Summary KPI Cards
        updateSummaryKPIs(semestersList);

        // Update Count Badge
        if (countBadgeEl) {
          countBadgeEl.textContent = semestersList.length === 1
            ? '1 Semester'
            : `${semestersList.length} Semesters`;
        }

        // Render Data Table
        renderSemestersTable();
      } else {
        if (tableBodyEl) {
          tableBodyEl.innerHTML = `<tr><td colspan="7" class="text-center text-muted" style="padding: 2rem;">Error retrieving semesters. Please check your connection.</td></tr>`;
        }
      }
    } catch (err) {
      console.error('Failed to load semesters:', err);
      if (window.Toast) {
        window.Toast.error('Load Error', 'Failed to retrieve semesters from server.');
      }
    } finally {
      if (loadingEl) loadingEl.style.display = 'none';
    }
  }

  /**
   * Updates Summary KPI Cards with real database counts
   */
  function updateSummaryKPIs(list) {
    const totalEl = document.getElementById('kpi-sem-total');
    const activeEl = document.getElementById('kpi-sem-active');
    const upcomingEl = document.getElementById('kpi-sem-upcoming');
    const yearsEl = document.getElementById('kpi-sem-years');

    const totalDesc = document.getElementById('kpi-sem-total-desc');
    const activeDesc = document.getElementById('kpi-sem-active-desc');
    const upcomingDesc = document.getElementById('kpi-sem-upcoming-desc');
    const yearsDesc = document.getElementById('kpi-sem-years-desc');

    if (!totalEl) return;

    let activeCount = 0;
    let upcomingCount = 0;
    const distinctYears = new Set();

    list.forEach(sem => {
      const status = getSemesterStatus(sem.start_date, sem.end_date);
      if (status.key === 'active') activeCount++;
      else if (status.key === 'upcoming') upcomingCount++;

      if (sem.academic_year_id) {
        distinctYears.add(sem.academic_year_id);
      }
    });

    totalEl.textContent = list.length;
    activeEl.textContent = activeCount;
    upcomingEl.textContent = upcomingCount;
    yearsEl.textContent = distinctYears.size;

    if (totalDesc) totalDesc.textContent = list.length === 1 ? '1 configured term' : `${list.length} configured terms`;
    if (activeDesc) activeDesc.textContent = activeCount === 1 ? '1 term currently in session' : `${activeCount} terms currently in session`;
    if (upcomingDesc) upcomingDesc.textContent = upcomingCount === 1 ? '1 scheduled future term' : `${upcomingCount} scheduled future terms`;
    if (yearsDesc) yearsDesc.textContent = distinctYears.size === 1 ? '1 academic cycle linked' : `${distinctYears.size} academic cycles linked`;
  }

  /**
   * Renders semesters into the data table with filtering and empty state handling
   */
  function renderSemestersTable() {
    const tableBody = document.getElementById('sem-table-body');
    const tableCard = document.getElementById('sem-table-card');
    const emptyState = document.getElementById('sem-empty-state');
    const noAyState = document.getElementById('sem-no-ay-state');
    const noResultsState = document.getElementById('sem-no-results-state');

    if (!tableBody) return;

    // Filter list by search query, status filter, and academic year filter
    const q = currentSearchQuery.toLowerCase().trim();
    const filtered = semestersList.filter(sem => {
      // 1. Search Query
      if (q) {
        const termName = (sem.term_name || '').toLowerCase();
        const semNum = String(sem.semester_number || '');
        const yearName = (sem.year_name || '').toLowerCase();
        const matchesQuery = termName.includes(q) || semNum.includes(q) || yearName.includes(q);
        if (!matchesQuery) return false;
      }

      // 2. Status Filter
      if (currentStatusFilter !== 'all') {
        const status = getSemesterStatus(sem.start_date, sem.end_date);
        if (status.key !== currentStatusFilter) return false;
      }

      // 3. Academic Year Filter
      if (currentYearFilter !== 'all') {
        if (String(sem.academic_year_id) !== String(currentYearFilter)) return false;
      }

      return true;
    });

    // Handle Empty States
    if (semestersList.length === 0) {
      if (tableCard) tableCard.style.display = 'none';
      if (noResultsState) noResultsState.style.display = 'none';

      // Check if no academic years exist
      if (academicYearsList.length === 0) {
        if (emptyState) emptyState.style.display = 'none';
        if (noAyState) noAyState.style.display = 'flex';
      } else {
        if (emptyState) emptyState.style.display = 'flex';
        if (noAyState) noAyState.style.display = 'none';
      }
      return;
    }

    if (filtered.length === 0) {
      if (tableCard) tableCard.style.display = 'block';
      if (tableBody) tableBody.innerHTML = '';
      if (emptyState) emptyState.style.display = 'none';
      if (noAyState) noAyState.style.display = 'none';
      if (noResultsState) noResultsState.style.display = 'flex';
      return;
    }

    // Records exist to display
    if (tableCard) tableCard.style.display = 'block';
    if (emptyState) emptyState.style.display = 'none';
    if (noAyState) noAyState.style.display = 'none';
    if (noResultsState) noResultsState.style.display = 'none';

    // Clear previous rows
    tableBody.innerHTML = '';

    filtered.forEach(sem => {
      const status = getSemesterStatus(sem.start_date, sem.end_date);
      const isCurrentActive = status.key === 'active';

      const tr = document.createElement('tr');
      if (isCurrentActive) tr.classList.add('row-active');

      // 1. Semester / Term Name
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
      iconWrap.innerHTML = window.Icons ? window.Icons.render('clock', { width: 14, height: 14 }) : '';

      const textWrap = document.createElement('div');
      textWrap.style.display = 'flex';
      textWrap.style.flexDirection = 'column';
      textWrap.style.gap = '2px';

      const nameText = document.createElement('strong');
      nameText.style.color = 'var(--color-slate-900)';
      nameText.style.fontSize = 'var(--font-size-sm)';
      nameText.textContent = sem.term_name;

      const numBadge = document.createElement('span');
      numBadge.style.fontSize = '0.6875rem';
      numBadge.style.color = 'var(--color-slate-500)';
      numBadge.style.fontWeight = 'var(--font-weight-medium)';
      numBadge.textContent = `Semester ${sem.semester_number}`;

      textWrap.appendChild(nameText);
      textWrap.appendChild(numBadge);

      nameWrap.appendChild(iconWrap);
      nameWrap.appendChild(textWrap);
      tdName.appendChild(nameWrap);

      // 2. Academic Year
      const tdYear = document.createElement('td');
      const yearWrap = document.createElement('div');
      yearWrap.style.display = 'flex';
      yearWrap.style.alignItems = 'center';
      yearWrap.style.gap = '0.375rem';

      const yearBadge = document.createElement('span');
      yearBadge.className = 'badge badge-neutral';
      yearBadge.style.fontFamily = 'var(--font-mono)';
      yearBadge.style.fontSize = '0.75rem';
      yearBadge.textContent = sem.year_name || `AY #${sem.academic_year_id}`;

      yearWrap.appendChild(yearBadge);
      tdYear.appendChild(yearWrap);

      // 3. Start Date
      const tdStart = document.createElement('td');
      tdStart.style.fontFamily = 'var(--font-mono)';
      tdStart.style.fontSize = 'var(--font-size-xs)';
      tdStart.textContent = formatDateDisplay(sem.start_date);

      // 4. End Date
      const tdEnd = document.createElement('td');
      tdEnd.style.fontFamily = 'var(--font-mono)';
      tdEnd.style.fontSize = 'var(--font-size-xs)';
      tdEnd.textContent = formatDateDisplay(sem.end_date);

      // 5. Duration
      const tdDuration = document.createElement('td');
      tdDuration.style.fontSize = 'var(--font-size-xs)';
      tdDuration.style.color = 'var(--color-slate-500)';
      tdDuration.textContent = calculateDurationDays(sem.start_date, sem.end_date);

      // 6. Status Badge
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

      // 7. Actions
      const tdActions = document.createElement('td');
      const actionsWrap = document.createElement('div');
      actionsWrap.className = 'table-actions';

      // Edit Button
      const editBtn = document.createElement('button');
      editBtn.type = 'button';
      editBtn.className = 'btn btn-secondary btn-xs action-edit-sem';
      editBtn.setAttribute('title', `Edit ${sem.term_name}`);
      editBtn.setAttribute('data-id', sem.semester_id);
      editBtn.innerHTML = `${window.Icons ? window.Icons.render('edit', { width: 13, height: 13 }) : ''}<span>Edit</span>`;
      editBtn.addEventListener('click', () => openEditModal(sem.semester_id));

      // Delete Button
      const deleteBtn = document.createElement('button');
      deleteBtn.type = 'button';
      deleteBtn.className = 'btn btn-danger-outline btn-xs action-delete-sem';
      deleteBtn.setAttribute('title', `Delete ${sem.term_name}`);
      deleteBtn.setAttribute('data-id', sem.semester_id);
      deleteBtn.innerHTML = `${window.Icons ? window.Icons.render('trash-2', { width: 13, height: 13 }) : ''}<span>Delete</span>`;
      deleteBtn.addEventListener('click', () => openDeleteModal(sem.semester_id));

      actionsWrap.appendChild(editBtn);
      actionsWrap.appendChild(deleteBtn);
      tdActions.appendChild(actionsWrap);

      // Append row columns
      tr.appendChild(tdName);
      tr.appendChild(tdYear);
      tr.appendChild(tdStart);
      tr.appendChild(tdEnd);
      tr.appendChild(tdDuration);
      tr.appendChild(tdStatus);
      tr.appendChild(tdActions);

      tableBody.appendChild(tr);
    });
  }

  // --- Modal Management & Form Handlers ---

  /**
   * Opens the Create Semester Modal
   */
  function openCreateModal() {
    const modal = document.getElementById('modal-create-semester');
    if (!modal) return;

    // Check if any academic years exist
    if (academicYearsList.length === 0) {
      if (window.Toast) {
        window.Toast.warning('Academic Year Required', 'Please create an Academic Year before creating semesters.');
      }
      return;
    }

    clearValidationErrors(modal);

    const aySelect = document.getElementById('sem-create-ay');
    const numInput = document.getElementById('sem-create-number');
    const nameInput = document.getElementById('sem-create-term-name');
    const startInput = document.getElementById('sem-create-start');
    const endInput = document.getElementById('sem-create-end');
    const boundaryNotice = document.getElementById('sem-create-boundary-notice');

    if (aySelect) aySelect.value = '';
    if (numInput) numInput.value = '1';
    if (nameInput) nameInput.value = '';
    if (startInput) startInput.value = '';
    if (endInput) endInput.value = '';
    if (boundaryNotice) {
      boundaryNotice.style.display = 'none';
      boundaryNotice.textContent = '';
    }

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    if (aySelect) setTimeout(() => aySelect.focus(), 100);
  }

  /**
   * Handles Academic Year selection in Create Modal to update date bounds guidance
   */
  function handleCreateAyChange() {
    const aySelect = document.getElementById('sem-create-ay');
    const startInput = document.getElementById('sem-create-start');
    const endInput = document.getElementById('sem-create-end');
    const boundaryNotice = document.getElementById('sem-create-boundary-notice');

    if (!aySelect || !aySelect.value) {
      if (boundaryNotice) boundaryNotice.style.display = 'none';
      return;
    }

    const selectedAy = academicYearsList.find(y => y.year_id === Number(aySelect.value));
    if (selectedAy && boundaryNotice) {
      const sFormatted = formatDateDisplay(selectedAy.start_date);
      const eFormatted = formatDateDisplay(selectedAy.end_date);
      boundaryNotice.textContent = `Parent academic year range: ${sFormatted} to ${eFormatted}. Semester dates must fall within this window.`;
      boundaryNotice.style.display = 'block';

      // Set min and max limits on HTML date inputs
      const sInput = formatDateForInput(selectedAy.start_date);
      const eInput = formatDateForInput(selectedAy.end_date);
      if (startInput) {
        startInput.min = sInput;
        startInput.max = eInput;
      }
      if (endInput) {
        endInput.min = sInput;
        endInput.max = eInput;
      }
    }
  }

  /**
   * Handles submission of the Create Semester form
   */
  async function handleCreateSubmit(e) {
    if (e) e.preventDefault();

    const modal = document.getElementById('modal-create-semester');
    const submitBtn = document.getElementById('sem-create-submit-btn');

    const aySelect = document.getElementById('sem-create-ay');
    const numInput = document.getElementById('sem-create-number');
    const nameInput = document.getElementById('sem-create-term-name');
    const startInput = document.getElementById('sem-create-start');
    const endInput = document.getElementById('sem-create-end');

    const ayError = document.getElementById('sem-create-ay-error');
    const numError = document.getElementById('sem-create-number-error');
    const nameError = document.getElementById('sem-create-term-name-error');
    const startError = document.getElementById('sem-create-start-error');
    const endError = document.getElementById('sem-create-end-error');

    clearValidationErrors(modal);

    const yearId = aySelect ? Number(aySelect.value) : 0;
    const semNumber = numInput ? Number(numInput.value) : 0;
    const termName = nameInput ? nameInput.value.trim() : '';
    const startDate = startInput ? startInput.value.trim() : '';
    const endDate = endInput ? endInput.value.trim() : '';

    let hasErrors = false;

    // 1. Academic Year Validation
    if (!yearId || isNaN(yearId)) {
      setFieldError(aySelect, ayError, 'Please select an Academic Year.');
      hasErrors = true;
    }

    // 2. Semester Number Validation
    if (!semNumber || isNaN(semNumber) || semNumber < 1 || semNumber > 12) {
      setFieldError(numInput, numError, 'Semester number must be an integer between 1 and 12.');
      hasErrors = true;
    }

    // 3. Term Name Validation
    if (!termName) {
      setFieldError(nameInput, nameError, 'Semester/term name cannot be empty.');
      hasErrors = true;
    } else if (termName.length > 50) {
      setFieldError(nameInput, nameError, 'Term name cannot exceed 50 characters.');
      hasErrors = true;
    }

    // 4. Start Date Validation
    if (!startDate) {
      setFieldError(startInput, startError, 'Start date is required.');
      hasErrors = true;
    }

    // 5. End Date Validation
    if (!endDate) {
      setFieldError(endInput, endError, 'End date is required.');
      hasErrors = true;
    }

    // 6. Date Order Validation
    if (startDate && endDate && endDate <= startDate) {
      setFieldError(endInput, endError, 'End date must be strictly after the start date.');
      hasErrors = true;
    }

    // 7. Academic Year Boundary Validation
    if (yearId && startDate && endDate) {
      const selectedAy = academicYearsList.find(y => y.year_id === yearId);
      if (selectedAy) {
        const ayStart = formatDateForInput(selectedAy.start_date);
        const ayEnd = formatDateForInput(selectedAy.end_date);
        if (startDate < ayStart || endDate > ayEnd) {
          setFieldError(endInput, endError, `Semester dates must fall within academic year (${ayStart} to ${ayEnd}).`);
          hasErrors = true;
        }
      }
    }

    if (hasErrors) return;

    // Prevent double submission
    if (submitBtn) submitBtn.classList.add('loading');

    try {
      const payload = {
        academic_year_id: yearId,
        semester_number: semNumber,
        term_name: termName,
        start_date: startDate,
        end_date: endDate
      };

      const res = await window.API.post('/api/semesters', payload);

      if (res.ok && (res.status === 201 || res.status === 200)) {
        if (window.Toast) {
          window.Toast.success('Semester Created', `Semester ${semNumber} ('${termName}') created successfully.`);
        }
        modal.classList.remove('is-open');
        document.body.style.overflow = '';
        await loadSemesters();
      } else if (res.status === 409) {
        setFieldError(numInput, numError, res.data?.message || `Semester ${semNumber} already exists for the selected academic year.`);
        if (window.Toast) {
          window.Toast.warning('Duplicate Entry', res.data?.message || 'A semester with this number already exists for this academic year.');
        }
      } else if (res.status === 400 && res.data?.message) {
        setFieldError(endInput, endError, res.data.message);
        if (window.Toast) window.Toast.error('Validation Error', res.data.message);
      } else {
        if (window.Toast) {
          window.Toast.error('Creation Failed', res.data?.message || 'Unable to create semester.');
        }
      }
    } catch (err) {
      console.error('Error creating semester:', err);
      if (window.Toast) {
        window.Toast.error('Network Error', 'Server communication failure during semester creation.');
      }
    } finally {
      if (submitBtn) submitBtn.classList.remove('loading');
    }
  }

  /**
   * Opens the Edit Semester Modal
   */
  function openEditModal(semesterId) {
    const modal = document.getElementById('modal-edit-semester');
    if (!modal) return;

    const record = semestersList.find(s => s.semester_id === Number(semesterId));
    if (!record) {
      if (window.Toast) window.Toast.error('Not Found', 'Semester record not found.');
      return;
    }

    clearValidationErrors(modal);

    const idInput = document.getElementById('sem-edit-id');
    const aySelect = document.getElementById('sem-edit-ay');
    const numInput = document.getElementById('sem-edit-number');
    const nameInput = document.getElementById('sem-edit-term-name');
    const startInput = document.getElementById('sem-edit-start');
    const endInput = document.getElementById('sem-edit-end');
    const boundaryNotice = document.getElementById('sem-edit-boundary-notice');

    if (idInput) idInput.value = record.semester_id;
    if (aySelect) aySelect.value = record.academic_year_id;
    if (numInput) numInput.value = record.semester_number;
    if (nameInput) nameInput.value = record.term_name;
    if (startInput) startInput.value = formatDateForInput(record.start_date);
    if (endInput) endInput.value = formatDateForInput(record.end_date);

    // Update boundary notice
    const selectedAy = academicYearsList.find(y => y.year_id === Number(record.academic_year_id));
    if (selectedAy && boundaryNotice) {
      const sFormatted = formatDateDisplay(selectedAy.start_date);
      const eFormatted = formatDateDisplay(selectedAy.end_date);
      boundaryNotice.textContent = `Parent academic year range: ${sFormatted} to ${eFormatted}.`;
      boundaryNotice.style.display = 'block';

      const sInput = formatDateForInput(selectedAy.start_date);
      const eInput = formatDateForInput(selectedAy.end_date);
      if (startInput) {
        startInput.min = sInput;
        startInput.max = eInput;
      }
      if (endInput) {
        endInput.min = sInput;
        endInput.max = eInput;
      }
    }

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    if (nameInput) setTimeout(() => nameInput.focus(), 100);
  }

  /**
   * Handles Academic Year selection in Edit Modal
   */
  function handleEditAyChange() {
    const aySelect = document.getElementById('sem-edit-ay');
    const startInput = document.getElementById('sem-edit-start');
    const endInput = document.getElementById('sem-edit-end');
    const boundaryNotice = document.getElementById('sem-edit-boundary-notice');

    if (!aySelect || !aySelect.value) {
      if (boundaryNotice) boundaryNotice.style.display = 'none';
      return;
    }

    const selectedAy = academicYearsList.find(y => y.year_id === Number(aySelect.value));
    if (selectedAy && boundaryNotice) {
      const sFormatted = formatDateDisplay(selectedAy.start_date);
      const eFormatted = formatDateDisplay(selectedAy.end_date);
      boundaryNotice.textContent = `Parent academic year range: ${sFormatted} to ${eFormatted}.`;
      boundaryNotice.style.display = 'block';

      const sInput = formatDateForInput(selectedAy.start_date);
      const eInput = formatDateForInput(selectedAy.end_date);
      if (startInput) {
        startInput.min = sInput;
        startInput.max = eInput;
      }
      if (endInput) {
        endInput.min = sInput;
        endInput.max = eInput;
      }
    }
  }

  /**
   * Handles submission of the Edit Semester form
   */
  async function handleEditSubmit(e) {
    if (e) e.preventDefault();

    const modal = document.getElementById('modal-edit-semester');
    const submitBtn = document.getElementById('sem-edit-submit-btn');

    const idInput = document.getElementById('sem-edit-id');
    const aySelect = document.getElementById('sem-edit-ay');
    const numInput = document.getElementById('sem-edit-number');
    const nameInput = document.getElementById('sem-edit-term-name');
    const startInput = document.getElementById('sem-edit-start');
    const endInput = document.getElementById('sem-edit-end');

    const ayError = document.getElementById('sem-edit-ay-error');
    const numError = document.getElementById('sem-edit-number-error');
    const nameError = document.getElementById('sem-edit-term-name-error');
    const startError = document.getElementById('sem-edit-start-error');
    const endError = document.getElementById('sem-edit-end-error');

    clearValidationErrors(modal);

    const semId = idInput ? Number(idInput.value) : 0;
    const yearId = aySelect ? Number(aySelect.value) : 0;
    const semNumber = numInput ? Number(numInput.value) : 0;
    const termName = nameInput ? nameInput.value.trim() : '';
    const startDate = startInput ? startInput.value.trim() : '';
    const endDate = endInput ? endInput.value.trim() : '';

    let hasErrors = false;

    if (!semId) return;

    if (!yearId || isNaN(yearId)) {
      setFieldError(aySelect, ayError, 'Please select an Academic Year.');
      hasErrors = true;
    }

    if (!semNumber || isNaN(semNumber) || semNumber < 1 || semNumber > 12) {
      setFieldError(numInput, numError, 'Semester number must be an integer between 1 and 12.');
      hasErrors = true;
    }

    if (!termName) {
      setFieldError(nameInput, nameError, 'Semester/term name cannot be empty.');
      hasErrors = true;
    } else if (termName.length > 50) {
      setFieldError(nameInput, nameError, 'Term name cannot exceed 50 characters.');
      hasErrors = true;
    }

    if (!startDate) {
      setFieldError(startInput, startError, 'Start date is required.');
      hasErrors = true;
    }

    if (!endDate) {
      setFieldError(endInput, endError, 'End date is required.');
      hasErrors = true;
    }

    if (startDate && endDate && endDate <= startDate) {
      setFieldError(endInput, endError, 'End date must be strictly after the start date.');
      hasErrors = true;
    }

    // Boundary check
    if (yearId && startDate && endDate) {
      const selectedAy = academicYearsList.find(y => y.year_id === yearId);
      if (selectedAy) {
        const ayStart = formatDateForInput(selectedAy.start_date);
        const ayEnd = formatDateForInput(selectedAy.end_date);
        if (startDate < ayStart || endDate > ayEnd) {
          setFieldError(endInput, endError, `Semester dates must fall within academic year (${ayStart} to ${ayEnd}).`);
          hasErrors = true;
        }
      }
    }

    if (hasErrors) return;

    if (submitBtn) submitBtn.classList.add('loading');

    try {
      const payload = {
        academic_year_id: yearId,
        semester_number: semNumber,
        term_name: termName,
        start_date: startDate,
        end_date: endDate
      };

      const res = await window.API.put(`/api/semesters/${semId}`, payload);

      if (res.ok && res.status === 200) {
        if (window.Toast) {
          window.Toast.success('Semester Updated', `Semester ${semNumber} ('${termName}') updated successfully.`);
        }
        modal.classList.remove('is-open');
        document.body.style.overflow = '';
        await loadSemesters();
      } else if (res.status === 409) {
        setFieldError(numInput, numError, res.data?.message || 'A conflict occurred with this semester number.');
        if (window.Toast) {
          window.Toast.warning('Conflict', res.data?.message || 'This semester number already exists for the selected academic year.');
        }
      } else if (res.status === 400 && res.data?.message) {
        setFieldError(endInput, endError, res.data.message);
        if (window.Toast) window.Toast.error('Validation Error', res.data.message);
      } else {
        if (window.Toast) {
          window.Toast.error('Update Failed', res.data?.message || 'Unable to update semester.');
        }
      }
    } catch (err) {
      console.error('Error updating semester:', err);
      if (window.Toast) {
        window.Toast.error('Network Error', 'Server communication failure during update.');
      }
    } finally {
      if (submitBtn) submitBtn.classList.remove('loading');
    }
  }

  /**
   * Opens the Delete Confirmation Modal
   */
  function openDeleteModal(semesterId) {
    const modal = document.getElementById('modal-delete-semester');
    if (!modal) return;

    const record = semestersList.find(s => s.semester_id === Number(semesterId));
    if (!record) {
      if (window.Toast) window.Toast.error('Not Found', 'Semester record not found.');
      return;
    }

    const idInput = document.getElementById('sem-delete-id');
    const nameSpan = document.getElementById('sem-delete-name');
    const yearSpan = document.getElementById('sem-delete-year');
    const errorNotice = document.getElementById('sem-delete-error-notice');

    if (idInput) idInput.value = record.semester_id;
    if (nameSpan) nameSpan.textContent = `${record.term_name} (Semester ${record.semester_number})`;
    if (yearSpan) yearSpan.textContent = record.year_name || `AY #${record.academic_year_id}`;

    if (errorNotice) {
      errorNotice.style.display = 'none';
      errorNotice.textContent = '';
    }

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
  }

  /**
   * Handles deletion of the Semester
   */
  async function handleDeleteSubmit(e) {
    if (e) e.preventDefault();

    const modal = document.getElementById('modal-delete-semester');
    const submitBtn = document.getElementById('sem-delete-confirm-btn');
    const idInput = document.getElementById('sem-delete-id');
    const errorNotice = document.getElementById('sem-delete-error-notice');

    const semesterId = idInput ? Number(idInput.value) : 0;
    if (!semesterId) return;

    if (submitBtn) submitBtn.classList.add('loading');

    try {
      const res = await window.API.delete(`/api/semesters/${semesterId}`);

      if (res.ok && res.status === 200) {
        if (window.Toast) {
          window.Toast.success('Semester Deleted', 'The academic semester has been permanently removed.');
        }
        modal.classList.remove('is-open');
        document.body.style.overflow = '';
        await loadSemesters();
      } else if (res.status === 409) {
        // Relational Integrity Constraint Violation: Offerings or Enrollments exist
        const errorMsg = res.data?.message || 'Cannot delete semester: dependent course offerings or student enrollments exist.';
        if (errorNotice) {
          errorNotice.textContent = errorMsg;
          errorNotice.style.display = 'block';
        }
        if (window.Toast) {
          window.Toast.error('Deletion Blocked', errorMsg, 4000);
        }
      } else {
        const errorMsg = res.data?.message || 'Failed to delete semester.';
        if (errorNotice) {
          errorNotice.textContent = errorMsg;
          errorNotice.style.display = 'block';
        }
        if (window.Toast) {
          window.Toast.error('Delete Failed', errorMsg);
        }
      }
    } catch (err) {
      console.error('Error deleting semester:', err);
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
  function initSemestersModule() {
    // 1. Search Filter Listener
    const searchInput = document.getElementById('sem-search-input');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        currentSearchQuery = e.target.value.trim();
        renderSemestersTable();
      });
    }

    // 2. Academic Year Dropdown Filter
    const ayFilter = document.getElementById('sem-filter-ay');
    if (ayFilter) {
      ayFilter.addEventListener('change', (e) => {
        currentYearFilter = e.target.value;
        renderSemestersTable();
      });
    }

    // 3. Status Dropdown Filter Listener
    const statusFilter = document.getElementById('sem-status-filter');
    if (statusFilter) {
      statusFilter.addEventListener('change', (e) => {
        currentStatusFilter = e.target.value;
        renderSemestersTable();
      });
    }

    // 4. Clear Filters Action
    const clearFiltersBtn = document.getElementById('btn-sem-clear-filters');
    if (clearFiltersBtn) {
      clearFiltersBtn.addEventListener('click', () => {
        currentSearchQuery = '';
        currentStatusFilter = 'all';
        currentYearFilter = 'all';
        if (searchInput) searchInput.value = '';
        if (statusFilter) statusFilter.value = 'all';
        if (ayFilter) ayFilter.value = 'all';
        renderSemestersTable();
      });
    }

    // 5. Refresh Button Action
    const refreshBtn = document.getElementById('btn-refresh-semesters');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', async () => {
        refreshBtn.classList.add('loading');
        await loadAcademicYears();
        await loadSemesters();
        refreshBtn.classList.remove('loading');
        if (window.Toast) window.Toast.info('Refreshed', 'Semester data reloaded from database.', 1800);
      });
    }

    // 6. Open Create Modal Buttons
    const openCreateBtn = document.getElementById('btn-open-create-semester-modal');
    if (openCreateBtn) {
      openCreateBtn.addEventListener('click', openCreateModal);
    }

    const openEmptyStateCreateBtn = document.getElementById('btn-create-sem-empty-state');
    if (openEmptyStateCreateBtn) {
      openEmptyStateCreateBtn.addEventListener('click', openCreateModal);
    }

    // 7. Academic Year change in Modals
    const createAySelect = document.getElementById('sem-create-ay');
    if (createAySelect) {
      createAySelect.addEventListener('change', handleCreateAyChange);
    }

    const editAySelect = document.getElementById('sem-edit-ay');
    if (editAySelect) {
      editAySelect.addEventListener('change', handleEditAyChange);
    }

    // 8. Modal Close Buttons (data-close-modal)
    document.querySelectorAll('[data-close-modal="modal-create-semester"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const modal = document.getElementById('modal-create-semester');
        if (modal) modal.classList.remove('is-open');
        document.body.style.overflow = '';
      });
    });

    document.querySelectorAll('[data-close-modal="modal-edit-semester"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const modal = document.getElementById('modal-edit-semester');
        if (modal) modal.classList.remove('is-open');
        document.body.style.overflow = '';
      });
    });

    document.querySelectorAll('[data-close-modal="modal-delete-semester"]').forEach(btn => {
      btn.addEventListener('click', () => {
        const modal = document.getElementById('modal-delete-semester');
        if (modal) modal.classList.remove('is-open');
        document.body.style.overflow = '';
      });
    });

    // Close on backdrop click
    ['modal-create-semester', 'modal-edit-semester', 'modal-delete-semester'].forEach(id => {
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
        ['modal-create-semester', 'modal-edit-semester', 'modal-delete-semester'].forEach(id => {
          const modal = document.getElementById(id);
          if (modal && modal.classList.contains('is-open')) {
            modal.classList.remove('is-open');
            document.body.style.overflow = '';
          }
        });
      }
    });

    // 9. Form Submissions
    const createForm = document.getElementById('form-create-semester');
    if (createForm) {
      createForm.addEventListener('submit', handleCreateSubmit);
    }
    const createBtn = document.getElementById('sem-create-submit-btn');
    if (createBtn) {
      createBtn.addEventListener('click', handleCreateSubmit);
    }

    const editForm = document.getElementById('form-edit-semester');
    if (editForm) {
      editForm.addEventListener('submit', handleEditSubmit);
    }
    const editBtn = document.getElementById('sem-edit-submit-btn');
    if (editBtn) {
      editBtn.addEventListener('click', handleEditSubmit);
    }

    const deleteBtn = document.getElementById('sem-delete-confirm-btn');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', handleDeleteSubmit);
    }

    // 10. Initial Load
    loadSemesters();
  }

  // Export module to window
  window.Semesters = {
    init: initSemestersModule,
    reload: loadSemesters,
    openCreateModal,
    openEditModal,
    openDeleteModal
  };

  // Auto-init on DOMContentLoaded if inside admin page
  document.addEventListener('DOMContentLoaded', () => {
    if (document.body.getAttribute('data-expected-role') === 'Admin') {
      initSemestersModule();
    }
  });

})();
