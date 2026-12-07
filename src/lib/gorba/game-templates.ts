/**
 * GORBA GAME STUDIO — instant playable templates.
 * Each template renders a complete, self-contained HTML5 game from a theme.
 * No external dependencies; safe for sandboxed iframes (localStorage guarded).
 */

export interface GameTheme {
  primary: string;
  secondary: string;
  background: string;
  text: string;
  title: string;
  heroName: string;
  difficulty: "easy" | "normal" | "hard";
  extraNote?: string;
}

export interface GameTemplate {
  id: string;
  name: string;
  nameEn: string;
  emoji: string;
  description: string;
  controls: string;
  genre: string;
  html: (theme: GameTheme) => string;
}

function esc(s: string): string {
  return String(s)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function diffSpeed(t: GameTheme): number {
  return t.difficulty === "easy" ? 0.75 : t.difficulty === "hard" ? 1.35 : 1;
}

function store(k: string, v: number) {
  try { localStorage.setItem(k, String(v)); } catch { /* sandboxed */ }
}
const STORE_FN = "function loadBest(k){try{return +(localStorage.getItem(k)||0)}catch(e){return 0}} function saveBest(k,v){try{localStorage.setItem(k,String(v))}catch(e){}}";
const STORE_LN = STORE_FN;

const CSS_BASE = `
*{margin:0;padding:0;box-sizing:border-box}
html,body{width:100%;height:100%;overflow:hidden;font-family:Vazirmatn,Tahoma,sans-serif}
body{display:flex;align-items:center;justify-content:center;user-select:none;-webkit-user-select:none;touch-action:manipulation}
#wrap{position:relative;width:100%;height:100%;max-width:560px;max-height:860px;margin:0 auto}
canvas{display:block;width:100%;height:100%}
.overlay{position:absolute;inset:0;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:14px;text-align:center;padding:24px;background:rgba(10,8,20,.82);backdrop-filter:blur(6px);z-index:5}
.overlay.hidden{display:none}
h1{font-size:26px;font-weight:900}
.sub{font-size:13px;opacity:.85;line-height:1.9}
.btn{border:0;cursor:pointer;font-family:inherit;font-size:17px;font-weight:800;padding:12px 40px;border-radius:14px;transition:transform .15s,filter .15s}
.btn:hover{transform:translateY(-2px);filter:brightness(1.1)}
.score{position:absolute;top:12px;right:14px;font-size:16px;font-weight:800;z-index:4;text-shadow:0 1px 6px rgba(0,0,0,.6)}
.best{position:absolute;top:12px;left:14px;font-size:12px;opacity:.75;z-index:4}
`;

// ───────────────────────────── SNAKE ─────────────────────────────

const snakeGame = (theme: GameTheme): string => {
  const speed = diffSpeed(theme);
  const P = esc(theme.primary), S2 = esc(theme.secondary), BG = esc(theme.background);
  return `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
<title>${esc(theme.title)}</title><style>${CSS_BASE}
body{background:${esc(theme.background)}}
.btn{background:${esc(theme.secondary)};color:${esc(theme.background)};box-shadow:0 6px 24px ${esc(theme.secondary)}55}
canvas{background:linear-gradient(160deg,${esc(theme.background)} 60%,${esc(theme.primary)}22)}
</style></head>
<body><div id="wrap">
<canvas id="c"></canvas>
<div class="score" id="score">امتیاز: ۰</div>
<div class="best">رکورد: <span id="best">0</span></div>
<div class="overlay" id="start">
<h1 style="color:${esc(theme.secondary)}">🐍 ${esc(theme.title)}</h1>
<p class="sub">در نقش <b>${esc(theme.heroName)}</b> با خوردن میوه‌ها بزرگ شو!<br>کلیدها یا کشیدن انگشت برای حرکت — Space برای توقف</p>
${theme.extraNote ? `<p class="sub" style="opacity:.7">${esc(theme.extraNote)}</p>` : ""}
<button class="btn" id="go">شروع بازی</button>
</div>
<div class="overlay hidden" id="over">
<h1 style="color:${esc(theme.secondary)}">پایان بازی!</h1>
<p class="sub">امتیاز تو: <b id="fs">0</b><br>رکورد: <b id="fb">0</b></p>
<button class="btn" id="again">دوباره</button>
</div>
</div>
<script>
${STORE_LN}
const cv=document.getElementById('c'),ctx=cv.getContext('2d');
let W,H,cell,cols,rows;
function resize(){W=cv.width=cv.clientWidth*devicePixelRatio;H=cv.height=cv.clientHeight*devicePixelRatio;cell=Math.floor(Math.min(W,H)/20);cols=Math.floor(W/cell);rows=Math.floor(H/cell);}
addEventListener('resize',resize);resize();
const S=1.0; // speed factor
let snake,dir,pend,food,score=0,alive=false,paused=false,last=0,acc=0,stepMs=140;
const fa=n=>String(n).replace(/[0-9]/g,d=>'۰۱۲۳۴۵۶۷۸۹'[+d]);
document.getElementById('best').textContent=loadBest('gorba-snake-best');
function reset(){snake=[{x:Math.floor(cols/2),y:Math.floor(rows/2)}];dir={x:1,y:0};pend=null;score=0;stepMs=Math.max(70,Math.round(140/(${speed}*S)));placeFood();draw();}
function placeFood(){let p;do{p={x:Math.floor(Math.random()*cols),y:Math.floor(Math.random()*rows)}}while(snake&&snake.some(s=>s.x===p.x&&s.y===p.y));food=p;}
function step(){
 if(pend){dir=pend;pend=null}
 const h={x:(snake[0].x+dir.x+cols)%cols,y:(snake[0].y+dir.y+rows)%rows};
 if(snake.some(s=>s.x===h.x&&s.y===h.y)){die();return}
 snake.unshift(h);
 if(h.x===food.x&&h.y===food.y){score+=10;document.getElementById('score').textContent='امتیاز: '+fa(score);stepMs=Math.max(60,stepMs-2.5);placeFood()}
 else snake.pop();
}
function die(){alive=false;const b=loadBest('gorba-snake-best');if(score>b)saveBest('gorba-snake-best',score);
document.getElementById('fs').textContent=fa(score);document.getElementById('fb').textContent=fa(Math.max(b,score));
document.getElementById('best').textContent=Math.max(b,score);document.getElementById('over').classList.remove('hidden');}
function draw(){
 ctx.fillStyle='rgba(0,0,0,0)';ctx.clearRect(0,0,W,H);
 ctx.fillStyle='${esc(theme.secondary)}';ctx.shadowColor='${esc(theme.secondary)}';ctx.shadowBlur=14;
 ctx.beginPath();ctx.arc(food.x*cell+cell/2,food.y*cell+cell/2,cell*0.32,0,7);ctx.fill();
 ctx.shadowBlur=0;
 for(let i=0;i<snake.length;i++){const s=snake[i];const t=i/snake.length;
  ctx.fillStyle=i===0?'#ffffff':'${P}';
  ctx.globalAlpha=i===0?1:0.92-t*0.5;
  const r=Math.min(cell*0.34,7);const x=s.x*cell+cell*0.12,y=s.y*cell+cell*0.12,w=cell*0.76,h2=cell*0.76;
  ctx.beginPath();ctx.roundRect?ctx.roundRect(x,y,w,h2,r):(ctx.rect(x,y,w,h2));ctx.fill();
 }
 ctx.globalAlpha=1;
}
function loop(ts){requestAnimationFrame(loop);const dt=Math.min(50,ts-last);last=ts;
 if(alive&&!paused){acc+=dt;if(acc>=stepMs){acc=0;step();draw()}}}
requestAnimationFrame(loop);
addEventListener('keydown',e=>{
 const k=e.key.toLowerCase();
 if(['arrowup','arrowdown','arrowleft','arrowright',' '].includes(e.key.toLowerCase())||['w','a','s','d'].includes(k))e.preventDefault();
 if(!alive)return;
 if(e.key===' '){paused=!paused;return}
 let nd=null;
 if(k==='arrowup'||k==='w')nd={x:0,y:-1};
 if(k==='arrowdown'||k==='s')nd={x:0,y:1};
 if(k==='arrowleft'||k==='a')nd={x:-1,y:0};
 if(k==='arrowright'||k==='d')nd={x:1,y:0};
 if(nd&&!(nd.x===-dir.x&&nd.y===-dir.y))pend=nd;
});
let tsx=0,tsy=0;
cv.addEventListener('touchstart',e=>{tsx=e.touches[0].clientX;tsy=e.touches[0].clientY},{passive:true});
cv.addEventListener('touchmove',e=>{e.preventDefault();if(!alive)return;const dx=e.touches[0].clientX-tsx,dy=e.touches[0].clientY-tsy;
 if(Math.abs(dx)<18&&Math.abs(dy)<18)return;
 let nd;if(Math.abs(dx)>Math.abs(dy))nd={x:dx>0?1:-1,y:0};else nd={x:0,y:dy>0?1:-1};
 if(!(nd.x===-dir.x&&nd.y===-dir.y))pend=nd;tsx=e.touches[0].clientX;tsy=e.touches[0].clientY;},{passive:false});
function begin(){document.getElementById('start').classList.add('hidden');document.getElementById('over').classList.add('hidden');reset();alive=true;acc=0;paused=false;last=performance.now();}
document.getElementById('go').onclick=begin;
document.getElementById('again').onclick=begin;
reset();draw();
</script></body></html>`;
};

// ───────────────────────────── FLAPPY ─────────────────────────────

const flappyGame = (theme: GameTheme): string => {
  const speed = diffSpeed(theme);
  return `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
<title>${esc(theme.title)}</title><style>${CSS_BASE}
body{background:${esc(theme.background)}}
.btn{background:${esc(theme.secondary)};color:${esc(theme.background)};box-shadow:0 6px 24px ${esc(theme.secondary)}55}
</style></head>
<body><div id="wrap">
<canvas id="c"></canvas>
<div class="score" id="score">امتیاز: ۰</div>
<div class="best">رکورد: <span id="best">0</span></div>
<div class="overlay" id="start">
<h1 style="color:${esc(theme.secondary)}">🕊 ${esc(theme.title)}</h1>
<p class="sub">${esc(theme.heroName)} پرواز کن! با کلیک یا Space بال بزن و از مانع‌ها رد شو.</p>
${theme.extraNote ? `<p class="sub" style="opacity:.7">${esc(theme.extraNote)}</p>` : ""}
<button class="btn" id="go">شروع بازی</button>
</div>
<div class="overlay hidden" id="over">
<h1 style="color:${esc(theme.secondary)}">سقوط کردی!</h1>
<p class="sub">امتیاز: <b id="fs">0</b> — رکورد: <b id="fb">0</b></p>
<button class="btn" id="again">دوباره</button>
</div>
</div>
<script>
${STORE_LN}
const cv=document.getElementById('c'),ctx=cv.getContext('2d');
let W,H;
function resize(){W=cv.width=cv.clientWidth*devicePixelRatio;H=cv.height=cv.clientHeight*devicePixelRatio;}
addEventListener('resize',resize);resize();
const fa=n=>String(n).replace(/[0-9]/g,d=>'۰۱۲۳۴۵۶۷۸۹'[+d]);
const BASE=${speed};
let y,vy,pipes,score,alive=false,last=0,started=false,groundY,wing=0;
document.getElementById('best').textContent=loadBest('gorba-flappy-best');
function reset(){y=H*0.45;vy=0;pipes=[];score=0;groundY=H*0.9;document.getElementById('score').textContent='امتیاز: ۰';
 for(let i=0;i<3;i++)addPipe(W*0.7+i*W*0.38);}
function addPipe(x){const gap=Math.max(H*0.24,H*0.30-score*2);const top=H*0.12+Math.random()*(groundY-gap-H*0.3);
 pipes.push({x,top,gap,passed:false});}
function flap(){if(!alive)return;vy=-H*0.62/60;wing=1;}
function die(){alive=false;const b=loadBest('gorba-flappy-best');if(score>b)saveBest('gorba-flappy-best',score);
 document.getElementById('fs').textContent=fa(score);document.getElementById('fb').textContent=fa(Math.max(b,score));
 document.getElementById('best').textContent=Math.max(b,score);document.getElementById('over').classList.remove('hidden');}
function loop(ts){requestAnimationFrame(loop);const dt=Math.min(50,ts-last)/16.67;last=ts;
 if(started&&alive){
  vy+=H*0.028*dt;y+=vy*dt;
  const sp=W*0.36*BASE/60;
  for(const p of pipes){p.x-=sp*dt;
   if(!p.passed&&p.x+40<0.16*W){p.passed=true;score++;document.getElementById('score').textContent='امتیاز: '+fa(score);}
   const px=p.x,pr=44*devicePixelRatio/2;
   const birdX=W*0.16,birdR=22*devicePixelRatio/2;
   if(birdX+birdR>px-pr&&birdX-birdR<px+pr&&(y-birdR<p.top||y+birdR>p.top+p.gap))die();
  }
  pipes=pipes.filter(p=>p.x>-100);
  if(pipes.length&&pipes[pipes.length-1].x<W*0.6)addPipe(pipes[pipes.length-1].x+W*0.38);
  if(y+22*devicePixelRatio/2>=groundY||y<0){y=Math.min(y,groundY-12*devicePixelRatio/2);die()}
 }
 wing=Math.max(0,wing-0.08*dt);
 draw(ts);
}
function draw(ts){
 ctx.clearRect(0,0,W,H);
 // sky gradient
 const g=ctx.createLinearGradient(0,0,0,H);g.addColorStop(0,'${esc(theme.background)}');g.addColorStop(1,'${esc(theme.primary)}33');
 ctx.fillStyle=g;ctx.fillRect(0,0,W,H);
 // pipes
 for(const p of pipes){ctx.fillStyle='${esc(theme.secondary)}';ctx.shadowColor='${esc(theme.secondary)}88';ctx.shadowBlur=10;
  ctx.fillRect(p.x-22*devicePixelRatio/2,0,44*devicePixelRatio,p.top);
  ctx.fillRect(p.x-22*devicePixelRatio/2,p.top+p.gap,44*devicePixelRatio,H-groundY-p.top-p.gap);
  ctx.shadowBlur=0;}
 // ground
 ctx.fillStyle='${esc(theme.primary)}55';ctx.fillRect(0,groundY,W,H-groundY);
 // bird
 const bx=W*0.16,by=y,r=22*devicePixelRatio/2;
 ctx.save();ctx.translate(bx,by);ctx.rotate(Math.max(-0.5,Math.min(1,vy/12)));
 ctx.fillStyle='#ffffff';ctx.shadowColor='${esc(theme.secondary)}';ctx.shadowBlur=16;
 ctx.beginPath();ctx.arc(0,0,r,0,7);ctx.fill();ctx.shadowBlur=0;
 ctx.fillStyle='${esc(theme.secondary)}';
 ctx.beginPath();ctx.ellipse(0,r*0.2,r*1.1*Math.abs(Math.sin((ts||0)/120))*0.5+r*0.6,r*0.42,wing>0?-0.6:0.2,0,7);ctx.fill();
 ctx.fillStyle='#0d0b17';ctx.beginPath();ctx.arc(r*0.4,-r*0.3,r*0.16,0,7);ctx.fill();
 ctx.fillStyle='#f59e0b';ctx.beginPath();ctx.moveTo(r*0.7,-r*0.05);ctx.lineTo(r*1.5,0);ctx.lineTo(r*0.7,r*0.25);ctx.fill();
 ctx.restore();
}
requestAnimationFrame(loop);
addEventListener('keydown',e=>{if(e.key===' '){e.preventDefault();if(!started&&document.getElementById('start'))begin();else flap();}});
cv.addEventListener('pointerdown',e=>{e.preventDefault();if(!alive)return;flap();});
function begin(){document.getElementById('start').classList.add('hidden');document.getElementById('over').classList.add('hidden');reset();alive=true;started=true;last=performance.now();}
document.getElementById('go').onclick=begin;
document.getElementById('again').onclick=begin;
reset();
</script></body></html>`;
};

// ───────────────────────────── BREAKOUT ─────────────────────────────

const breakoutGame = (theme: GameTheme): string => {
  const speed = diffSpeed(theme);
  const P = esc(theme.primary), S2 = esc(theme.secondary), BG = esc(theme.background), TX = esc(theme.text);
  return `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
<title>${esc(theme.title)}</title><style>${CSS_BASE}
body{background:${BG}}
.btn{background:${S2};color:${BG};box-shadow:0 6px 24px ${S2}55}
</style></head>
<body><div id="wrap">
<canvas id="c"></canvas>
<div class="score" id="score">امتیاز: ۰</div>
<div class="best">رکورد: <span id="best">0</span> | جان: <span id="lives">۳</span></div>
<div class="overlay" id="start">
<h1 style="color:${S2}">🧱 ${esc(theme.title)}</h1>
<p class="sub"><b>${esc(theme.heroName)}</b> با تخته تمام آجرها را بشکن!<br>موس، لمس یا کلیدهای چپ/راست</p>
${theme.extraNote ? `<p class="sub" style="opacity:.7">${esc(theme.extraNote)}</p>` : ""}
<button class="btn" id="go">شروع بازی</button>
</div>
<div class="overlay hidden" id="over">
<h1 id="ot" style="color:${S2}">پایان بازی</h1>
<p class="sub">امتیاز: <b id="fs">0</b> — رکورد: <b id="fb">0</b></p>
<button class="btn" id="again">دوباره</button>
</div>
</div>
<script>
${STORE_LN}
const cv=document.getElementById('c'),ctx=cv.getContext('2d');
let W,H;const D=devicePixelRatio||1;
function resize(){W=cv.width=cv.clientWidth*D;H=cv.height=cv.clientHeight*D;}
addEventListener('resize',resize);resize();
const fa=n=>String(n).replace(/[0-9]/g,d=>'۰۱۲۳۴۵۶۷۸۹'[+d]);
const BASE=${speed};
let paddle,ball,bricks,score,lives,level,alive=false,last=0;
const PW=()=>W*0.22,PH=()=>H*0.022,BR=()=>Math.min(W,H)*0.017;
document.getElementById('best').textContent=loadBest('gorba-breakout-best');
function makeBricks(lv){const arr=[];const rows=Math.min(3+lv,7);const colsN=8;
 const bw=(W-40*D)/colsN,bh=22*D,oy=H*0.14;
 const colors=['${S2}','${P}','#f59e0b','#f43f5e','#10b981','#06b6d4','#a78bfa'];
 for(let r=0;r<rows;r++)for(let c=0;c<colsN;c++)
  arr.push({x:20*D+c*bw+3,y:oy+r*(bh+8*D),w:bw-6,h:bh,color:colors[r%colors.length],hp:1+(r%3===0?1:0)});
 return arr;}
function resetBall(){ball={x:W/2,y:H*0.72,vx:(Math.random()<.5?-1:1)*W*0.28*BASE/60,vy:-H*0.5*BASE/60};}
function reset(){paddle={x:W/2};bricks=makeBricks(level);score=score||0;lives=lives===undefined?3:lives;resetBall();upd();}
function upd(){document.getElementById('score').textContent='امتیاز: '+fa(score);
 document.getElementById('lives').textContent=fa(lives);document.getElementById('best').textContent=Math.max(loadBest('gorba-breakout-best'),score);}
function die(){alive=false;const b=loadBest('gorba-breakout-best');if(score>b)saveBest('gorba-breakout-best',score);
 document.getElementById('fs').textContent=fa(score);document.getElementById('fb').textContent=fa(Math.max(b,score));
 document.getElementById('ot').textContent=lives<=0?'باختی!':'آفرین!';document.getElementById('over').classList.remove('hidden');}
function loop(ts){requestAnimationFrame(loop);const dt=Math.min(50,ts-last)/16.67;last=ts;
 if(alive){
  ball.x+=ball.vx*dt;ball.y+=ball.vy*dt;
  if(ball.x<BR()){ball.x=BR();ball.vx=Math.abs(ball.vx)}
  if(ball.x>W-BR()){ball.x=W-BR();ball.vx=-Math.abs(ball.vx)}
  if(ball.y<BR()+30*D){ball.y=BR()+30*D;ball.vy=Math.abs(ball.vy)}
  // paddle bounce
  const py=H*0.88;
  if(ball.y+BR()>=py&&ball.y+BR()<=py+PH()*2&&Math.abs(ball.x-paddle.x)<PW()/2+BR()){
   ball.vy=-Math.abs(ball.vy);ball.vx+=((ball.x-paddle.x)/(PW()/2))*W*0.2;
   ball.vx=Math.max(-W*0.6,Math.min(W*0.6,ball.vx));
  }
  if(ball.y>H){lives--;upd();if(lives<=0){die()}else resetBall();}
  // bricks
  for(const b of bricks){if(b.hp<=0)continue;
   if(ball.x>b.x-BR()&&ball.x<b.x+b.w+BR()&&ball.y>b.y-BR()&&ball.y<b.y+b.h+BR()){
    b.hp--;score+=10;upd();
    const cx=b.x+b.w/2,cy=b.y+b.h/2;
    if(Math.abs(ball.x-cx)>Math.abs(ball.y-cy))ball.vx*=-1;else ball.vy*=-1;
    break;}}
  bricks=bricks.filter(b=>b.hp>0);
  if(bricks.length===0){level++;bricks=makeBricks(level);resetBall();}
 }
 draw();
}
function draw(){
 ctx.clearRect(0,0,W,H);
 const g=ctx.createLinearGradient(0,0,0,H);g.addColorStop(0,'${BG}');g.addColorStop(1,'${P}22');
 ctx.fillStyle=g;ctx.fillRect(0,0,W,H);
 for(const b of bricks){ctx.fillStyle=b.color;ctx.shadowColor=b.color;ctx.shadowBlur=b.hp>1?10:4;
  ctx.beginPath();ctx.roundRect?ctx.roundRect(b.x,b.y,b.w,b.h,6*D):ctx.rect(b.x,b.y,b.w,b.h);ctx.fill();ctx.shadowBlur=0;
  if(b.hp>1){ctx.strokeStyle='rgba(255,255,255,.7)';ctx.strokeRect(b.x+2,b.y+2,b.w-4,b.h-4);}}
 // paddle
 ctx.fillStyle='${P}';ctx.shadowColor='${P}';ctx.shadowBlur=14;
 ctx.beginPath();ctx.roundRect?ctx.roundRect(paddle.x-PW()/2,H*0.88,PW(),PH(),PH()):ctx.rect(paddle.x-PW()/2,H*0.88,PW(),PH());ctx.fill();
 // ball
 ctx.fillStyle='${S2}';ctx.shadowColor='${S2}';ctx.shadowBlur=16;
 ctx.beginPath();ctx.arc(ball.x,ball.y,BR(),0,7);ctx.fill();ctx.shadowBlur=0;
}
requestAnimationFrame(loop);
addEventListener('keydown',e=>{if(['arrowleft','arrowright'].includes(e.key.toLowerCase()))e.preventDefault();
 if(e.key==='ArrowLeft')paddle.x=Math.max(PW()/2,paddle.x-W*0.05);
 if(e.key==='ArrowRight')paddle.x=Math.min(W-PW()/2,paddle.x+W*0.05);});
cv.addEventListener('pointermove',e=>{const r=cv.getBoundingClientRect();
 paddle.x=Math.max(PW()/2,Math.min(W-PW()/2,(e.clientX-r.left)*(W/r.width)));});
cv.addEventListener('touchmove',e=>{e.preventDefault();const r=cv.getBoundingClientRect();
 paddle.x=Math.max(PW()/2,Math.min(W-PW()/2,(e.touches[0].clientX-r.left)*(W/r.width)));},{passive:false});
function begin(){score=0;lives=3;level=1;document.getElementById('start').classList.add('hidden');
 document.getElementById('over').classList.add('hidden');reset();alive=true;last=performance.now();}
document.getElementById('go').onclick=begin;
document.getElementById('again').onclick=begin;
score=0;lives=3;level=1;reset();
</script></body></html>`;
};

// ───────────────────────────── PONG ─────────────────────────────

const pongGame = (theme: GameTheme): string => {
  const speed = diffSpeed(theme);
  const P = esc(theme.primary), S2 = esc(theme.secondary), BG = esc(theme.background);
  return `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
<title>${esc(theme.title)}</title><style>${CSS_BASE}
body{background:${BG}}
.btn{background:${S2};color:${BG};box-shadow:0 6px 24px ${S2}55}
</style></head>
<body><div id="wrap">
<canvas id="c"></canvas>
<div class="score" id="score">تو ۰ — ۰ ربات</div>
<div class="best">اولین نفر به ۷ برنده است</div>
<div class="overlay" id="start">
<h1 style="color:${S2}">🏓 ${esc(theme.title)}</h1>
<p class="sub"><b>${esc(theme.heroName)}</b> مقابل ربات! موس/لمس یا کلیدهای W و S</p>
${theme.extraNote ? `<p class="sub" style="opacity:.7">${esc(theme.extraNote)}</p>` : ""}
<button class="btn" id="go">شروع بازی</button>
</div>
<div class="overlay hidden" id="over">
<h1 id="ot" style="color:${S2}">پایان بازی</h1>
<p class="sub" id="os">نتیجه نهایی</p>
<button class="btn" id="again">دوباره</button>
</div>
</div>
<script>
const cv=document.getElementById('c'),ctx=cv.getContext('2d');
let W,H;const D=devicePixelRatio||1;
function resize(){W=cv.width=cv.clientWidth*D;H=cv.height=cv.clientHeight*D;}
addEventListener('resize',resize);resize();
const fa=n=>String(n).replace(/[0-9]/g,d=>'۰۱۲۳۴۵۶۷۸۹'[+d]);
const BASE=${speed};
let p1,p2,ball,s1,s2,alive=false,last=0;
const PW=()=>W*0.016,PH=()=>H*0.2;
function resetBall(dir){ball={x:W/2,y:H/2,vx:dir*W*0.42*BASE/60,vy:(Math.random()-0.5)*H*0.5};}
function reset(){p1=H/2;p2=H/2;s1=0;s2=0;resetBall(Math.random()<.5?1:-1);upd();}
function upd(){document.getElementById('score').textContent='تو '+fa(s1)+' — '+fa(s2)+' ربات';}
function finish(winner){alive=false;
 document.getElementById('ot').textContent=winner?'🏆 بردی!':'🤖 باختی!';
 document.getElementById('os').textContent='نتیجه: '+fa(s1)+' به '+fa(s2);
 document.getElementById('over').classList.remove('hidden');}
function loop(ts){requestAnimationFrame(loop);const dt=Math.min(50,ts-last)/16.67;last=ts;
 if(alive){
  ball.x+=ball.vx*dt;ball.y+=ball.vy*dt;
  if(ball.y<PH()/2||ball.y>H-PH()/2){ball.vy*=-1;ball.y=Math.max(PH()/2,Math.min(H-PH()/2,ball.y))}
  // AI paddle
  const aiSpeed=H*0.30*BASE/60;
  if(p2<ball.y-H*0.02)p2=Math.min(H-PH()/2,p2+aiSpeed*dt);
  else if(p2>ball.y+H*0.02)p2=Math.max(PH()/2,p2-aiSpeed*dt);
  // player paddle collisions
  if(ball.x<PW()*3&&Math.abs(ball.y-p1)<PH()/2&&ball.vx<0){ball.vx=Math.abs(ball.vx)*1.04;ball.vy+=(ball.y-p1)*0.6}
  if(ball.x>W-PW()*3&&Math.abs(ball.y-p2)<PH()/2&&ball.vx>0){ball.vx=-Math.abs(ball.vx)*1.04;ball.vy+=(ball.y-p2)*0.6}
  if(ball.x<-20){s2++;upd();if(s2>=7){finish(false)}else resetBall(1)}
  if(ball.x>W+20){s1++;upd();if(s1>=7){finish(true)}else resetBall(-1)}
  ball.vx=Math.max(-W*0.9,Math.min(W*0.9,ball.vx));
 }
 draw();
}
function draw(){
 ctx.clearRect(0,0,W,H);
 ctx.fillStyle='${BG}';ctx.fillRect(0,0,W,H);
 ctx.strokeStyle='rgba(255,255,255,.15)';ctx.setLineDash([10*D,12*D]);ctx.lineWidth=2;
 ctx.beginPath();ctx.moveTo(W/2,0);ctx.lineTo(W/2,H);ctx.stroke();ctx.setLineDash([]);
 ctx.font=(14*D)+'px Vazirmatn, Tahoma';ctx.fillStyle='rgba(255,255,255,.25)';ctx.textAlign='center';
 ctx.fillText(String(s1),W*0.3,H*0.12);ctx.fillText(String(s2),W*0.7,H*0.12);
 ctx.fillStyle='${S2}';ctx.shadowColor='${S2}';ctx.shadowBlur=12;
 ctx.beginPath();ctx.roundRect?ctx.roundRect(W*0.055,p1-PH()/2,PW(),PH(),6*D):ctx.rect(W*0.055,p1-PH()/2,PW(),PH());ctx.fill();
 ctx.fillStyle='${P}';ctx.shadowColor='${P}';
 ctx.beginPath();ctx.roundRect?ctx.roundRect(W*0.93,p2-PH()/2,PW(),PH(),6*D):ctx.rect(W*0.93,p2-PH()/2,PW(),PH());ctx.fill();
 ctx.fillStyle='#fff';ctx.shadowBlur=16;ctx.shadowColor='#fff';
 ctx.beginPath();ctx.arc(ball.x,ball.y,Math.min(W,H)*0.016,0,7);ctx.fill();ctx.shadowBlur=0;
}
requestAnimationFrame(loop);
addEventListener('keydown',e=>{const k=e.key.toLowerCase();if(['w','s','arrowup','arrowdown'].includes(k))e.preventDefault();
 if(k==='w'||k==='arrowup')p1=Math.max(PH()/2,p1-H*0.045);
 if(k==='s'||k==='arrowdown')p1=Math.min(H-PH()/2,p1+H*0.045);});
cv.addEventListener('pointermove',e=>{const r=cv.getBoundingClientRect();p1=Math.max(PH()/2,Math.min(H-PH()/2,(e.clientY-r.top)*(H/r.height)));});
cv.addEventListener('touchmove',e=>{e.preventDefault();const r=cv.getBoundingClientRect();
 p1=Math.max(PH()/2,Math.min(H-PH()/2,(e.touches[0].clientY-r.top)*(H/r.height)));},{passive:false});
function begin(){document.getElementById('start').classList.add('hidden');document.getElementById('over').classList.add('hidden');reset();alive=true;last=performance.now();}
document.getElementById('go').onclick=begin;
document.getElementById('again').onclick=begin;
reset();
</script></body></html>`;
};

// ───────────────────────────── MEMORY ─────────────────────────────

const memoryGame = (theme: GameTheme): string => {
  const P = esc(theme.primary), S2 = esc(theme.secondary), BG = esc(theme.background);
  return `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
<title>${esc(theme.title)}</title><style>${CSS_BASE}
body{background:${BG}}
.btn{background:${S2};color:${BG};box-shadow:0 6px 24px ${S2}55}
#grid{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;width:min(92vw,440px);margin:0 auto}
.card{aspect-ratio:1;border-radius:14px;display:flex;align-items:center;justify-content:center;font-size:34px;cursor:pointer;
 background:linear-gradient(145deg,${P},${P}66);transition:transform .25s,opacity .3s;transform-style:preserve-3d;box-shadow:0 4px 14px rgba(0,0,0,.35)}
.card:hover{transform:scale(1.05)}
.card.open{background:#fff;transform:rotateY(180deg)}
.card.done{background:#ffffffcc;opacity:.55;cursor:default}
.card span{opacity:0;transition:opacity .2s}
.card.open span,.card.done span{opacity:1}
.hud{display:flex;gap:18px;justify-content:center;font-size:14px;font-weight:700;margin-bottom:14px;color:${S2}}
</style></head>
<body><div id="wrap" style="display:flex;flex-direction:column;justify-content:center">
<div class="hud"><span>⏱ <b id="time">۰</b> ثانیه</span><span>🎯 حرکت‌ها: <b id="moves">۰</b></span></div>
<div id="grid"></div>
<div class="overlay" id="start">
<h1 style="color:${S2}">🧠 ${esc(theme.title)}</h1>
<p class="sub">${esc(theme.heroName)} جفت کارت‌های هم‌شکل را پیدا کن!</p>
${theme.extraNote ? `<p class="sub" style="opacity:.7">${esc(theme.extraNote)}</p>` : ""}
<button class="btn" id="go">شروع بازی</button>
</div>
<div class="overlay hidden" id="over">
<h1 style="color:${S2}">🎉 همه پیدا شد!</h1>
<p class="sub">زمان: <b id="ft">۰</b> ثانیه — حرکت‌ها: <b id="fm">۰</b></p>
<button class="btn" id="again">دوباره</button>
</div>
</div>
<script>
const fa=n=>String(n).replace(/[0-9]/g,d=>'۰۱۲۳۴۵۶۷۸۹'[+d]);
const EMOJIS=['🐱','🌟','🎈','🍇','⚽','🌈','🎧','🚀','🐝','🌻','🍕','🎯'];
let first=null,second=null,lock=false,moves=0,t0=0,timer=null,matched=0;
const grid=document.getElementById('grid');
function build(){
 grid.innerHTML='';first=second=null;lock=false;moves=0;matched=0;
 document.getElementById('moves').textContent=fa(0);
 const pool=[...EMOJIS].sort(()=>Math.random()-0.5).slice(0,8);
 const cards=[...pool,...pool].sort(()=>Math.random()-0.5);
 for(const e of cards){
  const d=document.createElement('div');d.className='card';d.dataset.e=e;
  d.innerHTML='<span>'+e+'</span>';
  d.onclick=()=>pick(d);
  grid.appendChild(d);
 }
}
function pick(card){
 if(lock||card.classList.contains('open')||card.classList.contains('done'))return;
 card.classList.add('open');
 if(!first){first=card;return}
 second=card;lock=true;moves++;
 document.getElementById('moves').textContent=fa(moves);
 if(first.dataset.e===second.dataset.e){
  first.classList.add('done');second.classList.add('done');
  first=null;second=null;lock=false;matched++;
  if(matched===8)finish();
 }else{
  setTimeout(()=>{first.classList.remove('open');second.classList.remove('open');first=null;second=null;lock=false;},700);
 }
}
function finish(){
 clearInterval(timer);
 const sec=Math.round((Date.now()-t0)/1000);
 document.getElementById('ft').textContent=fa(sec);
 document.getElementById('fm').textContent=fa(moves);
 setTimeout(()=>document.getElementById('over').classList.remove('hidden'),400);
}
function begin(){
 document.getElementById('start').classList.add('hidden');document.getElementById('over').classList.add('hidden');
 build();t0=Date.now();
 clearInterval(timer);
 timer=setInterval(()=>{document.getElementById('time').textContent=fa(Math.round((Date.now()-t0)/1000))},500);
}
document.getElementById('go').onclick=begin;
document.getElementById('again').onclick=begin;
build();
</script></body></html>`;
};

// ───────────────────────────── RUNNER ─────────────────────────────

const runnerGame = (theme: GameTheme): string => {
  const speed = diffSpeed(theme);
  const P = esc(theme.primary), S2 = esc(theme.secondary), BG = esc(theme.background);
  return `<!DOCTYPE html>
<html lang="fa" dir="rtl">
<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1,user-scalable=no">
<title>${esc(theme.title)}</title><style>${CSS_BASE}
body{background:${BG}}
.btn{background:${S2};color:${BG};box-shadow:0 6px 24px ${S2}55}
</style></head>
<body><div id="wrap">
<canvas id="c"></canvas>
<div class="score" id="score">۰ متر</div>
<div class="best">رکورد: <span id="best">0</span></div>
<div class="overlay" id="start">
<h1 style="color:${S2}">🏃 ${esc(theme.title)}</h1>
<p class="sub"><b>${esc(theme.heroName)}</b> بدو، بپر و از موانع رد شو!<br>Space یا کلیک برای پریدن</p>
${theme.extraNote ? `<p class="sub" style="opacity:.7">${esc(theme.extraNote)}</p>` : ""}
<button class="btn" id="go">شروع بازی</button>
</div>
<div class="overlay hidden" id="over">
<h1 style="color:${S2}">پایان دویدن!</h1>
<p class="sub">مسافت: <b id="fs">۰</b> متر — رکورد: <b id="fb">0</b></p>
<button class="btn" id="again">دوباره</button>
</div>
</div>
<script>
${STORE_LN}
const cv=document.getElementById('c'),ctx=cv.getContext('2d');
let W,H;const D=devicePixelRatio||1;
function resize(){W=cv.width=cv.clientWidth*D;H=cv.height=cv.clientHeight*D;}
addEventListener('resize',resize);resize();
const fa=n=>String(n).replace(/[0-9]/g,d=>'۰۱۲۳۴۵۶۷۸۹'[+d]);
const BASE=${speed};
let y,vy,obstacles,score,alive=false,last=0,groundY,speedMul=1,runT=0;
const R=Math.min(W,H)*0.045;
document.getElementById('best').textContent=loadBest('gorba-runner-best');
function reset(){y=0;vy=0;obstacles=[];score=0;speedMul=1;groundY=H*0.82;document.getElementById('score').textContent=fa(0)+' متر';}
function jump(){if(!alive)return;if(y>=-1){vy=-H*0.030*BASE;}}
function die(){alive=false;const s=Math.floor(score);const b=loadBest('gorba-runner-best');if(s>b)saveBest('gorba-runner-best',s);
 document.getElementById('fs').textContent=fa(s);
 document.getElementById('fb').textContent=fa(Math.max(b,s));
 document.getElementById('best').textContent=Math.max(b,s);
 document.getElementById('over').classList.remove('hidden');}
function loop(ts){requestAnimationFrame(loop);const dt=Math.min(50,ts-last)/16.67;last=ts;
 if(alive){
  runT+=dt;score+=0.25*dt*BASE;speedMul=1+score/400;
  vy+=H*0.0016*dt;y+=vy*dt;
  if(y>0){y=0;vy=0}
  const spawnEvery=Math.max(45,90-speedMul*8);
  if(runT>spawnEvery){runT=0;
   const w=Math.min(W,H)*(0.06+Math.random()*0.05);
   obstacles.push({x:W+w,w,h:H*0.07*(0.8+Math.random()*0.5),kind:Math.random()<0.75?'block':'bird'});
  }
  for(const o of obstacles){o.x-=W*0.36*speedMul*BASE/60*dt;
   const px=W*0.2,py=groundY-18*D+y;
   if(o.kind==='bird'){o.y=groundY-H*0.16}
   const oy=o.kind==='bird'?o.y:groundY-o.h;
   if(px+R*0.8>o.x&&px-R*0.8<o.x+o.w&&py+R>oy&&py-R<oy+(o.kind==='bird'?H*0.05:o.h))die();
  }
  obstacles=obstacles.filter(o=>o.x>-o.w-10);
  document.getElementById('score').textContent=fa(Math.floor(score))+' متر';
 }
 draw(ts||0);
}
function draw(ts){
 ctx.clearRect(0,0,W,H);
 const g=ctx.createLinearGradient(0,0,0,H);g.addColorStop(0,'${BG}');g.addColorStop(1,'${P}2e');
 ctx.fillStyle=g;ctx.fillRect(0,0,W,H);
 // ground
 ctx.fillStyle='${P}66';ctx.fillRect(0,groundY,W,H-groundY);
 ctx.strokeStyle='${P}';ctx.lineWidth=2;ctx.beginPath();ctx.moveTo(0,groundY);ctx.lineTo(W,groundY);ctx.stroke();
 // obstacles
 for(const o of obstacles){
  if(o.kind==='bird'){ctx.font=(20*D)+'px serif';ctx.fillText('🦅',o.x,o.y+16*D);}
  else{ctx.fillStyle='${S2}';ctx.shadowColor='${S2}';ctx.shadowBlur=10;
   ctx.beginPath();ctx.roundRect?ctx.roundRect(o.x,groundY-o.h,o.w,o.h,6*D):ctx.rect(o.x,groundY-o.h,o.w,o.h);ctx.fill();ctx.shadowBlur=0;}
 }
 // hero (bobbing cat)
 const px=W*0.2,py=groundY-18*D+y;
 const bob=alive?Math.sin(ts/90)*2*D:0;
 ctx.font=(26*D)+'px serif';
 ctx.fillText('🐱',px-14*D,py+bob+8*D);
 ctx.strokeStyle='${S2}';ctx.lineWidth=3*D;
 ctx.beginPath();ctx.arc(px+6*D,py+16*D,R*0.5,Math.PI*0.8,Math.PI*2.2);ctx.stroke();
}
requestAnimationFrame(loop);
addEventListener('keydown',e=>{if(e.key===' '||e.key==='ArrowUp'){e.preventDefault();jump();}});
cv.addEventListener('pointerdown',e=>{e.preventDefault();jump();});
function begin(){document.getElementById('start').classList.add('hidden');document.getElementById('over').classList.add('hidden');reset();alive=true;last=performance.now();}
document.getElementById('go').onclick=begin;
document.getElementById('again').onclick=begin;
reset();
</script></body></html>`;
};

// ───────────────────────────── EXPORTS ─────────────────────────────

export const GAME_TEMPLATES: GameTemplate[] = [
  {
    id: "snake",
    name: "مار گوربا",
    nameEn: "GORBA Snake",
    emoji: "🐍",
    description: "مار کلاسیک با گرافیک مدرن؛ میوه بخور و بزرگ شو — با لمس و کیبورد.",
    controls: "کلیدهای جهت / WASD / کشیدن انگشت — Space برای توقف",
    genre: "پازل",
    html: snakeGame,
  },
  {
    id: "flappy",
    name: "پرنده گوربا",
    nameEn: "GORBA Flappy",
    emoji: "🕊",
    description: "با بال زدن از بین موانع رد شو — یک ضربه اشتباه یعنی پایان!",
    controls: "کلیک / لمس / Space برای بال زدن",
    genre: "مهارتی",
    html: flappyGame,
  },
  {
    id: "breakout",
    name: "آجرشکن",
    nameEn: "GORBA Breakout",
    emoji: "🧱",
    description: "با تخته توپ را هدایت کن و همه آجرها را بشکن؛ مرحله به مرحله سخت‌تر.",
    controls: "موس / لمس / کلیدهای چپ و راست",
    genre: "اکشن",
    html: breakoutGame,
  },
  {
    id: "pong",
    name: "تنیس گوربا",
    nameEn: "GORBA Pong",
    emoji: "🏓",
    description: "دوئل تو و ربات؛ اولین نفری که به ۷ برسد برنده است.",
    controls: "موس / لمس / کلیدهای W و S",
    genre: "ورزشی",
    html: pongGame,
  },
  {
    id: "memory",
    name: "جفت‌یاب حافظه",
    nameEn: "GORBA Memory",
    emoji: "🧠",
    description: "جفت کارت‌های هم‌شکل را با کمترین حرکت و سریع‌ترین زمان پیدا کن.",
    controls: "کلیک / لمس کارت‌ها",
    genre: "حافظه",
    html: memoryGame,
  },
  {
    id: "runner",
    name: "دونده بی‌پایان",
    nameEn: "GORBA Runner",
    emoji: "🏃",
    description: "بدو، بپر، از موانع عبور کن و رکورد مسافت بزن؛ سرعت لحظه به لحظه بیشتر می‌شود.",
    controls: "Space / کلیک / لمس برای پریدن",
    genre: "دویدن",
    html: runnerGame,
  },
];

export function getTemplate(id: string): GameTemplate | undefined {
  return GAME_TEMPLATES.find((t) => t.id === id);
}
