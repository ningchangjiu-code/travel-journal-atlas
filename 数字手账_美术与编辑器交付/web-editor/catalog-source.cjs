const fs = require('node:fs');
const path = require('node:path');
const legacy = require('./legacy-spring.json');
const winter = require('./winter-materials.json');
const images = structuredClone(legacy.assets);
const assets = {};
const templates = [];

const examples = {
  'demo-trees':'晴日树荫', 'demo-cherry':'蓝天下的春花', 'demo-train':'湖边列车',
  'demo-pines':'薄雾松林', 'demo-cafe':'旧街咖啡馆', 'demo-clover':'苜蓿草坪',
  'demo-waves':'海崖浪花', 'demo-harbor':'蓝色港湾', 'demo-lighthouse':'暮色灯塔',
  'diary-cherry':'白花晴空', 'resting-shadow':'窗边日影'
};
const categories = {
  paper:'纸张', tape:'胶带', floral:'花草', illustration:'插画',
  cards:'便签与卡片', stamp:'邮票与印章', embellishment:'小物与线条', background:'背景'
};
function source(id,name) {
  images[id] = {src:'assets/collection/' + id + '.webp',name};
}
for (const [id,name] of Object.entries(examples)) source(id,name);
const travelPhotos = {
  cappadocia:'卡帕多奇亚', istanbul:'伊斯坦布尔', kyoto:'京都',
  lisbon:'里斯本', osaka:'大阪', sintra:'辛特拉'
};
for (const [id,name] of Object.entries(travelPhotos)) {
  images['travel-' + id] = {src:'assets/travel/' + id + '.webp',name};
}
function material(id,name,category,type,w,h,props={}) {
  if (assets[id]) throw new Error('素材重复 ' + id);
  assets[id] = {id,name,category,type,w,h,props,templates:[]};
}
const baseCrop = {x:50,y:50,zoom:1};
const defaultFrame = {variant:'instant',inset:[22,22,73,22]};
const backgrounds = {
  warm: {asset:'paper',color:'#f2eadf',variant:'warm'},
  olive: {asset:'paper',color:'#f2eadf',variant:'warm'},
  lime: {asset:'paper',color:'#f6f6df',variant:'lime'},
  coast: {asset:'paper',color:'#bfdaf1',variant:'coast'},
  dark: {asset:'paper',color:'#202121',variant:'dark'},
  book: {asset:'paper',color:'#faf8f3',variant:'book'}
};
for (const [id,name] of [['warm','象牙手工纸'],['lime','浅青奶油纸'],['coast','海蓝圆点底纸'],['dark','黑色皱纸'],['book','唱片册白纸']]) {
  material('background-'+id,name,'background','background',1086,1448,backgrounds[id]);
}

