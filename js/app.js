import { account, api, favoriteButton } from "./account.js";
const $ = selector => document.querySelector(selector);
const root = new URL("../", import.meta.url);
const today = new Intl.DateTimeFormat("sv-SE", {timeZone:"Europe/Moscow"}).format(new Date());
const iso = date => date.toISOString().slice(0, 10);
const displayDate = date => new Date(date).toLocaleDateString("ru-RU", {dateStyle:"long",timeZone:"UTC"});
function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}
function photo(event, className) {
  const img = element("img", "", className);
  img.src = new URL(event.image, root);
  img.alt = event.alt;
  return img;
}
function link(text, path, className) {
  const a = element("a", text, className);
  a.href = new URL(path, root);
  return a;
}
function cards(target, events, empty = "Мероприятий не найдено.") {
  target.replaceChildren();
  if (!events.length) target.append(element("p", empty));
  for (const event of events) {
    const card = element("article", "", "event-card");
    const body = element("div", "", "event-card__content");
    const title = element("h2", "", "event-card__title");
    title.append(link(event.title, "events/" + event.slug + ".html"));
    const info = element("div", "", "event-card__details");
    info.append(element("span", displayDate(event.date) + " · " + event.time), element("span", event.venue));
    body.append(title, info, element("p", event.terms, "event-card__price"));
    card.append(photo(event, "event-card__image"), body);
    target.append(card);
  }
}
function validate(form) {
  let first;
  for (const input of form.querySelectorAll("input,select,textarea")) {
    const errorId = input.id + "-error";
    let error = document.getElementById(errorId);
    if (!error) {
      error = element("small");
      error.id = errorId;
      input.after(error);
      input.setAttribute("aria-describedby", errorId);
    }
    input.setCustomValidity(input.required && !input.value.trim() ? "Заполните поле." : "");
    error.textContent = input.validationMessage;
    input.setAttribute("aria-invalid", String(!input.validity.valid));
    if (!input.validity.valid && !first) first = input;
  }
  first?.focus();
  return !first;
}
function filters(events) {
  const form = $("#filters");
  for (const key of ["category","venue"]) {
    for (const value of new Set(events.map(e => e[key]))) form.elements[key].add(new Option(value,value));
  }
  function update() {
    if (!validate(form)) return;
    const f = Object.fromEntries(new FormData(form));
    const matches = events.filter(e => e.title.toLowerCase().includes(f.query.trim().toLowerCase())
      && (!f.category || e.category === f.category) && (!f.venue || e.venue === f.venue)
      && (!f.date || e.date === f.date));
    const order = {date:(a,b)=>(a.date+a.time).localeCompare(b.date+b.time),
      title:(a,b)=>a.title.localeCompare(b.title,"ru"),asc:(a,b)=>a.price-b.price,desc:(a,b)=>b.price-a.price};
    cards($("#results"), matches.sort(order[f.sort]));
  }
  form.oninput = update;
  form.onreset = () => setTimeout(update);
  form.onsubmit = e => { e.preventDefault(); update(); };
  update();
}
function calendar(events) {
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
      const count = events.filter(e => e.date === key).length;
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
    cards($("#daily"),events.filter(e => e.date === selected),"На этот день мероприятий нет.");
  }
  function move(step) { month.setUTCMonth(month.getUTCMonth()+step); selected = iso(month); draw(); }
  $("#prev").onclick = () => move(-1);
  $("#next").onclick = () => move(1);
  draw();
}
async function weather(date, target) {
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
    const res = await fetch(url,{signal:AbortSignal.timeout(12000)});
    if (!res.ok) throw Error();
    const {daily} = await res.json();
    const min = daily.temperature_2m_min[0], max = daily.temperature_2m_max[0];
    if (daily.time[0] !== date || !Number.isFinite(min) || !Number.isFinite(max)) throw Error();
    target.textContent = "Температура от " + min + " до " + max + " °C. ";
    target.append(link("Open-Meteo","https://open-meteo.com/"));
  } catch { target.textContent = "Не удалось получить прогноз. Попробуйте позже."; }
}
function detail(e) {
  const main = $("#detail");
  document.title = e.title + " — ВЫХОДИ В ГОРОД";
  const panel = element("div","","event-detail__info");
  const layout = element("div","","event-detail");
  const list = element("ul","","event-detail__list");
  for (const value of [displayDate(e.date)+" · "+e.time+" МСК",e.venue+" — "+e.address,e.terms,e.extra].filter(Boolean))
    list.append(element("li",value));
  const forecast = element("p");
  forecast.setAttribute("role","status");
  panel.append(element("h2","О мероприятии"),element("p",e.description),list,element("h2","Погода в Петербурге"),forecast,
    link("Вернуться к афише","catalog.html","button button--secondary"));
  layout.append(photo(e,"event-detail__image"),panel);
  main.replaceChildren(element("p",e.category+" · Демонстрационное мероприятие","eyebrow"),element("h1",e.title),
    element("p",e.intro,"section__description"),layout);
  weather(e.date,forecast);
}
async function start() {
  const user = await account(validate);
  const form = $("#contact-message")?.form;
  if (form) form.onsubmit = async event => {
    event.preventDefault();
    const status = form.querySelector('[role="status"]');
    status.textContent = "";
    if (!validate(form)) return;
    try {
      const result = await api("feedback","POST",Object.fromEntries(new FormData(form)));
      status.textContent = result.message;
      form.reset();
    } catch (error) { status.textContent = error.message; }
  };
  if ($("#favorites") && user) {
    async function refresh() {
      const saved = await api("favorites");
      const target = $("#favorites");
      cards(target,saved,"Пока ничего не сохранено. Выберите мероприятие в афише.");
      target.querySelectorAll(".event-card__content").forEach((card,index) => {
        card.append(favoriteButton(saved[index],true,() => refresh().catch(showError)));
      });
    }
    await refresh();
  }
  if (!$("#detail,#home,#filters")) return;
  const events = await api("events");
  if ($("#home")) cards($("#home"),events.slice(0,5));
  if ($("#filters")) { filters(events); calendar(events); }
  if ($("#detail")) {
    const event = events.find(e => location.pathname.endsWith("/"+e.slug+".html"));
    if (!event) throw Error("Мероприятие не найдено.");
    detail(event);
    const panel = $(".event-detail__info");
    if (user) {
      const saved = await api("favorites");
      panel.append(favoriteButton(event,saved.some(e => e.id === event.id)));
    } else panel.append(link("Войти для добавления в избранное","favorites.html","button"));
  }
}
function showError(error) {
  $("main").prepend(element("p",error.message || "Сервис недоступен. Обновите страницу."));
}
start().catch(showError);

