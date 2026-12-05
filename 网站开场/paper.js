(function () {
  'use strict';

  function randomFrom(seed) {
    return function () {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      return seed / 4294967296;
    };
  }

  function grainField(width, height, cellWidth, cellHeight, random) {
    const columns = Math.ceil(width / cellWidth) + 1;
    const rows = Math.ceil(height / cellHeight) + 1;
    const values = Float32Array.from({ length: columns * rows }, () => random() - 0.5);

    return function (x, y) {
      const gridX = x / cellWidth;
      const gridY = y / cellHeight;
      const left = Math.floor(gridX);
      const top = Math.floor(gridY);
      const u = gridX - left;
      const v = gridY - top;
      const blendX = u * u * (3 - 2 * u);
      const blendY = v * v * (3 - 2 * v);
      const index = top * columns + left;
      const above = values[index] + (values[index + 1] - values[index]) * blendX;
      const below = values[index + columns] + (values[index + columns + 1] - values[index + columns]) * blendX;
      return above + (below - above) * blendY;
    };
  }

  function drawFibers(context, width, height, random) {
    const fiberCount = Math.floor(width * height / 285);

    for (let index = 0; index < fiberCount; index += 1) {
      const x = random() * width;
      const y = random() * height;
      const length = 0.8 + 5.2 * random() ** 2.8;
      const angle = random() * Math.PI * 2;
      const directionX = Math.cos(angle) * length;
      const directionY = Math.sin(angle) * length;
      const bend = (random() - 0.5) * length * 0.6;
      const light = random() > 0.58;

      context.lineWidth = 0.3 + random() * 0.36;
      context.strokeStyle = light ? 'rgb(255, 255, 250)' : 'rgb(108, 103, 91)';
      context.globalAlpha = light ? 0.10 + random() * 0.12 : 0.026 + random() * 0.057;
      context.beginPath();
      context.moveTo(x, y);
      context.quadraticCurveTo(
        x + directionX * 0.48 - Math.sin(angle) * bend,
        y + directionY * 0.48 + Math.cos(angle) * bend,
        x + directionX,
        y + directionY,
      );
      context.stroke();
    }

    context.globalAlpha = 1;
  }

  function makePaper(width, height) {
    const surface = document.createElement('canvas');
    surface.width = width;
    surface.height = height;

    const context = surface.getContext('2d', { alpha: false });
    const frame = context.createImageData(width, height);
    const random = randomFrom(820174);
    const clouds = grainField(width, height, 185, 141, random);
    const pulp = grainField(width, height, 17, 12, random);
    const grain = grainField(width, height, 3.8, 2.4, random);
    const pixels = frame.data;
    let offset = 0;

    for (let y = 0; y < height; y += 1) {
      const vertical = y / height;

      for (let x = 0; x < width; x += 1) {
        const horizontal = x / width;
        const edge = (horizontal - 0.49) ** 2 * 2.4 + (vertical - 0.4) ** 2 * 3.0;
        const windowLight = 1.95 * Math.exp(-7 * (horizontal - 0.41) ** 2 - 5 * (vertical - 0.25) ** 2);
        const texture = clouds(x, y) * 1.45 + pulp(x, y) * 1.3 + grain(x, y) * 1.65 + (random() - 0.5) * 3.55;
        const value = 245.5 + windowLight * .8 - edge + texture;

        pixels[offset] = value + 1.0;
        pixels[offset + 1] = value + 0.5;
        pixels[offset + 2] = value - 1.6 + vertical * 0.6;
        pixels[offset + 3] = 255;
        offset += 4;
      }
    }

    context.putImageData(frame, 0, 0);
    drawFibers(context, width, height, random);
    return surface;
  }

  window.createPaper = function (canvas) {
    const context = canvas.getContext('2d', { alpha: false });
    let width = 1;
    let height = 1;
    let texture;

    function resize(nextWidth, nextHeight, dpr) {
      width = Math.max(1, nextWidth);
      height = Math.max(1, nextHeight);
      canvas.width = Math.max(1, Math.round(width * dpr));
      canvas.height = Math.max(1, Math.round(height * dpr));
      context.setTransform(canvas.width / width, 0, 0, canvas.height / height, 0, 0);

      const textureScale = Math.min(1, Math.sqrt(1800000 / (width * height)));
      texture = makePaper(Math.max(1, Math.round(width * textureScale)), Math.max(1, Math.round(height * textureScale)));
    }

    function wash(x, y, radiusX, radiusY, angle, stops) {
      context.save();
      context.translate(x, y);
      context.rotate(angle);
      context.scale(radiusX, radiusY);

      const gradient = context.createRadialGradient(0, 0, 0, 0, 0, 1);
      for (const [position, color] of stops) {
        gradient.addColorStop(position, color);
      }

      context.fillStyle = gradient;
      context.fillRect(-1, -1, 2, 2);
      context.restore();
    }

    function draw({ time, x, y, warmth, spread, opacity }) {
      if (!texture) return;

      context.drawImage(texture, 0, 0, width, height);

      const scale = Math.min(width, height);
      const drift = Math.sin(time * 0.48);
      const air = 0.2 + 0.018 * drift;

      wash(width * (0.43 + drift * 0.045), height * 0.34, width * 0.57, height * 0.62, -0.15, [
        [0, `rgba(255, 255, 252, ${air})`],
        [0.5, `rgba(255, 255, 252, ${air * 0.32})`],
        [1, 'rgba(255, 255, 252, 0)'],
      ]);

      if (opacity <= 0.001) return;

      const reach = scale * (0.075 + spread * 0.57);
      const pigment = opacity * (0.52 + spread * 0.48);

      wash(x, y, reach * 1.43, reach * 0.79, -0.2, [
        [0, `rgba(172, 216, 200, ${pigment * 0.30})`],
        [0.31, `rgba(181, 216, 202, ${pigment * 0.23})`],
        [0.67, `rgba(198, 225, 213, ${pigment * 0.09})`],
        [1, 'rgba(207, 230, 216, 0)'],
      ]);

      wash(x + reach * 0.31, y + reach * 0.22, reach * 1.08, reach * 0.71, -0.33, [
        [0, `rgba(172, 209, 216, ${pigment * 0.16})`],
        [0.55, `rgba(188, 216, 220, ${pigment * 0.08})`],
        [1, 'rgba(198, 224, 225, 0)'],
      ]);

      const light = opacity * (0.09 + warmth * 0.24);
      wash(x - reach * 0.06, y - reach * 0.04, reach * 0.64, reach * 0.47, 0.08, [
        [0, `rgba(255, 250, 231, ${light})`],
        [0.4, `rgba(255, 250, 231, ${light * 0.53})`],
        [1, 'rgba(255, 250, 231, 0)'],
      ]);
    }

    return { resize, draw };
  };
}());
