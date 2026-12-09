#!/usr/bin/env python3
"""Headless browser regression test for hero quick-search scroll, English data-query
translation, reset/#fav-open #intro-q synchronization, and mobile CTA layout.

Usage:
    python3 tools/hero-quick-search-test.py
    python3 tools/hero-quick-search-test.py --screenshots /tmp
"""
from __future__ import annotations

import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
from pathlib import Path
import re
import sys
import threading
from urllib.parse import urlparse

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent.parent
PUBLIC_DIR = ROOT / "public"
HAN_RE = re.compile(r"[\u3400-\u9fff]")
EXPECTED_ZH_QUERIES = ["基组", "Multiwfn", "分子动力学", "机器学习", "PubChem"]
EXPECTED_EN_QUERIES = ["Basis set", "Multiwfn", "Molecular dynamics", "Machine learning", "PubChem"]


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


def stub_external_routes(context, web_calls: list[str]) -> None:
    def handle_route(route) -> None:
        url = route.request.url
        parsed = urlparse(url)
        host = (parsed.hostname or "").lower()
        if parsed.scheme == "http" and host in {"127.0.0.1", "localhost"}:
            route.continue_()
            return
        web_calls.append(url)
        headers = {"Access-Control-Allow-Origin": "*"}
        if host == "api.openalex.org":
            body = {"results": [{"id": "https://openalex.org/W1", "display_name": "Stub OpenAlex result", "publication_year": 2024, "cited_by_count": 42}]}
        elif host in {"en.wikipedia.org", "zh.wikipedia.org"}:
            body = {"query": {"pages": [{"title": "Stub", "index": 1, "extract": "Stub extract."}]}}
        elif host == "api.github.com":
            body = {"items": [{"full_name": "org/stub", "html_url": "https://github.com/org/stub", "description": "Stub repo", "stargazers_count": 100}]}
        else:
            body = {}
        route.fulfill(status=200, content_type="application/json", headers=headers, body=json.dumps(body))

    context.route("**/*", handle_route)


def wait_for_ready(page, expect_en: bool) -> None:
    page.wait_for_function("() => document.querySelectorAll('#results .result-row').length > 0", timeout=15000)
    if expect_en:
        page.wait_for_function("() => !document.documentElement.dataset.i18n && document.documentElement.lang === 'en'", timeout=15000)


def check_desktop_zh(browser, base_url: str, shots_dir: Path | None) -> int:
    web_calls: list[str] = []
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, color_scheme="light")
    stub_external_routes(ctx, web_calls)
    page = ctx.new_page()
    errors: list[str] = []
    page.on("pageerror", lambda err: errors.append(str(err)))

    page.goto(f"{base_url}/index.html", wait_until="networkidle")
    wait_for_ready(page, expect_en=False)

    # Desktop submit button shows full label and aria-label.
    btn_info = page.eval_on_selector(
        '#intro-search button[type="submit"]',
        """(b) => ({
            ariaLabel: b.getAttribute('aria-label'),
            fullVisible: getComputedStyle(b.querySelector('.hs-label-full')).display !== 'none',
            shortHidden: getComputedStyle(b.querySelector('.hs-label-short')).display === 'none',
            fullText: b.querySelector('.hs-label-full').textContent.trim(),
            fontSize: parseFloat(getComputedStyle(b).fontSize),
        })""",
    )
    assert btn_info["ariaLabel"] == "搜索全部资源", btn_info
    assert btn_info["fullVisible"] and btn_info["shortHidden"], btn_info
    assert btn_info["fullText"] == "搜索全部资源", btn_info
    assert btn_info["fontSize"] >= 12, btn_info

    # Verify default ZH data-query attributes.
    hero_queries = page.eval_on_selector_all(".hero-try [data-query]", "els => els.map(e => e.dataset.query)")
    topic_queries = page.eval_on_selector_all(".quick-topics [data-query]", "els => els.map(e => e.dataset.query)")
    assert hero_queries == EXPECTED_ZH_QUERIES, hero_queries
    assert topic_queries == EXPECTED_ZH_QUERIES, topic_queries

    if shots_dir:
        page.screenshot(path=str(shots_dir / "hero-desktop-zh.png"))

    # Click hero quick-search chip: must scroll to #catalog, sync both inputs, and fire web search.
    assert page.evaluate("() => window.scrollY") == 0
    calls_before = len(web_calls)
    page.click('.hero-try [data-query="基组"]')
    page.wait_for_function("() => window.scrollY > 100 && Math.abs(document.getElementById('catalog').getBoundingClientRect().top) < 160", timeout=5000)

    assert page.input_value("#intro-q") == "基组"
    assert page.input_value("#search") == "基组"
    zh_basis_total = page.evaluate("() => window.MOLASTRIA_RESULTS?.total || 0")
    assert zh_basis_total > 0, "expected catalog matches for 基组"
    page.wait_for_timeout(150)
    assert len(web_calls) > calls_before, "expected immediate web search call on hero chip click"

    # Clicking .quick-topics inside #catalog must update both inputs without jumping scroll position.
    page.evaluate("() => window.scrollBy(0, 120)")
    y_before_topic = page.evaluate("() => window.scrollY")
    page.click('.quick-topics [data-query="分子动力学"]')
    page.wait_for_timeout(150)
    y_after_topic = page.evaluate("() => window.scrollY")
    assert page.input_value("#search") == "分子动力学"
    assert page.input_value("#intro-q") == "分子动力学"
    assert abs(y_after_topic - y_before_topic) < 40, f"unexpected scroll jump on .quick-topics click: {y_before_topic} -> {y_after_topic}"

    # Clicking #reset must clear both #search and #intro-q.
    page.click("#reset")
    assert page.input_value("#search") == ""
    assert page.input_value("#intro-q") == ""

    # Clicking #fav-open must also clear #intro-q.
    page.evaluate("() => window.scrollTo(0, 0)")
    page.click('.hero-try [data-query="PubChem"]')
    page.wait_for_function("() => document.getElementById('intro-q').value === 'PubChem'", timeout=5000)
    page.evaluate("() => window.scrollTo(0, 0)")
    page.click("#fav-open")
    assert page.input_value("#search") == ""
    assert page.input_value("#intro-q") == ""

    assert not errors, f"desktop ZH page errors: {errors}"
    ctx.close()
    return zh_basis_total


