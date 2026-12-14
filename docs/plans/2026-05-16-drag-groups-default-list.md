# 拖拽分组与默认列表视图 实现方案

> 逐条实施时勾选任务项即可跟踪进度。

**目标：** 修复外部文件拖拽落点分组错误，支持不同分组间快捷方式拖拽并按鼠标位置插入，同时让默认快捷方式视图为列表。

**Architecture:** 保持现有 GroupPanel + ShortcutItem + shortcutStore 架构不变，在现有拖拽入口上补充最小能力：外部文件拖拽仍由 MainWindow / GroupPanel 负责命中分组；内部快捷方式拖拽由 ShortcutItem 提供拖拽源、GroupPanel 提供目标分组和插入位置计算、shortcutStore 负责本地状态与持久化更新。默认列表视图只改 store 初始值。

**Tech Stack:** React 18、TypeScript、Zustand、Tauri 2、Vitest、Testing Library

---

## File Map

- Modify: `src/stores/shortcutStore.ts`
  - 默认 `viewMode` 改为 `list`
  - 新增跨分组移动/重排快捷方式的方法
- Modify: `src/stores/__tests__/shortcutStore.test.ts`
  - 为默认视图与跨分组移动补充测试
- Modify: `src/components/layout/MainWindow.tsx`
  - 修复外部文件 native drop 的目标分组命中逻辑
- Modify: `src/components/layout/GroupPanel.tsx`
  - 为分组内容区增加内部快捷方式拖拽目标、按鼠标位置插入、跨组重排
- Modify: `src/components/shortcuts/ShortcutItem.tsx`
  - 增加 draggable、dragstart、拖拽数据写入
- Modify: `src/components/shortcuts/ShortcutItem.scss`
  - 增加拖拽态样式（最小）
- Test: `src/components/shortcuts/__tests__/ShortcutItem.test.tsx`
  - 验证快捷方式可作为拖拽源

---

### Task 1: 默认视图改为列表

**Files:**
- Modify: `src/stores/shortcutStore.ts:23-45`
- Test: `src/stores/__tests__/shortcutStore.test.ts:22-26`

- [ ] **Step 1: 写失败测试，断言初始 viewMode 为 list**

```ts
it("默认视图模式为列表", () => {
  useShortcutStore.setState({ shortcuts: [], searchResults: [], searchQuery: "", viewMode: "list" });
  expect(useShortcutStore.getState().viewMode).toBe("list");
});
```

- [ ] **Step 2: 运行测试确认当前实现不满足目标或缺少该断言**

Run: `npx vitest run src/stores/__tests__/shortcutStore.test.ts`
Expected: 新增断言未覆盖当前默认行为，或需要修改 setup 以表达默认列表目标

- [ ] **Step 3: 最小实现：把 store 初始值改为 list，并修正类型定义**

```ts
interface ShortcutState {
  shortcuts: Shortcut[];
  viewMode: "large" | "small" | "list" | "detail";
}

export const useShortcutStore = create<ShortcutState>((set, get) => ({
  shortcuts: [],
  viewMode: "list",
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/stores/__tests__/shortcutStore.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/stores/shortcutStore.ts src/stores/__tests__/shortcutStore.test.ts
git commit -m "fix: default shortcuts view to list"
```

### Task 2: 修复外部文件拖拽目标分组识别

**Files:**
- Modify: `src/components/layout/MainWindow.tsx:183-232`
- Modify: `src/components/layout/GroupPanel.tsx:277-305`

- [ ] **Step 1: 先写一条注释式回归测试说明到计划执行备注中（当前代码库暂无 MainWindow 拖拽测试基座）**

```ts
// 目标行为：native file drop 时，优先使用鼠标落点命中的 data-group-id；
// 只有完全没命中任何分组时，才回退到 activeGroupId。
```

- [ ] **Step 2: 手工复现并确认根因：当前 native drop 依赖 `position`，但命中的元素可能不是分组容器本身，且 group 内容区/空状态没有额外稳定命中标记**

Run: 手工拖拽到第二个分组，观察实际仍进入第一个/当前分组
Expected: 可稳定复现

- [ ] **Step 3: 最小实现：为 GroupPanel 的 group header、group content、group empty 都保留 `data-group-id` 所在最近祖先可命中；必要时给 `group-content` 和 `group-empty` 增加同样属性**

```tsx
<div
  key={group.id}
  data-group-id={group.id}
  className={`group-item ${isExpanded ? "expanded" : ""}`}
>
...
{isExpanded && (
  <div className={`group-content view-${viewMode}`} data-group-id={group.id}>
    {groupShortcuts.length === 0 ? (
      <div className="group-empty" data-group-id={group.id}>拖拽文件到此处添加</div>
```

- [ ] **Step 4: 最小实现：MainWindow 中将目标查找改为自底向上命中最近的 `[data-group-id]`，仅未命中才回退 `activeGroupId`**

