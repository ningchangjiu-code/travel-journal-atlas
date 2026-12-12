import { useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot } from 'react-dom/client';

const icons = {
  arrow: 'M4 12h15m-6-6 6 6-6 6',
  book: 'M4 19V5c0-1.1.9-2 2-2h13v16H6a2 2 0 1 0 0 4h13M4 19c.5-.7 1.1-1 2-1h13M8 7h7m-7 4h5',
  chevron: 'm9 6 6 6-6 6',
  close: 'm6 6 12 12M18 6 6 18',
  edit: 'M5 19l4-.7 10-10a2.4 2.4 0 0 0-3.4-3.4l-10 10L5 19Zm9-12 3 3',
  map: 'm3 6 6-3 6 3 6-3v15l-6 3-6-3-6 3V6Zm6-3v15m6-12v15',
  minus: 'M5 12h14',
  photo: 'M3 4h18v16H3zm2 14 5-5 3 3 3-4 5 5M9 9h.1',
  pin: 'M19 10c0 5-7 10-7 10S5 15 5 10a7 7 0 1 1 14 0Zm-7-2a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
  plus: 'M12 5v14M5 12h14',
  reset: 'M12 2v3m0 14v3M2 12h3m14 0h3M12 6a6 6 0 1 0 0 12 6 6 0 0 0 0-12Z',
  route: 'M7 17h8a3 3 0 0 0 0-6H9a2 2 0 0 1 0-4h8M5 15a2 2 0 1 0 0 4 2 2 0 0 0 0-4Zm14-10a2 2 0 1 0 0 4 2 2 0 0 0 0-4Z',
  search: 'M15 15l4 4m-3-8.5a5.5 5.5 0 1 0-11 0 5.5 5.5 0 0 0 11 0Z'
};

function Icon({ name }: { name: keyof typeof icons }) {
  return <svg className="icon" aria-hidden="true"><use href={'#icon-' + name}/></svg>;
}

