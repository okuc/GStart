import { describe, expect, it } from "vitest";
import { normalizeItems, searchItems, formatTime } from "../collector";

describe("collector 数据与搜索", () => {
  it("迁移旧的字符串数组，保留文本", () => {
    const items = normalizeItems(["第一条", "第二条"]);
    expect(items.map((i) => i.text)).toEqual(["第一条", "第二条"]);
    expect(items.every((i) => typeof i.createdAt === "number")).toBe(true);
  });

  it("读取新结构对象数组", () => {
    const items = normalizeItems([{ id: "a", text: "内容", createdAt: 1000 }]);
    expect(items[0]).toMatchObject({ id: "a", text: "内容", createdAt: 1000 });
  });

  it("过滤无效条目", () => {
    expect(normalizeItems([null, 42, { text: "" }, "有效"].map((x) => x))).toHaveLength(1);
  });

  it("搜索不区分大小写且匹配子串", () => {
    const items = normalizeItems(["Hello World", "中文内容", "HELLO  again"]);
    expect(searchItems(items, "hello").map((i) => i.text)).toEqual(["Hello World", "HELLO  again"]);
    expect(searchItems(items, "中文").map((i) => i.text)).toEqual(["中文内容"]);
    expect(searchItems(items, "  ")).toHaveLength(3);
  });

  it("相对时间显示", () => {
    const now = 1_000_000_000_000;
    expect(formatTime(now, now)).toBe("刚刚");
    expect(formatTime(now - 5 * 60_000, now)).toBe("5 分钟前");
    expect(formatTime(now - 3 * 3_600_000, now)).toBe("3 小时前");
    expect(formatTime(now - 2 * 86_400_000, now)).toBe("2 天前");
  });
});
