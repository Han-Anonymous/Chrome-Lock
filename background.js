'use strict';

/**
 * Chrome Lock — service worker
 *
 * Single source of truth for credentials, lock state, throttling and tab
 * enforcement. Content scripts and extension pages never read secrets or
 * hashes; they only talk to this worker through runtime messages.
 */

const STORAGE_KEYS = ['auth', 'config', 'state', 'throttle', 'events', 'blockRules'];
const SESSION_STATE_DEFAULT = { locked: false, lockedAt: null, reason: null, lastMethod: 'password' };
const AUTO_LOCK_OPTIONS = [0, 1, 5, 15, 30, 60];
const MAX_BLOCK_RULES = 500;
const MAX_BLOCK_RULE_LENGTH = 2048;
const MAX_IMPORT_ITEMS = 2000;
const BLOCK_EXPORT_FORMAT = 'chrome-lock-blocklist';
const BLOCK_EXPORT_VERSION = 1;
const TAB_GRANTS_KEY = 'tabGrants';
const DEFAULT_CONFIG = {
  autoLockMinutes: 5,
  lockOnStart: true,
  lockOnScreenLock: true,
};
const PBKDF2_ITERATIONS = { password: 600000, pin: 310000 };
const MAX_EVENTS = 30;
const MAX_FREE_FAILURES = 3;
const BACKOFF_BASE_MS = 30 * 1000;
const BACKOFF_MAX_MS = 60 * 60 * 1000;

const COMMON_PASSWORDS = new Set([
  '12345678', '123456789', '1234567890', 'password', 'password1', 'password123',
  'qwertyui', 'qwerty123', 'letmein1', 'iloveyou', 'admin123', 'welcome1',
  'abc12345', 'football', 'baseball', 'sunshine', 'princess', 'trustno1',
  'chrome123', 'chrome-lock', 'chromelock',
]);

/* -------------------------------------------------------------------------- */
/*  Small utilities                                                           */
/* -------------------------------------------------------------------------- */

function enqueueTask(task) {
  const run = mutationQueue.then(task, task);
  mutationQueue = run.then(() => undefined, () => undefined);
  return run;
}
let mutationQueue = Promise.resolve();

function runQueued(task) {
  enqueueTask(task).catch((error) => console.error('[Chrome Lock]', error));
}

function bytesToBase64(bytes) {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 1) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

function base64ToBytes(value) {
  const binary = atob(value);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function constantTimeEqual(a, b) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a[i] ^ b[i];
  return diff === 0;
}

function newEvent(type, detail = {}) {
  return {
    id: typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    type,
    ...detail,
    at: Date.now(),
  };
}

function newId() {
  return typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/* -------------------------------------------------------------------------- */
/*  Credential hashing                                                        */
/* -------------------------------------------------------------------------- */

async function deriveBytes(secret, salt, iterations) {
  const keyMaterial = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations, hash: 'SHA-256' },
    keyMaterial,
    256,
  );
  return new Uint8Array(bits);
}

async function makeCredential(secret, iterations) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await deriveBytes(secret, salt, iterations);
  return {
    algorithm: 'PBKDF2-SHA256',
    iterations,
    salt: bytesToBase64(salt),
    hash: bytesToBase64(hash),
    updatedAt: Date.now(),
  };
}

async function verifyCredential(credential, secret) {
  if (!credential || typeof secret !== 'string') return false;
  try {
    const salt = base64ToBytes(credential.salt);
    const expected = base64ToBytes(credential.hash);
    const actual = await deriveBytes(secret, salt, Number(credential.iterations) || PBKDF2_ITERATIONS.password);
    return constantTimeEqual(actual, expected);
  } catch (error) {
    console.warn('[Chrome Lock] Could not verify credential', error);
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/*  Validation                                                                */
/* -------------------------------------------------------------------------- */

function validatePassword(password) {
  if (typeof password !== 'string' || password.length === 0) return 'Enter a password.';
  if (password.length < 8) return 'Password must be at least 8 characters.';
  if (password.length > 128) return 'Password must be 128 characters or fewer.';
  if (!password.trim()) return 'Password cannot be only spaces.';
  if (COMMON_PASSWORDS.has(password.toLowerCase())) return 'That password is too common. Choose something less predictable.';
  return null;
}

function validatePin(pin) {
  if (typeof pin !== 'string' || pin.length === 0) return 'Enter a PIN.';
  if (!/^\d{4,8}$/.test(pin)) return 'PIN must be 4 to 8 digits (numbers only).';
  if (/^(\d)\1+$/.test(pin)) return 'PIN cannot use the same digit repeatedly.';
  const digits = pin.split('').map(Number);
  const ascending = digits.every((digit, index) => index === 0 || digit === digits[index - 1] + 1);
  const descending = digits.every((digit, index) => index === 0 || digit === digits[index - 1] - 1);
  if (ascending || descending) return 'PIN cannot be a simple sequence like 1234 or 4321.';
  return null;
}

function normalizeLastMethod(value) {
  return value === 'pin' ? 'pin' : 'password';
}

function normalizeConfig(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  const minutes = Number(source.autoLockMinutes);
  return {
    autoLockMinutes: AUTO_LOCK_OPTIONS.includes(minutes) ? minutes : DEFAULT_CONFIG.autoLockMinutes,
    lockOnStart: source.lockOnStart !== false,
    lockOnScreenLock: source.lockOnScreenLock !== false,
    createdAt: Number(source.createdAt) || Date.now(),
  };
}

function normalizeThrottle(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    failedAttempts: Math.max(0, Number(source.failedAttempts) || 0),
    lockedUntil: Math.max(0, Number(source.lockedUntil) || 0),
    lastFailureAt: Math.max(0, Number(source.lastFailureAt) || 0),
  };
}

/** Exponentially increasing cool-down after repeated wrong secrets. */
function waitForAttempt(failedAttempts) {
  if (failedAttempts <= MAX_FREE_FAILURES) return 0;
  const step = failedAttempts - MAX_FREE_FAILURES - 1;
  return Math.min(BACKOFF_BASE_MS * (2 ** step), BACKOFF_MAX_MS);
}

/* -------------------------------------------------------------------------- */
/*  URL block list                                                            */
/* -------------------------------------------------------------------------- */

function parseHttpUrl(value) {
  if (typeof value !== 'string' || !value) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url;
  } catch (error) {
    return null;
  }
}

