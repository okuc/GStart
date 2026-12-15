import { useEffect, useRef, useState, useCallback } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import TitleBar from "./TitleBar";
import GroupPanel from "./GroupPanel";
import ToastHost from "../common/ToastHost";
import { useConfigStore } from "../../stores/configStore";
import { useGroupStore } from "../../stores/groupStore";
import { useShortcutStore } from "../../stores/shortcutStore";
import "./MainWindow.scss";

type Edge = "left" | "right" | "top" | "bottom";

/** 后端一次返回的窗口运行态（全部为物理像素）。 */
export interface WindowState {
  visible: boolean;
  cursor_x: number;
  cursor_y: number;
  x: number;
  y: number;
  width: number;
  height: number;
  monitor_x: number;
  monitor_y: number;
  monitor_width: number;
  monitor_height: number;
}

async function fetchWindowState(): Promise<WindowState | null> {
  try {
    return await invoke<WindowState>("get_window_state");
  } catch {
    return null;
  }
}

/** 光标到四条屏幕边的距离，用于「贴边唤起」判定。 */
export function cursorEdgeDistances(s: WindowState) {
  return {
    left: s.cursor_x - s.monitor_x,
    right: s.monitor_x + s.monitor_width - s.cursor_x,
    top: s.cursor_y - s.monitor_y,
    bottom: s.monitor_y + s.monitor_height - s.cursor_y,
  };
}

/**
 * 贴边唤起判定。双屏下必须先确认光标落在「窗口所在的那块显示器」工作区内：
 * cursor_x/y 是全局桌面坐标，而 monitor_* 取自窗口所在屏。若光标在相邻的另一块屏，
 * 直接相减得到的距离会是负数，而 `负数 <= edge` 恒成立——于是鼠标一移到副屏，
 * 窗口就误判为「贴边」被唤起；显示后光标又不在窗口内 → 隐藏 → 再误判唤起，
 * 每秒一次自激，且每次 show 都抢焦点、顶掉托盘菜单。
 *
 * 因此加两道闸：① 光标必须在窗口所在屏的工作区内；② 距离必须在 [0, edge] 之间。
 */
export function isCursorAtDockEdge(
  s: WindowState,
  actualEdge: Edge,
  edgePx = 4,
): boolean {
  const inMonitor =
    s.cursor_x >= s.monitor_x &&
    s.cursor_x <= s.monitor_x + s.monitor_width &&
    s.cursor_y >= s.monitor_y &&
    s.cursor_y <= s.monitor_y + s.monitor_height;
  if (!inMonitor) return false;

  const d = cursorEdgeDistances(s);
  switch (actualEdge) {
    case "left":
      return d.left >= 0 && d.left <= edgePx;
    case "right":
      return d.right >= 0 && d.right <= edgePx;
    case "top":
      return d.top >= 0 && d.top <= edgePx;
    case "bottom":
      return d.bottom >= 0 && d.bottom <= edgePx;
  }
}

