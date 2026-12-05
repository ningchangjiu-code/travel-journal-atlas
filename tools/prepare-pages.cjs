'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const editor = path.resolve(__dirname, '../数字手账_美术与编辑器交付/web-editor');
const destination = path.resolve(process.argv[2] || '_site');
const sourceArtwork = new Set(['china-environment-source.png', 'china-labelled-reference.png', 'china-painting-source.png']);

async function prepare() {
  const setting = process.env.ATLAS_AMAP_SERVICE_ORIGIN?.trim();
  const service = setting ? new URL(setting) : null;
  if (service && (service.protocol !== 'https:' || service.origin !== setting.replace(/\/$/, ''))) {
    throw new Error('ATLAS_AMAP_SERVICE_ORIGIN must be an HTTPS origin');
  }
  await fs.mkdir(destination);
  const entries = await fs.readdir(editor, { withFileTypes: true });
  const files = entries.filter(entry => entry.isFile() && /\.(?:css|html|js|txt)$/.test(entry.name));
  await Promise.all(files.map(entry => fs.copyFile(path.join(editor, entry.name), path.join(destination, entry.name))));
  await Promise.all(['assets', 'vendor', 'map-lab'].map(directory =>
    fs.cp(path.join(editor, directory), path.join(destination, directory), {
      recursive: true,
      filter: source => path.basename(source) !== 'captures' && !sourceArtwork.has(path.basename(source))
    })));
  const { images } = JSON.parse(await fs.readFile(path.join(editor, 'catalog.json'), 'utf8'));
  await Promise.all(Object.values(images).map(async ({ src }) => {
    if (!src.startsWith('assets/') || src.includes('..') || src.includes('\\')) {
      throw new Error(`Journal image must be inside the site's assets directory: ${src}`);
    }
    const file = await fs.stat(path.join(destination, src)).catch(() => null);
    if (!file?.isFile()) throw new Error(`Journal image missing from Pages build: ${src}`);
  }));
  const content = service?.origin || 'off';
  const pages = ['index.html', 'map-lab/index.html'];
  for (const file of [...pages, 'assets/atlas/terrain-credits.html']) {
    const target = path.join(destination, file);
    let html = await fs.readFile(target, 'utf8');
    if (pages.includes(file)) html = html.replace('</head>', `  <meta name="atlas-amap-service" content="${content}">\n</head>`);
    await fs.writeFile(target, html.replace(/(?: · )?<a href="[^"]*captures\/">[^<]*<\/a>/, ''));
  }
  await fs.writeFile(path.join(destination, '.nojekyll'), '');
}

prepare().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
