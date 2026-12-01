import { app } from "./firebase.js";
import { setDataEntryMenu } from "./data-entry-menu.js";
import { getAuth, onAuthStateChanged, signOut }
  from "https://www.gstatic.com/firebasejs/12.0.0/firebase-auth.js";
import { getFirestore, doc, getDoc, collection, getDocs }
  from "https://www.gstatic.com/firebasejs/12.0.0/firebase-firestore.js";

const auth = getAuth(app);
const db   = getFirestore(app);

const MONTHS      = ["Jan","Feb","Mar","Apr","May","Jun","Jul","Aug","Sep","Oct","Nov","Dec"];
const MONTHS_FULL = ["January","February","March","April","May","June",
                     "July","August","September","October","November","December"];

let currentYear = new Date().getFullYear();
let charts = {};

// disciplinary chart refs tracked inside charts object

// ════════════════════════════════════════
// COLOR SYSTEM — Muted, sophisticated
// ════════════════════════════════════════
const P = {
  navy:      "#1E3A5F",
  navyFade:  "rgba(30,58,95,0.12)",
  navySoft:  "rgba(30,58,95,0.55)",
  steel:     "#2E5B88",
  steelFade: "rgba(46,91,136,0.12)",
  teal:      "#1B6B6B",
  tealFade:  "rgba(27,107,107,0.15)",
  sage:      "#3A6B4A",
  sageFade:  "rgba(58,107,74,0.15)",
  gold:      "#8B6914",
  goldFade:  "rgba(139,105,20,0.15)",
  rust:      "#8B3A2A",
  rustFade:  "rgba(139,58,42,0.15)",
  slate:     "#64748B",
  slateFade: "rgba(100,116,139,0.12)",
  // Chart specific
  plan:      "rgba(30,58,95,0.13)",
  planBorder:"rgba(30,58,95,0.4)",
  consumed:  "#2E5B88",
  ytdLine:   "#1E3A5F",
  pace:      "rgba(139,105,20,0.18)",
  paceBorder:"#8B6914",
  completed: "#3A6B4A",
  esTeam:    "#1E3A5F",
  erTeam:    "#1B6B6B",
  vGood:     "#2E5B88",
  good:      "#1B6B6B",
  satisf:    "#8B6914",
  bad:       "#8B3A2A",
  vBad:      "#5C1A0F",
  solved:    "#3A6B4A",
  followup:  "#8B6914",
};

// ════════════════════════════════════════
// HELPERS
// ════════════════════════════════════════
const el  = id  => document.getElementById(id);
const set = (id, v) => { const n=el(id); if(n) n.textContent=v; };

function fmt(n) {
  if (n===null||n===undefined||isNaN(n)) return "—";
  return Number.isInteger(n) ? n.toLocaleString()
    : parseFloat(n).toLocaleString(undefined,{minimumFractionDigits:1,maximumFractionDigits:1});
}

function fmtK(n) {
  if (!n && n!==0) return "";
  if (Math.abs(n)>=1000) return (n/1000).toFixed(1)+"k";
  return String(n);
}

Chart.defaults.font.family = "'Inter', system-ui, -apple-system, sans-serif";
Chart.defaults.color       = "#64748b";

// ── Label drawing utilities ───────────────────────────────────────────────────

/**
 * Draw value labels on top of bars.
 * @param {Chart} chart
 * @param {number[]} [dsIndices] — which dataset indices to label (default: all)
 * @param {string}   [color]
 */
function labelBars(chart, dsIndices, color="#334155") {
  const ctx = chart.ctx;
  ctx.save();
  ctx.font         = "600 10.5px Inter,system-ui,sans-serif";
  ctx.textAlign    = "center";
  ctx.textBaseline = "bottom";
  chart.data.datasets.forEach((ds, di) => {
    if (dsIndices && !dsIndices.includes(di)) return;
    chart.getDatasetMeta(di).data.forEach((bar, idx) => {
      const v = ds.data[idx];
      if (!v || v===0) return;
      ctx.fillStyle = color;
      ctx.fillText(fmtK(v), bar.x, bar.y - 4);
    });
  });
  ctx.restore();
}

/**
 * Draw value labels above each point on a specific line dataset.
 */
function labelLine(chart, dsIdx, dataArr, color="#334155") {
  const ctx  = chart.ctx;
  const meta = chart.getDatasetMeta(dsIdx);
  ctx.save();
  ctx.font         = "600 10px Inter,system-ui,sans-serif";
  ctx.textAlign    = "center";
  ctx.textBaseline = "bottom";
  ctx.fillStyle    = color;
  meta.data.forEach((pt, i) => {
    const v = dataArr[i];
    if (!v && v!==0) return;
    ctx.fillText(fmtK(v), pt.x, pt.y - 8);
  });
  ctx.restore();
}

/** Draw % label inside each doughnut slice (skips slices < 5% to avoid clutter). */
const PIE_LABEL_PLUGIN = {
  id: "pieLabels",
  afterDatasetsDraw(chart) {
    const { ctx, data } = chart;
    const total = data.datasets[0].data.reduce((a,b)=>a+b,0);
    if (!total) return;
    ctx.save();
    ctx.font         = "700 11px Inter,system-ui,sans-serif";
    ctx.textAlign    = "center";
    ctx.textBaseline = "middle";
    chart.getDatasetMeta(0).data.forEach((arc, i) => {
      const v = data.datasets[0].data[i];
      if (!v || v/total < 0.05) return;
      const mid    = (arc.startAngle + arc.endAngle) / 2;
      const radius = (arc.innerRadius + arc.outerRadius) / 2;
      ctx.fillStyle = "rgba(255,255,255,0.92)";
      ctx.fillText((v/total*100).toFixed(1)+"%",
        arc.x + Math.cos(mid)*radius,
        arc.y + Math.sin(mid)*radius);
    });
    ctx.restore();
  }
};

// Shared axis configs
const xCfg = (extra={}) => ({ grid:{display:false}, ticks:{font:{size:11}}, ...extra });
const yCfg = (extra={}) => ({
  beginAtZero:true,
  grid:{ color:"rgba(148,163,184,0.15)", drawBorder:false },
  ticks:{ font:{size:11}, callback: v => fmtK(v) },
  ...extra
});

function killCharts() {
  Object.values(charts).forEach(c => { try{c.destroy();}catch(e){} });
  charts = {};
}

// ── "Last updated" line under each section title ──────────────────────────────
function fmtUpdated(v) {
  if (!v) return null;
  const d = v.toDate ? v.toDate() : new Date(v);          // Firestore Timestamp or ISO string
  if (isNaN(d)) return null;
  return d.toLocaleString("en-US", { month:"short", day:"numeric", year:"numeric", hour:"numeric", minute:"2-digit" });
}
function setLastUpdated(section, value) {
  const title = document.querySelector(`[data-section="${section}"] .section-title`);
  if (!title) return;
  let n = title.nextElementSibling;
  if (!n || !n.classList.contains("section-updated")) {
    n = document.createElement("div");
    n.className = "section-updated";
    title.after(n);
  }
  const t = fmtUpdated(value);
  n.textContent = t ? `Last updated: ${t}` : "Last updated: not recorded";
}
function clearLastUpdated() {
  document.querySelectorAll(".section-updated").forEach(n => { n.textContent = ""; });
}

