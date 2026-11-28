"""Rebuild the self-contained browser edition using only the Python standard library."""
from pathlib import Path

root = Path(__file__).resolve().parent
web = root / "web"
html = (web / "shell.html").read_text(encoding="utf-8")
for marker, filenames in {
    "ENGINE": ["engine.js"],
    "RENDER": ["render.js"],
    "APP": ["locale.js", "sound.js", "app.js"],
}.items():
    placeholder = f"/*INJECT_{marker}*/"
    if html.count(placeholder) != 1:
        raise ValueError(f"Expected exactly one {placeholder} in web/shell.html")
    scripts = [(web / filename).read_text(encoding="utf-8") for filename in filenames]
    html = html.replace(placeholder, "\n" + "\n".join(scripts) + "\n")

(root / "index.html").write_bytes(html.encode("utf-8"))
