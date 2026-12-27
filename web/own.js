// Registering a relay: it announces a code we give, signed with its own key, and this browser then holds the right to change its height.
import { h, icon, dot, section, copyText, clock, full, ago } from "./ui.js";
import { api, store, overview, mine, isMine, toggleMine } from "./app.js";
import { heightField } from "./ground.js";

const kept = () => store.get("own", {}), keep = (key, v) => { const all = kept(); if (v) all[key] = v; else delete all[key]; store.set("own", all); };
export const secretOf = (key) => kept()[key]?.secret;
async function post(path, body) {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }), got = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(typeof got.detail === "string" ? got.detail : `The site answered with error ${r.status}.`);
  return got;
}
export function antennaPart(n) {
  const a = n.antenna, me = Boolean(kept()[n.key]?.done);
  return section("antenna", "Antenna height", "Metres above the ground. Every terrain answer for this relay is worked out with it.", h("div", { class: "sheet pad stack" },
    h("p", {}, a.owned ? icon("badge-check") : dot("info"), " ", h("b", {}, `${a.m} m`), a.owned ? (a.given ? ", confirmed by its owner." : ": an assumption. Its owner has registered the relay but gave no height.") : a.given ? ", given by a reader and not confirmed." : ": an assumption, because nobody has given it."),
    h("p", {}, h("a", { class: "btn", href: `#/own/${n.key}` }, icon("badge-check"), me ? "Your registration" : "Is it yours? Register it"), " ", !a.register && !me && upcoming())));
}
export const upcoming = () => h("span", { class: "tag" }, icon("clock"), "Upcoming");
const later = () => h("p", { class: "notice", id: "own-later" }, dot("info"), h("span", {}, h("b", {}, "Upcoming feature. "), "Registering a relay is not open yet. This page shows how it will work. Until then, any reader can give a relay's antenna height on its Terrain pages."));
const command = (text) => { const said = h("span", { "aria-live": "polite" }, "Copy"); return h("div", { class: "command" }, h("code", { class: "mono" }, text), h("button", { class: "btn", type: "button", "aria-label": `Copy: ${text}`, onclick: async () => { try { await copyText(text); said.textContent = "Copied"; } catch { said.textContent = "Not allowed here"; } setTimeout(() => { said.textContent = "Copy"; }, 3000); } }, icon("copy"), said)); };

async function choose() {
  const own = new Set(mine().map((m) => m.key)), o = await overview(), all = o.nodes.filter((n) => own.has(n.key) && ["repeater", "room"].includes(n.role));
  return [h("h1", {}, "Register your relay"), h("p", { class: "lead quiet", style: "margin:var(--s2) 0 var(--s4);max-width:var(--measure)" }, "Shows everybody that its antenna height comes from you, and nobody else can change it here."),
    !o.registration && later(),
    all.length ? h("ul", { class: "sheet list" }, all.map((n) => h("li", {}, h("a", { class: "item", href: `#/own/${n.key}` }, dot(n.status), h("span", { class: "grow" }, h("b", {}, n.name), kept()[n.key]?.done && h("span", { class: "small quiet" }, " registered from this browser")), icon("chevron-right")))))
      : h("p", { class: "notice" }, dot("info"), "None of your relays are marked in this browser yet."),
    h("p", { style: "margin-top:var(--s4)" }, h("a", { class: "btn", href: "#/" }, icon("search"), "Find another relay")), h("p", { class: "small quiet", style: "margin-top:var(--s2)" }, "Open its page and choose “Is it yours? Register it”.")];
}

