/* 계약·서류 점검 가이드 — 특약 문구 복사 버튼
 * 문서 안의 .copy-btn[data-copy="대상 id"]를 누르면 해당 문구 상자의 글자를
 * 클립보드로 복사합니다. 외부 요청이나 저장은 하지 않습니다.
 */
(function () {
  'use strict';

  function readTarget(id) {
    var el = document.getElementById(id);
    if (!el) return '';
    return (el.textContent || '').replace(/\u00a0/g, ' ').trim();
  }

  function legacyCopy(text) {
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.top = '-1000px';
    ta.style.left = '0';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    var ok = false;
    try {
      ok = document.execCommand('copy');
    } catch (e) {
      ok = false;
    }
    document.body.removeChild(ta);
    return ok;
  }

  var status = document.getElementById('copy-status');
  var buttons = document.querySelectorAll('.copy-btn');
  Array.prototype.forEach.call(buttons, function (btn) {
    btn.addEventListener('click', function () {
      var text = readTarget(btn.getAttribute('data-copy'));
      if (!text) return;
      var original = btn.getAttribute('data-label') || btn.textContent;

      function report(ok) {
        btn.textContent = ok ? '복사됨 ✓' : '복사 실패 — 직접 선택';
        if (status) {
          status.textContent = ok
            ? '문구를 클립보드에 복사했습니다. 계약서 특약사항란에 붙여넣고 ○○ 부분을 채우세요.'
            : '브라우저가 복사를 막았습니다. 문구 상자를 길게 눌러 직접 선택해 복사해 주세요.';
          status.classList.toggle('is-error', !ok);
        }
        window.setTimeout(function () { btn.textContent = original; }, 1800);
      }

      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function' && window.isSecureContext) {
        navigator.clipboard.writeText(text).then(function () { report(true); }, function () { report(legacyCopy(text)); });
      } else {
        report(legacyCopy(text));
      }
    });
  });
})();
