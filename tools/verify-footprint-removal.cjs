'use strict';

const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {mkdtemp, rm} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const path = require('node:path');
const {chromium} = require(process.env.ATLAS_PLAYWRIGHT_MODULE || 'playwright');

async function run() {
  const directory = await mkdtemp(path.join(tmpdir(), 'daygrove-footprints-'));
  let server;
  let browser;
  try {
    const child = spawn(process.execPath, [path.join(__dirname, '../serve.cjs')], {
      env: {...process.env, ATLAS_DATA_DIR:directory, ATLAS_HOST:'127.0.0.1', ATLAS_PORT:'0'},
      stdio:['ignore','pipe','inherit']
    });
    server = {process:child, origin:''};
    let output = '';
    for await (const chunk of child.stdout.iterator({destroyOnReturn:false})) {
      output += String(chunk);
      const address = /Travel Atlas at (http:\/\/127\.0\.0\.1:\d+)\//.exec(output)?.[1];
      if (address) {
        server.origin = address;
        break;
      }
    }
    if (!server.origin) throw new Error('The local site did not start');

    browser = await chromium.launch({
      headless:true,
      ...(process.env.ATLAS_TEST_BROWSER ? {channel:process.env.ATLAS_TEST_BROWSER} : {}),
      args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']
    });
    const context = await browser.newContext({viewport:{width:1280,height:850}});
    const firstTab = await context.newPage();
    const secondTab = await context.newPage();
    await Promise.all([firstTab,secondTab].map(page => page.goto(server.origin + '/atlas.html')));
    await Promise.all([firstTab,secondTab].map(page =>
      page.waitForFunction(() => Boolean(window.AtlasData && document.querySelector('#world-map')))));

    const ids = await firstTab.evaluate(async () => {
      const trip = await window.AtlasData.createTrip({name:'足迹删除测试'});
      const records = [];
      for (const [name,lng,lat] of [['广东足迹一',113.3,23.1],['广东足迹二',113.5,23.2]]) {
        records.push((await window.AtlasData.savePlace({
          name,country:'中国',province:'广东',tripId:trip.id,lat,lng,date:'2026-12-06'
        })).id);
      }
      return records;
    });
    await firstTab.reload();
    const regionPin = firstTab.locator('#world-map [data-location-id="region-114-24"]');
    await regionPin.waitFor({timeout:15000});
    await regionPin.click();
    await firstTab.getByRole('heading', {name:'区域足迹',exact:true}).waitFor();
    await firstTab.getByRole('button', {name:'移除此组足迹',exact:true}).click();
    await firstTab.locator('#delete-dialog[open]').waitFor();
    await firstTab.locator('#confirm-delete').click();

    const removed = await firstTab.waitForFunction(async expected => {
      const result = await window.AtlasData.listAtlas();
      return expected.every(id => result.hiddenFootprints.includes(id))
        && expected.every(id => result.places.some(place => place.id === id));
    },ids,{timeout:10000});
    await removed.dispose();
    await secondTab.reload();
    await secondTab.waitForFunction(async expected => {
      const result = await window.AtlasData.listAtlas();
      return expected.every(id => result.hiddenFootprints.includes(id))
        && expected.every(id => result.places.some(place => place.id === id));
    },ids,{timeout:10000});
    assert.equal(await secondTab.locator('#world-map [data-location-id="region-114-24"]').count(),0);

    await secondTab.locator('#toggle-trips').click();
    const restore = secondTab.locator('#restore-footprints');
    await restore.waitFor();
    await restore.click();
    await secondTab.waitForFunction(async expected => {
      const result = await window.AtlasData.listAtlas();
      return expected.every(id => !result.hiddenFootprints.includes(id))
        && expected.every(id => result.places.some(place => place.id === id));
    },ids,{timeout:10000});
    await secondTab.locator('#world-map [data-location-id="region-114-24"]').waitFor({timeout:10000});

    const clearId = await secondTab.evaluate(async () => {
      const trip = (await window.AtlasData.listAtlas()).trips[0];
      return (await window.AtlasData.savePlace({name:'清空按钮测试',country:'中国',province:'广东',
        tripId:trip.id,lat:21.1,lng:109.5,date:'2026-12-06'})).id;
    });
    const allIds = [...ids,clearId];
    await secondTab.reload();
    await secondTab.locator('#toggle-trips').click();
    await secondTab.locator('#clear-footprints').click();
    await secondTab.locator('#confirm-delete').click();
    await secondTab.waitForFunction(async expected => {
      const result = await window.AtlasData.listAtlas();
      return expected.every(id => result.hiddenFootprints.includes(id));
    },allIds,{timeout:10000});
    await secondTab.reload();
    await secondTab.locator('#toggle-trips').click();
    await secondTab.locator('#restore-footprints').waitFor();
    await secondTab.locator('#restore-footprints').click();
    await secondTab.waitForFunction(async expected => {
      const result = await window.AtlasData.listAtlas();
      return expected.every(id => !result.hiddenFootprints.includes(id));
    },allIds,{timeout:10000});

    const legacy = await secondTab.evaluate(async () => window.AtlasData.savePlace({
      name:'仅用于删除回归测试',country:'中国',province:'广东',
      tripId:(await window.AtlasData.listAtlas()).trips[0].id,lat:23.2,lng:113.2,date:'2026-12-06'
    }));
    await secondTab.evaluate(async id => window.AtlasData.deletePlace(id),legacy.id);
    const final = await secondTab.evaluate(async () => window.AtlasData.listAtlas());
    assert.ok(!final.places.some(place => place.id === legacy.id));
    assert.deepEqual(final.hiddenFootprints,[]);
    console.log('PASS grouped removal, persisted hidden markers, cross-tab visibility, restore, and permanent legacy-place deletion');
    await context.close();
  } finally {
    await browser?.close().catch(() => {});
    if (server?.process.exitCode === null && server.process.signalCode === null) {
      const exited = once(server.process,'exit');
      server.process.kill();
      await exited;
    }
    await rm(directory,{recursive:true,force:true});
  }
}

run().catch(error => {
  console.error(error.stack || error);
  process.exitCode = 1;
});
