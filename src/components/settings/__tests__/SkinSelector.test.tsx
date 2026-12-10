import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import SkinSelector from "../SkinSelector";
import { useSkinStore, Skin } from "../../../stores/skinStore";
import { invoke } from "@tauri-apps/api/core";

const packColors: Skin["colors"] = {
  titlebarStart: "#123456", titlebarEnd: "#102030", titlebarText: "#ffffff",
  background: "#ffffff", backgroundSecondary: "#f5f7fa", text: "#333333",
  textSecondary: "#666666", border: "#e0e0e0", accent: "#123456",
  hover: "#e8f0fe", selected: "#d0e0f5", scrollbar: "#f0f0f0",
  scrollbarThumb: "#c0c0c0", tabActive: "#123456", tabInactive: "#888888",
  groupHeader: "#f0f4f8", shortcutHover: "#e8f0fe", menuBg: "#ffffff",
  menuHover: "#e8f0fe",
};

describe("SkinSelector", () => {
  const onClose = vi.fn();

  beforeEach(() => {
    onClose.mockClear();
    vi.mocked(invoke).mockResolvedValue(null);
    // 清掉可能残留的皮肤包条目
    useSkinStore.setState((s) => ({
      currentSkinId: "classic-blue",
      skins: s.skins.filter((skin) => skin.source !== "pack"),
    }));
  });

  it("显示标题", () => {
    render(<SkinSelector onClose={onClose} />);
    expect(screen.getByText("皮肤管理")).toBeInTheDocument();
  });

  it("显示所有内置皮肤", () => {
    render(<SkinSelector onClose={onClose} />);
    expect(screen.getByText("经典蓝")).toBeInTheDocument();
    expect(screen.getByText("暗黑")).toBeInTheDocument();
    expect(screen.getByText("护眼绿")).toBeInTheDocument();
    expect(screen.getByText("樱花粉")).toBeInTheDocument();
    expect(screen.getByText("优雅紫")).toBeInTheDocument();
  });

  it("当前皮肤高亮", () => {
    render(<SkinSelector onClose={onClose} />);
    const activeItem = document.querySelector(".skin-item.active");
    expect(activeItem).toBeTruthy();
    expect(activeItem).toHaveTextContent("经典蓝");
  });

  it("点击切换皮肤", () => {
    render(<SkinSelector onClose={onClose} />);
    fireEvent.click(screen.getByText("暗黑"));
    expect(useSkinStore.getState().currentSkinId).toBe("dark");
  });

  it("关闭按钮调用onClose", () => {
    render(<SkinSelector onClose={onClose} />);
    fireEvent.click(screen.getByText("✕"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("点击遮罩层关闭", () => {
    render(<SkinSelector onClose={onClose} />);
    fireEvent.mouseDown(document.querySelector(".skin-selector-overlay")!);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("点击内容区不关闭", () => {
    render(<SkinSelector onClose={onClose} />);
    fireEvent.click(document.querySelector(".skin-selector")!);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("显示皮肤预览色块", () => {
    render(<SkinSelector onClose={onClose} />);
    const previews = document.querySelectorAll(".skin-preview");
    expect(previews.length).toBe(6); // 5 builtin + 1 custom
  });

  it("展示导入/导出/链接安装三个入口", () => {
    render(<SkinSelector onClose={onClose} />);
    expect(screen.getByText("导入皮肤包…")).toBeInTheDocument();
    expect(screen.getByText("从链接安装…")).toBeInTheDocument();
    expect(screen.getByText("导出当前皮肤…")).toBeInTheDocument();
  });

  it("渲染已安装的皮肤包并可切换", () => {
    useSkinStore.setState((s) => ({
      skins: [
        ...s.skins,
        { id: "pack:ocean", name: "海洋蓝", source: "pack", packId: "ocean", colors: packColors },
      ],
    }));
    render(<SkinSelector onClose={onClose} />);
    expect(screen.getByText("海洋蓝")).toBeInTheDocument();
    fireEvent.click(screen.getByText("海洋蓝"));
    expect(useSkinStore.getState().currentSkinId).toBe("pack:ocean");
  });

  it("从链接安装成功后应用该皮肤", async () => {
    const promptSpy = vi.spyOn(window, "prompt").mockReturnValue("https://example.com/ocean.json");
    vi.mocked(invoke).mockImplementation(async (cmd: string) => {
      if (cmd === "download_skin_pack") return { id: "ocean", name: "海洋蓝", colors: packColors, path: "x" };
      if (cmd === "list_skin_packs") {
        return [{ id: "ocean", name: "海洋蓝", colors: packColors, path: "x" }];
      }
      return null;
    });

    render(<SkinSelector onClose={onClose} />);
    fireEvent.click(screen.getByText("从链接安装…"));

    await waitFor(() => {
      expect(screen.getByText(/已安装「海洋蓝」并应用/)).toBeInTheDocument();
    });
    expect(useSkinStore.getState().currentSkinId).toBe("pack:ocean");
    promptSpy.mockRestore();
  });

  it("删除皮肤包时从列表移除", async () => {
    useSkinStore.setState((s) => ({
      currentSkinId: "pack:ocean",
      skins: [
        ...s.skins,
        { id: "pack:ocean", name: "海洋蓝", source: "pack", packId: "ocean", colors: packColors },
      ],
    }));
    const confirmSpy = vi.spyOn(window, "confirm").mockReturnValue(true);
    vi.mocked(invoke).mockResolvedValue(null as never);

    render(<SkinSelector onClose={onClose} />);
    const removeBtn = document.querySelector(".skin-remove")!;
    fireEvent.click(removeBtn);

    await waitFor(() => {
      expect(useSkinStore.getState().skins.some((s) => s.packId === "ocean")).toBe(false);
    });
    // 删掉当前皮肤后回落到内置皮肤
    expect(useSkinStore.getState().currentSkinId).toBe("classic-blue");
    confirmSpy.mockRestore();
  });
});
