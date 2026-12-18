import { $ } from "./dom.js";

export function filters(events, cards, validate) {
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