export async function ownPage(key) {
  if (!key) return choose();
  const n = await api(`api/node/${key}`), box = h("div", {});
  if (!n.antenna) return [h("h1", {}, "Register your relay"), h("p", {}, "This is a companion. Only relays have an antenna height here, so there is nothing to register.")];
  const field = heightField("own-m", "Antenna, metres above the ground"), said = h("p", { class: "small", role: "alert" });
  if (n.antenna.given) field.input.value = n.antenna.m;
  const height = () => (field.input.value === "" ? null : Number(field.input.value));
  const busy = (go) => async (e) => { e.preventDefault(); const b = e.submitter || e.currentTarget; said.textContent = ""; b.disabled = true; try { await go(); } catch (err) { said.textContent = err.message; } b.disabled = false; };

  function first(note) {
    const open = n.antenna.register;
    field.el.querySelectorAll("input, select, button").forEach((el) => { el.disabled = !open; });
    box.replaceChildren(note || "", open ? "" : later(), h("form", { class: "sheet pad stack", onsubmit: busy(async () => { keep(n.key, await post("api/own", { key: n.key, m: height() })); steps(); }) },
      field.el, h("p", { class: "small quiet" }, "Measure to the middle of the antenna. Not sure? Choose the floor it is on, or leave it empty."),
      n.antenna.owned && h("p", { class: "notice" }, dot("info"), "This relay is already registered from another browser. A new registration replaces that one."),
      h("div", { class: "row" }, h("button", { class: "btn main", type: "submit", disabled: !open, "aria-describedby": open ? null : "own-later" }, icon("badge-check"), "Get my code"), !open && upcoming(), said)),
    section("info", "How it works", null, h("div", { class: "sheet pad stack" },
      h("p", {}, "A relay cannot send chat messages, but it can announce itself, and it signs every announcement with its own key. You put our code in front of its name for a few minutes. When the mesh hears that, we know that you can administer the relay."),
      h("p", { class: "small quiet" }, "You need the relay's admin password in the MeshCore app, or a USB cable. The relay keeps working all the time. We never ask for its password or private key: do not give them to anybody."))));
  }
  function steps() {
    const c = kept()[n.key], state = h("p", { class: "notice", role: "status" }, dot("info"), "Waiting for the announcement. This page looks every 20 seconds.");
    const back = c.name.replace(/[[\]\\:,?*]/g, "");
    box.replaceChildren(state, h("p", { style: "margin-bottom:var(--s3);max-width:var(--measure)" }, "In the MeshCore app, log in to the relay as admin and open its command line. Over USB, use the serial console. Send these one at a time:"),
      h("ol", { class: "steps sheet pad" },
        h("li", {}, "Note its full name, because you put it back at the end.", command("get name")),
        h("li", {}, "Put the code in front of the name.", command(`set name ${c.say}`)),
        h("li", {}, "Announce it to the whole mesh.", command("advert")),
        h("li", {}, "Give the mesh two minutes, then announce once more to be safe. If you are online, wait for “Confirmed” here. If not, just go on: we find it afterwards.", command("advert")),
        h("li", {}, "Put the old name back and announce that too.", c.maybe_cut && h("p", { class: "small quiet" }, "The mesh cuts long names short, so use the name you noted if it is longer than this."), command(`set name ${back}`), command("advert"))),
      h("div", { class: "row", style: "margin-top:var(--s3)" }, h("button", { class: "btn", type: "button", onclick: () => { keep(n.key); first(); } }, "Cancel"), said),
      h("p", { class: "small quiet", style: "margin-top:var(--s2)" }, `The code works until ${full(c.until)}. Get it at home and send it on site if you like: CoreScope keeps announcements for 7 days, and we look every ten minutes, also with this page closed. Come back in this same browser to see the result.`));
    const look = async () => {
      if (!state.isConnected) return;
      try {
        const got = document.hidden ? { state: "waiting" } : await post("api/own/check", { key: n.key, secret: c.secret });
        if (!state.isConnected) return;
        if (got.state === "done") { keep(n.key, { ...c, done: Date.now() / 1000 }); if (!isMine(n)) toggleMine({ key: n.key, name: c.name, role: n.role }); field.input.value = got.m ?? ""; n.antenna = { ...n.antenna, owned: true }; done(true); return; }
        if (got.state === "gone") { keep(n.key); first(h("p", { class: "notice" }, dot("warn"), "That code is no longer valid. Get a new one.")); return; }
        state.replaceChildren(dot(got.problem ? "warn" : "info"), `${got.problem || "Not heard yet."} Looked at ${clock(Date.now() / 1000)}, again in 20 seconds.`);
      } catch (e) { state.replaceChildren(dot("warn"), `Could not look: ${e.message}`); }
      setTimeout(look, 20000);
    };
    setTimeout(look, 0);
  }
  function done(fresh) {
    const c = kept()[n.key], back = c.name.replace(/[[\]\\:,?*]/g, "");
    box.replaceChildren(h("div", { class: "verdict s-ok" }, icon("badge-check"), h("p", { class: "word" }, "Confirmed"), h("p", { class: "why" }, `This browser registered the relay ${fresh ? "just now" : ago(c.done)}.`)),
      fresh && h("div", { class: "sheet pad stack", style: "margin:var(--s3) 0" }, h("p", {}, h("b", {}, "Now put the old name back:")), c.maybe_cut && h("p", { class: "small quiet" }, "Use the full name you noted if it is longer than this."), command(`set name ${back}`), command("advert")),
      h("form", { class: "sheet pad stack", style: "margin-top:var(--s3)", onsubmit: busy(async () => { await post("api/height", { key: n.key, m: height(), secret: c.secret }); said.textContent = "Saved. Its links are worked out again within a few minutes."; }) },
        field.el, h("div", { class: "row" }, h("button", { class: "btn main", type: "submit" }, "Save the height"), said)),
      h("p", { class: "small quiet", style: "margin:var(--s3) 0;max-width:var(--measure)" }, "The right to change it is kept in this browser only. On another device, or after clearing the browser's data, register again: the newest registration counts."),
      h("button", { class: "btn", type: "button", onclick: busy(async () => { await post("api/own/drop", { key: n.key, secret: c.secret }); keep(n.key); n.antenna.owned = false; first(h("p", { class: "notice" }, dot("info"), "The registration is removed. The height stays until somebody changes it.")); }) }, icon("trash-2"), "Remove the registration"));
  }
  const c = kept()[n.key];
  if (c?.done) {
    const got = await post("api/own/check", { key: n.key, secret: c.secret }).catch(() => ({ state: "done" }));
    if (got.state === "done") done(); else { keep(n.key); first(h("p", { class: "notice" }, dot("info"), "Somebody registered this relay again later, and the newest registration counts. If that was not you, change its admin password first.")); }
  } else if (c) steps(); else first();
  return [h("h1", {}, "Register your relay"), h("p", { style: "margin:var(--s2) 0 var(--s4)" }, h("a", { href: `#/node/${n.key}` }, n.name)), box];
}