function showLoading(html) {
  const ls=el("loadingState"), mc=el("mainContent");
  if(ls){ls.style.display="block"; ls.innerHTML=html;}
  if(mc) mc.style.display="none";
}
function showContent() {
  const ls=el("loadingState"), mc=el("mainContent"), fb=el("filterBar");
  if(ls) ls.style.display="none";
  if(mc) mc.style.display="block";
  if(fb) fb.style.display="flex";      // the category filter + full screen button appear with the data
  initFilters();
}

// ════════════════════════════════════════
// AUTH
// ════════════════════════════════════════
onAuthStateChanged(auth, async user => {
  if (!user) { window.location.href="login.html"; return; }
  set("topbarEmail", user.email);
  // Data Entry shortcut for Data Entry / Admin users (runs alongside, never delays the dashboard)
  getDoc(doc(db, "users", user.uid))
    .then(s => setDataEntryMenu(s.exists() ? s.data().role : "user"))
    .catch(() => {});
  buildYearPicker();
  loadAll();
});


// ── Section filter ────────────────────────────────────────────────────────────
let filtersBound = false;
function applyFilter(filter) {
  document.querySelectorAll(".filter-pill").forEach(p => {
    const on = p.dataset.filter === filter;
    p.classList.toggle("active", on);
    p.setAttribute("aria-pressed", on ? "true" : "false");
  });
  document.querySelectorAll("[data-section]").forEach(sec => {
    sec.style.display = (filter === "all" || sec.dataset.section === filter) ? "" : "none";
  });
  // charts that were drawn while their section was hidden need a nudge to size themselves
  requestAnimationFrame(() => Object.values(charts).forEach(c => { try { c.resize(); } catch (e) {} }));
}
function initFilters() {
  if (filtersBound) return;                       // safe to call after every (re)load
  const bar = el("filterBar"); if (!bar) return;
  filtersBound = true;
  bar.addEventListener("click", e => {
    const pill = e.target.closest(".filter-pill");
    if (pill) applyFilter(pill.dataset.filter);
  });
}

// ── Full screen ───────────────────────────────────────────────────────────────
// Uses the browser's real full screen where available; on browsers that don't allow it
// (e.g. iPhone Safari) it falls back to a "page only" full screen that hides the top bar.
function initFullscreen() {
  const btn = el("fsBtn"); if (!btn) return;
  const root = document.documentElement;
  const canNative = !!(root.requestFullscreen || root.webkitRequestFullscreen);
  const isNative  = () => !!(document.fullscreenElement || document.webkitFullscreenElement);
  const isOn      = () => document.body.classList.contains("dash-fs");

  function paint(on) {
    document.body.classList.toggle("dash-fs", on);
    btn.textContent = on ? "✕ Exit full screen" : "⛶ Full screen";
    btn.setAttribute("aria-pressed", on ? "true" : "false");
    window.dispatchEvent(new Event("resize"));    // let the charts re-fit the new size
  }
  const enterNative = () => root.requestFullscreen ? root.requestFullscreen() : root.webkitRequestFullscreen();
  const exitNative  = () => document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();

  btn.addEventListener("click", async () => {
    if (isOn()) {
      if (isNative()) { try { await exitNative(); } catch (e) { paint(false); } }
      else paint(false);
    } else if (canNative) {
      try { await enterNative(); } catch (e) { paint(true); }
    } else paint(true);
  });
  // keeps the page in step when the browser itself leaves full screen (e.g. the Esc key)
  const onChange = () => paint(isNative());
  document.addEventListener("fullscreenchange", onChange);
  document.addEventListener("webkitfullscreenchange", onChange);
  // Esc also leaves the "page only" mode
  document.addEventListener("keydown", e => { if (e.key === "Escape" && isOn() && !isNative()) paint(false); });
}
initFullscreen();

function buildYearPicker() {
  const sel=el("yearSelect"); if(!sel) return;
  const base=new Date().getFullYear();
  for(let y=base-2; y<=base+5; y++){
    const o=document.createElement("option");
    o.value=y; o.textContent=y;
    if(y===base) o.selected=true;
    sel.appendChild(o);
  }
  sel.addEventListener("change", ()=>{ currentYear=Number(sel.value); loadAll(); });
}

// ════════════════════════════════════════
// LOAD ALL
// ════════════════════════════════════════
async function loadAll() {
  showLoading(`<div class="icon">📊</div>Loading ${currentYear}…`);
  killCharts();
  clearLastUpdated();
  try {
    const snap = await getDoc(doc(db,"leave_data",String(currentYear)));
    if(!snap.exists()){
      showLoading(`<div class="icon">📭</div>No leave data for ${currentYear}. <a href="leave.html" style="color:#2E5B88;font-weight:600;">Enter data →</a>`);
      return;
    }
    const data   = snap.data();
    // Support both top-level keys (new) and nested months field (old)
    const months = data.months || data;
    const planArr     = MONTHS.map(m=>Number(months[m]?.plan)||0);
    const consumedArr = MONTHS.map(m=>Number(months[m]?.consumed)||0);

    const today=new Date();
    const curMo = currentYear===today.getFullYear() ? today.getMonth() : 11;

    const ytdPlan=[], ytdConsumed=[];
    let cumP=0, cumC=0;
    for(let i=0;i<12;i++){
      cumP+=planArr[i]; cumC+=consumedArr[i];
      ytdPlan.push(cumP);
      ytdConsumed.push(i<=curMo ? cumC : null);
    }

    const totPlan     = planArr.reduce((a,b)=>a+b,0);
    const totConsumed = consumedArr.reduce((a,b)=>a+b,0);
    const totDiff     = totConsumed-totPlan;
    const pct         = totPlan>0 ? totConsumed/totPlan*100 : 0;
    const pctCls      = pct>100?"over":pct<100?"under":"exact";
    const ytdPV       = ytdPlan[curMo]||0;
    const ytdCV       = ytdConsumed[curMo]||0;
    const ytdDiff     = ytdCV-ytdPV;

    showContent();
    await new Promise(r=>setTimeout(r,60));

    // Pct card
    const pctEl=el("pctValue");
    if(pctEl){pctEl.textContent=pct.toFixed(1)+"%"; pctEl.className="pct-value "+pctCls;}
    const barEl=el("pctBar");
    if(barEl){barEl.style.width=Math.min(pct,100)+"%"; barEl.className="pct-bar-fill "+pctCls;}
    set("pctPlan",     fmt(totPlan));
    set("pctConsumed", fmt(totConsumed));
    const dEl=el("pctDiff");
    if(dEl){dEl.textContent=(totDiff>=0?"+":"")+fmt(totDiff); dEl.className="s-val "+(totDiff>0?"pos":totDiff<0?"neg":"");}

    setLastUpdated("leave", data.updatedAt);

    // ② Leave bar
    charts.bar = buildLeaveBar(planArr, consumedArr);

    // ③ YTD line
    set("ytdPlanVal",     fmt(ytdPV));
    set("ytdConsumedVal", fmt(ytdCV));
    const ydEl=el("ytdDiffVal");
    if(ydEl){ydEl.textContent=(ytdDiff>=0?"+":"")+fmt(ytdDiff); ydEl.className="ys-val "+(ytdDiff>0?"pos":ytdDiff<0?"neg":"");}
    charts.ytd = buildYTD(ytdPlan, ytdConsumed);

    await buildYEEP();
    await buildHC();
    await buildFQ();
    await buildWF();
    await buildDisc();
    await buildEQ();
    await buildCVT();
    await buildFH();
    await buildTA();

  } catch(e){
    console.error(e);
    showLoading(`<div class="icon">⚠️</div>Error: ${e.message}`);
  }
}

