'use strict';

const assert = require('node:assert/strict');
const {spawn} = require('node:child_process');
const {mkdtemp,rm} = require('node:fs/promises');
const {once} = require('node:events');
const {tmpdir} = require('node:os');
const path = require('node:path');
const {randomBytes} = require('node:crypto');
const {chromium} = require(process.env.ATLAS_PLAYWRIGHT_MODULE || 'playwright');

let server;
let browser;
let directory;
let phase='server startup';

async function startServer() {
  directory=await mkdtemp(path.join(tmpdir(),'daygrove-qbject-'));
  const child=spawn(process.execPath,[path.join(__dirname,'../serve.cjs')],{
    env:{...process.env,ATLAS_DATA_DIR:directory,ATLAS_HOST:'127.0.0.1',ATLAS_PORT:'0'},
    stdio:['ignore','pipe','inherit']
  });
  server={process:child,origin:''};
  let output='';
  for await(const chunk of child.stdout.iterator({destroyOnReturn:false})) {
    output+=String(chunk);
    const match=/Travel Atlas at (http:\/\/127\.0\.0\.1:\d+)\//.exec(output);
    if(match){server.origin=match[1];return;}
  }
  throw new Error('The local Daygrove preview did not start');
}

async function stopServer() {
  if(server?.process.exitCode!==null&&server?.process.exitCode!==undefined)return;
  if(server?.process.exitCode!==null||server?.process.signalCode!==null)return;
  const exit=once(server.process,'exit');
  server.process.kill();
  await exit;
}

async function createTestJournal(page,{pageCount=5,title='枝间立体书浏览器测试'}={}) {
  await page.goto(server.origin+'/atlas.html#journals');
  await page.waitForFunction(()=>Boolean(window.AtlasData&&window.JournalStore),null,{timeout:15000});
  const place=await page.evaluate(async title => {
    const trip=await window.AtlasData.createTrip({name:'3D 装订测试',color:'#697849'});
    const placeRecord=await window.AtlasData.savePlace({name:'枝间测试地点',country:'中国',tripId:trip.id,
      lat:25.274,lng:110.295,date:'2026-12-01',story:'同一份手账的真实页面纹理'});
    const meta=await window.JournalStore.create({placeId:placeRecord.id,placeName:placeRecord.name,
      title,date:'2026-12-01',tripId:trip.id,templateId:'blank-paper',story:'来自枝间真实记录数据'});
    return {id:meta.id,place:placeRecord.id};
  },title);
  await page.addScriptTag({url:server.origin+'/preset.js'});
  await page.waitForFunction(()=>Boolean(window.JOURNAL_CATALOG),null,{timeout:15000});
  await page.evaluate(async ({id,pageCount}) => {
    const catalog=window.JOURNAL_CATALOG;
    const pages=Array.from({length:pageCount},(_,index)=>{
      const palette=['#fde6d7','#dcebd9','#dde6f2','#f4e4b8','#e8ddf3'];
      const templateId=index===0&&catalog.templates.some(item=>item.id==='botany-travel')?'botany-travel':'blank-paper';
      const template=catalog.templates.find(item=>item.id===templateId)||catalog.templates[0];
      const doc={schemaVersion:2,templateId:template.id,
        background:structuredClone({...template.background,assetId:template.backgroundAsset}),
        layers:template.layers.map(layer=>{
          const asset=layer.assetId&&catalog.assets[layer.assetId];
          const item=structuredClone(asset?{...asset.props,...layer}:layer);
          if(item.frame?.slots){
            const preview=template.preview.photos[item.id];
            if(preview)Object.assign(item,structuredClone(preview));
          }
          if(typeof item.text==='string')item.text='枝间测试 · 第 '+(index+1)+' 页';
          return item;
        })};
      doc.background.color=palette[index];
      if(!doc.layers.some(layer=>layer.type==='text')){
        doc.layers.push({id:'text-beef-'+index,type:'text',name:'纹理验证文字',x:120,y:180,w:840,h:120,
          angle:-2,variant:'headline',text:'枝间测试 · 第 '+(index+1)+' 页',fontSize:76,color:'#334436'});
      }
      return {id:'book-page-'+(index+1),document:doc};
    });
    const snapshot={format:'journal-notebook',schemaVersion:1,activeId:pages[0].id,pages};
    if(!await window.JournalStore.save(id,snapshot))throw new Error('Test notebook did not persist');
  },{...place,pageCount});
  return {...place,pageCount};
}