function isIpLikeHost(host) {
  return /^\[[0-9a-f:.]+\]$/i.test(host) || /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host);
}

/**
 * Turn user input into a canonical rule.
 * - "example.com" (or "*.example.com", "https://www.example.com/") -> domain rule
 * - "https://example.com/feed" -> scheme + host + path prefix rule
 * - "https://example.com/shorts/*" -> wildcard URL rule
 */
function normalizeBlockRuleInput(input) {
  if (typeof input !== 'string') return { ok: false, message: 'Enter a website or URL to block.' };
  let raw = input.trim();
  if (!raw) return { ok: false, message: 'Enter a website or URL to block.' };
  if (raw.length > MAX_BLOCK_RULE_LENGTH) return { ok: false, message: 'That address is too long to block.' };
  if (/\s/.test(raw)) return { ok: false, message: 'Addresses can’t contain spaces.' };

  if ((/^[a-z][a-z0-9+.-]*:\/\//i.test(raw) && !/^https?:\/\//i.test(raw))
    || /^(javascript|data|about|blob|file|ftp|chrome|chrome-extension|edge|view-source|mailto|tel|ws|wss):/i.test(raw)) {
    return { ok: false, message: 'Only web addresses (http:// or https://) can be blocked.' };
  }

  if (raw.startsWith('*.')) {
    if (/[/?#]/.test(raw.slice(2))) {
      return {
        ok: false,
        message: 'Enter a domain like example.com to block it and all subdomains, or put wildcards in a path like https://example.com/shorts/*.',
      };
    }
    raw = raw.slice(2);
  }
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(raw)) raw = `https://${raw}`;

  // Chrome's URL parser rejects "*" in a host name (Node's encodes or keeps
  // it differently), so catch host wildcards before parsing.
  const rawAuthority = raw.replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split(/[/?#]/, 1)[0];
  if (rawAuthority.includes('*')) {
    return { ok: false, message: 'Wildcards belong in the path, like https://example.com/shorts/*.' };
  }

  let url;
  try {
    url = new URL(raw);
  } catch (error) {
    return { ok: false, message: 'That doesn’t look like a website or URL. Try example.com.' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, message: 'Only web addresses (http:// or https://) can be blocked.' };
  }
  if (url.username || url.password) {
    return { ok: false, message: 'Addresses with a username or password can’t be blocked.' };
  }

  let host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (host.startsWith('www.')) host = host.slice(4);
  if (!host || (!host.includes('.') && host !== 'localhost' && !isIpLikeHost(host))) {
    return { ok: false, message: 'Use a full website address like example.com.' };
  }

  const port = url.port || '';
  const authority = `${host}${port ? `:${port}` : ''}`;
  const path = url.pathname || '/';
  const search = url.search || '';
  const hash = url.hash || '';
  const hasWildcard = (path + search + hash).includes('*');

  if (!hasWildcard && path === '/' && !search && !hash) {
    return { ok: true, kind: 'domain', value: host };
  }

  if (hasWildcard) {
    return {
      ok: true,
      kind: 'pattern',
      value: `${url.protocol}//${authority}${path}${search}${hash}`,
    };
  }

  let cleanPath = path.length > 1 ? path.replace(/\/+$/, '') : path;
  if (!cleanPath) cleanPath = '/';
  if (cleanPath === '/' && !search && !hash) {
    return { ok: true, kind: 'domain', value: host };
  }
  return {
    ok: true,
    kind: 'url',
    value: `${url.protocol}//${authority}${cleanPath}${search}${hash}`,
  };
}

function normalizeStoredRules(raw) {
  if (!Array.isArray(raw)) return [];
  const seen = new Set();
  const rules = [];
  for (const item of raw) {
    let rule = null;
    if (typeof item === 'string') {
      const parsed = normalizeBlockRuleInput(item);
      if (parsed.ok) {
        rule = { id: newId(), value: parsed.value, kind: parsed.kind, createdAt: Date.now() };
      }
    } else if (item && typeof item === 'object' && typeof item.value === 'string') {
      const parsed = normalizeBlockRuleInput(item.value);
      if (parsed.ok) {
        rule = {
          id: typeof item.id === 'string' && item.id ? item.id : newId(),
          value: parsed.value,
          kind: parsed.kind,
          createdAt: Number(item.createdAt) || Date.now(),
        };
      }
    }
    if (rule && !seen.has(rule.value)) {
      seen.add(rule.value);
      rules.push(rule);
    }
    if (rules.length >= MAX_BLOCK_RULES) break;
  }
  return rules;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function globToRegexSource(value) {
  return value.split('*').map(escapeRegex).join('.*');
}

function compileBlockRule(rule) {
  if (rule.kind === 'domain') {
    return { kind: 'domain', rule, host: rule.value };
  }
  const url = parseHttpUrl(rule.value);
  if (!url) return null;
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const port = url.port || '';
  const hostWithPort = `${host}${port ? `:${port}` : ''}`;

  if (rule.kind === 'pattern' || rule.value.includes('*')) {
    const tail = `${url.pathname || '/'}${url.search || ''}${url.hash || ''}`;
    // The optional "www." mirrors prefix rules: blocking a path on a site
    // should not depend on whether the visitor typed the www host.
    const source = `^${escapeRegex(url.protocol)}//(?:www\\.)?${escapeRegex(hostWithPort)}${globToRegexSource(tail)}$`;
    try {
      return { kind: 'pattern', rule, regex: new RegExp(source) };
    } catch (error) {
      console.warn('[Chrome Lock] Could not compile block pattern', rule.value, error);
      return null;
    }
  }

  return {
    kind: 'url',
    rule,
    protocol: url.protocol,
    host,
    port,
    path: url.pathname || '/',
    search: url.search || '',
    hash: url.hash || '',
  };
}

function matchCompiledRule(matcher, url, host) {
  if (matcher.kind === 'domain') {
    return host === matcher.host || host.endsWith(`.${matcher.host}`);
  }
  if (matcher.kind === 'pattern') {
    return matcher.regex.test(url.href);
  }
  if (matcher.kind === 'url') {
    if (url.protocol !== matcher.protocol) return false;
    if (host !== matcher.host && host !== `www.${matcher.host}`) return false;
    if ((url.port || '') !== matcher.port) return false;
    const pathname = url.pathname || '/';
    if (matcher.path !== '/') {
      if (pathname !== matcher.path && !pathname.startsWith(`${matcher.path}/`)) return false;
    }
    if (matcher.search) {
      if (url.search !== matcher.search && !url.search.startsWith(`${matcher.search}&`)) return false;
    }
    if (matcher.hash && url.hash !== matcher.hash) return false;
    return true;
  }
  return false;
}

function matchBlockRules(blockData, rawUrl) {
  const url = parseHttpUrl(rawUrl);
  if (!url || !blockData) return [];
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  const matched = [];
  for (const matcher of blockData.matchers) {
    try {
      if (matchCompiledRule(matcher, url, host)) matched.push(matcher.rule);
    } catch (error) {
      // Ignore a malformed rule rather than breaking every page load.
    }
  }
  return matched;
}

let blockRulesCache = null;

async function getBlockRulesData() {
  if (blockRulesCache) return blockRulesCache;
  const { blockRules } = await chrome.storage.local.get('blockRules');
  const rules = normalizeStoredRules(blockRules);
  const matchers = rules.map(compileBlockRule).filter(Boolean);
  blockRulesCache = { rules, matchers };
  return blockRulesCache;
}

function invalidateBlockRulesCache() {
  blockRulesCache = null;
}

/* Per-tab grants live in storage.session: they survive service-worker restarts
   and disappear when the tab is closed or the browser exits. Shape:
   { [tabId]: { [ruleId]: grantedAt } } */
async function readTabGrants() {
  try {
    if (!chrome.storage.session) return {};
    const data = await chrome.storage.session.get(TAB_GRANTS_KEY);
    const value = data?.[TAB_GRANTS_KEY];
    return value && typeof value === 'object' && !Array.isArray(value) ? value : {};
  } catch (error) {
    console.warn('[Chrome Lock] Could not read tab grants', error);
    return {};
  }
}

async function writeTabGrants(grants) {
  try {
    if (!chrome.storage.session) return;
    await chrome.storage.session.set({ [TAB_GRANTS_KEY]: grants });
  } catch (error) {
    console.warn('[Chrome Lock] Could not save tab grants', error);
  }
}

async function clearTabGrants() {
  try {
    if (chrome.storage.session) await chrome.storage.session.remove(TAB_GRANTS_KEY);
  } catch (error) {
    console.warn('[Chrome Lock] Could not clear tab grants', error);
  }
}

async function pruneTabGrants(validRuleIds) {
  const grants = await readTabGrants();
  let changed = false;
  for (const [tabId, ruleMap] of Object.entries(grants)) {
    if (!ruleMap || typeof ruleMap !== 'object') {
      delete grants[tabId];
      changed = true;
      continue;
    }
    const next = {};
    for (const [ruleId, grantedAt] of Object.entries(ruleMap)) {
      if (validRuleIds.has(ruleId)) next[ruleId] = grantedAt;
      else changed = true;
    }
    if (Object.keys(next).length === 0) {
      if (Object.keys(ruleMap).length > 0) changed = true;
      delete grants[tabId];
    } else {
      grants[tabId] = next;
    }
  }
  if (changed) await writeTabGrants(grants);
}

/* -------------------------------------------------------------------------- */
/*  Storage helpers                                                           */
/* -------------------------------------------------------------------------- */

async function getCore() {
  const data = await chrome.storage.local.get(STORAGE_KEYS);
  if (data.auth && !data.state) {
    const config = normalizeConfig(data.config);
    const state = config.lockOnStart
      ? { locked: true, lockedAt: Date.now(), reason: 'startup', lastMethod: 'password' }
      : { ...SESSION_STATE_DEFAULT };
    data.config = config;
    data.state = state;
    await chrome.storage.local.set({ config, state });
  }
  return data;
}

async function appendEvent(type, detail = {}) {
  const { events = [] } = await chrome.storage.local.get('events');
  const next = [newEvent(type, detail), ...(Array.isArray(events) ? events : [])].slice(0, MAX_EVENTS);
  await chrome.storage.local.set({ events: next });
}

function sanitizeEvents(events) {
  if (!Array.isArray(events)) return [];
  return events.slice(0, 20).map((event) => ({
    type: typeof event.type === 'string' ? event.type : 'unknown',
    reason: typeof event.reason === 'string' ? event.reason : undefined,
    method: typeof event.method === 'string' ? event.method : undefined,
    target: typeof event.target === 'string' ? event.target : undefined,
    setting: typeof event.setting === 'string' ? event.setting : undefined,
    value: typeof event.value === 'number' || typeof event.value === 'boolean' ? event.value : undefined,
    scope: typeof event.scope === 'string' ? event.scope : undefined,
    host: typeof event.host === 'string' ? event.host.slice(0, 255) : undefined,
    action: typeof event.action === 'string' ? event.action : undefined,
    count: typeof event.count === 'number' ? event.count : undefined,
    at: Number(event.at) || 0,
  }));
}

async function buildPublicState() {
  const data = await getCore();
  const blockData = data.auth ? await getBlockRulesData() : { rules: [] };
  const now = Date.now();
  const throttle = normalizeThrottle(data.throttle);
  const config = data.auth ? normalizeConfig(data.config) : null;
  const state = data.state || SESSION_STATE_DEFAULT;
  return {
    initialized: Boolean(data.auth),
    locked: Boolean(data.auth && state.locked),
    lockedAt: data.auth && state.locked ? Number(state.lockedAt) || null : null,
    lockReason: data.auth && state.locked ? state.reason || 'manual' : null,
    retryAfterMs: data.auth && throttle.lockedUntil > now ? throttle.lockedUntil - now : 0,
    lastMethod: normalizeLastMethod(state.lastMethod),
    blockRules: data.auth
      ? blockData.rules.map((rule) => ({
          id: rule.id,
          value: rule.value,
          kind: rule.kind,
          createdAt: rule.createdAt,
        }))
      : [],
    config: config
      ? {
          autoLockMinutes: config.autoLockMinutes,
          lockOnStart: config.lockOnStart,
          lockOnScreenLock: config.lockOnScreenLock,
          createdAt: config.createdAt,
        }
      : null,
    credentials: data.auth
      ? {
          password: { updatedAt: Number(data.auth.password?.updatedAt) || null },
          pin: { updatedAt: Number(data.auth.pin?.updatedAt) || null },
        }
      : null,
    events: data.auth ? sanitizeEvents(data.events) : [],
    now,
  };
}

/* -------------------------------------------------------------------------- */
/*  Idle detection, badge, browser actions                                    */
/* -------------------------------------------------------------------------- */

async function configureIdle() {
  const { auth, config } = await chrome.storage.local.get(['auth', 'config']);
  const normalized = normalizeConfig(config);
  const seconds = auth && normalized.autoLockMinutes > 0
    ? Math.max(15, Math.round(normalized.autoLockMinutes * 60))
    : 15;
  try {
    await chrome.idle.setDetectionInterval(seconds);
  } catch (error) {
    console.warn('[Chrome Lock] Could not set idle interval', error);
  }
}

async function syncActionUi() {
  const { auth, state } = await chrome.storage.local.get(['auth', 'state']);
  const locked = Boolean(auth && state?.locked);
  let title = 'Chrome Lock — set up';
  if (auth) title = locked ? 'Chrome Lock — profile sealed' : 'Chrome Lock — profile open';
  try {
    await chrome.action.setBadgeText({ text: locked ? '●' : '' });
    await chrome.action.setBadgeBackgroundColor({ color: '#EE6A3C' });
    await chrome.action.setTitle({ title });
  } catch (error) {
    console.warn('[Chrome Lock] Could not update action UI', error);
  }
}

function setupContextMenu() {
  chrome.contextMenus.removeAll(() => {
    // Reading lastError prevents an unchecked runtime error if the menu was
    // already removed by a concurrent startup/install event.
    void chrome.runtime.lastError;
    chrome.contextMenus.create(
      { id: 'lock-profile', title: 'Lock Chrome profile', contexts: ['action'] },
      () => { void chrome.runtime.lastError; },
    );
  });
}

async function openSetupTab() {
  const setupUrl = chrome.runtime.getURL('setup.html');
  try {
    const tabs = await chrome.tabs.query({});
    const existing = tabs.find((tab) => typeof tab.url === 'string' && tab.url.startsWith(setupUrl));
    if (existing && typeof existing.id === 'number') {
      await chrome.tabs.update(existing.id, { active: true });
      if (typeof existing.windowId === 'number') {
        await chrome.windows.update(existing.windowId, { focused: true }).catch(() => {});
      }
      return;
    }
    await chrome.tabs.create({ url: setupUrl });
  } catch (error) {
    console.warn('[Chrome Lock] Could not open setup tab', error);
  }
}

/* -------------------------------------------------------------------------- */
/*  Tab enforcement                                                           */
/* -------------------------------------------------------------------------- */

function isOwnExtensionPage(url) {
  return typeof url === 'string' && url.startsWith(chrome.runtime.getURL(''));
}

function isReturnableUrl(url) {
  return typeof url === 'string'
    && /^(https?|file|chrome):\/\//i.test(url)
    && !isOwnExtensionPage(url);
}

function buildLockUrl(target) {
  const base = chrome.runtime.getURL('lock.html');
  return target ? `${base}?target=${encodeURIComponent(target)}` : base;
}

async function broadcastState(locked) {
  const tabs = await chrome.tabs.query({});
  await Promise.allSettled(
    tabs
      .filter((tab) => typeof tab.id === 'number')
      .map((tab) => chrome.tabs.sendMessage(tab.id, { type: 'STATE_CHANGED', locked })),
  );
}

function isWebPageUrl(url) {
  return typeof url === 'string'
    && /^https?:\/\//i.test(url)
    && !isOwnExtensionPage(url)
    && !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/i.test(url);
}

function resolveGuardUrl(rawUrl, tabUrl) {
  const first = parseHttpUrl(rawUrl);
  if (first) return first.href;
  const second = parseHttpUrl(tabUrl);
  return second ? second.href : '';
}

/** Ask a tab's content script to re-check whether it should be gated. */
async function syncTabGuard(tab, { inject = false } = {}) {
  if (!tab || typeof tab.id !== 'number' || tab.discarded) return;
  const url = tab.pendingUrl || tab.url || '';
  if (!isWebPageUrl(url)) return;
  try {
    await chrome.tabs.sendMessage(tab.id, { type: 'GUARD_CHANGED' });
    return;
  } catch (error) {
    // The tab was opened before the extension loaded, or is mid-navigation.
  }
  if (!inject) return;
  try {
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['scripts/lock-markup.js', 'content.js'],
    });
    await chrome.tabs.sendMessage(tab.id, { type: 'GUARD_CHANGED' }).catch(() => {});
  } catch (error) {
    // Protected pages, PDFs, and closing tabs simply keep their current state.
  }
}

async function syncAllTabsGuard({ inject = true } = {}) {
  try {
    const tabs = await chrome.tabs.query({});
    await Promise.allSettled(tabs.map((tab) => syncTabGuard(tab, { inject })));
  } catch (error) {
    console.warn('[Chrome Lock] Could not refresh blocked pages', error);
  }
}

/**
 * Minimal state for the content script: profile lock first, then whether the
 * current tab's URL is on the block list without a tab-scoped grant.
 */
async function getPageGuardCore(rawUrl, sender) {
  const data = await getCore();
  const now = Date.now();
  const throttle = normalizeThrottle(data.throttle);
  const state = data.state || SESSION_STATE_DEFAULT;
  const base = {
    initialized: Boolean(data.auth),
    locked: Boolean(data.auth && state.locked),
    lockReason: data.auth && state.locked ? state.reason || 'manual' : null,
    lockedAt: data.auth && state.locked ? Number(state.lockedAt) || null : null,
    lastMethod: normalizeLastMethod(state.lastMethod),
    retryAfterMs: data.auth && throttle.lockedUntil > now ? throttle.lockedUntil - now : 0,
    blocked: false,
    blockHost: null,
    blockRules: [],
  };
  if (!base.initialized || base.locked) return base;

  const raw = resolveGuardUrl(rawUrl, sender?.tab?.url);
  const parsed = parseHttpUrl(raw);
  if (!parsed) return base;

  const blockData = await getBlockRulesData();
  const matches = matchBlockRules(blockData, parsed.href);
  if (matches.length === 0) return base;

  const tabId = sender?.tab?.id;
  let ungranted = matches;
  if (typeof tabId === 'number') {
    const grants = await readTabGrants();
    const tabGrants = grants[String(tabId)] || {};
    ungranted = matches.filter((rule) => !tabGrants[rule.id]);
  }
  if (ungranted.length === 0) return base;

  return {
    ...base,
    blocked: true,
    blockHost: parsed.hostname.toLowerCase().replace(/\.$/, ''),
    blockRules: ungranted.map((rule) => rule.value),
  };
}

async function notifyOpenTabsOfRules() {
  await syncAllTabsGuard({ inject: true });
}

async function enforceTab(tab) {
  if (!tab || typeof tab.id !== 'number') return;
  const { auth, state } = await chrome.storage.local.get(['auth', 'state']);
  if (!auth || !state?.locked) return;

  const url = tab.pendingUrl || tab.url || '';
  if (isOwnExtensionPage(url) || tab.discarded || !url) return;

  // Regular web pages keep their state and receive an in-page lock overlay.
  const injectable = /^(https?|file):\/\//i.test(url)
    && !/^https:\/\/(chromewebstore\.google\.com|chrome\.google\.com\/webstore)/i.test(url);

  if (injectable) {
    try {
      await chrome.tabs.sendMessage(tab.id, { type: 'STATE_CHANGED', locked: true });
      return;
    } catch (error) {
      // No content script yet (page was open before install/reload, or the
      // document is still starting). Inject it, then try once more.
    }
    try {
      await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        files: ['scripts/lock-markup.js', 'content.js'],
      });
      await chrome.tabs.sendMessage(tab.id, { type: 'STATE_CHANGED', locked: true }).catch(() => {});
      return;
    } catch (error) {
      // Protected browser pages, the Web Store, and PDFs reject injection.
      // Those tabs are moved to the full-page lock screen instead.
    }
  }

  // Re-check before navigating: the user may have unlocked in the meantime.
  const fresh = await chrome.storage.local.get(['auth', 'state']);
  if (!fresh.auth || !fresh.state?.locked) return;

  const target = isReturnableUrl(url) ? url : '';
  try {
    await chrome.tabs.update(tab.id, { url: buildLockUrl(target) });
  } catch (error) {
    console.warn('[Chrome Lock] Could not secure tab', error);
  }
}

