(() => {
  'use strict';

  const start = [.024, -.145];
  const curves = [
    [[.21, -.18], [.42, .29], [.98, .52]],
    [[1.62, .81], [2.59, .51], [2.67, -.19]],
    [[2.76, -.88], [1.72, -1.37], [.52, -1.49]],
    [[-.48, -1.58], [-1.49, -1.14], [-1.98, -.58]],
    [[-2.42, -.08], [-2.16, .47], [-1.60, .74]],
    [[-1.14, .98], [-.63, .87], [-.29, .65]],
    [[.14, .38], [.31, .04], [.42, -.25]],
    [[.58, -.64], [.84, -1.03], [1.37, -1.18]],
    [[2.18, -1.42], [3.23, -.98], [3.36, -.32]],
    [[3.50, .38], [2.83, .87], [2.16, .74]],
    [[1.59, .63], [1.44, .20], [1.75, -.13]],
    [[2.10, -.50], [2.72, -.44], [3.08, -.10]],
    [[3.38, .18], [3.38, .57], [3.59, .79]],
    [[3.79, 1.00], [4.04, .98], [4.21, .83]],
  ];

  function trace() {
    const points = [{x: start[0], y: start[1], distance: 0}];
    let from = start;
    for (const [a, b, end] of curves) {
      for (let step = 1; step <= 64; step++) {
        const t = step / 64, u = 1 - t;
        const [x, y] = from.map((v, i) => u ** 3 * v + 3 * u * u * t * a[i] + 3 * u * t * t * b[i] + t ** 3 * end[i]);
        const last = points.at(-1);
        points.push({x, y, distance: last.distance + Math.hypot(x - last.x, y - last.y)});
      }
      from = end;
    }
    return points;
  }

  window.createThread = () => {
    const points = trace();
    const length = points.at(-1).distance;
    const strip = new Float32Array(points.length * 10);
    const clamp = (value) => Math.min(1, Math.max(0, value));

    function draw(progress, zoom) {
      if (!progress) return strip.subarray(0, 0);
      const limit = length * progress;
      let offset = 0;

      for (let i = 0; i < points.length; i++) {
        const p = points[i];
        const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)];
        const dx = b.x - a.x, dy = b.y - a.y;
        const tangent = Math.hypot(dx, dy);
        const tx = -dy / tangent, ty = dx / tangent;
        const s = Math.min(p.distance, limit);
        const edge = p.distance > limit ? (limit - a.distance) / (p.distance - a.distance) : 1;
        const x = a.x + (p.x - a.x) * edge;
        const y = a.y + (p.y - a.y) * edge;
        const around = s / length;
        const aroundTip = clamp((limit - s) * 8);
        const waviness = (.0038 * Math.sin(s * 10 + .7) + .0018 * Math.sin(s * 19.5)) * clamp(s * 4);
        const taper = Math.min(clamp(s * 7), clamp((length - s) * 1.75));
        const pressure = .68 + .18 * Math.sin(s * 4.5 + .3) + .11 * Math.cos(s * 10);
        const halfWidth = (.38 + .31 * pressure) * (.42 + .58 * taper) / zoom;
        const alpha = (.68 + pressure * .25) * (.30 + .70 * taper) * (.45 + aroundTip * .55);
        // Only the short leading strand sits on the fingertips. The loop falls
        // behind the hands and comes back into view on the bare paper.
        const front = 1 - clamp((around - .012) / .037);
        for (const side of [-1, 1]) {
          const line = waviness + halfWidth * side;
          strip[offset++] = x + tx * line;
          strip[offset++] = y + ty * line;
          strip[offset++] = side;
          strip[offset++] = alpha * (.73 + .23 * front);
          strip[offset++] = front;
        }
        if (p.distance >= limit) break;
      }
      return strip.subarray(0, offset);
    }

    return {draw};
  };
})();
