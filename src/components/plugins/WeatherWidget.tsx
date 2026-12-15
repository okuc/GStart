import { useState, useEffect, useRef } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./WeatherWidget.scss";
import Icon from "../common/Icon";
import {
  parseWeather, readCache, writeCache, parseCities,
  type WeatherSnapshot,
} from "../../lib/weather";

interface Props {
  onClose: () => void;
}

export default function WeatherWidget({ onClose }: Props) {
  const [cities, setCities] = useState<string[]>([]);
  const [activeCity, setActiveCity] = useState("");
  const [snapshot, setSnapshot] = useState<WeatherSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [offline, setOffline] = useState(false);
  const [editCity, setEditCity] = useState(false);
  const [cityInput, setCityInput] = useState("");
  const activeRef = useRef("");
  activeRef.current = activeCity;

  useEffect(() => {
    (async () => {
      let list: string[] = [];
      try {
        const citiesRaw = await invoke<string | null>("get_config", { key: "weather_cities" });
        list = parseCities(citiesRaw);
        if (list.length === 0) {
          const single = await invoke<string | null>("get_config", { key: "weather_city" });
          list = parseCities(single);
        }
      } catch {}
      setCities(list);
      if (list.length > 0) {
        setActiveCity(list[0]);
        loadWeather(list[0]);
      } else {
        setEditCity(true);
      }
    })();
  }, []);

  const loadWeather = async (city: string) => {
    const cached = readCache(city);
    if (cached) setSnapshot(cached);
    setLoading(true);
    try {
      const resp = await fetch(`https://wttr.in/${encodeURIComponent(city)}?format=j1`);
      const data = await resp.json();
      const parsed = parseWeather(data, city);
      if (parsed) {
        setSnapshot(parsed);
        writeCache(parsed);
        setOffline(false);
        return;
      }
      throw new Error("invalid data");
    } catch {
      // 网络失败：保留缓存并标记离线，绝不把界面清空成 "--"
      if (!cached) {
        setSnapshot(null);
      }
      setOffline(true);
    } finally {
      setLoading(false);
    }
  };

  const switchCity = (city: string) => {
    if (city === activeRef.current) return;
    setActiveCity(city);
    setOffline(false);
    setSnapshot(readCache(city));
    loadWeather(city);
  };

  const persistCities = async (list: string[]) => {
    setCities(list);
    try {
      await invoke("set_config", { key: "weather_cities", value: JSON.stringify(list) });
    } catch {}
  };

  const handleAddCity = async () => {
    const name = cityInput.trim();
    if (!name || cities.includes(name)) { setEditCity(false); return; }
    const list = [...cities, name].slice(0, 8);
    await persistCities(list);
    setCityInput("");
    setEditCity(false);
    switchCity(name);
  };

  const handleRemoveCity = async (city: string) => {
    const list = cities.filter((c) => c !== city);
    await persistCities(list);
    if (city === activeCity) {
      if (list.length > 0) switchCity(list[0]);
      else { setActiveCity(""); setSnapshot(null); setEditCity(true); }
    }
  };

  const current = snapshot?.current;
  const forecast = snapshot?.forecast || [];

  return (
    <div className="weather-overlay" onClick={onClose}>
      <div className="weather-widget" onClick={(e) => e.stopPropagation()}>
        <div className="weather-header">
          <h3>天气</h3>
          <button className="close-btn" aria-label="关闭" onClick={onClose}><Icon name="x" size={13} /></button>
        </div>

        {cities.length > 0 && (
          <div className="weather-city-tabs">
            {cities.map((city) => (
              <span
                key={city}
                className={`city-chip ${city === activeCity ? "active" : ""}`}
                onClick={() => switchCity(city)}
              >
                {city}
                <button
                  className="city-remove"
                  title={`移除 ${city}`}
                  onClick={(e) => { e.stopPropagation(); handleRemoveCity(city); }}
                ><Icon name="x" size={9} /></button>
              </span>
            ))}
            <button className="city-add" title="添加城市" onClick={() => { setCityInput(""); setEditCity(true); }}><Icon name="plus" size={11} /></button>
          </div>
        )}

        {editCity ? (
          <div className="weather-city-input">
            <input
              type="text"
              value={cityInput}
              onChange={(e) => setCityInput(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleAddCity()}
              placeholder="输入城市名称..."
              autoFocus
            />
            <button onClick={handleAddCity}>确定</button>
            {cities.length > 0 && <button className="cancel" onClick={() => setEditCity(false)}>取消</button>}
          </div>
        ) : (
          <div className="weather-body">
            {loading && !current ? (
              <div className="weather-loading">加载中...</div>
            ) : !current ? (
              <div className="weather-loading">暂无天气数据</div>
            ) : (
              <>
                <div className="weather-main">
                  <span className="weather-icon">{current.icon}</span>
                  <div className="weather-temp">
                    <div className="temp-value">{current.temp}</div>
                    <div className="temp-city">{current.city}</div>
                  </div>
                </div>
                <div className="weather-condition">{current.condition}</div>
                <div className="weather-details">
                  <div className="weather-detail">湿度: {current.humidity}</div>
                  <div className="weather-detail">风速: {current.wind}</div>
                </div>
                {offline && <div className="weather-offline">网络不可用，显示缓存数据</div>}
                {forecast.length > 0 && (
                  <div className="weather-forecast">
                    {forecast.map((day) => (
                      <div key={day.date} className="forecast-day">
                        <span className="forecast-date">{day.date.slice(5)}</span>
                        <span className="forecast-icon">{day.icon}</span>
                        <span className="forecast-temp">{day.minC}° / {day.maxC}°</span>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
