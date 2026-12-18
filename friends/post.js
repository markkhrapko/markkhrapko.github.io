/* A post's pictures are not laid out on the page. The words that carry one are underlined, and the picture comes up
   over them: while the pointer rests there (a mouse), or when they are tapped, clicked or entered, which holds it
   until the next tap or click, or Escape. Without this script those words are plain links to the picture files.
   (Words may be a link out of the page as well: they keep their picture, and a click, the second tap or Enter
   follows the link.)
   Words that are highlighted answer the same way with a few lines of text that are kept behind them. A link to
   another part of the page takes the reader there without touching the address.
   Each title inside the text opens and closes what stands under it, and the page starts with all of them closed.
   The draft's "picture ideas?" switch lives here too. Nothing is kept between visits. */
(function () {
  'use strict';
  // A change of colour may fade only once the page has been drawn (see "ready" in post.css): two frames from now
  // its first picture is on the screen. In a page that is out of sight no frame comes, and none is needed.
  (function () {
    var top = document.documentElement, mark = function () { top.classList.add('ready'); };
    if (window.requestAnimationFrame) window.requestAnimationFrame(function () { window.requestAnimationFrame(mark); });
    else window.setTimeout(mark, 100);
  })();
  // Titles that open and close. Each h2 of the article becomes a button, and everything from it down to the next h2
  // is its part: shown when the button is pressed, put away when it is pressed again. All parts start put away.
  // Lines before the first h2 are always shown. (The stylesheet does the hiding, by the class "folded", and only on
  // a screen: on paper everything prints. In the published copy the text is in the page before this script arrives,
  // and the stylesheet holds the parts back until then: see "data-folds" in post.css and in open.js.) Done first, and
  // on its own: should anything here fail, the article is left fully shown.
  var art = document.querySelector('article'), folds = [];
  // (soft: the part was opened by a press, and comes in softly. The title that follows is told whether the one
  // above it is put away: the stylesheet sets closed titles close together)
  function setFold(f, open, soft) {
    var j, next = folds[folds.indexOf(f) + 1];
    if (soft) f.btn.classList.add('turns');
    f.open = !!open;
    f.btn.setAttribute('aria-expanded', f.open ? 'true' : 'false');
    if (f.open) f.head.classList.remove('shut'); else f.head.classList.add('shut');
    if (next) { if (f.open) next.head.classList.remove('after-shut'); else next.head.classList.add('after-shut'); }
    for (j = 0; j < f.part.length; j++) {
      if (f.open) { f.part[j].classList.remove('folded'); if (soft) f.part[j].classList.add('unfold'); }
      else { f.part[j].classList.add('folded'); f.part[j].classList.remove('unfold'); }
    }
  }
  // the small sign of a title: an element of its own, put in beside the title's last word (no letter is added to
  // the title or taken from it); the stylesheet stands it at the end of the title's row
  function endMark(btn) {
    var mark = document.createElement('span'), last = btn.lastChild, end, tail, at;
    mark.className = 'fold-mark';
    mark.setAttribute('aria-hidden', 'true');
    while (last && last.nodeType === 1 && last.lastChild) last = last.lastChild;
    at = last && last.nodeType === 3 ? last.nodeValue.search(/\S+\s*$/) : -1;
    if (at < 0) { btn.appendChild(mark); return; }
    tail = at > 0 ? last.splitText(at) : last;
    end = document.createElement('span');
    end.className = 'fold-end';
    tail.parentNode.replaceChild(end, tail);
    end.appendChild(tail);
    end.appendChild(mark);
  }
  // (the part an element of the article lies in, or is the heading of)
  function foldOf(el) {
    for (var j = 0, k; el && j < folds.length; j++) {
      if (folds[j].head === el || folds[j].head.contains(el)) return folds[j];
      for (k = 0; k < folds[j].part.length; k++) if (folds[j].part[k] === el || folds[j].part[k].contains(el)) return folds[j];
    }
    return null;
  }
  try {
    for (var kids = art ? art.children : [], f0 = null, k0 = 0, n0; k0 < kids.length; k0++) {
      n0 = kids[k0];
      if (n0.tagName === 'H2') {
        f0 = { head: n0, part: [], open: false, btn: document.createElement('button') };
        f0.btn.type = 'button';
        f0.btn.className = 'fold';
        while (n0.firstChild) f0.btn.appendChild(n0.firstChild);
        endMark(f0.btn);
        n0.appendChild(f0.btn);
        folds.push(f0);
      } else if (f0 && !n0.hidden && !n0.classList.contains('draft-controls')) f0.part.push(n0);
    }
    // (closed at first. In the published copy the loader may already have shown the whole text, this script being
    // long in coming ("late"): then nothing is closed under a reader who may be reading)
    var late = !!art && art.getAttribute('data-folds') === 'late';
    for (k0 = 0; k0 < folds.length; k0++) setFold(folds[k0], late);
    if (art) { if (folds.length) art.setAttribute('data-folds', 'on'); else art.removeAttribute('data-folds'); }
    // (an address that ends in the name of one of the titles, as a link from elsewhere may: that part is open from
    // the start and the reader is taken to it. The address itself is only read, never changed. In the published
    // copy what follows the # is the page's key, which names nothing in the page, so nothing happens there)
    try {
      var named = decodeURIComponent((window.location.hash || '').slice(1)), goal = named ? document.getElementById(named) : null, gf = goal ? foldOf(goal) : null;
      if (gf) {
        if (!gf.open) setFold(gf, true);
        window.requestAnimationFrame(function () { try { goal.scrollIntoView(true); } catch (errG) {} });
      }
    } catch (errH) {}
  } catch (errF) {
    folds = [];
    if (art) art.removeAttribute('data-folds');
  }

  var root = document.documentElement, card = document.createElement('div');
  var cur = null, held = false, hideT = 0, parkT = 0, lastW = root.clientWidth;
  card.id = 'peek';
  card.setAttribute('aria-hidden', 'true');
  document.body.appendChild(card);

  var mq = window.matchMedia ? window.matchMedia('(hover: hover) and (pointer: fine)') : null;
  function canHover() { return !mq || mq.matches; }
  function picOf(t) { return t && t.nodeType === 1 && t.closest ? t.closest('.pic') : null; }
  // (a picture idea is nothing to a reader until the draft's switch is on)
  function live(el) { return !!el && (!el.classList.contains('idea') || root.classList.contains('ideas-on')); }
  function srcOf(el) { return el.getAttribute('data-src') || (el.tagName === 'A' ? el.getAttribute('href') : null); }
  // (words that carry a picture and are a link out of the page as well: the address is the link's, the picture is
  // named beside it)
  function outOf(el) { return !!el && el.tagName === 'A' && el.hasAttribute('data-src') && /^https?:/.test(el.getAttribute('href') || ''); }

  // the pictures some words carry: usually one, sometimes two that come up together, one under the other
  // (each: address, width, height)
  function picsOf(el) {
    var out = [], src = srcOf(el), also = (el.getAttribute('data-also') || '').split(';'), i, p;
    if (src) out.push([src, +el.getAttribute('data-w') || 4, +el.getAttribute('data-h') || 3]);
    for (i = 0; src && i < also.length; i++) { p = also[i].split('|'); if (p[0]) out.push([p[0], +p[1] || 4, +p[2] || 3]); }
    return out;
  }

  // Where a picture is to be had. In the readable copy its name is its address. In the published copy the pictures
  // are sealed files and open.js gives window.__pic(name): a promise of an address, kept once the picture has been
  // fetched and opened (null here means: the name is the address).
  // now: the reader is asking for it (it goes ahead of pictures being fetched in advance).
  function addr(name, now) { return typeof window.__pic === 'function' ? window.__pic(name, now) : null; }

  function fill(el) {
    var list = picsOf(el), say = el.getAttribute('data-say') || '', tag = el.getAttribute('data-tag'), k = say.indexOf(': '), i;
    card.textContent = '';
    if (list.length) {
      var waiting = 0, mine = [];
      var done = function () {
        // (the frame stops breathing when the last of its pictures is in; a stale answer for a box since refilled is ignored)
        if (--waiting <= 0 && mine[0] && mine[0].parentNode === card) card.classList.remove('loading');
      };
      // (a picture that cannot be had does not come up at all: an empty frame with a broken-picture sign says
      // nothing to a reader. Asked for again, it is tried again)
      var gone = function () {
        done();
        if (cur === el && mine[0] && mine[0].parentNode === card) hide();
      };
      card.className = 'photo';
      for (i = 0; i < list.length; i++) {
        var im = document.createElement('img');
        im.alt = '';                     // (what it shows is said in the page itself, for a reader who cannot see it)
        im.decoding = 'async';
        im.setAttribute('data-w', list[i][1]);
        im.setAttribute('data-h', list[i][2]);
        // (it is given a size before it goes into the page: at its own 1000 px, even for an instant and unseen, it
        // made the page wider than a phone's window, the phone zoomed the page out to fit, and the window's height,
        // read at that moment to see what room there was, came back more than twice too large)
        im.width = 10; im.height = 10;
        // (on a slow line the frame is there before the picture: it shows that something is on its way)
        var later = addr(list[i][0], true);
        if (later) {
          waiting++;
          (function (im) {
            later.then(function (url) {
              im.addEventListener('load', done);
              im.addEventListener('error', gone);
              im.src = url;
            }, gone);
          })(im);
        } else {
          im.src = list[i][0];
          if (!im.complete) {
            waiting++;
            im.addEventListener('load', done);
            im.addEventListener('error', gone);
          }
        }
        mine.push(im);
        card.appendChild(im);
      }
      if (waiting) card.classList.add('loading');
      if (tag) { var t = document.createElement('span'); t.className = 'tag'; t.textContent = tag; card.appendChild(t); }
    } else {
      // (what waits behind highlighted words is the writer's own text, shown whole; a thing still to come, or an
      // idea, says first what kind of thing it is)
      var lab = document.createElement('span'), txt = document.createElement('span'), own = el.classList.contains('star');
      if (own) k = -1;
      lab.className = 'lab';
      lab.textContent = k > 0 ? say.slice(0, k) : '';
      txt.textContent = k > 0 ? say.slice(k + 2) : say;
      card.className = own ? 'note star' : 'note';
      if (lab.textContent) card.appendChild(lab);
      card.appendChild(txt);
    }
  }

  // Where it comes up. A picture goes in the empty margin beside the column when the window has one (level with the
  // words, on the side they are nearer), so that it covers no text; where that margin is slim it is small there, and
  // comes to the middle of the window when it is held. In a narrow window, under the pointer it goes
  // over the words when there is room there and under them when there is not, as large as that room allows; held
  // (a tap, a click, Enter) it comes to the middle of the window at its full size, since the next tap puts it away.
  // Never off the window. At most 440 by 560 px beside the text, 560 px by four fifths of the window in the middle.
  // Two pictures that come up together are one under the other at the same width, and may take the window's height.
  // A few words (what waits behind highlighted words, something to come, an idea) stand in that margin too, as a
  // note in a book's margin; in a window without one they go just over or under the words they belong to.
  function place(el, pt) {
    var rects = el.getClientRects(), r = rects[0], i, ims = card.querySelectorAll('img'), n = ims.length;
    var vw = root.clientWidth, vh = Math.min(window.innerHeight, root.clientHeight || window.innerHeight), gap = 12, edge = 12, x, y, cw, ch;
    if (!r) return;
    // (measured from the page's corner: where it last stood, a box that was still up could be squeezed against
    // the window's right edge, since a box placed this way is never wider than the room to its right)
    card.style.left = '0px'; card.style.top = '0px';
    var first = rects[0], last = rects[rects.length - 1];
    if (pt) for (i = 0; i < rects.length; i++) if (pt.y >= rects[i].top - 2 && pt.y <= rects[i].bottom + 2) { r = rects[i]; break; }
    function put() {
      card.style.left = Math.round(x + window.pageXOffset) + 'px';
      card.style.top = Math.round(y + window.pageYOffset) + 'px';
    }
    // (every picture W px wide, each as tall as its own shape makes it)
    function size(W) {
      for (var j = 0; j < n; j++) {
        ims[j].width = Math.round(W);
        ims[j].height = Math.round(W * (+ims[j].getAttribute('data-h') || 3) / (+ims[j].getAttribute('data-w') || 4));
      }
    }
    // (over or under ALL of the words: where they run onto a second line the box must not sit on the other line)
    var above = first.top - gap - edge, below = vh - last.bottom - gap - edge;
    // (the empty margins beside the column, and the side the words are nearer)
    var colEl = el.closest('article'), col = colEl ? colEl.getBoundingClientRect() : null, side = 28;
    // (sideL: how far from the column what stands in the left margin ends; the same as on the right)
    var sideL = side;
    var roomL = col ? col.left - edge - sideL : 0, roomR = col ? vw - col.right - edge - side : 0;
    var right = !!col && r.left + r.width / 2 >= col.left + col.width / 2, room;
    card.classList.remove('row');
    card.classList.remove('aside');
    card.style.maxWidth = '';
    // (mid: held, it comes to the middle of the window. Not for words that are a link out as well: their picture
    // stays beside them, so that the words are still in sight for the press that follows the link)
    var mid = held && !outOf(el);
    if (n) {
      // tall: how tall the pictures are together for each px of width; own: the narrowest one's own width (none is
      // ever drawn larger than it is); rest: what the box holds besides (the gap between two, a line under an idea)
      var tall = 0, own = 1e9, rest = 0;
      for (i = 0; i < n; i++) {
        tall += (+ims[i].getAttribute('data-h') || 3) / (+ims[i].getAttribute('data-w') || 4);
        own = Math.min(own, +ims[i].getAttribute('data-w') || 4);
      }
      size(10);
      for (i = 0, rest = card.offsetHeight; i < n; i++) rest -= ims[i].height;
      var W = Math.min(440, own, ((n > 1 ? vh - 2 * edge : Math.min(560, vh - 2 * edge)) - rest) / tall);
      if (col) {
        // (need: the least width worth showing beside the text; fair: the width from which a picture that is held
        // may stay there. In a margin between the two a picture that is only looked at comes up small beside the
        // text, covering none of it, and one that is held comes to the middle of the window, where it can be large)
        var need = Math.min(W, 220), fair = Math.min(W, 300);
        if ((right ? roomR : roomL) < need && (right ? roomL : roomR) >= need) right = !right;
        // (where only the other margin has the room in which a held picture may stay, the picture goes there)
        if ((right ? roomR : roomL) < fair && (right ? roomL : roomR) >= fair) right = !right;
        room = right ? roomR : roomL;
        if (room >= need && !(mid && room < fair)) {
          size(Math.min(W, room));
          cw = card.offsetWidth; ch = card.offsetHeight;
          x = right ? col.right + side : col.left - sideL - cw;
          y = Math.max(edge, Math.min(r.top + r.height / 2 - ch / 2, vh - ch - edge));
          put();
          return;
        }
      }
      // No margin. What fits in a box maxH tall: one under the other at most capS wide, or, for two, side by side
      // (the same height, at most capR wide together) when that shows them larger: in a wide, short space a pair
      // one under the other came up the size of two stamps.
      var wide = 0, ownH = 1e9, between = (n - 1) * 6;
      for (i = 0; i < n; i++) {
        wide += (+ims[i].getAttribute('data-w') || 4) / (+ims[i].getAttribute('data-h') || 3);
        ownH = Math.min(ownH, +ims[i].getAttribute('data-h') || 3);
      }
      var fit = function (capS, capR, maxH) {
        var Ws = Math.min(capS, own, (maxH - rest) / tall), Hr = n > 1 ? Math.min(ownH, maxH - (rest - between), (capR - between) / wide) : 0;
        if (n > 1 && Hr * (+ims[0].getAttribute('data-w') || 4) / (+ims[0].getAttribute('data-h') || 3) > Ws) {
          card.classList.add('row');
          for (var j = 0; j < n; j++) {
            ims[j].height = Math.round(Hr);
            ims[j].width = Math.round(Hr * (+ims[j].getAttribute('data-w') || 4) / (+ims[j].getAttribute('data-h') || 3));
          }
        } else size(Ws);
      };
      if (mid) {
        fit(Math.min(560, vw - 2 * edge), Math.min(980, vw - 2 * edge), Math.round(vh * (n > 1 ? 0.92 : 0.8)));
        cw = card.offsetWidth; ch = card.offsetHeight;
        x = Math.max(edge, (vw - cw) / 2);
        y = Math.max(edge, (vh - ch) / 2);
        put();
        return;
      }
      // (held beside its words, as the picture of words that are a link out is: it must not lie on them, so in a short
      // window it is made smaller, down to 96 px, where any other picture keeps 150 px and may cover its words)
      fit(Math.min(440, vw - 2 * edge), Math.min(760, vw - 2 * edge), Math.min(Math.max(above, below, (held && outOf(el) ? 96 : 150) + rest), Math.round(vh * 0.7)));
    } else if (col) {
      // A few words, in a window with a margin: they stand in it as a note stands in the margin of a book, their
      // first line level with the line of the words they belong to, and cover nothing.
      // (A note of a word or two stays over its words: far off in the margin so small a thing is easily missed.)
      if ((right ? roomR : roomL) < 220 && (right ? roomL : roomR) >= 220) right = !right;
      room = right ? roomR : roomL;
      if (room >= 220 && (el.getAttribute('data-say') || '').length > 12) {
        card.classList.add('aside');
        card.style.maxWidth = Math.round(Math.min(room - 8, 300)) + 'px';
        cw = card.offsetWidth; ch = card.offsetHeight;
        var lh = parseFloat(window.getComputedStyle(card).lineHeight) || 22;
        x = right ? col.right + side : col.left - sideL - cw;
        y = Math.max(edge, Math.min(r.top + (r.height - lh) / 2, vh - ch - edge));
        put();
        return;
      }
    }
    cw = card.offsetWidth; ch = card.offsetHeight;
    var up = above >= ch || (above > below && below < ch);
    x = Math.max(edge, Math.min(r.left + r.width / 2 - cw / 2, vw - cw - edge));
    // (a note of words alone stands close to its words: 12 px off, its edge cut through the row of text next to
    // them and left a strip of half letters between the two; at 4 px the edge falls between two rows)
    var off = n ? gap : 4;
    y = Math.max(up ? first.top - off - ch : last.bottom + off, edge);
    // (a box that fits on neither side, as with very large type on a small phone, is kept whole inside the window
    // when the window can hold it, even where it then lies on its own words; one taller than the window starts at
    // the window's top edge or under its words, whichever side has more room, and the page scrolls)
    if (!up && y + ch > vh - edge && ch <= vh - 2 * edge) y = vh - ch - edge;
    put();
  }

  function show(el, hold, pt) {
    if (!live(el)) return;
    clearTimeout(hideT); clearTimeout(parkT);
    if (cur && cur !== el) { cur.classList.remove('open'); cur.setAttribute('aria-expanded', 'false'); }
    if (cur !== el || !card.firstChild) { cur = el; fill(el); }
    held = !!hold;
    el.classList.add('open');
    el.setAttribute('aria-expanded', 'true');
    card.classList.toggle('held', held);
    root.classList.toggle('peek-held', held);
    place(el, pt);
    card.classList.add('on');
    card.setAttribute('aria-hidden', 'false');
  }
  function hide() {
    clearTimeout(hideT);
    if (cur) { cur.classList.remove('open'); cur.setAttribute('aria-expanded', 'false'); }
    cur = null; held = false;
    card.classList.remove('on');
    card.classList.remove('held');
    root.classList.remove('peek-held');
    card.setAttribute('aria-hidden', 'true');
    // (once it has faded it is emptied and put back at the page's corner: left where it was, unseen, it could
    // still make a narrower window scroll sideways)
    clearTimeout(parkT);
    parkT = setTimeout(function () { if (!cur) { card.textContent = ''; card.style.left = '0px'; card.style.top = '0px'; } }, 220);
  }

  // A link to another part of this page: the reader is taken there and the address is left as it is. (In the
  // published copy the part of the address after the # is the key that opens the page, so such a link has no
  // address of its own there: see open.js. Here it works the same way with or without one.)
  function jumpOf(t) { return t && t.nodeType === 1 && t.closest ? t.closest('a.jump') : null; }
  function jump(a) {
    var id = a.getAttribute('data-to') || (a.getAttribute('href') || '').replace(/^#/, ''), to = id ? document.getElementById(id) : null;
    var calm = !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!to) return;
    if (cur) hide();
    // (where it leads may be put away: its part is opened first, so the reader lands on what the link promised)
    var tf = foldOf(to);
    if (tf && !tf.open) setFold(tf, true, true);
    // (a step in the history with the SAME address: Back then brings the reader back to where the link was, as it
    // does after any link to a place on a page, and the address, key and all in the published copy, is untouched.
    // Where the reader stood is written into the step that is left: see 'popstate' below)
    try {
      if (window.history && window.history.pushState) {
        window.history.replaceState({ jumpFrom: window.pageYOffset }, '');
        window.history.pushState(null, '');
      }
    } catch (err0) {}
    rest();
    try { to.scrollIntoView({ behavior: calm ? 'auto' : 'smooth', block: 'start' }); } catch (err) { to.scrollIntoView(true); }
    // (the keyboard and a screen reader go there too: reading carries on from the title, not from the link)
    to.setAttribute('tabindex', '-1');
    try { to.focus({ preventScroll: true }); } catch (err2) {}
    jumpedFrom = a; jumpedTo = to;
  }
  // Back after such a link. The browser's own return to the place can be overtaken by a scroll that is still on its
  // way (Back pressed soon after the link), and the reader is then left at the title one step back in the history,
  // where the next Back leaves the page. So the page is put where the link was pressed, over a few frames, which
  // also stops a scroll still running; and the keyboard's place goes back from the title to the link. Forward is
  // left to the browser. The address is not touched.
  var jumpedFrom = null, jumpedTo = null;
  // When the page has moved by itself (a title brought up, a link to another part followed, Back after one),
  // words that carry a picture may come to lie under a pointer that has not moved, and the browser reports the
  // pointer as over them. Nothing comes up for that: only once the pointer itself has moved. (mx, my: where the
  // pointer was last heard of; still: where it lay when the page moved; quiet: see the click handler.)
  var still = null, mx = -1, my = -1, quiet = 0;
  function rest() { still = { x: mx, y: my }; }
  function resting(e) {
    if (!still) return false;
    // (where it lay was not known: the first that is heard of it is taken for the place. And for as long as the
    // page is on its way after a title was brought up, a hand that shifts a little is at rest all the same)
    if ((still.x < 0 && still.y < 0) || Date.now() < quiet) { still.x = e.clientX; still.y = e.clientY; }
    if (e.clientX === still.x && e.clientY === still.y) return true;
    still = null;
    return false;
  }
  document.addEventListener('mousemove', function (e) {
    var waited = !!still, el;
    mx = e.clientX; my = e.clientY;
    if (!waited || resting(e)) return;
    // (it has moved at last. If it lies on words that carry a picture, the picture comes up now: the browser
    // will not report it as over them a second time)
    el = picOf(e.target);
    if (el && canHover() && live(el) && !(held && cur === el)) show(el, false, { x: mx, y: my });
  });
  window.addEventListener('popstate', function (e) {
    var y = e.state && e.state.jumpFrom, n = 0;
    if (typeof y !== 'number') return;
    rest();
    (function go() {
      try { window.scrollTo({ left: window.pageXOffset, top: y, behavior: 'instant' }); } catch (err) { window.scrollTo(window.pageXOffset, y); }
      if (n++ < 3) window.requestAnimationFrame(go);
    })();
    if (jumpedFrom && jumpedTo && document.activeElement === jumpedTo && document.documentElement.contains(jumpedFrom)) {
      try { jumpedFrom.focus({ preventScroll: true }); } catch (err2) {}
    }
  });

  // (a pointer that comes to rest on other words that carry a picture gets that picture, held one or not: the
  // reader has moved on)
  document.addEventListener('mouseover', function (e) {
    var el = picOf(e.target);
    if (resting(e)) return;
    if (!el || !canHover() || !live(el) || (held && cur === el)) return;
    show(el, false, { x: e.clientX, y: e.clientY });
  });
  document.addEventListener('mouseout', function (e) {
    var el = picOf(e.target);
    if (!el || held || picOf(e.relatedTarget) === el) return;
    clearTimeout(hideT);
    hideT = setTimeout(hide, 90);
  });
  // the keyboard: it comes up when the words take the focus, Enter (or Space on the ones that are not links) holds it;
  // on words that are a link out of the page as well, Enter follows the link
  document.addEventListener('focusin', function (e) {
    var el = picOf(e.target), kb = true;
    if (!el || !live(el) || (held && cur === el)) return;
    try { kb = el.matches(':focus-visible'); } catch (err) { kb = true; }
    if (kb) show(el, false);
  });
  document.addEventListener('focusout', function (e) {
    var to = e.relatedTarget;
    if (!picOf(e.target)) return;
    // (held, it stays while the window merely loses the focus; it goes when the focus moves on to something else in
    // the page, or it would be left behind out of sight)
    if (!held || (to && to.nodeType === 1 && !picOf(to) && !(to.closest && to.closest('#peek')))) hide();
  });
  document.addEventListener('click', function (e) {
    var el = picOf(e.target), to = jumpOf(e.target);
    var fb = e.target && e.target.nodeType === 1 && e.target.closest ? e.target.closest('button.fold') : null, ff = fb ? foldOf(fb) : null;
    if (e.clientX || e.clientY) { mx = e.clientX; my = e.clientY; }
    // (For the moment that the page is on its way after a title was brought up, the second press of a double
    // click or a double tap lands on whatever is passing under it, words that carry a picture or a link among
    // them: it is let go by. A press on a title always counts.)
    if (!ff && Date.now() < quiet) { e.preventDefault(); return; }
    if (ff) {
      // (a box that was up may belong to words that are now put away)
      if (cur) hide();
      setFold(ff, !ff.open, true);
      // (a press on a title moves what lies under a pointer that has not moved. A title closed near the
      // page's end makes the page shorter, and what stood above slides down; one opened again after that is put
      // back by the browser where it stood; a part opened from the keyboard lays its words under a pointer lying
      // further down. Nothing comes up for any of that: only once the pointer itself has moved)
      rest();
      // (a title opened low in the window would show nothing new: its text begins at or under the window's edge.
      // It is brought up to about a fifth of the way down, softly; one in the upper half is left where it is, so
      // that nothing moves under a reader who has room already. Only a reader's own press does this: a press made
      // by a script, which may open several titles at once, moves nothing)
      if (ff.open && e.isTrusted) {
        var ft = fb.getBoundingClientRect().top, fvh = window.innerHeight;
        var calm = !!window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        if (ft > fvh * 0.5) {
          // (the quiet time lasts as long as the way does, and never less than a double press takes: the
          // further the page has to go, the longer it is on its way. A page that jumps at once is there at once)
          var fby = Math.round(ft - fvh * 0.22);
          rest(); quiet = Date.now() + (calm ? 450 : Math.max(450, Math.min(810, Math.round(Math.sqrt(fby) * 17) + 60)));
          try { window.scrollBy({ top: fby, behavior: calm ? 'auto' : 'smooth' }); } catch (errS) { window.scrollBy(0, fby); }
        }
      }
      return;
    }
    if (to) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;
      e.preventDefault();
      jump(to);
      return;
    }
    if (el && live(el)) {
      if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button) return;   // (a link opened in a new tab is still a link)
      // (Words that are a link out of the page as well. Where there is a pointer to hold over them, the picture
      // has come up for the pointer already and the press follows the link. Where there is none, as on a phone,
      // the first press brings the picture up beside the words and the second press on them follows the link;
      // a press anywhere else puts the picture away, as always. The link is the browser's own: nothing is done here)
      // (A press from the keyboard, which counts no clicks, follows the link everywhere: the picture came up when
      // the words took the focus.)
      if (outOf(el) && (canHover() || e.detail === 0 || (held && cur === el))) { if (!canHover()) hide(); return; }
      e.preventDefault();
      if (held && cur === el) hide(); else show(el, true, { x: e.clientX, y: e.clientY });
    } else if (cur) hide();
  });
  document.addEventListener('keydown', function (e) {
    var el = picOf(e.target), to = jumpOf(e.target);
    if (e.key === 'Escape' || e.key === 'Esc') { if (cur) hide(); return; }
    // (a link to another part of the page that has no address, as in the published copy, answers to Enter here)
    if (to && !to.hasAttribute('href') && e.key === 'Enter') { e.preventDefault(); jump(to); return; }
    // (A link answers to Enter by itself, with a click. In the published copy the words that carry a picture have
    // no address until the picture has been opened, so there Enter is answered here; Space is left alone on them, as
    // on any link, so that they do the same before and after. What is not a link at all, a thing still to come or
    // an idea, or highlighted words with something behind them, is a button: Enter or Space)
    var a = !!el && el.tagName === 'A';
    if (el && live(el) && !(a && el.hasAttribute('href')) && (e.key === 'Enter' || (!a && (e.key === ' ' || e.key === 'Spacebar')))) {
      e.preventDefault();
      if (held && cur === el) hide(); else show(el, true);
    }
  });
  // (only a change of width: a phone's address bar sliding away changes the height at every scroll, and the box is
  // placed in the page, so it needs nothing then)
  window.addEventListener('resize', function () {
    var w = root.clientWidth;
    if (w !== lastW) { lastW = w; hide(); }
  });

  // a picture is fetched a little before its words come into view, so that it has arrived by the time a reader asks
  // (this line is worded so as to share no run of four words with the post: lock.mjs holds every file that is
  // published in the clear to that)
  // (in the published copy such words are not a link until their picture has been opened: see open.js)
  var links = document.querySelectorAll('a.pic'), i;
  if ('IntersectionObserver' in window) {
    var io = new IntersectionObserver(function (entries) {
      for (var j = 0; j < entries.length; j++) if (entries[j].isIntersecting) {
        for (var q = picsOf(entries[j].target), m = 0, p; m < q.length; m++) {
          p = addr(q[m][0], false);
          if (p) p.catch(function () {}); else new Image().src = q[m][0];
        }
        io.unobserve(entries[j].target);
      }
    }, { rootMargin: '600px 0px' });
    for (i = 0; i < links.length; i++) io.observe(links[i]);
  }

  // words whose picture (or address) is still to come, and highlighted words with something behind them: with this
  // script they answer to a tap and to the keyboard and say it in the box; without it they are plain words with a
  // tooltip
  var waits = document.querySelectorAll('.pic.tocome, .pic.star'), all = document.querySelectorAll('.pic');
  for (i = 0; i < waits.length; i++) {
    waits[i].setAttribute('role', 'button');
    waits[i].setAttribute('tabindex', '0');
    waits[i].removeAttribute('title');
  }
  for (i = 0; i < all.length; i++) if (!all[i].classList.contains('idea')) all[i].setAttribute('aria-expanded', 'false');

  // the draft's switch: shows which words could carry more pictures
  var sw = document.getElementById('ideas-toggle'), ideas = document.querySelectorAll('.pic.idea');
  function setIdeas(on) {
    root.classList.toggle('ideas-on', on);
    if (sw) sw.setAttribute('aria-pressed', on ? 'true' : 'false');
    for (var j = 0; j < ideas.length; j++) {
      if (on) { ideas[j].setAttribute('tabindex', '0'); ideas[j].setAttribute('role', 'button'); ideas[j].setAttribute('aria-expanded', 'false'); }
      else { ideas[j].removeAttribute('tabindex'); ideas[j].removeAttribute('role'); ideas[j].removeAttribute('aria-expanded'); }
    }
    if (!on && cur && cur.classList.contains('idea')) hide();
  }
  setIdeas(/[?&]ideas\b/.test(window.location.search));
  if (sw) {
    sw.hidden = false;                   // (it is of no use without this script, so the page keeps it hidden until here)
    sw.addEventListener('click', function () { setIdeas(!root.classList.contains('ideas-on')); });
  }
})();