// ════════════════════════════════════════
// ② LEAVE BAR
// ════════════════════════════════════════
function buildLeaveBar(plan, consumed) {
  const c=el("barChart"); if(!c) return;
  return new Chart(c.getContext("2d"),{
    type:"bar",
    data:{
      labels:MONTHS,
      datasets:[
        {label:"Plan",     data:plan,     backgroundColor:P.plan,    borderColor:P.planBorder, borderWidth:1.5, borderRadius:5, borderSkipped:false},
        {label:"Consumed", data:consumed, backgroundColor:P.consumed,borderWidth:0,            borderRadius:5, borderSkipped:false}
      ]
    },
    options:{
      responsive:true, maintainAspectRatio:false,
      plugins:{
        legend:{position:"top",labels:{usePointStyle:true,pointStyle:"circle",padding:20,font:{size:12}}},
        tooltip:{callbacks:{label:c=>` ${c.dataset.label}: ${fmt(c.raw)}`}}
      },
      scales:{x:xCfg(), y:yCfg()},
      animation:{onComplete(evt){ if(evt.initial) return; labelBars(evt.chart); }}
    }
  });
}

// ════════════════════════════════════════
// ③ YTD LINE
// ════════════════════════════════════════
function buildYTD(ytdPlan, ytdConsumed) {
  const c=el("ytdChart"); if(!c) return;
  const cData=[...ytdConsumed];
  return new Chart(c.getContext("2d"),{
    type:"line",
    data:{
      labels:MONTHS,
      datasets:[
        {label:"YTD Plan",     data:ytdPlan, borderColor:P.slateFade.replace("0.12","0.6"), backgroundColor:"transparent", borderWidth:2, borderDash:[7,4], pointRadius:3, pointBackgroundColor:P.slate, tension:0.35, fill:false},
        {label:"YTD Consumed", data:cData,   borderColor:P.ytdLine, backgroundColor:"rgba(30,58,95,0.07)", borderWidth:2.5, pointRadius:5, pointBackgroundColor:P.ytdLine, tension:0.35, fill:true}
      ]
    },
    options:{
      responsive:true, maintainAspectRatio:false,
      plugins:{
        legend:{position:"top",labels:{usePointStyle:true,pointStyle:"circle",padding:20,font:{size:12}}},
        tooltip:{callbacks:{label:c=>` ${c.dataset.label}: ${fmt(c.raw)}`}}
      },
      scales:{x:xCfg(), y:yCfg()},
      animation:{onComplete(evt){ if(evt.initial) return; labelLine(evt.chart,1,cData); }}
    }
  });
}

// ════════════════════════════════════════
// ⑤ YEEP
// ════════════════════════════════════════
async function buildYEEP() {
  try {
    const snap=await getDoc(doc(db,"yeep_data",String(currentYear)));
    if(!snap.exists()){set("yeepTotal","No data");return;}
    setLastUpdated("yeep", snap.data().updatedAt);
    const teams=snap.data().teams||{};
    const MK=MONTHS.map((_,i)=>`m${i}`);
    const esArr=MK.map(k=>Number(teams.ES?.[k])||0);
    const erArr=MK.map(k=>Number(teams.ER?.[k])||0);
    const totES=esArr.reduce((a,b)=>a+b,0);
    const totER=erArr.reduce((a,b)=>a+b,0);
    const total=totES+totER;

    set("yeepTotal", total.toLocaleString());
    set("yeepES",    totES.toLocaleString());
    set("yeepER",    totER.toLocaleString());

    // Populate stat cards with target vs achievement
    const targets = snap.data().targets || {};
    const tES  = Number(targets.ES)  || 0;
    const tER  = Number(targets.ER)  || 0;
    const tAll = tES + tER;

    // Fill stat card: target, achieved, remaining, mini bar + pct text
    function fillCard(targetElId, remElId, barElId, pctElId, target, achieved, color) {
      const pct = target > 0 ? (achieved / target * 100) : null;
      const rem = target > 0 ? Math.max(0, target - achieved) : null;
      set(targetElId, target > 0 ? target.toLocaleString() : "No target");
      set(remElId,    rem !== null ? rem.toLocaleString() : "—");
      const barEl = el(barElId);
      if(barEl){ barEl.style.width=(pct!==null?Math.min(pct,100).toFixed(1):0)+"%"; barEl.style.background=color; }
      const pctEl = el(pctElId);
      if(pctEl){ pctEl.textContent = pct!==null ? pct.toFixed(1)+"% of target" : "No target set";
                 pctEl.style.color = pct!==null&&pct>=100 ? "#3A6B4A" : color; }
    }

    fillCard("yeepESTargetCard",   "yeepESRemCard",   "yeepESBarCard",   "yeepESPct",      tES,  totES,  "#1E3A5F");
    fillCard("yeepERTargetCard",   "yeepERRemCard",   "yeepERBarCard",   "yeepERPct",      tER,  totER,  "#1B6B6B");
    fillCard("yeepCombTargetCard", "yeepCombRemCard", "yeepCombBarCard", "yeepCombPctCard",tAll, total,  "#1E3A5F");

    const pie=el("yeepPieChart");
    if(pie){
      charts.yeepPie=new Chart(pie.getContext("2d"),{
        type:"doughnut", plugins:[PIE_LABEL_PLUGIN],
        data:{labels:["ES Team","ER Team"],datasets:[{data:[totES,totER],backgroundColor:[P.esTeam,P.erTeam],borderColor:"#fff",borderWidth:3,hoverOffset:8}]},
        options:{responsive:true,maintainAspectRatio:false,cutout:"62%",
          plugins:{legend:{position:"bottom",labels:{usePointStyle:true,pointStyle:"circle",padding:16,font:{size:12}}},
          tooltip:{callbacks:{label:c=>{const p=total>0?(c.raw/total*100).toFixed(1):0;return ` ${c.label}: ${c.raw.toLocaleString()} (${p}%)`;}}}}}
      });
    }
    const bar=el("yeepBarChart");
    if(bar){
      charts.yeepBar=new Chart(bar.getContext("2d"),{
        type:"bar",
        data:{labels:MONTHS,datasets:[
          {label:"ES Team",data:esArr,backgroundColor:P.esTeam,borderRadius:5,borderWidth:0},
          {label:"ER Team",data:erArr,backgroundColor:P.erTeam,borderRadius:5,borderWidth:0}
        ]},
        options:{responsive:true,maintainAspectRatio:false,
          plugins:{legend:{position:"top",labels:{usePointStyle:true,pointStyle:"circle",padding:16,font:{size:12}}},tooltip:{callbacks:{label:c=>` ${c.dataset.label}: ${c.raw.toLocaleString()}`}}},
          scales:{x:xCfg(),y:yCfg()},
          animation:{onComplete(evt){ if(evt.initial) return; labelBars(evt.chart);}}}
      });
    }
  } catch(e){console.error("YEEP:",e);}
}

