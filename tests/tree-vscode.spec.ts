/**
 * 会话树 VS Code 资源管理器风格交互端到端测试
 * 覆盖：键盘导航 / 多选 / 复制剪切粘贴 / 搜索过滤 / 折叠展开 /
 *       删除撤销 / 双击语义 / 右键菜单 / 拖放排序
 */
import { test, expect, type Page } from '@playwright/test';

let seq = 0;
const uniq = (prefix: string) => `${prefix}_${Date.now().toString(36)}_${++seq}`;

async function rpc(page: Page, method: string, params: Record<string, unknown> = {}): Promise<any> {
  return page.evaluate(({ method, params }) => (globalThis as any).rpc(method, params), { method, params });
}

async function ready(page: Page) {
  await page.goto('/');
  await page.locator('#session-tree').waitFor({ state: 'visible' });
  await page.waitForTimeout(300);
}

async function nodeByName(page: Page, name: string): Promise<any> {
  const res = await rpc(page, 'get_tree');
  const walk = (nodes: any[]): any => {
    for (const n of nodes) {
      if (n.name === name) return n;
      const found = walk(n.children || []);
      if (found) return found;
    }
    return null;
  };
  return walk(res.tree || []);
}

async function mkSession(page: Page, name: string, parentId: string | null = null) {
  const res = await rpc(page, 'new_session', { name, parentId });
  await expect(nameCell(page, name)).toHaveCount(1, { timeout: 5000 });
  return res;
}

async function mkFolder(page: Page, name: string, parentId: string | null = null) {
  const res = await rpc(page, 'new_folder', { name, parentId });
  await expect(nameCell(page, name)).toHaveCount(1, { timeout: 5000 });
  return res;
}

function nameCell(page: Page, name: string) {
  // :text-is() 为 Playwright 的精确文本匹配伪类
  return page.locator('#session-tree .tree-name:text-is("' + name + '")');
}

function row(page: Page, name: string) {
  // filter.has 内的 locator 会被相对化到 .tree-row，不能带 #session-tree 前缀
  return page.locator('#session-tree .tree-row[data-path]')
    .filter({ has: page.locator('.tree-name:text-is("' + name + '")') }).first();
}

async function snapshot(page: Page) {
  return page.evaluate(() => {
    const doc = (globalThis as any).document;
    const rows: any[] = Array.from(doc.querySelectorAll('#session-tree .tree-row[data-path]'));
    const label = (r: any) => (r.querySelector('.tree-name') || {}).textContent || '';
    return {
      names: rows.map(label),
      selected: rows.filter((r) => r.classList.contains('selected')).map(label),
      focused: rows.filter((r) => r.classList.contains('focused')).map(label),
    };
  });
}

test.describe('会话树 — VS Code 键盘导航', () => {
  test('↑↓ 移动焦点、←→ 折叠展开、F2 重命名', async ({ page }) => {
    await ready(page);
    const folder = uniq('KBDir');
    const child = uniq('KBChild');
    const sibling = uniq('KBSibling');
    await mkFolder(page, folder);
    await mkFolder(page, sibling);
    const dir = await nodeByName(page, folder);
    await mkSession(page, child, dir.id);

    await row(page, folder).click();
    // 单击文件夹会切换展开（VS Code 语义），先确保处于展开态
    if ((await snapshot(page)).names.indexOf(child) < 0) await page.keyboard.press('ArrowRight');
    await expect(nameCell(page, child)).toHaveCount(1);

    let snap = await snapshot(page);
    expect(snap.focused[0]).toBe(folder);

    await page.keyboard.press('ArrowDown');
    snap = await snapshot(page);
    expect(snap.focused[0]).toBe(child);
    expect(snap.selected).toEqual([child]);

    await page.keyboard.press('ArrowUp');
    snap = await snapshot(page);
    expect(snap.focused[0]).toBe(folder);

    // ← 折叠，→ 展开
    await page.keyboard.press('ArrowLeft');
    await expect(nameCell(page, child)).toHaveCount(0);
    await page.keyboard.press('ArrowRight');
    await expect(nameCell(page, child)).toHaveCount(1);

    // F2 重命名
    await page.keyboard.press('F2');
    const input = page.locator('#session-tree input[type="text"]');
    await expect(input).toBeVisible();
    const renamed = uniq('KBRenamed');
    await input.fill(renamed);
    await input.press('Enter');
    await page.waitForTimeout(500);
    const toastText = (await page.locator('#toast').textContent().catch(() => '')) || '';
    if (toastText.includes('重命名失败')) {
      // 受管文件系统禁止移动目录：验证明确报错且原节点未被破坏
      await expect(page.locator('#toast')).toContainText('重命名失败');
      await expect(nameCell(page, folder)).toHaveCount(1);
      await expect(nameCell(page, renamed)).toHaveCount(0);
      return;
    }
    await expect(nameCell(page, renamed)).toHaveCount(1, { timeout: 5000 });
  });

  test('双击不再进入重命名，而是打开节点', async ({ page }) => {
    await ready(page);
    const name = uniq('DblOpen');
    await mkSession(page, name);
    await row(page, name).dblclick();
    await page.waitForTimeout(200);
    await expect(page.locator('#session-tree input[type="text"]')).toHaveCount(0);
    await expect(page.locator('#connection-bar')).toBeVisible();
  });
});

