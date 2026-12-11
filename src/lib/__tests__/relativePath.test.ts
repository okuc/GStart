import { describe, expect, it } from "vitest";
import { isRelativeTarget, resolveRelativePath } from "../relativePath";

describe("relativePath", () => {
  const base = "D:\\VStart";

  it("解析 ./ 开头的相对目标", () => {
    expect(resolveRelativePath("./soft/QQ.exe", base)).toBe("D:\\VStart\\soft\\QQ.exe");
    expect(resolveRelativePath("./soft\\QQ.exe", "D:\\VStart\\")).toBe("D:\\VStart\\soft\\QQ.exe");
    expect(resolveRelativePath("./", base)).toBe("D:\\VStart");
  });

  it("绝对路径 / URL / 系统命令原样返回", () => {
    expect(resolveRelativePath("C:\\Windows\\notepad.exe", base)).toBe("C:\\Windows\\notepad.exe");
    expect(resolveRelativePath("https://example.com", base)).toBe("https://example.com");
    expect(resolveRelativePath("notepad.exe", base)).toBe("notepad.exe");
  });

  it("基准目录为空时保留相对值", () => {
    expect(resolveRelativePath("./soft/QQ.exe", "")).toBe("./soft/QQ.exe");
  });

  it("识别相对目标", () => {
    expect(isRelativeTarget("./a")).toBe(true);
    expect(isRelativeTarget("  ./a")).toBe(true);
    expect(isRelativeTarget("D:\\a")).toBe(false);
  });
});
