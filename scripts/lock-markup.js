/**
 * Shared, dependency-free lock screen markup.
 * Loaded as a classic script by content scripts and by extension pages.
 * Everything visual lives in styles/lock-screen.css.
 */
(function initChromeLockMarkup(root) {
  'use strict';

  function brandMark(className) {
    const ticks = [];
    for (let i = 0; i < 12; i += 1) {
      ticks.push(`<line x1="24" y1="3.4" x2="24" y2="${i % 3 === 0 ? 8.4 : 6.8}" transform="rotate(${i * 30} 24 24)"/>`);
    }
    return `
      <svg class="cl-brand-mark${className ? ` ${className}` : ''}" viewBox="0 0 48 48" aria-hidden="true" focusable="false">
        <circle cx="24" cy="24" r="22.5" fill="#11151C"/>
        <g stroke="#EE6A3C" stroke-width="1.7" stroke-linecap="round">${ticks.join('')}</g>
        <circle cx="24" cy="24" r="11.2" fill="#EE6A3C"/>
        <circle cx="24" cy="21.1" r="3.25" fill="#11151C"/>
        <path d="M21.9 23.2h4.2l1.5 7.4h-7.2z" fill="#11151C"/>
      </svg>`;
  }

  function lockGlyph() {
    return `
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <rect x="5" y="10.5" width="14" height="10" rx="2.4" fill="none" stroke="currentColor" stroke-width="1.7"/>
        <path d="M8.2 10.5V8a3.8 3.8 0 0 1 7.6 0v2.5" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
        <circle cx="12" cy="15.4" r="1.35" fill="currentColor"/>
        <path d="M12 16.6v1.9" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>
      </svg>`;
  }

  function eyeGlyph() {
    return `
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M2.6 12s3.4-6.1 9.4-6.1S21.4 12 21.4 12s-3.4 6.1-9.4 6.1S2.6 12 2.6 12Z" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/>
        <circle cx="12" cy="12" r="2.7" fill="none" stroke="currentColor" stroke-width="1.7"/>
      </svg>`;
  }

  function arrowGlyph() {
    return `
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M4.5 12h14M13 6.5l5.5 5.5L13 17.5" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
  }

  function shieldGlyph() {
    return `
      <svg viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path d="M12 3.2 19 6v5.4c0 4.4-2.8 7.6-7 9.4-4.2-1.8-7-5-7-9.4V6l7-2.8Z" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"/>
        <path d="m8.8 12 2.1 2.1 4.4-4.4" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/>
      </svg>`;
  }

  function dialMarkup() {
    const ticks = [];
    for (let i = 0; i < 72; i += 1) {
      const long = i % 6 === 0;
      const mid = i % 3 === 0;
      ticks.push(`<line x1="260" y1="${long ? 15 : mid ? 19 : 22}" x2="260" y2="${long ? 35 : mid ? 31 : 27}" transform="rotate(${i * 5} 260 260)"/>`);
    }
    return `
      <div class="cl-dial" aria-hidden="true">
        <svg class="cl-dial-svg" viewBox="0 0 520 520" focusable="false">
          <g class="cl-dial-rotor">
            <circle class="cl-dial-halo" cx="260" cy="260" r="250"/>
            <g class="cl-dial-ticks">${ticks.join('')}</g>
            <circle class="cl-dial-ring" cx="260" cy="260" r="196"/>
            <circle class="cl-dial-ring-dash" cx="260" cy="260" r="166"/>
            <path class="cl-dial-arc" d="M 94 260 A 166 166 0 1 1 260 426"/>
            <path class="cl-dial-arc cl-dial-arc--soft" d="M 380 137 A 166 166 0 0 1 426 260"/>
            <circle class="cl-dial-orbit" cx="260" cy="94" r="7"/>
          </g>
          <circle class="cl-dial-core" cx="260" cy="260" r="108"/>
          <circle class="cl-dial-core-ring" cx="260" cy="260" r="88"/>
          <g class="cl-dial-keyhole">
            <circle cx="260" cy="233" r="30"/>
            <path d="M237 254h46l15 94h-76z"/>
          </g>
        </svg>
      </div>`;
  }

  function keycardMarkup(compact) {
    return `
      <section class="cl-keycard${compact ? ' cl-keycard--compact' : ''}" aria-label="Unlock Chrome Lock">
        <div class="cl-keycard-head">
          <span class="cl-seal-badge">${lockGlyph()}</span>
          <div class="cl-keycard-title">
            <p class="cl-card-eyebrow" data-cl-card-eyebrow>Unlock profile</p>
            <h2 data-cl-card-title>Welcome back.</h2>
          </div>
        </div>
        <p class="cl-card-sub" data-cl-card-sub>Enter your password or PIN to reopen this Chrome profile.</p>

        <div class="cl-methods" role="tablist" aria-label="Unlock method">
          <button type="button" class="cl-method is-active" role="tab" aria-selected="true" data-cl-method="password">Password</button>
          <button type="button" class="cl-method" role="tab" aria-selected="false" data-cl-method="pin">PIN</button>
        </div>

        <form class="cl-form" data-cl-form novalidate>
          <label class="cl-field">
            <span class="cl-field-label" data-cl-field-label>Password</span>
            <span class="cl-input-wrap">
              <input class="cl-input" data-cl-input name="secret" type="password" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="128" placeholder="Enter your password" aria-label="Password">
              <button type="button" class="cl-reveal" data-cl-reveal aria-label="Show password" title="Show password">${eyeGlyph()}</button>
            </span>
          </label>
          <p class="cl-error" data-cl-error role="alert" aria-live="assertive"></p>
          <button type="submit" class="cl-submit" data-cl-submit>
            <span data-cl-submit-label>Unlock profile</span>
            ${arrowGlyph()}
          </button>
        </form>

        <div class="cl-keycard-foot">
          <span class="cl-foot-item">${shieldGlyph()}<span data-cl-foot-text>Verified locally on this device</span></span>
          <span class="cl-foot-note" data-cl-foot-note>No recovery · keep your password and PIN safe</span>
        </div>
      </section>`;
  }

  function fullMarkup() {
    return `
      <div class="cl-lock cl-lock--full" data-cl-lock>
        <div class="cl-backdrop" aria-hidden="true">
          <span class="cl-glow"></span>
          <span class="cl-grid"></span>
          <span class="cl-watermark">SEALED</span>
        </div>
        <header class="cl-topbar">
          <div class="cl-brand">
            ${brandMark()}
            <span class="cl-brand-name">Chrome <span>Lock</span></span>
          </div>
          <span class="cl-topbar-note"><i></i> <span data-cl-topbar-text>Local profile vault</span></span>
        </header>
        <main class="cl-layout">
          <section class="cl-poster">
            <p class="cl-eyebrow"><span class="cl-pulse"></span> <span data-cl-eyebrow-mode>Profile sealed</span> <span class="cl-sep">/</span> <span data-cl-reason>Manual lock</span></p>
            <h1 class="cl-headline" data-cl-headline>Behind the <em>seal.</em></h1>
            <p class="cl-lede" data-cl-lede>Your tabs are still here — just out of sight. Unlock to pick up exactly where you left off.</p>
            ${dialMarkup()}
            <div class="cl-poster-meta">
              <span data-cl-locked-at>Sealed just now</span>
              <span>Chrome Lock · v1.1</span>
            </div>
          </section>
          <div class="cl-panel">
            ${keycardMarkup(false)}
          </div>
        </main>
      </div>`;
  }

  function compactMarkup() {
    return `
      <div class="cl-lock cl-lock--compact" data-cl-lock>
        <header class="cl-compact-top">
          <div class="cl-brand">
            ${brandMark()}
            <span class="cl-brand-name">Chrome <span>Lock</span></span>
          </div>
          <span class="cl-sealed-pill"><i></i> Sealed</span>
        </header>
        ${keycardMarkup(true)}
        <p class="cl-compact-meta"><span data-cl-reason-line>Profile sealed</span><span data-cl-locked-at>Just now</span></p>
      </div>`;
  }

  root.ChromeLockMarkup = {
    brandMark,
    lockGlyph,
    eyeGlyph,
    arrowGlyph,
    shieldGlyph,
    fullMarkup,
    compactMarkup,
  };
}(typeof globalThis !== 'undefined' ? globalThis : window));
