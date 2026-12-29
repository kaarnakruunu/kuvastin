# Changelog

Versions are dates (yyyy.mm.dd plus a letter for more than one release on a day).

## 2026.12.29a

- "Not sure" now follows each relay's own rhythm: a silence is normal up to twice its usual time between announcements (3 to 36 hours) instead of a flat 3 hours. In our Finnish history this avoids 72 % of the doubts that ended in "Working". "Probably down" is decided as before.
- New warnings on a relay's page: a long silence of a relay that is normally heard nearly every hour, and frequent restarts or a low supply voltage.
- With several silences in a week the longest is told, not the latest, and a restart of this site no longer hides them for some minutes.
- Such a silence also counts as probably down in the share of time worked.
- The signal at each listening station is kept day by day, because CoreScope forgets it after 7 days. The clock error and the share of packets without a region are kept too.
- Packets passed on are counted by the relay's own server only. A server abroad mixed in relays with the same short ID, so some counts were far too high.
- Corrected: how many bytes of a relay's ID a message carries is chosen by its sender. A relay's own setting covers only its announcements.
- Shows how many packets carry no region: per relay, and per country on the home page.
- A relay's page is shorter: checks with nothing to do are folded, long lists start with fewer rows. It also says why two packet counts differ.

## 2026.12.28b

- A silent relay could still show as "Working" when a server in another country took a relay with the same short ID for it. Such a server's word now counts only when it is certain which relay it was.

## 2026.12.28a

- Every check on a radio's page now says why it matters, not only what is normal.
- Clock: explains what a wrong clock causes, where our 2-minute limit comes from, and that a relay's clock does not affect passing on messages.

## 2026.12.27d

First public version.
