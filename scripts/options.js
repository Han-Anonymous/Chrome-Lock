import {
  AUTO_LOCK_OPTIONS,
  getState,
  sendMessage,
  watchState,
  validatePassword,
  validatePin,
  setButtonBusy,
  showToast,
  friendlyError,
  describeEvent,
  reasonLabel,
  formatRelative,
  formatDate,
  formatIdleDuration,
  escapeHtml,
} from './shared.js';
import { mountLockScreen } from './lock-ui.js';

/* ------------------------------------------------------------------ elements */

const els = {
  railStatus: document.querySelector('.rail-status'),
  railStatusTitle: document.getElementById('railStatusTitle'),
  railStatusMeta: document.getElementById('railStatusMeta'),
  railShortcut: document.getElementById('railShortcut'),
  railLockBtn: document.getElementById('railLockBtn'),
  headerStatus: document.getElementById('headerStatus'),
  protectedSince: document.getElementById('protectedSince'),

  timeoutTiles: document.getElementById('timeoutTiles'),
  autoLockSummary: document.getElementById('autoLockSummary'),
  settingsSaved: document.getElementById('settingsSaved'),
  optLockOnStart: document.getElementById('optLockOnStart'),
  optLockOnScreen: document.getElementById('optLockOnScreen'),

  blockForm: document.getElementById('blockForm'),
  blockInput: document.getElementById('blockInput'),
  blockAddBtn: document.getElementById('blockAddBtn'),
  blockError: document.getElementById('blockError'),
  blockSaved: document.getElementById('blockSaved'),
  blockCount: document.getElementById('blockCount'),
  blockExportBtn: document.getElementById('blockExportBtn'),
  blockImportBtn: document.getElementById('blockImportBtn'),
  blockImportFile: document.getElementById('blockImportFile'),
  blockClearBtn: document.getElementById('blockClearBtn'),
  blockImportNote: document.getElementById('blockImportNote'),
  blockList: document.getElementById('blockList'),
  clearBlockDialog: document.getElementById('clearBlockDialog'),
  clearBlockLede: document.getElementById('clearBlockLede'),
  clearBlockCloseBtn: document.getElementById('clearBlockCloseBtn'),
  clearBlockCancelBtn: document.getElementById('clearBlockCancelBtn'),
  clearBlockConfirmBtn: document.getElementById('clearBlockConfirmBtn'),

  activityList: document.getElementById('activityList'),
  disableBtn: document.getElementById('disableBtn'),

  lockVeil: document.getElementById('lockVeil'),
  toast: document.getElementById('optionsToast'),

  credentialDialog: document.getElementById('credentialDialog'),
  credForm: document.getElementById('credForm'),
  credEyebrow: document.getElementById('credDialogEyebrow'),
  credTitle: document.getElementById('credDialogTitle'),
  credLede: document.getElementById('credDialogLede'),
  credCloseBtn: document.getElementById('credCloseBtn'),
  credCancelBtn: document.getElementById('credCancelBtn'),
  credSubmitBtn: document.getElementById('credSubmitBtn'),
  credVerifyGroup: document.getElementById('credVerifyGroup'),
  credCurrentLabel: document.getElementById('credCurrentLabel'),
  credCurrent: document.getElementById('credCurrent'),
  credNewSectionLabel: document.getElementById('credNewSectionLabel'),
  credNewLabel: document.getElementById('credNewLabel'),
  credNew: document.getElementById('credNew'),
  credNewHint: document.getElementById('credNewHint'),
  credConfirmLabel: document.getElementById('credConfirmLabel'),
  credConfirm: document.getElementById('credConfirm'),
  credError: document.getElementById('credError'),

  disableDialog: document.getElementById('disableDialog'),
  disableForm: document.getElementById('disableForm'),
  disableCloseBtn: document.getElementById('disableCloseBtn'),
  disableCancelBtn: document.getElementById('disableCancelBtn'),
  disableSubmitBtn: document.getElementById('disableSubmitBtn'),
  disableVerifyGroup: document.getElementById('disableVerifyGroup'),
  disableCurrentLabel: document.getElementById('disableCurrentLabel'),
  disableCurrent: document.getElementById('disableCurrent'),
  disableError: document.getElementById('disableError'),
};

const navLinks = Array.from(document.querySelectorAll('[data-nav]'));
const navSections = navLinks
  .map((link) => document.getElementById(link.dataset.nav))
  .filter(Boolean);
const revealButtons = Array.from(document.querySelectorAll('.reveal-btn'));
const credVerifyButtons = Array.from(els.credVerifyGroup.querySelectorAll('[data-verify]'));
const disableVerifyButtons = Array.from(els.disableVerifyGroup.querySelectorAll('[data-verify]'));

/* --------------------------------------------------------------------- state */

let currentState = null;
let lockScreen = null;
let loadSequence = 0;
let settingsBusy = false;
let savedTimer = null;
let credTarget = 'password';
let credVerify = 'password';
let disableVerify = 'password';
let blockBusy = false;
let blockSavedTimer = null;
let credBusy = false;
let disableBusy = false;
let scrollTicking = false;

const BLOCK_KIND_META = {
  domain: { tag: 'Site', detail: 'Domain + all subdomains' },
  url: { tag: 'URL', detail: 'URL prefix' },
  pattern: { tag: 'Pattern', detail: 'Wildcard URL' },
};

const BLOCK_GLYPHS = {
  domain: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.6 12h16.8M12 3.5c2.9 2.6 2.9 14.4 0 17M12 3.5c-2.9 2.6-2.9 14.4 0 17" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  url: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10.2 13.8a4 4 0 0 0 5.66 0l2.9-2.9a4 4 0 0 0-5.66-5.66l-1.3 1.3M13.8 10.2a4 4 0 0 0-5.66 0l-2.9 2.9a4 4 0 0 0 5.66 5.66l1.3-1.3" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  pattern: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v16M5.1 8l13.8 8M18.9 8 5.1 16" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
};

const BLOCK_EMPTY_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.6 12h16.8M12 3.5c2.9 2.6 2.9 14.4 0 17M12 3.5c-2.9 2.6-2.9 14.4 0 17" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/><path d="M5.2 5.2 18.8 18.8" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>';

