import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import AddShortcutDialog from "../AddShortcutDialog";

const addShortcut = vi.fn().mockResolvedValue(undefined);

vi.mock("../../../stores/shortcutStore", () => ({
  useShortcutStore: (selector?: (s: any) => any) => {
    const state = { addShortcut };
    return selector ? selector(state) : state;
  },
}));

describe("AddShortcutDialog 新建条目", () => {
  beforeEach(() => {
    addShortcut.mockClear();
  });

  const fill = (name: string, target: string) => {
    const textboxes = screen.getAllByRole("textbox");
    fireEvent.change(textboxes[0], { target: { value: name } });
    fireEvent.change(screen.getByPlaceholderText(/程序路径 \/ 网址/), { target: { value: target } });
  };

  it("粘贴网址自动识别为网址类型，并落到指定分组", async () => {
    const onAdded = vi.fn();
    const onClose = vi.fn();
    render(<AddShortcutDialog groupId="grp-new" onAdded={onAdded} onClose={onClose} />);

    expect(screen.getByText("添加快捷方式")).toBeInTheDocument();
    expect(screen.getByText("添加")).toBeInTheDocument();

    fill("示例站点", "www.example.com");
    await waitFor(() => {
      expect(screen.getAllByRole("combobox")[0]).toHaveValue("url");
    });

    fireEvent.click(screen.getByText("添加"));
    await waitFor(() => expect(addShortcut).toHaveBeenCalledTimes(1));
    expect(addShortcut.mock.calls[0][0]).toMatchObject({
      name: "示例站点",
      target: "www.example.com",
      shortcutType: "url",
      groupId: "grp-new",
      runType: "normal",
    });
    expect(onAdded).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("手动选过类型后粘贴网址不再被自动覆盖", async () => {
    render(<AddShortcutDialog groupId="grp-new" onClose={vi.fn()} />);
    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "file" } });
    fireEvent.change(screen.getByPlaceholderText(/程序路径 \/ 网址/), {
      target: { value: "https://example.com/a.zip" },
    });
    await waitFor(() => {
      expect(screen.getAllByRole("combobox")[0]).toHaveValue("file");
    });
  });

  it("名称或目标为空时不提交", () => {
    render(<AddShortcutDialog groupId="grp-new" onClose={vi.fn()} />);
    const addBtn = screen.getByText("添加");
    expect(addBtn).toBeDisabled();
    fill("仅有名称", "");
    expect(addBtn).toBeDisabled();
    expect(addShortcut).not.toHaveBeenCalled();
  });
});