def check_desktop_en(browser, base_url: str, zh_basis_total: int, shots_dir: Path | None) -> None:
    web_calls: list[str] = []
    ctx = browser.new_context(viewport={"width": 1280, "height": 800}, color_scheme="light")
    stub_external_routes(ctx, web_calls)
    page = ctx.new_page()
    errors: list[str] = []
    page.on("pageerror", lambda err: errors.append(str(err)))

    page.goto(f"{base_url}/index.html?lang=en", wait_until="networkidle")
    wait_for_ready(page, expect_en=True)

    # English data-query translation on both .hero-try and .quick-topics.
    hero_queries = page.eval_on_selector_all(".hero-try [data-query]", "els => els.map(e => e.dataset.query)")
    topic_queries = page.eval_on_selector_all(".quick-topics [data-query]", "els => els.map(e => e.dataset.query)")
    assert hero_queries == EXPECTED_EN_QUERIES, hero_queries
    assert topic_queries == EXPECTED_EN_QUERIES, topic_queries

    # English aria-label and desktop label on submit button.
    btn_info = page.eval_on_selector(
        '#intro-search button[type="submit"]',
        """(b) => ({
            ariaLabel: b.getAttribute('aria-label'),
            fullVisible: getComputedStyle(b.querySelector('.hs-label-full')).display !== 'none',
            shortHidden: getComputedStyle(b.querySelector('.hs-label-short')).display === 'none',
            fullText: b.querySelector('.hs-label-full').textContent.trim(),
        })""",
    )
    assert btn_info["ariaLabel"] == "Search all resources", btn_info
    assert btn_info["fullVisible"] and btn_info["shortHidden"], btn_info
    assert btn_info["fullText"] == "Search all resources", btn_info

    if shots_dir:
        page.screenshot(path=str(shots_dir / "hero-desktop-en.png"))

    # Clicking translated chip injects English query, scrolls to #catalog, and matches same count.
    page.click('.hero-try [data-query="Basis set"]')
    page.wait_for_function("() => window.scrollY > 100 && Math.abs(document.getElementById('catalog').getBoundingClientRect().top) < 160", timeout=5000)

    intro_val = page.input_value("#intro-q")
    search_val = page.input_value("#search")
    assert intro_val == "Basis set" and not HAN_RE.search(intro_val), intro_val
    assert search_val == "Basis set" and not HAN_RE.search(search_val), search_val
    en_basis_total = page.evaluate("() => window.MOLASTRIA_RESULTS?.total || 0")
    assert en_basis_total == zh_basis_total, f"EN basis set ({en_basis_total}) != ZH 基组 ({zh_basis_total})"

    page.click("#reset")
    assert page.input_value("#intro-q") == ""
    assert page.input_value("#search") == ""

    assert not errors, f"desktop EN page errors: {errors}"
    ctx.close()


