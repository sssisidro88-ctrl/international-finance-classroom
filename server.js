'use strict';
/*
 * 国际金融 · 课堂版 —— Node.js server (file storage locally, Neon PostgreSQL on Render)
 * - 20 learner accounts plus optional teacher-created accounts, one active session per learner
 * - teacher-configured maxOnline limit, kick / disable controls
 * - learning progress + AI usage telemetry for the teacher dashboard
 * - static GitHub Pages version stays unchanged; this server is the secure gate.
 */
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const net = require('node:net');
const { URL } = require('node:url');
const { verifyPassword, hashPassword } = require('./lib/auth');

const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const DATA_DIR = path.join(ROOT, 'data');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const PORT = Number(process.env.PORT || 3000);
// Locally stay on loopback; on Render bind all interfaces so its port scanner can reach us.
const HOST = process.env.HOST || ((process.env.RENDER || process.env.RENDER_EXTERNAL_URL) ? '0.0.0.0' : '127.0.0.1');
const TRUST_PROXY = process.env.TRUST_PROXY === '1';
const DATABASE_URL = process.env.DATABASE_URL || '';
const USE_DB = !!DATABASE_URL;

const USER_COOKIE = 'fin_sid';
const ADMIN_COOKIE = 'fin_admin_sid';
const USER_IDLE_MS = 30 * 60 * 1000;
const USER_MAX_MS = 12 * 60 * 60 * 1000;
const ADMIN_IDLE_MS = 30 * 60 * 1000;
const ADMIN_MAX_MS = 12 * 60 * 60 * 1000;
const ONLINE_WINDOW_MS = 75 * 1000;
const MIN_LEARNER_PASSWORD_LENGTH = 6;
const MIN_ADMIN_PASSWORD_LENGTH = 8;
const SECURITY_EVENT_LIMIT = 300;
const SECURITY_ACTIVITY_LIMIT = 2000;
// Coarse IP geolocation is used only for aggregate regional statistics, with a persistent cache.
const GEOIP_ENABLED = process.env.GEOIP_ENABLED !== '0';
const GEOIP_PROVIDER = 'FreeIPAPI';
const GEOIP_PROVIDER_URL = process.env.GEOIP_PROVIDER_URL || 'https://freeipapi.com/api/json/';
const GEOIP_CACHE_LIMIT = 500;
const GEOIP_MIN_INTERVAL_MS = 1250; // 48/min, below FreeIPAPI free limit (60/min, 10/10s)
const GEOIP_OK_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const GEOIP_ERROR_TTL_MS = 15 * 60 * 1000;
const SERVER_STARTED = Date.now();
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8'
};
const PUBLIC_WITHOUT_LOGIN = new Set(['/login.html', '/login.css', '/login.js', '/admin.html', '/admin.css', '/admin.js', '/security.html', '/security.css', '/security.js', '/favicon.svg']);
const baseHeaders = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()' };

let store = null;
let pool = null;

// In-memory sessions. Restarting the server requires learners to sign in again.
const userSessions = new Map();   // sid -> { username, createdAt, lastSeenAt, ip }
const adminSessions = new Map();  // sid -> { createdAt, lastSeenAt }
const throttle = new Map();       // key -> { count, resetAt, max }
const DUMMY_HASH = hashPassword('not-a-real-account-password');
// Runtime-only traffic telemetry for the admin security console. Never stores request bodies.
const traffic = {
  startedAt: SERVER_STARTED, totalRequests: 0, apiRequests: 0, pageRequests: 0, errorResponses: 0, blockedResponses: 0,
  minuteBuckets: new Map(), ipActivity: new Map()
};
const geoRuntime = { queue: [], queued: new Set(), inFlight: null, timer: null, lastRequestAt: 0, cooldownUntil: 0, lastSuccessAt: null, lastError: null, lastErrorAt: null, okCount: 0, errorCount: 0 };

function nowMs() { return Date.now(); }
function iso(ms) { return new Date(ms).toISOString(); }
function logEvent(type, detail) { console.log(`[${new Date().toLocaleTimeString('zh-CN', { hour12: false })}] ${type}${detail ? ' ' + detail : ''}`); }

let dbDirty = false;
let dbFlushPromise = null;
let dbRetryTimer = null;
let lastDbErrorLog = 0;
async function flushDb() {
  if (!USE_DB || !pool) return;
  dbDirty = true;
  if (dbFlushPromise) return dbFlushPromise;
  dbFlushPromise = (async () => {
    try {
      while (dbDirty) {
        dbDirty = false;
        await pool.query('UPDATE classroom_state SET data = $1::jsonb, updated_at = now() WHERE id = 1', [JSON.stringify(store)]);
      }
    } catch (e) {
      dbDirty = true;
      if (Date.now() - lastDbErrorLog > 15000) { lastDbErrorLog = Date.now(); console.error('Neon save failed (will retry):', e.message); }
      if (!dbRetryTimer) dbRetryTimer = setTimeout(() => { dbRetryTimer = null; flushDb(); }, 5000);
    } finally { dbFlushPromise = null; }
  })();
  return dbFlushPromise;
}
function saveNow() {
  if (USE_DB) return flushDb();
  try {
    const tmp = STORE_PATH + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmp, STORE_PATH);
  } catch (e) { console.error('Failed to save store:', e.message); }
  return Promise.resolve();
}
let saveTimer = null;
function scheduleSave() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => { saveTimer = null; saveNow().catch(() => {}); }, 750);
}
process.on('exit', () => { if (!USE_DB && saveTimer) { clearTimeout(saveTimer); saveTimer = null; saveNow(); } });
let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return; shuttingDown = true;
  try {
    if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
    if (USE_DB) { await flushDb(); await pool.end().catch(() => {}); }
    else await saveNow();
  } catch (e) { console.error('Shutdown save error:', e.message); }
  process.exit(0);
}
process.once('SIGINT', () => { void shutdown('SIGINT'); });
process.once('SIGTERM', () => { void shutdown('SIGTERM'); });

function validateStore() {
  if (!store || !Array.isArray(store.users) || !store.settings) { console.error('Classroom store has an unexpected structure.'); process.exit(1); }
}
function ensureSecurityState() {
  let changed = false;
  if (!store.security || typeof store.security !== 'object' || Array.isArray(store.security)) {
    store.security = { version: 1, initializedAt: iso(nowMs()), events: [] }; changed = true;
  }
  if (!Array.isArray(store.security.events)) { store.security.events = []; changed = true; }
  if (store.security.events.length > SECURITY_EVENT_LIMIT) { store.security.events = store.security.events.slice(-SECURITY_EVENT_LIMIT); changed = true; }
  if (!store.security.geoCache || typeof store.security.geoCache !== 'object' || Array.isArray(store.security.geoCache)) { store.security.geoCache = {}; changed = true; }
  const geoKeys = Object.keys(store.security.geoCache);
  if (geoKeys.length > GEOIP_CACHE_LIMIT) {
    geoKeys.sort((a, b) => String(store.security.geoCache[a].fetchedAt || '').localeCompare(String(store.security.geoCache[b].fetchedAt || '')));
    for (const key of geoKeys.slice(0, geoKeys.length - GEOIP_CACHE_LIMIT)) delete store.security.geoCache[key];
    changed = true;
  }
  return changed;
}
// The original roster used random fin_xxxxxx usernames. Normalise the 20 labelled learners
// to the teacher-requested Fin001..Fin020 format without touching passwords or progress.
function normalizeLearnerUsernames() {
  let renamed = 0;
  for (let i = 1; i <= 20; i++) {
    const label = '学生' + String(i).padStart(2, '0');
    const user = store.users.find(u => u.label === label);
    if (!user) continue;
    const target = 'Fin' + String(i).padStart(3, '0');
    if (user.username === target) continue;
    if (store.users.some(other => other !== user && other.username === target)) {
      console.warn(`Username migration skipped for ${label}: ${target} is already used.`);
      continue;
    }
    user.username = target;
    user.usernameUpdatedAt = iso(nowMs());
    renamed++;
  }
  return renamed;
}
async function initStorage() {
  if (USE_DB) {
    const { Pool } = require('pg');
    const cfg = { connectionString: DATABASE_URL, max: 3, idleTimeoutMillis: 30000, connectionTimeoutMillis: 15000 };
    if (!/localhost|127\.0\.0\.1/.test(DATABASE_URL)) cfg.ssl = { rejectUnauthorized: false };
    pool = new Pool(cfg);
    await pool.query('CREATE TABLE IF NOT EXISTS classroom_state (id integer PRIMARY KEY, data jsonb NOT NULL, updated_at timestamptz NOT NULL DEFAULT now())');
    const r = await pool.query('SELECT data FROM classroom_state WHERE id = 1');
    if (r.rows[0]) {
      store = r.rows[0].data;
      if (typeof store === 'string') store = JSON.parse(store);
    } else if (fs.existsSync(STORE_PATH)) {
      // First cloud boot: import the local, hash-only store generated by setup.js, then never depend on local disk again.
      store = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8'));
      await pool.query('INSERT INTO classroom_state (id, data) VALUES (1, $1::jsonb)', [JSON.stringify(store)]);
      console.log('Seeded Neon classroom_state from local hash-only store.');
    } else {
      throw new Error('Neon database has no classroom_state row and no local seed store was found.');
    }
  } else {
    if (!fs.existsSync(STORE_PATH)) { console.error('Missing data/store.json. Run "node setup.js" first.'); process.exit(1); }
    try { store = JSON.parse(fs.readFileSync(STORE_PATH, 'utf8')); }
    catch (e) { console.error('Could not read data/store.json: ' + e.message); process.exit(1); }
  }
  validateStore();
  const securityInitialized = ensureSecurityState();
  const renamed = normalizeLearnerUsernames();
  if (renamed) {
    logEvent('USERNAME_NORMALIZE', `learner_accounts=${renamed} format=FinNNN`);
  }
  if (renamed || securityInitialized) await saveNow();
}

