/**
 * Dashboard Shell Controller
 * Student Academic Performance Analyzer
 *
 * Reusable across Admin, Teacher, and Student dashboard shells:
 * - Authoritative session validation & role guard
 * - User profile context injection
 * - Dynamic time-of-day greetings
 * - Mobile responsive sidebar drawer
 * - Account details modal
 * - Topbar user dropdown menu & logout flow
 */

document.addEventListener('DOMContentLoaded', async () => {
  const expectedRole = document.body.getAttribute('data-expected-role');

  // 1. Authoritative Auth Guard: Validates session against backend
  let user = null;
  if (window.Auth) {
    user = await window.Auth.requireAuth(expectedRole);
    if (!user) return; // Redirecting...
  }

  // 2. Initialize Shell UI
  initUserContext(user);
  initGreeting();
  initSidebarDrawer();
  initDesktopSidebarCollapse();
  initAdminNavigation();
  initUserDropdown();
  initAccountModal(user);
  initLogoutButtons();
  initDashboardMetrics(user);
});

/**
 * Injects user details into header, sidebar, and welcome banner
 */
function initUserContext(user) {
  if (!user) return;

  // Resolve display name and initials
  let displayName = user.email.split('@')[0];
  let firstName = displayName;
  let initials = displayName.substring(0, 2).toUpperCase();

  if (user.role === 'Admin') {
    displayName = 'System Administrator';
    firstName = 'Administrator';
    initials = 'AD';
  } else if (user.role === 'Teacher') {
    const prof = user.profile;
    if (prof && prof.first_name) {
      displayName = `${prof.first_name} ${prof.last_name || ''}`.trim();
      firstName = prof.first_name;
      initials = `${prof.first_name[0]}${(prof.last_name || '')[0] || ''}`.toUpperCase();
    } else {
      displayName = 'Faculty Member';
      firstName = 'Professor';
      initials = 'TC';
    }
  } else if (user.role === 'Student') {
    const prof = user.profile;
    if (prof && prof.first_name) {
      displayName = `${prof.first_name} ${prof.last_name || ''}`.trim();
      firstName = prof.first_name;
      initials = `${prof.first_name[0]}${(prof.last_name || '')[0] || ''}`.toUpperCase();
    } else {
      displayName = 'Student Scholar';
      firstName = 'Student';
      initials = 'ST';
    }
  }

  // Populate all user name elements
  document.querySelectorAll('.user-display-name').forEach(el => el.textContent = displayName);
  document.querySelectorAll('.user-display-email').forEach(el => el.textContent = user.email);
  document.querySelectorAll('.greeting-user-name').forEach(el => el.textContent = firstName);

  // Set avatar initials
  document.querySelectorAll('.user-avatar-initials').forEach(el => el.textContent = initials);

  // Set role badges
  document.querySelectorAll('.user-display-role').forEach(el => {
    el.textContent = user.role;
    if (!el.classList.contains('user-profile-role')) {
      el.className = `badge badge-${user.role.toLowerCase()}`;
    }
  });

  // Set department / student scholar context tags
  if (user.role === 'Teacher') {
    const dept = (user.profile && user.profile.department)
      ? `Faculty Member • ${user.profile.department}`
      : 'Faculty Portal';
    document.querySelectorAll('.user-department-tag').forEach(el => el.textContent = dept);
  } else if (user.role === 'Student') {
    const roll = (user.profile && user.profile.roll_number)
      ? `Enrolled Scholar • Roll #${user.profile.roll_number}`
      : 'Student Scholar';
    document.querySelectorAll('.user-department-tag').forEach(el => el.textContent = roll);
  }

  // Format last login timestamp
  if (user.last_login) {
    try {
      const date = new Date(user.last_login);
      const formatted = date.toLocaleDateString(undefined, {
        month: 'short',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      });
      document.querySelectorAll('.last-login-time').forEach(el => el.textContent = formatted);
    } catch (e) {
      document.querySelectorAll('.last-login-time').forEach(el => el.textContent = 'Active now');
    }
  } else {
    document.querySelectorAll('.last-login-time').forEach(el => el.textContent = 'Current session');
  }
}

/**
 * Initializes dynamic time-of-day greeting and live date
 */