// ════════════════════════════════════════
// ⑥ HEALTH CHECKUP
// ════════════════════════════════════════
async function buildHC() {
  try {
    const snap=await getDoc(doc(db,"health_data",String(currentYear)));
    if(!snap.exists()){set("hcTarget","No data");return;}
    setLastUpdated("health", snap.data().updatedAt);
    const data=snap.data();
    const months=data.months||data;
    const target=Number(data.target)||0;
    const completed=MONTHS.map(m=>Number(months[m]?.completed)||0);
    const ytd=completed.reduce((a,b)=>a+b,0);
    const pct=target>0?(ytd/target*100).toFixed(1):"—";
    const monthlyPace=target>0 ? parseFloat((target/12).toFixed(1)) : 0;
    const paceArr=MONTHS.map(()=>monthlyPace);

    set("hcTarget",    target>0?target.toLocaleString():"—");
    set("hcCompleted", ytd.toLocaleString());
    const pEl=el("hcPct");
    if(pEl){
      pEl.textContent=pct!=="—"?pct+"%":"—";
      pEl.style.color=pct!=="—"&&Number(pct)>=100?"#3A6B4A":"#8B3A2A";
    }
    set("hcPctSub",pct!=="—"?(Number(pct)>=100?"On track ✓":`${(target-ytd).toLocaleString()} remaining`):"");

    const c=el("hcBarChart"); if(!c) return;
    const compData=[...completed];
    const paceData=[...paceArr];
    charts.hcBar=new Chart(c.getContext("2d"),{
      type:"bar",
      data:{
        labels:MONTHS,
        datasets:[
          {label:"Monthly Pace",  data:paceData, backgroundColor:P.pace,     borderColor:P.paceBorder, borderWidth:2, borderRadius:5, borderSkipped:false},
          {label:"Completed",     data:compData, backgroundColor:P.completed, borderWidth:0,            borderRadius:5, borderSkipped:false}
        ]
      },
      options:{
        responsive:true, maintainAspectRatio:false,
        plugins:{
          legend:{position:"top",labels:{usePointStyle:true,pointStyle:"circle",padding:20,font:{size:12}}},
          tooltip:{callbacks:{label:c=>` ${c.dataset.label}: ${fmt(c.raw)}`}}
        },
        scales:{x:xCfg(), y:yCfg()},
        animation:{
          onComplete(evt){
            if(evt.initial) return;
            labelBars(evt.chart, [0,1]);
          }
        }
      }
    });
  } catch(e){console.error("HC:",e);}
}

// ════════════════════════════════════════
// ⑦ FOOD QUALITY
// ════════════════════════════════════════
async function buildFQ() {
  const FF=["vg","g","s","b","vb"];
  const FL=["Very Good","Good","Satisfactory","Bad","Very Bad"];
  const FC=[P.vGood,P.good,P.satisf,P.bad,P.vBad];
  try {
    const snap=await getDoc(doc(db,"food_data",String(currentYear)));
    if(!snap.exists()){set("fqTotal","No data");return;}
    setLastUpdated("food", snap.data().updatedAt);
    const _fd=snap.data(); const months=_fd.months||_fd;
    const totals={vg:0,g:0,s:0,b:0,vb:0};
    const byMonth={vg:[],g:[],s:[],b:[],vb:[]};
    MONTHS.forEach(m=>{
      FF.forEach(f=>{
        const v=Number(months[m]?.[f])||0;
        totals[f]+=v; byMonth[f].push(v);
      });
    });
    const grand=Object.values(totals).reduce((a,b)=>a+b,0);
    set("fqTotal",    grand.toLocaleString());
    set("fqPositive", (totals.vg+totals.g+totals.s).toLocaleString());   // Very Good + Good + Satisfactory
    set("fqNegative", (totals.b+totals.vb).toLocaleString());
    const fqPct = n => grand > 0 ? `${Number((n / grand * 100).toFixed(1))}% of total surveys` : "";
    set("fqPositivePct", fqPct(totals.vg+totals.g+totals.s));
    set("fqNegativePct", fqPct(totals.b+totals.vb));

    const pie=el("fqPieChart");
    if(pie){
      charts.fqPie=new Chart(pie.getContext("2d"),{
        type:"doughnut", plugins:[PIE_LABEL_PLUGIN],
        data:{labels:FL,datasets:[{data:FF.map(f=>totals[f]),backgroundColor:FC,borderColor:"#fff",borderWidth:3,hoverOffset:8}]},
        options:{responsive:true,maintainAspectRatio:false,cutout:"55%",
          plugins:{legend:{position:"bottom",labels:{usePointStyle:true,pointStyle:"circle",padding:10,font:{size:11}}},
          tooltip:{callbacks:{label:c=>{const p=grand>0?(c.raw/grand*100).toFixed(1):0;return ` ${c.label}: ${c.raw} (${p}%)`;}}}}}
      });
    }
    const bar=el("fqBarChart");
    if(bar){
      charts.fqBar=new Chart(bar.getContext("2d"),{
        type:"bar",
        data:{labels:MONTHS,datasets:FF.map((f,i)=>({label:FL[i],data:byMonth[f],backgroundColor:FC[i],borderWidth:0,borderRadius:0}))},
        options:{responsive:true,maintainAspectRatio:false,
          plugins:{legend:{position:"top",labels:{usePointStyle:true,pointStyle:"circle",padding:10,font:{size:11}}},
          tooltip:{mode:"index",intersect:false}},
          scales:{x:{...xCfg(),stacked:true},y:{...yCfg(),stacked:true}},
          animation:{onComplete(evt){
            if(evt.initial) return;
            labelBars(evt.chart,[FF.length-1]);
          }}}
      });
    }
  } catch(e){console.error("FQ:",e);}
}