/* ---------------- helpers ---------------- */
function sendJson(res, status, obj, extraHeaders) {
  const body = JSON.stringify(obj);
  res.writeHead(status, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'Content-Length': Buffer.byteLength(body) }, baseHeaders, extraHeaders || {}));
  res.end(body);
}
function redirect(res, location) {
  res.writeHead(302, Object.assign({ Location: location, 'Cache-Control': 'no-store' }, baseHeaders));
  res.end();
}
function httpError(status, message) { const e = new Error(message); e.status = status; return e; }
function cleanText(v, max) { return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, max); }
function fixedInt(v, max) { const n = Number(v); return Number.isFinite(n) ? Math.max(0, Math.min(max, Math.floor(n))) : 0; }

function parseCookies(req) {
  const out = {};
  for (const part of String(req.headers.cookie || '').split(';')) {
    const i = part.indexOf('='); if (i < 1) continue;
    try { out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim()); } catch (e) { /* skip malformed cookie */ }
  }
  return out;
}
function getClientIp(req) {
  if (TRUST_PROXY && req.headers['cf-connecting-ip']) return cleanText(req.headers['cf-connecting-ip'], 64);
  if (TRUST_PROXY && req.headers['x-forwarded-for']) return cleanText(String(req.headers['x-forwarded-for']).split(',')[0], 64);
  return cleanText(req.socket.remoteAddress || '', 64);
}
function getUserAgent(req) { return cleanText(req.headers['user-agent'] || '', 260); }
/* ---------------- network security telemetry (metadata only) ---------------- */
function securityIpEntry(ip, at) {
  const key = cleanText(ip, 64); if (!key) return null;
  let entry = traffic.ipActivity.get(key);
  if (!entry) {
    entry = { ip: key, firstSeenAt: at, lastSeenAt: at, requests: 0, apiRequests: 0, pageRequests: 0, errorResponses: 0, blockedResponses: 0, incidents: 0, lastIncidentAt: null, lastPath: '', lastMethod: '', lastStatus: 0, accounts: new Map(), userAgents: new Map() };
    traffic.ipActivity.set(key, entry);
    queueGeoLookup(key);
    if (traffic.ipActivity.size > SECURITY_ACTIVITY_LIMIT) { const oldest = traffic.ipActivity.keys().next().value; traffic.ipActivity.delete(oldest); }
  }
  return entry;
}
function securityTrackAccount(ip, actor, username, at) {
  const entry = securityIpEntry(ip, at); if (!entry || !username) return;
  const key = actor + ':' + username;
  if (!entry.accounts.has(key)) entry.accounts.set(key, { actor, username });
}
function normalizeIpAddress(raw) {
  let s = cleanText(raw, 64).trim();
  if (s.toLowerCase().startsWith('::ffff:')) s = s.slice(7);
  if (s.startsWith('[') && s.endsWith(']')) s = s.slice(1, -1);
  return s;
}
function isPublicIp(raw) {
  const s = normalizeIpAddress(raw); const version = net.isIP(s);
  if (version === 4) {
    const p = s.split('.').map(Number); if (p.length !== 4 || p.some(n => !Number.isInteger(n) || n < 0 || n > 255)) return false;
    if (p[0] === 0 || p[0] === 10 || p[0] === 127 || p[0] >= 224) return false;
    if (p[0] === 100 && p[1] >= 64 && p[1] <= 127) return false;       // carrier-grade NAT
    if (p[0] === 169 && p[1] === 254) return false;                     // link-local
    if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return false;         // private
    if (p[0] === 192 && p[1] === 168) return false;                     // private
    if (p[0] === 192 && p[1] === 0 && p[2] === 0) return false;         // IETF protocol assignments
    if (p[0] === 198 && (p[1] === 18 || p[1] === 19)) return false;     // benchmarking
    if (p[0] === 198 && p[1] === 51 && p[2] === 100) return false;      // documentation
    if (p[0] === 203 && p[1] === 0 && p[2] === 113) return false;       // documentation
    return true;
  }
  if (version === 6) {
    const s6 = s.toLowerCase();
    if (s6 === '::1' || s6 === '::' || /^2001:db8:/.test(s6)) return false; // loopback / unspecified / documentation
    if (/^f[cd]/.test(s6) || /^fe[89ab]/.test(s6) || /^ff/.test(s6)) return false; // ULA / link-local / multicast
    return true;
  }
  return false;
}
function geoCacheEntry(ip) { return store && store.security && store.security.geoCache ? store.security.geoCache[normalizeIpAddress(ip)] : null; }
function geoCacheSet(ip, entry) {
  if (!store || !store.security || !store.security.geoCache) return;
  const cache = store.security.geoCache; const key = normalizeIpAddress(ip);
  if (!cache[key] && Object.keys(cache).length >= GEOIP_CACHE_LIMIT) {
    const oldest = Object.keys(cache).sort((a, b) => String(cache[a].fetchedAt || '').localeCompare(String(cache[b].fetchedAt || ''))).slice(0, Math.max(1, Math.floor(GEOIP_CACHE_LIMIT / 10)));
    for (const oldKey of oldest) delete cache[oldKey];
  }
  cache[key] = entry;
}
function geoPublicView(ip) {
  const key = normalizeIpAddress(ip); if (!key) return { status: 'none' };
  if (!isPublicIp(key)) return { status: 'local', note: '本地 / 内网 / 保留地址，不发送给第三方' };
  if (!GEOIP_ENABLED) return { status: 'disabled', note: '地理画像已关闭' };
  const g = geoCacheEntry(key);
  if (g && g.status === 'ok') return { status: 'ok', country: g.country || '', countryCode: g.countryCode || '', region: g.region || '', city: g.city || '', asn: g.asn || '', organization: g.organization || '', isProxy: !!g.isProxy, source: g.source || 'freeipapi.com', fetchedAt: g.fetchedAt || null };
  if (g && g.status === 'error') { queueGeoLookup(key); return { status: 'error', message: g.error || '暂时无法获取', fetchedAt: g.fetchedAt || null }; }
  queueGeoLookup(key); return { status: 'pending' };
}
function scheduleGeoWorker(delay) {
  if (geoRuntime.timer) return;
  geoRuntime.timer = setTimeout(() => { geoRuntime.timer = null; geoRuntimeWorker().catch(e => { console.error('Geolocation worker error:', e && e.message); scheduleGeoWorker(5000); }); }, Math.max(0, delay));
  if (geoRuntime.timer.unref) geoRuntime.timer.unref();
}
function queueGeoLookup(rawIp) {
  if (!GEOIP_ENABLED || !store || !store.security || !store.security.geoCache) return;
  const ip = normalizeIpAddress(rawIp); if (!isPublicIp(ip)) return;
  const cached = store.security.geoCache[ip];
  if (cached && cached.expiresAt && Date.parse(cached.expiresAt) > Date.now()) return;
  if (geoRuntime.queued.has(ip) || geoRuntime.inFlight === ip) return;
  geoRuntime.queue.push(ip); geoRuntime.queued.add(ip); scheduleGeoWorker(0);
}
async function geoRuntimeWorker() {
  if (geoRuntime.inFlight) return;
  const wait = Math.max(0, GEOIP_MIN_INTERVAL_MS - (Date.now() - geoRuntime.lastRequestAt), geoRuntime.cooldownUntil - Date.now());
  if (wait > 0) { scheduleGeoWorker(wait); return; }
  const ip = geoRuntime.queue.shift(); if (!ip) return;
  geoRuntime.queued.delete(ip); geoRuntime.inFlight = ip; geoRuntime.lastRequestAt = Date.now();
  try {
    const resp = await fetch(GEOIP_PROVIDER_URL + encodeURIComponent(ip), { headers: { 'Accept': 'application/json', 'User-Agent': 'InternationalFinanceClassroom/1.0 (aggregate security statistics)' }, signal: AbortSignal.timeout(9000) });
    if (resp.status === 429) { geoRuntime.cooldownUntil = Date.now() + 65000; throw new Error('第三方地理服务限流（429），稍后重试'); }
    if (!resp.ok) throw new Error('第三方地理服务返回 HTTP ' + resp.status);
    let data; try { data = await resp.json(); } catch (e) { throw new Error('第三方地理服务返回的数据格式无效'); }
    if (!data || (!data.countryName && !data.countryCode)) throw new Error('第三方地理服务未返回有效地区');
    const fetchedAt = iso(Date.now());
    const entry = {
      status: 'ok', ip: normalizeIpAddress(data.ipAddress || ip), country: cleanText(data.countryName || '', 60), countryCode: cleanText(data.countryCode || '', 8),
      region: cleanText(data.regionName || '', 80), city: cleanText(data.cityName || '', 80), asn: cleanText(String(data.asn || ''), 24), organization: cleanText(data.asnOrganization || '', 140),
      isProxy: !!data.isProxy, source: 'freeipapi.com', fetchedAt, expiresAt: iso(Date.now() + GEOIP_OK_TTL_MS)
    };
    geoCacheSet(ip, entry); geoRuntime.okCount++; geoRuntime.lastSuccessAt = fetchedAt; geoRuntime.lastError = null; geoRuntime.lastErrorAt = null; scheduleSave();
  } catch (e) {
    const message = cleanText((e && e.message) || '查询失败', 160); const fetchedAt = iso(Date.now());
    geoRuntime.errorCount++; geoRuntime.lastError = message; geoRuntime.lastErrorAt = fetchedAt;
    const prev = store.security.geoCache[ip];
    if (prev && prev.status === 'ok') { prev.lastError = message; prev.lastErrorAt = fetchedAt; prev.expiresAt = iso(Date.now() + GEOIP_ERROR_TTL_MS); }
    else geoCacheSet(ip, { status: 'error', error: message, source: 'freeipapi.com', fetchedAt, expiresAt: iso(Date.now() + GEOIP_ERROR_TTL_MS) });
    scheduleSave();
  } finally {
    geoRuntime.inFlight = null;
    if (geoRuntime.queue.length) scheduleGeoWorker(Math.max(GEOIP_MIN_INTERVAL_MS, geoRuntime.cooldownUntil - Date.now()));
  }
}
function queueKnownGeoLookups() {
  if (!GEOIP_ENABLED || !store || !store.security) return;
  const seen = new Set(); const add = ip => { const k = normalizeIpAddress(ip); if (k && isPublicIp(k)) seen.add(k); };
  for (const ip of traffic.ipActivity.keys()) add(ip);
  for (const user of store.users) {
    add(user.lastIp); add(user.lastLoginIp);
    if (Array.isArray(user.recentIps)) for (const record of user.recentIps) add(record && record.ip);
  }
  add(store.admin.lastLoginIp);
  for (const ip of seen) queueGeoLookup(ip);
}
function securityRememberUserIp(user, ip, userAgent, at) {
  const key = cleanText(ip, 64); if (!user || !key) return;
  if (!Array.isArray(user.recentIps)) user.recentIps = [];
  const ua = cleanText(userAgent, 260); const seen = iso(at);
  const hit = user.recentIps.find(x => x && x.ip === key);
  if (hit) { hit.lastSeenAt = seen; if (ua) hit.userAgent = ua; }
  else {
    user.recentIps.push({ ip: key, firstSeenAt: seen, lastSeenAt: seen, userAgent: ua });
    if (user.recentIps.length > 5) user.recentIps.splice(0, user.recentIps.length - 5);
  }
}
function addSecurityEvent(req, type, severity, options) {
  if (!store || !store.security || !Array.isArray(store.security.events)) return;
  const o = options || {}; const at = nowMs(); const ip = req ? getClientIp(req) : '';
  const level = ['info', 'notice', 'warning', 'critical'].includes(severity) ? severity : 'info';
  const rec = {
    time: iso(at), type: cleanText(type, 40), severity: level,
    actor: cleanText(o.actor || 'system', 16), username: cleanText(o.username || '', 64),
    ip: cleanText(o.ip == null ? ip : o.ip, 64), userAgent: cleanText(o.userAgent == null ? (req ? getUserAgent(req) : '') : o.userAgent, 260),
    detail: cleanText(o.detail || '', 240)
  };
  if (rec.ip && (level === 'warning' || level === 'critical')) { const e = securityIpEntry(rec.ip, at); if (e) { e.incidents = (e.incidents || 0) + 1; e.lastIncidentAt = at; } }
  store.security.events.push(rec);
  if (store.security.events.length > SECURITY_EVENT_LIMIT) store.security.events.splice(0, store.security.events.length - SECURITY_EVENT_LIMIT);
  scheduleSave();
}
function observeRequest(req, res, at) {
  let pathname; try { pathname = new URL(req.url, 'http://localhost').pathname; } catch (e) { return; }
  if (pathname === '/healthz' || pathname.includes('.')) return; // only page routes and API traffic, not static assets
  if (pathname !== '/' && !pathname.startsWith('/api/') && pathname !== '/login' && pathname !== '/admin' && pathname !== '/security') return;
  const ip = getClientIp(req); const entry = securityIpEntry(ip, at); if (!entry) return;
  const isApi = pathname.startsWith('/api/'); const minute = Math.floor(at / 60000);
  traffic.totalRequests++; if (isApi) traffic.apiRequests++; else traffic.pageRequests++;
  let bucket = traffic.minuteBuckets.get(minute);
  if (!bucket) {
    bucket = { minute, total: 0, api: 0, errors: 0, blocked: 0 }; traffic.minuteBuckets.set(minute, bucket);
    for (const key of traffic.minuteBuckets.keys()) if (minute - key > 60) traffic.minuteBuckets.delete(key);
  }
  bucket.total++; if (isApi) bucket.api++;
  entry.requests++; if (isApi) entry.apiRequests++; else entry.pageRequests++;
  entry.lastSeenAt = at; entry.lastPath = cleanText(pathname, 120); entry.lastMethod = cleanText(req.method || '', 10);
  const ua = getUserAgent(req);
  if (ua) { entry.userAgents.set(ua, (entry.userAgents.get(ua) || 0) + 1); if (entry.userAgents.size > 5) entry.userAgents.delete(entry.userAgents.keys().next().value); }
  res.on('finish', () => {
    const status = res.statusCode || 0; entry.lastStatus = status;
    if (status >= 400) { entry.errorResponses++; traffic.errorResponses++; bucket.errors++; }
    if (status === 403 || status === 429) { entry.blockedResponses++; traffic.blockedResponses++; bucket.blocked++; }
  });
}
function isHttps(req) { return !!req.socket.encrypted || (TRUST_PROXY && req.headers['x-forwarded-proto'] === 'https'); }
function setCookie(req, res, name, value, maxAgeSeconds) {
  const bits = [`${name}=${value}`, 'HttpOnly', 'SameSite=Strict', 'Path=/', `Max-Age=${Math.max(0, maxAgeSeconds)}`];
  if (isHttps(req)) bits.push('Secure');
  res.setHeader('Set-Cookie', bits.join('; '));
}
function sameOrigin(req) {
  const origin = req.headers.origin;
  if (!origin) return true; // non-browser clients/tests typically omit Origin; cookie is SameSite=Strict anyway
  try {
    const host = TRUST_PROXY && req.headers['x-forwarded-host'] ? req.headers['x-forwarded-host'] : req.headers.host;
    return new URL(origin).host === host;
  } catch (e) { return false; }
}
function readJson(req, limit = 65536) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = []; let tooLarge = false;
    req.on('data', chunk => {
      size += chunk.length;
      if (size > limit) { tooLarge = true; return; }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (tooLarge) return reject(httpError(413, '请求内容过大'));
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) return resolve({});
      try {
        const obj = JSON.parse(raw);
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error('not object');
        resolve(obj);
      } catch (e) { reject(httpError(400, '请求格式错误')); }
    });
    req.on('error', reject);
  });
}

