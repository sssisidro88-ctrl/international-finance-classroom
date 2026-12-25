(function () {
  'use strict';
  const form = document.getElementById('login-form');
  const message = document.getElementById('login-message');
  const submit = document.getElementById('login-submit');
  const username = document.getElementById('username');
  const password = document.getElementById('password');
  function show(text, kind) { message.hidden = false; message.textContent = text; message.className = 'login-message ' + (kind || 'error'); }
  const params = new URLSearchParams(location.search);
  if (params.get('expired')) show('登录已过期，或账号已在其他设备登录，请重新登录。', 'info');
  else if (params.get('logout')) show('你已安全退出登录。', 'ok');
  window.setTimeout(() => { try { username.focus(); } catch (e) { /* ignore */ } }, 80);
  form.addEventListener('submit', async function (ev) {
    ev.preventDefault();
    message.hidden = true;
    const u = username.value.trim(), p = password.value;
    if (!u || !p) { show('请输入账号和密码。'); (!u ? username : password).focus(); return; }
    submit.disabled = true; submit.firstElementChild.textContent = '正在验证…';
    try {
      const res = await fetch('/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin', body: JSON.stringify({ username: u, password: p }) });
      let data = null; try { data = await res.json(); } catch (e) { /* ignore */ }
      if (res.ok && data && data.ok) { submit.firstElementChild.textContent = '登录成功，正在进入…'; window.location.replace('/'); return; }
      show((data && data.error) || '登录失败，请稍后再试。');
      submit.disabled = false; submit.firstElementChild.textContent = '登录进入课堂'; password.select();
    } catch (e) {
      show('网络连接失败，请检查网络后再试。');
      submit.disabled = false; submit.firstElementChild.textContent = '登录进入课堂';
    }
  });
})();
