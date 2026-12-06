(() => {
  'use strict';

  const config = document.querySelector('meta[name="journal-collab-service"]')?.content;
  const origin = config === 'off' || !/^https?:$/.test(location.protocol) ? null : config || location.origin;
  const storageKey = 'journal-collab-account';
  const uuid = () => crypto.randomUUID();
  const connectDelay = 750;
  let database;
  let identity;
  let checking;
  let hasService;
  const mailboxWatchers = new Set();
  try { identity = JSON.parse(localStorage.getItem(storageKey)); } catch {}

  class ServiceError extends Error {
    constructor(status, data) {
      super(data?.error || '共同创作服务暂时不可用');
      this.status = status;
      this.code = data?.code;
    }
  }

  async function request(path, {body, client, stream, signal, keepalive} = {}) {
    if (!origin) throw new Error('共同创作服务尚未启用');
    const headers = {};
    if (identity?.session) headers.Authorization = 'Bearer ' + identity.session;
    if (client) headers['X-Journal-Client'] = client;
    if (body !== undefined) headers['Content-Type'] = 'application/json';
    const sendsProject = path === 'share' || path.endsWith('/change');
    signal ??= AbortSignal.timeout(sendsProject ? 45_000 : 8_000);
    const response = await fetch(origin + '/api/collab/' + path, {
      method: body === undefined ? 'GET' : 'POST', headers, signal, keepalive,
      body: body === undefined ? undefined : JSON.stringify(body), credentials: 'omit'
    });
    if (!response.ok) throw new ServiceError(response.status, await response.json().catch(() => null));
    return stream ? response.body : response.json();
  }

  function setIdentity(next) {
    identity = next;
    checking = null;
    for (const watcher of mailboxWatchers) watcher.reconnect();
    try {
      if (next) localStorage.setItem(storageKey, JSON.stringify(next));
      else localStorage.removeItem(storageKey);
    } catch {}
    window.dispatchEvent(new Event('journal-account'));
  }

  async function available() {
    if (!origin) return false;
    if (hasService) return true;
    try { return hasService = Boolean((await request('config', {signal: AbortSignal.timeout(5000)})).enabled); }
    catch { return false; }
  }

  async function user() {
    const session = identity?.session;
    if (!session) return null;
    if (!checking) {
      const pending = request('me', {signal: AbortSignal.timeout(5000)}).then(account => {
        return identity?.session === session ? account : null;
      }, error => {
        if (error.status === 401) {
          if (identity?.session === session) setIdentity(null);
          return null;
        }
        throw error;
      }).finally(() => {
        if (checking === pending) checking = null;
      });
      checking = pending;
    }
    return checking;
  }

  async function account(mode, body = {}) {
    if (mode === 'logout') {
      await request('logout', {body});
      setIdentity(null);
      return;
    }
    const next = await request(mode, {body});
    setIdentity(next);
    return next.user;
  }

  function watchMailbox(callback) {
    const watcher = {controller:null, retry:null, closed:false, reconnect:null};
    async function connect() {
      if (watcher.closed || !identity?.session || !origin) return;
      const controller = watcher.controller = new AbortController();
      try {
        const response = await fetch(origin + '/api/collab/mailbox/events', {
          headers:{Authorization:'Bearer ' + identity.session}, credentials:'omit', signal:controller.signal
        });
        if (!response.ok || !response.body) throw new ServiceError(response.status, await response.json().catch(() => null));
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        while (!watcher.closed && watcher.controller === controller) {
          const {done, value} = await reader.read();
          if (done) break;
          buffer += decoder.decode(value, {stream:true});
          let boundary;
          while ((boundary = buffer.indexOf('\n\n')) >= 0) {
            const line = buffer.slice(0,boundary);
            buffer = buffer.slice(boundary + 2);
            if (line.startsWith('data: ')) callback(JSON.parse(line.slice(6)));
          }
        }
      } catch (error) {
        if (!watcher.closed && error.status !== 401) console.warn('Mailbox connection:',error.message);
      } finally {
        if (watcher.controller === controller) watcher.controller = null;
        if (!watcher.closed && identity?.session) watcher.retry = setTimeout(connect,connectDelay);
      }
    }
    watcher.reconnect = () => {
      clearTimeout(watcher.retry);
      watcher.controller?.abort();
      watcher.controller = null;
      if (!watcher.closed && identity?.session) void connect();
    };
    mailboxWatchers.add(watcher);
    watcher.reconnect();
    return () => {
      watcher.closed = true;
      clearTimeout(watcher.retry);
      watcher.controller?.abort();
      mailboxWatchers.delete(watcher);
    };
  }

  function outbox() {
    database ??= new Promise((resolve, reject) => {
      const open = indexedDB.open('journal-collab-outbox', 1);
      open.onupgradeneeded = () => {
        const store = open.result.createObjectStore('operations', {keyPath: ['owner', 'book', 'id']});
        store.createIndex('notebook', ['owner', 'book']);
      };
      open.onsuccess = () => resolve(open.result);
      open.onerror = () => reject(open.error);
    });
    return database;
  }

  async function store(mode, operation) {
    const db = await outbox();
    return new Promise((resolve, reject) => {
      const tx = db.transaction('operations', mode, mode === 'readwrite' ? {durability: 'strict'} : undefined);
      const result = operation(tx.objectStore('operations'));
      tx.oncomplete = () => resolve(result?.result);
      tx.onabort = () => reject(tx.error);
    });
  }

  class Notebook {
    constructor(book, account, update) {
      this.book = book;
      this.account = account;
      this.update = update;
      this.client = uuid();
      this.base = null;
      this.versions = {};
      this.pending = [];
      this.saving = new Set();
      this.awaiting = new Map();
      this.holds = new Map();
      this.live = false;
      this.closed = false;
      this.peers = [];
      this.locks = [];
      this.lastSaved = 0;
      this.seen = new Map();
      this.waiters = new Set();
      this.sequence = 0;
      this.draining = false;
      this.interruption = '';
    }

    call(action, body, options) {
      return request('books/' + this.book + '/' + action, {body, client: this.client, ...options});
    }

    async open() {
      this.pending = await store('readonly', db => db.index('notebook').getAll([this.account.id, this.book]));
      this.pending.sort((a,b) => a.order - b.order);
      for (const entry of this.pending) entry.draft = false;
      this.sequence = Math.max(Date.now() * 100, this.pending.at(-1)?.order || 0);
      this.timer = setInterval(() => {
        if (this.live && Date.now() - this.lastEvent > 16_000) return this.disconnected();
        if (this.live) void this.call('heartbeat', {proofs: [...this.holds.values()].map(hold => hold.proof)})
          .catch(error => this.disconnected(error));
      }, 4500);
      window.addEventListener('offline', this.offline = () => this.disconnected());
      window.addEventListener('online', this.online = () => {
        clearTimeout(this.retry);
        if (!this.live && !this.controller) void this.stream();
      });
      window.addEventListener('pagehide', this.hide = () => {
        if (this.live) void this.call('bye', {}, {keepalive:true}).catch(() => {});
      });
      window.addEventListener('pageshow', this.show = event => {
        if (event.persisted) this.disconnected();
      });
      void this.stream();
    }

    async stream() {
      if (this.closed || this.controller) return;
      const controller = this.controller = new AbortController();
      const connectionTimeout = setTimeout(() => controller.abort(), 8000);
      try {
        const body = await this.call('events', undefined, {stream:true, signal:controller.signal});
        const reader = body.getReader();
        const decoder = new TextDecoder();
        let buffer = '';
        for (;;) {
          const {done, value} = await reader.read();
          if (done || this.closed) break;
          this.lastEvent = Date.now();
          buffer += decoder.decode(value, {stream:true});
          let boundary;
          while ((boundary = buffer.indexOf('\n\n')) >= 0) {
            const line = buffer.slice(0, boundary);
            buffer = buffer.slice(boundary + 2);
            if (line.startsWith('data: ')) {
              this.receive(JSON.parse(line.slice(6)));
              if (this.live) clearTimeout(connectionTimeout);
            }
          }
        }
      } catch (error) {
        if ([401,404].includes(error.status)) this.accessLost(error.message);
      } finally {
        clearTimeout(connectionTimeout);
        this.controller = null;
        this.disconnected();
        if (!this.closed) this.retry = setTimeout(() => this.stream(), connectDelay);
      }
    }

    disconnected(error) {
      if (error?.status === 401 || error?.status === 404) return this.accessLost(error.message);
      this.controller?.abort();
      if (!this.live) return;
      this.live = false;
      this.peers = [];
      this.locks = [];
      this.update({type:'offline'});
      this.wake();
    }

    accessLost(message = '当前账户已退出这篇共创手账') {
      this.close();
      this.update({type:'access', message});
    }

    close() {
      this.closed = true;
      this.live = false;
      this.controller?.abort();
      clearTimeout(this.retry);
      clearTimeout(this.replayTimer);
      clearInterval(this.timer);
      window.removeEventListener('offline', this.offline);
      window.removeEventListener('online', this.online);
      window.removeEventListener('pagehide', this.hide);
      window.removeEventListener('pageshow', this.show);
      this.wake();
    }

    receive(message) {
      if (message.type === 'access') return this.accessLost();
      if (message.type === 'snapshot') {
        this.base = message.snapshot;
        this.metadata = message.metadata;
        this.versions = message.versions;
        this.revision = message.revision;
        this.live = true;
        if (this.selection) this.select(...this.selection);
        void this.drain();
      } else if (message.type === 'change') {
        if (message.revision !== this.revision + 1) return this.disconnected();
        this.base = JournalOperations.apply(this.base, message.op);
        this.metadata = {...this.metadata,...message.metadata};
        this.revision = message.revision;
        Object.assign(this.versions, message.versions);
        if (this.pending.some(entry => entry.id === message.op.id)) {
          this.saving.add(message.op.id);
        }
      } else if (message.type === 'presence') {
        this.peers = message.peers;
        this.locks = message.locks;
        for (const peer of this.peers) this.markSeen(peer.id, peer.seen);
      } else if (message.type === 'receipt') this.markSeen(message.user, message.revision);
      else if (message.type === 'membership') {
        const partner = message.members.find(member => member.id !== this.account.id) ?? null;
        this.metadata = {...this.metadata, guest:message.guest, partner};
      }
      for (const [id, item] of this.awaiting) if (item.revision <= this.revision) this.awaiting.delete(id);
      this.update(message);
      this.wake();
      if (message.type === 'change' || message.type === 'snapshot') {
        void this.call('receipt', {revision: this.revision}).catch(() => {});
      }
    }

    markSeen(user, revision) {
      this.seen.set(user, Math.max(this.seen.get(user) ?? 0, revision));
    }

    view(pageId) {
      const optimistic = [...this.awaiting.values()].map(({entry}) => entry).concat(this.pending)
        .filter(entry => !entry.conflict && !this.saving.has(entry.id));
      const scoped = pageId && !optimistic.some(({op}) => op.kind === 'notebook');
      // A scoped caller only consumes the requested page. Other pages are never mutated here.
      let result = scoped ? {...this.base, pages:this.base.pages.map(page =>
        page.id === pageId ? structuredClone(page) : page)} : structuredClone(this.base);
      for (const entry of optimistic) {
        if (scoped && entry.op.page !== pageId) continue;
        try { result = JournalOperations.apply(result, entry.op); } catch {}
      }
      return result;
    }

    status() {
      if (this.interruption) return this.interruption;
      if (this.pending.some(entry => !entry.local)) return '正在暂存修改…';
      if (this.pending.some(entry => entry.conflict)) return '有修改待处理 · 已保留在本机';
      if (this.live && this.pending.length && this.pending.every(entry => entry.draft)) return '编辑中 · 已暂存到本机';
      if (this.pending.length) return this.live ? '本机已暂存 · 正在同步' : '离线 · 修改已暂存';
      if (!this.live) return this.base ? '离线 · 上次内容已保存' : '正在连接…';
      if (!this.lastSaved) return '已连接 · 内容已保存';
      return [...this.seen].some(([id, revision]) => id !== this.account.id && revision >= this.lastSaved)
        ? '已保存 · 对方已收到' : '已保存 · 等待对方接收';
    }

    select(page, layer) {
      this.selection = [page,layer];
      if (this.live) void this.call('selection', {page,layer}).catch(() => {});
    }

    wake() {
      for (const resolve of this.waiters) resolve();
      this.waiters.clear();
    }

    async acquireFor(op) {
      const key = JournalOperations.scope(op);
      const keys = Object.keys(JournalOperations.versionsFor(op, this.versions));
      const affectsEdit = entry => !entry.conflict && !entry.draft && keys.some(target => entry.sources[target]);
      const finishing = () => [...this.holds.values()].some(hold => (hold.done || hold.releasing)
        && JournalOperations.overlaps(key, hold.key));
      while (this.live && (finishing() ||
        this.pending.some(affectsEdit) || [...this.awaiting.values()].some(({entry}) => affectsEdit(entry)))) {
        await new Promise(resolve => this.waiters.add(resolve));
      }
      const version = JournalOperations.versionsFor(op, this.versions);
      const hold = await this.acquire(key);
      const lockedVersion = JournalOperations.versionsFor(op, hold.versions);
      if (keys.some(target => lockedVersion[target] !== version[target])) {
        void this.release(hold);
        throw new Error('这里刚刚有了新修改，请再试一次');
      }
      return hold;
    }

    async acquire(key, {retry = false, proof} = {}) {
      if (!this.live) throw new Error('连接恢复后即可继续编辑');
      if (!retry && this.holds.has(key)) throw new Error('正在完成这处编辑，请稍等');
      const result = await this.call('lock', {key, proof});
      const current = this.holds.get(key);
      const hold = retry && current && current.proof === proof ? current : {key};
      hold.proof = result.proof;
      hold.versions = result.versions;
      this.holds.set(key, hold);
      return hold;
    }

    async release(hold) {
      if (!hold || this.holds.get(hold.key) !== hold) return;
      if (this.pending.some(entry => !entry.conflict && entry.proof === hold.proof)) {
        hold.done = true;
        return;
      }
      if (hold.releasing) return;
      hold.releasing = true;
      if (this.live) await this.call('release', {key:hold.key, proof:hold.proof}).catch(() => {});
      if (this.holds.get(hold.key) === hold) this.holds.delete(hold.key);
      this.wake();
    }

    preview(hold, values) {
      if (!hold || !this.live || Date.now() < (hold.previewAt ?? 0)) return;
      hold.previewAt = Date.now() + 60;
      void this.call('preview', {key:hold.key, proof:hold.proof, values}).catch(() => {});
    }

    enqueue(operation, hold, draft = false) {
      const id = uuid();
      const op = {...structuredClone(operation), id};
      const sources = Object.fromEntries(JournalOperations.affected(op).map(key => [key, true]));
      const expected = JournalOperations.versionsFor(op, hold?.versions ?? this.versions);
      const depends = {};
      for (const key of Object.keys(expected)) {
        const previous = this.pending.findLast(entry => !entry.conflict && entry.sources[key]);
        if (previous) depends[key] = previous.id;
      }
      const entry = {id, owner:this.account.id, book:this.book, order:++this.sequence, op, expected,
        depends, sources, proof:hold?.proof, local:false, draft};
      this.pending.push(entry);
      this.persist(entry);
      return entry;
    }

    persist(entry) {
      this.update({type:'staging'});
      const data = structuredClone({...this.durable(entry), local:true});
      entry.staged = store('readwrite', db => db.put(data)).then(() => {
        entry.local = true;
        this.update({type:'staged'});
        return true;
      }, () => {
        entry.local = false;
        this.interruption = '本机暂存失败 · 请导出工程备份';
        this.update({type:'staged'});
        return true;
      });
      void this.drain();
    }

    stageGesture(operation, hold, entry) {
      if (!entry) return this.enqueue(operation, hold, true);
      entry.op.value = structuredClone(operation.value);
      this.persist(entry);
      return entry;
    }

    finishGesture(entry, value, cancelled) {
      if (cancelled) {
        this.pending = this.pending.filter(item => item !== entry);
        void store('readwrite', db => db.delete([entry.owner, entry.book, entry.id])).catch(() => {
          this.interruption = '无法清除本机暂存的修改';
          this.update({type:'staged'});
        });
        this.update({type:'staged'});
      } else {
        entry.draft = false;
        entry.op.value = structuredClone(value);
        this.persist(entry);
      }
    }

    durable({staged, ...entry}) { return entry; }

    async drain() {
      if (this.draining || !this.live) return;
      this.draining = true;
      try {
        while (this.live) {
          const entry = this.pending.find(item => !item.conflict && !item.draft);
          if (!entry) break;
          await entry.staged;
          if (!this.live) break;
          let result;
          let conflict;
          try {
            const send = () => this.call('change', {op:entry.op, expected:entry.expected, proof:entry.proof});
            try { result = await send(); }
            catch (error) {
              if (error.code !== 'lease') throw error;
              const hold = await this.acquire(JournalOperations.scope(entry.op), {retry:true, proof:entry.proof});
              const old = entry.proof;
              for (const operation of this.pending) if (operation.proof === old) operation.proof = hold.proof;
              if (!hold.inUse) hold.done = true;
              result = await send();
            }
          } catch (error) {
            if (!error.status || error.status >= 500 || error.code === 'connection' || error.code === 'lease') {
              this.disconnected(error);
              break;
            }
            if ([401,404].includes(error.status)) { this.accessLost(error.message); break; }
            if (error.code === 'locked' && this.locks.some(lock =>
              JournalOperations.overlaps(lock.key, JournalOperations.scope(entry.op)))) {
              clearTimeout(this.replayTimer);
              this.replayTimer = setTimeout(() => this.drain(), 800);
              break;
            }
            conflict = error.message;
          }
          await this.settle(entry, result?.revision, conflict);
        }
      } catch {
        this.interruption = '本机暂存遇到问题 · 请导出工程备份';
        this.update({type:'staged'});
      } finally {
        this.draining = false;
      }
    }

    async settle(entry, revision, conflict) {
      if (revision) {
        this.lastSaved = Math.max(this.lastSaved, revision);
        const hold = [...this.holds.values()].find(item => item.proof === entry.proof);
        if (hold) for (const key of Object.keys(entry.sources)) hold.versions[key] = revision;
        if (revision > this.revision) {
          // Commit responses may beat the event stream. Keep the optimistic value until that event or a snapshot.
          entry.confirmed = true;
        }
      }
      if (conflict) entry.conflict = conflict;
      const changed = [];
      const failed = new Set(conflict ? [entry.id] : []);
      for (const dependent of this.pending) {
        if (dependent === entry || dependent.conflict) continue;
        for (const [key, dependency] of Object.entries(dependent.depends)) {
          if (failed.has(dependency)) {
            dependent.conflict = conflict;
            failed.add(dependent.id);
          }
          if (dependency === entry.id && revision) dependent.expected[key] = revision;
          if (dependency === entry.id || failed.has(dependency)) {
            delete dependent.depends[key];
            if (!changed.includes(dependent)) changed.push(dependent);
          }
        }
      }
      await store('readwrite', db => {
        for (const item of changed) db.put(this.durable(item));
        if (conflict) db.put(this.durable(entry));
        else db.delete([entry.owner, entry.book, entry.id]);
      });
      if (!conflict) {
        this.pending = this.pending.filter(item => item !== entry);
        if (this.pending.every(item => item.local)) this.interruption = '';
        if (entry.confirmed && this.revision < revision) this.awaiting.set(entry.id, {entry, revision});
      }
      this.saving.delete(entry.id);
      for (const hold of this.holds.values()) if (hold.done) void this.release(hold);
      this.update({type:conflict ? 'conflict' : 'saved', op:entry.op, message:conflict});
      this.wake();
    }

    async clearConflicts() {
      await store('readwrite', db => {
        for (const entry of this.pending) if (entry.conflict) db.delete([entry.owner, entry.book, entry.id]);
      });
      this.pending = this.pending.filter(entry => !entry.conflict);
      this.update({type:'staged'});
    }
  }

  window.JournalCollab = Object.freeze({available, user, account, request, watchMailbox, Notebook, uuid,
    configured: Boolean(origin), signedIn: () => Boolean(identity?.session)});
})();