/* ---------------- session / throttle ---------------- */
function pruneSessions(now = nowMs()) {
  for (const [sid, s] of userSessions) {
    if (now - s.lastSeenAt > USER_IDLE_MS || now - s.createdAt > USER_MAX_MS) userSessions.delete(sid);
  }
  for (const [sid, s] of adminSessions) {
    if (now - s.lastSeenAt > ADMIN_IDLE_MS || now - s.createdAt > ADMIN_MAX_MS) adminSessions.delete(sid);
  }
}
function onlineCount(now = nowMs()) {
  let count = 0;
  for (const s of userSessions.values()) if (now - s.lastSeenAt <= ONLINE_WINDOW_MS) count++;
  return count;
}
function removeUserSessions(username) {
  let n = 0;
  for (const [sid, s] of userSessions) if (s.username === username) { userSessions.delete(sid); n++; }
  return n;
}
function getUserFromReq(req) {
  const sid = parseCookies(req)[USER_COOKIE];
  if (!sid) return null;
  const session = userSessions.get(sid);
  if (!session) return null;
  const now = nowMs();
  if (now - session.lastSeenAt > USER_IDLE_MS || now - session.createdAt > USER_MAX_MS) { userSessions.delete(sid); return null; }
  const user = store.users.find(u => u.username === session.username);
  if (!user || !user.enabled) { userSessions.delete(sid); return null; }
  securityTrackAccount(getClientIp(req), 'learner', user.username, now);
  return { sid, session, user };
}
function getAdminFromReq(req) {
  const sid = parseCookies(req)[ADMIN_COOKIE];
  if (!sid) return null;
  const s = adminSessions.get(sid);
  if (!s) return null;
  const now = nowMs();
  if (now - s.lastSeenAt > ADMIN_IDLE_MS || now - s.createdAt > ADMIN_MAX_MS) { adminSessions.delete(sid); return null; }
  s.lastSeenAt = now;
  securityTrackAccount(getClientIp(req), 'admin', store.admin.username, now);
  return { sid, session: s };
}
function throttleKey(req, scope, username) { return `${scope}|${getClientIp(req)}|${String(username || '').toLowerCase()}`; }
function throttleWait(key, now = nowMs()) {
  const b = throttle.get(key);
  if (!b) return 0;
  if (now >= b.resetAt) { throttle.delete(key); return 0; }
  return b.count >= b.max ? Math.ceil((b.resetAt - now) / 1000) : 0;
}
function throttleFail(key, max, windowMs) {
  const now = nowMs(); const b = throttle.get(key);
  if (!b || now >= b.resetAt) throttle.set(key, { count: 1, resetAt: now + windowMs, max });
  else { b.count++; b.max = max; }
  if (throttle.size > 2000) for (const [k, v] of throttle) if (now >= v.resetAt) throttle.delete(k);
}
function throttleClear(key) { throttle.delete(key); }