const BLOCK_REMOVE_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m7 7 10 10M17 7 7 17" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

const TILE_DISPLAY = new Map([
  [0, { value: '∞', unit: 'Never', aria: 'Never auto-lock' }],
  [1, { value: '1', unit: 'minute', aria: 'Auto-lock after 1 minute' }],
  [5, { value: '5', unit: 'minutes', aria: 'Auto-lock after 5 minutes' }],
  [15, { value: '15', unit: 'minutes', aria: 'Auto-lock after 15 minutes' }],
  [30, { value: '30', unit: 'minutes', aria: 'Auto-lock after 30 minutes' }],
  [60, { value: '1', unit: 'hour', aria: 'Auto-lock after 1 hour' }],
]);

const ACTIVITY_ICONS = {
  lock: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10.5" width="14" height="10" rx="2.4" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle cx="12" cy="15.4" r="1.35" fill="currentColor"/><path d="M12 16.6v1.9" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  key: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="8" cy="12" r="3.6" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M11.6 12h9M17 12v3.2M20.5 12v2.2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  alert: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.6 21 19H3L12 3.6Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M12 9.3v4.4M12 16.2v.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  shield: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.2 19 6v5.4c0 4.4-2.8 7.6-7 9.4-4.2-1.8-7-5-7-9.4V6l7-2.8Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/><path d="m8.8 12 2.1 2.1 4.4-4.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pencil: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m14.6 5.6 3.8 3.8M5 19l1-4.4L16.4 4.2a1.5 1.5 0 0 1 2.1 0l1.3 1.3a1.5 1.5 0 0 1 0 2.1L9.4 18 5 19Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
  sliders: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h9M17 7h3M4 17h3M11 17h9" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><circle cx="15" cy="7" r="2.2" fill="none" stroke="currentColor" stroke-width="1.7"/><circle cx="9" cy="17" r="2.2" fill="none" stroke="currentColor" stroke-width="1.7"/></svg>',
  globe: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M3.6 12h16.8M12 3.5c2.9 2.6 2.9 14.4 0 17M12 3.5c-2.9 2.6-2.9 14.4 0 17" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
  power: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5v8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><path d="M7.2 6.6a7.5 7.5 0 1 0 9.6 0" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  dot: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.2" fill="currentColor"/></svg>',
};

/* ------------------------------------------------------------------- helpers */

function applyBrandMarks() {
  document.querySelectorAll('[data-brand-mark]').forEach((slot) => {
    if (!slot.firstElementChild) slot.innerHTML = globalThis.ChromeLockMarkup.brandMark();
  });
}

function shortcutKeys() {
  const platform = navigator.userAgentData?.platform || navigator.platform || '';
  const isMac = /mac|iphone|ipad|ipod/i.test(platform);
  return isMac ? ['⌘', '⇧', 'L'] : ['Ctrl', 'Shift', 'L'];
}

function renderShortcutHints() {
  const keys = shortcutKeys();
  els.railShortcut.replaceChildren(...keys.map((key) => {
    const kbd = document.createElement('kbd');
    kbd.textContent = key;
    return kbd;
  }));
  els.railShortcut.setAttribute('aria-label', `Keyboard shortcut: ${keys.join(' ')}`);
}

/* ------------------------------------------------------------------ settings */

function buildTimeoutTiles() {
  els.timeoutTiles.replaceChildren(...AUTO_LOCK_OPTIONS.map((option) => {
    const display = TILE_DISPLAY.get(option.value) || {
      value: String(option.value),
      unit: 'minutes',
      aria: `Auto-lock after ${option.longLabel}`,
    };
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'timeout-tile';
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-checked', 'false');
    button.setAttribute('tabindex', '-1');
    button.setAttribute('aria-label', display.aria);
    button.dataset.minutes = String(option.value);

    const check = document.createElement('span');
    check.className = 'timeout-tile__check';
    check.setAttribute('aria-hidden', 'true');
    const value = document.createElement('span');
    value.className = 'timeout-tile__value';
    value.textContent = display.value;
    const unit = document.createElement('span');
    unit.className = 'timeout-tile__unit';
    unit.textContent = display.unit;
    button.append(check, value, unit);
    return button;
  }));
}

function syncSettingControls() {
  const locked = Boolean(currentState?.locked);
  const disabled = settingsBusy || locked;
  els.timeoutTiles.querySelectorAll('.timeout-tile').forEach((tile) => {
    tile.disabled = disabled;
  });
  els.optLockOnStart.disabled = disabled;
  els.optLockOnScreen.disabled = disabled;
}

function updateSettingsView(state) {
  const config = state.config;
  if (!config) return;

  els.timeoutTiles.querySelectorAll('.timeout-tile').forEach((tile) => {
    const active = Number(tile.dataset.minutes) === Number(config.autoLockMinutes);
    tile.classList.toggle('is-active', active);
    tile.setAttribute('aria-checked', String(active));
    tile.tabIndex = active ? 0 : -1;
  });
  els.optLockOnStart.checked = Boolean(config.lockOnStart);
  els.optLockOnScreen.checked = Boolean(config.lockOnScreenLock);
  syncSettingControls();

  if (config.autoLockMinutes > 0) {
    els.autoLockSummary.textContent = `Chrome will seal itself after ${formatIdleDuration(config.autoLockMinutes)} without a click, tap, or keystroke.`;
    els.autoLockSummary.classList.remove('is-off');
  } else {
    els.autoLockSummary.textContent = 'Idle auto-lock is off. Chrome Lock will only seal when you ask it to, or when another trigger below fires.';
    els.autoLockSummary.classList.add('is-off');
  }
}

function flashSaved(text = 'Saved') {
  els.settingsSaved.textContent = text;
  els.settingsSaved.classList.add('is-visible');
  if (savedTimer) clearTimeout(savedTimer);
  savedTimer = setTimeout(() => els.settingsSaved.classList.remove('is-visible'), 1800);
}

