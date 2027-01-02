#!/usr/bin/env python3
"""계약·서류 점검 — 로컬 HTTP 서버 + Playwright(Chromium) 브라우저 검사

- index: 3그룹 9개 서비스 드롭다운(딥 네이비 rgb(11,37,69), 34px), 5종 카드, FAQ 상위 2개 open
- 5종 서류 페이지: 예시 점검 동작(요약 색 점 3종·항목 카드·위험 문구·원문 하이라이트·이동), 누락/빈 입력 처리
- 등기부등본: 구조 분석 패널(소유자·채권최고액·비율·공식 기준값 아님), 하이라이트
- 개인정보: 서버 전송(fetch/XHR) 0, 외부 요청은 AdSense 도메인뿐, "이 기기에 임시 저장" 체크해야만 localStorage
- 1280·390·320px 가로 넘침 0, 390×844 첫 화면에 입력란(#doc-text) 노출, 13px 미만 글씨 0, 콘솔 오류 0
- 스크린샷: doc-check-desktop.png, doc-check-mobile390.png, doc-check-registry-result.png

실행:
  PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright \\
  LD_LIBRARY_PATH=/workspace/.browser-libs/usr/lib/x86_64-linux-gnu \\
  python3 tests/browser-check.py
"""
import json
import os
import pathlib
import socket
import subprocess
import sys
import time

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]
VERIFY = pathlib.Path(os.environ.get("VERIFY_DIR", "/workspace/modudot-verify"))
VERIFY.mkdir(parents=True, exist_ok=True)
BROWSER_DIR = pathlib.Path(os.environ.get("BROWSER_DIR", "/workspace/browser"))
BROWSER_DIR.mkdir(parents=True, exist_ok=True)

TOOLS = [
    ("registry", "등기부등본", 5, 1),
    ("jeonse-contract", "전세·월세 계약서", 14, 1),
    ("employment-contract", "근로계약서", 14, 1),
    ("loan-contract", "대출 계약서(약정서)", 16, 2),
    ("freelance-contract", "프리랜서·용역 계약서", 13, 4),
]
SERVICE_NAMES = ["생활·금융 계산기", "계약·서류 점검", "오늘 환율", "이미지 편집기", "PDF 생성·편집기", "엑셀·CSV 변환기", "QR 생성기", "SEO·마케팅 도구", "네트워크·보안 도구"]
SERVICE_URLS = ["https://calculator.modudot.com/", "https://doccheck.modudot.com/", "https://exchange.modudot.com/",
                "https://imagetool.modudot.com/", "https://pdftool.modudot.com/", "https://sheettool.modudot.com/",
                "https://qrtool.modudot.com/", "https://seotool.modudot.com/", "https://networktool.modudot.com/"]
GROUP_TITLES = ["💰 생활·금융", "📁 문서·이미지", "💼 비즈니스"]
ADS_PREFIXES = ("https://pagead2.googlesyndication.com/", "https://googleads.g.doubleclick.net/", "https://www.googletagservices.com/",
                "https://adservice.google.com/", "https://*.googlesyndication.com/")
DRAFT_PREFIX = "modudot-doccheck-draft-v1:"

errors = []
console_errors = []
blocked_external = []
checks = 0


def check(cond, label):
    global checks
    checks += 1
    if cond:
        print("  ✓", label)
    else:
        errors.append(label)
        print("  ✗", label)


# ------------------------------------------------------------------ helpers

def start_server():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    proc = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", str(ROOT)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    deadline = time.time() + 10
    while time.time() < deadline:
        try:
            with socket.create_connection(("127.0.0.1", port), timeout=0.3):
                break
        except OSError:
            time.sleep(0.1)
    return proc, f"http://127.0.0.1:{port}"


def attach(page, tag, xhr_log):
    def on_request(req):
        if req.resource_type in ("xhr", "fetch"):
            xhr_log.append((req.resource_type, req.url))
    def on_console(msg):
        if msg.type == "error" and "ERR_FAILED" not in msg.text and "status of 404" not in msg.text:
            console_errors.append(f"[{tag}] console.{msg.type}: {msg.text}")
    page.on("pageerror", lambda exc: console_errors.append(f"[{tag}] pageerror: {exc}"))
    page.on("console", on_console)
    page.on("request", on_request)


def is_ads(url):
    return any(url.startswith(p.replace("https://*.", "https://")) for p in ADS_PREFIXES) or "googlesyndication.com" in url or "doubleclick.net" in url


def make_router(base):
    def route(r):
        url = r.request.url
        if url.startswith(base):
            r.continue_()
        else:
            if not is_ads(url):
                blocked_external.append(url)
            r.abort()
    return route


def overflow_ok(page):
    d = page.evaluate("() => ({doc: document.documentElement.scrollWidth, body: document.body.scrollWidth, w: window.innerWidth})")
    return d, d["doc"] <= d["w"] and d["body"] <= d["w"]


def set_value(page, selector, value):
    page.evaluate(
        """([sel, v]) => {
            const el = document.querySelector(sel);
            el.value = v;
            el.dispatchEvent(new Event('input', { bubbles: true }));
            el.dispatchEvent(new Event('change', { bubbles: true }));
        }""", [selector, value])


def wait_state(page, value, timeout=6000):
    page.wait_for_function(
        "(v) => document.documentElement.dataset.docState === v || document.documentElement.dataset.maskState === v || document.documentElement.dataset.diffState === v || document.documentElement.dataset.jeonseState === v || document.documentElement.dataset.resumeState === v",
        arg=value, timeout=timeout)


def check_dropdown(page, tag, open_it=True):
    toggle = page.locator('.nav-tools > summary[aria-controls="modudot-menu-life"]')
    check(toggle.count() == 1 and page.locator(".site-header").count() == 1 and page.locator(".modudot-bar").count() == 0,
          f"{tag}: 1줄 유리 네이비 헤더 · 전체 도구 메뉴 1개만 유지")
    toggle.click()
    check(page.locator("#modudot-menu-life").is_visible(), f"{tag}: 모두닷 서비스 드롭다운 열림")
    titles = page.locator("#modudot-menu-life .modudot-menu-title").all_inner_texts()
    check(titles == GROUP_TITLES, f"{tag}: 카테고리 제목 3개 {titles}")
    group_links = page.evaluate("""() => Array.from(document.querySelectorAll('#modudot-menu-life .modudot-menu-group')).map(g => Array.from(g.querySelectorAll('a')).map(a => [a.textContent.trim(), a.getAttribute('href')]))""")
    expected = [
        [["생활·금융 계산기", "https://calculator.modudot.com/"], ["계약·서류 점검", "https://doccheck.modudot.com/"], ["오늘 환율", "https://exchange.modudot.com/"]],
        [["이미지 편집기", "https://imagetool.modudot.com/"], ["PDF 생성·편집기", "https://pdftool.modudot.com/"], ["엑셀·CSV 변환기", "https://sheettool.modudot.com/"]],
        [["QR 생성기", "https://qrtool.modudot.com/"], ["SEO·마케팅 도구", "https://seotool.modudot.com/"], ["네트워크·보안 도구", "https://networktool.modudot.com/"]],
    ]
    check(group_links == expected, f"{tag}: 3그룹 9개 서비스 링크 구조 {[(g[0][0], len(g)) for g in group_links]}")
    check(page.locator("#modudot-menu-life a:visible").count() == 9, f"{tag}: 열린 드롭다운에 9개 항목 표시")
    check(page.locator('#modudot-menu-life a[aria-current="page"]').inner_text().strip() == "계약·서류 점검", f"{tag}: 현재 페이지 계약·서류 점검 표시")
    check(page.locator("#modudot-menu-life a").last.inner_text().strip() == "네트워크·보안 도구", f"{tag}: 네트워크·보안 도구 맨 끝 유지")
    life = page.evaluate("""() => Array.from(document.querySelectorAll('#modudot-menu-life .modudot-menu-group')[0].querySelectorAll('a')).map(a => a.getAttribute('href'))""")
    check(life.count("https://exchange.modudot.com/") == 1 and life[2] == "https://exchange.modudot.com/", f"{tag}: 생활·금융 3번째 = exchange.modudot.com")
    page.keyboard.press("Escape")
    check(not page.locator("#modudot-menu-life").is_visible(), f"{tag}: Escape로 드롭다운 닫힘")
    if open_it:
        toggle.click()
        page.locator("h1").first.click()
        check(not page.locator("#modudot-menu-life").is_visible(), f"{tag}: 바깥 클릭으로 드롭다운 닫힘")


def small_font_count(page):
    return page.evaluate("""() => {
        const bad = [];
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const seen = new Set();
        let n;
        while ((n = walker.nextNode())) {
            const t = n.textContent.trim();
            if (!t) continue;
            const el = n.parentElement;
            if (!el || seen.has(el)) continue;
            seen.add(el);
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden') continue;
            const r = el.getBoundingClientRect();
            if (r.width === 0 || r.height === 0) continue;
            if (parseFloat(cs.fontSize) < 13) bad.push([el.tagName, el.className, cs.fontSize, t.slice(0, 20)]);
        }
        return bad;
    }""")


# ------------------------------------------------------------------ main