function initGreeting() {
  const greetingEl = document.getElementById('dynamic-greeting-text');
  if (greetingEl) {
    const hour = new Date().getHours();
    let greeting = 'Good day';
    if (hour < 12) greeting = 'Good morning';
    else if (hour < 17) greeting = 'Good afternoon';
    else greeting = 'Good evening';

    greetingEl.textContent = greeting;
  }

  const liveDateEl = document.getElementById('live-datetime-text');
  if (liveDateEl) {
    const now = new Date();
    liveDateEl.textContent = now.toLocaleDateString(undefined, {
      weekday: 'short',
      month: 'short',
      day: 'numeric',
      year: 'numeric'
    });
  }
}

/**
 * Mobile responsive sidebar drawer
 */
function initSidebarDrawer() {
  const sidebar = document.querySelector('.app-sidebar');
  const toggleBtn = document.querySelector('.mobile-sidebar-toggle');
  const backdrop = document.querySelector('.sidebar-backdrop');

  if (!sidebar) return;

  function openSidebar() {
    sidebar.classList.add('is-open');
    if (backdrop) backdrop.classList.add('is-open');
    document.body.style.overflow = 'hidden';
  }

  function closeSidebar() {
    sidebar.classList.remove('is-open');
    if (backdrop) backdrop.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const isOpen = sidebar.classList.contains('is-open');
      if (isOpen) closeSidebar();
      else openSidebar();
    });
  }

  if (backdrop) {
    backdrop.addEventListener('click', closeSidebar);
  }

  // Close on Escape key
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && sidebar.classList.contains('is-open')) {
      closeSidebar();
    }
  });

  // Close on nav link click in mobile view
  sidebar.querySelectorAll('.nav-link').forEach(link => {
    link.addEventListener('click', () => {
      if (window.innerWidth <= 900) {
        closeSidebar();
      }
    });
  });
}

/**
 * Desktop sidebar collapse/expand toggle
 */
function initDesktopSidebarCollapse() {
  const sidebar = document.querySelector('.app-sidebar');
  const toggleBtn = document.getElementById('desktop-sidebar-toggle');

  if (!sidebar) return;

  // Restore saved collapse state on desktop
  if (window.innerWidth > 900 && localStorage.getItem('admin_sidebar_collapsed') === '1') {
    sidebar.classList.add('is-collapsed');
  }

  if (toggleBtn) {
    toggleBtn.addEventListener('click', (e) => {
      e.preventDefault();
      const isCollapsed = sidebar.classList.toggle('is-collapsed');
      localStorage.setItem('admin_sidebar_collapsed', isCollapsed ? '1' : '0');
    });
  }
}

/**
 * Admin view switching (SPA-style between Overview, Academic Years, Semesters, Subjects, and Teachers)
 */