async function enforceAllTabs() {
  try {
    const tabs = await chrome.tabs.query({});
    await Promise.allSettled(tabs.map((tab) => enforceTab(tab)));
  } catch (error) {
    console.warn('[Chrome Lock] Could not secure tabs', error);
  }
}

async function afterStateChange(locked) {
  await syncActionUi();
  await broadcastState(locked);
  if (locked) await enforceAllTabs();
}

/* -------------------------------------------------------------------------- */
/*  Core lock / unlock / lifecycle                                            */
/* -------------------------------------------------------------------------- */

async function lockProfileCore(reason = 'manual') {
  const data = await getCore();
  if (!data.auth) return { ok: false, error: 'not_initialized' };
  if (data.state?.locked) {
    await syncActionUi();
    return { ok: true, alreadyLocked: true };
  }

  const state = {
    locked: true,
    lockedAt: Date.now(),
    reason,
    lastMethod: normalizeLastMethod(data.state?.lastMethod),
  };
  await chrome.storage.local.set({ state });
  await appendEvent('locked', { reason });
  await afterStateChange(true);
  return { ok: true };
}

async function registerFailedAttempt(throttle, method, extra = {}) {
  const failedAttempts = throttle.failedAttempts + 1;
  const waitMs = waitForAttempt(failedAttempts);
  const now = Date.now();
  await chrome.storage.local.set({
    throttle: {
      failedAttempts,
      lockedUntil: waitMs > 0 ? now + waitMs : 0,
      lastFailureAt: now,
    },
  });
  await appendEvent('failed', { method, ...extra });
  return waitMs > 0
    ? { ok: false, error: 'rate_limited', retryAfterMs: waitMs }
    : { ok: false, error: 'invalid' };
}

