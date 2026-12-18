import { today, link } from "./dom.js";
import { api } from "./account.js";

export async function weather(date, target) {
  const offset = (Date.parse(date)-Date.parse(today))/86400000;
  if (offset < 0 || offset >= 16) {
    target.textContent = "Дата вне доступного периода прогноза (16 дней).";
    return;
  }
  target.textContent = "Загружаем прогноз…";
  try {
    const {daily} = await loadForecast(date);
    const min = daily?.temperature_2m_min?.[0];
    const max = daily?.temperature_2m_max?.[0];
    if (daily?.time?.[0] !== date || !Number.isFinite(min) || !Number.isFinite(max)) {
      target.textContent = "На эту дату прогноз пока недоступен.";
      return;
    }
    target.textContent = "Температура от " + min + " до " + max + " °C. ";
    target.append(link("Open-Meteo","https://open-meteo.com/"));
  } catch {
    target.textContent = "Не удалось получить прогноз. Попробуйте позже.";
  }
}

async function loadForecast(date) {
  try {
    const forecast = await api("weather/" + date, {signal: AbortSignal.timeout(8000)});
    if (forecast?.daily) return forecast;
  } catch {
    // Если сервер недоступен, пробуем исходный запрос к Open-Meteo из браузера.
  }
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.search = new URLSearchParams({
    latitude: "59.94", longitude: "30.31", timezone: "Europe/Moscow",
    daily: "temperature_2m_min,temperature_2m_max", start_date: date, end_date: date,
  });
  return api(url, {signal: AbortSignal.timeout(6000)});
}
