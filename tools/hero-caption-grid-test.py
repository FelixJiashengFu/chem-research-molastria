#!/usr/bin/env python3
"""Headless Chromium regression test for CSS Grid hero caption sizing.

Verifies that sizing .st-foot with stacked CSS Grid sizers:
1. Triggers zero forced HTMLElement.prototype.offsetHeight reads on .st-foot
   across initial load, document.fonts.ready, and a 1280px -> 900px resize
   in both zh-CN and en.
2. Keeps #st-plate height constant across all 12 figure plates in both zh-CN
   and en at 1280px, 900px, and 320px viewports.
3. Mounts 12 aria-hidden .st-foot-sizer nodes without extra <h2> headings or
   .ico-ext icons (avoiding ghost arrows during WebGL page curl snapshots).

Usage:
    python3 tools/hero-caption-grid-test.py
    python3 tools/hero-caption-grid-test.py --screenshots /tmp/hero-grid-shots
"""
from __future__ import annotations

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import sys
import threading
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_DIR = ROOT / "public"
LOCAL_HOSTS = {"127.0.0.1", "localhost"}

INSTRUMENT_OFFSET_HEIGHT = """
(() => {
  const desc = Object.getOwnPropertyDescriptor(HTMLElement.prototype, 'offsetHeight');
  window.__stFootOffsetHeightReads = 0;
  window.__stFootReadRaw = (el) => desc.get.call(el);
  Object.defineProperty(HTMLElement.prototype, 'offsetHeight', {
    configurable: true,
    get() {
      if (this.classList && this.classList.contains('st-foot')) {
        window.__stFootOffsetHeightReads++;
      }
      return desc.get.call(this);
    },
  });
})();
"""


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        pass


