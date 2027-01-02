#!/usr/bin/env python3
"""계약·서류 점검 정적 검사 — 메타·SEO·3그룹 9개 메뉴·FAQ/JSON-LD 일치·템플릿/JS 위생·금지어·공식 출처 200."""
import html
import json
import pathlib
import re
import sys
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET

ROOT = pathlib.Path(__file__).resolve().parents[1]
errors = []
checks = 0

SITE = "https://doccheck.modudot.com/"
SERVICES = [
    ("생활·금융 계산기", "https://calculator.modudot.com/"),
    ("계약·서류 점검", "https://doccheck.modudot.com/"),
    ("오늘 환율", "https://exchange.modudot.com/"),
    ("이미지 편집기", "https://imagetool.modudot.com/"),
    ("PDF 생성·편집기", "https://pdftool.modudot.com/"),
    ("엑셀·CSV 변환기", "https://sheettool.modudot.com/"),
    ("QR 생성기", "https://qrtool.modudot.com/"),
    ("SEO·마케팅 도구", "https://seotool.modudot.com/"),
    ("네트워크·보안 도구", "https://networktool.modudot.com/"),
]
GROUPS = [
    ("💰 생활·금융", ["생활·금융 계산기", "계약·서류 점검", "오늘 환율"]),
    ("📁 문서·이미지", ["이미지 편집기", "PDF 생성·편집기", "엑셀·CSV 변환기"]),
    ("💼 비즈니스", ["QR 생성기", "SEO·마케팅 도구", "네트워크·보안 도구"]),
]
TOOLS = ["registry", "jeonse-contract", "employment-contract", "loan-contract", "freelance-contract"]
NEW_TOOLS = ["mask", "diff"]
NEW_TOOLS_V2 = ["jeonse-safety", "resume-check"]
GUIDES = ["guide-jeonse-clauses", "guide-registry-risk"]
FORBIDDEN = ["미니게임", "오늘뭐먹지", "사다리타기", "menu-roulette", "menupick", "룰렛", "돌림판",
             "kmu0201/doc-tool", "doccheck-tool.git "]
LEAK_EMAIL_PART = "tgseyeeulb"[::-1]
OFFICIAL_DOMAINS = ("law.go.kr", "easylaw.go.kr", "khug.or.kr", "hf.go.kr", "sgic.co.kr", "moel.go.kr", "moj.go.kr", "fsc.go.kr", "iros.go.kr", "pipc.go.kr", "kisa.or.kr")


def check(cond, label):
    global checks
    checks += 1
    if cond:
        print("  ✓", label)
    else:
        errors.append(label)
        print("  ✗", label)


def norm(s):
    s = re.sub(r"<[^>]+>", " ", s)
    s = html.unescape(s)
    return re.sub(r"\s+", " ", s).strip()


def extract_div(text, open_re):
    """open_re 로 찾은 <div ...> 부터 중첩 <div> 를 균형 있게 잘라낸다."""
    m = re.search(open_re, text)
    if not m:
        return ""
    i = m.start()
    depth = 0
    for tok in re.finditer(r"<div\b[^>]*>|</div>", text[i:]):
        depth += -1 if tok.group(0).startswith("</") else 1
        if depth == 0:
            return text[i:i + tok.end()]
    return ""


