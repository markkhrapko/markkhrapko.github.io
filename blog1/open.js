/* This page is published locked: its words and pictures are in sealed files beside it (page.bin, and one file for
   each picture in p/) that open only with the key carried at the end of its full link, after the # (that part of a
   link is never sent to a server). Without the key there is nothing here to read, in the page or in the repository
   it is served from. With it: the text is put in and post.js is started at once; each picture is fetched and opened
   when post.js asks for it (window.__pic), which it does a little before the words that carry it come into view. */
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
  if (!m || !window.crypto || !window.crypto.subtle || !window.fetch || !window.TextDecoder || !window.Promise) { shut(); return; }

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
    });
  }

  crypto.subtle.importKey('raw', bytes(m[1]), { name: 'AES-GCM' }, false, ['decrypt']).then(function (key) {
    return unseal(key, box.getAttribute('data-page')).then(function (plain) {
      var page = JSON.parse(new TextDecoder().decode(new Uint8Array(plain))), where = {}, got = {}, i, a, list;
      for (i = 0; i < page.files.length; i++) where[page.files[i].name] = page.files[i];
      document.title = page.title;
      box.innerHTML = page.html;
      // (the words that carry a picture keep its name in data-src; as a link they lead nowhere until the picture has
      // been opened, and to the picture itself from then on)
      list = box.querySelectorAll('a.pic[href]');
      for (i = 0; i < list.length; i++) {
        a = list[i];
        a.setAttribute('data-src', a.getAttribute('href'));
        a.setAttribute('href', '#');
      }
      // (and "nowhere" has to hold whoever is listening: followed, the "#" would take the key out of the address and
      // put the page back at its top, and a reload would then find it locked. post.js stops the press itself once it
      // runs; this is for the moment before it arrives, for a press with Cmd or the middle button, and for the day
      // it does not arrive at all)
      function nowhere(e) {
        var t = e.target && e.target.closest ? e.target.closest('a.pic') : null;
        if (t && t.getAttribute('href') === '#') e.preventDefault();
      }
      box.addEventListener('click', nowhere);
      box.addEventListener('auxclick', nowhere);
      // post.js asks here for a picture by its name and is promised an address the browser can show. Each picture
      // is fetched and opened once; one that failed (a dropped connection) is tried again the next time it is asked for.
      function fetchNow(name) {
        var f = where[name];
        if (!got[name]) {
          got[name] = unseal(key, f.file).then(function (plain) {
            var url = URL.createObjectURL(new Blob([plain], { type: f.type })), links = box.querySelectorAll('a.pic'), j;
            for (j = 0; j < links.length; j++) if (links[j].getAttribute('data-src') === name) links[j].setAttribute('href', url);
            return url;
          });
          got[name].catch(function () { delete got[name]; });
        }
        return got[name];
      }
      // Pictures fetched ahead of need (their words are coming up the page) go one at a time, in the order asked,
      // so that on a slow line they do not crowd out the one the reader is pointing at: that one (now) starts at once.
      var line = [], busy = false;
      function free() { busy = false; turn(); }
      function turn() {
        var name;
        while (!busy && line.length) {
          name = line.shift();
          if (!got[name]) { busy = true; fetchNow(name).then(free, free); }
        }
      }
      window.__pic = function (name, now) {
        if (!where[name]) return Promise.reject(new Error('no such picture'));
        if (now || got[name]) return fetchNow(name);
        if (line.indexOf(name) < 0) line.push(name);
        turn();
        return Promise.resolve(null);
      };
      var s = document.createElement('script');
      s.src = box.getAttribute('data-js');
      document.body.appendChild(s);
    });
  }).catch(function () {
    // (a wrong key, a damaged file, a file that did not arrive: the page says how it opens)
    if (!box.querySelector('h1')) shut();
  });
})();