/* ---------------- telemetry sanitising ---------------- */
function sanitizeProgress(p) {
  if (!p || typeof p !== 'object') return null;
  const cats = Array.isArray(p.categories) ? p.categories.slice(0, 15).map(c => ({
    name: cleanText(c && c.name, 40), total: fixedInt(c && c.total, 500), answered: fixedInt(c && c.answered, 500),
    attempts: fixedInt(c && c.attempts, 1000000), correct: fixedInt(c && c.correct, 1000000),
    accuracy: fixedInt(c && c.accuracy, 100), progress: fixedInt(c && c.progress, 100)
  })) : [];
  const types = Array.isArray(p.types) ? p.types.slice(0, 8).map(t => ({
    name: cleanText(t && t.name, 20), total: fixedInt(t && t.total, 500), answered: fixedInt(t && t.answered, 500),
    attempts: fixedInt(t && t.attempts, 1000000), correct: fixedInt(t && t.correct, 1000000), accuracy: fixedInt(t && t.accuracy, 100)
  })) : [];
  return {
    answered: fixedInt(p.answered, 102), attempts: fixedInt(p.attempts, 1000000), correct: fixedInt(p.correct, 1000000),
    accuracy: fixedInt(p.accuracy, 100), wrong: fixedInt(p.wrong, 102), favorites: fixedInt(p.favorites, 102),
    streak: fixedInt(p.streak, 100000), bestStreak: fixedInt(p.bestStreak, 100000), aiCount: fixedInt(p.aiCount, 1000000),
    categories: cats, types, updatedAt: iso(nowMs())
  };
}
function publicAccount(u, now, onlineSet) {
  return {
    id: u.id, label: u.label, username: u.username, enabled: !!u.enabled, online: onlineSet.has(u.username),
    lastLoginAt: u.lastLoginAt || null, lastLoginIp: u.lastLoginIp || null, loginCount: u.loginCount || 0,
    passwordChangedAt: u.passwordChangedAt || null,
    lastSeenAt: u.lastSeenAt || null, lastIp: u.lastIp || null, lastUserAgent: u.lastUserAgent || null,
    lastView: u.lastView || null, viewDetail: u.viewDetail || null,
    aiCount: u.aiCount || 0, lastAiAt: u.lastAiAt || null, lastAiQuery: u.lastAiQuery || null,
    progress: u.progress || null
  };
}

