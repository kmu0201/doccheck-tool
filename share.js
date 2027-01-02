/* 모두닷 계약·서류 점검 — 결과 공유 (공통 모듈)
 *
 *  - 결과 화면의 [data-share-tool] 버튼 하나로 "이 페이지 링크 + 한 줄 요약"을 공유합니다.
 *    · 모바일(navigator.share 지원): 기기 기본 공유 시트(제목 + 요약 + 주소)
 *    · 데스크톱(navigator.share 미지원): 클립보드에 복사 + 짧은 안내 토스트
 *  - 공유 문구에는 화면에 표시된 건수·비율·판정 같은 집계 수치만 넣습니다.
 *    붙여넣은 원문·파일 이름·개인정보는 읽지 않으며, 어떤 서버로도 보내지 않습니다.
 *  - DOM API(createElement·textContent)만 사용합니다. HTML 문자열 주입·eval·외부 요청 없음.
 */
(function () {
  'use strict';

  function $(id) { return document.getElementById(id); }

  function textOf(id) {
    var el = $(id);
    return el ? String(el.textContent || '').trim() : '';
  }

  function numOf(id) {
    var raw = textOf(id).replace(/[^0-9]/g, '');
    if (!raw) return null;
    var n = parseInt(raw, 10);
    return isFinite(n) ? n : null;
  }

  function resultOpen() {
    var r = $('result');
    return !!r && !r.hidden;
  }

  /* 도구별 공유 문구 — summary()는 화면의 집계 수치만 읽습니다(입력값·원문 미사용). */
  var CONFIG = {
    mask: {
      title: '개인정보 자동 가리기',
      desc: '주민번호·전화·이메일·계좌·카드번호를 브라우저에서 가려 주는 무료 도구',
      ready: resultOpen,
      summary: function () {
        var rows = document.querySelectorAll('#mask-detections-body tr').length;
        if (!rows) return '개인정보 패턴을 찾지 못했어요';
        var mode = document.querySelector('input[name="mask-mode"]:checked');
        var modeLabel = (mode && mode.value === 'full') ? '완전 가림' : '부분 가림';
        return '개인정보 ' + rows + '건을 ' + modeLabel + '으로 가렸어요';
      }
    },
    diff: {
      title: '계약서 수정본 비교기',
      desc: '초안과 수정본에서 바뀐 문장과 금액·날짜를 표시하는 무료 도구',
      ready: resultOpen,
      summary: function () {
        var add = numOf('diff-count-add'), del = numOf('diff-count-del'), num = numOf('diff-count-num');
        if (add === null || del === null || num === null) return '';
        if (add + del + num === 0) return '두 문서에 바뀐 부분이 없어요';
        return '추가 ' + add + '건 · 삭제 ' + del + '건 · 숫자·날짜 변경 ' + num + '건';
      }
    },
    'jeonse-safety': {
      title: '전세보증금 안전도 점검',
      desc: '전세가율·선순위 부담률·보증보험 가입 가능성을 참고 판정하는 무료 도구',
      ready: resultOpen,
      summary: function () {
        var ratio = textOf('js-ratio'), burden = textOf('js-burden'), label = textOf('js-light-text');
        if (!ratio || !burden || !label) return '';
        return '전세가율 ' + ratio + ' · 선순위 포함 부담률 ' + burden + ' · 판정 ' + label;
      }
    },
    'resume-check': {
      title: '이력서·자소서 민감정보 검사기',
      desc: '이력서에서 민감정보 노출·회사명 불일치·문장 실수를 찾아 주는 무료 도구',
      ready: resultOpen,
      summary: function () {
        var sens = numOf('rc-count-sensitive'), comp = numOf('rc-count-company'), style = numOf('rc-count-style');
        if (sens === null || comp === null || style === null) return '';
        return '민감정보 ' + sens + '곳 · 회사명 확인 ' + comp + '건 · 문장·표기 ' + style + '건';
      }
    }
  };

  function pageUrl() {
    return location.origin + location.pathname;
  }

  function buildShare(key) {
    var cfg = CONFIG[key];
    var url = pageUrl();
    var summary = '';
    try { summary = String(cfg.summary() || ''); } catch (e) { summary = ''; }
    summary = summary.replace(/\s+/g, ' ').trim().slice(0, 140) || cfg.desc;
    return {
      title: cfg.title,
      text: '[' + cfg.title + '] ' + summary,
      url: url,
      clipboard: '[' + cfg.title + '] ' + summary + '\n' + url
    };
  }

  function isReady(key) {
    var cfg = CONFIG[key];
    if (!cfg) return false;
    try { return !!cfg.ready(); } catch (e) { return false; }
  }

  /* ---------- 클립보드 복사 ---------- */
  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.className = 'share-copy-proxy';
    ta.textContent = text;
    ta.setAttribute('readonly', '');
    ta.setAttribute('aria-hidden', 'true');
    ta.setAttribute('tabindex', '-1');
    document.body.appendChild(ta);
    var ok = false;
    try {
      ta.select();
      ok = !!document.execCommand('copy');
    } catch (e) { ok = false; }
    if (ta.parentNode) ta.parentNode.removeChild(ta);
    return ok;
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText && window.isSecureContext) {
      return navigator.clipboard.writeText(text).then(
        function () { return true; },
        function () { return legacyCopy(text); }
      );
    }
    return Promise.resolve(legacyCopy(text));
  }

  /* ---------- 안내 토스트 ---------- */
  var toastEl = null;
  var toastTimer = null;

  function showToast(message) {
    if (!toastEl) {
      toastEl = document.createElement('div');
      toastEl.id = 'share-toast';
      toastEl.className = 'share-toast';
      toastEl.setAttribute('role', 'status');
      toastEl.setAttribute('aria-live', 'polite');
      document.body.appendChild(toastEl);
    }
    toastEl.textContent = message;
    toastEl.classList.add('is-show');
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      toastEl.classList.remove('is-show');
    }, 2200);
  }

  function copyResult(data) {
    copyText(data.clipboard).then(function (ok) {
      if (ok) showToast('링크와 요약을 복사했어요');
      else showToast('자동 복사가 안 됐어요. 주소창의 링크를 직접 복사해 주세요.');
    });
  }

  function onShareClick(btn) {
    var key = btn.getAttribute('data-share-tool');
    if (!CONFIG[key]) return;
    if (!isReady(key)) {
      showToast('결과가 나오면 공유할 수 있어요.');
      return;
    }
    var data = buildShare(key);
    if (typeof navigator.share === 'function') {
      navigator.share({ title: data.title + ' — 모두닷', text: data.text, url: data.url })
        .catch(function (err) {
          if (err && err.name === 'AbortError') return; /* 사용자가 공유 시트를 닫음 */
          copyResult(data); /* 공유 시트를 못 열면 클립보드 복사로 대체 */
        });
    } else {
      copyResult(data);
    }
  }

  var buttons = [];
  function sync() {
    buttons.forEach(function (btn) {
      var hide = !isReady(btn.getAttribute('data-share-tool'));
      if (btn.hidden !== hide) btn.hidden = hide;
    });
  }

  function init() {
    buttons = Array.prototype.slice.call(document.querySelectorAll('[data-share-tool]'));
    buttons.forEach(function (btn) {
      btn.addEventListener('click', function () { onShareClick(btn); });
    });
    sync();
    if (typeof MutationObserver === 'function') {
      var mo = new MutationObserver(sync);
      mo.observe(document.body, {
        attributes: true, subtree: true,
        attributeFilter: ['hidden', 'data-share-summary']
      });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
