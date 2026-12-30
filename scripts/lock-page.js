import { getState, watchState, showToast } from './shared.js';
import { mountLockScreen } from './lock-ui.js';

const els = {
  boot: document.getElementById('lockBoot'),
  mount: document.getElementById('lockMount'),
  unlocked: document.getElementById('unlockedView'),
  off: document.getElementById('offView'),
  continueBtn: document.getElementById('continueBtn'),
  continueLabel: document.querySelector('[data-continue-label]'),
  returnTarget: document.getElementById('returnTarget'),
  optionsBtn: document.getElementById('returnOptionsBtn'),
  offSetupBtn: document.getElementById('offSetupBtn'),
  toast: document.getElementById('lockToast'),
};

const target = sanitizeReturnTarget(new URLSearchParams(location.search).get('target'));

let lockScreen = null;
let currentView = 'boot';
let redirectTimer = null;
let loadSequence = 0;

function sanitizeReturnTarget(raw) {
  if (typeof raw !== 'string') return null;
  const value = raw.trim();
  if (!value || value.length > 4096) return null;
  if (!/^(https?|file|chrome):\/\//i.test(value)) return null;
  if (value.startsWith(chrome.runtime.getURL(''))) return null;
  return value;
}

function displayTarget(raw) {
  try {
    const url = new URL(raw);
    if (url.protocol === 'http:' || url.protocol === 'https:') {
      const tail = `${url.pathname}${url.search}`;
      const shortTail = tail.length > 28 ? `${tail.slice(0, 26)}…` : tail;
      return `${url.hostname}${shortTail === '/' ? '' : shortTail}`;
    }
    if (url.protocol === 'file:') {
      const decoded = decodeURIComponent(url.pathname);
      return decoded.length > 52 ? `…${decoded.slice(-50)}` : decoded;
    }
    return raw;
  } catch (error) {
    return raw;
  }
}

function applyBrandMarks() {
  document.querySelectorAll('[data-brand-mark]').forEach((slot) => {
    if (!slot.firstElementChild) slot.innerHTML = globalThis.ChromeLockMarkup.brandMark();
  });
}

function setView(view) {
  currentView = view;
  els.boot.hidden = view !== 'boot';
  els.unlocked.hidden = view !== 'unlocked';
  els.off.hidden = view !== 'off';
  els.mount.hidden = view !== 'locked';
}

function destroyLockScreen() {
  if (lockScreen) {
    lockScreen.destroy();
    lockScreen = null;
  }
}

function cancelRedirect() {
  if (redirectTimer) {
    clearTimeout(redirectTimer);
    redirectTimer = null;
  }
}

function showLocked(state) {
  cancelRedirect();
  if (currentView === 'locked' && lockScreen) {
    lockScreen.update(state);
    return;
  }
  destroyLockScreen();
  setView('locked');
  document.title = 'Locked · Chrome Lock';
  lockScreen = mountLockScreen(els.mount, {
    variant: 'full',
    state,
    onUnlocked: () => { loadAndRender(); },
  });
}

function showUnlocked() {
  if (currentView === 'unlocked') return;
  destroyLockScreen();
  setView('unlocked');
  document.title = 'Profile open · Chrome Lock';

  if (target) {
    if (els.continueLabel) els.continueLabel.textContent = 'Continue browsing';
    els.returnTarget.hidden = false;
    els.returnTarget.textContent = `Returning to ${displayTarget(target)}`;
    cancelRedirect();
    redirectTimer = setTimeout(() => { redirectToTarget(); }, 700);
  } else {
    if (els.continueLabel) els.continueLabel.textContent = 'Open a new tab';
    els.returnTarget.hidden = true;
    cancelRedirect();
  }
}

function showOff() {
  cancelRedirect();
  destroyLockScreen();
  setView('off');
  document.title = 'Set up · Chrome Lock';
}

function render(state) {
  if (!state.initialized) {
    showOff();
  } else if (state.locked) {
    showLocked(state);
  } else {
    showUnlocked();
  }
}

async function loadAndRender() {
  const sequence = ++loadSequence;
  try {
    const state = await getState();
    if (sequence !== loadSequence) return;
    render(state);
  } catch (error) {
    if (sequence !== loadSequence) return;
    showOff();
  }
}

async function redirectToTarget() {
  redirectTimer = null;
  if (!target) return;
  try {
    const current = await chrome.tabs.getCurrent();
    if (current && typeof current.id === 'number') {
      await chrome.tabs.update(current.id, { url: target });
      return;
    }
  } catch (error) {
    // Some chrome:// destinations cannot be opened with tabs.update from every
    // platform build; fall through to a regular navigation attempt below.
  }
  try {
    window.location.replace(target);
  } catch (error) {
    showToast(els.toast, 'Could not return automatically. Use the button above.', 'error');
    els.returnTarget.textContent = `Ready to continue to ${displayTarget(target)}`;
  }
}

els.continueBtn.addEventListener('click', async () => {
  if (target) {
    cancelRedirect();
    await redirectToTarget();
    return;
  }
  try {
    const current = await chrome.tabs.getCurrent();
    if (current && typeof current.id === 'number') {
      await chrome.tabs.update(current.id, { url: 'chrome://newtab/' });
      return;
    }
  } catch (error) {
    // Fall through to opening a fresh tab.
  }
  try {
    await chrome.tabs.create({});
  } catch (error) {
    window.location.href = 'options.html';
  }
});

els.optionsBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('options.html') });
});

els.offSetupBtn.addEventListener('click', () => {
  window.location.href = 'setup.html';
});

watchState(() => { loadAndRender(); }, ['state', 'auth']);
window.addEventListener('pagehide', cancelRedirect);

applyBrandMarks();
loadAndRender();
