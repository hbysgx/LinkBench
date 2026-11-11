/**
 * 多会话 tabs 前端 UI 回归（真实浏览器 + 真实服务，每步截图）
 *
 * 前置：SERIAL_TOOL_NO_BLE=1 SERIAL_TOOL_PORT=8766 SERIAL_TOOL_NO_OPEN_BROWSER=1 \
 *         node --import tsx src/index.ts
 * 运行：node scripts/verify-tabs-ui.mjs
 */

import { chromium } from "playwright";
import fs from "fs";
import path from "path";

const OUT = process.env.TABS_UI_OUT || "/tmp/serial_tabs_e2e";
const URL = process.env.TABS_UI_URL || "http://127.0.0.1:8766/";
const TCP_PORT = 18821;

fs.mkdirSync(OUT, { recursive: true });
for (const f of fs.readdirSync(OUT)) {
  if (f.endsWith(".png") || f === "steps.json" || f === "report.html") fs.unlinkSync(path.join(OUT, f));
}

const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const pageErrors = [];
page.on("pageerror", (e) => pageErrors.push(String(e.message || e)));

const results = [];
let idx = 0;

async function step(slug, label, fn) {
  idx += 1;
  const name = String(idx).padStart(2, "0") + "-" + slug;
  const shot = name + ".png";
  try {
    await fn();
    await page.waitForTimeout(260);
    await page.screenshot({ path: path.join(OUT, shot) });
    results.push({ slug, label, ok: true, shot });
  } catch (e) {
    try { await page.screenshot({ path: path.join(OUT, shot) }); } catch { /* ignore */ }
    results.push({ slug, label, ok: false, error: String(e?.message || e), shot });
  }
}

function assert(cond, msg) { if (!cond) throw new Error(msg); }

const tabCount = () => page.locator("#tab-bar .tab-item").count();
const activeTabName = () => page.locator("#tab-bar .tab-item.active .tab-name").textContent();

/** 展开全部文件夹，保证所有会话节点都有对应 DOM 行 */
async function expandAll() {
  await page.evaluate(() => {
    const walk = (nodes) => {
      for (const n of nodes || []) {
        if (n.kind === "folder") { treeView.expanded.set(n.filePath, true); walk(n.children); }
      }
    };
    walk(state.tree);
    renderTree();
  });
}

async function main() {
  await step("boot", "页面加载并自动打开首个会话 tab", async () => {
    await page.goto(URL, { waitUntil: "domcontentloaded" });
    await page.waitForSelector("#tab-bar", { state: "attached", timeout: 10000 });
    await page.waitForFunction(() => state.tabs && state.tabs.length >= 1, { timeout: 10000 });
    assert(await tabCount() === 1, "首个 tab 未自动打开");
  });

  const sessions = await page.evaluate(() => {
    const out = [];
    const walk = (ns) => { for (const n of ns || []) { if (n.kind === "session") out.push({ id: n.id, name: n.name, sid: n.sessionId }); walk(n.children); } };
    walk(state.tree);
    return out;
  });
  assert(sessions.length >= 2, "需要至少两个会话节点");

  await step("click-opened-session", "点击已打开会话：跳过去而不新增 tab", async () => {
    await expandAll();
    const first = page.locator(`#session-tree .tree-row[data-id="${sessions[0].id}"]`).first();
    await first.click();
    assert(await tabCount() === 1, "点击已打开会话不应新增 tab");
    assert((await activeTabName()) === sessions[0].name, "应切回首个 tab");
  });

  await step("open-second-tab", "点击第二个会话：新开一个 tab", async () => {
    await page.locator(`#session-tree .tree-row[data-id="${sessions[1].id}"]`).first().click();
    await page.waitForFunction(() => state.tabs.length === 2, { timeout: 6000 });
    assert(await tabCount() === 2, "应出现两个 tab");
  });

  await step("switch-by-tab", "点击 tab 条切换回第一个会话", async () => {
    await page.locator("#tab-bar .tab-item").first().click();
    assert((await activeTabName()) === sessions[0].name, "应切到第一个 tab");
    assert(await tabCount() === 2, "切 tab 不应改变 tab 数量");
  });

  await step("connect-first-tab", "第一个 tab 建立 TCP 服务端连接", async () => {
    const res = await page.evaluate((port) => rpc("tcp_connect", {
      tabId: state.activeTabId,
      config: { mode: "server", host: "127.0.0.1", port, reconnect: false, reconnectInterval: 1000 },
    }), TCP_PORT);
    assert(res && res.success !== false && !res.error, "连接失败: " + JSON.stringify(res));
    await page.waitForFunction(() => {
      const t = activeTab();
      return t && (t.serialOpen === true || (t.tcpStatus && t.tcpStatus.listening));
    }, { timeout: 6000 });
    assert(await page.locator("#tab-bar .tab-item").first().locator(".tab-dot").count() === 1,
      "已连接 tab 应显示绿点");
  });

  await step("switch-keeps-connection", "切到第二个 tab：第一个连接保持", async () => {
    await page.locator("#tab-bar .tab-item").nth(1).click();
    assert((await activeTabName()) === sessions[1].name, "应切到第二个 tab");
    const stillConnected = await page.evaluate(() => {
      const t = state.tabs[0];
      return t && (t.serialOpen === true || (t.tcpStatus && t.tcpStatus.listening));
    });
    assert(stillConnected, "切 tab 后第一个 tab 的连接被关闭了");
    assert(await page.locator("#tab-bar .tab-item").first().locator(".tab-dot").count() === 1,
      "第一个 tab 的绿点应仍在");
  });

  await step("switch-back", "切回第一个 tab：连接状态仍为已连接", async () => {
    await page.locator("#tab-bar .tab-item").first().click();
    const connected = await page.evaluate(() => {
      const t = activeTab();
      return t && (t.serialOpen === true || (t.tcpStatus && t.tcpStatus.listening));
    });
    assert(connected, "切回后连接状态丢失");
  });

  await step("preset-inside-tab", "预设面板位于 tab 内容区内并随会话显示", async () => {
    const info = await page.evaluate(() => {
      const p = document.getElementById('preset-panel');
      const b = document.getElementById('tab-body');
      return {
        inside: !!(p && b && b.contains(p)),
        visible: !!p && p.style.display !== 'none',
        width: p ? Math.round(p.getBoundingClientRect().width) : 0,
        groups: document.querySelectorAll('#preset-list .preset-group').length,
      };
    });
    assert(info.inside, '预设面板应在 #tab-body 内部（与当前会话绑定）');
    assert(info.visible, '会话模式下预设面板应显示');
    assert(info.width > 60, '预设面板应有实际宽度: ' + info.width);
    assert(info.groups > 0, '预设列表应有内容');
  });

  await step("close-confirm-dialog", "关闭已连接 tab：弹出自定义确认框", async () => {
    await page.locator("#tab-bar .tab-item").first().locator(".tab-close").click();
    await page.waitForSelector("#app-dialog", { state: "visible", timeout: 5000 });
    const text = await page.locator("#dialog-message").textContent();
    assert(text && text.includes("连接"), "确认框应提示会断开连接");
    assert(await tabCount() === 2, "弹框期间 tab 不应被移除");
  });

  await step("cancel-close", "点取消：tab 保留、连接保留", async () => {
    await page.locator("#dialog-cancel").click();
    await page.waitForTimeout(150);
    assert(await tabCount() === 2, "取消后应保留两个 tab");
    const connected = await page.evaluate(() => state.tabs.some(t =>
      t.serialOpen === true || (t.tcpStatus && t.tcpStatus.listening)));
    assert(connected, "取消后连接应仍在");
  });

  await step("confirm-close", "确认关闭：仅移除该 tab", async () => {
    await page.locator("#tab-bar .tab-item").first().locator(".tab-close").click();
    await page.waitForSelector("#app-dialog", { state: "visible", timeout: 5000 });
    await page.locator("#dialog-confirm").click();
    await page.waitForFunction(() => state.tabs.length === 1, { timeout: 6000 });
    assert(await tabCount() === 1, "应只剩一个 tab");
  });

  await step("no-page-errors", "全程无 JS 运行时错误", async () => {
    assert(pageErrors.length === 0, "页面报错: " + pageErrors.join(" | "));
  });
}

