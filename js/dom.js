export const $ = selector => document.querySelector(selector);
export const root = new URL("../", import.meta.url);
export const today = new Intl.DateTimeFormat("sv-SE", {timeZone:"Europe/Moscow"}).format(new Date());
export const iso = date => date.toISOString().slice(0, 10);
export const displayDate = date => new Date(date).toLocaleDateString("ru-RU", {dateStyle:"long",timeZone:"UTC"});
export function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}
export function link(text, path, className) {
  const a = element("a", text, className);
  a.href = new URL(path, root);
  return a;
}
