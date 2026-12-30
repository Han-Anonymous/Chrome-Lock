import {
  getState,
  sendMessage,
  watchState,
  validatePassword,
  validatePin,
  passwordStrength,
  setButtonBusy,
  showToast,
  friendlyError,
} from './shared.js';

const els = {
  boot: document.getElementById('setupBoot'),
  stepPassword: document.getElementById('stepPassword'),
  stepPin: document.getElementById('stepPin'),
  stepSuccess: document.getElementById('stepSuccess'),
  alreadyView: document.getElementById('alreadyView'),

  passwordForm: document.getElementById('passwordForm'),
  newPassword: document.getElementById('newPassword'),
  confirmPassword: document.getElementById('confirmPassword'),
  strength: document.getElementById('strength'),
  strengthLabel: document.getElementById('strengthLabel'),
  passwordError: document.getElementById('passwordError'),
  passwordNextBtn: document.getElementById('passwordNextBtn'),

  pinForm: document.getElementById('pinForm'),
  newPin: document.getElementById('newPin'),
  confirmPin: document.getElementById('confirmPin'),
  pinError: document.getElementById('pinError'),
  pinBackBtn: document.getElementById('pinBackBtn'),
  pinSubmitBtn: document.getElementById('pinSubmitBtn'),

  lockNowAfterSetup: document.getElementById('lockNowAfterSetup'),
  openOptionsAfterSetup: document.getElementById('openOptionsAfterSetup'),
  openOptionsAlready: document.getElementById('openOptionsAlready'),
  lockNowAlready: document.getElementById('lockNowAlready'),

  toast: document.getElementById('setupToast'),
};

const posterSteps = Array.from(document.querySelectorAll('[data-poster-step]'));
const revealButtons = Array.from(document.querySelectorAll('.reveal-btn'));
const STEP_VIEWS = {
  1: els.stepPassword,
  2: els.stepPin,
  3: els.stepSuccess,
  4: els.alreadyView,
};

let currentStep = 0;
let submitting = false;
let justConfigured = false;
let loadSequence = 0;

/* ------------------------------------------------------------------ helpers */

function applyBrandMarks() {
  document.querySelectorAll('[data-brand-mark]').forEach((slot) => {
    if (!slot.firstElementChild) slot.innerHTML = globalThis.ChromeLockMarkup.brandMark();
  });
}

function showStep(step, { focus = false } = {}) {
  currentStep = step;
  els.boot.hidden = true;
  Object.values(STEP_VIEWS).forEach((view) => { view.hidden = true; });
  const activeView = STEP_VIEWS[step];
  if (activeView) activeView.hidden = false;

  const activeNumber = Math.min(step, 3);
  posterSteps.forEach((item) => {
    const number = Number(item.dataset.posterStep);
    item.classList.toggle('is-active', number === activeNumber);
    item.classList.toggle('is-done', number < activeNumber);
    if (number === activeNumber) item.setAttribute('aria-current', 'step');
    else item.removeAttribute('aria-current');
  });

  if (focus) {
    requestAnimationFrame(() => {
      if (step === 1) els.newPassword.focus();
      else if (step === 2) els.newPin.focus();
      else if (step === 3) els.lockNowAfterSetup.focus();
      else if (step === 4) els.openOptionsAlready.focus();
    });
  }
}

function showError(element, message) {
  element.textContent = message || '';
}

function markInvalid(inputs, invalid) {
  inputs.forEach((input) => input.classList.toggle('is-invalid', invalid));
}

function updateStrength() {
  const value = els.newPassword.value;
  if (!value) {
    els.strength.dataset.score = '0';
    els.strengthLabel.textContent = 'Use at least 8 characters';
    return;
  }
  const result = passwordStrength(value);
  els.strength.dataset.score = String(result.score);
  els.strengthLabel.textContent = result.score === 0 ? 'Too short · 8+ characters' : `Strength: ${result.label}`;
}

function resetReveals() {
  revealButtons.forEach((button) => {
    const input = document.getElementById(button.dataset.reveal);
    if (input) input.type = 'password';
    button.classList.remove('is-active');
    button.setAttribute('aria-label', `Show ${button.dataset.noun}`);
    button.setAttribute('title', `Show ${button.dataset.noun}`);
  });
}

function resetPasswordErrors() {
  showError(els.passwordError, '');
  markInvalid([els.newPassword, els.confirmPassword], false);
}

function resetPinErrors() {
  showError(els.pinError, '');
  markInvalid([els.newPin, els.confirmPin], false);
}

function clearFields() {
  els.passwordForm.reset();
  els.pinForm.reset();
  resetPasswordErrors();
  resetPinErrors();
  resetReveals();
  updateStrength();
}

/* ------------------------------------------------------------------- events */

revealButtons.forEach((button) => {
  button.addEventListener('click', () => {
    const input = document.getElementById(button.dataset.reveal);
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    button.classList.toggle('is-active', show);
    const label = `${show ? 'Hide' : 'Show'} ${button.dataset.noun}`;
    button.setAttribute('aria-label', label);
    button.setAttribute('title', label);
    input.focus({ preventScroll: true });
  });
});

