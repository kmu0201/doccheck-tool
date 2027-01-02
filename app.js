/* 모두닷 계약·서류 점검 — 화면 동작
 *
 *  - 종류별 페이지(<body data-template="registry">)에서 템플릿(window.DocCheckTemplates[id])을 읽어
 *    입력 필드·점검 결과·원문 하이라이트를 그립니다.
 *  - 모든 DOM 표시는 createElement + textContent 로만 만듭니다(HTML 문자열 주입 없음).
 *  - 붙여넣은 텍스트는 서버로 보내지 않습니다. "이 기기에 임시 저장"을 켠 경우에만 localStorage에 둡니다.
 */
(function () {
  'use strict';

  var C = window.DocCheckCore;
  var T = window.DocCheckTemplates || {};
  var body = document.body;
  var templateId = body ? (body.getAttribute('data-template') || '') : '';
  var template = T[templateId];
  if (!C || !template) return;

  var DRAFT_PREFIX = 'modudot-doccheck-draft-v1:';

  function $(id) { return document.getElementById(id); }

  function make(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  function clearEl(parent) {
    while (parent && parent.firstChild) parent.removeChild(parent.firstChild);
  }

  function safeStorageGet(key) {
    try { return window.localStorage.getItem(key); } catch (e) { return null; }
  }
  function safeStorageSet(key, val) {
    try { window.localStorage.setItem(key, val); return true; } catch (e) { return false; }
  }
  function safeStorageRemove(key) {
    try { window.localStorage.removeItem(key); } catch (e) { return false; }
  }

  function sourceLink(url, label) {
    var a = make('a', 'src-link', label || '출처 보기');
    a.href = url;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    return a;
  }

  function severityClass(sev) {
    if (sev === '높음') return 'high';
    if (sev === '중간') return 'mid';
    if (sev === '낮음') return 'low';
    return 'info';
  }

  function sevBadge(sev) {
    var cls = 'sev-badge sev-' + (sev === '필수' ? 'essential' : sev === '권장' ? 'recommended' : sev === '확인' ? 'check' : severityClass(sev));
    return make('span', cls, sev);
  }

  /* ------------------------------------------------------------ 입력 필드 */

  var inputEls = {};

  function renderInputs() {
    var host = $('extra-inputs');
    if (!host) return;
    clearEl(host);
    (template.inputs || []).forEach(function (inp) {
      var wrap = make('div', 'field-group');
      var label = make('label', null, inp.label);
      label.setAttribute('for', 'inp-' + inp.id);
      wrap.appendChild(label);
      var input = document.createElement('input');
      input.type = inp.type === 'number' ? 'text' : (inp.type || 'text');
      if (inp.type === 'number') input.inputMode = 'numeric';
      input.id = 'inp-' + inp.id;
      input.autocomplete = 'off';
      input.spellcheck = false;
      if (inp.placeholder) input.placeholder = inp.placeholder;
      wrap.appendChild(input);
      if (inp.help) wrap.appendChild(make('p', 'field-hint', inp.help));
      host.appendChild(wrap);
      inputEls[inp.id] = input;
    });
  }

  function collectInputs() {
    var out = {};
    Object.keys(inputEls).forEach(function (k) { out[k] = inputEls[k].value; });
    return out;
  }

  function applyInputs(values) {
    Object.keys(inputEls).forEach(function (k) {
      if (values && values[k] != null) inputEls[k].value = values[k];
    });
  }

  /* ------------------------------------------------------------ 하이라이트 */

  var HL_KIND_CLASS = {
    essential: 'hl-essential',
    found: 'hl-found',
    high: 'hl-high',
    mid: 'hl-mid',
    low: 'hl-low',
    info: 'hl-info',
    check: 'hl-check'
  };

  function buildMarks(result, text) {
    var marks = [];
    result.items.forEach(function (it) {
      if (it.status !== 'found') return;
      it._hlIds = [];
      it.matches.forEach(function (m, i) {
        var hid = 'item-' + it.id + '-' + i;
        it._hlIds.push(hid);
        marks.push({ start: m.start, end: m.end, kind: it.severity === '필수' ? 'essential' : 'found', hid: hid });
      });
    });
    result.risks.forEach(function (r) {
      r._hlIds = [];
      r.matches.forEach(function (m, i) {
        var hid = 'risk-' + r.id + '-' + i;
        r._hlIds.push(hid);
        marks.push({ start: m.start, end: m.end, kind: severityClass(r.severity), hid: hid });
      });
    });
    result.extraChecks.forEach(function (c) {
      c._hlIds = [];
      (c.matches || []).forEach(function (m, i) {
        var hid = 'check-' + c.id + '-' + i;
        c._hlIds.push(hid);
        marks.push({ start: m.start, end: m.end, kind: 'check', hid: hid });
      });
    });

    marks.forEach(function (m) {
      m.start = Math.max(0, Math.min(m.start, text.length));
      m.end = Math.max(0, Math.min(m.end, text.length));
      if (m.end <= m.start) m.end = Math.min(text.length, m.start + 1);
    });
    marks.sort(function (a, b) {
      if (a.start !== b.start) return a.start - b.start;
      return (b.end - b.start) - (a.end - a.start);
    });
    var out = [];
    var lastEnd = 0;
    marks.forEach(function (m) {
      if (m.start < lastEnd) return;
      out.push(m);
      lastEnd = m.end;
    });
    return out;
  }

  function renderHighlight(text, marks) {
    var host = $('doc-highlight');
    if (!host) return;
    clearEl(host);
    var pos = 0;
    marks.forEach(function (m) {
      if (m.start > pos) host.appendChild(document.createTextNode(text.slice(pos, m.start)));
      var mark = document.createElement('mark');
      mark.className = 'hl ' + (HL_KIND_CLASS[m.kind] || 'hl-found');
      mark.id = 'hl-' + m.hid;
      mark.setAttribute('data-hl-id', m.hid);
      mark.textContent = text.slice(m.start, m.end);
      host.appendChild(mark);
      pos = m.end;
    });
    if (pos < text.length) host.appendChild(document.createTextNode(text.slice(pos)));
    var count = $('hl-count');
    if (count) count.textContent = String(marks.length);
  }

  function jumpTo(hid) {
    var el = document.getElementById('hl-' + hid);
    if (!el) return;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.classList.remove('hl-flash');
    void el.offsetWidth;
    el.classList.add('hl-flash');
  }

  /* ------------------------------------------------------------ 결과 카드 */

  function makeCard(kind, opts) {
    var card = make('article', 'result-card ' + kind);
    if (opts.itemId) card.setAttribute('data-item-id', opts.itemId);
    if (opts.status) card.setAttribute('data-status', opts.status);
    var head = make('div', 'card-head');
    if (opts.badges) opts.badges.forEach(function (b) { head.appendChild(b); });
    card.appendChild(head);

    var h3 = make('h3', 'card-title', opts.title);
    card.appendChild(h3);

    if (opts.why) card.appendChild(make('p', 'card-why', opts.why));

    if (opts.details && opts.details.length) {
      var ul = make('ul', 'card-details');
      opts.details.forEach(function (d) { ul.appendChild(make('li', null, d)); });
      card.appendChild(ul);
    }

    if (opts.check) {
      var box = make('div', 'card-check');
      box.appendChild(make('strong', null, '직접 확인할 것'));
      box.appendChild(make('p', null, opts.check));
      card.appendChild(box);
    }

    if (opts.law || opts.source) {
      var meta = make('p', 'card-source');
      if (opts.law) meta.appendChild(make('span', 'card-law', '근거: ' + opts.law));
      if (opts.source) {
        if (opts.law) meta.appendChild(document.createTextNode(' · '));
        meta.appendChild(sourceLink(opts.source, '공식 출처'));
      }
      card.appendChild(meta);
    }

    if (opts.hlIds && opts.hlIds.length) {
      var btn = make('button', 'card-jump', '원문에서 보기 ↓');
      btn.type = 'button';
      btn.addEventListener('click', function () { jumpTo(opts.hlIds[0]); });
      card.appendChild(btn);
    }
    return card;
  }

  function renderSummary(result) {
    var host = $('summary');
    if (!host) return;
    clearEl(host);
    var chips = make('div', 'summary-chips');

    function chip(cls, label, count, id) {
      var c = make('div', 'sum-chip ' + cls);
      c.appendChild(make('span', 'dot', ''));
      c.appendChild(make('span', 'sum-label', label));
      var b = make('b', null, String(count));
      if (id) b.id = id;
      c.appendChild(b);
      c.appendChild(make('span', 'sum-unit', '건'));
      return c;
    }
    chips.appendChild(chip('sum-missing', '필수 누락', result.summary.essentialMissing, 'sum-missing'));
    chips.appendChild(chip('sum-risk', '위험 문구', result.summary.riskCount, 'sum-risk'));
    chips.appendChild(chip('sum-check', '직접 확인', result.summary.checkCount, 'sum-check'));
    host.appendChild(chips);

    var found = result.summary.found;
    var total = result.items.length;
    host.appendChild(make('p', 'summary-line',
      '필수·권장 항목 ' + total + '개 중 ' + found + '개를 이 텍스트에서 찾았습니다. "못 찾음"은 글자 그대로 없다는 뜻이 아니라 이 텍스트에서 찾지 못했다는 뜻입니다.'));
    host.appendChild(make('p', 'summary-legend', '색 점: 빨강 = 필수 조항 못 찾음 · 주황 = 위험 문구 · 파랑 = 직접 확인'));
  }

  function pctOrDash(p) { return C.formatPct(p); }

  function renderRegistry(result) {
    var panel = $('registry-panel');
    if (!panel) return;
    clearEl(panel);
    var reg = result.registry;
    if (!reg) { panel.hidden = true; return; }
    panel.hidden = false;

    panel.appendChild(make('h3', 'reg-title', '등기부 분석 결과'));
    if (reg.isRegistry === false) {
      panel.appendChild(make('p', 'reg-warn', '등기부등본 텍스트로 보이지 않습니다. 표제부·갑구·을구가 들어간 등기사항전부증명서(말소사항 포함) 텍스트를 붙여넣어 주세요.'));
      return;
    }

    var table = make('dl', 'reg-table');
    function row(label, value, cls) {
      var d = make('div', 'reg-row' + (cls ? ' ' + cls : ''));
      d.appendChild(make('dt', null, label));
      d.appendChild(make('dd', null, value));
      table.appendChild(d);
    }

    row('현재 소유자 (갑구)', reg.owner ? reg.owner.name + (reg.owner.masked ? ' (이름 일부 가림)' : '') + (reg.owner.share ? ' · 지분 ' + reg.owner.share : '') : '찾지 못함', reg.owner ? '' : 'reg-bad');
    if (reg.landlord.checked) {
      row('소유자–임대인 대조', reg.landlord.matched === true ? '일치' : (reg.landlord.masked ? '이름 일부 가려져 대조 필요' : '불일치 — 확인 필요'), reg.landlord.matched === true ? 'reg-ok' : 'reg-bad');
    } else {
      row('소유자–임대인 대조', '임대인 이름을 입력하면 대조합니다', 'reg-muted');
    }
    row('근저당권 채권최고액 합계 (유효)', C.formatWon(reg.mortgageTotal) + (reg.mortgages.length ? ' (' + reg.mortgages.length + '건)' : ''));
    row('등기된 전세권 전세금 (유효)', C.formatWon(reg.jeonseRightTotal) + (reg.jeonseRights.length ? ' (' + reg.jeonseRights.length + '건)' : ''));
    row('선순위 전세보증금 합계 (입력값)', C.formatWon(reg.inputs.seniorDeposit));
    row('선순위 합계', C.formatWon(reg.seniorTotal));
    row('내 보증금', reg.inputs.deposit > 0 ? C.formatWon(reg.inputs.deposit) : '보증금을 입력하면 계산합니다', reg.inputs.deposit > 0 ? '' : 'reg-muted');

    if (reg.ratio) {
      row('내 보증금 대비 선순위 채권 비율 (선순위 합계 ÷ 보증금)', pctOrDash(reg.ratio.seniorToDepositPct), 'reg-ratio');
      row('선순위 채권 대비 보증금 비율 (보증금 ÷ 선순위 합계)', pctOrDash(reg.ratio.depositToSeniorPct), 'reg-ratio');
    }
    if (reg.transactionValue) {
      row('등기부에 적힌 거래가액 (과거 매매가, 참고)', C.formatWon(reg.transactionValue));
    }
    panel.appendChild(table);

    var exp = make('div', 'reg-explain');
    if (reg.ratio) {
      if (reg.seniorTotal === 0) {
        exp.appendChild(make('p', null, '등기부에서 유효한 근저당권·전세권을 찾지 못했고 입력한 선순위 보증금도 0원입니다. 다만 등기부에 보이지 않는 빚(임대인의 다른 채무·국세·지방세 체납, 다가구 다른 세입자 보증금)은 따로 확인해야 합니다.'));
      } else {
        exp.appendChild(make('p', null, '"내 보증금 대비 선순위 채권 비율"(선순위 합계 ÷ 보증금)이 높을수록, 경매 때 내 보증금보다 먼저 배당받을 선순위 채권이 크다는 뜻이어서 보증금 반환 위험이 커집니다. 반대로 "선순위 채권 대비 보증금 비율"(보증금 ÷ 선순위 합계)이 높을수록 선순위 채권에 비해 내 보증금이 크다는 뜻입니다.'));
      }
    }
    exp.appendChild(make('p', 'reg-caveat', '이 비율은 공식적인 안전 기준값이 아닙니다. 실제 위험은 집값(시세)과 비교해야 알 수 있는데, 이 도구는 시세를 모르므로 그 계산은 하지 않습니다. 예를 들어 HUG 전세보증금반환보증은 선순위 채권과 보증금의 합이 주택가격의 담보인정비율 이내인지 등의 조건을 따로 봅니다.'));
    panel.appendChild(exp);

    // 유효 등기 기록 목록
    var entryWrap = make('div', 'reg-entries');
    entryWrap.appendChild(make('h4', null, '유효한 등기 기록 (말소 제외)'));
    var gapEul = reg.active.filter(function (e) { return e.section !== 'title'; });
    if (!gapEul.length) {
      entryWrap.appendChild(make('p', 'reg-muted', '갑구·을구에서 유효한 등기 기록을 찾지 못했습니다.'));
    } else {
      var ol = make('ol', 'reg-entry-list');
      gapEul.forEach(function (e) {
        var li = make('li', 'reg-entry');
        li.appendChild(make('span', 'entry-rank', (e.rank ? e.rank + '번' : '') + ' ' + e.purpose));
        var detail = [];
        if (e.maxClaim) detail.push('채권최고액 ' + C.formatWon(e.maxClaim));
        if (e.jeonseAmount) detail.push('전세금 ' + C.formatWon(e.jeonseAmount));
        if (e.debtor) detail.push('채무자 ' + e.debtor);
        if (e.creditor) detail.push('권리자 ' + e.creditor);
        if (e.owners && e.owners.length) detail.push('소유자 ' + e.owners.join(', '));
        if (e.received) detail.push(e.received);
        if (detail.length) li.appendChild(make('span', 'entry-detail', detail.join(' · ')));
        ol.appendChild(li);
      });
      entryWrap.appendChild(ol);
    }
    if (reg.canceled.length) {
      entryWrap.appendChild(make('p', 'reg-muted', '말소된 기록 ' + reg.canceled.length + '건은 현재 효력이 없어 위험 문구와 합계에서 제외했습니다.'));
    }
    panel.appendChild(entryWrap);

    if (result.notes && result.notes.length) {
      var notes = make('ul', 'reg-notes');
      result.notes.forEach(function (n) { notes.appendChild(make('li', null, n)); });
      panel.appendChild(notes);
    }
  }

  function renderItems(result) {
    var host = $('items-list');
    if (!host) return;
    clearEl(host);
    result.items.forEach(function (it) {
      var found = it.status === 'found';
      var badges = [
        make('span', 'status-badge ' + (found ? 'st-found' : 'st-missing'), found ? '찾음' : '못 찾음'),
        sevBadge(it.severity)
      ];
      var card = makeCard('item-card', {
        itemId: it.id,
        status: found ? 'found' : 'missing',
        badges: badges,
        title: (it.id === 'fixed_date' ? '📌 ' : '') + it.label,
        why: it.why + (found ? '' : ' — 이 텍스트에서 찾지 못했습니다. 실제로 없다는 뜻은 아니므로 직접 확인하세요.'),
        check: it.check,
        law: it.law,
        source: it.source,
        hlIds: it._hlIds
      });
      host.appendChild(card);
    });
  }

  function renderRisks(result) {
    var host = $('risks-list');
    if (!host) return;
    clearEl(host);
    if (!result.risks.length) {
      host.appendChild(make('p', 'empty-note', '이 텍스트에서 규칙에 걸린 위험 문구를 찾지 못했습니다. 없다는 뜻이 아니므로 아래 "직접 확인할 것"을 함께 보세요.'));
      return;
    }
    result.risks.forEach(function (r) {
      var badges = [
        make('span', 'risk-badge risk-' + severityClass(r.severity), '위험 ' + r.severity),
        make('span', 'match-count', r.matches.length + '곳 일치')
      ];
      var card = makeCard('risk-card', {
        itemId: r.id,
        status: r.severity,
        badges: badges,
        title: r.label,
        why: r.why,
        details: r.details,
        check: r.check,
        law: r.law,
        source: r.source,
        hlIds: r._hlIds
      });
      host.appendChild(card);
    });
  }

  function renderChecks(result) {
    var host = $('checks-list');
    if (!host) return;
    clearEl(host);
    if (!result.extraChecks.length) {
      host.hidden = true;
      return;
    }
    host.hidden = false;
    result.extraChecks.forEach(function (c) {
      var card = makeCard('check-card', {
        itemId: c.id,
        status: 'check',
        badges: [make('span', 'status-badge st-check', '직접 확인')],
        title: c.label,
        why: c.why,
        check: c.check,
        hlIds: c._hlIds
      });
      host.appendChild(card);
    });
  }

  /* ------------------------------------------------------------ 실행 */

  function analyzeNow() {
    var ta = $('doc-text');
    var text = ta ? ta.value : '';
    var result = C.analyze(template, text, collectInputs());

    var resultEl = $('result');
    var emptyEl = $('empty-msg');
    if (result.empty) {
      if (resultEl) resultEl.hidden = true;
      if (emptyEl) { emptyEl.hidden = false; emptyEl.textContent = '점검할 서류 텍스트를 위 입력란에 붙여넣어 주세요. 이미지·스캔본은 읽지 못하고, 복사한 텍스트만 사용합니다.'; }
      document.documentElement.dataset.docState = 'empty';
      saveDraftIfOn();
      return;
    }
    if (emptyEl) emptyEl.hidden = true;
    if (resultEl) resultEl.hidden = false;

    var normalized = C.normalizeText(text);
    var marks = buildMarks(result, normalized);

    renderSummary(result);
    renderRegistry(result);
    renderItems(result);
    renderRisks(result);
    renderChecks(result);
    renderHighlight(normalized, marks);

    var scroll = $('result');
    if (scroll && scroll.scrollIntoView) scroll.scrollIntoView({ behavior: 'smooth', block: 'start' });
    document.documentElement.dataset.docState = 'ok';
    saveDraftIfOn();
  }

  /* ------------------------------------------------------------ 임시 저장(localStorage) */

  var draftKey = DRAFT_PREFIX + templateId;

  function saveDraftIfOn() {
    var cb = $('save-local');
    if (!cb || !cb.checked) return;
    var ta = $('doc-text');
    try {
      safeStorageSet(draftKey, JSON.stringify({ text: ta ? ta.value : '', inputs: collectInputs(), savedAt: new Date().toISOString() }));
    } catch (e) { /* 저장 실패해도 점검은 계속 */ }
  }

  function clearDraft() {
    safeStorageRemove(draftKey);
  }

  function restoreDraft() {
    var raw = safeStorageGet(draftKey);
    if (!raw) return;
    try {
      var data = JSON.parse(raw);
      var ta = $('doc-text');
      if (ta && typeof data.text === 'string') ta.value = data.text;
      applyInputs(data.inputs || {});
      var cb = $('save-local');
      if (cb) cb.checked = true;
    } catch (e) { clearDraft(); }
  }

  /* ------------------------------------------------------------ 초기화 */

  function init() {
    renderInputs();

    var ta = $('doc-text');
    var cb = $('save-local');
    var analyzeBtn = $('analyze-btn');
    var sampleBtn = $('sample-btn');
    var clearBtn = $('clear-btn');

    restoreDraft();

    if (analyzeBtn) analyzeBtn.addEventListener('click', analyzeNow);
    if (sampleBtn) sampleBtn.addEventListener('click', function () {
      if (ta) ta.value = template.sample || '';
      if (template.id === 'registry') {
        if (inputEls.deposit) inputEls.deposit.value = '200000000';
        if (inputEls.senior_deposit) inputEls.senior_deposit.value = '';
        if (inputEls.landlord) inputEls.landlord.value = '홍길동';
      }
      analyzeNow();
    });
    if (clearBtn) clearBtn.addEventListener('click', function () {
      if (ta) ta.value = '';
      Object.keys(inputEls).forEach(function (k) { inputEls[k].value = ''; });
      if (cb) cb.checked = false;
      clearDraft();
      var resultEl = $('result');
      if (resultEl) resultEl.hidden = true;
      var emptyEl = $('empty-msg');
      if (emptyEl) emptyEl.hidden = true;
      document.documentElement.dataset.docState = 'idle';
    });
    if (cb) cb.addEventListener('change', function () {
      if (cb.checked) saveDraftIfOn(); else clearDraft();
    });
    if (ta) ta.addEventListener('input', function () { if (cb && cb.checked) saveDraftIfOn(); });
    Object.keys(inputEls).forEach(function (k) {
      inputEls[k].addEventListener('input', function () { if (cb && cb.checked) saveDraftIfOn(); });
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