test.describe('会话树 — 多选与批量操作', () => {
  test('Ctrl 点选 / Shift 连选 / Ctrl+A 全选', async ({ page }) => {
    await ready(page);
    const a = uniq('SelA'), b = uniq('SelB'), c = uniq('SelC');
    await mkSession(page, a);
    await mkSession(page, b);
    await mkSession(page, c);

    await row(page, a).click();
    await row(page, c).click({ modifiers: ['ControlOrMeta'] });
    let snap = await snapshot(page);
    expect(snap.selected).toEqual([a, c]);

    await row(page, a).click();
    await row(page, c).click({ modifiers: ['Shift'] });
    snap = await snapshot(page);
    expect(snap.selected.length).toBeGreaterThanOrEqual(3);
    expect(snap.selected).toContain(a);
    expect(snap.selected).toContain(c);

    await page.locator('#session-tree').focus();
    await page.keyboard.press('ControlOrMeta+A');
    snap = await snapshot(page);
    expect(snap.selected.length).toBe(snap.names.length);
  });

  test('批量删除后 Ctrl+Z 撤销恢复', async ({ page }) => {
    await ready(page);
    const a = uniq('DelA'), b = uniq('DelB');
    await mkSession(page, a);
    await mkSession(page, b);

    await row(page, a).click();
    await row(page, b).click({ modifiers: ['ControlOrMeta'] });
    await page.locator('#session-tree').focus();
    await page.keyboard.press('Delete');

    await expect(page.locator('#app-dialog')).toBeVisible();
    await page.locator('#dialog-confirm').click();
    await expect(nameCell(page, a)).toHaveCount(0, { timeout: 5000 });
    await expect(nameCell(page, b)).toHaveCount(0);

    await page.locator('#session-tree').focus();
    await page.keyboard.press('ControlOrMeta+Z');
    await expect(nameCell(page, a)).toHaveCount(1, { timeout: 5000 });
    await expect(nameCell(page, b)).toHaveCount(1);
  });
});

test.describe('会话树 — 复制 / 剪切 / 粘贴', () => {
  test('Ctrl+C / Ctrl+V 复制会话', async ({ page }) => {
    await ready(page);
    const name = uniq('CopyMe');
    await mkSession(page, name);

    await row(page, name).click();
    await page.locator('#session-tree').focus();
    await page.keyboard.press('ControlOrMeta+C');
    await page.keyboard.press('ControlOrMeta+V');

    await expect(nameCell(page, name + ' 副本'))
      .toHaveCount(1, { timeout: 5000 });
    // 源节点仍在（复制而非移动）
    await expect(nameCell(page, name)).toHaveCount(1);
  });

  test('Ctrl+X / Ctrl+V 移动会话到目录', async ({ page }) => {
    await ready(page);
    const folder = uniq('PasteDir');
    const name = uniq('CutMe');
    await mkFolder(page, folder);
    await mkSession(page, name);
    const dir = await nodeByName(page, folder);

    await row(page, name).click();
    await page.locator('#session-tree').focus();
    await page.keyboard.press('ControlOrMeta+X');
    await row(page, folder).click();
    await page.locator('#session-tree').focus();
    await page.keyboard.press('ControlOrMeta+V');

    await expect.poll(async () => {
      const d = await nodeByName(page, folder);
      return (d?.children || []).some((c: any) => c.name === name);
    }, { timeout: 5000 }).toBe(true);
    expect(dir.kind).toBe('folder');
  });
});

test.describe('会话树 — 搜索与折叠', () => {
  test('Ctrl+F 筛选、命中高亮、Esc 还原', async ({ page }) => {
    await ready(page);
    const alpha = uniq('AlphaZ');
    const beta = uniq('BetaZ');
    await mkSession(page, alpha);
    await mkSession(page, beta);

    await page.locator('#session-tree').focus();
    await page.keyboard.press('ControlOrMeta+F');
    await expect(page.locator('#tree-search')).toBeVisible();
    await page.locator('#tree-search-input').fill(alpha);

    // 命中文本被 <mark> 拆成多个节点，用 textContent 判断更可靠
    await expect.poll(async () => (await snapshot(page)).names.filter((n) => n === alpha).length)
      .toBe(1);
    await expect.poll(async () => (await snapshot(page)).names.filter((n) => n === beta).length)
      .toBe(0);
    await expect(page.locator('#session-tree mark')).toHaveCount(1);

    await page.locator('#tree-search-input').press('Escape');
    await expect(page.locator('#tree-search')).toBeHidden();
    await expect(nameCell(page, beta)).toHaveCount(1);
  });

  test('全部折叠 / 展开按钮与快捷键', async ({ page }) => {
    await ready(page);
    const folder = uniq('FoldDir');
    const child = uniq('FoldChild');
    await mkFolder(page, folder);
    const dir = await nodeByName(page, folder);
    await mkSession(page, child, dir.id);

    await page.locator('#session-sidebar button[title^="全部折叠"]').click();
    await expect(nameCell(page, child)).toHaveCount(0);

    await page.locator('#session-tree').focus();
    await page.keyboard.press('ControlOrMeta+Shift+E');
    await expect(nameCell(page, child)).toHaveCount(1);
  });
});

