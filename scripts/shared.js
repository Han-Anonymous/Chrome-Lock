/**
 * Shared helpers for extension pages (popup, setup, options, lock page).
 */

export const AUTO_LOCK_OPTIONS = [
  { value: 1, label: '1 min', longLabel: '1 minute' },
  { value: 5, label: '5 min', longLabel: '5 minutes' },
  { value: 15, label: '15 min', longLabel: '15 minutes' },
  { value: 30, label: '30 min', longLabel: '30 minutes' },
  { value: 60, label: '1 hour', longLabel: '1 hour' },
  { value: 0, label: 'Never', longLabel: 'Never' },
];

export const METHOD_LABELS = {
  password: 'Password',
  pin: 'PIN',
};

export const REASON_LABELS = {
  manual: 'Manual lock',
  shortcut: 'Keyboard shortcut',
  menu: 'Toolbar menu',
  idle: 'Idle timeout',
  startup: 'Chrome startup',
  'screen-lock': 'Screen lock',
  setup: 'After setup',
};

export const COMMON_PASSWORDS = new Set([
  '12345678', '123456789', '1234567890', 'password', 'password1', 'password123',
  'qwertyui', 'qwerty123', 'letmein1', 'iloveyou', 'admin123', 'welcome1',
  'abc12345', 'football', 'baseball', 'sunshine', 'princess', 'trustno1',
  'chrome123', 'chrome-lock', 'chromelock',
]);

/* ------------------------------------------------------------------ messages */

export async function sendMessage(type, payload) {
  try {
    const response = await chrome.runtime.sendMessage({ type, payload });
    return response && typeof response === 'object' ? response : { ok: false, error: 'internal' };
  } catch (error) {
    return { ok: false, error: 'disconnected' };
  }
}

export async function getState() {
  const response = await sendMessage('GET_STATE');
  if (!response.ok) throw new Error(response.error || 'Could not read Chrome Lock state.');
  return response.state;
}

/**
 * Observe changes that affect what an extension page displays.
 * The callback receives the raw chrome.storage.onChanged changes object.
 */
export function watchState(callback, keys = ['state', 'auth', 'config', 'events']) {
  const listener = (changes, areaName) => {
    if (areaName !== 'local') return;
    if (keys.some((key) => Object.prototype.hasOwnProperty.call(changes, key))) callback(changes);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}

/* ---------------------------------------------------------------- validation */

export function validatePassword(password) {
  if (typeof password !== 'string' || password.length === 0) return 'Enter a password.';
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (password.length > 128) return 'Password must be 128 characters or fewer.';
  if (!password.trim()) return 'Password cannot be only spaces.';
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return 'That password is too common. Choose something less predictable.';
  return null;
}

export function validatePin(pin) {
  if (typeof pin !== 'string' || pin.length === 0) return 'Enter a PIN.';
  if (!/^\d{4,8}$/.test(pin)) return 'PIN must be 4 to 8 digits (numbers only).';
  if (/^(\d)\1+$/.test(pin)) return 'PIN cannot use the same digit repeatedly.';
  const digits = pin.split('').map(Number);
  const ascending = digits.every((digit, index) => index === 0 || digit === digits[index - 1] + 1);
  const descending = digits.every((digit, index) => index === 0 || digit === digits[index - 1] - 1);
  if (ascending || descending) return 'PIN cannot be a simple sequence like 1234 or 4321.';
  return null;
}

export function passwordStrength(password) {
  const value = typeof password === 'string' ? password : '';
  if (value.length < 8) return { score: 0, label: 'Too short' };
  const classes = [/[a-z]/, /[A-Z]/, /\d/, /[^A-Za-z0-9]/].filter((pattern) => pattern.test(value)).length;
  let score = 1;
  if (value.length >= 12 || classes >= 3) score = 2;
  if (value.length >= 12 && classes >= 3) score = 3;
  if (value.length >= 16 && classes >= 3) score = 4;
  if (value.length >= 10 && classes >= 4) score = Math.max(score, 4);
  const labels = ['Too short', 'Weak', 'Fair', 'Strong', 'Excellent'];
  return { score, label: labels[score] };
}

/* ---------------------------------------------------------------- formatting */

export function formatCountdown(ms) {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, '0')}`;
}

export function formatRelative(timestamp, now = Date.now()) {
  if (!timestamp) return '—';
  const diff = Math.max(0, now - timestamp);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'Just now';
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr${hours === 1 ? '' : 's'} ago`;
  const days = Math.floor(hours / 24);
  if (days === 1) return 'Yesterday';
  if (days < 7) return `${days} days ago`;
  return formatDate(timestamp);
}

