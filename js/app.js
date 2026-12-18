import { account, api, favoriteButton } from "./account.js?v=forecast-2";
import { $, root, displayDate, element, link } from "./dom.js";
import { calendar } from "./calendar.js";
import { filters } from "./filters.js";
import { weather } from "./weather.js?v=forecast-2";
function photo(event, className) {
  const img = element("img", "", className);
  img.src = new URL(event.image, root);
  img.alt = event.alt;
  return img;
}
function cards(target, events, empty = "Мероприятий не найдено.") {
  target.replaceChildren();
  if (!events.length) target.append(element("p", empty));
  for (const event of events) {
    const card = element("article", "", "event-card");
    const body = element("div", "", "event-card__content");
    const title = element("h2", "", "event-card__title");
    title.append(link(event.title, "events/" + encodeURIComponent(event.slug)));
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
      const result = await api("feedback", {method: "POST", json: Object.fromEntries(new FormData(form))});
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
  if ($("#home,#filters")) {
    const events = await api("events");
    if ($("#home")) cards($("#home"), events.slice(0, 5));
    if ($("#filters")) {
      filters(events, cards, validate);
      calendar(events, cards);
    }
  }
  if ($("#detail")) {
    const slug = location.pathname.split("/").at(-1);
    const event = await api("events/by-slug/" + slug);
    detail(event);
    const panel = $(".event-detail__info");
    if (user) {
      const saved = await api("favorites");
      panel.append(favoriteButton(event,saved.some(e => e.id === event.id)));
    } else panel.append(link("Войти для добавления в избранное","favorites.html","button"));
  }
}
function showError(error) {
  document.querySelectorAll("[data-app-error]").forEach(message => message.remove());
  const message = element("p", error.message || "Сервис недоступен. Обновите страницу.");
  message.dataset.appError = "";
  message.setAttribute("role", "alert");
  $("main").prepend(message);
}
start().catch(showError);

