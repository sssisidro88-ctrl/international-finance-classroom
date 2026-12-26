import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import https from 'node:https';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const BASE = process.env.TEST_BASE || 'http://127.0.0.1:3000';
const checks = [];
function check(name, ok, detail = '') { checks.push({ name, ok: !!ok, detail: String(detail) }); console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? ' — ' + detail : '')); }
function parseCsv(text) {
  const rows = []; let row = [], cur = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += c; }
    else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); cur = cur.replace(/\r$/, ''); rows.push(row); row = []; cur = ''; }
    else cur += c;
  }
  if (cur || row.length) { row.push(cur.replace(/\r$/, '')); rows.push(row); }
  return rows.filter(r => r.length > 1);
}
const creds = parseCsv(fs.readFileSync(path.join(ROOT, 'private', '账号密码.csv'), 'utf8').replace(/^\uFEFF/, ''));
const users = creds.slice(1).map(r => ({ label: r[1], username: r[2], password: r[3] }));
check('凭据表含20个学生账号', users.length === 20, users.length);
check('20个学生账号统一为Fin001–Fin020', users.every((u, i) => u.username === 'Fin' + String(i + 1).padStart(3, '0')), users.map(u => u.username).join(', '));
const adminText = fs.readFileSync(path.join(ROOT, 'private', '管理员账号.txt'), 'utf8');
const adminUser = adminText.match(/管理员账号：([^\r\n]+)/)[1].trim();
const adminPass = adminText.match(/管理员密码：([^\r\n]+)/)[1].trim();
const cookieOf = (res, name) => {
  const list = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [res.headers.get('set-cookie') || ''];
  const hit = list.find(c => c.startsWith(name + '='));
  return hit ? hit.split(';')[0] : '';
};
async function req(pathname, { method = 'GET', body, cookie, headers = {}, redirect = 'manual' } = {}) {
  const h = Object.assign({}, headers); if (body !== undefined) h['Content-Type'] = 'application/json'; if (cookie) h.Cookie = cookie;
  const res = await fetch(BASE + pathname, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body), redirect, cache: 'no-store' });
  const text = await res.text(); let json = null; try { json = JSON.parse(text); } catch {}
  return { res, text, json };
}
function rawGet(pathname, cookie) {
  return new Promise((resolve, reject) => {
    const target = new URL(BASE);
    const client = target.protocol === 'https:' ? https : http;
    const r = client.request({ host: target.hostname, port: target.port || undefined, path: pathname, method: 'GET', headers: cookie ? { Cookie: cookie } : {} }, res => {
      const data = []; res.on('data', c => data.push(c)); res.on('end', () => resolve({ status: res.statusCode, location: res.headers.location, text: Buffer.concat(data).toString('utf8') }));
    });
    r.on('error', reject); r.end();
  });
}

// ---------- unauthenticated gate ----------
let r = await req('/');
check('未登录访问首页被重定向登录', r.res.status === 302 && r.res.headers.get('location') === '/login.html', r.res.status + ' ' + r.res.headers.get('location'));
r = await req('/login.html'); check('登录页可访问', r.res.status === 200 && r.text.includes('登录进入课堂'), r.res.status);
r = await req('/app.js'); check('未登录无法取到应用脚本', r.res.status === 302 && r.res.headers.get('location') === '/login.html', r.res.status);
r = await req('/favicon.svg'); check('图标可访问', r.res.status === 200, r.res.status);
r = await req('/healthz'); check('健康检查正常', r.res.status === 200 && r.json?.ok === true, r.res.status);
r = await req('/api/admin/overview'); check('未授权拿不到后台数据', r.res.status === 401, r.res.status);
r = await req('/api/admin/security/overview'); check('未授权拿不到网络安全数据', r.res.status === 401, r.res.status);
r = await req('/security.html'); check('网络安全后台页面可加载但无数据', r.res.status === 200 && r.text.includes('网络安全后台') && r.text.includes('ADMIN ONLY'), r.res.status);
r = await req('/security.js'); check('网络安全后台脚本可加载', r.res.status === 200 && r.text.includes('/api/admin/security/overview'), r.res.status);
r = await req('/security.css'); check('网络安全后台样式可加载', r.res.status === 200 && r.text.includes('.sec-stats'), r.res.status);
r = await req('/api/me'); check('未登录 /api/me 返回401', r.res.status === 401, r.res.status);
r = await req('/server.js'); check('未登录无法读取服务端源码', r.res.status === 302, r.res.status);