function create(id,name,description,bg,holes=false) {
  const backgroundAsset = 'background-'+ (bg === 'olive' ? 'warm' : bg);
  const template = {id,name,description,width:1086,height:1448,backgroundAsset,background:{...backgrounds[bg],holes},
    layers:[],preview:{photos:{},text:{},covers:{}}};
  templates.push(template);
  assets[backgroundAsset].templates.push(id);
  const layer = (id, type, name, x,y,w,h,angle=0,props={}) => {
    if (template.layers.some(l => l.id === id)) throw new Error('图层重复 ' + id);
    template.layers.push({id,type,name,x,y,w,h,angle,...props});
  };
  const use=(assetId,x,y,w,h,angle=0,instance={})=>{
    const a=assets[assetId];
    if (!a.templates.includes(template.id)) a.templates.push(template.id);
    const {id:instanceId = a.id,...overrides}=instance;
    layer(instanceId,a.type,a.name,x,y,w ?? a.w,h ?? a.h,angle,{assetId,...overrides});
  };
  const photo=(id,x,y,w,h,angle,example,variant='instant',inset=defaultFrame.inset)=>{
    layer(id,'photo','照片 ' + (Object.keys(template.preview.photos).length + 1),x,y,w,h,angle,
      {asset:null,crop:baseCrop,frame:{variant,inset}});
    template.preview.photos[id]={asset:example,crop:baseCrop};
  };
  const text=(id,name,x,y,w,h,angle,variant,value,fontSize,color='#534a38',demo)=>{
    layer(id,'text',name,x,y,w,h,angle,{variant,text:value,fontSize,color});
    if (demo) template.preview.text[id]=demo;
  };
  const paper=(assetId,name,x,y,w,h,angle,variant,props={})=>{
    if (!assets[assetId]) material(assetId,name,'paper','paper',w,h,{variant,...props});
    use(assetId,x,y,w,h,angle);
  };
  const decal=(assetId,name,category,x,y,w,h,angle,bitmap=assetId)=>{
    if (!images[bitmap]) source(bitmap,name);
    if (!assets[assetId]) material(assetId,name,category,'sticker',w,h,{asset:bitmap});
    use(assetId,x,y,w,h,angle);
  };
  const deco=(assetId,name,category,x,y,w,h,angle,variant,props={})=>{
    if (!assets[assetId]) material(assetId,name,category,'decoration',w,h,{variant,...props});
    use(assetId,x,y,w,h,angle);
  };
  const stamp=(assetId,name,x,y,w,h,angle,art,text='')=>{
    if (!images[art]) source(art,name);
    material(assetId,name,'stamp','stamp',w,h,{asset:art,crop:baseCrop,text});
    use(assetId,x,y,w,h,angle);
  };
  const card=(assetId,name,x,y,w,h,angle,variant,title='',text='',props={})=>{
    material(assetId,name,'cards','card',w,h,{variant,title,text,...props});
    use(assetId,x,y,w,h,angle);
  };
  const note=(assetId,name,x,y,w,h,angle,variant,title,items)=>{
    material(assetId,name,'cards','checklist',w,h,{variant,title,items:items.map(text=>({text,checked:false}))});
    use(assetId,x,y,w,h,angle);
  };
  const music=(id,name,x,y,w,h,angle,variant,title,artist,cover,time=['0:27','3:46'])=>{
    material(id,name,'cards','music',w,h,{variant,asset:null,title,artist,time});
    use(id,x,y,w,h,angle);
    if(cover) template.preview.covers[id]=cover;
  };
  return {template, use, photo, text, paper, decal, deco, stamp, card, note, music};
}

// 首版模板，保留原图层和工程的标识。
{
  const {template,use}=create('spring-outing','春日出游','树影、车窗和绿格胶带','warm',true);
  const prevTemplate = legacy.layers;
  for(const layer of prevTemplate) {
    const {id,name,type,x,y,w,h,angle,...props}=layer;
    if(type==='photo'){
      template.preview.photos[id]={asset:props.asset,crop:props.crop};
      template.layers.push({...layer,asset:null,crop:baseCrop,frame:defaultFrame});
    } else if(type==='text') template.layers.push(layer);
    else {
      const category=type==='paper'?'paper':id.startsWith('tape')?'tape':type==='stamp'?'stamp':type==='checklist'||type==='music'?'cards':type==='sticker'?(['cat','camera'].includes(id)?'illustration':id==='map'?'paper':'floral'):'embellishment';
      if(type==='music'){
        template.preview.covers[id]=props.asset;
        props.asset=null;
      }
      material(id,name,category,type,w,h,props);
      use(id,x,y,w,h,angle);
    }
  }
}

