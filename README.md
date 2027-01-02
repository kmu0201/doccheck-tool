# 모두닷 — 계약·서류 점검 (`doccheck.modudot.com`)

등기부등본, 전세·월세 계약서, 근로계약서, 대출 계약서(약정서), 프리랜서·용역 계약서의 **복사한 텍스트를 붙여넣으면** 빠진 필수 조항·위험 문구·직접 확인할 것을 짚어 주는 **규칙 기반·기기 내 동작** 점검 도구입니다. AI·LLM API를 쓰지 않으며, 붙여넣은 서류 텍스트는 어떤 서버로도 전송하지 않습니다.

- 사이트: https://doccheck.modudot.com/ (GitHub Pages, 저장소 `kmu0201/doccheck-tool`)
- 기준일: 2027-01-02
- 문의: contact@modudot.com

## 구조

| 파일 | 역할 |
| --- | --- |
| `index.html` | 서류 5종 + 문서 도구 2종 + 전세·취업 도구 2종 카드·하는 일/하지 않는 일·FAQ (JSON-LD: WebApplication·WebSite·FAQPage) |
| `registry.html` | ① 등기부등본 점검 (구조 분석 엔진) + 가이드 + FAQ |
| `jeonse-contract.html` | ② 전세·월세 계약서 점검 |
| `employment-contract.html` | ③ 근로계약서 점검 |
| `loan-contract.html` | ④ 대출 계약서(약정서) 점검 |
| `freelance-contract.html` | ⑤ 프리랜서·용역 계약서 점검 |
| `mask.html`·`mask.js` | ⑥ 개인정보 자동 가리기(로컬 마스킹) |
| `diff.html`·`diff.js` | ⑦ 계약서 수정본 비교기(Diff) |
| `jeonse-safety.html`·`jeonse-safety.js` | ⑧ 전세보증금 안전도 & 특약 생성기 (전세가율·선순위 부담률·위험 신호등·HUG/HF/SGI 참고 판정·맞춤 특약) |
| `resume-check.html`·`resume-check.js` | ⑨ 이력서·자소서 실수 & 민감정보 검사기 (회사명·사내 IP/URL·주민번호·계좌·연락처·문장부호·글자수) |
| `templates/<id>.js` | 서류 종류별 템플릿(meta·inputs·required_items·risk_patterns·ignorable·sample). **종류 추가 = 템플릿 파일 1개 + 페이지 1개(라우팅)** |
| `core.js` | 순수 점검 엔진 (`window.DocCheckCore`) — 템플릿 매칭 + 등기부등본 파서 |
| `app.js` | 화면 동작 — 입력·요약(색 점 3종)·항목별 카드·위험 문구·원문 하이라이트·이동, "이 기기에 임시 저장"(localStorage, 기본 해제) |
| `styles.css` | seo-tool 템플릿 기반 스타일 + 점검 결과 전용 스타일 |
| `privacy.html`·`terms.html`·`about.html`·`404.html` | 정책·안내 페이지 |
| `sw.js`·`pwa.js` | 오프라인 캐시(PWA). 개별 앱 설치는 모두닷 통합 앱에서만 제공하므로 `manifest.json`은 두지 않음 |
| `tests/check-site.py` | 정적 검사(메타·드롭다운 9개·금지어·FAQ/JSON-LD 일치·가이드 분량·출처 URL 200 등) |
| `tests/unit-engine.py` | 엔진 단위 테스트(등기부등본 합성 표본 12종 + 비등기 텍스트 + 5종 템플릿 탐지·오탐 예외) |
| `tests/browser-check.py` | 로컬 서버 + Playwright(Chromium)로 5종 동작·하이라이트·요약·모바일 가로 넘침·첫 입력 위치 검증 |

## 점검 엔진