els.newPassword.addEventListener('input', () => {
  els.newPassword.classList.remove('is-invalid');
  if (els.passwordError.textContent) resetPasswordErrors();
  updateStrength();
});

els.confirmPassword.addEventListener('input', () => {
  els.confirmPassword.classList.remove('is-invalid');
  if (els.passwordError.textContent) resetPasswordErrors();
});

[els.newPin, els.confirmPin].forEach((input) => {
  input.addEventListener('input', () => {
    const digits = input.value.replace(/\D/g, '').slice(0, 8);
    if (digits !== input.value) input.value = digits;
    input.classList.remove('is-invalid');
    if (els.pinError.textContent) resetPinErrors();
  });
});

els.passwordForm.addEventListener('submit', (event) => {
  event.preventDefault();
  resetPasswordErrors();

  const password = els.newPassword.value;
  const confirmation = els.confirmPassword.value;
  let error = validatePassword(password);
  if (!error && confirmation.length === 0) error = 'Type your password once more to confirm it.';
  if (!error && password !== confirmation) error = 'Those passwords don’t match. Try again.';

  if (error) {
    showError(els.passwordError, error);
    markInvalid([els.newPassword, els.confirmPassword], true);
    const target = validatePassword(password) ? els.newPassword : els.confirmPassword;
    target.focus();
    return;
  }

  resetPinErrors();
  showStep(2, { focus: true });
});

els.pinBackBtn.addEventListener('click', () => {
  resetPinErrors();
  showStep(1, { focus: true });
});

els.pinForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (submitting) return;
  resetPinErrors();
  resetPasswordErrors();

  const password = els.newPassword.value;
  const pin = els.newPin.value;
  const confirmation = els.confirmPin.value;

  const passwordError = validatePassword(password);
  if (passwordError) {
    showStep(1, { focus: false });
    showError(els.passwordError, passwordError);
    markInvalid([els.newPassword, els.confirmPassword], true);
    els.newPassword.focus();
    return;
  }

  let error = validatePin(pin);
  if (!error && confirmation.length === 0) error = 'Type your PIN once more to confirm it.';
  if (!error && pin !== confirmation) error = 'Those PINs don’t match. Try again.';
  if (!error && password === pin) error = 'Choose a PIN that is different from your password.';

  if (error) {
    showError(els.pinError, error);
    markInvalid([els.newPin, els.confirmPin], true);
    (validatePin(pin) ? els.newPin : els.confirmPin).focus();
    return;
  }

  submitting = true;
  justConfigured = true;
  setButtonBusy(els.pinSubmitBtn, true, 'Creating your seal…');

  const response = await sendMessage('SETUP', { password, pin });
  submitting = false;
  setButtonBusy(els.pinSubmitBtn, false);

  if (response.ok) {
    clearFields();
    showStep(3, { focus: true });
    return;
  }

  justConfigured = false;

  if (response.error === 'already_initialized') {
    await loadState();
    return;
  }

  if (response.error === 'invalid_password') {
    showStep(1, { focus: false });
    showError(els.passwordError, response.message || friendlyError('invalid_password'));
    markInvalid([els.newPassword, els.confirmPassword], true);
    els.newPassword.focus();
    return;
  }

  showError(els.pinError, response.message || friendlyError(response.error));
  markInvalid([els.newPin, els.confirmPin], true);
  els.newPin.focus();
});

async function lockNow(button) {
  if (!button || button.classList.contains('is-busy')) return;
  setButtonBusy(button, true, 'Sealing…');
  const response = await sendMessage('LOCK');
  if (response.ok) {
    window.location.replace('lock.html');
    return;
  }
  setButtonBusy(button, false);
  showToast(els.toast, friendlyError(response.error), 'error');
}

els.lockNowAfterSetup.addEventListener('click', () => lockNow(els.lockNowAfterSetup));
els.lockNowAlready.addEventListener('click', () => lockNow(els.lockNowAlready));

els.openOptionsAfterSetup.addEventListener('click', () => { window.location.href = 'options.html'; });
els.openOptionsAlready.addEventListener('click', () => { window.location.href = 'options.html'; });

/* --------------------------------------------------------------------- init */

async function loadState() {
  const sequence = ++loadSequence;
  try {
    const state = await getState();
    if (sequence !== loadSequence) return;
    if (!state.initialized) {
      showStep(1, { focus: false });
      return;
    }
    if (state.locked) {
      window.location.replace('lock.html');
      return;
    }
    showStep(4, { focus: false });
  } catch (error) {
    if (sequence !== loadSequence) return;
    showStep(1, { focus: false });
  }
}

watchState(async () => {
  const state = await getState().catch(() => null);
  if (!state || !state.initialized) return;
  if (state.locked) {
    window.location.replace('lock.html');
    return;
  }
  if (justConfigured || submitting || currentStep === 3 || currentStep === 4) return;
  showStep(4, { focus: false });
}, ['state', 'auth']);

applyBrandMarks();
updateStrength();
loadState();