{
  const {paper:P,photo:F,text:T,deco:D,decal:I,stamp:S,card:C,note:N,use}=create('botany-travel','复古植物旅行','橄榄绿、旧报纸和双相框','olive');
  P('rustic-green','橄榄绿撕纸',116,124,889,1259,9,'olive');
  P('rustic-terra','陶土红撕纸',493,102,542,1211,15,'terra');
  P('botany-news','古籍碎纸',37,786,376,572,-7,'newspaper');
  C('botany-writing','横线旅行信纸',518,249,516,794,2,'lined-torn','','',{tone:'ivory',lineGap:46,lines:13});
  T('notes','旅行正文',569,358,423,580,0,'rules','',31,'#574a35','走过开满花的小路，\n把沿途的风景夹进日记。\n\n午后的阳光落在窗台，\n我们停下来喝一杯热茶。\n\n有些地方，只走了一遍，\n后来却常常想起。');
  F('rustic-photo-1',92,231,411,505,-5,'demo-cherry','instant',[30,25,96,25]);
  F('rustic-photo-2',89,776,390,491,-7,'demo-pines','instant',[27,27,92,27]);
  I('botany-blossom','细枝白花','floral',9,207,192,488,0);
  I('botany-lower-leaf','复古橄榄叶','floral',0,998,231,435,0);
  I('botany-hanging','倒挂白花枝','floral',513,171,242,200,0);
  I('botany-flower','米白五瓣花','floral',248,1239,294,209,0);
  use('tape-top',181,208,164,58,-10,{id:'botany-top-tape'});
  D('terra-tape','陶土红胶带','tape',171,766,144,50,-12,'solid-tape',{tone:'#aa6b54'});
  S('botany-postage','山景邮票',856,44,161,186,7,'botany-stamp');
  D('botany-clip','红铜回形针','embellishment',954,217,35,120,18,'clip');
  D('old-postmark','复古波浪邮戳','stamp',746,88,128,67,1,'postmark');
  N('botany-check','打孔旅行清单',553,1025,482,297,-4,'vintage','',['','','']);
  I('botany-bow','麻绳蝴蝶结','embellishment',826,969,218,142,0);
  T('heading','旅途标题',74,30,481,135,-7,'headline','旅途记录',106,'#575a37');
  T('subheading','英文旅记',279,128,220,64,-7,'script','Travel Diary',41);
  D('botany-outline','红褐色手绘线','embellishment',436,143,122,25,-10,'entry-stroke',{tone:'#995a48'});
}

{
  const {paper:P,photo:F,text:T,deco:D,decal:I,stamp:S,card:C,use}=create('floral-diary','花卉少女日记','山茶花、碎纸和复古少女插画','warm');
  P('floral-wine','深酒红撕纸',-74,-8,433,225,-12,'wine');
  P('floral-forest','墨绿撕纸',667,1160,485,254,-9,'forest');
  P('floral-sheet','日记大片撕纸',-18,163,579,765,1,'ivory');
  P('floral-header','奶油色日记页眉',27,39,502,200,-6,'ivory');
  P('floral-script','旧乐谱碎纸',13,1090,381,312,-4,'sheet-music');
  I('floral-portrait','山茶花少女插画','illustration',387,0,699,1132,0);
  I('floral-top','上沿山茶枝','floral',490,0,596,153,0);
  F('floral-photo',85,912,447,442,-9,'resting-shadow','instant',[24,24,84,24]);
  use('tape-top',156,886,194,59,-14,{id:'floral-tape'});
  use('babys-breath',61,1075,193,316,3,{id:'floral-dry-flowers'});
  D('floral-clip','古铜色回形针','embellishment',66,26,34,119,-11,'clip');
  S('lily-postage','铃兰复古邮票',399,47,118,178,10,'floral-stamp');
  use('old-postmark',493,142,136,81,-2,{id:'floral-waves'});
  C('floral-date','撕边日期标签',586,1065,415,167,-6,'date','Date.','     /     /');
  I('floral-wax','红色植物火漆印','stamp',905,1158,137,137,0);
  I('floral-petals','飘落的山茶花瓣','floral',478,1268,172,143,0);
  T('diary','日记标题',109,57,267,115,-9,'script','Diary',99,'#3e3023');
  T('daily','英文副标题',165,182,250,40,0,'serif','D A I L Y   R E C O R D',20);
  T('diary-writing','日记正文',81,333,432,467,0,'rules','',38,'#6e4b37','四月的花开了。\n\n这一页留给今天的微风、\n窗边的光，\n和一段静静走过的路。');
}