// ---------- student login ----------
r = await req('/api/login', { method: 'POST', body: { username: 'fin_87gjce', password: users[0].password } });
check('旧随机用户名fin_87gjce已失效', r.res.status === 401, r.res.status);
r = await req('/api/login', { method: 'POST', body: { username: users[0].username, password: 'definitely-wrong-password' } });
check('错误密码被拒绝', r.res.status === 401 && /不正确/.test(r.json?.error || ''), r.res.status);
r = await req('/api/login', { method: 'POST', body: { username: users[0].username, password: users[0].password } });
let cookie1 = cookieOf(r.res, 'fin_sid'); let sc = r.res.headers.getSetCookie ? r.res.headers.getSetCookie().join(' | ') : '';
check('第1个学生登录成功', r.res.status === 200 && !!cookie1 && r.json?.user?.label === '学生01', r.res.status);
const expectSecure = process.env.EXPECT_SECURE === '1';
check('会话Cookie为HttpOnly且SameSite=Strict', /HttpOnly/i.test(sc) && /SameSite=Strict/i.test(sc) && (expectSecure ? /Secure/i.test(sc) : !/Secure/i.test(sc)), expectSecure ? 'HTTPS带Secure' : '本地HTTP不带Secure');
check('登录响应不含密码或哈希', !r.text.includes(users[0].password) && !r.text.includes('passwordHash'), '');
r = await req('/api/me', { cookie: cookie1 }); check('/api/me 返回当前学生', r.res.status === 200 && r.json?.user?.username === users[0].username, r.res.status);
let rawRoot = await rawGet('/', cookie1); check('登录后可通过根路径访问应用', rawRoot.status === 200 && rawRoot.text.includes('课堂账号版') && rawRoot.text.includes('classroom-client.js'), rawRoot.status);
r = await req('/server.js', { cookie: cookie1 }); check('登录后也取不到服务端源码', r.res.status === 404 && !r.text.includes('createServer'), r.res.status);
r = await req('/classroom-client.js', { cookie: cookie1 }); check('登录后可取得进度桥接脚本', r.res.status === 200, r.res.status);
r = await req('/admin.html'); check('后台页面可加载但数据需管理员会话', r.res.status === 200 && !r.text.includes(users[0].password), r.res.status);

// malicious cross-origin POST is rejected before consuming session
r = await req('/api/heartbeat', { method: 'POST', cookie: cookie1, headers: { Origin: 'https://evil.example' }, body: { view: 'home' } });
check('跨站POST被拒绝', r.res.status === 403, r.res.status);

// ---------- heartbeat + progress ----------
const progress1 = { answered: 12, total: 102, attempts: 16, correct: 13, accuracy: 81, wrong: 2, favorites: 3, streak: 4, bestStreak: 7, categories: [{ name: '国际收支', total: 10, answered: 5, attempts: 7, correct: 6, accuracy: 86, progress: 50 }], types: [{ name: '选择题', total: 70, answered: 9, attempts: 12, correct: 10, accuracy: 83 }] };
r = await req('/api/heartbeat', { method: 'POST', cookie: cookie1, body: { view: 'quiz', viewDetail: '随机练手感 · 10 题 03 / 10', progress: progress1 } });
check('学生心跳与进度同步成功', r.res.status === 200 && r.json?.online === 1, r.res.status + ' online=' + r.json?.online);
r = await req('/api/ai-event', { method: 'POST', cookie: cookie1, body: { query: 'BSI 和 LSI 有什么区别？' } });
check('AI使用事件记录成功', r.res.status === 200 && r.json?.aiCount === 1, r.res.status);

