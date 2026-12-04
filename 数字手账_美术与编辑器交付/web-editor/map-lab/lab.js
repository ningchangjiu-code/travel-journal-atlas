(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const RAD = Math.PI / 180;
  const { ReliefStack, projectY: yAt, inverseY: latAt, layerPresets, smooth: ease } = window.TravelAtlasRelief;
  const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n));
  const MAX_ZOOM = Number($('zoom-level').max);
  const VIEW = {
    china: { name: '中国全景', bounds: [71.5, 16.1, 138.1, 54.7] },
    kunlun: { name: '青藏高原 · 昆仑山', bounds: [78.9, 28.2, 95.1, 38.3] },
    tianshan: { name: '天山 · 塔里木盆地', bounds: [74.8, 37.1, 93.3, 46.1] },
    qinling: { name: '秦岭 · 渭河平原', bounds: [105.17, 31.75, 111.1, 35.68] },
    yangtze: { name: '长江中下游', bounds: [105.5, 25.7, 122.05, 33.15] },
    yellow: { name: '黄河中下游', bounds: [105.4, 33.8, 120.4, 42.9] },
    hills: { name: '东南丘陵 · 海岸', bounds: [111.8, 21.8, 123.2, 30.0] },
  };
  const LAYERS = {
    artwork: ['完整 AI 原画', 100],
    panorama: ['前版地貌画层', 100],
    base: ['真实地形', 100], color: ['地貌着色', 100], light: ['多方向光影', Math.round(layerPresets.light * 100)],
    hill: ['单向 Hillshade 参考', 100], art: ['旧脊线带（对照）', 100],
    painting: ['AI 山体画稿', 100], sea: ['海洋水深画层', Math.round(layerPresets.sea * 100)],
    plateau: ['高原草甸与冰蚀纹', Math.round(layerPresets.plateau * 100)],
    basin: ['盆地沙地与冲积扇', Math.round(layerPresets.basin * 100)],
    plain: ['平原沉积与河网肌理', Math.round(layerPresets.plain * 100)],
    hills: ['丘陵林冠与坡面', Math.round(layerPresets.hills * 100)],
    valley: ['河谷与冲积带', Math.round(layerPresets.valley * 100)],
    glacier: ['冰川与高山积雪', Math.round(layerPresets.glacier * 100)],
    lake: ['湖泊浅滩与水纹', Math.round(layerPresets.lake * 100)],
    mist: ['山谷云雾', Math.round(layerPresets.mist * 100)],
    brush: ['DEM 山脊笔触', 100], texture: ['矿物颜料肌理', 38],
    water: ['河流与湖泊', 100], labels: ['地图文字', 100], trips: ['旅行足迹', 100],
  };
  const PAINTED = ['base', 'color', 'light', 'painting'];
  const FUSED = ['artwork'];
  const STAGES = [
    ['真实地形', ['base']],
    ['地貌着色', ['base', 'color']],
    ['多向光影', ['base', 'color', 'light']],
    ['AI 山体画稿', PAINTED],
    ['高原与盆地', [...PAINTED, 'plateau', 'basin']],
    ['平原与丘陵', [...PAINTED, 'plain', 'hills']],
    ['河谷与湖海', [...PAINTED, 'valley', 'sea', 'lake', 'glacier']],
    ['配准原画', FUSED],
    ['河流与湖泊', [...FUSED, 'water']],
    ['水系与地名', [...FUSED, 'water', 'labels']],
    ['完整地图', [...FUSED, 'water', 'labels', 'trips']],
  ];
  const GEO = window.TRAVEL_ATLAS_REGIONS.china;
  const canvas = $('map');
  const enabled = new Set();
  const opacity = Object.fromEntries(Object.entries(LAYERS).map(([id, info]) => [id, info[1] / 100]));
  const mainRelief = new ReliefStack(document.querySelector('[data-raster]'), invalidate);
  const patches = window.TRAVEL_ATLAS_RELIEF_PATCHES;
  let drawRequest, provider, providerActive = false;
  let trips = [];
  let livePins = [];
  let onlyArt = false;
  const pointers = new Map();
  const requested = new URLSearchParams(location.search);
  let region = Object.hasOwn(VIEW, requested.get('region')) ? requested.get('region') : 'china';
  let compare = Object.hasOwn(VIEW, requested.get('compare')) ? requested.get('compare') : 'qinling';
  const finalStage = STAGES.length - 1;
  const requestedStage = Number(requested.get('stage') ?? finalStage);
  let stage = Number.isInteger(requestedStage) ? clamp(requestedStage, 0, finalStage) : finalStage;
  let zoom = clamp(Number(requested.get('zoom')) || 1, 1, MAX_ZOOM);
  let camera = null;

  function pointBox(bounds) {
    const [x1, s, x2, n] = bounds;
    return [x1, yAt(n), x2, yAt(s)];
  }

  function dimensions(node) {
    return [node.clientWidth || 1, node.clientHeight || 1];
  }

  function createFrame(node, bounds, zoom = 1, target) {
    const [w, h] = dimensions(node);
    const [x1, y1, x2, y2] = pointBox(bounds);
    const scale = Math.min((w - Math.min(28, w * .05)) / (x2 - x1),
      (h - Math.min(27, h * .05)) / (y2 - y1)) * zoom;
    const [x, y] = target || [(x1 + x2) / 2, (y1 + y2) / 2];
    const point = (lng, lat) => [(lng - x) * scale + w / 2, (yAt(lat) - y) * scale + h / 2];
    return { x, y, w, h, scale, point };
  }

  function initCanvas(node) {
    const [w, h] = dimensions(node);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    if (node.width !== Math.round(w * dpr) || node.height !== Math.round(h * dpr)) {
      node.width = Math.round(w * dpr);
      node.height = Math.round(h * dpr);
    }
    const c = node.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, w, h);
    return c;
  }

  const primary = new Set(['长江', '黄河', '珠江', '黑龙江', '雅鲁藏布江', '澜沧江']);
  const substantial = new Set(['渭河', '汉江', '嘉陵江', '西江', '乌江', '湘江', '赣江', '怒江', '淮河', '松花江']);
  const allRivers = GEO.rivers.flatMap(([name, rank, lines]) => {
    const importance = primary.has(name) ? 1 : substantial.has(name) ? 2 : Math.max(3, rank);
    return lines.map(coords => {
      const x = coords.map(p => p[0]), y = coords.map(p => yAt(p[1]));
      return { name, importance, points: coords.map(([lng, lat]) => [lng, yAt(lat)]),
        bounds: [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)] };
    });
  }).sort((a, b) => b.importance - a.importance);

  const labels = GEO.labels;
  const nationalFocus = new Set(['青藏高原','昆仑山脉','天山','秦岭','四川盆地','塔里木盆地','华北平原',
    '喜马拉雅山脉','横断山脉','黄河','长江','北京','西安','成都','上海','广州','乌鲁木齐','拉萨','武汉',
    '黄海','东海','南海','珠江','黑龙江','雅鲁藏布江','澜沧江','东北平原']);
  const labelStyles = {
    city: [12, '#243b33', 580], mountain: [16, '#244e46', 700], peak: [11, '#3c6556', 580],
    plateau: [16, '#4e6d65', 570], basin: [13, '#657040', 570], plain: [13, '#586b41', 570],
    desert: [12, '#786e45', 550], sea: [15, '#3e7481', 520], river: [13, '#2f617d', 650],
    lake: [11, '#36697b', 540], country: [10, '#747e67', 500]
  };

  function polyline(c, frame, line, closed = false) {
    const [x, y] = frame.point(...line[0]);
    c.moveTo(x, y);
    for (let i = 1; i < line.length; i++) c.lineTo(...frame.point(...line[i]));
    if (closed) c.closePath();
  }

  function coast(c, frame, paintOpacity) {
    c.globalAlpha = .44 - .20 * paintOpacity;
    c.strokeStyle = '#648b7e';
    c.lineWidth = .64;
    c.beginPath();
    GEO.coast.forEach(line => polyline(c, frame, line));
    c.stroke();
    c.globalAlpha = .42 - .16 * paintOpacity;
    c.strokeStyle = '#728b77';
    c.beginPath();
    GEO.borders.forEach(line => polyline(c, frame, line));
    c.stroke();
    c.globalAlpha = 1;
  }

  function hydrology(c, frame, alpha, paintOpacity) {
    const { x, y, scale, w, h } = frame;
    const visible = [x - w / (scale * 2), y - h / (scale * 2), x + w / (scale * 2), y + h / (scale * 2)];
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.fillStyle = '#a2c9c8';
    c.strokeStyle = '#78a9aa';
    c.lineWidth = .6;
    c.beginPath();
    for (const [, rank, polygons] of GEO.lakes) {
      if (rank > (scale >= 60 ? 4 : 2)) continue;
      for (const rings of polygons) for (const ring of rings) polyline(c, frame, ring, true);
    }
    c.globalAlpha = alpha * (.9 - .64 * paintOpacity);
    c.fill('evenodd');
    c.globalAlpha = alpha * .82;
    c.stroke();
    for (const record of allRivers) {
      const { importance, points, bounds } = record;
      const alphaForZoom = importance === 1 ? 1 : importance === 2 ? .56 + .36 * ease(22, 110, scale)
        : ease(importance === 3 ? 20 : 53, importance === 3 ? 53 : 126, scale) * .86;
      if (!alphaForZoom || bounds[0] > visible[2] || bounds[1] > visible[3] ||
          bounds[2] < visible[0] || bounds[3] < visible[1]) continue;
      c.beginPath();
      for (const [i, [lng, yy]] of points.entries()) {
        c[i === 0 ? 'moveTo' : 'lineTo']((lng - x) * scale + w / 2, (yy - y) * scale + h / 2);
      }
      const width = [0, 1.12 + ease(14, 156, scale) * 1.48,
        .71 + ease(18, 178, scale) * .72, .52, .37][importance];
      c.lineWidth = width + (importance < 3 ? 1.72 : .75);
      c.globalAlpha = alpha * alphaForZoom * .64;
      c.strokeStyle = '#d9e9d8';
      c.stroke();
      c.lineWidth = width;
      c.globalAlpha = alpha * alphaForZoom;
      c.strokeStyle = importance === 1 ? '#4f8e9f' : '#70a7ab';
      c.stroke();
      if (importance === 1 && scale > 36) {
        c.lineWidth = width * .35;
        c.globalAlpha = alpha * .7;
        c.strokeStyle = '#a2d1cf';
        c.stroke();
      }
    }
    c.globalAlpha = 1;
  }

  function geographicLabels(c, frame, alpha, pins) {
    c.globalAlpha = alpha;
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.lineJoin = 'round';
    const { w, h, scale } = frame;
    const national = scale < 20;
    const priority = ['mountain', 'plateau', 'river', 'sea', 'basin', 'plain', 'city', 'peak', 'lake', 'country'];
    const allowed = labels.filter(([name, , , order, type]) => labelStyles[type]
      && (national ? nationalFocus.has(name) : order <= (scale < 53 ? 2 : 4))
      && (!['mountain', 'plateau', 'basin', 'plain'].includes(type) || scale < 320));
    allowed.sort((a, b) => a[3] - b[3] || priority.indexOf(a[4]) - priority.indexOf(b[4]));
    const placed = pins.map(({ x, y }) => [x - 9, y - 9, x + 9, y + 9]);
    const drawn = new Set();
    for (const [name, lng, lat, rank, type] of allowed) {
      const [x, y] = frame.point(lng, lat);
      if (x < 12 || y < 12 || x > w - 12 || y > h - 12 || drawn.has(name)) continue;
      const [size, ink, weight] = labelStyles[type];
      const city = type === 'city';
      const computedSize = size - (w < 560 ? 1.5 : 0) - (city && rank > 2 ? 1 : 0);
      c.font = weight + ' ' + computedSize + 'px "Songti SC", SimSun, "Microsoft YaHei", serif';
      c.letterSpacing = ['mountain','sea','plateau'].includes(type) ? '1.25px' : '.25px';
      const half = c.measureText(name).width / 2;
      const options = city ? [[half + 6, 0], [-half-6, 0], [0, -12], [0, 13]]
        : type === 'river' ? [[0, -8], [0, 9], [16, -8], [-13, 9]]
          : [[0, 0], [0, -13], [12, 12], [-11, -14], [-17, 13]];
      for (const [dx, dy] of options) {
        const at = [x + dx, y + dy];
        const box = [at[0]-half-3, at[1]-computedSize*.5-2, at[0]+half+3, at[1]+computedSize*.5+2];
        if (box[0] < 5 || box[1] < 5 || box[2] > w-5 || box[3] > h-6 ||
            (box[2] > w-45 && box[1] < 123) ||
            placed.some(b => b[0] < box[2] && b[1] < box[3] && b[2] > box[0] && b[3] > box[1])) continue;
        drawn.add(name);
        placed.push(box);
        if (city || type === 'peak') {
          c.beginPath();
          c.arc(x, y, rank === 1 ? 2.5 : 1.6, 0, Math.PI * 2);
          c.fillStyle = '#fff9e5';
          c.strokeStyle = '#335d50';
          c.lineWidth = 1;
          c.fill();
          c.stroke();
        }
        c.strokeStyle = '#f8f8e5d9';
        c.fillStyle = ink;
        c.lineWidth = 2;
        c.strokeText(name, ...at);
        c.fillText(name, ...at);
        break;
      }
    }
    c.globalAlpha = 1;
  }

  function travelLayer(c, frame, alpha) {
    if (alpha <= 0) return;
    const grouped = Map.groupBy(trips, place => place.tripId);
    c.globalAlpha = alpha;
    for (const stops of grouped.values()) {
      const sorted = stops.slice().sort((a, b) => (a.date || '').localeCompare(b.date || ''));
      if (sorted.length > 1) {
        c.beginPath();
        for (const [index, stop] of sorted.entries()) {
          c[index ? 'lineTo' : 'moveTo'](...frame.point(stop.lng, stop.lat));
        }
        c.strokeStyle = '#b9894c';
        c.lineWidth = 1.55;
        c.setLineDash([5, 4]);
        c.stroke();
        c.setLineDash([]);
      }
      for (const place of sorted) {
        const [x, y] = frame.point(place.lng, place.lat);
        if (x < 0 || x > frame.w || y < 0 || y > frame.h) continue;
        c.beginPath();
        c.arc(x, y, 5, 0, Math.PI * 2);
        c.fillStyle = '#f9dda2';
        c.strokeStyle = '#976639';
        c.lineWidth = 1.65;
        c.fill();
        c.stroke();
        livePins.push({ x, y, place });
      }
    }
    c.globalAlpha = 1;
  }

  function render(node, relief, frame, layers, strength, preferred) {
    const c = initCanvas(node);
    const settings = Object.fromEntries([...layers].map(id => [id, strength[id] ?? 1]));
    const painted = settings.artwork ?? settings.panorama ?? 0;
    settings.context = layers.has('color') || painted > 0 ? 1 : 0;
    if (layers.has('color') && strength.color === 1) delete settings.base;
    const detail = relief.draw(frame, settings, preferred);
    if (layers.has('base') || painted > 0) coast(c, frame, painted);
    if (layers.has('water')) hydrology(c, frame, strength.water, painted);
    if (layers.has('trips')) travelLayer(c, frame, strength.trips);
    if (layers.has('labels')) geographicLabels(c, frame, strength.labels,
      layers.has('trips') ? livePins : []);
    return detail;
  }

  function draw() {
    drawRequest = null;
    const frame = createFrame(canvas, VIEW[region].bounds, zoom, camera);
    livePins = [];
    const visibleLayers = onlyArt
      ? new Set(['base', 'color', 'painting'])
      : enabled;
    const detail = render(canvas, mainRelief, frame, visibleLayers, opacity, region);
    $('resolution').textContent = (detail ? '区域 DEM z' + detail.sourceZoom :
      visibleLayers.has('artwork') ? '全景配准原画' : '全景 DEM z' + patches.china.sourceZoom) +
      ' · ' + zoom.toFixed(2) + '×';
    $('coordinate').textContent = frame.x.toFixed(3) + '° E / ' + latAt(frame.y).toFixed(3) + '° N';
    const pixelsPerKm = frame.scale / (111.19 * Math.cos(latAt(frame.y) * RAD));
    const approximate = 92 / pixelsPerKm;
    const unit = 10 ** Math.floor(Math.log10(approximate));
    const length = ([5, 2, 1].find(n => n * unit <= approximate) || 1) * unit;
    $('scale').innerHTML = '<span>' + (length < 1 ? Math.round(length * 1000) + ' 米' : length + ' 公里') +
      '</span><i style="width:' + Math.round(length * pixelsPerKm) + 'px"></i>';
    if (providerActive) updateProvider(frame);
    document.body.dataset.ready = 'true';
  }

  function invalidate() {
    if (!drawRequest) drawRequest = requestAnimationFrame(draw);
  }

  function saveView() {
    const parameters = new URLSearchParams(location.search);
    parameters.set('region', region);
    parameters.set('compare', compare);
    parameters.set('stage', String(stage));
    parameters.set('zoom', zoom.toFixed(2));
    history.replaceState(null, '', location.pathname + '?' + parameters);
  }

  const sets = [
    ['单方向 Hillshade', '原始单光照参考', ['hill']],
    ['高程着色', '分层色彩与多方向光影', ['base', 'color', 'light']],
    ['旧脊线带对照', '保留的连续脊线造型参考', ['base', 'color', 'art']],
    ['配准的 AI 山体画稿', '峰线与坡面来自画稿，位置由 DEM 约束', PAINTED],
    ['陆地地貌', '高原 · 盆地 · 平原 · 丘陵 · 河谷', [...PAINTED, 'plateau', 'basin', 'plain', 'hills', 'valley']],
    ['水域与冰川', '海洋 · 湖泊 · 冰川 · 真实水系', [...PAINTED, 'sea', 'lake', 'glacier', 'water']],
    ['AI 山河长卷', '完整原画 · 真实水系 · 地名与旅行足迹', [...FUSED, 'water', 'labels', 'trips']]
  ];
  let comparisonRequest = null;
  const comparisons = sets.map(([name, summary, layers]) => {
    const figure = document.createElement('figure');
    const mapPane = document.createElement('div');
    mapPane.className = 'comparison-map';
    const raster = document.createElement('div');
    raster.className = 'raster-stack';
    const pane = document.createElement('canvas');
    pane.setAttribute('role', 'img');
    pane.setAttribute('aria-label', name);
    const caption = document.createElement('figcaption');
    const heading = document.createElement('strong');
    heading.textContent = name;
    const subtitle = document.createElement('span');
    subtitle.textContent = summary;
    caption.append(heading, subtitle);
    mapPane.append(raster, pane);
    figure.append(mapPane, caption);
    $('comparison-grid').append(figure);
    return [pane, new ReliefStack(raster, invalidateComparison), new Set(layers)];
  });

  function invalidateComparison() {
    if (comparisonRequest) return;
    comparisonRequest = requestAnimationFrame(() => {
      comparisonRequest = null;
      const strength = { ...opacity, ...layerPresets, base: 1, light: .51, labels: 1, water: 1 };
      for (const [node, relief, layers] of comparisons) {
        const frame = createFrame(node, VIEW[compare].bounds, 1);
        render(node, relief, frame, layers, strength, compare);
      }
    });
  }

  function formLayer(id, label, value) {
    const row = document.createElement('div');
    row.className = 'layer';
    const checkLabel = document.createElement('label');
    const check = document.createElement('input');
    check.type = 'checkbox';
    check.dataset.layer = id;
    check.checked = enabled.has(id);
    checkLabel.append(check, document.createTextNode(label));
    const range = document.createElement('input');
    range.type = 'range';
    range.min = '0';
    range.max = '100';
    range.value = value;
    range.setAttribute('aria-label', label + '透明度');
    const number = document.createElement('output');
    number.textContent = value + '%';
    check.addEventListener('change', () => {
      if (onlyArt) clearSolo();
      if (check.checked) enabled.add(id);
      else enabled.delete(id);
      syncStage(-1);
      invalidate();
    });
    range.addEventListener('input', () => {
      opacity[id] = Number(range.value) / 100;
      number.textContent = range.value + '%';
      invalidate();
    });
    row.append(checkLabel, range, number);
    return row;
  }

  function clearSolo() {
    onlyArt = false;
    $('art-solo').setAttribute('aria-pressed', 'false');
    $('status').textContent = '';
  }

  function syncStage(index) {
    $('stages').querySelectorAll('button').forEach((button, i) => button.setAttribute('aria-pressed', String(i === index && index !== -1)));
    document.querySelectorAll('[data-layer]').forEach(input => { input.checked = enabled.has(input.dataset.layer); });
    if (index !== -1) {
      document.body.dataset.stage = index;
      stage = index;
      clearSolo();
      saveView();
    }
    else {
      delete document.body.dataset.stage;
      saveView();
    }
  }

  function applyStage(index) {
    enabled.clear();
    STAGES[index][1].forEach(id => enabled.add(id));
    syncStage(index);
    invalidate();
  }

  Object.entries(VIEW).forEach(([key, { name }]) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.dataset.region = key;
    button.setAttribute('aria-pressed', String(key === region));
    button.addEventListener('click', () => {
      region = key;
      zoom = 1;
      camera = null;
      $('zoom-level').value = '1';
      $('regions').querySelectorAll('button').forEach(item => item.setAttribute('aria-pressed', String(item === button)));
      $('view-title').textContent = name;
      $('status').textContent = '';
      saveView();
      invalidate();
    });
    const option = new Option(name, key, false, compare === key);
    $('compare-region').append(option);
    $('regions').append(button);
  });
  $('compare-region').addEventListener('change', event => {
    compare = event.target.value;
    saveView();
    invalidateComparison();
  });
  $('zoom-level').value = String(zoom);
  $('zoom-level').addEventListener('input', event => {
    const next = Number(event.target.value);
    moveCamera(next / zoom);
  });
  $('art-solo').addEventListener('click', event => {
    onlyArt = !onlyArt;
    event.currentTarget.setAttribute('aria-pressed', String(onlyArt));
    $('status').textContent = onlyArt ? '显示地貌底色与 AI 山体画稿。' : '';
    invalidate();
  });
  STAGES.forEach(([name], index) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = name;
    button.dataset.stage = index;
    button.addEventListener('click', () => applyStage(index));
    $('stages').append(button);
  });
  for (const [id, [label, value]] of Object.entries(LAYERS)) $('layers').append(formLayer(id, label, value));
  applyStage(stage);
  $('view-title').textContent = VIEW[region].name;

  function moveCamera(factor, anchor, pan = [0, 0]) {
    const frame = createFrame(canvas, VIEW[region].bounds, zoom, camera);
    const next = clamp(zoom * factor, 1, MAX_ZOOM);
    const multiplier = next / zoom;
    const [offsetX, offsetY] = anchor || [0, 0];
    camera = [
      clamp(frame.x + (offsetX * (1 - 1 / multiplier) - pan[0]) / frame.scale, 69, 140),
      clamp(frame.y + (offsetY * (1 - 1 / multiplier) - pan[1]) / frame.scale, yAt(56), yAt(13)),
    ];
    zoom = next;
    $('zoom-level').value = String(zoom);
    saveView();
    invalidate();
  }

  canvas.addEventListener('wheel', event => {
    event.preventDefault();
    const [w, h] = dimensions(canvas);
    const delta = event.deltaY * (event.deltaMode === 1 ? 14 : 1);
    moveCamera(Math.exp(clamp(-delta * .0018, -.42, .42)), [event.offsetX - w / 2, event.offsetY - h / 2]);
  }, { passive: false });
  canvas.addEventListener('pointerdown', event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { x: event.offsetX, y: event.offsetY, distance: 0 });
    canvas.classList.add('dragging');
  });
  canvas.addEventListener('pointermove', event => {
    const saved = pointers.get(event.pointerId);
    if (!saved) return;
    const point = [event.offsetX, event.offsetY];
    const delta = [point[0] - saved.x, point[1] - saved.y];
    if (pointers.size === 2) {
      const other = [...pointers.values()].find(item => item !== saved);
      const oldDistance = Math.hypot(saved.x - other.x, saved.y - other.y);
      const newDistance = Math.hypot(point[0] - other.x, point[1] - other.y);
      const [w, h] = dimensions(canvas);
      moveCamera(newDistance / Math.max(oldDistance, 1),
        [(point[0] + other.x - w) / 2, (point[1] + other.y - h) / 2], delta.map(value => value / 2));
      other.distance = 9;
    } else {
      moveCamera(1, null, delta);
    }
    pointers.set(event.pointerId, { x: point[0], y: point[1], distance: saved.distance + Math.hypot(...delta) });
  });
  function endPointer(event) {
    const saved = pointers.get(event.pointerId);
    pointers.delete(event.pointerId);
    if (!pointers.size) canvas.classList.remove('dragging');
    if (event.type !== 'pointerup' || !saved || saved.distance > 4 || pointers.size) return;
    const anchor = livePins.find(pin => Math.hypot(event.offsetX - pin.x, event.offsetY - pin.y) < 9);
    if (anchor) {
      $('status').textContent = anchor.place.name;
    }
  }
  for (const type of ['pointerup','pointercancel','lostpointercapture']) canvas.addEventListener(type, endPointer);
  document.querySelectorAll('[data-zoom]').forEach(button => button.addEventListener('click', () => moveCamera(Number(button.dataset.zoom))));
  $('reset').addEventListener('click', () => {
    camera = null;
    zoom = 1;
    $('zoom-level').value = '1';
    saveView();
    invalidate();
  });
  canvas.addEventListener('keydown', event => {
    const directions = { ArrowLeft: [52,0], ArrowRight: [-52,0], ArrowUp: [0,52], ArrowDown: [0,-52] };
    if (directions[event.key]) moveCamera(1, null, directions[event.key]);
    else if (['+','='].includes(event.key)) moveCamera(1.3);
    else if (['-','_'].includes(event.key)) moveCamera(1 / 1.3);
    else if (event.key === 'Home') $('reset').click();
    else return;
    event.preventDefault();
  });
  new ResizeObserver(invalidate).observe(canvas);
  new ResizeObserver(invalidateComparison).observe($('comparison-grid'));

  let probe;
  function updateProvider(frame) {
    const [lng, lat] = [frame.x, latAt(frame.y)];
    provider.sync({ lng, lat, pixelsPerDegree: frame.scale });
    const pixel = provider.project({ lng, lat });
    const roundtrip = provider.unproject(pixel);
    const [gcjLng, gcjLat] = provider.toProvider(lng, lat);
    const metres = Math.hypot((roundtrip.lng - lng) * Math.cos(lat * RAD), roundtrip.lat - lat) * 111195;
    probe.style.left = pixel.x + 'px';
    probe.style.top = pixel.y + 'px';
    $('amap-status').textContent = 'GCJ-02 ' + gcjLng.toFixed(6) + ', ' + gcjLat.toFixed(6) +
      ' · 转换往返 ' + metres.toFixed(2) + ' 米';
  }

  $('amap').addEventListener('click', async event => {
    const button = event.currentTarget;
    const wrapper = $('amap-preview');
    if (providerActive) {
      providerActive = false;
      wrapper.hidden = true;
      button.textContent = '连接高德预览';
      button.setAttribute('aria-pressed', 'false');
      $('amap-status').textContent = '';
      return;
    }
    button.disabled = true;
    wrapper.hidden = false;
    $('amap-status').textContent = '正在读取本地高德配置';
    const frame = createFrame(canvas, VIEW[region].bounds, zoom, camera);
    try {
      provider ??= await window.loadTravelAMap(wrapper, {
        center: [frame.x, latAt(frame.y)], zoom: Math.log2(360 * frame.scale / 256)
      });
    } catch {
      provider = null;
    } finally {
      button.disabled = false;
    }
    if (!provider) {
      wrapper.hidden = true;
      $('amap-status').textContent = '高德服务未配置或当前不可达。';
      return;
    }
    if (!probe) {
      probe = document.createElement('span');
      probe.className = 'provider-probe';
      wrapper.append(probe);
    }
    providerActive = true;
    provider.map.resize?.();
    button.textContent = '返回艺术视图';
    button.setAttribute('aria-pressed', 'true');
    invalidate();
  });

  invalidate();
  invalidateComparison();

  window.AtlasData?.listAtlas().then(data => {
    trips = data.places.filter(place => Number.isFinite(place.lat) && Number.isFinite(place.lng)
      && place.lng > 66 && place.lng < 143 && place.lat > 13 && place.lat < 56);
    invalidate();
  }).catch(() => {});
})();
