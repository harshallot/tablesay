// Adapted from the approved Voice First artwork (02-motion/notepad.mjs): the pad, pen and their motion only.
// The host owns audio, words and drafts. Inputs are numbers only; the output is SVG geometry, never text from a request.
// Use one instance per mounted home. Only supply finite numeric input.
function createTablesayPad(){
const ink='#C0391F', paper='#FFFAF0', mango='#FFD06A', dark='#7E2111', blue='#224588'
const {sin,cos,PI,abs,min,max,pow}=Math,clamp=x=>max(0,min(1,x)),ease=x=>1-(1-clamp(x))**3,smooth=x=>clamp(x)**2*(3-2*clamp(x)),seq=(n,fn)=>Array.from({length:n},(_,i)=>fn(i)).join(''), mix=(a,b,t)=>a+(b-a)*t
const g=(tr,body,o=1,id='')=>o<=0?'':'<g '+(tr?'transform="'+tr+'" ':'')+(id?'id="'+id+'" ':'')+'opacity="'+min(1,o)+'">'+body+'</g>'
const move=(x,y,s=1,r=0)=>'translate('+x+' '+y+') rotate('+r+') scale('+s+')'
const p=(d,f)=>'<path d="'+d+'" fill="'+f+'"/>'
const mark=(d,f,w)=>d?'<path d="'+d+'" stroke-linecap="round" stroke-linejoin="round" fill="none" stroke="'+f+'" stroke-width="'+w+'"/>':''
const box=(x,y,w,h,r,f)=>'<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="'+r+'" fill="'+f+'"/>'
const oval=(x,y,w,h,f)=>'<ellipse cx="'+x+'" cy="'+y+'" rx="'+w+'" ry="'+h+'" fill="'+f+'"/>'
const txt=(x,y,t,size,b=400,f=ink,align='middle',face='Arial')=>'<text x="'+x+'" y="'+y+'" font-size="'+size+'" font-weight="'+b+'" text-anchor="'+align+'" fill="'+f+'" font-family="'+face+'">'+t+'</text>'
const title=(x,y,t,size=39,f=ink)=>g('translate('+x+' '+y+') skewX(-10)',txt(0,0,t,size,700,f,'middle','Georgia'))
const palette={
 cover:['#ed5126','#d83617','#c02f17'],inside:['#b42816','#eb5323'],spine:['#ffba47','#ff9525'],sheet:['#fffdf6','#ffedc8'],wire:['#ffc154','#ff9e24','#ea7115'],barrel:['#4e92f5','#2456c6','#163482'],clip:['#85c0ff','#5288f7'],metal:['#bad0e0','#6782ae'],grip:['#2448b1','#122b78']
}
const defs='<defs>'+Object.entries(palette).map(([key,a])=>'<linearGradient id="'+key+'" x1="0" y1="0" x2="0.15" y2="1">'+a.map((f,i)=>'<stop offset="'+i/(a.length-1)+'" stop-color="'+f+'"/>').join('')+'</linearGradient>').join('')+'</defs>'
const clickPen=(click=0)=>g('translate(0 '+(4*click)+')',box(-4.6,-174,9.2,16,3,'url(#barrel)'))+
 box(-1.4,-9,2.8,5+4*click,1,'#134695')+
 p('M-6 -28H6L5 -18L2 -7Q0 -5 -2 -7L-5 -18Z','url(#metal)')+
 box(-7,-163,14,143,5,'url(#barrel)')+
 box(-7,-161,14,6,2,'#1c409a')+
 box(-7.5,-67,15,48,5,'url(#grip)')+
 box(-7.5,-68,15,3,1,'#7198ff')+
 seq(4,i=>box(-6.8,-33-i*5,13.6,1.5,.8,'#3859b4'))+
 p('M-4 -149Q-4 -153 -1 -153H6Q11 -153 11 -148V-108Q11 -103 8 -103Q5 -103 5 -108V-144H-1Q-4 -144 -4 -149Z','url(#clip)')+
 box(-4.4,-140,2.3,59,1.15,'#5189eb')
// Local coordinates are relative to the centre of the binding.
// Project the page, lettering, ruled lines and the pen tip through one camera.
const lens={slant:.075, pitch:.827, depth:.00057, yaw:.00026}
// One continuous clock carries the stationery through idle, recording and waiting.
let floatTime=0
const floatPeriod=5.6
function bookPose(t=0,seconds=floatTime){
 const a=seconds*2*PI/floatPeriod
 const settle=seconds===null?1:smooth(t/.34)
 const drift=1-settle
 return {x:164+drift*.8*sin(a)+13*smooth(t/.48),y:204+drift*4*cos(a)+18*smooth(t/.26),rot:-8+drift*.28*sin(a),scale:.82}
}
const at=b=>move(b.x,b.y,b.scale,b.rot)
function project(x,y){
 const {slant,pitch,depth,yaw}=lens
 const w=1+ yaw*x-depth*y
 return [(x+slant*y)/w,pitch*y/w]
}
const pt=a=>a.map(v=>+v.toFixed(3)).join(' ')
function rounded(P,x,y,w,h,r){
 const X=x+w,Y=y+h,ptAt=(a,b)=>pt(P(a,b))
 return 'M'+ptAt(x+r,y)+'L'+ptAt(X-r,y)+'Q'+ptAt(X,y)+' '+ptAt(X,y+r)+'L'+ptAt(X,Y-r)+'Q'+ptAt(X,Y)+' '+ptAt(X-r,Y)+'L'+ptAt(x+r,Y)+'Q'+ptAt(x,Y)+' '+ptAt(x,Y-r)+'L'+ptAt(x,y+r)+'Q'+ptAt(x,y)+' '+ptAt(x+r,y)+'Z'
}
// A local tangent basis keeps the type readable even at the hinge.
function basis(P,x,y){
 const [a,b]=P(x,y),[u,v]=P(x+1,y),[s,t]=P(x,y+1)
 return 'matrix('+[u-a,v-b,s-a,t-b,a,b].join(' ')+')'
}
// The Tablesay logo mark (bell and spark lines only, no tile), drawn straight onto the red cover.
const LOGO='<path d="M77 24l4-6M83 31l7-3M71 19l1-7" fill="none" stroke="#FFF7EF" stroke-width="3" stroke-linecap="round"/>'
 +'<g transform="matrix(0.990268 -0.139173 0.139173 0.990268 -7.56598 2.80145)">'
 +'<g fill="#F6B23E"><circle cx="52" cy="31" r="5"/><rect x="49.5" y="33" width="5" height="7"/><path d="M22 69a30 30 0 0 1 60 0z"/><rect x="15" y="67" width="74" height="9" rx="4.5"/><path d="M25 74l-3 17 17-15z" stroke="#F6B23E" stroke-width="2" stroke-linejoin="round"/></g>'
 +'<path d="M33 60a20 20 0 0 1 9-14" fill="none" stroke="#FFF7EF" stroke-opacity="0.55" stroke-width="3" stroke-linecap="round"/>'
 +'<g fill="#2B1A12"><circle cx="43" cy="59" r="3.2"/><circle cx="52" cy="59" r="3.2"/><circle cx="61" cy="59" r="3.2"/></g></g>'
function wordmark(P){
 const row=(text,y,size)=>g(basis(P,0,y)+' skewX(-9)',txt(0,0,text,size,700,paper,'middle','Georgia'))
 return g(basis(P,0,78),'<g transform="translate(-44.2 -44.2) scale(0.85)">'+LOGO+'</g>')+row('Tablesay',146,28)
}
const rings=seq(9,i=>{
 const x=-68+i*17
 const [cx,cy]=project(x,10)
 return oval(cx,cy,4.7,4.1,'#a53118')+g(move(...project(x,0),1/(1+x*lens.yaw)),p('M-5 -1C-9 -14 3 -18 6 -6Q8 1 4 9Q2 12 -1 10Q-3 9 -2 6C1 0 1 -6 -1 -6Q-2 -6 -1 -1Z','url(#wire)')+p('M-4 -6Q-2 -13 2 -8Q-2 -10 -4 -4Z','#ffe69d'))
})
const padLayer=(w,h,r,f,dy=0,dx=0)=>g(move(dx,dy),p(rounded(project,-w/2,0,w,h,r),f))
const pageBase=padLayer(170,204,10,'url(#cover)',11,-3)+padLayer(165,202,9,'#ffca67',8,-2)+padLayer(165,202,9,'#ffedc7',5,-1)+padLayer(165,202,9,'#ffdf95',3,-.5)+padLayer(165,202,9,'#ffe8b6')
const stub=''
const edgePoint=(x,y)=>pt(project(x,y))
const sheetPath=(u=0)=>{
 const n=Math.floor(40*u),rise=a=>max(0,a-n)*.58*u
 return 'M'+edgePoint(-80,30)+seq(40,i=>'L'+edgePoint(-78+i*4,28.45+rise(i+.5))+'L'+edgePoint(-76+i*4,30+rise(i+1)))+'L'+edgePoint(80,190)+'Q'+edgePoint(80,200)+' '+edgePoint(70,200)+'L'+edgePoint(-70,200)+'Q'+edgePoint(-80,200)+' '+edgePoint(-80,190)+'Z'
}
const paperFace=p(sheetPath(),'url(#sheet)')
const ruling=seq(5,i=>mark('M'+edgePoint(-80,75+i*26)+'L'+edgePoint(80,75+i*26),'#cedaeb',1))+mark('M'+edgePoint(-55,31)+'L'+edgePoint(-55,199),'#f7ac9b',1.1)
const receipt=paperFace+ruling
const holes=seq(20,i=>mark('M'+edgePoint(-78+8*i,28)+'L'+edgePoint(-74+8*i,28),'#deaf73',1.5))
const inkPoint=(x,y)=>project(-16+1.18*x,101+.929*y)
const appInk=q=>mark(q.d,blue,2.06)
const idle={pause:0,x:-30,y:-36,d:'',a:47}
function newInk(){return {...idle,d:'',u:0,pause:0,last:-1,base:'',gap:false,level:0}}
function write(q,dt,v){
 q.level+=(v-q.level)*(1-Math.exp(-dt*21))
 if(v<.018){q.pause+=dt;return}
 if(q.pause>.13)q.gap=true
 q.pause=0
 // The same sampled curve drives the handwriting and the exact point of the nib.
 for(let left=dt;left>0;left-=1/180){
  const h=min(left,1/180)
  q.u+=h*(57+77*q.level)
  const row=Math.floor(q.u/109),t=q.u%109
  if(row!==q.last){
   q.last=row;q.gap=true
   if(row&&row%5===0) q.d=''
  }
  let run=min(t,94),r=run*(.61+.05*sin(row*4))+row*2.1
  const amp=(.39+q.level*.91)*(6+2.9*sin(.34*run+row*3)+3.3*cos(run*.76))
  let xx=-32+run+2*sin(r)-1.5*sin(2*r)
  let yy=-34+28*(row%5)-amp*(.45-.56*cos(r))+.8*cos(run*.39)+1.2*sin(run*.19)
  let lift=t>94?(t-94)/15:0
  if(lift){xx=62-94*smooth(lift);yy=-34+28*(row%5)+((row%5===4)?-112:28)*smooth(lift)-13*sin(lift*PI);q.gap=true}
  else{
   if((run>36&&run<40)||(run>69&&run<73))q.gap=true
   else {q.d+=(q.gap?'M':'L')+pt(inkPoint(xx,yy));q.gap=false}
  }
  q.x=xx;q.y=yy;q.a=43-19*(xx+32)/94+3*sin(r)+2*sin(run*.3)
 }
}
// The binding is the local X axis. Only the free edge travels.
// Positions are in page coordinates after foreshortening the overhead arc.
// Time, lateral shift, projected length, then their velocities.
const flight=[
 [0,    0,  203,    0,    0],
 [.12, 32,  158,  385, -800],
 [.28, 87,    0,   80, -715],
 [.43, 66,  -61, -295, -224],
 [.58,  9,  -79, -437,    0],
 [.72,-50,  -55, -304,  350],
 [.84,-78,    0, -130,  649],
 [.91,-82,   49,    0,  711],
 [1.04,-59, 128,  323,  467],
 [1.21,  4, 191,  232,  186],
 [1.34, 17, 203,    0,    0]
]
const flipEnd=.63, nibDown=.52
const flipPhase=t=>clamp(t/flipEnd)*flight[flight.length-1][0]
function freeEdge(t){
 if(t>=1.34)return [17,203]
 let i=1
 while(t>flight[i][0])i++
 const left=flight[i-1],right=flight[i],span=right[0]-left[0]
 const u=clamp((t-left[0])/span)
 const cubic=j=>mix(left[j],right[j],smooth(u))+span*u*(1-u)*((1-u)*left[j+2]-u*right[j+2])
 return [cubic(1),cubic(2)]
}
// The moving edge swings in depth while the top two corners stay on the rings.
function coverPlane(seconds){
 const t=flipPhase(seconds)
 const [x,y]=freeEdge(t)
 const forward=sin(PI*clamp(t/.84))
 const opening=smooth(t/.28),rear=smooth((t-.58)/.36)
 const dx=x*mix(.64,.9,smooth((t-.83)/.42))+lens.slant*y*(1-rear)
 const dy=lens.pitch*y-1.8*forward
 const dz=-lens.depth*y*(1-opening)-.12*forward+.04*rear
 return (a,b)=>{
   const v=b/203,k=1+lens.yaw*a+dz*v
   return [(a+dx*v)/k,dy*v/k]
 }
}
const lidPath=t=>rounded(coverPlane(t),-84,0,168,203,10)
function lid(t){
 const P=coverPlane(t),[x,y]=P(0,203)
 const face=p(lidPath(t),flipPhase(t)<.28?'url(#cover)':'url(#inside)')
 const side=mark('M'+pt(P(-76,203))+'L'+pt(P(76,203)),'#d43d18',2.3)
 return face+(flipPhase(t)<.28?wordmark(P):'')+g('',side,1-smooth(abs(y)/11))
}
const underlay=pageBase+stub+receipt+holes
function penPose(t,q,park){
 const reach=smooth((t-.20)/(nibDown-.20)),tip=smooth((t-.18)/.075),dip=sin(PI*reach)
 const lift=smooth(t/.105)*(1-smooth((t-.145)/.13))
 const [px,py]=project(110,197),[bx,by]=project(115,16)
 const restAngle=Math.atan2(bx-px,py-by)*180/PI
 const [wx,wy]=inkPoint(q.x,q.y)
 const writing=reach*(1-park),hop=dip+sin(PI*park)
 const x=mix(px,wx,writing)+14*hop+23*lift
 const y=mix(py,wy-5*smooth((q.pause-.055)/.13),writing)-37*hop-9*lift
 const r=mix(restAngle,q.a*.72+23,writing)+11*hop+6*lift
 const length=mix(Math.hypot(px-bx,py-by)/174,.88+.05*clamp(wy/180),writing)
 return {x,y,r,length,click:tip*(1-park)}
}
const penTransform=p=>move(p.x,p.y,1,p.r)+' scale(.98 '+p.length+')'
function stationery(t,q,park=0,tear=0){
 const b=bookPose(t),lead=flipPhase(t)>=.28
 const over=t>=flipEnd?'':lid(t),pen=penPose(t,q,park)
 const placePen=g(penTransform(pen),clickPen(pen.click))
 const sheet=receipt+appInk(q)
 if(!tear)return g(at(b),(lead?over:'')+underlay+appInk(q)+(lead?'':over)+rings+placePen,1,'stationery')
 const pull=smooth(tear/.34),fly=clamp((tear-.26)/.74),z=smooth(tear)
 const bottomShift=fly*fly*(2-fly)
 const scale=b.scale*(1+.18*z)
 const base=g(move(b.x+12*z,b.y+5*pull+655*bottomShift,scale,b.rot+8*bottomShift),over+underlay+rings+placePen)
 // The left end peels first. The cut travels along the perforation.
 const y=b.y-13*pull-463*bottomShift
 const fold=pull<1?curl(pull,q):sheet
 const loose=g(move(b.x-9*pull-20*bottomShift,y,scale,b.rot+7*pull-14*bottomShift),fold)
 return base+loose
}
function curl(u,q){
 // Keep the attached portion flat while the torn edge lifts away.
 const sx=-80+Math.floor(40*u)*4,light=sin(PI*u)
 const fold='M'+edgePoint(-80,30)+'L'+edgePoint(sx,30)+'Q'+edgePoint(sx-10,34)+' '+edgePoint(-80,31+12*light)+'Z'
 return p(sheetPath(u),'url(#sheet)')+ruling+appInk(q)+g('',p(fold,'#ffda8e'),light*.88)
}
const mast=box(0,0,390,48,0,mango)+seq(15,i=>oval(13+i*26,47,13,12,mango))+txt(21,34,'Tablesay',22,700,dark,'start','Georgia')+txt(368,33,'Table 7',15,700,dark,'end')
const mic=box(-6,-14,12,19,6,mango)+mark('M-10 -2a10 10 0 0 0 20 0M0 8v6M-5 14H5',paper,2.4)

  let q=newInk();
  const frame=body=>'<svg viewBox="55 165 280 240" aria-hidden="true" focusable="false" overflow="visible" xmlns="http://www.w3.org/2000/svg">'+defs+body+'</svg>';
  return {
    reset(){q=newInk()},
    header(){return '<svg aria-hidden="true" viewBox="0 0 390 60" preserveAspectRatio="none" xmlns="http://www.w3.org/2000/svg">'+mast.split('<text')[0]+'</svg>'},
    microphone(){return '<svg aria-hidden="true" viewBox="-16 -16 32 32" xmlns="http://www.w3.org/2000/svg">'+mic+'</svg>'},
    idle(seconds=0){floatTime=seconds;return frame(stationery(0,idle))},
    drift(seconds){floatTime=seconds;return at(bookPose())},
    listen(seconds,dt,energy){
      if(seconds>=nibDown)write(q,clamp(dt/.06)*.06,clamp(energy));
      return frame(stationery(seconds,q))
    },
    exit(seconds,elapsed){
      return frame(stationery(Math.max(flipEnd,seconds)+elapsed,q,smooth(elapsed/.32),clamp((elapsed-.20)/.6)))
    }
  };
}
