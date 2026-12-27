// The page about /api/v1. Everything in it comes from the machine-readable description, so it cannot fall behind the real thing.
import { h, icon, section, table } from "./ui.js";
import { api } from "./app.js";

const EXAMPLES = [["Is the data fresh?", "status"], ["Relays in Finland that are down", "relays?country=FI&status=down"], ["Finnish links that work one way only", "links?country=FI&problem=one_way"],
  ["Weak Finnish links with a hill in the way", "links?country=FI&problem=terrain"], ["What changed lately in Finland", "events?country=FI"], ["Finnish relays for a map program (GeoJSON)", "relays.geojson?country=FI"], ["Finnish relays for Prometheus and Grafana", "metrics?country=FI"]];
const kind = (s) => s.$ref ? s.$ref.split("/").pop() : s.anyOf ? s.anyOf.map(kind).join(" or ") : s.enum ? s.enum.join(", ") : s.type === "array" ? `list of ${kind(s.items)}` : { integer: "whole number", number: "number", string: "text", boolean: "true or false", null: "null" }[s.type] || "";

export async function apiPage() {
  const spec = await api("api/v1/openapi.json"), base = new URL("api/v1", location.href.split("#")[0]).href, models = spec.components.schemas;
  const calls = Object.entries(spec.paths).map(([path, x]) => [path, x.get]);
  return [h("h1", {}, "Use this data in your own program"),
    h("p", { class: "lead" }, "Home Assistant, a bot or a script can read what this site knows. It is free to read, needs no password, and answers in JSON, a format every programming language understands."),
    section("activity", "Try it", "Each link opens the real answer in your browser.", h("ul", { class: "bullets" }, EXAMPLES.map(([what, path]) => h("li", {}, what, h("br"), h("a", { href: `${base}/${path}` }, `${base}/${path}`))))),
    section("info", "How to read it well", null, h("ul", { class: "bullets" },
      h("li", {}, "Once every 5 minutes is enough: we read the main server at that pace, so asking more often gives the same answer."),
      h("li", {}, "If you ask more often, send back the ETag header as If-None-Match. Until our next reading you get the short answer 304 instead of all the data."),
      h("li", {}, "Look at “stale” first. When it is true we are partly blind, and a silent relay may be fine. Right after a restart every address but /status answers 503 for about half a minute."),
      h("li", {}, "For changes, keep “next” from the events and send it as “after” the next time. Then you get each event once."),
      h("li", {}, "Recognise a relay by its key. Names change, and two relays can have the same one."),
      h("li", {}, "Every relay, link and event says which “network” it belongs to. Today that is always meshcore. If Meshtastic is added, you only get it when you ask for it."),
      h("li", {}, "“v1” is a promise: fields and new words (a new status, for example) can be added, but the ones here keep their name and meaning. Ignore what you do not know."),
      h("li", {}, "People are left out: no companion radios and no messages."))),
    section("server", "Addresses", `All start with ${base}`, table(["Address", "What it gives", "Filters"], calls.map(([path, c]) => [h("code", {}, path), c.summary.replaceAll("`", ""),
      (c.parameters || []).filter((p) => p.in === "query").map((p) => h("div", { class: "small" }, h("code", {}, p.name), `: ${p.description || `at most this many, ${p.schema.default} unless you say otherwise`}`))]))),
    section("hash", "What the fields mean", "Times are UTC.", Object.entries(models).filter(([n, m]) => m.properties && !/Validation/.test(n)).map(([name, m]) => h("details", {}, h("summary", {}, name),
      table(["Field", "Kind", "Meaning"], Object.entries(m.properties).map(([f, s]) => [h("code", {}, f), h("span", { class: "small" }, kind(s)), h("span", { class: "small" }, s.description || "")]))))),
    h("p", {}, h("a", { href: `${base}/openapi.json` }, icon("external-link"), " The same description for machines (OpenAPI)"))];
}