// ════════════════════════════════════════
// ⑧ WELFARE
// ════════════════════════════════════════
async function buildWF() {
  try {
    const snap=await getDoc(doc(db,"welfare_data",String(currentYear)));
    if(!snap.exists()){set("wfTotal","No data");return;}
    setLastUpdated("welfare", snap.data().updatedAt);
    const _fd=snap.data(); const months=_fd.months||_fd;
    const totArr=MONTHS.map(m=>Number(months[m]?.total)||0);
    const solArr=MONTHS.map(m=>Number(months[m]?.solved)||0);
    const folArr=MONTHS.map(m=>Number(months[m]?.followup)||0);
    const gTot=totArr.reduce((a,b)=>a+b,0);
    const gSol=solArr.reduce((a,b)=>a+b,0);
    const gFol=folArr.reduce((a,b)=>a+b,0);
    const pct=gTot>0?(gSol/gTot*100).toFixed(1):"—";

    set("wfTotal",    gTot.toLocaleString());
    set("wfSolved",   gSol.toLocaleString());
    set("wfFollowup", gFol.toLocaleString());
    set("wfPct",      pct!=="—"?`${pct}% resolved`:"—");

    const pie=el("wfPieChart");
    if(pie){
      charts.wfPie=new Chart(pie.getContext("2d"),{
        type:"doughnut", plugins:[PIE_LABEL_PLUGIN],
        data:{labels:["Solved","Follow-up"],datasets:[{data:[gSol,gFol],backgroundColor:[P.solved,P.followup],borderColor:"#fff",borderWidth:3,hoverOffset:8}]},
        options:{responsive:true,maintainAspectRatio:false,cutout:"62%",
          plugins:{legend:{position:"bottom",labels:{usePointStyle:true,pointStyle:"circle",padding:20,font:{size:12}}},
          tooltip:{callbacks:{label:c=>{const p=gTot>0?(c.raw/gTot*100).toFixed(1):0;return ` ${c.label}: ${c.raw} (${p}%)`;}}}}}
      });
    }
    const bar=el("wfBarChart");
    if(bar){
      charts.wfBar=new Chart(bar.getContext("2d"),{
        type:"bar",
        data:{labels:MONTHS,datasets:[
          {label:"Total",     data:totArr, backgroundColor:P.slateFade, borderColor:P.slate, borderWidth:1.5, borderRadius:5, borderSkipped:false},
          {label:"Solved",    data:solArr, backgroundColor:P.solved,    borderWidth:0, borderRadius:5, borderSkipped:false},
          {label:"Follow-up", data:folArr, backgroundColor:P.followup,  borderWidth:0, borderRadius:5, borderSkipped:false}
        ]},
        options:{responsive:true,maintainAspectRatio:false,
          plugins:{legend:{position:"top",labels:{usePointStyle:true,pointStyle:"circle",padding:14,font:{size:12}}},tooltip:{callbacks:{label:c=>` ${c.dataset.label}: ${c.raw}`}}},
          scales:{x:xCfg(),y:yCfg()},
          animation:{onComplete(evt){ if(evt.initial) return; labelBars(evt.chart,[0,1,2]);}}}
      });
    }
  } catch(e){console.error("WF:",e);}
}

// ════════════════════════════════════════
// OUTSTANDING DISCIPLINARY
// ════════════════════════════════════════
async function buildDisc() {
  const CATEGORIES = [
    "Negligence of Work","Indecent Behaviour","Disobedience","Damage to Property",
    "Dishonesty","Theft","Verbal Abuse","Mental Abuse","Physical Harassment","Sexual Harassment",
    "Habitual Late Attendance","Continuous Absent","Habitual Absent","Giving False Information",
    "Leaving without Permission","Sleeping while on Duty","Excess Stay",
    "Improper/Non use of PPE","Fake Certification"
  ];
  const COLORS = [
    "#2563EB","#1B6B6B","#3A6B4A","#BA7517","#8B3A2A","#7C3AED",
    "#0891B2","#65A30D","#DC2626","#DB2777","#9333EA","#EA580C",
    "#16A34A","#0D9488","#6D28D9","#B45309","#1D4ED8","#047857","#BE185D"
  ];
  function catKey(cat){ return cat.toLowerCase().replace(/[^a-z0-9]+/g,"_"); }

  try {
    const snap = await getDoc(doc(db,"disciplinary_current","outstanding"));
    if(!snap.exists()){
      set("discCurrentMonth","0");
      set("discCurrentMonthName","No data entered yet");
      const tableEl=el("discCategoryTable");
      if(tableEl) tableEl.innerHTML=`<div style="text-align:center;padding:24px;color:var(--muted);">No data entered yet.</div>`;
      return;
    }
    const data = snap.data();
    const catValues = CATEGORIES.map(cat => Number(data[catKey(cat)])||0);
    const total = catValues.reduce((s,v)=>s+v,0);

    // Stat card — total outstanding + last updated date
    set("discCurrentMonth", total);
    setLastUpdated("disciplinary", data.updatedAt);
    set("discCurrentMonthName", "Total outstanding");

    // Category table
    const tableEl = el("discCategoryTable");
    if(tableEl){
      const rows = CATEGORIES.map((cat,i)=>({label:cat, count:catValues[i], color:COLORS[i]}))
        .filter(r=>r.count>0).sort((a,b)=>b.count-a.count);
      if(!rows.length){
        tableEl.innerHTML=`<div style="text-align:center;padding:24px;color:var(--muted);font-size:0.875rem;">No outstanding cases recorded.</div>`;
      } else {
        const maxCount = rows[0].count;
        tableEl.innerHTML=`<table style="width:100%;border-collapse:collapse;font-size:0.8rem;">
          <thead><tr style="border-bottom:1.5px solid var(--border);">
            <th style="text-align:left;padding:8px 12px;font-size:0.68rem;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.06em;">Category</th>
            <th style="text-align:center;padding:8px;font-size:0.68rem;font-weight:700;color:var(--muted);text-transform:uppercase;">Cases</th>
            <th style="padding:8px 12px;font-size:0.68rem;font-weight:700;color:var(--muted);text-transform:uppercase;">Share</th>
          </tr></thead>
          <tbody>${rows.map(r=>{
            const pct  = total>0?(r.count/total*100).toFixed(1):0;
            const barW = maxCount>0?(r.count/maxCount*100).toFixed(1):0;
            return `<tr style="border-bottom:1px solid #f0f0ee;">
              <td style="padding:8px 12px;">
                <div style="display:flex;align-items:center;gap:8px;">
                  <span style="width:9px;height:9px;border-radius:50%;background:${r.color};flex-shrink:0;display:inline-block;"></span>
                  <span style="font-weight:500;color:var(--text);">${r.label}</span>
                </div>
              </td>
              <td style="padding:8px;text-align:center;font-weight:700;color:var(--text);">${r.count}</td>
              <td style="padding:8px 12px;">
                <div style="display:flex;align-items:center;gap:8px;">
                  <div style="flex:1;height:6px;background:#EDF0F4;border-radius:99px;overflow:hidden;">
                    <div style="height:100%;width:${barW}%;background:${r.color};border-radius:99px;transition:width 600ms;"></div>
                  </div>
                  <span style="font-size:0.7rem;font-weight:600;color:var(--muted);min-width:36px;">${pct}%</span>
                </div>
              </td>
            </tr>`;
          }).join("")}</tbody>
        </table>`;
      }
    }
  } catch(e){ console.error("buildDisc:",e); }
}

