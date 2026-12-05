(() => {
  'use strict';

  const source = window.handAnatomy;
  const vertices = new Float32Array(source.vertices);
  const weights = new Float32Array(source.weights);
  const triangles = new Uint16Array(source.triangles);
  const jointCount = source.bones.length;
  const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];

  const add = (a, b) => a.map((v, i) => v + b[i]);
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const mul = (a, t) => a.map(v => v * t);
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a) => mul(a, 1 / (Math.hypot(...a) || 1));
  const transform = (m, a) => [dot(m.slice(0, 3), a), dot(m.slice(3, 6), a), dot(m.slice(6, 9), a)];
  const combine = (a, b) => a.map((_, i) => {
    const row = i - i % 3;
    const col = i % 3;
    return a[row] * b[col] + a[row + 1] * b[col + 3] + a[row + 2] * b[col + 6];
  });

  function rotate([x, y, z], degrees) {
    const angle = degrees * Math.PI / 180;
    const c = Math.cos(angle), s = Math.sin(angle), t = 1 - c;
    return [
      c + x * x * t, x * y * t - z * s, x * z * t + y * s,
      y * x * t + z * s, c + y * y * t, y * z * t - x * s,
      z * x * t - y * s, z * y * t + x * s, c + z * z * t,
    ];
  }

  const rig = source.bones.map(([parent, head, tail], i) => {
    const tangent = unit(sub(tail, head));
    const palmar = i >= 7 && i <= 9 ? [0, .74, .68] : [0, 0, 1];
    return { parent, head, tail, tangent, hinge: unit(cross(tangent, palmar)) };
  });

  const restNormals = new Float32Array(vertices.length);
  const surfaceArea = new Float32Array(triangles.length / 3);
  const neighbors = Array.from({length: vertices.length / 3}, () => new Set());

  for (let i = 0; i < triangles.length; i += 3) {
    const ids = [triangles[i] * 3, triangles[i + 1] * 3, triangles[i + 2] * 3];
    const [a, b, c] = ids.map(j => vertices.subarray(j, j + 3));
    const normal = cross(sub(b, a), sub(c, a));
    const area = Math.hypot(...normal) / 2;
    surfaceArea[i / 3] = area;
    for (let v = 0; v < 3; v++) {
      const j = ids[v];
      neighbors[j / 3].add(ids[(v + 1) % 3]);
      neighbors[j / 3].add(ids[(v + 2) % 3]);
      for (let k = 0; k < 3; k++) restNormals[j + k] += normal[k];
    }
  }
  for (let i = 0; i < restNormals.length; i += 3) {
    restNormals.set(unit(Array.from(restNormals.subarray(i, i + 3))), i);
  }

  // Use the actual surface extremity rather than the end of the distal bone.
  const index = rig[12];
  let reach = -Infinity;
  let indexTip;
  for (let i = 0; i < vertices.length; i += 3) {
    if (weights[i / 3 * 8] !== 12) continue;
    const v = Array.from(vertices.subarray(i, i + 3));
    const extension = dot(sub(v, index.head), index.tangent);
    if (extension > reach) {
      reach = extension;
      indexTip = v;
    }
  }
  const palmPad = [1.03, -.02, .34];

  const clamp = (value) => Math.min(1, Math.max(0, value));
  const gauss = (value) => Math.exp(-value * value);
  const smooth = (lo, hi, value) => {
    const t = clamp((value - lo) / (hi - lo));
    return t * t * (3 - 2 * t);
  };

  const surfaceStyle = new Float32Array(vertices.length);
  const engraving = new Float32Array(vertices.length);
  const palmMask = new Float32Array(vertices.length / 3);
  const palmShadowRelief = new Float32Array(palmMask.length);

  for (let i = 0; i < vertices.length; i += 3) {
    const p = vertices.subarray(i, i + 3);
    const n = restNormals.subarray(i, i + 3);
    let bend = 0;
    let samples = 0;
    for (const j of neighbors[i / 3]) {
      const edge = sub(vertices.subarray(j, j + 3), p);
      const length2 = dot(edge, edge);
      if (length2 < 1e-8) continue;
      const normalChange = sub(restNormals.subarray(j, j + 3), n);
      bend += Math.max(-12, Math.min(12, dot(edge, normalChange) / length2));
      samples++;
    }
    const hollow = smooth(.45, 6.25, -bend / Math.max(samples, 1));
    const raised = smooth(2.5, 9, bend / Math.max(samples, 1));
    const [x, y, z] = p;
    const palm = smooth(-.25, .5, n[2]);
    const back = smooth(.0, .75, -n[2]);
    const lifeLine = x - .83 + .61 * y - .68 * y * y;
    const palmCrease = x - 1.23 + .65 * y + .53 * y * y;
    const thenar = gauss(lifeLine / .215) * gauss((y + .37) / .33) * palm;
    const palmFold = gauss(palmCrease / .27) * gauss((y - .035) / .46) * palm;
    const littleFingerPad = gauss((x - .99) / .55) * gauss((y - .39 + .24 * (x - .7)) / .19) * palm;
    const tendons = gauss((x - 1.19) / .59) * back * (
      .54 * gauss((y + .33 + .30 * (x - 1.2)) / .115)
      + .49 * gauss((y - .004 - .21 * (x - 1.2)) / .093)
      + .81 * gauss((y - .32 - .48 * (x - 1.2)) / .125)
    );
    const thumbWeb = gauss((x - 1.16) / .49) * gauss((y + .59 + .18 * (x - 1.16)) / .16);
    const dorsalRidge = gauss((x - .87) / .59) * gauss((y - .27 - .19 * (x - .87)) / .23) * back;
    let knuckle = 0;
    let nail = 0;
    let crease = 0;
    const dominant = weights[i / 3 * 8];
    if (dominant >= 7) {
      const root = 7 + Math.floor((dominant - 7) / 3) * 3;
      for (let joint = root; joint < root + 3; joint++) {
        const bone = rig[joint];
        const along = dot(sub(p, bone.head), bone.tangent);
        knuckle = Math.max(knuckle, gauss(along / (joint === root ? .105 : .067)));
        if (joint > root) {
          const palmSide = smooth(.48, .91, n[2]);
          const across = dot(sub(p, bone.head), unit(cross([0, 0, 1], bone.tangent)));
          const fold = along - .025 + .87 * across * across;
          crease = Math.max(crease, gauss(fold / .018) * palmSide * .82);
        }
      }
      knuckle *= .56 + .44 * Math.abs(n[2]);
      const tip = rig[root + 2];
      const change = sub(p, tip.head);
      const distance = dot(change, tip.tangent);
      const plate = smooth(.24, .70, -n[2]);
      const proximalNail = gauss((distance - .095) / .040) * plate;
      nail = (proximalNail * .52 + hollow * .48) * smooth(.04, .14, distance) * plate;
      const across = dot(change, unit(cross([0, 0, 1], tip.tangent)));
      const width = dominant <= 9 ? .107 : root >= 19 ? .069 : .083;
      const length = Math.hypot(...sub(tip.tail, tip.head));
      const outline = Math.hypot((distance - length * .66) / (length * .245), across / width);
      const interruptedRim = gauss((outline - 1) / .19) * smooth(.91, .56, distance / length);
      crease = Math.max(crease, interruptedRim * plate * .94);
    }
    const wristCrease = gauss((x + .08 - .14 * y) / .090) * palm * gauss(y / .41);
    const carve = clamp(hollow * .55 + knuckle * .23 + thenar * .37 + palmFold * .34
      + littleFingerPad * .37 + wristCrease * .16 + tendons * .53 + nail * .28
      + thumbWeb * .22 + dorsalRidge * .30);
    const weight = smooth(-2.72, -.58, x);
    const relief = clamp(raised * .45 + knuckle * .38 + nail * .34 + hollow * .25);
    surfaceStyle.set([carve, weight, relief], i);
    palmMask[i / 3] = smooth(-.88, -.11, x) * (1 - smooth(1.05, 1.83, x)) * smooth(.05, .78, n[2]);
    const palmHollow = gauss((x - .79 - .28 * y) / .52) * gauss((y - .11) / .29) * palm;
    palmShadowRelief[i / 3] = thenar * .10 + thumbWeb * .06 - palmFold * .07 - palmHollow * .18;
    const palmEtch = palm * Math.max(
      gauss(lifeLine / .027) * gauss((y + .35) / .24) * .69,
      gauss(palmCrease / .023) * gauss((y - .035) / .30) * .62,
    );
    const flow = Math.sin(8.2 * x + 5.1 * z + 1.6 * Math.sin(6.7 * y));
    const breakPattern = .54 + .30 * flow + .16 * Math.cos(10.4 * y + 8 * z + 3.1 * x);
    // A rest-space coordinate keeps the dotted pen edge attached while the wrist turns.
    engraving.set([Math.max(crease, palmEtch), clamp(breakPattern), x + .58 * y + .36 * z], i);
  }

  function addPalmScreen(emit, random) {
    const stepX = .037, stepY = .034;
    const columns = 84, rows = 47;
    const startX = -1.06, startY = -.75;
    const sites = Array.from({length: columns * rows}, (_, id) => {
      const row = Math.floor(id / columns);
      const x = startX + (id % columns + (row % 2) * .5) * stepX + (random() - .5) * .010;
      const y = startY + row * stepY + (random() - .5) * .009;
      return {x: x + y * .12, y, z: -Infinity, anchor: null};
    });

    // Project the staggered screen onto the palm in its rest pose. The retained
    // sites join the same barycentric atlas as the freer stippling on the fingers.
    for (let i = 0; i < triangles.length; i += 3) {
      const a = triangles[i] * 3, b = triangles[i + 1] * 3, c = triangles[i + 2] * 3;
      const x = vertices[a], y = vertices[a + 1];
      const ux = vertices[b] - x, uy = vertices[b + 1] - y;
      const vx = vertices[c] - x, vy = vertices[c + 1] - y;
      const det = ux * vy - uy * vx;
      if (det <= 1e-9) continue;
      const rowStart = Math.max(0, Math.floor((Math.min(y, y + uy, y + vy) - startY) / stepY) - 1);
      const rowEnd = Math.min(rows - 1, Math.ceil((Math.max(y, y + uy, y + vy) - startY) / stepY) + 1);
      const ax = x - y * .12, bx = ax + ux - uy * .12, cx = ax + vx - vy * .12;
      const colStart = Math.max(0, Math.floor((Math.min(ax, bx, cx) - startX) / stepX) - 1);
      const colEnd = Math.min(columns - 1, Math.ceil((Math.max(ax, bx, cx) - startX) / stepX) + 1);
      for (let row = rowStart; row <= rowEnd; row++) {
        for (let col = colStart; col <= colEnd; col++) {
          const site = sites[row * columns + col];
          const dx = site.x - x, dy = site.y - y;
          const wb = (dx * vy - dy * vx) / det, wc = (ux * dy - uy * dx) / det;
          const wa = 1 - wb - wc;
          if (wa < 0 || wb < 0 || wc < 0) continue;
          const z = vertices[a + 2] * wa + vertices[b + 2] * wb + vertices[c + 2] * wc;
          if (z <= site.z) continue;
          site.z = z;
          site.anchor = [a, b, c, wa, wb, wc];
        }
      }
    }

    for (const {anchor} of sites) {
      if (!anchor) continue;
      const [a, b, c, wa, wb, wc] = anchor;
      const influence = palmMask[a / 3] * wa + palmMask[b / 3] * wb + palmMask[c / 3] * wc;
      if (influence > .035) emit(a, b, c, wa, wb, wc, random(), random(), 1);
    }
  }

  // Draw progressively denser, evenly spaced layers over the rest mesh. Each
  // accepted site owns a triangle and barycentric weights for its entire lifetime.
  function makeSamples(seed) {
    function random() {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    }

    const accumulated = new Float64Array(surfaceArea.length);
    let importance = 0;
    for (let i = 0; i < accumulated.length; i++) {
      const a = triangles[i * 3] * 3;
      const b = triangles[i * 3 + 1] * 3;
      const c = triangles[i * 3 + 2] * 3;
      const detail = (surfaceStyle[a] + surfaceStyle[b] + surfaceStyle[c]) / 3;
      const hand = (surfaceStyle[a + 1] + surfaceStyle[b + 1] + surfaceStyle[c + 1]) / 3;
      importance += surfaceArea[i] * (.39 + .61 * hand + .95 * detail);
      accumulated[i] = importance;
    }

    const cell = .018;
    const gridX = Math.ceil(6 / cell) + 2;
    const gridY = Math.ceil(2.2 / cell) + 2;
    const cells = new Map();
    const anchors = [];
    const ink = [];
    const points = [];

    function emit(a, b, c, wa, wb, wc, rank, size, screen) {
      const material = (channel) => surfaceStyle[a + channel] * wa + surfaceStyle[b + channel] * wb + surfaceStyle[c + channel] * wc;
      const field = (values) => values[a / 3] * wa + values[b / 3] * wb + values[c / 3] * wc;
      const shadow = clamp(material(0) - screen * field(palmShadowRelief));
      anchors.push(a * 2, b * 2, c * 2, wa, wb, wc);
      ink.push(rank, size, shadow, material(1), material(2), field(palmMask), screen);
    }

    function candidate() {
      const pick = random() * importance;
      let lo = 0, hi = accumulated.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >>> 1;
        if (accumulated[mid] < pick) lo = mid + 1;
        else hi = mid;
      }
      const a = triangles[lo * 3] * 3;
      const b = triangles[lo * 3 + 1] * 3;
      const c = triangles[lo * 3 + 2] * 3;
      const u = Math.sqrt(random()), v = random();
      const wa = 1 - u, wb = u * (1 - v), wc = u * v;
      const interpolate = (buffer, k) => buffer[a + k] * wa + buffer[b + k] * wb + buffer[c + k] * wc;
      return {
        a, b, c, wa, wb, wc,
        x: interpolate(vertices, 0), y: interpolate(vertices, 1), z: interpolate(vertices, 2),
        carve: interpolate(surfaceStyle, 0), wrist: interpolate(surfaceStyle, 1), relief: interpolate(surfaceStyle, 2),
      };
    }

    const passes = [
      [.046, 10000, .00, .18], [.035, 14500, .18, .34], [.027, 21500, .34, .51],
      [.021, 29000, .51, .68], [.0165, 38000, .68, .84], [.013, 45000, .84, 1.00],
    ];
    for (const [distance, trials, start, end] of passes) {
      for (let i = 0; i < trials; i++) {
        const {a, b, c, wa, wb, wc, x, y, z, carve, wrist, relief} = candidate();
        const spacing = distance * (1.10 + .24 * (1 - wrist) - .24 * carve - .12 * relief);
        const gx = Math.floor((x + 3) / cell), gy = Math.floor((y + 1.3) / cell), gz = Math.floor((z + .3) / cell);
        const reach = Math.ceil(spacing / cell);
        const center = (gz * gridY + gy) * gridX + gx;
        let clear = true;
        for (let dz = -reach; dz <= reach && clear; dz++) {
          for (let dy = -reach; dy <= reach && clear; dy++) {
            for (let dx = -reach; dx <= reach && clear; dx++) {
              const bucket = cells.get(center + (dz * gridY + dy) * gridX + dx);
              if (!bucket) continue;
              for (const j of bucket) {
                const deltaX = x - points[j], deltaY = y - points[j + 1], deltaZ = z - points[j + 2];
                const gap = (spacing + points[j + 3] * distance / points[j + 4]) * .5;
                if (deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ < gap * gap) {
                  clear = false;
                  break;
                }
              }
            }
          }
        }
        if (!clear) continue;
        const bucket = cells.get(center);
        if (bucket) bucket.push(points.length);
        else cells.set(center, [points.length]);
        points.push(x, y, z, spacing, distance);
        emit(a, b, c, wa, wb, wc, start + (end - start) * random(), random(), 0);
      }
    }
    addPalmScreen(emit, random);
    return {anchors: new Float32Array(anchors), ink: new Float32Array(ink)};
  }

  function makeHand(atlas) {
    const {anchors, ink} = atlas;
    const skin = new Float32Array(vertices.length * 2);
    const particles = new Float32Array(anchors.length);
    const movement = [];

    function pose(settings) {
      const { digits, spread, wrist, twist } = settings;
      for (let i = 0; i < jointCount; i++) {
        const {parent, head, tangent, hinge} = rig[i];
        let turn = identity;
        if (i === 1) turn = rotate(tangent, twist);
        if (i === 2) turn = combine(rotate([0, 0, 1], wrist[0]), rotate([0, 1, 0], -wrist[1]));
        if (i >= 7) {
          const finger = Math.floor((i - 7) / 3), joint = (i - 7) % 3;
          turn = rotate(hinge, digits[finger][joint]);
          if (joint === 0) turn = combine(rotate([0, 0, 1], spread[finger]), turn);
        }
        const matrix = parent < 0 ? turn : combine(movement[parent].matrix, turn);
        const posedHead = parent < 0 ? head : add(transform(movement[parent].matrix, head), movement[parent].offset);
        const offset = sub(posedHead, transform(matrix, head));
        movement[i] = {matrix, offset};
      }
    }

    function landmark(kind) {
      const bone = movement[kind === 'tip' ? 12 : 2];
      return add(transform(bone.matrix, kind === 'tip' ? indexTip : palmPad), bone.offset);
    }

    function deform(matrix, shift, forearm) {
      const allBones = movement.map(bone => ({
        m: combine(matrix, bone.matrix),
        t: add(transform(matrix, bone.offset), shift),
      }));
      for (let i = 0, out = 0; i < vertices.length; i += 3, out += 6) {
        const vx = vertices[i], vy = vertices[i + 1], vz = vertices[i + 2];
        const nx = restNormals[i], ny = restNormals[i + 1], nz = restNormals[i + 2];
        let x = 0, y = 0, z = 0, u = 0, v = 0, w = 0;
        for (let j = i / 3 * 8; j < i / 3 * 8 + 8; j += 2) {
          const weight = weights[j + 1];
          if (!weight) continue;
          const {m, t} = allBones[weights[j]];
          x += (m[0] * vx + m[1] * vy + m[2] * vz + t[0]) * weight;
          y += (m[3] * vx + m[4] * vy + m[5] * vz + t[1]) * weight;
          z += (m[6] * vx + m[7] * vy + m[8] * vz + t[2]) * weight;
          u += (m[0] * nx + m[1] * ny + m[2] * nz) * weight;
          v += (m[3] * nx + m[4] * ny + m[5] * nz) * weight;
          w += (m[6] * nx + m[7] * ny + m[8] * nz) * weight;
        }
        // Extend only the forearm outside the frame. The wrist and hand retain their scale.
        const extension = Math.min(0, vx + .70) * forearm;
        skin[out] = x + matrix[0] * extension + matrix[2] * extension * -.19;
        skin[out + 1] = y + matrix[3] * extension + matrix[5] * extension * -.19;
        skin[out + 2] = z + matrix[6] * extension + matrix[8] * extension * -.19;
        skin[out + 3] = u;
        skin[out + 4] = v;
        skin[out + 5] = w;
      }

      for (let i = 0; i < anchors.length; i += 6) {
        const a = anchors[i], b = anchors[i + 1], c = anchors[i + 2];
        const wa = anchors[i + 3], wb = anchors[i + 4], wc = anchors[i + 5];
        for (let j = 0; j < 6; j++) particles[i + j] = skin[a + j] * wa + skin[b + j] * wb + skin[c + j] * wc;
      }
      return {skin, particles};
    }

    return {pose, landmark, deform};
  }

  window.createAnatomicalHands = () => {
    const atlas = makeSamples(19288);
    return {
      hands: [makeHand(atlas), makeHand(atlas)],
      triangles, ink: atlas.ink, surfaceStyle, engraving,
      math: {add, sub, mul, transform, combine, rotate},
    };
  };
})();