function AtlasShell() {
  return <>
    <svg className="symbols" aria-hidden="true">
      {Object.entries(icons).map(([name, path]) =>
        <symbol key={name} id={'icon-' + name} viewBox="0 0 24 24"><path d={path}/></symbol>)}
    </svg>
    <header className="atlas-header">
      <div className="header-inner">
        <a className="atlas-brand" href="index.html" aria-label="旅途手记首页">
          <span className="brand-seal" aria-hidden="true">旅</span><strong>旅途手记</strong>
        </a>
        <nav className="page-nav" aria-label="主导航">
          <a id="nav-map" href="index.html" aria-current="page">山河长卷</a>
          <a id="nav-journals" href="#journals">我的手账</a>
        </nav>
        <button className="button button-dark header-action" id="add-place" type="button"><Icon name="plus"/><span>选地点写手账</span></button>
      </div>
    </header>
    <main className="site-main">
      <section id="atlas-view" aria-label="山河长卷">
        <div className="atlas-layout">
          <div className="map-workspace" id="map-workspace" aria-label="地图与地点回忆">
            <div className="map-stage">
              <div id="world-map" className="world-map" aria-describedby="map-keys"/>
              <p className="visually-hidden" id="map-keys">方向键移动，加减键缩放，Home 键返回全览。按回车选择中心位置，或使用地图工具中的城市列表。</p>
              <div className="map-discovery" role="group" aria-label="探索地点">
                <div className="map-scope" role="group" aria-label="地图范围">
                  <button type="button" data-map-scope="china" aria-pressed="true">中国</button>
                  <button type="button" data-map-scope="world" aria-pressed="false" hidden>世界</button>
                </div>
                <label className="city-browser" hidden>
                  <Icon name="map"/><span>看城市</span><Icon name="chevron"/>
                  <select id="map-cities" aria-label="探索当前地图上的城市" defaultValue="">
                    <option disabled value="">选择城市</option>
                  </select>
                </label>
                <div className="map-tools">
                  <button type="button" className="map-search-button" id="search-open" aria-label="搜索地点" aria-expanded="false" aria-controls="place-search"><Icon name="search"/><span>搜索地点</span></button>
                  <section id="place-search" className="map-search" aria-label="搜索地点与足迹" hidden>
                    <label htmlFor="place-query" className="visually-hidden">搜索城市、村庄或景点</label>
                    <input id="place-query" type="search" maxLength={100} placeholder="搜索城市、村庄或景点" autoComplete="off"/>
                    <div className="search-results" id="search-results"/>
                  </section>
                </div>
              </div>
              <span id="map-feedback" className="map-feedback" role="status" aria-live="polite" aria-atomic="true"/>
              <div className="pick-banner" id="pick-banner" hidden><span>在地图上选择一个位置</span><button type="button" id="cancel-pick" className="quiet-button">取消</button></div>
              <div className="map-controls" role="group" aria-label="地图控制">
                <button type="button" id="zoom-in" title="放大地图" aria-label="放大地图"><Icon name="plus"/></button>
                <button type="button" id="zoom-out" title="缩小地图" aria-label="缩小地图"><Icon name="minus"/></button>
                <button type="button" id="reset-map" title="回到地图全览" aria-label="回到地图全览"><Icon name="reset"/></button>
                <button type="button" id="artwork-view" title="观画 · 隐藏地名和足迹" aria-label="观画" aria-pressed="false"><Icon name="photo"/></button>
              </div>
              <div className="map-scale" id="map-scale" aria-hidden="true"/>
              <div className="map-caption">
                <span id="map-attribution">Natural Earth · 地形数据</span>
                <span id="map-street-attribution" hidden>
                  <a href="https://openfreemap.org/">OpenFreeMap</a>{' © '}
                  <a href="https://openmaptiles.org/">OpenMapTiles</a>{' © '}
                  <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>
                </span>
                <a href="assets/travel/credits.html">图源</a>
              </div>
            </div>
            <aside id="place-detail" className="place-detail" aria-label="地点回忆" hidden/>
          </div>
          <section className="atlas-intro" aria-labelledby="atlas-title">
            <h1 id="atlas-title">行旅山河</h1>
            <p className="intro-text"><span>点城市探索</span><span>点足迹回忆</span></p>
          </section>
          <div className="atlas-index">
            <button className="atlas-index-toggle" type="button" id="toggle-trips" aria-controls="trip-drawer" aria-expanded="false"><Icon name="route"/><span>旅行路线</span></button>
            <p className="atlas-stats"><span id="place-count">—</span> 处足迹 <span className="stats-divider">·</span> <span id="trip-count">—</span> 段旅行</p>
            <section className="atlas-trips" id="trip-drawer" aria-label="旅行路线" hidden>
              <div className="trips-head"><button type="button" id="clear-filter" className="quiet-button" hidden>查看全部</button><button id="add-trip" className="quiet-button add-trip" type="button"><Icon name="plus"/>新建旅行</button></div>
              <div id="trip-list" className="trip-list"/>
              <div className="footprint-actions">
                <button type="button" id="clear-footprints" className="quiet-button footprint-remove" hidden>清除地图足迹</button>
                <button type="button" id="restore-footprints" className="quiet-button" hidden>恢复已移除足迹</button>
              </div>
            </section>
          </div>
        </div>
      </section>
      <section id="journals-view" className="journals-view" aria-labelledby="journals-title" hidden>
        <div className="section-heading"><h1 id="journals-title">我的手账</h1><div className="coauthor-shelf"><button className="coauthor-button" id="journal-account" type="button" hidden>共创账户</button><button className="button button-dark" id="new-journal" type="button"><Icon name="plus"/>新建手账</button></div></div>
        <div className="journal-grid" id="journal-grid"/>
      </section>
      <p id="app-status" className="app-status" role="status" aria-live="polite" hidden/>
    </main>
    <AtlasDialogs/>
  </>;
}

function DialogHeading({ dialog, titleId, title }: { dialog: string; titleId: string; title: string }) {
  return <div className="dialog-heading">
    <h2 id={titleId}>{title}</h2>
    <button className="icon-button" type="button" data-close={dialog} aria-label="关闭"><Icon name="close"/></button>
  </div>;
}

function DialogActions({ dialog, submit, label, canDelete = false }: { dialog: string; submit: string; label: string; canDelete?: boolean }) {
  return <div className="dialog-actions">
    {canDelete && <button className="quiet-button delete-button" type="button" id="delete-place" hidden>删除地点</button>}
    <button className="button button-outline" type="button" data-close={dialog}>取消</button>
    <button className="button button-dark" id={submit} type="submit">{label}</button>
  </div>;
}