async function applySetting(patch, note = 'Saved') {
  if (settingsBusy || !currentState || currentState.locked) return;
  settingsBusy = true;
  syncSettingControls();
  els.settingsSaved.textContent = 'Saving…';
  els.settingsSaved.classList.add('is-visible');
  if (savedTimer) clearTimeout(savedTimer);

  const response = await sendMessage('UPDATE_SETTINGS', patch);
  settingsBusy = false;

  if (response.ok) {
    flashSaved(note);
  } else {
    els.settingsSaved.classList.remove('is-visible');
    showToast(els.toast, friendlyError(response.error), 'error');
  }
  await loadState();
}

/* ----------------------------------------------------------- blocked addresses */

function flashBlockSaved(text = 'Saved') {
  els.blockSaved.textContent = text;
  els.blockSaved.classList.add('is-visible');
  if (blockSavedTimer) clearTimeout(blockSavedTimer);
  blockSavedTimer = setTimeout(() => els.blockSaved.classList.remove('is-visible'), 1800);
}

function hideBlockImportNote() {
  els.blockImportNote.hidden = true;
  els.blockImportNote.textContent = '';
  els.blockImportNote.removeAttribute('data-tone');
}

function showBlockImportNote(text, tone = 'info') {
  els.blockImportNote.hidden = false;
  els.blockImportNote.dataset.tone = tone;
  els.blockImportNote.textContent = text;
}

function syncBlockControls() {
  const locked = Boolean(currentState?.locked);
  const disabled = blockBusy || locked;
  const count = currentState?.blockRules?.length || 0;
  els.blockInput.disabled = disabled;
  els.blockAddBtn.disabled = disabled;
  els.blockImportBtn.disabled = disabled;
  els.blockExportBtn.disabled = disabled || count === 0;
  els.blockClearBtn.disabled = disabled || count === 0;
  els.blockList.querySelectorAll('[data-remove-rule]').forEach((button) => {
    button.disabled = disabled;
  });
}

function blockRuleItem(rule) {
  const meta = BLOCK_KIND_META[rule.kind] || BLOCK_KIND_META.domain;
  const glyph = BLOCK_GLYPHS[rule.kind] || BLOCK_GLYPHS.domain;
  const li = document.createElement('li');
  li.className = 'block-item';
  li.dataset.ruleId = rule.id;
  li.innerHTML = `
    <span class="block-item__glyph" data-kind="${escapeHtml(rule.kind)}" aria-hidden="true">${glyph}</span>
    <div class="block-item__copy">
      <p class="block-item__value">${escapeHtml(rule.value)}</p>
      <p class="block-item__meta">
        <span class="block-tag">${meta.tag}</span>
        <span>${meta.detail}</span>
        <i aria-hidden="true"></i>
        <span>Added ${escapeHtml(formatDate(rule.createdAt))}</span>
      </p>
    </div>
    <button type="button" class="block-item__remove" data-remove-rule="${escapeHtml(rule.id)}" aria-label="Remove ${escapeHtml(rule.value)} from the block list" title="Remove from the block list">
      ${BLOCK_REMOVE_ICON}
      <span>Remove</span>
    </button>`;
  return li;
}

function updateBlockView(state) {
  const rules = Array.isArray(state.blockRules) ? state.blockRules : [];
  els.blockCount.textContent = rules.length === 1
    ? '1 address blocked'
    : `${rules.length} addresses blocked`;

  if (rules.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'block-empty';
    empty.innerHTML = `
      <span class="block-empty__icon" aria-hidden="true">${BLOCK_EMPTY_ICON}</span>
      <div>
        <p class="block-empty__title">Nothing is blocked yet.</p>
        <p class="block-empty__desc">Add a website or URL above. Opening it will ask for your password or PIN first.</p>
      </div>`;
    els.blockList.replaceChildren(empty);
  } else {
    els.blockList.replaceChildren(...rules.map(blockRuleItem));
  }
  syncBlockControls();
}

function extractImportRules(text) {
  const source = String(text || '').replace(/^\uFEFF/, '').trim();
  if (!source) return { ok: false, message: 'That file is empty.' };

  let parsed;
  let isJson = false;
  try {
    parsed = JSON.parse(source);
    isJson = true;
  } catch (error) {
    isJson = false;
  }

  let items = [];
  if (isJson) {
    let rawItems = null;
    if (Array.isArray(parsed)) rawItems = parsed;
    else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.rules)) rawItems = parsed.rules;
    else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.blockRules)) rawItems = parsed.blockRules;
    if (!rawItems) {
      return { ok: false, message: 'That JSON file doesn’t contain a Chrome Lock block list.' };
    }
    items = rawItems.map((item) => {
      if (typeof item === 'string') return item.trim();
      if (item && typeof item === 'object') {
        const value = item.value ?? item.pattern ?? item.url ?? item.address ?? item.rule;
        return typeof value === 'string' ? value.trim() : item;
      }
      return item;
    }).filter((item) => (typeof item === 'string' ? item.length > 0 : true));
  } else {
    items = source
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'));
  }

  if (items.length === 0) return { ok: false, message: 'No addresses were found in that file.' };
  if (items.length > 2000) return { ok: false, message: 'That file has too many entries. The limit is 2,000 per import.' };
  return { ok: true, rules: items };
}

function exportBlockListFilename() {
  const now = new Date();
  const pad = (value) => String(value).padStart(2, '0');
  return `chrome-lock-blocklist-${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.json`;
}

/* --------------------------------------------------------------- status view */

function updateStatusView(state) {
  const locked = Boolean(state.locked);
  const config = state.config;

  els.railStatus.classList.toggle('is-locked', locked);
  els.railStatusTitle.textContent = locked ? 'Sealed' : 'Unsealed';
  els.railStatusMeta.textContent = locked
    ? `${reasonLabel(state.lockReason)} · unlock to manage`
    : 'Open · your seal is ready';

  els.headerStatus.classList.toggle('status-chip--locked', locked);
  els.headerStatus.classList.toggle('status-chip--open', !locked);
  els.headerStatus.innerHTML = `<i></i> ${locked ? 'Sealed' : 'Unsealed'}`;

  els.protectedSince.textContent = config?.createdAt
    ? `Protected since ${formatDate(config.createdAt)}`
    : 'Protected since —';

  els.railLockBtn.disabled = locked || els.railLockBtn.classList.contains('is-busy');
  els.disableBtn.disabled = locked;
}

