const fs = require('node:fs');
const { execFileSync } = require('node:child_process');
const path = require('node:path');
const catalog = require('./catalog-source.cjs');

const root = __dirname;
const read = file => fs.readFileSync(path.join(root,file),'utf8');
const write = (file,data) => fs.writeFileSync(path.resolve(root,file),data);
const toDataUri = (file,mime) => 'data:' + mime + ';base64,' + fs.readFileSync(path.join(root,file)).toString('base64');
const script = value => 'window.JOURNAL_CATALOG = ' + JSON.stringify(value).replaceAll('<','\\u003c') + ';';
write('catalog.json',JSON.stringify(catalog,null,2) + '\n');
write('preset.js',script(catalog) + '\n');

const offline = structuredClone(catalog);
const shrink = process.argv.includes('--compact');
for (const entry of Object.values(offline.images)) {
  if (shrink && entry.src.endsWith('.png')) {
    const compressed = execFileSync('magick',[path.resolve(root,entry.src),'-strip','-quality','90','webp:-'],{maxBuffer:8*1024*1024});
    entry.src = 'data:image/webp;base64,' + compressed.toString('base64');
  } else {
    entry.src = toDataUri(entry.src,entry.src.endsWith('.png')?'image/png':'image/webp');
  }
}
const css = ['brush','caveat'].reduce((style,name) => {
  const relative = 'assets/' + name + '.woff';
  return style.replace(relative,toDataUri(relative,'font/woff'));
},read('style.css'));
const license = read('字体授权-OFL.txt') + '\n\n' + read('Caveat-OFL.txt');
const html = read('journal.html')
  .replace(/<link rel="stylesheet" href="style\.css(?:\?[^"\s]*)?">/,() => '<style>\n' + css + '\n</style>')
  .replace('<link rel="stylesheet" href="journal-collab.css">',() => '<style>\n' + read('journal-collab.css') + '\n</style>')
  .replace(/<script src="preset\.js(?:\?[^"\s]*)?"><\/script>/,() => '<script>\n' + script(offline) + '\n</script>')
  .replace('<script src="models.js?v=collaboration"></script>',() => '<script>\n' + read('models.js') + '\n</script>')
  .replace('<script src="gestures.js"></script>',() => '<script>\n' + read('gestures.js') + '\n</script>')
  .replace('<script src="journal-store.js?v=collaboration"></script>',() => '<script>\n' + read('journal-store.js') + '\n</script>')
  .replace('<script src="vendor/html2canvas.min.js"></script>',() => '<script>\n' + read('vendor/html2canvas.min.js') + '\n</script>')
  .replace(/  <script src="(?:journal-operations|journal-collab|journal-collab-ui|vendor\/qrcode-generator\.min)\.js"><\/script>\r?\n/g,'')
  .replace(/<script src="editor\.js(?:\?[^"\s]*)?"><\/script>/,() => '<script>\n' + read('editor.js') + '\n</script>')
  .replace('</body>','<script type="text/plain" id="font-license">\n' + license + '\n</script>\n</body>');
const output = process.argv.slice(2).find(argument => argument !== '--compact') ?? 'journal-studio.html';
fs.writeFileSync(path.resolve(output),html);
