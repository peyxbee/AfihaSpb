const MAX_ACTIVE = 2;
const MAX_ATTEMPTS = 3;
const RETRY_DELAY_MS = 250;

const waiting = [];
let active = 0;

function startNext() {
  while (active < MAX_ACTIVE && waiting.length) {
    const { run, resolve, reject } = waiting.shift();
    active++;
    Promise.resolve().then(run).then(resolve, reject).finally(() => {
      active--;
      startNext();
    });
  }
}

function enqueue(run) {
  return new Promise((resolve, reject) => {
    waiting.push({ run, resolve, reject });
    startNext();
  });
}

export async function api(path, {json, ...options} = {}) {
  const url = path instanceof URL ? path : "/api/" + path.replace(/^\/?(?:api\/)?/, "");
  if (json !== undefined) {
    options.headers = new Headers(options.headers);
    options.headers.set("Content-Type", "application/json");
    options.body = JSON.stringify(json);
  }

  for (let attempt = 1; ; attempt++) {
    const {response, data} = await enqueue(async () => {
      const response = await fetch(url, options);
      const data = response.status === 204 ? null : await response.json().catch(() => null);
      return {response, data};
    });

    if (response.ok) return data;
    if (response.status === 429 && attempt < MAX_ATTEMPTS) {
      await new Promise(resolve => setTimeout(resolve, RETRY_DELAY_MS * 2 ** (attempt - 1)));
      continue;
    }

    const fallback = response.status === 429
      ? "Слишком много запросов. Попробуйте позже."
      : "Не удалось выполнить запрос (HTTP " + response.status + ").";
    const error = new Error(typeof data?.detail === "string" && data.detail ? data.detail : fallback);
    error.status = response.status;
    throw error;
  }
}


export async function account(validate) {
  const user = await api("session");
  const nav = document.querySelector(".site-nav");
  const entry = document.createElement("a");
  entry.href = "/favorites.html";
  entry.textContent = user ? user.name : "Войти";
  nav.append(entry);
  if (user) {
    const logout = document.createElement("button");
    logout.className = "button button--secondary";
    logout.textContent = "Выйти";
    logout.onclick = async () => {
      try { await api("logout", {method: "POST"}); location.reload(); }
      catch { logout.textContent = "Повторить выход"; }
    };
    nav.append(logout);
  }
  const card = document.querySelector("#accounts");
  if (card && !user) {
    card.hidden = false;
    const form = card.querySelector("form");
    const submit = form.querySelector("[type=submit]");
    const toggle = card.querySelector("#switch-account");
    const status = form.querySelector("[role=status]");
    let registering = false;

    function changeMode() {
      registering = !registering;
      form.elements.name.disabled = !registering;
      form.elements.name.required = registering;
      card.querySelector("#name-field").hidden = !registering;
      form.elements.password.autocomplete = registering ? "new-password" : "current-password";
      form.elements.password.placeholder = registering ? "От 8 до 128 символов" : "";
      card.querySelector("h2").textContent = registering ? "Создать аккаунт" : "Вход в аккаунт";
      card.querySelector("#account-prompt").textContent = registering ? "Уже есть аккаунт?" : "Ещё нет аккаунта?";
      toggle.textContent = registering ? "Войти" : "Зарегистрироваться";
      submit.textContent = registering ? "Создать аккаунт" : "Войти";
      status.textContent = "";
      form.querySelectorAll("small").forEach(error => { error.textContent = ""; });
      form.querySelectorAll("input").forEach(input => {
        input.setCustomValidity("");
        input.removeAttribute("aria-invalid");
      });
    }
    toggle.onclick = () => {
      changeMode();
      (registering ? form.elements.name : form.elements.email).focus();
    };
    form.onsubmit = async event => {
      event.preventDefault();
      status.textContent = "";
      if (submit.disabled || !validate(form)) return;
      const {name, email, password} = Object.fromEntries(new FormData(form));
      submit.disabled = toggle.disabled = true;
      let created = false;
      try {
        if (registering) {
          await api("register", {method: "POST", json: {name, email, password}});
          created = true;
        }
        await api("login", {method: "POST", json: {email, password}});
        location.reload();
      } catch (error) {
        if (created) changeMode();
        status.textContent = (created ? "Аккаунт создан. Повторите вход. " : "") + error.message;
      } finally {
        submit.disabled = toggle.disabled = false;
      }
    };
  }
  return user;
}
export function favoriteButton(event, saved, onChange) {
  const button = document.createElement("button");
  button.className = "button";
  function label() { button.textContent = saved ? "Убрать из избранного" : "Добавить в избранное"; }
  label();
  button.onclick = async () => {
    button.disabled = true;
    try {
      await api("favorites/" + event.id, {method: saved ? "DELETE" : "PUT"});
      saved = !saved;
      label();
      onChange?.();
    } catch (error) { button.textContent = error.message + " Повторить"; }
    finally { button.disabled = false; }
  };
  return button;
}
