'use strict';

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream');
const { Readable } = require('node:stream');
const { parseEnv } = require('node:util');
const { createCollaboration } = require('./collaboration.cjs');

const envPath = process.env.ATLAS_ENV_FILE || path.join(__dirname, '.env.local');
const localEnv = fs.existsSync(envPath) ? parseEnv(fs.readFileSync(envPath, 'utf8')) : {};
const key = process.env.NEXT_PUBLIC_AMAP_KEY || localEnv.NEXT_PUBLIC_AMAP_KEY;
const securityCode = process.env.NEXT_PUBLIC_AMAP_SECURITY_CODE || localEnv.NEXT_PUBLIC_AMAP_SECURITY_CODE;
const port = Number(process.env.ATLAS_PORT || 49182);
const host = process.env.ATLAS_HOST || '127.0.0.1';
const siteOrigin = process.env.ATLAS_SITE_ORIGIN;
const project = '数字手账_美术与编辑器交付';
const opening = '网站开场';
const collaboration = createCollaboration({
  directory: process.env.ATLAS_DATA_DIR || localEnv.ATLAS_DATA_DIR || path.join(__dirname, '.atlas-data'),
  editor: path.join(__dirname, project, 'web-editor'),
  siteOrigin,
  trustLocalProxy: process.env.ATLAS_TRUST_LOCAL_PROXY === '1'
});
const mapServices = new Map([
  ['/v4/map/styles', 'https://webapi.amap.com'],
  ['/v3/vectormap', 'https://fmap01.amap.com'],
  ['/v3/place/text', 'https://restapi.amap.com'],
  ['/v3/geocode/geo', 'https://restapi.amap.com'],
  ['/v3/geocode/regeo', 'https://restapi.amap.com']
]);
const media = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2'
};

function answer(response, status, body) {
  response.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8' });
  response.end(body);
}

async function proxyMap(request, response, url) {
  const endpoint = url.pathname.slice('/_AMapService'.length);
  const origin = mapServices.get(endpoint);
  if (!origin || !key || !securityCode) return answer(response, 404, 'Map service unavailable');
  const upstream = new URL(endpoint + url.search, origin);
  upstream.searchParams.set('key', key);
  upstream.searchParams.set('jscode', securityCode);
  const incomingReferrer = request.headers.referer;
  const headers = incomingReferrer ? { referer: incomingReferrer } : {};
  try {
    const result = await fetch(upstream, { headers, redirect: 'error', signal: AbortSignal.timeout(7000) });
    response.writeHead(result.status, {
      'Content-Type': result.headers.get('content-type') || 'application/octet-stream',
      'Cache-Control': endpoint.startsWith('/v3/place/') || endpoint.startsWith('/v3/geocode/')
        ? 'no-store' : 'private, max-age=1800'
    });
    if (request.method === 'HEAD' || !result.body) response.end();
    else pipeline(Readable.fromWeb(result.body), response, () => {});
  } catch {
    answer(response, 502, 'Map service unavailable');
  }
}

function sendFile(request, response, pathname) {
  let parts = pathname.split('/').filter(Boolean);
  if (parts.some(part => part.startsWith('.') || /[\\:\0]/.test(part))) return answer(response, 404, 'Not found');
  const openingPage = !parts.length || (parts.length === 1 && parts[0] === 'index.html');
  const openingAsset = parts[0] === opening;
  if (openingPage) parts = ['index.html'];
  else if (openingAsset && parts.length === 1) parts.push('index.html');
  else if (!openingAsset && parts[0] !== project) parts = [project, 'web-editor', ...parts];
  if (parts.length === 2 && parts[1] === 'web-editor') parts.push('index.html');
  if (parts.length === 3 && parts[0] === project && parts[1] === 'web-editor' && parts[2] === 'atlas.html') parts[2] = 'index.html';
  if (parts.length >= 4 && parts[0] === project && parts[1] === 'web-editor'
    && parts[2] === 'vendor' && parts[3] === 'qbject-book') {
    parts.splice(2,0,'public');
  }
  if (parts[0] === project && parts[1] === 'web-editor' && parts[2] === 'map-lab'
      && (parts.length === 3 || (parts.length === 4 && parts[3] === 'captures'))) parts.push('index.html');
  const atlasProject = parts[0] === project && parts[1] === 'web-editor';
  const allowed = openingPage || openingAsset || atlasProject
    || (parts[0] === project && parts[1] === 'HANDOFF.md');
  const filename = path.join(__dirname, ...parts);
  const extension = path.extname(filename);
  const type = media[extension];
  if (!allowed || !type) return answer(response, 404, 'Not found');
  fs.stat(filename, (error, stats) => {
    if (error || !stats.isFile()) return answer(response, 404, 'Not found');
    const headers = { 'Content-Type': type, 'Content-Length': stats.size, 'X-Content-Type-Options': 'nosniff' };
    if (['.html', '.js', '.css'].includes(extension)) headers['Cache-Control'] = 'no-cache';
    response.writeHead(200, headers);
    if (request.method === 'HEAD') response.end();
    else pipeline(fs.createReadStream(filename), response, () => {});
  });
}

const server = http.createServer(async (request, response) => {
  let url;
  let pathname;
  try {
    url = new URL(request.url, 'http://localhost');
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return answer(response, 400, 'Invalid URL');
  }
  if (pathname.startsWith('/api/collab/')) return collaboration(request, response, pathname);
  if (!['GET', 'HEAD'].includes(request.method)) return answer(response, 405, 'Method not allowed');
  if (siteOrigin && request.headers.origin === siteOrigin
    && (pathname === '/api/map-config' || pathname.startsWith('/_AMapService/'))) {
    response.setHeader('Access-Control-Allow-Origin', siteOrigin);
    response.setHeader('Vary', 'Origin');
  }
  if (pathname === '/api/map-config') {
    response.writeHead(key && securityCode ? 200 : 503, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store'
    });
    return response.end(request.method === 'HEAD' ? undefined : JSON.stringify(key && securityCode ? { key } : {}));
  }
  if (pathname === '/_AMapService/v3/log/init') {
    response.writeHead(204, { 'Cache-Control': 'no-store' });
    return response.end();
  }
  if (pathname.startsWith('/_AMapService/')) return proxyMap(request, response, url);
  if (pathname === '/map-lab' || pathname === '/map-lab/') {
    response.writeHead(302, { Location: '/' + encodeURIComponent(project) + '/web-editor/map-lab/' + url.search });
    return response.end();
  }
  sendFile(request, response, pathname);
});

server.listen(port, host, () => {
  console.log('Travel Atlas at http://' + host + ':' + server.address().port + '/');
  console.log(key && securityCode ? 'AMap configuration loaded' : 'AMap configuration unavailable');
});
