'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const { isIP } = require('node:net');
const { createHash, randomBytes, scrypt, timingSafeEqual } = require('node:crypto');
const { promisify } = require('node:util');
const hashPassword = promisify(scrypt);
const token = () => randomBytes(32).toString('hex');
const digest = value => createHash('sha256').update(value).digest('hex');
const clean = (value, length) => typeof value === 'string' ? value.trim().slice(0, length) : '';
const loginName = value => clean(value, 254).toLowerCase();
const validLogin = /^[a-z0-9][a-z0-9._@+-]{2,79}$/;
const day = 86_400_000;
const leaseTime = 18_000;
const sessionTime = 14 * day;
const maxBody = 100 * 1024 * 1024;

class RequestError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    this.code = code;
  }
}
const reject = (status, message, code) => { throw new RequestError(status, message, code); };

async function readBody(request, limit) {
  if (request.headers['content-type']?.split(';')[0] !== 'application/json') reject(415, '需要 JSON 数据');
  const chunks = [];
  let bytes = 0;
  for await (const chunk of request) {
    bytes += chunk.length;
    if (bytes > limit) reject(413, limit === maxBody ? '手账工程超过 100 MB' : '请求内容太大');
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) ?? {}; }
  catch { return reject(400, '请求格式不正确'); }
}