{
  const {paper:P,photo:F,text:T,deco:D,decal:I,stamp:S,card:C,use}=create('spring-diary','春日记录','花下的少女和一张白花拍立得','warm','full');
  P('diary-olive','浅橄榄卷边纸',240,0,805,1443,-6,'olive');
  P('diary-main','撕边手账正文纸',21,23,1083,1401,-2,'ivory');
  P('diary-portrait-border','插画撕边衬纸',88,201,586,1031,-4,'ivory');
  I('diary-portrait','花下少女插画','illustration',84,104,620,1129,0);
  I('diary-poppy','粉色虞美人贴纸','floral',398,98,320,291,0);
  use('sprig',-4,128,161,332,4,{id:'diary-olive-bough'});
  use('tape-top',145,155,217,73,-8,{id:'diary-tape-a'});
  T('journey','旅记眉题',103,37,155,64,0,'serif','T R A V E L\nJ O U R N A L',22);
  T('spring-record','春日标题',751,64,307,242,-7,'headline','春日\n记录',112,'#596138');
  use('title-underline',751,299,266,34,-6,{id:'diary-underline'});
  use('title-rays',965,89,81,62,11,{id:'diary-rays'});
  T('diary-english','英文副标题',868,347,162,96,-8,'script','Spring\n Diary ♡',38);
  T('diary-note','手账正文',749,472,321,244,-4,'rules','阳光很暖，风也温柔，\n走在开满花的小路上，\n像是在把整个春天\n都装进相机里。',28,'#4e4633');
  use('entry-stroke',754,717,216,5,-6,{id:'diary-note-line'});
  use('daisy',988,675,62,58,0,{id:'diary-flower-doodle'});
  F('diary-photo',594,844,371,481,12,'diary-cherry','instant',[22,22,96,22]);
  use('tape-top',784,822,150,66,16,{id:'diary-tape-b'});
  I('diary-right-leaf','双叶枝条','floral',935,770,151,301,0);
  I('diary-white-flower','柔白春花贴纸','floral',864,1160,176,173,0);
  I('diary-sketch','植物素描纸片','illustration',80,1227,190,182,0);
  use('old-postmark',211,1299,144,66,-6,{id:'diary-postmark'});
}

{
  const {paper:P,photo:F,text:T,deco:D,decal:I,stamp:S,card:C,music:M,use}=create('spring-record','春日唱片','青苹果绿、CD 和胶片相框','lime');
  P('lime-sheet','浅青色撕纸',32,231,429,483,-9,'lime');
  P('lime-back','浅青角纸',590,321,446,302,-10,'lime');
  P('lime-under','浅青下方衬纸',221,630,537,313,-12,'lime');
  D('spring-edge','青色格纹布边','tape',-10,1377,1110,81,0,'tape-sage');
  T('spring','英文字标',117,64,404,164,-8,'spring-type','Spring',144,'#516725');
  D('spring-trail','春日跳线','embellishment',425,57,135,101,5,'trail',{tone:'#849b48'});
  use('title-rays',67,104,55,62,-42,{id:'spring-rays'});
  use('daisy',375,9,67,62,0,{id:'spring-daisy-top'});
  C('spring-note','青色别针便签',568,71,248,85,-8,'tag','A spring diary ♡','',{tone:'lime'});
  use('botany-clip',607,27,28,89,29,{id:'spring-paperclip'});
  S('spring-lily-postage','春日铃兰邮票',851,61,185,226,4,'spring-stamp');
  use('old-postmark',977,195,103,71,1,{id:'spring-postmark'});
  T('spring-check','春日清单',466,203,254,167,-4,'rules','□  spring breeze\n□  blooming flowers\n□  sunny days\n□  new beginnings ♡',32,'#41513a');
  F('spring-photo-left',90,252,341,410,-4,'demo-trees','square',[14,14,14,14]);
  F('spring-photo-right',596,348,421,314,5,'demo-cherry','square',[14,14,14,14]);
  F('spring-photo-bottom',46,872,359,321,-6,'demo-clover','instant',[19,18,59,18]);
  use('tape-top',219,239,139,37,-8,{id:'spring-tape-top'});
  use('tape-middle',68,865,124,37,-17,{id:'spring-tape-bottom'});
  C('spring-heart-note','手绘爱心便签',55,589,195,205,-8,'lined-torn','♡','',{tone:'cream',lines:5,lineGap:32});
  F('spring-photo-disc',295,485,463,463,0,'demo-train','disc',[8,8,8,8]);
  D('spring-cd-centre','CD 中心环','embellishment',454,639,147,147,0,'cd-centre');
  D('spring-film','米白三格胶片壳','embellishment',688,785,376,149,0,'film-base',{tone:'#f2edda'});
  F('spring-film-1',701,810,109,99,0,'demo-clover','film-window',[3,3,3,3]);
  F('spring-film-2',821,810,109,99,0,'demo-trees','film-window',[3,3,3,3]);
  F('spring-film-3',941,810,109,99,0,'demo-cherry','film-window',[3,3,3,3]);
  I('spring-butterfly','草绿蝴蝶贴纸','illustration',701,607,109,105,0);
  I('spring-clover','四叶草贴纸','floral',707,279,113,108,0);
  I('spring-clover-pair','双四叶草贴纸','floral',53,1106,152,153,0);
  I('spring-lily','绿色铃兰花枝','floral',804,587,280,199,0);
  I('spring-floral','白花弯枝','floral',166,689,372,288,0);
  I('spring-yellow','奶黄小花','floral',362,1072,91,88,0);
  C('spring-mini-tag','草绿手写纸条',662,952,316,60,-2,'tag','♡','',{tone:'lime'});
  C('spring-mini-tag-b','星星手写纸条',626,1025,315,54,-4,'tag','☆','',{tone:'lime'});
  C('spring-song-slip','春日歌曲标题条',409,1093,361,106,1,'tag','♫  Spring  ♫','',{tone:'cream'});
  M('spring-bottom-player','唱片控制卡',186,1212,710,156,0,'lime','', '',null,['0:00','3:25']);
}

