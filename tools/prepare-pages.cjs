'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const editor = path.join(root, '数字手账_美术与编辑器交付/web-editor');
const destination = path.resolve(process.argv[2] || '_site');
const sourceArtwork = new Set(['china-environment-source.png', 'china-labelled-reference.png', 'china-painting-source.png']);

function publicOrigin(name) {
  const setting = process.env[name]?.trim();
  const service = setting ? new URL(setting) : null;
  if (service && (service.protocol !== 'https:' || service.origin !== setting.replace(/\/$/, ''))) {
    throw new Error(name + ' must be an HTTPS origin');
  }
  return service?.origin || 'off';
}

async function prepare() {
  const mapService = publicOrigin('ATLAS_AMAP_SERVICE_ORIGIN');
  const collaboration = publicOrigin('ATLAS_COLLAB_SERVICE_ORIGIN');
  await fs.mkdir(destination);
  const entries = await fs.readdir(editor, { withFileTypes: true });
  const files = entries.filter(entry => entry.isFile() && /\.(?:css|html|js|txt)$/.test(entry.name));
  await Promise.all(files.map(({name}) => fs.copyFile(path.join(editor, name),
    path.join(destination, name === 'index.html' ? 'atlas.html' : name))));
  await fs.copyFile(path.join(root, 'index.html'), path.join(destination, 'index.html'));
  await fs.cp(path.join(root, '网站开场'), path.join(destination, '网站开场'), {recursive: true});
  await Promise.all(['assets', 'vendor', 'map-lab'].map(directory =>
    fs.cp(path.join(editor, directory), path.join(destination, directory), {
      recursive: true,
      filter: source => path.basename(source) !== 'captures' && !sourceArtwork.has(path.basename(source))
    })));
  const qbjectBuild = path.join(editor,'public/vendor/qbject-book/embedded.html');
  await fs.access(qbjectBuild).catch(() => {
    throw new Error('Qbject 的独立书本还没有构建。请先在 third_party/the-book-of-qbject 运行 npm ci 和 npm run build。');
  });
  const qbjectDirectory=path.join(destination,'vendor/qbject-book');
  await fs.cp(path.join(editor,'public/vendor/qbject-book'),qbjectDirectory,{recursive:true});
  const { images } = JSON.parse(await fs.readFile(path.join(editor, 'catalog.json'), 'utf8'));
  await Promise.all(Object.values(images).map(async ({ src }) => {
    if (!src.startsWith('assets/') || src.includes('..') || src.includes('\\')) {
      throw new Error(`Journal image must be inside the site's assets directory: ${src}`);
    }
    const file = await fs.stat(path.join(destination, src)).catch(() => null);
    if (!file?.isFile()) throw new Error(`Journal image missing from Pages build: ${src}`);
  }));
  const mapPages = ['atlas.html', 'map-lab/index.html'];
  const journalPages = ['index.html', 'atlas.html', 'journal.html'];
  for (const file of [...new Set([...mapPages, ...journalPages]), 'assets/atlas/terrain-credits.html']) {
    const target = path.join(destination, file);
    let html = await fs.readFile(target, 'utf8');
    if (mapPages.includes(file)) html = html.replace('</head>', `  <meta name="atlas-amap-service" content="${mapService}">\n</head>`);
    if (journalPages.includes(file)) html = html.replace('</head>', `  <meta name="journal-collab-service" content="${collaboration}">\n</head>`);
    await fs.writeFile(target, html.replace(/(?: · )?<a href="[^"]*captures\/">[^<]*<\/a>/, ''));
  }
  await fs.writeFile(path.join(destination, '.nojekyll'), '');
}

prepare().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
