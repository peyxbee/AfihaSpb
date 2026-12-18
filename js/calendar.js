import { $, today, iso, displayDate, element } from "./dom.js";
import { buildCalendar } from "./calendar-data.js";

export function calendar(events, cards) {
  const { calendar: daysWithEvents } = buildCalendar(events);
  const eventsByDate = new Map(daysWithEvents.map(day => [day.date, day.events]));
  let selected = today;
  // Границы месяцев вычисляем в UTC по календарной дате Петербурга.
  let month = new Date(today.slice(0,7) + "-01");
  function draw() {
    $("#month").textContent = month.toLocaleDateString("ru-RU",{month:"long",year:"numeric",timeZone:"UTC"});
    const days = $("#days");
    days.replaceChildren();
    for (const name of ["Пн","Вт","Ср","Чт","Пт","Сб","Вс"]) days.append(element("strong",name));
    for (let i=0; i<(month.getUTCDay()+6)%7; i++) days.append(element("span"));
    const date = new Date(month);
    while (date.getUTCMonth() === month.getUTCMonth()) {
      const key = iso(date);
      const count = eventsByDate.get(key)?.length ?? 0;
      const button = element("button",String(date.getUTCDate()));
      if (count) button.append(element("small","● " + count));
      button.setAttribute("aria-label",displayDate(key) + ", мероприятий: " + count);
      button.setAttribute("aria-pressed",String(selected === key));
      if (key === today) button.setAttribute("aria-current","date");
      button.onclick = () => { selected = key; draw(); days.querySelector('[aria-pressed="true"]').focus(); };
      days.append(button);
      date.setUTCDate(date.getUTCDate()+1);
    }
    $("#selected").textContent = displayDate(selected);
    cards($("#daily"),eventsByDate.get(selected) ?? [],"На этот день мероприятий нет.");
  }
  function move(step) { month.setUTCMonth(month.getUTCMonth()+step); selected = iso(month); draw(); }
  $("#prev").onclick = () => move(-1);
  $("#next").onclick = () => move(1);
  draw();
}