function updateCredentialsView(state) {
  const credentials = state.credentials;
  document.querySelectorAll('[data-cred-updated]').forEach((node) => {
    const key = node.dataset.credUpdated;
    const updatedAt = credentials?.[key]?.updatedAt;
    node.textContent = updatedAt ? `Updated ${formatDate(updatedAt)}` : 'Updated —';
  });
  document.querySelectorAll('[data-change-credential]').forEach((button) => {
    button.disabled = Boolean(state.locked);
  });
}

function renderActivity(state) {
  const events = Array.isArray(state.events) ? state.events : [];
  if (events.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'activity-empty';
    empty.textContent = 'No activity yet. Lock or change a setting and it will show up here.';
    els.activityList.replaceChildren(empty);
    return;
  }

  const items = events.map((event) => {
    const info = describeEvent(event);
    const li = document.createElement('li');
    li.className = 'activity-item';
    li.dataset.tone = info.tone;
    const icon = ACTIVITY_ICONS[info.glyph] || ACTIVITY_ICONS.dot;
    const at = Number(event.at) || 0;
    li.innerHTML = `
      <span class="activity-item__icon" aria-hidden="true">${icon}</span>
      <div class="activity-item__copy">
        <p class="activity-item__title">${escapeHtml(info.title)}</p>
        <p class="activity-item__detail">${escapeHtml(info.detail)}</p>
      </div>
      <time class="activity-item__time" datetime="${at ? new Date(at).toISOString() : ''}" title="${escapeHtml(formatDate(at, true))}">${escapeHtml(formatRelative(at, state.now))}</time>`;
    return li;
  });
  els.activityList.replaceChildren(...items);
}

/* ----------------------------------------------------------------- lock veil */

function showLockVeil(state) {
  closeDialogsIfOpen();
  els.lockVeil.hidden = false;
  document.body.classList.add('options-locked');
  if (lockScreen) {
    lockScreen.update(state);
    return;
  }
  lockScreen = mountLockScreen(els.lockVeil, {
    variant: 'full',
    state,
    onUnlocked: () => { loadState(); },
  });
}

function hideLockVeil() {
  if (lockScreen) {
    lockScreen.destroy();
    lockScreen = null;
  }
  els.lockVeil.hidden = true;
  document.body.classList.remove('options-locked');
}

/* -------------------------------------------------------------------- render */

function render(state) {
  if (!state.initialized) {
    window.location.replace('setup.html');
    return;
  }
  currentState = state;
  updateStatusView(state);
  updateSettingsView(state);
  updateBlockView(state);
  updateCredentialsView(state);
  renderActivity(state);

  if (state.locked) showLockVeil(state);
  else hideLockVeil();
}

async function loadState() {
  const sequence = ++loadSequence;
  try {
    const state = await getState();
    if (sequence !== loadSequence) return;
    render(state);
  } catch (error) {
    if (sequence !== loadSequence) return;
    showToast(els.toast, 'Chrome Lock could not read its state. Retrying…', 'error');
  }
}

/* ----------------------------------------------------------------- events UI */

els.timeoutTiles.addEventListener('click', (event) => {
  const tile = event.target.closest('.timeout-tile');
  if (!tile || tile.disabled || settingsBusy) return;
  const minutes = Number(tile.dataset.minutes);
  if (minutes === Number(currentState?.config?.autoLockMinutes)) return;
  applySetting({ autoLockMinutes: minutes }, 'Auto-lock saved');
});

els.timeoutTiles.addEventListener('keydown', (event) => {
  const keys = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];
  if (!keys.includes(event.key)) return;
  const tiles = Array.from(els.timeoutTiles.querySelectorAll('.timeout-tile'));
  const index = tiles.indexOf(document.activeElement);
  if (index === -1) return;
  event.preventDefault();
  let nextIndex;
  if (event.key === 'Home') nextIndex = 0;
  else if (event.key === 'End') nextIndex = tiles.length - 1;
  else {
    const direction = event.key === 'ArrowLeft' || event.key === 'ArrowUp' ? -1 : 1;
    nextIndex = (index + direction + tiles.length) % tiles.length;
  }
  const next = tiles[nextIndex];
  next.focus();
  if (next.getAttribute('aria-checked') !== 'true') next.click();
});

els.optLockOnStart.addEventListener('change', () => {
  applySetting({ lockOnStart: els.optLockOnStart.checked }, 'Saved');
});

els.optLockOnScreen.addEventListener('change', () => {
  applySetting({ lockOnScreenLock: els.optLockOnScreen.checked }, 'Saved');
});

/* --------------------------------------------------------- blocked sites UI */

function blockFormFail(message) {
  els.blockError.textContent = message;
  els.blockInput.classList.add('is-invalid');
  els.blockInput.focus({ preventScroll: true });
}

els.blockInput.addEventListener('input', () => {
  els.blockInput.classList.remove('is-invalid');
  els.blockError.textContent = '';
});

els.blockForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (blockBusy) return;
  const value = els.blockInput.value;
  if (!value.trim()) {
    blockFormFail('Enter a website or URL to block.');
    return;
  }

  els.blockError.textContent = '';
  els.blockInput.classList.remove('is-invalid');
  blockBusy = true;
  setButtonBusy(els.blockAddBtn, true, 'Blocking…');
  syncBlockControls();

  const response = await sendMessage('ADD_BLOCK_RULE', { value });
  blockBusy = false;
  setButtonBusy(els.blockAddBtn, false);

  if (response.ok) {
    els.blockInput.value = '';
    els.blockInput.classList.remove('is-invalid');
    hideBlockImportNote();
    await loadState();
    flashBlockSaved('Blocked');
    showToast(els.toast, 'Address blocked.', 'info');
    els.blockInput.focus({ preventScroll: true });
    return;
  }

  syncBlockControls();
  blockFormFail(response.message || friendlyError(response.error));
});