function initAdminNavigation() {
  const navOverview = document.getElementById('nav-item-overview');
  const navAcademicYears = document.getElementById('nav-item-academic-years');
  const navSemesters = document.getElementById('nav-item-semesters');
  const navSubjects = document.getElementById('nav-item-subjects');
  const navOfferings = document.getElementById('nav-item-offerings');
  const navTeachers = document.getElementById('nav-item-teachers');
  const navStudents = document.getElementById('nav-item-students');
  const navEnrollments = document.getElementById('nav-item-enrollments');
  const navUserAccounts = document.getElementById('nav-item-user-accounts');
  const navReports = document.getElementById('nav-item-reports');
  const btnGotoAY = document.getElementById('btn-goto-ay-manage');
  const btnGotoSem = document.getElementById('btn-goto-sem-manage');
  const btnGotoSub = document.getElementById('btn-goto-sub-manage');
  const btnGotoTeachers = document.getElementById('btn-goto-teachers');
  const btnGotoStudents = document.getElementById('btn-goto-students');
  const btnGotoOfferings = document.getElementById('btn-goto-offerings');
  const btnGotoEnrollments = document.getElementById('btn-goto-enrollments');
  const btnGotoUserAccounts = document.getElementById('btn-goto-user-accounts');

  const viewOverview = document.getElementById('view-overview');
  const viewAcademicYears = document.getElementById('view-academic-years');
  const viewSemesters = document.getElementById('view-semesters');
  const viewSubjects = document.getElementById('view-subjects');
  const viewOfferings = document.getElementById('view-offerings');
  const viewTeachers = document.getElementById('view-teachers');
  const viewStudents = document.getElementById('view-students');
  const viewEnrollments = document.getElementById('view-enrollments');
  const viewUserAccounts = document.getElementById('view-user-accounts');
  const viewReports = document.getElementById('view-reports');
  const breadcrumbCurrent = document.getElementById('breadcrumb-current-page');

  if (!viewOverview || !viewAcademicYears) return;

  function switchView(viewName) {
    // 1. Hide all views
    viewOverview.classList.remove('active');
    viewOverview.style.display = 'none';

    viewAcademicYears.classList.remove('active');
    viewAcademicYears.style.display = 'none';

    if (viewSemesters) {
      viewSemesters.classList.remove('active');
      viewSemesters.style.display = 'none';
    }

    if (viewSubjects) {
      viewSubjects.classList.remove('active');
      viewSubjects.style.display = 'none';
    }

    if (viewOfferings) {
      viewOfferings.classList.remove('active');
      viewOfferings.style.display = 'none';
    }

    if (viewTeachers) {
      viewTeachers.classList.remove('active');
      viewTeachers.style.display = 'none';
    }

    if (viewStudents) {
      viewStudents.classList.remove('active');
      viewStudents.style.display = 'none';
    }

    if (viewEnrollments) {
      viewEnrollments.classList.remove('active');
      viewEnrollments.style.display = 'none';
    }

    if (viewUserAccounts) {
      viewUserAccounts.classList.remove('active');
      viewUserAccounts.style.display = 'none';
    }

    if (viewReports) {
      viewReports.classList.remove('active');
      viewReports.style.display = 'none';
    }

    // 2. Deactivate all navigation items
    if (navOverview) navOverview.classList.remove('active');
    if (navAcademicYears) navAcademicYears.classList.remove('active');
    if (navSemesters) navSemesters.classList.remove('active');
    if (navSubjects) navSubjects.classList.remove('active');
    if (navOfferings) navOfferings.classList.remove('active');
    if (navTeachers) navTeachers.classList.remove('active');
    if (navStudents) navStudents.classList.remove('active');
    if (navEnrollments) navEnrollments.classList.remove('active');
    if (navUserAccounts) navUserAccounts.classList.remove('active');
    if (navReports) navReports.classList.remove('active');

    // 3. Activate target view
    if (viewName === 'academic-years') {
      viewAcademicYears.classList.add('active');
      viewAcademicYears.style.display = 'block';

      if (navAcademicYears) navAcademicYears.classList.add('active');
      if (breadcrumbCurrent) breadcrumbCurrent.textContent = 'Academic Years';
      window.location.hash = 'academic-years';

      if (window.AcademicYears && typeof window.AcademicYears.reload === 'function') {
        window.AcademicYears.reload();
      }
    } else if (viewName === 'semesters') {
      if (viewSemesters) {
        viewSemesters.classList.add('active');
        viewSemesters.style.display = 'block';
      }

      if (navSemesters) navSemesters.classList.add('active');
      if (breadcrumbCurrent) breadcrumbCurrent.textContent = 'Semesters';
      window.location.hash = 'semesters';

      if (window.Semesters && typeof window.Semesters.reload === 'function') {
        window.Semesters.reload();
      }
    } else if (viewName === 'subjects') {
      if (viewSubjects) {
        viewSubjects.classList.add('active');
        viewSubjects.style.display = 'block';
      }

      if (navSubjects) navSubjects.classList.add('active');
      if (breadcrumbCurrent) breadcrumbCurrent.textContent = 'Subjects';
      window.location.hash = 'subjects';

      if (window.Subjects && typeof window.Subjects.reload === 'function') {
        window.Subjects.reload();
      }
    } else if (viewName === 'offerings') {
      if (viewOfferings) {
        viewOfferings.classList.add('active');
        viewOfferings.style.display = 'block';
      }

      if (navOfferings) navOfferings.classList.add('active');
      if (breadcrumbCurrent) breadcrumbCurrent.textContent = 'Course Offerings';
      window.location.hash = 'offerings';

      if (window.Offerings && typeof window.Offerings.reload === 'function') {
        window.Offerings.reload();
      }
    } else if (viewName === 'teachers') {
      if (viewTeachers) {
        viewTeachers.classList.add('active');
        viewTeachers.style.display = 'block';
      }

      if (navTeachers) navTeachers.classList.add('active');
      if (breadcrumbCurrent) breadcrumbCurrent.textContent = 'Teachers';
      window.location.hash = 'teachers';

      if (window.Teachers && typeof window.Teachers.reload === 'function') {
        window.Teachers.reload();
      }
    } else if (viewName === 'students') {
      if (viewStudents) {
        viewStudents.classList.add('active');
        viewStudents.style.display = 'block';
      }

      if (navStudents) navStudents.classList.add('active');
      if (breadcrumbCurrent) breadcrumbCurrent.textContent = 'Students';
      window.location.hash = 'students';

      if (window.Students && typeof window.Students.reload === 'function') {
        window.Students.reload();
      }
    } else if (viewName === 'enrollments') {
      if (viewEnrollments) {
        viewEnrollments.classList.add('active');
        viewEnrollments.style.display = 'block';
      }

      if (navEnrollments) navEnrollments.classList.add('active');
      if (breadcrumbCurrent) breadcrumbCurrent.textContent = 'Enrollments';
      window.location.hash = 'enrollments';

      if (window.Enrollments && typeof window.Enrollments.reload === 'function') {
        window.Enrollments.reload();
      }
    } else if (viewName === 'user-accounts') {
      if (viewUserAccounts) {
        viewUserAccounts.classList.add('active');
        viewUserAccounts.style.display = 'block';
      }

      if (navUserAccounts) navUserAccounts.classList.add('active');
      if (breadcrumbCurrent) breadcrumbCurrent.textContent = 'User Accounts';
      window.location.hash = 'user-accounts';

      if (window.UserAccounts && typeof window.UserAccounts.reload === 'function') {
        window.UserAccounts.reload();
      }
    } else if (viewName === 'reports') {
      if (viewReports) {
        viewReports.classList.add('active');
        viewReports.style.display = 'block';
      }

      if (navReports) navReports.classList.add('active');
      if (breadcrumbCurrent) breadcrumbCurrent.textContent = 'Institution Reports';
      window.location.hash = 'reports';

      if (window.Reports && typeof window.Reports.reload === 'function') {
        window.Reports.reload();
      }
    } else {
      viewOverview.classList.add('active');
      viewOverview.style.display = 'block';

      if (navOverview) navOverview.classList.add('active');
      if (breadcrumbCurrent) breadcrumbCurrent.textContent = 'Overview';
      window.location.hash = 'overview';
    }
  }

  // Bind click events
  if (navOverview) {
    navOverview.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('overview');
    });
  }

  if (navAcademicYears) {
    navAcademicYears.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('academic-years');
    });
  }

  if (navSemesters) {
    navSemesters.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('semesters');
    });
  }

  if (navSubjects) {
    navSubjects.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('subjects');
    });
  }

  if (navOfferings) {
    navOfferings.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('offerings');
    });
  }

  if (navTeachers) {
    navTeachers.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('teachers');
    });
  }

  if (navStudents) {
    navStudents.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('students');
    });
  }

  if (navEnrollments) {
    navEnrollments.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('enrollments');
    });
  }

  if (navUserAccounts) {
    navUserAccounts.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('user-accounts');
    });
  }

  if (navReports) {
    navReports.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('reports');
    });
  }

  if (btnGotoAY) {
    btnGotoAY.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('academic-years');
    });
  }

  if (btnGotoSem) {
    btnGotoSem.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('semesters');
    });
  }

  if (btnGotoSub) {
    btnGotoSub.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('subjects');
    });
  }

  if (btnGotoTeachers) {
    btnGotoTeachers.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('teachers');
    });
  }

  if (btnGotoStudents) {
    btnGotoStudents.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('students');
    });
  }

  if (btnGotoOfferings) {
    btnGotoOfferings.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('offerings');
    });
  }

  if (btnGotoEnrollments) {
    btnGotoEnrollments.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('enrollments');
    });
  }

  if (btnGotoUserAccounts) {
    btnGotoUserAccounts.addEventListener('click', (e) => {
      e.preventDefault();
      switchView('user-accounts');
    });
  }

  // Hash route listener
  window.addEventListener('hashchange', () => {
    const hash = window.location.hash.replace('#', '');
    if (hash === 'academic-years') {
      switchView('academic-years');
    } else if (hash === 'semesters') {
      switchView('semesters');
    } else if (hash === 'subjects') {
      switchView('subjects');
    } else if (hash === 'offerings') {
      switchView('offerings');
    } else if (hash === 'teachers') {
      switchView('teachers');
    } else if (hash === 'students') {
      switchView('students');
    } else if (hash === 'enrollments') {
      switchView('enrollments');
    } else if (hash === 'user-accounts') {
      switchView('user-accounts');
    } else if (hash === 'reports') {
      switchView('reports');
    } else if (hash === 'overview' || hash === '') {
      switchView('overview');
    }
  });

  // Initial view on load based on hash
  const initialHash = window.location.hash.replace('#', '');
  if (initialHash === 'academic-years') {
    switchView('academic-years');
  } else if (initialHash === 'semesters') {
    switchView('semesters');
  } else if (initialHash === 'subjects') {
    switchView('subjects');
  } else if (initialHash === 'offerings') {
    switchView('offerings');
  } else if (initialHash === 'teachers') {
    switchView('teachers');
  } else if (initialHash === 'students') {
    switchView('students');
  } else if (initialHash === 'enrollments') {
    switchView('enrollments');
  } else if (initialHash === 'user-accounts') {
    switchView('user-accounts');
  } else if (initialHash === 'reports') {
    switchView('reports');
  } else {
    switchView('overview');
  }
}

