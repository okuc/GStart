import { describe, expect, it, beforeEach } from "vitest";
import { parseWeather, iconForCode, parseCities, readCache, writeCache } from "../weather";

const sample = {
  current_condition: [{
    temp_C: "26", humidity: "61", windspeedKmph: "12",
    weatherCode: "113", lang_zh: [{ value: "晴" }], weatherDesc: [{ value: "Sunny" }],
  }],
  weather: [
    { date: "2026-12-14", mintempC: "18", maxtempC: "28", hourly: [{ weatherCode: "113" }] },
    { date: "2026-12-15", mintempC: "17", maxtempC: "26", hourly: [{ weatherCode: "176" }] },
  ],
};

describe("weather 工具", () => {
  beforeEach(() => localStorage.clear());

  it("解析当前天气与中文描述", () => {
    const snap = parseWeather(sample, "北京")!;
    expect(snap.current.city).toBe("北京");
    expect(snap.current.temp).toBe("26°C");
    expect(snap.current.condition).toBe("晴");
    expect(snap.current.icon).toBe("☀️");
  });

  it("解析未来预报", () => {
    const snap = parseWeather(sample, "北京")!;
    expect(snap.forecast.length).toBe(2);
    expect(snap.forecast[0].maxC).toBe("28");
    expect(snap.forecast[1].icon).toBe("🌧️");
  });

  it("无效数据返回 null", () => {
    expect(parseWeather(null, "x")).toBeNull();
    expect(parseWeather({}, "x")).toBeNull();
  });

  it("天气码映射正确", () => {
    expect(iconForCode(113)).toBe("☀️");
    expect(iconForCode(230)).toBe("🌨️");
    expect(iconForCode(260)).toBe("❄️");
  });

  it("缓存写入读取与城市隔离", () => {
    const snap = parseWeather(sample, "北京")!;
    writeCache(snap);
    expect(readCache("北京")?.current.temp).toBe("26°C");
    expect(readCache("上海")).toBeNull();
  });

  it("损坏缓存安全返回 null", () => {
    localStorage.setItem("gstart_weather_cache_北京", "not-json");
    expect(readCache("北京")).toBeNull();
  });

  it("城市列表解析：兼容单城市字符串与 JSON 数组并去重", () => {
    expect(parseCities("北京")).toEqual(["北京"]);
    expect(parseCities('["北京","上海","北京"]')).toEqual(["北京", "上海"]);
    expect(parseCities(["北京", "广州"])).toEqual(["北京", "广州"]);
    expect(parseCities(null)).toEqual([]);
  });
});