els.blockList.addEventListener('click', async (event) => {
  const button = event.target.closest('[data-remove-rule]');
  if (!button || blockBusy || !currentState || currentState.locked) return;
  blockBusy = true;
  button.disabled = true;
  syncBlockControls();

  const response = await sendMessage('REMOVE_BLOCK_RULE', { id: button.dataset.removeRule });
  blockBusy = false;

  if (response.ok) {
    hideBlockImportNote();
    await loadState();
    flashBlockSaved('Removed');
    showToast(els.toast, response.removed ? 'Address removed from the block list.' : 'That address was already gone.', 'info');
  } else {
    syncBlockControls();
    showToast(els.toast, friendlyError(response.error), 'error');
    await loadState();
  }
});

els.blockExportBtn.addEventListener('click', async () => {
  if (blockBusy || !currentState || currentState.locked) return;
  blockBusy = true;
  setButtonBusy(els.blockExportBtn, true, 'Exporting…');
  syncBlockControls();

  const response = await sendMessage('EXPORT_BLOCK_RULES');
  if (!response.ok) {
    blockBusy = false;
    setButtonBusy(els.blockExportBtn, false);
    syncBlockControls();
    showToast(els.toast, friendlyError(response.error), 'error');
    return;
  }

  const payload = `${JSON.stringify(response.data, null, 2)}\n`;
  const blob = new Blob([payload], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = exportBlockListFilename();
  link.style.display = 'none';
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);

  blockBusy = false;
  setButtonBusy(els.blockExportBtn, false);
  syncBlockControls();
  flashBlockSaved('Exported');
  const count = response.data.rules.length;
  showToast(els.toast, `Exported ${count} ${count === 1 ? 'address' : 'addresses'}.`, 'info');
});

els.blockImportBtn.addEventListener('click', () => {
  if (blockBusy || !currentState || currentState.locked) return;
  els.blockImportFile.value = '';
  els.blockImportFile.click();
});

els.blockImportFile.addEventListener('change', async (event) => {
  const file = event.target.files && event.target.files[0];
  event.target.value = '';
  if (!file || blockBusy) return;

  if (file.size > 512 * 1024) {
    const message = 'That file is too large. Block list imports must be under 512 KB.';
    showBlockImportNote(message, 'error');
    showToast(els.toast, message, 'error');
    return;
  }

  let text;
  try {
    text = await file.text();
  } catch (error) {
    const message = 'That file could not be read.';
    showBlockImportNote(message, 'error');
    showToast(els.toast, message, 'error');
    return;
  }

  const extracted = extractImportRules(text);
  if (!extracted.ok) {
    showBlockImportNote(extracted.message, 'error');
    showToast(els.toast, extracted.message, 'error');
    return;
  }

  blockBusy = true;
  setButtonBusy(els.blockImportBtn, true, 'Importing…');
  syncBlockControls();

  const response = await sendMessage('IMPORT_BLOCK_RULES', { rules: extracted.rules });
  blockBusy = false;
  setButtonBusy(els.blockImportBtn, false);

  if (!response.ok) {
    syncBlockControls();
    const message = response.message || friendlyError(response.error);
    showBlockImportNote(message, 'error');
    showToast(els.toast, message, 'error');
    return;
  }

  const parts = [];
  if (response.added > 0) {
    parts.push(`Imported ${response.added} ${response.added === 1 ? 'address' : 'addresses'}`);
  } else {
    parts.push('No new addresses were added');
  }
  if (response.duplicates > 0) parts.push(`${response.duplicates} already listed`);
  if (response.limitSkipped > 0) parts.push(`${response.limitSkipped} skipped because the list is full`);
  if (response.invalidCount > 0) {
    const sample = response.invalid && response.invalid[0];
    const detail = sample
      ? `e.g. “${sample.value || 'empty entry'}” — ${sample.message}`
      : 'not a website or URL';
    parts.push(`${response.invalidCount} skipped as unreadable (${detail})`);
  }
  let tone = 'info';
  if (response.added === 0 && response.duplicates === 0) tone = 'error';
  else if (response.duplicates > 0 || response.invalidCount > 0 || response.limitSkipped > 0) tone = 'warning';
  const summary = `${parts.join(' · ')}.${response.total > 0 ? ` ${response.total} total on this browser.` : ''}`;

  showBlockImportNote(summary, tone);
  await loadState();
  if (response.added > 0) {
    flashBlockSaved('Imported');
    showToast(els.toast, `Imported ${response.added} ${response.added === 1 ? 'address' : 'addresses'}.`, 'info');
  } else {
    showToast(els.toast, 'Nothing new to import.', 'info');
  }
});

function openClearBlockDialog() {
  if (blockBusy || !currentState || currentState.locked) return;
  const count = currentState.blockRules?.length || 0;
  if (count === 0) return;
  els.clearBlockLede.textContent = count === 1
    ? 'This removes the 1 blocked address from this browser. Tabs you already unlocked stay open until they are closed.'
    : `This removes all ${count} blocked addresses from this browser. Tabs you already unlocked stay open until they are closed.`;
  if (!els.clearBlockDialog.open) els.clearBlockDialog.showModal();
}

function closeClearBlockDialog() {
  if (els.clearBlockDialog.open) els.clearBlockDialog.close();
}

els.blockClearBtn.addEventListener('click', openClearBlockDialog);
els.clearBlockCloseBtn.addEventListener('click', closeClearBlockDialog);
els.clearBlockCancelBtn.addEventListener('click', closeClearBlockDialog);
els.clearBlockDialog.addEventListener('click', (event) => {
  if (event.target === els.clearBlockDialog) closeClearBlockDialog();
});
els.clearBlockConfirmBtn.addEventListener('click', async () => {
  if (blockBusy) return;
  blockBusy = true;
  els.clearBlockConfirmBtn.disabled = true;
  syncBlockControls();

  const response = await sendMessage('CLEAR_BLOCK_RULES');
  blockBusy = false;
  els.clearBlockConfirmBtn.disabled = false;
  closeClearBlockDialog();

  if (response.ok) {
    hideBlockImportNote();
    await loadState();
    flashBlockSaved('Cleared');
    showToast(els.toast, response.removed > 0 ? 'Block list cleared.' : 'The block list is already empty.', 'info');
  } else {
    syncBlockControls();
    showToast(els.toast, friendlyError(response.error), 'error');
    await loadState();
  }
});

