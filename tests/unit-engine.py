#!/usr/bin/env python3
"""계약·서류 점검 — 엔진 단위 테스트 (Playwright Chromium 안에서 core.js·템플릿을 직접 실행)

- 등기부등본 파서: 합성 표본 12종(정상·근저당·압류·가압류·경매개시결정·가등기·신탁·전세권·말소·처분금지가처분·셀 분리 복사·구분 제목 없음) + 비등기 텍스트
- 5종 템플릿: 필수 항목 탐지(있음/없음)·위험 문구 탐지·오탐 예외(ignorable)
- 템플릿 스키마(meta·required_items·risk_patterns 필드) 점검
- 소유자–임대인 대조(일치·불일치·가림)와 선순위 비율 계산

실행:
  PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright \\
  LD_LIBRARY_PATH=/workspace/.browser-libs/usr/lib/x86_64-linux-gnu \\
  python3 tests/unit-engine.py
"""
import json
import pathlib
import socket
import subprocess
import sys
import time

from playwright.sync_api import sync_playwright

ROOT = pathlib.Path(__file__).resolve().parents[1]

errors = []
checks = 0


def check(cond, label):
    global checks
    checks += 1
    if cond:
        print("  ✓", label)
    else:
        errors.append(label)
        print("  ✗", label)


# --------------------------------------------------------------------------- 합성 등기부등본 표본

def make_registry(owner_block, eul_block, title=True, gap=True, eul=True):
    parts = ["[집합건물] 서울특별시 강남구 역삼동 123-45 00아파트 제1층 제101호 고유번호 1234-5678-123456", ""]
    if title:
        parts += ["【표제부】(1동의 건물의 표시)",
                  "표시번호 접수 소재지번, 건물명칭 및 번호 건물내역 등기원인 및 기타사항",
                  "1 2015년3월2일 서울특별시 강남구 역삼동 123-45 00아파트 철근콘크리트구조 12층 아파트", ""]
    if gap:
        parts += ["【갑구】(소유권에 관한 사항)",
                  "순위번호 등기목적 접수 등기원인 권리자 및 기타사항",
                  owner_block, ""]
    if eul:
        parts += ["【을구】(소유권 이외의 권리에 관한 사항)",
                  "순위번호 등기목적 접수 등기원인 권리자 및 기타사항",
                  eul_block]
    return "\n".join(parts)


OWNER_2 = ("1 소유권보존 2015년3월2일 제1001호 2015년3월2일 소유자 ○○건설(주)\n"
           "2 소유권이전 2020년5월11일 제12345호 2020년4월1일 매매 소유자 홍길동(850101-1******)\n"
           "  서울특별시 강남구 테헤란로 100, 제1층 제101호 (역삼동, 00아파트)\n"
           "  거래가액 금 250,000,000원")

SAMPLES = {
    'normal': make_registry(OWNER_2, "기록사항 없음"),
    'mortgage': make_registry(OWNER_2,
        "1 근저당권설정 2021년6월10일 제45678호 2021년6월10일 설정계약 채권최고액 금 240,000,000원\n"
        "  채무자 홍길동\n  근저당권자 ○○은행"),
    'seizure': make_registry(OWNER_2 + "\n3 압류 2024년2월1일 제2222호 2024년1월25일 ○○세무서의 체납처분",
        "기록사항 없음"),
    'provisional_seizure': make_registry(OWNER_2 + "\n3 가압류 2024년3월2일 제3333호 2024년2월27일 ○○지방법원의 가압류 결정",
        "기록사항 없음"),
    'auction': make_registry(OWNER_2 + "\n3 경매개시결정 2024년5월2일 제4444호 2024년4월30일 ○○지방법원의 경매개시결정",
        "기록사항 없음"),
    'provisional_registration': make_registry(OWNER_2 + "\n3 소유권이전청구권가등기 2023년8월1일 제5555호 2023년7월20일 매매예약",
        "기록사항 없음"),
    'trust': make_registry(OWNER_2 +
        "\n3 신탁소유권이전 2022년1월5일 제6666호 2021년12월20일 신탁 소유자 ○○자산신탁(주)",
        "기록사항 없음"),
    'jeonse_right': make_registry(OWNER_2,
        "1 전세권설정 2022년4월1일 제7777호 2022년3월20일 설정계약 전세금 금 100,000,000원\n"
        "  존속기간 2022년4월1일부터 2024년3월31일까지 전세권자 김임차"),
    'canceled_mortgage': make_registry(OWNER_2,
        "1 근저당권설정 2021년6월10일 제45678호 2021년6월10일 설정계약 채권최고액 금 240,000,000원\n"
        "  채무자 홍길동\n  근저당권자 ○○은행\n"
        "2 1번근저당권설정등기말소 2024년1월10일 제9999호 2024년1월5일 해지"),
    'disposition_injunction': make_registry(OWNER_2 +
        "\n3 처분금지가처분 2024년6월1일 제8888호 2024년5월20일 ○○지방법원의 처분금지가처분 결정",
        "기록사항 없음"),
}

