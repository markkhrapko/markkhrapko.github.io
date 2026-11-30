/* This page is published locked: its words are in a sealed file beside it (page.bin) that opens only with the key
   carried at the end of its full link, after the # (that part of a link is never sent to a server). Without the key
   there is nothing here to read, in the page or in the repository it is served from. Given the key, it shows them. */
(function () {
  'use strict';
  var box = document.getElementById('post'), opened = false;
  if (!box) return;
  // (The address is read once, when the page loads. When the full link is put into a tab that already shows this
  // page locked, or the reader steps back to it, a browser only changes the part after the # and loads nothing, so
  // the page stayed locked for a reader who had just handed it the key. While the page is not open, a change
  // there loads it again.)
  window.addEventListener('hashchange', function () { if (!opened) window.location.reload(); });
  function shut() {
    box.textContent = '';
    var p = document.createElement('p');
    p.className = 'locked';
    p.textContent = 'This page opens with its full link.';
    box.appendChild(p);
  }
  var m = /[#&]k=([A-Za-z0-9_-]{43})(?:&|$)/.exec(window.location.hash);
  if (!m || !window.crypto || !window.crypto.subtle || !window.fetch || !window.TextDecoder || !window.Promise) { shut(); return; }

  function bytes(s) {                    // base64url to bytes
    var b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='), a = new Uint8Array(b.length), i;
    for (i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
    return a;
  }

  // the sealed file: 12 bytes that make each sealing different, then the contents under AES-256-GCM (which also
  // refuses a wrong key or a damaged file instead of giving back rubbish)
  crypto.subtle.importKey('raw', bytes(m[1]), { name: 'AES-GCM' }, false, ['decrypt']).then(function (key) {
    return fetch(box.getAttribute('data-page')).then(function (r) {
      if (!r.ok) throw new Error('page ' + r.status);
      return r.arrayBuffer();
    }).then(function (buf) {
      var a = new Uint8Array(buf);
      return crypto.subtle.decrypt({ name: 'AES-GCM', iv: a.subarray(0, 12) }, key, a.subarray(12));
    }).then(function (plain) {
      var page = JSON.parse(new TextDecoder().decode(new Uint8Array(plain)));
      document.title = page.title;
      box.innerHTML = page.html;
      opened = true;
    });
  }).catch(function () {
    // (a wrong key, a damaged file, a file that did not arrive: the page says how it opens)
    if (!opened) shut();
  });
})();