{
  const {paper:P,photo:F,text:T,deco:D,decal:I,stamp:S,card:C,use}=create('coast-travel','海岸旅行','浅海蓝、古地图和明信片','coast');
  P('coast-white-scrap','海岸白色撕纸',88,76,886,1249,3,'white');
  P('coast-map-paper','浅褐古地图纸',171,86,748,1277,-6,'map-print',{sample:'coast-map'});
  I('coast-map','海图碎纸','paper',298,538,300,260,0);
  I('coast-wave','海浪水彩碎纸','illustration',208,1250,398,145,0);
  F('coast-photo-1',31,211,397,334,-6,'demo-waves','square',[15,15,14,15]);
  F('coast-photo-2',603,210,226,226,-13,'demo-harbor','instant',[13,13,39,13]);
  F('coast-photo-3',823,267,219,209,17,'demo-lighthouse','instant',[13,13,30,13]);
  F('coast-photo-4',55,609,230,245,-13,'demo-cherry','instant',[14,14,26,14]);
  F('coast-photo-5',598,754,448,319,8,'demo-harbor','square',[14,14,14,14]);
  F('coast-photo-6',35,928,386,267,-6,'demo-waves','torn',[15,14,18,14]);
  F('coast-photo-7',505,1062,335,236,9,'demo-lighthouse','film-h',[32,17,37,17]);
  C('coast-title','旅行行李牌',721,48,342,165,10,'ticket','TRAVEL JOURNAL','',{tone:'cream',icon:'✈'});
  C('coast-airmail','蓝边海岸明信片',604,454,450,263,4,'airmail','','',{tone:'cream'});
  C('coast-label','古典空白边框便签',247,786,291,143,-1,'ticket','','',{tone:'cream',lines:3});
  I('coast-postmark','海岸锚标印章','stamp',332,161,135,138,0);
  use('old-postmark',446,204,105,71,3,{id:'coast-waves-mark'});
  S('coast-postage','海蓝灯塔邮票',963,503,71,79,5,'coast-lighthouse');
  D('coast-pin','蓝色图钉','embellishment',702,188,40,40,0,'pin');
  D('coast-clamp','黄铜燕尾夹','embellishment',891,697,82,97,9,'clamp');
  use('botany-clip',72,587,35,105,-14,{id:'coast-paperclip'});
  use('tape-middle',61,198,131,40,-15,{id:'coast-tape-top'});
  D('coast-gingham','浅蓝格纹胶带','tape',97,920,129,43,-13,'tape-blue');
  D('neutral-tape','素色日记胶带','tape',651,1026,119,37,13,'solid-tape',{tone:'#dccbb1'});
  use('babys-breath',-19,472,185,287,57,{id:'coast-dry-sprig'});
  I('coast-compass','黄铜蓝面指南针','embellishment',52,1163,185,216,0);
  I('coast-shell','浅色扇形贝壳','embellishment',933,1185,118,109,0);
  I('coast-birds','海鸥纸片','illustration',817,1253,176,131,0);
}

