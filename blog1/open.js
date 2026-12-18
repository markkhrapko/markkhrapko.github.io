/* This page is published locked: its words and pictures are in sealed files beside it (page.bin, and one file for
   each picture in p/) that open only with the key carried at the end of its full link, after the # (that part of a
   link is never sent to a server). Without the key there is nothing here to read, in the page or in the repository
   it is served from. With it: the text is put in and post.js is started at once; each picture is fetched and opened
   when post.js asks for it (window.__pic), which it does a little before the words that carry it come into view. */
(function () {
  'use strict';
  var box = document.getElementById('post');
  if (!box) return;
  // (The address is read once, when the page loads. When the full link is put into a tab that already shows this
  // page locked, or the reader steps back to it, a browser only changes the part after the # and loads nothing, so
  // the page stayed locked for a reader who had just handed it the key. While the article is not in the page, a
  // change there loads it again.)
  window.addEventListener('hashchange', function () { if (!box.querySelector('h1')) window.location.reload(); });
  function shut() {
    box.textContent = '';
    var p = document.createElement('p');
    p.className = 'locked';
    p.textContent = 'This page opens with its full link.';
    box.appendChild(p);
  }
  var m = /[#&]k=([A-Za-z0-9_-]{43})(?:&|$)/.exec(window.location.hash);
  if (!m || !window.crypto || !window.crypto.subtle || !window.fetch || !window.TextDecoder || !window.Promise) { shut(); return; }
  // (post.js is asked for now, beside the sealed text, so that it is here by the time the text is put in)
  try {
    var pre = document.createElement('link');
    pre.rel = 'preload';
    pre.as = 'script';
    pre.href = box.getAttribute('data-js');
    document.head.appendChild(pre);
  } catch (e) {}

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
      // (post.js makes each title inside the text open and close its part, all of them closed at first. It may
      // arrive a moment after the text does, so the stylesheet is told here to hold those parts back meanwhile
      // ("wait"); post.js takes over when it runs. Should it fail to arrive, or be long in coming, the mark is
      // changed further down and the text stands fully shown)
      box.setAttribute('data-folds', 'wait');
      box.innerHTML = page.html;
      // (the words that carry a picture keep its name in data-src, and are NOT a link until the picture has been
      // opened; from then on they lead to the picture itself. Before that there is no address they could safely
      // have. One made from "#" is this page's address without its key: pressed, it took the key out of the address;
      // dragged to the tab bar, or opened or copied from the menu of a long press or a right click, it gave a page
      // that only says how it opens. One that carried the key would put the key into every copy a reader makes of
      // the text. So until then they have no address at all, and there is nothing for a browser to follow, drag,
      // preview or copy. To a reader they are what they will be, a link (its role, a stop for the Tab key): post.js
      // shows the picture when they are pointed at, pressed or entered, as it does afterwards)
      list = box.querySelectorAll('a.pic[href]');
      for (i = 0; i < list.length; i++) {
        a = list[i];
        a.setAttribute('data-src', a.getAttribute('href'));
        a.removeAttribute('href');
        a.setAttribute('role', 'link');
        a.setAttribute('tabindex', '0');
      }
      // (a link to another part of this page is made in the same way, for the same reason: the address it would
      // have is this page's without its key. Where it leads is kept in data-to, and post.js takes the reader there)
      list = box.querySelectorAll('a.jump[href]');
      for (i = 0; i < list.length; i++) {
        a = list[i];
        a.setAttribute('data-to', a.getAttribute('href').replace(/^#/, ''));
        a.removeAttribute('href');
        a.setAttribute('role', 'link');
        a.setAttribute('tabindex', '0');
      }
      // post.js asks here for a picture by its name and is promised an address the browser can show. Each picture
      // is fetched and opened once; one that failed (a dropped connection) is tried again the next time it is asked for.
      function fetchNow(name) {
        var f = where[name];
        if (!got[name]) {
          got[name] = unseal(key, f.file).then(function (plain) {
            var url = URL.createObjectURL(new Blob([plain], { type: f.type })), links = box.querySelectorAll('a.pic'), j;
            for (j = 0; j < links.length; j++) if (links[j].getAttribute('data-src') === name) {
              links[j].setAttribute('href', url);          // (a link from here on, as in the readable copy)
              links[j].removeAttribute('role');
              links[j].removeAttribute('tabindex');
            }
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
      s.onerror = function () { box.removeAttribute('data-folds'); };
      // (it arrived, ran, and still did not take over: nothing may stay held back)
      s.onload = function () { if (box.getAttribute('data-folds') === 'wait') box.removeAttribute('data-folds'); };
      document.body.appendChild(s);
      // (neither here nor failed after four seconds, on a line that hangs: the text is shown whole meanwhile
      // ("late"), and post.js, when it does come, leaves every part open under a reader who may be reading)
      window.setTimeout(function () { if (box.getAttribute('data-folds') === 'wait') box.setAttribute('data-folds', 'late'); }, 4000);
    });
  }).catch(function () {
    // (a wrong key, a damaged file, a file that did not arrive: the page says how it opens)
    if (!box.querySelector('h1')) shut();
  });
})();
