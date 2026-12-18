// Входные даты YYYY-MM-DD и время HH:MM. Равное время сохраняет порядок входа.
export function buildCalendar(events) {
  const calendar = [];
  const freeDays = [];
  if (!events.length) return { calendar, freeDays };

  const minutes = Array.from({length: 1440}, () => []);
  const byDate = new Map();
  let first = events[0].date;
  let last = first;
  for (const event of events) {
    const [hour, minute] = event.time.split(":").map(Number);
    minutes[hour * 60 + minute].push(event);
    if (!byDate.has(event.date)) byDate.set(event.date, []);
    if (event.date < first) first = event.date;
    if (event.date > last) last = event.date;
  }

  // Достаточно одного прохода по минутам суток для сортировки всех дней.
  for (const bucket of minutes) {
    for (const event of bucket) byDate.get(event.date).push(event);
  }

  const day = new Date(first);
  for (let date = first; date <= last; date = day.toISOString().slice(0, 10)) {
    if (byDate.has(date)) calendar.push({date, events: byDate.get(date)});
    else freeDays.push(date);
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return { calendar, freeDays };
}
