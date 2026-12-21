// =============================================================================
// hbut-kit 扩展版 shim（构建时拼在 dist/auto-login/hbut-auto-login.user.js 前面）
// -----------------------------------------------------------------------------
// 作用：把油猴（Tampermonkey）提供的 API 映射到 Chrome / Edge 扩展 API，
// 让同一份用户脚本源码不用改逻辑就能在 MV3 内容脚本（隔离世界）里跑。
//
// 这个文件本身不是独立脚本：dev/build/build_extension.py 把它和用户脚本
// 一起塞进 (async () => { ... })() 里，拼成 extension/content/auto-login.js。
// 因此这里可以直接用顶层 await。
//
// 对应关系：
//   GM_getValue / GM_setValue / GM_deleteValue → chrome.storage.local（启动前一次性预加载）
//   GM_xmlhttpRequest                          → 内置模型文件（不联网；tgz 现场打包）
//   GM_registerMenuCommand                     → 工具栏弹窗里的命令列表
//   unsafeWindow.encryptPassword               → 内置 crypto-js 复刻页面 AES
//   unsafeWindow.user_select                   → 直接操作 #idpForm 提交
// =============================================================================

// ---- 1. 同步存储 -------------------------------------------------------------
// 油猴的 GM_getValue 是同步的，而 chrome.storage 是异步的。
// 所以启动时先 await 把 chrome.storage.local 全部读进内存，再执行用户脚本 ——
// 脚本里所有 GM_getValue 就能同步返回，逻辑一行都不用改。
const _extStore = await chrome.storage.local.get(null);

// 模型 base64 镜像（约 7MB）在扩展版里不需要：模型已打进扩展包，由 GM_xmlhttpRequest
// 的替身直接提供。读写这个键一律当它不存在，免得把 chrome.storage 撑爆。
const _EXT_SKIP_KEYS = { hbut_model_b64: true };

function GM_getValue(key, def) {
  if (_EXT_SKIP_KEYS[key]) return def;
  return Object.prototype.hasOwnProperty.call(_extStore, key) ? _extStore[key] : def;
}

function GM_setValue(key, val) {
  if (_EXT_SKIP_KEYS[key]) return;
  _extStore[key] = val;
  try {
    const o = {};
    o[key] = val;
    chrome.storage.local.set(o).catch(() => {});
  } catch (e) { /* 忽略 */ }
}

function GM_deleteValue(key) {
  delete _extStore[key];
  try { chrome.storage.local.remove(key).catch(() => {}); } catch (e) { /* 忽略 */ }
}

// ---- 2. 菜单命令 → 工具栏弹窗 -------------------------------------------------
const _extMenu = [];
function GM_registerMenuCommand(title, fn) {
  _extMenu.push({ title: String(title), fn });
}

try {
  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (!msg || typeof msg !== 'object') return;
    if (msg.type === 'hbut-kit:menu-list') {
      sendResponse({ commands: _extMenu.map((c, i) => ({ id: i, title: c.title })) });
      return true;
    }
    if (msg.type === 'hbut-kit:menu-run') {
      const c = _extMenu[msg.id];
      if (c) {
        try { c.fn(); } catch (e) { console.error('[hbut-kit] 菜单命令执行出错', e); }
        sendResponse({ ok: true });
      } else {
        sendResponse({ ok: false });
      }
      return true;
    }
  });
} catch (e) { /* 非扩展环境 */ }

// ---- 3. GM_xmlhttpRequest：模型走扩展内置文件，不联网 ---------------------------
// 油猴版首次运行要下载 5MB 模型（五条 CDN 线路兜底）。扩展版把模型和 wasm 都打进
// 了包（MV3 不允许加载远程代码），所以这里把模型下载请求「重定向」到内置的
// assets/models/captcha_cropped.onnx：
//   · 普通 .onnx 请求   → 直接返回内置模型字节
//   · ①号线路的 .tgz 请求 → 用内置模型现场打一个最小 tar.gz 返回（脚本自带解包逻辑）
// 其它 URL 一律报错：扩展版没有任何外部下载需求。
let _extModelBuf = null;

async function _extLoadModel() {
  if (_extModelBuf) return _extModelBuf;
  const r = await fetch(chrome.runtime.getURL('assets/models/captcha_cropped.onnx'));
  if (!r.ok) throw new Error('内置模型读取失败 HTTP ' + r.status);
  _extModelBuf = await r.arrayBuffer();
  return _extModelBuf;
}

// 把 onnx 字节包成最小 tar.gz。脚本的解包器只读两个字段：文件名（偏移 0，100 字节）
// 和文件大小（偏移 124，12 字节八进制），这里按标准 tar 头把字段填全。
async function _extMakeTgz(onnxBuf) {
  const name = 'package/models/captcha_cropped.onnx';
  const size = onnxBuf.byteLength;
  const enc = new TextEncoder();
  const head = new Uint8Array(512);
  head.set(enc.encode(name), 0);
  head.set(enc.encode('0000644\0'), 100);
  head.set(enc.encode('0000000\0'), 108);
  head.set(enc.encode('0000000\0'), 116);
  head.set(enc.encode(size.toString(8).padStart(11, '0') + '\0'), 124);
  head.set(enc.encode('00000000000\0'), 136);
  for (let i = 148; i < 156; i++) head[i] = 0x20;   // checksum 字段先填空格
  head[156] = 0x30;                                  // typeflag '0' 普通文件
  head.set(enc.encode('ustar\0' + '00'), 257);
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += head[i];
  head.set(enc.encode(sum.toString(8).padStart(6, '0') + '\0 '), 148);

  const pad = (512 - (size % 512)) % 512;
  const tar = new Uint8Array(512 + size + pad + 1024);
  tar.set(head, 0);
  tar.set(new Uint8Array(onnxBuf), 512);

  const cs = new CompressionStream('gzip');
  const writer = cs.writable.getWriter();
  writer.write(tar);
  writer.close();
  return new Response(cs.readable).arrayBuffer();
}

