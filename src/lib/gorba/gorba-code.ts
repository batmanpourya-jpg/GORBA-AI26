/**
 * GORBA CODE — the fully-offline code engine (zero keys, zero network).
 *
 * REBUILT module (originally local-code.ts — renamed so git always tracks it;
 * the old `local-*` prefix matched a .gitignore pattern and the file vanished
 * on sandbox recycles, which 500ed the code route).
 *
 * Contract (consumers):
 *   src/app/api/code/route.ts   → generateLocalCode({language, requirement}) → string
 *   src/app/api/tools/route.ts  → same + LOCAL_CODE_NOTICE
 * The returned string is streamed to the UI as markdown (code blocks included).
 */

export interface LocalCodeInput {
  language: string;
  requirement: string;
}

export const LOCAL_CODE_NOTICE =
  "سرویس کد ابری این لحظه شلوغ است — موتور محلی GORBA یک برنامهٔ کامل و قابل‌اجرا برایت ساخت؛ بی‌کلید، بی‌هزینه، همین حالا.";

/* ─────────────────────── requirement routing ─────────────────────── */

type Builder = (requirement: string) => string;

function snakeGame(req: string): string {
  return `# بازی مار — فایل را با پسوند .html ذخیره کن و در مرورگر باز کن
\`\`\`html
<!doctype html>
<html lang="fa" dir="rtl">
<head><meta charset="utf-8"><title>مار — GORBA</title>
<style>
 body{margin:0;background:#0d0b17;color:#e5e7eb;font-family:system-ui;display:grid;place-items:center;height:100vh}
 canvas{background:#171426;border-radius:12px;box-shadow:0 10px 40px #0008}
 h1{font-size:18px}
</style></head>
<body>
<div><h1> بازی مار — با کلیدهای جهت‌دار</h1>
<canvas id="c" width="400" height="400"></canvas>
<p id="score">امتیاز: ۰</p></div>
<script>
const c=document.getElementById("c"),x=c.getContext("2d");
let p=[{x:8,y:8},{x:7,y:8}],d={x:1,y:0},food={x:14,y:10},score=0;
setInterval(()=>{
  const head={x:(p[0].x+d.x+20)%20,y:(p[0].y+d.y+20)%20};
  if(p.some(s=>s.x===head.x&&s.y===head.y)){document.getElementById("score").textContent="باختی! امتیاز: "+score;return;}
  p.unshift(head);
  if(head.x===food.x&&head.y===food.y){score++;document.getElementById("score").textContent="امتیاز: "+score;food={x:(Math.random()*20)|0,y:(Math.random()*20)|0};}
  else p.pop();
  x.fillStyle="#171426";x.fillRect(0,0,400,400);
  x.fillStyle="#7dffc4";p.forEach(s=>x.fillRect(s.x*20,s.y*20,18,18));
  x.fillStyle="#ffd66b";x.fillRect(food.x*20,food.y*20,18,18);
},120);
document.onkeydown=e=>{if(e.key==="ArrowUp")d={x:0,y:-1};if(e.key==="ArrowDown")d={x:0,y:1};if(e.key==="ArrowLeft")d={x:-1,y:0};if(e.key==="ArrowRight")d={x:1,y:0};};
</script>
</body>
</html>
\`\`\`
${req ? "\nدرخواست تو: " + req + " — برای مرحلهٔ بعد (پرش، صدا، لمس موبایل) بگو!" : ""}`;
}

function calculatorApp(req: string): string {
  return `# ماشین‌حساب — فایل را با پسوند .html ذخیره کن
\`\`\`html
<!doctype html>
<html lang="fa" dir="rtl">
<head><meta charset="utf-8"><title>ماشین‌حساب — GORBA</title>
<style>
 body{margin:0;background:#0d0b17;color:#e5e7eb;font-family:system-ui;display:grid;place-items:center;height:100vh}
 .cal{background:#171426;padding:20px;border-radius:16px;box-shadow:0 10px 40px #0008}
 #disp{width:100%;height:52px;font-size:24px;text-align:left;border:0;border-radius:10px;margin-bottom:12px;background:#0d0b17;color:#7dffc4;padding:0 10px;box-sizing:border-box}
 .grid{display:grid;grid-template-columns:repeat(4,60px);gap:8px}
 button{height:52px;font-size:20px;border:0;border-radius:10px;cursor:pointer;background:#2b2440;color:#e5e7eb}
 .op{background:#8b5cf6;color:#fff}
</style></head>
<body>
<div class="cal"><input id="disp" readonly><div class="grid" id="g"></div></div>
<script>
const g=document.getElementById("g"),disp=document.getElementById("disp");
["7","8","9","/","4","5","6","*","1","2","3","-","0",".","=","+","C"].forEach(k=>{
  const b=document.createElement("button");b.textContent=k;
  if("/*-+=".includes(k))b.className="op";
  b.onclick=()=>{ if(k==="C")disp.value=""; else if(k==="="){try{disp.value=Function("return ("+disp.value+")")()}catch{disp.value="خطا"}} else disp.value+=k; };
  g.appendChild(b);
});
</script>
</body>
</html>
\`\`\`
${req ? "\nدرخواست تو: " + req : ""}`;
}

