import {
  AUTO_LOCK_OPTIONS,
  getState,
  sendMessage,
  watchState,
  showToast,
  describeEvent,
  formatRelative,
  formatDate,
  formatTime,
  friendlyError,
} from './shared.js';
import { mountLockScreen } from './lock-ui.js';

const els = {
  loading: document.getElementById('popupLoading'),
  setup: document.getElementById('popupSetup'),
  setupBtn: document.getElementById('setupBtn'),
  locked: document.getElementById('popupLocked'),
  unlocked: document.getElementById('popupUnlocked'),
  lockNowBtn: document.getElementById('lockNowBtn'),
  shortcutHint: document.getElementById('shortcutHint'),
  autoLockSaved: document.getElementById('autoLockSaved'),
  timeoutGrid: document.getElementById('timeoutGrid'),
  lockOnStartToggle: document.getElementById('lockOnStartToggle'),
  lockOnScreenToggle: document.getElementById('lockOnScreenToggle'),
  openOptions: document.getElementById('openOptions'),
  lastActivity: document.getElementById('lastActivity'),
  toast: document.getElementById('popupToast'),
};

let currentState = null;
let activeView = '';
let lockScreen = null;
let refreshSequence = 0;
let savedTimer = null;
let settingsBusy = false;

function applyBrandMarks() {
  document.querySelectorAll('[data-brand-mark]').forEach((slot) => {
    if (!slot.firstElementChild) slot.innerHTML = globalThis.ChromeLockMarkup.brandMark();
  });
}

function renderShortcutHint() {
  const platform = navigator.userAgentData?.platform || navigator.platform || '';
  const isMac = /mac|iphone|ipad|ipod/i.test(platform);
  const keys = isMac ? ['⌘', '⇧', 'L'] : ['Ctrl', 'Shift', 'L'];
  els.shortcutHint.replaceChildren(...keys.map((key) => {
    const kbd = document.createElement('kbd');
    kbd.textContent = key;
    return kbd;
  }));
  els.shortcutHint.setAttribute('aria-label', `Keyboard shortcut: ${keys.join(' ')}`);
}

function buildTimeoutGrid() {
  els.timeoutGrid.replaceChildren(...AUTO_LOCK_OPTIONS.map((option) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'timeout-option';
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-checked', 'false');
    button.setAttribute('tabindex', '-1');
    button.dataset.minutes = String(option.value);
    button.textContent = option.label;
    button.title = option.value === 0 ? 'Never lock automatically from inactivity' : `Lock after ${option.longLabel} of inactivity`;
    return button;
  }));
}

function flashNote(text) {
  els.autoLockSaved.textContent = text;
  els.autoLockSaved.classList.add('is-visible');
  if (savedTimer) clearTimeout(savedTimer);
  savedTimer = setTimeout(() => els.autoLockSaved.classList.remove('is-visible'), 1700);
}

function syncControlDisabled() {
  els.lockOnStartToggle.disabled = settingsBusy;
  els.lockOnScreenToggle.disabled = settingsBusy;
  els.timeoutGrid.querySelectorAll('.timeout-option').forEach((button) => {
    button.disabled = settingsBusy;
  });
}

function updateUnlocked(state) {
  const config = state.config;
  if (!config) return;

  els.timeoutGrid.querySelectorAll('.timeout-option').forEach((button) => {
    const active = Number(button.dataset.minutes) === Number(config.autoLockMinutes);
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-checked', String(active));
    button.tabIndex = active ? 0 : -1;
  });
  els.lockOnStartToggle.checked = Boolean(config.lockOnStart);
  els.lockOnScreenToggle.checked = Boolean(config.lockOnScreenLock);
  syncControlDisabled();

  const latest = state.events?.[0];
  if (latest) {
    const description = describeEvent(latest);
    els.lastActivity.textContent = `Last: ${description.title} · ${formatRelative(latest.at, state.now)}`;
    els.lastActivity.title = `${description.title} — ${description.detail} · ${formatDate(latest.at, true)}`;
  } else {
    els.lastActivity.textContent = 'No activity yet';
    els.lastActivity.removeAttribute('title');
  }
}

