"""Download the self-hosted web fonts into ``frontend/assets/fonts/``.

The fonts are served by our own application instead of Google's servers, so visitors' IP
addresses are not shared with a third party and the app works without internet access.
All families are licensed under the SIL Open Font License; the license files are downloaded next
to the fonts, as the license requires.

- FiraGO is the interface font. Its Latin, Georgian, Cyrillic and Greek letters were drawn as one
  family. It is not on Google Fonts, so it comes from its own repository and is cut into subsets.
- Kalam is the handwriting in the marked example.
- Noto Sans is the fallback for rarer letters and the source of the PDF fonts.

Run from the project root only when the font selection changes:
    uv run --with fonttools --with brotli python scripts/download_fonts.py
"""

import re
import urllib.request
from io import BytesIO
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont

FONTS_DIR = Path(__file__).resolve().parents[1] / "frontend" / "assets" / "fonts"

CSS_URL = (
    "https://fonts.googleapis.com/css2"
    "?family=Noto+Sans:wght@400..700"
    "&family=Noto+Sans+Georgian:wght@400..700"
    "&family=Source+Code+Pro:wght@500"
    "&family=Kalam"
    "&display=swap"
)
# Google serves WOFF2 (the smallest format) only to browsers that support it.
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/140.0 Safari/537.36"
)

# (family, character subset) pairs we need: English text, extended Latin, Georgian, code.
WANTED_SUBSETS = {
    ("Noto Sans", "latin"),
    ("Noto Sans", "latin-ext"),
    ("Noto Sans Georgian", "georgian"),
    ("Source Code Pro", "latin"),
    ("Kalam", "latin"),
}

FIRAGO_URL = (
    "https://raw.githubusercontent.com/bBoxType/FiraGO/5bbcb9d066ab563686ed1de1e6f62eec0148e82d"
)
FIRAGO_WEIGHTS = {400: "Regular", 500: "Medium", 600: "SemiBold"}
FIRAGO_SUBSETS = {
    # Latin, punctuation, Greek letters for formulas, currency, arrows and mathematical signs.
    "latin": "U+0000-024F, U+02B0-02FF, U+0370-03FF, U+1E00-1EFF, U+2000-206F, U+2070-209F, "
    "U+20A0-20BF, U+2100-218F, U+2190-21FF, U+2200-22FF, U+25A0-25FF",
    "georgian": "U+0589, U+10A0-10FF, U+1C90-1CBF, U+2D00-2D2F",
    "cyrillic": "U+0400-052F",
}

LICENSES = {
    "firago": f"{FIRAGO_URL}/OFL.txt",
    "kalam": "https://raw.githubusercontent.com/google/fonts/main/ofl/kalam/OFL.txt",
    "noto-sans": "https://raw.githubusercontent.com/google/fonts/main/ofl/notosans/OFL.txt",
    "noto-sans-georgian": "https://raw.githubusercontent.com/google/fonts/main/ofl/notosansgeorgian/OFL.txt",
    "source-code-pro": "https://raw.githubusercontent.com/google/fonts/main/ofl/sourcecodepro/OFL.txt",
}

FONT_FACE = re.compile(r"/\* (?P<subset>[a-z-]+) \*/\s*@font-face \{(?P<body>[^}]*)\}")


def fetch(url: str) -> bytes:
    if not url.startswith("https://"):
        raise ValueError(f"Refusing non-HTTPS URL: {url}")
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT})  # noqa: S310
    with urllib.request.urlopen(request, timeout=30) as response:  # noqa: S310
        data: bytes = response.read()
        return data


def css_value(body: str, name: str) -> str:
    match = re.search(rf"{name}:\s*([^;]+);", body)
    if match is None:
        raise ValueError(f"@font-face block without {name}")
    return match.group(1).strip()


def slugify(family: str) -> str:
    return family.lower().replace(" ", "-")


def codepoints(ranges: str) -> list[int]:
    found: list[int] = []
    for part in ranges.split(","):
        first, _, last = part.strip().removeprefix("U+").partition("-")
        found.extend(range(int(first, 16), int(last or first, 16) + 1))
    return found


def firago_faces() -> list[str]:
    faces: list[str] = []
    for weight, style in FIRAGO_WEIGHTS.items():
        source = fetch(f"{FIRAGO_URL}/Fonts/FiraGO_TTF_1001/Roman/FiraGO-{style}.ttf")
        for name, ranges in FIRAGO_SUBSETS.items():
            font = TTFont(BytesIO(source))
            options = subset.Options()
            options.layout_features = ["kern", "mark", "mkmk", "ccmp", "locl", "tnum", "lnum"]
            subsetter = subset.Subsetter(options)
            subsetter.populate(unicodes=codepoints(ranges))
            subsetter.subset(font)
            font.flavor = "woff2"
            filename = f"firago-{name}-{weight}.woff2"
            font.save(FONTS_DIR / filename)
            print(f"built {filename}")
            faces.append(
                "@font-face {\n"
                "  font-family: 'FiraGO';\n"
                "  font-style: normal;\n"
                f"  font-weight: {weight};\n"
                "  font-display: swap;\n"
                f"  src: url('./{filename}') format('woff2');\n"
                f"  unicode-range: {ranges};\n"
                "}\n"
            )
    return faces


def main() -> None:
    FONTS_DIR.mkdir(parents=True, exist_ok=True)
    css = fetch(CSS_URL).decode("utf-8")

    faces: list[str] = []
    for match in FONT_FACE.finditer(css):
        subset, body = match.group("subset"), match.group("body")
        family = css_value(body, "font-family").strip("'\"")
        if (family, subset) not in WANTED_SUBSETS:
            continue

        source = re.search(r"url\((https://[^)]+\.woff2)\)", body)
        if source is None:
            raise ValueError(f"No WOFF2 source for {family} ({subset})")
        filename = f"{slugify(family)}-{subset}.woff2"
        (FONTS_DIR / filename).write_bytes(fetch(source.group(1)))
        print(f"downloaded {filename}")

        faces.append(
            "@font-face {\n"
            f"  font-family: '{family}';\n"
            f"  font-style: {css_value(body, 'font-style')};\n"
            f"  font-weight: {css_value(body, 'font-weight')};\n"
            "  font-display: swap;\n"
            f"  src: url('./{filename}') format('woff2');\n"
            f"  unicode-range: {css_value(body, 'unicode-range')};\n"
            "}\n"
        )

    if len(faces) != len(WANTED_SUBSETS):
        raise RuntimeError(f"Expected {len(WANTED_SUBSETS)} font files, found {len(faces)}")

    faces = firago_faces() + faces
    header = "/* Generated by scripts/download_fonts.py — do not edit by hand. */\n\n"
    (FONTS_DIR / "fonts.css").write_text(header + "\n".join(faces), encoding="utf-8", newline="\n")

    for slug, url in LICENSES.items():
        (FONTS_DIR / f"LICENSE-{slug}.txt").write_bytes(fetch(url))
    print(f"wrote fonts.css and {len(LICENSES)} license files to {FONTS_DIR}")


if __name__ == "__main__":
    main()