async function run() {
  await startServer();
  browser=await chromium.launch({headless:true,
    ...(process.env.ATLAS_CHROMIUM_EXECUTABLE?{executablePath:process.env.ATLAS_CHROMIUM_EXECUTABLE}
      :process.env.ATLAS_TEST_BROWSER?{channel:process.env.ATLAS_TEST_BROWSER}:{}),
    args:['--enable-webgl','--ignore-gpu-blocklist','--enable-unsafe-swiftshader']});
  const context=await browser.newContext({viewport:{width:1440,height:960}});
  const page=await context.newPage();
  const failures=[];
  const excludedAssetRequests=[];
  const events=[];
  page.on('pageerror',error=>failures.push(error.stack||error.message));
  context.on('request',request=>{
    if(/tboq-assets|\/video\/|\/img\//i.test(request.url()))excludedAssetRequests.push(request.url());
  });
  page.on('response',response=>{
    if(response.url().includes('/vendor/qbject-book/')&&response.status()>=400)failures.push(response.status()+' '+response.url());
  });
  await page.addInitScript(()=>{
    window.daygroveBookEvents=[];
    window.daygroveBookSurfaces=[];
    window.daygroveBookInitSurfaceIds=[];
    let surfaceIndex=0;
    const originalCreateObjectURL=URL.createObjectURL.bind(URL);
    URL.createObjectURL=blob=>{
      if(blob.type==='image/png'){
        const index=surfaceIndex++;
        void createImageBitmap(blob).then(bitmap=>{
          const canvas=document.createElement('canvas');
          canvas.width=bitmap.width;
          canvas.height=bitmap.height;
          const context=canvas.getContext('2d');
          context.drawImage(bitmap,0,0);
          const pixels=context.getImageData(0,0,bitmap.width,bitmap.height).data;
          let darkPixels=0;
          for(let y=0;y<bitmap.height;y+=5){
            for(let x=0;x<bitmap.width;x+=5){
              const offset=(y*bitmap.width+x)*4;
              if(pixels[offset]<125&&pixels[offset+1]<135&&pixels[offset+2]<125)darkPixels++;
            }
          }
          window.daygroveBookSurfaces[index]={type:blob.type,width:bitmap.width,height:bitmap.height,darkPixels};
          bitmap.close();
        });
      }
      return originalCreateObjectURL(blob);
    };
    window.addEventListener('message',event=>{
      if(event.origin===location.origin&&event.data?.type==='INIT_BOOK'&&Array.isArray(event.data.surfaces))
        window.daygroveBookInitSurfaceIds=event.data.surfaces.map(surface=>surface.id);
      if(event.origin===location.origin&&event.source===document.querySelector('#qbject-book-frame')?.contentWindow)
        window.daygroveBookEvents.push(event.data);
    });
  });

  try {
    phase='create an original notebook and visit its map';
    const record=await createTestJournal(page);
    await page.goto(server.origin+'/atlas.html?place='+encodeURIComponent(record.place));
    await page.locator('#detail-title').waitFor({timeout:15000});
    assert.equal(await page.locator('.detail-journal-link').count(),1);
    await page.locator('.detail-journal-link').click();
    await page.waitForURL(url=>url.searchParams.get('journal')===record.id&&url.searchParams.get('book')==='1',{timeout:15000});

    phase='load the Qbject 3D book from the map entry';
    const frame=page.frameLocator('#qbject-book-frame');
    await frame.locator('canvas.flipbook-canvas').waitFor({timeout:20000});
    await page.waitForFunction(()=>window.daygroveBookEvents.some(event=>event.type==='BOOK_READY'),null,{timeout:30000});
    await page.waitForFunction(()=>window.daygroveBookSurfaces.filter(Boolean).length===5,null,{timeout:10000});
    assert.equal(await page.locator('#book-error').isVisible(),false);
    assert.match(await page.locator('#book-page-label').textContent(),/1\s*[-–]\s*2\s*\/\s*5/);
    assert.deepEqual(await page.evaluate(()=>window.daygroveBookEvents.filter(event=>event.type==='BOOK_READY').map(event=>event.pageCount)),[5]);
    const textureDetails=await page.evaluate(()=>window.daygroveBookSurfaces);
    assert.ok(textureDetails.every(texture=>texture.type==='image/png'&&texture.width===764&&texture.height===1080),
      'Each journal page is rasterized at the book texture dimensions');
    assert.ok(textureDetails.every(texture=>texture.darkPixels>5),
      'The generated textures contain rendered page content: '+JSON.stringify(textureDetails));
    const bookFrameWindow=page.frames().find(candidate=>candidate.url().endsWith('/vendor/qbject-book/embedded.html'));
    assert.deepEqual(await bookFrameWindow.evaluate(()=>window.daygroveBookInitSurfaceIds),
      ['book-page-1','book-page-2','book-page-3','book-page-4','book-page-5'],
      'The adapter receives each page once and in notebook order');
    assert.equal(await page.evaluate(()=>typeof window.html2canvas),'function',
      'The journal loads its local page renderer before the editor');
    console.log('PASS original Three.js book, first-page/front-back texture order and map entry');

    phase='turn a physical page and synchronize the displayed index';
    const firstSpread=await frame.locator('canvas.flipbook-canvas').screenshot();
    await page.locator('#book-next').click();
    await page.waitForFunction(()=>window.daygroveBookEvents.some(event=>event.type==='PAGE_CHANGED'&&event.pageIndex===2),null,{timeout:8000});
    assert.match(await page.locator('#book-page-label').textContent(),/3\s*[-–]\s*4\s*\/\s*5/);
    const secondSpread=await frame.locator('canvas.flipbook-canvas').screenshot();
    assert.notDeepEqual(firstSpread,secondSpread,'Turning the original 3D book changes its rendered pages');
    await page.locator('#book-next').click();
    await page.waitForFunction(()=>window.daygroveBookEvents.some(event=>event.type==='PAGE_CHANGED'&&event.pageIndex===4),null,{timeout:8000});
    assert.match(await page.locator('#book-page-label').textContent(),/5\s*\/\s*5/);
    await page.locator('#book-previous').click();
    await page.waitForFunction(()=>window.daygroveBookEvents.filter(event=>event.type==='PAGE_CHANGED'&&event.pageIndex===2).length>=2,null,{timeout:8000});
    assert.match(await page.locator('#book-page-label').textContent(),/3\s*[-–]\s*4\s*\/\s*5/);
    await page.locator('#book-previous').click();
    await page.waitForFunction(()=>window.daygroveBookEvents.some(event=>event.type==='PAGE_CHANGED'&&event.pageIndex===0),null,{timeout:8000});
    assert.match(await page.locator('#book-page-label').textContent(),/1\s*[-–]\s*2\s*\/\s*5/);
    console.log('PASS animated three-dimensional page turn and chapter index synchronization');

    phase='edit a notebook page in the existing editor and refresh its 3D texture';
    await page.locator('#book-edit-page').click();
    assert.equal(await page.locator('#spread-view').getAttribute('aria-pressed'),'false',
      'The existing editor opens on one page by default');
    assert.equal(await page.locator('#facing-leaf').isVisible(),false,
      'A new page does not show an unrelated blank facing page');
    await page.locator('#add-text-layer').click();
    await page.locator('#properties textarea').fill('纹理更新验证 · 橘子汽水');
    await page.locator('#properties textarea').press('Tab');
    await page.waitForTimeout(500);
    await page.locator('#open-3d-book').click();
    await page.waitForFunction(()=>window.daygroveBookEvents.some(event=>event.type==='PAGE_TEXTURE_READY'),null,{timeout:12000});
    assert.equal(await page.locator('#book-error').isVisible(),false);
    assert.equal(await page.evaluate(()=>window.daygroveBookEvents.findLast(event=>event.type==='PAGE_TEXTURE_READY')?.pageIndex),2,
      'Editing the first journal page updates the first interior page texture');
    console.log('PASS existing page editor updates the same notebook page texture');

    phase='cached page textures survive a short network outage';
    await page.locator('#book-edit-page').click();
    const savedTextureUpdates=await page.evaluate(()=>window.daygroveBookEvents.filter(event=>event.type==='PAGE_TEXTURE_READY').length);
    await context.setOffline(true);
    await page.locator('#add-text-layer').click();
    await page.locator('#properties textarea').fill('离线仍能重新装订已缓存页面');
    await page.locator('#properties textarea').press('Tab');
    await page.locator('#open-3d-book').click();
    await page.waitForFunction(count=>window.daygroveBookEvents.filter(event=>event.type==='PAGE_TEXTURE_READY').length>count,
      savedTextureUpdates,{timeout:20000});
    assert.equal(await page.locator('#book-error').isVisible(),false);
    assert.equal(await page.evaluate(async id=>(await window.JournalStore.get(id)).snapshot.pages[0].document.layers
      .some(layer=>layer.text==='离线仍能重新装订已缓存页面'),record.id),true);
    await context.setOffline(false);
    console.log('PASS cached images and page styles keep working through a temporary network outage');

    phase='responsive reading view, route exit and map return';
    await page.setViewportSize({width:390,height:844});
    await page.waitForTimeout(200);
    const bounds=await page.locator('#qbject-book-frame').boundingBox();
    assert.ok(bounds&&bounds.width>300&&bounds.height>500,'The mobile 3D reader fits the viewport');
    assert.equal(await page.locator('body').evaluate(body=>body.scrollWidth<=innerWidth),true,'The mobile reader has no horizontal overflow');
    await page.locator('#return-to-editing').click();
    await page.locator('#open-3d-book').click();
    assert.equal(await page.locator('#book-error').isVisible(),false,'Reopening a paused reader keeps the original WebGL book alive');
    await page.locator('#return-to-editing').click();
    await page.locator('#atlas-return').click();
    await page.locator('#detail-title').waitFor();
    console.log('PASS narrow-screen layout, reader disposal and return to the same map location');

    phase='handbook-shelf opening and refreshed document recovery';
    await page.goto(server.origin+'/atlas.html#journals');
    const card=page.locator('.journal-tile').filter({hasText:'枝间立体书浏览器测试'}).first();
    await card.waitFor();
    await card.click();
    await page.waitForURL(url=>url.searchParams.get('journal')===record.id&&url.searchParams.get('book')==='1');
    await page.frameLocator('#qbject-book-frame').locator('canvas.flipbook-canvas').waitFor({timeout:30000});
    await page.waitForFunction(()=>window.daygroveBookEvents.some(event=>event.type==='BOOK_READY'),null,{timeout:30000});
    await page.reload();
    await page.frameLocator('#qbject-book-frame').locator('canvas.flipbook-canvas').waitFor({timeout:30000});
    await page.waitForFunction(()=>window.daygroveBookEvents.some(event=>event.type==='BOOK_READY'),null,{timeout:30000});
    assert.equal(await page.locator('#book-error').isVisible(),false);
    assert.deepEqual(failures,[],failures.join('\n'));
    console.log('PASS handbook-shelf entry, refreshed local document recovery and WebGL reinitialization');

    phase='single-page notebook and first interior sheet';
    const singlePage=await createTestJournal(page,{pageCount:1,title:'枝间单页装订测试'});
    await page.goto(server.origin+'/journal.html?journal='+encodeURIComponent(singlePage.id)+'&book=1');
    const singleFrame=page.frameLocator('#qbject-book-frame');
    await singleFrame.locator('canvas.flipbook-canvas').waitFor({timeout:30000});
    await page.waitForFunction(()=>window.daygroveBookEvents.some(event=>event.type==='BOOK_READY'),null,{timeout:30000});
    await page.waitForFunction(()=>window.daygroveBookSurfaces.filter(Boolean).length===1,null,{timeout:10000});
    assert.equal(await page.locator('#book-error').isVisible(),false);
    assert.deepEqual(await page.evaluate(()=>window.daygroveBookEvents.filter(event=>event.type==='BOOK_READY').map(event=>event.pageCount)),[1]);
    assert.match(await page.locator('#book-page-label').textContent(),/1\s*\/\s*1/);
    console.log('PASS a single journal page opens on the 3D book interior');

    phase='standalone Qbject 3D book engine';
    const standalone=await context.newPage();
    standalone.on('pageerror',error=>failures.push(error.stack||error.message));
    await standalone.goto(server.origin+'/vendor/qbject-book/index.html');
    await standalone.locator('canvas.flipbook-canvas').waitFor({timeout:20000});
    assert.equal(new URL(standalone.url()).origin,new URL(server.origin).origin);
    assert.match(await standalone.title(),/枝间/);
    assert.deepEqual(excludedAssetRequests,[],'The build does not request Qbject image or video assets');
    console.log('PASS separate Qbject book engine runs without its image or video assets');
    await standalone.close();
  } catch(error) {
    const frame=page.frames().find(candidate=>candidate!==page.mainFrame());
    const debug=await page.evaluate(()=>({url:location.href,error:document.querySelector('#book-error')?.textContent,
      status:document.querySelector('#status')?.textContent,
      events:window.daygroveBookEvents?.map(event=>({type:event.type,pageIndex:event.pageIndex,pageCount:event.pageCount}))})).catch(()=>null);
    throw new Error('FAILED phase: '+phase+'\n'+JSON.stringify(debug)+'\n'+(frame?frame.url():'')+'\n'+error.stack,{cause:error});
  } finally {
    await context.close().catch(()=>{});
    await browser?.close().catch(()=>{});
    await stopServer().catch(()=>{});
    if(directory)await rm(directory,{recursive:true,force:true}).catch(()=>{});
  }
}

run().catch(error=>{
  console.error(error.message);
  if(error.cause)console.error(error.cause.stack);
  process.exitCode=1;
});
