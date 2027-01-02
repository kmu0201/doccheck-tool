/* 모두닷 계약·서류 점검 — 전세보증금 안전도 & 특약 생성기
 *
 *  - 입력: 집 유형(아파트/오피스텔/빌라·다가구), 시세 기준(KB시세 등 시세/공시가격), 지역(수도권/수도권 외),
 *    주택 시세(공시가격), 전세보증금, 선순위 근저당 채권최고액, 선순위 임차보증금, 위반건축물 여부, 임대인 세금 체납 확인 여부.
 *  - 출력: 전세가율, 선순위 포함 부담률, 위험 신호등(안전/주의/위험),
 *    HUG 전세반환보증·HF 일반전세지킴보증·SGI 전세금보장신용보험 가입 가능 여부 참고 판정,
 *    상황에 맞게 자동 조합된 복붙용 특약 문구(원클릭 복사).
 *  - 100% 브라우저 처리. 입력값은 어떤 서버로도 전송·저장하지 않습니다.
 *  - DOM 은 createElement + textContent 로만 만듭니다(HTML 문자열 주입 없음).
 */
(function () {
  'use strict';

  var MAX_AMOUNT = 999999999999999;
  var HUG_RATE = 0.9;              /* 담보인정비율 90% (2024-01-01 이후) */
  var SENIOR_RATE = 0.6;           /* 선순위채권 60% 이내 */
  var VILLA_SENIOR_TOTAL_RATE = 0.8; /* 단독·다가구·다중 등 다른 세입자 포함 80% 이내 */
  var PUBLIC_TO_HUG = 1.4;         /* 공시가격 → HUG·HF 인정 주택가격 140% */
  var PUBLIC_TO_SGI = 1.3;         /* 공시가격 → SGI 인정 주택가격 130% */
  var METRO_CAP = 700000000;       /* 수도권 보증금 상한 7억 */
  var LOCAL_CAP = 500000000;       /* 수도권 외 보증금 상한 5억 */
  var HF_PRICE_CAP = 1200000000;   /* HF 주택가격 12억 이하 */
  var SGI_NON_APT_CAP = 1000000000;/* SGI 아파트 외 주택 보증금 10억 이내 */

  var HOUSE_LABEL = {
    apartment: '아파트',
    officetel: '오피스텔',
    villa: '빌라·다가구'
  };
  var BASIS_LABEL = { market: 'KB시세 등 시세', official: '공시가격' };
  var REGION_LABEL = { metro: '수도권(서울·경기·인천)', local: '수도권 외' };
  var TAX_LABEL = { ok: '세금 체납 없음 확인', unknown: '세금 체납 미확인', delinquent: '세금 체납 있음' };
  var VERDICT_LABEL = { ok: '가능(참고)', warn: '확인 필요', fail: '불가(참고)' };

  var HUG_CHECKS = [
    '전입신고·확정일자를 받고 실제 거주(대항력·우선변제권)',
    '임대차계약 기간 1년 이상 · 공인중개사가 날인한 계약서',
    '신청기한: 잔금지급일·전입신고일 중 늦은 날부터 계약기간의 1/2 경과 전 (갱신은 갱신계약기간의 1/2 전)',
    '등기부 갑구 권리침해(경매신청·압류·가압류·가처분·가등기) 없음 · 건물과 토지(대지권) 모두 임대인 소유',
    '임대인이 HUG 보증금지 대상(미반환 임대인 등)이 아닐 것 · 2026-10-01부터 HUG·HF·SGI 미반환 임대인 정보 공유',
    '전세보증금반환채권의 담보·양도를 금지하는 특약이 없을 것',
    '보증신청일 현재 타 세대 전입내역 없음(단독·다가구·다중주택 제외)'
  ];
  var HF_CHECKS = [
    'HF 전세자금보증을 해당 은행에서 이용 중이거나 동시에 신청하는 임차인(보증부 대출 실행 필요)',
    '임대차계약 기간 1년 이상 · 대항력·확정일자 취득',
    '임대차계약기간의 1/2 경과 전 신청',
    '등기부 권리침해 없음 · 건물과 토지가 임대인 소유 · 위반건축물 아님(아파트 제외)',
    '임대인 세금 체납 없음 · 임대인 법인·미반환 임대인 등 심사 조건',
    '보증금 전액만 보증(일부 보증 불가)'
  ];
  var SGI_CHECKS = [
    '임대인이 법인·주택건설업체(임대주택업체)·보험계약 규제자·미반환 임대인이 아닐 것',
    '등기부 권리침해 없음 · 토지와 건물 소유자 일치 · 등기된 주택',
    '묵시적 갱신 계약은 원칙 불가(갱신 전 계약을 가입했거나 LTV 80% 이하 아파트는 예외) · 전대차 불가',
    '계약기간 1년 이상 · 계약기간의 1/2 경과 전 신청(24개월 초과 계약은 12개월)',
    '위반건축물 아님(아파트 제외) · 단독·다가구 외에는 주택의 일부 면적만 임차한 경우 불가',
    '동일 임대인에 대해서는 보험 1건까지만 가능'
  ];

  function $(id) { return document.getElementById(id); }

  function make(tag, cls, text) {
    var node = document.createElement(tag);
    if (cls) node.className = cls;
    if (text != null) node.textContent = text;
    return node;
  }

  function clearEl(parent) {
    while (parent && parent.firstChild) parent.removeChild(parent.firstChild);
  }

  /* ------------------------------------------------------------ 숫자·표시 형식 */

  function parseMoney(v) {
    if (v == null) return 0;
    var s = String(v).replace(/,/g, '').replace(/\s+/g, '').trim();
    if (!s) return 0;
    var total = 0;
    var matched = false;
    var re = /(\d+(?:\.\d+)?)(억|만|천)?/g;
    var m;
    while ((m = re.exec(s))) {
      if (!m[0]) { re.lastIndex++; continue; }
      var n = parseFloat(m[1]);
      if (isNaN(n)) continue;
      var unit = m[2];
      if (unit === '억') total += n * 100000000;
      else if (unit === '만') total += n * 10000;
      else if (unit === '천') total += n * 1000;
      else total += n;
      matched = true;
    }
    if (!matched) return 0;
    total = Math.round(total);
    if (total < 0) total = 0;
    if (total > MAX_AMOUNT) total = MAX_AMOUNT;
    return total;
  }

  function won(n) {
    var v = Math.round(Number(n) || 0);
    return v.toLocaleString('ko-KR') + '원';
  }

  function pct1(x) {
    if (!isFinite(x)) return '0.0%';
    return (Math.round(x * 10) / 10).toFixed(1) + '%';
  }

  function barWidth(x) {
    if (!isFinite(x) || x <= 0) return 0;
    if (x > 100) return 100;
    return Math.round(x * 10) / 10;
  }

  /* ------------------------------------------------------------ 입력 읽기 */

  function readInputs() {
    function val(id, fallback) {
      var el = $(id);
      return el && typeof el.value === 'string' && el.value !== '' ? el.value : fallback;
    }
    return {
      houseType: val('js-house-type', 'apartment'),
      priceBasis: val('js-price-basis', 'market'),
      region: val('js-region', 'local'),
      price: parseMoney(val('js-price', '')),
      deposit: parseMoney(val('js-deposit', '')),
      mortgage: parseMoney(val('js-mortgage', '')),
      seniorDeposit: parseMoney(val('js-senior-deposit', '')),
      violation: val('js-violation', 'no'),
      tax: val('js-tax', 'ok')
    };
  }

  /* ------------------------------------------------------------ 계산 모델 */

  function buildModel(v) {
    var official = v.priceBasis === 'official';
    var hugPrice = official ? v.price * PUBLIC_TO_HUG : v.price;
    var sgiPrice = official ? v.price * PUBLIC_TO_SGI : v.price;
    var seniorTotal = v.mortgage + v.seniorDeposit;
    return {
      official: official,
      price: v.price,
      deposit: v.deposit,
      mortgage: v.mortgage,
      seniorDeposit: v.seniorDeposit,
      seniorTotal: seniorTotal,
      hugPrice: hugPrice,
      hfPrice: hugPrice,
      sgiPrice: sgiPrice,
      jeonseRatio: hugPrice > 0 ? (v.deposit / hugPrice) * 100 : 0,
      burdenRatio: hugPrice > 0 ? ((v.deposit + seniorTotal) / hugPrice) * 100 : 0,
      seniorRatio: hugPrice > 0 ? (seniorTotal / hugPrice) * 100 : 0,
      mortgageRatio: hugPrice > 0 ? (v.mortgage / hugPrice) * 100 : 0
    };
  }

  /* ------------------------------------------------------------ 위험 신호등 */

  function judgeLight(v, m) {
    var red = [];
    var yellow = [];
    var apt = v.houseType === 'apartment';
    var villa = v.houseType === 'villa';

    if (m.jeonseRatio > 90) red.push('전세가율 ' + pct1(m.jeonseRatio) + ' — 보증기관 기준선 90% 초과');
    if (m.burdenRatio > 90) red.push('선순위 포함 부담률 ' + pct1(m.burdenRatio) + ' — 90% 초과');
    if (!apt && v.violation === 'yes') red.push('건축물대장 위반건축물 등록(아파트 외 주택)');
    if (v.tax === 'delinquent') red.push('임대인 세금 체납 확인(국세·지방세)');
    if (villa) {
      if (m.mortgageRatio > 60) red.push('선순위 근저당 ' + pct1(m.mortgageRatio) + ' — 주택가격의 60% 초과');
      if (m.seniorRatio > 80) red.push('선순위 근저당 + 선순위 임차보증금 ' + pct1(m.seniorRatio) + ' — 빌라·다가구 80% 초과');
    } else if (m.seniorRatio > 60) {
      red.push('선순위 채권 합계 ' + pct1(m.seniorRatio) + ' — 주택가격의 60% 초과');
    }

    if (!red.length) {
      if (m.jeonseRatio > 80) yellow.push('전세가율 ' + pct1(m.jeonseRatio) + ' — 80% 초과(보증기관 기준선 90% 이하)');
      if (m.burdenRatio > 80) yellow.push('선순위 포함 부담률 ' + pct1(m.burdenRatio) + ' — 80% 초과(90% 이하)');
      if (v.tax === 'unknown') yellow.push('임대인 세금 체납 여부 미확인 — 납세증명서·미납세금 열람으로 확인 필요');
      if (apt && v.violation === 'yes') yellow.push('위반건축물 입력값 확인 — 아파트는 위반건축물 기재 대상에서 제외되지만 건축물대장을 다시 확인하세요');
    }

    if (red.length) {
      return { level: 'danger', emoji: '🔴', label: '위험', reasons: red };
    }
    if (yellow.length) {
      return { level: 'warn', emoji: '🟡', label: '주의', reasons: yellow };
    }
    return {
      level: 'safe', emoji: '🟢', label: '안전',
      reasons: ['전세가율 80% 이하 · 선순위 포함 부담률 80% 이하 · 선순위 채권 60% 이내 · 위반건축물 없음 · 세금 체납 없음 확인']
    };
  }

  /* ------------------------------------------------------------ 보증보험 참고 판정 */

  function commonHousingChecks(v, m, fail, pass, warn, label) {
    var apt = v.houseType === 'apartment';
    if (!apt) {
      if (v.violation === 'yes') fail.push('건축물대장 위반건축물 등록 — ' + label + ' 아파트 외 주택은 가입 불가');
      else pass.push('위반건축물 아님(입력 기준)');
    } else if (v.violation === 'yes') {
      warn.push('아파트는 위반건축물 기재 대상에서 제외되지만 건축물대장을 다시 확인하세요');
    }
    if (v.tax === 'delinquent') fail.push('임대인 세금 체납 확인(국세·지방세) — 보증심사 거절 가능');
    else if (v.tax === 'unknown') warn.push('임대인 세금 체납 여부 미확인 — 납세증명서 제출 또는 미납세금 열람으로 확인 필요');
    else pass.push('임대인 세금 체납 없음 확인(입력 기준)');
  }

  function judgeHug(v, m) {
    var pass = [], warn = [], fail = [];
    var villa = v.houseType === 'villa';
    var cap = v.region === 'metro' ? METRO_CAP : LOCAL_CAP;

    pass.push('보증대상 주택: ' + HOUSE_LABEL[v.houseType]);
    if (v.houseType === 'officetel') pass.push('주거용 오피스텔은 계약서 또는 중개대상물 확인·설명서에 주거용 표기가 있어야 합니다');

    if (m.deposit > cap) fail.push('보증금 상한 초과: ' + REGION_LABEL[v.region] + ' ' + won(cap) + ' 이하 (입력 ' + won(m.deposit) + ')');
    else pass.push('보증금 상한 이내: ' + REGION_LABEL[v.region] + ' ' + won(cap) + ' 이하');

    var limit90 = m.hugPrice * HUG_RATE;
    if (m.deposit + m.seniorTotal > limit90 + 0.5) {
      fail.push('보증금 + 선순위채권 ' + won(m.deposit + m.seniorTotal) + ' > 인정 주택가격의 90% ' + won(limit90));
    } else {
      pass.push('보증금 + 선순위채권 ≤ 인정 주택가격 × 90% (' + won(limit90) + ')');
    }

    if (villa) {
      if (m.mortgage > m.hugPrice * SENIOR_RATE + 0.5) fail.push('선순위 근저당 ' + won(m.mortgage) + ' > 인정 주택가격의 60% ' + won(m.hugPrice * SENIOR_RATE));
      else pass.push('선순위 근저당 ≤ 인정 주택가격의 60% (' + won(m.hugPrice * SENIOR_RATE) + ')');
      if (m.seniorTotal > m.hugPrice * VILLA_SENIOR_TOTAL_RATE + 0.5) fail.push('선순위 근저당 + 선순위 임차보증금 ' + won(m.seniorTotal) + ' > 인정 주택가격의 80% ' + won(m.hugPrice * VILLA_SENIOR_TOTAL_RATE));
      else pass.push('선순위 근저당 + 선순위 임차보증금 ≤ 인정 주택가격의 80% (' + won(m.hugPrice * VILLA_SENIOR_TOTAL_RATE) + ')');
    } else {
      if (m.seniorTotal > m.hugPrice * SENIOR_RATE + 0.5) fail.push('선순위 채권 합계 ' + won(m.seniorTotal) + ' > 인정 주택가격의 60% ' + won(m.hugPrice * SENIOR_RATE));
      else pass.push('선순위 채권 합계 ≤ 인정 주택가격의 60% (' + won(m.hugPrice * SENIOR_RATE) + ')');
    }

    commonHousingChecks(v, m, fail, pass, warn, 'HUG');
    if (villa) warn.push('단독·다가구·다중주택은 타 전세계약체결내역 확인서(건축물대장 가구 수와 일치)와 공실 최우선변제금까지 포함해 80% 기준을 HUG가 별도로 확인합니다');

    var limit = Math.max(0, limit90 - m.seniorTotal);
    return {
      inst: 'hug', name: 'HUG 전세반환보증',
      priceLine: '인정 주택가격 ' + won(m.hugPrice) + (m.official ? ' (공시가격 × 140%)' : ' (입력 시세)'),
      limitLine: '예상 보증한도 ' + won(limit) + ' — 한도 안에서 보증금 전액 보증(2026-10-30 개편)',
      pass: pass, warn: warn, fail: fail,
      note: '선순위채권 60% 기준은 2026-10-30 개편 안내(주택가격의 60%, 단독·다가구 80%)를 따랐습니다. HUG 상품개요에는 "주택가액(주택가격×90%)의 60%"로 적힌 자료도 있어 신청 전 HUG에 다시 확인하세요.',
      checks: HUG_CHECKS
    };
  }

  function judgeHf(v, m) {
    var pass = [], warn = [], fail = [];
    var villa = v.houseType === 'villa';
    var cap = v.region === 'metro' ? METRO_CAP : LOCAL_CAP;

    warn.push('HF 전세자금보증(전세대출)을 해당 은행에서 이용 중이거나 동시에 신청하는 임차인만 가입할 수 있습니다');

    if (m.deposit > cap) fail.push('보증금 상한 초과: ' + REGION_LABEL[v.region] + ' ' + won(cap) + ' 이하 (입력 ' + won(m.deposit) + ')');
    else pass.push('보증금 상한 이내: ' + REGION_LABEL[v.region] + ' ' + won(cap) + ' 이하');

    if (m.hfPrice > HF_PRICE_CAP) fail.push('주택가격 ' + won(m.hfPrice) + ' > 12억 원 이하 조건');
    else pass.push('주택가격 12억 원 이하 (' + won(m.hfPrice) + ')');

    var limit90 = m.hfPrice * HUG_RATE;
    if (m.deposit + m.seniorTotal > limit90 + 0.5) {
      fail.push('보증금 + 선순위채권 ' + won(m.deposit + m.seniorTotal) + ' > 인정 주택가격의 90% ' + won(limit90));
    } else {
      pass.push('보증금 + 선순위채권 ≤ 인정 주택가격 × 90% (' + won(limit90) + ')');
    }

    var housingValue = limit90; /* HF '주택가액' = 주택가격 × 90% */
    if (villa) {
      if (m.mortgage > housingValue * SENIOR_RATE + 0.5) fail.push('선순위 근저당 ' + won(m.mortgage) + ' > 주택가액의 60% ' + won(housingValue * SENIOR_RATE));
      else pass.push('선순위 근저당 ≤ 주택가액(주택가격×90%)의 60% (' + won(housingValue * SENIOR_RATE) + ')');
      if (m.seniorTotal > housingValue * VILLA_SENIOR_TOTAL_RATE + 0.5) fail.push('선순위채권 총액 ' + won(m.seniorTotal) + ' > 주택가액의 80% ' + won(housingValue * VILLA_SENIOR_TOTAL_RATE));
      else pass.push('선순위채권 총액 ≤ 주택가액의 80% (' + won(housingValue * VILLA_SENIOR_TOTAL_RATE) + ')');
    } else {
      if (m.seniorTotal > housingValue * SENIOR_RATE + 0.5) fail.push('선순위채권 총액 ' + won(m.seniorTotal) + ' > 주택가액(주택가격×90%)의 60% ' + won(housingValue * SENIOR_RATE));
      else pass.push('선순위채권 총액 ≤ 주택가액(주택가격×90%)의 60% (' + won(housingValue * SENIOR_RATE) + ')');
    }

    commonHousingChecks(v, m, fail, pass, warn, 'HF');
    if (villa) warn.push('단독·다가구는 선순위채권 총액 80%와 선순위 근저당 60%를 동시에 충족해야 합니다');
    pass.push('보증금 전액만 보증(일부 보증 불가)');

    var limit = Math.max(0, limit90 - m.seniorTotal);
    return {
      inst: 'hf', name: 'HF 일반전세지킴보증',
      priceLine: '인정 주택가격 ' + won(m.hfPrice) + (m.official ? ' (공시가격 × 140%)' : ' (입력 시세)'),
      limitLine: '보증한도(참고) ' + won(limit),
      pass: pass, warn: warn, fail: fail,
      note: 'HF 일반전세지킴보증 기준입니다. "주택가액"은 주택가격의 90%를 뜻하며, 선순위채권 60% 기준은 이 주택가액을 기준으로 합니다.',
      checks: HF_CHECKS
    };
  }

  function judgeSgi(v, m) {
    var pass = [], warn = [], fail = [];
    var apt = v.houseType === 'apartment';
    var villa = v.houseType === 'villa';

    if (apt) {
      pass.push('보증금 상한: 아파트는 금액 상한 없음(공개 안내 기준)');
    } else if (m.deposit > SGI_NON_APT_CAP) {
      fail.push('보증금 상한 초과: 아파트 외 주택 10억 원 이내 (입력 ' + won(m.deposit) + ')');
    } else {
      pass.push('보증금 상한 이내: 아파트 외 주택 10억 원 이내');
    }

    var ltv = m.sgiPrice > 0 ? ((m.deposit + m.seniorTotal) / m.sgiPrice) * 100 : 0;
    if (ltv > 90 + 1e-9) {
      fail.push('LTV(보증금 + 선순위채권) ' + pct1(ltv) + ' > 90% — 신규 가입 기준 초과 (SGI 인정 주택가격 ' + won(m.sgiPrice) + ')');
    } else {
      pass.push('LTV(보증금 + 선순위채권) ' + pct1(ltv) + ' ≤ 90% (신규 가입 기준)');
    }

    commonHousingChecks(v, m, fail, pass, warn, 'SGI');

    if (v.priceBasis === 'market' && !apt) {
      warn.push('SGI는 아파트 외 주택의 인정가격을 실거래가의 80%(오피스텔은 인터넷 평균시세의 70%) 또는 공시가격 130% 등으로 낮게 잡습니다 — 입력한 시세와 인정가격이 다를 수 있습니다');
    }
    if (m.seniorTotal > m.sgiPrice * 0.6) {
      warn.push('선순위채권이 인정 주택가격의 60%를 넘습니다 — SGI 공개 안내에는 별도 비율이 없지만 심사에서 확인이 필요합니다');
    }
    if (villa && v.priceBasis === 'market') {
      warn.push('단독·다가구는 최근 1년 이내 매매가격(등기부 확인)을 우선 적용하므로 입력한 시세가 그대로 인정되지 않을 수 있습니다');
    }

    return {
      inst: 'sgi', name: 'SGI 전세금보장신용보험',
      priceLine: '인정 주택가격 ' + won(m.sgiPrice) + (m.official ? ' (공시가격 × 130%)' : ' (입력 시세 기준)'),
      limitLine: 'LTV ' + pct1(ltv) + ' — 신규 가입 기준 90% 이하',
      pass: pass, warn: warn, fail: fail,
      note: 'SGI서울보증 전세금보장신용보험(개인) 기준입니다. 주택가격은 공시가격 130%, 아파트 외 주택은 실거래가의 80% 등 낮은 기준을 적용해 입력한 시세와 차이가 날 수 있습니다.',
      checks: SGI_CHECKS
    };
  }

  function verdictOf(j) {
    if (j.fail.length) return 'fail';
    if (j.warn.length) return 'warn';
    return 'ok';
  }

  /* ------------------------------------------------------------ 맞춤 특약 문구 */

  function buildClauses(v, m) {
    var list = [];
    var apt = v.houseType === 'apartment';
    var villa = v.houseType === 'villa';

    function add(key, title, text, why) {
      list.push({ key: key, title: title, text: text, why: why });
    }

    add('return', '보증금 반환 시기·지연손해금',
      '임대인은 임대차계약이 종료되면 그 종료일 다음 날까지 전세보증금 ' + won(m.deposit) + ' 전액을 임차인에게 반환한다. 반환을 지체한 경우에는 지체일수에 따라 연 12%의 지연손해금을 가산하여 지급한다.',
      '보증금 반환 시점과 지연 시 부담을 분명히 합니다.');

    add('guarantee', '보증보험 가입 조건·거절 시 계약 해제',
      '본 계약은 임차인이 전세보증금반환보증(HUG 전세반환보증·HF 일반전세지킴보증·SGI 전세금보장신용보험 등) 사전한도심사 또는 가입 가능 확인에서 "가입 가능"을 통보받는 것을 조건으로 한다. 임대인의 세금 체납, 선순위채권, 주택가격 하락, 임대인 사유 등으로 보증 가입이 거절되거나 보증한도가 부족하면 임차인은 계약을 해제할 수 있으며, 임대인은 계약금과 기지급금 전액을 즉시 반환한다.',
      '보증보험에 들지 못하게 됐을 때 계약금을 지키기 위한 조건입니다.');

    add('lien-consent', '보증기관 채권양수·담보 제공 동의',
      '임대인은 임차인이 전세보증금반환보증을 신청하며 전세보증금반환채권을 보증기관에 양도하거나 담보로 제공하는 것에 동의하고, 보증기관이 요청하는 서류 제출과 사실확인에 협조한다. 임대인은 위 채권의 양도·담보 제공을 금지하는 특약을 주장하지 않는다.',
      '보증기관은 반환채권을 양수해 우선변제권을 이어받아야 보증을 승인합니다. HUG는 반환채권의 담보·양도를 금지하는 특약이 있으면 가입을 거절합니다.');

    add('change', '권리변동 금지·통지, 위반 시 계약 해제',
      '임대인은 본 계약 체결일부터 임대차 종료일까지 임대차 목적물에 근저당권·가등기·압류·가압류·가처분·신탁등기 등 권리변동이나 처분제한을 새로 설정하지 않으며, 부득이한 경우 사전에 임차인의 서면 동의를 받는다. 임대인이 이를 위반하거나 임차인의 보증금 반환이 어려워진 경우, 임차인은 계약을 해제하고 계약금과 기지급금의 반환을 청구할 수 있다.',
      '계약 후 근저당이 새로 잡히면 보증한도가 줄어들거나 보증 가입이 막힐 수 있습니다.');

    add('pre-balance', '잔금 전 등기부 재확인·계약 해제',
      '임차인은 잔금 지급 전 등기부등본을 재발급받아 소유자와 근저당권·가압류·압류·가등기·신탁 등 권리변동 여부를 확인하며, 새로운 권리 제한이나 선순위 채권 증가가 확인되면 계약을 해제하고 이미 지급한 금액을 반환받을 수 있다. 임대인은 이에 이의하지 않는다.',
      '계약금을 낸 뒤 잔금 전까지 새로 생긴 권리를 걸러 내는 장치입니다.');

    add('deposit-double', '임대인 귀책 시 계약금 배액 반환',
      '임대인의 귀책사유(소유권·권리관계 허위 고지, 세금 체납, 위반건축물, 추가 담보 설정, 잔금일까지 조건 미이행 등)로 계약이 해제되거나 이행되지 못한 경우, 임대인은 임차인에게 계약금의 2배를 배상하고 기지급금 전액을 즉시 반환한다.',
      '계약금 배액 배상은 임대인 귀책 시 지급하는 통상적인 손해배상 약정입니다.');

    add('docs', '서류 제출·확정일자·전입신고 협조',
      '임대인은 임차인이 전입신고, 확정일자(또는 임대차 신고), 전세보증금반환보증 신청을 하는 데 필요한 임대인 인적사항·계약서 사본·소유 및 권리관계 서류를 제공하고 협조한다.',
      '대항력과 우선변제권, 보증 신청에 필요한 절차입니다.');

    if (v.houseType === 'officetel') {
      add('officetel', '주거용 오피스텔 표기 확인',
        '임대인은 본 목적물이 주거용 오피스텔임을 확인하며, 전세계약서와 중개대상물 확인·설명서에 주거용 오피스텔로 표시되도록 한다. 주거용 표기가 되지 않거나 근린생활시설로 등록된 경우 임차인은 계약을 해제할 수 있다.',
        'HUG 등 보증기관은 주거용 표기가 있는 오피스텔만 보증합니다.');
    }

    if (!villa) {
      add('household', '타 세대 전입 없음 확약',
        '임대인은 임차인의 입주일 현재 전입세대 확인서상 임대차 목적물에 다른 세대의 전입 내역이 없음을 확인한다. 다른 세대의 전입이 확인되면 임차인은 계약을 해제하고 계약금 및 기지급금의 반환을 청구할 수 있다.',
        '아파트·오피스텔 등은 보증신청일 현재 타 세대 전입이 없어야 보증 가입이 가능합니다.');
    }

    if (m.mortgage > 0) {
      add('senior-mortgage', '기존 선순위 근저당 외 추가 담보 설정 금지',
        '임대인은 본 계약 체결 당시 등기부 을구에 기재된 선순위 근저당권 채권최고액 ' + won(m.mortgage) + ' 외에는 추가로 근저당권·가등기·신탁·가압류 등 담보권이나 처분제한을 설정하지 않는다. 이를 위반한 경우 임차인은 계약을 해제하고 계약금과 기지급금의 반환을 청구할 수 있다.',
        '입력하신 선순위 근저당 채권최고액 ' + won(m.mortgage) + '(인정 주택가격의 ' + pct1(m.mortgageRatio) + ')을 기준으로 넣었습니다.');
    }

    if (m.seniorDeposit > 0) {
      add('senior-deposit', '선순위 임차보증금 확정·증가 금지',
        '임대인은 본 계약 당시 임대차 목적물의 선순위 임차보증금이 ' + won(m.seniorDeposit) + '임을 확약하며, 계약 기간 중 선순위 임차인의 보증금 증액, 신규 임대차 체결, 임대차 갱신 등으로 선순위 보증금 총액을 증가시키지 않는다. 선순위 보증금이 변동된 경우 즉시 임차인에게 서면으로 통지한다.',
        '선순위 임차보증금 ' + won(m.seniorDeposit) + '을 합산해 부담률을 계산했습니다.');
    }

    if (villa) {
      add('villa-ledger', '타 전세계약체결내역 확인서·가구 수 일치',
        '임대인은 보증기관 양식의 타 전세계약체결내역 확인서를 제출하고, 확인서상 가구 수가 건축물대장의 가구 수와 일치함을 확약한다. 다른 세입자의 선순위 보증금(공실의 최우선변제금 포함)이 계약 후 증가하거나 확인서와 다르게 확인되면 임차인은 계약을 해제할 수 있다.',
        '빌라·다가구는 다른 세입자의 선순위 보증금까지 합쳐 80% 기준을 봅니다.');
    }

    if (v.violation === 'yes') {
      add('violation', '위반건축물 해소 전 잔금 보류·계약 해제',
        '임대인은 건축물대장에 위반건축물로 등재된 상태를 잔금 지급일 전까지 해소(원상복구·시정명령 이행 등)하고, 시정 완료된 건축물대장을 임차인에게 제출한다. 이를 이행하지 못한 경우 임차인은 잔금 지급을 보류하거나 계약을 해제할 수 있으며, 임대인은 계약금과 기지급금 전액을 반환한다.',
        '아파트 외 주택이 위반건축물로 등록되어 있으면 HUG·HF·SGI 보증 가입이 거절됩니다.');
    }

    if (v.tax === 'delinquent') {
      add('tax-delinquent', '체납 세금 완납·완납증명 제출',
        '임대인은 계약 당일까지 국세·지방세 체납액을 전액 완납하고 국세완납증명서와 지방세 납세증명서를 임차인에게 제출한다. 완납하지 못하거나 체납 사실이 확인되면 임차인은 잔금 지급을 보류하고 계약을 해제할 수 있으며, 임대인은 계약금과 기지급금 전액을 즉시 반환한다.',
        '임대인의 세금 체납은 보증심사 거절과 경매 시 배당 순위에서 임차인에게 불리합니다.');
    } else if (v.tax === 'unknown') {
      add('tax-unknown', '임대인 세금 체납 없음 확인·증명 제출',
        '임대인은 본 계약 체결 당일(또는 잔금 지급일 전까지) 국세·지방세 납세증명서와 국세완납증명서를 임차인에게 제시하고, 미납 세금이 없음을 확인한다. 납세증명서를 제출하지 않거나 체납이 확인된 경우 임차인은 계약을 해제하고 계약금과 기지급금 전액을 반환받는다.',
        '임대인의 세금 체납 여부를 아직 확인하지 않았습니다. 계약 전 납세증명서로 확인하세요.');
    } else {
      add('tax-keep', '계약 기간 중 세금 완납 유지',
        '임대인은 본 계약 당시 국세·지방세 체납이 없음을 확인하며, 계약 기간 중 부과되는 세금도 성실히 납부하여 체납으로 인한 압류·공매 등이 발생하지 않도록 한다. 임대인의 체납으로 목적물에 압류가 이루어지면 임차인은 계약을 해제할 수 있다.',
        '계약 후 발생한 체납도 보증금 회수에 영향을 줄 수 있습니다.');
    }

    if (m.jeonseRatio > 80 || m.burdenRatio > 80) {
      add('price-drop', '담보가치 하락 대비·선순위 해소 협조',
        '주택가격 하락 등으로 보증한도가 줄어들거나 보증기관이 선순위 채권의 해소·감액을 요구하는 경우, 임대인은 해당 근저당권의 말소 또는 보증금 감액 등 임차인이 보증에 가입할 수 있도록 필요한 조치에 협조한다. 임대인이 협조하지 않아 보증 가입이 어려워지면 임차인은 계약을 해제할 수 있다.',
        '전세가율 ' + pct1(m.jeonseRatio) + ' · 선순위 포함 부담률 ' + pct1(m.burdenRatio) + '로 80%를 넘습니다.');
    }

    add('law', '관계 법령 준용',
      '이 계약에 정하지 않은 사항은 주택임대차보호법 등 관계 법령과 일반 상관례에 따른다. 임대인과 임차인은 본 특약이 계약서 본문과 같은 효력을 가짐을 확인한다.',
      '계약서 본문과 특약사항의 효력은 같습니다.');

    return list;
  }

  /* ------------------------------------------------------------ 복사 */

  var state = { clauses: [], report: '' };

  function setStatus(msg, isError) {
    var el = $('js-copy-status');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('is-error', !!isError);
  }

  function legacyCopy(txt) {
    var ta = document.createElement('textarea');
    ta.value = txt;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.left = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function copyText(text, okMsg, failMsg) {
    function done(ok) {
      if (ok) setStatus(okMsg);
      else setStatus(failMsg, true);
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function' && window.isSecureContext) {
      navigator.clipboard.writeText(text).then(function () { done(true); }, function () { done(legacyCopy(text)); });
    } else {
      done(legacyCopy(text));
    }
  }

  /* ------------------------------------------------------------ 화면 표시 */

  function chip(text, cls) {
    return make('span', 'mask-chip' + (cls ? ' ' + cls : ''), text);
  }

  function renderKpis(model, light) {
    $('js-ratio').textContent = pct1(model.jeonseRatio);
    $('js-burden').textContent = pct1(model.burdenRatio);

    var ratioBar = $('js-ratio-bar');
    var burdenBar = $('js-burden-bar');
    var lvlClass = light.level === 'danger' ? ' is-danger' : (light.level === 'warn' ? ' is-warn' : '');
    ratioBar.className = 'js-bar-fill' + (model.jeonseRatio > 90 ? ' is-danger' : (model.jeonseRatio > 80 ? ' is-warn' : ''));
    burdenBar.className = 'js-bar-fill' + lvlClass;
    ratioBar.style.width = barWidth(model.jeonseRatio) + '%';
    burdenBar.style.width = barWidth(model.burdenRatio) + '%';

    $('js-ratio-note').textContent = '보증금 ' + won(model.deposit) + ' ÷ 인정 주택가격 ' + won(model.hugPrice) +
      (model.official ? ' (공시가격 ' + won(model.price) + ' × 140%)' : ' (입력 시세)') + ' × 100';
    $('js-burden-note').textContent = '(보증금 ' + won(model.deposit) + ' + 선순위채권 ' + won(model.seniorTotal) +
      ') ÷ 인정 주택가격 ' + won(model.hugPrice) + ' × 100 · 선순위 비율 ' + pct1(model.seniorRatio);

    var box = $('js-light');
    box.setAttribute('data-level', light.level);
    $('js-light-emoji').textContent = light.emoji;
    $('js-light-text').textContent = light.label;
    var desc = {
      safe: '전세가율 80% 이하 · 선순위 포함 부담률 80% 이하 · 하자 없음',
      warn: '80%를 넘었거나 확인하지 못한 항목이 있습니다. 계약 전에 보증기관 사전한도심사와 납세증명서로 확인하세요.',
      danger: '90% 초과 또는 보증 가입이 막히는 사유가 있습니다. 계약을 다시 검토하세요.'
    }[light.level];
    $('js-light-desc').textContent = desc;
    var ul = $('js-light-reasons');
    clearEl(ul);
    light.reasons.forEach(function (r) { ul.appendChild(make('li', null, r)); });
  }

  function renderGuarantees(results) {
    var host = $('js-guarantee-list');
    clearEl(host);
    results.forEach(function (j) {
      var v = verdictOf(j);
      var card = make('article', 'js-guar-card');
      card.setAttribute('data-inst', j.inst);
      card.setAttribute('data-verdict', v);

      var head = make('div', 'js-guar-head');
      head.appendChild(make('h3', null, j.name));
      head.appendChild(make('span', 'js-verdict ' + v, VERDICT_LABEL[v]));
      card.appendChild(head);

      card.appendChild(make('p', 'js-guar-num', j.priceLine));
      card.appendChild(make('p', 'js-guar-limit', j.limitLine));

      var ul = make('ul', 'js-guar-list-ul');
      j.fail.forEach(function (t) { ul.appendChild(make('li', 'is-fail', '✗ ' + t)); });
      j.warn.forEach(function (t) { ul.appendChild(make('li', 'is-warn', '! ' + t)); });
      j.pass.forEach(function (t) { ul.appendChild(make('li', 'is-pass', '✓ ' + t)); });
      card.appendChild(ul);

      var checks = make('div', 'js-guar-checks');
      checks.appendChild(make('strong', null, '직접 확인할 조건'));
      var cul = make('ul');
      j.checks.forEach(function (t) { cul.appendChild(make('li', null, t)); });
      checks.appendChild(cul);
      card.appendChild(checks);

      card.appendChild(make('p', 'js-guar-note', j.note));
      host.appendChild(card);
    });
  }

  function renderClauses(clauses) {
    var host = $('js-clause-list');
    clearEl(host);
    clauses.forEach(function (c, idx) {
      var card = make('div', 'js-clause');
      card.setAttribute('data-key', c.key);
      var head = make('div', 'js-clause-head');
      head.appendChild(make('h4', 'js-clause-title', '제' + (idx + 1) + '조 (' + c.title + ')'));
      var btn = make('button', 'btn ghost tiny js-copy-clause', '문구 복사');
      btn.type = 'button';
      btn.setAttribute('data-index', String(idx));
      head.appendChild(btn);
      card.appendChild(head);
      card.appendChild(make('p', 'js-clause-text', c.text));
      card.appendChild(make('p', 'js-clause-why', c.why));
      host.appendChild(card);
    });
    $('js-clause-count').textContent = String(clauses.length);
  }

  function renderConditionChips(v, m) {
    var host = $('js-clause-chips');
    clearEl(host);
    host.appendChild(chip(HOUSE_LABEL[v.houseType]));
    host.appendChild(chip(BASIS_LABEL[v.priceBasis]));
    host.appendChild(chip(REGION_LABEL[v.region]));
    host.appendChild(chip(v.violation === 'yes' ? '위반건축물 해당' : '위반건축물 없음'));
    host.appendChild(chip(TAX_LABEL[v.tax]));
    if (m.mortgage > 0) host.appendChild(chip('선순위 근저당 ' + won(m.mortgage)));
    if (m.seniorDeposit > 0) host.appendChild(chip('선순위 임차보증금 ' + won(m.seniorDeposit)));
    host.appendChild(chip('전세가율 ' + pct1(m.jeonseRatio)));
    host.appendChild(chip('부담률 ' + pct1(m.burdenRatio)));
  }

  function showEmpty(msg) {
    state.clauses = [];
    state.report = '';
    var r = $('result');
    if (r) r.hidden = true;
    var e = $('empty-msg');
    if (e) { e.textContent = msg; e.hidden = false; }
    document.documentElement.dataset.jeonseState = 'empty';
  }

  function run() {
    var v = readInputs();
    if (v.price <= 0) { showEmpty('주택 시세(또는 공시가격)를 숫자로 입력해 주세요. 예: 320000000 또는 3억 2천만'); return; }
    if (v.deposit <= 0) { showEmpty('전세보증금을 숫자로 입력해 주세요. 예: 230000000'); return; }

    var m = buildModel(v);
    var light = judgeLight(v, m);
    var results = [judgeHug(v, m), judgeHf(v, m), judgeSgi(v, m)];
    var clauses = buildClauses(v, m);

    state.clauses = clauses;
    state.report = [
      '[전세보증금 안전도 점검 결과]',
      '집 유형: ' + HOUSE_LABEL[v.houseType] + ' · 시세 기준: ' + BASIS_LABEL[v.priceBasis] + ' · 지역: ' + REGION_LABEL[v.region],
      '주택 ' + BASIS_LABEL[v.priceBasis] + ' ' + won(v.price) + ' / 보증금 ' + won(v.deposit) + ' / 선순위 근저당 ' + won(v.mortgage) + ' / 선순위 임차보증금 ' + won(v.seniorDeposit),
      '전세가율 ' + pct1(m.jeonseRatio) + ' · 선순위 포함 부담률 ' + pct1(m.burdenRatio),
      '위험 신호등: ' + light.emoji + ' ' + light.label,
      'HUG 전세반환보증: ' + VERDICT_LABEL[verdictOf(results[0])],
      'HF 일반전세지킴보증: ' + VERDICT_LABEL[verdictOf(results[1])],
      'SGI 전세금보장신용보험: ' + VERDICT_LABEL[verdictOf(results[2])],
      '',
      '[상황별 자동 특약 문구 ' + clauses.length + '개]',
      clauses.map(function (c, i) { return '제' + (i + 1) + '조 (' + c.title + ') ' + c.text; }).join('\n\n')
    ].join('\n');

    renderKpis(m, light);
    renderGuarantees(results);
    renderConditionChips(v, m);
    renderClauses(clauses);

    setStatus('');
    $('empty-msg').hidden = true;
    $('result').hidden = false;
    document.documentElement.dataset.jeonseState = 'ok';
  }

  /* ------------------------------------------------------------ 예시 */

  var SAMPLE = {
    houseType: 'apartment',
    priceBasis: 'market',
    region: 'local',
    price: '320000000',
    deposit: '230000000',
    mortgage: '48000000',
    seniorDeposit: '0',
    violation: 'no',
    tax: 'ok'
  };

  function fillSample() {
    function set(id, value) { var el = $(id); if (el) el.value = value; }
    set('js-house-type', SAMPLE.houseType);
    set('js-price-basis', SAMPLE.priceBasis);
    set('js-region', SAMPLE.region);
    set('js-price', SAMPLE.price);
    set('js-deposit', SAMPLE.deposit);
    set('js-mortgage', SAMPLE.mortgage);
    set('js-senior-deposit', SAMPLE.seniorDeposit);
    set('js-violation', SAMPLE.violation);
    set('js-tax', SAMPLE.tax);
  }

  function clearAll() {
    function set(id, value) { var el = $(id); if (el) el.value = value; }
    set('js-price', '');
    set('js-deposit', '');
    set('js-mortgage', '');
    set('js-senior-deposit', '');
    var hm = $('js-mortgage'); if (hm) hm.value = '0';
    var hs = $('js-senior-deposit'); if (hs) hs.value = '0';
    state.clauses = [];
    state.report = '';
    setStatus('');
    $('result').hidden = true;
    $('empty-msg').hidden = true;
    document.documentElement.dataset.jeonseState = 'idle';
    var p = $('js-price');
    if (p) p.focus();
  }

  /* ------------------------------------------------------------ 초기화 */

  function init() {
    if (!$('js-run-btn')) return;
    $('js-run-btn').addEventListener('click', run);
    $('js-sample-btn').addEventListener('click', function () { fillSample(); run(); });
    $('js-clear-btn').addEventListener('click', clearAll);

    var list = $('js-clause-list');
    if (list) {
      list.addEventListener('click', function (ev) {
        var t = ev.target;
        while (t && t !== list && !(t.classList && t.classList.contains('js-copy-clause'))) t = t.parentNode;
        if (!t || t === list) return;
        var idx = parseInt(t.getAttribute('data-index'), 10);
        var c = state.clauses[idx];
        if (!c) return;
        var text = '제' + (idx + 1) + '조 (' + c.title + ') ' + c.text;
        var old = t.textContent;
        copyText(text, '특약 문구를 클립보드에 복사했습니다. 계약서 특약사항란에 붙여넣고 금액·날짜를 확인하세요.',
          '복사하지 못했습니다. 문구를 길게 눌러 직접 복사해 주세요.');
        t.textContent = '복사됨 ✓';
        window.setTimeout(function () { t.textContent = old; }, 1600);
      });
    }

    var copyAll = $('js-copy-all-btn');
    if (copyAll) {
      copyAll.addEventListener('click', function () {
        if (!state.report) { setStatus('먼저 안전도 점검을 실행해 주세요.', true); return; }
        copyText(state.report, '점검 결과와 특약 문구를 클립보드에 복사했습니다.',
          '복사하지 못했습니다. 결과를 길게 눌러 직접 복사해 주세요.');
      });
    }

    document.documentElement.dataset.jeonseState = 'idle';
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
