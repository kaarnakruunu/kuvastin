// "Where am I" on a map, with a trail that fades away over a day. The trail stays in this browser.
import { h, icon } from "./ui.js";
import { store, toast } from "./app.js";
import { faded, remember } from "./track.js";
import { colour, set } from "./crowd.js";

let trail = null, saved = 0, awake = null;
export const myTrail = () => (trail ||= store.get("trail", []));
export function forgetTrail() { trail = []; store.set("trail", trail); dispatchEvent(new Event("trail")); }
const save = () => { if (trail) { store.set("trail", trail); saved = Date.now(); } };
addEventListener("pagehide", save);
const stayAwake = async (on) => { try { if (on) awake ||= await navigator.wakeLock?.request("screen"); else { await awake?.release(); awake = null; } } catch { awake = null; } };       // a dark screen stops the position

const why = "Browsers tell the position only to pages opened over https. This page runs on plain http.";
class Explain {                             // the usual button in the usual place; it says why it cannot work
  onAdd() { return h("div", { class: "maplibregl-ctrl maplibregl-ctrl-group" }, h("button", { type: "button", class: "maplibregl-ctrl-geolocate", "aria-label": "Show where I am", title: "Show where I am", onclick: () => toast("info", "Your position is not available", why) }, h("span", { class: "maplibregl-ctrl-icon", "aria-hidden": "true" }))); }
  onRemove() { /* the map removes it with itself */ }
}
class Forget {
  onAdd() {
    this.box = h("div", { class: "maplibregl-ctrl maplibregl-ctrl-group" }, h("button", { type: "button", class: "forget", "aria-label": "Erase my trail", title: "Erase my trail", onclick: () => { forgetTrail(); toast("ok", "Trail erased", "It was only in this browser."); } }, icon("trash-2")));
    this.show = () => { this.box.hidden = myTrail().length < 2; };
    this.show(); addEventListener("trail", this.show);
    return this.box;
  }
  onRemove() { removeEventListener("trail", this.show); this.box.remove(); }
}
export function follow(map) {
  if (!isSecureContext || !navigator.geolocation) { map.addControl(new Explain()); return; }
  const me = new maplibregl.GeolocateControl({ positionOptions: { enableHighAccuracy: true, maximumAge: 5000 }, trackUserLocation: true });
  map.addControl(me); map.addControl(new Forget());
  map.addSource("trail", { type: "geojson", data: set([]) });
  map.addLayer({ id: "trail", type: "line", source: "trail", paint: { "line-color": colour("own"), "line-width": 5, "line-opacity": ["get", "o"] } });
  const draw = () => map.getSource("trail")?.setData(set(faded(myTrail(), Date.now() / 1000).map((p) => ({ type: "Feature", geometry: { type: "LineString", coordinates: [p.from, p.to] }, properties: { o: 0.08 + 0.82 * p.left } }))));
  draw();
  const timer = setInterval(draw, 60000);
  addEventListener("trail", draw);
  map.on("remove", () => { clearInterval(timer); removeEventListener("trail", draw); save(); stayAwake(false); });
  let told = false;                          // a phone loses its position now and then: say so once, and only while there is none at all
  me.on("trackuserlocationstart", () => { told = false; stayAwake(true); });
  me.on("trackuserlocationend", () => { if (me._watchState === "OFF") stayAwake(false); });
  me.on("error", (e) => { if (told && e.code !== 1) return; told = true; toast("info", "Your position is not available", e.code === 1 ? "The browser was not allowed to tell it. You can change that in the browser's settings for this page." : "The device has no position right now. Outdoors it usually comes within a minute."); });
  me.on("geolocate", (e) => {
    told = true;
    const c = e.coords, before = myTrail().length, last = myTrail().at(-1);
    trail = remember(myTrail(), [Math.round(e.timestamp / 1000), c.latitude, c.longitude, c.accuracy]);
    if (trail.at(-1) !== last || trail.length !== before) { if (Date.now() - saved > 10000) save(); dispatchEvent(new Event("trail")); }
  });
}
