import { useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { Shortcut } from "../../stores/shortcutStore";
import { resolveRelativePath } from "../../lib/relativePath";
import { useConfigStore } from "../../stores/configStore";
import IconPickerDialog from "./IconPickerDialog";
import "./ShortcutEditDialog.scss";

interface Props {
  shortcut: Shortcut;
  onSave: (updates: Partial<Shortcut>) => void;
  onClose: () => void;
}

export default function ShortcutEditDialog({ shortcut, onSave, onClose }: Props) {
  const [name, setName] = useState(shortcut.name);
  const [target, setTarget] = useState(shortcut.target);
  const [shortcutType, setShortcutType] = useState(shortcut.shortcutType);
  const [iconPath, setIconPath] = useState(shortcut.iconPath || "");
  const [iconCache, setIconCache] = useState(shortcut.iconCache || "");
  const [iconHint, setIconHint] = useState("");
  const [args, setArgs] = useState(shortcut.args || "");
  const [workDir, setWorkDir] = useState(shortcut.workDir || "");
  const [runType, setRunType] = useState(shortcut.runType);
  const [note, setNote] = useState(shortcut.note || "");
  const [loginMode, setLoginMode] = useState<"none" | "fill" | "auto">(shortcut.loginMode || "none");
  const [loginUser, setLoginUser] = useState(shortcut.loginUser || "");
  const [loginPassword, setLoginPassword] = useState("");
  const [clearPassword, setClearPassword] = useState(false);
  const [showIconPicker, setShowIconPicker] = useState(false);

  const handleBrowseTarget = async () => {
    const selected = await open({
      multiple: false,
      filters: [
        { name: "可执行文件", extensions: ["exe", "bat", "cmd", "msc"] },
        { name: "所有文件", extensions: ["*"] },
      ],
    });
    if (selected) setTarget(selected as string);
  };

  const handleBrowseIcon = async () => {
    const selected = await open({
      multiple: false,
      filters: [
        { name: "图片", extensions: ["png", "ico", "jpg", "jpeg", "svg"] },
      ],
    });
    if (selected) setIconPath(selected as string);
  };

  const handleBrowseWorkDir = async () => {
    const selected = await open({ directory: true });
    if (selected) setWorkDir(selected as string);
  };

  const handleExtractIcon = async () => {
    if (!target.trim()) return;
    setIconHint("提取中...");
    try {
      const baseDir = useConfigStore.getState().relativeBaseDir;
      const dataUrl = await invoke<string>("extract_icon", { path: resolveRelativePath(target.trim(), baseDir) });
      if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) {
        setIconCache(dataUrl);
        setIconHint("已提取");
      } else {
        setIconHint("未找到图标");
      }
    } catch {
      setIconHint("提取失败");
    }
  };

  const handleSave = () => {
    if (!name.trim() || !target.trim()) return;
    onSave({
      name: name.trim(),
      target: target.trim(),
      shortcutType,
      iconPath: iconPath.trim() || undefined,
      iconCache: iconCache || undefined,
      args: args.trim() || undefined,
      workDir: workDir.trim() || undefined,
      runType,
      note: note.trim() || undefined,
      loginMode,
      loginUser: loginMode === "none" ? undefined : loginUser.trim() || undefined,
      // 留空表示“不改动已保存的密码”，勾选清除才真正清掉
      loginPassword: loginMode === "none" || clearPassword
        ? ""
        : loginPassword || undefined,
    });
  };

  return (
    <div className="edit-overlay" onClick={onClose}>
      <div className="edit-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="edit-header">
          <h3>编辑快捷方式</h3>
          <button className="close-btn" onClick={onClose}>✕</button>
        </div>
        <div className="edit-body">
          <div className="edit-group">
            <label>名称</label>
            <input type="text" value={name} onChange={(e) => setName(e.target.value)} />
          </div>

          <div className="edit-group">
            <label>目标</label>
            <div className="edit-row">
              <input type="text" value={target} onChange={(e) => setTarget(e.target.value)} />
              <button className="browse-btn" onClick={handleBrowseTarget}>浏览...</button>
            </div>
          </div>

          <div className="edit-group">
            <label>类型</label>
            <select value={shortcutType} onChange={(e) => setShortcutType(e.target.value as Shortcut["shortcutType"])}>
              <option value="application">应用程序</option>
              <option value="folder">文件夹</option>
              <option value="url">网址</option>
              <option value="file">文件</option>
            </select>
          </div>

          <div className="edit-group">
            <label>自定义图标</label>
            <div className="edit-row">
              <input type="text" value={iconPath} onChange={(e) => setIconPath(e.target.value)} placeholder="留空使用默认图标" />
              <button className="browse-btn" onClick={handleBrowseIcon}>浏览...</button>
              <button className="browse-btn" onClick={handleExtractIcon}>自动提取</button>
              <button
                className="browse-btn"
                onClick={() => setShowIconPicker(true)}
                disabled={!target.trim()}
                title="从程序内嵌图标中选择"
              >
                选择图标
              </button>
            </div>
            {iconCache && (
              <div className="icon-preview">
                <img src={iconCache} alt="图标预览" />
                <span>已缓存图标 {iconHint}</span>
                <button className="browse-btn" onClick={() => setIconCache("")}>清除</button>
              </div>
            )}
            {!iconCache && iconHint && <div className="icon-hint">{iconHint}</div>}
          </div>

          {shortcutType === "application" && (
            <>
              <div className="edit-group">
                <label>启动参数</label>
                <input type="text" value={args} onChange={(e) => setArgs(e.target.value)} placeholder="例如: --debug --port=3000" />
              </div>

              <div className="edit-group">
                <label>工作目录</label>
                <div className="edit-row">
                  <input type="text" value={workDir} onChange={(e) => setWorkDir(e.target.value)} placeholder="留空使用默认目录" />
                  <button className="browse-btn" onClick={handleBrowseWorkDir}>浏览...</button>
                </div>
              </div>

              <div className="edit-group">
                <label>运行方式</label>
                <select value={runType} onChange={(e) => setRunType(e.target.value as Shortcut["runType"])}>
                  <option value="normal">正常</option>
                  <option value="maximized">最大化</option>
                  <option value="minimized">最小化</option>
                  <option value="admin">管理员运行</option>
                </select>
              </div>
            </>
          )}

          {shortcutType === "url" && (
            <div className="edit-group login-group">
              <label>快速登录</label>
              <select
                value={loginMode}
                onChange={(e) => setLoginMode(e.target.value as "none" | "fill" | "auto")}
              >
                <option value="none">仅打开网址</option>
                <option value="fill">自动填充账号密码</option>
                <option value="auto">自动填充并提交</option>
              </select>

              {loginMode !== "none" && (
                <>
                  <input
                    type="text"
                    value={loginUser}
                    onChange={(e) => setLoginUser(e.target.value)}
                    placeholder="账号 / 邮箱"
                  />
                  <input
                    type="password"
                    value={loginPassword}
                    onChange={(e) => { setLoginPassword(e.target.value); setClearPassword(false); }}
                    placeholder={shortcut.hasPassword ? "已保存密码（留空不修改）" : "密码"}
                    autoComplete="new-password"
                  />
                  {shortcut.hasPassword && (
                    <label className="clear-password">
                      <input
                        type="checkbox"
                        checked={clearPassword}
                        onChange={(e) => setClearPassword(e.target.checked)}
                      />
                      清除已保存的密码
                    </label>
                  )}
                  <div className="login-hint">
                    密码使用 Windows 账户密钥加密后保存在本地，仅本机可解密。
                  </div>
                </>
              )}
            </div>
          )}

          <div className="edit-group">
            <label>备注</label>
            <textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} />
          </div>
        </div>
        {showIconPicker && (
          <IconPickerDialog
            path={resolveRelativePath(target.trim(), useConfigStore.getState().relativeBaseDir)}
            onPick={(dataUrl) => { setIconCache(dataUrl); setIconHint("已选择"); }}
            onClose={() => setShowIconPicker(false)}
          />
        )}
        <div className="edit-footer">
          <button className="btn-cancel" onClick={onClose}>取消</button>
          <button className="btn-save" onClick={handleSave} disabled={!name.trim() || !target.trim()}>保存</button>
        </div>
      </div>
    </div>
  );
}
