/* This page is published locked: its words and pictures are in two sealed files beside it (page.bin, pictures.bin)
   that open only with the key carried at the end of its full link, after the # (that part of a link is never sent to
   a server). Without the key there is nothing here to read, in the page or in the repository it is served from.
   With it: the text is put in first, the pictures follow, and then post.js is started. */
(function () {
  'use strict';
  var box = document.getElementById('post');
  if (!box) return;
  function shut() {
    box.textContent = '';
    var p = document.createElement('p');
    p.className = 'locked';
    p.textContent = 'This page opens with its full link.';
    box.appendChild(p);
  }
  var m = /[#&]k=([A-Za-z0-9_-]{43})(?:&|$)/.exec(window.location.hash);
  if (!m || !window.crypto || !window.crypto.subtle || !window.fetch || !window.TextDecoder) { shut(); return; }

  function bytes(s) {                    // base64url to bytes
    var b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '='), a = new Uint8Array(b.length), i;
    for (i = 0; i < b.length; i++) a[i] = b.charCodeAt(i);
    return a;
  }
  // a sealed file: 12 bytes that make each sealing different, then the contents under AES-256-GCM (which also
  // refuses a wrong key or a damaged file instead of giving back rubbish)
  function unseal(key, url) {
    return fetch(url).then(function (r) {
      if (!r.ok) throw new Error(url + ' ' + r.status);
      return r.arrayBuffer();
    }).then(function (buf) {
      var a = new Uint8Array(buf);
      return crypto.subtle.decrypt({ name: 'AES-GCM', iv: a.subarray(0, 12) }, key, a.subarray(12));
    }).then(function (plain) { return new Uint8Array(plain); });
  }

  crypto.subtle.importKey('raw', bytes(m[1]), { name: 'AES-GCM' }, false, ['decrypt']).then(function (key) {
    return unseal(key, box.getAttribute('data-page')).then(function (plain) {
      var page = JSON.parse(new TextDecoder().decode(plain));
      document.title = page.title;
      // (until its pictures are here, the words that carry one lead nowhere: their addresses wait in data-href)
      box.innerHTML = page.html.replace(/ href="(img\/[^"]+)"/g, ' data-href="$1"');
      return unseal(key, page.pictures).then(function (pics) {
        var urls = {}, off = 0, i, f, a, list = box.querySelectorAll('a[data-href]');
        for (i = 0; i < page.files.length; i++) {
          f = page.files[i];
          urls[f.name] = URL.createObjectURL(new Blob([pics.subarray(off, off + f.size)], { type: f.type }));
          off += f.size;
        }
        for (i = 0; i < list.length; i++) {
          a = list[i];
          a.setAttribute('href', urls[a.getAttribute('data-href')] || '#');
          a.removeAttribute('data-href');
          if (a.getAttribute('data-also')) {
            a.setAttribute('data-also', a.getAttribute('data-also').replace(/img\/[^|;]+/g, function (n) { return urls[n] || n; }));
          }
        }
        var s = document.createElement('script');
        s.src = box.getAttribute('data-js');
        document.body.appendChild(s);
      });
    });
  }).catch(function () {
    // (a wrong key, a damaged file, a file that did not arrive: if the text is already in, it stays and only the
    // pictures are missing; otherwise the page says how it opens)
    if (!box.querySelector('h1')) shut();
  });
})();
