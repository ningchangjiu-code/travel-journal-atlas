(() => {
  'use strict';

  const catalog = window.JOURNAL_CATALOG;
  const model = createJournalModel(catalog);
  const currentTemplate = () => model.templates.get(doc.templateId);
  const {numberIn,parseProject} = model;
  const journalStore = window.JournalStore;
  const service = window.JournalCollab;
  const collaborationUI = window.JournalCollabUI;
  const operations = window.JournalOperations;
  const params = new URLSearchParams(location.search);
  const journalId = params.get('journal') || journalStore.legacyId;
  const atlasEditor = /\/journal\.html$/i.test(location.pathname);
  const $ = (id) => document.getElementById(id);
  const page = $('page');
  const viewport = $('viewport');
  const sheet = $('sheet');
  const activeLeaf = $('active-leaf');
  const facingLeaf = $('facing-leaf');
  const facingPage = $('facing-page');
  const properties = $('properties');
  const layerList = $('layers');
  const imageFile = $('image-file');
  const projectFile = $('project-file');
  const browse = $('browse');
  const visibleNodes = new Map();
  const hitMasks = new Map();
  let undo = [];
  let redo = [];
  const icons = {photo:'▧', stamp:'▧', sticker:'✿', text:'T', paper:'◧', decoration:'✦', checklist:'☑', music:'♫', card:'▤', background:'◫'};
  const backgroundId = 'background';
  const maxProjectBytes = 100 * 1024 * 1024;
  let doc = model.createPage(catalog.templates[0].id);
  let activeEntry = {id:'initial',document:doc,undo,redo};
  let pages = [activeEntry];
  let initialPage = true;
  let selected = null;
  let activeSlot = null;
  let cropMode = false;
  let snapEnabled = true;
  let reorderedLayer = null;
  const geometry = journalGestures;
  let zoomMode = 'fit';
  let scale = 1;
  let spread = !matchMedia('(max-width: 760px)').matches;
  let facingEntry;
  let facingDocument;
  let drag = null;
  let gestureFrame = 0;
  let pendingImage = null;
  let fieldInHistory = null;
  let draftTimer = null;
  let revision = 0;
  let notebook = null;
  let canSave = false;
  let draftDirty = false;
  let pendingDraft = null;
  let categoryFilter = '';
  let sourceFilter = '';
  let styleFilter = '';
  let searchFilter = '';
  let assetLimit = 40;
  let browseMode = 'templates';
  let galleryObserver = null;
  let galleryPreviewObserver = null;
  let browseSearchTimer = 0;
  let suppressClickUntil = 0;
  let collaboration;
  let account;
  let replacingTemplate = false;
  let sharedReady = false;
  let bookFrameReady = false;
  let bookFrameStarted = false;
  let bookMode = false;
  let requestedBookMode = params.get('book') === '1';
  let showBookOnFirstEntry = false;
  let bookStartIntro = false;
  let bookReady = false;
  let bookSyncBusy = false;
  let bookSyncAgain = false;
  let bookTextureChanged = false;
  let bookRenderToken = 0;
  let bookCurrentPage = 0;
  let bookSyncTimer = 0;
  let bookWorkerSurfaceCount = 0;
  let bookLoadedSurfaceCount = -1;
  let bookTextureSequence = 0;
  let bookRevisions = new Map();
  let bookSyncedRevisions = new Map();
  const bookTextureUrls = new Set();
  const bookPendingTextures = new Map();
  let editorStylesheet;
  const bookAssetDataUrls = new Map();
  const bookFrame = $('qbject-book-frame');
  const fieldSessions = new WeakMap();
  const peerPreviews = new Map();
  const sharedUndo = [];
  const sharedRedo = [];
  const guideX = element('div','alignment-guide guide-x');
  const guideY = element('div','alignment-guide guide-y');
  const selectionBox = element('div','selection-box');
  const rotationHandle = element('button','rotation-handle');
  rotationHandle.type = 'button';
  rotationHandle.dataset.rotateHandle = '';
  rotationHandle.setAttribute('aria-label','旋转图层');
  selectionBox.append(rotationHandle);
  for (const [x,y] of [[-1,-1],[1,-1],[-1,1],[1,1]]) {
    const handle=element('span','resize-handle');
    handle.dataset.corner=x+','+y;
    handle.setAttribute('aria-hidden','true');
    handle.classList.add((x<0?'left':'right')+'-'+(y<0?'top':'bottom'));
    selectionBox.append(handle);
  }
  guideX.hidden = guideY.hidden = selectionBox.hidden = true;


  function pageEntry(document, id = 'page-' + randomId()) {
    return {id,document,undo:[],redo:[]};
  }

  function activate(entry, keepZoom = false) {
    if (drag) endInteraction({pointerId:drag.points.keys().next().value},true);
    activeEntry = entry;
    doc = entry.document;
    undo = entry.undo;
    redo = entry.redo;
    selected = null;
    activeSlot = null;
    cropMode = false;
    fieldInHistory = null;
    if (!keepZoom) zoomMode = 'fit';
    renderAll();
    collaboration?.select(entry.id, null);
    if(!spread && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      sheet.animate([{opacity:.55,translate:'0 8px'},{opacity:1,translate:'0 0'}],
        {duration:230,easing:'cubic-bezier(.18,.75,.25,1)'});
    }
  }

  function renderPagePicker() {
    const picker = $('page-picker');
    picker.replaceChildren(...pages.map((entry,index) => {
      const name = model.templates.get(entry.document.templateId).name;
      const option = element('option','',(index + 1) + ' · ' + name);
      option.value = entry.id;
      return option;
    }));
    picker.value = activeEntry.id;
    $('page-count').textContent = pages.length + ' 页';
    $('delete-page').disabled = pages.length < 2;
  }

  function renderSpread() {
    const index = pages.indexOf(activeEntry);
    const right = index % 2 === 1;
    facingEntry = spread ? pages[index + (right ? -1 : 1)] : undefined;
    const nextDocument = facingEntry?.document;
    if (nextDocument !== facingDocument) {
      facingDocument = nextDocument;
      if (nextDocument) paint(facingPage, nextDocument);
      else facingPage.replaceChildren();
    }
    sheet.classList.toggle('is-spread',spread);
    activeLeaf.style.order = spread && right ? '1' : '';
    facingLeaf.hidden = !spread;
    facingLeaf.classList.toggle('is-empty',!facingEntry);
    facingPage.hidden = !facingEntry;
    $('spread-view').setAttribute('aria-pressed',String(spread));
    $('prev-page').disabled = spread ? index < 2 : index === 0;
    $('next-page').disabled = spread ? (index - index % 2) + 2 >= pages.length : index + 1 >= pages.length;
    $('edit-facing').disabled = !facingEntry && pages.length >= 250;
    $('facing-action').textContent = facingEntry ? '编辑第 ' + (index + (right ? 0 : 2)) + ' 页' : '＋ 新建右页';
    $('canvas-index').textContent = spread
      ? (right ? '右页' : '左页') + ' · 第 ' + (index + 1) + ' 页' : '第 ' + (index + 1) + ' 页';
  }

  function switchPage(entry) {
    if (!entry || entry === activeEntry || drag?.moved) return;
    for (const input of properties.querySelectorAll('input,textarea')) finishField(input);
    activate(entry,entry === facingEntry);
    queueDraft('已切换手账页');
  }

  function notebookSnapshot() {
    return {format:'journal-notebook',schemaVersion:1,activeId:activeEntry.id,
      pages:pages.map(entry => ({id:entry.id,document:entry.document}))};
  }

  function openProject(data) {
    if (data?.format !== 'journal-notebook') {
      const entry = pageEntry(parseProject(data));
      return {entries:[entry],active:entry};
    }
    if (data.schemaVersion !== 1 || !Array.isArray(data.pages) || !data.pages.length || data.pages.length > 250) {
      throw new Error('请选择有效的手账工程文件');
    }
    const ids = new Set();
    const entries = data.pages.map(item => {
      if (typeof item?.id !== 'string' || !/^[a-z0-9-]{1,96}$/i.test(item.id) || ids.has(item.id)) {
        throw new Error('手账本包含无效的页面');
      }
      ids.add(item.id);
      return pageEntry(parseProject(item.document),item.id);
    });
    return {entries,active:entries.find(entry => entry.id === data.activeId) ?? entries[0]};
  }

  function restoreNotebook(project) {
    pages = project.entries;
    initialPage = false;
    activate(project.active);
    touchAllBookPages();
  }

  function element(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function assetUrl(asset) {
    return catalog.images[asset]?.src ?? asset;
  }

  function backgroundNode(config) {
    const variant = config.asset?.startsWith('data:') ? 'custom' : config.asset ? config.variant : 'solid';
    const node = element('div','page-bg bg-' + variant);
    node.dataset.layer = backgroundId;
    node.style.backgroundColor = config.color;
    if (config.asset) node.style.setProperty('--background-texture','url("' + assetUrl(config.asset) + '")');
    return node;
  }

  function bindingNode(style) {
    const node = element('div','binding' + (style === 'rings' ? ' ring-binding' : ''));
    const positions = style === 'rings' ? [135,666,1209]
      : style === 'full' ? Array.from({length:20},(_,i) => 43 + i*71)
      : [22,115,190,257,325,394,462,530,597,664,731,798,866,933,1000,1068,1136];
    for (const [index, y] of positions.entries()) {
      const hole = element('i');
      hole.style.top = y + 'px';
      hole.style.left = (style === true && index === 0 ? 28 : 16) + 'px';
      node.append(hole);
    }
    return node;
  }

  function setGeometry(node, layer) {
    node.style.left = layer.x + 'px';
    node.style.top = layer.y + 'px';
    node.style.width = layer.w + 'px';
    node.style.height = layer.h + 'px';
    node.style.transform = 'rotate(' + layer.angle + 'deg)';
  }

  function imageNode(className, asset) {
    const img = element('img',className);
    img.alt = '';
    img.draggable = false;
    img.src = assetUrl(asset);
    return img;
  }

  function fillPhoto(img, crop, width, height) {
    if (!img.naturalWidth) return;
    const factor = Math.max(width / img.naturalWidth, height / img.naturalHeight) * crop.zoom;
    const w = img.naturalWidth * factor;
    const h = img.naturalHeight * factor;
    Object.assign(img.style, {
      width: w + 'px', height: h + 'px',
      left: (width - w) * crop.x / 100 + 'px',
      top: (height - h) * crop.y / 100 + 'px'
    });
  }

  function insertPhoto(windowNode,state,width,height,automation = true) {
    if (!state?.asset) {
      if (automation) {
        const place = element('span','photo-placeholder');
        place.append(element('b','','+'),element('small','','添加照片'));
        windowNode.append(place);
      }
      return;
    }
    const img=imageNode('',state.asset);
    const draw=()=>fillPhoto(img,state.crop,width,height);
    img.addEventListener('load',draw,{once:true});
    if(img.complete) draw();
    windowNode.append(img);
  }

  function artworkPhoto(layer) {
    const art=element('div','photo-art frame-artwork');
    for (const slot of layer.frame.slots) {
      const [x,y,w,h]=slot.rect;
      const win=element('div','photo-image artwork-slot');
      win.dataset.photoSlot=slot.id;
      Object.assign(win.style,{inset:'auto',left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%',
        maskImage:'url("' + assetUrl(slot.mask) + '")',zIndex:slot.z+1});
      insertPhoto(win,layer.slotImages?.[slot.id],layer.w*w,layer.h*h);
      art.append(win);
    }
    const overlay=imageNode('frame-overlay',layer.frame.art);
    art.append(overlay);
    return art;
  }

  function photoArt(layer) {
    if (layer.frame?.variant === 'artwork') return artworkPhoto(layer);
    const isStamp = layer.type === 'stamp';
    const variant = isStamp ? 'stamp' : layer.frame.variant;
    const art = element('div',isStamp ? 'stamp-art' : 'photo-art frame-' + variant);
    const windowNode = element('div',isStamp ? 'stamp-image' : 'photo-image');
    const inset = isStamp ? [12,12,12,12] : layer.frame.inset;
    const edges = inset.map((value,index) => Math.min(value, (index % 2 ? layer.w : layer.h) * .34));
    windowNode.style.inset = edges.map(value => value + 'px').join(' ');
    insertPhoto(windowNode,layer,Math.max(1,layer.w-edges[1]-edges[3]),Math.max(1,layer.h-edges[0]-edges[2]),!isStamp);
    art.append(windowNode);
    if (isStamp && layer.text) art.append(element('span','stamp-number',layer.text));
    return art;
  }

  function paperArt(layer) {
    const art = element('div','paper-art ' + layer.variant);
    if (layer.sample) art.style.setProperty('--print-sample','url("' + assetUrl(layer.sample) + '")');
    if (layer.variant === 'sheet-music') {
      art.append(element('p','staff-notes','♩     ♪     ♫       ♩     ♬      ♩   ♪'));
    }
    if (layer.variant === 'newspaper') {
      const print = 'A journal of places and passages, with notes collected from the road. ' +
        'The early hour, a small way south, a handful of spring branches, the quiet of the afternoon. ';
      art.append(element('p','',print.repeat(3)));
    }
    return art;
  }

  function decorationArt(layer) {
    const art = element('div','decoration-art ' + layer.variant);
    const strokeCounts = {rays:3, 'title-stroke':2, postmark:4, mountains:3};
    if (layer.tone) art.style.setProperty('--component-tone',layer.tone);
    for (let i = 0; i < (strokeCounts[layer.variant] ?? 0); i++) art.append(element('i'));
    if (layer.variant === 'journal-lines') art.textContent = '⟶';
    if (layer.variant === 'daisy') art.textContent = '❀';
    if (layer.variant === 'sparkle') art.textContent = '✧';
    return art;
  }

  function musicArt(layer) {
    const art = element('div','music-art music-' + (layer.variant || 'olive'));
    scaleArt(art,layer,438,192);
    const top = element('div','music-top');
    const info = element('div','music-info');
    info.append(element('b','',layer.title),element('span','',layer.artist));
    const cover = layer.asset ? imageNode('music-cover',layer.asset) : element('span','music-cover cover-empty','♫');
    top.append(cover,info,element('span','music-heart','♡'));
    const time = element('div','music-time');
    for (const value of layer.time ?? ['1:27','3:56']) time.append(element('span','',value));
    const controls = element('div','music-controls');
    controls.append(
      element('span','', '⤨'), element('span','track previous'),
      element('span','pause',layer.variant === 'lime' ? '▶' : 'Ⅱ'), element('span','track next'), element('span','','⟳')
    );
    art.append(top,element('div','music-progress'),time,controls);
    return art;
  }

  function checklistArt(layer) {
    const variant = layer.variant ?? 'spring';
    const art = element('div','checklist-art checklist-' + variant);
    scaleArt(art,layer,324,244);
    const list = element('ul');
    for (const item of layer.items) {
      const row = element('li');
      row.append(element('span','box',item.checked ? '✓' : ''),element('span','check-content',item.text));
      list.append(row);
    }
    if (layer.title) art.append(element('strong','',layer.title));
    art.append(list);
    return art;
  }

  function cardArt(layer) {
    const art = element('div','card-art card-' + layer.variant + ' tone-' + (layer.tone ?? 'ivory'));
    const size = Math.round(Math.max(16,Math.min(layer.h * .28,layer.w * .13,58)));
    art.style.setProperty('--card-title',size + 'px');
    art.style.setProperty('--line-gap',(layer.lineGap ?? 38)+'px');
    art.style.setProperty('--line-count',layer.lines ?? 3);
    if (layer.icon) art.append(element('span','card-icon',layer.icon));
    if (layer.title) art.append(element('strong','',layer.title));
    if (layer.text) art.append(element('p','',layer.text));
    if (layer.lines || ['airmail','bare-lines'].includes(layer.variant)) art.append(element('div','card-rules'));
    return art;
  }

  function scaleArt(node,layer,width,height) {
    node.style.width = width + 'px';
    node.style.height = height + 'px';
    node.style.transformOrigin = 'top left';
    node.style.transform = 'scale(' + layer.w / width + ',' + layer.h / height + ')';
  }

  function layerNode(layer) {
    const node = element('div','layer layer-' + layer.type);
    node.dataset.layer = layer.id;
    setGeometry(node,layer);
    if (layer.type === 'text') {
      node.classList.add(layer.variant);
      if (layer.variant === 'rules' && !/[\u3400-\u9fff]/.test(layer.text)) node.classList.add('latin');
      node.style.setProperty('--font-size',layer.fontSize + 'px');
      node.style.setProperty('--color',layer.color);
      node.textContent = layer.text;
      return node;
    }
    const renderer = {
      photo:photoArt, stamp:photoArt, paper:paperArt, decoration:decorationArt,
      music:musicArt, checklist:checklistArt, card:cardArt, sticker:(item) => imageNode('',item.asset)
    };
    node.append(renderer[layer.type](layer));
    return node;
  }

  function paint(target, documentModel, track = false) {
    const template = model.templates.get(documentModel.templateId);
    target.style.width = template.width + 'px';
    target.style.height = template.height + 'px';
    target.style.setProperty('--default-paper','url("' + assetUrl('paper') + '")');
    const background = backgroundNode(documentModel.background);
    const nodes = [background];
    if (track) {
      visibleNodes.clear();
      visibleNodes.set(backgroundId,background);
    }
    for (const layer of documentModel.layers) {
      const node = layerNode(layer);
      node.style.zIndex = nodes.length + 2;
      if (track) visibleNodes.set(layer.id,node);
      nodes.push(node);
    }
    if (documentModel.background.holes) nodes.push(bindingNode(documentModel.background.holes));
    target.replaceChildren(...nodes);
    if (track) target.append(guideX,guideY,selectionBox);
  }

  function updateNode(id) {
    const old = visibleNodes.get(id);
    if (!old) return;
    const updated = id === backgroundId ? backgroundNode(doc.background) : layerNode(getLayer(id));
    updated.style.zIndex = old.style.zIndex;
    updated.classList.toggle('is-selected',selected === id);
    old.replaceWith(updated);
    visibleNodes.set(id,updated);
    if (id === selected) syncSelectionBox();
  }

  function renderLayers() {
    const scroll = layerList.scrollTop;
    const items = [{id:backgroundId,type:'background',name:'手工纸背景'},...doc.layers].reverse();
    layerList.replaceChildren(...items.map((layer) => {
      const button = element('button','');
      button.type = 'button';
      button.dataset.select = layer.id;
      button.draggable = layer.id !== backgroundId;
      button.setAttribute('aria-current',String(layer.id === selected));
      const icon = element('span','layer-icon',icons[layer.type]);
      icon.setAttribute('aria-hidden','true');
      button.append(icon,element('span','',layer.name));
      return button;
    }));
    $('layer-count').textContent = items.length + ' 层';
    layerList.scrollTop = scroll;
  }

  function getLayer(id) { return doc.layers.find((layer) => layer.id === id); }
  function randomId() {
    return Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2,'0')).join('');
  }

  function coauthorMarks() {
    if (!collaboration) return;
    const peers = collaboration.peers.filter(peer => peer.id !== account.id);
    const locks = collaboration.locks.filter(lock => lock.client !== collaboration.client);
    const activePeers = [...new Map(peers.map(peer => [peer.id,peer])).values()];
    const avatars = $('coauthor-avatars');
    const partner = activePeers[0] ?? collaboration.metadata?.partner;
    avatars.replaceChildren(...[account, partner].filter(Boolean).map(user => {
      const online = user.id === account.id ? collaboration.live : activePeers.some(peer => peer.id === user.id);
      const node = element('span','coauthor-avatar' + (online ? ' is-online' : '') + (user.id === account.id ? '' : ' is-peer'), [...user.name].slice(0,2).join(''));
      node.title = user.name + (online ? ' · 在线' : ' · 不在线');
      node.setAttribute('aria-label', node.title);
      return node;
    }));
    const presence = $('coauthor-presence');
    const peerLock = locks.find(lock => lock.user.id !== account.id);
    const [, lockPage, lockLayer] = peerLock?.key.split('/') ?? [];
    const lockName = pages.find(entry => entry.id === lockPage)?.document.layers.find(layer => layer.id === lockLayer)?.name;
    presence.hidden = !activePeers.length && !notebook?.guest;
    presence.textContent = peerLock && activePeers.some(peer => peer.id === peerLock.user.id)
      ? peerLock.user.name + ' · 正在编辑' + (lockName ? '「' + lockName + '」' : '手账')
      : activePeers.length ? activePeers[0].name + ' · 在线' : (partner?.name || '创作伙伴') + ' · 已离开';
    for (const [id,node] of visibleNodes) {
      const peer = peers.find(user => user.page === activeEntry.id && user.layer === id);
      const lock = locks.find(item => item.key === 'layer/' + activeEntry.id + '/' + id
        || (id === backgroundId && item.key === 'page/' + activeEntry.id));
      const owner = lock?.user ?? peer ?? (id === selected ? account : null);
      node.classList.toggle('coauthor-selected', Boolean(peer));
      node.classList.toggle('coauthor-locked', Boolean(lock));
      const previousTag = node.querySelector(':scope > .coauthor-layer-tag');
      if (!owner) previousTag?.remove();
      else {
        const tag = previousTag ?? element('span','coauthor-layer-tag');
        tag.classList.toggle('is-self', owner.id === account.id);
        tag.textContent = owner.name + (lock ? ' · 编辑中' : '');
        if (peer && lock && peer.id !== lock.user.id) tag.textContent += ' · ' + peer.name;
        if (id === selected && owner.id !== account.id) tag.textContent += ' · ' + account.name;
        if (!previousTag) node.append(tag);
      }
    }
  }

  function selectionStyles() {
    for (const [id,node] of visibleNodes) node.classList.toggle('is-selected',id === selected);
    for (const button of layerList.children) button.setAttribute('aria-current',String(button.dataset.select === selected));
    syncSelectionBox();
    coauthorMarks();
  }

  function select(id, reveal = false, slot = null) {
    const layer = getLayer(id);
    const nextSlot = slot ?? (selected === id ? activeSlot : layer?.frame?.slots?.[0]?.id) ?? null;
    if (selected === id && activeSlot === nextSlot) return;
    if (drag) endInteraction({pointerId:drag.points.keys().next().value},true);
    selected = id;
    activeSlot = nextSlot;
    cropMode = false;
    for (const input of properties.querySelectorAll('input,textarea')) finishField(input);
    collaboration?.select(activeEntry.id, id);
    selectionStyles();
    renderInspector();
    if (reveal) layerList.querySelector('[aria-current="true"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
  }

  function renderAll() {
    if (selected && selected !== backgroundId && !getLayer(selected)) selected = null;
    if (!selected || !photoState(getLayer(selected),activeSlot)?.asset) cropMode=false;
    const template = currentTemplate();
    $('active-template').textContent = template.name;
    $('canvas-title').textContent = notebook?.title ?? template.name;
    renderPagePicker();
    page.setAttribute('aria-label',template.name + '可编辑手账页面');
    paint(page, doc, true);
    renderSpread();
    sizePage();
    renderLayers();
    selectionStyles();
    renderInspector();
    updateHistory();
    updateBookButton();
  }

  function remember(before = structuredClone(doc)) {
    undo.push(before);
    if (undo.length > 32) undo.shift();
    redo.length = 0;
    updateHistory();
  }

  function updateHistory() {
    $('undo').disabled = !(collaboration ? sharedUndo : undo).length;
    $('redo').disabled = !(collaboration ? sharedRedo : redo).length;
  }

  function restoreHistory(from, to) {
    if (collaboration) {
      void sharedHistory(from === undo ? sharedUndo : sharedRedo, from === undo ? sharedRedo : sharedUndo);
      return;
    }
    if (!from.length) return;
    to.push(doc);
    doc = from.pop();
    activeEntry.document = doc;
    fieldInHistory = null;
    renderAll();
    queueDraft();
  }

  function operationValue(op) {
    const entry = pages.find(item => item.id === op.page);
    if (op.kind === 'notebook') return notebookSnapshot();
    if (op.kind === 'place') return notebook.placeName;
    if (op.kind === 'page' || op.kind === 'page-add') return entry?.document ?? null;
    if (op.kind === 'order') return entry?.document.layers.map(item => item.id) ?? null;
    if (op.kind === 'background') return entry?.document.background ?? null;
    return entry?.document.layers.find(item => item.id === op.layer) ?? null;
  }

  function recordShared(op, previous) {
    if (JSON.stringify(previous) === JSON.stringify(op.value)) return;
    const inverse = {...op, value:previous};
    if (op.kind === 'layer-add') inverse.kind = 'layer';
    if (op.kind === 'page-add') inverse.kind = 'page';
    if (op.kind === 'layer' && op.value === null) inverse.kind = 'layer-add';
    if (op.kind === 'page' && op.value === null) inverse.kind = 'page-add';
    sharedUndo.push({redo:structuredClone(op), undo:structuredClone(inverse)});
    if (sharedUndo.length > 32) sharedUndo.shift();
    sharedRedo.length = 0;
    updateHistory();
  }

  function sameValue(a, b) {
    return JSON.stringify(a) === JSON.stringify(b);
  }

  async function sharedHistory(from, to) {
    const entry = from.at(-1);
    if (!entry) return;
    const reversing = from === sharedUndo;
    const op = reversing ? entry.undo : entry.redo;
    const expected = reversing ? entry.redo.value : entry.undo.value;
    try {
      await runShared(op, hold => {
        if (!sameValue(operationValue(op), expected)) throw new Error('这里已有新的编辑，无法撤销这一步');
        collaboration.enqueue(op, hold);
        from.pop();
        to.push(entry);
        applySharedView();
      });
    } catch (error) { report(error.message); }
  }

  async function runShared(op, run) {
    if (!collaboration.live) throw new Error('连接恢复后即可继续编辑');
    const before = structuredClone(operationValue(op));
    const hold = op.kind === 'layer-add' || op.kind === 'page-add' ? null : await collaboration.acquireFor(op);
    try {
      if (hold && !sameValue(before, operationValue(op))) {
        throw new Error('这里刚刚有了新修改，请再试一次');
      }
      if (op.page && !['page','page-add'].includes(op.kind) && activeEntry.id !== op.page) return;
      return run(hold);
    } finally { void collaboration.release(hold); }
  }

  function layerOperation(id) {
    return id === backgroundId ? {kind:'background',page:activeEntry.id}
      : {kind:'layer',page:activeEntry.id,layer:id};
  }

  function commit(change, message, op = layerOperation(selected)) {
    if (collaboration) {
      if (drag?.moved) return;
      void runShared(op, hold => {
        const previous = structuredClone(operationValue(op));
        change();
        op.value = operationValue(op);
        if (!sameValue(previous, op.value)) {
          recordShared(op, previous);
          collaboration.enqueue(op, hold);
        }
        renderAll();
        touchBookPage(activeEntry.id);
        collaboration.select(activeEntry.id, selected);
        if (message) report(message);
      }).catch(error => report(error.message));
      return;
    }
    remember();
    change();
    fieldInHistory = null;
    renderAll();
    queueDraft(message);
  }

  function inputChange(control, id, change, full = false) {
    if (collaboration) {
      changeField(control, id, change, full);
      return;
    }
    if (fieldInHistory !== control) {
      remember();
      fieldInHistory = control;
    }
    change();
    if (full) {
      paint(page, doc, true);
      selectionStyles();
    } else {
      updateNode(id);
    }
    queueDraft();
  }

  function finishField(input) {
    const session = fieldSessions.get(input);
    if (!session) return;
    session.done = true;
    if (session.hold) {
      session.hold.inUse = false;
      recordShared({...session.op,value:operationValue(session.op)}, session.before);
      void collaboration.release(session.hold);
      fieldSessions.delete(input);
    }
  }

  function changeField(control, id, change, full) {
    if (drag?.moved) return;
    let session = fieldSessions.get(control);
    const paintField = () => {
      if (full) {
        paint(page, doc, true);
        selectionStyles();
      } else {
        updateNode(id);
        coauthorMarks();
      }
    };
    if (session?.hold && !session.done) {
      session.change = change;
      apply();
      return;
    }
    if (session) {
      session.change = change;
      return;
    }
    const op = layerOperation(id);
    session = {op, change, before:structuredClone(operationValue(op)), done:document.activeElement !== control};
    fieldSessions.set(control, session);
    void collaboration.acquireFor(op).then(hold => {
      session.hold = hold;
      if (session.cancelled || !sameValue(session.before, operationValue(op))
        || op.page !== activeEntry.id || !control.isConnected || !operationValue(op)) {
        fieldSessions.delete(control);
        void collaboration.release(hold);
        if (control.isConnected && !session.cancelled) {
          report('这里刚刚有了新修改，请再试一次');
          renderInspector();
        }
        return;
      }
      hold.inUse = true;
      apply();
      if (session.done) finishField(control);
    }).catch(error => {
      fieldSessions.delete(control);
      report(error.message);
      if (control.isConnected) renderInspector();
    });

    function apply() {
      const before = structuredClone(operationValue(session.op));
      session.change();
      const value = operationValue(session.op);
      if (sameValue(before, value)) return;
      paintField();
      touchBookPage(activeEntry.id);
      collaboration.enqueue({...session.op,value}, session.hold);
    }
  }

  function attachInput(input, listener, event = 'input') {
    input.addEventListener(event,listener);
    if (event === 'change' || ['color','range'].includes(input.type)) {
      input.addEventListener('change',() => finishField(input));
    }
    input.addEventListener('blur',() => {
      if (fieldInHistory === input) fieldInHistory = null;
      finishField(input);
    });
    input.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || !fieldSessions.has(input)) return;
      const session = fieldSessions.get(input);
      session.cancelled = true;
      finishField(input);
      input.blur();
      renderInspector();
    });
  }

  function field(label, input) {
    const wrap = element('label','field');
    wrap.append(element('span','',label),input);
    return wrap;
  }

  function textField(label, layer, key, options = {}) {
    const input = element(options.multiline ? 'textarea' : 'input');
    if (!options.multiline) input.type = 'text';
    input.value = layer[key];
    input.maxLength = options.maxLength ?? 200;
    input.dataset.editField = 'true';
    attachInput(input,() => {
      const value = input.value;
      inputChange(input,layer.id,() => { layer[key] = value; });
    });
    return field(label,input);
  }

  function numericField(label, layer, key, min, max) {
    const input = element('input');
    input.type = 'number';
    input.value = layer[key];
    input.min = min;
    input.max = max;
    input.step = 1;
    attachInput(input,() => {
      const value = numberIn(input.valueAsNumber,layer[key],min,max);
      input.value = value;
      if (value !== layer[key]) inputChange(input,layer.id,() => {layer[key]=value;});
    },'change');
    return field(label,input);
  }

  function rangeField(label, layer, key, min, max, step, format, state = layer) {
    const input = element('input');
    input.type = 'range';
    input.min = min;
    input.max = max;
    input.step = step;
    input.value = state.crop[key];
    const header = element('span','range-header');
    const output = element('span','',format(Number(input.value)));
    header.append(element('span','',label),output);
    const wrap = element('label','range');
    wrap.append(header,input);
    attachInput(input,() => {
      const value = Number(input.value);
      output.textContent = format(value);
      inputChange(input,layer.id,() => {state.crop[key] = value;});
    });
    return wrap;
  }

  function colorField(label, data, id, full = false) {
    const input = element('input');
    input.type = 'color';
    input.value = data.color;
    attachInput(input,() => {
      const value = input.value;
      inputChange(input,id,() => {data.color = value;},full);
    });
    return field(label,input);
  }

  function button(label, action, className = '') {
    const node = element('button','control-button ' + className,label);
    node.type = 'button';
    node.addEventListener('click',action);
    return node;
  }

  function checker() {
    const input = element('input');
    input.type = 'checkbox';
    return input;
  }

  function photoState(layer,slotId) {
    if (!layer) return null;
    if (!layer.frame?.slots) return layer;
    return layer.slotImages?.[slotId ?? layer.frame.slots[0]?.id] ?? null;
  }

  function requestImage(id,slotId=null) {
    const layer=getLayer(id);
    const slot=slotId ?? (id===selected ? activeSlot : null) ?? layer?.frame?.slots?.[0]?.id;
    pendingImage = {id,slot,model:doc,page:activeEntry.id};
    imageFile.value = '';
    imageFile.click();
  }

  function toggleCrop() {
    const layer=getLayer(selected);
    if (!photoState(layer,activeSlot)?.asset) return;
    cropMode=!cropMode;
    selectionStyles();
    renderInspector();
    if (cropMode) setMobilePanel(null);
    report(cropMode?'拖动照片调整取景，双指可缩放照片':'照片裁切已关闭');
  }

  function photoControls(layer,state) {
    const controls = element('fieldset','crop-fields');
    controls.append(element('legend','','照片裁切'),
      rangeField('水平位置',layer,'x',0,100,1,value=>Math.round(value)+'%',state),
      rangeField('垂直位置',layer,'y',0,100,1,value=>Math.round(value)+'%',state),
      rangeField('缩放',layer,'zoom',1,3,.05,value=>Math.round(value*100)+'%',state));
    return controls;
  }

  function checklistControls(layer) {
    const box = element('div','check-fields');
    for (const [index,item] of layer.items.entries()) {
      const row = element('div','check-row');
      const check = checker();
      check.checked = item.checked;
      check.setAttribute('aria-label','勾选第 ' + (index + 1) + ' 项');
      attachInput(check,() => {
        const value = check.checked;
        inputChange(check,layer.id,() => { item.checked = value; });
      },'change');
      const input = element('input');
      input.type = 'text';
      input.maxLength = 80;
      input.value = item.text;
      input.setAttribute('aria-label','清单第 ' + (index + 1) + ' 项');
      attachInput(input,() => {
        const value = input.value;
        inputChange(input,layer.id,() => { item.text = value; });
      });
      row.append(check,input);
      box.append(row);
    }
    return box;
  }

  function moveOrder(id, delta) {
    const index = doc.layers.findIndex((layer) => layer.id === id);
    const target = index + delta;
    if (index < 0 || target < 0 || target >= doc.layers.length || !delta) return;
    commit(() => {
      const [layer] = doc.layers.splice(index,1);
      doc.layers.splice(target,0,layer);
    },undefined,{kind:'order',page:activeEntry.id});
  }

  function newLayerId(prefix = 'added') {
    return prefix + '-' + randomId();
  }

  function duplicateLayer() {
    const label=getLayer(selected);
    if(!label || doc.layers.length>=500)return;
    const copyId = newLayerId(/^(photo|text)-[a-f0-9-]+$/.exec(label.id)?.[1]);
    const before = doc.layers[doc.layers.indexOf(label) + 1]?.id;
    commit(()=>{
      const copy=structuredClone(label);
      if(!copy.copyOf && !copy.id.startsWith('added-') && !/^(photo|text)-[a-f0-9-]+$/.test(copy.id))copy.copyOf=copy.id;
      copy.id=copyId;
      copy.x+=22;
      copy.y+=22;
      doc.layers.splice(doc.layers.indexOf(label)+1,0,copy);
      selected=copy.id;
      cropMode=false;
    },'已复制图层',{kind:'layer-add',page:activeEntry.id,layer:copyId,before});
  }

  function deleteSelected() {
    const layer = getLayer(selected);
    if (!layer) return;
    commit(() => {
      doc.layers = doc.layers.filter((item) => item.id !== layer.id);
      selected = null;
    },'已删除「' + layer.name + '」',{...layerOperation(layer.id),before:doc.layers[doc.layers.indexOf(layer)+1]?.id});
  }

  function addTextOnPaper(paperLayer) {
    if (doc.layers.length >= 500) return report('当前页已达到图层数量上限');
    const id = newLayerId('text');
    const template = currentTemplate();
    const text = model.blankLayer('text',template.width,template.height,id);
    text.name = '信纸文字';
    text.text = '';
    text.fontSize = 22;
    text.x = Math.round(paperLayer.x + paperLayer.w * .14);
    text.y = Math.round(paperLayer.y + paperLayer.h * .19);
    text.w = Math.max(40,Math.round(paperLayer.w * .68));
    text.h = Math.max(28,Math.round(paperLayer.h * .58));
    cropMode = false;
    commit(() => {
      doc.layers.splice(doc.layers.indexOf(paperLayer) + 1,0,text);
      selected = id;
      activeSlot = null;
    },'已在信纸上添加文字',{kind:'layer-add',page:activeEntry.id,layer:id,before:doc.layers[doc.layers.indexOf(paperLayer)+1]?.id});
    queueMicrotask(() => properties.querySelector('[data-edit-field]')?.focus());
  }

  function renderInspector() {
    if (!selected) {
      properties.replaceChildren(element('p','hint','点击画布或左侧图层进行编辑。双击照片可替换，拖动图层可移动。'));
      return;
    }
    if (selected === backgroundId) {
      const config = doc.background;
      const check = checker();
      check.checked = Boolean(config.holes);
      attachInput(check,() => {
        const holes = check.checked ? (currentTemplate().background.holes || true) : false;
        inputChange(check,backgroundId,() => {config.holes=holes;},true);
      },'change');
      const label = element('label','toggle-field');
      label.append(check,element('span','','显示打孔'));
      properties.replaceChildren(element('p','selection-name','手工纸背景'),
        button('更换背景图片',() => requestImage(backgroundId),'primary'),
        button('只使用底色',() => commit(() => {config.asset = null;})),
        button('恢复模板背景',() => commit(() => {doc.background = model.createPage(doc.templateId).background;})),
        colorField('纸张底色',config,backgroundId),label);
      return;
    }
    const layer = getLayer(selected);
    if (!layer) return;
    const controls = [element('p','selection-name',layer.name)];
    if (layer.type === 'paper' || /信纸|便签/.test(layer.name)) {
      controls.push(button('在信纸上写字',() => addTextOnPaper(layer),'primary'));
    }
    if (layer.type === 'text') {
      controls.push(textField('文字内容',layer,'text',{multiline:true,maxLength:800}),
        numericField('字号',layer,'fontSize',10,240),colorField('文字颜色',layer,layer.id));
    }
    if (layer.type === 'photo' || layer.type === 'stamp') {
      const state=photoState(layer,activeSlot);
      if (layer.frame?.slots?.length > 1) {
        const picker=element('select','slot-picker');
        picker.setAttribute('aria-label','照片槽位');
        layer.frame.slots.forEach((slot,index)=>{
          const option=element('option','','照片 '+(index+1)+(layer.slotImages?.[slot.id]?.asset?' · 已填入':''));
          option.value=slot.id;
          picker.append(option);
        });
        picker.value=activeSlot ?? layer.frame.slots[0].id;
        picker.addEventListener('change',()=>{
          activeSlot=picker.value;
          cropMode=false;
          selectionStyles();
          renderInspector();
        });
        controls.push(field('照片槽位',picker));
      }
      controls.push(button(state?.asset ? '替换照片' : '添加照片',() => requestImage(layer.id),'primary'));
      if (state?.asset) controls.push(button(cropMode?'结束画布裁切':'在画布上裁切',toggleCrop),photoControls(layer,state));
      if (layer.type === 'photo' && state?.asset) controls.push(button('清空照片',() => commit(() => {
        if(layer.frame?.slots) delete layer.slotImages[activeSlot ?? layer.frame.slots[0].id];
        else {
          layer.asset=null;
          layer.crop={x:50,y:50,zoom:1};
        }
        cropMode=false;
      },'已清空照片')));
      if (layer.type === 'stamp') controls.push(textField('邮票数字',layer,'text',{maxLength:12}));
    }
    if (layer.type === 'music') {
      controls.push(textField('歌曲名称',layer,'title'),textField('歌手',layer,'artist'),
        button('替换音乐封面',() => requestImage(layer.id)));
    }
    if (layer.type === 'card') controls.push(textField('卡片标题',layer,'title'),textField('卡片正文',layer,'text',{multiline:true,maxLength:800}));
    if (layer.type === 'checklist') {
      controls.push(textField('清单标题',layer,'title'),checklistControls(layer));
    }
    const geometry = element('div','geometry');
    geometry.append(
      numericField('横向位置',layer,'x',-currentTemplate().width,currentTemplate().width * 2),
      numericField('纵向位置',layer,'y',-currentTemplate().height,currentTemplate().height * 2),
      numericField('宽度',layer,'w',layer.type === 'photo' ? 40 : 1,currentTemplate().width * 2),
      numericField('高度',layer,'h',layer.type === 'photo' ? 40 : 1,currentTemplate().height * 2),
      numericField('旋转角度',layer,'angle',-360,360)
    );
    const order = element('div','layer-actions');
    const index = doc.layers.indexOf(layer);
    const back = button('下移一层',() => moveOrder(layer.id,-1));
    const front = button('上移一层',() => moveOrder(layer.id,1));
    back.disabled = index === 0;
    front.disabled = index === doc.layers.length - 1;
    const duplicate=button('复制图层',duplicateLayer);
    const toFront=button('移到最前',()=>moveOrder(layer.id,doc.layers.length-1-index));
    toFront.disabled=front.disabled;
    order.append(back,front,duplicate,toFront,button('删除图层',deleteSelected,'danger'));
    properties.replaceChildren(...controls,geometry,order);
  }

  function report(message) { $('status').textContent = message; }

  function fitScale(width, height, gap) {
    const css = getComputedStyle(viewport);
    const availableW = viewport.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight);
    const availableH = viewport.clientHeight - parseFloat(css.paddingTop) - parseFloat(css.paddingBottom);
    return Math.max(.08,Math.min((availableW - gap) / width,availableH / height,1));
  }

  function sizePage() {
    const active = currentTemplate();
    const facing = model.templates.get(facingEntry?.document.templateId) ?? active;
    const gap = spread ? parseFloat(getComputedStyle(sheet).columnGap) : 0;
    const width = active.width + (spread ? facing.width : 0);
    const height = spread ? Math.max(active.height,facing.height) : active.height;
    scale = zoomMode === 'fit' ? fitScale(width,height,gap) : zoomMode;
    const transform = 'scale(' + scale + ')';
    page.style.transform = facingPage.style.transform = transform;
    activeLeaf.style.width = active.width * scale + 'px';
    activeLeaf.style.height = active.height * scale + 'px';
    facingLeaf.style.width = facing.width * scale + 'px';
    facingLeaf.style.height = facing.height * scale + 'px';
    sheet.style.width = width * scale + gap + 'px';
    sheet.style.height = height * scale + 'px';
    sheet.style.setProperty('--gutter-left',(activeLeaf.style.order ? facing.width : active.width) * scale + 'px');
    page.style.setProperty('--handle-size',((matchMedia('(max-width: 760px)').matches?24:14)/scale)+'px');
    page.style.setProperty('--edit-stroke',(1.25/scale)+'px');
    $('fit').textContent = Math.round(scale * 100) + '%';
  }

  function syncSelectionBox() {
    const layer=getLayer(selected);
    selectionBox.hidden=!layer;
    selectionBox.classList.toggle('is-cropping',cropMode);
    page.classList.toggle('is-cropping',cropMode);
    $('mobile-adjust').setAttribute('aria-pressed',String(Boolean(selected)));
    $('crop-finish').hidden=!cropMode;
    if(layer && (!drag?.moved || drag.layer !== layer)) setGeometry(selectionBox,layer);
  }

  function stickerHit(layer,node,event) {
    const img = node.querySelector('img');
    if (!img?.complete || !img.naturalWidth) return true;
    const asset = layer.asset;
    if (!hitMasks.has(asset)) {
      try {
        const canvas = element('canvas');
        const ratio=Math.min(1,192/Math.max(img.naturalWidth,img.naturalHeight));
        canvas.width=Math.max(1,Math.round(img.naturalWidth*ratio));
        canvas.height=Math.max(1,Math.round(img.naturalHeight*ratio));
        const ctx = canvas.getContext('2d',{willReadFrequently:true});
        ctx.drawImage(img,0,0,canvas.width,canvas.height);
        hitMasks.set(asset,ctx.getImageData(0,0,canvas.width,canvas.height));
      } catch {
        hitMasks.set(asset,null);
      }
    }
    const data = hitMasks.get(asset);
    if (!data) return true;
    const rect = page.getBoundingClientRect();
    const x = (event.clientX - rect.left) / scale - layer.x - layer.w / 2;
    const y = (event.clientY - rect.top) / scale - layer.y - layer.h / 2;
    const cos = Math.cos(-layer.angle * Math.PI / 180);
    const sin = Math.sin(-layer.angle * Math.PI / 180);
    const column = Math.floor(((x * cos - y * sin) / layer.w + .5) * data.width);
    const row = Math.floor(((x * sin + y * cos) / layer.h + .5) * data.height);
    return column >= 0 && column < data.width && row >= 0 && row < data.height
      && data.data[(row * data.width + column) * 4 + 3] > 22;
  }

  function layerAt(event) {
    for (const hit of document.elementsFromPoint(event.clientX,event.clientY)) {
      const node = hit.closest('[data-layer]');
      if (!node || !page.contains(node)) continue;
      const id = node.dataset.layer;
      const layer = getLayer(id);
      if (layer?.type === 'sticker' && !stickerHit(layer,node,event)) continue;
      return id;
    }
    return null;
  }

  function pointOnPage(event) {
    const rect=page.getBoundingClientRect();
    return geometry.point((event.clientX-rect.left)/scale,(event.clientY-rect.top)/scale);
  }

  function visualCropTarget(layer,slot) {
    const node=visibleNodes.get(layer.id);
    const win=[...node.querySelectorAll('.photo-image,.stamp-image')]
      .find(part=>!layer.frame?.slots || part.dataset.photoSlot===(slot ?? layer.frame.slots[0].id));
    const img=win?.querySelector('img');
    if(!img?.naturalWidth)return null;
    return {win,img,w:win.offsetWidth,h:win.offsetHeight,nw:img.naturalWidth,nh:img.naturalHeight};
  }

  function guideLine(node,position,field) {
    node.hidden=position===undefined;
    if(position!==undefined && node.style[field]!==position+'px')node.style[field]=position+'px';
  }

  function beginInteraction(event) {
    if (event.button !== 0) return;
    if (drag) {
      if (drag.pointerUp || event.pointerType !== 'touch' || drag.pointerType !== 'touch' || drag.points.size!==1) return;
      flushGesture();
      const position=pointOnPage(event);
      drag.points.set(event.pointerId,position);
      drag.phasePoints=[...drag.points.values()];
      drag.phaseOrigin=geometry.copy(drag.layer);
      if(drag.crop) drag.phaseCrop={...drag.crop.state.crop};
      drag.mode=drag.crop?'crop-pinch':'pinch';
      for(const id of drag.points.keys()) {
        try { page.setPointerCapture(id); } catch {}
      }
      return;
    }
    const handle=event.target.closest('[data-corner]');
    const rotating=event.target.closest('[data-rotate-handle]');
    const slot=event.target.closest('[data-photo-slot]')?.dataset.photoSlot;
    const id=handle || rotating ? selected : layerAt(event);
    if (id!==selected || (slot && slot!==activeSlot)) select(id,false,slot);
    const layer=getLayer(id);
    if(!layer)return;
    const position=pointOnPage(event);
    const art=cropMode?visualCropTarget(layer,activeSlot):null;
    const state=art?photoState(layer,activeSlot):null;
    const crop=state?{...art,state,origin:{...state.crop}}:null;
    const template=currentTemplate();
    const center={x:layer.x+layer.w/2,y:layer.y+layer.h/2};
    drag={layer,id,pointerType:event.pointerType,points:new Map([[event.pointerId,position]]),moves:new Map(),
      phasePoints:[position],origin:geometry.copy(layer),phaseOrigin:geometry.copy(layer),crop,
      font:layer.type==='text'?layer.fontSize:null,
      mode:crop?'crop':handle?'resize':rotating?'rotate':'move',corner:handle?.dataset.corner.split(',').map(Number),
      center,rotationStart:Math.atan2(position.y-center.y,position.x-center.x),
      guides:geometry.targets(doc.layers,id,template.width,template.height),moved:false,before:null,
      limits:geometry.scaleLimits(layer,template.width,template.height)};
  }

  function queueGesture(event) {
    if (!drag?.points.has(event.pointerId) || drag.pointerUp) return;
    drag.moves.set(event.pointerId,event);
    drag.latestMove=event;
    if (!gestureFrame) gestureFrame=requestAnimationFrame(flushGesture);
  }

  function flushGesture() {
    cancelAnimationFrame(gestureFrame);
    gestureFrame=0;
    if (!drag?.moves.size) return;
    const rect=page.getBoundingClientRect();
    for (const [id,event] of drag.moves) {
      drag.points.set(id,geometry.point((event.clientX-rect.left)/scale,(event.clientY-rect.top)/scale));
    }
    drag.moves.clear();
    updateGesture(drag.latestMove);
  }

  function updateGesture(event) {
    const current=drag.points.get(event.pointerId);
    const [first,second]=drag.phasePoints;
    const [a,b]=drag.points.values();
    const delta=geometry.minus(a,first);
    if(!drag.moved && geometry.length(delta)*scale<4 && !b)return;
    if (collaboration && !drag.hold) {
      if (drag.waiting) return;
      const pending = drag;
      const op = layerOperation(pending.id);
      pending.waiting = true;
      void collaboration.acquireFor(op).then(hold => {
        if (drag !== pending || getLayer(pending.id) !== pending.layer) {
          if (drag === pending) drag = null;
          void collaboration.release(hold);
          return;
        }
        pending.hold = hold;
        hold.inUse = true;
        if (pending.moves.size) flushGesture();
        else updateGesture(pending.latestMove);
        if (pending.pointerUp) endInteraction(pending.pointerUp);
      }).catch(error => {
        if (drag === pending) drag = null;
        report(error.message);
      });
      return;
    }
    if(!drag.moved) {
      drag.moved=true;
      drag.before=structuredClone(collaboration ? drag.layer : doc);
      const node=visibleNodes.get(drag.id);
      node?.classList.add('is-dragging');
      if (node && !drag.crop) node.style.willChange='transform';
      selectionBox.classList.add('is-working');
      try { page.setPointerCapture(event.pointerId); } catch {}
    }
    if (drag.crop) {
      const {state,img,w,h,nw,nh}=drag.crop;
      const old=drag.phaseCrop ?? drag.crop.origin;
      const local=geometry.turn(delta,-drag.layer.angle);
      const zoom=b?geometry.limit(old.zoom*geometry.length(geometry.minus(b,a))/Math.max(1,geometry.length(geometry.minus(second,first))),1,3):old.zoom;
      state.crop=geometry.cropOffset(old,b?geometry.point(0,0):local,w,h,nw,nh,zoom);
      fillPhoto(img,state.crop,w,h);
      stageGesture({crop:state.crop,slot:activeSlot});
      return;
    }
    let result;
    if(b) {
      result=geometry.pinch(drag.phaseOrigin,first,second,a,b,drag.limits);
    } else if(drag.mode==='resize') {
      result=geometry.scaleFromCorner(drag.phaseOrigin,first,a,...drag.corner,drag.limits);
    } else if(drag.mode==='rotate') {
      const rotation = Math.atan2(current.y-drag.center.y,current.x-drag.center.x);
      let difference = (rotation-drag.rotationStart) * 180 / Math.PI;
      if(difference > 180) difference -= 360;
      if(difference < -180) difference += 360;
      result = {...drag.phaseOrigin,angle:geometry.limit(drag.phaseOrigin.angle+difference,-360,360)};
    } else {
      result={...drag.phaseOrigin,x:drag.phaseOrigin.x+delta.x,y:drag.phaseOrigin.y+delta.y};
      if(snapEnabled && !event.altKey) {
        const aligned=geometry.snap(result,drag.guides,6/scale,drag.held);
        result=aligned.layer;
        drag.held=aligned;
        guideLine(guideX,aligned.x?.target,'left');
        guideLine(guideY,aligned.y?.target,'top');
      }
    }
    const t=currentTemplate();
    const adjusted=geometry.keepVisible(result,t.width,t.height,.25);
    Object.assign(drag.layer,adjusted);
    if(drag.font!==null && drag.mode!=='move')drag.layer.fontSize=geometry.limit(drag.font*drag.layer.w/drag.origin.w,10,240);
    const {origin,layer}=drag;
    const dx=layer.x-origin.x, dy=layer.y-origin.y;
    visibleNodes.get(drag.id).style.transform=
      'translate('+(dx+(layer.w-origin.w)/2)+'px,'+(dy+(layer.h-origin.h)/2)+'px) '
      +'rotate('+layer.angle+'deg) scale('+layer.w/origin.w+','+layer.h/origin.h+')';
    if (drag.mode==='move') selectionBox.style.transform='translate('+dx+'px,'+dy+'px) rotate('+layer.angle+'deg)';
    else setGeometry(selectionBox,layer);
    if (collaboration) stageGesture(geometry.copy(layer));
  }

  function stageGesture(preview) {
    if (!collaboration) return;
    collaboration.preview(drag.hold, preview);
    if (performance.now() < (drag.stageAt ?? 0)) return;
    drag.stageAt = performance.now() + 320;
    drag.staged = collaboration.stageGesture({...layerOperation(drag.id),value:drag.layer}, drag.hold, drag.staged);
  }

  function endInteraction(event,cancelled=false) {
    if(!drag?.points.has(event.pointerId))return;
    if (cancelled) {
      cancelAnimationFrame(gestureFrame);
      gestureFrame=0;
    } else flushGesture();
    if (drag.waiting && !drag.hold && !cancelled) {
      drag.pointerUp = event;
      return;
    }
    const finished=drag;
    drag=null;
    if (finished.hold) finished.hold.inUse = false;
    guideX.hidden=guideY.hidden=true;
    selectionBox.classList.remove('is-working');
    if(!finished.moved) {
      void collaboration?.release(finished.hold);
      return;
    }
    suppressClickUntil=performance.now()+130;
    const {layer,origin,crop,id}=finished;
    const node=visibleNodes.get(id);
    node?.classList.remove('is-dragging');
    node?.style.removeProperty('will-change');
    if(cancelled) {
      Object.assign(layer,origin);
      if(finished.font!==null)layer.fontSize=finished.font;
      if(crop)crop.state.crop=crop.origin;
      if (crop) updateNode(id);
      else {
        if (node) setGeometry(node,layer);
        syncSelectionBox();
      }
      if (finished.staged) collaboration.finishGesture(finished.staged, null, true);
      void collaboration?.release(finished.hold);
      coauthorMarks();
      return;
    }
    const t=currentTemplate();
    const lastPosition={x:layer.x,y:layer.y};
    if(!crop){
      const settled=geometry.keepVisible(layer,t.width,t.height);
      Object.assign(layer,settled);
    }
    if (layer.w !== origin.w || layer.h !== origin.h) updateNode(id);
    else {
      setGeometry(visibleNodes.get(id),layer);
      syncSelectionBox();
    }
    if(!crop && (lastPosition.x!==layer.x || lastPosition.y!==layer.y) &&
      !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      visibleNodes.get(id).animate(
        [{translate:(lastPosition.x-layer.x)+'px '+(lastPosition.y-layer.y)+'px'},{translate:'0px 0px'}],
        {duration:210,easing:'cubic-bezier(.16,1.25,.55,1)'});
    }
    const changed = (crop && Object.keys(crop.origin).some(key=>crop.state.crop[key]!==crop.origin[key]))
      || (!crop && Object.keys(origin).some(key=>layer[key]!==origin[key]));
    if (finished.staged) collaboration.finishGesture(finished.staged, layer, !changed);
    if (changed) {
      if (collaboration) {
        const op = {...layerOperation(id),value:layer};
        recordShared(op, finished.before);
        if (!finished.staged) collaboration.enqueue(op, finished.hold);
      } else {
        remember(finished.before);
        queueDraft(crop?'照片裁切已保存':'图层位置已保存');
      }
      renderInspector();
    }
    void collaboration?.release(finished.hold);
    coauthorMarks();
  }

  page.addEventListener('pointerdown',beginInteraction);
  window.addEventListener('pointermove',queueGesture,{passive:true});
  window.addEventListener('pointerup',endInteraction);
  window.addEventListener('pointercancel',event=>endInteraction(event,true));
  page.addEventListener('click',(event) => {
    if (performance.now()<suppressClickUntil) return;
    const placeholder = event.target.closest('.photo-placeholder');
    const id = placeholder?.closest('[data-layer]')?.dataset.layer;
    const slot=placeholder?.closest('[data-photo-slot]')?.dataset.photoSlot;
    if(id && layerAt(event)===id && !photoState(getLayer(id),slot)?.asset) requestImage(id,slot);
  });
  page.addEventListener('dblclick',(event) => {
    const id = layerAt(event);
    const layer = getLayer(id);
    if (!layer) return;
    select(id);
    if (layer.type === 'photo' || layer.type === 'stamp') {
      if(!cropMode) requestImage(id,event.target.closest('[data-photo-slot]')?.dataset.photoSlot);
    } else {
      setMobilePanel('adjust');
      properties.querySelector('[data-edit-field]')?.focus({preventScroll:true});
    }
  });
  layerList.addEventListener('click',(event) => {
    const id = event.target.closest('[data-select]')?.dataset.select;
    if (id) {
      select(id);
      if (matchMedia('(max-width: 760px)').matches) setMobilePanel('adjust');
    }
  });
  layerList.addEventListener('dragstart',event=>{
    const row=event.target.closest('[data-select]');
    if(!row?.draggable)return;
    reorderedLayer=row.dataset.select;
    event.dataTransfer.setData('text/plain',reorderedLayer);
    event.dataTransfer.effectAllowed='move';
  });
  layerList.addEventListener('dragover',event=>{
    const row=event.target.closest('[data-select]');
    if(reorderedLayer && row?.draggable) event.preventDefault();
  });
  layerList.addEventListener('drop',event=>{
    const target=event.target.closest('[data-select]');
    if(!reorderedLayer || !target?.draggable)return;
    event.preventDefault();
    const from=doc.layers.findIndex(layer=>layer.id===reorderedLayer);
    const to=doc.layers.findIndex(layer=>layer.id===target.dataset.select);
    moveOrder(reorderedLayer,to-from);
    reorderedLayer=null;
  });
  layerList.addEventListener('dragend',()=>{reorderedLayer=null;});

  function queueDraft(message) {
    if (collaboration) return;
    revision++;
    initialPage = false;
    touchBookPage(activeEntry.id);
    draftDirty = true;
    report(message ?? '保存中…');
    if (!canSave) {
      report(message ?? '可保存为工程文件');
      return;
    }
    clearTimeout(draftTimer);
    draftTimer = setTimeout(() => flushDraft(message), 180);
  }

  function flushDraft(message) {
    clearTimeout(draftTimer);
    if (!canSave || !draftDirty) return pendingDraft ?? Promise.resolve(true);
    const savedRevision = revision;
    draftDirty = false;
    const failed = () => {
      if (savedRevision === revision) {
        draftDirty = true;
        report('草稿未保存，请导出工程文件');
      }
      return false;
    };
    try {
      const write = journalStore.save(journalId, notebookSnapshot(), {placeName: notebook?.placeName}).then(snapshot => {
        if (!snapshot) return failed();
        if (savedRevision === revision && !message) report('草稿已保存');
        return true;
      }, failed);
      pendingDraft = write;
      void write.then(() => { if (pendingDraft === write) pendingDraft = null; });
      return write;
    } catch {
      return Promise.resolve(failed());
    }
  }

  function absoluteBookUrl(value, base = document.baseURI) {
    if (/^(?:data:|blob:)/.test(value)) return value;
    return new URL(value,base).href;
  }

  async function bookAssetDataUrl(value,base) {
    if (/^(?:data:|#)/.test(value)) return value;
    const source=absoluteBookUrl(value,base);
    if(bookAssetDataUrls.has(source))return bookAssetDataUrls.get(source);
    const request=fetch(source,{credentials:'same-origin'}).then(response=>{
      if(!response.ok)throw new Error('手账装饰素材暂时无法读取');
      return response.blob().then(blob=>new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);
        reader.onerror=()=>reject(reader.error||new Error('手账装饰素材无法读取'));
        reader.readAsDataURL(blob);
      }));
    });
    bookAssetDataUrls.set(source,request);
    try { return await request; }
    catch(error){bookAssetDataUrls.delete(source);throw error;}
  }

  async function loadedImageDataUrl(image,base) {
    const source=image.getAttribute('src');
    try { return await bookAssetDataUrl(source,base); }
    catch(error) {
      if(!image.complete || !image.naturalWidth) throw error;
      const canvas=element('canvas');
      canvas.width=image.naturalWidth;
      canvas.height=image.naturalHeight;
      canvas.getContext('2d').drawImage(image,0,0);
      const blob=await new Promise((resolve,reject)=>canvas.toBlob(value=>{
        if(value)resolve(value);
        else reject(new Error('已载入的手账图片无法转换'));
      },'image/webp',.92));
      return await new Promise((resolve,reject)=>{
        const reader=new FileReader();
        reader.onload=()=>resolve(reader.result);
        reader.onerror=()=>reject(reader.error||new Error('已载入的手账图片无法读取'));
        reader.readAsDataURL(blob);
      });
    }
  }

  async function inlineCssUrls(css,base) {
    const matches=[...css.matchAll(/url\(\s*(['"]?)(.*?)\1\s*\)/g)];
    const resolved=await Promise.all(matches.map(async match=>{
      const source=match[2].trim();
      const url=new URL(source,base);
      // Keep large same-origin fonts out of each page texture's base64 payload.
      if (/\.(?:woff2?|ttf|otf)$/i.test(url.pathname)) return url.href;
      try { return await bookAssetDataUrl(source,base); }
      catch(error) {
        if (url.origin===location.origin) return url.href;
        throw error;
      }
    }));
    let result=css;
    for(const [index,match] of matches.entries())result=result.replace(match[0],'url('+JSON.stringify(resolved[index])+')');
    return result;
  }

  async function renderedPageTexture(documentModel) {
    editorStylesheet ??= Promise.resolve().then(async () => {
      const link=[...document.querySelectorAll('link[rel="stylesheet"]')]
        .find(item=>new URL(item.href).pathname.endsWith('/style.css'));
      if(link?.sheet) {
        try { return [...link.sheet.cssRules].map(rule=>rule.cssText).join('\n'); } catch {}
      }
      const response=await fetch('style.css',{cache:'force-cache'});
      if(!response.ok) throw new Error('手账页面样式暂时无法读取');
      return response.text();
    });
    await document.fonts.ready;
    const template = model.templates.get(documentModel.templateId);
    if (!template) throw new Error('这页手账的模板无法读取');
    const canvasSource = element('div','page book-page-texture');
    canvasSource.setAttribute('aria-hidden','true');
    paint(canvasSource,documentModel);
    Object.assign(canvasSource.style,{position:'fixed',left:'-24000px',top:'0',visibility:'hidden',pointerEvents:'none'});
    document.body.append(canvasSource);
    try {
      for (const image of canvasSource.querySelectorAll('img')) {
        if (image.getAttribute('src')) {
          image.src=await loadedImageDataUrl(image,document.baseURI);
          await image.decode();
        }
      }
      for (const node of canvasSource.querySelectorAll('[style]')) {
        node.style.cssText=await inlineCssUrls(node.style.cssText,document.baseURI);
      }
      const stylesheet=await inlineCssUrls(await editorStylesheet,absoluteBookUrl('style.css'));
      const pageImage=canvasSource.cloneNode(true);
      pageImage.style.removeProperty('position');
      pageImage.style.removeProperty('left');
      pageImage.style.removeProperty('top');
      pageImage.style.removeProperty('visibility');
      pageImage.style.removeProperty('pointer-events');
      const serializedPage=new XMLSerializer().serializeToString(pageImage);
      const body='<div xmlns="http://www.w3.org/1999/xhtml" style="width:'+template.width+'px;height:'+template.height+'px;overflow:hidden;">'
        +'<style>'+stylesheet+'</style>'+serializedPage+'</div>';
      const cssScale=764/template.width;
      const imageHeight=template.height*cssScale;
      const imageTop=(1080-imageHeight)/2;
      const svg='<svg xmlns="http://www.w3.org/2000/svg" xmlns:xhtml="http://www.w3.org/1999/xhtml" width="764" height="1080" viewBox="0 0 764 1080">'
        +'<rect width="764" height="1080" fill="'+documentModel.background.color+'"/>'
        +'<foreignObject x="0" y="'+imageTop+'" width="764" height="'+imageHeight+'">'
        +'<div xmlns="http://www.w3.org/1999/xhtml" style="width:'+template.width+'px;height:'+template.height+'px;transform:scale('+cssScale+');transform-origin:top left;">'
        +body.slice(body.indexOf('>')+1,body.lastIndexOf('</div>'))+'</div></foreignObject></svg>';
      return new Blob([svg],{type:'image/svg+xml;charset=utf-8'});
    } finally {
      canvasSource.remove();
    }
  }

  function postBookMessage(type, values = {}) {
    const origin=window.location.origin;
    bookFrame.contentWindow?.postMessage({type,bookId:journalId,...values},origin);
  }

  function releaseBookTextures() {
    for (const url of bookTextureUrls) URL.revokeObjectURL(url);
    bookTextureUrls.clear();
    bookPendingTextures.clear();
  }

  function bookPageLabel(index=bookCurrentPage,count=pages.length) {
    const first=Math.max(0,Math.min(index,count-1));
    const last=Math.min(count,first+2);
    const displayed=last-first===1?(first+1):((first+1)+'–'+last);
    $('book-page-label').textContent=displayed+' / '+count+' 页';
    $('book-previous').disabled=index<=0;
    $('book-next').disabled=index+2>=count;
  }

  function updateBookButton() {
    const available=pages.length>0 && Boolean(notebook || canSave || collaboration || journalId===journalStore.legacyId);
    $('open-3d-book').hidden=bookMode||!available;
    $('return-to-editing').hidden=!bookMode;
    $('book-view-title').textContent=notebook?.title||'枝间手账';
    $('book-edit-page').disabled=!available;
    $('book-edit-page').textContent=bookStartIntro?'从这页开始创作':'编辑这页';
    $('book-view-eyebrow').textContent=bookStartIntro?'翻页看看你的手账，再从这里开始创作':'枝间 · DAYGROVE';
    if (available) bookPageLabel();
  }

  function touchBookPage(id=activeEntry.id) {
    bookRevisions.set(id,(bookRevisions.get(id)??0)+1);
    bookTextureChanged=true;
    scheduleBookSync();
  }

  function touchAllBookPages() {
    for (const entry of pages) bookRevisions.set(entry.id,(bookRevisions.get(entry.id)??0)+1);
    bookTextureChanged=true;
    scheduleBookSync();
  }

  function scheduleBookSync() {
    if (!bookMode || !bookFrameReady) return;
    clearTimeout(bookSyncTimer);
    bookSyncTimer=setTimeout(()=>void syncBookTextures(),300);
  }

  async function postInitialBook(entrySnapshot) {
    const surfaces=[];
    const createUrl=blob=>{
      const url=URL.createObjectURL(blob);
      bookTextureUrls.add(url);
      return url;
    };
    for (let index=0;index<entrySnapshot.length;index++) {
      const blob=await renderedPageTexture(entrySnapshot[index].document);
      const source=createUrl(blob);
      surfaces.push({id:entrySnapshot[index].id,source});
      if(index===0) surfaces.unshift({id:entrySnapshot[0].id,source:createUrl(blob)});
    }
    bookWorkerSurfaceCount=entrySnapshot.length;
    bookSyncedRevisions=new Map(entrySnapshot.map(entry=>[entry.id,bookRevisions.get(entry.id)??0]));
    postBookMessage('INIT_BOOK',{surfaces});
  }

  async function syncBookTextures() {
    if (!bookMode || !bookFrameReady || !pages.length) return;
    if(bookSyncBusy){bookSyncAgain=true;return;}
    const currentPages=pages.map(entry=>({id:entry.id,document:entry.document}));
    const structureChanged=currentPages.length!==bookWorkerSurfaceCount;
    const changed=structureChanged?currentPages:currentPages.filter(entry=>
      (bookRevisions.get(entry.id)??0)!==(bookSyncedRevisions.get(entry.id)??-1));
    if(!changed.length && !bookTextureChanged)return;

    bookSyncBusy=true;
    const renderToken=++bookRenderToken;
    const revisions=new Map(currentPages.map(entry=>[entry.id,bookRevisions.get(entry.id)??0]));
    try {
      if(structureChanged || bookWorkerSurfaceCount===0){
        $('book-loading-message').textContent='正在装订新的书页…';
        $('book-loading').hidden=false;
        bookFrame.hidden=true;
        await postInitialBook(currentPages);
        if(renderToken!==bookRenderToken)return;
        bookLoadedSurfaceCount=-1;
        bookTextureChanged=false;
        return;
      }

      const rendered=new Map();
      for(const entry of changed){
        if(renderToken!==bookRenderToken)return;
        rendered.set(entry.id,await renderedPageTexture(entry.document));
      }
      if(renderToken!==bookRenderToken)return;
      for(const entry of changed){
        const createUrl=()=>{
          const url=URL.createObjectURL(rendered.get(entry.id));
          bookTextureUrls.add(url);
          return url;
        };
        const pageIndex=currentPages.findIndex(candidate=>candidate.id===entry.id);
        const updateSurface=(textureIndex)=>{
          const updateId=String(++bookTextureSequence)+'-'+textureIndex;
          const source=createUrl();
          bookPendingTextures.set(updateId,source);
          postBookMessage('UPDATE_PAGE',{pageIndex:textureIndex,source,updateId});
        };
        updateSurface(pageIndex+2);
        if(pageIndex===0)updateSurface(0);
        bookSyncedRevisions.set(entry.id,revisions.get(entry.id));
      }
      bookTextureChanged=false;
    }catch(error){
      $('book-error').textContent=error instanceof Error?error.message:'手账页纹理生成失败';
      $('book-error').hidden=false;
    }finally{
      bookSyncBusy=false;
      if(bookSyncAgain){bookSyncAgain=false;scheduleBookSync();}
    }
  }

  async function setBookView(enabled,{updateHistory=true,replace=false}={}) {
    if(enabled===bookMode)return;
    if(enabled){
      for(const input of properties.querySelectorAll('input,textarea'))finishField(input);
      if(drag?.moved)endInteraction({pointerId:drag.points.keys().next().value});
      await flushDraft();
    } else {
      bookStartIntro=false;
    }
    bookMode=enabled;
    document.body.classList.toggle('book-mode',enabled);
    updateBookButton();
    $('book-view').hidden=!enabled;
    $('open-3d-book').hidden=enabled||!pages.length;
    $('return-to-editing').hidden=!enabled;
    $('book-error').hidden=true;
    if(updateHistory){
      const address=new URL(location.href);
      if(enabled)address.searchParams.set('book','1');else address.searchParams.delete('book');
      history[replace?'replaceState':'pushState']({book:enabled},'',address);
    }
    if(enabled){
      if(!bookFrameStarted){
        bookFrameStarted=true;
        bookFrame.src=new URL('vendor/qbject-book/embedded.html',document.baseURI).href;
      }else if(bookReady)postBookMessage('RESUME_BOOK');
      bookFrame.hidden=false;
      $('book-loading').hidden=bookReady;
      $('book-loading-message').textContent='正在装订这本手账…';
      bookPageLabel();
      scheduleBookSync();
    }else{
      if(bookReady)postBookMessage('PAUSE_BOOK');
      $('book-loading').hidden=true;
      bookFrame.hidden=true;
    }
  }

  bookFrame.addEventListener('load',()=>{
    if(!bookFrameStarted)return;
    bookFrameReady=true;
    scheduleBookSync();
  });
  window.addEventListener('message',event=>{
    if(event.origin!==location.origin||event.source!==bookFrame.contentWindow)return;
    const message=event.data;
    if(!message||typeof message!=='object'||typeof message.type!=='string')return;
    if(message.type==='BOOK_LOADED'&&message.bookId===''){
      bookFrameReady=true;
      scheduleBookSync();
      return;
    }
    if(message.bookId!==journalId)return;
    if(message.type==='BOOK_TEXTURES_READY'){
      releaseBookTextures();
      return;
    }
    if(message.type==='PAGE_TEXTURE_READY'){
      const source=bookPendingTextures.get(message.updateId);
      if(source){URL.revokeObjectURL(source);bookTextureUrls.delete(source);bookPendingTextures.delete(message.updateId);}
      return;
    }
    if(message.type==='BOOK_READY'){
      bookReady=true;
      bookCurrentPage=Math.max(0,Math.min(pages.length-1,Number(message.pageIndex)||0));
      bookLoadedSurfaceCount=Number(message.pageCount)||pages.length;
      bookFrame.hidden=false;
      $('book-loading').hidden=true;
      bookPageLabel();
      if(bookTextureChanged)scheduleBookSync();
      return;
    }
    if(message.type==='PAGE_CHANGED'){
      const visiblePage=Math.max(0,Math.min(pages.length-1,Number(message.pageIndex)||0));
      bookCurrentPage=Math.min(pages.length-1,Math.floor(visiblePage/2)*2);
      bookPageLabel();
      return;
    }
    if(message.type==='PAGE_CLICK'){
      const entry=pages[Math.max(0,Math.min(pages.length-1,Number(message.pageIndex)||0))];
      if(entry)void setBookView(false).then(()=>switchPage(entry));
      return;
    }
    if(message.type==='BOOK_ERROR'){
      $('book-loading').hidden=true;
      bookFrame.hidden=true;
      $('book-error').textContent=typeof message.message==='string'?message.message:'立体手账暂时无法打开';
      $('book-error').hidden=false;
    }
  });

  $('open-3d-book').addEventListener('click',()=>void setBookView(true));
  $('return-to-editing').addEventListener('click',()=>void setBookView(false));
  $('book-previous').addEventListener('click',()=>{
    bookCurrentPage=Math.max(0,bookCurrentPage-2);
    postBookMessage('TURN_PAGE',{pageIndex:bookCurrentPage});
  });
  $('book-next').addEventListener('click',()=>{
    bookCurrentPage=Math.min(pages.length-1,bookCurrentPage+2);
    postBookMessage('TURN_PAGE',{pageIndex:bookCurrentPage});
  });
  $('book-edit-page').addEventListener('click',()=>{
    const entry=pages[Math.max(0,Math.min(pages.length-1,bookCurrentPage))];
    if(entry)void setBookView(false).then(()=>switchPage(entry));
  });
  window.addEventListener('popstate',()=>{
    void setBookView(new URLSearchParams(location.search).get('book')==='1',{updateHistory:false});
  });

  async function prepareTravelPage(seed) {
    const templateId = model.templates.has(seed.templateId) ? seed.templateId : 'botany-travel';
    const page = model.createPage(templateId);
    const title = notebook.title;
    const heading = page.layers.find(layer => layer.id === 'heading' || layer.variant === 'headline');
    const body = page.layers.find(layer => layer.id === 'notes' || layer.variant === 'entry' || layer.variant === 'rules');
    const date = page.layers.find(layer => layer.id === 'subheading');
    const ticket = page.layers.find(layer => layer.id === 'coast-title');
    const postcard = page.layers.find(layer => layer.id === 'coast-airmail');
    if (heading) {
      heading.text = title;
      const columns = [...title].reduce((count, character) => count + (/[^\u0000-\u00ff]/.test(character) ? 1 : .56), 0);
      heading.fontSize = Math.max(10, Math.min(heading.fontSize, Math.floor((heading.w - 8) / columns)));
    } else if (ticket) {
      ticket.title = title;
      ticket.text = notebook.date;
    }
    if (date && notebook.date) date.text = notebook.date;
    if (body) body.text = [!date ? notebook.date : '', seed.story].filter(Boolean).join('\n\n');
    else if (postcard) postcard.text = seed.story;

    const frame = page.layers.find(layer => layer.type === 'photo');
    let photoSkipped = false;
    if (seed.photo && frame) {
      try {
        const knownImage = Object.entries(catalog.images).find(([, image]) =>
          !image.src.startsWith('data:') && new URL(image.src, document.baseURI).href === seed.photo);
        const asset = knownImage?.[0] ?? await resizedImage(seed.photo, /^https?:/.test(seed.photo));
        const slot = frame.frame?.slots?.[0];
        if (slot) frame.slotImages = {[slot.id]:{asset,crop:{x:50,y:50,zoom:1}}};
        else frame.asset = asset;
      } catch {
        photoSkipped = true;
      }
    }
    return {page, photoSkipped};
  }

  function showTravelContext(metadata) {
    notebook = metadata;
    if (atlasEditor) {
      const link = $('atlas-return');
      link.hidden = false;
      document.querySelector('.brand-label').textContent = '旅途手记';
      link.href = metadata?.placeId ? 'index.html?place=' + encodeURIComponent(metadata.placeId) : 'index.html#journals';
      if (metadata?.placeName) link.setAttribute('aria-label', '回到地图上的' + metadata.placeName);
    }
    const context = $('travel-context');
    const save = $('save-travel-journal');
    if (save) save.hidden = !metadata?.placeId || Boolean(metadata?.shared);
    const renamePlace = $('rename-travel-place');
    if (renamePlace) renamePlace.hidden = !metadata?.location;
    const info = [metadata?.placeName, metadata?.location?.region, metadata?.date].filter(Boolean);
    context.textContent = info.join(' · ');
    context.hidden = !info.length;
    if (atlasEditor) document.title = (metadata?.title ?? '手账工坊') + ' · 旅途手记';
  }

  const loadingParts = [document.querySelector('.workspace'), document.querySelector('.mobile-dock'),
    document.querySelector('.actions'), document.querySelector('.history')];

  function unlockEditor(unlocked) {
    loadingParts.forEach(node => { node.inert = !unlocked; });
  }

  function applySharedView(op) {
    if (!collaboration.base) return;
    const current = activeEntry.id;
    const scoped = sharedReady && ['layer','layer-add','background','order'].includes(op?.kind)
      ? pages.find(entry => entry.id === op.page) : null;
    const view = collaboration.view(scoped?.id);
    if (scoped && scoped !== activeEntry) {
      const incoming = view.pages.find(entry => entry.id === scoped.id);
      if (!incoming) return applySharedView();
      scoped.document = incoming.document;
      if (scoped === facingEntry) renderSpread();
      coauthorMarks();
      return;
    }
    const activeDocument = view.pages.find(entry => entry.id === current)?.document;
    if (!sharedReady || !activeDocument) {
      sharedReady = true;
      if (drag) endInteraction({pointerId:drag.points.keys().next().value},true);
      restoreNotebook(openProject({...view,activeId:activeDocument ? current : view.activeId}));
      return;
    }
    if (!scoped) {
      const previous = new Map(pages.map(entry => [entry.id, entry]));
      const previousPageIds = pages.map(entry => entry.id);
      pages = view.pages.map(incoming => {
        const existing = previous.get(incoming.id);
        if (!existing) return pageEntry(incoming.document,incoming.id);
        if (incoming.id !== current) existing.document = incoming.document;
        return existing;
      });
      if (!sameValue(previousPageIds,pages.map(entry => entry.id))
        || activeDocument.templateId !== doc.templateId) renderPagePicker();
    }
    const incoming = activeDocument;
    if (incoming.templateId !== doc.templateId || !sameValue(incoming.background, doc.background)) {
      if (drag) endInteraction({pointerId:drag.points.keys().next().value},true);
      for (const input of properties.querySelectorAll('input,textarea')) finishField(input);
      activeEntry.document = doc = incoming;
      renderAll();
      return;
    }
    if (drag && !incoming.layers.some(layer => layer.id === drag.id)) {
      endInteraction({pointerId:drag.points.keys().next().value},true);
    }
    const wasSelected = selected;
    const before = new Map(doc.layers.map(layer => [layer.id, layer]));
    const oldIds = [...before.keys()];
    const nextIds = new Set();
    const changed = [];
    doc.layers = incoming.layers.map(layer => {
      nextIds.add(layer.id);
      const existing = before.get(layer.id);
      if (existing && (drag?.layer === existing || sameValue(existing,layer))) return existing;
      changed.push(layer.id);
      return layer;
    });
    for (const id of oldIds) {
      if (nextIds.has(id)) continue;
      visibleNodes.get(id)?.remove();
      visibleNodes.delete(id);
      if (id === selected) selected = null;
    }
    for (const id of changed) {
      if (visibleNodes.has(id)) updateNode(id);
      else {
        const node = layerNode(getLayer(id));
        visibleNodes.set(id,node);
        page.insertBefore(node,guideX);
      }
    }
    const layerOrderChanged = !sameValue(oldIds,doc.layers.map(layer => layer.id));
    if (layerOrderChanged) {
      doc.layers.forEach((layer,index) => { visibleNodes.get(layer.id).style.zIndex = index + 3; });
      renderLayers();
    }
    if (wasSelected !== selected || changed.includes(selected)) {
      for (const input of properties.querySelectorAll('input,textarea')) finishField(input);
      renderInspector();
      if (wasSelected !== selected) collaboration.select(current, selected);
    }
    if (!scoped) {
      renderSpread();
      sizePage();
    }
    if (scoped && !changed.length && !layerOrderChanged) return;
    selectionStyles();
    for (const [key,values] of peerPreviews) paintPeerPreview(key,values);
  }

  function paintPeerPreview(key, values) {
    const [,pageId,id] = key.split('/');
    if (pageId !== activeEntry.id || !id) return;
    const layer = getLayer(id);
    const node = visibleNodes.get(id);
    if (!layer || !node) return;
    setGeometry(node, {...layer,...values});
    if (values.crop) {
      const photo = visualCropTarget(layer, values.slot);
      if (photo) fillPhoto(photo.img, values.crop, photo.w, photo.h);
    } else if (!Object.keys(values).length && ['photo','stamp'].includes(layer.type)) {
      updateNode(id);
      coauthorMarks();
    }
  }

  function updateCollaboration(message) {
    if (message.type === 'access') {
      report(message.message);
      $('coauthor-save').textContent = '已断开共同创作';
      if (sharedReady) {
        $('viewport').inert = true;
        properties.inert = true;
      }
      unlockEditor(true);
      return;
    }
    if (message.type === 'snapshot' || message.type === 'membership' || message.type === 'change') {
      if (collaboration.metadata && !sameValue(notebook,collaboration.metadata)) {
        showTravelContext(collaboration.metadata);
      }
    }
    if (message.type === 'snapshot' || (message.type === 'change' && message.op?.kind !== 'place')) {
      if (message.type === 'snapshot') peerPreviews.clear();
      if (message.op) peerPreviews.delete(operations.scope(message.op));
      applySharedView(message.op);
      if (message.op?.page && ['layer','layer-add','background','order'].includes(message.op.kind)) touchBookPage(message.op.page);
      else touchAllBookPages();
    }
    if (message.type === 'conflict') {
      if (message.op?.layer === selected && drag) endInteraction({pointerId:drag.points.keys().next().value},true);
      applySharedView();
      sharedUndo.length = sharedRedo.length = 0;
      updateHistory();
      report(message.message);
    }
    if (message.type === 'presence' || message.type === 'offline') {
      for (const key of peerPreviews.keys()) if (!collaboration.locks.some(lock => lock.key === key)) {
        peerPreviews.delete(key);
        paintPeerPreview(key, {});
      }
    }
    if (message.type === 'preview') {
      peerPreviews.set(message.key, message.values);
      paintPeerPreview(message.key, message.values);
    } else if (['presence','offline','membership'].includes(message.type)) coauthorMarks();
    const status = $('coauthor-save');
    const nextStatus = collaboration.status();
    if (status.textContent !== nextStatus) status.textContent = nextStatus;
    $('coauthor-recovery').hidden = !collaboration.pending.some(entry => entry.conflict);
  }

  async function openShared() {
    collaboration = new service.Notebook(journalId, account, updateCollaboration);
    $('coauthor-save').hidden = false;
    $('coauthor-save').textContent = '正在连接…';
    await collaboration.open();
  }

  async function shareDraft(currentAccount = account) {
    account=currentAccount;
    loadingParts.forEach(node => { node.inert = true; });
    try {
      if (!await flushDraft()) throw new Error('请先保存手账草稿');
      const metadata=await service.request('share',{body:{metadata:notebook,snapshot:notebookSnapshot()}});
      canSave=false;
      showTravelContext(metadata);
      $('coauthor-strip').hidden=false;
      const url=new URL(location.href);
      url.searchParams.set('shared','1');
      url.searchParams.delete('invite');
      url.searchParams.delete('inviteFriend');
      history.replaceState(null,'',url);
      await openShared();
      await journalStore.markShared(journalId);
      return metadata;
    } finally { unlockEditor(true); }
  }

  async function coauthorDialog() {
    try {
      account = await service.user() || await collaborationUI.accountDialog();
      if (!account) return;
      if (notebook?.shared && !collaboration) {
        location.reload();
        return;
      }
      await collaborationUI.manage({account, metadata:notebook, leave:() => location.assign('index.html#journals'),
        share:() => shareDraft(account)});
    } catch (error) { report(error.message); }
  }

  async function startDraft() {
    unlockEditor(false);
    report('正在打开手账…');
    const legacy = journalId === journalStore.legacyId;
    showTravelContext(null);
    let chooseTemplate = false;
    try {
      const record = await journalStore.get(journalId);
      if (!legacy && service && (params.has('shared') || record?.metadata.shared || !record || service.signedIn())) {
        try {
          account = await service.user();
          if (!account && (params.has('shared') || record?.metadata.shared)) account = await collaborationUI.accountDialog();
          if (account) {
            const remote = await service.request('books/' + journalId);
            showTravelContext(remote.metadata);
            restoreNotebook(openProject(remote.snapshot));
            sharedReady = true;
            $('coauthor-strip').hidden = false;
            report('');
            await openShared();
            return;
          }
        } catch (error) {
          if (error.status !== 404 || params.has('shared') || record?.metadata.shared) {
            if (error.status !== 404 && record && !record.metadata.shared && !params.has('shared')) report(error.message);
            else {
              report(error.message);
              return;
            }
          }
        }
        if (params.has('shared') || record?.metadata.shared) {
          report('登录后可打开这篇共创手账');
          return;
        }
      }
      canSave = legacy || Boolean(record);
      if (!legacy && !record) {
        report('当前浏览器找不到这本手账');
        return;
      }
      if (!legacy) showTravelContext(record.metadata);
      if (record?.snapshot) {
        restoreNotebook(openProject(record.snapshot));
        report('已恢复手账草稿');
      } else if (record?.seed) {
        const {page, photoSkipped} = await prepareTravelPage(record.seed);
        const entry = pageEntry(page);
        restoreNotebook({entries:[entry],active:entry});
        const draft = await journalStore.save(journalId, notebookSnapshot(), {initialize:true});
        if (draft) restoreNotebook(openProject(draft));
        else throw new Error('手账未能自动保存');
        showBookOnFirstEntry=true;
        report(photoSkipped ? '可从相框替换旅行照片' : '已创建手账，编辑会自动保存');
        const inviteFriend=params.get('inviteFriend');
        if(inviteFriend && service && await service.available()){
          collaborationUI.startInboxNotifications();
          account=await service.user();
          if(account){
            try{
              await shareDraft(account);
              await service.request('books/'+journalId+'/invite',{body:{contactId:inviteFriend}});
              report('手账已保存，一封共创邀请信已寄出。');
              return;
            }catch(error){
              report('手账已保存，邀请暂未送出：'+error.message);
            }
          }
        }
      } else {
        report('选择模板开始制作');
        chooseTemplate = true;
      }
      if (!legacy && await service?.available()) {
        $('coauthor-strip').hidden = false;
        collaborationUI.startInboxNotifications();
      }
    } catch {
      report(canSave ? '手账读取遇到问题，可导出工程文件' : '此处暂时无法使用草稿，可导出工程文件');
      chooseTemplate = legacy;
    } finally {
      unlockEditor(legacy || Boolean(canSave || collaboration));
      if (chooseTemplate) openBrowser('templates');
      updateBookButton();
      if ((requestedBookMode || showBookOnFirstEntry) && !chooseTemplate && pages.length && (canSave || collaboration)) {
        requestedBookMode=false;
        bookStartIntro=showBookOnFirstEntry;
        showBookOnFirstEntry=false;
        void setBookView(true,{updateHistory:false});
      }
    }
  }

  async function resizedImage(url, useCors = false) {
    const img = element('img');
    if (useCors) img.crossOrigin = 'anonymous';
    img.src = url;
    await img.decode();
    const ratio = Math.min(1,2048 / Math.max(img.naturalWidth,img.naturalHeight));
    const canvas = element('canvas');
    canvas.width = Math.max(1,Math.round(img.naturalWidth * ratio));
    canvas.height = Math.max(1,Math.round(img.naturalHeight * ratio));
    const ctx = canvas.getContext('2d');
    ctx.drawImage(img,0,0,canvas.width,canvas.height);
    return canvas.toDataURL('image/webp',.90);
  }

  async function photoData(file) {
    if (file.size > 30 * 1024 * 1024) throw new Error('请选择 30 MB 以内的照片');
    const url = URL.createObjectURL(file);
    try {
      return await resizedImage(url);
    } catch {
      throw new Error('照片无法读取，请试用 JPG、PNG 或 WebP');
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  async function placeImageFile(file,request) {
    if (!file || !request) return;
    try {
      const asset = await photoData(file);
      if (doc !== request.model || activeEntry.id !== request.page) return;
      if (request.add) {
        addBlankLayer('photo',asset,request.point);
        return;
      }
      const item = request.id === backgroundId ? doc.background : getLayer(request.id);
      if (!item) return;
      commit(() => {
        if (item.frame?.slots) {
          item.slotImages ??= {};
          item.slotImages[request.slot] = {asset,crop:{x:50,y:50,zoom:1}};
        } else {
          item.asset = asset;
          if (item.crop) item.crop = {x:50,y:50,zoom:1};
        }
      },request.id === backgroundId ? '背景已更换' : '照片已替换',layerOperation(request.id));
    } catch (error) {
      report(error.message);
    }
  }

  imageFile.addEventListener('change',() => {
    const request=pendingImage;
    const [file]=imageFile.files;
    pendingImage=null;
    void placeImageFile(file,request);
  });

  function imageFiles(transfer) {
    const files=[...(transfer?.files ?? [])].filter(file=>file.type.startsWith('image/'));
    if(files.length)return files;
    return [...(transfer?.items ?? [])].map(item=>item.kind==='file'?item.getAsFile():null)
      .filter(file=>file?.type.startsWith('image/'));
  }

  function acceptImageDrop(event) {
    const files=imageFiles(event.dataTransfer);
    if(!files.length)return;
    event.preventDefault();
    const id=layerAt(event);
    const layer=getLayer(id);
    const slot=event.target.closest('[data-photo-slot]')?.dataset.photoSlot;
    const replace=layer && ['photo','stamp'].includes(layer.type)?layer:null;
    const point=pointOnPage(event);
    files.forEach((file,index)=>{
      const request=replace && index===0
        ? {id:replace.id,slot,model:doc,page:activeEntry.id}
        : {add:true,point:{x:point.x+index*22,y:point.y+index*22},model:doc,page:activeEntry.id};
      void placeImageFile(file,request);
    });
  }

  page.addEventListener('dragover',event=>{
    if(imageFiles(event.dataTransfer).length)event.preventDefault();
  });
  page.addEventListener('drop',acceptImageDrop);
  document.addEventListener('paste',event=>{
    const files=imageFiles(event.clipboardData);
    if(!files.length)return;
    event.preventDefault();
    const layer=getLayer(selected);
    const point=layer?{x:layer.x+layer.w/2,y:layer.y+layer.h/2}
      :{x:currentTemplate().width/2,y:currentTemplate().height/2};
    files.forEach((file,index)=>void placeImageFile(file,{add:true,
      point:{x:point.x+index*22,y:point.y+index*22},model:doc,page:activeEntry.id}));
  });

  function useTemplate(template) {
    if (replacingTemplate) {
      const document = model.createPage(template.id);
      if (!confirm('更换模板会重置本页图层。继续更换？')) return;
      commit(() => {
        activeEntry.document = doc = document;
        selected = null;
        cropMode = false;
      },'已更换本页模板',{kind:'page',page:activeEntry.id});
      browse.close();
      return;
    }
    const firstPage=initialPage;
    addPage(model.createPage(template.id),'已新建「' + template.name + '」');
    browse.close();
    if(firstPage){
      bookStartIntro=true;
      void setBookView(true);
    }
  }

  function addPage(document, message, append = false) {
    if (pages.length >= 250) return report('当前手账本已达到页面数量上限');
    const entry = pageEntry(document);
    if (collaboration) {
      const op = {kind:'page-add',page:entry.id,after:pages.at(-1).id,value:entry.document};
      void runShared(op, hold => {
        collaboration.enqueue(op,hold);
        recordShared(op,null);
        pages.push(entry);
        activate(entry);
        report(message);
      }).catch(error => report(error.message));
      return;
    }
    if (initialPage && !append) pages = [entry];
    else pages.push(entry);
    activate(entry);
    queueDraft(message);
  }

  function addMaterial(asset) {
    if (asset.type !== 'background' && doc.layers.length >= 500) {
      browse.close();
      report('当前页已达到图层数量上限');
      return;
    }
    const id=newLayerId();
    cropMode=false;
    if (asset.type === 'background') {
      commit(() => {
        doc.background = model.backgroundFor(asset.id,doc.background.holes);
        selected = backgroundId;
      },'已更换背景',layerOperation(backgroundId));
    } else {
      const template = currentTemplate();
      commit(() => {
        doc.layers.push(model.materialLayer(asset.id,template.width,template.height,id));
        selected = id;
      },'已添加「' + asset.name + '」',{kind:'layer-add',page:activeEntry.id,layer:id});
      layerList.querySelector('[aria-current="true"]')?.scrollIntoView({block:'nearest',inline:'nearest'});
    }
    browse.close();
  }

  function addBlankLayer(kind, image, dropPoint) {
    if (doc.layers.length >= 500) return report('当前页已达到图层数量上限');
    const id = newLayerId(kind);
    const template = currentTemplate();
    const layer = model.blankLayer(kind, template.width, template.height, id);
    if (image) layer.asset = image;
    if (dropPoint) {
      layer.x = geometry.limit(dropPoint.x-layer.w/2,-template.width,template.width-layer.w);
      layer.y = geometry.limit(dropPoint.y-layer.h/2,-template.height,template.height-layer.h);
    }
    commit(() => {
      doc.layers.push(layer);
      selected = id;
      activeSlot = null;
      cropMode = false;
    },kind === 'photo' ? '已添加照片' : '已添加文字',{kind:'layer-add',page:activeEntry.id,layer:id});
  }

  function deletePage() {
    if (pages.length < 2 || !confirm('删除这一页手账？')) return;
    const entry = activeEntry;
    const index = pages.indexOf(entry);
    const remove = () => {
      pages.splice(index,1);
      activate(pages[Math.max(0,index-1)]);
    };
    if (!collaboration) {
      remove();
      queueDraft('已删除本页');
      return;
    }
    const op = {kind:'page',page:entry.id,after:pages[index-1]?.id,first:index === 0,value:null};
    void runShared(op, hold => {
      if (activeEntry !== entry || pages.length < 2) return;
      collaboration.enqueue(op,hold);
      recordShared(op,entry.document);
      remove();
    }).catch(error => report(error.message));
  }

  function matchesQuery(parts) {
    return parts.join(' ').toLocaleLowerCase().includes(searchFilter.trim().toLocaleLowerCase());
  }

  function templateTiles() {
    const previewObserver = new IntersectionObserver(entries => {
      for (const {target,isIntersecting} of entries) {
        if (!isIntersecting || !target.isConnected) continue;
        const preview=target.firstElementChild;
        const template=model.templates.get(preview.dataset.templatePreview);
        if (!template) continue;
        paint(preview,model.createPreview(template.id));
        galleryObserver?.observe(target);
        previewObserver.unobserve(target);
      }
    },{root:$('browse-content'),rootMargin:'220px 0px'});
    galleryPreviewObserver=previewObserver;
    const grid = element('div','template-grid');
    for (const template of catalog.templates) {
      if (styleFilter && !template.styles.includes(styleFilter)) continue;
      if (!matchesQuery([template.name,template.description,...template.styles])) continue;
      const tile = element('article','template-tile');
      tile.dataset.template = template.id;
      const cover = element('button','gallery-cover');
      cover.type='button';
      cover.setAttribute('aria-label','放大预览 · '+template.name);
      cover.addEventListener('click',()=>showTemplateDetail(template));
      const composition = element('div','page gallery-page');
      composition.dataset.templatePreview=template.id;
      composition.style.width=template.width+'px';
      composition.style.height=template.height+'px';
      cover.append(composition);
      previewObserver.observe(cover);
      const info = element('div','tile-meta');
      const heading=element('div','tile-heading');
      heading.append(element('h3','',template.name),element('small','',template.styles[0]));
      const apply = button('使用模板',() => useTemplate(template),'primary');
      apply.setAttribute('aria-label','使用模板 · ' + template.name);
      info.append(heading,apply);
      tile.append(cover,info);
      grid.append(tile);
    }
    return grid.children.length?grid:element('p','browse-empty','没有匹配的模板');
  }

  function showTemplateDetail(template) {
    galleryObserver?.disconnect();
    galleryPreviewObserver?.disconnect();
    galleryPreviewObserver=null;
    const detail=element('div','template-detail');
    detail.dataset.template=template.id;
    const cover=element('div','gallery-cover');
    const composed=element('div','page gallery-page');
    paint(composed,model.createPreview(template.id));
    cover.append(composed);
    galleryObserver.observe(cover);
    const info=element('div','detail-copy');
    const apply=button('使用模板',()=>useTemplate(template),'primary');
    apply.setAttribute('aria-label','使用模板 · '+template.name);
    info.append(button('返回模板列表',()=>showTiles()),element('h3','',template.name),
      element('p','',template.description),element('p','detail-tags',template.styles.join(' · ')),apply);
    detail.append(cover,info);
    $('browse-content').replaceChildren(detail);
    $('browse-content').scrollTop=0;
    info.querySelector('button').focus();
  }

  function option(id,name) {
    const item=element('option','',name);
    item.value=id;
    return item;
  }

  function filters() {
    const strip=$('asset-filters');
    const isAssets=browseMode==='assets';
    const top=element('div','filter-top');
    const search=element('input','collection-search');
    search.type='search';
    search.placeholder=isAssets?'搜索素材名称、风格':'搜索模板名称、风格';
    search.setAttribute('aria-label',isAssets?'搜索素材':'搜索模板');
    search.value=searchFilter;
    search.addEventListener('input',()=>{
      searchFilter=search.value;
      assetLimit=40;
      clearTimeout(browseSearchTimer);
      browseSearchTimer=setTimeout(showTiles,110);
    });
    const styles=element('select','collection-select');
    styles.setAttribute('aria-label','素材风格');
    styles.append(option('','全部风格'));
    const availableStyles = isAssets ? catalog.styles : new Set(catalog.templates.flatMap(template=>template.styles));
    for(const style of availableStyles)styles.append(option(style,style));
    styles.value=styleFilter;
    styles.addEventListener('change',()=>{styleFilter=styles.value;assetLimit=40;showTiles();});
    top.append(search,styles);
    if (isAssets) {
      const sources=element('select','collection-select');
      sources.setAttribute('aria-label','素材来源');
      sources.append(option('','全部来源'));
      for (const name of new Set(Object.values(catalog.assets).map(asset=>asset.collection).filter(Boolean))) {
        sources.append(option('collection:' + name,name));
      }
      for(const template of catalog.templates)sources.append(option(template.id,template.name));
      sources.value=sourceFilter;
      sources.addEventListener('change',()=>{sourceFilter=sources.value;assetLimit=40;showTiles();});
      top.append(sources);
    }
    const count=element('span','asset-count');
    count.id='asset-count';
    top.append(count);
    const categories=element('div','category-tabs');
    categories.setAttribute('aria-label','素材分类');
    if(isAssets) {
      for(const [id,name] of [['','全部'],...Object.entries(catalog.categories)]) {
        const choice=element('button','filter-chip',name);
        choice.type='button';
        choice.dataset.category=id;
        choice.setAttribute('aria-pressed',String(id===categoryFilter));
        choice.addEventListener('click',()=>{
          categoryFilter=id;
          assetLimit=40;
          for(const child of categories.children)child.setAttribute('aria-pressed',String(child.dataset.category===id));
          showTiles();
        });
        categories.append(choice);
      }
    }
    strip.replaceChildren(top,...(isAssets?[categories]:[]));
  }

  function assetPreview(asset) {
    const box = element('div','material-art');
    if (asset.type === 'background') {
      box.append(backgroundNode(model.backgroundFor(asset.id,false)));
      return box;
    }
    const node=layerNode(model.instantiateLayer({id:'tile-'+asset.id,assetId:asset.id,type:asset.type,
      name:asset.name,x:0,y:0,w:asset.w,h:asset.h,angle:0}));
    if (asset.type==='photo') {
      for(const img of node.querySelectorAll('.photo-image'))img.style.background='#aab3c345';
      for(const placeholder of node.querySelectorAll('.photo-placeholder'))placeholder.remove();
    }
    const wrapper = element('div','material-swatch');
    const factor = Math.min(150 / asset.w,104 / asset.h,1.38);
    wrapper.style.width = asset.w * factor + 'px';
    wrapper.style.height = asset.h * factor + 'px';
    wrapper.style.setProperty('--default-paper','url("' + assetUrl('paper') + '")');
    node.style.transformOrigin = 'top left';
    node.style.transform = 'scale(' + factor + ')';
    wrapper.append(node);
    box.append(wrapper);
    return box;
  }

  function materialTiles() {
    const rank=asset=>asset.collection==='冬日手绘'?(asset.credit?-1:-2):asset.collection==='本批精选'?0:asset.collection==='小尺寸装饰'?2:1;
    const matches=Object.values(catalog.assets).filter(asset =>
      (!categoryFilter || asset.category === categoryFilter) &&
      (!sourceFilter || sourceFilter === 'collection:' + asset.collection || asset.templates.includes(sourceFilter)) &&
      (!styleFilter || asset.styles.includes(styleFilter)) &&
      matchesQuery([asset.name,asset.id,...asset.styles])).sort((a,b)=>rank(a)-rank(b));
    $('asset-count').textContent=matches.length+' 件';
    if(!matches.length)return element('p','browse-empty','没有匹配的素材');
    const wrapper=element('div','material-results');
    const grid=element('div','material-grid');
    for (const asset of matches.slice(0,assetLimit)) {
      const tile=element('button','material-tile');
      tile.type='button';
      tile.dataset.asset=asset.id;
      tile.dataset.tone=asset.styles.includes('复古数码')?'digital':asset.styles.includes('自然标本')?'specimen':asset.styles.includes('韩系童趣')?'playful':'paper';
      tile.title=asset.type==='background'?'设为背景':'添加到当前页';
      tile.setAttribute('aria-label',tile.title+' · '+asset.name);
      const label=element('span','material-label');
      const type=asset.credit ? asset.credit + ' · 原图拆分'
        : asset.type==='photo' ? asset.props.frame.slots.length+' 个照片位'
        : asset.collection==='冬日手绘' ? asset.styles.at(-1) : asset.styles[0];
      label.append(element('strong','',asset.name),element('small','',type));
      tile.append(assetPreview(asset),label);
      tile.addEventListener('click',()=>addMaterial(asset));
      grid.append(tile);
    }
    wrapper.append(grid);
    if(matches.length>assetLimit)wrapper.append(button('显示更多素材',()=>{
      const scroll=$('browse-content').scrollTop;
      assetLimit+=40;
      showTiles();
      $('browse-content').scrollTop=scroll;
    },'show-more'));
    return wrapper;
  }

  function showTiles() {
    clearTimeout(browseSearchTimer);
    browseSearchTimer=0;
    galleryPreviewObserver?.disconnect();
    galleryPreviewObserver=null;
    if(browseMode==='templates') {
      galleryObserver?.disconnect();
      const content=templateTiles();
      $('asset-count').textContent=content.querySelectorAll('.template-tile').length+' 套';
      $('browse-content').replaceChildren(content);
    } else {
      $('browse-content').replaceChildren(materialTiles());
    }
    $('browse-content').scrollTop=0;
  }

  function openBrowser(mode) {
    replacingTemplate = mode === 'replace-template';
    if (replacingTemplate) mode = 'templates';
    if(mode!==browseMode) {
      searchFilter='';
      styleFilter='';
    }
    browseMode=mode;
    if (galleryObserver) galleryObserver.disconnect();
    galleryObserver = new ResizeObserver(entries => {
      for (const {target,contentRect} of entries) {
        const view = target.firstElementChild;
        const type = model.templates.get(target.closest('[data-template]').dataset.template);
        view.style.transform = 'scale(' + contentRect.width / type.width + ')';
      }
    });
    $('browse-title').textContent = mode==='templates' ? '模板库' : '素材库';
    $('browse-note').textContent = mode==='templates' ? '预览含示例照片，套用后相框留空。' : '选中素材即可把它放到手账页上。';
    setMobilePanel(null);
    $('asset-filters').hidden=false;
    filters();
    showTiles();
    if (!browse.open) browse.showModal();
  }

  function setMobilePanel(panel) {
    if (!matchMedia('(max-width: 760px)').matches) return;
    if (panel)document.body.dataset.panel=panel;
    else delete document.body.dataset.panel;
    $('mobile-layers').setAttribute('aria-expanded',String(panel==='layers'));
    $('mobile-adjust').setAttribute('aria-expanded',String(panel==='adjust'));
  }

  function togglePanel(panel) {
    setMobilePanel(document.body.dataset.panel===panel?null:panel);
  }

  $('page-picker').addEventListener('change',(event) => {
    switchPage(pages.find(item => item.id === event.target.value));
  });
  $('spread-view').addEventListener('click',() => {
    spread = !spread;
    zoomMode = 'fit';
    renderSpread();
    sizePage();
  });
  $('prev-page').addEventListener('click',() => {
    const index = pages.indexOf(activeEntry);
    switchPage(pages[spread ? index - index % 2 - 2 : index - 1]);
  });
  $('next-page').addEventListener('click',() => {
    const index = pages.indexOf(activeEntry);
    switchPage(pages[spread ? index - index % 2 + 2 : index + 1]);
  });
  $('edit-facing').addEventListener('click',() => {
    if (facingEntry) return switchPage(facingEntry);
    addPage(model.createPage('blank-paper'),'已新建右页',true);
  });
  $('open-templates').addEventListener('click',() => openBrowser('templates'));
  $('replace-page-template').addEventListener('click',() => openBrowser('replace-template'));
  $('delete-page').addEventListener('click',deletePage);
  $('add-text-layer').addEventListener('click',() => addBlankLayer('text'));
  $('add-photo-layer').addEventListener('click',() => {
    pendingImage = {add:true,model:doc,page:activeEntry.id};
    imageFile.value = '';
    imageFile.click();
  });
  $('coauthor-open').addEventListener('click',coauthorDialog);
  $('coauthor-recovery').addEventListener('click',() => {
    const backup = collaboration.pending.filter(entry => entry.conflict);
    downloadJson({format:'journal-unsynced-changes',journalId,operations:backup.map(entry => entry.op)}, '本机未同步修改.json');
    report('已导出未同步的修改');
    if (confirm('已导出未同步的修改。清除本机待处理记录？')) void collaboration.clearConflicts();
  });
  $('open-assets').addEventListener('click',() => openBrowser('assets'));
  $('mobile-templates').addEventListener('click',() => openBrowser('templates'));
  $('mobile-assets').addEventListener('click',() => openBrowser('assets'));
  $('mobile-layers').addEventListener('click',() => togglePanel('layers'));
  $('mobile-adjust').addEventListener('click',() => togglePanel('adjust'));
  $('snap-enabled').addEventListener('input',event=>{snapEnabled=event.target.checked;});
  $('crop-finish').addEventListener('click',toggleCrop);
  document.querySelectorAll('[data-close-drawer]').forEach(btn=>btn.addEventListener('click',()=>setMobilePanel(null)));
  $('close-browse').addEventListener('click',() => browse.close());
  browse.addEventListener('close',() => {
    if (browse.open) return;
    galleryObserver?.disconnect();
    galleryObserver = null;
    galleryPreviewObserver?.disconnect();
    galleryPreviewObserver=null;
    clearTimeout(browseSearchTimer);
    browseSearchTimer=0;
  });
  $('undo').addEventListener('click',() => restoreHistory(undo,redo));
  $('redo').addEventListener('click',() => restoreHistory(redo,undo));
  $('minus').addEventListener('click',() => { zoomMode = Math.max(.08,scale / 1.22); sizePage(); });
  $('plus').addEventListener('click',() => { zoomMode = Math.min(2,scale * 1.22); sizePage(); });
  $('fit').addEventListener('click',() => { zoomMode = 'fit'; sizePage(); });
  $('atlas-return').addEventListener('click',async event => {
    if (!canSave || (!draftDirty && !pendingDraft) || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    const destination = event.currentTarget.href;
    if (await flushDraft()) location.assign(destination);
  });
  $('save-travel-journal')?.addEventListener('click', async () => {
    if (!canSave) return;
    draftDirty = true;
    if (await flushDraft()) report('手账已保存，地图足迹已更新');
  });
  $('rename-travel-place')?.addEventListener('click', () => {
    const field = $('travel-place-name');
    $('travel-place-name-form').hidden = false;
    field.value = notebook.placeName;
    field.focus();
    field.select();
  });
  $('cancel-travel-place-name')?.addEventListener('click', () => {
    $('travel-place-name-form').hidden = true;
    $('rename-travel-place').focus();
  });
  $('travel-place-name-form')?.addEventListener('submit', event => {
    event.preventDefault();
    const name = $('travel-place-name').value.trim();
    if (!name) return;
    if (collaboration) {
      const op = {kind:'place',value:name};
      void runShared(op, hold => collaboration.enqueue(op,hold)).catch(error => report(error.message));
    } else {
      notebook = {...notebook, placeName:name, location:{...notebook.location,name}};
      showTravelContext(notebook);
    }
    $('travel-place-name-form').hidden = true;
    $('rename-travel-place').focus();
    queueDraft();
  });
  window.addEventListener('pagehide', () => {
    if (drag?.moved && collaboration) endInteraction({pointerId:drag.points.keys().next().value});
    void flushDraft();
  });
  $('import').addEventListener('click',() => { projectFile.value = ''; projectFile.click(); });
  projectFile.addEventListener('change',async () => {
    const [file] = projectFile.files;
    if (!file) return;
    try {
      if (file.size > maxProjectBytes) throw new Error('工程文件超过 100 MB');
      const project = openProject(JSON.parse(await file.text()));
      commit(() => restoreNotebook(project),'已打开工程',{kind:'notebook'});
    } catch (error) {
      report(error instanceof SyntaxError ? '无法读取工程文件' : error.message);
    }
  });
  function downloadJson(data, name) {
    const blob = new Blob([JSON.stringify(data,null,2)],{type:'application/json'});
    const link = element('a');
    link.href = URL.createObjectURL(blob);
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href),1000);
  }
  $('export').addEventListener('click',() => {
    const fileName = (notebook?.title ?? '手账本').replace(/[<>:"/\\|?*]/g,'-');
    downloadJson(notebookSnapshot(),fileName + '.journal.json');
    report('工程文件已导出');
  });

  document.addEventListener('keydown',(event) => {
    if (browse.open || event.target.closest('input,textarea,select,[contenteditable]')) return;
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'z') {
      event.preventDefault();
      if (event.shiftKey) restoreHistory(redo,undo);
      else restoreHistory(undo,redo);
    }
    if (event.key === 'Delete' && getLayer(selected)) {
      event.preventDefault();
      deleteSelected();
    }
    if (event.key === 'Escape') {
      if(drag)endInteraction({pointerId:drag.points.keys().next().value},true);
      else if(cropMode)toggleCrop();
      else if(document.body.dataset.panel)setMobilePanel(null);
      else select(null);
    }
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'd' && getLayer(selected)) {
      event.preventDefault();
      duplicateLayer();
    }
  });

  renderAll();
  sizePage();
  new ResizeObserver(sizePage).observe(viewport);
  startDraft();
})();