// ---------- admin overview ----------
r = await req('/admin.html', { method: 'GET' }); check('后台登录页仍可访问', r.res.status === 200, r.res.status);
r = await req('/api/admin/login', { method: 'POST', body: { username: adminUser, password: 'wrong-admin-pass' } }); check('错误管理员密码被拒', r.res.status === 401, r.res.status);
r = await req('/api/admin/login', { method: 'POST', body: { username: adminUser, password: adminPass } });
let adminCookie = cookieOf(r.res, 'fin_admin_sid'); let adminSc = r.res.headers.getSetCookie ? r.res.headers.getSetCookie().join(' | ') : '';
check('管理员登录成功', r.res.status === 200 && !!adminCookie, r.res.status);
check('管理员Cookie为HttpOnly', /HttpOnly/i.test(adminSc), '');
check('管理员登录响应不含密码哈希', !r.text.includes('passwordHash') && !r.text.includes(adminPass), '');
r = await req('/api/admin/overview', { cookie: adminCookie });
let ov = r.json; let u1 = ov.accounts.find(a => a.username === users[0].username);
check('后台显示在线人数为1', r.res.status === 200 && ov.onlineCount === 1, ov.onlineCount);
check('后台同步学生当前页面', u1.lastView === 'quiz' && u1.viewDetail.includes('随机练手感') && u1.online === true, u1.lastView + ' / ' + u1.viewDetail);
check('后台同步学生具体进度', u1.progress.answered === 12 && u1.progress.accuracy === 81 && u1.progress.categories[0].name === '国际收支', JSON.stringify({answered:u1.progress.answered,accuracy:u1.progress.accuracy}));
check('后台同步AI提问次数与内容', u1.aiCount === 1 && u1.lastAiQuery.includes('BSI'), u1.aiCount);
check('后台响应无密码哈希', !r.text.includes('passwordHash') && !r.text.includes(users[0].password), '');
check('后台返回账号21个（20个学生＋测试账号）', ov.accounts.length === 21 && ov.totalAccounts === 21, ov.accounts.length);
r = await req('/api/admin/security/overview', { cookie: cookie1 });
check('普通学生会话不能访问网络安全数据', r.res.status === 401, r.res.status);
r = await req('/api/admin/security/overview', { cookie: adminCookie });
let sec = r.json;
check('管理员可读取网络安全态势且声明最小化采集', r.res.status === 200 && sec.ok === true && String(sec.privacy).includes('不记录密码'), r.res.status);
check('地理画像由授权第三方HTTPS提供并标明仅统计用途', sec.geo.enabled === true && sec.geo.provider === 'FreeIPAPI' && sec.geo.providerUrl === 'https://freeipapi.com' && sec.geo.ttlDays === 30 && sec.geo.minIntervalMs >= 1000, JSON.stringify({ provider: sec.geo.provider, ttlDays: sec.geo.ttlDays }));
check('地区统计仅纳入20个正式学生且本地/内网IP不外发', sec.geography.totalAccounts === 20 && sec.geography.excludedTestAccounts === 1 && sec.geography.localAccounts >= 1 && sec.accounts.find(a => a.username === users[0].username).geo.status === 'local' && sec.topIPs.some(ip => ip.geo && ip.geo.status === 'local'), sec.geography.localAccounts);
check('安全响应不含密码哈希或明文', !r.text.includes('passwordHash') && !r.text.includes(users[0].password) && !r.text.includes(adminPass), '');
check('在线会话展示账号、IP、设备与近期IP记录', sec.onlineSessions.length === 1 && sec.onlineSessions[0].username === users[0].username && !!sec.onlineSessions[0].ip && sec.onlineSessions[0].userAgent.length > 0 && sec.accounts.find(a => a.username === users[0].username).recentIps.length >= 1, sec.onlineSessions[0]?.ip || '');
check('流量统计含30个分钟桶并累计请求', Array.isArray(sec.traffic.buckets) && sec.traffic.buckets.length === 30 && sec.summary.totalRequests > 0 && sec.summary.recentRequests > 0, sec.summary.totalRequests);
check('安全审计记录登录失败、跨站拦截与管理员登录', sec.recentEvents.some(e => e.type === 'login_failed' && e.username === users[0].username) && sec.recentEvents.some(e => e.type === 'csrf_blocked') && sec.recentEvents.some(e => e.type === 'admin_login_success'), sec.recentEvents.length);
check('同IP多次认证失败触发警告信号', sec.alerts.some(a => a.code === 'repeated_auth_failures' && a.level === 'warning'), sec.alerts.length);