{
  const {paper:P,photo:F,text:T,deco:D,decal:I,stamp:S,card:C,note:N,music:M,use}=create('midnight-scrapbook','暗夜拼贴','黑色纸张、胶片和月相','dark');
  P('night-scrap','暗灰拼贴撕纸',47,546,436,238,-9,'soot');
  P('night-journal','黑色横线日记纸',527,1034,532,330,-3,'charcoal');
  F('night-photo-1',470,231,307,256,2,'demo-pines','square',[12,12,12,12]);
  F('night-photo-2',163,294,350,409,0,'demo-cafe','square',[13,13,13,13]);
  F('night-photo-3',426,556,218,257,-8,'demo-lighthouse','instant',[11,11,49,11]);
  F('night-photo-4',644,451,178,151,1,'demo-trees','film-v',[10,25,10,25]);
  F('night-photo-5',641,596,179,159,1,'demo-train','film-v',[10,25,10,25]);
  F('night-photo-6',455,793,391,236,1,'demo-waves','torn',[12,12,12,12]);
  F('night-photo-7',277,1150,253,191,1,'demo-harbor','square',[10,10,10,10]);
  T('night-header','拼贴页页眉',310,23,486,31,0,'serif','—   S C R A P B O O K   J O U R N A L   / /   —',15,'#ede2d1');
  T('night-title','拼贴主标题',61,43,482,193,-6,'script','My\nScrapbook',83,'#f4e6ce');
  T('night-quote','手写英文正文',865,171,199,186,-4,'rules','A little record\nof my days —\npeople, places,\nthoughts and\nthings I love.',29,'#f5eadd');
  C('night-tagline','旧纸分类纸条',93,228,323,47,-7,'tag','Memories · Travel · Daily · Ideas','',{tone:'cream'});
  C('night-volume','紫灰卷号纸条',668,83,141,58,-16,'tag','Vol. 01','',{tone:'lavender'});
  use('coast-clamp',566,165,74,92,1,{id:'night-clamp'});
  use('neutral-tape',291,275,148,44,-7,{id:'night-tape-a'});
  use('neutral-tape',690,780,98,36,-4,{id:'night-tape-b'});
  use('babys-breath',33,357,172,347,13,{id:'night-dry-flowers'});
  I('midnight-moon','五枚金色月相','embellishment',849,76,175,36,0);
  I('midnight-map','黑底复古地图碎纸','paper',32,1271,330,165,0);
  I('midnight-leaf','枯红枫叶','floral',167,1167,162,177,0);
  S('midnight-postage','暗山邮票',722,198,103,125,6,'midnight-stamp');
  D('night-vinyl','小黑胶唱片','embellishment',257,786,182,180,5,'vinyl');
  M('night-music','黑色音乐卡片',75,776,293,177,0,'dark','Song Title','Artist',null,['','']);
  N('night-check','撕边待办清单',829,398,213,349,1,'midnight','To Do ♡',['','','','','']);
  C('night-notes','打孔横线便签',44,987,389,220,-4,'lined-torn','Notes：','',{tone:'cream',lines:4,lineGap:40});
  C('night-journal-text','黑纸日记卡',565,1053,459,262,-2,'lined-torn','Journal：','',{tone:'dark',lines:4,lineGap:33});
  C('night-travel-tag','暗夜旅行标签',885,806,147,47,-4,'tag','☼  Travel','',{tone:'cream'});
  C('night-food-tag','暗夜美食标签',893,872,149,45,-5,'tag','♡  Food','',{tone:'pink'});
  C('night-photo-tag','暗夜摄影标签',897,937,149,47,-2,'tag','▧  Photo','',{tone:'lavender'});
  use('botany-clip',62,961,35,91,-9,{id:'night-paperclip'});
  D('night-star','金色四角星','embellishment',421,74,42,55,6,'sparkle',{tone:'#d2b68b'});
  D('night-mountains','黑纸白色山形','illustration',461,1350,194,81,0,'mountains',{tone:'#eee5d6'});
}

