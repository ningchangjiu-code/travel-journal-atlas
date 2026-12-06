'use strict';

const assert = require('node:assert/strict');
const {DatabaseSync} = require('node:sqlite');
const {spawnSync} = require('node:child_process');
const {mkdtemp, mkdir, copyFile, writeFile, access, rm, utimes} = require('node:fs/promises');
const path = require('node:path');
const {tmpdir} = require('node:os');

const retention = 2 * 24 * 60 * 60 * 1000;
const timestampedName = date => 'journals-' + date.toISOString().replace(/[:.]/g, '-') + '.sqlite';

async function assertDatabase(file) {
  const database = new DatabaseSync(file, {readOnly:true});
  try {
    assert.equal(database.prepare('PRAGMA integrity_check').get().integrity_check, 'ok');
    assert.equal(database.prepare('SELECT entry FROM recovery_test').get().entry, 'saved');
  } finally { database.close(); }
}

async function run() {
  const directory = await mkdtemp(path.join(tmpdir(), 'travel-journal-backup-verify-'));
  try {
    const database = path.join(directory, 'journals.sqlite');
    const backups = path.join(directory, 'backups');
    await mkdir(backups);

    const live = new DatabaseSync(database);
    try {
      live.exec("CREATE TABLE recovery_test(entry TEXT); INSERT INTO recovery_test VALUES(char(115,97,118,101,100));");
    } finally { live.close(); }

    const now = new Date();
    const expired = path.join(backups, timestampedName(new Date(now.getTime() - retention - 60_000)));
    const recent = path.join(backups, timestampedName(new Date(now.getTime() - 60 * 60 * 1000)));
    const expiredNginx = path.join(backups, 'nginx.oldBackup');
    const invalidName = path.join(backups, 'journals-2026-99-77T41-73-81-999Z.sqlite');
    const unrelated = path.join(backups, 'unrelated.txt');
    await Promise.all([
      copyFile(database, expired),
      copyFile(database, recent),
      writeFile(expiredNginx, 'remove expired nginx config backup'),
      writeFile(invalidName, 'keep invalidly named file'),
      writeFile(unrelated, 'keep unrelated file')
    ]);
    await utimes(expiredNginx, new Date(now.getTime() - retention - 60_000), new Date(now.getTime() - retention - 60_000));

    const result = spawnSync(process.execPath,
      [path.join(__dirname, '../deploy/travel-journal-backup.cjs'), database, backups],
      {encoding:'utf8', windowsHide:true});
    assert.equal(result.status, 0, result.stderr || result.stdout);

    const created = result.stdout.trim().split(/\r?\n/).at(-1);
    await assert.rejects(access(expired));
    await assert.rejects(access(expiredNginx));
    await Promise.all([access(recent), access(invalidName), access(unrelated), access(created)]);
    await Promise.all([assertDatabase(recent), assertDatabase(created)]);
    console.log('PASS SQLite snapshot, integrity check, and deletion of expired database and Nginx backups while retaining recent or unrelated files');
  } finally {
    await rm(directory, {recursive:true, force:true});
  }
}

run().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