// ---------- control online count ----------
r = await req('/api/admin/settings', { method: 'POST', cookie: adminCookie, headers: { Origin: 'https://evil.example' }, body: { maxOnline: 1 } }); check('跨站修改后台设置被拒', r.res.status === 403, r.res.status);
r = await req('/api/admin/settings', { method: 'POST', cookie: adminCookie, body: { maxOnline: 1 } }); check('后台可设置同时在线上限为1', r.res.status === 200 && r.json?.maxOnline === 1, r.res.status);
r = await req('/api/login', { method: 'POST', body: { username: users[1].username, password: users[1].password } });
check('达到上限时新账号登录被拒', r.res.status === 403 && r.json?.code === 'ONLINE_LIMIT', r.res.status + ' ' + r.json?.code);
r = await req('/api/admin/kick', { method: 'POST', cookie: adminCookie, body: { username: users[0].username } }); check('后台强制单个学生下线', r.res.status === 200 && r.json?.kicked === 1, r.res.status);
r = await req('/api/me', { cookie: cookie1 }); check('被强制下线后旧会话失效', r.res.status === 401, r.res.status);
r = await req('/api/login', { method: 'POST', body: { username: users[1].username, password: users[1].password } });
let cookie2 = cookieOf(r.res, 'fin_sid'); check('空出在线名额后第2个学生登录成功', r.res.status === 200 && !!cookie2, r.res.status);
r = await req('/api/admin/security/overview', { cookie: adminCookie }); let secShared = r.json;
check('后端识别同IP多个学生账号并给出提醒', secShared.alerts.some(a => a.code === 'shared_ip' && a.level === 'notice') && secShared.summary.onlineLearners === 1 && secShared.onlineSessions.some(s => s.username === users[1].username), secShared.onlineSessions.map(s => s.username).join(','));
check('出口IP活动关联成功认证的学生与管理员', secShared.topIPs.some(ip => ip.accounts.some(a => a.actor === 'learner') && ip.accounts.some(a => a.actor === 'admin')), secShared.topIPs.length);

// relogin same account while at maxOnline=1 replaces old session and keeps online count at 1
r = await req('/api/login', { method: 'POST', body: { username: users[1].username, password: users[1].password } });
let cookie2b = cookieOf(r.res, 'fin_sid'); check('同账号重新登录挤掉旧会话', r.res.status === 200 && !!cookie2b && cookie2b !== cookie2, r.res.status);
r = await req('/api/me', { cookie: cookie2 }); check('旧设备会话已失效', r.res.status === 401, r.res.status);
r = await req('/api/me', { cookie: cookie2b }); check('新设备会话有效', r.res.status === 200, r.res.status);
r = await req('/api/admin/overview', { cookie: adminCookie }); check('同账号重登后在线人数仍为1', r.json?.onlineCount === 1, r.json?.onlineCount);