// ════════════════════════════════════════
// EQ
// ════════════════════════════════════════
async function buildEQ() {
  try {
    const snap = await getDoc(doc(db,"eq_data",String(currentYear)));
    if(!snap.exists()){
      set("eqPlan","—"); set("eqComplete","—"); set("eqPct","—");
      return;
    }
    const data = snap.data();
    setLastUpdated("eq", data.updatedAt);
    let totPlan=0, totComplete=0;
    const planArr     = MONTHS.map(m=>Number(data[m]?.plan)||0);
    const completeArr = MONTHS.map(m=>Number(data[m]?.complete)||0);
    planArr.forEach(v=>totPlan+=v);
    completeArr.forEach(v=>totComplete+=v);
    const pct = totPlan>0 ? Math.round(totComplete/totPlan*100) : 0;

    set("eqPlan",     totPlan.toLocaleString());
    set("eqComplete", totComplete.toLocaleString());
    set("eqPct",      totPlan>0 ? pct+"%" : "—");

    const barEl = el("eqPctBar");
    if(barEl){ barEl.style.width=Math.min(pct,100)+"%"; barEl.style.background=pct>=100?"#3A6B4A":pct>=70?"#BA7517":"#8B3A2A"; }

    // This month
    const curMo = MONTHS[new Date().getMonth()];
    const thisMoComplete = Number(data[curMo]?.complete)||0;
    const thisMoPlan     = Number(data[curMo]?.plan)||0;
    set("eqThisMonth", thisMoComplete);
    set("eqThisMonthSub", `of ${thisMoPlan} planned this month`);

    // Chart
    const canvas = el("eqChart");
    if(canvas){
      if(charts.eq) charts.eq.destroy();
      charts.eq = new Chart(canvas.getContext("2d"),{
        type:"bar",
        data:{
          labels:MONTHS,
          datasets:[
            { label:"Plan",      data:planArr,     backgroundColor:"rgba(30,58,95,.15)", borderColor:P.navy||"#1E3A5F", borderWidth:2, borderRadius:5, borderSkipped:false },
            { label:"Completed", data:completeArr, backgroundColor:"rgba(27,107,107,.2)", borderColor:"#1B6B6B", borderWidth:2, borderRadius:5, borderSkipped:false }
          ]
        },
        options:{
          responsive:true, maintainAspectRatio:false,
          plugins:{
            legend:{display:true,position:"top",labels:{usePointStyle:true,pointStyle:"circle",padding:16,font:{size:11}}},
            tooltip:{callbacks:{label:c=>` ${c.dataset.label}: ${c.raw}`}}
          },
          scales:{
            x:xCfg(),
            y:yCfg({suggestedMax:Math.max(...planArr,...completeArr)*1.3||10})
          }
        }
      });
    }
  } catch(e){ console.error("buildEQ:",e); }
}

// ── Logout ────────────────────────────────────────────────────────────────────
el("logoutBtn")?.addEventListener("click", async () => {
  await signOut(auth);
  window.location.href = "login.html";
});

// ════════════════════════════════════════
// CORE VALUE TRAINING
// ════════════════════════════════════════
async function buildCVT() {
  try {
    const snap = await getDoc(doc(db, "cvt_data", "current"));
    if (!snap.exists()) {
      set("cvtTotal","—"); set("cvtDone","—"); set("cvtNotDone","—"); set("cvtPct","—");
      return;
    }
    const data   = snap.data();
    setLastUpdated("cvt", data.updatedAt);
    const active = data.Active   || { total:0, done:0 };
    const inact  = data.Inactive || { total:0, done:0 };

    const total   = (Number(active.total)||0) + (Number(inact.total)||0);
    const done    = (Number(active.done)||0)  + (Number(inact.done)||0);
    const notDone = Math.max(0, total - done);
    const pct     = total > 0 ? Math.round(done/total*100) : 0;
    const barColor = pct>=70 ? "#3A6B4A" : pct>=50 ? "#BA7517" : "#8B3A2A";

    set("cvtTotal",   total.toLocaleString());
    set("cvtDone",    done.toLocaleString());
    set("cvtNotDone", notDone.toLocaleString());
    set("cvtPct",     total > 0 ? pct+"%" : "—");
    const pb = el("cvtPctBar");
    if (pb) { pb.style.width = pct+"%"; pb.style.background = barColor; }

    // Breakdown table
    const tableEl = el("cvtTable");
    if (tableEl) {
      const rows = [
        { label:"Active",   t:Number(active.total)||0, d:Number(active.done)||0 },
        { label:"Inactive", t:Number(inact.total)||0,  d:Number(inact.done)||0  },
        { label:"Total",    t:total,                   d:done, isTot:true }
      ].map(r => {
        const nd  = Math.max(0, r.t - r.d);
        const p   = r.t > 0 ? Math.round(r.d/r.t*100) : 0;
        const bc  = p>=70 ? "#3A6B4A" : p>=50 ? "#BA7517" : "#8B3A2A";
        return `<tr style="border-bottom:1px solid #f0f0ee;${r.isTot?"background:#EEF3FA;font-weight:700;":""}">
          <td style="padding:9px 12px;font-weight:${r.isTot?"700":"500"};color:var(--text);">${r.label}</td>
          <td style="padding:9px 8px;text-align:center;font-weight:700;">${r.t.toLocaleString()}</td>
          <td style="padding:9px 8px;text-align:center;font-weight:700;color:#3A6B4A;">${r.d.toLocaleString()}</td>
          <td style="padding:9px 8px;text-align:center;font-weight:700;color:#8B3A2A;">${nd.toLocaleString()}</td>
          <td style="padding:9px 12px;">
            <div style="display:flex;align-items:center;gap:8px;">
              <div style="flex:1;height:6px;background:#EDF0F4;border-radius:99px;overflow:hidden;">
                <div style="height:100%;width:${p}%;background:${bc};border-radius:99px;"></div>
              </div>
              <span style="font-size:0.72rem;font-weight:700;color:${bc};min-width:34px;">${p}%</span>
            </div>
          </td>
        </tr>`;
      }).join("");

      tableEl.innerHTML = `<table style="width:100%;border-collapse:collapse;font-size:0.8rem;">
        <thead><tr style="border-bottom:1.5px solid var(--border);">
          <th style="text-align:left;padding:8px 12px;font-size:0.68rem;font-weight:700;color:var(--muted);text-transform:uppercase;">Job Status</th>
          <th style="text-align:center;padding:8px;font-size:0.68rem;font-weight:700;color:var(--muted);text-transform:uppercase;">Total</th>
          <th style="text-align:center;padding:8px;font-size:0.68rem;font-weight:700;color:#3A6B4A;text-transform:uppercase;">Done</th>
          <th style="text-align:center;padding:8px;font-size:0.68rem;font-weight:700;color:#8B3A2A;text-transform:uppercase;">Not Done</th>
          <th style="padding:8px 12px;font-size:0.68rem;font-weight:700;color:var(--muted);text-transform:uppercase;">Achievement</th>
        </tr></thead>
        <tbody>${rows}</tbody>
      </table>`;
    }

    // Donut chart
    const canvas = el("cvtChart");
    if (canvas) {
      if (charts.cvt) charts.cvt.destroy();
      charts.cvt = new Chart(canvas.getContext("2d"), {
        type: "doughnut",
        data: {
          labels: ["Training Done", "Not Done"],
          datasets: [{
            data: [done, notDone],
            backgroundColor: ["#3A6B4A", "#EDF0F4"],
            borderColor: ["#2D5A3D", "#DDE1E7"],
            borderWidth: 2,
            hoverOffset: 6
          }]
        },
        options: {
          responsive: true, maintainAspectRatio: false, cutout: "65%",
          plugins: {
            legend: { position:"bottom", labels:{ usePointStyle:true, pointStyle:"circle", padding:14, font:{size:11} } },
            tooltip: { callbacks: { label: c => {
              const p = total > 0 ? (c.raw/total*100).toFixed(1) : 0;
              return ` ${c.label}: ${c.raw.toLocaleString()} (${p}%)`;
            }}}
          }
        }
      });
    }
  } catch (e) { console.error("buildCVT:", e); }
}

