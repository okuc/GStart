import { describe, expect, it } from "vitest";
import { getDayInfo, dayBadge, isRestDay } from "../calendar";

describe("calendar 日期工具", () => {
  it("春节显示农历正月初一、生肖与节日", () => {
    const info = getDayInfo(new Date(2026, 1, 17)); // 2026-02-17
    expect(info.lunarMonth).toBe("正");
    expect(info.lunarDay).toBe("初一");
    expect(info.lunarFestival).toBe("春节");
    expect(info.ganZhiYear).toContain("马");
    expect(info.kind).toBe("holiday");
    expect(info.holidayName).toBe("春节");
  });

  it("调休上班日识别为 makeup 而非休息", () => {
    const info = getDayInfo(new Date(2026, 1, 14)); // 2026-02-14 周六上班
    expect(info.kind).toBe("makeup");
    expect(isRestDay(info)).toBe(false);
  });

  it("普通周末识别为休息日", () => {
    const info = getDayInfo(new Date(2026, 11, 12)); // 2026-12-12 周六，无节假日
    expect(info.kind).toBe("weekend");
    expect(isRestDay(info)).toBe(true);
  });

  it("普通工作日识别为 workday", () => {
    const info = getDayInfo(new Date(2026, 11, 14)); // 2026-12-14 周一
    expect(info.kind).toBe("workday");
    expect(isRestDay(info)).toBe(false);
  });

  it("2027 年调休数据同样生效", () => {
    const rest = getDayInfo(new Date(2027, 1, 5)); // 2027-02-05 除夕放假
    expect(rest.kind).toBe("holiday");
    const makeup = getDayInfo(new Date(2027, 0, 31)); // 2027-01-31 周日上班
    expect(makeup.kind).toBe("makeup");
  });

  it("节气可识别（清明）", () => {
    const info = getDayInfo(new Date(2026, 3, 5)); // 2026-04-05 清明
    expect(info.jieQi).toBe("清明");
    expect(dayBadge(info)).toBe("清明");
  });

  it("dayBadge 优先级：节气 > 农历节 > 农历日", () => {
    expect(dayBadge(getDayInfo(new Date(2026, 3, 5)))).toBe("清明");
    expect(dayBadge(getDayInfo(new Date(2026, 1, 17)))).toBe("春节");
    const plain = getDayInfo(new Date(2026, 11, 14));
    expect(dayBadge(plain)).toBe(plain.lunarDay);
  });

  it("库未覆盖年份回退为周末规则，不误报节假日", () => {
    const info = getDayInfo(new Date(2035, 5, 2)); // 2035 无数据表
    expect(["weekend", "workday"]).toContain(info.kind);
    expect(info.holidayName).toBe("");
  });
});
