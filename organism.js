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
    ['size',     'body size',                          'body', 0.7, 1.6, 1.25],
    ['lobes',    'lobes reaching out',                 'body', 0.4, 1.4, 1.2],
    ['edge',     'spread out … packed tight',          'body', 0.6, 1.5, 0.8],
    ['speed',    'overall speed',                      'motion', 0.6, 1.6, 0.9],
    ['stream',   'streaming inside',                   'motion', 0.3, 2.5, 1],
    ['churn',    'wavy currents',                      'motion', 0.0, 3.0, 1],
    ['tumble',   'rods tumbling',                      'motion', 0.0, 3.0, 1],
    ['turn',     'how fast rods turn (always)',        'motion', 0.3, 3.5, 1],
    ['wander',   'roaming about',                      'motion', 0.0, 1.5, 0.7],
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
    ['follow',   'follows the cursor',                 'temperament', 0.0, 2.0, 1.5],
    ['eager',    'how readily it comes over',          'temperament', 0.4, 3.0, 1],
    ['skittish', 'how easily it is frightened',        'temperament', 0.0, 1.5, 0.5],
    ['flee',     'how hard it flees',                  'temperament', 0.3, 2.0, 1.7],
    ['calm',     'how long it stays frightened',       'temperament', 0.3, 3.0, 0.3],
    ['burst',    'rods per click',                     'click', 0.2, 2.0, 1],
    ['burstSpeed', 'how far they fly',                 'click', 0.4, 2.0, 1]
  ];
  var T = {}, PIDX = {};
  (function () { for (var i = 0; i < PARAMS.length; i++) { T[PARAMS[i][0]] = PARAMS[i][5]; PIDX[PARAMS[i][0]] = PARAMS[i]; } })();

  /* ------------------------------------------------------------------ */
  /* Small helpers                                                      */

  var SN = 4096, SMASK = SN - 1, SK = SN / TWO_PI, SQ = SN / 4;
  var SINT = new Float32Array(SN);
  for (var si = 0; si < SN; si++) SINT[si] = Math.sin(si / SK);

  function rnd() { return Math.random(); }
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
    actThr = clamp(actThr + (sumA - LOBES * T.lobes) * 0.5 * dt, 0.05, 0.8);

    for (k = 2; k < KB; k++) {
      var ex = Math.cos(pTh[k]), ey = Math.sin(pTh[k]);
      var al = ex * hx + ey * hy;                       // how well this lobe faces where it wants to go
      var alp = al > 0 ? al : 0, aln = al < 0 ? -al : 0;
      var A = pAct[k] * (1 - 0.6 * D) + D * (1.15 * alp * alp - 0.5 * aln);
      // fear: the side facing the threat pulls in
      var sk = ex * thrX + ey * thrY;
      var shy = fear * (sk > 0 ? sk : 0);
      A *= 1 - 0.7 * shy;
      A = A < 0 ? 0 : A > 1.3 ? 1.3 : A;
      pA[k] = A;
      var Lt = U * (0.34 + 0.42 * A + 0.2 * D * alp * alp * alp) * (1 - 0.3 * shy);
      var om = 7 + 5 * fear + 3 * D;
      pLv[k] += ((Lt - pL[k]) * om * om - 1.7 * om * pLv[k]) * dt;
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
      cupT = leanK * (1 - sstep(1.5 * U, 2.0 * U, Math.sqrt(qx0 * qx0 + qy0 * qy0))) * (1 - sstep(160, 340, ptr.sv));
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
      tx += pOX[k]; ty += pOY[k];
      var px0 = PDX[k], py0 = PDY[k];
      if (podSnap || px0 !== px0 || py0 !== py0) {
        PDX[k] = tx; PDY[k] = ty; PUX[k] = PUY[k] = 0;
      } else {
        var kf = 1 - Math.exp(-dt / (tgT[k] * (1 - 0.3 * fear)));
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

  function rayRoom(ex, ey) {
    var m = bodyR * 0.6;
    var tx = ex > 1e-4 ? (W - m - ancX) / ex : ex < -1e-4 ? (m - ancX) / ex : 1e9;
    var ty = ey > 1e-4 ? (H - m - ancY) / ey : ey < -1e-4 ? (m - ancY) / ey : 1e9;
    var t = tx < ty ? tx : ty;
    return t < 0 ? 0 : t;
  }

  // an animal picks an escape route once; after that it is all forces
  function chooseEscape(wx, wy) {
    var best = -1e9, bx = wx, by = wy;
    var sp = Math.sqrt(bvx * bvx + bvy * bvy) + 1;
    for (var k = 0; k < 14; k++) {
      var a = k * (TWO_PI / 14) + 0.11;
      var ex = Math.cos(a), ey = Math.sin(a);
      var room = Math.min(300, rayRoom(ex, ey)) / 300;
      var sc = 1.5 * (ex * wx + ey * wy) + 1.25 * room +
        0.6 * Math.max(-1, openness(ancX + ex * 150, ancY + ey * 150, true)) + 0.6 * Math.max(-1, openness(ancX + ex * 300, ancY + ey * 300, true)) +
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
  var wakeRms = 0;     // how much of the pointer's push is still in the body: rms of the momentum it handed over, px/s

  function brain(dt, rawDt) {
    var R = bodyR;
    var alive = life === LIFE_ALIVE;
    var cX = alive ? repX : gpX, cY = alive ? repY : gpY;

    /* pointer kinematics */
    var rvx = 0, rvy = 0;
    if (ptr.on) {
      if (ptr.fresh) { ptr.fresh = false; ptr.px = ptr.x; ptr.py = ptr.y; }
      rvx = (ptr.x - ptr.px) / rawDt; rvy = (ptr.y - ptr.py) / rawDt;
      ptr.px = ptr.x; ptr.py = ptr.y;
    }
    var pdt = rawDt > 0.05 ? 0.05 : rawDt;                  // the hand moves in real time, whatever the speed dial says
    var kS = 1 - Math.exp(-pdt / 0.045);
    ptr.vx += (rvx - ptr.vx) * kS; ptr.vy += (rvy - ptr.vy) * kS;
    var vfast = Math.sqrt(ptr.vx * ptr.vx + ptr.vy * ptr.vy);
    ptr.sv += (Math.sqrt(rvx * rvx + rvy * rvy) - ptr.sv) * (1 - Math.exp(-pdt / 0.095));
    var speed = ptr.sv;
    var pOn = ptr.on && !ptr.blocked && alive;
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
    if (pOn && vfast > 200) {
      var closing = (ptr.vx * dxp + ptr.vy * dyp) / dp;
      toward = closing / (vfast + 1);
      var er = edge / (2.2 * R);
      var tOut = closing > 0 ? sstep(420, 1500, closing * T.skittish) / (1 + er * er) * (1 - 0.4 * inside) : 0;
      var tIn = sstep(950, 2300, vfast * T.skittish) * inside;
      threat = (tOut > tIn ? tOut : tIn) * (1 - 0.25 * trust);
    }
    threatHold *= Math.exp(-dt / 0.3);
    if (threat > threatHold) threatHold = threat; else threat = threatHold;
    var f0 = fear;
    fear += (threat - fear) * (1 - Math.exp(-dt / (threat > fear ? 0.06 : 1.5 * T.calm)));
    var rise = fear - f0;
    escAge += dt;
    if (rise > 0.003 && pOn && vfast > 200) {
      var away = sstep(0.2 * R, 0.8 * R, dp);
      var ivf = 1 / (vfast + 1e-3);
      // the side it is coming from
      var tx0 = -dxp / dp * away - ptr.vx * ivf * (1 - away), ty0 = -dyp / dp * away - ptr.vy * ivf * (1 - away);
      thrX += (tx0 - thrX) * 0.5; thrY += (ty0 - thrY) * 0.5;
      var tl = Math.sqrt(thrX * thrX + thrY * thrY) || 1; thrX /= tl; thrY /= tl;
      if (f0 < 0.1 || escAge > 0.7) {
        // away from it — and out of its path, if it is coming straight through
        var nxp = -ptr.vy * ivf, nyp = ptr.vx * ivf;
        var side = nxp * dxp + nyp * dyp;
        if (Math.abs(side) < 14) side = rayRoom(nxp, nyp) > rayRoom(-nxp, -nyp) ? 1 : -1;
        side = side > 0 ? 1 : -1;
        var tw = toward > 0 ? toward : 0;
        var wx = dxp / dp * away * (1 - 0.35 * tw) + nxp * side * (0.75 * tw * away + 1 - away);
        var wy = dyp / dp * away * (1 - 0.35 * tw) + nyp * side * (0.75 * tw * away + 1 - away);
        var wl = Math.sqrt(wx * wx + wy * wy) || 1;
        chooseEscape(wx / wl, wy / wl);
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
    if (fear * 0.9 > wary) wary = fear * 0.9; else wary -= wary * dt / 3.2;
    if (rise > 0) trust *= 1 - 0.6 * rise;
    // the near side pulls in
    var dT = fear * 0.9;
    dentA += (dT - dentA) * (1 - Math.exp(-dt / (dT > dentA ? 0.07 : 0.45)));
    dentX = cX + thrX * 1.05 * R; dentY = cY + thrY * 1.05 * R;

    /* curiosity: a slow, present pointer that is not busy elsewhere. Gentle contact builds trust */
    var ct = 0;
    if (pOn) {
      var ef = edge * (1 / 340) / T.eager; ef *= ef;
      ct = (1 - sstep(330, 760, speed)) / (1 + ef * ef) * (1 - 0.8 * wary) * (1 - fear);
    }
    cur += (ct - cur) * (1 - Math.exp(-dt / (ct > cur ? 0.3 / T.eager : 0.8)));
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
        sp *= cur * calm * T.follow;
        vx -= dxp / dp * sp; vy -= dyp / dp * sp;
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
        var fl = V_FLEE * fleeK * T.flee * fear * (0.4 + 0.6 * fear);
        vx += escX * fl; vy += escY * fl;
      }
    }
    var m = wallMargin(), wk = 3 * (1 - 0.8 * cur * calm) * (1 - (1 - holdK) * calm);
    if (ancX < m) vx += (m - ancX) * wk; else if (ancX > W - m) vx -= (ancX - (W - m)) * wk;
    var mB = homeBand ? Math.min(m, H - homeY) : m;          // phones: the wall never holds it above its own band
    if (ancY < m) vy += (m - ancY) * wk; else if (ancY > H - mB) vy -= (ancY - (H - mB)) * wk;
    vdX = vx; vdY = vy;
    var kr = 1 - Math.exp(-dt / (0.28 - 0.17 * fear));
    bvx += (vx - bvx) * kr; bvy += (vy - bvy) * kr;
    var bs = Math.sqrt(bvx * bvx + bvy * bvy);
    // the dials may ask for more, but the body never outruns what its lobes can carry (520 px/s) or it tears
    var vmax = Math.min(480, (310 + 110 * fear) * Math.max(1, T.flee, T.follow));
    if (bs > vmax) { bvx *= vmax / bs; bvy *= vmax / bs; }
    ancX += bvx * dt; ancY += bvy * dt;
    var hm = Math.min(R * 0.5 + 6, W * 0.4, H * 0.4);
    if (ancX < hm) { ancX = hm; if (bvx < 0) bvx = 0; } else if (ancX > W - hm) { ancX = W - hm; if (bvx > 0) bvx = 0; }
    if (ancY < hm) { ancY = hm; if (bvy < 0) bvy = 0; } else if (ancY > H - hm) { ancY = H - hm; if (bvy > 0) bvy = 0; }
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
    var cpl = 0.85 / (1 + (psp * psp) / (270400 * T.grip * T.grip));   // gentle strokes couple well; a fast sweep slips through
    var wsp = cpl / (T.speed > 1 ? T.speed : 1);              // what it hands a rod never outruns the cursor on screen
    var wvx = ptr.vx * wsp, wvy = ptr.vy * wsp;
    var PW2 = PW_R * PW_R * T.reach * T.reach, IPW2 = 1 / PW2, PP2 = PP_R * PP_R * T.reach * T.reach * T.furrow * T.furrow, IPP2 = 1 / PP2;
    var pDrag = (6 + 6 * Math.min(1, psp / 300)) * dt * Math.min(1, psp / 40) * T.drag;
    var pPush = 125 * Math.min(1, psp / 240) * T.part;
    var kUp = 1 - Math.exp(-dt / 0.22), kDn = 1 - Math.exp(-dt / (1.4 * T.glow));
    var gain = 0.92 * (1 + 0.14 * fear) * T.bright;
    // the dials, hoisted out of the loop
    var tStream = T.stream, tTum = TUMBLE * T.tumble, tTurn = T.turn, tLen = T.rodLen, tWid = T.rodWidth;
    var tFlash = 0.75 * T.flash, tComb = T.comb, tStand = T.stand, wakeK = WAKE_DECAY / T.linger;
    var tTrace = T.trace, tSnap = T.snap, tSpark = T.spark;
    var tRecK = wakeK * (T.recover - 1);        // (dial "recover") 0 at the default
    var kpMax = Math.min(0.95, 0.6 * Math.max(1, T.drag));
    var pdx = psp > 1 ? ptr.vx / psp : 0, pdy = psp > 1 ? ptr.vy / psp : 0, pMove = psp > 200 ? 1 : psp * (1 / 200);
    var hzv = HZV * U;
    var ripOn = ripA > 0.02, ripR = ripT * 520, irw = 1 / (0.55 * U), rpx = ripX, rpy = ripY, ripK = ripA;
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
      var F = 0, svx = 0, svy = 0, e1x = 0, e1y = 0, e2x = 0, e2y = 0, d1 = 0, d2 = 0;
      var vfx = 0, vfy = 0;          // flow it is carried by (followed with inertia)
      var ddx = 0, ddy = 0;          // overdamped pushes: membrane, pressure, the pointer parting it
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
        // ...and it turns over at the ends (this is what keeps the fountain divergence-free)
        dzv = bc * 0.5 * (1 - z * z) * (d1 + d2 * z) * tStream;
        z += dzv * dt;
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
          var pull = sinkNow * (dbar < SINK_R ? dbar * IRU : 1) * (1 - F * IF_FAR) * hold;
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
      kd = kd / (1 + kd);
      mx -= mx * kd; my -= my * kd;
      var cmbF = 0;                 // how firmly the moving pointer is brushing this rod
      var nearF = 0;                // how much it is still under the pointer's reach
      if (pOn) {
        var qx = x - ptx, qy = y - pty, d2p = qx * qx + qy * qy;
        if (d2p < PW2) {
          var f = 1 - d2p * IPW2; f *= f;
          nearF = f;
          cmbF = f * pMove * b;
          var kp = pDrag * f; if (kp > kpMax) kp = kpMax;
          kp *= b;
          mx += (wvx - mx) * kp; my += (wvy - my) * kp;
          if (d2p < PP2) {
            var fp = 1 - d2p * IPP2; fp *= fp * pPush / Math.sqrt(d2p + 9);
            ddx += qx * fp; ddy += qy * fp;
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
      pvx += (vfx - pvx) * ki; pvy += (vfy - pvy) * ki;
      PVX[i] = pvx; PVY[i] = pvy;
      var vx = pvx + mx + ddx, vy = pvy + my + ddy;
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
      var alpha = BR[i] * (al > 1 ? 1 : al) * (0.8 + 0.34 * dn) * gain * (0.6 + tFlash * exc + mmS) * (0.42 + c2 * (0.4 + 0.3 * c2 * c2));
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
      var size = SZ[i] * (1 + 0.22 * dn) * (0.7 + 0.3 * c2) * szk * tWid;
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
  var HAZE_D0 = 12;        // density scale of the haze tone curve
  var HAZE_MAX = 0.08;     // alpha the haze saturates toward
  var HT_N = 1024, HAZE_LUT = new Uint8Array(HT_N);
  for (var hi = 0; hi < HT_N; hi++) HAZE_LUT[hi] = Math.round(255 * (1 - Math.exp(-(hi / (HT_N - 1)) * 6)));

  function haze(mix) {
    blur2(gAcc, gTmp, GW, GH);
    // temporal blend, then a soft-saturating tone curve (1 - e^-x, tabulated) before the 8-bit pack
    var a = gAcc, sm = gSm, u8 = gU8, len = GW * GH, sc = (HT_N - 1) / (HAZE_D0 * 6), k;
    for (k = 0; k < len; k++) {
      var v = sm[k] + (a[k] - sm[k]) * mix;
      sm[k] = v;
      v *= sc;
      u8[k] = HAZE_LUT[v > HT_N - 1 ? HT_N - 1 : v | 0];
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
    var kS = dt > 0.02 ? 0.02 / dt : 1;                 // long frames: soften the stiff terms
    var kRc = T.recover;                                // (dial "recover") same equilibrium, reached sooner
    if (kRc > 1) { kRc = Math.min(kRc, 1.2, 0.02 / dt); if (kRc < 1) kRc = 1; }
    kS *= kRc;
    var cp = CP * kS / RHO_REF, wl = WALL * kS;
    for (k = 0; k < len; k++) {
      var v = sm[k] + (c[k] - sm[k]) * 0.5;
      sm[k] = v;
      S[k] = cp * v - wl * S[k];
    }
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
  function burst(x, y) {
    var k, i, j;
    var nj = 5 + ((rnd() * 3) | 0);
    for (j = 0; j < nj; j++) jets[j] = rnd() * TWO_PI;
    var born = Math.round(birthN * T.burst);
    for (k = 0; k < born; k++) {
      if (n < capN) i = n++;
      else {
        // at the cap the body gives particles back: the burst stays, the count holds
        i = (rnd() * n) | 0;
        if (LOOSE[i] > 0 || AL[i] < 0.9) i = (rnd() * n) | 0;
        if (ALT[i] <= 0) continue;                 // never revive a rod that is on its way out
      }
      seed(i, x, y);
      var ang = rnd() < 0.7 ? jets[(rnd() * nj) | 0] + gauss() * 0.2 : rnd() * TWO_PI;
      var u = rnd();
      var v = (rnd() < 0.14 ? 900 + 800 * u : 200 + 760 * Math.pow(u, 1.5)) * T.burstSpeed;
      var r0 = 2 + rnd() * 10;
      var ca = Math.cos(ang), sa = Math.sin(ang);
      X[i] = x + ca * r0; Y[i] = y + sa * r0;
      MX[i] = ca * v; MY[i] = sa * v;
      AX[i] = ca; AY[i] = sa; AZ[i] = 0;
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
    if (t) pointerAt(t.clientX, t.clientY, e.target);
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
    life = LIFE_ALIVE; bindK = 1; formed = true;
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
    n = 0;
    pickHome();
    fear = wary = cur = trust = attn = 0; threatHold = 0; dentA = 0; ripA = 0; touchT = 0;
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
        pickHome(); fear = wary = cur = trust = attn = 0; threatHold = 0; dentA = 0; ripA = 0; touchT = 0;
        initPods(); initGather();
        spawnScattered(baseN); life = LIFE_GATHER; lifeT = 0; bindK = 0;
      }
    }

    if (popDirty && (frameNo & 15) === 0) reconcile();

    brain(dt, raw);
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
      return {
        x: repX, y: repY, r: r80, n: n, formed: formed, enabled: enabled, wake: wakeRms,
        mood: { fear: fear, curiosity: cur, wary: wary, trust: trust, attention: attn > 1 ? 1 : attn }
      };
    },
    perf: function () { return { simMs: simMs, drawMs: drawMs, n: n, costMs: costMs, quality: quality, still: REDUCED }; },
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
