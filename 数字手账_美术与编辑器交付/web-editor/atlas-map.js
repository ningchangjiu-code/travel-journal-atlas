(function () {
  'use strict';

  const RAD = Math.PI / 180;
  const WORLD_Y = 180;
  const ASSETS = new URL('assets/atlas/', document.currentScript?.src || document.baseURI);
  const { ReliefStack, projectY: latitudeY, inverseY: latitudeAt, smooth } = window.TravelAtlasRelief;
  const chinaScope = window.TRAVEL_ATLAS_PAINTING.scope;
  const chinaOverviewFrame = projectedBounds(chinaScope.overview);
  const chinaLimit = projectedBounds(chinaScope.bounds);
  const CHINA_MAX_ZOOM = 2.65;
  const CHINA_MAX_DENSITY = 54;
  const EXPLORATION = Object.freeze({
    fadeFromZoom: 10, fadeToZoom: 11.25, showPreciseAt: .62, searchZoom: 15, cityZoom: 12, pickZoom: 12, maxZoom: 19,
    locateDuration: 700, tileLead: 180
  });
  const referenceRegions = new Set(chinaScope.regions);
  const chinaSeaNames = new Set(['渤海', '黄海', '东海', '南海', '台湾海峡', '琼州海峡']);
  const MIN_SCALE = .65;
  const PIN_SPACING = 23;
  const INK_DURATION = 1250;
  const PIN_OFFSETS = [[0, 0], [20, -18], [-20, -17], [20, 18], [-20, 18], [0, -30], [30, 0], [-30, 0], [0, 30], [36, -25], [-36, -25], [36, 25], [-36, 25]];
  const STYLES = {
    sea: '#acd0d1', land: '#eef0de', coast: '#467e77', border: '#627265', water: '#569aa8',
    grid: '#678a8a', text: '#263f3c', oceanText: '#315f6b', pin: '#a68042',
  };
  const WORLD_LABELS = [
    ['北美洲', -111, 56, 1, 'continent'], ['南美洲', -58, -13, 1, 'continent'],
    ['欧洲', 19, 56, 1, 'continent'], ['非洲', 22, 13, 1, 'continent'],
    ['亚洲', 94, 54, 1, 'continent'], ['大洋洲', 137, -26, 1, 'continent'],
    ['南极洲', 10, -77, 1, 'continent'],
    ['北太平洋', -148, 27, 1, 'sea'], ['南太平洋', -130, -26, 1, 'sea'],
    ['大西洋', -36, 4, 1, 'sea'], ['印度洋', 77, -26, 1, 'sea'], ['北冰洋', -13, 79, 2, 'sea'],
  ];
  const FOOTPRINT_PADDING = 13;
  const LABEL_RANKS = [1, 2, 3, 4, 5];
  const WORLD_RANGES = new Set(['落基山脉', '安第斯山脉', '阿尔卑斯山脉', '喜马拉雅山脉']);
  const MAJOR_RIVERS = new Set(['长江', '黄河']);
  const RIVER_STEMS = new Set([...MAJOR_RIVERS, '珠江', '黑龙江', '雅鲁藏布江', '澜沧江']);
  const OVERVIEW_LAKES = new Set(['青海湖', '鄱阳湖', '洞庭湖', '纳木错', '贝加尔湖', '伊塞克湖']);
  const CHINA_SCROLL_LABELS = new Set([
    '天山', '塔里木盆地', '昆仑山脉', '青藏高原', '喜马拉雅山脉', '横断山脉', '秦岭', '黄土高原',
    '东北平原', '华北平原', '四川盆地', '黄河', '长江', '青海湖', '渤海', '黄海', '东海', '南海',
  ]);
  const CHINA_CAPITALS = new Set([
    '北京', '天津', '石家庄', '太原', '呼和浩特', '沈阳', '长春', '哈尔滨', '上海', '南京',
    '杭州', '合肥', '福州', '南昌', '济南', '郑州', '武汉', '长沙', '广州', '南宁', '海口', '重庆',
    '成都', '贵阳', '昆明', '拉萨', '西安', '兰州', '西宁', '银川', '乌鲁木齐', '台北', '香港', '澳门',
  ]);
  const OVERVIEW_CITIES = new Set(['深圳', '厦门', '青岛', '大连', '高雄']);
  const NATIONAL_CITIES = new Set([
    '乌鲁木齐', '拉萨', '兰州', '呼和浩特', '北京', '哈尔滨', '沈阳', '西安', '成都',
    '武汉', '上海', '杭州', '昆明', '广州', '南宁', '海口', '台北', '香港', '澳门'
  ]);
  const LARGE_CITY_OFFSETS = [[1, 0], [-1, 0], [0, -1], [0, 1], [1, -1], [-1, -1], [1, 1], [-1, 1]];
  function cityMarkers(rows) {
    return rows.map(([name, lng, lat]) => ({
      name, lng, lat,
      rank: CHINA_CAPITALS.has(name) ? 1 : OVERVIEW_CITIES.has(name) ? 2 : 3
    }));
  }

  const clamp = (value, min, max) => Math.max(min, Math.min(max, value));
  const normalizeLongitude = lng => ((lng + 180) % 360 + 360) % 360 - 180;
  const nearestLongitude = (lng, center) => center + normalizeLongitude(lng - center);

  function projectedBounds([west, south, east, north]) {
    return [west, latitudeY(north), east, latitudeY(south)];
  }

  function readImage(filename) {
    const image = new Image();
    image.src = new URL(filename, ASSETS).href;
    return image.decode().then(() => image).catch(() => null);
  }

  function loadRegion(name) {
    return new Promise(resolve => {
      const script = document.createElement('script');
      script.src = new URL(`${name}.js`, ASSETS).href;
      script.onload = () => resolve(window.TRAVEL_ATLAS_REGIONS?.[name]);
      script.onerror = () => resolve(null);
      document.head.append(script);
    });
  }

  function projectedRing(ring, arcs, fill, shore) {
    const points = [];
    let minimumX = Infinity;
    let maximumX = -Infinity;
    for (const arcIndex of ring) {
      const forward = arcIndex >= 0;
      const arc = arcs[forward ? arcIndex : ~arcIndex];
      for (let index = 0; index < arc.length; index++) {
        const [x, y] = arc[forward ? index : arc.length - index - 1];
        const previous = points[points.length - 1];
        const unwrapped = previous ? nearestLongitude(x, previous[0]) : x;
        if (previous && previous[0] === unwrapped && previous[1] === y) continue;
        minimumX = Math.min(minimumX, unwrapped);
        maximumX = Math.max(maximumX, unwrapped);
        points.push([unwrapped, y]);
      }
    }
    if (points.length === 0) return;
    const [firstX, firstY] = points[0];
    const [lastX] = points[points.length - 1];
    // The Antarctica coastline winds around the globe. Close its fill at the pole.
    const circlesPole = Math.abs(lastX - firstX) > 180;
    const firstCopy = Math.ceil((-180 - maximumX) / 360);
    const lastCopy = Math.floor((180 - minimumX) / 360);
    for (let copy = firstCopy; copy <= lastCopy; copy++) {
      const offset = copy * 360;
      for (const [index, [x, y]] of points.entries()) {
        if (index === 0) {
          fill.moveTo(x + offset, y);
          shore?.moveTo(x + offset, y);
        } else {
          fill.lineTo(x + offset, y);
          shore?.lineTo(x + offset, y);
        }
      }
      if (circlesPole) {
        const pole = latitudeY(firstY > 0 ? -90 : 90);
        fill.lineTo(lastX + offset, pole);
        fill.lineTo(firstX + offset, pole);
      } else shore?.closePath();
      fill.closePath();
    }
  }

  function geographicLine(path, line, closed = false) {
    line.forEach(([x, lat], index) => {
      const y = latitudeY(lat);
      if (index === 0) path.moveTo(x, y);
      else path.lineTo(x, y);
    });
    if (closed) path.closePath();
  }

  function buildGeography(data) {
    const { scale, translate } = data.transform;
    const arcs = data.arcs.map(arc => {
      let x = 0;
      let y = 0;
      return arc.map(([dx, dy]) => {
        x += dx;
        y += dy;
        return [x * scale[0] + translate[0], latitudeY(y * scale[1] + translate[1])];
      });
    });
    const land = new Path2D();
    const coastline = new Path2D();
    data.land.forEach(polygon => polygon.forEach(ring => projectedRing(ring, arcs, land, coastline)));

    const usedArcs = new Map();
    const chinaLand = new Path2D();
    for (const [id, polygons] of data.countries) {
      for (const polygon of polygons) for (const ring of polygon) for (const index of ring) {
        const key = index < 0 ? ~index : index;
        if (!usedArcs.has(key)) usedArcs.set(key, new Set());
        usedArcs.get(key).add(id);
      }
      if (referenceRegions.has(String(id))) {
        polygons.forEach(polygon => polygon.forEach(ring => projectedRing(ring, arcs, chinaLand)));
      }
    }

    const borders = new Path2D();
    for (const [id, adjoining] of usedArcs) {
      if (adjoining.size < 2) continue;
      arcs[id].forEach(([x, y], index) => {
        if (index === 0) borders.moveTo(x, y);
        else borders.lineTo(x, y);
      });
    }

    const lakes = data.lakes.map(tier => {
      const shape = new Path2D();
      tier.forEach(polygon => polygon.forEach(ring => geographicLine(shape, ring, true)));
      return shape;
    });
    const rivers = data.rivers.map(tier => {
      const shape = new Path2D();
      tier.forEach(line => geographicLine(shape, line));
      return shape;
    });
    return { land, chinaLand, coastline, borders, lakes, rivers, labels: WORLD_LABELS };
  }

  function pathsForRegion(data) {
    const makeLines = (lines, closed = false) => {
      const path = new Path2D();
      for (const line of lines) geographicLine(path, line, closed);
      return path;
    };
    const group = (features, polygons) => LABEL_RANKS.map(rank => {
      const shapes = features.filter(feature => Math.min(5, feature[1]) === rank).flatMap(feature => feature[2]);
      return makeLines(polygons ? shapes.flat() : shapes, polygons);
    });
    const regional = data.extent[0] > -180;
    const stems = regional ? data.rivers.filter(([name]) => RIVER_STEMS.has(name)) : [];
    const rivers = regional ? data.rivers.filter(([name]) => !RIVER_STEMS.has(name)) : data.rivers;
    return {
      extent: data.extent,
      land: makeLines(data.land.flat(), true),
      coastline: makeLines(data.coast),
      borders: makeLines(data.borders),
      admin: makeLines(data.admin || []),
      lakes: group(data.lakes, true),
      rivers: group(rivers, false),
      stems: stems.flatMap(([name, , lines]) => lines.map(line => ({
        samples: projectRiverStem(line),
        emphasis: MAJOR_RIVERS.has(name) ? 1 : .72,
      }))).sort((a, b) => a.emphasis - b.emphasis),
      labels: data.labels,
    };
  }

  function projectRiverStem(line) {
    let length = 0;
    const points = line.map(([x, lat]) => [x, latitudeY(lat)]);
    const samples = points.map(([x, y], index) => {
      const before = points[Math.max(index - 1, 0)];
      const after = points[Math.min(index + 1, points.length - 1)];
      length += Math.hypot(x - before[0], y - before[1]);
      const tangentX = after[0] - before[0];
      const tangentY = after[1] - before[1];
      const magnitude = Math.hypot(tangentX, tangentY) || 1;
      return { x, y, nx: -tangentY / magnitude, ny: tangentX / magnitude, distance: length };
    });
    return samples.map(({ distance, ...sample }) => ({ ...sample, progress: distance / (length || 1) }));
  }

  function riverBand(samples, width, spread = 0) {
    const path = new Path2D();
    const edge = (sample, side) => {
      const { x, y, nx, ny, progress } = sample;
      const half = width * (.22 + .74 * progress ** .82) + spread;
      return [x + nx * half * side, y + ny * half * side];
    };
    path.moveTo(...edge(samples[0], 1));
    for (const sample of samples) path.lineTo(...edge(sample, 1));
    for (let index = samples.length - 1; index >= 0; index--) path.lineTo(...edge(samples[index], -1));
    path.closePath();
    return path;
  }

  function intersects(a, b) {
    return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
  }

  function worldVector({ lat, lng }) {
    const latitude = lat * RAD;
    const longitude = lng * RAD;
    return [Math.cos(latitude) * Math.cos(longitude), Math.cos(latitude) * Math.sin(longitude), Math.sin(latitude)];
  }

  function routeSegments(stops) {
    return stops.slice(1).map((stop, index) => {
      const start = stops[index];
      const from = worldVector(start);
      const to = worldVector(stop);
      const angle = Math.acos(clamp(from.reduce((dot, coordinate, index) => dot + coordinate * to[index], 0), -1, 1));
      const scale = Math.sin(angle);
      if (Math.abs(scale) < 0.00001) return [start, stop];
      const steps = Math.ceil(angle / (1.5 * RAD));
      const points = [start];
      for (let step = 1; step < steps; step++) {
        const progress = step / steps;
        const firstWeight = Math.sin((1 - progress) * angle) / scale;
        const secondWeight = Math.sin(progress * angle) / scale;
        const [x, y, z] = from.map((coordinate, index) => firstWeight * coordinate + secondWeight * to[index]);
        points.push({ lng: Math.atan2(y, x) / RAD, lat: Math.atan2(z, Math.hypot(x, y)) / RAD });
      }
      return [...points, stop];
    });
  }

  function validLocation(location) {
    return location && Number.isFinite(location.lat) && Number.isFinite(location.lng)
      && Math.abs(location.lat) <= 90 && Math.abs(location.lng) <= 180;
  }

  function longitudeBounds(stops) {
    const longitudes = stops.map(stop => normalizeLongitude(stop.lng)).sort((first, second) => first - second);
    let largestGap = -1;
    let left = longitudes[0];
    for (const [index, current] of longitudes.entries()) {
      const next = longitudes[index + 1] ?? longitudes[0] + 360;
      const gap = next - current;
      if (gap > largestGap) {
        largestGap = gap;
        left = next;
      }
    }
    return { left, right: left + 360 - largestGap };
  }

  function chinaRouteSegments(stops, isVisible) {
    const lines = [];
    let line = [];
    for (const stop of stops) {
      if (isVisible(stop)) line.push(stop);
      else {
        lines.push(...routeSegments(line));
        line = [];
      }
    }
    return [...lines, ...routeSegments(line)];
  }

  class TravelAtlasMap {
    constructor(container, {
      onSelect, onGroup, onCity, onPick, onOutsidePick, onZoomLimits, onMode, onRoadUnavailable,
      scaleIndicator, attribution, streetAttribution, provinceCenters
    } = {}) {
      this.container = container;
      this.callbacks = { onSelect, onGroup, onCity, onPick, onOutsidePick, onZoomLimits, onMode, onRoadUnavailable };
      this.scaleIndicator = scaleIndicator;
      this.attribution = attribution;
      this.streetAttribution = streetAttribution;
      this.provinceCenters = provinceCenters ?? {};
      this.scope = 'china';
      this.chinaCities = cityMarkers(Array.isArray(window.TRAVEL_ATLAS_CITIES) ? window.TRAVEL_ATLAS_CITIES : []);
      this.cityHits = [];
      this.regions = {};
      this.regionLoads = {};
      this.relief = {};
      this.reliefLoads = {};
      this.baseNeedsDrawing = true;
      this.locations = new Map();
      this.pins = new Map();
      this.routes = [];
      this.pointers = new Map();
      this.picking = false;
      this.requestedFrame = 0;
      this.animation = 0;
      this.prefersReducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
      this.container.classList.add('travel-map');
      this.container.dataset.scope = this.scope;
      this.container.tabIndex = 0;
      this.container.setAttribute('role', 'region');
      if (!this.container.hasAttribute('aria-label')) this.container.setAttribute('aria-label', '旅行地图。方向键移动，加减键缩放。');

      this.baseCanvas = document.createElement('canvas');
      this.baseCanvas.setAttribute('aria-hidden', 'true');
      this.baseCanvas.className = 'travel-map__base';
      this.baseContext = this.baseCanvas.getContext('2d', { alpha: false });
      const artNode = document.createElement('div');
      artNode.className = 'travel-map__art';
      this.art = new ReliefStack(artNode, () => this.invalidateBase());
      this.geographyCanvas = document.createElement('canvas');
      this.geographyCanvas.setAttribute('aria-hidden', 'true');
      this.geographyCanvas.className = 'travel-map__geography';
      this.geographyContext = this.geographyCanvas.getContext('2d');
      this.canvas = document.createElement('canvas');
      this.canvas.setAttribute('aria-hidden', 'true');
      this.canvas.className = 'travel-map__surface';
      this.context = this.canvas.getContext('2d');
      this.pinLayer = document.createElement('div');
      this.pinLayer.className = 'travel-map__pins';
      this.container.append(this.baseCanvas, artNode, this.geographyCanvas, this.canvas, this.pinLayer);
      this.container.addEventListener('focusin', event => {
        if (event.target.matches('.travel-map__pin')) this.announceMapState(`${event.target.getAttribute('aria-label')}，足迹点。按回车打开地点回忆。`);
      });
      this.cityBrowser = document.getElementById('map-cities');
      this.mapFeedback = document.getElementById('map-feedback');
      this.cityBrowser?.addEventListener('change', () => {
        const city = this.chinaCities.find(item => item.name === this.cityBrowser.value);
        if (!city) return;
        this.callbacks.onCity?.(city);
        this.announceMapState(`正在查看${city.name}。`);
        this.cityBrowser.value = '';
      });
      if (window.TravelAtlasStreetTiles && /^https?:$/.test(location.protocol)) {
        this.streetTiles = new window.TravelAtlasStreetTiles(container, () => this.invalidateBase());
      }
      this.geography = buildGeography(window.TRAVEL_ATLAS_GEOGRAPHY);
      this.resizeObserver = new ResizeObserver(() => this.resize());
      this.resizeObserver.observe(this.container);
      this.resize();
      this.bindInput();

      this.loadRegion('china');
    }

    announceMapState(message) {
      if (!this.mapFeedback || this.mapFeedback.textContent === message) return;
      this.mapFeedback.textContent = '';
      requestAnimationFrame(() => { this.mapFeedback.textContent = message; });
    }

    loadRelief(filename, key) {
      if (this.reliefLoads[key]) return this.reliefLoads[key];
      this.reliefLoads[key] = readImage(filename).then(image => {
        if (image) this.relief[key] = image;
        this.invalidateBase();
        return image;
      });
      return this.reliefLoads[key];
    }

    loadRegion(scope) {
      this.regionLoads[scope] ??= loadRegion(scope).then(data => {
        if (data) {
          const region = pathsForRegion(data);
          if (scope === 'china') {
            if (!this.chinaCities.length) this.chinaCities = cityMarkers(region.labels.filter(row => row[4] === 'city'));
            region.labels = region.labels.filter(([name, lng, lat, , kind]) =>
              kind === 'sea' ? chinaSeaNames.has(name) : !['country', 'city'].includes(kind) && this.onChinaLand({ lng, lat }, true));
          }
          this.regions[scope] = region;
        }
        this.invalidateBase();
      });
      if (scope === 'world') {
        this.loadRelief('relief-world-preview.webp', 'preview');
        this.loadRelief('relief-world.webp', 'world');
        this.loadRelief('relief-world-painting.webp', 'worldPainting');
      }
    }

    connectOnline() {
      if (this.online) return Promise.resolve(this.online);
      if (this.onlineConnection) return this.onlineConnection;
      if (!window.loadTravelAMap) return Promise.resolve(null);
      const { x, y, scale } = this.camera;
      const initialView = {
        center: [normalizeLongitude(x), latitudeAt(y)],
        zoom: Math.log2(360 * this.baseRatio * scale / 256),
      };
      this.onlineConnection = window.loadTravelAMap(this.container, initialView).then(online => {
        this.online = online;
        this.invalidateBase();
        return online;
      }).catch(() => null).finally(() => { this.onlineConnection = null; });
      return this.onlineConnection;
    }

    updateRoads(ratio) {
      const { x, y } = this.camera;
      const lng = normalizeLongitude(x);
      const lat = latitudeAt(y);
      const china = this.scope === 'china';
      const progress = china ? this.handover(this.camera.scale)
        : this.online?.inChina(lng, lat) ? smooth(390, 740, ratio) : 0;
      let source = '';
      if (progress > 0 && !this.preparingRoadCamera) {
        if (this.online) {
          source = 'amap';
          const last = this.roadCamera;
          if (!last || last.lng !== lng || last.lat !== lat || last.pixelsPerDegree !== ratio) {
            this.roadCamera = { lng, lat, pixelsPerDegree: ratio };
            this.online.sync(this.roadCamera);
          }
        } else if (china && this.streetTiles) {
          const { ready, failed } = this.streetTiles.draw(this.streetView(this.camera), this.roadSource === 'street');
          if (ready) source = 'street';
          if (failed && !this.streetFailed) {
            this.stopFlight();
            const camera = this.camera;
            this.camera = this.boundedCamera(camera.x, camera.y, this.artCeiling());
            this.callbacks.onRoadUnavailable?.();
            this.invalidateBase();
          }
          this.streetFailed = failed;
        }
      }
      if (progress === 0) this.streetFailed = false;
      const opacity = source ? progress : 0;
      if (opacity !== this.roadOpacity || source !== this.roadSource) {
        this.roadOpacity = opacity;
        this.roadSource = source;
        this.container.style.setProperty('--road-opacity', String(source === 'amap' ? opacity : 0));
        this.container.style.setProperty('--street-opacity', String(source === 'street' ? opacity : 0));
        this.container.style.setProperty('--geography-opacity', String(1 - smooth(0, .6, opacity)));
        if (this.attribution) {
          this.attribution.hidden = source === 'street';
          this.attribution.textContent = source === 'amap' && opacity >= EXPLORATION.showPreciseAt ? '高德地图' :
            china ? '山水原画 · Natural Earth' : 'Natural Earth · 地形数据';
        }
        if (this.streetAttribution) this.streetAttribution.hidden = source !== 'street';
      }
      const mode = opacity >= EXPLORATION.showPreciseAt ? 'exploration' : china ? 'art' : 'world';
      if (mode !== this.container.dataset.mode) {
        this.container.dataset.mode = mode;
        this.callbacks.onMode?.(mode);
        const description = mode === 'exploration' ? (source === 'street' ? '街道地图' : '在线地图') : mode === 'world' ? '世界手绘地图' : '中国手绘地图';
        this.announceMapState(`已切换至${description}。`);
      }
    }

    home(scope = this.scope) {
      if (scope === 'world') {
        const ratio = (this.width - 8) / 360;
        return { x: 0, y: 0, scale: ratio / this.baseRatio };
      }
      const [west, top, east, bottom] = chinaOverviewFrame;
      const mobile = this.width < 640;
      const marginLeft = mobile ? 16 : Math.min(166, this.width * .116);
      const marginRight = mobile ? 16 : Math.min(74, this.width * .055);
      const marginTop = mobile ? 94 : 102;
      const marginBottom = 58;
      const stretch = this.chinaStretch();
      const ratio = Math.min((this.width - marginLeft - marginRight) / (east - west),
        (this.height - marginTop - marginBottom) / ((bottom - top) * stretch));
      return {
        x: (west + east) / 2 - (marginLeft - marginRight) / (2 * ratio),
        y: (top + bottom) / 2 - (marginTop - marginBottom) / (2 * ratio * stretch),
        scale: ratio / this.baseRatio,
      };
    }

    setScope(scope) {
      if (scope === this.scope || !['china', 'world'].includes(scope)) return;
      this.scope = scope;
      this.container.dataset.scope = scope;
      this.stopFlight();
      this.camera = this.home();
      this.isOverview = true;
      this.loadRegion(scope);
      this.roadOpacity = undefined;
      this.invalidateBase();
    }

    chinaStretch() {
      return clamp(this.height / this.width, .87, 1.27);
    }

    stretchAt(scale) {
      if (this.scope === 'china') {
        const stretch = this.chinaStretch();
        return this.online || this.streetTiles ? stretch + (1 - stretch) * this.handover(scale) : stretch;
      }
      const worldStretch = clamp(this.height / this.width, .6, 1.25);
      const progress = clamp((scale / this.home('world').scale - 1) / 1.15, 0, 1);
      return worldStretch + (1 - worldStretch) * progress;
    }

    setArtworkView(enabled) {
      this.artworkView = enabled;
      this.pinLayer.hidden = enabled;
      this.invalidate();
    }

    limitScale(scale) {
      if (this.scope === 'china') {
        const floor = this.home().scale;
        const ceiling = this.online || this.streetTiles ? this.scaleForZoom(EXPLORATION.maxZoom) : this.artCeiling();
        return clamp(scale, floor, ceiling);
      }
      return clamp(scale, MIN_SCALE, (this.online ? 65000 : 1750) / this.baseRatio);
    }

    artCeiling() {
      const floor = this.home('china').scale;
      return Math.max(floor, Math.min(floor * CHINA_MAX_ZOOM, CHINA_MAX_DENSITY / this.baseRatio));
    }

    handover(scale) {
      return smooth(EXPLORATION.fadeFromZoom, EXPLORATION.fadeToZoom, Math.log2(scale / this.scaleForZoom(0)));
    }

    scaleForZoom(zoom) {
      return 256 * 2 ** zoom / (360 * this.baseRatio);
    }

    streetView({ x, y, scale }) {
      return { x, y, ratio: this.baseRatio * scale, width: this.width, height: this.height, dpr: this.dpr };
    }

    locate(location, { offsetX = 0, offsetY = 0, picking = false, panorama = false, geographicOnly = false, immediate = false } = {}) {
      const zoom = picking ? EXPLORATION.pickZoom : location.cityTarget ? EXPLORATION.cityZoom : EXPLORATION.searchZoom;
      const target = panorama ? Math.min(this.artCeiling(), this.home('china').scale * 1.95)
        : geographicOnly ? Math.max(this.camera.scale, 160 / this.baseRatio)
          : Math.max(this.camera.scale, this.scaleForZoom(zoom));
      const scale = this.limitScale(target);
      const ratio = this.baseRatio * scale;
      const next = {
        x: nearestLongitude(location.lng, this.camera.x) - offsetX / ratio,
        y: latitudeY(location.lat) - offsetY / (ratio * this.stretchAt(scale)), scale,
      };
      const prepare = !panorama && !geographicOnly && (this.online || this.streetTiles) && this.scope === 'china'
        && (this.roadOpacity ?? 0) < EXPLORATION.showPreciseAt;
      if (immediate) {
        this.isOverview = false;
        this.stopFlight();
        this.changeCamera(next.x, next.y, next.scale);
      } else this.flyTo(next, EXPLORATION.locateDuration);
      if (prepare) {
        const destination = this.boundedCamera(next.x, next.y, next.scale);
        this.roadCamera = {
          lng: normalizeLongitude(destination.x), lat: latitudeAt(destination.y), pixelsPerDegree: ratio
        };
        if (this.online) this.online.sync(this.roadCamera);
        else this.streetTiles.prepare(this.streetView(destination));
        // Give the destination tiles the duration of the art camera animation to render.
        const duration = immediate || this.prefersReducedMotion.matches ? 320 : EXPLORATION.locateDuration;
        this.preparingRoadCamera = setTimeout(() => {
          this.preparingRoadCamera = null;
          this.invalidateBase();
        }, duration + EXPLORATION.tileLead);
      }
    }

    onChinaLand({ lng, lat }, nearShore = false) {
      const [west, top, east, bottom] = chinaLimit;
      const y = latitudeY(lat);
      if (lng < west || lng > east || y < top || y > bottom) return false;
      const ctx = this.baseContext;
      ctx.save();
      ctx.resetTransform();
      const path = this.geography.chinaLand;
      ctx.lineWidth = .19;
      const inside = ctx.isPointInPath(path, lng, y, 'evenodd') ||
        (nearShore && ctx.isPointInStroke(path, lng, y));
      ctx.restore();
      return inside;
    }

    showsLocation(location) {
      return this.scope === 'world' || this.onChinaLand(location, true);
    }

    render({ locations = [], routes = [], selectedId = null } = {}) {
      this.locations = new Map(locations.filter(validLocation)
        .map(location => [location.id, { ...location, china: this.onChinaLand(location, true) }]));
      this.selectedId = selectedId;
      const previous = new Map(this.routes.map(route => [route.id, route]));
      const began = performance.now();
      this.routes = routes.map(route => {
        const stops = route.locationIds.map(id => this.locations.get(id)).filter(Boolean);
        if (stops.length < 2) return null;
        const overviewStops = (route.overviewIds ?? []).map(id => this.locations.get(id)).filter(Boolean);
        const signature = [...stops, ...overviewStops].map(stop => `${stop.id}/${stop.lng}/${stop.lat}`).join('|');
        const active = route.active === true;
        const existing = previous.get(route.id);
        if (existing?.signature === signature) {
          return { ...existing, active, began: active && !existing.active ? began : existing.began };
        }
        return {
          id: route.id, signature, active, began,
          segments: routeSegments(stops),
          chinaSegments: chinaRouteSegments(stops, stop => stop.china),
          overviewSegments: overviewStops.length > 1 ? [overviewStops] : [],
        };
      }).filter(Boolean).sort((first, second) => Number(first.active) - Number(second.active));

      for (const [id, pin] of this.pins) {
        if (this.locations.has(id)) continue;
        pin.remove();
        this.pins.delete(id);
      }
      for (const [id, location] of this.locations) {
        let pin = this.pins.get(id);
        if (!pin) {
          pin = document.createElement('button');
          pin.type = 'button';
          pin.className = 'travel-map__pin';
          pin.dataset.locationId = id;
          const point = document.createElement('span');
          point.className = 'travel-map__pin-point';
          const label = document.createElement('span');
          label.className = 'travel-map__pin-label';
          pin.append(point, label);
          pin.addEventListener('click', () => {
            if (this.picking) return;
            if (pin.cluster?.length > 1) this.callbacks.onGroup?.(pin.cluster);
            else this.callbacks.onSelect?.(id);
          });
          pin.addEventListener('focus', () => {
            if (pin.hidden || this.picking) return;
            const rect = pin.getBoundingClientRect();
            const frame = this.container.getBoundingClientRect();
            if (rect.left < frame.left || rect.right > frame.right || rect.top < frame.top || rect.bottom > frame.bottom) this.focus(id);
          });
          this.pinLayer.append(pin);
          this.pins.set(id, pin);
        }
        pin.lastElementChild.textContent = location.name;
        pin.title = location.name;
        pin.firstElementChild.textContent = location.count || '';
        pin.classList.toggle('is-aggregate', Boolean(location.count));
        pin.classList.toggle('is-preview', location.preview === true);
        pin.style.setProperty('--map-pin-color', location.color || STYLES.pin);
        const selected = id === this.selectedId;
        pin.classList.toggle('is-selected', selected);
        pin.setAttribute('aria-pressed', String(selected));
        pin.tabIndex = this.picking ? -1 : 0;
      }
      this.invalidate();
    }

    focus(id, { offsetX = 0, offsetY = 0 } = {}) {
      const location = this.locations.get(id);
      if (!location || !this.showsLocation(location)) return false;
      const targetScale = this.limitScale(Math.max(34 / this.baseRatio, this.camera.scale));
      const ratio = this.baseRatio * targetScale;
      this.flyTo({
        x: nearestLongitude(location.lng, this.camera.x) - offsetX / ratio,
        y: latitudeY(location.lat) - offsetY / (ratio * this.stretchAt(targetScale)),
        scale: targetScale,
      });
      return true;
    }

    fitLocations(ids) {
      const stops = ids.map(id => this.locations.get(id)).filter(stop => stop && this.showsLocation(stop));
      if (!stops.length) return false;
      if (stops.length === 1 || !this.width) return this.focus(stops[0].id);
      const { left, right } = longitudeBounds(stops);
      const vertical = stops.map(stop => latitudeY(stop.lat));
      const top = Math.min(...vertical);
      const bottom = Math.max(...vertical);
      const marginX = Math.min(88, this.width * .13);
      const marginY = Math.min(88, this.height * .15);
      const scaleX = (this.width - marginX * 2) / (this.baseRatio * Math.max(right - left, 1));
      const scaleY = (this.height - marginY * 2) / (this.baseRatio * Math.max(bottom - top, 1));
      this.flyTo({
        x: nearestLongitude((left + right) / 2, this.camera.x),
        y: (top + bottom) / 2,
        scale: this.limitScale(Math.min(scaleX, scaleY, 90 / this.baseRatio)),
      });
      return true;
    }

    zoom(factor) {
      this.isOverview = false;
      const scale = this.zoomScale(factor);
      const selected = this.locations.get(this.selectedId);
      const crossesIntoStreets = this.scope === 'china' && this.camera.scale <= this.artCeiling() && this.handover(scale) > 0;
      const target = selected && crossesIntoStreets ? {
        x: nearestLongitude(selected.lng, this.camera.x), y: latitudeY(selected.lat), scale
      } : { ...this.camera, scale };
      this.flyTo(target, 280);
    }

    zoomScale(factor) {
      const current = this.camera.scale;
      const requested = this.limitScale(current * factor);
      if (this.scope !== 'china' || !(this.online || this.streetTiles)) return requested;
      const ceiling = this.artCeiling();
      const road = this.scaleForZoom(EXPLORATION.fadeToZoom);
      const roadStart = this.scaleForZoom(EXPLORATION.fadeFromZoom);
      // The fixed-resolution painting stops at its useful scale before the street map takes over.
      if (current <= ceiling && requested > ceiling) return current < ceiling * .91 ? ceiling : Math.max(requested, road);
      if (current > ceiling && requested < roadStart && factor < 1) return Math.min(ceiling, requested);
      return requested;
    }

    reset() {
      const target = this.home();
      this.flyTo({ ...target, x: nearestLongitude(target.x, this.camera.x) });
      this.isOverview = true;
    }

    setPicking(picking) {
      this.picking = Boolean(picking);
      this.container.classList.toggle('is-picking', this.picking);
      for (const pin of this.pins.values()) pin.tabIndex = this.picking ? -1 : 0;
      if (this.picking) this.container.focus({ preventScroll: true });
      this.invalidate();
    }

    invalidate() {
      if (this.requestedFrame) return;
      this.requestedFrame = requestAnimationFrame(() => {
        this.requestedFrame = 0;
        this.draw();
      });
    }

    invalidateBase() {
      this.baseNeedsDrawing = true;
      this.invalidate();
    }

    resize() {
      const width = this.container.clientWidth;
      const height = this.container.clientHeight;
      if (width < 1 || height < 1) return;
      const previousRatio = this.baseRatio;
      this.width = width;
      this.height = height;
      this.dpr = Math.min(devicePixelRatio || 1, 2);
      this.baseRatio = width / 360;
      if (!this.camera || this.isOverview) {
        this.stopFlight();
        this.camera = this.home();
        this.isOverview = true;
      } else {
        this.camera = this.boundedCamera(this.camera.x, this.camera.y, this.camera.scale * previousRatio / this.baseRatio);
      }
      for (const canvas of [this.baseCanvas, this.geographyCanvas, this.canvas]) {
        canvas.width = Math.round(width * this.dpr);
        canvas.height = Math.round(height * this.dpr);
      }
      this.roadCamera = null;
      this.invalidateBase();
    }

    boundedCamera(x, y, requestedScale) {
      const scale = this.limitScale(requestedScale);
      if (this.scope === 'world') return { x, y: clamp(y, -WORLD_Y, WORLD_Y), scale };
      const home = this.home();
      if (scale <= home.scale + .0001) return home;
      const [west, top, east, bottom] = chinaLimit;
      const ratio = this.baseRatio * scale;
      const halfWidth = this.width / (2 * ratio);
      const halfHeight = this.height / (2 * ratio * this.stretchAt(scale));
      return {
        x: west + halfWidth <= east - halfWidth ? clamp(x, west + halfWidth, east - halfWidth) : home.x,
        y: top + halfHeight <= bottom - halfHeight ? clamp(y, top + halfHeight, bottom - halfHeight) : home.y,
        scale,
      };
    }

    changeCamera(x, y, scale) {
      this.camera = this.boundedCamera(x, y, scale);
      if (!this.online && this.camera.scale >= (this.scope === 'china' ? this.artCeiling() : 350 / this.baseRatio)
          && performance.now() >= (this.nextOnlineAttempt ?? 0)) {
        this.nextOnlineAttempt = performance.now() + 12000;
        void this.connectOnline();
      }
      this.invalidateBase();
    }

    flyTo(target, duration = 820) {
      this.isOverview = false;
      const start = this.camera;
      const distance = Math.hypot(start.x - target.x, start.y - target.y);
      const middleScale = this.scope === 'world' && distance > 27
        ? Math.min(start.scale, target.scale, Math.max(1, 9 / this.baseRatio)) : null;
      this.animateCamera(duration, ease => {
        let scale = start.scale * (target.scale / start.scale) ** ease;
        if (middleScale) {
          const weight = Math.sin(Math.PI * ease) ** 2;
          scale = scale * (1 - weight) + middleScale * weight;
        }
        this.changeCamera(start.x + (target.x - start.x) * ease, start.y + (target.y - start.y) * ease, scale);
      });
    }

    animateCamera(duration, update) {
      this.stopFlight();
      if (this.prefersReducedMotion.matches) {
        update(1);
        return;
      }
      if (window.gsap) {
        const position = { progress: 0 };
        this.flightTween = window.gsap.to(position, {
          progress: 1, duration: duration / 1000, ease: 'power2.inOut',
          onUpdate: () => update(position.progress),
          onComplete: () => { this.flightTween = null; }
        });
        return;
      }
      const startTime = performance.now();
      const frame = now => {
        const time = clamp((now - startTime) / duration, 0, 1);
        update(time * time * (3 - 2 * time));
        this.animation = time < 1 ? requestAnimationFrame(frame) : 0;
      };
      this.animation = requestAnimationFrame(frame);
    }

    stopFlight() {
      this.flightTween?.kill();
      this.flightTween = null;
      cancelAnimationFrame(this.animation);
      this.animation = 0;
      clearTimeout(this.preparingRoadCamera);
      this.preparingRoadCamera = null;
    }

    point(event) {
      const rect = this.container.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    }

    projectedAt(point) {
      const ratio = this.baseRatio * this.camera.scale;
      return {
        x: this.camera.x + (point.x - this.width / 2) / ratio,
        y: this.camera.y + (point.y - this.height / 2) / (ratio * this.stretchAt(this.camera.scale)),
      };
    }

    pick(point) {
      if (this.roadOpacity >= EXPLORATION.showPreciseAt) {
        const position = this.projectedAt(point);
        const location = this.roadSource === 'amap' ? this.online.unproject(point)
          : { lat: latitudeAt(position.y), lng: position.x };
        this.callbacks.onPick?.({ ...location, lng: normalizeLongitude(location.lng) });
        return;
      }
      if (this.scope === 'china' && (this.preparingRoadCamera || this.camera.scale > this.artCeiling())) return;
      const city = this.cityAt(point);
      if (city && !this.picking) {
        this.callbacks.onCity?.(city);
        return;
      }
      const position = this.projectedAt(point);
      if (position.y < latitudeY(90) || position.y > latitudeY(-90)) return;
      const location = city ? { lat: city.lat, lng: city.lng }
        : { lat: latitudeAt(position.y), lng: normalizeLongitude(position.x) };
      if (!this.showsLocation(location)) {
        this.callbacks.onOutsidePick?.();
        return;
      }
      this.callbacks.onPick?.({ ...location, approximate: this.scope === 'china' });
    }

    cityAt({ x, y }) {
      return this.cityHits.find(({ box }) => box && x >= box.left - 3 && x <= box.right + 3
        && y >= box.top - 3 && y <= box.bottom + 3)
        ?? this.cityHits.reduce((closest, city) => {
          if (!city.box && city.rank === 3) return closest;
          const distance = Math.hypot(x - city.x, y - city.y);
          return distance <= 10 && (!closest || distance < Math.hypot(x - closest.x, y - closest.y)) ? city : closest;
        }, null);
    }

    bindInput() {
      const surface = this.container;
      surface.addEventListener('wheel', event => {
        if (!this.width) return;
        this.isOverview = false;
        event.preventDefault();
        this.stopFlight();
        const point = this.point(event);
        const position = this.projectedAt(point);
        const delta = event.deltaMode === 1 ? event.deltaY * 16 : event.deltaY;
        if (!delta) return;
        const scale = this.zoomScale(Math.exp(clamp(-delta * .0022, -.6, .6)));
        const ratio = this.baseRatio * scale;
        this.changeCamera(position.x - (point.x - this.width / 2) / ratio, position.y - (point.y - this.height / 2) / (ratio * this.stretchAt(scale)), scale);
      }, { passive: false });

      surface.addEventListener('pointerdown', event => {
        if (event.button !== 0 || event.target.closest('button') || this.pointers.size >= 2) return;
        this.stopFlight();
        this.isOverview = false;
        surface.setPointerCapture(event.pointerId);
        const point = this.point(event);
        this.pointers.set(event.pointerId, { start: point, point });
        if (this.pointers.size === 1) this.dragged = false;
        else this.dragged = true;
      });

      surface.addEventListener('pointermove', event => {
        const pointer = this.pointers.get(event.pointerId);
        if (!pointer) {
          const hoverCity = !this.artworkView && !this.picking && event.pointerType !== 'touch'
            && Boolean(this.cityAt(this.point(event)));
          surface.classList.toggle('is-city-hover', hoverCity);
          return;
        }
        const next = this.point(event);
        if (this.pointers.size === 2) {
          const other = [...this.pointers.values()].find(candidate => candidate !== pointer).point;
          const before = this.projectedAt({ x: (pointer.point.x + other.x) / 2, y: (pointer.point.y + other.y) / 2 });
          const previousDistance = Math.hypot(pointer.point.x - other.x, pointer.point.y - other.y);
          const nextDistance = Math.hypot(next.x - other.x, next.y - other.y);
          const scale = this.zoomScale(nextDistance / Math.max(previousDistance, 1));
          const ratio = this.baseRatio * scale;
          this.changeCamera(before.x - ((next.x + other.x) / 2 - this.width / 2) / ratio, before.y - ((next.y + other.y) / 2 - this.height / 2) / (ratio * this.stretchAt(scale)), scale);
        } else {
          const distance = Math.hypot(next.x - pointer.start.x, next.y - pointer.start.y);
          if (distance > 5) this.dragged = true;
          if (this.dragged) {
            const { x, y, scale } = this.camera;
            const ratio = this.baseRatio * scale;
            this.changeCamera(x - (next.x - pointer.point.x) / ratio, y - (next.y - pointer.point.y) / (ratio * this.stretchAt(scale)), scale);
          }
        }
        pointer.point = next;
        surface.classList.toggle('is-dragging', this.dragged);
      });

      const release = event => {
        if (!this.pointers.delete(event.pointerId)) return;
        if (this.pointers.size) return;
        surface.classList.remove('is-dragging');
        if (!this.artworkView && !this.dragged && event.type === 'pointerup') this.pick(this.point(event));
      };
      surface.addEventListener('pointerup', release);
      surface.addEventListener('pointercancel', release);
      surface.addEventListener('lostpointercapture', release);
      surface.addEventListener('pointerleave', () => surface.classList.remove('is-city-hover'));
      surface.addEventListener('keydown', event => {
        if (event.target !== surface) return;
        const directions = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };
        const move = directions[event.key];
        if (move) {
          this.stopFlight();
          this.isOverview = false;
          const { x, y, scale } = this.camera;
          const delta = 58 / (this.baseRatio * scale);
          this.changeCamera(x + move[0] * delta, y + move[1] * delta / this.stretchAt(scale), scale);
        } else if (event.key === '+' || event.key === '=') this.zoom(1.35);
        else if (event.key === '-' || event.key === '_') this.zoom(1 / 1.35);
        else if (event.key === 'Home') this.reset();
        else if (!this.artworkView && (event.key === 'Enter' || event.key === ' ')) this.pick({ x: this.width / 2, y: this.height / 2 });
        else return;
        event.preventDefault();
      });
    }

    draw() {
      if (!this.width || !this.height) return;
      const { width, height, dpr } = this;
      const china = this.scope === 'china';
      if (this.baseNeedsDrawing) this.updateRoads(this.baseRatio * this.camera.scale);
      const { x, y, scale: cameraScale } = this.camera;
      const precise = this.roadOpacity >= EXPLORATION.showPreciseAt;
      const scale = china && this.roadOpacity < 1 ? Math.min(cameraScale, this.artCeiling()) : cameraScale;
      const ratio = this.baseRatio * scale;
      const cameraRatio = this.baseRatio * cameraScale;
      const verticalRatio = ratio * this.stretchAt(scale);
      const originX = width / 2 - x * ratio;
      const originY = height / 2 - y * verticalRatio;
      const home = this.home();
      const worldOverview = !china && scale <= home.scale * 1.045;
      const chinaOverview = china && scale <= home.scale * 1.045;
      this.container.dataset.overview = worldOverview ? 'world' : chinaOverview ? 'china' : '';
      const min = this.limitScale(0);
      const max = this.limitScale(Infinity);
      this.callbacks.onZoomLimits?.({ min: cameraScale <= min + .0001, max: cameraScale >= max - .0001 });

      if (this.baseNeedsDrawing) {
        this.baseNeedsDrawing = false;
        const ctx = this.baseContext;
        const geography = this.geographyContext;
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        geography.setTransform(dpr, 0, 0, dpr, 0, 0);
        geography.clearRect(0, 0, width, height);
        if (china && this.roadOpacity < 1) {
          const paper = ctx.createLinearGradient(0, 0, width * .7, height);
          paper.addColorStop(0, '#f3e5c9');
          paper.addColorStop(.52, '#f7edd8');
          paper.addColorStop(1, '#eee5ce');
          ctx.fillStyle = paper;
          ctx.fillRect(0, 0, width, height);
          const land = new Path2D();
          land.addPath(this.geography.chinaLand, new DOMMatrix([ratio, 0, 0, verticalRatio, originX, originY]));
          this.art.drawArtwork({
            w: width, h: height, scale: ratio, chinaOnly: true, land,
            detailOpacity: 0,
            point: (lng, lat) => [originX + lng * ratio, originY + latitudeY(lat) * verticalRatio],
          }, 1);
          if (this.regions.china) {
            geography.save();
            geography.setTransform(ratio * dpr, 0, 0, verticalRatio * dpr, originX * dpr, originY * dpr);
            geography.clip(this.geography.chinaLand, 'evenodd');
            this.drawGeography(geography, this.regions.china, ratio, true, 1, true);
            geography.restore();
          }
        } else if (!china && this.roadOpacity < 1) {
          this.art.hide();
          ctx.fillStyle = STYLES.sea;
          ctx.fillRect(0, 0, width, height);
          const worldStart = Math.floor((x - width / (2 * ratio) + 180) / 360);
          const worldEnd = Math.floor((x + width / (2 * ratio) + 180) / 360);
          for (let copy = worldStart; copy <= worldEnd; copy++) {
            const worldX = originX + copy * 360 * ratio;
            this.drawTerrain(ctx, ratio, verticalRatio, worldX, originY, .65);
            this.drawWorldGeography(geography, ratio, verticalRatio, worldX, originY);
          }
          this.drawGrid(geography, originX, originY, ratio, verticalRatio);
          this.softenPolarEdges(geography, originY, verticalRatio);
        }
        this.drawScale(precise ? cameraRatio : ratio, latitudeAt(y));
      }

      const ctx = this.context;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, width, height);
      this.cityHits = [];
      if (this.artworkView) return;
      const project = precise && this.roadSource === 'amap' ? this.online.project : ({ lng, lat }) => ({
        x: (nearestLongitude(lng, x) - x) * (precise ? cameraRatio : ratio) + width / 2,
        y: (latitudeY(lat) - y) * (precise ? cameraRatio : verticalRatio) + height / 2,
      });
      const avoid = this.labelAvoidance();
      this.drawRoutes(ctx, project, 360 * (precise ? cameraRatio : ratio));
      avoid.push(...this.positionPins(ctx, project));
      if (!precise) {
        ctx.globalAlpha = 1 - smooth(0, EXPLORATION.showPreciseAt, this.roadOpacity);
        if (china) this.drawChinaCities(ctx, project, scale / home.scale, avoid);
        this.drawLabels(ctx, project, ratio, china, worldOverview, chinaOverview, avoid);
        ctx.globalAlpha = 1;
      }
    }

    drawTerrain(ctx, ratio, verticalRatio, originX, originY, paintingOpacity) {
      const { dpr } = this;
      ctx.save();
      ctx.setTransform(ratio * dpr, 0, 0, verticalRatio * dpr, originX * dpr, originY * dpr);
      ctx.beginPath();
      ctx.rect(-180, -WORLD_Y, 360, WORLD_Y * 2);
      ctx.clip();
      const world = this.regions.world || this.geography;
      const relief = this.relief.world || this.relief.preview;
      if (relief) {
        ctx.imageSmoothingQuality = 'medium';
        ctx.drawImage(relief, -180, -WORLD_Y, 360, WORLD_Y * 2);
      } else {
        ctx.fillStyle = STYLES.land;
        ctx.fill(world.land, 'evenodd');
      }
      if (this.relief.worldPainting && paintingOpacity > 0) {
        ctx.globalAlpha = paintingOpacity;
        ctx.drawImage(this.relief.worldPainting, -180, -WORLD_Y, 360, WORLD_Y * 2);
      }
      ctx.restore();
    }

    drawWorldGeography(ctx, ratio, verticalRatio, originX, originY) {
      const { dpr } = this;
      const world = this.regions.world || this.geography;
      ctx.save();
      ctx.setTransform(ratio * dpr, 0, 0, verticalRatio * dpr, originX * dpr, originY * dpr);
      ctx.beginPath();
      ctx.rect(-180, -WORLD_Y, 360, WORLD_Y * 2);
      ctx.clip();
      this.drawGeography(ctx, world, ratio, false);
      ctx.restore();
    }

    drawGeography(ctx, geography, ratio, regional, artStrength = 0, usePainting = false) {
      const { coastline, borders, admin, lakes, rivers, stems } = geography;
      const cityScale = Math.max(ratio, regional ? 6 : 0);
      ctx.save();
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      const scroll = artStrength * (1 - smooth(21, 49, ratio)) * (1 - (this.roadOpacity || 0));
      const paintedOverview = usePainting ? artStrength * (1 - smooth(32, 92, ratio)) : 0;
      const stroke = (path, color, width, opacity) => {
        if (!path) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = width / ratio;
        ctx.globalAlpha = opacity;
        ctx.stroke(path);
      };
      stroke(coastline, '#f4ecd4', regional ? 2.1 : 1.24, (regional ? .52 : .36) * (1 - .61 * scroll) * (1 - .86 * paintedOverview));
      stroke(coastline, STYLES.coast, regional ? .72 : .54, (.43 - .21 * scroll) * (1 - .73 * paintedOverview));
      if (!usePainting) {
        stroke(borders, '#f5f4df', 1.12, .41);
        stroke(borders, STYLES.border, .59, .56);
      }
      if (regional && cityScale > 25) stroke(admin, STYLES.border, .58, .17);
      const waterLevels = regional ? [0, 6, 17, 25, 40] : [0, 6, 12, 22, 38];
      for (let index = waterLevels.length - 1; index >= 0; index--) {
        if (cityScale < waterLevels[index]) continue;
        const lake = lakes[index];
        if (lake) {
          ctx.fillStyle = '#a5d0cc';
          ctx.globalAlpha = .96 - (.64 + .20 * scroll) * artStrength * (1 - (this.roadOpacity || 0));
          ctx.fill(lake, 'evenodd');
          stroke(lake, '#387c78', index === 0 ? .87 : .54, .67 - .35 * scroll);
        }
        const width = regional ? [1.34, 1.02, .73, .60, .54][index] : index === 0 ? 1.02 : .75;
        stroke(rivers[index], '#edf0cc', width + .85, (index < 2 ? .43 : .3) * (1 - .57 * scroll));
        stroke(rivers[index], regional ? '#4a9294' : STYLES.water, width, (index < 2 ? .84 : .60) * (1 - .43 * scroll));
      }
      if (stems?.length) {
        const halfWidth = clamp(1.15 + ratio * .038, 1.35, 3.4) / ratio;
        for (const { samples, emphasis } of stems) {
          const secondary = emphasis !== 1;
          const band = halfWidth * emphasis * (1 - scroll * (secondary ? .13 : .03));
          ctx.globalAlpha = .65 - scroll * (secondary ? .38 : .18);
          ctx.fillStyle = '#e6ebc7';
          ctx.fill(riverBand(samples, band, .87 / ratio));
          ctx.globalAlpha = (.98 - scroll * (secondary ? .49 : .12)) * (1 - (secondary ? .66 : .19) * paintedOverview);
          ctx.fillStyle = paintedOverview ? '#427f88' : '#246b79';
          ctx.fill(riverBand(samples, band));
          ctx.globalAlpha = (.78 - scroll * (secondary ? .46 : .19)) * (1 - .38 * paintedOverview);
          ctx.fillStyle = '#7bbdb1';
          ctx.fill(riverBand(samples, band * .59));
        }
      }
      ctx.restore();
    }

    drawGrid(ctx, originX, originY, ratio, verticalRatio) {
      if (ratio > 5) return;
      const { width, height } = this;
      const step = 30;
      const first = Math.ceil(-originX / ratio / step) * step;
      const last = (width - originX) / ratio;
      ctx.beginPath();
      for (let lng = first; lng <= last; lng += step) {
        const x = originX + lng * ratio;
        ctx.moveTo(x, Math.max(0, originY - WORLD_Y * verticalRatio));
        ctx.lineTo(x, Math.min(height, originY + WORLD_Y * verticalRatio));
      }
      for (let lat = -80; lat <= 80; lat += step) {
        const y = originY + latitudeY(lat) * verticalRatio;
        if (y < 0 || y > height) continue;
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
      }
      ctx.strokeStyle = STYLES.grid;
      ctx.lineWidth = .55;
      ctx.globalAlpha = .1;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }

    softenPolarEdges(ctx, originY, verticalRatio) {
      const top = originY - WORLD_Y * verticalRatio;
      const bottom = originY + WORLD_Y * verticalRatio;
      for (const [edge, inward] of [[top, 1], [bottom, -1]]) {
        if (edge <= 0 || edge >= this.height) continue;
        const end = edge + 48 * inward;
        const fade = ctx.createLinearGradient(0, edge, 0, end);
        fade.addColorStop(0, STYLES.sea);
        fade.addColorStop(1, '#acd0d100');
        ctx.fillStyle = fade;
        ctx.fillRect(0, Math.min(edge, end), this.width, 48);
      }
    }

    drawScale(ratio, latitude) {
      if (!this.scaleIndicator) return;
      const pixelsPerKm = ratio / (111.195 * Math.cos(latitude * RAD));
      const approximateKm = 100 / pixelsPerKm;
      const order = 10 ** Math.floor(Math.log10(approximateKm));
      const kilometres = [5, 2, 1].find(unit => unit * order <= approximateKm) * order;
      const label = kilometres < 1 ? `${Math.round(kilometres * 1000)} 米` : `${kilometres.toLocaleString('zh-CN')} 公里`;
      this.scaleIndicator.textContent = label;
      this.scaleIndicator.style.setProperty('--scale-width', `${Math.round(kilometres * pixelsPerKm)}px`);
    }

    labelAvoidance() {
      const frame = this.container.getBoundingClientRect();
      const occupied = [{ left: 0, top: 0, right: this.width, bottom: this.width < 770 ? 61 : 74 }];
      const panels = document.querySelectorAll('.map-discovery, .map-scope, .map-tools, .map-search:not([hidden]), .map-controls, .atlas-intro, .atlas-index, .atlas-trips:not([hidden]), .pick-banner:not([hidden]), .place-detail:not([hidden])');
      for (const panel of panels) {
        if (getComputedStyle(panel).visibility === 'hidden') continue;
        const bounds = panel.getBoundingClientRect();
        if (!bounds.width || !bounds.height) continue;
        occupied.push({
          left: bounds.left - frame.left - 8,
          right: bounds.right - frame.left + 8,
          top: bounds.top - frame.top - 7,
          bottom: bounds.bottom - frame.top + 7,
        });
      }
      return occupied;
    }

    drawChinaCities(ctx, project, zoom, occupied) {
      const { width, height } = this;
      const mobile = width < 650;
      const view = city => city.x > 8 && city.x < width - 8 && city.y > 65 && city.y < height - 22;
      const selected = this.locations.get(this.selectedId);
      const cities = this.chinaCities.filter(city => NATIONAL_CITIES.has(city.name)
          || city.rank === 1 && zoom >= 1.26 || city.rank === 2 && zoom >= 1.55 || zoom >= 2.25)
        .filter(city => !selected?.cityTarget || city.name !== selected.name)
        .map(city => ({ ...city, ...project(city) })).filter(view);
      this.cityHits = cities;
      if (this.cityBrowser) {
        this.cityBrowser.closest('.city-browser').hidden = cities.length === 0 || this.roadOpacity >= EXPLORATION.showPreciseAt;
        const signature = cities.map(city => city.name).join('|');
        if (signature !== this.cityBrowser.dataset.citySignature) {
          const value = this.cityBrowser.value;
          const placeholder = this.cityBrowser.options[0];
          this.cityBrowser.replaceChildren(placeholder, ...cities.map(city => {
            const option = document.createElement('option');
            option.value = city.name;
            option.textContent = city.name;
            return option;
          }));
          this.cityBrowser.value = value;
          this.cityBrowser.dataset.citySignature = signature;
        }
      }
      if (!cities.length) return;

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      for (const city of cities) {
        const { x, y, rank } = city;
        if (rank === 3) continue;
        const radius = rank === 1 ? 2.45 : 1.65;
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.fillStyle = '#fff6dc';
        ctx.fill();
        ctx.lineWidth = rank === 1 ? 1.2 : .9;
        ctx.strokeStyle = '#365449';
        ctx.stroke();
        occupied.push({ left: x - 4, right: x + 4, top: y - 4, bottom: y + 4 });
      }

      const taiwan = project({ lng: 124.55, lat: 23.7 });
      if (view(taiwan)) {
        ctx.font = `650 ${mobile ? 11 : 13}px "Songti SC", SimSun, serif`;
        ctx.letterSpacing = '1.4px';
        const half = ctx.measureText('台湾').width / 2 + 3;
        for (const [dx, dy] of [[0, 0], [10, 0], [0, 13], [12, -13], [19, 12]]) {
          const x = taiwan.x + dx;
          const y = taiwan.y + dy;
          const box = { left: x - half, right: x + half, top: y - 8, bottom: y + 8 };
          if (box.right > width - 5 || occupied.some(other => intersects(box, other))) continue;
          ctx.fillStyle = '#2f605a';
          ctx.strokeStyle = '#f0f4dded';
          ctx.lineWidth = 2.1;
          ctx.strokeText('台湾', x, y);
          ctx.fillText('台湾', x, y);
          occupied.push(box);
          break;
        }
      }

      if (zoom >= 1.5) {
        ctx.font = `550 ${mobile ? 10 : 11}px "Songti SC", SimSun, serif`;
        ctx.letterSpacing = '1px';
        for (const [name, [lng, lat]] of Object.entries(this.provinceCenters)) {
          if (CHINA_CAPITALS.has(name) || name === '台湾') continue;
          const { x, y } = project({ lng, lat });
          if (!view({ x, y })) continue;
          const half = ctx.measureText(name).width / 2 + 5;
          const box = { left: x - half, right: x + half, top: y - 8, bottom: y + 8 };
          if (box.left < 6 || box.right > width - 6 || occupied.some(other => intersects(box, other))) continue;
          ctx.fillStyle = '#5d6950';
          ctx.strokeStyle = '#fff1dce0';
          ctx.lineWidth = 2;
          ctx.strokeText(name, x, y);
          ctx.fillText(name, x, y);
          occupied.push(box);
        }
      }

      const capitals = cities.filter(city => city.rank === 1);
      for (const city of capitals) {
        city.nearby = capitals.filter(other => Math.hypot(other.x - city.x, other.y - city.y) < 38).length;
      }
      cities.sort((first, second) => first.rank - second.rank || (second.nearby ?? 0) - (first.nearby ?? 0));
      for (const city of cities) {
        const { name, x, y, rank } = city;
        const principal = rank === 1;
        const size = principal ? (mobile ? 10.5 : 12.5) : (mobile ? 9.5 : 11);
        ctx.font = `${principal ? 650 : 550} ${size}px "Songti SC", SimSun, "Microsoft YaHei", serif`;
        ctx.letterSpacing = principal && !mobile ? '.5px' : '.15px';
        const halfText = ctx.measureText(name).width / 2;
        const halfBox = halfText + (principal ? 3 : 6);
        const halfHeight = size * .58 + 1;
        const gaps = principal ? [0, 8, 17, 27, 39] : [0];
        let placed = false;
        for (const gap of gaps) {
          for (const [dx, dy] of LARGE_CITY_OFFSETS) {
            const cx = x + dx * (halfText + 6 + gap);
            const cy = y + dy * (halfHeight + 5 + gap);
            const box = { left: cx - halfBox, right: cx + halfBox, top: cy - halfHeight, bottom: cy + halfHeight };
            if (box.left < 5 || box.right > width - 5 || box.bottom > height - 19 || occupied.some(other => intersects(box, other))) continue;
            if (rank === 3) {
              ctx.beginPath();
              ctx.arc(x, y, 1.25, 0, Math.PI * 2);
              ctx.fillStyle = '#506c5cc4';
              ctx.fill();
            }
            if (gap || dx && dy) {
              ctx.beginPath();
              ctx.moveTo(x + dx * 3, y + dy * 3);
              const endX = dx ? cx - dx * (halfText + 2) : cx;
              const endY = dy ? cy - dy * halfHeight : cy;
              ctx.lineTo(endX, endY);
              ctx.lineWidth = .65;
              ctx.strokeStyle = '#526757b8';
              ctx.stroke();
            }
            ctx.fillStyle = principal ? STYLES.text : '#47665a';
            ctx.strokeStyle = principal ? '#fbf0d9ed' : '#fbf0d9c2';
            ctx.lineWidth = principal ? 2.25 : 1.65;
            ctx.strokeText(name, cx, cy);
            ctx.fillText(name, cx, cy);
            city.box = box;
            occupied.push(box);
            placed = true;
            break;
          }
          if (placed) break;
        }
      }
      ctx.restore();
    }

    drawLabels(ctx, project, ratio, regional, worldOverview, chinaOverview, occupied) {
      const { width, height } = this;
      const world = this.regions.world || this.geography;
      const detail = regional && this.regions.china;
      const readableScale = ratio * (width < 650 ? 1.25 : 1);
      const labels = regional ? detail?.labels ?? [] : world.labels;
      const styles = {
        continent: [14, 650, '#35564b', 'serif'],
        country: [11, 500, '#58695f', 'sans'],
        sea: [15, 600, STYLES.oceanText, 'serif'],
        mountain: [14, 700, '#213f36', 'serif'],
        plateau: [14, 550, '#456059', 'serif'],
        plain: [12, 600, '#566850', 'serif'],
        basin: [12, 600, '#67684c', 'serif'],
        desert: [12, 600, '#70644b', 'serif'],
        peak: [10, 600, '#495c55', 'sans'],
        river: [13, 650, '#286579', 'serif'],
        lake: [11, 550, '#356c74', 'serif'],
        city: [13, 600, STYLES.text, 'serif'],
      };
      const serif = '"Songti SC", SimSun, "Microsoft YaHei", serif';
      const sans = '"Microsoft YaHei", system-ui, sans-serif';
      const categories = ['continent', 'sea', 'river', 'city', 'mountain', 'plateau', 'country', 'plain', 'basin', 'desert', 'lake', 'peak'];
      const rankCeiling = detail
        ? (readableScale < 10 ? 1 : readableScale < 19 ? 2 : readableScale < 34 ? 3 : readableScale < 55 ? 4 : 5)
        : (ratio < 2.2 ? 1 : ratio < 6 ? 2 : ratio < 10 ? 3 : ratio < 24 ? 4 : 5);
      const candidates = labels.filter(([name, , , rank, kind]) => {
        if (!styles[kind] || rank > rankCeiling) return false;
        if (detail && !CHINA_SCROLL_LABELS.has(name)) return false;
        if (worldOverview && width < 650 && !['continent', 'sea'].includes(kind)) return false;
        if (worldOverview && rank > 1 && !WORLD_RANGES.has(name)) return false;
        if (detail && kind === 'city' && ratio < 22 && rank > 1 && !chinaOverview) return false;
        if (detail && ratio < 22 && kind === 'lake' && !OVERVIEW_LAKES.has(name)) return false;
        if (kind === 'lake' && ratio < (detail ? 18 : 8) && (!detail || rank > 1)) return false;
        if (!detail && kind === 'city' && ratio < 6) return false;
        if (detail && kind === 'continent') return false;
        if (detail && ratio > 95 && ['sea', 'mountain', 'plateau', 'plain', 'country'].includes(kind)) return false;
        return true;
      }).sort((a, b) => a[3] - b[3] || categories.indexOf(a[4]) - categories.indexOf(b[4]));

      ctx.save();
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.lineJoin = 'round';
      const mobile = width < 650;
      for (const [name, lng, lat, rank, kind] of candidates) {
        const { x, y } = project({ lng, lat });
        if (x < 7 || x > width - 7 || y < 57 || y > height - 24) continue;
        const [size, weight, color, family] = styles[kind];
        const city = kind === 'city';
        const mainRiver = kind === 'river' && MAJOR_RIVERS.has(name) && detail;
        const lettering = size + (mainRiver ? 2 : 0) - (mobile ? 1.25 : 0) - (city && rank > 2 ? 1 : 0);
        ctx.font = `${weight} ${lettering}px ${family === 'serif' ? serif : sans}`;
        const spaced = mainRiver || ['sea', 'continent', 'mountain', 'plateau'].includes(kind);
        ctx.letterSpacing = spaced ? (mobile ? '1.2px' : '2.4px') : '.45px';
        const textWidth = ctx.measureText(name).width;
        const labelHalf = textWidth / 2;
        const offsets = mainRiver ? [[1, -10], [2, 13], [17, -10], [-17, 13]]
          : city ? [[labelHalf + 7, 0], [-labelHalf - 7, 0], [0, -12], [0, 12]]
          : kind === 'mountain' || kind === 'continent' ? [[0, 0], [-12, 12], [15, -12], [0, 17], [21, -23], [-24, 16]]
          : [[0, 0], [15, -12], [-15, 12], [0, -17]];
        const boxHalf = labelHalf + (mobile ? 3 : 6);
        const boxHeight = lettering * .55 + 3;
        for (const [dx, dy] of offsets) {
          const cx = x + dx;
          const cy = y + dy;
          const box = { left: cx - boxHalf, right: cx + boxHalf, top: cy - boxHeight, bottom: cy + boxHeight };
          if (box.left < 5 || box.right > width - 5 || box.bottom > height - 19 || occupied.some(other => intersects(box, other))) continue;
          occupied.push(box);
          if (city) {
            ctx.beginPath();
            ctx.arc(x, y, rank === 1 ? 2.45 : 1.65, 0, Math.PI * 2);
            ctx.fillStyle = '#f6f5e4';
            ctx.lineWidth = rank === 1 ? 1.15 : .85;
            ctx.strokeStyle = color;
            ctx.fill();
            ctx.stroke();
            occupied.push({ left: x - 4, right: x + 4, top: y - 4, bottom: y + 4 });
          }
          ctx.lineWidth = mainRiver ? 2.7 : kind === 'sea' ? 1.75 : chinaOverview ? 1.95 : 2.35;
          ctx.strokeStyle = kind === 'sea' ? '#edf5decb' : chinaOverview ? '#fbf0d9e6' : '#fbf4d9e2';
          ctx.strokeText(name, cx, cy);
          ctx.fillStyle = color;
          ctx.fillText(name, cx, cy);
          break;
        }
      }
      ctx.restore();
    }

    drawRoutes(ctx, project, worldWidth) {
      const now = performance.now();
      const art = this.container.dataset.mode === 'art';
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const route of this.routes) {
        const elapsed = this.prefersReducedMotion.matches ? 1 : clamp((now - route.began) / INK_DURATION, 0, 1);
        if (elapsed < 1) this.invalidate();
        const segments = art ? route.active ? route.overviewSegments : []
          : this.scope === 'china' ? route.chinaSegments : route.segments;
        const lines = segments.map(segment => {
          const points = [];
          let distance = 0;
          segment.forEach(location => {
            const next = project(location);
            const previous = points[points.length - 1];
            if (previous) {
              next.x += Math.round((previous.x - next.x) / worldWidth) * worldWidth;
              distance += Math.hypot(next.x - previous.x, next.y - previous.y);
            }
            points.push({ ...next, distance });
          });
          return { points, distance };
        });
        let remaining = lines.reduce((sum, line) => sum + line.distance, 0) * (1 - (1 - elapsed) ** 2);
        const path = new Path2D();
        for (const { points, distance } of lines) {
          if (remaining <= 0) break;
          for (const shift of [-worldWidth, 0, worldWidth]) {
            const first = points[0];
            path.moveTo(first.x + shift, first.y);
            for (let index = 1; index < points.length; index++) {
              const point = points[index];
              if (point.distance <= remaining) path.lineTo(point.x + shift, point.y);
              else {
                const before = points[index - 1];
                const fraction = (remaining - before.distance) / (point.distance - before.distance);
                path.lineTo(before.x + (point.x - before.x) * fraction + shift, before.y + (point.y - before.y) * fraction);
                break;
              }
            }
          }
          remaining -= distance;
        }
        ctx.globalAlpha = route.active ? .72 : .43;
        ctx.lineWidth = route.active ? 3.5 : 2.4;
        ctx.strokeStyle = '#876940';
        ctx.stroke(path);
        ctx.globalAlpha = route.active ? .97 : .8;
        ctx.lineWidth = route.active ? 1.9 : 1.3;
        ctx.strokeStyle = route.active ? '#ffe6a4' : '#e9be69';
        ctx.stroke(path);
      }
      ctx.restore();
    }

    positionPins(ctx, project) {
      const { width, height } = this;
      const shown = [];
      const art = this.container.dataset.mode === 'art';
      const locations = [...this.locations.values()].sort((a, b) =>
        Number(b.preview || b.id === this.selectedId) - Number(a.preview || a.id === this.selectedId));
      for (const location of locations) {
        const pin = this.pins.get(location.id);
        pin.cluster = null;
        pin.classList.toggle('is-aggregate', Boolean(location.count));
        pin.firstElementChild.textContent = location.count || '';
        pin.setAttribute('aria-label', location.count
          ? `${location.name}，${location.count} 处足迹，聚合点，按回车查看附近足迹`
          : `${location.name}${location.preview ? '，城市预览' : '，足迹'}${location.id === this.selectedId ? '，已选中' : ''}，按回车打开地点回忆`);
        if (!location.preview && Boolean(location.regionOnly) !== art || this.scope === 'china' && !location.china && !location.cityTarget) {
          pin.hidden = true;
          continue;
        }
        const { x, y } = project(location);
        pin.hidden = x < 0 || x > width || y < 14 || y > height + 5;
        if (pin.hidden) continue;
        if (!art && !location.preview && location.id !== this.selectedId) {
          const neighbor = shown.find(other => !other.location.preview && other.location.id !== this.selectedId
            && Math.hypot(other.x - x, other.y - y) < PIN_SPACING);
          if (neighbor) {
            neighbor.pin.cluster ??= [neighbor.location.id];
            neighbor.pin.cluster.push(location.id);
            neighbor.pin.firstElementChild.textContent = neighbor.pin.cluster.length;
            neighbor.pin.classList.add('is-aggregate');
            neighbor.pin.setAttribute('aria-label', `${neighbor.pin.cluster.length} 处相邻足迹，聚合点，按回车查看附近足迹`);
            pin.hidden = true;
            continue;
          }
        }
        const validOffset = ([dx, dy]) => x + dx > 11 && x + dx < width - 11 && y + dy > 24 && y + dy < height
          && shown.every(other => Math.hypot(other.x - x - dx, other.y - y - dy) >= PIN_SPACING);
        const [offsetX, offsetY] = PIN_OFFSETS.find(validOffset) || PIN_OFFSETS[0];
        const pinX = x + offsetX;
        const pinY = y + offsetY;
        pin.style.transform = `translate3d(${pinX}px, ${pinY}px, 0)`;
        shown.push({ x: pinX, y: pinY, pin, location });
        if (offsetX || offsetY) {
          ctx.beginPath();
          ctx.moveTo(x, y);
          ctx.lineTo(pinX, pinY);
          ctx.strokeStyle = '#a46c2d';
          ctx.globalAlpha = .74;
          ctx.lineWidth = 1.05;
          ctx.setLineDash([1.5, 2.7]);
          ctx.stroke();
          ctx.setLineDash([]);
          ctx.globalAlpha = 1;
        }
      }

      const labels = [];
      for (const { x, y, pin, location } of shown) {
        const labelHeight = Math.min(121, [...location.name].length * 13 + 12);
        const fits = (dx, down, full = true) => {
          const left = x + dx - 10;
          const right = left + 20;
          const top = down ? y + 11 : y - 12 - labelHeight;
          const bottom = top + labelHeight;
          const collides = shown.some(other => other.pin !== pin && top < other.y + 8 && bottom > other.y - 8 && left < other.x + 8 && right > other.x - 8)
            || labels.some(label => top < label.bottom + 3 && bottom > label.top - 3 && left < label.right + 3 && right > label.left - 3);
          if (left < 4 || right > width - 4 || top < 66 || bottom > height - 27 || (full && collides)) return null;
          return { dx, down, left, right, top, bottom };
        };
        const box = fits(0, false) || fits(0, true) || fits(15, false) || fits(-15, false);
        const active = location.id === this.selectedId;
        const placement = box || (active && fits(0, true, false));
        const visible = Boolean(placement);
        pin.classList.toggle('is-label-hidden', !visible);
        pin.classList.toggle('label-below', placement?.down === true);
        pin.style.setProperty('--label-offset', `${placement?.dx || 0}px`);
        if (placement) labels.push(placement);
      }
      return [
        ...(this.container.dataset.overview === 'world' ? [] : labels),
        ...shown.map(({ x, y }) => ({
          left: x - FOOTPRINT_PADDING, right: x + FOOTPRINT_PADDING,
          top: y - FOOTPRINT_PADDING, bottom: y + FOOTPRINT_PADDING,
        })),
      ];
    }
  }

  window.TravelAtlasMap = TravelAtlasMap;
})();