function geographyStats(onlineMap) {
  const regions = new Map();
  // Regional statistics describe the 20 official learner accounts; test/admin accounts are excluded.
  const statUsers = store.users.filter(u => /^学生\d{2}$/.test(String(u.label || '')) && u.username !== 'admin001');
  const getRegion = g => {
    const key = (g.countryCode || g.country || '?') + '|' + (g.region || '');
    let region = regions.get(key);
    if (!region) { region = { key, country: g.country || '', countryCode: g.countryCode || '', region: g.region || '', accounts: 0, onlineAccounts: 0, requests: 0, ipSet: new Set(), cities: new Map() }; regions.set(key, region); }
    return region;
  };
  let resolvedAccounts = 0, pendingAccounts = 0, localAccounts = 0, failedAccounts = 0, noIpAccounts = 0;
  for (const u of statUsers) {
    const session = onlineMap.get(u.username);
    const ip = normalizeIpAddress((session && session.ip) || u.lastIp || u.lastLoginIp || (Array.isArray(u.recentIps) && u.recentIps.length ? u.recentIps[u.recentIps.length - 1].ip : ''));
    if (!ip) { noIpAccounts++; continue; }
    if (!isPublicIp(ip)) { localAccounts++; continue; }
    if (!GEOIP_ENABLED) continue;
    const g = geoCacheEntry(ip);
    if (g && g.status === 'ok') {
      resolvedAccounts++; const region = getRegion(g); region.accounts++; if (session) region.onlineAccounts++; region.ipSet.add(ip);
      if (g.city) { const city = region.cities.get(g.city) || { city: g.city, accounts: 0 }; city.accounts++; region.cities.set(g.city, city); }
    } else if (g && g.status === 'error') failedAccounts++; else { pendingAccounts++; queueGeoLookup(ip); }
  }
  for (const e of traffic.ipActivity.values()) {
    if (!isPublicIp(e.ip)) continue; const g = geoCacheEntry(e.ip); if (!g || g.status !== 'ok') continue;
    const region = getRegion(g); region.requests += e.requests; region.ipSet.add(normalizeIpAddress(e.ip));
  }
  const byRegion = [...regions.values()].map(r => ({ country: r.country, countryCode: r.countryCode, region: r.region, accounts: r.accounts, onlineAccounts: r.onlineAccounts, requests: r.requests, ipCount: r.ipSet.size, cities: [...r.cities.values()].sort((a, b) => b.accounts - a.accounts).slice(0, 6) }))
    .sort((a, b) => b.accounts - a.accounts || b.onlineAccounts - a.onlineAccounts || b.requests - a.requests || String(a.country).localeCompare(String(b.country)) || String(a.region).localeCompare(String(b.region)));
  const countries = new Map();
  for (const r of byRegion) {
    const key = r.countryCode || r.country || '?'; let c = countries.get(key);
    if (!c) { c = { key, country: r.country || '', countryCode: r.countryCode || '', accounts: 0, onlineAccounts: 0, requests: 0, regionCount: 0 }; countries.set(key, c); }
    c.accounts += r.accounts; c.onlineAccounts += r.onlineAccounts; c.requests += r.requests; c.regionCount++;
  }
  const cached = Object.values(store.security.geoCache || {});
  return { byRegion, byCountry: [...countries.values()].sort((a, b) => b.accounts - a.accounts || b.requests - a.requests), resolvedAccounts, pendingAccounts, localAccounts, failedAccounts, noIpAccounts, totalAccounts: statUsers.length, excludedTestAccounts: store.users.length - statUsers.length, cache: { total: cached.length, ok: cached.filter(g => g && g.status === 'ok').length, error: cached.filter(g => g && g.status === 'error').length } };
}
function securityOverview(now = nowMs()) {
  pruneSessions(now);
  if (GEOIP_ENABLED) queueKnownGeoLookups();
  const onlineMap = new Map();
  for (const s of userSessions.values()) if (now - s.lastSeenAt <= ONLINE_WINDOW_MS) onlineMap.set(s.username, s);
  const onlineSet = new Set(onlineMap.keys());
  const onlineSessions = [...onlineMap.values()].map(s => {
    const u = store.users.find(x => x.username === s.username) || {};
    return {
      username: s.username, label: u.label || s.username, ip: s.ip || u.lastLoginIp || '', userAgent: s.userAgent || u.lastUserAgent || '',
      sessionStartedAt: iso(s.createdAt), lastSeenAt: iso(s.lastSeenAt), lastLoginAt: u.lastLoginAt || null, lastView: u.lastView || null
    };
  }).sort((a, b) => (a.lastSeenAt < b.lastSeenAt ? 1 : -1));
  const accounts = store.users.map(u => ({
    id: u.id, label: u.label, username: u.username, enabled: !!u.enabled, online: onlineSet.has(u.username),
    lastLoginAt: u.lastLoginAt || null, lastLoginIp: u.lastLoginIp || null, lastLoginUserAgent: u.lastLoginUserAgent || null, loginCount: u.loginCount || 0,
    lastSeenAt: u.lastSeenAt || null, lastIp: u.lastIp || null, lastUserAgent: u.lastUserAgent || null,
    recentIps: (Array.isArray(u.recentIps) ? u.recentIps.slice(-5).reverse() : []).map(x => ({ ip: x.ip || '', firstSeenAt: x.firstSeenAt || null, lastSeenAt: x.lastSeenAt || null, userAgent: x.userAgent || '' }))
  }));

  const events = store.security.events.slice().reverse().map(e => ({
    time: e.time, type: e.type, severity: e.severity, actor: e.actor, username: e.username || '', ip: e.ip || '', userAgent: e.userAgent || '', detail: e.detail || ''
  }));
  const recentWall = now - 15 * 60 * 1000;
  const recent = events.filter(e => { const t = Date.parse(e.time); return t >= recentWall && t <= now + 1000; });
  const recentFailedLogins = recent.filter(e => e.type === 'login_failed' || e.type === 'admin_login_failed').length;
  const recentDenied = recent.filter(e => e.type === 'login_denied').length;
  const recentRateLimits = recent.filter(e => e.type === 'rate_limited').length;
  const recentCsrf = recent.filter(e => e.type === 'csrf_blocked').length;
  const recentIpChanges = recent.filter(e => e.type === 'ip_changed').length;
  const recentWarnings = recent.filter(e => e.severity === 'warning' || e.severity === 'critical').length;

  const bucketNow = Math.floor(now / 60000);
  const buckets = [];
  for (let i = 29; i >= 0; i--) {
    const minute = bucketNow - i; const b = traffic.minuteBuckets.get(minute) || {};
    buckets.push({ minute, label: iso(minute * 60000), total: b.total || 0, api: b.api || 0, errors: b.errors || 0, blocked: b.blocked || 0 });
  }
  const windowTotal = buckets.reduce((n, b) => n + b.total, 0);
  const windowErrors = buckets.reduce((n, b) => n + b.errors, 0);
  const windowBlocked = buckets.reduce((n, b) => n + b.blocked, 0);
  const last15 = buckets.slice(-15);
  const recentRequests = last15.reduce((n, b) => n + b.total, 0);
  const recentErrors = last15.reduce((n, b) => n + b.errors, 0);

  const ipActivity = [...traffic.ipActivity.values()];
  const topIPs = ipActivity.slice().sort((a, b) => (b.incidents - a.incidents) || (b.requests - a.requests) || (b.lastSeenAt - a.lastSeenAt)).slice(0, 15).map(e => ({
    ip: e.ip, requests: e.requests, apiRequests: e.apiRequests, pageRequests: e.pageRequests, errorResponses: e.errorResponses, blockedResponses: e.blockedResponses,
    incidents: e.incidents || 0, lastIncidentAt: e.lastIncidentAt ? iso(e.lastIncidentAt) : null, firstSeenAt: iso(e.firstSeenAt), lastSeenAt: iso(e.lastSeenAt),
    lastPath: e.lastPath, lastMethod: e.lastMethod, lastStatus: e.lastStatus,
    accounts: [...e.accounts.values()], userAgents: [...e.userAgents.keys()].slice(0, 3)
  }));
  for (const account of accounts) {
    const session = onlineMap.get(account.username);
    const latestIp = (session && session.ip) || account.lastIp || account.lastLoginIp || (account.recentIps[0] && account.recentIps[0].ip) || '';
    account.latestIp = normalizeIpAddress(latestIp); account.geo = geoPublicView(latestIp);
  }
  for (const entry of topIPs) entry.geo = geoPublicView(entry.ip);
  const geography = geographyStats(onlineMap);

  const alerts = [];
  const failByIp = new Map();
  for (const e of recent) if (['login_failed', 'admin_login_failed', 'rate_limited'].includes(e.type) && e.ip) failByIp.set(e.ip, (failByIp.get(e.ip) || 0) + 1);
  for (const [ip, count] of [...failByIp.entries()].sort((a, b) => b[1] - a[1]).slice(0, 5)) {
    if (count >= 3) alerts.push({ level: 'warning', code: 'repeated_auth_failures', title: '同一出口 IP 多次认证失败', detail: `近 15 分钟 ${count} 次登录失败或被限流，请核实是否为本人操作。`, ip });
  }
  if (recentCsrf > 0) alerts.push({ level: 'warning', code: 'csrf_blocked', title: '发现跨站写请求并被拦截', detail: `近 15 分钟共 ${recentCsrf} 次来源不符的写请求被拒绝。`, ip: '' });
  if (recentRateLimits > 0 && !alerts.some(a => a.code === 'repeated_auth_failures')) alerts.push({ level: 'warning', code: 'rate_limited', title: '触发登录限流', detail: `近 15 分钟有 ${recentRateLimits} 次尝试被限流。`, ip: '' });
  const sharedIPs = ipActivity.filter(e => new Set([...e.accounts.values()].filter(a => a.actor === 'learner').map(a => a.username)).size >= 2);
  for (const e of sharedIPs.sort((a, b) => b.lastSeenAt - a.lastSeenAt).slice(0, 5)) {
    const names = [...new Set([...e.accounts.values()].filter(a => a.actor === 'learner').map(a => a.username))];
    alerts.push({ level: 'notice', code: 'shared_ip', title: '同一出口 IP 出现多个学生账号', detail: `${names.join('、')} 共用出口 IP；可能是同一手机/校园网络或运营商共享地址，请结合登录时间判断。`, ip: e.ip });
  }
  if (recentIpChanges > 0) alerts.push({ level: 'info', code: 'ip_changed', title: '检测到学习账号出口 IP 变化', detail: `近 15 分钟记录到 ${recentIpChanges} 次 IP 变化；移动网络切换基站或 Wi-Fi/流量切换时较常见。`, ip: '' });
  alerts.sort((a, b) => ({ critical: 0, warning: 1, notice: 2, info: 3 }[a.level] - { critical: 0, warning: 1, notice: 2, info: 3 }[b.level]));

  return {
    ok: true, generatedAt: iso(now), monitoringSince: iso(traffic.startedAt), uptimeSec: Math.round((now - SERVER_STARTED) / 1000),
    privacy: '仅记录访问与账号安全所需的网络元数据；不记录密码、AI Key、请求正文或答题内容。',
    summary: {
      onlineLearners: onlineMap.size, onlineIps: new Set(onlineSessions.map(s => s.ip).filter(Boolean)).size,
      totalRequests: traffic.totalRequests, apiRequests: traffic.apiRequests, errorResponses: traffic.errorResponses, blockedResponses: traffic.blockedResponses,
      recentRequests, recentErrors, windowRequests: windowTotal, windowErrors, windowBlocked,
      recentFailedLogins, recentDenied, recentRateLimits, recentCsrf, recentIpChanges, recentWarnings,
      trackedIps: traffic.ipActivity.size, eventCount: events.length, warningCount: alerts.filter(a => a.level === 'warning' || a.level === 'critical').length
    },
    traffic: { windowMinutes: 30, buckets }, alerts, topIPs, onlineSessions, accounts,
    geo: { enabled: GEOIP_ENABLED, provider: GEOIP_PROVIDER, providerUrl: 'https://freeipapi.com', ttlDays: 30, cacheLimit: GEOIP_CACHE_LIMIT, minIntervalMs: GEOIP_MIN_INTERVAL_MS, queued: geoRuntime.queue.length, inFlight: geoRuntime.inFlight || null, lastSuccessAt: geoRuntime.lastSuccessAt, lastError: geoRuntime.lastError, lastErrorAt: geoRuntime.lastErrorAt },
    geography,
    admin: { username: store.admin.username, lastLoginAt: store.admin.lastLoginAt || null, lastLoginIp: store.admin.lastLoginIp || null, lastLoginUserAgent: store.admin.lastLoginUserAgent || null, passwordChangedAt: store.admin.passwordChangedAt || null, activeSessions: adminSessions.size },
    recentEvents: events
  };
}

