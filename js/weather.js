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
    const url = new URL("https://api.open-meteo.com/v1/forecast");
    url.search = new URLSearchParams({latitude:"59.94",longitude:"30.31",timezone:"Europe/Moscow",
      daily:"temperature_2m_min,temperature_2m_max",start_date:date,end_date:date});
    const {daily} = await api(url, {signal: AbortSignal.timeout(12000)});
    const min = daily.temperature_2m_min[0], max = daily.temperature_2m_max[0];
    if (daily.time[0] !== date || !Number.isFinite(min) || !Number.isFinite(max)) throw Error();
    target.textContent = "Температура от " + min + " до " + max + " °C. ";
    target.append(link("Open-Meteo","https://open-meteo.com/"));
  } catch { target.textContent = "Не удалось получить прогноз. Попробуйте позже."; }
}
