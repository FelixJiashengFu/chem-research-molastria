#!/usr/bin/env python3
"""Headless browser regression test for paused homepage hero figure belt CSS.

Verifies that pausing animations via #st-pause (or the #cr-bg backdrop picker)
matches the reduced-motion layout: 12 visible .st-chip buttons, zero visible
aria-hidden duplicates, mask-image: none, and reset .st-track transform/padding.
Also verifies that scrolling .st-belt while paused and resuming via #st-pause
resets scrollLeft and restores the marquee animation and fade mask.

Usage:
    python3 tools/hero-pause-chips-test.py
    python3 tools/hero-pause-chips-test.py --screenshots /tmp/hero-pause-shots
"""
from __future__ import annotations

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import sys
import threading
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_DIR = ROOT / "public"
LOCAL_HOSTS = {"127.0.0.1", "localhost"}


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
    chrome = Path("/usr/bin/google-chrome")
    if chrome.is_file():
        return p.chromium.launch(headless=True, executable_path=str(chrome), args=["--no-sandbox"])
    return p.chromium.launch(headless=True, args=["--no-sandbox"])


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


def wait_for_hero(page) -> None:
    page.wait_for_function(
        "() => document.getElementById('hero-stage')?.classList.contains('is-live')"
        " && !document.documentElement.dataset.i18n"
        " && document.documentElement.lang === 'en'"
        " && document.querySelectorAll('#st-belt .st-chip').length === 24",
        timeout=15000,
    )


def inspect_belt(page) -> dict:
    return page.evaluate(
        """() => {
            const belt = document.getElementById('st-belt');
            const track = belt.querySelector('.st-track');
            const chips = [...belt.querySelectorAll('.st-chip')];
            const isVisible = (el) => {
                const cs = getComputedStyle(el);
                const r = el.getBoundingClientRect();
                return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0;
            };
            const visibleChips = chips.filter(isVisible);
            const hiddenAttrChips = chips.filter((c) => c.getAttribute('aria-hidden') === 'true');
            const visibleHiddenAttr = hiddenAttrChips.filter(isVisible);
            const beltStyle = getComputedStyle(belt);
            const trackStyle = getComputedStyle(track);
            const firstRect = visibleChips[0]?.getBoundingClientRect() || null;
            const beltRect = belt.getBoundingClientRect();
            return {
                logoMotion: document.documentElement.dataset.logoMotion || null,
                pausePressed: document.getElementById('st-pause')?.getAttribute('aria-pressed'),
                totalChips: chips.length,
                visibleCount: visibleChips.length,
                visibleAriaHiddenCount: visibleHiddenAttr.length,
                maskImage: beltStyle.maskImage || beltStyle.webkitMaskImage,
                overflowX: beltStyle.overflowX,
                scrollLeft: belt.scrollLeft,
                trackAnimationName: trackStyle.animationName,
                trackTransform: trackStyle.transform,
                trackPadding: trackStyle.padding,
                firstChipText: visibleChips[0]?.textContent?.trim() || '',
                firstChipLeftOffset: firstRect ? Math.round(firstRect.left - beltRect.left) : null,
            };
        }"""
    )


def assert_paused_state(state: dict, label: str) -> None:
    assert state["visibleCount"] == 12, f"{label}: expected 12 visible chips, got {state}"
    assert state["visibleAriaHiddenCount"] == 0, f"{label}: expected 0 visible aria-hidden chips, got {state}"
    assert state["maskImage"] == "none", f"{label}: expected mask-image: none, got {state}"
    assert state["overflowX"] == "auto", f"{label}: expected overflow-x: auto, got {state}"
    assert state["trackAnimationName"] == "none", f"{label}: expected track animation: none, got {state}"
    assert state["trackTransform"] == "none", f"{label}: expected track transform: none, got {state}"
    assert state["trackPadding"] == "6px", f"{label}: expected track padding: 6px, got {state}"
    assert state["firstChipLeftOffset"] is not None and state["firstChipLeftOffset"] >= 0, (
        f"{label}: first chip appears clipped at left edge: {state}"
    )