/* ---------------- page and API handlers ---------------- */
async function handleLogin(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: '请使用 POST 登录' });
  if (!sameOrigin(req)) { addSecurityEvent(req, 'csrf_blocked', 'warning', { actor: 'anonymous', detail: '学生登录接口拦截跨站写请求' }); return sendJson(res, 403, { error: '请求来源不被允许' }); }
  let body; try { body = await readJson(req, 4096); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
  const username = cleanText(body.username, 64); const password = typeof body.password === 'string' ? body.password : '';
  if (!username || !password || password.length > 200) return sendJson(res, 400, { error: '请输入账号和密码' });
  const key = throttleKey(req, 'user', username); const wait = throttleWait(key);
  if (wait) { addSecurityEvent(req, 'rate_limited', 'warning', { actor: 'anonymous', username, detail: `学生登录尝试过多，需等待 ${wait} 秒` }); return sendJson(res, 429, { error: `尝试次数过多，请 ${wait} 秒后再试` }, { 'Retry-After': String(wait) }); }
  const user = store.users.find(u => u.username === username);
  const ok = verifyPassword(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok) { addSecurityEvent(req, 'login_failed', 'warning', { actor: 'anonymous', username, detail: '学生登录：账号或密码错误' }); throttleFail(key, 12, 10 * 60 * 1000); return sendJson(res, 401, { error: '账号或密码不正确' }); }
  if (!user.enabled) { addSecurityEvent(req, 'login_denied', 'warning', { actor: 'learner', username: user.username, detail: '已停用账号尝试登录' }); return sendJson(res, 403, { error: '该账号已停用，请联系老师。' }); }
  throttleClear(key);
  const now = nowMs(); pruneSessions(now);
  // One active session per learner: a new login replaces any older session for that learner.
  const replaced = removeUserSessions(user.username);
  const max = Math.max(0, Math.min(store.users.length, Number(store.settings.maxOnline) || 0));
  const currentOnline = onlineCount(now);
  if (currentOnline >= max) {
    logEvent('LOGIN_LIMIT', `${user.username} online=${currentOnline}/${max}`);
    addSecurityEvent(req, 'login_denied', 'warning', { actor: 'learner', username: user.username, detail: `达到同时在线上限 ${currentOnline}/${max}` });
    return sendJson(res, 403, { error: `当前在线人数已达上限（${max} 人），请稍后再登录。`, code: 'ONLINE_LIMIT', online: currentOnline, maxOnline: max });
  }
  const sid = crypto.randomBytes(32).toString('hex');
  const ip = getClientIp(req), ua = getUserAgent(req);
  userSessions.set(sid, { username: user.username, createdAt: now, lastSeenAt: now, ip, userAgent: ua });
  user.loginCount = (user.loginCount || 0) + 1; user.lastLoginAt = iso(now); user.lastLoginIp = ip; user.lastLoginUserAgent = ua; user.lastSeenAt = iso(now);
  securityRememberUserIp(user, ip, ua, now);
  securityTrackAccount(ip, 'learner', user.username, now);
  addSecurityEvent(req, 'login_success', 'info', { actor: 'learner', username: user.username, detail: replaced ? `登录成功；替换旧会话 ${replaced} 个` : '登录成功' });
  saveNow(); setCookie(req, res, USER_COOKIE, sid, USER_MAX_MS / 1000);
  logEvent('LOGIN', user.username);
  return sendJson(res, 200, { ok: true, user: { username: user.username, label: user.label } });
}

