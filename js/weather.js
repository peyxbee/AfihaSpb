import { today, link } from "./dom.js";
import { api } from "./account.js?v=forecast-2";

export async function weather(date, target) {
  const offset = (Date.parse(date)-Date.parse(today))/86400000;
  if (offset < 0 || offset >= 16) {
    target.textContent = "Дата вне доступного периода прогноза (16 дней).";
    return;
  }
  target.textContent = "Загружаем прогноз…";
  try {
    const {daily, source} = await loadForecast(date);
    const min = daily?.temperature_2m_min?.[0];
    const max = daily?.temperature_2m_max?.[0];
    if (daily?.time?.[0] !== date || !Number.isFinite(min) || !Number.isFinite(max)) {
      target.textContent = "На эту дату прогноз пока недоступен.";
      return;
    }
    target.textContent = "Температура от " + min + " до " + max + " °C. ";
    target.append(source === "MET Norway"
      ? link("MET Norway", "https://www.met.no/")
      : link("Open-Meteo", "https://open-meteo.com/"));
  } catch {
    target.textContent = "Не удалось получить прогноз. Попробуйте позже.";
  }
}

async function loadForecast(date) {
  let forecast;
  try {
    forecast = await api("weather/" + date, {signal: AbortSignal.timeout(12000)});
    if (Number.isFinite(forecast?.daily?.temperature_2m_min?.[0])
        && Number.isFinite(forecast?.daily?.temperature_2m_max?.[0])) return forecast;
  } catch {
    // Если сервер недоступен, пробуем исходный запрос к Open-Meteo из браузера.
  }
  const url = new URL("https://api.open-meteo.com/v1/forecast");
  url.search = new URLSearchParams({
    latitude: "59.94", longitude: "30.31", timezone: "Europe/Moscow",
    daily: "temperature_2m_min,temperature_2m_max", start_date: date, end_date: date,
  });
  try {
    return await api(url, {signal: AbortSignal.timeout(6000)});
  } catch (error) {
    if (forecast?.daily) return forecast;
    throw error;
  }
}
