"""Preview pictures for shared links, 1200 x 630: what a chat program shows under the address."""
import functools
import io
import pathlib

from PIL import Image, ImageDraw, ImageFont

HERE = pathlib.Path(__file__).with_name("brand")
WIDE, HIGH, EDGE = 1200, 630, 72
INK, QUIET = "#efefef", "#ababab"                                                  # the dark theme of web/tokens.css
TONE = {"up": "#53c556", "unsure": "#fbb315", "down": "#f27a7a", "unknown": "#ababab"}


@functools.cache
def font(size, bold=False):
    return ImageFont.truetype(HERE / f"NotoSans-{'Bold' if bold else 'Regular'}.ttf", size)


@functools.lru_cache(2048)
def drawable(ch):
    """The font has no emoji: they are left out rather than shown as empty boxes."""
    f = font(40)
    if "\ufe00" <= ch <= "\ufe0f":        # "show the sign before me as an emoji"
        return False
    return ch == " " or (ch.isprintable() and bytes(f.getmask(ch)) != bytes(f.getmask("\uffff")) and f.getlength(ch) > 0)


def clean(text):
    return " ".join("".join(ch for ch in text if drawable(ch)).split())


def lines(text, f, width, most):
    """Breaks at spaces, cuts a word that is too long, and ends in an ellipsis when there is more."""
    out, now = [], ""
    for word in text.split():
        while f.getlength(word) > width:
            cut = next(i for i in range(len(word) - 1, 0, -1) if f.getlength(word[:i]) <= width)
            out += [now, word[:cut]] if now else [word[:cut]]
            now, word = "", word[cut:]
        if now and f.getlength(f"{now} {word}") > width:
            out.append(now)
            now = word
        else:
            now = f"{now} {word}".strip()
    out += [now] if now else []
    if len(out) > most:
        last = out[most - 1]
        while f.getlength(last + "…") > width:
            last = last[:-1]
        out = [*out[:most - 1], last.rstrip(" .,") + "…"]
    return out


@functools.lru_cache(128)
def draw(status, title, word, text, foot):
    """One picture. status picks the sign and its colour; None is the site itself."""
    im = Image.open(HERE / f"card-{status or 'site'}.png").convert("RGB")
    d, left = ImageDraw.Draw(im), EDGE + 200
    width, title = WIDE - EDGE - left, clean(title) or "Relay"
    size = next((s for s in (72, 64, 56) if len(lines(title, font(s, True), width, 9)) == 1), 56)
    y = 160
    for f, colour, part, most, gap in ((font(size, True), INK, title, 2, 8), (font(48, True), TONE.get(status, INK), word, 1, 20), (font(36), INK, clean(text), 4 if len(title) < 30 else 3, 0)):
        for row in lines(part, f, width, most):
            d.text((left, y), row, fill=colour, font=f)
            y += round(f.size * 1.3)
        y += gap
    d.text((EDGE, HIGH - 78), foot, fill=QUIET, font=font(28))
    out = io.BytesIO()
    im.save(out, "PNG", optimize=True)
    return out.getvalue()
