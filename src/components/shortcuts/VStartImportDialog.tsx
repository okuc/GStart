import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useGroupStore } from "../../stores/groupStore";
import { useShortcutStore } from "../../stores/shortcutStore";
import { useTabStore } from "../../stores/tabStore";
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

/** 二级分组：`.vst` 里 `+标题` 分段 */
interface PreviewSection {
  name: string;
  entries: PreviewEntry[];
  usable: number;
}

/** 一级分类：一个 `.vst`（我的程序 / 绿软 / 本软 …） */
interface PreviewGroup {
  name: string;
  iconTag: string;
  sections: PreviewSection[];
  total: number;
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
  tabsCreated: number;
  groupsCreated: number;
  groupsMerged: number;
  shortcutsCreated: number;
  iconsFilled: number;
  iconsFromCache: number;
  skippedMissing: number;
  skippedUnsupported: number;
  messages: string[];
}

const KIND_ICONS: Record<string, string> = {
  application: "🖥️",
  folder: "📁",
  url: "🌐",
  file: "📄",
  // 系统动作（关机/重启/锁屏/关屏/音量）：GStart 能等价执行
  command: "⚡",
  unsupported: "⛔",
};

/** 选择项的 key，必须与后端 `section_key()` 一致 */
const SEP = "\u0001";
const sectionKey = (category: string, section: string) => `${category}${SEP}${section}`;

interface Props {
  onClose: () => void;
}

