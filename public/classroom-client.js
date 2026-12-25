/* 课堂版客户端桥接：登录后显示用户栏、同步学习进度、记录 AI 使用次数。
 * 不读取、不上传用户的 OpenRouter API Key。 */
(function () {
  'use strict';
  const QUESTIONS = window.QUESTIONS || [];
  const CATEGORY_ORDER = ['国际收支', '外汇与汇率', '汇率制度与外汇管制', '外汇交易', '外汇风险与管理', '国际储备', '国际金融市场', '国际资本流动', '国际货币体系', '国际金融组织与全球化'];
  const TYPE_NAME = { single: '选择题', judge: '判断题', short: '简答题', calc: '计算题', essay: '论述题' };
  let me = null;
  let heartbeatTimer = null;
  let syncDebounce = null;
  let aiSeq = 0;

  function quizState() {
    try { return JSON.parse(localStorage.getItem('intl_finance_quiz_v1') || 'null'); } catch (e) { return null; }
  }
  function detectView() {
    if (document.querySelector('.quiz-page')) return 'quiz';
    if (document.querySelector('.ai-page')) return 'ai';
    const h1 = document.querySelector('#app .page-head h1');
    const title = h1 ? h1.textContent : '';
    if (title.includes('题库')) return 'bank';
    if (title.includes('错题本')) return 'wrong';
    if (title.includes('收藏')) return 'favorite';
    if (title.includes('学习统计')) return 'stats';
    return 'home';
  }
  function detailForView(view) {
    if (view === 'quiz') {
      const title = document.querySelector('.quiz-title')?.textContent?.trim() || '';
      const counter = document.querySelector('.quiz-counter')?.textContent?.replace(/\s+/g, ' ').trim() || '';
      return (title + ' ' + counter).trim().slice(0, 160);
    }
    if (view === 'ai') return (document.getElementById('ai-query')?.value || '').trim().slice(0, 140);
    return '';
  }
  function computeProgress() {
    const st = quizState() || {};
    const records = st.records && typeof st.records === 'object' ? st.records : {};
    let answered = 0, attempts = 0, correct = 0;
    for (const q of QUESTIONS) {
      const r = records[q.id];
      if (r && r.attempts) { answered++; attempts += Number(r.attempts) || 0; correct += Number(r.correct) || 0; }
    }
    const accuracy = attempts ? Math.round(correct / attempts * 100) : 0;
    const aggregate = list => {
      let a = 0, at = 0, c = 0;
      for (const q of list) { const r = records[q.id]; if (r && r.attempts) { a++; at += Number(r.attempts) || 0; c += Number(r.correct) || 0; } }
      return { total: list.length, answered: a, attempts: at, correct: c, accuracy: at ? Math.round(c / at * 100) : 0, progress: list.length ? Math.round(a / list.length * 100) : 0 };
    };
    const categories = CATEGORY_ORDER.map(name => Object.assign({ name }, aggregate(QUESTIONS.filter(q => q.category === name))));
    const types = Object.keys(TYPE_NAME).map(type => Object.assign({ name: TYPE_NAME[type] }, aggregate(QUESTIONS.filter(q => q.type === type))));
    return {
      answered, total: QUESTIONS.length, attempts, correct, accuracy,
      wrong: Array.isArray(st.wrong) ? st.wrong.length : 0,
      favorites: Array.isArray(st.favorites) ? st.favorites.length : 0,
      streak: Number(st.streak) || 0, bestStreak: Number(st.bestStreak) || 0,
      categories, types
    };
  }
  function redirectLogin(reason) {
    if (redirectLogin.done) return;
    redirectLogin.done = true;
    window.location.replace('/login.html?' + (reason || 'expired') + '=1');
  }
  async function api(path, body) {
    const res = await fetch(path, {
      method: body === undefined ? 'GET' : 'POST',
      credentials: 'same-origin', cache: 'no-store',
      headers: body === undefined ? {} : { 'Content-Type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body)
    });
    if (res.status === 401) { redirectLogin('expired'); throw new Error('AUTH_REQUIRED'); }
    return res;
  }
  async function sendHeartbeat() {
    if (!me) return;
    try {
      const view = detectView();
      const res = await api('/api/heartbeat', { view, viewDetail: detailForView(view), progress: computeProgress() });
      if (!res.ok) return;
    } catch (e) { /* transient network; retry next heartbeat */ }
  }
  function syncSoon() {
    if (!me) return;
    clearTimeout(syncDebounce);
    syncDebounce = setTimeout(sendHeartbeat, 650);
  }
  function renderUserbar() {
    const bar = document.getElementById('classroom-userbar');
    if (!bar || !me) return;
    bar.textContent = '';
    const wrap = document.createElement('div'); wrap.className = 'classroom-user-chip';
    const avatar = document.createElement('span'); avatar.className = 'classroom-avatar'; avatar.textContent = (me.label || '学').replace('学生', '') || '学';
    const who = document.createElement('span'); who.className = 'classroom-who'; who.textContent = me.label || me.username;
    const uid = document.createElement('span'); uid.className = 'classroom-uid'; uid.textContent = me.username;
    const logoutBtn = document.createElement('button'); logoutBtn.type = 'button'; logoutBtn.className = 'classroom-logout'; logoutBtn.textContent = '退出'; logoutBtn.title = '退出登录';
    logoutBtn.addEventListener('click', async () => {
      logoutBtn.disabled = true;
      try { await fetch('/api/logout', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: '{}' }); } catch (e) { /* still leave */ }
      window.location.replace('/login.html?logout=1');
    });
    wrap.append(avatar, who, uid, logoutBtn);
    bar.append(wrap);
  }
  async function onAiSuccess(query) {
    if (!me) return;
    try { await api('/api/ai-event', { query: String(query || '').slice(0, 500) }); } catch (e) { /* ignore */ }
    syncSoon();
  }

  window.Classroom = { onStateChange: syncSoon, onViewChange: syncSoon, onAiSuccess };

  (async function init() {
    try {
      const res = await fetch('/api/me', { credentials: 'same-origin', cache: 'no-store' });
      if (res.status === 401) { redirectLogin('expired'); return; }
      if (!res.ok) throw new Error('me failed');
      const data = await res.json(); me = data.user;
      renderUserbar(); await sendHeartbeat();
      heartbeatTimer = setInterval(sendHeartbeat, 8000);
      document.addEventListener('visibilitychange', () => { if (!document.hidden) sendHeartbeat(); });
    } catch (e) {
      if (String(e.message || '') !== 'AUTH_REQUIRED') console.warn('Classroom init failed:', e.message || e);
    }
  })();
})();
