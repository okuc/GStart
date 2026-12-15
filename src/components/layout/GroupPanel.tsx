import { useState, useRef, useEffect, useLayoutEffect } from "react";
import { createPortal } from "react-dom";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { invoke } from "@tauri-apps/api/core";
import { save, open } from "@tauri-apps/plugin-dialog";
import { listen } from "@tauri-apps/api/event";
import { writeTextFile, readTextFile } from "@tauri-apps/plugin-fs";
import { useGroupStore } from "../../stores/groupStore";
import { useShortcutStore } from "../../stores/shortcutStore";
import { useTabStore } from "../../stores/tabStore";
import { useConfigStore } from "../../stores/configStore";
import ShortcutItem from "../shortcuts/ShortcutItem";
import AddShortcutDialog from "../shortcuts/AddShortcutDialog";
import ImportDialog from "../shortcuts/ImportDialog";
import VStartImportDialog from "../shortcuts/VStartImportDialog";
import GroupPasswordDialog from "./GroupPasswordDialog";
import InputDialog from "../common/InputDialog";
import Icon, { iconName } from "../common/Icon";
import TabIconPicker from "../common/TabIconPicker";
import { onOpenDialog } from "../../lib/dialogBus";
import { notifyError, toast, updateToast, dismissToast } from "../../lib/toast";
import SkinSelector from "../settings/SkinSelector";
import HotkeySettings from "../settings/HotkeySettings";
import TaskManager from "../settings/TaskManager";
import WeatherWidget from "../plugins/WeatherWidget";
import CalendarWidget from "../plugins/CalendarWidget";
import CollectorWidget from "../plugins/CollectorWidget";
import NotepadWidget from "../plugins/NotepadWidget";
import LockScreen from "../plugins/LockScreen";
import AboutDialog from "../settings/AboutDialog";
import SettingsDialog from "../settings/SettingsDialog";
import PluginManager from "../settings/PluginManager";
import "./GroupPanel.scss";

