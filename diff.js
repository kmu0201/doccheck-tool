/* 모두닷 계약·서류 점검 — 계약서 수정본 비교기(Diff)
 *
 *  - 초안(원본)과 수정본(최종본) 텍스트를 브라우저 안에서만 비교합니다.
 *  - 단어(어절) 단위 Myers diff 로 삭제(빨강)·추가(초록)를 표시하고,
 *    숫자·날짜·금액·기간·퍼센트처럼 숫자가 바뀐 곳은 따로 배지로 요약합니다.
 *  - 입력한 텍스트는 어떤 서버로도 전송하지 않고 브라우저 저장소에도 저장하지 않습니다.
 *  - 모든 DOM 표시는 createElement + textContent 로만 만듭니다(HTML 문자열 주입 없음).
 */
(function () {
  'use strict';

  var MAX_LEN = 200000;
  var CONTEXT = 26;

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

  /* ------------------------------------------------------------ 토큰화 */

  function tokenize(text) {
    return text.match(/\s+|[^\s]+/g) || [];
  }

  /* 숫자·날짜·금액·기간·퍼센트처럼 숫자로 시작하는 토큰인지 */
  function numericLike(tok) {
    return /^[제(]?\d[\d,.\/%:~+\-()]*/.test(tok);
  }

  /* ------------------------------------------------------------ Myers diff */

  function diffTokens(a, b) {
    var N = a.length;
    var M = b.length;
    if (N === 0 && M === 0) return [];
    if (N === 0) return b.map(function (t) { return { op: '+', text: t }; });
    if (M === 0) return a.map(function (t) { return { op: '-', text: t }; });

    var MAXD = N + M;
    var offset = MAXD;
    var v = new Int32Array(2 * MAXD + 1);
    var trace = [];
    var d, k, x, y;

    outer:
    for (d = 0; d <= MAXD; d++) {
      trace.push(v.slice());
      for (k = -d; k <= d; k += 2) {
        if (k === -d || (k !== d && v[offset + k - 1] < v[offset + k + 1])) {
          x = v[offset + k + 1];
        } else {
          x = v[offset + k - 1] + 1;
        }
        y = x - k;
        while (x < N && y < M && a[x] === b[y]) { x++; y++; }
        v[offset + k] = x;
        if (x >= N && y >= M) break outer;
      }
    }

    var ops = [];
    var px = N;
    var py = M;
    for (d = trace.length - 1; d >= 0; d--) {
      var vd = trace[d];
      k = px - py;
      var prevK;
      if (k === -d || (k !== d && vd[offset + k - 1] < vd[offset + k + 1])) prevK = k + 1;
      else prevK = k - 1;
      var prevX = vd[offset + prevK];
      var prevY = prevX - prevK;
      while (px > prevX && py > prevY) {
        ops.push({ op: '=', text: a[px - 1] });
        px--;
        py--;
      }
      if (d > 0) {
        if (px === prevX) {
          ops.push({ op: '+', text: b[py - 1] });
          py--;
        } else {
          ops.push({ op: '-', text: a[px - 1] });
          px--;
        }
      }
      px = prevX;
      py = prevY;
    }
    ops.reverse();
    return ops;
  }

  /* ------------------------------------------------------------ 변경 블록 분석 */

  function analyze(ops) {
    var blocks = [];
    var counts = { additions: 0, deletions: 0, numeric: [] };

    function pushEqual(text) {
      if (!text) return;
      var last = blocks[blocks.length - 1];
      if (last && last.kind === 'equal') last.text += text;
      else blocks.push({ kind: 'equal', text: text });
    }

    var i = 0;
    while (i < ops.length) {
      if (ops[i].op === '=') {
        var eq = '';
        while (i < ops.length && ops[i].op === '=') { eq += ops[i].text; i++; }
        pushEqual(eq);
        continue;
      }
      var blockOps = [];
      while (i < ops.length && ops[i].op !== '=') {
        blockOps.push({ op: ops[i].op, text: ops[i].text, num: false });
        i++;
      }
      var nonWs = blockOps.filter(function (o) { return !/^\s+$/.test(o.text); });
      if (!nonWs.length) {
        // 공백만 바뀐 부분은 변경으로 세지 않고 원문 흐름대로 둔다.
        pushEqual(blockOps.map(function (o) { return o.text; }).join(''));
        continue;
      }

      var delToks = nonWs.filter(function (o) { return o.op === '-'; });
      var insToks = nonWs.filter(function (o) { return o.op === '+'; });

      // 숫자로 시작하는 토큰이 같은 자리에서 다른 숫자 토큰으로 바뀐 짝을 먼저 찾는다.
      var di = 0;
      var ii = 0;
      while (di < delToks.length && ii < insToks.length
             && numericLike(delToks[di].text) && numericLike(insToks[ii].text)) {
        delToks[di].num = true;
        insToks[ii].num = true;
        counts.numeric.push({ from: delToks[di].text, to: insToks[ii].text });
        di++;
        ii++;
      }
      var remDel = delToks.slice(di);
      var remIns = insToks.slice(ii);
      if (remDel.length) counts.deletions += 1;
      if (remIns.length) counts.additions += 1;

      blocks.push({ kind: 'change', ops: blockOps });
    }

    return { blocks: blocks, counts: counts };
  }

  /* ------------------------------------------------------------ 렌더링 */

  function renderDiff(host, blocks, changedOnly) {
    clearEl(host);
    var list = [];
    var total = blocks.length;
    var hasChange = false;
    blocks.forEach(function (b) { if (b.kind === 'change') hasChange = true; });
    var only = changedOnly && hasChange;

    for (var i = 0; i < total; i++) {
      var b = blocks[i];
      if (b.kind === 'equal') {
        if (!only) { list.push({ kind: 'text', text: b.text }); continue; }
        var prevChange = i > 0 && blocks[i - 1].kind === 'change';
        var nextChange = i < total - 1 && blocks[i + 1].kind === 'change';
        if (!prevChange && !nextChange) continue;
        var txt = b.text;
        if (prevChange && nextChange) {
          if (txt.length <= CONTEXT * 2) list.push({ kind: 'text', text: txt });
          else list.push({ kind: 'text', text: txt.slice(0, CONTEXT) + ' … ' + txt.slice(-CONTEXT) });
        } else if (prevChange) {
          list.push({ kind: 'text', text: txt.length > CONTEXT ? txt.slice(0, CONTEXT) + ' …' : txt });
        } else {
          list.push({ kind: 'text', text: txt.length > CONTEXT ? '… ' + txt.slice(-CONTEXT) : txt });
        }
      } else {
        b.ops.forEach(function (o) {
          if (/^\s+$/.test(o.text)) {
            list.push({ kind: 'text', text: o.text });
          } else {
            list.push({ kind: o.op === '-' ? 'del' : 'ins', text: o.text, num: !!o.num });
          }
        });
      }
    }

    var idx = 0;
    while (idx < list.length) {
      var kind = list[idx].kind;
      var num = !!list[idx].num;
      var text = '';
      while (idx < list.length && list[idx].kind === kind && (!!list[idx].num) === num) {
        text += list[idx].text;
        idx++;
      }
      if (kind === 'text') {
        host.appendChild(document.createTextNode(text));
      } else {
        host.appendChild(make(kind === 'del' ? 'del' : 'ins', 'diff-' + kind + (num ? ' is-num' : ''), text));
      }
    }
  }

  function renderNumeric(counts) {
    var panel = $('diff-num-panel');
    var host = $('diff-num-list');
    if (!panel || !host) return;
    clearEl(host);
    counts.numeric.forEach(function (n) {
      var item = make('span', 'diff-num-item');
      item.appendChild(make('span', 'num-from', n.from));
      item.appendChild(make('span', 'num-arrow', '→'));
      item.appendChild(make('span', 'num-to', n.to));
      host.appendChild(item);
    });
    panel.hidden = counts.numeric.length === 0;
  }

  function reportText(blocks, counts) {
    var lines = [];
    lines.push('[계약서 수정본 비교 결과]');
    lines.push('추가 ' + counts.additions + '건 · 삭제 ' + counts.deletions + '건 · 숫자/날짜 변경 ' + counts.numeric.length + '건');
    if (counts.numeric.length) {
      lines.push('');
      lines.push('■ 숫자/날짜 변경');
      counts.numeric.forEach(function (n) { lines.push('- ' + n.from + ' → ' + n.to); });
    }
    var dels = [];
    var adds = [];
    blocks.forEach(function (b) {
      if (b.kind !== 'change') return;
      var d = '';
      var a = '';
      b.ops.forEach(function (o) {
        if (o.num || /^\s+$/.test(o.text)) {
          if (!o.num && /^\s+$/.test(o.text)) { d += o.text; a += o.text; }
          return;
        }
        if (o.op === '-') d += o.text;
        else a += o.text;
      });
      if (d.trim()) dels.push(d.trim());
      if (a.trim()) adds.push(a.trim());
    });
    if (dels.length) {
      lines.push('');
      lines.push('■ 삭제된 내용');
      dels.forEach(function (s) { lines.push('- ' + s); });
    }
    if (adds.length) {
      lines.push('');
      lines.push('■ 추가된 내용');
      adds.forEach(function (s) { lines.push('+ ' + s); });
    }
    if (!counts.additions && !counts.deletions && !counts.numeric.length) {
      lines.push('');
      lines.push('두 문서가 같습니다. 바뀐 내용이 없습니다.');
    }
    return lines.join('\n');
  }

  /* ------------------------------------------------------------ 상태 */

  var state = { report: '', hasResult: false };

  function setStatus(msg, isError) {
    var el = $('diff-copy-status');
    if (!el) return;
    el.textContent = msg || '';
    el.classList.toggle('is-error', !!isError);
  }

  function showEmpty(msg) {
    state.report = '';
    state.hasResult = false;
    $('result').hidden = true;
    clearEl($('diff-view'));
    clearEl($('diff-num-list'));
    var e = $('empty-msg');
    if (e) { e.textContent = msg; e.hidden = false; }
    document.documentElement.dataset.diffState = 'empty';
  }

  function run() {
    var ta = $('diff-a');
    var tb = $('diff-b');
    var a = ta ? ta.value : '';
    var b = tb ? tb.value : '';
    if (!a.trim() && !b.trim()) {
      showEmpty('비교할 초안과 수정본 텍스트를 입력하거나 파일을 불러와 주세요.');
      return;
    }
    if (a.length > MAX_LEN || b.length > MAX_LEN) {
      showEmpty('텍스트가 너무 깁니다(한쪽당 최대 20만 자). 나눠서 비교해 주세요.');
      return;
    }

    var ops = diffTokens(tokenize(a), tokenize(b));
    var result = analyze(ops);
    var blocks = result.blocks;
    var counts = result.counts;
    var totalChanges = counts.additions + counts.deletions + counts.numeric.length;

    $('diff-count-add').textContent = String(counts.additions);
    $('diff-count-del').textContent = String(counts.deletions);
    $('diff-count-num').textContent = String(counts.numeric.length);

    var line = '추가 ' + counts.additions + '건 · 삭제 ' + counts.deletions + '건 · 숫자/날짜 변경 ' + counts.numeric.length + '건';
    $('diff-summary-line').textContent = line;

    var same = $('diff-same-note');
    if (same) same.hidden = totalChanges !== 0;

    renderNumeric(counts);

    var changedOnly = $('diff-changed-only') && $('diff-changed-only').checked;
    renderDiff($('diff-view'), blocks, changedOnly);

    var note = $('diff-view-note');
    if (note) {
      if (!totalChanges) note.textContent = '두 문서의 내용이 같습니다.';
      else if (changedOnly) note.textContent = '달라진 곳 주변만 표시합니다. 체크를 끄면 전체 문서를 볼 수 있습니다.';
      else note.textContent = '달라진 부분만 보기 체크를 켜면 바뀐 곳 주변만 표시합니다.';
    }

    state.report = reportText(blocks, counts);
    state.hasResult = true;
    setStatus('');
    $('empty-msg').hidden = true;
    $('result').hidden = false;
    document.documentElement.dataset.diffState = 'ok';
  }

  /* ------------------------------------------------------------ 복사·인쇄 */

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

  function copyResult() {
    if (!state.hasResult) { setStatus('먼저 비교하기를 실행해 주세요.', true); return; }
    function done(ok) {
      if (ok) setStatus('비교 결과를 클립보드에 복사했습니다.');
      else setStatus('복사하지 못했습니다. 결과 상자를 길게 눌러 직접 복사해 주세요.', true);
    }
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(state.report)
        .then(function () { done(true); })
        .catch(function () { done(legacyCopy(state.report)); });
    } else {
      done(legacyCopy(state.report));
    }
  }

  function printResult() {
    if (!state.hasResult) { setStatus('먼저 비교하기를 실행해 주세요.', true); return; }
    window.print();
  }

  /* ------------------------------------------------------------ 파일 불러오기 */

  function bindFile(inputId, textareaId, nameId) {
    var input = $(inputId);
    var ta = $(textareaId);
    var nameEl = $(nameId);
    if (!input || !ta) return;
    input.addEventListener('change', function () {
      var f = input.files && input.files[0];
      if (!f) return;
      if (f.size > MAX_LEN * 3) {
        if (nameEl) nameEl.textContent = '파일이 너무 큽니다(약 1.5MB 이하 권장).';
        return;
      }
      var reader = new FileReader();
      reader.onload = function () {
        ta.value = String(reader.result || '');
        if (nameEl) nameEl.textContent = f.name + ' · ' + ta.value.length.toLocaleString() + '자 불러옴';
      };
      reader.onerror = function () {
        if (nameEl) nameEl.textContent = '파일을 읽지 못했습니다.';
      };
      reader.readAsText(f, 'utf-8');
    });
  }

  /* ------------------------------------------------------------ 예시 (금액·날짜만 바뀐 전세 계약서) */

  var SAMPLE_A = [
    '전세(임대차) 계약서 — 초안',
    '',
    '임대인: 홍길동 (서울특별시 강남구 역삼동)',
    '임차인: 김철수 (대전광역시 서구 둔산동)',
    '',
    '제1조 (목적) 임대인은 서울특별시 강남구 테헤란로 100, 00아파트 제1층 제101호를 임차인에게 전세로 임대한다.',
    '제2조 (보증금) 전세보증금은 금 250,000,000원으로 한다.',
    '계약금 25,000,000원은 계약 시 지급하고, 잔금 225,000,000원은 2027년 1월 15일에 지급한다.',
    '제3조 (존속기간) 임대차 기간은 2027년 1월 20일부터 2029년 1월 19일까지 24개월로 한다.',
    '제4조 (관리비) 월 관리비는 150,000원으로 하며, 수도·전기 요금은 임차인이 부담한다.',
    '제5조 (확정일자) 임대인은 계약 종료 후 보증금 반환 시까지 확정일자 부여에 협조한다.',
    '제6조 (특약) 임대인은 임대차 기간 중 보증금을 증액하지 않는다.'
  ].join('\n');

  var SAMPLE_B = [
    '전세(임대차) 계약서 — 초안',
    '',
    '임대인: 홍길동 (서울특별시 강남구 역삼동)',
    '임차인: 김철수 (대전광역시 서구 둔산동)',
    '',
    '제1조 (목적) 임대인은 서울특별시 강남구 테헤란로 100, 00아파트 제1층 제101호를 임차인에게 전세로 임대한다.',
    '제2조 (보증금) 전세보증금은 금 280,000,000원으로 한다.',
    '계약금 28,000,000원은 계약 시 지급하고, 잔금 252,000,000원은 2027년 1월 22일에 지급한다.',
    '제3조 (존속기간) 임대차 기간은 2027년 1월 27일부터 2029년 1월 26일까지 24개월로 한다.',
    '제4조 (관리비) 월 관리비는 160,000원으로 하며, 수도·전기 요금은 임차인이 부담한다.',
    '제5조 (확정일자) 임대인은 계약 종료 후 보증금 반환 시까지 확정일자 부여에 협조한다.',
    '제6조 (특약) 임대인은 임대차 기간 중 보증금을 증액하지 않는다.'
  ].join('\n');

  /* ------------------------------------------------------------ 초기화 */

  function init() {
    var ta = $('diff-a');
    if (!ta) return;

    var runBtn = $('diff-run-btn');
    var sampleBtn = $('diff-sample-btn');
    var clearBtn = $('diff-clear-btn');
    var copyBtn = $('diff-copy-btn');
    var printBtn = $('diff-print-btn');
    var onlyBox = $('diff-changed-only');

    if (runBtn) runBtn.addEventListener('click', run);
    if (sampleBtn) sampleBtn.addEventListener('click', function () {
      $('diff-a').value = SAMPLE_A;
      $('diff-b').value = SAMPLE_B;
      if ($('diff-a-file-name')) $('diff-a-file-name').textContent = '';
      if ($('diff-b-file-name')) $('diff-b-file-name').textContent = '';
      run();
    });
    if (clearBtn) clearBtn.addEventListener('click', function () {
      $('diff-a').value = '';
      $('diff-b').value = '';
      state.report = '';
      state.hasResult = false;
      ['diff-a-file', 'diff-b-file'].forEach(function (id) { if ($(id)) $(id).value = ''; });
      ['diff-a-file-name', 'diff-b-file-name'].forEach(function (id) { if ($(id)) $(id).textContent = ''; });
      if (onlyBox) onlyBox.checked = false;
      setStatus('');
      clearEl($('diff-view'));
      clearEl($('diff-num-list'));
      $('result').hidden = true;
      $('empty-msg').hidden = true;
      document.documentElement.dataset.diffState = 'idle';
      ta.focus();
    });
    if (copyBtn) copyBtn.addEventListener('click', copyResult);
    if (printBtn) printBtn.addEventListener('click', printResult);
    if (onlyBox) onlyBox.addEventListener('change', function () {
      if (state.hasResult) run();
    });

    bindFile('diff-a-file', 'diff-a', 'diff-a-file-name');
    bindFile('diff-b-file', 'diff-b', 'diff-b-file-name');

    document.documentElement.dataset.diffState = 'idle';
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
