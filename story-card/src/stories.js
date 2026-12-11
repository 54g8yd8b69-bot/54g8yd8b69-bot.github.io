/* Story Card books. Each page: text for the child, an optional "can you…?" prompt, a backdrop, and act(S,t) which poses the 3D picture at time t. */
(function(){
'use strict';
const {ease,pop,lerp,clamp,PI}=SC;
const XS=[-2.03,0,2.03];

/* ---- shots shared by several books ---- */
const hello=(S,t)=>{S.solo(t,{wave:ease(.4,1.1,t)})};
const cheer=(S,t)=>{S.solo(t,{wave:1,armL:.85,hop:.55,open:.75});S.fx.confetti(t,[0,.6,1.2],44,6.6,5.2)};
/* the animal's mouth, in world space, when it stands alone */
const mouthOf=S=>{const P=S.friend.P;return [P.mouth[0],1.62+.8+P.mouth[1],P.mouth[2]]};
const visit=(S,t,fo,oo)=>S.pair(t,fo,Object.assign({armL:.45},oo));
const hole=(S,t)=>{const m=S.mouth(t);m.state={cav:1,stain:1};m.expr='worry';m.bugsDo('play',t)};
const checkup=(S,t)=>{visit(S,t,{open:ease(.9,1.7,t)});S.tool('mirror',[-.72,1.98,1.35],{in:ease(1.2,2.2,t),tz:-1.05,tx:.15,s:.8});if(t>2.4)S.fx.sparkle(t,[-.9,2.0,1.4],.5,3,4,.26)};
/* the path a brush or nozzle follows along the grooves on top of the tooth */
/* after separators there is a little space each side of the tooth for the crown */
const roomFor=(S,m)=>{if(S.opt&&S.opt('sep'))m.gap(1)};
const groovePath=u=>u<.5?[lerp(-.62,.62,u*2),.98,0]:[0,.98,lerp(-.52,.52,(u-.5)*2)];

const hall={id:'hall-crown',kind:'hippo',name:'Hattie',emoji:'🦛',title:'Hattie’s Shiny Helmet',proc:'Hall crown',c1:'#B9A3E3',c2:'#8C74C9',
  options:[{key:'sep',label:'Include the two pages about separators (untick if the tooth already has gaps beside it)',on:true}],
  pages:[
   {bg:'meadow',text:'This is Hattie the hippo. Hattie loves splashing in muddy puddles and munching her lunch.',ask:'Can you wave to Hattie?',act:hello},
   {bg:'mouth',lens:1,text:'But one of Hattie’s back teeth has a little hole. Tiny sugar bugs have been nibbling it.',act:hole},
   {bg:'room',text:'So Hattie visits Olive the owl, who looks after teeth. Olive counts Hattie’s teeth with a tiny mirror. *One, two, three…*',ask:'Can you open wide like a hippo?',act:checkup},
   {bg:'mouth',lens:1,opt:'sep',text:'Hattie’s teeth are squished close together, so the helmet needs a little room. Olive wiggles a tiny blue band down between the teeth. *Wiggle, wiggle, pop!* One on each side. They feel tight, like a bit of food stuck between her teeth.',
    act(S,t){const m=S.mouth(t,'front',{dy:.25});m.state={cav:1,stain:1};m.bugsDo('play',t);const k0=clamp((t-.7)/2.6),k1=clamp((t-3.7)/2.6);m.sepIn(0,k0,t);m.sepIn(1,k1,t);
      const busy=(k0>.2&&k0<.8)||(k1>.2&&k1<.8);m.expr=busy?'wow':t<.7?'worry':'happy';if(busy)m.hero.mesh.rotation.z=Math.sin(t*9)*.012;
      for(const [i,k] of [[0,k0],[1,k1]])if(k>.8&&k<1)S.fx.sparkle(t*2,[m.seps[i].userData.x,.45,1],.5,4,i*5+2,.3,'star');if(t>6.6)S.fx.sparkle(t,[0,.5,1.1],1.4,4,6,.26)}},
   {bg:'mouth',lens:1,opt:'sep',text:'Hattie goes home with her blue bands in. A few days later she comes back, and Olive lifts them out. Now there is a tiny gap on each side. Just enough room for a helmet!',
    act(S,t){const m=S.mouth(t,'front',{dy:.25});m.state={cav:1,stain:1};m.bugsDo('play',t);m.gap(1);m.sepIn(0,1,t);m.sepIn(1,1,t);if(t>1.2)m.sepOut(0,clamp((t-1.2)/1.5),t);if(t>3)m.sepOut(1,clamp((t-3)/1.5),t);
      m.expr=t>4.5?'joy':'happy';if(t>4.6)for(const s of[-1,1])S.fx.sparkle(t,[s*1.07,.5,1],.4,3,s+4,.28)}},
   {bg:'mouth',lens:1,text:'Olive has shiny tooth helmets in lots of sizes. *Too big… too small…* just right!',
    act(S,t){const m=S.mouth(t,'front',{dy:.25});roomFor(S,m);m.state={cav:1,stain:1};m.bugsDo('play',t);const ph=t<3?0:t<5.8?1:2,t0=[.3,3.1,5.9][ph],inn=ease(t0,t0+.7,t),out=ph<2?ease(t0+2,t0+2.6,t):0;
      const y=lerp(3.8,[.55,1.02,.72][ph],inn)+out*3.6;m.crownAt(y,{s:[1.3,.74,1][ph],rz:ph===0?Math.sin(t*7)*.15*inn*(1-out):ph===1?Math.sin(t*9)*.05:0,x:ph===0?Math.sin(t*7)*.07*inn:0});
      m.expr=ph===2&&t>6.7?'joy':'wow';if(ph===2&&t>6.6)S.fx.sparkle(t,[0,1.3,1],1.5,7,3)}},
   {bg:'mouth',lens:1,text:'Olive fills the helmet with special tooth glue. *Squish!*',
    act(S,t){const m=S.mouth(t,'front',{dy:.5});roomFor(S,m);m.state={cav:1,stain:1};m.bugsDo('play',t);const flip=ease(4.9,6.2,t);m.crownAt(1.85+Math.sin(t*2)*.04-flip*.3,{rx:PI*(1-flip),glue:Math.max(.05,ease(1.2,3.6,t))});
      S.tool('syringe',[.05,2.5,.1],{in:ease(.3,1,t)*(1-ease(3.9,4.6,t)),tz:-.75,s:.8});if(t>1.2&&t<3.7)S.fx.stream(t,'drop',[.05,2.5,.3],[0,2.3,.3],3,{size:.15,color:0xCFEAF7,spread:.1})}},
   {bg:'mouth',lens:1,text:'On goes the helmet! Hattie bites down hard on a soft cotton pillow. *Push… push… click!* It feels tight, like a big squeezy hug. The glue tastes a bit funny.',ask:'Can you bite your teeth together?',
    act(S,t){const m=S.mouth(t,'front',{dy:.2});roomFor(S,m);m.state={cav:1,stain:1};const a=ease(.4,1.8,t),b=ease(3.2,4.6,t);let y=lerp(lerp(2.4,.42,a),0,b);if(t>3.2&&t<4.6)y+=Math.sin(t*20)*.012;m.bugsDo('sleep',t,ease(.6,1.6,t));m.crownAt(y);
      const r=m.rolls[0],rin=ease(2.2,3,t),rout=ease(8.2,9,t);r.visible=rin>0&&rout<1;r.position.set(0,y+1.3+(1-rin)*2.8+rout*3.2,.1);r.scale.set(1-.2*b*(1-rout),1,1);
      m.expr=t<4.6?'wow':'happy';const ring=ease(4.2,4.9,t)*(1-ease(6.6,7.6,t));m.ring.visible=ring>.03;m.ring.scale.setScalar(.9+.14*ring);m.blanch(ease(4.2,5,t));
      if(t>4.5&&t<5.7)S.fx.sparkle(t*1.8,[0,.4,1.1],2,8,9,.5,'star');
      const w=m.rolls[1];w.visible=t>5.9&&t<8;w.rotation.set(0,0,.5);w.scale.setScalar(.7);w.position.set(lerp(-1.9,1.9,ease(6.1,7.7,t)),-.3,1.25)}},
   {bg:'mouth',lens:1,text:'The helmet is on! Underneath, the sugar bugs have fallen fast asleep. They can’t make the hole any bigger.',
    act(S,t){const m=S.mouth(t);roomFor(S,m);m.state={cav:1,stain:1};m.crownAt(0);m.blanch(.5);m.expr=(t%4)<2.7?'happy':'joy';S.fx.sparkle(t,[.2,.7,1.15],1.25,7,2);S.fx.rise(t,'z',[.75,1.2,.4],3,{h:1.2,size:.4,spread:.25,speed:.2})}},
   {bg:'meadow',text:'Hattie’s tooth feels a bit tall when she bites. After a little while, it feels just like her other teeth.',
    act(S,t){S.solo(t,{open:.35+.35*Math.max(0,Math.sin(t*2.4))},'close');const p=mouthOf(S);S.fx.sparkle(t,[p[0]+.3,p[1],p[2]+.2],.35,3,5,.3)}},
   {bg:'meadow',end:1,text:'Well done, Hattie! Her shiny helmet keeps her tooth safe until it wobbles out, ready for a grown-up tooth.',act:cheer}
  ],
  grown:{what:['A ready-made metal crown is cemented over a baby back tooth to seal in the decay. The tooth is not drilled, and an injection is not usually needed.','Small elastic separators are placed between the teeth first and left for a few days to make room, so the crown is fitted at a second visit. They can feel tight, like food stuck between the teeth. Tell the clinic if one comes out early.','The crown is pushed on and your child bites it into place. It feels tight for a moment, and the cement can taste unpleasant.'],
    after:['The bite can feel high at first. This usually settles over the next few weeks.','The gum around the crown can look pale or feel a little sore for a day or so.','The crown stays on until the baby tooth falls out by itself.','Contact the clinic if there is lasting pain, swelling, or the crown comes off.']}};

const seal={id:'sealants',kind:'rabbit',name:'Rosie',emoji:'🐰',title:'Rosie’s Tooth Raincoats',proc:'Fissure sealants',c1:'#8FCDF0',c2:'#4F9FD3',
  pages:[
   {bg:'meadow',text:'This is Rosie the rabbit. Rosie loves crunching carrots with her big back teeth.',ask:'Can you wave to Rosie?',act:hello},
   {bg:'mouth',lens:1,text:'Back teeth have tiny wiggly grooves on top. Crumbs and sugar bugs love to hide in there.',
    act(S,t){const m=S.mouth(t,'top');m.expr='wow';m.crumbs.forEach((c,i)=>{c.visible=true;c.position.y=.84+Math.abs(Math.sin(t*2.5+i))*.05});const b=m.bugs[0];b.visible=true;b.position.set(.3,.95+Math.abs(Math.sin(t*3))*.14,.28);b.rotation.z=Math.sin(t*3)*.2}},
   {bg:'room',text:'Olive the owl looks after teeth, and she has a clever idea. “Let’s give your teeth a raincoat, to keep the crumbs out!”',ask:'Can you open wide like Rosie?',act:checkup},
   {bg:'mouth',lens:1,text:'First, a tickly brush spins round and round. It makes the tooth squeaky clean.',
    act(S,t){const m=S.mouth(t,'top');m.expr=t>1?'joy':'happy';m.crumbs.forEach((c,i)=>{const k=1-ease(1+i*.5,1.6+i*.5,t);c.visible=k>.02;c.scale.setScalar(Math.max(.01,k))});
      S.tool('polish',[Math.cos(t*2.3)*.42,1.02,Math.sin(t*2.3)*.36],{in:ease(.2,.9,t),tz:-.55,tx:.45,spin:t*22});if(t>3.6)S.fx.sparkle(t,[0,1.1,.3],1.2,6,1)}},
   {bg:'mouth',lens:1,text:'Soft cotton pillows keep the tooth dry. And Slurpy the straw drinks up the water. *Slurp!*',
    act(S,t){const m=S.mouth(t,'top');m.rolls.forEach((r,i)=>{const a=ease(.3+i*.7,1.1+i*.7,t);r.visible=a>0;r.scale.setScalar(.85);r.position.set(lerp(i?5:-5,0,a),i?.3:-.5,i?-1.35:1.5)});
      S.tool('straw',[1.22,.5,-.42],{in:ease(2,2.9,t),tz:-.25,tx:-.2});if(t>3)S.fx.stream(t,'drop',[.2,.95,.2],[1.2,.55,-.4],4,{size:.15,spread:.25,arc:.25})}},
   {bg:'mouth',lens:1,text:'Next comes blue tooth shampoo. It sits on the tooth for a little while. It might taste a bit sour.',ask:'Can you count slowly with Rosie?',
    act(S,t){const m=S.mouth(t,'top');const u=ease(.9,4.6,t);m.fillTo('etch',lerp(.72,.87,u));m.expr=t>5?'wow':'happy';S.tool('syringe',groovePath(u),{in:ease(.2,.9,t)*(1-ease(4.8,5.5,t)),tz:-.55,tx:.45,s:.8})}},
   {bg:'mouth',lens:1,text:'Then a shower of water and a puff of wind. *Whoosh!* The tooth is clean and dry.',
    act(S,t){const m=S.mouth(t,'top');const w=ease(.9,3,t);if(w<1)m.fillTo('etch',lerp(.87,.7,w));m.expr=t>3.6?'joy':'wow';const tip=[.75,1.95,.5];S.tool('spray',tip,{in:ease(.2,.8,t)*(1-ease(6.6,7.2,t)),tz:-.6,tx:.4});
      if(t>.8&&t<3.3)S.fx.stream(t,'drop',tip,[0,.95,.1],8,{size:.17,spread:.7,speed:1.6});if(t>3.8&&t<6.4)S.fx.stream(t,'puff',tip,[-.1,.95,.1],6,{size:.5,spread:.8,speed:1.2,alpha:.8})}},
   {bg:'mouth',lens:1,text:'Now Olive paints on the raincoat. It flows into all the wiggly grooves.',
    act(S,t){const m=S.mouth(t,'top');const u=ease(.9,4.8,t);m.fillTo('seal',lerp(.72,.875,u));S.tool('paint',groovePath(u),{in:ease(.2,.9,t)*(1-ease(5,5.7,t)),tz:-.55,tx:.45,tip:0xffffff});if(t>5.2)S.fx.sparkle(t,[0,1.1,.3],1.1,5,8)}},
   {bg:'wall',text:'A magic blue torch shines on the tooth to make the raincoat hard. Rosie wears special orange glasses, just like sunglasses.',
    act(S,t){const f=S.solo(t,{open:.9},'close');f.glasses.visible=true;const p=mouthOf(S);S.tool('light',[p[0]+.62,p[1]+.3,p[2]+.55],{in:ease(.3,1.1,t),tz:-1.15,tx:.2,beam:t>1.3?t:0,s:.62});if(t>1.3)S.fx.put('glow',p[0],p[1],p[2]+.3,1.5+.2*Math.sin(t*6),.75)}},
   {bg:'mouth',lens:1,text:'All done! Now crumbs and raindrops slide right off.',
    act(S,t){const m=S.mouth(t,'top');m.fillTo('seal',.875);m.expr=(t%4)<2.7?'happy':'joy';for(let i=0;i<9;i++){const life=(t*.5+i/9)%1,a=i*2.4,r=.25+.2*SC.hash(i);
        if(life<.45){const q=life/.45;S.fx.put('drop',Math.cos(a)*r,lerp(3.6,1.02,q),Math.sin(a)*r,.2,1)}else{const q=(life-.45)/.55,R=r+q*1.5;S.fx.put('drop',Math.cos(a)*R,1.02+Math.sin(q*PI)*.25-q*q*1.3,Math.sin(a)*R,.2*(1-q*.4),1-q)}}
      S.fx.sparkle(t,[0,1.05,.4],.9,4,11,.28)}},
   {bg:'meadow',end:1,text:'Well done, Rosie! Her raincoat teeth are ready for crunching carrots. And Rosie still brushes them every morning and every night.',act:cheer}
  ],
  grown:{what:['A thin protective coating is flowed into the grooves of the back teeth and set hard with a blue light. There is no drilling and no injection.','The tooth is cleaned, then a gel is placed for a short time and washed off. The gel can taste sour.','The tooth has to stay dry while the coating goes on, so cotton rolls and suction are used.'],
    after:['Your child can eat and drink straight away.','The teeth may feel slightly different to bite on for a day or two.','Sealants are checked at each visit and can be topped up if they wear or chip.','Brushing twice a day with fluoride toothpaste is still needed.']}};

const filling={id:'filling',kind:'croc',name:'Charlie',emoji:'🐊',title:'Charlie Mends a Tooth',proc:'Filling',c1:'#8FD694',c2:'#4FA66B',
  options:[{key:'numb',label:'Include the pages about numbing the tooth',on:true}],
  pages:[
   {bg:'meadow',text:'This is Charlie the crocodile. Charlie has lots and lots of teeth, and he loves to go *snap, snap, snap!*',ask:'Can you wave to Charlie?',act:hello},
   {bg:'mouth',lens:1,text:'But one of Charlie’s teeth has a little hole. Tiny sugar bugs have been nibbling it.',act:hole},
   {bg:'room',text:'Olive the owl can mend it. “If you want a rest, Charlie, put your hand up and I will stop.”',ask:'Can you put your hand up, like Charlie?',act(S,t){visit(S,t,{armR:ease(1.4,2.1,t)},{nod:Math.sin(t*3)*.06})}},
   {bg:'mouth',lens:1,opt:'numb',text:'First, some fruity sleepy jelly on the gum. Then Olive puts sleepy juice beside the tooth. Charlie feels a little pinch… and then his tooth goes to sleep.',
    act(S,t){const m=S.mouth(t,'front',{dy:.25});m.state={cav:1,stain:1};m.bugsDo('sleep',t,ease(4.6,5.6,t));const spot=[-1.02,-.3,1.02];
      S.tool('bud',[spot[0]+Math.sin(t*5)*.05,spot[1]+Math.cos(t*5)*.04,spot[2]],{in:ease(.3,1,t)*(1-ease(2.8,3.4,t)),tz:.75,tx:.3});if(t>3.4&&t<4.8)S.fx.sparkle(t*1.6,spot,.45,5,3,.26);
      const a=pop(4.7,5.4,t);m.cap.visible=a>0;m.cap.scale.setScalar(Math.max(.01,a));m.expr=t>5?'sleep':t>3.4&&t<4?'wow':'worry';if(t>5.4)S.fx.rise(t,'z',[.85,1.9,.3],3,{h:1.1,size:.4,spread:.2,speed:.2})}},
   {bg:'mouth',lens:1,text:'Buzzy the tooth cleaner whizzes round and sprays water. It is noisy and tickly! The sugar bugs get washed away, and Slurpy the straw drinks up the water.',
    act(S,t){const m=S.mouth(t,'front',{dy:.25});const k=ease(1.2,5,t);m.state={cav:lerp(1,1.12,k),stain:1-k,dent:k};m.expr='wow';m.hero.mesh.rotation.z=t<5.4?Math.sin(t*38)*.008:0;m.bugsDo('wash',t,ease(1,3.8,t));
      const on=ease(.3,1,t)*(1-ease(5.4,6,t)),tip=[-.02+Math.sin(t*5)*.1,.66+Math.sin(t*3)*.04,.08];S.tool('drill',tip,{in:on,tz:.6,tx:.15,spin:t*40});S.tool('straw',[1.15,.75,.75],{in:ease(.6,1.3,t),tz:-.2,tx:.35});
      if(t>1&&t<5.4){S.fx.stream(t,'drop',[tip[0]-.1,tip[1]+.3,.3],[.2,1.5,.6],5,{size:.14,spread:.9,speed:1.8,arc:.3});S.fx.stream(t,'drop',[.3,.95,.5],[1.1,.8,.75],3,{size:.13,spread:.2,speed:1.4})}}},
   {bg:'mouth',lens:1,text:'Now the hole is clean. Olive fills it up with soft white filling, a bit like squishy play dough.',
    act(S,t){const m=S.mouth(t,'front',{dy:.25});m.state={cav:1.12,stain:0,dent:1};const u=ease(.9,4.6,t),lv=lerp(.24,1.2,u);m.fillTo('filling',lv);m.expr='happy';
      S.tool('ball',[Math.sin(t*4)*.12,Math.min(lv,.92)+.05+Math.abs(Math.sin(t*4))*.08,.1],{in:ease(.2,.9,t)*(1-ease(4.9,5.6,t)),tz:-.5,tx:.2})}},
   {bg:'mouth',lens:1,text:'The magic blue torch shines on the filling. It makes it hard and strong.',
    act(S,t){const m=S.mouth(t,'front',{dy:.35});m.state={cav:1.12,stain:0,dent:1};m.fillTo('filling',1.2);m.expr='joy';const on=ease(.3,1,t)*(1-ease(5.6,6.3,t));S.tool('light',[.3,1.75,.25],{in:on,tz:-.55,tx:.2,beam:t>1.2&&t<5.6?t:0,s:.85});if(t>1.2&&t<5.6)S.fx.put('glow',.05,1.05,.6,2.4+.25*Math.sin(t*6),.6)}},
   {bg:'mouth',lens:1,text:'All mended! No more hole. Charlie’s tooth is smooth and strong again.',
    act(S,t){const m=S.mouth(t);m.state={cav:1.12,stain:0,dent:1};m.fillTo('filling',1.2);m.expr=(t%4)<2.7?'happy':'joy';S.fx.sparkle(t,[.1,.9,1.1],1.3,7,2)}},
   {bg:'meadow',opt:'numb',text:'Charlie’s cheek feels fat and fuzzy for a little while. He remembers not to nibble it. Soon it feels normal again.',
    act(S,t){S.solo(t,{armL:.55,tilt:-.07});S.fx.sparkle(t,[.2,2.3,1.3],.45,5,6,.28)}},
   {bg:'meadow',end:1,text:'Well done, Charlie! *Snap, snap, snap!* All his teeth are ready for lunch.',act:cheer}
  ],
  grown:{what:['The decay is gently cleaned away and the hole is filled with a tooth-coloured material.','A local anaesthetic may be used to numb the tooth. A numbing gel is placed on the gum first.','Your child can put a hand up at any time to ask for a pause.'],
    after:['If the tooth was numbed, the lip, cheek and tongue can stay numb for a few hours. Watch that your child does not bite, suck or scratch the numb area, and avoid hot food and drinks until the feeling returns.','The tooth may feel a little different to bite on at first.','Contact the clinic if there is lasting pain, or if the bite still feels wrong after a few days.']}};

const varnish={id:'varnish',kind:'tiger',name:'Tilly',emoji:'🐯',title:'Tilly’s Tooth Paint',proc:'Fluoride varnish',c1:'#FFB45E',c2:'#F0803C',
  pages:[
   {bg:'meadow',text:'This is Tilly the tiger. Tilly has stripes on her tail and a big, growly smile. *Grrr!*',ask:'Can you wave to Tilly?',act(S,t){const f=S.solo(t,{wave:ease(.4,1.1,t),open:t>2.2&&t<3.4?.7:0});f.g.rotation.y=-.2}},
   {bg:'room',text:'Olive the owl looks after teeth. “Let’s paint your teeth with strong-tooth paint, Tilly. It is quick, and it does not hurt.”',ask:'Can you show your teeth like a tiger?',
    act(S,t){visit(S,t,{open:ease(1,1.8,t)*.8});S.tool('paint',[.55,1.95+Math.sin(t*2)*.05,1.2],{in:ease(.5,1.3,t),tz:-.35,tip:0xFFE27A,s:.85});if(t>1.5)S.fx.sparkle(t,[.5,2.0,1.3],.45,3,4,.26)}},
   {bg:'mouth',lens:1,text:'First, Olive dries Tilly’s teeth with a soft cotton pillow. *Rub-a-dub!*',
    act(S,t){const m=S.mouth(t);m.expr='joy';const r=m.rolls[0],a=ease(.3,1,t);r.visible=true;r.rotation.set(0,0,.35);r.scale.setScalar(.8);r.position.set(Math.sin(t*1.7)*2.2,.25+(1-a)*4+Math.sin(t*6)*.08,1.2)}},
   {bg:'mouth',lens:1,text:'Then a tiny brush paints every tooth. *Dab, dab, dab.* The paint smells fruity and feels sticky.',
    act(S,t){const m=S.mouth(t);let seg=clamp(Math.floor((t-.6)/2.1),0,2);for(let i=0;i<3;i++)m.tint(i,ease(.6+i*2.1,2.4+i*2.1,t));const q=ease(.6+seg*2.1-.5,.6+seg*2.1,t),x=lerp(seg?XS[seg-1]:XS[0],XS[seg],q);
      S.tool('paint',[x+Math.sin(t*6)*.42,.15+Math.cos(t*3)*.38,1.02],{in:ease(.1,.7,t)*(1-ease(7,7.7,t)),tz:-.6,tx:.5,tip:0xFFE27A});m.expr=t>7?'joy':'happy'}},
   {bg:'mouth',lens:1,text:'The paint sticks to Tilly’s teeth and soaks in. It makes them strong, like a superhero shield!',
    act(S,t){const m=S.mouth(t,'front',{dy:.3});for(let i=0;i<3;i++){m.tint(i,1);const a=pop(.5+i*.6,1.1+i*.6,t);S.fx.put('shield',XS[i],1.9+Math.sin(t*2+i)*.08,.4,.85*a,a)}m.expr=(t%4)<2.7?'joy':'happy';S.fx.sparkle(t,[0,.4,1.15],2.4,8,5,.3)}},
   {bg:'meadow',text:'Tilly’s teeth feel sticky and look a little bit yellow. That is the paint doing its job. Today she eats soft food, so the paint stays on.',
    act(S,t){const f=S.solo(t,{open:.3+.3*Math.max(0,Math.sin(t*2)),armL:.3},'close');f.g.rotation.y=-.15;const p=mouthOf(S);S.fx.sparkle(t,[p[0],p[1],p[2]+.2],.4,4,5,.26)}},
   {bg:'meadow',end:1,text:'Well done, Tilly! Strong teeth and a big, growly smile. Olive will paint them again another day.',act:cheer}
  ],
  grown:{what:['A fluoride varnish is painted onto the teeth with a small brush to help protect them from decay. It takes a couple of minutes and does not hurt.','The varnish is pale yellow, sets quickly and has a fruity smell.','Tell the dental team if your child has ever been in hospital with asthma or an allergy, or is allergic to sticking plaster. Some varnishes are not suitable.'],
    after:['Teeth can look slightly yellow and feel coated until they are next brushed.','Soft foods for the rest of the day help the varnish stay on for longer.','Follow your dental team’s advice on when to eat, drink and brush after the appointment.','Do not give fluoride drops or tablets for the next two days.']}};

const air={id:'happy-air',kind:'koala',name:'Kiki',emoji:'🐨',title:'Kiki and the Happy Air',proc:'Inhalation sedation',c1:'#A9B9E8',c2:'#7286C7',
  pages:[
   {bg:'meadow',text:'This is Kiki the koala. Kiki loves climbing trees and long, sleepy cuddles.',ask:'Can you wave to Kiki?',act:hello},
   {bg:'meadow',text:'Today Kiki is going to have her teeth looked after. Her tummy feels wobbly, like it is full of butterflies.',
    act(S,t){S.solo(t,{worry:1,tilt:Math.sin(t*2)*.05,armL:.28,armR:.28});for(let i=0;i<4;i++){const a=t*1.5+i*1.57;S.fx.put('fly',Math.cos(a)*.8,1.0+Math.sin(a*1.3)*.4,1.1+Math.sin(a)*.25,.5,1,Math.sin(t*9+i)*.3)}}},
   {bg:'room',text:'Olive the owl has something to help. Happy air! It comes through a soft little nose mask.',
    act(S,t){visit(S,t,{worry:t<2.4,tilt:.06});S.tool('mask',[.35,2.2+Math.sin(t*2)*.06,1.3],{in:pop(.5,1.3,t),tz:0,s:1.25});if(t>1.4)S.fx.sparkle(t,[.35,2.2,1.4],.75,5,4,.28)}},
   {bg:'wall',text:'The mask sits on Kiki’s nose like a tiny hat. Kiki breathes in through her nose… and out through her nose. Slow and steady.',ask:'Can you breathe in slowly through your nose?',
    act(S,t){const f=S.solo(t,{breathe:1,eyes:.6},'close');f.mask.visible=true;if(Math.cos(t*1.25)<0)S.fx.rise(t,'puff',[0,2.25,1.5],3,{h:.9,size:.34,spread:.5,speed:.3})}},
   {bg:'dream',text:'Soon Kiki feels warm and floaty. Her fingers and toes feel tingly. She might even get the giggles!',
    act(S,t){const y=.6+Math.sin(t*1.1)*.13,f=S.solo(t,{y,breathe:1,eyes:.4,giggle:Math.sin(t*.9)>.5?1:0,armL:.35,armR:.35,tilt:Math.sin(t*.8)*.08});f.mask.visible=true;f.g.rotation.z=Math.sin(t*.7)*.06;
      S.fx.rise(t,'star',[0,.2,-.5],6,{h:4.4,size:.34,spread:5,speed:.12,spin:.5});S.fx.rise(t,'bubble',[0,.1,.8],5,{h:4.2,size:.3,spread:4.6,speed:.1,seed:9});
      for(const s of[-1,1]){S.fx.sparkle(t,[s*1.05,1.0+y,.4],.3,3,s+3,.24);S.fx.sparkle(t+.5,[s*.45,.2+y,.6],.3,3,s+7,.24)}}},
   {bg:'room',text:'Kiki is awake the whole time. She can hear Olive, and she can talk too. Olive looks after her teeth while Kiki feels calm and cosy.',
    act(S,t){const f=visit(S,t,{eyes:.5,open:.75,breathe:1});f.mask.visible=true;S.tool('mirror',[-.78,1.88,1.25],{in:ease(.8,1.7,t),tz:-1.05,tx:.15,s:.8});S.fx.rise(t,'star',[-1.5,2.6,-.3],3,{h:1.6,size:.26,spread:2.4,speed:.12})}},
   {bg:'wall',text:'When her teeth are finished, Kiki breathes plain fresh air for a few minutes. The floaty feeling fades away.',
    act(S,t){const lift=ease(4.4,5.6,t),f=S.solo(t,{breathe:1,eyes:lerp(.5,1,ease(2,4,t))},'close');f.mask.visible=lift<1;f.mask.position.set(0,lift*2.6,lift*1.2);if(t<4)S.fx.rise(t,'star',[0,2.6,.2],3,{h:1.3,size:.24*(1-ease(1.5,4,t)),spread:2.2,speed:.14})}},
   {bg:'meadow',end:1,text:'Well done, Kiki! Soon she feels just like herself again, and she goes home with her grown-up.',act:cheer}
  ],
  grown:{what:['Inhalation sedation is a mixture of nitrous oxide and oxygen, breathed through a small mask that sits on the nose. It helps a child feel relaxed.','Your child stays awake throughout, can hear the dental team and can talk.','Common feelings are warmth, tingling in the fingers and toes, feeling floaty and sometimes giggly.','It only works when breathed through the nose, so a cold or blocked nose may mean rearranging the visit. Local anaesthetic may still be needed for the treatment itself.'],
    after:['At the end your child breathes oxygen for a few minutes and the effects wear off quickly.','A responsible adult must come with your child and take them home.','Follow the clinic’s instructions about food and drink before the visit, and about activities for the rest of the day.']}};

/* where a paw is, for an animal standing unturned with that arm raised by `raise` */
const pawAt=(f,side,raise)=>{const a=.32+raise*2.3,k=f.g.scale.x;return [f.g.position.x+k*side*(.68+Math.sin(a)*.8),f.g.position.y+k*(1.42-Math.cos(a)*.8),f.g.position.z+k*.24]};
const zzz=(S,t,at)=>S.fx.rise(t,'z',at,3,{h:1.1,size:.4,spread:.25,speed:.2});

const ga={id:'special-sleep',kind:'panda',name:'Penny',emoji:'🐼',title:'Penny’s Special Sleep',proc:'Treatment under general anaesthetic',tag:'General anaesthetic',c1:'#F5A3BD',c2:'#D8658F',
  options:[{key:'gas',label:'Include the page about going to sleep with a mask',on:true},{key:'iv',label:'Include the page about going to sleep with medicine in the hand',on:true},{key:'xla',label:'Include the pages about teeth being taken out',on:true}],
  pages:[
   {bg:'meadow',text:'This is Penny the panda. Penny loves munching bamboo and rolling down grassy hills.',ask:'Can you wave to Penny?',act:hello},
   {bg:'room',text:'Some of Penny’s teeth are poorly, and there is a lot to mend. So Penny is going to hospital. She will have a special sleep while Olive the owl makes her teeth better.',act(S,t){S.pair(t,{tilt:.05},{armL:.45})}},
   {bg:'wall',text:'On the big morning, Penny has no breakfast. Her tummy has to be empty for the special sleep. Her grown-up knows when she can have her last drink.',act(S,t){S.duo(t,{armL:.4,tilt:.06},{nod:Math.sin(t*2)*.04})}},
   {bg:'room',text:'At the hospital, a nurse says hello. A little peg with a red light cuddles Penny’s finger. It does not hurt at all.',
    act(S,t){const f=S.duo(t,{armL:.45},{}),p=pawAt(f,-1,.45);S.tool('peg',p,{tz:0,s:1.6,in:ease(.5,1.2,t)});if(t>1.2)S.fx.put('glow',p[0],p[1]+.16,p[2]+.3,.8+.18*Math.sin(t*5),.9,0,0xff6b6b)}},
   {bg:'wall',text:'Next comes magic cream on the backs of her hands, with a see-through sticker on top. The magic cream makes the skin go sleepy.',
    act(S,t){const f=S.solo(t,{armL:.3,armR:.3});for(const s of[-1,1]){const p=pawAt(f,s,.3);S.tool('cream',p,{tz:0,s:1.5,id:s,in:ease(.5+(s+1)*.5,1.1+(s+1)*.5,t)});if(t>2.4)S.fx.sparkle(t+s,p,.36,3,s+5,.26)}}},
   {bg:'room',text:'Then Penny meets Bruno the bear. Bruno is the sleep doctor. He stays with Penny the whole time she is asleep, and he wakes her up when her teeth are done.',act(S,t){S.pair(t,{},{wave:ease(.5,1.2,t)*(1-ease(4,4.8,t))},'bear')}},
   {bg:'wall',opt:'gas',text:'Some children go to sleep by breathing sleepy air through a soft mask. It smells a bit funny, like felt-tip pens. Penny takes big breaths, like blowing up a balloon.',ask:'Can you take a big breath and blow it out slowly?',
    act(S,t){S.solo(t,{breathe:1,eyes:lerp(1,.1,ease(3.5,7,t))},'close');const p=mouthOf(S);S.tool('mask',[p[0],p[1]+.2,p[2]+.2],{in:ease(.4,1.2,t),tz:0,s:1.22});
      if(Math.cos(t*1.25)<0)S.fx.rise(t,'puff',[0,p[1]+.3,p[2]+.7],3,{h:.8,size:.3,spread:.5,speed:.3});if(t>6)zzz(S,t,[.95,3.2,.5])}},
   {bg:'room',opt:'iv',text:'Some children have sleepy medicine through a tiny straw in the back of the hand, just where the magic cream was. Penny might feel a little scratch. The medicine can feel cold going in.',
    act(S,t){const f=S.duo(t,{armL:.45,eyes:t>5?lerp(1,.3,ease(5,7.5,t)):undefined},{armL:.3}),p=pawAt(f,-1,.45);S.tool('cannula',p,{tz:0,s:1.5,in:ease(.8,1.6,t)});if(t>1.6&&t<3.4)S.fx.sparkle(t*1.5,p,.42,4,3,.26)}},
   {bg:'dream',text:'Penny’s grown-up gives her a cuddle and stays until she is fast asleep. This special sleep is not like sleeping at night. Penny cannot feel anything at all, and Bruno watches over her every minute.',
    act(S,t){S.bed(t,{eyes:.1,breathe:1},'bear',{});zzz(S,t,[-1.7,3.0,.6]);S.fx.rise(t,'star',[0,.4,-1.2],5,{h:5,size:.3,spread:8,speed:.09,spin:.4})}},
   {bg:'mouth',lens:1,text:'While Penny sleeps, Olive makes her teeth better. Teeth that can be mended are cleaned and filled.',
    act(S,t){const m=S.mouth(t,'front',{dy:.3}),k=ease(.6,2.6,t),u=ease(3,5.6,t),lv=lerp(.24,1.2,u);m.state={cav:lerp(1,1.12,k),stain:1-k,dent:k};if(u>0)m.fillTo('filling',lv);m.expr='sleep';if(S.opt&&S.opt('xla'))m.sick[0]=1;
      if(t>.6&&t<2.8)S.fx.sparkle(t*1.5,[0,.95,.5],.5,5,2,.28);S.tool('ball',[Math.sin(t*4)*.1,Math.min(lv,.92)+.06,.12],{in:ease(2.8,3.4,t)*(1-ease(5.8,6.4,t)),tz:-.5,tx:.2});zzz(S,t,[.95,1.6,.4]);if(t>6)S.fx.sparkle(t,[.1,.8,1.1],1.1,5,7)}},
   {bg:'mouth',lens:1,opt:'xla',text:'Teeth that are too poorly to mend are gently wiggled out. Penny does not feel a thing.',
    act(S,t){const m=S.mouth(t,'front',{dy:.3,dx:-.5});m.state={cav:1.12,stain:0,dent:1};m.fillTo('filling',1.2);m.expr='sleep';m.sick[0]=1;const L=m.teeth[0].mesh,w=ease(.8,1.4,t)*(1-ease(2.6,3,t)),up=ease(2.8,4.6,t);
      L.rotation.z=Math.sin(t*7)*.09*w;L.position.y=-.06+up*3.6;L.scale.setScalar(.95*(1-.5*ease(3.6,4.6,t)));L.visible=up<1;if(t>2.8&&t<5.2)S.fx.sparkle(t*1.5,[XS[0],.3,.9],.9,6,4,.36,'star');zzz(S,t,[.95,1.6,.4])}},
   {bg:'room',text:'When it is all finished, Penny wakes up in a cosy bed. A nurse is right there, and her grown-up comes straight away. Penny feels sleepy and wobbly, and her mouth feels funny. If she feels sore or sick, she tells the nurse, who can help.',
    act(S,t){S.bed(t,{eyes:lerp(.12,.75,ease(1,4.5,t)),breathe:1},'pandaBig',{armL:.4})}},
   {bg:'wall',opt:'xla',text:'Where a tooth came out, Penny bites on a soft cotton pillow for a little while. Her spit might look a bit pink. That is normal too.',
    act(S,t){S.solo(t,{eyes:.75,tilt:.04},'close');const p=mouthOf(S);S.tool('roll',[p[0],p[1]-.02,p[2]+.2],{tz:0,s:.36,in:ease(.5,1.2,t)})}},
   {bg:'room',text:'When Penny is wide awake, she has a drink and something to eat. The tiny straw in her hand comes out, and a plaster goes on. Then she goes home for a quiet, cosy day.',
    act(S,t){const f=S.duo(t,{armL:.45,open:.3+.3*Math.max(0,Math.sin(t*2))},{armL:.3});S.tool('plaster',pawAt(f,-1,.45),{tz:0,s:1.5})}},
   {bg:'meadow',end:1,text:'Well done, Penny! Her teeth feel much better. Soon she will be rolling down the hills again.',act:cheer}
  ],
  grown:{what:['A general anaesthetic is given in hospital by an anaesthetist. Your child is fully asleep and feels nothing during the treatment. It is usually a day visit.','Your child must not eat or drink for a set time beforehand. The hospital gives you exact times. Follow them carefully, or the treatment may have to be put off.','Numbing cream is usually put on the backs of the hands. The anaesthetic is started either with gas through a mask or through a small tube in the hand, and the anaesthetist decides with you on the day.','A parent or carer can usually stay until the child is asleep and is called back as they wake up.','The dentist then does the planned treatment, which may include fillings, crowns and taking teeth out.'],
    after:['Your child may be sleepy, unsteady, tearful or feel sick for a few hours, and may have a sore throat.','A responsible adult needs to stay with them for the rest of the day and overnight.','If teeth were taken out, a little bleeding or pink saliva is normal. The team will show you what to do and what pain relief to give.','Follow the written instructions the hospital gives you about eating, pain relief, mouth care and going back to nursery or school.','Every general anaesthetic carries some risk. The anaesthetist will talk this through with you beforehand.']}};

/* ---- four more books: first visit, X-rays, numbing on its own, and a tooth out with numbing ---- */
const stopSignal=(S,t)=>{visit(S,t,{armR:ease(1.4,2.1,t)},{nod:Math.sin(t*3)*.06})};
const SPOT=[-1.02,-.3,1.02];
const jelly=(S,t)=>{const m=S.mouth(t,'front',{dy:.25});m.expr=t>1.6?'wow':'happy';S.tool('bud',[SPOT[0]+Math.sin(t*5)*.05,SPOT[1]+Math.cos(t*5)*.04,SPOT[2]],{in:ease(.3,1,t)*(1-ease(5.6,6.2,t)),tz:.75,tx:.3});if(t>1.4)S.fx.sparkle(t,SPOT,.42,4,3,.26)};
const juice=(S,t)=>{const m=S.mouth(t,'front',{dy:.25});if(t>.6&&t<2.6)S.fx.sparkle(t*1.6,SPOT,.45,5,3,.26);const a=pop(3,3.7,t);m.cap.visible=a>0;m.cap.scale.setScalar(Math.max(.01,a));m.expr=t>3.3?'sleep':t>.6&&t<1.8?'wow':'happy';if(t>3.8)zzz(S,t,[.85,1.9,.3])};
/* the middle tooth is rocked from a to b, then lifted out by c */
const pull=(m,t,a,b,c)=>{const w=ease(a,a+.5,t)*(1-ease(b-.2,b,t)),up=ease(b,c,t),H=m.hero.mesh;H.rotation.z=Math.sin(t*7)*.08*w;H.position.y=up*3.8;H.scale.setScalar(1-.45*ease((b+c)/2,c,t));H.visible=up<1;return up};
const padAtMouth=(S,t)=>{S.solo(t,{eyes:.75,tilt:.04},'close');const p=mouthOf(S);S.tool('roll',[p[0],p[1]-.02,p[2]+.2],{tz:0,s:.36,in:ease(.5,1.2,t)})};
const fuzzy=(S,t)=>{S.solo(t,{armL:.55,tilt:-.07});const p=mouthOf(S);S.fx.sparkle(t,[p[0]+.25,p[1]+.1,p[2]+.3],.45,5,6,.28)};
const xrayAt=(S,t,a)=>{const f=S.solo(t,{open:.55});f.g.position.x=-.9;const p=mouthOf(S);p[0]-=.9;S.tool('holder',[p[0],p[1],p[2]+.08],{tz:0});S.tool('xray',[lerp(5.5,p[0]+1.45,a),p[1],p[2]+.1],{tz:0});return p};

const first={id:'first-visit',kind:'fox',name:'Freya',emoji:'🦊',title:'Freya’s First Visit',proc:'First visit',c1:'#FFE08A',c2:'#DFA42C',
  pages:[
   {bg:'meadow',text:'This is Freya the fox. Freya loves exploring, and today she is going somewhere new: the dentist!',ask:'Can you wave to Freya?',act:hello},
   {bg:'room',text:'Olive the owl says hello. Olive looks after teeth. Her room has a big chair, a bright light and lots of tiny tools.',act(S,t){S.pair(t,{wave:ease(2,2.6,t)},{wave:ease(.5,1.1,t)*(1-ease(3.4,4,t))})}},
   {bg:'room',text:'The big chair is like a ride. It goes up… and then it leans back, so Olive can see Freya’s teeth.',ask:'Can you lie back like Freya?',
    act(S,t){S.cam('solo',{zoom:.8,dy:.75});const up=ease(1,3,t)*.7,rec=ease(3.4,5,t)*.32,c=S.tool('chair',[0,0,0],{tz:0});c.top.position.y=1.42+up;c.top.rotation.x=-rec;c.col.scale.y=1+up;c.col.position.y=.3+(1+up)/2;
      const f=S.friend;f.pose(t,{wave:ease(5.2,5.8,t)});f.g.position.set(0,1.38+up,.08);f.g.rotation.set(-rec,0,0);f.shadow.visible=false}},
   {bg:'wall',text:'Olive’s light is very bright, like the sun. So Freya gets special glasses to wear.',
    act(S,t){const f=S.solo(t,{},'close');f.glasses.visible=t>1.3;const L=[.95,3.3,.5];S.tool('lamp',L,{tz:-.8,tx:.45,s:.8,in:ease(.3,1.1,t)});if(t>1.1)S.fx.put('glow',L[0]-.25,L[1]-.2,L[2]+.3,1.7+.2*Math.sin(t*4),.8,0,0xFFE9A0)}},
   {bg:'room',text:'Olive counts Freya’s teeth with her tiny mirror. *One, two, three…*',ask:'Can you open as wide as a yawning fox?',act:checkup},
   {bg:'mouth',lens:1,text:'The mirror peeks at every tooth, front and back. Then a tiny puff of air tickles them dry. *Pff!*',
    act(S,t){const m=S.mouth(t);m.expr=t>4.3?'joy':'happy';S.tool('mirror',[Math.sin(t*.9)*1.9,1.3,.75],{in:ease(.2,.9,t)*(1-ease(3.2,3.8,t)),tz:-.5,tx:.5});const tip=[.9,2.05,.6];S.tool('spray',tip,{in:ease(3.6,4.2,t),tz:-.6,tx:.4});if(t>4.3)S.fx.stream(t,'puff',tip,[0,.8,.3],6,{size:.5,spread:.9,speed:1.2,alpha:.8})}},
   {bg:'mouth',lens:1,text:'Sometimes a tickly brush spins round and round to make the teeth shiny.',act:seal.pages[3].act},
   {bg:'mouth',lens:1,text:'Olive shows Freya how to brush: little circles on every tooth, every morning and every night. Freya spits out the bubbles, but she does not rinse.',
    act(S,t){const m=S.mouth(t);m.expr='joy';const x=Math.sin(t*1.1)*1.9;S.tool('toothbrush',[x+Math.sin(t*9)*.12,.25+Math.cos(t*9)*.12,1.1],{in:ease(.2,.9,t),tz:-1.1,tx:.25});S.fx.rise(t,'bubble',[x,.2,1.3],5,{h:1.1,size:.24,spread:1.1,speed:.35})}},
   {bg:'meadow',end:1,text:'Well done, Freya! That was her first visit. Next time she will know just what to do.',act:cheer}
  ],
  grown:{what:['A first visit is mostly looking and counting. Your child sits in the chair, or on your lap, and the dentist checks the teeth, gums and bite with a small mirror.','The dentist may dry the teeth with air, and may polish them or apply fluoride varnish.','You will be given advice on brushing, toothpaste and sugar that fits your child’s age.'],
    after:['Brush twice a day with fluoride toothpaste: last thing at night and one other time.','Help your child with brushing until they are at least seven.','Spit out after brushing and do not rinse, so the fluoride stays on the teeth.','Keep sugary food and drinks to mealtimes.']}};

const xrays={id:'x-rays',kind:'dog',name:'Pip',emoji:'🐶',title:'Pip Sits Still',proc:'X-rays',c1:'#7FD9CC',c2:'#2F9D92',
  options:[{key:'opg',label:'Include the page about the big camera that moves round the head',on:true}],
  pages:[
   {bg:'meadow',text:'This is Pip the puppy. Pip is very good at “sit” and “stay”. Today that is going to be useful!',ask:'Can you wave to Pip?',act:hello},
   {bg:'room',text:'Olive the owl wants to see inside Pip’s teeth, where her mirror cannot look. So she takes a tooth photo. It is called an X-ray.',act:checkup},
   {bg:'wall',text:'Pip bites gently on a little blue holder. It feels big in his mouth, but only for a moment.',ask:'Can you bite your teeth together gently?',
    act(S,t){S.solo(t,{open:.55},'close');const p=mouthOf(S);S.tool('holder',[p[0],p[1],p[2]+.08],{tz:0,in:ease(.5,1.3,t)})}},
   {bg:'room',text:'The camera comes close to Pip’s cheek, but it does not touch him. Olive steps back to press the button.',act(S,t){xrayAt(S,t,ease(.6,2.4,t))}},
   {bg:'room',text:'Now Pip stays as still as a statue. *Beep!* That is it. It does not hurt at all.',ask:'Can you stay as still as a statue while we count to three?',
    act(S,t){const p=xrayAt(S,t,1);if(t>3&&t<3.6)S.fx.put('glow',p[0]+.7,p[1],p[2]+.5,2.2,.7);if(t>3.4)S.fx.sparkle(t,[p[0]+.3,p[1]+.9,p[2]+.3],1.1,5,4,.34,'star')}},
   {bg:'room',opt:'opg',text:'Sometimes a bigger camera moves slowly all the way round Pip’s head. Pip stands still, rests his chin and bites on a little peg. The camera hums as it goes.',
    act(S,t){S.solo(t,{open:.3});const g=S.tool('opg',[0,3.05,0],{tz:0});g.rotation.y=1.2+t*.6}},
   {bg:'room',text:'The photo pops up on the screen. Look! Olive can see every tooth, inside and out.',act(S,t){visit(S,t,{},{armL:.7});S.tool('screen',[.1,4.2,-.7],{tz:0,in:ease(.4,1.2,t)});if(t>1.4)S.fx.sparkle(t,[.1,4.2,.2],1.6,5,3,.3)}},
   {bg:'meadow',end:1,text:'Well done, Pip! Good sitting. Good staying!',act:cheer}
  ],
  grown:{what:['Dental X-rays show decay between the teeth, the roots, and teeth that have not come through yet.','For small X-rays your child bites on a holder while the machine is lined up beside the cheek. For a panoramic X-ray the machine moves around the head while your child stands still.','It takes a few seconds and does not hurt. The holder can feel bulky.','The radiation dose is very small, and X-rays are only taken when the information is needed.'],
    after:['There is nothing special to do afterwards.','The dentist will explain what the pictures show.']}};

const numbing={id:'numbing',kind:'lion',name:'Leo',emoji:'🦁',title:'Leo’s Sleepy Tooth',proc:'Local anaesthetic',tag:'Numbing',c1:'#F6B7A2',c2:'#D8705A',
  pages:[
   {bg:'meadow',text:'This is Leo the lion. Leo has a big, loud roar. *ROAR!*',ask:'Can you roar like Leo?',act(S,t){S.solo(t,{wave:ease(.4,1.1,t),open:t>2.2&&t<3.6?.9:0})}},
   {bg:'room',text:'Olive the owl is going to make one of Leo’s teeth go to sleep, so that looking after it does not hurt. “Put your hand up if you want a rest, Leo, and I will stop.”',ask:'Can you put your hand up, like Leo?',act:stopSignal},
   {bg:'mouth',lens:1,text:'First comes sleepy jelly on a cotton bud. Olive rubs it on the gum. It tastes fruity, and the gum starts to feel tingly.',act:jelly},
   {bg:'mouth',lens:1,text:'Then Olive puts sleepy juice next to the tooth. Leo feels a little pinch and counts to five. One, two, three, four, five… and the tooth is fast asleep.',ask:'Can you count to five with Leo?',act:juice},
   {bg:'wall',text:'Now Leo’s lip and cheek feel fat and fuzzy. They feel big, but they look just the same. Leo checks in the mirror!',
    act(S,t){S.solo(t,{armL:.5,tilt:-.06},'close');const p=mouthOf(S);S.tool('mirror',[-1.0,p[1]+.25,p[2]+.35],{in:ease(.5,1.3,t),tz:.95,tx:.2,s:.9});S.fx.sparkle(t,[p[0]+.3,p[1]+.05,p[2]+.3],.4,4,6,.26)}},
   {bg:'mouth',lens:1,text:'Olive checks that the tooth is fast asleep. Leo can still feel pushing and wobbling, but nothing sore.',
    act(S,t){const m=S.mouth(t,'front',{dy:.25});m.cap.visible=true;m.expr='sleep';S.tool('ball',[.78,.3+Math.abs(Math.sin(t*3))*.12,.75],{in:ease(.4,1.1,t),tz:-.9,tx:.3});zzz(S,t,[.85,1.9,.3])}},
   {bg:'meadow',text:'After a while the tooth wakes up, and Leo’s lip feels tingly. Until then, he does not nibble his lip or his cheek, and he waits for hot food.',act:fuzzy},
   {bg:'meadow',end:1,text:'Well done, Leo! A sleepy tooth and a big, brave roar.',act:cheer}
  ],
  grown:{what:['Local anaesthetic numbs a tooth and the gum around it so that treatment does not hurt. Your child stays awake.','A numbing gel is put on the gum first. The anaesthetic is then given slowly with a small injection beside the tooth. Children often feel a brief pinch or sting.','Your child will still feel pressure and movement, but should not feel pain, and can put a hand up at any time.'],
    after:['The lip, cheek and tongue can stay numb for a few hours.','Watch that your child does not bite, suck or scratch the numb area, as this can leave a sore patch.','Avoid hot food and drinks until the feeling returns.']}};

const toothOut={id:'tooth-out',kind:'monkey',name:'Milo',emoji:'🐵',title:'Milo’s Tooth Comes Out',proc:'Tooth extraction with local anaesthetic',tag:'Tooth out',c1:'#C6E78E',c2:'#78B13A',
  pages:[
   {bg:'meadow',text:'This is Milo the monkey. Milo loves swinging through the trees and munching bananas.',ask:'Can you wave to Milo?',act:hello},
   {bg:'mouth',lens:1,text:'But one of Milo’s teeth is very poorly. It is too poorly to mend, so it needs to come out.',act:hole},
   {bg:'room',text:'Olive the owl will help. “If you want a rest, Milo, put your hand up and I will stop.”',ask:'Can you put your hand up, like Milo?',act:stopSignal},
   {bg:'mouth',lens:1,text:'First, some fruity sleepy jelly on the gum. Then Olive puts sleepy juice beside the tooth. Milo feels a little pinch… and then his tooth goes to sleep.',act:filling.pages[3].act},
   {bg:'mouth',lens:1,text:'Olive gives the tooth a push and a wiggle. Milo feels lots of pushing and squeezing, and he might hear a funny creak. But it does not hurt, because the tooth is asleep.',
    act(S,t){const m=S.mouth(t,'front',{dy:.3});m.state={cav:1,stain:1};m.expr='sleep';m.cap.visible=t<3;pull(m,t,.8,3.2,5);if(t>3.2&&t<5.6)S.fx.sparkle(t*1.5,[0,.7,.9],1,6,4,.36,'star')}},
   {bg:'mouth',lens:1,text:'Out it pops! Milo bites on a soft cotton pillow to give his gum a cuddle.',ask:'Can you bite your teeth together and hold still?',
    act(S,t){const m=S.mouth(t,'front',{dy:.25});m.hero.mesh.visible=false;const r=m.rolls[0],a=ease(.4,1.2,t);r.visible=true;r.scale.setScalar(.78);r.position.set(0,.12+(1-a)*3.2+Math.sin(t*2)*.02,.2);if(t>1.3)S.fx.sparkle(t,[0,.6,1],1.2,5,3,.28)}},
   {bg:'wall',text:'Milo’s lip feels fat and fuzzy, and his spit looks a bit pink. That is normal. He does not nibble his lip, and he does not poke the gap.',act:padAtMouth},
   {bg:'meadow',text:'Today Milo has a quiet day and soft food. No swinging through the trees until tomorrow!',act(S,t){S.solo(t,{tilt:.05,armL:.2,armR:.2})}},
   {bg:'meadow',end:1,text:'Well done, Milo! The poorly tooth is gone, and his mouth can feel better.',act:cheer}
  ],
  grown:{what:['The tooth is numbed first with local anaesthetic: a gel, then an injection. Your child stays awake.','The dentist loosens the tooth and lifts it out. Your child will feel firm pushing and may hear noises, but it should not be painful.','Your child bites on a gauze pad afterwards until the bleeding stops.'],
    after:['The lip, cheek and tongue can stay numb for a few hours. Watch that your child does not bite or suck them, and avoid hot food and drinks until the feeling returns.','A little blood in the saliva is normal for the rest of the day. If the gap bleeds, have your child bite firmly on a clean, damp pad for 15 to 20 minutes.','No rinsing, spitting or energetic play for the rest of the day, as these can restart the bleeding. Soft food is best today.','Give pain relief as your dental team advises. Contact the clinic if the bleeding does not stop, or if pain or swelling gets worse.']}};

/* ---- five more books: a splint for an injured front tooth, pulp treatment, silver diamine fluoride, impressions, rubber dam ---- */
const smile=(S,t)=>{const m=S.mouth(t,'smile');m.frontMode();return m};
const HERO_X=-.66;
const deep=(m,o)=>{m.state=Object.assign({cav:1.5,stain:1,pulp:1},o)};

const splint={id:'tooth-splint',kind:'cat',name:'Coco',emoji:'🐱',title:'Coco’s Wobbly Tooth',proc:'Splint for an injured tooth',tag:'Tooth splint',c1:'#C9CCE8',c2:'#7B83BF',
  options:[{key:'numb',label:'Include the page about numbing the gum',on:true}],
  pages:[
   {bg:'meadow',text:'This is Coco the cat. Coco loves zooming along on her scooter. *Wheee!*',ask:'Can you wave to Coco?',act:hello},
   {bg:'mouth',lens:1,text:'Oh no! Coco took a tumble and bumped her front tooth. Now it is wobbly, and it has moved.',
    act(S,t){const m=smile(S,t);m.front.shift(1);m.front.teeth[1].rotation.z+=Math.sin(t*5)*.03;m.expr='worry';if(t<2.6)S.fx.sparkle(t*1.6,[HERO_X,-.3,.8],1.1,6,3,.36,'star')}},
   {bg:'room',text:'Olive the owl has a careful look and takes a tooth photo. “I can help that tooth feel safe again, Coco.”',ask:'Can you open wide like Coco?',act:checkup},
   {bg:'mouth',lens:1,opt:'numb',text:'First, Olive makes the gum go to sleep, so it does not hurt. Coco feels a little pinch, and then her lip feels fat and fuzzy.',
    act(S,t){const m=smile(S,t);m.front.shift(1);if(t>.6&&t<3)S.fx.sparkle(t*1.6,[HERO_X,1.0,.7],.5,5,3,.26);m.expr=t>3.2?'sleep':t>.6&&t<1.8?'wow':'worry';if(t>3.6)zzz(S,t,[HERO_X+.5,-.2,.6])}},
   {bg:'mouth',lens:1,text:'Olive gently pushes the tooth back to where it belongs. Coco feels a big push.',
    act(S,t){const m=smile(S,t);m.front.shift(1-ease(1,3.2,t));m.expr=t<3.2?'wow':'happy';if(t>3.2)S.fx.sparkle(t,[HERO_X,-.2,.8],.9,5,4,.3)}},
   {bg:'mouth',lens:1,text:'Then Olive sticks on tiny blobs of filling and a thin, bendy wire. It is a tooth brace! It holds the wobbly tooth still, like a plaster cast for a tooth. The magic blue torch sets it hard.',
    act(S,t){const m=smile(S,t);m.front.splint(ease(.5,2.6,t),ease(2.8,4,t));m.expr='happy';const on=ease(4.3,5,t)*(1-ease(7.4,8,t));S.tool('light',[.6,-.9,1.2],{in:on,tz:-2.2,tx:.2,beam:t>5?t:0,s:.7});if(t>5&&t<7.4)S.fx.put('glow',0,.1,.9,2.6+.2*Math.sin(t*6),.55)}},
   {bg:'wall',text:'The brace feels bumpy on Coco’s lip, and a bit strange. After a day or two she hardly notices it.',act(S,t){S.solo(t,{open:.35,tilt:.05},'close');const p=mouthOf(S);S.fx.sparkle(t,[p[0],p[1],p[2]+.2],.4,4,5,.26)}},
   {bg:'meadow',text:'While the tooth gets better, Coco eats soft food and bites with her back teeth. She brushes very gently. And no scooter tricks for a while!',act(S,t){S.solo(t,{tilt:.05,armL:.2,armR:.2})}},
   {bg:'mouth',lens:1,text:'A few weeks later, Olive polishes the brace away. Then she keeps a careful eye on Coco’s tooth every time she visits.',
    act(S,t){const m=smile(S,t),k=ease(1,4,t);m.front.splint(1-k,1-ease(3.6,4.4,t));m.expr=t>4.4?'joy':'happy';S.tool('polish',[lerp(-2,2,k),.0,.6],{in:ease(.3,.9,t)*(1-ease(4.2,4.8,t)),tz:-2.3,tx:.3,spin:t*22});if(t>4.4)S.fx.sparkle(t,[0,.1,.8],2,7,2)}},
   {bg:'meadow',end:1,text:'Well done, Coco! Her tooth is safe and snug.',act:cheer}
  ],
  grown:{what:['After a knock, a tooth that is loose or has moved is put back into place and held still with a splint: a thin, flexible wire fixed to the teeth with small blobs of tooth-coloured filling.','The gum is usually numbed first. X-rays are taken to check the root and the bone.','The splint stays on for a few weeks. The dentist will tell you how long, as it depends on the injury.','It is removed by polishing the filling material away, which does not hurt.'],
    after:['Soft food while the splint is on, and no biting with the front teeth.','Keep the teeth and the splint clean: brush gently with a soft toothbrush after meals. Use a mouthwash only if your dental team advises one.','No contact sport or rough play until the dentist says so.','Injured teeth need checking for a long time. Come to every review, and contact the clinic if the tooth changes colour, a gumboil appears, the splint comes loose, or there is pain or swelling.']}};

const pulp={id:'pulp-treatment',kind:'mouse',name:'Maisie',emoji:'🐭',title:'Maisie’s Deep-Down Clean',proc:'Pulp treatment on a baby tooth',tag:'Pulp treatment',c1:'#E8B8EA',c2:'#B062B5',
  options:[{key:'crown',label:'Include the page about the crown on top',on:true}],
  pages:[
   {bg:'meadow',text:'This is Maisie the mouse. Maisie loves nibbling cheese and squeezing into tiny places.',ask:'Can you wave to Maisie?',act:hello},
   {bg:'mouth',lens:1,text:'One of Maisie’s back teeth has a deep hole. It goes all the way down to the soft middle of the tooth, and that makes it sore.',act(S,t){const m=S.mouth(t);deep(m);m.expr='worry';m.bugsDo('play',t)}},
   {bg:'room',text:'Olive the owl can make it better. “If you want a rest, Maisie, put your hand up and I will stop.”',ask:'Can you put your hand up, like Maisie?',act:stopSignal},
   {bg:'mouth',lens:1,text:'First, some fruity sleepy jelly on the gum. Then Olive puts sleepy juice beside the tooth. Maisie feels a little pinch… and then her tooth goes to sleep.',act(S,t){filling.pages[3].act(S,t);deep(S.m)}},
   {bg:'mouth',lens:1,text:'Buzzy the tooth cleaner whizzes round and washes the sugar bugs away. Slurpy the straw drinks up the water.',
    act(S,t){const m=S.mouth(t,'front',{dy:.25}),k=ease(1.2,5,t);deep(m,{stain:1-k,dent:k});m.expr='wow';m.bugsDo('wash',t,ease(1,3.8,t));const on=ease(.3,1,t)*(1-ease(5.4,6,t)),tip=[-.02+Math.sin(t*5)*.1,.5+Math.sin(t*3)*.04,.08];
      S.tool('drill',tip,{in:on,tz:.6,tx:.15,spin:t*40});S.tool('straw',[1.15,.75,.75],{in:ease(.6,1.3,t),tz:-.2,tx:.35});if(t>1&&t<5.4)S.fx.stream(t,'drop',[tip[0]-.1,tip[1]+.4,.3],[.2,1.5,.6],5,{size:.14,spread:.9,speed:1.8,arc:.3})}},
   {bg:'mouth',lens:1,text:'Now Olive takes away the poorly bit from the middle of the tooth. Then she pops in some special medicine. It works like a plaster under a bandage.',
    act(S,t){const m=S.mouth(t,'front',{dy:.25}),u=ease(3.2,5.4,t);deep(m,{stain:0,dent:1,pulp:1-ease(.8,2.6,t)});if(u>0)m.fillTo('medicine',lerp(.05,.5,u));m.expr='happy';S.tool('ball',[Math.sin(t*4)*.08,.3+.3*u+Math.abs(Math.sin(t*4))*.06,.1],{in:ease(.3,.9,t)*(1-ease(5.6,6.2,t)),tz:-.5,tx:.2})}},
   {bg:'mouth',lens:1,text:'The hole is filled right up to the top with soft white filling, and the magic blue torch sets it hard.',
    act(S,t){const m=S.mouth(t,'front',{dy:.35});deep(m,{stain:0,dent:1,pulp:0});m.fillTo('filling',lerp(.5,1.3,ease(.6,3,t)));m.expr=t>3.6?'joy':'happy';const on=ease(3.4,4,t)*(1-ease(6.6,7.2,t));S.tool('light',[.3,1.75,.25],{in:on,tz:-.55,tx:.2,beam:t>4.1&&t<6.6?t:0,s:.85});if(t>4.1&&t<6.6)S.fx.put('glow',.05,1.05,.6,2.4+.25*Math.sin(t*6),.6)}},
   {bg:'mouth',lens:1,opt:'crown',text:'Last of all, a shiny tooth helmet goes on top to keep the tooth strong. Maisie bites down hard. *Click!*',
    act(S,t){const m=S.mouth(t,'front',{dy:.2});deep(m,{stain:0,dent:1,pulp:0});m.fillTo('filling',1.3);m.crownAt(lerp(2.6,0,ease(.6,2.8,t)));m.expr=t<2.8?'wow':'happy';if(t>2.8)S.fx.sparkle(t,[.2,.7,1.15],1.25,7,2)}},
   {bg:'meadow',text:'Maisie’s cheek feels fat and fuzzy for a little while. She remembers not to nibble it.',act:fuzzy},
   {bg:'meadow',end:1,text:'Well done, Maisie! Her tooth is cosy and comfy again.',act:cheer}
  ],
  grown:{what:['When decay reaches the nerve (the pulp) of a baby tooth, the tooth can sometimes be kept by treating the pulp instead of taking the tooth out.','The tooth is numbed. The decay and the affected part of the pulp are removed, a medicated dressing is placed, and the tooth is filled. A crown is usually fitted on top.','The aim is to keep the baby tooth comfortable until it falls out by itself.'],
    after:['The lip, cheek and tongue can stay numb for a few hours. Watch that your child does not bite them.','The tooth may feel tender for a day or two.','Contact the clinic if there is lasting pain, swelling or a gumboil beside the tooth. Occasionally the treatment does not work and the tooth has to be taken out.']}};

const sdf={id:'silver-fluoride',kind:'penguin',name:'Percy',emoji:'🐧',title:'Percy’s Penguin Spot',proc:'Silver diamine fluoride',c1:'#A9C7F2',c2:'#4B77C4',
  pages:[
   {bg:'meadow',text:'This is Percy the penguin. Percy is black and white, and he loves sliding along on his tummy.',ask:'Can you wave to Percy?',act:hello},
   {bg:'mouth',lens:1,text:'One of Percy’s teeth has a little hole. Tiny sugar bugs have been nibbling it.',act:hole},
   {bg:'room',text:'Olive the owl has some special drops that stop holes from growing. No buzzing, and no sleepy juice.',
    act(S,t){visit(S,t,{});S.tool('paint',[.55,1.95+Math.sin(t*2)*.05,1.2],{in:ease(.5,1.3,t),tz:-.35,tip:0x9FD0FF,s:.85});if(t>1.5)S.fx.sparkle(t,[.5,2.0,1.3],.45,3,4,.26)}},
   {bg:'mouth',lens:1,text:'First, soft cotton pillows keep the tooth dry. A dab of jelly keeps Percy’s lips safe.',
    act(S,t){const m=S.mouth(t,'top');m.state={cav:1,stain:1};m.bugsDo('play',t);m.rolls.forEach((r,i)=>{const a=ease(.3+i*.7,1.1+i*.7,t);r.visible=a>0;r.scale.setScalar(.85);r.position.set(lerp(i?5:-5,0,a),i?.3:-.5,i?-1.35:1.5)})}},
   {bg:'mouth',lens:1,text:'Olive dabs the drops onto the hole with a tiny brush. They taste a bit funny, like a spoon. Percy keeps very still.',ask:'Can you count slowly with Percy?',
    act(S,t){const m=S.mouth(t,'front',{dy:.25}),u=ease(1,4.6,t);m.state={cav:1,stain:1};m.bugsDo('sleep',t,u);if(u>0)m.fillTo('sdf',lerp(.3,.62,u));m.expr=t>3?'wow':'happy';S.tool('paint',[Math.sin(t*5)*.08,.7+Math.abs(Math.sin(t*5))*.1,.12],{in:ease(.2,.9,t)*(1-ease(4.8,5.5,t)),tz:-.5,tx:.2,tip:0x9FD0FF})}},
   {bg:'mouth',lens:1,text:'Look! The hole turns black, just like Percy’s coat. Black means the drops are working and the hole has stopped growing. It stays black.',
    act(S,t){const m=S.mouth(t,'front',{dy:.25});m.state={cav:1,stain:1,black:ease(.6,3.4,t)};m.bugsDo('sleep',t,1);const gone=ease(1.2,2.8,t);m.bugs.forEach(x=>{x.scale.multiplyScalar(Math.max(.01,1-gone));x.visible=gone<1});m.expr=t>3.4?'joy':'wow';if(t>3.4){S.fx.sparkle(t,[.1,.9,1],1.2,6,2);zzz(S,t,[.75,1.2,.4])}}},
   {bg:'wall',text:'If a drop touches Percy’s lip or gum, it leaves a little brown mark. The mark fades away by itself.',act(S,t){S.solo(t,{tilt:.05},'close')}},
   {bg:'meadow',end:1,text:'Well done, Percy! Olive will check the black spot, and add more drops another day.',act:cheer}
  ],
  grown:{what:['Silver diamine fluoride is a liquid that is painted onto a decayed tooth to stop the decay getting bigger. There is no drilling and no injection.','It turns the decayed part of the tooth black, permanently. Healthy tooth is not stained. Please make sure you are happy with how this will look, especially on a front tooth, before you agree.','It can taste metallic. If it touches the lip, gum or skin it can leave a brown mark, which fades over a week or two.','It usually needs repeating, and the tooth is still checked at each visit.'],
    after:['Follow your dental team’s advice on when to eat and drink afterwards.','Tell the team before treatment if your child is allergic to silver, or has mouth ulcers or sore gums.','Brushing twice a day with fluoride toothpaste still matters.']}};

const mould={id:'impressions',kind:'pig',name:'Polly',emoji:'🐷',title:'Polly’s Squishy Mould',proc:'Impressions and scans',tag:'Impressions',c1:'#A8E6CF',c2:'#47A885',
  options:[{key:'scan',label:'Include the page about scanning the teeth with a small camera',on:true}],
  pages:[
   {bg:'meadow',text:'This is Polly the pig. Polly loves squelching in squishy mud. *Squelch!*',ask:'Can you wave to Polly?',act:hello},
   {bg:'room',text:'Olive the owl wants to make a copy of Polly’s teeth. For that, she needs a mould.',ask:'Can you open wide like Polly?',act:checkup},
   {bg:'wall',text:'Olive finds a tray that fits, like a tiny horseshoe, and fills it with squishy pink putty. The putty feels cold.',
    act(S,t){S.solo(t,{open:.7},'close');const p=mouthOf(S);S.tool('tray',[p[0],p[1]-.05+Math.sin(t*2)*.03,p[2]+lerp(1.6,.55,ease(.5,2,t))],{tz:0,tx:.5})}},
   {bg:'mouth',lens:1,text:'The tray is pressed over Polly’s teeth. It feels big and squishy, like biting into mud. Polly breathes through her nose and wiggles her toes.',ask:'Can you breathe through your nose and wiggle your toes?',
    act(S,t){const m=S.mouth(t,'front',{dy:.3});m.putty.visible=true;const d=ease(.6,2.4,t);m.putty.position.y=lerp(4.6,.72,d);m.putty.scale.set(1+.03*d,1-.08*d+Math.sin(t*2)*.01*d,1+.03*d);m.expr='wow'}},
   {bg:'mouth',lens:1,text:'After a little while the putty goes rubbery. Then out it comes. *Slurp, pop!*',
    act(S,t){const m=S.mouth(t,'front',{dy:.3}),u=ease(1,2.8,t);m.putty.visible=u<1;m.putty.position.y=.72+u*4.2;m.putty.rotation.z=Math.sin(Math.min(t,1.4)*9)*.03*(1-u);m.expr=t>2.2?'joy':'wow';if(t>2.2)S.fx.sparkle(t,[0,.8,1],2.2,7,3,.3)}},
   {bg:'room',lens:1,text:'From the mould, Olive makes a model. It is a copy of Polly’s teeth!',act(S,t){const m=S.mouth(t,'front',{dy:.2});m.model();m.g.rotation.y=Math.sin(t*.8)*.35;S.fx.sparkle(t,[0,.6,1.2],2.2,6,5,.3)}},
   {bg:'mouth',lens:1,opt:'scan',text:'Sometimes Olive uses a tiny camera on a wand instead. It takes hundreds of photos and builds a picture of the teeth on the screen. No putty at all!',
    act(S,t){const m=S.mouth(t);m.expr='joy';const x=Math.sin(t*.9)*2;S.tool('scanner',[x,1.25,.5],{in:ease(.2,.9,t),tz:-.5,tx:.5});S.fx.put('glow',x,1.0,.6,1.3+.15*Math.sin(t*8),.6);S.fx.sparkle(t,[x,1,.6],.6,4,3,.22)}},
   {bg:'meadow',end:1,text:'Well done, Polly! One squishy mould, and one very still pig.',act:cheer}
  ],
  grown:{what:['An impression is a mould of the teeth. It is used to make models, mouthguards, braces and other things that have to fit exactly.','A tray filled with a soft material is held over the teeth for a minute or two until it sets. It feels bulky and can make some children gag. Breathing through the nose and leaning forward helps.','Some clinics use a small camera, called an intraoral scanner, instead of or as well as moulds.'],
    after:['There is nothing special to do afterwards. Any bits of material around the lips wipe off.']}};

const dam={id:'rubber-dam',kind:'frog',name:'Fergus',emoji:'🐸',title:'Fergus and the Tooth Trampoline',proc:'Rubber dam',c1:'#B6C3FF',c2:'#6272D9',
  pages:[
   {bg:'meadow',text:'This is Fergus the frog. Fergus loves to bounce. *Boing, boing, boing!*',ask:'Can you wave to Fergus?',act(S,t){S.solo(t,{wave:ease(.4,1.1,t),hop:t>2&&t<4.4?.8:0})}},
   {bg:'room',text:'Olive the owl is going to look after one of Fergus’s teeth. She wants to keep it clean and dry. So she uses a tooth trampoline!',act:checkup},
   {bg:'mouth',lens:1,text:'First, a little silver ring hugs the tooth. It feels like a tight squeeze. Olive can make the gum sleepy first.',
    act(S,t){const m=S.mouth(t,'front',{dy:.25});m.damAt(ease(.6,2.4,t),0);m.expr=t>1.8&&t<3.4?'wow':'happy'}},
   {bg:'mouth',lens:1,text:'Then a stretchy sheet pops over the top. Only one tooth peeks through!',
    act(S,t){const m=S.mouth(t,'front',{dy:.25});m.damAt(1,ease(.6,2.6,t));m.expr=t>2.6?'joy':'happy';if(t>2.6)S.fx.sparkle(t,[0,.7,1],1.3,5,3,.28)}},
   {bg:'wall',text:'A frame holds the sheet flat, just like a trampoline. Fergus breathes through his nose. He can still swallow, and he can still put his hand up.',ask:'Can you breathe slowly through your nose?',
    act(S,t){S.solo(t,{breathe:1,armR:ease(3.4,4.2,t)*.9},'close');const p=mouthOf(S);S.tool('damface',[p[0],p[1]-.05,p[2]+.2],{tz:0,in:ease(.4,1.2,t)})}},
   {bg:'mouth',lens:1,text:'Now the water and the bits stay on top of the trampoline. Fergus’s tongue is tucked safely underneath.',
    act(S,t){const m=S.mouth(t,'front',{dy:.25});m.damAt(1,1);m.expr='joy';for(let i=0;i<8;i++){const life=(t*.55+i/8)%1,a=i*2.4,r=1.4+.9*SC.hash(i),x=Math.cos(a)*r,z=Math.sin(a)*r*.6+.3;
        if(life<.5)S.fx.put('drop',x,lerp(3.6,-.15,life/.5),z,.2,1);else{const q=(life-.5)/.5;S.fx.put('drop',x*(1+.15*q),-.15+Math.sin(q*PI)*.55,z,.2*(1-.4*q),1-q)}}}},
   {bg:'mouth',lens:1,text:'When the tooth is finished, the sheet and the ring come off. *Ping!*',
    act(S,t){const m=S.mouth(t,'front',{dy:.25}),u=ease(.8,2.2,t),v=ease(2.2,3.4,t);if(u<1)m.damAt(1-v,1-u);else m.damAt(1-v,0);m.expr=t>3.4?'joy':'happy';if(t>3.2)S.fx.sparkle(t*1.4,[0,.8,1],1.8,6,4,.34,'star')}},
   {bg:'meadow',end:1,text:'Well done, Fergus! *Boing!*',act:cheer}
  ],
  grown:{what:['A rubber dam is a thin, stretchy sheet that fits over a tooth and keeps it dry and clean during treatment. It is held by a small clip on the tooth and a frame outside the mouth.','It keeps water, materials and small instruments out of the mouth and throat, and keeps the tongue and cheek out of the way.','The clip can feel tight, and the gum can be numbed first. Your child can breathe and swallow normally, and can still put a hand up to pause.'],
    after:['The gum around the tooth can feel a little sore for a day.','Tell the team beforehand if your child has a latex allergy, so that a latex-free sheet is used.']}};

/* ---- the same procedures for ages 9 to 12: straight second-person guides that reuse the pictures.
   Each page is [page of the younger book whose picture it uses, heading, words, optional "good to know"]. ---- */
const guide=(base,title,pages,qs)=>({id:base.id+'-guide',band:'older',kind:base.kind,name:base.name,emoji:base.emoji,title,proc:base.proc,tag:base.tag||base.proc,c1:base.c1,c2:base.c2,options:base.options,grown:base.grown,qs,
  pages:pages.map(([i,h,text,tip])=>{const b=base.pages[i];return {bg:b.bg,lens:b.lens,opt:b.opt,end:b.end,act:b.act,h,text,tip}})});

const hallG=guide(hall,'Getting a Hall crown',[
 [0,'What is a Hall crown?','A Hall crown is a metal cap that fits over a baby back tooth that has decay in it. It seals the decay in so it cannot get any bigger. There is no drilling, and usually no injection.'],
 [1,'Why you need one','Decay is a soft, brown patch where bacteria have damaged the tooth. The bacteria need sugar from your food to keep going. Once the crown seals them in, they are cut off and the decay stops.'],
 [2,'First, a look','Your dentist checks the tooth with a small mirror and works out which size of crown will fit.'],
 [3,'Making space','Back teeth usually sit tightly together. Small elastic bands called separators are flossed in between the teeth on each side. They feel tight, like food stuck between your teeth.','They stay in for a few days. Try not to pick at them, and tell the clinic if one comes out early.'],
 [4,'A few days later','Back at the clinic, the separators are lifted out. They leave a small gap on each side, which is just enough room for the crown.'],
 [5,'Finding the right size','Crowns come in lots of sizes. Your dentist tries one or two until one fits snugly.'],
 [6,'Filling it with cement','The crown is filled with dental cement, which works like glue.'],
 [7,'Fitting the crown','The crown is pushed over the tooth, and you bite down hard on a cotton roll to seat it. It feels tight for a moment, and the cement can taste a bit odd. The extra cement is wiped away.','The push only takes a few seconds. You can raise your hand if you need a break.'],
 [8,'Sealed','That is it. The decay is sealed underneath and cannot spread. The gum can look pale or feel a bit tender for a day or so.'],
 [9,'Afterwards','Your bite will feel high at first, as if the tooth is too tall. Your teeth adjust over the next few weeks, and then it feels normal.'],
 [10,'How long does it last?','The crown stays on until the baby tooth falls out by itself. The adult tooth then comes through underneath as normal.']
],['Will I need separators first?','How many visits will it take?','What should I do if it feels sore?']);

const sealG=guide(seal,'Fissure sealants',[
 [0,'What are fissure sealants?','Sealants are a thin protective coating painted onto the biting surfaces of your back teeth. They stop food and bacteria getting stuck in the grooves. There is no drilling and no injection.'],
 [1,'Why the grooves matter','The grooves on back teeth are called fissures. They can be too narrow for toothbrush bristles to clean properly, which makes them the most common place for decay to start.'],
 [3,'Step 1: clean','The tooth is cleaned with a small spinning brush. It tickles a bit.'],
 [4,'Step 2: keep it dry','Cotton rolls and a suction tube keep the tooth dry. Sealant only sticks to a dry tooth, so try to keep your tongue still.'],
 [5,'Step 3: prepare the surface','A blue gel is put on for a short time. It roughens the enamel very slightly so the sealant can grip. It can taste sour if it touches your tongue.'],
 [6,'Step 4: wash and dry','The gel is washed off with water and the tooth is dried with air. The sprays are noisy, but they do not hurt.'],
 [7,'Step 5: paint it on','The liquid sealant is painted on and flows into the grooves.'],
 [8,'Step 6: set it','A bright blue light sets the sealant hard in a few seconds. You wear tinted glasses to protect your eyes.'],
 [9,'Done','The grooves are now sealed and smooth, so they are much easier to keep clean. It takes a few minutes for each tooth.'],
 [10,'Afterwards','You can eat and drink straight away. The teeth might feel slightly different when you bite for a day or two. Sealants do not replace brushing: it is still twice a day with fluoride toothpaste.']
],['Which teeth are being sealed?','How long do sealants last?','How will you check them?']);

const fillingG=guide(filling,'Getting a filling',[
 [0,'What is a filling?','A filling repairs a tooth that has a hole in it, called a cavity, caused by decay. The decay is removed and the hole is filled so the tooth is strong again.'],
 [1,'What is decay?','Bacteria in plaque turn sugar into acid. Over time the acid dissolves the tooth and makes a hole. A filling stops it getting deeper.'],
 [2,'You have a stop signal','Before starting, agree a stop signal with your dentist. Raising your hand is the usual one. If you raise it, they stop.'],
 [3,'Numbing the tooth','A numbing gel goes on the gum first. Then local anaesthetic is given next to the tooth with a small injection. You may feel a pinch or a sting for a few seconds, and then the area goes numb.','Numb means you can still feel pushing and vibration, but it should not hurt. If it does, raise your hand.'],
 [4,'Removing the decay','The dentist uses a small drill with a water spray to clean the decay away. It is noisy and it vibrates, and you will feel water in your mouth. A suction tube takes the water away.'],
 [5,'Filling the hole','The clean hole is filled with a soft, tooth-coloured material, which is shaped to match your tooth.'],
 [6,'Setting it','A blue light hardens the filling in a few seconds.'],
 [7,'Checking the bite','You bite together to check the filling is not too high. If it is, it is smoothed down until your bite feels normal.'],
 [8,'While it is still numb','Your lip, cheek and tongue can stay numb for a couple of hours. Do not chew or bite them: you will not feel it at the time, and it will hurt later. Wait for the feeling to come back before you have anything hot.'],
 [9,'Afterwards','The tooth can feel a bit different for a few days. Tell your dentist if it hurts when you bite, or if the filling feels high.']
],['Will I need an injection?','What is the filling made of?','How do I stop this happening to another tooth?']);

const varnishG=guide(varnish,'Fluoride varnish',[
 [0,'What is fluoride varnish?','Fluoride varnish is a concentrated fluoride coating that is painted onto your teeth. Fluoride strengthens the enamel and makes it harder for acid to damage it.','Tell the team if you have asthma or allergies, especially to sticking plasters.'],
 [2,'Step 1: dry','Your teeth are dried with cotton so the varnish sticks.'],
 [3,'Step 2: paint','The varnish is painted on with a small brush. It takes a minute or two and does not hurt. It tastes fruity and feels sticky.'],
 [4,'How it works','The varnish sets when it touches saliva. It stays on your teeth for several hours and releases fluoride into the enamel.'],
 [5,'Afterwards','Your teeth may look slightly yellow and feel coated until you next brush. Stick to soft foods for the rest of the day so the varnish stays on. Your dental team will tell you when to eat, drink and brush.'],
 [6,'How often?','Varnish works best when it is repeated. Your dental team will tell you how often you need it.']
],['How often should I have it?','When can I eat and brush today?']);

const airG=guide(air,'Inhalation sedation',[
 [0,'What is inhalation sedation?','Inhalation sedation is a mix of nitrous oxide and oxygen that you breathe through a small mask on your nose. Some people call it gas and air, or happy air. It helps you feel relaxed, and you stay awake the whole time.'],
 [1,'Why it is offered','Lots of people feel nervous about dental treatment. That is normal. Sedation takes the edge off, so the treatment is easier to get through.'],
 [2,'The nose mask','The mask is soft and sits over your nose only, so your mouth is free for the dentist. You can try it on first.'],
 [3,'Breathing','Breathe in and out slowly through your nose. The gas only works if you breathe through your nose, so try not to talk much or breathe through your mouth.','A blocked nose makes it hard to work. If you have a cold on the day, let the clinic know.'],
 [4,'What it feels like','After a few minutes you may feel warm, floaty and relaxed. Tingling in your fingers and toes is common, and some people get the giggles. You are still in control and you can talk.'],
 [5,'During treatment','The dentist carries on with your treatment while you breathe the gas. You might still need the tooth numbed. If you want to stop, raise your hand.'],
 [6,'Wearing off','At the end you breathe pure oxygen for a few minutes. The effects wear off quickly and you feel like yourself again.'],
 [7,'Afterwards','You need an adult with you to take you home. Follow the clinic’s advice about eating beforehand and what to do for the rest of the day.']
],['Should I eat before I come?','Will I still need an injection?','Can I go back to school afterwards?']);

const gaG=guide(ga,'Having a general anaesthetic',[
 [0,'What is a general anaesthetic?','A general anaesthetic, or GA, is medicine that puts you into a deep, controlled sleep in hospital. You will not see, hear or feel anything while your teeth are treated. An anaesthetist looks after you the whole time.'],
 [1,'Why you are having one','A GA is used when there is a lot of treatment to do at once, or when it would be too difficult to do while you are awake.'],
 [2,'Before you come: no food','Your stomach has to be empty for an anaesthetic to be safe. The hospital will give you exact times to stop eating and drinking. Stick to them, or your treatment may be postponed.'],
 [3,'Checks on the day','A nurse does some checks and puts a clip on your finger. The clip shines a red light to measure the oxygen in your blood. It does not hurt.'],
 [4,'Numbing cream','Numbing cream goes on the backs of your hands under a clear dressing. It takes a while to work, and it makes the skin numb.'],
 [5,'Meeting the anaesthetist','The anaesthetist is the doctor who gives the anaesthetic and stays with you from start to finish. They ask some questions and explain how you will go to sleep. It is a good time to ask yours.'],
 [6,'Going to sleep: the mask','One way is to breathe anaesthetic gas through a mask. It smells a bit like felt-tip pens. You feel sleepy after several breaths.'],
 [7,'Going to sleep: the cannula','The other way is through a cannula, a thin plastic tube placed in the back of your hand where the cream was. You may feel a scratch or some pushing. The medicine can feel cold in your arm, and it works in seconds.'],
 [8,'While you are asleep','This is not like normal sleep. You will not feel anything, and you will not wake up until the anaesthetist brings you round. A parent or carer can usually stay with you until you are asleep.'],
 [9,'The treatment','The dentist does everything that was planned in one go. Teeth that can be saved are filled or crowned.'],
 [10,'Teeth coming out','Teeth that are too badly decayed to save are taken out. You will not feel it happening.'],
 [11,'Waking up','You wake up in the recovery room with a nurse beside you. Feeling groggy, wobbly or a bit sick is common, and your throat can be sore. Tell the nurse how you feel, because they can give you something to help.'],
 [12,'Where teeth came out','You may bite on a gauze pad for a while. A little blood in your spit is normal and makes it look pink. Your mouth may also feel numb for a couple of hours.'],
 [13,'Going home','Once you are properly awake and have had a drink, the cannula comes out and you can go home. Take it easy for the rest of the day, with an adult around.'],
 [14,'The next few days','Follow the hospital’s instructions for eating, painkillers and cleaning your teeth. Tell an adult if anything worries you.']
],['When do I stop eating and drinking?','Which teeth are being treated or taken out?','When can I go back to school and sport?']);

const firstG=guide(first,'Your check-up',[
 [0,'What happens at a check-up?','A check-up is mostly looking. The dentist checks your teeth, gums and bite, and tells you how things are going. Often nothing else is done on the day.'],
 [2,'The chair','The chair moves up and leans back so the dentist can see properly. Tell them if you are uncomfortable lying flat.'],
 [3,'The light','The light is bright, so you are given tinted glasses.'],
 [4,'Looking and counting','The dentist looks at each tooth with a small mirror and calls out what they see to the nurse. The letters and numbers are just a code for each tooth.'],
 [5,'Air and a closer look','A puff of air dries your teeth, because dry teeth are easier to check. It can feel cold.'],
 [6,'A polish','Sometimes your teeth are polished with a small spinning brush. It tickles.'],
 [7,'Looking after them yourself','Brush twice a day with fluoride toothpaste: last thing at night and one other time. Spit out afterwards but do not rinse, so the fluoride stays on your teeth.','Sugary drinks and snacks between meals do the most damage. Water and milk are the safest drinks for teeth.'],
 [8,'What next?','The dentist tells you if anything needs doing and when to come back.']
],['Is there anywhere I should brush better?','Do I need X-rays today?','When is my next check-up?']);

const xraysG=guide(xrays,'Dental X-rays',[
 [0,'What is a dental X-ray?','An X-ray is a picture of the inside of your teeth and the bone around them. It shows things a mirror cannot: decay between teeth, roots, and teeth that have not come through yet.'],
 [1,'Why you need one','Your dentist only takes X-rays when they need the information to plan your care.'],
 [2,'The holder','You bite gently on a plastic holder with a small sensor or film inside. It can feel bulky, and some people find it makes them want to gag.','Breathing slowly through your nose helps. It is only in for a few seconds.'],
 [3,'Lining up','The machine is moved close to your cheek but does not touch you. The dentist or nurse steps away to press the button.'],
 [4,'Keep still','Stay completely still for a couple of seconds. You hear a beep, and that is it. You do not feel anything.'],
 [5,'The panoramic X-ray','A panoramic X-ray shows all your teeth in one picture. You stand still, rest your chin and bite on a small peg while the machine moves slowly around your head. It takes less than half a minute.'],
 [6,'The result','The picture appears on a screen. Ask to see it: your dentist can show you what they are looking at.'],
 [7,'Is it safe?','The amount of radiation in a dental X-ray is very small, and your dentist only takes one when it is needed.']
],['What are you looking for?','Can I see the picture?']);

const numbingG=guide(numbing,'Numbing a tooth',[
 [0,'What is local anaesthetic?','Local anaesthetic is medicine that numbs one part of your mouth so that treatment does not hurt. You stay awake and in control.'],
 [1,'Your stop signal','Agree a stop signal before you start. Raising your hand is the usual one. If you raise it, the dentist stops.'],
 [2,'Step 1: numbing gel','A gel is rubbed on the gum first. It numbs the surface, and it usually tastes fruity.'],
 [3,'Step 2: the injection','The anaesthetic is given slowly with a small needle next to the tooth. You may feel a pinch or a sting for a few seconds. Breathing slowly and wiggling your toes helps.','You do not have to look. Lots of people shut their eyes or look at the ceiling.'],
 [4,'What numb feels like','Your lip and cheek feel fat, rubbery and tingly. They are not actually swollen: check in a mirror if you like.'],
 [5,'Checking it has worked','The dentist checks the tooth is numb before starting. You still feel pushing and vibration, but it should not hurt. If it does, raise your hand and they can give more.'],
 [6,'Wearing off','The numbness lasts a couple of hours and wears off with a tingly feeling. Until then, do not chew your lip or cheek, and wait before having anything hot.'],
 [7,'That is all','Numbing is the part most people worry about. It is a few seconds of pinch, and then the rest of the treatment should not hurt.']
],['How long will I be numb?','What should I do if I feel anything sharp?']);

const toothOutG=guide(toothOut,'Having a tooth out',[
 [0,'What is an extraction?','An extraction means taking a tooth out. The tooth is numbed first, so you are awake but it should not hurt.'],
 [1,'Why this tooth?','A tooth is taken out when it is too badly decayed or damaged to repair, or sometimes to make space.'],
 [2,'Your stop signal','Agree a stop signal before you start. Raising your hand is the usual one. If you raise it, the dentist stops.'],
 [3,'Numbing','A numbing gel goes on the gum, and then local anaesthetic is given next to the tooth with a small injection. You may feel a pinch or a sting for a few seconds.'],
 [4,'Taking it out','The dentist loosens the tooth by pushing and rocking it. You feel a lot of pressure, and you may hear creaking or cracking noises. That is normal. You should not feel anything sharp: if you do, raise your hand.'],
 [5,'Stopping the bleeding','Once the tooth is out, you bite firmly on a gauze pad while a clot forms in the gap.'],
 [6,'Still numb','Your lip, cheek and tongue stay numb for a couple of hours. Do not chew them or poke the gap. A little blood in your spit is normal and makes it look pink.'],
 [7,'The rest of the day','Take it easy: no sport or running around today. Do not rinse or spit, because that can wash the clot away and restart the bleeding. Eat soft food on the other side.','If the gap bleeds later, bite firmly on a clean, damp pad for 15 to 20 minutes.'],
 [8,'Healing','The gum heals over the next week or two. Keep brushing your other teeth as normal, and be gentle near the gap.']
],['Which tooth is coming out, and why?','What painkillers can I take?','What happens to the gap afterwards?']);

const splintG=guide(splint,'A splint for an injured tooth',[
 [1,'What has happened','A knock can loosen a tooth or push it out of position. It needs putting back and holding still so that the fibres that anchor it can heal.'],
 [2,'Checks first','The dentist examines the tooth and takes X-rays to check the root and the bone around it.'],
 [3,'Numbing','The gum is usually numbed first, with a gel and then a small injection.'],
 [4,'Putting it back','The tooth is gently pushed back into its normal position. You feel firm pressure.'],
 [5,'Fitting the splint','A splint is a thin, flexible wire stuck to the injured tooth and the teeth beside it with small blobs of tooth-coloured filling. A blue light sets it. It holds the tooth steady while it heals.'],
 [6,'What it feels like','The splint feels bumpy against your lip at first. Most people stop noticing it after a day or two.'],
 [7,'Looking after it','Eat soft food and do not bite with your front teeth. Brush gently with a soft toothbrush after meals, splint included. No contact sport until your dentist says so.','A clean mouth heals faster. Your dentist may also suggest a mouthwash.'],
 [8,'Coming off','After a few weeks the filling blobs are polished away and the wire comes off. It does not hurt.'],
 [9,'Afterwards','Injured teeth need checking for a long time, sometimes years. Tell your dentist if the tooth changes colour, hurts, or a spot appears on the gum above it.']
],['How long will the splint stay on?','When can I play sport again?','What should I look out for?']);

const pulpG=guide(pulp,'Pulp treatment for a baby tooth',[
 [0,'What is pulp treatment?','Pulp treatment can save a baby tooth with very deep decay, so that it does not have to be taken out. The damaged part of the pulp is removed and the tooth is sealed.'],
 [1,'Why it is needed','The pulp is the soft centre of a tooth, with its nerve and blood supply. When decay reaches it, the tooth gets sore and can become infected.'],
 [2,'Your stop signal','Agree a stop signal before you start. Raising your hand is the usual one. If you raise it, the dentist stops.'],
 [3,'Numbing','A numbing gel goes on the gum, and then local anaesthetic is given next to the tooth with a small injection. You may feel a pinch or a sting for a few seconds.'],
 [4,'Removing the decay','The decay is cleaned away with a small drill and a water spray. It is noisy and it vibrates.'],
 [5,'Treating the pulp','The damaged part of the pulp is removed, and a medicated dressing is placed over what is left.'],
 [6,'Filling','The tooth is filled, and the filling is set with a blue light.'],
 [7,'A crown on top','A metal crown usually goes over the tooth to protect it, because a tooth with deep decay is weak.'],
 [8,'While it is numb','Your lip and cheek stay numb for a couple of hours. Do not chew them, and wait before having anything hot.'],
 [9,'Afterwards','The tooth can be tender for a day or two. Tell an adult if it keeps hurting or the gum beside it swells. Sometimes the treatment does not work and the tooth has to come out later.']
],['Why not just take the tooth out?','Will it need a crown?','How long will the tooth last?']);

const sdfG=guide(sdf,'Silver diamine fluoride',[
 [0,'What is it?','Silver diamine fluoride, or SDF, is a liquid that is painted onto a decayed tooth to stop the decay getting bigger. There is no drilling and no injection.'],
 [1,'How it works','The silver kills the bacteria in the decay, and the fluoride hardens the tooth around it.'],
 [3,'Getting ready','The tooth is dried and kept dry with cotton rolls. Your lips and gums may be protected with a little petroleum jelly.'],
 [4,'Painting it on','The liquid is dabbed onto the decay with a tiny brush for a short time. It can taste metallic.'],
 [5,'The black stain','The decayed part turns black and stays black. That is how you can tell it has worked. Healthy tooth does not stain.','Think about how it will look before you agree, especially on a front tooth. It is fine to ask about other options.'],
 [6,'Marks on skin','If the liquid touches your lip, gum or skin, it leaves a brown mark that fades over a week or two.'],
 [7,'Afterwards','It usually needs repeating, and your dentist checks the tooth at each visit. Your dental team will tell you when you can eat and drink.']
],['Which tooth is it, and how much will the black show?','What are the other options?','How often will it be repeated?']);

const mouldG=guide(mould,'Impressions and scans',[
 [0,'What is an impression?','An impression is a mould of your teeth. It is used to make a model, or things that have to fit exactly, such as a mouthguard, a retainer or a brace.'],
 [2,'The tray','A tray the right size for your mouth is filled with a soft material, a bit like thick putty. It feels cold.'],
 [3,'Taking the mould','The tray is held over your teeth for a minute or two while the material sets. It feels bulky.','If it makes you want to gag, lean forward, breathe slowly through your nose and wiggle your toes. It is over quickly.'],
 [4,'Out it comes','Once the material has gone rubbery, the tray is lifted out. There is a bit of suction, so it comes away with a pop.'],
 [5,'The model','Plaster is poured into the mould to make an exact copy of your teeth.'],
 [6,'Scanning instead','Many clinics now use a scanner: a small camera on a wand that is moved around your teeth. It builds a 3D picture on the screen, with no putty at all.'],
 [7,'Afterwards','Nothing special. Wipe any bits off your lips and carry on as normal.']
],['What is the mould for?','Can it be done with a scanner?']);

const damG=guide(dam,'Rubber dam',[
 [0,'What is rubber dam?','Rubber dam is a thin, stretchy sheet that fits over a tooth and keeps it clean and dry while the dentist works on it.','Tell the team if you have a latex allergy, so they use a latex-free sheet.'],
 [1,'Why it is used','It keeps water and bits out of your mouth and throat, and keeps your tongue and cheek safely out of the way. Fillings and root treatments also work better on a dry tooth.'],
 [2,'The clip','A small metal clip grips the tooth near the gum to hold the sheet. It feels tight. The gum can be numbed first if needed.'],
 [3,'The sheet','The sheet is stretched over the clip, so that only the tooth being treated pokes through.'],
 [4,'The frame','A frame outside your mouth holds the sheet flat. You breathe through your nose, and you can swallow normally. Your stop signal still works.','Lots of people find treatment easier with the dam on, because nothing drips or sprays into their mouth.'],
 [5,'During treatment','Everything happens on top of the sheet. You feel much less water in your mouth.'],
 [6,'Taking it off','At the end the clip is released and it all comes off together in a couple of seconds.'],
 [7,'Afterwards','The gum where the clip sat can feel a little sore for a day.']
],['Will my gum be numbed for the clip?','How long will it be on?']);

/* ---- cut-away chapters for the 9 to 12 guides: the same view as the adult explainers, with labels ---- */
const lab=(S,t,list)=>list.forEach(([text,pos,off,at])=>S.label(text,pos,off,ease(at,at+.5,t)));
const LAYERS=[['Enamel',[-.72,.86,.05],[-.2,-.15],1],['Dentine',[-.62,.1,.05],[-.3,-.04],1.6],['Nerve',[.02,-.2,.05],[.27,.16],2.2],['Gum',[1.02,-.4,.05],[.24,-.02],2.8],['Jaw bone',[1.02,-1.9,.05],[.2,.12],3.4]];
const after=(g,h,pg)=>{const i=g.pages.findIndex(p=>p.h===h);g.pages.splice(i+1,0,Object.assign({bg:'cut',lens:1},pg))};

after(hallG,'Why you need one',{h:'Inside the tooth',text:'In a cut-away you can see the layers. The decay has gone through the hard enamel into the softer dentine, but there is still healthy tooth between it and the nerve.',
  act(S,t){S.cut(t,{decay:lerp(.2,.6,ease(.4,3.6,t))});lab(S,t,LAYERS.concat([['Decay',[.05,.62,.05],[.2,-.2],4.2]]))}});
after(hallG,'Fitting the crown',{h:'Fitting, seen from inside',text:'The crown is full of cement when it goes on. As it is pushed down over the whole tooth, the cement fills the space between the crown and the tooth and seals the edges.',
  act(S,t){S.cut(t,{decay:.6,crown:ease(1,4,t),cement:1,gap:S.opt&&S.opt('sep')?1:0});lab(S,t,[['Metal crown',[-.95,.75+(1-ease(1,4,t))*2.7,.05],[-.2,-.1],.3],['Cement',[.55,1.12+(1-ease(1,4,t))*2.7,.05],[.26,-.06],.8]])}});
after(hallG,'Sealed',{h:'What happens to the decay',text:'Sealed under the crown, the bacteria are cut off from sugar. They can no longer damage the tooth, so the decay stays where it is.',
  act(S,t){S.cut(t,{decay:.6,arrest:ease(1,4.5,t),crown:1,cement:1,gap:S.opt&&S.opt('sep')?1:0});lab(S,t,[['Decay sealed in',[.05,.5,.05],[.26,-.26],1.5],['Healthy layer before the nerve',[0,.14,.05],[-.02,.38],2.6]])}});

after(fillingG,'What is decay?',{h:'How decay spreads',text:'Decay starts in the hard enamel. Once it reaches the softer dentine underneath, it spreads faster. Caught before it reaches the nerve, it can be repaired with a filling.',
  act(S,t){S.cut(t,{decay:lerp(.12,.62,ease(.6,5,t))});lab(S,t,LAYERS.slice(0,3).concat([['Decay',[.05,.62,.05],[.2,-.2],.4]]))}});
after(fillingG,'Setting it',{h:'The repair, from inside',dur:9,text:'The decayed part is removed, leaving clean, hard tooth. The filling replaces what was lost and is shaped to match the tooth.',
  act(S,t){const pr=ease(1,3.2,t),fl=ease(4,6.2,t);S.cut(t,{decay:.62,prep:pr,fill:fl});S.tool('drill',[Math.sin(t*6)*.12,.82-.3*pr,.3],{in:ease(.3,.9,t)*(1-ease(3.3,3.8,t)),tz:-.5,tx:.1,spin:t*40,s:.8});
    if(t>1&&t<3.3)S.fx.stream(t,'drop',[.1,1.1,.4],[.6,1.9,.4],4,{size:.12,spread:.7,speed:1.8});S.tool('light',[.3,1.7,.3],{in:ease(6.3,6.9,t)*(1-ease(8.4,9,t)),tz:-.55,beam:t>6.9&&t<8.4?t:0,s:.8});lab(S,t,[['Clean, hard tooth',[-.36,.42,.05],[-.2,-.26],3.3],['Filling',[.1,.7,.05],[.24,-.2],6.2]])}});

after(pulpG,'Why it is needed',{h:'How deep it goes',text:'Here the decay has reached the pulp. The top part of the pulp is inflamed and sore, but the pulp down in the roots is still healthy.',
  act(S,t){const k=ease(.5,3.5,t);S.cut(t,{decay:lerp(.7,1.12,k),inflamed:k});lab(S,t,[['Decay',[.05,.6,.05],[.22,-.22],.4],['Inflamed pulp',[-.36,.2,.05],[-.32,-.1],3],['Healthy pulp in the roots',[.47,-1.6,.05],[.1,.24],3.8]])}});
after(pulpG,'A crown on top',{h:'The whole treatment, from inside',dur:11,text:'In order: the decay is removed, the inflamed top part of the pulp is taken out, a medicated dressing is placed, the tooth is filled, and a crown goes over the top.',
  act(S,t){const o={decay:1.12,inflamed:1-ease(3.2,4.6,t),prep:ease(.8,2.8,t),pulpotomy:ease(3.2,4.6,t),dress:ease(5,6,t),fill:ease(6.4,7.8,t)};if(t>8)o.crown=ease(8,9.6,t),o.cement=1;S.cut(t,o);
    lab(S,t,[['Dressing',[-.2,-.3,.05],[-.3,.02],6],['Filling',[.1,.5,.05],[.26,-.14],7.8],['Crown',[-.95,.75,.05],[-.2,-.14],9.6],['Healthy pulp in the roots',[.47,-1.6,.05],[.1,.24],4.6]])}});

after(sealG,'Why the grooves matter',{h:'A groove, close up',text:'This is a groove seen in a cut-away, with a toothbrush bristle for scale. The bottom of the groove is narrower than the bristle, so brushing cannot reach it.',
  act(S,t){S.cut(t,{slit:1,bristle:ease(.8,1.6,t)},{zoom:2.5,dy:1.35});lab(S,t,[['Toothbrush bristle',[.085,1.6,.05],[.26,-.08],1.6],['Bottom of the groove',[0,.56,.05],[.26,.14],2.4],['Enamel',[-.5,.8,.05],[-.22,.12],3]])}});
after(sealG,'Step 5: paint it on',{h:'Sealed, from inside',text:'The sealant flows down into the groove and sets hard. Food and bacteria can no longer get in, and the surface is smooth enough to brush clean.',
  act(S,t){S.cut(t,{slit:1,seal:ease(.8,4,t)},{zoom:2.5,dy:1.35});lab(S,t,[['Sealant',[0,.82,.05],[.24,-.16],4]])}});

after(sdfG,'How it works',{h:'What it does to the decay',text:'The liquid soaks into the decayed part of the tooth. The decay hardens and turns black, and it stops spreading. The healthy tooth around it is not stained.',
  act(S,t){const k=ease(2.2,5,t);S.cut(t,{decay:.6,black:k,arrest:k});S.tool('paint',[.05+Math.sin(t*5)*.06,1.0,.3],{in:ease(.3,.9,t)*(1-ease(2.6,3.2,t)),tz:-.5,tip:0x9FD0FF,s:.8});lab(S,t,[['Decay',[.05,.6,.05],[.22,-.22],.3],['Hardened and stained black',[.05,.45,.05],[.1,.42],5]])}});

after(toothOutG,'Taking it out',{h:'What is holding it in',dur:9,text:'A tooth is held in its socket by thousands of tiny fibres. Rocking the tooth stretches them until it comes free. The socket then fills with a blood clot, which is the start of healing.',
  act(S,t){const up=ease(4,6.4,t),w=ease(1.2,1.8,t)*(1-ease(3.8,4.2,t));S.cut(t,{decay:1,arrest:.3,rot:Math.sin(t*5)*.07*w,lift:up,clot:ease(5,7,t)});lab(S,t,[['Root',[-.5,-1.6+up*2.3,.05],[-.28,.02],.4],['Fibres holding the tooth',[.86,-1.3,.05],[.1,-.3],1],['Jaw bone',[-1.02,-2.3,.05],[-.22,.1],1.6],['Blood clot',[.5,-1.7,.05],[.26,.2],6.6]])}});

after(numbingG,'Step 2: the injection',{h:'How it works',text:'The anaesthetic soaks in around the root, where the nerve enters the tooth. It blocks the pain signals for a couple of hours, and then it wears off.',
  act(S,t){const n=ease(1,4,t);S.cut(t,{numb:n});lab(S,t,[['Nerve',[.02,-.2,.05],[.27,-.2],.4],['Local anaesthetic',[.5,-2.4,.05],[.26,.1],1.6],['Jaw bone',[-1.02,-1.9,.05],[-.22,.12],2.4]])}});

SC.books=[first,xrays,numbing,varnish,seal,sdf,filling,dam,pulp,hall,toothOut,splint,mould,air,ga,firstG,xraysG,numbingG,varnishG,sealG,sdfG,fillingG,damG,pulpG,hallG,toothOutG,splintG,mouldG,airG,gaG];
})();
