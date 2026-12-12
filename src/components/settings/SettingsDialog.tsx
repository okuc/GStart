import { useState } from "react";
import { createPortal } from "react-dom";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useConfigStore } from "../../stores/configStore";
import { useHotkeyStore } from "../../stores/hotkeyStore";
import LockScreen from "../plugins/LockScreen";
import BackupDialog from "./BackupDialog";
import "./SettingsDialog.scss";

interface Props {
  onClose: () => void;
  onOpenHotkey?: () => void;
}

function formatKeyCombo(combo: string): string {
  return combo
    .replace(/CommandOrControl/g, "Ctrl")
    .replace(/\+/g, " + ")
    .replace(/Middle/g, "中键")
    .replace(/X1/g, "侧键X1")
    .replace(/X2/g, "侧键X2");
}

export default function SettingsDialog({ onClose, onOpenHotkey }: Props) {
  const {
    opacity, dockPosition, autoHide, alwaysOnTop, hideDelay, uiScale, showInTray, autoBackup,
    autostart, autostartError, lockPassword, relativeBaseDir,
    setOpacity, setDockPosition, setAutoHide, setAlwaysOnTop, setHideDelay, setAutostart, setUiScale, setShowInTray, setAutoBackup, setRelativeBaseDir,
  } = useConfigStore();
  const { hotkeys } = useHotkeyStore();
  const toggleHotkey = hotkeys.find(h => h.actionType === "toggle_window" && h.enabled);
  const [showLockScreen, setShowLockScreen] = useState(false);
  const [showBackups, setShowBackups] = useState(false);
  const [backupMessage, setBackupMessage] = useState("");
  const [backingUp, setBackingUp] = useState(false);
  const [manifestUrl, setManifestUrl] = useState("");
  const [manifestSaved, setManifestSaved] = useState(false);

  // 更新清单地址是可选配置，打开设置时读一次现成的值
  useState(() => {
    invoke<string | null>("get_config", { key: "updateManifestUrl" })
      .then((v) => { if (v) setManifestUrl(v); })
      .catch(() => {});
    return 0;
  });

  const handleBrowseBaseDir = async () => {
    try {
      const picked = await open({ directory: true, multiple: false, title: "选择相对路径基准目录（VStart 安装目录）" });
      if (typeof picked === "string" && picked) setRelativeBaseDir(picked);
    } catch (err) {
      setBackupMessage(`选择目录失败：${err}`);
    }
  };

  const handleSaveManifest = async () => {
    try {
      await invoke("set_config", { key: "updateManifestUrl", value: manifestUrl.trim() });
      setManifestSaved(true);
      setTimeout(() => setManifestSaved(false), 2000);
    } catch (err) {
      setManifestSaved(false);
      setBackupMessage(`保存失败：${err}`);
    }
  };

  const handleBackupNow = async () => {
    if (backingUp) return;
    setBackingUp(true);
    setBackupMessage("正在备份，数据库较大时可能需要一会儿…");
    try {
      const info = await invoke<{ name: string }>("backup_now");
      setBackupMessage(`已备份：${info.name}`);
    } catch (err) {
      setBackupMessage(`备份失败：${err}`);
    } finally {
      setBackingUp(false);
    }
  };

  // 锁屏组件直接写 config 表，关闭后把最新状态同步回 store。
  const handleLockScreenClose = async () => {
    setShowLockScreen(false);
    try {
      const value = await invoke<string | null>("get_config", { key: "lock_password" });
      useConfigStore.setState({ lockPassword: value ?? "" });
    } catch {}
  };


  return (
    <div className="settings-overlay" onClick={onClose}>
      <div className="settings-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="settings-header">
          <h3>设置</h3>
          <button className="close-btn" onClick={onClose}>✕</button>
        </div>
        <div className="settings-body">
          {/* Activation Hotkey Display - clickable */}
          <div
            className="settings-group hotkey-info-group clickable"
            onClick={onOpenHotkey}
            title="点击修改快捷键"
          >
            <label>激活快捷键</label>
            <div className="hotkey-info-row">
              {toggleHotkey ? (
                <>
                  <span className="hotkey-combo">{formatKeyCombo(toggleHotkey.keyCombination)}</span>
                  <span className="hotkey-trigger-badge">
                    {toggleHotkey.triggerType === "mouse" ? "鼠标" : "键盘"}
                  </span>
                </>
              ) : (
                <span className="hotkey-combo none">未设置</span>
              )}
              <span className="hotkey-edit-hint">✏️</span>
            </div>
          </div>

          <div className="settings-group">
            <label>窗口透明度</label>
            <div className="settings-row">
              <input
                type="range"
                min="0.3"
                max="1"
                step="0.05"
                value={opacity}
                onChange={(e) => setOpacity(parseFloat(e.target.value))}
              />
              <span>{Math.round(opacity * 100)}%</span>
            </div>
          </div>

          <div className="settings-group">
            <label>界面缩放</label>
            <div className="settings-row">
              <input
                type="range"
                min="0.85"
                max="1.25"
                step="0.05"
                value={uiScale}
                onChange={(e) => setUiScale(parseFloat(e.target.value))}
              />
              <span>{Math.round(uiScale * 100)}%</span>
            </div>
          </div>

          <div className="settings-group">
            <label>停靠位置</label>
            <div className="settings-btn-group">
              {(["left", "right", "top", "bottom"] as const).map((pos) => (
                <button
                  key={pos}
                  className={dockPosition === pos ? "active" : ""}
                  onClick={() => setDockPosition(pos)}
                >
                  {{ left: "左", right: "右", top: "上", bottom: "下" }[pos]}
                </button>
              ))}
            </div>
          </div>

          <div className="settings-group">
            <label>自动隐藏延迟 (ms)</label>
            <div className="settings-row">
              <input
                type="range"
                min="100"
                max="3000"
                step="100"
                value={hideDelay}
                onChange={(e) => setHideDelay(parseInt(e.target.value))}
              />
              <span>{hideDelay}ms</span>
            </div>
          </div>

          <div className="settings-group">
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={autoHide}
                onChange={(e) => setAutoHide(e.target.checked)}
              />
              <span>启用自动隐藏</span>
            </label>
          </div>

          <div className="settings-group">
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={alwaysOnTop}
                onChange={(e) => setAlwaysOnTop(e.target.checked)}
              />
              <span>窗口置顶</span>
            </label>
          </div>

          <div className="settings-group">
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={autostart}
                onChange={(e) => setAutostart(e.target.checked)}
              />
              <span>开机自动启动</span>
            </label>
            {autostartError && <div className="settings-error">{autostartError}</div>}
          </div>

          <div className="settings-group">
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={showInTray}
                onChange={(e) => setShowInTray(e.target.checked)}
              />
              <span>显示托盘图标</span>
            </label>
            <div className="settings-hint">关闭后仍可用热键或鼠标中键唤出窗口</div>
          </div>

          <div className="settings-group">
            <label className="settings-toggle">
              <input
                type="checkbox"
                checked={autoBackup}
                onChange={(e) => setAutoBackup(e.target.checked)}
              />
              <span>每天自动备份</span>
            </label>
            <div className="settings-row settings-lock-row">
              <span className="settings-hint">最多保留最近 7 份</span>
              <div className="settings-inline-actions">
                <button className="settings-action" onClick={handleBackupNow} disabled={backingUp}>{backingUp ? "备份中…" : "立即备份"}</button>
                <button className="settings-action" onClick={() => setShowBackups(true)}>恢复…</button>
              </div>
            </div>
            {backupMessage && <div className="settings-hint">{backupMessage}</div>}
          </div>

          <div className="settings-group">
            <label>相对路径基准目录</label>
            <div className="settings-row">
              <input
                type="text"
                className="settings-input"
                value={relativeBaseDir}
                onChange={(e) => setRelativeBaseDir(e.target.value)}
                placeholder="留空则不启用相对路径"
              />
              <button className="settings-action" onClick={handleBrowseBaseDir}>浏览…</button>
            </div>
            <div className="settings-hint">
              以 ./ 开头的目标优先相对此目录解析，找不到时自动到程序 data 目录再找一次；
              不带 ./ 的绝对路径照常直接使用。音速启动导入勾选「目标存为相对路径」后自动填为安装目录，
              搬家后改这里即可，无需逐条修改。
            </div>
          </div>

          <div className="settings-group">
            <label>更新清单地址</label>
            <div className="settings-row">
              <input
                type="text"
                className="settings-input"
                value={manifestUrl}
                onChange={(e) => setManifestUrl(e.target.value)}
                placeholder="留空使用默认地址"
              />
              <button className="settings-action" onClick={handleSaveManifest}>
                {manifestSaved ? "已保存" : "保存"}
              </button>
            </div>
            <div className="settings-hint">
              留空时依次查询 GitHub 与 Gitee 的最新 Release；填了地址则只读该 JSON（字段：version、notes、url）
            </div>
          </div>

          <div className="settings-group">
            <label>程序锁</label>
            <div className="settings-row settings-lock-row">
              <span className="settings-hint">
                {lockPassword ? "已开启，下次启动需输入密码" : "未设置"}
              </span>
              <button className="settings-action" onClick={() => setShowLockScreen(true)}>
                {lockPassword ? "修改 / 取消" : "设置密码"}
              </button>
            </div>
          </div>
        </div>
      </div>
      {showBackups && createPortal(<BackupDialog onClose={() => setShowBackups(false)} />, document.body)}
      {showLockScreen && createPortal(
        <LockScreen
          mode={lockPassword ? "auto" : "setup"}
          onUnlock={handleLockScreenClose}
        />,
        document.body,
      )}
    </div>
  );
}
