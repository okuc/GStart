/** 收集面板数据结构与兼容迁移。
 *  老版本存的是 string[]，新版本存 CollectorItem[]；读取时自动升级，零数据丢失。
 */
export interface CollectorItem {
  id: string;
  text: string;
  createdAt: number;
}

export function normalizeItems(raw: unknown): CollectorItem[] {
  if (!Array.isArray(raw)) return [];
  const now = Date.now();
  const items: CollectorItem[] = [];
  raw.forEach((entry, i) => {
    if (typeof entry === "string") {
      items.push({ id: `old-${i}-${now}`, text: entry, createdAt: now });
    } else if (entry && typeof entry === "object") {
      const e = entry as Record<string, unknown>;
      const text = String(e.text ?? "");
      if (text) {
        items.push({
          id: String(e.id ?? `item-${i}-${now}`),
          text,
          createdAt: typeof e.createdAt === "number" ? e.createdAt : now,
        });
      }
    }
  });
  return items;
}

export function searchItems(items: CollectorItem[], keyword: string): CollectorItem[] {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return items;
  return items.filter((it) => it.text.toLowerCase().includes(kw));
}

/** 相对时间显示：刚刚 / N 分钟前 / N 小时前 / 日期。 */
export function formatTime(ts: number, now = Date.now()): string {
  const diff = Math.max(0, now - ts);
  const min = 60_000, hour = 60 * min, day = 24 * hour;
  if (diff < min) return "刚刚";
  if (diff < hour) return `${Math.floor(diff / min)} 分钟前`;
  if (diff < day) return `${Math.floor(diff / hour)} 小时前`;
  if (diff < 7 * day) return `${Math.floor(diff / day)} 天前`;
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
