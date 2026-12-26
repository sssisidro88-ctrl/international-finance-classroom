/* 国际金融 · 全考点刷题室（在线版）— 题库练习 + DeepSeek 直连 AI 搜索 */
(function () {
  'use strict';

  const QUESTIONS = window.QUESTIONS || [];
  const META = window.QUIZ_META || { total: QUESTIONS.length };
  const BY_ID = new Map(QUESTIONS.map(q => [q.id, q]));
  const STORAGE_KEY = 'intl_finance_quiz_v1';

  const TYPE_LABEL = { single: '单选', judge: '判断', short: '简答', calc: '计算', essay: '论述' };
  const TYPE_NAME = { single: '选择题', judge: '判断题', short: '简答题', calc: '计算题', essay: '论述题' };
  const CATEGORY_ORDER = ['国际收支', '外汇与汇率', '汇率制度与外汇管制', '外汇交易', '外汇风险与管理', '国际储备', '国际金融市场', '国际资本流动', '国际货币体系', '国际金融组织与全球化'];
  const CATEGORY_DESC = {
    '国际收支': 'IMF定义 · 借贷方向 · 自主交易 · 失衡类型',
    '外汇与汇率': '标价法 · 黄金输送点 · 影响因素 · PPP与利率平价',
    '汇率制度与外汇管制': '固定/浮动 · 制度选择 · 外汇管制 · 货币自由兑换',
    '外汇交易': '套算 · 远期 · 三角套汇 · 套利 · 期权期货 · 掉期互换',
    '外汇风险与管理': '三类风险 · 提前延迟 · 保值条款 · BSI / LSI',
    '国际储备': '四构成 · 五来源 · 储备货币特征 · 规模与结构管理',
    '国际金融市场': '分类 · 在岸离岸 · 货币市场四子市场 · 欧洲货币市场',
    '国际资本流动': '长期短期 · 原因影响 · 游债与货币危机（拓展）',
    '国际货币体系': '金本位三类型 · 布雷顿森林 · 牙买加体系',
    '国际金融组织与全球化': 'IMF · 世界银行集团三家 · 金融全球化利弊'
  };
  const TYPE_DESC = {
    single: '定义、分类、辨析和计算型选择，共 70 题',
    judge: '一题一个易混点，共 15 题',
    short: '背要点，会分点作答，共 10 题',
    calc: '必须会算的五类计算，共 5 题',
    essay: '论述框架与评分要点，共 2 题'
  };

  const app = document.getElementById('app');
  const toastEl = document.getElementById('toast');
  let currentView = 'home';
  let session = null;
  let state = loadState();
  let toastTimer = null;

  /* ---------- AI search config ---------- */
  // v2 keys intentionally differ from the former OpenRouter config: old keys are never sent to DeepSeek.
  const AI_CONFIG_KEY = 'intl_finance_deepseek_config_v2';
  const AI_KEY_LOCAL = 'intl_finance_deepseek_key_local_v1';
  const AI_KEY_SESSION = 'intl_finance_deepseek_key_session_v1';
  const AI_RECENT_KEY = 'intl_finance_ai_recent_v1';
  const AI_ENDPOINT = 'https://api.deepseek.com/chat/completions';
  const AI_MODELS_ENDPOINT = 'https://api.deepseek.com/models';
  const AI_DEFAULT_MODEL = 'deepseek-flash';
  const AI_MODEL_OPTIONS = [
    { id: 'deepseek-flash', label: 'DeepSeek V4.1 Flash · 推荐，快速且支持联网搜索' },
    { id: 'deepseek-v4-pro', label: 'DeepSeek V4 Pro · 更强推理，费用更高（不支持联网搜索）' }
  ];
  const AI_SUGGESTIONS = [
    '布雷顿森林体系与金币本位制的固定汇率制有什么区别？',
    'BSI 和 LSI 怎么区分？',
    '升贴水怎么判断？',
    '欧洲货币市场有哪些特点？'
  ];
  // Remove saved OpenRouter settings/keys from this browser. They are not DeepSeek credentials.
  try {
    for (const legacyKey of ['intl_finance_ai_config_v1', 'intl_finance_ai_key_local_v1', 'intl_finance_ai_key_session_v1']) {
      localStorage.removeItem(legacyKey); sessionStorage.removeItem(legacyKey);
    }
  } catch (e) { /* storage unavailable */ }
  let aiConfig = loadAiConfig();
  let aiRecent = loadAiRecent();
  let aiBusy = false;
  let aiAbort = null;
  let aiResult = null;
  let aiError = '';
  let aiLastQuery = '';
  let pendingAiQuery = '';

  /* ---------- storage ---------- */
  function defaultState() {
    return { records: {}, favorites: [], wrong: [], streak: 0, bestStreak: 0, resume: null };
  }
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return defaultState();
      const obj = JSON.parse(raw);
      return Object.assign(defaultState(), obj || {});
    } catch (e) { return defaultState(); }
  }
  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (e) { /* storage unavailable */ }
    try { window.Classroom?.onStateChange?.(); } catch (e) { /* telemetry hook is optional */ }
  }
  function defaultAiConfig() {
    return { apiKey: '', model: AI_DEFAULT_MODEL, web: true, remember: false };
  }
  function loadAiConfig() {
    const cfg = defaultAiConfig();
    try {
      const saved = JSON.parse(localStorage.getItem(AI_CONFIG_KEY) || 'null');
      if (saved) {
        if (typeof saved.model === 'string' && AI_MODEL_OPTIONS.some(m => m.id === saved.model.trim())) cfg.model = saved.model.trim();
        cfg.web = saved.web !== false;
        cfg.remember = !!saved.remember;
      }
    } catch (e) { /* ignore broken settings */ }
    try {
      const keyStore = cfg.remember ? localStorage : sessionStorage;
      cfg.apiKey = (keyStore.getItem(cfg.remember ? AI_KEY_LOCAL : AI_KEY_SESSION) || '').trim();
    } catch (e) { cfg.apiKey = ''; }
    return cfg;
  }
  function saveAiConfig() {
    try {
      localStorage.setItem(AI_CONFIG_KEY, JSON.stringify({ model: aiConfig.model, web: !!aiConfig.web, remember: !!aiConfig.remember }));
    } catch (e) { /* ignore storage limitations */ }
    try {
      if (aiConfig.remember) {
        localStorage.setItem(AI_KEY_LOCAL, aiConfig.apiKey || '');
        sessionStorage.removeItem(AI_KEY_SESSION);
      } else {
        sessionStorage.setItem(AI_KEY_SESSION, aiConfig.apiKey || '');
        localStorage.removeItem(AI_KEY_LOCAL);
      }
    } catch (e) { /* ignore storage limitations */ }
  }
  function loadAiRecent() {
    try {
      const arr = JSON.parse(localStorage.getItem(AI_RECENT_KEY) || '[]');
      return Array.isArray(arr) ? arr.filter(x => typeof x === 'string' && x.trim()).slice(0, 6) : [];
    } catch (e) { return []; }
  }
  function rememberAiQuery(q) {
    aiRecent = [q, ...aiRecent.filter(x => x !== q)].slice(0, 6);
    try { localStorage.setItem(AI_RECENT_KEY, JSON.stringify(aiRecent)); } catch (e) { /* ignore */ }
  }
  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove('show'), 2200);
  }

  /* ---------- helpers ---------- */
  function pad(n) { return String(n).padStart(2, '0'); }
  function pct(a, b) { return b ? Math.round(a / b * 100) : 0; }
  function shuffle(arr) {
    const a = arr.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }
  function plain(html) {
    const d = document.createElement('div');
    d.innerHTML = html || '';
    return (d.textContent || '').replace(/\s+/g, ' ').trim();
  }
  function truncate(s, n) { return s.length > n ? s.slice(0, n) + '…' : s; }
  function idsOf(list) { return list.map(q => q.id); }
  function categoryQuestions(cat) { return QUESTIONS.filter(q => q.category === cat); }
  function typeQuestions(type) { return QUESTIONS.filter(q => q.type === type); }
  function unanswered() { return QUESTIONS.filter(q => !state.records[q.id]?.attempts); }
  function statsFor(list) {
    let answered = 0, attempts = 0, correct = 0;
    for (const q of list) {
      const r = state.records[q.id];
      if (r && r.attempts) { answered++; attempts += r.attempts; correct += r.correct; }
    }
    return { total: list.length, answered, attempts, correct, accuracy: pct(correct, attempts), progress: pct(answered, list.length) };
  }
  function overallStats() { return statsFor(QUESTIONS); }
  function answerText(q) {
    if (q.type === 'single') return `${String.fromCharCode(65 + q.answer)}. ${q.options[q.answer]}`;
    if (q.type === 'judge') return q.answer ? '正确（√）' : '错误（×）';
    return '';
  }
  function updateChrome() {
    document.querySelectorAll('.nav-btn').forEach(b => b.classList.toggle('active', b.dataset.view === currentView));
    const nW = document.getElementById('nav-wrong-count'), nF = document.getElementById('nav-fav-count');
    if (nW) { nW.textContent = state.wrong.length; nW.classList.toggle('zero', state.wrong.length === 0); }
    if (nF) { nF.textContent = state.favorites.length; nF.classList.toggle('zero', state.favorites.length === 0); }
    const top = document.querySelector('.topbar');
    if (top) top.classList.remove('nav-open');
    const mb = document.getElementById('mobile-menu-btn');
    if (mb) mb.setAttribute('aria-expanded', 'false');
    try { window.Classroom?.onViewChange?.(currentView); } catch (e) { /* telemetry hook is optional */ }
  }

  /* ---------- quiz session ---------- */
  function persistSession() {
    if (session && !session.finished) state.resume = JSON.parse(JSON.stringify(session));
    else state.resume = null;
    saveState();
  }
  function startQuiz(ids, title, mode) {
    const arr = ids.filter(id => BY_ID.has(id));
    if (!arr.length) { toast('没有可练习的题目'); return; }
    session = { ids: arr, index: 0, title: title, mode: mode || 'custom', answers: {}, finished: false };
    persistSession();
    currentView = 'quiz';
    updateChrome();
    renderQuiz();
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
  function continueSession() {
    const r = state.resume;
    if (!r || !Array.isArray(r.ids) || !r.ids.length) { toast('没有可以继续的练习'); return; }
    r.ids = r.ids.filter(id => BY_ID.has(id));
    if (!r.ids.length) { state.resume = null; saveState(); toast('上次的题目已不在题库中'); return; }
    if (r.index >= r.ids.length) r.index = r.ids.length - 1;
    r.answers = r.answers || {};
    session = r;
    currentView = 'quiz'; updateChrome(); renderQuiz(); window.scrollTo({ top: 0, behavior: 'auto' });
  }
  function currentQ() { return session ? BY_ID.get(session.ids[session.index]) : null; }
  function recordAttempt(q, correct) {
    const r = state.records[q.id] || { attempts: 0, correct: 0, lastResult: null };
    r.attempts += 1;
    if (correct) r.correct += 1;
    r.lastResult = correct;
    state.records[q.id] = r;
    if (correct) {
      state.streak = (state.streak || 0) + 1;
      state.bestStreak = Math.max(state.bestStreak || 0, state.streak);
      state.wrong = state.wrong.filter(id => id !== q.id);
    } else {
      state.streak = 0;
      if (!state.wrong.includes(q.id)) state.wrong.push(q.id);
    }
    saveState();
  }
  function chooseOption(idx) {
    if (!session || session.finished) return;
    const q = currentQ(); if (!q || q.type !== 'single') return;
    if (session.answers[q.id]) return;
    const correct = idx === q.answer;
    session.answers[q.id] = { selected: idx, correct };
    recordAttempt(q, correct);
    persistSession();
    renderQuiz();
    scrollFeedback();
  }
  function chooseJudge(val) {
    if (!session || session.finished) return;
    const q = currentQ(); if (!q || q.type !== 'judge') return;
    if (session.answers[q.id]) return;
    const correct = Boolean(val) === q.answer;
    session.answers[q.id] = { selected: Boolean(val), correct };
    recordAttempt(q, correct);
    persistSession();
    renderQuiz();
    scrollFeedback();
  }
  function giveUp() {
    if (!session || session.finished) return;
    const q = currentQ(); if (!q || q.type === 'short' || q.type === 'calc' || q.type === 'essay') return;
    if (session.answers[q.id]) return;
    session.answers[q.id] = { selected: null, correct: false, gaveUp: true };
    recordAttempt(q, false);
    persistSession();
    renderQuiz();
    scrollFeedback();
  }
  function revealSubjective() {
    if (!session || session.finished) return;
    const q = currentQ(); if (!q || q.type === 'single' || q.type === 'judge') return;
    if (session.answers[q.id]) return;
    session.answers[q.id] = { revealed: true, correct: null };
    persistSession();
    renderQuiz();
    scrollFeedback();
  }
  function selfEval(mastered) {
    if (!session || session.finished) return;
    const q = currentQ(); if (!q || q.type === 'single' || q.type === 'judge') return;
    const ans = session.answers[q.id]; if (!ans || !ans.revealed || typeof ans.correct === 'boolean') return;
    ans.correct = !!mastered;
    recordAttempt(q, !!mastered);
    persistSession();
    renderQuiz();
  }
  function scrollFeedback() {
    setTimeout(() => { const el = app.querySelector('.feedback'); if (el) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }, 40);
  }
  function nextQuestion() {
    if (!session) return;
    if (session.index >= session.ids.length - 1) { finishSession(); return; }
    session.index += 1; persistSession(); renderQuiz(); window.scrollTo({ top: 0, behavior: 'auto' });
  }
  function prevQuestion() {
    if (!session || session.index <= 0) return;
    session.index -= 1; persistSession(); renderQuiz(); window.scrollTo({ top: 0, behavior: 'auto' });
  }
  function finishSession() {
    if (!session) return;
    session.finished = true; state.resume = null; saveState(); updateChrome(); renderQuiz(); window.scrollTo({ top: 0, behavior: 'auto' });
  }
  function toggleStar(id) {
    if (!BY_ID.has(id)) return;
    const i = state.favorites.indexOf(id);
    if (i >= 0) { state.favorites.splice(i, 1); toast('已取消收藏'); }
    else { state.favorites.push(id); toast('已加入收藏'); }
    saveState(); updateChrome();
    if (currentView === 'quiz') renderQuiz();
    else if (currentView === 'favorite') renderFavorites();
    else if (currentView === 'wrong') renderWrong();
    else if (currentView === 'home') renderHome();
    else if (currentView === 'stats') renderStats();
  }

  /* ---------- view renderers ---------- */
  function starsHtml(n) { return '<span class="stars">' + '★'.repeat(n) + '</span>'; }

  function renderHome() {
    const s = overallStats();
    const resume = state.resume && Array.isArray(state.resume.ids) && state.resume.ids.length > 0 && !state.resume.finished;
    const aiReady = !!aiConfig.apiKey;
    const modes = [
      { idx: '01', title: '随机练手感', desc: '选择 + 判断，随机 10 题；即时判分，最适合现在上手。', count: '10 题', action: 'start-random', cls: 'mode-quick' },
      { idx: '02', title: '选择题专项', desc: '定义、分类、制度、计算型选择，一题一个考点。', count: typeQuestions('single').length + ' 题', action: 'start-type', type: 'single', cls: 'mode-choice' },
      { idx: '03', title: '判断改错专项', desc: '专治易混易错：对错之外，还要说出怎么改。', count: typeQuestions('judge').length + ' 题', action: 'start-type', type: 'judge', cls: 'mode-judge' },
      { idx: '04', title: '主观题背练', desc: '简答、计算、论述：先写要点，再看参考答案自评。', count: typeQuestions('short').length + typeQuestions('calc').length + typeQuestions('essay').length + ' 题', action: 'start-type', type: 'subjective', cls: 'mode-subjective' }
    ];
    const modesHtml = modes.map(m => `
      <button class="mode-card ${m.cls}" type="button" data-action="${m.action}" ${m.type ? `data-type="${m.type}"` : ''}>
        <div class="mode-top"><span class="mode-idx">${m.idx}</span><span class="mode-count">${m.count}</span></div>
        <div class="mode-title">${m.title}</div>
        <div class="mode-desc">${m.desc}</div>
        <div class="mode-arrow">开始 <span>→</span></div>
      </button>`).join('');
    const catHtml = categoryCardsHtml();
    app.innerHTML = `
      <section class="hero">
        <div class="hero-copy">
          <div class="hero-kicker"><span class="pulse-dot"></span>FINAL SPRINT · 5 DAYS</div>
          <h1>把考点，<br><em>刷成手感。</em></h1>
          <p class="hero-lead">102 道题，10 个模块。单选、判断<strong>即时判分</strong>，简答、计算、论述<strong>附参考答案</strong>；错题自动收进来，复习不再靠翻书找。</p>
          <div class="hero-actions">
            <button class="btn btn-gold btn-lg" type="button" data-action="start-random">快速刷 10 题 <span class="btn-arrow">→</span></button>
            <button class="btn btn-ghost-light btn-lg" type="button" data-action="go" data-view="ai"><span class="ai-spark" aria-hidden="true">✦</span> AI 搜题</button>
            ${resume ? `<button class="btn btn-ghost-light btn-lg" type="button" data-action="continue">继续上次 · ${escapeAttr(state.resume.title || '练习')}</button>` : ''}
          </div>
          <div class="hero-facts">
            <span><b>${typeQuestions('single').length}</b> 道单选</span>
            <span><b>${typeQuestions('judge').length}</b> 道判断</span>
            <span><b>17</b> 道主观题</span>
            <span><b>10</b> 大模块</span>
          </div>
        </div>
        <aside class="hero-panel" aria-label="学习进度">
          <div class="ring" style="--p:${s.progress}">
            <div class="ring-inner"><strong>${s.answered}</strong><span>/ ${s.total} 题</span></div>
          </div>
          <div class="ring-label">整体进度</div>
          <div class="hero-mini">
            <div><span class="mini-value">${s.attempts ? s.accuracy + '%' : '—'}</span><span class="mini-label">累计正确率</span></div>
            <div><span class="mini-value">${state.wrong.length}</span><span class="mini-label">错题待练</span></div>
            <div><span class="mini-value">${state.streak || 0}</span><span class="mini-label">当前连对</span></div>
          </div>
        </aside>
      </section>

      <section class="ai-entry">
        <div class="ai-entry-orb" aria-hidden="true">✦</div>
        <div class="ai-entry-copy">
          <span class="eyebrow">NEW · AI ONLINE SEARCH</span>
          <h2>刷题之外，不会的还可以直接问。</h2>
          <p>直连 DeepSeek 官方 API：可调用 DeepSeek 联网搜索并给出引用来源，还会自动匹配本站题库里的相关题目。答题卡住、概念绕晕，就来搜一下。</p>
        </div>
        <div class="ai-entry-side">
          <span class="ai-entry-state ${aiReady ? 'on' : ''}"><span class="status-dot"></span>${aiReady ? 'AI 已配置' : '需配置 API Key'}</span>
          <button class="btn ai-entry-btn" type="button" data-action="go" data-view="ai">打开 AI 搜题 <span>→</span></button>
        </div>
      </section>

      <section class="section">
        <div class="section-heading">
          <div><span class="eyebrow">PRACTICE MODES</span><h2>今天想怎么刷？</h2></div>
          <button class="text-link" type="button" data-action="go" data-view="bank">查看全部题库 <span>→</span></button>
        </div>
        <div class="mode-grid">${modesHtml}</div>
      </section>

      <section class="section">
        <div class="section-heading">
          <div><span class="eyebrow">BY CHAPTER</span><h2>按章节，一块一块拿分</h2></div>
          <span class="heading-note">点击章节，直接开始专项练习</span>
        </div>
        <div class="category-grid">${catHtml}</div>
      </section>

      <section class="study-tip">
        <div class="tip-mark">✳</div>
        <div><strong>刷题顺序建议</strong><p>先做“随机 10 题”热手 → 按薄弱章节刷专项 → 错题本清一遍 → 用仿真卷练一次正式节奏。每题错了别只记答案，记下错因：概念没背、方向反了，还是公式不熟。</p></div>
      </section>
    `;
    updateChrome();
  }

  function escapeAttr(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  function categoryCardsHtml() {
    return CATEGORY_ORDER.map((cat, i) => {
      const qs = categoryQuestions(cat); const s = statsFor(qs);
      return `<button class="cat-card" type="button" data-action="start-cat" data-cat="${escapeAttr(cat)}">
        <div class="cat-top"><span class="cat-num">${pad(i + 1)}</span><span class="cat-count">${qs.length} 题</span></div>
        <div class="cat-name">${cat}</div>
        <div class="cat-desc">${CATEGORY_DESC[cat]}</div>
        <div class="cat-progress"><div class="mini-track"><span style="width:${s.progress}%"></span></div><span class="cat-pct">${s.answered}/${s.total}</span></div>
      </button>`;
    }).join('');
  }

  function renderBank() {
    const singles = typeQuestions('single'), judges = typeQuestions('judge');
    const subjective = QUESTIONS.filter(q => ['short', 'calc', 'essay'].includes(q.type));
    const subs = [
      { type: 'single', label: '选择题', count: singles.length, desc: TYPE_DESC.single, cls: 'type-single' },
      { type: 'judge', label: '判断题', count: judges.length, desc: TYPE_DESC.judge, cls: 'type-judge' },
      { type: 'subjective', label: '主观题', count: subjective.length, desc: '简答 · 计算 · 论述，逐题附参考答案与自评', cls: 'type-subjective' }
    ];
    app.innerHTML = `
      <header class="page-head">
        <span class="eyebrow">QUESTION BANK</span>
        <h1>题库</h1>
        <p>按题型刷，或直接进入一个章节。每一道题的答案与解析都在作答后出现。</p>
      </header>
      <section class="section">
        <div class="section-heading"><div><span class="eyebrow">BY TYPE</span><h2>按题型练</h2></div></div>
        <div class="type-row">${subs.map(t => `<button class="type-card ${t.cls}" type="button" data-action="start-type" data-type="${t.type}"><div class="type-head"><span class="type-big">${t.label}</span><span class="type-count">${t.count} 题</span></div><div class="type-desc">${t.desc}</div><div class="mode-arrow">开始刷 <span>→</span></div></button>`).join('')}</div>
      </section>
      <section class="section">
        <div class="section-heading"><div><span class="eyebrow">BY CHAPTER</span><h2>按章节练</h2></div><button class="text-link" type="button" data-action="start-all">全部 ${QUESTIONS.length} 题顺序刷 <span>→</span></button></div>
        <div class="category-grid">${categoryCardsHtml()}</div>
      </section>
      <section class="study-tip"><div class="tip-mark">i</div><div><strong>关于“国际资本流动”</strong><p>该章不在老师本次《考试要点》点名的清单里，但官方第七版教材与两套模拟题有涉及；题库单独标为拓展，时间够就刷，时间紧先保证其余九章。</p></div></section>
    `;
    updateChrome();
  }

  function renderWrong() {
    if (!state.wrong.length) {
      app.innerHTML = pageHead('MISTAKE BOOK', '错题本', '做错的题会自动收进来；之后答对，会自动移出。') + emptyState('还没有错题', '先去刷 10 道题吧。错题会自动出现在这里，不用手动抄。', 'start-random', '开始随机 10 题');
      updateChrome(); return;
    }
    const items = state.wrong.map(id => BY_ID.get(id)).filter(Boolean);
    app.innerHTML = `
      <header class="page-head page-head-row">
        <div><span class="eyebrow">MISTAKE BOOK</span><h1>错题本 <span class="count-pill">${items.length} 题</span></h1><p>错题不是收藏品：重练并答对后，它会自动移出。</p></div>
        <div class="head-actions"><button class="btn primary" type="button" data-action="start-wrong">重练全部错题 <span>→</span></button></div>
      </header>
      <div class="review-list">${items.map(reviewItemHtml).join('')}</div>
      <div class="bottom-actions"><button class="btn btn-ghost danger" type="button" data-action="clear-wrong">清空错题本</button></div>
    `;
    updateChrome();
  }

  function renderFavorites() {
    if (!state.favorites.length) {
      app.innerHTML = pageHead('BOOKMARKS', '收藏', '点题目右上角的星标，把值得回看的题留下来。') + emptyState('还没有收藏的题目', '刷题时点一下星标，难题、易错题都可以放在这里。', 'start-random', '开始随机 10 题');
      updateChrome(); return;
    }
    const items = state.favorites.map(id => BY_ID.get(id)).filter(Boolean);
    app.innerHTML = `
      <header class="page-head page-head-row">
        <div><span class="eyebrow">BOOKMARKS</span><h1>收藏 <span class="count-pill">${items.length} 题</span></h1><p>你标记的题目都在这里，可以随时重练。</p></div>
        <div class="head-actions"><button class="btn primary" type="button" data-action="start-fav">练收藏的题 <span>→</span></button></div>
      </header>
      <div class="review-list">${items.map(reviewItemHtml).join('')}</div>
    `;
    updateChrome();
  }

  function renderStats() {
    const s = overallStats();
    const catRows = CATEGORY_ORDER.map(c => ({ c, ...statsFor(categoryQuestions(c)) }));
    const typeRows = ['single', 'judge', 'short', 'calc', 'essay'].map(t => ({ t, ...statsFor(typeQuestions(t)) }));
    app.innerHTML = `
      <header class="page-head"><span class="eyebrow">LEARNING STATS</span><h1>学习统计</h1><p>只用肉眼盯住两个数：已练题的进度、错题有没有清零。</p></header>
      <div class="stat-grid">
        <div class="stat-card"><span class="stat-num">${s.answered}<small> / ${s.total}</small></span><span class="stat-label">已练题目</span></div>
        <div class="stat-card"><span class="stat-num">${s.attempts ? s.accuracy + '%' : '—'}</span><span class="stat-label">累计正确率</span></div>
        <div class="stat-card"><span class="stat-num">${state.streak || 0}</span><span class="stat-label">当前连对</span></div>
        <div class="stat-card"><span class="stat-num">${state.bestStreak || 0}</span><span class="stat-label">最高连对</span></div>
        <div class="stat-card"><span class="stat-num">${state.wrong.length}</span><span class="stat-label">错题待练</span></div>
      </div>
      <section class="section">
        <div class="section-heading"><div><span class="eyebrow">MASTERY BY CHAPTER</span><h2>模块掌握度</h2></div><span class="heading-note">已练 / 总题数 · 正确率</span></div>
        <div class="bar-list">${catRows.map(r => `<div class="bar-row"><div class="bar-label"><span>${r.c}</span><small>${r.answered}/${r.total} 题 · ${r.attempts ? r.accuracy + '%' : '未作答'}</small></div><div class="bar-track"><span style="width:${r.progress}%"></span></div></div>`).join('')}</div>
      </section>
      <section class="section">
        <div class="section-heading"><div><span class="eyebrow">BY TYPE</span><h2>题型进度</h2></div></div>
        <div class="bar-list">${typeRows.map(r => `<div class="bar-row"><div class="bar-label"><span>${TYPE_NAME[r.t]}</span><small>${r.answered}/${r.total} 题 · ${r.attempts ? r.accuracy + '%' : '未作答'}</small></div><div class="bar-track"><span style="width:${r.progress}%"></span></div></div>`).join('')}</div>
      </section>
      <div class="bottom-actions"><button class="btn btn-ghost danger" type="button" data-action="reset-all">重置全部学习记录</button></div>
    `;
    updateChrome();
  }

  function pageHead(eyebrow, title, desc) {
    return `<header class="page-head"><span class="eyebrow">${eyebrow}</span><h1>${title}</h1><p>${desc}</p></header>`;
  }
  function emptyState(title, desc, action, btnText) {
    return `<div class="empty-state"><div class="empty-mark">✦</div><h2>${title}</h2><p>${desc}</p><button class="btn primary" type="button" data-action="${action}">${btnText} <span>→</span></button></div>`;
  }

  function reviewItemHtml(q) {
    const preview = truncate(plain(q.stem), 86);
    return `<details class="review-item">
      <summary><span class="type-badge type-${q.type}">${TYPE_LABEL[q.type]}</span><span class="review-stem">${escapeAttr(preview)}</span><span class="review-cat">${escapeAttr(q.category)}</span><span class="chev">⌄</span></summary>
      <div class="review-body">
        <div class="review-question">${q.stem}</div>
        ${q.type === 'single' ? `<div class="review-options">${q.options.map((o, i) => `<div class="review-option ${i === q.answer ? 'is-answer' : ''}"><span>${String.fromCharCode(65 + i)}</span>${o}</div>`).join('')}</div>` : ''}
        ${q.type === 'judge' ? `<div class="ans-line"><span class="ans-label">正确答案</span><b>${answerText(q)}</b></div>` : ''}
        ${reviewAnswerHtml(q)}
        <div class="review-actions"><button class="btn btn-sm primary" type="button" data-action="practice-one" data-id="${q.id}">练这题</button><button class="btn btn-sm btn-ghost" type="button" data-action="star" data-id="${q.id}">${state.favorites.includes(q.id) ? '★ 已收藏' : '☆ 收藏'}</button>${state.wrong.includes(q.id) ? `<button class="btn btn-sm btn-ghost" type="button" data-action="remove-wrong" data-id="${q.id}">移出错题本</button>` : ''}</div>
      </div>
    </details>`;
  }
  function reviewAnswerHtml(q) {
    if (q.type === 'single' || q.type === 'judge') {
      return `<div class="explanation"><div class="exp-label">解析</div>${q.explanation}</div>`;
    }
    return `<div class="reference"><div class="ref-label">参考答案</div>${q.reference}</div>`;
  }

  /* ---------- quiz rendering ---------- */
  function typeBadge(q) { return `<span class="type-badge type-${q.type}">${TYPE_LABEL[q.type]}</span>`; }

  function renderQuiz() {
    if (!session) { currentView = 'home'; renderHome(); return; }
    if (session.finished) { renderSummary(); return; }
    const q = currentQ(); const n = session.ids.length; const p = session.index + 1;
    const ans = session.answers[q.id];
    const answeredCount = Object.keys(session.answers).length;
    const isObj = q.type === 'single' || q.type === 'judge';
    const isLast = p === n;
    const hint = q.type === 'single' ? 'A B C D 选择' : q.type === 'judge' ? '1 正确 · 2 错误' : '读完参考答案后，给自己一个诚实的自评';
    let rightHint;
    if (isObj) rightHint = ans ? 'Enter 下一题' : (q.type === 'single' ? '也可点“不会，看解析”' : '也可点“不会，看解析”');
    else rightHint = ans ? (ans.correct === null ? '先自评，再按 Enter' : 'Enter 下一题') : '先写下自己的答案要点';
    app.innerHTML = `
      <section class="quiz-page">
        <div class="quiz-top">
          <button class="back-link" type="button" data-action="go" data-view="home">← 返回首页</button>
          <div class="quiz-title">${escapeAttr(session.title)}</div>
          <div class="quiz-counter"><b>${pad(p)}</b><span>/ ${pad(n)}</span></div>
        </div>
        <div class="progress-line" aria-label="本轮进度"><span style="width:${p / n * 100}%"></span></div>
        <div class="quiz-subline"><span>已答 ${answeredCount} 题</span><span class="sep">·</span><span>${isObj ? '即时判分' : '先想后看参考答案'}</span></div>

        <article class="question-card">
          <div class="question-head">
            <div class="question-tags">${typeBadge(q)}<span class="cat-tag">${escapeAttr(q.category)}</span></div>
            <button class="star-btn ${state.favorites.includes(q.id) ? 'on' : ''}" type="button" data-action="star" data-id="${q.id}" aria-label="收藏题目" title="收藏 / 取消收藏">${state.favorites.includes(q.id) ? '★' : '☆'}</button>
          </div>
          ${q.title ? `<div class="calc-title">${escapeHtml(q.title)}</div>` : ''}
          <div class="question-stem">${q.stem}</div>
          ${renderAnswerArea(q, ans)}
          <div class="quiz-actions">
            <button class="btn btn-ghost" type="button" data-action="prev" ${p === 1 ? 'disabled' : ''}>← 上一题</button>
            <button class="btn primary btn-next" type="button" data-action="next">${isLast ? '查看本轮结果' : '下一题'} <span class="btn-arrow">→</span></button>
          </div>
        </article>
        <div class="kbd-hint"><span class="kbd">${isObj ? hint : '✎ 主观题'}</span><span>${rightHint}</span></div>
      </section>
    `;
    updateChrome();
  }

  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  function renderAnswerArea(q, ans) {
    if (q.type === 'single') {
      const answered = !!ans;
      const opts = q.options.map((o, i) => {
        let cls = '';
        let mark = '';
        if (answered) {
          if (i === q.answer) { cls = 'is-correct'; mark = '✓'; }
          else if (ans.selected === i) { cls = 'is-wrong'; mark = '×'; }
          else cls = 'is-dim';
        }
        return `<button class="option-btn ${cls}" type="button" data-action="choose" data-index="${i}" ${answered ? 'disabled' : ''}>
          <span class="option-letter">${String.fromCharCode(65 + i)}</span><span class="option-text">${o}</span>${mark ? `<span class="option-mark">${mark}</span>` : ''}
        </button>`;
      }).join('');
      const feedback = answered ? (ans.gaveUp ? giveUpFeedback(q) : objectiveFeedback(q, ans)) : `<div class="answer-actions"><button class="text-btn" type="button" data-action="give-up">不会，直接看解析</button></div>`;
      return `<div class="options" role="group" aria-label="选项">${opts}</div>${feedback}`;
    }
    if (q.type === 'judge') {
      const answered = !!ans;
      const correctVal = q.answer;
      const valueHtml = (val, label, icon) => {
        let cls = '';
        if (answered) {
          if (val === correctVal) cls = 'is-correct';
          else if (ans.selected === val) cls = 'is-wrong';
          else cls = 'is-dim';
        }
        return `<button class="option-btn judge-btn ${cls}" type="button" data-action="judge" data-value="${val}" ${answered ? 'disabled' : ''}><span class="judge-icon">${icon}</span><span class="option-text">${label}</span></button>`;
      };
      const feedback = answered ? (ans.gaveUp ? giveUpFeedback(q) : objectiveFeedback(q, ans)) : `<div class="answer-actions"><button class="text-btn" type="button" data-action="give-up">不会，直接看解析</button></div>`;
      return `<div class="options judge-options" role="group" aria-label="判断">${valueHtml(true, '正确', '✓')}${valueHtml(false, '错误', '×')}</div>${feedback}`;
    }
    // subjective
    const ans2 = session.answers[q.id];
    if (!ans2 || !ans2.revealed) {
      return `<div class="subjective-preface"><span class="preface-mark">✎</span><div><strong>先自己作答</strong><p>在纸上写下关键词或答题框架，再查看参考答案。看完后按“会 / 还不会”自评，系统会自动安排错题。</p></div></div>
      <div class="answer-actions"><button class="btn primary" type="button" data-action="reveal">查看参考答案</button><span class="muted-hint">${q.type === 'calc' ? '建议先完成计算再对答案' : '建议先分点写 3–5 条要点'}</span></div>`;
    }
    return `<div class="reference-feedback">
      <div class="ref-head"><span class="ref-pill">参考答案</span><span class="muted-hint">${q.type === 'calc' ? '计算步骤与结果' : q.type === 'essay' ? '评分要点与答题结构' : '按要点自评'}</span></div>
      <div class="reference">${q.reference}</div>
      <div class="self-eval">
        <span class="self-eval-label">${ans2.correct === true ? '已标记：掌握' : ans2.correct === false ? '已标记：还需要练' : '看完了，给自己评个分：'}</span>
        ${ans2.correct === null || typeof ans2.correct === 'boolean' && ans2.correct === null ? `<button class="btn btn-sm good-btn" type="button" data-action="self-eval" data-value="mastered">✓ 掌握了</button><button class="btn btn-sm bad-btn" type="button" data-action="self-eval" data-value="again">再练一次</button>` : ''}
      </div>
    </div>`;
  }

  function objectiveFeedback(q, ans) {
    const ok = ans.correct;
    const correctText = answerText(q);
    let your = '';
    if (!ans.gaveUp && ans.selected !== null && ans.selected !== undefined) {
      your = q.type === 'single' ? `${String.fromCharCode(65 + ans.selected)}. ${q.options[ans.selected]}` : answerText({ ...q, answer: ans.selected });
    }
    return `<section class="feedback ${ok ? 'good' : 'bad'}" aria-live="polite">
      <div class="feedback-head"><div class="feedback-icon">${ok ? '✓' : '×'}</div><div><div class="feedback-title">${ok ? '回答正确' : '答错了'}</div><div class="feedback-sub">${ok ? '手感在线，继续保持。' : (ans.gaveUp ? '这道题先记下来，下一轮重练。' : '错误是最值钱的复习线索，把解析看完。')}</div></div></div>
      <div class="ans-line"><span class="ans-label">正确答案</span><b>${correctText}</b></div>
      ${!ok && your ? `<div class="ans-line your-line"><span class="ans-label">你的选择</span><span>${your}</span></div>` : ''}
      <div class="explanation"><div class="exp-label">解析</div>${q.explanation}</div>
    </section>`;
  }

  function giveUpFeedback(q) {
    return `<section class="feedback bad" aria-live="polite">
      <div class="feedback-head"><div class="feedback-icon">×</div><div><div class="feedback-title">不会没关系，现在把它学会</div><div class="feedback-sub">已自动收入错题本，下一轮会再遇见。</div></div></div>
      <div class="ans-line"><span class="ans-label">正确答案</span><b>${answerText(q)}</b></div>
      <div class="explanation"><div class="exp-label">解析</div>${q.explanation}</div>
    </section>`;
  }

  function renderSummary() {
    const entries = Object.entries(session.answers).filter(([, a]) => typeof a.correct === 'boolean');
    const correct = entries.filter(([, a]) => a.correct).length;
    const answered = entries.length;
    const total = session.ids.length;
    const wrongIds = entries.filter(([id, a]) => !a.correct && BY_ID.has(id)).map(([id]) => id);
    const skipped = total - answered;
    const score = pct(correct, answered);
    let comment = score >= 80 ? '这一组很稳，继续保持。' : score >= 60 ? '基础有了，错题再清一遍。' : '错题就是今天的复习清单。';
    if (!answered) comment = '这一轮没有作答。下一轮先选/先想，再对答案。';
    app.innerHTML = `
      <section class="quiz-page summary-page">
        <div class="summary-card">
          <span class="eyebrow">SESSION COMPLETE</span>
          <h1>${answered ? (score >= 80 ? '漂亮，手感对了。' : '这一轮，查出了漏洞。') : '这一轮先热热身。'}</h1>
          <p class="summary-desc">${comment}</p>
          <div class="summary-ring" style="--p:${score}"><div class="ring-inner"><strong>${score}%</strong><span>正确率</span></div></div>
          <div class="summary-stats">
            <div><b>${correct}</b><span>答对</span></div>
            <div><b>${answered - correct}</b><span>答错</span></div>
            <div><b>${skipped}</b><span>未答</span></div>
            <div><b>${total}</b><span>本轮题量</span></div>
          </div>
          <div class="summary-actions">
            ${wrongIds.length ? `<button class="btn primary" type="button" data-action="retry-session-wrong">重练本轮错题（${wrongIds.length}）</button>` : ''}
            <button class="btn btn-ghost" type="button" data-action="go" data-view="home">返回首页</button>
            <button class="btn btn-ghost" type="button" data-action="start-random">再来一组随机 10 题</button>
          </div>
          <p class="summary-note">错题已自动进入“错题本”；之后答对会自动移出。</p>
        </div>
      </section>`;
    updateChrome();
  }

  /* ---------- AI search: local bank matching ---------- */
  let aiSearchIndex = null;
  function aiBuildIndex() {
    if (aiSearchIndex) return aiSearchIndex;
    aiSearchIndex = QUESTIONS.map(q => {
      let extra = '';
      if (q.type === 'single') extra = q.options.join(' ') + ' ' + q.explanation;
      else if (q.type === 'judge') extra = q.explanation;
      else extra = q.reference;
      return { q, text: (q.category + ' ' + plain(q.stem + ' ' + extra)).toLowerCase() };
    });
    return aiSearchIndex;
  }
  function aiLocalMatches(query) {
    const lower = String(query || '').toLowerCase().trim();
    if (!lower) return [];
    const ascii = [...new Set(lower.match(/[a-z0-9][a-z0-9+._-]{1,}/g) || [])].filter(t => t.length >= 2);
    const zh = lower.replace(/[^\u4e00-\u9fff]/g, '');
    const stop = new Set(['什么', '怎么', '如何', '为什', '么区', '一下', '可以', '请问', '帮我', '解释', '区别', '联系', '的是', '有哪', '哪些', '这个', '那个', '以及', '关于', '意思', '详细', '说说', '讲讲', '国际', '际金', '金融', '有什', '么特', '特点', '怎么', '么判', '如何', '区别']);
    const grams = [];
    for (let i = 0; i < zh.length - 1; i++) {
      const g = zh.slice(i, i + 2);
      if (!stop.has(g)) grams.push(g);
    }
    const uniqueGrams = [...new Set(grams)];
    if (!ascii.length && !uniqueGrams.length) return [];
    return aiBuildIndex().map(({ q, text: hay }) => {
      let score = 0;
      ascii.forEach(t => { if (hay.includes(t)) score += t.length >= 3 ? 4 : 2; });
      uniqueGrams.forEach(g => { if (hay.includes(g)) score += 1; });
      if (lower.length >= 2 && hay.includes(lower)) score += 3;
      if (lower.includes(q.category.toLowerCase())) score += 2;
      return { q, score };
    }).filter(x => x.score >= 2).sort((a, b) => b.score - a.score || a.q.id.localeCompare(b.q.id)).slice(0, 3).map(x => x.q);
  }
  function aiContext(matches) {
    if (!matches || !matches.length) return '';
    return matches.map((q, i) => {
      const stem = truncate(plain(q.stem), 320);
      if (q.type === 'single' || q.type === 'judge') {
        return `【本站题库参考 ${i + 1}】${TYPE_LABEL[q.type]}｜${q.category}\n题目：${stem}\n答案：${answerText(q)}\n解析：${truncate(plain(q.explanation), 520)}`;
      }
      return `【本站题库参考 ${i + 1}】${TYPE_LABEL[q.type]}｜${q.category}\n题目：${stem}\n参考答案：${truncate(plain(q.reference), 900)}`;
    }).join('\n\n');
  }

  /* ---------- AI search: safe Markdown renderer ---------- */
  function aiInline(text) {
    let s = String(text == null ? '' : text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
    const codes = [];
    s = s.replace(/`([^`\n]+)`/g, (m, c) => '\uE000C' + (codes.push(c) - 1) + '\uE001');
    s = s.replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (m, label, url) => `<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    s = s.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
    s = s.replace(/\uE000C(\d+)\uE001/g, (m, i) => `<code>${codes[Number(i)]}</code>`);
    return s;
  }
  function renderAiMarkdownBlocks(text) {
    const lines = String(text || '').replace(/\r/g, '').split('\n');
    let html = '';
    let i = 0;
    const para = [];
    const flush = () => { if (para.length) { html += '<p>' + para.map(aiInline).join('<br>') + '</p>'; para.length = 0; } };
    const parseRow = (line) => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
    const isTableSep = (line) => {
      const s = line.trim();
      if (!s.includes('|') || !s.includes('-')) return false;
      const cells = s.split('|').map(c => c.trim()).filter(Boolean);
      return cells.length > 0 && cells.every(c => /^:?-{2,}:?$/.test(c));
    };
    while (i < lines.length) {
      const line = lines[i];
      if (!line.trim()) { flush(); i++; continue; }
      let m = line.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*#*\s*$/);
      if (m) {
        flush();
        const lvl = Math.min(4, Math.max(2, m[1].length + 1));
        html += `<h${lvl}>${aiInline(m[2])}</h${lvl}>`;
        i++; continue;
      }
      if (/^\s*(-{3,}|\*{3,}|_{3,})\s*$/.test(line)) { flush(); html += '<hr>'; i++; continue; }
      if (line.includes('|') && i + 1 < lines.length && isTableSep(lines[i + 1])) {
        flush();
        const header = parseRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].includes('|') && lines[i].trim()) { rows.push(parseRow(lines[i])); i++; }
        html += '<div class="ai-table-wrap"><table><thead><tr>' + header.map(c => `<th>${aiInline(c)}</th>`).join('') + '</tr></thead><tbody>' +
          rows.map(r => '<tr>' + r.map(c => `<td>${aiInline(c)}</td>`).join('') + '</tr>').join('') + '</tbody></table></div>';
        continue;
      }
      if (/^\s*[-*+]\s+/.test(line)) {
        flush();
        const items = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) { items.push(lines[i].replace(/^\s*[-*+]\s+/, '')); i++; }
        html += '<ul>' + items.map(x => `<li>${aiInline(x)}</li>`).join('') + '</ul>';
        continue;
      }
      if (/^\s*\d+\s*[.、)]\s*/.test(line)) {
        flush();
        const items = [];
        while (i < lines.length && /^\s*\d+\s*[.、)]\s*/.test(lines[i])) { items.push(lines[i].replace(/^\s*\d+\s*[.、)]\s*/, '')); i++; }
        html += '<ol>' + items.map(x => `<li>${aiInline(x)}</li>`).join('') + '</ol>';
        continue;
      }
      if (/^\s*>\s?/.test(line)) {
        flush();
        const parts = [];
        while (i < lines.length && /^\s*>\s?/.test(lines[i])) { parts.push(lines[i].replace(/^\s*>\s?/, '')); i++; }
        html += '<blockquote>' + parts.map(aiInline).join('<br>') + '</blockquote>';
        continue;
      }
      para.push(line.trim());
      i++;
    }
    flush();
    return html;
  }
  function renderAiMarkdown(md) {
    const text = String(md || '').replace(/\r\n?/g, '\n').trim();
    if (!text) return '';
    const parts = text.split(/```/);
    let html = '';
    for (let i = 0; i < parts.length; i++) {
      if (i % 2 === 1) {
        const raw = parts[i].replace(/^[A-Za-z0-9_+-]*\n/, '').replace(/\n+$/, '');
        html += '<pre class="ai-code"><code>' + escapeHtml(raw) + '</code></pre>';
      } else {
        html += renderAiMarkdownBlocks(parts[i]);
      }
    }
    return html;
  }

  /* ---------- AI search: DeepSeek official API (direct from browser) ---------- */
  function aiModelSupportsWeb(model) { return model === 'deepseek-flash'; }
  function aiErrorWithStatus(status, detail) {
    const err = new Error(detail || 'AI request failed');
    err.aiStatus = status;
    return err;
  }
  function aiFriendlyHttpError(status, msg) {
    if (status === 401 || status === 403) return 'DeepSeek API Key 无效或没有权限（' + status + '）。请打开“设置”检查 DeepSeek Key 是否填写正确。';
    if (status === 402) return 'DeepSeek 账户余额不足（402）。请到 DeepSeek 平台充值或换一个有可用余额的 Key。';
    if (status === 400 || status === 422) return 'DeepSeek 请求参数有误（' + status + '）：' + truncate(msg || '请检查模型和联网搜索设置后重试。', 180);
    if (status === 404) return 'DeepSeek 接口或模型不存在（404）。请到“设置”重新选择官方模型（默认 ' + AI_DEFAULT_MODEL + '）。';
    if (status === 429) return 'DeepSeek 请求太频繁或达到并发限制（429）。稍等片刻再试。';
    if (status >= 500) return 'DeepSeek 服务暂时不可用（' + status + '），请稍后重试。';
    return 'DeepSeek API 请求失败（' + (status || '未知') + '）：' + truncate(msg || '请检查网络后重试。', 180);
  }
  function aiExtractCitations(message) {
    const out = [];
    const seen = new Set();
    const arr = Array.isArray(message && message.annotations) ? message.annotations : [];
    for (const a of arr) {
      const c = (a && a.url_citation) || a || {};
      const url = c.url || (a && a.url) || '';
      if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
      seen.add(url);
      let title = String(c.title || (a && a.title) || '').trim();
      if (!title) { try { title = new URL(url).hostname.replace(/^www\./, ''); } catch (e) { title = '参考网页'; } }
      out.push({ url, title });
      if (out.length >= 12) break;
    }
    return out;
  }
  function aiHost(url) { try { return new URL(url).hostname.replace(/^www\./, ''); } catch (e) { return ''; } }
  function aiSearchSystemPrompt(matches, webOn) {
    return [
      '你是“国际金融·全考点刷题室”的 AI 学习助手，服务对象是准备期末考试的国际金融初学者。',
      '请用简体中文回答。优先按“结论 → 定义、机制或步骤 → 对比/易错点 → 考试作答要点”的结构，讲清楚但不要空泛。',
      '涉及计算时写出公式与关键步骤，尽量使用普通文本或简单 Markdown，避免复杂的 LaTeX 源码。',
      webOn
        ? '本次已启用 DeepSeek 官方联网搜索工具：请优先采用工具返回的权威、可靠来源；只能引用检索结果里真实出现的 URL，绝对不要编造来源或链接。'
        : '本次未启用联网搜索：请基于已有知识回答；如果问题依赖最新的政策、数据或新闻，请明确提醒可能需要开启联网搜索并核对最新资料。',
      '网络资料若与老师课件、主流教材口径不同，要明确提醒以老师和课程教材为准。',
      '以下是从本站 102 题题库中检索到的相关题目，只用于对齐课程口径；不相关就忽略，不要生硬复述：',
      aiContext(matches) || '（本题库无高相关匹配，可直接回答。）'
    ].join('\n\n');
  }
  async function runAiSearch(rawQuery) {
    const q = String(rawQuery || '').trim();
    if (!q) { toast('先输入一个国际金融问题'); const inp = document.getElementById('ai-query'); if (inp) inp.focus(); return; }
    if (aiBusy) { toast('上一个问题还在搜索中，请稍等'); return; }
    aiLastQuery = q;
    const matches = aiLocalMatches(q);
    const supportsWeb = aiModelSupportsWeb(aiConfig.model);
    const webOn = !!aiConfig.web && supportsWeb;
    if (!aiConfig.apiKey) {
      aiResult = { query: q, answer: '', citations: [], matches, web: webOn, model: aiConfig.model, failed: true };
      aiError = '还没配置 DeepSeek API Key。请点“设置”填入 Key；下方已先为你找出题库里相关的题目。';
      pendingAiQuery = q;
      if (currentView === 'ai') renderAI();
      openAiSettings();
      return;
    }
    pendingAiQuery = '';
    aiBusy = true; aiError = '';
    aiResult = { query: q, answer: '', citations: [], matches, web: webOn, model: aiConfig.model, loading: true, failed: false };
    if (currentView === 'ai') renderAI();
    const ac = new AbortController();
    aiAbort = ac;
    const payload = {
      model: aiConfig.model,
      thinking: { type: 'disabled' },
      stream: false,
      messages: [
        { role: 'system', content: aiSearchSystemPrompt(matches, webOn) },
        { role: 'user', content: q }
      ]
    };
    if (webOn) payload.tools = [{ type: 'deepseek_web_search' }];
    try {
      const headers = { 'Content-Type': 'application/json', 'Accept': 'application/json', 'Authorization': 'Bearer ' + aiConfig.apiKey };
      const resp = await fetch(AI_ENDPOINT, { method: 'POST', headers, body: JSON.stringify(payload), signal: ac.signal });
      const raw = await resp.text();
      let data = null;
      try { data = JSON.parse(raw); } catch (e) { /* non-JSON error body */ }
      if (!resp.ok) {
        const detail = (data && data.error && (data.error.message || data.error)) || raw.slice(0, 200) || resp.statusText || '';
        throw aiErrorWithStatus(resp.status, aiFriendlyHttpError(resp.status, typeof detail === 'string' ? detail : JSON.stringify(detail)));
      }
      if (!data) throw new Error('AI 返回的不是有效 JSON，请稍后重试或换一个模型。');
      if (data.error) {
        const errDetail = data.error.message || data.error;
        throw new Error('DeepSeek API 返回错误：' + truncate(typeof errDetail === 'string' ? errDetail : JSON.stringify(errDetail), 180));
      }
      const message = data.choices && data.choices[0] && data.choices[0].message;
      let answer = message && typeof message.content === 'string' ? message.content : '';
      answer = answer.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
      if (!answer && data.choices && data.choices[0] && data.choices[0].finish_reason === 'content_filter') throw new Error('DeepSeek 内容审核未通过，换一种更具体的提问方式再试。');
      if (!answer) throw new Error('AI 没有返回正文。可能是模型暂时不可用或输出被截断，请重试或换一个模型。');
      aiResult = {
        query: q, answer, citations: aiExtractCitations(message), matches,
        web: webOn, model: data.model || aiConfig.model, usage: data.usage || null, loading: false, failed: false
      };
      aiError = '';
      rememberAiQuery(q);
      try { window.Classroom?.onAiSuccess?.(q); } catch (e) { /* telemetry hook is optional */ }
    } catch (err) {
      if (err && err.name === 'AbortError') {
        aiError = '已停止本次搜索。';
      } else if (err && err.aiStatus) {
        aiError = err.message;
      } else if (err instanceof TypeError) {
        aiError = '请求没有发出去：可能是网络不可用或浏览器插件拦截了 api.deepseek.com。请检查网络后重试。';
      } else {
        aiError = (err && err.message) ? err.message : '搜索失败，请稍后重试。';
      }
      aiResult = { query: q, answer: '', citations: [], matches, web: webOn, model: aiConfig.model, loading: false, failed: true };
    } finally {
      aiBusy = false; aiAbort = null;
      if (currentView === 'ai') renderAI();
    }
  }

  /* ---------- AI search: views ---------- */
  function aiMatchesHtml(matches) {
    if (!matches || !matches.length) return '';
    return `<section class="ai-local">
      <div class="ai-local-head"><div><span class="eyebrow">FROM QUESTION BANK</span><h2>题库里相关的题</h2></div><span class="heading-note">先看看，是不是你要找的题</span></div>
      <div class="ai-match-list">${matches.map(q => `<button class="ai-match" type="button" data-action="ai-practice" data-id="${q.id}">
        <span class="type-badge type-${q.type}">${TYPE_LABEL[q.type]}</span>
        <span class="ai-match-main"><span class="ai-match-stem">${escapeHtml(truncate(plain(q.stem), 88))}</span><span class="ai-match-meta">${escapeAttr(q.category)}</span></span>
        <span class="ai-match-go">练这题 →</span>
      </button>`).join('')}</div>
    </section>`;
  }
  function aiSourcesHtml(citations) {
    if (!citations || !citations.length) return '';
    return `<div class="ai-sources">
      <div class="ai-sources-head"><h3>参考来源</h3><span>${citations.length} 条网页链接</span></div>
      <div class="ai-source-grid">${citations.map((c, i) => `<a class="ai-source" href="${escapeAttr(c.url)}" target="_blank" rel="noopener noreferrer">
        <span class="ai-source-num">${pad(i + 1)}</span>
        <span class="ai-source-text"><strong>${escapeHtml(c.title)}</strong><small>${escapeHtml(aiHost(c.url))}</small></span>
        <span class="ai-source-arrow" aria-hidden="true">↗</span>
      </a>`).join('')}</div>
    </div>`;
  }
  function renderAI() {
    const hasKey = !!aiConfig.apiKey;
    const supportsWeb = aiModelSupportsWeb(aiConfig.model);
    const webOn = !!aiConfig.web && supportsWeb;
    const r = aiResult;
    const busy = aiBusy;
    const matches = r && r.matches ? r.matches : [];
    const suggestHtml = AI_SUGGESTIONS.map(q => `<button class="ai-chip" type="button" data-action="ai-ask" data-q="${escapeAttr(q)}">${escapeHtml(q)}</button>`).join('');
    const recentHtml = aiRecent.length ? `<div class="ai-chips ai-recent-row"><span class="ai-chip-label">最近</span>${aiRecent.map(q => `<button class="ai-chip ai-chip-recent" type="button" data-action="ai-ask" data-q="${escapeAttr(q)}">${escapeHtml(truncate(q, 38))}</button>`).join('')}</div>` : '';
    let resultHtml = '';
    if (busy) {
      resultHtml = `<section class="ai-answer-card ai-loading" aria-live="polite">
        <div class="ai-loading-kicker"><span class="ai-loading-star">✦</span> AI 正在思考…</div>
        <h2>${r && r.web ? '正在联网搜索并整理答案…' : '正在请 DeepSeek 整理答案…'}</h2>
        <p>${r && r.web ? 'DeepSeek 官方联网搜索会先检索网页资料，再结合金融学概念给出带来源的解释。通常需要几秒到十几秒。' : '将直接由 DeepSeek 根据已有知识作答。若问题依赖最新信息，可在设置中选择 deepseek-flash 并开启联网搜索。'}</p>
        <div class="ai-skeleton" style="width:94%"></div><div class="ai-skeleton" style="width:86%"></div><div class="ai-skeleton" style="width:72%"></div>
      </section>`;
    } else if (aiError) {
      resultHtml = `<section class="ai-error-card" aria-live="polite">
        <div class="ai-error-icon">!</div>
        <div class="ai-error-body"><h2>这次没有搜到答案</h2><p>${escapeHtml(aiError)}</p>
          <div class="ai-error-actions">${!hasKey ? `<button class="btn primary btn-sm" type="button" data-action="ai-settings">去配置 DeepSeek Key</button>` : ''}<button class="btn btn-ghost btn-sm" type="button" data-action="ai-settings">检查设置</button><button class="btn btn-ghost btn-sm" type="button" data-action="ai-retry">重试</button></div>
        </div>
      </section>`;
    } else if (r && r.answer) {
      const tokens = r.usage && Number.isFinite(Number(r.usage.total_tokens)) ? Number(r.usage.total_tokens) : null;
      const cost = r.usage && Number.isFinite(Number(r.usage.cost)) ? Number(r.usage.cost) : null;
      const usageText = tokens !== null ? ` · ${tokens} tokens` : '';
      const costText = cost !== null && cost > 0 ? ` · 约 $${cost.toFixed(4)}` : '';
      resultHtml = `<section class="ai-answer-card" aria-live="polite">
        <div class="ai-answer-head">
          <div><span class="eyebrow">AI ANSWER · ${r.web ? 'WEB GROUNDED' : 'MODEL KNOWLEDGE'}</span><h2>${escapeHtml(truncate(r.query, 110))}</h2></div>
          <button class="ai-copy-btn" type="button" data-action="ai-copy" title="复制回答正文">复制回答</button>
        </div>
        <div class="ai-answer-body">${renderAiMarkdown(r.answer)}</div>
        ${aiSourcesHtml(r.citations)}
        ${r.web && (!r.citations || !r.citations.length) ? '<div class="ai-no-sources">本次响应没有附带可列出的引用来源。若涉及最新信息或政策，请谨慎核对；也可以换一个模型或重试。</div>' : ''}
        <div class="ai-answer-foot"><span>${r.web ? '联网搜索已开启' : '未联网 · 仅模型知识'} · <code>${escapeHtml(r.model || '')}</code>${usageText}${costText}</span><span class="ai-disclaimer">AI 生成内容可能有误，请与课件、教材核对。</span></div>
      </section>`;
    } else {
      resultHtml = `<section class="ai-guide">
        <div class="ai-guide-item"><span class="ai-guide-num">01</span><h3>配好 DeepSeek Key</h3><p>点右上角“设置”，填入你的 DeepSeek API Key。不勾选记住时，密钥只在当前标签页有效。</p></div>
        <div class="ai-guide-item"><span class="ai-guide-num">02</span><h3>直接提问</h3><p>概念、对比、计算步骤都可以问。使用 deepseek-flash 时，“联网搜索”会调用 DeepSeek 官方搜索并给出来源；模型调用由你的 DeepSeek 账户计费。</p></div>
        <div class="ai-guide-item"><span class="ai-guide-num">03</span><h3>回题库验证</h3><p>提问后会先匹配题库里的相关题。点开练一练，做对了才算真的掌握。</p></div>
      </section>`;
    }
    app.innerHTML = `
      <section class="ai-page">
        <header class="ai-hero">
          <div class="ai-hero-copy">
            <div class="ai-kicker"><span aria-hidden="true">✦</span> AI SEARCH · POWERED BY DEEPSEEK</div>
            <h1>卡住了？<br><em>直接问。</em></h1>
            <p>先用本站 102 题匹配相关题，再让 DeepSeek <strong>联网查资料</strong>、给出来源和解释。定义绕晕、机制打架、计算不会下笔，都可以随时问。</p>
          </div>
          <aside class="ai-status ${hasKey ? 'ready' : 'empty'}">
            <span class="ai-orb" aria-hidden="true">✦</span>
            <div class="ai-status-text"><strong>${hasKey ? 'DeepSeek 已配置' : '尚未配置 DeepSeek Key'}</strong><span id="ai-status-detail">${hasKey ? escapeHtml(aiConfig.model) + ' · ' + (webOn ? '官方联网搜索已开启' : '仅模型知识') : '填入 DeepSeek API Key 后即可提问'}</span></div>
            <button class="btn btn-sm ${hasKey ? 'btn-ghost-light' : 'btn-gold'}" type="button" data-action="ai-settings">${hasKey ? '设置' : '配置 Key'}</button>
          </aside>
        </header>

        <div class="ai-search-card">
          <form id="ai-form" class="ai-form" autocomplete="off">
            <label class="ai-sr-only" for="ai-query">输入你的国际金融问题</label>
            <textarea id="ai-query" rows="2" maxlength="2000" placeholder="输入问题，例如：升贴水怎么判断？BSI 和 LSI 有什么区别？">${escapeHtml(aiLastQuery)}</textarea>
            <div class="ai-form-controls">
              <label class="ai-web-toggle" title="${supportsWeb ? '使用 DeepSeek 官方联网搜索，由模型自行判断是否需要搜索' : 'DeepSeek V4 Pro 不支持 DeepSeek 官方联网搜索，请改用 deepseek-flash'}"><input type="checkbox" id="ai-web-toggle" ${webOn ? 'checked' : ''} ${supportsWeb ? '' : 'disabled'}><span class="toggle-ui" aria-hidden="true"></span><span>联网搜索${supportsWeb ? '' : '（仅 Flash）'} </span></label>
              <span class="ai-hint">Ctrl / ⌘ + Enter 发送</span>
              ${busy ? `<button class="btn primary ai-submit" type="button" disabled><span class="spinner"></span>搜索中…</button><button class="btn btn-ghost ai-stop" type="button" data-action="ai-stop">停止</button>` : `<button class="btn primary ai-submit" type="submit">AI 搜索 <span class="btn-arrow">→</span></button>`}
            </div>
          </form>
          <div class="ai-chips"><span class="ai-chip-label">可以这样问</span>${suggestHtml}</div>
          ${recentHtml}
          <p class="ai-caveat">AI 回答可能出错或过时；考试请以老师课件、教材和已校对内容为准。模型调用由你的 DeepSeek 账户计费；使用 deepseek-flash 时可开启官方联网搜索。</p>
        </div>
        ${aiMatchesHtml(matches)}
        ${resultHtml}
      </section>`;
    updateChrome();
  }

  /* ---------- AI search: settings modal ---------- */
  function aiSetModalStatus(text, kind) {
    const el = document.getElementById('ai-test-status');
    if (el) { el.textContent = text; el.className = 'ai-test-status ' + (kind || ''); }
  }
  function openAiSettings() {
    const root = document.getElementById('ai-modal-root');
    if (!root) return;
    const hasKey = !!aiConfig.apiKey;
    root.innerHTML = `<div class="ai-modal-wrap">
      <div class="ai-modal-backdrop" data-action="ai-close-settings"></div>
      <div class="ai-modal" role="dialog" aria-modal="true" aria-labelledby="ai-settings-title">
        <div class="ai-modal-head">
          <div><span class="eyebrow">AI SETTINGS</span><h2 id="ai-settings-title">AI 搜索设置</h2></div>
          <button class="ai-modal-close" type="button" data-action="ai-close-settings" aria-label="关闭设置">×</button>
        </div>
        <form id="ai-settings-form" autocomplete="off">
          <div class="ai-field">
            <label for="ai-key-input">DeepSeek API Key</label>
            <div class="ai-key-row"><input class="ai-input" id="ai-key-input" type="password" autocomplete="off" spellcheck="false" placeholder="${hasKey ? '已保存（留空则不修改）' : 'sk-…'}"><button class="btn btn-sm btn-ghost" type="button" data-action="ai-toggle-key">显示</button></div>
            <p class="ai-field-help">还没有 Key？<a href="https://platform.deepseek.com/api_keys" target="_blank" rel="noopener noreferrer">去 DeepSeek 开放平台创建 ↗</a>。Key 只保存在当前浏览器，不会上传到本站或写进 GitHub；浏览器会直接请求 <code>api.deepseek.com</code>，不经过 OpenRouter。</p>
          </div>
          <label class="ai-check"><input type="checkbox" id="ai-remember-input" ${aiConfig.remember ? 'checked' : ''}><span><strong>在此浏览器记住 Key</strong><br>不勾选：只保存到当前标签页，关闭后需重新输入。公共电脑建议不勾选。</span></label>
          <div class="ai-field ai-field-top">
            <label for="ai-model-input">DeepSeek 官方模型</label>
            <select class="ai-input" id="ai-model-input">${AI_MODEL_OPTIONS.map(m => `<option value="${escapeAttr(m.id)}" ${aiConfig.model === m.id ? 'selected' : ''}>${escapeHtml(m.label)}</option>`).join('')}</select>
            <p class="ai-field-help">直接使用 DeepSeek 官方模型 ID。默认 <code>deepseek-flash</code> 快速、便宜并支持官方联网搜索；<code>deepseek-v4-pro</code> 推理更强但费用更高，且不支持官方联网搜索。联网搜索由 DeepSeek 自行判断是否需要触发。</p>
          </div>
          <div class="ai-test-status" id="ai-test-status" aria-live="polite"></div>
          <div class="ai-modal-actions">
            <button class="btn btn-sm btn-ghost" type="button" data-action="ai-test-key">测试连接</button>
            ${hasKey ? `<button class="btn btn-sm btn-ghost danger" type="button" data-action="ai-clear-key">清除 Key</button>` : ''}
            <span class="ai-modal-spacer"></span>
            <button class="btn btn-sm btn-ghost" type="button" data-action="ai-close-settings">取消</button>
            <button class="btn primary" type="submit">保存设置</button>
          </div>
        </form>
        <p class="ai-modal-foot">提示：API Key 相当于你 DeepSeek 账户的付款凭证，不要发到聊天、截图或 GitHub 仓库。若怀疑泄露，请立即到 DeepSeek 开放平台撤销。旧的 OpenRouter Key 已从本页设置中停用并清理，不会被发送给 DeepSeek。</p>
      </div>
    </div>`;
    document.body.classList.add('modal-open');
    const inp = document.getElementById('ai-key-input');
    if (inp) setTimeout(() => { try { inp.focus(); } catch (e) { /* ignore */ } }, 30);
  }
  function closeAiSettings() {
    const root = document.getElementById('ai-modal-root');
    if (root) root.innerHTML = '';
    pendingAiQuery = '';
    document.body.classList.remove('modal-open');
  }
  function saveAiSettingsFromForm() {
    const keyInput = document.getElementById('ai-key-input');
    const modelInput = document.getElementById('ai-model-input');
    const rememberInput = document.getElementById('ai-remember-input');
    const typedKey = keyInput ? keyInput.value.trim() : '';
    if (typedKey) aiConfig.apiKey = typedKey;
    if (!aiConfig.apiKey) { toast('请先填入 DeepSeek API Key'); if (keyInput) keyInput.focus(); return; }
    const chosenModel = (modelInput && modelInput.value.trim()) || AI_DEFAULT_MODEL;
    aiConfig.model = AI_MODEL_OPTIONS.some(m => m.id === chosenModel) ? chosenModel : AI_DEFAULT_MODEL;
    aiConfig.remember = !!(rememberInput && rememberInput.checked);
    const webEl = document.getElementById('ai-web-toggle');
    if (webEl) aiConfig.web = webEl.checked;
    let webTurnedOff = false;
    if (!aiModelSupportsWeb(aiConfig.model) && aiConfig.web) { aiConfig.web = false; webTurnedOff = true; }
    saveAiConfig();
    const pending = pendingAiQuery;
    pendingAiQuery = '';
    closeAiSettings();
    if (currentView === 'ai') renderAI();
    toast(webTurnedOff ? 'DeepSeek 设置已保存；V4 Pro 不支持官方联网搜索，已关闭联网' : 'DeepSeek 设置已保存');
    if (pending) { aiLastQuery = pending; runAiSearch(pending); }
  }
  function toggleAiKeyVisibility() {
    const inp = document.getElementById('ai-key-input');
    const btn = document.querySelector('[data-action="ai-toggle-key"]');
    if (!inp) return;
    const show = inp.type === 'password';
    inp.type = show ? 'text' : 'password';
    if (btn) btn.textContent = show ? '隐藏' : '显示';
  }
  async function testAiKey() {
    const keyInput = document.getElementById('ai-key-input');
    const key = (keyInput && keyInput.value.trim()) || aiConfig.apiKey;
    if (!key) { aiSetModalStatus('请先填入 DeepSeek API Key，再测试连接。', 'bad'); return; }
    const btn = document.querySelector('[data-action="ai-test-key"]');
    if (btn) btn.disabled = true;
    aiSetModalStatus('正在连接 DeepSeek 官方 API…', '');
    try {
      const res = await fetch(AI_MODELS_ENDPOINT, { headers: { 'Authorization': 'Bearer ' + key, 'Accept': 'application/json' }, cache: 'no-store' });
      const text = await res.text();
      let data = null; try { data = JSON.parse(text); } catch (e) { /* ignore */ }
      if (!res.ok) {
        const d = data && data.error && (data.error.message || data.error);
        aiSetModalStatus(aiFriendlyHttpError(res.status, typeof d === 'string' ? d : ''), 'bad');
        return;
      }
      const models = data && Array.isArray(data.data) ? data.data.map(m => m && m.id).filter(id => typeof id === 'string').slice(0, 6) : [];
      let s = '连接成功，DeepSeek API Key 可用';
      if (models.length) s += ' · 可用模型：' + models.join('、');
      aiSetModalStatus(s, 'ok');
    } catch (e) {
      aiSetModalStatus(e instanceof TypeError ? '连接失败：网络不可用或浏览器拦截了 api.deepseek.com。' : '连接失败：' + (e && e.message ? e.message : '未知错误'), 'bad');
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  function clearAiKey() {
    aiConfig.apiKey = '';
    saveAiConfig();
    pendingAiQuery = '';
    closeAiSettings();
    if (currentView === 'ai') renderAI();
    toast('已清除本机保存的 API Key');
  }
  async function copyAiAnswer() {
    const text = aiResult && aiResult.answer;
    if (!text) { toast('没有可复制的回答'); return; }
    try { await navigator.clipboard.writeText(text); toast('回答已复制'); }
    catch (e) { toast('复制失败，请手动选中回答文字复制'); }
  }

  /* ---------- click handling ---------- */
  function handleAction(el) {
    const action = el.dataset.action;
    switch (action) {
      case 'go': {
        const v = el.dataset.view || 'home';
        if (v === 'home') renderHome(), currentView = 'home';
        else if (v === 'bank') { currentView = 'bank'; renderBank(); }
        else if (v === 'wrong') { currentView = 'wrong'; renderWrong(); }
        else if (v === 'favorite') { currentView = 'favorite'; renderFavorites(); }
        else if (v === 'stats') { currentView = 'stats'; renderStats(); }
        else if (v === 'ai') { currentView = 'ai'; renderAI(); }
        updateChrome(); window.scrollTo({ top: 0, behavior: 'auto' }); break;
      }
      case 'start-random': {
        const pool = shuffle(QUESTIONS.filter(q => q.type === 'single' || q.type === 'judge'));
        startQuiz(idsOf(pool.slice(0, 10)), '随机练手感 · 10 题', 'quick'); break;
      }
      case 'start-type': {
        const type = el.dataset.type;
        if (type === 'subjective') {
          const arr = QUESTIONS.filter(q => ['short', 'calc', 'essay'].includes(q.type));
          startQuiz(idsOf(arr), '主观题背练', 'subjective');
        } else {
          startQuiz(idsOf(typeQuestions(type)), type === 'single' ? '选择题专项' : '判断改错专项', 'type');
        }
        break;
      }
      case 'start-cat': {
        const cat = el.dataset.cat; if (!cat) return;
        startQuiz(idsOf(categoryQuestions(cat)), cat + ' · 专项练习', 'category'); break;
      }
      case 'start-all': startQuiz(idsOf(QUESTIONS), '全部题库 · 顺序刷', 'all'); break;
      case 'start-wrong': {
        const arr = state.wrong.map(id => BY_ID.get(id)).filter(Boolean);
        if (!arr.length) { toast('错题本是空的，先去刷题吧'); return; }
        startQuiz(idsOf(arr), '错题重练', 'wrong'); break;
      }
      case 'start-fav': {
        const arr = state.favorites.map(id => BY_ID.get(id)).filter(Boolean);
        if (!arr.length) { toast('还没有收藏的题目'); return; }
        startQuiz(idsOf(arr), '收藏题重练', 'favorite'); break;
      }
      case 'continue': continueSession(); break;
      case 'choose': chooseOption(parseInt(el.dataset.index, 10)); break;
      case 'judge': chooseJudge(el.dataset.value === 'true'); break;
      case 'give-up': giveUp(); break;
      case 'reveal': revealSubjective(); break;
      case 'self-eval': selfEval(el.dataset.value === 'mastered'); break;
      case 'next': nextQuestion(); break;
      case 'prev': prevQuestion(); break;
      case 'star': toggleStar(el.dataset.id); break;
      case 'remove-wrong': {
        state.wrong = state.wrong.filter(id => id !== el.dataset.id); saveState(); updateChrome(); renderWrong(); toast('已移出错题本'); break;
      }
      case 'clear-wrong': {
        if (window.confirm('确定清空错题本吗？学习记录仍会保留。')) { state.wrong = []; saveState(); updateChrome(); renderWrong(); toast('错题本已清空'); }
        break;
      }
      case 'practice-one': {
        const q = BY_ID.get(el.dataset.id); if (q) startQuiz([q.id], '单题练习', 'single'); break;
      }
      case 'retry-session-wrong': {
        if (!session) return;
        const ids = Object.entries(session.answers).filter(([id, a]) => a.correct === false && BY_ID.has(id)).map(([id]) => id);
        startQuiz(ids, '本轮错题重练', 'wrong'); break;
      }
      case 'reset-all': {
        if (!window.confirm('确定重置全部学习记录吗？进度、错题、收藏都会被清空，且无法恢复。')) return;
        state = defaultState(); session = null; saveState(); currentView = 'home'; renderHome(); updateChrome(); toast('已重置全部学习记录'); break;
      }
      case 'ai-settings': openAiSettings(); break;
      case 'ai-close-settings': closeAiSettings(); break;
      case 'ai-toggle-key': toggleAiKeyVisibility(); break;
      case 'ai-test-key': testAiKey(); break;
      case 'ai-clear-key': clearAiKey(); break;
      case 'ai-ask': runAiSearch(el.dataset.q || ''); break;
      case 'ai-stop': if (aiAbort) aiAbort.abort(); break;
      case 'ai-copy': copyAiAnswer(); break;
      case 'ai-retry': runAiSearch(aiLastQuery); break;
      case 'ai-practice': {
        const q = BY_ID.get(el.dataset.id);
        if (q) startQuiz([q.id], 'AI 搜题 · 相关练习', 'ai');
        else toast('题目不存在');
        break;
      }
    }
  }

  document.addEventListener('click', (ev) => {
    const el = ev.target.closest('[data-action]');
    if (!el || el.disabled) return;
    if (el.closest('details')) {
      // buttons inside details: prevent toggling summary only if summary itself clicked
    }
    handleAction(el);
  });

  /* AI search forms and controls */
  document.addEventListener('submit', (ev) => {
    if (!ev.target) return;
    if (ev.target.id === 'ai-form') {
      ev.preventDefault();
      const inp = document.getElementById('ai-query');
      runAiSearch(inp ? inp.value : '');
    } else if (ev.target.id === 'ai-settings-form') {
      ev.preventDefault();
      saveAiSettingsFromForm();
    }
  });
  document.addEventListener('input', (ev) => {
    if (ev.target && ev.target.id === 'ai-query') aiLastQuery = ev.target.value;
  });
  document.addEventListener('change', (ev) => {
    if (ev.target && ev.target.id === 'ai-web-toggle') {
      if (ev.target.checked && !aiModelSupportsWeb(aiConfig.model)) {
        ev.target.checked = false; aiConfig.web = false; toast('联网搜索仅支持 deepseek-flash，请先在设置中切换模型');
      } else aiConfig.web = ev.target.checked;
      saveAiConfig();
      if (currentView === 'ai' && !aiBusy) renderAI();
    }
  });
  document.addEventListener('keydown', (ev) => {
    const modalRoot = document.getElementById('ai-modal-root');
    if (ev.key === 'Escape' && modalRoot && modalRoot.innerHTML) { closeAiSettings(); return; }
    if (ev.target && ev.target.id === 'ai-query' && ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) {
      ev.preventDefault();
      runAiSearch(ev.target.value);
    }
  });

  /* mobile nav */
  const menuBtn = document.getElementById('mobile-menu-btn');
  if (menuBtn) {
    menuBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      const top = document.querySelector('.topbar');
      const open = top.classList.toggle('nav-open');
      menuBtn.setAttribute('aria-expanded', String(open));
    });
    document.querySelectorAll('.nav-btn').forEach(b => b.addEventListener('click', () => {
      document.querySelector('.topbar')?.classList.remove('nav-open');
      menuBtn.setAttribute('aria-expanded', 'false');
    }));
  }

  /* keyboard shortcuts */
  document.addEventListener('keydown', (e) => {
    if (currentView !== 'quiz' || !session || session.finished) return;
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = (e.target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
    const q = currentQ(); if (!q) return;
    const ans = session.answers[q.id];
    if (q.type === 'single' && !ans) {
      const idx = 'abcd'.indexOf(e.key.toLowerCase());
      if (idx >= 0) { e.preventDefault(); chooseOption(idx); }
      return;
    }
    if (q.type === 'judge' && !ans) {
      if (e.key === '1') { e.preventDefault(); chooseJudge(true); return; }
      if (e.key === '2') { e.preventDefault(); chooseJudge(false); return; }
      return;
    }
    if (e.key === 'Enter' && ans) {
      if (q.type === 'short' || q.type === 'calc' || q.type === 'essay') {
        if (typeof ans.correct !== 'boolean') return; // wait for self-eval
      }
      e.preventDefault(); nextQuestion();
    }
  });

  /* init */
  if (state.resume && Array.isArray(state.resume.ids)) {
    // keep resume only if ids valid
    state.resume.ids = state.resume.ids.filter(id => BY_ID.has(id));
    if (!state.resume.ids.length) state.resume = null;
  }
  renderHome();
})();
