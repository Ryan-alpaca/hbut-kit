// ============================================================================
// 生成文件，请勿手改。
// 由 dev/build/build_extension.py 生成：extension/src/shim.js + dist/auto-login/hbut-auto-login.user.js
// （用户脚本原文仅改了一行：ort.env.wasm.wasmPaths → 扩展内 vendor/ort/）
// ============================================================================
(async () => {
'use strict';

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

// ==== 以下为 dist/auto-login/hbut-auto-login.user.js（仅 wasmPaths 一行不同） ====

// ==UserScript==
// @name         湖工大统一认证 · 自动登录
// @namespace    local.hbut.autologin
// @version      3.10.0
// @description  自动识别图形验证码完成登录，OCR 跑在浏览器里，带常驻控制面板，支持手机端、CARSI 自动选校与教务系统统一认证跳转
// @author       Ryan-alpaca
// @match        https://auth.hbut.edu.cn/authserver/login*
// @match        http://epay.hbut.edu.cn/*
// @match        https://ds.carsi.edu.cn/login/index*
// @match        https://jwxt.hbut.edu.cn/admin/login*
// @match        https://hbut.jw.chaoxing.com/admin/login*
// @updateURL    https://raw.githubusercontent.com/Ryan-alpaca/hbut-kit/main/dist/auto-login/hbut-auto-login.user.js
// @downloadURL  https://raw.githubusercontent.com/Ryan-alpaca/hbut-kit/main/dist/auto-login/hbut-auto-login.user.js
// @require      https://registry.npmmirror.com/onnxruntime-web/1.20.0/files/dist/ort.min.js
// @grant        unsafeWindow
// @grant        GM_getValue
// @grant        GM_setValue
// @grant        GM_deleteValue
// @grant        GM_registerMenuCommand
// @grant        GM_xmlhttpRequest
// @connect      registry.npmmirror.com
// @connect      unpkg.com
// @connect      cdn.jsdelivr.net
// @connect      raw.githubusercontent.com
// @run-at       document-idle
// @noframes
// ==/UserScript==

(function () {
  'use strict';

  // =========================================================================
  // 配置
  // =========================================================================
  const ORT_BASE = 'https://registry.npmmirror.com/onnxruntime-web/1.20.0/files/dist/';
  const CHARSET = ['', ...'0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'];

  const DB_NAME = 'hbut_ocr';
  const DB_STORE = 'models';
  const DB_KEY = 'captcha_v1';

  // 模型下载源，按顺序尝试，前一个失败才试下一个。
  //
  // 顺序是按「国内可达性 + 速度」排的，不是随手排的：
  //
  // ① npmmirror 的 tarball —— 它的 /files/ 路径对新包有白名单限制（403），
  //    但标准 tarball 路径不受限，而且是 gzip 压缩过的（5.0MB -> 3.6MB），
  //    实测 1.4 秒。浏览器用 DecompressionStream 解开就行。国内最快。
  //
  // ② jsDelivr 的 GitHub 通道 —— 直接从本仓库取模型，不依赖 npm 包是否还在。
  //    jsDelivr 在国内多数网络能通，是「npm 包被删 / 被墙」时的第一道兜底。
  //
  // ③ GitHub raw —— 最原始也最可靠（只要仓库还在），但国内常被 RST，
  //    所以给了短超时（20s），不通就快速放弃，不拖住整个流程。
  //
  // ④⑤ 另外两个 npm 裸文件源，实测 13~36 秒，慢但能兜底。
  //
  // 全部挂掉就回落到「手动选本地 models/captcha_cropped.onnx」。
  const GH_RAW_BASE = 'https://raw.githubusercontent.com/Ryan-alpaca/hbut-kit/main/dist/auto-login/models/';
  const GH_JSD_BASE = 'https://cdn.jsdelivr.net/gh/Ryan-alpaca/hbut-kit@main/dist/auto-login/models/';

  const MODEL_SOURCES = [
    {
      url: 'https://registry.npmmirror.com/captcha-ocr-model/-/captcha-ocr-model-1.0.1.tgz',
      tgz: true,
      tag: '①',
      name: 'npmmirror（最快）',
    },
    {
      url: GH_JSD_BASE + 'captcha_cropped.onnx',
      tgz: false,
      timeout: 120000,
      tag: '②',
      name: 'jsDelivr·GitHub',
    },
    {
      url: GH_RAW_BASE + 'captcha_cropped.onnx',
      tgz: false,
      timeout: 20000,
      tag: '③',
      name: 'GitHub raw',
    },
    {
      url: 'https://unpkg.com/captcha-ocr-model@latest/models/captcha_cropped.onnx',
      tgz: false,
      tag: '④',
      name: 'unpkg',
    },
    {
      url: 'https://cdn.jsdelivr.net/npm/captcha-ocr-model@latest/models/captcha_cropped.onnx',
      tgz: false,
      tag: '⑤',
      name: 'jsDelivr·npm',
    },
  ];

  const MAX_CAPTCHA_TRY = 6;
  const MAX_SUBMIT = 3;
  const WAIT_CRED_MS = 60000;

  const K_MODE = 'hbut_mode';       // 'edge' | 'stored'
  const K_USER = 'hbut_user';
  const K_PASS = 'hbut_pwd';
  const K_STATE = 'hbut_auto_state';
  const K_SKIP = 'hbut_auto_skip';
  const K_SRC = 'hbut_src';         // 模型线路：'' 自动 | '0'..'4' 指定 | 'manual' 手动导入
  const K_ANIM = 'hbut_anim';       // 验证码动画：'1' 开（默认）| '0' 关
  const K_EPAY = 'hbut_epay_state'; // epay 自动重试计数（sessionStorage）
  const K_MODEL_B64 = 'hbut_model_b64'; // 模型字节的 base64 镜像，跨站点共享
  // CARSI 选校模式：'auto' 自动选中（默认）| 'button' 只加一个按钮 | 'off' 完全不介入
  // 兼容旧值：'1' 等同 auto，'0' 等同 off
  const K_CARSI = 'hbut_carsi';
  const K_JWXT = 'hbut_jwxt_state'; // 教务系统统一认证跳转计数（sessionStorage）

  // CARSI 联邦里湖北工业大学的 IdP 标识（CARSI 会员列表里的 entityID）
  const CARSI_ENTITY = 'https://idp.hbut.edu.cn/idp/shibboleth';

  // 页面有多个 form（账号密码登录 / 短信验证码登录 / FIDO 等），且 form 的 id 会被页面
  // JS 动态改写：电脑端最终是 #pwdFromId，手机端（移动版 login.js）用 #loginFromId，
  // 而且静态 HTML 里 #loginFromId 还是重复的（两个）。靠 id 选 form 很容易抓错。
  //
  // 最可靠的判据：只有「账号密码登录」那个 form 里有 type=password 的输入框。
  // 所以直接定位「包含密码框的 form 元素」，不依赖 id，也避开重复 id 的坑。
  // 注意不要缓存结果：页面 form 可能是 JS 稍后才生成/替换的，缓存会导致永久抓空。
  function resolveForm() {
    const byId = document.querySelector('#pwdFromId');
    if (byId) return byId;
    const pw = document.querySelector('input[type="password"]');
    if (pw && pw.closest('form')) return pw.closest('form');
    return document.querySelector('#loginFromId') || null;
  }

  // 在定位到的登录 form 内查元素；sel 为空时返回 form 本身
  function qf(sel) {
    const root = resolveForm();
    if (!root) return null;
    return sel ? root.querySelector(sel) : root;
  }

  // =========================================================================
  // 沙箱兼容
  // ---------------------------------------------------------------------------
  // 声明了 @grant 之后，脚本跑在篡改猴的沙箱里，这里的 window 是一个隔离代理，
  // 页面上定义的全局函数（encryptPassword、needCaptcha 等）在它上面看不见。
  // 必须通过 unsafeWindow 拿真正的页面 window。
  // =========================================================================
  const W = (typeof unsafeWindow !== 'undefined' && unsafeWindow) ? unsafeWindow : window;

  // 是否手机/平板：用真实页面 UA 判断（沙箱里的 navigator 不一定准）
  const IS_MOBILE = /Android|iPhone|iPad|iPod|Mobile|Windows Phone|webOS|BlackBerry|IEMobile|Opera Mini/i.test(
    (W.navigator && W.navigator.userAgent) || navigator.userAgent || ''
  );

  // 四个站点的机制完全不同：
  //   cas   —— auth.hbut.edu.cn，表单 #pwdFromId，走 CAS 票据
  //   epay  —— http://epay.hbut.edu.cn/，ASP.NET 表单，自带验证码（只开 80 端口）
  //   carsi —— ds.carsi.edu.cn，联邦选校页，只负责把用户送到本校 IdP
  //   jwxt  —— jwxt.hbut.edu.cn / hbut.jw.chaoxing.com（超星教务系统），
  //            登录页默认停在「账号登录」，脚本替用户点「统一认证登录」跳去 CAS，
  //            后面的验证码识别由 cas 流程接手
  const HOST = (W.location && W.location.hostname) || '';
  const SITE = HOST === 'epay.hbut.edu.cn' ? 'epay'
             : HOST === 'ds.carsi.edu.cn' ? 'carsi'
             : (HOST === 'jwxt.hbut.edu.cn' || HOST === 'hbut.jw.chaoxing.com') ? 'jwxt'
             : 'cas';

  // 页面自己的 AES 加密函数，可能挂在任一个 window 上，都找一遍
  function getEncryptFn() {
    if (W && typeof W.encryptPassword === 'function') return W.encryptPassword.bind(W);
    if (typeof window.encryptPassword === 'function') return window.encryptPassword.bind(window);
    return null;
  }

  // =========================================================================
  // 基础工具
  // =========================================================================
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const $ = (sel, root) => (root || document).querySelector(sel);

  function waitFor(fn, timeout = 8000, step = 120) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      (function poll() {
        let v = null;
        try { v = fn(); } catch (e) { v = null; }
        if (v) return resolve(v);
        if (Date.now() - t0 > timeout) return resolve(null);
        setTimeout(poll, step);
      })();
    });
  }

  // =========================================================================
  // 全屏成功层
  // ---------------------------------------------------------------------------
  // ⚠️ 这是「乐观播放」：在提交之前播完。因为 CAS 登录成功后浏览器会立刻 302
  //   跳转、页面被销毁，任何"提交后再播"的动画都会被掐断。
  //   代价：验证码错时也会先播一遍，随后页面跳到错误页。
  //   动画播完（约 0.72s）才真正提交；层本身不主动移除，让跳转自然带它走，
  //   另设 3s 兜底移除，避免提交失败时糊住页面。
  // =========================================================================
  function playSuccessOverlay() {
    if (!animOn() || !UI.root) return Promise.resolve();

    return new Promise((resolve) => {
      let layer = null;
      try {
        layer = document.createElement('div');
        layer.className = 'ok-layer';
        layer.innerHTML =
          '<svg class="ok-ck" viewBox="0 0 120 120">' +
            '<path d="M28 62l22 22 42-44"/></svg>';
        UI.root.appendChild(layer);
        setTimeout(() => { try { if (layer && layer.parentNode) layer.parentNode.removeChild(layer); } catch (e) {} }, 3000);
      } catch (e) {
        return resolve();
      }
      setTimeout(resolve, 860);
    });
  }

  // =========================================================================
  // 控制面板（常驻，shadow DOM 隔离样式，避免被页面 CSS 污染）
  // =========================================================================
  const UI = {
    host: null,
    root: null,
    statusEl: null,
    accountEl: null,
    collapsed: false,
  };

  // 模型下载的运行时状态（面板按钮、状态行、进度条都读这几个）
  let dlState = 'idle';        // idle | downloading | aborted | failed
  let dlAborted = false;       // 本轮下载是否被用户中断
  let restartAfterAbort = false; // 中断是为了换线路 -> 结束后自动按新线路重来
  let activeReq = null;        // 当前 GM_xmlhttpRequest 句柄，用于 abort()
  let activeReject = null;     // 当前下载的 reject，abort 时手动结算，避免 Promise 悬着
  let ocrLoading = null;       // 防止 initOcr 被并发调用（换线路 / 手动重试可能撞上）

  const PANEL_CSS = `
    :host { all: initial; }
    * { box-sizing: border-box; }
    .wrap {
      position: fixed; right: 12px; bottom: 12px; z-index: 2147483645;
      width: min(288px, calc(100vw - 24px)); font: 13px/1.6 -apple-system, "Microsoft YaHei", sans-serif;
      color: #1e293b; background: #fff; border-radius: 10px;
      box-shadow: 0 8px 28px rgba(15,23,42,.18); border: 1px solid #e2e8f0;
      overflow: hidden;
    }
    .hdr {
      display: flex; align-items: center; justify-content: space-between;
      padding: 8px 12px; background: #f8fafc; border-bottom: 1px solid #e2e8f0;
      cursor: pointer; user-select: none;
    }
    .hdr b { font-size: 13px; font-weight: 600; }
    .dot { display:inline-block; width:7px; height:7px; border-radius:50%; margin-right:6px; }
    .body { padding: 10px 12px 12px; }
    .status {
      font-size: 12.5px; line-height: 1.55; padding: 8px 10px; border-radius: 6px;
      background: #f1f5f9; color: #334155; overflow-wrap: anywhere; min-height: 34px;
      white-space: pre-line;   /* 只在 
 处换行，别把「1.5s」拆成两半 */
    }
    .status.err { background: #fef2f2; color: #b91c1c; }
    .status.ok  { background: #f0fdf4; color: #15803d; }
    .status.warn{ background: #fffbeb; color: #b45309; }
    .row { margin-top: 8px; font-size: 12px; color: #64748b;
      display: flex; align-items: center; gap: 6px; }
    .row b { color: #334155; font-weight: 500; }
    .row select {
      flex: 1; min-width: 0; font: inherit; font-size: 12px; padding: 2px 4px;
      border: 1px solid #cbd5e1; border-radius: 5px; background: #fff;
      color: #334155; cursor: pointer;
    }
    .bar { height: 3px; background: #e2e8f0; border-radius: 2px; margin-top: 6px;
      overflow: hidden; display: none; }
    .bar.on { display: block; }
    .bar > i { display: block; height: 100%; width: 0; background: #2563eb;
      transition: width .15s linear; }
    .acts { display: flex; gap: 6px; margin-top: 10px; }
    button {
      flex: 1; padding: 8px 4px; min-height: 38px; border-radius: 6px; border: 1px solid #cbd5e1;
      background: #fff; color: #334155; font-size: 13px; cursor: pointer;
      font-family: inherit; transition: background .15s;
    }
    button:hover:not(:disabled) { background: #f1f5f9; }
    button:disabled { color: #cbd5e1; cursor: default; }
    button.primary { background: #2563eb; border-color: #2563eb; color: #fff; }
    button.primary:hover:not(:disabled) { background: #1d4ed8; }
    button.primary:disabled { background: #94a3b8; border-color: #94a3b8; cursor: default; }
    .collapsed .body { display: none; }

    /* ---- 验证码落入动画（覆盖在页面输入框上方，纯装饰）---- */
    .cap-anim {
      position: fixed; pointer-events: none; z-index: 2147483645;
      display: flex; align-items: center; justify-content: center; gap: 4px;
      background: #fff; border: 1px solid #93c5fd; border-radius: 7px;
      overflow: hidden;
      font: 16px/1 ui-monospace, Consolas, monospace; color: #0f172a;
      animation: capIn .26s cubic-bezier(.2,.8,.3,1) both,
                 capGlow 1.15s ease-out both;
    }
    .cap-anim span {
      width: 1ch; text-align: center;
      opacity: 0;
      animation: capDrop .44s cubic-bezier(.16,1.05,.3,1) forwards;
    }
    .cap-anim .cap-bar {
      display: block; position: absolute; left: 0; bottom: 0; height: 3px; width: 0;
      background: linear-gradient(90deg, #6ee7b7 0%, #34d399 35%, #16a34a 65%, #34d399 100%);
      background-size: 220% 100%;
      animation: capFill .54s cubic-bezier(.4,0,.2,1) forwards,
                 capFlow 1.6s linear infinite;
    }
    .cap-anim .ck {
      position: absolute; right: 8px; top: 50%; width: 15px; height: 15px;
      margin-top: -7.5px; opacity: 0;
      animation: capCheckIn .36s cubic-bezier(.2,1.3,.4,1) forwards;
    }
    .cap-anim .ck path {
      stroke: #16a34a; stroke-width: 2.4; fill: none;
      stroke-linecap: round; stroke-linejoin: round;
      stroke-dasharray: 26; stroke-dashoffset: 26;
      animation: capCheck .36s cubic-bezier(.6,0,.4,1) forwards;
    }
    @keyframes capIn {
      from { opacity: 0; transform: scale(.94); }
      to   { opacity: 1; transform: scale(1); }
    }
    @keyframes capGlow {
      0%   { box-shadow: 0 0 0 3px rgba(37,99,235,.16); }
      65%  { box-shadow: 0 0 0 4px rgba(34,197,94,.16); }
      100% { box-shadow: 0 0 0 5px rgba(22,163,74,.10); }
    }
    @keyframes capDrop {
      0%   { transform: translateY(-24px) scale(.55); opacity: 0; filter: blur(3px); }
      55%  { transform: translateY(4px) scale(1.10); opacity: 1; filter: blur(0); }
      78%  { transform: translateY(-1.5px) scale(.97); }
      100% { transform: translateY(0) scale(1); opacity: 1; }
    }
    @keyframes capFill  { to { width: 100%; } }
    @keyframes capFlow  { from { background-position: 0% 0; } to { background-position: 220% 0; } }
    @keyframes capCheckIn {
      0%   { opacity: 0; transform: scale(.4); }
      60%  { opacity: 1; transform: scale(1.15); }
      100% { opacity: 1; transform: scale(1); }
    }
    @keyframes capCheck { to { stroke-dashoffset: 0; } }

    @media (prefers-reduced-motion: reduce) {
      .cap-anim, .cap-anim span, .cap-anim .cap-bar,
      .cap-anim .ck, .cap-anim .ck path { animation: none; opacity: 1; }
      .cap-anim { box-shadow: 0 0 0 3px rgba(37,99,235,.14); }
      .cap-anim .cap-bar { width: 100%; }
      .cap-anim .ck path { stroke-dashoffset: 0; }
    }

    /* ---- 全屏成功层：绿色从中心铺满 + 对勾画出 ---- */
    .ok-layer {
      position: fixed; inset: 0; z-index: 2147483647; pointer-events: none;
      display: flex; align-items: center; justify-content: center;
      background: linear-gradient(160deg, #34d399 0%, #16a34a 100%);
      clip-path: circle(0% at 50% 50%);
      animation: okSweep .46s cubic-bezier(.4,0,.2,1) forwards;
    }
    .ok-ck { width: 160px; height: 160px; }
    .ok-ck path {
      fill: none; stroke: #fff; stroke-width: 9;
      stroke-linecap: round; stroke-linejoin: round;
      stroke-dasharray: 100; stroke-dashoffset: 100;
      animation: okCheck .34s cubic-bezier(.6,0,.4,1) .34s forwards;
    }
    @keyframes okSweep { to { clip-path: circle(150% at 50% 50%); } }
    @keyframes okCheck { to { stroke-dashoffset: 0; } }

    @media (prefers-reduced-motion: reduce) {
      .ok-layer { animation: none; clip-path: circle(150% at 50% 50%); }
      .ok-ck path { animation: none; stroke-dashoffset: 0; }
    }
  `;

  function buildPanel() {
    if (UI.host) return;
    UI.host = document.createElement('div');
    UI.host.id = 'hbut-panel-host';
    // 做成 0 尺寸的 fixed 容器：不占页面布局，里面的 .wrap 自己 fixed 定位
    UI.host.style.cssText =
      'position:fixed;top:0;left:0;width:0;height:0;z-index:2147483640;';
    UI.root = UI.host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = PANEL_CSS;

    const wrap = document.createElement('div');
    wrap.className = 'wrap';
    wrap.innerHTML = `
      <div class="hdr" id="hdr">
        <b><span class="dot" id="dot" style="background:#94a3b8"></span>湖工大自动登录</b>
        <span id="toggle" style="color:#94a3b8;font-size:14px;">—</span>
      </div>
      <div class="body">
        <div class="status" id="status">正在初始化…</div>
        <div class="bar" id="bar"><i id="barfill"></i></div>
        <div class="row">账号：<b id="account">—</b></div>
        <div class="row">线路：<select id="src" title="模型下载线路"></select></div>
        <div class="acts">
          <button id="btn-set">设置</button>
          <button id="btn-login" style="display:none">登录</button>
          <button id="btn-abort" disabled>中断</button>
          <button id="btn-skip">跳过</button>
        </div>
      </div>
    `;

    UI.root.appendChild(style);
    UI.root.appendChild(wrap);
    document.body.appendChild(UI.host);

    // 手机端屏幕小，默认收起面板，少挡登录表单
    if (IS_MOBILE) {
      UI.collapsed = true;
      wrap.classList.add('collapsed');
      const tg = UI.root.getElementById('toggle');
      if (tg) tg.textContent = '+';
    }

    UI.statusEl = UI.root.getElementById('status');
    UI.accountEl = UI.root.getElementById('account');
    UI.dotEl = UI.root.getElementById('dot');
    UI.barEl = UI.root.getElementById('bar');
    UI.barFillEl = UI.root.getElementById('barfill');
    UI.abortBtn = UI.root.getElementById('btn-abort');

    UI.root.getElementById('hdr').onclick = () => {
      UI.collapsed = !UI.collapsed;
      wrap.classList.toggle('collapsed', UI.collapsed);
      UI.root.getElementById('toggle').textContent = UI.collapsed ? '+' : '—';
    };
    UI.root.getElementById('btn-set').onclick = (e) => { e.stopPropagation(); openSettings(); };

    // epay / 教务系统页面上没有 #login_submit 可以挂绿色按钮，所以把手动入口放面板里
    const loginBtn = UI.root.getElementById('btn-login');
    if ((SITE === 'epay' || SITE === 'jwxt') && loginBtn) {
      loginBtn.style.display = '';
      loginBtn.onclick = (e) => {
        e.stopPropagation();
        // 手动触发不受重试计数限制
        runFlow({ manual: true });
      };
    }
    UI.root.getElementById('btn-skip').onclick = (e) => { e.stopPropagation(); skipOnce(); };
    UI.abortBtn.onclick = (e) => {
      e.stopPropagation();
      if (dlState === 'downloading') {
        abortDownload();
        setStatus('正在中断…', 'warn');
      } else {
        // 已经中断 / 失败过，这个按钮变成「重试」
        retryDownload('重新下载模型…');
      }
    };

    buildSrcSelect();
    setDlState('idle');
  }

  // 线路下拉：自动 / 五条线路 / 手动导入
  function buildSrcSelect() {
    const sel = UI.root && UI.root.getElementById('src');
    if (!sel) return;
    sel.innerHTML =
      '<option value="">自动（推荐）</option>' +
      MODEL_SOURCES.map((s, i) => `<option value="${i}">${s.tag} ${s.name}</option>`).join('') +
      '<option value="manual">手动导入文件</option>';
    sel.value = GM_getValue(K_SRC, '');

    sel.onchange = () => {
      const v = sel.value;
      GM_setValue(K_SRC, v);
      const label = v === '' ? '自动' : (v === 'manual' ? '手动导入文件' : srcLabel(+v));
      console.log('[湖工大自动登录] 线路切换为', label);

      if (dlState === 'downloading') {
        // 正在下载时换线路：中断当前这条，然后按新线路重来
        restartAfterAbort = true;
        setStatus('正在切换到「' + label + '」…', 'busy');
        abortDownload();
      } else if (dlState === 'aborted' || dlState === 'failed') {
        retryDownload('已切换到「' + label + '」，重新下载…');
      } else {
        setStatus('线路已设为「' + label + '」，下次下载生效', 'ok');
      }
    };
  }

  function srcLabel(i) {
    const s = MODEL_SOURCES[i];
    return s ? s.tag + ' ' + s.name : '未知线路';
  }

  function setProgress(ratio) {
    if (!UI.barFillEl) return;
    UI.barFillEl.style.width = Math.max(0, Math.min(1, ratio || 0)) * 100 + '%';
  }

  // 下载状态机：idle / downloading / aborted / failed
  // 按钮文案与进度条显隐都挂在这里，避免散落各处改不同步。
  // 统一的重试入口：换线路 / 点「重试」都走这里。
  // ★ 关键：上一轮可能还挂在「手动导入」对话框上（ocrLoading 未结算），
  //   直接调 initOcr 只会拿到那个还挂着的 Promise，等于点了没反应。
  //   所以先关对话框、等上一轮收尾，再重新开始。
  function retryDownload(msg) {
    const pending = ocrLoading;
    if (modelDialogCancel) {
      const cancel = modelDialogCancel;
      modelDialogCancel = null;
      try { cancel(); } catch (e) { /* 已经关了 */ }
    }
    setStatus(msg, 'busy');
    Promise.resolve(pending).catch(() => {}).then(() => {
      initOcr().then((sess) => {
        if (sess) setStatus('模型已就绪，点「一键登录」继续', 'ok');
      });
    });
  }

  function setDlState(st) {
    dlState = st;
    if (UI.barEl) UI.barEl.classList.toggle('on', st === 'downloading');
    if (st !== 'downloading') setProgress(0);
    if (!UI.abortBtn) return;
    if (st === 'downloading') { UI.abortBtn.disabled = false; UI.abortBtn.textContent = '中断'; }
    else if (st === 'aborted' || st === 'failed') { UI.abortBtn.disabled = false; UI.abortBtn.textContent = '重试'; }
    else { UI.abortBtn.disabled = true; UI.abortBtn.textContent = '中断'; }
  }

  // 在页面原生的「登录」按钮下方插一个绿色的「一键登录」，
  // 复用原生按钮的 class 保持尺寸一致，只把背景色覆盖成绿色。
  function injectQuickButton() {
    const nativeBtn = qf('#login_submit');
    if (!nativeBtn || !nativeBtn.parentNode) return;
    if (document.getElementById('hbut-quick-login')) return;

    const btn = document.createElement('a');
    btn.id = 'hbut-quick-login';
    btn.href = 'javascript:void(0);';
    btn.textContent = '一键登录';
    btn.className = nativeBtn.className;
    btn.style.cssText = [
      'background:#16a34a !important',
      'border-color:#16a34a !important',
      'color:#fff !important',
      'display:block',
      'margin-top:12px',
      'text-align:center',
      'cursor:pointer',
    ].join(';');

    // 原生按钮是 letter-spacing:12px（"登录"两个字正好视觉居中），
    // 四个字沿用就散架了。单独用 setProperty 覆盖，优先级更可靠。
    btn.style.setProperty('letter-spacing', '1px', 'important');
    btn.style.setProperty('word-spacing', 'normal', 'important');
    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      manualLogin();
    });
    nativeBtn.parentNode.insertBefore(btn, nativeBtn.nextSibling);
  }

  const DOTS = { idle: '#94a3b8', busy: '#2563eb', ok: '#16a34a', warn: '#d97706', err: '#dc2626' };

  function setStatus(text, kind) {
    if (!UI.statusEl) return;
    UI.statusEl.textContent = text;
    UI.statusEl.className = 'status' + (kind && kind !== 'busy' && kind !== 'idle' ? ' ' + kind : '');
    if (UI.dotEl) UI.dotEl.style.background = DOTS[kind || 'busy'];
    console.log('[湖工大自动登录]', text);
  }

  function setAccount(text) {
    if (UI.accountEl) UI.accountEl.textContent = text || '—';
  }

  // =========================================================================
  // 验证码动画：逐字落入 → 绿色进度条填满 → 打勾
  // ---------------------------------------------------------------------------
  // 纯装饰。任何异常、任何"输入框看不见"的情况都直接跳过并立刻返回，
  // 绝不能因为它拖住登录。动画结束时把真实值写进 input。
  // =========================================================================
  // 节奏（与 CSS 里的 delay 一一对应）。放慢一倍，让每个字符都看得清。
  const ANIM_STAGGER = 90;    // 字符之间的间隔
  const ANIM_BAR_DELAY = 430; // 进度条开始填充
  const ANIM_CHECK_DELAY = 900; // 对勾开始画
  const ANIM_TOTAL = 1400;    // 整段结束（含 0.16s 余韵）

  function animOn() {
    try {
      if (GM_getValue(K_ANIM, '1') === '0') return false;
      if (W.matchMedia && W.matchMedia('(prefers-reduced-motion: reduce)').matches) return false;
      return true;
    } catch (e) { return true; }
  }

  function animateCaptcha(text, inputEl) {
    if (!animOn() || !UI.root || !text) return Promise.resolve();

    const input = inputEl || qf('#captcha') || document.querySelector('#captcha');
    if (!input) return Promise.resolve();
    const r = input.getBoundingClientRect();
    // 看不见就别演了（滚出视口 / 隐藏）
    if (r.width < 40 || r.height < 14 || r.bottom < 0 || r.top > (W.innerHeight || 0)) {
      return Promise.resolve();
    }

    return new Promise((resolve) => {
      let layer = null;
      const done = () => {
        try { if (layer && layer.parentNode) layer.parentNode.removeChild(layer); } catch (e) {}
        try { input.value = text; } catch (e) {}
        resolve();
      };

      try {
        layer = document.createElement('div');
        layer.className = 'cap-anim';
        layer.style.left = r.left + 'px';
        layer.style.top = r.top + 'px';
        layer.style.width = r.width + 'px';
        layer.style.height = r.height + 'px';

        const chars = text.split('').map((ch, i) =>
          '<span style="animation-delay:' + (i * ANIM_STAGGER) + 'ms">' + ch + '</span>').join('');

        layer.innerHTML = chars +
          '<i class="cap-bar" style="animation-delay:' + ANIM_BAR_DELAY + 'ms"></i>' +
          '<svg class="ck" viewBox="0 0 24 24" style="animation-delay:' + ANIM_CHECK_DELAY + 'ms">' +
            '<path d="M4 12.5l5 5 11-11"/></svg>';

        UI.root.appendChild(layer);
        setTimeout(done, ANIM_TOTAL);
      } catch (e) {
        done();
      }
    });
  }

  // =========================================================================
  // 设置面板
  // =========================================================================
  function openSettings() {
    if (!UI.root) return;
    if (UI.root.getElementById('hbut-settings')) return;

    const mode = GM_getValue(K_MODE, 'edge');
    const user = GM_getValue(K_USER, '');

    const box = document.createElement('div');
    box.id = 'hbut-settings';
    box.style.cssText = `
      position: fixed; inset: 0; z-index: 2147483646; display: flex;
      align-items: center; justify-content: center; background: rgba(15,23,42,.45);
    `;
    box.innerHTML = `
      <div style="background:#fff;border-radius:12px;padding:20px 22px;width:min(360px, calc(100vw - 28px));
                  max-height:calc(100vh - 32px);overflow:auto;
                  box-shadow:0 20px 50px rgba(0,0,0,.25);color:#1e293b;
                  font:13px/1.6 -apple-system,'Microsoft YaHei',sans-serif;">
        <div style="font-size:15px;font-weight:600;margin-bottom:14px;">登录设置</div>

        <div style="font-size:12px;color:#64748b;margin-bottom:6px;">账号密码来源</div>
        <label style="display:flex;gap:8px;align-items:flex-start;padding:8px;border:1px solid #e2e8f0;
                      border-radius:6px;margin-bottom:8px;cursor:pointer;">
          <input type="radio" name="hbut-mode" value="edge" ${mode === 'edge' ? 'checked' : ''}
                 style="margin-top:2px;">
          <span><b style="font-weight:600;">用浏览器已保存的密码（自动填充）</b><br>
            <span style="font-size:11.5px;color:#64748b;">脚本不存密码。桌面端点一下账号框即可；手机端浏览器默认自动填充。</span></span>
        </label>
        <label style="display:flex;gap:8px;align-items:flex-start;padding:8px;border:1px solid #e2e8f0;
                      border-radius:6px;margin-bottom:14px;cursor:pointer;">
          <input type="radio" name="hbut-mode" value="stored" ${mode === 'stored' ? 'checked' : ''}
                 style="margin-top:2px;">
          <span><b style="font-weight:600;">脚本保存账号密码</b><br>
            <span style="font-size:11.5px;color:#64748b;">全自动，但密码明文存在篡改猴存储里。</span></span>
        </label>

        <div id="hbut-cred-fields" style="display:${mode === 'stored' ? 'block' : 'none'};">
          <div style="font-size:12px;color:#64748b;margin-bottom:4px;">学号 / 工号</div>
          <input id="hbut-u" type="text" value="${user}" autocomplete="off"
            style="width:100%;padding:9px;border:1px solid #cbd5e1;border-radius:6px;
                   font-size:16px;min-height:42px;margin-bottom:10px;">
          <div style="font-size:12px;color:#64748b;margin-bottom:4px;">密码</div>
          <input id="hbut-p" type="password" autocomplete="off" placeholder="留空则不修改"
            style="width:100%;padding:9px;border:1px solid #cbd5e1;border-radius:6px;
                   font-size:16px;min-height:42px;margin-bottom:14px;">
        </div>

        <div style="display:flex;gap:8px;">
          <button id="hbut-save" style="flex:1;padding:8px;border:0;border-radius:6px;
            background:#2563eb;color:#fff;font-size:13px;cursor:pointer;">保存</button>
          <button id="hbut-close" style="padding:8px 14px;border:1px solid #cbd5e1;border-radius:6px;
            background:#fff;font-size:13px;cursor:pointer;">取消</button>
        </div>
      </div>
    `;
    UI.root.appendChild(box);

    const fields = box.querySelector('#hbut-cred-fields');
    box.querySelectorAll('input[name="hbut-mode"]').forEach((r) => {
      r.onchange = () => { fields.style.display = r.value === 'stored' ? 'block' : 'none'; };
    });

    box.querySelector('#hbut-close').onclick = () => box.remove();
    box.querySelector('#hbut-save').onclick = () => {
      const sel = box.querySelector('input[name="hbut-mode"]:checked');
      const m = sel ? sel.value : 'edge';
      GM_setValue(K_MODE, m);

      if (m === 'stored') {
        const u = box.querySelector('#hbut-u').value.trim();
        const p = box.querySelector('#hbut-p').value;
        if (!u) { alert('请填写学号'); return; }
        GM_setValue(K_USER, u);
        if (p) GM_setValue(K_PASS, p);          // 留空表示不改密码
        setAccount(u + '（脚本保存）');
        setStatus('已保存账号，正在登录…', 'ok');
      } else {
        setAccount(IS_MOBILE ? '浏览器自动填充' : '浏览器密码管理器');
        setStatus('已切换到浏览器密码模式，刷新页面生效', 'ok');
      }
      box.remove();
      // 不在这里直接重跑：当前那轮流程可能还挂在"等账号密码"上，
      // 并行会重复提交。直接重载页面最干净 —— 脚本会带着新设置重新执行。
      setStatus('设置已保存，正在重新加载…', 'ok');
      setTimeout(() => { try { W.location.reload(); } catch (e) {} }, 300);
    };
  }

  // =========================================================================
  // IndexedDB：模型缓存
  // =========================================================================
  function idbOpen() {
    return new Promise((resolve, reject) => {
      const idb = W.indexedDB || indexedDB;
      const req = idb.open(DB_NAME, 1);
      req.onupgradeneeded = () => {
        if (!req.result.objectStoreNames.contains(DB_STORE)) req.result.createObjectStore(DB_STORE);
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbGet(key) {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
      const req = db.transaction(DB_STORE, 'readonly').objectStore(DB_STORE).get(key);
      req.onsuccess = () => resolve(req.result || null);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPut(key, value) {
    const db = await idbOpen();
    return new Promise((resolve, reject) => {
      const tx = db.transaction(DB_STORE, 'readwrite');
      tx.objectStore(DB_STORE).put(value, key);
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => reject(tx.error);
    });
  }

  // 手动导入对话框的「取消」句柄。换线路时要把这个对话框关掉，
  // 否则它会盖在面板上，用户根本点不到线路下拉。
  let modelDialogCancel = null;

  function askModelFile() {
    return new Promise((resolve) => {
      const box = document.createElement('div');
      box.id = 'hbut-model-file';
      box.style.cssText = `position:fixed;inset:0;z-index:2147483646;display:flex;
        align-items:center;justify-content:center;background:rgba(15,23,42,.45);
        font:13px/1.7 -apple-system,'Microsoft YaHei',sans-serif;`;
      box.innerHTML = `
        <div style="background:#fff;border-radius:12px;padding:22px 24px;width:min(400px, calc(100vw - 28px));
                    max-height:calc(100vh - 32px);overflow:auto;
                    box-shadow:0 20px 50px rgba(0,0,0,.25);color:#1e293b;">
          <div style="font-size:15px;font-weight:600;margin-bottom:8px;">导入识别模型</div>
          <div style="color:#475569;margin-bottom:12px;">
            验证码识别在浏览器里完成，需要一个 5MB 的模型文件。选一次，以后不用再选。
          </div>
          <div style="font-size:12px;color:#64748b;background:#f1f5f9;padding:9px;border-radius:6px;
                      margin-bottom:12px;word-break:break-all;font-family:Consolas,monospace;">
            models\\captcha_cropped.onnx
          </div>
          <input id="hbut-mf" type="file" accept=".onnx" style="width:100%;margin-bottom:14px;">
          <div style="display:flex;gap:8px;">
            <button id="hbut-mok" style="flex:1;padding:8px;border:0;border-radius:6px;
              background:#2563eb;color:#fff;cursor:pointer;">导入</button>
            <button id="hbut-mno" style="padding:8px 14px;border:1px solid #cbd5e1;border-radius:6px;
              background:#fff;cursor:pointer;">取消</button>
          </div>
        </div>`;
      document.body.appendChild(box);

      box.querySelector('#hbut-mno').onclick = () => { box.remove(); resolve(null); };
      box.querySelector('#hbut-mok').onclick = async () => {
        const f = box.querySelector('#hbut-mf').files[0];
        if (!f) { alert('请先选择文件'); return; }
        try {
          const buf = await f.arrayBuffer();
          await idbPut(DB_KEY, buf);
          box.remove();
          resolve(buf);
        } catch (e) { alert('读取失败：' + e.message); }
      };
      modelDialogCancel = () => { try { box.remove(); } catch (e) {} resolve(null); };
    });
  }

  // =========================================================================
  // OCR
  // =========================================================================
  let ocrSession = null;

  // IndexedDB 是按 origin 隔离的：auth.hbut.edu.cn 和 epay.hbut.edu.cn 各存一份，
  // 所以在第二个站点上会重新下 5MB。篡改猴存储是全局的，拿它做一层镜像，
  // 第一次下完就写进去，之后哪个站点都能直接用。
  function bufToB64(buf) {
    const u8 = new Uint8Array(buf);
    const CH = 0x8000;                    // 分块，别让 apply 的参数个数爆掉
    let s = '';
    for (let i = 0; i < u8.length; i += CH) {
      s += String.fromCharCode.apply(null, u8.subarray(i, i + CH));
    }
    return btoa(s);
  }

  function b64ToBuf(b64) {
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return u8.buffer;
  }
  let modelNote = '';   // 模型来源说明，拼进「正在加载识别引擎…」那一行

  // 从 CDN 下载模型二进制。GM_xmlhttpRequest 走扩展层，
  // 不受页面 CORS 限制，所以能直接取二进制。
  //
  // 句柄存到 activeReq，面板的「中断」按钮通过 abortDownload() 调 abort()。
  // ★ 同时还要手动 reject：Tampermonkey 被 abort 后不一定触发 onabort，
  //   不主动结算的话 await 会一直悬着，中断按钮就成了摆设。
  function downloadModel(url, onProgress, timeoutMs) {
    return new Promise((resolve, reject) => {
      const done = () => { activeReq = null; activeReject = null; };
      activeReject = reject;

      const req = GM_xmlhttpRequest({
        method: 'GET',
        url,
        responseType: 'arraybuffer',
        timeout: timeoutMs || 180000,
        onprogress: (e) => {
          if (e.lengthComputable && e.total > 0) onProgress(e.loaded, e.total);
        },
        onload: (res) => {
          done();
          if (res.status !== 200) return reject(new Error('HTTP ' + res.status));
          const buf = res.response;
          if (!buf || !buf.byteLength) return reject(new Error('响应为空'));
          // 5MB 的模型，太小说明拿到的不是模型（比如 CDN 的错误页）
          if (buf.byteLength < 3 * 1024 * 1024) {
            return reject(new Error(`文件只有 ${Math.round(buf.byteLength / 1024)}KB，不像模型`));
          }
          resolve(buf);
        },
        onerror: () => { done(); reject(new Error('网络错误')); },
        ontimeout: () => { done(); reject(new Error('下载超时')); },
        onabort: () => { done(); reject(new Error('已中断')); },
      });

      activeReq = req;
    });
  }

  function abortDownload() {
    dlAborted = true;
    const r = activeReq, rj = activeReject;
    activeReq = null;
    activeReject = null;
    if (r && typeof r.abort === 'function') {
      try { r.abort(); } catch (e) { /* 已经结束了 */ }
    }
    if (rj) {
      try { rj(new Error('已中断')); } catch (e) { /* 已结算 */ }
    }
  }

  // npm 包是个 gzip 压缩的 tar。浏览器有原生 DecompressionStream 能解 gzip，
  // tar 本身格式很简单（512 字节头 + 内容补齐到 512），手写几十行就够。
  async function extractOnnxFromTgz(buf) {
    if (typeof DecompressionStream === 'undefined') {
      throw new Error('浏览器不支持 DecompressionStream');
    }
    const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
    const tar = await new Response(stream).arrayBuffer();
    const u8 = new Uint8Array(tar);
    const dec = new TextDecoder();

    let off = 0;
    while (off + 512 <= u8.length) {
      const name = dec.decode(u8.subarray(off, off + 100)).replace(/\0[\s\S]*$/, '');
      if (!name) break;   // 连续的 0 表示归档结束

      // tar 头里文件大小是偏移 124 处、12 字节的八进制字符串
      const sizeField = dec.decode(u8.subarray(off + 124, off + 136))
        .replace(/\0[\s\S]*$/, '').trim();
      const size = parseInt(sizeField, 8) || 0;

      if (/captcha_cropped\.onnx$/.test(name)) {
        return u8.slice(off + 512, off + 512 + size).buffer;
      }
      // 内容长度要补齐到 512 的整数倍
      off += 512 + Math.ceil(size / 512) * 512;
    }
    throw new Error('压缩包里没找到模型文件');
  }

  // 下载中的状态行：线路 · 百分比 · 已下载/总量 · 速度 · 已用时间
  function dlStatusText(src, k, total, loaded, totalBytes, started) {
    const secs = (Date.now() - started) / 1000;
    const mb = (n) => (n / 1048576).toFixed(1);
    const parts = [];
    if (totalBytes) {
      parts.push(Math.round((loaded / totalBytes) * 100) + '%');
      parts.push(mb(loaded) + '/' + mb(totalBytes) + 'M');
    }
    if (secs > 0.3) parts.push(mb(loaded / secs) + 'M/s');
    parts.push(secs.toFixed(1) + 's');
    // 三行：第几条 → 哪条线路 → 进度。比挤成一行好读，也不会被随机断词。
    return `正在下载模型（${k + 1}/${total}）` + '\n' + `${src.tag} ${src.name}` + '\n' + parts.join(' · ');
  }

  // 并发保护：换线路 / 手动重试可能和正在跑的那一轮撞上，
  // 撞上就复用同一个 Promise，绝不并行下载两份。
  function initOcr() {
    if (ocrSession) return Promise.resolve(ocrSession);
    if (ocrLoading) return ocrLoading;
    ocrLoading = _initOcr().finally(() => { ocrLoading = null; });
    return ocrLoading;
  }

  async function _initOcr() {
    if (typeof ort === 'undefined') {
      setStatus('onnxruntime 加载失败，检查能否访问 npmmirror', 'err');
      return null;
    }

    let buf = await idbGet(DB_KEY);

    // 本 origin 的 IndexedDB 没有 → 先看共享镜像（别的站点下过的）
    if (!buf) {
      try {
        const b64 = GM_getValue(K_MODEL_B64, '');
        if (b64 && b64.length > 1000000) {       // 太短说明是坏数据
          setStatus('正在从本地共享缓存读取模型…', 'busy');
          buf = b64ToBuf(b64);
          try { await idbPut(DB_KEY, buf); } catch (e) { /* 存不进就只用内存 */ }
        }
      } catch (e) { /* 存储不可用，走下载 */ }
    }

    const fromCache = !!buf;

    if (!buf) {
      const picked = GM_getValue(K_SRC, '');

      // ---- 手动导入：不碰网络 ----
      if (picked === 'manual') {
        setStatus('已选择「手动导入」，请选择模型文件', 'warn');
        buf = await askModelFile();
        if (!buf) {
          setDlState('failed');
          setStatus('没有模型，无法自动识别验证码', 'err');
          return null;
        }
        try { await idbPut(DB_KEY, buf); } catch (e) { /* 存不进就只在内存里用 */ }
      } else {
        // ---- 自动 = 五条依次试；指定线路 = 只试那一条 ----
        let idxs = picked === ''
          ? MODEL_SOURCES.map((_, i) => i)
          : [parseInt(picked, 10)].filter((n) => n >= 0 && n < MODEL_SOURCES.length);
        // 存了个越界的值（换过版本 / 手改过存储）就退回自动，别让列表为空
        if (!idxs.length) idxs = MODEL_SOURCES.map((_, i) => i);

        dlAborted = false;
        setDlState('downloading');

        let lastErr = '';
        for (let k = 0; k < idxs.length; k++) {
          if (dlAborted) break;
          const i = idxs[k];
          const src = MODEL_SOURCES[i];
          const started = Date.now();
          let painted = 0;

          try {
            const raw = await downloadModel(src.url, (loaded, total) => {
              const now = Date.now();
              if (now - painted < 150) return;      // 限流，别把面板刷爆
              painted = now;
              setProgress(total ? loaded / total : 0);
              setStatus(dlStatusText(src, k, idxs.length, loaded, total, started), 'busy');
            }, src.timeout);

            if (src.tgz) {
              setStatus('正在解压模型…', 'busy');
              buf = await extractOnnxFromTgz(raw);
            } else {
              buf = raw;
            }
            await idbPut(DB_KEY, buf);
            // 镜像到篡改猴存储，别的站点就不用再下这 5MB 了
            try { GM_setValue(K_MODEL_B64, bufToB64(buf)); } catch (e) { /* 配额满了就算了 */ }
            setDlState('idle');
            // ★ 不要在这里单独写一行「模型就绪」——紧接着就会 setStatus('正在加载识别引擎…')，
            //   那一行活不过一帧，用户根本看不见。把来源并进下一步的状态里。
            modelNote = `${(buf.byteLength / 1048576).toFixed(1)} MB，来自 ${src.tag} ${src.name}`;
            break;
          } catch (e) {
            if (dlAborted) break;
            lastErr = e.message;
            console.warn('[湖工大自动登录] 下载失败', src.url, e.message);
            if (k < idxs.length - 1) {
              setStatus(`${src.tag} ${src.name} 失败（${e.message}），换下一条…`, 'warn');
              await sleep(500);
            }
          }
        }

        // ---- 用户中断 ----
        if (dlAborted) {
          if (restartAfterAbort) {
            // 中断是为了换线路：直接按新选择重来。
            // ★ 这里必须调 _initOcr 而不是 initOcr —— ocrLoading 此刻正指向
            //   本轮的 Promise，调 initOcr 会拿到自己，await 自己 = 死锁。
            restartAfterAbort = false;
            return _initOcr();
          }
          setDlState('aborted');
          setStatus('已中断下载。可换一条线路，或点「重试」', 'warn');
          return null;
        }

        // ---- 全部失败 -> 手动导入兜底 ----
        if (!buf) {
          setDlState('failed');
          const why = idxs.length === 1
            ? '这条线路不可用（' + lastErr + '）。换一条线路，或改成「自动」'
            : '所有线路都失败了（' + lastErr + '）。可在「线路」里换一条，或选「手动导入文件」';
          setStatus('模型下载失败：' + why, 'err');
          buf = await askModelFile();
          if (!buf) { setStatus('没有模型，无法自动识别验证码', 'err'); return null; }
          try { await idbPut(DB_KEY, buf); } catch (e) { /* 同上 */ }
        }
      }
    }

    ort.env.wasm.wasmPaths = chrome.runtime.getURL('vendor/ort/');
    ort.env.wasm.numThreads = 1;

    if (!modelNote) modelNote = fromCache ? '本地缓存' : '';
    setStatus('正在加载识别引擎…' + (modelNote ? `（模型 ${modelNote}）` : ''), 'busy');
    try {
      ocrSession = await ort.InferenceSession.create(buf, {
        executionProviders: ['wasm'],
        graphOptimizationLevel: 'basic',
      });
      return ocrSession;
    } catch (e) {
      // 模型文件坏了（下载不完整 / 选错文件）。清掉缓存，下次重新来。
      console.error('[湖工大自动登录] 模型加载失败', e);
      try { await idbPut(DB_KEY, null); } catch (_) {}
      setStatus(
        (fromCache ? '本地缓存的模型损坏，已清除，刷新页面会重新下载' : '模型文件无效：' + e.message),
        'err');
      return null;
    }
  }

  function preprocess(imgEl) {
    const H = 64;
    // 图没加载出来（naturalWidth=0）就别算宽高比了，否则会除零得到 Infinity
    if (!imgEl.naturalWidth || !imgEl.naturalHeight) {
      throw new Error('验证码图片没加载出来');
    }
    const Wd = Math.max(1, Math.round(imgEl.naturalWidth * (H / imgEl.naturalHeight)));
    const c = document.createElement('canvas');
    c.width = Wd; c.height = H;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(imgEl, 0, 0, Wd, H);

    const px = ctx.getImageData(0, 0, Wd, H).data;
    const data = new Float32Array(H * Wd);
    for (let i = 0; i < H * Wd; i++) {
      data[i] = (0.299 * px[i * 4] + 0.587 * px[i * 4 + 1] + 0.114 * px[i * 4 + 2]) / 255;
    }
    return { data, W: Wd, H };
  }

  function ctcDecode(tensor) {
    const dims = tensor.dims;      // [seq, 1, classes]
    const steps = dims[0], classes = dims[2], data = tensor.data;
    let text = '', prev = -1;
    for (let t = 0; t < steps; t++) {
      let best = 0, bestV = -Infinity;
      const base = t * classes;
      for (let c = 0; c < classes; c++) {
        const v = data[base + c];
        if (v > bestV) { bestV = v; best = c; }
      }
      if (best !== prev && best !== 0) text += CHARSET[best] || '';
      prev = best;
    }
    return text;
  }

  async function recognize(session, imgEl) {
    const { data, W: wd, H } = preprocess(imgEl);
    const out = await session.run({ input1: new ort.Tensor('float32', data, [1, 1, H, wd]) });
    return ctcDecode(out[session.outputNames[0]]);
  }

  // =========================================================================
  // CARSI 联邦认证：自动选中湖北工业大学
  // ---------------------------------------------------------------------------
  // 完整链路：
  //   资源站 → ds.carsi.edu.cn（选学校）→ idp.hbut.edu.cn → auth.hbut.edu.cn
  // 选校页把 IdP 列表放在全局 IdPList 里，选中靠全局函数 user_select(entityID)：
  // 它把 entityID 写进 #hid-inp，然后提交 #idpForm → 跳到本校 IdP。
  // 所以这里只需要在页面加载后替用户「点」一下，后面的 CAS 登录脚本自己会接上。
  // =========================================================================
  function carsiFallback() {
    try {
      const form = document.getElementById('idpForm');
      const inp = document.getElementById('hid-inp');
      if (!form || !inp) return false;
      inp.value = CARSI_ENTITY;
      form.submit();
      return true;
    } catch (e) { return false; }
  }

  // 'auto' | 'button' | 'off'。旧值 '1' / '0' 也认。
  function carsiMode() {
    let v = 'auto';
    try { v = GM_getValue(K_CARSI, 'auto'); } catch (e) {}
    if (v === '0' || v === 'off') return 'off';
    if (v === 'button') return 'button';
    return 'auto';
  }

  function carsiLabel(mode) {
    return mode === 'off' ? '关闭' : mode === 'button' ? '只显示按钮' : '自动选中';
  }

  // 选中本校 IdP。user_select 会提交表单跳转，正常情况下这个函数不会返回。
  function carsiSelect() {
    try {
      if (typeof W.user_select === 'function') {
        // 第二个参数是「记住选择」，传 false：不往 carsi.edu.cn 写持久 cookie
        W.user_select(CARSI_ENTITY, false);
        return true;
      }
    } catch (e) { /* 落到兜底 */ }
    return carsiFallback();
  }

  // 只在页面右下角放一个按钮，点一下才选。用页面 DOM + 内联样式，
  // 因为选校页没有控制面板（没有登录表单，面板没意义）。
  function mountCarsiButton() {
    if (document.getElementById('hbut-carsi-btn')) return;
    if (!document.body) return;

    const btn = document.createElement('button');
    btn.id = 'hbut-carsi-btn';
    btn.type = 'button';
    btn.textContent = '选湖工大';
    btn.title = '选中湖北工业大学并继续登录';
    btn.style.cssText = [
      'position:fixed', 'right:16px', 'bottom:16px', 'z-index:2147483647',
      'padding:11px 20px', 'border:0', 'border-radius:999px',
      'background:#16a34a', 'color:#fff', 'font-size:14px', 'font-weight:600',
      'font-family:-apple-system,"Microsoft YaHei",sans-serif',
      'box-shadow:0 6px 20px rgba(22,163,74,.35)', 'cursor:pointer',
      'line-height:1.2', 'min-height:44px',
    ].join(';');

    btn.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      btn.disabled = true;
      btn.textContent = '正在跳转…';
      btn.style.opacity = '.75';
      carsiSelect();
      // 状态异常时页面不提交，等 2.5 秒兜底
      setTimeout(() => {
        try {
          if (W.location.hostname !== 'ds.carsi.edu.cn') return;
          if (!carsiFallback()) { btn.disabled = false; btn.textContent = '选湖工大'; btn.style.opacity = ''; }
        } catch (err) {}
      }, 2500);
    });

    document.body.appendChild(btn);
  }

  async function runCarsi() {
    const mode = carsiMode();
    if (mode === 'off') return;

    // 只有从资源站跳过来（URL 带 entityID / return）才介入。
    // 直接打开 ds.carsi.edu.cn 首页时不动作，免得用户想看别的学校也被跳走。
    const q = (W.location && W.location.search) || '';
    if (!/[?&](entityID|return)=/.test(q)) return;

    if (mode === 'button') {
      await waitFor(() => document.body, 8000);
      mountCarsiButton();
      return;
    }

    // user_select 来自页面的 carsilogin-check.js，可能比脚本晚一点就绪
    const ready = await waitFor(() => typeof W.user_select === 'function', 8000);
    if (!ready) { carsiFallback(); return; }

    carsiSelect();

    // user_select 在 IdP 状态异常时会弹窗并直接 return（不提交表单）。
    // 等 2.5 秒还在这个页面，就绕过状态检查直接提交 —— 那是「提示风险但允许继续」的语义。
    setTimeout(() => {
      try {
        if (W.location.hostname !== 'ds.carsi.edu.cn') return;
        if (document.getElementById('hid-inp')) carsiFallback();
      } catch (e) {}
    }, 2500);
  }

  // =========================================================================
  // 页面交互
  // =========================================================================
  const captchaImg = () => qf('#captchaImg') || document.querySelector('#captchaImg');

  function refreshCaptcha() {
    return new Promise((resolve) => {
      const img = captchaImg();
      if (!img) return resolve(null);
      let done = false;
      const fin = () => { if (!done) { done = true; resolve(img); } };
      img.addEventListener('load', fin, { once: true });
      img.addEventListener('error', fin, { once: true });
      img.src = '/authserver/getCaptcha.htl?t=' + Date.now() + Math.floor(Math.random() * 1000);
      setTimeout(fin, 4000);
    });
  }

  function prepareInputs() {
    const u = qf('#username');
    const p = qf('#password');
    if (u) { u.setAttribute('autocomplete', 'username'); u.removeAttribute('readonly'); }
    if (p) {
      p.setAttribute('autocomplete', 'current-password');
      p.removeAttribute('readonly');
      p.removeAttribute('disabled');
    }
  }

  function fillStored() {
    const u = qf('#username');
    const p = qf('#password');
    const user = GM_getValue(K_USER, '');
    const pass = GM_getValue(K_PASS, '');
    if (!user || !pass) return false;
    u.value = user;
    p.value = pass;
    u.dispatchEvent(new Event('input', { bubbles: true }));
    p.dispatchEvent(new Event('input', { bubbles: true }));
    return true;
  }

  function waitCredentials(timeout) {
    return new Promise((resolve) => {
      const t0 = Date.now();
      (function poll() {
        const u = qf('#username');
        const p = qf('#password');
        if (u && p && u.value.trim() && p.value) return resolve(true);
        if (Date.now() - t0 > timeout) return resolve(false);
        setTimeout(poll, 200);
      })();
    });
  }

  function submitWith(captcha) {
    const encrypt = getEncryptFn();
    if (!encrypt) {
      setStatus('页面加密函数不可用，无法提交', 'err');
      return false;
    }
    const form = qf('');
    const pwdEl = qf('#password');
    if (!form || !pwdEl) { setStatus('找不到登录表单，无法提交', 'err'); return false; }
    const salt = (qf('#pwdEncryptSalt') || {}).value || '';
    const saltEl = qf('#saltPassword');
    if (saltEl) saltEl.value = encrypt(pwdEl.value, salt);
    const capEl = qf('#captcha');
    if (capEl) capEl.value = captcha;
    pwdEl.disabled = true;
    form.submit();
    return true;
  }

  function readState() {
    try { return JSON.parse(W.sessionStorage.getItem(K_STATE) || 'null') || { submit: 0 }; }
    catch (e) { return { submit: 0 }; }
  }
  function writeState(s) {
    try { W.sessionStorage.setItem(K_STATE, JSON.stringify(s)); } catch (e) {}
  }

  function failTip() {
    // 电脑端错误提示在 #showErrorTip，手机端在 #formErrorTip2，两个都查
    const ids = ['#showErrorTip', '#formErrorTip2'];
    for (const id of ids) {
      const el = qf(id) || document.querySelector(id);
      const t = el ? (el.innerText || el.textContent || '').trim() : '';
      if (t) return t;
    }
    return '';
  }

  // =========================================================================
  // epay 流程（http://epay.hbut.edu.cn/）
  // ---------------------------------------------------------------------------
  // 和 CAS 完全不同的机制，所以单开一条路：
  //   - 独立 ASP.NET 表单，字段 #txt_yhm / #txt_pwd / #txt_yzm
  //   - 验证码是 <img id="Image1" src="validate.aspx?...">，同源，可以直接 canvas 取像素
  //   - 登录按钮 #ImageButton1 的 onclick 里做 RSA 加密（有 #pbk 才加密），
  //     所以**点按钮**就行，不要自己拼请求
  //   - 站点只开 80 端口，443 不通
  //
  // 验证码特点：4 位、全大写。实测现有模型字符全对、只是大小写不稳，
  // 所以统一 toUpperCase()。
  // =========================================================================
  const E_USER = '#txt_yhm', E_PASS = '#txt_pwd', E_CODE = '#txt_yzm';
  const E_IMG = '#Image1', E_BTN = '#ImageButton1';
  const EPAY_MAX_TRIES = 2;       // 自动最多试几次，避免把账号试锁
  const EPAY_STATE_TTL = 120000;  // 计数有效期，过了就重新算

  function readEpayState() {
    try {
      const st = JSON.parse(W.sessionStorage.getItem(K_EPAY) || 'null');
      if (st && typeof st.ts === 'number' && Date.now() - st.ts < EPAY_STATE_TTL) return st;
    } catch (e) { /* 隐私模式等 */ }
    return { tries: 0, ts: Date.now() };
  }

  function writeEpayState(tries) {
    try { W.sessionStorage.setItem(K_EPAY, JSON.stringify({ tries: tries, ts: Date.now() })); }
    catch (e) { /* 忽略 */ }
  }

  // 等浏览器把账号密码自动填进来（和 CAS 那边同一个思路）
  async function waitEpayCreds(ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      const u = $(E_USER), p = $(E_PASS);
      if (u && p && u.value.trim() && p.value) return true;
      await sleep(300);
    }
    return false;
  }

  async function recognizeEpayCaptcha(session) {
    const img = $(E_IMG);
    if (!img) return '';
    if (!img.complete || !img.naturalWidth) {
      await waitFor(() => img.complete && img.naturalWidth, 3000);
    }
    let text = '';
    try { text = await recognize(session, img); } catch (e) { text = ''; }
    return (text || '').toUpperCase();
  }

  // 换一张验证码（换图不消耗失败次数）
  async function refreshEpayCaptcha() {
    const img = $(E_IMG);
    if (!img) return;
    const p = new Promise((resolve) => {
      const fin = () => resolve();
      img.addEventListener('load', fin, { once: true });
      img.addEventListener('error', fin, { once: true });
      setTimeout(fin, 3000);
    });
    img.src = 'validate.aspx?' + Date.now() + Math.floor(Math.random() * 1000);
    await p;
    await sleep(120);
  }

  async function runEpayFlow(manual) {
    await waitFor(() => document.body, 10000);

    // ★ 脚本匹配 epay 的所有页面，但只有登录页该介入。
    //   登录后进到缴费首页还弹面板、还白等 8 秒，会很烦。
    //   所以先快速探一下有没有登录表单，没有就静默退出。
    const isLoginPage = await waitFor(() => $(E_USER) && $(E_PASS), 3000);
    if (!isLoginPage) return;

    buildPanel();

    const ready = await waitFor(
      () => $(E_USER) && $(E_PASS) && $(E_CODE) && $(E_IMG), 8000);
    if (!ready) {
      setStatus('epay 登录表单不完整（缺验证码框或图片）', 'warn');
      return;
    }

    const st = readEpayState();
    if (!manual && st.tries >= EPAY_MAX_TRIES) {
      setStatus('自动试了 ' + st.tries + ' 次都没成功，请手动登录（可能是账号或密码不对）', 'err');
      return;
    }

    // ---- 账号密码 ----
    const mode = GM_getValue(K_MODE, 'edge');
    if (mode === 'stored') {
      const user = GM_getValue(K_USER, '');
      const pass = GM_getValue(K_PASS, '');
      if (!user || !pass) {
        setAccount('未设置');
        setStatus('还没保存账号密码，请点「设置」填写', 'warn');
        openSettings();
        return;
      }
      setAccount(user + '（脚本保存）');
      $(E_USER).value = user;
      $(E_PASS).value = pass;
    } else {
      setAccount('浏览器密码管理器');
      setStatus('请点账号框，选择浏览器保存的账号密码', 'warn');
      const ok = await waitEpayCreds(20000);
      if (!ok) {
        setStatus('没等到账号密码。可以点「设置」改用脚本保存，或手动登录', 'warn');
        return;
      }
      setAccount(($(E_USER).value || '已填充'));
    }

    // ---- 验证码 ----
    setStatus('正在准备识别引擎…', 'busy');
    const session = await initOcr();
    if (!session) return;

    let text = await recognizeEpayCaptcha(session);
    if (text.length !== 4) {
      setStatus('第一张没认准（' + (text || '空') + '），换一张…', 'warn');
      await refreshEpayCaptcha();
      text = await recognizeEpayCaptcha(session);
    }
    if (text.length !== 4) {
      setStatus('验证码没认出来（' + (text || '空') + '），请手动输入后点登录', 'err');
      try { $(E_CODE).focus(); } catch (e) {}
      return;
    }

    // ---- 填 → 动画 → 提交 ----
    setStatus('识别到验证码 ' + text + '，正在提交…', 'busy');
    await animateCaptcha(text, $(E_CODE));
    await playSuccessOverlay();
    try { $(E_CODE).value = text; } catch (e) {}
    writeEpayState(st.tries + 1);
    const btn = $(E_BTN);
    if (btn) btn.click();
    else setStatus('找不到登录按钮', 'err');
  }

  // =========================================================================
  // 教务系统流程（jwxt.hbut.edu.cn / hbut.jw.chaoxing.com）
  // ---------------------------------------------------------------------------
  // 超星教务系统的登录页有「账号登录 / 统一认证」两套入口，默认停在账号登录页签。
  // 点「统一认证」后跳 /admin/caslogin → 302 到
  //   https://auth.hbut.edu.cn/authserver/login?service=https%3A%2F%2Fjwxt.hbut.edu.cn%2Fadmin%2Fcaslogin
  // 后面的验证码识别与提交由 CAS 流程接手，登录成功后 CAS 再跳回教务系统。
  // 所以这里只做一件事：替用户选「统一认证登录」并跳过去。
  //
  // 两个域名返回的是同一套页面（实测逐字节一致，只有 hostname 不同），流程完全一样。
  //
  // 页面上的入口有几种形态：
  //   ① 页签 <li class="tit-sfkqcas" data-jump-timing="1" data-jump-url="/admin/caslogin"><a>统一认证</a></li>
  //      —— 点击后页面自己的 jQuery 处理器执行 window.location.href = jumpUrl
  //   ② 页签没有 data-jump-timing（或不是 1）：点击只是切到 .box-sfkqcas 面板，
  //      面板里才有 <a class="btn-tyrz" href="/admin/caslogin">统一认证登录</a>
  //   ③ 后台把统一认证关了：两种入口都没有 —— 不硬来，提示用户手动登录
  // =========================================================================
  const JWXT_CAS_PATH = '/admin/caslogin';
  const JWXT_MAX_TRIES = 2;       // 自动跳转最多几次，防止 CAS 登录失败后无限来回跳
  const JWXT_STATE_TTL = 120000;  // 计数有效期，过了就重新算

  function isJwxtLoginPage() {
    // @match 已经限制到 /admin/login*，这里再判一次，防页面内跳转后误动作
    return /\/admin\/login/.test((W.location && W.location.pathname) || '');
  }

  function readJwxtState() {
    try {
      const st = JSON.parse(W.sessionStorage.getItem(K_JWXT) || 'null');
      if (st && typeof st.ts === 'number' && Date.now() - st.ts < JWXT_STATE_TTL) return st;
    } catch (e) { /* 隐私模式等 */ }
    return { tries: 0, ts: Date.now() };
  }

  function writeJwxtState(tries) {
    try { W.sessionStorage.setItem(K_JWXT, JSON.stringify({ tries: tries, ts: Date.now() })); }
    catch (e) { /* 忽略 */ }
  }

  // 找「统一认证」入口：页签 → 带 caslogin 链接的按钮 → 文字匹配兜底
  function findJwxtCasEntry() {
    const tab = document.querySelector('li.tit-sfkqcas');
    if (tab) return tab;
    const link = document.querySelector('a.btn-tyrz[href], a[href*="' + JWXT_CAS_PATH + '"]');
    if (link) return link;
    const cands = document.querySelectorAll('.hd li, .bd a, .bd button');
    for (const el of cands) {
      const t = (el.textContent || '').replace(/\s+/g, '');
      if (t === '统一认证' || t === '统一认证登录') return el;
    }
    return null;
  }

  // 跳统一认证前把 Referer 关掉。
  // 实测：同一个 /admin/caslogin 跳转，CAS 服务器对来自 hbut.jw.chaoxing.com 的
  // Referer 返回 404（浏览器落到错误页），对 jwxt.hbut.edu.cn 的 Referer 返回 200。
  // 页面本身带 <meta name="referrer" content="origin">，浏览器会带上 chaoxing 源；
  // 改成 no-referrer 后请求不带 Referer，两个域名都能正常到 CAS 登录页。
  function suppressReferrer() {
    try {
      const metas = document.querySelectorAll('meta[name="referrer"]');
      if (metas.length) {
        for (const m of metas) m.setAttribute('content', 'no-referrer');
      } else if (document.head) {
        const m = document.createElement('meta');
        m.name = 'referrer';
        m.content = 'no-referrer';
        document.head.appendChild(m);
      }
    } catch (e) {}
  }

  async function runJwxtFlow(manual) {
    await waitFor(() => document.body, 10000);
    if (!isJwxtLoginPage()) return;

    buildPanel();
    setAccount('教务系统 · 统一认证');

    // 页签是页面自己的 jQuery ready 里渲染的（initWjmmField），可能比脚本晚一点
    const entry = await waitFor(findJwxtCasEntry, 5000);
    if (!entry) {
      setStatus('没找到「统一认证登录」入口（教务系统可能没开统一认证），请用账号密码手动登录', 'warn');
      return;
    }

    const st = readJwxtState();
    if (!manual && st.tries >= JWXT_MAX_TRIES) {
      setStatus(`已自动跳转统一认证 ${st.tries} 次仍未登录成功，请手动点「统一认证登录」`, 'err');
      return;
    }

    if (!manual) writeJwxtState(st.tries + 1);
    setStatus('正在选择「统一认证登录」…', 'busy');
    suppressReferrer();
    try { entry.click(); } catch (e) {}

    // ① 页签带 data-jump-timing=1 时，点击后页面自己就跳走了。
    // ② 如果点击只是切到了统一认证面板（没跳），再点面板里的「统一认证登录」。
    // ③ 页面脚本没接住（jQuery 没加载等），直接访问 /admin/caslogin —— 它 302 到统一认证。
    setTimeout(() => {
      try {
        if (!isJwxtLoginPage()) return;
        const link = document.querySelector('a[href*="' + JWXT_CAS_PATH + '"]');
        if (link) link.click();
      } catch (e) {}
    }, 900);
    setTimeout(() => {
      try {
        if (!isJwxtLoginPage()) return;
        setStatus('正在跳转统一认证…', 'busy');
        W.location.href = JWXT_CAS_PATH;
      } catch (e) {}
    }, 2200);
  }

  // =========================================================================
  // 主流程
  // =========================================================================
  let running = false;

  async function runFlow(opts) {
    const manual = !!(opts && opts.manual);
    if (running) {
      // 手动触发时如果上一轮还没结束，不能并行跑（会把验证码提交两次）
      if (manual) setStatus('正在自动登录中，请稍候…', 'warn');
      return;
    }
    running = true;

    // 教务系统：只负责跳统一认证，后面交给 auth 的 CAS 流程
    if (SITE === 'jwxt') {
      try {
        await runJwxtFlow(manual);
      } catch (e) {
        console.error('[湖工大自动登录] 教务系统流程出错', e);
        setStatus('教务系统流程出错：' + (e && e.message ? e.message : e), 'err');
      } finally {
        running = false;
      }
      return;
    }

    // epay 是完全独立的机制，走另一条路
    if (SITE === 'epay') {
      try {
        await runEpayFlow(manual);
      } catch (e) {
        console.error('[湖工大自动登录] epay 流程出错', e);
        setStatus('epay 流程出错：' + (e && e.message ? e.message : e), 'err');
      } finally {
        running = false;
      }
      return;
    }

    try {
      await waitFor(() => document.body, 10000);
      buildPanel();

      const formReady = await waitFor(() => qf('#username') && qf('#password'));
      if (!formReady) {
        setStatus('当前不是账号密码登录页', 'warn');
        return;
      }

      // 按钮尽早插上，后面不管走到哪一步都留着手动入口
      injectQuickButton();

      // 沙箱问题：必须用 unsafeWindow 拿页面函数
      const encrypt = await waitFor(() => getEncryptFn(), 10000);
      if (!encrypt) {
        setStatus('页面加密脚本没加载出来（可能被网络拦截），请手动登录', 'err');
        return;
      }

      const state = readState();
      const tip = failTip();

      if (tip) {
        if (/图形动态码|验证码/.test(tip)) {
          setStatus('验证码没认对，换一张重试…', 'warn');
          await sleep(300);
        } else if (/用户名|密码|账号|锁定|冻结/.test(tip)) {
          setStatus('账号或密码不对：' + tip, 'err');
          setAccount('⚠ 凭据有误，请点「设置」更新');
          try { W.sessionStorage.removeItem(K_STATE); } catch (e) {}
          return;
        }
      }

      if (state.submit >= MAX_SUBMIT) {
        setStatus(`试了 ${state.submit} 次都没成功，请手动登录`, 'err');
        try { W.sessionStorage.removeItem(K_STATE); } catch (e) {}
        return;
      }

      prepareInputs();

      // ---- 账号密码 ----
      const mode = GM_getValue(K_MODE, 'edge');
      let credOk = false;

      if (mode === 'stored') {
        const user = GM_getValue(K_USER, '');
        setAccount(user ? user + '（脚本保存）' : '未设置');
        if (!user || !GM_getValue(K_PASS, '')) {
          setStatus('还没保存账号密码，请点「设置」填写', 'warn');
          openSettings();
          return;
        }
        fillStored();
        credOk = true;
      } else {
        setAccount(IS_MOBILE ? '浏览器自动填充' : '浏览器密码管理器');
        const uEl = qf('#username');
        if (IS_MOBILE) {
          // 手机端浏览器默认自动填充，不用手动点选，安静等它填好即可
          setStatus('正在等待浏览器自动填充账号密码…', 'busy');
          credOk = await waitCredentials(WAIT_CRED_MS);
          // 万一没自动填充，轻触账号框唤起填充面板，再等一轮
          if (!credOk && uEl) { try { uEl.focus(); } catch (e) {} credOk = await waitCredentials(6000); }
        } else {
          if (uEl && !uEl.value) { try { uEl.focus(); } catch (e) {} }
          setStatus('请点账号框，选择浏览器保存的账号密码', 'warn');
          credOk = await waitCredentials(WAIT_CRED_MS);
        }
        if (!credOk) {
          setStatus('没等到账号密码。可以点「设置」改用脚本保存账号，或手动登录', 'warn');
          return;
        }
        setAccount((qf('#username') || {}).value || '已填充');
      }

      // ---- OCR 与识别 ----
      setStatus('正在准备识别引擎…', 'busy');
      const session = await initOcr();
      if (!session) return;

      let captcha = '', best = '';
      for (let i = 0; i < MAX_CAPTCHA_TRY; i++) {
        const img = captchaImg();
        if (!img) { setStatus('页面上找不到验证码图片', 'err'); return; }

        if (i > 0) await refreshCaptcha();
        else if (!img.complete || !img.naturalWidth) {
          await waitFor(() => img.complete && img.naturalWidth, 3000);
        }

        let text = '';
        try { text = await recognize(session, img); }
        catch (e) { setStatus('识别出错：' + e.message, 'err'); continue; }

        if (text.length === 4) { captcha = text; break; }
        if (text && !best) best = text;
        setStatus(`识别结果异常（${text || '空'}），换一张…`, 'warn');
      }

      if (!captcha) {
        if (!best) {
          setStatus('验证码识别不出来，请手动输入后点「立即登录」', 'err');
          const cap = qf('#captcha');
          if (cap) cap.focus();
          return;
        }
        captcha = best;
      }

      setStatus(`识别到验证码 ${captcha}，正在提交…`, 'busy');
      await animateCaptcha(captcha);          // 纯装饰，失败也照常提交
      await playSuccessOverlay();             // 乐观：播完再提交
      writeState({ submit: state.submit + 1, ts: Date.now() });
      await sleep(60);
      if (submitWith(captcha)) setStatus(`已提交（${captcha}），等待服务器响应…`, 'ok');
    } finally {
      running = false;
    }
  }

  // 手动触发一次（页面上的绿色「一键登录」按钮）
  async function manualLogin() {
    const u = qf('#username');
    const p = qf('#password');
    if (!u || !p) { setStatus('不在登录页，无法执行', 'err'); return; }

    // 没填账号密码就别往下跑，不然会白等 60 秒
    if (!u.value.trim() || !p.value) {
      setStatus('请先填写账号密码', 'warn');
      try { u.focus(); } catch (e) {}
      return;
    }

    setStatus('手动触发登录…', 'busy');
    await runFlow({ manual: true });
  }

  function skipOnce() {
    try { W.sessionStorage.setItem(K_SKIP, '1'); } catch (e) {}
    setStatus('已跳过本次自动登录，刷新页面后恢复', 'ok');
  }

  // =========================================================================
  // 菜单
  // =========================================================================
  try {
    GM_registerMenuCommand('⚙️ 打开设置面板', openSettings);
    GM_registerMenuCommand('🔄 重新导入识别模型', async () => {
      try { await idbPut(DB_KEY, null); } catch (e) {}
      try { GM_setValue(K_MODEL_B64, ''); } catch (e) {}
      ocrSession = null;
      setStatus('模型已清除（含共享缓存），刷新页面后重新下载', 'ok');
    });
    GM_registerMenuCommand('🎬 开 / 关验证码动画', () => {
      const off = GM_getValue(K_ANIM, '1') === '0';
      GM_setValue(K_ANIM, off ? '1' : '0');
      setStatus(off ? '验证码动画已开启' : '验证码动画已关闭', 'ok');
    });
    GM_registerMenuCommand('⚡ 立即登录（epay / 教务）', () => {
      if (SITE !== 'epay' && SITE !== 'jwxt') { setStatus('当前不在 epay / 教务登录页', 'warn'); return; }
      runFlow({ manual: true });
    });
    GM_registerMenuCommand('🏫 CARSI 选校：' + carsiLabel(carsiMode()) + '（点击切换）', () => {
      const next = { auto: 'button', button: 'off', off: 'auto' }[carsiMode()];
      GM_setValue(K_CARSI, next);
      if (SITE === 'carsi') {
        // 选校页没有面板，直接刷新让开关生效
        try { W.location.reload(); } catch (e) {}
      } else {
        setStatus('CARSI 选校模式：' + carsiLabel(next), 'ok');
      }
    });
    GM_registerMenuCommand('⏭️ 本次跳过自动登录', skipOnce);
  } catch (e) { /* 非篡改猴环境 */ }

  // =========================================================================
  // 启动
  // =========================================================================
  if (SITE === 'carsi') {
    // 选校页：只做「选中湖北工业大学」这一件事，不建面板
    runCarsi().catch((e) => console.error('[湖工大自动登录] CARSI 选校出错', e));
  } else if (W.sessionStorage && W.sessionStorage.getItem(K_SKIP) === '1') {
    W.sessionStorage.removeItem(K_SKIP);
    waitFor(() => document.body, 5000).then(() => {
      buildPanel();
      setStatus(SITE === 'jwxt'
        ? '本次已跳过自动跳转，可手动点面板「登录」'
        : '本次已跳过自动登录，可手动点「一键登录」', 'info');
      // 跳过自动登录，但手动入口还是留着（教务系统的手动入口在面板里）
      if (SITE !== 'jwxt') waitFor(() => qf('#login_submit'), 8000).then(injectQuickButton);
    });
  } else {
    runFlow().catch((e) => {
      console.error('[湖工大自动登录]', e);
      setStatus('脚本出错：' + e.message, 'err');
    });
  }
})();

})();