# 셀 단위로 줄이 나뉜 복사본(인터넷등기소 PDF 에서 흔한 형태)
CELL_SPLIT = """[집합건물] 서울특별시 강남구 역삼동 123-45 00아파트 제1층 제101호
고유번호 1234-5678-123456

【표제부】
(전유부분의 건물의 표시)
표시번호 접수 건물번호 건물내역
1 2015년3월2일 제1층 제101호 철근콘크리트구조 84.5제곱미터

【갑구】
(소유권에 관한 사항)
순위번호 등기목적 접수 등기원인 권리자 및 기타사항
1
소유권보존
2015년3월2일
제1001호
소유자
○○건설(주)
2
소유권이전
2020년5월11일 제12345호
2020년4월1일 매매
소유자
홍길동
850101-1******
서울특별시 강남구 테헤란로 100

【을구】
(소유권 이외의 권리에 관한 사항)
1
근저당권설정
2021년6월10일 제45678호
2021년6월10일 설정계약
채권최고액
금240,000,000원
채무자
홍길동
근저당권자
○○은행
"""

NO_SECTION = """1 근저당권설정 2021년6월10일 제45678호 2021년6월10일 설정계약 채권최고액 금 240,000,000원 채무자 홍길동 근저당권자 ○○은행
2 소유권이전 2020년5월11일 제12345호 2020년4월1일 매매 소유자 홍길동"""

MASKED_OWNER = make_registry(
    "1 소유권보존 2015년3월2일 제1001호 소유자 ○○건설(주)\n"
    "2 소유권이전 2020년5월11일 제12345호 2020년4월1일 매매 소유자 김*동(850101-1******)",
    "기록사항 없음")

JOINT_OWNER = make_registry(
    "1 소유권보존 2015년3월2일 제1001호 소유자 ○○건설(주)\n"
    "2 소유권이전 2020년5월11일 제12345호 2020년4월1일 매매 소유자 홍길동 지분 2분의 1, 소유자 김철수 지분 2분의 1",
    "기록사항 없음")


