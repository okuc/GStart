import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { invoke } from "@tauri-apps/api/core";
import WeatherWidget from "../WeatherWidget";

const sampleWeather = {
  current_condition: [{ temp_C: "25", humidity: "60", windspeedKmph: "10", weatherCode: "113", lang_zh: [{ value: "晴" }] }],
  weather: [{ date: "2026-12-14", mintempC: "18", maxtempC: "28", hourly: [{ weatherCode: "113" }] }],
};

describe("WeatherWidget", () => {
  const onClose = vi.fn();

  beforeEach(() => {
    localStorage.clear();
    onClose.mockClear();
    vi.mocked(invoke).mockReset();
    vi.mocked(invoke).mockResolvedValue(null);
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ json: async () => sampleWeather }));
  });

  async function renderWidget() {
    await act(async () => { render(<WeatherWidget onClose={onClose} />); });
  }

  it("渲染标题与关闭按钮", async () => {
    await renderWidget();
    expect(screen.getByText("天气")).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("关闭"));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("从配置加载城市并显示天气与预报", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) =>
      cmd === "get_config" ? "北京" : null
    );
    await renderWidget();
    await waitFor(() => {
      expect(screen.getByText("25°C")).toBeInTheDocument();
      expect(screen.getByText("晴")).toBeInTheDocument();
    });
    expect(document.querySelector(".weather-forecast")?.textContent).toContain("28");
  });

  it("网络失败时使用缓存并提示离线", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) =>
      cmd === "get_config" ? "北京" : null
    );
    localStorage.setItem("gstart_weather_cache_北京", JSON.stringify({
      current: { city: "北京", temp: "20°C", condition: "晴", humidity: "50%", wind: "5 km/h", icon: "☀️" },
      forecast: [], fetchedAt: Date.now(),
    }));
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    await renderWidget();
    await waitFor(() => {
      expect(screen.getByText("20°C")).toBeInTheDocument();
      expect(screen.getByText(/网络不可用/)).toBeInTheDocument();
    });
  });

  it("多城市 tab 加载与切换", async () => {
    vi.mocked(invoke).mockImplementation(async (cmd: string) =>
      cmd === "get_config" ? JSON.stringify(["北京", "上海"]) : null
    );
    await renderWidget();
    await waitFor(() => {
      expect(document.querySelectorAll(".city-chip").length).toBe(2);
    });
    const shanghai = Array.from(document.querySelectorAll(".city-chip")).find((el) => el.textContent?.includes("上海"));
    await act(async () => { fireEvent.click(shanghai!); });
    await waitFor(() => {
      expect(document.querySelector(".temp-city")?.textContent).toBe("上海");
    });
  });
});
