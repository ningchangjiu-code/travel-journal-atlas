(() => {
  'use strict';

  const databaseName = 'journal-studio-v2';
  const legacyId = 'draft';
  const stores = ['notebooks', 'documents'];
  let connection;
  let opening;

  function open() {
    if (connection) return Promise.resolve(connection);
    opening ??= new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, 2);
      request.onupgradeneeded = () => {
        const database = request.result;
        const documents = database.objectStoreNames.contains('documents')
          ? request.transaction.objectStore('documents') : database.createObjectStore('documents');
        const notebooks = database.createObjectStore('notebooks', {keyPath: 'id'});
        const legacy = documents.get(legacyId);
        legacy.onsuccess = () => {
          if (legacy.result) notebooks.add(legacyMetadata(pageCount(legacy.result)));
        };
      };
      request.onsuccess = () => {
        connection = request.result;
        connection.onversionchange = () => {
          request.result.close();
          connection = undefined;
        };
        resolve(connection);
      };
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('请关闭仍在使用旧版手账的浏览器标签页后重试'));
    }).finally(() => { opening = undefined; });
    return opening;
  }

  function transact(database, mode, visit) {
    const transaction = database.transaction(stores, mode);
    return new Promise((resolve, reject) => {
      let result;
      transaction.oncomplete = () => resolve(result?.());
      transaction.onabort = () => reject(transaction.error ?? new Error('手账保存已中断'));
      result = visit(transaction.objectStore('notebooks'), transaction.objectStore('documents'));
    });
  }

  function pageCount(snapshot) {
    return snapshot.pages?.length ?? 1;
  }

  function legacyMetadata(count, updatedAt = null) {
    return {id: legacyId, title: '手账工坊草稿', placeId: null, placeName: '', date: '',
      createdAt: null, updatedAt, pageCount: count};
  }

  async function list() {
    const database = await open();
    return transact(database, 'readonly', notebooks => {
      const request = notebooks.getAll();
      return () => request.result.filter(book => !book.pendingLocation)
        .sort((a, b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
    });
  }

  async function get(id) {
    const database = await open();
    return transact(database, 'readonly', (notebooks, documents) => {
      const metadata = notebooks.get(id);
      const content = documents.get(id);
      return () => {
        if (!metadata.result) return null;
        const seed = content.result?.format === 'journal-seed' ? content.result : null;
        return {metadata: metadata.result, snapshot: seed ? null : content.result ?? null, seed};
      };
    });
  }

  function cleanText(value, maxLength) {
    return typeof value === 'string' ? value.trim().slice(0, maxLength) : '';
  }

  function photoSource(photo) {
    if (typeof photo !== 'string' || !photo) return null;
    if (/^data:image\/(?:jpeg|png|webp);base64,[a-zA-Z0-9+/=]+$/.test(photo)) return photo;
    try {
      const url = new URL(photo, document.baseURI);
      return ['http:', 'https:', 'file:'].includes(url.protocol) ? url.href : null;
    } catch {
      return null;
    }
  }

  async function create({placeId, placeName, title, date, story, photo, templateId, location, tripId} = {}) {
    const database = await open();
    const stamp = new Date().toISOString();
    const id = 'journal-' + Array.from(crypto.getRandomValues(new Uint8Array(12)), value => value.toString(16).padStart(2, '0')).join('');
    const name = cleanText(placeName, 100);
    const metadata = {id, placeId: cleanText(placeId, 160) || null, placeName: name,
      title: cleanText(title, 100) || (name ? name + '手账' : '未命名手账'), date: cleanText(date, 40),
      createdAt: stamp, updatedAt: stamp, pageCount: 0};
    if (location) {
      metadata.location = location;
      metadata.tripId = cleanText(tripId, 160) || null;
      metadata.pendingLocation = true;
    }
    const seed = {format: 'journal-seed', story: cleanText(story, 800), photo: photoSource(photo),
      templateId: cleanText(templateId, 96)};
    return transact(database, 'readwrite', (notebooks, documents) => {
      notebooks.add(metadata);
      documents.add(seed, id);
      return () => metadata;
    });
  }

  function save(id, snapshot, {initialize = false, placeName} = {}) {
    let changedPlace = false;
    const write = database => transact(database, 'readwrite', (notebooks, documents) => {
      const metadataRequest = notebooks.get(id);
      const contentRequest = initialize ? documents.get(id) : null;
      let result = snapshot;
      (contentRequest ?? metadataRequest).onsuccess = () => {
        const stamp = new Date().toISOString();
        const metadata = metadataRequest.result ?? (id === legacyId ? legacyMetadata(0, stamp) : null);
        if (!metadata || metadata.shared) {
          result = null;
          return;
        }
        if (initialize && contentRequest.result?.format !== 'journal-seed' && contentRequest.result) {
          result = contentRequest.result;
          return;
        }
        documents.put(snapshot, id);
        const next = {...metadata, updatedAt: stamp, pageCount: pageCount(snapshot)};
        const customName = cleanText(placeName, 100);
        if (customName && next.location && customName !== next.placeName) {
          next.location = {...next.location, name: customName};
          next.placeName = customName;
          changedPlace = true;
        }
        if (!initialize && next.pendingLocation) {
          delete next.pendingLocation;
          changedPlace = true;
        }
        notebooks.put(next);
      };
      return () => result;
    });
    return (connection ? write(connection) : open().then(write)).then(result => {
      if (changedPlace && typeof BroadcastChannel === 'function') {
        const channel = new BroadcastChannel('travel-journal-changes');
        channel.postMessage('saved');
        channel.close();
      }
      return result;
    });
  }

  async function markShared(id) {
    const database = await open();
    return transact(database, 'readwrite', (notebooks, documents) => {
      const request = notebooks.get(id);
      request.onsuccess = () => {
        if (!request.result) return;
        notebooks.put({...request.result,shared:true,pendingLocation:false});
        documents.delete(id);
      };
    });
  }

  window.JournalStore = Object.freeze({list, get, create, save, markShared, legacyId});
})();
