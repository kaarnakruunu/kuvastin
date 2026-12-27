// What this site is, where its data comes from, and why it is called a mirror.
import { h, icon, dot, section, full } from "./ui.js";
import { overview } from "./app.js";

const out = (href, text) => h("a", { href, target: "_blank", rel: "noopener noreferrer" }, text);
const fi = (text) => h("span", { lang: "fi" }, text);
const p = (...kids) => h("p", {}, ...kids);
export const RHYME = "Kerro, kerro kuvastin, onko noodi kuuluvin?";

export async function aboutPage(part) {
  const o = await overview(), quiet = o.servers.filter((x) => x.problem).length, 
    day = (t) => new Date(t * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const story = section("sparkles", "Why Kuvastin?", null, h("div", { class: "sheet pad stack prose" },
    h("p", { lang: "fi" }, h("b", {}, "Kerro, kerro kuvastin,", h("br"), "onko noodi kuuluvin?")),
    h("p", { class: "quiet" }, "Mirror, mirror, tell me clear: is my node the best to hear?"),
    p("Once upon a time, in the middle of winter, when the snowflakes fell like feathers, there was a queen who owned a mirror. Every morning she asked it who was the fairest in the land. The mirror had one awkward habit: it told the truth. The Brothers Grimm wrote the tale down in ", out("https://de.wikisource.org/wiki/Sneewittchen_%28Schneewei%C3%9Fchen%29_%281812%29", "1812"), ", and in Finnish the question became a rhyme that every child knows: ", fi("Kerro, kerro kuvastin, ken on maassa kaunehin?")),
    p(h("b", { lang: "fi" }, "Kuvastin"), " is an ", out("https://www.kielitoimistonsanakirja.fi/kuvastin", "old and rather solemn word"), " for a mirror. Everyday Finnish says ", fi("peili"), " and leaves ", fi("kuvastin"), " to queens and poets. In equally old English it is a looking glass."),
    p("The people who run the internet have looking glasses too. A network cannot see itself from the outside, so operators open a small window for each other: a web page that shows ", out("https://en.wikipedia.org/wiki/Looking_Glass_server", "which routes their own routers see"), ". You look into somebody else's glass to find out how the world sees you. The idea is common enough to have ", out("https://www.rfc-editor.org/info/rfc8522/", "an RFC of its own"), "."),
    p("Now picture a small box on a Finnish roof, in the snow, with an antenna and no idea whether anyone can hear it. Asking the box is no use, because it only knows that it spoke. Somebody else must have been listening. All over the country somebody is, and ", out("https://github.com/Kpa-clawbot/CoreScope", "CoreScope"), " gathers what they hear. Kuvastin is the glass you hold up to it."),
    p("It tries to keep the mirror's good habit. Sometimes the answer is that your relay is fine here, but another one, over the seven hills, is heard a thousand times better. The queen took that badly and sent a huntsman. We suggest trying the other wall first."),
    p("And when the glass is dark, it says so: “can't tell” is an answer too.")));
  story.id = "name";
  if (part === "name") setTimeout(() => story.scrollIntoView({ block: "start" }), 100);
  return [h("h1", {}, "About"),
    h("p", { style: "margin:var(--s2) 0 var(--s4);max-width:var(--measure)" }, h("b", {}, "A looking glass for MeshCore. "), "It tells owners of relays and companion radios in plain words whether their radio is heard, why we think so, and what to do. It only listens to what others publish and never sends anything to the mesh."),
    section("server", "Sources", "All readings come from public CoreScope servers, run by volunteers. Without them there would be nothing to show.",
      h("ul", { class: "sheet list" }, o.servers.map((x) => h("li", { class: "check" }, dot(x.problem ? "warn" : "ok"), h("div", {}, out(x.url, x.url.replace("https://", "")), ` (${x.name})`, h("div", { class: "small quiet" }, x.problem ? "Not answering now" : "Answering"))))),
      h("p", { class: "small quiet", style: "margin-top:var(--s2)" }, `${o.servers.length - quiet} of ${o.servers.length} are answering. The Finnish one is read every 5 minutes, the others every 10 to 60, to keep the load on them small.`),
      h("div", { class: "sheet pad", style: "margin-top:var(--s3)" }, h("dl", { class: "facts" },
        h("dt", {}, "Map"), h("dd", {}, out("https://openfreemap.org/", "OpenFreeMap"), ", OpenMapTiles, ", out("https://www.openstreetmap.org/copyright", "OpenStreetMap contributors")),
        h("dt", {}, "Terrain"), h("dd", {}, out("https://github.com/Joaquincuevas/ridgehop", "Ridgehop"), " with height maps from Copernicus and the National Land Survey of Finland"),
        h("dt", {}, "Icons"), h("dd", {}, out("https://lucide.dev/", "Lucide"), "; the logo is our own"),
        h("dt", {}, "History"), h("dd", {}, `Since ${o.since ? day(o.since) : "now"}${o.backup ? `. Last backup ${full(o.backup)}` : ""}`),
        h("dt", {}, "Licence"), h("dd", {}, out("https://creativecommons.org/licenses/by-nc-sa/4.0/", "CC BY-NC-SA 4.0"), ": name the origin, share changes alike, no commercial use"),
        h("dt", {}, "Version"), h("dd", {}, o.version))),
      h("p", { style: "margin-top:var(--s3)" }, h("a", { class: "btn", href: "#/api" }, icon("network"), "Use this data in your own program"))),
    story];
}
