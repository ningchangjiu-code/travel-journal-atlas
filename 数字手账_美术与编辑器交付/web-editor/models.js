'use strict';

function createJournalModel(catalog) {
  const templates = new Map(catalog.templates.map(template => [template.id, template]));
  const center = {x:50,y:50,zoom:1};
  const clone = structuredClone;

  function instantiateLayer(source) {
    const material = source.assetId && catalog.assets[source.assetId];
    return clone(material ? {...material.props,...source} : source);
  }

  function createPage(templateId) {
    const template = templates.get(templateId);
    if (!template) throw new Error('找不到该模板');
    return {
      schemaVersion:2,
      templateId,
      background:clone({...template.background,assetId:template.backgroundAsset}),
      layers:template.layers.map(instantiateLayer)
    };
  }

  function createPreview(templateId) {
    const template = templates.get(templateId);
    const doc = createPage(templateId);
    const preview = template.preview;
    for (const layer of doc.layers) {
      if (preview.photos[layer.id]) Object.assign(layer,clone(preview.photos[layer.id]));
      if (preview.text[layer.id]) layer.text = preview.text[layer.id];
      if (preview.covers[layer.id]) layer.asset = preview.covers[layer.id];
    }
    return doc;
  }

  function materialLayer(assetId, width, height, id) {
    const asset = catalog.assets[assetId];
    if (!asset || asset.type === 'background') throw new Error('找不到可添加的素材');
    const size = Math.min(1,width * .45 / asset.w,height * .46 / asset.h);
    const w = Math.max(8,Math.round(asset.w * size));
    const h = Math.max(8,Math.round(asset.h * size));
    return instantiateLayer({id,assetId,type:asset.type,name:asset.name,
      x:Math.round((width-w)/2),y:Math.round((height-h)/2),w,h,angle:0});
  }

  function blankLayer(kind, width, height, id) {
    const w = Math.round(width * .32);
    const h = Math.round(height * (kind === 'photo' ? .23 : .11));
    const common = {id, type:kind, x:Math.round((width-w)/2), y:Math.round((height-h)/2), w,h,angle:0};
    if (kind === 'photo') return {...common,name:'旅行照片',asset:null,crop:{...center},
      frame:{variant:'polaroid',inset:[10,10,18,10]}};
    return {...common,name:'手写文字',text:'写下这一刻',variant:'entry',fontSize:32,color:'#435243'};
  }

  function backgroundFor(assetId, holes) {
    const asset = catalog.assets[assetId];
    if (asset?.type !== 'background') throw new Error('找不到该背景');
    return clone({...asset.props,assetId,holes});
  }

  function numberIn(value,fallback,min,max) {
    return typeof value === 'number' && Number.isFinite(value) ? Math.min(max,Math.max(min,value)) : fallback;
  }

  function normalText(value,fallback,maxLength) {
    return typeof value === 'string' ? value.slice(0,maxLength) : fallback;
  }

  function normalColor(value,fallback) {
    return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value : fallback;
  }

  function normalAsset(value,fallback) {
    if (value === null) return null;
    if (typeof value !== 'string') return fallback;
    if (Object.hasOwn(catalog.images,value) || (value.length < 16 * 1024 * 1024
      && /^data:image\/(?:jpeg|png|webp);base64,[a-zA-Z0-9+/=]+$/.test(value))) return value;
    return fallback;
  }

  function parseProject(data) {
    const template = templates.get(data?.templateId);
    const sourceVersion = data?.schemaVersion;
    if (!template || (sourceVersion !== 2 && !(sourceVersion === 1 && template.id === 'spring-outing'))
      || !Array.isArray(data.layers) || data.layers.length > 500) throw new Error('请选择有效的手账工程文件');
    const original = createPage(template.id);
    const lookups = new Map(original.layers.map(layer => [layer.id,layer]));
    const config = data.background ?? {};
    const stock = catalog.assets[config.assetId]?.type === 'background'
      ? backgroundFor(config.assetId,original.background.holes) : original.background;
    const holes = config.holes;
    const background = {...stock,
      color:normalColor(config.color,stock.color),
      asset:normalAsset(config.asset,stock.asset),
      holes:typeof holes === 'boolean' || holes === 'rings' || holes === 'full' ? holes : stock.holes
    };
    const seen = new Set();
    const layers = data.layers.map(item => {
      if (!item || typeof item.id !== 'string' || !/^[a-z0-9-]{1,96}$/i.test(item.id) || seen.has(item.id)) {
        throw new Error('工程包含无效的图层编号');
      }
      const blankType = /^(photo|text)-[a-f0-9-]+$/.exec(item.id)?.[1];
      const base = lookups.get(item.id)
        ?? (typeof item.copyOf === 'string' ? lookups.get(item.copyOf) : null)
        ?? (catalog.assets[item.assetId] && catalog.assets[item.assetId].type !== 'background'
          ? materialLayer(item.assetId,template.width,template.height,item.id) : null)
        ?? (blankType ? blankLayer(blankType,template.width,template.height,item.id) : null);
      if (!base || item.type !== base.type) throw new Error('工程包含无效的图层');
      seen.add(item.id);
      const layer = clone(base);
      layer.id = item.id;
      if (blankType === 'text' && item.name === '信纸文字') layer.name = item.name;
      if (item.copyOf && lookups.has(item.copyOf)) layer.copyOf=item.copyOf;
      layer.x = numberIn(item.x,base.x,-template.width * 2,template.width * 2);
      layer.y = numberIn(item.y,base.y,-template.height * 2,template.height * 2);
      layer.w = numberIn(item.w,base.w,1,template.width * 2);
      layer.h = numberIn(item.h,base.h,1,template.height * 2);
      layer.angle = numberIn(item.angle,base.angle,-360,360);
      if ('asset' in base) layer.asset = normalAsset(item.asset,base.asset);
      for (const field of ['text','title','artist']) {
        if (typeof base[field] === 'string') layer[field] = normalText(item[field],base[field],field==='text'?800:200);
      }
      if (base.fontSize) {
        layer.fontSize = numberIn(item.fontSize,base.fontSize,10,240);
        layer.color = normalColor(item.color,base.color);
      }
      if (base.crop || base.type === 'photo' || base.type === 'stamp') {
        const defaults = base.crop ?? center;
        layer.crop = {
          x:numberIn(item.crop?.x,defaults.x,0,100),
          y:numberIn(item.crop?.y,defaults.y,0,100),
          zoom:numberIn(item.crop?.zoom,defaults.zoom,1,3)
        };
      }
      if (base.frame?.slots) {
        layer.slotImages = {};
        for (const slot of base.frame.slots) {
          const value = item.slotImages?.[slot.id];
          const asset = normalAsset(value?.asset,null);
          if (!asset) continue;
          layer.slotImages[slot.id] = {asset,crop:{
            x:numberIn(value.crop?.x,50,0,100),
            y:numberIn(value.crop?.y,50,0,100),
            zoom:numberIn(value.crop?.zoom,1,3)
          }};
        }
      }
      if (base.items) layer.items = base.items.map((entry,index) => {
        const edited = item.items?.[index];
        return {text:normalText(edited?.text,entry.text,80),
          checked:typeof edited?.checked === 'boolean' ? edited.checked : entry.checked};
      });
      return layer;
    });
    return {...original,background,layers};
  }

  return {templates,createPage,createPreview,instantiateLayer,materialLayer,blankLayer,backgroundFor,parseProject,numberIn};
}

if (typeof module !== 'undefined') module.exports = {createJournalModel};
