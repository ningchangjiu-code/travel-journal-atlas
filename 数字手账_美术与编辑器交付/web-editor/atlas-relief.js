(() => {
  'use strict';

  const assets = new URL('assets/atlas/', document.currentScript.src);
  const images = new Map();
  const patchBounds = window.TRAVEL_ATLAS_RELIEF_PATCHES || {};
  const painting = window.TRAVEL_ATLAS_PAINTING;
  const radians = Math.PI / 180;
  const mercatorLimit = 85.0511287798066;
  const projectY = latitude => -Math.asinh(Math.tan(Math.max(-mercatorLimit, Math.min(mercatorLimit, latitude)) * radians)) / radians;
  const inverseY = y => Math.atan(Math.sinh(-Math.max(-180, Math.min(180, y)) * radians)) / radians;
  const smooth = (start, end, value) => {
    const p = Math.max(0, Math.min(1, (value - start) / (end - start)));
    return p * p * (3 - 2 * p);
  };
  const regionalPatches = Object.entries(patchBounds).filter(([name]) => name !== 'china');
  const featheredInk = new Set(['light', 'art', 'brush', 'texture', 'sea', 'plain', 'basin',
    'plateau', 'hills', 'valley', 'glacier', 'lake', 'painting', 'mist']);
  const multiply = new Set(['light', 'hill', 'texture']);
  const layerOrder = ['context', 'base', 'color', 'light', 'hill', 'sea', 'basin', 'plateau',
    'plain', 'hills', 'valley', 'art', 'brush', 'texture', 'painting', 'glacier', 'lake', 'mist', 'panorama'];
  const chinaContext = [54, 8, 152, 61];
  const panoramaRevision = '?v=landforms';
  const layerPresets = Object.freeze({ color: 1, light: .33, sea: .92, basin: .96,
    plateau: .92, plain: .94, hills: .93, valley: .92, glacier: .94, lake: .92, mist: .77, painting: 1 });
  const svgNamespace = 'http://www.w3.org/2000/svg';
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let serial = 0;

  function load(file, invalidate) {
    const url = new URL(file, assets).href;
    if (!images.has(url)) {
      const img = new Image();
      const entry = { url, img, ready: false, listeners: new Set() };
      images.set(url, entry);
      img.src = url;
      img.decode().then(() => { entry.ready = true; }, () => {}).finally(() => {
        entry.settled = true;
        for (const redraw of entry.listeners) redraw();
        entry.listeners.clear();
      });
    }
    const entry = images.get(url);
    if (!entry.settled) entry.listeners.add(invalidate);
    return entry;
  }

  function rectangle(frame, bounds) {
    const [west, south, east, north] = bounds;
    const [x, y] = frame.point(west, north);
    const [right, bottom] = frame.point(east, south);
    if (x >= frame.w || y >= frame.h || right <= 0 || bottom <= 0) return null;
    return [x, y, right - x, bottom - y];
  }

  function makeSvgNode(tag, attributes) {
    const node = document.createElementNS(svgNamespace, tag);
    for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
    return node;
  }

  function paintImage(ctx, image, rect, frame, opacity) {
    const [x, y, w, h] = rect;
    const left = Math.max(0, x);
    const top = Math.max(0, y);
    const width = Math.min(frame.w, x + w) - left;
    const height = Math.min(frame.h, y + h) - top;
    if (width <= 0 || height <= 0) return;
    const sx = image.naturalWidth / w;
    const sy = image.naturalHeight / h;
    ctx.globalAlpha = opacity;
    ctx.drawImage(image, (left - x) * sx, (top - y) * sy, width * sx, height * sy,
      left, top, width, height);
  }

  class ReliefStack {
    constructor(node, invalidate) {
      this.node = node;
      this.invalidate = invalidate;
      this.layers = new Map();
      this.detailReveals = new Map();
      this.id = 'atlas-relief-mask-' + ++serial;
      node.classList.add('atlas-rasters');
      node.setAttribute('aria-hidden', 'true');
    }

    layer(id) {
      if (this.layers.has(id)) return this.layers.get(id);
      const wrapper = document.createElement('div');
      wrapper.className = 'atlas-rasters__layer';
      wrapper.dataset.rasterLayer = id;
      wrapper.style.zIndex = String(layerOrder.indexOf(id));
      if (multiply.has(id)) wrapper.style.mixBlendMode = 'multiply';
      const far = document.createElement('div');
      far.className = 'atlas-rasters__far';
      const overview = new Image();
      const local = new Image();
      for (const image of [overview, local]) {
        image.className = 'atlas-rasters__image';
        image.alt = '';
        image.draggable = false;
      }
      far.append(overview);
      wrapper.append(far, local);
      this.node.append(wrapper);
      const layer = { wrapper, far, overview, local };
      this.layers.set(id, layer);
      return layer;
    }

    updateDetailMask(frame, rect, amount) {
      if (!this.maskImage) {
        const definition = makeSvgNode('svg', { width: 0, height: 0, 'aria-hidden': 'true' });
        this.mask = makeSvgNode('mask', {
          id: this.id, x: 0, y: 0, maskUnits: 'userSpaceOnUse', 'mask-type': 'luminance'
        });
        this.maskBackground = makeSvgNode('rect', { x: 0, y: 0, fill: 'white' });
        this.maskImage = makeSvgNode('image', {
          href: new URL('lab/patch-feather.webp', assets).href, preserveAspectRatio: 'none'
        });
        this.mask.append(this.maskBackground, this.maskImage);
        definition.append(this.mask);
        this.node.append(definition);
      }
      for (const node of [this.mask, this.maskBackground]) {
        node.setAttribute('width', frame.w);
        node.setAttribute('height', frame.h);
      }
      const [x, y, width, height] = rect;
      for (const [key, value] of Object.entries({ x, y, width, height, opacity: amount })) {
        this.maskImage.setAttribute(key, value);
      }
    }

    place(image, source, rect, opacity = 1) {
      if (!rect || !source?.ready || opacity <= 0) {
        image.hidden = true;
        return;
      }
      if (image.src !== source.url) image.src = source.url;
      const [x, y, width, height] = rect;
      image.style.transform = `translate(${x}px, ${y}px)`;
      image.style.width = width + 'px';
      image.style.height = height + 'px';
      image.style.opacity = opacity === 1 ? '' : String(opacity);
      image.hidden = false;
    }

    drawArtwork(frame, strength, preferred) {
      const bounds = frame.chinaOnly ? painting?.scope?.artBounds ?? painting?.bounds : painting?.bounds;
      const rect = bounds && strength > 0 && rectangle(frame, bounds);
      const file = frame.chinaOnly ? painting?.scope?.image : painting?.image;
      const overview = rect && file && load(file, this.invalidate);
      if (!overview?.ready) {
        if (this.paintingCanvas) this.paintingCanvas.hidden = true;
        return null;
      }
      if (!this.paintingCanvas) {
        this.paintingCanvas = document.createElement('canvas');
        this.paintingCanvas.className = 'atlas-painted-canvas';
        this.node.append(this.paintingCanvas);
        this.paintingContext = this.paintingCanvas.getContext('2d');
      }
      const canvas = this.paintingCanvas;
      const scale = Math.min(devicePixelRatio || 1, 1.75);
      const width = Math.round(frame.w * scale);
      const height = Math.round(frame.h * scale);
      if (canvas.width !== width || canvas.height !== height) {
        canvas.width = width;
        canvas.height = height;
      }
      const ctx = this.paintingContext;
      ctx.setTransform(width / frame.w, 0, 0, height / frame.h, 0, 0);
      ctx.clearRect(0, 0, frame.w, frame.h);
      ctx.imageSmoothingQuality = 'high';
      paintImage(ctx, overview.img, rect, frame, strength);

      const detailOpacity = (frame.detailOpacity ?? smooth(22, 83, frame.scale)) * strength;
      const now = performance.now();
      let active = null;
      let activeArea = 0;
      ctx.save();
      if (frame.land) ctx.clip(frame.land, 'evenodd');
      for (const [name, detail] of Object.entries(painting.details)) {
        const area = detailOpacity > 0 && rectangle(frame, detail.bounds);
        const image = area && load(detail.image, this.invalidate);
        if (!image?.ready) continue;
        if (!this.detailReveals.has(name)) this.detailReveals.set(name, now);
        const reveal = reducedMotion.matches ? 1 : smooth(0, 230, now - this.detailReveals.get(name));
        if (reveal < 1) this.invalidate();
        paintImage(ctx, image.img, area, detailOpacity * reveal);
        const [x, y, w, h] = area;
        const visibleArea = (Math.min(x + w, frame.w) - Math.max(x, 0)) *
          (Math.min(y + h, frame.h) - Math.max(y, 0));
        const score = visibleArea + (preferred === name ? frame.w * frame.h : 0);
        if (score > activeArea) {
          activeArea = score;
          active = patchBounds[name];
        }
      }
      ctx.restore();
      canvas.hidden = false;
      return active;
    }

    draw(frame, settings, preferred, strength = 1) {
      const china = patchBounds.china;
      const overview = china && rectangle(frame, china.bounds);
      const context = rectangle(frame, chinaContext);
      const detail = this.detailAt(frame, preferred);
      const amount = detail ? detail.amount : 0;
      const localImages = new Map();
      if (amount > 0) {
        for (const [id, opacity] of Object.entries(settings)) {
          if (id === 'context' || !layerOrder.includes(id) || opacity <= 0) continue;
          const revision = id === 'panorama' ? panoramaRevision : '';
          localImages.set(id, load(`lab/${detail.name}-${id}.webp${revision}`, this.invalidate));
        }
      }
      const entries = [...localImages.values()];
      const activeDetail = entries.every(entry => entry.settled) && entries.some(entry => entry.ready);
      if (activeDetail) this.updateDetailMask(frame, detail.rect, amount);
      for (const id of layerOrder) {
        const opacity = (settings[id] ?? 0) * strength;
        const bounds = id === 'context' || id === 'panorama' ? context : overview;
        if (!bounds || opacity <= 0) {
          const layer = this.layers.get(id);
          if (layer) layer.wrapper.hidden = true;
          continue;
        }
        const layer = this.layer(id);
        layer.wrapper.hidden = false;
        layer.wrapper.style.opacity = opacity === 1 ? '' : String(opacity);
        const revision = id === 'panorama' ? panoramaRevision : '';
        const filename = id === 'context' ? 'relief-china.webp' : `lab/china-${id}.webp${revision}`;
        const regional = activeDetail ? localImages.get(id) : null;
        const suppressFar = regional?.ready && featheredInk.has(id);
        layer.far.style.maskImage = suppressFar ? `url("#${this.id}")` : '';
        this.place(layer.overview, load(filename, this.invalidate), bounds);
        this.place(layer.local, regional, detail?.rect, amount);
      }
      const artwork = this.drawArtwork(frame, (settings.artwork ?? 0) * strength, preferred);
      return artwork || (activeDetail ? patchBounds[detail.name] : null);
    }

    detailAt(frame, preferred) {
      const blend = smooth(25, 54, frame.scale);
      if (!blend) return null;
      let selected = null;
      for (const [name, { bounds }] of regionalPatches) {
        const rect = rectangle(frame, bounds);
        if (!rect) continue;
        const [x, y, width, height] = rect;
        const u = (frame.w / 2 - x) / width;
        const v = (frame.h / 2 - y) / height;
        const inset = Math.min(u, v, 1 - u, 1 - v);
        if (inset <= -.20) continue;
        const score = inset + (preferred === name ? .26 : 0);
        if (!selected || score > selected.score) {
          selected = { name, rect, score, amount: blend * smooth(-.20, .09, inset) };
        }
      }
      return selected;
    }

    hide() {
      for (const { wrapper } of this.layers.values()) wrapper.hidden = true;
      if (this.paintingCanvas) this.paintingCanvas.hidden = true;
    }
  }

  window.TravelAtlasRelief = Object.freeze({ ReliefStack, projectY, inverseY, layerPresets, smooth });
})();
