// ==UserScript==
// @name         PSN Accounts
// @namespace    local.xuan.psn.recorder
// @version      2.18.1
// @description  Silently records your own PSN account creation details (DOB, email, password, etc.) across the multi-step flow and exports them to Excel/CSV. Data stays local in your browser only.
// @author       Xuan
// @downloadURL  https://imbbloh.github.io/acc/psn-account-recorder.user.js
// @updateURL    https://imbbloh.github.io/acc/psn-account-recorder.user.js
// @match        https://web.np.playstation.com/app/id/create_account/*
// @match        https://web.np.playstation.com/app/id/*
// @match        https://my.account.sony.com/*
// @match        https://id.sonyentertainmentnetwork.com/*
// @match        https://www.playstation.com/*
// @run-at       document-idle
// @grant        GM_registerMenuCommand
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_notification
// @grant        GM_xmlhttpRequest
// @connect      script.google.com
// @connect      script.googleusercontent.com
// @connect      googleusercontent.com
// @require      https://cdnjs.cloudflare.com/ajax/libs/xlsx/0.18.5/xlsx.full.min.js
// ==/UserScript==

(function () {
  'use strict';

  /* =========================================================================
   * PSN Account Recorder  v1.1
   * -------------------------------------------------------------------------
   * Records the details of accounts YOU create across the multi-step sign-up
   * flow, then exports them to Excel/CSV. Nothing ever leaves your browser.
   *
   * v1.1 fixes:
   *   - No more half-empty / duplicate rows. It now ACCUMULATES every step
   *     (DOB -> email -> password -> ...) into ONE draft and saves a single
   *     complete row per account (keyed by email).
   *   - Auto-saves when email + password + DOB are all captured.
   *   - Resets automatically when a new account flow begins.
   *   - Better DOB detection (month vs day no longer get swapped).
   *   - Debug menu to see live what it's capturing.
   *
   * If a field still isn't captured, use "🔎 Show live capture" from the menu,
   * then send the HTML of that field (right-click -> Inspect) to tighten it.
   * ========================================================================= */

  // ---------------------------- CONFIG ------------------------------------
  const STORE_KEY    = 'psn_accounts_v1';
  const DRAFT_KEY    = 'psn_draft_v1';
  const AUTOSAVE_KEY = 'psn_autosave_on';
  const HASH_KEY     = 'psn_last_hash';
  const DEBUG_KEY    = 'psn_debug';
  const START_URL_KEY = 'psn_start_url';
  const DEFAULT_START = 'https://id.sonyentertainmentnetwork.com/id/create_account_ca/#/create_account/wizard/entrance?entry=create_account';
  const TICK_MS      = 1000;   // periodic background scan

  // --------------------------- STORAGE HELPERS ----------------------------
  const loadList  = () => { try { return JSON.parse(GM_getValue(STORE_KEY, '[]')); } catch { return []; } };
  const saveList  = (l) => GM_setValue(STORE_KEY, JSON.stringify(l));
  const loadDraft = () => { try { return JSON.parse(GM_getValue(DRAFT_KEY, '{}')); } catch { return {}; } };
  const saveDraft = (d) => GM_setValue(DRAFT_KEY, JSON.stringify(d));
  const clearDraft = () => GM_setValue(DRAFT_KEY, '{}');
  const autosaveOn = () => GM_getValue(AUTOSAVE_KEY, true);
  const DEBUG = () => GM_getValue(DEBUG_KEY, false);

  const dbg = (...a) => { if (DEBUG()) console.log('[PSN Recorder]', ...a); };

  function notify(text) {
    console.log('[PSN Recorder]', text);
    try { GM_notification({ title: 'PSN Recorder', text, timeout: 3000 }); } catch {}
    try { showToast(text); } catch {}
  }
  // In-page toast — always visible even if browser notifications are blocked.
  function showToast(text) {
    if (!document.body) return;
    let wrap = document.getElementById('psnrec-toasts');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'psnrec-toasts';
      wrap.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;display:flex;flex-direction:column;gap:8px;pointer-events:none;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;';
      document.body.appendChild(wrap);
    }
    const t = document.createElement('div');
    t.textContent = text;
    t.style.cssText = 'max-width:320px;background:#12151f;color:#f3f5fb;border:1px solid #262b3a;border-left:3px solid #c9a227;border-radius:10px;padding:11px 14px;font-size:13px;line-height:1.4;box-shadow:0 10px 30px rgba(0,0,0,.45);opacity:0;transform:translateY(8px);transition:all .18s;';
    wrap.appendChild(t);
    requestAnimationFrame(() => { t.style.opacity = '1'; t.style.transform = 'translateY(0)'; });
    setTimeout(() => { t.style.opacity = '0'; t.style.transform = 'translateY(8px)'; setTimeout(() => t.remove(), 220); }, 3600);
  }

  // --------------------------- DOM HELPERS --------------------------------
  const visible = (el) => !!(el && (el.offsetWidth || el.offsetHeight || el.getClientRects().length));
  const attrs = (el) => el ? ((el.name||'')+' '+(el.id||'')+' '+(el.getAttribute('aria-label')||'')+' '+(el.getAttribute('autocomplete')||'')).toLowerCase() : '';
  const txt = (el) => (el ? (el.textContent || '').trim() : '');

  function firstWithValue(selectors) {
    for (const sel of selectors) {
      for (const el of document.querySelectorAll(sel)) {
        if (el && typeof el.value === 'string' && el.value.trim() !== '') return el.value.trim();
      }
    }
    return '';
  }

  function getById(id) { try { return document.getElementById(id); } catch { return null; } }

  // Resolve an input/select by the visible text of its <label> (handles PSN's
  // React-generated ids that have no name/aria-label).
  function inputByLabel(re) {
    for (const lab of document.querySelectorAll('label')) {
      const t = (lab.textContent || '').trim();
      if (!t || t.length > 40 || !re.test(t)) continue;
      const f = lab.getAttribute('for');
      let el = f ? getById(f) : null;
      if (!el) el = lab.querySelector('input, select');
      if (!el && lab.parentElement) el = lab.parentElement.querySelector('input, select');
      if (el) return el;
    }
    return null;
  }
  function valByLabel(re) { const el = inputByLabel(re); return (el && typeof el.value === 'string') ? el.value.trim() : ''; }

  function selectText(el) {
    if (!el || el.tagName !== 'SELECT') return '';
    const opt = el.options[el.selectedIndex];
    if (!opt) return '';
    const v = (opt.textContent || opt.value || '').trim();
    if (v === '' || /^(month|day|year|select|please)/i.test(v)) return '';
    return v;
  }

  // ---- DOB from native <select> (month/day distinguished by max option) --
  const MONTHS = ['january','february','march','april','may','june','july','august','september','october','november','december'];

  function numericMax(sel) {
    let max = 0;
    for (const o of sel.options) {
      const n = parseInt((o.textContent || o.value || '').trim(), 10);
      if (!isNaN(n)) max = Math.max(max, n);
    }
    return max;
  }

  function scanDOBfromSelects() {
    const out = { month: '', day: '', year: '' };
    for (const s of document.querySelectorAll('select')) {
      const chosen = selectText(s);
      if (!chosen) continue;
      const a = attrs(s);
      const opts = [...s.options].map(o => (o.textContent || '').trim().toLowerCase());
      const hasMonthNames = opts.some(o => MONTHS.includes(o) || /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)$/.test(o));
      const hasYears = opts.some(o => /^(19|20)\d{2}$/.test(o));
      const max = numericMax(s);

      if (/year|yyyy/.test(a) || hasYears) { if (!out.year) out.year = chosen; }
      else if (/month|\bmm\b/.test(a) || hasMonthNames) { if (!out.month) out.month = chosen; }
      else if (/\bday\b|\bdd\b/.test(a)) { if (!out.day) out.day = chosen; }
      else if (max > 0 && max <= 12) { if (!out.month) out.month = chosen; }   // numeric 1-12 => month
      else if (max > 12 && max <= 31) { if (!out.day) out.day = chosen; }       // numeric 1-31 => day
    }
    return out;
  }

  // ---- DOB fallback for custom (non-select) dropdowns --------------------
  function scanDOBfromCustom() {
    const out = { month: '', day: '', year: '' };
    const anchor = [...document.querySelectorAll('label,legend,span,div,h1,h2,h3,p')]
      .find(n => /date of birth/i.test(n.textContent || '') && (n.textContent || '').length < 40);
    if (!anchor) return out;
    const container = anchor.closest('fieldset,section,div') || anchor.parentElement;
    if (!container) return out;
    const cands = [...container.querySelectorAll('button,[role="button"],[class*="select" i],[class*="dropdown" i],span,div')]
      .filter(visible)
      .map(e => (e.textContent || '').trim())
      .filter(t => t && t.length <= 12 && !/date of birth|make sure|^month$|^day$|^year$/i.test(t));
    for (const t of cands) {
      if (!out.year && /^(19|20)\d{2}$/.test(t)) out.year = t;
      else if (!out.month && (MONTHS.includes(t.toLowerCase()) || /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)$/i.test(t))) out.month = t;
    }
    // day: a bare 1-31 that isn't the year
    for (const t of cands) {
      if (!out.day && /^\d{1,2}$/.test(t) && +t <= 31 && t !== out.month) { out.day = t; break; }
    }
    return out;
  }

  function buildDOB(m, d, y) {
    let mm = '';
    if (m) {
      const idx = MONTHS.findIndex(x => x.startsWith(String(m).toLowerCase().slice(0, 3)));
      mm = idx >= 0 ? String(idx + 1).padStart(2, '0')
                    : (/^\d{1,2}$/.test(m) ? String(m).padStart(2, '0') : m);
    }
    const dd = d ? String(d).padStart(2, '0') : '';
    if (y && mm && dd) return `${y}-${mm}-${dd}`;   // always YYYY-MM-DD
    return [y, mm, dd].filter(Boolean).join('-');
  }

  // --------------------------- FIELD SCAN ---------------------------------
  // Robust password capture: covers real password fields, autocomplete hints,
  // and a "show password" toggle that flips the field to type="text".
  function capturePassword() {
    let els = [...document.querySelectorAll('input[type="password"], input[autocomplete="new-password"], input[autocomplete="current-password"]')];
    els = els.concat([...document.querySelectorAll('input[type="text"]')].filter(e => /pass(word)?|passwd|pwd/i.test(attrs(e))));
    els = els.filter(e => e.value && e.value.trim() !== '');
    if (!els.length) return '';
    const main = els.find(e => !/confirm|reenter|re-enter|again|verify|repeat/i.test(attrs(e))) || els[0];
    return main.value;
  }

  // ---- PASSWORD AUTO-FILL ------------------------------------------------
  // Generate a strong random 8-char password that meets PSN's rules: a mix
  // of upper/lower/digit/symbol, and NO 3+ sequential letters or numbers
  // (abc / 345 / cba / 543). Ambiguous chars (0/O/1/l/I) are left out so it's
  // easy to read/paste.
  function genPassword() {
    const U = 'ABCDEFGHJKLMNPQRSTUVWXYZ', L = 'abcdefghijkmnpqrstuvwxyz', D = '23456789', S = '!@#$%^&*?';
    const all = U + L + D + S, rc = (s) => s[Math.floor(Math.random() * s.length)];
    const hasSeq = (s) => {
      for (let i = 0; i < s.length - 2; i++) {
        const a = s[i], b = s[i + 1], c = s[i + 2];
        const dig = /\d/.test(a) && /\d/.test(b) && /\d/.test(c);
        const alp = /[a-z]/i.test(a) && /[a-z]/i.test(b) && /[a-z]/i.test(c);
        if (!dig && !alp) continue;
        const x = a.toLowerCase().charCodeAt(0), y = b.toLowerCase().charCodeAt(0), z = c.toLowerCase().charCodeAt(0);
        if ((y - x === 1 && z - y === 1) || (x - y === 1 && y - z === 1)) return true;
      }
      return false;
    };
    for (let t = 0; t < 300; t++) {
      const a = [rc(U), rc(L), rc(D), rc(S)];
      while (a.length < 8) a.push(rc(all));
      for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); const tmp = a[i]; a[i] = a[j]; a[j] = tmp; }
      const p = a.join('');
      if (!hasSeq(p)) return p;
    }
    return 'Pk7$Rm9q';
  }
  function passwordInputEl() {
    let els = [...document.querySelectorAll('input[type="password"], input[autocomplete="new-password"]')];
    els = els.concat([...document.querySelectorAll('input[type="text"]')].filter(e => /pass(word)?|passwd|pwd/i.test(attrs(e))));
    els = els.filter(visible);
    if (!els.length) { const l = inputByLabel(/^password$/i); if (l && l.tagName === 'INPUT' && visible(l)) els = [l]; }
    if (!els.length) return null;
    return els.find(e => !/confirm|reenter|re-enter|again|verify|repeat/i.test(attrs(e))) || els[0];
  }
  function autofillPassword() {
    const el = passwordInputEl();
    if (!el || (el.value || '').trim() !== '') return;   // only fill a blank field
    setNativeText(el, genPassword());
    dbg('password prefill');
  }

  // ---- AUTO-ADVANCE: "Your Information" page -----------------------------
  // Clicks Next ONLY on the info page (identified by the DOB selects), and only
  // once every required field on the page is filled, after a short settle delay
  // so it never advances mid-fill. The final "Create an Account" is NOT clicked.
  let infoReadyAt = 0, infoNextDone = false;
  function infoFieldsReady() {
    if (!/\S/.test(selectedCountry())) return false;
    const { m, d, y } = findDOBSelectEls();
    if (!(m && d && y && selectText(m) && selectText(d) && selectText(y))) return false;
    const labels = [/postal code|post ?code|zip/i, /\bcity\b|town/i, /state or province|state|province/i, /district/i, /language/i];
    for (const re of labels) {
      const el = inputByLabel(re);
      if (!el) continue;   // field not present for this country
      const filled = el.tagName === 'SELECT' ? !!selectText(el) : !!(el.value || '').trim();
      if (!filled) return false;
    }
    return true;
  }
  function autoNextInfo() {
    const nextBtn = findClickable(/^\s*next\s*$/i);
    const onInfoPage = !!findDOBSelectEls().y;
    if (!nextBtn || !onInfoPage) { infoReadyAt = 0; return; }
    if (infoNextDone) return;
    if (!infoFieldsReady()) { infoReadyAt = 0; return; }
    if (!infoReadyAt) { infoReadyAt = Date.now(); return; }   // start settle timer
    if (Date.now() - infoReadyAt < 1200) return;             // let autofill settle
    infoNextDone = true;
    (nextBtn.closest('a, button, [role="button"]') || nextBtn).click();
    dbg('auto-clicked Next (info page)');
  }

  // ---- AUTO-ADVANCE: "Sign-In ID and Online ID" page --------------------
  // Clicks Next once email + Online ID + both names are filled AND the
  // "I understand and agree…" box is ticked. Identified by that agree box, so
  // it never fires on other pages. Final "Create an Account" is NOT clicked.
  let signinReadyAt = 0, signinNextDone = false;
  const AGREE_RE = /i understand and agree/i;
  function agreeChecked() {
    for (const cb of document.querySelectorAll('input[type="checkbox"]')) {
      const lab = cb.closest('label') || (cb.id ? document.querySelector('label[for="' + CSS.escape(cb.id) + '"]') : null);
      const t = (lab && lab.textContent) || (cb.parentElement && cb.parentElement.textContent) || cb.getAttribute('aria-label') || '';
      if (AGREE_RE.test(t)) return cb.checked;
    }
    for (const n of document.querySelectorAll('[role="checkbox"]')) {
      const t = (n.getAttribute('aria-label') || '') + ' ' + (n.closest('label')?.textContent || '') + ' ' + (n.parentElement?.textContent || '');
      if (AGREE_RE.test(t)) return n.getAttribute('aria-checked') === 'true';
    }
    return false;
  }
  function onSignInPage() {
    return [...document.querySelectorAll('input[type="checkbox"],[role="checkbox"]')].some(n => {
      const lab = n.closest ? n.closest('label') : null;
      const t = (lab && lab.textContent) || (n.parentElement && n.parentElement.textContent) || (n.getAttribute && n.getAttribute('aria-label')) || '';
      return AGREE_RE.test(t);
    });
  }
  function signinFieldsReady() {
    const emailEl = emailInputEl();
    if (!emailEl || !(emailEl.value || '').trim()) return false;
    const idEl = inputByLabel(/online id/i) || document.querySelector('input[name*="onlineid" i],input[id*="onlineid" i],input[name*="online_id" i],input[id*="online_id" i]');
    if (idEl && !(idEl.value || '').trim()) return false;
    const nameIns = [...document.querySelectorAll('input')].filter(function (i) {
      const t = (i.getAttribute('type') || 'text').toLowerCase();
      return (t === 'text' || t === '' || t === 'search') && visible(i) && i !== emailEl && i !== idEl;
    });
    for (const i of nameIns) if (!(i.value || '').trim()) return false;
    return agreeChecked();
  }
  function autoNextSignIn() {
    const nextBtn = findClickable(/^\s*next\s*$/i);
    if (!nextBtn || !onSignInPage()) { signinReadyAt = 0; return; }
    if (signinNextDone) return;
    if (!signinFieldsReady()) { signinReadyAt = 0; return; }
    if (!signinReadyAt) { signinReadyAt = Date.now(); return; }   // settle timer
    if (Date.now() - signinReadyAt < 1200) return;
    signinNextDone = true;
    (nextBtn.closest('a, button, [role="button"]') || nextBtn).click();
    dbg('auto-clicked Next (sign-in page)');
  }

  // ---- AUTO-ADVANCE: "Personalized Content" page ------------------------
  // Leaves the toggles at their defaults and clicks Confirm. Identified by the
  // personalization text so it never fires elsewhere.
  let personalizedReadyAt = 0, personalizedDone = false;
  function onPersonalizedPage() {
    return [...document.querySelectorAll('h1,h2,h3,div,span,p')]
      .some(n => /personalized (purchase recommendations|advertising|content)/i.test(n.textContent || '') && (n.textContent || '').length < 80);
  }
  function autoConfirmPersonalized() {
    if (personalizedDone) return;
    const btn = findClickable(/^\s*confirm\s*$/i);
    if (!btn || !onPersonalizedPage()) { personalizedReadyAt = 0; return; }
    if (!personalizedReadyAt) { personalizedReadyAt = Date.now(); return; }
    if (Date.now() - personalizedReadyAt < 1000) return;
    personalizedDone = true;
    (btn.closest('a, button, [role="button"]') || btn).click();
    dbg('auto-clicked Confirm (personalized content)');
  }

  // ---- FINAL PAGE: expand password section + Create an Account -----------
  // On the sign-in-method page, expands "Sign In with Password" so the password
  // field renders (autofillPassword then fills it), and once it's filled, clicks
  // "Create an Account".
  let createReadyAt = 0, createDone = false, expandAt = 0;
  // The accordion header may be a real button or a plain styled element, so
  // fall back to the innermost visible element with exactly this text (a click
  // on it bubbles up to whatever holds the handler).
  function findPasswordToggle() {
    const re = /^\s*sign in with password\s*$/i;
    return findClickable(re) ||
      [...document.querySelectorAll('summary,h1,h2,h3,h4,div,span,p,label')].filter(e => _vis(e) && re.test(_txt(e))).pop() || null;
  }
  function autoCreateAccount() {
    if (createDone) return;
    const pwEl = passwordInputEl();
    if (!pwEl) {
      // Collapsed: neither the password field NOR the Create button exists yet,
      // so expand first. Wait 2.5s between clicks so we never toggle it shut.
      createReadyAt = 0;
      const toggle = findPasswordToggle();
      if (!toggle || Date.now() - expandAt < 2500) return;
      expandAt = Date.now();
      toggle.click();
      dbg('expanded Sign In with Password');
      return;      // autofillPassword fills on a later tick
    }
    const createBtn = findClickable(/^\s*create an account\s*$/i);
    if (!createBtn || createBtn.disabled || !findPasswordToggle() || !(pwEl.value || '').trim()) { createReadyAt = 0; return; }
    if (!createReadyAt) { createReadyAt = Date.now(); return; }      // settle timer
    if (Date.now() - createReadyAt < 1200) return;
    createDone = true;
    createBtn.click();
    dbg('auto-clicked Create an Account');
  }

  function scanFields() {
    const data = {};

    let email = firstWithValue(['input[type="email"]','input[autocomplete="email"]','input[name*="email" i]','input[id*="email" i]','input[name*="signin" i]','input[id*="signin" i]']) || valByLabel(/sign-?in id|email address/i);
    if (email) {
      const m = email.match(/[^\s@]+@[^\s@]+\.[^\s@]+/);  // extract just the clean address; drop any trailing junk (e.g. autofilled password)
      email = m ? m[0] : '';
    }
    if (email) data.email = email;

    const pw = capturePassword();
    if (pw) data.password = pw;

    const onlineId = firstWithValue(['input[name*="onlineid" i]','input[id*="onlineid" i]','input[name*="online_id" i]','input[id*="online_id" i]','input[name*="username" i]','input[id*="username" i]']) || valByLabel(/online id/i);
    if (onlineId) data.onlineId = onlineId;

    const postal = firstWithValue(['input[name*="postal" i]','input[id*="postal" i]','input[name*="zip" i]','input[id*="zip" i]','input[autocomplete="postal-code"]']) || valByLabel(/postal code|post ?code|zip/i);
    if (postal) data.postal = postal;
    const city = firstWithValue(['input[name*="city" i]','input[id*="city" i]','input[autocomplete="address-level2"]']) || valByLabel(/\bcity\b|town/i);
    if (city) data.city = city;

    for (const s of document.querySelectorAll('select')) {
      if (!visible(s)) continue;                       // ignore hidden/duplicate selects
      const a = attrs(s); const v = selectText(s);
      if (!v) continue;
      if (/country|region/.test(a) && !data.country) data.country = v;
      if (/state|province|address-level1/.test(a) && !data.state) data.state = v;
    }
    // Label-based fallback for the country / state selects (PSN gives them no name/id)
    if (!data.country) { const el = inputByLabel(/country or region|country/i); if (el && el.tagName === 'SELECT' && visible(el)) { const v = selectText(el); if (v) data.country = v; } }
    // Authoritative: the country chosen at Start (or the one currently shown in
    // the visible dropdown) — avoids a stray hidden select recording the wrong
    // region, which also keeps the account in the correct country tab.
    { const chosen = GM_getValue(CYCLE_COUNTRY_KEY, ''); if (chosen) data.country = chosen; }
    if (!data.state) {
      // State/province can be a free-text input (e.g. Indonesia) or a dropdown.
      const st = firstWithValue(['input[name*="state" i]','input[id*="state" i]','input[name*="province" i]','input[id*="province" i]','input[autocomplete="address-level1"]']);
      if (st) data.state = st;
      else { const el = inputByLabel(/state or province|state|province/i); if (el) { const v = el.tagName === 'SELECT' ? selectText(el) : (el.value || '').trim(); if (v) data.state = v; } }
    }

    let dob = scanDOBfromSelects();
    if (!(dob.month && dob.day && dob.year)) {
      const c = scanDOBfromCustom();
      dob = { month: dob.month || c.month, day: dob.day || c.day, year: dob.year || c.year };
    }
    if (dob.month) data.dobMonth = dob.month;
    if (dob.day)   data.dobDay   = dob.day;
    if (dob.year)  data.dobYear  = dob.year;
    const dobStr = buildDOB(dob.month, dob.day, dob.year);
    if (dobStr) data.dob = dobStr;

    return data;
  }

  function updateDraft() {
    const scanned = scanFields();
    if (!Object.keys(scanned).length) return loadDraft();
    const draft = loadDraft();
    let changed = false;
    for (const [k, v] of Object.entries(scanned)) {
      if (v && draft[k] !== v) { draft[k] = v; changed = true; }
    }
    if (changed) { draft._updatedAt = Date.now(); saveDraft(draft); dbg('draft now', draft); }
    return draft;
  }

  // Are we at the FIRST step (country/DOB) with no email field yet?
  function onFirstStep() {
    const countrySel = [...document.querySelectorAll('select')].some(s => /country|region/.test(attrs(s)) && visible(s));
    const emailInput = [...document.querySelectorAll('input[type="email"],input[autocomplete="email"],input[name*="email" i],input[id*="email" i]')].some(visible);
    return countrySel && !emailInput;
  }

  const hashOf = (d) => [d.email, d.password, d.dob, d.onlineId, d.country, d.state, d.city, d.postal].join('|');

  // --------------------------- DOB AUTO-FILL ------------------------------
  const DOBCFG_KEY = 'psn_dob_cfg';
  const defaultDOB = { enabled: true, day: 11, month: 1, year: 1998 }; // 11 Jan 1998
  const getDOBcfg = () => { try { return Object.assign({}, defaultDOB, JSON.parse(GM_getValue(DOBCFG_KEY, '{}'))); } catch { return { ...defaultDOB }; } };
  const setDOBcfg = (c) => GM_setValue(DOBCFG_KEY, JSON.stringify(c));

  function findDOBSelectEls() {
    let m = document.querySelector('select[name="month"]');
    let d = document.querySelector('select[name="day"]');
    let y = document.querySelector('select[name="year"]');
    if (m && d && y) return { m, d, y };
    for (const s of document.querySelectorAll('select')) {      // fallback by option contents
      const a = attrs(s);
      const opts = [...s.options].map(o => (o.textContent || '').trim().toLowerCase());
      const hasMonthNames = opts.some(o => MONTHS.includes(o));
      const hasYears = opts.some(o => /^(19|20)\d{2}$/.test(o));
      const max = numericMax(s);
      if (!y && (/year|yyyy/.test(a) || hasYears)) y = s;
      else if (!m && (/month|\bmm\b/.test(a) || hasMonthNames || (max > 0 && max <= 12))) m = s;
      else if (!d && (/\bday\b|\bdd\b/.test(a) || (max > 12 && max <= 31))) d = s;
    }
    return { m, d, y };
  }

  // Set a native <select> React-safely (uses the prototype value setter so
  // React's change tracker fires), matching an option by value or text.
  function trySetSelect(sel, candidates) {
    if (!sel) return false;
    for (const c of candidates) {
      const w = String(c).trim().toLowerCase();
      for (const o of sel.options) {
        if ((o.value || '').trim().toLowerCase() === w || (o.textContent || '').trim().toLowerCase() === w) {
          const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
          setter.call(sel, o.value);
          sel.dispatchEvent(new Event('input', { bubbles: true }));
          sel.dispatchEvent(new Event('change', { bubbles: true }));
          return true;
        }
      }
    }
    return false;
  }

  function monthCandidates(m) {
    const n = parseInt(m, 10);
    const name = (n >= 1 && n <= 12) ? MONTHS[n - 1] : '';
    return [String(n), String(n).padStart(2, '0'), name, name.slice(0, 3)].filter(Boolean);
  }

  // Fill the DOB dropdowns if enabled and currently empty (never overwrites
  // a value you've already picked). Runs each cycle via tick().
  function autofillDOB() {
    const cfg = getDOBcfg();
    if (!cfg.enabled) return;
    const { m, d, y } = findDOBSelectEls();
    if (!(m || d || y)) return;
    if (m && !selectText(m)) trySetSelect(m, monthCandidates(cfg.month));
    if (d && !selectText(d)) trySetSelect(d, [String(cfg.day), String(cfg.day).padStart(2, '0')]);
    if (y && !selectText(y)) trySetSelect(y, [String(cfg.year)]);
  }

  // ---- ADDRESS AUTO-FILL (Indonesia) -------------------------------------
  // When "Indonesia" is the selected country on the Your Information page,
  // fill Postal code / City / State or province with a random *valid*
  // Indonesian combo. Fills one coherent combo, and only while those fields
  // are still blank (never overwrites anything you've typed). Runs via tick().
  const ID_ADDRESSES = [
    { city: 'Jakarta Pusat',   state: 'DKI Jakarta',      postal: '10110' },
    { city: 'Jakarta Selatan', state: 'DKI Jakarta',      postal: '12190' },
    { city: 'Jakarta Utara',   state: 'DKI Jakarta',      postal: '14240' },
    { city: 'Bandung',         state: 'Jawa Barat',       postal: '40111' },
    { city: 'Surabaya',        state: 'Jawa Timur',       postal: '60111' },
    { city: 'Medan',           state: 'Sumatera Utara',   postal: '20111' },
    { city: 'Semarang',        state: 'Jawa Tengah',      postal: '50132' },
    { city: 'Yogyakarta',      state: 'DI Yogyakarta',    postal: '55161' },
    { city: 'Denpasar',        state: 'Bali',             postal: '80111' },
    { city: 'Makassar',        state: 'Sulawesi Selatan', postal: '90111' },
  ];

  // Set a React-controlled <input>/<textarea> so the framework sees the change.
  function setNativeText(el, value) {
    const proto = el.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input',  { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur',   { bubbles: true }));
  }

  function setField(el, value) {
    if (!el) return false;
    if (el.tagName === 'SELECT') return trySetSelect(el, [value]);
    setNativeText(el, value);
    return true;
  }

  // Read the selected country whether it's a native <select> or custom widget.
  function selectedCountry() {
    const el = inputByLabel(/country or region|country/i);
    if (el && el.tagName === 'SELECT') return selectText(el);
    if (el && typeof el.value === 'string' && el.value.trim()) return el.value.trim();
    const lab = [...document.querySelectorAll('label,span,div,p')]
      .find(n => /country or region/i.test(n.textContent || '') && (n.textContent || '').length < 40);
    if (lab && lab.parentElement) {
      const t = (lab.parentElement.textContent || '').replace(/country or region/i, '').trim();
      if (t) return t;
    }
    return '';
  }

  // Valid-looking Hong Kong city/area names for the free-text City field.
  const HK_CITIES = ['Central','Kowloon','Tsim Sha Tsui','Mong Kok','Causeway Bay','Wan Chai','Sha Tin','Tsuen Wan','Kwun Tong','Sham Shui Po','North Point','Tai Po','Yuen Long','Kwai Chung'];

  // Pick a <select> option by a regex on its visible text (for "contains" cases
  // like Language = English (United Kingdom)).
  function trySetSelectRe(sel, re) {
    if (!sel || sel.tagName !== 'SELECT') return false;
    for (const o of sel.options) {
      if (re.test((o.textContent || '').trim())) {
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
        setter.call(sel, o.value);
        sel.dispatchEvent(new Event('input', { bubbles: true }));
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        return true;
      }
    }
    return false;
  }

  function autofillAddress() {
    if (GM_getValue(COUNTRY_PENDING_KEY, '')) return;   // wait until the country is locked in first
    const country = selectedCountry();
    if (/indonesia/i.test(country)) return autofillAddressID();
    if (/hong\s*kong/i.test(country)) return autofillAddressHK();
    if (/japan/i.test(country)) return autofillAddressJP();
  }

  // Japan: fill a random VALID postal code; PSN auto-populates State + City
  // from it. Keep a matching State/City as a fallback in case the lookup
  // doesn't fire (only applied after a short delay, and only while blank).
  const JP_ADDRESSES = [
    { postal: '6992515', state: 'Shimane',   city: '大田市' },
    { postal: '3900811', state: 'Nagano',    city: '松本市' },
    { postal: '4000031', state: 'Yamanashi', city: '甲府市' },
    { postal: '7600001', state: 'Kagawa',    city: '高松市' },
    { postal: '8700001', state: 'Oita',      city: '大分市' },
    { postal: '6800001', state: 'Tottori',   city: '鳥取市' },
    { postal: '7900001', state: 'Ehime',     city: '松山市' },
    { postal: '5140001', state: 'Mie',       city: '津市' },
  ];
  let jpPick = null, jpFilledAt = 0;
  function autofillAddressJP() {
    const postalEl = inputByLabel(/postal code|post ?code|zip/i);
    const stateEl  = inputByLabel(/state or province|state|province/i);
    const cityEl   = inputByLabel(/\bcity\b|town/i);
    if (postalEl && postalEl.tagName !== 'SELECT' && !(postalEl.value || '').trim()) {
      jpPick = JP_ADDRESSES[Math.floor(Math.random() * JP_ADDRESSES.length)];
      setField(postalEl, jpPick.postal);   // dispatches input/change/blur -> PSN address lookup
      jpFilledAt = Date.now();
      return;                              // let PSN auto-populate State/City first
    }
    if (!jpPick || Date.now() - jpFilledAt < 1500) return;   // give the lookup time to fire
    if (stateEl && stateEl.tagName === 'SELECT' && !selectText(stateEl)) trySetSelect(stateEl, [jpPick.state]);
    if (cityEl  && cityEl.tagName !== 'SELECT' && !(cityEl.value || '').trim()) setField(cityEl, jpPick.city);
  }

  // Indonesia: Postal code / City / State or province (one coherent combo).
  function autofillAddressID() {
    const postalEl = inputByLabel(/postal code|post ?code|zip/i);
    const cityEl   = inputByLabel(/\bcity\b|town/i);
    const stateEl  = inputByLabel(/state or province|state|province/i);
    const fields = [postalEl, cityEl, stateEl].filter(Boolean);
    if (!fields.length) return;
    const blank = (el) => el.tagName === 'SELECT' ? !selectText(el) : !(el.value || '').trim();
    if (!fields.every(blank)) return;   // leave a partially-filled form alone
    const a = ID_ADDRESSES[Math.floor(Math.random() * ID_ADDRESSES.length)];
    if (postalEl) setField(postalEl, a.postal);
    if (cityEl)   setField(cityEl,   a.city);
    if (stateEl)  setField(stateEl,  a.state);
    dbg('address autofill (Indonesia)', a);
  }

  // Hong Kong: District always "Hong Kong", Language always English, City random.
  function autofillAddressHK() {
    const districtEl = inputByLabel(/district/i);
    const cityEl     = inputByLabel(/\bcity\b|town/i);
    const langEl     = inputByLabel(/language/i);
    // District -> always Hong Kong (enforce if currently something else)
    if (districtEl && districtEl.tagName === 'SELECT' && !/^hong\s*kong$/i.test(selectText(districtEl))) {
      trySetSelect(districtEl, ['Hong Kong', 'Hong Kong Island']);
    }
    // Language -> always English (enforce if not already an English option)
    if (langEl && langEl.tagName === 'SELECT' && !/english/i.test(selectText(langEl))) {
      trySetSelectRe(langEl, /english/i);
    }
    // City -> random HK area, only while blank (so you can edit it)
    if (cityEl && cityEl.tagName !== 'SELECT' && !(cityEl.value || '').trim()) {
      setField(cityEl, HK_CITIES[Math.floor(Math.random() * HK_CITIES.length)]);
    }
  }

  // ---- SIGN-IN / ONLINE ID PAGE -----------------------------------------
  const FIRST_NAMES = ['Alex','Jordan','Sam','Chris','Jamie','Taylor','Morgan','Casey','Riley','Jesse','Kai','Noah','Ethan','Liam','Lucas','Ryan','Nathan','Aaron','Ian','Leon'];
  const LAST_NAMES  = ['Tan','Lim','Lee','Wong','Chan','Ng','Ho','Koh','Teo','Goh','Smith','Brown','Walker','Carter','Reed','Hughes','Price','Bennett','Murray','Foster'];
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

  // PSN Online ID: starts with a letter, letters+digits, ~9-11 chars. Random to
  // reduce the chance it's already taken (PSN will flag it if so).
  function randomOnlineId() {
    const syl = ['ka','ri','to','mi','na','shi','ro','ku','ta','ne','yo','ma','lu','ze','vi','no','ja','ko','ru','sa'];
    let s = ''; const parts = 3 + Math.floor(Math.random() * 2);
    for (let i = 0; i < parts; i++) s += pick(syl);
    s = s.charAt(0).toUpperCase() + s.slice(1);
    return s + (100 + Math.floor(Math.random() * 900));
  }

  // Tick the "I understand and agree…" consent box if it isn't already ticked.
  function agreeTerms() {
    const re = /i understand and agree/i;
    for (const cb of document.querySelectorAll('input[type="checkbox"]')) {
      const lab = cb.closest('label') || (cb.id ? document.querySelector('label[for="' + CSS.escape(cb.id) + '"]') : null);
      const txt = (lab && lab.textContent) || (cb.parentElement && cb.parentElement.textContent) || cb.getAttribute('aria-label') || '';
      if (!re.test(txt)) continue;
      if (cb.checked) return;
      (lab || cb).click();
      if (!cb.checked) { cb.checked = true; cb.dispatchEvent(new Event('input', { bubbles: true })); cb.dispatchEvent(new Event('change', { bubbles: true })); }
      return;
    }
    for (const n of document.querySelectorAll('[role="checkbox"]')) {
      const txt = (n.getAttribute('aria-label') || '') + ' ' + (n.closest('label')?.textContent || '') + ' ' + (n.parentElement?.textContent || '');
      if (re.test(txt)) { if (n.getAttribute('aria-checked') !== 'true') n.click(); return; }
    }
  }

  function autofillSignIn() {
    // Online ID
    const idEl = inputByLabel(/online id/i) ||
      document.querySelector('input[name*="onlineid" i],input[id*="onlineid" i],input[name*="online_id" i],input[id*="online_id" i]');
    if (idEl && idEl.tagName === 'INPUT' && !(idEl.value || '').trim()) setField(idEl, randomOnlineId());

    // Name — the "Name" section has two inputs (First + Last) under a single
    // label, so find them by excluding the email + Online ID text inputs, then
    // classify by placeholder/attrs (falling back to DOM order).
    const emailEl = emailInputEl();
    const nameIns = [...document.querySelectorAll('input')].filter(function (i) {
      const t = (i.getAttribute('type') || 'text').toLowerCase();
      return (t === 'text' || t === '' || t === 'search') && visible(i) && i !== emailEl && i !== idEl;
    });
    if (nameIns.length) {
      const kind = (i) => {
        const hay = ((i.getAttribute('placeholder') || '') + ' ' + (i.getAttribute('name') || '') + ' ' + (i.getAttribute('id') || '') + ' ' + (i.getAttribute('aria-label') || '')).toLowerCase();
        if (/last|surname|family/.test(hay)) return 'last';
        if (/first|given/.test(hay)) return 'first';
        return '';
      };
      let firstEl = nameIns.find(i => kind(i) === 'first') || nameIns.find(i => !kind(i)) || nameIns[0];
      let lastEl  = nameIns.find(i => kind(i) === 'last')  || nameIns.filter(i => i !== firstEl)[0] || null;
      if (firstEl && !(firstEl.value || '').trim()) setField(firstEl, pick(FIRST_NAMES));
      if (lastEl  && !(lastEl.value  || '').trim()) setField(lastEl,  pick(LAST_NAMES));
    } else {
      const name = inputByLabel(/^name$|full name|your name|display name/i);
      if (name && name.tagName === 'INPUT' && !(name.value || '').trim()) setField(name, pick(FIRST_NAMES) + ' ' + pick(LAST_NAMES));
    }

    agreeTerms();
  }

  // ---- COUNTRY PRESELECT -------------------------------------------------
  // Countries offered by the Start-registration picker. Add more here later;
  // the number shown in the picker follows the list order automatically.
  const COUNTRIES = ['Hong Kong', 'Indonesia', 'Japan'];
  // Option-text variants PSN may use for each, so the preselect still matches.
  const COUNTRY_ALIASES = {
    'Hong Kong': ['Hong Kong', 'Hong Kong SAR', 'Hong Kong, China', 'Hong Kong SAR China', 'HK'],
    'Indonesia': ['Indonesia', 'ID'],
    'Japan':     ['Japan', 'JP'],
  };
  const COUNTRY_PENDING_KEY = 'psn_country_pending';
  const countryCandidates = (name) => COUNTRY_ALIASES[name] || [name];

  // Set the "Country or region" dropdown to the country chosen at Start.
  // Applies once (clears itself on success), so you can still change it after.
  function countryMatches(cur, chosen) {
    cur = (cur || '').trim().toLowerCase();
    if (!cur) return false;
    return countryCandidates(chosen).some(c => { c = String(c).toLowerCase(); return cur === c || cur.includes(c); });
  }
  function autofillCountry() {
    const chosen = GM_getValue(COUNTRY_PENDING_KEY, '');
    if (!chosen) return;
    const el = inputByLabel(/country or region|country/i);
    if (!el || el.tagName !== 'SELECT') return;   // wait for the native select to render
    // Only clear 'pending' once the dropdown ACTUALLY shows the chosen country.
    // If React reverts the value on re-render, we keep retrying on later ticks.
    if (countryMatches(selectText(el), chosen)) { GM_setValue(COUNTRY_PENDING_KEY, ''); dbg('country confirmed', chosen); return; }
    trySetSelect(el, countryCandidates(chosen));
  }

  // ---- EMAIL PREFILL -----------------------------------------------------
  // Email = <base>+<countryPrefix><n>@<domain>, e.g. bblohgaming+ID3@gmail.com.
  // <n> is the next free number for that prefix, based on accounts already
  // recorded (so after bblohgaming+ID2 it uses ID3). Only fills a blank email
  // field, and only for a country that has a prefix below.
  const EMAIL_BASE = 'bblohgaming';
  const EMAIL_DOMAIN = 'gmail.com';
  const COUNTRY_PREFIX = { 'Hong Kong': 'HK', 'Indonesia': 'ID', 'Japan': 'JP' };
  const CYCLE_COUNTRY_KEY = 'psn_cycle_country';   // chosen country, remembered across steps
  const EMAIL_HWM_KEY = 'psn_email_hwm';           // {prefix: highest number used}

  const getHWM = () => { try { return JSON.parse(GM_getValue(EMAIL_HWM_KEY, '{}')) || {}; } catch { return {}; } };
  const setHWM = (o) => GM_setValue(EMAIL_HWM_KEY, JSON.stringify(o));
  const domainRe = () => EMAIL_DOMAIN.replace(/\./g, '\\.');

  function emailPrefixFor(country) {
    if (!country) return '';
    for (const name in COUNTRY_PREFIX) if (name.toLowerCase() === country.toLowerCase()) return COUNTRY_PREFIX[name];
    return '';
  }
  // Keep the chosen country available on later steps (the email field is on a
  // page that no longer shows the country dropdown).
  function rememberCountry() {
    if (GM_getValue(COUNTRY_PENDING_KEY, '')) return;   // preselect still applying — keep the picked country
    const el = inputByLabel(/country or region|country/i);
    if (el && el.tagName === 'SELECT' && visible(el)) { const v = selectText(el); if (v) GM_setValue(CYCLE_COUNTRY_KEY, v); }
  }
  // Highest number known LOCALLY (recorded accounts + stored high-water mark).
  // Used as a floor so a just-created account that hasn't reached the sheet yet
  // is still counted.
  function localMaxEmail(prefix) {
    let max = 0;
    const re = new RegExp('^' + EMAIL_BASE + '\\+' + prefix + '(\\d+)@' + domainRe() + '$', 'i');
    for (const r of loadList()) { const m = r.email && r.email.match(re); if (m) { const n = parseInt(m[1], 10); if (n > max) max = n; } }
    const h = parseInt(getHWM()[prefix] || 0, 10); if (h > max) max = h;
    return max;
  }

  // Ask the Apps Script web app for the highest number currently in the LIVE
  // sheet (across all tabs). Keeps numbering accurate across devices.
  function fetchServerMax(prefix, cb) {
    const base = GM_getValue(SHEETS_URL_KEY, ''), secret = GM_getValue(SHEETS_SECRET_KEY, '');
    if (!base) { cb(null); return; }
    const url = base + (base.indexOf('?') >= 0 ? '&' : '?') +
      'action=maxemail&prefix=' + encodeURIComponent(prefix) + '&secret=' + encodeURIComponent(secret);
    try {
      GM_xmlhttpRequest({
        method: 'GET', url, timeout: 20000,
        anonymous: true,   // omit Google cookies, else a signed-in account routes it to /u/N/ -> "Page Not Found"
        onload: (res) => { try { const j = JSON.parse(res.responseText); cb(j && j.ok ? (parseInt(j.max, 10) || 0) : null); } catch { cb(null); } },
        onerror: () => cb(null),
        ontimeout: () => cb(null),
      });
    } catch { cb(null); }
  }

  // Per-cycle cache of the live-sheet max, refreshed after each committed
  // account (see buildAndCommit) and at Start.
  const emailSrv = {}, emailSrvValid = {}, emailSrvInflight = {};
  function resetEmailSrvCache() { for (const k in emailSrv) delete emailSrv[k]; for (const k in emailSrvValid) delete emailSrvValid[k]; }

  // Kick off the live-sheet lookup for a prefix (once per cycle). Called early
  // — at Start and on every create page — so the number is cached before the
  // email field even appears, instead of fetching only when we try to fill it.
  function ensureEmailMax(prefix) {
    if (!prefix || emailSrvValid[prefix] || emailSrvInflight[prefix]) return;
    if (!sheetConfigured()) { emailSrv[prefix] = null; emailSrvValid[prefix] = true; return; }
    emailSrvInflight[prefix] = true;
    fetchServerMax(prefix, (n) => { emailSrv[prefix] = n; emailSrvValid[prefix] = true; emailSrvInflight[prefix] = false; });
  }
  function prefetchEmailMax() { ensureEmailMax(emailPrefixFor(GM_getValue(CYCLE_COUNTRY_KEY, ''))); }

  function emailInputEl() {
    const sels = ['input[type="email"]','input[autocomplete="email"]','input[name*="email" i]','input[id*="email" i]','input[name*="signin" i]','input[id*="signin" i]'];
    for (const s of sels) for (const el of document.querySelectorAll(s)) if (visible(el)) return el;
    const lab = inputByLabel(/sign-?in id|email address|email/i);
    if (lab && lab.tagName === 'INPUT' && visible(lab)) return lab;
    return null;
  }
  function autofillEmail() {
    const prefix = emailPrefixFor(GM_getValue(CYCLE_COUNTRY_KEY, ''));
    if (!prefix) return;
    const el = emailInputEl();
    if (!el || (el.value || '').trim() !== '') return;   // only fill a blank field

    // Make sure we have this cycle's live-sheet number (usually already
    // prefetched by the time we get here, so this fills instantly).
    if (!emailSrvValid[prefix]) { ensureEmailMax(prefix); return; }

    const srv = emailSrv[prefix];
    const base = (srv == null) ? localMaxEmail(prefix) : Math.max(srv, localMaxEmail(prefix));
    const email = EMAIL_BASE + '+' + prefix + (base + 1) + '@' + EMAIL_DOMAIN;
    setNativeText(el, email);
    dbg('email prefill', email, '(sheet max=' + srv + ')');
  }
  // Record the highest number committed, so numbers never get reused even if
  // the local list is cleared.
  function bumpEmailHWM(email) {
    const m = (email || '').match(new RegExp('^' + EMAIL_BASE + '\\+([A-Za-z]+?)(\\d+)@' + domainRe() + '$', 'i'));
    if (!m) return;
    const p = m[1].toUpperCase(), n = parseInt(m[2], 10), hwm = getHWM();
    if (n > (hwm[p] || 0)) { hwm[p] = n; setHWM(hwm); }
  }

  function setBirthdayPrompt() {
    const c = getDOBcfg();
    const cur = `${String(c.day).padStart(2,'0')}/${String(c.month).padStart(2,'0')}/${c.year}`;
    const inp = prompt('Auto-fill birthday — enter as DD/MM/YYYY (e.g. 11/01/1998):', cur);
    if (inp == null) return;
    const p = inp.split(/[\/\-.\s]+/).filter(Boolean);
    if (p.length !== 3) { notify('Please use DD/MM/YYYY.'); return; }
    const day = parseInt(p[0],10), month = parseInt(p[1],10), year = parseInt(p[2],10);
    if (!(day>=1&&day<=31&&month>=1&&month<=12&&year>=1900&&year<=2099)) { notify('Invalid date.'); return; }
    setDOBcfg({ enabled: true, day, month, year });
    notify(`Auto-fill birthday set to ${String(day).padStart(2,'0')}/${String(month).padStart(2,'0')}/${year} (ON).`);
  }
  function toggleBirthday() {
    const c = getDOBcfg(); c.enabled = !c.enabled; setDOBcfg(c);
    notify('Birthday auto-fill ' + (c.enabled ? 'ON' : 'OFF') + '.');
  }

  // --------------------------- COMMIT -------------------------------------
  function buildAndCommit(d) {
    const list = loadList();
    let row = d.email ? list.find(r => r.email && r.email === d.email) : null;
    const seq = row ? row.seq : (list.length ? Math.max(...list.map(r => r.seq || 0)) + 1 : 1);
    const rec = {
      seq, savedAt: new Date().toISOString(),
      email: d.email||'', password: d.password||'', dob: d.dob||'',
      dobMonth: d.dobMonth||'', dobDay: d.dobDay||'', dobYear: d.dobYear||'',
      onlineId: d.onlineId||'', country: d.country||'', state: d.state||'',
      city: d.city||'', postal: d.postal||'', notes: row ? (row.notes||'') : '',
    };
    if (row) Object.assign(row, rec); else list.push(rec);
    saveList(list);
    GM_setValue(HASH_KEY, hashOf(d));
    bumpEmailHWM(rec.email);
    resetEmailSrvCache();   // next account re-reads the live sheet
    notify((row ? 'Updated' : 'Saved') + ` #${rec.seq} (${rec.email || 'no email'}). Total: ${list.length}.`);
    dbg('committed', rec);
    syncOne(rec);   // mirror to Google Sheet (queues + retries if offline)
  }

  function commitDraft(manual) {
    const d = updateDraft();
    const hasAny = d.email || d.password || d.dob;
    if (manual && !hasAny) { notify('Nothing captured yet on this page.'); return; }
    if (!manual) return;            // auto path now commits only on creation (see tick)
    buildAndCommit(d);
  }

  // A row is written ONLY once the create flow is completed: a full draft
  // (email + DOB + password) followed by the create form leaving the screen
  // (the account was actually submitted/created). Filled-but-abandoned forms
  // never produce a row.
  let onFormPrev = null;
  function onCreateForm() {
    if (document.querySelector('input[type="password"]')) return true;
    if (document.querySelector('input[type="email"], input[autocomplete="email"]')) return true;
    const sels = [...document.querySelectorAll('select')];
    return sels.some(s => /month|year|\bday\b/.test(((s.name||'')+' '+(s.id||'')+' '+(s.getAttribute('aria-label')||'')).toLowerCase()));
  }

  // Definitive 'created' signal: PlayStation redirects to my.account.sony.com
  // after the account is created. The draft persists across that navigation via
  // GM storage, so we commit it the moment we land there.
  function onSuccessPage() { return /(^|\.)my\.account\.sony\.com$/i.test(location.hostname); }
  function commitOnSuccess() {
    const d = loadDraft() || {};
    const mark = (x) => x ? '\u2713' : '\u2717';
    const complete = d.email && /@/.test(d.email) && d.dob && d.password;
    dbg('success page draft', d);
    if (!autosaveOn()) { notify('Auto-save is OFF \u2014 not saved.'); return; }
    if (complete && hashOf(d) !== GM_getValue(HASH_KEY, '')) {
      buildAndCommit(d);
      clearDraft();
    } else {
      notify('Created page \u2014 captured: email ' + mark(d.email) + ' \u00b7 pw ' + mark(d.password) + ' \u00b7 dob ' + mark(d.dob) + (complete ? ' (already saved)' : ' \u2014 incomplete'));
    }
  }

  // Background loop: reset on new cycle, accumulate, auto-save when complete.
  let tickBusy = false;
  function tick() {
    if (tickBusy) return; tickBusy = true;
    try {
      if (onFirstStep() && loadDraft().email) { clearDraft(); dbg('new cycle -> draft reset'); }
      rememberCountry();
      autofillCountry();
      autofillDOB();
      autofillAddress();
      prefetchEmailMax();   // start the live-sheet lookup early so email fills instantly
      autofillEmail();
      autofillSignIn();
      autofillPassword();
      autoNextInfo();
      autoNextSignIn();
      autoConfirmPersonalized();
      autoCreateAccount();
      updateDraft();
      // Commit happens on the Sony account-created page (see WIRING), not here.
    } catch (e) { dbg('tick error', e); }
    finally { tickBusy = false; }
  }

  // --------------------------- EXPORT -------------------------------------
  const COLUMNS = [
    ['seq','#'],['savedAt','Saved At'],['email','Email'],['password','Password'],
    ['dob','Date of Birth'],['dobMonth','DOB Month'],['dobDay','DOB Day'],['dobYear','DOB Year'],
    ['onlineId','Online ID'],['country','Country'],['state','State/Province'],
    ['city','City'],['postal','Postal Code'],['notes','Notes'],
  ];

  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click();
    setTimeout(() => { document.body.removeChild(a); URL.revokeObjectURL(url); }, 1000);
  }
  function stamp() {
    const d = new Date(), p = n => String(n).padStart(2,'0');
    return `${d.getFullYear()}${p(d.getMonth()+1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}`;
  }
  function exportXLSX() {
    const list = loadList();
    if (!list.length) { notify('No accounts saved yet.'); return; }
    if (typeof XLSX === 'undefined') { notify('Excel lib not loaded — using CSV.'); exportCSV(); return; }
    const aoa = [COLUMNS.map(c=>c[1]), ...list.map(r=>COLUMNS.map(c=>r[c[0]] ?? ''))];
    const ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = COLUMNS.map(c => ({ wch: Math.max(c[1].length+2, 14) }));
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'PSN Accounts');
    XLSX.writeFile(wb, `psn_accounts_${stamp()}.xlsx`);
    notify(`Exported ${list.length} accounts to Excel.`);
  }
  function exportCSV() {
    const list = loadList();
    if (!list.length) { notify('No accounts saved yet.'); return; }
    const esc = v => { v = String(v ?? ''); return /[",\n]/.test(v) ? '"'+v.replace(/"/g,'""')+'"' : v; };
    const csv = '﻿' + [COLUMNS.map(c=>esc(c[1])).join(','), ...list.map(r=>COLUMNS.map(c=>esc(r[c[0]])).join(','))].join('\r\n');
    downloadBlob(new Blob([csv], { type:'text/csv;charset=utf-8;' }), `psn_accounts_${stamp()}.csv`);
    notify(`Exported ${list.length} accounts to CSV.`);
  }
  function viewSaved() {
    const list = loadList();
    console.log('%c[PSN Recorder] Saved accounts:', 'font-weight:bold');
    console.table(list);
    notify(`${list.length} saved. See console (F12) for the table.`);
  }
  function showLive() {
    const d = updateDraft();
    console.log('%c[PSN Recorder] Live capture (current draft):', 'font-weight:bold', d);
    console.log('[PSN Recorder] onFirstStep =', onFirstStep());
    notify(`Draft: ${d.email||'—'} | pw:${d.password?'✓':'—'} | dob:${d.dob||'—'}. See console.`);
  }
  const BACKUP_KEY = 'psn_accounts_backup';
  const BACKUP_AT_KEY = 'psn_accounts_backup_at';

  function clearAll() {
    const list = loadList();
    if (!list.length) { notify('List already empty — nothing to clear.'); return; }
    const ok = confirm(
      `[PSN Recorder] Clear all ${list.length} saved accounts?\n\n` +
      `• An Excel backup will be downloaded first.\n` +
      `• You can undo with "Restore last cleared".\n\n` +
      `Proceed?`
    );
    if (!ok) { notify('Clear cancelled — nothing was deleted.'); return; }
    // Back up (to disk + in-script) BEFORE wiping
    GM_setValue(BACKUP_KEY, JSON.stringify(list));
    GM_setValue(BACKUP_AT_KEY, new Date().toISOString());
    try { exportXLSX(); } catch (e) { try { exportCSV(); } catch (e2) {} }
    saveList([]); clearDraft(); GM_setValue(HASH_KEY, '');
    notify(`Cleared ${list.length}. Backup downloaded + stored — "Restore last cleared" can undo.`);
  }

  function restoreBackup() {
    let bk; try { bk = JSON.parse(GM_getValue(BACKUP_KEY, '[]')); } catch { bk = []; }
    if (!bk.length) { notify('No backup found to restore.'); return; }
    const cur = loadList();
    const when = GM_getValue(BACKUP_AT_KEY, '');
    if (!confirm(`[PSN Recorder] Restore ${bk.length} accounts from backup (${when})?\n\nThey will be merged with the current ${cur.length} (nothing is lost).`)) return;
    // Merge by email: current wins on duplicates; email-less rows all kept
    const byKey = new Map();
    for (const r of bk)  byKey.set(r.email || ('_b' + Math.random()), r);
    for (const r of cur) byKey.set(r.email || ('_c' + Math.random()), r);
    const merged = [...byKey.values()];
    merged.forEach((r, i) => { r.seq = i + 1; });
    saveList(merged);
    notify(`Restored. List now has ${merged.length} accounts (backup + current merged).`);
  }
  function toggleAutosave() { const n=!autosaveOn(); GM_setValue(AUTOSAVE_KEY,n); notify('Auto-save '+(n?'ON':'OFF')+'.'); }
  function toggleDebug()    { const n=!DEBUG();       GM_setValue(DEBUG_KEY,n);    notify('Debug '+(n?'ON (see console)':'OFF')+'.'); }

  // --------------------------- GOOGLE SHEET SYNC --------------------------
  const SHEETS_URL_KEY = 'psn_sheets_url', SHEETS_SECRET_KEY = 'psn_sheets_secret', QUEUE_KEY = 'psn_sync_queue';
  const sheetConfigured = () => !!GM_getValue(SHEETS_URL_KEY, '');
  const loadQueue = () => { try { return JSON.parse(GM_getValue(QUEUE_KEY, '[]')); } catch { return []; } };
  const saveQueue = (q) => GM_setValue(QUEUE_KEY, JSON.stringify(q));
  function queueAccount(a) { if (!a || !a.email) return; const q = loadQueue().filter(x => x.email !== a.email); q.push(a); saveQueue(q); dbg('queued for sync', a.email); }

  function postAccounts(accounts, cb) {
    const url = GM_getValue(SHEETS_URL_KEY, ''), secret = GM_getValue(SHEETS_SECRET_KEY, '');
    if (!url) { cb && cb(false); return; }
    try {
      GM_xmlhttpRequest({
        method: 'POST', url, timeout: 20000,
        anonymous: true,   // omit Google cookies so sync isn't routed to the wrong /u/N/ account
        headers: { 'Content-Type': 'application/json' },
        data: JSON.stringify({ secret, accounts }),
        onload: (res) => { let ok = false; try { ok = JSON.parse(res.responseText).ok === true; } catch {} cb && cb(ok, res.responseText); },
        onerror: () => cb && cb(false),
        ontimeout: () => cb && cb(false),
      });
    } catch (e) { cb && cb(false); }
  }

  function syncOne(a) {
    if (!sheetConfigured() || !a || !a.email) return;
    postAccounts([a], (ok) => { if (!ok) queueAccount(a); else flushQueue(); });
  }
  function flushQueue() {
    if (!sheetConfigured()) return;
    const q = loadQueue(); if (!q.length) return;
    postAccounts(q, (ok) => { if (ok) { saveQueue([]); dbg('queue flushed'); } });
  }
  function syncAll(manual) {
    if (!sheetConfigured()) { if (manual) notify('Connect a Google Sheet first (menu > Set Google Sheet).'); return; }
    const list = loadList();
    if (!list.length) { if (manual) notify('No accounts to sync.'); return; }
    postAccounts(list, (ok) => {
      if (ok) { saveQueue([]); if (manual) notify(`Synced ${list.length} account(s) to Google Sheet.`); }
      else if (manual) notify('Sync failed - check the Sheet URL/secret and that the web app is deployed to "Anyone".');
    });
  }
  // Start registration: open PS SG homepage, click "Sign In", then "Create an
  // Account" (navigation only — the form itself is filled/submitted by you).
  const HOME_URL = 'https://www.playstation.com/en-sg/';
  const START_PENDING_KEY = 'psn_start_pending';
  const getStartPending = () => { try { return JSON.parse(GM_getValue(START_PENDING_KEY, 'null')); } catch { return null; } };
  const setStartPending = (o) => GM_setValue(START_PENDING_KEY, JSON.stringify(o));
  const clearStartPending = () => GM_setValue(START_PENDING_KEY, 'null');

  // Ask which country to register (numbered picker, like the Nintendo flow).
  // Flags shown next to each country (purely cosmetic; unknowns show a globe).
  const COUNTRY_FLAG = { 'Hong Kong': '🇭🇰', 'Indonesia': '🇮🇩', 'Japan': '🇯🇵' };

  // Styled in-page picker: a card with one big clickable button per country.
  // Click a country to proceed, Esc or Cancel to abort, 1-9 as shortcuts.
  function showCountryPicker(cb) {
    document.getElementById('psnrec-picker')?.remove();
    const done = (val) => { document.removeEventListener('keydown', onKey, true); ov.remove(); cb(val); };

    const ov = document.createElement('div');
    ov.id = 'psnrec-picker';
    ov.style.cssText = 'position:fixed;inset:0;z-index:2147483647;background:rgba(6,8,15,.72);backdrop-filter:blur(4px);display:flex;align-items:center;justify-content:center;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,sans-serif;';
    ov.addEventListener('click', (e) => { if (e.target === ov) done(null); });

    const card = document.createElement('div');
    card.style.cssText = 'width:min(380px,92vw);background:#12151f;border:1px solid #262b3a;border-radius:18px;padding:22px 20px 18px;box-shadow:0 24px 60px rgba(0,0,0,.55);color:#f3f5fb;';
    card.innerHTML =
      '<div style="font-size:12px;letter-spacing:.14em;text-transform:uppercase;color:#c9a227;font-weight:700;">PSN · Start registration</div>' +
      '<div style="font-size:20px;font-weight:700;margin:6px 0 16px;">Pick a country</div>';

    COUNTRIES.forEach((c, i) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.innerHTML = '<span style="font-size:22px;line-height:1;">' + (COUNTRY_FLAG[c] || '🌐') + '</span>' +
        '<span style="flex:1;text-align:left;font-size:16px;font-weight:600;">' + c + '</span>' +
        '<span style="font-size:12px;color:#7a8299;">' + (i + 1) + '</span>';
      b.style.cssText = 'width:100%;display:flex;align-items:center;gap:12px;margin:8px 0;padding:14px 16px;border-radius:12px;border:1px solid #2a3042;background:#1a1f2e;color:#f3f5fb;cursor:pointer;transition:all .12s;';
      b.onmouseenter = () => { b.style.background = '#232a3d'; b.style.borderColor = '#c9a227'; };
      b.onmouseleave = () => { b.style.background = '#1a1f2e'; b.style.borderColor = '#2a3042'; };
      b.onclick = () => done(c);
      card.appendChild(b);
    });

    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.style.cssText = 'width:100%;margin-top:10px;padding:11px;border-radius:10px;border:none;background:transparent;color:#8a90a3;font-size:14px;cursor:pointer;';
    cancel.onclick = () => done(null);
    card.appendChild(cancel);

    function onKey(e) {
      if (e.key === 'Escape') { e.preventDefault(); done(null); return; }
      const n = parseInt(e.key, 10);
      if (n >= 1 && n <= COUNTRIES.length) { e.preventDefault(); done(COUNTRIES[n - 1]); }
    }
    document.addEventListener('keydown', onKey, true);

    ov.appendChild(card);
    document.body.appendChild(ov);
  }

  function startRegistration() {
    showCountryPicker((country) => {
      if (!country) return;                           // cancelled
      GM_setValue(COUNTRY_PENDING_KEY, country);      // preselect it on the create form
      GM_setValue(CYCLE_COUNTRY_KEY, country);        // remember it for the email prefill step
      resetEmailSrvCache();                           // read the live sheet fresh for this run
      ensureEmailMax(emailPrefixFor(country));        // prefetch the number now, during the click-through
      setStartPending({ step: 'signin', ts: Date.now() });
      notify('Starting registration for ' + country + '…');
      window.location.href = HOME_URL;
    });
  }

  const _txt = (e) => ((e.innerText || e.textContent || e.value || (e.getAttribute && e.getAttribute('aria-label')) || '') + '').replace(/\s+/g, ' ').trim();
  const _vis = (e) => { if (!e || !e.getClientRects || !e.getClientRects().length) return false; const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  function findClickable(re) {
    const els = [...document.querySelectorAll('a, button, [role="button"], input[type="submit"], input[type="button"]')];
    return els.find(e => _vis(e) && re.test(_txt(e)));
  }
  function waitAndClick(re, done, tries) {
    tries = tries || 0;
    const el = findClickable(re);
    if (el) { (el.closest('a, button, [role="button"]') || el).click(); if (done) done(true); return; }
    if (tries > 40) { if (done) done(false); return; }   // ~12s
    setTimeout(() => waitAndClick(re, done, tries + 1), 300);
  }
  const CREATE_RE = /create\s*(an|a|new)?\s*account|new to playstation|sign\s*up/i;
  function runStartFlow() {
    const pend = getStartPending();
    if (!pend) return;
    if (Date.now() - pend.ts > 120000) { clearStartPending(); return; }
    const onPS = /(^|\.)playstation\.com$/i.test(location.hostname);
    if (pend.step === 'signin' && onPS) {
      waitAndClick(/^(sign ?in|log ?in)$/i, () => {
        setStartPending({ step: 'create', ts: Date.now() });
        waitAndClick(CREATE_RE, () => clearStartPending());   // overlay case (same page)
      });
    } else if (pend.step === 'create') {
      waitAndClick(CREATE_RE, () => clearStartPending());      // after navigation to sign-in page
    }
  }
  function setStartUrl() {
    const u = prompt('PSN sign-in / create-account URL to open on Start:', GM_getValue(START_URL_KEY, DEFAULT_START));
    if (u != null) { GM_setValue(START_URL_KEY, u.trim()); notify('Start URL saved.'); }
  }
  function setSheetPrompt() {
    const url = prompt('Paste your Google Apps Script Web App URL (ends with /exec):', GM_getValue(SHEETS_URL_KEY, ''));
    if (url == null) return;
    const secret = prompt('Enter the SECRET you set inside the Apps Script:', GM_getValue(SHEETS_SECRET_KEY, ''));
    if (secret == null) return;
    GM_setValue(SHEETS_URL_KEY, url.trim());
    GM_setValue(SHEETS_SECRET_KEY, secret.trim());
    notify('Google Sheet connected. Running an initial sync...');
    syncAll(true);
  }

  // --------------------------- WIRING -------------------------------------
  runStartFlow();   // handle the Start-registration click-through on any page
  GM_registerMenuCommand('▶️ Start registration', startRegistration);
  GM_registerMenuCommand('☁️ Set Google Sheet', setSheetPrompt);
  GM_registerMenuCommand('☁️ Sync now', () => syncAll(true));
  GM_registerMenuCommand('⬇️ Export to CSV', exportCSV);
  GM_registerMenuCommand('🔎 Show live capture', showLive);
  GM_registerMenuCommand('🐞 Toggle debug logging', toggleDebug);

  flushQueue();
  setInterval(flushQueue, 30000);

  if (onSuccessPage()) {
    commitOnSuccess();   // reached my.account.sony.com -> account created -> commit
    console.log('[PSN Recorder] v2.1 — account-created page; committed pending account.');
  } else {
    let t;
    const schedule = () => { clearTimeout(t); t = setTimeout(tick, 400); };
    document.addEventListener('input', schedule, true);
    document.addEventListener('change', schedule, true);
    setInterval(tick, TICK_MS);
    console.log('[PSN Recorder] v2.1 active — menu via the Tampermonkey icon.');
  }


})();