async function unlockProfileCore(payload) {
  const method = payload?.method;
  const secret = payload?.secret;
  if (!['password', 'pin'].includes(method) || typeof secret !== 'string' || secret.length === 0) {
    return { ok: false, error: 'invalid_request' };
  }
  if (secret.length > 256) return { ok: false, error: 'invalid' };

  const data = await getCore();
  if (!data.auth) return { ok: false, error: 'not_initialized' };
  if (!data.state?.locked) return { ok: true, alreadyUnlocked: true };

  const now = Date.now();
  const throttle = normalizeThrottle(data.throttle);
  if (throttle.lockedUntil > now) {
    return { ok: false, error: 'rate_limited', retryAfterMs: throttle.lockedUntil - now };
  }

  const matched = await verifyCredential(data.auth[method], secret);
  if (!matched) return registerFailedAttempt(throttle, method);

  await chrome.storage.local.set({
    state: {
      locked: false,
      lockedAt: null,
      reason: null,
      unlockedAt: Date.now(),
      lastMethod: normalizeLastMethod(method),
    },
    throttle: { failedAttempts: 0, lockedUntil: 0, lastFailureAt: 0 },
  });
  await appendEvent('unlocked', { method });
  await afterStateChange(false);
  return { ok: true };
}

/**
 * Unlock one blocked URL for the tab that asked. Uses the same credentials and
 * failed-attempt throttle as the profile lock, but grants access only to the
 * sender tab (stored in storage.session until the tab closes).
 */
