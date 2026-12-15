import { describe, expect, it } from "vitest";
import { normalizeTasks, taskOccursOn, tasksForDate, extractTime, type CalendarTask } from "../taskCalendar";

const task = (triggerType: string, triggerConfig: string, overrides: Partial<CalendarTask> = {}): CalendarTask => ({
  id: "t1", name: "测试任务", taskType: "launch", triggerType, triggerConfig, enabled: true, time: "", ...overrides,
});

describe("taskCalendar 任务与日期映射", () => {
  it("normalizeTasks 过滤无效数据并剔除禁用任务", () => {
    const result = normalizeTasks([
      { id: "a", name: "A", triggerType: "daily", triggerConfig: "08:00", enabled: true },
      { id: "b", name: "B", enabled: false },
      { name: "无 id" },
      null,
    ]);
    expect(result.map((t) => t.id)).toEqual(["a"]);
  });

  it("datetime 只匹配具体日期", () => {
    const t = task("datetime", "2026-12-14 09:30:00");
    expect(taskOccursOn(t, new Date(2026, 11, 14))).toBe(true);
    expect(taskOccursOn(t, new Date(2026, 11, 15))).toBe(false);
    expect(extractTime(t)).toBe("09:30");
  });

  it("date 支持指定年月日与每年重复", () => {
    expect(taskOccursOn(task("date", "2026-12-14"), new Date(2026, 11, 14))).toBe(true);
    expect(taskOccursOn(task("date", "2026-12-14"), new Date(2027, 11, 14))).toBe(false);
    const yearly = task("date", "12-14");
    expect(taskOccursOn(yearly, new Date(2026, 11, 14))).toBe(true);
    expect(taskOccursOn(yearly, new Date(2027, 11, 14))).toBe(true);
  });

  it("weekly 的 0=周一 正确换算", () => {
    const monday = task("weekly", "0,08:00"); // 周一
    expect(taskOccursOn(monday, new Date(2026, 11, 14))).toBe(true); // 2026-12-14 是周一
    expect(taskOccursOn(monday, new Date(2026, 11, 13))).toBe(false); // 周日
    const sunday = task("weekly", "6,08:00"); // 周日
    expect(taskOccursOn(sunday, new Date(2026, 11, 13))).toBe(true);
  });

  it("monthly 匹配每月几号", () => {
    const t = task("monthly", "14,08:00");
    expect(taskOccursOn(t, new Date(2026, 11, 14))).toBe(true);
    expect(taskOccursOn(t, new Date(2027, 0, 14))).toBe(true);
    expect(taskOccursOn(t, new Date(2026, 11, 15))).toBe(false);
  });

  it("daily 每天触发，无固定日期类型不触发", () => {
    expect(taskOccursOn(task("daily", "08:00"), new Date(2026, 11, 14))).toBe(true);
    expect(taskOccursOn(task("periodic", "60"), new Date(2026, 11, 14))).toBe(false);
    expect(taskOccursOn(task("startup", "startup"), new Date(2026, 11, 14))).toBe(false);
    expect(taskOccursOn(task("network", ""), new Date(2026, 11, 14))).toBe(false);
  });

  it("tasksForDate 返回当天任务并带时间、按时间排序", () => {
    const tasks = [
      task("datetime", "2026-12-14 15:00:00", { id: "pm", name: "下午" }),
      task("daily", "08:00", { id: "am", name: "早上" }),
      task("daily", "10:00", { id: "noon", name: "上午" }),
    ];
    const result = tasksForDate(tasks, new Date(2026, 11, 14));
    expect(result.map((t) => t.name)).toEqual(["早上", "上午", "下午"]);
    expect(result[0].time).toBe("08:00");
  });
});
