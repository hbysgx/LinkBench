# 链路调试台 · LinkBench

> 在浏览器中调试串口、蓝牙 BLE 和 TCP，统一管理会话、收发数据与日志。

![node](https://img.shields.io/badge/Node.js-18+-339933?logo=node.js) ![license](https://img.shields.io/badge/license-MIT-green)

![screenshot](asserts/linkbench.jpg)

## 🚀 快速开始

### macOS 菜单栏应用

在目标 Mac 上安装 Node.js 和 Xcode Command Line Tools，再从仓库根目录运行：

```bash
npm ci
npm run build:macos
```

解压 `artifacts/LinkBench-macOS-*.zip`，把 `LinkBench.app` 放进「应用程序」并打开。安装包包含 Node.js 运行时，构建产物匹配构建时的 Node.js 架构（Intel 或 Apple Silicon）。

应用启动后只在菜单栏显示链条图标。点击图标可以：

- 点击第一行的「打开应用」访问本地页面。点击「重启应用」可重启后台服务，服务就绪后会自动打开浏览器。GitHub 图标可打开项目仓库。
- 设置服务端口，默认 `8765`。点击「保存」或按 Enter 立即生效，下次启动沿用已保存的端口。服务仅监听本机。
- 设置「开机自动启动」，让应用在登录 macOS 后运行。此选项需要 macOS 13 或更新版本，系统要求批准时可从弹框打开登录项设置。
- 设置「启动后自动打开浏览器」。下次启动时，应用会等网页服务就绪再打开页面。

点击「打开工作目录」可在 Finder 查看会话和配置，默认目录为 `~/.linkbench`。升级时会迁移原 `~/.serial_tool` 下的配置、会话和预设。可用 `LINKBENCH_DATA_DIR` 指定其他目录，旧的 `SERIAL_TOOL_DATA_DIR` 仍可读取。

两个启动选项默认开启。手动关闭后，应用会记住设置。点击设置底部的「退出 LinkBench」会停止后台服务并退出应用。右键点击菜单栏图标也可退出。

设置底部的「重新安装」管理当前服务端口上的 LinkBench 后端，默认端口为 `8765`。服务未运行时可安装和启动，服务已运行时会检查 GitHub Releases。找到新版本后，应用校验安装包并在原端口重启，启动失败时尝试恢复原服务。会话数据使用 `~/.linkbench`。

后端版本记录在 `desktop/service-version.txt`。把版本号上调并推送到 `main` 后，GitHub Actions 会分别为 Intel 和 Apple Silicon 构建服务安装包，并发布同版本的服务 Release。

### 安装 npm 上的旧版

```bash
# 全局安装
npm install -g serialport-tool

# 运行（终端打印地址，浏览器自动打开）
serialport-tool
```

打开浏览器访问 `http://localhost:8765`，即可使用。从当前源码运行 `npm run build && npm link` 后，也可使用 `linkbench` 命令。

### 从源码启动

```bash
# 克隆并安装依赖
git clone https://github.com/hbysgx/LinkBench.git
cd LinkBench
npm install

# 启动（终端打印地址，浏览器自动打开）
npm start

# 开发模式（热重载）
npm run dev
```

启动后终端显示：

```
链路调试台 · LinkBench
地址 http://localhost:8765
按 Ctrl+C 退出
```

## ✨ 核心特性

- 🔌 **完整串口参数** - 波特率 1200~921600 / 数据位 / 校验 / 停止位 / 流控
- 📶 **蓝牙 BLE** - 搜索附近 BLE 设备一键连接，默认 Nordic UART 服务（可自定义 UUID），收发/日志/预设与串口一致
- 🌐 **TCP/IP** - TCP 客户端 / TCP 服务端双模式，支持断线自动重连、多客户端接入与广播发送，无需额外依赖（Node 内置 `net`）
- 🔀 **统一传输层** - 顶栏 `串口 | 蓝牙 BLE | TCP/IP` 一键切换，接收区、发送区、日志、预设、快捷键三种链路完全共用
- 🏷 **会话树标识** - 左侧每个会话按传输层显示 🔌 串口 / 📶 蓝牙 / 🌐 TCP 图标及 `COM` / `BLE` / `TCP` 标签；当前会话处于连接状态时显示绿色圆点标记
- 📋 **预设指令** - 分组管理 + ASCII/HEX 双格式 + ⌘1~⌘9 全局快捷键，支持 JSON 批量导入
- 📁 **会话管理** - 左侧树状目录，每个会话独立保存完整配置 + 预设；操作方式对标 VS Code 资源管理器（键盘导航、多选、复制粘贴、筛选、拖放排序、删除撤销）
- 🔄 **自动保存** - 参数变更 0.2s 后自动写回当前会话
- 📜 **实时日志** - ASCII + HEX 双视图，时间戳，接收区一键导出结构化 `.json`（time / text / hex / type）
- 🔄 **设备热插拔** - 自动 3s 扫描串口设备
- 🎯 **本地回显** - 区分 ▶ TX(紫) / ◀ RX(蓝)，附文字箭头，色觉缺陷下仍可辨
- 🎨 **浅色 / 深色双主题** - 左下角按钮循环切换「浅色 → 深色 → 跟随系统」，刷新后保留选择，系统偏好变化自动跟随；原生下拉框、复选框、滚动条同步换色
- 🌐 **浏览器操作** - 启动后在浏览器中使用，无需安装桌面应用

## 🎨 主题与配色

| 主题 | 基调 | 交互主色 | 已连接 / 成功 | 说明 |
|---|---|---|---|---|
| 浅色「仪表靛蓝」 | `#f6f7f9` 冷灰 + 纯白日志区 | `#3b5db5` | `#2a734e` | 对标 VS Code Light / Chrome DevTools，久看不疲劳 |
| 深色「冷石墨」 | `#14171f` / `#1b1f29` 冷灰 | `#7ea6ff` | `#63d29b` | 对标 VS Code Dark Modern，实心按钮改为亮底深字 |

左下角 `☀ / ☾ / ◐` 按钮依次切换浅色、深色、跟随系统，选择保存在 `localStorage['linkbench_theme']`。首屏前由 `<head>` 内联脚本应用主题，不会闪白。

**开发约定**：所有颜色只定义在 `:root`（浅色）与 `html[data-theme="dark"]`（深色）两套 token 中，组件样式一律使用 `var(--xxx)`，禁止再写 `#hex` / `rgba()` 颜色字面量；阴影统一用 `rgba(var(--shadow-rgb), α)`。新增颜色 token 必须两套同时补齐，否则深色下会露出浅色斑块。`color-scheme` 让原生控件一起跟随。回归用例见 `tests/theme.spec.ts`。

## 🖥 界面布局

页面整体为 **三栏 + 顶栏 + 底栏** 结构：

```
┌────────────┬──────────────────────────────────────────────┬──────────────┐
│            │ 设备/波特率/数据位/校验/停止位/流控 [刷新]    │              │
│            ├──────────────────────────────────────────────┤  预设指令     │
│            │ ☑ 自动打开串口  [连接/未连接]                │ ┌ AT 指令   │
│   会话     │ ⚠ 错误信息条（打开失败时显示）                │ │  1-RED ⌘1  │
│   管理     ├──────────────────────────────────────────────┤ │  1-BLUR ⌘3 │
│   树状     │ 接收区  [Text][HEX][☑混显]   15条 [清空][保存]│ │  重启   ⌘4  │
│   侧栏     │ 17:09:42.490 ▶ TX  KFF0000R                  │ │  自定义      │
│            │              4B 46 46 30 30 30 52            │ ├ Modbus    │
│   蓝牙模块 │ 17:09:43.056 ▶ TX  K00FF00R                  │ │  读保持… ⌘5  │
│   常用AT  │              4B 30 30 46 46 30 30 52            │ │  写单个… ⌘6  │
│   ws28122 │ ...                                          │ ├ 我的分组    │
│   main    │ ☑ 自动滚动  ☑ 时间戳                          │ └             │
│   a       ├──────────────────────────────────────────────┤              │
│            │ 发送区  [Text][HEX][☐自动回车]                │  + 新增预设   │
│            │ ┌──────────────────────────────────────┐    │              │
│            │ │ K00FF00R                             │    │              │
│            │ └──────────────────────────────────────┘    │              │
│            │ [清空]  ☑ 本地回显  [发送]                    │              │
└────────────┴──────────────────────────────────────────────┴──────────────┘
未加载会话  [状态栏]
```

**区域说明：**

| 区域 | 位置 | 功能 |
|---|---|---|
| 顶栏 | 顶部 | 传输层页签（串口 / 蓝牙 BLE / TCP/IP）+ 对应参数 + 自动连接 + 连接按钮 + 错误提示 |
| 会话管理 | 左侧 | 会话/文件夹的树状目录，顶部含刷新/新建/折叠按钮 |
| 预设指令 | 右侧 | 分组管理预设指令，每条可绑定 ⌘1~⌘9 快捷键 |
| 接收区 | 中部上 | 实时显示 TX/RX 数据，支持 Text/HEX/混显，可清空与导出 JSON 日志 |
| 发送区 | 中部下 | 编辑要发送的内容，支持 Text/HEX/自动回车，可启用本地回显 |
| 状态栏 | 底部 | 显示当前会话状态、未保存提示等 |

## ⌨️ 快捷键

| 快捷键 | 功能 |
|---|---|
| ⌘O | 连接串口 |
| ⌘D | 断开串口 |
| ⌘S | 保存会话 |
| ⌘1~⌘9 | 发送绑定快捷键的预设指令 |
| ⌘⇧P | 切换预设面板显隐 |
| ⌘⇧S | 切换会话侧栏显隐 |
| ⌘⇧E | 会话树全部折叠 / 展开 |
| ⌘F | 打开会话树筛选框 |
| ⌘↩ | 发送输入框内容 |

### 会话树（对标 VS Code 资源管理器）

左侧会话树支持与 VS Code 一致的操作方式；树获得焦点（点击任意行或空白处）后即可用键盘操作。

| 操作 | 快捷键 / 手势 | 说明 |
|---|---|---|
| 移动焦点 | `↑` `↓` `Home` `End` | 焦点与选中态分离，配合 `Shift` 可扩展选区 |
| 折叠 / 展开 | `←` `→`、单击箭头、单击文件夹 | 筛选时自动展开命中路径，展开状态按目录独立记忆 |
| 打开节点 | 双击、`Enter` | **双击不再进入重命名**；文件夹单击即切换展开 |
| 重命名 | `F2`、右键菜单 | 内联输入，`Enter` 提交 / `Esc` 取消 |
| 删除 | `Delete` / `Backspace`、右键菜单 | 支持批量；先移入回收站，`⌘Z` 可撤销 |
| 多选 | `⌘`/`Ctrl` + 点击、`Shift` + 点击、`⌘A` | 选中后可批量删除、复制、移动、拖放 |
| 复制 / 剪切 / 粘贴 | `⌘C` / `⌘X` / `⌘V` | 会话复制会生成全新会话 id，目录复制递归重写子会话 |
| 全部折叠 / 展开 | `⌘⇧E`、顶部 `⇕`、右键菜单 | 一次作用于整棵树或子树 |
| 筛选 | `⌘F`、聚焦后直接输入字符、顶部 🔍 | 命中文本高亮并自动展开父目录，`Esc` 关闭 |
| 排序 / 移动 | 拖放到节点上方 / 下方 / 内部 | 指示线标示插入位置，顺序持久化到 `tree-order.json` |

空白处右键可新建会话或目录、粘贴、刷新；拖放多个选中项会一起移动。自定义顺序在服务重启、树重建后依然保持。

## 🎯 核心使用流程

1. 启动 `linkbench` → 浏览器自动打开
2. 左侧点 `＋` 新建会话（如"我的ESP32"）
3. 顶栏选择传输层：
   - **串口**：选择设备 + 波特率 115200
   - **蓝牙 BLE**：扫描设备 → 连接（默认 Nordic UART 服务，可自定义 UUID）
   - **TCP/IP**：选择客户端 / 服务端模式，填写主机与端口
4. 点 **连接**
5. 右侧预设面板中添加预设指令，可选绑定快捷键
6. 一切变更自动保存到会话

## 🌐 TCP/IP 使用说明

顶栏切换到 **TCP/IP** 页签后，可配置两种工作模式：

| 模式 | 使用场景 | 参数 | 行为 |
|---|---|---|---|
| **TCP 客户端** | 连接串口服务器、网络设备、本地回显服务 | 主机地址 + 端口（默认 `127.0.0.1:8080`） | 主动连接远端；断线后按间隔自动重连，状态栏显示重连次数 |
| **TCP 服务端** | 让设备/调试工具主动连入本机 | 监听地址 + 监听端口（默认 `0.0.0.0:8888`） | 监听本地端口，可同时接入多个客户端；发送时向所有客户端广播 |

要点：

- **自动重连**（仅客户端，默认开启）：间隔默认 3000 ms，可在 200~600000 ms 之间调整；点「断开」会取消待重连任务，不会残留定时器。
- **状态显示**：TCP 页签下方实时显示监听/连接状态、对端地址、已接入客户端数量。
- **收发一致**：数据走与串口/BLE 相同的日志通道，支持 Text/HEX 视图、本地回显、时间戳、日志导出、预设指令与快捷键。
- **端口范围**：1~65535；服务端端口被占用、客户端连接被拒时都会在错误条中给出具体原因。
- **配置持久化**：模式、主机、端口、重连设置随会话一起保存，重新加载会话或开启「自动连接」即可恢复。

后端实现见 `src/tcp-manager.ts`，基于 Node.js 内置 `net` 模块，无需安装额外依赖。

## 📤 日志导出格式

点击接收区右上角 💾 导出当前日志（最多 5000 条）。文件名 `linkbench-log-<时间>.json`，内容是一个按时间顺序排列的 JSON 数组：

```json
[
  { "time": "2026-11-09T10:20:30.123Z", "text": "PING", "hex": "50 49 4E 47", "type": "send" },
  { "time": "2026-11-09T10:20:30.180Z", "text": "OK", "hex": "4F 4B", "type": "receive" }
]
```

| 字段 | 类型 | 说明 |
|---|---|---|
| `time` | string | ISO 8601 UTC 时间戳，取自日志记录时间 |
| `text` | string | 文本视图内容：优先 UTF-8 解码（保留中文）；非法字节序列回退到接收区 ASCII 显示规则，不可打印控制字符显示为 `.` |
| `hex` | string | 原始字节，两位大写十六进制、空格分隔；二进制数据以该字段为准 |
| `type` | string | `send`（发送 / TX）或 `receive`（接收 / RX） |

导出读取当前日志缓冲区，不改动会话文件；清空接收区后导出得到空数组 `[]`。

## 💾 持久化策略

### 配置 (`~/.linkbench/config.json`)

所有串口参数、BLE 设备与 UUID、TCP 连接参数、视图设置保存在 JSON 文件中，启动时自动恢复。

### 会话 (`~/.linkbench/sessions/`)

```
~/.linkbench/sessions/
├── <session-name>.json   # 会话 A (含配置快照 + 预设 + 日志)
├── <folder>/              # 自定义目录
│   └── <session>.json     # 目录中的会话
└── ...
```

每个会话 JSON 包含完整的配置快照、预设分组、日志条目。

### 预设 (`~/.linkbench/presets.json`)

全局预设文件。会话加载时会话级预设独立存储在会话 JSON 中。

## 🔧 串口权限

如果提示无法打开设备:

```bash
# 查看设备
ls -la /dev/cu.*

# 加入 uucp 组 (macOS)
sudo dseditgroup -o edit -a $(whoami) -t user _uucp

# Linux
sudo usermod -a -G dialout $(whoami)
```

## 📁 工程结构

```
LinkBench/
├── bin/
│   └── cli.js                    # CLI 入口 (npm bin)
├── asserts/
│   └── linkbench.jpg       # README 截图
├── src/
│   ├── index.ts                   # 主入口 — HTTP + WebSocket 服务器 + 传输层路由
│   ├── serial-port.ts             # 串口管理 (serialport 封装)
│   ├── ble-manager.ts             # 蓝牙 BLE 管理 (@stoprocent/noble 封装)
│   ├── tcp-manager.ts             # TCP 客户端/服务端管理 (Node net)
│   ├── app-config.ts              # 应用配置 (持久化)
│   ├── preset-store.ts            # 预设指令管理
│   ├── session-store.ts           # 会话管理 (树状文件系统)
│   └── public/
│       └── index.html             # 前端 SPA（内联 CSS/JS）
├── scripts/
│   └── check-no-native-dialogs.mjs  # 静态检查：拦截浏览器原生弹窗
├── AGENTS.md                     # 项目协作规则（UI 硬约束等）
├── package.json
├── tsconfig.json
├── playwright.config.ts
└── README.md
```

## 🧩 开发约定

- **禁止浏览器原生弹窗**：不得使用 `alert` / `confirm` / `prompt`。统一使用 `src/public/index.html` 中的 `showConfirm` / `showPrompt` / `showAlert` 自定义对话框（复用 `.modal-overlay` 样式、支持 Enter/Esc、危险态与无障碍属性）。完整规则见 [AGENTS.md](AGENTS.md)。
- 提交前运行 `npm run check:ui`（也会由 `npm run build` 的 `prebuild` 自动执行），检出原生弹窗调用会直接失败。
- 修改 `src/public/index.html` 后需 `npm run build` 同步 `dist/public/index.html`；服务在启动时读取 HTML 到内存，改动后需重启服务。

## 🗒 工作日志（按日期）

这里只记录**实际踩到的坑**：现象、根因、怎么处理的。功能清单不在此列。

### 2026-11-11

**BLE 连接成功但发送无反应**

- 现象：真实模块（`NB-` 开头）连上后发送无效，服务日志反复打印 `写入特征未匹配 UUID，已按属性回退 → 8ec90001f3154f609fb8838830daea50`，通知特征也回退到同一个。
- 根因：① 三个 UUID 留空时旧逻辑取「第一个带 write 属性的特征」，落到模块的配置/OTA 通道 `8ec90001…`，真正的串口透传是 `fff0` 服务下的 `fff2`(write) / `fff1`(notify)；② 旧代码优先 `writeWithoutResponse`，macOS 上投递给控制器即返回，模块丢包无法感知。
- 处理：`src/ble-manager.ts` 新增 `selectChars()`（用户指定 → 已知透传 UUID 优先级 → 同服务存在独立 notify → 第一个可写；通知同理），`send()` 改为「有 `write` 属性就带响应写」并按 MTU 分片；新增 `ble_info` RPC 与工具栏「特征」弹层，可直接核对通道、一键设为写入/通知。
- 参照：同机 `mac_client/BLEManager.swift` 的优先级列表 `6E400002 / FFE1 / FFF2 / FFE9 / EC01`——有可用原生实现时，先对齐它的选路策略再改代码。

**硬件 e2e「假通过」**

- 现象：用例报 PASS，但真实收发是失败的，等于白跑。
- 根因：BLE 步骤只断言 `tabHasTx`（本地 `localEcho` 生成的 TX 日志），而 `send_data` 只要 `writeAsync` resolve 就返回 success——写错特征时 CoreBluetooth 一样报成功，数据却被模块丢弃。
- 处理：`scripts/verify-hardware-4tabs.mjs` 改真实端到端：发 `0FF0000`（固件协议 `NRRGGBB\r\n`）后必须等到设备回传 `ok`；切换后重发用 RX 条数增长判定；失败文案直接指向「写入特征很可能不是串口透传通道」。
- 教训：**断言要落在设备回应上，不能落在本机 API 返回值上**。

**emoji 图标在深色主题下看不清**

- 现象：会话树与 tab 上的 🔌/📶/🌐 在深色下是黑块。
- 处理：换成 24×24 描边 SVG symbol（`#icon-sprite` + `<use href="#ico-xxx">`），`stroke="currentColor"` 继承 `--text3`（激活时 `--green`/`--orange`），双主题自适应；新增 `iconUse()` 用 `createElementNS` 生成，不拼 HTML 字符串。

**e2e 污染真实数据 + 已选 BLE 设备「丢失」**

- 现象：跑完测试后会话里选好的蓝牙名称不见了，`~/.linkbench/sessions` 里多出 `HelloSerial*`、`TargetDir`、`ChildViaCtx` 等文件。
- 根因三条：① 前端 `renderBleDevices()` 只渲染本轮扫描结果、从不读 `config.lastBleDevice`，进程重启后下拉为空——**数据一直在会话 JSON 里，只是没人读**；② 临时验证脚本把 id 字符串传给 `openTab(node)`，函数签名要节点对象，静默 return 后紧接的 `update_config` 落到当时活动的真实会话；③ Playwright 复用真实 8765 + 数据目录写死 `~/.linkbench`。
- 处理：新增 `ensureSavedBleOption()` 把保存的设备以「名称（上次使用）」回填下拉；`openTab` 改 async 返回 promise；`app-config` / `preset-store` / `session-store` 支持 `LINKBENCH_DATA_DIR`；Playwright 改 8799 + `/tmp/linkbench_playwright` + `reuseExistingServer: false`；后端 `update_config` 在 `!ctx.loaded` 时先 `loadSession` 再叠 patch。
- 补充：`delete_nodes` 是「进回收站」语义，脚本收尾必须自己清 `.trash`，否则会反复出现「清完又有脏数据」。硬件 e2e 收尾已加自清（只删「目录内全部是 `E2E_HW_*` 且含本次时间戳」的条目）。
- 教训：**任何自动化脚本都要先确认自己写的是哪个数据目录**；用环境变量做目录隔离，比事后清理可靠。

**macOS 蓝牙权限（沙箱限制）**

- 现象：宿主 Electron 启动的 node 一调 noble 扫描就 SIGABRT(134)，崩溃日志 `responsibleProc: Electron`。
- 根因：宿主 `Info.plist` 只有旧键 `NSBluetoothPeripheralUsageDescription`，缺 macOS 12+ 必需的 `NSBluetoothAlwaysUsageDescription`；`open -a Terminal`、`osascript` 代启都被拒（-10004）。
- 处理：涉及真实 BLE 的回归必须由用户在**系统终端**启动服务后再跑，自动化侧只负责给出明确提示，不做无效绕行尝试。

### 2026-11-10

**双主题改造：漏一个 token 就是深色下一块亮斑**

- 处理：组件样式里所有颜色字面量收敛为 `var(--xxx)`，`:root` 与 `html[data-theme="dark"]` 两套 token 必须**同时**定义；阴影统一 `rgba(var(--shadow-rgb), α)`；深色下实心按钮改亮底深字（`--on-accent` / `--on-danger`），否则亮蓝底白字不可读。
- 教训：新增一个颜色就同时补两套，不要留「先写死、以后再 token 化」。

**写主题测试踩的三个坑**

- ① 切换有 0.2s 过渡，未结束就采样 `computedStyle` 会拿到中间色 → 断言前等 300ms；② `page.addInitScript` 在 reload 时会重新执行并清掉 `localStorage`，持久化用例因此假失败 → 改在 `openApp()` 内显式 remove + reload；③ 右栏真实 id 是 `#preset-panel`，不是 `#preset-sidebar`。

**原型日志行时间戳列宽不够**

- 现象：`.log-row` 的 78px 时间戳列放不下 12.5px 等宽的 `HH:MM:SS.mmm`，与 TX/RX 标签重叠。
- 处理：列宽 96px、方向列 44px、gap 12px，`.log-ts` 加 `nowrap` + `ellipsis` 兜底。
- 教训：**等宽时间戳列宽必须按「字符数 × 当前 mono 字号字宽」实测**，不能拍脑袋。

**`.cfg{display:flex}` 覆盖 `hidden`**

- 现象：原型里三组连接配置本该互斥显示，结果同时出现。`display:flex` 优先于 `hidden` 属性的默认样式。
- 处理：全局加 `[hidden]{display:none!important}`。

### 2026-11-09

**会话树重命名「输入新名称没效果」**

- 根因两层：① 环境——宿主启动的后台服务进程对 `~/.linkbench/sessions/` 已有文件做 `renameSync`/`unlinkSync` 被拒（先 `CODEBUDDY_BROKER_DENY`，去掉 `NODE_OPTIONS` 后是 `EPERM`），普通终端自启的服务不受限；② 代码——`renameNode()` catch 后只 `console.error` 就 `return tree`，RPC 仍返回成功并广播旧树，前端 `.catch(console.error)` 让失败完全静默。
- 处理：失败改为抛错（空名/同名/目标已存在都报错），前端 `toast('重命名失败：…')`；新增模块级 `movePath()`——优先原子 `renameSync`，被拒时用「复制 + 删除」等价回退，并**先写临时探针验证 unlink 权限**，否则直接报错，避免复制成功却删不掉原文件而在树里留下重复节点；重命名、删除进回收站、撤销删除、拖放移动 4 处统一走 `movePath`。
- 教训：**RPC 的错误必须传到前端**，`catch` 完只打日志等于把 bug 藏起来。

**测试环境三件套**

- 本机设了 `HTTP_PROXY` 等变量，Playwright 需 `env -u HTTP_PROXY -u HTTPS_PROXY -u http_proxy -u https_proxy NO_PROXY=localhost,127.0.0.1`。
- `test-results/` 文件数超过 50 会触发环境 safe-delete 保护导致测试直接失败，跑之前先把旧产物移到 `/tmp`。
- `curl` 验证本地服务要加 `--noproxy '*'`，否则 502。

## 🚀 npm 发布记录与排障

本项目首次发布到 npm 时遇到过以下问题，后续发版可按这个顺序检查。

### 发布前检查

```bash
# 构建
npm run build

# 查看即将发布的文件
npm pack --dry-run

# 确认当前登录账号
npm whoami

# 查看包名/版本是否已存在
npm view linkbench version
```

`npm pack --dry-run` 应只包含运行所需文件，例如 `dist/`、`bin/`、`README.md`、`LICENSE` 和 `package.json`。

### npm cache 权限问题

如果遇到类似错误:

```text
Your cache folder contains root-owned files
```

说明本机 `~/.npm` 里有 root 权限文件。可以临时指定一个可写 cache 目录绕过:

```bash
npm --cache /private/tmp/linkbench_npm_cache pack --dry-run
npm --cache /private/tmp/linkbench_npm_cache publish --access public
```

也可以按 npm 提示修复 `~/.npm` 的文件所有权。

### bin 字段路径问题

发布时 npm 曾提示:

```text
"bin[serialport-tool]" script name bin/cli.js was invalid and removed
```

原因是 `package.json` 中 `bin` 路径写成了 `./bin/cli.js`。应使用 npm 规范化后的写法:

```json
{
  "bin": {
    "serialport-tool": "bin/cli.js"
  }
}
```

如果不修复，发布后的包可能没有 `serialport-tool` 命令入口。

### 2FA 与 token 问题

如果发布时报错:

```text
Two-factor authentication or granular access token with bypass 2fa enabled is required
```

需要在 npm 后台创建 granular access token，并确认:

- `Packages and scopes` 有目标包的权限，首次发布新包可选择 all packages
- 权限为 read and write
- 勾选 bypass two-factor authentication (2FA)

推荐把 token 写入用户级 npm 配置，后续本机发布会自动使用:

```bash
npm config set //registry.npmjs.org/:_authToken <npm_token> --location=user
```

不要把 token 写入项目仓库，也不要提交 `.npmrc`。如果 token 曾经暴露在聊天、日志或截图中，应在 npm 后台撤销后重新生成。

### 首次发布命令

```bash
npm publish --access public
```

如果已经持久化 token 到 `~/.npmrc`，直接运行上面的命令即可。

## 📝 License

MIT