async function unlockSiteCore(payload, sender) {
  const method = payload?.method;
  const secret = payload?.secret;
  if (!['password', 'pin'].includes(method) || typeof secret !== 'string' || secret.length === 0) {
    return { ok: false, error: 'invalid_request' };
  }
  if (secret.length > 256) return { ok: false, error: 'invalid' };

  const data = await getCore();
  if (!data.auth) return { ok: false, error: 'not_initialized' };
  if (data.state?.locked) return { ok: false, error: 'locked' };

  const now = Date.now();
  const throttle = normalizeThrottle(data.throttle);
  if (throttle.lockedUntil > now) {
    return { ok: false, error: 'rate_limited', retryAfterMs: throttle.lockedUntil - now };
  }

  const targetUrl = resolveGuardUrl(payload?.url, sender?.tab?.url);
  const parsedTarget = parseHttpUrl(targetUrl);
  const host = parsedTarget ? parsedTarget.hostname.toLowerCase().replace(/\.$/, '') : '';

  const matched = await verifyCredential(data.auth[method], secret);
  if (!matched) {
    return registerFailedAttempt(throttle, method, { scope: 'site', host });
  }

  let granted = false;
  const tabId = sender?.tab?.id;
  if (typeof tabId === 'number' && parsedTarget) {
    const blockData = await getBlockRulesData();
    const matchingRules = matchBlockRules(blockData, parsedTarget.href);
    if (matchingRules.length > 0) {
      const grants = await readTabGrants();
      const key = String(tabId);
      const tabGrants = { ...(grants[key] || {}) };
      const at = Date.now();
      for (const rule of matchingRules) tabGrants[rule.id] = at;
      grants[key] = tabGrants;
      await writeTabGrants(grants);
      granted = true;
    }
  }

  const baseState = data.state || SESSION_STATE_DEFAULT;
  await chrome.storage.local.set({
    state: {
      ...baseState,
      locked: false,
      lockedAt: null,
      reason: null,
      lastMethod: normalizeLastMethod(method),
    },
    throttle: { failedAttempts: 0, lockedUntil: 0, lastFailureAt: 0 },
  });
  await appendEvent('site_unlocked', { method, host: host || 'blocked address' });
  return { ok: true, granted };
}

