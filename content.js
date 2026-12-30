/**
 * Chrome Lock — content script
 *
 * Runs at document_start on regular web pages. While the profile is locked it
 * mounts a closed Shadow DOM overlay (styled by the shared lock-screen.css) on
 * top of the page, makes the page inert, hides its title, and swallows input
 * events that are not aimed at the unlock card.
 */
(function initChromeLockContent() {
  'use strict';

  if (window.__chromeLockContentLoaded) return;
  window.__chromeLockContentLoaded = true;

  const MARKUP = globalThis.ChromeLockMarkup;
  if (!MARKUP) {
    console.error('[Chrome Lock] Lock markup failed to load.');
    return;
  }

  const HOST_ID = 'chrome-lock-overlay-root';
  const LOCKED_TITLE = 'Locked · Chrome Lock';
  const BLOCKED_TITLE = 'Blocked · Chrome Lock';
  const REASON_LABELS = {
    manual: 'Manual lock',
    shortcut: 'Keyboard shortcut',
    menu: 'Toolbar menu',
    idle: 'Auto-locked after inactivity',
    startup: 'Locked on startup',
    'screen-lock': 'Screen locked',
    setup: 'Locked after setup',
  };
  const BLOCKED_EVENTS = [
    'keydown', 'keyup', 'keypress',
    'mousedown', 'mouseup', 'click', 'dblclick', 'auxclick', 'contextmenu',
    'wheel', 'touchstart', 'touchmove', 'touchend', 'touchcancel',
    'pointerdown', 'pointerup', 'pointermove', 'dragstart', 'selectstart',
    'copy', 'cut', 'paste', 'beforeinput', 'input', 'focusin',
  ];

  let isActive = false;
  let overlayMode = '';
  let stateEpoch = 0;
  let cssPromise = null;
  let host = null;
  let shadow = null;
  let lockController = null;

  let reattachObserver = null;
  let titleObserver = null;
  let savedTitle = null;
  let concealedPageTitle = '';
  let applyingTitle = false;
  let desiredTitle = LOCKED_TITLE;
  let savedBodyInert = null;
  let savedOverflowValue = '';
  let savedOverflowPriority = '';
  let savedOverflow = false;
  let containmentTimer = null;
  let metaTimer = null;
  let latestInfo = null;
  let blockHandler = null;

  /* ---------------------------------------------------------------- helpers */

  function reasonLabel(reason) {
    return REASON_LABELS[reason] || 'Profile locked';
  }

  function formatRelativeTime(timestamp, compact) {
    if (!timestamp) return compact ? 'Just now' : 'Sealed just now';
    const elapsed = Math.max(0, Date.now() - timestamp);
    const minutes = Math.floor(elapsed / 60000);
    if (minutes < 1) return compact ? 'Just now' : 'Sealed just now';
    if (minutes < 60) return compact ? `${minutes}m ago` : `Sealed ${minutes} min ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return compact ? `${hours}h ago` : `Sealed ${hours} hr ago`;
    const date = new Date(timestamp);
    const formatted = date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
    return compact ? formatted : `Sealed ${formatted}`;
  }

  function formatCountdown(ms) {
    const total = Math.max(0, Math.ceil(ms / 1000));
    const minutes = Math.floor(total / 60);
    const seconds = total % 60;
    return `${minutes}:${String(seconds).padStart(2, '0')}`;
  }

  /* --------------------------------------------------------------- CSS/fonts */

  function loadCss() {
    if (!cssPromise) {
      const cssUrl = chrome.runtime.getURL('styles/lock-screen.css');
      const fontBase = chrome.runtime.getURL('fonts/');
      cssPromise = fetch(cssUrl)
        .then((response) => {
          if (!response.ok) throw new Error(`Stylesheet request failed (${response.status})`);
          return response.text();
        })
        .then((css) => css.replace(/url\((['"]?)\.\.\/fonts\//g, (match, quote) => `url(${quote}${fontBase}`))
        .catch((error) => {
          console.warn('[Chrome Lock] Could not load overlay styles', error);
          cssPromise = null;
          throw error;
        });
    }
    return cssPromise;
  }

  /* ------------------------------------------------------------- containment */

  function applyPageContainment() {
    if (!isActive) return;

    const html = document.documentElement;
    if (html && !savedOverflow) {
      savedOverflow = true;
      savedOverflowValue = html.style.getPropertyValue('overflow');
      savedOverflowPriority = html.style.getPropertyPriority('overflow');
      html.style.setProperty('overflow', 'hidden', 'important');
    }

    if (document.body && savedBodyInert === null) {
      savedBodyInert = document.body.hasAttribute('inert');
      document.body.setAttribute('inert', '');
    }

    if (savedTitle === null) {
      savedTitle = document.title || '';
      concealedPageTitle = savedTitle;
      concealTitle();
    }
  }

  function rememberPageTitle(candidate) {
    if (applyingTitle) return;
    if (candidate && candidate !== desiredTitle) concealedPageTitle = candidate;
  }

  function concealTitle() {
    if (document.title !== desiredTitle) {
      rememberPageTitle(document.title);
      applyingTitle = true;
      try { document.title = desiredTitle; } finally { applyingTitle = false; }
    }
    if (!titleObserver) {
      titleObserver = new MutationObserver(() => {
        if (!isActive || document.title === desiredTitle) return;
        rememberPageTitle(document.title);
        applyingTitle = true;
        try { document.title = desiredTitle; } finally { applyingTitle = false; }
      });
      const head = document.head || document.documentElement;
      if (head) {
        titleObserver.observe(head, {
          childList: true,
          subtree: true,
          characterData: true,
        });
      }
    }
  }

  function restorePage() {
    if (titleObserver) {
      titleObserver.disconnect();
      titleObserver = null;
    }
    if (savedTitle !== null) {
      const restore = concealedPageTitle || savedTitle;
      try { document.title = restore; } catch (error) { /* ignore */ }
      savedTitle = null;
    }
    concealedPageTitle = '';

    if (savedBodyInert !== null) {
      if (document.body && savedBodyInert === false) document.body.removeAttribute('inert');
      savedBodyInert = null;
    }

    if (savedOverflow) {
      const html = document.documentElement;
      if (html) {
        if (savedOverflowValue) html.style.setProperty('overflow', savedOverflowValue, savedOverflowPriority);
        else html.style.removeProperty('overflow');
      }
      savedOverflow = false;
      savedOverflowValue = '';
      savedOverflowPriority = '';
    }
  }

  function handleBlockedEvent(event) {
    if (!isActive) return;
    if (event.type === 'focusin') {
      if (event.target !== host) {
        lockController?.focusActive();
      }
      return;
    }
    const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
    if (path.includes(host)) return;
    if (event.cancelable) event.preventDefault();
    event.stopPropagation();
    event.stopImmediatePropagation();
  }

  /* ------------------------------------------------------------------ overlay */

  function ensureHost() {
    if (host) return host;
    host = document.createElement('div');
    host.id = HOST_ID;
    host.setAttribute('role', 'dialog');
    host.setAttribute('aria-modal', 'true');
    host.setAttribute('aria-label', 'Chrome Lock — profile sealed');
    host.setAttribute('tabindex', '-1');
    host.style.cssText = [
      'all: initial !important',
      'position: fixed !important',
      'inset: 0 !important',
      'width: 100vw !important',
      'height: 100vh !important',
      'height: 100dvh !important',
      'z-index: 2147483647 !important',
      'display: block !important',
      'visibility: visible !important',
      'opacity: 1 !important',
      'pointer-events: auto !important',
      'background: #0c1016 !important',
      'color-scheme: dark !important',
    ].join('; ');
    shadow = host.attachShadow({ mode: 'closed' });
    return host;
  }

  function attachHost() {
    const root = document.documentElement;
    if (!root) return;
    if (!host.isConnected) root.appendChild(host);
  }

  function buildOverlay(cssText) {
    ensureHost();
    if (!shadow.querySelector('.cl-lock')) {
      shadow.innerHTML = MARKUP.fullMarkup();
      try {
        const sheet = new CSSStyleSheet();
        sheet.replaceSync(cssText);
        shadow.adoptedStyleSheets = [sheet];
      } catch (error) {
        const style = document.createElement('style');
        style.textContent = cssText;
        shadow.prepend(style);
      }
    }
    attachHost();
    lockController = createLockController(shadow);
  }

  function modeFor(info) {
    if (!info) return '';
    if (info.locked) return 'profile';
    if (info.blocked) return 'site';
    return '';
  }

  async function activate(info, mode) {
    latestInfo = info;
    overlayMode = mode;
    desiredTitle = mode === 'site' ? BLOCKED_TITLE : LOCKED_TITLE;
    isActive = true;
    applyPageContainment();

    try {
      const cssText = await loadCss();
      if (!isActive || overlayMode !== mode) return;
      buildOverlay(cssText);
      applyInfoToOverlay(info);
      lockController?.init(info.retryAfterMs || 0, info.lastMethod, mode);
      installPageGuards();
      lockController?.focusActive();
    } catch (error) {
      // If our stylesheet cannot be loaded we still put an opaque screen in
      // front of the page rather than leaving content exposed.
      if (isActive && !host) {
        ensureHost();
        attachHost();
      }
    }
  }

  function installPageGuards() {
    if (!blockHandler) {
      blockHandler = handleBlockedEvent;
      for (const type of BLOCKED_EVENTS) {
        window.addEventListener(type, blockHandler, { capture: true, passive: false });
      }
    }
    if (host) {
      host.addEventListener('keydown', stopAtHost);
      host.addEventListener('keyup', stopAtHost);
      host.addEventListener('keypress', stopAtHost);
      host.addEventListener('copy', stopAtHost);
      host.addEventListener('cut', stopAtHost);
      host.addEventListener('paste', stopAtHost);
    }
    if (!reattachObserver && document.documentElement) {
      reattachObserver = new MutationObserver(() => {
        if (isActive && host && document.documentElement && !host.isConnected) {
          document.documentElement.appendChild(host);
        }
      });
      reattachObserver.observe(document.documentElement, { childList: true });
    }
    applyPageContainment();
    if (!containmentTimer) {
      containmentTimer = setInterval(() => {
        if (!isActive) return;
        if (document.body && savedBodyInert === null) applyPageContainment();
        if (host && document.documentElement && !host.isConnected) document.documentElement.appendChild(host);
      }, 400);
    }
    if (!metaTimer) {
      metaTimer = setInterval(() => {
        if (isActive && latestInfo) applyInfoToOverlay(latestInfo);
      }, 30000);
    }
  }

  function stopAtHost(event) {
    event.stopPropagation();
  }

  function teardownGuards() {
    if (blockHandler) {
      for (const type of BLOCKED_EVENTS) {
        window.removeEventListener(type, blockHandler, true);
      }
      blockHandler = null;
    }
    if (reattachObserver) {
      reattachObserver.disconnect();
      reattachObserver = null;
    }
    if (containmentTimer) {
      clearInterval(containmentTimer);
      containmentTimer = null;
    }
    if (metaTimer) {
      clearInterval(metaTimer);
      metaTimer = null;
    }
  }

  function applyInfoToOverlay(info) {
    if (!shadow) return;
    const mode = overlayMode || modeFor(info) || 'profile';
    const site = mode === 'site';
    desiredTitle = site ? BLOCKED_TITLE : LOCKED_TITLE;
    if (isActive) concealTitle();
    if (host) {
      host.setAttribute(
        'aria-label',
        site
          ? `Chrome Lock — blocked address${info.blockHost ? `: ${info.blockHost}` : ''}`
          : 'Chrome Lock — profile sealed',
      );
    }

    const setText = (selector, text) => {
      const node = shadow.querySelector(selector);
      if (node) node.textContent = text;
    };

    // Copy for both gates. The HTML strings below are literals owned here.
    setText('[data-cl-topbar-text]', site ? 'Site block · this tab only' : 'Local profile vault');
    setText('[data-cl-eyebrow-mode]', site ? 'Blocked address' : 'Profile sealed');
    const headline = shadow.querySelector('[data-cl-headline]');
    if (headline) headline.innerHTML = site ? 'Paused at the <em>threshold.</em>' : 'Behind the <em>seal.</em>';
    setText(
      '[data-cl-lede]',
      site
        ? 'This page is on your block list. Enter your password or PIN to open it in this tab — the pass lasts until the tab closes.'
        : 'Your tabs are still here — just out of sight. Unlock to pick up exactly where you left off.',
    );
    setText('[data-cl-card-eyebrow]', site ? 'Site blocked' : 'Unlock profile');
    const cardTitle = shadow.querySelector('[data-cl-card-title]');
    if (cardTitle) cardTitle.innerHTML = site ? 'Unlock this <em>page.</em>' : 'Welcome back.';
    setText(
      '[data-cl-card-sub]',
      site
        ? `Enter your password or PIN to open ${info.blockHost || 'this page'} in this tab — only until this tab closes.`
        : 'Enter your password or PIN to reopen this Chrome profile.',
    );
    setText('[data-cl-foot-text]', site ? 'Checked locally · never shared with this page' : 'Verified locally on this device');
    setText('[data-cl-foot-note]', site ? 'Tab-only pass · closes when this tab closes' : 'No recovery · keep your password and PIN safe');

    if (site) {
      const host = info.blockHost || 'blocked site';
      setText('[data-cl-reason]', host);
      setText('[data-cl-reason-line]', host);
      shadow.querySelectorAll('[data-cl-locked-at]').forEach((node) => {
        node.textContent = node.closest('.cl-lock--compact') ? 'Tab only' : 'Tab-only pass · until closed';
      });
    } else {
      const reason = reasonLabel(info.lockReason);
      setText('[data-cl-reason]', reason);
      setText('[data-cl-reason-line]', reason);
      shadow.querySelectorAll('[data-cl-locked-at]').forEach((node) => {
        node.textContent = formatRelativeTime(info.lockedAt, node.closest('.cl-lock--compact') !== null);
      });
    }
  }

  function deactivate() {
    isActive = false;
    overlayMode = '';
    desiredTitle = LOCKED_TITLE;
    latestInfo = null;
    lockController?.destroy();
    lockController = null;
    teardownGuards();
    if (host) {
      host.removeEventListener('keydown', stopAtHost);
      host.removeEventListener('keyup', stopAtHost);
      host.removeEventListener('keypress', stopAtHost);
      host.removeEventListener('copy', stopAtHost);
      host.removeEventListener('cut', stopAtHost);
      host.removeEventListener('paste', stopAtHost);
      host.remove();
    }
    host = null;
    shadow = null;
    restorePage();
  }

  /* ------------------------------------------------------------ unlock form */

  function createLockController(root) {
    const card = root.querySelector('.cl-keycard');
    const methods = Array.from(root.querySelectorAll('[data-cl-method]'));
    const form = root.querySelector('[data-cl-form]');
    const field = root.querySelector('.cl-field');
    const fieldLabel = root.querySelector('[data-cl-field-label]');
    const input = root.querySelector('[data-cl-input]');
    const reveal = root.querySelector('[data-cl-reveal]');
    const errorBox = root.querySelector('[data-cl-error]');
    const submit = root.querySelector('[data-cl-submit]');
    const submitLabel = root.querySelector('[data-cl-submit-label]');

    if (!form || !input || !submit || !submitLabel || !errorBox) {
      return { init() {}, syncCooldown() {}, focusActive() {}, destroy() {} };
    }

    let method = 'password';
    let busy = false;
    let cooldownTimer = null;
    let cooldownUntil = 0;
    let scope = 'profile';
    let idleSubmitLabel = 'Unlock profile';
    let destroyed = false;

    function showError(message) {
      errorBox.textContent = message || '';
    }

    function setBusy(value) {
      busy = value;
      submit.classList.toggle('is-loading', value);
      updateSubmitState();
    }

    function cooling() {
      return cooldownUntil > Date.now();
    }

    function updateSubmitState() {
      if (destroyed) return;
      if (cooling()) {
        submit.disabled = true;
        input.disabled = true;
        submitLabel.textContent = `Try again in ${formatCountdown(cooldownUntil - Date.now())}`;
        return;
      }
      submit.disabled = busy;
      input.disabled = busy;
      submitLabel.textContent = busy ? 'Checking…' : idleSubmitLabel;
    }

    function focusActive() {
      if (!isActive) return;
      if (input.disabled) {
        host?.focus({ preventScroll: true });
      } else {
        input.focus({ preventScroll: true });
      }
    }

    function clearCooldown(clearMessage) {
      if (cooldownTimer) {
        clearInterval(cooldownTimer);
        cooldownTimer = null;
      }
      cooldownUntil = 0;
      if (clearMessage && !busy) showError('');
      updateSubmitState();
    }

    function startCooldown(ms) {
      const duration = Math.max(1000, Number(ms) || 30000);
      cooldownUntil = Date.now() + duration;
      if (cooldownTimer) clearInterval(cooldownTimer);
      const tick = () => {
        if (!isActive) {
          clearInterval(cooldownTimer);
          cooldownTimer = null;
          return;
        }
        if (!cooling()) {
          clearCooldown(true);
          focusActive();
          return;
        }
        showError(`Too many attempts. Try again in ${formatCountdown(cooldownUntil - Date.now())}.`);
        updateSubmitState();
      };
      tick();
      cooldownTimer = setInterval(tick, 250);
    }

    function applyMethod(nextMethod, { reset = true, focus = true } = {}) {
      method = nextMethod === 'pin' ? 'pin' : 'password';
      methods.forEach((button) => {
        const active = button.dataset.clMethod === method;
        button.classList.toggle('is-active', active);
        button.setAttribute('aria-selected', String(active));
      });
      const isPin = method === 'pin';
      field?.classList.toggle('is-pin', isPin);
      if (reset) {
        input.value = '';
        input.type = 'password';
      }
      input.maxLength = isPin ? 8 : 128;
      input.setAttribute('inputmode', isPin ? 'numeric' : 'text');
      input.setAttribute('autocomplete', isPin ? 'off' : 'current-password');
      input.setAttribute('aria-label', isPin ? 'PIN' : 'Password');
      input.placeholder = isPin ? 'Enter your PIN' : 'Enter your password';
      if (fieldLabel) fieldLabel.textContent = isPin ? 'PIN · 4 to 8 digits' : 'Password';
      if (reveal) {
        reveal.setAttribute('aria-label', isPin ? 'Show PIN' : 'Show password');
        reveal.setAttribute('title', isPin ? 'Show PIN' : 'Show password');
      }
      if (reset) {
        field?.classList.remove('is-invalid');
        if (!cooling()) showError('');
      }
      if (focus) focusActive();
    }

    function setMethod(nextMethod) {
      if (method === nextMethod || busy) return;
      applyMethod(nextMethod);
    }

    function toggleReveal() {
      const show = input.type === 'password';
      input.type = show ? 'text' : 'password';
      if (reveal) {
        const noun = method === 'pin' ? 'PIN' : 'password';
        reveal.setAttribute('aria-label', `${show ? 'Hide' : 'Show'} ${noun}`);
        reveal.setAttribute('title', `${show ? 'Hide' : 'Show'} ${noun}`);
      }
      input.focus({ preventScroll: true });
    }

    function shake() {
      if (!card) return;
      card.classList.remove('is-shaking');
      // Force a reflow so the animation can be restarted immediately.
      void card.offsetWidth;
      card.classList.add('is-shaking');
    }

    async function onSubmit(event) {
      event.preventDefault();
      if (busy || cooling()) return;
      const secret = input.value;
      if (!secret) {
        field?.classList.add('is-invalid');
        showError(method === 'pin' ? 'Enter your PIN to continue.' : 'Enter your password to continue.');
        shake();
        input.focus({ preventScroll: true });
        return;
      }
      if (method === 'pin' && !/^\d{4,8}$/.test(secret)) {
        field?.classList.add('is-invalid');
        showError('Your PIN is 4 to 8 digits.');
        shake();
        input.focus({ preventScroll: true });
        return;
      }

      field?.classList.remove('is-invalid');
      showError('');
      setBusy(true);

      try {
        const response = await chrome.runtime.sendMessage({
          type: scope === 'site' ? 'UNLOCK_SITE' : 'UNLOCK',
          payload: { method, secret, url: location.href },
        });
        if (!isActive || destroyed) return;
        if (response?.ok) {
          deactivate();
          return;
        }
        input.value = '';
        field?.classList.add('is-invalid');
        shake();
        if (response?.error === 'rate_limited') {
          startCooldown(response.retryAfterMs || 30000);
        } else if (response?.error === 'invalid') {
          showError(method === 'pin' ? 'That PIN is not right. Try again.' : 'That password is not right. Try again.');
        } else if (response?.error === 'not_initialized') {
          deactivate();
          return;
        } else if (response?.error === 'locked') {
          // The whole profile was sealed in the meantime — switch to that gate.
          refreshGuard();
          return;
        } else {
          showError('Could not unlock right now. Please try again.');
        }
      } catch (error) {
        if (!isActive || destroyed) return;
        showError('Chrome Lock is reconnecting. Please try again.');
      } finally {
        if (!destroyed) {
          setBusy(false);
          // Re-enable the input before focusing it; while the request was in
          // flight it was disabled, and a disabled field cannot take focus.
          if (!cooling() && isActive) input.focus({ preventScroll: true });
        }
      }
    }

    function onInput() {
      if (method === 'pin') {
        const digits = input.value.replace(/\D/g, '').slice(0, 8);
        if (digits !== input.value) input.value = digits;
      }
      if (input.value) field?.classList.remove('is-invalid');
      if (!cooling() && !busy) showError('');
    }

    function onRevealMouseDown(event) {
      // Keep focus on the input so the reveal toggle doesn't cause the page to
      // receive a stray focus event.
      event.preventDefault();
    }

    const onMethodClick = (event) => setMethod(event.currentTarget.dataset.clMethod);
    const onCardAnimationEnd = () => card?.classList.remove('is-shaking');

    methods.forEach((button) => button.addEventListener('click', onMethodClick));
    form.addEventListener('submit', onSubmit);
    input.addEventListener('input', onInput);
    reveal?.addEventListener('click', toggleReveal);
    reveal?.addEventListener('mousedown', onRevealMouseDown);
    card?.addEventListener('animationend', onCardAnimationEnd);

    return {
      init(retryAfterMs, lastMethod, nextScope) {
        scope = nextScope === 'site' ? 'site' : 'profile';
        idleSubmitLabel = scope === 'site' ? 'Unlock page' : 'Unlock profile';
        // Start on whichever method unlocked last time (default: password).
        applyMethod(lastMethod, { reset: false, focus: false });
        if (retryAfterMs > 0) startCooldown(retryAfterMs);
        else updateSubmitState();
      },
      syncCooldown(retryAfterMs) {
        if (busy || destroyed) return;
        if (retryAfterMs > 0 && retryAfterMs > Math.max(0, cooldownUntil - Date.now())) {
          startCooldown(retryAfterMs);
        }
      },
      focusActive,
      destroy() {
        destroyed = true;
        if (cooldownTimer) clearInterval(cooldownTimer);
        cooldownTimer = null;
        methods.forEach((button) => button.removeEventListener('click', onMethodClick));
        form.removeEventListener('submit', onSubmit);
        input.removeEventListener('input', onInput);
        reveal?.removeEventListener('click', toggleReveal);
        reveal?.removeEventListener('mousedown', onRevealMouseDown);
        card?.removeEventListener('animationend', onCardAnimationEnd);
      },
    };
  }

  /* --------------------------------------------------------------- messaging */

  async function applyGuard(info) {
    const mode = modeFor(info);
    if (!mode) {
      deactivate();
      return;
    }
    latestInfo = info;

    const ready = isActive
      && overlayMode === mode
      && host
      && shadow
      && shadow.querySelector('.cl-lock');
    if (ready) {
      applyInfoToOverlay(info);
      lockController?.syncCooldown(info.retryAfterMs || 0);
      return;
    }

    // Newly gated, or the gate changed between the whole-profile seal and the
    // per-URL block list: rebuild cleanly for the new mode.
    if (isActive) deactivate();
    await activate(info, mode);
  }

  async function refreshGuard() {
    const epoch = ++stateEpoch;
    try {
      const response = await chrome.runtime.sendMessage({
        type: 'GET_PAGE_GUARD',
        payload: { url: location.href },
      });
      if (epoch !== stateEpoch) return;
      if (!response?.ok || !response.state) return;
      await applyGuard(response.state);
    } catch (error) {
      // The extension was probably reloaded or updated. Nothing useful can be
      // done from this orphaned content script.
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!message || (message.type !== 'STATE_CHANGED' && message.type !== 'GUARD_CHANGED')) {
      return undefined;
    }
    refreshGuard();
    sendResponse({ ok: true });
    return undefined;
  });

  // Single-page apps can change the address without a page load. The worker
  // notices most of these via tabs.onUpdated; these listeners and the tiny
  // string comparison make sure path-based blocks also work on their own.
  let lastKnownUrl = location.href;
  function checkUrlChange() {
    if (location.href === lastKnownUrl) return;
    lastKnownUrl = location.href;
    refreshGuard();
  }
  window.addEventListener('popstate', checkUrlChange);
  window.addEventListener('hashchange', checkUrlChange);
  setInterval(checkUrlChange, 600);

  // Initial check. Content scripts are declared at document_start, so this
  // usually fires before the page has painted anything meaningful.
  refreshGuard();
}());
