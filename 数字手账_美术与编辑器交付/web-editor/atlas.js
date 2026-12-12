(() => {
  'use strict';

  const $ = id => document.getElementById(id);
  const { AtlasData: data, JournalStore: journalStore } = window;
  const placeForm = $('place-form');
  const tripForm = $('trip-form');
  const journalForm = $('journal-form');
  const detail = $('place-detail');
  const mobile = matchMedia('(max-width: 770px)');
  const state = {
    trips: [], legacyPlaces: [], places: [], journals: [], contacts: [], defaultContact: null, regions: new Map(), filter: '',
    hiddenFootprints: new Set(), selected: '', preview: null, page: '', editing: null, picking: false, creating: false
  };
  const provinceCenters = {
    北京: [116.41, 40.1], 天津: [117.23, 39.28], 河北: [115.1, 38.1], 山西: [112.3, 37.5], 内蒙古: [113.3, 43.1],
    辽宁: [122.6, 41.2], 吉林: [126.2, 43.6], 黑龙江: [127.3, 47.1], 上海: [121.48, 31.2], 江苏: [119.4, 33.05],
    浙江: [119.9, 29.2], 安徽: [117.19, 31.8], 福建: [118, 26], 江西: [115.75, 27.6], 山东: [118.15, 36.2],
    河南: [113.5, 34.05], 湖北: [112.4, 31.15], 湖南: [111.6, 27.45], 广东: [113.3, 23.45], 广西: [109.25, 23.8],
    海南: [109.8, 19.15], 重庆: [107.4, 29.9], 四川: [103.1, 30.5], 贵州: [106.6, 26.9], 云南: [101.7, 24.8],
    西藏: [89.6, 31.45], 陕西: [108.7, 35.2], 甘肃: [102.1, 37.5], 青海: [96.5, 35.8], 宁夏: [106.1, 37.35],
    新疆: [85.9, 41.75], 台湾: [120.9, 23.75], 香港: [114.16, 22.32], 澳门: [113.55, 22.18]
  };
  let statusTimer;
  let searchTimer;
  let searchRequest;
  let searchRevision = 0;
  let pickRevision = 0;
  let pendingRemoval;
  let updates;

  const map = new TravelAtlasMap($('world-map'), {
    onSelect: id => {
      if (state.regions.has(id)) showPlaceGroup(state.regions.get(id).places, state.regions.get(id).name);
      else if (state.preview?.id === id) revealPreview();
      else selectPlace(id);
    },
    onGroup: ids => showPlaceGroup(ids.map(findPlace).filter(Boolean), '附近足迹'),
    onCity: city => previewLocation(cityLocation(city)),
    onPick: point => choosePoint(point),
    onOutsidePick: () => { if (state.picking) $('pick-banner').firstElementChild.textContent = '请在中国画卷内选择大致区域'; },
    onZoomLimits: ({ min, max }) => {
      $('zoom-out').disabled = min;
      $('zoom-in').disabled = max;
    },
    onMode: mode => {
      $('atlas-view').dataset.mapMode = mode;
      if (state.picking) {
        $('pick-banner').firstElementChild.textContent = mode === 'art' ? '先在画卷上选择大致区域' : '点击地图上的准确位置';
      }
    },
    onRoadUnavailable: () => {
      if (state.picking) $('pick-banner').firstElementChild.textContent = '街道地图暂时未加载，请缩小后重试';
      else announce('街道地图暂时未加载，可以缩小后重试。');
    },
    scaleIndicator: $('map-scale'),
    attribution: $('map-attribution'),
    streetAttribution: $('map-street-attribution'),
    provinceCenters,
  });

  function element(tag, className, value) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (value !== undefined) node.textContent = value;
    return node;
  }

  function icon(name) {
    const node = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    node.setAttribute('class', 'icon');
    node.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS(node.namespaceURI, 'use');
    use.setAttribute('href', '#icon-' + name);
    node.append(use);
    return node;
  }

  function action(label, className, symbol, handler) {
    const button = element('button', className);
    button.type = 'button';
    if (symbol) button.append(icon(symbol));
    button.append(document.createTextNode(label));
    button.addEventListener('click', handler);
    return button;
  }

  function findPlace(id) {
    return state.places.find(place => place.id === id);
  }

  function findTrip(id) {
    return state.trips.find(trip => trip.id === id);
  }

  function belongsToTrip(place, id) {
    return place.tripId === id || place.visits?.some(book => book.tripId === id);
  }

  function mapPlaces() {
    return state.places.filter(place => !state.hiddenFootprints.has(place.id));
  }

  function visiblePlaces() {
    const places = mapPlaces();
    return state.filter ? places.filter(place => belongsToTrip(place, state.filter)) : places;
  }

  function byVisit(a, b) {
    return a.date.localeCompare(b.date) || a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id);
  }

  function journalUrl(id) {
    const book = state.journals.find(item => item.id === id);
    return 'journal.html?journal=' + encodeURIComponent(id) + (book?.shared ? '&shared=1' : '');
  }

  function bookUrl(id) {
    return journalUrl(id) + '&book=1';
  }

  function regionalAnchor(place) {
    if (!map.onChinaLand(place, true)) return null;
    const province = Object.keys(provinceCenters).find(name => place.province?.startsWith(name));
    if (province) return { id: 'region-' + province, name: province, lng: provinceCenters[province][0], lat: provinceCenters[province][1] };
    const lng = Math.round(place.lng / 2) * 2;
    const lat = Math.round(place.lat / 2) * 2;
    const anchor = map.onChinaLand({ lng, lat }, true) ? { lng, lat } : place;
    return { id: 'region-' + lng + '-' + lat, name: '区域足迹', lng: anchor.lng, lat: anchor.lat };
  }

  function announce(message, sticky = false) {
    const note = $('app-status');
    clearTimeout(statusTimer);
    note.textContent = message;
    note.hidden = false;
    if (!sticky) statusTimer = setTimeout(() => { note.hidden = true; }, 4200);
  }

  function formError(id, message = '') {
    const node = $(id);
    node.textContent = message;
    node.hidden = !message;
  }

  function updateAddress({ selected = '', page = 'atlas' } = {}) {
    const url = new URL(location.href);
    if (selected) url.searchParams.set('place', selected);
    else url.searchParams.delete('place');
    url.hash = page === 'journals' ? 'journals' : '';
    if (url.href === location.href) return;
    try { history.pushState(null, '', url); }
    catch { /* Direct file browsing may restrict URL updates. */ }
  }

  function applyAddress() {
    const requested = new URL(location.href);
    if (requested.hash === '#journals') {
      showPage('journals', false);
      return;
    }
    showPage('atlas', false);
    const place = findPlace(requested.searchParams.get('place'));
    if (place && !state.hiddenFootprints.has(place.id)) {
      selectPlace(place.id, { updateUrl: false, focusDetail: false, explore: Boolean(place.visits?.length) });
    }
    else if (state.selected || state.preview || !detail.hidden) closeDetail(false);
  }

  function showPage(page, updateUrl = true) {
    if (page === state.page) return;
    state.page = page;
    document.body.dataset.view = page;
    const showJournals = page === 'journals';
    $('atlas-view').hidden = showJournals;
    $('journals-view').hidden = !showJournals;
    $('nav-map').toggleAttribute('aria-current', !showJournals);
    $('nav-journals').toggleAttribute('aria-current', showJournals);
    (showJournals ? $('nav-journals') : $('nav-map')).setAttribute('aria-current', 'page');
    if (showJournals) renderJournals();
    else requestAnimationFrame(() => {
      renderMap();
      if (state.selected && map.scope === 'world') focusMap(state.selected);
    });
    if (updateUrl) {
      updateAddress({ page, selected: showJournals ? '' : state.selected });
      window.scrollTo(0, 0);
    }
  }

  function renderMap() {
    const places = visiblePlaces();
    const grouped = new Map();
    const anchors = new Map();
    state.regions = new Map();
    const locations = places.map(place => {
      const visitTrips = new Set([place.tripId, ...(place.visits ?? []).map(book => book.tripId)].filter(findTrip));
      for (const id of visitTrips) {
        if (!grouped.has(id)) grouped.set(id, []);
        const date = place.visits?.filter(book => book.tripId === id).map(book => book.date).sort()[0];
        grouped.get(id).push(date ? { ...place, date } : place);
      }
      const region = regionalAnchor(place);
      if (region) {
        anchors.set(place.id, region.id);
        if (!state.regions.has(region.id)) state.regions.set(region.id, { ...region, places: [] });
        state.regions.get(region.id).places.push(place);
      }
      return { id: place.id, name: place.name, lat: place.lat, lng: place.lng, color: findTrip(state.filter || place.tripId)?.color };
    });
    for (const region of state.regions.values()) {
      locations.push({ ...region, regionOnly: true, count: region.places.length });
    }
    if (state.preview) locations.push({ ...state.preview, preview: true });
    const routes = Array.from(grouped, ([id, stops]) => ({
      id,
      color: findTrip(id)?.color,
      active: id === state.filter,
      locationIds: stops.sort(byVisit).map(place => place.id),
      overviewIds: [...new Set(stops.map(place => anchors.get(place.id)).filter(Boolean))]
    }));
    map.render({ locations, routes, selectedId: state.preview?.id || state.selected });
  }

  function renderStats() {
    const places = mapPlaces();
    $('place-count').textContent = String(places.length);
    $('trip-count').textContent = String(state.trips.length);
    $('clear-footprints').hidden = !places.length;
    $('restore-footprints').hidden = !state.hiddenFootprints.size;
  }

  function renderTrips() {
    const list = $('trip-list');
    list.replaceChildren();
    $('clear-filter').hidden = !state.filter;
    for (const trip of state.trips) {
      const stops = mapPlaces().filter(place => belongsToTrip(place, trip.id)).sort(byVisit);
      const row = action('', 'trip-row', null, () => filterTrip(state.filter === trip.id ? '' : trip.id, true));
      row.setAttribute('aria-pressed', String(state.filter === trip.id));
      row.style.setProperty('--trip-color', trip.color);
      const copy = element('span', 'trip-copy');
      const dates = stops.length ? formatTripRange(stops) : '等待添加地点';
      copy.append(element('strong', '', trip.name), element('small', '', dates));
      row.append(element('span', 'trip-dot'), copy, element('span', 'trip-total', stops.length + ' 站'), icon('chevron'));
      list.append(row);
      if (state.filter === trip.id && stops.length) {
        const stopList = element('div', 'trip-stops');
        for (const place of stops) {
          stopList.append(action(place.name, 'quiet-button', 'pin', () => selectPlace(place.id, { explore: true })));
        }
        list.append(stopList);
      }
    }
  }

  function formatTripRange(stops) {
    const from = stops[0].date;
    const to = stops.at(-1).date;
    const label = date => date?.slice(0, 7)?.replace('-', '.') || '';
    return label(from) === label(to) ? label(from) : label(from) + ' — ' + label(to);
  }

  function filterTrip(id, closeDrawer = false) {
    state.filter = id;
    if (state.selected && id) closeDetail();
    renderTrips();
    renderMap();
    renderSearch();
    const staysSelected = state.selected && visiblePlaces().some(place => place.id === state.selected);
    if (staysSelected) return;
    if (id) {
      const stops = visiblePlaces();
      if (stops.length && !stops.some(place => map.showsLocation(place))) setMapScope('world');
      if (stops.length && map.scope === 'world') map.fitLocations(stops.map(place => place.id));
      else map.reset();
      if (closeDrawer) toggleTrips(false);
    } else {
      map.reset();
    }
  }

  function renderDetail(place, focusDetail, animate = false) {
    const trip = findTrip(state.filter || place.tripId);
    const books = state.journals.filter(journal => journal.placeId === place.id);
    const preview = place === state.preview;
    window.renderAtlasMemory({
      name: place.name,
      photo: place.photo,
      tripName: preview ? place.category || '地图选点' : trip?.name || '旅行足迹',
      subtitle: [place.region || place.country, place.date && data.formatDate(place.date)].filter(Boolean).join(' · '),
      title: place.title,
      story: place.story,
      coordinates: formatCoordinates(place),
      journals: books.map((journal, index) => ({
        id: journal.id, title: journal.title, href: bookUrl(journal.id),
        editing: journalUrl(journal.id),
        collaboration: !$('journal-account').hidden ? journalUrl(journal.id) + '&invite=1' : undefined,
        date: [journal.date, books.some((other, i) => i !== index && other.date === journal.date && other.title === journal.title)
          ? '第 ' + (books.length - index) + ' 篇' : ''].filter(Boolean).join(' · ')
      })),
      close: () => closeDetail(),
      createJournal: () => openJournalDialog(place),
      showStreets: preview && (place.cityTarget || map.onChinaLand(place, true)) && (map.streetTiles || window.loadTravelAMap)
        ? () => exploreLocation(place, { isCurrent: () => state.preview === place }) : undefined,
      remove: preview ? undefined : () => confirmFootprintRemoval([place], '从地图移除', '「' + place.name + '」将从地图和旅行路线中移除。'),
      edit: state.legacyPlaces.some(old => old.id === place.id) ? () => openPlaceDialog(place) : undefined
    });
    detail.style.setProperty('--detail-color', trip?.color || 'var(--brick)');
    detail.setAttribute('aria-labelledby', 'detail-title');
    detail.hidden = false;
    detail.scrollTop = 0;
    if (focusDetail) $('detail-title').focus({ preventScroll: true });
    if (animate && window.gsap && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      window.gsap.fromTo(detail, { opacity: 0, x: mobile.matches ? 0 : 20, y: mobile.matches ? 16 : 0 }, {
        opacity: 1, x: 0, y: 0, delay: .28, duration: .46, ease: 'power2.out', overwrite: true
      });
    }
  }

  function formatCoordinates(place) {
    const label = (value, positive, negative) => Math.abs(value).toFixed(5) + '°' + (value < 0 ? negative : positive);
    return label(place.lat, 'N', 'S') + '  ' + label(place.lng, 'E', 'W');
  }

  function showPlaceGroup(places, name) {
    closeSearch();
    closeDetail();
    if (!places.length) return;
    $('atlas-view').classList.add('is-focused');
    window.renderAtlasPlaceGroup({
      name, close: () => closeDetail(),
      remove: () => confirmFootprintRemoval(places, '移除此组足迹', '这组 ' + places.length + ' 处足迹将从地图和旅行路线中移除。'),
      places: places.map(place => ({ id: place.id, name: place.name, count: place.visits?.length || 0,
        select: () => selectPlace(place.id, { explore: true }) }))
    });
    detail.setAttribute('aria-labelledby', 'detail-title');
    detail.hidden = false;
    detail.scrollTop = 0;
    $('detail-title').focus({ preventScroll: true });
  }

  function confirmRemoval(title, description, apply, errorField) {
    const dialog = $('delete-dialog');
    pendingRemoval = {apply, errorField};
    $('delete-title').textContent = $('confirm-delete').textContent = title;
    $('delete-description').textContent = description;
    dialog.returnValue = '';
    dialog.showModal();
  }

  function confirmFootprintRemoval(places, title, description) {
    const ids = places.map(place => place.id);
    confirmRemoval(title, description + ' 手账和地点资料会保留，可在「旅行路线」恢复足迹。', async () => {
      await data.setFootprintsHidden(ids, true);
      closeDetail();
      await refreshFootprints();
      announce('已从地图移除 ' + ids.length + ' 处足迹。');
    });
  }

  async function refreshFootprints() {
    await refreshAtlas();
    updates?.postMessage('footprints');
  }

  async function exploreLocation(place, {
    picking = false, panorama = false, immediate = false, allowFallback = false, isCurrent = () => true
  } = {}) {
    const china = place.cityTarget || map.onChinaLand(place, true);
    const online = china && !panorama ? await map.connectOnline() : null;
    if (!isCurrent()) return false;
    const detailed = china && Boolean(online || map.streetTiles);
    if (panorama || detailed) setMapScope('china');
    else if (allowFallback && !china) setMapScope('world');
    else return false;
    const offsetX = picking || mobile.matches ? 0 : Math.min(detail.offsetWidth / 2 + 16, map.width * .23);
    const offsetY = !picking && mobile.matches ? Math.min(detail.offsetHeight * .27, map.height * .18) : 0;
    map.locate(place, { offsetX: -offsetX, offsetY: -offsetY, picking, panorama, geographicOnly: !detailed, immediate });
    return true;
  }

  function revealPreview() {
    if (!state.preview) return;
    $('atlas-view').classList.add('is-focused');
    renderDetail(state.preview, true);
  }

  function cityLocation({ name, lat, lng }) {
    return { name, lat, lng, city: name, country: '中国', category: '城市', cityTarget: true };
  }

  async function previewLocation(place) {
    closeSearch();
    closeDetail();
    state.preview = { ...place, id: 'search-preview' };
    setArtworkView(false);
    revealPreview();
    renderMap();
    const preview = state.preview;
    await exploreLocation(preview, {
      panorama: Boolean(preview.cityTarget), immediate: Boolean(preview.openPlace),
      allowFallback: true, isCurrent: () => state.preview === preview
    });
  }

  function focusMap(id) {
    const offsetX = mobile.matches ? 0 : -(detail.offsetWidth / 2 + 16);
    const offsetY = mobile.matches ? -Math.round(detail.offsetHeight * .32) : 0;
    map.focus(id, { offsetX, offsetY });
  }

  function selectPlace(id, { updateUrl = true, focusDetail = true, explore = false } = {}) {
    const place = findPlace(id);
    if (!place || state.picking || state.hiddenFootprints.has(id)) return;
    state.preview = null;
    setArtworkView(false);
    if (!map.showsLocation(place)) setMapScope('world');
    if (state.page !== 'atlas') showPage('atlas', false);
    if (state.filter && !belongsToTrip(place, state.filter)) {
      state.filter = '';
      renderTrips();
    }
    state.selected = id;
    $('atlas-view').classList.add('is-focused');
    closeSearch();
    toggleTrips(false);
    renderMap();
    renderDetail(place, focusDetail, true);
    if (explore && map.onChinaLand(place, true)) {
      void exploreLocation(place, { immediate: Boolean(place.openPlace), isCurrent: () => state.selected === id });
    } else if (map.scope === 'world') {
      requestAnimationFrame(() => { if (state.selected === id) focusMap(id); });
    }
    if (updateUrl) updateAddress({ selected: id });
  }

  function closeDetail(updateUrl = true) {
    if (!state.selected && !state.preview && detail.hidden) return;
    state.selected = '';
    state.preview = null;
    $('atlas-view').classList.remove('is-focused');
    window.gsap?.killTweensOf(detail);
    detail.style.removeProperty('opacity');
    detail.style.removeProperty('transform');
    detail.hidden = true;
    renderMap();
    if (updateUrl) updateAddress();
  }

  function renderJournals() {
    const grid = $('journal-grid');
    grid.replaceChildren();
    if (!state.journals.length) {
      grid.append(element('p', 'empty-message', '手账架还是空的。可以先新建一本，或到地图里选一个地点开始。'));
      return;
    }
    for (const book of state.journals) {
      const tile = element('a', 'journal-tile');
      tile.href = bookUrl(book.id);
      const copy = element('div');
      const place = findPlace(book.placeId);
      copy.append(
        element('h2', '', book.title),
        element('p', '', [place?.name || book.placeName, book.pageCount + ' 页', book.shared ? '共同手账' : ''].filter(Boolean).join(' · '))
      );
      tile.append(icon('book'), copy);
      const wrap = element('div','journal-book-card');
      wrap.append(tile);
      const actions=element('div','journal-book-actions');
      const edit=element('a','coauthor-button','继续编辑');
      edit.href=journalUrl(book.id);
      edit.setAttribute('aria-label','继续编辑'+book.title);
      actions.append(edit);
      if (!$('journal-account').hidden && book.id !== journalStore.legacyId) {
        const invite=element('a','coauthor-button','一起写');
        invite.href=journalUrl(book.id)+'&invite=1';
        invite.setAttribute('aria-label','一起写'+book.title);
        actions.append(invite);
      }
      wrap.append(actions);
      grid.append(wrap);
    }
  }

  function renderSearch() {
    clearTimeout(searchTimer);
    searchRequest?.abort();
    const revision = ++searchRevision;
    if ($('place-search').hidden) return;
    const choices = $('search-results');
    choices.replaceChildren();
    const query = $('place-query').value.trim();
    const terms = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
    const hits = mapPlaces().sort(byVisit).reverse().filter(place => {
      const trip = findTrip(place.tripId);
      const haystack = [place.name, place.nameEn, place.country, place.region, place.title, place.story, trip?.name].join(' ').toLocaleLowerCase();
      return terms.every(term => haystack.includes(term));
    }).slice(0, query ? 4 : 5);
    for (const place of hits) {
      const item = action(place.name, 'search-select', null, () => selectPlace(place.id, { explore: true }));
      item.append(element('small', '', [place.region || place.country, '已记录'].filter(Boolean).join(' · ')));
      choices.append(item);
    }
    if (!query) return;
    const cityName = query.replace(/市$/, '');
    const cities = map.chinaCities.filter(city => city.name === cityName || cityName.length > 1 && city.name.startsWith(cityName))
      .sort((first, second) => Number(second.name === cityName) - Number(first.name === cityName) || first.rank - second.rank).slice(0, 5);
    for (const city of cities) {
      if (hits.some(place => place.name === city.name)) continue;
      const item = action(city.name, 'search-select', null, () => previewLocation(cityLocation(city)));
      item.append(element('small', '', '城市 · 在地图查看'));
      choices.append(item);
    }
    const resultsList = element('div');
    const status = element('p', '', '正在查找地点…');
    status.setAttribute('role', 'status');
    const retry = action('重试在线搜索', 'search-retry', null, () => {
      renderSearch();
      $('place-query').focus();
    });
    retry.hidden = true;
    choices.append(resultsList, status, retry, action('在地图上手动选点', 'search-manual', 'pin', () => startPicking()));
    const service = window.TravelAtlasPlaceSearch;
    const useAMap = Boolean(window.TravelAMapPlaces) && location.protocol !== 'file:'
      && document.querySelector('meta[name="atlas-amap-service"]')?.content !== 'off';
    const request = new AbortController();
    searchRequest = request;
    const hasLocalResults = () => hits.length > 0 || cities.length > 0 || resultsList.childElementCount > 0;
    const paint = (results, { pending = 0, failures = 0, completed = 0, localFailed = false } = {}) => {
      if (revision !== searchRevision) return;
      if (!resultsList.contains(document.activeElement)) {
        resultsList.replaceChildren();
        for (const place of results) {
          const row = element('div', 'search-result-row');
          const inspectPlace = () => previewLocation(place);
          const choose = action(place.name, 'search-select', null, inspectPlace);
          choose.append(element('small', '', [place.region || place.address, place.category].filter(Boolean).join(' · ')));
          const inspect = action('', 'search-locate', 'pin', inspectPlace);
          inspect.setAttribute('aria-label', '在地图查看 ' + place.name);
          inspect.title = '在地图查看';
          row.append(choose, inspect);
          resultsList.append(row);
        }
      }
      const found = hasLocalResults() || results.length > 0;
      retry.hidden = pending > 0 || failures === 0;
      if (pending) {
        status.textContent = found ? '已显示部分结果，正在查找更多地点…' : '正在查找在线地点…';
        status.hidden = false;
      } else if (failures) {
        status.textContent = found
          ? '部分在线来源暂时不可用，已显示可用结果。'
          : '在线搜索暂时不可用，可重试，或在地图上手动选点。';
        status.hidden = false;
      } else if (found) {
        status.hidden = true;
      } else if (localFailed) {
        status.textContent = '地点索引暂时不可用，可重试在线搜索，或在地图上手动选点。';
        status.hidden = false;
      } else if (completed) {
        status.textContent = '未找到匹配地点，可补充省市，或在地图上手动选点。';
        status.hidden = false;
      } else {
        status.textContent = [...query].length < 2 ? '请输入至少两个字符，或在地图上手动选点。' : '暂无匹配地点，可在地图上手动选点。';
        status.hidden = false;
      }
      map.invalidate();
    };
    searchTimer = setTimeout(async () => {
      if ([...query].length < 2) {
        paint([], { completed: 1 });
        return;
      }
      const amapTask = useAMap
        ? Promise.resolve().then(() => window.TravelAMapPlaces.search(query)).then(results => ({ results, failed: false }), () => ({ results: [], failed: true }))
        : null;
      let local = [];
      let localFailed = false;
      try {
        local = await service.local(query);
      } catch {
        localFailed = true;
      }
      if (revision !== searchRevision) return;
      const indexed = service.rank(query, local);
      const exactCity = cities.some(city => city.name === cityName);
      const exactLocal = exactCity || service.exact(query, indexed);
      const remoteTasks = [];
      if (amapTask) remoteTasks.push(amapTask);
      if (!exactLocal) {
        remoteTasks.push(service.open(query, request.signal)
          .then(results => ({ results, failed: false }), () => ({ results: [], failed: true })));
      }
      let merged = [...indexed];
      let pending = remoteTasks.length;
      let failures = 0;
      let completed = 0;
      paint(merged, { pending, failures, completed, localFailed });
      if (!remoteTasks.length) {
        paint(merged, { failures: 0, completed: 1, localFailed });
        return;
      }
      for (const task of remoteTasks) {
        task.then(result => {
          if (revision !== searchRevision || request.signal.aborted) return;
          pending--;
          completed++;
          if (result.failed) failures++;
          else merged = service.rank(query, [...merged, ...(result.results || [])]);
          paint(merged, { pending, failures, completed, localFailed });
        });
      }
    }, 280);
    map.invalidate();
  }

  function closeSearch() {
    if ($('place-search').hidden) return;
    clearTimeout(searchTimer);
    searchRequest?.abort();
    searchRevision++;
    $('place-search').hidden = true;
    $('search-open').setAttribute('aria-expanded', 'false');
    map.invalidate();
  }

  function openSearch() {
    toggleTrips(false);
    $('place-search').hidden = false;
    $('search-open').setAttribute('aria-expanded', 'true');
    renderSearch();
    $('place-query').focus();
    void map.connectOnline();
    map.invalidate();
  }

  function toggleTrips(open) {
    if ($('trip-drawer').hidden === !open) return;
    $('trip-drawer').hidden = !open;
    $('toggle-trips').setAttribute('aria-expanded', String(open));
    map.invalidate();
    if (open) closeSearch();
  }

  function setArtworkView(enabled) {
    const button = $('artwork-view');
    if (button.getAttribute('aria-pressed') === String(enabled)) return;
    button.setAttribute('aria-pressed', String(enabled));
    button.title = enabled ? '恢复地名和足迹' : '观画 · 隐藏地名和足迹';
    if (enabled) map.reset();
    map.setArtworkView(enabled);
  }

  function setMapScope(scope) {
    setArtworkView(false);
    $('artwork-view').hidden = scope !== 'china';
    for (const button of document.querySelectorAll('[data-map-scope]')) {
      button.setAttribute('aria-pressed', String(button.dataset.mapScope === scope));
    }
    map.setScope(scope);
  }

  function option(value, label) {
    const item = element('option', '', label);
    item.value = value;
    return item;
  }

  function localToday() {
    const now = new Date();
    return [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(value => String(value).padStart(2, '0')).join('-');
  }

  function openPlaceDialog(place) {
    state.editing = place;
    placeForm.reset();
    formError('place-error');
    const fields = placeForm.elements;
    fields.tripId.replaceChildren(option('', '未归属旅行'), ...state.trips.map(trip => option(trip.id, trip.name)));
    fields.tripId.value = place.tripId || '';
    for (const name of ['name', 'country', 'title', 'story', 'lat', 'lng']) fields[name].value = place?.[name] ?? '';
    fields.date.value = place?.date || localToday();
    $('remove-photo-row').hidden = !place?.photo;
    $('delete-place').hidden = false;
    $('place-dialog').showModal();
  }

  function startPicking(editing = null) {
    setArtworkView(false);
    state.editing = editing;
    $('place-dialog').close();
    showPage('atlas');
    closeSearch();
    closeDetail();
    toggleTrips(false);
    $('atlas-view').classList.add('is-picking');
    state.picking = true;
    map.setPicking(true);
    const banner = $('pick-banner');
    banner.firstElementChild.setAttribute('aria-live', 'polite');
    banner.firstElementChild.textContent = $('atlas-view').dataset.mapMode === 'art'
      ? '先在画卷上选择大致区域' : '点击地图上的准确位置';
    banner.hidden = false;
  }

  function finishPicking(point, reopenEdit = true) {
    pickRevision++;
    state.picking = false;
    $('atlas-view').classList.remove('is-picking');
    map.setPicking(false);
    $('pick-banner').hidden = true;
    if (state.editing && reopenEdit) {
      if (point) {
        placeForm.elements.lat.value = Number(point.lat.toFixed(5));
        placeForm.elements.lng.value = Number(point.lng.toFixed(5));
      }
      $('place-dialog').showModal();
      $('pick-location').focus();
    }
  }

  async function choosePoint(point) {
    if (state.creating) return;
    if (point.approximate) {
      if (!state.picking) startPicking();
      const revision = ++pickRevision;
      $('pick-banner').firstElementChild.textContent = '正在打开该区域的详细地图…';
      const opened = await exploreLocation(point, { picking: true, allowFallback: true, isCurrent: () => revision === pickRevision });
      if (revision === pickRevision) {
        if (!opened) $('pick-banner').firstElementChild.textContent = '暂时无法打开街道地图';
        else if (map.container.dataset.mode !== 'art') $('pick-banner').firstElementChild.textContent = '点击地图上的准确位置';
      }
      return;
    }
    if (state.picking && state.editing) {
      finishPicking(point);
      return;
    }
    if (!state.picking) startPicking();
    const revision = ++pickRevision;
    $('pick-banner').firstElementChild.textContent = '正在识别所选位置…';
    const china = map.onChinaLand(point, true);
    const match = china && map.roadSource === 'amap' ? await window.TravelAMapPlaces?.reverse?.(point).catch(() => null) : null;
    if (revision !== pickRevision) return;
    finishPicking(null, false);
    const name = match?.name || '地图选点 ' + point.lat.toFixed(5) + ', ' + point.lng.toFixed(5);
    await createLocationJournal({ ...point, country: china ? '中国' : '', ...match, name });
  }

  function matchingPlace(place) {
    const name = (place.originalName || place.name).normalize('NFKC').replace(/\s/g, '');
    return findPlace(place.id) ?? state.places.find(old =>
      place.providerId && old.providerId === place.providerId ||
      (old.originalName || old.name).normalize('NFKC').replace(/\s/g, '') === name &&
      Math.hypot((old.lng - place.lng) * Math.cos(place.lat * Math.PI / 180), old.lat - place.lat) < .0012);
  }

  async function createLocationJournal(place, title = '', requestedContact) {
    if (state.creating) return;
    state.creating = true;
    const known = matchingPlace(place);
    const location = { name: known?.name || place.name, originalName: known?.originalName || place.originalName || place.name,
      lat: place.lat, lng: place.lng };
    if (place.openPlace || known?.openPlace) location.openPlace = true;
    for (const field of ['country', 'province', 'city', 'district', 'region', 'adcode', 'address', 'category', 'providerId']) {
      location[field] = place[field] || known?.[field] || '';
    }
    const placeId = known?.id || (location.providerId ? 'amap-' + location.providerId
      : 'geo-' + location.lng.toFixed(4) + '-' + location.lat.toFixed(4));
    if (map.onChinaLand(place, true)) void exploreLocation(place, { isCurrent: () => state.creating });
    try {
      const inviteFriend = requestedContact === undefined
        ? (journalForm.open ? ($('journal-invite-friend')?.checked ? journalForm.elements.inviteeId?.value : '') : state.defaultContact)
        : requestedContact;
      const book = await journalStore.create({
        placeId, placeName: location.name, title, date: localToday(),
        location, tripId: state.filter || known?.tripId || ''
      });
      window.location.assign(journalUrl(book.id)+(inviteFriend ? '&inviteFriend='+encodeURIComponent(inviteFriend) : ''));
    } catch {
      state.creating = false;
      announce('手账创建失败，请重试。');
    }
  }

  async function refreshAtlas() {
    const next = await data.listAtlas();
    state.trips = next.trips.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.name.localeCompare(b.name));
    state.legacyPlaces = next.places;
    state.hiddenFootprints = new Set(next.hiddenFootprints);
    reconcilePlaces();
  }

  function reconcilePlaces() {
    const places = new Map(state.legacyPlaces.map(place => [place.id, { ...place, visits: [] }]));
    const namedPlaces = new Set();
    for (const book of state.journals) {
      if (!book.placeId) continue;
      const stored = book.location;
      let place = places.get(book.placeId);
      if (!place && stored) {
        place = { ...stored, id: book.placeId, visits: [], date: book.date, tripId: book.tripId,
          createdAt: book.createdAt, updatedAt: book.updatedAt };
        places.set(place.id, place);
      }
      if (!place) continue;
      place.visits.push(book);
      if (stored) {
        if (!namedPlaces.has(book.placeId) && stored.name) {
          place.name=stored.name;
          namedPlaces.add(book.placeId);
        }
        for (const field of ['providerId', 'province', 'region']) place[field] ||= stored[field];
      }
    }
    state.places = [...places.values()];
    if (state.filter && !findTrip(state.filter)) state.filter = '';
    if (state.selected && (!findPlace(state.selected) || state.hiddenFootprints.has(state.selected))) closeDetail();
    renderStats();
    renderTrips();
    renderMap();
    renderSearch();
    if (state.page === 'journals') renderJournals();
  }

  async function refreshJournals() {
    const local = await journalStore.list();
    const service = window.JournalCollab;
    const accountButton = $('journal-account');
    let account;
    let shared = [];
    let people = {contacts:[],defaultContact:null};
    if (service?.configured) {
      try {
        account = await service.user();
        if (account) {
          [shared,people] = await Promise.all([
            service.request('books', {signal:AbortSignal.timeout(5000)}),
            service.request('contacts', {signal:AbortSignal.timeout(5000)}).catch(()=>people)
          ]);
        }
      } catch { announce('暂时无法读取共创手账。'); }
      accountButton.hidden = !(account || await service.available());
      accountButton.textContent = account ? account.name + ' · 共创' : '共创账户';
    }
    const ids = new Set(shared.map(book => book.id));
    state.contacts = people.contacts;
    state.defaultContact = people.defaultContact;
    state.journals = [...shared,...local.filter(book => !book.shared && !ids.has(book.id))]
      .sort((a,b) => (b.updatedAt ?? '').localeCompare(a.updatedAt ?? ''));
    reconcilePlaces();
    const selected = findPlace(state.selected);
    if (selected) renderDetail(selected, false);
  }

  function openTripDialog() {
    tripForm.reset();
    formError('trip-error');
    $('trip-dialog').showModal();
  }

  function openJournalDialog(place = null) {
    journalForm.reset();
    const selector = journalForm.elements.placeId;
    selector.replaceChildren(option('', '自由手账'), ...state.places.map(stop => option(stop.id, stop.name)));
    selector.value = place?.id || '';
    journalForm.elements.title.value = place ? place.name + '手记' : '';
    let inviteRow=$('journal-invite-row');
    inviteRow?.remove();
    inviteRow=null;
    if(state.contacts.length && !inviteRow){
      inviteRow=element('label','field-wide check-label');
      inviteRow.id='journal-invite-row';
      const checkbox=element('input');
      checkbox.id='journal-invite-friend';
      checkbox.type='checkbox';
      checkbox.defaultChecked=Boolean(state.defaultContact);
      const caption=element('span','','创建后寄给默认共创伙伴');
      inviteRow.append(checkbox,caption);
      const input=document.createElement('select');
      input.name='inviteeId';
      input.setAttribute('aria-label','新手账邀请给');
      for(const person of state.contacts)input.append(option(person.id,person.name));
      input.value=state.defaultContact||state.contacts[0].id;
      checkbox.addEventListener('change',()=>{input.disabled=!checkbox.checked;});
      checkbox.checked=checkbox.defaultChecked;
      input.disabled=!checkbox.checked;
      inviteRow.append(input);
      journalForm.querySelector('.form-grid').append(inviteRow);
    }
    formError('journal-error');
    $('journal-dialog').showModal();
  }

  function renderTripColors() {
    const colorNames = ['砖红', '松绿', '赭黄', '靛蓝', '梅紫'];
    for (const [index, color] of data.tripColors.entries()) {
      const input = element('input');
      input.type = 'radio';
      input.name = 'color';
      input.value = color;
      input.defaultChecked = index === 0;
      input.setAttribute('aria-label', colorNames[index] || color);
      const label = element('label');
      label.style.setProperty('--trip-color', color);
      label.append(input, element('span'));
      $('trip-colors').append(label);
    }
  }

  function bindEvents() {
    $('nav-map').href = location.pathname;
    $('nav-map').addEventListener('click', event => {
      event.preventDefault();
      if (state.picking) finishPicking(null, false);
      showPage('atlas');
      closeDetail();
      filterTrip('');
    });
    $('nav-journals').addEventListener('click', event => {
      event.preventDefault();
      if (!state.picking) showPage('journals');
    });
    $('add-place').addEventListener('click', () => { if (!state.picking) startPicking(); });
    $('add-trip').addEventListener('click', () => { if (!state.picking) openTripDialog(); });
    $('new-journal').addEventListener('click', () => openJournalDialog());
    $('toggle-trips').addEventListener('click', () => {
      if (!state.picking) {
        setArtworkView(false);
        toggleTrips($('trip-drawer').hidden);
      }
    });
    $('clear-filter').addEventListener('click', () => filterTrip(''));
    $('clear-footprints').addEventListener('click', () => {
      const places = mapPlaces();
      if (places.length) confirmFootprintRemoval(places, '清除地图足迹',
        '地图和旅行路线中的 ' + places.length + ' 处足迹都会移除。');
    });
    $('restore-footprints').addEventListener('click', async event => {
      const button = event.currentTarget;
      button.disabled = true;
      try {
        await data.setFootprintsHidden(state.hiddenFootprints, false);
        await refreshFootprints();
        announce('已恢复地图足迹。');
      } catch {
        announce('足迹恢复失败，请重试。');
      } finally {
        button.disabled = false;
      }
    });
    $('zoom-in').addEventListener('click', () => map.zoom(1.35));
    $('zoom-out').addEventListener('click', () => map.zoom(1 / 1.35));
    $('reset-map').addEventListener('click', () => { closeDetail(); map.reset(); });
    $('artwork-view').addEventListener('click', () => {
      if (state.picking) return;
      closeDetail();
      setArtworkView($('artwork-view').getAttribute('aria-pressed') !== 'true');
    });
    for (const button of document.querySelectorAll('[data-map-scope]')) {
      button.addEventListener('click', () => {
        if (state.picking) return;
        closeDetail();
        if (state.filter && button.dataset.mapScope === 'china' && !visiblePlaces().some(place => map.onChinaLand(place, true))) {
          state.filter = '';
          renderTrips();
          renderMap();
          renderSearch();
        }
        setMapScope(button.dataset.mapScope);
      });
    }
    $('search-open').addEventListener('click', () => {
      if (state.picking) return;
      if ($('place-search').hidden) openSearch();
      else closeSearch();
    });
    $('place-query').addEventListener('input', renderSearch);
    $('place-query').addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.isComposing) {
        event.preventDefault();
        $('search-results').querySelector('.search-select')?.click();
      }
    });
    document.addEventListener('click', event => {
      // Retry rebuilds its button before this click reaches document.
      if (!event.composedPath().includes($('place-search')) && !event.target.closest('.map-tools')) closeSearch();
      if (!event.target.closest('.atlas-index')) toggleTrips(false);
    });
    document.querySelectorAll('[data-close]').forEach(button => {
      button.addEventListener('click', () => $(button.dataset.close).close());
    });
    document.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      if (state.picking) finishPicking();
      else if (!$('place-search').hidden) {
        closeSearch();
        $('search-open').focus();
      } else if (!$('trip-drawer').hidden) {
        toggleTrips(false);
        $('toggle-trips').focus();
      } else closeDetail();
    });
    window.addEventListener('popstate', applyAddress);
    window.addEventListener('hashchange', applyAddress);
    window.addEventListener('pageshow', event => {
      if (event.persisted) {
        state.creating = false;
        Promise.all([refreshAtlas(), refreshJournals()]).then(applyAddress)
          .catch(() => announce('暂时无法读取手账。'));
      }
    });
    if (typeof BroadcastChannel === 'function') {
      updates = new BroadcastChannel('travel-journal-changes');
      updates.onmessage = event => {
        if (event.data === 'footprints') void refreshAtlas().then(applyAddress).catch(() => announce('暂时无法读取旅行足迹。'));
        else void refreshJournals().catch(() => announce('暂时无法读取手账。'));
      };
    }
    $('pick-location').addEventListener('click', () => startPicking(state.editing));
    $('cancel-pick').addEventListener('click', () => finishPicking());
    $('delete-place').addEventListener('click', () => {
      const target = state.editing;
      if (!target) return;
      const linkedLocation = Boolean(target.visits?.some(book => book.location));
      confirmRemoval('删除地点', '「' + target.name + '」的旧版地点资料将删除，地图足迹将移除。已有的手账仍可从手账架打开。', async () => {
        await data.deletePlace(target.id, linkedLocation);
        $('place-dialog').close();
        closeDetail();
        await refreshFootprints();
        announce('地点已删除。');
      }, 'place-error');
    });
    $('delete-dialog').addEventListener('close', async () => {
      const removal = pendingRemoval;
      pendingRemoval = null;
      if ($('delete-dialog').returnValue !== 'delete' || !removal) return;
      try {
        await removal.apply();
      } catch (error) {
        const message = error.message || '足迹移除失败，请重试。';
        if (removal.errorField) formError(removal.errorField, message);
        else announce(message);
      }
    });
    placeForm.addEventListener('submit', savePlace);
    tripForm.addEventListener('submit', saveTrip);
    journalForm.addEventListener('submit', saveJournal);
  }

  async function savePlace(event) {
    event.preventDefault();
    formError('place-error');
    $('save-place').disabled = true;
    const fields = placeForm.elements;
    const previous = state.editing;
    try {
      const file = fields.photo.files[0];
      let photo = fields.removePhoto.checked ? '' : previous?.photo || '';
      if (file) photo = await data.preparePhoto(file);
      const place = await data.savePlace({
        id: previous?.id,
        tripId: fields.tripId.value,
        name: fields.name.value,
        country: fields.country.value,
        date: fields.date.value,
        title: fields.title.value,
        story: fields.story.value,
        lat: fields.lat.valueAsNumber,
        lng: fields.lng.valueAsNumber,
        photo
      });
      $('place-dialog').close();
      await refreshAtlas();
      selectPlace(place.id);
      announce(previous ? '地点已更新。' : '已点亮 ' + place.name + '。');
    } catch (error) {
      formError('place-error', error.message || '地点保存失败。');
    } finally {
      $('save-place').disabled = false;
    }
  }

  async function saveTrip(event) {
    event.preventDefault();
    formError('trip-error');
    $('save-trip').disabled = true;
    try {
      const trip = await data.createTrip({
        name: tripForm.elements.name.value,
        color: tripForm.elements.color.value
      });
      $('trip-dialog').close();
      await refreshAtlas();
      filterTrip(trip.id);
      announce('已创建旅行。');
    } catch (error) {
      formError('trip-error', error.message || '旅行创建失败。');
    } finally {
      $('save-trip').disabled = false;
    }
  }

  async function saveJournal(event) {
    event.preventDefault();
    formError('journal-error');
    $('save-journal').disabled = true;
    try {
      const place = findPlace(journalForm.elements.placeId.value);
      if (place) {
        const inviteFriend=$('journal-invite-friend')?.checked ? journalForm.elements.inviteeId?.value : '';
        await createLocationJournal(place, journalForm.elements.title.value, inviteFriend);
        return;
      }
      const inviteFriend=$('journal-invite-friend')?.checked ? journalForm.elements.inviteeId?.value : '';
      const book = await journalStore.create({
        title: journalForm.elements.title.value
      });
      location.assign(journalUrl(book.id)+(inviteFriend ? '&inviteFriend='+encodeURIComponent(inviteFriend) : ''));
    } catch (error) {
      formError('journal-error', error.message || '手账创建失败。');
    } finally {
      $('save-journal').disabled = false;
    }
  }

  async function start() {
    bindEvents();
    $('journal-account').addEventListener('click', () => {
      void window.JournalCollabUI.showAccount().catch(error => announce(error.message));
    });
    window.addEventListener('journal-account', () => {
      void refreshJournals().catch(() => announce('暂时无法读取手账。'));
    });
    window.JournalCollabUI.startInboxNotifications();
    renderTripColors();
    try {
      await refreshAtlas();
    } catch {
      reconcilePlaces();
      announce('浏览器暂时无法读取旅行足迹。', true);
    }
    try { await refreshJournals(); }
    catch { announce('暂时无法读取本地手账。', true); }
    applyAddress();
  }

  start();
})();