await main().catch((e) => {
  results.push({ slug: "fatal", label: "执行异常", ok: false, error: String(e?.message || e), shot: "" });
});

fs.writeFileSync(path.join(OUT, "steps.json"), JSON.stringify(results, null, 2));
const pass = results.filter((r) => r.ok).length;
const imgData = (f) => "data:image/png;base64," + fs.readFileSync(path.join(OUT, f)).toString("base64");
const cards = results.map((r, i) => `
  <div class="card ${r.ok ? "ok" : "fail"}">
    <div class="hd"><span class="n">${String(i + 1).padStart(2, "0")}</span>
      <span class="lbl">${r.label}</span><span class="badge">${r.ok ? "PASS" : "FAIL"}</span></div>
    ${r.error ? `<div class="err">${r.error.replace(/</g, "&lt;")}</div>` : ""}
    ${r.shot ? `<img src="${imgData(r.shot)}" alt="${r.slug}">` : ""}
  </div>`).join("");
fs.writeFileSync(path.join(OUT, "report.html"), `<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8">
<title>多会话 tabs UI 回归</title><style>
body{margin:0;padding:28px;background:#f5f7fb;color:#1c2333;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}
h1{margin:0 0 6px;font-size:22px}.sub{color:#68738a;margin-bottom:20px}
.kpi{display:flex;gap:12px;margin-bottom:22px}.kpi div{background:#fff;border:1px solid #dfe4ee;border-radius:10px;padding:12px 20px}
.kpi b{display:block;font-size:24px;color:#3b5db5}
.card{background:#fff;border:1px solid #dfe4ee;border-radius:12px;margin-bottom:18px;overflow:hidden}
.card.fail{border-color:#e2a3a3}.hd{display:flex;align-items:center;gap:12px;padding:12px 16px;border-bottom:1px solid #eef1f6}
.n{color:#8a94a8;font-variant-numeric:tabular-nums}.lbl{flex:1;font-weight:600}
.badge{font-size:12px;padding:2px 10px;border-radius:20px;background:#e6f2ea;color:#2a734e}
.fail .badge{background:#fdeaea;color:#b23c3c}.err{padding:10px 16px;color:#b23c3c;background:#fff6f6;font-family:monospace;font-size:12px}
img{display:block;width:100%;height:auto}
</style></head><body><h1>多会话 tabs · UI 回归</h1>
<div class="sub">真实浏览器 + 真实 WebSocket 服务 · 每步截图</div>
<div class="kpi"><div><b>${results.length}</b>总步骤</div><div><b>${pass}</b>通过</div>
<div><b>${results.length - pass}</b>失败</div><div><b>${results.length ? Math.round(pass / results.length * 100) : 0}%</b>通过率</div></div>
${cards}</body></html>`);

for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.label}${r.error ? "  | " + r.error : ""}`);
console.log(`\nRESULT ${pass}/${results.length}`);
console.log(`REPORT ${path.join(OUT, "report.html")}`);

await browser.close();
process.exit(pass === results.length ? 0 : 1);
