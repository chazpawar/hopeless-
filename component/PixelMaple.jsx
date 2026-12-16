"use client";

import { useEffect, useRef } from "react";

// Canvas renderer adapted from SANROK Studio, https://sanrok.studio/bonsai.js
function animateMaple(canvas, grassCanvas) {
  const grassCtx = grassCanvas.getContext("2d");
  const blades = [];
  let grassImage;
  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  const root = document.documentElement;
  const reducedMQ = matchMedia('(prefers-reduced-motion: reduce)');
  function mulberry32(a) {
    let t = a >>> 0;
    return function rand() {
      t = (t + 0x6D2B79F5) >>> 0;
      let r = Math.imul(t ^ (t >>> 15), 1 | t);
      r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  const duration = 300000;
  const startFull = true;
  const seed = 42;
  const speedScale = 1;

  const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
  const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
  const lerp = (a, b, t) => a + (b - a) * t;

  function parseCssColor(str) {
    const s = (str || '').trim();
    let m = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(s);
    if (m) {
      let h = m[1];
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    m = /^rgb\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/i.exec(s);
    if (m) return [+m[1], +m[2], +m[3]];
    return root.dataset.theme === 'dark' ? [45, 59, 60] : [253, 252, 250];
  }

  function readTreeColor() {
    return parseCssColor(getComputedStyle(canvas).getPropertyValue('--tree'));
  }

  let colorCurrent = readTreeColor();
  let colorFrom = colorCurrent.slice();
  let colorTo = colorCurrent.slice();
  let colorElapsed = 400;
  const COLOR_DURATION = 400;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let gridW = 0;
  let gridH = 0;
  let toneBuf = null;
  const pixelCanvas = document.createElement('canvas');
  const pixelCtx = pixelCanvas.getContext('2d');
  let pixelImg = null;
  let plant = null;

  const PIXEL_SIZE = 2; // CSS px per art pixel (matches dither.js CELL = 2)
  const SIDEBAR_W = 266;
  const ART_WIDTH = 614;
  const LEFT_MARGIN = 286; // Room for branches that extend left of the original art area.
  const BAYER4 = new Uint8Array([
     0,  8,  2, 10,
    12,  4, 14,  6,
     3, 11,  1,  9,
    15,  7, 13,  5,
  ].map((v) => Math.round(((v + 0.5) / 16) * 255)));

  let elapsedMs = startFull ? duration : 0;
  let lastNow = 0;
  let rafId = 0;

  let gustActive = false;
  let gustAge = 0;
  let gustDur = 4.2;
  let gustAmp = 1;
  let nextGustInMs = 0;

  let nextDropInMs = 0;
  const fallingLeaves = [];

  function scheduleNextGust() {
    nextGustInMs = Math.max(1800, (4500 + Math.random() * 5000) * Math.max(0.25, speedScale));
  }
  function scheduleNextDrop() {
    nextDropInMs = Math.max(280, (2200 + Math.random() * 2600) * speedScale);
  }
  scheduleNextGust();
  scheduleNextDrop();

  // Hand-crafted 8-direction 1-bit pixel-art Japanese Maple (Momiji) sprites
  // Built from exact 0 deg and 45 deg templates rotated by 90 deg around (ox, oy)
  function build8DirSprite(rows0, ox0, oy0, rows45, ox45, oy45) {
    function parse(rows, ox, oy) {
      const pts = [];
      for (let y = 0; y < rows.length; y++) {
        const r = rows[y];
        for (let x = 0; x < r.length; x++) {
          if (r[x] === '#') pts.push([x - ox, y - oy]);
        }
      }
      return pts;
    }
    const base0 = parse(rows0, ox0, oy0);
    const base45 = parse(rows45, ox45, oy45);
    const rot = (pts, q) => pts.map(([x, y]) => {
      if (q === 0) return [x, y];
      if (q === 1) return [-y, x];
      if (q === 2) return [-x, -y];
      return [y, -x];
    });
    return [
      base0,
      base45,
      rot(base0, 1),
      rot(base45, 1),
      rot(base0, 2),
      rot(base45, 2),
      rot(base0, 3),
      rot(base45, 3),
    ];
  }

  const LEAF_SPRITES = [
    // Tier 0: tiny 3x3 solid pixel bud
    build8DirSprite(
      ['.#.', '###', '.#.'], 0, 1,
      ['#..', '###', '.##'], 0, 0
    ),
    // Tier 1: small 3-lobed bud (5x5)
    build8DirSprite(
      ['..#..', '.##..', '#####', '.##..', '..#..'], 0, 2,
      ['#....', '.###.', '.##..', '.#.#.', '.....'], 0, 0
    ),
    // Tier 2: medium 5-lobed Momiji (7x7)
    build8DirSprite(
      ['..#....', '..#..#.', '.####..', '#######', '.####..', '..#..#.', '..#....'], 0, 3,
      ['#..#...', '.##....', '.#####.', '#.##...', '..#.#..', '..#..#.', '.......'], 0, 0
    ),
    // Tier 3: large 5-lobed Momiji (9x9)
    build8DirSprite(
      ['...#.....', '...#..#..', '..##.##..', '..#####..', '#########', '..#####..', '..##.##..', '...#..#..', '...#.....'], 0, 4,
      ['#...#....', '.###.....', '.######..', '.####....', '#.##.##..', '..#.##...', '..#...#..', '.......#.', '.........'], 0, 0
    ),
    // Tier 4: edge-on foreshortened tumbling leaf
    build8DirSprite(
      ['..###..', '#######', '..###..'], 3, 1,
      ['##...', '.###.', '.###.', '..###', '...##'], 2, 2
    ),
  ];

  function buildPlant(W, H) {
    const rand = mulberry32(seed);
    const rr = (min, max) => min + rand() * (max - min);
    const curProgress = clamp01(elapsedMs / duration);

    const branches = [];
    const sheddableLeaves = [];
    const canopyLeaves = [];

    const rootW = Math.min(W, SIDEBAR_W);
    const x0 = rootW * rr(0.32, 0.64);
    const lean = x0 < rootW * 0.5 ? 1 : -1;
    const y0 = H + 2;
    const baseRadius = rr(4.4, 5.4);
    const trunkPhase = rand() * Math.PI * 2;

    // 1. Hierarchical Main Trunk (depth 0): elongates over 0.001..0.72 while flexing gracefully
    const trunkSegs = 10;
    const trunkCurvatures = [];
    const inflect1 = rr(-0.08, -0.04) * lean;
    const inflect2 = rr(0.06, 0.11) * lean;
    for (let i = 0; i < trunkSegs; i++) {
      const u = i / trunkSegs;
      const baseTurn = u < 0.38 ? inflect1 : u < 0.78 ? inflect2 : -inflect2 * 0.45;
      trunkCurvatures.push(baseTurn + rr(-0.03, 0.03));
    }

    const trunk = {
      id: 0,
      depth: 0,
      plane: 1,
      parent: null,
      isTrunk: true,
      isRoot: false,
      rootX: x0,
      rootY: y0,
      baseAngleAbs: -Math.PI * 0.5 + lean * rr(0.06, 0.14),
      youngAngleBias: -lean * 0.10,
      segCount: trunkSegs,
      segCurvatures: trunkCurvatures,
      targetLen: H * rr(0.64, 0.72),
      rStartMature: baseRadius,
      rEndMature: 0.65,
      rInitFloor: 0.95,
      flare: 0.50,
      tStart: 0.001,
      tEnd: 0.72,
      flex: 0.22,
      phase: trunkPhase,
      alpha: 0.96,
      worldPts: [],
      liveGrowP: 0,
      leaves: [],
    };
    branches.push(trunk);

    // Flared nebari buttress roots along bottom edge (emerge gradually as trunk thickens)
    const rootDefs = [
      { spread: -rr(18, 30), liftFrac: 0.055, plane: 1, r: baseRadius * rr(0.42, 0.56) },
      { spread: -rr(8, 15), liftFrac: 0.036, plane: 0, r: baseRadius * rr(0.32, 0.42) },
      { spread: rr(9, 16), liftFrac: 0.038, plane: 0, r: baseRadius * rr(0.32, 0.44) },
      { spread: rr(19, 32), liftFrac: 0.058, plane: 1, r: baseRadius * rr(0.44, 0.58) },
    ];
    for (const rd of rootDefs) {
      const side = Math.sign(rd.spread);
      const rSegs = 5;
      const rCurv = [];
      for (let i = 0; i < rSegs; i++) rCurv.push(side * rr(-0.08, -0.03));
      branches.push({
        id: branches.length,
        depth: 0,
        plane: rd.plane,
        parent: null,
        isTrunk: false,
        isRoot: true,
        rootX: x0 + side * baseRadius * 0.3,
        rootY: y0 - H * rd.liftFrac,
        baseAngleAbs: side > 0 ? rr(0.35, 0.55) : Math.PI - rr(0.35, 0.55),
        youngAngleBias: 0,
        segCount: rSegs,
        segCurvatures: rCurv,
        targetLen: Math.abs(rd.spread) * 1.15,
        rStartMature: rd.r,
        rEndMature: 0.34,
        rInitFloor: 0.24,
        flare: 0,
        tStart: 0.12,
        tEnd: 0.85,
        flex: 0,
        phase: trunkPhase,
        alpha: rd.plane === 0 ? 0.52 : 0.92,
        worldPts: [],
        liveGrowP: 0,
        leaves: [],
      });
    }

    function branchCurve(segCount, horizDir, gravSag, tipLift, randAmp) {
      const c = [];
      for (let i = 0; i < segCount; i++) {
        const u = i / segCount;
        // Heavy inner droop under gravity, subtle upward phototropic curl toward tip
        const curve = u < 0.58 ? gravSag * horizDir : -tipLift * horizDir;
        c.push(curve + rr(-randAmp, randAmp));
      }
      return c;
    }

    // Helper: attach permanent or shedding leaves directly to segment vertices of a branch
    function attachLeavesToBranch(br, count, uMin, uMax, sizeMin, sizeMax, earlyRange, shedSpan, opts) {
      const petMin = opts && opts.petioleMin !== undefined ? opts.petioleMin : 0;
      const petMax = opts && opts.petioleMax !== undefined ? opts.petioleMax : 0.9;
      const tangSpread = opts && opts.tangSpread ? opts.tangSpread : 0;
      const mixedTone = !!(opts && opts.mixedTone);

      for (let k = 0; k < count; k++) {
        const frac = count === 1 ? 0.5 : k / (count - 1);
        const u = clamp01(lerp(uMin, uMax, frac) + rr(-0.04, 0.04));
        const side = k % 2 === 0 ? 1 : -1;
        const t0 = earlyRange
          ? clamp01(lerp(earlyRange[0], earlyRange[1], frac))
          : clamp01(lerp(br.tStart, br.tEnd, u * 0.85));
        const t1 = Math.min(0.995, t0 + rr(0.035, 0.065));
        const isShedder = !!shedSpan;
        const shedAt = isShedder ? clamp01(t0 + rr(shedSpan[0], shedSpan[1])) : 2;
        let leafTone = br.plane === 0 ? 152 : br.plane === 1 ? 224 : 255;
        if (mixedTone) {
          const roll = rand();
          leafTone = br.plane === 0
            ? (roll < 0.72 ? 152 : 224)
            : br.plane === 1
              ? (roll < 0.28 ? 152 : roll < 0.72 ? 224 : 255)
              : (roll < 0.30 ? 152 : roll < 0.62 ? 224 : 255);
        }
        const lf = {
          branch: br,
          u,
          side,
          petiole: rr(petMin, petMax),
          tangOffset: tangSpread ? rr(-tangSpread, tangSpread) : 0,
          angleRel: side * rr(0.35, 0.98) + rr(-0.18, 0.18),
          size: rr(sizeMin, sizeMax),
          t0,
          t1,
          shedAt,
          shed: isShedder ? curProgress >= shedAt : false,
          regrowAt: 0,
          regrowDur: 8000,
          tone: leafTone,
          phase: rr(0, Math.PI * 2),
        };
        br.leaves.push(lf);
        if (isShedder) sheddableLeaves.push(lf);
        else canopyLeaves.push(lf);
      }
    }

    // 2. Depth 1 Primary Scaffold Boughs (6 alternating limbs + 3 crown forks along the trunk)
    const primarySpecs = [
      { attachU: 0.34 + rr(-0.02, 0.02), side: lean, len: H * rr(0.34, 0.44), plane: 2, tStart: 0.015, tEnd: 0.62 },
      { attachU: 0.46 + rr(-0.02, 0.02), side: -lean, len: H * rr(0.28, 0.37), plane: 0, tStart: 0.04, tEnd: 0.66 },
      { attachU: 0.59 + rr(-0.02, 0.02), side: lean, len: H * rr(0.25, 0.34), plane: 1, tStart: 0.14, tEnd: 0.72 },
      { attachU: 0.72 + rr(-0.02, 0.02), side: -lean, len: H * rr(0.23, 0.31), plane: 2, tStart: 0.22, tEnd: 0.78 },
      { attachU: 0.85 + rr(-0.02, 0.02), side: lean, len: H * rr(0.18, 0.25), plane: 0, tStart: 0.30, tEnd: 0.82 },
      { attachU: 0.94 + rr(-0.02, 0.02), side: -lean, len: H * rr(0.14, 0.20), plane: 1, tStart: 0.38, tEnd: 0.85 },
      // Triple crown dome forks at apex
      { attachU: 0.96, side: 0, len: H * rr(0.12, 0.16), plane: 1, tStart: 0.43, tEnd: 0.87, isCrown: true },
      { attachU: 0.99, side: -lean, len: H * rr(0.14, 0.19), plane: 1, tStart: 0.44, tEnd: 0.86, isCrown: true },
      { attachU: 0.99, side: lean, len: H * rr(0.15, 0.21), plane: 2, tStart: 0.45, tEnd: 0.88, isCrown: true },
    ];

    const primaryNodes = [];
    for (const sp of primarySpecs) {
      const parentR = lerp(trunk.rStartMature, trunk.rEndMature, Math.pow(sp.attachU, 0.85));
      const rStart = Math.max(1.1, parentR * (sp.isCrown ? 0.78 : rr(0.56, 0.70)));
      const segCount = sp.isCrown ? 6 : 7;
      // Mature angle fans out horizontally; starts tucked slightly upright when young!
      const relAng = sp.isCrown
        ? (sp.side === 0 ? rr(-0.14, 0.14) : sp.side * rr(0.22, 0.46))
        : sp.side * rr(0.68, 1.04);
      const youngBias = sp.side === 0 ? 0 : -sp.side * rr(0.32, 0.52);

      const node = {
        id: branches.length,
        depth: 1,
        plane: sp.plane,
        parent: trunk,
        attachU: sp.attachU,
        baseAngleRel: relAng,
        youngAngleBias: youngBias,
        segCount,
        segCurvatures: branchCurve(segCount, sp.side || lean, 0.032, 0.046, 0.035),
        targetLen: sp.len,
        rStartMature: rStart,
        rEndMature: Math.max(0.55, rStart * 0.34),
        rInitFloor: 0.42,
        flare: 0,
        tStart: sp.tStart,
        tEnd: sp.tEnd,
        flex: rr(0.45, 0.65),
        phase: rr(0, Math.PI * 2),
        alpha: sp.plane === 0 ? 0.48 : 0.92,
        worldPts: [],
        liveGrowP: 0,
        leaves: [],
      };
      branches.push(node);
      primaryNodes.push(node);
    }

    // 3. Depth 2 Secondary Limbs -> Depth 3 Fine Twigs -> Depth 4 Outer Shoots (organic horizontal branching)
    function spawnChildren(parent, maxDepth) {
      if (parent.depth >= maxDepth) return;
      const count =
        parent.depth === 1 ? (rand() < 0.65 ? 4 : 3)
        : parent.depth === 2 ? (rand() < 0.65 ? 4 : 3)
        : (rand() < 0.45 ? 2 : 1);

      for (let c = 0; c < count; c++) {
        const isTip = c === count - 1;
        const attachU = isTip ? rr(0.86, 0.98) : lerp(0.26, 0.78, c / Math.max(1, count - 1)) + rr(-0.04, 0.04);
        const side = (c % 2 === 0 ? 1 : -1) * (rand() < 0.85 ? 1 : -1);
        const relAng = side * rr(0.30, 0.64);
        const youngBias = -side * rr(0.18, 0.34);

        const segCount = parent.depth === 1 ? 5 : parent.depth === 2 ? 4 : 3;
        const lenScale = parent.depth === 1 ? rr(0.44, 0.64) : parent.depth === 2 ? rr(0.48, 0.70) : rr(0.55, 0.78);
        const len = Math.max(14, parent.targetLen * lenScale);
        const rStart = Math.max(parent.depth === 1 ? 0.65 : 0.45, lerp(parent.rStartMature, parent.rEndMature, attachU) * rr(0.62, 0.76));
        const rEnd = Math.max(0.38, rStart * 0.55);

        const tStart = clamp01(lerp(parent.tStart, parent.tEnd, attachU * 0.72) + 0.02);
        const dur = rr(0.22, 0.34);
        const tEnd = Math.min(0.95, Math.max(tStart + 0.14, tStart + dur));
        const plane = parent.plane === 0 ? 0 : rand() < 0.42 ? 2 : parent.plane;

        const child = {
          id: branches.length,
          depth: parent.depth + 1,
          plane,
          parent,
          attachU: clamp01(attachU),
          baseAngleAbs: 0,
          baseAngleRel: relAng,
          youngAngleBias: youngBias,
          segCount,
          segCurvatures: branchCurve(segCount, side, 0.022, 0.036, 0.03),
          targetLen: len,
          rStartMature: rStart,
          rEndMature: rEnd,
          rInitFloor: 0.22,
          flare: 0,
          tStart,
          tEnd,
          flex: Math.min(1.15, parent.flex + rr(0.14, 0.25)),
          phase: parent.phase + rr(-0.4, 0.4),
          alpha: plane === 0 ? 0.42 : plane === 2 ? 0.84 : 0.88,
          worldPts: [],
          liveGrowP: 0,
          leaves: [],
        };
        branches.push(child);

        if (child.depth < maxDepth) {
          spawnChildren(child, maxDepth);
        }

        // Attach permanent 5-lobed Momiji pixel leaves directly onto twigs (depths 2, 3)
        if (child.depth >= 2 && canopyLeaves.length < 1550) {
          const leafCount = child.depth === 3 ? Math.floor(rr(6, 9)) : Math.floor(rr(4, 6));
          attachLeavesToBranch(
            child,
            leafCount,
            0.18,
            1.0,
            8.6,
            13.8,
            null,
            null
          );

          // Wave 2 late-stage bushy foliage pads unfurling cleanly into rich canopy clusters
          if (canopyLeaves.length < 1550) {
            const bloomCount = child.depth === 3 ? Math.floor(rr(5, 8)) : Math.floor(rr(3, 6));
            const bloomU = child.depth === 3 ? 0.26 : 0.34;
            const bloomStart = child.depth === 3
              ? Math.max(0.56, child.tStart + 0.14)
              : Math.max(0.60, child.tStart + 0.20);
            const bloomEnd = child.depth === 3 ? 0.94 : 0.95;
            attachLeavesToBranch(
              child,
              bloomCount,
              bloomU,
              1.0,
              9.2,
              14.4,
              [bloomStart, bloomEnd],
              null,
              { petioleMin: 0.9, petioleMax: 4.0, tangSpread: 3.4, mixedTone: true }
            );
          }
        }
      }
    }

    for (const p of primaryNodes) {
      spawnChildren(p, 3);
      if (canopyLeaves.length < 1550) {
        attachLeavesToBranch(
          p,
          Math.floor(rr(3, 6)),
          0.62,
          1.0,
          9.2,
          14.2,
          [0.62, 0.96],
          null,
          { petioleMin: 0.9, petioleMax: 3.8, tangSpread: 3.2, mixedTone: true }
        );
      }
    }

    // 4. Early seedling & sapling leaves directly along trunk & first primary shoots (shed cleanly as wood ages)
    // Unfurl from ~2s on trunk so the tiny curved seedling immediately carries real leaves without a separate sticker look
    attachLeavesToBranch(trunk, 14, 0.28, 1.0, 9.0, 12.6, [0.006, 0.22], [0.22, 0.40]);
    for (let i = 0; i < Math.min(4, primaryNodes.length); i++) {
      attachLeavesToBranch(primaryNodes[i], 5, 0.25, 0.96, 8.2, 11.4, null, [0.24, 0.42]);
    }

    // 5. Layer short, dense tufts and tall reeds around the trunk.
    const grassBlades = [];
    const grassLeft = x0 - 174;
    const grassRight = x0 + 174;
    const tuftSpots = [
      { cx: Math.max(14, x0 - rr(14, 30)), count: 14, minH: 34, maxH: 92 },
      { cx: Math.min(rootW - 14, x0 + rr(14, 30)), count: 14, minH: 34, maxH: 92 },
      { cx: x0 + rr(-7, 7), count: 10, minH: 24, maxH: 58 },
    ];
    const extraTufts = Math.floor(rr(12, 15));
    for (let i = 0; i < extraTufts; i++) {
      tuftSpots.push({
        cx: lerp(grassLeft + 9, grassRight - 9, (i + 0.5) / extraTufts) + rr(-10, 10),
        count: Math.floor(rr(13, 19)),
        minH: 20,
        maxH: 64,
      });
    }
    for (const tf of tuftSpots) {
      for (let j = 0; j < tf.count; j++) {
        const offset = rr(-9, 9);
        const bx = Math.max(grassLeft, Math.min(grassRight, tf.cx + offset));
        const isReed = rand() < 0.16;
        const h = isReed ? rr(80, 142) : rr(tf.minH, tf.maxH);
        const gPlane = rand() < 0.45 ? 0 : 2;
        const gt0 = rr(0.01, 0.46);
        grassBlades.push({
          x: bx,
          y: H + 2,
          h,
          rBase: rr(0.60, 1.15),
          leanRad: (offset / 12) * 0.28 + rr(-0.24, 0.24),
          bend: rr(-0.34, 0.34),
          plane: gPlane,
          alpha: gPlane === 0 ? rr(0.30, 0.46) : rr(0.50, 0.76),
          phase: rr(0, Math.PI * 2),
          t0: gt0,
          t1: Math.min(0.95, gt0 + rr(0.18, 0.36)),
        });
      }
    }
    for (let j = 0; j < 16; j++) {
      const earlyCompanion = j < 6;
      const bx = earlyCompanion
        ? Math.max(6, Math.min(rootW - 6, x0 + rr(-24, 24)))
        : rr(6, rootW - 6);
      const gPlane = earlyCompanion ? 2 : rand() < 0.5 ? 0 : 2;
      const gt0 = earlyCompanion ? rr(0.002, 0.016) : rr(0.05, 0.52);
      const gt1 = earlyCompanion ? gt0 + rr(0.04, 0.08) : Math.min(0.96, gt0 + rr(0.18, 0.34));
      grassBlades.push({
        x: bx,
        y: H + 2,
        h: earlyCompanion ? rr(22, 46) : rr(18, 48),
        rBase: earlyCompanion ? rr(0.70, 1.10) : rr(0.60, 0.95),
        leanRad: rr(-0.25, 0.25),
        bend: rr(-0.24, 0.24),
        plane: gPlane,
        alpha: gPlane === 0 ? rr(0.30, 0.44) : rr(0.56, 0.78),
        phase: rr(0, Math.PI * 2),
        t0: gt0,
        t1: gt1,
      });
    }

    // Prune the upright tip after generation so the seeded canopy keeps its shape.
    const upperRightLimb = primaryNodes[3];
    const pruned = new Set();
    for (const branch of branches) {
      if ((branch.parent === upperRightLimb && branch.attachU >= 0.86) || pruned.has(branch.parent)) {
        pruned.add(branch);
      }
    }
    const remainingBranches = branches.filter(branch => !pruned.has(branch));

    // Group geometry by depth plane (0 -> 1 -> 2) for atmospheric 3-plane rendering
    const planes = [
      { branches: [], grass: [] },
      { branches: [], grass: [] },
      { branches: [], grass: [] },
    ];
    // Branches already in topological depth order (0 -> 4); group by render plane while preserving order
    for (const b of remainingBranches) planes[b.plane].branches.push(b);
    for (const g of grassBlades) planes[g.plane].grass.push(g);

    return {
      branches: remainingBranches,
      planes,
      sheddableLeaves,
      canopyLeaves: canopyLeaves.filter(leaf => !pruned.has(leaf.branch)),
    };
  }

  function resize() {
    const rect = canvas.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const grassWidth = Math.ceil(grassCanvas.clientWidth / PIXEL_SIZE);
    const grassHeight = Math.ceil(grassCanvas.clientHeight / PIXEL_SIZE);
    if (!blades.length || grassCanvas.width !== grassWidth || grassCanvas.height !== grassHeight) {
      grassCanvas.width = grassWidth;
      grassCanvas.height = grassHeight;
      const rand = mulberry32(seed + 1);
      blades.length = 0;
      if (!grassCtx || !grassWidth || !grassHeight) return;
      grassImage = grassCtx.createImageData(grassWidth, grassHeight);

      // Short overlapping blades close gaps between the taller, fanning tufts.
      for (let x = -4; x < grassWidth + 4; x++) {
        blades.push({
          x, height: 5 + Math.floor(rand() * 7),
          lean: rand() * 3 - 1.5, phase: x * 0.07,
        });
      }
      for (let center = -10; center < grassWidth + 10; center += 5 + Math.floor(rand() * 5)) {
        const peak = 14 + rand() * 10;
        const phase = center * 0.06 + rand();
        const count = 7 + Math.floor(rand() * 5);
        for (let i = 0; i < count; i++) {
          const spread = rand() * 2 - 1;
          blades.push({
            x: Math.round(center + spread * 4),
            height: Math.round(peak * (0.55 + rand() * 0.45) - 3 * Math.abs(spread)),
            lean: spread * 3.5 + rand() - 0.5,
            phase: phase + rand() * 0.65,
          });
        }
      }
    }
    const w = ART_WIDTH;
    const scale = rect.width / (ART_WIDTH + LEFT_MARGIN);
    const h = Math.round(rect.height / scale);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cw = Math.round(rect.width * dpr);
    const ch = Math.round(rect.height * dpr);
    const gw = Math.ceil((ART_WIDTH + LEFT_MARGIN) / PIXEL_SIZE);
    const gh = Math.ceil(h / PIXEL_SIZE);
    if (w !== width || h !== height || gw !== gridW || gh !== gridH || cw !== canvas.width || ch !== canvas.height) {
      width = w;
      height = h;
      canvas.width = cw;
      canvas.height = ch;
      gridW = gw;
      gridH = gh;
      toneBuf = new Uint8Array(gridW * gridH);
      pixelCanvas.width = gridW;
      pixelCanvas.height = gridH;
      pixelImg = pixelCtx.createImageData(gridW, gridH);
      plant = buildPlant(width, height);
    }
    draw(performance.now());
  }

  function ambientWind(timeSec) {
    return Math.sin(timeSec * 0.55) * 0.35 + Math.sin(timeSec * 0.23 + 1.4) * 0.22;
  }

  function gustStrengthAt(x) {
    if (!gustActive || !width) return 0;
    const p = clamp01(gustAge / gustDur);
    const gustCenter = lerp(-56, width + 56, p);
    const dx = x - gustCenter;
    const envelope = Math.sin(p * Math.PI);
    return Math.exp(-(dx * dx) / (2 * 64 * 64)) * envelope * gustAmp;
  }

  function leafWorldPos(lf) {
    const pts = lf.branch.worldPts;
    if (!pts.length) return null;
    const idxF = lf.u * (pts.length - 1);
    const i0 = Math.floor(idxF);
    const i1 = Math.min(pts.length - 1, i0 + 1);
    const frac = idxF - i0;
    const x = lerp(pts[i0].x, pts[i1].x, frac);
    const y = lerp(pts[i0].y, pts[i1].y, frac);
    const ang = lerp(pts[i0].ang, pts[i1].ang, frac);
    const normAng = ang + lf.side * Math.PI * 0.5;
    const tang = lf.tangOffset || 0;
    return {
      x: x + Math.cos(normAng) * lf.petiole + Math.cos(ang) * tang,
      y: y + Math.sin(normAng) * lf.petiole + Math.sin(ang) * tang,
      angle: ang + lf.angleRel,
    };
  }

  function solveKinematics(progress, timeSec) {
    if (!plant) return;
    const amb = reducedMQ.matches ? 0 : ambientWind(timeSec);

    for (let bi = 0; bi < plant.branches.length; bi++) {
      const b = plant.branches[bi];
      if (progress <= b.tStart) {
        b.liveGrowP = 0;
        b.worldPts.length = 0;
        continue;
      }

      const rawU = clamp01((progress - b.tStart) / Math.max(0.01, b.tEnd - b.tStart));
      const growP = b.isTrunk
        ? 0.14 * easeOutCubic(Math.min(1, rawU / 0.04)) + 0.86 * Math.pow(rawU, 0.88)
        : easeOutCubic(rawU);
      const thickP = easeOutCubic(clamp01((progress - b.tStart) / Math.max(0.08, 0.96 - b.tStart)));

      b.liveGrowP = growP;
      const curTotalLen = b.targetLen * growP;
      if (curTotalLen < 0.8) {
        b.worldPts.length = 0;
        continue;
      }

      let sx, sy, ang;
      if (!b.parent) {
        sx = b.rootX;
        sy = b.rootY;
        ang = b.baseAngleAbs + b.youngAngleBias * (1 - growP);
      } else {
        const pPts = b.parent.worldPts;
        if (!pPts.length) {
          b.liveGrowP = 0;
          b.worldPts.length = 0;
          continue;
        }
        const idxF = b.attachU * (pPts.length - 1);
        const i0 = Math.floor(idxF);
        const i1 = Math.min(pPts.length - 1, i0 + 1);
        const frac = idxF - i0;
        sx = lerp(pPts[i0].x, pPts[i1].x, frac);
        sy = lerp(pPts[i0].y, pPts[i1].y, frac);
        const pAng = lerp(pPts[i0].ang, pPts[i1].ang, frac);
        ang = pAng + b.baseAngleRel + b.youngAngleBias * (1 - growP);
      }

      const segLen = curTotalLen / b.segCount;
      const pts = b.worldPts;
      pts.length = 0;

      const r0 = lerp(b.rInitFloor, b.rStartMature, thickP) + (b.flare ? b.flare * b.rStartMature * thickP : 0);
      pts.push({ x: sx, y: sy, r: r0, ang });

      let x = sx;
      let y = sy;
      // Angular wind bending increases progressively along segments (anchored at 0)
      const gustAtRoot = reducedMQ.matches || !b.flex ? 0 : gustStrengthAt(sx);
      const windBendStep = reducedMQ.matches || !b.flex
        ? 0
        : (amb * 0.032 + Math.sin(timeSec * 0.8 + b.phase) * 0.012 + gustAtRoot * (0.085 + Math.sin(timeSec * 2.5 + b.phase) * 0.02)) * b.flex / b.segCount;

      for (let i = 1; i <= b.segCount; i++) {
        const u = i / b.segCount;
        // Branch curvature scales gently as it lengthens and opens under weight
        ang += b.segCurvatures[i - 1] * (0.35 + 0.65 * growP) + windBendStep * (0.5 + u);
        x += Math.cos(ang) * segLen;
        y += Math.sin(ang) * segLen;

        const rMatureAt = lerp(b.rStartMature, b.rEndMature, Math.pow(u, 0.85)) +
          (b.flare ? Math.exp(-u * 5.2) * b.flare * b.rStartMature : 0);
        const rInitAt = Math.max(b.rInitFloor * (1 - 0.55 * u), rMatureAt * 0.28);
        const r = lerp(rInitAt, rMatureAt, thickP);
        pts.push({ x, y, r, ang });
      }
    }
  }

  const toGridX = (x) => (x + LEFT_MARGIN) / PIXEL_SIZE;
  const toGridY = (y) => gridH - (height - y) / PIXEL_SIZE;

  function setTone(gx, gy, tone) {
    if (gx < 0 || gx >= gridW || gy < 0 || gy >= gridH) return;
    const idx = gy * gridW + gx;
    if (tone > toneBuf[idx]) toneBuf[idx] = tone;
  }

  function drawPixelLine(x0, y0, x1, y1, tone) {
    let ix0 = Math.round(x0);
    let iy0 = Math.round(y0);
    const ix1 = Math.round(x1);
    const iy1 = Math.round(y1);
    const dx = Math.abs(ix1 - ix0);
    const dy = -Math.abs(iy1 - iy0);
    const sx = ix0 < ix1 ? 1 : -1;
    const sy = iy0 < iy1 ? 1 : -1;
    let err = dx + dy;
    while (true) {
      setTone(ix0, iy0, tone);
      if (ix0 === ix1 && iy0 === iy1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; ix0 += sx; }
      if (e2 <= dx) { err += dx; iy0 += sy; }
    }
  }

  function drawPixelDisk(cx, cy, r, tone) {
    const icx = Math.round(cx);
    const icy = Math.round(cy);
    if (r < 0.65) {
      setTone(icx, icy, tone);
      return;
    }
    const ri = Math.ceil(r);
    const r2 = r * r;
    for (let dy = -ri; dy <= ri; dy++) {
      for (let dx = -ri; dx <= ri; dx++) {
        if (dx * dx + dy * dy <= r2) setTone(icx + dx, icy + dy, tone);
      }
    }
  }

  function drawSolvedBranch(b) {
    const coords = b.worldPts;
    if (coords.length < 2) return;
    const tone = 255;

    for (let i = 0; i < coords.length - 1; i++) {
      const a = coords[i];
      const c = coords[i + 1];
      const gx0 = toGridX(a.x);
      const gy0 = toGridY(a.y);
      const gr0 = a.r / PIXEL_SIZE;
      const gx1 = toGridX(c.x);
      const gy1 = toGridY(c.y);
      const gr1 = c.r / PIXEL_SIZE;

      drawPixelLine(gx0, gy0, gx1, gy1, tone);
      if (Math.max(gr0, gr1) >= 0.72) {
        const dist = Math.hypot(gx1 - gx0, gy1 - gy0);
        const steps = Math.max(1, Math.ceil(dist * 1.5));
        for (let s = 0; s <= steps; s++) {
          const u = s / steps;
          drawPixelDisk(lerp(gx0, gx1, u), lerp(gy0, gy1, u), lerp(gr0, gr1, u), tone);
        }
      }
    }
  }

  function drawPixelLeaf(x, y, angle, tier, tone) {
    if (tone <= 0) return;
    const dir = ((Math.round(angle / (Math.PI / 4)) % 8) + 8) % 8;
    const sprite = LEAF_SPRITES[tier][dir];
    const gx = Math.round(toGridX(x));
    const gy = Math.round(toGridY(y));
    for (let i = 0; i < sprite.length; i++) {
      const p = sprite[i];
      setTone(gx + p[0], gy + p[1], tone);
    }
  }

  function spawnFallingLeaf(now) {
    if (!plant || fallingLeaves.length >= 16) return;
    const progress = clamp01(elapsedMs / duration);
    const eligible = [];
    for (let i = 0; i < plant.canopyLeaves.length; i++) {
      const lf = plant.canopyLeaves[i];
      if (lf.branch.plane >= 1 && lf.branch.worldPts.length >= 2 && progress >= lf.t1 && lf.regrowAt <= now) {
        const pos = leafWorldPos(lf);
        if (pos && pos.x >= -10 && pos.x <= width + 10) eligible.push({ lf, pos });
      }
    }
    if (!eligible.length) return;

    let item = eligible[Math.floor(Math.random() * eligible.length)];
    if (gustActive) {
      const gustP = clamp01(gustAge / gustDur);
      const gx = lerp(-56, width + 56, gustP);
      for (let t = 0; t < 5; t++) {
        const cand = eligible[Math.floor(Math.random() * eligible.length)];
        if (Math.abs(cand.pos.x - gx) < 65) { item = cand; break; }
      }
    }

    const { lf, pos } = item;
    const regrowMs = (18000 + Math.random() * 12000) * Math.max(0.18, speedScale);
    lf.regrowAt = now + regrowMs;
    lf.regrowDur = regrowMs * 0.35;

    fallingLeaves.push({
      x: pos.x,
      y: pos.y,
      size: Math.max(8.5, lf.size),
      angle: pos.angle,
      tone: Math.min(255, lf.tone + 24),
      vy: 12 + Math.random() * 8,
      vxBase: (Math.random() - 0.35) * 9,
      glideAmp: 13 + Math.random() * 15,
      glideFreq: 0.75 + Math.random() * 0.55,
      phase: Math.random() * Math.PI * 2,
      bankRate: 1.4 + Math.random() * 1.1,
      age: 0,
    });
  }

  function stepSimulation(dtMs, now) {
    if (elapsedMs < duration) {
      elapsedMs = Math.min(duration, elapsedMs + dtMs);
    }

    if (colorElapsed < COLOR_DURATION) {
      colorElapsed = Math.min(COLOR_DURATION, colorElapsed + dtMs);
      const u = easeOutCubic(colorElapsed / COLOR_DURATION);
      colorCurrent = [
        Math.round(lerp(colorFrom[0], colorTo[0], u)),
        Math.round(lerp(colorFrom[1], colorTo[1], u)),
        Math.round(lerp(colorFrom[2], colorTo[2], u)),
      ];
    }

    const dtSec = dtMs * 0.001;
    const progress = clamp01(elapsedMs / duration);
    const timeSec = now * 0.001;

    if (progress > 0.25) {
      if (gustActive) {
        gustAge += dtSec;
        if (gustAge >= gustDur) {
          gustActive = false;
          scheduleNextGust();
        }
      } else {
        nextGustInMs -= dtMs;
        if (nextGustInMs <= 0) {
          gustActive = true;
          gustAge = 0;
          gustDur = 3.6 + Math.random() * 1.8;
          gustAmp = 0.9 + Math.random() * 0.6;
        }
      }
    }

    solveKinematics(progress, timeSec);

    // Natural abscission: older trunk & inner sapling leaves shed cleanly into falling leaves
    if (plant) {
      for (let i = 0; i < plant.sheddableLeaves.length; i++) {
        const jl = plant.sheddableLeaves[i];
        if (!jl.shed && progress >= jl.shedAt) {
          jl.shed = true;
          if (!reducedMQ.matches && fallingLeaves.length < 16 && jl.branch.worldPts.length >= 2) {
            const pos = leafWorldPos(jl);
            if (pos) {
              fallingLeaves.push({
                x: pos.x,
                y: pos.y,
                size: jl.size,
                angle: pos.angle,
                tone: jl.tone,
                vy: 11 + Math.random() * 7,
                vxBase: (Math.random() - 0.4) * 7,
                glideAmp: 10 + Math.random() * 12,
                glideFreq: 0.75 + Math.random() * 0.5,
                phase: Math.random() * Math.PI * 2,
                bankRate: 1.4 + Math.random() * 1.0,
                age: 0,
              });
            }
          }
        }
      }
    }

    if (progress > 0.34) {
      nextDropInMs -= dtMs * (gustActive ? 2.4 : 1);
      if (nextDropInMs <= 0) {
        spawnFallingLeaf(now);
        scheduleNextDrop();
      }
    }

    for (let i = fallingLeaves.length - 1; i >= 0; i--) {
      const f = fallingLeaves[i];
      f.age += dtSec;
      const bank = Math.sin(f.age * f.glideFreq + f.phase);
      const gust = gustStrengthAt(f.x);
      const vx = f.vxBase + bank * f.glideAmp + gust * 18;
      f.x += vx * dtSec;
      f.y += (f.vy + Math.cos(f.age * f.glideFreq * 2 + f.phase) * 2.5) * dtSec;
      f.angle += (bank * 0.55 + gust * 0.45) * dtSec;
      if (f.y > height - 4 || f.x < -60 || f.x > width + 60) {
        fallingLeaves.splice(i, 1);
      }
    }
  }

  function grassWind(x, bladeHeight, phase, timeSec) {
    if (reducedMQ.matches) return 0;
    const calm = ambientWind(timeSec) * 3.8 + Math.sin(timeSec * 0.95 + phase) * 1.1;
    const gust = gustStrengthAt(x);
    return calm + gust * (9.5 + 8.5 * Math.min(1.6, bladeHeight / 64) + Math.sin(timeSec * 4.2 + phase) * 1.8);
  }

  function drawGrassBorder(timeSec) {
    if (!grassImage) return;
    const { data, width: cols, height: rows } = grassImage;
    data.fill(0);
    const [r, g, b] = colorCurrent;
    for (const blade of blades) {
      const windX = width * blade.x / cols;
      const wind = grassWind(windX, blade.height * PIXEL_SIZE, blade.phase, timeSec);
      const sway = wind * blade.height / (rows * PIXEL_SIZE);
      for (let y = 0; y < blade.height; y++) {
        const u = y / (blade.height - 1);
        const x = blade.x + Math.round(blade.lean * u + sway * u * u);
        if (x < 0 || x >= cols) continue;
        const offset = ((rows - 1 - y) * cols + x) * 4;
        data[offset] = r;
        data[offset + 1] = g;
        data[offset + 2] = b;
        data[offset + 3] = 255;
      }
    }
    grassCtx.putImageData(grassImage, 0, 0);
  }

  function drawGrassBlade(g, growthP, timeSec) {
    const curH = g.h * growthP * 0.32;
    if (curH < 1.2) return;
    const steps = 6;
    const sway = grassWind(g.x, curH, g.phase, timeSec);
    const gPts = [];
    for (let i = 0; i <= steps; i++) {
      const u = i / steps;
      const baseAng = -Math.PI * 0.5 + g.leanRad + g.bend * u;
      const rawX = g.x + Math.cos(baseAng) * curH * u * 0.35 + g.leanRad * curH * u * 0.55;
      const rawY = g.y - curH * u;
      const windDx = sway * u * u;
      const dipY = 0.22 * windDx * windDx / Math.max(8, curH);
      gPts.push({
        x: Math.round(toGridX(rawX + windDx)),
        y: Math.round(toGridY(rawY + dipY)),
      });
    }

    const tone = 255;

    for (let i = 0; i < steps; i++) {
      drawPixelLine(gPts[i].x, gPts[i].y, gPts[i + 1].x, gPts[i + 1].y, tone);
    }
    if (g.rBase > 0.72 && curH > 16) {
      drawPixelLine(gPts[0].x + 1, gPts[0].y, gPts[2].x + 1, gPts[2].y, tone);
    }
  }

  function flush1Bit(rgb) {
    const data = pixelImg.data;
    const r = rgb[0];
    const g = rgb[1];
    const b = rgb[2];
    for (let y = 0; y < gridH; y++) {
      const rowOff = y * gridW;
      const by = (y & 3) << 2;
      for (let x = 0; x < gridW; x++) {
        const t = toneBuf[rowOff + x];
        const p = (rowOff + x) << 2;
        if (t >= 255 || (t > 0 && t > BAYER4[by | (x & 3)])) {
          data[p] = r;
          data[p + 1] = g;
          data[p + 2] = b;
          data[p + 3] = 255;
        } else {
          data[p] = 0;
          data[p + 1] = 0;
          data[p + 2] = 0;
          data[p + 3] = 0;
        }
      }
    }
    pixelCtx.putImageData(pixelImg, 0, 0);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      pixelCanvas,
      0, 0, gridW, gridH,
      0, 0, canvas.width, canvas.height
    );
  }

  function draw(now) {
    if (!plant || !width || !height || !toneBuf || !pixelImg) return;
    toneBuf.fill(0);

    const progress = clamp01(elapsedMs / duration);
    const timeSec = now * 0.001;

    if (!plant.branches[0].worldPts.length && progress > 0) {
      solveKinematics(progress, timeSec);
    }

    for (let p = 0; p < 3; p++) {
      const layer = plant.planes[p];
      if (p === 0) {
        for (let i = 0; i < layer.grass.length; i++) {
          const g = layer.grass[i];
          if (progress <= g.t0) continue;
          const gp = easeOutCubic(clamp01((progress - g.t0) / Math.max(0.001, g.t1 - g.t0)));
          drawGrassBlade(g, gp, timeSec);
        }
      }

      for (let i = 0; i < layer.branches.length; i++) {
        drawSolvedBranch(layer.branches[i]);
      }

      for (let i = 0; i < layer.branches.length; i++) {
        const b = layer.branches[i];
        if (!b.worldPts.length) continue;
        for (let k = 0; k < b.leaves.length; k++) {
          const lf = b.leaves[k];
          if (lf.shed || progress <= lf.t0) continue;
          let scale = easeOutCubic(clamp01((progress - lf.t0) / Math.max(0.001, lf.t1 - lf.t0)));
          if (lf.regrowAt > now) {
            const remaining = lf.regrowAt - now;
            const regrowSpan = lf.regrowDur || 8000;
            if (remaining > regrowSpan) continue;
            scale *= easeOutCubic(1 - remaining / regrowSpan);
          }
          if (scale <= 0.02) continue;

          const pos = leafWorldPos(lf);
          if (!pos) continue;
          // Leaves gently open outward as they unfurl (swaying with parent branch without 45-deg twitch)
          const unfoldAng = (1 - scale) * lf.side * 0.35;
          const tier = scale < 0.26 ? 0 : scale < 0.54 ? 1 : scale < 0.82 ? 2 : (lf.size < 10.8 ? 2 : 3);
          drawPixelLeaf(
            pos.x,
            pos.y,
            pos.angle - unfoldAng,
            tier,
            lf.tone
          );
        }
      }

      if (p === 2) {
        for (let i = 0; i < layer.grass.length; i++) {
          const g = layer.grass[i];
          if (progress <= g.t0) continue;
          const gp = easeOutCubic(clamp01((progress - g.t0) / Math.max(0.001, g.t1 - g.t0)));
          drawGrassBlade(g, gp, timeSec);
        }
      }
    }

    for (let i = 0; i < fallingLeaves.length; i++) {
      const f = fallingLeaves[i];
      const fadeIn = Math.min(1, f.age * 3);
      const fadeOut = clamp01((height - 6 - f.y) / 40);
      const foreshorten = 0.45 + 0.55 * Math.abs(Math.cos(f.age * f.bankRate + f.phase));
      drawPixelLeaf(
        f.x,
        f.y,
        f.angle,
        foreshorten < 0.52 ? 4 : 2,
        Math.round(f.tone * fadeIn * fadeOut)
      );
    }

    flush1Bit(colorCurrent);
    drawGrassBorder(timeSec);
  }

  function isPaused() {
    return (
      document.hidden ||
      reducedMQ.matches
    );
  }

  function frame(now) {
    rafId = 0;
    if (isPaused()) return;

    const dtMs = lastNow ? Math.min(100, now - lastNow) : 16;
    lastNow = now;
    stepSimulation(dtMs, now);
    draw(now);

    rafId = requestAnimationFrame(frame);
  }

  function syncLoop() {
    if (reducedMQ.matches) {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      elapsedMs = duration;
      if (plant) {
        for (const jl of plant.sheddableLeaves) jl.shed = true;
        solveKinematics(1, performance.now() * 0.001);
      }
      fallingLeaves.length = 0;
      gustActive = false;
      draw(performance.now());
      return;
    }
    if (isPaused()) {
      if (rafId) { cancelAnimationFrame(rafId); rafId = 0; }
      lastNow = 0;
      return;
    }
    if (!rafId) {
      lastNow = 0;
      rafId = requestAnimationFrame(frame);
    }
  }

  const sizeObserver = new ResizeObserver(resize);
  sizeObserver.observe(canvas);
  sizeObserver.observe(grassCanvas);
  const themeObserver = new MutationObserver(() => {
    const next = readTreeColor();
    if (next[0] === colorTo[0] && next[1] === colorTo[1] && next[2] === colorTo[2]) return;
    colorFrom = colorCurrent.slice();
    colorTo = next;
    colorElapsed = reducedMQ.matches ? COLOR_DURATION : 0;
    if (reducedMQ.matches) {
      colorCurrent = next;
      draw(performance.now());
    }
  });
  themeObserver.observe(root, { attributes: true, attributeFilter: ['class'] });

  document.addEventListener('visibilitychange', syncLoop);
  reducedMQ.addEventListener('change', syncLoop);

  resize();
  syncLoop();

  return () => {
    cancelAnimationFrame(rafId);
    sizeObserver.disconnect();
    themeObserver.disconnect();
    document.removeEventListener('visibilitychange', syncLoop);
    reducedMQ.removeEventListener('change', syncLoop);
  };
}

export default function PixelMaple() {
  const ref = useRef(null);
  const grassRef = useRef(null);
  useEffect(() => animateMaple(ref.current, grassRef.current), []);
  return (
    <>
      <canvas ref={grassRef} aria-hidden="true" className="pixel-grass" />
      <canvas ref={ref} aria-hidden="true" className="pixel-maple" />
    </>
  );
}
