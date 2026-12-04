'use strict';

const journalGestures = (() => {
  const limit = (value,min,max) => Math.min(max,Math.max(min,value));
  const radians = degrees => degrees * Math.PI / 180;
  const degrees = value => value * 180 / Math.PI;
  const copy = ({x,y,w,h,angle}) => ({x,y,w,h,angle});
  const point = (x,y) => ({x,y});
  const plus = (a,b) => point(a.x+b.x,a.y+b.y);
  const minus = (a,b) => point(a.x-b.x,a.y-b.y);
  const times = (a,s) => point(a.x*s,a.y*s);
  const midpoint = (a,b) => times(plus(a,b),.5);
  const length = p => Math.hypot(p.x,p.y);
  const turn = (p,a) => {
    const c=Math.cos(radians(a)),s=Math.sin(radians(a));
    return point(p.x*c-p.y*s,p.x*s+p.y*c);
  };
  const center = layer => point(layer.x+layer.w/2,layer.y+layer.h/2);
  const normalized = angle => ((angle+180)%360+360)%360-180;

  function bounds(layer) {
    const mid=center(layer);
    const a=Math.abs(Math.cos(radians(layer.angle)));
    const b=Math.abs(Math.sin(radians(layer.angle)));
    const hw=(layer.w*a+layer.h*b)/2;
    const hh=(layer.h*a+layer.w*b)/2;
    return {left:mid.x-hw,right:mid.x+hw,top:mid.y-hh,bottom:mid.y+hh,cx:mid.x,cy:mid.y};
  }

  function scaleLimits(layer,w,h) {
    const min = layer.type === 'photo' ? 40 : 1;
    return [Math.min(1,Math.max(min/layer.w,min/layer.h)),Math.max(1,Math.min(w*2/layer.w,h*2/layer.h))];
  }

  function scaleFromCorner(origin, initial, current, cx, cy, limits) {
    const local=turn(minus(current,initial),-origin.angle);
    const diagonal=point(cx*origin.w,cy*origin.h);
    const ratio=limit(1+(local.x*diagonal.x+local.y*diagonal.y)/(origin.w**2+origin.h**2),...limits);
    const moveCenter=turn(times(diagonal,(ratio-1)/2),origin.angle);
    const mid=plus(center(origin),moveCenter);
    const w=origin.w*ratio,h=origin.h*ratio;
    return {...origin,w,h,x:mid.x-w/2,y:mid.y-h/2};
  }

  function pinch(layer, first, second, nextFirst, nextSecond, limits) {
    const before=minus(second,first), after=minus(nextSecond,nextFirst);
    const ratio=limit(length(after)/Math.max(length(before),1),...limits);
    const delta=degrees(Math.atan2(after.y,after.x)-Math.atan2(before.y,before.x));
    const offset=minus(center(layer),midpoint(first,second));
    const mid=plus(midpoint(nextFirst,nextSecond),turn(times(offset,ratio),delta));
    const w=layer.w*ratio,h=layer.h*ratio;
    return {x:mid.x-w/2,y:mid.y-h/2,w,h,angle:normalized(layer.angle+delta)};
  }

  function targets(layers,active,w,h) {
    const x=[0,w/2,w], y=[0,h/2,h];
    for(const layer of layers) {
      if(layer.id===active)continue;
      const b=bounds(layer);
      for(const n of [b.left,b.cx,b.right])if(n>0 && n<w)x.push(n);
      for(const n of [b.top,b.cy,b.bottom])if(n>0 && n<h)y.push(n);
    }
    return {x,y};
  }

  function findSnap(position,targets,tolerance,held) {
    // At the edge or center of the canvas, give nearby canvas guides precedence.
    let canvasGuide=null;
    for(const target of targets.slice(0,3)) for(const [index,value] of position.entries()) {
      const delta=target-value;
      if(Math.abs(delta)<=tolerance*.46 && (!canvasGuide || Math.abs(delta)<Math.abs(canvasGuide.delta))) {
        canvasGuide={target,index,delta};
      }
    }
    if(canvasGuide)return canvasGuide;
    if(held) {
      const delta=held.target-position[held.index];
      if(Math.abs(delta)<=tolerance*1.55)return {...held,delta};
    }
    let best=null;
    for(const target of targets)for(const [index,value] of position.entries()){
      const delta=target-value;
      if(Math.abs(delta)<=tolerance && (!best || Math.abs(delta)<Math.abs(best.delta))){
        best={target,index,delta};
      }
    }
    return best;
  }

  function snap(layer, guides,tolerance,previous={}) {
    const b=bounds(layer);
    const x=findSnap([b.left,b.cx,b.right],guides.x,tolerance,previous.x);
    const y=findSnap([b.top,b.cy,b.bottom],guides.y,tolerance,previous.y);
    return {layer:{...layer,x:layer.x+(x?.delta||0),y:layer.y+(y?.delta||0)},x,y};
  }

  function keepVisible(layer,w,h,bend=0) {
    const b=bounds(layer);
    const remX=Math.min(16,(b.right-b.left)/2);
    const remY=Math.min(16,(b.bottom-b.top)/2);
    const dx=Math.max(0,remX-b.right)+Math.min(0,w-remX-b.left);
    const dy=Math.max(0,remY-b.bottom)+Math.min(0,h-remY-b.top);
    return {...layer,x:layer.x+dx*(1-bend),y:layer.y+dy*(1-bend)};
  }

  function cropOffset(crop,delta,w,h,naturalW,naturalH,zoom=crop.zoom) {
    const factor = Math.max(w/naturalW,h/naturalH);
    const oldW = naturalW*factor*crop.zoom, oldH=naturalH*factor*crop.zoom;
    const newW = naturalW*factor*zoom, newH=naturalH*factor*zoom;
    const next=(view,oldSize,newSize,pos,offset)=>{
      if(newSize-view<.01)return 50;
      const oldCenter=((oldSize-view)*pos/100+view/2)/oldSize;
      return limit(100*(newSize*oldCenter-view/2-offset)/(newSize-view),0,100);
    };
    return {x:next(w,oldW,newW,crop.x,delta.x),y:next(h,oldH,newH,crop.y,delta.y),zoom};
  }

  return {limit,copy,point,minus,turn,length,scaleLimits,scaleFromCorner,pinch,targets,snap,keepVisible,cropOffset};
})();