// ---------- disable/enable ----------
r = await req('/api/ai-event', { method: 'POST', cookie: cookie2b, body: { query: '升贴水怎么判断？' } }); check('第2个学生AI事件记录', r.res.status === 200 && r.json?.aiCount === 1, r.res.status);
const progress2 = { answered: 3, total: 102, attempts: 4, correct: 3, accuracy: 75, wrong: 1, favorites: 1, streak: 0, bestStreak: 2, categories: [{ name: '外汇交易', total: 17, answered: 2, attempts: 3, correct: 2, accuracy: 67, progress: 12 }], types: [{ name: '判断题', total: 15, answered: 1, attempts: 1, correct: 1, accuracy: 100 }] };
r = await req('/api/heartbeat', { method: 'POST', cookie: cookie2b, body: { view: 'ai', viewDetail: '升贴水怎么判断？', progress: progress2 } }); check('第2个学生同步进度', r.res.status === 200 && r.json?.online === 1, r.res.status);
r = await req('/api/admin/toggle', { method: 'POST', cookie: adminCookie, body: { username: users[1].username, enabled: false } }); check('后台停用账号', r.res.status === 200 && r.json?.enabled === false, r.res.status);
r = await req('/api/me', { cookie: cookie2b }); check('停用后立即踢下线', r.res.status === 401, r.res.status);
r = await req('/api/login', { method: 'POST', body: { username: users[1].username, password: users[1].password } }); check('停用账号不能重新登录', r.res.status === 403 && /停用/.test(r.json?.error || ''), r.res.status);
r = await req('/api/admin/overview', { cookie: adminCookie }); let ov2 = r.json; let u2 = ov2.accounts.find(a => a.username === users[1].username);
check('后台反映停用与详情', u2.enabled === false && u2.aiCount === 1 && u2.lastAiQuery.includes('升贴水') && u2.progress.answered === 3 && ov2.onlineCount === 0, JSON.stringify({enabled:u2.enabled,aiCount:u2.aiCount,answered:u2.progress.answered,online:ov2.onlineCount}));
r = await req('/api/admin/toggle', { method: 'POST', cookie: adminCookie, body: { username: users[1].username, enabled: true } }); check('后台重新启用账号', r.res.status === 200 && r.json?.enabled === true, r.res.status);
r = await req('/api/login', { method: 'POST', body: { username: users[1].username, password: users[1].password } });
let cookie2c = cookieOf(r.res, 'fin_sid'); check('重新启用后可登录', r.res.status === 200 && !!cookie2c, r.res.status);

// ---------- zero limit and kick all ----------
r = await req('/api/admin/settings', { method: 'POST', cookie: adminCookie, body: { maxOnline: 0 } }); check('上限可设为0暂停新登录', r.res.status === 200 && r.json?.maxOnline === 0, r.res.status);
r = await req('/api/admin/kick-all', { method: 'POST', cookie: adminCookie, body: {} }); check('后台全部强制下线', r.res.status === 200 && r.json?.kicked === 1, JSON.stringify(r.json));
r = await req('/api/login', { method: 'POST', body: { username: users[0].username, password: users[0].password } }); check('上限0时学生无法登录', r.res.status === 403 && r.json?.code === 'ONLINE_LIMIT', r.res.status);
r = await req('/api/admin/settings', { method: 'POST', cookie: adminCookie, body: { maxOnline: 20 } }); check('恢复同时在线上限20', r.res.status === 200 && r.json?.maxOnline === 20, r.res.status);
r = await req('/api/admin/settings', { method: 'POST', cookie: adminCookie, body: { maxOnline: 999 } }); check('超出账号数的上限被拒', r.res.status === 400, r.res.status);

