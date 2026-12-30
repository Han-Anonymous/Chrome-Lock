/**
 * Unlock form controller for extension pages.
 * Expects scripts/lock-markup.js to be loaded first and styles/lock-screen.css
 * to be present on the page.
 */

import {
  sendMessage,
  formatCountdown,
  formatSealedAt,
  reasonLabel,
} from './shared.js';

export function mountLockScreen(container, options = {}) {
  const variant = options.variant === 'compact' ? 'compact' : 'full';
  const markup = globalThis.ChromeLockMarkup;
  if (!markup) throw new Error('Lock markup is not loaded.');
  container.innerHTML = variant === 'compact' ? markup.compactMarkup() : markup.fullMarkup();

  const card = container.querySelector('.cl-keycard');
  const methods = Array.from(container.querySelectorAll('[data-cl-method]'));
  const form = container.querySelector('[data-cl-form]');
  const field = container.querySelector('.cl-field');
  const fieldLabel = container.querySelector('[data-cl-field-label]');
  const input = container.querySelector('[data-cl-input]');
  const reveal = container.querySelector('[data-cl-reveal]');
  const errorBox = container.querySelector('[data-cl-error]');
  const submit = container.querySelector('[data-cl-submit]');
  const submitLabel = container.querySelector('[data-cl-submit-label]');

  let method = 'password';
  let busy = false;
  let cooldownTimer = null;
  let cooldownUntil = 0;
  let destroyed = false;
  let lastInfo = options.state || null;

  function applyInfo(info) {
    if (!info) return;
    lastInfo = info;
    const reason = reasonLabel(info.lockReason || 'manual');
    const fullReason = container.querySelector('[data-cl-reason]');
    if (fullReason) fullReason.textContent = reason;
    const compactReason = container.querySelector('[data-cl-reason-line]');
    if (compactReason) compactReason.textContent = reason;
    container.querySelectorAll('[data-cl-locked-at]').forEach((node) => {
      node.textContent = variant === 'compact'
        ? compactSealedLabel(info.lockedAt)
        : formatSealedAt(info.lockedAt);
    });
  }

  function compactSealedLabel(timestamp) {
    if (!timestamp) return 'Just now';
    const minutes = Math.floor(Math.max(0, Date.now() - timestamp) / 60000);
    if (minutes < 1) return 'Just now';
    if (minutes < 60) return `${minutes}m ago`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `${hours}h ago`;
    return new Date(timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  }

  function showError(message) {
    errorBox.textContent = message || '';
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
    submitLabel.textContent = busy ? 'Checking…' : 'Unlock profile';
  }

  function focusActive() {
    if (destroyed) return;
    if (input.disabled) submit.focus({ preventScroll: true });
    else input.focus({ preventScroll: true });
  }

  function clearCooldown(clearMessage) {
    if (cooldownTimer) {
      clearInterval(cooldownTimer);
      cooldownTimer = null;
    }
    cooldownUntil = 0;
    if (clearMessage && !busy && !destroyed) showError('');
    updateSubmitState();
  }

  function startCooldown(ms) {
    if (destroyed) return;
    cooldownUntil = Date.now() + Math.max(1000, Number(ms) || 30000);
    if (cooldownTimer) clearInterval(cooldownTimer);
    const tick = () => {
      if (destroyed) {
        if (cooldownTimer) clearInterval(cooldownTimer);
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
    const noun = method === 'pin' ? 'PIN' : 'password';
    reveal.setAttribute('aria-label', `${show ? 'Hide' : 'Show'} ${noun}`);
    reveal.setAttribute('title', `${show ? 'Hide' : 'Show'} ${noun}`);
    input.focus({ preventScroll: true });
  }

  function shake() {
    card.classList.remove('is-shaking');
    void card.offsetWidth;
    card.classList.add('is-shaking');
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (busy || cooling() || destroyed) return;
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
    busy = true;
    submit.classList.add('is-loading');
    updateSubmitState();

    const response = await sendMessage('UNLOCK', { method, secret });
    if (destroyed) return;
    busy = false;
    submit.classList.remove('is-loading');

    if (response.ok) {
      options.onUnlocked?.();
      return;
    }

    input.value = '';
    field?.classList.add('is-invalid');
    shake();
    if (response.error === 'rate_limited') {
      startCooldown(response.retryAfterMs || 30000);
    } else if (response.error === 'invalid') {
      showError(method === 'pin' ? 'That PIN is not right. Try again.' : 'That password is not right. Try again.');
    } else if (response.error === 'not_initialized') {
      showError('Chrome Lock is not set up yet. Reopen the extension to begin.');
    } else {
      showError('Could not unlock right now. Please try again.');
    }
    updateSubmitState();
    if (!cooling()) input.focus({ preventScroll: true });
  }

  function handleInput() {
    if (method === 'pin') {
      const digits = input.value.replace(/\D/g, '').slice(0, 8);
      if (digits !== input.value) input.value = digits;
    }
    if (input.value) field?.classList.remove('is-invalid');
    if (!cooling() && !busy) showError('');
  }

  function handleRevealMouseDown(event) {
    event.preventDefault();
  }

  function handleAnimationEnd() {
    card.classList.remove('is-shaking');
  }

  methods.forEach((button) => {
    button.addEventListener('click', () => setMethod(button.dataset.clMethod));
  });
  form.addEventListener('submit', handleSubmit);
  input.addEventListener('input', handleInput);
  reveal.addEventListener('click', toggleReveal);
  reveal.addEventListener('mousedown', handleRevealMouseDown);
  card.addEventListener('animationend', handleAnimationEnd);

  applyInfo(options.state);
  // Start on whichever method unlocked the profile last time (default: password).
  applyMethod(options.state?.lastMethod, { reset: false, focus: false });
  const retry = Number(options.state?.retryAfterMs) || 0;
  if (retry > 0) startCooldown(retry);
  else updateSubmitState();
  if (options.autoFocus !== false) {
    // Wait a frame so entrance animations don't fight the focus scroll.
    requestAnimationFrame(() => {
      if (!destroyed) focusActive();
    });
  }

  return {
    update(state) {
      if (destroyed || !state) return;
      applyInfo(state);
      const retryAfter = Number(state.retryAfterMs) || 0;
      if (retryAfter > 0 && retryAfter > Math.max(0, cooldownUntil - Date.now()) && !busy) {
        startCooldown(retryAfter);
      }
    },
    focus: focusActive,
    destroy() {
      destroyed = true;
      if (cooldownTimer) clearInterval(cooldownTimer);
      cooldownTimer = null;
      container.replaceChildren();
    },
    get state() {
      return lastInfo;
    },
  };
}
