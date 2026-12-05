// Extend the original catalog after rebuilding the legacy template definitions.
const curated = require('../manifests/assets.json');
const materialUrl = source => source.replace(/^assets\//, 'assets/journal/');

function extendCatalog(catalog) {
  const {images,assets,templates} = catalog;
  const categoryMap = {background:'background',paper:'notes',tape:'tape',floral:'illustration',illustration:'illustration',
    cards:'cards',stamp:'stamps',embellishment:'stamps'};
  const legacyStyles = {
    'spring-outing':['复古手绘','纸张拼贴','自然标本'],
    'botany-travel':['旅行拼贴','自然标本','纸张拼贴'],
    'floral-diary':['人物速写','花语水彩','复古手绘'],
    'spring-diary':['人物速写','花语水彩','纸张拼贴'],
    'spring-record':['复古数码','实验拼贴','韩系童趣'],
    'coast-travel':['旅行拼贴','纸张拼贴'],
    'midnight-scrapbook':['深色手账','实验拼贴','复古数码'],
    'spring-escape':['极简线稿','复古数码','纸张拼贴']
  };
  for (const asset of Object.values(assets)) {
    asset.styles = [...new Set(asset.templates.flatMap(id=>legacyStyles[id] ?? ['复古手绘']))];
    asset.category = categoryMap[asset.category] ?? asset.category;
    asset.collection = '经典手账';
  }
  for (const template of templates) template.styles = legacyStyles[template.id] ?? ['纸张拼贴'];

  for (const item of curated.items) {
    const {id,name,category,type,width,height,styles,image,slots,editorProps={}}=item;
    const props = {...editorProps};
    if (image && type!=='photo') props.asset=id;
    if (image) images[id]={name,src:materialUrl(image)};
    if (type==='photo') {
      const frameSlots = slots.map(slot=>{
        images[slot.maskId]={name:name+'遮罩',src:materialUrl(slot.mask)};
        return {id:slot.id,shape:slot.shape,rect:slot.rect,mask:slot.maskId,z:slot.z,fit:slot.fit};
      });
      props.asset=null;
      props.crop={x:50,y:50,zoom:1};
      props.frame={variant:'artwork',art:id,slots:frameSlots};
      props.slotImages={};
    }
    assets[id]={id,name,category,type,w:width,h:height,styles,props,templates:[],
      collection:item.usage==='small-accent'?'小尺寸装饰':'本批精选',quality:item.quality};
  }

  const center={x:50,y:50,zoom:1};
  function collectionTemplate(id,name,description,styles,backgroundAsset) {
    const tpl={id,name,description,styles,width:1086,height:1448,backgroundAsset,
      background:{...assets[backgroundAsset].props,holes:false},layers:[],preview:{photos:{},text:{},covers:{}}};
    tpl.layers=[];
    assets[backgroundAsset].templates.push(id);
    templates.push(tpl);
    const use=(key,lid,x,y,w,h,angle=0)=>{
      const asset=assets[key];
      if(!asset) return;
      const {name,type}=asset;
      if(!asset.templates.includes(id))asset.templates.push(id);
      tpl.layers.push({id:lid,assetId:key,name,type,x,y,w,h,angle});
    };
    const text=(lid,name,x,y,w,h,angle,variant,text,fontSize,color)=>
      tpl.layers.push({id:lid,type:'text',name,x,y,w,h,angle,variant,text,fontSize,color});
    const photos=(lid,sampleIds)=>{
      const found=tpl.layers.find(layer=>layer.id===lid);
      if (!found) return;
      const slotImages=Object.fromEntries(assets[found.assetId].props.frame.slots.map((s,i)=>[s.id,{asset:sampleIds[i % sampleIds.length],crop:center}]));
      tpl.preview.photos[lid]={slotImages};
    };
    return {tpl,use,text,photos};
  }

  {
    const {use,text,photos}=collectionTemplate('windows-2003','来自旧电脑的春天',
      '冰蓝窗口、胶片和一枚在旋转的光碟',['复古数码','实验拼贴','韩系童趣'],'background-warm');
    use('rustic-green','mint-soft',49,298,980,922,-5);
    text('pc-masthead','页眉',97,55,848,72,-2,'headline','来自旧电脑的春天',57,'#53536c');
    text('pc-caption','英文小标题',106,130,670,71,-2,'serif','MEMORIES ON DISK   /   VOL. 01',25,'#69697d');
    use('frame-0531','viewer',108,204,590,409,-7);
    photos('viewer',['demo-harbor']);
    use('frame-0536','cd',675,259,354,303,12);
    photos('cd',['demo-clover']);
    use('frame-0530','photo-strip',117,655,702,510,5);
    photos('photo-strip',['demo-cherry','demo-harbor','demo-trees','demo-train','demo-clover','demo-waves']);
    use('card-digital-note','digital-note',632,851,418,267,-10);
    use('card-tracklist','album-player',77,1197,516,204,-3);
    use('sheet-0073-03','pixel-heart',829,571,86,81,10);
    use('sheet-0073-04','pixel-star',908,637,78,78,12);
    use('sheet-0057-05','loose-cd',750,1120,235,232,11);
    use('sheet-0057-18','blue-tape',354,196,183,52,-12);
    text('pc-note','日期',612,1388,403,35,0,'serif','C:\\ scrapbook \\ 04.18',19,'#575c6a');
  }
  {
    const {use,text,photos}=collectionTemplate('specimen-morning','晨间标本簿',
      '铅笔线稿、采集清单和轻质撕边相框',['自然标本','极简线稿','人物速写'],'paper-0032');
    text('spec-label','手账小标题',92,80,544,62,0,'serif','FIELD NOTES    ·    I',31,'#605a44');
    text('spec-title','主标题',80,153,801,99,-4,'headline','晨间标本簿',81,'#626750');
    use('art-0206','graph-paper',93,444,425,540,4);
    use('frame-0121','spec-photo',397,290,622,491,-6);
    photos('spec-photo',['demo-trees']);
    use('sheet-0005-05','fern',51,265,204,343,-14);
    use('sheet-0005-09','lily',237,747,216,308,9);
    use('sheet-0005-15','beetle',800,1012,139,245,12);
    use('sheet-0005-19','crystal',77,979,192,252,-2);
    use('sheet-0005-13','butterfly',792,139,171,143,9);
    use('card-botanical-check','field-card',480,771,503,375,-3);
    use('art-0283','field-tape',631,273,179,58,-8);
    use('art-0433','wax',406,1066,116,113,-10);
    use('sheet-0011-08','walk-sketch',626,1137,128,263,12);
    text('spec-note','观察笔记',97,1320,738,75,-1,'entry','树下的风很轻，带回几片昨天的叶子。',32,'#555646');
  }
  return {...catalog,categories:{...curated.categories},
    styles:[...new Set([...Object.values(assets).flatMap(a=>a.styles),...templates.flatMap(t=>t.styles)])]};
}
module.exports = extendCatalog;
