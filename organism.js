/* organism.js — an amoeba: a cell made of particles.

   THE BODY is a droplet. Its shape is a level set: a handful of smooth compact
   kernels ("pods" — two for the cell body, five elliptical pseudopods, and a cup that
   closes round a gentle pointer) are summed into a field F(x). Every frame that field
   is turned into a potential well on a coarse grid, and the particles' own blurred
   count is added to it as a pressure:

       Π(x) = c · ρ(x)  −  A · S(F(x))            v = −∇Π

   so grains run from crowded cells to sparse ones and are held in by the well. In
   equilibrium the density simply follows S(F): the level set is filled evenly, the
   middle can never be empty, the edge is soft, and when the pods move the body pours
   after them like a liquid — necks, lobes and folds come for free, and what one lobe
   gains the rest of the cell gives up.

   INSIDE, the cytoplasm streams — a fountain, seen from above. The drop has depth:
   every grain carries a depth z in [−1, 1]. Along each pod's axis E the near layers
   run forward and the far layers run back,

       u = Σ w_k(x) · ( E_k · z  +  G_k · (3z² − 1)/2 )
       ż = Σ ∇w_k · ( E_k · (1 − z²)/2  +  G_k · z(1 − z²)/2 )

   which is exactly divergence-free in 3D: grains surface where a lobe begins, ride
   out to its tip, dive and come back underneath. The rolls' axes lie in the screen,
   so there is no eddy facing the viewer and nothing for the eye to call a spiral —
   only sheets sliding over each other, at different depths, in different directions.

   EVERY GRAIN IS A ROD with its own axis in 3D. The axis relaxes toward the grain's
   3D velocity (in-plane streaming plus the dive at the turnover), banks out of the
   plane while the flow around it turns, and tumbles now and then the way a sliver
   does in shear. What is drawn is the projection: full length when it lies across
   the view, a point when it is end-on, the near end a little thicker and brighter.

   IT MOVES the way a cell does. The brain only ever produces a desired velocity.
   Pseudopods facing that way swell and reach; the ones behind thin out and trail;
   the body pours into the reach. Idle, two or three lobes are always out and always
   changing, so it never settles into a circle.

   TEMPERAMENT is a few smooth scalars (fear, wariness, curiosity, trust). It wants
   contact: a slow pointer is approached, touched and engulfed, and the pointer
   resting inside the body is the calm state. The pointer is a physical thing in it:
   it parts the grains as it moves and drags a current that lingers. What frightens
   it is being rushed — closing speed from nearby, or a fast sweep through the body —
   and the response is a cell's: the near side pulls in, a pseudopod opens on the far
   side and the body streams away into it along a curve, then turns and comes back.

   THE BUTTON on the page ("amoeba?") turns it off and on. Off: it unravels and stays
   gone, and the loop sleeps. On: scattered grains gather into a body again.

   WebGL (instanced rods, premultiplied "over" blending, density-aware alpha) with a
   Canvas 2D fallback. No dependencies, one rAF loop, no timers, no storage. */

