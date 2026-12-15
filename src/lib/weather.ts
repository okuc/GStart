/** 天气数据解析与缓存工具。wttr.in 的 j1 JSON 结构解析，供插件使用。 */

export interface WeatherInfo {
  city: string;
  temp: string;
  condition: string;
  humidity: string;
  wind: string;
  icon: string;
}

export interface ForecastDay {
  date: string;
  minC: string;
  maxC: string;
  icon: string;
}

export interface WeatherSnapshot {
  current: WeatherInfo;
  forecast: ForecastDay[];
  fetchedAt: number;
}

/** wttr.in weatherCode → 图标。0-9 未被国内通用码表覆盖时回退云。 */
export function iconForCode(code: number): string {
  if (code <= 113) return "☀️";
  if (code <= 119) return "⛅";
  if (code <= 122) return "☁️";
  if (code <= 143) return "🌫️";
  if (code <= 182) return "🌧️";
  if (code <= 200) return "⛈️";
  if (code <= 230) return "🌨️";
  if (code <= 260) return "❄️";
  if (code <= 300) return "🌧️";
  return "🌤️";
}

/** 从 wttr.in j1 响应解析出当前天气与未来 3 天预报。失败返回 null。 */
export function parseWeather(data: unknown, city: string): WeatherSnapshot | null {
  if (!data || typeof data !== "object") return null;
  const root = data as Record<string, unknown>;
  const current = Array.isArray(root.current_condition) ? root.current_condition[0] : null;
  if (!current || typeof current !== "object") return null;
  const c = current as Record<string, unknown>;

  const desc = (Array.isArray(c.lang_zh) && c.lang_zh[0]?.value) ||
    (Array.isArray(c.weatherDesc) && c.weatherDesc[0]?.value) || "未知";
  const icon = iconForCode(parseInt(String(c.weatherCode ?? ""), 10));

  const currentInfo: WeatherInfo = {
    city,
    temp: `${c.temp_C ?? "--"}°C`,
    condition: String(desc),
    humidity: `${c.humidity ?? "--"}%`,
    wind: `${c.windspeedKmph ?? "--"} km/h`,
    icon,
  };

  const forecast: ForecastDay[] = Array.isArray(root.weather)
    ? root.weather.slice(0, 3).map((d: unknown) => {
        const day = d as Record<string, unknown>;
        const hourly = Array.isArray(day.hourly) ? day.hourly : [];
        const mid = hourly[Math.floor(hourly.length / 2)] as Record<string, unknown> | undefined;
        return {
          date: String(day.date ?? ""),
          minC: String(day.mintempC ?? "--"),
          maxC: String(day.maxtempC ?? "--"),
          icon: iconForCode(parseInt(String(mid?.weatherCode ?? ""), 10)),
        };
      })
    : [];

  return { current: currentInfo, forecast, fetchedAt: Date.now() };
}

const CACHE_PREFIX = "gstart_weather_cache_";

export function readCache(city: string): WeatherSnapshot | null {
  try {
    const raw = localStorage.getItem(CACHE_PREFIX + city);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WeatherSnapshot;
    return parsed?.current && parsed.current.city === city ? parsed : null;
  } catch {
    return null;
  }
}

export function writeCache(snapshot: WeatherSnapshot): void {
  try {
    localStorage.setItem(CACHE_PREFIX + snapshot.current.city, JSON.stringify(snapshot));
  } catch {}
}

/** 城市列表：兼容旧的单个 weather_city 配置。 */
export function parseCities(raw: unknown): string[] {
  if (typeof raw === "string") {
    const trimmed = raw.trim();
    if (!trimmed) return [];
    if (trimmed.startsWith("[")) {
      try {
        const parsed = JSON.parse(trimmed);
        if (Array.isArray(parsed)) return Array.from(new Set(parsed.map(String).filter(Boolean))).slice(0, 8);
      } catch {}
    }
    return [trimmed];
  }
  if (Array.isArray(raw)) return Array.from(new Set(raw.map(String).filter(Boolean))).slice(0, 8);
  return [];
}
