import { useCallback } from "react";
import { useGroupStore } from "../../stores/groupStore";
import { useShortcutStore, Shortcut } from "../../stores/shortcutStore";
import ShortcutItem from "../shortcuts/ShortcutItem";
import { useDragDrop } from "../../hooks/useDragDrop";
import "./ContentArea.scss";

export default function ContentArea() {
  const { groups, activeGroupId } = useGroupStore();
  const { shortcuts, viewMode, setViewMode, addShortcut } = useShortcutStore();

  const activeGroup = groups.find((g) => g.id === activeGroupId);
  const groupShortcuts = shortcuts.filter((s) => s.groupId === activeGroupId);

  // Note: browser HTML5 drag-drop API only provides file.name, not full path.
  // Full paths are handled by Tauri's native onDragDropEvent in MainWindow.tsx.
  // This handler serves as a fallback for in-webview drag scenarios.
  const handleDrop = useCallback(
    (files: File[]) => {
      files.forEach((file) => {
        const shortcut: Shortcut = {
          id: `shortcut-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
          name: file.name.replace(/\.[^/.]+$/, ""),
          target: file.name, // TODO: Tauri HTML5 File API limitation — only file.name available, not full path. Native drag-drop with full paths is handled in MainWindow.tsx.
          shortcutType: file.name.endsWith(".exe")
            ? "application"
            : file.name.endsWith(".url")
            ? "url"
            : "file",
          groupId: activeGroupId || "default-apps",
          sortOrder: groupShortcuts.length,
          useCount: 0,
          createdAt: Date.now(),
          runType: "normal",
        };
        addShortcut(shortcut);
      });
    },
    [activeGroupId, groupShortcuts.length, addShortcut]
  );

  const { isDragging, dragHandlers } = useDragDrop({
    onDrop: handleDrop,
  });

  const handleAddShortcut = () => {
    const name = prompt("请输入名称：");
    if (!name) return;
    const target = prompt("请输入目标路径或网址：");
    if (!target) return;

    const shortcut: Shortcut = {
      id: `shortcut-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`,
      name,
      target,
      shortcutType: target.startsWith("http")
        ? "url"
        : target.endsWith(".exe") || target.endsWith(".lnk")
        ? "application"
        : "file",
      groupId: activeGroupId || "default-apps",
      sortOrder: groupShortcuts.length,
      useCount: 0,
      createdAt: Date.now(),
      runType: "normal",
    };
    addShortcut(shortcut);
  };

  return (
    <div
      className={`content-area ${isDragging ? "dragging" : ""}`}
      {...dragHandlers}
    >
      <div className="content-header">
        <div className="content-title">
          <span className="content-group-name">
            {activeGroup?.name || "未选择分组"}
          </span>
          <span className="content-count">{groupShortcuts.length} 个项目</span>
        </div>
        <div className="content-actions">
          <div className="view-mode-switcher">
            <button
              className={`view-btn ${viewMode === "large" ? "active" : ""}`}
              onClick={() => setViewMode("large")}
              title="大图标"
            >
              ▦
            </button>
            <button
              className={`view-btn ${viewMode === "small" ? "active" : ""}`}
              onClick={() => setViewMode("small")}
              title="小图标"
            >
              ▧
            </button>
            <button
              className={`view-btn ${viewMode === "list" ? "active" : ""}`}
              onClick={() => setViewMode("list")}
              title="列表"
            >
              ☰
            </button>
          </div>
          <button className="add-btn" onClick={handleAddShortcut} title="添加快捷方式">
            + 添加
          </button>
        </div>
      </div>
      <div className={`content-body view-${viewMode}`}>
        {isDragging && (
          <div className="drag-overlay">
            <div className="drag-icon">📥</div>
            <div className="drag-text">释放以添加快捷方式</div>
          </div>
        )}
        {groupShortcuts.length === 0 && !isDragging ? (
          <div className="empty-state">
            <div className="empty-icon">📦</div>
            <div className="empty-text">暂无快捷方式</div>
            <div className="empty-hint">
              拖拽文件到此处或点击"添加"按钮
            </div>
          </div>
        ) : (
          groupShortcuts.map((shortcut) => (
            <ShortcutItem key={shortcut.id} shortcut={shortcut} />
          ))
        )}
      </div>
    </div>
  );
}
