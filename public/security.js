(function () {
  'use strict';
  const $ = id => document.getElementById(id);
  const state = { overview: null, loading: false, pollTimer: null, lastOk: 0, toastTimer: null, severity: 'all', search: '' };
  const VIEW_LABEL = { home: '首页', bank: '题库', wrong: '错题本', favorite: '收藏', stats: '学习统计', ai: 'AI 搜题', quiz: '答题中' };
  const SEV_LABEL = { info: '信息', notice: '提醒', warning: '警告', critical: '严重' };
  const TYPE_LABEL = {
    login_success: '学生登录成功', login_failed: '学生登录失败', login_denied: '学生登录被拒', rate_limited: '触发登录限流', csrf_blocked: '跨站请求拦截', ip_changed: '出口 IP 变化',
    admin_login_success: '管理员登录成功', admin_login_failed: '管理员登录失败', admin_logout: '管理员退出', admin_action: '管理员操作', admin_password_reset: '管理员重设学生密码',
    admin_password_changed: '管理员修改后台密码', account_toggled: '启用 / 停用账号'
  };
  const COUNTRY_ZH = { CN: '中国', HK: '中国香港', MO: '中国澳门', TW: '中国台湾', US: '美国', GB: '英国', SG: '新加坡', JP: '日本', KR: '韩国', AU: '澳大利亚', CA: '加拿大', DE: '德国', FR: '法国', RU: '俄罗斯', MY: '马来西亚', TH: '泰国', VN: '越南', IN: '印度', ID: '印度尼西亚', PH: '菲律宾', NZ: '新西兰', IT: '意大利', ES: '西班牙', NL: '荷兰', SE: '瑞典', CH: '瑞士', AE: '阿联酋' };
  const REGION_ZH = { zhejiang: '浙江', jiangsu: '江苏', guangdong: '广东', fujian: '福建', shandong: '山东', henan: '河南', sichuan: '四川', hubei: '湖北', hunan: '湖南', anhui: '安徽', jiangxi: '江西', hebei: '河北', shaanxi: '陕西', shanxi: '山西', liaoning: '辽宁', jilin: '吉林', heilongjiang: '黑龙江', yunnan: '云南', guizhou: '贵州', guangxi: '广西', hainan: '海南', gansu: '甘肃', qinghai: '青海', ningxia: '宁夏', xinjiang: '新疆', tibet: '西藏', 'inner mongolia': '内蒙古', beijing: '北京', shanghai: '上海', tianjin: '天津', chongqing: '重庆', 'hong kong': '香港', macau: '澳门', taiwan: '台湾' };
  const CITY_ZH = { hangzhou: '杭州', ningbo: '宁波', zhoushan: '舟山', wenzhou: '温州', jiaxing: '嘉兴', huzhou: '湖州', shaoxing: '绍兴', jinhua: '金华', quzhou: '衢州', taizhou: '台州', lishui: '丽水', shanghai: '上海', beijing: '北京', shenzhen: '深圳', guangzhou: '广州', nanjing: '南京', suzhou: '苏州', chengdu: '成都', wuhan: '武汉', chongqing: '重庆', tianjin: '天津', xian: '西安' };

  function esc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function fmtTime(v) { if (!v) return '—'; const d = new Date(v); return isNaN(d.getTime()) ? '—' : d.toLocaleTimeString('zh-CN', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
  function fmtFull(v) { if (!v) return '—'; const d = new Date(v); return isNaN(d.getTime()) ? '—' : d.toLocaleString('zh-CN', { hour12: false, month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }); }
  function fmtDuration(sec) { sec = Math.max(0, Math.round(Number(sec) || 0)); if (sec < 60) return sec + ' 秒'; if (sec < 3600) return Math.floor(sec / 60) + ' 分 ' + (sec % 60) + ' 秒'; return Math.floor(sec / 3600) + ' 小时 ' + Math.floor((sec % 3600) / 60) + ' 分'; }
  function toast(msg, bad) { const el = $('sec-toast'); if (!el) return; el.textContent = msg; el.className = 'admin-toast show' + (bad ? ' bad' : ''); clearTimeout(state.toastTimer); state.toastTimer = setTimeout(() => { el.className = 'admin-toast'; }, 2800); }
  function setLive(ok) { const pill = $('sec-live-pill'); if (!pill) return; pill.classList.toggle('stale', !ok); pill.lastElementChild.textContent = ok ? '实时监控' : '连接中断'; }
  function stopPolling() { if (state.pollTimer) { clearInterval(state.pollTimer); state.pollTimer = null; } }
  function startPolling() { stopPolling(); state.pollTimer = setInterval(() => { if (!document.hidden) refresh(true); }, 5000); }
  function showLogin(msg) {
    stopPolling(); $('security-app').hidden = true; $('security-login').hidden = false;
    const box = $('sec-login-message'); if (msg) { box.hidden = false; box.textContent = msg; } else box.hidden = true;
    setTimeout(() => { try { $('sec-username').focus(); } catch (e) { /* ignore */ } }, 80);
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
    try { const data = await api('/api/admin/security/overview'); state.overview = data; state.lastOk = Date.now(); setLive(true); renderAll(); }
    catch (e) { if (!e.handled) { setLive(false); if (!silent) toast(e.message || '安全数据刷新失败', true); } }
    finally { state.loading = false; }
  }
  async function enterApp(initial) {
    const data = await api('/api/admin/security/overview', undefined, undefined, { silentAuth: !!initial });
    state.overview = data; state.lastOk = Date.now(); setLive(true);
    $('security-login').hidden = true; $('security-app').hidden = false; renderAll(); startPolling();
  }

  function deviceLabel(ua) {
    if (!ua) return '未知设备 / 无 UA';
    let browser = '其他浏览器';
    if (/MicroMessenger/i.test(ua)) browser = '微信内置浏览器';
    else if (/Edg\//i.test(ua)) browser = 'Microsoft Edge';
    else if (/QQ\//i.test(ua) || /MQQBrowser/i.test(ua)) browser = 'QQ 浏览器';
    else if (/Firefox\//i.test(ua)) browser = 'Firefox';
    else if (/Chrome\//i.test(ua)) browser = 'Chrome 内核浏览器';
    else if (/Safari\//i.test(ua)) browser = 'Safari';
    let os = '';
    let m = ua.match(/Android\s+([\d.]+)/i);
    if (m) os = 'Android ' + m[1];
    else if (/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
    else if (/Windows NT 10\.0/i.test(ua)) os = 'Windows 10/11';
    else if (/Windows/i.test(ua)) os = 'Windows';
    else if (/Mac OS X/i.test(ua)) os = 'macOS';
    else if (/Linux/i.test(ua)) os = 'Linux';
    let model = '';
    m = ua.match(/;\s*([^;()]+?)\s+Build\//);
    if (m) model = m[1].trim();
    return [os, model, browser].filter(Boolean).join(' · ');
  }
  function countryLabel(code, name) { return COUNTRY_ZH[String(code || '').toUpperCase()] || name || code || '未知国家/地区'; }
  function regionLabel(name) { const key = String(name || '').trim().toLowerCase(); return REGION_ZH[key] || name || '未知地区'; }
  function cityLabel(name) { const key = String(name || '').trim().toLowerCase(); return CITY_ZH[key] || name || '未知城市'; }
  function geoText(g) {
    if (!g) return '尚未获取地区画像';
    if (g.status === 'ok') return [countryLabel(g.countryCode, g.country), g.region ? regionLabel(g.region) : '', g.city ? cityLabel(g.city) : ''].filter(Boolean).join(' · ');
    if (g.status === 'pending') return '第三方地区画像获取中…';
    if (g.status === 'local') return '本地 / 内网地址（不查询第三方）';
    if (g.status === 'disabled') return '地理画像已关闭';
    if (g.status === 'error') return '地区画像暂时不可用，将自动重试';
    return '暂无 IP 地区信息';
  }
  function geoTagHtml(g) {
    const status = g && g.status ? g.status : 'none';
    const detail = g && g.status === 'ok'
      ? [g.organization ? '运营商/机构：' + g.organization : '', g.asn ? 'ASN ' + g.asn : '', g.isProxy ? '第三方标记为代理/托管' : '第三方未标记为代理（不代表没有 VPN）', g.source ? '来源 ' + g.source + ' · ' + fmtFull(g.fetchedAt) : ''].filter(Boolean).join(' · ')
      : (g && g.note) || geoText(g);
    return `<span class="sec-geo-mini ${esc(status)}" title="${esc(detail)}">${esc(geoText(g))}</span>`;
  }
  function statusBadge(a) {
    if (!a.enabled) return '<span class="sec-status disabled">已停用</span>';
    if (a.online) return '<span class="sec-status online">在线</span>';
    return '<span class="sec-status">离线</span>';
  }
  function accountLink(username, label) { return `<a class="sec-link-account" href="#sec-acct-${esc(username)}" data-account-jump="${esc(username)}" title="定位到账号网络档案">${esc(label || username)} <span class="sec-code">${esc(username || '')}</span></a>`; }

  function renderStats(ov) {
    const s = ov.summary;
    $('sec-stat-online').textContent = s.onlineLearners;
    $('sec-stat-online-sub').textContent = s.onlineIps + ' 个出口 IP 在线';
    $('sec-stat-requests').textContent = s.recentRequests;
    $('sec-stat-requests-sub').textContent = '异常响应 ' + s.recentErrors + ' 次';
    $('sec-stat-failed').textContent = s.recentFailedLogins;
    $('sec-stat-failed-sub').textContent = '被拒 ' + s.recentDenied + ' · 限流 ' + s.recentRateLimits;
    $('sec-stat-csrf').textContent = s.recentCsrf;
    $('sec-stat-ips').textContent = s.trackedIps;
    $('sec-stat-ips-sub').textContent = '本次运行累计请求 ' + s.totalRequests;
    $('sec-stat-events').textContent = s.eventCount;
    const banner = $('sec-status-banner');
    if (s.warningCount > 0) {
      banner.className = 'sec-banner attention';
      banner.innerHTML = `<span class="sec-banner-orb">!</span><div><strong>发现 ${s.warningCount} 项需要关注的网络安全信号</strong><small>请结合下方提示、出口 IP 与审计事件核实；提醒类信息不等于攻击结论。</small></div>`;
    } else {
      banner.className = 'sec-banner normal';
      banner.innerHTML = '<span class="sec-banner-orb">◎</span><div><strong>实时监控中，暂未发现需要立即关注的认证攻击或跨站请求</strong><small>安全视图仅覆盖当前服务运行期间与已持久化的审计事件。</small></div>';
    }
  }
  function renderChart(ov) {
    const buckets = ov.traffic.buckets || []; const max = Math.max(1, ...buckets.map(b => b.total));
    $('sec-chart').innerHTML = buckets.map(b => {
      const h = b.total ? Math.max(4, Math.round(b.total / max * 100)) : 1;
      const tip = fmtTime(b.label) + ' · ' + b.total + ' 次请求 · API ' + b.api + ' · 异常 ' + b.errors + ' · 拦截 ' + b.blocked;
      return `<div class="sec-bar${b.errors ? ' has-errors' : ''}" title="${esc(tip)}"><i style="height:${h}%"></i></div>`;
    }).join('');
    $('sec-chart-total').textContent = '30 分钟共 ' + ov.summary.windowRequests + ' 次 · 异常 ' + ov.summary.windowErrors;
    if (buckets.length) $('sec-chart-start').textContent = fmtTime(buckets[0].label);
    $('sec-chart').setAttribute('aria-label', '最近 30 分钟每分钟请求数柱状图，共 ' + ov.summary.windowRequests + ' 次请求');
  }
  function renderAlerts(ov) {
    $('sec-alert-count').textContent = ov.alerts.length ? ov.alerts.length + ' 条信号' : '暂无信号';
    if (!ov.alerts.length) { $('sec-alerts').innerHTML = '<div class="sec-alert-empty">目前没有失败登录、限流、跨站拦截或共享出口提示。<br>实时流量仍在持续统计。</div>'; return; }
    $('sec-alerts').innerHTML = ov.alerts.map(a => `<div class="sec-alert ${esc(a.level)}"><div class="sec-alert-head"><strong>${esc(a.title)}</strong><span class="sec-alert-level">${esc(SEV_LABEL[a.level] || a.level)}</span></div><p>${esc(a.detail)}${a.ip ? `<code>${esc(a.ip)}</code>` : ''}</p></div>`).join('');
  }
  function renderGeo(ov) {
    const geo = ov.geo || {}, g = ov.geography || {}; const regions = (g.byRegion || []).filter(r => r.accounts > 0);
    const parts = [];
    if (g.resolvedAccounts) parts.push('已定位 ' + g.resolvedAccounts + '/' + g.totalAccounts + ' 个账号');
    const pending = Math.max(Number(g.pendingAccounts) || 0, Number(geo.queued) || 0);
    if (pending) parts.push('画像获取中 ' + pending);
    if (g.failedAccounts) parts.push('暂时失败 ' + g.failedAccounts);
    if (g.localAccounts) parts.push('本地/内网 ' + g.localAccounts + '（不查询）');
    if (!parts.length) parts.push('暂无可统计的公网出口');
    $('sec-geo-progress').textContent = parts.join(' · ');
    let status = '正在补全地区画像…';
    if (!geo.enabled) status = '第三方地理画像已在服务端关闭';
    else if (geo.lastError && !geo.lastSuccessAt) status = '第三方画像暂时不可用，后台稍后重试';
    else if (pending) status = '正在补全地区画像…' + (geo.lastSuccessAt ? ' · 最近成功 ' + fmtTime(geo.lastSuccessAt) : '');
    else if (g.failedAccounts) status = '部分 IP 暂时无法解析 · 稍后重试';
    else if (regions.length) status = '第三方估算 · 最近成功 ' + fmtTime(geo.lastSuccessAt || regions.latestAt) + ' · 仅统计';
    else if (g.localAccounts === g.totalAccounts) status = '当前全部为本地 / 内网地址，没有可发送给第三方的公网 IP';
    $('sec-geo-status').textContent = status;
    if (!regions.length) {
      let msg = '还没有可用的地区画像。';
      if (g.localAccounts > 0) msg = '当前学生账号只出现本地 / 内网 / 保留地址，不会发送给第三方，因此暂无地区排行。';
      else if (pending > 0) msg = '已收到新的公网 IP，正在按速率限制逐一向第三方获取地区画像；页面每 5 秒刷新，结果会自动出现。';
      else if (g.failedAccounts > 0) msg = '第三方画像暂时无法获取，服务会自动重试。请稍后刷新；这不影响安全审计的其他信息。';
      $('sec-geo-regions').innerHTML = `<div class="sec-alert-empty">${esc(msg)}</div>`;
      $('sec-geo-cities').innerHTML = '<span class="sec-muted">暂无已解析城市</span>';
      return;
    }
    const max = Math.max(1, ...regions.map(r => r.accounts));
    $('sec-geo-regions').innerHTML = regions.map((r, i) => {
      const place = countryLabel(r.countryCode, r.country) + (r.region ? ' · ' + regionLabel(r.region) : '');
      const cities = (r.cities || []).slice(0, 3).map(c => cityLabel(c.city) + ' ' + c.accounts + ' 人').join(' / ');
      const width = Math.max(3, Math.round(r.accounts / max * 100));
      return `<div class="sec-region-row" title="估算地区：${esc(place)}；学生账号 ${r.accounts} 个；当前在线 ${r.onlineAccounts} 个；关联请求 ${r.requests} 次">
        <span class="sec-region-rank">${i + 1}</span>
        <div><div class="sec-region-name"><strong>${esc(place)}</strong>${cities ? `<small>${esc(cities)}</small>` : ''}</div><div class="sec-region-bar"><span style="width:${width}%"></span></div></div>
        <div class="sec-region-count"><strong>${r.accounts}</strong><small>学生账号</small></div>
        <div class="sec-region-side"><span>在线 <b>${r.onlineAccounts}</b> 人</span><span>关联请求 <b>${r.requests}</b> 次</span><span>出口 IP <b>${r.ipCount}</b> 个</span></div>
      </div>`;
    }).join('');
    const cities = regions.flatMap(r => (r.cities || []).map(c => ({ name: cityLabel(c.city), accounts: c.accounts, region: regionLabel(r.region) }))).sort((a, b) => b.accounts - a.accounts || a.name.localeCompare(b.name)).slice(0, 10);
    $('sec-geo-cities').innerHTML = cities.length ? cities.map(c => `<span class="sec-city-chip" title="${esc(c.region)} · 学生账号 ${c.accounts} 个"><b>${esc(c.name)}</b><small>${c.accounts} 人</small></span>`).join('') : '<span class="sec-muted">第三方未返回城市字段</span>';
  }
  function renderSessions(ov) {
    const list = ov.onlineSessions || []; $('sec-session-count').textContent = list.length + ' 个活跃会话';
    $('sec-sessions-body').innerHTML = list.length ? list.map(s => {
      const account = (ov.accounts || []).find(a => a.username === s.username);
      return `<tr>
      <td><div class="sec-user"><strong>${esc(s.label)}</strong><code>${esc(s.username)}</code></div></td>
      <td><span class="sec-ip">${esc(s.ip || '—')}</span>${geoTagHtml(account && account.geo)}</td>
      <td><div class="sec-device" title="${esc(s.userAgent || '')}">${esc(deviceLabel(s.userAgent))}<small>${esc(s.userAgent ? s.userAgent.slice(0, 74) : '未提供 User-Agent')}${s.userAgent && s.userAgent.length > 74 ? '…' : ''}</small></div></td>
      <td class="sec-muted">${esc(fmtFull(s.sessionStartedAt))}</td>
      <td class="sec-muted">${esc(fmtTime(s.lastSeenAt))}</td>
      <td>${esc(VIEW_LABEL[s.lastView] || s.lastView || '—')}</td>
    </tr>`;
    }).join('') : '<tr><td colspan="6" class="sec-empty">当前没有最近 75 秒内有心跳的在线学生会话。</td></tr>';
  }
  function renderIps(ov) {
    const list = ov.topIPs || [];
    $('sec-ips-body').innerHTML = list.length ? list.map(e => {
      const accounts = (e.accounts || []).map(a => `<span class="sec-badge ${a.actor === 'admin' ? 'notice' : 'info'}">${a.actor === 'admin' ? '管理员' : a.actor === 'learner' ? '学生' : esc(a.actor)} ${esc(a.username)}</span>`).join(' ');
      const ua = e.userAgents && e.userAgents[0] ? deviceLabel(e.userAgents[0]) : '仅匿名请求';
      const bad = e.incidents > 0 || e.blockedResponses > 0;
      return `<tr><td><span class="sec-ip${bad ? ' bad' : ''}">${esc(e.ip)}</span>${geoTagHtml(e.geo)}</td>
        <td><div class="sec-req">${e.requests}<small>API ${e.apiRequests} · 页面 ${e.pageRequests}</small></div></td>
        <td><span class="${e.errorResponses ? 'sec-err' : 'sec-muted'}">${e.errorResponses}</span> / <span class="${e.blockedResponses ? 'sec-err' : 'sec-muted'}">${e.blockedResponses}</span>${e.incidents ? `<div class="sec-muted">安全事件 ${e.incidents} 条</div>` : ''}</td>
        <td>${accounts || '<span class="sec-muted">尚未关联成功登录</span>'}</td>
        <td><span class="sec-mono">${esc(fmtTime(e.lastSeenAt))}</span><div class="sec-muted">首次 ${esc(fmtTime(e.firstSeenAt))}</div></td>
        <td><span class="sec-code">${esc(e.lastMethod || '')} ${esc(e.lastPath || '—')}</span><div class="sec-muted" title="${esc(ua)}">${esc(ua)}</div></td>
        <td><span class="sec-badge ${e.lastStatus >= 400 ? 'warning' : ''}">${e.lastStatus || '—'}</span></td></tr>`;
    }).join('') : '<tr><td colspan="7" class="sec-empty">还没有页面或 API 访问流量记录。</td></tr>';
  }
  function renderAccounts(ov) {
    const list = ov.accounts || []; $('sec-account-count').textContent = list.length + ' 个学生账号';
    $('sec-accounts-body').innerHTML = list.length ? list.map(a => {
      const history = a.recentIps || [];
      const chips = history.map(x => `<span class="sec-ip-chip" title="${esc((x.firstSeenAt ? '首次 ' + fmtFull(x.firstSeenAt) + ' · ' : '') + (x.userAgent || '无设备标识'))}">${esc(x.ip)}<small>${esc(fmtTime(x.lastSeenAt))}</small></span>`).join('');
      const ua = a.lastUserAgent || a.lastLoginUserAgent || (history[0] && history[0].userAgent) || '';
      return `<tr id="sec-acct-${esc(a.username)}"><td><div class="sec-user"><strong>${esc(a.label)}</strong><code>${esc(a.username)}</code></div></td>
        <td>${statusBadge(a)}</td>
        <td><span class="sec-ip${a.lastLoginIp && a.lastIp && a.lastLoginIp !== a.lastIp ? ' bad' : ''}">${esc(a.lastLoginIp || '—')}</span><div class="sec-muted">${esc(fmtTime(a.lastLoginAt))}</div></td>
        <td><span class="sec-ip">${esc(a.lastIp || '—')}</span>${geoTagHtml(a.geo)}<div class="sec-muted">${esc(fmtTime(a.lastSeenAt))}</div></td>
        <td><div class="sec-ip-history">${chips || '<span class="sec-muted">暂无 IP 历史</span>'}</div></td>
        <td class="sec-muted">${esc(fmtFull(a.lastSeenAt))}</td>
        <td class="sec-mono">${a.loginCount || 0}</td>
        <td><div class="sec-device" title="${esc(ua)}">${esc(deviceLabel(ua))}</div></td></tr>`;
    }).join('') : '<tr><td colspan="8" class="sec-empty">没有学生账号。</td></tr>';
  }
  function filteredEvents() {
    const ov = state.overview; if (!ov) return [];
    const q = state.search.trim().toLowerCase();
    return ov.recentEvents.filter(e => {
      if (state.severity === 'warning' && !(e.severity === 'warning' || e.severity === 'critical')) return false;
      if (state.severity !== 'all' && state.severity !== 'warning' && e.severity !== state.severity) return false;
      if (!q) return true;
      return [e.ip, e.username, e.detail, e.type, TYPE_LABEL[e.type] || '', e.actor].some(v => String(v || '').toLowerCase().includes(q));
    });
  }
  function renderEvents() {
    const ov = state.overview; if (!ov) return; const list = filteredEvents();
    $('sec-events-body').innerHTML = list.length ? list.map(e => `<tr>
      <td class="sec-muted" style="white-space:nowrap">${esc(fmtFull(e.time))}</td>
      <td><span class="sec-badge ${esc(e.severity)}">${esc(SEV_LABEL[e.severity] || e.severity)}</span></td>
      <td><span class="sec-code">${esc(TYPE_LABEL[e.type] || e.type)}</span></td>
      <td>${e.username ? `<span class="sec-mono">${esc(e.username)}</span>` : '<span class="sec-muted">—</span>'}</td>
      <td>${e.ip ? `<span class="sec-ip">${esc(e.ip)}</span>` : '<span class="sec-muted">—</span>'}</td>
      <td class="sec-event-detail">${esc(e.detail || '—')}</td>
      <td><div class="sec-device" title="${esc(e.userAgent || '')}">${esc(deviceLabel(e.userAgent))}</div></td></tr>`).join('') : '<tr><td colspan="7" class="sec-empty">没有符合当前筛选条件的安全事件。</td></tr>';
    $('sec-events-foot').textContent = `当前显示 ${list.length} / ${ov.recentEvents.length} 条审计事件；仅保存最近 300 条重要安全事件，新事件追加、旧事件自动淘汰。`;
  }
  function renderAll() {
    const ov = state.overview; if (!ov) return;
    $('sec-updated').textContent = '数据更新于 ' + fmtTime(ov.generatedAt) + '\n监控自 ' + fmtFull(ov.monitoringSince) + ' · 每 5 秒自动刷新';
    $('sec-updated').style.whiteSpace = 'pre-line';
    renderStats(ov); renderChart(ov); renderAlerts(ov); renderGeo(ov); renderSessions(ov); renderIps(ov); renderAccounts(ov); renderEvents();
  }

  function csvCell(v) { let s = String(v == null ? '' : v); if (/^[=+\-@\t\r]/.test(s)) s = "'" + s; return '"' + s.replace(/"/g, '""') + '"'; }
  function exportEvents() {
    const ov = state.overview; if (!ov) return;
    const header = ['时间', '级别', '类型代码', '事件', '操作者', '账号', 'IP', '详情', 'User-Agent'];
    const rows = ov.recentEvents.map(e => [e.time, SEV_LABEL[e.severity] || e.severity, e.type, TYPE_LABEL[e.type] || e.type, e.actor, e.username, e.ip, e.detail, e.userAgent]);
    const csv = '\uFEFF' + [header, ...rows].map(r => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' }); const url = URL.createObjectURL(blob); const a = document.createElement('a');
    const d = new Date(); a.href = url; a.download = `网络安全审计日志_${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}_${String(d.getHours()).padStart(2, '0')}${String(d.getMinutes()).padStart(2, '0')}.csv`;
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 2000); toast('已导出 ' + ov.recentEvents.length + ' 条安全审计事件');
  }

  $('sec-login-form').addEventListener('submit', async ev => {
    ev.preventDefault(); const box = $('sec-login-message'); box.hidden = true;
    const username = $('sec-username').value.trim(), password = $('sec-password').value;
    if (!username || !password) { box.hidden = false; box.textContent = '请输入管理员账号和密码。'; return; }
    const btn = $('sec-login-btn'); btn.disabled = true; btn.firstElementChild.textContent = '正在验证…';
    try {
      const res = await fetch('/api/admin/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ username, password }) });
      let data = null; try { data = await res.json(); } catch (e) { /* ignore */ }
      if (res.ok && data && data.ok) { $('sec-password').value = ''; await enterApp(); return; }
      box.hidden = false; box.textContent = (data && data.error) || '登录失败，请检查管理员账号密码。';
    } catch (e) { box.hidden = false; box.textContent = '网络连接失败，请检查服务是否可用。'; }
    finally { btn.disabled = false; btn.firstElementChild.textContent = '进入网络安全后台'; }
  });
  $('sec-logout').addEventListener('click', async () => {
    try { await fetch('/api/admin/logout', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch (e) { /* ignore */ }
    window.location.replace('/security.html');
  });
  $('sec-refresh').addEventListener('click', () => refresh(false));
  document.querySelectorAll('.sec-sev-filter button').forEach(btn => btn.addEventListener('click', () => {
    state.severity = btn.dataset.sev; document.querySelectorAll('.sec-sev-filter button').forEach(b => b.classList.toggle('active', b === btn)); renderEvents();
  }));
  $('sec-event-search').addEventListener('input', ev => { state.search = ev.target.value; renderEvents(); });
  $('sec-export').addEventListener('click', exportEvents);
  document.addEventListener('click', ev => {
    const link = ev.target.closest('[data-account-jump]'); if (!link) return;
    const row = document.getElementById('sec-acct-' + link.dataset.accountJump); if (!row) return;
    ev.preventDefault(); row.scrollIntoView({ behavior: 'smooth', block: 'center' }); row.style.background = 'rgba(84,217,232,.12)'; setTimeout(() => { row.style.background = ''; }, 1800);
  });
  window.addEventListener('online', () => setLive(true));
  window.addEventListener('offline', () => setLive(false));
  document.addEventListener('visibilitychange', () => { if (!document.hidden && state.overview) refresh(true); });
  function tickClock() { const el = $('sec-clock'); if (el) el.textContent = new Date().toLocaleTimeString('zh-CN', { hour12: false }); }
  tickClock(); setInterval(tickClock, 1000);
  enterApp(true).catch(err => { if (!err.handled) showLogin('无法连接服务器，请确认服务可用。'); });
})();
