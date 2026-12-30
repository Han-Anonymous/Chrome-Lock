# Chrome Lock

A Manifest V3 Chrome extension that seals your Chrome profile behind a **password** and a **PIN**. Lock it manually before you step away, or let it lock itself after a period of inactivity, when Chrome starts, or when your computer's screen locks. Unlock with either the password or the PIN.

It also keeps a **list of blocked websites and URLs**. Opening a blocked address asks for your password or PIN first; once unlocked, that address stays open in the tab until the tab is closed. The block list can be exported to a JSON file and imported on another browser.

Everything is verified and stored on your own device. There are no accounts, no servers, no analytics, and no network requests.

---

## Highlights

- **Two ways in** — one password and one PIN; either unlocks the profile.
- **Remembers your last method** — unlock with your PIN and the next lock screen opens straight on the PIN tab (and likewise for the password), on every surface and across browser restarts.
- **Manual lock** — popup button, keyboard shortcut (`Ctrl+Shift+L` / `⌘⇧L`), right-click menu on the toolbar icon, or the lock button in the control room.
- **Auto-lock on idle** — 1 minute, 5 minutes, 15 minutes, 30 minutes, 1 hour, or Never.
- **Lock on Chrome startup** and **lock when the screen locks** (both can be toggled independently).
- **Blocked URLs and sites** — list whole domains, path prefixes like `https://example.com/feed`, or wildcard patterns like `https://example.com/shorts/*`. Opening one asks for your password or PIN.
- **Tab-only passes** — unlocking a blocked address opens it in that tab only, including reloads and navigation within the same rule, until the tab is closed. New tabs, and any other blocked rule, ask again.
- **Export / import the block list** — download a portable JSON file and import it on another browser; imports merge and report duplicates or unreadable entries.
- **Web pages are sealed in place** — an ink-dark overlay covers the page while it stays loaded, scroll position and form values intact, and interactive again the instant you unlock.
- **Restricted pages still get caught** — `chrome://` pages, the Web Store, PDFs and other tabs that cannot be overlaid are moved to a full-page lock screen and returned to their original URL after unlock.
- **Change credentials or turn the lock off** from the control room, always re-verifying your identity first.
- **Brute-force throttling** — after three wrong secrets, each further failure triggers a cooldown that doubles from 30 seconds up to one hour. Failed site unlocks share the same counter.
- **Local-only cryptography** — PBKDF2-SHA-256 via WebCrypto with a unique 16-byte salt per credential. Only the salted hash is stored, never the secret.
- **All assets bundled** — Fraunces, Instrument Sans and DM Mono ship with the extension (SIL Open Font License); nothing is fetched from a CDN.

---

## Install (unpacked)

1. Open Chrome (version 102 or newer) and go to `chrome://extensions`.
2. Turn on **Developer mode** (top right).
3. Click **Load unpacked** and select this folder (the one containing `manifest.json`).
4. Chrome Lock opens its setup page automatically. If it does not, click the Chrome Lock icon and then **Set up Chrome Lock**.

