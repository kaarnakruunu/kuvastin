# Kuvastin

<img src="web/icon-192.png" width="96" alt="Kuvastin logo: a relay on a hill, seen in a round mirror">

**A [looking glass](https://en.wikipedia.org/wiki/Looking_Glass_server) for MeshCore**

*Kerro, kerro kuvastin, onko noodi kuuluvin?*

Is my [MeshCore](https://github.com/meshcore-dev/MeshCore) radio working? A website that answers that in plain words for people who own a relay (repeater) or carry a companion radio, and says why it thinks so, what is normal, what changed and what to do.

It reads the public data of [CoreScope](https://github.com/Kpa-clawbot/CoreScope) servers in Finland, the other Nordic countries and the Baltics. CoreScope shows what is in the air; this site draws the conclusions, and keeps the history CoreScope does not.

## Highlights

![Map of relays with the links between them: thicker lines carried more packets, dashed arrows work one way only](docs/screenshots/map.png)

**See how messages travel.** Thicker lines carried more packets. A dashed arrow is a link that works one way only.

| | | |
|---|---|---|
| ![A relay's page on a phone: it works, and what the numbers say](docs/screenshots/relay-verdict.png) | ![Share of time worked, and the last 7 days hour by hour](docs/screenshots/relay-history.png) | ![Map and list of the relays it talks to](docs/screenshots/relay-links.png) |
| **Is it working?** The answer first, then what the numbers mean and what to do. | **Has it always worked?** The share of time it worked, and the traffic of each hour. | **Who does it talk to?** Every neighbour, and whether the link works both ways. |

| | |
|---|---|
| ![Start page: how many relays work and where the trouble is](docs/screenshots/home.png) | ![Planner: a pin on the map and the relays that might hear it](docs/screenshots/plan.png) |
| **The whole country at a glance.** How many relays work, and where the trouble is. | **Plan a relay.** Drop a pin and see which relays might hear it, before you climb a roof. |
| ![Best known route between two relays, there and back](docs/screenshots/route.png) | ![Height profile between two relays, with trees and buildings](docs/screenshots/ground.png) |
| **Find a route.** The best known way there and back, ready to set in the MeshCore app. | **Hills, trees or buildings?** The ground between two relays, and what stands in the way. |
| ![What if: two relays switched off, and the two that lose contact](docs/screenshots/whatif.png) | ![Directions from a relay to its neighbours, and what one wall looks at](docs/screenshots/wall.png) |
| **What if relays fail?** Switch some off and see who would be cut off. | **Which wall suits it?** The direction to each neighbour, and what a wall faces. |

All pictures were taken on 29 December 2026 and show live data.

## What it does

- **A verdict for every relay**: works, not sure, or probably down, with the reasons and the source of each number. "Probably down" needs its neighbours to be heard, because otherwise the listening side may be the fault.
- **Conclusions with a reference**: each number comes with what it is compared to, as a percentage, and a word for whether that is good or bad.
- **Trouble spots and one-way links** on the map: relays that hear others but are not heard, or the reverse.
- **Route**: the best known way there and back between two relays, or hops you pick on the map, with the path to paste into the MeshCore app.
- **Hills in the way**: the ground between two relays, worked out with [Ridgehop](https://github.com/Joaquincuevas/ridgehop).
- **Planner**: drop a pin and see which relays would probably hear a relay there.
- **Which wall suits it**: compass directions from a building to the relays that matter.
- **What if**: who is cut off when certain relays fail.
- **Wardriving**: which relays picked up `#wardriving` messages, and the routes driven.
- **Chat, firmware notes and tips**, each tip with its source and date.
- **For other programs**: read-only JSON, GeoJSON for maps and Prometheus metrics, described on the page "Use this data in your own program".

How the verdicts are made, and why: [docs/how-it-decides.md](docs/how-it-decides.md).

## Before you run your own

The CoreScope servers belong to volunteers. This site reads them slowly on purpose, but every copy of it reads them again. One site for a whole community is better than one each; if somebody near you runs one, use its API. If you run one for others, tell the people behind the servers first. The servers and the pace are in [app/sources.py](app/sources.py).

The site covers Finland best: some conclusions and the check for "hill, or trees and buildings" work only there. For another region, change `app/sources.py` and `content/borders.json`.

## Install

### Docker

```
cp .env.example .env
docker compose up -d --build
```

Then open http://localhost:8768. The first reading takes about a minute; the links between relays fill in over the following hours, because they are read slowly. The history is in the volume `data`.

### Without Docker

On a Linux computer with systemd and Python 3.14, as a normal user:

```
cp .env.example .env
./deploy.sh
```

This installs the user service `kuvastin`. Run `loginctl enable-linger` once if it should also run when you are not logged in.

## Settings

All settings are in `.env`; [.env.example](.env.example) explains each one with an example. The ones most people need:

| Setting | What it does | ex. |
|---|---|---|
| `LISTEN_HOST` | Address the site answers on. The default lets in only this computer, so nothing is open by accident. | `10.0.0.20` |
| `BASE_URL` | Address people use. Links in alerts and link previews need it. | `https://mesh.example.org` |
| `FORWARDED_ALLOW_IPS` | Address of your reverse proxy. Without it all visitors look like one and share the hourly limits. | `10.0.0.50` |
| `WATCH_KEYS`, `ALERT_TO`, `SMTP_HOST` | E-mail when one of your own relays changes state. | see the file |
| `BACKUP_REMOTE` | A private git repository for a nightly copy of the history (only without Docker). | see the file |

**Behind a reverse proxy:** the proxy must pass on the original `Host` and send `X-Forwarded-For` and `X-Forwarded-Proto`. Use https if you can: browsers allow notifications and the position button only there.

## What it stores

- What the CoreScope servers publish: relays, links and messages of public channels. Messages are kept for 7 days. Sender names in them are shown, also for wardriving, because the radios send them in the open.
- Antenna heights that visitors enter. Upcoming: the owner of a relay registers it by letting it announce a code, signed with the relay's own key, and from then on only they can change the height. The site will keep a hash of their secret, no name and no address.
- A GPS file opened on the wardriving page, your trail on the map and the relays you mark as yours stay in your browser.

## Limits

- Everything rests on packets that listening stations overheard. A trace in the MeshCore app is the proof that a route works.
- Uptime, firmware, noise and voltage are known only for relays that are also listening stations.
- MeshCore only for now. Records in the API name their network, so that Meshtastic can be added.

## Suggestions

Suggestions are welcome as [issues](../../issues/new/choose): ideas, wrong verdicts and unclear wording alike. There is a form for problems and one for ideas, and neither needs any programming. Security problems go through a [private report](SECURITY.md) instead.

## Development

```
python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
.venv/bin/python -m pytest -q tests
node --test tests/*.mjs
npx stylelint "web/*.css"
```

`app/` is Python ([FastAPI](https://fastapi.tiangolo.com/)), `web/` plain JavaScript without a build step. See [CONTRIBUTING.md](CONTRIBUTING.md).

## The name

> *Kerro, kerro kuvastin,*
> *onko noodi kuuluvin?*
>
> Mirror, mirror, tell me clear: is my node the best to hear?

Once upon a time, in the middle of winter, when the snowflakes fell like feathers, there was a queen who owned a mirror. Every morning she asked it who was the fairest in the land. The mirror had one awkward habit: it told the truth. The Brothers Grimm wrote the tale down in [1812](https://de.wikisource.org/wiki/Sneewittchen_%28Schneewei%C3%9Fchen%29_%281812%29), and in Finnish the question became a rhyme that every child knows: *Kerro, kerro kuvastin, ken on maassa kaunehin?*

*Kuvastin* is an [old and rather solemn word](https://www.kielitoimistonsanakirja.fi/kuvastin) for a mirror. Everyday Finnish says *peili* and leaves *kuvastin* to queens and poets. In equally old English it is a looking glass.

The people who run the internet have looking glasses too. A network cannot see itself from the outside, so operators open a small window for each other: a web page that shows [which routes their own routers see](https://en.wikipedia.org/wiki/Looking_Glass_server). You look into somebody else's glass to find out how the world sees you. The idea is common enough to have [an RFC of its own](https://www.rfc-editor.org/info/rfc8522/).

Now picture a small box on a Finnish roof, in the snow, with an antenna and no idea whether anyone can hear it. Asking the box is no use, because it only knows that it spoke. Somebody else must have been listening. All over the country somebody is, and [CoreScope](https://github.com/Kpa-clawbot/CoreScope) gathers what they hear. Kuvastin is the glass you hold up to it.

It tries to keep the mirror's good habit. Sometimes the answer is that your relay is fine here, but another one, over the seven hills, is heard a thousand times better. The queen took that badly and sent a huntsman. We suggest trying the other wall first.

And when the glass is dark, it says so: "can't tell" is an answer too.

## Thanks

- [CoreScope](https://github.com/Kpa-clawbot/CoreScope) and the people who run its servers and listening stations. This site has none of its code.
- [Ridgehop](https://github.com/Joaquincuevas/ridgehop), the terrain calculation.
- [MapLibre GL JS](https://github.com/maplibre/maplibre-gl-js), [supercluster](https://github.com/mapbox/supercluster), [OpenFreeMap](https://openfreemap.org/), [OpenStreetMap](https://www.openstreetmap.org/copyright), [Natural Earth](https://www.naturalearthdata.com/), [Lucide](https://lucide.dev/) icons and [Noto Sans](https://fonts.google.com/noto/specimen/Noto+Sans).
- Height maps: [Copernicus GLO-30](https://dataspace.copernicus.eu/explore-data/data-collections/copernicus-contributing-missions/collections-description/COP-DEM), and the elevation model of the [National Land Survey of Finland](https://www.maanmittauslaitos.fi/en/maps-and-spatial-data/datasets-and-interfaces/product-descriptions/elevation-model-10-m) through [Paituli](https://paituli.csc.fi/).

## Version

Versions are dates with a letter for each release that day, ex. `2026.12.27d`. The bottom of every page shows it. Changes: [CHANGELOG.md](CHANGELOG.md).

## License

[CC BY-NC-SA 4.0](https://creativecommons.org/licenses/by-nc-sa/4.0/), full text in [LICENSE](LICENSE). In short, and the full text decides:

- **Say where it comes from.** Keep the credit "Kuvastin", a link to this repository and to the licence, and say what you changed.
- **Share your changes alike.** If you pass on a changed version, it carries this same licence. Please publish its source too: the licence does not spell that out for software, so this is a request.
- **Not for commercial use.**

This makes the source open to read and change, but it is not "open source" in the sense of the [Open Source Definition](https://opensource.org/osd), which allows commercial use.

The parts in `web/vendor/` and `app/brand/` keep their own licences, which are next to them. Not affiliated with MeshCore or CoreScope.