async function setupCore(payload) {
  const existing = await chrome.storage.local.get(STORAGE_KEYS);
  if (existing.auth) return { ok: false, error: 'already_initialized' };

  const password = payload?.password;
  const pin = payload?.pin;
  const passwordError = validatePassword(password);
  if (passwordError) return { ok: false, error: 'invalid_password', message: passwordError };
  const pinError = validatePin(pin);
  if (pinError) return { ok: false, error: 'invalid_pin', message: pinError };
  if (password === pin) {
    return { ok: false, error: 'invalid_password', message: 'Password and PIN must be different.' };
  }

  const [passwordCredential, pinCredential] = await Promise.all([
    makeCredential(password, PBKDF2_ITERATIONS.password),
    makeCredential(pin, PBKDF2_ITERATIONS.pin),
  ]);
  const now = Date.now();
  const config = normalizeConfig({ ...DEFAULT_CONFIG, createdAt: now });
  const auth = {
    password: passwordCredential,
    pin: pinCredential,
    createdAt: now,
  };

  await chrome.storage.local.set({
    auth,
    config,
    state: { ...SESSION_STATE_DEFAULT },
    throttle: { failedAttempts: 0, lockedUntil: 0, lastFailureAt: 0 },
    events: [newEvent('enabled')],
    blockRules: [],
  });
  invalidateBlockRulesCache();
  await clearTabGrants();
  await configureIdle();
  await syncActionUi();
  await broadcastState(false);
  return { ok: true };
}

/* ------------------------------------------------------------------ block list */

async function addBlockRuleCore(rawValue) {
  const data = await getCore();
  if (!data.auth) return { ok: false, error: 'not_initialized' };
  if (data.state?.locked) return { ok: false, error: 'locked' };

  const parsed = normalizeBlockRuleInput(rawValue);
  if (!parsed.ok) return { ok: false, error: 'invalid_block', message: parsed.message };

  const blockData = await getBlockRulesData();
  if (blockData.rules.some((rule) => rule.value === parsed.value)) {
    return { ok: false, error: 'already_blocked', message: 'That address is already on your block list.' };
  }
  if (blockData.rules.length >= MAX_BLOCK_RULES) {
    return { ok: false, error: 'too_many_rules', message: `You can block up to ${MAX_BLOCK_RULES} addresses.` };
  }

  const rule = { id: newId(), value: parsed.value, kind: parsed.kind, createdAt: Date.now() };
  const rules = [rule, ...blockData.rules];
  await chrome.storage.local.set({ blockRules: rules });
  invalidateBlockRulesCache();
  await appendEvent('block_list_changed', { action: 'added', target: rule.value });
  await notifyOpenTabsOfRules();
  return { ok: true, rule, rules };
}

async function removeBlockRuleCore(payload) {
  const id = payload?.id;
  if (typeof id !== 'string' || !id) return { ok: false, error: 'invalid_request' };
  const data = await getCore();
  if (!data.auth) return { ok: false, error: 'not_initialized' };
  if (data.state?.locked) return { ok: false, error: 'locked' };

  const blockData = await getBlockRulesData();
  const removed = blockData.rules.find((rule) => rule.id === id);
  if (!removed) return { ok: true, removed: false, rules: blockData.rules };

  const rules = blockData.rules.filter((rule) => rule.id !== id);
  await chrome.storage.local.set({ blockRules: rules });
  invalidateBlockRulesCache();
  await pruneTabGrants(new Set(rules.map((rule) => rule.id)));
  await appendEvent('block_list_changed', { action: 'removed', target: removed.value });
  await notifyOpenTabsOfRules();
  return { ok: true, removed: true, rule: removed, rules };
}

async function clearBlockRulesCore() {
  const data = await getCore();
  if (!data.auth) return { ok: false, error: 'not_initialized' };
  if (data.state?.locked) return { ok: false, error: 'locked' };

  const blockData = await getBlockRulesData();
  const count = blockData.rules.length;
  if (count === 0) return { ok: true, removed: 0, rules: [] };

  await chrome.storage.local.set({ blockRules: [] });
  invalidateBlockRulesCache();
  await clearTabGrants();
  await appendEvent('block_list_changed', { action: 'cleared', count });
  await notifyOpenTabsOfRules();
  return { ok: true, removed: count, rules: [] };
}

async function importBlockRulesCore(payload) {
  const data = await getCore();
  if (!data.auth) return { ok: false, error: 'not_initialized' };
  if (data.state?.locked) return { ok: false, error: 'locked' };

  const incoming = payload?.rules;
  if (!Array.isArray(incoming)) return { ok: false, error: 'invalid_request' };
  if (incoming.length > MAX_IMPORT_ITEMS) {
    return {
      ok: false,
      error: 'too_many_items',
      message: `That file has too many entries. The limit is ${MAX_IMPORT_ITEMS} per import.`,
    };
  }

  const blockData = await getBlockRulesData();
  const existingValues = new Set(blockData.rules.map((rule) => rule.value));
  const added = [];
  const invalid = [];
  let duplicates = 0;
  let limitSkipped = 0;
  const now = Date.now();

  for (const item of incoming) {
    if (typeof item !== 'string') {
      invalid.push({ value: '', message: 'Entry is not a text address.' });
      continue;
    }
    const raw = item.trim();
    if (!raw) continue;
    const parsed = normalizeBlockRuleInput(raw);
    if (!parsed.ok) {
      invalid.push({ value: raw.slice(0, 140), message: parsed.message });
      continue;
    }
    if (existingValues.has(parsed.value)) {
      duplicates += 1;
      continue;
    }
    if (blockData.rules.length + added.length >= MAX_BLOCK_RULES) {
      limitSkipped += 1;
      continue;
    }
    existingValues.add(parsed.value);
    added.push({ id: newId(), value: parsed.value, kind: parsed.kind, createdAt: now });
  }

  if (added.length === 0) {
    return {
      ok: true,
      added: 0,
      duplicates,
      invalid: invalid.slice(0, 20),
      invalidCount: invalid.length,
      limitSkipped,
      total: blockData.rules.length,
      rules: blockData.rules,
    };
  }

  const rules = [...added, ...blockData.rules];
  await chrome.storage.local.set({ blockRules: rules });
  invalidateBlockRulesCache();
  await appendEvent('block_list_changed', { action: 'imported', count: added.length });
  await notifyOpenTabsOfRules();
  return {
    ok: true,
    added: added.length,
    duplicates,
    invalid: invalid.slice(0, 20),
    invalidCount: invalid.length,
    limitSkipped,
    total: rules.length,
    rules,
  };
}

