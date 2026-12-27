// "What if these fail together?" Tick relays, see who would lose every known path.
import { h, icon, dot, capped, placed, plural, section, tip } from "./ui.js";
import { api, overview, feedNotice, store } from "./app.js";
import { base, broken, statusMark } from "./map.js";
import { card, crowd, groupKey, ownKey, tell } from "./crowd.js";
import { picker, relayChoices } from "./picker.js";
import { COUNTRY, town } from "./places.js";

export async function whatIfPage(_, q) {
  const o = await overview(), relays = o.nodes.filter((n) => (n.role === "repeater" || n.role === "room") && !n.gone && !n.long && n.country !== "other"), by = new Map(relays.map((n) => [n.key, n]));
  let off = (q.get("off") || "").split(",").filter((k) => by.has(k)), country = COUNTRY[q.get("country")] ? q.get("country") : off.length ? by.get(off[0]).country : store.get("whatIfCountry", "FI"), got = null, map = null, dots = null, turn = 0;
  const answer = h("div", { "aria-live": "polite" }), lists = h("div", {}), chosen = h("div", { class: "row" });
  const box = h("div", { class: "map", "data-ready": "", role: "region", "aria-label": "Map of the relays that fail and those left without a path. The lists have the same information." });
  const flip = (k) => { off = off.includes(k) ? off.filter((x) => x !== k) : [...off, k].slice(0, 50); work(); };
  const add = picker({ id: "whatif-add", placeholder: "Relay name, or a part of it", items: relayChoices(relays), keep: false, none: "No active relay has that name.", onpick: (x) => x && !off.includes(x.value) && flip(x.value) });

  async function work() {
    const my = ++turn;
    history.replaceState(history.state, "", `#/whatif?${new URLSearchParams([["country", country], ["off", off.join(",")]].filter((x) => x[1]))}`.replaceAll("%2C", ","));
    try { const r = await api(`api/whatif?${new URLSearchParams({ country, off: off.join(",") })}`); if (my !== turn) return; got = r; }
    catch (e) { if (my === turn) answer.replaceChildren(h("p", { class: "notice", role: "alert" }, dot("warn"), e.message)); return; }
    paint();
    draw(true);
  }
  function paint() {
    const n = got.lost.length;
    chosen.replaceChildren(...off.map((k) => h("button", { class: "btn", type: "button", "aria-label": `${by.get(k).name}: works again`, onclick: () => flip(k) }, h("span", { class: "dot s-bad" }, icon("power")), by.get(k).name, icon("x"))), ...(off.length ? [h("button", { class: "btn bare", type: "button", onclick: () => { off = []; work(); } }, "Clear all")] : []));
    answer.replaceChildren(off.length ? h("div", { class: `verdict slim s-${n ? "bad" : "ok"}` }, icon(n ? "circle-x" : "circle-check"), h("p", { class: "word" }, n ? `${plural(n, "relay")} cut off` : "Nobody else is cut off"),
      h("p", { class: "why" }, n ? `With ${off.length === 1 ? "it" : `these ${off.length}`} gone, ${n === 1 ? "one more relay loses" : "they lose"} every known path to the rest of the mesh.` : `The mesh has another way around ${off.length === 1 ? "it" : `these ${off.length}`}. Messages may need more hops.`))
      : h("p", { class: "hintline" }, icon("power"), h("span", {}, h("b", {}, "Tick a relay"), " below, or tap it on the map, to switch it off here. Nothing happens to the real one.")));
    const row = (n, note) => h("li", {}, h("label", { class: "item" }, h("input", { type: "checkbox", checked: off.includes(n.key), onchange: () => flip(n.key) }), h("span", { class: "grow" }, h("b", {}, n.name), h("br"), h("span", { class: "small quiet" }, note))));
    lists.replaceChildren(...[
      n > 0 && section("circle-x", `Cut off (${n})`, null, capped(got.lost.map((x) => h("li", {}, h("a", { class: "item", href: `#/node/${x.key}` }, dot(x.status), h("span", { class: "grow" }, h("b", {}, x.name), h("br"), h("span", { class: "small quiet" }, town(x) ? `Near ${town(x)}` : "Does not tell its position")), icon("chevron-right")))))),
      h("div", { class: "two" },
        section("activity", "The busiest", "Packets passed on in the last 24 hours.", capped(got.busiest.map((x) => row(x, `${plural(x.relayed, "packet")} in 24 h`)), 8)),
        section("shield-alert", "Others depend on them", "Relays that cut somebody off when they fail alone.", got.weighty.length ? capped(got.weighty.map((x) => row(x, `Alone it cuts off ${plural(x.cuts, "relay")}`)), 8) : h("p", { class: "quiet" }, "None here."))),
    ].filter(Boolean));
  }
  function draw(fit) {
    if (!map || !got) return;
    const lost = new Set(got.lost.map((x) => x.key)), mine = relays.filter((n) => placed(n) && (n.country === country || off.includes(n.key) || lost.has(n.key)));
    dots.set(mine.map((n) => ({ ...n, mark: off.includes(n.key) ? "down" : lost.has(n.key) ? "trouble" : "plain", keep: off.includes(n.key), size: off.includes(n.key) ? 1 : lost.has(n.key) ? 0.9 : 0.6, rank: off.includes(n.key) ? 0 : lost.has(n.key) ? 1 : 5 })));
    const on = mine.filter((n) => off.includes(n.key) || lost.has(n.key)), see = on.length ? on : mine;
    if (fit && see.length) map.fitBounds([[Math.min(...see.map((n) => n.lon)), Math.min(...see.map((n) => n.lat))], [Math.max(...see.map((n) => n.lon)), Math.max(...see.map((n) => n.lat))]], { padding: 50, maxZoom: 9, animate: on.length > 0 });
  }
  box.ready = async () => {
    try {
      const made = await base(box, { view: { bounds: [[20.3, 59.6], [30.5, 67.2]] } });
      dots = crowd(made, "relays");
      made.on("click", (e) => {
        const hit = dots.at(e.point);
        if (hit?.group) return dots.open(hit.group);
        if (!hit) return;
        const n = by.get(hit.key), say = tell(made, hit.at, h("div", { class: "stack" }, card(n), h("button", { class: "btn main", type: "button", onclick: () => { say.remove(); flip(n.key); } }, icon("power"), off.includes(n.key) ? "It works again" : "Switch it off here")));
      });
      map = made;
      draw(true);
    } catch (e) { broken(box, e); }
  };
  await work();
  const where = h("select", { id: "whatif-country", onchange: () => { country = where.value; store.set("whatIfCountry", country); work(); } }, Object.entries(COUNTRY).map(([k, t]) => h("option", { value: k, selected: k === country }, t)));
  return [feedNotice(o), h("h1", {}, "What if relays fail?"), h("p", { class: "quiet", style: "max-width:var(--measure);margin-bottom:var(--s4)" }, "One failure is often no problem, two at once can be. Switch relays off here and see who would be left alone.",
    tip("how it is worked out", "We take every neighbour link CoreScope is sure about, remove the relays you ticked, and see who is no longer connected to the largest remaining part of the mesh. Real radios may know paths CoreScope has not seen, so treat the answer as an upper limit.")),
    h("div", { class: "row", style: "align-items:end;margin-bottom:var(--s3)" }, h("div", { class: "field grow" }, h("label", { for: "whatif-add" }, "Switch off"), add.el), h("div", { class: "field" }, h("label", { for: "whatif-country" }, "Country"), where)),
    chosen, h("div", { style: "margin:var(--s3) 0" }, answer), box, h("div", { class: "key" }, h("span", {}, dot("down"), " switched off here"), h("span", {}, dot("warn"), " cut off"), h("span", {}, "small dots: still connected"), ownKey(), groupKey()), lists];
}
