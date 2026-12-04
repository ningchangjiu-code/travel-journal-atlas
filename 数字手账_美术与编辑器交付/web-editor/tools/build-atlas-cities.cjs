'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const vm = require('node:vm');

const source = 'https://geo.datav.aliyun.com/areas_v3/bound/100000_full_city.json';
// WGS84 city centers for municipalities and places outside the mainland DataV city list.
const additional = [
  ['北京', 116.407, 39.905], ['天津', 117.201, 39.118], ['上海', 121.473, 31.23],
  ['重庆', 106.552, 29.564], ['香港', 114.174, 22.303], ['澳门', 113.546, 22.199],
  ['台北', 121.565, 25.04], ['新北', 121.465, 25.013], ['基隆', 121.741, 25.129],
  ['桃园', 121.301, 24.994], ['新竹', 120.969, 24.804], ['苗栗', 120.821, 24.561],
  ['台中', 120.674, 24.147], ['彰化', 120.541, 24.079], ['南投', 120.685, 23.909],
  ['斗六', 120.54, 23.707], ['嘉义', 120.448, 23.48], ['台南', 120.198, 22.998],
  ['高雄', 120.302, 22.627], ['屏东', 120.488, 22.676], ['宜兰', 121.753, 24.756],
  ['花莲', 121.606, 23.992], ['台东', 121.144, 22.757], ['马公', 119.566, 23.569],
  ['金城', 118.318, 24.433], ['南竿', 119.932, 26.147]
];

async function build() {
  const input = process.argv[2];
  const data = input ? JSON.parse(await fs.readFile(input, 'utf8'))
    : await fetch(source, { signal: AbortSignal.timeout(15000) }).then(response => {
      if (!response.ok) throw new Error('City data HTTP ' + response.status);
      return response.json();
    });
  const rows = Array.isArray(data) ? data : data.features.map(feature => feature.properties);
  const adapter = await fs.readFile(path.resolve(__dirname, '../atlas-amap.js'), 'utf8');
  const window = {};
  vm.runInNewContext(adapter, { window });
  const toWorld = window.TravelAMapPlaces.toWorld;
  const mainland = rows.filter(city => city.level === 'city' && city.center)
    .map(city => {
      const { lng, lat } = toWorld(...city.center);
      return [city.name.replace(/市$/, ''), Number(lng.toFixed(6)), Number(lat.toFixed(6))];
    });
  if (mainland.length < 300) throw new Error('Incomplete city data');
  const contents = [
    '// DataV GeoAtlas and supplemental city centers. All coordinates are WGS84 [longitude, latitude].',
    'window.TRAVEL_ATLAS_CITIES = [',
    [...mainland, ...additional].map(city => '  ' + JSON.stringify(city)).join(',\n'),
    '];',
    ''
  ].join('\n');
  await fs.writeFile(path.resolve(__dirname, '../assets/atlas/china-cities.js'), contents, 'utf8');
  console.log(`${mainland.length + additional.length} city and regional centers`);
}

build().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
