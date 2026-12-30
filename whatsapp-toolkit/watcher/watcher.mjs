// imbbloh WhatsApp Toolkit – cloud watcher
// Runs WhatsApp Web in Chromium on a small always-on server (e.g. Oracle Cloud Always Free) with the toolkit
// in "watcher mode": it checks chats with new messages every ~90 s and syncs the orders to your private Gist,
// so the phone orders page stays up to date without a laptop. It only reads – it never sends messages.
//
// Settings come from /etc/imb-watcher.env:  GH_TOKEN=<GitHub token with the gist permission>
import { chromium } from 'playwright';
import { readFileSync, writeFileSync } from 'fs';
import { fileURLToPath } from 'url';

const TOKEN = (process.env.GH_TOKEN || '').trim();
const DATA = process.env.DATA_DIR || '/var/lib/imb-watcher/profile';
const SCRIPT_URL = process.env.SCRIPT_URL || 'https://raw.githubusercontent.com/imbbloh/acc/main/whatsapp-toolkit/whatsapp-toolkit.user.js';
const DESC = 'imbbloh WhatsApp Toolkit sync (private)', FILE = 'whatsapp-toolkit-sync.json', STATUS = 'watcher-status.json';
const API = process.env.GH_API || 'https://api.github.com';   // these three are changed only for testing
const WA_URL = process.env.WA_URL || 'https://web.whatsapp.com/';
const CHROME = process.env.CHROME_PATH || undefined;
// small servers (e.g. Google Cloud's free e2-micro, 1 GB): keep Chromium as lean as possible
import os from 'os';
const LOW_MEM = process.env.LOW_MEM === '1' || os.totalmem() < 2.5 * 1024 ** 3;
const LEAN = ['--host-rules=MAP pps.whatsapp.net ~NOTFOUND',      // no profile pictures: the watcher doesn't need them
  '--disable-smooth-scrolling', '--disable-software-rasterizer', '--disk-cache-size=52428800', '--renderer-process-limit=1', '--disable-features=site-per-process,Translate,MediaRouter,OptimizationHints', '--disable-site-isolation-trials', '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--js-flags=--max-old-space-size=640'];