def main():
    print("== 파일 · 도메인 메타 ==")
    required = ["index.html", "about.html", "privacy.html", "terms.html", "404.html",
                "styles.css", "core.js", "app.js", "pwa.js", "sw.js", "favicon.svg", "CNAME", "robots.txt",
                "sitemap.xml", "ads.txt", "_config.yml", "README.md",
                "icon-192.png", "icon-512.png", "icon-maskable-192.png", "icon-maskable-512.png", "apple-touch-icon.png",
                "tests/check-site.py", "tests/unit-engine.py", "tests/browser-check.py"]
    required += [t + ".html" for t in TOOLS]
    required += [n + ".html" for n in NEW_TOOLS]
    required += [n + ".js" for n in NEW_TOOLS]
    required += [n + ".html" for n in NEW_TOOLS_V2]
    required += [n + ".js" for n in NEW_TOOLS_V2]
    required += [g + ".html" for g in GUIDES]
    required += ["guide-copy.js", "share.js"]
    required += ["templates/%s.js" % t for t in TOOLS]
    for f in required:
        check((ROOT / f).is_file(), "%s 존재" % f)
    cfg = (ROOT / "_config.yml").read_text(encoding="utf-8") if (ROOT / "_config.yml").is_file() else ""
    check("exclude:" in cfg and "tests" in cfg and "README.md" in cfg, "_config.yml: tests·README.md 배포 산출물 제외")
    check(not (ROOT / ".nojekyll").exists(), ".nojekyll 없음(Jekyll exclude 적용)")
    # CNAME 은 GitHub Pages 커스텀 도메인 자동 연결용 예외 파일(정적 검사에서 내용만 확인)
    check((ROOT / "CNAME").read_text(encoding="utf-8").strip() == "doccheck.modudot.com", "CNAME = doccheck.modudot.com (한 줄)")
    check((ROOT / "ads.txt").read_text(encoding="utf-8").strip() == "google.com, pub-3354868182171200, DIRECT, f08c47fec0942fa0", "ads.txt 정확히 일치")
    robots = (ROOT / "robots.txt").read_text(encoding="utf-8")
    check("User-agent: *" in robots and "Allow: /" in robots and "Sitemap: https://doccheck.modudot.com/sitemap.xml" in robots, "robots.txt 내용")
    st = ET.parse(ROOT / "sitemap.xml").getroot()
    ns = {"s": "http://www.sitemaps.org/schemas/sitemap/0.9"}
    locs = [e.text.strip() for e in st.findall(".//s:loc", ns)]
    lastmods = [e.text.strip() for e in st.findall(".//s:lastmod", ns)]
    check(locs[0] == "https://doccheck.modudot.com/" and lastmods[0] == "2027-01-02", "sitemap 첫 URL·lastmod 2027-01-02")
    check(len(locs) == 15, "sitemap URL 15개 (index + 5종 + 문서 도구 2종 + 전세·이력서 2종 + 가이드 2편 + about/privacy/terms) (%d)" % len(locs))
    check(all(u.startswith("https://doccheck.modudot.com/") for u in locs), "sitemap 모든 URL이 doccheck.modudot.com")
    check(all(m in ("2026-12-28", "2026-12-31", "2027-01-02") for m in lastmods), "sitemap lastmod는 2026-12-28·2026-12-31·2027-01-02만 사용")
    for n in NEW_TOOLS + NEW_TOOLS_V2:
        ent = [(u, m) for u, m in zip(locs, lastmods) if u == "https://doccheck.modudot.com/%s.html" % n]
        check(len(ent) == 1 and ent[0][1] == "2027-01-02", "sitemap에 %s.html (lastmod 2027-01-02) 포함" % n)
    for g in GUIDES:
        ent = [(u, m) for u, m in zip(locs, lastmods) if u == "https://doccheck.modudot.com/%s.html" % g]
        check(len(ent) == 1 and ent[0][1] == "2026-12-31", "sitemap에 %s.html (lastmod 2026-12-31) 포함" % g)
    for t in TOOLS:
        check(("https://doccheck.modudot.com/%s.html" % t) in locs, "sitemap에 %s.html 포함" % t)
    check("https://doccheck.modudot.com/privacy.html" in locs and "https://doccheck.modudot.com/terms.html" in locs, "sitemap에 정책 페이지 포함")

    index = (ROOT / "index.html").read_text(encoding="utf-8")
    print("== index.html 메타·SEO·보안 위생 ==")
    check('<html lang="ko">' in index and 'name="viewport"' in index, "한국어 문서 + viewport")
    check('<link rel="canonical" href="https://doccheck.modudot.com/">' in index, "canonical = https://doccheck.modudot.com/")
    for prop in ["og:type", "og:site_name", "og:title", "og:description", "og:url", "og:image", "og:locale"]:
        check('property="%s"' % prop in index, "%s 메타 존재" % prop)
    check('property="og:url" content="https://doccheck.modudot.com/"' in index, "og:url 일치")
    check('name="twitter:card"' in index, "twitter:card 메타")
    check("100% 브라우저 처리" in index, "상단 브라우저 처리 배지 문구")
    check(index.count("pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-3354868182171200") == 1, "AdSense 스크립트 정확히 1개")
    srcs = re.findall(r'<script[^>]+src="([^"]+)"', index)
    allowed = [s for s in srcs if s.startswith("https://pagead2.googlesyndication.com/") or s.startswith("./")]
    check(srcs == allowed, "index 외부 스크립트는 AdSense뿐 (%s)" % srcs)
    check("./pwa.js?v=14" in index and "./core.js" not in index and "./app.js" not in index, "index는 pwa.js만 로드(도구 엔진은 서류 페이지에서)")
    check(not re.search(r'<link[^>]+rel="stylesheet"[^>]+href="https?://', index), "외부 CSS/CDN 링크 없음")
    check(not re.search(r'\son[a-z]+\s*=\s*"', index), "index 인라인 이벤트 핸들러 없음")
    for t in TOOLS:
        check('href="./%s.html"' % t in index, "index → %s.html 카드 링크" % t)
    check(index.count('class="tool-card"') == 9, "index 도구 카드 9개 (서류 5 + 문서 도구 2 + 전세·취업 도구 2)")
    for n in NEW_TOOLS + NEW_TOOLS_V2:
        check('href="./%s.html"' % n in index, "index → %s.html 카드 링크" % n)
    check("하는 일" in index and "하지 않는 일" in index and 'class="does-grid"' in index, "index 하는 일/하지 않는 일")
    check("규칙 기반" in index and "이미지·스캔본" in index and "자문이 아닙니다" in index, "index 한계 안내(규칙 기반·스캔 불가·법률 자문 아님)")
    check("localStorage" in index and "이 기기에 임시 저장" in index, "index 개인정보 원칙(localStorage·임시 저장)")
    check(index.count('aria-current="page"') == 1, "index aria-current=page 1개")

    print("== index FAQ · JSON-LD · 본문 분량 ==")
    ld_scripts = re.findall(r'<script type="application/ld\+json">(.*?)</script>', index, re.S)
    check(len(ld_scripts) == 1, "index JSON-LD 스크립트 1개")
    ld = json.loads(ld_scripts[0])
    graph = ld.get("@graph", [])
    types = [g.get("@type") for g in graph]
    check("WebApplication" in types and "WebSite" in types and "FAQPage" in types, "index JSON-LD WebApplication·WebSite·FAQPage")
    faq_ld = next(g for g in graph if g.get("@type") == "FAQPage")
    qs = faq_ld["mainEntity"]
    check(len(qs) >= 8, "index FAQPage 질문 %d개 (≥8)" % len(qs))
    check(all(q["acceptedAnswer"]["text"].strip() for q in qs), "index 모든 FAQ 답변 비어 있지 않음")
    visible_q = re.findall(r'<details class="faq-item"(?: open)?>\s*<summary>(.*?)</summary>\s*<div class="faq-a"><p>(.*?)</p></div>', index, re.S)
    check(index.count('<details class="faq-item" open>') == 2, "index FAQ 상위 2문항만 기본 open")
    check(index.count('<details class="more-fold" id="faq" open>') == 1, "index FAQ 접힘 자체는 open(기본 노출 본문 확보)")
    check(len(visible_q) == len(qs), "index 화면 FAQ 개수 == JSON-LD (%d/%d)" % (len(visible_q), len(qs)))
    match = True
    for (vq, va), lq in zip(visible_q, qs):
        if norm(vq) != lq["name"].strip() or norm(va) != lq["acceptedAnswer"]["text"].strip():
            match = False
            print("    불일치:", norm(vq)[:40], "|", lq["name"][:40])
    check(match, "index 화면 FAQ 문구 == FAQPage JSON-LD 문구")
    guide = re.search(r'<section class="section seo-more".*?</section>', index, re.S)
    content = norm(guide.group(0) if guide else "")
    korean_chars = len(re.sub(r"\s+", "", content))
    check(korean_chars >= 1500, "index 가이드+FAQ 본문 분량 %d자 (≥1,500)" % korean_chars)
    check(index.count('<details class="more-fold"') == 2, "index 긴 글은 하단 접힘(details) 안에만 배치")
    check('class="guide-grid" id="guide"' in index, "index #guide 접힘 섹션")

    print("== 모든 HTML 페이지 공통 3그룹 9개 메뉴·링크 위생 ==")
    html_files = sorted(ROOT.glob("*.html"))
    for f in html_files:
        text = f.read_text(encoding="utf-8")
        if f.name == "404.html":
            check('name="robots" content="noindex' in text, "404.html: noindex")
        else:
            for name, url in SERVICES:
                check('href="%s"' % url in text, "%s: %s 링크" % (f.name, url))
            menu_html = extract_div(text, r'<div class="nav-menu nav-menu-tools" id="modudot-menu-life"[^>]*>')
            check(bool(menu_html), "%s: 모두닷 서비스 메뉴 존재" % f.name)
            if menu_html:
                titles = re.findall(r'class="modudot-menu-title"[^>]*>([^<>]+)</span>', menu_html)
                check(titles == [g[0] for g in GROUPS], "%s: 카테고리 제목 3개 %s" % (f.name, titles))
                groups = re.findall(r'<div class="modudot-menu-group"[^>]*>(.*?)</div>', menu_html, re.S)
                check(len(groups) == 3, "%s: 메뉴 그룹 3개 (%d)" % (f.name, len(groups)))
                if len(groups) == 3:
                    for (gname, expected), gh in zip(GROUPS, groups):
                        names = re.findall(r'>([^<>]+)</a>', gh)
                        check(names == expected, "%s: %s → %s" % (f.name, gname, names))
                    check([len(re.findall(r'<a ', gh)) for gh in groups] == [3, 3, 3], "%s: 그룹별 항목 수 3·3·3" % f.name)
                    life_links = re.findall(r'<a href="([^"]+)"[^>]*>([^<>]+)</a>', groups[0])
                    check(len(life_links) == 3 and life_links[2] == ("https://exchange.modudot.com/", "오늘 환율"),
                          "%s: 생활·금융 3번째 = 오늘 환율" % f.name)
                names_all = re.findall(r'<a href="https://[^"]+"[^>]*>([^<>]+)</a>', menu_html)
                check(names_all == [n for n, _ in SERVICES], "%s: 전체 9개 서비스 순서 %s" % (f.name, names_all))
                check(names_all[-1] == "네트워크·보안 도구", "%s: 네트워크·보안 도구 맨 끝 유지" % f.name)
            check(text.count('<header class="site-header">') == 1 and "modudot-bar" not in text and "modudot-toggle" not in text,
                  "%s: 1줄 유리 네이비 헤더 1개 (옛 2단 헤더 없음)" % f.name)
            nav_html = text.split('class="site-nav"', 1)[1].split("</nav>", 1)[0] if 'class="site-nav"' in text else ""
            order = [nav_html.find('class="pwa-install-btn" href="https://modudot.com/install"'), nav_html.find('<details class="nav-tools">'),
                     nav_html.find('class="nav-link" href="./guide-jeonse-clauses.html"'),
                     nav_html.find('class="nav-link" href="https://modudot.com/about"'), nav_html.find('id="navMoreToggle"')]
            check(-1 not in order and order == sorted(order),
                  "%s: 헤더 순서 [↓ 설치] · 전체 도구 ▾ · 가이드 · 소개 · ≡ (%s)" % (f.name, order))
            check('id="navMoreMenu"' in nav_html and 'href="./privacy.html"' in nav_html and 'href="./terms.html"' in nav_html,
                  "%s: 모바일 ≡ 시트에 주요 페이지·가이드·소개·정책 연결" % f.name)
            check(text.count('aria-current="page"') == 1 and '<a href="https://doccheck.modudot.com/" aria-current="page">계약·서류 점검</a>' in text,
                  "%s: 현재 페이지 계약·서류 점검 표시" % f.name)
        for m in re.finditer(r'<a\b[^>]*target="_blank"[^>]*>', text):
            check('rel="noopener noreferrer"' in m.group(0), "%s: _blank 링크 rel=noopener noreferrer" % f.name)
        check('rel="icon"' in text and 'lang="ko"' in text, "%s: lang·favicon" % f.name)
        check('href="mailto:contact@modudot.com"' in text and "contact@modudot.com" in text, "%s: 푸터 문의 mailto:contact@modudot.com" % f.name)
        if f.name != "404.html":
            check(text.count("pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=ca-pub-3354868182171200") == 1,
                  "%s: AdSense 스크립트 1개" % f.name)
            page_srcs = re.findall(r'<script[^>]+src="([^"]+)"', text)
            page_allowed = [s for s in page_srcs if s.startswith("https://pagead2.googlesyndication.com/") or s.startswith("./")]
            check(page_srcs == page_allowed, "%s: 외부 스크립트는 AdSense뿐 (%s)" % (f.name, page_srcs))
            check("<title>" in text and "</title>" in text, "%s: title 존재" % f.name)
            desc_m = re.search(r'<meta name="description" content="([^"]*)"', text)
            check(bool(desc_m) and 70 <= len(html.unescape(desc_m.group(1))) <= 170,
                  "%s: description 길이 %s자 (70~170)" % (f.name, len(html.unescape(desc_m.group(1))) if desc_m else 0))
            check('<meta name="theme-color" content="#0b2545">' in text, "%s: theme-color #0b2545" % f.name)

    titles = {}
    descs = {}
    for f in html_files:
        if f.name == "404.html":
            continue
        text = f.read_text(encoding="utf-8")
        titles.setdefault(re.search(r"<title>(.*?)</title>", text, re.S).group(1).strip(), []).append(f.name)
        descs.setdefault(re.search(r'<meta name="description" content="([^"]*)"', text).group(1), []).append(f.name)
    check(all(len(v) == 1 for v in titles.values()), "중복 title 없음 %s" % {k: v for k, v in titles.items() if len(v) > 1})
    check(all(len(v) == 1 for v in descs.values()), "중복 description 없음 %s" % {k[:30]: v for k, v in descs.items() if len(v) > 1})

    print("== 서류 페이지 5종 ==")
    for t in TOOLS:
        f = t + ".html"
        text = (ROOT / f).read_text(encoding="utf-8")
        url = SITE + f
        check('<link rel="canonical" href="%s">' % url in text, "%s: canonical" % f)
        check('property="og:url" content="%s"' % url in text, "%s: og:url 일치" % f)
        for prop in ["og:type", "og:site_name", "og:title", "og:description", "og:locale", "og:image"]:
            check('property="%s"' % prop in text, "%s: %s 메타 존재" % (f, prop))
        check('name="twitter:card"' in text, "%s: twitter:card 메타" % f)
        title_m = re.search(r"<title>(.*?)</title>", text, re.S).group(1)
        check(title_m.endswith("| 모두닷"), "%s: 제목 형식 '… | 모두닷' (%s)" % (f, title_m))
        check('body data-template="%s"' % t in text, "%s: body data-template=%s" % (f, t))
        check('<script src="./templates/%s.js?v=14" defer></script>' % t in text, "%s: 템플릿 %s.js 로드 (?v=14)" % (f, t))
        check('<script src="./core.js?v=14" defer></script>' in text and '<script src="./app.js?v=14" defer></script>' in text and '<script src="./pwa.js?v=14" defer></script>' in text,
              "%s: core.js·app.js·pwa.js 로드 (?v=14)" % f)
        check(not re.search(r'\son[a-z]+\s*=\s*"', text), "%s: 인라인 이벤트 핸들러 없음" % f)
        for eid in ["doc-text", "save-local", "analyze-btn", "sample-btn", "clear-btn", "extra-inputs", "result",
                    "summary", "registry-panel", "items-list", "risks-list", "checks-list", "doc-highlight", "hl-count", "empty-msg"]:
            check(('id="%s"' % eid) in text, "%s: 요소 #%s 존재" % (f, eid))
        check("이 기기에 임시 저장" in text and "기본 꺼짐" in text, "%s: 임시 저장 체크(기본 해제) 안내" % f)
        check("서버로 전송되지 않" in text or "서버로도 전송되지 않" in text, "%s: 미전송 고지" % f)
        check("규칙 기반" in text and "이미지/스캔 불가" in text and "법률 자문이 아님" in text, "%s: 한계 3줄 표기" % f)

        # FAQ 4문항: 상위 2개 open, JSON-LD와 문구 일치
        ld_s = re.findall(r'<script type="application/ld\+json">(.*?)</script>', text, re.S)
        check(len(ld_s) == 1, "%s: JSON-LD 스크립트 1개" % f)
        g = json.loads(ld_s[0]).get("@graph", [])
        gt = [x.get("@type") for x in g]
        check("WebApplication" in gt and "BreadcrumbList" in gt and "FAQPage" in gt, "%s: JSON-LD WebApplication·BreadcrumbList·FAQPage" % f)
        faq = next(x for x in g if x.get("@type") == "FAQPage")
        fqs = faq["mainEntity"]
        check(len(fqs) == 4, "%s: FAQPage 질문 4개 (%d)" % (f, len(fqs)))
        vis = re.findall(r'<details class="faq-item"(?: open)?>\s*<summary>(.*?)</summary>\s*<div class="faq-a"><p>(.*?)</p></div>', text, re.S)
        check(text.count('<details class="faq-item" open>') == 2, "%s: FAQ 상위 2문항만 기본 open" % f)
        check(len(vis) == len(fqs), "%s: 화면 FAQ 개수 == JSON-LD (%d/%d)" % (f, len(vis), len(fqs)))
        ok = True
        for (vq, va), lq in zip(vis, fqs):
            if norm(vq) != lq["name"].strip() or norm(va) != lq["acceptedAnswer"]["text"].strip():
                ok = False
                print("    불일치:", norm(vq)[:40], "|", lq["name"][:40])
        check(ok, "%s: 화면 FAQ 문구 == FAQPage JSON-LD 문구" % f)

        art = re.search(r'<article class="prose">(.*?)</article>', text, re.S)
        kc = len(re.sub(r"\s+", "", norm(art.group(1) if art else "")))
        check(1500 <= kc <= 2500, "%s: 가이드 본문 분량 %d자 (1,500~2,500)" % (f, kc))
        check("기준일 2026-12-28" in text, "%s: 기준일 2026-12-28" % f)
        check("면책" in art.group(1), "%s: 가이드 면책 안내" % f)
        art_links = re.findall(r'<a href="(https://[^"]+)"', art.group(1))
        check(len(art_links) >= 3 and all(any(d in u for d in OFFICIAL_DOMAINS) for u in art_links),
              "%s: 가이드 공식 출처 링크 %d개 (모두 공식 도메인)" % (f, len(art_links)))
        check("이 도구가 하지 않는 것" in art.group(1), "%s: '이 도구가 하지 않는 것' 안내" % f)

    print("== 가이드 페이지 2편 (전세 특약 문구 · 등기부 위험 신호) ==")
    for g in GUIDES:
        gf = g + ".html"
        text = (ROOT / gf).read_text(encoding="utf-8")
        url = SITE + gf
        check('<link rel="canonical" href="%s">' % url in text, "%s: canonical" % gf)
        check('property="og:url" content="%s"' % url in text, "%s: og:url 일치" % gf)
        check('property="og:type" content="article"' in text, "%s: og:type article" % gf)
        check('property="og:site_name" content="모두닷"' in text, "%s: og:site_name 모두닷" % gf)
        check('name="twitter:card"' in text, "%s: twitter:card 메타" % gf)
        check('body' in text and '<main id="main">' in text, "%s: 본문 구조" % gf)
        ld_s = re.findall(r'<script type="application/ld\+json">(.*?)</script>', text, re.S)
        check(len(ld_s) == 1, "%s: JSON-LD 스크립트 1개" % gf)
        gld = json.loads(ld_s[0]).get("@graph", [])
        gtypes = [x.get("@type") for x in gld]
        check("Article" in gtypes and "BreadcrumbList" in gtypes and "FAQPage" in gtypes, "%s: JSON-LD Article·BreadcrumbList·FAQPage" % gf)
        faq = next(x for x in gld if x.get("@type") == "FAQPage")
        qs = faq["mainEntity"]
        check(len(qs) >= 5, "%s: FAQPage 질문 %d개 (≥5)" % (gf, len(qs)))
        vis = re.findall(r'<details class="faq-item">\s*<summary>(.*?)</summary>\s*<div class="faq-a"><p>(.*?)</p></div>', text, re.S)
        check(len(vis) == len(qs), "%s: 화면 FAQ 개수 == JSON-LD (%d/%d)" % (gf, len(vis), len(qs)))
        ok = True
        for (vq, va), lq in zip(vis, qs):
            if norm(vq) != lq["name"].strip() or norm(va) != lq["acceptedAnswer"]["text"].strip():
                ok = False
                print("    불일치:", norm(vq)[:40], "|", lq["name"][:40])
        check(ok, "%s: 화면 FAQ 문구 == FAQPage JSON-LD 문구" % gf)
        art = re.search(r'<article class="prose">(.*?)</article>', text, re.S)
        kc = len(re.sub(r"\s+", "", norm(art.group(1) if art else "")))
        check(kc >= 2500, "%s: 가이드 본문 분량 %d자 (≥2,500)" % (gf, kc))
        check("면책" in (art.group(1) if art else ""), "%s: 면책 안내" % gf)
        check("<title>" in text and text.count("<title>") == 1, "%s: title 1개" % gf)
        check("2026-12-31" in text, "%s: 기준일 2026-12-31 표기" % gf)

    jeonse_g = (ROOT / "guide-jeonse-clauses.html").read_text(encoding="utf-8")
    reg_g = (ROOT / "guide-registry-risk.html").read_text(encoding="utf-8")
    check(jeonse_g.count('data-copy="') >= 10 and jeonse_g.count('copy-btn"') >= 10, "특약 가이드: 문구 복사 버튼 %d개 (≥10)" % jeonse_g.count('data-copy="'))
    ids = re.findall(r'data-copy="([a-z0-9-]+)"', jeonse_g)
    check(len(ids) == len(set(ids)) and all(('id="%s"' % i) in jeonse_g for i in ids), "특약 가이드: 복사 대상 id %d개 모두 존재" % len(ids))
    check('id="copy-status"' in jeonse_g and "guide-copy.js" in jeonse_g, "특약 가이드: 복사 상태 안내·guide-copy.js 연결")
    check("전세보증금반환보증" in jeonse_g and "전세보증보험" in jeonse_g and "확정일자" in jeonse_g and "대항력" in jeonse_g
          and "근저당" in jeonse_g and "관리비" in jeonse_g and "원상복구" in jeonse_g, "특약 가이드: 실무 키워드 포함")
    check("전세보증보험 반환 거절" in jeonse_g and "체크리스트" in jeonse_g, "특약 가이드: 반환 거절·체크리스트 섹션")
    check('href="./jeonse-contract.html#tool"' in jeonse_g and 'href="./registry.html#tool"' in jeonse_g, "특약 가이드: 계약서·등기부 점검 CTA")
    check("압류" in reg_g and "가압류" in reg_g and "가등기" in reg_g and "신탁" in reg_g and "채권최고액" in reg_g, "등기부 가이드: 위험 신호 키워드 포함")
    check("120~130%" in reg_g and "÷ 1.2" in reg_g.replace("1.2", "1.2") and "채권최고액" in reg_g, "등기부 가이드: 채권최고액 120~130% 계산법")
    check('href="./registry.html#tool"' in reg_g, "등기부 가이드: 등기부등본 점검 바로가기")
    check('<span class="signal-item">' not in jeonse_g and jeonse_g.count('class="signal-item"') >= 15, "특약 가이드: 위험 신호 체크리스트 %d항목 (≥15)" % jeonse_g.count('class="signal-item"'))

    print("== 주제 클러스터 내부 링크 ('함께 쓰면 좋은 도구') ==")
    rel_expect = {
        "jeonse-contract.html": ["./guide-jeonse-clauses.html", "./guide-registry-risk.html", "./registry.html",
                                 "https://pdftool.modudot.com/move-in-report.html", "https://pdftool.modudot.com/checklist.html", "https://pdftool.modudot.com/scan-pdf.html"],
        "registry.html": ["./guide-registry-risk.html", "./guide-jeonse-clauses.html", "./jeonse-contract.html",
                          "https://pdftool.modudot.com/checklist.html", "https://pdftool.modudot.com/scan-pdf.html", "https://pdftool.modudot.com/move-in-report.html"],
        "employment-contract.html": ["https://pdftool.modudot.com/invoice.html", "https://pdftool.modudot.com/stamp.html",
                                     "https://calculator.modudot.com/freelance-tax.html", "https://calculator.modudot.com/weekly-holiday-pay.html"],
        "freelance-contract.html": ["https://pdftool.modudot.com/invoice.html", "https://pdftool.modudot.com/stamp.html",
                                    "https://calculator.modudot.com/freelance-tax.html", "https://calculator.modudot.com/weekly-holiday-pay.html"],
        "loan-contract.html": ["https://calculator.modudot.com/dsr.html", "https://pdftool.modudot.com/checklist.html", "https://pdftool.modudot.com/scan-pdf.html", "./jeonse-contract.html"],
    }
    for fname, hrefs in rel_expect.items():
        text = (ROOT / fname).read_text(encoding="utf-8")
        m = re.search(r'<section[^>]+id="related".*?</section>', text, re.S)
        check(m is not None and m.group(0).count('class="related-card"') == len(hrefs), "%s: #related 카드 %d개" % (fname, len(hrefs)))
        block = m.group(0) if m else ""
        check(all(('href="%s"' % h) in block for h in hrefs), "%s: 관련 도구 링크 모두 포함" % fname)
        check(m is not None and text.index('id="related"') < text.index('<footer'), "%s: #related가 푸터 앞에 위치" % fname)
        check(re.search(r'<section[^>]+id="related".*?</section>.*</main>', text, re.S) is not None, "%s: #related가 main 안(본문 뒤)" % fname)
    for g in GUIDES:
        text = (ROOT / (g + ".html")).read_text(encoding="utf-8")
        m = re.search(r'<section[^>]+id="related".*?</section>', text, re.S)
        check(m is not None and m.group(0).count('class="related-card"') >= 5, "%s: 함께 쓰면 좋은 도구 카드 ≥5" % g)
    check(jeonse_g.count('href="./guide-registry-risk.html"') >= 1 and reg_g.count('href="./guide-jeonse-clauses.html"') >= 1, "가이드 2편 상호 링크")

    print("== 템플릿/엔진 JS 위생 ==")
    core_js = (ROOT / "core.js").read_text(encoding="utf-8")
    app_js = (ROOT / "app.js").read_text(encoding="utf-8")
    for f, js in [("core.js", core_js), ("app.js", app_js)] + [("templates/%s.js" % t, (ROOT / ("templates/%s.js" % t)).read_text(encoding="utf-8")) for t in TOOLS]:
        check(not re.search(r"innerHTML|outerHTML|insertAdjacentHTML|document\.write", js), "%s: HTML 주입 API 미사용" % f)
        check("eval(" not in js and "new Function" not in js, "%s: eval/new Function 없음" % f)
        check("fetch(" not in js and "XMLHttpRequest" not in js and "sendBeacon" not in js, "%s: 파일 전송 API 없음" % f)
    check("textContent" in app_js and "createElement" in app_js, "app.js: createElement + textContent 사용")
    gc_js = (ROOT / "guide-copy.js").read_text(encoding="utf-8")
    check(not re.search(r"innerHTML|outerHTML|insertAdjacentHTML|document\.write", gc_js), "guide-copy.js: HTML 주입 API 미사용")
    check("fetch(" not in gc_js and "XMLHttpRequest" not in gc_js and "sendBeacon" not in gc_js and "localStorage" not in gc_js, "guide-copy.js: 네트워크·저장소 미사용")
    check("navigator.clipboard" in gc_js and "execCommand" in gc_js, "guide-copy.js: 클립보드 복사 + 폴백")
    check("sessionStorage" not in app_js and "sessionStorage" not in core_js, "sessionStorage 미사용")
    check("localStorage" not in core_js, "core.js: localStorage 미사용")
    check("modudot-doccheck-draft-v1:" in app_js, "app.js: 임시 저장 localStorage 키")
    check("cb.checked" in app_js and "clearDraft()" in app_js, "app.js: 체크한 경우에만 저장·끄면 삭제")
    check("/api" not in core_js and "openai" not in (core_js + app_js).lower() and "anthropic" not in (core_js + app_js).lower(),
          "core.js·app.js: AI/외부 API 호출 없음")
    for needle in ["parseRegistry", "analyze", "required_items", "risk_patterns", "ignorable", "PURPOSE_WORDS", "compareOwnerLandlord", "kwToRegexSource"]:
        check(needle in core_js, "core.js: %s 포함" % needle)
    check("공식적인 안전 기준값이 아닙니다" in app_js, "app.js: '공식적인 안전 기준값이 아닙니다' 문구")
    check("찾지 못했다는 뜻" in app_js, "app.js: 누락은 '찾지 못함' 의미로만 표시")

    print("== 템플릿 파일 5종 ==")
    for t in TOOLS:
        js = (ROOT / ("templates/%s.js" % t)).read_text(encoding="utf-8")
        check("window.DocCheckTemplates['%s']" % t in js, "templates/%s.js: 등록 키" % t)
        for key in ["meta:", "basisDate: '2026-12-28'", "required_items:", "risk_patterns:", "ignorable:", "sample:"]:
            check(key in js, "templates/%s.js: %s" % (t, key))
        check("disclaimer:" in js and "does:" in js and "doesNot:" in js, "templates/%s.js: 면책·하는 일/하지 않는 일" % t)
        if t == "registry":
            check("engine: 'registry'" in js, "templates/registry.js: engine registry")
            check("parser: 'owner'" in js and "parser: 'sections'" in js, "templates/registry.js: 파서 기반 항목")
        else:
            cnt_items = len(re.findall(r"id: '[a-z0-9_-]+', label:", js))
            check(cnt_items >= 10, "templates/%s.js: 필수/권장 항목 %d개" % (t, cnt_items))
        # 출처 URL 은 https 공식 도메인만
        urls = re.findall(r"url: '(https://[^']+)'", js) + re.findall(r"source: '(https://[^']+)'", js)
        check(len(urls) >= 3 and all(any(d in u for d in OFFICIAL_DOMAINS) for u in urls),
              "templates/%s.js: 출처 URL %d개 모두 공식 도메인" % (t, len(urls)))

    print("== 문서 도구 2종 (mask · diff) ==")
    NEW_META = {
        "mask": {"h1": "개인정보", "ids": ["mask-input", "mask-file", "mask-file-name", "mask-run-btn", "mask-sample-btn", "mask-clear-btn",
                                           "type-rrn", "type-phone", "type-email", "type-account", "type-biz", "type-card", "type-card-luhn",
                                           "empty-msg", "result", "mask-summary-line", "mask-type-chips", "mask-hl-count", "mask-preview",
                                           "mask-output", "mask-detections-panel", "mask-detections-body", "mask-copy-btn", "mask-download-btn",
                                           "mask-copy-status"],
                 "scripts": ["./mask.js?v=14", "./share.js?v=14", "./pwa.js?v=14"]}, 
        "diff": {"h1": "수정본", "ids": ["diff-a", "diff-b", "diff-a-file", "diff-b-file", "diff-a-file-name", "diff-b-file-name",
                                           "diff-changed-only", "diff-run-btn", "diff-sample-btn", "diff-clear-btn", "empty-msg", "result",
                                           "diff-count-add", "diff-count-del", "diff-count-num", "diff-summary-line", "diff-same-note",
                                           "diff-num-panel", "diff-num-list", "diff-view", "diff-view-note", "diff-copy-btn", "diff-print-btn",
                                           "diff-copy-status"],
                 "scripts": ["./diff.js?v=14", "./share.js?v=14", "./pwa.js?v=14"]}, 
    }
    for n in NEW_TOOLS:
        f = n + ".html"
        text = (ROOT / f).read_text(encoding="utf-8")
        url = SITE + f
        meta = NEW_META[n]
        check('<link rel="canonical" href="%s">' % url in text, "%s: canonical" % f)
        check('property="og:url" content="%s"' % url in text, "%s: og:url 일치" % f)
        for prop in ["og:type", "og:site_name", "og:title", "og:description", "og:locale", "og:image"]:
            check('property="%s"' % prop in text, "%s: %s 메타 존재" % (f, prop))
        title_m = re.search(r"<title>(.*?)</title>", text, re.S).group(1)
        check(title_m.endswith("| 모두닷"), "%s: 제목 형식 '… | 모두닷' (%s)" % (f, title_m))
        check('body data-template="%s"' % n in text, "%s: body data-template=%s" % (f, n))
        for s in meta["scripts"]:
            check('<script src="%s" defer></script>' % s in text, "%s: %s 로드" % (f, s))
        check('<link rel="stylesheet" href="./styles.css?v=14">' in text, "%s: styles.css?v=14" % f)
        check(not re.search(r'\son[a-z]+\s*=\s*"', text), "%s: 인라인 이벤트 핸들러 없음" % f)
        for eid in meta["ids"]:
            check(('id="%s"' % eid) in text, "%s: 요소 #%s 존재" % (f, eid))
        check("서버로 전송" in text and "저장" in text, "%s: 미전송·미저장 고지" % f)
        ld_s = re.findall(r'<script type="application/ld\+json">(.*?)</script>', text, re.S)
        check(len(ld_s) == 1, "%s: JSON-LD 스크립트 1개" % f)
        g = json.loads(ld_s[0]).get("@graph", [])
        gt = [x.get("@type") for x in g]
        check("WebApplication" in gt and "BreadcrumbList" in gt and "FAQPage" in gt, "%s: JSON-LD WebApplication·BreadcrumbList·FAQPage" % f)
        faq = next(x for x in g if x.get("@type") == "FAQPage")
        fqs = faq["mainEntity"]
        check(len(fqs) == 4, "%s: FAQPage 질문 4개 (%d)" % (f, len(fqs)))
        vis = re.findall(r'<details class="faq-item"(?: open)?>\s*<summary>(.*?)</summary>\s*<div class="faq-a"><p>(.*?)</p></div>', text, re.S)
        check(text.count('<details class="faq-item" open>') == 2, "%s: FAQ 상위 2문항만 기본 open" % f)
        check(len(vis) == len(fqs), "%s: 화면 FAQ 개수 == JSON-LD (%d/%d)" % (f, len(vis), len(fqs)))
        ok = True
        for (vq, va), lq in zip(vis, fqs):
            if norm(vq) != lq["name"].strip() or norm(va) != lq["acceptedAnswer"]["text"].strip():
                ok = False
                print("    불일치:", norm(vq)[:40], "|", lq["name"][:40])
        check(ok, "%s: 화면 FAQ 문구 == FAQPage JSON-LD 문구" % f)
        art = re.search(r'<article class="prose">(.*?)</article>', text, re.S)
        kc = len(re.sub(r"\s+", "", norm(art.group(1) if art else "")))
        check(kc >= 1500, "%s: 가이드 본문 분량 %d자 (≥1,500)" % (f, kc))
        check("면책" in (art.group(1) if art else ""), "%s: 가이드 면책 안내" % f)
        check("이 도구가 하지 않는 것" in (art.group(1) if art else ""), "%s: '이 도구가 하지 않는 것' 안내" % f)
        m = re.search(r'<section[^>]+id="related".*?</section>', text, re.S)
        check(m is not None and m.group(0).count('class="related-card"') >= 5, "%s: 함께 쓰면 좋은 도구 카드 ≥5" % f)
        check(('href="./%s.html"' % ("diff" if n == "mask" else "mask")) in text, "%s: 두 문서 도구 상호 링크" % f)
        nav_html2 = text.split('class="site-nav"', 1)[1].split("</nav>", 1)[0]
        check('href="./mask.html"' in nav_html2 and 'href="./diff.html"' in nav_html2, "%s: ≡ 메뉴에 두 문서 도구 연결" % f)
    mask_js = (ROOT / "mask.js").read_text(encoding="utf-8")
    diff_js = (ROOT / "diff.js").read_text(encoding="utf-8")
    for f, js in [("mask.js", mask_js), ("diff.js", diff_js)]:
        check(not re.search(r"innerHTML|outerHTML|insertAdjacentHTML|document\.write", js), "%s: HTML 주입 API 미사용" % f)
        check("eval(" not in js and "new Function" not in js, "%s: eval/new Function 없음" % f)
        check("fetch(" not in js and "XMLHttpRequest" not in js and "sendBeacon" not in js, "%s: 파일 전송 API 없음" % f)
        check("localStorage" not in js and "sessionStorage" not in js, "%s: 저장소 미사용" % f)
    for needle in ["luhnValid", "maskDigits", "FULL_MASK", "partialMask", "FileReader"]:
        check(needle in mask_js, "mask.js: %s 포함" % needle)
    for needle in ["diffTokens", "numericLike", "is-num", "reportText", "changedOnly"]:
        check(needle in diff_js, "diff.js: %s 포함" % needle)
    check("window.print" in diff_js and "changedOnly" in diff_js, "diff.js: 인쇄(window.print)·달라진 부분만 보기")
    check(re.search(r"@media print", (ROOT / "styles.css").read_text(encoding="utf-8")) is not None, "styles.css: @media print 규칙")
    sw_js2 = (ROOT / "sw.js").read_text(encoding="utf-8")
    for n in NEW_TOOLS:
        check("'./%s.html'" % n in sw_js2 and "'./%s.js?v=14'" % n in sw_js2, "PWA sw.js: CORE에 %s 페이지·스크립트(?v=14) 포함" % n)


    print("== 전세보증금 안전도·이력서 검사기 (jeonse-safety · resume-check) ==")
    V2_META = {
        "jeonse-safety": {
            "h1": "전세보증금",
            "ids": ["js-house-type", "js-price-basis", "js-region", "js-price", "js-deposit", "js-mortgage",
                    "js-senior-deposit", "js-violation", "js-tax", "js-run-btn", "js-sample-btn", "js-clear-btn",
                    "empty-msg", "result", "js-ratio", "js-ratio-note", "js-ratio-bar", "js-burden", "js-burden-note",
                    "js-burden-bar", "js-light", "js-light-emoji", "js-light-text", "js-light-reasons",
                    "js-guarantee-list", "js-clause-list", "js-clause-count", "js-clause-chips", "js-copy-all-btn",
                    "js-copy-status"],
            "scripts": ["./jeonse-safety.js?v=14", "./share.js?v=14", "./pwa.js?v=14"],
            "adslots": ["jeonse-safety-top", "jeonse-safety-after-result"],
        },
        "resume-check": {
            "h1": "이력서",
            "ids": ["resume-input", "resume-file", "resume-file-name", "target-company", "prev-companies",
                    "rc-run-btn", "rc-sample-btn", "rc-clear-btn", "empty-msg", "result", "rc-count-sensitive",
                    "rc-count-company", "rc-count-style", "rc-summary-line", "rc-count-with", "rc-count-without",
                    "rc-count-words", "rc-count-sentences", "rc-company-list", "rc-sensitive-list", "rc-style-list",
                    "rc-repeat-list", "rc-preview", "rc-hl-count", "rc-copy-btn", "rc-copy-status"],
            "scripts": ["./resume-check.js?v=14", "./share.js?v=14", "./pwa.js?v=14"],
            "adslots": ["resume-check-top", "resume-check-after-result"],
        },
    }
    for n in NEW_TOOLS_V2:
        f = n + ".html"
        text = (ROOT / f).read_text(encoding="utf-8")
        url = SITE + f
        meta = V2_META[n]
        check('<link rel="canonical" href="%s">' % url in text, "%s: canonical" % f)
        check('property="og:url" content="%s"' % url in text, "%s: og:url 일치" % f)
        for prop in ["og:type", "og:site_name", "og:title", "og:description", "og:locale", "og:image"]:
            check('property="%s"' % prop in text, "%s: %s 메타 존재" % (f, prop))
        title_m = re.search(r"<title>(.*?)</title>", text, re.S).group(1)
        check(html.unescape(title_m).endswith("| 모두닷"), "%s: 제목 형식 '… | 모두닷' (%s)" % (f, title_m))
        check('body data-template="%s"' % n in text, "%s: body data-template=%s" % (f, n))
        for sc in meta["scripts"]:
            check('<script src="%s" defer></script>' % sc in text, "%s: %s 로드" % (f, sc))
        check('<link rel="stylesheet" href="./styles.css?v=14">' in text, "%s: styles.css?v=14" % f)
        check(not re.search(r'\son[a-z]+\s*=\s*"', text), "%s: 인라인 이벤트 핸들러 없음" % f)
        for eid in meta["ids"]:
            check(('id="%s"' % eid) in text, "%s: 요소 #%s 존재" % (f, eid))
        check(meta["h1"] in text, "%s: h1 키워드 '%s' 포함" % (f, meta["h1"]))
        check("서버로" in text and "저장" in text, "%s: 미전송·미저장 고지" % f)
        ld_s = re.findall(r'<script type="application/ld\+json">(.*?)</script>', text, re.S)
        check(len(ld_s) == 1, "%s: JSON-LD 스크립트 1개" % f)
        g = json.loads(ld_s[0]).get("@graph", [])
        gt = [x.get("@type") for x in g]
        check("WebApplication" in gt and "BreadcrumbList" in gt and "FAQPage" in gt, "%s: JSON-LD WebApplication·BreadcrumbList·FAQPage" % f)
        faq = next(x for x in g if x.get("@type") == "FAQPage")
        fqs = faq["mainEntity"]
        check(len(fqs) == 4, "%s: FAQPage 질문 4개 (%d)" % (f, len(fqs)))
        vis = re.findall(r'<details class="faq-item"(?: open)?>\s*<summary>(.*?)</summary>\s*<div class="faq-a"><p>(.*?)</p></div>', text, re.S)
        check(text.count('<details class="faq-item" open>') == 2, "%s: FAQ 상위 2문항만 기본 open" % f)
        check(len(vis) == len(fqs), "%s: 화면 FAQ 개수 == JSON-LD (%d/%d)" % (f, len(vis), len(fqs)))
        ok = True
        for (vq, va), lq in zip(vis, fqs):
            if norm(vq) != lq["name"].strip() or norm(va) != lq["acceptedAnswer"]["text"].strip():
                ok = False
                print("    불일치:", norm(vq)[:40], "|", lq["name"][:40])
        check(ok, "%s: 화면 FAQ 문구 == FAQPage JSON-LD 문구" % f)
        art = re.search(r'<article class="prose">(.*?)</article>', text, re.S)
        kc = len(re.sub(r"\s+", "", norm(art.group(1) if art else "")))
        check(kc >= 1500, "%s: 가이드 본문 분량 %d자 (≥1,500)" % (f, kc))
        check("면책" in (art.group(1) if art else ""), "%s: 가이드 면책 안내" % f)
        check("이 도구가 하지 않는 것" in (art.group(1) if art else ""), "%s: '이 도구가 하지 않는 것' 안내" % f)
        art_links = re.findall(r'<a href="(https://[^"]+)"', art.group(1) if art else "")
        check(len(art_links) >= 3 and all(any(d in u for d in OFFICIAL_DOMAINS) for u in art_links),
              "%s: 가이드 공식 출처 링크 %d개 (모두 공식 도메인)" % (f, len(art_links)))
        m = re.search(r'<section[^>]+id="related".*?</section>', text, re.S)
        check(m is not None and m.group(0).count('class="related-card"') >= 5, "%s: 함께 쓰면 좋은 도구 카드 ≥5" % f)
        check('href="./resume-check.html"' in text and 'href="./jeonse-safety.html"' in text, "%s: 새 도구 상호 링크" % f)
        for slot in meta["adslots"]:
            check('data-ad-slot="%s"' % slot in text, "%s: 광고 슬롯 %s 예약" % (f, slot))
        check("100% 브라우저 처리" in text, "%s: 100%% 브라우저 처리 배지" % f)
        check("© 2027" in text, "%s: © 2027" % f)
        check('class="pwa-install-btn" href="https://modudot.com/install"' in text, "%s: [↓ 설치] https://modudot.com/install 고정" % f)

    for fname, js in [("jeonse-safety.js", (ROOT / "jeonse-safety.js").read_text(encoding="utf-8")),
                      ("resume-check.js", (ROOT / "resume-check.js").read_text(encoding="utf-8"))]:
        check(not re.search(r"innerHTML|outerHTML|insertAdjacentHTML|document\.write", js), "%s: HTML 주입 API 미사용" % fname)
        check("eval(" not in js and "new Function" not in js, "%s: eval/new Function 없음" % fname)
        check("fetch(" not in js and "XMLHttpRequest" not in js and "sendBeacon" not in js, "%s: 파일 전송 API 없음" % fname)
        check("localStorage" not in js and "sessionStorage" not in js, "%s: 저장소 미사용" % fname)
    js1 = (ROOT / "jeonse-safety.js").read_text(encoding="utf-8")
    for needle in ["judgeHug", "judgeHf", "judgeSgi", "buildClauses", "HUG_RATE", "PUBLIC_TO_HUG", "PUBLIC_TO_SGI", "parseMoney", "copyText", "VILLA_SENIOR_TOTAL_RATE"]:
        check(needle in js1, "jeonse-safety.js: %s 포함" % needle)
    js2 = (ROOT / "resume-check.js").read_text(encoding="utf-8")
    for needle in ["collectSensitive", "extractCompanyCandidates", "isPrivateIp", "validRrn", "checkDoubleSpaces", "analyzeCompanies", "buildReport", "FileReader", "detect"]:
        if needle == "detect":
            continue
        check(needle in js2, "resume-check.js: %s 포함" % needle)

    print("== 광고 슬롯 (.ad-slot) 사전 예약 ==")
    css_all = (ROOT / "styles.css").read_text(encoding="utf-8")
    check(".ad-slot { margin: 28px 0; }" in css_all, "CSS: .ad-slot 28px 여백 (24px+)")
    check(".ad-slot:empty { display: none; }" in css_all, "CSS: 승인 전 :empty display:none")
    check(".ad-slot:not(:empty)" in css_all and "min-height: 90px;" in css_all, "CSS: 승인 후 min-height 90px")
    check('content: "광고";' in css_all, "CSS: 승인 후 상단 '광고' 라벨")
    check("@media print { .ad-slot { display: none !important; } }" in css_all, "CSS: 인쇄 시 광고 슬롯 숨김")
    content_pages = ["index.html"] + [t + ".html" for t in TOOLS] + [n + ".html" for n in NEW_TOOLS] + [n + ".html" for n in NEW_TOOLS_V2] + [g + ".html" for g in GUIDES]
    for f in content_pages:
        text = (ROOT / f).read_text(encoding="utf-8")
        slots = re.findall(r'<div class="ad-slot" data-ad-slot="([a-z0-9-]+)" aria-hidden="true"></div>', text)
        check(len(slots) >= 2, "%s: .ad-slot 예약 %d개 (≥2)" % (f, len(slots)))
        check(all(s.startswith(f.replace(".html", "")) for s in slots), "%s: 광고 슬롯 이름이 페이지 접두어로 시작 (%s)" % (f, slots))
        check(len(slots) == len(set(slots)), "%s: 광고 슬롯 이름 중복 없음" % f)
    for f in ["about.html", "privacy.html", "terms.html", "404.html"]:
        check("ad-slot" not in (ROOT / f).read_text(encoding="utf-8"), "%s: 정책·오류 페이지 광고 슬롯 없음" % f)
    for f in html_files:
        if f.name == "404.html":
            continue
        text = f.read_text(encoding="utf-8")
        check('href="./jeonse-safety.html"' in text and 'href="./resume-check.html"' in text, "%s: ≡ 메뉴에 새 도구 2개 연결" % f.name)

    print("== 보조 페이지 정책 문구 ==")
    privacy = (ROOT / "privacy.html").read_text(encoding="utf-8")
    terms = (ROOT / "terms.html").read_text(encoding="utf-8")
    about = (ROOT / "about.html").read_text(encoding="utf-8")
    check("서버로 전송되거나 자체 서버에 저장되지 않습니다" in privacy and "Google AdSense" in privacy, "privacy: 미전송·AdSense 안내")
    check("localStorage" in privacy and "기본적으로 꺼져 있습니다" in privacy and "이 기기에 임시 저장" in privacy and "지우기" in privacy,
          "privacy: 임시 저장(기본 해제)·삭제 안내")
    check("AI·외부 API를 사용하지 않습니다" in privacy, "privacy: AI 미사용 안내")
    check("면책" in terms and "고의 또는 중대한 과실" in terms and "contact@modudot.com" in terms, "terms: 면책·문의 안내")
    check("법률·세무·금융·노무 자문이 아닙니다" in terms, "terms: 자문 아님 안내")
    check("doccheck-tool" in about and "contact@modudot.com" in about and "등기부등본" in about, "about: 저장소·문의·기능 안내")
    check(doccheck_repo_ok(about), "about: 저장소 이름 kmu0201/doccheck-tool")
    for fname, body in [("about.html", about), ("privacy.html", privacy), ("terms.html", terms)]:
        check("contact@modudot.com" in body, "%s: 공개 문의 메일" % fname)

    print("== PWA (오프라인 캐시 · 개별 앱 설치 UI 없음) ==")
    check(not (ROOT / "manifest.json").exists(), "PWA: 개별 manifest.json 없음")
    sw_js = (ROOT / "sw.js").read_text(encoding="utf-8")
    check("const VERSION = 'v14';" in sw_js, "PWA sw.js: VERSION v14")
    check("const CACHE = 'modudot-doccheck-' + VERSION;" in sw_js, "PWA sw.js: 캐시 이름 modudot-doccheck-")
    pwa_core = re.findall(r"'\./[^']*'", sw_js.split("const CORE = [")[1].split("];")[0])
    check(len(pwa_core) >= 20 and all(c == "'./'" or (ROOT / c.strip("'").lstrip("./").split("?")[0]).exists() for c in pwa_core),
          "PWA sw.js: 프리캐시 CORE %d개 모두 로컬 파일 존재" % len(pwa_core))
    for t in TOOLS:
        check("'./%s.html'" % t in pwa_core and "'./templates/%s.js?v=14'" % t in pwa_core, "PWA sw.js: CORE에 %s 페이지·템플릿(?v=14) 포함" % t)
    for g in GUIDES:
        check("'./%s.html'" % g in pwa_core, "PWA sw.js: CORE에 %s.html 포함" % g)
    check("'./guide-copy.js?v=14'" in pwa_core, "PWA sw.js: CORE에 guide-copy.js?v=14 포함")
    check("'./share.js?v=14'" in pwa_core, "PWA sw.js: CORE에 share.js?v=14 포함")

    print("== 결과 공유 (share.js) ==")
    share_js = (ROOT / "share.js").read_text(encoding="utf-8")
    check(not re.search(r"innerHTML|outerHTML|insertAdjacentHTML|document\\.write", share_js), "share.js: HTML 주입 API 미사용")
    check("eval(" not in share_js and "new Function" not in share_js, "share.js: eval/new Function 없음")
    check("fetch(" not in share_js and "XMLHttpRequest" not in share_js and "sendBeacon" not in share_js, "share.js: 네트워크 전송 API 미사용")
    check("localStorage" not in share_js and "sessionStorage" not in share_js, "share.js: 브라우저 저장소 미사용")
    check("navigator.share" in share_js and "navigator.clipboard" in share_js, "share.js: Web Share API + 클립보드 대체")
    check("링크와 요약을 복사했어요" in share_js, "share.js: 데스크톱 복사 토스트 문구")
    check(share_js.count(".value") == 1 and "mode.value === 'full'" in share_js, "share.js: 입력란 텍스트 값 미사용(라디오 선택 옵션 값만 확인)")
    check(all(x not in share_js for x in ["mask-input", "diff-a", "diff-b", "resume-input", "js-deposit", "target-company", "prev-companies"]),
          "share.js: 입력란·원문 요소 id 미참조")
    for slug, tool in [("mask.html", "mask"), ("diff.html", "diff"), ("jeonse-safety.html", "jeonse-safety"), ("resume-check.html", "resume-check")]:
        body = (ROOT / slug).read_text(encoding="utf-8")
        check('data-share-tool="%s"' % tool in body and "</svg> 공유</button>" in body, "%s: 공유 버튼(data-share-tool=%s)" % (slug, tool))
        check('<script src="./share.js?v=14" defer></script>' in body, "%s: share.js?v=14 로드" % slug)
    css_share = (ROOT / "styles.css").read_text(encoding="utf-8")
    check(".share-toast {" in css_share and ".share-btn[hidden]" in css_share and ".share-row" in css_share, "CSS: 공유 버튼·토스트 스타일")

    print("== 빈 기본값 (샘플 입력값 미리 채움 없음) ==")
    for slug, tid in [("mask.html", "mask-input"), ("diff.html", "diff-a"), ("diff.html", "diff-b"), ("resume-check.html", "resume-input")]:
        body = (ROOT / slug).read_text(encoding="utf-8")
        m = re.search(r'<textarea[^>]*id="%s"[^>]*>(.*?)</textarea>' % tid, body, re.S)
        check(m is not None and m.group(1).strip() == "" and "placeholder=" in m.group(0), "%s #%s: 기본 빈 칸·placeholder 유지" % (slug, tid))
    for slug, iid in [("jeonse-safety.html", "js-price"), ("jeonse-safety.html", "js-deposit")]:
        body = (ROOT / slug).read_text(encoding="utf-8")
        m = re.search(r'<input[^>]*id="%s"[^>]*>' % iid, body)
        check(m is not None and "value=" not in m.group(0) and "placeholder=" in m.group(0), "%s #%s: 기본 빈 칸·placeholder 유지" % (slug, iid))
    check("'./core.js?v=14'" in pwa_core and "'./app.js?v=14'" in pwa_core and "'./styles.css?v=14'" in pwa_core and "'./pwa.js?v=14'" in pwa_core,
          "PWA sw.js: CORE에 core·app·styles·pwa (?v=14) 포함")
    check("const isCode = request.destination === 'style' || request.destination === 'script';" in sw_js and "if (isCode)" in sw_js,
          "PWA sw.js: CSS·JS network-first")
    check("manifest.json" not in sw_js, "PWA sw.js: manifest.json 없음")
    check("skipWaiting" in sw_js and "clients.claim" in sw_js and "caches.delete" in sw_js, "PWA sw.js: skipWaiting·clients.claim·옛 캐시 삭제")
    pwa_js = (ROOT / "pwa.js").read_text(encoding="utf-8")
    check("serviceWorker.register" in pwa_js and "sw.js" in pwa_js and "innerHTML" not in pwa_js, "PWA pwa.js: 서비스 워커 등록 (?v= 포함)")
    check(not any(t in pwa_js for t in ["beforeinstallprompt", "pwaInstallBtn", "pwaInstallTip", "appinstalled", "pwa-install-bar"]),
          "PWA pwa.js: 옛 헤더 설치 버튼 코드 없음 (설치 안내는 https://modudot.com/install 페이지 담당)")
    for pname in ["index.html"] + [t + ".html" for t in TOOLS] + [n + ".html" for n in NEW_TOOLS + NEW_TOOLS_V2] + ["about.html", "privacy.html", "terms.html"]:
        body = (ROOT / pname).read_text(encoding="utf-8")
        check(not ('rel="manifest"' in body or 'apple-mobile-web-app' in body or 'pwa-install-bar' in body),
              "PWA %s: 개별 manifest·설치 바 없음" % pname)
        check('<link rel="apple-touch-icon" href="./apple-touch-icon.png">' in body
              and '<script src="./pwa.js?v=14" defer></script>' in body, "PWA %s: apple 아이콘·pwa.js?v=14 연결" % pname)
        check('class="pwa-install-btn" href="https://modudot.com/install"' in body and 'pwaInstallTip' not in body and 'pwaInstallBtn' not in body,
              "PWA %s: 헤더 [↓ 설치] https://modudot.com/install 고정 링크" % pname)

    css = (ROOT / "styles.css").read_text(encoding="utf-8")
    hi = css.index(".site-header {")
    hj = css.index("/* ---------------- 히어로 ---------------- */", hi)
    header_css = css[hi:hj]
    for need in ["background: rgba(11, 37, 69, 0.92);", "backdrop-filter: saturate(140%) blur(14px);",
                 "border-bottom: 1px solid rgba(255, 255, 255, 0.10);", "min-height: 60px;", "min-height: 54px;",
                 "background: rgba(255, 255, 255, 0.10);", "border: 1px solid rgba(255, 255, 255, 0.22);",
                 "border-radius: 999px;", ".nav-tools > summary", ".nav-more-toggle", ".pwa-install-btn"]:
        check(need in header_css, "CSS 헤더: %s" % need)
    for gone in ["modudot-bar", "modudot-toggle", "modudot-brand", ".pwa-install-tip", ".pwa-install-btn[hidden]"]:
        check(gone not in css, "CSS: 옛 헤더 '%s' 잔존 없음" % gone)
    check("text-decoration: none;" in header_css and ".pwa-install-btn[aria-current=\"page\"]" in header_css,
          "CSS: [↓ 설치] 고정 링크 스타일(hover·aria-current)")
    check(".hero {\n  background: #0b2545;" in css, "CSS: 히어로 단색 #0b2545")
    check(".modudot-menu-group" in css and ".modudot-menu-title" in css, "CSS: 3그룹 메뉴 스타일")
    check(".ico {" in css and ".trust-badge .ico" in css, "CSS: 단색 라인 SVG 아이콘 규칙")
    for cls in [".result-card", ".summary-chips", ".doc-text", "mark.hl-essential", "mark.hl-mid", ".registry-panel", ".tool-card", ".card-jump",
                ".diff-view", "del.diff-del", "ins.diff-ins", "mark.mask-hl", ".mask-chip", "@media print"]:
        check(cls in css, "CSS: %s 스타일" % cls)

    print("== 금지어 0건 ==")
    scan_files = [p for p in ROOT.rglob("*") if p.is_file() and ".git" not in p.parts and "tests" not in p.parts and p.suffix in
                  {".html", ".css", ".js", ".md", ".txt", ".xml", ".svg"}]
    for word in FORBIDDEN:
        hits = []
        for p in scan_files:
            try:
                txt = p.read_text(encoding="utf-8")
            except UnicodeDecodeError:
                continue
            if word in txt:
                hits.append(str(p.relative_to(ROOT)))
        check(not hits, "금지어 '%s' 0건 (%s)" % (word, hits[:3]))
    leak = []
    for p in scan_files:
        try:
            txt = p.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue
        if LEAK_EMAIL_PART in txt.lower():
            leak.append(str(p.relative_to(ROOT)))
    check(not leak, "개인 이메일 문자열 0건 (%s)" % leak[:3])

    print("== 공식 출처 URL 200 확인 (기준일 2026-12-28) ==")
    all_urls = set()
    for p in [ROOT / "index.html"] + [ROOT / (t + ".html") for t in TOOLS] + [ROOT / "about.html"] + [ROOT / ("templates/%s.js" % t) for t in TOOLS]:
        txt = p.read_text(encoding="utf-8")
        for u in re.findall(r'https://[^\s"\'<>)]+', txt):
            if any(d in u for d in OFFICIAL_DOMAINS):
                all_urls.add(html.unescape(u))
    for u in sorted(all_urls):
        check(http_ok(u), "출처 200: %s" % u)

    print("\n결과: %d/%d 통과" % (checks - len(errors), checks))
    if errors:
        for e in errors:
            print(" -", e)
        sys.exit(1)


def doccheck_repo_ok(about):
    return "kmu0201/doccheck-tool" in about


def http_ok(url):
    q = urllib.parse.quote(url, safe=":/?=&%#")
    req = urllib.request.Request(q, headers={"User-Agent": "Mozilla/5.0 (compatible; modudot-check/1.0)"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return 200 <= r.status < 400
    except Exception as e:  # noqa: BLE001
        print("    요청 실패:", url, type(e).__name__, e)
        return False


if __name__ == "__main__":
    main()
