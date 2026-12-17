// ClawdKit uninstall feedback page (served by GitHub Pages).
// The extension opens docs/feedback.html?v=<version>&b=<chrome|firefox>&id=<extension id>
// when it is removed. Answers are sent to a Google Apps Script endpoint
// (source in tools/uninstall-feedback/Code.gs) that saves them to a private Sheet.
(function () {
  'use strict';

  var ENDPOINT = 'https://script.google.com/macros/s/AKfycbzkBFGzR3hKEk0l9feD3OkflBz9hHm7RCY32onKgXjGTVE0JKy9S_QlBtB4HJvEa9Do/exec';

  // Only accept the values the extension really sends
  var params = new URLSearchParams(location.search);
  var meta = {
    version: /^[0-9.]{1,20}$/.test(params.get('v') || '') ? params.get('v') : '',
    browser: /^(chrome|firefox)$/.test(params.get('b') || '') ? params.get('b') : '',
    extId: /^[A-Za-z0-9{}@._-]{1,64}$/.test(params.get('id') || '') ? params.get('id') : ''
  };

  var form = document.getElementById('fb');
  var err = document.getElementById('err');
  var send = document.getElementById('send');

  if (meta.version) document.getElementById('verNote').textContent = ' (' + meta.version + ')';

  function showError(msg) {
    err.textContent = msg;
    err.hidden = false;
    send.disabled = false;
    send.textContent = 'Send feedback';
  }

  function showThanks() {
    document.getElementById('formView').hidden = true;
    document.getElementById('thanks').hidden = false;
    var url = '';
    if (meta.browser === 'firefox' && meta.extId) url = 'https://addons.mozilla.org/firefox/addon/' + encodeURIComponent(meta.extId) + '/';
    else if (meta.browser === 'chrome' && /^[a-p]{32}$/.test(meta.extId)) url = 'https://chromewebstore.google.com/detail/' + meta.extId;
    if (!url) return;
    var p = document.getElementById('reinstall');
    p.appendChild(document.createTextNode('Changed your mind? '));
    var a = document.createElement('a');
    a.href = url;
    a.textContent = 'Reinstall ClawdKit';
    p.appendChild(a);
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    err.hidden = true;
    var data = {
      reasons: Array.prototype.map.call(form.querySelectorAll('input[name=reasons]:checked'), function (c) { return c.value; }),
      details: form.details.value,
      email: form.email.value.trim(),
      website: form.website.value,
      version: meta.version,
      browser: meta.browser
    };
    if (!data.reasons.length && !data.details.trim()) return showError('Pick a reason or write a few words first.');
    if (data.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(data.email)) return showError("That email address doesn't look right.");

    send.disabled = true;
    send.textContent = 'Sending...';
    // A text/plain body keeps this a simple request, so the browser skips the CORS preflight Apps Script can't answer
    fetch(ENDPOINT, { method: 'POST', body: JSON.stringify(data), redirect: 'follow' })
      .then(function (r) { return r.json(); })
      .then(function (res) {
        if (res && res.ok) showThanks();
        else showError((res && res.error) || 'Something went wrong. Please try again.');
      })
      .catch(function () { showError('Could not send right now. Please check your connection and try again.'); });
  });
})();