async function exportBlockRulesCore() {
  const data = await getCore();
  if (!data.auth) return { ok: false, error: 'not_initialized' };
  const blockData = await getBlockRulesData();
  return {
    ok: true,
    data: {
      format: BLOCK_EXPORT_FORMAT,
      version: BLOCK_EXPORT_VERSION,
      exportedAt: new Date().toISOString(),
      rules: blockData.rules.map((rule) => rule.value),
    },
  };
}

async function updateSettingsCore(payload) {
  const data = await getCore();
  if (!data.auth) return { ok: false, error: 'not_initialized' };
  if (data.state?.locked) return { ok: false, error: 'locked' };

  const current = normalizeConfig(data.config);
  const next = { ...current };
  let changedSetting = '';
  let changedValue;

  if (Object.prototype.hasOwnProperty.call(payload || {}, 'autoLockMinutes')) {
    const minutes = Number(payload.autoLockMinutes);
    if (!AUTO_LOCK_OPTIONS.includes(minutes)) return { ok: false, error: 'invalid_auto_lock' };
    if (minutes !== current.autoLockMinutes) {
      next.autoLockMinutes = minutes;
      changedSetting = 'autoLockMinutes';
      changedValue = minutes;
    }
  }
  if (Object.prototype.hasOwnProperty.call(payload || {}, 'lockOnStart')) {
    if (typeof payload.lockOnStart !== 'boolean') return { ok: false, error: 'invalid_request' };
    if (payload.lockOnStart !== current.lockOnStart) {
      next.lockOnStart = payload.lockOnStart;
      changedSetting = changedSetting || 'lockOnStart';
      changedValue = payload.lockOnStart;
    }
  }
  if (Object.prototype.hasOwnProperty.call(payload || {}, 'lockOnScreenLock')) {
    if (typeof payload.lockOnScreenLock !== 'boolean') return { ok: false, error: 'invalid_request' };
    if (payload.lockOnScreenLock !== current.lockOnScreenLock) {
      next.lockOnScreenLock = payload.lockOnScreenLock;
      changedSetting = changedSetting || 'lockOnScreenLock';
      changedValue = payload.lockOnScreenLock;
    }
  }

  if (!changedSetting) return { ok: true, config: current };

  await chrome.storage.local.set({ config: next });
  await configureIdle();
  await appendEvent('settings_changed', { setting: changedSetting, value: changedValue });
  await syncActionUi();
  return { ok: true, config: next };
}

async function changeCredentialCore(payload) {
  const target = payload?.target;
  const verifyMethod = payload?.verifyMethod;
  const verifySecret = payload?.verifySecret;
  const newSecret = payload?.newSecret;
  if (!['password', 'pin'].includes(target)
    || !['password', 'pin'].includes(verifyMethod)
    || typeof verifySecret !== 'string'
    || typeof newSecret !== 'string') {
    return { ok: false, error: 'invalid_request' };
  }

  const data = await getCore();
  if (!data.auth) return { ok: false, error: 'not_initialized' };
  if (data.state?.locked) return { ok: false, error: 'locked' };

  const validationError = target === 'password' ? validatePassword(newSecret) : validatePin(newSecret);
  if (validationError) {
    return {
      ok: false,
      error: target === 'password' ? 'invalid_password' : 'invalid_pin',
      message: validationError,
    };
  }

  const matched = await verifyCredential(data.auth[verifyMethod], verifySecret);
  if (!matched) return { ok: false, error: 'invalid_current', method: verifyMethod };

  // Keep the two ways in distinct even after a rotation (for example, a new
  // PIN must not become identical to the existing password).
  const otherMethod = target === 'password' ? 'pin' : 'password';
  if (await verifyCredential(data.auth[otherMethod], newSecret)) {
    return {
      ok: false,
      error: target === 'password' ? 'invalid_password' : 'invalid_pin',
      message: 'Password and PIN must be different.',
    };
  }

  const credential = await makeCredential(newSecret, PBKDF2_ITERATIONS[target]);
  await chrome.storage.local.set({ auth: { ...data.auth, [target]: credential } });
  await appendEvent('credential_changed', { target });
  await syncActionUi();
  return { ok: true };
}

async function disableLockCore(payload) {
  const verifyMethod = payload?.verifyMethod;
  const verifySecret = payload?.verifySecret;
  if (!['password', 'pin'].includes(verifyMethod) || typeof verifySecret !== 'string') {
    return { ok: false, error: 'invalid_request' };
  }

  const data = await getCore();
  if (!data.auth) return { ok: true };
  if (data.state?.locked) return { ok: false, error: 'locked' };

  const matched = await verifyCredential(data.auth[verifyMethod], verifySecret);
  if (!matched) return { ok: false, error: 'invalid_current', method: verifyMethod };

  await chrome.storage.local.remove(STORAGE_KEYS);
  invalidateBlockRulesCache();
  await clearTabGrants();
  await configureIdle();
  await syncActionUi();
  await broadcastState(false);
  return { ok: true };
}