def main():
    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    port = sock.getsockname()[1]
    sock.close()
    proc = subprocess.Popen(
        [sys.executable, "-m", "http.server", str(port), "--bind", "127.0.0.1", "--directory", str(ROOT)],
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
    time.sleep(1.0)
    base = f"http://127.0.0.1:{port}"
    try:
        with sync_playwright() as p:
            browser = p.chromium.launch()
            page = browser.new_page()
            page.on("pageerror", lambda e: errors.append("pageerror: " + str(e)))
            page.goto(base + "/404.html")
            page.add_script_tag(path=str(ROOT / "core.js"))
            for t in ["registry", "jeonse-contract", "employment-contract", "loan-contract", "freelance-contract"]:
                page.add_script_tag(path=str(ROOT / "templates" / f"{t}.js"))

            C = page.evaluate("() => ({ hasCore: !!window.DocCheckCore, ids: Object.keys(window.DocCheckTemplates) })")
            print("== 로드 ==")
            check(C["hasCore"], "core.js 로드 · window.DocCheckCore 존재")
            check(sorted(C["ids"]) == sorted(["registry", "jeonse-contract", "employment-contract", "loan-contract", "freelance-contract"]),
                  f"템플릿 5종 로드 {sorted(C['ids'])}")
            check(page.evaluate("typeof window.DocCheckCore.parseRegistry") == "function", "parseRegistry 함수 export")
            check(page.evaluate("typeof window.DocCheckCore.analyze") == "function", "analyze 함수 export")

            # ---------------------------------------------------------------- 유틸
            print("== 공통 유틸 ==")
            u = page.evaluate("""() => {
              const C = window.DocCheckCore;
              return {
                won1: C.parseWon('240,000,000원'), won2: C.parseWon(' 200000000 '), won3: C.parseWon(''), won4: C.parseWon('abc'),
                fmt1: C.formatWon(240000000), fmt2: C.formatWon(0),
                pct1: C.formatPct(120), pct2: C.formatPct(200 / 290 * 100), pct3: C.formatPct(null),
                name1: C.normalizeName('(주)한빛 테크'), name2: C.normalizeName('한빛테크 주식회사'),
                kw: C.kwToRegexSource('확정일자')
              };
            }""")
            check(u["won1"] == 240000000 and u["won2"] == 200000000 and u["won3"] == 0 and u["won4"] == 0, "parseWon: 쉼표·공백·빈값·문자 처리")
            check(u["fmt1"] == "240,000,000원" and u["fmt2"] == "0원", "formatWon: 천 단위 쉼표")
            check(u["pct1"] == "120%" and u["pct2"] == "69%" and u["pct3"] == "-", f"formatPct: {u['pct1']} / {u['pct2']} / {u['pct3']}")
            check(u["name1"] == "한빛테크" and u["name1"] == u["name2"], "normalizeName: (주)·주식회사·공백 제거")
            check(u["kw"] == "확\\s*정\\s*일\\s*자", f"kwToRegexSource: 글자 사이 공백 허용 ({u['kw']})")

            # ---------------------------------------------------------------- 등기부 표본
            print("== 등기부등본 파서 — 합성 표본 12종 + 비등기 텍스트 ==")
            def parse(text):
                return page.evaluate("(t) => window.DocCheckCore.parseRegistry(t)", text)

            r = parse(SAMPLES['normal'])
            check(r["isRegistry"] is True and r["hasMarkers"] is True, "① 정상: 등기부등본 인식·구분 제목 3부")
            check(r["sectionsFound"] == {"title": True, "gap": True, "eul": True}, "① 정상: 표제부·갑구·을구 모두 찾음")
            check(r["owner"] and r["owner"]["name"] == "홍길동" and r["owner"]["entryRank"] == "2", f"① 정상: 현재 소유자 홍길동(2번) {r['owner']}")
            check(r["mortgageTotal"] == 0 and len(r["mortgages"]) == 0, "① 정상: 근저당 없음 · 합계 0")
            check(len(r["ownershipEntries"]) == 2, "① 정상: 소유권 변동 2건(보존·이전)")
            check(r["jeonseRightTotal"] == 0 and len(r["jeonseRights"]) == 0, "① 정상: 전세권 없음")
            check(r["transactionValue"] == 250000000, "① 정상: 거래가액 250,000,000원 추출")

            r = parse(SAMPLES['mortgage'])
            check(r["mortgageTotal"] == 240000000 and len(r["mortgages"]) == 1, f"② 근저당: 채권최고액 합계 240,000,000원 ({r['mortgageTotal']})")
            m0 = r["mortgages"][0] if r["mortgages"] else {}
            check(m0.get("creditor") == "○○은행" and m0.get("debtor") == "홍길동", f"② 근저당: 채권자·채무자 추출 ({m0.get('creditor')}/{m0.get('debtor')})")
            check(r["owner"]["name"] == "홍길동", "② 근저당: 소유자 유지")
            check(r["entries"][0]["purposeKey"] == "근저당권설정" or any(e["purposeKey"] == "근저당권설정" for e in r["entries"]), "② 근저당: 등기목적 근저당권설정 파싱")

            r = parse(SAMPLES['seizure'])
            cats = [c for e in r["active"] for c in e["categories"]]
            check("seizure" in cats and "provisional_seizure" not in cats, f"③ 압류: seizure만 분류 {cats}")

            r = parse(SAMPLES['provisional_seizure'])
            cats = [c for e in r["active"] for c in e["categories"]]
            check("provisional_seizure" in cats and "seizure" not in cats, f"④ 가압류: provisional_seizure만 분류(압류 오분류 없음) {cats}")

            r = parse(SAMPLES['auction'])
            cats = [c for e in r["active"] for c in e["categories"]]
            check("auction" in cats, "⑤ 경매개시결정: auction 분류")
            check(any(e["purposeKey"] == "경매개시결정" for e in r["active"]), "⑤ 경매개시결정: 등기목적 파싱")

            r = parse(SAMPLES['provisional_registration'])
            cats = [c for e in r["active"] for c in e["categories"]]
            check("provisional_registration" in cats, "⑥ 가등기: provisional_registration 분류")
            check(r["owner"]["name"] == "홍길동", "⑥ 가등기: 가등기 기록을 소유자로 오인하지 않음")

            r = parse(SAMPLES['trust'])
            cats = [c for e in r["active"] for c in e["categories"]]
            check("trust" in cats, "⑦ 신탁: trust 분류")
            check(r["owner"]["name"] == "○○자산신탁", f"⑦ 신탁: 소유자가 수탁회사로 바뀜 ({r['owner']['name']})")

            r = parse(SAMPLES['jeonse_right'])
            cats = [c for e in r["active"] for c in e["categories"]]
            check("jeonse_right" in cats, "⑧ 전세권: jeonse_right 분류")
            check(r["jeonseRightTotal"] == 100000000, f"⑧ 전세권: 전세금 100,000,000원 ({r['jeonseRightTotal']})")
            check(r["jeonseRights"][0].get("creditor") == "김임차", "⑧ 전세권: 전세권자 추출")

            r = parse(SAMPLES['canceled_mortgage'])
            check(r["mortgageTotal"] == 0 and len(r["mortgages"]) == 0, "⑨ 말소: 근저당 합계 0 · 유효 근저당 없음")
            check(len(r["canceled"]) == 2, f"⑨ 말소: 말소 기록과 대상 기록 모두 제외 ({len(r['canceled'])}건)")
            check(any(e["purposeKey"] == "근저당권설정" and e["canceled"] for e in r["entries"]), "⑨ 말소: 근저당권설정 기록이 말소 처리됨")

            r = parse(SAMPLES['disposition_injunction'])
            cats = [c for e in r["active"] for c in e["categories"]]
            check("disposition_injunction" in cats, "⑩ 처분금지가처분: disposition_injunction 분류")

            r = parse(CELL_SPLIT)
            check(r["owner"] and r["owner"]["name"] == "홍길동", f"⑪ 셀 분리 복사: 소유자 홍길동 ({r['owner'] and r['owner']['name']})")
            check(r["mortgageTotal"] == 240000000, f"⑪ 셀 분리 복사: 채권최고액 240,000,000원 ({r['mortgageTotal']})")
            check(r["sectionsFound"]["gap"] and r["sectionsFound"]["eul"], "⑪ 셀 분리 복사: 갑구·을구 인식")

            r = parse(NO_SECTION)
            check(r["hasMarkers"] is False, "⑫ 구분 제목 없음: hasMarkers false")
            check(r["mortgageTotal"] == 240000000 and r["owner"] and r["owner"]["name"] == "홍길동",
                  "⑫ 구분 제목 없음: 전체 텍스트에서 근저당·소유자 찾음")
            check(any("구분 제목" in n for n in r["notes"]), "⑫ 구분 제목 없음: 안내 문구(note) 생성")

            r = parse("오늘 날씨가 맑습니다. 특별한 내용이 없습니다.")
            check(r["isRegistry"] is False, "⑬ 등기부가 아닌 텍스트: isRegistry false")

            # ---------------------------------------------------------------- 등기부 analyze(입력 대조·비율·위험)
            print("== 등기부등본 analyze — 소유자 대조·비율·위험 ==")
            def reg_analyze(text, deposit="", senior="", landlord=""):
                return page.evaluate(
                    """([t, d, s, l]) => {
                        const T = window.DocCheckTemplates['registry'];
                        const r = window.DocCheckCore.analyze(T, t, {deposit: d, senior_deposit: s, landlord: l});
                        return {
                          sum: r.summary,
                          items: r.items.map(i => ({id: i.id, status: i.status, sev: i.severity, matches: i.matches.length})),
                          risks: r.risks.map(x => ({id: x.id, sev: x.severity, n: x.matches.length, details: x.details || []})),
                          checks: r.extraChecks.map(c => c.id),
                          ratio: r.registry.ratio,
                          landlord: r.registry.landlord,
                          owner: r.registry.owner && r.registry.owner.name,
                          seniorTotal: r.registry.seniorTotal,
                          notes: r.notes
                        };
                    }""",
                    [text, deposit, senior, landlord])

            a = reg_analyze(SAMPLES['mortgage'], deposit="200000000", senior="", landlord="홍길동")
            check(all(i["status"] == "found" for i in a["items"]) and len(a["items"]) == 5, f"등기부: 필수 항목 5종 모두 found {[(i['id'], i['status']) for i in a['items']]}")
            check(a["sum"]["essentialMissing"] == 0, "등기부: 필수 누락 0")
            check([x["id"] for x in a["risks"]] == ["mortgage"], f"등기부: 위험 문구 mortgage만 {[x['id'] for x in a['risks']]}")
            check(a["risks"][0]["sev"] == "중간" and any("240,000,000원" in d for d in a["risks"][0]["details"]), "등기부: 근저당 중간 · 채권최고액 상세 포함")
            check(a["landlord"]["checked"] and a["landlord"]["matched"] is True, "등기부: 소유자–임대인 일치")
            check(a["ratio"]["seniorTotal"] == 240000000, f"등기부: 선순위 합계 240,000,000 ({a['ratio']['seniorTotal']})")
            check(abs(a["ratio"]["seniorToDepositPct"] - 120.0) < 1e-6, f"등기부: 선순위 합계 ÷ 보증금 = 120% ({a['ratio']['seniorToDepositPct']})")
            check(abs(a["ratio"]["depositToSeniorPct"] - (200000000 / 240000000 * 100)) < 1e-6, "등기부: 보증금 ÷ 선순위 합계 계산")
            check(a["checks"] == [] and a["sum"]["riskCount"] == 1, "등기부: 확인 항목 0 · 위험 문구 1건")

            a = reg_analyze(SAMPLES['mortgage'], deposit="200000000", senior="50000000", landlord="홍길동")
            check(a["ratio"]["seniorTotal"] == 290000000, f"등기부: 선순위 전세보증금 합계 반영 290,000,000 ({a['ratio']['seniorTotal']})")
            check(abs(a["ratio"]["seniorToDepositPct"] - 145.0) < 1e-6, "등기부: 290,000,000 ÷ 200,000,000 = 145%")

            a = reg_analyze(SAMPLES['normal'], deposit="200000000", landlord="홍길동")
            check(a["ratio"]["seniorTotal"] == 0 and a["ratio"]["depositToSeniorPct"] is None and a["ratio"]["seniorToDepositPct"] == 0,
                  "등기부: 선순위 없음(0원)이면 보증금÷선순위 비율은 null")
            check(a["risks"] == [], "등기부: 정상 표본은 위험 문구 0")

            a = reg_analyze(SAMPLES['seizure'], landlord="홍길동")
            check("seizure" in [x["id"] for x in a["risks"]] and [x for x in a["risks"] if x["id"] == "seizure"][0]["sev"] == "높음",
                  "등기부: 압류 → 위험 높음")

            a = reg_analyze(SAMPLES['trust'], landlord="홍길동")
            risk_ids = [x["id"] for x in a["risks"]]
            check("trust" in risk_ids, "등기부: 신탁 → 위험 문구")
            check("landlord_mismatch" in risk_ids and [x for x in a["risks"] if x["id"] == "landlord_mismatch"][0]["sev"] == "높음",
                  f"등기부: 소유자(○○자산신탁)와 임대인(홍길동) 불일치 → 위험 높음 {risk_ids}")
            check(a["sum"]["riskCount"] == 2, f"등기부: 위험 문구 2건(신탁+불일치) ({a['sum']['riskCount']})")

            a = reg_analyze(SAMPLES['canceled_mortgage'], deposit="200000000", landlord="홍길동")
            check(a["risks"] == [] and a["ratio"]["seniorTotal"] == 0, "등기부: 말소된 근저당은 위험·합계에서 제외")

            a = reg_analyze(MASKED_OWNER, landlord="김민동")
            check(a["landlord"]["matched"] is True and a["landlord"]["masked"] is True, "등기부: 가림 이름(김*동)과 임대인 김민동 일치 처리")
            check("owner_masked" in a["checks"], f"등기부: 이름 가림 → 직접 확인 항목 추가 {a['checks']}")
            a = reg_analyze(MASKED_OWNER, landlord="박영희")
            check(a["landlord"]["matched"] is False and any(x["id"] == "landlord_mismatch" for x in a["risks"]), "등기부: 가림 이름과 다른 임대인 → 불일치")

            a = reg_analyze(JOINT_OWNER, landlord="홍길동")
            check("joint_owner" in a["checks"] and any("지분" in str(a["checks"]) for _ in [0]) or "joint_owner" in a["checks"], f"등기부: 공유 지분 → 직접 확인 항목 {a['checks']}")
            check(a["sum"]["checkCount"] >= 1, "등기부: checkCount에 확인 항목 반영")

            a = reg_analyze("등기부가 아닌 문서입니다.", deposit="", landlord="")
            check(a["sum"]["essentialMissing"] >= 1 and all(i["status"] == "missing" for i in a["items"]),
                  "등기부: 등기부가 아닌 텍스트 → 모든 필수 항목 못 찾음")
            a = reg_analyze("", deposit="", landlord="")
            check(a["sum"]["essentialMissing"] == 1 and all(i["status"] == "missing" for i in a["items"]),
                  "등기부: 빈 텍스트도 예외 없이 처리(필수 항목 모두 못 찾음)")

            # ---------------------------------------------------------------- 5종 템플릿 스키마·탐지·오탐 예외
            print("== 템플릿 스키마 ==")
            schema = page.evaluate("""() => {
              const out = {};
              Object.keys(window.DocCheckTemplates).forEach(id => {
                const t = window.DocCheckTemplates[id];
                const problems = [];
                if (!t.meta || !t.meta.name || t.meta.basisDate !== '2026-12-28') problems.push('meta.name/basisDate');
                if (!t.meta || !t.meta.disclaimer || !t.meta.does || !t.meta.doesNot) problems.push('meta.disclaimer/does/doesNot');
                (t.meta && t.meta.sources || []).forEach(s => { if (!/^https:\\/\\//.test(s.url)) problems.push('source url ' + s.url); });
                if (!(t.meta && t.meta.sources && t.meta.sources.length >= 3)) problems.push('sources<3');
                if (typeof t.sample !== 'string' || t.sample.length < 200) problems.push('sample');
                (t.required_items || []).forEach(it => {
                  if (!it.id || !it.label || !it.why || !it.law || !it.source || !it.check) problems.push('item fields ' + it.id);
                  if (['필수','권장','확인'].indexOf(it.severity) < 0) problems.push('item severity ' + it.id + ':' + it.severity);
                  if (!/^https:\\/\\//.test(it.source)) problems.push('item source ' + it.id);
                  if (!(it.res && it.res.length) && !(it.kws && it.kws.length) && !it.parser) problems.push('item patterns ' + it.id);
                });
                (t.risk_patterns || []).forEach(rp => {
                  if (!rp.id || !rp.label || !rp.why || !rp.check || !rp.source) problems.push('risk fields ' + rp.id);
                  if (['높음','중간','낮음'].indexOf(rp.severity) < 0) problems.push('risk severity ' + rp.id);
                  if (!(rp.res && rp.res.length) && !(rp.kws && rp.kws.length)) problems.push('risk patterns ' + rp.id);
                });
                (t.ignorable || []).forEach(ig => { try { new RegExp(ig.re); } catch (e) { problems.push('ignorable regex'); } });
                out[id] = {
                  problems,
                  items: (t.required_items || []).length,
                  essential: (t.required_items || []).filter(i => i.severity === '필수').length,
                  risks: (t.risk_patterns || []).length,
                  samples: 1,
                  ids: (t.required_items || []).map(i => i.id)
                };
              });
              return out;
            }""")
            for tid, sc in schema.items():
                check(sc["problems"] == [], f"{tid}: 템플릿 스키마 {sc['problems']}")
                check(len(set(sc["ids"])) == len(sc["ids"]), f"{tid}: 항목 id 중복 없음 ({len(sc['ids'])}개)")

            print("== 5종 템플릿 — 표본 탐지(찾음/못 찾음)와 위험 문구 ==")
            def analyze(tid, text):
                return page.evaluate("""([id, text]) => {
                    const T = window.DocCheckTemplates[id];
                    const r = window.DocCheckCore.analyze(T, text, {});
                    return {
                      sum: r.summary,
                      missing: r.items.filter(i => i.status === 'missing').map(i => i.id),
                      found: r.items.filter(i => i.status === 'found').map(i => i.id),
                      risks: r.risks.map(x => ({id: x.id, sev: x.severity, n: x.matches.length})),
                      checks: r.extraChecks.map(c => c.id)
                    };
                }""", [tid, text])

            samples = page.evaluate("""() => {
                const o = {};
                Object.keys(window.DocCheckTemplates).forEach(id => { o[id] = window.DocCheckTemplates[id].sample; });
                return o;
            }""")

            ex = {
                'jeonse-contract': {'missing': ['penalty'], 'risks': ['no_renewal']},
                'employment-contract': {'missing': [], 'risks': ['comprehensive_wage']},
                'loan-contract': {'missing': [], 'risks': ['cross_default', 'prepayment_fee_mention']},
                'freelance-contract': {'missing': ['subcontract_law'],
                                       'risks': ['unlimited_revisions', 'no_fee_on_cancel', 'copyright_all', 'unilateral_change']},
            }
            for tid, wanted in ex.items():
                a = analyze(tid, samples[tid])
                check(a["missing"] == wanted["missing"], f"{tid} 표본: 못 찾음 {a['missing']} (기대 {wanted['missing']})")
                check(sorted(x["id"] for x in a["risks"]) == sorted(wanted["risks"]), f"{tid} 표본: 위험 문구 {sorted(x['id'] for x in a['risks'])}")

            # 항목별 '있음/없음' 판정 — 템플릿마다 표본에서 한 항목을 뺀 텍스트로 그 항목만 missing 되는지
            strip_cases = [
                ('jeonse-contract', '확정일자와 전입신고를 받고 계약한다.', 'fixed_date', 'found'),
                ('jeonse-contract', '임대인: 홍길동, 임차인: 김민수', 'landlord', 'found'),
                ('jeonse-contract', '임차인: 김민수', 'landlord', 'missing'),
                ('jeonse-contract', '서류 한 장만 있습니다.', 'fixed_date', 'missing'),
                ('jeonse-contract', '이 계약서에는 아무런 항목도 적혀 있지 않습니다.', 'deposit', 'missing'),
                ('employment-contract', '소정근로시간은 09시부터 18시까지입니다.', 'working_hours', 'found'),
                ('employment-contract', '계약서에는 급여 이야기만 있습니다. 월급 2,300,000원.', 'working_hours', 'missing'),
                ('employment-contract', '주휴일은 매주 일요일이고 연차 유급휴가는 법에 따른다.', 'holidays', 'found'),
                ('employment-contract', '기타 사항만 적혀 있습니다.', 'annual_leave', 'missing'),
                ('loan-contract', '중도상환수수료는 부과하지 않습니다.', 'prepayment_fee', 'found'),
                ('loan-contract', '금리는 연 4.5%이고 대출기간은 5년이다.', 'prepayment_fee', 'missing'),
                ('loan-contract', '연체이자율은 연 12%입니다.', 'default_interest', 'found'),
                ('loan-contract', '아무 내용 없는 약정서입니다.', 'collateral', 'missing'),
                ('freelance-contract', '저작권은 위탁자에게 귀속된다.', 'copyright', 'found'),
                ('freelance-contract', '계약 기간은 3개월입니다.', 'copyright', 'missing'),
                ('freelance-contract', '원천징수 3.3%를 공제하고 지급한다.', 'withholding', 'found'),
                ('freelance-contract', '대금은 1,000,000원이다.', 'withholding', 'missing'),
            ]
            for tid, text, item_id, want in strip_cases:
                a = analyze(tid, text)
                got = 'found' if item_id in a['found'] else 'missing'
                check(got == want, f"{tid}: '{text[:24]}…' → {item_id} {got}")

            print("== 오탐 예외(ignorable) ==")
            # 전세: 보증금 반환 지연 시 지연손해금은 몰수 위험으로 보지 않음
            a = analyze('jeonse-contract', '임대인이 보증금을 반환하지 않는 경우 연 5%의 지연손해금을 가산한다.')
            check('forfeit_deposit' not in [x['id'] for x in a['risks']], f"전세: '반환하지 않는 경우 지연손해금' → forfeit_deposit 오탐 없음 {a['risks']}")
            a = analyze('jeonse-contract', '임차인이 중도 퇴거하면 보증금을 몰수한다.')
            check('forfeit_deposit' in [x['id'] for x in a['risks']], "전세: '보증금을 몰수한다' → forfeit_deposit 탐지")
            a = analyze('jeonse-contract', '임차인은 전입신고를 하지 않기로 한다.')
            check('illegal_entry_ban' in [x['id'] for x in a['risks']], "전세: 전입신고 하지 않기 → illegal_entry_ban 탐지")
            a = analyze('jeonse-contract', '임차인은 계약갱신요구권을 포기한다.')
            check('no_renewal' in [x['id'] for x in a['risks']], "전세: 갱신요구권 포기 → no_renewal 탐지")

            # 근로: '위약금 없음', '포괄임금 미적용' 은 오탐
            a = analyze('employment-contract', '계약 불이행에 대한 위약금은 없다. 우리 회사는 포괄임금제를 적용하지 않는다.')
            check(a['risks'] == [], f"근로: '위약금 없다·포괄임금 미적용' → 위험 문구 0 {a['risks']}")
            a = analyze('employment-contract', '계약 불이행 시 위약금 1,000,000원을 지급한다.')
            check('penalty_predetermined' in [x['id'] for x in a['risks']], "근로: 위약금 약정 → penalty_predetermined 탐지")
            a = analyze('employment-contract', '연장·야간·휴일근로수당은 월급에 포함한다.')
            check('comprehensive_wage' in [x['id'] for x in a['risks']], "근로: 수당 월급 포함 → comprehensive_wage 탐지")
            a = analyze('employment-contract', '연차 유급휴가는 지급하지 않는다.')
            check('no_annual_leave' in [x['id'] for x in a['risks']], "근로: 연차 미지급 → no_annual_leave 탐지")

            # 대출: '중도상환수수료 없음' 은 오탐, '부과' 문구는 탐지
            a = analyze('loan-contract', '이 상품은 중도상환수수료가 없습니다.')
            check('prepayment_fee_mention' not in [x['id'] for x in a['risks']], f"대출: '중도상환수수료 없음' → 오탐 없음 {a['risks']}")
            check('prepayment_fee' in a['found'], "대출: '중도상환수수료 없음'도 필수 조항 'found'로 탐지")
            a = analyze('loan-contract', '중도상환수수료는 연 1.2%를 부과한다.')
            check('prepayment_fee_mention' in [x['id'] for x in a['risks']], "대출: 중도상환수수료 1.2% 부과 → 탐지")
            a = analyze('loan-contract', '다른 대출을 연체하면 기한의 이익을 상실한다.')
            check('cross_default' in [x['id'] for x in a['risks']], "대출: 다른 대출 연체 연동 → cross_default 탐지")

            # 프리랜서: 부정 문구는 오탐, 긍정 문구는 탐지
            a = analyze('freelance-contract', '저작권은 양도하지 않는다. 위약금은 없음. 수정은 무제한이 아니다.')
            check(a['risks'] == [], f"프리랜서: '양도하지 않는다·위약금 없음·무제한 아니다' → 위험 문구 0 {a['risks']}")
            a = analyze('freelance-contract', '저작권 등 지식재산권은 위탁자에게 전부 귀속한다.')
            check('copyright_all' in [x['id'] for x in a['risks']], "프리랜서: 지식재산 전부 귀속 → copyright_all 탐지")
            a = analyze('freelance-contract', '위약금은 계약 금액의 50%로 한다.')
            check('penalty_excessive' in [x['id'] for x in a['risks']], "프리랜서: 위약금 50% → penalty_excessive 탐지")
            a = analyze('freelance-contract', '결과물은 횟수 제한 없이 수정한다.')
            check('unlimited_revisions' in [x['id'] for x in a['risks']], "프리랜서: 횟수 제한 없이 수정 → unlimited_revisions 탐지")
            a = analyze('freelance-contract', '대금은 완료 후 90일 이내에 지급한다.')
            check('payment_over_60' in [x['id'] for x in a['risks']], "프리랜서: 대금 90일 → payment_over_60 탐지")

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
