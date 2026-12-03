/**
 * Centralized API Client
 * Student Academic Performance Analyzer
 *
 * Capabilities:
 * - Attaches JWT Bearer token from sessionStorage
 * - Automatic JSON serialization and header management
 * - Intercepts HTTP 401 (Unauthorized/Expired) to trigger clean session reset
 * - Standardized response format { ok, status, data, error }
 */

(function () {
  const BASE_URL = '';

  /**
   * Performs an authenticated fetch request against backend REST APIs.
   * @param {string} endpoint - API path (e.g. '/api/auth/me')
   * @param {object} [options] - Fetch options (method, body, headers)
   * @returns {Promise<{ ok: boolean, status: number, data: any, message: string }>}
   */
  async function request(endpoint, options = {}) {
    const method = options.method || 'GET';
    const headers = {
      'Content-Type': 'application/json',
      ...(options.headers || {})
    };

    // Attach JWT Bearer token if present in sessionStorage
    const token = sessionStorage.getItem('auth_token');
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const config = {
      method,
      headers
    };

    if (options.body && typeof options.body === 'object') {
      config.body = JSON.stringify(options.body);
    } else if (options.body) {
      config.body = options.body;
    }

    try {
      const response = await fetch(`${BASE_URL}${endpoint}`, config);
      let data = null;

      try {
        data = await response.json();
      } catch (jsonErr) {
        data = { success: false, message: 'Non-JSON server response received.' };
      }

      // Handle 401 Unauthorized (Expired or Revoked Token)
      if (response.status === 401 && !endpoint.includes('/api/auth/login')) {
        // If we are currently on a protected page, clear session and redirect to login
        const currentPath = window.location.pathname;
        if (currentPath !== '/' && currentPath !== '/login' && !currentPath.endsWith('index.html')) {
          console.warn('[AUTH_API] Received HTTP 401 on protected endpoint. Clearing session and redirecting.');
          sessionStorage.removeItem('auth_token');
          sessionStorage.removeItem('auth_user');
          window.location.href = '/login?error=session_expired';
          return { ok: false, status: 401, data, message: data.message || 'Session expired.' };
        }
      }

      return {
        ok: response.ok,
        status: response.status,
        data,
        message: data?.message || (response.ok ? 'Success' : 'Request failed')
      };
    } catch (networkError) {
      console.error('[API_NETWORK_ERROR]', networkError);
      return {
        ok: false,
        status: 0,
        data: null,
        message: 'Network error or server unreachable. Please verify server status.'
      };
    }
  }

  window.API = {
    get: (url, opts) => request(url, { ...opts, method: 'GET' }),
    post: (url, body, opts) => request(url, { ...opts, method: 'POST', body }),
    put: (url, body, opts) => request(url, { ...opts, method: 'PUT', body }),
    patch: (url, body, opts) => request(url, { ...opts, method: 'PATCH', body }),
    delete: (url, opts) => request(url, { ...opts, method: 'DELETE' })
  };
})();