/**
 * Topbar user dropdown menu
 */
function initUserDropdown() {
  const userPill = document.querySelector('.user-profile-pill');
  const dropdownMenu = document.querySelector('.user-dropdown-menu');

  if (!userPill || !dropdownMenu) return;

  userPill.addEventListener('click', (e) => {
    e.stopPropagation();
    dropdownMenu.classList.toggle('is-open');
  });

  // Click outside dismiss
  document.addEventListener('click', (e) => {
    if (!userPill.contains(e.target) && !dropdownMenu.contains(e.target)) {
      dropdownMenu.classList.remove('is-open');
    }
  });

  // Live system health probe for Admin System Status menu item
  const sysStatusBtn = document.getElementById('btn-admin-system-status');
  if (sysStatusBtn && window.API) {
    sysStatusBtn.addEventListener('click', async () => {
      dropdownMenu.classList.remove('is-open');
      const [mysqlRes, mongoRes] = await Promise.all([
        window.API.get('/api/db-health'),
        window.API.get('/api/mongodb-health')
      ]);
      const mysqlText = mysqlRes.ok ? `MySQL v${mysqlRes.data?.version || '8.0'} connected` : 'MySQL unavailable';
      const mongoText = mongoRes.ok ? 'MongoDB Atlas connected' : `MongoDB ${mongoRes.data?.state || 'disconnected'}`;
      if (mysqlRes.ok) {
        window.Toast?.info('System Health', `${mysqlText} • ${mongoText}`, 4000);
      } else {
        window.Toast?.error('System Health', `${mysqlText} • ${mongoText}`, 4500);
      }
    });
  }
}

