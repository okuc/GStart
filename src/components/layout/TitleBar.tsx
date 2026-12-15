import { useState, useEffect } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { openDialog } from "../../lib/dialogBus";
import { useConfigStore } from "../../stores/configStore";
import { useShortcutStore, Shortcut } from "../../stores/shortcutStore";
import Icon from "../common/Icon";
import "./TitleBar.scss";

/**
 * 标题栏只负责「触发」：所有对话框都由 GroupPanel 统一托管，
 * 这里通过 open-dialog 事件转发，避免两处各渲染一套导致弹窗叠两层。
 */
export default function TitleBar() {
  const { opacity, setOpacity, setDockPosition, dockPosition } = useConfigStore();
  const [showMenu, setShowMenu] = useState(false);

  // Search state
  const { searchQuery, setSearchQuery, searchResults, searchShortcuts, launchShortcut } = useShortcutStore();
  const [showSearchResults, setShowSearchResults] = useState(false);

  const triggerDialog = (name: "settings" | "skin" | "hotkey" | "task" | "plugin" | "about") => {
    setShowMenu(false);
    openDialog(name);
  };

  const handleSearchChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const query = e.target.value;
    setSearchQuery(query);
    if (query.trim()) {
      searchShortcuts(query);
      setShowSearchResults(true);
    } else {
      setShowSearchResults(false);
    }
  };

  const handleSearchResultClick = (shortcut: Shortcut) => {
    launchShortcut(shortcut.id);
    setSearchQuery("");
    setShowSearchResults(false);
  };

  // 回车启动第一个结果，Esc 清空搜索 —— 和 VStart 的操作习惯一致
  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" && searchResults.length > 0) {
      e.preventDefault();
      handleSearchResultClick(searchResults[0]);
    } else if (e.key === "Escape") {
      e.preventDefault();
      setSearchQuery("");
      setShowSearchResults(false);
      (e.target as HTMLInputElement).blur();
    }
  };

  // Close search results when clicking outside
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (showSearchResults) {
        const target = e.target as HTMLElement;
        if (!target.closest(".search-container")) {
          setShowSearchResults(false);
        }
      }
    };
    document.addEventListener("click", handleClickOutside);
    return () => document.removeEventListener("click", handleClickOutside);
  }, [showSearchResults]);

  const handleSettings = () => {
    setShowMenu(!showMenu);
  };

  // 设置菜单：点击菜单外任意处关闭（和功能菜单一致，避免菜单一直挂着）
  useEffect(() => {
    if (!showMenu) return;
    const onDown = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest(".titlebar-menu, .titlebar-btn[title='设置']")) {
        setShowMenu(false);
      }
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [showMenu]);

  /**
   * 「－」和「×」统一 = 收进托盘。
   * 走后端命令而不是 `getCurrentWindow().hide()` / `minimize()`：
   * 后端会走 ShowWindow 并写日志，万一 Tauri 侧 API 被拒也能真的把窗口收起来
   * （原来一旦 hide() 失败，窗口就完全不响应，用户只能去任务管理器结束进程）。
   *
   * 「－」以前走系统最小化：窗口仍是 IsIconic，而 IsWindowVisible 对最小化
   * 窗口返回 true，中键/托盘 toggle 会误判为「已显示」而反向隐藏，表现为
   * 中键要按两次才唤回。两个按钮统一收进托盘后不再产生最小化态。
   */
  const handleHideToTray = async () => {
    try {
      await invoke("hide_main_window");
    } catch (err) {
      console.error("后端隐藏窗口失败，退回前端 API:", err);
      try {
        await getCurrentWindow().hide();
      } catch (e) {
        console.error("隐藏窗口失败:", e);
      }
    }
  };

  const handleMouseDown = async (e: React.MouseEvent) => {
    // Only drag on left mouse button, and not on buttons or menus or dialogs
    if (e.button !== 0) return;
    const target = e.target as HTMLElement;
    // 任何弹层上都不该拖动窗口（之前手写枚举漏了插件/天气/导入等面板）
    if (target.closest(".titlebar-btn") || target.closest(".titlebar-menu")
      || target.closest('[class*="overlay"]')) return;

    try {
      await getCurrentWindow().startDragging();
    } catch (err) {
      console.error("Failed to start dragging:", err);
    }
  };

  return (
    <div className="titlebar" onMouseDown={handleMouseDown}>
      <div className="titlebar-title">
        <span className="titlebar-icon"><Icon name="zap" size={15} /></span>
        <span className="titlebar-text">极速启动</span>
      </div>

      {/* Search Box */}
      <div className="search-container">
        <input
          type="text"
          className="search-input"
          placeholder="搜索快捷方式..."
          value={searchQuery}
          onChange={handleSearchChange}
          onKeyDown={handleSearchKeyDown}
          onFocus={() => searchQuery && setShowSearchResults(true)}
        />
        {showSearchResults && searchResults.length > 0 && (
          <div className="search-results">
            {searchResults.map((sc) => (
              <div
                key={sc.id}
                className="search-result-item"
                onClick={() => handleSearchResultClick(sc)}
              >
                <span className="result-icon">
                  <Icon
                    name={
                      sc.shortcutType === "url"
                        ? "globe"
                        : sc.shortcutType === "folder"
                          ? "folder"
                          : sc.shortcutType === "application"
                            ? "monitor"
                            : "file"
                    }
                    size={14}
                  />
                </span>
                <span className="result-name">{sc.name}</span>
                <span className="result-type">{sc.shortcutType === 'application' ? '程序' : sc.shortcutType === 'folder' ? '文件夹' : sc.shortcutType === 'url' ? '网址' : '文件'}</span>
              </div>
            ))}
          </div>
        )}
        {showSearchResults && searchQuery && searchResults.length === 0 && (
          <div className="search-results">
            <div className="search-result-empty">未找到匹配结果</div>
          </div>
        )}
      </div>

      <div className="titlebar-actions">
        <button
          className="titlebar-btn"
          title="最小化到托盘"
          onClick={handleHideToTray}
        >
          <Icon name="minus" size={13} />
        </button>
        <button
          className="titlebar-btn"
          title="设置"
          onClick={handleSettings}
        >
          <Icon name="settings" size={13} />
        </button>
        <button
          className="titlebar-btn close"
          title="关闭"
          onClick={handleHideToTray}
        >
          <Icon name="x" size={13} />
        </button>
      </div>

      {showMenu && (
        <div className="titlebar-menu">
          <div className="menu-item">
            <span>透明度</span>
            <input
              type="range"
              min="0.3"
              max="1"
              step="0.1"
              value={opacity}
              onChange={(e) => setOpacity(parseFloat(e.target.value))}
            />
          </div>
          <div className="menu-item">
            <span>停靠位置</span>
            <select
              value={dockPosition}
              onChange={(e) => setDockPosition(e.target.value as "left" | "right" | "top" | "bottom")}
            >
              <option value="right">右侧</option>
              <option value="left">左侧</option>
              <option value="top">顶部</option>
              <option value="bottom">底部</option>
            </select>
          </div>
          <div className="menu-divider" />
          <div className="menu-item" onClick={() => triggerDialog("skin")}>皮肤管理</div>
          <div className="menu-item" onClick={() => triggerDialog("hotkey")}>热键设置</div>
          <div className="menu-item" onClick={() => triggerDialog("task")}>计划任务</div>
          <div className="menu-divider" />
          <div className="menu-item" onClick={() => triggerDialog("settings")}>设置</div>
          <div className="menu-item" onClick={() => triggerDialog("about")}>关于</div>
        </div>
      )}
    </div>
  );
}
