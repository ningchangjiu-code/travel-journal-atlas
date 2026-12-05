'use strict';

// Shared by the editor and the service so both apply the same scoped mutations.
const JournalOperations = (() => {
  const idPattern = /^[a-z0-9-]{1,96}$/i;
  const validId = value => typeof value === 'string' && idPattern.test(value);
  const fail = message => { throw new Error(message); };
  const pageKey = page => 'page/' + page;
  const generationKey = page => 'generation/' + page;
  const layerKey = (page, layer) => 'layer/' + page + '/' + layer;

  function scope(op) {
    switch (op.kind) {
      case 'layer': return layerKey(op.page, op.layer);
      case 'layer-add': return generationKey(op.page);
      case 'background': case 'order': case 'page': return pageKey(op.page);
      case 'page-add': return generationKey(op.page);
      case 'notebook': case 'place': return 'book';
      default: return fail('无法识别的手账操作');
    }
  }

  function overlaps(a, b) {
    if (a === b || a === 'book' || b === 'book') return true;
    const [typeA, pageA] = a.split('/');
    const [typeB, pageB] = b.split('/');
    return pageA === pageB && (typeA === 'page' || typeB === 'page');
  }

  function checkKeys(op) {
    const target = scope(op);
    if (op.kind === 'layer') return [target, generationKey(op.page), 'reset'];
    if (op.kind === 'layer-add') return [target, layerKey(op.page, op.layer), 'reset'];
    return target === 'book' ? ['book'] : [target, 'reset'];
  }

  function versionsFor(op, versions) {
    return Object.fromEntries(checkKeys(op).map(key => [key, versions[key] || 0]));
  }

  function affected(op) {
    const keys = ['book'];
    if (op.page) keys.push(pageKey(op.page));
    if (op.kind === 'page' || op.kind === 'page-add') keys.push(generationKey(op.page));
    if (op.layer) keys.push(layerKey(op.page, op.layer));
    if (op.kind === 'notebook') keys.push('reset');
    return keys;
  }

  function apply(snapshot, op, parse) {
    const index = snapshot.pages.findIndex(entry => entry.id === op.page);
    const document = snapshot.pages[index]?.document;
    if (op.kind === 'notebook') return parse ? validate(op.value, parse) : structuredClone(op.value);
    if (op.kind === 'place') return snapshot;
    if (!validId(op.page)) fail('无效的页面');
    if (op.kind === 'page-add') {
      if (document || snapshot.pages.length >= 250) fail('无法添加手账页面');
      const entry = {id: op.page, document: parse ? parse(op.value) : structuredClone(op.value)};
      const after = snapshot.pages.findIndex(item => item.id === op.after);
      snapshot.pages.splice(op.first ? 0 : after < 0 ? snapshot.pages.length : after + 1, 0, entry);
      return snapshot;
    }
    if (!document) fail('这页手账已被删除');
    if (op.kind === 'page') {
      if (op.value) snapshot.pages[index].document = parse ? parse(op.value) : structuredClone(op.value);
      else {
        if (snapshot.pages.length < 2) fail('请至少保留一页手账');
        snapshot.pages.splice(index, 1);
        if (snapshot.activeId === op.page) snapshot.activeId = snapshot.pages[Math.max(0, index - 1)].id;
      }
      return snapshot;
    }
    if (op.kind === 'background') {
      document.background = parse ? parse({...document, layers: [], background: op.value}).background : structuredClone(op.value);
      return snapshot;
    }
    if (op.kind === 'order') {
      const layers = new Map(document.layers.map(layer => [layer.id, layer]));
      if (!Array.isArray(op.value) || op.value.length !== layers.size || new Set(op.value).size !== layers.size
        || op.value.some(id => !layers.has(id))) fail('图层顺序已发生变化');
      document.layers = op.value.map(id => layers.get(id));
      return snapshot;
    }
    if (!validId(op.layer)) fail('无效的图层');
    const position = document.layers.findIndex(layer => layer.id === op.layer);
    if (op.kind === 'layer-add' && (position >= 0 || document.layers.length >= 500 || !op.value)) fail('无法添加图层');
    if (op.kind === 'layer' && position < 0) fail('这个图层已被删除');
    if (!op.value) document.layers.splice(position, 1);
    else {
      if (op.value.id !== op.layer) fail('图层编号不一致');
      const value = parse ? parse({...document, layers: [op.value]}).layers[0] : structuredClone(op.value);
      if (position >= 0) document.layers[position] = value;
      else {
        const before = document.layers.findIndex(layer => layer.id === op.before);
        document.layers.splice(before < 0 ? document.layers.length : before, 0, value);
      }
    }
    return snapshot;
  }

  function validate(snapshot, parse) {
    if (snapshot?.format !== 'journal-notebook' || snapshot.schemaVersion !== 1 || !Array.isArray(snapshot.pages)
      || !snapshot.pages.length || snapshot.pages.length > 250) fail('手账工程格式不正确');
    const ids = new Set();
    const pages = snapshot.pages.map(entry => {
      if (!validId(entry?.id) || ids.has(entry.id)) fail('手账页面编号无效');
      ids.add(entry.id);
      return {id: entry.id, document: parse(entry.document)};
    });
    return {format: 'journal-notebook', schemaVersion: 1,
      activeId: ids.has(snapshot.activeId) ? snapshot.activeId : pages[0].id, pages};
  }

  return {validId, scope, overlaps, versionsFor, affected, apply, validate};
})();

if (typeof module !== 'undefined') module.exports = JournalOperations;
if (typeof window !== 'undefined') window.JournalOperations = JournalOperations;
