import { useState, useEffect, useRef, useCallback } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useHotkeyStore, getConflictingHotkeyIds } from "../../stores/hotkeyStore";
import { useShortcutStore } from "../../stores/shortcutStore";
import "./HotkeySettings.scss";

interface Props {
  onClose: () => void;
}

export default function HotkeySettings({ onClose }: Props) {
  const { hotkeys, addHotkey, updateHotkey, deleteHotkey } = useHotkeyStore();
  const { shortcuts } = useShortcutStore();
  const [recording, setRecording] = useState<string | null>(null);
  const [mouseRecording, setMouseRecording] = useState<string | null>(null);
  const recordedKeyRef = useRef("");
  const [displayKey, setDisplayKey] = useState("");
  const conflicts = getConflictingHotkeyIds(hotkeys);

  // Document-level keyboard recording
  const handleDocKeyDown = useCallback((e: KeyboardEvent) => {
    if (!recording) return;
    e.preventDefault();
    e.stopPropagation();

    const parts: string[] = [];
    if (e.ctrlKey) parts.push("CommandOrControl");
    if (e.altKey) parts.push("Alt");
    if (e.shiftKey) parts.push("Shift");
    if (e.metaKey) parts.push("Super");

    const key = e.key;
    if (!["Control", "Alt", "Shift", "Meta"].includes(key)) {
      parts.push(key.length === 1 ? key.toUpperCase() : key);
    }

    if (parts.length > 1) {
      recordedKeyRef.current = parts.join("+");
      setDisplayKey(recordedKeyRef.current);
    }
  }, [recording]);

  const handleDocKeyUp = useCallback((e: KeyboardEvent) => {
    if (!recording || !recordedKeyRef.current) return;
    e.preventDefault();
    e.stopPropagation();
    updateHotkey(recording, { keyCombination: recordedKeyRef.current, triggerType: "keyboard" });
    setRecording(null);
    recordedKeyRef.current = "";
    setDisplayKey("");
  }, [recording, updateHotkey]);

  useEffect(() => {
    if (recording) {
      document.addEventListener("keydown", handleDocKeyDown, true);
      document.addEventListener("keyup", handleDocKeyUp, true);
      return () => {
        document.removeEventListener("keydown", handleDocKeyDown, true);
        document.removeEventListener("keyup", handleDocKeyUp, true);
      };
    }
  }, [recording, handleDocKeyDown, handleDocKeyUp]);

  const stopMouseCapture = useCallback(() => {
    invoke("stop_mouse_capture").catch(() => {});
  }, []);

  // 鼠标录制走后端 WH_MOUSE_LL 全局钩子：WebView2 里侧键/X1/X2 的 DOM 事件
  // 会被浏览器前进/后退导航吞掉，元素级 onMouseDown 收不到；钩子捕获到的组合
  // 与实际触发共用同一套格式，录入后即可生效。
  useEffect(() => {
    if (!mouseRecording) return;
    let disposed = false;
    let unlistenFn: (() => void) | null = null;

    (async () => {
      try {
        const fn = await listen<string>("mouse-combo-captured", (event) => {
          if (disposed) return;
          const combo = event.payload;
          if (combo) {
            updateHotkey(mouseRecording, { keyCombination: combo, triggerType: "mouse" });
          }
          setMouseRecording(null);
        });
        if (disposed) { fn(); return; }
        unlistenFn = fn;
        await invoke("start_mouse_capture");
        if (disposed) stopMouseCapture();
      } catch (err) {
        console.error("启动鼠标热键录制失败:", err);
        if (!disposed) setMouseRecording(null);
      }
    })();

    return () => {
      disposed = true;
      unlistenFn?.();
      stopMouseCapture();
    };
  }, [mouseRecording, updateHotkey, stopMouseCapture]);

  // Esc 取消录制。焦点变化不再自动取消，避免按键途中失焦导致录制丢失。
  useEffect(() => {
    if (!mouseRecording) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        setMouseRecording(null);
      }
    };
    document.addEventListener("keydown", onKey, true);
    return () => document.removeEventListener("keydown", onKey, true);
  }, [mouseRecording]);

  const handleRecord = (id: string, type: "keyboard" | "mouse") => {
    recordedKeyRef.current = "";
    setDisplayKey("");
    if (type === "mouse") {
      setRecording(null);
      setMouseRecording(id);
    } else {
      stopMouseCapture();
      setMouseRecording(null);
      setRecording(id);
    }
  };

  const handleManualMouseInput = (id: string, value: string) => {
    if (value.trim()) {
      updateHotkey(id, { keyCombination: value.trim(), triggerType: "mouse" });
    }
    setMouseRecording(null);
  };

  const handleTriggerTypeChange = (id: string, newType: "keyboard" | "mouse") => {
    updateHotkey(id, { triggerType: newType, keyCombination: "" });
  };

  const handleAdd = async () => {
    await addHotkey({
      name: "新热键",
      keyCombination: "",
      actionType: "toggle_window",
      enabled: true,
      triggerType: "keyboard",
    });
  };

  const displayCombo = (hk: typeof hotkeys[0]) => {
    if (recording === hk.id) return displayKey || "请按键...";
    if (mouseRecording === hk.id) return "请按鼠标中键/侧键…";
    if (!hk.keyCombination) return "未设置";
    return hk.keyCombination
      .replace(/CommandOrControl/g, "Ctrl")
      .replace(/MouseMiddle/g, "中键")
      .replace(/MouseX1/g, "侧键X1")
      .replace(/MouseX2/g, "侧键X2")
      .replace(/Middle/g, "中键")
      .replace(/\bX1\b/g, "侧键X1")
      .replace(/\bX2\b/g, "侧键X2");
  };

  return (
    <div className="hotkey-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="hotkey-settings">
        <div className="hotkey-header">
          <h3>热键设置</h3>
          <button className="close-btn" onClick={onClose}>✕</button>
        </div>
        <div className="hotkey-list">
          {hotkeys.map((hk) => (
            <div key={hk.id} className={`hotkey-card ${!hk.enabled ? "disabled" : ""} ${conflicts.has(hk.id) ? "conflict" : ""}`}>
              <div className="card-row card-top">
                <input
                  type="text"
                  className="hotkey-name"
                  value={hk.name}
                  onChange={(e) => updateHotkey(hk.id, { name: e.target.value })}
                />
                <label className="hotkey-toggle">
                  <input
                    type="checkbox"
                    checked={hk.enabled}
                    onChange={(e) => updateHotkey(hk.id, { enabled: e.target.checked })}
                  />
                </label>
                <button className="hotkey-delete" onClick={() => deleteHotkey(hk.id)}>🗑️</button>
              </div>
              <div className="card-row">
                <select
                  className="hotkey-trigger-type"
                  value={hk.triggerType || "keyboard"}
                  onChange={(e) => handleTriggerTypeChange(hk.id, e.target.value as "keyboard" | "mouse")}
                >
                  <option value="keyboard">键盘</option>
                  <option value="mouse">鼠标</option>
                </select>
                {(hk.triggerType || "keyboard") === "mouse" ? (
                  mouseRecording === hk.id ? (
                    <>
                      <span className="mouse-capture-hint">请按鼠标中键/侧键…（Esc 取消）</span>
                      <input
                        type="text"
                        className="hotkey-key recording-mouse"
                        placeholder="也可手工输入 Middle/X1/X2"
                        defaultValue=""
                        onKeyDown={(e) => {
                          if (e.key === "Enter") {
                            const input = e.currentTarget as HTMLInputElement;
                            handleManualMouseInput(hk.id, input.value);
                          }
                        }}
                      />
                    </>
                  ) : (
                    <button
                      className="hotkey-key"
                      onClick={() => handleRecord(hk.id, "mouse")}
                    >
                      {displayCombo(hk)}
                    </button>
                  )
                ) : (
                  <button
                    className={`hotkey-key ${recording === hk.id ? "recording" : ""}`}
                    onClick={() => handleRecord(hk.id, "keyboard")}
                  >
                    {displayCombo(hk)}
                  </button>
                )}
              </div>
              <div className="card-row">
                <select
                  className="hotkey-action"
                  value={hk.actionType}
                  onChange={(e) => updateHotkey(hk.id, { actionType: e.target.value as any, actionTarget: "" })}
                >
                  <option value="toggle_window">显示/隐藏窗口</option>
                  <option value="launch_shortcut">启动快捷方式</option>
                  <option value="system_action">系统操作</option>
                </select>
              </div>
              {conflicts.has(hk.id) && (
                <div className="hotkey-conflict">⚠️ 与其他热键冲突，后注册的可能无法生效</div>
              )}
              {hk.actionType === "toggle_window" && (
                <div className="card-row">
                  <select
                    className="hotkey-action"
                    value={hk.actionTarget || "gstart"}
                    onChange={(e) => updateHotkey(hk.id, { actionTarget: e.target.value })}
                  >
                    <option value="gstart">极速启动窗口</option>
                  </select>
                </div>
              )}
              {hk.actionType === "launch_shortcut" && (
                <div className="card-row">
                  <select
                    className="hotkey-action"
                    value={hk.actionTarget || ""}
                    onChange={(e) => updateHotkey(hk.id, { actionTarget: e.target.value })}
                  >
                    <option value="">选择快捷方式...</option>
                    {shortcuts.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                </div>
              )}
              {hk.actionType === "system_action" && (
                <div className="card-row">
                  <select
                    className="hotkey-action"
                    value={hk.actionTarget || ""}
                    onChange={(e) => updateHotkey(hk.id, { actionTarget: e.target.value })}
                  >
                    <option value="">选择系统操作...</option>
                    <option value="lock">锁定屏幕</option>
                    <option value="sleep">休眠</option>
                    <option value="logoff">注销</option>
                    <option value="restart">重启</option>
                    <option value="shutdown">关机</option>
                  </select>
                </div>
              )}
            </div>
          ))}
        </div>
        <div className="hotkey-footer">
          <button className="add-btn" onClick={handleAdd}>+ 添加热键</button>
        </div>
      </div>
    </div>
  );
}
