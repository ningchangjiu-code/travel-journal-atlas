'use strict';

const fs = require('node:fs/promises');
const path = require('node:path');
const {backup, DatabaseSync} = require('node:sqlite');

const retention = 2 * 24 * 60 * 60 * 1000;
const snapshotName = /^journals-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z\.sqlite$/;
const nginxSnapshotName = /^nginx\.[A-Za-z0-9]+$/;

async function takeSnapshot(source, directory) {
  if (!source || !directory) throw new Error('Expected the source database and backup directory');
  process.umask(0o077);
  await fs.mkdir(directory, {recursive:true, mode:0o700});
  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const target = path.join(directory, 'journals-' + stamp + '.sqlite');
  const temporary = await fs.mkdtemp(path.join(directory, '.journals-'));
  const copy = path.join(temporary, 'snapshot.sqlite');
  try {
    const live = new DatabaseSync(source, {readOnly:true});
    try { await backup(live, copy); }
    finally { live.close(); }

    const restored = new DatabaseSync(copy);
    try {
      // Make the copy self-contained without a WAL file.
      restored.exec('PRAGMA journal_mode = DELETE');
      if (restored.prepare('PRAGMA integrity_check').get().integrity_check !== 'ok'
          || restored.prepare('PRAGMA foreign_key_check').get()) {
        throw new Error('The backup did not pass its database integrity checks');
      }
    } finally { restored.close(); }
    await fs.rename(copy, target);
  } finally {
    await fs.rm(temporary, {recursive:true, force:true});
  }

  for (const entry of await fs.readdir(directory, {withFileTypes:true})) {
    if (!entry.isFile() || (!snapshotName.test(entry.name) && !nginxSnapshotName.test(entry.name))) continue;
    const file = path.join(directory, entry.name);
    const timestamp = snapshotName.test(entry.name)
      ? Date.parse(entry.name.slice('journals-'.length,-'.sqlite'.length).replace(/T(\d\d)-(\d\d)-(\d\d)-(\d{3})Z$/,'T$1:$2:$3.$4Z'))
      : (await fs.stat(file)).mtimeMs;
    if (!Number.isFinite(timestamp)) continue;
    if(now.getTime()-timestamp>retention)await fs.unlink(file);
  }
  return target;
}

takeSnapshot(...process.argv.slice(2)).then(file => console.log(file)).catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
