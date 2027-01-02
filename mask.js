/* 모두닷 계약·서류 점검 — 개인정보 자동 가리기(로컬 마스킹)
 *
 *  - 붙여넣거나 불러온 텍스트에서 한국 실생활 개인정보 패턴(주민·외국인등록번호, 전화번호,
 *    이메일, 계좌번호, 사업자등록번호, 신용카드번호)을 찾아 브라우저 안에서만 가립니다.
 *  - 입력한 텍스트는 어떤 서버로도 전송하지 않고, 브라우저 저장소에도 저장하지 않습니다.
 *  - 모든 DOM 표시는 createElement + textContent 로만 만듭니다(HTML 문자열 주입 없음).
 */
(function () {
  'use strict';

  var FULL_MASK = '████████';
  var MAX_LEN = 500000;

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

  /* 표시 순서 (탐지 우선순위와 다를 수 있음) */
  var TYPE_ORDER = ['rrn', 'phone', 'email', 'account', 'biz', 'card'];
  var TYPE_LABEL = {
    rrn: '주민등록번호',
    phone: '전화번호',
    email: '이메일',
    account: '계좌번호',
    biz: '사업자등록번호',
    card: '신용카드번호'
  };
  var TYPE_LEGEND = {
    rrn: '주민·외국인등록번호',
    phone: '전화번호',
    email: '이메일',
    account: '계좌번호',
    biz: '사업자등록번호',
    card: '신용카드번호'
  };

  /* ------------------------------------------------------------ 패턴 정의 */

  var RRN_RE = /\d{6}\s?[-–]\s?[1-8]\d{6}|\d{6}\s[1-8]\d{6}/g;
  var EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g;
  var BIZ_RE = /\d{3}-\d{2}-\d{5}/g;
  var CARD_RES = [
    /[2-6]\d{3}[-\s]?\d{4}[-\s]?\d{4}[-\s]?\d{4}/g,
    /3\d{3}[-\s]?\d{6}[-\s]?\d{5}/g
  ];
  var PHONE_RES = [
    /01[016789][-.\s]?\d{3,4}[-.\s]\d{4}/g,
    /0(?:2|[3-9]\d)[-.\s)]\d{3,4}[-.\s]\d{4}/g,
    /1[5-9]\d{2}-\d{4}/g
  ];
  var ACCOUNT_RE = /\d{2,7}(?:-\d{2,7}){2,3}/g;

  function isDigit(ch) { return ch >= '0' && ch <= '9'; }

  /* 숫자·하이픈이 이어지는 긴 숫자열의 일부를 잘라 잡지 않도록 경계를 확인 */
  function boundOk(text, start, end, hyphenAware) {
    var before = start > 0 ? text.charAt(start - 1) : '';
    var after = end < text.length ? text.charAt(end) : '';
    if (isDigit(before) || isDigit(after)) return false;
    if (hyphenAware && (before === '-' || after === '-')) return false;
    return true;
  }

  function emailBoundOk(text, start, end) {
    var before = start > 0 ? text.charAt(start - 1) : '';
    var after = end < text.length ? text.charAt(end) : '';
    if (before && /[A-Za-z0-9._%+-]/.test(before)) return false;
    if (after && /[A-Za-z0-9-]/.test(after)) return false;
    return true;
  }

  function scan(re, text, hyphenAware, cb) {
    re.lastIndex = 0;
    var m;
    while ((m = re.exec(text))) {
      if (!m[0].length) { re.lastIndex++; continue; }
      var start = m.index;
      var end = start + m[0].length;
      if (boundOk(text, start, end, hyphenAware)) cb(start, end, m[0]);
    }
  }

  function luhnValid(digits) {
    if (digits.length < 12) return false;
    var sum = 0;
    var alt = false;
    for (var i = digits.length - 1; i >= 0; i--) {
      var n = digits.charCodeAt(i) - 48;
      if (alt) { n *= 2; if (n > 9) n -= 9; }
      sum += n;
      alt = !alt;
    }
    return sum % 10 === 0;
  }

  function isPhoneShape(s) {
    return /^01[016789][-.\s]?\d{3,4}[-.\s]\d{4}$/.test(s)
      || /^0(?:2|[3-9]\d)[-.\s)]\d{3,4}[-.\s]\d{4}$/.test(s)
      || /^1[5-9]\d{2}-\d{4}$/.test(s);
  }

  /* ------------------------------------------------------------ 탐지 */

  function collect(text, opts) {
    var raw = [];
    var excludedCards = 0;

    function push(type, priority, start, end) {
      raw.push({ type: type, priority: priority, start: start, end: end, text: text.slice(start, end) });
    }

    if (opts.types.rrn) {
      scan(RRN_RE, text, true, function (s, e) { push('rrn', 1, s, e); });
    }
    if (opts.types.email) {
      EMAIL_RE.lastIndex = 0;
      var m;
      while ((m = EMAIL_RE.exec(text))) {
        var es = m.index;
        var ee = es + m[0].length;
        if (emailBoundOk(text, es, ee)) push('email', 2, es, ee);
      }
    }
    if (opts.types.card) {
      CARD_RES.forEach(function (re) {
        scan(re, text, true, function (s, e) {
          var digits = text.slice(s, e).replace(/\D/g, '');
          if (digits.length !== 15 && digits.length !== 16) return;
          if (opts.luhnOnly && !luhnValid(digits)) { excludedCards++; return; }
          push('card', 3, s, e);
        });
      });
    }
    if (opts.types.biz) {
      scan(BIZ_RE, text, true, function (s, e) { push('biz', 4, s, e); });
    }
    if (opts.types.phone) {
      PHONE_RES.forEach(function (re) {
        scan(re, text, true, function (s, e) {
          var digits = text.slice(s, e).replace(/\D/g, '');
          if (digits.length < 8 || digits.length > 11) return;
          push('phone', 5, s, e);
        });
      });
    }
    if (opts.types.account) {
      scan(ACCOUNT_RE, text, true, function (s, e) {
        var t = text.slice(s, e);
        var digits = t.replace(/\D/g, '');
        if (digits.length < 10 || digits.length > 14) return;
        if (/^\d{3}-\d{2}-\d{5}$/.test(t)) return; // 사업자등록번호 모양
        if (/^\d{4}-\d{4}-\d{4}-\d{4}$/.test(t)) return; // 카드번호 모양
        if (isPhoneShape(t)) return; // 전화번호 모양
        push('account', 6, s, e);
      });
    }

    // 우선순위가 높은 유형부터, 겹치면 먼저 시작하는 것 → 긴 것 순으로 고른다.
    raw.sort(function (a, b) {
      return (a.priority - b.priority) || (a.start - b.start) || ((b.end - b.start) - (a.end - a.start));
    });
    var chosen = [];
    raw.forEach(function (m) {
      for (var i = 0; i < chosen.length; i++) {
        var c = chosen[i];
        if (m.start < c.end && c.start < m.end) return; // 겹침 → 건너뜀
      }
      chosen.push(m);
    });
    chosen.sort(function (a, b) { return a.start - b.start; });
    return { matches: chosen, excludedCards: excludedCards };
  }

  /* ------------------------------------------------------------ 마스킹 */

  /* 숫자만 골라 일부를 '*'로 바꾸고 하이픈·공백·괄호는 그대로 둔다. */
  function maskDigits(text, keep) {
    var total = text.replace(/\D/g, '').length;
    var out = '';
    var di = 0;
    for (var i = 0; i < text.length; i++) {
      var ch = text.charAt(i);
      if (isDigit(ch)) {
        out += keep(di, total) ? ch : '*';
        di++;
      } else {
        out += ch;
      }
    }
    return out;
  }

  function partialMask(type, text) {
    if (type === 'rrn') {
      var m = /^(\d{6})(\s?[-–]?\s?)(\d{7})$/.exec(text);
      if (m) return m[1] + (m[2] || '-') + '*******';
      return maskDigits(text, function (i) { return i < 6; });
    }
    if (type === 'phone') {
      var digits = text.replace(/\D/g, '');
      if (/^1[5-9]\d{2}-\d{4}$/.test(text)) {
        return maskDigits(text, function (i) { return i < 4; });
      }
      var prefixLen;
      if (/^01/.test(digits)) {
        prefixLen = 3;
      } else {
        var head = /^(\d+)/.exec(text);
        prefixLen = head && head[1].length <= 3 ? head[1].length : 2;
      }
      return maskDigits(text, function (i, total) { return i < prefixLen || i >= total - 4; });
    }
    if (type === 'email') {
      var at = text.indexOf('@');
      if (at < 0) return FULL_MASK;
      var local = text.slice(0, at);
      var keep = local.length >= 4 ? 2 : 1;
      return local.slice(0, keep) + '***' + text.slice(at);
    }
    if (type === 'biz') {
      return maskDigits(text, function (i) { return i < 3; });
    }
    if (type === 'card') {
      return maskDigits(text, function (i, total) { return i < 6 || i >= total - 4; });
    }
    if (type === 'account') {
      return maskDigits(text, function (i, total) { return i >= total - 4; });
    }
    return FULL_MASK;
  }

  function maskOne(type, text, mode) {
    if (mode === 'full') return FULL_MASK;
    return partialMask(type, text);
  }

  function buildMasked(text, matches, mode) {
    var out = '';
    var cur = 0;
    matches.forEach(function (m) {
      out += text.slice(cur, m.start);
      m.masked = maskOne(m.type, m.text, mode);
      out += m.masked;
      cur = m.end;
    });
    out += text.slice(cur);
    return out;
  }

  /* ------------------------------------------------------------ 화면 */

  var state = { output: '', fileBase: '' };

  function setStatus(msg, isError) {
    var el = $('mask-copy-status');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('is-error', !!isError);
  }

  function showEmpty(msg) {
    state.output = '';
    var r = $('result');
    if (r) r.hidden = true;
    ['mask-preview', 'mask-output', 'mask-type-chips', 'mask-detections-body'].forEach(function (id) {
      if ($(id)) clearEl($(id));
    });
    var e = $('empty-msg');
    if (e) { e.textContent = msg; e.hidden = false; }
    document.documentElement.dataset.maskState = 'empty';
  }

  function currentOpts() {
    var modeEl = document.querySelector('input[name="mask-mode"]:checked');
    return {
      mode: modeEl && modeEl.value === 'full' ? 'full' : 'partial',
      types: {
        rrn: $('type-rrn') ? $('type-rrn').checked : true,
        phone: $('type-phone') ? $('type-phone').checked : true,
        email: $('type-email') ? $('type-email').checked : true,
        account: $('type-account') ? $('type-account').checked : true,
        biz: $('type-biz') ? $('type-biz').checked : true,
        card: $('type-card') ? $('type-card').checked : true
      },
      luhnOnly: $('type-card-luhn') ? $('type-card-luhn').checked : true
    };
  }

  function renderPreview(text, matches) {
    var host = $('mask-preview');
    clearEl(host);
    var cur = 0;
    matches.forEach(function (m, idx) {
      if (m.start > cur) host.appendChild(document.createTextNode(text.slice(cur, m.start)));
      var mark = make('mark', 'mask-hl type-' + m.type, m.text);
      mark.setAttribute('data-index', String(idx + 1));
      mark.setAttribute('title', TYPE_LABEL[m.type]);
      host.appendChild(mark);
      cur = m.end;
    });
    if (cur < text.length) host.appendChild(document.createTextNode(text.slice(cur)));
    $('mask-hl-count').textContent = String(matches.length);
  }

  function renderTable(matches) {
    var body = $('mask-detections-body');
    var panel = $('mask-detections-panel');
    if (!body || !panel) return;
    clearEl(body);
    matches.forEach(function (m, idx) {
      var tr = make('tr');
      tr.appendChild(make('td', null, String(idx + 1)));
      var tdType = make('td');
      tdType.appendChild(make('span', 'mask-type-badge type-' + m.type, TYPE_LABEL[m.type]));
      tr.appendChild(tdType);
      tr.appendChild(make('td', 'mask-cell-raw', m.text));
      tr.appendChild(make('td', 'mask-cell-out', m.masked));
      body.appendChild(tr);
    });
    panel.hidden = matches.length === 0;
  }

  function renderChips(matches) {
    var host = $('mask-type-chips');
    clearEl(host);
    var counts = {};
    matches.forEach(function (m) { counts[m.type] = (counts[m.type] || 0) + 1; });
    TYPE_ORDER.forEach(function (t) {
      if (!counts[t]) return;
      var chip = make('span', 'mask-chip type-' + t);
      chip.appendChild(make('span', 'mask-chip-label', TYPE_LABEL[t]));
      chip.appendChild(make('b', null, String(counts[t])));
      host.appendChild(chip);
    });
  }

  function render(text, res, opts) {
    var matches = res.matches;
    var masked = buildMasked(text, matches, opts.mode);
    state.output = masked;

    renderChips(matches);
    renderPreview(text, matches);
    renderTable(matches);
    $('mask-output').textContent = masked;

    var modeWord = opts.mode === 'full' ? '완전 가림' : '부분 가림';
    var line;
    if (matches.length) {
      line = '총 ' + matches.length + '건을 찾아 ' + modeWord + '으로 바꿨습니다.';
    } else {
      line = '개인정보 패턴을 찾지 못했습니다. 원문을 그대로 복사할 수 있습니다.';
    }
    if (res.excludedCards > 0) {
      line += ' Luhn 검증에서 제외된 카드 모양 숫자 ' + res.excludedCards + '건은 가리지 않았습니다.';
    }
    $('mask-summary-line').textContent = line;

    setStatus('');
    $('empty-msg').hidden = true;
    $('result').hidden = false;
    document.documentElement.dataset.maskState = 'ok';
  }

  function run() {
    var ta = $('mask-input');
    var text = ta ? ta.value : '';
    if (!text || !text.trim()) {
      showEmpty('가릴 텍스트를 입력하거나 .txt · .md · .csv 파일을 불러와 주세요.');
      return;
    }
    if (text.length > MAX_LEN) {
      showEmpty('텍스트가 너무 깁니다(최대 50만 자). 나눠서 가려 주세요.');
      return;
    }
    var opts = currentOpts();
    render(text, collect(text, opts), opts);
  }

  /* ------------------------------------------------------------ 복사·다운로드 */

  function legacyCopy(txt) {
    var ta = document.createElement('textarea');
    ta.value = txt;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.left = '-9999px';
    document.body.appendChild(ta);
    ta.select();
    var ok = false;
    try { ok = document.execCommand('copy'); } catch (e) { ok = false; }
    document.body.removeChild(ta);
    return ok;
  }

  function copyOutput() {
    if (!state.output) { setStatus('먼저 가리기를 실행해 주세요.', true); return; }
    function done(ok) {
      if (ok) setStatus('마스킹된 텍스트를 클립보드에 복사했습니다.');
      else setStatus('복사하지 못했습니다. 결과 상자를 길게 눌러 직접 복사해 주세요.', true);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(state.output)
        .then(function () { done(true); })
        .catch(function () { done(legacyCopy(state.output)); });
    } else {
      done(legacyCopy(state.output));
    }
  }

  function stamp() {
    var d = new Date();
    function p(n) { return (n < 10 ? '0' : '') + n; }
    return String(d.getFullYear()) + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes());
  }

  function downloadOutput() {
    if (!state.output) { setStatus('먼저 가리기를 실행해 주세요.', true); return; }
    var name = (state.fileBase ? state.fileBase + '.masked' : 'masked-' + stamp()) + '.txt';
    var blob = new Blob([state.output], { type: 'text/plain;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
    setStatus('.txt 파일로 다운로드했습니다: ' + name);
  }

  /* ------------------------------------------------------------ 예시 */

  var SAMPLE = [
    '안녕하세요, 홍길동입니다. 아래 연락처로 연락 주세요.',
    '휴대폰 010-1234-5678 / 집 02-123-4567 / 대표번호 1588-1234',
    '이메일: honggildong@example.com',
    '주민등록번호: 900101-1234567 (외국인등록번호 900101 - 5123456)',
    '계좌번호: 110-123-456789 (신한은행)',
    '사업자등록번호: 123-45-67890',
    '신용카드번호: 4242-4242-4242-4242'
  ].join('\n');

  /* ------------------------------------------------------------ 초기화 */

  function init() {
    var ta = $('mask-input');
    if (!ta) return;

    var runBtn = $('mask-run-btn');
    var sampleBtn = $('mask-sample-btn');
    var clearBtn = $('mask-clear-btn');
    var copyBtn = $('mask-copy-btn');
    var dlBtn = $('mask-download-btn');
    var fileInput = $('mask-file');
    var fileName = $('mask-file-name');

    if (runBtn) runBtn.addEventListener('click', run);
    if (sampleBtn) sampleBtn.addEventListener('click', function () {
      ta.value = SAMPLE;
      state.fileBase = '';
      if (fileName) fileName.textContent = '';
      run();
    });
    if (clearBtn) clearBtn.addEventListener('click', function () {
      ta.value = '';
      state.output = '';
      state.fileBase = '';
      if (fileInput) fileInput.value = '';
      if (fileName) fileName.textContent = '';
      setStatus('');
      clearEl($('mask-preview'));
      clearEl($('mask-output'));
      clearEl($('mask-type-chips'));
      clearEl($('mask-detections-body'));
      $('result').hidden = true;
      $('empty-msg').hidden = true;
      document.documentElement.dataset.maskState = 'idle';
      ta.focus();
    });
    if (copyBtn) copyBtn.addEventListener('click', copyOutput);
    if (dlBtn) dlBtn.addEventListener('click', downloadOutput);

    if (fileInput) {
      fileInput.addEventListener('change', function () {
        var f = fileInput.files && fileInput.files[0];
        if (!f) return;
        if (f.size > MAX_LEN * 3) {
          if (fileName) fileName.textContent = '파일이 너무 큽니다(약 1.5MB 이하 권장). 나눠서 불러와 주세요.';
          return;
        }
        var reader = new FileReader();
        reader.onload = function () {
          ta.value = String(reader.result || '');
          state.fileBase = f.name.replace(/\.[^.]+$/, '');
          if (fileName) fileName.textContent = f.name + ' · ' + ta.value.length.toLocaleString() + '자 불러옴';
          run();
        };
        reader.onerror = function () {
          if (fileName) fileName.textContent = '파일을 읽지 못했습니다.';
        };
        reader.readAsText(f, 'utf-8');
      });
    }

    document.documentElement.dataset.maskState = 'idle';
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
