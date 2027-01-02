// ==UserScript==
// @name         TracX Waybill - imbbloh
// @namespace    imbbloh
// @version      1.1
// @description  "Create waybill" on the orders page fills in the TracX SmartPost delivery form and stops at payment.
// @match        https://imbbloh.github.io/acc/whatsapp-toolkit/orders.html*
// @match        https://smartpost.tracxlogis.com/*
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @noframes
// @run-at       document-idle
// @downloadURL  https://imbbloh.github.io/acc/whatsapp-toolkit/tracx-waybill.user.js
// @updateURL    https://imbbloh.github.io/acc/whatsapp-toolkit/tracx-waybill.user.js
// ==/UserScript==

(function () {
  'use strict';
  // Same for every parcel. Change them here, or press Edit on TracX's last page for one parcel.
  const ITEM = 'Toy', VALUE = '150', WEIGHT = '2', MEMO = 'Please print label, thank you.'; // memo: 45 characters at most
  const FORM = 'https://smartpost.tracxlogis.com/delivery/apply';
  const KEEP = 30 * 60e3; // an order waits this long for you to sign in to TracX

  /* ---------- Orders page: hand the order over inside Tampermonkey (never in the web address) ---------- */
  if (location.hostname === 'imbbloh.github.io') {
    document.documentElement.classList.add('has-tracx');
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-tracx]'); if (!b) return;
      let o; try { o = JSON.parse(b.dataset.tracx); } catch { return; }
      GM_setValue('job', { ...o, at: Date.now() });
      window.open(FORM, '_blank');
    });
    return;
  }

  /* ---------- TracX ---------- */
  const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const txt = (el) => (el ? el.textContent : '').replace(/\s+/g, ' ').trim();
  const shown = (el) => !!el && el.getClientRects().length > 0;
  const until = async (f, ms = 12000) => { const t = Date.now(); for (;;) { if (stopped) throw new Stop(); const v = f(); if (v) return v; if (Date.now() - t > ms) return null; await wait(150); } };
  const btn = (re, r = document) => $$('button', r).find((b) => shown(b) && re.test(txt(b)));
  const step = () => +((txt($('main')).match(/([1-5]) ?\/ ?5/) || [])[1] || 0);
  const pick = async (re) => { const b = btn(re); if (b && b.getAttribute('aria-pressed') !== 'true') { b.click(); await wait(400); } return !!b; };
  const type = async (el, v) => {
    el.focus();
    Object.getOwnPropertyDescriptor((el.tagName === 'TEXTAREA' ? HTMLTextAreaElement : HTMLInputElement).prototype, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
    await wait(250);
  };
  class Stop extends Error {}
  let stopped = false, ui, job;

  function panel() {
    const host = document.createElement('div'); host.id = 'imb-tracx'; document.body.appendChild(host);
    const r = host.attachShadow({ mode: 'open' });
    r.innerHTML = '<style>:host{all:initial}.b{position:fixed;left:12px;top:12px;z-index:2147483647;width:min(300px,calc(100vw - 24px));box-sizing:border-box;padding:14px 16px;border-radius:14px;background:#fff;color:#111;font:15px/1.4 -apple-system,system-ui,sans-serif;box-shadow:0 4px 24px rgba(0,0,0,.25)}b{display:block}p{margin:4px 0 0;white-space:pre-line}.r{display:flex;gap:8px;margin-top:10px}button{flex:1;min-height:40px;border:0;border-radius:10px;background:#eef0f3;color:#111;font:600 15px -apple-system,system-ui,sans-serif}button.p{background:#008069;color:#fff}.warn{border-left:5px solid #e08600}.ok{border-left:5px solid #008069}</style><div class="b" role="status" aria-live="polite"><b></b><p></p><div class="r"></div></div>';
    const box = r.querySelector('.b');
    const show = (msg, kind, bs) => {
      box.className = 'b ' + (kind || ''); r.querySelector('b').textContent = 'Waybill for ' + job.n; r.querySelector('p').textContent = msg;
      const row = r.querySelector('.r'); row.textContent = '';
      bs.forEach(([l, f, p]) => { const x = document.createElement('button'); x.textContent = l; if (p) x.className = 'p'; x.onclick = f; row.appendChild(x); });
    };
    return { busy: (m) => show(m, '', [['Stop', () => { stopped = true; }]]), ask: (m, a, b) => new Promise((ok) => show(m, 'warn', [[b, () => ok(false)], [a, () => ok(true), 1]])), end: (m, k) => show(m, k, [['Close', () => host.remove()]]) };
  }

  // Nothing is guessed: when TracX doesn't accept something, you fix it on the page and press Continue.
  const fix = async (m) => { if (!await ui.ask(m, 'Continue', 'Stop')) throw new Stop(); };
  async function next(from) {
    for (;;) {
      if (step() !== from) return;
      const b = btn(/^Next$/); if (b) b.click();
      if (await until(() => step() && step() !== from, 9000)) return wait(700);
      await fix('TracX didn’t accept this page. Correct it, then press Continue.');
    }
  }
  async function saved() { // an earlier request that was never paid
    const d = $$('[role=dialog]').find((x) => shown(x) && /New Registration/i.test(txt(x))); if (!d) return;
    if (!await ui.ask('TracX still has an earlier request that you haven’t paid for. Starting this waybill clears it.', 'Clear and start', 'Keep the old one')) throw new Stop();
    const b = btn(/^New Registration$/, d); if (b) b.click();
    await until(() => !shown(d), 5000); await wait(900);
  }

  const STEPS = {
    async 1() {
      if (!await pick(/^Local$/) || !await pick(/^Standard Delivery/)) await fix('Choose Local and Standard Delivery, then press Continue.');
      const c = $('main input[type=checkbox]'); if (c && !c.checked) { c.click(); await wait(300); } // you chose to let the script tick the terms
      await next(1);
    },
    async 2() {
      await until(() => $('#s2-name'));
      if (!await pick(/^Pickup visit/)) await fix('Choose Pickup visit, then press Continue.');
      const day = await until(() => $$('main button').find((b) => /^(Mon|Tue|Wed|Thu|Fri|Sat|Sun) ?\d{1,2}\/\d{1,2}$/.test(txt(b)) && !b.disabled), 5000); // earliest date
      if (day && day.getAttribute('aria-pressed') !== 'true') { day.click(); await wait(400); }
      const blank = () => !($('#s2-name') || {}).value || !($('#s2-phone') || {}).value;
      if (blank()) { // your saved sender address in TracX's Address Book
        const a = btn(/^Address Book$/); if (a) a.click();
        const e = await until(() => $$('[role=dialog] button').find((b) => b.querySelector('img') && $$('span', b).some((s) => txt(s) === 'Sender')), 7000);
        if (e) { e.click(); await until(() => !blank(), 5000); await wait(500); }
        if (blank()) await fix('Fill in your sender details, then press Continue.');
      }
      await next(2);
    },
    async 3() {
      await until(() => $('#s3-name'));
      await pick(/^Home delivery/);
      const sec = () => $('#s3-name').closest('section');
      const name = job.n.replace(/[^\x20-\x7E\u00C0-\u024F]/g, '').replace(/\s+/g, ' ').trim();
      if (/[a-z]/i.test(name)) await type($('#s3-name'), name); else { await type($('#s3-name'), ''); await fix('TracX needs the name in English. Type it in, then press Continue.'); }
      // always search again, so an earlier buyer's address can't stay behind
      const ch = btn(/^Change$/, sec()); if (ch) { ch.click(); await wait(600); }
      let hit = null, asked = false;
      if (job.pc) {
        const s = await until(() => $('input[type=search]', sec()), 5000);
        if (s) {
          await type(s, job.pc);
          const list = () => $$('#addrf-search-panel li button').filter((b) => txt(b).startsWith(job.pc));
          await until(() => list().length, 8000); await wait(400);
          const nums = job.a.replace(/#\s?\w+\s?-\s?\w+/g, ' ').replace(/S?\(?\d{6}\)?/gi, ' ').toUpperCase().match(/\b\d+[A-Z]?\b/g) || [];
          const house = (b) => (txt(b).slice(job.pc.length).trim().match(/^\d+[A-Z]?\b/i) || [''])[0].toUpperCase();
          const found = list(); hit = found.find((b) => nums.includes(house(b)));
          if (!hit && found.length) { asked = true; await fix('Postal code ' + job.pc + ' is “' + txt(found[0]).slice(job.pc.length).trim() + '” on TracX, but the order says:\n' + job.a + '\n\nPick the right address, then press Continue.'); }
          else if (hit) { hit.click(); await until(() => btn(/^Change$/, sec()), 5000); }
        }
      }
      if (!hit && !asked && !btn(/^Change$/, sec())) await fix('Search for and pick the address, then press Continue:\n' + job.a);
      await type($('#s3-back-address'), job.u || '');
      if (job.ph) await type($('#s3-phone'), job.ph); else { await type($('#s3-phone'), ''); await fix('This order has no phone number. Type it in, then press Continue.'); }
      const em = $('#s3-email'); if (em && em.value) await type(em, '');
      if (!job.u) await fix('No unit number in this order:\n' + job.a + '\n\nTracX needs this box filled in. Type the unit number, or “House” for a landed home, then press Continue.');
      await next(3);
    },
    async 4() {
      await until(() => $('#s4-box-weight'));
      const rows = () => $$('[id^="s4-name-"]');
      const open = btn(/SGD.*Edit$|^Item 1.*Edit/); if (!rows().length && open) { open.click(); await wait(500); }
      if (!rows().length) { const a = btn(/^Register new item$/); if (a) a.click(); await until(() => rows().length, 5000); }
      if (rows().length) {
        await type(rows()[0], ITEM); await wait(400);
        const p = $('[id^="s4-price-"]'); if (p) await type(p, VALUE);
      }
      await type($('#s4-box-weight'), WEIGHT); if (document.activeElement) document.activeElement.blur();
      await wait(600);
      await next(4);
    },
  };

  const memoBox = () => { // the box in the "Pickup memo (optional)" section
    const h = $$('main h2, main h3').find((x) => /^Pickup memo/i.test(txt(x))), s = h && h.closest('section');
    return s ? $('textarea, input:not([type=checkbox]):not([type=radio])', s) : null;
  };

  async function run() {
    ui = panel();
    try {
      let last = 0;
      for (;;) {
        await saved();
        const n = step();
        if (n === 5) break;
        if (!STEPS[n]) { if (!await until(() => step(), 8000)) throw new Error('the form didn’t open'); continue; }
        if (n < last) await fix('TracX went back a page. Press Continue to fill it in again.');
        last = n; ui.busy('Filling in page ' + n + ' of 5…'); await STEPS[n]();
      }
      await until(() => btn(/^Pay /), 10000);
      const memo = await until(memoBox, 5000);
      if (memo) { await type(memo, MEMO); memo.blur(); await wait(300); window.scrollTo(0, 0); }
      const t = txt($('main')), low = t.toLowerCase(), miss = [];
      const nm = job.n.replace(/[^\x20-\x7E\u00C0-\u024F]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
      if (nm && !low.includes(nm)) miss.push('name'); if (job.u && !t.includes(job.u)) miss.push('unit number');
      if (!low.includes(ITEM.toLowerCase())) miss.push('item'); if (!t.includes(WEIGHT + 'kg')) miss.push('weight'); if ((memoBox() || {}).value !== MEMO) miss.push('pickup memo');
      ui.end(miss.length ? 'Check the ' + miss.join(', ') + ' below: different from the order.' : 'Filled in. Check the details, then choose how to pay. Nothing is booked until you pay.', miss.length ? 'warn' : 'ok');
    } catch (e) {
      ui.end(e instanceof Stop ? 'Stopped. Carry on by hand, or start again from the orders page.' : 'Stopped: ' + e.message + '. Carry on by hand.', 'warn');
    }
  }

  (async () => {
    if (!/^\/delivery\/apply/.test(location.pathname)) return;
    const t = Date.now(); while (!step() && Date.now() - t < 15000) await wait(250);
    if (!step()) return; // e.g. the sign-in page: the order waits
    for (let i = 0; i < 12 && !job; i++) { job = GM_getValue('job', null); if (!job) await wait(250); }
    if (!job) return;
    GM_deleteValue('job'); // one tap, one form
    if (Date.now() - job.at > KEEP) return;
    await wait(1200); await run();
  })();
})();