/**
 * Account details modal dialog
 */
function initAccountModal(user) {
  const openTriggers = document.querySelectorAll('.open-account-modal-btn');
  const modalBackdrop = document.getElementById('account-modal');
  const closeBtn = document.getElementById('close-account-modal-btn');

  if (!modalBackdrop) return;

  function openModal() {
    // Populate modal fields
    if (user) {
      const emailEl = document.getElementById('modal-user-email');
      const roleEl = document.getElementById('modal-user-role');
      const idEl = document.getElementById('modal-user-id');
      const tokenVerEl = document.getElementById('modal-token-version');
      const profileInfoEl = document.getElementById('modal-profile-info');

      if (emailEl) emailEl.textContent = user.email;
      if (roleEl) roleEl.textContent = user.role;
      if (idEl) idEl.textContent = `#${user.user_id}`;
      if (tokenVerEl) tokenVerEl.textContent = `v${user.token_version}`;

      if (profileInfoEl) {
        if (user.role === 'Student' && user.profile) {
          profileInfoEl.textContent = `Roll No: ${user.profile.roll_number} • Status: ${user.profile.status}`;
        } else if (user.role === 'Teacher' && user.profile) {
          profileInfoEl.textContent = `Faculty Code: ${user.profile.teacher_code} • Dept: ${user.profile.department}`;
        } else if (user.role === 'Admin') {
          profileInfoEl.textContent = 'Full System Governance & Database Administration Privileges';
        }
      }
    }

    modalBackdrop.classList.add('is-open');
    document.body.style.overflow = 'hidden';
  }

  function closeModal() {
    modalBackdrop.classList.remove('is-open');
    document.body.style.overflow = '';
  }

  openTriggers.forEach(btn => {
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      // Close dropdown if open
      const dropdownMenu = document.querySelector('.user-dropdown-menu');
      if (dropdownMenu) dropdownMenu.classList.remove('is-open');
      openModal();
    });
  });

  if (closeBtn) {
    closeBtn.addEventListener('click', closeModal);
  }

  modalBackdrop.addEventListener('click', (e) => {
    if (e.target === modalBackdrop) {
      closeModal();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && modalBackdrop.classList.contains('is-open')) {
      closeModal();
    }
  });
}