def check_mobile(browser, base_url: str, lang: str, viewport: dict[str, int], shots_dir: Path | None) -> None:
    web_calls: list[str] = []
    ctx = browser.new_context(viewport=viewport, is_mobile=True, has_touch=True, color_scheme="light")
    stub_external_routes(ctx, web_calls)
    page = ctx.new_page()
    errors: list[str] = []
    page.on("pageerror", lambda err: errors.append(str(err)))

    url = f"{base_url}/index.html" + ("?lang=en" if lang == "en" else "")
    page.goto(url, wait_until="networkidle")
    wait_for_ready(page, expect_en=(lang == "en"))

    info = page.evaluate(
        """() => {
            const btn = document.querySelector('#intro-search button[type="submit"]');
            const inp = document.getElementById('intro-q');
            const full = btn.querySelector('.hs-label-full');
            const short = btn.querySelector('.hs-label-short');
            const br = btn.getBoundingClientRect();
            const ir = inp.getBoundingClientRect();
            return {
                ariaLabel: btn.getAttribute('aria-label'),
                fullDisplay: getComputedStyle(full).display,
                shortDisplay: getComputedStyle(short).display,
                shortText: short.textContent.trim(),
                fontSize: parseFloat(getComputedStyle(btn).fontSize),
                btnWidth: br.width,
                btnHeight: br.height,
                sameRow: Math.abs((br.top + br.bottom) / 2 - (ir.top + ir.bottom) / 2) < 6,
                inputWidth: ir.width,
                overflow: document.documentElement.scrollWidth - window.innerWidth,
            };
        }"""
    )
    expected_aria = "Search all resources" if lang == "en" else "搜索全部资源"
    expected_short = "Search" if lang == "en" else "搜索"
    assert info["ariaLabel"] == expected_aria, info
    assert info["fullDisplay"] == "none", info
    assert info["shortDisplay"] != "none", info
    assert info["shortText"] == expected_short, info
    assert info["fontSize"] >= 13, info
    assert info["btnHeight"] >= 46, info
    assert info["btnWidth"] > 50, info
    assert info["sameRow"], info
    assert info["inputWidth"] >= 120, info
    assert info["overflow"] <= 1, info

    if shots_dir and viewport["width"] == 390:
        page.screenshot(path=str(shots_dir / f"hero-mobile-{lang}.png"))

    # Mobile hero chip click scrolls to #catalog and syncs inputs.
    target_q = "Basis set" if lang == "en" else "基组"
    page.click(f'.hero-try [data-query="{target_q}"]')
    page.wait_for_function("() => window.scrollY > 100 && Math.abs(document.getElementById('catalog').getBoundingClientRect().top) < 160", timeout=5000)
    assert page.input_value("#intro-q") == target_q
    assert page.input_value("#search") == target_q

    assert not errors, f"mobile {lang} ({viewport}) page errors: {errors}"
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
                zh_basis_total = check_desktop_zh(browser, base_url, args.screenshots)
                print(f"PASS desktop ZH (1280x800): hero scroll, quick-topics no-jump, reset/#fav-open sync, 基组={zh_basis_total}")
                check_desktop_en(browser, base_url, zh_basis_total, args.screenshots)
                print(f"PASS desktop EN (1280x800): data-query i18n, Basis set={zh_basis_total}, reset sync")
                check_mobile(browser, base_url, "zh", {"width": 390, "height": 844}, args.screenshots)
                print("PASS mobile ZH (390x844): compact CTA label, aria-label, single-row, hero scroll")
                check_mobile(browser, base_url, "en", {"width": 390, "height": 844}, args.screenshots)
                print("PASS mobile EN (390x844): compact CTA label, aria-label, single-row, hero scroll")
                check_mobile(browser, base_url, "en", {"width": 360, "height": 760}, None)
                print("PASS mobile EN (360x760): zero horizontal overflow")
            finally:
                browser.close()
    finally:
        server.shutdown()
        server.server_close()
    return 0


if __name__ == "__main__":
    sys.exit(main())
