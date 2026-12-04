(() => {
  'use strict';

  const endpoint = 'https://webapi.amap.com/maps';
  const radians = Math.PI / 180;
  const axis = 6378245;
  const eccentricity = 0.006693421622965943;
  const mercatorLimit = 85.05112878;
  const minimumZoom = 2;
  const maximumZoom = 19;
  let apiPromise;
  let pluginsPromise;

  function loadApi() {
    if (apiPromise) return apiPromise;
    apiPromise = (async () => {
      if (location.protocol === 'file:') return null;
      const serviceOrigin = document.querySelector('meta[name="atlas-amap-service"]')?.content || location.origin;
      if (serviceOrigin === 'off') return null;
      const response = await fetch(new URL('/api/map-config', serviceOrigin), { signal: AbortSignal.timeout(3500) });
      if (!response.ok) return null;
      const { key } = await response.json();
      if (!key) return null;
      window._AMapSecurityConfig = { serviceHost: serviceOrigin + '/_AMapService' };
      const url = new URL(endpoint);
      url.search = new URLSearchParams({ v: '2.0', key, callback: 'travelAtlasAMapReady' });
      return new Promise((resolve, reject) => {
        const script = document.createElement('script');
        const timeout = setTimeout(() => finish(new Error('Map SDK timed out')), 9000);
        function finish(error) {
          clearTimeout(timeout);
          delete window.travelAtlasAMapReady;
          if (error) {
            script.remove();
            reject(error);
          } else {
            resolve(window.AMap);
          }
        }
        window.travelAtlasAMapReady = () => finish();
        script.src = url.href;
        script.async = true;
        script.onerror = () => finish(new Error('Map SDK unavailable'));
        document.head.append(script);
      });
    })().catch(error => {
      apiPromise = undefined;
      throw error;
    });
    return apiPromise;
  }

  function makeChinaBoundary() {
    const { countries, arcs, transform } = window.TRAVEL_ATLAS_GEOGRAPHY;
    const rings = countries.filter(([id]) => id === '156').flatMap(([, polygons]) => polygons);
    const boundary = new Path2D();
    const decoded = new Map();
    function decode(id) {
      if (!decoded.has(id)) {
        let x = 0;
        let y = 0;
        decoded.set(id, arcs[id].map(([dx, dy]) => {
          x += dx;
          y += dy;
          return [x * transform.scale[0] + transform.translate[0], y * transform.scale[1] + transform.translate[1]];
        }));
      }
      return decoded.get(id);
    }
    for (const polygon of rings) for (const ring of polygon) {
      let first = true;
      for (const id of ring) {
        const arc = id >= 0 ? decode(id) : [...decode(~id)].reverse();
        for (const point of arc) {
          if (first) boundary.moveTo(...point);
          else boundary.lineTo(...point);
          first = false;
        }
      }
      boundary.closePath();
    }
    const context = document.createElement('canvas').getContext('2d');
    return (lng, lat) => lng >= 72 && lng <= 138 && lat >= 16 && lat <= 56
      && context.isPointInPath(boundary, lng, lat, 'evenodd');
  }

  function fromWorld(lng, lat) {
    const x = lng - 105;
    const y = lat - 35;
    const shared = (20 * Math.sin(6 * x * radians) + 20 * Math.sin(2 * x * radians)) * 2 / 3;
    const deltaLat = -100 + 2 * x + 3 * y + .2 * y * y + .1 * x * y + .2 * Math.sqrt(Math.abs(x)) + shared
      + (20 * Math.sin(y * radians) + 40 * Math.sin(y * radians / 3)) * 2 / 3
      + (160 * Math.sin(y * radians / 12) + 320 * Math.sin(y * radians / 30)) * 2 / 3;
    const deltaLng = 300 + x + 2 * y + .1 * x * x + .1 * x * y + .1 * Math.sqrt(Math.abs(x)) + shared
      + (20 * Math.sin(x * radians) + 40 * Math.sin(x * radians / 3)) * 2 / 3
      + (150 * Math.sin(x * radians / 12) + 300 * Math.sin(x * radians / 30)) * 2 / 3;
    const sine = Math.sin(lat * radians);
    const magic = 1 - eccentricity * sine * sine;
    const root = Math.sqrt(magic);
    return [
      lng + deltaLng / ((axis / root) * Math.cos(lat * radians) * radians),
      lat + deltaLat / ((axis * (1 - eccentricity)) / (magic * root) * radians)
    ];
  }

  function toWorld(lng, lat) {
    let sourceLng = lng;
    let sourceLat = lat;
    for (let step = 0; step < 5; step++) {
      const [projectedLng, projectedLat] = fromWorld(sourceLng, sourceLat);
      sourceLng += lng - projectedLng;
      sourceLat += lat - projectedLat;
    }
    return { lng: sourceLng, lat: sourceLat };
  }

  function valueOf(...values) {
    return values.find(value => typeof value === 'string' && value.trim())?.trim() || '';
  }

  function runService(start) {
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error('高德地点服务响应超时')), 6500);
      start((status, data) => {
        clearTimeout(timeout);
        if (status === 'complete') resolve(data);
        else if (status === 'no_data' || data?.info === 'NO_DATA') resolve(null);
        else reject(new Error('高德地点服务暂时不可用'));
      });
    });
  }

  async function loadLocationServices() {
    const api = await loadApi();
    if (!api) throw new Error('高德地点服务未连接');
    pluginsPromise ??= runService(done => {
      api.plugin(['AMap.PlaceSearch', 'AMap.Geocoder'], () => done('complete', {
        places: new api.PlaceSearch({ pageSize: 15, pageIndex: 1, city: '全国', extensions: 'all' }),
        geocoder: new api.Geocoder({ extensions: 'all', radius: 120 })
      }));
    }).catch(error => {
      pluginsPromise = undefined;
      throw error;
    });
    return pluginsPromise;
  }

  function foundLocation(item, name, category) {
    const position = item.location;
    if (!position || !Number.isFinite(position.lng) || !Number.isFinite(position.lat)) return null;
    const province = valueOf(item.pname, item.addressComponent?.province);
    const city = valueOf(item.cityname, item.addressComponent?.city);
    const district = valueOf(item.adname, item.addressComponent?.district);
    return {
      ...toWorld(position.lng, position.lat), name, country: '中国', province, city, district,
      region: [...new Set([province, city, district].filter(Boolean))].join(' '),
      adcode: valueOf(item.adcode), address: valueOf(item.address, item.formattedAddress),
      category, providerId: valueOf(item.id)
    };
  }

  window.TravelAMapPlaces = {
    toWorld,

    async search(query) {
      const { places, geocoder } = await loadLocationServices();
      const [matching, addresses] = await Promise.allSettled([
        runService(done => places.search(query, done)),
        runService(done => geocoder.getLocation(query, done))
      ]);
      if (matching.status === 'rejected' && addresses.status === 'rejected') throw matching.reason;
      const pois = matching.value?.poiList?.pois ?? [];
      const hits = pois.map(item => foundLocation(item, item.name, valueOf(item.type).split(';').slice(-2).join(' · ') || '地点')).filter(Boolean);
      const geocodes = addresses.value?.geocodes ?? [];
      for (const item of geocodes.slice(0, 3).reverse()) {
        if (!item.level || /^(?:国家|省|市|区县)$/.test(item.level) && !item.formattedAddress?.endsWith(query)) continue;
        const parts = item.addressComponent ?? {};
        const name = valueOf({ 省: parts.province, 市: parts.city, 区县: parts.district, 乡镇: parts.township }[item.level],
          item.formattedAddress?.replace(parts.province, '').replace(parts.city, '').replace(parts.district, ''), query);
        const hit = foundLocation(item, name, item.level);
        if (hit && !hits.some(other => other.name === hit.name && Math.hypot(other.lng - hit.lng, other.lat - hit.lat) < .002)) {
          if (item.level === '兴趣点') hits.push(hit);
          else hits.unshift(hit);
        }
      }
      return hits.slice(0, 12);
    },

    async reverse(point) {
      const { geocoder } = await loadLocationServices();
      const response = await runService(done => geocoder.getAddress(fromWorld(point.lng, point.lat), done));
      const match = response?.regeocode;
      const parts = match?.addressComponent;
      if (!parts) return null;
      const { province, city, district, township, adcode } = parts;
      const nearby = match.pois?.find(poi => typeof poi.name === 'string' && Number(poi.distance) <= 25);
      const region = [...new Set([province, city, district, township].filter(part => valueOf(part)))].join(' ');
      return {
        ...point, country: valueOf(parts.country, '中国'), province: valueOf(province), city: valueOf(city),
        district: valueOf(district), adcode: valueOf(adcode), region,
        name: valueOf(nearby?.name, match.formattedAddress, township, district),
        address: valueOf(match.formattedAddress), category: nearby ? valueOf(nearby.type).split(';').at(-1) : '地图选点'
      };
    }
  };

  window.loadTravelAMap = async function (container, initialView) {
    let api;
    try {
      api = await loadApi();
    } catch {
      return null;
    }
    if (!api) return null;
    const inChina = makeChinaBoundary();

    function toProvider(lng, lat) {
      const bounded = Math.max(-mercatorLimit, Math.min(mercatorLimit, lat));
      return inChina(lng, bounded) ? fromWorld(lng, bounded) : [lng, bounded];
    }

    function providerToWorld(lng, lat) {
      if (lng < 71 || lng > 139 || lat < 15 || lat > 57) return { lng, lat };
      const source = toWorld(lng, lat);
      return inChina(source.lng, source.lat) ? source : { lng, lat };
    }

    function boundedCenter(lng, lat) {
      const normalizedLng = ((lng + 180) % 360 + 360) % 360 - 180;
      return toProvider(normalizedLng, lat);
    }

    function boundedZoom(zoom) {
      return Math.max(minimumZoom, Math.min(maximumZoom, zoom));
    }

    const pane = document.createElement('div');
    pane.className = 'amap-pane';
    pane.setAttribute('aria-hidden', 'true');
    pane.inert = true;
    container.prepend(pane);
    let map;
    try {
      map = new api.Map(pane, {
        center: boundedCenter(...initialView.center),
        zoom: boundedZoom(initialView.zoom),
        zooms: [minimumZoom, maximumZoom],
        viewMode: '2D',
        mapStyle: 'amap://styles/fresh',
        lang: 'zh_cn',
        features: ['bg', 'road'],
        showLabel: true,
        showIndoorMap: false,
        resizeEnable: true,
        dragEnable: false,
        zoomEnable: true,
        touchZoom: false,
        doubleClickZoom: false,
        scrollWheel: false,
        rotateEnable: false,
        pitchEnable: false,
        keyboardEnable: false,
        jogEnable: false,
        animateEnable: false
      });
      await new Promise((resolve, reject) => {
        const timer = setTimeout(() => {
          map.off('complete', complete);
          reject(new Error('Map tiles timed out'));
        }, 6500);
        function complete() {
          clearTimeout(timer);
          map.off('complete', complete);
          resolve();
        }
        map.on('complete', complete);
      });
    } catch {
      map?.destroy();
      pane.remove();
      return null;
    }

    let detailedFeatures = false;
    return {
      map,
      pane,
      toProvider,
      toWorld: providerToWorld,
      inChina,
      sync({ lng, lat, pixelsPerDegree }) {
        const zoom = Math.log2(360 * pixelsPerDegree / 256);
        if ((zoom >= 14.5) !== detailedFeatures) {
          detailedFeatures = !detailedFeatures;
          map.setFeatures(detailedFeatures ? ['bg', 'road', 'building', 'point'] : ['bg', 'road']);
        }
        map.setZoomAndCenter(boundedZoom(zoom), boundedCenter(lng, lat), true);
      },
      project({ lng, lat }) {
        const position = map.lngLatToContainer(new api.LngLat(...toProvider(lng, lat)));
        return { x: position.x, y: position.y };
      },
      unproject({ x, y }) {
        const position = map.containerToLngLat(new api.Pixel(x, y));
        return providerToWorld(position.lng, position.lat);
      }
    };
  };
})();
