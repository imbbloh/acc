// ==UserScript==
// @name         WhatsApp Toolkit - imbbloh
// @namespace    imbbloh
// @version      3.0
// @description  One slim bar above the message box: quick replies with photos (⚡ menu, pinned buttons, /shortcuts) + orders overview (picks up order notes and AI confirmations; archived chat = completed).
// @match        https://web.whatsapp.com/*
// @grant        GM.xmlHttpRequest
// @connect      api.github.com
// @run-at       document-idle
// @homepageURL  https://github.com/imbbloh/acc/tree/main/whatsapp-toolkit
// ==/UserScript==

(function () {
  'use strict';
  console.log('[imbbloh toolkit] loaded build ' + '2027-01-02 22:30');
  const hooks = { changed: () => {}, scanAll: () => {}, orderSettings: () => {}, chatTitle: () => '', isExcluded: () => false, setExcluded: () => {}, synced: () => {}, toast: () => {}, chatOrderInfo: () => null, isAddr: () => true, listsOn: () => false, setListsOn: () => {}, listNow: async () => {}, listPending: () => [], listSkip: () => {} };


  /* ================= SYNC BETWEEN DEVICES =================
   * Your settings and order data are kept in a PRIVATE GitHub Gist (secret, only reachable with your token), so the PC
   * and the iPad share excluded chats, item names, pinned replies, replies, orders and completed marks.
   * Photos stay on each device. The token is pasted once per device in ⚙ → Sync and needs only the "gist" permission. */
  const SYNC = (() => {
    const KEYS = ['wor-notes', 'wor-shipped', 'wor-ready', 'wor-delivery', 'wor-collect', 'imb-collect', 'imb-collect-auto', 'imb-fee', 'imb-listed', 'imb-listed2', 'imb-listfail', 'wor-readSig', 'imb-lists-on', 'wor-excluded', 'wor-aliases', 'wor-baseline', 'wqr-data', 'wqr-autosend', 'imb-pins', 'wor-manual', 'wor-status', 'imb-autoscan', 'wor-snapshot', 'wor-addr'];
    const DESC = 'imbbloh WhatsApp Toolkit sync (private)', FILE = 'whatsapp-toolkit-sync.json';
    const get = (k) => localStorage.getItem(k), put = (k, v) => localStorage.setItem(k, v);
    const meta = () => { try { return JSON.parse(get('imb-sync-meta') || '{}'); } catch { return {}; } };
    let applying = false, timer = null, running = false, pauseUntil = 0;
    const token = () => get('imb-sync-token') || '';
    // remember when one of the shared settings changed on this device (only once sync is on)
    const _set = Storage.prototype.setItem, _rem = Storage.prototype.removeItem;
    const stamp = (k) => { if (applying || !token() || !KEYS.includes(k)) return; const m = meta(); m[k] = Date.now(); _set.call(localStorage, 'imb-sync-meta', JSON.stringify(m)); clearTimeout(timer); timer = setTimeout(() => run(), get('imb-watcher') === 'true' ? 20000 : 4000); };
    Storage.prototype.setItem = function (k, v) { const r = _set.call(this, k, v); if (this === localStorage) stamp(k); return r; };
    Storage.prototype.removeItem = function (k) { const r = _rem.call(this, k); if (this === localStorage) stamp(k); return r; };

    // web requests: the PC loader passes them on for us; on the iPad the Userscripts app does them
    let seq = 0;
    function http(method, url, body) {
      const headers = { Authorization: 'token ' + token(), Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' };
      const data = body == null ? undefined : JSON.stringify(body);
      return new Promise((resolve, reject) => {
        const done = (status, text) => status >= 200 && status < 300 ? resolve(text ? JSON.parse(text) : null) : reject(new Error('GitHub answered ' + status + (status === 401 ? ' – the token is wrong or expired' : status === 404 ? ' – not found (does the token have the gist permission?)' : '')));
        const gm = (typeof GM !== 'undefined' && GM.xmlHttpRequest) || (typeof GM_xmlhttpRequest === 'function' && GM_xmlhttpRequest);
        if (gm) return gm({ method, url, headers, data, onload: (r) => done(r.status, r.responseText), onerror: () => reject(new Error('No connection to GitHub')), ontimeout: () => reject(new Error('GitHub timed out')) });
        const id = 'r' + (++seq) + Date.now();
        const on = (e) => { let d; try { d = JSON.parse(e.detail); } catch { return; } if (d.id !== id) return; document.removeEventListener('imb-net-res', on); clearTimeout(t); d.error ? reject(new Error(d.error)) : done(d.status, d.text); };
        const t = setTimeout(() => { document.removeEventListener('imb-net-res', on); reject(new Error('Sync needs the updated loader (Tampermonkey → WhatsApp Toolkit (cloud) → check for updates)')); }, 15000);
        document.addEventListener('imb-net-res', on);
        document.dispatchEvent(new CustomEvent('imb-net-req', { detail: JSON.stringify({ id, method, url, headers, data }) }));
      });
    }
    async function findGist() {
      let id = get('imb-sync-gist'); if (id) return id;
      for (let page = 1; page <= 5; page++) {
        const list = await http('GET', 'https://api.github.com/gists?per_page=100&page=' + page); if (!list || !list.length) break;
        const g = list.find((x) => x.description === DESC && x.files && x.files[FILE]); if (g) { put('imb-sync-gist', g.id); return g.id; }
      }
      const g = await http('POST', 'https://api.github.com/gists', { description: DESC, public: false, files: { [FILE]: { content: '{"v":1,"keys":{}}' } } });
      put('imb-sync-gist', g.id); return g.id;
    }
    const parse = (v, d) => { try { return v == null ? d : JSON.parse(v); } catch { return d; } };
    // two devices may both find order notes: keep the newest note per chat; a completed mark: the latest
    function mergeVal(k, a, b) {
      if (k === 'wor-notes' || k === 'wor-manual' || k === 'wor-status' || k === 'wor-shipped' || k === 'wor-ready' || k === 'wor-collect' || k === 'imb-listed2' || k === 'imb-listfail' || k === 'wor-readSig') { const x = parse(a, {}), y = parse(b, {}); for (const [c, n] of Object.entries(y)) if (!x[c] || (n.at || 0) > (x[c].at || 0)) x[c] = n; return JSON.stringify(x); }
      // delivery marks: the newer mark wins, but the most complete address is kept from either side
      if (k === 'wor-delivery') {
        const sc = (a) => (!a || !hooks.isAddr(a) ? 0 : 1 + (/\d{6}/.test(a) ? 2 : 0) + (/#\s?\d/.test(a) ? 1 : 0));
        const x = parse(a, {}), y = parse(b, {});
        for (const [c, n] of Object.entries(y)) {
          const o = x[c], win = !o || (n.at || 0) > (o.at || 0) ? { ...n } : { ...o }, lose = win === n ? o : n;
          const best = [o && o.addr, n.addr].filter(Boolean).sort((p, q) => sc(q) - sc(p))[0];
          if (best) win.addr = best;
          x[c] = win;
        }
        return JSON.stringify(x);
      }
      // delivery addresses: saved once per order – the complete one stays (the first one found if both are complete)
      if (k === 'wor-addr') {
        const sc = (a) => (!a || !hooks.isAddr(a) ? 0 : 1 + (/\d{6}/.test(a) ? 2 : 0) + (/#\s?\d/.test(a) ? 1 : 0));
        const x = parse(a, {}), y = parse(b, {});
        for (const [c, n] of Object.entries(y)) {
          const o = x[c];
          if (o && (n.since || 0) === (o.since || 0) && (n.conf || o.conf)) { if (n.conf && (!o.conf || (n.at || 0) > (o.at || 0))) x[c] = n; continue; }
          if (!o || (n.since || 0) > (o.since || 0) || ((n.since || 0) === (o.since || 0) && (sc(n.addr) > sc(o.addr) || (sc(n.addr) === sc(o.addr) && (n.at || 0) < (o.at || 0))))) x[c] = n;
        }
        return JSON.stringify(x);
      }
      if (k === 'wor-archived') { const x = parse(a, {}), y = parse(b, {}); for (const [c, t] of Object.entries(y)) x[c] = Math.max(x[c] || 0, t); return JSON.stringify(x); }
      return null;
    }
    async function run(manual) {
      if (!token() || running || (!manual && Date.now() < pauseUntil)) return; running = true;
      try {
        const id = await findGist();
        const g = await http('GET', 'https://api.github.com/gists/' + id);
        const f = g.files && g.files[FILE];
        let content = f ? f.content : '{}';
        if (f && f.truncated) throw new Error('Sync data is too large');
        const remote = (parse(content, {}).keys) || {}, m = meta(), out = { ...remote };   // keys a newer version added stay as they are
        let localChanged = false, remoteChanged = false;
        applying = true;
        for (const k of KEYS) {
          const l = { t: m[k] || 0, v: get(k) }, r = remote[k] || { t: 0, v: null };
          let v, t = Math.max(l.t, r.t);
          const mv = l.v != null && r.v != null ? mergeVal(k, l.v, r.v) : null;
          if (mv != null) v = mv;
          else if (r.v == null) v = r.t > l.t ? null : l.v;      // removed on another device after this one changed it
          else if (l.v == null) v = l.t > r.t ? null : r.v;      // removed here after the shared copy changed (e.g. back to the default)
          else v = l.t > r.t ? l.v : r.v;                 // a device that never changed a setting takes the shared one
          if (v !== l.v) { if (v == null) localStorage.removeItem(k); else put(k, v); localChanged = true; }
          if (v !== r.v || t !== r.t) remoteChanged = true;
          out[k] = { t, v };                                  // v null = removed (kept so other devices remove it too)
          m[k] = t;
        }
        _set.call(localStorage, 'imb-sync-meta', JSON.stringify(m));
        applying = false;
        if (remoteChanged) await http('PATCH', 'https://api.github.com/gists/' + id, { files: { [FILE]: { content: JSON.stringify({ v: 1, keys: out }) } } });
        put('imb-sync-at', String(Date.now())); put('imb-sync-err', '');
        if (localChanged) hooks.synced();
        if (manual) hooks.toast('✓ Synced' + (localChanged ? ' – updated from your other device' : ''));
      } catch (e) {
        applying = false; put('imb-sync-err', e.message);
        if (/answered (403|429)/.test(e.message)) pauseUntil = Date.now() + 3 * 60e3;      // GitHub asked us to slow down: wait, the next round sends everything
        if (manual) hooks.toast('Sync failed: ' + e.message, true); else console.log('[imbbloh sync]', e.message);
      } finally { running = false; }
    }
    setTimeout(() => run(), 3000);
    setInterval(() => { if (!document.hidden) run(); }, 2 * 60e3);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) run(); });
    return {
      run, on: () => !!token(),
      enable: (t) => { put('imb-sync-token', t.trim()); localStorage.removeItem('imb-sync-gist'); return run(true); },
      disable: () => { ['imb-sync-token', 'imb-sync-gist', 'imb-sync-meta', 'imb-sync-at', 'imb-sync-err'].forEach((k) => _rem.call(localStorage, k)); },
      status: () => ({ at: +get('imb-sync-at') || 0, err: get('imb-sync-err') || '' }),
    };
  })();

  /* ================= QUICK REPLIES ================= */
  const QR = (() => {
  const P = 'wqr';

  /* ================= PRESET REPLIES =================
   * Copied from "Carousell Quick Reply - imbbloh" 5.55.69 (reply buttons + FAQ answers).
   * Photos are file names in the same folder the Carousell script uses (Downloads/carousell).
   * To update after editing in Carousell: Carousell ⚙ → Export, then here ⚙ → Import. */
  const DEFAULTS = {
    "pills": [
      {
        "label": "GTA 6",
        "key": "gta6",
        "text": "Info in listing description. Do take a look! 😊\n\nWS 🟢📞 8️⃣5️⃣2️⃣8️⃣ 2️⃣7️⃣1️⃣2️⃣\nTE 🔵📞 imbbloh",
        "files": [],
        "color": "#E60012",
        "textColor": "#ffffff"
      },
      {
        "label": "Switch Premium",
        "key": "sp",
        "text": "Hi! Lee here 👋 Guide attached — please take a look first, including the info below.\n🟰 🟰 🟰 🟰 🟰 🟰 🟰 🟰 🟰 🟰\n🕹️ Switch — Premium Version\n🔹 Account provided to download game — play using your own profile.\n🔹 Prices are listed in the description.\n🔹 Download guide is attached above.",
        "files": [
          "premium1.jpg",
          "premium2.jpg"
        ],
        "color": "#E60012",
        "textColor": "#ffffff"
      },
      {
        "label": "Switch Normal",
        "key": "sn",
        "text": "Hi! Lee here 👋 Guide attached — please take a look first, including the info below.\n🟰 🟰 🟰 🟰 🟰 🟰 🟰 🟰 🟰 🟰\n🕹 Switch – Normal Version\n🔸 Account provided to download game — play on provided profile only.\n🔸 Play offline only — Airplane Mode ON.\n🔸 Prices are listed in the description.\n🔸 Download guide is above.\nAny questions feel free to ask, otherwise let me know when ready for payment! 😊",
        "files": [
          "normal1.jpg",
          "normal2.jpg",
          "normal3.jpg"
        ],
        "color": "#E60012",
        "textColor": "#ffffff"
      },
      {
        "label": "PS Premium",
        "key": "pp",
        "text": "Hi! Lee here 👋\nGuide attached — please take a look first, including the info below.\n🟰 🟰 🟰 🟰 🟰 🟰 🟰 🟰 🟰 🟰\n🕹️ PlayStation— Premium Version\n🔹 Account provided to download game — play using your own profile.\n🔹 Prices are listed in the description.\n🔹 Download guide is attached — please take a look!",
        "files": [
          "pspremium1.jpg",
          "pspremium2.jpg"
        ],
        "color": "#003791",
        "textColor": "#ffffff"
      },
      {
        "label": "PS Normal",
        "key": "pn",
        "text": "Hi! Lee here 👋 Guide attached — please take a look first, including the info below.\n🟰 🟰 🟰 🟰 🟰 🟰 🟰 🟰 🟰 🟰\n🕹️ PlayStation— Normal Version\n🔸 Account provided to download game — play on provided profile only.\n🔸 Internet required to play.\n🔸 Prices are listed in the description.\n🔸 Download guide is attached above.\nAny questions feel free to ask, otherwise let me know when ready for payment! 😊",
        "files": [
          "psnormal1.jpg",
          "psnormal2.jpg"
        ],
        "color": "#003791",
        "textColor": "#ffffff"
      },
      {
        "label": "Digital Code",
        "key": "dc",
        "text": "Info in listing description. Do take a look! 😊\n\nDigital Code = Send you game key only, no accounts.\n\nWS 🟢📞 8️⃣5️⃣2️⃣8️⃣ 2️⃣7️⃣1️⃣2️⃣\nTE 🔵📞 imbbloh",
        "files": [],
        "color": "#FFD400",
        "textColor": "#1a1a1a"
      },
      {
        "label": "Redeem",
        "key": "redeem",
        "text": "Hi there! 👋\nPlease redeem your game code on your Nintendo Switch by following the steps below:\n▶️ 1. Launch the Nintendo eShop on your Nintendo Switch console.\n\n▶️ 2. Scroll down to the last option and select “番号の入力 (Enter Code)”.\n\n▶️ 3. Enter the game code below:\n🔑 {code}\n———————————————\n▶️ 4. After redeemed all the codes, search for the game title shown below and click purchase.\n🎮 Game: {game}\n\n⚠️ Important: Please redeem the code first, then search for and purchase the game in the eShop.",
        "files": [
          "redeem.jpg"
        ],
        "color": "#FFD400",
        "textColor": "#1a1a1a"
      },
      {
        "label": "Payment",
        "key": "pay",
        "text": "If you'd like to get anything else, just let me know 😊\nThe payment QR code is attached above. Once you've made the payment, please:\n1. Attach a screenshot of your payment here for reference.",
        "files": [
          "payment_imbbloh.jpg"
        ],
        "color": "#e5e7eb",
        "textColor": "#1a1a1a"
      }
    ],
    "faqs": [
      {
        "label": "Access code typed",
        "key": "otp",
        "text": "Thanks! 😊 Please stay on that screen (don't press Back) and wait — we'll send you the OTP shortly 🙏",
        "files": []
      },
      {
        "label": "Order status",
        "key": "status",
        "text": "Hi, your order is being processed 😊 We'll update you here once it's ready — thanks for your patience! 🙏",
        "files": []
      },
      {
        "label": "Account country (Digital Code)",
        "key": "funds",
        "text": "Hi! 😊 No worries — please follow Step 1 in the guide above to change your Nintendo account country/region to '{country}' first\n(you can change it back after redeeming the code).\n\n💰 If you have balance credit funds in your eShop (e.g. USD), let us know the exact balance — we'll check and advise if can be spent to $0.",
        "files": []
      },
      {
        "label": "Code vs Premium",
        "key": "codediff",
        "text": "Digital Code vs Premium Version vs Normal Version - What's the difference?\n\n🔑 Digital Code\n* We send you an eShop code to redeem on your OWN Nintendo account (Redeem on eShop).\n* Game stays on your OWN account.\n\n🟢 Premium Version\n* Account provided to download the game.\n* Play using your own profile.\n* Provided account do not remove.\n\n🟡 Normal Version\n* Account provided to download the game.\n* Play on the provided profile only.\n* Switch: Play offline only - Airplane Mode ON.\n* PlayStation: Internet required to play.\n\nPrices are listed in the description.",
        "files": []
      },
      {
        "label": "How to pay",
        "key": "howpay",
        "text": "Info in listing description. Do take a look! 😊\nWS 🟢📞 8️⃣5️⃣2️⃣8️⃣ 2️⃣7️⃣1️⃣2️⃣\nTE 🔵📞 imbbloh",
        "files": []
      },
      {
        "label": "Game file size",
        "key": "size",
        "text": "Hi! 😊 Each game takes up a different amount of storage. Here's how to check the exact size:\n\n1️⃣ Tap the Nintendo eShop link in our listing description.\n2️⃣ On the Nintendo page, scroll down to \"About this item\".\n3️⃣ Look for \"Game file size\" (see the photo above) — that's the space you'll need.\n\n🔍 Quicker way: just Google \"{game} game size\" — the size usually shows up right in the search results (Google is your best friend here 😄).\n\n💡 Tips:\n• Leave some extra space for game updates / DLC.\n• Check your free space: System Settings → Data Management.\n• Not enough space? You can add a microSD card (Switch 1) or microSD Express card (Switch 2).",
        "files": [
          "game_file_size.png"
        ]
      },
      {
        "label": "Price question",
        "key": "price",
        "text": "Prices are in the listing description, please take a look 😊\nOr refer to the full catalog via the link on my profile page 👇",
        "files": [
          "full_catalog1.png",
          "full_catalog2.jpg"
        ]
      }
    ],
    "countries": [
      "Japan",
      "Australia",
      "Brazil",
      "Canada",
      "Hong Kong",
      "Mexico",
      "United States"
    ]
  };

  /* ---------- storage (this browser, web.whatsapp.com) ---------- */
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const clone = (o) => JSON.parse(JSON.stringify(o));
  const getData = () => { const d = lsGet(P + '-data', null); return d && Array.isArray(d.pills) ? d : clone(DEFAULTS); };
  const setData = (d) => lsSet(P + '-data', d);
  const autoSend = () => lsGet(P + '-autosend', false);
  const collapsed = () => lsGet(P + '-collapsed', false);

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const low = (s) => String(s || '').toLowerCase();

  /* ---------- turn a Carousell settings export into replies here ---------- */
  const stripBot = (t) => String(t || '').replace(/\n*🤖[^\n]*\s*$/u, '');   // the "🤖 automated message" line is for Carousell auto-replies only
  function fromCarousell(cfg) {
    if (!cfg || !Array.isArray(cfg.groups)) throw new Error('not a Carousell Quick Reply settings file');
    const pills = cfg.groups.flatMap((g) => (g.items || []).map((it) => ({
      label: it.label, key: it.key || '', text: stripBot(it.text), files: it.files || [], color: g.color || '#e5e7eb', textColor: g.textColor || '#1a1a1a',
    }))).filter((p) => p.label && (p.text.trim() || p.files.length));
    const seen = new Set();
    const faqs = (cfg.keywordReplies || []).filter((r) => r.enabled !== false && String(r.text || '').trim())
      .map((r) => ({ label: r.name || 'Reply', key: r.key || '', text: stripBot(r.text), files: r.files || [] }))
      .filter((r) => { const k = r.text.trim(); if (seen.has(k)) return false; seen.add(k); return true; });   // two FAQs with the same text → one
    return { pills, faqs, countries: cfg.countries && cfg.countries.length ? cfg.countries : DEFAULTS.countries };
  }

  /* ---------- photos: read from your folder, kept in this browser after the first read ---------- */
  function idb(mode, fn) {
    return new Promise((resolve, reject) => {
      const open = indexedDB.open(P + '-photos', 1);
      open.onupgradeneeded = () => open.result.createObjectStore('kv');
      open.onerror = () => reject(open.error);
      open.onsuccess = () => {
        try {
          const tx = open.result.transaction('kv', mode);
          const req = fn(tx.objectStore('kv'));
          tx.oncomplete = () => resolve(req && req.result);
          tx.onerror = () => reject(tx.error);
        } catch (e) { reject(e); }
      };
    });
  }
  const idbGet = (k) => idb('readonly', (s) => s.get(k)).catch(() => null);
  const idbSet = (k, v) => idb('readwrite', (s) => s.put(v, k)).catch(() => {});

  async function pickFolder() {
    if (!window.showDirectoryPicker) throw new Error('Folder access needs Chrome or Edge');
    const h = await window.showDirectoryPicker({ id: 'wqr-photos', mode: 'read', startIn: 'downloads' });
    await idbSet('dir', h);
    return h;
  }
  async function folder(interactive) {
    const h = await idbGet('dir');
    if (h) {
      let p = await h.queryPermission({ mode: 'read' });
      if (p !== 'granted' && interactive) p = await h.requestPermission({ mode: 'read' });
      if (p === 'granted') return h;
      if (!interactive) return null;
    }
    return interactive ? pickFolder() : null;
  }
  // cached copies first (no prompt); the folder is only asked for when a photo isn't cached yet
  async function readPhotos(names) {
    const out = [], missing = [];
    for (const n of names) { const f = await idbGet('file:' + n); if (f) out.push(f); else { out.push(null); missing.push(n); } }
    if (!missing.length) return out;
    if (!window.showDirectoryPicker) throw new Error('Photo ' + missing.map((n) => '"' + n + '"').join(', ') + ' not added on this device yet – add it in ⚙ → Photos');
    const dir = await folder(true);
    for (let i = 0; i < names.length; i++) {
      if (out[i]) continue;
      try {
        const f = await (await dir.getFileHandle(names[i])).getFile();
        await idbSet('file:' + names[i], f);
        out[i] = f;
      } catch { throw new Error('Photo "' + names[i] + '" is not in the chosen folder'); }
    }
    return out;
  }
  async function refreshPhotos() {   // ⚙ → re-read every photo from the folder (after you change a picture)
    const d = getData(), names = [...new Set([...d.pills, ...d.faqs].flatMap((r) => r.files || []))];
    const dir = await folder(true);
    let n = 0; const miss = [];
    for (const name of names) {
      try { await idbSet('file:' + name, await (await dir.getFileHandle(name)).getFile()); n++; } catch { miss.push(name); }
    }
    return { n, miss };
  }

  /* ---------- WhatsApp page helpers ---------- */
  const isVisible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const findComposer = () => document.querySelector('#main footer div[contenteditable="true"]') || document.querySelector('footer div[contenteditable="true"]');
  const editables = () => [...document.querySelectorAll('div[contenteditable="true"]')];
  // the image preview's caption box ("Add a caption"): a new editable outside the chat footer, sidebar and our own windows
  const findNewCaptionBox = (before) => editables().filter((el) => !before.has(el) && !el.closest('#side') && !el.closest('#' + P + '-modal') &&
    !(el.closest('#main') && el.closest('footer')) && isVisible(el)).pop() || null;
  async function waitFor(fn, timeout = 5000, step = 100) {
    const end = Date.now() + timeout;
    while (Date.now() < end) { const v = fn(); if (v) return v; await sleep(step); }
    return null;
  }
  function pasteInto(target, dt) {
    target.focus();
    target.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }
  function dropOn(target, dt) {
    for (const type of ['dragenter', 'dragover', 'drop']) target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
  }
  async function insertText(box, text) {
    if (!text) return;
    const dt = new DataTransfer(); dt.setData('text/plain', text);
    pasteInto(box, dt);
    await sleep(200);
    if (!box.textContent.trim()) { box.focus(); document.execCommand('insertText', false, text); await sleep(150); }
  }
  // image preview send button is labelled "Send 1 selected" etc. (checked Dec 2026)
  function findSendButton(withMedia) {
    const sel = withMedia ? '[role="button"][aria-label^="Send"][aria-label$="selected"]'
      : '#main footer [aria-label="Send"], #main footer [data-icon="send"], #main footer [data-icon="wds-ic-send-filled"]';
    const el = [...document.querySelectorAll(sel)].filter(isVisible)[0];
    return el ? el.closest('[role="button"], button') || el : null;
  }
  const chatName = () => { const h = document.querySelector('#main header span[dir="auto"]'); return h ? h.textContent.trim() : ''; };

  /* ---------- toast ---------- */
  function toast(msg, isErr) {
    let t = document.getElementById(P + '-toast');
    if (!t) { t = document.createElement('div'); t.id = P + '-toast'; document.body.appendChild(t); }
    t.textContent = msg; t.className = isErr ? 'err show' : 'show';
    clearTimeout(t._h); t._h = setTimeout(() => (t.className = isErr ? 'err' : ''), isErr ? 4000 : 2600);
  }

  /* ---------- {code} {game} {country} {buyer} ---------- */
  function fillCodes(text, codes) {   // same as the Carousell script: several codes → one 🔑 line each
    const list = codes.map((c) => c.trim().toUpperCase()).filter(Boolean);
    return String(text).split('\n').map((line) => {
      if (!line.includes('{code}')) return line;
      if (list.length <= 1) return line.replace(/\{code\}/g, list[0] || '');
      return list.map((c) => line.replace(/\{code\}/g, c)).join('\n');
    }).join('\n');
  }
  // asks only for what the reply needs → resolves with the finished text, or null if cancelled
  // ---------- Collection message (🚚 button on the bar) ----------
  const COLLECT_DEFAULT = "Hi{name}, thanks for your order! 😊\n*Your item is ready for collection!* Please choose one option:\n\n🧸 *Self-Collection – Woodlands (S730615)*\n• Weekdays after 8:00 pm; weekends subject to availability\n• Do arrange collection date & time with our chat\n• Please bring your own bag if you need one{selfpay}\n\n🚚 *Courier Delivery*\n{courier}\n\nFor delivery, PayNow the total and send us the screenshot. We'll pack the items & share the tracking number once shipped.\n\n_If we don't hear from you within a week of this message, the items may be released to other buyers._";
  // your saved copy that is just the previous wording → use the new default
  try { const sv = localStorage.getItem('imb-collect'); if (sv && sv.includes("_If we do not hear from you within a week from notification, we will release the items to others first._")) localStorage.setItem('imb-collect', sv.replace("_If we do not hear from you within a week from notification, we will release the items to others first._", "_If we don't hear from you within a week of this message, the items may be released to other buyers._")); if (localStorage.getItem('imb-collect') === "Hi{name}, thanks for your order! 😊\n*Your item is ready for collection!* Please choose one option:\n\n🧸 *Self-Collection – Woodlands (S730615)*\n• Weekdays after 8:00 pm; weekends subject to availability\n• Do arrange collection date & time with our chat\n• Please bring your own bag if you need one{selfpay}\n\n🚚 *Courier Delivery*\n{courier}\n\nFor delivery, PayNow the total and send us the screenshot. We'll pack the items & share the tracking number once shipped.\n\n_If we don't hear from you within a week of this message, the items may be released to other buyers._") localStorage.removeItem('imb-collect'); } catch {}
  try { if (localStorage.getItem('imb-collect') === "Hi{name}, thanks for your order! 😊\n*Your item is ready for collection!* Please choose one option:\n\n🧸 *Self-Collection – Woodlands (S730615)*\n• Weekdays after 8:00 pm; weekends subject to availability\n• Do arrange collection date & time with our chat\n• Please bring your own bag if you need one{selfpay}\n\n🚚 *Courier Delivery*\n{courier}\n\nFor delivery, PayNow the total and send us the screenshot. We'll pack the items & share the tracking number once shipped.") localStorage.removeItem('imb-collect'); } catch {}
  const collectTpl = () => localStorage.getItem('imb-collect') || COLLECT_DEFAULT;
  const PAYNOW = 'Paynow.PNG';      // sent with the Collection message (saved in ⚙ → Collection → PayNow picture)
  const moneyS = (n) => '$' + (Math.round(n * 100) / 100).toString();
  function fillCollect(text, fee, bal, name) {
    const lines = [];
    if (fee > 0) lines.push('• Courier fee: *' + moneyS(fee) + '*');
    if (bal > 0) lines.push('• Balance: *' + moneyS(bal) + '*');
    if (fee > 0 && bal > 0) lines.push('• *Total to pay: ' + moneyS(fee + bal) + '*');
    if (!lines.length) lines.push('• Free delivery – nothing more to pay');
    return text.replace(/\{courier\}/g, lines.join('\n'))
      .replace(/\{selfpay\}/g, bal > 0 ? '\n• Balance *' + moneyS(bal) + '* to be paid upon collection' : '')
      .replace(/\{name\}/g, name ? ' ' + name : '')
      .replace(/\{fee\}/g, moneyS(fee)).replace(/\{balance\}/g, moneyS(bal)).replace(/\{total\}/g, moneyS(fee + bal));
  }
  function askVars(text, quick) {
    const need = { code: /\{code\}/.test(text), game: /\{game\}/.test(text), country: /\{country\}/.test(text), money: /\{(courier|selfpay|fee|balance|total)\}/.test(text) };
    text = text.replace(/\{buyer\}/g, chatName());
    const info = need.money || /\{name\}/.test(text) ? hooks.chatOrderInfo() : null;
    if (!need.money) text = text.replace(/\{name\}/g, info && info.name ? ' ' + info.name : '');
    if (!need.code && !need.game && !need.country && !need.money) return Promise.resolve(text);
    // straight away: last courier fee + this chat's balance, no box (only when the chat has an open order)
    if (quick && need.money && !need.code && !need.game && !need.country && info && info.found)
      return Promise.resolve(fillCollect(text, Math.max(0, parseFloat(localStorage.getItem('imb-fee') || '4') || 0), info.bal, info.name));
    return new Promise((resolve) => {
      const countries = getData().countries || ['Japan'];
      const m = modal('<h2>Fill in the reply</h2>' +
        (need.code ? '<label>🔑 Game code(s), one per line</label><textarea class="c" rows="3" style="text-transform:uppercase;font-family:monospace" placeholder="XXXX-XXXX-XXXX-XXXX"></textarea>' : '') +
        (need.game ? '<label>🎮 Game title</label><input type="text" class="g">' : '') +
        (need.country ? '<label>Country</label><select class="k">' + countries.map((c) => '<option>' + esc(c) + '</option>').join('') + '</select>' : '') +
        (need.money ? '<label>🚚 Courier fee ($) – remembered for next time</label><input type="number" min="0" step="0.5" class="fee" value="' + esc(localStorage.getItem('imb-fee') || '4') + '">' +
          '<label>Balance to pay ($)' + (info && info.found ? ' – from this chat\'s order' : ' – no open order found in this chat') + '</label><input type="number" min="0" step="0.5" class="bal" value="' + esc(String(info ? info.bal : 0)) + '">' : '') +
        '<div class="row"><span class="hint" style="flex:1">Ctrl+Enter = continue · Esc = cancel</span><button class="x">Cancel</button><button class="primary go">Continue</button></div>');
      const done = (v) => { m.remove(); resolve(v); };
      const go = () => {
        let t = text;
        if (need.code) { const codes = m.querySelector('.c').value.split(/\n+/).map((x) => x.trim()).filter(Boolean); if (!codes.length) return m.querySelector('.c').focus(); t = fillCodes(t, codes); }
        if (need.game) t = t.replace(/\{game\}/g, m.querySelector('.g').value.trim());
        if (need.country) t = t.replace(/\{country\}/g, m.querySelector('.k').value);
        if (need.money) {
          const fee = Math.max(0, parseFloat(m.querySelector('.fee').value) || 0), bal = Math.max(0, parseFloat(m.querySelector('.bal').value) || 0);
          localStorage.setItem('imb-fee', String(fee));
          t = fillCollect(t, fee, bal, info && info.name);
        }
        done(t);
      };
      m.querySelector('.go').onclick = go;
      m.querySelector('.x').onclick = () => done(null);
      m.addEventListener('keydown', (e) => { if (e.key === 'Escape') done(null); else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) go(); });
      const first = m.querySelector('textarea, input, select'); if (first) first.focus();
    });
  }


  // ---------- AI agent ⇄ My reply ----------
  // WhatsApp Business' reply-mode picker in the message box ("AI agent ▾"). To send a quick reply in a chat your AI agent
  // is handling, switch to "My reply", send, then switch back to "AI agent".
  const MODES = /^(AI agent|Suggestions|My reply)\b/i;
  const press = (el) => { for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window })); };
  const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  // the picker can be a button with the mode's name, or (in My reply mode) a smaller control: look for both
  const MODE_LABEL = /ai\s*agent|my\s*reply|suggestions|reply\s*mode|response\s*mode|ai\s*mode/i;
  function modeButton() {
    const f = document.querySelector('#main footer'); if (!f) return null;
    const clickables = [...f.querySelectorAll('button, [role="button"], [role="combobox"], [aria-haspopup]')].filter(vis);
    return clickables.find((b) => MODES.test((b.innerText || b.textContent || '').trim()))
      || clickables.find((b) => MODE_LABEL.test((b.getAttribute('aria-label') || '') + ' ' + (b.getAttribute('title') || '')))
      || (() => { const t = [...f.querySelectorAll('span, div')].find((e) => vis(e) && MODES.test((e.innerText || e.textContent || '').trim()) && (e.innerText || e.textContent || '').trim().length < 20);
                  return t ? (t.closest('button, [role="button"], [aria-haspopup], [tabindex]') || t) : null; })();
  }
  const currentMode = () => {
    const b = modeButton(); if (!b) return '';
    const m = ((b.innerText || b.textContent || '') + ' ' + (b.getAttribute('aria-label') || '')).trim().match(/AI agent|Suggestions|My reply/i);
    return m ? m[0] : (findComposer() ? 'My reply' : '');
  };
  // Only one of the toolkit's menu jobs may run at a time (AI agent switch / add to list): two open menus close each other.
  async function setMode(name) {
    for (let t = 0; t < 40 && window.__imbMenuJob === 'list'; t++) await sleep(200);
    window.__imbMenuJob = 'mode'; window.__imbModeAt = Date.now();
    try { return await setModeNow(name); } finally { window.__imbMenuJob = ''; window.__imbModeAt = Date.now(); }
  }
  async function setModeNow(name) {
    const b = modeButton(); if (!b) return false;
    if (currentMode().toLowerCase() === name.toLowerCase()) return true;
    press(b);
    const opt = await waitFor(() => {
      const cands = [...document.querySelectorAll('[role="menuitem"], [role="menuitemradio"], [role="option"], [role="radio"], li, button, div[tabindex]')]
        .filter((el) => vis(el) && !el.closest('#main footer') && new RegExp('^\\s*' + name + '\\b', 'i').test(el.innerText || el.textContent || ''));
      return cands.sort((a, c) => (a.innerText || '').length - (c.innerText || '').length)[0];
    }, 2500);
    if (!opt) { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); return false; }
    press(opt);
    return !!(await waitFor(() => currentMode().toLowerCase() === name.toLowerCase() || (name === 'My reply' && findComposer()) || (name === 'AI agent' && !findComposer() && document.querySelector('#main footer')), 2500));
  }
  // WhatsApp hands the chat to "My reply" by itself a few seconds after you send a message (seen live: ~6 s later).
  // For the next 40 s, put it back on AI agent whenever that happens (same chat only, at most 3 times).
  function keepAgent() {
    const title = (document.querySelector('#main header span[title]') || {}).title || (document.querySelector('#main header') || {}).innerText;
    const t0 = Date.now(); let fixes = 0, busyFix = false;
    const iv = setInterval(async () => {
      const now = (document.querySelector('#main header span[title]') || {}).title || (document.querySelector('#main header') || {}).innerText;
      if (Date.now() - t0 > 40e3 || now !== title || fixes >= 3) return clearInterval(iv);
      if (busyFix || !/my reply/i.test(currentMode())) return;
      busyFix = true; fixes++;
      if (await setMode('AI agent')) toast('✓ Back to AI agent');
      busyFix = false;
    }, 700);
  }
  // after a quick reply in an AI-agent chat: switch back once the message has gone
  function backToAgentAfterSend(sentAlready) {
    const t0 = Date.now(), box = findComposer();
    const done = async () => {
      for (const wait of [800, 1500, 2500]) {                 // WhatsApp redraws the box after sending: try a few times
        await sleep(wait);
        if (await setMode('AI agent')) { toast('✓ Sent – back to AI agent'); return keepAgent(); }
      }
      const f = document.querySelector('#main footer');
      console.log('[imbbloh] could not switch back to AI agent. Footer controls:', f && [...f.querySelectorAll('button, [role="button"], [aria-haspopup]')].map((b) => (b.getAttribute('aria-label') || '') + ' | ' + (b.innerText || '').trim().slice(0, 30)));
      toast('Sent – switch the box back to "AI agent" yourself', true);
    };
    if (sentAlready) return done();
    const iv = setInterval(() => {
      const c = findComposer();
      const empty = !c || !(c.innerText || c.textContent || '').trim();
      const preview = document.querySelector('[role="button"][aria-label^="Send"][aria-label$="selected"]');
      if (!document.querySelector('#main') || Date.now() - t0 > 3 * 60e3) return clearInterval(iv);     // chat changed or gave up
      if (empty && !preview && Date.now() - t0 > 1500) { clearInterval(iv); done(); }
    }, 700);
  }

  /* ---------- send ---------- */
  let busy = false;
  async function send(reply, opt = {}) {
    if (busy) return;
    let wasAgent = false;
    if (!findComposer()) {
      if (!document.querySelector('#main footer')) return toast('Open a chat first', true);
      const mode = currentMode();
      if (!(await setMode('My reply')) || !findComposer()) return toast('Your AI agent is handling this chat – switch the box to "My reply" first', true);
      wasAgent = /AI agent/i.test(mode);
    }
    busy = true;
    try {
      // photos first: the folder prompt (first time only) needs your click to still be "fresh"
      let files = [];
      if ((reply.files || []).length) files = await readPhotos(reply.files);
      const text = await askVars(reply.text || '', opt.quick);
      if (text == null) return;
      const composer = findComposer();
      if (!composer) return toast('Open a chat first', true);

      if (files.length) {
        const before = new Set(editables());
        const dt = new DataTransfer(); files.forEach((f) => dt.items.add(f));
        pasteInto(composer, dt);
        let box = await waitFor(() => findNewCaptionBox(before), 2500);
        if (!box) { dropOn(document.querySelector('#main') || document.body, dt); box = await waitFor(() => findNewCaptionBox(before), 3500); }
        if (!box) return toast("Couldn't open the image preview. WhatsApp may have changed its page.", true);
        await sleep(250);
        await insertText(box, text);
      } else {
        await insertText(composer, text);
      }

      if (autoSend() || opt.send) {
        await sleep(400);
        const btn = await waitFor(() => findSendButton(files.length > 0), 2000);
        if (btn) { btn.click(); toast('✓ Sent: ' + reply.label); if (wasAgent) backToAgentAfterSend(true); }
        else toast("Couldn't find the send button. Press Enter to send", true);
      } else { toast('Ready. Press Enter to send' + (wasAgent ? ' – it switches back to AI agent after' : '')); if (wasAgent) backToAgentAfterSend(false); }
    } catch (e) {
      console.error('[' + P + ']', e);
      if (wasAgent) setMode('AI agent');      // something went wrong: hand the chat back to the AI agent
      toast(e && e.name === 'AbortError' ? 'Folder not chosen, so no photos sent' : 'Error: ' + e.message, true);
    } finally { busy = false; }
  }

  /* ---------- styles ---------- */
  const css = document.createElement('style');
  css.textContent = `
  #${P}-toast{position:fixed;left:50%;bottom:90px;transform:translateX(-50%);background:#111b21;color:#fff;padding:8px 14px;border-radius:8px;font:13px -apple-system,Segoe UI,sans-serif;z-index:2147483646;opacity:0;transition:opacity .2s;pointer-events:none}
  #${P}-toast.show{opacity:1} #${P}-toast.err{background:#c0392b}
  #${P}-modal{position:fixed;inset:0;background:rgba(0,0,0,.4);z-index:2147483645;display:flex;align-items:center;justify-content:center;font:13px/1.4 -apple-system,Segoe UI,Roboto,sans-serif;color:#111b21}
  #${P}-modal .box{background:#fff;border-radius:12px;width:440px;max-width:92vw;max-height:88vh;overflow:auto;padding:16px 18px;box-shadow:0 10px 40px rgba(0,0,0,.3)}
  #${P}-modal h2{font-size:16px;margin:0 0 8px}
  #${P}-modal label{display:block;font-size:12px;font-weight:600;margin:10px 0 4px}
  #${P}-modal input[type=text],#${P}-modal textarea,#${P}-modal select{width:100%;box-sizing:border-box;border:1px solid #d1d7db;border-radius:6px;padding:6px 8px;font:inherit}
  #${P}-modal .row{display:flex;gap:6px;align-items:center;margin-top:12px;flex-wrap:wrap}
  #${P}-modal button{font:inherit;border:1px solid #d1d7db;background:#fff;border-radius:6px;padding:5px 12px;cursor:pointer}
  #${P}-modal button.primary{background:#00a884;border-color:#00a884;color:#fff}
  #${P}-modal .hint{color:#667781;font-size:12px}
  #${P}-modal .plist{display:flex;flex-wrap:wrap;gap:6px;margin-top:6px}
  #${P}-modal .ph{font-size:12px;padding:4px 9px;color:#92400e;background:#fef3c7;border-color:#fde68a}
  #${P}-modal .paynow.ok{color:#166534;background:#dcfce7}
  #${P}-modal .ph.ok{color:#166534;background:#dcfce7;border-color:#bbf7d0}`;
  document.head.appendChild(css);

  function modal(html) {
    document.getElementById(P + '-modal')?.remove();
    const m = document.createElement('div');
    m.id = P + '-modal';
    m.innerHTML = '<div class="box">' + html + '</div>';
    // keep WhatsApp's own shortcuts out while typing here
    ['keydown', 'keyup', 'keypress', 'paste'].forEach((ev) => m.addEventListener(ev, (e) => e.stopPropagation()));
    document.body.appendChild(m);
    return m;
  }

  /* ---------- ⚙ settings ---------- */
  async function openSettings() {
    const d = getData(), h = await idbGet('dir');
    const names = [...new Set([...d.pills, ...d.faqs].flatMap((r) => r.files || []))];
    let cached = 0; for (const n of names) if (await idbGet('file:' + n)) cached++;
    const hasPay = !!(await idbGet('file:' + PAYNOW));
    const m = modal('<h2>WhatsApp Quick Reply</h2>' +
      '<label style="font-weight:normal"><input type="checkbox" class="auto"' + (autoSend() ? ' checked' : '') + '> Send automatically (leave off to check the message and press Enter yourself)</label>' +
      (window.showDirectoryPicker
        ? '<label>Photos</label><div class="hint">Folder: ' + (h ? esc(h.name) : 'not chosen yet') + ' · ' + cached + ' of ' + names.length + ' photos saved in this browser</div>' +
          '<div class="row"><button class="pick">Choose photo folder</button><button class="ref">Re-read all photos</button></div>'
        : '<label>Photos</label><div class="hint">' + cached + ' of ' + names.length + ' photos added on this device. Tap a photo name to choose its picture (from Photos or Files), or add several at once from Files – they match by file name.</div>' +
          '<div class="plist">' + (await Promise.all(names.map(async (n) => '<button class="ph' + ((await idbGet('file:' + n)) ? ' ok' : '') + '" data-n="' + esc(n) + '">' + ((await idbGet('file:' + n)) ? '✓ ' : '+ ') + esc(n) + '</button>'))).join('') + '</div>' +
          '<div class="row"><button class="many">Add several from Files…</button></div>') +
      '<label>🚚 Collection message</label><div class="row" style="align-items:center"><span>PayNow picture</span><button class="paynow' + (hasPay ? ' ok' : '') + '">' + (hasPay ? '✓ Paynow.PNG – change' : '+ Choose Paynow.PNG') + '</button><span class="hint">sent with the message</span></div><div class="row" style="align-items:center"><span>Courier fee $</span><input type="number" min="0" step="0.5" class="cfee" style="width:90px" value="' + esc(localStorage.getItem('imb-fee') || '4') + '"><span class="hint">used by the 🚚 Collection button (0 = free delivery)</span></div><label style="font-weight:normal"><input type="checkbox" class="collauto"' + (lsGet('imb-collect-auto', false) ? ' checked' : '') + '> Send straight away when I click 🚚 Collection (uses the last courier fee and the buyer\'s balance; if the chat has no open order, it still asks first)</label>' +
      '<textarea class="coll" rows="7" style="width:100%;font-size:12.5px">' + esc(collectTpl()) + '</textarea><div class="hint">{name} = buyer\'s name · {courier} = courier fee / balance / total lines · {selfpay} = balance line for self-collection (left out when fully paid). <a href="#" class="collrst">Reset to default</a></div>' +
      '<label>Pinned on the bar</label><input type="text" class="pins" value="' + esc((JSON.parse(localStorage.getItem('imb-pins') || 'null') || ['pay', 'sp']).join(', ')) + '"><div class="hint">Shortcuts of the replies to show as buttons, e.g. pay, sp, redeem</div>' + '<label>Replies</label><div class="hint">' + d.pills.length + ' buttons, ' + d.faqs.length + ' answers. To update them after editing in Carousell: Carousell ⚙ → Export, then Import that file here.</div>' +
      '<div class="row"><button class="imp">Import Carousell export…</button><button class="rst">Reset to built-in replies</button></div>' +
      '<label>Sync between devices</label>' + (SYNC.on()
        ? (() => { const x = SYNC.status(); return '<div class="hint">On · ' + (x.err ? '<span style="color:#c0392b">' + esc(x.err) + '</span>' : x.at ? 'last synced ' + new Date(x.at).toLocaleTimeString('en-SG', { hour: 'numeric', minute: '2-digit' }) : 'not synced yet') + '. Excluded chats, item names, pinned replies, replies, orders and shipped orders are shared; photos stay on each device.</div>' +
            '<div class="row"><button class="snow">Sync now</button><button class="soff">Turn off on this device</button></div>'; })()
        : '<div class="hint">Share excluded chats, item names, pinned replies, replies and orders between your PC and iPad through a private GitHub Gist. Create a token with only the <b>gist</b> permission (<a href="https://github.com/settings/tokens/new?scopes=gist&description=WhatsApp%20Toolkit%20sync" target="_blank">create token</a>), then paste the same token on each device.</div>' +
          '<div class="row"><input type="password" class="stok" placeholder="Paste GitHub token" style="flex:1"><button class="son primary">Turn on</button></div>') +
      '<label>Orders</label><div class="hint">New order notes are picked up in the chat you have open. Scan all chats reads your older chats once (unread chats are skipped so they stay unread). Completed (archived) chats drop off by themselves every few minutes.</div>' +
      '<label style="font-weight:normal"><input type="checkbox" class="autolist"' + (hooks.listsOn() ? ' checked' : '') + '> Put chats into WhatsApp lists by status – they show on your phone too. Create lists named Ready, Collection, Delivery and Shipped in WhatsApp first; the toolkit only ticks them (done when a chat is open).</label>' +
      '<label style="font-weight:normal"><input type="checkbox" class="autoscan"' + (lsGet('imb-autoscan', true) ? ' checked' : '') + '> When WhatsApp Web opens, scan the chats that have new messages by itself (not again within 10 min; click anywhere to stop it)</label>' +
      '<div class="row"><button class="scanall">Scan all chats</button><button class="ordset">Item names, excluded chats, CSV import…</button></div>' +
      (hooks.chatTitle() ? '<div class="row"><button class="excl">' + (hooks.isExcluded(hooks.chatTitle()) ? '✓ Include this chat (' + esc(hooks.chatTitle()) + ') in orders again' : '🚫 Exclude this chat (' + esc(hooks.chatTitle()) + ') from orders') + '</button></div>' : '') +
      '<div class="row"><span style="flex:1"></span><button class="primary cls">Close</button></div>');
    if (m.querySelector('.son')) m.querySelector('.son').onclick = async () => { const t = m.querySelector('.stok').value; if (!t.trim()) return toast('Paste the token first', true); await SYNC.enable(t); openSettings(); };
    if (m.querySelector('.snow')) m.querySelector('.snow').onclick = async () => { await SYNC.run(true); openSettings(); };
    if (m.querySelector('.soff')) m.querySelector('.soff').onclick = () => { SYNC.disable(); toast('Sync turned off on this device'); openSettings(); };
    m.querySelector('.autolist').onchange = (e) => hooks.setListsOn(e.target.checked);
    m.querySelector('.autoscan').onchange = (e) => lsSet('imb-autoscan', e.target.checked);
    m.querySelector('.scanall').onclick = () => { m.remove(); hooks.scanAll(); };
    m.querySelector('.ordset').onclick = () => { m.remove(); hooks.orderSettings(); };
    const ex = m.querySelector('.excl');
    if (ex) ex.onclick = () => { const t = hooks.chatTitle(), on = !hooks.isExcluded(t); hooks.setExcluded(t, on); toast(on ? '🚫 This chat is excluded from orders' : '✓ This chat counts as orders again'); openSettings(); };
    m.querySelector('.paynow').onclick = () => {
      const fi = document.createElement('input'); fi.type = 'file'; fi.accept = 'image/*';
      fi.onchange = async () => { const f = fi.files[0]; if (!f) return; await idbSet('file:' + PAYNOW, new File([f], PAYNOW, { type: f.type || 'image/png' })); toast('✓ PayNow picture saved'); openSettings(); };
      fi.click();
    };
    m.querySelector('.cfee').onchange = (e) => { const v = Math.max(0, parseFloat(e.target.value) || 0); localStorage.setItem('imb-fee', String(v)); toast('✓ Courier fee set to $' + v); };
    m.querySelector('.collauto').onchange = (e) => { lsSet('imb-collect-auto', e.target.checked); };
    m.querySelector('.coll').onchange = (e) => { const v = e.target.value.trim(); if (v && v !== COLLECT_DEFAULT) localStorage.setItem('imb-collect', v); else localStorage.removeItem('imb-collect'); toast('✓ Collection message saved'); };
    m.querySelector('.collrst').onclick = (e) => { e.preventDefault(); localStorage.removeItem('imb-collect'); m.querySelector('.coll').value = COLLECT_DEFAULT; toast('Collection message reset'); };
    m.querySelector('.pins').onchange = (e) => { localStorage.setItem('imb-pins', JSON.stringify(e.target.value.split(',').map((x) => x.trim().replace(/^\//, '')).filter(Boolean))); hooks.changed(); };
    m.querySelector('.auto').onchange = (e) => lsSet(P + '-autosend', e.target.checked);
    m.querySelector('.cls').onclick = () => m.remove();
    m.addEventListener('mousedown', (e) => { if (e.target === m) m.remove(); });
    const choose = (multi) => new Promise((res) => { const fi = document.createElement('input'); fi.type = 'file'; fi.accept = 'image/*'; fi.multiple = multi; fi.onchange = () => res([...fi.files]); fi.click(); });
    m.querySelectorAll('.ph').forEach((b) => b.onclick = async () => {
      const [f] = await choose(false); if (!f) return;
      await idbSet('file:' + b.dataset.n, new File([f], b.dataset.n, { type: f.type || 'image/jpeg' })); toast('✓ ' + b.dataset.n + ' added'); openSettings();
    });
    if (m.querySelector('.many')) m.querySelector('.many').onclick = async () => {
      const fs = await choose(true); let n = 0;
      for (const f of fs) if (names.includes(f.name)) { await idbSet('file:' + f.name, f); n++; }
      toast(n ? '✓ ' + n + ' photo(s) added' : 'None of those file names match the replies – tap a photo name to pick it instead', !n); openSettings();
    };
    if (m.querySelector('.pick')) m.querySelector('.pick').onclick = async () => { try { await pickFolder(); const r = await refreshPhotos(); toast(r.miss.length ? r.n + ' photos read · missing: ' + r.miss.join(', ') : '✓ ' + r.n + ' photos read', !!r.miss.length); openSettings(); } catch (e) { if (e.name !== 'AbortError') toast('Error: ' + e.message, true); } };
    if (m.querySelector('.ref')) m.querySelector('.ref').onclick = async () => { try { const r = await refreshPhotos(); toast(r.miss.length ? r.n + ' photos read · missing: ' + r.miss.join(', ') : '✓ ' + r.n + ' photos read', !!r.miss.length); openSettings(); } catch (e) { if (e.name !== 'AbortError') toast('Error: ' + e.message, true); } };
    m.querySelector('.imp').onclick = () => {
      const fi = document.createElement('input'); fi.type = 'file'; fi.accept = '.json,application/json';
      fi.onchange = async () => {
        try { const nd = fromCarousell(JSON.parse(await fi.files[0].text())); setData(nd); hooks.changed(); toast('✓ Imported ' + nd.pills.length + ' buttons, ' + nd.faqs.length + ' answers'); openSettings(); }
        catch (e) { toast('Import failed: ' + e.message, true); }
      };
      fi.click();
    };
    const rst = m.querySelector('.rst');
    rst.onclick = () => {
      if (!rst.dataset.sure) { rst.dataset.sure = '1'; rst.textContent = 'Click again to reset'; return; }
      localStorage.removeItem(P + '-data'); hooks.changed(); toast('✓ Built-in replies restored'); openSettings();
    };
  }

  hooks.toast = toast;
  const collectNow = () => lsGet('imb-collect-auto', false);
  async function collect() {
    if (!(await idbGet('file:' + PAYNOW))) { toast('Add your PayNow picture first: ⚙ → 🚚 Collection message → PayNow picture', true); return openSettings(); }
    return send({ text: collectTpl(), files: [PAYNOW], label: 'Collection' }, collectNow() ? { quick: true, send: true } : {});
  }
  return { getData, send, openSettings, toast, collect };
  })();

  /* ================= ORDERS ================= */
  const ORD = (() => {
  const P = 'wor';

  /* ================= STARTING LIST =================
   * Orders read from your active chats on 21 Dec 2026. A chat's newer order note replaces its line(s) here. */
  const BASELINE = [];   // your starting list is kept in your browser, not in this public file

  /* Short names in your notes → the item name used in the summary (first match wins). Edit in ⚙. */
  const DEFAULT_ALIASES = [
    'santa hat = Pikachu Ears Santa Hat Keychain',
    'christmas tree = Christmas Tree Pikachu',
    'tree = Christmas Tree Pikachu',
    'clodsire = Clodsire Pikachu Plush',
    'figurine = Blind Box Pikachu Christmas Figurine',
    'blind box = Blind Box Pikachu Christmas Keychain',
    'porygon = Porygon Pikachu Keychain',
    'snow = Snow Pikachu Keychain',
    'cookie = Cookie Pikachu Keychain',
    'exceed = EXCEED Model Trinity RX-78-2',
    'trinity = EXCEED Model Trinity RX-78-2',
    'fenrir = In ERA+ RMD 1/72 Fenrir',
    'nemesis = Nemesis PO',
    'fat cat = Fat Cat 1/100 MG AZU RX-78-2',
    'fatcat = Fat Cat 1/100 MG AZU RX-78-2',
    'gta = GTA 6 PS5 empty box + poster',
    'led = LED Unit add-on',
    'codes = PS codes',
  ].join('\n');

  /* ---------- storage ---------- */
  const lsGet = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  // The starting list lives in your browser (localStorage), so the script on GitHub carries no buyer names or numbers.
  // A copy of the script that still has the list built in saves it once, the first time it runs.
  if (BASELINE.length && localStorage.getItem(P + '-baseline') == null) lsSet(P + '-baseline', BASELINE);
  const baseline = () => lsGet(P + '-baseline', null) || BASELINE;
  const notes = () => lsGet(P + '-notes', {});              // { chatKey: { chat, at, text, items, name, phone, bal } } – latest order note per chat
  const archivedAt = () => lsGet(P + '-archived', {});      // { chatKey: when first seen missing from your chat list }
  const aliasText = () => lsGet(P + '-aliases', DEFAULT_ALIASES);
  const excluded = () => lsGet(P + '-excluded', {});        // { chatKey: chat title } – chats you've taken out of the orders
  const manual = () => lsGet(P + '-manual', {});           // { id: { chat, buyer, items:[{item,qty}], bal, date, at, del? } } – orders you added by hand
  const addrs = () => lsGet(P + '-addr', {});            // { chatKey: { addr, at, since } } – the delivery address, saved once per order
  const statusSet = () => lsGet(P + '-status', {});        // { chatKey: { s, at } } – status you set by hand (a newer automatic one wins)
  function setStatus(key, s) { const m = statusSet(); m[key] = { s, at: Date.now() }; lsSet(P + '-status', m); }
  function saveManual(id, o) { const m = manual(); m[id] = { ...o, at: Date.now() }; lsSet(P + '-manual', m); }
  function setExcluded(key, title, on) { const ex = excluded(); if (on) ex[key] = title || key; else delete ex[key]; lsSet(P + '-excluded', ex); }

  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const low = (s) => String(s || '').toLowerCase();
  const digits = (s) => String(s || '').replace(/\D/g, '');
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const money = (n) => (n == null || n === '' || isNaN(+n) ? '' : '$' + (+n % 1 ? (+n).toFixed(2) : +n));
  const fmtDate = (t) => { const v = typeof t === 'number' ? t : Date.parse(t); return isNaN(v) ? '' : new Date(v).toLocaleDateString('en-GB', { day: '2-digit', month: 'short' }); };
  // one key per chat: its number when the name is a number, else the name
  const chatKey = (title) => { const d = digits(title); return d.length >= 8 ? d.slice(-8) : low(title).trim(); };

  /* ---------- reading an order note ---------- */
  const reEsc = (x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  function aliasOf(name) {
    const n = low(name);
    for (const line of (aliasText() + '\n' + DEFAULT_ALIASES).split('\n')) {
      const m = line.split('='); if (m.length < 2) continue;
      const k = low(m[0]).trim(); if (k && new RegExp('(^|[^a-z0-9])' + reEsc(k) + '([^a-z0-9]|$)').test(n)) return m.slice(1).join('=').trim();
    }
    return null;
  }
  // Item name → summary name. A short name counts when the item starts with it ("gta 6 empty box" → gta) or makes up most of it,
  // so "codes" doesn't swallow "Mario Kart codes". A name that already is a summary name stays as it is.
  const canon = (name) => {
    const n = String(name).trim().replace(/\s+/g, ' '), ln = low(n);
    const lines = (aliasText() + '\n' + DEFAULT_ALIASES).split('\n').map((l) => l.split('=')).filter((m) => m.length >= 2 && m[0].trim())
      .map((m) => [low(m[0]).trim(), m.slice(1).join('=').trim()]);
    const exact = lines.find(([k, v]) => k === ln) || lines.find(([k, v]) => low(v) === ln); if (exact) return exact[1];
    for (const [k, v] of lines)
      if (new RegExp('(^|[^a-z0-9])' + reEsc(k) + '([^a-z0-9]|$)').test(ln) && (ln.startsWith(k) || k.length >= ln.length * 0.4)) return v + variantOf(n, k, v);
    return n;
  };
  // a variant of a product is its own item: "Exceed Trinity (G3 Colour)" ≠ "Exceed Trinity" – anything in brackets,
  // or colour/version words left over after the product's own words
  const VARIANT = /\b(?:g\d+|colou?rs?|clear|ver(?:sion)?\.?|limited|special|edition|metallic|chrome|gold|silver|pearl|titanium|matte|glossy|glow|black|white|red|blue|pink|green|purple|yellow|ka|evolution|mk\s?\w+|ii|iii|iv|v\d)\b/i;
  function variantOf(raw, key, sum) {
    const br = (raw.match(/[(\[]([^)\]]+)[)\]]/) || [])[1];
    const own = new Set((key + ' ' + low(sum)).split(/[^a-z0-9]+/).filter(Boolean));
    const rest = raw.replace(/[(\[][^)\]]*[)\]]/g, ' ').split(/\s+/).filter((w) => w && !own.has(low(w).replace(/[^a-z0-9]/g, ''))).join(' ').trim();
    const q = br ? br.trim() : VARIANT.test(rest) ? rest : '';
    return q && !low(sum).includes(low(q)) ? ' (' + q.replace(/\b\w/g, (c) => c.toUpperCase()) + ')' : '';
  }
  const PHONE = /(?:\+?65[\s-]?)?\b([689]\d{3})[\s-]?(\d{4})\b/;
  const BAL = /\bbal\b\.?\s*:?\s*(.*)$/i;
  // Your note, e.g.  "Porygon x2 / Alex / 81234567 / Bal $25+$30"  or  "Fatcat / Sam Tan / 8123 4567 / Bal $20"
  function parseNote(text) {
    const t = String(text || '').trim();
    if (!t || t.length > 400) return null;
    // also drop labels in front of the item: "Items ordered and Quantity: Porygon x1", "Item: …", "Order: …"
    const lines = t.split(/\n| \/ |\s\/\s/).map((l) => l.trim().replace(/^[•·●▪◦*\-–]+\s*/, '').replace(/[,;]+$/, '').trim()
      .replace(/^(?:items?(?:\s+ordered)?(?:\s+(?:and|&)\s+quantit(?:y|ies))?|orders?|ordered|products?)\s*[:\-–]\s*(?=\S)/i, '')).filter(Boolean);
    if (lines.length < 2 || lines.length > 12) return null;
    let bal = null, phone = '', name = '';
    const items = [];
    for (const l of lines) {
      const b = l.match(BAL);
      if (b) { const ns = (b[1].match(/\d+(?:\.\d+)?/g) || []).map(Number); bal = ns.reduce((s, x) => s + x, 0); continue; }
      if (/^(?:fully\s+paid|paid(?:\s+in\s+full)?|full\s+payment(?:\s+received)?)\.?$/i.test(l)) { bal = 0; continue; }   // a line saying "Paid" = nothing left to pay
      // "Porygon x2", and also a word after the quantity: "Nemesis x1 PO" → Nemesis PO x1
      const it = l.match(/^(.{2,60}?)\s*[x×]\s*(\d{1,3})(?:\s+([a-z][a-z .\-]{0,20}))?$/i);
      if (it && !/^name\b/i.test(l)) { items.push({ item: canon(it[3] ? it[1].trim() + ' ' + it[3].trim() : it[1]), qty: +it[2] }); continue; }
      // "Tree 1", "Snow 2", "2 Tree", "2x Snow": a known item name with a small number before or after it
      const q1 = l.match(/^([^\d:]{2,40}?)\s*[-–:]?\s*(\d{1,2})\s*(?:pcs?|units?)?$/i) || null, q2 = l.match(/^(\d{1,2})\s*[x×]?\s+([^\d:]{2,40})$/i);
      const qn = q1 ? [q1[1], q1[2]] : q2 ? [q2[2], q2[1]] : null;
      if (qn && aliasOf(qn[0]) && +qn[1] > 0) { items.push({ item: aliasOf(qn[0]), qty: +qn[1] }); continue; }
      const nm = l.match(/^(?:full\s*)?name\s*[:\-–]\s*(.+)$/i); if (nm) { name = name || nm[1].trim(); continue; }
      const ph = l.match(PHONE);
      if (ph) { phone = phone || ph[1] + ' ' + ph[2]; const rest = l.replace(ph[0], '').replace(/^(contact|number|no\.?|phone|hp|mobile|tel)\s*(number|no\.?)?\s*[:\-–]?\s*/i, '').replace(/^[\s:\-–]+|[\s:\-–]+$/g, '').trim(); if (rest && !name && !/\d/.test(rest) && rest.length < 40) name = rest; continue; }
      // an item name on its own line, no "x2" ("Christmas Tree", "Porygon", …) = 1 of it. Only names you've listed count,
      // and only lines without digits, so addresses and names aren't taken as items.
      if (!/\d/.test(l) && l.length <= 40 && !/:/.test(l)) { const known = aliasOf(l); if (known) { items.push({ item: known, qty: 1 }); continue; } }
    }
    if (bal == null && !(items.length && phone)) return null;     // not an order note: needs "Bal …", or items + a number
    if (!items.length) {                                           // "Fatcat / Name / Bal $20": the first line is the item
      const first = lines[0];
      const known = aliasOf(first);                                // only a known item name counts here ("Alex / 8123 4567 / Bal $25" is not an item)
      if (!known || PHONE.test(first) || BAL.test(first) || first.length > 60) return null;
      items.push({ item: known, qty: 1 });
    }
    if (!name) { const cand = lines.find((l) => !BAL.test(l) && !PHONE.test(l) && !aliasOf(l) && !/[x×]\s*\d{1,3}$/i.test(l) && !/\d{3,}/.test(l) && l !== lines[0] && l.length < 40 && !/:/.test(l)); name = cand || ''; }
    return { items, name, phone, bal };
  }

  /* Your AI agent's order confirmation, e.g. "Thanks Alex! … Your Porygon Pikachu Keychain x1 is secured with the $20 deposit — balance $30 + $4 courier".
   * Counts only when it confirms a payment/deposit AND names a known item (so price quotes and FAQs don't count). */
  const CONFIRM = /got your (paynow |paylah |payment |transfer )?(receipt|payment|transfer|note that the \$?\d+(\.\d+)? deposit)|payment received|received your (payment|transfer|deposit|paynow)|is (now )?secured with|secured with (the |your )?\$?\d+|deposit (is |has been )?received|locking in \d+/i;
  function parseAiGameOrder(t) {
    const g = t.match(/game title\s*:\s*([^\n]+)/i); if (!g) return null;
    const paidM = t.match(/amount paid\s*:\s*\$\s*(\d+(?:\.\d+)?)/i);
    if (!paidM && !CONFIRM.test(t)) return null;                     // only once it says what was paid
    const ver = (t.match(/version\s*:\s*([^\n]+)/i) || [])[1];
    const con = (t.match(/console(?: model)?\s*:\s*([^\n]+)/i) || [])[1];
    const titles = g[1].split(/\s*(?:,|&|\+| and )\s*/).map((x) => x.trim()).filter(Boolean);
    const nm = t.match(/verify,\s*([^:\n]{1,30}):/i) || t.match(/^(?:thanks|perfect|great|got it|noted)[,!]?\s+([A-Z][\w ]{1,20}?)(?=[!—–,.:])/);
    const bal = t.match(/balance[^$\d]{0,20}\$\s*(\d+(?:\.\d+)?)/i);
    return { items: titles.map((x) => ({ item: x + (ver ? ' (' + ver.trim() + ')' : ''), qty: 1 })), name: nm ? nm[1].trim() : '', phone: '',
      bal: bal ? +bal[1] : 0, paid: paidM ? +paidM[1] : null, console: con ? con.trim() : '', ai: true };
  }
  function parseAiOrder(text) {
    const t = String(text || '');
    const game = parseAiGameOrder(t); if (game) return game;
    if (!CONFIRM.test(t) || t.length > 1500) return null;
    const items = new Map();
    for (const seg of t.split(/[,\n\/•·;()]|\s[—–-]\s|:\s/)) {
      const item = aliasOf(seg); if (!item) continue;
      const q = seg.match(/[x×]\s*(\d{1,3})\b/i) || seg.match(/\b(\d{1,3})\s*[x×]\s/i);
      const qty = q ? +q[1] : 1;
      items.set(item, Math.max(items.get(item) || 0, qty));
    }
    if (!items.size) return null;
    let bal = null;
    if (/no balance|covers it in full|paid in full|fully paid|nothing (more )?to pay/i.test(t)) bal = 0;
    const b = t.match(/\bbalance\b(?:\s+(?:is|due|of|left|remaining|amount))?[^$\d]{0,20}\$\s*(\d+(?:\.\d+)?)([^.\n\/]*)/i);
    if (b) {
      const eq = b[2].match(/=\s*\$?\s*(\d+(?:\.\d+)?)/);
      if (eq) bal = +eq[1];
      else { const plus = b[2].match(/^\s*\+\s*\$\s*(\d+(?:\.\d+)?)/); bal = +b[1] + (plus ? +plus[1] : 0); }
    }
    const ph = t.match(PHONE), nm = t.match(/^(?:thanks|perfect|great|got it|noted)[,!]?\s+([A-Z][\w ]{1,20}?)(?=[!—–,.])/);
    return { items: [...items].map(([item, qty]) => ({ item, qty })), name: nm ? nm[1].trim() : '', phone: ph ? ph[1] + ' ' + ph[2] : '', bal, ai: true };
  }

  /* ---------- WhatsApp page ---------- */
  const isVisible = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  function openChatTitle() {
    const h = document.querySelector('#main header'); if (!h) return '';
    const NOT_NAME = /click here|contact info|group info|online|typing|last seen|recording|business account/i;   // the line under the name, not the name
    const sp = [...h.querySelectorAll('span[title]')].map((x) => x.getAttribute('title')).find((x) => x && !NOT_NAME.test(x)); if (sp) return sp;
    return String(h.innerText || h.textContent || '').split('\n').map((x) => x.trim()).find((x) => x.length > 2 && !NOT_NAME.test(x)) || '';
  }
  // clear notes saved under the header's sub-line by an earlier version
  try { const n = JSON.parse(localStorage.getItem(P + '-notes') || '{}'); let ch = false;
    for (const k of Object.keys(n)) if (/click here|contact info|group info|online|typing|last seen/i.test(k)) { delete n[k]; ch = true; }
    if (ch) localStorage.setItem(P + '-notes', JSON.stringify(n)); } catch {}
  // your own messages in the open chat that look like order notes
  // A message you sent. WhatsApp keeps changing its markup, so several signs are accepted:
  // old tick icons (data-icon "msg-check"/"msg-dblcheck"/"msg-time"), the newer svg ticks (<title>wds-ic-read / delivered / sent…),
  // the screen-reader label "You:", the outgoing bubble tail, or the .message-out class.
  function isMine(row) {
    if (row.querySelector('.message-out, [data-icon*="check"], [data-icon*="clock"], [data-icon="tail-out"], [aria-label="You:"]')) return true;
    if (row.querySelector('.message-in, [data-icon="tail-in"]')) return false;
    return [...row.querySelectorAll('svg title')].some((t) => /wds-ic-(read|delivered|sent|pending|msg|check|clock|time)|tail-out/i.test(t.textContent));
  }
  // "tracking via NinjaVan / TracxLogis / Singpost / J&T …", "tracking no", "tracking number"
  // only "tracking via <courier>" or an actual tracking number ("Tracking no: NVSGX123456"), never just the words
  // "tracking number" – the Collection message and your AI say "we will update with the tracking number"
  const SHIP = /tracking\s+via\s+([A-Za-z&][\w&.\- ]{1,20}?)(?=[.,!\n]|\s+once|\s*$)|\btracking\s+(?:no\.?|number)\s*(?:is|:|-)\s*([A-Z0-9]{8,})\b/i;
  const shipped = () => lsGet(P + '-shipped', {});
  // an earlier version took "update you with the tracking number" as shipped (no courier saved): undo those marks
  try { const sh = shipped(); let ch = false; for (const v of Object.values(sh)) if (!v.via && !v.void) { v.void = true; ch = true; } if (ch) lsSet(P + '-shipped', sh); } catch {}
  // "Your item is ready!" (not "will update once items are ready")
  // "Your item is ready (for collection)!" – not "once your items are ready", and not a message that only mentions
  // self-collection or courier delivery as later options
  const READY = /(?<!(?:once|when|until|after|if|before)\s+)\byour\s+items?\s+(?:is|are)\s+(?:now\s+)?ready\b|please\s+choose\s+one\s+option[\s\S]{0,200}self-collection/i;
  const readyAt = () => lsGet(P + '-ready', {});
  const DELIVERY = /confirm\s+(?:the\s+)?(?:above\s+)?details\s+for\s+delivery|we\s+will\s+pack\s+and\s+update/i;
  const ADDRESS = /\b(?:blk|block)\s*\d+|\bS\s?\d{6}\b|singapore\s+\d{6}\b|#\d{1,3}-\d{1,5}\b/i;     // a Singapore delivery address
  const deliveryAt = () => lsGet(P + '-delivery', {});
  // the buyer's delivery address out of a message: the "Address:" part, or the lines that look like an address,
  // then trimmed to just the address – from "Blk 12…" / "21 Toh Tuck Road…" up to the postal code
  const ST_WORD = /\b(?:street|st|road|rd|avenue|ave|drive|dr|crescent|cres|lane|ln|walk|close|way|link|park|place|pl|terrace|view|central|north|south|east|west|jalan|lorong|bukit|upper|hill|rise|grove|gardens?|heights?)\b/i;
  const POSTAL = /\b(?:singapore|s)\s?\(?\d{6}\)?|(?<![\d-])\d{6}(?![\d-])/i;
  const UNIT = /#\s?\d{1,3}\s?-\s?\d{1,5}[a-z]?/i;
  // words that end a greeting / label and can't be part of the street or condo name in front of a block number
  const LEAD_IN = /^.*(?:[:：!?]|\s[–—-]\s|\b(?:hi|hello|hey|delivery|deliver|details|for|address|courier|is|are|to|at|my|here|thanks?|you|your|please|pls|send|ship|x\s?\d+|\d+\s?x|pcs|bal(?:ance)?|name|contact|hp)\b)[,\s]*/i;
  function cleanAddress(a, labelled) {
    a = String(a || '').replace(/\s*\n\s*/g, ', ').replace(/\s{2,}/g, ' ');
    const st = a.search(/\b(?:blk|block)\s*\d+|\b\d{1,4}[a-z]?\s+(?:[a-z'.]+\s+){0,4}(?:street|st|road|rd|avenue|ave|drive|dr|crescent|cres|lane|ln|walk|close|way|link|jalan|lorong)\b/i);
    // start at the block, or at the first number that begins a street address without chat words in it
    const blk = a.search(/\b(?:blk|block)\s*\d/i); let from = blk;
    if (from < 0) for (const m of a.matchAll(/(?<![#\d-])\b\d{1,4}[a-z]?\b/gi)) { const h = a.slice(m.index).match(HOUSE); if (h && h.index === 0 && !CHATTY.test(h[0])) { from = m.index; break; } }
    if (from < 0) from = st;
    // keep what stands in front of the block when it is the street or condo ("Bedok Reservoir View, The Clearwater, blk 2, …")
    if (from > 0) {
      const lead = a.slice(0, from).replace(LEAD_IN, '');
      a = (labelled || (ST_WORD.test(lead) && !CHATTY.test(lead)) ? (labelled ? a.slice(0, from) : lead) : '') + a.slice(from);
    }
    const pc = a.match(POSTAL);
    if (pc) a = a.slice(0, pc.index + pc[0].length);
    else a = a.replace(/\s+(?:by|via|thru|through)\s+(?:courier|delivery|post|mail)\b.*$/i, '').replace(/[,.;!]?\s*(?:thanks?|thank you|tq|ty)\b.*$/i, '');
    a = a.replace(/^[,\s:–-]+|[,\s.;:–-]+$/g, '').trim();
    return a.length >= 6 ? a.slice(0, 140) : '';
  }
  // Is this really a delivery address, and not a sentence with a number in it ("Totally understand – east side to 730615")?
  // It needs a block / house number followed by a street name, plus a postal code or unit (or a postal code and a unit together).
  // Your own collection point's postal code never counts, nor does text with chat words in it.
  const OWN_POSTAL = /(?<!\d)730615(?!\d)/;
  const HOUSE = /\b(?:(?:blk|block)\s*)?\d{1,4}[a-z]?,?\s+(?:(?:[a-z'’.-]+|\d{1,2})\s+){0,5}?(?:street|st|road|rd|avenue|ave|drive|dr|crescent|cres|lane|ln|walk|close|way|link|park|place|pl|terrace|ter|view|central|north|south|east|west|jalan|jln|lorong|lor|hill|rise|grove|gardens?|heights?|boulevard|blvd|circle|loop|ring|quay|square|green|field|plains?|turn|track|vale|ridge|valley|vista|plaza|mount|sector|estate|court|promenade|circuit)\b/i;
  const CHATTY = /[$?!]|\b(?:understand|you|your|u|ur|we|us|can|could|will|would|shall|should|please|pls|from|to|if|is|are|was|have|has|side|meet|meet-?up|collect|collection|self-collect|order|ordered|deposit|balance|paid|pay|sorry|thanks?|hope|because|but|then|when|until|about|away|travel|mins?|minutes?|hours?|weeks?|days?|am|pm|today|tomorrow|slots?|ready|items?|pcs|sets?|x\d*|\d+x)\b/i;
  function isAddress(a) {
    a = String(a || ''); if (!a || OWN_POSTAL.test(a) || CHATTY.test(a)) return false;
    const pc = (a.match(/(?<![\d-])\d{6}(?![\d-])/) || [])[0], okPc = !!pc && +pc.slice(0, 2) >= 1 && +pc.slice(0, 2) <= 82, unit = UNIT.test(a), house = HOUSE.test(a);
    if (pc && !okPc) return false;
    return (house && (okPc || unit)) || (okPc && unit) || (house && /^\s*(?:blk|block)\b/i.test(a));
  }
  hooks.isAddr = isAddress;
  // "bedok reservoir view, the clearwater, blk 2" / "620 BEDOK RESERVOIR RD" → "Bedok Reservoir View, The Clearwater, Blk 2" / "620 Bedok Reservoir Rd".
  // Only for showing: the saved text stays as it was written. Names already in mixed case (McNair) are left alone.
  const KEEP_CAPS = /^(?:HDB|MRT|LRT|NUS|NTU|SMU|CBD|II|III|IV|VI)$/;
  const properAddr = (a) => String(a || '').replace(/[\p{L}\d'’]+/gu, (w, i) => {
    if (/\d/.test(w)) return /^(?:\d+(?:st|nd|rd|th))$/i.test(w) ? w.toLowerCase() : w.toUpperCase();      // 316a → 316A, s479232 → S479232
    if (KEEP_CAPS.test(w) || (w !== w.toLowerCase() && w !== w.toUpperCase())) return w;
    const l = w.toLowerCase(); return i && /^(?:of|and)$/.test(l) ? l : l.charAt(0).toUpperCase() + l.slice(1);
  });
  const addrScore = (a) => !isAddress(a) ? 0 : (a ? 1 : 0) + (POSTAL.test(a) ? 2 : 0) + (UNIT.test(a) ? 1 : 0) + (/\b(?:blk|block)\b|\d/i.test(a) && ST_WORD.test(a) ? 1 : 0);
  function findAddress(t, info = {}) {
    const lines = t.split('\n').map((l) => l.trim()).filter(Boolean);
    const isLabel = (l) => /^(?:name|contact|phone|tel|mobile|hp|bal|balance|items?|qty|quantity|remarks?|payment|total|we['’]ve|thanks?)\b/i.test(l);
    const addrish = (l) => ADDRESS.test(l) || POSTAL.test(l) || UNIT.test(l) || (ST_WORD.test(l) && /\d/.test(l));
    let i = lines.findIndex((l) => /\baddress\b\s*[:：\-]/i.test(l)), from;
    if (i >= 0) { lines[i] = lines[i].replace(/^.*?\baddress\b\s*[:：\-]\s*/i, ''); from = lines[i] ? i : i + 1; }
    else {
      const at = lines.map((l, j) => j).filter((j) => ADDRESS.test(lines[j]) || (ST_WORD.test(lines[j]) && /\d/.test(lines[j]) && !isLabel(lines[j])));
      for (const j of at) if (!/\b(?:meet|meet-?up|collect(?:ion)?|self-collect(?:ion)?|pick\s?-?up)\b/i.test(lines[j])) { const a = take(start(j)); if (isAddress(a)) return a; }
      return '';
    }
    const a = take(from, true); if (isAddress(a) || (HOUSE.test(a) && !OWN_POSTAL.test(a) && !CHATTY.test(a))) { info.labelled = true; return a; }
    return '';
    function start(i) {
      return i > 0 && ST_WORD.test(lines[i - 1]) && !ADDRESS.test(lines[i - 1]) && !isLabel(lines[i - 1]) ? i - 1 : i;
    }
    function take(from, labelled) {
      const got = [];
      for (let j = from; j < lines.length && got.length < 4; j++) {
        if (got.length && (isLabel(lines[j]) || !addrish(lines[j]))) break;
        got.push(lines[j]);
        if (POSTAL.test(lines[j])) break;                  // the postal code ends an address
      }
      return cleanAddress(got.join('\n'), labelled);
    }
  }
  const OWN_ADDR = /615\s+Woodlands\s+Ave(?:nue)?\s+4[^\n]*|(?:singapore\s+|S\s?)?\(?(?<!\d)730615(?!\d)\)?/gi;     // your collection point is not a delivery address
  const COLLECT = /collection\s+of\s+items?\b|collection\s+slots?\b[\s\S]{0,80}\b(?:confirm|booked)|self[- ]?collect(?:ion)?\s+(?:confirmed|booked)|see\s+you\s+(?:soon|at|then|tomorrow)[\s\S]{0,60}woodlands|appointment[\s\S]{0,40}woodlands/i;
  const collectAt = () => lsGet(P + '-collect', {});     // { chatKey: { at, via } }
  function rereadNotes() {
    try {
      const all = notes(); let ch = 0;
      for (const [k, cur] of Object.entries(all)) {
        const n = parseNote(cur.text) || parseAiOrder(cur.text); if (!n) continue;
        if (JSON.stringify(n.items) !== JSON.stringify(cur.items) || n.bal !== cur.bal || n.name !== cur.name) { all[k] = { ...cur, ...n }; ch++; }
      }
      if (ch) lsSet(P + '-notes', all);
    } catch (e) { console.log('[' + P + '] reread', e); }
  }
  setTimeout(rereadNotes, 0);
  function scanOpenChat() {
    const main = document.querySelector('#main'); if (!main) return 0;
    const title = openChatTitle(); if (!title) return 0;
    const key = chatKey(title);
    if (excluded()[key]) return 0;
    let found = 0, lastAt = 0;
    for (const row of main.querySelectorAll('[role="row"]')) {
      if (!isMine(row)) continue;     // only messages you sent
      // WhatsApp wraps phone numbers and links in their own selectable-text span INSIDE the message text,
      // so take only the outermost spans – otherwise "8123 4567" alone is read as the message.
      const sels = [...row.querySelectorAll('span.selectable-text')].filter((s) => !s.closest('[aria-label*="Quoted" i], .quoted-mention, [data-testid*="quoted"]')
        && !(s.parentElement && s.parentElement.closest('span.selectable-text')));
      const pre0 = row.querySelector('[data-pre-plain-text]');
      const m0 = pre0 && pre0.getAttribute('data-pre-plain-text').match(/\[(\d{1,2}):(\d{2})\s?([ap]m), (\d+)\/(\d+)\/(\d{4})\]/i);
      const at0 = m0 ? new Date(+m0[6], +m0[5] - 1, +m0[4], (+m0[1] % 12) + (/p/i.test(m0[3]) ? 12 : 0), +m0[2]).getTime() : (lastAt || Date.now());
      if (m0) lastAt = at0;
      // buyer booked self-collection: your (or your AI's) "Collection of item / Tomorrow, 8:00 - 8:10 pm" booking,
      // "collection slot … confirmed", "see you at …" → status Collection. Read from the whole bubble: booking cards have no plain text.
      const rowText = row.innerText || row.textContent || '';
      if (COLLECT.test(rowText) && !READY.test(rowText)) {
        const cl = collectAt(), cur = cl[key];
        const when = (rowText.match(/collection of items?\s*\n\s*([^\n]{3,40})/i) || [])[1] || '';
        if (!cur || (m0 && cur.at < at0)) { cl[key] = { at: at0, when: when.trim() }; lsSet(P + '-collect', cl); found++; }
        continue;
      }
      if (!sels.length) continue;
      // your shipping message ("Do note above for tracking via NinjaVan …") → the order before it is fulfilled
      const allText = sels.map((x) => x.innerText || x.textContent || '').join('\n');
      // buyer chose courier: your "confirm above details for delivery" / "we will pack and update…" message,
      // or a note of yours with a delivery address → status Delivery (checked before Ready: an address note is also an order note)
      const noOwnAddr = allText.replace(OWN_ADDR, '');
      // the buyer's delivery address: saved once per order. Kept until a new order from this buyer,
      // unless the saved one is incomplete (no postal code / unit) and a fuller one turns up.
      {
        // an "Address:" line in a message with the delivery details is the confirmed address: it replaces anything picked up
        // from an ordinary message, and a later confirmation (the buyer corrected it) replaces an earlier one
        const info = {}, ad = findAddress(noOwnAddr, info), conf = !!info.labelled && (DELIVERY.test(allText) || /delivery\s+(?:address|details)/i.test(allText)), good = (c) => !!c && (c.ok || isAddress(c.addr));
        if (ad) {
          const all = addrs(), cur = all[key], since = (notes()[key] || {}).since || 0;
          const newOrder = cur && since && (cur.since || 0) < since && at0 >= since;
          if (!good(cur) || newOrder || (conf ? !cur.conf || (at0 >= cur.at && ad !== cur.addr) : !cur.conf && addrScore(ad) > addrScore(cur.addr) && addrScore(cur.addr) < 5)) { all[key] = { addr: ad, at: at0, since, ...(isAddress(ad) ? {} : { ok: 1 }), ...(conf ? { conf: 1 } : {}) }; lsSet(P + '-addr', all); found++; }
        }
      }
      if (!READY.test(allText) && (DELIVERY.test(allText) || (ADDRESS.test(noOwnAddr) && findAddress(noOwnAddr)))) {   // (the Collection message itself mentions packing and your address)
        const dv = deliveryAt(), cur = dv[key];
        if (!cur || cur.at < at0) { dv[key] = { ...(cur || {}), at: at0 }; lsSet(P + '-delivery', dv); found++; }
        if (!ADDRESS.test(noOwnAddr) || !(parseNote(allText))) continue;          // an address note is still read as the order note below
      }
      { const rd = readyAt(); if (m0 && rd[key] && !rd[key].void && rd[key].at === at0 && !READY.test(allText)) { rd[key].void = true; lsSet(P + '-ready', rd); found++; } }   // marked by an older, looser rule
      // your "ready for collection" message (🚚 Collection) → order status Ready
      if (READY.test(allText)) {
        const rd = readyAt(), cur = rd[key];
        if (!cur || cur.at < at0) { rd[key] = { at: at0 }; lsSet(P + '-ready', rd); found++; }
        continue;
      }
      const sh = allText.match(SHIP);
      if (sh) {
        const shp = shipped(), cur = shp[key];
        if (!cur || cur.at < at0) { shp[key] = { at: at0, via: (sh[1] || (sh[2] ? 'tracking ' + sh[2] : 'shipped')).trim() }; lsSet(P + '-shipped', shp); found++; }
        continue;
      }
      let text = '', n = null;
      for (const sel of sels.slice().reverse()) {                    // newest text block first
        const t = sel.innerText || sel.textContent || '';
        n = parseNote(t) || parseAiOrder(t); if (n) { text = t; break; }
      }
      if (!n) continue;
      const pre = row.querySelector('[data-pre-plain-text]');
      const m = pre && pre.getAttribute('data-pre-plain-text').match(/\[(\d{1,2}):(\d{2})\s?([ap]m), (\d+)\/(\d+)\/(\d{4})\]/i);
      const at = m ? new Date(+m[6], +m[5] - 1, +m[4], (+m[1] % 12) + (/p/i.test(m[3]) ? 12 : 0), +m[2]).getTime() : Date.now();
      const all = notes(), cur = all[key];
      if (cur && cur.at > at) {                                                          // keep only the newest note of the chat…
        const same = JSON.stringify((cur.items || []).map((i) => [canon(i.item), i.qty]).sort()) === JSON.stringify(n.items.map((i) => [canon(i.item), i.qty]).sort());
        if (same && (!cur.since || cur.since > at)) { cur.since = at; lsSet(P + '-notes', all); found++; }   // …but an older note for the same items = when the order started
        continue;
      }
      if (cur && cur.at === at && cur.text === text && JSON.stringify(cur.items) === JSON.stringify(n.items) && cur.bal === n.bal && cur.name === n.name) continue;   // nothing new
      const sameOrder = cur && JSON.stringify((cur.items || []).map((i) => [canon(i.item), i.qty]).sort()) === JSON.stringify(n.items.map((i) => [canon(i.item), i.qty]).sort());
      all[key] = { chat: title, at, text, ...n, bal: n.bal == null && sameOrder ? cur.bal : n.bal, since: sameOrder ? (cur.since || cur.at) : at };
      lsSet(P + '-notes', all);
      found++;
    }
    if (found) render();
    return found;
  }

  // every chat in your (non-archived) list: { key: {title, unread} }
  let lastList = null, listing = false;

  // Archived chats, read quietly from WhatsApp Web's own saved data in this browser (no scrolling): each chat there has an
  // "archive" flag, and the contact list maps WhatsApp's internal chat ids to phone numbers. Read-only.
  function idbAll(db, store) { return new Promise((res, rej) => { const q = db.transaction(store, 'readonly').objectStore(store).getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => rej(q.error); }); }
  let archOk = false;      // archived chats were read since this page opened
  async function readArchivesQuiet() {
    let db;
    try {
      db = await new Promise((res, rej) => { const r = indexedDB.open('model-storage'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); r.onblocked = () => rej(new Error('blocked')); });
      db.onversionchange = () => db.close();
      if (!db.objectStoreNames.contains('chat') || !db.objectStoreNames.contains('contact')) return false;
      const [chats, contacts] = await Promise.all([idbAll(db, 'chat'), idbAll(db, 'contact')]);
      if (!chats.length) return false;
      const pn = {};
      for (const c of contacts) if (c.id && /@lid$/.test(c.id) && c.phoneNumber) pn[c.id] = String(c.phoneNumber).replace(/\D/g, '').slice(-8);
      const state = {};                                   // chatKey → archived?
      for (const c of chats) {
        const id = String(c.id || ''); let k = null;
        if (/@c\.us$/.test(id)) k = id.replace(/@.*/, '').replace(/\D/g, '').slice(-8);
        else if (/@lid$/.test(id)) k = pn[id] || null;
        if (k && k.length === 8) state[k] = !!c.archive;
      }
      const arch = archivedAt(), now = Date.now(); let changed = false;
      for (const k of new Set([...baseline().map((o) => chatKey(o.chat || o.phone)), ...Object.keys(notes())])) {
        if (!(k in state)) continue;                      // not found: leave it as it is
        if (state[k] && !arch[k]) { arch[k] = now; changed = true; }
        if (!state[k] && arch[k]) { delete arch[k]; changed = true; }
      }
      if (changed) lsSet(P + '-archived', arch);
      lsSet(P + '-listAt', now); archOk = true;
      return true;
    } catch (e) { console.log('[' + P + '] quiet archive check', e && e.message); return false; }
    finally { try { db && db.close(); } catch {} }
  }

  async function readChatList() {
    const pane = document.querySelector('#pane-side'); if (!pane || listing) return null;
    listing = true;
    const top = pane.scrollTop, seen = {};
    try {
      // small steps and a longer wait: WhatsApp only draws the rows on screen, and a row it hasn't drawn yet
      // must not look like an archived chat
      for (let y = 0; y <= pane.scrollHeight + 250; y += 250) {
        pane.scrollTop = y; await sleep(400);
        for (const r of pane.querySelectorAll('[role="listitem"], [role="row"]')) {
          const sp = r.querySelector('span[title]'); const title = sp && sp.getAttribute('title'); if (!title) continue;
          const txt = String(r.innerText || r.textContent || '');
          // last-message preview without the time/day (that changes on its own) – tells whether the chat has new messages
          const sig = txt.split('\n').map((l) => l.trim()).filter((l) => l && !/^(\d{1,2}:\d{2}\s*(am|pm)?|yesterday|today|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{1,2}\/\d{1,2}\/\d{2,4}|\d+)$/i.test(l)
            // … and without list labels, tick icons and "typing…", which change without any new message
            && !/^(ready|collection|delivery|shipped|ai responding|ai handoff|typing…|typing\.\.\.|online|recording audio…|(status|wds|ic|msg|psa)-[\w-]+)$/i.test(l.replace(/\u200e/g, ''))).join('|');
          seen[chatKey(title)] = { title, sig, unread: /unread message/i.test(txt.split('\n')[0]) };
        }
      }
    } finally { pane.scrollTop = top; listing = false; }
    const n = Object.keys(seen).length, prev = lsGet(P + '-listCount', 0);
    if (n < 3 || n < prev * 0.7) return null;           // list not fully loaded – don't treat anything as archived
    lsSet(P + '-listCount', n);
    lastList = seen;
    // a chat with orders that's no longer in the list has been archived → those orders are completed
    const arch = archivedAt(), now = Date.now();
    // One-time repair: an earlier version could miss rows and mark chats that are still in your list as completed.
    if (!lsGet(P + '-archFix1', false)) { for (const k of Object.keys(arch)) if (seen[k]) delete arch[k]; lsSet(P + '-archFix1', true); }
    // A chat counts as archived only when it's missing from your list on two checks at least 2 minutes apart.
    const miss = lsGet(P + '-missing', {});
    for (const k of new Set([...baseline().map((o) => chatKey(o.chat || o.phone)), ...Object.keys(notes())])) {
      if (seen[k]) { delete miss[k]; delete arch[k]; continue; }      // still in your chat list → not completed (also undoes a wrong mark)
      if (!miss[k]) { miss[k] = now; continue; }                       // first time missing: wait for the next check
      if (now - miss[k] < 2 * 60e3) continue;
      if (!arch[k]) arch[k] = now;             // archived → completed
    }
    lsSet(P + '-missing', miss);
    lsSet(P + '-archived', arch);
    lsSet(P + '-listAt', now);
    return seen;
  }

  async function openChatByTitle(title, phone, opt = {}) {
    const pane = document.querySelector('#pane-side');
    const want = chatKey(title || phone);
    // slow machines (the cloud watcher) need longer for the list to draw while scrolling, and a second look
    const slow = lsGet('imb-watcher', false), wait = slow ? 700 : 200;
    if (pane) for (let pass = 0; pass < (slow ? 2 : 1); pass++) {
      for (let y = 0; y <= pane.scrollHeight; y += 400) {
        pane.scrollTop = y; await sleep(wait);
        const span = [...pane.querySelectorAll('span[title]')].find((s) => chatKey(s.getAttribute('title')) === want);
        if (span) {
          if (opt.skipUnread) { const row = span.closest('[role="row"], [role="listitem"]'); if (row && /unread message/i.test(String(row.innerText || '').split('\n').join(' '))) return false; }
          const r = span.getBoundingClientRect();
          for (const ev of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) {
            const C = ev.startsWith('pointer') ? PointerEvent : MouseEvent;
            span.dispatchEvent(new C(ev, { bubbles: true, cancelable: true, clientX: r.x + 5, clientY: r.y + 5, button: 0 }));
          }
          return true;
        }
      }
    }
    if (opt.quiet) return false;                           // (cloud watcher: never navigate away / show toasts)
    const d = digits(phone || title);
    if (d.length >= 8) { toast('Not in your chat list (archived?) – opening by number…'); location.href = 'https://web.whatsapp.com/send?phone=' + (d.length === 8 ? '65' + d : d); return true; }
    toast('Chat not found in your list', true); return false;
  }

  // ⚙ → Scan all chats: opens each read chat, scrolls back a little, picks up order notes (unread chats are skipped so they stay unread)
  let scanning = false, scanStop = false;
  // Right after WhatsApp opens, the rows' texts are still filling in (much slower on the cloud server). Comparing them too early makes
  // every chat look changed and re-reads them all, so the watcher waits until two looks in a row (nearly) agree.
  let settled = false;
  async function settledList() {
    let a = await readChatList();
    if (settled || !lsGet('imb-watcher', false)) return a;
    for (let t = 0; t < 8; t++) {
      await sleep(15e3);
      const b = await readChatList(); if (!b) continue;
      const diff = a ? Object.keys(b).filter((k) => !a[k] || a[k].sig !== b[k].sig).length : 99; a = b;
      console.log('[' + P + '] chat list settling: ' + diff + ' of ' + Object.keys(b).length + ' rows changed');
      if (diff <= 2) break;
    }
    settled = true; return a;
  }
  async function scanAll(progress, auto) {
    if (scanning) return; scanning = true; scanStop = false;
    try {
      const list = await settledList();
      if (!list) { toast('Chat list not loaded yet – try again', true); return; }
      // automatic scans open only chats whose last message changed since they were last scanned (the ⚙ button scans them all)
      // the cloud watcher keeps this record in the sync too (as short codes, not text), so linking it again doesn't mean re-reading every chat
      const cloud = lsGet('imb-watcher', false), seenBefore = cloud ? lsGet(P + '-readSig', {}) : null;
      const code = (t) => { let h = 5381; for (let i = 0; i < t.length; i++) h = ((h * 33) ^ t.charCodeAt(i)) >>> 0; return h.toString(36); };
      const sigs = lsGet(P + '-scanSig', {});
      if (cloud) for (const [k, c] of Object.entries(list)) if (seenBefore[k] && seenBefore[k].s === code(c.sig)) sigs[k] = c.sig;
      let unsaved = 0;
      const redo = new Set();
      if (!lsGet(P + '-addrFix3', false)) {
        for (const [k, a] of Object.entries(addrs())) if (list[k] && !a.conf) { redo.add(k); delete sigs[k]; if (cloud) seenBefore[k] = { s: '', at: Date.now() }; }
        lsSet(P + '-scanSig', sigs); if (cloud) lsSet(P + '-readSig', seenBefore); lsSet(P + '-addrFix3', true);
      }
      const remember = (c) => { if (!cloud) return; seenBefore[c.k] = { s: code(c.sig), at: Date.now() }; if (++unsaved >= 8) { lsSet(P + '-readSig', seenBefore); unsaved = 0; } };
      const entries = Object.entries(list).filter(([k, c]) => !auto || c.unread || sigs[k] !== c.sig).map(([k, c]) => ({ ...c, k })), skipped = [];
      if (auto && !entries.length) { progress(''); lsSet(P + '-scanAt', Date.now()); toast('✓ No new messages since the last scan'); return; }
      let i = 0, found = 0;
      if (lsGet('imb-watcher', false)) console.log('[' + P + '] chats to check: ' + entries.length + ' of ' + Object.keys(list).length + ' (' + entries.filter((c) => c.unread).length + ' unread, skipped)');
      for (const c of entries) {
        if (scanStop) { progress(''); toast('Scan stopped – ' + found + ' order note(s) picked up so far. Run it again from ⚙ any time.'); render(); return; }
        i++; progress('Scanning ' + i + ' / ' + entries.length + '…');
        try { localStorage.setItem('wor-scanProg', i + '/' + entries.length); } catch {}     // (shown on the orders page while the cloud watcher works)
        if (c.unread) { skipped.push(c.title); continue; }
        if (!(await openChatByTitle(c.title, '', { quiet: true }))) continue;   // not found: skip (never reload WhatsApp mid-scan)
        await sleep(1200);
        const main = document.querySelector('#main');
        const sc = main && [...main.querySelectorAll('div')].filter((d) => /(auto|scroll)/.test(getComputedStyle(d).overflowY) && d.scrollHeight > d.clientHeight + 20).sort((a, b) => b.clientHeight - a.clientHeight)[0];
        found += scanOpenChat();
        const reach = cloud && !redo.has(c.k) && (sigs[c.k] || seenBefore[c.k]) ? 1 : 4;      // cloud watcher: chats it has read before only need their newest messages (saves memory)
        if (sc) for (let k = 0; k < reach; k++) { sc.scrollTop = 0; await sleep(700); found += scanOpenChat(); }
        sigs[c.k] = c.sig; lsSet(P + '-scanSig', sigs); remember(c);
        if (lsGet('imb-watcher', false)) { try { await hooks.listNow(); } catch {} }   // cloud watcher: sort this chat into its WhatsApp list now
      }
      if (unsaved) lsSet(P + '-readSig', seenBefore);
      progress(''); lsSet(P + '-scanAt', Date.now()); localStorage.removeItem('wor-scanProg');
      toast('✓ Scanned ' + (entries.length - skipped.length) + (auto ? ' chat(s) with new messages · ' : ' chats · ') + found + ' order note(s) updated' + (skipped.length ? ' · skipped ' + skipped.length + ' unread' : ''));
      render();
    } finally { scanning = false; }
  }

  /* ---------- the order list: starting list + order notes, minus archived (completed) chats ---------- */
  function allOrders() {
    const n = notes(), arch = archivedAt(), out = [];
    const byChat = {};
    for (const o of baseline()) { const k = chatKey(o.chat || o.phone); (byChat[k] = byChat[k] || []).push({ ...o, item: canon(o.item), key: k, at: Date.parse(o.date) || 0, src: 'list' }); }
    for (const [k, note] of Object.entries(n)) {
      const base = byChat[k] || [];
      if (base.length && Math.max(...base.map((o) => o.at)) > note.at + 864e5) continue;   // starting list is newer than this note → keep the list
      const b0 = base[0] || {};
      // the note replaces only starting-list lines for the same items; a different item bought earlier stays an order
      const noteItems = new Set(note.items.map((it) => canon(it.item)));
      const keepBase = base.filter((o) => !noteItems.has(o.item));
      const baseBal = base.filter((o) => noteItems.has(o.item)).reduce((t, o) => t + (+o.bal || 0), 0);
      const nBal = note.bal == null && base.some((o) => noteItems.has(o.item)) ? baseBal : note.bal;
      byChat[k] = keepBase.concat(note.items.map((it, i) => ({
        date: base.length ? b0.date : (note.since || note.at), at: note.at, since: note.since || note.at, buyer: note.name || b0.buyer || note.chat, phone: note.phone ? '+65 ' + note.phone : (b0.phone || note.chat), chat: note.chat, key: k,
        item: canon(it.item), qty: it.qty, bal: i === 0 ? nBal : null, pay: nBal == null ? '' : nBal > 0 ? 'Deposit paid' : 'Paid in full',
        note: i === 0 ? note.text.replace(/\n/g, ' / ').slice(0, 140) : 'Same order', src: note.ai ? 'ai' : 'note',
      })));
    }
    for (const [id, m] of Object.entries(manual())) {
      if (m.del || !(m.items || []).length) continue;
      const k = chatKey(m.chat);
      // added by hand because the chat couldn't be read – once the real order note with the same items turns up, the note wins
      const nt = n[k]; if (nt && m.items.some((it) => nt.items.some((x) => canon(x.item) === canon(it.item)))) continue;
      (byChat[k] = byChat[k] || []).push(...m.items.map((it, i) => ({
        date: m.date || m.at, at: m.at, since: m.at, buyer: m.buyer || m.chat, phone: digits(m.chat).length >= 8 ? m.chat : '', chat: m.chat, key: k, mid: id,
        item: canon(it.item), qty: it.qty, bal: i === 0 ? (+m.bal || 0) : null, pay: +m.bal > 0 ? 'Deposit paid' : 'Paid in full',
        note: i === 0 ? 'Added by hand' : 'Same order', src: 'manual',
      })));
    }
    const ex = excluded(), shp = shipped(), rdy = readyAt(), dlv = deliveryAt(), clt = collectAt(), sts = statusSet(), ads = addrs();
    for (const [k, os] of Object.entries(byChat)) {
      if (ex[k]) continue;
      const doneAt = arch[k], sh = shp[k];
      for (const o of os) {
        const byShip = !!sh && !sh.void && sh.at >= Math.min(o.since || o.at, orderTime(o) || o.at);
        const start = o.src === 'manual' ? o.since : Math.min(o.since || o.at, orderTime(o) || o.at);
        // Delivery only after you've told the buyer the item is ready (an address in the order note is just their preference);
        // a booked collection slot counts on its own. The later choice wins.
        const rAt = rdy[k] && !rdy[k].void && rdy[k].at >= start ? rdy[k].at : 0;
        const dAt = rAt && dlv[k] && dlv[k].at >= rAt ? dlv[k].at : 0, cAt = clt[k] && clt[k].at >= start ? clt[k].at : 0;
        const r = { ...o, delivery: dAt > cAt, collect: cAt && cAt >= dAt ? (clt[k].when || 'booked') : '', ready: !!rdy[k] && !rdy[k].void && rdy[k].at >= start, done: (!!doneAt && doneAt >= start) || byShip, doneAt: byShip ? Math.max(sh.at, doneAt || 0) : doneAt, via: byShip ? (sh.via || 'shipped') : '', addr: properAddr([ads[k] && (ads[k].ok || isAddress(ads[k].addr)) ? ads[k].addr : '', cleanAddress(dlv[k] && dlv[k].addr)].find((a, i) => a && (!i || isAddress(a))) || '') };
        // a status you set by hand holds until something newer happens (a new order, or a newer message / archive)
        const ov = sts[k], autoAt = Math.max(start, rAt, dAt, cAt, byShip ? sh.at : 0, doneAt && doneAt >= start ? doneAt : 0);
        if (ov && ov.s && ov.s !== 'auto' && ov.at >= autoAt) {
          Object.assign(r, { ready: ov.s !== 'open', collect: ov.s === 'collect' ? 'set by hand' : '', delivery: ov.s === 'delivery', done: ov.s === 'shipped' || ov.s === 'done', doneAt: ov.at, via: ov.s === 'shipped' ? 'shipped' : '', manualStatus: ov.s });
        }
        out.push(r);
      }
    }
    return out;
  }

  /* ---------- CSV import (Sheet → Orders tab → download CSV) replaces the starting list ---------- */
  function parseCSV(text) {
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
      else if (c === '"') q = true;
      else if (c === ',') { row.push(cell); cell = ''; }
      else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((x) => x.trim()));
  }
  const num = (s) => { const v = String(s || '').replace(/[$,\s]/g, ''); return v === '' || isNaN(+v) ? null : +v; };
  function fromCSV(text) {
    const rows = parseCSV(text.replace(/^\uFEFF/, ''));
    const h = rows.shift().map(low);
    const col = (n) => h.findIndex((x) => x.startsWith(n));
    const c = { date: col('order date'), buyer: col('buyer'), phone: col('whatsapp'), item: col('item'), qty: col('qty'), paid: col('paid'), bal: col('balance'), pay: col('payment'), note: col('status') };
    if (c.item < 0 || c.qty < 0) throw new Error('this is not the Orders tab (needs Item and Qty columns)');
    const chats = Object.fromEntries(BASELINE.map((o) => [digits(o.phone), o.chat]));
    return rows.filter((r) => (r[c.item] || '').trim()).map((r) => {
      const phone = (r[c.phone] || '').replace(/^'/, '');
      return { date: r[c.date] || '', buyer: r[c.buyer] || '', phone, chat: chats[digits(phone)] || phone, item: r[c.item].trim(), qty: num(r[c.qty]) || 1,
        paid: num(r[c.paid]), bal: num(r[c.bal]), pay: r[c.pay] || '', note: r[c.note] || '' };
    });
  }

  /* ---------- toast + styles ---------- */
  function toast(msg, err) {
    let t = document.getElementById(P + '-toast');
    if (!t) { t = document.createElement('div'); t.id = P + '-toast'; document.body.appendChild(t); }
    t.textContent = msg; t.className = err ? 'err show' : 'show';
    clearTimeout(t._h); t._h = setTimeout(() => (t.className = err ? 'err' : ''), err ? 4500 : 3000);
  }
  const css = document.createElement('style');
  css.textContent = `
  #${P}{position:fixed;top:64px;right:16px;z-index:2147483001;width:430px;max-width:calc(100vw - 100px);max-height:calc(100vh - 180px);display:flex;flex-direction:column;background:#fff;color:#111b21;border-radius:12px;box-shadow:0 10px 36px rgba(0,0,0,.25);font:13px/1.4 -apple-system,Segoe UI,Roboto,sans-serif;overflow:hidden}
  #${P} .hd{display:flex;align-items:center;gap:8px;padding:10px 12px;border-bottom:1px solid #eef0f2}
  #${P} .hd b{font-size:15px;flex:1}
  #${P} button{font:inherit;cursor:pointer}
  #${P} .ic{border:0;background:#f0f2f5;border-radius:8px;padding:4px 9px}
  #${P} .ic:hover{background:#e2e6ea}
  #${P} .tabs{display:flex;gap:4px;padding:8px 12px 0}
  #${P} .tab{border:0;background:none;padding:5px 10px;border-radius:8px;font-weight:600;color:#667781}
  #${P} .tab.on{background:#d9fdd3;color:#111b21}
  #${P} .bar{padding:8px 12px}
  #${P} .bar input{width:100%;box-sizing:border-box;border:1px solid #d1d7db;border-radius:8px;padding:6px 8px;font:inherit;outline:none}
  #${P} .stats{display:flex;gap:6px;padding:0 12px 8px;flex-wrap:wrap}
  #${P} .stat{background:#f7f8fa;border-radius:8px;padding:5px 9px;font-size:12px;color:#667781}
  #${P} .stat b{color:#111b21;font-size:14px;margin-right:3px}
  #${P} .bd{overflow:auto;padding:0 8px 10px}
  #${P} .ih{display:flex;align-items:center;gap:8px;padding:8px;border-radius:9px;cursor:pointer}
  #${P} .ih:hover{background:#f5f6f6}
  #${P} .it.open>.ih{background:#f0f2f5}
  #${P} .qty{min-width:34px;text-align:center;background:#00a884;color:#fff;border-radius:10px;padding:2px 6px;font-weight:700}
  #${P} .done .qty{background:#d1d7db}
  #${P} .nm{flex:1;min-width:0}
  #${P} .nm small{display:block;color:#667781;font-size:11.5px}
  #${P} .arw{color:#8696a0;font-size:11px}
  #${P} .mg{font-size:11.5px;color:#8696a0;padding:2px 7px;border-radius:10px;opacity:0;white-space:nowrap}
  #${P} .ih:hover .mg,#${P} .mg.on,#${P} .mg.tgt{opacity:1}
  #${P} .mg:hover{background:#e9edef;color:#111b21}
  #${P} .mg.tgt{background:#d9fdd3;color:#166534}
  #${P} .mg.on{background:#fde2e2;color:#b91c1c}
  #${P} .buyers{padding:0 4px 6px 12px}
  #${P} .cnt{font-weight:700;font-size:15px;min-width:28px;text-align:right;color:#111b21}
  #${P} .done .cnt{color:#8696a0}
  #${P} .b.ln{padding:5px 8px}
  #${P} .b .x{color:#667781;font-weight:600}
  #${P} .b .l1,#${P} .card .l1{display:flex;align-items:center;gap:8px}
  #${P} .b .l1 b,#${P} .card .l1 b{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
  #${P} .tag{font-size:11.5px;font-weight:600;border-radius:9px;padding:1px 8px;white-space:nowrap}
  #${P} .t-dlv{background:#ede9fe;color:#5b21b6}#${P} .t-ready{background:#e0f2fe;color:#075985}#${P} .t-bal{background:#fef3c7;color:#92400e}#${P} .t-paid{background:#dcfce7;color:#166534}#${P} .t-done{background:#e5e7eb;color:#4b5563}#${P} .t-open{background:#f0f2f5;color:#54656f}
  #${P} select.stsel{appearance:none;-webkit-appearance:none;border:0;cursor:pointer;font-family:inherit;line-height:1.5;padding:1px 20px 1px 9px;background-image:linear-gradient(45deg,transparent 50%,currentColor 50%),linear-gradient(135deg,currentColor 50%,transparent 50%);background-position:calc(100% - 11px) 55%,calc(100% - 7px) 55%;background-size:4px 4px;background-repeat:no-repeat}
  #${P} select.stsel:hover{filter:brightness(.95)} #${P} select.stsel option{background:#fff;color:#111b21}
  #${P} .who{padding:2px 4px 8px}
  #${P} .card{border:1px solid #e9edef;border-radius:10px;padding:10px 12px;margin:0 4px}
  #${P} .card .l1 b{font-size:15px}
  #${P} .card .sub{color:#667781;font-size:12px;margin:2px 0 8px}
  #${P} .card ul{margin:0 0 8px;padding:0;list-style:none}
  #${P} .card li{padding:3px 0;border-top:1px solid #f0f2f5}
  #${P} .card li:first-child{border-top:0}
  #${P} .card .q{display:inline-block;min-width:26px;font-weight:700}
  #${P} .card .note{background:#f7f8fa;border-radius:8px;padding:6px 8px;color:#54656f;font-size:12px;margin-bottom:8px;white-space:pre-wrap}
  #${P} .card .acts{display:flex;gap:6px;flex-wrap:wrap}
  #${P} .sfs{display:flex;gap:6px;flex-wrap:wrap;padding:0 14px 8px}
  #${P} .sf{border:1px solid #d1d7db;background:#fff;border-radius:14px;padding:3px 10px;font:inherit;font-size:12.5px;color:#54656f;cursor:pointer}
  #${P} .sf.on{border-color:#00a884;color:#00a884;font-weight:600}
  #${P} .card .stl{font-size:12px;color:#667781;margin:2px 0 4px} #${P} .card .stl small{color:#8696a0}
  #${P} .card .sts{display:flex;gap:4px;flex-wrap:wrap;margin-bottom:10px} #${P} .card .sts .ic{font-size:12px;padding:3px 8px}
  #${P} .card .sts .ic.on{background:#00a884;color:#fff}
  #${P} .addf label{display:block;font-size:12px;color:#667781;margin:8px 0 3px}
  #${P} .addf input,#${P} .addf textarea{width:100%;box-sizing:border-box;border:1px solid #d1d7db;border-radius:6px;padding:5px 7px;font:inherit}
  #${P} .addf .two{display:flex;gap:8px} #${P} .addf .two>span{flex:1} #${P} .addf .acts{margin-top:10px}
  #${P} .ic.pri{background:#00a884;color:#fff}
  #${P} .exc{opacity:.35;cursor:pointer;margin-left:4px;font-size:12px}#${P} .exc:hover{opacity:1}
  #${P} .b{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:8px;cursor:pointer}
  #${P} .b:hover{background:#d9fdd3}
  #${P} .b .w{flex:1;min-width:0}
  #${P} .b .w small{display:block;color:#667781;font-size:11.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #${P} .pill{font-size:11px;font-weight:600;border-radius:9px;padding:1px 7px;white-space:nowrap}
  #${P} .p-full{background:#dcfce7;color:#166534}#${P} .p-dep{background:#fef3c7;color:#92400e}#${P} .p-unk{background:#dbeafe;color:#1e40af}#${P} .p-done{background:#e5e7eb;color:#4b5563}
  #${P} .new{font-size:10px;font-weight:700;color:#00a884;margin-left:4px}
  #${P} .empty{color:#8696a0;text-align:center;padding:20px}
  #${P} .set{padding:10px 12px;border-bottom:1px solid #eef0f2;background:#f7f8fa;display:flex;flex-direction:column;gap:6px;font-size:12.5px}
  #${P} .set textarea{width:100%;box-sizing:border-box;height:120px;border:1px solid #d1d7db;border-radius:8px;padding:6px;font:12px ui-monospace,Consolas,monospace}
  #${P} .ft{border-top:1px solid #eef0f2;padding:6px 12px;color:#8696a0;font-size:11.5px}
  #${P}-toast{position:fixed;left:50%;bottom:90px;transform:translateX(-50%);background:#111b21;color:#fff;padding:8px 14px;border-radius:8px;font:13px -apple-system,Segoe UI,sans-serif;z-index:2147483646;opacity:0;transition:opacity .2s;pointer-events:none}
  #${P}-toast.show{opacity:1}#${P}-toast.err{background:#c0392b}`;
  document.head.appendChild(css);

  /* ---------- panel ---------- */
  const st = { sf: '', adding: null, open: false, tab: 'items', q: '', expanded: new Set(), settings: false, progress: '', merge: '', who: '' };
  const payClass = (o) => o.done ? 'p-done' : /full/i.test(o.pay) ? 'p-full' : /deposit/i.test(o.pay) ? 'p-dep' : 'p-unk';
  const payShort = (o) => o.done ? 'Completed' : /full/i.test(o.pay) ? 'Paid' : /deposit/i.test(o.pay) ? 'Deposit' : o.pay ? 'Paid ?' : 'Check';

  // short display names: drop the words every item shares ("Keychain", "Plush" …)
  const shortItem = (x) => String(x).replace(/\s+(Keychain|Plush|Model|PS5 empty box \+ poster)$/i, '').replace(/^Blind Box Pikachu Christmas /i, 'Blind Box ');
  // when the order was placed: the order date (local day) if known, otherwise when the note was sent
  function orderTime(o) {
    if (typeof o.date === 'number') return o.date;
    const d = String(o.date || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    const t = d ? new Date(+d[1], +d[2] - 1, +d[3]).getTime() : 0;
    return t && o.at && o.at >= t && o.at - t < 864e5 ? o.at : (t || o.at || 0);   // same day as the note: the note's exact time
  }
  // one entry per buyer chat: their items, total balance, earliest date
  function byBuyer(list) {
    const m = new Map();
    for (const o of list) {
      if (!m.has(o.key)) m.set(o.key, { key: o.key, buyer: o.buyer || o.phone, phone: o.phone, chat: o.chat || o.phone, items: [], bal: 0, at: o.at, date: o.date, done: o.done, doneAt: o.doneAt, via: o.via, ready: o.ready, delivery: o.delivery, collect: o.collect, addr: o.addr || '', notes: [], mids: new Set(), ms: o.manualStatus || '' });
      const b = m.get(o.key);
      if (o.mid) b.mids.add(o.mid);
      b.ot = Math.min(b.ot || Infinity, orderTime(o));
      b.items.push({ item: o.item, qty: +o.qty || 0 }); b.bal += +o.bal || 0; b.at = Math.max(b.at || 0, o.at || 0);
      if (o.note && o.note !== 'Same order') b.notes.push(o.note);
    }
    return [...m.values()];
  }
  const itemsText = (b) => b.items.map((i) => shortItem(i.item) + (i.qty > 1 ? ' ×' + i.qty : '')).join(', ');
  const balTag = (b) => (!b.done && b.collect ? '<span class="tag t-ready" title="Self-collection: ' + esc(b.collect) + '">Collection</span> ' : !b.done && b.delivery ? '<span class="tag t-dlv" title="Courier delivery – waiting for tracking">Delivery</span> ' : !b.done && b.ready ? '<span class="tag t-ready" title="Ready-for-collection message sent">Ready</span> ' : '') + (b.done ? '<span class="tag t-done">' + (b.via && b.via !== 'shipped' ? 'Shipped · ' + esc(b.via) : b.via ? 'Shipped' : 'Completed') + '</span>' : b.bal > 0 ? '<span class="tag t-bal">Bal ' + money(b.bal) + '</span>' : '<span class="tag t-paid">Paid</span>');
  const attrs = (b) => ' data-key="' + esc(b.key) + '" data-chat="' + esc(b.chat) + '" data-phone="' + esc(b.phone) + '" data-name="' + esc(b.buyer) + '"';
  // a buyer in the Open orders / Completed lists: name and balance, items underneath
  function buyerCard(b) {
    return '<div class="b' + (b.done ? ' done' : '') + '"' + attrs(b) + ' title="Show this buyer and open the chat">' +
      '<span class="w"><span class="l1"><b>' + esc(b.buyer) + '</b>' + balTag(b) + '</span><small>' + esc(itemsText(b)) + '</small></span></div>';
  }
  // a buyer under an item in By item: just the name, how many, balance
  function buyerLine(b, qty) {
    return '<div class="b ln"' + attrs(b) + ' title="Show this buyer and open the chat"><span class="w"><b>' + esc(b.buyer) + '</b>' + (qty > 1 ? ' <span class="x">×' + qty + '</span>' : '') + '</span>' + balTag(b) + '</div>';
  }
  // the status pill on a buyer's page is a dropdown: pick a status by hand, or ↺ Auto to go back to the detected one
  function statusPick(b) {
    const cur = b.done ? (b.via ? 'shipped' : 'done') : b.collect ? 'collect' : b.delivery ? 'delivery' : b.ready ? 'ready' : 'open';
    const cls = { open: 't-open', ready: 't-ready', collect: 't-ready', delivery: 't-dlv', shipped: 't-done', done: 't-done' }[cur];
    const opts = [['open', 'Open'], ['ready', 'Ready'], ['collect', 'Collection'], ['delivery', 'Delivery'], ['shipped', 'Shipped'], ['done', 'Completed']];
    return '<select class="tag stsel ' + cls + '" title="' + (b.ms ? 'Status set by hand – change it here' : 'Detected status – change it here') + '">' +
      opts.map(([v, l]) => '<option value="' + v + '"' + (v === cur ? ' selected' : '') + '>' + l + (v === cur && b.ms ? ' ✋' : '') + '</option>').join('') +
      (b.ms ? '<option value="auto">↺ Auto (detected)</option>' : '') + '</select>';
  }
  // one buyer, everything about the order
  function buyerDetail(b) {
    return '<div class="who"><button class="ic back" data-a="all">← All orders</button></div>' +
      '<div class="card"' + attrs(b) + '><div class="l1"><b>' + esc(b.buyer) + '</b>' + statusPick(b) + (b.done ? '' : b.bal > 0 ? '<span class="tag t-bal">Bal ' + money(b.bal) + '</span>' : '<span class="tag t-paid">Paid</span>') + '</div>' +
      '<div class="sub">' + esc(b.phone) + (b.date ? ' · ordered ' + esc(fmtDate(b.date)) : '') + '</div>' +
      (b.addr && (b.delivery || b.via) ? '<div class="sub">📍 ' + esc(b.addr) + '</div>' : '') +
      '<ul>' + b.items.map((i) => '<li><span class="q">' + i.qty + '×</span> ' + esc(i.item) + '</li>').join('') + '</ul>' +
      (b.notes.length ? '<div class="note">' + esc(b.notes[0].replace(/(\s*\/\s*)+/g, ' · ')) + '</div>' : '') +
      '<div class="acts"><button class="ic" data-a="openchat">Open chat</button><button class="ic" data-a="add" title="Add another order for this buyer">➕ Add order</button>' +
      [...b.mids].map((id) => '<button class="ic" data-a="edit" data-id="' + esc(id) + '" title="Edit the order you added by hand">✏️ Edit</button><button class="ic" data-a="del" data-id="' + esc(id) + '" title="Delete the order you added by hand">🗑</button>').join('') +
      '<button class="ic" data-ex="' + esc(b.key) + '" data-title="' + esc(b.chat) + '">🚫 Not an order</button></div></div>';
  }
  // add / edit an order by hand (for chats whose older messages WhatsApp Web can't load)
  function addForm(f) {
    const d = new Date(f.date || Date.now()), ds = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    return '<div class="who"><button class="ic back" data-a="cancel">← Back</button></div><div class="card addf">' +
      '<b>' + (f.id ? 'Edit order' : 'Add an order by hand') + '</b>' +
      '<label>Chat (name or number as shown in WhatsApp)</label><input class="f-chat" value="' + esc(f.chat || '') + '">' +
      '<label>Buyer name</label><input class="f-name" value="' + esc(f.buyer || '') + '" placeholder="optional">' +
      '<label>Items – one per line, e.g. Nemesis PO x2</label><textarea class="f-items" rows="3">' + esc((f.items || []).map((i) => i.item + ' x' + i.qty).join('\n')) + '</textarea>' +
      '<div class="two"><span><label>Balance to pay $</label><input class="f-bal" type="number" min="0" step="0.5" value="' + esc(f.bal || 0) + '"></span>' +
      '<span><label>Order date</label><input class="f-date" type="date" value="' + ds + '"></span></div>' +
      '<div class="acts"><button class="ic pri" data-a="savead" data-id="' + esc(f.id || '') + '">Save order</button><button class="ic" data-a="cancel">Cancel</button></div></div>';
  }

  function render() {
    const all = allOrders(), active = all.filter((o) => !o.done);
    hooks.changed();
    let pn = document.getElementById(P);
    if (!st.open) { if (pn) pn.remove(); return; }
    const keep = pn && pn.querySelector('.bd') ? pn.querySelector('.bd').scrollTop : 0;
    const hadFocus = pn && document.activeElement && pn.contains(document.activeElement) && document.activeElement.matches('.bar input');
    if (!pn) { pn = document.createElement('div'); pn.id = P; document.body.appendChild(pn);
      ['keydown', 'keyup', 'keypress', 'paste'].forEach((ev) => pn.addEventListener(ev, (e) => e.stopPropagation())); }

    const q = low(st.q), qd = q.replace(/\D/g, '');
    const match = (o) => !q || [o.item, o.buyer, o.phone, o.note].some((x) => low(x).includes(q)) || (qd.length >= 4 && digits(o.phone).includes(qd));
    // status filter (open orders): Ready / Collection / Delivery / Open
    const stOf = (o) => o.collect ? 'collect' : o.delivery ? 'delivery' : o.ready ? 'ready' : 'open';
    const sCount = {}; for (const b of byBuyer(active)) { const s = stOf(b); sCount[s] = (sCount[s] || 0) + 1; }
    if (st.sf && !sCount[st.sf]) st.sf = '';
    const list = (st.tab === 'done' ? all.filter((o) => o.done) : active.filter((o) => !st.sf || stOf(o) === st.sf)).filter(match);
    const SLABEL = { open: 'Open', ready: 'Ready', collect: 'Collection', delivery: 'Delivery' };
    const chips = st.tab === 'done' || st.who || st.adding ? '' : '<div class="sfs">' + ['', 'ready', 'collect', 'delivery', 'open'].filter((x) => !x || sCount[x])
      .map((x) => '<button class="sf' + (st.sf === x ? ' on' : '') + '" data-sf="' + x + '">' + (x ? SLABEL[x] + ' ' + sCount[x] : 'All') + '</button>').join('') + '</div>';

    let body;
    const who = st.who && byBuyer(all.filter((o) => o.key === st.who))[0];
    if (st.adding) body = addForm(st.adding);
    else if (who) body = buyerDetail(who);
    else if (st.tab === 'items') {
      const g = new Map();
      for (const o of list) { if (!g.has(o.item)) g.set(o.item, []); g.get(o.item).push(o); }
      body = [...g.entries()].map(([k, os]) => ({ k, os, qty: os.reduce((s, o) => s + (+o.qty || 0), 0) }))
        .sort((a, b) => b.qty - a.qty || a.k.localeCompare(b.k)).map((x) => {
          const ex = st.expanded.has(x.k) || (q && g.size <= 3);
          const bs = byBuyer(x.os).sort((a, b) => a.ot - b.ot);       // earliest order first
          return '<div class="it' + (ex ? ' open' : '') + '"><div class="ih" data-g="' + esc(x.k) + '">' +
            '<span class="nm">' + esc(x.k) + '<small>' + bs.length + ' buyer' + (bs.length > 1 ? 's' : '') + '</small></span>' +
            (st.merge ? (st.merge === x.k ? '<span class="mg on" data-mg="">Cancel</span>' : '<span class="mg tgt">Merge here</span>') : '<span class="mg" data-mg="' + esc(x.k) + '" title="Same item under another name? Merge it into another item">⇄ Merge</span>') +
            '<span class="cnt">' + x.qty + '</span></div>' +
            (ex ? '<div class="buyers">' + bs.map((b) => buyerLine(b, b.items.reduce((s, i) => s + i.qty, 0))).join('') + '</div>' : '') + '</div>';
        }).join('') || '<div class="empty">No open orders' + (q ? ' match' : '') + '</div>';
    } else {
      body = byBuyer(list).sort((a, b) => (st.tab === 'done' ? (b.doneAt || 0) - (a.doneAt || 0) : a.ot - b.ot)).map(buyerCard).join('') || '<div class="empty">Nothing here</div>';
    }
    const buyers = new Set(active.map((o) => o.key)).size, bal = active.reduce((s, o) => s + (+o.bal || 0), 0);
    const listAt = lsGet(P + '-listAt', 0);

    pn.innerHTML =
      '<div class="hd"><b>📦 Orders</b><button class="ic" data-a="add" title="Add an order by hand (for chats the script cannot read)">➕ Add</button><button class="ic" data-a="copy" title="Copy item totals (open orders) for your supplier order">📋 Copy totals</button><button class="ic" data-a="set" title="Settings">⚙</button><button class="ic" data-a="x" title="Close">✕</button></div>' +
      (st.settings ? '<div class="set">' +
        '<div><b>Scan all chats</b> opens each chat in your list (unread ones are skipped so they stay unread) and picks up order notes – use it for notes sent from your phone.</div>' +
        '<div style="display:flex;gap:6px;align-items:center"><button class="ic" data-a="scan"' + (scanning ? ' disabled' : '') + '>🔄 Scan all chats</button><span class="prog">' + esc(st.progress) + '</span></div>' +
        '<div><b>Item names</b> – a short name in your notes on the left, the summary name on the right (first match wins):</div>' +
        '<textarea class="al">' + esc(aliasText()) + '</textarea>' +
        '<div style="display:flex;gap:6px;flex-wrap:wrap"><button class="ic" data-a="saveal">Save names</button><button class="ic" data-a="imp">Import Sheet CSV…</button><button class="ic" data-a="rst">Reset notes & archive marks</button></div>' +
        '<div><b>Excluded chats</b> – never counted as orders (🚫 on a buyer, or ⚙ on the bar in that chat):</div>' +
        (Object.keys(excluded()).length ? Object.entries(excluded()).map(([k, t]) => '<div style="display:flex;gap:6px;align-items:center"><span style="flex:1">' + esc(t) + '</span><button class="ic" data-a="inc" data-k="' + esc(k) + '">Include again</button></div>').join('') : '<div style="color:#8696a0">None</div>') +
        '</div>' : '') +
      '<div class="tabs"><button class="tab' + (st.tab === 'items' ? ' on' : '') + '" data-tab="items">By item</button><button class="tab' + (st.tab === 'orders' ? ' on' : '') + '" data-tab="orders">Open orders</button><button class="tab' + (st.tab === 'done' ? ' on' : '') + '" data-tab="done">Completed</button></div>' +
      '<div class="bar"><input placeholder="Search item, buyer or number…" value="' + esc(st.q) + '"></div>' +
      '<div class="stats"><span class="stat"><b>' + buyers + '</b>orders open</span><span class="stat"><b>' + active.reduce((s, o) => s + (+o.qty || 0), 0) + '</b>items</span><span class="stat"><b>' + money(bal) + '</b>balances due</span></div>' +
      chips + '<div class="bd">' + body + '</div>' +
      '<div class="ft">Click a buyer to open the chat · archive a chat = order completed' + (listAt ? ' · list checked ' + new Date(listAt).toLocaleTimeString('en-SG', { hour: 'numeric', minute: '2-digit' }) : '') +
        (lsGet(P + '-scanAt', 0) ? ' · all chats scanned ' + (new Date(lsGet(P + '-scanAt', 0)).toDateString() === new Date().toDateString() ? '' : fmtDate(lsGet(P + '-scanAt', 0)) + ' ') + new Date(lsGet(P + '-scanAt', 0)).toLocaleTimeString('en-SG', { hour: 'numeric', minute: '2-digit' }) : '') + '</div>';

    const inp = pn.querySelector('.bar input');
    inp.oninput = () => { st.q = inp.value; st.who = ''; const pos = inp.selectionStart; render(); const n = document.querySelector('#' + P + ' .bar input'); n.focus(); n.setSelectionRange(pos, pos); };
    if (hadFocus) inp.focus();
    pn.querySelector('.bd').scrollTop = keep;
    pn.onchange = (e) => {
      const sel = e.target.closest('.stsel'); if (!sel) return;
      const c = pn.querySelector('.card'); if (!c) return;
      setStatus(c.dataset.key, sel.value); render();
      toast(sel.value === 'auto' ? '↺ Back to the detected status' : '✓ Status set to ' + sel.options[sel.selectedIndex].text.replace(' ✋', ''));
    };
    pn.onclick = (e) => {
      const t = e.target;
      const a = t.closest('[data-a]');
      if (a) {
        const act = a.dataset.a;
        if (act === 'x') { st.open = false; render(); }
        else if (act === 'all') { st.who = ''; render(); }
        else if (act === 'add') {
          const c = pn.querySelector('.card'), cur = c ? { chat: c.dataset.chat, buyer: c.dataset.name } : { chat: openChatTitle() || '' };
          st.adding = { ...cur, items: [], bal: 0, date: Date.now() }; render(); pn.querySelector('.bd').scrollTop = 0;
          const f = pn.querySelector(cur.chat ? '.f-items' : '.f-chat'); if (f) f.focus();
        }
        else if (act === 'edit') { const m = manual()[a.dataset.id]; if (m) { st.adding = { ...m, id: a.dataset.id }; render(); } }
        else if (act === 'del') {
          if (!a.dataset.sure) { a.dataset.sure = '1'; a.textContent = 'Delete?'; return; }
          saveManual(a.dataset.id, { ...manual()[a.dataset.id], del: true }); render(); toast('Order deleted');
        }
        else if (act === 'cancel') { st.adding = null; render(); }
        else if (act === 'savead') {
          const v = (c) => pn.querySelector(c).value.trim();
          const chat = v('.f-chat'); if (!chat) { toast('Type the chat name or number', true); return pn.querySelector('.f-chat').focus(); }
          const items = v('.f-items').split(/\n+/).map((l) => l.replace(/^[\s•*\-–]+/, '').trim()).filter(Boolean).map((l) => {
            let m = l.match(/^(.*?)\s*[x×]\s*(\d+)$/i) || l.match(/^(.*?)\s+(\d+)$/); if (m) return { item: m[1].trim(), qty: +m[2] };
            m = l.match(/^(\d+)\s*[x×]?\s+(.+)$/i); if (m) return { item: m[2].trim(), qty: +m[1] };
            return { item: l, qty: 1 };
          });
          if (!items.length) { toast('Add at least one item', true); return pn.querySelector('.f-items').focus(); }
          const dp = v('.f-date').split('-'), date = dp.length === 3 ? new Date(+dp[0], +dp[1] - 1, +dp[2], 12).getTime() : Date.now();
          const id = a.dataset.id || 'm' + Date.now().toString(36);
          saveManual(id, { chat, buyer: v('.f-name'), items, bal: Math.max(0, parseFloat(v('.f-bal')) || 0), date });
          const k = chatKey(chat); if (excluded()[k]) setExcluded(k, '', false);
          st.adding = null; st.who = k; render(); toast('✓ Order saved');
        }
        else if (act === 'openchat') { const c = pn.querySelector('.card'); if (c) openChatByTitle(c.dataset.chat, c.dataset.phone); }
        else if (act === 'set') { st.settings = !st.settings; render(); }
        else if (act === 'copy') {
          const m = new Map(); for (const o of allOrders()) if (!o.done) m.set(o.item, (m.get(o.item) || 0) + (+o.qty || 0));
          const txt = [...m].sort((x, y) => y[1] - x[1]).map(([k, v]) => k + ' x' + v).join('\n');
          navigator.clipboard.writeText(txt).then(() => toast('✓ Copied ' + m.size + ' items'), () => toast('Copy blocked by the browser', true));
        }
        else if (act === 'scan') scanAll((m) => { st.progress = m; const p = document.querySelector('#' + P + ' .prog'); if (p) p.textContent = m; });
        else if (act === 'inc') { setExcluded(a.dataset.k, '', false); render(); toast('✓ Included again'); }
        else if (act === 'saveal') { lsSet(P + '-aliases', pn.querySelector('.al').value); render(); toast('✓ Item names saved'); }
        else if (act === 'imp') {
          const fi = document.createElement('input'); fi.type = 'file'; fi.accept = '.csv,text/csv';
          fi.onchange = async () => { try { const l = fromCSV(await fi.files[0].text()); lsSet(P + '-baseline', l); render(); toast('✓ Imported ' + l.length + ' order lines'); } catch (err) { toast('Import failed: ' + err.message, true); } };
          fi.click();
        } else if (act === 'rst') {
          if (!a.dataset.sure) { a.dataset.sure = '1'; a.textContent = 'Click again to reset'; return; }
          localStorage.removeItem(P + '-notes'); localStorage.removeItem(P + '-archived'); render(); toast('Reset to the starting list');
        }
        return;
      }
      const sb = t.closest('[data-st]');
      if (sb) { const c = pn.querySelector('.card'); if (c) { setStatus(c.dataset.key, sb.dataset.st); render(); toast(sb.dataset.st === 'auto' ? '↺ Back to automatic status' : '✓ Status set to ' + sb.textContent); } return; }
      const sfb = t.closest('[data-sf]'); if (sfb) { st.sf = sfb.dataset.sf; render(); return; }
      const tab = t.closest('[data-tab]'); if (tab) { st.tab = tab.dataset.tab; st.who = ''; st.adding = null; render(); return; }
      const mg = t.closest('[data-mg]');
      if (mg) { st.merge = mg.dataset.mg || ''; render(); if (st.merge) toast('Now click the item to merge "' + st.merge + '" into'); return; }
      const g0 = t.closest('[data-g]');
      if (g0 && st.merge && g0.dataset.g !== st.merge) {
        const from = st.merge, to = g0.dataset.g; st.merge = '';
        lsSet(P + '-aliases', low(from) + ' = ' + to + '\n' + aliasText());
        render(); toast('✓ "' + from + '" now counts as "' + to + '" (undo in ⚙ → Item names)'); return;
      }
      const g = t.closest('[data-g]'); if (g) { const k = g.dataset.g; st.expanded.has(k) ? st.expanded.delete(k) : st.expanded.add(k); render(); return; }
      const x = t.closest('[data-ex]');
      if (x) { setExcluded(x.dataset.ex, x.dataset.title, true); st.who = ''; render(); toast('🚫 ' + x.dataset.title + ' excluded – undo in Orders ⚙'); return; }
      const b = t.closest('.b[data-key]'); if (b) { st.who = b.dataset.key; render(); pn.querySelector('.bd').scrollTop = 0; openChatByTitle(b.dataset.chat, b.dataset.phone); return; }
    };
  }

  // only your own clicks outside close it – not the script's own click that opens a buyer's chat
  document.addEventListener('mousedown', (e) => { if (e.isTrusted && st.open && !e.target.closest('#' + P) && !e.target.closest('#imb-bar') && !e.target.closest('#imb-orders-mini')) { st.open = false; render(); } }, true);
  async function toggle(filter) {
    st.open = filter != null ? true : !st.open; if (filter != null) { st.q = filter; st.tab = 'orders'; }
    render();
    if (st.open && Date.now() - lsGet(P + '-listAt', 0) > 60e3) { if (!(await readArchivesQuiet())) await readChatList(); render(); }
  }
  setInterval(() => { try { if (!scanning) scanOpenChat(); } catch (e) { console.log('[' + P + ']', e); } }, 3000);
  // Completed orders drop off by themselves: archived chats are checked every minute from WhatsApp's own saved data,
  // without touching the chat list.
  let lastInput = Date.now(), overList = false, checkedOnce = false;
  for (const ev of ['mousedown', 'keydown', 'wheel', 'touchstart']) document.addEventListener(ev, () => { lastInput = Date.now(); }, true);
  document.addEventListener('mouseover', (e) => { overList = !!(e.target.closest && e.target.closest('#pane-side')); }, true);
  let quietOk = null;
  setInterval(async () => {
    if (scanning || listing) return;
    if (quietOk !== false) {                                // every minute, in the background – nothing moves on screen
      quietOk = await readArchivesQuiet();
      if (quietOk) { checkedOnce = true; render(); hooks.changed(); return; }
    }
    if (document.hidden) return;                           // fallback: the old scrolling check, only when idle
    const due = !checkedOnce || Date.now() - lsGet(P + '-listAt', 0) > 10 * 60e3;
    if (!due || Date.now() - lastInput < 20e3 || overList) return;
    if (await readChatList()) { checkedOnce = true; render(); hooks.changed(); }
  }, 60e3);
  setTimeout(async () => { if (await readArchivesQuiet()) { quietOk = true; checkedOnce = true; render(); hooks.changed(); } }, 8000);
  // Scan all chats by itself when WhatsApp Web opens (⚙ → Orders). Skipped if it ran in the last 10 minutes (e.g. a quick reload).
  // Any click or key press of yours stops it, so it never fights you for the screen.
  // Cloud watcher (the Oracle copy that runs all the time, set up with watcher/install.sh): nobody uses that screen,
  // so it checks the chats that have new messages every 90 seconds, with no cooldown. Unread chats are still skipped.
  if (lsGet('imb-watcher', false)) (async () => {
    for (let t = 0; t < 180 && !document.querySelector('#pane-side [role="row"], #pane-side [role="listitem"]'); t++) await sleep(1000);
    await sleep(8000);
    for (;;) {
      // auto-lists just switched on: check every chat once, so chats without new messages get sorted too
      if (hooks.listsOn() && localStorage.getItem('imb-lists-pass') !== '2') { localStorage.removeItem(P + '-scanSig'); localStorage.setItem('imb-lists-pass', '2'); }
      if (!hooks.listsOn()) localStorage.removeItem('imb-lists-pass');
      if (localStorage.getItem('imb-full-pass') !== 'addr4') { localStorage.removeItem(P + '-scanSig'); localStorage.setItem('imb-full-pass', 'addr4'); }   // new info to read (delivery addresses): check every chat once
      const step = (x) => { try { localStorage.setItem('imb-watch-step', x); } catch {} };
      step('checking chats');
      try { if (!scanning) await scanAll(() => {}, true); localStorage.removeItem('imb-watch-err'); }
      catch (e) { console.log('[' + P + '] watcher scan', e && e.message); localStorage.setItem('imb-watch-err', String(e && e.message || e).slice(0, 120)); }
      finally { localStorage.removeItem('wor-scanProg'); }
      // auto-lists: open chats whose WhatsApp list doesn't match their order status yet (e.g. marked Delivery
      // before the watcher was running) – a few per round, never unread ones
      try {
        if (hooks.listsOn()) {
          step('adding chats to lists');
          for (const pnd of hooks.listPending().slice(0, 6)) {
            if (scanning) break;
            if (await openChatByTitle(pnd.chat, pnd.phone, { quiet: true, skipUnread: true })) {
              let ready = false;
              for (let t = 0; t < 40 && !ready; t++) { await sleep(500); ready = chatKey(openChatTitle()) === pnd.key; }   // the chat can take a while to open here
              if (!ready) { hooks.listSkip(pnd.key, pnd.want, 'chat did not open in time'); continue; }
              await sleep(1500); await hooks.listNow(); await sleep(800);
            } else hooks.listSkip(pnd.key, pnd.want, 'unread messages, or chat not found');
          }
        }
      } catch (e) { console.log('[' + P + '] watcher lists', e && e.message); }
      try { writeSnapshot(); } catch {}
      step('waiting for the next round'); await sleep(150e3);
    }
  })();
  (async () => {
    if (lsGet('imb-watcher', false) || !lsGet('imb-autoscan', true)) return;
    for (let t = 0; t < 90 && !document.querySelector('#pane-side [role="row"], #pane-side [role="listitem"]'); t++) await sleep(1000);
    // start as soon as WhatsApp has finished syncing: the chat list has stopped changing for 1.5 s (at most 10 s).
    // Reading it mid-sync would see old last messages and skip chats whose new messages hadn't arrived yet.
    await new Promise((res) => {
      const pane = document.querySelector('#pane-side'); if (!pane) return res();
      let quiet = setTimeout(done, 1500); const cap = setTimeout(done, 10000);
      const mo = new MutationObserver(() => { clearTimeout(quiet); quiet = setTimeout(done, 1500); });
      mo.observe(pane, { childList: true, subtree: true, characterData: true });
      function done() { mo.disconnect(); clearTimeout(quiet); clearTimeout(cap); res(); }
    });
    if (!lsGet('imb-autoscan', true) || scanning) return;
    const ago = Date.now() - lsGet(P + '-scanAt', 0);
    if (ago < 10 * 60e3) { toast('Chats were checked ' + Math.max(1, Math.round(ago / 60e3)) + ' min ago – next automatic check after 10 min'); return; }
    if (Date.now() - lastInput < 3000 || document.querySelector('#main footer')) { toast('Automatic chat check skipped – you were already using WhatsApp'); return; }
    const stop = (e) => { if (e.isTrusted && scanning) scanStop = true; };
    document.addEventListener('mousedown', stop, true); document.addEventListener('keydown', stop, true);
    toast('🔄 Reading your chat list… click anywhere to stop');
    try { await scanAll((m) => { st.progress = m; const p = document.querySelector('#' + P + ' .prog'); if (p) p.textContent = m; if (m) toast('🔄 ' + m + ' (click anywhere to stop)'); }, true); }
    finally { document.removeEventListener('mousedown', stop, true); document.removeEventListener('keydown', stop, true); }
  })();
  hooks.scanAll = () => { st.open = true; st.settings = true; render(); scanAll((m) => { st.progress = m; const p = document.querySelector('#' + P + ' .prog'); if (p) p.textContent = m; }); };
  hooks.orderSettings = () => { st.open = true; st.settings = true; render(); };
  hooks.synced = () => { rereadNotes(); render(); };
  hooks.chatTitle = () => openChatTitle() || '';
  hooks.isExcluded = (t) => !!excluded()[chatKey(t)];
  hooks.setExcluded = (t, on) => { setExcluded(chatKey(t), t, on); render(); };
  // a small summary of the orders for the phone page (orders.html) – travels to your other devices with sync
  let lastSnap = JSON.stringify((lsGet(P + '-snapshot', {}) || {}).orders || null);
  function writeSnapshot() {
    // logged out, or archived chats not read yet: completed orders would all look open again, so don't publish that
    if (!document.querySelector('#pane-side') || !archOk) return;
    try {
      const rows = byBuyer(allOrders()).filter((b) => !b.done || (b.doneAt || 0) > Date.now() - 14 * 864e5).map((b) => ({
        k: b.key, n: b.buyer, c: b.chat, p: b.phone || '', i: b.items.map((x) => [x.item, x.qty]), b: +b.bal || 0,
        s: b.done ? (b.via ? 'shipped' : 'done') : b.collect ? 'collect' : b.delivery ? 'delivery' : b.ready ? 'ready' : 'open',
        w: b.collect && !/^(booked|set by hand)$/.test(b.collect) ? b.collect : '', a: b.addr && (b.delivery || b.via) ? b.addr : '', v: b.via && b.via !== 'shipped' ? b.via : '',
        t: isFinite(b.ot) ? b.ot : (b.date || b.at || 0), d: b.done ? (b.doneAt || 0) : 0,
      }));
      const body = JSON.stringify(rows); if (body === lastSnap) return;
      lastSnap = body; lsSet(P + '-snapshot', { at: Date.now(), orders: rows });
    } catch (e) { console.log('[' + P + '] snapshot', e); }
  }
  setTimeout(writeSnapshot, 15000); setInterval(writeSnapshot, 10e3);   // cheap; only saved (and synced) when something changed
  return { listRow: (k) => (lastList ? lastList[k] || null : undefined), isScanning: () => scanning, allOrders, toggle, render, chatKey, openChatTitle, money, isOpen: () => st.open, isExcluded: (t) => !!excluded()[chatKey(t)], setExcluded: (t, on) => { setExcluded(chatKey(t), t, on); render(); } };
  })();

  /* ================= THE BAR (one slim toolbar above the message box) ================= */
  const B = 'imb';
  const lsG = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const escB = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const pins = () => lsG(B + '-pins', ['pay', 'sp']);
  const replies = () => { const d = QR.getData(); return [...d.pills.map((r) => ({ ...r, sec: 'Buttons' })), ...d.faqs.map((r) => ({ ...r, sec: 'Answers' }))]; };
  const byKey = (k) => { k = String(k || '').toLowerCase(); const rs = replies(); return rs.find((r) => String(r.key).toLowerCase() === k) || rs.find((r) => String(r.key).toLowerCase().startsWith(k)) || null; };
  const findComposer = () => document.querySelector('#main footer div[contenteditable="true"]');
  const findFooterBox = () => document.querySelector('#main footer [role="textbox"]') || document.querySelector('#main footer');   // also when your AI agent has the chat

  const bcss = document.createElement('style');
  bcss.textContent = `
  #${B}-bar{position:fixed;z-index:900;display:none;align-items:center;gap:5px;background:#fff;border:1px solid #e9edef;border-radius:12px;padding:3px;box-shadow:0 2px 8px rgba(0,0,0,.08);font:12px/1.3 -apple-system,Segoe UI,Roboto,sans-serif}
  #${B}-bar button{font:inherit;cursor:pointer;border:0;border-radius:9px;padding:4px 10px;font-weight:700;white-space:nowrap}
  #${B}-bar .rep{background:#111b21;color:#fff}
  #${B}-bar .col{background:#e0f2fe;color:#075985}
  #${B}-bar .pin:hover,#${B}-bar .rep:hover,#${B}-bar .col:hover{filter:brightness(.92)}
  #${B}-bar .sp{width:1px;height:16px;background:#e9edef;margin:0 2px}
  #${B}-bar .chip{background:#fef3c7;color:#92400e;max-width:260px;overflow:hidden;text-overflow:ellipsis}
  #${B}-bar .chip.paid{background:#dcfce7;color:#166534}
  #${B}-bar .ord,#${B}-bar .gear{background:none;color:#54656f}
  #${B}-bar .ord:hover,#${B}-bar .gear:hover{background:#f0f2f5}
  #${B}-menu,#${B}-slash{position:fixed;z-index:1000;background:#fff;border:1px solid #e9edef;border-radius:12px;box-shadow:0 8px 24px rgba(0,0,0,.16);font:12.5px/1.35 -apple-system,Segoe UI,Roboto,sans-serif;color:#111b21;overflow:hidden}
  #${B}-menu{width:330px;max-height:min(440px,calc(100vh - 200px));display:flex;flex-direction:column}
  #${B}-menu input{margin:8px;border:1px solid #d1d7db;border-radius:8px;padding:6px 8px;font:inherit;outline:none}
  #${B}-menu .lst{overflow:auto;padding:0 6px 6px}
  #${B}-menu .sec{color:#8696a0;font-size:10px;font-weight:700;text-transform:uppercase;letter-spacing:.06em;padding:8px 6px 3px}
  #${B}-menu .it,#${B}-slash .it{display:flex;gap:6px;align-items:center;padding:6px;border-radius:7px;cursor:pointer}
  #${B}-menu .it:hover,#${B}-menu .it.on,#${B}-slash .it:hover,#${B}-slash .it.on{background:#d9fdd3}
  #${B}-menu .l{flex:1;min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
  #${B}-menu .k,#${B}-slash .k{color:#00a884;font-weight:700;font-size:11px}
  #${B}-menu .ft{border-top:1px solid #f0f2f5;color:#8696a0;font-size:11px;padding:5px 10px}
  #${B}-slash{min-width:240px;max-width:360px;padding:4px}
  #${B}-orders-mini{position:fixed;bottom:16px;left:76px;z-index:900;border:0;border-radius:16px;padding:6px 12px;background:#111b21;color:#fff;font:600 12.5px -apple-system,Segoe UI,Roboto,sans-serif;cursor:pointer;box-shadow:0 2px 6px rgba(0,0,0,.25);display:none;white-space:nowrap}
  #${B}-orders-mini.top{bottom:auto;box-shadow:none;background:#f0f2f5;color:#111b21;padding:5px 12px;font-size:13px}
  #${B}-orders-mini.top:hover{background:#e3e6e8}`;
  document.head.appendChild(bcss);

  let menuOpen = false, menuSel = 0, slashSel = 0, sig = '';
  // open orders = chats with an order that isn't completed (one buyer's chat = one order, however many items)
  const openItems = () => new Set(ORD.allOrders().filter((o) => !o.done).map((o) => o.key)).size;
  // this chat's buyer name and open balance, for the Collection message
  hooks.chatOrderInfo = () => {
    const title = ORD.openChatTitle(); if (!title) return null;
    const k = ORD.chatKey(title);
    const os = ORD.allOrders().filter((o) => !o.done && o.key === k);
    const nm = (os.find((o) => o.buyer && !/^\+?\d[\d\s]+$/.test(o.buyer)) || {}).buyer || '';
    return { found: os.length > 0, bal: os.reduce((s, o) => s + (+o.bal || 0), 0), name: nm.split(/\s+/)[0] ? nm.replace(/\s*\(.*\)\s*/, '').trim() : '' };
  };
  function chatOrder() {
    const title = ORD.openChatTitle(); if (!title) return null;
    const k = ORD.chatKey(title);
    const os = ORD.allOrders().filter((o) => !o.done && o.key === k);
    if (!os.length) return null;
    const short = (s) => String(s).replace(/\s+(Keychain|Plush|Model|PS5 empty box \+ poster)$/i, '').replace(/^Blind Box Pikachu Christmas /i, 'Blind Box ');
    const bal = os.reduce((s, o) => s + (+o.bal || 0), 0);
    return { title, text: os.map((o) => short(o.item) + ' x' + o.qty).join(', ') + (os.some((o) => o.collect) ? ' · Collection' : os.some((o) => o.delivery) ? ' · Delivery' : os.some((o) => o.ready) ? ' · Ready' : '') + (bal ? ' · Bal ' + ORD.money(bal) : ' · Paid'), paid: !bal };
  }

  function ensure() {
    let bar = document.getElementById(B + '-bar');
    if (!bar) {
      bar = document.createElement('div'); bar.id = B + '-bar'; document.body.appendChild(bar);
      bar.addEventListener('click', (e) => {
        const t = e.target.closest('button'); if (!t) return;
        if (t.classList.contains('rep')) { menuOpen = !menuOpen; menuSel = 0; drawMenu(); }
        else if (t.classList.contains('pin')) { const r = byKey(t.dataset.k); if (r) QR.send(r); }
        else if (t.classList.contains('col')) QR.collect();
        else if (t.classList.contains('chip')) ORD.toggle(t.dataset.q);
        else if (t.classList.contains('ord')) ORD.toggle();
        else if (t.classList.contains('gear')) QR.openSettings();
      });
    }
    let mini = document.getElementById(B + '-orders-mini');
    if (!mini) { mini = document.createElement('button'); mini.id = B + '-orders-mini'; mini.onclick = () => ORD.toggle(); document.body.appendChild(mini); }
    return { bar, mini };
  }

  // Hide the bar only while one of WhatsApp's pop-up menus actually overlaps it. (Some chats always contain a listbox or
  // dialog somewhere on the page – a pinned-message strip, AI suggestions – and those must not hide the bar.)
  const waPopupOpen = (bar) => {
    const br = bar.getBoundingClientRect(); if (!br.width) return false;
    return [...document.querySelectorAll('[role="menu"], [role="listbox"], [role="dialog"], [data-animate-dropdown-item], [data-animate-modal-popup]')].some((el) => {
      if (el.closest('#' + B + '-bar, #' + B + '-menu, #' + B + '-slash, #wqr-modal, #wor, #pane-side') || el.contains(bar)) return false;
      const r = el.getBoundingClientRect(); if (!r.width || !r.height) return false;
      if (r.width > window.innerWidth * 0.6 && r.height > window.innerHeight * 0.6) return false;      // a whole-page container, not a menu
      return r.left < br.right && r.right > br.left && r.top < br.bottom + 4 && r.bottom > br.top - 4;
    });
  };
  let titleEl = null, titleTry = 0;
  function findTitle() {
    if (titleEl && titleEl.isConnected && titleEl.getBoundingClientRect().width) return titleEl;
    if (Date.now() - titleTry < 3000) return null; titleTry = Date.now();      // look again at most every 3s
    const pane = document.querySelector('#pane-side'); if (!pane) return (titleEl = null);
    const pr = pane.getBoundingClientRect();
    // the title is an SVG wordmark (<title>wa-wordmark</title>, inside a span labelled "WhatsApp")
    const svg = [...document.querySelectorAll('[aria-label="WhatsApp"] svg, [aria-label="WhatsApp Business"] svg, svg')].find((v) => {
      const t = v.querySelector('title'); if (!(v.closest('[aria-label^="WhatsApp"]') || (t && /wordmark/i.test(t.textContent)))) return false;
      const r = v.getBoundingClientRect(); return r.width > 20 && r.bottom <= pr.top + 10 && r.left >= pr.left - 60 && r.right <= pr.right; });
    if (svg) return (titleEl = svg);
    titleEl = [...document.querySelectorAll('h1, h2, header span, header div, div[role="heading"], span')]
      .find((el) => /^WhatsApp( Business)?$/.test((el.textContent || '').trim()) && !el.querySelector('h1, h2, span, div') && (() => {
        const r = el.getBoundingClientRect(); return r.width > 0 && r.left >= pr.left - 60 && r.right <= pr.right && r.bottom <= pr.top + 10; })()) || null;
    return titleEl;
  }
  const waPopupOpenAt = (el) => waPopupOpen(el);

  /* ================= AUTO-LISTS =================
   * Puts the open chat into a WhatsApp list that matches its order status (Ready / Collection / Delivery / Shipped),
   * through WhatsApp's own "⋮ → Add to list" window, so the lists show on your phone too. One status list at a time.
   * Only when the chat is open and you're not typing; never in the background. */
  const LIST = (() => {
    const NAMES = ['Ready', 'Collection', 'Delivery', 'Shipped'];
    const on = () => lsGetQ('imb-lists-on', false);
    function lsGetQ(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }
    // which list each chat was put in. v2: forget the record from the early version (its lists were deleted),
    // so every chat gets sorted into the lists you created – done once, and the reset travels to your other devices
    // 'imb-listed2' keeps a time per chat, so the laptop and the cloud watcher add to each other's records instead of
    // replacing them ('imb-listed' was one block for all chats: the last device to save it wiped the other's entries)
    const records = () => {
      const r = lsGetQ('imb-listed2', null); if (r) return r;
      const old = lsGetQ('imb-listed', {}), n = {};
      if (old._v === 2) for (const [c, l] of Object.entries(old)) if (c !== '_v') n[c] = { l, at: 1 };
      localStorage.setItem('imb-listed2', JSON.stringify(n)); return n;
    };
    const applied = () => Object.fromEntries(Object.entries(records()).map(([c, r]) => [c, r.l]));
    const record = (key, l) => { const r = records(); r[key] = { l, at: Date.now(), by: by() }; localStorage.setItem('imb-listed2', JSON.stringify(r)); };
    const press = (el) => { for (const t of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) el.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, view: window })); };
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const vis = (el) => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
    const WATCHER = () => lsGetQ('imb-watcher', false) === true;
    const by = () => (WATCHER() ? 'watcher' : 'device');
    // why a chat isn't in its list yet (shown on the orders page → ⚙)
    const failLog = (key, want, reason) => { const f = lsGetQ('imb-listfail', {}); f[key] = { at: Date.now(), want, why: reason, by: by() }; localStorage.setItem('imb-listfail', JSON.stringify(f)); };
    const failOnce = (key, want, reason) => { const f = lsGetQ('imb-listfail', {})[key]; if (!f || f.want !== want || f.why !== reason) failLog(key, want, reason); };
    // the cloud server is slow: its menus and windows get 5x longer to appear
    async function until(fn, ms = 3000) { if (WATCHER()) ms *= 10; const t = Date.now(); while (Date.now() - t < ms) { const v = fn(); if (v) return v; await sleep(120); } return fn() || null; }   // (one last look: on a busy server the wait itself can overrun)
    const dialog = () => [...document.querySelectorAll('[role="dialog"]')].find((d) => vis(d) && /Choose list/.test(d.innerText || ''));
    const rowFor = (d, name) => { const m = (c) => (c.innerText || '').replace(/\u200e/g, '').trim().split('\n')[0] === name; return [...d.querySelectorAll('[role="checkbox"]')].find(m) || ([...d.querySelectorAll('[role="listitem"]')].find(m) || {}).querySelector?.call([...d.querySelectorAll('[role="listitem"]')].find(m), '[role="checkbox"], input[type="checkbox"]') || null; };
    function statusOf(key) {
      const os = ORD.allOrders().filter((o) => o.key === key); if (!os.length) return '';
      const open = os.filter((o) => !o.done);
      if (!open.length) return os.some((o) => o.via) ? 'Shipped' : '';
      if (open.some((o) => o.collect)) return 'Collection';
      if (open.some((o) => o.delivery)) return 'Delivery';
      if (open.some((o) => o.ready)) return 'Ready';
      return '';
    }
    async function listExists(name) {        // WhatsApp's own saved lists
      try {
        const db = await new Promise((res, rej) => { const r = indexedDB.open('model-storage'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
        const all = await new Promise((res) => { const q = db.transaction('label', 'readonly').objectStore('label').getAll(); q.onsuccess = () => res(q.result || []); q.onerror = () => res([]); });
        db.close(); return all.some((l) => String(l.name || '').replace(/\u200e/g, '').trim() === name);
      } catch { return true; }               // can't tell → don't create
    }
    function set(v) { localStorage.setItem('imb-lists-on', JSON.stringify(!!v)); }
    let running = false;
    async function apply(want) {
      const menuBtn = document.querySelector('#main header [aria-label="Menu"]'); if (!menuBtn) { why = 'no chat menu'; return false; }
      press(menuBtn);
      const add = await until(() => [...document.querySelectorAll('[role="menu"] li, [role="menu"] [role="menuitem"], [role="menu"] button, [role="application"] li')].find((e) => vis(e) && /^(Add to|Edit|Change|Manage|Update) (a )?lists?$/i.test((e.innerText || '').trim())), 1500);
      if (!add) { why = '"Add to list" not in the menu'; console.log('[imbbloh lists] menu shows: ' + ([...document.querySelectorAll('[role="menu"] li, [role="menuitem"], [role="application"] li')].filter(vis).map((e) => (e.innerText || '').trim().split('\n')[0]).filter(Boolean).slice(0, 20).join(' | ') || 'nothing')); document.body.click(); return false; }
      press(add);
      let d = await until(() => dialog() || [...document.querySelectorAll('[role="dialog"]')].find((x) => vis(x) && /Labels are now Lists/i.test(x.innerText || '')), 3000);
      if (d && /Labels are now Lists/i.test(d.innerText)) { const c = [...d.querySelectorAll('button')].find((b) => /Continue/i.test(b.innerText)); if (c) press(c); d = await until(dialog, 3000); }
      if (!d) { why = 'list window did not open'; return false; }
      if (want && !rowFor(d, want)) { why = 'list not in the window'; return cancel(d); }         // the list isn't in the window – leave it
      d = dialog() || d; let changed = 0;
      for (const n of NAMES) {
        const r = rowFor(d, n); if (!r) continue;
        const checked = r.getAttribute('aria-checked') === 'true';
        if ((n === want) !== checked) { changed++; press(r); await sleep(200); }
      }
      const done = [...d.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Done');
      if (!done || done.disabled) { why = 'the tick did not register'; return cancel(d, !changed); }
      press(done);
      why = 'list window did not close';
      return !!(await until(() => !dialog(), 3000));
    }
    function cancel(d, ok) { const c = d && [...d.querySelectorAll('button')].find((b) => b.innerText.trim() === 'Cancel'); if (c) press(c); return !!ok; }
    async function tick(force) {
      if (!on() || running || (document.hidden && !force)) return;
      const title = ORD.openChatTitle(); if (!title) return;
      const key = ORD.chatKey(title), want = statusOf(key), have = applied()[key] || '';
      if (want === have || (ORD.isScanning() && !force) || waiting(key)) return;
      if (window.__imbMenuJob || Date.now() - (window.__imbModeAt || 0) < 1500) return;      // the AI agent switch is using a menu: next round
      // the toolkit never makes lists itself – you create them once in WhatsApp; a missing one is skipped
      if (want && !(await listExists(want))) { if (!warned[want]) { warned[want] = 1; hooks.toast('To use auto-lists, create a WhatsApp list named "' + want + '" (Settings → Business tools → Lists)', true); } return; }
      // don't get in the way: not while you're typing, a menu or window is open, or right after you clicked something
      const box = document.querySelector('#main footer div[contenteditable="true"]');
      const popup = [...document.querySelectorAll('[role="dialog"], [role="menu"]')].some((e) => { const r = e.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.width < window.innerWidth * 0.9; });   // (WhatsApp keeps one page-wide "dialog" around)
      if ((box && (box.innerText || '').trim()) || popup || (!force && Date.now() - lastUserInput < 2500)) { if (force) failLog(key, want, popup ? 'a WhatsApp pop-up is in the way' : 'text in the message box'); return; }
      if (window.__imbMenuJob || ORD.openChatTitle() !== title) return;
      running = true; window.__imbMenuJob = 'list';
      try {
        const ok = await apply(want);
        if (ok) delete fails[key];
        else {                                           // try again later, waiting longer each time (never give up for good)
          const f = fails[key] = { n: ((fails[key] || {}).n || 0) + 1, at: Date.now() };
          failLog(key, want, why);
          console.log('[imbbloh lists] could not put this chat in "' + want + '" (try ' + f.n + '): ' + why);
          if (f.n === 3) hooks.toast('Couldn\'t add this chat to "' + want + '" yet – still trying', true);
        }
        if (ok) { record(key, want); if (want) hooks.toast('🏷 Added to list "' + want + '"'); }
      } catch (e) { console.log('[imbbloh lists]', e); }
      finally { running = false; window.__imbMenuJob = ''; }
    }
    let lastUserInput = 0, why = ''; const fails = {}, warned = {};
    const waiting = (key) => { const f = fails[key]; return !!f && Date.now() - f.at < (f.n < 3 ? 5e3 : Math.min(f.n * 60e3, 10 * 60e3)); };
    for (const ev of ['keydown', 'mousedown']) document.addEventListener(ev, (e) => { if (e.isTrusted) lastUserInput = Date.now(); }, true);
    setInterval(() => { if (!WATCHER()) tick(); }, 2000);     // (the watcher runs it itself, chat by chat)
    // chats whose list doesn't match their status (for the cloud watcher to fix)
    const skipped = {};
    function pending() {
      if (!on()) return [];
      const a = applied(), seen = new Set(), out = [];
      for (const o of ORD.allOrders()) {
        if (seen.has(o.key)) continue; seen.add(o.key);
        if (waiting(o.key) || Date.now() - (skipped[o.key] || 0) < 10 * 60e3) continue;
        const want = statusOf(o.key); if (want === (a[o.key] || '')) continue;
        // Use the chat list that was just read instead of searching for each chat: archived (completed) chats aren't in it, and
        // looking for them kept the slow server busy while new ones waited. Unread chats wait until you've read them.
        const row = ORD.listRow(o.key), open = ['Ready', 'Collection', 'Delivery'].includes(want);
        if (row === null || (row && row.unread)) { if (open) failOnce(o.key, want, row ? 'chat has unread messages' : 'chat not in the chat list'); continue; }
        out.push({ key: o.key, chat: (row && row.title) || o.chat || o.phone, phone: o.phone, want, open, at: o.at || 0 });
      }
      return out.sort((x, y) => (y.open - x.open) || (y.at - x.at));      // open orders first, newest first
    }
    return { on, set, NAMES, now: () => tick(true), pending, skip: (k, want, reason) => { skipped[k] = Date.now(); if (reason) failLog(k, want, reason); } };
  })();

  hooks.listsOn = () => LIST.on(); hooks.setListsOn = (v) => LIST.set(v); hooks.listNow = () => LIST.now(); hooks.listPending = () => LIST.pending(); hooks.listSkip = (k, w, r) => LIST.skip(k, w, r);
  function drawBar(force) {
    const { bar, mini } = ensure();
    const c = findFooterBox();
    const n = openItems(), co = c ? chatOrder() : null;
    mini.textContent = '📦 ' + n; mini.title = n + ' open order' + (n === 1 ? '' : 's') + ' – click for the overview';
    // Sits beside the "WhatsApp" title at the top of the chat list
    const ttl = findTitle();
    if (ttl && !c) {
      const r = ttl.getBoundingClientRect();
      mini.classList.add('top'); mini.style.display = c ? 'none' : 'block';      // with a chat open, the bar's 📦 count is enough
      mini.style.left = Math.round(r.right + 14) + 'px';
      mini.style.top = Math.round(r.top + r.height / 2 - mini.offsetHeight / 2) + 'px';
      mini.style.visibility = waPopupOpenAt(mini) ? 'hidden' : 'visible';
    } else mini.style.display = 'none';      // no bottom-left button: it only shows beside the title (hidden while WhatsApp is still loading)
    if (!c) { bar.style.display = 'none'; makeRoom(bar); return; }
    const s = [n, co && co.text, pins().join(), menuOpen].join('|');
    if (force || s !== sig) {
      sig = s;
      const pinHtml = pins().map(byKey).filter(Boolean).map((r) => '<button class="pin" data-k="' + escB(r.key) + '" style="background:' + escB(r.color || '#f0f2f5') + ';color:' + escB(r.textColor || '#111b21') + '" title="' + escB(String(r.text).slice(0, 200)) + '">' + escB(r.label) + '</button>').join('');
      bar.innerHTML = '<button class="rep" title="All replies (or type / in the message box)">⚡ Replies ' + (menuOpen ? '▾' : '▴') + '</button>' +
        '<button class="col" title="Items ready: self-collection or courier (fills in the courier fee and this buyer\'s balance)">🚚 Collection</button>' + pinHtml + '<span class="sp"></span>' +
        (co ? '<button class="chip' + (co.paid ? ' paid' : '') + '" data-q="' + escB(co.title) + '" title="This chat\'s open order – click to see it">📦 ' + escB(co.text) + '</button>' : '') +
        '<button class="ord" title="' + n + ' open order' + (n === 1 ? '' : 's') + ' (one per buyer chat) – click for the overview">📦 ' + n + '</button><button class="gear" title="Reply settings">⚙</button>';
    }
    const r = (c.closest('footer') || c).getBoundingClientRect();
    bar.style.display = 'flex';
    const mediaPreview = [...document.querySelectorAll('[role="button"][aria-label^="Send"][aria-label$="selected"]')].some((x) => x.getBoundingClientRect().width > 0);   // photo preview open
    bar.style.visibility = waPopupOpen(bar) || mediaPreview ? 'hidden' : 'visible';      // keeps its room in the chat, just not drawn over the pop-up
    bar.style.right = 'auto';
    bar.style.left = Math.round(r.left + 8) + 'px';
    bar.style.bottom = Math.round(window.innerHeight - r.top + 6) + 'px';
    bar.style.maxWidth = Math.round(r.width - 16) + 'px';
    makeRoom(bar);
    const m = document.getElementById(B + '-menu'); if (m) { const br = bar.getBoundingClientRect(); m.style.right = 'auto'; m.style.left = br.left + 'px'; m.style.bottom = Math.round(window.innerHeight - br.top + 6) + 'px'; }
  }

  /* Make room for the bar: pad the bottom of the message list by the bar's height, so the newest message
   * sits above the bar instead of under it. The list's own padding is restored when the bar hides. */
  let scroller = null;
  function messageList() {
    if (scroller && scroller.isConnected && document.querySelector('#main') && document.querySelector('#main').contains(scroller)) return scroller;
    const main = document.querySelector('#main'); if (!main) return (scroller = null);
    scroller = [...main.querySelectorAll('div')].filter((d) => /(auto|scroll)/.test(getComputedStyle(d).overflowY) && d.clientHeight > 120 && !d.closest('footer'))
      .sort((a, b) => b.clientHeight - a.clientHeight)[0] || null;
    if (scroller && scroller.dataset.imbPad0 == null) scroller.dataset.imbPad0 = scroller.style.paddingBottom || '';
    return scroller;
  }
  function makeRoom(barEl) {
    const sc = messageList(); if (!sc) return;
    const shown = barEl && barEl.style.display !== 'none';
    const want = shown ? Math.round(barEl.getBoundingClientRect().height + 12) + 'px' : sc.dataset.imbPad0;
    if (sc.style.paddingBottom === want) return;
    const atBottom = sc.scrollHeight - sc.scrollTop - sc.clientHeight < 80;
    sc.style.paddingBottom = want;
    if (atBottom) sc.scrollTop = sc.scrollHeight;          // keep following the newest message
  }

  function drawMenu() {
    let m = document.getElementById(B + '-menu');
    if (!menuOpen) { if (m) m.remove(); drawBar(true); return; }
    if (!m) {
      m = document.createElement('div'); m.id = B + '-menu';
      m.innerHTML = '<input placeholder="Search replies…"><div class="lst"></div><div class="ft">Click = send · or type /shortcut + Enter in the message box</div>';
      document.body.appendChild(m);
      ['keydown', 'keyup', 'keypress', 'paste'].forEach((ev) => m.addEventListener(ev, (e) => e.stopPropagation()));
      const inp = m.querySelector('input');
      inp.oninput = () => { menuSel = 0; paint(); };
      inp.onkeydown = (e) => {
        const its = m.querySelectorAll('.it');
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); menuSel = (menuSel + (e.key === 'ArrowDown' ? 1 : -1) + its.length) % Math.max(1, its.length); paint(); }
        else if (e.key === 'Enter') { e.preventDefault(); if (its[menuSel]) its[menuSel].click(); }
        else if (e.key === 'Escape') { menuOpen = false; drawMenu(); }
      };
      m.querySelector('.lst').onclick = (e) => { const it = e.target.closest('.it'); if (!it) return; const r = replies()[+it.dataset.i]; menuOpen = false; drawMenu(); if (r) QR.send(r); };
      setTimeout(() => inp.focus(), 0);
    }
    function paint() {
      const q = m.querySelector('input').value.toLowerCase().replace(/^\//, ''), all = replies();
      const hit = (r) => !q || r.label.toLowerCase().includes(q) || String(r.key).toLowerCase().startsWith(q) || String(r.text).toLowerCase().includes(q);
      let html = '', n = 0;
      for (const sec of ['Buttons', 'Answers']) {
        const rows = all.map((r, i) => [r, i]).filter(([r]) => r.sec === sec && hit(r)); if (!rows.length) continue;
        html += '<div class="sec">' + sec + '</div>' + rows.map(([r, i]) => '<div class="it' + (n++ === menuSel ? ' on' : '') + '" data-i="' + i + '" title="' + escB(String(r.text).slice(0, 300)) + '"><span class="l">' + escB(r.label) + ((r.files || []).length ? ' 🖼' : '') + '</span>' + (r.key ? '<span class="k">/' + escB(r.key) + '</span>' : '') + '</div>').join('');
      }
      m.querySelector('.lst').innerHTML = html || '<div class="sec">No match</div>';
    }
    paint(); drawBar(true);
  }
  document.addEventListener('mousedown', (e) => { if (menuOpen && !e.target.closest('#' + B + '-menu') && !e.target.closest('#' + B + '-bar')) { menuOpen = false; drawMenu(); } }, true);

  /* ---- /shortcut + Enter in the message box ---- */
  const slashText = () => { const c = findComposer(); const t = c ? (c.innerText || c.textContent || '').trim() : ''; return /^\/[\w-]*$/.test(t) ? t.slice(1).toLowerCase() : null; };
  const slashMatches = (q) => replies().filter((r) => r.key && String(r.key).toLowerCase().startsWith(q)).slice(0, 8);
  function drawSlash() {
    let box = document.getElementById(B + '-slash');
    const q = slashText(), list = q == null ? [] : slashMatches(q);
    if (!list.length) { if (box) box.remove(); return; }
    if (!box) { box = document.createElement('div'); box.id = B + '-slash'; document.body.appendChild(box); }
    slashSel = Math.min(slashSel, list.length - 1);
    box.innerHTML = list.map((r, i) => '<div class="it' + (i === slashSel ? ' on' : '') + '" data-k="' + escB(r.key) + '"><span class="k">/' + escB(r.key) + '</span> ' + escB(r.label) + '</div>').join('');
    box.onmousedown = (e) => { const it = e.target.closest('.it'); if (it) { e.preventDefault(); runSlash(it.dataset.k); } };
    const c = findComposer(); if (!c) { box.remove(); return; }
    const cr = c.getBoundingClientRect(), bar = document.getElementById(B + '-bar');
    const top = bar && bar.style.display !== 'none' ? bar.getBoundingClientRect().top : cr.top;
    box.style.left = cr.left + 'px'; box.style.bottom = Math.round(window.innerHeight - top + 6) + 'px';
  }
  function runSlash(key) {
    const r = byKey(key), c = findComposer(); if (!r || !c) return;
    c.focus();
    const rg = document.createRange(); rg.selectNodeContents(c); const sel = getSelection(); sel.removeAllRanges(); sel.addRange(rg);
    c.dispatchEvent(new InputEvent('beforeinput', { inputType: 'deleteContentBackward', bubbles: true, cancelable: true }));   // WhatsApp's editor ignores execCommand
    const box = document.getElementById(B + '-slash'); if (box) box.remove();
    setTimeout(() => QR.send(r), 150);
  }
  document.addEventListener('keydown', (e) => {
    const c = findComposer(); if (!c || !c.contains(e.target)) return;
    const q = slashText(); if (q == null) return;
    const list = slashMatches(q); if (!list.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); e.stopImmediatePropagation(); slashSel = (slashSel + (e.key === 'ArrowDown' ? 1 : -1) + list.length) % list.length; drawSlash(); }
    else if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') { e.preventDefault(); e.stopImmediatePropagation(); runSlash(list[Math.min(slashSel, list.length - 1)].key); }
    else if (e.key === 'Escape') { const box = document.getElementById(B + '-slash'); if (box) box.remove(); }
  }, true);
  document.addEventListener('input', (e) => { const c = findComposer(); if (c && c.contains(e.target)) { slashSel = 0; setTimeout(drawSlash, 0); } }, true);

  document.addEventListener('click', () => { setTimeout(() => drawBar(false), 60); setTimeout(() => drawBar(false), 300); }, true);
  hooks.changed = () => drawBar(true);
  drawBar(true);
  setInterval(() => { try { drawBar(false); } catch (e) { console.log('[imb]', e); } }, 700);
  window.addEventListener('resize', () => drawBar(true));

})();
