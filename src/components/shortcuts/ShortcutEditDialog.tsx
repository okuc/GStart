import { useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { Shortcut } from "../../stores/shortcutStore";
import { useConfigStore } from "../../stores/configStore";
import IconPickerDialog from "./IconPickerDialog";
import "./ShortcutEditDialog.scss";

interface Props {
  shortcut: Shortcut;
  onSave: (updates: Partial<Shortcut>) => void | Promise<void>;
  onClose: () => void;
  /** create 模式用于「添加新条目」，文案与自动识别网址；edit 模式保持原样。 */
  mode?: "create" | "edit";
}

type StoredPathKind = "relative" | "absolute" | "url" | "command" | "empty";

/** `./` 开头是相对路径；盘符/UNC 是绝对路径；URL 与裸命令不参与相对化。 */
function classifyStoredPath(raw: string): StoredPathKind {
  const value = raw.trim();
  if (!value) return "empty";
  if (value.startsWith("./")) return "relative";
  if (value.includes("://")) return "url";
  if (/^[a-zA-Z]:[\\/]/.test(value) || value.startsWith("\\\\")) return "absolute";
  return "command";
}

function storedPathLabel(kind: StoredPathKind): string {
  switch (kind) {
    case "relative": return "相对路径";
    case "absolute": return "绝对路径";
    case "url": return "网址";
    case "command": return "系统命令";
    default: return "未填写";
  }
}

/** 给图标提示用的一句话路径类型。 */
export function describeStoredPath(raw: string): string {
  return storedPathLabel(classifyStoredPath(raw));
}

export default function ShortcutEditDialog({ shortcut, onSave, onClose, mode = "edit" }: Props) {
  const isCreate = mode === "create";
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
  const [pathDetail, setPathDetail] = useState("");
  const [canRelativize, setCanRelativize] = useState(false);
  // 同步锁：连点「添加 / 保存」时只允许第一次提交真正落地，避免重复建条目
  const submittingRef = useRef(false);
  const [submitting, setSubmitting] = useState(false);

  const baseDir = useConfigStore((state) => state.relativeBaseDir);
  const trimmedTarget = target.trim();
  const pathKind = classifyStoredPath(trimmedTarget);

  useEffect(() => {
    let alive = true;
    setPathDetail("");
    setCanRelativize(false);

    if (!trimmedTarget) {
      setPathDetail(isCreate
        ? "可粘贴网址，或浏览选择程序 / 文件；网址会自动识别类型"
        : "填写目标后可查看它是相对路径还是绝对路径");
    } else if (pathKind === "relative") {
      setPathDetail("正在解析实际路径…");
      invoke<string>("resolve_target_path", { target: trimmedTarget })
        .then((real) => {
          if (!alive) return;
          setPathDetail(typeof real === "string" && real ? `实际路径：${real}` : "无法解析实际路径");
        })
        .catch(() => {
          if (alive) setPathDetail("无法解析实际路径");
        });
    } else if (pathKind === "absolute") {
      invoke<string | null>("to_relative_path", { target: trimmedTarget })
        .then((rel) => {
          if (!alive) return;
          if (typeof rel === "string" && rel) {
            setCanRelativize(true);
            setPathDetail(`可存为：${rel}`);
          } else {
            setPathDetail("不在基准目录下，保持绝对路径");
          }
        })
        .catch(() => {
          if (alive) setPathDetail("暂无法判断能否转为相对路径");
        });
    } else {
      setPathDetail("网址和系统命令不参与相对/绝对转换");
    }

    return () => {
      alive = false;
    };
  }, [trimmedTarget, pathKind, isCreate]);

  // 新建时粘贴 http(s):// 或 www. 开头的网址自动切成「网址」类型；
  // 用户一旦手动选过类型就不再覆盖，避免把想存成文件的 http 链接改掉。
  const manualTypeRef = useRef(false);
  useEffect(() => {
    if (!isCreate || manualTypeRef.current) return;
    if (/^(https?:\/\/|www\.)/i.test(trimmedTarget)) setShortcutType("url");
  }, [isCreate, trimmedTarget]);

  const handleConvertToRelative = async () => {
    try {
      const rel = await invoke<string | null>("to_relative_path", { target: trimmedTarget });
      if (typeof rel === "string" && rel) {
        setTarget(rel);
      } else {
        setPathDetail("当前目标不在基准目录下，无法转为相对路径");
      }
    } catch {
      setPathDetail("转换失败，请检查相对路径基准目录");
    }
  };

  const handleConvertToAbsolute = async () => {
    try {
      const real = await invoke<string>("resolve_target_path", { target: trimmedTarget });
      if (typeof real === "string" && real) {
        setTarget(real);
      } else {
        setPathDetail("无法解析实际路径");
      }
    } catch {
      setPathDetail("转换失败，请检查相对路径基准目录");
    }
  };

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
      const realPath = await invoke<string>("resolve_target_path", { target: target.trim() });
      const dataUrl = await invoke<string>("extract_icon", { path: realPath });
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

  const handleSave = async () => {
    if (submittingRef.current) return;
    if (!name.trim() || !target.trim()) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      await onSave({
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
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  return (
    <div className="edit-overlay" onClick={onClose}>
      <div className="edit-dialog" onClick={(e) => e.stopPropagation()}>
        <div className="edit-header">
          <h3>{isCreate ? "添加快捷方式" : "编辑快捷方式"}</h3>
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
              <input type="text" value={target} onChange={(e) => setTarget(e.target.value)} placeholder={shortcutType === "url" ? "https://example.com" : "程序路径 / 网址 / 文件夹路径"} />
              {(!isCreate || shortcutType !== "url") && (
                <button className="browse-btn" onClick={handleBrowseTarget}>浏览...</button>
              )}
            </div>
            <div className="path-info">
              <span className={`path-badge path-${pathKind}`}>{storedPathLabel(pathKind)}</span>
              <span className="path-detail">{pathDetail}</span>
              {pathKind === "absolute" && (
                <span className="path-base">
                  {baseDir ? `基准目录：${baseDir}` : "尚未设置基准目录（设置 → 相对路径基准目录）"}
                </span>
              )}
              <div className="path-actions">
                {pathKind === "relative" && (
                  <button className="browse-btn" onClick={handleConvertToAbsolute}>改为绝对路径</button>
                )}
                {pathKind === "absolute" && (
                  <button className="browse-btn" onClick={handleConvertToRelative} disabled={!canRelativize}>
                    转为相对路径
                  </button>
                )}
              </div>
            </div>
          </div>

          <div className="edit-group">
            <label>类型</label>
            <select value={shortcutType} onChange={(e) => { manualTypeRef.current = true; setShortcutType(e.target.value as Shortcut["shortcutType"]); }}>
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
            path={target.trim()}
            onPick={(dataUrl) => { setIconCache(dataUrl); setIconHint("已选择"); }}
            onClose={() => setShowIconPicker(false)}
          />
        )}
        <div className="edit-footer">
          <button className="btn-cancel" onClick={onClose} disabled={submitting}>取消</button>
          <button className="btn-save" onClick={handleSave} disabled={submitting || !name.trim() || !target.trim()}>
            {submitting ? "处理中..." : isCreate ? "添加" : "保存"}
          </button>
        </div>
      </div>
    </div>
  );
}