def assert_running_state(state: dict, label: str) -> None:
    assert state["logoMotion"] is None, f"{label}: expected data-logo-motion cleared, got {state}"
    assert state["pausePressed"] == "false", f"{label}: expected aria-pressed=false, got {state}"
    assert state["visibleCount"] == 24, f"{label}: expected 24 visible chips while running, got {state}"
    assert state["visibleAriaHiddenCount"] == 12, f"{label}: expected 12 visible aria-hidden chips, got {state}"
    assert state["maskImage"] != "none" and "linear-gradient" in state["maskImage"], (
        f"{label}: expected active linear-gradient mask, got {state}"
    )
    assert state["trackAnimationName"] == "st-belt", f"{label}: expected st-belt animation, got {state}"
    assert state["scrollLeft"] == 0, f"{label}: expected scrollLeft=0 after resuming, got {state}"


def check_manual_pause_and_resume(browser, base_url: str, shots_dir: Path | None) -> None:
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, color_scheme="light")
    stub_external_routes(ctx)
    page = ctx.new_page()
    errors: list[str] = []
    page.on("pageerror", lambda err: errors.append(str(err)))

    page.goto(f"{base_url}/index.html?lang=en", wait_until="networkidle")
    wait_for_hero(page)

    # Confirm initial running state.
    running = inspect_belt(page)
    assert_running_state(running, "initial running")

    # Click #st-pause to pause motion.
    page.click("#st-pause")
    page.evaluate("() => document.activeElement?.blur()")
    paused = inspect_belt(page)
    assert paused["logoMotion"] == "off", paused
    assert paused["pausePressed"] == "true", paused
    assert_paused_state(paused, "after #st-pause click")

    if shots_dir:
        page.screenshot(path=str(shots_dir / "hero-belt-paused-en.png"))
        page.locator("#hero-stage").screenshot(path=str(shots_dir / "hero-stage-paused-en.png"))

    # Scroll .st-belt while paused, then resume via #st-pause and confirm scrollLeft resets.
    scrolled = page.evaluate(
        """() => {
            const belt = document.getElementById('st-belt');
            belt.scrollLeft = 240;
            return belt.scrollLeft;
        }"""
    )
    assert scrolled > 0, f"expected #st-belt to scroll while paused, got scrollLeft={scrolled}"

    page.click("#st-pause")
    page.evaluate("() => document.activeElement?.blur()")
    resumed = inspect_belt(page)
    assert_running_state(resumed, "after #st-pause resume")

    if shots_dir:
        page.locator("#hero-stage").screenshot(path=str(shots_dir / "hero-stage-resumed-en.png"))

    # Toggle via backdrop picker (#cr-bg -> input[data-logo-motion]).
    page.click("#cr-bg")
    page.wait_for_selector(".cr-bgpick[data-open=true]")
    page.uncheck(".cr-bgpick input[data-logo-motion]")
    page.keyboard.press("Escape")
    picker_paused = inspect_belt(page)
    assert picker_paused["logoMotion"] == "off", picker_paused
    assert picker_paused["pausePressed"] == "true", picker_paused
    assert_paused_state(picker_paused, "after #cr-bg uncheck")

    page.click("#cr-bg")
    page.wait_for_selector(".cr-bgpick[data-open=true]")
    page.check(".cr-bgpick input[data-logo-motion]")
    page.keyboard.press("Escape")
    picker_resumed = inspect_belt(page)
    assert_running_state(picker_resumed, "after #cr-bg re-check")

    assert not errors, f"page errors during pause/resume check: {errors}"
    ctx.close()


def check_reduced_motion_parity(browser, base_url: str) -> None:
    ctx = browser.new_context(
        viewport={"width": 1280, "height": 800},
        color_scheme="light",
        reduced_motion="reduce",
    )
    stub_external_routes(ctx)
    page = ctx.new_page()
    errors: list[str] = []
    page.on("pageerror", lambda err: errors.append(str(err)))

    page.goto(f"{base_url}/index.html?lang=en", wait_until="networkidle")
    wait_for_hero(page)

    reduced = inspect_belt(page)
    assert_paused_state(reduced, "prefers-reduced-motion: reduce")
    assert not errors, f"page errors during reduced-motion check: {errors}"
    ctx.close()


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
                check_manual_pause_and_resume(browser, base_url, args.screenshots)
                print("PASS manual #st-pause & #cr-bg pause/resume (12 chips, mask-image: none, scrollLeft reset)")
                check_reduced_motion_parity(browser, base_url)
                print("PASS prefers-reduced-motion: reduce parity")
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
