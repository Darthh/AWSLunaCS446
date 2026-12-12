"""Render docs/REPORT.md to output/pdf/Patrick_Valdivia_CS446_Final_Project_Report.pdf with headless Edge or Chrome."""

import shutil
import subprocess
import tempfile
from pathlib import Path

from markdown_it import MarkdownIt

ROOT = Path(__file__).resolve().parents[1]
SOURCE = ROOT / "docs" / "REPORT.md"
OUTPUT = ROOT / "output" / "pdf" / "Patrick_Valdivia_CS446_Final_Project_Report.pdf"
BROWSERS = [
    r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
    r"C:\Program Files\Google\Chrome\Application\chrome.exe",
    "msedge", "google-chrome", "chromium",
]

CSS = """
@page { size: letter; margin: 0.8in 0.85in;
  @bottom-center { content: counter(page); font: 9pt 'Segoe UI', Arial, sans-serif; color: #777; } }
body { font: 10.5pt/1.55 'Segoe UI', Arial, sans-serif; color: #222; }
h1 { font-size: 22pt; margin: 0 0 2pt; color: #111; }
h1 + p { color: #555; margin-top: 0; }
h2 { font-size: 14pt; color: #111; margin: 20pt 0 6pt; break-after: avoid; }
h3 { font-size: 11.5pt; color: #111; margin: 14pt 0 4pt; break-after: avoid; }
p, li { margin: 0 0 7pt; }
a { color: #1a4f8b; }
code { font: 9pt Consolas, monospace; }
pre { background: #f5f5f5; padding: 6pt 8pt; break-inside: avoid; white-space: pre-wrap; }
table { width: 100%; border-collapse: collapse; margin: 6pt 0 12pt; font-size: 9pt; break-inside: auto; }
tr { break-inside: avoid; }
th { text-align: left; font-weight: 600; padding: 4pt 6pt; border-bottom: 1.2px solid #333; }
td { padding: 4pt 6pt; border-bottom: 1px solid #ddd; vertical-align: top; }
img { display: block; max-width: 100%; margin: 8pt auto 12pt; break-inside: avoid; }
.raw table { font-size: 8pt; }
.pb { break-after: page; }
"""


def main():
    # Turn the Markdown report into an HTML page with the print styles above
    markdown = MarkdownIt("commonmark", {"html": True}).enable("table")
    body = markdown.render(SOURCE.read_text(encoding="utf-8")).replace("<!-- pagebreak -->", '<div class="pb"></div>')
    html = (f'<!doctype html><html><head><meta charset="utf-8"><base href="{SOURCE.parent.as_uri()}/">'
            f"<title>Luna Terminal: CS 446 Final Project Report</title><style>{CSS}</style></head><body>{body}</body></html>")
    # Find Edge or Chrome and use it to print the page to PDF
    browser = next((b for b in BROWSERS if Path(b).exists() or shutil.which(b)), None)
    if not browser:
        raise SystemExit("Install Microsoft Edge or Google Chrome to print the PDF.")
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory() as tmp:
        page = Path(tmp) / "report.html"
        page.write_text(html, encoding="utf-8")
        subprocess.run([browser, "--headless=new", "--disable-gpu", "--no-pdf-header-footer",
                        f"--user-data-dir={Path(tmp) / 'profile'}", f"--print-to-pdf={OUTPUT}", page.as_uri()],
                       check=True, capture_output=True, timeout=120)
    print(OUTPUT)


if __name__ == "__main__":
    main()