- `required_items`: `{id, label, severity: 필수|권장|확인, why, law, source, res|kws, check}` — 텍스트에서 찾으면 `found`, 못 찾으면 `missing`("이 텍스트에서 찾지 못했다"는 뜻).
- `risk_patterns`: `{id, label, severity: 높음|중간|낮음, why, law, source, res|kws, check}` — 일치한 문구를 원문에 하이라이트.
- `ignorable`: 오탐 방지 예외 정규식(예: "위약금 없음", "포괄임금 미적용"). 위험 문구 판정에만 적용.
- `registry` 엔진: 표제부·갑구·을구 구분을 읽어 순위번호·등기목적·접수·채권최고액·전세금·채무자·권리자·소유자를 파싱하고, 말소 기록과 그 말소가 가리키는 앞 순위 기록을 제외합니다. 소유자–임대인 대조, 선순위 채권 합계와 비율(보증금 ÷ 선순위 합계, 선순위 합계 ÷ 보증금)을 계산하며 **공식적인 안전 기준값이 아님**을 화면에 명시합니다.
- 주요 템플릿 규칙 요약(2026-12-28 기준):
  - 등기부등본: 필수 항목 5(파서 판정: 필수 1·권장 2·확인 2), 파서 위험 카테고리 12종(근저당·근저당 이전/변경·전세권·압류·가압류·경매개시결정·처분금지가처분·가등기·예고등기·신탁·임차권등기·기타 권리) + 소유자·임대인 불일치
  - 전세·월세: 14항목(필수 6·권장 6·확인 2), 위험 문구 8종(높음 3·중간 5), 오탐 예외 1
  - 근로계약서: 14항목(필수 7·권장 7), 위험 문구 10종(높음 5·중간 5), 오탐 예외 2
  - 대출 약정서: 16항목(필수 9·권장 7), 위험 문구 10종(높음 3·중간 6·낮음 1), 오탐 예외 1
  - 프리랜서·용역: 13항목(필수 7·권장 5·확인 1), 위험 문구 10종(높음 1·중간 8·낮음 1), 오탐 예외 3

## 꼭 기억할 법령 확인 결과 (2026-12-28)

- **소득세법 제129조**: 원천징수대상 사업소득(일반 인적용역) 소득세율은 **2026년 지급분 3%**(개인지방소득세 10% 포함 **3.3%**, 현행 [시행 2026. 4. 21.] 법률 제21548호)이고, **2027년 1월 1일 이후 지급분은 2%**(개인지방소득세 0.2% 포함 **2.2%**, [시행 2027. 1. 1.] 법률 제22151호, 2026-12-22 개정)로 내려감. 의료보건 용역과 보험모집·방문판매·계약배달 등은 2027년에도 3%+0.3%=**3.3%** 유지. 원천징수 대상은 부가가치세법 제26조 제1항 제5호·제15호(인적용역 범위는 시행령 제42조).
- **주택임대차보호법**: 확정일자(제3조의2 ②·제3조의6), 임대인 정보 제시 의무(제3조의7), 기간 2년(제4조), 갱신요구권 1회·2년(제6조의3), 증액 20분의 1 상한(제7조 ②). **위약금 상한 규정은 없음** → 민법 제398조(손해배상액 예정, 과다 시 감액)로 안내.
- **근로기준법 제17조**: 임금·소정근로시간·휴일·연차 유급휴가 + 시행령 제8조(취업 장소·업무, 제93조 사항) + 제2항 서면 교부. 제54조 휴게(2026-06-09 개정: 4시간 근로자 명시 요청 시 예외).
- **금융소비자보호법 제19조**(대출성 상품 설명 항목), **제20조 제1항 제4호 나목**(대출계약 성립일부터 3년이 지난 뒤 중도상환수수료 부과 금지가 원칙), 금융위 2025-10-22 보도자료(실비용 내 부과, 2025-01 시행, 상호금융권 2026-01-01).
- **하도급거래 공정화에 관한 법률 제2조·제13조**: 용역 수행을 마친 날부터 60일 이내 대금 지급.
- **저작권법 제45조**: 저작재산권 양도, 전부 양도 시 2차적저작물작성권은 특약 없으면 제외(프로그램 예외). 제9조 업무상저작물, 제14조 저작인격권 일신전속.

## 검증 실행

```bash
cd /workspace/doc-check
python3 tests/check-site.py
PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright \
LD_LIBRARY_PATH=/workspace/.browser-libs/usr/lib/x86_64-linux-gnu \
python3 tests/unit-engine.py
PLAYWRIGHT_BROWSERS_PATH=/workspace/.cache/ms-playwright \
LD_LIBRARY_PATH=/workspace/.browser-libs/usr/lib/x86_64-linux-gnu \
python3 tests/browser-check.py
```

## 배포

- Cloudflare DNS: `doccheck.modudot.com` CNAME → `kmu0201.github.io` (DNS only)
- GitHub: 저장소 `kmu0201/doccheck-tool`을 만든 뒤 `git push -u origin main`, Settings → Pages → Deploy from a branch `main` / `/ (root)`, `Enforce HTTPS` 체크.
- `_config.yml`(Jekyll `exclude`)이 `tests/`·`README.md`·`*.py`·`.gitignore`를 배포 산출물에서 제외하므로 개발 파일은 라이브로 서빙되지 않습니다(`.nojekyll`을 두면 전체가 그대로 공개되므로 두지 않습니다).