els.railLockBtn.addEventListener('click', async () => {
  if (els.railLockBtn.disabled || !currentState || currentState.locked) return;
  setButtonBusy(els.railLockBtn, true, 'Sealing…');
  const response = await sendMessage('LOCK');
  if (!response.ok) {
    setButtonBusy(els.railLockBtn, false);
    els.railLockBtn.disabled = false;
    showToast(els.toast, friendlyError(response.error), 'error');
    return;
  }
  await loadState();
  setButtonBusy(els.railLockBtn, false);
  if (currentState?.locked) els.railLockBtn.disabled = true;
});

/* -------------------------------------------------------------- reveal toggles */

function nounForInput(inputId) {
  if (inputId === 'credCurrent') return credVerify === 'pin' ? 'PIN' : 'password';
  if (inputId === 'credNew' || inputId === 'credConfirm') return credTarget === 'pin' ? 'PIN' : 'password';
  if (inputId === 'disableCurrent') return disableVerify === 'pin' ? 'PIN' : 'password';
  return 'value';
}

function setRevealState(button, active, noun) {
  const label = `${active ? 'Hide' : 'Show'} ${noun}`;
  button.classList.toggle('is-active', active);
  button.setAttribute('aria-label', label);
  button.setAttribute('title', label);
}

function resetReveals() {
  revealButtons.forEach((button) => {
    const input = document.getElementById(button.dataset.reveal);
    if (input) input.type = 'password';
    setRevealState(button, false, nounForInput(button.dataset.reveal));
  });
}

revealButtons.forEach((button) => {
  button.addEventListener('click', () => {
    const input = document.getElementById(button.dataset.reveal);
    if (!input) return;
    const show = input.type === 'password';
    input.type = show ? 'text' : 'password';
    setRevealState(button, show, nounForInput(button.dataset.reveal));
    input.focus({ preventScroll: true });
  });
});

/* --------------------------------------------------------- credential dialog */

function markInvalid(inputs, invalid) {
  inputs.forEach((input) => input.classList.toggle('is-invalid', invalid));
}

function updateCredentialLabels() {
  const isPin = credTarget === 'pin';
  els.credEyebrow.textContent = `Security · ${isPin ? 'PIN' : 'Password'}`;
  els.credTitle.textContent = isPin ? 'Change PIN' : 'Change password';
  els.credLede.textContent = isPin
    ? 'Confirm it’s you first, then choose a new PIN. Your password keeps working as before.'
    : 'Confirm it’s you first, then choose a new password. Your PIN keeps working as before.';
  els.credSubmitBtn.querySelector('[data-label]').textContent = isPin ? 'Update PIN' : 'Update password';

  els.credNewSectionLabel.textContent = isPin ? 'New PIN' : 'New password';
  els.credNewLabel.textContent = isPin ? 'New PIN' : 'New password';
  els.credConfirmLabel.textContent = isPin ? 'Confirm new PIN' : 'Confirm new password';

  if (isPin) {
    for (const input of [els.credNew, els.credConfirm]) {
      input.classList.add('text-input--pin');
      input.setAttribute('inputmode', 'numeric');
      input.setAttribute('autocomplete', 'off');
      input.setAttribute('maxlength', '8');
    }
    els.credNew.placeholder = '4 to 8 digits';
    els.credConfirm.placeholder = 'Type it once more';
    els.credNewHint.textContent = 'Use 4 to 8 digits. Repeated digits and simple sequences like 1234 aren’t allowed.';
  } else {
    for (const input of [els.credNew, els.credConfirm]) {
      input.classList.remove('text-input--pin');
      input.setAttribute('inputmode', 'text');
      input.setAttribute('autocomplete', 'new-password');
      input.setAttribute('maxlength', '128');
    }
    els.credNew.placeholder = 'At least 8 characters';
    els.credConfirm.placeholder = 'Type it once more';
    els.credNewHint.textContent = 'Use 12+ characters with a mix of words, numbers, and symbols for a stronger seal.';
  }
}

