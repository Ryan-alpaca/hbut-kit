// hbut-kit 扩展的 service worker。
// 目前所有功能都在内容脚本里完成，这里不处理消息 ——
// 保留它作为扩展生命周期入口（也方便自动化测试通过它拿到扩展 ID）。
chrome.runtime.onInstalled.addListener(() => {});