export function formatDate(timestamp, withTime = false) {
  if (!timestamp) return '—';
  const date = new Date(timestamp);
  const options = { month: 'short', day: 'numeric', year: 'numeric' };
  if (withTime) {
    options.hour = 'numeric';
    options.minute = '2-digit';
  }
  return date.toLocaleDateString(undefined, options);
}

export function formatTime(timestamp) {
  if (!timestamp) return '';
  return new Date(timestamp).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

export function formatSealedAt(timestamp) {
  if (!timestamp) return 'Sealed just now';
  const date = new Date(timestamp);
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) return `Sealed today at ${formatTime(timestamp)}`;
  return `Sealed ${formatDate(timestamp)} at ${formatTime(timestamp)}`;
}

export function formatIdleDuration(minutes) {
  const option = AUTO_LOCK_OPTIONS.find((item) => item.value === minutes);
  return option ? option.longLabel : `${minutes} minutes`;
}

export function reasonLabel(reason) {
  return REASON_LABELS[reason] || 'Profile lock';
}

export function describeReasonDetail(reason) {
  switch (reason) {
    case 'shortcut': return 'Keyboard shortcut';
    case 'menu': return 'Toolbar menu';
    case 'idle': return 'Auto-locked after inactivity';
    case 'startup': return 'Locked when Chrome started';
    case 'screen-lock': return 'Computer screen was locked';
    case 'setup': return 'Locked after setup';
    case 'manual':
    default: return 'Manual lock';
  }
}

