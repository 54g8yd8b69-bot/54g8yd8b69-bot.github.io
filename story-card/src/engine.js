/* Story Card engine: a toon-shaded 3D storybook stage.
   Every picture is a pure function of time: each frame the stage is reset, then the page's act(S,t) poses it. */
(function(){
'use strict';
const T=THREE,PI=Math.PI;
const clamp=(x,a=0,b=1)=>Math.min(b,Math.max(a,x));
const lerp=(a,b,t)=>a+(b-a)*t;
const ease=(a,b,x)=>{const t=clamp((x-a)/(b-a));return t*t*(3-2*t)};
const pop=(a,b,x)=>{const t=clamp((x-a)/(b-a));if(t<=0)return 0;const u=t-1;return 1+2.7*u*u*u+1.7*u*u};
const hash=n=>{const s=Math.sin(n*127.1+311.7)*43758.5453;return s-Math.floor(s)};
const INK=0x4a3558,DARK=0x2e2238;

/* ---------- materials ---------- */
function gradMap(steps){const d=new Uint8Array(steps.length*4);steps.forEach((v,i)=>{d[i*4]=d[i*4+1]=d[i*4+2]=v;d[i*4+3]=255});const t=new T.DataTexture(d,steps.length,1,T.RGBAFormat);t.minFilter=t.magFilter=T.NearestFilter;t.needsUpdate=true;return t}
const GRAD=gradMap([168,168,168,214,214,214,255,255]);
/* the 9 to 12 guides are drawn with smooth shading and a finer ink line */
function setLook(plain){const d=GRAD.image.data,v=plain?[150,170,190,208,224,238,248,255]:[168,168,168,214,214,214,255,255];for(let i=0;i<8;i++)d[i*4]=d[i*4+1]=d[i*4+2]=v[i];GRAD.magFilter=GRAD.minFilter=plain?T.LinearFilter:T.NearestFilter;GRAD.needsUpdate=true;for(const k in olCache)olCache[k].userData.u.value=(+k)*(plain?.5:1)}
const matCache={};
function toon(color,o){const k=color+(o?JSON.stringify(o):'');if(!matCache[k])matCache[k]=new T.MeshToonMaterial(Object.assign({color,gradientMap:GRAD},o||{}));return matCache[k]}
function flat(color,o){const k='f'+color+(o?JSON.stringify(o):'');if(!matCache[k])matCache[k]=new T.MeshBasicMaterial(Object.assign({color},o||{}));return matCache[k]}
const olCache={},LOOK={plain:false};
function olMat(th){if(!olCache[th]){const m=new T.MeshBasicMaterial({color:INK,side:T.BackSide}),u={value:th*(LOOK.plain?.5:1)};m.userData.u=u;m.onBeforeCompile=sh=>{sh.uniforms.uTh=u;sh.vertexShader='uniform float uTh;\n'+sh.vertexShader.replace('#include <begin_vertex>','vec3 transformed = position + normalize(normal) * uTh;')};olCache[th]=m}return olCache[th]}
function cv(w,h,draw){const c=document.createElement('canvas');c.width=w;c.height=h;draw(c.getContext('2d'),w,h);const t=new T.CanvasTexture(c);return t}
let SILVER;
function silver(){if(!SILVER){const tex=cv(256,256,(x,w)=>{const g=x.createRadialGradient(w*.36,w*.3,4,w*.5,w*.5,w*.56);g.addColorStop(0,'#ffffff');g.addColorStop(.22,'#f1f5fa');g.addColorStop(.55,'#c3ccd8');g.addColorStop(.8,'#8f9bb0');g.addColorStop(1,'#6d7890');x.fillStyle=g;x.fillRect(0,0,w,w);
  const b=x.createLinearGradient(0,w*.62,0,w*.9);b.addColorStop(0,'rgba(255,255,255,0)');b.addColorStop(.5,'rgba(235,244,255,.75)');b.addColorStop(1,'rgba(255,255,255,0)');x.fillStyle=b;x.beginPath();x.ellipse(w*.5,w*.76,w*.34,w*.09,0,0,7);x.fill()});
  SILVER=new T.MeshMatcapMaterial({matcap:tex})}return SILVER}

/* ---------- geometry helpers ---------- */
const geoCache={};
function ell(sx,sy,sz){const k=sx+','+sy+','+sz;if(!geoCache[k]){const g=new T.SphereGeometry(1,30,22);g.scale(sx,sy,sz);geoCache[k]=g}return geoCache[k]}
function part(geo,color,o){o=o||{};const m=new T.Mesh(geo,typeof color==='number'?toon(color):color);if(o.p)m.position.set(o.p[0],o.p[1],o.p[2]);if(o.r)m.rotation.set(o.r[0],o.r[1],o.r[2]);if(o.s)m.scale.setScalar(o.s);
  if(o.ol!==0){const ol=new T.Mesh(geo,olMat(o.ol||.035));m.add(ol);m.userData.ol=ol}if(o.to)o.to.add(m);return m}
function arc(r,tube,color,o){return part(new T.TorusGeometry(r,tube,8,20,PI),flat(color),Object.assign({ol:0},o))}
function cyl(a,b,h,seg){return new T.CylinderGeometry(a,b,h,seg||20)}
function cap(r,len){return new T.CapsuleGeometry(r,len,6,14)}

/* ---------- sprite pictures ---------- */
const TEX={};
function sprites(){
  const S=96,mk=(n,d)=>{TEX[n]=cv(S,S,x=>{x.lineJoin='round';x.lineCap='round';x.translate(S/2,S/2);d(x)})};
  const starPath=(x,R,r,n)=>{x.beginPath();for(let i=0;i<n*2;i++){const a=i*PI/n-PI/2,q=i%2?r:R;x.lineTo(Math.cos(a)*q,Math.sin(a)*q)}x.closePath()};
  mk('star',x=>{starPath(x,36,17,5);x.fillStyle='#FFD34E';x.fill();x.lineWidth=5;x.strokeStyle='#4a3558';x.stroke()});
  mk('spark',x=>{starPath(x,40,9,4);x.fillStyle='#ffffff';x.fill();x.lineWidth=3;x.strokeStyle='rgba(74,53,88,.55)';x.stroke()});
  mk('drop',x=>{x.beginPath();x.moveTo(0,-34);x.bezierCurveTo(26,-4,24,30,0,30);x.bezierCurveTo(-24,30,-26,-4,0,-34);x.fillStyle='#7CCBF2';x.fill();x.lineWidth=4;x.strokeStyle='#3f7fb0';x.stroke();x.beginPath();x.ellipse(-8,8,4,8,.4,0,7);x.fillStyle='rgba(255,255,255,.8)';x.fill()});
  mk('bubble',x=>{x.beginPath();x.arc(0,0,34,0,7);x.fillStyle='rgba(255,255,255,.35)';x.fill();x.lineWidth=4;x.strokeStyle='rgba(255,255,255,.95)';x.stroke();x.beginPath();x.ellipse(-12,-14,7,11,.7,0,7);x.fillStyle='rgba(255,255,255,.9)';x.fill()});
  mk('puff',x=>{const g=x.createRadialGradient(0,0,2,0,0,42);g.addColorStop(0,'rgba(255,255,255,.95)');g.addColorStop(.6,'rgba(255,255,255,.55)');g.addColorStop(1,'rgba(255,255,255,0)');x.fillStyle=g;x.fillRect(-48,-48,96,96)});
  mk('glow',x=>{const g=x.createRadialGradient(0,0,2,0,0,46);g.addColorStop(0,'rgba(190,225,255,1)');g.addColorStop(.35,'rgba(90,160,255,.7)');g.addColorStop(1,'rgba(70,130,255,0)');x.fillStyle=g;x.fillRect(-48,-48,96,96)});
  mk('z',x=>{x.font='bold 64px Arial,sans-serif';x.textAlign='center';x.textBaseline='middle';x.lineWidth=8;x.strokeStyle='#ffffff';x.strokeText('z',0,0);x.fillStyle='#6b5a9a';x.fillText('z',0,0)});
  mk('heart',x=>{x.beginPath();x.moveTo(0,30);x.bezierCurveTo(-44,0,-28,-36,0,-14);x.bezierCurveTo(28,-36,44,0,0,30);x.fillStyle='#FF7FA5';x.fill();x.lineWidth=5;x.strokeStyle='#4a3558';x.stroke()});
  mk('fly',x=>{for(const s of[-1,1]){x.beginPath();x.ellipse(s*17,-8,16,20,s*.5,0,7);x.fillStyle='#FFB6D2';x.fill();x.lineWidth=4;x.strokeStyle='#4a3558';x.stroke();x.beginPath();x.ellipse(s*13,16,10,12,-s*.4,0,7);x.fillStyle='#FFD98A';x.fill();x.stroke()}x.beginPath();x.moveTo(0,-20);x.lineTo(0,24);x.lineWidth=6;x.strokeStyle='#4a3558';x.stroke()});
  mk('shield',x=>{x.beginPath();x.moveTo(0,-36);x.lineTo(30,-24);x.bezierCurveTo(30,8,18,28,0,38);x.bezierCurveTo(-18,28,-30,8,-30,-24);x.closePath();x.fillStyle='#7FD1C7';x.fill();x.lineWidth=5;x.strokeStyle='#4a3558';x.stroke();x.beginPath();x.moveTo(-13,0);x.lineTo(-3,11);x.lineTo(15,-11);x.lineWidth=7;x.strokeStyle='#ffffff';x.stroke()});
  mk('conf',x=>{x.rotate(.5);x.fillStyle='#ffffff';x.fillRect(-26,-12,52,24)});
  mk('crumb',x=>{x.beginPath();x.moveTo(-22,-6);x.lineTo(-6,-24);x.lineTo(20,-12);x.lineTo(24,12);x.lineTo(0,24);x.lineTo(-20,14);x.closePath();x.fillStyle='#D99A4E';x.fill();x.lineWidth=5;x.strokeStyle='#4a3558';x.stroke()});
  mk('shadow',x=>{const g=x.createRadialGradient(0,0,2,0,0,46);g.addColorStop(0,'rgba(60,40,80,.34)');g.addColorStop(.6,'rgba(60,40,80,.16)');g.addColorStop(1,'rgba(60,40,80,0)');x.fillStyle=g;x.fillRect(-48,-48,96,96)});
}
function FX(scene,n){this.s=[];for(let i=0;i<n;i++){const sp=new T.Sprite(new T.SpriteMaterial({map:TEX.star,transparent:true,depthWrite:false}));sp.visible=false;sp.renderOrder=5;scene.add(sp);this.s.push(sp)}this.i=0}
FX.prototype={
  reset(){for(let i=0;i<this.i;i++)this.s[i].visible=false;this.i=0},
  put(type,x,y,z,size,alpha,rot,color){const sp=this.s[this.i];if(this.mute&&this.mute[type])return;if(!sp||!(alpha>0.01)||!(size>0))return;this.i++;sp.visible=true;const m=sp.material;m.map=TEX[type];m.opacity=Math.min(1,alpha);m.rotation=rot||0;m.color.setHex(color===undefined?0xffffff:color);sp.position.set(x,y,z);sp.scale.set(size,size,1)},
  /* twinkles scattered round a point */
  sparkle(t,c,r,n,seed,size,type){for(let i=0;i<n;i++){const a=hash(seed+i*3.1)*6.283,rr=r*(.45+.55*hash(seed+i*1.7)),life=(t*.55+hash(seed+i*7.3))%1,s=Math.sin(life*PI);this.put(type||'spark',c[0]+Math.cos(a)*rr,c[1]+Math.sin(a)*rr*.85,c[2]+.25,(size||.34)*s,s,life*1.5)}},
  /* things that drift upwards and fade */
  rise(t,type,c,n,o){o=o||{};for(let i=0;i<n;i++){const life=(t*(o.speed||.28)+i/n+hash((o.seed||0)+i)*.3)%1,sx=(hash((o.seed||0)+i*5.1)-.5)*(o.spread||1);this.put(type,c[0]+sx+Math.sin(life*6+i)*.12,c[1]+life*(o.h||1.6),c[2],(o.size||.32)*(.6+.5*life),Math.sin(life*PI),(o.spin||0)*Math.sin(life*5+i),o.color)}},
  /* a stream from one point to another, with a little arc */
  stream(t,type,a,b,n,o){o=o||{};for(let i=0;i<n;i++){const life=(t*(o.speed||1.3)+i/n)%1,j=(hash(i*2.3+(o.seed||0))-.5)*(o.spread||.3),k=(hash(i*4.7+(o.seed||0))-.5)*(o.spread||.3);
    this.put(type,lerp(a[0],b[0],life)+j*life,lerp(a[1],b[1],life)+k*life+(o.arc||0)*Math.sin(life*PI),lerp(a[2],b[2],life),(o.size||.2)*(.7+.4*life),(o.alpha||1)*Math.min(1,(1-life)*3),0,o.color)}},
  confetti(t,c,n,w,h){const cols=[0xFF7FA5,0xFFD34E,0x7FD1C7,0x9FB8FF,0xB9A3E3,0xFF9F5A];for(let i=0;i<n;i++){const life=(t*(.16+.1*hash(i*1.9))+hash(i*7.7))%1,x=c[0]+(hash(i*3.3)-.5)*w+Math.sin(life*9+i)*.18;this.put('conf',x,c[1]+h*(1-life),c[2]+(hash(i*5.5)-.5),.17+.08*hash(i),Math.min(1,(1-life)*4),life*9+i,cols[i%6])}}
};

/* ---------- cartoon tooth ---------- */
const TW=64,TH=50;
function toothGrid(){const n=(TW+1)*(TH+1),dirs=new Float32Array(n*3),idx=[];let k=0;
  for(let j=0;j<=TH;j++){const th=PI*Math.pow(j/TH,1.55);for(let i=0;i<=TW;i++){const ph=i/TW*2*PI-PI/2;dirs[k++]=Math.sin(th)*Math.cos(ph);dirs[k++]=Math.cos(th);dirs[k++]=Math.sin(th)*Math.sin(ph)}}
  for(let j=0;j<TH;j++)for(let i=0;i<TW;i++){const a=j*(TW+1)+i,b=a+1,c=a+TW+1,d=c+1;idx.push(a,b,c,b,d,c)}
  return {dirs,idx,n}}
const GRID=toothGrid();
const E={x:0,y:0,z:0,yi:0,stain:0,top:0,rr:0,gr:0};
function toothEval(dx,dy,dz,o){
  const n=3.6,r=1/Math.pow(Math.pow(Math.abs(dx),n)+Math.pow(Math.abs(dy),n)+Math.pow(Math.abs(dz),n),1/n);
  let x=dx*r,y=dy*r*.9,z=dz*r*.9;
  const w=1-.13*ease(-.15,-.9,y);x*=w;z*=w;
  const m=ease(.3,.75,dy);let yi=y,stain=0,grv=0;const rr2=x*x+z*z;
  if(m>0){const g=(a,b)=>Math.exp(-((x-a)*(x-a)+(z-b)*(z-b))/.11);
    const cusps=g(.47,.42)+g(-.47,.42)+g(.47,-.42)+g(-.47,-.42);
    const gr=Math.min(1,Math.exp(-x*x/.011)*ease(.84,.5,Math.abs(z))+Math.exp(-z*z/.011)*ease(.9,.55,Math.abs(x)));
    y+=m*(.21*cusps-(o.groove===undefined?.13:o.groove)*gr-.06);yi=y;grv=gr*m;
    if(o.cav){y-=o.cav*.44*Math.exp(-rr2/.1)*m;stain=Math.exp(-rr2/.2)}}
  E.x=x;E.y=y;E.z=z;E.yi=yi;E.stain=stain;E.top=m;E.rr=Math.sqrt(rr2);E.gr=grv}
function fixNormals(geo){geo.computeVertexNormals();const nr=geo.attributes.normal,W=TW+1;
  for(let j=0;j<=TH;j++){const a=j*W,b=a+TW,x=nr.getX(a)+nr.getX(b),y=nr.getY(a)+nr.getY(b),z=nr.getZ(a)+nr.getZ(b),l=Math.hypot(x,y,z)||1;nr.setXYZ(a,x/l,y/l,z/l);nr.setXYZ(b,x/l,y/l,z/l)}
  for(let i=0;i<=TW;i++){nr.setXYZ(i,0,1,0);nr.setXYZ(TH*W+i,0,-1,0)}nr.needsUpdate=true}
const ENAMEL=[1,.985,.94],BROWN=[.62,.4,.24],DENT=[1,.9,.66];
function ToothMesh(dynamic){const geo=new T.BufferGeometry();geo.setAttribute('position',new T.BufferAttribute(new Float32Array(GRID.n*3),3));geo.setAttribute('color',new T.BufferAttribute(new Float32Array(GRID.n*3),3));geo.setIndex(GRID.idx);
  this.geo=geo;this.mat=new T.MeshToonMaterial({color:0xffffff,gradientMap:GRAD,vertexColors:true});this.mesh=part(geo,this.mat,{ol:.04});this.key='';this.update({})}
const BLACK=[.16,.14,.18],PULP=[1,.5,.6];
ToothMesh.prototype.update=function(o){const k=[o.cav||0,o.stain||0,o.dent||0,o.pulp||0,o.black||0].map(v=>v.toFixed(3)).join();if(k===this.key)return;this.key=k;
  const p=this.geo.attributes.position,c=this.geo.attributes.color,d=GRID.dirs,st=o.stain||0,dn=o.dent||0,bl=o.black||0,pu=o.cav?(o.pulp||0):0,col=[0,0,0];
  for(let i=0;i<GRID.n;i++){toothEval(d[i*3],d[i*3+1],d[i*3+2],o);p.setXYZ(i,E.x,E.y,E.z);const a=E.stain*st,b=E.stain*dn*(1-st),g=E.gr*E.gr,q=pu*Math.exp(-E.rr*E.rr/.085)*E.top;
    for(let j=0;j<3;j++){const dark=BROWN[j]+(BLACK[j]-BROWN[j])*bl;let v=ENAMEL[j]+(dark-ENAMEL[j])*a+(DENT[j]-ENAMEL[j])*b;v*=1-[.2,.28,.4][j]*g;col[j]=v+(PULP[j]-v)*q}c.setXYZ(i,col[0],col[1],col[2])}
  p.needsUpdate=c.needsUpdate=true;fixNormals(this.geo);this.geo.computeBoundingSphere()};
/* an upper front tooth, hanging down from the gum */
function incisorGeo(){const geo=new T.BufferGeometry(),pos=new Float32Array(GRID.n*3),d=GRID.dirs,n=3;
  for(let i=0;i<GRID.n;i++){const dx=d[i*3],dy=d[i*3+1],dz=d[i*3+2],r=1/Math.pow(Math.pow(Math.abs(dx),n)+Math.pow(Math.abs(dy),n)+Math.pow(Math.abs(dz),n),1/n);let x=dx*r*.62,y=dy*r*1.05,z=dz*r*.32;x*=1-.2*ease(0,1.05,y);z*=.5+.5*ease(-1.05,.2,y);pos[i*3]=x;pos[i*3+1]=y;pos[i*3+2]=z}
  geo.setAttribute('position',new T.BufferAttribute(pos,3));geo.setIndex(GRID.idx);fixNormals(geo);return geo}
/* a liquid or filling that sits in the grooves or the hole of the tooth */
function FillMesh(){const geo=new T.BufferGeometry();geo.setAttribute('position',new T.BufferAttribute(new Float32Array(GRID.n*3),3));geo.setAttribute('color',new T.BufferAttribute(new Float32Array(GRID.n*3),3));geo.setIndex(GRID.idx);this.geo=geo;this.mat=new T.MeshToonMaterial({color:0xffffff,gradientMap:GRAD,vertexColors:true});this.mesh=new T.Mesh(geo,this.mat);this.key=''}
FillMesh.prototype.update=function(o,level,R,capIntact,col,rim){const k=[o.cav||0,level,R,capIntact?1:0,col[2],rim[2]].map(v=>(+v).toFixed(3)).join();if(k===this.key)return;this.key=k;const p=this.geo.attributes.position,c=this.geo.attributes.color,d=GRID.dirs;
  for(let i=0;i<GRID.n;i++){toothEval(d[i*3],d[i*3+1],d[i*3+2],o);let yf=Math.max(level,E.y);if(capIntact)yf=Math.min(yf,E.yi+.012);
    const th=yf-E.y,q=capIntact?ease(.52,.36,E.rr)*ease(0,.03,th):ease(.004,.075,th);c.setXYZ(i,lerp(rim[0],col[0],q),lerp(rim[1],col[1],q),lerp(rim[2],col[2],q));
    if(E.top>.5&&E.rr<R&&th>.008)p.setXYZ(i,E.x,yf+.006,E.z);else p.setXYZ(i,E.x*.9,E.y*.9-.06,E.z*.9)}
  p.needsUpdate=c.needsUpdate=true;fixNormals(this.geo);this.geo.computeBoundingSphere()};
function crownGeo(){const geo=new T.BufferGeometry(),pos=new Float32Array(GRID.n*3),d=GRID.dirs;
  for(let i=0;i<GRID.n;i++){toothEval(d[i*3],d[i*3+1],d[i*3+2],{groove:.07});let x=E.x*1.1,y=E.y*1.03+.03,z=E.z*1.1;if(y<-.4){const q=clamp((-.4-y)/.5);y=-.4;x*=1-.5*q;z*=1-.5*q}pos[i*3]=x;pos[i*3+1]=y;pos[i*3+2]=z}
  geo.setAttribute('position',new T.BufferAttribute(pos,3));geo.setIndex(GRID.idx);fixNormals(geo);return geo}

/* ---------- faces ---------- */
function mkFace(){const f=new T.Group(),k=flat(DARK),parts={};
  parts.eyes=[-1,1].map(s=>{const e=part(ell(.085,.105,.05),k,{p:[s*.3,0,0],ol:0,to:f});part(ell(.03,.035,.02),flat(0xffffff),{p:[.025,.04,.04],ol:0,to:e});return e});
  parts.shut=[-1,1].map(s=>arc(.085,.024,DARK,{p:[s*.3,-.02,0],r:[0,0,PI],to:f}));
  parts.joy=[-1,1].map(s=>arc(.085,.024,DARK,{p:[s*.3,-.04,0],to:f}));
  parts.smile=arc(.15,.028,DARK,{p:[0,-.2,0],r:[0,0,PI],to:f});
  parts.frown=arc(.09,.026,DARK,{p:[0,-.34,0],to:f});
  parts.oh=part(ell(.07,.09,.04),flat(0x8a3550),{p:[0,-.3,0],ol:0,to:f});
  parts.brows=[-1,1].map(s=>part(cap(.02,.13),k,{p:[s*.3,.19,0],r:[0,0,PI/2-s*.38],ol:0,to:f}));
  parts.cheeks=[-1,1].map(s=>part(ell(.11,.07,.03),flat(0xFFA5B8),{p:[s*.5,-.2,-.03],ol:0,to:f}));
  f.set=(expr,t)=>{const blink=((t||0)+1.3)%3.6<.13;const open=expr==='happy'||expr==='worry'||expr==='wow';
    parts.eyes.forEach(e=>{e.visible=open;e.scale.y=blink?.12:1});parts.shut.forEach(e=>e.visible=expr==='sleep');parts.joy.forEach(e=>e.visible=expr==='joy');
    parts.smile.visible=expr==='happy'||expr==='joy';parts.frown.visible=expr==='worry';parts.oh.visible=expr==='wow'||expr==='sleep';parts.oh.scale.setScalar(expr==='sleep'?.6+.25*Math.sin((t||0)*1.6):1);parts.brows.forEach(b=>b.visible=expr==='worry')};
  f.set('happy',0);return f}

/* ---------- sugar bugs ---------- */
function mkBug(col){const g=new T.Group();part(ell(.17,.15,.16),col,{ol:.025,to:g});
  for(const s of[-1,1]){part(new T.ConeGeometry(.035,.12,8),col,{p:[s*.08,.17,0],r:[0,0,-s*.4],ol:.02,to:g});}
  g.eyes=[-1,1].map(s=>{const w=part(ell(.055,.06,.03),flat(0xffffff),{p:[s*.065,.03,.14],ol:0,to:g});part(ell(.025,.03,.02),flat(DARK),{p:[0,0,.02],ol:0,to:w});return w});
  arc(.045,.014,DARK,{p:[0,-.045,.155],r:[0,0,PI],to:g});return g}

/* ---------- mouth close-up set ---------- */
function ToothSet(){const g=new T.Group(),me={g};
  me.gum=part(ell(4.4,1.05,1.55),0xF58FA6,{p:[0,-1.52,0],to:g});const gumMat=me.gum.material,stone=toon(0xFFE9B0);
  const collarMat=new T.MeshToonMaterial({color:0xFFA9BC,gradientMap:GRAD});
  const xs=[-2.03,0,2.03];me.teeth=[];me.tints=[];me.cols=[];
  xs.forEach((x,i)=>{const tm=new ToothMesh();tm.mesh.position.set(x,i===1?0:-.06,0);if(i!==1)tm.mesh.scale.setScalar(.95);g.add(tm.mesh);me.teeth.push(tm);
    const col=new T.Mesh(new T.TorusGeometry(.93,.17,10,36),i===1?collarMat:toon(0xFFA9BC));col.rotation.x=PI/2;col.scale.set(1,.93,1);col.position.set(x,-.5,0);g.add(col);me.cols.push(col)});
  me.collar=collarMat;const hero=me.teeth[1];me.hero=hero;
  me.face=mkFace();me.face.position.set(0,-.02,.93);hero.mesh.add(me.face);
  me.fill=new FillMesh();hero.mesh.add(me.fill.mesh);
  me.crown=part(crownGeo(),silver(),{ol:.04});g.add(me.crown);
  me.glue=part(ell(.86,.1,.8),0xCFEAF7,{ol:.03,to:me.crown,p:[0,-.46,0]});
  me.ring=part(new T.TorusGeometry(1.0,.1,10,36),0xCFEAF7,{ol:.02,r:[PI/2,0,0],p:[0,-.42,0],to:g});
  me.bugs=[0xB48AE8,0x8FD694,0xFF9F5A].map(c=>{const b=mkBug(c);g.add(b);return b});
  me.seps=[-1,1].map(s=>{const b=part(new T.TorusGeometry(.2,.07,10,24),0x4DA3FF,{ol:.025,r:[0,PI/2,0],p:[s*1.02,.28,0],to:g});b.userData.x=s*1.02;
    /* the two lengths of floss that stretch the band while it is worked down through the contact */
    b.floss=[-1,1].map(q=>part(cyl(.016,.016,1.5,8),0xffffff,{ol:.012,p:[q*.9,.36,0],r:[0,0,-q*1.05],to:b}));return b});
  const capG=new T.Group();part(new T.ConeGeometry(.62,1.05,24),0x7FA8F5,{p:[0,.5,0],to:capG});part(new T.TorusGeometry(.6,.13,10,28),0xffffff,{r:[PI/2,0,0],to:capG,ol:.03});part(ell(.16,.16,.16),0xffffff,{p:[0,1.05,0],to:capG,ol:.03});capG.position.set(.1,1.0,0);capG.rotation.z=-.3;g.add(capG);me.cap=capG;
  me.rolls=[0,1].map(()=>part(cap(.22,1.5),0xFFFDF6,{r:[0,0,PI/2],to:g}));
  me.crumbs=[[.0,.2],[-.3,.0],[.34,.02],[.02,-.3],[-.02,.52]].map(([x,z],i)=>part(ell(.07,.05,.06),0xD99A4E,{p:[x,.84,z],r:[0,i,0],ol:.02,to:hero.mesh}));
  /* upper front teeth for the injured-tooth story: four incisors, with a wire-and-blob splint */
  const F=new T.Group();g.add(F);const fr={g:F,teeth:[],blobs:[]};me.front=fr;part(ell(4.4,1.05,1.55),0xF58FA6,{p:[0,2.15,0],to:F});const ig=incisorGeo();
  [-1.95,-.66,.66,1.95].forEach((x,i)=>{const lat=i===0||i===3,m=part(ig,toon(0xFFFBF0),{ol:.04,p:[x,lat?.18:0,0],to:F});if(lat)m.scale.setScalar(.84);m.userData.home=[x,lat?.18:0];fr.teeth.push(m);
    const col=new T.Mesh(new T.TorusGeometry(lat?.5:.6,.16,10,30),toon(0xFFA9BC));col.rotation.x=PI/2;col.scale.set(1,.6,1);col.position.set(x,1.12,0);F.add(col);
    fr.blobs.push(part(ell(.2,.16,.1),0xffffff,{ol:.025,p:[x,.12,.34],to:F}))});
  fr.face=mkFace();fr.face.scale.setScalar(.72);fr.face.position.set(0,.42,.33);fr.teeth[1].add(fr.face);
  fr.wire=part(new T.TubeGeometry(new T.CatmullRomCurve3([[-2.3,.14,.4],[-1.2,.1,.45],[0,.09,.47],[1.2,.1,.45],[2.3,.14,.4]].map(q=>new T.Vector3(q[0],q[1],q[2]))),30,.04,8),silver(),{ol:.02,to:F});
  fr.shift=k=>{const h=fr.teeth[1];h.position.set(h.userData.home[0]+.07*k,h.userData.home[1]-.32*k,.14*k);h.rotation.z=.17*k};
  fr.splint=(a,w)=>{fr.blobs.forEach((b,i)=>{const q=pop(i*.2,i*.2+.35,a*1.4);b.visible=q>0;b.scale.setScalar(Math.max(.01,q))});fr.wire.visible=w>0;fr.wire.scale.set(Math.max(.01,w),1,1)};
  me.frontMode=()=>{F.visible=true;me.gum.visible=false;me.teeth.forEach(t=>t.mesh.visible=false);me.cols.forEach(c=>c.visible=false)};
  /* rubber dam: a clip round the tooth and a stretchy sheet that only the middle tooth pokes through */
  me.sheet=part(ell(4.7,.09,2.8),0x4FB3DE,{ol:.03,to:g});me.clamp=new T.Group();g.add(me.clamp);part(new T.TorusGeometry(1.04,.08,8,30,PI),silver(),{r:[-PI/2,0,0],ol:.03,to:me.clamp});for(const q of[-1,1])part(ell(.15,.2,.36),silver(),{p:[q*1.04,-.08,.1],ol:.03,to:me.clamp});
  me.damAt=(c,sh)=>{me.clamp.visible=c>0;me.clamp.position.y=lerp(3.6,-.2,Math.min(1,c));me.sheet.visible=sh>0;if(sh>0){me.sheet.position.y=lerp(1.8,-.32,Math.min(1,sh));[0,2].forEach(i=>{me.teeth[i].mesh.visible=false;me.cols[i].visible=false})}};
  /* impression: a tray of putty that comes down over the teeth; and the plaster model made from it */
  me.putty=new T.Group();g.add(me.putty);part(ell(3.55,.5,1.6),0x5AA9FF,{p:[0,.42,0],to:me.putty});part(ell(3.35,.75,1.42),0xFF9CC2,{to:me.putty});
  me.model=()=>{me.gum.material=stone;me.cols.forEach(c=>c.material=stone);me.teeth.forEach(t=>t.mat.color.setRGB(1,.92,.7));me.face.visible=false};
  me.reset=()=>{g.visible=false;me.state={cav:0,stain:0,dent:0};F.visible=false;fr.shift(0);fr.splint(0,0);fr.face.visible=true;me.gum.visible=true;me.gum.material=gumMat;me.cols.forEach((c,i)=>{c.visible=true;c.material=i===1?collarMat:toon(0xFFA9BC)});me.sheet.visible=false;me.clamp.visible=false;me.putty.visible=false;me.expr='happy';me.fill.mesh.visible=false;me.crown.visible=false;me.glue.visible=false;me.ring.visible=false;me.cap.visible=false;
    me.bugs.forEach(b=>{b.visible=false;b.rotation.set(0,0,0)});me.seps.forEach(b=>{b.visible=false;b.scale.setScalar(1);b.rotation.set(0,PI/2,0);b.position.set(b.userData.x,.28,0);b.floss.forEach(f=>f.visible=false)});me.gap(0);me.sick=[0,0,0];[0,2].forEach(i=>{const tm=me.teeth[i].mesh;tm.position.y=-.06;tm.rotation.set(0,0,0);tm.scale.setScalar(.95);tm.visible=true});me.rolls.forEach(b=>{b.visible=false;b.rotation.set(0,0,PI/2);b.scale.setScalar(1)});me.crumbs.forEach(b=>{b.visible=false;b.scale.setScalar(1)});me.cap.scale.setScalar(1);me.ring.scale.setScalar(1);
    me.teeth.forEach(t=>t.mat.color.setRGB(1,1,1));me.collar.color.setHex(0xFFA9BC);hero.mesh.visible=true;hero.mesh.position.set(0,0,0);hero.mesh.rotation.set(0,0,0);hero.mesh.scale.setScalar(1);me.face.position.set(0,-.02,.93);me.face.visible=true};
  /* the little space the separators leave on each side of the tooth */
  me.gap=a=>{[0,2].forEach(i=>{const x=xs[i]+(i?1:-1)*.1*a;me.teeth[i].mesh.position.x=x;me.cols[i].position.x=x})};
  /* one separator going in: k 0..1. Stretched between its floss, see-sawed down through the contact, then let go so it springs round it */
  me.sepIn=(i,k,t)=>{const b=me.seps[i];if(k<=0){b.visible=false;return}b.visible=true;const arrive=ease(0,.18,k),down=ease(.2,.74,k),rel=pop(.78,1,k),st=1-Math.min(1,rel)+.12*Math.max(0,rel-1);
    b.position.y=lerp(3.4,1.5,arrive)+(.28-1.5)*down;b.scale.set(1+.8*st,1-.42*st,1);b.rotation.set(0,PI/2,Math.sin(t*9)*.34*(down>0&&down<1?1:.25)*Math.min(1,st*2));b.floss.forEach(f=>f.visible=rel<.5)};
  /* one separator coming out a few days later */
  me.sepOut=(i,k,t)=>{const b=me.seps[i];b.visible=k<1;const up=ease(.25,1,k);b.position.y=.28+Math.sin(Math.min(k,.25)/.25*PI)*.06+up*3.4;b.rotation.set(0,PI/2,up*5*(i?1:-1));b.position.x=b.userData.x*(1+.1*up)};
  /* plain: the older guides draw the tooth without a face, sugar bugs or nightcap */
  me.apply=t=>{if(me.plain){me.face.visible=false;fr.face.visible=false;me.cap.visible=false;me.bugs.forEach(b=>b.visible=false)}if(F.visible)fr.face.set(me.expr,t);hero.update(me.state);[0,2].forEach(i=>me.teeth[i].update(me.sick[i]?{cav:1,stain:1}:{}));me.face.set(me.expr,t)};
  /* kind: etch (blue gel), seal (white coat), filling (white, in the hole) */
  me.fillTo=(kind,level)=>{const f=me.fill;f.mesh.visible=true;if(kind==='medicine')f.update(me.state,level,.62,true,[.97,.95,.86],[.8,.76,.62]);else if(kind==='sdf')f.update(me.state,level,.62,true,[.62,.82,1],[.4,.62,.95]);else if(kind==='filling')f.update(me.state,level,.62,true,[1,1,1],[.78,.84,.93]);else if(kind==='etch')f.update(me.state,level,.8,false,[.38,.68,1],[.25,.52,.92]);else f.update(me.state,level,.8,false,[.84,.93,1],[.42,.66,.93])};
  me.crownAt=(y,o)=>{o=o||{};const c=me.crown;c.visible=true;c.position.set(o.x||0,y,0);c.rotation.set(o.rx||0,0,o.rz||0);c.scale.setScalar(o.s||1);me.glue.visible=!!o.glue;if(y<.6&&!o.rx&&(o.s||1)>=1)me.bugs.forEach(b=>b.visible=false);if(o.glue)me.glue.scale.set(o.glue,1,o.glue);if(y<.3&&!o.rx){me.face.position.z=.93+.11*(1-y/.3)}};
  me.tint=(i,a)=>{me.teeth[i].mat.color.setRGB(1,lerp(1,.965,a),lerp(1,.76,a))};
  me.blanch=a=>{me.collar.color.setRGB(1,lerp(.66,.9,a),lerp(.74,.92,a))};
  me.bugsDo=(mode,t,k)=>{me.bugs.forEach((b,i)=>{b.visible=true;const ph=i*2.1,base=[[-.2,.86,.18],[.2,.9,.05],[0,.84,-.2]][i];let x=base[0],y=base[1],z=base[2],sy=1,eye=1;
    if(mode==='play'){y+=Math.abs(Math.sin(t*3+ph))*.16;x+=Math.sin(t*1.3+ph)*.06;b.rotation.z=Math.sin(t*3+ph)*.2}
    else if(mode==='sleep'){b.rotation.z=(i-1)*.5*k;y-=.05*k;eye=lerp(1,.12,k);sy=1-.1*k}
    else if(mode==='wash'){const q=ease(i*.18,.55+i*.18,k);x+=(i-1)*2.2*q+Math.sin(t*14+ph)*.03*(1-q);y+=Math.sin(q*PI)*.9-q*.2;b.rotation.z=q*6*(i-1||1);b.visible=q<.98;sy=1-q*.3}
    b.position.set(x,y,z);b.scale.set(1,sy,1);b.eyes.forEach(e=>e.scale.y=eye)})};
  me.reset();return me}

/* ---------- cut-away: a section through three lower back teeth, painted on a plane and redrawn when anything changes ---------- */
function CutSet(){const PX=144,W=8*PX,H=6*PX,X0=-4,Y1=2.4,cvs=document.createElement('canvas');cvs.width=W;cvs.height=H;const x=cvs.getContext('2d'),tex=new T.CanvasTexture(cvs);
  const mesh=new T.Mesh(new T.PlaneGeometry(8,6),new T.MeshBasicMaterial({map:tex,transparent:true,depthWrite:false}));mesh.position.set(0,Y1-3,0);mesh.renderOrder=1;const me={g:mesh,key:''},TAU=PI*2;
  const C={enamel:'#FDFBF2',dentine:'#F3DDA4',pulp:'#F08A9B',hot:'#DE4860',bone:'#F4E5C6',marrow:'#E6D0A6',gum:'#F6A3AE',gumEdge:'#E57F92',pdl:'#C89A9A',ink:'#4a3558'};
  const P={outer(c){c.moveTo(-.84,-.5);c.bezierCurveTo(-1.08,-.2,-1.08,.6,-.82,.88);c.bezierCurveTo(-.7,1.04,-.5,1.1,-.34,.98);c.bezierCurveTo(-.2,.86,-.1,.74,0,.74);c.bezierCurveTo(.1,.74,.2,.86,.34,.98);c.bezierCurveTo(.5,1.1,.7,1.04,.82,.88);c.bezierCurveTo(1.08,.6,1.08,-.2,.84,-.5)},
    roots(c){c.bezierCurveTo(.8,-1.2,.7,-2.2,.55,-2.5);c.bezierCurveTo(.45,-2.62,.36,-2.5,.34,-2.3);c.bezierCurveTo(.3,-1.7,.18,-1.15,0,-1.05);c.bezierCurveTo(-.18,-1.15,-.3,-1.7,-.34,-2.3);c.bezierCurveTo(-.36,-2.5,-.45,-2.62,-.55,-2.5);c.bezierCurveTo(-.7,-2.2,-.8,-1.2,-.84,-.5)},
    dentine(c){c.moveTo(-.84,-.5);c.lineTo(-.76,-.46);c.bezierCurveTo(-.9,-.2,-.9,.5,-.68,.72);c.bezierCurveTo(-.58,.84,-.46,.86,-.34,.76);c.bezierCurveTo(-.2,.62,-.1,.52,0,.52);c.bezierCurveTo(.1,.52,.2,.62,.34,.76);c.bezierCurveTo(.46,.86,.58,.84,.68,.72);c.bezierCurveTo(.9,.5,.9,-.2,.76,-.46);c.lineTo(.84,-.5)},
    chamber(c){c.moveTo(-.3,-.45);c.bezierCurveTo(-.5,-.3,-.52,.05,-.4,.28);c.bezierCurveTo(-.34,.38,-.26,.28,-.2,.16);c.bezierCurveTo(-.1,.04,.1,.04,.2,.16);c.bezierCurveTo(.26,.28,.34,.38,.4,.28);c.bezierCurveTo(.52,.05,.5,-.3,.3,-.45)},
    canals(c){c.bezierCurveTo(.42,-.9,.5,-1.8,.5,-2.36);c.lineTo(.44,-2.36);c.bezierCurveTo(.4,-1.7,.3,-1.0,.14,-.72);c.bezierCurveTo(.05,-.6,-.05,-.6,-.14,-.72);c.bezierCurveTo(-.3,-1.0,-.4,-1.7,-.44,-2.36);c.lineTo(-.5,-2.36);c.bezierCurveTo(-.5,-1.8,-.42,-.9,-.3,-.45)}};
  const mix=(a,b,k)=>{const h=v=>v[0]==='#'?[parseInt(v.slice(1,3),16),parseInt(v.slice(3,5),16),parseInt(v.slice(5,7),16)]:v.slice(4,-1).split(',').map(Number),p=h(a),q=h(b);return 'rgb('+p.map((v,i)=>Math.round(v+(q[i]-v)*k)).join(',')+')'};
  function ground(){x.fillStyle=C.bone;x.fillRect(X0,-3.7,8,2.72);x.fillStyle=C.marrow;for(let i=0;i<46;i++){const bx=X0+hash(i*3.7)*8,by=-3.5+hash(i*9.1)*2.2;x.beginPath();x.ellipse(bx,by,.07+.09*hash(i*1.3),.05+.06*hash(i*5.9),hash(i)*3,0,TAU);x.fill()}
    x.beginPath();x.moveTo(X0,-1.02);for(let i=0;i<=80;i++){const gx=X0+i*.1,k=Math.cos((gx/2.03+.5)*TAU);x.lineTo(gx,-.4+.1*k)}x.lineTo(4,-1.02);x.closePath();x.fillStyle=C.gum;x.fill();x.lineWidth=.03;x.strokeStyle=C.gumEdge;x.stroke()}
  function tooth(cx,o){o=o||{};x.save();x.translate(cx,(o.lift||0)*2.3);if(o.rot){x.translate(0,-1.4);x.rotate(o.rot);x.translate(0,1.4)}
    if(o.crown!==undefined){x.save();x.translate(0,(1-o.crown)*2.7+.2);x.scale(1.13,1.1);x.translate(0,-.2);x.beginPath();P.outer(x);x.closePath();x.globalAlpha=o.cement===undefined?1:o.cement;x.fillStyle='#CFEAF7';x.fill();x.restore()}
    x.beginPath();P.outer(x);P.roots(x);x.closePath();x.fillStyle=C.dentine;x.fill();
    x.beginPath();P.outer(x);x.closePath();x.fillStyle=C.enamel;x.fill();x.beginPath();P.dentine(x);x.closePath();x.fillStyle=C.dentine;x.fill();
    x.beginPath();P.chamber(x);P.canals(x);x.closePath();x.fillStyle=mix(C.pulp,'#F7C9CF',o.numb||0);x.fill();if(o.inflamed){x.save();x.beginPath();P.chamber(x);x.closePath();x.clip();x.globalAlpha=o.inflamed;x.fillStyle=C.hot;x.fillRect(-1,-.34,2,1);x.restore()}
    if(o.slit){x.beginPath();x.moveTo(-.035,.76);x.lineTo(0,.5);x.lineTo(.035,.76);x.closePath();x.fillStyle='#6b5a52';x.fill()}
    const dk=o.decay||0;if(dk>0||o.prep||o.fill||o.pulpotomy||o.seal){x.save();x.beginPath();P.outer(x);x.closePath();x.clip();
      const prox=o.site==='prox',ex=prox?.9-.3*dk:0,ey=prox?.3:.76-.36*dk,rx=(prox?.1:.1)+.42*dk,ry=.08+.42*dk,cav=()=>{x.beginPath();x.ellipse(ex,ey,rx*1.06,ry*1.06,0,0,TAU)};
      if(dk>0){const g=x.createRadialGradient(ex,ey,0,ex,ey,Math.max(rx,ry)),core=mix(mix('#7A4A2B','#4B3A36',o.arrest||0),'#1E1A20',o.black||0),halo=mix(mix('#C99A6B','#8B7468',o.arrest||0),'#3A343C',o.black||0);g.addColorStop(0,core);g.addColorStop(.62,core);g.addColorStop(1,halo);x.beginPath();x.ellipse(ex,ey,rx,ry,0,0,TAU);x.fillStyle=g;x.fill()}
      if(o.prep){x.save();x.globalCompositeOperation='destination-out';x.globalAlpha=o.prep;cav();x.fill();x.restore()}
      if(o.pulpotomy){x.save();x.beginPath();P.chamber(x);x.closePath();x.clip();x.globalCompositeOperation='destination-out';x.globalAlpha=o.pulpotomy;x.fillRect(-1,-.47,2,1.2);x.restore()}
      if(o.dress){x.save();x.beginPath();P.chamber(x);x.closePath();x.clip();x.globalAlpha=o.dress;x.fillStyle='#FFF1BF';x.fillRect(-1,-.47,2,.34);x.strokeStyle='#C9A85A';x.lineWidth=.02;x.strokeRect(-1,-.47,2,.34);x.restore()}
      if(o.fill){const top=Math.max(ey+ry*1.06,1.2),bot=o.pulpotomy?-.13:ey-ry*1.06,lv=bot+(top-bot)*o.fill;for(const path of o.pulpotomy?[cav,()=>{P.chamber(x);x.closePath()}]:[cav]){x.save();x.beginPath();path();x.clip();x.fillStyle='#F4F8FF';x.fillRect(-1.2,bot,2.4,lv-bot);x.restore()}if(o.fill>.98){cav();x.lineWidth=.022;x.strokeStyle='rgba(110,140,185,.9)';x.stroke()}}
      x.restore()}
    if(o.seal){const lv=(o.slit?.5:.74)+((o.slit?.26:0)+.17)*o.seal;x.save();x.beginPath();x.moveTo(-.36,1.0);x.bezierCurveTo(-.2,.86,-.1,.74,-.035,.75);if(o.slit)x.lineTo(0,.5);x.lineTo(.035,.75);x.bezierCurveTo(.1,.74,.2,.86,.36,1.0);x.lineTo(.36,1.3);x.lineTo(-.36,1.3);x.closePath();x.clip();x.fillStyle='#CFE6FF';x.fillRect(-.5,.48,1,lv-.48);x.lineWidth=.02;x.strokeStyle='rgba(90,130,190,.9)';x.beginPath();x.moveTo(-.5,lv);x.lineTo(.5,lv);x.stroke();x.restore()}
    x.beginPath();P.dentine(x);x.lineWidth=.014;x.strokeStyle='rgba(74,53,88,.3)';x.stroke();x.beginPath();P.outer(x);P.roots(x);x.closePath();x.lineWidth=.034;x.strokeStyle=C.ink;x.stroke();
    if(o.crown!==undefined){x.save();x.translate(0,(1-o.crown)*2.7+.2);x.scale(1.13,1.1);x.translate(0,-.2);x.lineCap='round';x.beginPath();P.outer(x);x.lineWidth=.13;x.strokeStyle=C.ink;x.stroke();x.beginPath();P.outer(x);x.lineWidth=.085;x.strokeStyle='#B9C3D2';x.stroke();x.beginPath();P.outer(x);x.lineWidth=.025;x.strokeStyle='#F2F5FA';x.stroke();x.restore()}
    x.restore()}
  /* o: decay, site, arrest, black, prep, fill, pulpotomy, dress, inflamed, crown (0..1 seated), cement, seal, slit, bristle, lift, rot, clot, numb, sep, gap */
  me.draw=o=>{const k=JSON.stringify(o,(q,v)=>typeof v==='number'?Math.round(v*200)/200:v);if(k===me.key)return;me.key=k;x.setTransform(1,0,0,1,0,0);x.clearRect(0,0,W,H);x.setTransform(PX,0,0,-PX,-X0*PX,Y1*PX);x.lineJoin='round';
    ground();const gap=(o.gap||0)*.1;
    const socket=()=>{x.beginPath();x.moveTo(.84,-.5);P.roots(x);x.lineWidth=.09;x.strokeStyle=C.pdl;x.stroke()};
    for(const s of[-1,1]){x.save();x.translate(s*(2.03+gap),0);socket();x.restore();tooth(s*(2.03+gap))}
    socket();
    if(o.clot){x.save();x.beginPath();x.moveTo(.84,-.5);P.roots(x);x.closePath();x.globalAlpha=o.clot;x.fillStyle='#B4465A';x.fill();x.restore()}
    tooth(0,o);
    if(o.sep)for(const s of[-1,1]){x.beginPath();x.arc(s*1.02,.3,.12*o.sep,0,TAU);x.fillStyle='#4DA3FF';x.fill();x.lineWidth=.03;x.strokeStyle=C.ink;x.stroke()}
    if(o.bristle){x.beginPath();x.arc(0,.76+.09,.085,0,TAU);x.fillStyle='#7FD1C7';x.globalAlpha=o.bristle;x.fill();x.lineWidth=.02;x.strokeStyle=C.ink;x.stroke();x.fillStyle='#7FD1C7';x.fillRect(-.085,.85,.17,1.6);x.strokeRect(-.085,.85,.17,1.6);x.globalAlpha=1}
    if(o.numb){for(const s of[-1,1]){const g=x.createRadialGradient(s*.5,-2.3,0,s*.5,-2.3,1.1);g.addColorStop(0,'rgba(120,190,255,'+(.75*o.numb)+')');g.addColorStop(1,'rgba(120,190,255,0)');x.fillStyle=g;x.fillRect(-2,-3.6,4,2.6)}}
    tex.needsUpdate=true};
  return me}

/* ---------- dental tools: tip at the origin, handle rising along +Y ---------- */
function mkTool(kind){const g=new T.Group();
  const handle=(col,len,r,y0)=>part(cap(r,len),col,{p:[0,y0+len/2+r,0],to:g});
  if(kind==='mirror'){handle(0x7FD1C7,1.7,.09,.95);part(cyl(.05,.05,.8),0xC5CEDB,{p:[0,.6,0],to:g});const d=new T.Group();d.position.set(0,.1,0);d.rotation.x=1.05;g.add(d);part(cyl(.4,.4,.08,30),0xC5CEDB,{to:d});part(cyl(.32,.32,.02,30),silver(),{p:[0,.05,0],ol:0,to:d})}
  else if(kind==='polish'){handle(0x7FD1C7,1.7,.11,.75);part(cyl(.13,.13,.5),0xC5CEDB,{p:[0,.5,0],to:g});const c=new T.Group();g.add(c);part(cyl(.2,.13,.24,18),0xFFD34E,{p:[0,.12,0],to:c});part(ell(.05,.03,.05),0xFF9F5A,{p:[.13,.1,0],ol:0,to:c});g.spin=c}
  else if(kind==='paint'){handle(0xFF9FBE,1.9,.07,.45);part(cyl(.07,.05,.22),0xC5CEDB,{p:[0,.36,0],to:g});g.tipMat=new T.MeshToonMaterial({color:0xffffff,gradientMap:GRAD});part(ell(.1,.17,.1),g.tipMat,{p:[0,.14,0],ol:.03,to:g})}
  else if(kind==='syringe'){part(cyl(.035,.02,.55),0xC5CEDB,{p:[0,.27,0],ol:.02,to:g});part(cyl(.17,.17,1.25),0x5AA9FF,{p:[0,1.15,0],to:g});part(cyl(.26,.26,.07),0xC5CEDB,{p:[0,1.8,0],to:g});part(cyl(.06,.06,.5),0xC5CEDB,{p:[0,2.08,0],to:g});part(cyl(.2,.2,.07),0xC5CEDB,{p:[0,2.34,0],to:g})}
  else if(kind==='spray'){handle(0x9FB8FF,1.7,.1,.9);part(cyl(.045,.045,.95),0xC5CEDB,{p:[0,.47,0],to:g})}
  else if(kind==='light'){handle(0xFF9F5A,1.6,.15,1.0);part(cyl(.1,.12,.75),0x5B6B8C,{p:[0,.62,0],to:g});part(ell(.17,.14,.17),0x5B6B8C,{p:[0,.2,0],to:g});part(ell(.11,.06,.11),flat(0x9FD0FF),{p:[0,.09,0],ol:0,to:g});
    g.beam=new T.Mesh(new T.ConeGeometry(.75,1.5,28,1,true),new T.MeshBasicMaterial({color:0x6FB2FF,transparent:true,opacity:.35,depthWrite:false,side:T.DoubleSide}));g.beam.position.y=-.68;g.add(g.beam)}
  else if(kind==='drill'){handle(0x9FB8FF,1.6,.11,.95);part(cyl(.08,.1,.6),0xC5CEDB,{p:[0,.72,0],to:g});part(cyl(.15,.15,.3),0xC5CEDB,{p:[0,.36,0],to:g});const b=new T.Group();g.add(b);part(cyl(.035,.02,.26,8),0x8fa3b8,{p:[0,.1,0],ol:.015,to:b});g.spin=b}
  else if(kind==='straw'){const c=new T.CatmullRomCurve3([[0,0,0],[0,.6,0],[.12,1.3,0],[.55,1.95,0],[1.3,2.4,0],[2.2,2.6,0]].map(p=>new T.Vector3(p[0],p[1],p[2])));part(new T.TubeGeometry(c,30,.1,12),0xBDE6F7,{to:g});part(new T.TorusGeometry(.1,.035,8,16),0x7FB8DD,{r:[PI/2,0,0],ol:0,to:g})}
  else if(kind==='bud'){part(cyl(.035,.035,2.1),0xffffff,{p:[0,1.2,0],ol:.02,to:g});part(ell(.12,.17,.12),0xffffff,{p:[0,.17,0],ol:.03,to:g});part(ell(.105,.09,.105),0xFF8FB8,{p:[0,.07,0],ol:0,to:g})}
  else if(kind==='ball'){handle(0xFFD34E,1.8,.08,.6);part(cyl(.035,.035,.6),0xC5CEDB,{p:[0,.35,0],ol:.02,to:g});part(ell(.09,.09,.09),0xC5CEDB,{p:[0,.07,0],ol:.02,to:g})}
  else if(kind==='mask'){mkMask(g)}
  else if(kind==='roll'){part(cap(.22,1.3),0xFFFDF6,{r:[0,0,PI/2],to:g})}
  else if(kind==='holder'){part(ell(.2,.05,.22),0x5AA9FF,{to:g,ol:.025});part(cyl(.04,.04,1.0,10),0x5AA9FF,{p:[.55,0,.1],r:[0,0,PI/2],ol:.02,to:g});part(new T.TorusGeometry(.32,.05,8,26),0x5AA9FF,{p:[1.05,0,.1],r:[0,PI/2,0],ol:.02,to:g})}
  else if(kind==='xray'){part(cyl(.26,.34,.7,22),0xDDE3EC,{p:[.35,0,0],r:[0,0,PI/2],to:g});part(cyl(.52,.52,.95,26),0xF3F5F9,{p:[1.15,0,0],r:[0,0,PI/2],to:g});part(new T.TorusGeometry(.53,.05,8,28),0x4DB6AC,{p:[1.15,0,0],r:[0,PI/2,0],ol:0,to:g});part(cap(.11,2.6),0xC5CEDB,{p:[2.1,1.25,-.2],r:[0,0,-.75],to:g})}
  else if(kind==='opg'){part(new T.TorusGeometry(1.75,.11,8,44,PI*1.15),0xDDE3EC,{r:[PI/2,0,-.25],to:g});const a0=-.25,a1=PI*1.15-.25;part(ell(.2,.6,.34),0xF3F5F9,{p:[Math.cos(a0)*1.75,-.55,-Math.sin(a0)*1.75],to:g});part(ell(.3,.55,.3),0x4DB6AC,{p:[Math.cos(a1)*1.75,-.5,-Math.sin(a1)*1.75],to:g});part(cyl(.1,.1,1.6),0xDDE3EC,{p:[0,.8,-1.75],to:g})}
  else if(kind==='screen'){part(new T.BoxGeometry(3.1,2.1,.14),flat(0x3D2B4F),{ol:0,to:g});const tex=cv(256,160,(x,w,h)=>{x.fillStyle='#16233f';x.fillRect(0,0,w,h);for(let i=0;i<5;i++){const cx=34+i*47,g2=x.createLinearGradient(0,30,0,140);g2.addColorStop(0,'#f4f8ff');g2.addColorStop(.5,'#c9d6ea');g2.addColorStop(1,'rgba(150,170,200,.25)');x.fillStyle=g2;x.beginPath();x.moveTo(cx-18,40);x.quadraticCurveTo(cx,26,cx+18,40);x.lineTo(cx+16,78);x.quadraticCurveTo(cx+10,130,cx+7,132);x.lineTo(cx+2,92);x.lineTo(cx-2,92);x.lineTo(cx-7,132);x.quadraticCurveTo(cx-10,130,cx-16,78);x.closePath();x.fill()}});
    const pic=new T.Mesh(new T.PlaneGeometry(2.85,1.8),new T.MeshBasicMaterial({map:tex}));pic.position.z=.08;g.add(pic);part(cyl(.1,.1,1.5),0xC5CEDB,{p:[0,-1.75,-.05],to:g})}
  else if(kind==='chair'){part(ell(1.0,.2,.8),0xC5CEDB,{p:[0,.2,0],to:g});g.col=part(cyl(.22,.22,1,18),0xDDE3EC,{p:[0,.8,0],to:g});const top=new T.Group();top.position.y=1.42;g.add(top);g.top=top;
    part(ell(1.2,.22,.9),0x4DB6AC,{p:[0,-.16,.1],to:top});part(ell(1.32,1.6,.2),0x4DB6AC,{p:[0,1.45,-.78],r:[-.1,0,0],to:top});part(ell(.78,.5,.18),0x7FD1C7,{p:[0,3.05,-.95],to:top});for(const s of[-1,1])part(cap(.1,.9),0xC5CEDB,{p:[s*1.22,.3,.1],r:[PI/2,0,0],to:top})}
  else if(kind==='lamp'){part(cyl(.56,.5,.22,28),0xF3F5F9,{to:g,p:[0,.11,0]});part(cyl(.44,.44,.04,28),flat(0xFFF3B0),{p:[0,-.01,0],ol:0,to:g});part(cap(.08,2.4),0xC5CEDB,{p:[0,1.45,0],to:g})}
  else if(kind==='toothbrush'){part(ell(.15,.3,.14),0xffffff,{to:g,ol:.025});part(ell(.12,.36,.07),0xFF9FBE,{p:[0,0,.15],to:g});part(cap(.075,1.9),0xFF9FBE,{p:[0,1.35,.15],to:g})}
  else if(kind==='tray'){part(new T.TorusGeometry(.46,.15,10,26,PI),0x5AA9FF,{r:[PI/2,0,0],to:g});part(new T.TorusGeometry(.46,.11,10,26,PI),0xFF9CC2,{r:[PI/2,0,0],p:[0,.09,0],ol:0,to:g});part(cyl(.06,.06,.6,10),0x5AA9FF,{p:[0,0,.78],r:[PI/2,0,0],to:g})}
  else if(kind==='scanner'){handle(0x5B6B8C,1.6,.13,.7);part(ell(.17,.36,.2),0xF3F5F9,{p:[0,.36,0],to:g});part(ell(.1,.05,.12),flat(0x9FD0FF),{p:[0,.03,0],ol:0,to:g})}
  else if(kind==='damface'){part(ell(.84,.7,.05),0x4FB3DE,{to:g,ol:.03});const f=part(new T.TorusGeometry(.84,.045,8,34),0x5B6B8C,{p:[0,0,.03],ol:.02,to:g});f.scale.y=.84;part(ell(.1,.13,.08),0xffffff,{p:[0,-.05,.07],ol:.025,to:g})}
  else if(kind==='peg'){part(ell(.18,.11,.15),0x9FB8FF,{to:g,ol:.025});part(ell(.06,.04,.05),flat(0xFF6B6B),{p:[0,.09,.07],ol:0,to:g})}
  else if(kind==='cream'){part(ell(.16,.07,.14),0xffffff,{to:g,ol:.025})}
  else if(kind==='cannula'){part(ell(.18,.09,.16),0xffffff,{to:g,ol:.025});part(cyl(.045,.045,.22,10),0xFF9FBE,{p:[.09,.1,.06],r:[0,0,-.9],ol:.02,to:g})}
  else if(kind==='plaster'){part(ell(.19,.08,.16),0xF3C9A0,{to:g,ol:.025});part(ell(.08,.06,.08),0xFBE6CF,{p:[0,.03,.06],ol:0,to:g})}
  else if(kind==='blanket'){part(ell(1.45,.64,1.02),0xFFE08A,{to:g});for(const x of[-.7,0,.7])part(ell(.13,.62,1.0),0xFFC94D,{p:[x,.035,.02],ol:0,to:g})}
  else if(kind==='bed'){const mg=new T.CapsuleGeometry(.45,4.6,6,16);mg.rotateZ(PI/2);mg.scale(1,1,1.9);const fg=new T.CapsuleGeometry(.3,5,6,16);fg.rotateZ(PI/2);fg.scale(1,1,3);
    part(fg,0xD39A63,{p:[0,.5,0],to:g});part(mg,0xFDFDFD,{p:[0,.8,0],to:g});part(ell(.18,1.0,.95),0xD39A63,{p:[-2.95,1.2,0],to:g});part(ell(.9,.3,.75),0xDCEBFA,{p:[-1.25,1.3,-.1],to:g});for(const x of[-2.3,2.3])part(cyl(.1,.1,.5),0xA8703F,{p:[x,.2,.62],to:g})}
  return g}
function mkMask(g){const m=new T.MeshToonMaterial({color:0x9EDBF2,gradientMap:GRAD,transparent:true,opacity:.9});part(ell(.34,.28,.26),m,{to:g});part(new T.TorusGeometry(.3,.045,8,24),0x5FB4DC,{p:[0,0,.12],ol:0,to:g});part(ell(.07,.07,.05),0x5FB4DC,{p:[0,0,.27],ol:0,to:g})}

/* ---------- animal friends ---------- */
const HEAD_Y=.8;
const CRIT={
  hippo:{col:0xB9A3E3,belly:0xE6DCFA,eye:[.42,.3,.76],mouth:[0,-.56,1.1],mw:1.5,cheek:[.78,.02,.5],paw:0xA48BD6},
  rabbit:{tall:1,col:0xFCEBD6,belly:0xffffff,eye:[.36,.12,.8],mouth:[0,-.52,.8],mw:.8,cheek:[.62,-.2,.62],paw:0xFCEBD6},
  croc:{yaw:.72,col:0x8CCB6B,belly:0xECF5B8,eye:[.42,.84,.52],mouth:[0,-.3,1.86],mw:.9,cheek:[.6,-.12,.78],paw:0x78B85A},
  tiger:{col:0xFFA94D,belly:0xFFF1DC,eye:[.36,.14,.81],mouth:[0,-.47,.93],mw:.85,cheek:[.66,-.2,.6],paw:0xFFA94D},
  koala:{col:0xAAB5C9,belly:0xF1F4F9,eye:[.42,.16,.79],mouth:[0,-.52,.78],mw:.8,cheek:[.62,-.22,.62],paw:0x97A3B9},
  panda:{col:0xFDFBF5,belly:0xffffff,arm:0x57506E,paw:0x57506E,eye:[.37,.12,.86],mouth:[0,-.5,.88],mw:.8,cheek:[.68,-.22,.58]},
  pandaBig:{like:'panda',col:0xFDFBF5,belly:0xffffff,arm:0x57506E,paw:0x57506E,eye:[.37,.12,.86],mouth:[0,-.5,.88],mw:.8,cheek:[.68,-.22,.58]},
  bear:{col:0xC08A5A,body:0x7DB5E8,belly:0xA9D0F2,eye:[.36,.14,.81],mouth:[0,-.47,.93],mw:.85,cheek:[.66,-.2,.6],paw:0xC08A5A},
  dog:{col:0xE8BE8A,belly:0xFFF6E6,eye:[.36,.14,.83],mouth:[0,-.47,.93],mw:.85,cheek:[.66,-.2,.6],paw:0xE8BE8A},
  lion:{col:0xF7C76B,belly:0xFFF3DC,eye:[.36,.14,.81],mouth:[0,-.47,.93],mw:.85,cheek:[.64,-.2,.62],paw:0xF7C76B},
  monkey:{col:0x9E6E4C,belly:0xF6DDBD,eye:[.3,.16,.92],mouth:[0,-.42,.95],mw:1,cheek:[.6,-.24,.66],paw:0x9E6E4C},
  fox:{col:0xF2894A,belly:0xFFF6EA,eye:[.36,.16,.8],mouth:[0,-.46,.98],mw:.75,cheek:[.7,-.2,.56],paw:0x5A3A2E},
  cat:{col:0xBFC3D6,belly:0xffffff,eye:[.36,.16,.8],mouth:[0,-.46,.92],mw:.7,cheek:[.68,-.2,.58],paw:0xffffff},
  mouse:{col:0xD2C0AE,belly:0xFFF5EA,eye:[.34,.14,.82],mouth:[0,-.47,.9],mw:.65,cheek:[.64,-.22,.6],paw:0xFFC9D4},
  penguin:{col:0x44507A,belly:0xffffff,eye:[.32,.18,.88],mouth:[0,-.3,.95],mw:0,cheek:[.6,-.12,.66],paw:0xFF9F5A},
  pig:{col:0xFFB9CB,belly:0xFFDCE5,eye:[.38,.22,.79],mouth:[0,-.58,.8],mw:.8,cheek:[.7,-.16,.56],paw:0xF58FA6},
  frog:{col:0x9BD65A,belly:0xF3F9CC,eye:[.46,.86,.5],mouth:[0,-.26,.87],mw:1.7,cheek:[.68,-.08,.6],paw:0x86C246},
  owl:{col:0xB98558,body:0x4DB6AC,belly:0xE8F8F5,eye:[.36,.12,.93],mouth:[0,-.4,.8],mw:0,cheek:[.7,-.25,.55],paw:0xFF9F5A}
};
function critter(kind){const P=CRIT[kind],K=P.like||kind,g=new T.Group(),root=new T.Group(),c={g,kind,P,root};g.add(root);
  const sh=new T.Sprite(new T.SpriteMaterial({map:TEX.shadow,transparent:true,depthWrite:false}));sh.scale.set(3.2,.9,1);sh.position.set(0,.02,0);g.add(sh);c.shadow=sh;
  part(ell(.8,.86,.7),P.body||P.col,{p:[0,.98,0],to:root});
  part(ell(.56,.6,.4),P.belly,{p:[0,.9,.36],ol:0,to:root});
  for(const s of[-1,1])part(ell(.3,.2,.42),P.paw,{p:[s*.42,.2,.2],to:root});
  c.arms=[-1,1].map(s=>{const piv=new T.Group();piv.position.set(s*.68,1.42,.05);root.add(piv);part(ell(.2,.44,.2),P.arm||P.col,{p:[0,-.36,0],to:piv});return piv});
  const head=new T.Group();head.position.set(0,1.62,0);root.add(head);c.head=head;const H=new T.Group();H.position.y=HEAD_Y;head.add(H);c.H=H;
  part(ell(1,.9,.88),P.col,{to:H});
  const k=flat(DARK),W=flat(0xffffff);
  const eye=(s,sc)=>{const e=new T.Group();e.position.set(s*P.eye[0],P.eye[1],P.eye[2]);H.add(e);const b=part(ell(.11,.13,.08),k,{ol:0,to:e});if(sc)b.scale.setScalar(sc);part(ell(.035,.04,.03),W,{p:[.03,.05,.07*(sc||1)],ol:0,to:e});return e};
  const ear=(geo,col,p,r,inner,ip)=>{for(const s of[-1,1]){const e=part(geo,col,{p:[s*p[0],p[1],p[2]],r:[r[0],0,-s*r[2]],to:H});if(inner)part(inner[0],inner[1],{p:ip,ol:0,to:e})}};
  if(K==='hippo'){ear(ell(.2,.24,.12),P.col,[.62,.8,-.05],[0,0,.3],[ell(.11,.14,.06),0xF7A9C4],[0,0,.08]);
    part(ell(.84,.54,.6),0xCDBDF2,{p:[0,-.34,.56],to:H});for(const s of[-1,1]){part(ell(.07,.05,.05),flat(0x7d62b0),{p:[s*.26,-.03,1.02],ol:0,to:H});part(ell(.09,.11,.07),0xffffff,{p:[s*.36,-.84,.9],ol:.025,to:H})}}
  else if(K==='rabbit'){ear(ell(.21,.8,.13),P.col,[.36,1.42,-.08],[0,0,.13],[ell(.11,.6,.06),0xFFB3C7],[0,-.05,.09]);
    for(const s of[-1,1])part(ell(.25,.2,.2),0xffffff,{p:[s*.18,-.34,.76],ol:.025,to:H});part(ell(.09,.07,.06),0xFF8FB0,{p:[0,-.2,.95],ol:0,to:H});
    for(const s of[-1,1])part(ell(.065,.1,.04),0xffffff,{p:[s*.068,-.6,.84],ol:.02,to:H});part(ell(.3,.3,.3),0xffffff,{p:[0,.75,-.72],to:root})}
  else if(K==='croc'){part(ell(.5,.2,1.0),0xECF5B8,{p:[0,-.4,.82],to:H});part(ell(.54,.3,1.06),P.col,{p:[0,-.2,.84],to:H});for(const s of[-1,1]){part(ell(.27,.27,.25),P.col,{p:[s*.42,.74,.3],to:H});part(ell(.09,.07,.09),0x6FAE52,{p:[s*.19,.08,1.66],ol:.02,to:H});
      for(let i=0;i<5;i++)part(new T.ConeGeometry(.065,.17,10),0xffffff,{p:[s*(.5-.045*i-(i===4?.08:0)),-.36,.66+i*.26],r:[PI,0,0],ol:.02,to:H})}
    for(let i=0;i<3;i++)part(new T.ConeGeometry(.12,.26,10),0x6FAE52,{p:[0,.92-.1*i*i,-.2-.33*i],r:[-.5*i,0,0],ol:.025,to:H});
    part(ell(.26,.24,.75),P.col,{p:[0,.42,-.95],r:[.35,0,0],to:root});part(ell(.14,.13,.4),P.col,{p:[0,.72,-1.65],r:[.7,0,0],to:root})}
  else if(K==='tiger'){ear(ell(.3,.3,.14),P.col,[.68,.7,-.02],[0,0,.2],[ell(.17,.17,.07),0xFFF1DC],[0,-.02,.09]);
    part(ell(.44,.31,.3),0xFFF1DC,{p:[0,-.3,.68],ol:.025,to:H});part(ell(.1,.07,.06),0xD9695A,{p:[0,-.15,.96],ol:0,to:H});
    const st=flat(0x5A3A2E);[[0,.83,.42,0],[-.26,.8,.4,.35],[.26,.8,.4,-.35]].forEach(q=>part(ell(.05,.15,.06),st,{p:[q[0],q[1],q[2]],r:[-.85,0,q[3]],ol:0,to:H}));
    for(const s of[-1,1]){[[.93,.12,.3],[.9,-.14,.34]].forEach(q=>part(ell(.15,.045,.07),st,{p:[s*q[0],q[1],q[2]],r:[0,s*.9,0],ol:0,to:H}));[[.76,1.2],[.78,.88]].forEach(q=>part(ell(.1,.04,.18),st,{p:[s*q[0],q[1],.12],r:[0,0,s*.25],ol:0,to:root}))}
    part(ell(.13,.13,.55),P.col,{p:[.2,.6,-.95],r:[.9,.3,0],to:root});part(ell(.15,.15,.2),0x5A3A2E,{p:[.3,1.05,-1.25],to:root})}
  else if(K==='koala'){for(const s of[-1,1]){part(ell(.5,.5,.26),P.col,{p:[s*.95,.52,-.08],to:H});part(ell(.3,.3,.12),0xFFE3EC,{p:[s*.95,.5,.12],ol:0,to:H})}
    part(ell(.2,.3,.16),0x4A4560,{p:[0,-.1,.86],ol:.025,to:H})}
  else if(K==='owl'){for(const s of[-1,1]){part(new T.ConeGeometry(.2,.5,12),P.col,{p:[s*.58,.9,0],r:[0,0,-s*.45],to:H});part(ell(.42,.42,.16),0xFFF1DC,{p:[s*.36,.12,.72],ol:0,to:H});part(new T.TorusGeometry(.33,.035,8,28),flat(INK),{p:[s*.36,.12,.9],ol:0,to:H})}
    part(new T.ConeGeometry(.13,.3,12),0xFF9F5A,{p:[0,-.2,.95],r:[PI*.62,0,0],ol:.025,to:H});part(cap(.025,.1),flat(INK),{p:[0,.14,.93],r:[0,0,PI/2],ol:0,to:H})}
  else if(K==='panda'){ear(ell(.3,.3,.15),P.arm,[.7,.72,-.02],[0,0,.2]);for(const s of[-1,1])part(ell(.23,.29,.1),flat(P.arm),{p:[s*.37,.1,.75],r:[0,s*.3,-s*.4],ol:0,to:H});
    part(ell(.34,.25,.24),0xffffff,{p:[0,-.3,.7],ol:.025,to:H});part(ell(.1,.07,.06),P.arm,{p:[0,-.17,.93],ol:0,to:H})}
  else if(K==='bear'){ear(ell(.28,.28,.14),P.col,[.7,.7,-.02],[0,0,.2],[ell(.15,.15,.07),0xF3D9B8],[0,-.02,.09]);part(ell(.42,.3,.3),0xF3D9B8,{p:[0,-.3,.68],ol:.025,to:H});part(ell(.11,.08,.06),0x4A4560,{p:[0,-.15,.96],ol:0,to:H});
    part(ell(.92,.4,.84),P.body,{p:[0,.6,-.04],to:H})}
  else if(K==='dog'){for(const s of[-1,1])part(ell(.24,.56,.15),0x9A6A3C,{p:[s*.9,.2,.02],r:[0,0,s*.22],to:H});part(ell(.25,.3,.1),flat(0xC99560),{p:[.37,.13,.74],r:[0,.3,-.3],ol:0,to:H});
    part(ell(.42,.3,.3),0xFFF6E6,{p:[0,-.3,.68],ol:.025,to:H});part(ell(.12,.09,.07),0x4A4560,{p:[0,-.14,.96],ol:0,to:H});part(ell(.13,.13,.4),P.col,{p:[0,.85,-.85],r:[-.9,0,0],to:root})}
  else if(K==='lion'){for(let i=0;i<11;i++){const a=i/11*2*PI+PI/2;part(ell(.36,.36,.3),0xD0822F,{p:[Math.cos(a)*.98,Math.sin(a)*.9,-.16],to:H})}ear(ell(.2,.2,.12),P.col,[.6,.74,.12],[0,0,.2],[ell(.11,.11,.06),0xFFE2B8],[0,-.01,.08]);
    part(ell(.42,.3,.3),0xFFF3DC,{p:[0,-.3,.68],ol:.025,to:H});part(ell(.11,.08,.06),0xB5603A,{p:[0,-.15,.96],ol:0,to:H});part(ell(.09,.09,.5),P.col,{p:[.15,.6,-.95],r:[.8,.3,0],to:root});part(ell(.17,.17,.2),0xD0822F,{p:[.26,1.02,-1.25],to:root})}
  else if(K==='monkey'){for(const s of[-1,1]){part(ell(.3,.3,.14),P.col,{p:[s*1.0,.08,0],to:H});part(ell(.17,.17,.07),0xF6DDBD,{p:[s*1.0,.08,.1],ol:0,to:H});part(ell(.4,.4,.2),0xF6DDBD,{p:[s*.26,.14,.7],ol:0,to:H})}
    part(ell(.52,.36,.3),0xF6DDBD,{p:[0,-.32,.68],ol:.025,to:H});for(const s of[-1,1])part(ell(.03,.04,.03),flat(0x6b4a35),{p:[s*.07,-.2,.97],ol:0,to:H});
    part(new T.TubeGeometry(new T.CatmullRomCurve3([[0,.5,-.6],[.55,.8,-1.1],[.95,1.5,-1.05],[.8,2.0,-.85],[.5,1.85,-.8]].map(q=>new T.Vector3(q[0],q[1],q[2]))),24,.09,10),P.col,{to:root})}
  else if(K==='fox'){for(const s of[-1,1]){part(new T.ConeGeometry(.3,.66,14),P.col,{p:[s*.6,.98,-.02],r:[0,0,-s*.3],to:H});part(new T.ConeGeometry(.15,.38,12),0x5A3A2E,{p:[s*.6,.98,.12],r:[0,0,-s*.3],ol:0,to:H});part(ell(.44,.36,.3),0xffffff,{p:[s*.46,-.34,.5],ol:.025,to:H})}
    part(ell(.3,.22,.34),0xffffff,{p:[0,-.3,.72],ol:.025,to:H});part(ell(.1,.07,.06),0x4A4560,{p:[0,-.2,1.03],ol:0,to:H});part(ell(.3,.3,.7),P.col,{p:[.25,.75,-1.05],r:[.7,.25,0],to:root});part(ell(.2,.2,.3),0xffffff,{p:[.42,1.2,-1.5],r:[.7,.25,0],to:root})}
  else if(K==='cat'){for(const s of[-1,1]){part(new T.ConeGeometry(.3,.6,14),P.col,{p:[s*.6,.96,-.02],r:[0,0,-s*.3],to:H});part(new T.ConeGeometry(.15,.34,12),0xFFB3C7,{p:[s*.6,.96,.12],r:[0,0,-s*.3],ol:0,to:H});for(const a of[-.12,.14])part(cap(.012,.46),flat(INK),{p:[s*.7,-.3+a*.5,.7],r:[0,0,PI/2+s*a],ol:0,to:H})}
    part(ell(.34,.24,.28),0xffffff,{p:[0,-.3,.68],ol:.025,to:H});part(ell(.08,.06,.05),0xFF8FB0,{p:[0,-.19,.95],ol:0,to:H});[[0,.83,.42,0],[-.26,.8,.4,.35],[.26,.8,.4,-.35]].forEach(q=>part(ell(.05,.15,.06),flat(0x8A8FAA),{p:[q[0],q[1],q[2]],r:[-.85,0,q[3]],ol:0,to:H}));
    part(new T.TubeGeometry(new T.CatmullRomCurve3([[0,.5,-.6],[.5,.7,-1.05],[.85,1.4,-1.0],[.75,2.0,-.85]].map(q=>new T.Vector3(q[0],q[1],q[2]))),20,.11,10),P.col,{to:root})}
  else if(K==='mouse'){for(const s of[-1,1]){part(ell(.52,.52,.1),P.col,{p:[s*.84,.76,-.1],to:H});part(ell(.36,.36,.05),0xFFC9D4,{p:[s*.84,.76,-.02],ol:0,to:H});for(const a of[-.12,.14])part(cap(.012,.46),flat(INK),{p:[s*.66,-.28+a*.5,.72],r:[0,0,PI/2+s*a],ol:0,to:H})}
    part(ell(.3,.22,.3),0xFFF5EA,{p:[0,-.28,.7],ol:.025,to:H});part(ell(.08,.06,.05),0xFF8FB0,{p:[0,-.2,.99],ol:0,to:H});part(ell(.06,.09,.04),0xffffff,{p:[0,-.56,.86],ol:.02,to:H});
    part(new T.TubeGeometry(new T.CatmullRomCurve3([[0,.4,-.6],[.6,.3,-1.1],[1.1,.6,-1.0],[1.3,1.1,-.8]].map(q=>new T.Vector3(q[0],q[1],q[2]))),20,.05,8),0xFFC9D4,{ol:.02,to:root})}
  else if(K==='penguin'){for(const s of[-1,1])part(ell(.46,.54,.2),0xffffff,{p:[s*.3,.02,.7],ol:0,to:H});part(ell(.5,.36,.2),0xffffff,{p:[0,-.3,.66],ol:0,to:H});part(ell(.18,.1,.24),0xFF9F5A,{p:[0,-.2,.98],ol:.025,to:H})}
  else if(K==='pig'){for(const s of[-1,1]){part(new T.ConeGeometry(.3,.5,10),P.col,{p:[s*.62,.86,.12],r:[.9,0,-s*.5],to:H});part(ell(.045,.06,.04),flat(0xD9607F),{p:[s*.12,-.2,1.03],ol:0,to:H})}
    part(ell(.36,.27,.2),0xFF9DB5,{p:[0,-.2,.84],ol:.025,to:H});part(new T.TorusGeometry(.14,.05,8,16),P.paw,{p:[0,.95,-.74],r:[0,PI/2,0],ol:.02,to:root})}
  else if(K==='frog'){for(const s of[-1,1]){part(ell(.34,.34,.3),P.col,{p:[s*.46,.74,.2],to:H});part(ell(.2,.22,.1),0xffffff,{p:[s*.46,.84,.42],ol:0,to:H});part(ell(.03,.03,.03),flat(0x5E9A2E),{p:[s*.1,.02,.88],ol:0,to:H})}}
  c.eyes=[eye(-1,K==='owl'?1.25:1),eye(1,K==='owl'?1.25:1)];
  c.brows=[-1,1].map(s=>part(cap(.022,.15),k,{p:[s*P.eye[0],P.eye[1]+.24,P.eye[2]+.02],r:[0,0,PI/2-s*.4],ol:0,to:H}));
  c.cheeks=[-1,1].map(s=>part(ell(.15,.1,.06),flat(0xFF9DB5,{transparent:true,opacity:.85}),{p:[s*P.cheek[0],P.cheek[1],P.cheek[2]],r:[0,s*.75,0],ol:0,to:H}));
  const mg=new T.Group();mg.position.set(P.mouth[0],P.mouth[1],P.mouth[2]);H.add(mg);c.smile=arc(.13*P.mw,.028,DARK,{r:[0,0,PI],to:mg});
  const mo=new T.Group();mg.add(mo);part(ell(.24*P.mw,.2,.06),flat(0x8a3550),{ol:0,to:mo});part(ell(.14*P.mw,.08,.04),flat(0xFF8FA8),{p:[0,-.1,.04],ol:0,to:mo});c.mo=mo;if(!P.mw){c.smile.visible=false;mo.visible=false}
  /* orange safety glasses */
  const gl=new T.Group();H.add(gl);for(const s of[-1,1]){part(new T.TorusGeometry(.25,.04,8,26),flat(0xE8742A),{p:[s*P.eye[0],P.eye[1],P.eye[2]+.14],ol:0,to:gl});const d=new T.Mesh(new T.CircleGeometry(.24,26),new T.MeshBasicMaterial({color:0xFFA53D,transparent:true,opacity:.5,depthWrite:false}));d.position.set(s*P.eye[0],P.eye[1],P.eye[2]+.14);gl.add(d)}
  part(cap(.03,P.eye[0]*2-.5),flat(0xE8742A),{p:[0,P.eye[1],P.eye[2]+.16],r:[0,0,PI/2],ol:0,to:gl});c.glasses=gl;
  /* nose mask with its two soft tubes */
  const mk=new T.Group();H.add(mk);const nose=new T.Group();nose.position.set(0,P.mouth[1]+.36,P.mouth[2]+.1);mk.add(nose);mkMask(nose);
  for(const s of[-1,1]){const cu=new T.CatmullRomCurve3([[s*.28,P.mouth[1]+.34,P.mouth[2]+.05],[s*.8,P.mouth[1]+.22,.55],[s*1.02,P.mouth[1]+.1,-.1],[s*.7,-1.0,-.45],[s*.3,-1.9,-.6]].map(p=>new T.Vector3(p[0],p[1],p[2])));part(new T.TubeGeometry(cu,26,.06,10),0x7FC4E6,{ol:.02,to:mk})}c.mask=mk;
  c.reset=()=>{g.visible=false;g.position.set(0,0,0);g.rotation.set(0,0,0);g.scale.setScalar(1);gl.visible=false;mk.visible=false;mk.position.set(0,0,0);root.rotation.set(0,0,0);sh.visible=true};
  /* o: wave, armL, armR (0..1 raised), open (mouth 0..1), eyes (0..1 open), worry, tilt, nod, turn, y, hop, giggle, breathe */
  c.pose=(t,o)=>{o=o||{};g.visible=true;const ph=kind.length;const br=o.breathe?Math.sin(t*1.25)*.05:Math.sin(t*2.2+ph)*.014;
    const hop=o.hop?Math.abs(Math.sin(t*5.2))*.32*o.hop:0;root.position.y=(o.y||0)+hop+Math.sin(t*2.2+ph)*.02;root.scale.set(1+br*.6,1+br,1+br*.6);
    head.rotation.set((o.nod||0)+(o.giggle?Math.sin(t*13)*.035*o.giggle:0),o.turn||0,Math.sin(t*1.1+ph)*.045+(o.tilt||0));
    const blink=((t+ph*.7)%3.4)<.13?.1:1,ey=o.eyes===undefined?blink:Math.min(blink,Math.max(.1,o.eyes));c.eyes.forEach(e=>e.scale.y=ey);c.brows.forEach(b=>b.visible=!!o.worry);
    const wv=o.wave||0;c.arms[0].rotation.set(0,0,-(.32+(o.armL||0)*2.3));c.arms[1].rotation.set(0,0,.32+Math.max(o.armR||0,wv)*2.3+wv*Math.sin(t*8)*.28);
    if(P.mw){const op=o.open||0;c.smile.visible=op<.15;mo.visible=op>=.15;mo.scale.set(1,Math.max(.15,op),1);mo.position.y=-.1*op}
    sh.scale.set(3.2-hop*1.6-(o.y||0),.9-hop*.4-(o.y||0)*.3,1)};
  c.reset();return c}

/* ---------- the stage ---------- */
const CAMS={solo:{p:[0,2.3,11.2],l:[0,1.72,0],f:28},pair:{p:[0,2.35,14.6],l:[0,1.72,0],f:28},close:{p:[0,2.75,7.4],l:[0,2.32,0],f:28},front:{p:[0,3.1,7.5],l:[0,.28,0],f:28},top:{p:[0,5.5,6.3],l:[0,.1,.3],f:27},cover:{p:[1.6,2.7,8.6],l:[0,1.98,0],f:28},bed:{p:[0,3.8,14.4],l:[.15,1.95,0],f:28},cut:{p:[0,-.6,11.6],l:[0,-.6,0],f:28},smile:{p:[0,-.4,8.8],l:[0,.5,0],f:28}};
function Stage(canvas){
  const r=new T.WebGLRenderer({canvas,antialias:true,alpha:true});r.setClearColor(0,0);
  sprites();const scene=new T.Scene(),cam=new T.PerspectiveCamera(28,1,.1,100);
  scene.add(new T.HemisphereLight(0xffffff,0xffdcc8,.42));const dl=new T.DirectionalLight(0xffffff,.66);dl.position.set(3,6,6);scene.add(dl);
  const S=this;S.renderer=r;S.scene=scene;S.camera=cam;S.fx=new FX(scene,160);S.crit={};S.tools={};S.aspect=1;S.boopAt=-9;
  S.mouthSet=null;S.cutSet=null;S.labels=[];S.labelsOut=[];S.kind='hippo';S.T={clamp,lerp,ease,pop,hash,PI};
  S.animal=k=>{if(!S.crit[k]){S.crit[k]=critter(k);scene.add(S.crit[k].g)}return S.crit[k]};
  Object.defineProperty(S,'friend',{get(){return S.animal(S.kind)}});Object.defineProperty(S,'owl',{get(){return S.animal('owl')}});
  Object.defineProperty(S,'m',{get(){if(!S.mouthSet){S.mouthSet=ToothSet();scene.add(S.mouthSet.g)}return S.mouthSet}});
  S.size=(w,h,dpr)=>{r.setPixelRatio(dpr);r.setSize(w,h,false);S.aspect=w/h};
  S.cam=(name,o)=>{const c=typeof name==='string'?CAMS[name]:name;o=o||{};S._cam={p:c.p.slice(),l:c.l.slice(),f:c.f};if(o.dx)S._cam.p[0]+=o.dx;if(o.dy){S._cam.p[1]+=o.dy;S._cam.l[1]+=o.dy}if(o.zoom){for(let i=0;i<3;i++)S._cam.p[i]=lerp(S._cam.l[i],S._cam.p[i],1/o.zoom)}};
  S.reset=()=>{for(const k in S.crit)S.crit[k].reset();for(const k in S.tools)S.tools[k].visible=false;if(S.mouthSet)S.mouthSet.reset();if(S.cutSet)S.cutSet.g.visible=false;S.labels.length=0;S.fx.reset();S.fx.mute=null;S.cam('solo')};
  /* scenes */
  S.solo=(t,o,camName)=>{const f=S.friend;f.g.rotation.y=f.P.yaw||0;S.cam(camName||'solo',f.P.tall&&!camName?{zoom:.86,dy:.28}:undefined);f.pose(t,Object.assign({hop:S.boop(t)},o));return f};
  S.pair=(t,fo,oo,who)=>{S.cam('pair');const f=S.friend,w=S.animal(who||'owl');f.pose(t,Object.assign({hop:S.boop(t)},fo));f.g.position.x=-1.55;f.g.rotation.y=.42+(f.P.yaw?.35:0);w.pose(t+1.7,oo);w.g.position.x=1.75;w.g.rotation.y=-.5;w.g.scale.setScalar(.92);return f};
  /* the child with their grown-up: a bigger animal of the same kind */
  S.duo=(t,fo,go)=>{S.cam('pair');const f=S.friend,w=S.animal(S.kind+'Big');f.pose(t,Object.assign({hop:S.boop(t)},fo));f.g.position.x=-1.35;f.g.rotation.y=.15;w.pose(t+2.1,go);w.g.position.x=1.5;w.g.rotation.y=-.3;w.g.scale.setScalar(1.25);return f};
  /* the child lying in a hospital bed, with someone standing by it */
  S.bed=(t,fo,who,wo)=>{S.cam('bed');S.tool('bed',[0,0,0],{tz:0});const f=S.friend;f.pose(t,fo);f.g.rotation.set(0,0,PI/2);f.g.position.set(1.55,1.9,0);f.shadow.visible=false;S.tool('blanket',[.85,2.0,.12],{tz:0});
    if(who){const w=S.animal(who);w.pose(t+1.3,wo);w.g.position.set(2.35,0,-1.8);w.g.rotation.y=-.35;if(/Big$/.test(who))w.g.scale.setScalar(1.12)}return f};
  S.mouth=(t,view,o)=>{S.cam(view||'front',o);const m=S.m;m.g.visible=true;m.plain=!!S.plain;S.fx.mute=S.plain?{z:1}:null;const b=S.boop(t);if(b){m.hero.mesh.rotation.z=Math.sin(t*22)*.06*b;m.hero.mesh.scale.set(1+.05*b,1-.05*b*Math.sin(t*22),1+.05*b)}return m};
  /* the cut-away view, and labels that point at a place in the picture (offset is a fraction of the picture's width) */
  S.cut=(t,o,camO)=>{if(!S.cutSet){S.cutSet=CutSet();scene.add(S.cutSet.g)}S.cam('cut',camO);S.cutSet.g.visible=true;S.cutSet.draw(o||{});return S.cutSet};
  S.label=(text,pos,off,a)=>{if(a===undefined||a>.02)S.labels.push({text,pos,off:off||[.15,-.12],a:a===undefined?1:Math.min(1,a)})};
  S.boop=t=>{const d=t-S.boopAt;return d>=0&&d<1.2?1-d/1.2:0};
  /* tools: tip position, then lean; `in` (0..1) slides it in from above */
  S.tool=(name,pos,o)=>{o=o||{};const key=name+(o.id||'');if(!S.tools[key]){S.tools[key]=mkTool(name);scene.add(S.tools[key])}const g=S.tools[key];const a=o.in===undefined?1:o.in;if(a<=0){g.visible=false;return g}
    g.visible=true;const k=1-a,tz=o.tz===undefined?-.5:o.tz,tx=o.tx||0;g.rotation.set(tx,0,tz);g.position.set(pos[0]-Math.sin(tz)*k*5,pos[1]+Math.cos(tz)*k*5,pos[2]+tx*k*4);if(g.spin)g.spin.rotation.y=(o.spin||0);if(g.tipMat&&o.tip!==undefined)g.tipMat.color.setHex(o.tip);if(g.beam){g.beam.visible=!!o.beam;g.beam.material.opacity=.22+.14*Math.sin((o.beam||0)*9)}if(o.s)g.scale.setScalar(o.s);else g.scale.setScalar(1);return g};
  const V3=new T.Vector3();
  S.draw=(page,t)=>{if(LOOK.plain!==!!S.plain){LOOK.plain=!!S.plain;setLook(LOOK.plain)}S.reset();S.t=t;page.act(S,t);if(S.mouthSet&&S.mouthSet.g.visible)S.mouthSet.apply(t);
    const c=S._cam,drift=page.still?0:1;cam.position.set(c.p[0]+Math.sin(t*.35)*.1*drift,c.p[1]+Math.sin(t*.27)*.05*drift,c.p[2]);cam.aspect=S.aspect;
    const half=Math.tan(c.f*PI/360);cam.fov=S.aspect<1?Math.atan(half/S.aspect)*360/PI:c.f;cam.updateProjectionMatrix();cam.lookAt(c.l[0],c.l[1],c.l[2]);r.render(scene,cam);
    S.labelsOut=S.labels.map(l=>{V3.set(l.pos[0],l.pos[1],l.pos[2]).project(cam);return {text:l.text,x:(V3.x+1)/2,y:(1-V3.y)/2,ox:l.off[0],oy:l.off[1],a:l.a}})};
  /* a still picture of one animal for its book cover */
  S.cover=(kind,px)=>{if(LOOK.plain){LOOK.plain=false;setLook(false)}S.reset();const keep=S.kind;S.kind=kind;const f=S.friend;f.pose(1.2,{wave:1});f.g.rotation.y=f.P.yaw||.3;f.shadow.visible=false;S.cam('cover',f.P.tall?{zoom:.8,dy:.42}:undefined);const c=S._cam;r.setPixelRatio(1);r.setSize(px,px,false);cam.aspect=1;cam.fov=c.f;cam.position.set(c.p[0],c.p[1],c.p[2]);cam.updateProjectionMatrix();cam.lookAt(c.l[0],c.l[1],c.l[2]);r.render(scene,cam);const url=canvas.toDataURL('image/png');S.kind=keep;return url};
}
window.SC={Stage,ease,pop,lerp,clamp,hash,PI};
})();
