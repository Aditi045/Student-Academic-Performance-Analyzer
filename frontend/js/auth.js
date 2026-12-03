/**
 * Authentication & Session Management Module
 * Student Academic Performance Analyzer
 */

(function () {
  const TOKEN_KEY = 'auth_token';
  const USER_KEY = 'auth_user';

  function getToken() {
    return sessionStorage.getItem(TOKEN_KEY);
  }

  function getUser() {
    const raw = sessionStorage.getItem(USER_KEY);
    if (!raw) return null;
    try {
      return JSON.parse(raw);
    } catch (e) {
      return null;
    }
  }

  function setSession(token, user) {
    if (token) sessionStorage.setItem(TOKEN_KEY, token);
    if (user) sessionStorage.setItem(USER_KEY, JSON.stringify(user));
  }

  function clearSession() {
    sessionStorage.removeItem(TOKEN_KEY);
    sessionStorage.removeItem(USER_KEY);
  }

  function isAuthenticated() {
    return Boolean(getToken());
  }

  function getDashboardUrl(role) {
    switch (role) {
      case 'Admin': return '/admin';
      case 'Teacher': return '/teacher';
      case 'Student': return '/student';
      default: return '/login';
    }
  }

  /**
   * Logs in with email and password via POST /api/auth/login
   * @param {string} email
   * @param {string} password
   * @returns {Promise<{ success: boolean, message: string, user?: object }>}
   */
  async function login(email, password) {
    const res = await window.API.post('/api/auth/login', { email, password });

    if (res.ok && res.data?.token && res.data?.user) {
      setSession(res.data.token, res.data.user);
      return {
        success: true,
        message: res.data.message || 'Login successful.',
        user: res.data.user
      };
    }

    return {
      success: false,
      message: res.data?.message || res.message || 'Authentication failed. Please verify your credentials.'
    };
  }

  /**
   * Fetches latest authenticated user profile via GET /api/auth/me
   * @returns {Promise<{ success: boolean, user?: object, message?: string }>}
   */
  async function getMe() {
    const res = await window.API.get('/api/auth/me');

    if (res.ok && res.data?.user) {
      const user = res.data.user;
      setSession(null, user); // Update cached user with full profile context
      return { success: true, user };
    }

    return {
      success: false,
      message: res.data?.message || 'Failed to retrieve profile.'
    };
  }

  /**
   * Logs out user via POST /api/auth/logout and clears session storage
   */
  async function logout() {
    try {
      if (getToken()) {
        await window.API.post('/api/auth/logout', {});
      }
    } catch (err) {
      console.warn('[AUTH] Error during logout API call:', err);
    } finally {
      clearSession();
      window.location.href = '/login?logged_out=1';
    }
  }

  /**
   * Protected Route Guard: Enforces valid token and expected role.
   * If unauthenticated, redirects to /login.
   * If role mismatch, redirects to the user's correct dashboard.
   * @param {'Admin'|'Teacher'|'Student'} [expectedRole]
   * @returns {Promise<object>} Authenticated user profile
   */
  async function requireAuth(expectedRole = null) {
    if (!isAuthenticated()) {
      clearSession();
      window.location.href = '/login?error=auth_required';
      return null;
    }

    // Authoritative session verification against backend
    const meResult = await getMe();
    if (!meResult.success || !meResult.user) {
      clearSession();
      window.location.href = '/login?error=session_expired';
      return null;
    }

    const user = meResult.user;

    // Check Role-Based Access Control
    if (expectedRole && user.role !== expectedRole) {
      console.warn(`[RBAC_GUARD] Role mismatch: User has '${user.role}' but page requires '${expectedRole}'. Redirecting.`);
      window.location.href = getDashboardUrl(user.role);
      return null;
    }

    return user;
  }

  /**
   * Redirects to appropriate dashboard if already authenticated with a valid token.
   * Used on the login page.
   */
  async function redirectIfAuthenticated() {
    if (!isAuthenticated()) return;

    const meResult = await getMe();
    if (meResult.success && meResult.user) {
      const targetUrl = getDashboardUrl(meResult.user.role);
      window.location.href = targetUrl;
    } else {
      clearSession();
    }
  }

  window.Auth = {
    getToken,
    getUser,
    setSession,
    clearSession,
    isAuthenticated,
    getDashboardUrl,
    login,
    logout,
    getMe,
    requireAuth,
    redirectIfAuthenticated
  };
})();