export default function GroupPanel() {
  const { groups, addGroup, deleteGroup, updateGroup, setActiveGroup, activeGroupId, reorderGroups, unlockedGroups, lockGroup } = useGroupStore();
  const { shortcuts, viewMode, setViewMode, loadShortcuts, addShortcut, moveShortcut, deleteShortcuts, searchQuery, setSearchQuery, searchShortcuts, searchResults } = useShortcutStore();
  const { tabs, loadTabs, addTab, updateTab, deleteTab } = useTabStore();
  const { tabViewMode, setTabViewMode, sortMode, setSortMode, activeTabId, setActiveTabId } = useConfigStore();
  // 面板选择持久化：读的就是 configStore 里的 activeTabId，切换即写回。
  // 用别名保留下方大量 setActiveTab 调用，避免逐处改动。
  const activeTab = activeTabId;
  const setActiveTab = setActiveTabId;
  const [expandedGroupId, setExpandedGroupId] = useState<string | null>(null);
  const [showMenu, setShowMenu] = useState(false);
  /** 功能菜单里展开的子菜单：同一时刻只允许一个（避免叠加后高度超出窗口） */
  const [openSub, setOpenSub] = useState<"io" | "sys" | null>(null);
  const [contextMenu, setContextMenu] = useState<{ x: number; y: number; groupId: string } | null>(null);
  const [tabContextMenu, setTabContextMenu] = useState<{ x: number; y: number; tabId: string } | null>(null);
  /** 分组列表空白处的右键菜单：接管原本的网页默认菜单 */
  const [blankContextMenu, setBlankContextMenu] = useState<{ x: number; y: number } | null>(null);
  const [showAddGroup, setShowAddGroup] = useState(false);
  const [addTargetGroupId, setAddTargetGroupId] = useState<string | null>(null);
  const [showAddTab, setShowAddTab] = useState(false);
  const [renameGroupId, setRenameGroupId] = useState<string | null>(null);
  const [bgColorGroupId, setBgColorGroupId] = useState<string | null>(null);
  const wheelLockRef = useRef(0);
  const [renameTabId, setRenameTabId] = useState<string | null>(null);
  const [changeIconTabId, setChangeIconTabId] = useState<string | null>(null);
  const [showSkin, setShowSkin] = useState(false);
  const [showHotkey, setShowHotkey] = useState(false);
  const [showTask, setShowTask] = useState(false);
  const [showWeather, setShowWeather] = useState(false);
  const [showCalendar, setShowCalendar] = useState(false);
  const [showCollector, setShowCollector] = useState(false);
  const [showNotepad, setShowNotepad] = useState(false);
  const [isLocked, setIsLocked] = useState(false);
  const [showAbout, setShowAbout] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showPlugin, setShowPlugin] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showVStartImport, setShowVStartImport] = useState(false);
  const [passwordDialog, setPasswordDialog] = useState<{ groupId: string; mode: "set" | "unlock" | "remove" } | null>(null);
  const [allShortcuts, setAllShortcuts] = useState<import("../../stores/shortcutStore").Shortcut[]>([]);
  const [pluginEnabled, setPluginEnabled] = useState<Record<string, boolean>>({});
  /** 拖拽落点：用于显示插入指示线与分组高亮 */
  const [dragOver, setDragOver] = useState<{ groupId: string; index: number } | null>(null);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const lastSelectedRef = useRef<string | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  const closeMenu = () => {
    setShowMenu(false);
    setOpenSub(null);
  };

  /** 子菜单贴着主菜单左边缘、并与触发项顶对齐：中间没有空隙，鼠标可以直接横着划过去；
      高度按视口收敛，超出时自身滚动。 */
  const subAnchorRef = useRef<HTMLElement | null>(null);
  const submenuRef = useRef<HTMLDivElement>(null);
  const [subPos, setSubPos] = useState<{ top: number; maxHeight: number } | null>(null);

  /** 打开子菜单并记下触发项，供定位时对齐（悬停与点击都走这里） */
  const openSubmenu = (which: "io" | "sys", el: HTMLElement | null) => {
    subAnchorRef.current = el;
    setOpenSub(which);
  };

  /** 主菜单里移到没有子菜单的项（含分隔线）就收起子菜单，避免残留挡住视线 */
  const handleMenuHover = (e: React.MouseEvent) => {
    const target = e.target as HTMLElement;
    if (!target.closest(".has-submenu")) setOpenSub(null);
  };

  useLayoutEffect(() => {
    if (!showMenu || !openSub) {
      setSubPos(null);
      return;
    }
    const wrap = menuRef.current;
    const anchor = subAnchorRef.current;
    if (!wrap || !anchor) return;
    const top = Math.round(anchor.getBoundingClientRect().top - wrap.getBoundingClientRect().top);
    const maxHeight = Math.max(140, window.innerHeight - 16);
    setSubPos((prev) => (prev && prev.top === top && prev.maxHeight === maxHeight ? prev : { top, maxHeight }));
  }, [showMenu, openSub]);

  // 子菜单实际高度出来后，若底部超出视口就整体上移；比视口还高时交给自身滚动。
  useLayoutEffect(() => {
    const el = submenuRef.current;
    const wrap = menuRef.current;
    if (!el || !wrap || !subPos) return;
    const wrapTop = wrap.getBoundingClientRect().top;
    const maxBottom = window.innerHeight - 8;
    let top = subPos.top;
    const height = Math.min(el.offsetHeight, window.innerHeight - 16);
    if (wrapTop + top + height > maxBottom) top -= wrapTop + top + height - maxBottom;
    if (wrapTop + top < 8) top = 8 - wrapTop;
    setSubPos((prev) => (prev && prev.top === top ? prev : { top, maxHeight: prev?.maxHeight ?? subPos.maxHeight }));
  }, [subPos]);

  /** 点击整行/箭头只是确认打开：悬停已经展开时再点一下不应该把它收掉 */
  const toggleSubmenu = (which: "io" | "sys", el?: HTMLElement | null) => {
    if (openSub === which) return;
    openSubmenu(which, el ?? null);
  };

  const systemTools = [
    { name: "计算器", target: "calc.exe" },
    { name: "记事本", target: "notepad.exe" },
    { name: "画图", target: "mspaint.exe" },
    { name: "命令提示符", target: "cmd.exe" },
    { name: "任务管理器", target: "taskmgr.exe" },
    { name: "文件资源管理器", target: "explorer.exe" },
    { name: "控制面板", target: "control.exe" },
    { name: "注册表编辑器", target: "regedit.exe" },
    { name: "系统信息", target: "msinfo32.exe" },
    { name: "磁盘管理", target: "diskmgmt.msc" },
    { name: "设备管理器", target: "devmgmt.msc" },
    { name: "远程桌面", target: "mstsc.exe" },
  ];

  useEffect(() => { loadTabs(); }, []);

  // 记住的面板若在本次启动已不存在（标签被删/配置串了），回退到第一个有效标签
  useEffect(() => {
    if (tabs.length === 0) return;
    if (!activeTabId || !tabs.some((t) => t.id === activeTabId)) {
      setActiveTabId(tabs[0].id);
    }
  }, [tabs, activeTabId, setActiveTabId]);

  // 读取插件启停状态，禁用插件不应再显示对应入口。
  useEffect(() => {
    invoke<string | null>("get_config", { key: "plugin_states" })
      .then((raw) => {
        if (!raw) return;
        try { setPluginEnabled(JSON.parse(raw)); } catch {}
      })
      .catch(() => {});
    const unlisten = listen<Record<string, boolean>>("plugin-states-changed", (event) => {
      setPluginEnabled(event.payload);
    });
    return () => { unlisten.then((fn) => fn()); };
  }, []);

  // 增删移动后刷新全量角标数据（store 本身只保留当前分组）。
  useEffect(() => {
    invoke<import("../../stores/shortcutStore").Shortcut[]>("get_all_shortcuts")
      .then(setAllShortcuts)
      .catch(() => {});
  }, [shortcuts]);

  const isPluginEnabled = (id: string) => pluginEnabled[id] !== false;

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      // 只处理左键点击，右键点击由各自的contextmenu处理器处理
      if (e.button !== 0) return;
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) closeMenu();
      setContextMenu(null);
      setTabContextMenu(null);
      setBlankContextMenu(null);
    };
    document.addEventListener("mousedown", handleClickOutside);
    return () => document.removeEventListener("mousedown", handleClickOutside);
  }, []);

  // 所有对话框都由这里托管：托盘事件和应用内总线（标题栏菜单）都收敛到同一个入口。
  useEffect(() => {
    const handleDialog = (name: string) => {
      switch (name) {
        case "skin": setShowSkin(true); break;
        case "hotkey": setShowHotkey(true); break;
        case "task": setShowTask(true); break;
        case "about": setShowAbout(true); break;
        case "settings": setShowSettings(true); break;
        case "plugin": setShowPlugin(true); break;
      }
    };
    const offBus = onOpenDialog(handleDialog);
    const unlisten = listen<string>("open-dialog", (event) => handleDialog(event.payload));
    // 系统命令（当前是清空回收站）在后台线程完成后回传结果
    const unlistenCmd = listen<{ ok: boolean; error?: string }>("system-command-result", (event) => {
      if (event.payload.ok) {
        toast("回收站已清空", "success");
      } else {
        notifyError(event.payload.error || "未知错误", "清空回收站失败");
      }
    });
    return () => {
      offBus();
      unlisten.then((fn) => fn());
      unlistenCmd.then((fn) => fn());
    };
  }, []);

  // Seed "我的电脑" system tools on first load
  useEffect(() => {
    if (tabs.length === 0 || groups.length === 0) return;
    const computerTab = tabs.find((t) => t.type === "computer");
    if (!computerTab) return;
    const computerGroups = groups.filter((g) => g.groupType === "computer");
    if (computerGroups.length === 0) return;
    const group = computerGroups[0];
    const checkAndSeed = async () => {
      try {
        const existing = await invoke<any[]>("get_shortcuts", { groupId: group.id });
        if (existing.length === 0) {
          for (const tool of systemTools) {
            await addShortcut({ name: tool.name, target: tool.target, shortcutType: "application", groupId: group.id, runType: "normal" });
          }
          // Reload shortcuts for the active group if it's the computer group
          if (activeGroupId === group.id) {
            loadShortcuts(group.id);
          }
        }
      } catch {}
    };
    checkAndSeed();
  }, [tabs, groups, activeGroupId]);

  const activeTabData = tabs.find((t) => t.id === activeTab) || tabs[0];
  const activeTabType = activeTabData?.type || "application";
  const filteredGroups = groups.filter((g) => g.groupType === activeTabType);

  useEffect(() => {
    if (filteredGroups.length === 0) return;
    const isCurrentInTab = filteredGroups.some((g) => g.id === activeGroupId);
    if (!isCurrentInTab) {
      const firstGroup = filteredGroups[0];
      setActiveGroup(firstGroup.id);
      loadShortcuts(firstGroup.id);
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, groups]);

  // 与音速启动一致：同一时刻只展开一个分组，点标题就是"切换"到那一组
  useEffect(() => {
    if (!activeGroupId) return;
    if (!filteredGroups.some((g) => g.id === activeGroupId)) return;
    setExpandedGroupId((prev) => (prev === activeGroupId ? prev : activeGroupId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeGroupId, activeTab, groups.length]);

  /** 有密码且本次会话未解锁的分组，内容需要先验密码 */
  const isGroupLocked = (group: { id: string; isLocked: boolean; password?: string }) =>
    Boolean(group.isLocked && group.password) && !unlockedGroups.includes(group.id);

  // 切换分组或标签后选择集不再有意义
  useEffect(() => {
    setSelectedIds(new Set());
    lastSelectedRef.current = null;
  }, [activeGroupId, activeTab]);

  const handleSelectShortcut = (
    id: string,
    modifiers: { ctrl: boolean; shift: boolean },
    orderedIds: string[],
  ) => {
    setSelectedIds((prev) => {
      if (modifiers.shift) {
        const anchor = lastSelectedRef.current ?? id;
        const from = orderedIds.indexOf(anchor);
        const to = orderedIds.indexOf(id);
        const next = new Set(prev);
        if (from >= 0 && to >= 0) {
          for (let i = Math.min(from, to); i <= Math.max(from, to); i++) next.add(orderedIds[i]);
        } else {
          next.add(id);
        }
        return next;
      }
      if (modifiers.ctrl) {
        const next = new Set(prev);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        lastSelectedRef.current = id;
        return next;
      }
      lastSelectedRef.current = id;
      return new Set([id]);
    });
  };

  const handleBatchDelete = async () => {
    if (selectedIds.size === 0) return;
    if (!confirm(`删除选中的 ${selectedIds.size} 个快捷方式？`)) return;
    await deleteShortcuts([...selectedIds]);
    setSelectedIds(new Set());
  };

  const handleBatchMove = async (targetGroupId: string) => {
    if (!targetGroupId || selectedIds.size === 0) return;
    for (const id of [...selectedIds]) {
      await moveShortcut(id, targetGroupId, Number.MAX_SAFE_INTEGER);
    }
    setSelectedIds(new Set());
    if (activeGroupId) await loadShortcuts(activeGroupId);
  };

  /** 打开新建条目对话框：加密组先解锁，目标组自动展开并激活 */
  const openAddDialog = (groupId: string | null) => {
    if (!groupId) return;
    const group = groups.find((g) => g.id === groupId);
    if (group && isGroupLocked(group)) {
      setPasswordDialog({ groupId, mode: "unlock" });
      return;
    }
    setAddTargetGroupId(groupId);
    setExpandedGroupId(groupId);
    setActiveGroup(groupId);
    loadShortcuts(groupId);
  };

  const handleGroupClick = (groupId: string) => {
    const group = groups.find((g) => g.id === groupId);
    if (group && isGroupLocked(group)) {
      setPasswordDialog({ groupId, mode: "unlock" });
      return;
    }
    setExpandedGroupId(expandedGroupId === groupId ? null : groupId);
    setActiveGroup(groupId);
    loadShortcuts(groupId);
  };

  const handleGroupContextMenu = (e: React.MouseEvent, groupId: string) => {
    e.preventDefault();
    e.stopPropagation(); // 阻止冒泡到全局监听器
    setContextMenu({ x: e.clientX, y: e.clientY, groupId });
  };

  const handleTabContextMenu = (e: React.MouseEvent, tabId: string) => {
    e.preventDefault();
    e.stopPropagation();
    setTabContextMenu({ x: e.clientX, y: e.clientY, tabId });
  };

  /** 空白处右键：拦下浏览器默认菜单，弹出应用菜单。
   *  分组标题 / 标签 / 条目的处理器都 stopPropagation，不会冒泡到这里；
   *  能进来的都是空白区——包括展开组内容区里没有条目的大片空白。 */
  const handleBlankContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    // 收拢到视口内，避免菜单贴底/贴右被裁掉（菜单约 300px 高）
    const x = Math.min(e.clientX, window.innerWidth - 154);
    const y = Math.min(e.clientY, window.innerHeight - 320);
    setBlankContextMenu({ x: Math.max(4, x), y: Math.max(4, y) });
    setContextMenu(null);
    setTabContextMenu(null);
  };

  const handleDeleteGroup = async (groupId: string) => {
    const count = getGroupShortcuts(groupId).length;
    const message = count > 0
      ? `确定删除该分组？其中的 ${count} 个快捷方式也会一并删除。`
      : "确定删除该分组？";
    if (confirm(message)) await deleteGroup(groupId);
    setContextMenu(null);
  };

  const handleDeleteTab = async (tabId: string) => {
    const tab = tabs.find((t) => t.id === tabId);
    if (!tab) return;
    // 检查标签下是否有分组
    const tabGroups = groups.filter((g) => g.groupType === tab.type);
    if (tabGroups.length > 0) {
      toast(`标签 "${tab.name}" 下还有 ${tabGroups.length} 个分组，请先删除所有分组后再删除标签。`);
      setTabContextMenu(null);
      return;
    }
    if (confirm(`确定删除标签 "${tab.name}"？`)) {
      await deleteTab(tabId);
      if (activeTab === tabId && tabs.length > 1) {
        const nextTab = tabs.find((t) => t.id !== tabId);
        if (nextTab) setActiveTab(nextTab.id);
      }
    }
    setTabContextMenu(null);
  };

  const getInsertIndex = (groupId: string, clientY: number) => {
    const container = document.querySelector(`[data-group-content-id="${groupId}"]`);
    const items = container ? Array.from(container.querySelectorAll(".shortcut-item")) : [];
    for (let i = 0; i < items.length; i++) {
      const rect = items[i].getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) return i;
    }
    return items.length;
  };

  /** 分组拖动时的落点：按分组标题横条中线判断插到第几个（跳过被拖动项自身）。
   *  展开组的内容也带 data-group-id，必须只取标题（.group-header），
   *  否则内容会把排序索引算乱。 */
  const getGroupInsertIndex = (clientY: number, draggedId: string) => {
    const items = Array.from(document.querySelectorAll(".group-list .group-header[data-group-id]")) as HTMLElement[];
    let index = 0;
    for (const item of items) {
      if (item.dataset.groupId === draggedId) continue;
      const rect = item.getBoundingClientRect();
      if (clientY < rect.top + rect.height / 2) return index;
      index++;
    }
    return index;
  };

  const handleDrop = async (e: React.DragEvent, groupId: string) => {
    e.preventDefault();
    setDragOver(null);

    // 分组整体拖动：按落点重排同类型分组
    const draggedGroupId = e.dataTransfer.getData("application/x-gstart-group");
    if (draggedGroupId) {
      const ids = filteredGroups.map((g) => g.id).filter((id) => id !== draggedGroupId);
      const insertAt = Math.max(0, Math.min(getGroupInsertIndex(e.clientY, draggedGroupId), ids.length));
      ids.splice(insertAt, 0, draggedGroupId);
      await reorderGroups(activeTabType, ids);
      return;
    }

    const shortcutId = e.dataTransfer.getData("application/x-gstart-shortcut");
    if (shortcutId) {
      const insertIndex = getInsertIndex(groupId, e.clientY);
      await moveShortcut(shortcutId, groupId, insertIndex);
      if (activeGroupId === groupId) loadShortcuts(groupId);
      return;
    }

    // 外部文件拖入由 MainWindow 的 Tauri 原生拖放事件处理（浏览器拿不到完整路径），
    // 这里只处理内部快捷方式移动，避免重复添加或以文件名当路径。
    loadShortcuts(groupId);
  };

  const sortShortcuts = (list: import("../../stores/shortcutStore").Shortcut[]) => {
    if (sortMode === "usage") {
      return [...list].sort((a, b) => b.useCount - a.useCount || a.sortOrder - b.sortOrder);
    }
    if (sortMode === "name") {
      return [...list].sort((a, b) => a.name.localeCompare(b.name, "zh-Hans-CN"));
    }
    return [...list].sort((a, b) => a.sortOrder - b.sortOrder);
  };

  const getGroupShortcuts = (groupId: string) => {
    const source = allShortcuts.length > 0 ? allShortcuts : shortcuts;
    return sortShortcuts(source.filter((s) => s.groupId === groupId));
  };

  const handleWheelPaging = (e: React.WheelEvent) => {
    if (tabs.length < 2 || Math.abs(e.deltaY) < 16) return;
    const now = Date.now();
    if (now - wheelLockRef.current < 350) return;
    const current = tabs.findIndex((t) => t.id === activeTab);
    if (current < 0) return;
    const next = tabs[e.deltaY > 0 ? current + 1 : current - 1];
    if (!next) return;
    wheelLockRef.current = now;
    setActiveTab(next.id);
  };

  const handleExport = async () => {
    try {
      const data = await invoke<string>("export_data");
      const path = await save({ defaultPath: "gstart-backup.json", filters: [{ name: "JSON", extensions: ["json"] }] });
      if (path) {
        await writeTextFile(path, data);
        toast(`已导出到 ${path}`, "success");
      }
    } catch (err) {
      notifyError(err, "导出失败");
    }
    closeMenu();
  };

  const handleImport = async () => {
    try {
      const path = await open({ multiple: false, filters: [{ name: "JSON", extensions: ["json"] }] });
      if (path) {
        const json = await readTextFile(path as string);
        const count = await invoke<number>("import_data", { jsonText: json });
        toast(`导入完成，共恢复 ${count} 条数据，即将刷新`, "success");
        // 导入是整库覆盖，刷新才能让各 store 拿到新数据
        window.location.reload();
      }
    } catch (err) {
      notifyError(err, "导入配置失败");
    }
    closeMenu();
  };

  /** 重新提取所有本地快捷方式的图标；网址/内置命令由后端跳过。 */
  const handleRefreshIcons = async () => {
    closeMenu();
    // 粘性进度条：后端已经把活挪到后台线程，这里只负责把「正在处理 N/总数」刷在同一条上。
    const progressId = toast("正在重新提取全部软件图标…", "info", { sticky: true });
    let unlisten: (() => void) | null = null;
    try {
      unlisten = await listen<{ done: number; total: number }>("refresh-icons-progress", ({ payload }) => {
        updateToast(progressId, `正在重新提取图标 ${payload.done}/${payload.total}…`, "info");
      });
      const report = await invoke<{
        total: number;
        updated: number;
        failed: number;
        skipped: number;
        fromCache: number;
        cacheNote: string | null;
      }>("refresh_all_icons");
      if (activeGroupId) await loadShortcuts(activeGroupId);
      dismissToast(progressId);
      const parts = [`已更新 ${report.updated} 个图标`];
      if (report.fromCache > 0)
        parts.push(`其中 ${report.fromCache} 个取自音速启动图标缓存`);
      if (report.failed > 0) parts.push(`${report.failed} 个未提取到`);
      if (report.skipped > 0) parts.push(`${report.skipped} 个网址/命令跳过`);
      // 缓存读不到（比如音速启动还开着）时后端会给出原因与下一步，这里接在同一句后面
      if (report.cacheNote) parts.push(report.cacheNote);
      toast(parts.join("，"), report.updated > 0 ? "success" : "info");
    } catch (err) {
      dismissToast(progressId);
      notifyError(err, "重新提取图标失败");
    } finally {
      unlisten?.();
    }
  };

  const handleSystemCommand = async (action: string) => {
    // 清空回收站：后端放后台线程执行并即时返回，这里先给即时反馈，
    // 真正的成功/失败由下面的 system-command-result 事件通知。
    if (action === "empty_recycle_bin") {
      toast("正在清空回收站，文件较多时可能需要一会儿…", "info");
    }
    try { await invoke("system_command", { action }); }
    catch (err) { notifyError(err, "操作失败"); }
  };

  return (
    <div className="group-panel">
      {/* Tab bar */}
      <div className="tab-bar" onWheel={handleWheelPaging}>
        {tabs.map((tab) => (
          <div
            key={tab.id}
            className={`tab-item ${activeTab === tab.id ? "active" : ""} ${tabViewMode === "icon" ? "compact" : ""}`}
            onClick={() => setActiveTab(tab.id)}
            onContextMenu={(e) => handleTabContextMenu(e, tab.id)}
            title={tab.name}
          >
            <span className="tab-icon"><Icon name={iconName(tab.icon)} size={tabViewMode === "icon" ? 20 : 16} /></span>
            {tabViewMode === "text" && <span className="tab-name">{tab.name}</span>}
          </div>
        ))}
        <div className={`tab-item tab-add ${tabViewMode === "icon" ? "compact" : ""}`} onClick={() => setShowAddTab(true)} title="添加标签">
          <span className="tab-icon"><Icon name="plus" size={16} /></span>
        </div>
      </div>

      {/* Toolbar */}
      <div className="panel-toolbar">
        <div className="toolbar-left">
          <div className="tab-mode-switcher">
            <button className={`view-btn ${tabViewMode === "text" ? "active" : ""}`} onClick={() => setTabViewMode("text")} title="显示标签文字"><Icon name="typeIcon" size={13} /></button>
            <button className={`view-btn ${tabViewMode === "icon" ? "active" : ""}`} onClick={() => setTabViewMode("icon")} title="仅显示图标"><Icon name="imageIcon" size={13} /></button>
          </div>
          <div className="view-mode-switcher">
            <button className={`view-btn ${viewMode === "large" ? "active" : ""}`} onClick={() => setViewMode("large")} title="大图标"><Icon name="gridLarge" size={13} /></button>
            <button className={`view-btn ${viewMode === "small" ? "active" : ""}`} onClick={() => setViewMode("small")} title="小图标"><Icon name="gridSmall" size={13} /></button>
            <button className={`view-btn ${viewMode === "list" ? "active" : ""}`} onClick={() => setViewMode("list")} title="列表"><Icon name="list" size={13} /></button>
            <button className={`view-btn ${viewMode === "detail" ? "active" : ""}`} onClick={() => setViewMode("detail")} title="详细"><Icon name="rows" size={13} /></button>
          </div>
          <div className="sort-mode-switcher" role="group" aria-label="排序方式">
            <button
              className={`view-btn ${sortMode === "manual" ? "active" : ""}`}
              onClick={() => setSortMode("manual")}
              title="手动排序"
              aria-label="手动排序"
            ><Icon name="sortManual" size={13} /></button>
            <button
              className={`view-btn ${sortMode === "usage" ? "active" : ""}`}
              onClick={() => setSortMode("usage")}
              title="按使用频率"
              aria-label="按使用频率"
            ><Icon name="sortFrequency" size={13} /></button>
            <button
              className={`view-btn ${sortMode === "name" ? "active" : ""}`}
              onClick={() => setSortMode("name")}
              title="按名称"
              aria-label="按名称"
            ><Icon name="typeIcon" size={13} /></button>
          </div>
        </div>
        <div className="toolbar-actions">
          <button
            className="add-shortcut-btn"
            onClick={() => openAddDialog(expandedGroupId ?? activeGroupId)}
            disabled={filteredGroups.length === 0}
            title="添加软件 / 网址 / 文件夹 / 文件"
          >
            <Icon name="plus" size={12} /> 条目
          </button>
          <button className="add-group-btn" onClick={() => setShowAddGroup(true)} title="新建分组">
            <Icon name="plus" size={12} /> 分组
          </button>
        </div>
      </div>

      {selectedIds.size > 0 && (
        <div className="selection-bar">
          <span className="selection-count">已选 {selectedIds.size} 项</span>
          <select
            className="selection-move"
            value=""
            onChange={(e) => { handleBatchMove(e.target.value); e.target.value = ""; }}
          >
            <option value="">移动到…</option>
            {groups
              .filter((g) => g.id !== activeGroupId && !isGroupLocked(g))
              .map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
          </select>
          <button className="selection-btn" onClick={handleBatchDelete}>删除</button>
          <button className="selection-btn" onClick={() => setSelectedIds(new Set())}>取消选择</button>
        </div>
      )}

      {/* Group list — 单列横条：每个分组占一整行，展开内容在下方且限高自身滚动，
          内容再多也不会把下面的分组挤出可视区 */}
      <div className="group-list" onContextMenu={handleBlankContextMenu}>
        {filteredGroups.length === 0 ? (
          <div className="empty-tab">
            <div className="empty-icon"><Icon name={iconName(activeTabData?.icon)} size={40} strokeWidth={1.2} /></div>
            <div className="empty-text">暂无{activeTabData?.name}分组</div>
            <button className="empty-btn" onClick={() => setShowAddGroup(true)}><Icon name="plus" size={12} /> 新建分组</button>
          </div>
        ) : (
          filteredGroups.map((group) => {
            const groupShortcuts = getGroupShortcuts(group.id);
            const isExpanded = expandedGroupId === group.id;

            return (
              <div
                key={group.id}
                data-group-id={group.id}
                className={`group-item ${isExpanded ? "expanded" : ""} ${dragOver?.groupId === group.id ? "drag-over" : ""} ${group.bgColor ? "has-bg" : ""}`}
                style={group.bgColor ? { backgroundColor: group.bgColor } : undefined}
                onDragOver={(e) => {
                  e.preventDefault();
                  if (e.dataTransfer.types.includes("application/x-gstart-group")) {
                    setDragOver({ groupId: group.id, index: -1 });
                    return;
                  }
                  setDragOver({ groupId: group.id, index: getInsertIndex(group.id, e.clientY) });
                }}
                onDragLeave={(e) => {
                  if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                    setDragOver((prev) => (prev?.groupId === group.id ? null : prev));
                  }
                }}
                onDrop={(e) => handleDrop(e, group.id)}
              >
                <div
                  className="group-header"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData("application/x-gstart-group", group.id);
                    e.dataTransfer.effectAllowed = "move";
                  }}
                  onDragEnd={() => setDragOver(null)}
                  onClick={() => handleGroupClick(group.id)}
                  onContextMenu={(e) => handleGroupContextMenu(e, group.id)}
                >
                  <span className="group-arrow"><Icon name={isExpanded ? "chevronDown" : "chevronRight"} size={11} /></span>
                  <span className="group-name">{group.name}</span>
                  {group.password && <span className="group-lock" title="该分组已加密"><Icon name="lock" size={11} /></span>}
                  <span className="group-count">{groupShortcuts.length}</span>
                  <button
                    className="group-add-btn"
                    title="在此分组添加条目"
                    onClick={(e) => { e.stopPropagation(); openAddDialog(group.id); }}
                    onMouseDown={(e) => e.stopPropagation()}
                  >
                    <Icon name="plus" size={11} />
                  </button>
                </div>
                {isGroupLocked(group) ? (
                  <div
                    className="group-locked"
                    onClick={() => setPasswordDialog({ groupId: group.id, mode: "unlock" })}
                  >
                    <Icon name="lock" size={12} /> 该分组已加密，点击输入密码
                  </div>
                ) : isExpanded && (
                  <div
                    className={`group-content-stage view-${viewMode} ${group.bgColor ? "has-bg" : ""}`}
                    style={group.bgColor ? { backgroundColor: group.bgColor } : undefined}
                    data-group-id={group.id}
                    data-group-content-id={group.id}
                  >
                    {groupShortcuts.length === 0 ? (
                      <div className="group-empty" data-group-id={group.id}>
                        拖拽文件到此处添加
                        <button className="group-empty-add" onClick={() => openAddDialog(group.id)}>
                          或添加网址 / 软件…
                        </button>
                      </div>
                    ) : (
                      groupShortcuts.map((shortcut, index) => (
                        <ShortcutItem
                          key={shortcut.id}
                          shortcut={shortcut}
                          selected={selectedIds.has(shortcut.id)}
                          draggable={sortMode === "manual"}
                          onSelect={(id, mods) => handleSelectShortcut(id, mods, groupShortcuts.map((s) => s.id))}
                          dropBefore={dragOver?.groupId === group.id && dragOver.index === index}
                          dropAfter={
                            dragOver?.groupId === group.id &&
                            dragOver.index >= groupShortcuts.length &&
                            index === groupShortcuts.length - 1
                          }
                        />
                      ))
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>

      {/* Group context menu */}
      {contextMenu && (() => {
        const menu = contextMenu;
        const menuGroup = groups.find((g) => g.id === menu.groupId);
        if (!menuGroup) return null;
        const openPwd = (mode: "set" | "unlock" | "remove") => {
          setPasswordDialog({ groupId: menu.groupId, mode });
          setContextMenu(null);
        };
        return (
          <div className="context-menu" style={{ top: menu.y, left: menu.x, position: "fixed" }} onMouseDown={(e) => e.stopPropagation()}>
            <div className="menu-item" onClick={() => { openAddDialog(menu.groupId); setContextMenu(null); }}>添加条目…</div>
            <div className="menu-item" onClick={() => { setRenameGroupId(menu.groupId); setContextMenu(null); }}>重命名</div>
            <div className="menu-item" onClick={() => { setBgColorGroupId(menu.groupId); setContextMenu(null); }}>背景色…</div>
            {menuGroup.password ? (
              <>
                <div className="menu-item" onClick={() => openPwd("set")}>修改密码</div>
                <div className="menu-item" onClick={() => openPwd("remove")}>取消密码</div>
                {!isGroupLocked(menuGroup) && (
                  <div className="menu-item" onClick={() => { lockGroup(menu.groupId); setContextMenu(null); }}>立即锁定</div>
                )}
              </>
            ) : (
              <div className="menu-item" onClick={() => openPwd("set")}>设置密码…</div>
            )}
            <div className="menu-divider" />
            <div className="menu-item" onClick={() => handleDeleteGroup(menu.groupId)}>删除分组</div>
          </div>
        );
      })()}

      {/* Tab context menu */}
      {tabContextMenu && (
        <div className="context-menu" style={{ top: tabContextMenu.y, left: tabContextMenu.x, position: "fixed" }} onMouseDown={(e) => e.stopPropagation()}>
          <div className="menu-item" onClick={() => { setRenameTabId(tabContextMenu.tabId); setTabContextMenu(null); }}>重命名</div>
          <div className="menu-item" onClick={() => { setChangeIconTabId(tabContextMenu.tabId); setTabContextMenu(null); }}>修改图标</div>
          <div className="menu-item" onClick={() => handleDeleteTab(tabContextMenu.tabId)}>删除标签</div>
        </div>
      )}

      {/* 分组列表空白处的右键菜单（取代网页默认菜单） */}
      {blankContextMenu && (
        <div
          className="context-menu"
          style={{ top: blankContextMenu.y, left: blankContextMenu.x, position: "fixed" }}
          onMouseDown={(e) => e.stopPropagation()}
        >
          <div
            className={`menu-item ${!filteredGroups.length ? "disabled" : ""}`}
            onClick={() => {
              const target = expandedGroupId && filteredGroups.some((g) => g.id === expandedGroupId)
                ? expandedGroupId
                : filteredGroups[0]?.id ?? null;
              setBlankContextMenu(null);
              if (target) openAddDialog(target);
            }}
          >添加条目…</div>
          <div className="menu-item" onClick={() => { setShowAddGroup(true); setBlankContextMenu(null); }}>新建分组</div>
          <div className="menu-divider" />
          <div className="menu-menu-label">图标大小</div>
          <div className="menu-item" onClick={() => { setViewMode("large"); setBlankContextMenu(null); }}>
            <span className="menu-icon">{viewMode === "large" ? "●" : "○"}</span>大图标
          </div>
          <div className="menu-item" onClick={() => { setViewMode("small"); setBlankContextMenu(null); }}>
            <span className="menu-icon">{viewMode === "small" ? "●" : "○"}</span>小图标
          </div>
          <div className="menu-item" onClick={() => { setViewMode("list"); setBlankContextMenu(null); }}>
            <span className="menu-icon">{viewMode === "list" ? "●" : "○"}</span>列表
          </div>
          <div className="menu-item" onClick={() => { setViewMode("detail"); setBlankContextMenu(null); }}>
            <span className="menu-icon">{viewMode === "detail" ? "●" : "○"}</span>详细
          </div>
          <div className="menu-divider" />
          <div className="menu-item" onClick={() => { setShowVStartImport(true); setBlankContextMenu(null); }}>从音速启动导入</div>
          <div className="menu-item" onClick={() => { setShowImport(true); setBlankContextMenu(null); }}>批量导入快捷方式</div>
        </div>
      )}

      {/* Bottom search */}
      <div className="panel-footer">
        <input
          type="text"
          placeholder="搜索..."
          className="search-input"
          value={searchQuery}
          onChange={(e) => {
            setSearchQuery(e.target.value);
            searchShortcuts(e.target.value.trim());
          }}
        />
      </div>

      {/* Search results */}
      {searchQuery && searchResults.length > 0 && (
        <div className="search-results">
          {searchResults.map((s) => <ShortcutItem key={s.id} shortcut={s} />)}
        </div>
      )}

      {/* Bottom toolbar */}
      <div className="panel-bottom">
        <div className="bottom-tools">
          {isPluginEnabled("weather") && (
            <button className="tool-btn" title="天气" onClick={() => setShowWeather(true)}><Icon name="sunCloud" /></button>
          )}
          {isPluginEnabled("calendar") && (
            <button className="tool-btn" title="日历" onClick={() => setShowCalendar(true)}><Icon name="calendar" /></button>
          )}
          {isPluginEnabled("collector") && (
            <button className="tool-btn" title="收集面板" onClick={() => setShowCollector(true)}><Icon name="clipboard" /></button>
          )}
          {isPluginEnabled("notepad") && (
            <button className="tool-btn" title="记事本" onClick={() => setShowNotepad(true)}><Icon name="note" /></button>
          )}
        </div>
        <div className="bottom-right">
          <button className="tool-btn" title="锁定" onClick={() => setIsLocked(true)}><Icon name="lock" /></button>
          <div
            className="menu-wrapper"
            ref={menuRef}
            onMouseLeave={() => setOpenSub(null)}
          >
            <button className="tool-btn menu-btn" title="菜单" onClick={() => { if (showMenu) closeMenu(); else setShowMenu(true); }}><Icon name="menu" size={17} /></button>
            {showMenu && (
              <div className="popup-menu" onMouseOver={handleMenuHover}>
                <div className="menu-item" onClick={() => { setShowSkin(true); closeMenu(); }}><Icon name="palette" size={14} /> 皮肤管理</div>
                <div className="menu-item" onClick={() => { setShowHotkey(true); closeMenu(); }}><Icon name="keyboard" size={14} /> 热键设置</div>
                <div className="menu-item" onClick={() => { setShowTask(true); closeMenu(); }}><Icon name="clock" size={14} /> 计划任务</div>
                <div className="menu-item" onClick={() => { setShowPlugin(true); closeMenu(); }}><Icon name="package" size={14} /> 插件管理</div>
                <div
                  className="menu-item"
                  onClick={handleRefreshIcons}
                  title="重新提取全部本地软件图标（网址与系统命令跳过）"
                >
                  <Icon name="imageIcon" size={14} /> 缓存图标
                </div>
                <div className="menu-divider" />
                <div
                  className={`menu-item has-submenu ${openSub === "io" ? "sub-open" : ""}`}
                  onMouseEnter={(e) => openSubmenu("io", e.currentTarget)}
                  onClick={(e) => toggleSubmenu("io", e.currentTarget)}
                >
                  <Icon name="swap" size={14} /> 导入 / 导出
                  <Icon name={openSub === "io" ? "chevronDown" : "chevronRight"} size={12} className="submenu-arrow" />
                </div>
                <div
                  className={`menu-item has-submenu ${openSub === "sys" ? "sub-open" : ""}`}
                  onMouseEnter={(e) => openSubmenu("sys", e.currentTarget)}
                  onClick={(e) => toggleSubmenu("sys", e.currentTarget)}
                >
                  <Icon name="sliders" size={14} /> 系统工具
                  <Icon name={openSub === "sys" ? "chevronDown" : "chevronRight"} size={12} className="submenu-arrow" />
                </div>
                <div className="menu-divider" />
                <div className="menu-item" onClick={() => { setShowSettings(true); closeMenu(); }}><Icon name="settings" size={14} /> 设置</div>
                <div className="menu-item" onClick={() => { setShowAbout(true); closeMenu(); }}><Icon name="info" size={14} /> 关于</div>
                <div className="menu-divider" />
                <div className="menu-item" onClick={() => { closeMenu(); invoke("exit_app").catch(() => getCurrentWindow().hide()); }}><Icon name="logout" size={14} /> 退出</div>
              </div>
            )}

            {/* 二级菜单：主菜单的兄弟节点，CSS 定位贴在主菜单左侧，主菜单不动，不受滚动容器裁切 */}
            {showMenu && openSub && (
              <div
                className="popup-submenu"
                ref={submenuRef}
                style={subPos ? { top: subPos.top, maxHeight: subPos.maxHeight } : undefined}
              >
                {openSub === "io" ? (
                  <>
                    <div className="menu-item submenu-item" onClick={() => { setShowVStartImport(true); closeMenu(); }}>从音速启动导入</div>
                    <div className="menu-item submenu-item" onClick={() => { setShowImport(true); closeMenu(); }}>批量导入快捷方式</div>
                    <div className="menu-divider" />
                    <div className="menu-item submenu-item" onClick={handleImport}>导入配置文件</div>
                    <div className="menu-item submenu-item" onClick={handleExport}>导出配置文件</div>
                  </>
                ) : (
                  <>
                    <div className="menu-menu-label">屏幕 / 电源</div>
                    <div className="menu-item submenu-item" onClick={() => { handleSystemCommand("lock"); closeMenu(); }}>锁定屏幕</div>
                    <div className="menu-item submenu-item" onClick={() => { handleSystemCommand("sleep"); closeMenu(); }}>睡眠</div>
                    <div className="menu-item submenu-item" onClick={() => { handleSystemCommand("hibernate"); closeMenu(); }}>休眠</div>
                    <div className="menu-divider" />
                    <div className="menu-menu-label">系统操作</div>
                    <div className="menu-item submenu-item" onClick={() => { handleSystemCommand("empty_recycle_bin"); closeMenu(); }}>清空回收站</div>
                    <div className="menu-item submenu-item" onClick={() => { handleSystemCommand("screenshot"); closeMenu(); }}>截图</div>
                    <div className="menu-item submenu-item" onClick={() => { handleSystemCommand("trim_memory"); closeMenu(); }}>释放内存</div>
                    <div className="menu-item submenu-item" onClick={() => { handleSystemCommand("task_manager"); closeMenu(); }}>任务管理器</div>
                    <div className="menu-item submenu-item" onClick={() => { handleSystemCommand("control_panel"); closeMenu(); }}>控制面板</div>
                    <div className="menu-divider" />
                    <div className="menu-menu-label">音量</div>
                    <div className="menu-item submenu-item" onClick={() => { handleSystemCommand("volume_down"); closeMenu(); }}>音量 -</div>
                    <div className="menu-item submenu-item" onClick={() => { handleSystemCommand("volume_up"); closeMenu(); }}>音量 +</div>
                    <div className="menu-item submenu-item" onClick={() => { handleSystemCommand("volume_mute"); closeMenu(); }}>静音</div>
                    <div className="menu-divider" />
                    <div className="menu-menu-label">会话</div>
                    <div className="menu-item submenu-item" onClick={() => { handleSystemCommand("logoff"); closeMenu(); }}>注销</div>
                    <div className="menu-item submenu-item" onClick={() => { handleSystemCommand("restart"); closeMenu(); }}>重启</div>
                    <div className="menu-item submenu-item" onClick={() => { handleSystemCommand("shutdown"); closeMenu(); }}>关机</div>
                  </>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Input dialogs via portal */}
      {showAddGroup && createPortal(
        <InputDialog
          title="新建分组"
          label="分组名称"
          placeholder="请输入分组名称"
          onConfirm={async (name) => {
            await addGroup({ name, groupType: activeTabType as any, sortOrder: filteredGroups.length, isExpanded: true, isLocked: false });
            setShowAddGroup(false);
          }}
          onCancel={() => setShowAddGroup(false)}
        />,
        document.body
      )}

      {showAddTab && createPortal(
        <InputDialog
          title="添加标签"
          label="标签名称"
          placeholder="请输入标签名称"
          onConfirm={async (name) => {
            await addTab(name, "i:pin");
            setShowAddTab(false);
          }}
          onCancel={() => setShowAddTab(false)}
        />,
        document.body
      )}

      {renameGroupId && (() => {
        const group = groups.find((g) => g.id === renameGroupId);
        return createPortal(
          <InputDialog
            title="重命名分组"
            label="新名称"
            defaultValue={group?.name || ""}
            onConfirm={async (name) => {
              if (group && name !== group.name) await updateGroup(renameGroupId, { name });
              setRenameGroupId(null);
            }}
            onCancel={() => setRenameGroupId(null)}
          />,
          document.body
        );
      })()}

      {bgColorGroupId && (() => {
        const group = groups.find((g) => g.id === bgColorGroupId);
        if (!group) return null;
        return createPortal(
          <InputDialog
            title="分组背景色"
            label="十六进制颜色（留空恢复默认）"
            defaultValue={group.bgColor || ""}
            placeholder="例如 #f5f7fa"
            onConfirm={async (value) => {
              const color = value.trim();
              await updateGroup(group.id, { bgColor: color || undefined });
              setBgColorGroupId(null);
            }}
            onCancel={() => setBgColorGroupId(null)}
          />,
          document.body,
        );
      })()}

      {renameTabId && (() => {
        const tab = tabs.find((t) => t.id === renameTabId);
        return createPortal(
          <InputDialog
            title="重命名标签"
            label="新名称"
            defaultValue={tab?.name || ""}
            onConfirm={async (name) => {
              if (tab && name !== tab.name) await updateTab(renameTabId, { name });
              setRenameTabId(null);
            }}
            onCancel={() => setRenameTabId(null)}
          />,
          document.body
        );
      })()}

      {changeIconTabId && (() => {
        const tab = tabs.find((t) => t.id === changeIconTabId);
        return createPortal(
          <TabIconPicker
            current={tab?.icon}
            onPick={async (icon) => {
              if (tab && icon !== tab.icon) await updateTab(changeIconTabId, { icon });
              setChangeIconTabId(null);
            }}
            onClose={() => setChangeIconTabId(null)}
          />,
          document.body
        );
      })()}

      {/* Plugin dialogs via portal */}
      {showSkin && createPortal(<SkinSelector onClose={() => setShowSkin(false)} />, document.body)}
      {showHotkey && createPortal(<HotkeySettings onClose={() => setShowHotkey(false)} />, document.body)}
      {showTask && createPortal(<TaskManager onClose={() => setShowTask(false)} />, document.body)}
      {showWeather && createPortal(<WeatherWidget onClose={() => setShowWeather(false)} />, document.body)}
      {showCalendar && createPortal(<CalendarWidget onClose={() => setShowCalendar(false)} />, document.body)}
      {showCollector && createPortal(<CollectorWidget onClose={() => setShowCollector(false)} />, document.body)}
      {showNotepad && createPortal(<NotepadWidget onClose={() => setShowNotepad(false)} />, document.body)}
      {isLocked && createPortal(<LockScreen onUnlock={() => setIsLocked(false)} />, document.body)}
      {showAbout && createPortal(<AboutDialog onClose={() => setShowAbout(false)} />, document.body)}
      {showSettings && createPortal(<SettingsDialog onClose={() => setShowSettings(false)} onOpenHotkey={() => { setShowSettings(false); setShowHotkey(true); }} />, document.body)}
      {showPlugin && createPortal(<PluginManager onClose={() => setShowPlugin(false)} />, document.body)}
      {passwordDialog && (() => {
        const group = groups.find((g) => g.id === passwordDialog.groupId);
        if (!group) return null;
        return createPortal(
          <GroupPasswordDialog
            group={group}
            mode={passwordDialog.mode}
            onClose={() => setPasswordDialog(null)}
            onSuccess={() => {
              setPasswordDialog(null);
              setExpandedGroupId(group.id);
              setActiveGroup(group.id);
              loadShortcuts(group.id);
            }}
          />,
          document.body,
        );
      })()}
      {showVStartImport && createPortal(
        <VStartImportDialog onClose={() => setShowVStartImport(false)} />,
        document.body,
      )}
      {showImport && createPortal(
        <ImportDialog
          onClose={() => setShowImport(false)}
          onImported={(_groupId, count) => toast(count > 0 ? `已导入 ${count} 个快捷方式` : "没有新增条目（可能已存在）", "success")}
        />,
        document.body,
      )}
      {addTargetGroupId && createPortal(
        <AddShortcutDialog
          groupId={addTargetGroupId}
          onClose={() => setAddTargetGroupId(null)}
          onAdded={() => {
            const group = groups.find((g) => g.id === addTargetGroupId);
            toast(`已添加到「${group?.name ?? "分组"}」`, "success");
            setExpandedGroupId(addTargetGroupId);
            setActiveGroup(addTargetGroupId);
            loadShortcuts(addTargetGroupId);
          }}
        />,
        document.body,
      )}
    </div>
  );
}
