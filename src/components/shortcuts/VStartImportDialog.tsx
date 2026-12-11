import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useGroupStore } from "../../stores/groupStore";
import { useShortcutStore } from "../../stores/shortcutStore";
import { notifyError, toast } from "../../lib/toast";
import "./VStartImportDialog.scss";

interface PreviewEntry {
  name: string;
  target: string;
  rawTarget: string;
  args: string | null;
  workDir: string | null;
  kind: string;
  exists: boolean;
  problem: string | null;
}

interface PreviewGroup {
  name: string;
  iconTag: string;
  entries: PreviewEntry[];
  usable: number;
}

interface Preview {
  installDir: string;
  userDir: string;
  groups: PreviewGroup[];
  total: number;
  usable: number;
  vsRoot: string;
  vuRoot: string;
}

interface ImportReport {
  groupsCreated: number;
  groupsMerged: number;
  shortcutsCreated: number;
  skippedMissing: number;
  skippedUnsupported: number;
  messages: string[];
}

const KIND_ICONS: Record<string, string> = {
  application: "🖥️",
  folder: "📁",
  url: "🌐",
  file: "📄",
  unsupported: "⛔",
};

interface Props {
  onClose: () => void;
}

export default function VStartImportDialog({ onClose }: Props) {
  const { loadGroups } = useGroupStore();
  const { loadShortcuts } = useShortcutStore();

  const [installDir, setInstallDir] = useState("");
  const [vsRoot, setVsRoot] = useState("");
  const [vuRoot, setVuRoot] = useState("");
  const [showRoots, setShowRoots] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [skipMissing, setSkipMissing] = useState(true);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // 打开时自动探测安装位置
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const found = await invoke<string | null>("detect_vstart");
        if (!alive) return;
        if (found) {
          setInstallDir(found);
        } else {
          setError("没有自动找到音速启动，请手动选择它的安装目录（含 User50 文件夹的那个）");
        }
      } catch (err) {
        if (alive) setError(String(err));
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  const runPreview = async (dir: string, vs?: string, vu?: string) => {
    if (!dir) return;
    setLoading(true);
    setError("");
    try {
      const data = await invoke<Preview>("preview_vstart", {
        installDir: dir,
        vsRoot: vs || null,
        vuRoot: vu || null,
      });
      setPreview(data);
      setVsRoot(data.vsRoot);
      setVuRoot(data.vuRoot);
      // 默认全选有可用条目的分组
      setSelected(new Set(data.groups.filter((g) => g.usable > 0).map((g) => g.name)));
      setExpanded(new Set());
    } catch (err) {
      setPreview(null);
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  // 探测到路径后自动预览一次
  useEffect(() => {
    if (installDir && !preview && !loading) {
      runPreview(installDir);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [installDir]);

  const pickFolder = async () => {
    const picked = await open({ directory: true, multiple: false, title: "选择音速启动安装目录" });
    if (typeof picked !== "string") return;
    setInstallDir(picked);
    setPreview(null);
    await runPreview(picked, vsRoot || undefined, vuRoot || undefined);
  };

  const toggleGroup = (name: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const toggleExpand = (name: string) => {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  // 只统计已勾选分组里的条目，让用户清楚"这次会导多少"
  const planned = useMemo(() => {
    if (!preview) return { total: 0, willSkip: 0 };
    let total = 0;
    let willSkip = 0;
    for (const g of preview.groups) {
      if (!selected.has(g.name)) continue;
      for (const e of g.entries) {
        total++;
        if (e.kind === "unsupported") willSkip++;
        else if (skipMissing && !e.exists) willSkip++;
      }
    }
    return { total, willSkip };
  }, [preview, selected, skipMissing]);

  const doImport = async () => {
    if (!preview) return;
    setBusy(true);
    setError("");
    try {
      const report = await invoke<ImportReport>("import_vstart", {
        options: {
          installDir,
          vsRoot: vsRoot || null,
          vuRoot: vuRoot || null,
          groups: Array.from(selected),
          skipMissing,
        },
      });
      await loadGroups();
      const firstGroup = useGroupStore.getState().groups[0];
      if (firstGroup) await loadShortcuts(firstGroup.id);

      if (report.shortcutsCreated === 0) {
        toast(report.messages[0] || "没有可导入的条目", "info");
        return;
      }
      const parts = [`导入 ${report.shortcutsCreated} 条快捷方式`];
      if (report.groupsCreated) parts.push(`新建 ${report.groupsCreated} 个分组`);
      if (report.groupsMerged) parts.push(`合并到 ${report.groupsMerged} 个现有分组`);
      if (report.skippedMissing) parts.push(`跳过 ${report.skippedMissing} 条失效路径`);
      if (report.skippedUnsupported) parts.push(`跳过 ${report.skippedUnsupported} 条内置项`);
      toast(parts.join("，"), "success");
      onClose();
    } catch (err) {
      setError(String(err));
      notifyError(err, "从音速启动导入失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="vs-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="vs-dialog">
        <div className="vs-header">
          <span>从音速启动导入</span>
          <button className="vs-close" onClick={onClose}>✕</button>
        </div>

        <div className="vs-locate">
          <input
            type="text"
            value={installDir}
            placeholder="音速启动安装目录（含 User50 文件夹）"
            onChange={(e) => setInstallDir(e.target.value)}
            onBlur={() => installDir && runPreview(installDir, vsRoot || undefined, vuRoot || undefined)}
          />
          <button className="vs-btn" onClick={pickFolder}>选择…</button>
        </div>

        {loading && <div className="vs-empty">正在解析数据…</div>}

        {!loading && !preview && !error && (
          <div className="vs-empty">指定安装目录后开始解析</div>
        )}

        {!loading && preview && (
          <>
            <div className="vs-summary">
              共 {preview.groups.length} 个分组 / {preview.total} 条，
              其中 {preview.usable} 条目标在本机存在
            </div>

            <div className="vs-groups">
              {preview.groups.map((g) => {
                const isOpen = expanded.has(g.name);
                const checked = selected.has(g.name);
                return (
                  <div key={g.name} className="vs-group">
                    <div className="vs-group-row">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleGroup(g.name)}
                      />
                      <button className="vs-group-name" onClick={() => toggleExpand(g.name)}>
                        {isOpen ? "▾" : "▸"} {g.name}
                      </button>
                      <span className={`vs-group-stat ${g.usable === g.entries.length ? "ok" : "warn"}`}>
                        {g.usable}/{g.entries.length} 可用
                      </span>
                    </div>
                    {isOpen && (
                      <div className="vs-entries">
                        {g.entries.map((e, i) => (
                          <div
                            key={`${g.name}-${i}`}
                            className={`vs-entry ${e.exists ? "" : "missing"}`}
                            title={e.problem || e.target}
                          >
                            <span className="vs-kind">{KIND_ICONS[e.kind] || "•"}</span>
                            <span className="vs-name">{e.name || e.target}</span>
                            <span className="vs-target">{e.target}</span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="vs-advanced">
              <button className="vs-link" onClick={() => setShowRoots((v) => !v)}>
                {showRoots ? "▾" : "▸"} 路径盘符映射（导入结果和预期不符时改这里）
              </button>
              {showRoots && (
                <div className="vs-roots">
                  <label>
                    <span>VS: 指向</span>
                    <input value={vsRoot} onChange={(e) => setVsRoot(e.target.value)} />
                  </label>
                  <label>
                    <span>VU: 指向</span>
                    <input value={vuRoot} onChange={(e) => setVuRoot(e.target.value)} />
                  </label>
                  <button
                    className="vs-btn"
                    onClick={() => runPreview(installDir, vsRoot, vuRoot)}
                  >
                    重新解析
                  </button>
                  <p className="vs-hint">
                    音速启动用 VS:/VU: 记「另一台机器上的盘符」。本机数据里两者都已失效，
                    所以默认按 C: 与用户目录还原。
                  </p>
                </div>
              )}
            </div>
          </>
        )}

        {error && <div className="vs-error">{error}</div>}

        <div className="vs-footer">
          <label className="vs-skip">
            <input
              type="checkbox"
              checked={skipMissing}
              onChange={(e) => setSkipMissing(e.target.checked)}
            />
            跳过目标不存在的条目
          </label>
          <span className="vs-plan">
            将导入 {planned.total - planned.willSkip} 条
            {planned.willSkip > 0 && `，跳过 ${planned.willSkip} 条`}
          </span>
          <div className="vs-actions">
            <button className="vs-btn" onClick={onClose}>取消</button>
            <button
              className="vs-btn primary"
              disabled={busy || !preview || selected.size === 0}
              onClick={doImport}
            >
              {busy ? "导入中…" : "开始导入"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