function AtlasDialogs() {
  return <>
    <dialog className="atlas-dialog" id="place-dialog" aria-labelledby="place-form-title">
      <form id="place-form">
        <DialogHeading dialog="place-dialog" titleId="place-form-title" title="编辑旧地点"/>
        <div className="form-grid">
          <label>地点名称<input name="name" required maxLength={60} placeholder="如 京都 · 岚山"/></label>
          <label>国家或地区<input name="country" required maxLength={50} placeholder="如 日本"/></label>
          <label>所属旅行<select name="tripId"/></label>
          <label>旅行日期<input name="date" type="date" required/></label>
          <div className="coordinate-fields">
            <label>纬度<input name="lat" type="number" min={-90} max={90} step="any" required placeholder="纬度"/></label>
            <label>经度<input name="lng" type="number" min={-180} max={180} step="any" required placeholder="经度"/></label>
            <button className="button button-outline" type="button" id="pick-location"><Icon name="pin"/>地图选点</button>
          </div>
          <label className="field-wide">回忆标题<input name="title" maxLength={80} placeholder="如 沿着桂川散步"/></label>
          <label className="field-wide">故事<textarea name="story" rows={3} maxLength={2500} placeholder="那天的天气、走过的路，或一句想记下的话。"/></label>
          <label className="field-wide photo-input"><span><Icon name="photo"/>地点照片</span><input name="photo" type="file" accept="image/*"/></label>
          <label id="remove-photo-row" className="field-wide check-label" hidden><input name="removePhoto" type="checkbox"/>移除当前照片</label>
        </div>
        <p className="form-error" id="place-error" role="alert" hidden/>
        <DialogActions dialog="place-dialog" submit="save-place" label="保存地点" canDelete/>
      </form>
    </dialog>
    <dialog className="atlas-dialog narrow-dialog" id="trip-dialog" aria-labelledby="trip-form-title">
      <form id="trip-form">
        <DialogHeading dialog="trip-dialog" titleId="trip-form-title" title="新建旅行"/>
        <div className="form-grid"><label className="field-wide">旅行名称<input name="name" maxLength={60} required placeholder="如 西南暖冬"/></label>
          <fieldset className="field-wide"><legend>路线颜色</legend><div className="color-options" id="trip-colors"/></fieldset></div>
        <p className="form-error" id="trip-error" role="alert" hidden/>
        <DialogActions dialog="trip-dialog" submit="save-trip" label="创建旅行"/>
      </form>
    </dialog>
    <dialog className="atlas-dialog narrow-dialog" id="journal-dialog" aria-labelledby="journal-form-title">
      <form id="journal-form">
        <DialogHeading dialog="journal-dialog" titleId="journal-form-title" title="新建手账"/>
        <div className="form-grid">
          <label className="field-wide">手账名称<input name="title" maxLength={80} required placeholder="给这本手账起个名字"/></label>
          <label className="field-wide">关联地点<select name="placeId"/></label>
        </div>
        <p className="form-error" id="journal-error" role="alert" hidden/>
        <DialogActions dialog="journal-dialog" submit="save-journal" label="开始创作"/>
      </form>
    </dialog>
    <dialog className="atlas-dialog narrow-dialog" id="delete-dialog" aria-labelledby="delete-title">
      <form method="dialog">
        <div className="dialog-heading"><h2 id="delete-title">删除地点</h2><button className="icon-button" type="submit" value="cancel" aria-label="关闭"><Icon name="close"/></button></div>
        <p id="delete-description"/>
        <div className="dialog-actions"><button className="button button-outline" value="cancel" autoFocus>取消</button><button className="button button-brick" id="confirm-delete" value="delete">删除地点</button></div>
      </form>
    </dialog>
  </>;
}

type Memory = {
  name: string;
  photo?: string;
  tripName: string;
  subtitle: string;
  title?: string;
  story?: string;
  coordinates: string;
  journals: { id: string; title: string; date: string; href: string; editing?: string; collaboration?: string }[];
  close: () => void;
  createJournal: () => void;
  showStreets?: () => void;
  edit?: () => void;
  remove?: () => void;
};

type PlaceGroup = {
  name: string;
  close: () => void;
  remove: () => void;
  places: { id: string; name: string; count: number; select: () => void }[];
};

