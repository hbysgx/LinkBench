# 项目协作规则（AGENTS.md）

本文件是 AI 助手与开发者在本仓库工作的**强制约定**，优先级高于个人习惯。

## UI 硬规则：禁止浏览器原生弹窗

**严禁**在前端代码中调用 `alert()` / `confirm()` / `prompt()`（含 `window.alert()` 等前缀形式），也禁止依赖任何浏览器默认对话框。原因：

- 原生弹窗阻塞主线程，样式与本项目浅色主题不一致，无法定制按钮文案、图标与危险态；
- 无法适配键盘操作（Enter/Esc）与无障碍属性；
- 在 Playwright 自动化中需要额外的 `dialog` 监听，破坏端到端测试的一致性。

**统一替代方案**（实现位于 `src/public/index.html` 的「统一对话框」区）：

| 场景 | 调用 | 返回值 |
|---|---|---|
| 确认 / 危险操作 | `await showConfirm({ title, message, confirmText: '删除', danger: true, icon: '🗑️' })` | `Promise<boolean>` |
| 单行文本输入 | `await showPrompt({ title, message, placeholder, confirmText: '创建', maxLength })` | `Promise<string \| null>` |
| 纯信息提示 | `await showAlert({ title, message })` | `Promise<true>` |

自定义对话框的约定：

- 复用 `.modal-overlay` / `.modal` / `.btn` 系列样式与 CSS 变量，保持界面风格一致；
- 支持 Enter 确认、Esc 取消、点击遮罩取消、自动聚焦、关闭后归还焦点；
- 危险操作使用 `danger: true` + `btn-danger`；
- 带 `role="dialog"`、`aria-modal`、`aria-labelledby`；文本一律用 `textContent` 写入，禁止拼接 HTML；
- 选择器固定为 `#app-dialog`、`#dialog-title`、`#dialog-message`、`#dialog-input`、`#dialog-confirm`、`#dialog-cancel`，测试据此交互，不要随意改名。

**自动化约束**：`npm run check:ui` 会扫描 `src/`、`bin/`、`tests/`，检出原生弹窗调用即失败；`npm run build` 通过 `prebuild` 自动执行该检查。禁止通过注释、字符串拼接等方式绕过检查。

## 其它约定

- 前端是单文件 `src/public/index.html`（内联 CSS/JS）。修改后必须 `npm run build` 同步 `dist/public/index.html`；服务在启动时把 HTML 读入内存，因此还需重启服务才能看到改动。
- 界面文案使用中文；配色沿用 `:root` 中的 CSS 变量（`--accent` 品牌绿、`--red` 危险色等）。
- 新增交互若涉及确认/输入，一律走上述自定义对话框，不得引入第三方弹窗库。
- 会话树交互对标 VS Code 资源管理器（内联新建/重命名用 `F2`、右键菜单、拖放移动与排序、键盘导航、多选、复制粘贴、筛选）；新增操作优先复用批量 RPC（`delete_nodes` / `copy_nodes` / `move_nodes` / `reorder_nodes` / `undo_delete`），一次广播完成，避免逐条 RPC 造成 UI 抖动。
- **树节点 id 必须稳定**：`TreeNode.id` 由 `filePath` 哈希派生（`session-store.ts` 的 `nodeId()`），禁止改回随机 `uuid()`。后端每次 `buildTree()` 都会重建整棵树，随机 id 会让前端在广播到达前持有的 id 失效，导致「单击会话后立即复制/粘贴/删除」静默失败。前端的选中、焦点、展开、剪贴板一律以 `filePath` 为键。
- 会话树内联新建/重命名期间收到 `tree_updated` 不得直接重绘（会打断输入），用 `treeView.pendingRender` 延迟到 `clearEditingState()` 后补绘。