const RELOAD_EVERY = 6 * 3600e3;          // fresh page every 6 hours
const UPDATE_EVERY = +process.env.UPDATE_EVERY || 10 * 60e3;           // look for a newer toolkit / watcher on GitHub every 10 minutes
const STUCK = +process.env.STUCK || 3 * 3600e3;
// Reloading WhatsApp while the server is short of memory can take an hour and lose the login, so every reload waits for a calm moment.
const calm = () => os.loadavg()[0] < +(process.env.CALM || 1.5) * Math.max(1, os.cpus().length / 2);
const REPO = process.env.REPO || 'imbbloh/acc';
const SELF = fileURLToPath(import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (...a) => console.log(new Date().toISOString(), ...a);
if (!TOKEN) { console.error('GH_TOKEN is missing – put it in /etc/imb-watcher.env'); process.exit(1); }

const LIMIT = () => AbortSignal.timeout(30e3);     // a request that hangs must never block the watcher
async function gh(method, path, body) {
  const r = await fetch(API + path, {
    signal: LIMIT(), method, body: body ? JSON.stringify(body) : undefined,
    headers: { Authorization: 'token ' + TOKEN, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json', 'User-Agent': 'imb-watcher' },
  });
  if (!r.ok) throw new Error('GitHub ' + r.status + (r.status === 401 ? ' (token wrong or expired)' : ''));
  return r.status === 204 ? null : r.json();
}
// newest commit on GitHub, so updates are fetched by commit (no stale caches)
async function latestSha() {
  const r = await fetch(API + '/repos/' + REPO + '/commits/main', { signal: LIMIT(), headers: { Authorization: 'token ' + TOKEN, Accept: 'application/vnd.github.sha', 'User-Agent': 'imb-watcher' } });
  if (!r.ok) throw new Error('GitHub ' + r.status);
  return (await r.text()).trim();
}
const RAW = process.env.RAW || 'https://raw.githubusercontent.com';
const rawAt = (sha, path) => RAW + '/' + REPO + '/' + sha + '/whatsapp-toolkit/' + path;
let gistId = '';
async function findGist() {
  if (gistId) return gistId;
  for (let p = 1; p <= 5; p++) {
    const list = await gh('GET', '/gists?per_page=100&page=' + p); if (!list.length) break;
    const g = list.find((x) => x.description === DESC && x.files && x.files[FILE]); if (g) return (gistId = g.id);
  }
  const g = await gh('POST', '/gists', { description: DESC, public: false, files: { [FILE]: { content: '{"v":1,"keys":{}}' } } });
  return (gistId = g.id);
}
// status for the orders page: online / needs linking (with the QR picture) / starting
let lastReport = '', lastReportAt = 0, lastState = '', pauseUntil = 0;   // pauseUntil: GitHub said we save too often
const slowDown = (e) => { if (/GitHub (403|429)/.test(e.message)) pauseUntil = Date.now() + 3 * 60e3; };
async function report(state, extra = {}) {
  const body = JSON.stringify({ state, ...extra });
  if (body === lastReport && Date.now() - lastReportAt < 5 * 60e3) return;     // unchanged: at most every 5 min
  if (Date.now() < pauseUntil || (state === lastState && state !== 'link' && Date.now() - lastReportAt < 60e3)) return;   // progress: once a minute is enough
  try {
    await gh('PATCH', '/gists/' + (await findGist()), { files: { [STATUS]: { content: JSON.stringify({ at: Date.now(), state, ...extra }) } } });
    lastReport = body; lastReportAt = Date.now(); lastState = state;
  } catch (e) { slowDown(e); log('status report failed:', e.message); }
}

// ---------- health report ----------
// A separate, unlisted Gist with counts and fixed phrases only – NEVER buyer names, numbers, addresses, items or messages –
// so the watcher can be checked from anywhere with just its link.
const HDESC = 'imbbloh watcher health (no buyer data)', HFILE = 'watcher-health.txt', STARTED = Date.now();
const REASONS = ['no chat menu', '"Add to list" not in the menu', 'list window did not open', 'list not in the window', 'the tick did not register', 'list window did not close',
  'a WhatsApp pop-up is in the way', 'text in the message box', 'chat did not open in time', 'unread messages, or chat not found', 'chat has unread messages', 'chat not in the chat list'];
const safeReason = (r) => (REASONS.includes(r) ? r : 'other reason');
const safeErr = (e) => (!e ? 'none' : (String(e).match(/^GitHub answered \d{3}|^GitHub \d{3}|^No connection to GitHub|^GitHub timed out|^Sync data is too large/) || ['other error'])[0]);
const when = (t) => (t ? new Date(t).toLocaleString('en-SG', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) + ' (' + Math.round((Date.now() - t) / 60e3) + ' min before this report)' : 'never');
let healthId = '', healthUrl = '', lastHealth = '', lastHealthAt = 0;
async function health(state, st = {}, sha = '') {
  if (Date.now() < pauseUntil || Date.now() - lastHealthAt < 2 * 60e3) return;   // at most every 2 minutes
  const l = st.lists || {}, n = (x) => Number(x) || 0;
  const key = JSON.stringify([state, sha, l.have, l.want, l.fails, safeErr(st.watchErr), safeErr(st.syncErr)]);
  if (key === lastHealth && Date.now() - lastHealthAt < 5 * 60e3) return;      // unchanged: every 5 minutes
  lastHealthAt = Date.now();
  const rows = [
    'imbbloh cloud watcher - health report (no buyer data)', '',
    'Report written: ' + new Date().toISOString() + ' = ' + when(Date.now()).replace(/ \(.*/, '') + ' Singapore',
    'State: ' + state,
    'Program version: ' + (/^[0-9a-f]{7,40}$/.test(sha) ? sha.slice(0, 7) : 'unknown') + ', running since ' + when(STARTED),
    'Free memory: ' + Math.round(os.freemem() / 1048576) + ' of ' + Math.round(os.totalmem() / 1048576) + ' MB', '',
    'Last full chat check: ' + when(n(st.scanAt)),
    'Checking now: ' + (/^\d+\/\d+$/.test(st.scanProg || '') ? st.scanProg : 'no'),
    'Doing now: ' + (['checking chats', 'adding chats to lists', 'waiting for the next round'].includes(l.step) ? l.step : 'starting'),
    'Last sync: ' + when(n(st.syncAt)),
    'Chat check error: ' + safeErr(st.watchErr), 'Sync error: ' + safeErr(st.syncErr), '',
    'Auto-lists: ' + (l.on ? 'on' : 'off'),
    ...['Ready', 'Collection', 'Delivery'].map((k) => k + ': ' + n(l.have && l.have[k]) + ' of ' + n(l.want && l.want[k]) + ' recorded in the list'),
    'Last added by the watcher: ' + when(n(l.lastW)), 'Last added by a laptop or iPad: ' + when(n(l.lastD)), 'Added by the watcher in the last 24 h: ' + n(l.w24), '',
    'Not in the list yet: ' + n(l.missing),
    ...(Array.isArray(l.fails) ? l.fails : []).slice(0, 15).map((f) => ' - for ' + (['Ready', 'Collection', 'Delivery'].includes(f.want) ? f.want : '?') + ': ' + (f.at ? safeReason(f.why) + ', last tried ' + when(n(f.at)) : 'not tried yet')),
  ];
  try {
    if (!healthId) {
      for (let p = 1; p <= 5 && !healthId; p++) {
        const list = await gh('GET', '/gists?per_page=100&page=' + p); if (!list.length) break;
        const g = list.find((x) => x.description === HDESC && x.files && x.files[HFILE]); if (g) { healthId = g.id; healthUrl = g.html_url || ''; }
      }
      if (!healthId) { const g = await gh('POST', '/gists', { description: HDESC, public: false, files: { [HFILE]: { content: rows.join('\n') } } }); healthId = g.id; healthUrl = g.html_url || ''; lastHealth = key; return; }
    }
    await gh('PATCH', '/gists/' + healthId, { files: { [HFILE]: { content: rows.join('\n') } } }); lastHealth = key;
  } catch (e) { slowDown(e); log('health report failed:', e.message); }
}
// counts for the health report, worked out inside the page so names never leave it
const listStats = () => {
  const J = (k) => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
  const L = { ready: 'Ready', collect: 'Collection', delivery: 'Delivery' }, rec = J('imb-listed2') || {}, fail = J('imb-listfail') || {}, snap = J('wor-snapshot') || {};
  const os = (snap.orders || []).filter((o) => L[o.s]), have = {}, want = {}, fails = [];
  for (const o of os) { const w = L[o.s]; want[w] = (want[w] || 0) + 1; if ((rec[o.k] || {}).l === w) have[w] = (have[w] || 0) + 1; else { const f = fail[o.k]; fails.push(f && f.want === w ? { want: w, why: f.why, at: f.at } : { want: w }); } }
  const all = Object.values(rec).filter((r) => r && r.l && r.at > 1), last = (b) => Math.max(0, ...all.filter((r) => r.by === b).map((r) => r.at));
  return { step: localStorage.getItem('imb-watch-step') || '', on: J('imb-lists-on') === true, have, want, missing: fails.length, fails, lastW: last('watcher'), lastD: last('device'), w24: all.filter((r) => r.by === 'watcher' && r.at > Date.now() - 864e5).length };
};

async function main() {
  await findGist();
  const ctx = await chromium.launchPersistentContext(DATA, {
    headless: process.env.HEADLESS === '1',                     // runs on a virtual screen (xvfb); WhatsApp Web refuses headless browsers
    viewport: LOW_MEM ? { width: 1100, height: 800 } : { width: 1280, height: 900 }, locale: 'en-SG', timezoneId: 'Asia/Singapore',
    executablePath: CHROME,
    bypassCSP: true,                     // WhatsApp's page rules would otherwise block the toolkit from loading
    handleSIGTERM: false, handleSIGINT: false, handleSIGHUP: false,      // we close it ourselves, see quit()
    args: ['--no-first-run', '--disable-dev-shm-usage', '--disable-gpu', ...(LOW_MEM ? LEAN : [])],
  });
  // Always close the browser properly before stopping: killing it mid-write can lose WhatsApp's saved login (= scan the QR code again)
  let quitting = false;
  async function quit(codeNo) {
    if (quitting) return new Promise(() => {}); quitting = true;
    try { await Promise.race([(async () => { try { await page.goto('about:blank', { timeout: 15e3 }); } catch {} await sleep(2000); await ctx.close(); })(), sleep(60e3)]); } catch {}
    process.exit(codeNo);
  }
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => quit(0));
  // the toolkit's sync talks to GitHub through this (like the Tampermonkey loader does on the laptops)
  await ctx.exposeFunction('__imbHttp', async (o) => {
    if (!/^https:\/\/api\.github\.com\/gists/.test(o.url)) return { status: 403, text: '' };
    const r = await fetch(o.url.replace('https://api.github.com', API), { method: o.method, headers: o.headers, body: o.data, signal: LIMIT() });
    return { status: r.status, text: await r.text() };
  });
  await ctx.addInitScript(({ token, host }) => {
    if (location.host !== host) return;
    try {
      localStorage.setItem('imb-sync-token', token);
      localStorage.setItem('imb-watcher', 'true');
    } catch {}
    window.GM = { xmlHttpRequest: (o) => { window.__imbHttp({ url: o.url, method: o.method, headers: o.headers, data: o.data })
      .then((r) => o.onload && o.onload({ status: r.status, responseText: r.text })).catch(() => o.onerror && o.onerror()); } };
  }, { token: TOKEN, host: new URL(WA_URL).host });

  const page = ctx.pages()[0] || (await ctx.newPage());
  let code = '', sha = '', startedAt = Date.now(), revived = 0;
  try { sha = await latestSha(); } catch (e) { log('could not check GitHub:', e.message); }
  async function inject() {
    const url = sha ? rawAt(sha, 'whatsapp-toolkit.user.js') : SCRIPT_URL + '?t=' + Date.now();
    for (let t = 0; t < 3; t++) {
      try { const r = await fetch(url, { signal: LIMIT() }); if (r.ok) { code = await r.text(); break; } log('toolkit download: GitHub answered ' + r.status); } catch (e) { log('could not fetch toolkit:', e.message); }
      await sleep(5000);
    }
    if (!code) return;
    try {
      await page.waitForSelector('body', { state: 'attached', timeout: 240e3 });
      await page.evaluate((src) => { if (window.__imbToolkit) return; window.__imbToolkit = true; const e = document.createElement('script'); e.textContent = src; document.head.appendChild(e); }, code);
      startedAt = Date.now(); log('toolkit started');
    } catch (e) { log('toolkit inject failed (will try again):', String(e.message).split('\n')[0]); }
  }
  async function open() {
    // a small server can need several minutes to load WhatsApp Web: a slow load must not stop the toolkit from being started
    try { await page.goto(WA_URL, { waitUntil: 'commit', timeout: +process.env.GOTO_LIMIT || 300e3 }); } catch (e) { log('slow page load, carrying on:', String(e.message).split('\n')[0]); }
    await inject();
  }
  // the toolkit's own messages go into the server log (sudo journalctl -u imb-watcher)
  page.on('console', (m) => { const t = m.text(); if (/^\[(wor|imb)/.test(t)) log('page:', t.slice(0, 300)); });
  page.on('crash', () => { log('page crashed – exiting so the service restarts'); process.exit(2); });
  await open();
  let openedAt = Date.now(), lastQr = '', checkedAt = Date.now();

  let linking = false, wasReady = false;
  // QR codes are uploaded only for 5 minutes after "Show QR code" was tapped on the orders page: uploading every new code around
  // the clock made GitHub refuse all of the watcher's updates.
  let wantAt = 0, askedAt = 0;
  async function qrWanted() {
    if (Date.now() - askedAt > (Date.now() - wantAt < 5 * 60e3 ? 30e3 : +process.env.QR_POLL || 8e3)) {
      askedAt = Date.now();
      try { const g = await gh('GET', '/gists/' + (await findGist())); const f = g.files && g.files['qr-request.json']; const at = f && f.content ? +JSON.parse(f.content).at || 0 : 0; if (at > wantAt) { wantAt = at; lastQr = ''; pauseUntil = 0; log('QR code asked for on the orders page'); } } catch {}
    }
    return Date.now() - wantAt < 5 * 60e3;
  }
  for (;;) {
    await sleep(linking && Date.now() - wantAt < 5 * 60e3 ? 2500 : linking ? 4000 : 10e3);      // while a QR code is showing, send each new one quickly (WhatsApp changes it every ~20 s)
    try {
      const st = await page.evaluate(() => {
        const ready = !!document.querySelector('#pane-side');
        const qr = document.querySelector('canvas[aria-label*="Scan" i], div[data-ref] canvas, [data-ref] canvas');
        const reload = [...document.querySelectorAll('button, [role="button"]')].find((b) => /reload|click to/i.test(b.innerText || b.getAttribute('aria-label') || '') && b.closest('[data-ref], [data-testid*="qr" i]'));
        if (reload) reload.click();                         // QR timed out: ask for a fresh one
        const blocked = /use WhatsApp on your computer|Use here/i.test(document.body.innerText || '') && !ready;
        if (!ready) localStorage.removeItem('imb-watch-step');
        return { alive: !!window.__imbToolkit, ready, qr: !!qr, blocked, scanAt: +localStorage.getItem('wor-scanAt') || 0, scanProg: localStorage.getItem('wor-scanProg') || '', watchErr: localStorage.getItem('imb-watch-err') || '', syncAt: +localStorage.getItem('imb-sync-at') || 0, syncErr: localStorage.getItem('imb-sync-err') || '' };
      });
      linking = !st.ready && st.qr;
      if (!st.ready) await health(st.qr ? 'needs linking (QR code to scan)' : st.blocked ? 'WhatsApp is open elsewhere' : 'starting', st, sha);
      // Is the toolkit really working? WhatsApp Web sometimes reloads itself, which removes the toolkit, and the chat checks can
      // get stuck. Put it back; if chats still aren't checked after 25 minutes, reload the page, then restart the program.
      if (st.ready && !wasReady) startedAt = Date.now();        // just linked or loaded: the clock for "stuck" starts now
      wasReady = st.ready;
      if (st.ready) {
        if (!st.alive) { log('the toolkit is gone from the page – starting it again'); await inject(); continue; }
        const quiet = Date.now() - Math.max(startedAt, st.scanAt);
        if (quiet > STUCK && !st.scanProg || quiet > 3 * STUCK) {
          if (!calm()) { log('no chat check for ' + Math.round(quiet / 60e3) + ' min, but the server is busy – waiting, not reloading'); continue; }
          if (revived++) { log('chat checks still stuck – restarting'); await quit(4); }
          log('no chat check for ' + Math.round(quiet / 60e3) + ' min – reloading WhatsApp Web'); await open(); openedAt = Date.now(); continue;
        }
        if (st.scanAt > startedAt) revived = 0;
        lastQr = '';
        try { st.lists = await page.evaluate(listStats); } catch {}
        await health('online', st, sha);
        await report('online', { scanAt: st.scanAt, scanProg: st.scanProg, watchErr: st.watchErr, syncAt: st.syncAt, syncErr: st.syncErr, healthUrl });
      } else if (st.qr) {
        if (!(await qrWanted())) { if (lastState !== 'link' || Date.now() - lastReportAt > 5 * 60e3) { if (lastState !== 'link') log('needs linking'); lastReport = ''; await report('link', { waiting: true }); } } else {
        const el = await page.$('canvas[aria-label*="Scan" i], div[data-ref] canvas, [data-ref] canvas');
        const png = el ? (await el.screenshot({ type: 'png' })).toString('base64') : '';
        if (png && png !== lastQr) { lastQr = png; lastReport = ''; await report('link', { qr: 'data:image/png;base64,' + png }); log('waiting for the QR code to be scanned'); }
        }
      } else if (st.blocked) {
        const b = await page.$('text=/^Use here$/i'); if (b) { await b.click(); log('clicked "Use here"'); }
      } else await report('starting');
      if (Date.now() - openedAt > RELOAD_EVERY && st.ready && calm()) { log('scheduled reload'); await open(); openedAt = Date.now(); }
      // self-update: a new commit → newer watcher program? replace it and restart (systemd starts it again);
      // otherwise reload WhatsApp Web with the newer toolkit
      if (Date.now() - checkedAt > UPDATE_EVERY) {
        checkedAt = Date.now();
        try {
          const now = await latestSha();
          if (now && now !== sha) {
            if (st.ready && !calm()) throw new Error('waiting: the server is busy');
            if (st.ready && Date.now() - startedAt < 20 * 60e3) throw new Error('waiting: WhatsApp has only just loaded');   // never restart during the first sync
            const r = await fetch(rawAt(now, 'watcher/watcher.mjs'), { signal: LIMIT() });
            const next = r.ok ? await r.text() : '';
            if (next && next !== readFileSync(SELF, 'utf8')) {
              writeFileSync(SELF, next); log('updated the watcher to ' + now.slice(0, 7) + ' – restarting'); await quit(0);
            }
            // reload WhatsApp Web only if the toolkit itself changed (not for changes to the orders page)
            const tk = await fetch(rawAt(now, 'whatsapp-toolkit.user.js'), { signal: LIMIT() });
            if (!tk.ok) throw new Error('GitHub ' + tk.status);
            const same = (await tk.text()) === code; sha = now;
            if (!same) { log('new toolkit ' + now.slice(0, 7) + ' – reloading WhatsApp Web'); await open(); openedAt = Date.now(); }
          }
        } catch (e) { log('update check failed:', e.message); }
      }
    } catch (e) {
      log('check failed:', e.message);
      if (/closed|crash|Target/i.test(e.message)) await quit(3);
    }
  }
}
main().catch((e) => { log('fatal:', e && e.message); process.exit(1); });