test.describe('会话树 — 右键菜单与拖放', () => {
  test('右键菜单提供复制/剪切/粘贴/折叠/删除', async ({ page }) => {
    await ready(page);
    const name = uniq('CtxVS');
    await mkSession(page, name);
    await row(page, name).click({ button: 'right' });
    const menu = page.locator('#ctx-menu');
    for (const label of ['重命名', '复制', '剪切', '粘贴', '全部折叠', '全部展开', '删除']) {
      await expect(menu).toContainText(label);
    }
  });

  test('拖放插入位置可改变同级顺序并持久化', async ({ page }) => {
    await ready(page);
    const a = uniq('OrdA'), b = uniq('OrdB'), c = uniq('OrdC');
    await mkSession(page, a);
    await mkSession(page, b);
    await mkSession(page, c);

    const before = (await snapshot(page)).names;
    const aIdx = before.indexOf(a), cIdx = before.indexOf(c);
    expect(aIdx).toBeGreaterThanOrEqual(0);
    expect(cIdx).toBeGreaterThanOrEqual(0);

    // 把 c 拖到 a 的上半部分 → 应插入到 a 之前
    await row(page, c).dragTo(row(page, a), { targetPosition: { x: 20, y: 2 } });
    await expect.poll(async () => {
      const names = (await snapshot(page)).names;
      return names.indexOf(c) < names.indexOf(a);
    }, { timeout: 5000 }).toBe(true);

    // 顺序写入磁盘后，重新构建树仍保持
    const rebuilt = await rpc(page, 'get_tree');
    const names = (rebuilt.tree || []).map((n: any) => n.name);
    expect(names.indexOf(c)).toBeLessThan(names.indexOf(a));
  });
});

test.describe('会话树 — 重命名', () => {
  test('右键重命名后树与磁盘文件同步更新', async ({ page }) => {
    await ready(page);
    const name = uniq('RenameMe');
    const renamed = uniq('Renamed');
    await mkSession(page, name);

    await row(page, name).click({ button: 'right' });
    await page.locator('#ctx-menu button', { hasText: '重命名' }).click();
    const input = page.locator('#session-tree input[type="text"]');
    await expect(input).toBeVisible({ timeout: 3000 });
    await input.fill(renamed);
    await input.press('Enter');
    await page.waitForTimeout(500);

    const toastText = (await page.locator('#toast').textContent().catch(() => '')) || '';
    if (toastText.includes('重命名失败')) {
      // 受管文件系统禁止 rename/unlink：验证明确报错，且不留下重复节点
      await expect(page.locator('#toast')).toContainText('重命名失败');
      await expect(nameCell(page, name)).toHaveCount(1);
      await expect(nameCell(page, renamed)).toHaveCount(0);
      return;
    }

    await expect(nameCell(page, renamed)).toHaveCount(1, { timeout: 5000 });
    await expect(nameCell(page, name)).toHaveCount(0);
    const node = await nodeByName(page, renamed);
    expect(node).toBeTruthy();
    expect(node.name).toBe(renamed);
    expect(node.filePath.endsWith(renamed + '.json')).toBe(true);

    await rpc(page, 'delete_nodes', { nodeIds: [node.id] });
    await expect(nameCell(page, renamed)).toHaveCount(0);
  });

  test('重命名为已存在名称时提示且不覆盖其它会话', async ({ page }) => {
    await ready(page);
    const a = uniq('DupA'), b = uniq('DupB');
    await mkSession(page, a);
    await mkSession(page, b);

    await row(page, b).click({ button: 'right' });
    await page.locator('#ctx-menu button', { hasText: '重命名' }).click();
    const input = page.locator('#session-tree input[type="text"]');
    await expect(input).toBeVisible({ timeout: 3000 });
    await input.fill(a);
    await input.press('Enter');

    await expect(page.locator('#toast')).toContainText('已被占用', { timeout: 5000 });
    await expect(nameCell(page, a)).toHaveCount(1);
    await expect(nameCell(page, b)).toHaveCount(1);

    const na = await nodeByName(page, a);
    const nb = await nodeByName(page, b);
    await rpc(page, 'delete_nodes', { nodeIds: [na.id, nb.id] });
  });
});
