// ==UserScript==
// @name         Nintendo Account Register Autofill
// @namespace    https://accounts.nintendo.com/
// @version      6.7.0
// @description  Fills the Nintendo Account registration form. Preset + randomly generated values, Gmail OTP auto-fill, on-disk log, and Google Sheets cloud sync. Controls live in the Tampermonkey menu (no on-page panel).
// @author       you
// @downloadURL  https://imbbloh.github.io/acc/nintendo-autofill.user.js
// @updateURL    https://imbbloh.github.io/acc/nintendo-autofill.user.js
// @match        https://accounts.nintendo.com/*
// @match        https://*.nintendo.com/*
// @match        https://mail.google.com/*
// @run-at       document-idle
// @grant        GM_setValue
// @grant        GM_getValue
// @grant        GM_setClipboard
// @grant        GM_download
// @grant        GM_xmlhttpRequest
// @grant        GM_registerMenuCommand
// @connect      script.google.com
// @connect      script.googleusercontent.com
// @connect      googleusercontent.com
// @connect      mail.google.com
// ==/UserScript==

(function () {
  'use strict';

  /* ============================================================
   * CONFIG  —  edit this block only
   * ------------------------------------------------------------
   * For any field, put the value you want, OR the string 'RANDOM'
   * to have the script generate a valid value for you.
   * ============================================================ */
  const CONFIG = {
    nickname: 'imbb****',          // each '*' becomes a random char. 'RANDOM' = fully generated
    email:    'imbblohgaming@gmail.com', // base address; +1, +2, +3… is appended each fill (see EMAIL_PLUS_MODE)
    password: 'RANDOM',            // >= 8 chars. 'RANDOM' = strong generated pw
                                   //   (confirm-password field is auto-matched to it)
    country:  'Japan',             // dropdown, match by visible name
    gender:   'Male',              // 'Male' | 'Female' | 'Prefer not to say'
    birthday: 'RANDOM',            // 'YYYY-MM-DD' or 'RANDOM' (year 1998, random month/day)
  };

  // Gmail ignores anything after a "+" in the address, but Nintendo treats each
  // "+N" variant as a NEW address. This appends an ASCENDING number to the part
  // before "@" every fill — imbblohgaming+1@, imbblohgaming+2@, … — so each
  // registration is unique yet still lands in the same inbox. The counter is
  // remembered per base email and keeps climbing across cycles and reloads.
  const EMAIL_PLUS_MODE = true;

  // Tick the two consent checkboxes (Terms of Use + Privacy Policy) on fill.
  const CHECK_CONSENT = true;

  // Page-flow automation AFTER submit:
  //   • "Nintendo Account Created" page  -> click OK
  //   • /portal                          -> click Sign Out, then confirm Sign Out
  // The OTP page (/register/pincode) is always left alone for you to key in the code.
  const AUTO_FLOW = true;

  // Countries offered in the floating panel's dropdown. First one is the default.
  // Names must match the page exactly. CONFIG.country is used as the default if listed.
  const COUNTRY_OPTIONS = ['Japan', 'Australia', 'Hong Kong', 'United States', 'Canada', 'Mexico', 'Brazil'];

  // Flag emoji shown beside each country in the dropdown and the Start picker.
  const FLAGS = {
    'Japan': '🇯🇵', 'Australia': '🇦🇺', 'Hong Kong': '🇭🇰', 'United States': '🇺🇸',
    'Canada': '🇨🇦', 'Mexico': '🇲🇽', 'Brazil': '🇧🇷',
  };
  const flagOf = (c) => (FLAGS[c] ? FLAGS[c] + '  ' : '') + c;

  // Where the "Start" button sends you to begin a fresh registration.
  const REGISTER_URL = 'https://accounts.nintendo.com/register?post_register_redirect_uri=https%3A%2F%2Faccounts.nintendo.com%2Fportal';

  // Key holding a "pending auto-run" instruction that survives the Start navigation.
  const PENDING_KEY = 'na_pending';

  // Birth year used when birthday is 'RANDOM'. Both the same = year is fixed.
  const BIRTH_YEAR_MAX = 1998; // year always 1998; month/day are random
  const BIRTH_YEAR_MIN = 1998;

  // If you'd like the generated password printed to the console so you can
  // save it, leave this true.
  const LOG_GENERATED = true;
  /* ===================== end of CONFIG ===================== */


  /* ---------- generators ---------- */
  const rand = (n) => Math.floor(Math.random() * n);
  const pick = (arr) => arr[rand(arr.length)];

  function genNickname() {
    const names = ['Star', 'Luna', 'Kip', 'Nova', 'Fox', 'Echo', 'Zed', 'Milo', 'Rex', 'Sky'];
    let n = pick(names) + rand(1000);
    return n.slice(0, 10);
  }

  // Expand a pattern where each '*' -> random lowercase letter or digit.
  function expandPattern(pat) {
    const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
    return pat.replace(/\*/g, () => chars[rand(chars.length)]).slice(0, 10);
  }

  /* ---------- ascending +N email ---------- */
  const EMAIL_SEQ_KEY = 'na_email_seq';
  function getSeqMap() {
    let m = null;
    try { if (hasGM(GM_getValue)) m = GM_getValue(EMAIL_SEQ_KEY, null); } catch (e) {}
    if (m == null) { try { m = JSON.parse(localStorage.getItem(EMAIL_SEQ_KEY) || 'null'); } catch (e) {} }
    return (m && typeof m === 'object') ? m : {};
  }
  function setSeqMap(m) {
    try { if (hasGM(GM_setValue)) { GM_setValue(EMAIL_SEQ_KEY, m); return; } } catch (e) {}
    try { localStorage.setItem(EMAIL_SEQ_KEY, JSON.stringify(m)); } catch (e) {}
  }
  // Next ascending number for this base email (per-base counter, persisted).
  function nextEmailN(baseKey) {
    const m = getSeqMap();
    const n = (parseInt(m[baseKey], 10) || 0) + 1;
    m[baseKey] = n;
    setSeqMap(m);
    return n;
  }
  // Build base + "+N" before the @, e.g. imbblohgaming+1@gmail.com (ascending).
  function genPlusEmail(base) {
    const at = base.indexOf('@');
    if (at < 0) return base;
    let local = base.slice(0, at);
    const domain = base.slice(at); // includes '@'
    const plus = local.indexOf('+');
    if (plus >= 0) local = local.slice(0, plus); // drop any existing +suffix
    const n = nextEmailN(local + domain);
    return local + '+' + n + domain;
  }

  function genPassword() {
    const U = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
    const L = 'abcdefghijkmnpqrstuvwxyz';
    const D = '23456789';
    const S = '!@#$%^&*';
    const all = U + L + D + S;
    let p = pick(U) + pick(L) + pick(D) + pick(S);
    while (p.length < 8) p += all[rand(all.length)];
    // shuffle
    return p.split('').sort(() => Math.random() - 0.5).join('');
  }

  function genBirthday() {
    // born BIRTH_YEAR_MIN..BIRTH_YEAR_MAX (i.e. 1998 or older), random month/day
    const year = BIRTH_YEAR_MIN + rand(BIRTH_YEAR_MAX - BIRTH_YEAR_MIN + 1);
    const month = 1 + rand(12);
    const day = 1 + rand(28); // 28 keeps every month valid
    return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  }

  /* ---------- setters (React-friendly) ---------- */
  function setInput(el, value) {
    if (!el) return false;
    const proto = el.tagName === 'TEXTAREA'
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(proto, 'value').set;
    setter.call(el, value);
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    el.dispatchEvent(new Event('blur', { bubbles: true }));
    return true;
  }

  function setSelectByValue(el, value) {
    if (!el) return false;
    const setter = Object.getOwnPropertyDescriptor(window.HTMLSelectElement.prototype, 'value').set;
    setter.call(el, String(value));
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    return el.value === String(value);
  }

  function checkBox(el) {
    if (!el) return false;
    if (!el.checked) el.click(); // click fires React's onChange; only if not already ticked
    return el.checked;
  }

  function setSelectByText(el, text) {
    if (!el) return false;
    const opt = [...el.options].find(
      (o) => o.text.trim().toLowerCase() === String(text).trim().toLowerCase()
    );
    if (!opt) {
      console.warn(`[NA autofill] no option "${text}" in`, el.name || el.id);
      return false;
    }
    return setSelectByValue(el, opt.value);
  }

  /* ---------- the fill routine ---------- */
  function formPresent() {
    return !!document.querySelector('input[name="email"], #email');
  }

  function fill(opts) {
    opts = opts || {};
    const q = (sel) => document.querySelector(sel);
    if (!formPresent()) { toast('No register form on this page'); return; }

    // resolve RANDOM / pattern values (base email & password come from Settings)
    const S = getSettings();
    const nickname = CONFIG.nickname === 'RANDOM'
      ? genNickname()
      : (CONFIG.nickname.includes('*') ? expandPattern(CONFIG.nickname) : CONFIG.nickname);
    const baseEmail = (S.email || CONFIG.email).trim();
    const email = EMAIL_PLUS_MODE ? genPlusEmail(baseEmail) : baseEmail;
    const password = S.pwMode === 'fixed' ? (S.fixedPw || 'a123456789') : genPassword();
    const birthday = CONFIG.birthday === 'RANDOM' ? genBirthday() : CONFIG.birthday;
    const [by, bm, bd] = birthday.split('-').map((x) => String(parseInt(x, 10)));

    // --- text fields ---
    setInput(q('input[name="nickname"]'), nickname);
    setInput(q('input[name="email"], #email'), email);
    setInput(q('input[name="subject_password"]'), password);
    setInput(q('input[name="subject_password_for_confirmation"]'), password);

    // --- dropdowns ---
    setSelectByValue(q('#birth-year-field, select[name="birth_year"]'), by);
    setSelectByValue(q('#birth-month-field, select[name="birth_month"]'), bm);
    setSelectByValue(q('#birth-day-field, select[name="birth_day"]'), bd);
    const country = opts.country || CONFIG.country;
    setSelectByText(q('#register-form_pc_select_0, select[name="gender"]'), CONFIG.gender);
    setSelectByText(q('#country-field, select[name="country_id"]'), country);

    // --- consent checkboxes ---
    if (CHECK_CONSENT) {
      checkBox(q('#form-terms_consented, input[id*="terms_consented"]'));
      checkBox(q('#form-policy_consented, input[id*="policy_consented"]'));
    }

    const record = {
      ts: new Date().toISOString(),
      nickname,
      date_of_birth: birthday,
      email,
      password,
      gender: CONFIG.gender,
      country: country,
    };
    if (LOG_GENERATED) console.log('[NA autofill] filled with:', record);

    logRecord(record);                 // permanent record in Tampermonkey storage
    if (AUTOSAVE_EACH) saveRecordFile(record); // one file per account, on disk
    updatePanel(record);               // show + enable copy buttons

    // scroll to the bottom so the Submit button is in view
    setTimeout(() => {
      window.scrollTo({ top: document.body.scrollHeight, behavior: 'smooth' });
    }, 150);

    // Snapshot the inbox BEFORE this account's email is sent (Atom-feed id +
    // DOM-bridge code), then submit, so the OTP page can tell the new code apart.
    captureOtpBaseline(() => { if (opts.submit) clickSubmit(); });
  }

  /* ---------- submit ---------- */
  function findSubmit() {
    // Scope to the form that actually contains the email field, so we never pick
    // a social/federation button ("Create with a Google account", etc.).
    const emailEl = document.querySelector('input[name="email"], #email');
    const scope = (emailEl && emailEl.form) || document;
    const vis = (e) => { const r = e.getClientRects && e.getClientRects(); if (!r || !r.length) return false; const b = e.getBoundingClientRect(); return b.width > 0 && b.height > 0; };
    const txt = (e) => ((e.innerText || e.value || '') + ' ' + ((e.getAttribute && e.getAttribute('aria-label')) || '')).trim();
    const BAD = /google|apple|facebook|twitter|\bx\b|discord|nintendo account|sign\s*in|log\s*in|cancel|back|edit/i;
    const GOOD = /^(submit|create account|register|次へ|登録|送信|確認)$/i;

    const cands = [...scope.querySelectorAll('button, input[type="submit"]')].filter(vis);
    // 1) exact submit-like text, and NOT a social/other button
    let b = cands.find((e) => GOOD.test(txt(e)) && !BAD.test(txt(e)));
    if (b) return b;
    // 2) a type=submit that isn't a social/federation/cancel button
    b = cands.find((e) => (e.type === 'submit' || e.getAttribute('type') === 'submit') && !BAD.test(txt(e)));
    return b || null;
  }

  function clickSubmit() {
    let tries = 0;
    const iv = setInterval(() => {
      const b = findSubmit();
      if (b && !b.disabled && b.getAttribute('aria-disabled') !== 'true') {
        b.click();
        clearInterval(iv);
        toast('Submitting…');
      } else if (++tries > 25) { // ~7.5s
        clearInterval(iv);
        toast('Submit button not ready — click it manually');
      }
    }, 300);
  }

  /* ---------- page-flow automation (after submit) ---------- */
  function clickables(root) {
    return [...(root || document).querySelectorAll(
      'button, a, [role="button"], [role="menuitem"], input[type="submit"], input[type="button"]'
    )];
  }
  function isVisible(e) {
    if (!e || !e.getClientRects || !e.getClientRects().length) return false;
    const r = e.getBoundingClientRect();
    return r.width > 0 && r.height > 0; // works for position:fixed too (offsetParent does not)
  }
  const visText = (e) => (e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim();
  const allText = (e) => (visText(e) + ' ' +
    ((e.getAttribute && e.getAttribute('aria-label')) || '') + ' ' +
    (e.title || '') + ' ' + (e.value || '')).replace(/\s+/g, ' ').trim();

  function findClickable(re, opts) {
    opts = opts || {};
    const read = opts.attr ? allText : visText;
    return clickables(opts.root).find((e) => {
      if (opts.exclude && e === opts.exclude) return false;
      if (!isVisible(e)) return false;
      return re.test(read(e));
    });
  }
  // Poll for a clickable matching `re`, click it, optionally run `then(el)` after.
  function waitClick(re, label, opts) {
    opts = opts || {};
    let tries = 0;
    const iv = setInterval(() => {
      const el = findClickable(re, opts);
      if (el) {
        el.click();
        clearInterval(iv);
        if (label) toast(label);
        if (opts.then) setTimeout(() => opts.then(el), 500);
      } else if (++tries > (opts.maxTries || 30)) {
        clearInterval(iv);
        if (opts.onTimeout) opts.onTimeout();
      }
    }, 300);
  }

  // Logs every visible clickable (text / aria-label / title / href) to the console,
  // so if "Sign out" can't be found we can see exactly what the page offers.
  function dumpClickables() {
    const list = clickables().filter(isVisible).map((e) => ({
      tag: e.tagName.toLowerCase(),
      text: visText(e).slice(0, 50),
      aria: (e.getAttribute && e.getAttribute('aria-label')) || '',
      title: e.title || '',
      href: (e.getAttribute && e.getAttribute('href')) || '',
    })).filter((o) => o.text || o.aria || o.title);
    console.log('%c[NA autofill] clickable candidates on this page:', 'color:#e60012;font-weight:bold', list);
    return list;
  }

  const SIGNOUT_RE = /(sign|log)\s*-?\s*(out|off)|ログアウト|サインアウト/i;
  const VERIFY_RE = /^ok$|verify|confirm|次へ|送信|確認|submit/i;

  // Open the top-right profile menu so the "Sign out" item appears.
  function openProfileMenu() {
    const inHeaderRight = (e) => {
      if (!isVisible(e)) return false;
      const r = e.getBoundingClientRect();
      return r.top < 120 && r.right > window.innerWidth - 500;
    };
    const notLogo = (e) =>
      !/nintendo home|corplogo|logo/i.test(((e.getAttribute && e.getAttribute('aria-label')) || '') + ' ' + (e.className || ''));
    let cands = [...document.querySelectorAll('[aria-haspopup], [aria-expanded], button, a, [role="button"]')]
      .filter((e) => inHeaderRight(e) && notLogo(e));
    const withPopup = cands.filter((e) => e.getAttribute('aria-haspopup') || e.getAttribute('aria-expanded') !== null);
    const list = (withPopup.length ? withPopup : cands)
      .sort((a, b) => b.getBoundingClientRect().right - a.getBoundingClientRect().right);
    if (list[0]) { list[0].click(); return true; }
    return false;
  }

  // The dedicated "Sign out" confirmation page (red Sign out + Cancel + "sign back in" text).
  function isSignoutConfirmPage() {
    const bt = document.body.innerText || '';
    return !!findClickable(SIGNOUT_RE, { attr: true }) &&
           !!findClickable(/^cancel$/i, {}) &&
           /sign back in|sign-?in id|verify your e-?mail/i.test(bt);
  }

  // The signed-out login page (shown after a successful sign-out).
  function isSignedOutPage() {
    return /\/login/i.test(location.pathname) ||
           /sign\s*in\s*with\s*a\s*password/i.test(document.body.innerText || '');
  }

  // Portal: click the profile icon, then the dropdown "Sign out" (which navigates to
  // the confirmation page — the red "Sign out" there is handled on the next page load).
  // Broad "Sign out" clicker: matches ANY visible element whose exact text is
  // "Sign out" (dropdown items are often plain <div>/<li>, not button/a/role),
  // then clicks it (or its nearest clickable ancestor).
  function clickSignout() {
    const re = /^sign\s*-?\s*out$/i;
    const all = [...document.querySelectorAll('button, a, [role="button"], [role="menuitem"], li, div, span, p')];
    const matches = all.filter((e) => isVisible(e) &&
      re.test((e.innerText || e.textContent || '').replace(/\s+/g, ' ').trim()));
    if (!matches.length) return false;
    // leaf-most match (avoid clicking a big wrapper that merely contains the item)
    const leaf = matches.filter((e) => !matches.some((o) => o !== e && e.contains(o)));
    const target = leaf[0] || matches[0];
    (target.closest('button, a, [role="button"], [role="menuitem"]') || target).click();
    return true;
  }
  function waitSignout(label, maxTries, onTimeout) {
    let tries = 0;
    const iv = setInterval(() => {
      if (clickSignout()) { clearInterval(iv); if (label) toast(label); }
      else if (++tries > (maxTries || 16)) { clearInterval(iv); if (onTimeout) onTimeout(); }
    }, 300);
  }

  function doPortalSignOut() {
    if (clickSignout()) { toast('Signing out…'); return; } // already visible
    if (openProfileMenu()) {
      setTimeout(() => {
        waitSignout('Signing out…', 16,
          () => { dumpClickables(); toast('Sign out not found after opening menu — see console (F12)'); });
      }, 700);
    } else {
      dumpClickables();
      toast('Profile menu not found — see console (F12)');
    }
  }

  /* ---------- OTP (pincode) page: you type the code, script clicks Verify ---------- */
  function otpLike(i) {
    const t = (i.type || '').toLowerCase();
    if (['hidden', 'checkbox', 'radio', 'submit', 'button', 'password'].includes(t)) return false;
    if (!isVisible(i)) return false;
    const im = (i.getAttribute('inputmode') || '').toLowerCase();
    const ac = (i.getAttribute('autocomplete') || '').toLowerCase();
    const ml = i.maxLength;
    const meta = ((i.name || '') + ' ' + (i.id || '') + ' ' + (i.getAttribute('placeholder') || '')).toLowerCase();
    return im === 'numeric' || ac.includes('one-time-code') || (ml > 0 && ml <= 6) || /pin|code|otp/.test(meta);
  }
  // Type the code into the OTP field(s): one combined input, or per-digit boxes.
  function fillOtp(inputs, code) {
    code = String(code);
    if (inputs.length === 1) return setInput(inputs[0], code);
    if (inputs.length >= code.length) {
      for (let i = 0; i < code.length; i++) setInput(inputs[i], code[i]);
      return true;
    }
    return setInput(inputs[0], code);
  }
  function clickVerify() {
    const v = findClickable(VERIFY_RE, { attr: true }) ||
              document.querySelector('form button[type="submit"], button[type="submit"]');
    if (v && !v.disabled && v.getAttribute('aria-disabled') !== 'true') { v.click(); return true; }
    return false;
  }

  function watchPincode() {
    const S = getSettings();
    const autoOtp = S.autoOtp !== false; // default on
    // baseline = the code Gmail already had BEFORE this submission's email arrives,
    // so we only use a genuinely new code (ignoring any older Nintendo email).
    const baseline = getOtpBaseline();   // DOM-bridge fallback baseline (code)
    const baseId = getOtpBaseId();       // Atom-feed baseline (message id)
    let done = false, tries = 0, verifying = false, feedBusy = false, warnedInbox = false;
    if (autoOtp) toast('Waiting for OTP email…');
    setAwaitingOtp(true);

    const useCode = (code, srcLabel) => {
      if (done || verifying) return;
      const inputs = [...document.querySelectorAll('input')].filter(otpLike);
      if (!inputs.length) return;
      fillOtp(inputs, code);
      markOtpConsumed(code);
      verifying = true;
      toast('OTP ' + code + ' auto-filled (' + srcLabel + ')');
      let vt = 0;
      const vi = setInterval(() => {
        if (clickVerify()) { clearInterval(vi); done = true; clearInterval(iv); setAwaitingOtp(false); toast('Verifying…'); }
        else if (++vt > 20) { clearInterval(vi); verifying = false; }
      }, 300);
    };

    const iv = setInterval(() => {
      if (done || !/\/register\/pincode/i.test(location.pathname)) { setAwaitingOtp(false); clearInterval(iv); return; }
      setAwaitingOtp(true); // keep the refresh window alive during long waits
      const inputs = [...document.querySelectorAll('input')].filter(otpLike);

      // Pull the OTP for THIS account (matched by its Nickname) from three
      // independent sources, so no single failure (cookies, throttling) blocks it.
      if (autoOtp && !verifying && inputs.length) {
        const wantNick = ((getLog().slice(-1)[0] || {}).nickname || '').toLowerCase();
        const useFrom = (entries, srcName) => {
          if (!entries || !entries.length || verifying || done) return false;
          let hit = wantNick ? entries.find((e) => e.nickname && e.nickname.toLowerCase() === wantNick && !otpConsumed(e.code)) : null;
          // No nickname to go on: accept only mail NEWER than the pre-submit
          // snapshot (feed is newest-first), never another account's code.
          if (!hit && baseId) {
            const cut = entries.findIndex((e) => e.id === baseId);
            hit = (cut > 0 ? entries.slice(0, cut) : []).find((e) => (!wantNick || !e.nickname) && !otpConsumed(e.code));
          }
          if (hit) { useCode(hit.code, srcName); return true; }
          return false;
        };
        // (a) bridge populated by the Gmail tab's feed fetch (cookie-reliable)
        if (useFrom(getFeedBridge(), 'bridge')) return;
        // (b) direct feed fetch from this (foreground) tab (fast when cookies carry)
        if (!feedBusy) {
          feedBusy = true;
          fetchFeedEntries((entries) => {
            feedBusy = false;
            console.log('[NA autofill] OTP wait: direct-feed=' + (entries ? entries.length : 'null') +
                        ' bridge=' + ((getFeedBridge() || []).length) + ' wantNick=' + wantNick);
            useFrom(entries, 'feed');
            if (inboxProblem && !warnedInbox) { warnedInbox = true; toast(inboxProblem); console.warn('[NA autofill] ' + inboxProblem); }
          });
        }
        // (c) legacy Gmail-tab DOM bridge
        const latest = getOtpLatest();
        if (latest && latest.code && latest.code !== baseline && !otpConsumed(latest.code)) { useCode(latest.code, 'tab'); return; }
      }

      // 3) manual fallback: you typed the digits yourself
      if (inputs.length && !verifying) {
        const digits = inputs.map((i) => (i.value || '').replace(/\D/g, '')).join('');
        const need = Math.max(4, inputs.length > 1 ? inputs.length : (inputs[0].maxLength > 0 ? inputs[0].maxLength : 4));
        if (digits.length >= need && clickVerify()) { done = true; clearInterval(iv); toast('Verifying…'); return; }
      }

      if (++tries > 360) { setAwaitingOtp(false); clearInterval(iv); } // ~6 min
    }, 1000);
  }

  // Email-preference page: keep "Don't receive" selected (the default).
  // Returns true only once that option is confirmed selected.
  function selectDontReceive() {
    const labelOf = (r) => {
      const l = (r.labels && r.labels[0]) || r.closest('label');
      if (l && (l.textContent || '').trim()) return l.textContent;
      // No label: climb while the wrapper still holds just this one radio.
      let el = r;
      while (el.parentElement && el.parentElement.querySelectorAll('input[type="radio"]').length === 1) el = el.parentElement;
      return el.textContent || '';
    };
    const r = [...document.querySelectorAll('input[type="radio"]')]
      .find((x) => /don['\u2018\u2019\u02BC]?t\s*receive|do not receive|受け取らない/i.test(labelOf(x)));
    if (!r) return false;
    if (!r.checked) r.click();
    return r.checked;
  }

  // Watches each page after submit and performs the automatic steps.
  function startFlowWatch() {
    if (!AUTO_FLOW) return;
    let lastUrl = null;
    let f = {};
    let launching = false; // guards the repeat hand-off within this page
    // Persistent monitor: the registration flow is a single-page app, so pages
    // change WITHOUT a full reload. Re-check on every URL change; each step fires
    // once per URL via the `f` flags.
    setInterval(() => {
      // --- Repeat continuation (checked FIRST, regardless of cycle timer) ---
      // When we reach the signed-out login page and a repeat is armed, start the
      // next cycle. Kept outside the cycle-active guard so a long OTP wait that
      // expired the cycle timer can't strand the run.
      if (isSignedOutPage() && !isSignoutConfirmPage()) {
        const r = getRepeat();
        if (r && r.left > 0 && !launching) {
          launching = true;
          endCycle();
          r.left -= 1; setRepeat(r);
          startCycle();
          setPending({ country: r.country, autostart: true, ts: Date.now() });
          toast('Next registration (' + (r.left + 1) + ' left)…');
          console.log('[NA autofill] signed out -> starting next cycle,', r.left, 'remaining after this');
          setTimeout(() => { window.location.href = REGISTER_URL; }, 900);
        } else if (r && r.left <= 0) {
          clearRepeat(); endCycle();
          console.log('[NA autofill] repeat run complete');
          toast('All registrations complete');
        }
        return;
      }

      // Only automate during an active registration cycle (started via "Start").
      // Otherwise do nothing, so you can browse your Nintendo account freely.
      if (!cycleActive()) return;

      const url = location.href;
      const path = location.pathname;
      const bt = document.body.innerText || '';
      if (url !== lastUrl) { lastUrl = url; f = {}; } // new page -> reset step flags

      // OTP page: you type the code; watchPincode clicks OK/Verify when complete.
      // Do NOT return here — the "Account has been created" view is shown at this
      // SAME URL afterwards (single-page app), so the OK check below must still run.
      if (/\/register\/pincode/i.test(path) && !f.otp) { f.otp = true; watchPincode(); }

      // Email Preference page -> keep "Don't receive" + click "Confirm & Register"
      // (shown for some countries, e.g. Brazil; written "E-mail" or "Email").
      if (/e-?mail\s*preference/i.test(bt)) {
        const regBtn = findClickable(/confirm.*register/i, { attr: true });
        if (regBtn && !f.pref) {
          f.pref = true;
          if (selectDontReceive()) {
            setTimeout(() => regBtn.click(), 200);
            toast('Confirming registration…');
          } else {
            toast('Could not select "Don\'t receive" — please finish this page yourself');
          }
        }
        return;
      }

      // Sign-out confirmation page -> click the red "Sign out".
      // (The cycle stays active until we actually land on the login page above,
      //  so a repeat run continues only AFTER sign-out truly completes.)
      if (isSignoutConfirmPage()) {
        if (!f.confirm) { f.confirm = true; waitClick(SIGNOUT_RE, 'Signing out…', { attr: true }); }
        return;
      }
      // "Your Nintendo Account has been created" -> OK (success: keep the login)
      if (findClickable(/^ok$/i, {}) && /\bcreated\b/i.test(bt)) {
        if (!f.ok) {
          f.ok = true;
          waitClick(/^ok$/i, 'Account created — confirmed');
          const rec = getLog().slice(-1)[0];
          if (rec) { markCreated(rec); appendCopyBuf(rec); refreshBox(); syncOne(rec); } // created -> Copy area + Google Sheet
        }
        return;
      }
      // Portal -> open profile menu, click Sign out (confirm handled next page)
      if (/\/portal/i.test(path)) {
        if (!f.signout) { f.signout = true; doPortalSignOut(); }
        return;
      }
    }, 700);
  }

  /* ============================================================
   * LOGGING  —  where the record of each generated account goes
   * ============================================================ */
  // Auto-save each account as its own file, into this subfolder of your
  // browser's Downloads folder (on a Mac: ~/Downloads/Nintendo-Accounts/).
  const DOWNLOAD_FOLDER = 'Nintendo-Accounts';
  const AUTOSAVE_EACH = false;  // no per-fill file download; use the "Export CSV" button instead
  const LOG_KEY = 'na_autofill_log';

  const hasGM = (fn) => typeof fn === 'function';

  function getLog() {
    try {
      if (hasGM(GM_getValue)) return GM_getValue(LOG_KEY, []);
    } catch (e) {}
    try { return JSON.parse(localStorage.getItem(LOG_KEY) || '[]'); } catch (e) { return []; }
  }
  function setLog(arr) {
    try { if (hasGM(GM_setValue)) { GM_setValue(LOG_KEY, arr); return; } } catch (e) {}
    try { localStorage.setItem(LOG_KEY, JSON.stringify(arr)); } catch (e) {}
  }
  function logRecord(rec) {
    const arr = getLog();
    arr.push(rec);
    setLog(arr);
  }
  // Mark the most recent logged account (by email) as actually CREATED — only
  // these are synced to the Google Sheet, so an OTP-stuck fill is never counted.
  function markCreated(rec) {
    if (!rec) return;
    const arr = getLog();
    for (let i = arr.length - 1; i >= 0; i--) {
      if (arr[i].email === rec.email) { arr[i].created = true; setLog(arr); break; }
    }
    rec.created = true;
  }

  /* ---------- Google Sheet sync (cloud backup of every account) ---------- */
  const SYNC_QUEUE_KEY = 'na_sync_queue';
  const canXhr = () => (typeof GM_xmlhttpRequest === 'function');
  function sheetCfg() { const s = getSettings(); return { url: (s.sheetUrl || '').trim(), secret: (s.sheetSecret || '').trim() }; }
  function sheetConfigured() { return !!sheetCfg().url; }
  function loadSyncQueue() {
    try { if (hasGM(GM_getValue)) { const q = GM_getValue(SYNC_QUEUE_KEY, null); if (Array.isArray(q)) return q; } } catch (e) {}
    try { return JSON.parse(localStorage.getItem(SYNC_QUEUE_KEY) || '[]'); } catch (e) { return []; }
  }
  function saveSyncQueue(q) {
    try { if (hasGM(GM_setValue)) { GM_setValue(SYNC_QUEUE_KEY, q); return; } } catch (e) {}
    try { localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(q)); } catch (e) {}
  }
  function queueRecord(rec) {
    if (!rec || !rec.email) return;
    const q = loadSyncQueue().filter((x) => x.email !== rec.email);
    q.push(rec); saveSyncQueue(q);
  }
  // cb(ok, reason) - reason is a short explanation when ok is false.
  function postRecords(records, cb) {
    const { url, secret } = sheetCfg();
    if (!url || !canXhr()) { cb && cb(false, 'no Google Sheet URL in Settings on this device'); return; }
    try {
      GM_xmlhttpRequest({
        method: 'POST', url: url, timeout: 20000,
        anonymous: true,   // no Google cookies, else a second signed-in account gets "Page Not Found"
        headers: { 'Content-Type': 'application/json' },
        data: JSON.stringify({ secret: secret, accounts: records }),
        onload: (res) => {
          let j = null; try { j = JSON.parse(res.responseText); } catch (e) {}
          if (j && j.ok === true) { cb && cb(true); return; }
          cb && cb(false, j ? (j.error || 'sheet refused it') : 'the Sheet URL did not answer properly (check it in Settings)');
        },
        onerror: () => cb && cb(false, 'could not connect'),
        ontimeout: () => cb && cb(false, 'timed out'),
      });
    } catch (e) { cb && cb(false, 'could not connect'); }
  }
  // Drop only what was sent, so an account queued meanwhile is never lost.
  function unqueue(sent) {
    const done = new Set(sent.map((r) => r.email));
    saveSyncQueue(loadSyncQueue().filter((r) => !done.has(r.email)));
  }
  function syncOne(rec) {
    if (!rec || !rec.email) return;
    queueRecord(rec);   // saved first: survives failures, reloads and a missing URL
    postRecords([rec], (ok, why) => {
      if (ok) { unqueue([rec]); toast('Saved to Google Sheet (' + (rec.country || 'Unknown') + ')'); flushSyncQueue(); }
      else { toast('NOT in Google Sheet yet: ' + why); console.warn('[NA autofill] sheet sync failed:', why); }
    });
  }
  let flushBusy = false;
  function flushSyncQueue() {
    if (!sheetConfigured() || flushBusy) return;
    const q = loadSyncQueue(); if (!q.length) return;
    flushBusy = true;
    postRecords(q, (ok, why) => {
      flushBusy = false;
      if (ok) { unqueue(q); toast('Saved ' + q.length + ' waiting account(s) to Google Sheet'); }
      else console.warn('[NA autofill] ' + q.length + ' account(s) still waiting to sync:', why);
    });
  }
  function syncAll() {
    if (!sheetConfigured()) { toast('Set the Google Sheet URL in Settings first'); return; }
    const rows = getLog().filter((r) => r.created); if (!rows.length) { toast('No created accounts to sync yet'); return; }
    postRecords(rows, (ok, why) => {
      if (ok) { unqueue(rows); toast('Synced ' + rows.length + ' account(s) to Google Sheet'); }
      else toast('Sync failed: ' + why);
    });
  }

  /* ---------- pending auto-run state (survives the Start navigation) ---------- */
  function getPending() {
    try { if (hasGM(GM_getValue)) return GM_getValue(PENDING_KEY, null); } catch (e) {}
    try { return JSON.parse(sessionStorage.getItem(PENDING_KEY) || 'null'); } catch (e) { return null; }
  }
  function setPending(obj) {
    try { if (hasGM(GM_setValue)) { GM_setValue(PENDING_KEY, obj); return; } } catch (e) {}
    try { sessionStorage.setItem(PENDING_KEY, JSON.stringify(obj)); } catch (e) {}
  }
  function clearPending() {
    try { if (hasGM(GM_setValue)) { GM_setValue(PENDING_KEY, null); } } catch (e) {}
    try { sessionStorage.removeItem(PENDING_KEY); } catch (e) {}
  }

  /* ---------- cycle gate ----------
   * The post-submit automation (OTP Verify, OK, Sign out) runs ONLY while a
   * registration cycle is active — i.e. after you click Start. It's stored in
   * sessionStorage so it is scoped to THIS tab and gone when the tab closes, and
   * it expires after 30 min. This lets you browse your Nintendo account normally
   * (no auto sign-out) whenever you haven't started a registration.
   */
  const CYCLE_KEY = 'na_cycle';
  const CYCLE_MAX_MS = 60 * 60 * 1000; // 60 min — long enough for slow OTP emails
  function startCycle() { try { sessionStorage.setItem(CYCLE_KEY, String(Date.now())); } catch (e) {} }
  function endCycle() { try { sessionStorage.removeItem(CYCLE_KEY); } catch (e) {} }
  function cycleActive() {
    try { const t = +sessionStorage.getItem(CYCLE_KEY) || 0; return !!t && (Date.now() - t < CYCLE_MAX_MS); }
    catch (e) { return false; }
  }

  /* ---------- repeat: auto-start the next cycle N times (tab-scoped) ----------
   * You still type each OTP manually; after a cycle completes (sign-out done),
   * the next registration starts automatically until the chosen count is reached.
   */
  const REPEAT_KEY = 'na_repeat';
  function getRepeat() {
    try { const o = JSON.parse(sessionStorage.getItem(REPEAT_KEY) || 'null');
      if (o && o.ts && (Date.now() - o.ts < 60 * 60 * 1000)) return o; } catch (e) {}
    return null;
  }
  function setRepeat(o) { try { o.ts = Date.now(); sessionStorage.setItem(REPEAT_KEY, JSON.stringify(o)); } catch (e) {} }
  function clearRepeat() { try { sessionStorage.removeItem(REPEAT_KEY); } catch (e) {} }

  /* ---------- user settings (base email + password mode) ---------- */
  const SETTINGS_KEY = 'na_settings';
  function settingsDefaults() {
    return { email: CONFIG.email, pwMode: 'random', fixedPw: 'a123456789', repeat: 1, autoOtp: true, sheetUrl: '', sheetSecret: '' };
  }
  function getSettings() {
    let s = null;
    try { if (hasGM(GM_getValue)) s = GM_getValue(SETTINGS_KEY, null); } catch (e) {}
    if (s == null) { try { s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || 'null'); } catch (e) {} }
    return Object.assign(settingsDefaults(), s || {});
  }
  function saveSettings(s) {
    try { if (hasGM(GM_setValue)) { GM_setValue(SETTINGS_KEY, s); return; } } catch (e) {}
    try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch (e) {}
  }

  /* ---------- copy buffer: successfully-created accounts, kept until "Copy" ----------
   * Each account that reaches the "Account has been created" step is appended here
   * and persists (across cycles, reloads and tabs) until you click Copy, which copies
   * them all at once and then clears the buffer.
   */
  const COPYBUF_KEY = 'na_copybuf';
  function getCopyBuf() {
    let b = null;
    try { if (hasGM(GM_getValue)) b = GM_getValue(COPYBUF_KEY, null); } catch (e) {}
    if (b == null) { try { b = JSON.parse(localStorage.getItem(COPYBUF_KEY) || 'null'); } catch (e) {} }
    return Array.isArray(b) ? b : [];
  }
  function setCopyBuf(b) {
    try { if (hasGM(GM_setValue)) { GM_setValue(COPYBUF_KEY, b); return; } } catch (e) {}
    try { localStorage.setItem(COPYBUF_KEY, JSON.stringify(b)); } catch (e) {}
  }
  function appendCopyBuf(rec) {
    const b = getCopyBuf();
    const last = b[b.length - 1];
    if (last && last.email === rec.email && last.password === rec.password) return; // de-dupe
    b.push({ email: rec.email, password: rec.password, ts: Date.now() });
    setCopyBuf(b);
  }
  function clearCopyBuf() { setCopyBuf([]); }
  function copyBufText() {
    const b = getCopyBuf();
    return b.length ? b.map((a) => a.email + '\n' + a.password).join('\n\n') : '—';
  }

  /* ---------- Gmail OTP bridge (shared across tabs via GM storage) ----------
   * The Gmail part of this script reads the newest Nintendo verification code
   * (it's in the subject: "[2464] Nintendo Account: Email address verification")
   * and stores it here. The Nintendo pincode page reads it and auto-fills.
   * GM storage is shared across origins, so the Gmail tab and the Nintendo tab
   * can talk; plain localStorage is per-site and would NOT bridge them.
   */
  const OTP_LATEST_KEY = 'na_otp_latest';
  const OTP_CONSUMED_KEY = 'na_otp_consumed';
  function getOtpLatest() {
    try { if (hasGM(GM_getValue)) return GM_getValue(OTP_LATEST_KEY, null); } catch (e) {}
    return null;
  }
  function setOtpLatest(o) {
    try { if (hasGM(GM_setValue)) GM_setValue(OTP_LATEST_KEY, o); } catch (e) {}
  }
  // Baseline = the newest Gmail code captured at SUBMIT time (before this
  // account's verification email can exist). The OTP page treats any code that
  // differs from this baseline as the genuinely new one — robust even when the
  // email arrives before the pincode page loads (2nd-cycle fix).
  const OTP_BASELINE_KEY = 'na_otp_baseline';
  function getOtpBaseline() {
    try { if (hasGM(GM_getValue)) return GM_getValue(OTP_BASELINE_KEY, null); } catch (e) {}
    return null;
  }
  function setOtpBaseline(code) {
    try { if (hasGM(GM_setValue)) GM_setValue(OTP_BASELINE_KEY, code == null ? null : String(code)); } catch (e) {}
  }
  // Shared flag so the Gmail tab knows a Nintendo tab is currently waiting for a
  // code, and only force-refreshes Gmail during that window.
  const OTP_WAIT_KEY = 'na_awaiting_otp';
  function setAwaitingOtp(on) { try { if (hasGM(GM_setValue)) GM_setValue(OTP_WAIT_KEY, on ? Date.now() : 0); } catch (e) {} }
  function awaitingOtp() { try { if (hasGM(GM_getValue)) { const t = GM_getValue(OTP_WAIT_KEY, 0) || 0; return (Date.now() - t) < 180000; } } catch (e) {} return false; }

  /* ---------- OTP via Gmail Atom feed (primary; Gmail tab need not be open) ----------
   * Gmail exposes unread inbox messages at /mail/feed/atom using your logged-in
   * cookies. We read it from the Nintendo tab (foreground, never throttled) and
   * pull the 4-digit code out of the Nintendo verification subject. The baseline
   * is the newest Nintendo message id at SUBMIT time, so the next Nintendo
   * message (different id) is unambiguously this account's code.
   */
  // Several Google accounts can be signed in at once (/mail/u/0, /u/1, ...). The
  // un-numbered feed only ever opens the default one, so find the inbox that
  // matches the base email in Settings and remember its number.
  const GMAIL_IDX_KEY = 'na_gmail_idx';
  const GMAIL_MAX_ACCOUNTS = 6;
  const gmailFeedUrl = (n) => 'https://mail.google.com/mail/u/' + n + '/feed/atom';
  // Gmail ignores dots and anything after "+", so compare without them.
  function normGmail(e) {
    const m = String(e || '').toLowerCase().match(/([^\s@]+)@([^\s@]+)/);
    return m ? m[1].split('+')[0].replace(/\./g, '') + '@' + m[2] : '';
  }
  let inboxProblem = '';   // shown on the code page when no signed-in inbox matches
  const OTP_BASEID_KEY = 'na_otp_baseid';
  function getOtpBaseId() { try { if (hasGM(GM_getValue)) return GM_getValue(OTP_BASEID_KEY, null); } catch (e) {} return null; }
  function setOtpBaseId(id) { try { if (hasGM(GM_setValue)) GM_setValue(OTP_BASEID_KEY, id || null); } catch (e) {} }

  // Plain-text parsing: Gmail's page policy can block DOMParser in its own tab.
  function parseFeed(text) {
    const dec = (v) => v.replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n)).replace(/&lt;/g, '<').replace(/&gt;/g, '>')
                        .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
    const tag = (src, t) => { const m = src.match(new RegExp('<' + t + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + t + '>')); return m ? dec(m[1]) : ''; };
    if (!/<feed[\s>]/.test(text)) return null;   // sign-in page or error, not a feed
    const out = [];
    for (const e of (text.match(/<entry>[\s\S]*?<\/entry>/g) || [])) {
      const title = tag(e, 'title'), summary = tag(e, 'summary');
      const isNintendo = /no-?reply@accounts\.nintendo\.com/i.test(tag(e, 'email')) ||
                         /Nintendo Account:\s*E-?mail address verification/i.test(title);
      if (!isNintendo) continue;
      const m = title.match(/\[(\d{4})\]/) || summary.match(/Verification code:\s*(\d{4})/i) || summary.match(/\[(\d{4})\]/);
      if (!m) continue;
      out.push({ code: m[1], id: tag(e, 'id'), nickname: (summary.match(/Nickname:\s*([^\s<]+)/i) || [])[1] || '' });
    }
    return { inbox: normGmail(tag(text.split('<entry>')[0], 'title')), entries: out };
  }

  function fetchFeedEntries(cb) {
    if (!canXhr()) { cb && cb(null); return; }
    const want = normGmail(getSettings().email || CONFIG.email);
    let cached = 0;
    try { if (hasGM(GM_getValue)) cached = +GM_getValue(GMAIL_IDX_KEY, 0) || 0; } catch (e) {}
    // Remembered account first, then the others.
    const order = [cached];
    for (let n = 0; n < GMAIL_MAX_ACCOUNTS; n++) if (n !== cached) order.push(n);
    let gotFeed = false;
    const next = () => {
      if (!order.length) {
        if (gotFeed) inboxProblem = want + ' is not signed in to Gmail in this browser';
        cb && cb(null); return;
      }
      const n = order.shift();
      const step = (res) => {
        const f = res ? parseFeed(res.responseText || '') : null;
        if (f) gotFeed = true;
        if (f && f.inbox === want) {
          inboxProblem = '';
          if (n !== cached) { try { if (hasGM(GM_setValue)) GM_setValue(GMAIL_IDX_KEY, n); } catch (e) {} }
          cb && cb(f.entries); return;
        }
        next();
      };
      try {
        GM_xmlhttpRequest({ method: 'GET', url: gmailFeedUrl(n), timeout: 15000,
          onload: step, onerror: () => step(null), ontimeout: () => step(null) });
      } catch (e) { step(null); }
    };
    next();
  }

  // Snapshot the inbox state just before submitting, then run cb (which submits).
  function captureOtpBaseline(cb) {
    let fired = false;
    const fire = () => { if (!fired) { fired = true; cb && cb(); } };
    setOtpBaseline(getOtpLatest() ? getOtpLatest().code : null); // DOM-bridge fallback baseline
    fetchFeedEntries((entries) => { setOtpBaseId(entries && entries.length ? entries[0].id : null); fire(); });
    setTimeout(fire, 6000); // don't let a slow feed block submission
  }

  // The Gmail tab fetches the feed (first-party, cookies always sent) and mirrors
  // the parsed entries here; the Nintendo tab reads this as a reliable source.
  function pushFeedToBridge() {
    fetchFeedEntries((entries) => {
      if (entries) { try { if (hasGM(GM_setValue)) GM_setValue('na_feed', { entries: entries, ts: Date.now() }); } catch (e) {} }
    });
  }
  function getFeedBridge() {
    try { if (hasGM(GM_getValue)) { const o = GM_getValue('na_feed', null); if (o && o.entries && (Date.now() - o.ts) < 90000) return o.entries; } } catch (e) {}
    return null;
  }
  function getOtpConsumed() {
    try { if (hasGM(GM_getValue)) { const a = GM_getValue(OTP_CONSUMED_KEY, null); return Array.isArray(a) ? a : []; } } catch (e) {}
    return [];
  }
  function markOtpConsumed(code) {
    try { const a = getOtpConsumed(); if (!a.includes(code)) { a.push(code); while (a.length > 50) a.shift(); if (hasGM(GM_setValue)) GM_setValue(OTP_CONSUMED_KEY, a); } } catch (e) {}
  }
  function otpConsumed(code) { return getOtpConsumed().includes(code); }

  // Find the newest Nintendo verification code currently visible in Gmail.
  function scrapeNintendoCode() {
    // (a) an opened email — subject heading, then body "Verification code: NNNN"
    const h = document.querySelector('h2.hP');
    if (h && /Nintendo Account/i.test(h.textContent || '')) {
      let m = (h.textContent || '').match(/\[(\d{4})\]/);
      if (m) return m[1];
      const bodyTxt = document.body.innerText || '';
      m = bodyTxt.match(/Verification code:\s*(\d{4})/i);
      if (m) return m[1];
    }
    // (b) inbox list — rows are newest-first; take the first Nintendo verification row
    const rows = [...document.querySelectorAll('tr.zA')];
    for (const r of rows) {
      const t = r.innerText || '';
      if (/Nintendo Account:\s*Email address verification/i.test(t) ||
          /no-reply@accounts\.nintendo\.com/i.test(t)) {
        const m = t.match(/\[(\d{4})\]/);
        if (m) return m[1];
      }
    }
    return null;
  }

  // Keep this tab un-throttled in the background. Chrome slows timers in
  // background tabs (Gmail then stops fetching until you click it). Playing a
  // near-silent audio loop marks the tab as 'playing audio', which exempts it
  // from that throttling so the OTP reader keeps running without focus.
  var _naKeepAudio = null;
  function keepAwake() {
    if (_naKeepAudio) return;
    try {
      const a = document.createElement('audio');
      a.src = 'data:audio/wav;base64,UklGRqQ+AABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YYA+AAAAAAEAAQACAAIAAgACAAEAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//f/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQABAAIAAgACAAIAAQABAAAA//////7//v/+//7//////wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgADAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD//////v/+//7//v//////AAABAAEAAgACAAIAAgABAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//3//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAQACAAIAAgACAAEAAQAAAP/////+//7//v/+//////8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAwACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA//////7//v/+//7//////wAAAQABAAIAAgACAAIAAQABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/9//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAEAAgACAAIAAgABAAEAAAD//////v/+//7//v//////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAMAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP/////+//7//v/+//////8AAAEAAQACAAIAAgACAAEAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//f/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQABAAIAAgACAAIAAQABAAAA//////7//v/+//7//////wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgADAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD//////v/+//7//v//////AAABAAEAAgACAAIAAgABAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//3//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAQACAAIAAgACAAEAAQAAAP/////+//7//v/+//////8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAwACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA//////7//v/+//7//////wAAAQABAAIAAgACAAIAAQABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/9//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAEAAgACAAIAAgABAAEAAAD//////v/+//7//v//////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAMAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP/////+//7//v/+//////8AAAEAAQACAAIAAgACAAEAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//f/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQABAAIAAgACAAIAAQABAAAA//////7//v/+//7//////wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgADAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD//////v/+//7//v//////AAABAAEAAgACAAIAAgABAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//3//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAQACAAIAAgACAAEAAQAAAP/////+//7//v/+//////8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAwACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA//////7//v/+//7//////wAAAQABAAIAAgACAAIAAQABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/9//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAEAAgACAAIAAgABAAEAAAD//////v/+//7//v//////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAMAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP/////+//7//v/+//////8AAAEAAQACAAIAAgACAAEAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//f/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQABAAIAAgACAAIAAQABAAAA//////7//v/+//7//////wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgADAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD//////v/+//7//v//////AAABAAEAAgACAAIAAgABAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//3//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAQACAAIAAgACAAEAAQAAAP/////+//7//v/+//////8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAwACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA//////7//v/+//7//////wAAAQABAAIAAgACAAIAAQABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/9//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAEAAgACAAIAAgABAAEAAAD//////v/+//7//v//////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAMAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP/////+//7//v/+//////8AAAEAAQACAAIAAgACAAEAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//f/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQABAAIAAgACAAIAAQABAAAA//////7//v/+//7//////wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgADAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD//////v/+//7//v//////AAABAAEAAgACAAIAAgABAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//3//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAQACAAIAAgACAAEAAQAAAP/////+//7//v/+//////8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAwACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA//////7//v/+//7//////wAAAQABAAIAAgACAAIAAQABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/9//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAEAAgACAAIAAgABAAEAAAD//////v/+//7//v//////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAMAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP/////+//7//v/+//////8AAAEAAQACAAIAAgACAAEAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//f/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQABAAIAAgACAAIAAQABAAAA//////7//v/+//7//////wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgADAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD//////v/+//7//v//////AAABAAEAAgACAAIAAgABAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//3//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAQACAAIAAgACAAEAAQAAAP/////+//7//v/+//////8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAwACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA//////7//v/+//7//////wAAAQABAAIAAgACAAIAAQABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/9//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAEAAgACAAIAAgABAAEAAAD//////v/+//7//v//////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAMAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP/////+//7//v/+//////8AAAEAAQACAAIAAgACAAEAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//f/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQABAAIAAgACAAIAAQABAAAA//////7//v/+//7//////wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgADAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD//////v/+//7//v//////AAABAAEAAgACAAIAAgABAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//3//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAQACAAIAAgACAAEAAQAAAP/////+//7//v/+//////8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAwACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA//////7//v/+//7//////wAAAQABAAIAAgACAAIAAQABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/9//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAEAAgACAAIAAgABAAEAAAD//////v/+//7//v//////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAMAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP/////+//7//v/+//////8AAAEAAQACAAIAAgACAAEAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//f/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQABAAIAAgACAAIAAQABAAAA//////7//v/+//7//////wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgADAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD//////v/+//7//v//////AAABAAEAAgACAAIAAgABAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//3//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAQACAAIAAgACAAEAAQAAAP/////+//7//v/+//////8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAwACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA//////7//v/+//7//////wAAAQABAAIAAgACAAIAAQABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/9//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAEAAgACAAIAAgABAAEAAAD//////v/+//7//v//////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAMAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP/////+//7//v/+//////8AAAEAAQACAAIAAgACAAEAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//f/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQABAAIAAgACAAIAAQABAAAA//////7//v/+//7//////wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgADAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD//////v/+//7//v//////AAABAAEAAgACAAIAAgABAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//3//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAQACAAIAAgACAAEAAQAAAP/////+//7//v/+//////8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAwACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA//////7//v/+//7//////wAAAQABAAIAAgACAAIAAQABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/9//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAEAAgACAAIAAgABAAEAAAD//////v/+//7//v//////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAMAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP/////+//7//v/+//////8AAAEAAQACAAIAAgACAAEAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//f/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQABAAIAAgACAAIAAQABAAAA//////7//v/+//7//////wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgADAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD//////v/+//7//v//////AAABAAEAAgACAAIAAgABAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//3//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAQACAAIAAgACAAEAAQAAAP/////+//7//v/+//////8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAwACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA//////7//v/+//7//////wAAAQABAAIAAgACAAIAAQABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/9//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAEAAgACAAIAAgABAAEAAAD//////v/+//7//v//////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAMAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP/////+//7//v/+//////8AAAEAAQACAAIAAgACAAEAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//f/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQABAAIAAgACAAIAAQABAAAA//////7//v/+//7//////wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgADAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD//////v/+//7//v//////AAABAAEAAgACAAIAAgABAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//3//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAQACAAIAAgACAAEAAQAAAP/////+//7//v/+//////8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAwACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA//////7//v/+//7//////wAAAQABAAIAAgACAAIAAQABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/9//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAEAAgACAAIAAgABAAEAAAD//////v/+//7//v//////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAMAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP/////+//7//v/+//////8AAAEAAQACAAIAAgACAAEAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//f/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQABAAIAAgACAAIAAQABAAAA//////7//v/+//7//////wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgADAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD//////v/+//7//v//////AAABAAEAAgACAAIAAgABAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//3//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAQACAAIAAgACAAEAAQAAAP/////+//7//v/+//////8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAwACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA//////7//v/+//7//////wAAAQABAAIAAgACAAIAAQABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/9//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAEAAgACAAIAAgABAAEAAAD//////v/+//7//v//////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAMAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP/////+//7//v/+//////8AAAEAAQACAAIAAgACAAEAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//f/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQABAAIAAgACAAIAAQABAAAA//////7//v/+//7//////wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgADAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD//////v/+//7//v//////AAABAAEAAgACAAIAAgABAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//3//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAQACAAIAAgACAAEAAQAAAP/////+//7//v/+//////8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAwACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA//////7//v/+//7//////wAAAQABAAIAAgACAAIAAQABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/9//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAEAAgACAAIAAgABAAEAAAD//////v/+//7//v//////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAMAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP///v/+//7//v/+////AAAAAAEAAgACAAIAAgACAAEAAAAAAP/////+//7//v/+//////8AAAEAAQACAAIAAgACAAEAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//f/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQACAAIAAgACAAIAAQAAAAAA///+//7//v/+//7///8AAAAAAQABAAIAAgACAAIAAQABAAAA//////7//v/+//7//////wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgADAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD///7//v/+//7//v///wAAAAABAAIAAgACAAIAAgABAAAAAAD//////v/+//7//v//////';
      a.loop = true; a.volume = 1.0;
      _naKeepAudio = a;
      const go = () => { a.play().then(() => console.log('[NA autofill] keep-alive audio on')).catch(() => {}); };
      go();
      // If autoplay was blocked, start on the first user interaction.
      ['click', 'keydown', 'visibilitychange'].forEach((ev) =>
        document.addEventListener(ev, go, { passive: true }));
    } catch (e) {}
  }
  function clickGmailRefresh() {
    try {
      const btn = document.querySelector('div[role="button"][aria-label="Refresh"], div[aria-label="Refresh"][role="button"], div[aria-label="Refresh"]');
      if (btn) { btn.click(); return true; }
    } catch (e) {}
    return false;
  }
  function startGmailOtpScraper() {
    keepAwake(); // prevent background throttling of this tab
    const scan = () => {
      const code = scrapeNintendoCode();
      if (code) {
        const cur = getOtpLatest();
        if (!cur || cur.code !== code) {
          setOtpLatest({ code, ts: Date.now() });
          console.log('[NA autofill] Gmail: latest Nintendo code =', code);
        }
      }
    };
    scan();
    setInterval(scan, 2000);
    // Mirror the Gmail Atom feed into the shared bridge (first-party cookies here
    // are always sent), so the Nintendo tab has a reliable OTP source.
    pushFeedToBridge();
    setInterval(pushFeedToBridge, 3000);
    // While a Nintendo tab is waiting for a code, force Gmail to fetch new mail
    // so a backgrounded tab still pulls the email through without a manual refresh.
    setInterval(() => { if (awaitingOtp()) { clickGmailRefresh(); } }, 7000);
    console.log('[NA autofill] Gmail OTP reader running (auto-refresh while awaiting OTP).');
  }

  function csvEscape(v) {
    v = String(v == null ? '' : v);
    return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function toCSV(rows) {
    const cols = ['ts', 'nickname', 'date_of_birth', 'email', 'password', 'gender', 'country'];
    const head = ['timestamp', 'nickname', 'date_of_birth', 'email', 'password', 'gender', 'country'];
    return [head.join(',')]
      .concat(rows.map((r) => cols.map((c) => csvEscape(r[c])).join(',')))
      .join('\r\n');
  }

  function download(filename, text) {
    const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    if (hasGM(GM_download)) {
      try {
        GM_download({ url, name: filename, saveAs: false,
          onload: () => URL.revokeObjectURL(url),
          onerror: () => anchorFallback(url, filename) });
        return;
      } catch (e) { /* fall through */ }
    }
    anchorFallback(url, filename);
  }
  function anchorFallback(url, filename) {
    // Anchor downloads can't target a subfolder -> strip it, save to Downloads root.
    const a = document.createElement('a');
    a.href = url;
    a.download = filename.split('/').pop();
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 4000);
  }

  function saveRecordFile(rec) {
    const stamp = rec.ts.replace(/[:.]/g, '-').replace('T', '_').slice(0, 19);
    const name = `${DOWNLOAD_FOLDER}/${stamp}_${rec.nickname}.txt`;
    const body =
      `Nickname:      ${rec.nickname}\n` +
      `Date of birth: ${rec.date_of_birth}\n` +
      `Email:         ${rec.email}\n` +
      `Password:      ${rec.password}\n` +
      `Gender:        ${rec.gender}\n` +
      `Country:       ${rec.country}\n` +
      `Created:       ${rec.ts}\n`;
    download(name, body);
  }
  function exportCSV() {
    const rows = getLog();
    if (!rows.length) { toast('Log is empty'); return; }
    download(`${DOWNLOAD_FOLDER}/nintendo_accounts_all.csv`, toCSV(rows));
    toast(`Exported ${rows.length} record(s)`);
  }

  /* ============================================================
   * FLOATING COPY PANEL
   * ============================================================ */
  function copy(text, label, onOk) {
    const done = () => { toast(`Copied ${label}`); if (onOk) onOk(); };
    // 1) Tampermonkey clipboard (most reliable in a userscript)
    try { if (hasGM(GM_setClipboard)) { GM_setClipboard(text); done(); return; } } catch (e) {}
    // 2) synchronous execCommand via a temp textarea (works inside a click)
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0;';
      document.body.appendChild(ta);
      ta.focus();
      ta.select();
      const ok = document.execCommand('copy');
      ta.remove();
      if (ok) { done(); return; }
    } catch (e) {}
    // 3) async Clipboard API fallback
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text)
        .then(done)
        .catch(() => toast('Copy failed'));
      return;
    }
    toast('Copy failed');
  }

  // Settings modal: base email for the +N scheme + password mode (random/fixed).
  function openSettings() {
    if (document.getElementById('na-settings')) return;
    const S = getSettings();
    const overlay = document.createElement('div');
    overlay.id = 'na-settings';
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.45);' +
      'display:flex;align-items:center;justify-content:center;font:14px/1.4 system-ui,sans-serif;';
    const card = document.createElement('div');
    card.style.cssText =
      'background:#fff;color:#111;border-radius:12px;padding:16px;width:320px;max-width:92vw;' +
      'box-shadow:0 12px 40px rgba(0,0,0,.3);';
    card.innerHTML = '<div style="font-weight:700;font-size:15px;margin-bottom:12px;">Settings</div>';

    const mkLabel = (t) => {
      const d = document.createElement('div');
      d.textContent = t;
      d.style.cssText = 'font-size:12px;color:#555;margin:10px 0 4px;font-weight:600;';
      return d;
    };
    const inStyle =
      'width:100%;box-sizing:border-box;border:1px solid #ccc;border-radius:6px;padding:7px 8px;font-size:13px;';

    // base email
    card.appendChild(mkLabel('Base email (+1, +2, +3… added before @)'));
    const emailIn = document.createElement('input');
    emailIn.type = 'text';
    emailIn.value = S.email;
    emailIn.placeholder = 'imbblohgaming@gmail.com';
    emailIn.style.cssText = inStyle;
    card.appendChild(emailIn);

    // password mode
    card.appendChild(mkLabel('Password'));
    const pwSel = document.createElement('select');
    pwSel.style.cssText = inStyle + 'cursor:pointer;';
    [['random', 'Random (strong, unique each time)'], ['fixed', 'Fixed password']].forEach(([v, t]) => {
      const o = document.createElement('option'); o.value = v; o.textContent = t;
      pwSel.appendChild(o);
    });
    pwSel.value = S.pwMode;
    card.appendChild(pwSel);

    const fixedWrap = document.createElement('div');
    fixedWrap.style.cssText = 'margin-top:6px;';
    const fixedIn = document.createElement('input');
    fixedIn.type = 'text';
    fixedIn.value = S.fixedPw;
    fixedIn.placeholder = 'a123456789';
    fixedIn.style.cssText = inStyle;
    fixedWrap.appendChild(fixedIn);
    card.appendChild(fixedWrap);
    const syncFixed = () => { fixedWrap.style.display = pwSel.value === 'fixed' ? 'block' : 'none'; };
    pwSel.onchange = syncFixed; syncFixed();

    // repeat cycle count
    card.appendChild(mkLabel('Repeat cycle (auto-start next after each sign-out)'));
    const repSel = document.createElement('select');
    repSel.style.cssText = inStyle + 'cursor:pointer;';
    for (let i = 1; i <= 10; i++) {
      const o = document.createElement('option');
      o.value = String(i); o.textContent = i === 1 ? '1 (no repeat)' : ('×' + i);
      repSel.appendChild(o);
    }
    repSel.value = String(Math.max(1, Math.min(10, parseInt(S.repeat, 10) || 1)));
    card.appendChild(repSel);

    // auto-fill OTP from Gmail
    const otpRow = document.createElement('label');
    otpRow.style.cssText = 'display:flex;align-items:center;gap:8px;margin-top:12px;font-size:13px;cursor:pointer;';
    const otpChk = document.createElement('input');
    otpChk.type = 'checkbox';
    otpChk.checked = S.autoOtp !== false;
    otpRow.appendChild(otpChk);
    otpRow.appendChild(document.createTextNode('Auto-fill OTP from Gmail (keep Gmail open in a tab)'));
    card.appendChild(otpRow);

    // Google Sheet sync (cloud backup)
    card.appendChild(mkLabel('Google Sheet Web App URL (ends in /exec)'));
    const sheetUrlIn = document.createElement('input');
    sheetUrlIn.type = 'text';
    sheetUrlIn.value = S.sheetUrl || '';
    sheetUrlIn.placeholder = 'https://script.google.com/macros/s/.../exec';
    sheetUrlIn.style.cssText = inStyle;
    card.appendChild(sheetUrlIn);
    card.appendChild(mkLabel('Google Sheet secret'));
    const sheetSecretIn = document.createElement('input');
    sheetSecretIn.type = 'text';
    sheetSecretIn.value = S.sheetSecret || '';
    sheetSecretIn.placeholder = 'the SECRET from your Apps Script';
    sheetSecretIn.style.cssText = inStyle;
    card.appendChild(sheetSecretIn);

    // next +N preview / reset
    card.appendChild(mkLabel('Next email number'));
    const seqRow = document.createElement('div');
    seqRow.style.cssText = 'display:flex;gap:8px;align-items:center;';
    const seqInfo = document.createElement('div');
    seqInfo.style.cssText = 'flex:1;font:12px monospace;color:#333;word-break:break-all;';
    const baseKey = (() => {
      const base = (S.email || CONFIG.email).trim(); const at = base.indexOf('@');
      if (at < 0) return base; let l = base.slice(0, at); const d = base.slice(at);
      const p = l.indexOf('+'); if (p >= 0) l = l.slice(0, p); return l + d;
    })();
    const curN = parseInt(getSeqMap()[baseKey], 10) || 0;
    seqInfo.textContent = 'next: +' + (curN + 1);
    const resetBtn = document.createElement('button');
    resetBtn.textContent = 'Reset to +1';
    resetBtn.style.cssText = 'border:1px solid #ccc;background:#f2f2f2;border-radius:6px;padding:6px 10px;cursor:pointer;font-size:12px;';
    resetBtn.onclick = () => { const m = getSeqMap(); delete m[baseKey]; setSeqMap(m); seqInfo.textContent = 'next: +1'; toast('Counter reset'); };
    seqRow.appendChild(seqInfo);
    seqRow.appendChild(resetBtn);
    card.appendChild(seqRow);

    // buttons
    const btnRow = document.createElement('div');
    btnRow.style.cssText = 'display:flex;gap:8px;margin-top:16px;';
    const save = document.createElement('button');
    save.textContent = 'Save';
    save.style.cssText = 'flex:1;border:none;background:#2ea44f;color:#fff;border-radius:8px;padding:9px;cursor:pointer;font-weight:600;';
    save.onclick = () => {
      const email = emailIn.value.trim() || CONFIG.email;
      const fixedPw = fixedIn.value || 'a123456789';
      const repeat = Math.max(1, Math.min(10, parseInt(repSel.value, 10) || 1));
      saveSettings({ email, pwMode: pwSel.value, fixedPw, repeat, autoOtp: otpChk.checked, sheetUrl: sheetUrlIn.value.trim(), sheetSecret: sheetSecretIn.value.trim() });
      flushSyncQueue();
      overlay.remove();
      toast('Settings saved');
    };
    const cancel = document.createElement('button');
    cancel.textContent = 'Cancel';
    cancel.style.cssText = 'border:1px solid #ccc;background:#f2f2f2;border-radius:8px;padding:9px 14px;cursor:pointer;';
    cancel.onclick = () => overlay.remove();
    btnRow.appendChild(save);
    btnRow.appendChild(cancel);
    card.appendChild(btnRow);

    // Export all saved accounts (full lifetime log) as CSV
    const exportRow = document.createElement('div');
    exportRow.style.cssText = 'margin-top:10px;border-top:1px solid #eee;padding-top:10px;';
    const expBtn = document.createElement('button');
    expBtn.textContent = 'Export all accounts (CSV)';
    expBtn.style.cssText =
      'width:100%;border:1px solid #ccc;background:#f2f2f2;border-radius:8px;padding:9px;cursor:pointer;font-size:13px;';
    expBtn.onclick = exportCSV;
    exportRow.appendChild(expBtn);
    const syncBtn = document.createElement('button');
    syncBtn.textContent = 'Sync all to Google Sheet';
    syncBtn.style.cssText =
      'width:100%;border:1px solid #ccc;background:#f2f2f2;border-radius:8px;padding:9px;cursor:pointer;font-size:13px;margin-top:6px;';
    syncBtn.onclick = syncAll;
    exportRow.appendChild(syncBtn);
    card.appendChild(exportRow);

    overlay.appendChild(card);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);
  }

  // Country picker shown when "Start" is clicked. Pick a country, then it stores
  // a pending auto-run and navigates to a fresh register page.
  function openCountryPicker() {
    if (document.getElementById('na-picker')) return;
    const overlay = document.createElement('div');
    overlay.id = 'na-picker';
    overlay.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;background:rgba(0,0,0,.45);' +
      'display:flex;align-items:center;justify-content:center;font:14px/1.4 system-ui,sans-serif;';

    const card = document.createElement('div');
    card.style.cssText =
      'background:#fff;color:#111;border-radius:12px;padding:16px;width:280px;max-width:90vw;' +
      'box-shadow:0 12px 40px rgba(0,0,0,.3);';
    card.innerHTML = '<div style="font-weight:700;font-size:15px;margin-bottom:4px;">Choose a country</div>' +
      '<div style="color:#777;font-size:12px;margin-bottom:12px;">Choose how many to create, then pick a country.</div>';

    // how many registrations to run (this + repeats)
    const repWrap = document.createElement('div');
    repWrap.style.cssText = 'margin-bottom:12px;';
    const repLbl = document.createElement('div');
    repLbl.textContent = 'How many to create';
    repLbl.style.cssText = 'font-size:12px;color:#555;margin-bottom:4px;font-weight:600;';
    repWrap.appendChild(repLbl);
    const repSel = document.createElement('select');
    repSel.style.cssText = 'width:100%;box-sizing:border-box;border:1px solid #ccc;border-radius:6px;padding:8px;font-size:14px;cursor:pointer;';
    for (let i = 1; i <= 10; i++) {
      const o = document.createElement('option');
      o.value = String(i); o.textContent = i === 1 ? '1 (no repeat)' : (i + ' accounts');
      repSel.appendChild(o);
    }
    repSel.value = String(Math.max(1, Math.min(10, parseInt(getSettings().repeat, 10) || 1)));
    repWrap.appendChild(repSel);
    card.appendChild(repWrap);

    COUNTRY_OPTIONS.forEach((c) => {
      const b = document.createElement('button');
      b.textContent = flagOf(c);
      b.style.cssText =
        'display:block;width:100%;text-align:left;border:1px solid #e2e2e2;background:#fafafa;' +
        'border-radius:8px;padding:10px 12px;margin-bottom:7px;cursor:pointer;font-size:14px;';
      b.onmouseover = () => (b.style.background = '#eef3ff');
      b.onmouseout = () => (b.style.background = '#fafafa');
      b.onclick = () => {
        const n = Math.max(1, Math.min(10, parseInt(repSel.value, 10) || 1));
        const s = getSettings(); s.repeat = n; saveSettings(s); // remember last-used count
        setRepeat({ left: n - 1, country: c }); // this run + (n-1) more
        if (n > 1) toast('Repeating ' + n + '×');
        startCycle(); // begin a registration cycle: enables post-submit automation
        setPending({ country: c, autostart: true, ts: Date.now() });
        window.location.href = REGISTER_URL;
      };
      card.appendChild(b);
    });

    const cancel = document.createElement('button');
    cancel.textContent = 'Cancel';
    cancel.style.cssText =
      'display:block;width:100%;border:none;background:#eee;border-radius:8px;padding:8px;' +
      'cursor:pointer;font-size:13px;margin-top:2px;';
    cancel.onclick = () => overlay.remove();
    card.appendChild(cancel);

    overlay.appendChild(card);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    document.body.appendChild(overlay);
  }

  let panel;
  function buildPanel() {
    if (document.getElementById('na-panel')) return;
    panel = document.createElement('div');
    panel.id = 'na-panel';
    panel.style.cssText =
      'position:fixed;bottom:14px;right:14px;z-index:2147483647;width:210px;background:#fff;color:#111;' +
      'border:1px solid #ddd;border-radius:10px;box-shadow:0 6px 20px rgba(0,0,0,.22);' +
      'font:12px/1.35 system-ui,-apple-system,sans-serif;overflow:hidden;';

    const header = document.createElement('div');
    header.title = 'Drag to move';
    header.style.cssText =
      'background:#e60012;color:#fff;padding:5px 10px;font-size:12px;font-weight:700;cursor:move;' +
      'user-select:none;display:flex;align-items:center;justify-content:space-between;';
    const htitle = document.createElement('span');
    htitle.textContent = 'Nintendo Autofill';
    const rightWrap = document.createElement('span');
    rightWrap.style.cssText = 'display:flex;align-items:center;gap:8px;';
    const gear = document.createElement('span');
    gear.textContent = '⚙';
    gear.title = 'Settings';
    gear.style.cssText = 'cursor:pointer;font-size:14px;line-height:1;';
    gear.onmousedown = (e) => e.stopPropagation(); // don't start a drag
    gear.onclick = openSettings;
    const cnt = document.createElement('span');
    cnt.id = 'na-count';
    cnt.style.cssText = 'font-size:10px;font-weight:600;opacity:.85;';
    rightWrap.appendChild(cnt);
    rightWrap.appendChild(gear);
    header.appendChild(htitle);
    header.appendChild(rightWrap);
    panel.appendChild(header);

    const body = document.createElement('div');
    body.style.cssText = 'padding:8px;';
    panel.appendChild(body);

    // Start button — pick a country, then auto-fill + submit a fresh registration
    const startBtn = document.createElement('button');
    startBtn.textContent = 'Start';
    startBtn.style.cssText =
      'width:100%;background:#2ea44f;color:#fff;border:none;padding:13px;border-radius:8px;' +
      'font-weight:700;font-size:17px;cursor:pointer;margin-bottom:8px;letter-spacing:.3px;';
    startBtn.onclick = openCountryPicker;
    body.appendChild(startBtn);

    // accumulated successful accounts — stays until you click Copy
    const box = document.createElement('textarea');
    box.id = 'na-box';
    box.readOnly = true;
    box.rows = 4;
    box.value = copyBufText();
    box.style.cssText =
      'width:100%;box-sizing:border-box;border:1px solid #e2e2e2;border-radius:5px;padding:5px 6px;' +
      'font:11px monospace;background:#fafafa;color:#111;resize:none;margin-bottom:6px;overflow:auto;';
    body.appendChild(box);

    const row = document.createElement('div');
    row.style.cssText = 'display:flex;gap:6px;align-items:stretch;';

    const copyBtn = document.createElement('button');
    copyBtn.id = 'na-copy';
    copyBtn.textContent = 'Copy';
    copyBtn.style.cssText =
      'width:100%;border:none;background:#0a84ff;color:#fff;border-radius:6px;padding:7px;' +
      'cursor:pointer;font-size:12px;font-weight:600;';
    copyBtn.onclick = () => {
      const b = getCopyBuf();
      if (!b.length) { toast('Nothing to copy yet'); return; }
      const text = b.map((a) => a.email + '\n' + a.password).join('\n\n');
      const label = b.length > 1 ? ('all ' + b.length + ' accounts') : 'account';
      copy(text, label, () => { clearCopyBuf(); refreshBox(); }); // clear only after a successful copy
    };
    row.appendChild(copyBtn);
    body.appendChild(row);

    document.body.appendChild(panel);
    makeDraggable(panel, header);
    refreshCount();
  }

  function refreshBox() {
    const box = document.getElementById('na-box');
    if (box) box.value = copyBufText();
    refreshCount();
  }
  function updatePanel() { refreshCount(); } // box updates only on SUCCESS (created step)
  function refreshCount() {
    const c = document.getElementById('na-count');
    if (c) c.textContent = getCopyBuf().length + ' to copy';
  }

  function makeDraggable(el, handle) {
    let sx, sy, ox, oy, drag = false;
    handle.addEventListener('mousedown', (e) => {
      drag = true; sx = e.clientX; sy = e.clientY;
      const r = el.getBoundingClientRect(); ox = r.left; oy = r.top;
      el.style.right = 'auto'; el.style.bottom = 'auto'; e.preventDefault();
    });
    window.addEventListener('mousemove', (e) => {
      if (!drag) return;
      el.style.left = ox + (e.clientX - sx) + 'px';
      el.style.top = oy + (e.clientY - sy) + 'px';
    });
    window.addEventListener('mouseup', () => (drag = false));
  }

  /* ---------- small toast ---------- */
  function toast(msg) {
    let t = document.getElementById('na-toast');
    if (!t) {
      t = document.createElement('div');
      t.id = 'na-toast';
      t.style.cssText =
        'position:fixed;bottom:20px;left:20px;z-index:2147483647;background:#111;color:#fff;' +
        'padding:8px 14px;border-radius:8px;font:13px system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.3);' +
        'transition:opacity .3s;';
      document.body.appendChild(t);
    }
    t.textContent = msg;
    t.style.opacity = '1';
    clearTimeout(t._h);
    t._h = setTimeout(() => (t.style.opacity = '0'), 2500);
  }

  /* ---------- hotkey + boot ---------- */
  window.addEventListener('keydown', (e) => {
    if (e.altKey && (e.key === 'f' || e.key === 'F')) { e.preventDefault(); fill(); }
  });

  /* ---------- Tampermonkey menu controls (replaces the floating panel) ---------- */
  function copyCreated() {
    const b = getCopyBuf();
    if (!b.length) { toast('Nothing to copy yet'); return; }
    const text = b.map((a) => a.email + '\n' + a.password).join('\n\n');
    const label = b.length > 1 ? ('all ' + b.length + ' accounts') : 'account';
    copy(text, label, () => { clearCopyBuf(); refreshBox(); });
  }
  function registerMenu() {
    if (typeof GM_registerMenuCommand !== 'function') { buildPanel(); return; } // fallback: on-page panel
    GM_registerMenuCommand('\u25B6\uFE0F Start registration', openCountryPicker);
    GM_registerMenuCommand('\u2699\uFE0F Settings', openSettings);
  }

  function boot() {
    if (!document.body) { setTimeout(boot, 200); return; }

    // On Gmail: just run the OTP reader (no panel, no Nintendo automation).
    if (/(^|\.)mail\.google\.com$/i.test(location.hostname)) {
      startGmailOtpScraper();
      return;
    }

    registerMenu();          // Tampermonkey menu controls (replaces the floating panel)
    startFlowWatch();        // post-submit page automation (Verify / OK / Sign out)

    flushSyncQueue();        // push any queued accounts to the Google Sheet
    setInterval(flushSyncQueue, 30000);

    const pending = getPending();
    if (!(pending && pending.autostart)) return;

    // auto-run from a Start click: wait for the form, then fill the chosen country & submit
    const iv = setInterval(() => {
      if (formPresent()) {
        clearInterval(iv);
        clearPending(); // clear first so a reload can't loop
        toast('Auto-filling ' + (pending.country || '') + '…');
        setTimeout(() => fill({ submit: true, country: pending.country }), 600);
      }
    }, 500);
    setTimeout(() => clearInterval(iv), 30000);
  }
  boot();
})();