export default function VStartImportDialog({ onClose }: Props) {
  const { loadGroups } = useGroupStore();
  const { loadShortcuts } = useShortcutStore();
  const { loadTabs } = useTabStore();

  const [installDir, setInstallDir] = useState("");
  const [vsRoot, setVsRoot] = useState("");
  const [vuRoot, setVuRoot] = useState("");
  const [showRoots, setShowRoots] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [expandedCats, setExpandedCats] = useState<Set<string>>(new Set());
  const [expandedSections, setExpandedSections] = useState<Set<string>>(new Set());
  const [skipMissing, setSkipMissing] = useState(true);
  const [replacePrevious, setReplacePrevious] = useState(true);
  const [relativePaths, setRelativePaths] = useState(false);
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
      // 默认全选「有可用条目」的二级分组
      const preset = new Set<string>();
      for (const cat of data.groups) {
        for (const s of cat.sections) {
          if (s.usable > 0) preset.add(sectionKey(cat.name, s.name));
        }
      }
      setSelected(preset);
      setExpandedCats(new Set());
      setExpandedSections(new Set());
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

  const toggleIn = (set: Set<string>, key: string) => {
    const next = new Set(set);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    return next;
  };

  /** 分类勾选框：全选 → 全不选 → 全选 */
  const toggleCategory = (cat: PreviewGroup) => {
    setSelected((prev) => {
      const keys = cat.sections.map((s) => sectionKey(cat.name, s.name));
      const allChecked = keys.every((k) => prev.has(k));
      const next = new Set(prev);
      for (const k of keys) {
        if (allChecked) next.delete(k);
        else next.add(k);
      }
      return next;
    });
  };

  const categoryState = (cat: PreviewGroup) => {
    const keys = cat.sections.map((s) => sectionKey(cat.name, s.name));
    const checked = keys.filter((k) => selected.has(k)).length;
    return {
      checked: keys.length > 0 && checked === keys.length,
      partial: checked > 0 && checked < keys.length,
    };
  };

  // 只统计已勾选分组里的条目，让用户清楚"这次会导多少"
  const planned = useMemo(() => {
    if (!preview) return { total: 0, willSkip: 0 };
    let total = 0;
    let willSkip = 0;
    for (const cat of preview.groups) {
      for (const s of cat.sections) {
        if (!selected.has(sectionKey(cat.name, s.name))) continue;
        for (const e of s.entries) {
          total++;
          if (e.kind === "unsupported") willSkip++;
          else if (skipMissing && !e.exists) willSkip++;
        }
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
          replacePrevious,
          relativePaths,
        },
      });
      await loadTabs();
      await loadGroups();
      const firstGroup = useGroupStore.getState().groups[0];
      if (firstGroup) await loadShortcuts(firstGroup.id);

      if (report.shortcutsCreated === 0) {
        toast(report.messages[0] || "没有可导入的条目", "info");
        return;
      }
      const parts = [`导入 ${report.shortcutsCreated} 条快捷方式`];
      if (report.tabsCreated) parts.push(`新建 ${report.tabsCreated} 个标签页`);
      if (report.groupsCreated) parts.push(`${report.groupsCreated} 个分组`);
      if (report.iconsFilled) parts.push(`${report.iconsFilled} 条已提取图标`);
      if (report.iconsFromCache)
        parts.push(`其中 ${report.iconsFromCache} 条取自音速启动图标缓存`);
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
              共 {preview.groups.length} 个分类 /{" "}
              {preview.groups.reduce((n, g) => n + g.sections.length, 0)} 个分组 /{" "}
              {preview.total} 条，其中 {preview.usable} 条目标在本机存在
            </div>

            <div className="vs-groups">
              {preview.groups.map((cat) => {
                const catOpen = expandedCats.has(cat.name);
                const { checked, partial } = categoryState(cat);
                return (
                  <div key={cat.name} className="vs-group">
                    <div className="vs-group-row">
                      <input
                        type="checkbox"
                        checked={checked}
                        ref={(el) => {
                          if (el) el.indeterminate = partial;
                        }}
                        onChange={() => toggleCategory(cat)}
                      />
                      <button
                        className="vs-group-name"
                        onClick={() => setExpandedCats((s) => toggleIn(s, cat.name))}
                      >
                        {catOpen ? "▾" : "▸"} {cat.name}
                      </button>
                      <span className={`vs-group-stat ${cat.usable === cat.total ? "ok" : "warn"}`}>
                        {cat.usable}/{cat.total} 可用 · {cat.sections.length} 组
                      </span>
                    </div>

                    {catOpen && (
                      <div className="vs-sections">
                        {cat.sections.map((s) => {
                          const key = sectionKey(cat.name, s.name);
                          const open = expandedSections.has(key);
                          return (
                            <div key={key} className="vs-section">
                              <div className="vs-section-row">
                                <input
                                  type="checkbox"
                                  checked={selected.has(key)}
                                  onChange={() => setSelected((p) => toggleIn(p, key))}
                                />
                                <button
                                  className="vs-section-name"
                                  onClick={() => setExpandedSections((p) => toggleIn(p, key))}
                                >
                                  {open ? "▾" : "▸"} {s.name}
                                </button>
                                <span
                                  className={`vs-group-stat ${s.usable === s.entries.length ? "ok" : "warn"}`}
                                >
                                  {s.usable}/{s.entries.length}
                                </span>
                              </div>
                              {open && (
                                <div className="vs-entries">
                                  {s.entries.map((e, i) => (
                                    <div
                                      key={`${key}-${i}`}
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
                    )}
                  </div>
                );
              })}
            </div>

            <div className="vs-advanced">
              <label className="vs-relative-opt">
                <input
                  type="checkbox"
                  checked={relativePaths}
                  onChange={(e) => setRelativePaths(e.target.checked)}
                />
                目标存为相对路径（相对安装目录）
              </label>
              {relativePaths && (
                <p className="vs-hint">
                  勾选后仅安装目录下的目标存为 ./ 相对路径，其余（系统程序、网址等）保持绝对路径不变。
                  搬家后改一次「设置 → 相对路径基准目录」即可；找不到时会自动到程序 data 目录再找。
                </p>
              )}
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
                    VS: 是音速启动记的「软件所在盘」，默认按音速启动的安装盘还原（软件通常和它装在同一块盘）；
                    VU: 按当前用户目录。若某条目标实际在别的盘，在这里改对应的盘符后点「重新解析」。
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
            跳过失效路径
          </label>
          <label className="vs-skip">
            <input
              type="checkbox"
              checked={replacePrevious}
              onChange={(e) => setReplacePrevious(e.target.checked)}
            />
            先清除上次导入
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
