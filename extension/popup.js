// 工具栏弹窗：向当前标签页的 auto-login 内容脚本要「菜单命令」列表，
// 点哪条就让内容脚本执行对应回调（等价于篡改猴的 GM_registerMenuCommand）。
(async () => {
  const verEl = document.getElementById('ver');
  const cmdsEl = document.getElementById('cmds');
  const emptyEl = document.getElementById('empty');
  if (verEl) verEl.textContent = 'v' + chrome.runtime.getManifest().version;

  let tab = null;
  try {
    [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  } catch (e) { /* 忽略 */ }

  let resp = null;
  if (tab && tab.id != null) {
    try {
      resp = await chrome.tabs.sendMessage(tab.id, { type: 'hbut-kit:menu-list' });
    } catch (e) {
      // 当前页面没有 auto-login 内容脚本（不在匹配的站点上），属正常情况
      resp = null;
    }
  }

  const cmds = (resp && resp.commands) || [];
  if (!cmds.length) {
    if (emptyEl) emptyEl.hidden = false;
    return;
  }

  for (const c of cmds) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cmd';
    btn.textContent = c.title;
    btn.addEventListener('click', async () => {
      try {
        await chrome.tabs.sendMessage(tab.id, { type: 'hbut-kit:menu-run', id: c.id });
      } catch (e) { /* 忽略 */ }
      window.close();
    });
    cmdsEl.appendChild(btn);
  }
})();
