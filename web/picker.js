// A text field that lists what fits while you type, any part of a name, as search fields on maps do. The keys follow the W3C pattern for a combobox:
// https://www.w3.org/WAI/ARIA/apg/patterns/combobox/ (arrows, Enter, Escape; the list is announced to screen readers).
import { h, dot, icon } from "./ui.js";

/* items: [{name, note, status, icon, rank, value}]; onpick(item or null when emptied); other(text) -> item or null, for what is not in the list, such as coordinates */
export function picker({ id, items, placeholder, onpick, other, none = "Nothing here has that name.", keep = true }) {
  const list = h("ul", { id: `${id}-list`, class: "choices sheet", role: "listbox", hidden: true }), said = h("p", { class: "small", role: "status" });
  const input = h("input", { id, type: "text", class: "pick-field", autocomplete: "off", spellcheck: "false", role: "combobox", "aria-expanded": "false", "aria-controls": list.id, "aria-autocomplete": "list", placeholder });
  let hits = [], on = -1, last = "";
  const close = () => { list.hidden = true; on = -1; input.setAttribute("aria-expanded", "false"); input.removeAttribute("aria-activedescendant"); };
  const find = (text) => {
    const q = text.toLowerCase(), score = (x) => (x.name.toLowerCase() === q ? 0 : x.name.toLowerCase().startsWith(q) ? 1 : 2);
    return items.filter((x) => x.name.toLowerCase().includes(q)).sort((a, b) => score(a) - score(b) || (a.rank || 0) - (b.rank || 0));
  };
  function take(x) { close(); said.textContent = ""; input.value = last = keep && x ? x.name : ""; onpick(x); }
  function mark(i) {
    on = i;
    [...list.children].forEach((el, k) => { el.setAttribute("aria-selected", String(k === i)); if (k === i) { input.setAttribute("aria-activedescendant", el.id); el.scrollIntoView({ block: "nearest" }); } });
  }
  function look() {
    const text = input.value.trim(), extra = text && other?.(text);
    hits = text ? [...(extra ? [extra] : []), ...find(text)] : [];
    said.textContent = text.length > 1 && !hits.length ? none : "";
    if (!hits.length) return close();
    hits = hits.slice(0, 8);
    list.replaceChildren(...hits.map((x, i) => h("li", { id: `${id}-${i}`, role: "option", "aria-selected": "false", onpointerdown: (e) => { e.preventDefault(); take(x); } }, x.status ? dot(x.status) : icon(x.icon || "map-pin"), h("span", { class: "grow" }, x.name), x.note && h("span", { class: "small quiet" }, x.note))));
    list.hidden = false; on = -1;
    input.setAttribute("aria-expanded", "true"); input.removeAttribute("aria-activedescendant");
  }
  input.addEventListener("input", look);
  input.addEventListener("focus", () => input.select());
  input.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !list.hidden) { e.preventDefault(); close(); }
    else if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); if (list.hidden) look(); if (hits.length) mark((on + (e.key === "ArrowDown" ? 1 : on < 0 ? 0 : -1) + hits.length) % hits.length); }
    else if (e.key === "Enter" && !list.hidden) { e.preventDefault(); take(hits[Math.max(0, on)]); }
  });
  input.addEventListener("blur", () => {
    close();
    const text = input.value.trim();
    if (text === last.trim()) return;
    if (!text) return take(null);
    const fit = [...(other?.(text) ? [other(text)] : []), ...find(text)], exact = fit.filter((x) => x.name.toLowerCase() === text.toLowerCase());
    if (fit.length === 1 || exact.length === 1) take(exact[0] || fit[0]);
    else said.textContent = fit.length ? `${fit.length} names fit “${text}”. Choose one from the list.` : none;
  });
  return { input, el: h("div", { class: "pick" }, h("div", { class: "pick-in" }, input, list), said), show: (text) => { input.value = last = text; said.textContent = ""; } };
}
// Relays as choices; two with the same name get the start of their key.
export function relayChoices(relays) {
  const twice = new Map();
  for (const n of relays) twice.set(n.name, (twice.get(n.name) || 0) + 1);
  return relays.map((n) => ({ name: twice.get(n.name) > 1 ? `${n.name} (${n.key.slice(0, 4)})` : n.name, status: n.status, note: n.country === "FI" ? "" : n.country, rank: n.country === "FI" ? 0 : 1, value: n.key }));
}
