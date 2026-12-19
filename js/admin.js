import { api } from "./account.js?v=forecast-2";
import { $, element } from "./dom.js";

const pageSize = 50;
const form = $("#admin-login");
const results = $("#admin-results");
const messages = $("#admin-messages");
const status = $("#admin-status");
const previous = $("#admin-prev");
const next = $("#admin-next");
const submit = form.querySelector("button");
const tokenInput = $("#admin-token");
const dateFormat = new Intl.DateTimeFormat("ru-RU", {
  dateStyle: "long", timeStyle: "short", timeZone: "Europe/Moscow",
});
const topics = {event: "Мероприятие", suggestion: "Предложение", feedback: "Отзыв", other: "Другое"};
let token = "";
let offset = 0;
let loading = false;

function signOut() {
  token = "";
  offset = 0;
  tokenInput.value = "";
  form.hidden = false;
  results.hidden = true;
  messages.replaceChildren();
  status.textContent = "";
  tokenInput.focus();
}

async function showPage(newOffset) {
  if (loading || !token) return;
  loading = true;
  submit.disabled = true;
  status.textContent = "Загружаем обращения…";
  const requestToken = token;
  try {
    const rows = await api("admin/feedback?limit=" + (pageSize + 1) + "&offset=" + newOffset, {
      headers: {Authorization: "Bearer " + requestToken},
      cache: "no-store",
    });
    if (token !== requestToken) return;
    if (!Array.isArray(rows)) throw new Error("Сервер вернул неверный формат обращений.");
    offset = newOffset;
    const items = rows.slice(0, pageSize).map(row => {
      const card = element("article", "", "content-panel");
      const date = row.created_at === null ? "Дата неизвестна" : dateFormat.format(row.created_at * 1000) + " МСК";
      const message = element("p", row.message);
      message.style.whiteSpace = "pre-wrap";
      message.style.overflowWrap = "anywhere";
      card.append(
        element("h2", "№ " + row.id + " · " + (topics[row.topic] ?? row.topic)),
        element("p", row.name + " · " + row.email),
        element("p", date),
        message,
      );
      return card;
    });
    messages.replaceChildren(...items);
    previous.disabled = offset === 0;
    next.disabled = rows.length <= pageSize;
    status.textContent = items.length
      ? "Обращения " + (offset + 1) + "–" + (offset + items.length) + ", сначала новые."
      : "Обращений пока нет.";
    form.hidden = true;
    results.hidden = false;
  } catch (error) {
    if (token !== requestToken) return;
    if (error.status === 401) signOut();
    status.textContent = error.status === 401
      ? "Токен не подходит. Проверьте его и войдите снова."
      : error.message;
  } finally {
    loading = false;
    submit.disabled = false;
  }
}

form.addEventListener("submit", event => {
  event.preventDefault();
  if (loading) return;
  token = tokenInput.value.trim();
  if (!token) {
    status.textContent = "Введите токен администратора.";
    return;
  }
  tokenInput.value = "";
  showPage(0);
});

$("#admin-logout").addEventListener("click", signOut);
previous.addEventListener("click", () => showPage(Math.max(0, offset - pageSize)));
next.addEventListener("click", () => showPage(offset + pageSize));
