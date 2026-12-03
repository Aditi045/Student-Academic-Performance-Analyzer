/**
 * User Accounts & Role Assignment Management Module
 * Student Academic Performance Analyzer - Admin Console
 *
 * Manages institutional accounts (/api/users):
 * - Server-paginated, searchable, filterable, sortable directory (safe fields only)
 * - Role-compliant account creation (Admin, Teacher, Student) with profile linking
 * - Role assignment & Student profile link/unlink management with integrity locks
 * - Activation/Deactivation with atomic token_version JWT invalidation
 * - Self-deactivation & last-active-Admin protection
 * - Direct Admin-initiated password reset with bcryptjs & session revocation
 */

(function () {
  'use strict';

  let usersList = [];
  let linkableProfiles = { unlinked_students: [], unlinked_teachers: [], total_teachers: 0 };

  let paginationState = { total: 0, page: 1, limit: 50, totalPages: 1 };
  let statsState = {
    total_accounts: 0,
    active_accounts: 0,
    disabled_accounts: 0,
    admin_count: 0,
    teacher_count: 0,
    student_count: 0,
    unlinked_accounts: 0
  };

  let currentSearch = '';
  let currentRoleFilter = 'all';
  let currentStatusFilter = 'all';
  let currentLinkageFilter = 'all';
  let currentSort = 'id-desc';
  let currentPage = 1;
  let currentLimit = 50;

  let isCreating = false;
  let isUpdating = false;
  let isTogglingStatus = false;
  let isResettingPwd = false;
  let activeDetailsUserId = null;

  function escapeHTML(str) {
    if (str === null || str === undefined) return '';
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#039;');
  }

  function formatDisplayDate(val, withTime = false) {
    if (!val) return 'Never';
    const d = new Date(val);
    if (isNaN(d.getTime())) return String(val);
    const opts = withTime
      ? { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
      : { year: 'numeric', month: 'short', day: 'numeric' };
    return d.toLocaleDateString(undefined, opts);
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
      currentRoleFilter !== 'all' ||
      currentStatusFilter !== 'all' ||
      currentLinkageFilter !== 'all'
    );
  }

  function getCurrentSessionUserId() {
    const u = window.Auth?.getUser?.();
    return u ? Number(u.user_id) : null;
  }

  function renderRoleBadge(role) {
    if (role === 'Admin') return '<span class="badge badge-admin">Admin</span>';
    if (role === 'Teacher') return '<span class="badge badge-teacher">Teacher</span>';
    if (role === 'Student') return '<span class="badge badge-student">Student</span>';
    return `<span class="badge badge-neutral">${escapeHTML(role)}</span>`;
  }

  function renderAccountStatusBadge(isActive) {
    return isActive
      ? '<span class="badge badge-success"><span class="status-dot status-dot-green"></span>Active</span>'
      : '<span class="badge badge-danger"><span class="status-dot status-dot-red"></span>Disabled</span>';
  }

  function renderLinkageCell(usr) {
    if (usr.role === 'Admin') {
      return '<span style="font-size: 0.78rem; color: var(--color-slate-500);">Governance Account (No Academic Link)</span>';
    }
    if (usr.is_linked && usr.linked_profile_name) {
      const statusExtra = usr.role === 'Student' && usr.student_status
        ? ` &bull; ${escapeHTML(usr.student_status)}`
        : (usr.teacher_department ? ` &bull; ${escapeHTML(usr.teacher_department)}` : '');
      return `
        <div>
          <div style="font-weight: 600; font-size: 0.8125rem; color: var(--color-slate-900);">${escapeHTML(usr.linked_profile_name)}</div>
          <div style="font-size: 0.72rem; color: var(--color-slate-500); font-family: var(--font-mono);">${escapeHTML(usr.linked_profile_code || '')}${statusExtra}</div>
        </div>
      `;
    }
    return `<span class="badge badge-warning" style="font-size: 0.7rem;">Unlinked (${escapeHTML(usr.role)} Profile Pending)</span>`;
  }

  // --- Data Loading ---

  async function loadLinkableProfiles() {
    const res = await window.API.get('/api/users/linkable-profiles').catch(() => ({ ok: false }));
    if (res.ok && res.data?.data) {
      linkableProfiles = res.data.data;
    }
  }

  async function loadUsers() {
    const emptyState = document.getElementById('usr-empty-state');
    const noResultsState = document.getElementById('usr-no-results-state');
    const errorState = document.getElementById('usr-error-state');
    const tableCard = document.getElementById('usr-table-card');
    const tableWrapper = document.getElementById('usr-table-wrapper');
    const paginationBar = document.getElementById('usr-pagination-bar');
    const tableLoading = document.getElementById('usr-table-loading');

    if (errorState) errorState.style.display = 'none';
    if (tableLoading) tableLoading.style.display = 'flex';

    try {
      const params = new URLSearchParams();
      params.set('page', String(currentPage));
      params.set('limit', String(currentLimit));
      params.set('sort', currentSort);
      if (currentSearch) params.set('search', currentSearch);
      if (currentRoleFilter !== 'all') params.set('role', currentRoleFilter);
      if (currentStatusFilter !== 'all') params.set('status', currentStatusFilter);
      if (currentLinkageFilter !== 'all') params.set('linkage', currentLinkageFilter);

      const res = await window.API.get(`/api/users?${params.toString()}`);

      if (!res.ok) {
        throw new Error(res.data?.message || 'Failed to retrieve user accounts.');
      }

      const payload = res.data?.data || {};
      usersList = Array.isArray(payload.users) ? payload.users : [];
      paginationState = payload.pagination || { total: usersList.length, page: 1, limit: currentLimit, totalPages: 1 };
      statsState = payload.stats || statsState;

      updateKPICards();

      const totalInDb = parseInt(statsState.total_accounts, 10) || 0;

      if (totalInDb === 0 && !hasActiveFilters()) {
        if (tableCard) tableCard.style.display = 'none';
        if (emptyState) emptyState.style.display = 'block';
        if (noResultsState) noResultsState.style.display = 'none';
      } else {
        if (emptyState) emptyState.style.display = 'none';
        if (tableCard) tableCard.style.display = 'block';

        if (usersList.length === 0) {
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
      console.error('loadUsers error:', err);
      if (emptyState) emptyState.style.display = 'none';
      if (tableCard) tableCard.style.display = 'block';
      if (tableWrapper) tableWrapper.style.display = 'none';
      if (paginationBar) paginationBar.style.display = 'none';
      if (errorState) {
        errorState.style.display = 'flex';
        const msgEl = document.getElementById('usr-error-message');
        if (msgEl) msgEl.textContent = err.message || 'Unable to load user accounts.';
      }
      window.Toast?.error('Data Load Error', err.message || 'Unable to load user accounts.');
    } finally {
      if (tableLoading) tableLoading.style.display = 'none';
    }
  }

  function updateKPICards() {
    const setText = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val ?? 0);
    };
    setText('kpi-usr-total', statsState.total_accounts);
    setText('kpi-usr-active', statsState.active_accounts);
    setText('kpi-usr-disabled', statsState.disabled_accounts);
    setText('kpi-usr-admin-count', statsState.admin_count);
    setText('kpi-usr-teacher-count', statsState.teacher_count);
    setText('kpi-usr-student-count', statsState.student_count);

    const hintEl = document.getElementById('kpi-usr-unlinked-hint');
    if (hintEl) {
      const unlinked = parseInt(statsState.unlinked_accounts, 10) || 0;
      hintEl.textContent = `${unlinked} unlinked profile account${unlinked === 1 ? '' : 's'}`;
    }
  }

  function updateRecordsBadge() {
    const badge = document.getElementById('usr-records-count-badge');
    if (!badge) return;
    const filteredTotal = paginationState.total;
    const dbTotal = statsState.total_accounts;
    badge.textContent = filteredTotal === dbTotal
      ? `${dbTotal} Account${dbTotal === 1 ? '' : 's'}`
      : `Showing ${filteredTotal} of ${dbTotal} Accounts`;
  }

  function renderTable() {
    const tbody = document.getElementById('usr-table-body');
    if (!tbody) return;

    const currentUid = getCurrentSessionUserId();
    tbody.innerHTML = '';
    const fragment = document.createDocumentFragment();

    usersList.forEach(usr => {
      const tr = document.createElement('tr');
      tr.setAttribute('data-id', usr.user_id);

      const isSelf = currentUid && Number(usr.user_id) === currentUid;
      const selfTag = isSelf
        ? ' <span class="badge badge-info" style="font-size: 0.62rem;">You</span>'
        : '';

      const toggleTitle = usr.is_active ? 'Disable Account' : 'Enable Account';
      const toggleIcon = usr.is_active ? 'alert-circle' : 'check-circle';
      const toggleColorClass = usr.is_active ? 'text-danger' : 'text-success';

      tr.innerHTML = `
        <td>
          <span style="font-family: var(--font-mono); font-size: 0.75rem; font-weight: 600; color: var(--color-slate-600);">#${escapeHTML(usr.user_id)}</span>
        </td>
        <td>
          <div style="font-weight: 600; font-size: 0.8125rem; color: var(--color-slate-900); word-break: break-word;">
            ${escapeHTML(usr.email)}${selfTag}
          </div>
          <div style="font-size: 0.7rem; color: var(--color-slate-500);">
            Created ${escapeHTML(formatDisplayDate(usr.created_at, false))}
          </div>
        </td>
        <td>${renderRoleBadge(usr.role)}</td>
        <td>${renderLinkageCell(usr)}</td>
        <td>
          <div style="font-size: 0.78rem; color: var(--color-slate-800);">${escapeHTML(formatDisplayDate(usr.last_login, true))}</div>
          <div style="font-size: 0.68rem; color: var(--color-slate-400);">Last authentication</div>
        </td>
        <td>${renderAccountStatusBadge(usr.is_active)}</td>
        <td style="text-align: right;">
          <div style="display: inline-flex; align-items: center; gap: 4px; justify-content: flex-end;">
            <button type="button" class="btn-icon btn-usr-view" data-id="${escapeHTML(usr.user_id)}" title="View Account Details" aria-label="View account ${escapeHTML(usr.email)}">
              <span data-icon="eye" data-width="15" data-height="15"></span>
            </button>
            <button type="button" class="btn-icon btn-usr-edit" data-id="${escapeHTML(usr.user_id)}" title="Edit Account / Link Profile" aria-label="Edit account ${escapeHTML(usr.email)}">
              <span data-icon="edit" data-width="15" data-height="15"></span>
            </button>
            <button type="button" class="btn-icon btn-usr-reset-pwd" data-id="${escapeHTML(usr.user_id)}" title="Reset Password" aria-label="Reset password for ${escapeHTML(usr.email)}">
              <span data-icon="lock" data-width="15" data-height="15"></span>
            </button>
            <button type="button" class="btn-icon ${toggleColorClass} btn-usr-toggle-status" data-id="${escapeHTML(usr.user_id)}" title="${escapeHTML(toggleTitle)}" aria-label="${escapeHTML(toggleTitle)} ${escapeHTML(usr.email)}">
              <span data-icon="${toggleIcon}" data-width="15" data-height="15"></span>
            </button>
          </div>
        </td>
      `;

      fragment.appendChild(tr);
    });

    tbody.appendChild(fragment);
    window.Icons?.renderAll?.(tbody);

    tbody.querySelectorAll('.btn-usr-view').forEach(btn => {
      btn.addEventListener('click', () => openDetailsModal(btn.getAttribute('data-id')));
    });
    tbody.querySelectorAll('.btn-usr-edit').forEach(btn => {
      btn.addEventListener('click', () => openEditModal(btn.getAttribute('data-id')));
    });
    tbody.querySelectorAll('.btn-usr-reset-pwd').forEach(btn => {
      btn.addEventListener('click', () => openResetPasswordModal(btn.getAttribute('data-id')));
    });
    tbody.querySelectorAll('.btn-usr-toggle-status').forEach(btn => {
      btn.addEventListener('click', () => openStatusModal(btn.getAttribute('data-id')));
    });
  }

  function renderPagination() {
    const summaryEl = document.getElementById('usr-pagination-summary');
    const pagesContainer = document.getElementById('usr-page-numbers');
    const prevBtn = document.getElementById('usr-prev-page');
    const nextBtn = document.getElementById('usr-next-page');

    const { total, page, limit, totalPages } = paginationState;
    const startItem = total === 0 ? 0 : (page - 1) * limit + 1;
    const endItem = Math.min(page * limit, total);

    if (summaryEl) {
      summaryEl.textContent = `Showing ${startItem}–${endItem} of ${total} account${total === 1 ? '' : 's'}`;
    }

    if (prevBtn) {
      prevBtn.disabled = page <= 1;
      prevBtn.onclick = () => {
        if (currentPage > 1) {
          currentPage--;
          loadUsers();
        }
      };
    }

    if (nextBtn) {
      nextBtn.disabled = page >= totalPages;
      nextBtn.onclick = () => {
        if (currentPage < totalPages) {
          currentPage++;
          loadUsers();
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
            loadUsers();
          }
        });
        pagesContainer.appendChild(btn);
      }
    }
  }

  // --- Create User Modal ---

  function syncCreateRoleFields() {
    const roleVal = document.getElementById('usr-create-role')?.value || 'Admin';
    const adminNotice = document.getElementById('usr-create-admin-notice');
    const studentGroup = document.getElementById('usr-create-student-group');
    const teacherGroup = document.getElementById('usr-create-teacher-group');

    if (adminNotice) adminNotice.style.display = roleVal === 'Admin' ? 'flex' : 'none';
    if (studentGroup) studentGroup.style.display = roleVal === 'Student' ? 'block' : 'none';
    if (teacherGroup) teacherGroup.style.display = roleVal === 'Teacher' ? 'block' : 'none';
  }

  function populateCreateLinkSelectors() {
    const stuSel = document.getElementById('usr-create-student');
    if (stuSel) {
      stuSel.innerHTML = '<option value="">Leave Unlinked (Link later in Students module)</option>';
      (linkableProfiles.unlinked_students || []).forEach(s => {
        const opt = document.createElement('option');
        opt.value = String(s.student_id);
        opt.textContent = `${s.roll_number} — ${s.first_name} ${s.last_name} (${s.status})`;
        stuSel.appendChild(opt);
      });
    }

    const tchSel = document.getElementById('usr-create-teacher');
    if (tchSel) {
      tchSel.innerHTML = '<option value="">Standalone Teacher Account (Link in Teachers module)</option>';
      (linkableProfiles.unlinked_teachers || []).forEach(t => {
        const opt = document.createElement('option');
        opt.value = String(t.teacher_id);
        opt.textContent = `${t.teacher_code} — ${t.first_name} ${t.last_name} (${t.department})`;
        tchSel.appendChild(opt);
      });
    }
  }

  async function openCreateModal() {
    const modal = document.getElementById('modal-create-user');
    if (!modal) return;

    await loadLinkableProfiles();

    const form = document.getElementById('form-create-user');
    if (form) form.reset();
    clearValidationErrors(modal);

    document.getElementById('usr-create-role').value = 'Admin';
    populateCreateLinkSelectors();
    syncCreateRoleFields();

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    window.Icons?.renderAll?.(modal);
    setTimeout(() => document.getElementById('usr-create-email')?.focus(), 60);
  }

  function closeCreateModal() {
    const modal = document.getElementById('modal-create-user');
    if (modal) modal.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  async function handleCreateUser() {
    if (isCreating) return;
    const modal = document.getElementById('modal-create-user');
    clearValidationErrors(modal);

    const roleEl = document.getElementById('usr-create-role');
    const emailEl = document.getElementById('usr-create-email');
    const pwdEl = document.getElementById('usr-create-password');
    const confirmEl = document.getElementById('usr-create-confirm-password');
    const stuEl = document.getElementById('usr-create-student');
    const tchEl = document.getElementById('usr-create-teacher');

    const roleVal = roleEl?.value;
    const emailVal = (emailEl?.value || '').trim().toLowerCase();
    const pwdVal = pwdEl?.value || '';
    const confirmVal = confirmEl?.value || '';

    let valid = true;
    if (!roleVal) {
      setFieldError(roleEl, document.getElementById('usr-create-role-error'), 'Select a role.');
      valid = false;
    }
    if (!emailVal || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal)) {
      setFieldError(emailEl, document.getElementById('usr-create-email-error'), 'Enter a valid email address.');
      valid = false;
    }
    if (pwdVal.length < 12) {
      setFieldError(pwdEl, document.getElementById('usr-create-password-error'), 'Password must be at least 12 characters long.');
      valid = false;
    }
    if (pwdVal !== confirmVal) {
      setFieldError(confirmEl, document.getElementById('usr-create-confirm-password-error'), 'Passwords do not match.');
      valid = false;
    }
    if (!valid) return;

    const payload = {
      email: emailVal,
      password: pwdVal,
      role: roleVal
    };
    if (roleVal === 'Student' && stuEl?.value) {
      payload.student_id = parseInt(stuEl.value, 10);
    }
    if (roleVal === 'Teacher' && tchEl?.value) {
      payload.teacher_id = parseInt(tchEl.value, 10);
    }

    const btn = document.getElementById('usr-create-submit-btn');
    const origHtml = btn ? btn.innerHTML : '';
    isCreating = true;
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner spinner-sm" style="border-top-color: #fff;"></span> Creating...';
    }

    try {
      const res = await window.API.post('/api/users', payload);
      if (!res.ok) {
        const msg = res.data?.message || 'Failed to create account.';
        if (res.status === 409 && msg.toLowerCase().includes('email')) {
          setFieldError(emailEl, document.getElementById('usr-create-email-error'), msg);
        } else if (roleVal === 'Student' && (res.status === 409 || msg.toLowerCase().includes('student'))) {
          setFieldError(stuEl, document.getElementById('usr-create-student-error'), msg);
        } else {
          window.Toast?.error('Creation Error', msg);
        }
        return;
      }

      closeCreateModal();
      window.Toast?.success('Account Created', `${roleVal} account created cleanly.`);
      await loadUsers();
      if (typeof window.Students?.reload === 'function') window.Students.reload();
      if (typeof window.Teachers?.reload === 'function') window.Teachers.reload();
    } catch (err) {
      window.Toast?.error('Request Failed', err.message || 'Unable to create user account.');
    } finally {
      isCreating = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  }

  // --- Details Modal ---

  async function openDetailsModal(userId) {
    const modal = document.getElementById('modal-details-user');
    if (!modal) return;

    activeDetailsUserId = userId;
    const loadingEl = document.getElementById('usr-details-loading');
    const contentEl = document.getElementById('usr-details-content');

    if (loadingEl) loadingEl.style.display = 'flex';
    if (contentEl) contentEl.style.display = 'none';

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';

    try {
      const res = await window.API.get(`/api/users/${encodeURIComponent(userId)}`);
      if (!res.ok) throw new Error(res.data?.message || 'Unable to load account details.');

      const usr = res.data?.data;
      if (!usr) throw new Error('Account details missing.');

      const setText = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.textContent = val;
      };

      setText('usr-details-email', usr.email);
      setText('usr-details-id', `#${usr.user_id}`);
      setText('usr-details-last-login', formatDisplayDate(usr.last_login, true));
      setText('usr-details-created', formatDisplayDate(usr.created_at, true));

      const roleWrap = document.getElementById('usr-details-role-wrap');
      if (roleWrap) roleWrap.innerHTML = renderRoleBadge(usr.role);

      const statusWrap = document.getElementById('usr-details-status-wrap');
      if (statusWrap) statusWrap.innerHTML = renderAccountStatusBadge(usr.is_active);

      const linkBox = document.getElementById('usr-details-linkage-box');
      if (linkBox) {
        if (usr.role === 'Admin') {
          linkBox.innerHTML = '<strong>Administrative Oversight Account</strong> — Governance accounts cannot be bound to Student or Teacher profiles.';
        } else if (usr.is_linked && usr.role === 'Student') {
          linkBox.innerHTML = `
            <div><strong>Linked Student Profile:</strong> ${escapeHTML(usr.linked_profile_name)} (${escapeHTML(usr.student_roll_number)})</div>
            <div style="font-size: var(--font-size-xs); color: var(--color-slate-500); margin-top: 4px;">
              Student Academic Status: <strong>${escapeHTML(usr.student_status || 'Unknown')}</strong> &bull; Student ID #${escapeHTML(usr.student_id)}
            </div>
          `;
        } else if (usr.is_linked && usr.role === 'Teacher') {
          linkBox.innerHTML = `
            <div><strong>Linked Faculty Profile:</strong> ${escapeHTML(usr.linked_profile_name)} (${escapeHTML(usr.teacher_code)})</div>
            <div style="font-size: var(--font-size-xs); color: var(--color-slate-500); margin-top: 4px;">
              Department: <strong>${escapeHTML(usr.teacher_department || '—')}</strong>${usr.teacher_designation ? ` &bull; ${escapeHTML(usr.teacher_designation)}` : ''} &bull; Teacher ID #${escapeHTML(usr.teacher_id)}
            </div>
          `;
        } else {
          linkBox.innerHTML = `<span style="color: #92400e;"><strong>Unlinked ${escapeHTML(usr.role)} Account</strong> — Authentication requires a linked ${escapeHTML(usr.role)} profile before login succeeds.</span>`;
        }
      }

      const protNote = document.getElementById('usr-details-protection-note');
      if (protNote) {
        const isSelf = getCurrentSessionUserId() === Number(usr.user_id);
        protNote.style.display = (isSelf || usr.is_last_active_admin) ? 'flex' : 'none';
      }

      if (loadingEl) loadingEl.style.display = 'none';
      if (contentEl) contentEl.style.display = 'block';
      window.Icons?.renderAll?.(modal);
    } catch (err) {
      closeDetailsModal();
      window.Toast?.error('Details Error', err.message || 'Failed to load account details.');
    }
  }

  function closeDetailsModal() {
    const modal = document.getElementById('modal-details-user');
    if (modal) modal.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  // --- Edit / Link Profile Modal ---

  function syncEditRoleGroups(roleVal, currentUsr) {
    const stuGroup = document.getElementById('usr-edit-student-group');
    const tchGroup = document.getElementById('usr-edit-teacher-group');
    if (stuGroup) stuGroup.style.display = roleVal === 'Student' ? 'block' : 'none';
    if (tchGroup) tchGroup.style.display = (roleVal === 'Teacher' && currentUsr?.teacher_id) ? 'block' : 'none';
  }

  async function openEditModal(userId) {
    const usr = usersList.find(item => String(item.user_id) === String(userId));
    if (!usr) return;

    const modal = document.getElementById('modal-edit-user');
    if (!modal) return;

    await loadLinkableProfiles();
    clearValidationErrors(modal);

    document.getElementById('usr-edit-id').value = usr.user_id;
    document.getElementById('usr-edit-email').value = usr.email || '';

    const roleSelect = document.getElementById('usr-edit-role');
    const lockNotice = document.getElementById('usr-edit-role-lock-notice');
    const lockText = document.getElementById('usr-edit-role-lock-text');

    if (roleSelect) roleSelect.value = usr.role;

    const isSelf = getCurrentSessionUserId() === Number(usr.user_id);
    const hasTeacherProfile = Boolean(usr.teacher_id);
    const roleLocked = isSelf || hasTeacherProfile;

    if (roleSelect) roleSelect.disabled = roleLocked;
    if (lockNotice) {
      lockNotice.style.display = roleLocked ? 'flex' : 'none';
      if (lockText) {
        if (hasTeacherProfile) {
          lockText.textContent = 'This account is bound to a Faculty profile (teachers.user_id) and must retain the Teacher role.';
        } else if (isSelf) {
          lockText.textContent = 'Self-demotion protection: you cannot change your own Admin role while signed in.';
        }
      }
    }

    const stuSel = document.getElementById('usr-edit-student');
    if (stuSel) {
      stuSel.innerHTML = '<option value="">Unlinked (No student profile attached)</option>';
      if (usr.role === 'Student' && usr.student_id) {
        const curOpt = document.createElement('option');
        curOpt.value = String(usr.student_id);
        curOpt.textContent = `${usr.student_roll_number || 'STU'} — ${usr.linked_profile_name || 'Current Student'} (Currently Linked)`;
        stuSel.appendChild(curOpt);
      }
      (linkableProfiles.unlinked_students || []).forEach(s => {
        const opt = document.createElement('option');
        opt.value = String(s.student_id);
        opt.textContent = `${s.roll_number} — ${s.first_name} ${s.last_name} (${s.status})`;
        stuSel.appendChild(opt);
      });
      stuSel.value = usr.student_id ? String(usr.student_id) : '';
    }

    const tchDisp = document.getElementById('usr-edit-teacher-display');
    if (tchDisp) {
      tchDisp.value = usr.teacher_id
        ? `${usr.teacher_code} — ${usr.linked_profile_name} (${usr.teacher_department})`
        : 'Not linked to a Faculty profile';
    }

    syncEditRoleGroups(usr.role, usr);

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    window.Icons?.renderAll?.(modal);
  }

  function closeEditModal() {
    const modal = document.getElementById('modal-edit-user');
    if (modal) modal.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  async function handleEditUser() {
    if (isUpdating) return;
    const modal = document.getElementById('modal-edit-user');
    clearValidationErrors(modal);

    const userId = document.getElementById('usr-edit-id')?.value;
    const emailEl = document.getElementById('usr-edit-email');
    const roleEl = document.getElementById('usr-edit-role');
    const stuEl = document.getElementById('usr-edit-student');

    const emailVal = (emailEl?.value || '').trim().toLowerCase();
    const roleVal = roleEl?.value;

    if (!emailVal || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal)) {
      setFieldError(emailEl, document.getElementById('usr-edit-email-error'), 'Enter a valid email address.');
      return;
    }

    const payload = { email: emailVal };
    if (roleEl && !roleEl.disabled) {
      payload.role = roleVal;
    }
    if (roleVal === 'Student' && stuEl) {
      payload.student_id = stuEl.value ? parseInt(stuEl.value, 10) : null;
    }

    const btn = document.getElementById('usr-edit-submit-btn');
    const origHtml = btn ? btn.innerHTML : '';
    isUpdating = true;
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner spinner-sm" style="border-top-color: #fff;"></span> Saving...';
    }

    try {
      const res = await window.API.put(`/api/users/${encodeURIComponent(userId)}`, payload);
      if (!res.ok) {
        const msg = res.data?.message || 'Failed to update account.';
        if (msg.toLowerCase().includes('email')) {
          setFieldError(emailEl, document.getElementById('usr-edit-email-error'), msg);
        } else if (msg.toLowerCase().includes('student')) {
          setFieldError(stuEl, document.getElementById('usr-edit-student-error'), msg);
        } else {
          setFieldError(roleEl, document.getElementById('usr-edit-role-error'), msg);
        }
        return;
      }

      closeEditModal();
      window.Toast?.success('Account Updated', 'Account details and role/profile settings saved.');
      await loadUsers();
      if (typeof window.Students?.reload === 'function') window.Students.reload();
    } catch (err) {
      window.Toast?.error('Request Failed', err.message || 'Unable to update user account.');
    } finally {
      isUpdating = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  }

  // --- Enable / Disable Status Modal ---

  async function openStatusModal(userId) {
    const usr = usersList.find(item => String(item.user_id) === String(userId));
    if (!usr) return;

    const modal = document.getElementById('modal-status-user');
    if (!modal) return;

    const nextActive = !usr.is_active;
    const isSelf = getCurrentSessionUserId() === Number(usr.user_id);

    document.getElementById('usr-status-id').value = usr.user_id;
    document.getElementById('usr-status-target-state').value = nextActive ? '1' : '0';
    document.getElementById('usr-status-email').textContent = usr.email;
    document.getElementById('usr-status-role').textContent = usr.role;
    document.getElementById('usr-status-action-word').textContent = nextActive ? 'enable' : 'disable';

    const disableWarn = document.getElementById('usr-status-disable-warning');
    const enableInfo = document.getElementById('usr-status-enable-info');
    const blockedBox = document.getElementById('usr-status-blocked-box');
    const errBox = document.getElementById('usr-status-error-notice');
    const confirmBtn = document.getElementById('usr-status-confirm-btn');

    if (blockedBox) { blockedBox.style.display = 'none'; blockedBox.textContent = ''; }
    if (errBox) { errBox.style.display = 'none'; errBox.textContent = ''; }
    if (disableWarn) disableWarn.style.display = nextActive ? 'none' : 'flex';
    if (enableInfo) enableInfo.style.display = nextActive ? 'flex' : 'none';
    if (confirmBtn) {
      confirmBtn.disabled = false;
      confirmBtn.className = `btn btn-sm ${nextActive ? 'btn-primary' : 'btn-danger'}`;
      confirmBtn.innerHTML = `<span>${nextActive ? 'Enable Account' : 'Disable Account'}</span>`;
    }

    // Fetch authoritative detail to check last-active-admin protection
    let blockedReason = null;
    if (!nextActive && isSelf) {
      blockedReason = 'Self-deactivation blocked: You cannot disable your own active Admin session.';
    } else if (!nextActive && usr.role === 'Admin') {
      const detailRes = await window.API.get(`/api/users/${encodeURIComponent(usr.user_id)}`).catch(() => ({ ok: false }));
      if (detailRes.ok && detailRes.data?.data?.is_last_active_admin) {
        blockedReason = 'Last Active Admin Protected: At least one active Admin account must remain enabled.';
      }
    }

    if (blockedReason) {
      if (disableWarn) disableWarn.style.display = 'none';
      if (blockedBox) {
        blockedBox.style.display = 'flex';
        blockedBox.textContent = blockedReason;
      }
      if (confirmBtn) confirmBtn.disabled = true;
    }

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    window.Icons?.renderAll?.(modal);
  }

  function closeStatusModal() {
    const modal = document.getElementById('modal-status-user');
    if (modal) modal.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  async function handleConfirmStatusChange() {
    if (isTogglingStatus) return;
    const userId = document.getElementById('usr-status-id')?.value;
    const nextActive = document.getElementById('usr-status-target-state')?.value === '1';
    const errBox = document.getElementById('usr-status-error-notice');
    const btn = document.getElementById('usr-status-confirm-btn');
    const origHtml = btn ? btn.innerHTML : '';

    isTogglingStatus = true;
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner spinner-sm" style="border-top-color: #fff;"></span> Applying...';
    }

    try {
      const res = await window.API.patch(`/api/users/${encodeURIComponent(userId)}/status`, {
        is_active: nextActive
      });

      if (!res.ok) {
        if (errBox) {
          errBox.style.display = 'block';
          errBox.textContent = res.data?.message || 'Status update rejected.';
        }
        return;
      }

      closeStatusModal();
      window.Toast?.success(
        nextActive ? 'Account Enabled' : 'Account Disabled',
        res.data?.message || 'Account status updated cleanly.'
      );
      await loadUsers();
      if (typeof window.Students?.reload === 'function') window.Students.reload();
      if (typeof window.Teachers?.reload === 'function') window.Teachers.reload();
    } catch (err) {
      if (errBox) {
        errBox.style.display = 'block';
        errBox.textContent = err.message || 'Status update failed.';
      }
    } finally {
      isTogglingStatus = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  }

  // --- Password Reset Modal ---

  function openResetPasswordModal(userId) {
    const usr = usersList.find(item => String(item.user_id) === String(userId));
    if (!usr) return;

    const modal = document.getElementById('modal-reset-password-user');
    if (!modal) return;

    const form = document.getElementById('form-reset-password-user');
    if (form) form.reset();
    clearValidationErrors(modal);

    document.getElementById('usr-reset-id').value = usr.user_id;
    document.getElementById('usr-reset-target-email').textContent = usr.email;

    modal.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    window.Icons?.renderAll?.(modal);
    setTimeout(() => document.getElementById('usr-reset-password')?.focus(), 60);
  }

  function closeResetPasswordModal() {
    const modal = document.getElementById('modal-reset-password-user');
    if (modal) modal.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  async function handleResetPassword() {
    if (isResettingPwd) return;
    const modal = document.getElementById('modal-reset-password-user');
    clearValidationErrors(modal);

    const userId = document.getElementById('usr-reset-id')?.value;
    const pwdEl = document.getElementById('usr-reset-password');
    const confirmEl = document.getElementById('usr-reset-confirm');

    const pwd = pwdEl?.value || '';
    const confirmPwd = confirmEl?.value || '';

    let valid = true;
    if (pwd.length < 12) {
      setFieldError(pwdEl, document.getElementById('usr-reset-password-error'), 'New password must be at least 12 characters long.');
      valid = false;
    }
    if (pwd !== confirmPwd) {
      setFieldError(confirmEl, document.getElementById('usr-reset-confirm-error'), 'Passwords do not match.');
      valid = false;
    }
    if (!valid) return;

    const btn = document.getElementById('usr-reset-submit-btn');
    const origHtml = btn ? btn.innerHTML : '';
    isResettingPwd = true;
    if (btn) {
      btn.disabled = true;
      btn.innerHTML = '<span class="spinner spinner-sm" style="border-top-color: #fff;"></span> Resetting...';
    }

    try {
      const res = await window.API.post(`/api/users/${encodeURIComponent(userId)}/reset-password`, {
        new_password: pwd
      });

      if (!res.ok) {
        setFieldError(pwdEl, document.getElementById('usr-reset-password-error'), res.data?.message || 'Password reset failed.');
        return;
      }

      closeResetPasswordModal();
      window.Toast?.success('Password Reset Complete', res.data?.message || 'Password updated and prior JWT sessions revoked.');
      await loadUsers();
    } catch (err) {
      window.Toast?.error('Reset Failed', err.message || 'Unable to reset password.');
    } finally {
      isResettingPwd = false;
      if (btn) {
        btn.disabled = false;
        btn.innerHTML = origHtml;
      }
    }
  }

  // --- Filters & Event Binding ---

  function resetFilters() {
    currentSearch = '';
    currentRoleFilter = 'all';
    currentStatusFilter = 'all';
    currentLinkageFilter = 'all';
    currentSort = 'id-desc';
    currentPage = 1;

    const sInput = document.getElementById('usr-search-input');
    const rSel = document.getElementById('usr-filter-role');
    const stSel = document.getElementById('usr-filter-status');
    const lkSel = document.getElementById('usr-filter-linkage');
    const sortSel = document.getElementById('usr-sort-select');

    if (sInput) sInput.value = '';
    if (rSel) rSel.value = 'all';
    if (stSel) stSel.value = 'all';
    if (lkSel) lkSel.value = 'all';
    if (sortSel) sortSel.value = 'id-desc';

    loadUsers();
  }

  function bindEvents() {
    document.getElementById('btn-refresh-users')?.addEventListener('click', () => loadUsers());
    document.getElementById('btn-open-create-user')?.addEventListener('click', () => openCreateModal());
    document.getElementById('btn-create-usr-empty-state')?.addEventListener('click', () => openCreateModal());
    document.getElementById('btn-usr-reset-filters')?.addEventListener('click', resetFilters);
    document.getElementById('btn-usr-clear-filters')?.addEventListener('click', resetFilters);
    document.getElementById('btn-usr-retry')?.addEventListener('click', () => loadUsers());

    let searchTimer = null;
    document.getElementById('usr-search-input')?.addEventListener('input', (e) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        currentSearch = e.target.value.trim();
        currentPage = 1;
        loadUsers();
      }, 260);
    });

    document.getElementById('usr-filter-role')?.addEventListener('change', (e) => {
      currentRoleFilter = e.target.value;
      currentPage = 1;
      loadUsers();
    });

    document.getElementById('usr-filter-status')?.addEventListener('change', (e) => {
      currentStatusFilter = e.target.value;
      currentPage = 1;
      loadUsers();
    });

    document.getElementById('usr-filter-linkage')?.addEventListener('change', (e) => {
      currentLinkageFilter = e.target.value;
      currentPage = 1;
      loadUsers();
    });

    document.getElementById('usr-sort-select')?.addEventListener('change', (e) => {
      currentSort = e.target.value;
      currentPage = 1;
      loadUsers();
    });

    document.getElementById('usr-page-size-select')?.addEventListener('change', (e) => {
      currentLimit = parseInt(e.target.value, 10) || 50;
      currentPage = 1;
      loadUsers();
    });

    // Create modal
    document.getElementById('usr-create-role')?.addEventListener('change', () => {
      syncCreateRoleFields();
      clearValidationErrors(document.getElementById('modal-create-user'));
    });
    document.getElementById('form-create-user')?.addEventListener('input', (e) => {
      const target = e.target;
      if (target && target.classList.contains('is-invalid')) {
        target.classList.remove('is-invalid');
        const err = document.getElementById(`${target.id}-error`);
        if (err) err.textContent = '';
      }
    });
    document.getElementById('usr-create-submit-btn')?.addEventListener('click', handleCreateUser);
    document.getElementById('form-create-user')?.addEventListener('submit', (e) => {
      e.preventDefault();
      handleCreateUser();
    });

    // Details quick actions
    document.getElementById('btn-usr-details-edit')?.addEventListener('click', () => {
      const uid = activeDetailsUserId;
      closeDetailsModal();
      if (uid) openEditModal(uid);
    });
    document.getElementById('btn-usr-details-reset-pwd')?.addEventListener('click', () => {
      const uid = activeDetailsUserId;
      closeDetailsModal();
      if (uid) openResetPasswordModal(uid);
    });

    // Edit modal
    document.getElementById('usr-edit-role')?.addEventListener('change', (e) => {
      const uid = document.getElementById('usr-edit-id')?.value;
      const usr = usersList.find(item => String(item.user_id) === String(uid));
      syncEditRoleGroups(e.target.value, usr);
    });
    document.getElementById('usr-edit-submit-btn')?.addEventListener('click', handleEditUser);
    document.getElementById('form-edit-user')?.addEventListener('submit', (e) => {
      e.preventDefault();
      handleEditUser();
    });

    // Status modal
    document.getElementById('usr-status-confirm-btn')?.addEventListener('click', handleConfirmStatusChange);

    // Reset password modal
    document.getElementById('usr-reset-submit-btn')?.addEventListener('click', handleResetPassword);
    document.getElementById('form-reset-password-user')?.addEventListener('submit', (e) => {
      e.preventDefault();
      handleResetPassword();
    });

    // Close controls
    document.querySelectorAll('[data-close-modal="modal-create-user"]').forEach(b => b.addEventListener('click', closeCreateModal));
    document.querySelectorAll('[data-close-modal="modal-details-user"]').forEach(b => b.addEventListener('click', closeDetailsModal));
    document.querySelectorAll('[data-close-modal="modal-edit-user"]').forEach(b => b.addEventListener('click', closeEditModal));
    document.querySelectorAll('[data-close-modal="modal-status-user"]').forEach(b => b.addEventListener('click', closeStatusModal));
    document.querySelectorAll('[data-close-modal="modal-reset-password-user"]').forEach(b => b.addEventListener('click', closeResetPasswordModal));

    [
      'modal-create-user',
      'modal-details-user',
      'modal-edit-user',
      'modal-status-user',
      'modal-reset-password-user'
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
        closeDetailsModal();
        closeEditModal();
        closeStatusModal();
        closeResetPasswordModal();
      }
    });
  }

  function init() {
    const cachedUser = window.Auth?.getUser?.();
    if (cachedUser && cachedUser.role !== 'Admin') return;
    bindEvents();
    loadUsers();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

  window.UserAccounts = {
    init,
    reload: loadUsers,
    getUsers: () => usersList,
    openCreateModal,
    openDetailsModal,
    openEditModal,
    openStatusModal,
    openResetPasswordModal
  };
})();