function MemoryPicture({ src, name }: { src?: string; name: string }) {
  const [failed, markFailed] = useState(false);
  if (!src || failed) return null;
  return <div className="detail-photo"><img src={src} alt={name} decoding="async" onError={() => markFailed(true)}/></div>;
}

function PlaceMemory({ name, photo, tripName, subtitle, title, story, coordinates, journals, close, createJournal, showStreets, edit, remove }: Memory) {
  return <>
    <button type="button" className="icon-button detail-close" aria-label="关闭地点回忆" onClick={close}><Icon name="close"/></button>
    <MemoryPicture key={photo} src={photo} name={name}/>
    <div className="detail-body">
      <p className="detail-eyebrow"><span className="detail-seal">{tripName}</span></p>
      <h2 id="detail-title" tabIndex={-1}>{name}</h2>
      {subtitle && <p className="detail-meta">{subtitle}</p>}
      {title && <h3>{title}</h3>}
      {story && <p className="detail-story">{story}</p>}
      {journals.length > 0 && <div className="detail-journals">
        {journals.map(book => <div className="detail-journal-entry" key={book.id}><a className="detail-row detail-journal-link" href={book.href}>
          <Icon name="book"/><span>{book.title}{book.date && <small>{book.date}</small>}</span>
          <Icon name="chevron"/>
          </a>{(book.editing || book.collaboration) && <div className="detail-book-actions">
            {book.editing && <a className="coauthor-text-action" href={book.editing}>继续编辑</a>}
            {book.collaboration && <a className="coauthor-text-action" href={book.collaboration}>一起写</a>}
          </div>}</div>)}
      </div>}
      <div className="detail-actions">
        <button type="button" className="button button-dark detail-write" onClick={createJournal}><Icon name="plus"/>写一篇新手账</button>
        {showStreets && <button type="button" className="quiet-button detail-streets" onClick={showStreets}>查看街道地图<Icon name="chevron"/></button>}
      </div>
      <div className="detail-footer">
        <details className="detail-coordinates" key={name + coordinates}>
          <summary>经纬度<Icon name="chevron"/></summary>
          <p>{coordinates}</p>
        </details>
        {edit && <button type="button" className="quiet-button" onClick={edit}><Icon name="edit"/>编辑旧地点</button>}
        {remove && <button type="button" className="quiet-button footprint-remove" onClick={remove}>从地图移除</button>}
      </div>
    </div>
  </>;
}

function PlaceGroupMemory({ name, places, close, remove }: PlaceGroup) {
  return <>
    <button type="button" className="icon-button detail-close" aria-label="关闭足迹" onClick={close}><Icon name="close"/></button>
    <div className="detail-body">
      <p className="detail-eyebrow">{places.length} 处足迹</p>
      <h2 id="detail-title" tabIndex={-1}>{name}</h2>
      <div className="detail-journals">
        {places.map(place => <button type="button" className="detail-row" key={place.id} onClick={place.select}>
          <Icon name="pin"/><span>{place.name}{place.count > 0 && <small>{place.count} 篇手账</small>}</span><Icon name="chevron"/>
        </button>)}
      </div>
      <div className="detail-actions">
        <button type="button" className="quiet-button footprint-remove" onClick={remove}>移除此组足迹</button>
      </div>
    </div>
  </>;
}

const shell = document.getElementById('atlas-app');
if (!shell) throw new Error('Atlas mount point is missing');
const root = createRoot(shell);
flushSync(() => root.render(<AtlasShell/>));

const memoryPanel = document.getElementById('place-detail');
if (!memoryPanel) throw new Error('Place memory panel is missing');
const memoryRoot = createRoot(memoryPanel);

function renderMemory(memory: Memory) {
  flushSync(() => memoryRoot.render(<PlaceMemory {...memory}/>));
}

function renderPlaceGroup(group: PlaceGroup) {
  flushSync(() => memoryRoot.render(<PlaceGroupMemory {...group}/>));
}

declare global {
  interface Window {
    renderAtlasMemory: typeof renderMemory;
    renderAtlasPlaceGroup: typeof renderPlaceGroup;
  }
}
window.renderAtlasMemory = renderMemory;
window.renderAtlasPlaceGroup = renderPlaceGroup;
