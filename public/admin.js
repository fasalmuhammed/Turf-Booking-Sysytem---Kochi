// Turf Booking Admin - Modern Smooth Interactive Enhancements

document.addEventListener('DOMContentLoaded', () => {
  // 1. Confirmation prompts for destructive actions
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-confirm]');
    if (el && !window.confirm(el.getAttribute('data-confirm'))) {
      e.preventDefault();
    }
  });

  // 2. Chat Auto-Scroll to bottom
  const chat = document.getElementById('chat');
  if (chat) {
    chat.scrollTop = chat.scrollHeight;
  }

  // 3. Mobile Sidebar Toggle & Drawer Navigation
  const sidebarToggle = document.getElementById('sidebar-toggle');
  const sidebarClose = document.getElementById('sidebar-close');
  const sidebarBackdrop = document.getElementById('sidebar-backdrop');

  const closeSidebar = () => {
    document.body.classList.remove('sidebar-open');
  };

  const openSidebar = () => {
    document.body.classList.add('sidebar-open');
  };

  if (sidebarToggle) {
    sidebarToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      document.body.classList.toggle('sidebar-open');
    });
  }

  if (sidebarClose) {
    sidebarClose.addEventListener('click', closeSidebar);
  }

  if (sidebarBackdrop) {
    sidebarBackdrop.addEventListener('click', closeSidebar);
  }

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && document.body.classList.contains('sidebar-open')) {
      closeSidebar();
    }
  });

  // 4. Smooth Flash Message Dismissal
  document.querySelectorAll('.flash').forEach((flash) => {
    const closeBtn = flash.querySelector('.flash-close');
    const dismiss = () => {
      flash.style.opacity = '0';
      flash.style.transform = 'translateY(-8px)';
      setTimeout(() => {
        if (flash.parentNode) flash.parentNode.removeChild(flash);
      }, 250);
    };

    if (closeBtn) {
      closeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        dismiss();
      });
    }

    // Auto-dismiss positive flash alerts after 6 seconds
    if (flash.classList.contains('ok')) {
      setTimeout(dismiss, 6000);
    }
  });

  // 5. Floating Toast Notification Helper
  function showToast(msg) {
    let toast = document.querySelector('.toast');
    if (toast) toast.remove();

    toast = document.createElement('div');
    toast.className = 'toast';
    toast.innerHTML = `<span>✓</span> <span>${msg}</span>`;
    document.body.appendChild(toast);

    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      toast.style.transition = 'opacity 0.25s ease, transform 0.25s ease';
      setTimeout(() => toast.remove(), 250);
    }, 2200);
  }

  // 6. Click-to-copy for codes and references
  document.addEventListener('click', (e) => {
    const mono = e.target.closest('td.mono a, .copyable');
    if (mono && e.altKey) {
      // Optional alt-click copy or copy button
      e.preventDefault();
      const text = mono.innerText.trim();
      if (text && navigator.clipboard) {
        navigator.clipboard.writeText(text).then(() => {
          showToast(`Copied ${text}`);
        });
      }
    }
  });
});
