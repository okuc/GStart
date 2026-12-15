/** 把计划任务映射到日历日期，供日历插件标记「这天有安排」。
 *  仅处理能落到具体某天的触发类型；periodic/startup/network 无固定日期，跳过。
 */
export interface CalendarTask {
  id: string;
  name: string;
  taskType: string;
  triggerType: string;
  triggerConfig: string;
  enabled: boolean;
  /** 触发时刻（HH:MM），无则空串 */
  time: string;
}

const pad = (n: number) => String(n).padStart(2, "0");
const dateKey = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

/** 标准化后端返回的任务数据（字段可能缺失或为 null）。 */
export function normalizeTasks(raw: unknown): CalendarTask[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((t): t is Record<string, unknown> => !!t && typeof t === "object")
    .map((t) => ({
      id: String(t.id ?? ""),
      name: String(t.name ?? "未命名任务"),
      taskType: String(t.taskType ?? "launch"),
      triggerType: String(t.triggerType ?? ""),
      triggerConfig: String(t.triggerConfig ?? ""),
      enabled: t.enabled !== false,
      time: "",
    }))
    .filter((t) => t.enabled && t.id);
}

/** 某任务是否会在指定日期触发。 */
export function taskOccursOn(task: CalendarTask, date: Date): boolean {
  const cfg = task.triggerConfig.trim();
  const m = pad(date.getMonth() + 1);
  const d = pad(date.getDate());

  switch (task.triggerType) {
    case "datetime": {
      // YYYY-MM-DD HH:MM:SS
      return cfg.slice(0, 10) === dateKey(date);
    }
    case "date": {
      // YYYY-MM-DD（某年）或 MM-DD（每年重复）
      if (/^\d{4}-\d{2}-\d{2}$/.test(cfg)) return cfg === dateKey(date);
      if (/^\d{2}-\d{2}$/.test(cfg)) return cfg === `${m}-${d}`;
      return false;
    }
    case "daily":
      return true;
    case "weekly": {
      // 0=周一 … 6=周日；JS getDay() 0=周日
      const weekday = parseInt(cfg.split(",")[0], 10);
      if (Number.isNaN(weekday)) return false;
      const jsDay = (weekday + 1) % 7;
      return jsDay === date.getDay();
    }
    case "monthly": {
      const monthday = parseInt(cfg.split(",")[0], 10);
      return monthday === date.getDate();
    }
    default:
      return false;
  }
}

/** 取指定日期会触发的任务，按配置里的时间排序。 */
export function tasksForDate(tasks: CalendarTask[], date: Date): CalendarTask[] {
  return tasks.filter((t) => taskOccursOn(t, date)).map((t) => ({
    ...t,
    time: extractTime(t),
  })).sort((a, b) => a.time.localeCompare(b.time));
}

/** 从触发配置里取 HH:MM，用于展示。 */
export function extractTime(task: CalendarTask): string {
  const cfg = task.triggerConfig.trim();
  if (task.triggerType === "datetime") {
    const m = cfg.match(/(\d{2}:\d{2})/);
    return m ? m[1] : "";
  }
  if (["daily", "weekly", "monthly"].includes(task.triggerType)) {
    const parts = cfg.split(",");
    return /^\d{2}:\d{2}$/.test(parts[parts.length - 1]) ? parts[parts.length - 1] : "";
  }
  return "";
}
