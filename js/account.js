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
  const forms = document.querySelector("#accounts");
  if (forms) {
    forms.hidden = Boolean(user);
    for (const form of forms.querySelectorAll("form")) form.onsubmit = async event => {
      event.preventDefault();
      const status = form.querySelector('[role="status"]');
      status.textContent = "";
      if (!validate(form)) return;
      try {
        const result = await api(form.id,"POST",Object.fromEntries(new FormData(form)));
        form.reset();
        if (form.id === "login") location.reload();
        else status.textContent = result.message;
      } catch (error) { status.textContent = error.message; }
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