def start_server() -> tuple[ThreadingHTTPServer, str]:
    handler = partial(QuietHandler, directory=str(PUBLIC_DIR))
    server = ThreadingHTTPServer(("127.0.0.1", 0), handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    return server, f"http://127.0.0.1:{server.server_port}"


def launch_browser(p):
    chrome = os.getenv("E2E_CHROME") or os.getenv("CHROME_PATH")
    if not chrome:
        chrome = next((p for p in ("/usr/bin/google-chrome", "/usr/bin/chromium",
                      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome") if Path(p).is_file()), None)
    return p.chromium.launch(headless=True, executable_path=chrome, args=["--use-gl=angle", "--use-angle=swiftshader"])


def stub_external_routes(context) -> None:
    def handle_route(route) -> None:
        parsed = urlparse(route.request.url)
        host = (parsed.hostname or "").lower()
        if parsed.scheme == "http" and host in LOCAL_HOSTS:
            route.continue_()
            return
        route.fulfill(
            status=200,
            content_type="application/json",
            headers={"Access-Control-Allow-Origin": "*"},
            body=json.dumps({}),
        )

    context.route("**/*", handle_route)


def wait_for_hero(page, lang: str) -> None:
    if lang == "en":
        page.wait_for_function(
            "() => document.getElementById('hero-stage')?.classList.contains('is-live')"
            " && !document.documentElement.dataset.i18n"
            " && document.documentElement.lang === 'en'"
            " && document.querySelectorAll('#st-belt .st-chip').length === 24",
            timeout=15000,
        )
    else:
        page.wait_for_function(
            "() => document.getElementById('hero-stage')?.classList.contains('is-live')"
            " && document.documentElement.lang === 'zh-CN'"
            " && document.querySelectorAll('#st-belt .st-chip').length === 24",
            timeout=15000,
        )


def check_plate_heights(page, label: str) -> int:
    heights = page.evaluate(
        """() => {
            const plate = document.getElementById('st-plate');
            const foot = document.querySelector('.st-foot');
            const live = document.querySelector('.st-foot-live');
            const go = document.getElementById('st-go');
            const out = [];
            for (let i = 0; i < 12; i++) {
                const chip = document.querySelector(`.st-chip[data-i="${i}"]`);
                chip.click();
                const footRect = foot.getBoundingClientRect();
                const liveRect = live.getBoundingClientRect();
                const goRect = go.getBoundingClientRect();
                out.push({
                    i,
                    no: document.getElementById('st-no').textContent,
                    plateH: Math.round(plate.getBoundingClientRect().height),
                    footH: Math.round(footRect.height),
                    liveH: Math.round(liveRect.height),
                    goBottomGap: Math.round(liveRect.bottom - goRect.bottom),
                });
            }
            return out;
        }"""
    )
    unique_plate_heights = {row["plateH"] for row in heights}
    unique_foot_heights = {row["footH"] for row in heights}
    assert len(unique_plate_heights) == 1, f"{label}: #st-plate height varied across plates: {heights}"
    assert len(unique_foot_heights) == 1, f"{label}: .st-foot height varied across plates: {heights}"
    for row in heights:
        assert abs(row["goBottomGap"]) <= 1, f"{label}: #st-go not aligned to bottom of .st-foot-live: {row}"
    return heights[0]["plateH"]


def verify_locale(browser, base_url: str, lang: str, shots_dir: Path | None) -> dict:
    qs = "?lang=en" if lang == "en" else ""
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, color_scheme="light")
    stub_external_routes(ctx)
    page = ctx.new_page()
    errors: list[str] = []
    page.on("pageerror", lambda err: errors.append(str(err)))
    page.add_init_script(INSTRUMENT_OFFSET_HEIGHT)

    page.goto(f"{base_url}/index.html{qs}", wait_until="networkidle")
    wait_for_hero(page, lang)
    page.evaluate("() => document.fonts?.ready")
    page.wait_for_timeout(150)

    initial = page.evaluate(
        """() => {
            const foot = document.querySelector('.st-foot');
            const footStyle = getComputedStyle(foot);
            const sizers = [...foot.querySelectorAll('.st-foot-sizer')];
            const live = foot.querySelector('.st-foot-live');
            const plate = document.getElementById('st-plate');
            return {
                reads: window.__stFootOffsetHeightReads,
                footDisplay: footStyle.display,
                footInlineMinHeight: foot.style.minHeight,
                hasLive: Boolean(live && live.querySelector('#st-q') && live.querySelector('#st-cap') && live.querySelector('#st-go')),
                sizerCount: sizers.length,
                allAriaHidden: sizers.every((s) => s.getAttribute('aria-hidden') === 'true'),
                allHiddenVis: sizers.every((s) => getComputedStyle(s).visibility === 'hidden'),
                allPointerNone: sizers.every((s) => getComputedStyle(s).pointerEvents === 'none'),
                sizerH2Count: foot.querySelectorAll('.st-foot-sizer h2').length,
                footH2Count: foot.querySelectorAll('h2').length,
                sizerIcoExtCount: foot.querySelectorAll('.st-foot-sizer .ico-ext').length,
                plateH1280: window.__stFootReadRaw(plate),
                footH1280: window.__stFootReadRaw(foot),
            };
        }"""
    )

    assert initial["reads"] == 0, f"{lang}: expected 0 .st-foot offsetHeight reads on load/fonts.ready, got {initial}"
    assert initial["footDisplay"] == "grid", f"{lang}: expected .st-foot display: grid, got {initial}"
    assert initial["footInlineMinHeight"] == "", f"{lang}: expected no inline min-height on .st-foot, got {initial}"
    assert initial["hasLive"], f"{lang}: expected .st-foot-live wrapping #st-q, #st-cap, #st-go: {initial}"
    assert initial["sizerCount"] == 12, f"{lang}: expected 12 .st-foot-sizer elements, got {initial}"
    assert initial["allAriaHidden"], f"{lang}: every .st-foot-sizer must have aria-hidden=true: {initial}"
    assert initial["allHiddenVis"], f"{lang}: every .st-foot-sizer must have visibility: hidden: {initial}"
    assert initial["allPointerNone"], f"{lang}: every .st-foot-sizer must have pointer-events: none: {initial}"
    assert initial["sizerH2Count"] == 0, f"{lang}: .st-foot-sizer must not contain <h2>: {initial}"
    assert initial["footH2Count"] == 1, f"{lang}: .st-foot should contain exactly 1 <h2>: {initial}"
    assert initial["sizerIcoExtCount"] == 0, f"{lang}: .st-foot-sizer must not contain .ico-ext: {initial}"

    if shots_dir:
        page.locator("#hero-stage").screenshot(path=str(shots_dir / f"hero-grid-{lang}-1280.png"))

    # Resize from 1280px to 900px and confirm 0 forced .st-foot offsetHeight reads.
    page.set_viewport_size({"width": 900, "height": 800})
    page.wait_for_timeout(250)
    after_resize = page.evaluate(
        """() => ({
            reads: window.__stFootOffsetHeightReads,
            plateH900: window.__stFootReadRaw(document.getElementById('st-plate')),
            footH900: window.__stFootReadRaw(document.querySelector('.st-foot')),
        })"""
    )
    assert after_resize["reads"] == 0, f"{lang}: expected 0 .st-foot offsetHeight reads after 1280->900 resize, got {after_resize}"

    if shots_dir and lang == "en":
        page.locator("#hero-stage").screenshot(path=str(shots_dir / "hero-grid-en-900.png"))

    # Pause animations so clicking chips swaps immediately without curl overlap, then verify constant plate height across all 12 plates.
    page.click("#st-pause")
    plate_h_900 = check_plate_heights(page, f"{lang} 900px")

    page.set_viewport_size({"width": 1280, "height": 800})
    page.wait_for_timeout(150)
    plate_h_1280 = check_plate_heights(page, f"{lang} 1280px")

    page.set_viewport_size({"width": 320, "height": 800})
    page.wait_for_timeout(150)
    plate_h_320 = check_plate_heights(page, f"{lang} 320px")

    # Resume animations and verify WebGL page curl still runs cleanly without errors.
    page.set_viewport_size({"width": 1280, "height": 800})
    page.wait_for_timeout(100)
    page.click("#st-pause")
    page.click("#st-next")
    page.wait_for_timeout(250)
    final_reads = page.evaluate("() => window.__stFootOffsetHeightReads")
    assert final_reads == 0, f"{lang}: expected 0 .st-foot offsetHeight reads after page turn, got {final_reads}"

    assert not errors, f"{lang}: page errors detected: {errors}"
    ctx.close()
    return {
        "lang": lang,
        "reads": final_reads,
        "plateH1280": plate_h_1280,
        "footH1280": initial["footH1280"],
        "plateH900": plate_h_900,
        "footH900": after_resize["footH900"],
        "plateH320": plate_h_320,
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--screenshots", type=Path, default=None, help="Directory to save verification PNG screenshots")
    args = parser.parse_args()
    if args.screenshots:
        args.screenshots.mkdir(parents=True, exist_ok=True)

    server, base_url = start_server()
    try:
        with sync_playwright() as p:
            browser = launch_browser(p)
            try:
                for lang in ("zh-CN", "en"):
                    res = verify_locale(browser, base_url, lang, args.screenshots)
                    print(
                        f"PASS {lang}: reads={res['reads']} "
                        f"1280px(plate={res['plateH1280']}px, foot={res['footH1280']}px) "
                        f"900px(plate={res['plateH900']}px, foot={res['footH900']}px) "
                        f"320px(plate={res['plateH320']}px)"
                    )
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
