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
const SERVER_STARTED = Date.now();
const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'application/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8', '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.ico': 'image/x-icon', '.md': 'text/markdown; charset=utf-8'
};
const PUBLIC_WITHOUT_LOGIN = new Set(['/login.html', '/login.css', '/login.js', '/admin.html', '/admin.css', '/admin.js', '/favicon.svg']);
const baseHeaders = { 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()' };

let store = null;
let pool = null;

// In-memory sessions. Restarting the server requires learners to sign in again.
const userSessions = new Map();   // sid -> { username, createdAt, lastSeenAt, ip }
const adminSessions = new Map();  // sid -> { createdAt, lastSeenAt }
const throttle = new Map();       // key -> { count, resetAt, max }
const DUMMY_HASH = hashPassword('not-a-real-account-password');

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
  const renamed = normalizeLearnerUsernames();
  if (renamed) {
    await saveNow();
    logEvent('USERNAME_NORMALIZE', `learner_accounts=${renamed} format=FinNNN`);
  }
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

/* ---------------- page and API handlers ---------------- */
async function handleLogin(req, res) {
  if (req.method !== 'POST') return sendJson(res, 405, { error: '请使用 POST 登录' });
  if (!sameOrigin(req)) return sendJson(res, 403, { error: '请求来源不被允许' });
  let body; try { body = await readJson(req, 4096); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
  const username = cleanText(body.username, 64); const password = typeof body.password === 'string' ? body.password : '';
  if (!username || !password || password.length > 200) return sendJson(res, 400, { error: '请输入账号和密码' });
  const key = throttleKey(req, 'user', username); const wait = throttleWait(key);
  if (wait) return sendJson(res, 429, { error: `尝试次数过多，请 ${wait} 秒后再试` }, { 'Retry-After': String(wait) });
  const user = store.users.find(u => u.username === username);
  const ok = verifyPassword(password, user ? user.passwordHash : DUMMY_HASH);
  if (!user || !ok) { throttleFail(key, 12, 10 * 60 * 1000); return sendJson(res, 401, { error: '账号或密码不正确' }); }
  if (!user.enabled) return sendJson(res, 403, { error: '该账号已停用，请联系老师。' });
  throttleClear(key);
  const now = nowMs(); pruneSessions(now);
  // One active session per learner: a new login replaces any older session for that learner.
  removeUserSessions(user.username);
  const max = Math.max(0, Math.min(store.users.length, Number(store.settings.maxOnline) || 0));
  const currentOnline = onlineCount(now);
  if (currentOnline >= max) {
    logEvent('LOGIN_LIMIT', `${user.username} online=${currentOnline}/${max}`);
    return sendJson(res, 403, { error: `当前在线人数已达上限（${max} 人），请稍后再登录。`, code: 'ONLINE_LIMIT', online: currentOnline, maxOnline: max });
  }
  const sid = crypto.randomBytes(32).toString('hex');
  userSessions.set(sid, { username: user.username, createdAt: now, lastSeenAt: now, ip: getClientIp(req) });
  user.loginCount = (user.loginCount || 0) + 1; user.lastLoginAt = iso(now); user.lastLoginIp = getClientIp(req); user.lastSeenAt = iso(now);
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
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '请求来源不被允许' });
    const auth = getUserFromReq(req);
    if (!auth) return sendJson(res, 401, { error: '未登录或登录已过期', code: 'AUTH_REQUIRED' });
    let body; try { body = await readJson(req, 65536); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
    const now = nowMs(); auth.session.lastSeenAt = now;
    auth.user.lastSeenAt = iso(now); auth.user.lastIp = getClientIp(req); auth.user.lastUserAgent = getUserAgent(req);
    auth.user.lastView = cleanText(body.view, 30) || null; auth.user.viewDetail = cleanText(body.viewDetail, 180) || null;
    if (body.progress && typeof body.progress === 'object') auth.user.progress = sanitizeProgress(body.progress);
    scheduleSave();
    return sendJson(res, 200, { ok: true, online: onlineCount(now), maxOnline: store.settings.maxOnline });
  }
  if (pathname === '/api/ai-event' && req.method === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '请求来源不被允许' });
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
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '请求来源不被允许' });
    let body; try { body = await readJson(req, 4096); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
    const username = cleanText(body.username, 64); const password = typeof body.password === 'string' ? body.password : '';
    if (!username || !password || password.length > 200) return sendJson(res, 400, { error: '请输入管理员账号和密码' });
    const key = throttleKey(req, 'admin', username); const wait = throttleWait(key);
    if (wait) return sendJson(res, 429, { error: `尝试次数过多，请 ${wait} 秒后再试` }, { 'Retry-After': String(wait) });
    const ok = verifyPassword(password, username === store.admin.username ? store.admin.passwordHash : DUMMY_HASH) && username === store.admin.username;
    if (!ok) { throttleFail(key, 8, 10 * 60 * 1000); return sendJson(res, 401, { error: '管理员账号或密码不正确' }); }
    throttleClear(key);
    const now = nowMs(); adminSessions.clear();
    const sid = crypto.randomBytes(32).toString('hex');
    adminSessions.set(sid, { createdAt: now, lastSeenAt: now });
    store.admin.lastLoginAt = iso(now); store.admin.lastLoginIp = getClientIp(req); saveNow();
    setCookie(req, res, ADMIN_COOKIE, sid, ADMIN_MAX_MS / 1000);
    logEvent('ADMIN_LOGIN', 'teacher');
    return sendJson(res, 200, { ok: true, admin: { username: store.admin.username } });
  }
  if (pathname === '/api/admin/logout' && req.method === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '请求来源不被允许' });
    const sid = parseCookies(req)[ADMIN_COOKIE]; if (sid) adminSessions.delete(sid);
    setCookie(req, res, ADMIN_COOKIE, '', 0);
    return sendJson(res, 200, { ok: true });
  }
  const admin = getAdminFromReq(req);
  if (!admin) return sendJson(res, 401, { error: '需要管理员登录', code: 'ADMIN_AUTH_REQUIRED' });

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
    store.settings.maxOnline = max; saveNow(); logEvent('ADMIN_SET', `maxOnline=${max}`);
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
    let user = store.users.find(u => u.username === username);
    if (user) {
      user.passwordHash = hashPassword(password); user.enabled = true; user.label = label; user.passwordChangedAt = iso(nowMs());
    } else {
      const id = Math.max(0, ...store.users.map(u => Number(u.id) || 0)) + 1;
      user = { id, label, username, passwordHash: hashPassword(password), enabled: true, createdAt: iso(nowMs()), passwordChangedAt: iso(nowMs()), lastLoginAt: null, lastLoginIp: null, loginCount: 0, lastSeenAt: null, lastIp: null, lastUserAgent: null, lastView: null, viewDetail: null, aiCount: 0, lastAiAt: null, lastAiQuery: null, progress: null };
      store.users.push(user);
    }
    removeUserSessions(username); await saveNow();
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
    saveNow(); logEvent('ADMIN_TOGGLE', `${user.username}=${user.enabled ? 'on' : 'off'}`);
    return sendJson(res, 200, { ok: true, username: user.username, enabled: user.enabled });
  }
  if (pathname === '/api/admin/kick' && req.method === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '请求来源不被允许' });
    let body; try { body = await readJson(req, 4096); } catch (e) { return sendJson(res, e.status || 400, { error: e.message }); }
    const user = store.users.find(u => u.username === cleanText(body.username, 64));
    if (!user) return sendJson(res, 404, { error: '账号不存在' });
    const n = removeUserSessions(user.username); user.lastSeenAt = iso(nowMs()); scheduleSave();
    logEvent('ADMIN_KICK', user.username);
    return sendJson(res, 200, { ok: true, kicked: n });
  }
  if (pathname === '/api/admin/kick-all' && req.method === 'POST') {
    if (!sameOrigin(req)) return sendJson(res, 403, { error: '请求来源不被允许' });
    let n = 0; const now = iso(nowMs());
    for (const [sid, s] of userSessions) { userSessions.delete(sid); n++; const u = store.users.find(x => x.username === s.username); if (u) u.lastSeenAt = now; }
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
    console.log(`Loaded ${store.users.length} learner accounts; maxOnline=${store.settings.maxOnline}`);
  });
}
start();

module.exports = server;