(function boot() {
  'use strict';

  var mount = document.getElementById('particles-js');
  if (!mount) return;
  // the page loads this script async, so it can run before styles.css has been applied: the mount is then not yet
  // the screen's box, and the text and photos are not where they will be. If so, wait for the page to be parsed
  // (which waits for the stylesheet); and if it is still unstyled then, for everything to have loaded
  var bootStage = boot.stage || 0;
  if (bootStage < 2) {
    var early = false;
    try { early = typeof document.readyState === 'string' && document.readyState !== 'complete' && getComputedStyle(mount).position === 'static'; } catch (e) {}
    if (early) {
      boot.stage = bootStage + 1;
      if (bootStage === 0 && document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
      else window.addEventListener('load', boot);
      return;
    }
  }

  var REDUCED = !!(window.matchMedia &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  // a phone or tablet: the browser's own bars slide away and back as the page scrolls, and the viewport's height with them
  var COARSE = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
  var TWO_PI = Math.PI * 2;

  /* ------------------------------------------------------------------ */
  /* Tunables                                                           */

  var KB = 7;                    // body kernels: 0, 1 = the cell body (a bean); 2..6 = pseudopods
  var KP = 8, CUP = 7;           // + the cup that closes round a gentle pointer
  var LOBES = 2.4;               // pseudopods that are out at rest, on average
  var F1 = 0.4, IF1 = 1 / F1;    // the membrane: the well flattens where the body field exceeds F1
  var S_SLOPE = 0.03, F_TOP = 2.2;              // ...but keeps a slight slope: the middle is a little denser
  var F_B = 0.07, IF_B = 1 / F_B;               // a particle is part of the body above this
  var F_CARRY = 0.14, IF_CARRY = 1 / F_CARRY;   // ...and is fully carried by the body above this
  var F_FAR = 0.06, IF_FAR = 1 / F_FAR;         // below this the far field takes over
  var CP = 3400;                 // pressure mobility: px²/s per unit of relative density
  var WALL = 30000;              // depth of the well, same units (WALL / CP sets how full the level set is)
  var AREA_K = 1.0;              // body area at unit density, in units of π·bodyR²
  var WARP = 0.085;              // the outline is never quite the kernels': a slow domain warp (in body radii)

  var E_LOBE = 185, E_CORE = 150; // px/s: fountain streaming along a lobe that is out / along the cell body
  var E_BRAID = 0.5;             // strength of the second, three-sheet roll relative to the first
  var B_EXT = 1.2, V_EXT = 160;  // extra streaming from a lobe's own extension / retraction
  var B_TRV = 0.7, V_TRV = 140;  // ...and from the whole body travelling (it tank-treads)
  var B_NET = 2.0;               // net pour through the cell body, from lobes that shrink to lobes that grow
  var MEANDER = 0.38;            // rad: how much the streams undulate
  var CHURN = 13;                // px/s: slow shear waves in the endoplasm
  var HZV = 0.42;                // depth of the drop in body radii, as far as a grain's tilt is concerned

  var SINK = 235, SINK_R = 300;  // far field: inflow speed and the radius over which it ramps up
  var FREE_DRAG = 0.6, FREE_DRAG2 = 1 / 420;
  var WAKE_DECAY = 1.1;          // 1/s: how fast a current left by the pointer dies away

  var V_FLEE = 470;              // px/s at full fear
  var V_FOLLOW = 285;            // px/s: fastest it will go after a gentle pointer
  var K_SIT = 2.2, K_LEAD = 5.0, D_LEAD = 0.4;   // contact: centring on a still pointer; following one that leads

  var LEN_MIN = 5, LEN_VAR = 6, LEN_CAP = 13;    // a rod's true length, px (long-tailed); never a needle
  var TUMBLE = 1.5, BANK = 1.3;
  var PERSP = 0.05;

  var N_DESKTOP = 8600, N_MOBILE = 3600, CAP_MAX = 20000;
  var QFLOOR = 0.45;             // adaptive quality never sheds below this share of the rods

  /* ------------------------------------------------------------------ */
  /* Live tuning. Every dial is a multiplier on something above (1 = as   */
  /* first designed) except the extras whose default is 0 (snap, comb,    */
  /* trace, spark, stand, hold): those are off at 0.                      */
  /* The defaults below are the settings Mark chose by hand, 27 Nov 2026. */
  /* __organism.tune({ key: value }) sets them while it runs.             */

  var PARAMS = [
    // key, label, group, min, max, default
    ['rodLen',   'rod length',                         'rods', 0.5, 1.8, 1.25],
    ['rodWidth', 'rod thickness',                      'rods', 0.7, 2.0, 1.45],
    ['bright',   'brightness',                         'rods', 0.4, 1.8, 1],
    ['count',    'how many rods',                      'rods', 0.4, 1.7, 1.5],
    ['flash',    'shimmer of moving rods',             'rods', 0.0, 3.0, 1],
    ['glow',     'how long the shimmer lasts',         'rods', 0.3, 3.0, 1],
    ['depth',    'near rods larger and brighter than far ones (0: as before)', 'rods', 0.0, 2.0, 0],
    ['size',     'body size',                          'body', 0.7, 1.6, 1.25],
    ['lobes',    'lobes reaching out',                 'body', 0.4, 1.4, 1.2],
    ['edge',     'spread out … packed tight',          'body', 0.6, 1.5, 0.8],
    ['layers',   'rods keep circulating in depth (0: they pile up on the rim)', 'body', 0.0, 1.0, 1],
    ['softEdge', 'soft edge: the rim fades out (0: hard)', 'body', 0.0, 1.5, 1],
    ['speed',    'overall speed',                      'motion', 0.6, 1.6, 0.9],
    ['stream',   'streaming inside',                   'motion', 0.3, 2.5, 1],
    ['churn',    'wavy currents',                      'motion', 0.0, 3.0, 1],
    ['tumble',   'rods tumbling',                      'motion', 0.0, 3.0, 1],
    ['turn',     'how fast rods turn (always)',        'motion', 0.3, 3.5, 1],
    ['wander',   'roaming about',                      'motion', 0.0, 1.5, 0.7],
    ['waves',    'a turn runs through it as a wave (0: off)', 'motion', 0.0, 2.0, 0.7],
    ['waveRate', 'how often it ripples by itself',     'motion', 0.0, 3.0, 0.7],
    ['waveTip',  'wave: rods line up (0) … tip over (1)', 'motion', 0.0, 1.0, 0.3],
    ['together', 'holds together when it moves (0: as before)', 'motion', 0.0, 2.0, 0.8],
    ['reach',    'how far the cursor reaches',         'touch', 0.5, 1.6, 1],
    ['drag',     'rods carried along with the cursor', 'touch', 0.3, 3.0, 1.05],
    ['grip',     'grip on fast strokes',               'touch', 0.5, 3.0, 1.1],
    ['part',     'rods pushed aside',                  'touch', 0.0, 4.0, 1.75],
    ['furrow',   'width of the parting',               'touch', 0.5, 2.5, 1],
    ['snap',     'rods under the cursor turn at once', 'touch', 0.0, 3.0, 0.5],
    ['comb',     'rods line up along your stroke',     'touch', 0.0, 2.0, 0.7],
    ['trace',    'your stroke stays written in it',    'touch', 0.0, 4.0, 1],
    ['spark',    'touched rods light up',              'touch', 0.0, 3.0, 0.75],
    ['stand',    'rods stand on end as you pass',      'touch', 0.0, 2.0, 0],
    ['linger',   'how long the wake lasts',            'touch', 0.3, 3.0, 1.25],
    ['recover',  'how fast it springs back into shape', 'touch', 0.5, 3.0, 1.5],
    ['hold',     'stays put while you stroke it',      'touch', 0.0, 1.0, 0.6],
    ['lean',     'reaches toward a cursor nearby',     'touch', 0.0, 3.0, 1.5],
    ['hug',      'closes round a still cursor',        'touch', 0.0, 1.0, 1],
    ['strike',   'a fast cursor still moves the rods (0: it slips through)', 'touch', 0.0, 2.0, 1],
    ['fling',    'how far a fast pass throws them aside', 'touch', 0.0, 2.0, 1],
    ['follow',   'follows the cursor',                 'temperament', 0.0, 2.0, 1.5],
    ['eager',    'how readily it comes over',          'temperament', 0.4, 3.0, 1],
    ['skittish', 'how easily it is frightened',        'temperament', 0.0, 1.5, 0.5],
    ['flee',     'how hard it flees',                  'temperament', 0.3, 2.0, 1.7],
    ['calm',     'how long it stays frightened',       'temperament', 0.3, 3.0, 0.3],
    ['sleepy',   'settles when left alone, wakes for you (0: off)', 'temperament', 0.0, 1.5, 0],
    ['sniff',    'comes close, darts back, comes again (0: goes straight in)', 'temperament', 0.0, 1.5, 1],
    ['bored',    'loses interest in a cursor that lies still', 'temperament', 0.0, 2.0, 1],
    ['startle',  'flinches the instant it is frightened (0: as before)', 'temperament', 0.0, 2.0, 1],
    ['lead',     'how early it darts from a rush (0: only when it is touched; 3: as soon as the hand sets off)', 'temperament', 0.0, 3.0, 1],
    ['launch',   'how sharply a dart takes off (low: gathers speed gently)', 'temperament', 0.5, 2.0, 1],
    ['glide',    'a dart is a burst and then a glide (low: a steadier speed)', 'temperament', 0.3, 2.0, 1],
    ['surge',    'the body follows through a dart: its front first, the rest catching up (0: carried as one)', 'temperament', 0.0, 2.5, 1],
    ['habituate', 'gets used to being rushed, for a while (0: never)', 'temperament', 0.0, 2.0, 1],
    ['explore',  'from far off it explores its way over, only sometimes rushes (0: always straight there)', 'temperament', 0.0, 1.5, 1],
    ['burst',    'rods per click',                     'click', 0.2, 2.0, 1],
    ['burstSpeed', 'how far they fly',                 'click', 0.4, 2.0, 1],
    ['divide',   'new rods split off the body (0: from the cursor)', 'click', 0.0, 1.0, 1],
    ['divideSpread', 'which rods divide: nearest the click … all over', 'click', 0.0, 1.0, 0.45]
  ];
  var T = {}, PIDX = {};
  (function () { for (var i = 0; i < PARAMS.length; i++) { T[PARAMS[i][0]] = PARAMS[i][5]; PIDX[PARAMS[i][0]] = PARAMS[i]; } })();

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                      */

  var SN = 4096, SMASK = SN - 1, SK = SN / TWO_PI, SQ = SN / 4;
  var SINT = new Float32Array(SN);
  for (var si = 0; si < SN; si++) SINT[si] = Math.sin(si / SK);

  // its own run of random numbers, begun from the browser's: the unseen rehearsal draws from it and then winds it
  // back (rehearseEnd), so the creature that appears is the one that would have appeared without it
  var rndS = (Math.random() * 4294967296) >>> 0;
  function rnd() {
    rndS = (rndS + 0x6D2B79F5) | 0;
    var t = Math.imul(rndS ^ (rndS >>> 15), 1 | rndS);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function sstep(a, b, v) {
    var t = (v - a) / (b - a);
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    return t * t * (3 - 2 * t);
  }
  function wrapPi(a) {
    a = a % TWO_PI;
    return a > Math.PI ? a - TWO_PI : a < -Math.PI ? a + TWO_PI : a;
  }
  function gauss() { return (rnd() + rnd() + rnd() + rnd() - 2) * 1.2; }
  // one frame of a critically damped move: q is what is left of it, v how fast it is going; exact for any dt.
  // The results come back in spQ, spV (declared with the body's state)
  function springStep(q, v, w, dt) {
    var b = w * q - v, e = Math.exp(-w * dt);
    spQ = (q + b * dt) * e; spV = (v + w * b * dt) * e;
  }

  /* ------------------------------------------------------------------ */
  /* Canvas, colour, layout                                             */

  var canvas = document.createElement('canvas');
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;display:block;pointer-events:none;';
  mount.appendChild(canvas);

  var COL = [228 / 255, 222 / 255, 210 / 255];
  var COL_CSS = '228, 222, 210';
  (function () {
    try {
      var v = getComputedStyle(document.documentElement).getPropertyValue('--field-rgb');
      var m = v && v.match(/(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)\s*,\s*(\d+(?:\.\d+)?)/);
      if (m) {
        COL = [Math.min(255, +m[1]) / 255, Math.min(255, +m[2]) / 255, Math.min(255, +m[3]) / 255];
        COL_CSS = (+m[1]) + ', ' + (+m[2]) + ', ' + (+m[3]);
      }
    } catch (e) {}
  })();

  var W = 0, H = 0, DPR = 1, MOBILE = false;
  var dprSeen = 1;              // the screen's own pixel ratio when the canvas was last sized
  var bodyR = 120, fleeK = 1, quality = 1, baseN = N_DESKTOP, capN = 7000, birthN = 150;
  var PW_R = 90, PP_R = 34, RHO_REF = 50;

  // coarse world-fixed grids: ink (for the haze and self-shadowing), count (for pressure), the well
  var CELL = 16, ICELL = 1 / 16, GW = 1, GH = 1;
  var gAcc = null, gTmp = null, gSm = null, gU8 = null;
  var cAcc = null, cSm = null, sAcc = null, PGX = null, PGY = null;
  var hazeTexDirty = true;

  // content rectangles: what to keep clear of, and (rasterised into the coarse grid) where to dim
  var obsR = new Float32Array(4 * 6), obsN = 0, obsTextN = 0;   // text blocks first, then the photo
  var homeY = 0;                // phones: the middle of the open band below the content
  var homeBand = false;         // phones: there really is such a band on screen (a short screen has none)
  var gDim = null;
  var measureDirty = true;

  function measure() {
    measureDirty = false;
    obsN = 0; obsTextN = 0;
    var i, r, boxes = [], solid = [];
    try {
      var els = document.querySelectorAll('.container h1, .container header nav, .container p');
      for (i = 0; i < els.length && boxes.length < 12; i++) {
        r = els[i].getBoundingClientRect();
        if (r.width < 2 || r.height < 2 || r.bottom < 0 || r.top > H) continue;
        boxes.push([r.left, r.top, r.right, r.bottom]);
        // on a phone the dim contact line sits in the middle of the only open space:
        // it is dimmed under, like all text, but not steered around
        if (!(MOBILE && els[i].classList && els[i].classList.contains('contact-line'))) solid.push(boxes[boxes.length - 1]);
      }
      // obstacles: text lines that sit close together count as one block
      var sorted = solid.slice().sort(function (p, q) { return p[1] - q[1]; });
      var merged = [];
      for (i = 0; i < sorted.length; i++) {
        var b = sorted[i], last = merged[merged.length - 1];
        if (last && b[1] - last[3] < 46) {
          last[0] = Math.min(last[0], b[0]); last[2] = Math.max(last[2], b[2]);
          last[3] = Math.max(last[3], b[3]);
        } else merged.push(b.slice());
      }
      for (i = 0; i < merged.length && obsN < 5; i++) {
        obsR[obsN * 4] = merged[i][0]; obsR[obsN * 4 + 1] = merged[i][1];
        obsR[obsN * 4 + 2] = merged[i][2]; obsR[obsN * 4 + 3] = merged[i][3];
        obsN++;
      }
      obsTextN = obsN;
      var car = document.querySelector('.carousel-container');
      if (car && obsN < 6) {
        r = car.getBoundingClientRect();
        if (r.width > 2 && r.bottom > 0 && r.top < H) {
          obsR[obsN * 4] = r.left; obsR[obsN * 4 + 1] = r.top;
          obsR[obsN * 4 + 2] = r.right; obsR[obsN * 4 + 3] = r.bottom;
          obsN++;
        }
      }
    } catch (e) { obsN = 0; obsTextN = 0; boxes = []; }
    var lowest = 0, low = 0;
    for (i = 0; i < obsN; i++) {
      if (obsR[i * 4 + 3] < H * 0.92 && obsR[i * 4 + 3] > lowest) lowest = obsR[i * 4 + 3];
      if (obsR[i * 4 + 3] > low) low = obsR[i * 4 + 3];
    }
    homeY = clamp((lowest + H) * 0.5 + 10, H * 0.5, H * 0.86);
    // ...and that band is real when its middle lies below everything in the way, with room under it for the body
    homeBand = MOBILE && homeY > low + 4 && H - homeY >= bodyR * 0.8;
    // text must stay readable when the organism passes behind it: a soft dimming mask
    if (gDim) {
      for (var gy = 0; gy < GH; gy++) {
        var yc = (gy + 0.5) * CELL;
        for (var gx = 0; gx < GW; gx++) {
          var xc = (gx + 0.5) * CELL, dim = 1;
          for (i = 0; i < boxes.length; i++) {
            var bb = boxes[i];
            var ex = xc < bb[0] ? bb[0] - xc : xc > bb[2] ? xc - bb[2] : 0;
            var ey = yc < bb[1] ? bb[1] - yc : yc > bb[3] ? yc - bb[3] : 0;
            var ed = 1 - (ex * ex + ey * ey) / (30 * 30);
            if (ed > 0) dim -= 0.56 * ed * ed;
          }
          gDim[gy * GW + gx] = dim < 0.42 ? 0.42 : dim;
        }
      }
    }
  }

  // 1 = a full body's clearance all round, 0 = touching content or too near an edge,
  // negative = that deep inside content (signed, so there is always a slope leading out)
  // textOnly leaves the photo out: it is opaque, so passing behind it costs nothing
  function openness(x, y, textOnly) {
    var o = (Math.min(x, y, W - x, H - y) - bodyR * 0.8) / (bodyR * 0.9);
    if (o > 1) o = 1;
    for (var i = 0, cnt = textOnly ? obsTextN : obsN; i < cnt; i++) {
      var l = obsR[i * 4], t = obsR[i * 4 + 1], r = obsR[i * 4 + 2], b = obsR[i * 4 + 3];
      var dx = x < l ? l - x : x > r ? x - r : 0;
      var dy = y < t ? t - y : y > b ? y - b : 0;
      var d = (dx === 0 && dy === 0) ? -Math.min(x - l, r - x, y - t, b - y) : Math.sqrt(dx * dx + dy * dy);
      d /= bodyR * 1.2;
      if (d < o) o = d;
    }
    return o < -3 ? -3 : o;
  }

  function layout() {
    dprSeen = window.devicePixelRatio || 1;
    var dpr = Math.min(dprSeen, 2);
    W = mount.clientWidth || window.innerWidth || 1;
    H = mount.clientHeight || window.innerHeight || 1;
    if (W * H * dpr * dpr > 7e6) dpr = Math.sqrt(7e6 / (W * H));
    DPR = dpr;
    var bw = Math.max(1, Math.round(W * DPR)), bh = Math.max(1, Math.round(H * DPR));
    if (canvas.width !== bw) canvas.width = bw;
    if (canvas.height !== bh) canvas.height = bh;
    // touch devices: the canvas's box changes only when its pixels do, so the picture is never stretched while a re-layout waits
    if (COARSE) { canvas.style.width = W + 'px'; canvas.style.height = H + 'px'; }
    MOBILE = W <= 600;
    bodyR = (MOBILE ? clamp(W * 0.165, 52, 72) : clamp(Math.min(W, H) * 0.105 + 26, 92, 134)) * T.size;
    PW_R = clamp(bodyR * 0.8, 44, 104 * Math.max(1, T.size));       // reach of the current a moving pointer drags
    PP_R = clamp(bodyR * 0.3, 16, 40 * Math.max(1, T.size));        // reach of its parting push
    fleeK = clamp(bodyR / 118, 0.55, 1.1);
    noticeR = 0.62 * Math.sqrt(W * W + H * H);                       // how far away a pointer still interests it: the whole screen
    baseN = Math.round((MOBILE ? N_MOBILE : N_DESKTOP) * quality * T.count);
    capN = Math.min(CAP_MAX, Math.round(baseN * 1.35));
    birthN = MOBILE ? 120 : 280;
    CELL = MOBILE ? 12 : 16; ICELL = 1 / CELL;
    RHO_REF = baseN * CELL * CELL / (AREA_K * Math.PI * bodyR * bodyR);
    var gw = Math.ceil(W / CELL) + 1, gh = Math.ceil(H / CELL) + 1;
    if (gw !== GW || gh !== GH || !gAcc) {
      GW = gw; GH = gh;
      var len = GW * GH;
      gAcc = new Float32Array(len); gTmp = new Float32Array(len);
      gSm = new Float32Array(len); gU8 = new Uint8Array(len); gDim = new Float32Array(len);
      cAcc = new Float32Array(len); cSm = new Float32Array(len); sAcc = new Float32Array(len);
      PGX = new Float32Array(len); PGY = new Float32Array(len);
      hazeTexDirty = true;
    }
    measure();
  }

  /* ------------------------------------------------------------------ */
  /* Particles (structure of arrays)                                    */

  var X = new Float32Array(CAP_MAX), Y = new Float32Array(CAP_MAX), DZ = new Float32Array(CAP_MAX);
  var PVX = new Float32Array(CAP_MAX), PVY = new Float32Array(CAP_MAX);   // velocity it has from the flow (with inertia)
  var MX = new Float32Array(CAP_MAX), MY = new Float32Array(CAP_MAX);     // momentum handed over by the pointer, or ballistic
  var AX = new Float32Array(CAP_MAX), AY = new Float32Array(CAP_MAX), AZ = new Float32Array(CAP_MAX);   // the rod's own axis
  var LEN = new Float32Array(CAP_MAX), SZ = new Float32Array(CAP_MAX), BR = new Float32Array(CAP_MAX);
  var ITAU = new Float32Array(CAP_MAX), OKR = new Float32Array(CAP_MAX), TB = new Float32Array(CAP_MAX);
  var PHI = new Float32Array(CAP_MAX), TWF = new Float32Array(CAP_MAX), PH = new Float32Array(CAP_MAX);
  var AL = new Float32Array(CAP_MAX), ALT = new Float32Array(CAP_MAX), FOUT = new Float32Array(CAP_MAX);
  var LOOSE = new Float32Array(CAP_MAX), GLOW = new Float32Array(CAP_MAX), EXC = new Float32Array(CAP_MAX);
  var SC = new Float32Array(CAP_MAX), REL = new Float32Array(CAP_MAX);
  var n = 0;

  var INST = new Float32Array(CAP_MAX * 8);             // x, y, rod x, rod y, width, alpha, soft, tilt
  var instN = 0;

  function seed(i, x, y) {
    X[i] = x; Y[i] = y;
    PVX[i] = PVY[i] = 0; MX[i] = MY[i] = 0;
    var u = rnd(), v = rnd();
    // long tails: many faint fine slivers, a few bright ones
    SZ[i] = 0.55 + 0.7 * u * u * u * u;
    BR[i] = 0.13 + 0.87 * Math.pow(v, 3.6);
    if (rnd() < 0.014) { SZ[i] = 1.15 + 0.3 * rnd(); BR[i] = 0.85 + 0.15 * rnd(); }
    LEN[i] = LEN_MIN + LEN_VAR * Math.pow(rnd(), 2.4);
    DZ[i] = rnd() * 2 - 1;        // depth: which sheet of the cytoplasm it rides in (it turns over at the ends)
    // its axis: anywhere on the sphere to begin with
    var zz = rnd() * 2 - 1, aa = rnd() * TWO_PI, rr = Math.sqrt(1 - zz * zz);
    AX[i] = rr * Math.cos(aa); AY[i] = rr * Math.sin(aa); AZ[i] = zz;
    OKR[i] = 3.5 + 6.5 * rnd();   // 1/s: how quickly it turns into the flow
    TB[i] = gauss() * 0.22;       // its own standing tilt out of the flow
    PHI[i] = rnd() * TWO_PI; TWF[i] = 0.6 + 1.6 * rnd();
    var w = rnd();
    ITAU[i] = 1 / (0.035 + 0.3 * w * w * w * w);
    PH[i] = rnd();
    AL[i] = 0; ALT[i] = 1; FOUT[i] = 1;
    LOOSE[i] = 0; GLOW[i] = 0; REL[i] = 0; EXC[i] = 0;
    SC[i] = rnd() < 0.014 ? 0.22 + 0.3 * rnd() : 0;     // scouts: periodically let go
    if (SC[i] > 0) ITAU[i] = 1 / (0.2 + 0.2 * rnd());
  }

  function copyParticle(a, b) {                           // b <- a
    X[b] = X[a]; Y[b] = Y[a]; DZ[b] = DZ[a]; PVX[b] = PVX[a]; PVY[b] = PVY[a]; MX[b] = MX[a]; MY[b] = MY[a];
    AX[b] = AX[a]; AY[b] = AY[a]; AZ[b] = AZ[a]; LEN[b] = LEN[a]; SZ[b] = SZ[a]; BR[b] = BR[a];
    ITAU[b] = ITAU[a]; OKR[b] = OKR[a]; TB[b] = TB[a]; PHI[b] = PHI[a]; TWF[b] = TWF[a]; PH[b] = PH[a];
    AL[b] = AL[a]; ALT[b] = ALT[a]; FOUT[b] = FOUT[a];
    LOOSE[b] = LOOSE[a]; GLOW[b] = GLOW[a]; EXC[b] = EXC[a]; SC[b] = SC[a]; REL[b] = REL[a];
  }

  /* ------------------------------------------------------------------ */
  /* Body state                                                         */

  var simT = 0, frameNo = 0;
  var ancX = 0, ancY = 0, bvx = 0, bvy = 0;      // the point the pods are arranged around, and its velocity
  var vdX = 0, vdY = 0;                          // where it wants to go (px/s): pseudopods reach along this
  var gpX = 0, gpY = 0;                          // mass centre of the pods
  var repX = 0, repY = 0;                        // measured centre of the bound particles (what state() reports)
  var thC = rnd() * TWO_PI, actThr = 0.3, breathPh = rnd() * TWO_PI;
  var fear = 0, wary = 0, cur = 0, trust = 0, attn = 0, lookX = 0, lookY = 0, leanK = 0;
  var thrX = 1, thrY = 0;                        // unit vector: body -> what frightened it
  var escX = 0, escY = -1, escTX = 0, escTY = -1, escAge = 9, escSpin = 1, threatHold = 0;
  var dentA = 0, dentX = 0, dentY = 0;           // the side facing a fright pulls in
  var ripA = 0, ripX = 0, ripY = 0, ripT = 9;    // ...and a ripple of tilt runs through the grains
  var wpX = 0, wpY = 0, restT = 3, travelling = false, travelT = 0, trips = 0;
  var r80 = 120, boundFrac = 0;

  var LIFE_VOID = 0, LIFE_GATHER = 1, LIFE_ALIVE = 2, LIFE_DISSOLVE = 3, LIFE_EMPTY = 4;
  var life = LIFE_VOID, lifeT = 0, bindK = 0, formed = false;

  var ptr = { x: -1e4, y: -1e4, px: 0, py: 0, vx: 0, vy: 0, sv: 0, on: false, blocked: false, fresh: true };
  // (dial "strike") the stretch the pointer covered since the last frame, from (segX, segY) to where it is now:
  // the rods are struck along all of it, not only where the pointer happens to be when a frame is drawn
  var segX = 0, segY = 0, segL = 0;
  // (dial "startle") the flinch: it jumps with a fright and is over in half a second. It goes by a quicker read of
  // the pointer's speed (the last two frames together) than the smooth one everything gentle uses
  var startle = 0, qvX = 0, qvY = 0, qsX = 0, qsY = 0, qsDt = 0, qp1 = 0, qp2 = 0;
  /* ...and the dart: a fish's start. A burst and then a glide, and afterwards it comes a little of the way back.
     The dart is the path of its leading side; the rest of it follows through (dartWave), each part making the same
     journey, so nothing is left behind however fast it goes. dartQ: what is left of the dart; back: what is left of
     the easing back; dartD: this frame's step; dartK: how lately it darted. */
  var dartQx = 0, dartQy = 0, backX = 0, backY = 0, dartDX = 0, dartDY = 0, dartAge = 9, dartK = 0;
  /* Nothing it does starts at full speed (dartV: how fast the dart is going now; see the burst and the glide in
     brain()). The easing back afterwards is a critically damped move (backP: owed back, not yet begun). stS, fearS:
     the flinch and the fright as the body shows them, eased, so it never changes size or brightness in one frame. */
  var dartVx = 0, dartVy = 0, backVx = 0, backVy = 0, backPx = 0, backPy = 0;
  var dartGiven = 0, dartInX = 0, dartInY = 0;      // how far this fright has sent it so far; what it has been sent but not yet begun on
  var urg = 0;                                      // how soon the thing it saw coming would have been on it (1: at once)
  var dartSide = 0;                                 // which way round a dart goes when the screen's edge is close ahead (0: not chosen yet; 2: neither)
  var dartCap = 1e9;                                // px of path the dart may still take once it has met an edge (1e9: it has met none)
  var dartPlan = false, escLock = 0;                // this dart has looked where it is going (planWay); s for which the way it then chose stands
  var LEAD_S = 0.08;                                // (dial "lead") s before a rush would reach its edge that it takes fright, at 1
  var avX = 0, avY = 0;                             // the pointer's velocity averaged over about an eighth of a second
  var spQ = 0, spV = 0;                    // scratch: what springStep() returns
  var GL_K1 = 6.0, GL_K2 = 0.0055;         // (dial "glide") the glide's drag: speed with r px still to go is (K1/K2)(e^(K2 r) - 1)
  var GL_TB = 0.065, GL_AMAX = 70000;      // (dial "launch") the burst: s it takes to come up to speed; and the most it may gain, px/s per s
  var dartT = 9, dartGone = 0;             // s since this dart set off from rest; how far it has come since
  var GL_DREF = 240;                       // the length of dart the glide's drag is written for: a whole fright at 1440 x 900

  /* (dial "surge") A dart does not carry the body as a picture is slid across a table: the body follows through.
     The dart is the path of its leading side. Every lobe then goes that same path a moment later, the later the
     further back it lay when the dart began (up to SURGE_S at the rear, at 1), and every rod goes with the lobes
     that hold it (their steps, weighed as the lobes weigh on it: a rod on its own schedule runs into the rim of
     the lobe it is in, and piles up there as a bright line). So it draws out as it gathers speed, bends through a
     turn the way a fish does, and closes up again as it slows; and nothing is left behind, because each part
     makes exactly the journey the front made.
     dCum: where the dart has taken the anchor (a running sum: only differences are used); dH*: that, frame by
     frame; dTab[j]: this frame's step for a part that is j/DJ of the longest delay behind, dPrv[j]: where that
     part has got to; PDLY: each pod's place in the queue (0: with the front; DJ: last), taken when a dart begins
     (dLatch) along its direction then (dAx*); PST: a pod's step this frame; PLG: how far it still is behind. */
  var SURGE_S = 0.022, DH_N = 64, DJ = 8, DJ1 = DJ - 1;
  var dHT = new Float64Array(DH_N), dHX = new Float32Array(DH_N), dHY = new Float32Array(DH_N), dHi = 0, dHn = 0;   // (the times in full precision: simT only grows, and as a float32 it would no longer tell two frames apart after most of a day in view)
  var dCumX = 0, dCumY = 0, dWave = 0, dWaveOn = false, dLatch = false, dSpan = 0;
  var dTabX = new Float32Array(DJ + 1), dTabY = new Float32Array(DJ + 1), dPrvX = new Float32Array(DJ + 1), dPrvY = new Float32Array(DJ + 1);
  var dAxX = 1, dAxY = 0, dAxCX = 0, dAxCY = 0, dAxI = 0.003;
  var PDLY = new Float32Array(KP), PLGX = new Float32Array(KP), PLGY = new Float32Array(KP), PSTX = new Float32Array(KP), PSTY = new Float32Array(KP);
  function dartWave(dt) {
    var j, k;
    if (dartDX !== 0 || dartDY !== 0) {
      if (dWave <= 0) {
        // a new dart: everything had caught up, the record starts afresh and each part takes its place in the queue
        for (j = 0; j <= DJ; j++) { dPrvX[j] = dCumX; dPrvY[j] = dCumY; }
        dHT[0] = simT - dt; dHX[0] = dCumX; dHY[0] = dCumY; dHn = 1; dHi = 1;
        var dl = Math.sqrt(dartDX * dartDX + dartDY * dartDY) + 1e-9;
        dAxX = dartDX / dl; dAxY = dartDY / dl; dAxCX = repX; dAxCY = repY; dAxI = 1 / (2.3 * bodyR);
        dSpan = SURGE_S * T.surge; dLatch = true;
      }
      dCumX += dartDX; dCumY += dartDY;
      dWave = dSpan + 0.08;
    }
    dWaveOn = dWave > 0;
    if (!dWaveOn) return;
    dWave -= dt;
    dHT[dHi] = simT; dHX[dHi] = dCumX; dHY[dHi] = dCumY; dHi = dHi + 1 < DH_N ? dHi + 1 : 0; if (dHn < DH_N) dHn++;
    var newest = dHi > 0 ? dHi - 1 : DH_N - 1;
    for (j = 0; j <= DJ; j++) {
      var tq = simT - dSpan * j / DJ, cx = dCumX, cy = dCumY, i1 = newest;
      for (k = 1; k < dHn; k++) {                  // back through the record to the two frames either side of that moment
        var i0 = i1 > 0 ? i1 - 1 : DH_N - 1;
        if (dHT[i0] <= tq) {
          var hd = dHT[i1] - dHT[i0], w = hd > 1e-6 ? (tq - dHT[i0]) / hd : 1;      // (two records at one moment: the newer as it stands)
          if (w > 1) w = 1;
          cx = dHX[i0] + (dHX[i1] - dHX[i0]) * w; cy = dHY[i0] + (dHY[i1] - dHY[i0]) * w;
          break;
        }
        cx = dHX[i0]; cy = dHY[i0];                // (older than the record: where the record begins)
        i1 = i0;
      }
      dTabX[j] = cx - dPrvX[j]; dTabY[j] = cy - dPrvY[j]; dPrvX[j] = cx; dPrvY[j] = cy;
    }
  }
  var stS = 0, fearS = 0;
  var hab = 0, hbPeak = 0, hbT = 9, hbCalm = -1, hbS = 1, hbV = 0, hbV0 = 0, hbBreak = 0, hbE = 1;     // (dial "habituate") see brain()
  var stHot = 0, tkHot = 0;                // how lately a fast pass reached the body (it lights what it strikes less); ...or came at all
  var ptrHold = 0;                         // the pointer's own threat, held a moment (a click's fright is not a rush)
  /* (dial "explore") How it comes over from far off is decided afresh each time: its pace (apPace), how long it
     looks before setting off (apWait), how much it weaves (apWeave, apPh, apFq, apSide), and whether it stops once
     on the way to look (apStopAt: at what share of the distance; apStopT: for how long). About one time in five
     it simply rushes. apT: time since this approach began; apGoK: the eased go/stop. */
  var apPace = 0.6, apWait = 0.2, apWeave = 0.5, apPh = 0, apPh2 = 0, apArc = 0, apFq = 0.7, apSide = 1;
  var apStopAt = -1, apStopT = 0, apStopLeft = 0, apDist0 = 0, apT = 9, apGoK = 1, apNear = true, apNew = false, apPX = -1e5, apPY = -1e5, apLive = false;

  /* pods */
  var PDX = new Float32Array(KP), PDY = new Float32Array(KP);     // centres (px)
  var PUX = new Float32Array(KP), PUY = new Float32Array(KP);     // velocities
  var PCX = new Float32Array(KP), PCY = new Float32Array(KP);     // long axis (unit)
  var PIA = new Float32Array(KP), PIB = new Float32Array(KP), PRD = new Float32Array(KP);   // 1/a², 1/b², reach
  var PM = new Float32Array(KP);
  var PEX = new Float32Array(KP), PEY = new Float32Array(KP);     // streaming: first roll (near layers along it, far layers against)
  var PFX = new Float32Array(KP), PFY = new Float32Array(KP);     // streaming: second roll (middle against the two faces)
  var PSX = new Float32Array(KP), PSY = new Float32Array(KP);     // what the pod carries its particles at
  var pTh = new Float32Array(KP), pL = new Float32Array(KP), pLv = new Float32Array(KP);
  var pAct = new Float32Array(KP), pA = new Float32Array(KP), pTw = new Float32Array(KP);
  var pOX = new Float32Array(KP), pOY = new Float32Array(KP);     // lean toward the pointer
  var pW1 = new Float32Array(KP), pP1 = new Float32Array(KP), pW2 = new Float32Array(KP), pP2 = new Float32Array(KP);
  var gOX = new Float32Array(KP), gOY = new Float32Array(KP), gCurl = new Float32Array(KP);
  var gT0 = new Float32Array(KP), gTT = new Float32Array(KP), gEnd = 4.5;
  var tgX = new Float32Array(KP), tgY = new Float32Array(KP), tgT = new Float32Array(KP);
  var tgA = new Float32Array(KP), tgB = new Float32Array(KP);
  var podSnap = true;

  function initPods() {
    var base = rnd() * TWO_PI, k;
    for (k = 0; k < KP; k++) {
      pTh[k] = base + (k - 2) * (TWO_PI / (KB - 2)) + (rnd() - 0.5) * 0.6;
      pL[k] = bodyR * 0.5; pLv[k] = 0; pAct[k] = 0.5; pA[k] = 0.5;
      PM[k] = k === 0 ? 1 : k === 1 ? 0.85 : k === CUP ? 0 : 0.7;
      pW1[k] = TWO_PI / (5.2 + 3.6 * rnd()); pP1[k] = rnd() * TWO_PI;
      pW2[k] = TWO_PI / (8.5 + 5 * rnd()); pP2[k] = rnd() * TWO_PI;
      pTw[k] = (rnd() < 0.5 ? -1 : 1) * (0.7 + 0.5 * rnd());
      pOX[k] = pOY[k] = 0; gOX[k] = gOY[k] = 0; gCurl[k] = 0; gT0[k] = 0; gTT[k] = 1;
      PUX[k] = PUY[k] = 0; PEX[k] = PEY[k] = 0; PFX[k] = PFY[k] = 0; PSX[k] = PSY[k] = 0;
      PDX[k] = ancX; PDY[k] = ancY; PCX[k] = 1; PCY[k] = 0;
      PRD[k] = bodyR * 0.5; PIA[k] = PIB[k] = 1 / (PRD[k] * PRD[k]);
    }
    thC = rnd() * TWO_PI;
    podSnap = true;
  }

  // the body is assembled from several places at once: each pod starts far out and walks home
  // on its own curved path, at its own time, drawing what it has caught out into a strand behind it
  function initGather() {
    var base = rnd() * TWO_PI, k, last = 0;
    for (k = 0; k < KB; k++) {
      var ang = base + k * (TWO_PI / KB) * 2.0 + (rnd() - 0.5) * 0.8;      // neighbours in the body come from far-apart directions
      var dist = (MOBILE ? 150 : 250) + (MOBILE ? 150 : 270) * rnd();
      var sx = clamp(ancX + Math.cos(ang) * dist, 50, W - 50), sy = clamp(ancY + Math.sin(ang) * dist, 50, H - 50);
      gOX[k] = sx - ancX; gOY[k] = sy - ancY;
      gCurl[k] = (rnd() < 0.5 ? -1 : 1) * (0.4 + 0.6 * rnd());
      gT0[k] = 0.7 + 1.2 * rnd(); gTT[k] = 2.0 + 0.7 * rnd();
      if (gT0[k] + gTT[k] > last) last = gT0[k] + gTT[k];
    }
    gEnd = last;
    podSnap = true;
  }

  function podsStep(dt) {
    var U = bodyR, k, j;
    var spd = Math.sqrt(bvx * bvx + bvy * bvy);
    var vdm = Math.sqrt(vdX * vdX + vdY * vdY);
    var D = vdm * (1 / 240); if (D > 1) D = 1;
    var hx = vdX / (vdm + 1e-3), hy = vdY / (vdm + 1e-3);
    var gathering = life === LIFE_GATHER;
    breathPh += dt * (0.95 + 0.25 * Math.sin(simT * 0.13));
    var br = 1 + 0.03 * Math.sin(breathPh) + 0.012 * Math.sin(breathPh * 2.37 + 1);
    var stt = stS > 0.003 ? stS : 0;                 // (dial "startle") the flinch: smaller, lobes in
    br *= 1 - 0.04 * stt;

    /* the cell body: a bean that lines up with travel and trails its rear */
    var cs = Math.cos(thC), sn = Math.sin(thC);
    thC += dt * (2.6 * D * (cs * hy - sn * hx) + 0.11 * Math.sin(simT * 0.17 + 1.3) + 0.06 * Math.sin(simT * 0.071));
    var stretch = 1 + 0.22 * (spd > 260 ? 1 : spd / 260);
    tgX[0] = ancX + cs * U * 0.30 * stretch; tgY[0] = ancY + sn * U * 0.30 * stretch; tgT[0] = 0.06;
    tgX[1] = ancX - cs * U * 0.38 * stretch; tgY[1] = ancY - sn * U * 0.38 * stretch; tgT[1] = 0.12;
    PM[0] = 1; PM[1] = 0.85; pA[0] = pA[1] = 1;
    tgA[0] = U * 0.96 * br; tgB[0] = U * 0.88 * br;
    tgA[1] = U * 0.86 * br; tgB[1] = U * 0.80 * br;

    /* pseudopods: a slow competition keeps two or three of them out, never the same ones for long */
    var sumA = 0;
    for (k = 2; k < KB; k++) {
      var raw = 0.5 + 0.5 * Math.sin(pW1[k] * simT + pP1[k] + 0.9 * Math.sin(pW2[k] * simT + pP2[k]));
      var a = sstep(0, 0.4, raw - actThr);
      pAct[k] = a; sumA += a;
    }
    actThr = clamp(actThr + (sumA - LOBES * T.lobes * (1 - 0.55 * restK + 0.8 * wakeK)) * (0.5 + 2 * wakeK) * dt, 0.05, 0.8);

    for (k = 2; k < KB; k++) {
      var ex = Math.cos(pTh[k]), ey = Math.sin(pTh[k]);
      var al = ex * hx + ey * hy;                       // how well this lobe faces where it wants to go
      var alp = al > 0 ? al : 0, aln = al < 0 ? -al : 0;
      var A = pAct[k] * (1 - 0.6 * D) + D * (1.15 * alp * alp - 0.5 * aln);
      // fear: the side facing the threat pulls in
      var sk = ex * thrX + ey * thrY;
      var shy = fear * (sk > 0 ? sk : 0) * (1 - 0.8 * (dartK > 1 ? 1 : dartK));
      A *= 1 - 0.7 * shy;
      A = A < 0 ? 0 : A > 1.3 ? 1.3 : A;
      pA[k] = A;
      var Lt = U * (0.34 + 0.42 * A + 0.2 * D * alp * alp * alp) * (1 - 0.3 * shy) * (1 - 0.15 * stt * (1 - (dartK > 1 ? 1 : dartK)));
      var om = 7 + 5 * fear + 3 * D + 4 * stt;
      pLv[k] += ((Lt - pL[k]) * om * om - 1.7 * om * pLv[k]) * dt;
      if (stt > 0 && pLv[k] < -(0.8 + 1.2 * stt) * U) pLv[k] = -(0.8 + 1.2 * stt) * U;
      pL[k] += pLv[k] * dt;
      if (pL[k] < U * 0.12) { pL[k] = U * 0.12; if (pLv[k] < 0) pLv[k] = 0; }
      var mt = 0.30 + 0.95 * A;
      PM[k] += (mt - PM[k]) * (1 - Math.exp(-dt / 0.35));
      var As = (PM[k] - 0.3) * (1 / 0.95); As = As < 0 ? 0 : As;
      tgA[k] = U * (0.46 + 0.34 * As) * br; tgB[k] = U * (0.43 + 0.05 * As) * br;
      // direction: wanders (faster while it is pulled in), turns to face intent, keeps clear of its neighbours
      var w = 0.10 * Math.sin(0.13 * simT + pP1[k] * 1.7) + 0.07 * Math.sin(0.31 * simT + pP2[k] * 1.3);
      w *= 0.4 + 1.6 * (1 - pAct[k]);
      w += 2.4 * D * (ex * hy - ey * hx) * alp;
      for (j = 2; j < KB; j++) {
        if (j === k) continue;
        var dth = wrapPi(pTh[k] - pTh[j]), ad = dth < 0 ? -dth : dth;
        if (ad < 0.95) w += (dth > 0 ? 1 : -1) * (0.95 - ad) * 1.6 * (0.3 + pAct[j]);
      }
      pTh[k] += w * dt;
      var lead = 0.12 * alp * Math.sqrt(alp);          // s: the lobes in front run ahead of the body
      tgX[k] = ancX + ex * pL[k] + vdX * lead;
      tgY[k] = ancY + ey * pL[k] + vdY * lead;
      tgT[k] = 0.10 * (1 - 0.6 * alp * D);
    }

    /* the cup: a gentle pointer at the body is flowed onto and closed round */
    var cupT = 0;
    if (leanK > 0.01) {
      var qx0 = ptr.x - gpX, qy0 = ptr.y - gpY;
      cupT = leanK * (1 - sstep(1.5 * U, 2.0 * U, Math.sqrt(qx0 * qx0 + qy0 * qy0))) * (1 - sstep(160, 340, ptr.sv)) * (1 - 0.9 * quickK);
    }
    var cm0 = PM[CUP], ct0 = 0.8 * cupT * T.hug * (1 - T.hold * sstep(0.05, 0.5, touchT));
    cm0 += (ct0 - cm0) * (1 - Math.exp(-dt / (ct0 > cm0 ? 0.35 : 0.14)));
    if (cm0 < 0.03 || podSnap) {
      if (ptr.on) { PDX[CUP] = ptr.x; PDY[CUP] = ptr.y; }
    } else if (ptr.on) {
      var kc = 1 - Math.exp(-dt / 0.07);
      PDX[CUP] += (ptr.x - PDX[CUP]) * kc; PDY[CUP] += (ptr.y - PDY[CUP]) * kc;
    }
    PM[CUP] = cm0;
    PRD[CUP] = U * 0.5; PIA[CUP] = PIB[CUP] = 1 / (PRD[CUP] * PRD[CUP]);
    PCX[CUP] = 1; PCY[CUP] = 0;

    /* place: gathering path, a lean toward a pointer at its edge, a viscous lag */
    var kLean = 1 - Math.exp(-dt / 0.22);
    var lean = leanK * (1 - T.hold * sstep(0.05, 0.5, touchT));
    if (lean > 0.01) {
      var lx0 = ptr.x - ancX, ly0 = ptr.y - ancY;
      lean *= sstep(0.3 * U, 0.85 * U, Math.sqrt(lx0 * lx0 + ly0 * ly0));     // not when it already sits in the middle
    }
    var mS = 0, mX = 0, mY = 0, qx = 0, qy = 0;
    // (dial "surge") the dart: each pod goes the way the leading side went, the later the further back it lay when
    // the dart began (dartWave); and until it has caught up, where it is making for lies that much behind as well
    if (dWaveOn && !podSnap) {
      if (dLatch) {
        // the queue: the pod furthest forward along the dart goes with the leading side, the one furthest back last
        var pjA = 1e9, pjB = -1e9;
        for (k = 0; k < KB; k++) {
          var pj = (PDX[k] - dAxCX) * dAxX + (PDY[k] - dAxCY) * dAxY;
          PDLY[k] = pj; if (pj < pjA) pjA = pj; if (pj > pjB) pjB = pj;
        }
        // (the near side does not wait for the wave to reach it: it draws in at once, as a thing pulls away from
        // what is about to touch it; so the last to go is what lies just behind the middle)
        var pjI = 1 / (pjB - pjA + 1e-3), pu;
        for (k = 0; k < KB; k++) { pu = (pjB - PDLY[k]) * pjI; PDLY[k] = (pu < 0.7 ? pu * (1 / 0.7) : 1 - (pu - 0.7) * (0.8 / 0.3)) * DJ; }
        dLatch = false;
      }
      for (k = 0; k < KB; k++) {
        var pq = PDLY[k], pj0 = pq | 0;
        if (pj0 > DJ1) pj0 = DJ1;
        var pw = pq - pj0;
        var psx = dTabX[pj0] + (dTabX[pj0 + 1] - dTabX[pj0]) * pw, psy = dTabY[pj0] + (dTabY[pj0 + 1] - dTabY[pj0]) * pw;
        PDX[k] += psx; PDY[k] += psy; PSTX[k] = psx; PSTY[k] = psy;
        PLGX[k] = dCumX - (dPrvX[pj0] + (dPrvX[pj0 + 1] - dPrvX[pj0]) * pw); PLGY[k] = dCumY - (dPrvY[pj0] + (dPrvY[pj0 + 1] - dPrvY[pj0]) * pw);
      }
    } else for (k = 0; k < KB; k++) { PLGX[k] = 0; PLGY[k] = 0; PSTX[k] = 0; PSTY[k] = 0; }
    for (k = 0; k < KB; k++) {
      var tx = tgX[k], ty = tgY[k], gs = 1;
      if (gathering) {
        var s = (lifeT - gT0[k]) / gTT[k];
        s = s < 0 ? 0 : s > 1 ? 1 : s;
        s = s * s * s * (s * (s * 6 - 15) + 10);
        gs = s;
        var ca = Math.cos(gCurl[k] * (1 - s)), sa = Math.sin(gCurl[k] * (1 - s));
        tx += (gOX[k] * ca - gOY[k] * sa) * (1 - s);
        ty += (gOX[k] * sa + gOY[k] * ca) * (1 - s);
      }
      var otx = 0, oty = 0;
      if (lean > 0.01) {
        var rx = ptr.x - tx, ry = ptr.y - ty, rd = Math.sqrt(rx * rx + ry * ry) + 1e-3;
        var gate = 1 - sstep(0.9 * U, 1.7 * U, rd);
        var mag = rd - 0.3 * U;                         // comes toward it, but leaves it room
        if (mag > 0.35 * U) mag = 0.35 * U;
        mag *= gate * lean * (k < 2 ? 0.25 : 1) * T.lean;
        otx = rx / rd * mag; oty = ry / rd * mag;
      }
      pOX[k] += (otx - pOX[k]) * kLean; pOY[k] += (oty - pOY[k]) * kLean;
      tx += pOX[k] - PLGX[k]; ty += pOY[k] - PLGY[k];
      if (!gathering) {
        // (the screen's edge is a wall to its lobes as well: one that would reach out past it lies up against it,
        // so that a dart which ends at the edge does not carry a third of the body off the screen)
        var pwe = PRD[k] * 0.92;
        if (W > 2 * pwe) { if (tx < pwe) tx = pwe; else if (tx > W - pwe) tx = W - pwe; }
        if (H > 2 * pwe) { if (ty < pwe) ty = pwe; else if (ty > H - pwe) ty = H - pwe; }
      }
      var px0 = PDX[k], py0 = PDY[k];
      if (podSnap || px0 !== px0 || py0 !== py0) {
        PDX[k] = tx; PDY[k] = ty; PUX[k] = PUY[k] = 0;
      } else {
        var kf = 1 - Math.exp(-dt / (tgT[k] * (1 - 0.3 * fear) * (1 - 0.25 * stt)));
        var nx = px0 + (tx - px0) * kf, ny = py0 + (ty - py0) * kf;
        var ux = (nx - px0) / dt, uy = (ny - py0) / dt;
        var um = ux * ux + uy * uy;
        if (um > 270400) {                              // a lobe never outruns the grains it carries
          um = 520 / Math.sqrt(um); ux *= um; uy *= um;
          nx = px0 + ux * dt; ny = py0 + uy * dt;
        }
        PDX[k] = nx; PDY[k] = ny;
        PUX[k] += (ux - PUX[k]) * 0.5; PUY[k] += (uy - PUY[k]) * 0.5;
      }
      // shape: the bean along its own axis; a pseudopod along the line from the middle to wherever it has got to
      var axx, axy, sa2 = tgA[k], sb2 = tgB[k];
      if (k < 2) { axx = cs; axy = sn; }
      else {
        var ox = PDX[k] - ancX, oy = PDY[k] - ancY, ol = Math.sqrt(ox * ox + oy * oy);
        if (ol > 8) { axx = ox / ol; axy = oy / ol; } else { axx = Math.cos(pTh[k]); axy = Math.sin(pTh[k]); }
      }
      if (gathering && gs < 0.995) {
        // on its way in, a pod is drawn out along its path: strands, not clumps
        var us = Math.sqrt(PUX[k] * PUX[k] + PUY[k] * PUY[k]);
        var wv = (us > 220 ? 1 : us * (1 / 220)) * (1 - gs * gs * gs);
        if (us > 12) {
          var bx = axx + (PUX[k] / us - axx) * wv, by = axy + (PUY[k] / us - axy) * wv;
          var bl = Math.sqrt(bx * bx + by * by);
          if (bl > 0.2) { axx = bx / bl; axy = by / bl; }
        }
        sa2 += U * 0.7 * wv; sb2 *= 1 - 0.34 * wv;
      }
      PCX[k] = axx; PCY[k] = axy;
      PIA[k] = 1 / (sa2 * sa2); PIB[k] = 1 / (sb2 * sb2); PRD[k] = sa2 > sb2 ? sa2 : sb2;
      mS += PM[k]; mX += PM[k] * PDX[k]; mY += PM[k] * PDY[k];
      if (k >= 2) { qx += PM[k] * (PUX[k] - bvx); qy += PM[k] * (PUY[k] - bvy); }
    }
    podSnap = false;
    gpX = mX / mS; gpY = mY / mS;
    qx /= mS; qy /= mS;

    /* streaming: a fountain seen from above. Near layers run along E and far layers against it, turning
       over at the ends — the roll's axis lies in the screen, so no eddy ever faces the viewer. G does the
       same with three sheets, at an angle, so the sheets braid. */
    var sT = B_TRV / (1 + spd / V_TRV);
    var cm = E_CORE * (0.72 + 0.28 * Math.sin(simT * 0.37 + 0.9));
    var c2 = thC + 1.15 + 0.6 * Math.sin(simT * 0.19), cm2 = E_CORE * E_BRAID;
    for (k = 0; k < KB; k++) {
      if (k < 2) {
        PEX[k] = cs * cm + bvx * sT; PEY[k] = sn * cm + bvy * sT;
        PFX[k] = Math.cos(c2) * cm2; PFY[k] = Math.sin(c2) * cm2;
        PSX[k] = PUX[k] + B_NET * qx; PSY[k] = PUY[k] + B_NET * qy;
      } else {
        var rux = PUX[k] - bvx, ruy = PUY[k] - bvy;
        var sE = B_EXT / (1 + Math.sqrt(rux * rux + ruy * ruy) / V_EXT);
        var ek = E_LOBE * (pA[k] > 1 ? 1 : pA[k]);
        var lcx = PCX[k], lcy = PCY[k];
        var ctw = Math.cos(pTw[k]), stw = Math.sin(pTw[k]);
        PEX[k] = lcx * ek + rux * sE + bvx * sT; PEY[k] = lcy * ek + ruy * sE + bvy * sT;
        PFX[k] = (lcx * ctw - lcy * stw) * ek * E_BRAID; PFY[k] = (lcy * ctw + lcx * stw) * ek * E_BRAID;
        PSX[k] = PUX[k]; PSY[k] = PUY[k];
      }
    }
    // the cup: the near layer runs out onto the pointer
    var cux = PDX[CUP] - gpX, cuy = PDY[CUP] - gpY, cul = Math.sqrt(cux * cux + cuy * cuy) + 1;
    var ce = E_LOBE * 0.7 * PM[CUP] * sstep(0.25 * U, 0.8 * U, cul);
    PEX[CUP] = cux / cul * ce; PEY[CUP] = cuy / cul * ce; PFX[CUP] = PFY[CUP] = 0;
    PSX[CUP] = bvx; PSY[CUP] = bvy;
  }

  function fieldAt(x, y) {
    var F = 0;
    for (var k = 0; k < KP; k++) {
      var mk = PM[k];
      if (mk < 0.02) continue;
      var dx = x - PDX[k], dy = y - PDY[k];
      var da = dx * PCX[k] + dy * PCY[k], db = dy * PCX[k] - dx * PCY[k];
      var q2 = da * da * PIA[k] + db * db * PIB[k];
      if (q2 < 1) { var t = 1 - q2; F += mk * t * t * t; }
    }
    return F;
  }

  // how far the body reaches from (cx, cy) in the direction (ux, uy): out to where its field falls to the rim's
  // value. A lobe held out that way counts (it is what a thing coming from there reaches first)
  function reachToward(cx, cy, ux, uy) {
    var U = bodyR, t;
    for (t = 2.5; t > 0.55; t -= 0.1) if (fieldAt(cx + ux * t * U, cy + uy * t * U) > F_B) return (t + 0.05) * U;
    return 0.55 * U;
  }

  // how close to an edge the centre is allowed to rest (a soft wall pushes back inside this)
  function wallMargin() { return Math.min(bodyR * 1.43 + 28, W * 0.45, H * 0.45); }

  function pickHome() {
    var best = -1e9, bx = W * 0.5, by = H * 0.5, wm = wallMargin() + 8;
    for (var k = 0; k < 60; k++) {
      var x = wm + rnd() * Math.max(1, W - 2 * wm), y = wm + rnd() * Math.max(1, H - 2 * wm);
      if (homeBand) y = homeY;                               // phones: it starts where it will live, not behind the photos
      var sc = Math.max(-1, openness(x, y)) * 2 - Math.abs(y - (MOBILE ? homeY : H * 0.3)) / H * 0.8 + rnd() * 0.15;
      if (sc > best) { best = sc; bx = x; by = y; }
    }
    ancX = bx; ancY = by; wpX = bx; wpY = by; bvx = bvy = 0; vdX = vdY = 0;
    gpX = repX = bx; gpY = repY = by;
  }

  // the least open point on the straight way there (it does not stroll behind the photo or across the text)
  function pathLow(x, y) {
    var lo = 1;
    for (var s = 2; s <= 6; s++) {
      var t = s / 7, o = openness(ancX + (x - ancX) * t, ancY + (y - ancY) * t);
      if (o < lo) lo = o;
    }
    return lo;
  }

  function pickWaypoint() {
    var best = -1e9, bx = ancX, by = ancY;
    var mx = wallMargin() + 8, my = mx, myB = homeBand ? Math.min(my, H - homeY) : my;   // phones: down to its band
    var far = (trips++ > 1 && rnd() < 0.14) ? 0 : 1;
    for (var k = 0; k < 36; k++) {
      var x = mx + rnd() * Math.max(1, W - 2 * mx), y = my + rnd() * Math.max(1, homeBand ? H - my - myB : H - 2 * my);
      var d = Math.sqrt((x - ancX) * (x - ancX) + (y - ancY) * (y - ancY));
      var op = openness(x, y), lo = pathLow(x, y);
      var sc = (op < 0.3 ? op * 4 - 0.7 : op * 1.7) + (lo < 0.05 ? (lo - 0.05) * 3 - 0.9 : 0) -
        far * Math.abs(d - 300) / 620 + rnd() * 0.45 -
        (MOBILE ? Math.abs(y - homeY) / H * 1.2 : 0);          // phones: the empty lower part of the screen
      if (sc > best) { best = sc; bx = x; by = y; }
    }
    wpX = bx; wpY = by;
  }

  var wallUp = true;      // the wall the last rayRoom / dartRoom met runs up and down (a side of the screen or of the photos); false: across
  function rayRoom(ex, ey, m) {
    if (m === undefined) m = bodyR * 0.6;
    var tx = ex > 1e-4 ? (W - m - ancX) / ex : ex < -1e-4 ? (m - ancX) / ex : 1e9;
    var ty = ey > 1e-4 ? (H - m - ancY) / ey : ey < -1e-4 ? (m - ancY) / ey : 1e9;
    var t = tx < ty ? tx : ty;
    wallUp = tx < ty;
    return t < 0 ? 0 : t;
  }

  // is that point in behind the photos? (their box, grown by m)
  function inPhotos(x, y, m) {
    if (obsN <= obsTextN) return false;
    var i = obsTextN * 4;
    return x > obsR[i] - m && x < obsR[i + 2] + m && y > obsR[i + 1] - m && y < obsR[i + 3] + m;
  }

  // room for a dart that way: as far as the screen's edge (rayRoom), and the photos count as glass too. Their box,
  // grown by most of a body: from inside that, a way that leads further in has no room at all; along them, or out, is free
  function dartRoom(ex, ey, m) {
    var t = rayRoom(ex, ey, m);
    if (obsN > obsTextN) {
      var i = obsTextN * 4, pm = bodyR * 0.7, l = obsR[i] - pm, tp = obsR[i + 1] - pm, r = obsR[i + 2] + pm, b = obsR[i + 3] + pm;
      if (ancX > l && ancX < r && ancY > tp && ancY < b) {
        var dl = ancX - l, dr = r - ancX, du = ancY - tp, db = b - ancY, mn = Math.min(dl, dr, du, db);
        var nx = mn === dl ? -1 : mn === dr ? 1 : 0, ny = nx !== 0 ? 0 : mn === du ? -1 : 1;
        if (ex * nx + ey * ny <= -0.2) { wallUp = nx !== 0; return 0; }
      } else {
        var t0 = -1e9, t1 = 1e9, a, c, sw, up = true;
        if (ex > 1e-4 || ex < -1e-4) { a = (l - ancX) / ex; c = (r - ancX) / ex; if (a > c) { sw = a; a = c; c = sw; } if (a > t0) t0 = a; if (c < t1) t1 = c; }
        else if (ancX <= l || ancX >= r) return t;
        if (ey > 1e-4 || ey < -1e-4) { a = (tp - ancY) / ey; c = (b - ancY) / ey; if (a > c) { sw = a; a = c; c = sw; } if (a > t0) { t0 = a; up = false; } if (c < t1) t1 = c; }
        else if (ancY <= tp || ancY >= b) return t;
        if (t0 <= t1 && t0 >= 0 && t0 < t) { t = t0; wallUp = up; }
      }
    }
    return t;
  }

  // (dial "startle") the way a dart goes: the way it wants (wx, wy: directly away) if there is room that way and
  // the photos are not in it; otherwise the nearest way round that there is, turning as little as it must. fresh:
  // a new fright (the clock of the escape starts again)
  var DART_ANG = [0, 0.26, -0.26, 0.52, -0.52, 0.79, -0.79, 1.05, -1.05, 1.4, -1.4, 1.83, -1.83, 2.4, -2.4];
  function chooseDart(wx, wy, fresh) {
    var need = bodyR * 0.5, bestI = 0, bestS = -1e9;       // (room to set off: at the edge of the screen it veers along it)
    for (var k = 0; k < DART_ANG.length; k++) {
      var a = DART_ANG[k], ca = Math.cos(a), sa = Math.sin(a);
      var ex = wx * ca - wy * sa, ey = wy * ca + wx * sa;
      var room = rayRoom(ex, ey, bodyR * 0.95);
      // (what lies along the way, as far as it could go that way: the photos, the text)
      var reach = room < bodyR * 0.6 ? bodyR * 0.6 : room < bodyR * 1.9 ? room : bodyR * 1.9;
      var open = Math.min(openness(ancX + ex * reach * 0.5, ancY + ey * reach * 0.5, false), openness(ancX + ex * reach, ancY + ey * reach, false));
      var ok = room >= need && open > -0.2;
      if (ok) { bestI = k; break; }                     // the first that will do is the least turned
      var sc = Math.min(room, need) / need + 0.5 * Math.max(-1, open) - 0.25 * Math.abs(a);
      if (sc > bestS) { bestS = sc; bestI = k; }
    }
    var b = DART_ANG[bestI], cb = Math.cos(b), sb = Math.sin(b);
    escTX = wx * cb - wy * sb; escTY = wy * cb + wx * sb;
    if (fresh) { escAge = 0; escSpin = rayRoom(-escTY, escTX) > rayRoom(escTY, -escTX) ? 1 : -1; }
  }

  // (dial "startle") A real fright looks where it is going before it sets off. Where it lives, between the photos and
  // the screen's edge, most ways it could dart have a wall close ahead: the photos (glass to it) or the edge.
  // - If the way it means to go, and on along that wall the way it would turn, is a dead end (a corner), it goes the
  //   other way along the wall from the start, when that way is open; and when the thing is right on it, so that no
  //   way is toward the thing, straight back the other way if that is open.
  // - Otherwise it goes the way it means to, but with the wall close ahead it sets off partly along the wall
  //   already, the more the closer the wall is (right at the wall: along it), so that the turn is not all made at
  //   the wall; with a body's radius of room ahead it sets off straight and curves as it comes to the wall (brain).
  // want: how far a whole fright sends it; onIt: the pointer is on the body
  var PLAN_M = 0.95;
  function planWay(want, onIt) {
    var el = Math.sqrt(escX * escX + escY * escY);
    if (el < 0.3) return;
    var ex = escX / el, ey = escY / el, m = bodyR * PLAN_M;
    var rA = dartRoom(ex, ey, m), up = wallUp;
    if (rA >= want) return;
    var tx = up ? 0 : 1, ty = up ? 1 : 0, along = ex * tx + ey * ty, al = along < 0 ? -along : along;
    var ra = dartRoom(tx, ty, m), rb = dartRoom(-tx, -ty, m);
    // (the way it would turn along the wall: square on to it, the longer way; otherwise the way it is heading.
    // What that way holds once it has come to the wall; and the other way)
    var sq = al < 0.35, sg = sq ? (ra >= rb ? 1 : -1) : along > 0 ? 1 : -1;
    var rh = sg > 0 ? ra : rb, ro = sq ? 0 : sg > 0 ? rb : ra;
    if (!sq) { rh -= al * rA; if (rh < 0) rh = 0; }
    var pathA = rA + 0.85 * rh, bx, by, bl;
    if (pathA < 0.8 * want) {
      if (0.85 * ro > 1.3 * pathA) {
        // (the other way along the wall, leaning a little off it)
        bx = -sg * tx + 0.15 * (up ? (ex > 0 ? -1 : 1) : 0); by = -sg * ty + 0.15 * (up ? 0 : (ey > 0 ? -1 : 1));
        bl = Math.sqrt(bx * bx + by * by);
        escTX = escX = bx / bl; escTY = escY = by / bl; escLock = 0.7;
        return;
      }
      if (onIt && dartRoom(-ex, -ey, m) > 1.3 * pathA) { escTX = escX = -ex; escTY = escY = -ey; escLock = 0.7; return; }
    }
    var w = sstep(0.25 * bodyR, bodyR, rA);
    if (w < 0.98) {
      bx = ex * w + sg * tx * (1 - w); by = ey * w + sg * ty * (1 - w); bl = Math.sqrt(bx * bx + by * by);
      if (bl > 0.05) { escTX = escX = bx / bl; escTY = escY = by / bl; escLock = 0.7; }
    }
  }

  // an animal picks an escape route once; after that it is all forces
  function chooseEscape(wx, wy) {
    var best = -1e9, bx = wx, by = wy;
    var sp = Math.sqrt(bvx * bvx + bvy * bvy) + 1;
    for (var k = 0; k < 14; k++) {
      var a = k * (TWO_PI / 14) + 0.11;
      var ex = Math.cos(a), ey = Math.sin(a);
      var rmax = T.startle > 0 ? 420 : 300, room = Math.min(rmax, rayRoom(ex, ey)) / rmax;
      var sc = 1.5 * (ex * wx + ey * wy) + 1.25 * room +
        0.6 * Math.max(-1, openness(ancX + ex * 150, ancY + ey * 150, T.startle <= 0)) + 0.6 * Math.max(-1, openness(ancX + ex * 300, ancY + ey * 300, T.startle <= 0)) +
        0.25 * (ex * bvx + ey * bvy) / sp * Math.min(1, sp / 200) + rnd() * 0.08;
      if (sc > best) { best = sc; bx = ex; by = ey; }
    }
    escTX = bx; escTY = by; escAge = 0;
    // the glide bends toward whichever side has more room
    escSpin = rayRoom(-by, bx) > rayRoom(by, -bx) ? 1 : -1;
  }

  /* ------------------------------------------------------------------ */
  /* Brain: mood, and one desired velocity                              */

  var touchT = 0;      // (dial "hold") how recently the pointer was stroking through the body
  /* Curiosity as an animal has it. It notices a pointer anywhere on the page and comes. A pointer in a new place
     is a new thing ("nov"): it rushes up to it, stops short, reaches out, darts back, and comes again closer, less
     wary each time, until it settles onto it. A pointer that lies still for long stops being interesting ("bore")
     until it stirs. A fright makes the thing new again. */
  var nov = 0, bore = 0, probeX = -1e5, probeY = -1e5, ptrGoneT = 9, noticeR = 900;
  var sniffT = 0, sniffDur = 0.4, sniffV = 0, sniffSide = 1, dwellT = 0, dwellFor = 0.3, quickK = 0;
  var novTo = 0, spF = 0, sdF = 0;         // what the novelty is easing toward; the approach as it is actually commanded (eased)
  var pauseT = 0, goK = 1;                 // after a dart back it hangs for a moment before it comes again, and sets off gently
  var frightNew = 0;                       // a fright is waiting to make the thing new again (once the fright is over)

  /* (dial "waves") Turning waves, the thing a murmuration is filmed for. When the body turns, starts, notices
     the pointer, or now and then by itself, a straight front crosses it in about two thirds of a second; as it
     passes, the rods tip out of the plane together (shorter, dimmer) and settle again: a dark band rolling
     through the body. Each front: its direction, how far it has got, how strong it is. */
  var idleT = 0, restLvl = 0, restK = 0, wakeK = 0;      // (dial "sleepy") seconds since the pointer last did anything; how settled it is; the stretch on waking
  function restStep(dt, rawDt) {
    var active = ptr.on && !ptr.blocked && (ptr.sv > 12 || cur > 0.3);
    if (active) idleT = 0; else idleT += rawDt;
    var want = T.sleepy > 0 ? sstep(18, 30, idleT) : 0;
    var was = restLvl;
    restLvl += (want - restLvl) * (1 - Math.exp(-dt / (want > restLvl ? 5 : 0.45)));
    if (was > 0.35 && want === 0 && wakeK < 0.05) wakeK = was;          // it was resting and something has come: a stretch
    wakeK *= Math.exp(-dt / 0.9);
    restK = restLvl * T.sleepy; if (restK > 1) restK = 1;
  }

  var WV_MAX = 4, waveN = 0;
  var WVX = new Float32Array(WV_MAX), WVY = new Float32Array(WV_MAX), WVS = new Float32Array(WV_MAX);
  var WVA = new Float32Array(WV_MAX), WVT = new Float32Array(WV_MAX), WVK = new Float32Array(WV_MAX);
  var waveCool = 0, waveIdleT = 4, hvX = 0, hvY = 0, curWas = 0;
  function launchWave(dx, dy, k) {
    if (waveN >= WV_MAX || k <= 0.02) return;
    var l = Math.sqrt(dx * dx + dy * dy); if (l < 1e-4) return;
    WVX[waveN] = dx / l; WVY[waveN] = dy / l; WVT[waveN] = 0; WVK[waveN] = k; WVS[waveN] = -1e6; WVA[waveN] = 0;
    waveN++;
  }
  function wavesStep(dt) {
    var U = bodyR, c = 4.2 * U, span = 1.85 * U, dur = 2 * span / c, k, j;
    if (T.waves > 0 && life === LIFE_ALIVE) {
      var vm = Math.sqrt(vdX * vdX + vdY * vdY);
      if (waveCool > 0) waveCool -= dt;
      // a turn or a start: where it wants to go has swung away from where it was going
      var dvx = vdX - hvX, dvy = vdY - hvY, dvm = Math.sqrt(dvx * dvx + dvy * dvy);
      var kh = 1 - Math.exp(-dt / 0.4); hvX += dvx * kh; hvY += dvy * kh;
      if (waveCool <= 0 && dvm > 135 && vm > 70) { launchWave(-vdX, -vdY, Math.min(1, dvm * (1 / 260))); waveCool = 1.7; }
      // it notices the pointer: the front starts on the side that faces it
      if (waveCool <= 0 && cur > 0.5 && curWas <= 0.5 && ptr.on) { launchWave(repX - ptr.x, repY - ptr.y, 0.7); waveCool = 1.7; }
      curWas = cur;
      // by itself, now and then, never on a beat
      waveIdleT -= dt * T.waveRate;
      if (waveIdleT <= 0) {
        waveIdleT = 4.5 + 7 * rnd();
        if (waveCool <= 0 && fear < 0.1) { var wa = rnd() * TWO_PI; launchWave(Math.cos(wa), Math.sin(wa), 0.5 + 0.2 * rnd()); waveCool = 1.7; }
      }
    }
    for (k = 0; k < waveN; k++) {
      WVT[k] += dt;
      var t = WVT[k];
      if (t >= dur) {                                   // it has crossed: drop it (the last one takes its slot)
        j = --waveN;
        WVX[k] = WVX[j]; WVY[k] = WVY[j]; WVT[k] = WVT[j]; WVK[k] = WVK[j]; WVS[k] = WVS[j]; WVA[k] = WVA[j];
        k--; continue;
      }
      WVS[k] = -span + c * t;
      var env = t < 0.2 ? t * (1 / 0.2) : t > dur - 0.24 ? (dur - t) * (1 / 0.24) : 1;
      env = env * env * (3 - 2 * env);
      WVA[k] = WVK[k] * env * T.waves;
    }
  }
  var wakeRms = 0;     // how much of the pointer's push is still in the body: rms of the momentum it handed over, px/s

  function brain(dt, rawDt) {
    var R = bodyR;
    var alive = life === LIFE_ALIVE;
    var cX = alive ? repX : gpX, cY = alive ? repY : gpY;

    /* pointer kinematics */
    var rvx = 0, rvy = 0;
    segL = 0;
    if (ptr.on) {
      if (ptr.fresh) { ptr.fresh = false; ptr.px = ptr.x; ptr.py = ptr.y; qsX = qsY = 0; qsDt = 0; qp1 = qp2 = 0; }
      var mvx = ptr.x - ptr.px, mvy = ptr.y - ptr.py;
      rvx = mvx / rawDt; rvy = mvy / rawDt;
      // a frame that came very late says nothing about the path in between: then only where it is now counts
      if (rawDt < 0.1) { segX = ptr.px; segY = ptr.py; segL = Math.sqrt(mvx * mvx + mvy * mvy); }
      // the quick read: the last two frames together, but no more than the middle one of the last three frames'
      // own speeds. A mouse that reports in bursts (nothing, nothing, then a jump) is not a rush; two fast frames
      // running are
      qvX = (mvx + qsX) / (rawDt + qsDt); qvY = (mvy + qsY) / (rawDt + qsDt);
      var qp0 = Math.sqrt(rvx * rvx + rvy * rvy);
      var qMed = qp0 > qp1 ? (qp1 > qp2 ? qp1 : qp0 > qp2 ? qp2 : qp0) : (qp0 > qp2 ? qp0 : qp1 > qp2 ? qp2 : qp1);
      // ...nor than the last frames together, the newest counting most (two of them when they already span 45 ms)
      var qMean = rawDt + qsDt > 0.045 ? (qp0 + qp1) * 0.5 : (2 * qp0 + 2 * qp1 + qp2) * 0.2; if (qMean < qMed) qMed = qMean;
      var qNow = Math.sqrt(qvX * qvX + qvY * qvY);
      if (qNow > qMed) { var qCut = qMed / (qNow + 1e-3); qvX *= qCut; qvY *= qCut; }
      qp2 = qp1; qp1 = qp0;
      qsX = mvx; qsY = mvy; qsDt = rawDt;
      ptr.px = ptr.x; ptr.py = ptr.y;
    } else { qvX = qvY = 0; qsX = qsY = 0; qsDt = 0; qp1 = qp2 = 0; }
    var pdt = rawDt > 0.05 ? 0.05 : rawDt;                  // the hand moves in real time, whatever the speed dial says
    var kS = 1 - Math.exp(-pdt / 0.045);
    ptr.vx += (rvx - ptr.vx) * kS; ptr.vy += (rvy - ptr.vy) * kS;
    var vfast = Math.sqrt(ptr.vx * ptr.vx + ptr.vy * ptr.vy);
    ptr.sv += (Math.sqrt(rvx * rvx + rvy * rvy) - ptr.sv) * (1 - Math.exp(-pdt / 0.095));
    var speed = ptr.sv;
    // the way it has been going, over the last eighth of a second or so (a hand's flick is roughly one direction;
    // any two frames of it are not): this is the direction a dart is away from
    var kAv = 1 - Math.exp(-pdt / 0.13);
    avX += (rvx - avX) * kAv; avY += (rvy - avY) * kAv;
    var pOn = ptr.on && !ptr.blocked && alive;
    var pSee = ptr.on && alive;        // a thing coming at it is seen wherever the pointer is, over the photos or a link as well
    var dxp = cX - ptr.x, dyp = cY - ptr.y;
    var dp = Math.sqrt(dxp * dxp + dyp * dyp) + 1e-3;
    var edge = dp - R; if (edge < 0) edge = 0;
    var inside = 1 - sstep(0.85 * R, 1.45 * R, dp);
    // (dial "hold") how recently the pointer was stroking through the body; it fades whether or not the pointer stays
    var tch = pOn ? (1 - sstep(1.1 * R, 1.9 * R, dp)) * sstep(110, 300, speed) : 0;
    touchT += (tch - touchT) * (1 - Math.exp(-dt / (tch > touchT ? 0.08 : 1.5 / (T.recover > 0.5 ? T.recover : 0.5))));
    var holdK = 1 - T.hold * sstep(0.05, 0.5, touchT);        // held in full until it has half let go, then eases back

    /* fear is about being rushed: closing speed from within a couple of body lengths, or a fast sweep through the body */
    var threat = 0, toward = 0;
    urg *= Math.exp(-dt / 0.3);                              // how nearly on it the thing was when it was last seen coming
    // (dial "startle") what frightens it is what frightened it before, but it is felt sooner: the quick read of the
    // pointer's speed counts as well as the smooth one
    var stl = T.startle > 1 ? 1 : T.startle;
    var vth = vfast, tvx = ptr.vx, tvy = ptr.vy;
    var qv = Math.sqrt(qvX * qvX + qvY * qvY) * stl;
    if (qv > vth) { vth = qv; tvx = qvX * stl; tvy = qvY * stl; }
    if (pSee && vth > 200) {
      var closing = (tvx * dxp + tvy * dyp) / dp;
      toward = closing / (vth + 1);
      var er = edge / (2.2 * R);
      var nearK = 1 / (1 + er * er), loom = 0;
      var szK = R * (1 / 128); szK = szK > 1 ? 1 : szK < 0.5 ? 0.5 : szK;      // on a small body (a phone) "too fast" is slower
      // (dial "lead") WHEN a thing that is coming frightens it: not when the hand sets off, but when the thing is
      // about to arrive. arrK is 1 once it will be at the body's edge within the lead time at the speed it is closing
      // (LEAD_S: a few frames, about the least it needs to be out of the way), and 0 until it is nearly that close.
      // Before that it shows nothing at all: no flinch, no lean, no drawing in at something that is still far off
      var arrK = nearK;
      if (stl > 0) {
        // (its edge on the side the thing is coming from: a lobe it is holding out that way is reached first)
        var edgeA = edge;
        if (closing > 200 && dp < 4 * R) { edgeA = dp - reachToward(cX, cY, -dxp / dp, -dyp / dp); if (edgeA > edge) edgeA = edge; if (edgeA < 0) edgeA = 0; }
        // (how fast it is coming NOW: the quick read falls the moment a hand begins to pull up, the smooth one is a
        // twentieth of a second behind; a hand that stops short has not arrived, however fast it set off)
        var cNow = closing + ((qvX * dxp + qvY * dyp) / dp - closing) * stl;
        if (cNow > closing) cNow = closing;
        var arr = edgeA - (cNow > 0 ? cNow : 0) * LEAD_S * T.lead;            // how far it still has to come, less the lead
        arrK += (1 - sstep(0, 0.3 * R, arr) - nearK) * stl;
      }
      if (stl > 0 && closing > 0) {
        // (dial "startle") something fast and aimed at it, about to arrive. There is a speed that is too fast:
        // about 1100 px/s is still a stroke, by about 1650 px/s it is off, at his "skittish" setting of 0.5
        var miss = Math.abs(tvx * dyp - tvy * dxp) / (vth + 1);
        loom = arrK * (1 - sstep(1.1 * R, 2.1 * R, miss)) * stl * sstep(560 * szK, 820 * szK, closing * T.skittish);
        if (loom > urg) urg = loom;
      }
      var tOut = pOn && closing > 0 ? sstep(420, 1500, closing * T.skittish) * arrK * (1 - 0.4 * inside) : 0;
      var loomIn = loom * (1 - 0.4 * inside); if (loomIn > tOut) tOut = loomIn;
      var tIn = pOn ? sstep(950, 2300, vth * T.skittish) * inside : 0;
      if (pOn && stl > 0) {
        var tHit = sstep(600 * szK, 900 * szK, vth * T.skittish) * inside * (0.15 + 0.85 * (toward > 0 ? toward : 0));     // (hardly at all for a thing that is leaving)
        tIn += (tHit - tIn) * stl;
      }
      threat = (tOut > tIn ? tOut : tIn) * (1 - 0.25 * trust);
      if (T.habituate > 0) {
        // (dial "habituate") each rush counts once, by its worst moment, toward its being used to them: a third
        // of the way for a real one. The fright itself stays whole until it has nearly stopped minding (how FAR
        // it goes is what shrinks, with hbS, where the dart is sent)
        // (what it is used to is rushes about this fast, hbV. One clearly faster gets through: half as fast again
        // begins to, twice as fast wholly, and it then minds the rest more again)
        if (hbPeak < 0.06) hbV0 = hbV;                         // (a new rush: judged against the ones before it)
        var hbG = hbV0 > 0 && threat > 0.2 ? sstep(1.35, 2.0, vth / hbV0) : 0;      // (only a rush at it counts, not a flick away)
        if (hbG > hbBreak) hbBreak = hbG;
        if (hbBreak > 0.5 && (hbCalm >= 0 || hab > 0.5)) { hbCalm = -1; hab = 0.5; hbT = 0; }
        if (hbCalm < 0 && threat > 0.2 && vth > hbV) hbV = vth;
        if (hbCalm < 0 && threat > hbPeak) {
          hab += (threat - hbPeak) * 0.25 * T.habituate; hbT = 0;
          if (hab >= 0.97) { hab = 1; hbCalm = 0; }
        }
        if (threat > hbPeak) hbPeak = threat;
        hbE = hbS + (1 - hbS) * hbBreak;
        // (when it does not mind at all it still knows: a sixth of the fright is left, a flinch and a lean, no dart)
        if (hbE < 0.33) threat *= hbE * 3 > 0.16 ? hbE * 3 : 0.16;
      } else hbE = 1;
    }
    ptrHold *= Math.exp(-dt / (0.3 - 0.1 * stl));
    if (threat > ptrHold) ptrHold = threat;
    threatHold *= Math.exp(-dt / (0.3 - 0.1 * stl));
    if (threat > threatHold) threatHold = threat; else threat = threatHold;
    var f0 = fear;
    // (a real fright is felt at once; a half fright builds a little, so one uneven report from the mouse is not a scare)
    fear += (threat - fear) * (1 - Math.exp(-dt / (threat > fear ? 0.06 - (fear < 0.45 && urg < 0.2 ? 0.028 : 0.04) * stl : 1.5 * T.calm * (1 - 0.3 * stl))));
    var rise = fear - f0;
    /* (dial "habituate") Rushed again and again it minds less each time: it goes far, then less far, then less,
       then not at all (hab: how used to it, a third more with each real rush). Once it does not mind at all a
       clock starts that more rushes do not reset (hbCalm): nothing for about four seconds, then more and more, and
       after eight it minds as it did and the count starts again. Left alone before that, it forgets in a few
       seconds. hbS is what is in use: it follows half a second behind, so the rush that tips it is still felt */
    hbPeak *= Math.exp(-dt / 0.3); hbBreak *= Math.exp(-dt / 0.6);
    if (hbCalm >= 0) { hbCalm += pdt; if (hbCalm >= 8) { hbCalm = -1; hab = 0; hbV = 0; hbV0 = 0; } }
    else { hbT += pdt; if (hbT > 3 && hab > 0) { hab -= pdt / 4; if (hab <= 0) { hab = 0; hbV = 0; hbV0 = 0; } } }
    var hbNow = T.habituate > 0 ? (hbCalm >= 0 ? sstep(3.5, 8, hbCalm) : 1 - hab) : 1;
    hbS += (hbNow - hbS) * (1 - Math.exp(-dt / 0.35));
    if (!(pSee && vth > 200)) hbE = hbS + (1 - hbS) * hbBreak;
    escAge += dt; if (escLock > 0) escLock -= dt;
    if (rise > 0.003 && pSee && vth > 200) {
      var away = sstep(0.2 * R, 0.8 * R, dp);
      var ivf = 1 / (vth + 1e-3);
      // the side it is coming from
      var tx0 = -dxp / dp * away - tvx * ivf * (1 - away), ty0 = -dyp / dp * away - tvy * ivf * (1 - away);
      thrX += (tx0 - thrX) * 0.5; thrY += (ty0 - thrY) * 0.5;
      var tl = Math.sqrt(thrX * thrX + thrY * thrY) || 1; thrX /= tl; thrY /= tl;
      var tw = toward > 0 ? toward : 0;
      if (T.startle > 0) {
        // (dial "startle") directly away. The way the thing has been going (averaged, so a hand's rough direction
        // counts, not the last two frames of it), and away from where the thing is when it is not coming straight
        // at it; if the thing is going the other way, simply away from it. No stepping aside, no curve. Chosen
        // when the fright begins and trued up over its first tenth of a second, as the direction becomes plain
        if ((f0 < 0.1 || escAge < 0.1 || escAge > 0.7) && escLock <= 0) {
          var avl = Math.sqrt(avX * avX + avY * avY);
          var hx = avl > 80 ? avX / avl : tvx * ivf, hy = avl > 80 ? avY / avl : tvy * ivf;
          var wx = hx * (tw * (1 - 0.4 * away) - 0.6 * (1 - tw) * (1 - away)) + dxp / dp * away * (0.4 + 0.6 * (1 - tw));
          var wy = hy * (tw * (1 - 0.4 * away) - 0.6 * (1 - tw) * (1 - away)) + dyp / dp * away * (0.4 + 0.6 * (1 - tw));
          var wl = Math.sqrt(wx * wx + wy * wy);
          if (wl < 0.05) { wx = dxp / dp; wy = dyp / dp; wl = 1; }
          var eFresh = f0 < 0.1 || escAge > 0.7;
          chooseDart(wx / wl, wy / wl, eFresh);
          escX = escTX; escY = escTY;
          if (f0 < 0.1) { ripT = 0; ripX = ptr.x; ripY = ptr.y; }
        }
      } else if (f0 < 0.1 || escAge > 0.7) {
        // away from it — and out of its path, if it is coming straight through
        var nxp = -tvy * ivf, nyp = tvx * ivf;
        var side = nxp * dxp + nyp * dyp;
        if (Math.abs(side) < 14) side = rayRoom(nxp, nyp) > rayRoom(-nxp, -nyp) ? 1 : -1;
        side = side > 0 ? 1 : -1;
        var wx0 = dxp / dp * away * (1 - 0.35 * tw) + nxp * side * (0.75 * tw * away + 1 - away);
        var wy0 = dyp / dp * away * (1 - 0.35 * tw) + nyp * side * (0.75 * tw * away + 1 - away);
        var wl0 = Math.sqrt(wx0 * wx0 + wy0 * wy0) || 1;
        chooseEscape(wx0 / wl0, wy0 / wl0);
        if (f0 < 0.1) { escX = escTX; escY = escTY; ripT = 0; ripX = ptr.x; ripY = ptr.y; }
      }
    }
    if (rise > 0) { ripA += rise * 1.6; if (ripA > 1) ripA = 1; }
    ripA *= Math.exp(-dt / 0.55); ripT += dt;
    // the glide curves
    if (fear > 0.05) {
      var spin = escSpin * 0.75 * sstep(0.05, 0.35, fear) * dt;
      var ecx = escTX - escTY * spin, ecy = escTY + escTX * spin, ecl = Math.sqrt(ecx * ecx + ecy * ecy) || 1;
      escTX = ecx / ecl; escTY = ecy / ecl;
    }
    var ke = 1 - Math.exp(-dt / 0.16);
    escX += (escTX - escX) * ke; escY += (escTY - escY) * ke;
    // (dial "startle") the flinch, all of it in the frame the fright arrives: the body pulls itself together
    // (podsStep) and, when the fright is something rushing at it, it darts: out of the way at once, not by
    // gathering speed. A small fright is a twitch, a real one a body length
    startle *= Math.exp(-dt / 0.3);
    stS += (startle - stS) * (1 - Math.exp(-dt / (startle > stS ? 0.1 : 0.14)));
    fearS += (fear - fearS) * (1 - Math.exp(-dt / 0.14));
    dartAge += dt; dartK *= Math.exp(-dt / 1.1);
    /* The dart. It is off before the thing can reach it: ahead of it and out of its path (escX/escY), to a safe
       distance. How far goes by how frightened it is (dGoal): a half fright is only a lean, a real one about two
       and a half body radii. dartGiven is how much of that it has already been sent, so a fright that grows
       sends it further and one that is fading sends it nowhere; a quarter of it is owed back afterwards. */
    var dGoal = T.startle > 0 ? R * (0.7 + 0.28 * T.flee) * (1 / 1.176) * T.startle * (0.15 * fear + 1.85 * sstep(0.2, 0.65, fear)) * (hbE > 1 ? 1 : hbE) : 0;
    if (dGoal < dartGiven) dartGiven = dGoal;
    if (rise > 0.004 && T.startle > 0 && alive) {
      startle += rise * 1.7 * T.startle * (0.3 + 0.7 * hbE); if (startle > 1) startle = 1;
      if (pSee && vth > 200 && ptrHold > f0 && dGoal > dartGiven) {
        var dj = dGoal - dartGiven; dartGiven = dGoal;
        if (dartAge > 0.2) dartPlan = false;                 // (a new dart)
        if (!dartPlan && dj > 0.35 * R) {
          // (how far a whole fright would send it from here: what it plans for)
          dartPlan = true;
          planWay(R * (0.7 + 0.28 * T.flee) * (1 / 1.176) * T.startle * 2 * (hbE > 1 ? 1 : hbE), dp < 0.7 * R);
        }
        // (the way it means to go; but once it is running along a wall, more fright sends it further the way it is going)
        var djx = escX, djy = escY, djl = dartQx * dartQx + dartQy * dartQy;
        if ((dartSide === 1 || dartSide === -1) && djl > 64) { djl = 1 / Math.sqrt(djl); djx = dartQx * djl; djy = dartQy * djl; }
        dartInX += djx * dj; dartInY += djy * dj;
        backPx -= djx * dj * 0.25; backPy -= djy * dj * 0.25;
        var bpl = backPx * backPx + backPy * backPy, bpM = 0.6 * R;
        if (bpl > bpM * bpM) { bpl = bpM / Math.sqrt(bpl); backPx *= bpl; backPy *= bpl; }
        backX = backY = 0;                                   // (an easing back that was under way is let go)
        var dkT = sstep(0.1, 0.3, fear); if (dartK < dkT) dartK = dkT;
        if (dartAge > 0.2 || dj > 0.35 * R) { dartSide = 0; dartCap = 1e9; }  // (a new dart chooses its own way round an edge; so does a real fright on top of a twitch)
        dartAge = 0;
      }
    }
    if (dartInX !== 0 || dartInY !== 0) {
      // what it has been sent reaches it over a hundredth of a second or so, and its speed then takes a couple more
      // to build (the attack, below): the start is a kick, but it is not a jump
      if (dartQx === 0 && dartQy === 0 && dartVx === 0 && dartVy === 0) { dartT = 0; dartGone = 0; }     // (from rest: a new dart)
      var kIn = 1 - Math.exp(-dt * T.launch / 0.012), dix = dartInX * kIn, diy = dartInY * kIn;
      dartInX -= dix; dartInY -= diy; dartQx += dix; dartQy += diy;
      if (dartInX * dartInX + dartInY * dartInY < 0.01) { dartQx += dartInX; dartQy += dartInY; dartInX = dartInY = 0; }
    }
    dartDX = dartDY = 0;
    if (dartQx !== 0 || dartQy !== 0 || dartVx !== 0 || dartVy !== 0) {
      // no further than a safe distance; and where the edge of the screen, or the photos, are close ahead it veers
      // along them, toward the side with more room, as a fish does at the glass, rather than stopping there or
      // going in behind the photos
      var dql = Math.sqrt(dartQx * dartQx + dartQy * dartQy);
      if (dql > 1) {
        if (dql > 2.8 * R) { dartQx *= 2.8 * R / dql; dartQy *= 2.8 * R / dql; dql = 2.8 * R; }
        var dqx = dartQx / dql, dqy = dartQy / dql, dRm = dartRoom(dqx, dqy, R * 0.95), dUp = wallUp;
        // (where there is not the room for all of it, in a phone's band or a corner, it goes as far as there is room
        // ahead and along the wall, and comes to rest there as gently as it would have anyway, instead of running
        // into the edge at full speed)
        if (dql > dartCap) { dartQx *= dartCap / dql; dartQy *= dartCap / dql; dql = dartCap; }
        // (the faster it is going the sooner it has to begin its turn: it has the glass in view an eighth of a second
        // ahead, as a fish has, and so runs along it instead of into it)
        var dZone = Math.sqrt(dartVx * dartVx + dartVy * dartVy) * 0.13;
        if (dZone < 0.9 * R) dZone = 0.9 * R;
        if (dRm < dql && dRm < dZone) {
          if (dartSide === 0) {
            // which way round is chosen once for the dart (chosen afresh every frame, it could be swung back the way
            // it came once it was up against the edge). The wall ahead runs up and down or across (dUp); along it
            // there are two ways. Square on to it, it takes the one with more room; otherwise the one it is already
            // heading (whether that is a dead end was looked at before it set off: planWay). Not a way that leads in
            // behind the photos or onto the text; with both ways shut it pulls up where it is
            var dTx = dUp ? 0 : 1, dTy = dUp ? 1 : 0;
            var dRa = dartRoom(dTx, dTy, R * 0.95), dRb = dartRoom(-dTx, -dTy, R * 0.95);
            var dAl = dqx * dTx + dqy * dTy, dSq = dAl > -0.35 && dAl < 0.35;
            var dPk = dSq ? (dRa >= dRb ? 1 : -1) : dAl > 0 ? 1 : -1, dRh = dPk === 1 ? dRa : dRb;
            // (coming at the wall on the slant, some of the room along it is used up by the time it gets there)
            if (!dSq) { dRh -= (dAl > 0 ? dAl : -dAl) * dRm; if (dRh < 0) dRh = 0; }
            var dME = R * 0.85;
            var dOa = openness(clamp(ancX + dTx * 1.5 * R, dME, W - dME), clamp(ancY + dTy * 1.5 * R, dME, H - dME), false);
            var dOb = openness(clamp(ancX - dTx * 1.5 * R, dME, W - dME), clamp(ancY - dTy * 1.5 * R, dME, H - dME), false);
            if (dOa < -0.2 && dOb >= -0.2 && dPk === 1) { dPk = -1; dRh = dRb; } else if (dOb < -0.2 && dOa >= -0.2 && dPk === -1) { dPk = 1; dRh = dRa; }
            // (how far it can go from here: what room there is ahead, and most of what there is along the wall the way
            // it will turn. Worked out here, once, while it is still heading at the wall; counted down as it goes)
            dartCap = dRm + 0.85 * dRh;
            if (dartCap < 0.25 * R) dartCap = 0.25 * R;
            if (dql > dartCap) { dartQx *= dartCap / dql; dartQy *= dartCap / dql; dql = dartCap; }
            // (the turn is the short way round to that heading)
            dartSide = (dqx * dTy - dqy * dTx) * dPk >= 0 ? 1 : -1;
            if (dOa < -0.2 && dOb < -0.2) dartSide = 2;
          }
          if (dartSide === 2) { var dCut = Math.exp(-dt / 0.06); dartQx *= dCut; dartQy *= dCut; }
          else {
            // (the turn is the arc that brings it round to run along the wall just as it gets there: spread over the
            // whole run-up, each step turning it by that step's share, instead of being made at the wall in a frame)
            var dCo = dUp ? dqy : dqx; if (dCo < 0) dCo = -dCo;                 // (how nearly along the wall it is heading)
            var dSi = 1 - dCo * dCo, dRad = dRm * (dSi > 0 ? Math.sqrt(dSi) : 0) / (1 - dCo + 1e-3);
            if (dRad < 0.25 * R) dRad = 0.25 * R;
            var dth = dartSide * Math.sqrt(dartVx * dartVx + dartVy * dartVy) * dt / dRad;
            dth = dth > 0.5 ? 0.5 : dth < -0.5 ? -0.5 : dth;
            var dcs = Math.cos(dth), dsn = Math.sin(dth), drx = dartQx * dcs - dartQy * dsn;
            dartQy = dartQy * dcs + dartQx * dsn; dartQx = drx;
            drx = dartVx * dcs - dartVy * dsn; dartVy = dartVy * dcs + dartVx * dsn; dartVx = drx;
          }
        }
      }
      /* (dials "glide", "launch") A burst and a glide, the way a fish darts: never a steady speed, and nothing like
         the even easing in and out of a thing being slid.
         The glide. With r still to go, the speed it coasts at is S(r) = (K1/K2)(e^(K2 r) - 1): how a body slows under
         drag K1 v + K2 v^2, losing speed fastest right after its peak and then in a long tail.
         The burst. From rest it comes up to that over GL_TB (about four frames): hardly moving for the first two
         (a fish's bend), then harder and harder (its stroke), the speed going as the time to the power one and a
         half; at the end of that it is at its fastest, for a frame, and already slowing. A small fright (little to
         go) is slow all the way: a lean. (Worked in steps of at most 8.5 ms, so the frame rate does not change it;
         and a second fright on top of a dart can only add speed at the rate the burst does, so it is not a jolt.) */
      var gr = Math.sqrt(dartQx * dartQx + dartQy * dartQy), gTot = 0;
      if (gr > 1e-4) {
        var gux = dartQx / gr, guy = dartQy / gr, gs = dartVx * gux + dartVy * guy;
        if (gs < 0) gs = 0;
        // (the drag is scaled to the dart: a short one, on a phone's small body, in a corner, or the third rush running, is
        // the same burst and glide made smaller, over in the same time, not a slow even slide; a mere lean stays a lean)
        var gD = dartGone + gr, gSc = GL_DREF / (gD > 40 ? gD : 40);
        gSc = gSc < 1 ? 1 : gSc > 2.2 ? 2.2 : gSc;
        var gk2 = GL_K2 * T.glide * gSc, gN = dt > 0.0255 ? 4 : dt > 0.017 ? 3 : dt > 0.0085 ? 2 : 1, gh = dt / gN;
        var gTb = GL_TB / T.launch, gAm = GL_AMAX * T.launch * gh, gq, gE, gS, gG, gst;
        for (gq = 0; gq < gN; gq++) {
          dartT += gh;
          gE = gk2 * gr; if (gE > 6) gE = 6;
          gS = GL_K1 / gk2 * (Math.exp(gE) - 1);
          gG = dartT / gTb; if (gG > 1) gG = 1;
          gS *= gG * Math.sqrt(gG);
          if (gS > gs + gAm) gS = gs + gAm;
          gs = gS;
          gst = gs * gh; if (gst > gr) gst = gr;
          gr -= gst; gTot += gst;
        }
        dartDX = gux * gTot; dartDY = guy * gTot; dartQx = gux * gr; dartQy = guy * gr; dartVx = gux * gs; dartVy = guy * gs;
        dartGone += gTot;
        if (dartCap < 1e8) { dartCap -= gTot; if (dartCap < 0) dartCap = 0; }
        if (gr < 0.1 && gs < 3) { dartQx = dartQy = dartVx = dartVy = 0; dartSide = 0; dartCap = 1e9; dartPlan = false; }
      } else { dartQx = dartQy = dartVx = dartVy = 0; dartSide = 0; dartCap = 1e9; dartPlan = false; }
      // (never off the screen. What would take it past the margin is not simply left out of this step, which
      // checked the dart for a frame: most of it runs along the edge instead, the way round it has chosen)
      var dMg = R * 0.95, dCx = dartDX, dCy = dartDY, dLx = 0, dLy = 0, dWay = dartSide === 1 || dartSide === -1 ? dartSide : 0;
      if (dCx > 0) { if (ancX + dCx > W - dMg) dCx = ancX < W - dMg ? W - dMg - ancX : 0; }
      else if (dCx < 0) { if (ancX + dCx < dMg) dCx = ancX > dMg ? dMg - ancX : 0; }
      if (dCy > 0) { if (ancY + dCy > H - dMg) dCy = ancY < H - dMg ? H - dMg - ancY : 0; }
      else if (dCy < 0) { if (ancY + dCy < dMg) dCy = ancY > dMg ? dMg - ancY : 0; }
      dLx = dartDX - dCx; if (dLx < 0) dLx = -dLx;
      dLy = dartDY - dCy; if (dLy < 0) dLy = -dLy;
      if (dLx > 0 && dLy === 0) {
        var dSy = dWay !== 0 ? dWay * (dartDX > 0 ? 1 : -1) : dCy > 0.5 ? 1 : dCy < -0.5 ? -1 : 0;   // (the way round it has chosen; failing that, the way it is already sliding)
        dCy += dSy * 0.85 * dLx;
        if (dCy > 0) { if (ancY + dCy > H - dMg) dCy = ancY < H - dMg ? H - dMg - ancY : 0; }
        else if (dCy < 0) { if (ancY + dCy < dMg) dCy = ancY > dMg ? dMg - ancY : 0; }
      } else if (dLy > 0 && dLx === 0) {
        var dSx = dWay !== 0 ? -dWay * (dartDY > 0 ? 1 : -1) : dCx > 0.5 ? 1 : dCx < -0.5 ? -1 : 0;
        dCx += dSx * 0.85 * dLy;
        if (dCx > 0) { if (ancX + dCx > W - dMg) dCx = ancX < W - dMg ? W - dMg - ancX : 0; }
        else if (dCx < 0) { if (ancX + dCx < dMg) dCx = ancX > dMg ? dMg - ancX : 0; }
      }
      // (nor further in behind the photos than it already is: what would take it deeper runs along them instead)
      if (obsN > obsTextN && (dCx !== 0 || dCy !== 0)) {
        var zi = obsTextN * 4, zpm = R * 0.7, zL = obsR[zi] - zpm, zT = obsR[zi + 1] - zpm, zR = obsR[zi + 2] + zpm, zB = obsR[zi + 3] + zpm;
        var zX = ancX + dCx, zY = ancY + dCy;
        if (zX > zL && zX < zR && zY > zT && zY < zB) {
          var zD0 = ancX > zL && ancX < zR && ancY > zT && ancY < zB ? Math.min(ancX - zL, zR - ancX, ancY - zT, zB - ancY) : 0;
          var zdl = zX - zL, zdr = zR - zX, zdu = zY - zT, zdb = zB - zY, zD1 = Math.min(zdl, zdr, zdu, zdb), zBk = zD1 - zD0;
          if (zBk > 0) {
            if (zD1 === zdl || zD1 === zdr) {
              dCx += zD1 === zdl ? -zBk : zBk;
              dCy += (dWay !== 0 ? dWay * (dartDX > 0 ? 1 : -1) : dCy > 0.5 ? 1 : dCy < -0.5 ? -1 : 0) * 0.85 * zBk;
              if (dCy > 0) { if (ancY + dCy > H - dMg) dCy = ancY < H - dMg ? H - dMg - ancY : 0; }
              else if (dCy < 0) { if (ancY + dCy < dMg) dCy = ancY > dMg ? dMg - ancY : 0; }
            } else {
              dCy += zD1 === zdu ? -zBk : zBk;
              dCx += (dWay !== 0 ? -dWay * (dartDY > 0 ? 1 : -1) : dCx > 0.5 ? 1 : dCx < -0.5 ? -1 : 0) * 0.85 * zBk;
              if (dCx > 0) { if (ancX + dCx > W - dMg) dCx = ancX < W - dMg ? W - dMg - ancX : 0; }
              else if (dCx < 0) { if (ancX + dCx < dMg) dCx = ancX > dMg ? dMg - ancX : 0; }
            }
          }
        }
      }
      dartDX = dCx; dartDY = dCy;
    }
    if (dartAge > 0.4 && (backPx !== 0 || backPy !== 0)) {
      var bkG = pOn ? sstep(1.3 * R, 2.4 * R, dp) : 1;       // (not back toward a thing that is still right there)
      backX += backPx * bkG; backY += backPy * bkG; backPx = backPy = 0;
    }
    if (backX !== 0 || backY !== 0 || backVx !== 0 || backVy !== 0) {
      // the leap is over and nothing more has come: it eases part of the way back, and that is where it settles
      springStep(backX, backVx, 1 / 0.3, dt); var bkx = backX - spQ; backX = spQ; backVx = spV;
      springStep(backY, backVy, 1 / 0.3, dt); var bky = backY - spQ; backY = spQ; backVy = spV;
      dartDX += bkx; dartDY += bky; wpX += bkx; wpY += bky;
      if (backX * backX + backY * backY < 0.01 && backVx * backVx + backVy * backVy < 1) backX = backY = backVx = backVy = 0;
    }
    if (fear * 0.9 > wary) wary = fear * 0.9; else wary -= wary * dt / 3.2;
    if (rise > 0) trust *= 1 - 0.6 * rise;
    // the near side pulls in
    var dT = fear * 0.9 * (1 - 0.6 * (dartK > 1 ? 1 : dartK));     // (in a dart it streamlines; it does not clench)
    dentA += (dT - dentA) * (1 - Math.exp(-dt / (dT > dentA ? 0.07 + 0.09 * stl : 0.45)));
    dentX = cX + thrX * 1.05 * R; dentY = cY + thrY * 1.05 * R;

    /* curiosity: a slow, present pointer that is not busy elsewhere. Gentle contact builds trust */
    var ct = 0;
    var stillP = pOn && speed < 10 && (bore > 0.5 || (nov < 0.1 && dp < 1.25 * R));
    bore += ((stillP ? 1 : 0) - bore) * (1 - Math.exp(-dt / (stillP ? 9 : 0.5)));
    if (pOn) {
      var ef = edge / (noticeR * T.eager); ef *= ef;
      ct = (1 - sstep(330, 760, speed)) / (1 + ef * ef) * (1 - 0.8 * wary) * (1 - fear) * (1 - Math.min(1, 1.15 * bore * T.bored));
      ct *= 1 - (dartK > 0.667 ? 1 : 1.5 * dartK) * (T.startle > 1 ? 1 : T.startle);     // ...nor does it come straight back to the thing it fled
    }
    cur += (ct - cur) * (1 - Math.exp(-dt / (ct > cur ? 0.2 / T.eager : 0.8)));
    // what is new: a pointer that has just come, or has gone somewhere else while it was not with it. How new
    // goes by how far off it is: one that turns up on it or beside it is simply met, and the first stop is never
    // further off than about three fifths of the way there
    if (pOn) {
      // (dial "explore") a new way over begins when the pointer has just come, or has got well away from it
      // (the pointer has gone somewhere else, that is: its own dart back from a thing it is sniffing does not count.
      // After a fright it comes back its wary way, never at a rush)
      if (dp < 1.3 * R) { apNear = true; apPX = ptr.x; apPY = ptr.y; }
      var apMx = ptr.x - apPX, apMy = ptr.y - apPY;
      if (ptrGoneT > 0.8 || apNew || (apNear && dp > 2.3 * R && apMx * apMx + apMy * apMy > 2.25 * R * R)) {
        var apX = T.explore > 1 ? T.explore - 1 : 0;      // (above 1 the dial asks for more of it: fewer rushes, more stops)
        var apRush = !apNew && rnd() < 0.2 * (1 - 1.2 * apX);
        apNear = false; apNew = false; apPX = ptr.x; apPY = ptr.y;
        apPace = apRush ? 0.95 + 0.25 * rnd() : 0.52 + 0.38 * rnd();
        apWait = apRush ? 0.04 + 0.14 * rnd() : 0.1 + 0.6 * rnd() * rnd();
        apWeave = apRush ? 0.15 * rnd() : 0.35 + 0.65 * rnd();
        apPh = rnd() * TWO_PI; apPh2 = rnd() * TWO_PI; apFq = 0.4 + 0.45 * rnd(); apSide = rnd() < 0.5 ? -1 : 1;
        apArc = apRush ? 0 : (rnd() - 0.5) * 2.4;        // it comes round a little to one side, and gives that up as it arrives
        apStopAt = !apRush && rnd() < 0.45 + 0.7 * apX ? 0.35 + 0.35 * rnd() : -1;
        apStopT = 0.5 + 0.4 * rnd(); apStopLeft = 0; apDist0 = dp; apT = 0; apGoK = 1; apLive = true;
      }
      var jx = ptr.x - probeX, jy = ptr.y - probeY, jd = Math.sqrt(jx * jx + jy * jy);
      if (dp < 1.25 * R) { probeX = ptr.x; probeY = ptr.y; }              // while it is with it, "here" moves along
      else if (ptrGoneT > 3 || jd > 1.5 * R) {
        var nv = clamp((ptrGoneT > 3 ? dp : jd) / (3.5 * R), 0.35, 1) * (1 - 0.5 * trust);
        var nvNear = (0.62 * dp / R - 0.6) * (1 / 1.3);
        if (nv > nvNear) nv = nvNear > 0 ? nvNear : 0;
        if (nv > novTo) novTo = nv;
      }
      ptrGoneT = 0;
    } else { ptrGoneT += dt; sniffT = 0; dwellT = 0; pauseT = 0; goK = 1; }
    // a fright makes the thing new again: once the fright is over, and as new as the distance it fled
    if (rise > 0.02) frightNew = 1;
    if (frightNew && fear < 0.15 && rise <= 0) {
      frightNew = 0;
      var nvF = (0.62 * dp / R - 0.6) * (1 / 1.3); if (nvF > 0.7) nvF = 0.7;
      if (pOn && nvF > novTo) novTo = nvF;
      if (pOn) apNew = true;
    }
    novTo -= novTo * dt / 7;                                   // ...and time near it makes it familiar
    nov += (novTo - nov) * (1 - Math.exp(-dt / (novTo > nov ? 0.12 : 0.4)));
    var gentle = pOn && speed < 320 && dp < R * 1.25 && fear < 0.2;
    trust += ((gentle ? 1 : 0) - trust) * (1 - Math.exp(-dt / (gentle ? 4.5 : 30)));
    attn -= attn * dt / 2.2;
    leanK = pOn ? cur * (1 - fear) : 0;

    /* one desired velocity from wander / approach / flee; the body follows by reaching */
    var calm = 1 - fear, open0 = openness(ancX, ancY);
    // phones: when it finds itself above its band (behind the photos, up by the text) it stops wandering and goes home
    var goHome = homeBand && homeY - ancY > R;
    if (goHome) { travelling = false; wpX = ancX; wpY = ancY; if (restT < 1) restT = 1; }
    var wdx = wpX - ancX, wdy = wpY - ancY, wd = Math.sqrt(wdx * wdx + wdy * wdy) + 1e-3;
    if (alive && cur < 0.25 && fear < 0.15) {
      if (travelling) {
        travelT += dt;
        if (wd < 34 || travelT > 16) { travelling = false; wpX = ancX; wpY = ancY; restT = 2.5 + 5.5 * rnd(); }
      } else {
        restT -= dt * (1 - wary * 0.5) * (open0 < 0.2 ? 5 : 1) * T.wander;
        if (restT <= 0) { pickWaypoint(); travelling = true; travelT = 0; }
      }
    } else if (fear > 0.3 || cur > 0.5) {
      // wherever it is taken — by a fright or by the pointer — is where it settles afterwards
      travelling = false; if (restT < 2.5) restT = 2.5 + 2 * rnd();
      wpX = ancX; wpY = ancY;
    }
    var vx = 0, vy = 0;
    if (alive) {
      var wW = (1 - cur) * calm;
      if (travelling) {
        var cruise = (58 + 40 * (0.5 + 0.5 * Math.sin(simT * 0.37 + 2))) * T.wander;
        if (open0 < 0) cruise *= 1.9;                      // it does not dawdle where it cannot be seen or read
        var vc = Math.min(cruise, wd * 1.4);
        var mph = 0.5 * Math.sin(simT * 0.83) + 0.5 * Math.sin(simT * 0.31 + 1.7);
        vx = (wdx / wd * vc - wdy / wd * 26 * mph) * wW;
        vy = (wdy / wd * vc + wdx / wd * 26 * mph) * wW;
      } else {
        vx = (wdx * 0.5 + 9 * Math.sin(simT * 0.41 + 0.6)) * wW;
        vy = (wdy * 0.5 + 7 * Math.sin(simT * 0.53 + 2.2)) * wW;
      }
      if (pOn && cur > 0.01) {
        // it wants contact. A still pointer is centred on; one that leads is followed, keeping it in the body;
        // one that is coming to it — a stroke — is simply let in
        var vout = -(ptr.vx * dxp + ptr.vy * dyp) / dp;
        var still = 1 - sstep(50, 150, speed);
        var gin = sstep(-90, -10, vout);
        var lead = dp - D_LEAD * R; if (lead < 0) lead = 0;
        var sp = K_SIT * dp * still + K_LEAD * lead * gin;
        if (sp > V_FOLLOW) sp = V_FOLLOW;
        // (dial "sniff") while the thing is new it does not go straight in: it holds off at a distance that shrinks
        // with every look, and each look ends in a dart back
        var nb = sstep(0.06, 0.25, nov) * (T.sniff > 0.25 ? 1 : 4 * T.sniff), sdx = 0;
        var rK = R * (1 / 130); if (rK > 1) rK = 1;          // a small body (a phone) makes small moves
        quickK = nb;
        if (nb > 0) {
          var dax = ancX - ptr.x, day = ancY - ptr.y, dpa = Math.sqrt(dax * dax + day * day);
          var dStand = R * (0.6 + 1.3 * nov * T.sniff), err = dpa - dStand;
          var spI = 2.7 * err;
          var vr = V_FOLLOW * (0.75 + 0.95 * nov);          // the first rush is the fast one; each return is more careful
          // (dial "explore") ...and a slow day's rush is not much of a rush
          var apP1 = apPace + 0.3 * trust; if (apLive && apP1 < 1) vr *= 1 - 0.45 * (1 - apP1) * (T.explore > 1 ? 1 : T.explore);
          if (spI > vr) spI = vr; else if (spI < -150 * rK) spI = -150 * rK;
          if (pauseT > 0) pauseT -= dt;
          goK += ((pauseT > 0 ? 0.08 : 1) - goK) * (1 - Math.exp(-dt / (pauseT > 0 ? 0.07 : 0.3)));
          if (spI > 0) spI *= goK;
          if (sniffT > 0) {
            // the dart back: out fast with a swerve, eased at both ends
            var su2 = 1 - sniffT / sniffDur, bell = Math.sin(Math.PI * su2); bell *= bell;
            spI = -sniffV * bell; sdx = sniffSide * 0.6 * sniffV * bell;
            sniffT -= dt;
            if (sniffT <= 0) { sniffT = 0; dwellT = 0; pauseT = 0.16 + 0.26 * rnd(); goK = 0.08; }
          } else if (err < 0.22 * R && err > -0.35 * R) {
            // it has come up to it: a moment of reaching out (the lobes lean in by themselves), then the start
            dwellT += dt; apLive = false;         // it has got there: the way over is done
            if (dwellT > dwellFor) {
              sniffDur = 0.55 + 0.25 * rnd(); sniffT = sniffDur;
              sniffV = (105 + 90 * nov) * (0.8 + 0.4 * rnd()) * rK * (T.sniff > 1.5 ? 1.5 : T.sniff);
              sniffSide = rnd() < 0.5 ? -1 : 1; dwellFor = 0.2 + 0.4 * rnd();
              // (not in behind the photos: it swerves to the side that stays clear of them, and where both sides
              // of the way back lie behind them the dart back is only a nod)
              var sax = dax / (dpa + 1e-3), say = day / (dpa + 1e-3), sBk = 0.5 * sniffV * sniffDur, sPm = 0.45 * R;
              var sIn = inPhotos(ancX + sax * sBk - sniffSide * say * 0.6 * sBk, ancY + say * sBk + sniffSide * sax * 0.6 * sBk, sPm);
              if (sIn) {
                if (!inPhotos(ancX + sax * sBk + sniffSide * say * 0.6 * sBk, ancY + say * sBk - sniffSide * sax * 0.6 * sBk, sPm)) sniffSide = -sniffSide;
                else sniffV *= 0.3;
              }
              novTo *= 0.47;                      // each look leaves it less wary: it will stop closer next time
              probeX = ptr.x; probeY = ptr.y;     // ...and this is where the thing now is
            }
          } else {
            dwellT = 0;
            if (err < 0) novTo -= novTo * dt / 0.6;      // closer than it would have stopped, and nothing happened: it stops minding
          }
          sp += (spI - sp) * nb;
        } else { sniffT = 0; dwellT = 0; }
        // (dial "explore") the far part of the way is its own each time: at this approach's pace (a familiar hand
        // quickens it, wariness slows it), slower the further there is to go, after a look, weaving, with perhaps
        // one stop to look again. Within a couple of body lengths none of this applies
        var exK = T.explore > 1 ? 1 : T.explore, swv = 0;
        if (dp < 1.2 * R) apLive = false;
        var farK = exK > 0 && apLive ? sstep(1.3 * R, 2.4 * R, dp) * exK : 0;
        if (farK > 0 && sp > 0 && sniffT <= 0) {
          apT += dt;
          var apX2 = T.explore > 1 ? T.explore - 1 : 0;
          var pace = (apPace + 0.3 * trust) * (1 - 0.3 * wary) * (1 - 0.5 * apX2);
          pace = pace < 0.22 ? 0.22 : pace > 1.2 ? 1.2 : pace;
          pace *= 1 - 0.2 * sstep(3.5 * R, 7 * R, dp);
          // behind the photos it cannot be seen: it does not dawdle there, and it does not stop there to look
          var apHid = open0 < 0.3 && openness(ancX, ancY, true) > 0.3 ? 1 - sstep(0, 0.3, open0) : 0;
          if (pace < 0.85) pace += (0.85 - pace) * apHid;
          if (apStopAt > 0 && dp < apStopAt * apDist0 && open0 > 0.3 && dp > 2.6 * R) { apStopLeft = apStopT; apStopAt = -1; }
          if (apStopLeft > 0) apStopLeft -= dt;
          var apW = apWait * (1 + 1.5 * apX2);
          var goT = apStopLeft > 0 ? 0.05 : 0.2 + 0.8 * sstep(apW, apW + 0.3, apT);
          apGoK += (goT - apGoK) * (1 - Math.exp(-dt / (goT < apGoK ? 0.12 : 0.32)));
          var shp = pace * apGoK;
          // two swings that never line up the same way twice, and the lean to one side: a wander, not a slalom
          var apSw = 0.62 * Math.sin(apPh + TWO_PI * apFq * apT) + 0.38 * Math.sin(apPh2 + TWO_PI * apFq * 1.71 * apT) + apArc * sstep(2.4 * R, 4.5 * R, dp);
          swv = apSide * apWeave * 0.5 * sp * shp * apSw * (1 + 0.8 * apX2) * farK;
          sp *= 1 + (shp - 1) * farK;
        } else if (farK <= 0) apGoK += (1 - apGoK) * (1 - Math.exp(-dt / 0.3));
        sp *= cur * calm * T.follow;
        sdx = sdx * cur * calm * nb * T.follow * (1 / 1.5) + swv * cur * calm * T.follow;
        var slew = 1500 * dt, slewUp = 1000 * dt;
        spF = sp > spF + slewUp ? spF + slewUp : sp < spF - slew ? spF - slew : sp;
        sdF = sdx > sdF + slew ? sdF + slew : sdx < sdF - slew ? sdF - slew : sdx;
        vx -= dxp / dp * spF; vy -= dyp / dp * spF;
        vx -= dyp / dp * sdF; vy += dxp / dp * sdF;
      }
      if (MOBILE) vy += clamp((homeY - ancY) * 0.55, -120, 120) * wW;     // phones: home is the open lower part
      // a steady drift down the slope away from content and edges (hardly any while curious: it will
      // cross text to reach the pointer); the photo is opaque, so in flight it does not count
      var og = 120 * (1 - 0.5 * fear) * (1 - 0.9 * cur);
      if (goHome) og *= 0.25;                                // ...passing behind whatever is in the way
      var skipPhoto = fear > 0.3;
      var ogx = openness(ancX + 44, ancY, skipPhoto) - openness(ancX - 44, ancY, skipPhoto);
      var ogy = openness(ancX, ancY + 44, skipPhoto) - openness(ancX, ancY - 44, skipPhoto);
      vx += ogx * og; vy += ogy * og;
      if (fear > 0.3) { wpX = ancX + ogx * 260; wpY = MOBILE ? homeY : ancY + ogy * 260; }
      if (attn > 0.02) {
        var ldx = lookX - ancX, ldy = lookY - ancY, ld = Math.sqrt(ldx * ldx + ldy * ldy) + 1;
        var lv = Math.min(70, ld * 0.4) * attn * calm * (1 - cur);
        vx += ldx / ld * lv; vy += ldy / ld * lv;
      }
      vx *= holdK; vy *= holdK;                 // (dial "hold") felt, not chased: everything gentle waits; flight does not
      if (fear > 0.02) {
        // a mild fright leans away; a real one glides off
        var fl = V_FLEE * fleeK * T.flee * fear * (0.4 + 0.6 * fear) * (1 - 0.92 * Math.min(1, 3 * dartK) * stl);
        vx += escX * fl; vy += escY * fl;
      }
    }
    var m = wallMargin(), wk = 3 * (1 - 0.8 * cur * calm) * (1 - (1 - holdK) * calm);
    wk *= 1 - (dartK > 0.667 ? 1 : 1.5 * dartK) * stl;       // (after a dart the edge of the screen does not spring it straight back)
    if (ancX < m) vx += (m - ancX) * wk; else if (ancX > W - m) vx -= (ancX - (W - m)) * wk;
    var mB = homeBand ? Math.min(m, H - homeY) : m;          // phones: the wall never holds it above its own band
    if (ancY < m) vy += (m - ancY) * wk; else if (ancY > H - mB) vy -= (ancY - (H - mB)) * wk;
    vdX = vx; vdY = vy;
    if (!(pOn && cur > 0.01)) { quickK = 0; sniffT = 0; dwellT = 0; pauseT = 0; spF *= Math.exp(-dt / 0.16); sdF *= Math.exp(-dt / 0.16); }
    var qk = 0.75 * quickK * cur; if (fear > qk) qk = fear;     // quick on its feet when frightened, and while it investigates
    var kr = 1 - Math.exp(-dt / (0.28 - 0.17 * qk));
    if (dartAge < 0.3) { var krD = 1 - Math.exp(-dt / 0.07); if (krD > kr) kr = krD; }    // the leap is the whole of its going: what it was doing before stops
    bvx += (vx - bvx) * kr; bvy += (vy - bvy) * kr;
    var bs = Math.sqrt(bvx * bvx + bvy * bvy);
    // the dials may ask for more, but the body never outruns what its lobes can carry (520 px/s) or it tears
    var vmax = Math.min(480, (310 + 110 * fear) * Math.max(1, T.flee, T.follow));
    if (bs > vmax) { bvx *= vmax / bs; bvy *= vmax / bs; }
    var ax0 = ancX + bvx * dt, ay0 = ancY + bvy * dt;
    ancX = ax0 + dartDX; ancY = ay0 + dartDY;
    var hm = Math.min(R * 0.5 + 6, W * 0.4, H * 0.4);
    if (ancX < hm) { ancX = hm; if (bvx < 0) bvx = 0; if (dartQx < 0) dartQx = 0; if (dartVx < 0) dartVx = 0; }
    else if (ancX > W - hm) { ancX = W - hm; if (bvx > 0) bvx = 0; if (dartQx > 0) dartQx = 0; if (dartVx > 0) dartVx = 0; }
    if (ancY < hm) { ancY = hm; if (bvy < 0) bvy = 0; if (dartQy < 0) dartQy = 0; if (dartVy < 0) dartVy = 0; }
    else if (ancY > H - hm) { ancY = H - hm; if (bvy > 0) bvy = 0; if (dartQy > 0) dartQy = 0; if (dartVy > 0) dartVy = 0; }
    // what the dart actually moved it by this frame (a wall may have stopped it): the pods and the rods are moved by the same
    if (dartDX !== 0 || dartDY !== 0) {
      dartDX = ancX - ax0; dartDY = ancY - ay0;
      if (dartDX * dartDX + dartDY * dartDY < 1e-6) dartDX = dartDY = 0;
    }
    dartWave(dt);
  }

  /* ------------------------------------------------------------------ */
  /* Particle physics + instance data + grid splats, one pass           */

  var HBINS = 110, HBW = 5, hist = new Uint16Array(HBINS), histN = 0;
  var noiseK = new Float32Array(3 * 6);   // ambient drift, per mode: kx, ky, omega, phase, ex, ey
  (function () {
    var wl = [540, 310, 185], amp = [34, 30, 22], om = [0.31, 0.47, 0.71];
    for (var i = 0; i < 3; i++) {
      var th = rnd() * TWO_PI, k = TWO_PI / wl[i];
      var kx = Math.cos(th) * k, ky = Math.sin(th) * k;
      noiseK[i * 6] = kx; noiseK[i * 6 + 1] = ky; noiseK[i * 6 + 2] = om[i]; noiseK[i * 6 + 3] = rnd() * TWO_PI;
      // 0.8 curl (swirl) + 0.55 gradient (converges into filaments)
      noiseK[i * 6 + 4] = amp[i] * (0.8 * Math.sin(th) + 0.55 * Math.cos(th));
      noiseK[i * 6 + 5] = amp[i] * (-0.8 * Math.cos(th) + 0.55 * Math.sin(th));
    }
  })();
  // endoplasm: plane shear waves in the body's frame (wavelength in body radii, turn rate, drift)
  var chWl = [1.5, 0.85], chRate = [0.05, -0.085], chOm = [0.5, 0.78];
  var chA0 = [rnd() * TWO_PI, rnd() * TWO_PI], chP0 = [rnd() * TWO_PI, rnd() * TWO_PI];
  var chZ = [1.3, -1.9];                  // each depth sees the waves at its own phase: sheets cross
  var meA0 = rnd() * TWO_PI;

  function stepParticles(dt, hazeMix) {
    var i, k, o = 0;
    var bK = bindK, U = bodyR;
    var aX = ancX, aY = ancY, cX = repX, cY = repY;
    var sinkNow = SINK * (life === LIFE_GATHER ? 1.3 : 1), IRU = 1 / SINK_R;
    // (dial "together") when the body travels its rods keep up: part of its travel reaches them at once instead of
    // through each rod's own lag; rods that have fallen out behind are carried along in its wake and close in faster
    // what the anchor really does: its travel, and a leap (or the easing back after one). A leap carries every rod
    // the body holds: all of it while it is slow, all but an eighth when it is fast, and that eighth each rod makes
    // up in its own time (the body flows, it is not slid; and nothing is left to pile up against the wall behind it)
    var tvx = bvx, tvy = bvy, dSp = 0, dvx = 0, dvy = 0;
    if (dt > 0 && (dartDX !== 0 || dartDY !== 0)) {
      dvx = dartDX / dt; dvy = dartDY / dt; tvx += dvx; tvy += dvy;
      dSp = Math.sqrt(dvx * dvx + dvy * dvy);
    }
    // (dial "surge") a dart reaches each rod with the pods that hold it (dartWave)
    var dOn = dWaveOn && dt > 0, pstx = PSTX, psty = PSTY, idt = dt > 0 ? 1 / dt : 0;
    var kTg = T.together, bSpd = Math.sqrt(tvx * tvx + tvy * tvy);
    var tgRigid = kTg > 0 ? Math.min(0.6, 0.5 * kTg) : 0;
    if (stS > 0.003) tgRigid = Math.min(0.85, tgRigid + 0.4 * stS);             // (dial "startle") ...and nearly as one in a flinch
    var tgPull = (1 + kTg * (0.5 + bSpd * (1 / 220))) * (1 + 1.6 * dartK);      // after a dart whatever was left behind is back at once
    var tgEnt = kTg > 0 ? Math.min(1, 0.85 * kTg) : 0, tgR0 = 1.6 * U, tgIR = 1 / (3.4 * U);
    if (dSp > 30) tgEnt = 1;                       // in a leap what it does not hold fast goes with it too
    // (dial "softEdge") the outline fades out instead of ending in a bright line: rods at the rim are shaded as
    // if they stood in the crowd (inside, rods dim each other; at the rim nothing did), and the outermost fringe,
    // with any rod that has strayed outside, is dimmer still
    seIn += ((life === LIFE_ALIVE || life === LIFE_DISSOLVE ? 1 : 0) - seIn) * (1 - Math.exp(-dt / 1.5));
    var seK = T.softEdge, seFade = seK > 0 ? Math.min(0.9, 0.62 * seK) * seIn : 0, seIF = 1 / (F1 * T.edge);
    var seLit = seK > 0 ? Math.min(1, seK) * seIn : 0;
    var csm = cSm, seIRho = 1 / (rhoIn > 1 ? rhoIn : 1);
    var zMix = T.layers, zJit = 0.69 * zMix * Math.sqrt(dt);      // a random walk that crosses the depth in about half a minute
    // ambient noise (what unbound particles drift on)
    var n1x = noiseK[0] * SK, n1y = noiseK[1] * SK, n1p = ((noiseK[2] * simT + noiseK[3]) % TWO_PI) * SK + SQ, n1ex = noiseK[4], n1ey = noiseK[5];
    var n2x = noiseK[6] * SK, n2y = noiseK[7] * SK, n2p = ((noiseK[8] * simT + noiseK[9]) % TWO_PI) * SK + SQ, n2ex = noiseK[10], n2ey = noiseK[11];
    var n3x = noiseK[12] * SK, n3y = noiseK[13] * SK, n3p = ((noiseK[14] * simT + noiseK[15]) % TWO_PI) * SK + SQ, n3ex = noiseK[16], n3ey = noiseK[17];
    // the streams undulate: one travelling wave turns the streaming a little, each depth at its own phase
    var ma = meA0 + 0.05 * simT, mk0 = TWO_PI / (1.15 * U) * SK;
    var m1x = Math.cos(ma) * mk0, m1y = Math.sin(ma) * mk0, m1p = ((0.6 * simT) % TWO_PI) * SK, m1z = 1.2 * SK;
    var mAmp = MEANDER * (1 + 0.3 * cur) * T.churn;
    // endoplasm shear waves
    var ang, kk0;
    ang = chA0[0] + chRate[0] * simT; kk0 = TWO_PI / (chWl[0] * U) * SK;
    var c1x = Math.cos(ang) * kk0, c1y = Math.sin(ang) * kk0, c1p = ((chOm[0] * simT + chP0[0]) % TWO_PI) * SK;
    var CH = CHURN * T.churn;
    var c1ax = CH * Math.sin(ang), c1ay = -CH * Math.cos(ang), c1z = chZ[0] * SK;
    ang = chA0[1] + chRate[1] * simT; kk0 = TWO_PI / (chWl[1] * U) * SK;
    var c2x = Math.cos(ang) * kk0, c2y = Math.sin(ang) * kk0, c2p = ((chOm[1] * simT + chP0[1]) % TWO_PI) * SK;
    var c2ax = CH * Math.sin(ang), c2ay = -CH * Math.cos(ang), c2z = chZ[1] * SK;
    // the pointer: a moving pointer parts the grains and hands over momentum; a still one lets them close in
    var pOn = ptr.on && !ptr.blocked && (life === LIFE_ALIVE || life === LIFE_GATHER);
    var ptx = ptr.x, pty = ptr.y;
    var psp = Math.sqrt(ptr.vx * ptr.vx + ptr.vy * ptr.vy);
    var vs2 = 270400 * T.grip * T.grip;
    var cpl = 0.85 / (1 + (psp * psp) / vs2);                 // gentle strokes couple well; (strike 0) a fast sweep slips through
    var PW2 = PW_R * PW_R * T.reach * T.reach, IPW2 = 1 / PW2, PP2 = PP_R * PP_R * T.reach * T.reach * T.furrow * T.furrow, IPP2 = 1 / PP2;
    /* (dial "strike") However fast the pointer goes, the rods in its way are moved. What a pass does is counted
       along the path it covered, not by the time it spent there: every rod within reach of the stretch covered
       this frame takes up its share of the stroke's motion, the rods right in its way are moved clear of it (a
       furrow, as a slow stroke leaves), and the faster it came the further they are flung aside. Below about
       520 px/s none of this runs: a stroke is what it was. */
    var stK = T.strike, stOne = stK > 1 ? 1 : stK;
    var sgOn = false, sgx = 0, sgy = 0, sgL = 0, stKap = 0, stKf = 0, stClr = 0, stJ = 0, stSd = 0;
    if (stK > 0 && pOn && dt > 0) {
      if (psp * psp > vs2) {
        // faster than the stroke it grips best: it hands over what that stroke does, and a little more with speed
        var stV = Math.sqrt(vs2) / psp, stR = 1 - stV;
        cpl += (0.425 * stV * (1 + 0.3 * stK * stR * stR) - cpl) * stOne;
      }
      var stRamp = sstep(520, 900, psp) * stOne;
      if (stRamp > 0 && segL > 0.5) {
        sgOn = true; sgL = segL; sgx = (ptx - segX) / sgL; sgy = (pty - segY) / sgL;
        stKap = 9 * T.drag / Math.sqrt(vs2) * stRamp;         // per px of path: about what the best-gripped stroke hands over per px
        stKf = stRamp * (1 - Math.exp(-sgL * (1 / 26)));      // the share of the clearing done this frame
        var stFast = sstep(1200, 4500, psp) * T.fling;
        stClr = Math.sqrt(PP2) * (T.part > 1 ? 1 : T.part) * (1 + 0.45 * stFast);
        if (stClr > 0.55 * U) stClr = 0.55 * U;               // (whatever the furrow and reach dials say: it is cut, not blown open)
        stJ = 110 * sstep(500, 2600, psp) * T.fling * (stK > 1 ? stK : 1);
        stSd = 50 * stFast * (stK > 1 ? stK : 1);             // px/s: what the rods either side of a very fast pass are handed, outward
      }
    }
    var wsp = cpl / (T.speed > 1 ? T.speed : 1);              // what it hands a rod never outruns the cursor on screen
    var wvx = ptr.vx * wsp, wvy = ptr.vy * wsp;
    var swx = sgx * psp * wsp, swy = sgy * psp * wsp;         // ...and the same along the stretch itself
    var pDrag = (6 + 6 * Math.min(1, psp / 300)) * dt * Math.min(1, psp / 40) * T.drag;
    var pPush = 125 * Math.min(1, psp / 240) * T.part;
    var kUp = 1 - Math.exp(-dt / 0.22), kDn = 1 - Math.exp(-dt / (1.4 * T.glow));
    var gain = 0.92 * (1 + 0.14 * fearS) * T.bright * (1 - 0.17 * restK);
    // the dials, hoisted out of the loop
    var tStream = T.stream * (1 - 0.45 * restK), tTum = TUMBLE * T.tumble, tTurn = T.turn, tLen = T.rodLen, tWid = T.rodWidth;
    var dpK = 1 + T.depth;                      // (dial "depth") how much the near layer stands out from the far one
    var tFlash = 0.75 * T.flash, tComb = T.comb, tStand = T.stand, wakeK = WAKE_DECAY / T.linger;
    var tTrace = T.trace, tSnap = T.snap, tSpark = T.spark;
    // a fast pass that reaches the body lights the rods it strikes less than a stroke lights them: struck all at
    // once, fully lit, they are a white band, and that reads as a flash (stHot: how lately such a pass came)
    if (sgOn) {
      var shx = cX - ptx, shy = cY - pty, shs = shx * sgx + shy * sgy;
      shs = shs < -sgL ? -sgL : shs > 0 ? 0 : shs;
      shx -= shs * sgx; shy -= shs * sgy;
      var shR = U + 0.5 * Math.sqrt(PW2);
      if (shx * shx + shy * shy < shR * shR) { var shT = sstep(900, 2400, psp); if (shT > stHot) stHot = shT; }
    }
    if (dt > 0) stHot *= Math.exp(-dt / 0.5);
    var litCap = (tFlash + tSpark) * (1 - 0.6 * stHot);
    // (tkHot: how lately a pass fast enough to strike came; the wall takes up a current only then, or after a dart.
    // A slow stroke's current is left exactly as it was)
    if (sgOn && stRamp > tkHot) tkHot = stRamp;
    if (dt > 0) tkHot *= Math.exp(-dt / 1.2);
    var tkK = tkHot > 0.4 ? 1 : tkHot * 2.5;
    var tkD = dartK * 3; if (tkD > 1) tkD = 1; if (tkD > tkK) tkK = tkD;
    var tRecK = wakeK * (T.recover - 1);        // (dial "recover") 0 at the default
    var kpMax = Math.min(0.95, 0.6 * Math.max(1, T.drag));
    var pdx = psp > 1 ? ptr.vx / psp : 0, pdy = psp > 1 ? ptr.vy / psp : 0, pMove = psp > 200 ? 1 : psp * (1 / 200);
    var hzv = HZV * U;
    var ripOn = ripA > 0.02, ripR = ripT * 520, irw = 1 / (0.55 * U), rpx = ripX, rpy = ripY, ripK = ripA;
    var wvN = waveN, wvIw = 1 / (0.42 * U), wvTip = T.waveTip, wvLine = 1 - T.waveTip;
    var tSc = simT;
    var grid = gAcc, cnt = cAcc, gsm = gSm, gdim = gDim, pgx = PGX, pgy = PGY, idref = 1 / DENS_REF;
    var gw = GW, icell = ICELL, Wl = W, Hl = H, gxm = GW - 1.001, gym = GH - 1.001;
    var doHist = (frameNo & 3) === 0;
    if (doHist) { hist.fill(0); histN = 0; }
    grid.fill(0); cnt.fill(0);
    var sB = 0, sBx = 0, sBy = 0, sW = 0;
    var releasing = life === LIFE_DISSOLVE;

    for (i = 0; i < n; i++) {
      var x = X[i], y = Y[i], z = DZ[i];
      var lo = LOOSE[i];
      if (lo > 0 && lo < 100) { lo -= dt * 1.8; if (lo < 0) lo = 0; LOOSE[i] = lo; }
      var le = lo > 1 ? 1 : lo;
      var scout = 0, scf = SC[i];
      if (scf > 0) {
        scout = SINT[((tSc * scf + PH[i] * 40) * SK) & SMASK];
        scout = scout > 0.55 ? (scout - 0.55) * 2.2 : 0;
        if (scout > le) le = scout;
      }
      var hold = (1 - le) * bK;
      var F = 0, svx = 0, svy = 0, e1x = 0, e1y = 0, e2x = 0, e2y = 0, d1 = 0, d2 = 0, dkx = 0, dky = 0;
      var vfx = 0, vfy = 0;          // flow it is carried by (followed with inertia)
      var rgx = 0, rgy = 0;          // (dial "together") the share of the body's travel it gets at once
      var ddx = 0, ddy = 0;          // overdamped pushes: membrane, pressure, the pointer parting it
      var wpx = 0, wpy = 0;          // ...of which the wall and the crowd (kept: what runs into them is taken up by them)
      var cvx = 0, cvy = 0, dzv = 0;

      if (hold > 0.003) {
        for (k = 0; k < KP; k++) {
          var mk = PM[k];
          if (mk < 0.02) continue;
          var dx = x - PDX[k], dy = y - PDY[k];
          var kcx = PCX[k], kcy = PCY[k];
          var da = dx * kcx + dy * kcy, db = dy * kcx - dx * kcy;
          var ua = da * PIA[k], ub = db * PIB[k];
          var q2 = da * ua + db * ub;
          if (q2 < 1) {
            var t = 1 - q2, t2 = t * t, w = t2 * t, mw = mk * w;
            F += mw; svx += mw * PSX[k]; svy += mw * PSY[k];
            if (dOn) { dkx += mw * pstx[k]; dky += mw * psty[k]; }
            var g6 = -6 * t2;
            var gwx = g6 * (kcx * ua - kcy * ub), gwy = g6 * (kcy * ua + kcx * ub);
            var ex = PEX[k], ey = PEY[k], fx = PFX[k], fy = PFY[k];
            e1x += w * ex; e1y += w * ey; e2x += w * fx; e2y += w * fy;
            d1 += gwx * ex + gwy * ey; d2 += gwx * fx + gwy * fy;
          }
        }
      }

      var b = 0;
      if (F > 1e-5) {
        b = F >= F_B ? hold : hold * F * IF_B;
        var bc = F >= F_CARRY ? hold : hold * F * IF_CARRY;
        var iF = 1 / F;
        cvx = svx * iF; cvy = svy * iF;
        // the fountain: near layers along E, far layers against; G: the middle against the two faces
        var f2 = 1.5 * z * z - 0.5;
        var ux = (e1x * z + e2x * f2) * tStream, uy = (e1y * z + e2y * f2) * tStream;
        var rx = x - aX, ry = y - aY;
        var th = mAmp * SINT[(m1x * rx + m1y * ry + m1p + m1z * z) & SMASK];
        var env = (F - 0.15) * 1.3; env = env < 0 ? 0 : env > 1 ? 1 : env;
        var s1 = env * SINT[(c1x * rx + c1y * ry + c1p + c1z * z) & SMASK];
        var s2 = env * SINT[(c2x * rx + c2y * ry + c2p + c2z * z) & SMASK];
        vfx = bc * (cvx + ux - th * uy + s1 * c1ax + s2 * c2ax);
        vfy = bc * (cvy + uy + th * ux + s1 * c1ay + s2 * c2ay);
        if (tgRigid > 0) { rgx = bc * cvx * tgRigid; rgy = bc * cvy * tgRigid; vfx -= rgx; vfy -= rgy; }
        if (tgEnt > 0 && bc < hold) { var miss = (hold - bc) * tgEnt; rgx += bvx * miss; rgy += bvy * miss; }
        if (dOn) { var dkk = hold * iF * idt; rgx += dkx * dkk; rgy += dky * dkk; }
        // ...and it turns over at the ends (this is what keeps the fountain divergence-free)
        dzv = bc * 0.5 * (1 - z * z) * (d1 + d2 * z) * tStream;
        z += dzv * dt;
        if (zMix > 0) {
          // (dial "layers") a rod that reaches the top or bottom face of the drop is turned back in, and each
          // wanders in depth by a step too small to see (a rod's depth sets its size and brightness, so a jump
          // would show). Without this they collect on the two faces over the minutes and pile up along the rim
          z += zJit * (rnd() - 0.5);
          if (z > 0.985) z = 1.97 - z; else if (z < -0.985) z = -1.97 - z;
        }
        z = z > 1 ? 1 : z < -1 ? -1 : z;
        DZ[i] = z;
      }
      var a1 = 0, a2 = 0, a3 = 0;
      if (b < 0.997) {
        a1 = SINT[(n1x * x + n1y * y + n1p) & SMASK];
        a2 = SINT[(n2x * x + n2y * y + n2p) & SMASK];
        a3 = SINT[(n3x * x + n3y * y + n3p) & SMASK];
      }
      if (hold > 0.003) {
        /* membrane + pressure: down the gradient of the gridded potential */
        var fxg = x * icell - 0.5, fyg = y * icell - 0.5;
        if (fxg >= 0 && fyg >= 0 && fxg < gxm && fyg < gym) {
          var ix = fxg | 0, iy = fyg | 0, bx = fxg - ix, by = fyg - iy;
          var g0 = iy * gw + ix, g1 = g0 + gw;
          var w00 = (1 - bx) * (1 - by), w10 = bx * (1 - by), w01 = (1 - bx) * by, w11 = bx * by;
          ddx += hold * (pgx[g0] * w00 + pgx[g0 + 1] * w10 + pgx[g1] * w01 + pgx[g1 + 1] * w11);
          ddy += hold * (pgy[g0] * w00 + pgy[g0 + 1] * w10 + pgy[g1] * w01 + pgy[g1 + 1] * w11);
          wpx = ddx; wpy = ddy;
        }
        /* far field: drawn toward the nearest part of the body (a soft minimum over the pods),
           along routes that curve the same way for neighbours — strands, not spokes */
        if (F < F_FAR) {
          var fw = 0, fxs = 0, fys = 0, fds = 0;
          for (k = 0; k < KB; k++) {
            var e1 = PDX[k] - x, e2 = PDY[k] - y, ee = e1 * e1 + e2 * e2 + 1;
            var aw = PM[k] / (ee * ee), ie = 1 / Math.sqrt(ee);
            fw += aw; fxs += aw * e1 * ie; fys += aw * e2 * ie; fds += aw * ee * ie;
          }
          var ifw = 1 / fw, dbar = fds * ifw;
          var pull = sinkNow * (dbar < SINK_R ? dbar * IRU : 1) * (1 - F * IF_FAR) * hold * tgPull;
          if (tgEnt > 0 && F <= 1e-5) {
            var ent = tgEnt * hold * (dbar < tgR0 ? 1 : 1 - (dbar - tgR0) * tgIR);
            if (ent > 0) { rgx += tvx * ent; rgy += tvy * ent; }
          }
          var cth = 0.9 * a1 * (dbar > 170 ? 1 : dbar * (1 / 170)) * SK;
          var sth = SINT[cth & SMASK], cch = SINT[(cth + SQ) & SMASK];
          var fx0 = fxs * ifw, fy0 = fys * ifw;
          vfx += (fx0 * cch - fy0 * sth) * pull; vfy += (fy0 * cch + fx0 * sth) * pull;
        }
      }
      if (b < 0.997) {
        /* unbound: ambient drift */
        var wf = 1 - b;
        vfx += wf * (a1 * n1ex + a2 * n2ex + a3 * n3ex);
        vfy += wf * (a1 * n1ey + a2 * n2ey + a3 * n3ey);
        if (scout > 0) {
          var ox = x - cX, oy = y - cY, io = 95 * scout / (Math.sqrt(ox * ox + oy * oy) + 1);
          vfx += ox * io; vfy += oy * io;
        }
      }

      /* momentum: a current left by the pointer (bound), or ballistic flight (loose) */
      var mx = MX[i], my = MY[i];
      var kd = (b * wakeK + (1 - b) * (FREE_DRAG + Math.sqrt(mx * mx + my * my) * FREE_DRAG2)) * dt;
      // a current that runs into the wall (or into the crowd) is taken up by it. Without this every rod with the
      // same push comes to rest on the same line just inside the rim, and the line shows: a bright arc
      var wOp = mx * wpx + my * wpy;
      if (wOp < 0 && b > 0 && tkK > 0.01) kd -= wOp / (Math.sqrt(mx * mx + my * my) + 20) * b * 0.09 * dt * tkK;
      kd = kd / (1 + kd);
      mx -= mx * kd; my -= my * kd;
      var cmbF = 0;                 // how firmly the moving pointer is brushing this rod
      var nearF = 0;                // how much it is still under the pointer's reach
      if (pOn) {
        var qx = x - ptx, qy = y - pty, stAl = 0, stOff = 0;
        if (sgOn) {
          // measured from the nearest point of the stretch it covered this frame, not only from where it is now
          stAl = qx * sgx + qy * sgy;
          var stNr = stAl < -sgL ? -sgL : stAl > 0 ? 0 : stAl;
          qx -= stNr * sgx; qy -= stNr * sgy; stOff = stAl - stNr;
        }
        var d2p = qx * qx + qy * qy;
        if (d2p < PW2) {
          var f = 1 - d2p * IPW2; f *= f;
          nearF = f;
          cmbF = f * pMove * b;
          var kp = pDrag * f; if (kp > kpMax) kp = kpMax;
          kp *= b;
          mx += (wvx - mx) * kp; my += (wvy - my) * kp;
          if (sgOn) {
            // its share of the pass: the same falloff summed along the stretch (in closed form), so the total over
            // a pass is the same however the frames happen to cut it up
            var stA = 1 - (d2p - stOff * stOff) * IPW2, stHc = Math.sqrt(stA * PW2);
            var stLo = -sgL - stAl, stHi = -stAl;
            if (stLo < -stHc) stLo = -stHc;
            if (stHi > stHc) stHi = stHc;
            if (stHi > stLo) {
              var stL2 = stLo * stLo, stH2 = stHi * stHi;
              var stG = stA * stA * (stHi - stLo) - 0.6666667 * stA * IPW2 * (stH2 * stHi - stL2 * stLo) +
                0.2 * IPW2 * IPW2 * (stH2 * stH2 * stHi - stL2 * stL2 * stLo);
              var stKs = (1 - Math.exp(-stKap * stG)) * (0.3 + 0.7 * b);
              mx += (swx - mx) * stKs; my += (swy - my) * stKs;
              if (stSd > 0 && d2p > 4) { var stQ = stSd * stKs / Math.sqrt(d2p); mx += qx * stQ; my += qy * stQ; }
            }
          }
          if (d2p < PP2) {
            var fp = 1 - d2p * IPP2; fp *= fp * pPush / Math.sqrt(d2p + 9);
            ddx += qx * fp; ddy += qy * fp;
            if (sgOn) {
              // the furrow: a rod in its way is moved clear now, each to its own distance (so the furrow has no
              // drawn edge), and flung on by as much of the way as it was moved
              var stD = Math.sqrt(d2p), stC = stClr * (0.5 + 0.4 * PH[i]);
              if (stD < stC) {
                var stUx, stUy;
                if (stD > 0.7) { stUx = qx / stD; stUy = qy / stD; }
                else if (PH[i] > 0.5) { stUx = -sgy; stUy = sgx; }
                else { stUx = sgy; stUy = -sgx; }
                var stGo = (stC - stD) * stKf, stT = stJ * stGo / stC;
                x += stUx * stGo; y += stUy * stGo;
                mx += stUx * stT; my += stUy * stT;
              }
            }
          }
        }
      }
      if (tRecK !== 0 && b > 0) {
        // (dial "recover") the push is the same while the pointer is on it; once it has moved on the wake dies sooner
        var kx = tRecK * b * (1 - nearF) * dt;
        mx -= mx * kx; my -= my * kx;
      }
      MX[i] = mx; MY[i] = my;
      sW += b * (mx * mx + my * my);

      /* inertia: each grain follows the flow with its own lag */
      var ki = dt * ITAU[i]; ki = ki / (1 + ki);
      var pvx = PVX[i], pvy = PVY[i];
      // ...and the same for what a rod still carries of the body's travel when the body brakes
      var pOp = pvx * wpx + pvy * wpy;
      if (pOp < 0 && b > 0 && tkK > 0.01) { ki -= pOp / (Math.sqrt(pvx * pvx + pvy * pvy) + 20) * b * 0.05 * dt * tkK; if (ki > 0.9) ki = 0.9; }
      pvx += (vfx - pvx) * ki; pvy += (vfy - pvy) * ki;
      PVX[i] = pvx; PVY[i] = pvy;
      var vx = pvx + mx + ddx + rgx, vy = pvy + my + ddy + rgy;
      x += vx * dt; y += vy * dt;
      if (x !== x || y !== y) { x = aX; y = aY; vx = vy = 0; PVX[i] = PVY[i] = MX[i] = MY[i] = 0; }
      X[i] = x; Y[i] = y;

      /* life: fade in, staggered release on a flush, fade out, death */
      var al = AL[i], tg = ALT[i];
      if (releasing && REL[i] > 0 && simT >= REL[i]) {
        REL[i] = 0; LOOSE[i] = 1000; ALT[i] = tg = 0;
        MX[i] = vx; MY[i] = vy; PVX[i] = PVY[i] = 0;
      }
      if (al < tg) { al += dt * 1.5; if (al > tg) al = tg; }
      else if (al > tg) al -= dt * FOUT[i];
      // gone: faded out, or shed / released before it had ever faded in
      if (al <= 0 && tg <= 0) { n--; if (i < n) copyParticle(n, i); i--; continue; }
      AL[i] = al;
      if (al <= 0) continue;

      /* its own axis: turns into the 3D flow with a lag, banks while the flow turns, tumbles in shear */
      var ob = b * 0.6;
      var ovx = vx - cvx * ob + tTrace * mx * b, ovy = vy - cvy * ob + tTrace * my * b;   // (dial "trace") a stroke stays written
      if (cmbF > 0 && tComb > 0) { var cw = 260 * tComb * cmbF; ovx += pdx * cw; ovy += pdy * cw; }   // (dial) combed along the stroke
      var wvK = 0;
      if (wvN > 0) {
        // (dial "waves") a turning wave: a straight band in which the rods swing into line (and tip a little) together
        for (var wq = 0; wq < wvN; wq++) {
          var su = ((x - aX) * WVX[wq] + (y - aY) * WVY[wq] - WVS[wq]) * wvIw;
          if (su > -1 && su < 1) {
            su = 1 - su * su; su *= su * WVA[wq] * b; wvK += su;
            var wal = 190 * su * wvLine; ovx += WVX[wq] * wal; ovy += WVY[wq] * wal;
          }
        }
      }
      var osp2 = ovx * ovx + ovy * ovy, osp = Math.sqrt(osp2);
      var ph = PHI[i] + dt * TWF[i] * (0.2 + osp * 0.012);
      if (ph >= TWO_PI) ph -= TWO_PI;
      PHI[i] = ph;
      var tum = SINT[(ph * SK) & SMASK]; tum = tum * tum * tum;
      var ax = AX[i], ay = AY[i], az = AZ[i];
      var ovz = hzv * dzv + osp * (TB[i] + tTum * tum);
      var sg = ax * ovx + ay * ovy + az * ovz < 0 ? -1 : 1;       // a rod has no head: it turns the short way
      ovz += BANK * sg * (ax * ovy - ay * ovx);
      var kq = dt * OKR[i] * (osp > 55 ? 1 : osp * (1 / 55)) * tTurn;
      if (cmbF > 0) {
        if (tStand > 0) ovz += sg * 320 * tStand * cmbF;                 // (dial) stands on end as the pointer passes
        kq += dt * (14 * tComb + 12 * tStand + 14 * tSnap) * cmbF;
      }
      if (wvK > 0) { ovz += sg * 140 * wvK * wvTip; kq += dt * 8 * wvK; }
      if (ripOn) {
        // a fright passes through the grains as a wave of tilt
        var r1 = x - rpx, r2 = y - rpy;
        var ru = (Math.sqrt(r1 * r1 + r2 * r2) - ripR) * irw;
        if (ru > -1 && ru < 1) {
          ru = 1 - ru * ru; ru *= ru * ripK * b;
          ovz += sg * 190 * ru; kq += dt * 16 * ru;
        }
      }
      if (kq > 0.0005) {
        if (kq > 0.5) kq = 0.5;
        var il = sg / Math.sqrt(osp2 + ovz * ovz + 1e-3);
        ax += (ovx * il - ax) * kq; ay += (ovy * il - ay) * kq; az += (ovz * il - az) * kq;
        var nn = ax * ax + ay * ay + az * az;
        if (nn > 0.02) { nn = 1 / Math.sqrt(nn); ax *= nn; ay *= nn; az *= nn; }
        else { ax = ovx * il; ay = ovy * il; az = ovz * il; }
        AX[i] = ax; AY[i] = ay; AZ[i] = az;
      }

      /* light: grains that move (relative to the body) brighten, and keep it for a second */
      var rvx = vx - cvx * b, rvy = vy - cvy * b;
      var et = (Math.sqrt(rvx * rvx + rvy * rvy) - 14) * (1 / 110);
      et = et < 0 ? 0 : et > 1 ? 1 : et;
      var exc = EXC[i];
      exc += (et - exc) * (et > exc ? kUp : kDn);
      EXC[i] = exc;

      /* instance: the rod's projection. Across the view: full length, a glint. End-on: a point, dim and tight */
      var dn = z;
      var sxp = x + (x - cX) * (PERSP * dn * b), syp = y + (y - cY) * (PERSP * dn * b);
      var c2 = ax * ax + ay * ay;
      var mmS = 0;                  // (dial "spark") light that only momentum handed over by the pointer can switch on
      if (tSpark > 0) { mmS = Math.sqrt(mx * mx + my * my) * b * (1 / 160); if (mmS > 1) mmS = 1; mmS *= tSpark; }
      var lit = tFlash * exc + mmS;
      if (lit > litCap) lit = litCap;
      if (lit > 0 && seLit > 0 && hold > 0.01) {
        // (dial "softEdge") a rod near the rim is not lit up by having been moved. Rods the cursor or the body's
        // own travel has carried against the wall are all lit and all in one place: that is the bright line
        // that used to show just inside the outline after a stroke, a dart or a stop
        var lq = (F * seIF - 0.16) * 0.9;
        if (lq < 1) { if (lq < 0) lq = 0; lit *= 1 - seLit * hold * (1 - lq * lq * (3 - 2 * lq)); }
      }
      var alpha = BR[i] * (al > 1 ? 1 : al) * Math.max(0.12, 0.8 + 0.34 * dn * dpK) * gain * (0.6 + lit) * (0.42 + c2 * (0.4 + 0.3 * c2 * c2));
      var glow = GLOW[i], szk = 1;
      if (glow > 0) {
        // newborns are lit and a little larger while young
        alpha *= 1 + 2.4 * glow; if (alpha > 1) alpha = 1;
        szk = 1 + 0.5 * (glow > 1 ? 1 : glow);
        glow -= dt * 0.75; GLOW[i] = glow > 0 ? glow : 0;
      }
      var len = LEN[i] * (1 + (osp > 280 ? 0.3 : osp * (0.3 / 280)));     // speed stretches it a little, no more
      if (len > LEN_CAP) len = LEN_CAP;
      len *= tLen;
      var stx = ax * len, sty = ay * len;
      var size = SZ[i] * (1 + 0.22 * dn * dpK) * (0.7 + 0.3 * c2) * szk * tWid;
      if (seFade > 0 && hold > 0.01) {
        // (dial "softEdge") toward the rim the rods grow fainter and finer, so the outline fades out instead of
        // stopping: "the rim" is wherever the crowd thins, read from the smoothed count the pressure uses
        var ecx = x * icell - 0.5, ecy = y * icell - 0.5, dq = 0;
        if (ecx >= 0 && ecy >= 0 && ecx < gxm && ecy < gym) {
          var ejx = ecx | 0, ejy = ecy | 0, ewx = ecx - ejx, ewy = ecy - ejy, se0 = ejy * gw + ejx, se1 = se0 + gw;
          dq = (csm[se0] * (1 - ewx) * (1 - ewy) + csm[se0 + 1] * ewx * (1 - ewy) + csm[se1] * (1 - ewx) * ewy + csm[se1 + 1] * ewx * ewy) * seIRho;
        }
        // smoothed, the crowd reads about half its usual density right at its edge and full density some 25 px in
        dq = (dq - 0.4) * (1 / 0.55);
        // ...and where rods are packed against the wall the crowd is thick right up to it: there the body's own
        // field says how near the rim a rod is
        var seF = (F * seIF - 0.16) * 1.6;
        if (seF < dq) dq = seF;
        if (dq < 1) {
          if (dq < 0) dq = 0;
          var fe = dq * dq * (3 - 2 * dq);
          var fk = 1 - seFade * hold * (1 - fe);
          alpha *= fk; size *= 0.72 + 0.28 * fk;
        }
      }
      var shade = 1;
      if (sxp >= 0 && syp >= 0 && sxp < Wl && syp < Hl) {
        var gi = ((syp * icell) | 0) * gw + ((sxp * icell) | 0);
        alpha *= gdim[gi];
        grid[gi] += alpha * size * (1 + len * c2) * 0.2;
        shade = 1 / (1 + gsm[gi] * idref);
        if (b > 0.01) {
          // count for the pressure: bilinear, so the density field has no steps
          var cxg = x * icell - 0.5, cyg = y * icell - 0.5;
          if (cxg >= 0 && cyg >= 0 && cxg < gxm && cyg < gym) {
            var jx = cxg | 0, jy = cyg | 0, wxg = cxg - jx, wyg = cyg - jy;
            var h0 = jy * gw + jx, h1 = h0 + gw;
            cnt[h0] += b * (1 - wxg) * (1 - wyg); cnt[h0 + 1] += b * wxg * (1 - wyg);
            cnt[h1] += b * (1 - wxg) * wyg; cnt[h1 + 1] += b * wxg * wyg;
          }
        }
      }
      INST[o] = sxp; INST[o + 1] = syp; INST[o + 2] = stx; INST[o + 3] = sty;
      INST[o + 4] = size; INST[o + 5] = alpha * shade; INST[o + 6] = 0.4 + (dn < 0 ? -dn : dn) * 0.4; INST[o + 7] = az;
      o += 8;
      sB += b; sBx += b * x; sBy += b * y;
      if (doHist && b > 0.5) {
        var hx = x - cX, hy = y - cY;
        var bin = (Math.sqrt(hx * hx + hy * hy) * (1 / HBW)) | 0;
        if (bin < HBINS) hist[bin]++;
        histN++;
      }
    }
    instN = o >> 3;
    if (dt > 0) segL = 0;                        // the stretch has been used: a redraw between frames does not strike again
    boundFrac = n > 0 ? sB / n : 0;
    wakeRms = sB > 1 ? Math.sqrt(sW / sB) : 0;
    /* where the body actually is: the centre of its bound particles */
    var tX = gpX, tY = gpY;
    if (life === LIFE_ALIVE) {
      if (sB > 40) {
        var wB = sB / (0.3 * n + 1); if (wB > 1) wB = 1;
        tX += (sBx / sB - tX) * wB; tY += (sBy / sB - tY) * wB;
      }
    } else { tX = ancX; tY = ancY; }
    repX += (tX - repX) * 0.5; repY += (tY - repY) * 0.5;
    if (doHist && histN > 80) {
      var want = histN * 0.8, acc = 0, hb = 0;
      for (hb = 0; hb < HBINS; hb++) { acc += hist[hb]; if (acc >= want) break; }
      r80 += ((hb + 0.5) * HBW - r80) * 0.25;
    }
    haze(hazeMix);
    potential(dt);
  }

  // separable [1 2 1] blur, twice
  function blur2(a, t, w, hgt) {
    var x, y, k, p;
    for (p = 0; p < 2; p++) {
      for (y = 0; y < hgt; y++) {
        k = y * w;
        t[k] = (a[k] * 3 + a[k + 1]) * 0.25;
        for (x = 1; x < w - 1; x++) t[k + x] = (a[k + x - 1] + 2 * a[k + x] + a[k + x + 1]) * 0.25;
        t[k + w - 1] = (a[k + w - 2] + a[k + w - 1] * 3) * 0.25;
      }
      for (x = 0; x < w; x++) a[x] = (t[x] * 3 + t[x + w]) * 0.25;
      for (y = 1; y < hgt - 1; y++) {
        k = y * w;
        for (x = 0; x < w; x++) a[k + x] = (t[k + x - w] + 2 * t[k + x] + t[k + x + w]) * 0.25;
      }
      k = (hgt - 1) * w;
      for (x = 0; x < w; x++) a[k + x] = (t[k + x - w] + t[k + x] * 3) * 0.25;
    }
  }

  var DENS_REF = 60;       // local ink at which a grain's alpha has halved (self-shadowing)
  var rhoIn = 50;          // smoothed count per cell in the thick of the body (measured each frame)
  var seIn = 0;            // the soft edge comes in once the body has formed (rods streaming in are not "rim")
  var HAZE_D0 = 12;        // density scale of the haze tone curve
  var HAZE_MAX = 0.08;     // alpha the haze saturates toward
  var HT_N = 1024, HAZE_LUT = new Uint8Array(HT_N);
  for (var hi = 0; hi < HT_N; hi++) HAZE_LUT[hi] = Math.round(255 * (1 - Math.exp(-(hi / (HT_N - 1)) * 6)));

  function haze(mix) {
    blur2(gAcc, gTmp, GW, GH);
    // temporal blend, then a soft-saturating tone curve (1 - e^-x, tabulated) before the 8-bit pack
    // (top is worked out here, not in the loop: arithmetic in a branch that is first taken when the body is first
    // squeezed hard, which is its first fright, sent the browser back to its slow code for the whole of that dart)
    var a = gAcc, sm = gSm, u8 = gU8, len = GW * GH, top = HT_N - 1, sc = top / (HAZE_D0 * 6), k;
    for (k = 0; k < len; k++) {
      var v = sm[k] + (a[k] - sm[k]) * mix;
      sm[k] = v;
      v *= sc;
      u8[k] = HAZE_LUT[v > top ? top : v | 0];
    }
  }

  // Π = pressure − well, both blurred the same way; particles move down its gradient next frame
  function potential(dt) {
    var w = GW, hgt = GH, len = w * hgt, k, x, y, p;
    var S = sAcc, cell = CELL, U = bodyR;
    S.fill(0);
    // the well only exists near the pods
    var wa = WARP * U;
    var x0 = 1e9, y0 = 1e9, x1 = -1e9, y1 = -1e9;
    for (p = 0; p < KP; p++) {
      if (PM[p] < 0.02) continue;
      var hr = PRD[p] + wa * 1.6;
      if (PDX[p] - hr < x0) x0 = PDX[p] - hr; if (PDX[p] + hr > x1) x1 = PDX[p] + hr;
      if (PDY[p] - hr < y0) y0 = PDY[p] - hr; if (PDY[p] + hr > y1) y1 = PDY[p] + hr;
    }
    var ix0 = Math.max(0, Math.floor(x0 * ICELL)), ix1 = Math.min(w - 1, Math.ceil(x1 * ICELL));
    var iy0 = Math.max(0, Math.floor(y0 * ICELL)), iy1 = Math.min(hgt - 1, Math.ceil(y1 * ICELL));
    // the outline is the kernels' level set seen through a slow warp, in the body's frame
    var wk1 = TWO_PI / (1.05 * U), wk2 = TWO_PI / (0.7 * U);
    var t1 = simT * 0.33, t2 = simT * 0.27 + 2.1;
    var dOn = dentA > 0.01, dR = 0.95 * U, idr2 = 1 / (dR * dR);
    var f1 = F1 * T.edge, if1 = 1 / f1;
    for (y = iy0; y <= iy1; y++) {
      var yc = (y + 0.5) * cell, ry = yc - ancY; k = y * w;
      for (x = ix0; x <= ix1; x++) {
        var xc = (x + 0.5) * cell, rx = xc - ancX;
        var F = fieldAt(
          xc + wa * (Math.sin(wk1 * ry + t1) + 0.5 * Math.sin(wk2 * (rx * 0.6 + ry * 0.8) - t2 * 1.3)),
          yc + wa * (Math.sin(wk1 * rx * 1.13 + t2) + 0.5 * Math.sin(wk2 * (rx * 0.8 - ry * 0.6) + t1 * 1.7)));
        if (dOn) {
          var ex = xc - dentX, ey = yc - dentY, eq = (ex * ex + ey * ey) * idr2;
          if (eq < 1) { eq = 1 - eq; F -= dentA * eq * eq; }
        }
        if (F > 0) S[k + x] = F >= f1 ? f1 * 0.5 + S_SLOPE * ((F > F_TOP ? F_TOP : F) - f1) : F - F * F * (0.5 * if1);
      }
    }
    blur2(S, gTmp, w, hgt);
    blur2(cAcc, gTmp, w, hgt);
    var sm = cSm, c = cAcc;
    var kS = 0.02 / (dt > 0.02 ? dt : 0.02);            // long frames: soften the stiff terms (the division is done every frame, so the first long frame does not send the browser back to its slow code)
    var kRc = T.recover;                                // (dial "recover") same equilibrium, reached sooner
    if (kRc > 1) { kRc = Math.min(kRc, 1.2, 0.02 / dt); if (kRc < 1) kRc = 1; }
    kS *= kRc;
    var cp = CP * kS / RHO_REF, wl = WALL * kS;
    var rCut = 0.6 * rhoIn, rSum = 0, rCnt = 0;
    for (k = 0; k < len; k++) {
      var v = sm[k] + (c[k] - sm[k]) * 0.5;
      sm[k] = v;
      if (v > rCut) { rSum += v; rCnt++; }
      S[k] = cp * v - wl * S[k];
    }
    // how thick the crowd is where it is thick (the soft edge is judged against this, whatever the dials are)
    if (rCnt > 3) rhoIn += (rSum / rCnt - rhoIn) * 0.1; else rhoIn += (RHO_REF - rhoIn) * 0.02;
    var ig = -1 / (2 * cell), gxa = PGX, gya = PGY;
    for (y = 1; y < hgt - 1; y++) {
      k = y * w;
      for (x = 1; x < w - 1; x++) {
        gxa[k + x] = (S[k + x + 1] - S[k + x - 1]) * ig;
        gya[k + x] = (S[k + x + w] - S[k + x - w]) * ig;
      }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Birth, death                                                       */

  function spawnScattered(count) {
    var room = Math.min(count, capN - n);
    for (var k = 0; k < room; k++) {
      var i = n++;
      seed(i, -30 + rnd() * (W + 60), -30 + rnd() * (H + 60));
      AL[i] = -rnd() * 0.85;                       // staggered fade-in
      var a = rnd() * TWO_PI, v = 8 + 30 * rnd();
      MX[i] = Math.cos(a) * v; MY[i] = Math.sin(a) * v;
    }
  }

  var jets = new Float32Array(8);
  // A click makes the body divide. Each newborn splits off a rod that is already there (the rods nearest the
  // click first: dial "divideSpread"), takes its place, its depth, its size and its direction, and is thrown far
  // out along it; the parent recoils. Where there is no body yet (or with the dial "divide" at 0) newborns
  // spray from the click itself, as they used to
  function burst(x, y) {
    var k, i, j, p, c, tries;
    var nj = 5 + ((rnd() * 3) | 0);
    for (j = 0; j < nj; j++) jets[j] = rnd() * TWO_PI;
    var born = Math.round(birthN * T.burst);
    var nDiv = 0, dmin2 = 1e12, live = 0;
    if (T.divide > 0) {
      for (i = 0; i < n; i++) {
        if (ALT[i] <= 0 || LOOSE[i] > 0 || AL[i] < 0.5) continue;
        live++;
        var qx = X[i] - x, qy = Y[i] - y, q2 = qx * qx + qy * qy;
        if (q2 < dmin2) dmin2 = q2;
      }
      if (live > 40) nDiv = Math.round(born * T.divide);
    }
    var dmin = Math.sqrt(dmin2), sig = bodyR * (0.3 + 2.6 * T.divideSpread * T.divideSpread), is2 = 1 / (2 * sig * sig);
    for (k = 0; k < born; k++) {
      p = -1;
      if (k < nDiv) {
        // a parent: any settled rod, the likelier the nearer it is to the nearest point of the body
        for (tries = 0; tries < 80; tries++) {
          c = (rnd() * n) | 0;
          if (ALT[c] <= 0 || LOOSE[c] > 0 || AL[c] < 0.5) continue;
          var ex = X[c] - x, ey = Y[c] - y, dd = Math.sqrt(ex * ex + ey * ey) - dmin;
          if (rnd() < Math.exp(-dd * dd * is2)) { p = c; break; }
        }
      }
      if (n < capN) i = n++;
      else {
        // at the cap the body gives particles back: the burst stays, the count holds
        i = (rnd() * n) | 0;
        if (LOOSE[i] > 0 || AL[i] < 0.9) i = (rnd() * n) | 0;
        if (ALT[i] <= 0 || i === p) continue;      // never revive a rod that is on its way out
      }
      var u = rnd();
      var v = (rnd() < 0.14 ? 900 + 800 * u : 200 + 760 * Math.pow(u, 1.5)) * T.burstSpeed;
      var r0 = 2 + rnd() * 10, ca, sa;
      if (p >= 0) {
        var px = X[p], py = Y[p], pax = AX[p], pay = AY[p], paz = AZ[p];
        var plen = LEN[p], psz = SZ[p], pbr = BR[p], pz = DZ[p];
        seed(i, px, py);
        // thrown along the parent's own axis, the way that leads out of the body; an end-on rod goes straight out
        var ox = px - repX, oy = py - repY, ol = Math.sqrt(ox * ox + oy * oy) + 1e-3;
        var al2 = pax * pax + pay * pay, sgn = 1;
        if (al2 > 0.12) { sgn = pax * ox + pay * oy < 0 ? -1 : 1; ca = pax * sgn; sa = pay * sgn; }
        else { ca = ox / ol; sa = oy / ol; }
        var jt = gauss() * 0.3, cj = Math.cos(jt), sj = Math.sin(jt), cl = Math.sqrt(ca * ca + sa * sa) + 1e-6;
        var cb = (ca * cj - sa * sj) / cl; sa = (sa * cj + ca * sj) / cl; ca = cb;
        LEN[i] = plen; SZ[i] = psz; BR[i] = pbr; DZ[i] = pz;
        AX[i] = pax * sgn; AY[i] = pay * sgn; AZ[i] = paz * sgn;
        X[i] = px + ca * r0 * 0.5; Y[i] = py + sa * r0 * 0.5;
        // the parent recoils (this is also what lights it for a moment and turns it)
        MX[p] -= ca * v * 0.1; MY[p] -= sa * v * 0.1;
      } else {
        seed(i, x, y);
        var ang = rnd() < 0.7 ? jets[(rnd() * nj) | 0] + gauss() * 0.2 : rnd() * TWO_PI;
        ca = Math.cos(ang); sa = Math.sin(ang);
        X[i] = x + ca * r0; Y[i] = y + sa * r0;
        AX[i] = ca; AY[i] = sa; AZ[i] = 0;
      }
      MX[i] = ca * v; MY[i] = sa * v;
      AL[i] = 1; LOOSE[i] = 2.5 + 0.8 * rnd(); GLOW[i] = 1.3 + 0.7 * rnd();
    }
  }

  function startFlush() {
    if (life !== LIFE_ALIVE && life !== LIFE_GATHER) return;
    life = LIFE_DISSOLVE; lifeT = 0; formed = false;
    var is = 1 / (bodyR * 1.5);
    for (var i = 0; i < n; i++) {
      var dx = (X[i] - repX) * is, dy = (Y[i] - repY) * is;
      var rr = Math.sqrt(dx * dx + dy * dy); if (rr > 1) rr = 1;
      // it unravels from the fringe inward
      REL[i] = simT + 0.08 + 1.6 * (0.55 * rnd() + 0.45 * (1 - rr));
      FOUT[i] = 1 / (0.7 + 0.7 * rnd());
    }
  }

  var popDirty = false;          // the count dial moved: bring the rods that are staying to baseN (re-checked until within 3 %)
  function reconcile() {
    if (life !== LIFE_ALIVE && life !== LIFE_GATHER) { popDirty = false; return; }
    var live = 0, i;
    for (i = 0; i < n; i++) if (ALT[i] > 0) live++;
    if (live > baseN * 1.03) shed(1 - baseN / live);
    else if (live < baseN * 0.97) spawnScattered(baseN - live);
    else popDirty = false;
  }

  function shed(frac) {
    for (var i = 0; i < n; i++) {
      if (ALT[i] > 0 && rnd() < frac) { ALT[i] = 0; FOUT[i] = 1.5; }
    }
  }

  /* ------------------------------------------------------------------ */
  /* Renderer                                                           */

  var gl = null, glOK = false, gl2 = false, instExt = null, ctx2d = null;
  var progP = null, progH = null, bufCorner = null, bufInst = null, bufQuad = null, hazeTex = null;
  var instView = null;
  var locP = {}, locH = {};

  var VS_P = [
    'attribute vec2 a_corner;',
    'attribute vec4 a_pv;',
    'attribute vec4 a_misc;',
    'uniform vec2 u_res;',
    'uniform float u_dpr;',
    'varying vec2 v_l;',
    'varying vec4 v_p;',
    'varying float v_t;',
    'void main() {',
    '  vec2 sv = a_pv.zw;',
    '  float L = length(sv);',
    '  vec2 t = L > 0.001 ? sv / L : vec2(1.0, 0.0);',
    '  vec2 nn = vec2(-t.y, t.x);',
    '  float r = max(a_misc.x * 0.5 * u_dpr, 0.01);',
    '  float rc = max(r, 0.5);',
    '  float soft = max(a_misc.z, 0.35);',
    '  float hl = 0.5 * L * u_dpr;',
    '  float pad = rc * 1.4 + soft + 0.5;',
    '  vec2 l = vec2(a_corner.x * (hl + pad), a_corner.y * pad);',
    '  vec2 p = a_pv.xy * u_dpr + t * l.x + nn * l.y;',
    '  vec2 c = p / (u_res * u_dpr) * 2.0 - 1.0;',
    '  gl_Position = vec4(c.x, -c.y, 0.0, 1.0);',
    '  v_l = l;',
    '  v_p = vec4(hl, rc, soft, a_misc.y * r / rc);',
    '  v_t = a_misc.w;',
    '}'
  ].join('\n');

  var FS_P = [
    'precision mediump float;',
    'uniform vec3 u_col;',
    'varying vec2 v_l;',
    'varying vec4 v_p;',
    'varying float v_t;',
    'void main() {',
    // a rod in perspective: the end that points at the viewer is thicker and brighter; both ends taper a little
    '  float s = clamp(v_l.x / (v_p.x + v_p.y), -1.0, 1.0);',
    '  float tk = clamp(v_p.x / (v_p.y * 2.0), 0.0, 1.0);',
    '  float rr = v_p.y * (1.0 + 0.34 * v_t * s) * (1.0 - 0.24 * tk * s * s);',
    '  float dx = max(abs(v_l.x) - v_p.x, 0.0);',
    '  float d = length(vec2(dx, v_l.y));',
    '  float a = 1.0 - smoothstep(rr - v_p.z, rr + v_p.z, d);',
    '  a = min(1.0, a * (1.0 + 0.5 * v_t * s) * v_p.w);',
    '  gl_FragColor = vec4(u_col * a, a);',
    '}'
  ].join('\n');

  var VS_H = [
    'attribute vec2 a_pos;',
    'uniform vec2 u_uvs;',
    'varying vec2 v_uv;',
    'void main() {',
    '  v_uv = vec2(a_pos.x * 0.5 + 0.5, 0.5 - a_pos.y * 0.5) * u_uvs;',
    '  gl_Position = vec4(a_pos, 0.0, 1.0);',
    '}'
  ].join('\n');

  var FS_H = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif',
    'uniform sampler2D u_tex;',
    'uniform vec3 u_col;',
    'uniform vec2 u_k;',
    'varying vec2 v_uv;',
    'float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }',
    'void main() {',
    '  float a = u_k.y * texture2D(u_tex, v_uv).r;',
    // dither away 8-bit banding in the faint gradient; exactly zero where there is nothing
    '  a = max(0.0, a + (hash(gl_FragCoord.xy) - 0.5) * (1.5 / 255.0) * step(0.0008, a));',
    '  gl_FragColor = vec4(u_col * a, a);',
    '}'
  ].join('\n');

  function compile(type, src) {
    var sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { gl.deleteShader(sh); return null; }
    return sh;
  }
  function program(vs, fs) {
    var v = compile(gl.VERTEX_SHADER, vs), f = compile(gl.FRAGMENT_SHADER, fs);
    if (!v || !f) return null;
    var p = gl.createProgram();
    gl.attachShader(p, v); gl.attachShader(p, f); gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return null;
    return p;
  }

  function initGL() {
    glOK = false;
    try {
      var opts = { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: false };
      if (!gl) {
        gl = canvas.getContext('webgl2', opts);
        gl2 = !!gl;
        if (!gl) gl = canvas.getContext('webgl', opts) || canvas.getContext('experimental-webgl', opts);
      }
      if (!gl) return false;
      if (!gl2) {
        instExt = gl.getExtension('ANGLE_instanced_arrays');
        if (!instExt) return false;
      }
      progP = program(VS_P, FS_P); progH = program(VS_H, FS_H);
      if (!progP || !progH) return false;
      locP.corner = gl.getAttribLocation(progP, 'a_corner');
      locP.pv = gl.getAttribLocation(progP, 'a_pv');
      locP.misc = gl.getAttribLocation(progP, 'a_misc');
      locP.res = gl.getUniformLocation(progP, 'u_res');
      locP.dpr = gl.getUniformLocation(progP, 'u_dpr');
      locP.col = gl.getUniformLocation(progP, 'u_col');
      locH.pos = gl.getAttribLocation(progH, 'a_pos');
      locH.uvs = gl.getUniformLocation(progH, 'u_uvs');
      locH.tex = gl.getUniformLocation(progH, 'u_tex');
      locH.col = gl.getUniformLocation(progH, 'u_col');
      locH.k = gl.getUniformLocation(progH, 'u_k');
      bufCorner = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, bufCorner);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      bufQuad = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, bufQuad);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      bufInst = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, bufInst);
      gl.bufferData(gl.ARRAY_BUFFER, INST.byteLength, gl.DYNAMIC_DRAW);
      hazeTex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, hazeTex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      hazeTexDirty = true;
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      gl.clearColor(0, 0, 0, 0);
      glOK = true;
    } catch (e) { glOK = false; }
    return glOK;
  }

  function draw() {
    if (glOK && gl && !gl.isContextLost()) {
      gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
      gl.clear(gl.COLOR_BUFFER_BIT);
      /* haze */
      gl.useProgram(progH);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, hazeTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      if (hazeTexDirty) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, GW, GH, 0, gl.LUMINANCE, gl.UNSIGNED_BYTE, gU8);
        hazeTexDirty = false;
      } else {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, GW, GH, gl.LUMINANCE, gl.UNSIGNED_BYTE, gU8);
      }
      gl.uniform1i(locH.tex, 0);
      gl.uniform2f(locH.uvs, W / (GW * CELL), H / (GH * CELL));
      gl.uniform3f(locH.col, COL[0], COL[1], COL[2]);
      gl.uniform2f(locH.k, 1, HAZE_MAX);
      gl.bindBuffer(gl.ARRAY_BUFFER, bufQuad);
      gl.enableVertexAttribArray(locH.pos);
      gl.vertexAttribPointer(locH.pos, 2, gl.FLOAT, false, 0, 0);
      if (gl2) gl.vertexAttribDivisor(locH.pos, 0); else instExt.vertexAttribDivisorANGLE(locH.pos, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      /* particles */
      if (instN > 0) {
        gl.useProgram(progP);
        gl.uniform2f(locP.res, W, H);
        gl.uniform1f(locP.dpr, DPR);
        gl.uniform3f(locP.col, COL[0], COL[1], COL[2]);
        gl.bindBuffer(gl.ARRAY_BUFFER, bufCorner);
        gl.enableVertexAttribArray(locP.corner);
        gl.vertexAttribPointer(locP.corner, 2, gl.FLOAT, false, 0, 0);
        gl.bindBuffer(gl.ARRAY_BUFFER, bufInst);
        if (gl2) gl.bufferSubData(gl.ARRAY_BUFFER, 0, INST, 0, instN * 8);
        else {
          if (!instView || instView.length !== instN * 8) instView = INST.subarray(0, instN * 8);
          gl.bufferSubData(gl.ARRAY_BUFFER, 0, instView);
        }
        gl.enableVertexAttribArray(locP.pv);
        gl.vertexAttribPointer(locP.pv, 4, gl.FLOAT, false, 32, 0);
        gl.enableVertexAttribArray(locP.misc);
        gl.vertexAttribPointer(locP.misc, 4, gl.FLOAT, false, 32, 16);
        if (gl2) {
          gl.vertexAttribDivisor(locP.corner, 0);
          gl.vertexAttribDivisor(locP.pv, 1); gl.vertexAttribDivisor(locP.misc, 1);
          gl.drawArraysInstanced(gl.TRIANGLE_STRIP, 0, 4, instN);
          gl.vertexAttribDivisor(locP.pv, 0); gl.vertexAttribDivisor(locP.misc, 0);
        } else {
          instExt.vertexAttribDivisorANGLE(locP.corner, 0);
          instExt.vertexAttribDivisorANGLE(locP.pv, 1); instExt.vertexAttribDivisorANGLE(locP.misc, 1);
          instExt.drawArraysInstancedANGLE(gl.TRIANGLE_STRIP, 0, 4, instN);
          instExt.vertexAttribDivisorANGLE(locP.pv, 0); instExt.vertexAttribDivisorANGLE(locP.misc, 0);
        }
      }
    } else if (ctx2d) {
      draw2d();
    }
  }

  // plain fallback when WebGL is unavailable: rods as strokes, no haze
  function draw2d() {
    var c = ctx2d;
    c.setTransform(DPR, 0, 0, DPR, 0, 0);
    c.clearRect(0, 0, W, H);
    c.fillStyle = 'rgb(' + COL_CSS + ')';
    c.strokeStyle = 'rgb(' + COL_CSS + ')';
    c.lineCap = 'round';
    for (var k = 0; k < instN; k++) {
      var o = k * 8, a = INST[o + 5];
      if (a < 0.03) continue;
      c.globalAlpha = a > 1 ? 1 : a;
      var sz = INST[o + 4], sx = INST[o + 2], sy = INST[o + 3];
      if (sx * sx + sy * sy > 3) {
        c.lineWidth = sz;
        c.beginPath();
        c.moveTo(INST[o] - sx * 0.5, INST[o + 1] - sy * 0.5);
        c.lineTo(INST[o] + sx * 0.5, INST[o + 1] + sy * 0.5);
        c.stroke();
      } else {
        c.fillRect(INST[o] - sz * 0.5, INST[o + 1] - sz * 0.5, sz, sz);
      }
    }
    c.globalAlpha = 1;
  }

  canvas.addEventListener('webglcontextlost', function (e) {
    if (ctx2d) return;                          // this canvas was replaced by the 2D fallback: its context is no longer ours
    e.preventDefault(); glOK = false; stop();   // nothing to draw with: sleep
  }, false);
  canvas.addEventListener('webglcontextrestored', function () {
    if (ctx2d) return;
    initGL();
    if (REDUCED) draw();
    else if (!document.hidden) { frameEma = 16.7; slowT = 0; hopeT = 0; start(); }
  }, false);

  /* ------------------------------------------------------------------ */
  /* Input                                                              */

  var BUSY = 'a, button, .carousel-container, .organism-controls';
  function busy(t) { return !!(t && t.closest && t.closest(BUSY)); }
  var passive = { passive: true };

  function pointerAt(x, y, t) {
    if (!ptr.on) ptr.fresh = true;
    ptr.x = x; ptr.y = y; ptr.on = true; ptr.blocked = busy(t);
  }
  function pointerGone() { ptr.on = false; ptr.fresh = true; }

  document.addEventListener(window.PointerEvent ? 'pointermove' : 'mousemove', function (e) {
    if (e.pointerType === 'touch') return;                    // a finger has its own path; a pen that hovers is a cursor
    pointerAt(e.clientX, e.clientY, e.target);
  }, passive);
  document.addEventListener('mouseleave', pointerGone, passive);
  // after a menu or a drag the pointer is next seen somewhere else without having crossed the space between
  document.addEventListener('contextmenu', pointerGone, passive);
  document.addEventListener('dragstart', pointerGone, passive);
  document.documentElement.addEventListener('pointerleave', function (e) {
    if (e.pointerType !== 'touch') pointerGone();
  }, passive);
  window.addEventListener('blur', pointerGone, passive);

  // a finger is a cursor while it is down; nothing here blocks scrolling
  document.addEventListener('touchstart', function (e) {
    var t = e.touches && e.touches[0];
    if (t) { ptr.on = false; pointerAt(t.clientX, t.clientY, e.target); }
  }, passive);
  document.addEventListener('touchmove', function (e) {
    var t = e.touches && e.touches[0];
    // (a touch's target stays the thing the finger first came down on: ask what is under it now)
    if (t) pointerAt(t.clientX, t.clientY, document.elementFromPoint(t.clientX, t.clientY) || e.target);
  }, passive);
  document.addEventListener('touchend', pointerGone, passive);
  document.addEventListener('touchcancel', pointerGone, passive);

  var controls = document.querySelector('.organism-controls');
  var enabled = true;          // the "amoeba?" button
  var revealed = false;
  function reveal() {
    if (revealed) return;
    revealed = true;
    if (controls) controls.classList.add('revealed');
  }

  document.addEventListener('click', function (e) {
    if (busy(e.target)) return;
    if (!enabled) return;
    if (!glOK && !ctx2d) return;               // nothing to draw with: nothing to wake, and no button for it
    if (rhOn) rehearseEnd();
    reveal();
    if (REDUCED) { staticAdd(); return; }
    if (life === LIFE_DISSOLVE) return;
    var x = e.clientX, y = e.clientY;
    burst(x, y);
    if (life === LIFE_ALIVE) {
      // startled if it lands on or near the body, attentive if it is far
      var dx = repX - x, dy = repY - y, d = Math.sqrt(dx * dx + dy * dy);
      var eg = Math.max(0, d - bodyR * 0.8) / 85;
      var jolt = 0.9 * Math.exp(-eg * eg) * (1 - 0.2 * trust) * Math.min(1, T.skittish);
      if (jolt > 0.04) {
        if (jolt > threatHold) threatHold = jolt;
        var ax = dx / (d + 1), ay = dy / (d + 1);
        if (d < 12) { ax = Math.cos(thC + 1.6); ay = Math.sin(thC + 1.6); }
        thrX = -ax; thrY = -ay;
        chooseEscape(ax, ay);
        if (fear < 0.1) { escX = escTX; escY = escTY; }
        ripT = 0; ripX = x; ripY = y;
      }
      attn = Math.max(attn, 1 - jolt); lookX = x; lookY = y;
      bore = 0;                                  // a click is something happening: it is not bored
    }
  });

  // iOS Safari only turns a tap into a click when an element between the finger and <body> listens for one
  // (the listener on document, above, does not count): an empty listener on the page's own boxes is enough.
  // Only there: anywhere else a click listener on the box that holds the whole page makes screen readers call it "clickable"
  (function () {
    var nav = typeof navigator !== 'undefined' ? navigator : null, ua = (nav && nav.userAgent) || '';
    if (!/iP(hone|ad|od)/.test(ua) && !(/Macintosh/.test(ua) && nav && nav.maxTouchPoints > 1)) return;
    var kids = document.body ? document.body.children : [], noop = function () {};
    for (var i = 0; i < kids.length; i++) if (kids[i].tagName !== 'SCRIPT') kids[i].addEventListener('click', noop, false);
  })();

  /* The toggle. Off: the body unravels and nothing comes back; once the field is empty
     the loop sleeps. On: it gathers again. */
  var toggleBtn = document.getElementById('organism-toggle');
  function setEnabled(on) {
    if (rhOn) rehearseEnd();
    enabled = !!on;
    if (toggleBtn) toggleBtn.setAttribute('aria-pressed', enabled ? 'true' : 'false');
    if (REDUCED) {
      if (enabled) staticBuild();
      else { n = 0; cSm.fill(0); gSm.fill(0); staticRender(); life = LIFE_EMPTY; formed = false; }
      return;
    }
    if (!enabled) {
      if (life === LIFE_ALIVE || life === LIFE_GATHER) startFlush();
      else if (life === LIFE_VOID) { life = LIFE_EMPTY; lifeT = 0; }
    } else {
      if (life === LIFE_EMPTY) lifeT = 4.05;      // back in about a third of a second
      start();
    }
  }
  if (toggleBtn) {
    toggleBtn.setAttribute('aria-pressed', 'true');
    toggleBtn.addEventListener('click', function (e) {
      e.stopPropagation();
      setEnabled(!enabled);
    });
  }

  /* ------------------------------------------------------------------ */
  /* Reduced motion: one calm, already-formed frame                     */

  function staticPlace(count) {
    // sample the body's own equilibrium: even inside the level set, thinning through the membrane
    var span = bodyR * 2.4, placed = 0;
    for (var tries = 0; placed < count && n < capN && tries < count * 60; tries++) {
      var x = gpX + (rnd() * 2 - 1) * span, y = gpY + (rnd() * 2 - 1) * span;
      var F = fieldAt(x, y);
      if (rnd() < (F - 0.07) / 0.25) {
        var i = n++;
        seed(i, x, y);
        AL[i] = 1; SC[i] = 0;
        placed++;
      }
    }
  }

  var stillLeft = 0, stillRaf = 0;
  function staticRender() {
    life = LIFE_ALIVE; bindK = 1; formed = true; seIn = 1;
    // let it settle and stream for a moment, unseen, so the one frame shown is a living one: worked out a few
    // steps at a time between frames, because all forty-eight in one go hold a slow machine up for a second or more
    stillLeft = 48;
    if (!stillRaf) stillRaf = requestAnimationFrame(staticSteps);
  }
  function staticSteps() {
    stillRaf = 0;
    if (!REDUCED) { stillLeft = 0; return; }     // motion came back meanwhile: the loop has it now
    var save = ptr.on, t0 = performance.now(); ptr.on = false;
    while (stillLeft > 0 && performance.now() - t0 < 10) {
      stillLeft--;
      simT += 1 / 40; frameNo++;
      brain(1 / 40, 1 / 40);
      podsStep(1 / 40);
      stepParticles(1 / 40, 1);
    }
    ptr.on = save;
    if (stillLeft > 0) stillRaf = requestAnimationFrame(staticSteps);
    else draw();
  }

  function staticBuild() {
    if (rhOn) rehearseEnd();
    n = 0;
    pickHome();
    resetMind();
    travelling = false; restT = 30;
    initPods();
    life = LIFE_ALIVE; bindK = 1;
    for (var s = 0; s < 50; s++) { simT += 1 / 20; podsStep(1 / 20); }     // lobes out, at rest
    cSm.fill(0); gSm.fill(0);
    staticPlace(baseN);
    staticRender();
  }

  function staticAdd() {
    if (n + birthN <= capN) staticPlace(birthN);
    staticRender();
  }

  // its state of mind, and everything about a fright or a dart: cleared whenever a life begins
  function resetMind() {
    fear = wary = cur = trust = attn = 0; threatHold = 0; dentA = 0; ripA = 0; touchT = 0; startle = 0;
    dartQx = dartQy = backX = backY = dartDX = dartDY = 0; dartK = 0; dartSide = 0; dartCap = 1e9; dartPlan = false; escLock = 0;
    dartVx = dartVy = backVx = backVy = backPx = backPy = 0; dartGiven = 0; dartInX = dartInY = 0; urg = 0; avX = avY = 0; stS = 0; fearS = 0; hab = 0; hbPeak = 0; hbT = 9; hbCalm = -1; hbS = 1; hbV = 0; hbV0 = 0; hbBreak = 0; hbE = 1; stHot = 0; tkHot = 0; ptrHold = 0; apT = 9; apGoK = 1; apNear = true;
    nov = 0; novTo = 0; bore = 0; sniffT = 0; dwellT = 0; ptrGoneT = 9; spF = 0; sdF = 0; frightNew = 0; goK = 1;
    dCumX = dCumY = 0; dWave = 0; dWaveOn = false; dLatch = false; dHn = 0; dHi = 0;
    dPrvX.fill(0); dPrvY.fill(0); dTabX.fill(0); dTabY.fill(0); PLGX.fill(0); PLGY.fill(0); PSTX.fill(0); PSTY.fill(0); dartT = 9; dartGone = 0;
  }

  /* ------------------------------------------------------------------ */
  /* The rehearsal                                                      */

  /* In the dark second before the grains appear, a small body is put together unseen and put through what a
     visitor will do to it: a cursor that turns up, a slow stroke, a rush it darts from, a click, another rush.
     A few steps a frame; nothing of it is ever drawn and nothing of it is kept. Its only purpose is that the
     browser has then already run every path of a frame's work once, and so has its fast code ready for all of
     them. Without it the first dart of every visit (and the first stroke, the first click) ran several times
     slower than every later one: a stutter at exactly the moment the creature first answers. */
  var rhSeed = 0, rhBreath = 0, rhHome = new Float64Array(8);
  var rhOn = false, rhTried = false, rhStep = 0, rhDir = 1, rhAx = 0, rhAy = 0, rhMs = 0, rhFear = 0, rhDart = 0, rhWake = 0, rhFrames = 0;
  var rhP = { x: -1e4, y: -1e4, px: 0, py: 0, vx: 0, vy: 0, sv: 0, on: false, blocked: false, fresh: true };
  var RH_N = 360, RH_STEPS = 96;
  function rehearseBegin() {
    rhTried = true;
    if (REDUCED || !enabled || n > 0 || life !== LIFE_VOID) return;      // (grains already there, from a click: leave them be)
    rhOn = true; rhStep = 0;
    // (what is put back after: where the run of random numbers had got to, and the home it was given at load, which
    // is also what state() answers meanwhile)
    rhSeed = rndS; rhBreath = breathPh;
    rhHome[0] = ancX; rhHome[1] = ancY; rhHome[2] = wpX; rhHome[3] = wpY; rhHome[4] = gpX; rhHome[5] = gpY; rhHome[6] = repX; rhHome[7] = repY;
    pickHome(); resetMind(); initPods();
    life = LIFE_ALIVE; bindK = 1;
    for (var s = 0; s < 12; s++) podsStep(1 / 20);                        // lobes out
    cSm.fill(0); gSm.fill(0);
    staticPlace(RH_N);
    rhP.on = false; rhP.fresh = true; rhP.vx = rhP.vy = rhP.sv = 0;
  }
  // what the unseen pointer does at each step
  function rehearseCue(k) {
    var q = rhP, U = bodyR;
    if (k === 0) {                                    // a still cursor turns up beside it (on the side with more room)
      rhDir = repX > W * 0.5 ? -1 : 1;
      q.on = true; q.fresh = true; q.blocked = false; q.x = repX + rhDir * 2.2 * U; q.y = repY + 0.2 * U;
    } else if (k === 8) {                             // ...and strokes slowly through it (about 500 px/s)
      rhAx = repX + rhDir * 0.9 * U; rhAy = repY + 0.1 * U; q.fresh = true; q.x = rhAx; q.y = rhAy;
    } else if (k > 8 && k <= 36) { q.x = rhAx - rhDir * (k - 8) * 8.5; q.y = rhAy + (k - 8) * 0.8; }
    else if (k === 40) { q.on = false; q.fresh = true; }                  // it goes away
    else if (k === 44) {                              // a rush from far off, straight at it and on through (about 2800 px/s)
      rhAx = clamp(repX + rhDir * 4.2 * U, 4, W - 4); rhAy = repY; q.on = true; q.fresh = true; q.x = rhAx; q.y = rhAy;
    } else if (k > 44 && k <= 60) { q.x = rhAx - rhDir * (k - 44) * 46; q.y = rhAy; }
    else if (k === 66) burst(repX, repY);             // a click on it
    else if (k === 84) {                              // a second, faster rush, from the other side
      rhAx = clamp(repX - rhDir * 3.5 * U, 4, W - 4); rhAy = repY + 0.3 * U; q.fresh = true; q.x = rhAx; q.y = rhAy;
    } else if (k > 84 && k <= 94) { q.x = rhAx + rhDir * (k - 84) * 66; q.y = rhAy; }
  }
  function rehearseSlice() {
    var keep = ptr, t0 = performance.now(), h = 1 / 60;
    ptr = rhP;                                        // (the real pointer is not touched: its events land on its own object)
    while (rhStep < RH_STEPS && performance.now() - t0 < 5) {             // a few milliseconds a frame: the page is still loading
      rehearseCue(rhStep++);
      brain(h, h); restStep(h, h); wavesStep(h); podsStep(h); stepParticles(h, 0.4);
      if (fear > rhFear) rhFear = fear;
      if (wakeRms > rhWake) rhWake = wakeRms;
      var rdq = dartQx * dartQx + dartQy * dartQy; if (rdq > rhDart) rhDart = rdq;
    }
    ptr = keep; rhMs += performance.now() - t0; rhFrames++;
    if (rhStep >= RH_STEPS || lifeT >= 1.2) rehearseEnd();                // done, or out of time: the real thing starts on the dot
  }
  // everything the rehearsal touched is put back as it was before a life: no grains, no mood, the home it had
  function rehearseEnd() {
    if (!rhOn) return;
    rhOn = false;
    n = 0; cSm.fill(0); gSm.fill(0);
    rndS = rhSeed;
    ancX = rhHome[0]; ancY = rhHome[1]; wpX = rhHome[2]; wpY = rhHome[3]; gpX = rhHome[4]; gpY = rhHome[5]; repX = rhHome[6]; repY = rhHome[7];
    bvx = bvy = 0; vdX = vdY = 0;
    resetMind(); initPods();
    life = LIFE_VOID; bindK = 0; formed = false; seIn = 0; popDirty = false;
    travelling = false; waveN = 0; waveCool = 0; idleT = 0; restLvl = 0; restK = 0; wakeK = 0; wakeRms = 0;
    segL = 0; qvX = qvY = 0;
    if (ptr.on) ptr.fresh = true;                     // (the real pointer starts from where it is, with no history)
    frameEma = 16.7; slowT = 0; hopeT = 0; easyT = 0;
    // (and everything else the unseen body wrote goes back to what a page that has just loaded holds, so that the
    // creature's first seconds are what they would have been without the rehearsal; found by comparing every
    // variable with a twin that rehearsed nothing: lab/out/_v11check-page)
    actThr = 0.3; boundFrac = 0; breathPh = rhBreath; r80 = bodyR; restT = 3; rhoIn = 50; waveIdleT = 4; histN = 0; instN = 0;
    apLive = false; apPX = apPY = -1e5; apPace = 0.6; apWait = 0.2; apWeave = 0.5; apFq = 0.7; apPh = apPh2 = apArc = apStopT = apDist0 = 0; apSide = 1; apStopAt = -1; apStopLeft = 0; apT = 9; apGoK = 1; apNear = true; apNew = false;
    probeX = probeY = -1e5; sniffDur = 0.4; sniffSide = 1; sniffV = 0; dwellFor = 0.3; quickK = 0; leanK = 0; curWas = 0; hvX = hvY = 0;
    escX = escTX = 0; escY = escTY = -1; escSpin = 1; escAge = dartAge = ripT = 9; thrX = 1; thrY = 0; ripX = ripY = dentX = dentY = 0;
    segX = segY = 0; qp1 = qp2 = 0; qsX = qsY = 0; qsDt = 0; spQ = spV = 0;
    AL.fill(0); ALT.fill(0); AX.fill(0); AY.fill(0); AZ.fill(0); BR.fill(0); DZ.fill(0); EXC.fill(0); FOUT.fill(0); GLOW.fill(0); INST.fill(0);
    ITAU.fill(0); LEN.fill(0); LOOSE.fill(0); MX.fill(0); MY.fill(0); OKR.fill(0); PH.fill(0); PHI.fill(0); PVX.fill(0); PVY.fill(0); SC.fill(0);
    SZ.fill(0); TB.fill(0); TWF.fill(0); WVA.fill(0); WVK.fill(0); WVS.fill(0); WVT.fill(0); WVX.fill(0); WVY.fill(0); X.fill(0); Y.fill(0);
    hist.fill(0); jets.fill(0); tgA.fill(0); tgB.fill(0); tgT.fill(0); tgX.fill(0); tgY.fill(0);
    if (cAcc) { cAcc.fill(0); sAcc.fill(0); PGX.fill(0); PGY.fill(0); }
    if (gAcc) { gAcc.fill(0); gTmp.fill(0); gU8.fill(0); }
  }

  /* ------------------------------------------------------------------ */
  /* Loop                                                               */

  var rafId = null, lastT = 0, resizeAt = 0, measureAt = 0;
  var simMs = 0, drawMs = 0, frameEma = 16.7, slowT = 0, costMs = 0, easyT = 0, hopeT = 0, gaveUp = 0;
  var cutK = 1, cutEnd = 0;     // after a cut: the share of the work that will remain, until the shed rods have faded out

  function frame(now) {
    rafId = requestAnimationFrame(frame);
    var raw = (now - lastT) / 1000;
    lastT = now;
    if (raw <= 0) raw = 1 / 60;
    var dt = raw > 0.05 ? 0.05 : raw;
    if (raw > 0.25) raw = 0.25;
    dt *= T.speed; if (dt > 0.05) dt = 0.05;

    if (resizeAt && now >= resizeAt) { resizeAt = 0; onResize(); }
    if (measureDirty || now >= measureAt) {
      measure(); measureAt = now + 2000;
      // belt and braces: a browser whose bars move without a resize event, or a window dragged to a screen of
      // another pixel density. The mount and the screen say when they have changed
      if (!resizeAt && ((mount.clientWidth || W) !== W || (mount.clientHeight || H) !== H ||
          (window.devicePixelRatio || 1) !== dprSeen)) resizeAt = now + 150;
    }

    var t0 = performance.now();
    simT += dt; frameNo++; lifeT += dt;

    // the rehearsal, in the dark before the grains appear: its frames do nothing else and count for nothing
    if (rhOn) { rehearseSlice(); if (rhOn) return; }
    else if (!rhTried && life === LIFE_VOID) { rehearseBegin(); if (rhOn) return; }

    /* life cycle (timing only — everything else is forces) */
    if (life === LIFE_VOID) {
      if (lifeT >= 1.25) { initGather(); spawnScattered(baseN); life = LIFE_GATHER; lifeT = 0; reveal(); }
    } else if (life === LIFE_GATHER) {
      bindK = sstep(0.6, 2.0, lifeT);
      if (lifeT > gEnd + 0.15 && (boundFrac > 0.6 || lifeT > gEnd + 2.5)) { life = LIFE_ALIVE; lifeT = 0; formed = true; restT = 2 + 2 * rnd(); }
    } else if (life === LIFE_ALIVE) {
      bindK = 1;
    } else if (life === LIFE_DISSOLVE) {
      if (n === 0 || lifeT > 12) { n = 0; life = LIFE_EMPTY; lifeT = enabled ? 4.05 : 0; bindK = 0; }   // (the time limit is belt and braces)
    } else if (life === LIFE_EMPTY) {
      if (!enabled) {
        if (lifeT > 1.2) stop();                  // off and empty: nothing to animate
      } else if (lifeT >= 4.4) {
        pickHome(); resetMind();
        initPods(); initGather();
        spawnScattered(baseN); life = LIFE_GATHER; lifeT = 0; bindK = 0;
      }
    }

    if (popDirty && (frameNo & 15) === 0) reconcile();

    brain(dt, raw);
    restStep(dt, raw);
    wavesStep(dt);
    podsStep(dt);
    stepParticles(dt, 0.4);
    var t1 = performance.now();
    draw();
    var t2 = performance.now();

    simMs += ((t1 - t0) - simMs) / 120;
    drawMs += ((t2 - t1) - drawMs) / 120;
    if (simT > cutEnd) cutK = 1;                            // the rods of the last cut have faded out
    costMs += (Math.min(t2 - t0, 50) * cutK - costMs) * 0.08;   // our own work per frame, ms: a quick average (one stalled frame counts for little)

    /* adaptive quality: when frames come late and it is our own work that makes them late, shed particles,
       down to a floor. Long frames with little of our work in them are someone else's doing (a browser that
       calls us 30 times a second: Low Power Mode, Energy Saver, a 30 Hz screen; a busy page; a weak GPU),
       and shedding then would thin the creature for nothing. */
    frameEma += (raw * 1000 - frameEma) * 0.05;
    if (frameEma > 18 && costMs > 13) {
      slowT += raw;
      // while it is still gathering a cut is hardly seen, so the first ones come quickly; later they wait
      if (slowT > (life === LIFE_GATHER ? 1 : 4)) {
        slowT = 0;
        if (quality > QFLOOR + 0.005) {
          // toward a load this machine can carry (12.5 ms a frame), a tenth to a quarter at a time
          var q0 = quality;
          quality = Math.max(QFLOOR, quality * clamp(12.5 / costMs, 0.75, 0.9));
          var cut = quality / q0;
          var nb = Math.round((MOBILE ? N_MOBILE : N_DESKTOP) * quality * T.count);
          // the same share of every rod that is staying, those born of clicks included; never below the new base
          var live = 0, i;
          for (i = 0; i < n; i++) if (ALT[i] > 0) live++;
          var keep = Math.max(nb, Math.round(live * cut));
          if (live > keep) shed(1 - keep / live);
          baseN = nb; capN = Math.min(CAP_MAX, Math.round(baseN * 1.35));
          RHO_REF = baseN * CELL * CELL / (AREA_K * Math.PI * bodyR * bodyR);
          costMs *= cut;                        // what the work should come to now; the average carries on from there
          cutK = cut; cutEnd = simT + 0.7;      // the rods just shed are worked on until they have faded: measure as if they had gone
        }
      }
    } else {
      if (slowT > 0) slowT = Math.max(0, slowT - raw * 0.5);
      // ...and they come back, a seventh at a time, on a machine that turns out to have room after all (it was
      // busy, or hot, when it was measured): only while our work is under 6 ms a frame, so that even with every
      // click spent it stays clear of the 13 ms that sheds
      if (quality < 1 && costMs < 6 && life === LIFE_ALIVE) {
        easyT += raw;
        if (easyT > 20) {
          easyT = 0;
          var b0 = baseN;
          quality = Math.min(1, quality * 1.15);
          baseN = Math.round((MOBILE ? N_MOBILE : N_DESKTOP) * quality * T.count);
          capN = Math.min(CAP_MAX, Math.round(baseN * 1.35));
          RHO_REF = baseN * CELL * CELL / (AREA_K * Math.PI * bodyR * bodyR);
          spawnScattered(baseN - b0);           // the newcomers appear scattered and stream to the body
        }
      } else easyT = 0;
    }

    /* ...and a machine that cannot animate it at all (software rendering, a GPU far out of its depth) gets the
       still picture that reduced-motion visitors get: below about twelve frames a second the creature is in
       slow motion anyway, and the page around it stops answering */
    if (enabled && n > 0 && frameEma > 80 && (!document.hasFocus || document.hasFocus())) {
      // (counted only while the visitor is on the page: a window left in view behind other work is often starved)
      hopeT += raw;
      if (hopeT > 6) { gaveUp++; REDUCED = true; stop(); if (resizeAt) { resizeAt = 0; layout(); } staticBuild(); }
    } else if (hopeT > 0) hopeT = Math.max(0, hopeT - raw);
  }

  function start() {
    if (rafId !== null || REDUCED) return;
    if (!glOK && !ctx2d) return;                // no renderer (or the context is lost): do not simulate unseen
    lastT = performance.now();
    rafId = requestAnimationFrame(frame);
  }
  function stop() {
    if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
  }

  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { stop(); return; }
    // a still that slowness forced (not one the visitor asked for) gets one second chance, the next time the page is shown
    if (gaveUp === 1 && REDUCED && !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches)) { gaveUp = 2; REDUCED = false; }
    // (the clocks stood still while the page was hidden: by now it has forgotten how used to rushes it was)
    hab = 0; hbPeak = 0; hbT = 9; hbCalm = -1; hbS = 1; hbE = 1; hbV = 0; hbV0 = 0; hbBreak = 0;
    // ...and a fright that was in flight when the page was hidden is over: it does not bolt on again when shown
    dartQx = dartQy = dartVx = dartVy = dartInX = dartInY = 0; dartGiven = 0; dartSide = 0; dartCap = 1e9; dartPlan = false; escLock = 0;
    backX = backY = backVx = backVy = backPx = backPy = 0;
    fear = startle = threatHold = ptrHold = stS = fearS = urg = 0;
    frameEma = 16.7; slowT = 0; hopeT = 0; start();
  });

  // "reduce motion" switched on or off while the page is open
  (function () {
    var mq = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)');
    if (!mq || !mq.addEventListener) return;
    mq.addEventListener('change', function (e) {
      REDUCED = !!e.matches;
      if (REDUCED) { stop(); if (resizeAt) { resizeAt = 0; layout(); } setEnabled(enabled); }   // one still frame (or none, if it is switched off)
      else if (enabled) { frameEma = 16.7; slowT = 0; hopeT = 0; start(); }   // carry on from the still frame
    });
  })();

  function onResize() {
    if (rhOn) rehearseEnd();
    var ow = W, oh = H, obw = canvas.width, obh = canvas.height, om = MOBILE;
    layout();
    if (ow > 0 && oh > 0 && (ow !== W || oh !== H)) {
      // keep the organism (and anything loose) on screen. A touch device's bars sliding (same width, new
      // height) do not rescale the page, so there the creature keeps its place on it
      var kx = W / ow, ky = (COARSE && ow === W) ? 1 : H / oh;
      var nx = clamp(ancX * kx, bodyR * 0.5, W - bodyR * 0.5), ny = clamp(ancY * ky, bodyR * 0.5, H - bodyR * 0.5);
      var sx = nx - ancX, sy = ny - ancY, i;
      ancX = nx; ancY = ny; repX += sx; repY += sy; gpX += sx; gpY += sy;
      for (i = 0; i < KP; i++) { PDX[i] += sx; PDY[i] += sy; }
      for (i = 0; i < n; i++) if (LOOSE[i] < 100) { X[i] += sx; Y[i] += sy; }
      wpX = clamp(wpX * kx, bodyR * 0.5, W - bodyR * 0.5);
      wpY = clamp(wpY * ky, bodyR * 0.5, H - bodyR * 0.5);
      cSm.fill(0);
      if (n > capN) {
        // a phone turned upright again: back to a phone's count, not its cap; otherwise only what is over the cap goes
        var liveN = 0, goal = om !== MOBILE ? baseN : capN;
        for (i = 0; i < n; i++) if (ALT[i] > 0) liveN++;
        if (liveN > goal) shed(1 - goal / liveN);
      } else if (n < baseN * 0.75 && (life === LIFE_ALIVE || life === LIFE_GATHER)) spawnScattered(baseN - n);
    }
    if (REDUCED && (ow !== W || oh !== H || obw !== canvas.width || obh !== canvas.height)) {
      if (!enabled) draw();                       // switched off stays off (and blank) through a resize
      else if (ow === W && n > 0 && ancY < H - bodyR * 0.5) {
        // only the height moved (a phone's bars, a window's lower edge): the same still frame, its grids refreshed, redrawn
        stepParticles(0, 1); stepParticles(0, 1); draw();
      } else staticBuild();
    }
  }

  var resizeRaf = 0;
  window.addEventListener('resize', function () {
    if (REDUCED) {
      // no loop to debounce in: wait, frame by frame, until the size has been still for 150 ms
      resizeAt = performance.now() + 150;
      if (!resizeRaf) resizeRaf = requestAnimationFrame(function wait(now) {
        if (now < resizeAt) { resizeRaf = requestAnimationFrame(wait); return; }
        resizeRaf = 0; resizeAt = 0; onResize();
      });
    } else {
      resizeAt = performance.now() + 150;
    }
  }, passive);
  var scrollRaf = 0, scrollAt = 0;
  window.addEventListener('scroll', function () {
    measureDirty = true;
    // no loop under reduced motion: once the page has come to rest, the still frame is dimmed again under the
    // text where it now is (nothing moves)
    if (REDUCED && enabled) {
      scrollAt = performance.now() + 120;
      if (!scrollRaf) scrollRaf = requestAnimationFrame(function wait(now) {
        if (now < scrollAt) { scrollRaf = requestAnimationFrame(wait); return; }
        scrollRaf = 0; measure(); stepParticles(0, 1); draw();
      });
    }
  }, passive);

  /* ------------------------------------------------------------------ */
  /* State and dials (also what the test harness reads)                 */

  var HAS = Object.prototype.hasOwnProperty;
  // the dials that can change the one still frame shown under reduced motion
  var STILL = { rodLen: 1, rodWidth: 1, bright: 1, count: 1, flash: 1, glow: 1, size: 1, lobes: 1, edge: 1, stream: 1, churn: 1, tumble: 1, turn: 1 };
  function tuned() { var o = {}; for (var k in T) o[k] = T[k]; return o; }

  window.__organism = {
    state: function () {
      if (rhOn) return { x: rhHome[6], y: rhHome[7], r: bodyR, n: 0, formed: false, enabled: enabled, wake: 0,
        mood: { fear: 0, curiosity: 0, wary: 0, trust: 0, attention: 0, novelty: 0, bored: 0, startle: 0, habit: 0, pace: 0.6 }, v: 0, dart: 0 };
      return {
        x: repX, y: repY, r: r80, n: n, formed: formed, enabled: enabled, wake: wakeRms,
        mood: { fear: fear, curiosity: cur, wary: wary, trust: trust, attention: attn > 1 ? 1 : attn, novelty: nov, bored: bore, startle: startle,
          habit: 1 - hbE, pace: apPace },
        v: Math.sqrt(bvx * bvx + bvy * bvy), dart: Math.sqrt(dartQx * dartQx + dartQy * dartQy)
      };
    },
    perf: function () { return { simMs: simMs, drawMs: drawMs, n: rhOn ? 0 : n, costMs: costMs, quality: quality, still: REDUCED }; },
    // (lab) how the rehearsal went: steps done, frames and milliseconds it took, the most fright, dart and stroke it produced
    rehearsal: function () { return { tried: rhTried, on: rhOn, steps: rhStep, frames: rhFrames, ms: rhMs, fear: rhFear, dart: Math.sqrt(rhDart), wake: rhWake }; },
    wave: function (dx, dy, k) { launchWave(dx, dy, k === undefined ? 1 : k); return waveN; },     // (lab) start a turning wave by hand
    // how far the settled rods are from the body's centre, in body radii: median, 90th, 99th percentile, the
    // share beyond two radii, and how far behind the direction of travel the outermost twentieth lie
    spread: function () {
      var d = [], i, m = 0, back = 0, nb = 0;
      var sp = Math.sqrt(bvx * bvx + bvy * bvy), hx = sp > 20 ? bvx / sp : 0, hy = sp > 20 ? bvy / sp : 0;
      for (i = 0; i < n; i++) {
        if (ALT[i] <= 0 || AL[i] < 0.3 || LOOSE[i] > 0) continue;
        var dx = X[i] - repX, dy = Y[i] - repY;
        d.push(Math.sqrt(dx * dx + dy * dy) / bodyR);
        if (dx * dx + dy * dy > 4 * bodyR * bodyR) { m++; back -= (dx * hx + dy * hy) / bodyR; nb++; }
      }
      d.sort(function (a, b) { return a - b; });
      var q = function (f) { return d.length ? d[Math.min(d.length - 1, (d.length * f) | 0)] : 0; };
      var gi0 = ((repY * ICELL) | 0) * GW + ((repX * ICELL) | 0);
      var zs = 0, zt = 0, zh = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
      for (i = 0; i < n; i++) { if (ALT[i] <= 0 || LOOSE[i] > 0) continue; zt++; var az0 = DZ[i] < 0 ? -DZ[i] : DZ[i]; if (az0 > 0.97) zs++; zh[Math.min(9, (az0 * 10) | 0)]++; }
      for (i = 0; i < 10; i++) zh[i] = Math.round(1000 * zh[i] / (zt || 1)) / 10;
      return { n: d.length, p50: q(0.5), p90: q(0.9), p99: q(0.99), max: q(1), beyond2: d.length ? m / d.length : 0, behind: nb ? back / nb : 0, speed: sp, ink: gSm ? gSm[gi0] : 0, zPinned: zt ? zs / zt : 0, zHist: zh };
    },
    // the dials: [{ key, label, group, min, max, def }]
    params: function () {
      var out = [];
      for (var i = 0; i < PARAMS.length; i++) {
        var p = PARAMS[i];
        out.push({ key: p[0], label: p[1], group: p[2], min: p[3], max: p[4], def: p[5] });
      }
      return out;
    },
    tuned: tuned,
    tune: function (o) {
      var redo = false, still = false, k, d, v;
      if (o && typeof o === 'object') for (k in o) {
        if (!HAS.call(PIDX, k)) continue;                       // the dials, and nothing inherited from Object
        v = o[k];
        if (typeof v === 'string' && /\S/.test(v)) v = +v;      // "1.3" is a number; "", null, true and [] are not
        if (typeof v !== 'number' || v !== v) continue;
        d = PIDX[k];
        v = v < d[3] ? d[3] : v > d[4] ? d[4] : v;
        if (T[k] === v) continue;
        T[k] = v;
        if (k === 'size' || k === 'count') redo = true;
        if (k === 'count') popDirty = true;
        if (STILL[k]) still = true;
      }
      if (rhOn && (redo || popDirty)) { rehearseEnd(); rhTried = false; }     // (the rehearsal's little body is not what these dials are for; it begins again with the new one, while it is still dark)
      if (redo) {
        quality = 1; slowT = 0; easyT = 0;                      // a new load: the machine gets a fresh chance at it
        layout();
      }
      if (REDUCED) { if (enabled && still) staticBuild(); return tuned(); }
      if (popDirty) reconcile();
      return tuned();
    }
  };

  /* ------------------------------------------------------------------ */
  /* Go                                                                 */

  layout();
  if (!initGL()) {
    glOK = false;
    if (gl) {
      // a WebGL context that cannot be used (no instancing, a shader the driver rejects) still owns this canvas:
      // the 2D fallback needs a fresh one
      var c2 = canvas.cloneNode(false);
      mount.replaceChild(c2, canvas);
      canvas = c2; gl = null;
    }
    try { ctx2d = canvas.getContext('2d'); } catch (e) { ctx2d = null; }
  }
  pickHome();
  initPods();
  r80 = bodyR;

  if (REDUCED) { if (glOK || ctx2d) { staticBuild(); reveal(); } }
  else start();

  try {
    console.log('%camoeba: click anywhere.', 'color:#808080;font:11px monospace');
  } catch (e) {}
})();
