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
@page { size: letter; margin: 0.7in 0.7in 0.75in;
  @top-left { content: "CS 446 / FINAL PROJECT REPORT"; font: 600 7.5pt 'Segoe UI', Arial, sans-serif; color: #1b5faa; letter-spacing: .06em; }
  @bottom-left { content: "Luna Terminal · Patrick Valdivia"; font: 7.5pt 'Segoe UI', Arial, sans-serif; color: #6b7280; }
  @bottom-right { content: counter(page); font: 7.5pt 'Segoe UI', Arial, sans-serif; color: #6b7280; } }
body { font: 9.6pt/1.45 'Segoe UI', Arial, sans-serif; color: #1f2937; }
h1 { font-size: 22pt; margin: 0 0 2pt; color: #111827; }
h1 + p { color: #4b5563; margin-top: 0; }
h2 { font-size: 13.5pt; color: #111827; margin: 16pt 0 6pt; break-after: avoid; }
h3 { font-size: 10.8pt; color: #1b5faa; margin: 12pt 0 4pt; break-after: avoid; }
p, li { margin: 0 0 6pt; }
a { color: #1b5faa; }
code { font: 8.6pt Consolas, monospace; background: #f1f5f9; padding: 0 2pt; border-radius: 2pt; }
pre { background: #f1f5f9; padding: 6pt 8pt; border-radius: 4pt; break-inside: avoid; }
pre code { background: none; padding: 0; }
table { width: 100%; border-collapse: collapse; margin: 4pt 0 10pt; font-size: 8.3pt; break-inside: auto; }
tr { break-inside: avoid; }
th { background: #1b5faa; color: white; text-align: left; padding: 3.5pt 5pt; font-weight: 600; }
td { padding: 3.5pt 5pt; border-bottom: 1px solid #e5e7eb; vertical-align: top; }
tbody tr:nth-child(even) td { background: #f5f8fc; }
img { display: block; max-width: 100%; margin: 6pt auto 10pt; break-inside: avoid; }
.raw table { font-size: 7.6pt; }
.pb { break-after: page; }
"""


def main():
    markdown = MarkdownIt("commonmark", {"html": True}).enable("table")
    body = markdown.render(SOURCE.read_text(encoding="utf-8")).replace("<!-- pagebreak -->", '<div class="pb"></div>')
    html = (f'<!doctype html><html><head><meta charset="utf-8"><base href="{SOURCE.parent.as_uri()}/">'
            f"<title>Luna Terminal: CS 446 Final Project Report</title><style>{CSS}</style></head><body>{body}</body></html>")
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