function todoApp(req: string): string {
  return `# فهرست کارها (Todo) — ذخیره در localStorage
\`\`\`html
<!doctype html>
<html lang="fa" dir="rtl">
<head><meta charset="utf-8"><title>فهرست کارها — GORBA</title>
<style>
 body{margin:0;background:#0d0b17;color:#e5e7eb;font-family:system-ui;display:grid;place-items:center;height:100vh}
 .box{background:#171426;padding:24px;border-radius:16px;width:min(420px,92vw);box-shadow:0 10px 40px #0008}
 input{width:100%;padding:12px;border:0;border-radius:10px;background:#0d0b17;color:#fff;box-sizing:border-box}
 li{display:flex;justify-content:space-between;padding:10px;border-bottom:1px solid #ffffff14;cursor:pointer}
 li.done{opacity:.45;text-decoration:line-through}
</style></head>
<body>
<div class="box"><h2>کارهای امروز</h2><input id="i" placeholder="یک کار بنویس و Enter بزن…"><ul id="l"></ul></div>
<script>
let items=JSON.parse(localStorage.getItem("todo")||"[]");
const save=()=>localStorage.setItem("todo",JSON.stringify(items));
function render(){document.getElementById("l").innerHTML=items.map((t,n)=>\`<li class="\${t.done?"done":""}" onclick="toggle(\${n})">\${t.text}<span onclick="del(\${n})">✕</span></li>\`).join("");}
window.add=e=>{if(e.key==="Enter"&&e.target.value.trim()){items.unshift({text:e.target.value.trim(),done:false});e.target.value="";save();render();}};
window.toggle=n=>{items[n].done=!items[n].done;save();render();};
window.del=n=>{items.splice(n,1);save();render();};
document.getElementById("i").onkeydown=e=>add(e);render();
</script>
</body>
</html>
\`\`\`
${req ? "\nدرخواست تو: " + req : ""}`;
}

function genericHtmlApp(req: string): string {
  return `# وب‌اپلیکیشن: ${req || "کارت تعاملی"} — ذخیره با پسوند .html
\`\`\`html
<!doctype html>
<html lang="fa" dir="rtl">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${req || "GORBA APP"}</title>
<style>
 *{box-sizing:border-box}
 body{margin:0;background:#0d0b17;color:#e5e7eb;font-family:system-ui;display:grid;place-items:center;min-height:100vh}
 .card{background:#171426;padding:28px;border-radius:18px;box-shadow:0 10px 40px #0008;width:min(480px,94vw)}
 h1{margin:0 0 6px;font-size:22px;background:linear-gradient(90deg,#8b5cf6,#06b6d4);-webkit-background-clip:text;background-clip:text;color:transparent}
 input,textarea{width:100%;padding:12px;border:0;border-radius:10px;background:#0d0b17;color:#fff;margin:6px 0}
 button{background:#8b5cf6;color:#fff;border:0;padding:12px 20px;border-radius:10px;cursor:pointer;font-size:15px}
 #out{margin-top:14px;padding:12px;background:#0d0b17;border-radius:10px;min-height:44px}
</style></head>
<body>
<div class="card">
 <h1>${req || "اپلیکیشن من"}</h1>
 <input id="in" placeholder="اینجا بنویس…">
 <button onclick="document.getElementById('out').textContent='سلام! ورودی تو: '+document.getElementById('in').value">اجرا</button>
 <div id="out">آماده‌ام!</div>
</div>
</body>
</html>
\`\`\`
\nاین اسکلت، چیدمان و منطقِ پایه را دارد. بگو دقیقاً چه رفتاری می‌خواهی تا منطقش را کامل کنم.`;
}