/**
 * Logout button handler
 */
function initLogoutButtons() {
  const logoutButtons = document.querySelectorAll('.action-logout');
  logoutButtons.forEach(btn => {
    btn.addEventListener('click', async (e) => {
      e.preventDefault();
      if (window.Toast) {
        window.Toast.info('Signing Out', 'Invalidating session security token...', 1500);
      }
      setTimeout(async () => {
        if (window.Auth) {
          await window.Auth.logout();
        }
      }, 300);
    });
  });
}

/**
 * Loads dynamic academic term status and verified record metrics from the backend.
 * Avoids hardcoded counts or invented institutional data.
 */
async function initDashboardMetrics(user) {
  if (!user || !window.API) return;
  if (user.role === 'Student' && window.StudentPortal) return;

  // 1. Authoritative Academic Term Check
  try {
    const termRes = await window.API.get('/api/academic-years');
    const termDot = document.getElementById('active-term-dot');
    const termText = document.getElementById('active-term-text');

    if (termRes.ok && termRes.data && Array.isArray(termRes.data.data) && termRes.data.data.length > 0) {
      const years = termRes.data.data;
      const now = new Date();
      const activeYear = years.find(y => {
        const start = new Date(y.start_date);
        const end = new Date(y.end_date);
        return now >= start && now <= end;
      });

      if (activeYear) {
        if (termText) termText.textContent = `${activeYear.year_name} • Term Active`;
        if (termDot) {
          termDot.className = 'status-dot pulsing';
        }
      } else {
        if (termText) termText.textContent = 'No Active Academic Term';
        if (termDot) {
          termDot.className = 'status-dot status-dot-neutral';
        }
      }
    } else {
      const termDot = document.getElementById('active-term-dot');
      const termText = document.getElementById('active-term-text');
      if (termText) termText.textContent = 'No Active Academic Term';
      if (termDot) {
        termDot.className = 'status-dot status-dot-neutral';
      }
    }
  } catch (err) {
    console.warn('Academic year lookup deferred:', err);
  }

  // 2. Role-specific Dynamic Metrics
  if (user.role === 'Admin') {
    // Check academic years count
    try {
      const ayRes = await window.API.get('/api/academic-years');
      const ayKpi = document.getElementById('kpi-academic-years-count');
      const ayDesc = document.getElementById('kpi-academic-years-desc');
      if (ayRes.ok && ayRes.data && Array.isArray(ayRes.data.data)) {
        const count = ayRes.data.data.length;
        if (ayKpi) ayKpi.textContent = count;
        if (ayDesc) {
          ayDesc.textContent = count === 1 ? '1 configured academic term' : `${count} configured academic terms`;
        }
      } else {
        if (ayKpi) ayKpi.textContent = '—';
      }
    } catch (e) {
      console.warn('Academic years KPI lookup deferred:', e);
    }

    // Check registered students count
    try {
      const stuRes = await window.API.get('/api/students?limit=1');
      const statStudentsEl = document.getElementById('admin-stat-students');
      const statStudentsDesc = document.getElementById('admin-stat-students-desc');
      const kpiStudentsEl = document.getElementById('kpi-students-count');
      const kpiStudentsDesc = document.getElementById('kpi-students-desc');

      const stuData = stuRes.data?.data;
      if (stuRes.ok && stuData) {
        const count = stuData.pagination?.total ?? (Array.isArray(stuData.students) ? stuData.students.length : (Array.isArray(stuData) ? stuData.length : 0));
        if (statStudentsEl) statStudentsEl.textContent = count;
        if (kpiStudentsEl) kpiStudentsEl.textContent = count;
        const desc = count === 1 ? '1 student record in master catalog' : `${count} registered students in catalog`;
        if (statStudentsDesc) statStudentsDesc.textContent = desc;
        if (kpiStudentsDesc) kpiStudentsDesc.textContent = desc;
      } else {
        if (statStudentsEl) statStudentsEl.textContent = '—';
        if (kpiStudentsEl) kpiStudentsEl.textContent = '—';
      }
    } catch (e) {
      console.warn('Student metrics check deferred:', e);
    }

    // Check teachers count
    try {
      const tchRes = await window.API.get('/api/teachers');
      const kpiTeachersEl = document.getElementById('kpi-teachers-count');
      const kpiTeachersDesc = document.getElementById('kpi-teachers-desc');
      if (tchRes.ok && tchRes.data && Array.isArray(tchRes.data.data)) {
        const count = tchRes.data.data.length;
        if (kpiTeachersEl) kpiTeachersEl.textContent = count;
        if (kpiTeachersDesc) {
          kpiTeachersDesc.textContent = count === 1 ? '1 faculty member in directory' : `${count} faculty members in directory`;
        }
      }
    } catch (e) {
      console.warn('Teachers metrics check deferred:', e);
    }

    // Check subjects count
    try {
      const subRes = await window.API.get('/api/subjects');
      const kpiSubjectsEl = document.getElementById('kpi-subjects-count');
      const kpiSubjectsDesc = document.getElementById('kpi-subjects-desc');

      if (subRes.ok && subRes.data && Array.isArray(subRes.data.data)) {
        const count = subRes.data.data.length;
        if (kpiSubjectsEl) kpiSubjectsEl.textContent = count;
        if (kpiSubjectsDesc) {
          kpiSubjectsDesc.textContent = count === 1 ? '1 subject in curriculum catalog' : `${count} subjects in curriculum catalog`;
        }
      } else {
        if (kpiSubjectsEl) kpiSubjectsEl.textContent = '—';
      }
    } catch (e) {
      console.warn('Subjects KPI check deferred:', e);
    }

    // Check semester offerings count
    try {
      const offRes = await window.API.get('/api/semester-subjects');
      const statOffEl = document.getElementById('admin-stat-offerings');
      const statOffDesc = document.getElementById('admin-stat-offerings-desc');
      if (offRes.ok && offRes.data && Array.isArray(offRes.data.data)) {
        const count = offRes.data.data.length;
        if (statOffEl) statOffEl.textContent = count;
        if (statOffDesc) {
          statOffDesc.textContent = count === 1 ? '1 active course offering' : `${count} active course offerings`;
        }
      }
    } catch (e) {
      console.warn('Offerings check deferred:', e);
    }
  } else if (user.role === 'Teacher') {
    // Check assigned offerings for teacher
    try {
      const offRes = await window.API.get('/api/semester-subjects');
      const statOffEl = document.getElementById('teacher-stat-offerings');
      const statOffDesc = document.getElementById('teacher-stat-offerings-desc');
      const statStuEl = document.getElementById('teacher-stat-students');
      const statStuDesc = document.getElementById('teacher-stat-students-desc');

      if (offRes.ok && offRes.data && Array.isArray(offRes.data.data)) {
        const count = offRes.data.data.length;
        if (statOffEl) statOffEl.textContent = count > 0 ? count : '0';
        if (statOffDesc) {
          statOffDesc.textContent = count > 0 ? `${count} assigned course offerings` : '0 course offerings assigned';
        }
        if (count === 0 && statStuEl) {
          statStuEl.textContent = '0';
          if (statStuDesc) statStuDesc.textContent = '0 student enrollments in offerings';
        }
      }
    } catch (e) {
      console.warn('Teacher offerings check deferred:', e);
    }
  } else if (user.role === 'Student') {
    if (window.StudentPortal) return;
    // Check student enrollments fallback when StudentPortal script is not mounted
    try {
      const enrRes = await window.API.get('/api/enrollments');
      const statCoursesEl = document.getElementById('student-stat-courses');
      const statCoursesDesc = document.getElementById('student-stat-courses-desc');

      if (enrRes.ok && enrRes.data && Array.isArray(enrRes.data.data)) {
        const count = enrRes.data.data.length;
        if (statCoursesEl) statCoursesEl.textContent = count > 0 ? count : '0';
        if (statCoursesDesc) {
          statCoursesDesc.textContent = count > 0 ? `${count} active course enrollments` : '0 active enrollments';
        }
      }
    } catch (e) {
      console.warn('Student enrollments check deferred:', e);
    }
  }
}
