export async function api(path, method = "GET", body) {
  const response = await fetch("/api/" + path,{
    method, headers:body ? {"Content-Type":"application/json"} : {},
    body:body ? JSON.stringify(body) : undefined
  });
  if (!response.ok) {
    const data = await response.json();
    const error = new Error(typeof data.detail === "string" ? data.detail : "Проверьте введённые данные.");
    error.status = response.status;
    throw error;
  }
  return response.status === 204 ? null : response.json();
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
      try { await api("logout","POST"); location.reload(); }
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
          await api("register", "POST", {name, email, password});
          created = true;
        }
        await api("login", "POST", {email, password});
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
      await api("favorites/"+event.id,saved ? "DELETE" : "PUT");
      saved = !saved;
      label();
      onChange?.();
    } catch (error) { button.textContent = error.message + " Повторить"; }
    finally { button.disabled = false; }
  };
  return button;
}



