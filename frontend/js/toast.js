/**
 * Toast Notification System
 * Student Academic Performance Analyzer
 */

(function () {
  let toastContainer = null;

  function getContainer() {
    if (!toastContainer) {
      toastContainer = document.getElementById('toast-container');
      if (!toastContainer) {
        toastContainer = document.createElement('div');
        toastContainer.id = 'toast-container';
        document.body.appendChild(toastContainer);
      }
    }
    return toastContainer;
  }

  /**
   * Shows a toast notification.
   * @param {string} title - Headline text
   * @param {string} message - Informative body text
   * @param {'success'|'error'|'warning'|'info'} [type='info'] - Semantic type
   * @param {number} [duration=4000] - Duration in milliseconds
   */
  function showToast(title, message, type = 'info', duration = 4000) {
    const container = getContainer();

    const toast = document.createElement('div');
    toast.className = `toast toast-${type}`;

    let iconKey = 'info';
    if (type === 'success') iconKey = 'check-circle-2';
    if (type === 'error') iconKey = 'alert-circle';
    if (type === 'warning') iconKey = 'alert-circle';

    const iconSvg = window.Icons ? window.Icons.render(iconKey, { width: 20, height: 20 }) : '';
    const closeSvg = window.Icons ? window.Icons.render('x', { width: 14, height: 14 }) : '✕';

    toast.innerHTML = `
      <div class="toast-icon">${iconSvg}</div>
      <div class="toast-content">
        <div class="toast-title">${title}</div>
        <div class="toast-message">${message}</div>
      </div>
      <button class="toast-close" aria-label="Close notification">${closeSvg}</button>
    `;

    // Close button handler
    const closeBtn = toast.querySelector('.toast-close');
    closeBtn.addEventListener('click', () => {
      dismissToast(toast);
    });

    container.appendChild(toast);

    // Auto dismiss after duration
    if (duration > 0) {
      setTimeout(() => {
        dismissToast(toast);
      }, duration);
    }

    return toast;
  }

  function dismissToast(toast) {
    toast.style.opacity = '0';
    toast.style.transform = 'translateX(20px)';
    setTimeout(() => {
      if (toast.parentElement) {
        toast.parentElement.removeChild(toast);
      }
    }, 200);
  }

  window.Toast = {
    show: showToast,
    success: (title, msg, dur) => showToast(title, msg, 'success', dur),
    error: (title, msg, dur) => showToast(title, msg, 'error', dur),
    warning: (title, msg, dur) => showToast(title, msg, 'warning', dur),
    info: (title, msg, dur) => showToast(title, msg, 'info', dur)
  };
})();