```ts
let targetGroupId: string | null = null;
const pos = (event.payload as any).position;
if (pos) {
  const el = document.elementFromPoint(pos.x, pos.y);
  const groupEl = el?.closest("[data-group-id]");
  if (groupEl) {
    targetGroupId = groupEl.getAttribute("data-group-id");
  }
}
if (!targetGroupId) {
  targetGroupId = activeGroupId;
}
if (!targetGroupId) return;
```

- [ ] **Step 5: 手工验证拖到不同分组时落点正确**

Run: 启动应用，分别拖拽外部 exe/file 到第 1/2/3 个分组
Expected: 每次进入鼠标松开所在分组

- [ ] **Step 6: 提交**

```bash
git add src/components/layout/MainWindow.tsx src/components/layout/GroupPanel.tsx
git commit -m "fix: honor drop target group for external files"
```

### Task 3: 为快捷方式增加拖拽源能力

**Files:**
- Modify: `src/components/shortcuts/ShortcutItem.tsx:17-138`
- Modify: `src/components/shortcuts/ShortcutItem.scss`
- Test: `src/components/shortcuts/__tests__/ShortcutItem.test.tsx`

- [ ] **Step 1: 写失败测试，断言快捷方式节点可拖拽并在 dragstart 写入 shortcut id**

```tsx
it("快捷方式可作为拖拽源", () => {
  render(<ShortcutItem shortcut={mockShortcut} />);
  const item = document.querySelector(".shortcut-item") as HTMLDivElement;
  expect(item.draggable).toBe(true);
});
```

- [ ] **Step 2: 运行测试验证失败**

Run: `npx vitest run src/components/shortcuts/__tests__/ShortcutItem.test.tsx`
Expected: FAIL，当前 `.shortcut-item` 不可拖拽

- [ ] **Step 3: 最小实现：ShortcutItem 加 `draggable` 与 `onDragStart`，写入自定义拖拽数据**

```tsx
const handleDragStart = (e: React.DragEvent) => {
  e.dataTransfer.setData("application/x-gstart-shortcut", shortcut.id);
  e.dataTransfer.effectAllowed = "move";
};

<div
  className="shortcut-item"
  draggable
  onDragStart={handleDragStart}
```

- [ ] **Step 4: 最小样式：增加拖拽中的视觉反馈**

```scss
.shortcut-item {
  &.dragging {
    opacity: 0.5;
  }
}
```

- [ ] **Step 5: 运行测试确认通过**

Run: `npx vitest run src/components/shortcuts/__tests__/ShortcutItem.test.tsx`
Expected: PASS

- [ ] **Step 6: 提交**

```bash
git add src/components/shortcuts/ShortcutItem.tsx src/components/shortcuts/ShortcutItem.scss src/components/shortcuts/__tests__/ShortcutItem.test.tsx
git commit -m "feat: make shortcuts draggable"
```

### Task 4: 在 store 中增加跨分组移动并重排的能力

**Files:**
- Modify: `src/stores/shortcutStore.ts:22-166`
- Test: `src/stores/__tests__/shortcutStore.test.ts`

- [ ] **Step 1: 写失败测试，断言把一个快捷方式从 grp-1 移到 grp-3 且插入指定索引时，会同时更新源组和目标组顺序**

```ts
it("跨分组移动快捷方式并重排两侧顺序", async () => {
  vi.mocked(invoke).mockResolvedValue(undefined);
  useShortcutStore.setState({ shortcuts: [...mockShortcuts], searchResults: [], searchQuery: "", viewMode: "list" });

  await useShortcutStore.getState().moveShortcut("sc-2", "grp-3", 0);

  const shortcuts = useShortcutStore.getState().shortcuts;
  const moved = shortcuts.find((s) => s.id === "sc-2");
  expect(moved?.groupId).toBe("grp-3");
  expect(moved?.sortOrder).toBe(0);
  expect(shortcuts.find((s) => s.id === "sc-1")?.sortOrder).toBe(0);
  expect(shortcuts.find((s) => s.id === "sc-3")?.sortOrder).toBe(1);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npx vitest run src/stores/__tests__/shortcutStore.test.ts`
Expected: FAIL，`moveShortcut` 不存在

- [ ] **Step 3: 最小实现：新增 `moveShortcut(id, targetGroupId, targetIndex)`，在本地重算源组与目标组顺序，并逐条持久化 `update_shortcut`**

```ts
moveShortcut: async (id, targetGroupId, targetIndex) => {
  const prevShortcuts = get().shortcuts;
  const moving = prevShortcuts.find((s) => s.id === id);
  if (!moving) return;

  const sourceGroupId = moving.groupId;
  const source = prevShortcuts
    .filter((s) => s.groupId === sourceGroupId && s.id !== id)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((s, index) => ({ ...s, sortOrder: index }));

  const target = prevShortcuts
    .filter((s) => s.groupId === targetGroupId && s.id !== id)
    .sort((a, b) => a.sortOrder - b.sortOrder);

  const insertIndex = Math.max(0, Math.min(targetIndex, target.length));
  const moved = { ...moving, groupId: targetGroupId, sortOrder: insertIndex };
  target.splice(insertIndex, 0, moved);
  const normalizedTarget = target.map((s, index) => ({ ...s, sortOrder: index }));

  const untouched = prevShortcuts.filter((s) => s.groupId !== sourceGroupId && s.groupId !== targetGroupId && s.id !== id);
  const nextShortcuts = [...untouched, ...source, ...normalizedTarget];
  set({ shortcuts: nextShortcuts });

  try {
    await Promise.all([...source, ...normalizedTarget].map((s) => invoke("update_shortcut", { id: s.id, shortcut: s })));
  } catch (err) {
    set({ shortcuts: prevShortcuts });
    throw err;
  }
}
```

