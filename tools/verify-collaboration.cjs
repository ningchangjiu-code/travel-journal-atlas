const assert = require('node:assert/strict');
const {chromium} = require(process.env.ATLAS_PLAYWRIGHT_MODULE || 'playwright');
const {spawn} = require('node:child_process');
const {once} = require('node:events');
const {mkdtemp, rm} = require('node:fs/promises');
const {tmpdir} = require('node:os');
const {randomBytes} = require('node:crypto');
const path = require('node:path');
let origin;
const until = async (p, f, arg) => p.waitForFunction(f,arg,{timeout:12000});
const photo = {name:'travel.png',mimeType:'image/png',buffer:Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==','base64')};
const suffix = Date.now().toString(36);
const credentials = randomBytes(24).toString('hex');
const title = '桂林双人手账 ' + suffix;
const loginName = label => 'atlas-e2e-' + label.toLowerCase() + '-' + suffix;
const register = async (page, label) => {
  await page.getByRole('button',{name:'创建账户',exact:true}).click();
  await page.locator('#coauthor-login').fill(loginName(label));
  await page.locator('#coauthor-name').fill('小' + label);
  await page.locator('#coauthor-password').fill(credentials);
  await page.getByRole('button',{name:'注册并登录'}).click();
  try {
    await page.waitForFunction(name=>
      document.querySelector('#journal-account')?.textContent.includes(name)
      || document.querySelector('#opening-account')?.textContent.includes(name),'小'+label,{timeout:12000});
  } catch (error) {
    console.error('Registration did not update the account control:', label,
      await page.locator('.coauthor-error').first().textContent({timeout:1000}).catch(() => ''),
      await page.locator('body').innerText().then(value => value.slice(-500)).catch(() => ''));
    throw error;
  }
};
const signIn = async (page, label) => {
  await page.locator('#coauthor-login').fill(loginName(label));
  await page.locator('#coauthor-password').fill(credentials);
  await page.getByRole('button',{name:'登录',exact:true}).click();
};
const inviteFriend = async (page,label,{contact=false}={}) => {
  if(contact) await page.getByLabel('选择已保存的共创伙伴').selectOption({label:'小'+label});
  else await page.locator('#coauthor-invite-login').fill(loginName(label));
  await page.getByRole('button',{name:'寄出共创信'}).click();
  await page.getByText('共创信已寄给小'+label,{exact:false}).waitFor();
  return page.evaluate(async wanted => (await window.JournalCollab.request('mailbox'))
    .find(item=>item.state==='pending'&&item.title===wanted),title);
};
const status = p => p.locator('#status').textContent();
const saved = p => until(p,()=>document.querySelector('#coauthor-save').textContent.includes('已保存'));
const image = '[data-layer^="photo-"] img';
const textLayer = '[data-layer^="text-"]';
async function startService(directory, port) {
  const processServer = spawn(process.execPath, [path.resolve(__dirname,'../serve.cjs')], {
    env:{...process.env,ATLAS_DATA_DIR:directory,ATLAS_HOST:'127.0.0.1',ATLAS_PORT:String(port)},
    stdio:['ignore','pipe','inherit']
  });
  try {
    let output = '';
    for await (const chunk of processServer.stdout.iterator({destroyOnReturn:false})) {
      output += String(chunk);
      const address = /Travel Atlas at (http:\/\/127\.0\.0\.1:\d+)\//.exec(output)?.[1];
      if (address) return {processServer, address};
    }
    throw new Error('Test service did not start');
  } catch (error) {
    processServer.kill();
    throw error;
  }
}

async function stopService(service) {
  if (!service || service.processServer.exitCode !== null || service.processServer.signalCode !== null) return;
  const exit = once(service.processServer,'exit');
  service.processServer.kill();
  await exit;
}

let phase = 'setup';
async function run(browserA, browserB, restart) {
  const ca = await browserA.newContext({viewport:{width:1440,height:950}});
  const cb = await browserB.newContext({viewport:{width:1440,height:950}});
  const a = await ca.newPage();
  const b = await cb.newPage();
  const leaseActivity = [];
  for (const [name,p] of [['A',a],['B',b]]) {
    p.on('pageerror',error=>console.error(name,error.stack));
    p.on('response', async response => {
      const action = new URL(response.url()).pathname.match(/\/api\/collab\/books\/[^/]+\/(lock|release|change|bye)$/)?.[1];
      if (!action || (action === 'change' && response.ok())) return;
      const params = response.request().postDataJSON() ?? {};
      const result = response.ok() ? '' : (await response.json().catch(() => ({}))).code ?? '';
      leaseActivity.push([phase, name, action, params.key || params.op?.kind || '', response.status(), result]);
    });
  }
  try {
    phase='opening and account';
    await a.goto(origin + '/', {waitUntil:'domcontentloaded'});
    assert.equal(await a.getByRole('link',{name:'开始',exact:true}).isVisible(),false);
    assert.equal(await a.getByRole('button',{name:'登录 / 注册',exact:true}).isVisible(),false);
    await a.frameLocator('.opening-art').locator('canvas#hands').waitFor();
    await a.getByRole('button',{name:'登录 / 注册',exact:true}).click();
    await register(a,'A');
    await a.getByRole('button',{name:'小A · 已登录',exact:true}).click();
    await a.getByRole('button',{name:'退出登录',exact:true}).click();
    await a.getByRole('button',{name:'登录 / 注册',exact:true}).click();
    await signIn(a,'A');
    await a.getByRole('button',{name:'小A · 已登录',exact:true}).waitFor();
    await a.getByRole('link',{name:'开始',exact:true}).click();
    await a.waitForURL('**/atlas.html', {waitUntil:'commit'});
    await a.locator('#nav-journals').click();
    await a.locator('#journal-account').filter({hasText:'小A'}).waitFor();
    await b.goto(origin + '/atlas.html', {waitUntil:'commit'});
    await b.getByRole('navigation',{name:'主导航'}).waitFor();
    await b.locator('#nav-journals').click();
    await b.locator('#journal-account').click();
    await register(b,'B');
    await b.locator('#journal-account').filter({hasText:'小B'}).click();
    await b.getByRole('button',{name:'退出登录',exact:true}).click();
    await b.waitForFunction(() => !localStorage.getItem('journal-collab-account'));
    assert.equal(await b.evaluate(async () => Boolean(await window.JournalCollab.user())),false);
    await b.goto(origin + '/atlas.html', {waitUntil:'commit'});
    await b.getByRole('navigation',{name:'主导航'}).waitFor();
    console.log('PASS independent account registration, logout, and offline recipient browser');

    phase='create and invite';
    // Use an existing-place entry to reach the same map -> journal creation flow
    // without depending on outside tile/geocoding services.
    const place = await a.evaluate(async () => {
      const trip = await window.AtlasData.createTrip({name:'桂林之旅',color:'#697849'});
      return window.AtlasData.savePlace({name:'桂林河畔',country:'中国',tripId:trip.id,
        lat:25.274,lng:110.295,date:'2026-12-01',story:'山边散步'});
    });
    await a.reload({waitUntil:'domcontentloaded'});
    await until(a,()=>!document.querySelector('#journal-account').hidden);
    await a.locator('#new-journal').click();
    assert.equal(await a.locator('#journal-invite-row').count(),0);
    await a.locator('#journal-form input[name=title]').fill(title);
    await a.locator('#journal-form select[name=placeId]').selectOption(place.id);
    await a.locator('#save-journal').click();
    await a.waitForURL(url => url.pathname.endsWith('/journal.html') && url.searchParams.has('journal'), {waitUntil:'commit'});
    await a.locator('#coauthor-open').click();
    const invitation=await inviteFriend(a,'B');
    assert.ok(invitation?.id);
    assert.equal(await a.getByRole('textbox',{name:'邀请码'}).count(),0);
    assert.equal(await a.getByRole('textbox',{name:'邀请链接'}).count(),0);
    await a.getByRole('button',{name:'关闭',exact:true}).last().click();
    phase='mailbox persists for an offline recipient';
    const bookId=new URL(a.url()).searchParams.get('journal');
    const another = await browserA.newContext();
    try {
      const c = await another.newPage();
      await c.goto(origin + '/atlas.html', {waitUntil:'commit'});
      await c.locator('#nav-journals').click();
      await c.locator('#journal-account').click();
      await register(c,'C');
      assert.equal((await c.evaluate(async()=>window.JournalCollab.user()))?.name,'小C');
      const outsideAccess=await c.evaluate(async id => {
        try { await window.JournalCollab.request('books/'+id); return {allowed:true}; }
        catch (failure) { return {allowed:false,status:failure.status,message:failure.message}; }
      },bookId);
      assert.deepEqual(outsideAccess,{allowed:false,status:404,message:'当前账户找不到这篇共创手账'});
      assert.equal(await c.evaluate(async () => (await window.JournalCollab.request('mailbox')).length),0);
    } finally { await another.close(); }
    phase='recipient opens persistent mailbox and accepts';
    await b.goto(origin + '/#journals');
    await b.waitForURL('**/atlas.html#journals');
    await b.locator('#journal-account').click();
    await signIn(b,'B');
    await b.getByRole('button',{name:/信箱/}).click();
    await b.getByRole('heading',{name:title,exact:true}).waitFor();
    await b.getByRole('button',{name:'一起写',exact:true}).click();
    await b.waitForURL('**/journal.html?journal=*&shared=1');
    await until(a,()=>document.querySelector('#coauthor-avatars').textContent.includes('小'));
    await a.locator('[title="小B · 在线"]').waitFor();
    await b.locator('[title="小A · 在线"]').waitFor();
    const id = new URL(a.url()).searchParams.get('journal');
    assert.equal(new URL(b.url()).searchParams.get('journal'),id);
    await a.locator('#book-view').waitFor({state:'visible'});
    await a.locator('#book-loading').waitFor({state:'hidden'});
    assert.equal(await a.locator('#book-edit-page').textContent(),'从这页开始创作');
    await a.locator('#book-edit-page').click();
    await a.locator('#book-view').waitFor({state:'hidden'});
    console.log('PASS offline letter waits in the account mailbox, an unrelated account is excluded, and acceptance opens the same book');
    console.log('PASS a new travel journal opens as a Qbject book and continues in its original editor');

    phase='photo and text';
    const chooser = a.waitForEvent('filechooser');
    await a.locator('#add-photo-layer').click();
    await (await chooser).setFiles(photo);
    try { await b.locator(image).waitFor({timeout:8000}); }
    catch(e) { throw new Error('Photo missing. A: '+await status(a)+' B: '+await status(b),{cause:e}); }
    const photoId = await b.locator(image).first().evaluate(x=>x.closest('[data-layer]').dataset.layer);
    await b.locator('#add-text-layer').click();
    await b.locator('#properties textarea').fill('两个人的旅行');
    await until(a,()=>document.querySelector('#page [data-layer^="text-"]')?.textContent.includes('两个人的旅行'));
    const textId = await b.locator(textLayer).first().getAttribute('data-layer');
    await b.locator('#properties textarea').blur();
    await until(b,()=>document.querySelector('#coauthor-save').textContent.includes('对方已收到'));
    const paperRow=a.locator('#layers [data-select]').filter({hasText:'信纸'}).first();
    await paperRow.click();
    await a.getByRole('button',{name:'在信纸上写字'}).click();
    const paperText=a.locator('#properties textarea');
    await paperText.fill('在信纸上写下共同的第一行');
    const paperTextId=await a.locator('#layers [aria-current="true"]').getAttribute('data-select');
    await until(b,([id])=>document.querySelector('[data-layer="'+id+'"]')?.textContent.includes('共同的第一行'),[paperTextId]);
    await b.locator('#layers [data-select="'+paperTextId+'"]').filter({hasText:'信纸文字'}).waitFor();
    await paperText.blur();
    console.log('PASS photo, text, typed content on a paper element and server receipts');

    phase='external photo drop, transform, rotate and delete';
    const photoCount=await b.locator(image).count();
    const bytes = [...photo.buffer];
    await a.locator('#page').evaluate((page,{bytes,filename})=>{
      const transfer=new DataTransfer();
      transfer.items.add(new File([Uint8Array.from(bytes)],filename,{type:'image/png'}));
      const rect=page.getBoundingClientRect();
      page.dispatchEvent(new DragEvent('dragover',{bubbles:true,cancelable:true,dataTransfer:transfer,clientX:rect.left+rect.width*.75,clientY:rect.top+rect.height*.45}));
      page.dispatchEvent(new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:transfer,clientX:rect.left+rect.width*.75,clientY:rect.top+rect.height*.45}));
    },{bytes,filename:'external-drop.png'});
    await until(b,count=>document.querySelectorAll('[data-layer^="photo-"] img').length===count,photoCount+1);
    const droppedId=await b.locator(image).last().evaluate(x=>x.closest('[data-layer]').dataset.layer);
    const row=(p,id)=>p.locator('#layers [data-select="'+id+'"]');
    const layer=(p,id)=>p.locator('#page [data-layer="'+id+'"]');
    await row(a,droppedId).click();
    const startSize=await layer(a,droppedId).evaluate(node=>node.style.width);
    const resize=await a.locator('#page .resize-handle.right-bottom').boundingBox();
    await a.mouse.move(resize.x+resize.width/2,resize.y+resize.height/2);
    await a.mouse.down();
    await a.mouse.move(resize.x+resize.width/2+42,resize.y+resize.height/2+34,{steps:5});
    await a.mouse.up();
    await until(b,([id,start])=>document.querySelector('[data-layer="'+id+'"]').style.width!==start,[droppedId,startSize]);
    await a.locator('#page .rotation-handle').evaluate(button=>{
      const box=button.getBoundingClientRect();
      const startX=box.left+box.width/2, startY=box.top+box.height/2;
      button.dispatchEvent(new PointerEvent('pointerdown',{bubbles:true,cancelable:true,pointerId:91,pointerType:'mouse',button:0,clientX:startX,clientY:startY}));
      window.dispatchEvent(new PointerEvent('pointermove',{bubbles:true,pointerId:91,pointerType:'mouse',clientX:startX+42,clientY:startY+8}));
      window.dispatchEvent(new PointerEvent('pointerup',{bubbles:true,pointerId:91,pointerType:'mouse',button:0,clientX:startX+42,clientY:startY+8}));
    });
    await until(a,id=>!document.querySelector('[data-layer="'+id+'"]').style.transform.includes('rotate(0deg)'),droppedId);
    const rotated=await layer(a,droppedId).evaluate(node=>node.style.transform);
    await until(b,([id,transform])=>document.querySelector('[data-layer="'+id+'"]').style.transform===transform,[droppedId,rotated]);
    await row(a,droppedId).click();
    await a.getByRole('button',{name:'删除图层',exact:true}).click();
    await until(b,id=>!document.querySelector('[data-layer="'+id+'"]'),droppedId);
    console.log('PASS external drag-and-drop photo, resize, rotate and remove synchronize');

    phase='drag preview and locking';
    await row(a,photoId).click();
    await row(b,photoId).click();
    assert.equal(await layer(a,photoId).getAttribute('class').then(c=>c.includes('coauthor-locked')),false);
    const initialX = await layer(b,photoId).evaluate(el=>el.style.left);
    const box = await layer(a,photoId).boundingBox();
    await a.mouse.move(box.x+box.width*.20,box.y+box.height*.91);
    await a.mouse.down();
    await a.mouse.move(box.x+box.width*.20-65,box.y+box.height*.91+50,{steps:8});
    await layer(b,photoId).filter({has: b.getByText('小A · 编辑中',{exact:false})}).waitFor({timeout:8000});
    await a.mouse.move(box.x+box.width*.20-85,box.y+box.height*.91+70,{steps:8});
    await until(b,([id,x])=>document.querySelector('[data-layer="'+id+'"]').style.left!==x,[photoId,initialX]);
    await b.getByRole('button',{name:'删除图层',exact:true}).click();
    await until(b,()=>document.querySelector('#status').textContent.includes('小A 正在编辑'));
    await row(b,'background').click();
    const holes = await b.getByLabel('显示打孔').isChecked();
    await b.getByLabel('显示打孔').setChecked(!holes);
    await until(b,initial=>document.querySelector('#properties input[type="checkbox"]').checked === initial,holes);
    await row(b,textId).click();
    await b.locator('#properties textarea').fill('照片在移动，我在写字');
    await until(a,([id])=>document.querySelector('#page [data-layer="'+id+'"]').textContent.includes('照片在移动'),[textId]);
    await b.locator('#properties textarea').blur();
    await a.mouse.up();
    await until(b, id=>!document.querySelector('#page [data-layer="'+id+'"]').classList.contains('coauthor-locked'),photoId);
    await row(b,photoId).click();
    await b.getByLabel('旋转角度').fill('19');
    await b.getByLabel('旋转角度').press('Tab');
    await until(a,id=>document.querySelector('#page [data-layer="'+id+'"]').style.transform.includes('19deg'),photoId);
    console.log('PASS read-only selection, live drag, layer and page lock contention, parallel edits and release');

    phase='reload and offline queued edits';
    await a.reload();
    await a.locator('[title="小B · 在线"]').waitFor();
    await until(a, id=>document.querySelector('#page [data-layer="'+id+'"]').style.transform.includes('19deg'),photoId);
    await row(b,textId).click();
    await b.locator('#properties textarea').fill('锁内编辑');
    await until(a,id=>document.querySelector('#page [data-layer="'+id+'"]').textContent.includes('锁内编辑'),textId);
    await cb.setOffline(true);
    await b.locator('#properties textarea').fill('断线时暂存的文字');
    await until(b,()=>document.querySelector('#coauthor-save').textContent.includes('修改已暂存'));
    await cb.setOffline(false);
    await until(a,id=>document.querySelector('#page [data-layer="'+id+'"]').textContent.includes('断线时暂存的文字'),textId);
    await b.locator('#properties textarea').blur();
    await saved(b);
    console.log('PASS reload persistence and replay from real browser offline mode');

    phase='expired lease protects latest saved edit';
    await row(b,textId).click();
    await b.locator('#properties textarea').fill('持有锁的初稿');
    await until(a,id=>document.querySelector('#page [data-layer="'+id+'"]').textContent.includes('持有锁的初稿'),textId);
    await cb.setOffline(true);
    await b.locator('#properties textarea').fill('只能留在本机的旧修改');
    await until(b,()=>document.querySelector('#coauthor-save').textContent.includes('修改已暂存'));
    await a.waitForFunction(id=>!document.querySelector('#page [data-layer="'+id+'"]').classList.contains('coauthor-locked'),textId,{timeout:26000});
    await row(a,textId).click();
    await a.locator('#properties textarea').fill('由另一位创作者保存的新正文');
    await a.locator('#properties textarea').blur();
    await until(a,()=>document.querySelector('#coauthor-save').textContent.includes('等待对方接收'));
    await cb.setOffline(false);
    await b.locator('#coauthor-recovery').waitFor();
    await until(b,id=>document.querySelector('#page [data-layer="'+id+'"]').textContent.includes('由另一位创作者保存的新正文'),textId);
    await b.reload();
    await b.locator('#coauthor-recovery').waitFor();
    await b.getByRole('button',{name:'处理本机修改'}).waitFor();
    await a.waitForFunction(id=>!document.querySelector('#page [data-layer="'+id+'"]').classList.contains('coauthor-locked'),
      textId, {timeout:26000});
    console.log('PASS old edits rejected after lease expiry, latest text intact, conflict outbox survives reload');

    phase='background and page protection';
    await row(a,'background').click();
    await a.getByLabel('显示打孔').setChecked(!holes);
    await until(b,enabled=>Boolean(document.querySelector('#page .binding')) === enabled,!holes);
    a.on('dialog', dialog=>dialog.accept());
    b.on('dialog', dialog=>dialog.accept());
    await b.locator('#open-assets').click();
    await b.getByRole('searchbox',{name:'搜索素材'}).fill('黄色压花');
    await b.locator('.material-tile[data-asset="botanical"]').click();
    await until(a,()=>document.querySelector('#page .layer-sticker[data-layer^="added-"]'));
    await a.locator('#open-templates').click();
    await a.getByRole('button',{name:/使用模板 ·/}).first().click();
    await until(b,()=>document.querySelectorAll('#page-picker option').length===2);
    await b.locator('#page-picker').selectOption({index:1});
    await b.locator('#replace-page-template').click();
    await b.getByRole('button',{name:/使用模板 ·/}).nth(1).click();
    await until(a,()=>document.querySelector('#page-picker option:nth-child(2)').textContent.includes('植物'));
    await b.locator('#delete-page').click();
    await until(a,()=>document.querySelectorAll('#page-picker option').length===1);
    console.log('PASS shared page creation, template replacement, deletion');

    phase='map and bookshelf re-entry';
    for (const p of [a,b]) {
      await p.locator('#atlas-return').click();
      await p.waitForURL('**/atlas.html?place=*');
      const mapEntry = p.locator('.detail-journal-link').filter({hasText:title});
      await mapEntry.waitFor();
      assert.equal(await p.locator('.detail-journal-link').filter({hasText:title}).count(),1);
      assert.equal(new URL(await mapEntry.getAttribute('href'),origin).searchParams.get('journal'),id);
      const mapEditor=p.locator('.detail-journal-entry').filter({hasText:title})
        .getByRole('link',{name:'继续编辑',exact:true});
      assert.equal(new URL(await mapEntry.getAttribute('href'),origin).searchParams.get('book'),'1');
      assert.equal(new URL(await mapEditor.getAttribute('href'),origin).searchParams.has('book'),false);
      await mapEditor.click();
      await p.locator('#page [data-layer="'+photoId+'"] img').waitFor();
      await p.goto(origin+'/#journals', {waitUntil:'domcontentloaded'});
      const shelf = p.locator('.journal-tile').filter({hasText:title});
      await shelf.waitFor();
      assert.equal(await p.locator('.journal-tile').filter({hasText:title}).count(),1);
      const shelfEditor=p.locator('.journal-book-card').filter({hasText:title})
        .locator('.journal-book-actions a').first();
      assert.equal(new URL(await shelf.getAttribute('href'),origin).searchParams.get('book'),'1');
      await shelfEditor.click();
      await p.locator('#page [data-layer="'+textId+'"]').filter({hasText:'由另一位创作者保存的新正文'}).waitFor();
    }
    console.log('PASS both accounts reopen the same place and notebook from map and shelf');

    phase='leave, revoke, rejoin';
    await b.locator('#coauthor-open').click();
    await b.getByRole('button',{name:'退出共同创作',exact:true}).click();
    await b.waitForURL('**/atlas.html#journals');
    await until(b,title=>![...document.querySelectorAll('.journal-tile')].some(x=>x.textContent.includes(title)),title);
    await a.locator('#page [data-layer="'+textId+'"]').filter({hasText:'由另一位创作者保存的新正文'}).waitFor();
    await a.locator('#coauthor-open').click();
    const secondLetter=await inviteFriend(a,'B',{contact:true});
    assert.ok(secondLetter?.id);
    await b.locator('#coauthor-inbox').click();
    await b.getByRole('button',{name:'一起写',exact:true}).click();
    await b.waitForURL('**/journal.html?journal=*&shared=1');
    await b.locator('#page [data-layer="'+textId+'"]').filter({hasText:'由另一位创作者保存的新正文'}).waitFor();
    console.log('PASS a saved coauthor can be invited to the next notebook without retyping the account name');
    phase=restart ? 'server restart' : 'public site sign-in and reopen';
    if (restart) await restart();
    await a.reload({waitUntil:'domcontentloaded'});
    await b.reload({waitUntil:'domcontentloaded'});
    await a.locator('[title="小B · 在线"]').waitFor();
    await b.locator('[title="小A · 在线"]').waitFor();
    for (const page of [a,b]) {
      await page.locator('#page [data-layer="'+textId+'"]').filter({hasText:'由另一位创作者保存的新正文'}).waitFor();
      assert.equal(new URL(page.url()).searchParams.get('journal'),id);
    }
    console.log(restart ? 'PASS account access, membership and durable content survive a Node service restart'
      : 'PASS both browsers can reopen the public notebook and reconnect');

    phase='owner removes the guest';
    await a.locator('#coauthor-open').click();
    await a.getByRole('button',{name:'移除协作者'}).click();
    await until(b,()=>document.querySelector('#coauthor-save').textContent.includes('已断开共同创作'));
    await a.locator('#page [data-layer="'+textId+'"]').filter({hasText:'由另一位创作者保存的新正文'}).waitFor();
    console.log('PASS removal closes the guest session and retains their work');
  } catch(error) {
    console.error('FAILED phase:',phase, error);
    console.error('A/B URLs',a.url(),b.url());
    console.error('Recent lock activity',leaseActivity.slice(-30));
    for (const [name,p] of [['a',a],['b',b]]) {
      console.error(name,await p.locator('body').innerText().then(x=>x.slice(0,1000)).catch(()=>'-'));
    }
    throw error;
  } finally {
    if (process.env.ATLAS_TEST_URL) console.log('Public verification test run:', suffix);
  }
}

async function main() {
  const directory = await mkdtemp(path.join(tmpdir(),'branch-journal-test-'));
  let service;
  let browserA;
  let browserB;
  try {
    if (process.env.ATLAS_TEST_URL) {
      origin = new URL(process.env.ATLAS_TEST_URL).href.replace(/\/$/, '');
    } else {
      service = await startService(directory,0);
      origin = service.address;
    }
    browserA = await chromium.launch({channel:process.env.ATLAS_TEST_BROWSER_A || 'chrome',headless:true});
    browserB = await chromium.launch({channel:process.env.ATLAS_TEST_BROWSER_B || 'msedge',headless:true});
    await run(browserA,browserB,service ? async () => {
      await stopService(service);
      service = await startService(directory,new URL(origin).port);
    } : null);
  } finally {
    await Promise.allSettled([browserA?.close(),browserB?.close()]);
    await stopService(service);
    await rm(directory,{recursive:true,force:true});
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