export default function MainWindow() {
  const { dockPosition, autoHide, hideDelay, uiScale } = useConfigStore();
  const { activeGroupId } = useGroupStore();
  const { addShortcut, loadShortcuts } = useShortcutStore();
  const [isVisible, setIsVisible] = useState(true);
  const [actualEdge, setActualEdge] = useState<Edge>(dockPosition || "right");
  const hideTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 外部拖放的落点需要读当前分组，但不能让 drop 监听依赖 activeGroupId：
  // 该值启动时会从 null 变成首个分组，导致监听反复注销/重注册，
  // 异步注册未完成时的注销还会漏掉旧监听 → 两个监听并存 → 拖一次添加两条。
  const activeGroupIdRef = useRef(activeGroupId);
  useEffect(() => { activeGroupIdRef.current = activeGroupId; }, [activeGroupId]);

  // Detect which edge the window is physically closest to
  const detectNearestEdge = useCallback(async (): Promise<Edge> => {
    const s = await fetchWindowState();
    if (!s) return "right";
    const dL = s.x - s.monitor_x;
    const dR = s.monitor_x + s.monitor_width - s.x - s.width;
    const dT = s.y - s.monitor_y;
    const dB = s.monitor_y + s.monitor_height - s.y - s.height;
    const min = Math.min(dL, dR, dT, dB);
    if (min === dL) return "left";
    if (min === dR) return "right";
    if (min === dT) return "top";
    return "bottom";
  }, []);

  // Keep actualEdge synced with physical window position (always, not just when autoHide)
  useEffect(() => {
    const interval = setInterval(async () => {
      const edge = await detectNearestEdge();
      setActualEdge(edge);
    }, 500);
    return () => clearInterval(interval);
  }, [detectNearestEdge]);

  // When dock position changes in settings, reset actualEdge and dock
  useEffect(() => {
    invoke("dock_window", { position: dockPosition }).catch(() => {});
    setActualEdge(dockPosition);
  }, [dockPosition]);

  /** 把内容瞬间挪回原位（不走滑入动画），窗口已显示或即将显示时用。 */
  const snapContentIn = useCallback(() => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    const el = document.querySelector('.main-window') as HTMLElement | null;
    if (el) el.style.transition = 'none';
    setIsVisible(true);
    if (el) {
      // 强制回流，让这次定位立即生效后再恢复过渡
      void el.offsetHeight;
      el.style.transition = '';
    }
  }, []);

  const showWindow = useCallback(async () => {
    if (hideTimerRef.current) {
      clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    // Disable transition so content snaps into place instantly (no slide animation)
    const el = document.querySelector('.main-window') as HTMLElement | null;
    if (el) el.style.transition = 'none';

    // Remove hidden class → content moves to final position without animation
    setIsVisible(true);

    // Wait for React render to commit, then show native window
    await new Promise(r => setTimeout(r, 0));
    requestAnimationFrame(async () => {
      try {
        // 后端会走 ShowWindow + SetForegroundWindow；只调前端 show() 在
        // alwaysOnTop + skipTaskbar 的窗口上偶尔只标记可见、不激活
        await invoke("show_main_window");
      } catch {
        try {
          await getCurrentWindow().show();
          await getCurrentWindow().setFocus();
        } catch {}
      }
      // Restore transition for future hide animation
      if (el) {
        void el.offsetHeight;
        el.style.transition = '';
      }
    });
  }, []);

  // Unified auto-hide polling: 一次 IPC 拿全部状态，同时处理「光标离开」与「贴边唤起」。
  useEffect(() => {
    if (!autoHide) return;

    let active = true;
    let cursorInside = true;

    const poll = async () => {
      while (active) {
        const s = await fetchWindowState();
        if (s) {
          if (s.visible) {
            const inside =
              s.cursor_x >= s.x && s.cursor_x <= s.x + s.width &&
              s.cursor_y >= s.y && s.cursor_y <= s.y + s.height;

            if (inside) {
              cursorInside = true;
              if (hideTimerRef.current) {
                clearTimeout(hideTimerRef.current);
                hideTimerRef.current = null;
              }
            } else if (cursorInside) {
              cursorInside = false;
              // 有弹窗/右键菜单/二级菜单时不自动隐藏。
              // 之前这里手写枚举了 7 个类名，插件面板、天气/日历/收集面板/记事本、
              // 导入、备份、图标选择等全都没算进去——开着面板把鼠标移到托盘，
              // 窗口就自己滑走了，看起来像「点托盘没反应」。
              // 改用通配匹配所有 *overlay：宁可少隐藏一次，也不要误隐藏正在用的面板。
              const hasOverlay = document.querySelector(
                '[class*="overlay"], .lock-screen, .context-menu, .popup-submenu',
              );
              if (!hasOverlay && !hideTimerRef.current) {
                // 只有窗口本身贴着屏幕边才自动隐藏，自由摆放的窗口保持常驻
                const distanceToEdge = Math.min(
                  s.x - s.monitor_x,
                  s.monitor_x + s.monitor_width - s.x - s.width,
                  s.y - s.monitor_y,
                  s.monitor_y + s.monitor_height - s.y - s.height,
                );
                if (distanceToEdge <= 50) {
                  hideTimerRef.current = setTimeout(async () => {
                    // 先跑 CSS 滑出动画，再隐藏原生窗口，避免白色 webview 背景透出
                    setIsVisible(false);
                    await new Promise((r) => setTimeout(r, 350));
                    try { await invoke("hide_main_window"); } catch {}
                    hideTimerRef.current = null;
                  }, hideDelay);
                }
              }
            }
          } else {
            // 窗口已隐藏：只有光标真正在窗口所在屏、且贴到停靠边才唤起。
            // 双屏下不能只比距离——另一块屏的坐标会让距离变负数而恒满足 <= edge。
            if (isCursorAtDockEdge(s, actualEdge)) {
              await showWindow();
              cursorInside = true;
            }
          }
        }
        await new Promise((r) => setTimeout(r, 150));
      }
    };
    poll();
    return () => { active = false; };
  }, [autoHide, actualEdge, showWindow, hideDelay]);

  // Handle native file drop from outside the app
  useEffect(() => {
    // disposed 兜住卸载竞态：onDragDropEvent 是异步注册的，若在 await 期间
    // 组件已卸载/effect 已重跑，注册完成时立刻把监听注销，绝不留下"僵尸监听"。
    let disposed = false;
    let unlistenFn: (() => void) | null = null;
    const setupDragDrop = async () => {
      const webview = getCurrentWebview();
      const unlisten = await webview.onDragDropEvent((event) => {
        if (disposed || event.payload.type !== "drop") return;
        const paths = event.payload.paths;
        if (paths.length === 0) return;
        let targetGroupId: string | null = null;
        const pos = (event.payload as any).position;
        if (pos) {
          // Tauri 上报的是物理像素，elementFromPoint 需要 CSS 像素。
          const ratio = window.devicePixelRatio || 1;
          const el = document.elementFromPoint(pos.x / ratio, pos.y / ratio);
          const groupEl = el?.closest("[data-group-id]");
          if (groupEl) targetGroupId = groupEl.getAttribute("data-group-id");
        }
        // 从 ref 读当前分组，避免把 activeGroupId 放进 effect 依赖导致监听反复注册。
        if (!targetGroupId) targetGroupId = activeGroupIdRef.current;
        if (!targetGroupId) return;
        for (const filePath of paths) {
          const name = filePath.replace(/^.*[/\\]/, "").replace(/\.[^.]+$/, "");
          const ext = filePath.split(".").pop()?.toLowerCase() || "";
          let shortcutType: "application" | "folder" | "file" = "application";
          if (["exe", "lnk", "msi", "bat", "cmd", "msc", "pif", "com"].includes(ext)) {
            shortcutType = "application";
          } else if (["txt", "pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "jpg", "jpeg", "png", "gif", "zip", "rar", "7z", "mp3", "mp4", "json", "md", "csv"].includes(ext)) {
            shortcutType = "file";
          } else {
            shortcutType = "folder";
          }
          addShortcut({
            name,
            target: filePath,
            shortcutType,
            groupId: targetGroupId,
            runType: "normal",
          }).then(() => {
            loadShortcuts(targetGroupId!);
          });
        }
      });
      if (disposed) {
        // 注册期间已卸载：立刻注销，避免残留监听造成重复添加
        unlisten();
      } else {
        unlistenFn = unlisten;
      }
    };
    setupDragDrop();
    return () => {
      disposed = true;
      unlistenFn?.();
    };
  }, [addShortcut, loadShortcuts]);

  // Sync visibility with window focus
  useEffect(() => {
    const unlistenFocus = getCurrentWindow().onFocusChanged(({ payload }) => {
      if (payload) {
        setIsVisible(true);
        if (hideTimerRef.current) {
          clearTimeout(hideTimerRef.current);
          hideTimerRef.current = null;
        }
      }
    });

    // Also listen for explicit show-window event from tray menu
    // 这里只复位前端状态，**绝不能**再调 showWindow()：
    // 它内部会 invoke("show_main_window")，而后端 show() 又会 emit("show-window")，
    // 两侧就凑成 60fps 的 show 回环（1.4.15 的事故：托盘菜单弹不出、X 关不掉）。
    const unlistenShow = listen("show-window", () => {
      snapContentIn();
    });

    return () => {
      unlistenFocus.then((fn) => fn());
      unlistenShow.then((fn) => fn());
    };
  }, [snapContentIn]);

  return (
    <div
      className={`main-window dock-${actualEdge} ${isVisible ? "visible" : "hidden"}`}
      style={{ zoom: uiScale } as React.CSSProperties}
    >
      <TitleBar />
      <GroupPanel />
      <ToastHost />
    </div>
  );
}
