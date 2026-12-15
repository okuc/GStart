import { useState, useRef, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import { useShortcutStore, Shortcut } from "../../stores/shortcutStore";
import ShortcutEditDialog, { describeStoredPath } from "./ShortcutEditDialog";
import Icon, { type IconName } from "../common/Icon";
import { toast, notifyError } from "../../lib/toast";
import "./ShortcutItem.scss";

interface Props {
  shortcut: Shortcut;
  /** 拖拽时用于指示插入位置（由分组容器计算） */
  dropBefore?: boolean;
  dropAfter?: boolean;
  selected?: boolean;
  /** 非手动排序模式下禁止拖拽，避免打乱用户的手动顺序 */
  draggable?: boolean;
  /** Ctrl/Shift 点选时交给分组容器统一维护选择集 */
  onSelect?: (id: string, modifiers: { ctrl: boolean; shift: boolean }) => void;
}

/** 没有提取到真实图标时的占位图标，按类型区分（用线性图标，不用 emoji）。 */
const typeIcons: Record<string, IconName> = {
  application: "monitor",
  folder: "folder",
  url: "globe",
  file: "file",
  // 音速启动导入的系统动作（关机/重启/锁屏/音量…）没有实体文件，用闪电占位
  command: "zap",
};

export default function ShortcutItem({ shortcut, dropBefore, dropAfter, selected, onSelect, draggable = true }: Props) {
  const { launchShortcut, deleteShortcut, updateShortcut } = useShortcutStore();
  const [showCtx, setShowCtx] = useState(false);
  const [ctxPos, setCtxPos] = useState({ x: 0, y: 0 });
  const [showEditDialog, setShowEditDialog] = useState(false);
  const [isDragging, setIsDragging] = useState(false);
  const ctxRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const close = (e: MouseEvent) => {
      if (ctxRef.current && !ctxRef.current.contains(e.target as Node)) {
        setShowCtx(false);
      }
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, []);

  const handleClick = (e: React.MouseEvent) => {
    // 只有按住 Ctrl / Shift 才进入多选，普通点击保持“点一下就启动”的习惯
    if (e.ctrlKey || e.metaKey || e.shiftKey) {
      e.preventDefault();
      onSelect?.(shortcut.id, { ctrl: e.ctrlKey || e.metaKey, shift: e.shiftKey });
      return;
    }
    launchShortcut(shortcut.id);
  };

  const handleDragStart = (e: React.DragEvent) => {
    e.dataTransfer.setData("application/x-gstart-shortcut", shortcut.id);
    e.dataTransfer.effectAllowed = "move";
    setIsDragging(true);
  };

  const handleDragEnd = () => {
    setIsDragging(false);
  };

  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    const menuWidth = 160;
    const menuHeight = 220;
    let x = e.clientX;
    let y = e.clientY;
    if (x + menuWidth > window.innerWidth) x = window.innerWidth - menuWidth - 4;
    if (y + menuHeight > window.innerHeight) y = window.innerHeight - menuHeight - 4;
    if (x < 0) x = 4;
    if (y < 0) y = 4;
    setCtxPos({ x, y });
    setShowCtx(true);
  };

  const handleDelete = () => {
    if (confirm(`删除 "${shortcut.name}"？`)) {
      deleteShortcut(shortcut.id);
    }
    setShowCtx(false);
  };

  const handleEdit = () => {
    setShowEditDialog(true);
    setShowCtx(false);
  };

  const handleRunAsAdmin = () => {
    launchShortcut(shortcut.id, "admin");
    setShowCtx(false);
  };

  const handleOpenFileLocation = async () => {
    setShowCtx(false);
    try {
      await invoke("open_file_location", { target: shortcut.target });
    } catch (err) {
      notifyError(err, "打开所在目录失败");
    }
  };

  const handleRefreshFavicon = async () => {
    setShowCtx(false);
    toast("正在获取网站图标…", "info");
    try {
      const favicon = await invoke<{ dataUrl: string }>("fetch_favicon", { url: shortcut.target });
      if (favicon?.dataUrl) {
        await updateShortcut(shortcut.id, { iconCache: favicon.dataUrl, id: shortcut.id });
        toast("网站图标已更新", "success");
      } else {
        toast("未能获取网站图标");
      }
    } catch (err) {
      notifyError(err, "获取网站图标失败");
    }
  };

  const handleCopyPath = async () => {
    setShowCtx(false);
    try {
      // 复制还原后的真实绝对路径，而不是可能带 ./ 前缀或引号的原始存储值
      const real = await invoke<string>("resolve_target_path", { target: shortcut.target });
      await navigator.clipboard.writeText(real);
      toast("已复制路径", "success");
    } catch (err) {
      notifyError(err, "复制路径失败");
    }
  };

  return (
    <>
      <div
        className={`shortcut-item ${isDragging ? "dragging" : ""} ${dropBefore ? "drop-before" : ""} ${dropAfter ? "drop-after" : ""} ${selected ? "selected" : ""}`}
        onClick={handleClick}
        onContextMenu={handleContextMenu}
        onDragStart={handleDragStart}
        onDragEnd={handleDragEnd}
        draggable={draggable}
        title={`${shortcut.name}\n目标（${describeStoredPath(shortcut.target)}）：${shortcut.target}`}
      >
        <div className="shortcut-icon">
          {shortcut.iconCache ? (
            <img src={shortcut.iconCache} alt={shortcut.name} />
          ) : (
            <span className="shortcut-emoji">
              <Icon name={typeIcons[shortcut.shortcutType] || "package"} size={30} strokeWidth={1.3} />
            </span>
          )}
        </div>
        <div className="shortcut-name">{shortcut.name}</div>
        <span className="shortcut-target" title={shortcut.target}>{shortcut.target}</span>
        <span className="shortcut-usage">{shortcut.useCount} 次</span>
      </div>

      {showCtx && (
        <div
          ref={ctxRef}
          className="context-menu"
          style={{ top: ctxPos.y, left: ctxPos.x, position: "fixed" }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div className="menu-item" onClick={() => { launchShortcut(shortcut.id); setShowCtx(false); }}>打开</div>
          <div className="menu-item" onClick={handleRunAsAdmin}>以管理员身份运行</div>
          <div className="menu-divider" />
          <div className="menu-item" onClick={handleEdit}>编辑</div>
          {shortcut.shortcutType === "url" && (
            <div className="menu-item" onClick={handleRefreshFavicon}>更新网站图标</div>
          )}
          {shortcut.shortcutType !== "url" && shortcut.shortcutType !== "command" && (
            <div className="menu-item" onClick={handleOpenFileLocation}>打开文件位置</div>
          )}
          <div className="menu-item" onClick={handleCopyPath}>复制目标路径</div>
          <div className="menu-divider" />
          <div className="menu-item" onClick={handleDelete}>删除</div>
        </div>
      )}

      {showEditDialog && (
        <ShortcutEditDialog
          shortcut={shortcut}
          onSave={(updates) => {
            updateShortcut(shortcut.id, { ...updates, id: shortcut.id });
            setShowEditDialog(false);
          }}
          onClose={() => setShowEditDialog(false)}
        />
      )}
    </>
  );
}
