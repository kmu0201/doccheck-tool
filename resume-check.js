/* 모두닷 계약·서류 점검 — 이력서·자소서 실수 & 민감정보 검사기
 *
 *  - 입력: 이력서/경력기술서/자소서 텍스트(붙여넣기 또는 .txt·.md 업로드), 지원 회사명(선택), 이전 회사명 목록(선택)
 *  - 점검: ① 이전 회사명 잔존 / 지원 회사명 불일치(다른 회사명 혼입)
 *          ② 사내 IP(10.x·172.16~31.x·192.168.x) · 내부 도메인/URL · 주민등록번호 · 계좌번호 · 연락처 노출
 *          ③ 반복 단어 · 공백/문장부호 실수 · 글자수(공백 포함/제외)
 *  - 100% 브라우저 처리. 입력한 텍스트는 어떤 서버로도 전송·저장하지 않습니다.
 *  - DOM 은 createElement + textContent 로만 만듭니다(HTML 문자열 주입 없음).
 */
(function () {
  'use strict';

  var MAX_LEN = 200000;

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

  function isDigit(ch) { return ch >= '0' && ch <= '9'; }

  /* ------------------------------------------------------------ 민감정보 패턴 */

  var RRN_RE = /\d{6}\s?[-–]\s?[1-8]\d{6}|\d{6}\s[1-8]\d{6}/g;
  var EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
  var IP_RE = /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/g;
  var URL_RE = /\b(?:https?|ftp|file|smb):\/\/[^\s<>"'()\[\]{}]+/gi;
  var UNC_RE = /\\\\[A-Za-z0-9._-]+\\[^\s<>"']+/g;
  var BARE_HOST_TLD_RE = /\b(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+(?:local|internal|corp|lan|intra|localdomain|home\.arpa)\b/gi;
  var BARE_DOMAIN_RE = /\b(?:[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\.)+(?:co\.kr|com|net|org|kr|io)\b/gi;
  var PHONE_RES = [
    /01[016789][-.\s]?\d{3,4}[-.\s]\d{4}/g,
    /0(?:2|[3-9]\d)[-.\s)]\d{3,4}[-.\s]\d{4}/g,
    /1[5-9]\d{2}-\d{4}/g
  ];
  var ACCOUNT_RE = /\d{2,7}(?:-\d{2,7}){2,3}/g;

  var INTERNAL_KEYWORDS = [
    'intranet', 'erp', 'groupware', 'sso', 'vpn', 'oa', 'mes', 'crm', 'scm',
    'wiki', 'portal', 'confluence', 'jira', 'jenkins', 'gitlab', 'nexus',
    'fileserver', 'nas', 'smb', 'gw', 'webhard', 'bpm'
  ];

  var TYPE_LABEL = {
    rrn: '주민등록번호',
    ip: '사내 IP',
    url: '내부 도메인·URL',
    account: '계좌번호',
    phone: '연락처(전화)',
    email: '연락처(이메일)'
  };
  var TYPE_SEV = { rrn: 'high', ip: 'high', url: 'high', account: 'high', phone: 'mid', email: 'mid' };
  var TYPE_DESC = {
    rrn: '주민등록번호(외국인등록번호 포함)는 이력서·자소서에 남기지 마세요.',
    ip: 'RFC1918 사설 IP 대역(10.x · 172.16~31.x · 192.168.x)이 본문에 있습니다. 내부망 주소는 외부에 공개하지 마세요.',
    url: '사내망·내부 시스템으로 보이는 주소가 있습니다. 외부 제출용 문서에서는 지우거나 일반 표현으로 바꾸세요.',
    account: '계좌번호 모양의 숫자가 있습니다. 급여·환급 계좌 노출이 의도한 것이 맞는지 확인하세요.',
    phone: '연락처로 보입니다. 이력서에는 보통 정상이지만, 외부 공유용 사본에 불필요하게 남았는지 확인하세요.',
    email: '이메일 주소가 있습니다. 개인 계정과 회사 계정이 섞였는지 확인하세요.'
  };

  function isPrivateIp(ip) {
    var parts = ip.split('.');
    if (parts.length !== 4) return false;
    for (var i = 0; i < 4; i++) {
      if (parts[i] === '' || isNaN(Number(parts[i])) || Number(parts[i]) > 255) return false;
    }
    var a = Number(parts[0]), b = Number(parts[1]);
    if (a === 10) return true;
    if (a === 192 && b === 168) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    return false;
  }

  function validRrn(raw) {
    var digits = raw.replace(/\D/g, '');
    if (digits.length !== 13) return false;
    var mm = parseInt(digits.slice(2, 4), 10);
    var dd = parseInt(digits.slice(4, 6), 10);
    if (mm < 1 || mm > 12) return false;
    var maxDay = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mm - 1];
    if (dd < 1 || dd > maxDay) return false;
    return true;
  }

  function boundOk(text, start, end, hyphenAware) {
    var before = start > 0 ? text.charAt(start - 1) : '';
    var after = end < text.length ? text.charAt(end) : '';
    if (isDigit(before) || isDigit(after)) return false;
    if (hyphenAware && (before === '-' || after === '-')) return false;
    if (hyphenAware && (before === '.' || after === '.')) return false;
    return true;
  }

  function emailBoundOk(text, start, end) {
    var before = start > 0 ? text.charAt(start - 1) : '';
    var after = end < text.length ? text.charAt(end) : '';
    if (before && /[A-Za-z0-9._%+-]/.test(before)) return false;
    if (after && /[A-Za-z0-9-]/.test(after)) return false;
    return true;
  }

  function isPhoneShape(s) {
    return /^01[016789][-.\s]?\d{3,4}[-.\s]\d{4}$/.test(s)
      || /^0(?:2|[3-9]\d)[-.\s)]\d{3,4}[-.\s]\d{4}$/.test(s)
      || /^1[5-9]\d{2}-\d{4}$/.test(s);
  }

  function scanRe(re, text, hyphenAware, cb) {
    re.lastIndex = 0;
    var m;
    while ((m = re.exec(text))) {
      if (!m[0].length) { re.lastIndex++; continue; }
      var start = m.index;
      var end = start + m[0].length;
      if (boundOk(text, start, end, hyphenAware)) cb(start, end, m[0]);
    }
  }

  function isInternalHost(host) {
    var h = String(host || '').toLowerCase().replace(/\.$/, '');
    if (!h) return false;
    if (/^\d{1,3}(\.\d{1,3}){3}$/.test(h)) return isPrivateIp(h);
    if (h === 'localhost' || /^127\./.test(h) || h === '::1') return true;
    if (/\.(local|internal|corp|lan|intra|localdomain|home\.arpa)$/.test(h)) return true;
    if (h.indexOf('.') === -1) return true;
    var labels = h.split('.');
    if (labels.length && INTERNAL_KEYWORDS.indexOf(labels[0]) >= 0) return true;
    if (INTERNAL_KEYWORDS.indexOf(h) >= 0) return true;
    return false;
  }

  function splitUrl(u) {
    var m = /^([a-z][a-z0-9+.-]*):\/\/([^\/?#]*)([^?#]*)/i.exec(u);
    if (!m) return null;
    var authority = m[2];
    var at = authority.lastIndexOf('@');
    if (at >= 0) authority = authority.slice(at + 1);
    var host = authority;
    var port = '';
    if (host.charAt(0) === '[') {
      var close = host.indexOf(']');
      if (close >= 0) { host = host.slice(1, close); port = authority.slice(close + 1); }
    } else {
      var ci = host.indexOf(':');
      if (ci >= 0) { port = host.slice(ci); host = host.slice(0, ci); }
    }
    return { scheme: m[1].toLowerCase(), host: host.toLowerCase(), port: port, path: m[3] || '' };
  }

  /* ------------------------------------------------------------ 민감정보 탐지 */

  function collectSensitive(text) {
    var raw = [];
    function push(type, priority, start, end, extra) {
      raw.push({ type: type, priority: priority, start: start, end: end, raw: text.slice(start, end), extra: extra || null });
    }

    scanRe(RRN_RE, text, true, function (s, e) {
      if (validRrn(text.slice(s, e))) push('rrn', 1, s, e);
    });

    scanRe(IP_RE, text, true, function (s, e) {
      if (isPrivateIp(text.slice(s, e))) push('ip', 2, s, e);
    });

    URL_RE.lastIndex = 0;
    var m;
    while ((m = URL_RE.exec(text))) {
      var s = m.index, e = s + m[0].length;
      while (e > s && /[.,;:!?)]$/.test(text.slice(s, e))) e--;
      var u = text.slice(s, e);
      var parsed = splitUrl(u);
      if (!parsed) continue;
      if (isInternalHost(parsed.host) || /\/(intranet|erp|groupware|sso)(\/|$)/i.test(parsed.path)) {
        push('url', 3, s, e, parsed.host);
      }
    }

    UNC_RE.lastIndex = 0;
    while ((m = UNC_RE.exec(text))) {
      var us = m.index, ue = us + m[0].length;
      while (ue > us && /[.,;:!?]$/.test(text.slice(us, ue))) ue--;
      push('url', 3, us, ue, 'UNC');
    }

    EMAIL_RE.lastIndex = 0;
    while ((m = EMAIL_RE.exec(text))) {
      var es = m.index, ee = es + m[0].length;
      if (!emailBoundOk(text, es, ee)) continue;
      var dom = m[0].slice(m[0].indexOf('@') + 1);
      push('email', 4, es, ee, isInternalHost(dom) ? 'internal-email' : null);
    }

    scanRe(ACCOUNT_RE, text, true, function (s, e) {
      var t = text.slice(s, e);
      var digits = t.replace(/\D/g, '');
      if (digits.length < 10 || digits.length > 14) return;
      if (/^\d{3}-\d{2}-\d{5}$/.test(t)) return;  /* 사업자등록번호 모양 */
      if (/^\d{4}-\d{4}-\d{4}-\d{4}$/.test(t)) return; /* 카드번호 모양 */
      if (isPhoneShape(t)) return;
      push('account', 5, s, e);
    });

    PHONE_RES.forEach(function (re) {
      scanRe(re, text, true, function (s, e) {
        var digits = text.slice(s, e).replace(/\D/g, '');
        if (digits.length < 8 || digits.length > 11) return;
        push('phone', 6, s, e);
      });
    });

    BARE_HOST_TLD_RE.lastIndex = 0;
    while ((m = BARE_HOST_TLD_RE.exec(text))) {
      var hs = m.index, he = hs + m[0].length;
      push('url', 7, hs, he, m[0].toLowerCase());
    }

    BARE_DOMAIN_RE.lastIndex = 0;
    while ((m = BARE_DOMAIN_RE.exec(text))) {
      var ds = m.index, de = ds + m[0].length;
      var labels = m[0].toLowerCase().split('.');
      if (labels.length >= 2 && INTERNAL_KEYWORDS.indexOf(labels[0]) >= 0) {
        push('url', 7, ds, de, m[0].toLowerCase());
      }
    }

    raw.sort(function (a, b) {
      return (a.priority - b.priority) || (a.start - b.start) || ((b.end - b.start) - (a.end - a.start));
    });
    var chosen = [];
    raw.forEach(function (item) {
      for (var i = 0; i < chosen.length; i++) {
        var c = chosen[i];
        if (item.start < c.end && c.start < item.end) return;
      }
      chosen.push(item);
    });
    chosen.sort(function (a, b) { return a.start - b.start; });
    return chosen;
  }

  /* 가림 표시 */
  function maskDigits(text, keep) {
    var total = text.replace(/\D/g, '').length;
    var out = '';
    var di = 0;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (isDigit(ch)) { out += keep(di, total) ? ch : '*'; di++; }
      else out += ch;
    }
    return out;
  }

  function maskIp(ip) {
    var p = ip.split('.');
    return p[0] + '.' + p[1] + '.*.*';
  }

  function maskPhone(text) {
    var digits = text.replace(/\D/g, '');
    if (/^1[5-9]\d{2}-\d{4}$/.test(text)) return maskDigits(text, function (i) { return i < 4; });
    var prefixLen;
    if (/^01/.test(digits)) prefixLen = 3;
    else {
      var head = /^(\d+)/.exec(text);
      prefixLen = head && head[1].length <= 3 ? head[1].length : 2;
    }
    return maskDigits(text, function (i, total) { return i < prefixLen || i >= total - 4; });
  }

  function maskEmail(text) {
    var at = text.indexOf('@');
    if (at < 0) return text;
    var local = text.slice(0, at);
    var keep = local.length >= 4 ? 2 : 1;
    return local.slice(0, keep) + '***' + text.slice(at);
  }

  function displayValue(item) {
    var t = item.raw;
    if (item.type === 'rrn') {
      var digits = t.replace(/\D/g, '');
      return digits.slice(0, 6) + '-*******';
    }
    if (item.type === 'ip') return maskIp(t);
    if (item.type === 'account') return maskDigits(t, function (i, total) { return i >= total - 4; });
    if (item.type === 'phone') return maskPhone(t);
    if (item.type === 'email') return maskEmail(t);
    if (item.type === 'url') {
      var shown = t.length > 48 ? t.slice(0, 48) + '…' : t;
      return shown;
    }
    return t;
  }

  /* ------------------------------------------------------------ 텍스트 유틸 */

  function lineAt(text, index) {
    var n = 1;
    for (var i = 0; i < index && i < text.length; i++) {
      if (text.charCodeAt(i) === 10) n++;
    }
    return n;
  }

  function lineBounds(text, index) {
    var ls = text.lastIndexOf('\n', index - 1) + 1;
    var le = text.indexOf('\n', index);
    if (le === -1) le = text.length;
    return [ls, le];
  }

  function contextAt(text, start, end) {
    var b = lineBounds(text, start);
    var line = text.slice(b[0], b[1]).trim();
    var lineNo = lineAt(text, start);
    if (line.length > 100) {
      var rel = start - b[0];
      var from = Math.max(0, rel - 28);
      var to = Math.min(text.slice(b[0], b[1]).length, rel + Math.max(40, end - start + 24));
      var raw = text.slice(b[0], b[1]);
      line = (from > 0 ? '…' : '') + raw.slice(from, to).trim() + (to < raw.length ? '…' : '');
    }
    return { line: lineNo, snippet: line };
  }

  /* 문맥 스니펫 안에 민감정보 원문이 보이면 가린 값으로 바꿔 결과 화면에 원문이 그대로 남지 않게 한다. */
  function redactSnippet(res, snippet) {
    var out = snippet == null ? '' : String(snippet);
    if (!res || !res.sensitive) return out;
    res.sensitive.forEach(function (m) {
      if (!m.raw) return;
      if (out.indexOf(m.raw) >= 0) out = out.split(m.raw).join(displayValue(m));
    });
    return out;
  }

  /* ------------------------------------------------------------ 회사명 추출 */

  var STOP_COMPANY_NORM = { the: 1, our: 1, this: 1, that: 1, your: 1, my: 1, a: 1, an: 1 };

  function normCompany(s) {
    return String(s || '')
      .replace(/\(주\)|㈜|주식회사|유한회사|유한책임회사|\(유\)/g, '')
      .replace(/\b(?:Inc|Corp|Co|Ltd|LLC|Corporation|Company)\b\.?,?/gi, '')
      .replace(/[^0-9A-Za-z가-힣]/g, '')
      .toLowerCase();
  }

  function cleanCompanyName(name) {
    var s = String(name || '').trim();
    s = s.replace(/(에서는|에서도|에서|에게는|에게|으로부터|으로는|으로|로부터|까지|부터|와는|과는|와|과|은|는|가|을|를|의|에도|에|도|만)$/, '');
    s = s.replace(/^[&.\-]+|[&.\-]+$/g, '');
    return s.trim();
  }

  var COMPANY_EXCLUDE = {
    '신용카드': 1, '법인카드': 1, '체크카드': 1, '건강보험': 1, '국민건강보험': 1,
    '고용보험': 1, '산재보험': 1, '4대보험': 1, '실업급여': 1
  };
  var COMPANY_SUFFIX_RE = /([가-힣A-Za-z]{2,10})(저축은행|그룹|은행|증권|보험|화재|생명|카드|캐피탈|통신|텔레콤|건설|전자|물산|중공업|제약|바이오|에너지|항공|해운|홀딩스|지주|로지스|리테일|엔터테인먼트|미디어)/g;

  function isWordChar(ch) {
    return !!ch && /[0-9A-Za-z가-힣]/.test(ch);
  }

  function extractCompanyCandidates(text) {
    var list = [];
    var m;

    /* (주)이름 · ㈜이름 · 주식회사 이름 */
    var preRe = /(\(주\)|㈜|주식회사|유한회사|유한책임회사)\s*([가-힣A-Za-z0-9][가-힣A-Za-z0-9&\-]{1,24})/g;
    while ((m = preRe.exec(text))) {
      var name = cleanCompanyName(m[2]);
      if (normCompany(name).length >= 2) {
        list.push({ start: m.index, end: m.index + m[0].length, name: name, raw: m[0], norm: normCompany(name), cls: 'other' });
      }
    }

    /* 이름(주) · 이름㈜ · 이름 주식회사 */
    var postRe = /([가-힣A-Za-z0-9][가-힣A-Za-z0-9&\-]{1,24})\s*(?:\(주\)|㈜|주식회사|유한회사|유한책임회사)/g;
    while ((m = postRe.exec(text))) {
      var before = m.index > 0 ? text.charAt(m.index - 1) : '';
      if (isWordChar(before)) continue;
      var nm = cleanCompanyName(m[1]);
      if (normCompany(nm).length >= 2) {
        list.push({ start: m.index, end: m.index + m[0].length, name: nm, raw: m[0], norm: normCompany(nm), cls: 'other' });
      }
    }

    /* 상호 + 업종 접미사 (○○은행, ○○그룹, ○○증권 …) */
    COMPANY_SUFFIX_RE.lastIndex = 0;
    while ((m = COMPANY_SUFFIX_RE.exec(text))) {
      var bs = m.index, be = bs + m[0].length;
      var cb = bs > 0 ? text.charAt(bs - 1) : '';
      var ca = be < text.length ? text.charAt(be) : '';
      if (isWordChar(cb) || isWordChar(ca)) continue;
      var full = m[0];
      if (COMPANY_EXCLUDE[full]) continue;
      list.push({ start: bs, end: be, name: full, raw: full, norm: normCompany(full), cls: 'other' });
    }

    /* English legal suffix */
    var enRe = /([A-Z][A-Za-z0-9&.\-]*(?:\s+[A-Z][A-Za-z0-9&.\-]*){0,2})\s*,?\s*(?:Inc\.?|Corp\.?|Co\.,?\s*Ltd\.?|Ltd\.?|LLC|Corporation|Company)\b/g;
    while ((m = enRe.exec(text))) {
      var enName = m[1].trim();
      var enNorm = normCompany(enName);
      if (enNorm.length < 3 || STOP_COMPANY_NORM[enNorm]) continue;
      list.push({ start: m.index, end: m.index + m[0].length, name: enName, raw: m[0], norm: enNorm, cls: 'other' });
    }

    /* 겹치는 후보 정리: 먼저 시작하고 긴 것 우선 */
    list.sort(function (a, b) { return (a.start - b.start) || ((b.end - b.start) - (a.end - a.start)); });
    var chosen = [];
    list.forEach(function (c) {
      for (var i = 0; i < chosen.length; i++) {
        var o = chosen[i];
        if (c.start < o.end && o.start < c.end) return;
      }
      chosen.push(c);
    });
    return chosen;
  }

  function nameCore(name) {
    return String(name || '')
      .replace(/\(주\)|㈜|주식회사|유한회사|유한책임회사|\(유\)/g, '')
      .replace(/\s+/g, '')
      .trim();
  }

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function findNameOccurrences(text, core) {
    var out = [];
    if (!core || core.length < 2) return out;
    var re = new RegExp(escapeRegExp(core), 'gi');
    var m;
    while ((m = re.exec(text))) {
      if (!m[0].length) { re.lastIndex++; continue; }
      out.push({ start: m.index, end: m.index + m[0].length, raw: m[0] });
    }
    return out;
  }

  function matchNorm(a, b) {
    if (!a || !b) return false;
    if (a === b) return true;
    if (b.length >= 2 && a.indexOf(b) >= 0) return true;
    if (a.length >= 2 && b.indexOf(a) >= 0) return true;
    return false;
  }

  function splitCompanyInput(value) {
    return String(value || '').split(/[,;\n\/|·]+/).map(function (s) { return s.trim(); }).filter(function (s) { return s.length >= 1; });
  }

  function analyzeCompanies(text, targetInput, prevInput) {
    var targetCore = nameCore(targetInput);
    var targetNorm = normCompany(targetInput);
    var prevNames = [];
    splitCompanyInput(prevInput).forEach(function (p) {
      var core = nameCore(p);
      var norm = normCompany(p);
      if (!core || norm.length < 1) return;
      for (var i = 0; i < prevNames.length; i++) if (prevNames[i].norm === norm) return;
      prevNames.push({ input: p, core: core, norm: norm, occurrences: [] });
    });

    var candidates = extractCompanyCandidates(text);

    var targetOcc = targetCore ? findNameOccurrences(text, targetCore) : [];
    prevNames.forEach(function (p) { p.occurrences = findNameOccurrences(text, p.core); });

    var others = [];
    var otherMap = {};
    candidates.forEach(function (c) {
      if (targetNorm && matchNorm(c.norm, targetNorm)) { c.cls = 'target'; return; }
      for (var i = 0; i < prevNames.length; i++) {
        if (matchNorm(c.norm, prevNames[i].norm)) { c.cls = 'prev'; return; }
      }
      c.cls = 'other';
      var key = c.norm;
      if (!otherMap[key]) {
        otherMap[key] = { name: c.name, norm: c.norm, occurrences: [] };
        others.push(otherMap[key]);
      }
      otherMap[key].occurrences.push({ start: c.start, end: c.end, raw: c.raw });
    });

    return {
      targetInput: String(targetInput || '').trim(),
      targetCore: targetCore,
      targetNorm: targetNorm,
      targetOccurrences: targetOcc,
      prev: prevNames,
      others: others,
      candidates: candidates,
      guiCount: (text.match(/귀사/g) || []).length
    };
  }

  /* ------------------------------------------------------------ 문장·표기 점검 */

  var STOPWORDS = ('그리고 그러나 하지만 또한 또는 및 그래서 때문에 위해 통해 대한 있는 있다 있습니다 있으며 있어 합니다 했습니다 하는 하여 ' +
    '에서 으로 부터 까지 보다 처럼 같은 이런 그런 저런 매우 정말 아주 많이 다양한 각종 수 것 등 때 더 이 그 저 나 제 우리 저희 본인 ' +
    '있음 함 중 후 전 내 외 약 년 월 일 명 건 개 회 원 됩니다 되었습니다 입니다 습니다 다 며 고 를 을 은 는 이 가 에 와 과 의 도 로 만 ' +
    '한 할 된 될 되는 하며 같이 위한 대해 경우 통한 각 또 즉 시 데 바 줄 점 면 쪽 분 초 동안 이후 이전 이때 여기 거기 무엇 어떤 누구 ' +
    '언제 어디 어떻게 왜 네 예 아니요 그것 이것 저것 때문에 그러므로 따라서 한편 다만 비록 만약 혹은 내지 그밖에 아울러 더불어').split(/\s+/);

  var STOP_MAP = {};
  STOPWORDS.forEach(function (w) { STOP_MAP[w] = 1; });

  function stripToken(t) {
    return String(t || '').replace(/^[.,!?;:()[\]{}"'“”‘’…·~<>|*_`-]+|[.,!?;:()[\]{}"'“”‘’…·~<>|*_`-]+$/g, '');
  }

  function collectUrlRanges(text) {
    var ranges = [];
    URL_RE.lastIndex = 0;
    var m;
    while ((m = URL_RE.exec(text))) ranges.push([m.index, m.index + m[0].length]);
    EMAIL_RE.lastIndex = 0;
    while ((m = EMAIL_RE.exec(text))) ranges.push([m.index, m.index + m[0].length]);
    BARE_DOMAIN_RE.lastIndex = 0;
    while ((m = BARE_DOMAIN_RE.exec(text))) ranges.push([m.index, m.index + m[0].length]);
    return ranges;
  }

  function inRanges(ranges, index) {
    for (var i = 0; i < ranges.length; i++) {
      if (index >= ranges[i][0] && index < ranges[i][1]) return true;
    }
    return false;
  }

  function snippetOfLine(line, index, len) {
    var s = String(line || '');
    if (s.length <= 90) return s.trim();
    var from = Math.max(0, index - 30);
    var to = Math.min(s.length, index + Math.max(30, len + 30));
    return (from > 0 ? '…' : '') + s.slice(from, to).trim() + (to < s.length ? '…' : '');
  }

  function checkDoubleSpaces(text) {
    var out = [];
    var lines = text.split('\n');
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var re = /[^\S\n]{2,}/g;
      var m;
      while ((m = re.exec(line))) {
        if (m.index === 0) continue; /* 줄 앞 들여쓰기는 제외 */
        out.push({ line: i + 1, snippet: snippetOfLine(line, m.index, m[0].length) });
      }
    }
    return out;
  }

  function checkSpaceBeforePunct(text) {
    var out = [];
    var lines = text.split('\n');
    for (var i = 0; i < lines.length; i++) {
      var re = /[ \t\u3000]+[,.!?;:]/g;
      var m;
      while ((m = re.exec(lines[i]))) {
        out.push({ line: i + 1, snippet: snippetOfLine(lines[i], m.index, m[0].length) });
      }
    }
    return out;
  }

  function checkNoSpaceAfterPunct(text, urlRanges) {
    var out = [];
    var lines = text.split('\n');
    var offset = 0;
    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      var re = /[,.!?;:][가-힣A-Za-z]/g;
      var m;
      while ((m = re.exec(line))) {
        var idx = m.index;
        var abs = offset + idx;
        var p = line.charAt(idx);
        var prev = idx > 0 ? line.charAt(idx - 1) : '';
        if (prev && /[,.!?;:(\[{"'“”‘’]/.test(prev)) continue;  /* ...다, !다 같은 반복부호 제외 */
        if (inRanges(urlRanges, abs)) continue;
        var ls = Math.max(0, idx - 24), le = Math.min(line.length, idx + 26);
        var token = line.slice(ls, le);
        var wordStart = idx;
        while (wordStart > 0 && !/\s/.test(line.charAt(wordStart - 1))) wordStart--;
        var wordEnd = idx + 1;
        while (wordEnd < line.length && !/\s/.test(line.charAt(wordEnd))) wordEnd++;
        var tokenWord = line.slice(wordStart, wordEnd);
        if (/^[a-z][a-z0-9+.-]*:\/\//i.test(tokenWord)) continue;
        if (/[A-Za-z0-9-]+\.[A-Za-z]{2,}/.test(tokenWord)) continue; /* 도메인·파일명 */
        if (tokenWord.indexOf('@') >= 0) continue;
        if (p === ':' && /^[a-z][a-z0-9+.-]*$/i.test(line.slice(wordStart, idx))) continue;
        out.push({ line: i + 1, snippet: snippetOfLine(line, idx, 2) });
      }
      offset += line.length + 1;
    }
    return out;
  }

  function checkRepeatedPunct(text) {
    var out = [];
    var lines = text.split('\n');
    for (var i = 0; i < lines.length; i++) {
      var re = /([!?.,;:~])\1{2,}/g;
      var m;
      while ((m = re.exec(lines[i]))) {
        out.push({ line: i + 1, snippet: snippetOfLine(lines[i], m.index, m[0].length) });
      }
    }
    return out;
  }

  function checkBrackets(text) {
    var pairs = [['(', ')'], ['[', ']'], ['{', '}'], ['「', '」'], ['『', '』'], ['“', '”'], ['‘', '’']];
    var issues = [];
    pairs.forEach(function (p) {
      var open = text.split(p[0]).length - 1;
      var close = text.split(p[1]).length - 1;
      if (open !== close) issues.push({ pair: p[0] + ' ' + p[1], open: open, close: close });
    });
    return issues;
  }

  function checkTrailingAndTabs(text) {
    var trailing = 0, tabs = 0;
    var lines = text.split('\n');
    for (var i = 0; i < lines.length; i++) {
      if (/[ \t\u3000]+$/.test(lines[i])) trailing++;
      tabs += (lines[i].match(/\t/g) || []).length;
    }
    return { trailing: trailing, tabs: tabs };
  }

  function checkMissingEndPunct(text) {
    var out = [];
    var lines = text.split('\n');
    for (var i = 0; i < lines.length; i++) {
      var t = lines[i].trim();
      if (t.length < 25) continue;
      var last = t.charAt(t.length - 1);
      if (/[.!?~…:;,\-)\]}>」』”’"'%0-9]/.test(last)) continue;
      if (last.charCodeAt(0) > 0x2000 && !/[가-힣]/.test(last)) continue; /* 이모지 등 */
      out.push({ line: i + 1, snippet: snippetOfLine(t, t.length - 20, 20) });
    }
    return out;
  }

  function checkRepeats(text) {
    var tokens = text.split(/\s+/);
    var cleaned = [];
    for (var i = 0; i < tokens.length; i++) {
      var c = stripToken(tokens[i]);
      if (!c) continue;
      if (/^\d+$/.test(c)) continue;
      cleaned.push(c);
    }
    var adjacent = {};
    var adjacentOrder = [];
    for (var j = 1; j < cleaned.length; j++) {
      var a = cleaned[j - 1].toLowerCase(), b = cleaned[j].toLowerCase();
      if (a === b && a.length >= 1 && !/^[^\w가-힣]+$/.test(a)) {
        if (!adjacent[a]) { adjacent[a] = { word: cleaned[j], count: 0 }; adjacentOrder.push(a); }
        adjacent[a].count++;
      }
    }

    var freq = {};
    cleaned.forEach(function (w) {
      var low = w.toLowerCase();
      var isKo = /[가-힣]/.test(low);
      if (isKo && low.length < 2) return;
      if (!isKo && low.length < 3) return;
      if (STOP_MAP[low]) return;
      if (/^\d+$/.test(low)) return;
      if (!freq[low]) freq[low] = { word: w, count: 0 };
      freq[low].count++;
    });
    var overused = [];
    Object.keys(freq).forEach(function (k) {
      if (freq[k].count >= 3) overused.push(freq[k]);
    });
    overused.sort(function (x, y) { return (y.count - x.count) || x.word.localeCompare(y.word); });

    return {
      adjacent: adjacentOrder.map(function (k) { return adjacent[k]; }),
      overused: overused.slice(0, 8)
    };
  }

  function countText(text) {
    var trimmed = text.trim();
    var words = trimmed ? trimmed.split(/\s+/).length : 0;
    var sentences = (text.match(/[.!?](?=\s|$)/g) || []).length;
    if (!sentences && trimmed) sentences = 1;
    return {
      withSpace: text.length,
      withoutSpace: text.replace(/\s/g, '').length,
      words: words,
      sentences: sentences,
      lines: text.split('\n').length
    };
  }

  /* ------------------------------------------------------------ 검사 실행 */

  function analyze(text, targetInput, prevInput) {
    var sensitive = collectSensitive(text);
    var company = analyzeCompanies(text, targetInput, prevInput);
    var urlRanges = collectUrlRanges(text);

    var doubleSpaces = checkDoubleSpaces(text);
    var spaceBefore = checkSpaceBeforePunct(text);
    var noSpaceAfter = checkNoSpaceAfterPunct(text, urlRanges);
    var repeatedPunct = checkRepeatedPunct(text);
    var bracketIssues = checkBrackets(text);
    var trailingTabs = checkTrailingAndTabs(text);
    var missingEnd = checkMissingEndPunct(text);
    var repeats = checkRepeats(text);

    var styleItems = [];
    if (doubleSpaces.length) styleItems.push({ key: 'double-space', sev: 'low', count: doubleSpaces.length, title: '연속 공백 ' + doubleSpaces.length + '곳', desc: '같은 줄에서 공백이 2칸 이상 이어집니다. 한 칸으로 정리하세요.', examples: doubleSpaces.slice(0, 4) });
    if (spaceBefore.length) styleItems.push({ key: 'space-before-punct', sev: 'low', count: spaceBefore.length, title: '문장부호 앞 공백 ' + spaceBefore.length + '곳', desc: '쉼표·마침표 앞에는 공백을 두지 않습니다.', examples: spaceBefore.slice(0, 4) });
    if (noSpaceAfter.length) styleItems.push({ key: 'no-space-after-punct', sev: 'low', count: noSpaceAfter.length, title: '문장부호 뒤 공백 없음 ' + noSpaceAfter.length + '곳', desc: '쉼표·마침표 뒤에 바로 글자가 붙어 있습니다. 한 칸 띄우세요.', examples: noSpaceAfter.slice(0, 4) });
    if (repeatedPunct.length) styleItems.push({ key: 'repeated-punct', sev: 'low', count: repeatedPunct.length, title: '문장부호 3회 이상 반복 ' + repeatedPunct.length + '곳', desc: '!!!, ???, ... 처럼 문장부호가 3회 이상 이어집니다. 의도한 표현인지 확인하세요.', examples: repeatedPunct.slice(0, 4) });
    if (bracketIssues.length) {
      styleItems.push({
        key: 'bracket-mismatch', sev: 'mid', count: bracketIssues.length,
        title: '괄호 짝 불일치 ' + bracketIssues.length + '종',
        desc: bracketIssues.map(function (b) { return b.pair + ' (여는 괄호 ' + b.open + '개 · 닫는 괄호 ' + b.close + '개)'; }).join(', '),
        examples: []
      });
    }
    if (trailingTabs.trailing || trailingTabs.tabs) {
      styleItems.push({
        key: 'trailing-tab', sev: 'low', count: trailingTabs.trailing + trailingTabs.tabs,
        title: '줄 끝 공백·탭 문자 ' + (trailingTabs.trailing + trailingTabs.tabs) + '곳',
        desc: '줄 끝의 공백 ' + trailingTabs.trailing + '줄 · 탭 문자 ' + trailingTabs.tabs + '개가 있습니다. 붙여넣을 때 줄이 틀어질 수 있습니다.',
        examples: []
      });
    }
    if (missingEnd.length) {
      styleItems.push({ key: 'missing-end', sev: 'low', count: missingEnd.length, title: '마침표 없이 끝난 줄 ' + missingEnd.length + '개 (참고)', desc: '목록·제목·표 항목이면 정상입니다. 문장이라면 마침표를 붙이세요.', examples: missingEnd.slice(0, 3) });
    }
    if (repeats.adjacent.length) {
      var adjTotal = repeats.adjacent.reduce(function (s, x) { return s + x.count; }, 0);
      styleItems.push({
        key: 'repeat-adjacent', sev: 'mid', count: adjTotal,
        title: '바로 이어서 반복된 단어 ' + adjTotal + '곳',
        desc: repeats.adjacent.map(function (x) { return '"' + x.word + '" ' + x.count + '회'; }).join(', ') + ' — 지우거나 다른 말로 바꾸세요.',
        examples: []
      });
    }

    return {
      text: text,
      sensitive: sensitive,
      company: company,
      styleItems: styleItems,
      overused: repeats.overused,
      counts: countText(text)
    };
  }

  /* ------------------------------------------------------------ 화면 표시 */

  var state = { result: null, report: '' };

  function setStatus(msg, isError) {
    var el = $('rc-copy-status');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('is-error', !!isError);
  }

  function itemLi(sev, badge, title, desc, contexts) {
    var li = make('li', 'rc-item');
    li.setAttribute('data-sev', sev);
    li.appendChild(make('span', 'rc-badge', badge));
    var body = make('div', 'rc-item-body');
    body.appendChild(make('p', 'rc-item-title', title));
    if (desc) body.appendChild(make('p', 'rc-item-desc', desc));
    if (contexts && contexts.length) {
      var ul = make('ul', 'rc-item-ctx');
      contexts.forEach(function (c) {
        var cli = make('li');
        cli.appendChild(make('span', null, c.line + '행: '));
        cli.appendChild(make('code', null, c.snippet));
        ul.appendChild(cli);
      });
      body.appendChild(ul);
    }
    li.appendChild(body);
    return li;
  }

  function renderCompany(res) {
    var host = $('rc-company-list');
    clearEl(host);
    var c = res.company;
    var count = 0;

    if (c.targetCore) {
      if (c.targetOccurrences.length) {
        host.appendChild(itemLi('ok', '확인', '지원 회사명 "' + c.targetCore + '" ' + c.targetOccurrences.length + '회 확인',
          '"귀사" 표현은 ' + c.guiCount + '회 있습니다.', []));
      } else {
        count++;
        host.appendChild(itemLi('mid', '확인', '지원 회사명 "' + c.targetCore + '" — 본문에서 확인되지 않음',
          '지원 회사명을 적지 않았거나 다른 회사명이 남아 있을 수 있습니다. "귀사" 표현은 ' + c.guiCount + '회 있습니다.', []));
      }
    }

    c.prev.forEach(function (p) {
      if (!p.occurrences.length) return;
      count++;
      var ctx = p.occurrences.slice(0, 3).map(function (o) { var ct = contextAt(res.text, o.start, o.end); return { line: ct.line, snippet: redactSnippet(res, ct.snippet) }; });
      host.appendChild(itemLi('high', '이전 회사', '이전 회사명 "' + p.core + '" ' + p.occurrences.length + '회 남아 있음',
        '지원 동기·자기소개서에 이전 회사명이 남아 있는지 확인하세요. 경력기술서의 경력 기재는 정상입니다.', ctx));
    });

    if (!c.targetCore && !c.prev.length) {
      if (c.others.length) {
        count++;
        var names = c.others.map(function (o) { return '"' + o.name + '" ' + o.occurrences.length + '회'; }).join(', ');
        host.appendChild(itemLi('mid', '후보', '회사명 후보 ' + c.others.length + '개 발견',
          names + ' — 지원 회사와 다른 회사명이 섞였는지 확인하세요. 지원 회사명을 입력하면 더 정확하게 비교합니다.', []));
      }
    }

    if (c.others.length && (c.targetCore || c.prev.length)) {
      count += c.others.length;
      c.others.forEach(function (o) {
        var ctx = o.occurrences.slice(0, 3).map(function (x) { var ct = contextAt(res.text, x.start, x.end); return { line: ct.line, snippet: redactSnippet(res, ct.snippet) }; });
        host.appendChild(itemLi('high', '다른 회사', '지원 회사와 다른 회사명 "' + o.name + '" ' + o.occurrences.length + '회',
          '다른 지원서·경험에서 복사한 내용이 섞였는지 확인하세요.', ctx));
      });
    }

    if (!host.firstChild) {
      host.appendChild(itemLi('ok', '확인', '회사명 문제 없음', '이전 회사명 잔존이나 다른 회사명 혼입이 발견되지 않았습니다.', []));
    }
    $('rc-count-company').textContent = String(count);
    return count;
  }

  function renderSensitive(res) {
    var host = $('rc-sensitive-list');
    clearEl(host);
    var order = ['rrn', 'ip', 'url', 'account', 'phone', 'email'];
    var byType = {};
    res.sensitive.forEach(function (m) { (byType[m.type] = byType[m.type] || []).push(m); });
    var total = res.sensitive.length;
    order.forEach(function (t) {
      var arr = byType[t];
      if (!arr || !arr.length) return;
      var ctx = arr.slice(0, 4).map(function (m) {
        var ct = contextAt(res.text, m.start, m.end);
        return { line: ct.line, snippet: displayValue(m) + '  ·  ' + redactSnippet(res, ct.snippet) };
      });
      var desc = TYPE_DESC[t];
      if (t === 'email' && arr.some(function (m) { return m.extra === 'internal-email'; })) {
        desc += ' 사내 도메인으로 보이는 이메일이 포함되어 있습니다.';
      }
      host.appendChild(itemLi(TYPE_SEV[t], TYPE_LABEL[t], TYPE_LABEL[t] + ' ' + arr.length + '곳 노출', desc, ctx));
    });
    if (!total) {
      host.appendChild(itemLi('ok', '확인', '민감정보 없음', '주민등록번호·사내 IP·내부 도메인·계좌번호·연락처 패턴이 발견되지 않았습니다.', []));
    }
    $('rc-count-sensitive').textContent = String(total);
    return total;
  }

  function renderStyle(res) {
    var host = $('rc-style-list');
    clearEl(host);
    var total = 0;
    res.styleItems.forEach(function (it) {
      total += it.count;
      var exs = (it.examples || []).map(function (e) { return { line: e.line, snippet: redactSnippet(res, e.snippet) }; });
      host.appendChild(itemLi(it.sev, '표기', it.title, it.desc, exs));
    });
    var rhost = $('rc-repeat-list');
    clearEl(rhost);
    if (res.overused.length) {
      rhost.appendChild(itemLi('low', '참고', '자주 반복된 단어 ' + res.overused.length + '개',
        res.overused.map(function (x) { return '"' + x.word + '" ' + x.count + '회'; }).join(', ') + ' — 같은 표현이 잦으면 다른 말로 바꾸거나 줄여 보세요.', []));
    } else {
      rhost.appendChild(itemLi('ok', '참고', '자주 반복된 단어 없음', '3회 이상 반복된 단어가 없습니다.', []));
    }
    $('rc-count-style').textContent = String(total);
    return total;
  }

  function renderCounts(res) {
    var c = res.counts;
    $('rc-count-with').textContent = c.withSpace.toLocaleString('ko-KR') + '자';
    $('rc-count-without').textContent = c.withoutSpace.toLocaleString('ko-KR') + '자';
    $('rc-count-words').textContent = c.words.toLocaleString('ko-KR') + '개';
    $('rc-count-sentences').textContent = c.sentences.toLocaleString('ko-KR') + '개';
  }

  function renderPreview(res) {
    var host = $('rc-preview');
    clearEl(host);
    var text = res.text;
    var intervals = [];

    res.sensitive.forEach(function (m) {
      intervals.push({ start: m.start, end: m.end, cls: 'type-' + m.type, label: TYPE_LABEL[m.type], prio: 1 });
    });
    res.company.prev.forEach(function (p) {
      p.occurrences.forEach(function (o) { intervals.push({ start: o.start, end: o.end, cls: 'type-prev', label: '이전 회사명', prio: 3 }); });
    });
    res.company.targetOccurrences.forEach(function (o) {
      intervals.push({ start: o.start, end: o.end, cls: 'type-target', label: '지원 회사명', prio: 4 });
    });
    res.company.candidates.forEach(function (c) {
      if (c.cls === 'other') intervals.push({ start: c.start, end: c.end, cls: 'type-other', label: '다른 회사명', prio: 2 });
      else if (c.cls === 'prev') intervals.push({ start: c.start, end: c.end, cls: 'type-prev', label: '이전 회사명', prio: 2 });
      else if (c.cls === 'target') intervals.push({ start: c.start, end: c.end, cls: 'type-target', label: '지원 회사명', prio: 2 });
    });

    intervals.sort(function (a, b) {
      return (a.prio - b.prio) || (a.start - b.start) || ((b.end - b.start) - (a.end - a.start));
    });
    var chosen = [];
    intervals.forEach(function (it) {
      for (var i = 0; i < chosen.length; i++) {
        var c = chosen[i];
        if (it.start < c.end && c.start < it.end) return;
      }
      chosen.push(it);
    });
    chosen.sort(function (a, b) { return a.start - b.start; });

    var cur = 0;
    chosen.forEach(function (it) {
      if (it.start > cur) host.appendChild(document.createTextNode(text.slice(cur, it.start)));
      var mark = make('mark', 'rc-hl ' + it.cls, text.slice(it.start, it.end));
      mark.setAttribute('title', it.label);
      host.appendChild(mark);
      cur = it.end;
    });
    if (cur < text.length) host.appendChild(document.createTextNode(text.slice(cur)));
    $('rc-hl-count').textContent = String(chosen.length);
  }

  function buildReport(res) {
    var c = res.counts;
    var lines = [];
    lines.push('[이력서·자소서 실수 & 민감정보 검사 결과]');
    lines.push('글자수: 공백 포함 ' + c.withSpace.toLocaleString('ko-KR') + '자 · 공백 제외 ' + c.withoutSpace.toLocaleString('ko-KR') + '자 · 단어 ' + c.words + '개 · 문장 ' + c.sentences + '개');
    lines.push('');
    lines.push('[회사명 점검]');
    var comp = [];
    res.company.prev.forEach(function (p) {
      if (p.occurrences.length) comp.push('이전 회사명 "' + p.core + '" ' + p.occurrences.length + '회');
    });
    res.company.others.forEach(function (o) { comp.push('다른 회사명 "' + o.name + '" ' + o.occurrences.length + '회'); });
    if (res.company.targetCore) {
      comp.push('지원 회사명 "' + res.company.targetCore + '" ' + res.company.targetOccurrences.length + '회' +
        (res.company.targetOccurrences.length ? '' : ' (본문에서 확인되지 않음)'));
    }
    lines.push(comp.length ? comp.join(' / ') : '회사명 관련 발견 없음');
    lines.push('');
    lines.push('[민감정보 노출 ' + res.sensitive.length + '곳]');
    if (res.sensitive.length) {
      res.sensitive.forEach(function (m) { lines.push('- ' + TYPE_LABEL[m.type] + ': ' + displayValue(m) + ' (' + lineAt(res.text, m.start) + '행)'); });
    } else {
      lines.push('- 없음');
    }
    lines.push('');
    lines.push('[문장·표기 점검]');
    if (res.styleItems.length) {
      res.styleItems.forEach(function (it) { lines.push('- ' + it.title + (it.desc ? ' — ' + it.desc : '')); });
    } else {
      lines.push('- 발견 없음');
    }
    if (res.overused.length) {
      lines.push('- 자주 반복된 단어: ' + res.overused.map(function (x) { return x.word + ' ' + x.count + '회'; }).join(', '));
    }
    return lines.join('\n');
  }

  function showEmpty(msg) {
    state.result = null;
    state.report = '';
    var r = $('result');
    if (r) r.hidden = true;
    var e = $('empty-msg');
    if (e) { e.textContent = msg; e.hidden = false; }
    document.documentElement.dataset.resumeState = 'empty';
  }

  function run() {
    var ta = $('resume-input');
    var text = ta ? ta.value : '';
    if (!text || !text.trim()) {
      showEmpty('검사할 이력서·자기소개서 텍스트를 붙여넣거나 .txt · .md 파일을 불러와 주세요.');
      return;
    }
    if (text.length > MAX_LEN) {
      showEmpty('텍스트가 너무 깁니다(최대 20만 자). 나눠서 검사해 주세요.');
      return;
    }
    var target = $('target-company') ? $('target-company').value : '';
    var prev = $('prev-companies') ? $('prev-companies').value : '';

    var res = analyze(text, target, prev);
    state.result = res;
    state.report = buildReport(res);

    var compCount = renderCompany(res);
    var sensCount = renderSensitive(res);
    var styleCount = renderStyle(res);
    renderCounts(res);
    renderPreview(res);

    var c = res.counts;
    $('rc-summary-line').textContent = '민감정보 ' + sensCount + '곳 · 회사명 확인 ' + compCount + '건 · 문장·표기 ' + styleCount +
      '건 · 글자수 공백 포함 ' + c.withSpace.toLocaleString('ko-KR') + '자 / 공백 제외 ' + c.withoutSpace.toLocaleString('ko-KR') + '자';

    setStatus('');
    $('empty-msg').hidden = true;
    $('result').hidden = false;
    document.documentElement.dataset.resumeState = 'ok';
  }

  /* ------------------------------------------------------------ 복사 */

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

  function copyReport() {
    if (!state.report) { setStatus('먼저 검사를 실행해 주세요.', true); return; }
    function done(ok) {
      if (ok) setStatus('검사 결과를 클립보드에 복사했습니다.');
      else setStatus('복사하지 못했습니다. 결과를 길게 눌러 직접 복사해 주세요.', true);
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function' && window.isSecureContext) {
      navigator.clipboard.writeText(state.report).then(function () { done(true); }, function () { done(legacyCopy(state.report)); });
    } else {
      done(legacyCopy(state.report));
    }
  }

  /* ------------------------------------------------------------ 예시 */

  var SAMPLE_TEXT = [
    '[지원 동기]',
    '보안관제 7년 경력을 쌓으며  장애 대응과 침해사고 분석 역량을 키웠습니다. 한빛시큐리티의 24시간 관제 체계에 합류해 즉시 기여하고 싶습니다. 그리고 그리고 귀사의 보안 정책에 맞춰 빠르게 적응하겠습니다.',
    '',
    '[경력 기술]',
    '(주)가나다시스템에서 대한금융 보안관제를 담당하며 방화벽 정책 점검, 침해사고 대응, 취약점 점검을 수행했습니다. 예시정보통신(주)에서는 10.20.30.15 서버와 192.168.0.10 장비를 운영했습니다.',
    '사내 포털 http://erp.hanbit.local 과 https://sso.hanbit.co.kr/admin 에 접속해 계정을 관리했고, (주)대한금융지주 프로젝트도 지원했습니다.',
    '주민등록번호 900101-1234567, 계좌 110-123-456789, 연락처 010-1234-5678 로 연락 가능합니다.',
    '문장부호 실수!!! 와 문서작성,오류  도 함께 확인했습니다.'
  ].join('\n');

  var SAMPLE_TARGET = '한빛시큐리티';
  var SAMPLE_PREV = '(주)가나다시스템, 예시정보통신(주)';

  function clearAll() {
    var ta = $('resume-input');
    if (ta) ta.value = '';
    if ($('target-company')) $('target-company').value = '';
    if ($('prev-companies')) $('prev-companies').value = '';
    if ($('resume-file')) $('resume-file').value = '';
    if ($('resume-file-name')) $('resume-file-name').textContent = '';
    state.result = null;
    state.report = '';
    ['rc-company-list', 'rc-sensitive-list', 'rc-style-list', 'rc-repeat-list', 'rc-preview'].forEach(function (id) {
      if ($(id)) clearEl($(id));
    });
    setStatus('');
    if ($('result')) $('result').hidden = true;
    if ($('empty-msg')) $('empty-msg').hidden = true;
    document.documentElement.dataset.resumeState = 'idle';
    if (ta) ta.focus();
  }

  /* ------------------------------------------------------------ 초기화 */

  function init() {
    var ta = $('resume-input');
    if (!ta) return;

    $('rc-run-btn').addEventListener('click', run);
    $('rc-sample-btn').addEventListener('click', function () {
      ta.value = SAMPLE_TEXT;
      $('target-company').value = SAMPLE_TARGET;
      $('prev-companies').value = SAMPLE_PREV;
      if ($('resume-file-name')) $('resume-file-name').textContent = '';
      run();
    });
    $('rc-clear-btn').addEventListener('click', clearAll);
    if ($('rc-copy-btn')) $('rc-copy-btn').addEventListener('click', copyReport);

    var fileInput = $('resume-file');
    if (fileInput) {
      fileInput.addEventListener('change', function () {
        var f = fileInput.files && fileInput.files[0];
        if (!f) return;
        if (f.size > MAX_LEN * 3) {
          if ($('resume-file-name')) $('resume-file-name').textContent = '파일이 너무 큽니다(약 600KB 이하 권장). 나눠서 불러와 주세요.';
          return;
        }
        var reader = new FileReader();
        reader.onload = function () {
          ta.value = String(reader.result || '');
          if ($('resume-file-name')) $('resume-file-name').textContent = f.name + ' · ' + ta.value.length.toLocaleString('ko-KR') + '자 불러옴';
          run();
        };
        reader.onerror = function () {
          if ($('resume-file-name')) $('resume-file-name').textContent = '파일을 읽지 못했습니다.';
        };
        reader.readAsText(f, 'utf-8');
      });
    }

    document.documentElement.dataset.resumeState = 'idle';
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