def main():
    proc, base = start_server()
    xhr_log = []
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch(headless=True, args=["--no-sandbox"])

            # ================= 1. index 데스크톱 =================
            ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR")
            page = ctx.new_page()
            attach(page, "index", xhr_log)
            page.route("**/*", make_router(base))
            page.goto(f"{base}/index.html", wait_until="load")
            print("== 1. index — 첫 화면 · 9개 서비스 메뉴 · 5종 카드 ==")
            check("계약·서류 점검" in page.title() and "모두닷" in page.title(), f"title ({page.title()[:50]}…)")
            check("100% 브라우저 처리" in page.locator(".trust-badge").inner_text(), "상단 브라우저 처리 배지 문구")
            hdr = page.evaluate("""() => { const h = document.querySelector('.site-header'); const c = getComputedStyle(h); const r = h.getBoundingClientRect(); const inner = document.querySelector('.header-inner').getBoundingClientRect(); return {bg: c.backgroundColor, bb: c.borderBottomColor, h: Math.round(r.height), inner: Math.round(inner.height), bf: c.backdropFilter || c.webkitBackdropFilter}; }""")
            check(hdr["bg"] == "rgba(11, 37, 69, 0.92)", f"헤더 유리 네이비 rgba(11, 37, 69, 0.92) ({hdr['bg']})")
            check(hdr["inner"] == 60 and hdr["h"] <= 61, f"헤더 1줄 60px (inner {hdr['inner']} · hairline 포함 {hdr['h']})")
            check("blur(14px)" in hdr["bf"], f"헤더 backdrop blur(14px) ({hdr['bf']})")
            toggle = page.locator('.nav-tools > summary[aria-controls="modudot-menu-life"]')
            style = toggle.evaluate("el => { const c = getComputedStyle(el); return {bg: c.backgroundColor, color: c.color, h: Math.round(el.getBoundingClientRect().height)}; }")
            check(style["bg"] == "rgba(255, 255, 255, 0.1)", f"전체 도구 버튼 무채색 유리 rgba(255,255,255,.10) ({style['bg']})")
            check(style["color"] == "rgb(255, 255, 255)", f"전체 도구 버튼 흰 글씨 ({style['color']})")
            toggle.hover()
            page.wait_for_timeout(320)
            hover_bg = toggle.evaluate("el => getComputedStyle(el).backgroundColor")
            check(hover_bg == "rgba(255, 255, 255, 0.2)", f"hover 시 흰 유리 20% ({hover_bg})")
            page.mouse.move(10, 500)
            nav_html = page.locator(".site-nav").inner_html()
            order = [nav_html.find('class="pwa-install-btn" href="https://modudot.com/install"'), nav_html.find('<details class="nav-tools">'),
                     nav_html.find('class="nav-link" href="./guide-jeonse-clauses.html"'),
                     nav_html.find('class="nav-link" href="https://modudot.com/about"'), nav_html.find('id="navMoreToggle"')]
            check(-1 not in order and order == sorted(order), f"헤더 순서 [↓ 설치]·전체 도구·가이드·소개·≡ ({order})")
            inst = page.locator(".site-nav a.pwa-install-btn")
            check(inst.count() == 1 and inst.is_visible() and inst.get_attribute("href") == "https://modudot.com/install",
                  "헤더 [↓ 설치] 항상 보이는 https://modudot.com/install 링크")
            check(inst.evaluate("el => getComputedStyle(el).height") == "32px", "설치 링크 높이 32px")
            check_dropdown(page, "index")
            cards = page.locator(".tool-card")
            check(cards.count() == 9, f"도구 카드 9개 (서류 5 + 문서 도구 2 + 전세·취업 도구 2) ({cards.count()})")
            hrefs = page.evaluate("() => Array.from(document.querySelectorAll('.tool-card')).map(a => a.getAttribute('href'))")
            check(hrefs == ["./registry.html", "./jeonse-contract.html", "./employment-contract.html", "./loan-contract.html", "./freelance-contract.html", "./mask.html", "./diff.html", "./jeonse-safety.html", "./resume-check.html"], f"카드 링크 9종 {hrefs}")
            check(page.locator(".does-card").count() == 2, "하는 일/하지 않는 일 카드 2개")
            check(page.locator(".faq-item[open]").count() == 2, "index FAQ 상위 2문항만 기본 open")
            check(page.locator("#faq").get_attribute("open") is not None, "index FAQ 접힘 자체는 open")
            ld = page.evaluate("() => JSON.parse(document.querySelector('script[type=\"application/ld+json\"]').textContent)")
            check(any(g.get("@type") == "FAQPage" for g in ld.get("@graph", [])), "index JSON-LD 파싱·FAQPage")
            ov, ok = overflow_ok(page)
            check(ok, f"index 1280px 가로 넘침 0 ({ov})")
            page.screenshot(path=str(VERIFY / "doc-check-desktop.png"))
            ctx.close()

            # ================= 2. 서류 페이지 5종 (데스크톱) =================
            for key, name, want_items, want_risks in TOOLS:
                print(f"== 2. {key}.html — {name} ==")
                ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR")
                page = ctx.new_page()
                attach(page, key, xhr_log)
                page.route("**/*", make_router(base))
                page.goto(f"{base}/{key}.html", wait_until="load")
                check(name in page.title() and page.title().endswith("| 모두닷"), f"{key}: title ({page.title()[:48]}…)")
                check(page.locator("body").get_attribute("data-template") == key, f"{key}: body data-template")
                check(page.locator("#doc-text").is_visible(), f"{key}: 입력란 #doc-text 표시")
                check_dropdown(page, key)
                ld = page.evaluate("() => JSON.parse(document.querySelector('script[type=\"application/ld+json\"]').textContent)")
                gt = [g.get("@type") for g in ld.get("@graph", [])]
                check("WebApplication" in gt and "BreadcrumbList" in gt and "FAQPage" in gt, f"{key}: JSON-LD WebApplication·BreadcrumbList·FAQPage")
                check(page.locator(".faq-item").count() == 4 and page.locator(".faq-item[open]").count() == 2, f"{key}: FAQ 4문항·상위 2개 open")

                # 예시 채우기 → 점검
                page.click("#sample-btn")
                wait_state(page, "ok")
                info = page.evaluate("""() => ({
                    chips: Array.from(document.querySelectorAll('#summary .sum-chip')).map(c => c.innerText.replace(/\\s+/g, ' ').trim()),
                    items: document.querySelectorAll('#items-list .item-card').length,
                    found: document.querySelectorAll('#items-list .item-card[data-status="found"]').length,
                    missing: document.querySelectorAll('#items-list .item-card[data-status="missing"]').length,
                    missingBadges: document.querySelectorAll('#items-list .st-missing').length,
                    risks: document.querySelectorAll('#risks-list .risk-card').length,
                    checks: document.querySelectorAll('#checks-list .result-card').length,
                    marks: document.querySelectorAll('#doc-highlight mark.hl').length,
                    hlCount: document.getElementById('hl-count').textContent,
                    regVisible: !document.getElementById('registry-panel').hidden,
                    resultText: document.getElementById('result').innerText.slice(0, 20000)
                })""")
                check(len(info["chips"]) == 3, f"{key}: 요약 색 점 칩 3종 {info['chips']}")
                check(info["items"] == want_items, f"{key}: 항목 카드 {info['items']}개 (기대 {want_items})")
                check(info["found"] > 0, f"{key}: 찾은 항목 {info['found']}개 > 0")
                check(info["risks"] == want_risks, f"{key}: 위험 문구 카드 {info['risks']}개 (기대 {want_risks})")
                check(info["marks"] > 0 and info["hlCount"] == str(info["marks"]), f"{key}: 원문 하이라이트 {info['marks']}곳 = hl-count {info['hlCount']}")
                check(not any(w in info["resultText"] for w in ["안전하다", "위험하다"]), f"{key}: 결과에 '안전하다/위험하다' 판단 표현 없음")
                check("공식 출처" in info["resultText"] and "직접 확인할 것" in info["resultText"], f"{key}: 카드에 공식 출처·직접 확인할 것 포함")
                if key == "registry":
                    check(info["regVisible"], "registry: 등기부 분석 패널 표시")
                    reg_text = page.locator("#registry-panel").inner_text()
                    check("홍길동" in reg_text, "registry: 현재 소유자 홍길동 표시")
                    check("240,000,000원" in reg_text, "registry: 근저당권 채권최고액 합계 240,000,000원")
                    check("120%" in reg_text and "83.3%" in reg_text, "registry: 비율 120% / 83.3% 계산")
                    check("공식적인 안전 기준값이 아닙니다" in reg_text, "registry: '공식적인 안전 기준값이 아닙니다' 명시")
                    check("일치" in reg_text, "registry: 소유자–임대인 일치 표시")
                    check("유효한 등기 기록" in reg_text and "근저당권설정" in reg_text, "registry: 유효한 등기 기록 목록")
                    check("등기부에 적힌 거래가액" in reg_text and "250,000,000원" in reg_text, "registry: 거래가액 참고 표시")
                    check(page.locator("#registry-panel dl.reg-table .reg-row").count() >= 6, "registry: 분석 표 행 6개 이상")
                else:
                    check(not info["regVisible"], f"{key}: 등기부 패널 숨김")

                # 카드 → 원문 이동
                first_jump = page.locator("#items-list .card-jump").first
                check(first_jump.count() == 1, f"{key}: '원문에서 보기' 버튼 존재")
                first_jump.click()
                page.wait_for_timeout(180)
                flashed = page.evaluate("() => document.querySelectorAll('#doc-highlight mark.hl-flash').length")
                check(flashed >= 1, f"{key}: 카드 클릭 시 원문 하이라이트로 이동·강조 ({flashed})")

                # 누락 시나리오
                page.click("#clear-btn")
                page.wait_for_timeout(80)
                check(page.evaluate("() => document.documentElement.dataset.docState") == "idle", f"{key}: 지우기 → idle")
                set_value(page, "#doc-text", "이것은 점검 대상 서류가 아닙니다.")
                page.click("#analyze-btn")
                wait_state(page, "ok")
                miss = page.evaluate("""() => ({
                    missingCards: document.querySelectorAll('#items-list .item-card[data-status="missing"]').length,
                    missingBadges: document.querySelectorAll('#items-list .st-missing').length,
                    sumMissing: document.getElementById('sum-missing').textContent
                })""")
                check(miss["missingCards"] >= 1 and miss["missingBadges"] == miss["missingCards"], f"{key}: 관련 없는 텍스트 → 못 찾음 카드 {miss['missingCards']}개")
                check(int(miss["sumMissing"]) >= 1, f"{key}: 필수 누락 카운트 {miss['sumMissing']} > 0")
                check("찾지 못했습니다" in page.locator("#items-list").inner_text(), f"{key}: 누락 문구 '찾지 못했습니다'만 사용")

                # 빈 입력
                page.click("#clear-btn")
                page.click("#analyze-btn")
                wait_state(page, "empty")
                check(page.locator("#empty-msg").is_visible() and page.locator("#result").is_hidden(), f"{key}: 빈 입력 → 안내 문구·결과 숨김")

                # 임시 저장(체크해야만 localStorage)
                page.evaluate("() => localStorage.clear()")
                set_value(page, "#doc-text", "임시 저장 테스트 서류 텍스트")
                page.click("#analyze-btn")
                wait_state(page, "ok")
                stored = page.evaluate("(k) => localStorage.getItem(k)", DRAFT_PREFIX + key)
                check(stored is None, f"{key}: 체크 해제 상태에서는 localStorage 저장 안 함")
                page.check("#save-local")
                page.wait_for_timeout(80)
                stored = page.evaluate("(k) => localStorage.getItem(k)", DRAFT_PREFIX + key)
                check(stored is not None and "임시 저장 테스트" in stored, f"{key}: 체크하면 localStorage에 보관")
                page.reload(wait_until="load")
                restored = page.evaluate("() => ({v: document.getElementById('doc-text').value, c: document.getElementById('save-local').checked})")
                check(restored["c"] is True and "임시 저장 테스트" in restored["v"], f"{key}: 다시 열면 저장본 복원·체크 유지")
                page.uncheck("#save-local")
                page.wait_for_timeout(80)
                check(page.evaluate("(k) => localStorage.getItem(k)", DRAFT_PREFIX + key) is None, f"{key}: 체크 끄면 즉시 삭제")
                page.click("#clear-btn")
                page.wait_for_timeout(80)
                check(page.evaluate("(k) => localStorage.getItem(k)", DRAFT_PREFIX + key) is None, f"{key}: 지우기 후 저장본 없음")

                # 가로 넘침 (결과 표시 상태)
                page.click("#sample-btn")
                wait_state(page, "ok")
                ov, ok = overflow_ok(page)
                check(ok, f"{key}: 1280px 결과 표시 상태 가로 넘침 0 ({ov})")

                # 등기부등본 결과 스크린샷(요약·분석 패널·항목 카드·원문 하이라이트 전체)
                if key == "registry":
                    page.add_style_tag(content=".site-header{position:static !important}")
                    page.evaluate("() => document.getElementById('result').scrollIntoView({block: 'start'})")
                    page.wait_for_timeout(200)
                    page.locator("#result").screenshot(path=str(VERIFY / "doc-check-registry-result.png"))
                ctx.close()

            # ================= 2b. mask.html — 개인정보 자동 가리기 =================
            print("== 2b. mask.html — 개인정보 자동 가리기 ==")
            ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR", accept_downloads=True)
            try:
                ctx.grant_permissions(["clipboard-read", "clipboard-write"])
            except Exception:
                pass
            page = ctx.new_page()
            attach(page, "mask", xhr_log)
            page.route("**/*", make_router(base))
            page.goto(f"{base}/mask.html", wait_until="load")
            check("개인정보 자동 가리기" in page.title() and page.title().endswith("| 모두닷"), f"mask: title ({page.title()[:48]}…)")
            check(page.locator("body").get_attribute("data-template") == "mask", "mask: body data-template")
            check(page.locator("#mask-input").is_visible(), "mask: 입력란 #mask-input 표시")
            check(page.locator("#mask-file").count() == 1, "mask: 파일 불러오기 #mask-file 존재")
            check_dropdown(page, "mask")
            ld = page.evaluate("() => JSON.parse(document.querySelector('script[type=\"application/ld+json\"]').textContent)")
            gt = [g.get("@type") for g in ld.get("@graph", [])]
            check("WebApplication" in gt and "BreadcrumbList" in gt and "FAQPage" in gt, "mask: JSON-LD WebApplication·BreadcrumbList·FAQPage")
            check(page.locator(".faq-item").count() == 4 and page.locator(".faq-item[open]").count() == 2, "mask: FAQ 4문항·상위 2개 open")
            check("서버 전송" in page.locator(".trust-badge").inner_text(), "mask: 서버 전송 0 배지")

            # 예시 → 부분 가림
            page.click("#mask-sample-btn")
            wait_state(page, "ok")
            m = page.evaluate("""() => ({
                chips: Array.from(document.querySelectorAll('#mask-type-chips .mask-chip')).map(c => c.innerText.replace(/\\s+/g, ' ').trim()),
                marks: document.querySelectorAll('#mask-preview mark.mask-hl').length,
                hlCount: document.getElementById('mask-hl-count').textContent,
                output: document.getElementById('mask-output').textContent,
                preview: document.getElementById('mask-preview').textContent,
                summary: document.getElementById('mask-summary-line').textContent,
                rows: document.querySelectorAll('#mask-detections-body tr').length,
                panelHidden: document.getElementById('mask-detections-panel').hidden,
                resultVisible: !document.getElementById('result').hidden
            })""")
            check(m["resultVisible"] and m["hlCount"] == str(m["marks"]) and m["marks"] >= 9, f"mask: 탐지 위치 하이라이트 {m['marks']}곳 = hl-count {m['hlCount']}")
            check(m["rows"] == m["marks"] and not m["panelHidden"], f"mask: 탐지 목록 {m['rows']}행 = 하이라이트 수")
            check("총 9건" in m["summary"] and "부분 가림" in m["summary"], f"mask: 한 줄 요약 ({m['summary']})")
            check(any("주민등록번호 2" in c for c in m["chips"]) and any("전화번호 3" in c for c in m["chips"])
                  and any("이메일 1" in c for c in m["chips"]) and any("계좌번호 1" in c for c in m["chips"])
                  and any("사업자등록번호 1" in c for c in m["chips"]) and any("신용카드번호 1" in c for c in m["chips"]),
                  f"mask: 유형별 건수 칩 {m['chips']}")
            out = m["output"]
            check("900101-*******" in out and "900101 - *******" in out, "mask: 주민등록번호 부분 가림 900101-******* · 공백 변형")
            check("010-****-5678" in out and "02-***-4567" in out and "1588-****" in out, "mask: 전화번호 부분 가림 010-****-5678 · 02-***-4567 · 1588-****")
            check("ho***@example.com" in out, "mask: 이메일 부분 가림 ho***@example.com")
            check("***-***-**6789" in out and "123-**-*****" in out and "4242-42**-****-4242" in out, "mask: 계좌·사업자·카드 부분 가림")
            for raw in ["900101-1234567", "010-1234-5678", "02-123-4567", "honggildong@example.com", "110-123-456789", "123-45-67890", "4242-4242-4242-4242"]:
                check(raw not in out, f"mask: 결과에 원문 '{raw}' 없음")
            check(m["preview"].count("900101-1234567") == 1 and "홍길동" in m["preview"], "mask: 미리보기에는 원문과 탐지 표시 유지")
            page.add_style_tag(content=".site-header{position:static !important}")
            page.screenshot(path=str(BROWSER_DIR / "doccheck-mask-desktop.png"), full_page=True)

            # 완전 가림
            page.check('input[name="mask-mode"][value="full"]')
            page.click("#mask-run-btn")
            wait_state(page, "ok")
            full_out = page.locator("#mask-output").inner_text()
            check(full_out.count("████████") == 9 and "900101" not in full_out and "4242" not in full_out and "ho***" not in full_out,
                  f"mask: 완전 가림 ████████ {full_out.count('████████')}곳 · 원문 숫자 없음")
            check("완전 가림" in page.locator("#mask-summary-line").inner_text(), "mask: 완전 가림 요약 문구")

            # 유형 체크박스 OFF (계좌번호)
            page.check('input[name="mask-mode"][value="partial"]')
            page.uncheck("#type-account")
            page.click("#mask-run-btn")
            wait_state(page, "ok")
            off_out = page.locator("#mask-output").inner_text()
            check("110-123-456789" in off_out and "***-***-**6789" not in off_out and "8건" in page.locator("#mask-summary-line").inner_text(),
                  "mask: 계좌번호 체크 OFF → 계좌번호는 가리지 않음(8건)")
            check(page.locator("#mask-type-chips .mask-chip").count() == 5, "mask: OFF 유형 칩 제외 5종")
            page.check("#type-account")

            # Luhn 검증 ON/OFF
            luhn_text = "정상 카드 4242-4242-4242-4242 / 검증 실패 4111-1111-1111-1112"
            set_value(page, "#mask-input", luhn_text)
            page.click("#mask-run-btn")
            wait_state(page, "ok")
            luhn_on = page.locator("#mask-output").inner_text()
            check("4242-42**-****-4242" in luhn_on and "4111-1111-1111-1112" in luhn_on and "Luhn 검증에서 제외된 카드 모양 숫자 1건" in page.locator("#mask-summary-line").inner_text(),
                  "mask: Luhn ON → 통과 카드만 가림 · 미통과 1건 제외")
            page.uncheck("#type-card-luhn")
            page.click("#mask-run-btn")
            wait_state(page, "ok")
            luhn_off = page.locator("#mask-output").inner_text()
            check("4111-11**-****-1112" in luhn_off and "Luhn" not in page.locator("#mask-summary-line").inner_text(),
                  "mask: Luhn OFF → 미통과 카드 모양 숫자도 가림")
            page.check("#type-card-luhn")

            # 파일 업로드 (.txt)
            upload = VERIFY / "mask-upload-test.txt"
            upload.write_text("연락처 010-9876-5432\n이메일 test.user@example.com\n", encoding="utf-8")
            page.set_input_files("#mask-file", str(upload))
            page.wait_for_function("() => document.getElementById('mask-output').textContent.indexOf('010-****-5432') >= 0", timeout=5000)
            wait_state(page, "ok")
            file_out = page.locator("#mask-output").inner_text()
            check("010-****-5432" in file_out and "te***@example.com" in file_out, "mask: .txt 파일 업로드 → 같은 규칙으로 가림")
            check("mask-upload-test.txt" in page.locator("#mask-file-name").inner_text() and "불러옴" in page.locator("#mask-file-name").inner_text(),
                  "mask: 불러온 파일 이름 표시")

            # 복사
            page.click("#mask-copy-btn")
            page.wait_for_timeout(150)
            check("복사했습니다" in page.locator("#mask-copy-status").inner_text(), f"mask: 원클릭 복사 상태 ({page.locator('#mask-copy-status').inner_text()})")
            try:
                clip = page.evaluate("() => navigator.clipboard.readText()")
                check("010-****-5432" in clip, "mask: 클립보드 내용 = 마스킹된 텍스트")
            except Exception as exc:
                print("    (클립보드 읽기는 건너뜀:", exc, ")")

            # .txt 다운로드
            with page.expect_download() as dl_info:
                page.click("#mask-download-btn")
            dl = dl_info.value
            dl_path = VERIFY / "mask-download-test.txt"
            dl.save_as(str(dl_path))
            dl_body = dl_path.read_text(encoding="utf-8")
            check(dl.suggested_filename == "mask-upload-test.masked.txt" and "010-****-5432" in dl_body and "010-9876-5432" not in dl_body,
                  f"mask: .txt 다운로드 ({dl.suggested_filename}) · 마스킹된 내용 저장")

            # 빈 입력
            page.click("#mask-clear-btn")
            page.wait_for_timeout(80)
            check(page.evaluate("() => document.documentElement.dataset.maskState") == "idle", "mask: 지우기 → idle")
            page.click("#mask-run-btn")
            wait_state(page, "empty")
            check(page.locator("#empty-msg").is_visible() and page.locator("#result").is_hidden(), "mask: 빈 입력 → 안내 문구·결과 숨김")

            # 결과 표시 상태 가로 넘침
            page.click("#mask-sample-btn")
            wait_state(page, "ok")
            ov, ok = overflow_ok(page)
            check(ok, f"mask: 1280px 결과 표시 상태 가로 넘침 0 ({ov})")
            ctx.close()

            # mask 모바일 390×844 · 320
            for vw, vh in [(390, 844), (320, 720)]:
                ctx = browser.new_context(viewport={"width": vw, "height": vh}, locale="ko-KR", is_mobile=True, has_touch=True)
                page = ctx.new_page()
                attach(page, f"mask-{vw}", xhr_log)
                page.route("**/*", make_router(base))
                page.goto(f"{base}/mask.html", wait_until="load")
                top = page.evaluate("() => Math.round(document.getElementById('mask-input').getBoundingClientRect().top + window.scrollY)")
                check(top <= vh, f"mask: {vw}×{vh}에서 #mask-input top={top}px ≤ {vh}")
                ov, ok = overflow_ok(page)
                check(ok, f"mask: {vw}px 첫 화면 가로 넘침 0 ({ov})")
                if vw == 390:
                    page.locator(".nav-tools > summary").click()
                    ov2, ok2 = overflow_ok(page)
                    check(ok2 and page.locator("#modudot-menu-life a:visible").count() == 9, f"mask: 390px 드롭다운 열림 넘침 0 · 항목 9개 ({ov2})")
                    page.keyboard.press("Escape")
                    bad = small_font_count(page)
                    check(bad == [], f"mask: 390px 13px 미만 글씨 0건 ({bad[:2]})")
                page.click("#mask-sample-btn")
                wait_state(page, "ok")
                ov3, ok3 = overflow_ok(page)
                check(ok3, f"mask: {vw}px 결과 표시 후 가로 넘침 0 ({ov3})")
                if vw == 390:
                    bad2 = small_font_count(page)
                    check(bad2 == [], f"mask: 390px 결과 표시 후 13px 미만 글씨 0건 ({bad2[:2]})")
                    page.screenshot(path=str(VERIFY / "doc-check-mask-mobile390.png"), full_page=True)
                ctx.close()

            # ================= 2c. diff.html — 계약서 수정본 비교기 =================
            print("== 2c. diff.html — 계약서 수정본 비교기 ==")
            ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR", accept_downloads=True)
            try:
                ctx.grant_permissions(["clipboard-read", "clipboard-write"])
            except Exception:
                pass
            page = ctx.new_page()
            attach(page, "diff", xhr_log)
            page.route("**/*", make_router(base))
            page.goto(f"{base}/diff.html", wait_until="load")
            check("계약서 수정본 비교기" in page.title() and page.title().endswith("| 모두닷"), f"diff: title ({page.title()[:48]}…)")
            check(page.locator("body").get_attribute("data-template") == "diff", "diff: body data-template")
            check(page.locator("#diff-a").is_visible() and page.locator("#diff-b").is_visible(), "diff: 초안·수정본 입력란 2개 표시")
            check_dropdown(page, "diff")
            ld = page.evaluate("() => JSON.parse(document.querySelector('script[type=\"application/ld+json\"]').textContent)")
            gt = [g.get("@type") for g in ld.get("@graph", [])]
            check("WebApplication" in gt and "BreadcrumbList" in gt and "FAQPage" in gt, "diff: JSON-LD WebApplication·BreadcrumbList·FAQPage")
            check(page.locator(".faq-item").count() == 4 and page.locator(".faq-item[open]").count() == 2, "diff: FAQ 4문항·상위 2개 open")

            # 예시(금액·날짜만 바뀐 전세 계약서) → 비교
            page.click("#diff-sample-btn")
            wait_state(page, "ok")
            d = page.evaluate("""() => ({
                add: document.getElementById('diff-count-add').textContent,
                del: document.getElementById('diff-count-del').textContent,
                num: document.getElementById('diff-count-num').textContent,
                line: document.getElementById('diff-summary-line').textContent,
                numItems: Array.from(document.querySelectorAll('#diff-num-list .diff-num-item')).map(x => x.innerText.replace(/\\s+/g, ' ').trim()),
                numPanelHidden: document.getElementById('diff-num-panel').hidden,
                dels: document.querySelectorAll('#diff-view del.diff-del').length,
                ins: document.querySelectorAll('#diff-view ins.diff-ins').length,
                numDel: document.querySelectorAll('#diff-view del.diff-del.is-num').length,
                numIns: document.querySelectorAll('#diff-view ins.diff-ins.is-num').length,
                viewText: document.getElementById('diff-view').textContent,
                sameHidden: document.getElementById('diff-same-note').hidden,
                chips: Array.from(document.querySelectorAll('#result .sum-chip')).map(c => c.innerText.replace(/\\s+/g, ' ').trim())
            })""")
            check(d["line"] == "추가 0건 · 삭제 0건 · 숫자/날짜 변경 7건", f"diff: 한 줄 요약 '{d['line']}'")
            check(d["add"] == "0" and d["del"] == "0" and d["num"] == "7", f"diff: 상단 건수 추가 {d['add']} · 삭제 {d['del']} · 숫자/날짜 변경 {d['num']}")
            check(len(d["chips"]) == 3 and "추가 0 건" in d["chips"][0] and "삭제 0 건" in d["chips"][1] and "숫자/날짜 변경 7 건" in d["chips"][2],
                  f"diff: 요약 칩 3종 {d['chips']}")
            check(not d["numPanelHidden"] and len(d["numItems"]) == 7, f"diff: 숫자/날짜 변경 배지 {len(d['numItems'])}건")
            check(any("250,000,000원으로" in x and "280,000,000원으로" in x for x in d["numItems"]), f"diff: 보증금 변경 배지 ({d['numItems'][:2]})")
            check(any("15일" in x and "22일" in x for x in d["numItems"]), "diff: 잔금일 변경 배지 15일 → 22일")
            check(d["dels"] == 7 and d["ins"] == 7 and d["numDel"] == 7 and d["numIns"] == 7,
                  f"diff: 숫자 변경 7쌍이 del {d['dels']} · ins {d['ins']} (is-num {d['numDel']}/{d['numIns']})로 표시")
            check("27일부터" in d["viewText"] and "제5조 (확정일자)" in d["viewText"], "diff: 전체 비교 본문에 수정본·동일 조항 포함")
            check(d["sameHidden"], "diff: 변경 있음 → '두 문서 같음' 안내 숨김")
            page.add_style_tag(content=".site-header{position:static !important}")
            page.screenshot(path=str(BROWSER_DIR / "doccheck-diff-desktop.png"), full_page=True)

            # 달라진 부분만 보기 토글
            full_len = len(d["viewText"])
            page.check("#diff-changed-only")
            wait_state(page, "ok")
            only = page.evaluate("""() => ({
                len: document.getElementById('diff-view').textContent.length,
                numDel: document.querySelectorAll('#diff-view del.diff-del.is-num').length,
                note: document.getElementById('diff-view-note').textContent,
                text: document.getElementById('diff-view').textContent
            })""")
            check(only["len"] < full_len and only["numDel"] == 7, f"diff: 달라진 부분만 보기 → 본문 {full_len}→{only['len']}자, 숫자 변경 7쌍 유지")
            check("주변만" in only["note"] and "제5조 (확정일자)" not in only["text"], f"diff: 달라진 부분만 보기 안내·동일 조항 접힘 ({only['note']})")
            page.uncheck("#diff-changed-only")
            wait_state(page, "ok")
            check("제5조 (확정일자)" in page.locator("#diff-view").inner_text(), "diff: 토글 해제 → 전체 문서 복원")

            # 추가·삭제·숫자 변경이 섞인 비교
            set_value(page, "#diff-a", "제1조 임대인은 보증금을 반환한다.\n제2조 계약 기간은 24개월이다.")
            set_value(page, "#diff-b", "제1조 임대인은 보증금을 즉시 반환한다.\n제2조 계약 기간은 12개월이다.\n제3조 관리비는 임차인이 부담한다.")
            page.click("#diff-run-btn")
            wait_state(page, "ok")
            mix = page.evaluate("""() => ({
                add: document.getElementById('diff-count-add').textContent,
                del: document.getElementById('diff-count-del').textContent,
                num: document.getElementById('diff-count-num').textContent,
                ins: Array.from(document.querySelectorAll('#diff-view ins.diff-ins')).map(x => x.textContent),
                dels: Array.from(document.querySelectorAll('#diff-view del.diff-del')).map(x => x.textContent),
                numItems: Array.from(document.querySelectorAll('#diff-num-list .diff-num-item')).map(x => x.innerText.replace(/\\s+/g, ' ').trim())
            })""")
            check(mix["add"] == "2" and mix["del"] == "0" and mix["num"] == "1", f"diff: 섞인 변경 → 추가 {mix['add']} · 삭제 {mix['del']} · 숫자/날짜 변경 {mix['num']}")
            check(any("즉시" in x for x in mix["ins"]) and any("제3조" in x for x in mix["ins"]), f"diff: 추가 문장 초록 표시 {mix['ins']}")
            check(any("24개월이다." in x for x in mix["numItems"]) and any("12개월이다." in x for x in mix["numItems"]), f"diff: 기간 변경 배지 {mix['numItems']}")

            # 삭제만 있는 비교
            set_value(page, "#diff-a", "제1조 계약금은 계약 시 지급한다. 제2조 중도해지 위약금을 부과한다.")
            set_value(page, "#diff-b", "제1조 계약금은 계약 시 지급한다.")
            page.click("#diff-run-btn")
            wait_state(page, "ok")
            del_info = page.evaluate("""() => ({ count: document.getElementById('diff-count-del').textContent,
                dels: Array.from(document.querySelectorAll('#diff-view del.diff-del')).map(x => x.textContent).join(' ') })""")
            check(del_info["count"] == "1" and "위약금" in del_info["dels"], f"diff: 삭제된 문장 빨간 취소선 표시 ({del_info['count']} · {del_info['dels'][:40]})")

            # 동일 문서
            same_text = "제1조 이 계약서는 양 당사자가 서명한 날부터 효력이 있다."
            set_value(page, "#diff-a", same_text)
            set_value(page, "#diff-b", same_text)
            page.click("#diff-run-btn")
            wait_state(page, "ok")
            check(page.locator("#diff-summary-line").inner_text() == "추가 0건 · 삭제 0건 · 숫자/날짜 변경 0건"
                  and page.locator("#diff-same-note").is_visible() and page.locator("#diff-num-panel").is_hidden(),
                  "diff: 동일 문서 → 0건 요약 · 같음 안내 · 숫자 배지 숨김")
            check(page.locator("#diff-view").inner_text() == same_text, "diff: 동일 문서 → 원문 그대로 표시")

            # 파일 불러오기 (초안·수정본)
            fa = VERIFY / "diff-a.txt"; fb = VERIFY / "diff-b.txt"
            fa.write_text("보증금 250,000,000원, 잔금일 2027년 1월 15일", encoding="utf-8")
            fb.write_text("보증금 280,000,000원, 잔금일 2027년 1월 22일", encoding="utf-8")
            page.click("#diff-clear-btn")
            page.wait_for_timeout(60)
            page.set_input_files("#diff-a-file", str(fa))
            page.set_input_files("#diff-b-file", str(fb))
            page.wait_for_function("() => document.getElementById('diff-a').value.indexOf('250,000,000') >= 0 && document.getElementById('diff-b').value.indexOf('280,000,000') >= 0", timeout=5000)
            check("diff-a.txt" in page.locator("#diff-a-file-name").inner_text() and "불러옴" in page.locator("#diff-a-file-name").inner_text(),
                  "diff: 파일 불러오기 → 초안 입력란·파일 이름 표시")
            page.click("#diff-run-btn")
            wait_state(page, "ok")
            check(page.locator("#diff-count-num").inner_text() == "2" and page.locator("#diff-count-add").inner_text() == "0",
                  "diff: 파일 2개 비교 → 숫자/날짜 변경 2건")

            # 복사 · 인쇄
            page.click("#diff-sample-btn")
            wait_state(page, "ok")
            page.click("#diff-copy-btn")
            page.wait_for_timeout(150)
            check("복사했습니다" in page.locator("#diff-copy-status").inner_text(), f"diff: 비교 결과 복사 상태 ({page.locator('#diff-copy-status').inner_text()})")
            try:
                rep = page.evaluate("() => navigator.clipboard.readText()")
                check("[계약서 수정본 비교 결과]" in rep and "추가 0건 · 삭제 0건 · 숫자/날짜 변경 7건" in rep and "250,000,000원으로 → 280,000,000원으로" in rep,
                      "diff: 복사된 리포트에 요약·숫자 변경 목록 포함")
            except Exception as exc:
                print("    (클립보드 읽기는 건너뜀:", exc, ")")
            page.evaluate("() => { window.__printed = 0; window.print = () => { window.__printed += 1; }; }")
            page.click("#diff-print-btn")
            check(page.evaluate("() => window.__printed") == 1, "diff: 인쇄 버튼 → window.print() 호출")
            page.emulate_media(media="print")
            pr = page.evaluate("""() => ({
                header: getComputedStyle(document.querySelector('.site-header')).display,
                tool: getComputedStyle(document.getElementById('tool')).display,
                result: getComputedStyle(document.getElementById('result')).display,
                printOnly: getComputedStyle(document.querySelector('.print-only')).display,
                viewMax: getComputedStyle(document.getElementById('diff-view')).maxHeight,
                guide: getComputedStyle(document.getElementById('guide')).display
            })""")
            check(pr["header"] == "none" and pr["tool"] == "none" and pr["guide"] == "none" and pr["result"] != "none"
                  and pr["printOnly"] != "none", f"diff: @media print — 헤더·입력·안내 숨기고 결과·제목만 표시 ({pr})")
            check(pr["viewMax"] == "none", f"diff: @media print — 비교 본문 높이 제한 해제 ({pr['viewMax']})")
            page.emulate_media(media="screen")

            # 빈 입력
            page.click("#diff-clear-btn")
            page.wait_for_timeout(60)
            check(page.evaluate("() => document.documentElement.dataset.diffState") == "idle", "diff: 지우기 → idle")
            page.click("#diff-run-btn")
            wait_state(page, "empty")
            check(page.locator("#empty-msg").is_visible() and page.locator("#result").is_hidden(), "diff: 빈 입력 → 안내 문구·결과 숨김")

            # 결과 표시 상태 가로 넘침
            page.click("#diff-sample-btn")
            wait_state(page, "ok")
            ov, ok = overflow_ok(page)
            check(ok, f"diff: 1280px 결과 표시 상태 가로 넘침 0 ({ov})")
            ctx.close()

            # diff 모바일 390×844 · 320
            for vw, vh in [(390, 844), (320, 720)]:
                ctx = browser.new_context(viewport={"width": vw, "height": vh}, locale="ko-KR", is_mobile=True, has_touch=True)
                page = ctx.new_page()
                attach(page, f"diff-{vw}", xhr_log)
                page.route("**/*", make_router(base))
                page.goto(f"{base}/diff.html", wait_until="load")
                top = page.evaluate("() => Math.round(document.getElementById('diff-a').getBoundingClientRect().top + window.scrollY)")
                check(top <= vh, f"diff: {vw}×{vh}에서 #diff-a top={top}px ≤ {vh}")
                ov, ok = overflow_ok(page)
                check(ok, f"diff: {vw}px 첫 화면 가로 넘침 0 ({ov})")
                if vw == 390:
                    page.locator(".nav-tools > summary").click()
                    ov2, ok2 = overflow_ok(page)
                    check(ok2 and page.locator("#modudot-menu-life a:visible").count() == 9, f"diff: 390px 드롭다운 열림 넘침 0 · 항목 9개 ({ov2})")
                    page.keyboard.press("Escape")
                    bad = small_font_count(page)
                    check(bad == [], f"diff: 390px 13px 미만 글씨 0건 ({bad[:2]})")
                page.click("#diff-sample-btn")
                wait_state(page, "ok")
                ov3, ok3 = overflow_ok(page)
                check(ok3, f"diff: {vw}px 결과 표시 후 가로 넘침 0 ({ov3})")
                if vw == 390:
                    bad2 = small_font_count(page)
                    check(bad2 == [], f"diff: 390px 결과 표시 후 13px 미만 글씨 0건 ({bad2[:2]})")
                    page.screenshot(path=str(VERIFY / "doc-check-diff-mobile390.png"), full_page=True)
                ctx.close()


            # ================= 2d. jeonse-safety.html — 전세보증금 안전도 & 특약 생성기 =================
            print("== 2d. jeonse-safety.html — 전세보증금 안전도 & 특약 생성기 ==")
            ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR")
            try:
                ctx.grant_permissions(["clipboard-read", "clipboard-write"])
            except Exception:
                pass
            page = ctx.new_page()
            attach(page, "jeonse-safety", xhr_log)
            page.route("**/*", make_router(base))
            page.goto(f"{base}/jeonse-safety.html", wait_until="load")
            check("전세보증금 안전도" in page.title() and page.title().endswith("| 모두닷"), f"jeonse: title ({page.title()[:52]}…)")
            check(page.locator("body").get_attribute("data-template") == "jeonse-safety", "jeonse: body data-template")
            check(page.locator("#js-price").is_visible() and page.locator("#js-deposit").is_visible(), "jeonse: 시세·보증금 입력란 표시")
            check(page.locator("#js-house-type option").count() == 3 and page.locator("#js-violation option").count() == 2 and page.locator("#js-tax option").count() == 3,
                  "jeonse: 집 유형 3종 · 위반건축물 2종 · 세금 체납 3종 선택지")
            check_dropdown(page, "jeonse-safety")
            ld = page.evaluate("() => JSON.parse(document.querySelector('script[type=\"application/ld+json\"]').textContent)")
            gt = [g.get("@type") for g in ld.get("@graph", [])]
            check("WebApplication" in gt and "BreadcrumbList" in gt and "FAQPage" in gt, "jeonse: JSON-LD WebApplication·BreadcrumbList·FAQPage")
            check(page.locator(".faq-item").count() == 4 and page.locator(".faq-item[open]").count() == 2, "jeonse: FAQ 4문항·상위 2개 open")

            # 빈 입력
            page.click("#js-run-btn")
            page.wait_for_timeout(120)
            check(page.evaluate("() => document.documentElement.dataset.jeonseState") == "empty" and page.locator("#empty-msg").is_visible() and page.locator("#result").is_hidden(),
                  "jeonse: 빈 입력 → 안내 문구·결과 숨김")

            # 예시 → 🟡 주의: 아파트 KB시세 3.2억 / 보증금 2.3억 / 근저당 4,800만
            page.click("#js-sample-btn")
            wait_state(page, "ok")
            j = page.evaluate("""() => ({
                ratio: document.getElementById('js-ratio').textContent,
                burden: document.getElementById('js-burden').textContent,
                level: document.getElementById('js-light').dataset.level,
                emoji: document.getElementById('js-light-emoji').textContent,
                light: document.getElementById('js-light-text').textContent,
                reasons: document.getElementById('js-light-reasons').textContent,
                guar: Array.from(document.querySelectorAll('.js-guar-card')).map(c => [c.dataset.inst, c.dataset.verdict, c.querySelector('.js-verdict').textContent]),
                clauses: document.querySelectorAll('#js-clause-list .js-clause').length,
                clauseCount: document.getElementById('js-clause-count').textContent,
                keys: Array.from(document.querySelectorAll('#js-clause-list .js-clause')).map(c => c.dataset.key),
                chips: Array.from(document.querySelectorAll('#js-clause-chips .mask-chip')).map(c => c.textContent),
                hugText: document.querySelector('.js-guar-card[data-inst="hug"]').innerText,
                lawNote: document.getElementById('js-law-note').textContent
            })""")
            check(j["ratio"] == "71.9%" and j["burden"] == "86.9%", f"jeonse: 전세가율 {j['ratio']} · 선순위 포함 부담률 {j['burden']}")
            check(j["level"] == "warn" and j["emoji"] == "🟡" and j["light"] == "주의" and "80% 초과" in j["reasons"], f"jeonse: 위험 신호등 🟡 주의 ({j['light']} · {j['reasons'][:40]})")
            check(j["guar"] == [["hug", "ok", "가능(참고)"], ["hf", "warn", "확인 필요"], ["sgi", "ok", "가능(참고)"]], f"jeonse: HUG·HF·SGI 참고 판정 {j['guar']}")
            check("인정 주택가격 320,000,000원" in j["hugText"] and "예상 보증한도 240,000,000원" in j["hugText"], "jeonse: HUG 인정가격 3.2억 · 예상 보증한도 2.4억 표시")
            check("근거 법령" in j["lawNote"] and "기준일 2027-01-02" in j["lawNote"] and "면책" in j["lawNote"], "jeonse: 판정 영역에 근거 법령·기준일·면책 명시")
            check("선순위채권 60% 기준은 2026-10-30" in j["hugText"], "jeonse: HUG 기준일·근거 안내(2026-10-30 개편)")
            check(j["clauses"] == 12 and j["clauseCount"] == "12", f"jeonse: 자동 조합 특약 {j['clauses']}개 (개수 표시 {j['clauseCount']})")
            for k in ["return", "guarantee", "lien-consent", "change", "pre-balance", "deposit-double", "docs", "household", "senior-mortgage", "tax-keep", "price-drop", "law"]:
                check(k in j["keys"], f"jeonse: 특약 '{k}' 포함")
            check("선순위 근저당권 채권최고액 48,000,000원" in page.locator('.js-clause[data-key="senior-mortgage"] .js-clause-text').inner_text(),
                  "jeonse: 선순위 근저당 특약에 48,000,000원 반영")
            check("전세가율 71.9% · 선순위 포함 부담률 86.9%" in page.locator('.js-clause[data-key="price-drop"] .js-clause-why').inner_text(),
                  "jeonse: 부담률 80% 초과 → 담보가치 하락 특약 자동 포함")
            check("아파트" in j["chips"] and "KB시세 등 시세" in j["chips"] and "선순위 근저당 48,000,000원" in j["chips"], f"jeonse: 적용 조건 칩 {j['chips'][:4]}")

            # 특약 원클릭 복사
            page.locator('.js-clause[data-key="guarantee"] .js-copy-clause').click()
            page.wait_for_timeout(180)
            check("복사했습니다" in page.locator("#js-copy-status").inner_text(), f"jeonse: 특약 문구 원클릭 복사 ({page.locator('#js-copy-status').inner_text()[:28]}…)")
            try:
                clip = page.evaluate("() => navigator.clipboard.readText()")
                check(clip.startswith("제2조 (보증보험 가입 조건·거절 시 계약 해제)") and "계약금과 기지급금 전액을 즉시 반환" in clip,
                      "jeonse: 복사된 특약 문구 = 제2조 보증보험 조건")
            except Exception as exc:
                print("    (클립보드 읽기는 건너뜀:", exc, ")")
            page.click("#js-copy-all-btn")
            page.wait_for_timeout(180)
            check("점검 결과와 특약 문구를 클립보드에 복사했습니다" in page.locator("#js-copy-status").inner_text(), "jeonse: 점검 결과·특약 전체 복사 상태")
            try:
                clip2 = page.evaluate("() => navigator.clipboard.readText()")
                check("[전세보증금 안전도 점검 결과]" in clip2 and "위험 신호등: 🟡 주의" in clip2 and "HUG 전세반환보증: 가능(참고)" in clip2,
                      "jeonse: 전체 복사 리포트에 요약·판정 포함")
            except Exception as exc:
                print("    (클립보드 읽기는 건너뜀:", exc, ")")

            # 🔴 위험 시나리오: 빌라·다가구 · 공시가격 2억 · 보증금 2.5억 · 근저당 5,000만 · 선순위 보증금 1억 · 위반건축물 · 세금 체납
            page.select_option("#js-house-type", "villa")
            page.select_option("#js-price-basis", "official")
            set_value(page, "#js-price", "200000000")
            set_value(page, "#js-deposit", "250000000")
            set_value(page, "#js-mortgage", "50000000")
            set_value(page, "#js-senior-deposit", "100000000")
            page.select_option("#js-violation", "yes")
            page.select_option("#js-tax", "delinquent")
            page.click("#js-run-btn")
            wait_state(page, "ok")
            red = page.evaluate("""() => ({
                ratio: document.getElementById('js-ratio').textContent,
                burden: document.getElementById('js-burden').textContent,
                level: document.getElementById('js-light').dataset.level,
                emoji: document.getElementById('js-light-emoji').textContent,
                reasons: document.getElementById('js-light-reasons').textContent,
                guar: Array.from(document.querySelectorAll('.js-guar-card')).map(c => [c.dataset.inst, c.dataset.verdict]),
                keys: Array.from(document.querySelectorAll('#js-clause-list .js-clause')).map(c => c.dataset.key),
                hugText: document.querySelector('.js-guar-card[data-inst="hug"]').innerText,
                sgiText: document.querySelector('.js-guar-card[data-inst="sgi"]').innerText
            })""")
            check(red["ratio"] == "89.3%" and red["burden"] == "142.9%", f"jeonse: 공시가격 2억 빌라 → 인정가격 2.8억 기준 전세가율 {red['ratio']} · 부담률 {red['burden']}")
            check(red["level"] == "danger" and red["emoji"] == "🔴" and "90% 초과" in red["reasons"] and "위반건축물" in red["reasons"] and "세금 체납" in red["reasons"],
                  "jeonse: 🔴 위험 신호(부담률 90% 초과 · 위반건축물 · 세금 체납)")
            check(red["guar"] == [["hug", "fail"], ["hf", "fail"], ["sgi", "fail"]], f"jeonse: 빌라 공시가격·체납 → HUG·HF·SGI 불가(참고) {red['guar']}")
            check("인정 주택가격 280,000,000원" in red["hugText"] and "공시가격 × 140%" in red["hugText"], "jeonse: HUG 공시가격 140% 인정가격 2.8억 표시")
            check("인정 주택가격 260,000,000원" in red["sgiText"] and "공시가격 × 130%" in red["sgiText"], "jeonse: SGI 공시가격 130% 인정가격 2.6억 표시")
            for k in ["violation", "tax-delinquent", "senior-deposit", "villa-ledger", "price-drop"]:
                check(k in red["keys"], f"jeonse: 위험 시나리오 특약 '{k}' 포함")

            # 🟢 안전 시나리오: 아파트 KB시세 5억 · 보증금 3억(60%) · 선순위 없음 · 확인 완료
            page.select_option("#js-house-type", "apartment")
            page.select_option("#js-price-basis", "market")
            set_value(page, "#js-price", "5억")
            set_value(page, "#js-deposit", "3억")
            set_value(page, "#js-mortgage", "0")
            set_value(page, "#js-senior-deposit", "0")
            page.select_option("#js-violation", "no")
            page.select_option("#js-tax", "ok")
            page.click("#js-run-btn")
            wait_state(page, "ok")
            safe = page.evaluate("""() => ({
                ratio: document.getElementById('js-ratio').textContent,
                burden: document.getElementById('js-burden').textContent,
                level: document.getElementById('js-light').dataset.level,
                emoji: document.getElementById('js-light-emoji').textContent,
                light: document.getElementById('js-light-text').textContent,
                guar: Array.from(document.querySelectorAll('.js-guar-card')).map(c => [c.dataset.inst, c.dataset.verdict]),
                keys: Array.from(document.querySelectorAll('#js-clause-list .js-clause')).map(c => c.dataset.key)
            })""")
            check(safe["ratio"] == "60.0%" and safe["burden"] == "60.0%", f"jeonse: 5억 집 3억 보증금 → 전세가율 {safe['ratio']} · 부담률 {safe['burden']} ('5억' 단위 입력 파싱)")
            check(safe["level"] == "safe" and safe["emoji"] == "🟢" and safe["light"] == "안전", f"jeonse: 🟢 안전 신호 ({safe['light']})")
            check(safe["guar"] == [["hug", "ok"], ["hf", "warn"], ["sgi", "ok"]], f"jeonse: 안전 시나리오 판정 {safe['guar']}")
            check("senior-mortgage" not in safe["keys"] and "price-drop" not in safe["keys"] and "household" in safe["keys"] and "tax-keep" in safe["keys"],
                  "jeonse: 선순위 없음 → 근저당·가격하락 특약 제외, 타 세대 전입·세금 유지 특약 포함")

            # 결과 표시 상태 가로 넘침 · 스크린샷
            ov, ok = overflow_ok(page)
            check(ok, f"jeonse: 1280px 결과 표시 상태 가로 넘침 0 ({ov})")
            page.add_style_tag(content=".site-header{position:static !important}")
            page.evaluate("() => document.getElementById('result').scrollIntoView({block: 'start'})")
            page.wait_for_timeout(200)
            page.locator("#result").screenshot(path=str(VERIFY / "doc-check-jeonse-result.png"))
            page.screenshot(path=str(VERIFY / "doc-check-jeonse-desktop.png"), full_page=True)
            ctx.close()

            # jeonse-safety 모바일 390×844 · 320
            for vw, vh in [(390, 844), (320, 720)]:
                ctx = browser.new_context(viewport={"width": vw, "height": vh}, locale="ko-KR", is_mobile=True, has_touch=True)
                page = ctx.new_page()
                attach(page, f"jeonse-{vw}", xhr_log)
                page.route("**/*", make_router(base))
                page.goto(f"{base}/jeonse-safety.html", wait_until="load")
                top = page.evaluate("() => Math.round(document.getElementById('js-price').getBoundingClientRect().top + window.scrollY)")
                check(top <= vh, f"jeonse: {vw}×{vh}에서 #js-price top={top}px ≤ {vh}")
                ov, ok = overflow_ok(page)
                check(ok, f"jeonse: {vw}px 첫 화면 가로 넘침 0 ({ov})")
                if vw == 390:
                    page.locator(".nav-tools > summary").click()
                    ov2, ok2 = overflow_ok(page)
                    check(ok2 and page.locator("#modudot-menu-life a:visible").count() == 9, f"jeonse: 390px 드롭다운 열림 넘침 0 · 항목 9개 ({ov2})")
                    page.keyboard.press("Escape")
                    bad = small_font_count(page)
                    check(bad == [], f"jeonse: 390px 13px 미만 글씨 0건 ({bad[:2]})")
                page.click("#js-sample-btn")
                wait_state(page, "ok")
                ov3, ok3 = overflow_ok(page)
                check(ok3, f"jeonse: {vw}px 결과 표시 후 가로 넘침 0 ({ov3})")
                if vw == 390:
                    bad2 = small_font_count(page)
                    check(bad2 == [], f"jeonse: 390px 결과 표시 후 13px 미만 글씨 0건 ({bad2[:2]})")
                    page.screenshot(path=str(VERIFY / "doc-check-jeonse-mobile390.png"), full_page=True)
                ctx.close()

            # ================= 2e. resume-check.html — 이력서·자소서 실수 & 민감정보 검사기 =================
            print("== 2e. resume-check.html — 이력서·자소서 실수 & 민감정보 검사기 ==")
            ctx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR", accept_downloads=True)
            try:
                ctx.grant_permissions(["clipboard-read", "clipboard-write"])
            except Exception:
                pass
            page = ctx.new_page()
            attach(page, "resume-check", xhr_log)
            page.route("**/*", make_router(base))
            page.goto(f"{base}/resume-check.html", wait_until="load")
            check("이력서·자소서 실수" in page.title() and page.title().endswith("| 모두닷"), f"resume: title ({page.title()[:52]}…)")
            check(page.locator("body").get_attribute("data-template") == "resume-check", "resume: body data-template")
            check(page.locator("#resume-input").is_visible() and page.locator("#resume-file").count() == 1, "resume: 텍스트 입력란·파일 불러오기 표시")
            check(page.locator("#target-company").is_visible() and page.locator("#prev-companies").is_visible(), "resume: 지원 회사명·이전 회사명 목록 입력란 표시")
            check_dropdown(page, "resume-check")
            ld = page.evaluate("() => JSON.parse(document.querySelector('script[type=\"application/ld+json\"]').textContent)")
            gt = [g.get("@type") for g in ld.get("@graph", [])]
            check("WebApplication" in gt and "BreadcrumbList" in gt and "FAQPage" in gt, "resume: JSON-LD WebApplication·BreadcrumbList·FAQPage")
            check(page.locator(".faq-item").count() == 4 and page.locator(".faq-item[open]").count() == 2, "resume: FAQ 4문항·상위 2개 open")

            # 빈 입력
            page.click("#rc-run-btn")
            page.wait_for_timeout(120)
            check(page.evaluate("() => document.documentElement.dataset.resumeState") == "empty" and page.locator("#empty-msg").is_visible() and page.locator("#result").is_hidden(),
                  "resume: 빈 입력 → 안내 문구·결과 숨김")

            # 예시 → 민감정보 7 · 회사명 3 · 문장·표기 5
            page.click("#rc-sample-btn")
            wait_state(page, "ok")
            r = page.evaluate("""() => ({
                sens: document.getElementById('rc-count-sensitive').textContent,
                comp: document.getElementById('rc-count-company').textContent,
                style: document.getElementById('rc-count-style').textContent,
                line: document.getElementById('rc-summary-line').textContent,
                withSp: document.getElementById('rc-count-with').textContent,
                withoutSp: document.getElementById('rc-count-without').textContent,
                words: document.getElementById('rc-count-words').textContent,
                sent: document.getElementById('rc-count-sentences').textContent,
                hl: document.getElementById('rc-hl-count').textContent,
                marks: document.querySelectorAll('#rc-preview mark.rc-hl').length,
                compItems: Array.from(document.querySelectorAll('#rc-company-list .rc-item')).map(x => [x.dataset.sev, x.querySelector('.rc-item-title').textContent]),
                sensItems: Array.from(document.querySelectorAll('#rc-sensitive-list .rc-item')).map(x => x.querySelector('.rc-item-title').textContent),
                sensText: document.getElementById('rc-sensitive-list').innerText,
                styleItems: Array.from(document.querySelectorAll('#rc-style-list .rc-item')).map(x => x.querySelector('.rc-item-title').textContent),
                previewText: document.getElementById('rc-preview').textContent,
                displayRaw: document.getElementById('rc-sensitive-list').innerText
            })""")
            check(r["sens"] == "7" and r["comp"] == "3" and r["style"] == "5", f"resume: 요약 칩 민감정보 {r['sens']}곳 · 회사명 확인 {r['comp']}건 · 문장·표기 {r['style']}건")
            check("민감정보 7곳 · 회사명 확인 3건 · 문장·표기 5건" in r["line"], f"resume: 한 줄 요약 ({r['line'][:48]}…)")
            check(r["withSp"] == "460자" and r["withoutSp"] == "382자" and r["words"].endswith("개") and r["sent"].endswith("개"),
                  f"resume: 글자수 공백 포함 {r['withSp']} · 공백 제외 {r['withoutSp']} · 단어 {r['words']} · 문장 {r['sent']}")
            titles = " | ".join(t for _, t in r["compItems"])
            check('지원 회사명 "한빛시큐리티" 1회 확인' in titles, f"resume: 지원 회사명 확인 ({titles[:60]})")
            check('이전 회사명 "가나다시스템" 1회 남아 있음' in titles and '이전 회사명 "예시정보통신" 1회 남아 있음' in titles, "resume: 이전 회사명 2개 잔존 경고")
            check('지원 회사와 다른 회사명 "대한금융지주" 1회' in titles, "resume: 다른 회사명(대한금융지주) 혼입 경고")
            check(r["sensItems"] == ["주민등록번호 1곳 노출", "사내 IP 2곳 노출", "내부 도메인·URL 2곳 노출", "계좌번호 1곳 노출", "연락처(전화) 1곳 노출"],
                  f"resume: 민감정보 유형별 건수 {r['sensItems']}")
            check("900101-*******" in r["sensText"] and "10.20.*.*" in r["sensText"] and "192.168.*.*" in r["sensText"] and "***-***-**6789" in r["sensText"] and "010-****-5678" in r["sensText"],
                  "resume: 민감정보는 가린 값으로 표시")
            check("900101-1234567" not in r["displayRaw"] and "010-1234-5678" not in r["displayRaw"], "resume: 민감정보 목록에 원문 번호 그대로 노출하지 않음")
            check(any("연속 공백 2곳" in t for t in r["styleItems"]) and any("문장부호 뒤 공백 없음 1곳" in t for t in r["styleItems"])
                  and any("문장부호 3회 이상 반복 1곳" in t for t in r["styleItems"]) and any("바로 이어서 반복된 단어 1곳" in t for t in r["styleItems"]),
                  f"resume: 문장·표기 점검 항목 {r['styleItems']}")
            check(r["marks"] == 11 and r["hl"] == "11", f"resume: 미리보기 하이라이트 {r['marks']}곳 = 표시 {r['hl']}")
            check("한빛시큐리티" in r["previewText"] and "900101-1234567" in r["previewText"], "resume: 미리보기에 원문과 강조 표시 유지")
            check("자주 반복된 단어 없음" in page.locator("#rc-repeat-list").inner_text(), "resume: 예시에는 3회 이상 반복 단어 없음")

            # 결과 복사
            page.click("#rc-copy-btn")
            page.wait_for_timeout(180)
            check("검사 결과를 클립보드에 복사했습니다" in page.locator("#rc-copy-status").inner_text(), f"resume: 검사 결과 복사 상태 ({page.locator('#rc-copy-status').inner_text()[:30]}…)")
            try:
                rep = page.evaluate("() => navigator.clipboard.readText()")
                check("[이력서·자소서 실수 & 민감정보 검사 결과]" in rep and "민감정보 노출 7곳" in rep and "900101-*******" in rep and "900101-1234567" not in rep,
                      "resume: 복사 리포트에 요약·가린 민감정보 포함")
            except Exception as exc:
                print("    (클립보드 읽기는 건너뜀:", exc, ")")

            # 파일 업로드 (.txt) + 지원 회사명 미확인
            up = VERIFY / "resume-upload-test.txt"
            up.write_text("안녕하세요. (주)가나다시스템에서 근무했습니다. 연락처 010-9876-5432, 메일 test.user@example.com\n192.168.10.20 서버 담당", encoding="utf-8")
            page.click("#rc-clear-btn")
            page.wait_for_timeout(80)
            check(page.evaluate("() => document.documentElement.dataset.resumeState") == "idle", "resume: 지우기 → idle")
            set_value(page, "#target-company", "네이버")
            set_value(page, "#prev-companies", "(주)가나다시스템")
            page.set_input_files("#resume-file", str(up))
            page.wait_for_function("() => document.getElementById('resume-input').value.indexOf('010-9876-5432') >= 0", timeout=5000)
            wait_state(page, "ok")
            fup = page.evaluate("""() => ({
                name: document.getElementById('resume-file-name').textContent,
                sens: document.getElementById('rc-count-sensitive').textContent,
                comp: document.getElementById('rc-count-company').textContent,
                compText: document.getElementById('rc-company-list').innerText,
                sensText: document.getElementById('rc-sensitive-list').innerText
            })""")
            check("resume-upload-test.txt" in fup["name"] and "불러옴" in fup["name"], "resume: .txt 파일 불러오기 → 파일 이름 표시")
            check(fup["sens"] == "3" and "사내 IP 1곳" in fup["sensText"] and "연락처(전화) 1곳" in fup["sensText"] and "연락처(이메일) 1곳" in fup["sensText"],
                  f"resume: 업로드 파일에서 연락처 2·사내 IP 1 탐지 ({fup['sens']})")
            check(fup["comp"] == "2" and '이전 회사명 "가나다시스템" 1회 남아 있음' in fup["compText"] and '지원 회사명 "네이버" — 본문에서 확인되지 않음' in fup["compText"],
                  f"resume: 이전 회사명 잔존 + 지원 회사명 미확인 ({fup['comp']})")

            # 다른 회사명만 있는 텍스트 + 틀린 주민번호(날짜 오류)는 탐지하지 않음
            set_value(page, "#target-company", "네이버")
            set_value(page, "#prev-companies", "")
            set_value(page, "#resume-input", "(주)카카오 에서 일하고 싶습니다. 주민번호 940231-1234567 은 오타입니다.")
            page.click("#rc-run-btn")
            wait_state(page, "ok")
            misc = page.evaluate("""() => ({
                comp: document.getElementById('rc-count-company').textContent,
                compText: document.getElementById('rc-company-list').innerText,
                sens: document.getElementById('rc-count-sensitive').textContent,
                sensText: document.getElementById('rc-sensitive-list').innerText
            })""")
            check('지원 회사와 다른 회사명 "카카오" 1회' in misc["compText"] and misc["comp"] == "2", f"resume: 다른 회사명 카카오 혼입 + 지원 회사명 미확인 ({misc['comp']})")
            check(misc["sens"] == "0" and "민감정보 없음" in misc["sensText"], "resume: 생년월일이 틀린 주민번호 모양(940231-1234567)은 탐지하지 않음")

            # 사내 IP 대역 172.16~31.x·10.x 탐지, 공인 IP(8.8.8.8)는 제외
            set_value(page, "#resume-input", "내부 서버 172.20.1.5 와 10.0.0.7, 공인 DNS 8.8.8.8 은 내부망이 아닙니다.")
            page.click("#rc-run-btn")
            wait_state(page, "ok")
            ipinfo = page.evaluate("""() => ({
                sens: document.getElementById('rc-count-sensitive').textContent,
                text: document.getElementById('rc-sensitive-list').innerText
            })""")
            check(ipinfo["sens"] == "2" and "사내 IP 2곳 노출" in ipinfo["text"] and "172.20.*.*" in ipinfo["text"] and "10.0.*.*" in ipinfo["text"] and "사내 IP 3곳" not in ipinfo["text"],
                  "resume: 사내 IP 172.20.1.5·10.0.0.7 탐지 · 공인 IP 8.8.8.8 제외")

            # 반복 단어(과다) · 괄호 짝 불일치
            set_value(page, "#resume-input", "업무 역량을 키웠고 업무 협업을 했으며 업무 보고를 했습니다. (주)한빛 (테스트")
            set_value(page, "#target-company", "")
            page.click("#rc-run-btn")
            wait_state(page, "ok")
            rep2 = page.evaluate("""() => ({
                repeat: document.getElementById('rc-repeat-list').innerText,
                style: document.getElementById('rc-style-list').innerText,
                styleCount: document.getElementById('rc-count-style').textContent
            })""")
            check('"업무" 3회' in rep2["repeat"], f"resume: 3회 이상 반복 단어 '업무' 탐지 ({rep2['repeat'][:60]})")
            check("괄호 짝 불일치" in rep2["style"] and "( ) (여는 괄호 2개 · 닫는 괄호 1개)" in rep2["style"], "resume: 괄호 짝 불일치 탐지")

            # 결과 표시 상태 가로 넘침 · 스크린샷
            page.click("#rc-sample-btn")
            wait_state(page, "ok")
            ov, ok = overflow_ok(page)
            check(ok, f"resume: 1280px 결과 표시 상태 가로 넘침 0 ({ov})")
            page.add_style_tag(content=".site-header{position:static !important}")
            page.evaluate("() => document.getElementById('result').scrollIntoView({block: 'start'})")
            page.wait_for_timeout(200)
            page.locator("#result").screenshot(path=str(VERIFY / "doc-check-resume-result.png"))
            page.screenshot(path=str(VERIFY / "doc-check-resume-desktop.png"), full_page=True)
            ctx.close()

            # resume-check 모바일 390×844 · 320
            for vw, vh in [(390, 844), (320, 720)]:
                ctx = browser.new_context(viewport={"width": vw, "height": vh}, locale="ko-KR", is_mobile=True, has_touch=True)
                page = ctx.new_page()
                attach(page, f"resume-{vw}", xhr_log)
                page.route("**/*", make_router(base))
                page.goto(f"{base}/resume-check.html", wait_until="load")
                top = page.evaluate("() => Math.round(document.getElementById('resume-input').getBoundingClientRect().top + window.scrollY)")
                check(top <= vh, f"resume: {vw}×{vh}에서 #resume-input top={top}px ≤ {vh}")
                ov, ok = overflow_ok(page)
                check(ok, f"resume: {vw}px 첫 화면 가로 넘침 0 ({ov})")
                if vw == 390:
                    page.locator(".nav-tools > summary").click()
                    ov2, ok2 = overflow_ok(page)
                    check(ok2 and page.locator("#modudot-menu-life a:visible").count() == 9, f"resume: 390px 드롭다운 열림 넘침 0 · 항목 9개 ({ov2})")
                    page.keyboard.press("Escape")
                    bad = small_font_count(page)
                    check(bad == [], f"resume: 390px 13px 미만 글씨 0건 ({bad[:2]})")
                page.click("#rc-sample-btn")
                wait_state(page, "ok")
                ov3, ok3 = overflow_ok(page)
                check(ok3, f"resume: {vw}px 결과 표시 후 가로 넘침 0 ({ov3})")
                if vw == 390:
                    bad2 = small_font_count(page)
                    check(bad2 == [], f"resume: 390px 결과 표시 후 13px 미만 글씨 0건 ({bad2[:2]})")
                    page.screenshot(path=str(VERIFY / "doc-check-resume-mobile390.png"), full_page=True)
                ctx.close()

            # ================= 2f. 광고 슬롯 사전 예약 — 승인 전 빈 칸 0 · 승인 후 라벨·간격 =================
            print("== 2f. 광고 슬롯 (.ad-slot) — 승인 전 숨김 · 승인 후 90px·광고 라벨·24px+ 간격 ==")
            AD_PAGES = [
                ("index", "/index.html", None),
                ("registry", "/registry.html", "#sample-btn"),
                ("mask", "/mask.html", "#mask-sample-btn"),
                ("diff", "/diff.html", "#diff-sample-btn"),
                ("jeonse-safety", "/jeonse-safety.html", "#js-sample-btn"),
                ("resume-check", "/resume-check.html", "#rc-sample-btn"),
                ("guide-jeonse-clauses", "/guide-jeonse-clauses.html", None),
                ("guide-registry-risk", "/guide-registry-risk.html", None),
            ]
            for pkey, purl, run_sel in AD_PAGES:
                actx = browser.new_context(viewport={"width": 1280, "height": 900}, locale="ko-KR")
                apage = actx.new_page()
                attach(apage, "ad-" + pkey, xhr_log)
                apage.route("**/*", make_router(base))
                apage.goto(base + purl, wait_until="load")
                pre = apage.evaluate("""() => Array.from(document.querySelectorAll('.ad-slot')).map(s => ({slot: s.dataset.adSlot, display: getComputedStyle(s).display, h: Math.round(s.getBoundingClientRect().height)}))""")
                check(len(pre) >= 2 and all(x["display"] == "none" and x["h"] == 0 for x in pre),
                      f"ad {pkey}: 승인 전 빈 .ad-slot {len(pre)}개 display:none · 높이 0 ({[(x['slot'], x['display'], x['h']) for x in pre][:2]})")
                if run_sel:
                    apage.click(run_sel)
                    wait_state(apage, "ok")
                post = apage.evaluate("""() => {
                    const slots = Array.from(document.querySelectorAll('.ad-slot'));
                    const target = slots.find(s => s.dataset.adSlot.endsWith('-after-result')) || slots[slots.length - 1];
                    const box = document.createElement('div'); box.textContent = 'AD'; box.style.height = '120px';
                    target.appendChild(box);
                    const cs = getComputedStyle(target);
                    const before = getComputedStyle(target, '::before');
                    const r = target.getBoundingClientRect();
                    let btnGap = null;
                    const btns = Array.from(document.querySelectorAll('#result button, #result .btn')).filter(b => b.getBoundingClientRect().height > 0);
                    const above = btns.filter(b => b.getBoundingClientRect().bottom <= r.top + 1);
                    if (above.length) {
                        above.sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom);
                        btnGap = Math.round(r.top - above[0].getBoundingClientRect().bottom);
                    }
                    return {slot: target.dataset.adSlot, display: cs.display, minH: cs.minHeight, h: Math.round(r.height),
                            label: before.content, marginTop: cs.marginTop, btnGap: btnGap};
                }""")
                check(post["display"] == "block" and post["minH"] == "90px" and post["h"] >= 110,
                      f"ad {pkey}: 승인 후 .ad-slot {post['slot']} 표시 · min-height {post['minH']} (높이 {post['h']}px)")
                check(post["label"] == '"광고"', f"ad {pkey}: 승인 후 상단 '광고' 라벨 ({post['label']})")
                check(post["marginTop"] == "28px", f"ad {pkey}: 슬롯 위 여백 {post['marginTop']} (24px+)")
                if post["btnGap"] is not None:
                    check(post["btnGap"] >= 24, f"ad {pkey}: 결과·복사 버튼과 광고 슬롯 간격 {post['btnGap']}px (≥24px)")
                actx.close()

            # ================= 3. 모바일 390×844 / 320 =================
            print("== 3. 모바일 390×844 — 첫 화면 입력란·가로 넘침·글씨 크기 ==")
            for key, name, want_items, want_risks in TOOLS:
                ctx = browser.new_context(viewport={"width": 390, "height": 844}, locale="ko-KR", is_mobile=True, has_touch=True)
                page = ctx.new_page()
                attach(page, key + "-m", xhr_log)
                page.route("**/*", make_router(base))
                page.goto(f"{base}/{key}.html", wait_until="load")
                top = page.evaluate("() => { const r = document.getElementById('doc-text').getBoundingClientRect(); return {top: Math.round(r.top + window.scrollY), bottom: Math.round(r.bottom + window.scrollY), h: Math.round(r.height)}; }")
                check(top["top"] <= 844, f"{key}: 390×844에서 #doc-text top={top['top']}px ≤ 844")
                ov, ok = overflow_ok(page)
                check(ok, f"{key}: 390px 첫 화면 가로 넘침 0 ({ov})")
                # 드롭다운 열림 상태 가로 넘침
                page.locator(".nav-tools > summary").click()
                ov2, ok2 = overflow_ok(page)
                check(ok2 and page.locator("#modudot-menu-life a:visible").count() == 9, f"{key}: 390px 드롭다운 열림 가로 넘침 0 · 항목 9개 ({ov2})")
                page.keyboard.press("Escape")
                bad = small_font_count(page)
                check(bad == [], f"{key}: 390px 13px 미만 글씨 0건 ({bad[:2]})")
                if key == "registry":
                    page.screenshot(path=str(VERIFY / "doc-check-mobile390.png"))
                # 결과 표시 후 넘침·글씨
                page.click("#sample-btn")
                wait_state(page, "ok")
                ov3, ok3 = overflow_ok(page)
                check(ok3, f"{key}: 390px 결과 표시 후 가로 넘침 0 ({ov3})")
                bad2 = small_font_count(page)
                check(bad2 == [], f"{key}: 390px 결과 표시 후 13px 미만 글씨 0건 ({bad2[:2]})")
                ctx.close()

            print("== 4. 320px 가로 넘침 ==")
            for key, name, _, _ in [("index", "index", 0, 0)] + [(t[0], t[1], 0, 0) for t in TOOLS]:
                ctx = browser.new_context(viewport={"width": 320, "height": 720}, locale="ko-KR", is_mobile=True, has_touch=True)
                page = ctx.new_page()
                attach(page, key + "-320", xhr_log)
                page.route("**/*", make_router(base))
                page.goto(f"{base}/{key}.html", wait_until="load")
                ov, ok = overflow_ok(page)
                check(ok, f"{key}: 320px 첫 화면 가로 넘침 0 ({ov})")
                if key != "index":
                    page.click("#sample-btn")
                    wait_state(page, "ok")
                    ov2, ok2 = overflow_ok(page)
                    check(ok2, f"{key}: 320px 결과 표시 후 가로 넘침 0 ({ov2})")
                ctx.close()

            # ================= 5. 개인정보·네트워크 · 콘솔 =================
            print("== 5. 개인정보 — 전송 0 · 외부 요청 · 콘솔 ==")
            non_local = [u for u in blocked_external if not u.startswith(base)]
            check(len(non_local) == 0, f"로컬 외 요청은 AdSense뿐 (기타 외부 요청 {len(non_local)}건: {non_local[:3]})")
            xhr_bad = [x for x in xhr_log if not is_ads(x[1])]
            check(len(xhr_bad) == 0, f"fetch/XHR 요청 0건 (발견 {len(xhr_bad)}: {xhr_bad[:3]})")
            check(console_errors == [], f"콘솔·페이지 오류 0건 ({console_errors[:3]})")

            # 스크린샷 확인
            print("== 6. 스크린샷 ==")
            for fn in ["doc-check-desktop.png", "doc-check-mobile390.png", "doc-check-registry-result.png",
                       "doc-check-mask-mobile390.png", "doc-check-diff-mobile390.png",
                       "doc-check-jeonse-desktop.png", "doc-check-jeonse-result.png", "doc-check-jeonse-mobile390.png",
                       "doc-check-resume-desktop.png", "doc-check-resume-result.png", "doc-check-resume-mobile390.png"]:
                fp = VERIFY / fn
                check(fp.is_file() and fp.stat().st_size > 8000, f"{fp} 생성 ({fp.stat().st_size if fp.exists() else 0} bytes)")
            for fn in ["doccheck-mask-desktop.png", "doccheck-diff-desktop.png"]:
                fp = BROWSER_DIR / fn
                check(fp.is_file() and fp.stat().st_size > 8000, f"{fp} 생성 ({fp.stat().st_size if fp.exists() else 0} bytes)")

            browser.close()
    finally:
        proc.terminate()

    print(f"\n결과: {checks - len(errors)}/{checks} 통과")
    if errors:
        for e in errors:
            print(" -", e)
        sys.exit(1)


if __name__ == "__main__":
    main()