// ── Talent Acquisition ────────────────────────────────────────────────────────
// Pure summary of requisitions (kept separate so it can be tested on its own).
// Open = no ECM date. Time to fill = ECM date − requisition date, counted in the
// year/month of the ECM date.
function taSummary(reqs, year, today) {
  const pd   = s => new Date(s + "T00:00:00");
  const days = (a, b) => Math.round((b - a) / 86400000);
  const open = [], filled = [];
  const byMonth = Array.from({ length: 12 }, () => ({ sum: 0, count: 0 }));
  reqs.forEach(r => {
    if (!r.reqDate) return;
    if (!r.ecmDate) {
      open.push({
        position: r.position || "—",
        vacancies: Math.max(1, Number(r.vacancies) || 1),
        reqDate: r.reqDate,
        days: Math.max(0, days(pd(r.reqDate), today))
      });
    } else {
      const ecm = pd(r.ecmDate);
      const d = days(pd(r.reqDate), ecm);
      if (d >= 0 && ecm.getFullYear() === year) {
        filled.push(d);
        byMonth[ecm.getMonth()].sum += d;
        byMonth[ecm.getMonth()].count += 1;
      }
    }
  });
  open.sort((a, b) => b.days - a.days);
  return {
    open,
    openVacancies: open.reduce((s, o) => s + o.vacancies, 0),
    filledCount: filled.length,
    avgFill: filled.length ? filled.reduce((s, d) => s + d, 0) / filled.length : null,
    byMonth
  };
}

async function buildTA() {
  const escT = s => String(s ?? "").replace(/[&<>"']/g, ch =>
    ({ "&":"&amp;", "<":"&lt;", ">":"&gt;", '"':"&quot;", "'":"&#39;" }[ch]));
  try {
    // ── Shortage / excess (current vs standard) ──
    const hcSnap = await getDoc(doc(db, "ta_data", "headcount"));
    const hc = hcSnap.exists() ? hcSnap.data() : {};

    function paintGap(valId, labelId, detailId, cur, std) {
      const valEl = el(valId), labelEl = el(labelId), detailEl = el(detailId);
      if (!valEl || !labelEl) return;
      if (!hcSnap.exists() || (!std && !cur)) {
        valEl.textContent = "—"; valEl.style.color = "";
        labelEl.textContent = "No data entered"; labelEl.style.color = "";
        if (detailEl) detailEl.textContent = "";
        return;
      }
      const g = cur - std;
      let color, label;
      if (g < 0)      { color = "#8B3A2A"; label = "Shortage"; }
      else if (g > 0) { color = "#BA7517"; label = "Excess"; }
      else            { color = "#3A6B4A"; label = "At standard"; }
      valEl.textContent = g === 0 ? "0" : Math.abs(g).toLocaleString();
      valEl.style.color = color;
      labelEl.textContent = label; labelEl.style.color = color;
      if (detailEl) {
        const pct = std > 0 ? ` (${Math.round(cur / std * 100)}%)` : "";
        detailEl.textContent = `Current ${cur.toLocaleString()} · Standard ${std.toLocaleString()}${pct}`;
      }
    }
    paintGap("taOpVal", "taOpLabel", "taOpDetail", Number(hc.curOperator) || 0, Number(hc.stdOperator) || 0);
    paintGap("taHpVal", "taHpLabel", "taHpDetail", Number(hc.curHelper)   || 0, Number(hc.stdHelper)   || 0);

    // ── Requisitions ──
    const reqSnap = await getDocs(collection(db, "ta_requisitions"));
    const reqs = reqSnap.docs.map(d => d.data());
    if (hcSnap.exists() || reqs.length) {
      const stamps = [hc.updatedAt, ...reqs.map(r => r.updatedAt || r.createdAt)]
        .map(v => v ? new Date(v).getTime() : NaN).filter(t => !isNaN(t));
      setLastUpdated("ta", stamps.length ? new Date(Math.max(...stamps)).toISOString() : null);
    }
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const s = taSummary(reqs, currentYear, today);

    set("taOpenReqs", s.open.length.toLocaleString());
    set("taOpenSub", s.open.length
      ? `${s.openVacancies.toLocaleString()} vacanc${s.openVacancies === 1 ? "y" : "ies"} awaiting fill`
      : "No open requisitions");
    set("taAvgFill", s.avgFill !== null ? `${Number(s.avgFill.toFixed(1))} days` : "—");
    set("taAvgSub", s.avgFill !== null
      ? `across ${s.filledCount} filled in ${currentYear} (requisition → ECM)`
      : `no requisitions filled in ${currentYear}`);

    // Time-to-fill chart: average days by month the position was filled
    const monthAvg = s.byMonth.map(m => m.count ? Number((m.sum / m.count).toFixed(1)) : null);
    const monthCnt = s.byMonth.map(m => m.count);
    const fillCanvas = el("taFillChart");
    if (fillCanvas) {
      if (charts.taFill) charts.taFill.destroy();
      const top = Math.max(0, ...monthAvg.filter(v => v !== null));
      charts.taFill = new Chart(fillCanvas.getContext("2d"), {
        type: "bar",
        data: {
          labels: MONTHS,
          datasets: [{
            label: "Avg days to fill", data: monthAvg,
            backgroundColor: "rgba(27,107,107,.2)", borderColor: "#1B6B6B",
            borderWidth: 2, borderRadius: 5, borderSkipped: false
          }]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: { callbacks: { label: c => ` ${c.raw} days on average · ${monthCnt[c.dataIndex]} filled` } }
          },
          scales: { x: xCfg(), y: yCfg({ suggestedMax: top * 1.3 || 10 }) }
        }
      });
    }

    const tbl = el("taOpenTable");
    if (tbl) {
      if (!s.open.length) {
        tbl.innerHTML = `<div style="text-align:center;padding:24px;color:var(--muted);font-size:0.875rem;">No open requisitions.</div>`;
      } else {
        const maxD = Math.max(...s.open.map(o => o.days), 1);
        tbl.innerHTML = `<table style="width:100%;border-collapse:collapse;font-size:0.8rem;">
          <thead><tr style="border-bottom:1.5px solid var(--border);">
            <th style="text-align:left;padding:8px 12px;font-size:0.68rem;font-weight:700;color:var(--muted);text-transform:uppercase;letter-spacing:.06em;">Position</th>
            <th style="text-align:center;padding:8px;font-size:0.68rem;font-weight:700;color:var(--muted);text-transform:uppercase;">Vacancies</th>
            <th style="text-align:center;padding:8px;font-size:0.68rem;font-weight:700;color:var(--muted);text-transform:uppercase;">Requisition Date</th>
            <th style="padding:8px 12px;font-size:0.68rem;font-weight:700;color:var(--muted);text-transform:uppercase;">Time Passed</th>
          </tr></thead>
          <tbody>${s.open.map(o => {
            const dt = new Date(o.reqDate + "T00:00:00").toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
            const w = (o.days / maxD * 100).toFixed(1);
            return `<tr style="border-bottom:1px solid #f0f0ee;">
              <td style="padding:8px 12px;font-weight:600;color:var(--text);">${escT(o.position)}</td>
              <td style="padding:8px;text-align:center;font-weight:700;">${o.vacancies}</td>
              <td style="padding:8px;text-align:center;color:var(--muted);">${dt}</td>
              <td style="padding:8px 12px;">
                <div style="display:flex;align-items:center;gap:8px;">
                  <div style="flex:1;height:6px;background:#EDF0F4;border-radius:99px;overflow:hidden;min-width:50px;">
                    <div style="height:100%;width:${w}%;background:#8B3A2A;border-radius:99px;"></div>
                  </div>
                  <span style="font-size:0.72rem;font-weight:700;color:var(--text);min-width:56px;">${o.days} day${o.days === 1 ? "" : "s"}</span>
                </div>
              </td>
            </tr>`;
          }).join("")}</tbody>
        </table>`;
      }
    }
  } catch (e) { console.error("buildTA:", e); }
}