function render(state) {
  currentState = state;
  els.loading.hidden = true;

  const nextView = !state.initialized ? 'setup' : state.locked ? 'locked' : 'unlocked';
  if (nextView !== activeView) {
    if (lockScreen) {
      lockScreen.destroy();
      lockScreen = null;
    }
    activeView = nextView;
    els.setup.hidden = nextView !== 'setup';
    els.locked.hidden = nextView !== 'locked';
    els.unlocked.hidden = nextView !== 'unlocked';

    if (nextView === 'locked') {
      lockScreen = mountLockScreen(els.locked, {
        variant: 'compact',
        state,
        onUnlocked: () => { refresh(); },
      });
    } else if (nextView === 'unlocked') {
      // The seal button disables itself while locking; re-arm it whenever the
      // unlocked view is (re)entered, e.g. after unlocking from the compact card.
      els.lockNowBtn.disabled = false;
      updateUnlocked(state);
    }
    return;
  }

  if (nextView === 'locked') {
    lockScreen?.update(state);
  } else if (nextView === 'unlocked') {
    updateUnlocked(state);
  }
}

async function refresh() {
  const sequence = ++refreshSequence;
  try {
    const state = await getState();
    if (sequence !== refreshSequence) return;
    render(state);
  } catch (error) {
    if (sequence === refreshSequence) {
      els.loading.hidden = false;
      els.setup.hidden = true;
      els.locked.hidden = true;
      els.unlocked.hidden = true;
    }
  }
}

async function applySetting(patch, note) {
  if (settingsBusy) return;
  settingsBusy = true;
  syncControlDisabled();
  els.autoLockSaved.textContent = 'Saving…';
  els.autoLockSaved.classList.add('is-visible');

  const response = await sendMessage('UPDATE_SETTINGS', patch);
  settingsBusy = false;
  if (response.ok) {
    flashNote(note || 'Saved');
  } else {
    els.autoLockSaved.classList.remove('is-visible');
    showToast(els.toast, friendlyError(response.error), 'error');
  }
  await refresh();
}

/* ------------------------------------------------------------------ events */

els.setupBtn.addEventListener('click', () => {
  chrome.tabs.create({ url: chrome.runtime.getURL('setup.html') });
  window.close();
});

els.lockNowBtn.addEventListener('click', async () => {
  if (els.lockNowBtn.disabled) return;
  els.lockNowBtn.disabled = true;
  const response = await sendMessage('LOCK');
  if (!response.ok) {
    els.lockNowBtn.disabled = false;
    showToast(els.toast, friendlyError(response.error), 'error');
    return;
  }
  await refresh();
});

els.openOptions.addEventListener('click', (event) => {
  event.preventDefault();
  chrome.runtime.openOptionsPage();
  window.close();
});

els.timeoutGrid.addEventListener('click', (event) => {
  const button = event.target.closest('.timeout-option');
  if (!button || settingsBusy) return;
  const minutes = Number(button.dataset.minutes);
  if (minutes === Number(currentState?.config?.autoLockMinutes)) return;
  applySetting({ autoLockMinutes: minutes }, 'Auto-lock saved');
});

els.timeoutGrid.addEventListener('keydown', (event) => {
  const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'];
  if (!keys.includes(event.key)) return;
  const buttons = Array.from(els.timeoutGrid.querySelectorAll('.timeout-option'));
  const index = buttons.indexOf(document.activeElement);
  if (index === -1) return;
  event.preventDefault();
  const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
  const next = buttons[(index + direction + buttons.length) % buttons.length];
  next.focus();
  next.click();
});

els.lockOnStartToggle.addEventListener('change', () => {
  applySetting({ lockOnStart: els.lockOnStartToggle.checked }, 'Saved');
});

els.lockOnScreenToggle.addEventListener('change', () => {
  applySetting({ lockOnScreenLock: els.lockOnScreenToggle.checked }, 'Saved');
});

watchState(() => { refresh(); });
chrome.storage.onChanged.addListener((changes, areaName) => {
  // Keep the compact lock card's relative "sealed at" label fresh if the
  // popup stays open for a while.
  if (areaName === 'local' && changes.state && activeView === 'locked') refresh();
});

/* -------------------------------------------------------------------- init */

applyBrandMarks();
renderShortcutHint();
buildTimeoutGrid();
refresh();
