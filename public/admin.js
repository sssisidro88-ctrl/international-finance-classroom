(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const VIEW_LABEL = { home: '首页', bank: '题库', wrong: '错题本', favorite: '收藏', stats: '学习统计', ai: 'AI 搜索', quiz: '答题中' };
  const state = { overview: null, filter: 'all', search: '', selected: null, studentPwTarget: null, loading: false, pollTimer: null, lastOk: 0, toastTimer: null };

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function fmtTime(v) { if (!v) return '—'; const d = new Date(v); return isNaN(d.getTime()) ? '—' : d.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
  function fmtFull(v) { if (!v) return '—'; const d = new Date(v); return isNaN(d.getTime()) ? '—' : d.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
  function relTime(v) {
    if (!v) return '—'; const t = new Date(v).getTime(); if (isNaN(t)) return '—';
    const s = Math.max(0, Math.round((Date.now() - t) / 1000));
    if (s < 55) return '刚刚'; if (s < 3600) return Math.floor(s / 60) + ' 分钟前'; if (s < 86400) return Math.floor(s / 3600) + ' 小时前'; return Math.floor(s / 86400) + ' 天前';
  }
  function toast(msg, bad) {
    const el = $('admin-toast'); if (!el) return;
    el.textContent = msg; el.className = 'admin-toast show' + (bad ? ' bad' : '');
    clearTimeout(state.toastTimer); state.toastTimer = setTimeout(() => { el.className = 'admin-toast'; }, 2600);
  }
  function dialogError(id, msg) { const el = $(id); if (!el) return; el.hidden = !msg; el.textContent = msg || ''; }
  function resetPasswordDialog(dialog) {
    if (!dialog) return; const form = dialog.querySelector('form'); if (form) form.reset();
    const err = dialog.querySelector('.admin-dialog-error'); if (err) { err.hidden = true; err.textContent = ''; }
    if (dialog.id === 'student-password-dialog') state.studentPwTarget = null;
  }
  function closePasswordDialogs() {
    for (const id of ['admin-password-dialog', 'student-password-dialog']) { const d = $(id); if (d && d.open) d.close(); }
  }
  function openStudentPasswordDialog(a) {
    state.studentPwTarget = a.username;
    $('student-password-name').textContent = a.label; $('student-password-username').textContent = a.username;
    dialogError('student-password-error', ''); $('student-password-form').reset();
    const d = $('student-password-dialog'); if (!d.open) d.showModal();
    setTimeout(() => { try { $('student-new-password').focus(); } catch (e) { /* ignore */ } }, 40);
  }
  function openAdminPasswordDialog() {
    dialogError('admin-password-error', ''); $('admin-password-form').reset();
    const d = $('admin-password-dialog'); if (!d.open) d.showModal();
    setTimeout(() => { try { $('admin-current-password').focus(); } catch (e) { /* ignore */ } }, 40);
  }
  function setLive(ok) {
    const pill = $('live-pill'); if (!pill) return;
    pill.classList.toggle('stale', !ok);
    pill.lastElementChild.textContent = ok ? '实时监控' : '连接中断';
  }
  function stopPolling() { if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; } }
  function startPolling() {
    stopPolling(); state.pollTimer = setInterval(() => { if (!document.hidden) refresh(true); }, 4000);
  }
  function showLogin(msg) {
    stopPolling(); closeDrawer(); closePasswordDialogs();
    $('admin-app').hidden = true; $('admin-login').hidden = false;
    const box = $('admin-login-message');
    if (msg) { box.hidden = false; box.textContent = msg; } else box.hidden = true;
    setTimeout(() => { try { $('admin-username').focus(); } catch (e) { /* ignore */ } }, 80);
  }
  async function api(path, method, body, options) {
    const res = await fetch(path, { method: method || 'GET', credentials: 'same-origin', cache: 'no-store', headers: body === undefined ? {} : { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });
    let data = null; try { data = await res.json(); } catch (e) { /* ignore */ }
    if (res.status === 401) { showLogin(options && options.silentAuth ? '' : '管理员登录已过期，请重新登录。'); const e = new Error('ADMIN_AUTH'); e.handled = true; throw e; }
    if (!res.ok) throw new Error((data && data.error) || ('请求失败（' + res.status + '）'));
    return data || {};
  }
  async function refresh(silent) {
    if (state.loading) return; state.loading = true;
    try {
      const data = await api('/api/admin/overview'); state.overview = data; state.lastOk = Date.now(); setLive(true); renderAll();
    } catch (e) {
      if (!e.handled) { setLive(false); if (!silent) toast(e.message || '刷新失败', true); }
    } finally { state.loading = false; }
  }
  async function enterApp(initial) {
    const data = await api('/api/admin/overview', undefined, undefined, { silentAuth: !!initial });
    state.overview = data; state.lastOk = Date.now(); setLive(true);
    $('admin-login').hidden = true; $('admin-app').hidden = false;
    renderAll(); startPolling();
  }

  /* ---------------- render ---------------- */
  function renderAll() {
    const ov = state.overview; if (!ov) return;
    const rosterEyebrow = document.querySelector('.admin-roster-head > div:first-child .eyebrow');
    if (rosterEyebrow) rosterEyebrow.textContent = 'STUDENTS / ' + ov.totalAccounts + ' ACCOUNTS';
    $('online-count').textContent = ov.onlineCount; $('max-online-stat').textContent = ov.maxOnline;
    $('enabled-count').textContent = ov.enabledAccounts; $('total-count').textContent = ov.totalAccounts;
    $('attempted-count').textContent = ov.attemptedAccounts; $('avg-accuracy').textContent = ov.attemptedAccounts ? ov.avgAccuracy + '%' : '—';
    $('filter-online-count').textContent = ov.onlineCount;
    const note = $('online-note');
    if (ov.maxOnline === 0) note.textContent = '已设为 0：暂停新登录';
    else if (ov.onlineCount >= ov.maxOnline) note.textContent = '已达上限，新登录会被拒绝';
    else note.textContent = '还可登录 ' + (ov.maxOnline - ov.onlineCount) + ' 人';
    const limitInput = $('max-online-input');
    limitInput.max = String(ov.totalAccounts);
    if (document.activeElement !== limitInput) limitInput.value = ov.maxOnline;
    $('last-updated').textContent = '数据更新于 ' + fmtTime(ov.serverTime) + ' · 每 4 秒自动刷新';
    renderRoster();
    if (state.selected) renderDrawer();
  }
  function filteredAccounts() {
    const ov = state.overview; const q = state.search.trim().toLowerCase();
    return ov.accounts.filter(a => {
      if (state.filter === 'online' && !a.online) return false;
      if (state.filter === 'offline' && (a.online || !a.enabled)) return false;
      if (state.filter === 'disabled' && a.enabled) return false;
      if (q && !(String(a.label).toLowerCase().includes(q) || String(a.username).toLowerCase().includes(q))) return false;
      return true;
    });
  }
  function statusBadge(a) {
    if (!a.enabled) return '<span class="status-badge status-disabled"><i></i>已停用</span>';
    if (a.online) return '<span class="status-badge status-online"><i></i>在线</span>';
    return '<span class="status-badge status-offline"><i></i>离线</span>';
  }
  function rowHtml(a) {
    const p = a.progress || {}; const answered = p.answered || 0, attempts = p.attempts || 0, accuracy = p.accuracy || 0, wrong = p.wrong || 0;
    const progress = Math.min(100, Math.max(0, Math.round(answered / 102 * 100)));
    const view = VIEW_LABEL[a.lastView] || '—';
    const detail = a.viewDetail || '';
    const toggleNext = a.enabled ? 'false' : 'true';
    return `<tr data-username="${esc(a.username)}">
      <td>${statusBadge(a)}</td>
      <td><div class="u-name"><strong>${esc(a.label)}</strong><code>${esc(a.username)}</code></div></td>
      <td><div class="cell-view" title="${esc(view + (detail ? ' · ' + detail : ''))}">${esc(view)}<small>${esc(detail)}</small></div></td>
      <td><div class="cell-progress"><strong>${answered}/102</strong><div class="bar-slim"><span style="width:${progress}%"></span></div><small class="cell-muted">${attempts ? '作答 ' + attempts + ' 次' : '尚未作答'}</small></div></td>
      <td class="cell-num">${attempts ? accuracy + '%' : '—'}</td>
      <td class="cell-num">${wrong}</td>
      <td class="cell-num">${a.aiCount || 0}</td>
      <td class="cell-muted" title="${esc(fmtFull(a.lastSeenAt))}">${a.online ? '刚刚' : relTime(a.lastSeenAt)}</td>
      <td><div class="cell-actions"><button type="button" class="row-btn" data-action="detail" data-username="${esc(a.username)}">详情</button><button type="button" class="row-btn" data-action="password" data-username="${esc(a.username)}" title="修改登录密码">改密</button>${a.online ? `<button type="button" class="row-btn warn" data-action="kick" data-username="${esc(a.username)}">下线</button>` : ''}<button type="button" class="row-btn ${a.enabled ? 'warn' : 'good'}" data-action="toggle" data-username="${esc(a.username)}" data-enabled="${toggleNext}">${a.enabled ? '停用' : '启用'}</button></div></td>
    </tr>`;
  }
  function renderRoster() {
    const list = filteredAccounts(); const body = $('roster-body');
    if (!list.length) { body.innerHTML = '<tr><td colspan="9" class="admin-empty">没有符合当前筛选条件的账号</td></tr>'; return; }
    body.innerHTML = list.map(rowHtml).join('');
  }
  function accountByUsername(username) { const ov = state.overview; return ov ? ov.accounts.find(a => a.username === username) : null; }
  function openDrawer(username) { state.selected = username; renderDrawer(); $('user-drawer').classList.add('open'); $('user-drawer').setAttribute('aria-hidden', 'false'); $('drawer-backdrop').hidden = false; document.body.classList.add('drawer-open'); }
  function closeDrawer() {
    state.selected = null; const d = $('user-drawer');
    if (d) { d.classList.remove('open'); d.setAttribute('aria-hidden', 'true'); }
    const bd = $('drawer-backdrop'); if (bd) bd.hidden = true;
    document.body.classList.remove('drawer-open');
  }
  function barRows(rows) {
    return rows.map(c => {
      const progress = Math.min(100, Math.max(0, Number(c.progress) || 0));
      return `<div><div class="cat-row-head"><span>${esc(c.name)}</span><small>${c.answered || 0}/${c.total || 0} · ${c.attempts ? (c.accuracy || 0) + '%' : '未作答'}</small></div><div class="bar-slim"><span style="width:${progress}%"></span></div></div>`;
    }).join('');
  }
  function renderDrawer() {
    const a = accountByUsername(state.selected); const box = $('drawer-content'); if (!a) { closeDrawer(); return; }
    const p = a.progress || {}; const answered = p.answered || 0, attempts = p.attempts || 0, accuracy = p.accuracy || 0;
    const totalProgress = Math.min(100, Math.round(answered / 102 * 100));
    const viewText = (VIEW_LABEL[a.lastView] || '—') + (a.viewDetail ? ' · ' + a.viewDetail : '');
    const cats = Array.isArray(p.categories) ? p.categories : [];
    const types = Array.isArray(p.types) ? p.types : [];
    box.innerHTML = `
      <div class="drawer-head"><span class="eyebrow">LEARNER PROFILE</span><h2>${esc(a.label)} ${statusBadge(a)}</h2><div class="drawer-head-id">${esc(a.username)}${a.enabled ? '' : ' · 账号已停用'}</div></div>
      <div class="drawer-summary">
        <div class="drawer-kpi"><strong>${answered}/102</strong><span>已练题目</span></div>
        <div class="drawer-kpi"><strong>${attempts ? accuracy + '%' : '—'}</strong><span>累计正确率</span></div>
        <div class="drawer-kpi"><strong>${attempts}</strong><span>累计作答次数</span></div>
        <div class="drawer-kpi"><strong>${p.wrong || 0}</strong><span>错题待练</span></div>
        <div class="drawer-kpi"><strong>${p.favorites || 0}</strong><span>收藏题目</span></div>
        <div class="drawer-kpi"><strong>${a.aiCount || 0}</strong><span>AI 成功回答次数</span></div>
      </div>
      <div class="drawer-section"><h3>题库覆盖进度</h3><div class="drawer-progress-line"><span>已练题目 ${answered} / 102</span><strong>${totalProgress}%</strong></div><div class="drawer-progress-bar"><span style="width:${totalProgress}%"></span></div></div>
      ${p && p.updatedAt ? `<div class="drawer-section"><h3>模块掌握度</h3>${cats.length ? `<div class="cat-list">${barRows(cats)}</div>` : '<div class="drawer-empty">暂无模块进度</div>'}</div>
      <div class="drawer-section"><h3>题型进度</h3>${types.length ? `<div class="cat-list">${barRows(types.map(t => Object.assign({ progress: t.total ? Math.round(t.answered / t.total * 100) : 0 }, t)))}</div>` : '<div class="drawer-empty">暂无题型进度</div>'}</div>` : '<div class="drawer-section"><div class="drawer-empty">尚未同步学习进度。学生登录进入首页后会自动开始同步。</div></div>'}
      <div class="drawer-section"><h3>在线情况与账号</h3><dl class="drawer-dl">
        <dt>在线状态</dt><dd>${a.online ? '在线' : '离线'}${a.onlineSince ? ' · 本次登录 ' + esc(fmtFull(a.onlineSince)) : ''}</dd>
        <dt>当前页面</dt><dd>${esc(viewText)}</dd>
        <dt>最近心跳</dt><dd>${esc(fmtFull(a.lastSeenAt))}（${esc(relTime(a.lastSeenAt))}）</dd>
        <dt>上次登录</dt><dd>${esc(fmtFull(a.lastLoginAt))} · 共 ${a.loginCount || 0} 次</dd>
        ${a.passwordChangedAt ? `<dt>密码最近修改</dt><dd>${esc(fmtFull(a.passwordChangedAt))}</dd>` : ''}
        <dt>最近 IP</dt><dd><code>${esc(a.lastIp || '—')}</code></dd>
        <dt>设备 / 浏览器</dt><dd>${esc(a.lastUserAgent || '—')}</dd>
      </dl></div>
      <div class="drawer-section"><h3>AI 搜题使用情况</h3>
        <dl class="drawer-dl"><dt>成功回答次数</dt><dd>${a.aiCount || 0} 次</dd><dt>最近使用</dt><dd>${esc(fmtFull(a.lastAiAt))}</dd></dl>
        ${a.lastAiQuery ? `<div class="drawer-query"><small>最近一次提问内容</small>${esc(a.lastAiQuery)}</div>` : '<div class="drawer-empty" style="margin-top:9px">暂无 AI 提问记录</div>'}
        <div class="drawer-empty" style="margin-top:8px">仅记录提问时间、次数与内容；不会读取或保存学生的 OpenRouter API Key。</div>
      </div>
      <div class="drawer-actions">
        <button type="button" data-action="password" data-username="${esc(a.username)}">修改登录密码</button>
        ${a.online ? `<button type="button" class="danger" data-action="kick" data-username="${esc(a.username)}">强制下线</button>` : ''}
        <button type="button" class="${a.enabled ? 'danger' : ''}" data-action="toggle" data-username="${esc(a.username)}" data-enabled="${a.enabled ? 'false' : 'true'}">${a.enabled ? '停用账号' : '重新启用账号'}</button>
      </div>`;
  }

  /* ---------------- actions ---------------- */
  async function doAction(btn) {
    const action = btn.dataset.action, username = btn.dataset.username; const a = accountByUsername(username); if (!a) return;
    if (action === 'detail') return openDrawer(username);
    if (action === 'password') return openStudentPasswordDialog(a);
    if (action === 'kick') {
      if (!window.confirm(`确定强制 ${a.label}（${a.username}）下线吗？对方会回到登录页。`)) return;
      btn.disabled = true;
      try { const r = await api('/api/admin/kick', 'POST', { username }); toast(r.kicked ? `${a.label} 已被强制下线` : `${a.label} 当前不在线`); await refresh(); }
      catch (e) { if (!e.handled) toast(e.message, true); btn.disabled = false; }
    } else if (action === 'toggle') {
      const enabled = btn.dataset.enabled === 'true';
      if (!enabled && !window.confirm(`确定停用 ${a.label}（${a.username}）吗？该账号会被立即强制下线，之后无法登录。`)) return;
      btn.disabled = true;
      try { await api('/api/admin/toggle', 'POST', { username, enabled }); toast(enabled ? `已启用 ${a.label}` : `已停用 ${a.label} 并强制下线`); await refresh(); }
      catch (e) { if (!e.handled) toast(e.message, true); btn.disabled = false; }
    }
  }
  document.addEventListener('click', ev => {
    const btn = ev.target.closest('[data-action]'); if (btn) { ev.preventDefault(); doAction(btn); }
  });
  document.addEventListener('click', ev => {
    const btn = ev.target.closest('[data-dialog-close]'); if (!btn) return;
    const dialog = btn.closest('dialog'); if (dialog) dialog.close();
  });
  for (const id of ['admin-password-dialog', 'student-password-dialog']) {
    const dialog = $(id); if (dialog) dialog.addEventListener('close', () => resetPasswordDialog(dialog));
  }
  $('drawer-close').addEventListener('click', closeDrawer);
  $('drawer-backdrop').addEventListener('click', closeDrawer);
  document.addEventListener('keydown', ev => { if (ev.key === 'Escape' && state.selected) closeDrawer(); });

  $('admin-login-form').addEventListener('submit', async ev => {
    ev.preventDefault(); const box = $('admin-login-message'); box.hidden = true;
    const username = $('admin-username').value.trim(), password = $('admin-password').value;
    if (!username || !password) { box.hidden = false; box.textContent = '请输入管理员账号和密码。'; return; }
    const btn = $('admin-login-btn'); btn.disabled = true; btn.firstElementChild.textContent = '正在验证…';
    try {
      const res = await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ username, password }) });
      let data = null; try { data = await res.json(); } catch (e) { /* ignore */ }
      if (res.ok && data && data.ok) { $('admin-password').value = ''; await enterApp(); return; }
      box.hidden = false; box.textContent = (data && data.error) || '登录失败，请检查账号密码。';
    } catch (e) { box.hidden = false; box.textContent = '网络连接失败，请检查服务是否运行。'; }
    finally { btn.disabled = false; btn.firstElementChild.textContent = '进入后台终端'; }
  });
  $('admin-logout').addEventListener('click', async () => {
    try { await fetch('/api/admin/logout', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch (e) { /* ignore */ }
    window.location.replace('/admin.html');
  });
  $('admin-change-password').addEventListener('click', openAdminPasswordDialog);
  $('admin-password-form').addEventListener('submit', async ev => {
    ev.preventDefault(); dialogError('admin-password-error', '');
    const currentPassword = $('admin-current-password').value, newPassword = $('admin-new-password').value, confirmPassword = $('admin-confirm-password').value;
    if (newPassword.length < 8) { dialogError('admin-password-error', '新后台密码至少需要 8 位。'); return; }
    if (newPassword !== confirmPassword) { dialogError('admin-password-error', '两次输入的新后台密码不一致。'); return; }
    if (newPassword === currentPassword) { dialogError('admin-password-error', '新密码不能与当前管理员密码相同。'); return; }
    const btn = $('admin-password-submit'); btn.disabled = true; btn.textContent = '正在保存…';
    try {
      const adminName = (state.overview && state.overview.admin && state.overview.admin.username) || $('admin-username').value.trim();
      await api('/api/admin/password', 'POST', { currentPassword, newPassword });
      closePasswordDialogs(); state.overview = null; state.selected = null;
      showLogin('教师后台密码已修改，请使用新密码重新登录。');
      if (adminName) $('admin-username').value = adminName; $('admin-password').value = '';
      setTimeout(() => { try { $('admin-password').focus(); } catch (e) { /* ignore */ } }, 100);
    } catch (e) { if (!e.handled) dialogError('admin-password-error', e.message); }
    finally { btn.disabled = false; btn.textContent = '保存新密码'; }
  });
  $('student-password-form').addEventListener('submit', async ev => {
    ev.preventDefault(); dialogError('student-password-error', '');
    const a = accountByUsername(state.studentPwTarget); if (!a) { dialogError('student-password-error', '找不到这个学生账号，请刷新后重试。'); return; }
    const newPassword = $('student-new-password').value, confirmPassword = $('student-confirm-password').value;
    if (newPassword.length < 6) { dialogError('student-password-error', '新学生密码至少需要 6 位。'); return; }
    if (newPassword !== confirmPassword) { dialogError('student-password-error', '两次输入的新密码不一致。'); return; }
    const btn = $('student-password-submit'); btn.disabled = true; btn.textContent = '正在保存…';
    try {
      const r = await api('/api/admin/users/password', 'POST', { username: a.username, newPassword });
      $('student-password-dialog').close();
      toast(`已修改 ${a.label}（${a.username}）的登录密码${r.kicked ? '，原登录已下线' : ''}`);
      await refresh(true);
    } catch (e) { if (!e.handled) dialogError('student-password-error', e.message); }
    finally { btn.disabled = false; btn.textContent = '确认修改'; }
  });
  $('admin-refresh').addEventListener('click', () => refresh(false));
  $('limit-form').addEventListener('submit', async ev => {
    ev.preventDefault(); const ov = state.overview; if (!ov) return; const input = $('max-online-input'); const feedback = $('limit-feedback'); const max = Number(input.value);
    if (!Number.isInteger(max) || max < 0 || max > ov.totalAccounts) { feedback.textContent = `请输入 0–${ov.totalAccounts} 的整数`; feedback.className = 'bad'; return; }
    feedback.textContent = ''; feedback.className = ''; $('limit-save').disabled = true;
    try { const r = await api('/api/admin/settings', 'POST', { maxOnline: max }); state.overview.maxOnline = r.maxOnline; feedback.textContent = '已应用：同时在线上限 ' + r.maxOnline + ' 人'; toast('同时在线上限已设为 ' + r.maxOnline + ' 人'); await refresh(true); }
    catch (e) { if (!e.handled) { feedback.textContent = e.message; feedback.className = 'bad'; toast(e.message, true); } }
    finally { $('limit-save').disabled = false; }
  });
  $('kick-all').addEventListener('click', async () => {
    if (!state.overview) return; if (!window.confirm(`确定将当前全部在线学生（${state.overview.onlineCount} 人）强制下线吗？他们需要重新登录。`)) return;
    $('kick-all').disabled = true;
    try { const r = await api('/api/admin/kick-all', 'POST', {}); toast(`已强制下线 ${r.kicked} 人`); await refresh(true); }
    catch (e) { if (!e.handled) toast(e.message, true); }
    finally { $('kick-all').disabled = false; }
  });
  document.querySelectorAll('.admin-filter button').forEach(btn => btn.addEventListener('click', () => {
    state.filter = btn.dataset.filter; document.querySelectorAll('.admin-filter button').forEach(b => b.classList.toggle('active', b === btn)); renderRoster();
  }));
  $('admin-search').addEventListener('input', ev => { state.search = ev.target.value; renderRoster(); });
  $('export-csv').addEventListener('click', () => {
    const ov = state.overview; if (!ov) return; const quote = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const header = ['姓名','账号','状态','当前页面','已练题目','作答次数','正确率(%)','错题数','收藏数','AI提问次数','最近活跃','上次登录','登录次数','最近IP'];
    const rows = ov.accounts.map(a => { const p = a.progress || {}; return [a.label,a.username,!a.enabled?'已停用':(a.online?'在线':'离线'),(VIEW_LABEL[a.lastView]||'') + (a.viewDetail ? ' ' + a.viewDetail : ''),p.answered||0,p.attempts||0,p.accuracy||0,p.wrong||0,p.favorites||0,a.aiCount||0,a.lastSeenAt||'',a.lastLoginAt||'',a.loginCount||0,a.lastIp||'']; });
    const csv = '\uFEFF' + [header, ...rows].map(r => r.map(quote).join(',')).join('\r\n') + '\r\n';
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' }); const url = URL.createObjectURL(blob); const a = document.createElement('a');
    const d = new Date(); a.href = url; a.download = `课堂学习情况_${d.getFullYear()}${String(d.getMonth()+1).padStart(2,'0')}${String(d.getDate()).padStart(2,'0')}_${String(d.getHours()).padStart(2,'0')}${String(d.getMinutes()).padStart(2,'0')}.csv`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000); toast('已导出当前学习情况 CSV');
  });
  window.addEventListener('online', () => setLive(true));
  window.addEventListener('offline', () => setLive(false));
  document.addEventListener('visibilitychange', () => { if (!document.hidden && state.overview) refresh(true); });
  function tickClock() { const el = $('admin-clock'); if (el) el.textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false }); }
  tickClock(); setInterval(tickClock, 1000);
  enterApp(true).catch(err => { if (!err.handled) showLogin('无法连接服务器，请确认服务已启动。'); });
})();
