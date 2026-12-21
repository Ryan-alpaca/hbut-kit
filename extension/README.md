# 湖工大 hbut-kit · 浏览器扩展（Edge / Chrome）

把仓库里的用户脚本整合成一个 **Manifest V3 扩展**：不用装篡改猴，也不用联网下载模型和运行库。
当前版本 **v0.1.0** · [更新日志](CHANGELOG.md)

> **测试版 v0.1.0（beta）**：自动化测试已通过（Playwright 加载真实扩展，10 个场景），但**尚未经过真实账号 + 真实 Edge 的手动验证**。欢迎试用，有问题请到仓库 issue 反馈。
> 在 `edge://extensions` 里它显示为 `0.1.0 beta`。

> 仅供个人学习与自用，与学校无关。使用前请自行确认是否符合学校相关规定。

---

## 包含什么

| 功能 | 对应油猴脚本 | 生效页面 |
|---|---|---|
| 统一认证自动登录（验证码 OCR / CARSI 选校 / 教务统一认证跳转） | `dist/auto-login/` | `auth.hbut.edu.cn/authserver/login*`、`epay.hbut.edu.cn/*`、`ds.carsi.edu.cn/login/index*`、两个教务登录页 |
| 湖工大选课助手 | `dist/course-helper/` | 教务系统选课页（内部按路径判断） |

## 安装（Edge 开发者模式加载）

1. 下载扩展压缩包 [`dist/extension/hbut-kit-extension.zip`](../dist/extension/hbut-kit-extension.zip)
   （或者克隆本仓库，直接用仓库里的 `extension/` 目录，两者内容一样）
2. 解压到一个**固定目录**（以后别删、别移动，否则扩展会失效）
3. Edge 地址栏打开 `edge://extensions/`（Chrome 是 `chrome://extensions/`）
4. 打开「开发人员模式」
5. 点「加载解压缩的扩展」，选择解压出来的文件夹（里面直接就是 `manifest.json`）
6. 想固定图标可以点地址栏右边的拼图 → 「在工具栏中显示」

**更新**：下载新版 zip 重新解压覆盖，回到 `edge://extensions/` 在扩展卡片上点「重新加载」。

**卸载**：`edge://extensions/` → 移除。账号密码和设置存在扩展自己的 `chrome.storage.local` 里，卸载即清空。

## 权限说明

| 权限 | 用途 |
|---|---|
| `host_permissions`（五个校内域名） | 注入内容脚本；工具栏弹窗给当前页面的脚本发消息 |
| `storage` | 保存账号密码 / 开关设置（等价于油猴的 GM 存储） |
| `activeTab` | 点工具栏图标时读取当前标签页并执行命令 |

不申请其它权限，不加载任何远程代码，也不发起模型 / 运行库下载。

## 和油猴版的区别

- **离线可用**：onnxruntime-web 1.20.0（含 wasm）、5 MB 验证码模型、crypto-js 4.2.0 都打包在扩展里
  （MV3 不允许远程加载脚本 / wasm）。首次登录不再下载 5 MB 模型。
- **菜单命令**（油猴的 `GM_registerMenuCommand`）搬到工具栏图标的弹窗里：点图标会列出
  「打开设置面板 / 重新导入识别模型 / 开 / 关验证码动画 / 立即登录 / CARSI 选校三档 / 本次跳过」。
  页面右下角的控制面板和设置弹窗和油猴版一模一样。
- **隔离世界的两处替代**（内容脚本看不到页面的 JS 全局）：
  - `encryptPassword`：用内置 crypto-js 按统一认证页面 `encrypt.js` 的同一算法复刻
    （AES-CBC-PKCS7，`randomString(64)+密码`，key = salt，iv = randomString(16)，字符表一致）。
    开发时用固定随机数序列和页面原函数做过逐字节比对，输出完全相同。
  - `user_select`：CARSI 选校直接写 `#hid-inp` 再提交 `#idpForm`（和脚本自带的兜底逻辑一致）。
- **存储不互通**：设置存在 `chrome.storage.local`，和油猴的存储是分开的，首次需要重新设置一次账号密码。
- **用户脚本源码没有改逻辑**：`content/auto-login.js` 就是 `src/shim.js` + 原脚本拼接，
  原脚本只改了一行 `ort.env.wasm.wasmPaths` 指向扩展内的 `vendor/ort/`。

## 已知限制

- 没有上架 Edge 加载项 / Chrome 应用商店，只能开发者模式加载（安装包是 zip）。
- 仅支持 Chromium 内核（Edge / Chrome），不支持 Firefox。
- 自动化测试覆盖了：两个教务登录页自动跳统一认证（含不带 Referer）、统一认证登录页
  （内置模型 OCR → 加密 → 真实 POST 提交）、stored 模式、CARSI 选校、工具栏弹窗命令桥、
  真实教务登录页跳转，以及 zip 解压后加载。**epay 的 http 页面**和**真实账号的完整登录**
  没有在自动化里跑（前者测试环境网络策略拦截，后者需要真实账号），这两项请自行实测。

## 目录结构

```
extension/
├── manifest.json
├── background.js            ← service worker（目前只作为生命周期入口）
├── popup.html / popup.css / popup.js   ← 工具栏弹窗（菜单命令）
├── icons/                   ← 16 / 32 / 48 / 128 图标
├── src/shim.js              ← 构建原料：GM API → 扩展 API 的映射（不进 zip）
├── content/
│   ├── auto-login.js        ← 生成：shim + dist/auto-login/hbut-auto-login.user.js
│   └── course-helper.js     ← 生成：复制 dist/course-helper/湖工大选课助手.user.js
├── vendor/
│   ├── ort/                 ← onnxruntime-web 1.20.0：ort.min.js + wasm（MIT）
│   └── crypto-js.js         ← crypto-js 4.2.0（MIT）
└── assets/models/captcha_cropped.onnx   ← 5 MB 验证码识别模型
```

## 重新构建

修改了 `dist/` 下的用户脚本或 `extension/src/shim.js` 之后，在仓库根目录执行：

```bash
python dev/build/build_extension.py            # 重新生成 content/、vendor/、assets/ 并打包 zip
python dev/build/build_extension.py --no-zip   # 只生成 extension/ 不打包
```

脚本会从 `dist/` 复制用户脚本与模型；vendor 文件优先用本地缓存 `dev/_tmp/ext-vendor/`，
缺失时才从 npmmirror 拉取。

## 许可

本扩展以 **MIT** 许可发布，见仓库根目录 [`LICENSE`](../LICENSE)。
第三方组件（ddddocr 模型、onnxruntime-web、crypto-js）的版权声明见
[`THIRD-PARTY-NOTICES.md`](../THIRD-PARTY-NOTICES.md)。