async function handleUserApi(req, res, pathname) {
  if (pathname === '/api/me' && req.method === 'GET') {
    const auth = getUserFromReq(req);
    if (!auth) return sendJson(res, 401, { error: '未登录或登录已过期', code: 'AUTH_REQUIRED' });
    return sendJson(res, 200, { ok: true, user: { username: auth.user.username, label: auth.user.label } });
  }
  if (pathname === '/api/logout' && req.method === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '请求来源不被允许' });
    const sid = parseCookies(req)[USER_COOKIE];
    if (sid) {
      const s = userSessions.get(sid);
      if (s) { const u = store.users.find(x => x.username === s.username); if (u) u.lastSeenAt = iso(nowMs()); }
      userSessions.delete(sid); scheduleSave();
    }
    setCookie(req, res, USER_COOKIE, '', 0);
    return sendJson(res, 200, { ok: true });
  }
  if (pathname === '/api/heartbeat' && req.method === 'POST') {
    if (!sameOrigin(req)) { addSecurityEvent(req, 'csrf_blocked', 'warning', { actor: 'anonymous', detail: '学生心跳接口拦截跨站写请求' }); return sendJson(res, 403, { error: '请求来源不被允许' }); }
    const auth = getUserFromReq(req);
    if (!auth) return sendJson(res, 401, { error: '未登录或登录已过期', code: 'AUTH_REQUIRED' });
    let body; try { body = await readJson(req, 65536); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
    const now = nowMs(); const ip = getClientIp(req), ua = getUserAgent(req), previousIp = auth.user.lastIp;
    auth.session.lastSeenAt = now; auth.session.ip = ip; auth.session.userAgent = ua;
    auth.user.lastSeenAt = iso(now); auth.user.lastIp = ip; auth.user.lastUserAgent = ua;
    securityRememberUserIp(auth.user, ip, ua, now); securityTrackAccount(ip, 'learner', auth.user.username, now);
    if (previousIp && previousIp !== ip) addSecurityEvent(req, 'ip_changed', 'info', { actor: 'learner', username: auth.user.username, detail: `网络出口 IP 变化：${previousIp} → ${ip}` });
    auth.user.lastView = cleanText(body.view, 30) || null; auth.user.viewDetail = cleanText(body.viewDetail, 180) || null;
    if (body.progress && typeof body.progress === 'object') auth.user.progress = sanitizeProgress(body.progress);
    scheduleSave();
    return sendJson(res, 200, { ok: true, online: onlineCount(now), maxOnline: store.settings.maxOnline });
  }
  if (pathname === '/api/ai-event' && req.method === 'POST') {
    if (!sameOrigin(req)) { addSecurityEvent(req, 'csrf_blocked', 'warning', { actor: 'anonymous', detail: 'AI 使用事件接口拦截跨站写请求' }); return sendJson(res, 403, { error: '请求来源不被允许' }); }
    const auth = getUserFromReq(req);
    if (!auth) return sendJson(res, 401, { error: '未登录或登录已过期', code: 'AUTH_REQUIRED' });
    let body; try { body = await readJson(req, 4096); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
    auth.user.aiCount = (auth.user.aiCount || 0) + 1; auth.user.lastAiAt = iso(nowMs()); auth.user.lastAiQuery = cleanText(body.query, 500) || null;
    scheduleSave();
    return sendJson(res, 200, { ok: true, aiCount: auth.user.aiCount });
  }
  if (pathname.startsWith('/api/admin/')) return handleAdminApi(req, res, pathname);
  return sendJson(res, 404, { error: '接口不存在' });
}

async function handleAdminApi(req, res, pathname) {
  if (pathname === '/api/admin/login') {
    if (req.method !== 'POST') return sendJson(res, 405, { error: '请使用 POST 登录' });
    if (!sameOrigin(req)) { addSecurityEvent(req, 'csrf_blocked', 'warning', { actor: 'anonymous', detail: '管理员登录接口拦截跨站写请求' }); return sendJson(res, 403, { error: '请求来源不被允许' }); }
    let body; try { body = await readJson(req, 4096); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
    const username = cleanText(body.username, 64); const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password || password.length > 200) return sendJson(res, 400, { error: '请输入管理员账号和密码' });
    const key = throttleKey(req, 'admin', username); const wait = throttleWait(key);
    if (wait) { addSecurityEvent(req, 'rate_limited', 'warning', { actor: 'admin', username, detail: `管理员登录尝试过多，需等待 ${wait} 秒` }); return sendJson(res, 429, { error: `尝试次数过多，请 ${wait} 秒后再试` }, { 'Retry-After': String(wait) }); }
    const ok = verifyPassword(password, username === store.admin.username ? store.admin.passwordHash : DUMMY_HASH) && username === store.admin.username;
    if (!ok) { addSecurityEvent(req, 'admin_login_failed', 'warning', { actor: 'admin', username, detail: '管理员登录失败：账号或密码错误' }); throttleFail(key, 8, 10 * 60 * 1000); return sendJson(res, 401, { error: '管理员账号或密码不正确' }); }
    throttleClear(key);
    const now = nowMs(); adminSessions.clear();
    const sid = crypto.randomBytes(32).toString('hex');
    adminSessions.set(sid, { createdAt: now, lastSeenAt: now });
    store.admin.lastLoginAt = iso(now); store.admin.lastLoginIp = getClientIp(req); store.admin.lastLoginUserAgent = getUserAgent(req);
    securityTrackAccount(getClientIp(req), 'admin', store.admin.username, now);
    addSecurityEvent(req, 'admin_login_success', 'info', { actor: 'admin', username: store.admin.username, detail: '教师管理员登录后台成功' });
    saveNow();
    setCookie(req, res, ADMIN_COOKIE, sid, ADMIN_MAX_MS / 1000);
    logEvent('ADMIN_LOGIN', 'teacher');
    return sendJson(res, 200, { ok: true, admin: { username: store.admin.username } });
  }
  if (pathname === '/api/admin/logout' && req.method === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '请求来源不被允许' });
    const sid = parseCookies(req)[ADMIN_COOKIE]; if (sid) { adminSessions.delete(sid); addSecurityEvent(req, 'admin_logout', 'info', { actor: 'admin', username: store.admin.username, detail: '教师管理员退出后台' }); }
    setCookie(req, res, ADMIN_COOKIE, '', 0);
    return sendJson(res, 200, { ok: true });
  }
  const admin = getAdminFromReq(req);
  if (!admin) return sendJson(res, 401, { error: '需要管理员登录', code: 'ADMIN_AUTH_REQUIRED' });

  if (pathname === '/api/admin/security/overview' && req.method === 'GET') {
    return sendJson(res, 200, securityOverview());
  }
  if (pathname === '/api/admin/overview' && req.method === 'GET') {
    pruneSessions();
    const now = nowMs(); const onlineMap = new Map();
    for (const s of userSessions.values()) if (now - s.lastSeenAt <= ONLINE_WINDOW_MS) onlineMap.set(s.username, s);
    const onlineSet = new Set(onlineMap.keys());
    const accounts = store.users.map(u => Object.assign(publicAccount(u, now, onlineSet), { onlineSince: onlineMap.has(u.username) ? iso(onlineMap.get(u.username).createdAt) : null }));
    const attempted = accounts.filter(a => a.progress && a.progress.attempts > 0);
    const avgAccuracy = attempted.length ? Math.round(attempted.reduce((s, a) => s + (a.progress.accuracy || 0), 0) / attempted.length) : 0;
    return sendJson(res, 200, {
      ok: true, serverTime: iso(now), uptimeSec: Math.round((now - SERVER_STARTED) / 1000),
      maxOnline: store.settings.maxOnline, onlineCount: onlineMap.size, totalAccounts: store.users.length,
      enabledAccounts: store.users.filter(u => u.enabled).length, attemptedAccounts: attempted.length, avgAccuracy,
      admin: { username: store.admin.username, lastLoginAt: store.admin.lastLoginAt || null, passwordChangedAt: store.admin.passwordChangedAt || null },
      accounts
    });
  }
  if (pathname === '/api/admin/settings' && req.method === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '请求来源不被允许' });
    let body; try { body = await readJson(req, 4096); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
    const max = Number(body.maxOnline);
    if (!Number.isInteger(max) || max < 0 || max > store.users.length) return sendJson(res, 400, { error: `在线上限需为 0–${store.users.length} 的整数` });
    store.settings.maxOnline = max;
    addSecurityEvent(req, 'admin_action', 'info', { actor: 'admin', username: store.admin.username, detail: `调整同时在线上限为 ${max}` });
    saveNow(); logEvent('ADMIN_SET', `maxOnline=${max}`);
    return sendJson(res, 200, { ok: true, maxOnline: max, onlineCount: onlineCount() });
  }
  if (pathname === '/api/admin/users' && req.method === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '请求来源不被允许' });
    let body; try { body = await readJson(req, 4096); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
    const username = cleanText(body.username, 32);
    const password = typeof body.password === 'string' ? body.password : '';
    const label = cleanText(body.label, 24) || '测试账号';
    if (!/^[A-Za-z0-9_.-]{3,32}$/.test(username)) return sendJson(res, 400, { error: '账号需为3–32位字母、数字、点、下划线或短横线' });
    if (password.length < MIN_LEARNER_PASSWORD_LENGTH || password.length > 200) return sendJson(res, 400, { error: '密码长度需为6–200位' });
    let user = store.users.find(u => u.username === username); const existed = !!user;
    if (user) {
      user.passwordHash = hashPassword(password); user.enabled = true; user.label = label; user.passwordChangedAt = iso(nowMs());
    } else {
      const id = Math.max(0, ...store.users.map(u => Number(u.id) || 0)) + 1;
      user = { id, label, username, passwordHash: hashPassword(password), enabled: true, createdAt: iso(nowMs()), passwordChangedAt: iso(nowMs()), lastLoginAt: null, lastLoginIp: null, loginCount: 0, lastSeenAt: null, lastIp: null, lastUserAgent: null, lastView: null, viewDetail: null, aiCount: 0, lastAiAt: null, lastAiQuery: null, progress: null };
      store.users.push(user);
    }
    removeUserSessions(username);
    addSecurityEvent(req, 'admin_action', 'warning', { actor: 'admin', username: store.admin.username, detail: existed ? `重置已有学生账号密码：${username}` : `创建学生账号：${username}（仅学生权限）` });
    await saveNow();
    logEvent('ADMIN_USER_UPSERT', username + ' role=learner');
    return sendJson(res, 200, { ok: true, user: { id: user.id, username: user.username, label: user.label, role: 'learner' }, totalAccounts: store.users.length });
  }
  if (pathname === '/api/admin/users/password' && req.method === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '请求来源不被允许' });
    let body; try { body = await readJson(req, 4096); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
    const user = store.users.find(u => u.username === cleanText(body.username, 64));
    if (!user) return sendJson(res, 404, { error: '学生账号不存在' });
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (newPassword.length < MIN_LEARNER_PASSWORD_LENGTH || newPassword.length > 200) return sendJson(res, 400, { error: `新密码长度需为${MIN_LEARNER_PASSWORD_LENGTH}–200位` });
    if (verifyPassword(newPassword, user.passwordHash)) return sendJson(res, 400, { error: '新密码不能与原密码相同' });
    user.passwordHash = hashPassword(newPassword); user.passwordChangedAt = iso(nowMs());
    const kicked = removeUserSessions(user.username);
    // A password reset should also release failed-login lockouts for this learner.
    for (const k of throttle.keys()) if (k.startsWith('user|') && k.endsWith('|' + user.username.toLowerCase())) throttle.delete(k);
    addSecurityEvent(req, 'admin_password_reset', 'warning', { actor: 'admin', username: store.admin.username, detail: `重设学生 ${user.username} 的登录密码；踢下线 ${kicked} 个会话` });
    await saveNow();
    logEvent('ADMIN_PASSWORD_RESET', `${user.username} kicked=${kicked}`);
    return sendJson(res, 200, { ok: true, username: user.username, label: user.label, kicked, passwordChangedAt: user.passwordChangedAt });
  }
  if (pathname === '/api/admin/password' && req.method === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '请求来源不被允许' });
    let body; try { body = await readJson(req, 4096); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
    const currentPassword = typeof body.currentPassword === 'string' ? body.currentPassword : '';
    const newPassword = typeof body.newPassword === 'string' ? body.newPassword : '';
    if (!currentPassword || currentPassword.length > 200) return sendJson(res, 400, { error: '请输入当前管理员密码' });
    if (newPassword.length < MIN_ADMIN_PASSWORD_LENGTH || newPassword.length > 200) return sendJson(res, 400, { error: `新密码长度需为${MIN_ADMIN_PASSWORD_LENGTH}–200位` });
    if (newPassword === currentPassword) return sendJson(res, 400, { error: '新密码不能与当前密码相同' });
    const key = throttleKey(req, 'admin-password', store.admin.username); const wait = throttleWait(key);
    if (wait) return sendJson(res, 429, { error: `尝试次数过多，请 ${wait} 秒后再试` }, { 'Retry-After': String(wait) });
    if (!verifyPassword(currentPassword, store.admin.passwordHash)) {
      throttleFail(key, 8, 10 * 60 * 1000);
      return sendJson(res, 400, { error: '当前管理员密码不正确' });
    }
    throttleClear(key);
    const now = iso(nowMs());
    store.admin.passwordHash = hashPassword(newPassword); store.admin.passwordChangedAt = now;
    // A teacher password change revokes every admin session, including this one.
    adminSessions.clear();
    for (const k of throttle.keys()) if (k.startsWith('admin|')) throttle.delete(k);
    addSecurityEvent(req, 'admin_password_changed', 'warning', { actor: 'admin', username: store.admin.username, detail: '管理员修改教师后台密码；撤销全部后台会话' });
    await saveNow();
    setCookie(req, res, ADMIN_COOKIE, '', 0);
    logEvent('ADMIN_PASSWORD_CHANGED', 'teacher sessions_revoked=all');
    return sendJson(res, 200, { ok: true, reloginRequired: true, passwordChangedAt: now });
  }
  if (pathname === '/api/admin/toggle' && req.method === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '请求来源不被允许' });
    let body; try { body = await readJson(req, 4096); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
    const user = store.users.find(u => u.username === cleanText(body.username, 64));
    if (!user || typeof body.enabled !== 'boolean') return sendJson(res, 400, { error: '参数错误' });
    user.enabled = body.enabled;
    if (!user.enabled) { removeUserSessions(user.username); user.lastSeenAt = iso(nowMs()); }
    addSecurityEvent(req, 'account_toggled', 'warning', { actor: 'admin', username: store.admin.username, detail: `${user.enabled ? '启用' : '停用'}学生账号：${user.username}` });
    saveNow(); logEvent('ADMIN_TOGGLE', `${user.username}=${user.enabled ? 'on' : 'off'}`);
    return sendJson(res, 200, { ok: true, username: user.username, enabled: user.enabled });
  }
  if (pathname === '/api/admin/kick' && req.method === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '请求来源不被允许' });
    let body; try { body = await readJson(req, 4096); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
    const user = store.users.find(u => u.username === cleanText(body.username, 64));
    if (!user) return sendJson(res, 404, { error: '账号不存在' });
    const n = removeUserSessions(user.username); user.lastSeenAt = iso(nowMs()); scheduleSave();
    addSecurityEvent(req, 'admin_action', 'info', { actor: 'admin', username: store.admin.username, detail: `强制学生 ${user.username} 下线；注销 ${n} 个会话` });
    logEvent('ADMIN_KICK', user.username);
    return sendJson(res, 200, { ok: true, kicked: n });
  }
  if (pathname === '/api/admin/kick-all' && req.method === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '请求来源不被允许' });
    let n = 0; const now = iso(nowMs());
    for (const [sid, s] of userSessions) { userSessions.delete(sid); n++; const u = store.users.find(x => x.username === s.username); if (u) u.lastSeenAt = now; }
    addSecurityEvent(req, 'admin_action', 'warning', { actor: 'admin', username: store.admin.username, detail: `全部强制下线；注销 ${n} 个学生会话` });
    scheduleSave(); logEvent('ADMIN_KICK_ALL', `count=${n}`);
    return sendJson(res, 200, { ok: true, kicked: n });
  }
  return sendJson(res, 404, { error: '管理接口不存在' });
}

