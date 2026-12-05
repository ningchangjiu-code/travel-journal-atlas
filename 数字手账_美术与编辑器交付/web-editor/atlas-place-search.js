(() => {
  'use strict';

  const indexURL = new URL('assets/atlas/place-index/', document.currentScript.src);
  const openSearchURL = 'https://photon.komoot.io/api/';
  const provinceNames = '北京 天津 河北 山西 内蒙古 辽宁 吉林 黑龙江 上海 江苏 浙江 安徽 福建 江西 山东 河南 湖北 湖南 广东 广西 海南 重庆 四川 贵州 云南 西藏 陕西 甘肃 青海 宁夏 新疆 台湾 香港 澳门'.split(' ');
  // OpenStreetMap coordinates verified through OpenMapTiles and Photon.
  const indexHighlights = [
    ['武功山（金顶）', 114.1733068, 27.4552028, '江西省', '萍乡市', '山峰', ['武功山', '金顶', '白鹤峰', '萍乡武功山']],
    ['石鼓寺', 114.1497248, 27.4697206, '江西省', '萍乡市', '寺庙', ['武功山石鼓寺']],
    ['沈子村', 114.1054201, 27.4652227, '江西省', '萍乡市', '村庄', ['武功山沈子村']],
    ['惹巴拉旅游景区', 109.5008665, 28.9972228, '湖南省', '龙山县', '景区', ['惹巴拉', '惹巴拉景区']],
    ['乐山大佛', 103.7693136, 29.5469169, '四川省', '乐山市', '历史遗迹', ['乐山大佛景区']],
  ];
  const categories = {
    peak: '山峰', volcano: '火山', attraction: '景点', viewpoint: '观景点',
    museum: '博物馆', historic: '历史遗址', village: '村庄', town: '乡镇',
    county: '区县', city: '城市', nature_reserve: '自然保护区', national_park: '国家公园', park: '公园',
  };
  const scenic = /景区|风景|景点|山峰|山脉|保护区|历史遗|博物馆|观景|寺庙|峡谷|湖泊|瀑布|河谷|公园/;
  const incidental = /售票|公交|停车|酒店|客栈|车站|住宅区|辅路/;
  const normalize = value => String(value || '').normalize('NFKC').toLocaleLowerCase('zh-CN').replace(/[^\p{L}\p{N}]/gu, '');
  const indexes = new Map();

  const namesFor = place => place.searchNames || [place.name, ...(place.aliases || [])].map(normalize);

  function queryScore(place, key) {
    const names = namesFor(place);
    if (names.includes(key)) return 80;
    const hasRegion = place.searchRegion || normalize(place.region);
    const locationParts = [place.province, place.city, place.district].map(normalize).filter(Boolean);
    const regionMatches = prefix => {
      if (!prefix) return false;
      if (hasRegion.includes(prefix)) return true;
      for (const area of locationParts) {
        if (prefix.startsWith(area)) prefix = prefix.slice(area.length);
        else {
          const short = area.replace(/(?:特别行政区|自治区|自治州|省|市|县|区)$/, '');
          if (short.length >= 2 && prefix.startsWith(short)) prefix = prefix.slice(short.length);
        }
      }
      return !prefix;
    };
    if (names.some(name => name.length >= 2 && key.endsWith(name) && regionMatches(key.slice(0, -name.length)))) return 76;
    const short = key.replace(/(?:国家级)?(?:风景名胜区|风景区|景区|旅游区)$/, '');
    if (short.length >= 2 && short !== key && scenic.test(place.category) &&
        names.some(name => name === short || short.endsWith(name) && regionMatches(short.slice(0, -name.length)))) return 72;
    if (names.some(name => name.startsWith(key))) return 52;
    if (names.some(name => name.includes(key))) return 39;
    return 0;
  }

  function relevance(place, key) {
    const score = queryScore(place, key);
    if (!score) return 0;
    const useful = scenic.test(place.category);
    const demoted = incidental.test(place.category + ' ' + place.name);
    return score + (useful ? 25 : 0) + (place.highlight ? 16 : 0)
      + (place.providerId ? 8 : 0) - (demoted ? 32 : 0);
  }

  function fromRow([name, lng, lat, province, city, category, aliases], highlight = false) {
    const region = [...new Set([province, city].filter(Boolean))].join(' · ');
    return { name, lng, lat, country: '中国', province, city, category, highlight, region, openPlace: true,
      searchNames: [name, ...aliases].map(normalize), searchRegion: normalize(region) };
  }

  function loadIndex(initial) {
    const bucket = (initial.codePointAt(0) >> 8).toString(16).padStart(2, '0');
    if (!indexes.has(bucket)) {
      indexes.set(bucket, fetch(new URL(bucket + '.json?v=1', indexURL), { signal: AbortSignal.timeout(4500) })
        .then(response => {
          if (response.status === 404) return [];
          if (!response.ok) throw new Error('Place index unavailable');
          return response.json();
        })
        .then(rows => rows.map(row => fromRow(row))).catch(() => {
          indexes.delete(bucket);
          return [];
        }));
    }
    return indexes.get(bucket);
  }

  function rank(query, candidates, dedupe = true) {
    const key = normalize(query);
    if (key.length < 2) return [];
    const ranked = candidates.map(place => ({ place, score: relevance(place, key) }))
      .filter(({ score }) => score > 0).sort((a, b) => b.score - a.score);
    if (!dedupe) return ranked.slice(0, 16).map(({ place }) => place);
    const results = [];
    for (const { place } of ranked) {
      if (results.some(other => {
        const distance = Math.hypot(other.lat - place.lat, other.lng - place.lng);
        return distance < .013 && normalize(other.name) === normalize(place.name)
          || distance < .05 && other.highlight && namesFor(other).includes(normalize(place.name)) && scenic.test(place.category);
      })) continue;
      results.push(place);
      if (results.length === 10) break;
    }
    return results;
  }

  async function local(query) {
    const key = normalize(query);
    const highlights = indexHighlights.map(row => fromRow(row, true));
    if ([...key].length < 2) return [];
    if (highlights.some(place => queryScore(place, key) >= 72)) return rank(query, highlights, false);
    if (!/^\p{Script=Han}/u.test(key)) return [];
    const starts = new Set([key[0]]);
    let name = key;
    for (let index = 0; index < 3; index++) {
      const region = name.match(/^.{2,12}?(?:省|自治区|自治州|特别行政区|市|县|区)(?=.{2,})/u);
      if (!region) break;
      name = name.slice(region[0].length);
      starts.add(name[0]);
    }
    const province = provinceNames.find(name => key.startsWith(name) && key.length >= name.length + 2);
    if (province) starts.add(key[province.length]);
    const places = (await Promise.all([...starts].map(loadIndex))).flat();
    return rank(query, [...highlights, ...places], false);
  }

  async function open(query, signal) {
    const url = new URL(openSearchURL);
    url.search = new URLSearchParams({ q: query, bbox: '72,17,136,54', limit: '14' });
    const response = await fetch(url, { signal: AbortSignal.any([signal, AbortSignal.timeout(6800)]) });
    if (!response.ok) throw new Error('Open place search unavailable');
    const { features } = await response.json();
    return (features || []).flatMap(({ geometry, properties: place }) => {
      if (!['CN', 'HK', 'MO', 'TW'].includes(place?.countrycode) || geometry?.type !== 'Point') return [];
      const [lng, lat] = geometry.coordinates;
      if (!place.name || !Number.isFinite(lng) || !Number.isFinite(lat)) return [];
      const province = place.state || '';
      const city = place.city || place.county || '';
      return [{
        name: place.name, lng, lat, country: '中国', province, city, district: place.district || '', openPlace: true,
        region: [...new Set([province, city, place.district].filter(Boolean))].join(' · '),
        category: categories[place.osm_value] || (place.osm_key === 'highway' ? '道路' : '地点'),
      }];
    });
  }

  window.TravelAtlasPlaceSearch = { local, open, rank, exact: (query, results) => {
    const key = normalize(query);
    return results.some(place => queryScore(place, key) >= 76);
  } };
})();