{
  const {photo:F,text:T,deco:D,decal:I,stamp:S,card:C,music:M,use}=create('spring-escape','春日出逃计划','活页装订、黑胶唱片和白边相框','book','rings');
  D('escape-vinyl','大尺寸黑胶唱片','embellishment',-660,185,1280,1244,-8,'vinyl');
  T('vinyl-label','黑胶标签文字',109,743,134,90,0,'serif','S T E R E O\n\n33 ⅓ RPM',22,'#3c372c');
  T('vinyl-english','唱片边缘文字',112,1126,130,112,-13,'script','Spring\nGetaway',36,'#d7c5a7');
  F('escape-photo-1',256,208,314,370,-12,'demo-cherry','instant',[24,21,66,21]);
  F('escape-photo-2',373,554,312,366,16,'demo-cafe','instant',[23,21,61,21]);
  F('escape-photo-3',245,901,323,384,-10,'demo-train','instant',[22,22,62,22]);
  use('neutral-tape',273,177,136,47,-18,{id:'escape-tape'});
  I('escape-bough','唱片册白花枝','floral',775,42,203,111,0);
  T('escape-heading-a','春日主标题',612,140,274,132,-5,'serif-zh','春日',99,'#20221d');
  T('escape-heading-b','出逃计划标题',647,231,392,115,-3,'serif-zh','出逃计划',87,'#20221d');
  T('escape-english','英文小字',869,150,138,75,0,'serif','S P R I N G\nE S C A P E\nP L A N',19,'#35332c');
  use('title-underline',719,317,275,25,-7,{id:'escape-olive-line'});
  M('escape-music','极简黑色音乐卡',659,375,350,170,0,'dark','春日序曲','春天 · 出逃 · 旅行',null);
  T('escape-note-title','计划清单标题',737,621,306,61,-3,'entry','计划清单 / 碎碎念：',27,'#31342b');
  C('escape-lines','空白手写计划纸',641,702,374,501,-4,'bare-lines','','',{tone:'clear',lines:9,lineGap:56});
  T('escape-note','计划正文',673,711,333,462,-2,'rules','',31,'#504b3d','到郊外走走。\n带相机，也带一本书。\n\n听完这一面唱片，\n我们就出发。');
  S('escape-postage','春日湖畔邮票',911,1219,121,140,12,'escape-stamp');
  use('old-postmark',801,1274,129,74,1,{id:'escape-postmark'});
}

for (const template of templates) {
  for (const layer of template.layers) {
    if (layer.assetId && !assets[layer.assetId]) throw new Error('未定义素材 '+layer.assetId);
  }
}
const catalog=require('./curated-catalog.cjs')({schemaVersion:2,categories,images,assets,templates});
templates.push({id:'blank-paper',name:'空白手账',description:'一张可以自由排版的象牙手工纸',
  width:1086,height:1448,backgroundAsset:'background-warm',background:{...backgrounds.warm,holes:false},
  layers:[],preview:{photos:{},text:{},covers:{}},styles:[]});
assets['background-warm'].templates.push('blank-paper');
const winterStyles = new Set(['冬日手绘']);
for (const item of winter.items) {
  const [source,group,filename] = item.file.split('/');
  const id = 'winter-' + group + '-' + path.basename(filename,'.png');
  const category = /(?:^|-)tape\b/.test(filename) ? 'tape'
    : group === '06-stationery' || /(?:envelope|lettering|notes|tag|card|frame|ticket)/.test(filename) ? 'notes'
    : 'illustration';
  const credit = source === '01-reference' ? winter.referenceCredit : undefined;
  images[id] = {src:'assets/journal/winter/' + item.file,name:item.name};
  assets[id] = {id,name:item.name,category,type:'sticker',w:item.width,h:item.height,
    styles:['冬日手绘',item.theme],props:{asset:id},templates:[],collection:'冬日手绘',credit};
  winterStyles.add(item.theme);
}
catalog.styles.push(...winterStyles);
if (require.main === module) fs.writeFileSync(path.join(__dirname,'catalog.json'),JSON.stringify(catalog,null,2)+'\n');
module.exports=catalog;