function applyCredVerifyLabels() {
  const isPin = credVerify === 'pin';
  credVerifyButtons.forEach((button) => {
    const active = button.dataset.verify === credVerify;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  els.credCurrentLabel.textContent = isPin ? 'Current PIN' : 'Current password';
  els.credCurrent.placeholder = isPin ? 'Enter your current PIN' : 'Enter your current password';
  els.credCurrent.setAttribute('inputmode', isPin ? 'numeric' : 'text');
  els.credCurrent.setAttribute('autocomplete', isPin ? 'off' : 'current-password');
  els.credCurrent.setAttribute('maxlength', isPin ? '8' : '128');
  els.credCurrent.setAttribute('aria-label', isPin ? 'Current PIN' : 'Current password');
  const reveal = document.querySelector('[data-reveal="credCurrent"]');
  if (reveal) setRevealState(reveal, els.credCurrent.type !== 'password', isPin ? 'PIN' : 'password');
}

function resetCredentialForm() {
  credBusy = false;
  setButtonBusy(els.credSubmitBtn, false);
  els.credForm.reset();
  els.credError.textContent = '';
  for (const input of [els.credCurrent, els.credNew, els.credConfirm]) {
    input.classList.remove('is-invalid');
    input.type = 'password';
  }
  credVerify = 'password';
  applyCredVerifyLabels();
  resetReveals();
}

function setCredVerify(nextMethod, { focus = false } = {}) {
  if (credBusy || nextMethod === credVerify) return;
  credVerify = nextMethod;
  els.credCurrent.value = '';
  els.credError.textContent = '';
  els.credCurrent.classList.remove('is-invalid');
  els.credCurrent.type = 'password';
  applyCredVerifyLabels();
  resetReveals();
  if (focus) els.credCurrent.focus({ preventScroll: true });
}

function openCredentialDialog(target) {
  if (!currentState || currentState.locked) return;
  credTarget = target === 'pin' ? 'pin' : 'password';
  resetCredentialForm();
  updateCredentialLabels();
  applyCredVerifyLabels();
  if (els.credentialDialog.open) return;
  els.credentialDialog.showModal();
  requestAnimationFrame(() => els.credCurrent.focus({ preventScroll: true }));
}

function closeCredentialDialog() {
  if (credBusy) return;
  if (els.credentialDialog.open) els.credentialDialog.close();
  resetCredentialForm();
}

function credFail(message, inputs = []) {
  els.credError.textContent = message;
  markInvalid(inputs, true);
  inputs[0]?.focus({ preventScroll: true });
}

credVerifyButtons.forEach((button) => {
  button.addEventListener('click', () => setCredVerify(button.dataset.verify, { focus: true }));
});

els.credCurrent.addEventListener('input', () => {
  if (credVerify === 'pin') {
    const digits = els.credCurrent.value.replace(/\D/g, '').slice(0, 8);
    if (digits !== els.credCurrent.value) els.credCurrent.value = digits;
  }
  els.credCurrent.classList.remove('is-invalid');
  els.credError.textContent = '';
});

for (const input of [els.credNew, els.credConfirm]) {
  input.addEventListener('input', () => {
    if (credTarget === 'pin') {
      const digits = input.value.replace(/\D/g, '').slice(0, 8);
      if (digits !== input.value) input.value = digits;
    }
    input.classList.remove('is-invalid');
    els.credError.textContent = '';
  });
}

els.credForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (credBusy) return;

  els.credError.textContent = '';
  markInvalid([els.credCurrent, els.credNew, els.credConfirm], false);

  const verifySecret = els.credCurrent.value;
  const newSecret = els.credNew.value;
  const confirmation = els.credConfirm.value;

  if (!verifySecret) {
    credFail(credVerify === 'pin' ? 'Enter your current PIN.' : 'Enter your current password.', [els.credCurrent]);
    return;
  }
  if (credVerify === 'pin' && !/^\d{4,8}$/.test(verifySecret)) {
    credFail('Your current PIN is 4 to 8 digits.', [els.credCurrent]);
    return;
  }

  const newError = credTarget === 'pin' ? validatePin(newSecret) : validatePassword(newSecret);
  if (newError) {
    credFail(newError, [els.credNew]);
    return;
  }
  if (!confirmation) {
    credFail(credTarget === 'pin' ? 'Type your new PIN once more to confirm it.' : 'Type your new password once more to confirm it.', [els.credConfirm]);
    return;
  }
  if (newSecret !== confirmation) {
    credFail(credTarget === 'pin' ? 'Those PINs don’t match. Try again.' : 'Those passwords don’t match. Try again.', [els.credConfirm]);
    return;
  }
  if (verifyMethodMatchesCredential()) {
    // Compared in the worker as well; this catches the obvious same-value case
    // when the user verified with the very credential they are changing.
    if (verifySecret === newSecret) {
      credFail(`Choose a new ${credTarget === 'pin' ? 'PIN' : 'password'} that is different from your current one.`, [els.credNew]);
      return;
    }
  }

  credBusy = true;
  setButtonBusy(els.credSubmitBtn, true, 'Updating…');
  const response = await sendMessage('CHANGE_CREDENTIAL', {
    target: credTarget,
    verifyMethod: credVerify,
    verifySecret,
    newSecret,
  });
  credBusy = false;
  setButtonBusy(els.credSubmitBtn, false);

  if (response.ok) {
    const noun = credTarget === 'pin' ? 'PIN' : 'Password';
    els.credentialDialog.close();
    resetCredentialForm();
    showToast(els.toast, `${noun} updated.`);
    await loadState();
    return;
  }

  if (response.error === 'invalid_current') {
    credFail(`That current ${credVerify === 'pin' ? 'PIN' : 'password'} is not correct.`, [els.credCurrent]);
    return;
  }
  if (response.error === 'invalid_password' || response.error === 'invalid_pin') {
    credFail(response.message || friendlyError(response.error), [els.credNew]);
    return;
  }
  if (response.error === 'locked') {
    els.credentialDialog.close();
    resetCredentialForm();
    showToast(els.toast, 'Unlock the profile first.', 'error');
    await loadState();
    return;
  }
  credFail(friendlyError(response.error));
});

function verifyMethodMatchesCredential() {
  return credVerify === credTarget;
}

function handleCredentialDialogCancel(event) {
  if (credBusy) {
    event.preventDefault();
    return;
  }
  // Let the native close proceed, then clear the form once it has closed.
  setTimeout(resetCredentialForm, 0);
}

els.credentialDialog.addEventListener('cancel', handleCredentialDialogCancel);
els.credentialDialog.addEventListener('close', () => {
  if (!credBusy) resetCredentialForm();
});
els.credentialDialog.addEventListener('click', (event) => {
  if (event.target === els.credentialDialog) closeCredentialDialog();
});
els.credCloseBtn.addEventListener('click', closeCredentialDialog);
els.credCancelBtn.addEventListener('click', closeCredentialDialog);

/* ------------------------------------------------------------ disable dialog */

function applyDisableVerifyLabels() {
  const isPin = disableVerify === 'pin';
  disableVerifyButtons.forEach((button) => {
    const active = button.dataset.verify === disableVerify;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
  });
  els.disableCurrentLabel.textContent = isPin ? 'Current PIN' : 'Current password';
  els.disableCurrent.placeholder = isPin ? 'Enter your current PIN' : 'Enter your current password';
  els.disableCurrent.setAttribute('inputmode', isPin ? 'numeric' : 'text');
  els.disableCurrent.setAttribute('autocomplete', isPin ? 'off' : 'current-password');
  els.disableCurrent.setAttribute('maxlength', isPin ? '8' : '128');
  els.disableCurrent.setAttribute('aria-label', isPin ? 'Current PIN' : 'Current password');
  const reveal = document.querySelector('[data-reveal="disableCurrent"]');
  if (reveal) setRevealState(reveal, els.disableCurrent.type !== 'password', isPin ? 'PIN' : 'password');
}

function resetDisableForm() {
  disableBusy = false;
  setButtonBusy(els.disableSubmitBtn, false);
  els.disableForm.reset();
  els.disableError.textContent = '';
  els.disableCurrent.classList.remove('is-invalid');
  els.disableCurrent.type = 'password';
  disableVerify = 'password';
  applyDisableVerifyLabels();
  resetReveals();
}

