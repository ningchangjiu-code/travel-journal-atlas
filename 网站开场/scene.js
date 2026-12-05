(() => {
  'use strict';

  const stage = document.querySelector('main');
  const canvas = document.querySelector('#hands');
  const caption = document.querySelector('.caption');
  const captionLines = caption.querySelectorAll('span');
  const paper = window.createPaper(document.querySelector('#paper'));
  const {hands, triangles, surfaceStyle, engraving, ink, math} = window.createAnatomicalHands();
  const renderer = window.createStipple(canvas, triangles, surfaceStyle, engraving, ink);
  const thread = window.createThread();
  const {add, sub, transform, combine, rotate} = math;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const study = new URLSearchParams(location.search).has('study');

  const endTime = 6.24;
  const shouldAnimate = () => Boolean(renderer) && !reducedMotion.matches;
  const clamp = (value) => Math.max(0, Math.min(1, value));
  const mix = (a, b, t) => a + (b - a) * t;
  const ease = (time, start, end) => {
    const t = clamp((time - start) / (end - start));
    return t * t * (3 - 2 * t);
  };
  const tween = (a, b, t) => a.map((value, i) => mix(value, b[i], t));

  // Flexion angles are measured from the mesh's lightly flexed rest pose.
  // Each triplet rotates the successive joints of one digit toward its own palm.
  const poses = [
    {
      reach: [[4, 4, 3], [-2, -7, -5], [14, 22, 8], [19, 27, 12], [22, 32, 15]],
      open: [[7, 6, 3], [1, 5, 2], [7, 10, 5], [11, 13, 7], [16, 18, 9]],
      hold: [[10, 8, 4], [8, 13, 6], [10, 15, 7], [14, 15, 8], [16, 20, 10]],
      spread: [[19, 7, 2, 2, 0], [14, 5, -1, 0, 2], [19, 5, 0, 2, 4]],
      roll: [[-15, 1, 62], [-19, -2, 54], [-20, -4, 59]],
      wrist: [[3, 8], [1, 3], [0, 3]],
    },
    {
      reach: [[5, 7, 5], [-2, -7, -5], [17, 24, 10], [24, 33, 17], [29, 36, 16]],
      open: [[2, 6, 4], [2, 4, 3], [5, 8, 5], [15, 17, 8], [17, 19, 9]],
      hold: [[4, 8, 4], [10, 12, 5], [13, 16, 8], [20, 22, 11], [23, 25, 12]],
      spread: [[25, 5, 1, 3, 3], [3, 6, 0, -2, -3], [10, 7, 2, -3, -5]],
      roll: [[16, 0, -18], [-16, 2, 45], [-19, 4, 53]],
      wrist: [[-3, 5], [1, 1], [0, 2]],
    },
  ];

  function articulation(side, time, support, hold) {
    const pose = poses[side];
    const wiggle = (1 - ease(time, 4.6, 6.7)) * Math.sin(time * 1.15 + side) * 1.7;
    const fingers = pose.reach.map((reach, finger) => {
      const delay = finger === 0 ? .45 : (finger - 1) * .13;
      const settles = ease(time, (side ? 10.3 : 11.1) + delay, (side ? 13.1 : 14.2) + delay);
      return tween(tween(reach, pose.open[finger], support), pose.hold[finger], settles)
        .map((angle, joint) => angle + wiggle * (joint === 0 ? 1 : .3));
    });
    hands[side].pose({
      digits: fingers,
      spread: tween(tween(pose.spread[0], pose.spread[1], support), pose.spread[2], hold),
      wrist: tween(tween(pose.wrist[0], pose.wrist[1], support), pose.wrist[2], hold),
      twist: mix(3, side ? -15 : -11, support),
    });
  }

  let width = 1, height = 1, centerX = 0, centerY = 0, zoom = 1;
  let started = performance.now();
  let frameId = 0;
  let hiddenAt = 0;
  let finished = false;

  function orientation(side, time, support, hold) {
    const angles = poses[side].roll;
    const [tilt, pitch, turn] = tween(tween(angles[0], angles[1], support), angles[2], hold);
    const breath = (1 - ease(time, 5, 7.2)) * Math.sin(time * .85 + side * 1.4);
    // Mirroring the source reverses its handedness while preserving its bone hierarchy.
    const base = side === 0 ? [1, 0, 0, 0, 1, 0, 0, 0, -1] : [-1, 0, 0, 0, -1, 0, 0, 0, 1];
    return combine(rotate([0, 0, 1], tilt + breath * 2), combine(rotate([0, 1, 0], pitch), combine(base, rotate([1, 0, 0], turn + breath * 3))));
  }

  const contact = [0, .015, .035];
  // Once the palms turn, the upper index and middle meet the lower middle and
  // index obliquely. The reference is still each hand's index tip for placement.
  const receivingTips = [[-.007, -.219, .219], [.023, .204, -.261]];

  function place(side, time) {
    const hand = hands[side];
    const enter = ease(time, side ? .52 : .15, side ? 6.35 : 7.55);
    const met = ease(time, 6.25, 7.55);
    const support = ease(time, side ? 8.53 : 8.62, side ? 10.75 : 11.62);
    const hold = ease(time, side ? 10.4 : 11.22, side ? 13.75 : 14.7);
    articulation(side, time, support, hold);
    const matrix = orientation(side, time, support, hold);
    const distance = width * .53 / zoom;
    const gap = side ? mix(distance + .22, .065, enter) * (1 - met) : (distance + .34) * (1 - enter);
    const tipAim = add(contact, [side ? gap : -gap, (side ? .19 : -.15) * (1 - enter), (side ? -.13 : .19) * (1 - enter)]);
    // The lower hand makes room to turn palm-up, then rises into the finger pads.
    // The upper wrist stays high until the receiving fingers are in position.
    const arc = Math.sin(Math.PI * support);
    const poisedTip = add(receivingTips[side], [0, (side ? -.29 : .28) * (1 - hold), 0]);
    const lift = ease(time, 14.65, 16.5);
    const settle = ease(time, 16.1, 17.85);
    const rise = .082 * lift - .030 * settle;
    const position = add(tween(tipAim, poisedTip, support), [0, (side ? -.05 : .04) * arc + rise, 0]);
    const shift = sub(position, transform(matrix, hand.landmark('tip')));
    return hand.deform(matrix, shift, Math.max(.18, (width / zoom - 9) * .38));
  }

  function draw(time) {
    caption.hidden = study || time < 5.45;
    if (!caption.hidden) {
      captionLines[0].style.opacity = ease(time, 5.45, 5.93);
      captionLines[1].style.opacity = ease(time, 5.62, endTime);
    }
    if (renderer) {
      if (time < .026) renderer.clear();
      else {
        // The index-touch pose stays fixed over source time 7.55–8.53.
        const choreography = time < 1.24 ? time * 7.55 / 1.24 : mix(8.53, 17.85, clamp((time - 1.40) / .67));
        const growth = ease(time, 1.96, 5.72);
        renderer.draw([place(0, choreography), place(1, choreography)], study, thread.draw(growth, zoom));
      }
    }
    if (time === endTime && !finished) {
      finished = true;
      if (parent !== window) parent.postMessage('journal-opening-finished', location.origin === 'null' ? '*' : location.origin);
    }
  }

  function resize() {
    width = Math.max(1, stage.clientWidth);
    height = Math.max(1, stage.clientHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const portrait = width / height < .84;
    zoom = Math.min(width * (portrait ? .108 : .105), height * .215);
    centerX = width * .50;
    centerY = height * (portrait ? .50 : .502);
    renderer?.resize(width, height, dpr, centerX, centerY, zoom);
    paper.resize(width, height, dpr);
    paper.draw({time: 0, x: centerX, y: centerY, warmth: 0, spread: 0, opacity: 0});
    draw(shouldAnimate() ? Math.max(0, Math.min(endTime, ((hiddenAt || performance.now()) - started) / 1000)) : endTime);
  }

  function animate(now) {
    const time = Math.max(0, Math.min(endTime, (now - started) / 1000));
    draw(time);
    frameId = time < endTime ? requestAnimationFrame(animate) : 0;
  }

  function replay() {
    cancelAnimationFrame(frameId);
    started = performance.now();
    draw(shouldAnimate() ? 0 : endTime);
    frameId = shouldAnimate() && !document.hidden ? requestAnimationFrame(animate) : 0;
  }

  stage.addEventListener('click', replay);
  stage.addEventListener('keydown', (event) => {
    if (event.key !== ' ' && event.key !== 'Enter') return;
    event.preventDefault();
    replay();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden) {
      hiddenAt = performance.now();
      cancelAnimationFrame(frameId);
      frameId = 0;
    } else if (hiddenAt) {
      const now = performance.now();
      started += now - hiddenAt;
      hiddenAt = 0;
      if (shouldAnimate() && now - started < endTime * 1000) frameId = requestAnimationFrame(animate);
    }
  });

  window.addEventListener('resize', resize, {passive:true});
  reducedMotion.addEventListener('change', replay);
  resize();
  stage.dataset.openingReady = '';
  if (shouldAnimate()) {
    if (document.hidden) hiddenAt = performance.now();
    else frameId = requestAnimationFrame(animate);
  }
})();
