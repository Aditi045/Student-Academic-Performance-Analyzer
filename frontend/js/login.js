/**
 * Login Page Controller
 * Student Academic Performance Analyzer
 */

document.addEventListener('DOMContentLoaded', async () => {
  // 1. Check if user already possesses an active valid session
  if (window.Auth) {
    await window.Auth.redirectIfAuthenticated();
  }

  const loginForm = document.getElementById('login-form');
  const emailInput = document.getElementById('email');
  const passwordInput = document.getElementById('password');
  const togglePasswordBtn = document.getElementById('toggle-password-btn');
  const submitBtn = document.getElementById('login-submit-btn');
  const errorAlert = document.getElementById('auth-error-alert');
  const errorMessage = document.getElementById('auth-error-message');
  const infoAlert = document.getElementById('auth-info-alert');
  const infoMessage = document.getElementById('auth-info-message');

  // 2. Parse URL query parameters for feedback (logout, password change, or expired session)
  const urlParams = new URLSearchParams(window.location.search);
  if (urlParams.get('logged_out')) {
    showInfoBanner('You have been logged out successfully.');
  } else if (urlParams.get('password_changed')) {
    showInfoBanner('Password updated successfully. Please sign in with your new password.');
  } else if (urlParams.get('error') === 'session_expired') {
    showErrorBanner('Your session has expired. Please sign in again.');
  } else if (urlParams.get('error') === 'auth_required') {
    showErrorBanner('Authentication required. Please sign in to access the portal.');
  }

  // 3. Show/Hide Password Toggle
  if (togglePasswordBtn && passwordInput) {
    togglePasswordBtn.addEventListener('click', (e) => {
      e.preventDefault();
      const isPassword = passwordInput.getAttribute('type') === 'password';
      passwordInput.setAttribute('type', isPassword ? 'text' : 'password');

      const iconName = isPassword ? 'eye-off' : 'eye';
      togglePasswordBtn.setAttribute('aria-label', isPassword ? 'Hide password' : 'Show password');
      if (window.Icons) {
        togglePasswordBtn.innerHTML = window.Icons.render(iconName, { width: 18, height: 18 });
      }
    });
  }

  // 4. Form Input Error Clearing
  emailInput.addEventListener('input', () => clearInputError(emailInput));
  passwordInput.addEventListener('input', () => clearInputError(passwordInput));

  // 6. Form Submission Handler
  if (loginForm) {
    loginForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      hideErrorBanner();
      hideInfoBanner();

      const email = emailInput.value.trim();
      const password = passwordInput.value;

      // Client-side validation
      let hasError = false;

      if (!email) {
        setInputError(emailInput, 'Email address is required.');
        hasError = true;
      } else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        setInputError(emailInput, 'Please enter a valid email address.');
        hasError = true;
      }

      if (!password) {
        setInputError(passwordInput, 'Password is required.');
        hasError = true;
      }

      if (hasError) return;

      // Loading State
      setLoading(true);

      try {
        const result = await window.Auth.login(email, password);

        if (result.success && result.user) {
          if (window.Toast) {
            window.Toast.success('Authentication Successful', `Welcome back, ${result.user.role}! Redirecting...`, 2000);
          }

          // Role-based redirection
          const targetUrl = window.Auth.getDashboardUrl(result.user.role);
          setTimeout(() => {
            window.location.href = targetUrl;
          }, 350);
        } else {
          showErrorBanner(result.message || 'Invalid email or password.');
          setLoading(false);
        }
      } catch (err) {
        console.error('[LOGIN_ERROR]', err);
        showErrorBanner('An unexpected error occurred. Please try again later.');
        setLoading(false);
      }
    });
  }

  // --- Helper Functions ---

  function setLoading(isLoading) {
    if (!submitBtn) return;
    if (isLoading) {
      submitBtn.classList.add('loading');
      submitBtn.disabled = true;
      emailInput.disabled = true;
      passwordInput.disabled = true;
    } else {
      submitBtn.classList.remove('loading');
      submitBtn.disabled = false;
      emailInput.disabled = false;
      passwordInput.disabled = false;
    }
  }

  function setInputError(inputEl, message) {
    inputEl.classList.add('is-invalid');
    const errorEl = document.getElementById(`${inputEl.id}-error`);
    if (errorEl) {
      errorEl.textContent = message;
      errorEl.style.display = 'flex';
    }
  }

  function clearInputError(inputEl) {
    inputEl.classList.remove('is-invalid');
    const errorEl = document.getElementById(`${inputEl.id}-error`);
    if (errorEl) {
      errorEl.textContent = '';
      errorEl.style.display = 'none';
    }
  }

  function showErrorBanner(message) {
    if (errorAlert && errorMessage) {
      errorMessage.textContent = message;
      errorAlert.classList.add('visible');
    }
  }

  function hideErrorBanner() {
    if (errorAlert) {
      errorAlert.classList.remove('visible');
    }
  }

  function showInfoBanner(message) {
    if (infoAlert && infoMessage) {
      infoMessage.textContent = message;
      infoAlert.classList.add('visible');
    }
  }

  function hideInfoBanner() {
    if (infoAlert) {
      infoAlert.classList.remove('visible');
    }
  }
});
