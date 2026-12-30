// One attempt at getting the free Oracle server; a timer on the Google server runs it every 2 minutes until it succeeds.
// Uses a limited Oracle user that can only list and create servers. Always asks for the free size (1 OCPU, 6 GB and 4 GB in turn) and only when no server exists yet.
import crypto from 'node:crypto';
import fs from 'node:fs';
const DIR = process.env.TRY_DIR || '/var/lib/oracle-try';
const cfg = JSON.parse(fs.readFileSync(DIR + '/config.json', 'utf8'));   // {tenancy, user, region}
const key = crypto.createPrivateKey(fs.readFileSync(DIR + '/api.pem'));
const sshKey = fs.readFileSync(DIR + '/ssh.pub', 'utf8').trim();
const NAME = 'wa-watcher', SHAPE = 'VM.Standard.A1.Flex';
const der = crypto.createPublicKey(key).export({ type: 'spki', format: 'der' });
const fp = crypto.createHash('md5').update(der).digest('hex').match(/../g).join(':');
const HOSTS = { iaas: process.env.IAAS || `https://iaas.${cfg.region}.oraclecloud.com`, identity: process.env.IDENTITY || `https://identity.${cfg.region}.oraclecloud.com` };

async function call(svc, method, path, body) {
  const url = new URL(HOSTS[svc] + '/20160918' + path);
  const h = { date: new Date().toUTCString(), host: url.host };
  const lines = [`(request-target): ${method.toLowerCase()} ${url.pathname}${url.search}`, `date: ${h.date}`, `host: ${h.host}`];
  const names = ['(request-target)', 'date', 'host'];
  let data;
  if (body) {
    data = JSON.stringify(body);
    h['x-content-sha256'] = crypto.createHash('sha256').update(data).digest('base64'); h['content-type'] = 'application/json'; h['content-length'] = String(Buffer.byteLength(data));
    for (const n of ['x-content-sha256', 'content-type', 'content-length']) { names.push(n); lines.push(`${n}: ${h[n]}`); }
  }
  const sig = crypto.sign('sha256', Buffer.from(lines.join('\n')), key).toString('base64');
  h.authorization = `Signature version="1",keyId="${cfg.tenancy}/${cfg.user}/${fp}",algorithm="rsa-sha256",headers="${names.join(' ')}",signature="${sig}"`;
  const r = await fetch(url, { method, headers: h, body: data, signal: AbortSignal.timeout(90e3) });
  const t = await r.text(); let j; try { j = JSON.parse(t); } catch { j = { message: t.slice(0, 200) }; }
  if (!r.ok) throw Object.assign(new Error(j.message || 'HTTP ' + r.status), { code: j.code, status: r.status });
  return j;
}
const qs = (o) => '?' + new URLSearchParams({ compartmentId: cfg.tenancy, ...o });
const statusFile = DIR + '/status.json';
const old = (() => { try { return JSON.parse(fs.readFileSync(statusFile, 'utf8')); } catch { return { n: 0 }; } })();
const sg = () => new Date().toLocaleString('en-GB', { timeZone: 'Asia/Singapore', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true });
const n = old.n + 1, gb = n % 2 ? 6 : 4;
async function report(kind, text, n) {
  const s = { ...old, kind, text, n, at: Date.now() };
  console.log(`try ${n} (${gb} GB): ${text}`);
  if (process.env.GH_TOKEN && cfg.gist && (kind !== old.kind || Date.now() - (old.sent || 0) > 30 * 60e3)) {
    const r = await fetch((process.env.GH_API || 'https://api.github.com') + '/gists/' + cfg.gist, { method: 'PATCH', headers: { authorization: 'Bearer ' + process.env.GH_TOKEN, 'user-agent': 'oracle-try', accept: 'application/vnd.github+json' },
      body: JSON.stringify({ files: { 'oracle-server.txt': { content: `Free Oracle server (tried every 2 minutes from the Google server, asking for 6 GB and 4 GB in turn)\n\nLast report: ${sg()} Singapore\nTries so far: ${n}\nResult: ${text}\n` } } }), signal: AbortSignal.timeout(30e3) }).catch(() => null);
    if (r && r.ok) s.sent = Date.now(); else console.log('report not saved:', r ? r.status : 'no connection');
  }
  fs.writeFileSync(statusFile, JSON.stringify(s));
}
try {
  const live = (await call('iaas', 'GET', '/instances' + qs({ displayName: NAME }))).filter((i) => !/^TERMINAT/.test(i.lifecycleState));
  if (live.length) { await report('ready', 'READY - the Oracle server exists', old.n); fs.writeFileSync(DIR + '/done', live[0].id); process.exit(0); }
  const cacheFile = DIR + '/cache.json';
  let c; try { c = JSON.parse(fs.readFileSync(cacheFile, 'utf8')); if (Date.now() - c.at > 24 * 3600e3) c = null; } catch { c = null; }
  if (!c) {
    const ads = (await call('identity', 'GET', '/availabilityDomains' + qs({}))).map((a) => a.name);
    const sub = (await call('iaas', 'GET', '/subnets' + qs({ displayName: NAME })))[0];
    const img = (await call('iaas', 'GET', '/images' + qs({ operatingSystem: 'Canonical Ubuntu', operatingSystemVersion: '24.04', shape: SHAPE, sortBy: 'TIMECREATED', sortOrder: 'DESC' })))[0];
    if (!ads.length || !sub || !img) throw new Error(`missing: ${[!ads.length && 'zone', !sub && 'network', !img && 'system image'].filter(Boolean).join(', ')}`);
    c = { at: Date.now(), ads, sub: sub.id, img: img.id }; fs.writeFileSync(cacheFile, JSON.stringify(c));
  }
  const vm = await call('iaas', 'POST', '/instances/', {
    compartmentId: cfg.tenancy, availabilityDomain: c.ads[(n >> 1) % c.ads.length], displayName: NAME, shape: SHAPE, shapeConfig: { ocpus: 1, memoryInGBs: gb },
    sourceDetails: { sourceType: 'image', imageId: c.img }, createVnicDetails: { subnetId: c.sub, assignPublicIp: true }, metadata: { ssh_authorized_keys: sshKey } });
  fs.writeFileSync(DIR + '/done', vm.id); await report('ready', `READY - the Oracle server was created (${gb} GB)`, n);
} catch (e) {
  const full = /out of (host )?capacity/i.test(e.message);
  await report(full ? 'full' : 'error:' + (e.code || e.message), full ? 'Out of host capacity (sold out), trying again' : `Problem: ${e.code || ''} ${e.message}`.slice(0, 300), n);
}
