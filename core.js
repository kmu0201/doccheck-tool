/* 모두닷 계약·서류 점검 — 규칙 기반 점검 엔진 (100% 브라우저 로컬)
 *
 *  - 모든 검사는 브라우저 안에서만 실행됩니다. 네트워크 요청·저장소 접근·eval 없음.
 *  - 템플릿(templates/*.js)의 required_items(필수 항목)·risk_patterns(위험 문구)·ignorable(오탐 예외)을
 *    이용해 붙여넣은 텍스트에서 일치 위치를 찾고, 등기부등본은 표제부·갑구·을구 구조를 따로 분석합니다.
 *  - 누락은 "이 텍스트에서 찾지 못했다"는 뜻으로만 표시합니다(실제로 없다고 단정하지 않음).
 */
(function (global) {
  'use strict';

  var MAX_MATCHES = 4000;

  /* ------------------------------------------------------------ 공통 유틸 */

  function normalizeText(s) {
    return String(s == null ? '' : s)
      .replace(/\r\n?/g, '\n')
      .replace(/\u00a0/g, ' ')
      .replace(/[\u200b-\u200d\ufeff]/g, '');
  }

  function trim(v) { return String(v == null ? '' : v).trim(); }

  function escapeRegexChar(c) {
    return c.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  /* 키워드를 "글자 사이 공백 허용" 정규식 소스로 바꿉니다. 예: '확정일자' → '확\s*정\s*일\s*자' */
  function kwToRegexSource(kw) {
    var chars = Array.from(String(kw));
    return chars.map(function (c) {
      if (/\s/.test(c)) return '\\s*';
      return escapeRegexChar(c);
    }).join('\\s*');
  }

  function findAll(text, source) {
    var out = [];
    var re;
    try { re = new RegExp(source, 'g'); } catch (e) { return out; }
    var m, guard = 0;
    while ((m = re.exec(text)) !== null && guard++ < MAX_MATCHES) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      out.push({ start: m.index, end: m.index + m[0].length, text: m[0] });
    }
    return out;
  }

  function overlaps(a, b) { return a.start < b.end && b.start < a.end; }

  function overlapsAny(m, ranges) {
    for (var i = 0; i < ranges.length; i++) {
      if (overlaps(m, ranges[i])) return true;
    }
    return false;
  }

  function dedupeMatches(matches) {
    matches.sort(function (a, b) { return a.start - b.start || (b.end - b.start) - (a.end - a.start); });
    var out = [];
    matches.forEach(function (m) {
      if (out.length && m.start < out[out.length - 1].end) return;
      out.push(m);
    });
    return out;
  }

  function parseWon(v) {
    if (typeof v === 'number') return isFinite(v) && v > 0 ? Math.floor(v) : 0;
    var s = String(v == null ? '' : v).replace(/[,\s원₩]/g, '');
    if (!s) return 0;
    var n = Number(s);
    return isFinite(n) && n > 0 ? Math.floor(n) : 0;
  }

  function formatWon(n) {
    var num = Number(n);
    if (!isFinite(num)) return '-';
    var neg = num < 0;
    num = Math.abs(Math.round(num));
    var s = String(num).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + s + '원';
  }

  function formatPct(p) {
    if (p == null || !isFinite(p)) return '-';
    var rounded = Math.round(p * 10) / 10;
    return rounded.toFixed(rounded % 1 === 0 ? 0 : 1) + '%';
  }

  /* ------------------------------------------------------------ 템플릿 점검 */

  function patternsOf(obj) {
    var list = [];
    if (obj && obj.res) list = list.concat(obj.res);
    if (obj && obj.kws) {
      obj.kws.forEach(function (k) { list.push(kwToRegexSource(k)); });
    }
    return list;
  }

  function buildIgnorable(template, text) {
    var ranges = [];
    (template.ignorable || []).forEach(function (ig) {
      var src = typeof ig === 'string' ? ig : (ig && ig.re);
      if (!src) return;
      findAll(text, src).forEach(function (m) {
        ranges.push({ start: m.start, end: m.end, reason: (ig && ig.reason) || '' });
      });
    });
    return ranges;
  }

  function evalRequired(template, text) {
    return (template.required_items || []).map(function (item) {
      var patterns = patternsOf(item);
      var matches = [];
      patterns.forEach(function (src) {
        matches = matches.concat(findAll(text, src));
      });
      matches = dedupeMatches(matches);
      return {
        id: item.id,
        label: item.label,
        severity: item.severity || '필수',
        why: item.why || '',
        law: item.law || '',
        source: item.source || '',
        check: item.check || '',
        parser: item.parser || null,
        status: matches.length ? 'found' : 'missing',
        matches: matches
      };
    });
  }

  function evalRisks(template, text, ignorableRanges) {
    var out = [];
    (template.risk_patterns || []).forEach(function (rp) {
      var patterns = patternsOf(rp);
      var matches = [];
      patterns.forEach(function (src) {
        findAll(text, src).forEach(function (m) {
          if (!overlapsAny(m, ignorableRanges)) matches.push(m);
        });
      });
      matches = dedupeMatches(matches);
      if (!matches.length) return;
      out.push({
        id: rp.id,
        label: rp.label,
        severity: rp.severity || '중간',
        why: rp.why || '',
        law: rp.law || '',
        source: rp.source || '',
        check: rp.check || '',
        matches: matches,
        details: []
      });
    });
    return out;
  }

  /* ------------------------------------------------------------ 등기부등본 파서 */

  var SECTION_RE = /(?:【|\[|［|<)?\s*(표\s*제\s*부|갑\s*구|을\s*구)\s*(?:】|\]|］|>)?/g;

  var SECTION_KIND = { '표제부': 'title', '갑구': 'gap', '을구': 'eul' };

  function findSectionMarkers(text) {
    var markers = [];
    var m;
    SECTION_RE.lastIndex = 0;
    while ((m = SECTION_RE.exec(text)) !== null) {
      var name = m[1].replace(/\s+/g, '');
      var bracketed = /^[【\[［<]/.test(m[0]);
      var prevChar = m.index > 0 ? text[m.index - 1] : '\n';
      var atLineStart = prevChar === '\n';
      var after = text.slice(m.index + m[0].length, m.index + m[0].length + 24);
      var nextChar = text[m.index + m[0].length] || '';
      // 괄호로 감싸지 않은 낱말은 줄 첫머리이거나 바로 뒤에 '(소유권…' 같은 제목이 올 때만 구분 제목으로 봅니다.
      var headingAfter = /^\s*[\(（\[]/.test(after) || /^\s*(?:1동의|전유부분|소유권|토지의|건물의|대지권)/.test(after);
      var standalone = m[0].trim() === name;
      if (!bracketed && !atLineStart) continue;
      if (standalone && !atLineStart && !headingAfter) continue;
      if (nextChar && /[가-힣]/.test(nextChar) && /[가-힣]/.test(name.slice(-1)) && !headingAfter) {
        // "갑구에" 처럼 조사가 붙은 낱말은 제외
        continue;
      }
      markers.push({ kind: SECTION_KIND[name], name: name, start: m.index, end: m.index + m[0].length });
    }
    return markers;
  }

  function buildSections(text, markers) {
    if (!markers.length) return null;
    var sections = { title: [], gap: [], eul: [] };
    for (var i = 0; i < markers.length; i++) {
      var start = markers[i].end;
      var end = (i + 1 < markers.length) ? markers[i + 1].start : text.length;
      sections[markers[i].kind].push({ start: start, end: end, markerStart: markers[i].start });
    }
    return sections;
  }

  /* 등기목적 어휘 — 글자 사이 공백을 허용하고, 긴 어휘를 먼저 시도합니다. */
  var PURPOSE_WORDS = [
    '소유권이전청구권가등기', '소유권이전청구권가압류',
    '임의경매개시결정', '강제경매개시결정', '경매개시결정',
    '소유권보존', '소유권이전', '신탁소유권이전', '소유권신탁',
    '처분금지가처분', '가압류', '압류', '가처분', '가등기', '예고등기',
    '근저당권설정', '근저당권이전', '근저당권변경', '근저당권일부이전', '근저당권말소',
    '저당권설정', '저당권이전', '저당권변경', '저당권말소',
    '전세권설정', '전세권이전', '전세권변경', '전세권말소',
    '지상권설정', '지역권설정', '임차권설정', '임차권등기', '임차권이전',
    '소유권이전청구권양도'
  ].sort(function (a, b) { return b.length - a.length; });

  var PURPOSE_PATTERN = PURPOSE_WORDS.map(kwToRegexSource).join('|');

  function normalizePurposeKey(s) { return String(s || '').replace(/\s+/g, ''); }

  function classifyPurpose(key) {
    var cats = [];
    if (key.indexOf('가압류') >= 0) cats.push('provisional_seizure');
    else if (key.indexOf('압류') >= 0) cats.push('seizure');
    if (key.indexOf('경매개시결정') >= 0) cats.push('auction');
    if (key.indexOf('가처분') >= 0) cats.push('disposition_injunction');
    if (key.indexOf('소유권이전청구권') >= 0 && key.indexOf('가등기') >= 0) cats.push('provisional_registration');
    else if (key.indexOf('예고등기') >= 0) cats.push('warning_registration');
    if (key.indexOf('신탁') >= 0) cats.push('trust');
    if (key.indexOf('임차권등기') >= 0) cats.push('lease_registration');
    if (key.indexOf('전세권설정') >= 0) cats.push('jeonse_right');
    if (key.indexOf('근저당권설정') === 0 || key.indexOf('저당권설정') === 0) cats.push('mortgage');
    if (key.indexOf('근저당권이전') >= 0 || key.indexOf('저당권이전') >= 0 ||
        key.indexOf('근저당권변경') >= 0 || key.indexOf('저당권변경') >= 0 ||
        key.indexOf('근저당권일부이전') >= 0) cats.push('mortgage_change');
    if (key.indexOf('지상권설정') >= 0 || key.indexOf('지역권설정') >= 0 || key.indexOf('임차권설정') >= 0) cats.push('other_right');
    return cats;
  }

  function isOwnershipPurpose(key) {
    if (key.indexOf('가등기') >= 0 || key.indexOf('가압류') >= 0 || key.indexOf('청구권') >= 0) return false;
    if (key.indexOf('소유권보존') >= 0 || key.indexOf('소유권이전') >= 0 || key.indexOf('신탁소유권이전') >= 0) return true;
    return false;
  }

  function findEntriesInRange(text, rangeStart, rangeEnd, sectionKind, sectionIndex) {
    var slice = text.slice(rangeStart, rangeEnd);
    var re = new RegExp(PURPOSE_PATTERN, 'g');
    var occs = [];
    var m, guard = 0;
    while ((m = re.exec(slice)) !== null && guard++ < MAX_MATCHES) {
      if (m[0].length === 0) { re.lastIndex++; continue; }
      occs.push({ s: m.index, e: m.index + m[0].length, key: normalizePurposeKey(m[0]) });
      re.lastIndex = m.index + m[0].length;
    }
    var entries = [];
    var seen = {};
    occs.forEach(function (occ) {
      var beforeStart = Math.max(0, occ.s - 32);
      var before = slice.slice(beforeStart, occ.s);
      var after = slice.slice(occ.e, occ.e + 16);

      // "1번근저당권설정등기말소" 처럼 앞에 'N번'이 붙은 말소 기록
      var ref = null;
      var beforeForRank = before;
      var rm = /(\d{1,3})\s*번[\s]*$/.exec(before);
      if (rm) {
        ref = rm[1];
        beforeForRank = before.slice(0, rm.index);
      }
      // 말소 기록은 목적 뒤에 '말소'가 붙습니다(예: 근저당권설정등기말소).
      var canceledSuffix = /^\s*(?:등기)?\s*말소/.test(after) || /^말소/.test(after);
      var pKey = occ.key;
      var canceled = canceledSuffix || pKey.indexOf('말소') >= 0;

      var rankM = /(?:^|[^\d,])(\d{1,3}(?:-\d{1,2})?)\s*$/.exec(beforeForRank);
      if (!rankM) {
        // 앞에 순위번호가 없으면 순위번호 없는 언급(표제부 설명 등)으로 보고 건너뜁니다.
        return;
      }
      var rankToken = rankM[1];
      var rankPos = beforeForRank.lastIndexOf(rankToken);
      var entryStart = rangeStart + beforeStart + rankPos;
      var key = sectionKind + '#' + (rankToken || '') + '#' + entryStart;
      if (seen[key]) return;
      seen[key] = true;

      entries.push({
        section: sectionKind,
        sectionIndex: sectionIndex,
        rank: rankToken,
        purpose: occ.key + (canceledSuffix ? '(말소)' : ''),
        purposeKey: occ.key,
        canceled: canceled,
        refRank: ref,
        start: entryStart,
        purposeEnd: rangeStart + occ.e,
        categories: classifyPurpose(occ.key),
        ownership: isOwnershipPurpose(occ.key)
      });
    });
    entries.sort(function (a, b) { return a.start - b.start; });
    return entries;
  }

  function parseEntryFields(text, entry, blockEnd) {
    var block = text.slice(entry.start, blockEnd);
    entry.end = blockEnd;
    entry.raw = block;

    var rec = /(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일\s*제?\s*(\d+)\s*호/.exec(block);
    entry.received = rec ? (rec[1] + '년 ' + rec[2] + '월 ' + rec[3] + '일 제' + rec[4] + '호') : null;

    var amt = /채권\s*최고\s*액[\s\S]{0,40}?([0-9][0-9,]{2,})\s*원/.exec(block);
    entry.maxClaim = amt ? parseWon(amt[1]) : null;

    var jeon = /전세\s*금[\s\S]{0,30}?([0-9][0-9,]{2,})\s*원/.exec(block);
    entry.jeonseAmount = jeon ? parseWon(jeon[1]) : null;

    var debtor = /채무자\s*([^\s,]{2,20})/.exec(block);
    entry.debtor = debtor ? debtor[1] : null;

    var creditor = /(?:근저당권자|저당권자|채권자|전세권자)\s*([^\s,]{2,20})/.exec(block);
    entry.creditor = creditor ? creditor[1] : null;

    // 소유자(여러 명일 수 있음)
    var owners = [];
    var ore = /소유자\s*([^\s,(]{2,20})/g;
    var om, oguard = 0;
    while ((om = ore.exec(block)) !== null && oguard++ < 20) {
      var nm = om[1].replace(/[().]/g, '');
      if (nm && owners.indexOf(nm) < 0) owners.push(nm);
    }
    entry.owners = owners;

    var share = /지분\s*(\d+\s*분의\s*\d+|\d+(?:\.\d+)?\s*%)/.exec(block);
    entry.share = share ? share[1].replace(/\s+/g, ' ') : null;

    var txv = /거래\s*가액\s*금?\s*([0-9][0-9,]{2,})\s*원/.exec(block);
    entry.transactionValue = txv ? parseWon(txv[1]) : null;

    return entry;
  }

  function parseRegistry(rawText) {
    var text = normalizeText(rawText);
    var markers = findSectionMarkers(text);
    var sections = buildSections(text, markers);
    var entries = [];
    var grep = { title: false, gap: false, eul: false };
    var notes = [];

    if (sections) {
      ['title', 'gap', 'eul'].forEach(function (k) { grep[k] = sections[k].length > 0; });
      ['gap', 'eul', 'title'].forEach(function (kind) {
        sections[kind].forEach(function (seg, idx) {
          var found = findEntriesInRange(text, seg.start, seg.end, kind, idx);
          found.forEach(function (e) { entries.push(e); });
        });
      });
    } else {
      // 구분 제목을 찾지 못하면 전체 텍스트에서 한 번에 찾아봅니다.
      var foundAll = findEntriesInRange(text, 0, text.length, 'any', 0);
      foundAll.forEach(function (e) { entries.push(e); });
      if (foundAll.length) {
        notes.push('표제부·갑구·을구 구분 제목을 찾지 못해 전체 텍스트에서 등기 기록을 찾았습니다. 구분이 맞는지 직접 확인하세요.');
      }
    }

    entries.sort(function (a, b) { return a.start - b.start; });

    // 각 기록의 끝을 다음 기록 시작으로 잡고 필드를 읽습니다.
    for (var i = 0; i < entries.length; i++) {
      var next = (i + 1 < entries.length) ? entries[i + 1].start : text.length;
      parseEntryFields(text, entries[i], next);
    }

    // 말소 기록이 가리키는 순위번호의 기록을 말소 처리
    var bySectionRank = {};
    entries.forEach(function (e) {
      if (e.section === 'title') return;
      var key = e.section + '#' + e.rank;
      if (!bySectionRank[key]) bySectionRank[key] = [];
      bySectionRank[key].push(e);
    });
    entries.forEach(function (e) {
      if (!e.canceled) return;
      var ref = e.refRank;
      if (!ref && /말소/.test(e.raw || '')) {
        var rm = /(\d{1,3})\s*번/.exec(e.raw || '');
        if (rm) ref = rm[1];
      }
      if (!ref) return;
      var targets = bySectionRank[(e.section === 'any' ? 'gap' : e.section) + '#' + ref] ||
                    bySectionRank['gap#' + ref] || bySectionRank['eul#' + ref] || [];
      targets.forEach(function (t) {
        if (t.canceled) return;
        if (t.start < e.start) { t.canceled = true; t.canceledByRank = e.rank; }
      });
    });

    var active = entries.filter(function (e) { return !e.canceled; });
    var canceled = entries.filter(function (e) { return e.canceled; });

    // 현재 소유자: 유효한 소유권 변동 기록 중 마지막 것
    var ownershipEntries = active.filter(function (e) { return e.ownership; });
    var ownerEntry = ownershipEntries.length ? ownershipEntries[ownershipEntries.length - 1] : null;
    var owner = null;
    if (ownerEntry && ownerEntry.owners && ownerEntry.owners.length) {
      owner = {
        names: ownerEntry.owners.slice(),
        name: ownerEntry.owners[0],
        entryRank: ownerEntry.rank,
        share: ownerEntry.share,
        masked: ownerEntry.owners.some(function (n) { return n.indexOf('*') >= 0; }),
        start: ownerEntry.start,
        end: ownerEntry.end,
        raw: ownerEntry.raw
      };
    }

    // 근저당권·전세권 합계(유효한 설정 기록만)
    var mortgages = [];
    var jeonseRights = [];
    var mortgageTotal = 0;
    var jeonseRightTotal = 0;
    var transactionValue = null;
    active.forEach(function (e) {
      if (e.categories.indexOf('mortgage') >= 0) {
        mortgages.push(e);
        if (e.maxClaim) mortgageTotal += e.maxClaim;
      }
      if (e.categories.indexOf('jeonse_right') >= 0) {
        jeonseRights.push(e);
        if (e.jeonseAmount) jeonseRightTotal += e.jeonseAmount;
      }
      if (e.transactionValue && !transactionValue) transactionValue = e.transactionValue;
    });

    return {
      isRegistry: !!(sections || entries.length || /등기부|등기사항|갑구|을구|표제부/.test(text)),
      sectionsFound: grep,
      hasMarkers: !!sections,
      entries: entries,
      active: active,
      canceled: canceled,
      owner: owner,
      ownershipEntries: ownershipEntries,
      mortgages: mortgages,
      jeonseRights: jeonseRights,
      mortgageTotal: mortgageTotal,
      jeonseRightTotal: jeonseRightTotal,
      transactionValue: transactionValue,
      notes: notes,
      text: text
    };
  }

  /* 이름 대조용 정규화 — 공백·법인 표기 제거 */
  function normalizeName(s) {
    return String(s || '')
      .replace(/\s+/g, '')
      .replace(/주식회사|유한회사|재단법인|사단법인|\(주\)|\(유\)|\(재\)|\(사\)|㈜|㈲/g, '')
      .toLowerCase();
  }

  function compareOwnerLandlord(owner, landlordInput) {
    var input = trim(landlordInput);
    if (!input || !owner) return { checked: false, matched: null, masked: owner ? owner.masked : false };
    if (owner.masked) {
      // 가려진 글자(*)는 아무 글자와나 맞는 것으로 보되, 가려지지 않은 글자가 다르면 불일치
      var pat = normalizeName(owner.name).split('').map(function (ch) {
        return ch === '*' ? '.' : escapeRegexChar(ch);
      }).join('');
      var re = new RegExp('^' + pat + '$');
      var candidate = normalizeName(input);
      if (candidate.length !== normalizeName(owner.name).length) {
        return { checked: true, matched: false, masked: true };
      }
      return { checked: true, matched: re.test(candidate), masked: true };
    }
    return { checked: true, matched: normalizeName(owner.name) === normalizeName(input), masked: false };
  }

  /* ------------------------------------------------------------ 등기부 카테고리 정의 */

  var REGISTRY_CATEGORY_META = {
    seizure: {
      label: '압류', severity: '높음',
      why: '압류는 집을 처분하거나 경매로 넘어가게 할 수 있는 처분 제한 등기입니다. 경매 시 내 보증금보다 먼저 배당받는 채권이 생길 수 있습니다.',
      check: '압류의 채권자·청구금액·진행 상황을 확인하고, 해제(말소)되기 전에는 계약금을 넣지 마세요.'
    },
    provisional_seizure: {
      label: '가압류', severity: '높음',
      why: '가압류는 채권자가 집에 대해 보전처분을 받은 것입니다. 소송 결과에 따라 경매로 이어질 수 있습니다.',
      check: '가압류 채권자·청구금액과 사건 진행 상황을 확인하세요.'
    },
    auction: {
      label: '경매개시결정', severity: '높음',
      why: '경매개시결정이 등기되면 이미 경매 절차가 시작된 집입니다. 임차인의 보증금은 배당 순위에 따라 회수하지 못할 수 있습니다.',
      check: '법원 경매 사건번호와 매각 기일을 확인하세요. 진행 중인 경매 물건은 보증금 회수 위험이 큽니다.'
    },
    disposition_injunction: {
      label: '처분금지가처분', severity: '높음',
      why: '소유권이나 처분 권한에 다툼이 있어 법원이 처분을 금지한 상태입니다. 계약 자체가 무효·취소될 위험이 있습니다.',
      check: '가처분 채권자와 본안 소송 내용을 확인하세요.'
    },
    provisional_registration: {
      label: '가등기(소유권이전청구권)', severity: '높음',
      why: '가등기가 있으면 채권자가 본등기를 하여 소유권을 가져갈 수 있습니다. 내 임대차가 소유권 변동 뒤에도 유지되는지 따져야 합니다.',
      check: '가등기 권리자·순위·본등기 가능성을 확인하고, 계약 전 전문가 상담을 권합니다.'
    },
    warning_registration: {
      label: '예고등기', severity: '높음',
      why: '등기 원인 무효·취소 소송이 제기되어 승소하면 소유권이 바뀔 수 있다는 예고가 등기된 상태입니다.',
      check: '소송 내용과 진행 상황을 확인하세요.'
    },
    trust: {
      label: '신탁 등기', severity: '높음',
      why: '소유권이 신탁회사에 넘어가 있습니다. 신탁회사의 동의 없이 임대차계약을 체결하면 효력이 다툼의 대상이 될 수 있습니다.',
      check: '신탁회사의 임대차 동의서·확인서가 있는지, 임대인이 수탁자인지 위탁자인지 확인하세요.'
    },
    lease_registration: {
      label: '임차권등기', severity: '중간',
      why: '이전 임차인이 보증금을 돌려받지 못해 임차권등기를 해 둔 집입니다. 보증금 반환이 늦어지고 있다는 신호입니다.',
      check: '임차권등기의 내용과 종료(말소) 여부를 확인하세요.'
    },
    jeonse_right: {
      label: '전세권 설정', severity: '중간',
      why: '전세권이 등기되어 있으면 전세권자가 내 보증금보다 먼저 전세금을 돌려받을 수 있습니다.',
      check: '전세권의 전세금·존속기간·권리자를 확인하고, 말소 또는 승계 여부를 임대인에게 확인하세요.'
    },
    mortgage: {
      label: '근저당권(채권최고액)', severity: '중간',
      why: '근저당권은 경매 시 채권최고액 한도에서 내 보증금보다 먼저 배당받는 권리입니다. 채권최고액은 실제 빚이 아니며 실제 잔액은 등기부로 알 수 없습니다.',
      check: '실제 대출 잔액·이자를 임대인에게 확인하고, 채권최고액 합계와 내 보증금을 더해 집값 대비 비중을 따져 보세요.'
    },
    mortgage_change: {
      label: '근저당권 이전·변경', severity: '낮음',
      why: '근저당권의 권리자나 내용이 바뀐 기록입니다. 채권최고액이 늘어났는지 확인이 필요합니다.',
      check: '변경된 채권최고액과 권리자를 확인하세요.'
    },
    other_right: {
      label: '지상권·지역권·임차권 설정', severity: '낮음',
      why: '소유권 외의 다른 권리가 설정되어 있습니다.',
      check: '권리 내용과 존속기간을 확인하세요.'
    }
  };

  function entryDetail(e) {
    var parts = [];
    parts.push((e.rank ? e.rank + '번 ' : '') + e.purpose);
    if (e.maxClaim) parts.push('채권최고액 ' + formatWon(e.maxClaim));
    if (e.jeonseAmount) parts.push('전세금 ' + formatWon(e.jeonseAmount));
    if (e.debtor) parts.push('채무자 ' + e.debtor);
    if (e.creditor) parts.push('권리자 ' + e.creditor);
    if (e.owners && e.owners.length) parts.push('소유자 ' + e.owners.join(', '));
    if (e.received) parts.push(e.received);
    return parts.join(' · ');
  }

  /* ------------------------------------------------------------ 통합 분석 */

  function analyze(template, rawText, inputs, options) {
    var text = normalizeText(rawText);
    var empty = trim(text).length === 0;
    var inputsObj = inputs || {};
    var ignorableRanges = buildIgnorable(template, text);

    var items = evalRequired(template, text);
    var risks = evalRisks(template, text, ignorableRanges);
    var registry = null;
    var extraChecks = [];
    var notes = [];

    if (template.engine === 'registry') {
      registry = parseRegistry(text);
      notes = notes.concat(registry.notes);
      registry.mortgageTotal = registry.mortgageTotal || 0;
      registry.jeonseRightTotal = registry.jeonseRightTotal || 0;
      registry.ratio = null;
      registry.landlord = { input: trim(inputsObj.landlord), checked: false, matched: null, masked: false, ownerName: registry.owner ? registry.owner.name : null };

      // 1) 소유자–임대인 대조
      var cmp = compareOwnerLandlord(registry.owner, inputsObj.landlord);
      registry.landlord.checked = cmp.checked;
      registry.landlord.matched = cmp.matched;
      registry.landlord.masked = cmp.masked;
      if (cmp.checked && cmp.matched === false) {
        risks.push({
          id: 'landlord_mismatch',
          label: cmp.masked ? '소유자 이름 일부 가림 — 임대인과 정확히 대조 필요' : '소유자·임대인 불일치',
          severity: cmp.masked ? '중간' : '높음',
          why: cmp.masked
            ? '등기부 소유자 이름이 일부 가려져 있어 입력한 임대인 이름과 정확히 같은지 확인할 수 없습니다. 가려지지 않은 글자도 다른 부분이 있습니다.'
            : '등기부등본 갑구의 현재 소유자와 입력한 임대인 이름이 다릅니다. 소유자가 아닌 사람과 계약하면 보증금을 지키기 어렵습니다.',
          law: '주택임대차보호법 제3조 · 부동산등기법 제15조',
          source: 'https://www.easylaw.go.kr/CSA/template/hwp/csm/649/3-1-2-15/parsed/content.view.html',
          check: '계약서의 임대인 성명·주민등록번호·주소가 등기부 소유자와 같은지 확인하고, 다르면 위임장·인감증명서 또는 신탁회사의 동의서를 받으세요.',
          matches: registry.owner ? [{ start: registry.owner.start, end: Math.min(registry.owner.end, registry.owner.start + 240), text: (registry.owner.raw || '').slice(0, 240) }] : [],
          details: []
        });
      }
      if (cmp.checked && cmp.matched === true && cmp.masked) {
        extraChecks.push({
          id: 'owner_masked', label: '소유자 이름 일부 가림 확인', severity: '확인',
          why: '등기부 소유자 이름이 일부 가려져 있습니다(주민등록번호 일부 가림과 함께 표시되는 경우가 많습니다).',
          check: '계약서의 임대인 인적사항(성명 전부·주민등록번호·주소)이 등기부 소유자와 같은 사람인지 신분증으로 확인하세요.',
          matches: []
        });
      }

      // 2) 공유 지분
      if (registry.owner && (registry.owner.names.length > 1 || registry.owner.share)) {
        extraChecks.push({
          id: 'joint_owner', label: '공유 소유자(지분) 확인', severity: '확인',
          why: '소유자가 1명이 아니거나 지분이 적혀 있습니다(지분: ' + (registry.owner.share || '표시됨') + '). 공유자인 경우 다른 공유자의 동의가 있어야 임대차가 안정적입니다.',
          check: '다른 공유자의 위임·동의가 있는지, 지분 비율이 계약 내용과 맞는지 확인하세요.',
          matches: registry.owner.end > registry.owner.start ? [{ start: registry.owner.start, end: Math.min(registry.owner.end, registry.owner.start + 240), text: (registry.owner.raw || '').slice(0, 240) }] : []
        });
      }

      // 3) 유효한 위험 등기(카테고리별 묶음)
      var byCat = {};
      registry.active.forEach(function (e) {
        e.categories.forEach(function (cat) {
          if (!REGISTRY_CATEGORY_META[cat]) return;
          if (!byCat[cat]) byCat[cat] = [];
          byCat[cat].push(e);
        });
      });
      Object.keys(byCat).forEach(function (cat) {
        var meta = REGISTRY_CATEGORY_META[cat];
        var list = byCat[cat];
        var matches = list.map(function (e) { return { start: e.start, end: e.end, text: (e.raw || '').slice(0, 300) }; });
        var details = list.map(function (e) { return entryDetail(e); });
        risks.push({
          id: cat, label: meta.label, severity: meta.severity, why: meta.why, check: meta.check,
          law: cat === 'mortgage' || cat === 'jeonse_right' ? '민법 제357조·제303조 · 부동산등기법 제75조·제72조' : '부동산등기법 제14조·제15조',
          source: 'https://www.khug.or.kr/jeonse/web/s03/s030105.jsp',
          matches: matches, details: details
        });
      });

      // 4) 선순위 비율 계산
      var deposit = parseWon(inputsObj.deposit);
      var seniorInput = parseWon(inputsObj.senior_deposit);
      var seniorTotal = registry.mortgageTotal + registry.jeonseRightTotal + seniorInput;
      if (deposit > 0) {
        registry.ratio = {
          deposit: deposit,
          seniorDeposit: seniorInput,
          mortgageTotal: registry.mortgageTotal,
          jeonseRightTotal: registry.jeonseRightTotal,
          seniorTotal: seniorTotal,
          depositToSeniorPct: seniorTotal > 0 ? (deposit / seniorTotal) * 100 : null,
          seniorToDepositPct: (seniorTotal / deposit) * 100
        };
      }
      registry.seniorTotal = seniorTotal;
      registry.inputs = { deposit: deposit, seniorDeposit: seniorInput };

      // 5) 파서가 정한 필수 항목 상태 반영
      items.forEach(function (it) {
        if (!it.parser) return;
        var matches = [];
        var ok = false;
        if (it.parser === 'sections') {
          ok = !!(registry.sectionsFound.gap && registry.sectionsFound.eul);
          matches = findAll(text, '갑\\s*구').concat(findAll(text, '을\\s*구'));
        } else if (it.parser === 'title') {
          ok = !!(registry.sectionsFound.title || (registry.entries.length && registry.hasMarkers === false));
          matches = findAll(text, '표\\s*제\\s*부');
        } else if (it.parser === 'owner') {
          ok = !!registry.owner;
          if (registry.owner) matches = [{ start: registry.owner.start, end: Math.min(registry.owner.end, registry.owner.start + 240), text: (registry.owner.raw || '').slice(0, 240) }];
        } else if (it.parser === 'ownership_history') {
          ok = registry.ownershipEntries.length > 0;
          matches = registry.ownershipEntries.slice(-3).map(function (e) {
            return { start: e.start, end: Math.min(e.end, e.start + 200), text: (e.raw || '').slice(0, 200) };
          });
        } else if (it.parser === 'eulgu') {
          ok = !!registry.sectionsFound.eul;
          var eulHits = findAll(text, '을\\s*구');
          if (eulHits.length) matches = [eulHits[eulHits.length - 1]];
        }
        it.status = ok ? 'found' : 'missing';
        it.matches = ok ? matches : [];
      });
    }

    var summary = {
      essentialMissing: items.filter(function (it) { return it.severity === '필수' && it.status === 'missing'; }).length,
      recommendedMissing: items.filter(function (it) { return it.severity === '권장' && it.status === 'missing'; }).length,
      found: items.filter(function (it) { return it.status === 'found'; }).length,
      riskCount: risks.length,
      checkCount: items.filter(function (it) { return it.severity !== '필수' && it.status === 'missing'; }).length + extraChecks.length
    };

    return {
      templateId: template.id,
      empty: empty,
      summary: summary,
      items: items,
      risks: risks,
      extraChecks: extraChecks,
      registry: registry,
      notes: notes
    };
  }

  global.DocCheckCore = {
    normalizeText: normalizeText,
    kwToRegexSource: kwToRegexSource,
    findAll: findAll,
    parseWon: parseWon,
    formatWon: formatWon,
    formatPct: formatPct,
    normalizeName: normalizeName,
    compareOwnerLandlord: compareOwnerLandlord,
    classifyPurpose: classifyPurpose,
    parseRegistry: parseRegistry,
    analyze: analyze,
    REGISTRY_CATEGORY_META: REGISTRY_CATEGORY_META
  };
})(typeof window !== 'undefined' ? window : this);