function GM_xmlhttpRequest(details) {
  let aborted = false;
  let timer = null;
  const d = details || {};
  const finish = (fn, arg) => {
    if (aborted) return;
    aborted = true;
    if (timer) clearTimeout(timer);
    try { if (typeof d[fn] === 'function') d[fn](arg); } catch (e) { console.error(e); }
  };
  const handle = {
    abort() {
      if (aborted) return;
      aborted = true;
      if (timer) clearTimeout(timer);
      try { if (typeof d.onabort === 'function') d.onabort(); } catch (e) {}
    },
  };

  (async () => {
    const url = String(d.url || '');
    if (!/captcha_cropped\.onnx|captcha-ocr-model/.test(url)) {
      finish('onerror', new Error('扩展版不发起外部下载：' + url));
      return;
    }
    try {
      const onnx = await _extLoadModel();
      if (aborted) return;
      const isTgz = /\.tgz(\?|$)/.test(url);
      const body = isTgz ? await _extMakeTgz(onnx) : onnx;
      if (aborted) return;
      // 模拟几帧进度，让面板的进度条/状态行按原样工作（本地读取几乎瞬时）
      const total = body.byteLength;
      for (const frac of [0.35, 0.7, 1]) {
        await new Promise((r) => setTimeout(r, 16));
        if (aborted) return;
        try {
          if (typeof d.onprogress === 'function') {
            d.onprogress({ lengthComputable: true, loaded: Math.round(total * frac), total });
          }
        } catch (e) {}
      }
      finish('onload', { status: 200, response: body, responseText: '' });
    } catch (e) {
      finish('onerror', e);
    }
  })();

  return handle;
}

// ---- 4. unsafeWindow.encryptPassword：CAS 登录密码加密 ------------------------
// 油猴版直接调页面上的 encryptPassword（页面 encrypt.js 里的 CryptoJS 实现）。
// 内容脚本在隔离世界里看不到页面的 JS 全局，所以这里用扩展内置的 crypto-js
// 按同样的算法复刻一遍（算法取自 auth.hbut.edu.cn 的 encrypt.js）：
//
//   encryptAES(pwd, salt) = Base64( AES-CBC-PKCS7( randomString(64) + pwd,
//                                                  key = salt.trim(), iv = randomString(16) ) )
//   salt 为空时原样返回密码；出错时也原样返回（和页面行为一致）。
//   randomString 的字符表与页面逐字一致。
const _HBUT_RAND_CHARS = 'ABCDEFGHJKMNPQRSTWXYZabcdefhijkmnprstwxyz2345678';

function _hbutRandomString(n) {
  let s = '';
  for (let i = 0; i < n; i++) s += _HBUT_RAND_CHARS.charAt(Math.floor(Math.random() * _HBUT_RAND_CHARS.length));
  return s;
}

function _hbutEncryptPassword(pwd, salt) {
  try {
    if (!salt) return pwd;
    const key = CryptoJS.enc.Utf8.parse(String(salt).replace(/(^\s+)|(\s+$)/g, ''));
    // 取随机数的顺序与页面 encrypt.js 一致：先 64 位前缀，再 16 位 IV
    const prefix = _hbutRandomString(64);
    const iv = CryptoJS.enc.Utf8.parse(_hbutRandomString(16));
    return CryptoJS.AES.encrypt(prefix + pwd, key, {
      iv: iv,
      mode: CryptoJS.mode.CBC,
      padding: CryptoJS.pad.Pkcs7,
    }).toString();
  } catch (e) {
    return pwd;
  }
}
window.encryptPassword = _hbutEncryptPassword;

// ---- 5. unsafeWindow.user_select：CARSI 选校 ----------------------------------
// 油猴版调页面全局 user_select(entityID, remember)；隔离世界看不到，这里用与页面
// 相同的 DOM 操作替代（脚本自带的 carsiFallback 就是这么做的）：写 #hid-inp 再提交 #idpForm。
// 脚本传的 remember 恒为 false（不写持久 cookie），所以这里忽略第二个参数。
window.user_select = function (entityID, remember) {
  try {
    const form = document.getElementById('idpForm');
    const inp = document.getElementById('hid-inp');
    if (!form || !inp) return false;
    inp.value = entityID;
    form.submit();
    return true;
  } catch (e) { return false; }
};

// unsafeWindow：指向隔离世界的 window。location / sessionStorage / indexedDB
// 都与页面同源共用；页面独有的两个函数已由上面 4、5 补齐。
try { window.unsafeWindow = window; } catch (e) {}