// ── Female Hygiene Training ───────────────────────────────────────────────────
async function buildFH() {
  try {
    const snap = await getDoc(doc(db, "fh_data", String(currentYear)));
    if (!snap.exists()) {
      set("fhPlan", "—"); set("fhComplete", "—"); set("fhPct", "—"); set("fhThisMonth", "—");
      return;
    }
    const data = snap.data();
    setLastUpdated("fh", data.updatedAt);

    const planArr     = MONTHS.map(m => Number(data[m]?.plan) || 0);
    const completeArr = MONTHS.map(m => Number(data[m]?.complete) || 0);
    const totPlan     = planArr.reduce((s, v) => s + v, 0);
    const totComplete = completeArr.reduce((s, v) => s + v, 0);
    const pct = totPlan > 0 ? Math.round(totComplete / totPlan * 100) : 0;
    const barColor = pct >= 100 ? "#3A6B4A" : pct >= 70 ? "#BA7517" : "#8B3A2A";

    set("fhPlan",     totPlan.toLocaleString());
    set("fhComplete", totComplete.toLocaleString());
    set("fhPct",      totPlan > 0 ? pct + "%" : "—");
    const barEl = el("fhPctBar");
    if (barEl) { barEl.style.width = Math.min(pct, 100) + "%"; barEl.style.background = barColor; }

    const mi = new Date().getMonth();
    set("fhThisMonth",    completeArr[mi].toLocaleString());
    set("fhThisMonthSub", `of ${planArr[mi].toLocaleString()} planned in ${MONTHS[mi]}`);

    // Chart 1 — plan vs completed, month by month
    const c1 = el("fhChart");
    if (c1) {
      if (charts.fh) charts.fh.destroy();
      charts.fh = new Chart(c1.getContext("2d"), {
        type: "bar",
        data: {
          labels: MONTHS,
          datasets: [
            { label: "Plan",      data: planArr,     backgroundColor: "rgba(30,58,95,.15)",  borderColor: "#1E3A5F", borderWidth: 2, borderRadius: 5, borderSkipped: false },
            { label: "Completed", data: completeArr, backgroundColor: "rgba(27,107,107,.2)", borderColor: "#1B6B6B", borderWidth: 2, borderRadius: 5, borderSkipped: false }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: {
            legend: { display: true, position: "top", labels: { usePointStyle: true, pointStyle: "circle", padding: 16, font: { size: 11 } } },
            tooltip: { callbacks: { label: c => ` ${c.dataset.label}: ${c.raw}` } }
          },
          scales: { x: xCfg(), y: yCfg({ suggestedMax: Math.max(...planArr, ...completeArr) * 1.3 || 10 }) }
        }
      });
    }

    // Chart 2 — completion rate per month (months with no plan are left blank), with a 100% line
    const rate = MONTHS.map((m, i) => planArr[i] > 0 ? Number((completeArr[i] / planArr[i] * 100).toFixed(1)) : null);
    const c2 = el("fhRateChart");
    if (c2) {
      if (charts.fhRate) charts.fhRate.destroy();
      const top = Math.max(100, ...rate.filter(v => v !== null));
      charts.fhRate = new Chart(c2.getContext("2d"), {
        type: "line",
        data: {
          labels: MONTHS,
          datasets: [
            { label: "Completion %", data: rate, borderColor: "#3A6B4A", backgroundColor: "rgba(58,107,74,.12)", borderWidth: 2.5, pointRadius: 4, pointBackgroundColor: "#3A6B4A", tension: 0.3, fill: true, spanGaps: false },
            { label: "Plan (100%)", data: MONTHS.map(() => 100), borderColor: "#94A3B8", borderWidth: 1.5, borderDash: [6, 4], pointRadius: 0, fill: false }
          ]
        },
        options: {
          responsive: true, maintainAspectRatio: false,
          plugins: {
            legend: { display: true, position: "top", labels: { usePointStyle: true, pointStyle: "circle", padding: 16, font: { size: 11 } } },
            tooltip: { callbacks: { label: c => ` ${c.dataset.label}: ${c.raw}${c.dataset.label === "Completion %" ? "%" : ""}` } }
          },
          scales: { x: xCfg(), y: yCfg({ suggestedMax: top * 1.1, ticks: { font: { size: 11 }, callback: v => v + "%" } }) }
        }
      });
    }
  } catch (e) { console.error("buildFH:", e); }
}
