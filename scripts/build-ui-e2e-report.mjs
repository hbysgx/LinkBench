#!/usr/bin/env node
/**
 * 构建 UI 原型 e2e 可视化报告。
 * 读取 /tmp/serial_ui_e2e/steps.json 与各步骤截图，生成内嵌全部截图的 report.html。
 *
 * 用法：
 *   npx playwright test -c playwright.prototype.config.ts
 *   node scripts/build-ui-e2e-report.mjs
 */
import fs from 'node:fs';
import path from 'node:path';

const DIR = '/tmp/serial_ui_e2e';
const steps = JSON.parse(fs.readFileSync(path.join(DIR, 'steps.json'), 'utf8'));
const passed = steps.filter((s) => s.ok).length;
const total = steps.length;
const stamp = new Date().toLocaleString('zh-CN', { hour12: false });

const escapeHtml = (s) =>
  String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const cards = steps
  .map((s, i) => {
    const name = path.basename(s.shot);
    const b64 = fs.readFileSync(s.shot).toString('base64');
    const badge = s.ok ? '<span class="ok">通过</span>' : '<span class="fail">失败</span>';
    const err = s.ok ? '' : `<div class="err">${escapeHtml(s.error || '')}</div>`;
    return `
  <figure class="card ${s.ok ? '' : 'is-fail'}">
    <header>
      <span class="num">${String(i + 1).padStart(2, '0')}</span>
      <span class="label">${escapeHtml(s.label)}</span>
      ${badge}
    </header>
    <a href="data:image/png;base64,${b64}" target="_blank" title="点击查看原图">
      <img src="data:image/png;base64,${b64}" alt="${escapeHtml(s.label)}" loading="lazy" />
    </a>
    <footer>${name}</footer>
    ${err}
  </figure>`;
  })
  .join('');

const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>UI 原型 e2e 报告 · ${total} 步</title>
<style>
  :root {
    --bg:#f6f8fb; --card:#ffffff; --border:#e3e8f0; --text:#12161f; --text2:#3b4352; --text3:#6b7484;
    --ok:#1f7a4d; --ok-bg:#e9f4ee; --fail:#bf342b; --fail-bg:#fcf0ef;
    --mono:"SF Mono","JetBrains Mono",ui-monospace,Menlo,Consolas,monospace;
  }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--text);
    font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"PingFang SC","Microsoft YaHei",sans-serif; }
  .wrap { max-width:1240px; margin:0 auto; padding:28px 22px 60px; }
  .top { display:flex; flex-wrap:wrap; align-items:flex-end; gap:14px; padding-bottom:18px; border-bottom:1px solid var(--border); }
  .top h1 { margin:0; font-size:20px; letter-spacing:.2px; }
  .top .sub { color:var(--text3); font-size:12.5px; }
  .top .spacer { flex:1; }
  .kpis { display:flex; gap:10px; flex-wrap:wrap; }
  .kpi { background:var(--card); border:1px solid var(--border); border-radius:10px; padding:8px 14px; min-width:96px; }
  .kpi .n { font-size:18px; font-weight:700; font-variant-numeric:tabular-nums; }
  .kpi .t { font-size:11px; color:var(--text3); margin-top:2px; }
  .kpi.ok .n { color:var(--ok); }
  .kpi.bad .n { color:var(--fail); }
  .bar { height:8px; border-radius:999px; background:#e6ebf3; overflow:hidden; margin:18px 0 22px; }
  .bar i { display:block; height:100%; background:linear-gradient(90deg,#3b5db5,#5b7fd6); }
  .grid { display:grid; grid-template-columns:repeat(auto-fill,minmax(360px,1fr)); gap:16px; }
  .card { margin:0; background:var(--card); border:1px solid var(--border); border-radius:12px; overflow:hidden;
    box-shadow:0 1px 2px rgba(18,22,31,.05); display:flex; flex-direction:column; }
  .card.is-fail { border-color:#f0c8c4; }
  .card header { display:flex; align-items:center; gap:8px; padding:10px 12px; border-bottom:1px solid var(--border); }
  .card .num { font-family:var(--mono); font-size:11px; color:var(--text3); background:#f1f4f9; border-radius:5px; padding:2px 6px; }
  .card .label { flex:1; font-size:12.5px; font-weight:600; }
  .card .ok { font-size:11px; color:var(--ok); background:var(--ok-bg); border:1px solid #c3e2ce; border-radius:999px; padding:2px 9px; }
  .card .fail { font-size:11px; color:var(--fail); background:var(--fail-bg); border:1px solid #f3d6d3; border-radius:999px; padding:2px 9px; }
  .card img { display:block; width:100%; height:auto; }
  .card footer { padding:7px 12px; font-family:var(--mono); font-size:10.5px; color:var(--text3); border-top:1px solid var(--border); }
  .card .err { margin:0 12px 12px; padding:8px 10px; background:var(--fail-bg); color:var(--fail);
    font-family:var(--mono); font-size:11px; border-radius:6px; white-space:pre-wrap; }
  .foot { margin-top:26px; color:var(--text3); font-size:11.5px; text-align:center; }
</style>
</head>
<body>
<div class="wrap">
  <div class="top">
    <div>
      <h1>UI 原型 · e2e 全流程走查报告</h1>
      <div class="sub">design/ui-prototype.html · 逐步截图 · ${stamp}</div>
    </div>
    <div class="spacer"></div>
    <div class="kpis">
      <div class="kpi"><div class="n">${total}</div><div class="t">总步骤</div></div>
      <div class="kpi ok"><div class="n">${passed}</div><div class="t">通过</div></div>
      <div class="kpi bad"><div class="n">${total - passed}</div><div class="t">失败</div></div>
      <div class="kpi"><div class="n">${total ? Math.round((passed / total) * 100) : 0}%</div><div class="t">通过率</div></div>
    </div>
  </div>
  <div class="bar"><i style="width:${total ? (passed / total) * 100 : 0}%"></i></div>
  <div class="grid">${cards}
  </div>
  <div class="foot">截图目录：${DIR}　·　用例：tests/ui-prototype.e2e.spec.ts　·　配置：playwright.prototype.config.ts</div>
</div>
</body>
</html>`;

const out = path.join(DIR, 'report.html');
fs.writeFileSync(out, html, 'utf8');
console.log(`REPORT ${out} steps=${total} passed=${passed} failed=${total - passed} size=${((html.length / 1024 / 1024) * 1).toFixed(2)}MB`);
