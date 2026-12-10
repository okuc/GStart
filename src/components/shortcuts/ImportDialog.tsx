import { useEffect, useMemo, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { open } from "@tauri-apps/plugin-dialog";
import { useGroupStore } from "../../stores/groupStore";
import { useShortcutStore, Shortcut } from "../../stores/shortcutStore";
import "./ImportDialog.scss";

interface Props {
  onClose: () => void;
  onImported: (groupId: string, count: number) => void;
}

interface ScanRoot {
  id: string;
  name: string;
  path: string;
}

interface ScannedShortcut {
  name: string;
  target: string;
  kind: "application" | "url" | "file";
  source: string;
}

const kindIcons: Record<string, string> = {
  application: "💻",
  url: "🌐",
  file: "📄",
};

const keyOf = (item: ScannedShortcut) => item.target.toLowerCase();

export default function ImportDialog({ onClose, onImported }: Props) {
  const { groups, activeGroupId } = useGroupStore();
  const { loadShortcuts } = useShortcutStore();
  const [roots, setRoots] = useState<ScanRoot[]>([]);
  const [sourceId, setSourceId] = useState("");
  const [items, setItems] = useState<ScannedShortcut[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState("");
  const [targetGroupId, setTargetGroupId] = useState(activeGroupId || "");
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const scan = async (source: string) => {
    setLoading(true);
    setError("");
    try {
      const list = await invoke<ScannedShortcut[]>("scan_shortcut_source", { source });
      setItems(list);
      // 默认全选，符合“批量导入”的直觉
      setSelected(new Set(list.map(keyOf)));
    } catch (err) {
      setError(String(err));
      setItems([]);
      setSelected(new Set());
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    invoke<ScanRoot[]>("get_scan_roots")
      .then((list) => {
        setRoots(list);
        if (list[0]) {
          setSourceId(list[0].id);
          scan(list[0].id);
        }
      })
      .catch((err) => setError(String(err)));
    // 只在首次挂载时载入默认来源
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const pickFolder = async () => {
    const dir = await open({ directory: true, multiple: false });
    if (typeof dir !== "string") return;
    setLoading(true);
    setError("");
    try {
      const list = await invoke<ScannedShortcut[]>("scan_shortcut_folder", { folder: dir });
      setSourceId("");
      setItems(list);
      setSelected(new Set(list.map(keyOf)));
    } catch (err) {
      setError(String(err));
    } finally {
      setLoading(false);
    }
  };

  const visible = useMemo(() => {
    const q = filter.trim().toLowerCase();
    if (!q) return items;
    return items.filter(
      (i) => i.name.toLowerCase().includes(q) || i.target.toLowerCase().includes(q),
    );
  }, [items, filter]);

  const allVisibleSelected = visible.length > 0 && visible.every((i) => selected.has(keyOf(i)));

  const toggleAllVisible = () => {
    const next = new Set(selected);
    if (allVisibleSelected) {
      visible.forEach((i) => next.delete(keyOf(i)));
    } else {
      visible.forEach((i) => next.add(keyOf(i)));
    }
    setSelected(next);
  };

  const toggle = (item: ScannedShortcut) => {
    const next = new Set(selected);
    const k = keyOf(item);
    if (next.has(k)) next.delete(k);
    else next.add(k);
    setSelected(next);
  };

  const handleImport = async () => {
    if (!targetGroupId || selected.size === 0) return;
    setBusy(true);
    setError("");
    try {
      const existing = await invoke<Shortcut[]>("get_all_shortcuts");
      const inGroup = existing.filter((s) => s.groupId === targetGroupId);
      const exists = new Set(inGroup.map((s) => s.target.toLowerCase()));
      let order = inGroup.length;
      let created = 0;

      for (const item of items) {
        if (!selected.has(keyOf(item))) continue;
        if (exists.has(item.target.toLowerCase())) continue;

        let iconCache: string | undefined;
        if (item.kind !== "url") {
          try {
            const dataUrl = await invoke<string>("extract_icon", { path: item.target });
            if (typeof dataUrl === "string" && dataUrl.startsWith("data:image/")) iconCache = dataUrl;
          } catch {}
        }

        await invoke("create_shortcut", {
          shortcut: {
            id: `sc-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
            name: item.name,
            target: item.target,
            shortcutType: item.kind,
            groupId: targetGroupId,
            sortOrder: order++,
            useCount: 0,
            createdAt: Date.now(),
            runType: "normal",
            iconCache,
          },
        });
        created++;
      }

      await loadShortcuts(targetGroupId);
      onImported(targetGroupId, created);
      onClose();
    } catch (err) {
      setError(String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="import-overlay" onClick={(e) => e.target === e.currentTarget && onClose()}>
      <div className="import-dialog">
        <div className="import-header">
          <span>批量导入快捷方式</span>
          <button className="import-close" onClick={onClose}>✕</button>
        </div>

        <div className="import-sources">
          <select
            value={sourceId}
            onChange={(e) => {
              setSourceId(e.target.value);
              if (e.target.value) scan(e.target.value);
            }}
          >
            {roots.length === 0 && <option value="">未找到可用来源</option>}
            {roots.map((r) => (
              <option key={r.id} value={r.id}>{r.name}</option>
            ))}
          </select>
          <button className="import-btn" onClick={pickFolder}>选择文件夹…</button>
        </div>

        <div className="import-filter">
          <input
            type="text"
            placeholder="过滤名称或路径…"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <button className="import-btn" onClick={toggleAllVisible}>
            {allVisibleSelected ? "取消全选" : "全选"}
          </button>
          <span className="import-count">
            已选 {selected.size} / {items.length}
          </span>
        </div>

        <div className="import-list">
          {loading && <div className="import-empty">正在扫描…</div>}
          {!loading && visible.length === 0 && (
            <div className="import-empty">
              {items.length === 0 ? "该来源下没有可导入的快捷方式" : "没有匹配的条目"}
            </div>
          )}
          {!loading && visible.map((item) => (
            <label key={keyOf(item)} className="import-item">
              <input
                type="checkbox"
                checked={selected.has(keyOf(item))}
                onChange={() => toggle(item)}
              />
              <span className="import-kind">{kindIcons[item.kind] || "📄"}</span>
              <span className="import-name">{item.name}</span>
              <span className="import-target" title={item.target}>{item.target}</span>
            </label>
          ))}
        </div>

        {error && <div className="import-error">{error}</div>}

        <div className="import-footer">
          <label className="import-target-group">
            导入到
            <select value={targetGroupId} onChange={(e) => setTargetGroupId(e.target.value)}>
              {groups.map((g) => (
                <option key={g.id} value={g.id}>{g.name}</option>
              ))}
            </select>
          </label>
          <div className="import-actions">
            <button className="import-btn" onClick={onClose}>取消</button>
            <button
              className="import-btn primary"
              disabled={busy || selected.size === 0 || !targetGroupId}
              onClick={handleImport}
            >
              {busy ? "导入中…" : `导入 ${selected.size} 项`}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
