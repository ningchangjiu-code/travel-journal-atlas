(() => {
  'use strict';

  const style = 'https://tiles.openfreemap.org/styles/positron';
  const sdk = new URL('vendor/maplibre-gl.js?v=5.6.1', document.currentScript.src);
  const chineseName = ['coalesce', ...['name:zh-Hans', 'name:zh', 'name:zh-Hant', 'name:nonlatin', 'name']
    .map(key => ['get', key]), ''];
  const districtName = ['match', ['slice', chineseName, -1], ['区', '區', '县', '縣'], true, false];
  const colors = {
    background: ['background-color', '#eee6cf'],
    park: ['fill-color', '#d5e0b9'],
    water: ['fill-color', '#a9cacc'],
    landcover_wood: ['fill-color', '#c1d2a7'],
    landuse_residential: ['fill-color', '#e9dec4'],
    building: ['fill-color', '#e3d7b9'],
    waterway: ['line-color', '#88b7bc'],
    highway_path: ['line-color', '#f8efda'],
    highway_minor: ['line-color', '#f9f0db'],
    highway_major_subtle: ['line-color', '#d6c49e'],
    highway_major_inner: ['line-color', '#fff4d9'],
    highway_major_casing: ['line-color', '#cbb990'],
    highway_motorway_inner: ['line-color', '#f5dfa7'],
    highway_motorway_casing: ['line-color', '#bcaa83'],
    highway_motorway_subtle: ['line-color', '#dcc593'],
    highway_motorway_bridge_inner: ['line-color', '#f6e1ac'],
    highway_motorway_bridge_casing: ['line-color', '#bcaa83'],
    boundary_3: ['line-color', '#9ba488']
  };
  const labelScales = {
    label_state: [8, 10.7, 12, 20],
    label_city_capital: [8, 14, 15, 15],
    label_city: [8.8, 14.5, 13, 17],
    label_town: [11.7, 16, 11, 18],
    label_village: [12, 17, 11, 14],
    label_other: [13.4, 19, 11, 16],
    waterway_line_label: [13.5, 23, 11, 14],
    water_name_point_label: [9.8, 23, 11, 15],
    water_name_line_label: [12.5, 23, 11, 15],
    'highway-name-major': [13.5, 23, 11, 15],
    'highway-name-minor': [15.5, 23, 10, 13],
    'highway-name-path': [17, 23, 10, 12],
  };
  let loading;

  function styleStreets(_previous, original) {
    const layers = original.layers.filter(layer => layer.type !== 'symbol' || labelScales[layer.id]);
    const scenicClasses = ['attraction', 'museum', 'viewpoint', 'castle', 'monument', 'park', 'zoo', 'historic'];
    layers.splice(layers.findIndex(layer => layer.id === 'label_village'), 0, {
      id: 'scenic-place', type: 'symbol', source: 'openmaptiles', 'source-layer': 'poi',
      filter: ['any', ['match', ['get', 'class'], scenicClasses, true, false],
        ['match', ['get', 'subclass'], scenicClasses, true, false]],
    });
    const labels = { ...labelScales, 'scenic-place': [14.5, 23, 10.5, 17] };
    const cityIndex = layers.findIndex(layer => layer.id === 'label_city');
    layers.splice(cityIndex, 0, {
      id: 'label_district', type: 'symbol', source: 'openmaptiles', 'source-layer': 'place',
      filter: ['all', ['match', ['get', 'class'], ['town', 'suburb', 'quarter'], true, false],
        districtName],
    });
    labels.label_district = [10.1, 16.5, 12, 18];
    const geometryZoom = { highway_minor: 11, highway_path: 14.5, building: 14 };
    for (const layer of layers) {
      const color = colors[layer.id];
      if (color) layer.paint[color[0]] = color[1];
      if (geometryZoom[layer.id]) layer.minzoom = geometryZoom[layer.id];
      if (!labels[layer.id]) continue;
      const [min, max, size, padding] = labels[layer.id];
      const rank = ['to-number', ['get', 'rank'], 50];
      layer.minzoom = min;
      layer.maxzoom = max;
      layer.layout = {
        'symbol-placement': layer.layout?.['symbol-placement'] || 'point',
        'symbol-spacing': 340,
        'symbol-sort-key': rank,
        'text-field': chineseName,
        'text-font': [layer.id === 'label_city_capital' ? 'Noto Sans Bold' : 'Noto Sans Regular'],
        'text-size': size,
        'text-padding': padding,
        'text-max-width': 18,
        'text-allow-overlap': false,
        'text-ignore-placement': false
      };
      if (layer.id === 'label_other') {
        layer.filter = ['all', ['match', ['get', 'class'], ['hamlet', 'suburb', 'quarter', 'neighbourhood', 'isolated_dwelling'], true, false],
          ['!', districtName]];
      }
      if (layer.id === 'label_town') layer.filter = ['all', layer.filter, ['!', districtName]];
      if (layer.id === 'scenic-place') layer.filter = ['all', layer.filter, ['has', 'name'], ['<=', rank, 12]];
      const water = layer['source-layer'].startsWith('water');
      const park = layer.id === 'scenic-place';
      const large = layer.id === 'label_state' || layer.id === 'label_district' || layer.id.startsWith('label_city');
      layer.paint = {
        'text-color': water ? '#467d82' : park ? '#547143' : large ? '#344a38' : '#5a5d4d',
        'text-halo-color': water ? '#edeee0' : '#f8f0da',
        'text-halo-width': 1.25,
        'text-halo-blur': .2
      };
    }
    return { ...original, layers };
  }

  function loadMapLibre() {
    if (window.maplibregl) return Promise.resolve(window.maplibregl);
    loading ??= new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = sdk.href;
      script.onload = () => resolve(window.maplibregl);
      script.onerror = () => reject(new Error('Street map renderer unavailable'));
      document.head.append(script);
    }).catch(error => {
      loading = undefined;
      throw error;
    });
    return loading;
  }

  class StreetTiles {
    constructor(container, onChange) {
      this.onChange = onChange;
      this.pane = document.createElement('div');
      this.pane.className = 'travel-map__streets';
      this.pane.setAttribute('aria-hidden', 'true');
      this.pane.inert = true;
      container.prepend(this.pane);
    }

    prepare(view) {
      const previous = this.view;
      const changed = !previous || previous.x !== view.x || previous.y !== view.y || previous.ratio !== view.ratio;
      const resized = !previous || previous.width !== view.width || previous.height !== view.height;
      if (!changed && !resized) return;
      this.view = view;
      this.failed = false;
      if (this.map) {
        this.ready = false;
        if (resized) this.map.resize();
        if (changed) this.map.jumpTo(this.options(view));
        if (!this.map.getStyle()?.layers?.length && !this.styleLoading) this.loadStyle();
      } else if (!this.connecting) {
        this.connecting = loadMapLibre().then(api => {
          this.map = new api.Map({
            container: this.pane, ...this.options(this.view), interactive: false,
            attributionControl: false, renderWorldCopies: false, fadeDuration: 0,
            localIdeographFontFamily: 'Microsoft YaHei, PingFang SC, Noto Sans CJK SC, sans-serif',
          });
          this.map.on('idle', () => {
            if (this.ready) return;
            const source = this.map.getSource('openmaptiles');
            if (!source || !this.map.isSourceLoaded('openmaptiles') || !this.map.areTilesLoaded()) return;
            const layers = ['transportation', 'place', 'water', 'landcover'];
            if (!layers.some(sourceLayer => this.map.querySourceFeatures('openmaptiles', { sourceLayer }).length)) return;
            this.ready = true;
            this.failed = false;
            clearTimeout(this.timer);
            this.timer = null;
            this.onChange();
          });
          this.loadStyle();
        }).catch(() => this.reportFailure()).finally(() => { this.connecting = null; });
      }
      if (!this.timer && !this.ready) this.timer = setTimeout(() => this.reportFailure(), 12500);
    }

    loadStyle() {
      this.styleLoading = true;
      this.map.once('style.load', () => { this.styleLoading = false; });
      this.map.setStyle(style, { transformStyle: styleStreets });
    }

    options({ x, y, ratio }) {
      return { center: [x, window.TravelAtlasRelief.inverseY(y)], zoom: Math.log2(ratio * 360 / 512) };
    }

    reportFailure() {
      clearTimeout(this.timer);
      this.timer = null;
      this.styleLoading = false;
      if (this.failed) return;
      this.failed = true;
      this.onChange();
    }

    draw(view, alreadyVisible) {
      this.prepare(view);
      return { ready: this.ready || alreadyVisible && !this.failed, failed: this.failed };
    }
  }

  window.TravelAtlasStreetTiles = StreetTiles;
})();
