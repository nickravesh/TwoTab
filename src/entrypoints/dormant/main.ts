const params = new URLSearchParams(window.location.search);
const rawTargetUrl = params.get('url');
const targetTitle = params.get('title') || '';

function sanitizeTargetUrl(url: string | null): string | null {
  if (!url || typeof url !== 'string') return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();
  // Prevent script execution or dangerous protocols
  if (lower.startsWith('javascript:') || lower.startsWith('vbscript:')) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (!['http:', 'https:', 'chrome:', 'edge:', 'chrome-extension:'].includes(parsed.protocol)) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

const safeTargetUrl = sanitizeTargetUrl(rawTargetUrl);

// 1. Immediately set page title in the tab bar
if (targetTitle) {
  document.title = targetTitle;
} else if (safeTargetUrl) {
  try {
    document.title = new URL(safeTargetUrl).hostname;
  } catch {
    document.title = 'Saved Tab';
  }
}

const statusEl = document.getElementById('statusText');

/** Replaces the status with what went wrong and one way forward. */
function showProblem(title: string, detail: string, href: string, linkText: string) {
  const box = document.createElement('div');
  box.className = 'problem';
  const heading = document.createElement('strong');
  heading.textContent = title;
  const link = document.createElement('a');
  link.href = href;
  link.textContent = linkText;
  box.append(heading, detail, link);
  statusEl?.replaceChildren(box);
}

const spinnerEl = document.querySelector('.spinner');

if (!safeTargetUrl) {
  // Graceful error state instead of infinite hanging spinner
  if (spinnerEl && spinnerEl instanceof HTMLElement) {
    spinnerEl.style.display = 'none';
  }
  if (statusEl) {
    showProblem('This tab could not be opened', 'Its address is missing or not valid.', '/tabs.html', 'Open TwoTab Dashboard');
  }
} else {
  if (targetTitle && statusEl) {
    statusEl.textContent = `Opening ${targetTitle}...`;
  }

  // 2. Inject authentic favicon using Chrome native favicon provider
  try {
    const faviconLink = document.createElement('link');
    faviconLink.rel = 'icon';
    faviconLink.type = 'image/png';
    // Chrome's local favicon endpoint only; no third-party favicon service.
    if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) {
      faviconLink.href = `chrome-extension://${chrome.runtime.id}/_favicon/?pageUrl=${encodeURIComponent(safeTargetUrl)}&size=32`;
      document.head.appendChild(faviconLink);
    }
  } catch (e) {
    console.warn('[TwoTab] Favicon injection failed:', e);
  }

  // 3. Instant auto-wake function
  let isNavigating = false;
  const wakeTab = () => {
    if (isNavigating) return;
    isNavigating = true;
    try {
      window.location.replace(safeTargetUrl);
    } catch (err) {
      console.error('[TwoTab] Navigation failed:', err);
      isNavigating = false;
      if (spinnerEl && spinnerEl instanceof HTMLElement) {
        spinnerEl.style.display = 'none';
      }
      if (statusEl) {
        showProblem('This page did not open', '', safeTargetUrl, 'Open It Directly');
      }
    }
  };

  // If tab is already focused / visible upon creation, navigate immediately
  if (!document.hidden || (document.hasFocus && document.hasFocus())) {
    wakeTab();
  }

  // As soon as the user clicks or switches to this tab, wake up immediately
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) {
      wakeTab();
    }
  });

  window.addEventListener('focus', wakeTab);
  window.addEventListener('click', wakeTab);
  window.addEventListener('touchstart', wakeTab);
  window.addEventListener('keydown', wakeTab);
}
