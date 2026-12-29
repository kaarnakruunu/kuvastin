# How the site decides, and why

Written: 2026-12-27. Updated: 2026-12-29

Every verdict comes from data that others can read too: what CoreScope's listening stations overheard. The rules are in [app/logic.py](../app/logic.py).

| Rule | Why |
|---|---|
| Alive = announced itself OR passed something on | Announcements alone gave mostly false alarms on another network: https://github.com/Kpa-clawbot/CoreScope/issues/1845 |
| "Not sure" before "Probably down"; limits follow each relay's own rhythm | The default announcement interval is now up to 47 h, so a quiet day proves nothing |
| A silence is normal up to twice the relay's usual time between announcements, at least 3 h and at most 36 h | One announcement may go missing. With a flat 3 h, 92 % of the Finnish "Not sure" from 23 to 29 December 2026 ended in "Working"; this rule avoids 72 % of those |
| A relay heard in at least 80 % of all hours that is then silent for 4 h or more, and at least twice its longest other silence, gets a warning, and the time counts as probably down | Only when other busy relays were heard during those hours; otherwise the listening was at fault. We can say it only afterwards |
| Restarts: a warning from 3 in 7 days, or when the voltage was under 3.3 V | One or two are usual around an update. CoreScope calls under 3.3 V low |
| "Probably down" only if its neighbours are still heard | If they are silent too, the listening side may be the fault |
| No verdict and no alert while CoreScope itself is blind; many relays failing at once sends nothing | Nobody should be told their relay died because a server did |
| A silent companion is never a fault | It transmits only when its user does |
| One-way link: at least 100 packets there in 7 days and under 10 (or 2 %) back, and both ends busy enough that silence means something | Counts come from overheard forwarding. A relay stays quiet when another passed the packet first, so this is a strong sign, not proof |
| "Too little to judge" for links under 10 packets one way that miss the rule above | Otherwise every rare link would look one-way |
| Trouble = probably down, hears or is heard badly, wrong clock, or another warning on its page. "Not sure" and "can't tell" are not trouble | They only mean we have to wait. Wrong clocks are kept out of the first view: they are so common that they would hide the rest |
| "Probably down" needs silence on every server that knows the relay | The Estonian server still heard relays the Finnish one had lost |
| A server in another country counts a relay as passing on packets only when it is certain which relay it was | Path IDs can be one byte long, and then several relays share one. On 28 December 2026, 115 relays in Denmark and Sweden looked alive only through another server; for 110 of them all it had was a one-byte ID. Such a server's packet count is not used either: it says at most "at least one" |
| Map: relays closer than 64 px become a number, groups of 3 to 7 fan out with a line to the real place, from zoom 15 nothing is grouped | The usual pattern (Leaflet.markercluster, Google Maps, MapLibre's own example); always fanning out small groups is ours, so names can be read without tapping |
| Your own relays, and the hops of a route, are never inside a number. The ends of the ten most used links come next, while there is room within 70 px | They are what you came to look for; pushed further they would look like they stand in another town |
| Critical / important from "who loses every known path without it" | CoreScope's own grade changed from B to C within one day for the same relay |
| Route: a link is "often" from 100 packets in 7 days, "rarely" below 10; there and back are judged separately | Radio links are often one-sided, and the answer picks its own way back |
| Wall: a wall sees 85° to each side of straight ahead; a corner must win by 10 points to be suggested over a single wall | A building blocks most of what is behind it; a corner is harder to mount on, so it has to be worth it |
| Wall: relays that are down do not count, relays the owner names count as much as the busiest neighbour | Today's traffic only shows what today's spot can reach |
| Relays silent for over 14 days are "Long silent" and left out of the counts and the map | CoreScope still lists hundreds of them |
| Companions are not drawn on the map | They are people, though many publish a position |

## Hills in the way

- The site blames the ground only for weak links that were counted, and only when the ground rises at least 20 m above the straight line between the antennas. Packets always win: a link that works is never blamed on a hill. Hills decide mostly whether two relays hear each other at all, and much less how well, so the wording stays "may play a part".
- The usual height map includes treetops and roofs. Between two Finnish relays the site also reads a map of the bare ground. If the path is free there, it says "trees or buildings" instead of a hill.
- Antennas are taken to be 15 m above the ground until somebody gives the real height.

## Planner: how likely is it to be heard?

The words are counted, not guessed. For pairs of working Finnish relays at most 60 km apart, the calculated signal to spare was compared with whether they really exchanged packets within 7 days:

| dB to spare | Heard at all | Word on the site |
|---|---|---|
| 40 or more | 79 % | likely |
| 30 to 40 | 52 % | possible |
| 20 to 30 | 43 % | possible |
| 10 to 20 | 20 % | unlikely |
| 0 to 10 | 10 % | not shown |

Packets nobody overheard are missing from this count, so the real shares are somewhat higher.

## Conclusions on a relay's page

Each one has a value, a reference, a percentage, a word for it, how sure the site is, and what to do. The references are the relay's own six days before, ten busy Finnish relays, and all working Finnish relays. With too little data there is no conclusion.