/** Human-friendly copy for an activity log entry. */
export function describeEvent(event) {
  switch (event.type) {
    case 'locked':
      return {
        tone: 'locked',
        glyph: 'lock',
        title: 'Profile sealed',
        detail: describeReasonDetail(event.reason),
      };
    case 'unlocked':
      return {
        tone: 'open',
        glyph: 'key',
        title: 'Profile opened',
        detail: `Unlocked with ${METHOD_LABELS[event.method] || 'credentials'}`,
      };
    case 'failed':
      if (event.scope === 'site') {
        return {
          tone: 'alert',
          glyph: 'alert',
          title: 'Failed site unlock',
          detail: `Incorrect ${METHOD_LABELS[event.method] || 'credential'} for ${event.host || 'a blocked address'}`,
        };
      }
      return {
        tone: 'alert',
        glyph: 'alert',
        title: 'Failed unlock attempt',
        detail: `Incorrect ${METHOD_LABELS[event.method] || 'credential'}`,
      };
    case 'site_unlocked':
      return {
        tone: 'open',
        glyph: 'globe',
        title: 'Blocked site opened',
        detail: `${event.host || 'Blocked address'} · unlocked with ${METHOD_LABELS[event.method] || 'credentials'}`,
      };
    case 'block_list_changed': {
      if (event.action === 'added') {
        return {
          tone: 'info',
          glyph: 'globe',
          title: 'Address blocked',
          detail: `Added ${event.target || 'address'} to the block list`,
        };
      }
      if (event.action === 'removed') {
        return {
          tone: 'open',
          glyph: 'globe',
          title: 'Address unblocked',
          detail: `Removed ${event.target || 'address'} from the block list`,
        };
      }
      if (event.action === 'imported') {
        return {
          tone: 'info',
          glyph: 'globe',
          title: 'Block list imported',
          detail: `${event.count || 0} ${event.count === 1 ? 'address' : 'addresses'} added`,
        };
      }
      if (event.action === 'cleared') {
        return {
          tone: 'alert',
          glyph: 'globe',
          title: 'Block list cleared',
          detail: `${event.count || 0} ${event.count === 1 ? 'address' : 'addresses'} removed`,
        };
      }
      return { tone: 'info', glyph: 'globe', title: 'Block list updated', detail: '' };
    }
    case 'enabled':
      return {
        tone: 'open',
        glyph: 'shield',
        title: 'Chrome Lock enabled',
        detail: 'Password and PIN created',
      };
    case 'credential_changed':
      return {
        tone: 'info',
        glyph: 'pencil',
        title: `${METHOD_LABELS[event.target] || 'Credential'} updated`,
        detail: event.target === 'pin' ? 'A new PIN is now active' : 'A new password is now active',
      };
    case 'settings_changed': {
      let detail = 'Auto-lock settings updated';
      if (event.setting === 'autoLockMinutes') {
        detail = event.value === 0 ? 'Auto-lock set to Never' : `Auto-lock set to ${event.value} min`;
      } else if (event.setting === 'lockOnStart') {
        detail = `Lock on Chrome startup ${event.value ? 'turned on' : 'turned off'}`;
      } else if (event.setting === 'lockOnScreenLock') {
        detail = `Lock on screen lock ${event.value ? 'turned on' : 'turned off'}`;
      }
      return { tone: 'info', glyph: 'sliders', title: 'Settings updated', detail };
    }
    case 'disabled':
      return {
        tone: 'alert',
        glyph: 'power',
        title: 'Chrome Lock turned off',
        detail: 'Password and PIN were removed from this browser',
      };
    default:
      return { tone: 'info', glyph: 'dot', title: 'Activity', detail: '' };
  }
}

/* ------------------------------------------------------------------- UI bits */

let toastTimer = null;

export function showToast(element, message, tone = 'info') {
  if (!element) return;
  element.textContent = message;
  element.dataset.tone = tone;
  element.classList.add('is-visible');
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    element.classList.remove('is-visible');
  }, 2800);
}

export function setButtonBusy(button, busy, busyLabel) {
  if (!button) return;
  if (busy) {
    if (!button.dataset.idleLabel) button.dataset.idleLabel = button.querySelector('[data-label]')?.textContent || button.textContent;
    button.disabled = true;
    button.classList.add('is-busy');
    const label = button.querySelector('[data-label]');
    if (label && busyLabel) label.textContent = busyLabel;
  } else {
    button.disabled = false;
    button.classList.remove('is-busy');
    const label = button.querySelector('[data-label]');
    if (label && button.dataset.idleLabel) label.textContent = button.dataset.idleLabel;
    delete button.dataset.idleLabel;
  }
}

export function escapeHtml(value) {
  return String(value)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#039;');
}

export function friendlyError(error) {
  switch (error) {
    case 'invalid_current': return 'That credential is not correct.';
    case 'rate_limited': return 'Too many attempts. Please wait a moment.';
    case 'locked': return 'Unlock the profile first.';
    case 'not_initialized': return 'Chrome Lock is not set up yet.';
    case 'already_initialized': return 'Chrome Lock is already set up.';
    case 'already_blocked': return 'That address is already on your block list.';
    case 'invalid_block': return 'That address can’t be blocked.';
    case 'too_many_rules': return 'Your block list is full. Remove an address before adding another.';
    case 'too_many_items': return 'That file has too many entries.';
    case 'invalid_request': return 'That request wasn’t valid.';
    case 'disconnected': return 'Chrome Lock is reconnecting. Please try again.';
    default: return 'Something went wrong. Please try again.';
  }
}
