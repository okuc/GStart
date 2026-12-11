import { useState, useEffect } from "react";
import { invoke } from "@tauri-apps/api/core";
import "./WeatherWidget.scss";
import Icon from "../common/Icon";

interface Props {
  onClose: () => void;
}

interface WeatherInfo {
  city: string;
  temp: string;
  condition: string;
  humidity: string;
  wind: string;
  icon: string;
}

const defaultWeather: WeatherInfo = {
  city: "本地",
  temp: "--",
  condition: "未知",
  humidity: "--",
  wind: "--",
  icon: "🌤️",
};

export default function WeatherWidget({ onClose }: Props) {
  const [weather, setWeather] = useState<WeatherInfo>(defaultWeather);
  const [loading, setLoading] = useState(false);
  const [city, setCity] = useState("");
  const [editCity, setEditCity] = useState(false);

  useEffect(() => {
    invoke<string | null>("get_config", { key: "weather_city" })
      .then((val) => {
        if (val) {
          setCity(val);
          fetchWeather(val);
        } else {
          setEditCity(true);
        }
      })
      .catch(() => setEditCity(true));
  }, []);

  const fetchWeather = async (cityName: string) => {
    setLoading(true);
    try {
      // Try wttr.in API
      const resp = await fetch(`https://wttr.in/${encodeURIComponent(cityName)}?format=j1`);
      const data = await resp.json();
      const current = data.current_condition?.[0];
      if (current) {
        const tempC = current.temp_C;
        const humidity = current.humidity;
        const desc = current.lang_zh?.[0]?.value || current.weatherDesc?.[0]?.value || "未知";
        const windSpeed = current.windspeedKmph;

        let icon = "🌤️";
        const code = parseInt(current.weatherCode);
        if (code <= 113) icon = "☀️";
        else if (code <= 119) icon = "⛅";
        else if (code <= 122) icon = "☁️";
        else if (code <= 143) icon = "🌫️";
        else if (code <= 182) icon = "🌧️";
        else if (code <= 200) icon = "⛈️";
        else if (code <= 230) icon = "🌨️";
        else if (code <= 260) icon = "❄️";
        else if (code <= 300) icon = "🌧️";
        else icon = "🌤️";

        setWeather({
          city: cityName,
          temp: `${tempC}°C`,
          condition: desc,
          humidity: `${humidity}%`,
          wind: `${windSpeed} km/h`,
          icon,
        });
      }
    } catch {
      setWeather({ ...defaultWeather, city: cityName });
    }
    setLoading(false);
  };

  const handleSaveCity = async () => {
    if (!city.trim()) return;
    try {
      await invoke("set_config", { key: "weather_city", value: city.trim() });
      setEditCity(false);
      fetchWeather(city.trim());
    } catch {}
  };

  return (
    <div className="weather-overlay" onClick={onClose}>
      <div className="weather-widget" onClick={(e) => e.stopPropagation()}>
        <div className="weather-header">
          <h3>天气</h3>
          <button className="close-btn" aria-label="关闭" onClick={onClose}><Icon name="x" size={13} /></button>
        </div>
        {editCity ? (
          <div className="weather-city-input">
            <input
              type="text"
              value={city}
              onChange={(e) => setCity(e.target.value)}
              onKeyDown={(e) => e.key === "Enter" && handleSaveCity()}
              placeholder="输入城市名称..."
              autoFocus
            />
            <button onClick={handleSaveCity}>确定</button>
          </div>
        ) : (
          <div className="weather-body">
            {loading ? (
              <div className="weather-loading">加载中...</div>
            ) : (
              <>
                <div className="weather-main">
                  <span className="weather-icon">{weather.icon}</span>
                  <div className="weather-temp">
                    <div className="temp-value">{weather.temp}</div>
                    <div className="temp-city">{weather.city}</div>
                  </div>
                </div>
                <div className="weather-condition">{weather.condition}</div>
                <div className="weather-details">
                  <div className="weather-detail">湿度: {weather.humidity}</div>
                  <div className="weather-detail">风速: {weather.wind}</div>
                </div>
                <button className="weather-change-city" onClick={() => setEditCity(true)}>
                  切换城市
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