// ---------- teacher resets a learner password ----------
const resetUser = users[19]; const resetTempPass = 'ResetPass#2026';
r = await req('/api/login', { method: 'POST', body: { username: resetUser.username, password: resetUser.password } });
let resetOldCookie = cookieOf(r.res, 'fin_sid'); check('改密前目标学生可正常登录', r.res.status === 200 && !!resetOldCookie, r.res.status);
r = await req('/api/admin/users/password', { method: 'POST', body: { username: resetUser.username, newPassword: resetTempPass } });
check('未授权不能重设学生密码', r.res.status === 401, r.res.status);
r = await req('/api/admin/users/password', { method: 'POST', cookie: adminCookie, headers: { Origin: 'https://evil.example' }, body: { username: resetUser.username, newPassword: resetTempPass } });
check('跨站重设学生密码被拒', r.res.status === 403, r.res.status);
r = await req('/api/admin/users/password', { method: 'POST', cookie: adminCookie, body: { username: resetUser.username, newPassword: '12345' } });
check('学生过短新密码被拒', r.res.status === 400, r.res.status);
r = await req('/api/admin/users/password', { method: 'POST', cookie: adminCookie, body: { username: 'no-such-student', newPassword: resetTempPass } });
check('重设不存在的学生被拒', r.res.status === 404, r.res.status);
r = await req('/api/admin/users/password', { method: 'POST', cookie: adminCookie, body: { username: resetUser.username, newPassword: resetUser.password } });
check('学生新密码不能与原密码相同', r.res.status === 400, r.res.status);
r = await req('/api/admin/users/password', { method: 'POST', cookie: adminCookie, body: { username: resetUser.username, newPassword: resetTempPass } });
check('教师后台重设学生密码成功并踢掉旧会话', r.res.status === 200 && r.json?.kicked === 1 && !!r.json?.passwordChangedAt, JSON.stringify({ status: r.res.status, kicked: r.json?.kicked }));
check('重设学生密码响应不返回明文或哈希', !r.text.includes(resetTempPass) && !r.text.includes('passwordHash') && !r.text.includes(resetUser.password), '');
r = await req('/api/me', { cookie: resetOldCookie }); check('学生改密后旧登录立即失效', r.res.status === 401, r.res.status);
r = await req('/api/login', { method: 'POST', body: { username: resetUser.username, password: resetUser.password } });
check('学生旧密码无法再登录', r.res.status === 401, r.res.status);
r = await req('/api/login', { method: 'POST', body: { username: resetUser.username, password: resetTempPass } });
let resetNewCookie = cookieOf(r.res, 'fin_sid'); check('学生可使用新密码登录', r.res.status === 200 && !!resetNewCookie, r.res.status);
r = await req('/api/admin/overview', { cookie: adminCookie }); let resetOverview = r.json?.accounts?.find(a => a.username === resetUser.username);
check('后台记录学生密码修改时间且不泄漏密码', r.res.status === 200 && !!resetOverview?.passwordChangedAt && !r.text.includes(resetTempPass) && !r.text.includes('passwordHash'), '');
r = await req('/api/admin/users/password', { method: 'POST', cookie: adminCookie, body: { username: resetUser.username, newPassword: resetUser.password } });
check('教师可把学生密码改回原密码', r.res.status === 200 && r.json?.kicked === 1, r.res.status);
r = await req('/api/me', { cookie: resetNewCookie }); check('再次改密后上一会话失效', r.res.status === 401, r.res.status);
r = await req('/api/login', { method: 'POST', body: { username: resetUser.username, password: resetUser.password } });
let resetFinalCookie = cookieOf(r.res, 'fin_sid'); check('学生改回后的原密码可以登录', r.res.status === 200 && !!resetFinalCookie, r.res.status);
await req('/api/logout', { method: 'POST', cookie: resetFinalCookie, body: {} });