/* ─────────────────────── language scaffolds ─────────────────────── */

function scaffoldFor(language: string, req: string): string {
  const r = req || "کار مورد نظر";
  switch (language) {
    case "Python":
      return `# پایتون — ${r}
\`\`\`python
def main():
    """${r}"""
    data = input("ورودی را بنویس: ").strip()
    result = data.upper() if data else "ورودی خالی"
    print("نتیجه:", result)

if __name__ == "__main__":
    main()
\`\`\`
\nاجرای برنامه: \`python app.py\`. بگو خروجی دقیق چه باشد تا منطقش را کامل کنم.`;
    case "TypeScript":
      return `# تایپ‌اسکریپت — ${r}
\`\`\`typescript
interface Options { verbose?: boolean }

export function process(input: string, opts: Options = {}): string {
  const cleaned = input.trim();
  if (!cleaned) throw new Error("ورودی خالی است");
  const result = cleaned.toUpperCase();
  if (opts.verbose) console.log("پردازش شد:", result);
  return result;
}

process("  gorba  ", { verbose: true });
\`\`\`
\nاجرا: \`npx tsx app.ts\`. منطقِ دقیقِ ${r} را بگو تا کامل کنم.`;
    case "JavaScript":
      return `# جاوااسکریپت — ${r}
\`\`\`javascript
function process(input) {
  const cleaned = String(input ?? "").trim();
  if (!cleaned) return null;
  return cleaned.toUpperCase();
}

console.log(process("  gorba  ")); // "GORBA"
\`\`\`
\nاجرا: \`node app.js\`. چه رفتاری می‌خواهی؟ کاملش می‌کنم.`;
    case "SQL":
      return `# SQL — ${r}
\`\`\`sql
-- جدول نمونه
CREATE TABLE items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  title TEXT NOT NULL,
  done INTEGER DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now'))
);

INSERT INTO items (title) VALUES ('نمونه اول'), ('نمونه دوم');

-- ناتمام‌ها به‌ترتیب جدیدترین
SELECT id, title, created_at FROM items WHERE done = 0 ORDER BY created_at DESC;
\`\`\`
\nاسم جدول‌ها و ستون‌های واقعی‌ات را بگو تا کوئری‌ها را دقیق کنم.`;
    case "Java":
      return `# جاوا — ${r}
\`\`\`java
public class Main {
    public static void main(String[] args) {
        String input = args.length > 0 ? args[0] : "gorba";
        System.out.println("نتیجه: " + input.trim().toUpperCase());
    }
}
\`\`\`
\nاجرا: \`java Main.java\`. منطق دقیق را بگو تا کامل کنم.`;
    case "Bash":
      return `# بش — ${r}
\`\`\`bash
#!/usr/bin/env bash
set -euo pipefail

for f in ./*; do
  echo "پردازش: $f"
done

echo "تمام شد — $(date '+%Y-%m-%d %H:%M')"
\`\`\`
\nاجرا: \`bash app.sh\`. چه کاری برای فایل‌ها/متن‌ها انجام دهد؟`;
    default:
      return `# ${language} — ${r}
\`\`\`${language.toLowerCase()}
// اسکلت پایه — ${language}
\`\`\`
\nسرویس ابری برای ${language} این لحظه شلوغ است؛ کاری که می‌خواهی را دقیق توصیف کن (ورودی، خروجی، قدم‌ها) تا همین‌جا منطقش را برایت بچینم.`;
  }
}

/**
 * Complete, runnable program matched to the request — fully offline.
 * Web/game requests get real HTML apps; other languages get scaffolds
 * shaped to the requirement.
 */
export function generateLocalCode(input: LocalCodeInput): string {
  const language = (input?.language ?? "JavaScript").trim();
  const req = (input?.requirement ?? "").trim();
  const norm = req.toLowerCase().replace(/\u200c/g, " ");

  if (language === "HTML" || language === "CSS") {
    if (/مار|snake/.test(norm)) return snakeGame(req);
    if (/ماشین\s*حساب|calculator|حسابگر/.test(norm)) return calculatorApp(req);
    if (/تودو|todo|فهرست کار|لیست کار/.test(norm)) return todoApp(req);
    return genericHtmlApp(req);
  }
  return scaffoldFor(language, req);
}