function setDisableVerify(nextMethod, { focus = false } = {}) {
  if (disableBusy || nextMethod === disableVerify) return;
  disableVerify = nextMethod;
  els.disableCurrent.value = '';
  els.disableError.textContent = '';
  els.disableCurrent.classList.remove('is-invalid');
  els.disableCurrent.type = 'password';
  applyDisableVerifyLabels();
  resetReveals();
  if (focus) els.disableCurrent.focus({ preventScroll: true });
}

function openDisableDialog() {
  if (!currentState || currentState.locked) return;
  resetDisableForm();
  if (els.disableDialog.open) return;
  els.disableDialog.showModal();
  requestAnimationFrame(() => els.disableCurrent.focus({ preventScroll: true }));
}

function closeDisableDialog() {
  if (disableBusy) return;
  if (els.disableDialog.open) els.disableDialog.close();
  resetDisableForm();
}

disableVerifyButtons.forEach((button) => {
  button.addEventListener('click', () => setDisableVerify(button.dataset.verify, { focus: true }));
});

els.disableCurrent.addEventListener('input', () => {
  if (disableVerify === 'pin') {
    const digits = els.disableCurrent.value.replace(/\D/g, '').slice(0, 8);
    if (digits !== els.disableCurrent.value) els.disableCurrent.value = digits;
  }
  els.disableCurrent.classList.remove('is-invalid');
  els.disableError.textContent = '';
});

els.disableForm.addEventListener('submit', async (event) => {
  event.preventDefault();
  if (disableBusy) return;

  els.disableError.textContent = '';
  els.disableCurrent.classList.remove('is-invalid');
  const verifySecret = els.disableCurrent.value;

  if (!verifySecret) {
    els.disableError.textContent = disableVerify === 'pin' ? 'Enter your current PIN.' : 'Enter your current password.';
    els.disableCurrent.classList.add('is-invalid');
    els.disableCurrent.focus({ preventScroll: true });
    return;
  }
  if (disableVerify === 'pin' && !/^\d{4,8}$/.test(verifySecret)) {
    els.disableError.textContent = 'Your current PIN is 4 to 8 digits.';
    els.disableCurrent.classList.add('is-invalid');
    els.disableCurrent.focus({ preventScroll: true });
    return;
  }

  disableBusy = true;
  setButtonBusy(els.disableSubmitBtn, true, 'Turning off…');
  const response = await sendMessage('DISABLE', { verifyMethod: disableVerify, verifySecret });
  disableBusy = false;
  setButtonBusy(els.disableSubmitBtn, false);

  if (response.ok) {
    els.disableDialog.close();
    resetDisableForm();
    showToast(els.toast, 'Chrome Lock turned off.');
    setTimeout(() => { window.location.replace('setup.html'); }, 300);
    return;
  }

  if (response.error === 'invalid_current') {
    els.disableError.textContent = `That current ${disableVerify === 'pin' ? 'PIN' : 'password'} is not correct.`;
    els.disableCurrent.value = '';
    els.disableCurrent.classList.add('is-invalid');
    els.disableCurrent.focus({ preventScroll: true });
    return;
  }
  if (response.error === 'locked') {
    els.disableDialog.close();
    resetDisableForm();
    showToast(els.toast, 'Unlock the profile first.', 'error');
    await loadState();
    return;
  }
  els.disableError.textContent = friendlyError(response.error);
});

function handleDisableDialogCancel(event) {
  if (disableBusy) {
    event.preventDefault();
    return;
  }
  setTimeout(resetDisableForm, 0);
}

els.disableDialog.addEventListener('cancel', handleDisableDialogCancel);
els.disableDialog.addEventListener('close', () => {
  if (!disableBusy) resetDisableForm();
});
els.disableDialog.addEventListener('click', (event) => {
  if (event.target === els.disableDialog) closeDisableDialog();
});
els.disableCloseBtn.addEventListener('click', closeDisableDialog);
els.disableCancelBtn.addEventListener('click', closeDisableDialog);
els.disableBtn.addEventListener('click', openDisableDialog);

function closeDialogsIfOpen() {
  for (const dialog of [els.clearBlockDialog, els.credentialDialog, els.disableDialog]) {
    if (dialog.open) dialog.close();
  }
  els.clearBlockConfirmBtn.disabled = false;
  if (!credBusy) resetCredentialForm();
  if (!disableBusy) resetDisableForm();
}

/* ----------------------------------------------------------- credential cards */

document.querySelectorAll('[data-change-credential]').forEach((button) => {
  button.addEventListener('click', () => openCredentialDialog(button.dataset.changeCredential));
});

/* ------------------------------------------------------------------ nav spy */

function setActiveNav(id) {
  navLinks.forEach((link) => {
    const active = link.dataset.nav === id;
    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'true');
    else link.removeAttribute('aria-current');
  });
}

function updateActiveNav() {
  if (navSections.length === 0) return;
  const scrollTop = window.scrollY;
  const viewport = window.innerHeight;
  const docHeight = document.documentElement.scrollHeight;
  if (scrollTop + viewport >= docHeight - 4) {
    setActiveNav(navSections[navSections.length - 1].id);
    return;
  }
  const marker = scrollTop + Math.min(viewport * 0.32, 240);
  let activeId = navSections[0].id;
  for (const section of navSections) {
    const top = section.getBoundingClientRect().top + scrollTop;
    if (top <= marker) activeId = section.id;
  }
  setActiveNav(activeId);
}

window.addEventListener('scroll', () => {
  if (scrollTicking) return;
  scrollTicking = true;
  requestAnimationFrame(() => {
    scrollTicking = false;
    updateActiveNav();
  });
}, { passive: true });

navLinks.forEach((link) => {
  link.addEventListener('click', () => setActiveNav(link.dataset.nav));
});

/* ---------------------------------------------------------------------- init */

watchState(() => { loadState(); }, ['state', 'auth', 'config', 'events', 'blockRules']);
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  if (changes.state) loadState();
});

applyBrandMarks();
renderShortcutHints();
buildTimeoutTiles();
loadState();
