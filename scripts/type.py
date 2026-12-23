"""Writes packages/life/type.blood and packages/screen/fonts: icon characters, and the real width of each letter in each font.

  uv run --with 'fonttools[woff]==4.60.1' python scripts/type.py <folder with icons-full.ttf, icons.codepoints and the @fontsource packages>
"""

import re
import sys
from pathlib import Path

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib.instancer import instantiateVariableFont

ROOT = Path(__file__).resolve().parents[1]
LIFE = ROOT / "packages/life"
SCREEN = ROOT / "packages/screen"
FACES = {
    "TITLE": ("title", "outfit/package/files/outfit-latin-600-normal.woff2"),
    "TEXT": ("text", "geist-sans/package/files/geist-sans-latin-400-normal.woff2"),
    "STRONG": ("strong", "geist-sans/package/files/geist-sans-latin-600-normal.woff2"),
    "CODE": ("code", "geist-mono/package/files/geist-mono-latin-400-normal.woff2"),
}


def main(source: Path) -> None:
    points = dict(line.split() for line in (source / "icons.codepoints").read_text().splitlines())
    names = sorted(set(re.findall(r"\bICON_([A-Z_]+)\b", (SCREEN / "view.blood").read_text())))
    lines = ["// Written by scripts/type.py. Do not edit.", "namespace life", ""]
    lines += [f'pub const ICON_{name}: str = "{chr(int(points[name.lower()], 16))}"' for name in names]
    lines.append("")

    icons = instantiateVariableFont(TTFont(source / "icons-full.ttf"), {"FILL": 0, "GRAD": 0, "opsz": 20, "wght": 400})
    options = subset.Options()
    options.layout_features = []
    cut = subset.Subsetter(options)
    cut.populate(unicodes=[int(points[name.lower()], 16) for name in names])
    cut.subset(icons)
    save(icons, "icons")

    for name, (file, path) in FACES.items():
        font = TTFont(source / path)
        letters, advances, em = font.getBestCmap(), font["hmtx"], font["head"].unitsPerEm
        row = ", ".join(str(round(advances[letters[c]][0] * 1000 / em)) for c in range(32, 127))
        lines.append(f"priv const {name}_WIDTHS: [u16; 95] = [{row}]")
        save(font, file)
    (LIFE / "type.blood").write_text("\n".join(lines) + "\n", encoding="utf-8")


def save(font: TTFont, name: str) -> None:
    for flavor, suffix in (("woff2", "woff2"), (None, "ttf")):
        font.flavor = flavor
        font.save(SCREEN / f"fonts/{name}.{suffix}")


main(Path(sys.argv[1]))