// ---------- teacher changes own admin password ----------
const adminTempPass = 'AdminTemp#2026x';
r = await req('/api/admin/password', { method: 'POST', body: { currentPassword: adminPass, newPassword: adminTempPass } });
check('未授权不能修改后台密码', r.res.status === 401, r.res.status);
r = await req('/api/admin/password', { method: 'POST', cookie: adminCookie, headers: { Origin: 'https://evil.example' }, body: { currentPassword: adminPass, newPassword: adminTempPass } });
check('跨站修改后台密码被拒', r.res.status === 403, r.res.status);
r = await req('/api/admin/password', { method: 'POST', cookie: adminCookie, body: { currentPassword: adminPass, newPassword: '1234567' } });
check('后台密码少于8位被拒', r.res.status === 400, r.res.status);
r = await req('/api/admin/password', { method: 'POST', cookie: adminCookie, body: { currentPassword: 'wrong-current-password', newPassword: adminTempPass } });
check('当前管理员密码错误被拒', r.res.status === 400 && /当前管理员密码不正确/.test(r.json?.error || ''), r.res.status);
r = await req('/api/admin/overview', { cookie: adminCookie }); check('改密失败后管理员会话仍有效', r.res.status === 200, r.res.status);
r = await req('/api/admin/password', { method: 'POST', cookie: adminCookie, body: { currentPassword: adminPass, newPassword: adminTempPass } });
check('教师修改自己的后台密码成功', r.res.status === 200 && r.json?.reloginRequired === true, r.res.status);
check('修改后台密码响应不返回明文或哈希', !r.text.includes(adminTempPass) && !r.text.includes(adminPass) && !r.text.includes('passwordHash'), '');
const clearedAdminCookie = (r.res.headers.getSetCookie ? r.res.headers.getSetCookie() : [r.res.headers.get('set-cookie') || '']).find(c => c.startsWith('fin_admin_sid=')) || '';
check('修改后台密码后当前管理员Cookie被清除', /fin_admin_sid=;/.test(clearedAdminCookie) && /Max-Age=0/.test(clearedAdminCookie), clearedAdminCookie.split(';').slice(0,3).join('; '));
r = await req('/api/admin/overview', { cookie: adminCookie }); check('改密后旧管理员会话立即失效', r.res.status === 401, r.res.status);
r = await req('/api/admin/login', { method: 'POST', body: { username: adminUser, password: adminPass } });
check('后台旧密码无法再登录', r.res.status === 401, r.res.status);
r = await req('/api/admin/login', { method: 'POST', body: { username: adminUser, password: adminTempPass } });
let adminCookie2 = cookieOf(r.res, 'fin_admin_sid'); check('教师可用新后台密码重新登录', r.res.status === 200 && !!adminCookie2 && adminCookie2 !== adminCookie, r.res.status);
r = await req('/api/admin/overview', { cookie: adminCookie2 }); check('新后台密码登录后可读取后台', r.res.status === 200, r.res.status);
r = await req('/api/admin/password', { method: 'POST', cookie: adminCookie2, body: { currentPassword: adminTempPass, newPassword: adminPass } });
check('测试结束后管理员密码改回原密码', r.res.status === 200 && r.json?.reloginRequired === true, r.res.status);
r = await req('/api/admin/login', { method: 'POST', body: { username: adminUser, password: adminTempPass } });
check('临时管理员密码已失效', r.res.status === 401, r.res.status);
r = await req('/api/admin/login', { method: 'POST', body: { username: adminUser, password: adminPass } });
let adminCookie3 = cookieOf(r.res, 'fin_admin_sid'); check('原管理员密码恢复可登录', r.res.status === 200 && !!adminCookie3, r.res.status);
adminCookie = adminCookie3;
r = await req('/api/admin/security/overview', { cookie: adminCookie }); let secFinal = r.json;
check('安全审计覆盖密码重设、后台改密与管理操作', ['admin_password_reset', 'admin_password_changed', 'account_toggled', 'admin_action'].every(t => secFinal.recentEvents.some(e => e.type === t)), secFinal.recentEvents.length);
check('审计事件数量受限且日志不含明文凭据', secFinal.recentEvents.length <= 300 && !r.text.includes('passwordHash') && !r.text.includes(users[0].password) && !r.text.includes(adminPass) && !r.text.includes('ResetPass#2026') && !r.text.includes('AdminTemp#2026x'), secFinal.recentEvents.length);

// admin logout
r = await req('/api/admin/logout', { method: 'POST', cookie: adminCookie, body: {} }); check('管理员退出登录', r.res.status === 200, r.res.status);
r = await req('/api/admin/overview', { cookie: adminCookie }); check('管理员退出后后台接口失效', r.res.status === 401, r.res.status);

const failed = checks.filter(c => !c.ok);
const report = { passed: checks.length - failed.length, failed: failed.length, checks, timestamp: new Date().toISOString() };
fs.writeFileSync(path.join(__dirname, 'API测试报告.json'), JSON.stringify(report, null, 2));
console.log(`\nRESULT ${report.passed}/${checks.length} passed, ${failed.length} failed`);
process.exit(failed.length ? 1 : 0);