/** Reconcile lock state when the browser or the extension starts. */
async function handleSessionStart() {
  const data = await chrome.storage.local.get(STORAGE_KEYS);
  if (!data.auth) {
    if (!data.state) await chrome.storage.local.set({ state: { ...SESSION_STATE_DEFAULT } });
    await configureIdle();
    await syncActionUi();
    return;
  }

  const config = normalizeConfig(data.config);
  let state = data.state;
  let newlyLocked = false;

  if (!state) {
    state = config.lockOnStart
      ? { locked: true, lockedAt: Date.now(), reason: 'startup', lastMethod: 'password' }
      : { ...SESSION_STATE_DEFAULT };
    newlyLocked = Boolean(state.locked);
    await chrome.storage.local.set({ state });
  } else if (!state.locked && config.lockOnStart) {
    state = {
      locked: true,
      lockedAt: Date.now(),
      reason: 'startup',
      lastMethod: normalizeLastMethod(state.lastMethod),
    };
    newlyLocked = true;
    await chrome.storage.local.set({ state });
  }

  if (newlyLocked) await appendEvent('locked', { reason: 'startup' });
  await configureIdle();
  await syncActionUi();
  if (state.locked) {
    await broadcastState(true);
    await enforceAllTabs();
  } else {
    await broadcastState(false);
    await syncAllTabsGuard({ inject: true });
  }
}

/* -------------------------------------------------------------------------- */
/*  Runtime message API                                                       */
/* -------------------------------------------------------------------------- */

const MESSAGE_HANDLERS = {
  async GET_STATE() {
    return { ok: true, state: await buildPublicState() };
  },
  async SETUP(payload) {
    return setupCore(payload);
  },
  async LOCK() {
    return lockProfileCore('manual');
  },
  async UNLOCK(payload) {
    return unlockProfileCore(payload);
  },
  async UPDATE_SETTINGS(payload) {
    return updateSettingsCore(payload);
  },
  async CHANGE_CREDENTIAL(payload) {
    return changeCredentialCore(payload);
  },
  async DISABLE(payload) {
    return disableLockCore(payload);
  },
  async ADD_BLOCK_RULE(payload) {
    return addBlockRuleCore(payload?.value);
  },
  async REMOVE_BLOCK_RULE(payload) {
    return removeBlockRuleCore(payload);
  },
  async CLEAR_BLOCK_RULES() {
    return clearBlockRulesCore();
  },
  async IMPORT_BLOCK_RULES(payload) {
    return importBlockRulesCore(payload);
  },
  async EXPORT_BLOCK_RULES() {
    return exportBlockRulesCore();
  },
  async GET_PAGE_GUARD(payload, sender) {
    return { ok: true, state: await getPageGuardCore(payload?.url, sender) };
  },
  async UNLOCK_SITE(payload, sender) {
    return unlockSiteCore(payload, sender);
  },
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message !== 'object' || typeof message.type !== 'string') return undefined;
  const handler = MESSAGE_HANDLERS[message.type];
  if (!handler) return undefined;

  enqueueTask(async () => {
    try {
      return await handler(message.payload || {}, sender);
    } catch (error) {
      console.error(`[Chrome Lock] ${message.type} failed`, error);
      return { ok: false, error: 'internal' };
    }
  }).then((response) => sendResponse(response));
  return true;
});

/* -------------------------------------------------------------------------- */
/*  Event wiring (all registered synchronously at top level)                  */
/* -------------------------------------------------------------------------- */

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'local' && changes.blockRules) invalidateBlockRulesCache();
});

chrome.runtime.onInstalled.addListener((details) => {
  runQueued(async () => {
    setupContextMenu();
    if (details.reason === 'install') {
      const existing = await chrome.storage.local.get('auth');
      if (!existing.auth) {
        await chrome.storage.local.set({ state: { ...SESSION_STATE_DEFAULT } });
        await configureIdle();
        await syncActionUi();
        await openSetupTab();
        return;
      }
    }
    await handleSessionStart();
  });
});

chrome.runtime.onStartup.addListener(() => {
  runQueued(async () => {
    setupContextMenu();
    await handleSessionStart();
  });
});

chrome.idle.onStateChanged.addListener((newState) => {
  if (newState !== 'idle' && newState !== 'locked') return;
  runQueued(async () => {
    const data = await getCore();
    if (!data.auth || data.state?.locked) return;
    const config = normalizeConfig(data.config);
    if (newState === 'idle' && config.autoLockMinutes > 0) {
      await lockProfileCore('idle');
    } else if (newState === 'locked' && config.lockOnScreenLock) {
      await lockProfileCore('screen-lock');
    }
  });
});

chrome.commands.onCommand.addListener((command) => {
  if (command !== 'lock-profile') return;
  runQueued(async () => {
    const data = await getCore();
    if (!data.auth) {
      await openSetupTab();
      return;
    }
    if (!data.state?.locked) await lockProfileCore('shortcut');
  });
});

chrome.contextMenus.onClicked.addListener((info) => {
  if (info.menuItemId !== 'lock-profile') return;
  runQueued(async () => {
    const data = await getCore();
    if (!data.auth) {
      await openSetupTab();
      return;
    }
    if (!data.state?.locked) await lockProfileCore('menu');
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo) => {
  if (!changeInfo.url && changeInfo.status !== 'loading' && changeInfo.status !== 'complete') return;
  runQueued(async () => {
    const { auth, state } = await chrome.storage.local.get(['auth', 'state']);
    if (!auth) return;
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return;
    if (state?.locked) {
      await enforceTab(tab);
      return;
    }
    await syncTabGuard(tab, { inject: changeInfo.status === 'complete' });
  });
});

chrome.tabs.onCreated.addListener((tab) => {
  if (typeof tab.id !== 'number') return;
  runQueued(async () => {
    const { auth, state } = await chrome.storage.local.get(['auth', 'state']);
    if (!auth || !state?.locked) return;
    const fresh = await chrome.tabs.get(tab.id).catch(() => tab);
    if (fresh) await enforceTab(fresh);
  });
});

chrome.tabs.onActivated.addListener(({ tabId }) => {
  runQueued(async () => {
    const { auth, state } = await chrome.storage.local.get(['auth', 'state']);
    if (!auth) return;
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab) return;
    if (state?.locked) await enforceTab(tab);
    else await syncTabGuard(tab);
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  runQueued(async () => {
    const grants = await readTabGrants();
    const key = String(tabId);
    if (Object.prototype.hasOwnProperty.call(grants, key)) {
      delete grants[key];
      await writeTabGrants(grants);
    }
  });
});

chrome.tabs.onReplaced.addListener((addedTabId, removedTabId) => {
  runQueued(async () => {
    const grants = await readTabGrants();
    const from = String(removedTabId);
    if (!Object.prototype.hasOwnProperty.call(grants, from)) return;
    const to = String(addedTabId);
    grants[to] = { ...(grants[to] || {}), ...grants[from] };
    delete grants[from];
    await writeTabGrants(grants);
  });
});
