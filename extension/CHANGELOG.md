# 更新日志 · hbut-kit 浏览器扩展

本文件记录扩展的版本变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循[语义化版本](https://semver.org/lang/zh-CN/)。

---

## [未发布]

（下次改动写在这里，发版时改成版本号 + 日期）

---

## [0.1.0] - 2026-12-21

### 新增

- 首个可加载的 Manifest V3 扩展（Edge / Chrome）：把仓库里的用户脚本整合成一个包 ——
  统一认证自动登录（`auth` / `epay` / `CARSI` / 教务登录页）、湖工大选课助手。
- 工具栏弹窗（`popup.html`）：列出并执行原脚本的菜单命令
  （打开设置面板 / 重新导入识别模型 / 开 / 关验证码动画 / 立即登录 / CARSI 选校三档 / 本次跳过）。
- 离线可用：onnxruntime-web 1.20.0（`ort.min.js` + `ort-wasm-simd-threaded.mjs/.wasm`）、
  5 MB 验证码识别模型、crypto-js 4.2.0 全部打进扩展包，首次登录不再下载 5 MB 模型。
- 发布压缩包 `dist/extension/hbut-kit-extension.zip`，Edge 开发者模式「加载解压缩的扩展」即可用。
- 标记为**测试版**：`manifest.json` 加 `version_name: "0.1.0 beta"`（`edge://extensions` 上可见），
  README 顶部注明尚未经真实账号 + 真实 Edge 手动验证。

### 实现

- `extension/src/shim.js`：把油猴 API 映射到扩展 API ——
  - `GM_getValue` / `GM_setValue` / `GM_deleteValue`：启动时一次性 `await chrome.storage.local.get(null)`
    预加载进内存，保证脚本里的同步读取；模型 base64 镜像键（约 7 MB）在扩展版里忽略（模型已内置）。
  - `GM_xmlhttpRequest`：模型下载请求全部由内置 `assets/models/captcha_cropped.onnx` 应答
    （`.tgz` 线路现场打一个最小 tar.gz），模拟进度帧，不发起任何外部请求。
  - `GM_registerMenuCommand`：收集命令，通过 `chrome.runtime.onMessage` 桥接到 popup。
  - `encryptPassword`：隔离世界看不到页面 `encrypt.js`，用 crypto-js 按同一算法复刻
    （AES-CBC-PKCS7，`randomString(64) + 密码`，key = salt.trim()，iv = randomString(16)，
    字符表与随机数取用顺序都与页面一致）。
  - `user_select`：CARSI 选校直接写 `#hid-inp` 再提交 `#idpForm`（等同脚本自带的 `carsiFallback`）。
- `content/auto-login.js` = `shim.js` + `dist/auto-login/hbut-auto-login.user.js`，用户脚本源码仅打一行补丁：
  `ort.env.wasm.wasmPaths = chrome.runtime.getURL('vendor/ort/')`（MV3 不允许远程加载 wasm）。
- `content/course-helper.js`：原样复制（本就 `@grant none`，无需 shim）。
- `dev/build/build_extension.py`：组装 `extension/` 并打包 zip（vendor 优先用 `dev/_tmp/ext-vendor/` 缓存）。

### 验证

- `dev/extension/test_extension.py`（Playwright 加载真实扩展，10 个场景全过）：
  两个教务登录页自动跳统一认证且不带 Referer；统一认证登录页 edge 模式（内置模型 OCR → 加密 → 真实 POST 提交）；
  stored 模式（`chrome.storage.local` 预置账号密码）；普通页无脚本动作；popup 菜单桥；CARSI 选校；
  两个真实教务登录页 → 真实统一认证页且面板出现；`dist/extension/hbut-kit-extension.zip` 解压后加载同样可用。
- `dev/extension/test_encrypt.cjs`：`encryptPassword` 与页面 `encrypt.js` 在 4 组输入、固定随机数序列下逐字节一致。
- 未在自动化中覆盖：epay 的 http 页面（测试环境网络策略拦截）、真实账号完整登录（需要真实账号）。
