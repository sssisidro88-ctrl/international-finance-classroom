'use strict';
/* Generate the classroom roster: 20 random learner credentials + 1 teacher/admin account.
 * Plaintext is written ONLY to private/ (gitignored); the server only keeps salted hashes. */
const fs = require('node:fs');
const path = require('node:path');
const { hashPassword, generatePassword, generateUsername, generateAdminPassword } = require('./lib/auth');

const ROOT = __dirname;
const DATA_DIR = path.join(ROOT, 'data');
const PRIVATE_DIR = path.join(ROOT, 'private');
const STORE_PATH = path.join(DATA_DIR, 'store.json');
const force = process.argv.includes('--force');

if (fs.existsSync(STORE_PATH) && !force) {
  console.log('data/store.json already exists. Use "node setup.js --force" to regenerate all accounts and passwords.');
  process.exit(0);
}
fs.mkdirSync(DATA_DIR, { recursive: true });
fs.mkdirSync(PRIVATE_DIR, { recursive: true });

const now = new Date().toISOString();
const existingNames = new Set();
const users = [];
const rows = [];
for (let i = 1; i <= 20; i++) {
  const label = '学生' + String(i).padStart(2, '0');
  const username = generateUsername(existingNames);
  existingNames.add(username);
  const password = generatePassword(12);
  users.push({
    id: i,
    label,
    username,
    passwordHash: hashPassword(password),
    enabled: true,
    createdAt: now,
    lastLoginAt: null,
    lastLoginIp: null,
    loginCount: 0,
    lastSeenAt: null,
    lastIp: null,
    lastUserAgent: null,
    lastView: null,
    viewDetail: null,
    aiCount: 0,
    lastAiAt: null,
    lastAiQuery: null,
    progress: null
  });
  rows.push([i, label, username, password, '启用']);
}

const adminUsername = 'admin';
const adminPassword = generateAdminPassword();
const store = {
  version: 1,
  createdAt: now,
  settings: { maxOnline: 20 },
  admin: { username: adminUsername, passwordHash: hashPassword(adminPassword), lastLoginAt: null, lastLoginIp: null },
  users
};
const tmp = STORE_PATH + '.tmp';
fs.writeFileSync(tmp, JSON.stringify(store, null, 2), 'utf8');
fs.renameSync(tmp, STORE_PATH);

// UTF-8 BOM makes Excel open Chinese CSV correctly.
const esc = v => '"' + String(v).replace(/"/g, '""') + '"';
const csv = '\uFEFF' + ['序号,姓名/备注,账号,密码,状态'].concat(rows.map(r => r.map(esc).join(','))).join('\r\n') + '\r\n';
fs.writeFileSync(path.join(PRIVATE_DIR, '账号密码.csv'), csv, 'utf8');
const adminText = [
  '国际金融 · 课堂版｜教师后台凭据',
  '================================',
  '后台入口（本地）： http://127.0.0.1:3000/admin.html',
  '上线后请把域名替换为你的 HTTPS 地址，例如 https://你的域名/admin.html',
  '',
  '管理员账号：' + adminUsername,
  '管理员密码：' + adminPassword,
  '',
  '重要提示：',
  '1. 此文件包含管理员密码，仅保存在本机 private/ 目录，绝不要上传或发给学生。',
  '2. 学生账号密码见同目录的「账号密码.csv」。',
  '3. 管理员可在后台修改“同时在线上限”、停用/启用账号、强制下线。',
  '4. 忘记密码可重新运行 node setup.js --force，但这会重置全部学生密码和进度。',
  '生成时间：' + now,
  ''
].join('\r\n');
fs.writeFileSync(path.join(PRIVATE_DIR, '管理员账号.txt'), adminText, 'utf8');

console.log('Generated 20 learner accounts and 1 admin account.');
console.log('Hashed store: ' + STORE_PATH);
console.log('Plaintext credentials for the teacher: ' + path.join(PRIVATE_DIR, '账号密码.csv'));
console.log('Admin credentials: ' + path.join(PRIVATE_DIR, '管理员账号.txt'));
console.log('No plaintext password was printed to this console.');