/* ---------------- static files ---------------- */
function serveStatic(req, res, pathname) {
  const rel = pathname.replace(/^\/+/, '');
  const filePath = path.resolve(PUBLIC_DIR, rel);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) return sendJson(res, 404, { error: 'Not found' });
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) return sendJson(res, 404, { error: 'Not found' });
    const ext = path.extname(filePath).toLowerCase();
    const headers = Object.assign({ 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': stat.size, 'Cache-Control': 'no-cache' }, baseHeaders);
    res.writeHead(200, headers);
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filePath).on('error', () => res.destroy()).pipe(res);
  });
}

async function handle(req, res) {
  let url;
  try { url = new URL(req.url, 'http://localhost'); } catch (e) { return sendJson(res, 400, { error: 'Bad request' }); }
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch (e) { return sendJson(res, 400, { error: 'Bad request' }); }
  if (req.method === 'GET' && pathname === '/healthz') return sendJson(res, 200, { ok: true, service: 'international-finance-classroom', storage: USE_DB ? 'postgres' : 'file' });
  if (pathname.startsWith('/api/')) {
    if (pathname === '/api/login') return handleLogin(req, res);
    if (pathname === '/api/admin/login' || pathname.startsWith('/api/admin/')) return handleAdminApi(req, res, pathname);
    return handleUserApi(req, res, pathname);
  }
  if (req.method !== 'GET' && req.method !== 'HEAD') return sendJson(res, 405, { error: 'Method not allowed' });
  if (pathname === '/login') return redirect(res, '/login.html');
  if (pathname === '/admin') return redirect(res, '/admin.html');
  if (pathname === '/') pathname = '/index.html';
  if (PUBLIC_WITHOUT_LOGIN.has(pathname)) return serveStatic(req, res, pathname);
  if (!getUserFromReq(req)) return redirect(res, '/login.html');
  return serveStatic(req, res, pathname);
}

const server = http.createServer((req, res) => {
  try { observeRequest(req, res, Date.now()); } catch (e) { console.error('Traffic telemetry error:', e && e.message); }
  handle(req, res).catch(err => {
    console.error('Unhandled request error:', err && err.message);
    if (!res.headersSent) sendJson(res, err.status || 500, { error: err.status && err.status < 500 ? err.message : '服务器内部错误' });
    else res.destroy();
  });
});
async function start() {
  try { await initStorage(); }
  catch (e) { console.error('Storage initialization failed: ' + (e && e.message ? e.message : e)); process.exit(1); }
  server.listen(PORT, HOST, () => {
    console.log(`International Finance Classroom server listening on http://${HOST}:${PORT} (storage=${USE_DB ? 'Neon PostgreSQL' : 'local file'})`);
    console.log(`Admin terminal: http://${HOST}:${PORT}/admin.html`);
    console.log(`Security console (admin only): http://${HOST}:${PORT}/security.html`);
    console.log(`Loaded ${store.users.length} learner accounts; maxOnline=${store.settings.maxOnline}`);
    if (GEOIP_ENABLED) { console.log(`Coarse IP geolocation for aggregate statistics: ${GEOIP_PROVIDER} (HTTPS, cached, rate-limited)`); queueKnownGeoLookups(); }
  });
}
start();

module.exports = server;