> **Heads-up about permissions:** on install Chrome will ask to *"Read and change all your data on all websites."* This is what lets Chrome Lock paint the lock overlay on any tab you already have open. The extension never reads, collects or transmits page content. See [Permissions](#permissions) below.

### First-run setup

1. Choose a **password** (8–128 characters).
2. Choose a **PIN** (4–8 digits).
3. Done — the profile is immediately active and unlocked.

The password and PIN cannot be identical. The strength meter and rule hints update as you type.

---

## Using Chrome Lock

### Locking

| Trigger | Where |
| --- | --- |
| Seal button | Toolbar popup → **Seal profile now** |
| Keyboard shortcut | `Ctrl+Shift+L` on Windows/Linux, `⌘⇧L` on macOS (rebind at `chrome://extensions/shortcuts`) |
| Toolbar context menu | Right-click the Chrome Lock icon → **Lock Chrome profile** |
| Control room | Options page → **Seal profile** in the sidebar |
| Idle timeout | Automatic, after the selected period without input |
| Chrome startup | Automatic, when Chrome launches (optional) |
| Screen lock | Automatic, when the OS locks the screen (optional) |

The toolbar icon shows a small orange dot while the profile is sealed. Cancelling a quick lock is harmless: clicking Seal again while already locked does nothing.

### Unlocking

Wherever the lock screen appears, type the secret and press **Unlock profile** (or hit Enter). The lock screen opens on whichever method — **Password** or **PIN** — was used for the last successful unlock (password until then), with the matching field label, placeholder and 4–8 digit limit already in place; the other method is always one click away. Unlocking once unlocks everything.

The same lock screen is used in every place:

- **Toolbar popup** — compact card with the unlock form.
- **Control room** — a full-screen veil over the options page.
- **Web pages** — an overlay inside the tab, rendered in a closed Shadow DOM so the host page's CSS and scripts cannot see into the form.
- **Lock page** — full-screen lock for restricted tabs, new tabs opened while locked, and direct visits to `lock.html`.

Unlocking the profile once unlocks everything — overlays lift from every tab at the same moment. A **blocked address** is different: it has its own gate with the same look and form (headline *“Paused at the threshold.”*), the button reads **Unlock page**, and unlocking it opens that address only in the tab where you entered the secret. It does not unlock the rest of the profile or other blocked sites. If the whole profile is sealed while a site gate is showing, the profile lock takes precedence; unlocking the profile then reveals the site gate again unless that tab already holds a pass.

While a page is sealed, it cannot be interacted with: its body is marked `inert`, scrolling is disabled, clicks are intercepted, and the page title is replaced with `Locked · Chrome Lock` (profile lock) or `Blocked · Chrome Lock` (blocked address). The tab is not reloaded, so open drafts and scroll positions survive the lock.

### Blocking addresses

Open the control room and use the **Blocked sites** section (section 02).

1. Type a website or URL into **Block a website or URL** and press **Block address**.
2. Open that address in any tab. Instead of the page you get the site gate.
3. Enter your **password** or **PIN** (the gate opens on whichever method you used last) and choose **Unlock page**.
4. The page becomes visible and interactive. That pass belongs to the current tab and the matched rule:
   - Reloading the tab, or navigating to another URL covered by the same rule, stays unlocked.
   - Opening the same address in a **new tab** asks again.
   - Closing the tab discards its pass; a reopened tab starts sealed. Passes also disappear when Chrome exits, and they survive service-worker restarts while the tab stays open.
   - If several rules already match the address when you unlock, the pass covers all of them; a new rule added later that also matches the tab will ask again.
   - Removing a rule releases any gate it was causing immediately.
5. Use the **Remove** button on a row to unblock a single address, or **Clear all** to empty the list (with a confirmation dialog). Export the list first if you might want it back.

What you can enter:

| Entry | What it blocks | Stored as |
| --- | --- | --- |
| `youtube.com`, `*.youtube.com`, `https://www.youtube.com/` | The domain and every subdomain, on `http` and `https`, any port | `youtube.com` (a leading `www.` is dropped, so `www.youtube.com` and `youtube.com` are the same site) |
| `https://example.com/feed` or `example.com/feed/` | That exact scheme and host (with or without `www.`) and that path plus everything below it — `/feed`, `/feed/`, `/feed/today`, `/feed?page=2`; not `/feedback` | `https://example.com/feed` |
| `https://example.com/shorts/*` | A wildcard URL pattern: `*` matches any characters, including `/`, query and fragment. The scheme and host stay fixed (with or without `www.`). | `https://example.com/shorts/*` |

- Only web addresses (`http://` and `https://`) can be blocked; `file://`, `chrome://`, `javascript:` and similar are rejected.
- Scheme and host are case-insensitive and `www.` is normalised as described; paths stay case-sensitive. Internationalised domains are stored in punycode.
- A URL path rule without a scheme gets `https://` automatically. Query strings and `#fragments` are respected when given; path rules without a query ignore the page's query.
- Duplicate entries (after normalisation) are rejected with a message. Up to **500** rules are stored.
- A **single-page app** that changes its URL with `history.pushState` is caught too: moving into a blocked path raises the gate, and moving out of it releases a gate that was not unlocked.
- Adding, removing, importing or clearing rules updates open tabs immediately, so a rule added while the site is already open gates that tab at once.

### Exporting and importing the block list

In the **Blocked sites** toolbar:

- **Export** downloads `chrome-lock-blocklist-YYYY-MM-DD.json`:
  ```json
  {
    "format": "chrome-lock-blocklist",
    "version": 1,
    "exportedAt": "2026-12-30T12:00:00.000Z",
    "rules": ["youtube.com", "https://example.com/shorts/*"]
  }
  ```
  The file contains only the canonical addresses — no credentials, settings, history or tab passes.
- **Import** opens a file picker. Supported inputs:
  - a Chrome Lock export file (above);
  - a plain JSON array of address strings (or `{ "rules": [ … ] }`, with entries optionally written as `{ "value": … }`, `{ "pattern": … }` or `{ "url": … }`);
  - a plain text file with one address per line (`#` comments and blank lines are ignored).
  
  Imports **merge** into the list already on this browser: new addresses are added (newest first), addresses already present are skipped, invalid entries are skipped and reported. A summary line under the toolbar tells you how many were imported, how many were already listed, how many were unreadable (with an example), and the new total. Files are limited to 512 KB and 2,000 entries per import; the stored list remains capped at 500 rules. Export on one browser and import on the other to move your list across. To replace instead of merge, **Clear all** first, then import.

### Control room (options)

Click **Open control room** in the popup, or use Chrome's extension details → Extension options.

- **Auto-lock after** — six tiles: 1 minute, 5 minutes, 15 minutes, 30 minutes, 1 hour, Never. Changes save instantly.
- **Blocked addresses** — add/remove addresses, export, import, clear. See [Blocking addresses](#blocking-addresses) above.
- **On Chrome startup** and **When my screen locks** — toggles, saved instantly.
- **Password / PIN cards** — show when each was last updated and open the change dialog.
- **Turn off Chrome Lock** — requires re-entering a credential before removing the lock. This also deletes the block list and discards tab passes.
- **Activity** — the most recent lock/unlock, blocked-site unlock, failed attempt, block-list change, settings change, credential change and enable/disable events (30 kept in storage; the latest 20 are shown). Browsing history is never recorded.

### Changing credentials

Open the control room, choose **Change password** or **Change PIN**, confirm it is you with *either* the current password or the current PIN, then choose the new secret. The new secret is validated with the same rules as during setup, must differ from the one it replaces, and must differ from the other credential.

---

## Validation rules

| | Password | PIN |
| --- | --- | --- |
| Length | 8–128 characters | 4–8 digits |
| Characters | Any, but not whitespace-only | Digits `0-9` only |
| Rejected patterns | Short list of common passwords (`password123`, `12345678`, `qwerty123`, `chrome-lock`, …) | A single repeated digit (`1111`); simple ascending or descending runs (`1234`, `4321`, `987654`) |
| Cross-rule | Must not equal the PIN | Must not equal the password |

### Block-list entry rules

| Input | Result |
| --- | --- |
| Empty, or contains spaces | Rejected with a hint |
| `javascript:`, `data:`, `ftp://`, `file://`, `chrome://` or other non-web scheme | Rejected — only `http://` and `https://` addresses can be blocked |
| `foo` (single label) | Rejected unless it is `localhost` or an IP address |
| `https://*.example.com/path` or `*.example.com/path` | Rejected — a domain blocks all its subdomains already; put `*` only in a URL path |
| URL containing a username or password | Rejected |
| Domain with or without `www.`, `*.` prefix or scheme | Stored as a bare lower-case domain |
| URL path with trailing slash (no wildcard) | Stored without the trailing slash, so it matches the whole path subtree |
| Duplicate of an existing rule | Rejected as already blocked |
| More than 500 rules, or imports over 2,000 entries / 512 KB | Rejected or the excess is reported as skipped |

### Failed-attempt throttling

Failures are counted across every surface — profile lock screens, site gates, and the control-room dialogs — and persisted in `chrome.storage.local`. A successful unlock of either kind resets the counter.

| Consecutive failures | Cooldown before the next try |
| --- | --- |
| 1–3 | None — just an error message |
| 4 | 30 seconds |
| 5 | 1 minute |
| 6 | 2 minutes |
| 7 | 4 minutes |
| … | Doubles each time, capped at 1 hour |
| Any successful unlock | Counter resets to zero |

During a cooldown the unlock button counts down and the input is disabled. Every extension page and overlay reflects the same cooldown because the service worker is the only authority. A site gate opened during the cooldown starts disabled with the remaining time, and failed site attempts count toward the same total (so trying a wrong secret on a blocked site also slows down profile unlock attempts, and vice versa).

---

## How it works

### Architecture

```
manifest.json              MV3 manifest
background.js              Service worker — single source of truth
content.js                 In-page lock overlay / site gate (closed Shadow DOM)
lock.html                  Standalone lock / return page
popup.html                 Toolbar popup (locked / unlocked / not set up)
setup.html                 First-run onboarding
options.html               Control room (auto-lock, blocked sites, credentials, activity)
scripts/
  lock-markup.js           Shared lock-screen HTML (classic script)
  lock-ui.js               Shared unlock form controller (ES module)
  shared.js                UI constants, messaging, formatters, validators
  popup.js / setup.js / options.js / lock-page.js
styles/
  base.css, lock-screen.css, popup.css, setup.css, options.css, lock-page.css
fonts/                     Bundled OFL fonts + license texts
icons/                     App icon SVG source + rendered PNGs
```

- **`background.js`** owns `auth`, `config`, `state`, `throttle`, `events` and `blockRules` in `chrome.storage.local`, plus per-tab site passes in `chrome.storage.session`. Every mutation runs through a serialized task queue, so concurrent messages cannot race. It also compiles and matches block rules, runs idle detection, tab enforcement, badge/title updates, context menu and the keyboard command.
- **Content scripts never see hashes.** `content.js` and every extension page talk to the worker through `chrome.runtime.sendMessage` using a small message API:

  | Message | Payload | Purpose |
  | --- | --- | --- |
  | `GET_STATE` | — | Public state: initialized, locked, lock reason, cooldown remaining, last unlock method (`password` or `pin`), block rules, session config, credential dates, recent events |
  | `SETUP` | `{ password, pin }` | Create the credentials (only when not initialized); starts with an empty block list |
  | `LOCK` | — | Seal the profile |
  | `UNLOCK` | `{ method, secret }` | Try to unlock the profile (rate-limited) |
  | `UPDATE_SETTINGS` | `{ autoLockMinutes?, lockOnStart?, lockOnScreenLock? }` | Change settings while unlocked |
  | `CHANGE_CREDENTIAL` | `{ target, verifyMethod, verifySecret, newSecret }` | Rotate password or PIN |
  | `DISABLE` | `{ verifyMethod, verifySecret }` | Remove credentials, settings and block rules; turn the lock off |
  | `ADD_BLOCK_RULE` | `{ value }` | Validate, normalise and add one domain/URL rule |
  | `REMOVE_BLOCK_RULE` | `{ id }` | Remove a rule and prune its tab passes |
  | `CLEAR_BLOCK_RULES` | — | Remove every rule and clear all tab passes |
  | `IMPORT_BLOCK_RULES` | `{ rules: string[] }` | Merge an imported list; reports added / duplicates / invalid / limit-skipped |
  | `EXPORT_BLOCK_RULES` | — | Return the portable export object |
  | `GET_PAGE_GUARD` | `{ url }` (content script only) | What the sending tab should show: profile lock first, otherwise site gate details (host, matching rules, cooldown, last method) or nothing |
  | `UNLOCK_SITE` | `{ method, secret, url }` (content script only) | Verify a credential, grant the sending tab its matching rules in `storage.session`, update `lastMethod` and shared throttle |

  Each call resolves to `{ ok: true, … }` or `{ ok: false, error, message?, … }`.

### Lock state and enforcement

Lock state lives in `chrome.storage.local.state` as `{ locked, lockedAt, reason, lastMethod }`, so it survives service-worker restarts. When the profile becomes locked, the worker:

1. Updates the badge and title.
2. Broadcasts `STATE_CHANGED` to every tab.
3. Walks every open tab:
   - **Own extension pages** (`popup`, `options`, `setup`, `lock`) handle the lock themselves.
   - **`http(s)://` and `file://` pages** (except the Chrome Web Store) receive the overlay via the content script. If the content script is missing — for example a tab that was open before the extension was installed or reloaded — it is injected with `chrome.scripting.executeScript`.
   - **Everything else** (`chrome://`, `edge://`, the Web Store, PDF viewer, etc.) is redirected to `lock.html?target=<original URL>`.

`tabs.onCreated`, `tabs.onUpdated` and `tabs.onActivated` re-run enforcement, so new tabs, navigations and the address bar cannot be used to slip past the lock. Navigating to `chrome://newtab` while locked lands on the lock page instead.

After unlocking, a `lock.html` page waits briefly and returns to its `target` URL if it came from a redirect; otherwise it offers to continue. Targets are restricted to `http(s)`, `file` and `chrome` URLs that are not extension pages.

### Site gates and tab passes

The block list is enforced by the same worker and content script, with three pieces of state:

- **Rules** — `blockRules` in `chrome.storage.local`: `{ id, value, kind, createdAt }` where `kind` is `domain`, `url` or `pattern`. The worker compiles them in memory (invalidating its cache on every change or storage update) and matches the normalised URL.
- **Tab passes** — `tabGrants` in `chrome.storage.session`:
  ```
  { "<tabId>": { "<ruleId>": <grantedAt>, … }, … }
  ```
  Session storage survives service-worker restarts, is not written to disk, is cleared when Chrome exits or the extension restarts, and is pruned by the worker when a tab closes (`tabs.onRemoved`, plus `tabs.onReplaced` transfers) or a rule is removed.
- **What a tab should show** — `content.js` calls `GET_PAGE_GUARD` on load, on every `STATE_CHANGED` / `GUARD_CHANGED` push, on `popstate` / `hashchange`, and when its URL changes (including `history.pushState` in single-page apps). The worker answers with the profile-lock state first; if the profile is open and the URL matches one or more rules that are not in that tab's pass map, it returns a site gate describing the host and matching rules.

When rules are added, removed, imported or cleared, the worker broadcasts `GUARD_CHANGED` to every open web tab (injecting the content script where necessary), so already-open tabs gate or release immediately. `tabs.onUpdated` notifies the tab on navigations and SPA URL changes; `tabs.onActivated` re-checks the active tab. `UNLOCK_SITE` verifies the credential with the same PBKDF2 comparison and shared throttle as profile unlock, refuses while the profile is sealed, records the matched rules for the sending tab, updates `lastMethod` and records a `site_unlocked` activity entry.

If the profile is locked while a site gate is visible, the content script rebuilds the overlay in profile mode (`Locked · Chrome Lock`, “Behind the seal.”). Unlocking the profile makes every tab re-check `GET_PAGE_GUARD`; tabs with a site pass show their page, ungranted blocked tabs switch to the site gate (on the method just used), and all other tabs lift the overlay.

### Overlay details

The overlay is a single custom element-style host (`#chrome-lock-overlay-root`) appended to `document.documentElement` with a **closed** shadow root. The same markup serves both the profile lock and the site gate; `content.js` swaps the copy (headline, lede, keycard title, submit label “Unlock profile” / “Unlock page”, footnotes) depending on the guard state. Styles come from `styles/lock-screen.css`, fetched as text and adopted via `CSSStyleSheet`/`adoptedStyleSheets`; fonts are loaded with `chrome.runtime.getURL('fonts/…')` so they work on any site. A MutationObserver re-attaches the host if the page removes it, and while sealed the script blocks pointer, keyboard, drag, and scroll events outside the overlay. On unlock the host is removed, `inert` is lifted, the page title and previous `overflow` style are restored, and focus returns to the page.

The page title is concealed in both modes (`Locked · Chrome Lock` or `Blocked · Chrome Lock`). The original title is remembered even if the page's `<title>` is parsed or changed while the overlay is up, and restored exactly when the overlay lifts.

The overlay also updates live: cooldown ticks, method switching, reveal toggle, digit filtering for PINs, and error messages all work identically to the popup and lock page via the shared markup and styling. After a failed attempt the input is re-enabled before focus returns to it. A site gate never submits to `UNLOCK` and a profile lock never submits to `UNLOCK_SITE`.

### Idle, startup and screen-lock triggers

- `chrome.idle.setDetectionInterval(autoLockMinutes × 60)` sets the threshold (minimum 15 s). When Chrome reports the user `idle`, the profile locks if an auto-lock timeout is configured.
- When Chrome reports the machine `locked`, the profile locks if **lock on screen lock** is on.
- On `chrome.runtime.onStartup` (and extension update/reload), the worker locks the profile if **lock on Chrome startup** is on. The first-run `onInstalled` handler opens setup instead while no credentials exist.

### Storage layout

Local keys are in `chrome.storage.local`; tab passes live in `chrome.storage.session`.

| Area / key | Contents |
| --- | --- |
| local `auth` | `{ password: { algorithm, iterations, salt, hash, updatedAt }, pin: { … }, createdAt }` |
| local `config` | `{ autoLockMinutes, lockOnStart, lockOnScreenLock, createdAt }` |
| local `state` | `{ locked, lockedAt, reason, unlockedAt?, lastMethod }` — `lastMethod` is the method of the last successful unlock (`password` or `pin`), kept across locks and restarts |
| local `throttle` | `{ failedAttempts, lockedUntil, lastFailureAt }` — shared by profile unlock, site unlock and the control-room dialogs |
| local `events` | Most recent 30 activity entries (metadata only — never secrets); `GET_STATE` exposes the latest 20 |
| local `blockRules` | Ordered array (newest first) of `{ id, value, kind, createdAt }` — canonical addresses only |
| session `tabGrants` | `{ "<tabId>": { "<ruleId>": <grantedAt> } }` — in-memory, tab-scoped site passes; dropped when the tab closes, a rule is removed, the extension restarts or Chrome exits |

- Salt: 16 random bytes per credential.
- PBKDF2-SHA-256, 256-bit derived key; **600,000** iterations for the password, **310,000** for the PIN.
- Comparison is constant-time.
- `GET_STATE` exposes only timestamps, counts, booleans and the block-list addresses — never salts or hashes.
- Clearing or resetting the lock (`DISABLE`, or setup) deletes every local key above and clears `tabGrants`.

---

## Permissions

| Permission | Why it is needed |
| --- | --- |
| `storage` | Save the credentials, settings, block list, lock state, throttle and activity log locally, and keep short-lived tab passes in session storage. |
| `idle` | Detect inactivity and OS screen lock (`chrome.idle`). |
| `scripting` | Inject the overlay/site gate into tabs that were already open, or that loaded before the content script ran. |
| `tabs` | Read tab URLs to decide how to seal or gate each tab, redirect restricted tabs to the lock page, and clean up a tab's pass when it closes. |
| `contextMenus` | Add **Lock Chrome profile** to the toolbar icon's right-click menu. |
| `<all_urls>` host permission | Run the overlay on any web page and load the bundled stylesheet/fonts into it. |
| Content script on `http://*/*`, `https://*/*`, `file:///*` | Paint the lock screen at `document_start` before a page becomes visible. |

There is no `webRequest`, no remote code, no analytics, and no external connections of any kind.

---

## Security notes and honest limitations

Chrome Lock is a **deterrent for casual access** on a shared or unattended computer. It is not a substitute for OS-level security, full-disk encryption, or a locked Windows/macOS account. Please read this section before relying on it.

**What it does well**

- Secrets are never stored in plaintext, never logged, and never sent anywhere.
- Offline guessing is slowed by PBKDF2 with a per-credential salt (600k iterations for the password; 310k for the PIN).
- Online guessing through the UI is slowed by the persisted exponential cooldown.
- The PIN check is genuinely rate-limited — a 4-digit PIN cannot be brute-forced through the lock screen in any reasonable time.
- Page content cannot style, read or clickjack the unlock form inside the closed Shadow DOM, and while sealed the page is inert, covered and blocked from receiving input.
- Passes are scoped to one tab and the rule(s) it matched, live only in session storage, and are removed when the tab closes or the rule is deleted.

**What it cannot do**

- **A determined person with access to your unlocked OS account can bypass it.** They can open DevTools on the extension's service worker or pages, edit `chrome.storage.local`, disable or remove the extension from `chrome://extensions`, launch Chrome with a different profile, use Guest mode or another browser, or launch Chrome with `--disable-extensions`. None of that can be prevented by any extension.
- **The whole-profile lock, the block list and the site gate are not network filters.** A blocked page is still requested and loaded by Chrome; Chrome Lock hides it behind the gate and blocks interaction, but its HTML, scripts, timers, service workers, media, background requests and cached data are already there. Autoplaying audio/video, notifications or page side effects are not stopped, and the visit still appears in Chrome's history and the tab's URL/tab strip (the document title is replaced once the overlay applies). Use a real content blocker, DNS filter or parental-control tool if you need to stop content from loading.
- **There can be a brief flash before a gate paints.** The site gate is decided at `document_start` and the overlay is applied as soon as the service worker answers, but on a fast page some content (or the tab title) may be visible or announced for a moment first. This applies to both profile lock overlays and site gates.
- **The block list only covers regular `http://` and `https://` pages.** It does not block `file://`, `chrome://`, `view-source:`, PDF viewer pages, the Chrome Web Store, Chrome's error pages, other extensions' pages or pages in iframes (the content script runs in top-level documents only). Embedded content from a blocked site inside another page is not hidden. The whole-profile lock handles restricted top-level tabs by redirecting them to `lock.html`, but the URL block list does not.
- **Passes are per tab and per rule.** A pass is kept for the browser session in `chrome.storage.session` and cleaned up when the tab closes or the extension restarts; it is not written to disk. Duplicating a tab, opening the same address in a new tab, or opening a new window creates a fresh tab with no pass. Anyone using the unlocked tab can browse any URL covered by that rule until it closes. Removing a rule releases its gates and prunes its passes.
- **Imported block lists are validated but not trusted as safe.** Only canonical `http://`/`https://` domain, URL-prefix and wildcard patterns are accepted, and a maximum of 500 rules apply. An exported file contains only addresses (no credentials), but it is plain JSON — anyone who can read the file can see which sites are blocked. Imports merge, so clear the list first if you want an exact replacement.
- **The block list is tied to this extension install.** Disabling, turning off or removing Chrome Lock deletes `blockRules` and all tab passes. Export the list first if you want to keep it.
- **Browser-level surfaces are not covered.** The address bar, bookmarks bar, downloads shelf, side panel, other extensions' popups, Chrome's own menu, the tab strip/tab previews, and OS-level window previews remain visible while a web page is sealed. A `chrome://` tab is redirected to the lock page, but Chrome's built-in UI and internal pages briefly visible before redirection are outside the extension's control.
- **Tab titles and favicons are still visible in the tab strip** (the document title is replaced with `Locked · Chrome Lock` while the overlay is active, but the tab may briefly show the old title before the overlay applies). Tab previews on hover show whatever Chrome captured.
- **Other extensions are not blocked.** An extension with broad permissions could read page contents or interact with the browser while Chrome Lock is sealed. Chrome Lock does not sandbox other extensions.
- **Incognito is not supported.** The extension does not run in incognito windows unless you explicitly enable it, and it would not protect them reliably if you did.
- **Idle and screen-lock detection depend on the OS and Chrome's reporting.** Chrome's minimum idle interval is 15 seconds, and some platforms report screen lock as `idle` rather than `locked`. The settings offer 1 minute as the shortest timeout. If Chrome is closed, nothing is being protected anyway; on the next launch the startup lock takes over.
- **Startup locking applies when Chrome launches**, not when you switch between already-running Chrome profiles or windows.
- **No recovery.** If you forget both the password and the PIN there is no reset, backdoor or recovery code. You can remove the extension from `chrome://extensions`, which deletes its local storage, and set it up again.
- **Uninstalling or disabling the extension removes the lock.** Disabling, reloading or removing it in `chrome://extensions` cannot be prevented.
- **Pages may reload or lose state in edge cases.** If a tab had no content script (pre-install tabs, some PDFs, Web Store pages, other extensions' pages), it is either injected after the fact or redirected to `lock.html`, which changes the tab's URL. Single-page apps that navigate via the History API are covered because the overlay is present and their URL changes are watched; a hard navigation can briefly flash page content before the overlay paints.
- **Storage is not encrypted at rest by Chrome.** The secrets are hashed, but the hash file itself is readable by anyone who can read your browser profile. The PBKDF2 iteration counts are the barrier there.
- **Changing credentials requires the profile to be unlocked** and re-verifies an existing credential. A forgotten credential can only be handled by removing the extension as described above.

If you need real access control, lock your OS account (Windows+R, Lock, or macOS Lock Screen) and use full-disk encryption. Chrome Lock is the "seal the browser while I grab a coffee" layer, not a security boundary against a local attacker.

---

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| No lock screen appears when I lock | Make sure the tab is a regular web page (`http`, `https`, `file`). Special pages are moved to `lock.html` instead. Tabs that were open before installing are injected on the next lock; if that fails, reload the tab once. |
| A blocked address asks for a password/PIN in a new tab even though I unlocked it elsewhere | Passes are per tab by design. Unlock the page in the new tab; the previous tab's pass stays with that tab until it closes. |
| A blocked URL is not gated | Only regular `http://` / `https://` top-level pages can be gated. `file://`, PDFs, the Chrome Web Store, `view-source:` and browser pages are not covered by the URL block list. Check the rule syntax in the control room (domains have no path; put path prefixes or `*` wildcards in a full `https://…` URL). Reload tabs that were open before you installed/reloaded the extension. |
| A blocked page flashed its content before the gate appeared | Chrome has to request the page before the overlay can paint. The gate hides the page and blocks input, but it is not a network-level blocker — see the limitations above. |
| My block list vanished after turning off Chrome Lock or removing it | Turning off or removing the extension deletes the block list, credentials and passes. Keep an exported JSON file if you want to restore or move the list. |
| I want my block list in another browser or profile | In the control room, **Export** on the first browser, then **Import** on the other and select the JSON file. Imports merge with the existing list. |
| The keyboard shortcut does nothing | Another extension or Chrome may already own `Ctrl+Shift+L`. Rebind it at `chrome://extensions/shortcuts`. |
| I forgot my password / PIN | There is no recovery. Remove the extension in `chrome://extensions` (this deletes its data) and set it up again. |
| I want to start over | Control room → **Turn off Chrome Lock**, or remove and re-add the extension. |
| Idle lock did not fire in my test | Chrome only considers you idle when the OS reports no input; moving the mouse, typing in another browser window, or automation input resets the timer. Wait the full selected period with no input. |

---

## Development notes

- There is **no build step**. Edit the files and reload the extension at `chrome://extensions` (then refresh any open web tabs so the content script updates).
- Syntax check: `node --check background.js` and `node --check content.js`; the remaining scripts are browser ES modules/classic scripts loaded directly by the HTML pages.
- `scripts/lock-markup.js` is a classic script that exposes `ChromeLockMarkup`; it must load before the module scripts in every extension page. Content scripts inject it before `content.js`.
- UI fonts are bundled under the SIL Open Font License (license files in `fonts/`).
- All icons are rendered from `icons/icon.svg`.

## License

The extension source in this repository is provided as-is for personal use. Bundled fonts retain their own licenses (see `fonts/OFL-*.txt`).