function createCollaboration({ directory, editor, siteOrigin, trustLocalProxy }) {
  const operations = require(path.join(editor, 'journal-operations.js'));
  const {createJournalModel} = require(path.join(editor, 'models.js'));
  const {parseProject} = createJournalModel(require(path.join(editor, 'catalog.json')));
  fs.mkdirSync(directory, {recursive: true, mode: 0o700});
  const db = new DatabaseSync(path.join(directory, 'journals.sqlite'));
  db.exec(`
    PRAGMA journal_mode = WAL;
    PRAGMA synchronous = FULL;
    PRAGMA foreign_keys = ON;
    CREATE TABLE IF NOT EXISTS accounts (
      id TEXT PRIMARY KEY, login TEXT UNIQUE NOT NULL, name TEXT NOT NULL, salt TEXT NOT NULL, password TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES accounts, expires INTEGER NOT NULL);
    CREATE TABLE IF NOT EXISTS books (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL REFERENCES accounts, guest TEXT REFERENCES accounts,
      metadata TEXT NOT NULL, snapshot TEXT NOT NULL, versions TEXT NOT NULL DEFAULT '{}', rev INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS account_invites (
      hash TEXT PRIMARY KEY, book TEXT NOT NULL UNIQUE REFERENCES books,
      recipient TEXT NOT NULL REFERENCES accounts, expires INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS contacts (
      account TEXT NOT NULL REFERENCES accounts, contact TEXT NOT NULL REFERENCES accounts,
      created TEXT NOT NULL, PRIMARY KEY(account, contact), CHECK(account <> contact)
    );
    CREATE TABLE IF NOT EXISTS account_preferences (
      account TEXT PRIMARY KEY REFERENCES accounts,
      default_contact TEXT REFERENCES accounts
    );
    CREATE TABLE IF NOT EXISTS mailbox_invitations (
      id TEXT PRIMARY KEY, book TEXT NOT NULL REFERENCES books,
      inviter TEXT NOT NULL REFERENCES accounts, recipient TEXT NOT NULL REFERENCES accounts,
      state TEXT NOT NULL CHECK(state IN ('pending','accepted','declined','cancelled')),
      created TEXT NOT NULL, updated TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS mailbox_received ON mailbox_invitations(recipient, state, updated);
    CREATE INDEX IF NOT EXISTS mailbox_sent ON mailbox_invitations(inviter, state, updated);
    CREATE TABLE IF NOT EXISTS changes (
      book TEXT NOT NULL REFERENCES books, account TEXT NOT NULL REFERENCES accounts, id TEXT NOT NULL, rev INTEGER NOT NULL,
      PRIMARY KEY (book, account, id)
    );
  `);
  const query = new Map();
  function sql(statement) {
    if (!query.has(statement)) query.set(statement, db.prepare(statement));
    return query.get(statement);
  }
  function transaction(action) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = action();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  transaction(() => {
    const now = new Date().toISOString();
    for (const book of sql('SELECT owner, guest, metadata FROM books WHERE guest IS NOT NULL').all()) {
      const created = JSON.parse(book.metadata).createdAt || now;
      sql('INSERT OR IGNORE INTO contacts (account, contact, created) VALUES (?, ?, ?)').run(book.owner, book.guest, created);
      sql('INSERT OR IGNORE INTO contacts (account, contact, created) VALUES (?, ?, ?)').run(book.guest, book.owner, created);
      sql('INSERT OR IGNORE INTO account_preferences (account, default_contact) VALUES (?, ?)').run(book.owner, book.guest);
      sql('INSERT OR IGNORE INTO account_preferences (account, default_contact) VALUES (?, ?)').run(book.guest, book.owner);
    }
    for (const invite of sql('SELECT * FROM account_invites').all()) {
      const book = sql('SELECT owner, guest FROM books WHERE id = ?').get(invite.book);
      if (book && !book.guest && invite.expires > Date.now()) {
        const created = new Date().toISOString();
        sql("INSERT OR IGNORE INTO mailbox_invitations (id, book, inviter, recipient, state, created, updated) VALUES (?, ?, ?, ?, 'pending', ?, ?)")
          .run(randomBytes(16).toString('hex'),invite.book,book.owner,invite.recipient,created,created);
      }
    }
    db.exec('DROP TABLE IF EXISTS account_invites');
  });

  const rooms = new Map();
  const attempts = new Map();
  const accountStreams = new Map();
  const publicUser = account => ({id: account.id, name: account.name});
  const bookRow = id => sql('SELECT * FROM books WHERE id = ?').get(id);
  const meta = book => ({...JSON.parse(book.metadata), shared: true, owner: book.owner, guest: book.guest});
  const partner = (book, account) => sql('SELECT id, name FROM accounts WHERE id = ?')
    .get(book.owner === account.id ? book.guest : book.owner) ?? null;
  const snapshot = (book, account) => ({metadata: {...meta(book), partner:partner(book, account)}, snapshot: JSON.parse(book.snapshot),
    versions: JSON.parse(book.versions), revision: book.rev});
  function membership(book) {
    const members = sql('SELECT id, name FROM accounts WHERE id IN (?, ?)').all(book.owner, book.guest);
    broadcast(roomFor(book.id), {type:'membership', guest:book.guest, members});
  }
  const member = (book, account) => book?.owner === account.id || book?.guest === account.id;
  const event = (response, message) => {
    if (response.writableLength > maxBody) response.destroy();
    else response.write('data: ' + JSON.stringify(message) + '\n\n');
  };
  function roomFor(id) {
    if (!rooms.has(id)) rooms.set(id, {peers: new Map(), leases: new Map()});
    return rooms.get(id);
  }
  function releaseClient(room, client) {
    for (const [key, lease] of room.leases) {
      if (lease.client === client) room.leases.delete(key);
    }
  }
  function broadcast(room, message, exclude) {
    for (const [client, peer] of room.peers) {
      if (peer.response && client !== exclude) event(peer.response, message);
    }
  }
  function presence(room) {
    broadcast(room, {type: 'presence',
      peers: [...room.peers.values()].filter(peer => peer.response).map(peer => ({
        ...publicUser(peer.account), ...peer.selection, seen: peer.seen
      })),
      locks: [...room.leases.entries()].map(([key, hold]) => ({key, user: publicUser(hold.account), client: hold.client}))
    });
  }
  function expire(room) {
    const now = Date.now();
    let changed = false;
    for (const [key, lease] of room.leases) {
      if (lease.expires <= now) { room.leases.delete(key); changed = true; }
    }
    for (const [client, peer] of room.peers) {
      if (peer.expires <= now) {
        room.peers.delete(client);
        releaseClient(room, client);
        peer.response?.end();
        changed = true;
      }
    }
    if (changed) presence(room);
  }
  setInterval(() => {
    for (const [id, room] of rooms) {
      expire(room);
      for (const peer of room.peers.values()) peer.response?.write(': keepalive\n\n');
      if (!room.peers.size && !room.leases.size) rooms.delete(id);
    }
    for (const streams of accountStreams.values()) {
      for (const stream of streams) stream.response.write(': keepalive\n\n');
    }
    for (const [key, value] of attempts) if (value.until <= Date.now()) attempts.delete(key);
    sql('DELETE FROM sessions WHERE expires <= ?').run(Date.now());
  }, 5_000).unref();

  function authenticate(request) {
    const raw = /^Bearer ([a-f0-9]{64})$/.exec(request.headers.authorization || '')?.[1];
    if (!raw) reject(401, '请先登录共同创作账户');
    const account = sql(`SELECT a.id, a.name, s.hash FROM sessions s JOIN accounts a ON a.id = s.account
      WHERE s.hash = ? AND s.expires > ?`).get(digest(raw), Date.now());
    if (!account) reject(401, '登录已过期，请重新登录');
    return account;
  }

  function limitAttempts(key, maximum) {
    const now = Date.now();
    let attempt = attempts.get(key);
    if (!attempt || attempt.until <= now) {
      attempt = {count: 0, until: now + 60_000};
      attempts.set(key, attempt);
    }
    if (++attempt.count > maximum) reject(429, '尝试次数较多，请稍后再试');
  }

  async function signIn(mode, request, body) {
    const login = loginName(body.login);
    const name = clean(body.name, 24);
    const password = body.password;
    if (!validLogin.test(login) || typeof password !== 'string'
      || password.length < 8 || password.length > 128 || (mode === 'register' && !name)) {
      reject(400, '请填写有效的账户名、至少 8 位密码和注册昵称');
    }
    const address = request.socket.remoteAddress;
    const proxied = request.headers['x-real-ip'];
    const key = trustLocalProxy && ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(address)
      && typeof proxied === 'string' && isIP(proxied) ? proxied : address;
    limitAttempts('sign-in:' + key, 20);
    let account = sql('SELECT * FROM accounts WHERE login = ?').get(login);
    if (mode === 'register') {
      if (account) reject(409, '此账户名已注册');
      const salt = token();
      const passwordHash = (await hashPassword(password, salt, 64)).toString('hex');
      account = {id: randomBytes(16).toString('hex'), name};
      if (!sql('INSERT OR IGNORE INTO accounts VALUES (?, ?, ?, ?, ?)').run(account.id, login, name, salt, passwordHash).changes) {
        reject(409, '此账户名已注册');
      }
    } else {
      const computed = await hashPassword(password, account?.salt ?? 'invalid-login', 64);
      if (!account || !timingSafeEqual(computed, Buffer.from(account.password, 'hex'))) reject(401, '账户名或密码有误');
    }
    const session = token();
    sql('INSERT INTO sessions VALUES (?, ?, ?)').run(digest(session), account.id, Date.now() + sessionTime);
    return {user: publicUser(account), session};
  }

  function cleanMetadata(id, data, pageCount) {
    const stamp = new Date().toISOString();
    const placeId = clean(data?.placeId, 160) || null;
    const placeName = clean(data?.placeName, 100);
    const input = data?.location;
    const metadata = {id, placeId, placeName, title: clean(data?.title, 100) || '未命名手账',
      date: clean(data?.date, 40), createdAt: clean(data?.createdAt, 40) || stamp, updatedAt: stamp, pageCount};
    if (placeId && Number.isFinite(input?.lat) && Math.abs(input.lat) <= 90
      && Number.isFinite(input?.lng) && Math.abs(input.lng) <= 180) {
      metadata.location = {lat: input.lat, lng: input.lng, openPlace: input.openPlace === true};
      for (const key of ['name','originalName','country','province','city','district','region','adcode','address','category','providerId']) {
        metadata.location[key] = clean(input[key], 240);
      }
      metadata.location.name ||= placeName;
      metadata.tripId = clean(data.tripId, 160) || null;
    }
    return metadata;
  }

  function modelAction(action) {
    try { return action(); }
    catch (error) { return reject(422, error.message); }
  }

  function broadcastMailbox(account, message) {
    for (const stream of accountStreams.get(account) ?? []) event(stream.response, message);
  }

  function removeAccountStreams(hash) {
    for (const [account, streams] of accountStreams) {
      for (const stream of streams) {
        if (stream.hash !== hash) continue;
        streams.delete(stream);
        stream.response.end();
      }
      if (!streams.size) accountStreams.delete(account);
    }
  }

  function activePeer(room, account, client) {
    const peer = room.peers.get(client);
    if (!peer?.response || peer.account.id !== account.id || peer.account.hash !== account.hash) {
      reject(409, '正在重新连接共创手账', 'connection');
    }
    return peer;
  }

  function validateScope(key) {
    if (typeof key !== 'string' || !/^(book|page\/[a-z0-9-]{1,96}|layer\/[a-z0-9-]{1,96}\/[a-z0-9-]{1,96})$/i.test(key)) {
      reject(400, '编辑范围无效');
    }
    return key;
  }

  function busy(room, key, client, proof) {
    for (const [otherKey, other] of room.leases) {
      if (operations.overlaps(key, otherKey) && !(otherKey === key && other.client === client && other.token === proof)) {
        reject(423, other.account.name + ' 正在编辑这里', 'locked');
      }
    }
  }

  function evict(room, matches) {
    for (const [key, lease] of room.leases) if (matches(lease.account)) room.leases.delete(key);
    for (const [client, peer] of room.peers) {
      if (!matches(peer.account)) continue;
      room.peers.delete(client);
      if (peer.response) {
        event(peer.response, {type: 'access'});
        peer.response.end();
      }
    }
    presence(room);
  }

  function mutate(book, room, account, client, body) {
    const {op, expected, proof} = body;
    if (!op || !operations.validId(op.id)) reject(400, '操作编号无效');
    const previous = sql('SELECT rev FROM changes WHERE book = ? AND account = ? AND id = ?').get(book.id, account.id, op.id);
    if (previous) return {revision: previous.rev};
    const key = modelAction(() => operations.scope(op));
    const versions = JSON.parse(book.versions);
    for (const [target, value] of Object.entries(operations.versionsFor(op, versions))) {
      if (expected?.[target] !== value) reject(409, '这处内容已有新版本，修改已保留在本机', 'conflict');
    }
    if (op.kind === 'page-add' || op.kind === 'layer-add') busy(room, key, client, null);
    else {
      validateScope(key);
      const hold = room.leases.get(key);
      if (!hold || hold.client !== client || hold.token !== proof) reject(409, '编辑租约已结束', 'lease');
      busy(room, key, client, proof);
    }
    const next = modelAction(() => operations.apply(JSON.parse(book.snapshot), op, parseProject));
    const stamp = new Date().toISOString();
    const metadata = {...JSON.parse(book.metadata), updatedAt: stamp, pageCount: next.pages.length};
    const revision = book.rev + 1;
    if (op.kind === 'place') {
      const name = clean(op.value, 100);
      if (!metadata.location || !name) reject(422, '没有可更新的关联地点');
      metadata.placeName = metadata.location.name = name;
    }
    const changed = Object.fromEntries(operations.affected(op).map(target => [target, versions[target] = revision]));
    const content = JSON.stringify(next);
    if (Buffer.byteLength(content) > maxBody) reject(413, '手账工程超过 100 MB');
    transaction(() => {
      sql('UPDATE books SET metadata = ?, snapshot = ?, versions = ?, rev = ? WHERE id = ?')
        .run(JSON.stringify(metadata), content, JSON.stringify(versions), revision, book.id);
      sql('INSERT INTO changes VALUES (?, ?, ?, ?)').run(book.id, account.id, op.id, revision);
    });
    // Send the normalized value used for persistence.
    const document = next.pages.find(page => page.id === op.page)?.document;
    const value = op.kind === 'layer' || op.kind === 'layer-add' ? document.layers.find(layer => layer.id === op.layer) ?? null
      : op.kind === 'page' || op.kind === 'page-add' ? document ?? null
      : op.kind === 'notebook' ? next : op.kind === 'background' ? document.background : op.value;
    broadcast(room, {type: 'change', op: {...op, value}, revision, versions: changed, metadata: {...metadata, shared: true, owner: book.owner, guest: book.guest}});
    return {revision};
  }

  async function route(request, response, suffix) {
    const method = request.method;
    const canIncludeProject = suffix === 'share' || /^books\/[a-z0-9-]+\/change$/i.test(suffix);
    const body = method === 'POST' ? await readBody(request, canIncludeProject ? maxBody : 16_384) : {};
    if (method === 'POST' && (suffix === 'login' || suffix === 'register')) return signIn(suffix, request, body);
    if (method === 'GET' && suffix === 'config') return {enabled: true};
    const account = authenticate(request);
    if (suffix === 'me' && method === 'GET') return publicUser(account);
    if (suffix === 'logout' && method === 'POST') {
      sql('DELETE FROM sessions WHERE hash = ?').run(account.hash);
      for (const room of rooms.values()) evict(room, user => user.hash === account.hash);
      removeAccountStreams(account.hash);
      return {};
    }
    if (suffix === 'books' && method === 'GET') {
      return sql('SELECT id, owner, guest, metadata FROM books WHERE owner = ? OR guest = ?').all(account.id, account.id).map(meta);
    }
    if (suffix === 'mailbox' && method === 'GET') {
      return sql("SELECT invitation.id, invitation.book, invitation.inviter, inviter.name AS inviterName, invitation.recipient, recipient.name AS recipientName, invitation.state, invitation.created, invitation.updated, json_extract(books.metadata,'$.title') AS title FROM mailbox_invitations invitation JOIN accounts inviter ON inviter.id = invitation.inviter JOIN accounts recipient ON recipient.id = invitation.recipient JOIN books ON books.id = invitation.book WHERE invitation.inviter = ? OR invitation.recipient = ? ORDER BY invitation.updated DESC LIMIT 100")
        .all(account.id, account.id);
    }
    if (suffix === 'mailbox/events' && method === 'GET') {
      const streams = accountStreams.get(account.id) ?? new Set();
      const stream = {account:account.id, hash:account.hash, response};
      streams.add(stream);
      accountStreams.set(account.id, streams);
      response.writeHead(200, {'Content-Type':'text/event-stream; charset=utf-8', 'Cache-Control':'no-cache, no-transform',
        'X-Accel-Buffering':'no'});
      response.on('close', () => {
        streams.delete(stream);
        if (!streams.size) accountStreams.delete(account.id);
      });
      const count = sql("SELECT count(*) AS count FROM mailbox_invitations WHERE recipient = ? AND state = 'pending'").get(account.id).count;
      event(response, {type:'mailbox', pending:count});
      return;
    }
    if (suffix === 'contacts' && method === 'GET') {
      const contacts = sql('SELECT a.id, a.name, c.created FROM contacts c JOIN accounts a ON a.id = c.contact WHERE c.account = ? ORDER BY c.created, a.name').all(account.id);
      const preference = sql('SELECT default_contact FROM account_preferences WHERE account = ?').get(account.id);
      return {contacts, defaultContact:preference ? preference.default_contact : contacts[0]?.id ?? null};
    }
    if (suffix === 'contacts/default' && method === 'POST') {
      const id = body.contactId === null ? null : clean(body.contactId, 32);
      if (id && !sql('SELECT 1 FROM contacts WHERE account = ? AND contact = ?').get(account.id, id)) {
        reject(403, '这个账户还不是你的共创伙伴');
      }
      sql('INSERT INTO account_preferences (account, default_contact) VALUES (?, ?) ON CONFLICT(account) DO UPDATE SET default_contact = excluded.default_contact')
        .run(account.id, id);
      return {defaultContact:id};
    }
    const mailboxMatch = /^mailbox\/([a-f0-9]{32})\/(accept|decline|cancel)$/.exec(suffix);
    if (mailboxMatch && method === 'POST') {
      const [, inviteId, action] = mailboxMatch;
      const invitation = sql('SELECT * FROM mailbox_invitations WHERE id = ?').get(inviteId);
      if (!invitation) reject(404, '信件已不存在');
      const allowed = action === 'cancel' ? invitation.inviter === account.id : invitation.recipient === account.id;
      if (!allowed) reject(404, '找不到这封信');
      if (invitation.state !== 'pending') reject(409, '这封信已经处理过了');
      const state = action === 'accept' ? 'accepted' : action === 'decline' ? 'declined' : 'cancelled';
      const book = bookRow(invitation.book);
      transaction(() => {
        if (action === 'accept') {
          if (book.owner === account.id) reject(409, '不能接受自己发出的邀请');
          if (book.guest) reject(409, '这篇手账已经有两位创作者');
          sql('UPDATE books SET guest = ? WHERE id = ?').run(account.id, book.id);
          const created = new Date().toISOString();
          sql('INSERT OR IGNORE INTO contacts (account, contact, created) VALUES (?, ?, ?)').run(book.owner, account.id, created);
          sql('INSERT OR IGNORE INTO contacts (account, contact, created) VALUES (?, ?, ?)').run(account.id, book.owner, created);
          sql('INSERT OR IGNORE INTO account_preferences (account, default_contact) VALUES (?, ?)').run(book.owner, account.id);
          sql('INSERT OR IGNORE INTO account_preferences (account, default_contact) VALUES (?, ?)').run(account.id, book.owner);
        }
        sql('UPDATE mailbox_invitations SET state = ?, updated = ? WHERE id = ? AND state = ?')
          .run(state, new Date().toISOString(), inviteId, 'pending');
      });
      const notice = {type:'invitation', id:inviteId, book:book.id, title:meta(book).title, state,
        inviter:publicUser(sql('SELECT id, name FROM accounts WHERE id = ?').get(invitation.inviter)),
        recipient:publicUser(sql('SELECT id, name FROM accounts WHERE id = ?').get(invitation.recipient))};
      broadcastMailbox(invitation.inviter, notice);
      broadcastMailbox(invitation.recipient, notice);
      if (action === 'accept') {
        membership(bookRow(book.id));
        return {book:book.id};
      }
      return {state};
    }
    if (suffix === 'share' && method === 'POST') {
      const id = body.metadata?.id;
      if (!operations.validId(id) || id === 'draft') reject(400, '请从手账架打开一篇手账');
      const existing = bookRow(id);
      if (existing) {
        if (existing.owner !== account.id) reject(403, '无法开启这篇手账的共创');
        return meta(existing);
      }
      const project = modelAction(() => operations.validate(body.snapshot, parseProject));
      const metadata = cleanMetadata(id, body.metadata, project.pages.length);
      sql('INSERT INTO books (id, owner, metadata, snapshot) VALUES (?, ?, ?, ?)')
        .run(id, account.id, JSON.stringify(metadata), JSON.stringify(project));
      return meta(bookRow(id));
    }
    const bookMatch = /^books\/([a-z0-9-]{1,96})(?:\/([a-z-]+))?$/i.exec(suffix);
    if (!bookMatch) reject(404, '找不到共同创作服务');
    const [,id, action] = bookMatch;
    const book = bookRow(id);
    if (!member(book, account)) reject(404, '当前账户找不到这篇共创手账');
    const room = roomFor(id);
    expire(room);
    if (!action && method === 'GET') return snapshot(book, account);

    if (['invite','revoke','remove','leave'].includes(action) && method === 'POST') {
      if (action === 'leave') {
        if (book.guest !== account.id) reject(403, '创建者可在这里移除协作者');
      } else if (book.owner !== account.id) reject(403, '只有创建者可以管理邀请');
      if (action === 'invite') {
        if (book.guest) reject(409, '这篇手账已有两位创作者');
        limitAttempts('invite:' + account.id, 12);
        const contactId = clean(body.contactId, 32);
        const isContact = contactId && sql('SELECT 1 FROM contacts WHERE account = ? AND contact = ?').get(account.id, contactId);
        const login = loginName(body.login);
        const recipient = isContact
          ? sql('SELECT id, name FROM accounts WHERE id = ?').get(contactId)
          : validLogin.test(login) && sql('SELECT id, name FROM accounts WHERE login = ?').get(login);
        if (!recipient) reject(404, contactId ? '请选择已保存的共创伙伴' : '找不到这个账户，请核对对方登录时使用的账户名');
        if (recipient.id === account.id) reject(409, '请选择另一位创作者的账户');
        const invitation = transaction(() => {
          sql("UPDATE mailbox_invitations SET state = 'cancelled', updated = ? WHERE book = ? AND recipient = ? AND state = 'pending'")
            .run(new Date().toISOString(), id, recipient.id);
          const invitationId = randomBytes(16).toString('hex');
          const created = new Date().toISOString();
          sql("INSERT INTO mailbox_invitations (id, book, inviter, recipient, state, created, updated) VALUES (?, ?, ?, ?, 'pending', ?, ?)")
            .run(invitationId, id, account.id, recipient.id, created, created);
          return {id:invitationId, book:id, inviter:publicUser(account), recipient:publicUser(recipient),
            title:meta(book).title, state:'pending', created, updated:created};
        });
        broadcastMailbox(recipient.id, {type:'invitation', id:invitation.id, state:'pending', title:invitation.title,
          inviter:invitation.inviter});
        broadcastMailbox(account.id, {type:'invitation-sent', id:invitation.id, title:invitation.title,
          recipient:invitation.recipient});
        return invitation;
      }
      sql("UPDATE mailbox_invitations SET state = 'cancelled', updated = ? WHERE book = ? AND inviter = ? AND state = 'pending'")
        .run(new Date().toISOString(), id, account.id);
      if (action !== 'revoke' && book.guest) {
        sql('UPDATE books SET guest = NULL WHERE id = ?').run(id);
        evict(room, user => user.id === book.guest);
        membership(bookRow(id));
      }
      return {};
    }

    const client = request.headers['x-journal-client'];
    if (!operations.validId(client)) reject(400, '缺少创作会话');
    if (action === 'events' && method === 'GET') {
      const old = room.peers.get(client);
      if (old && (old.account.id !== account.id || old.account.hash !== account.hash)) reject(403, '无权访问该创作会话');
      const peer = {account, response, seen: 0, expires: Date.now() + leaseTime, selection: {}};
      room.peers.set(client, peer);
      old?.response?.end();
      response.writeHead(200, {'Content-Type':'text/event-stream; charset=utf-8', 'Cache-Control':'no-cache, no-transform', 'X-Accel-Buffering':'no'});
      response.on('close', () => {
        if (room.peers.get(client) !== peer || !peer.response) return;
        room.peers.delete(client);
        releaseClient(room, client);
        presence(room);
      });
      event(response, {type: 'snapshot', ...snapshot(book, account)});
      presence(room);
      return;
    }
    if (method !== 'POST') reject(405, '请求方式无效');
    const peer = activePeer(room, account, client);
    if (action === 'heartbeat' || action === 'selection' || action === 'receipt') {
      peer.expires = Date.now() + leaseTime;
      if (action === 'heartbeat') {
        const proofs = new Set(Array.isArray(body.proofs) ? body.proofs : []);
        for (const lease of room.leases.values()) if (lease.client === client && proofs.has(lease.token)) lease.expires = peer.expires;
      } else if (action === 'selection') {
        peer.selection = {page: operations.validId(body.page) ? body.page : null, layer: operations.validId(body.layer) ? body.layer : null};
        presence(room);
      } else if (Number.isSafeInteger(body.revision) && body.revision > peer.seen && body.revision <= book.rev) {
        peer.seen = body.revision;
        broadcast(room, {type: 'receipt', user: account.id, revision: peer.seen});
      }
      return {};
    }
    if (action === 'lock') {
      const key = validateScope(body.key);
      busy(room, key, client, body.proof);
      const hold = {account, client, token: token(), expires: Date.now() + leaseTime};
      room.leases.set(key, hold);
      presence(room);
      return {proof: hold.token, versions: JSON.parse(book.versions)};
    }
    if (action === 'release' || action === 'preview') {
      const key = validateScope(body.key);
      const lease = room.leases.get(key);
      if (lease?.client !== client || lease.token !== body.proof) reject(409, '编辑租约已结束', 'lease');
      if (action === 'release') {
        room.leases.delete(key);
        presence(room);
      } else {
        const values = {};
        for (const name of ['x','y','w','h','angle']) {
          if (Number.isFinite(body.values?.[name]) && Math.abs(body.values[name]) < 20_000) values[name] = body.values[name];
        }
        if (['x','y','zoom'].every(name => Number.isFinite(body.values?.crop?.[name]))) {
          values.slot = operations.validId(body.values.slot) ? body.values.slot : null;
          values.crop = {
            x: Math.min(100, Math.max(0, body.values.crop.x)),
            y: Math.min(100, Math.max(0, body.values.crop.y)),
            zoom: Math.min(3, Math.max(1, body.values.crop.zoom))
          };
        }
        broadcast(room, {type: 'preview', key, values}, client);
      }
      return {};
    }
    if (action === 'bye') {
      releaseClient(room, client);
      room.peers.delete(client);
      peer.response.end();
      presence(room);
      return {};
    }
    if (action === 'change') return mutate(book, room, account, client, body);
    reject(404, '找不到该创作操作');
  }

  return async (request, response, pathname) => {
    const origin = request.headers.origin;
    const own = origin === 'http://' + request.headers.host || origin === 'https://' + request.headers.host;
    const headers = {'Cache-Control':'no-store', 'Content-Type':'application/json; charset=utf-8',
      'X-Content-Type-Options':'nosniff', Vary:'Origin'};
    if (origin && (own || origin === siteOrigin)) headers['Access-Control-Allow-Origin'] = origin;
    if (origin && !headers['Access-Control-Allow-Origin']) {
      response.writeHead(403, headers).end();
      return;
    }
    if (request.method === 'OPTIONS') {
      response.writeHead(204, {...headers, 'Access-Control-Allow-Methods':'GET, POST, OPTIONS',
        'Access-Control-Allow-Headers':'Authorization, Content-Type, X-Journal-Client'}).end();
      return;
    }
    for (const [key, value] of Object.entries(headers)) response.setHeader(key, value);
    try {
      const result = await route(request, response, pathname.slice('/api/collab/'.length));
      if (!response.headersSent) response.writeHead(200).end(JSON.stringify(result));
    } catch (error) {
      if (response.headersSent) return response.destroy();
      if (!(error instanceof RequestError)) console.error('Collaboration request:', error.message);
      response.writeHead(error.status || 500).end(JSON.stringify({
        error: error.status ? error.message : '共同创作服务暂时不可用', code: error.code
      }));
    }
  };
}

module.exports = {createCollaboration};