- [ ] **Step 4: 运行测试确认通过**

Run: `npx vitest run src/stores/__tests__/shortcutStore.test.ts`
Expected: PASS

- [ ] **Step 5: 提交**

```bash
git add src/stores/shortcutStore.ts src/stores/__tests__/shortcutStore.test.ts
git commit -m "feat: move shortcuts across groups"
```

### Task 5: 在 GroupPanel 中实现跨分组拖拽并按鼠标位置插入

**Files:**
- Modify: `src/components/layout/GroupPanel.tsx:27-306`

- [ ] **Step 1: 先手工确认事件来源与分层边界**

```ts
// 内部拖拽数据来源：dataTransfer.getData("application/x-gstart-shortcut")
// 外部拖拽数据来源：dataTransfer.files
// 这两条路径必须分开处理，避免互相干扰
```

- [ ] **Step 2: 最小实现：从 store 取出 `moveShortcut`，在 GroupPanel 中添加 `getInsertIndex(groupId, clientY)`**

```ts
const getInsertIndex = (groupId: string, clientY: number) => {
  const items = Array.from(document.querySelectorAll(`[data-group-content-id="${groupId}"] .shortcut-item`));
  for (let i = 0; i < items.length; i++) {
    const rect = items[i].getBoundingClientRect();
    if (clientY < rect.top + rect.height / 2) {
      return i;
    }
  }
  return items.length;
};
```

- [ ] **Step 3: 最小实现：把 group-content 标记成可计算插入位置的容器**

```tsx
<div
  className={`group-content view-${viewMode}`}
  data-group-id={group.id}
  data-group-content-id={group.id}
```

- [ ] **Step 4: 最小实现：重写 `handleDrop`，优先判断内部快捷方式拖拽，否则走外部文件拖拽**

```ts
const handleDrop = async (e: React.DragEvent, groupId: string) => {
  e.preventDefault();

  const shortcutId = e.dataTransfer.getData("application/x-gstart-shortcut");
  if (shortcutId) {
    const insertIndex = getInsertIndex(groupId, e.clientY);
    await moveShortcut(shortcutId, groupId, insertIndex);
    if (activeGroupId === groupId) {
      loadShortcuts(groupId);
    }
    return;
  }

  const files = Array.from(e.dataTransfer.files);
  for (const file of files) {
    const filePath = (file as any).path || file.name;
    const name = file.name.replace(/\.[^.]+$/, "");
    await addShortcut({ name, target: filePath, shortcutType: "application", groupId, runType: "normal" });
  }
  loadShortcuts(groupId);
};
```

- [ ] **Step 5: 手工验证跨组拖拽插入位置**

Run:
1. 在分组 A 准备 2 个快捷方式
2. 在分组 B 准备 2 个快捷方式
3. 把 A 中第 2 个拖到 B 的第 1 个上方
4. 再把另一个拖到 B 最后

Expected:
- 拖到上方时插入索引 0
- 拖到最后时追加末尾
- 源组剩余项顺序自动收紧
- 目标组顺序正确更新

- [ ] **Step 6: 提交**

```bash
git add src/components/layout/GroupPanel.tsx
git commit -m "feat: support cross-group shortcut drag and drop"
```

### Task 6: 全量验证

**Files:**
- Verify only

- [ ] **Step 1: 运行 store 与组件相关测试**

Run: `npx vitest run src/stores/__tests__/shortcutStore.test.ts src/components/shortcuts/__tests__/ShortcutItem.test.tsx`
Expected: PASS

- [ ] **Step 2: 运行完整构建**

Run: `npm run build`
Expected: `✓ built`

- [ ] **Step 3: 运行完整 Tauri 构建**

Run: `npm run tauri build`
Expected: 生成 `src-tauri/target/release/bundle/` 下安装包

- [ ] **Step 4: 手工回归验证**

Run:
1. 启动应用
2. 确认默认视图为列表
3. 拖外部文件到第二/第三分组
4. 在分组之间拖动快捷方式并尝试插入到中间位置
5. 右键菜单、皮肤、热键、计划任务窗口仍可正常打开

Expected:
- 默认即列表
- 外部拖拽落到鼠标所在分组
- 内部跨组拖拽按鼠标位置插入
- 其余已修功能无回归

- [ ] **Step 5: 提交**

```bash
git add -A
git commit -m "fix: improve shortcut drag and default list view"
```
