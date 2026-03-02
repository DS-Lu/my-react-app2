import { useState, useEffect, useRef, useMemo, useCallback } from "react";
import {
  AreaChart, Area, BarChart, Bar, LineChart, Line,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer,
  ReferenceLine, Cell, ComposedChart
} from "recharts";

/* ══════════════════════════════════════════════════════════════
   THEMES
══════════════════════════════════════════════════════════════ */
const DARK = {
  bg:"#080a0d", bg2:"#0c0e14", bg3:"#0f1117", bg4:"#080a0d",
  border:"#0f1520", border2:"#1a2535",
  text:"#e2e8f0", text2:"#94a3b8", text3:"#64748b", text4:"#3d4a60",
  green:"#52e3a0", red:"#f87171", blue:"#38bdf8",
  gold:"#fbbf24", purple:"#a78bfa", orange:"#fb923c",
  grid:"#0f1117", tooltip:"#0f1117",
  flashUp:"rgba(82,227,160,.22)", flashDown:"rgba(248,113,113,.20)",
  inputBg:"#080a0d", inputBorder:"#1a2535",
  rangeBand:"rgba(56,189,248,",
  isDark: true,
};
const LIGHT = {
  bg:"#f0f3fa", bg2:"#ffffff", bg3:"#f8fafc", bg4:"#f0f3fa",
  border:"#e0e3eb", border2:"#c9ccd7",
  text:"#131722", text2:"#434651", text3:"#787b86", text4:"#9598a1",
  green:"#089981", red:"#e53935", blue:"#1a6bff",
  gold:"#b45309", purple:"#6d28d9", orange:"#c2490e",
  grid:"#e0e3eb", tooltip:"#ffffff",
  flashUp:"rgba(8,153,129,.15)", flashDown:"rgba(229,57,53,.13)",
  inputBg:"#f8fafc", inputBorder:"#c9ccd7",
  rangeBand:"rgba(26,107,255,",
  isDark: false,
};

/* ══════════════════════════════════════════════════════════════
   DEFAULT CONFIG (all editable)
══════════════════════════════════════════════════════════════ */
const DEFAULT_CONFIG = {
  loanAED:      250000,
  investAED:    200000,
  solAllocPct:  80,
  goldAllocPct: 20,
  profitRate:   3.3,
  loanMonths:   48,
  holidayMonths:3,
  avgEntry:     57.5,
  noDeployAbove:80,
  solNow:       85.42,
  goldNow:      5352,
};

/* ══════════════════════════════════════════════════════════════
   DERIVED FINANCIALS FROM CONFIG
══════════════════════════════════════════════════════════════ */
function deriveFinancials(cfg) {
  const AED_USD       = 3.6725;
  const investUSD     = cfg.investAED / AED_USD;
  const solCap        = investUSD * (cfg.solAllocPct / 100);
  const goldCap       = investUSD * (cfg.goldAllocPct / 100);
  const activeMonths  = cfg.loanMonths - cfg.holidayMonths;
  const totalProfit   = cfg.loanAED * (cfg.profitRate / 100) * (cfg.loanMonths / 12);
  const totalRepay    = cfg.loanAED + totalProfit;
  const emiAED        = totalRepay / activeMonths;
  const solQty        = solCap / cfg.avgEntry;
  const goldOz        = goldCap / cfg.goldNow;
  return { AED_USD, investUSD, solCap, goldCap, activeMonths, totalProfit, totalRepay, emiAED, solQty, goldOz };
}

/* ══════════════════════════════════════════════════════════════
   MONTE CARLO — GBM, 12 MONTHS, 600 PATHS
══════════════════════════════════════════════════════════════ */
const MC_PATHS  = 600;
const MC_MONTHS = 12;
const MC_MU     = 0.18;
const MC_SIGMA  = 1.35;
const MC_DT     = 1 / 12;

function boxMuller() {
  let u = 0, v = 0;
  while (!u) u = Math.random();
  while (!v) v = Math.random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function runMC(startPrice) {
  const paths = [];
  for (let p = 0; p < MC_PATHS; p++) {
    let price = startPrice;
    const path = [price];
    for (let m = 0; m < MC_MONTHS; m++) {
      price = Math.max(price * Math.exp((MC_MU - 0.5 * MC_SIGMA ** 2) * MC_DT + MC_SIGMA * Math.sqrt(MC_DT) * boxMuller()), 0.5);
      path.push(price);
    }
    paths.push(path);
  }

  // Build band data — STACKED for Recharts range areas
  const bandData = Array.from({ length: MC_MONTHS + 1 }, (_, i) => {
    const vals = paths.map(p => p[i]).sort((a, b) => a - b);
    const q    = pct => vals[Math.min(Math.floor(pct * vals.length), vals.length - 1)];
    const p5   = q(.05), p15 = q(.15), p25 = q(.25), p50 = q(.5), p75 = q(.75), p85 = q(.85), p95 = q(.95);
    return {
      m: i,
      // stacked: base + delta so Recharts renders bands correctly
      base_outer: p5,
      delta_outer: Math.max(p95 - p5, 0),
      base_inner: p25,
      delta_inner: Math.max(p75 - p25, 0),
      p50,
      // raw for tooltip
      p5, p25, p75, p95,
    };
  });

  const finals = paths.map(p => p[MC_MONTHS]).sort((a, b) => a - b);
  const median = finals[Math.floor(MC_PATHS * 0.5)];
  const mean   = finals.reduce((a, b) => a + b, 0) / MC_PATHS;

  const hist = {};
  finals.forEach(f => { const k = Math.floor(f / 12) * 12; hist[k] = (hist[k] || 0) + 1; });
  const histArr = Object.entries(hist)
    .map(([k, v]) => ({ p: +k, n: v, pct: +(v / MC_PATHS * 100).toFixed(1) }))
    .sort((a, b) => a.p - b.p).filter(d => d.p >= 0 && d.p <= 500);

  return {
    bandData, finals, histArr, median, mean,
    pBuyZone:  finals.filter(f => f >= 55 && f <= 80).length / MC_PATHS * 100,
    pMid:      finals.filter(f => f > 80 && f < 150).length / MC_PATHS * 100,
    pBull:     finals.filter(f => f >= 150).length / MC_PATHS * 100,
    pNear:     finals.filter(f => f >= 40 && f < 55).length / MC_PATHS * 100,
    pDanger:   finals.filter(f => f < 40).length / MC_PATHS * 100,
    pATH:      finals.filter(f => f >= 293).length / MC_PATHS * 100,
  };
}

/* ══════════════════════════════════════════════════════════════
   FORMATTING
══════════════════════════════════════════════════════════════ */
const f0  = n => (+(n||0)).toLocaleString("en-US", { maximumFractionDigits: 0 });
const f2  = n => (+(n||0)).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const fp  = (n, d = 1) => `${n >= 0 ? "+" : ""}${(+(n||0)).toFixed(d)}%`;
const fAED = n => `AED ${f0(n)}`;
const fUSD = n => `$${f0(n)}`;

/* ══════════════════════════════════════════════════════════════
   EXIT / ENTRY DEFAULTS
══════════════════════════════════════════════════════════════ */
const DEFAULT_EXITS = [
  { id:"x1",  price:120, pct:20, label:"T1",  color:"#52e3a0", enabled:true,  note:"First take — EMI buffer" },
  { id:"x2",  price:150, pct:25, label:"T2",  color:"#38bdf8", enabled:true,  note:"Lock in strong profit" },
  { id:"x3",  price:180, pct:25, label:"T3",  color:"#a78bfa", enabled:true,  note:"Loan repayment option" },
  { id:"x4",  price:220, pct:20, label:"T4",  color:"#fb923c", enabled:true,  note:"Deep profit zone" },
  { id:"run", price:null,pct:10, label:"RUN", color:"#fbbf24", enabled:true,  note:"Let it run — cycle peak" },
];
const DEFAULT_ENTRIES = [
  { id:"e1", price:60, pct:15, color:"#52e3a0", enabled:true },
  { id:"e2", price:58, pct:30, color:"#38bdf8", enabled:true },
  { id:"e3", price:57, pct:25, color:"#a78bfa", enabled:true },
  { id:"e4", price:56, pct:20, color:"#fb923c", enabled:true },
  { id:"e5", price:55, pct:10, color:"#f87171", enabled:true },
];

/* ══════════════════════════════════════════════════════════════
   LIVE PRICE + FLASH HOOKS
══════════════════════════════════════════════════════════════ */
function useLivePrice(base, vol = 0.0007) {
  const [p, setP] = useState(base);
  const baseRef = useRef(base);
  useEffect(() => { baseRef.current = base; setP(base); }, [base]);
  useEffect(() => {
    const t = setInterval(() => setP(prev => {
      const next = prev * (1 + vol * (Math.random() * 2 - 1));
      return base >= 1000 ? Math.round(next) : +next.toFixed(2);
    }), 1200 + Math.random() * 600);
    return () => clearInterval(t);
  }, [base, vol]);
  return p;
}

function useFlash(value) {
  const [flash, setFlash] = useState(null);
  const prev = useRef(value);
  useEffect(() => {
    if (value !== prev.current) {
      setFlash(value > prev.current ? "up" : "down");
      const t = setTimeout(() => setFlash(null), 700);
      prev.current = value;
      return () => clearTimeout(t);
    }
  }, [value]);
  return flash;
}

/* ══════════════════════════════════════════════════════════════
   COMPUTE P&L
══════════════════════════════════════════════════════════════ */
function computePnL(exits, entries, fi) {
  const enEnabled = entries.filter(e => e.enabled);
  const enTotal   = enEnabled.reduce((a, e) => a + e.pct, 0) || 100;
  const wavg      = enEnabled.reduce((a, e) => a + e.price * (e.pct / enTotal), 0) || fi.solQty > 0 ? fi.solCap / fi.solQty : 57.5;
  const qty       = fi.solCap / wavg;

  const exEnabled = exits.filter(e => e.enabled);
  const exTotal   = exEnabled.reduce((a, e) => a + e.pct, 0) || 100;
  let solRev = 0;
  exEnabled.forEach(e => {
    solRev += qty * (e.pct / exTotal) * (e.id === "run" ? 300 : e.price);
  });
  const goldRev = fi.goldOz * 7200;
  const totalUSD = solRev + goldRev;
  const netAED   = (totalUSD - fi.investUSD) * fi.AED_USD - fi.totalProfit;
  return { wavg, qty, solRev, goldRev, totalUSD, netAED, roi: (solRev - fi.solCap) / fi.solCap * 100 };
}

/* ══════════════════════════════════════════════════════════════
   TABS
══════════════════════════════════════════════════════════════ */
const TABS = [
  { key:0, label:"POSITION",     icon:"◈" },
  { key:1, label:"MONTE CARLO",  icon:"∿" },
  { key:2, label:"EXIT BUILDER", icon:"⇅" },
  { key:3, label:"STRATEGY",     icon:"◎" },
];

/* ══════════════════════════════════════════════════════════════
   ROOT APP
══════════════════════════════════════════════════════════════ */
export default function App() {
  const [isDark,   setDark]   = useState(true);
  const [tab,      setTab]    = useState(0);
  const [cfg,      setCfg]    = useState(DEFAULT_CONFIG);
  const [showCfg,  setShowCfg]= useState(false);
  const [exits,    setExits]  = useState(DEFAULT_EXITS);
  const [entries,  setEntries]= useState(DEFAULT_ENTRIES);
  const [time,     setTime]   = useState(new Date());
  const [mcKey,    setMcKey]  = useState(0);
  const T = isDark ? DARK : LIGHT;

  const fi   = useMemo(() => deriveFinancials(cfg), [cfg]);
  const mc   = useMemo(() => runMC(cfg.solNow), [cfg.solNow, mcKey]);
  const pnl  = useMemo(() => computePnL(exits, entries, fi), [exits, entries, fi]);

  const solLive = useLivePrice(cfg.solNow, 0.0008);
  const xauLive = useLivePrice(cfg.goldNow, 0.00012);
  const solFlash = useFlash(solLive);
  const xauFlash = useFlash(xauLive);

  useEffect(() => { const t = setInterval(() => setTime(new Date()), 1000); return () => clearInterval(t); }, []);

  const toggleExit   = id => setExits(ex => ex.map(e => e.id === id ? { ...e, enabled: !e.enabled } : e));
  const toggleEntry  = id => setEntries(en => en.map(e => e.id === id ? { ...e, enabled: !e.enabled } : e));
  const setExitPct   = (id, v) => setExits(ex => ex.map(e => e.id === id ? { ...e, pct: Math.max(5, Math.min(80, +v)) } : e));
  const setExitPrice = (id, v) => setExits(ex => ex.map(e => e.id === id ? { ...e, price: Math.max(50, +v) } : e));
  const setEntryPct  = (id, v) => setEntries(en => en.map(e => e.id === id ? { ...e, pct: Math.max(5, Math.min(70, +v)) } : e));
  const updateCfg    = (k, v) => setCfg(c => ({ ...c, [k]: +v || v }));
  const rerunMC      = () => setMcKey(k => k + 1);

  const dropPct = (((cfg.avgEntry - solLive) / solLive) * 100).toFixed(1);

  return (
    <div style={{ background: T.bg, minHeight:"100vh", width:"100%", fontFamily:"'Inter',sans-serif", color: T.text, overflowX:"hidden" }}>
      <style>{`
        @import url('https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@300;400;500;600;700;800&family=Inter:wght@300;400;500;600;700&display=swap');
        *, *::before, *::after { box-sizing:border-box; margin:0; padding:0; }
        html, body, #root { width:100%; }
        ::-webkit-scrollbar { width:3px; height:3px; }
        ::-webkit-scrollbar-thumb { background:${T.border2}; border-radius:2px; }
        input[type=range] { -webkit-appearance:none; height:3px; outline:none; cursor:pointer; border-radius:2px; }
        input[type=range]::-webkit-slider-thumb { -webkit-appearance:none; width:13px; height:13px; border-radius:50%; cursor:pointer; border:2px solid ${T.bg}; }
        input[type=number]::-webkit-inner-spin-button { -webkit-appearance:none; }
        @keyframes flashG { 0%,100%{background:transparent} 20%{background:${T.flashUp}} }
        @keyframes flashR { 0%,100%{background:transparent} 20%{background:${T.flashDown}} }
        @keyframes pulse  { 0%,100%{opacity:1} 50%{opacity:.3} }
        @keyframes fadeUp { from{opacity:0;transform:translateY(8px)} to{opacity:1;transform:none} }
        @keyframes blink  { 0%,49%{opacity:1} 50%,99%{opacity:0} }
        @keyframes slideIn{ from{transform:translateX(100%)} to{transform:translateX(0)} }
        .fup   { animation:flashG .7s ease; border-radius:3px; }
        .fdown { animation:flashR .7s ease; border-radius:3px; }
        .fade  { animation:fadeUp .3s ease; }
        .pulse { animation:pulse 1.8s infinite; }
        .blink { animation:blink 1.4s step-start infinite; }

        /* ── MOBILE RESPONSIVE ── */
        @media(max-width:768px) {
          .grid3 { grid-template-columns:1fr !important; }
          .grid2 { grid-template-columns:1fr !important; }
          .grid-bot { grid-template-columns:1fr !important; }
          .hdr-tickers { display:none !important; }
          .hdr-summary { display:none !important; }
          .tab-label { display:none !important; }
          .tab-icon  { display:block !important; }
          .body-pad  { padding:8px !important; }
          .cfg-drawer { width:100% !important; }
          .mc-stats { grid-template-columns:1fr 1fr !important; }
          .outcome-grid { grid-template-columns:1fr 1fr !important; }
          .scenario-row { flex-wrap:wrap !important; }
          .scenario-btn-m { min-width:calc(50% - 4px) !important; }
          .score-grid { grid-template-columns:1fr 1fr !important; }
        }
        @media(max-width:480px) {
          .outcome-grid { grid-template-columns:1fr !important; }
          .mc-stats { grid-template-columns:1fr 1fr !important; }
          .tab-btn { padding:10px 10px !important; }
        }
      `}</style>

      {/* ── HEADER ── */}
      <header style={{ background:T.bg2, borderBottom:`1px solid ${T.border}`, padding:"8px 16px", display:"flex", alignItems:"center", gap:14, position:"sticky", top:0, zIndex:200, boxShadow:`0 2px 16px ${isDark?"rgba(0,0,0,.6)":"rgba(0,0,0,.08)"}` }}>
        {/* Brand */}
        <div style={{ display:"flex", alignItems:"center", gap:10, flexShrink:0 }}>
          <div style={{ width:34, height:34, borderRadius:8, background:`linear-gradient(145deg,${isDark?"#0d1c2e,#091422":"#1a3a6b,#0f2456"})`, display:"flex", alignItems:"center", justifyContent:"center", border:`1px solid ${isDark?"#1c3050":"#2a4a8b"}`, boxShadow:`0 0 14px ${T.green}25` }}>
            <span style={{ fontFamily:"JetBrains Mono", fontSize:17, fontWeight:900, color:T.green }}>Q</span>
          </div>
          <div>
            <div style={{ fontFamily:"JetBrains Mono", fontSize:13, fontWeight:800, color:T.text, letterSpacing:1 }}>Lu's All-in</div>
            <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, letterSpacing:2, marginTop:1 }}>SOL · GOLD · LEVERAGED DCA</div>
          </div>
        </div>

        {/* Tickers */}
        <div className="hdr-tickers" style={{ display:"flex", alignItems:"center", flex:1, borderLeft:`1px solid ${T.border}`, borderRight:`1px solid ${T.border}` }}>
          <TickerCell symbol="SOL/USD" price={solLive} change={+3.76} flash={solFlash} decimals={2} color={T.green} T={T} />
          <div style={{ width:1, background:T.border, height:30, margin:"0 2px", flexShrink:0 }}/>
          <TickerCell symbol="XAU/USD" price={xauLive} change={+1.82} flash={xauFlash} decimals={0} color={T.gold} T={T} isGold />
          <div style={{ width:1, background:T.border, height:30, margin:"0 2px", flexShrink:0 }}/>
          <div style={{ padding:"0 16px" }}>
            <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4, letterSpacing:1 }}>AED/USD</div>
            <div style={{ fontFamily:"JetBrains Mono", fontSize:14, fontWeight:700, color:T.text3 }}>3.6725</div>
            <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, marginTop:1 }}>PEGGED</div>
          </div>
        </div>

        {/* Summary */}
        <div className="hdr-summary" style={{ display:"flex", gap:18, flexShrink:0 }}>
          <KV label="INVESTED" value={fAED(cfg.investAED)} T={T} />
          <KV label="EST. NET" value={(pnl.netAED >= 0 ? "+" : "") + fAED(pnl.netAED)} color={pnl.netAED >= 0 ? T.green : T.red} T={T} />
          <KV label="SOL ROI" value={fp(pnl.roi)} color={pnl.roi >= 0 ? T.green : T.red} T={T} />
        </div>

        {/* Controls */}
        <div style={{ display:"flex", alignItems:"center", gap:8, flexShrink:0 }}>
          <div style={{ display:"flex", flexDirection:"column", alignItems:"flex-end" }}>
            <div style={{ fontFamily:"JetBrains Mono", fontSize:13, fontWeight:600, color:T.text3, letterSpacing:1 }}>
              {time.toLocaleTimeString("en-US",{hour12:false,hour:"2-digit",minute:"2-digit",second:"2-digit"})}
            </div>
            <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, letterSpacing:.5 }}>DUBAI · UTC+4</div>
          </div>

          {/* Theme toggle */}
          <button onClick={() => setDark(d => !d)} title={isDark ? "Switch to light mode" : "Switch to dark mode"}
            style={{ padding:"6px 10px", background:T.bg3, border:`1px solid ${T.border2}`, borderRadius:6, cursor:"pointer", fontFamily:"JetBrains Mono", fontSize:14, color:T.text2, lineHeight:1, transition:"all .15s" }}>
            {isDark ? "☀" : "◑"}
          </button>

          {/* Settings gear */}
          <button onClick={() => setShowCfg(s => !s)} title="Edit parameters"
            style={{ padding:"6px 10px", background: showCfg ? T.blue+"22" : T.bg3, border:`1px solid ${showCfg ? T.blue : T.border2}`, borderRadius:6, cursor:"pointer", fontFamily:"JetBrains Mono", fontSize:13, color: showCfg ? T.blue : T.text2, lineHeight:1, transition:"all .15s" }}>
            ⚙
          </button>
        </div>
      </header>

      {/* ── ALERT STRIP ── */}
      <div style={{ background: isDark ? "#0a0c10" : "#fffbeb", borderBottom:`1px solid ${isDark?"#0f1520":"#fde68a"}`, padding:"5px 16px", display:"flex", alignItems:"center", gap:8, flexWrap:"wrap" }}>
        <span className="pulse" style={{ width:5, height:5, borderRadius:"50%", background:T.gold, flexShrink:0, display:"block" }}/>
        <span style={{ fontFamily:"JetBrains Mono", fontSize:10, fontWeight:700, color:T.gold, letterSpacing:.5 }}>POSITION STATUS</span>
        <span style={{ fontFamily:"JetBrains Mono", fontSize:10, color:T.text3 }}>·</span>
        <span style={{ fontFamily:"JetBrains Mono", fontSize:10, color:T.text3 }}>
          SOL at{" "}
          <span className={solFlash==="up"?"fup":solFlash==="down"?"fdown":""} style={{ color:T.red, fontWeight:700, padding:"0 2px" }}>${f2(solLive)}</span>
          {" "}— {Math.abs(+dropPct).toFixed(1)}% above target buy zone. Holding {fUSD(fi.solCap)} in USDC yield (≈4.5% APY).
        </span>
        <span style={{ marginLeft:"auto", fontFamily:"JetBrains Mono", fontSize:10, color:T.green, fontWeight:700 }}>✦ GOLD: DEPLOY {fUSD(fi.goldCap)} NOW</span>
      </div>

      {/* ── TABS ── */}
      <nav style={{ background:T.bg2, borderBottom:`1px solid ${T.border}`, padding:"0 16px", display:"flex", alignItems:"stretch" }}>
        {TABS.map(t => (
          <button key={t.key} className="tab-btn" onClick={() => setTab(t.key)}
            style={{ display:"flex", alignItems:"center", gap:6, padding:"11px 16px", background:"transparent", border:"none", borderBottom:`2px solid ${tab===t.key?T.green:"transparent"}`, fontFamily:"JetBrains Mono", fontSize:10, fontWeight:700, color:tab===t.key?T.green:T.text4, cursor:"pointer", letterSpacing:1, position:"relative", marginBottom:"-1px", transition:"color .15s", whiteSpace:"nowrap" }}>
            <span style={{ opacity:.7 }}>{t.icon}</span>
            <span className="tab-label">{t.label}</span>
            <span className="tab-icon" style={{ display:"none" }}>{t.icon}</span>
          </button>
        ))}
        <div style={{ flex:1 }}/>
        <div style={{ display:"flex", alignItems:"center", gap:12, paddingRight:12, fontFamily:"JetBrains Mono", fontSize:9, color:T.text4 }}>
          <span>EMI <span style={{ color:T.red, fontWeight:700 }}>{fAED(fi.emiAED)}</span>/mo</span>
          <span style={{ color:T.border2 }}>·</span>
          <span>LOAN COST <span style={{ color:T.text3, fontWeight:700 }}>{fAED(fi.totalProfit)}</span></span>
        </div>
      </nav>

      {/* ── BODY + CONFIG DRAWER OVERLAY ── */}
      <div style={{ position:"relative", width:"100%" }}>

        {/* Config Drawer */}
        {showCfg && (
          <div style={{ position:"fixed", top:0, right:0, bottom:0, zIndex:300, display:"flex" }}>
            <div onClick={() => setShowCfg(false)} style={{ flex:1, background:"rgba(0,0,0,.45)", cursor:"pointer" }}/>
            <div className="cfg-drawer" style={{ width:340, background:T.bg2, borderLeft:`1px solid ${T.border}`, overflowY:"auto", animation:"slideIn .22s ease", padding:"0 0 40px" }}>
              <div style={{ padding:"16px 20px", borderBottom:`1px solid ${T.border}`, display:"flex", justifyContent:"space-between", alignItems:"center", position:"sticky", top:0, background:T.bg2, zIndex:10 }}>
                <div>
                  <div style={{ fontFamily:"JetBrains Mono", fontSize:11, fontWeight:700, color:T.text, letterSpacing:1 }}>⚙ EDIT PARAMETERS</div>
                  <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4, marginTop:2 }}>All calculations update live</div>
                </div>
                <button onClick={() => setShowCfg(false)} style={{ background:"none", border:"none", color:T.text3, cursor:"pointer", fontSize:18, lineHeight:1 }}>×</button>
              </div>
              <div style={{ padding:"16px 20px" }}>
                {[
                  { section:"LOAN DETAILS" },
                  { key:"loanAED",        label:"Loan Amount",          suffix:"AED",     min:50000,  max:1000000, step:5000 },
                  { key:"investAED",      label:"Amount to Invest",     suffix:"AED",     min:10000,  max:1000000, step:5000 },
                  { key:"profitRate",     label:"Profit Rate (flat)",   suffix:"% p.a.",  min:1,      max:15,      step:.1  },
                  { key:"loanMonths",     label:"Loan Term",            suffix:"months",  min:12,     max:120,     step:1   },
                  { key:"holidayMonths",  label:"Payment Holiday",      suffix:"months",  min:0,      max:6,       step:1   },
                  { section:"SOL STRATEGY" },
                  { key:"solAllocPct",    label:"SOL Allocation",       suffix:"%",       min:10,     max:100,     step:5   },
                  { key:"goldAllocPct",   label:"Gold Allocation",      suffix:"%",       min:0,      max:90,      step:5   },
                  { key:"avgEntry",       label:"Target Avg Entry",     suffix:"USD",     min:10,     max:200,     step:.5  },
                  { key:"noDeployAbove",  label:"No-Deploy Threshold",  suffix:"USD",     min:50,     max:300,     step:1   },
                  { section:"LIVE PRICES (OVERRIDE)" },
                  { key:"solNow",         label:"SOL Current Price",    suffix:"USD",     min:1,      max:1000,    step:.5  },
                  { key:"goldNow",        label:"Gold Current Price",   suffix:"USD/oz",  min:1000,   max:15000,   step:10  },
                ].map((item, i) => {
                  if (item.section) return (
                    <div key={i} style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4, letterSpacing:1.5, marginTop:i===0?0:18, marginBottom:8, paddingBottom:6, borderBottom:`1px solid ${T.border}` }}>
                      {item.section}
                    </div>
                  );
                  return (
                    <div key={item.key} style={{ marginBottom:14 }}>
                      <div style={{ display:"flex", justifyContent:"space-between", marginBottom:5 }}>
                        <label style={{ fontFamily:"JetBrains Mono", fontSize:10, color:T.text3 }}>{item.label}</label>
                        <span style={{ fontFamily:"JetBrains Mono", fontSize:11, fontWeight:700, color:T.blue }}>
                          {f2(cfg[item.key])} {item.suffix}
                        </span>
                      </div>
                      <input type="range" min={item.min} max={item.max} step={item.step} value={cfg[item.key]}
                        onChange={e => updateCfg(item.key, e.target.value)}
                        style={{ width:"100%", background:`linear-gradient(to right, ${T.blue} ${((cfg[item.key]-item.min)/(item.max-item.min))*100}%, ${T.border2} ${((cfg[item.key]-item.min)/(item.max-item.min))*100}%)` }}/>
                      <div style={{ display:"flex", justifyContent:"space-between", marginTop:3, fontFamily:"JetBrains Mono", fontSize:8, color:T.text4 }}>
                        <span>{item.min} {item.suffix}</span><span>{item.max} {item.suffix}</span>
                      </div>
                    </div>
                  );
                })}

                {/* Reset */}
                <button onClick={() => { setCfg(DEFAULT_CONFIG); setShowCfg(false); }}
                  style={{ width:"100%", marginTop:8, padding:"10px", background:T.bg3, border:`1px solid ${T.border2}`, borderRadius:6, fontFamily:"JetBrains Mono", fontSize:10, fontWeight:700, color:T.text3, cursor:"pointer", letterSpacing:.5 }}>
                  RESET TO DEFAULTS
                </button>

                {/* Derived summary */}
                <div style={{ marginTop:16, padding:"12px", background:T.bg3, borderRadius:6, border:`1px solid ${T.border}` }}>
                  <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4, marginBottom:8, letterSpacing:.5 }}>DERIVED VALUES</div>
                  {[
                    { l:"Monthly EMI",       v:fAED(fi.emiAED) },
                    { l:"Total Repayable",   v:fAED(fi.totalRepay) },
                    { l:"Loan Cost (Extra)", v:fAED(fi.totalProfit) },
                    { l:"SOL Capital",       v:fUSD(fi.solCap) },
                    { l:"Gold Capital",      v:fUSD(fi.goldCap) },
                    { l:"SOL Qty (at entry)", v:`${f2(fi.solQty)} SOL` },
                    { l:"Gold Ounces",       v:`${fi.goldOz.toFixed(3)} oz` },
                  ].map(({ l, v }) => (
                    <div key={l} style={{ display:"flex", justifyContent:"space-between", padding:"3px 0", borderBottom:`1px solid ${T.border}` }}>
                      <span style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4 }}>{l}</span>
                      <span style={{ fontFamily:"JetBrains Mono", fontSize:9, fontWeight:700, color:T.text2 }}>{v}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tab content */}
        <div className="body-pad fade" style={{ padding:"12px 16px" }} key={tab}>
          {tab===0 && <PositionTab  solLive={solLive} xauLive={xauLive} solFlash={solFlash} xauFlash={xauFlash} pnl={pnl} mc={mc} fi={fi} cfg={cfg} T={T} />}
          {tab===1 && <MCTab        mc={mc} fi={fi} cfg={cfg} T={T} rerunMC={rerunMC} />}
          {tab===2 && <ExitTab      exits={exits} entries={entries} toggleExit={toggleExit} toggleEntry={toggleEntry} setExitPct={setExitPct} setExitPrice={setExitPrice} setEntryPct={setEntryPct} pnl={pnl} fi={fi} T={T} />}
          {tab===3 && <StrategyTab  mc={mc} pnl={pnl} fi={fi} cfg={cfg} T={T} />}
        </div>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════
   TAB 0 · POSITION
══════════════════════════════════════════════════════════════ */
function PositionTab({ solLive, xauLive, solFlash, xauFlash, pnl, mc, fi, cfg, T }) {
  const spark = useMemo(() => {
    const d = []; let p = solLive * 1.14;
    for (let i = 0; i < 40; i++) { p = p * (1 + (Math.random() - .5) * .022); d.push({ v: +p.toFixed(2) }); }
    d.push({ v: solLive }); return d;
  }, []);

  return (
    <div className="grid3" style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:10 }}>

      <Panel T={T} title="SOL POSITION" accent={T.green} icon="◈">
        <div style={{ marginBottom:10 }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"baseline", marginBottom:6 }}>
            <span className={solFlash==="up"?"fup":solFlash==="down"?"fdown":""} style={{ fontFamily:"JetBrains Mono", fontSize:28, fontWeight:800, color:solFlash==="up"?T.green:solFlash==="down"?T.red:T.text, padding:"0 2px", borderRadius:3, transition:"color .2s" }}>${f2(solLive)}</span>
            <span style={{ fontFamily:"JetBrains Mono", fontSize:11, color:T.green, fontWeight:600 }}>+3.76% 24H</span>
          </div>
          <div style={{ height:42, marginBottom:6 }}>
            <ResponsiveContainer width="100%" height="100%">
              <AreaChart data={spark} margin={{ top:2,right:0,bottom:0,left:0 }}>
                <defs><linearGradient id="sg" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={T.green} stopOpacity={.25}/>
                  <stop offset="100%" stopColor={T.green} stopOpacity={0}/>
                </linearGradient></defs>
                <Area type="monotone" dataKey="v" stroke={T.green} strokeWidth={1.5} fill="url(#sg)" dot={false}/>
              </AreaChart>
            </ResponsiveContainer>
          </div>
        </div>
        <SGrid T={T} items={[
          { l:"ALLOCATION",    v:`${cfg.solAllocPct}% of ${fAED(cfg.investAED)}` },
          { l:"CAPITAL",       v:fUSD(fi.solCap),           c:T.green },
          { l:"TARGET QTY",    v:`${f2(fi.solQty)} SOL`,    c:T.blue },
          { l:"AVG ENTRY",     v:`$${cfg.avgEntry}`,        c:T.purple },
          { l:"DROP NEEDED",   v:fp((cfg.avgEntry-solLive)/solLive*100), c:T.gold },
          { l:"FROM ATH",      v:fp((solLive-293.31)/293.31*100),        c:T.red },
        ]}/>
      </Panel>

      <Panel T={T} title="GOLD POSITION" accent={T.gold} icon="◆">
        <div style={{ marginBottom:10 }}>
          <div style={{ display:"flex", justifyContent:"space-between", alignItems:"baseline", marginBottom:4 }}>
            <span className={xauFlash==="up"?"fup":xauFlash==="down"?"fdown":""} style={{ fontFamily:"JetBrains Mono", fontSize:28, fontWeight:800, color:xauFlash==="up"?T.gold:xauFlash==="down"?T.red:T.text, padding:"0 2px", borderRadius:3, transition:"color .2s" }}>${f0(xauLive)}</span>
            <span style={{ fontFamily:"JetBrains Mono", fontSize:11, color:T.green, fontWeight:600 }}>+1.82% 24H</span>
          </div>
          <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4, marginBottom:5 }}>Gold +87% YTD — 7 consecutive monthly gains</div>
          <div style={{ background:T.bg4, borderRadius:3, height:4, overflow:"hidden", marginBottom:3 }}>
            <div style={{ width:"87%", height:"100%", background:`linear-gradient(90deg,${T.gold}80,${T.gold})`, borderRadius:3 }}/>
          </div>
          <div style={{ display:"flex", justifyContent:"space-between", fontFamily:"JetBrains Mono", fontSize:8, color:T.text4 }}>
            <span>Jan 2025 · $2,660</span><span style={{ color:T.gold, fontWeight:700 }}>+87% YTD</span>
          </div>
        </div>
        <SGrid T={T} items={[
          { l:"ALLOCATION",   v:`${cfg.goldAllocPct}% of ${fAED(cfg.investAED)}` },
          { l:"CAPITAL",      v:fUSD(fi.goldCap),          c:T.gold },
          { l:"OUNCES",       v:`${fi.goldOz.toFixed(3)} oz`, c:T.blue },
          { l:"ENTRY PRICE",  v:`$${f0(cfg.goldNow)}/oz` },
          { l:"ACTION",       v:"DEPLOY NOW",              c:T.green, blink:true },
          { l:"TARGET",       v:"$6,500–7,500/oz",         c:T.gold },
        ]}/>
      </Panel>

      <Panel T={T} title="LOAN · EIB MURABAHA" accent={T.purple} icon="◉">
        <SGrid T={T} items={[
          { l:"LOAN PRINCIPAL", v:fAED(cfg.loanAED),       c:T.text },
          { l:"INVESTING",      v:fAED(cfg.investAED),     c:T.green },
          { l:"PROFIT RATE",    v:`${cfg.profitRate}% flat` },
          { l:"LOAN COST",      v:fAED(fi.totalProfit),    c:T.red },
          { l:"TOTAL REPAY",    v:fAED(fi.totalRepay),     c:T.red },
          { l:"MONTHLY EMI",    v:fAED(fi.emiAED),         c:T.gold },
          { l:"HOLIDAY",        v:`First ${cfg.holidayMonths} months`, c:T.green },
          { l:"FIRST PAYMENT",  v:`Month ${cfg.holidayMonths+1}` },
        ]}/>
        <div style={{ marginTop:10, padding:"8px 10px", background:T.bg4, borderRadius:5, border:`1px solid ${T.border}` }}>
          <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, marginBottom:5, letterSpacing:.5 }}>TIMELINE · {cfg.loanMonths} MONTHS</div>
          <div style={{ display:"flex", gap:1.5, height:10 }}>
            {Array.from({ length: cfg.loanMonths }, (_, i) => (
              <div key={i} style={{ flex:1, borderRadius:1, background: i < cfg.holidayMonths ? T.gold+"50" : T.border2 }}/>
            ))}
          </div>
          <div style={{ display:"flex", justifyContent:"space-between", marginTop:4, fontFamily:"JetBrains Mono", fontSize:7, color:T.text4 }}>
            <span style={{ color:T.gold }}>M1–M{cfg.holidayMonths}: No payment</span>
            <span>M{cfg.holidayMonths+1}–M{cfg.loanMonths}: {fAED(fi.emiAED)}/mo</span>
          </div>
        </div>
      </Panel>

      {/* Bottom row */}
      <div className="grid-bot" style={{ gridColumn:"1/-1", display:"grid", gridTemplateColumns:"1.8fr 1fr 1fr", gap:10 }}>
        <Panel T={T} title="PRICE SIMULATION PREVIEW · 12 MONTHS" accent={T.blue} icon="∿">
          <MCMini mc={mc} fi={fi} cfg={cfg} T={T}/>
          <div style={{ marginTop:8, fontFamily:"JetBrains Mono", fontSize:9, color:T.text4, lineHeight:1.7 }}>
            Blue band = 70% of simulated outcomes. Green line = your target buy price (${cfg.avgEntry}). Yellow line = no-buy threshold (${ cfg.noDeployAbove}).
          </div>
        </Panel>

        <Panel T={T} title="DCA BUY PLAN" accent={T.green} icon="▼">
          <div style={{ fontFamily:"JetBrains Mono", fontSize:10, color:T.green, fontWeight:700, marginBottom:8 }}>
            Target avg buy: <span style={{ fontSize:15 }}>${cfg.avgEntry}</span>
          </div>
          {DEFAULT_ENTRIES.map((e, i) => (
            <div key={e.id} style={{ display:"flex", justifyContent:"space-between", padding:"5px 0", borderBottom:`1px solid ${T.border}` }}>
              <div style={{ display:"flex", alignItems:"center", gap:6 }}>
                <span style={{ fontSize:10, fontFamily:"JetBrains Mono", color:e.color, fontWeight:700, minWidth:20 }}>#{i+1}</span>
                <span style={{ fontSize:12, fontFamily:"JetBrains Mono", fontWeight:700, color:T.text }}>Buy at ${e.price}</span>
              </div>
              <div style={{ textAlign:"right" }}>
                <div style={{ fontSize:10, fontFamily:"JetBrains Mono", color:T.text3 }}>{e.pct}%</div>
                <div style={{ fontSize:9, fontFamily:"JetBrains Mono", color:T.text4 }}>{fUSD(fi.solCap*e.pct/100)}</div>
              </div>
            </div>
          ))}
        </Panel>

        <Panel T={T} title="EST. RETURNS — BASE CASE" accent={T.green} icon="Σ">
          {[
            { l:"SOL proceeds",  v:fUSD(pnl.solRev),        c:T.green,  note:"From selling all SOL" },
            { l:"Gold value",    v:fUSD(pnl.goldRev),        c:T.gold,   note:"At ~$7,200/oz exit" },
            { l:"Total value",   v:fUSD(pnl.totalUSD),       c:T.blue,   note:"Portfolio combined" },
            { l:"Loan cost",     v:`-${fAED(fi.totalProfit)}`,c:T.red,   note:"Extra owed to bank" },
            { l:"NET PROFIT",    v:(pnl.netAED>=0?"+":"")+fAED(pnl.netAED), c:pnl.netAED>=0?T.green:T.red, big:true },
          ].map(({ l, v, c, note, big }) => (
            <div key={l} style={{ padding:"5px 0", borderBottom:`1px solid ${T.border}` }}>
              <div style={{ display:"flex", justifyContent:"space-between" }}>
                <span style={{ fontFamily:"JetBrains Mono", fontSize:10, color:T.text3 }}>{l}</span>
                <span style={{ fontFamily:"JetBrains Mono", fontSize:big?15:11, fontWeight:big?800:500, color:c }}>{v}</span>
              </div>
              {note && <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, marginTop:1 }}>{note}</div>}
            </div>
          ))}
        </Panel>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════
   TAB 1 · MONTE CARLO
══════════════════════════════════════════════════════════════ */
function MCTab({ mc, fi, cfg, T, rerunMC }) {
  const [running, setRunning] = useState(false);
  const handleRerun = () => { setRunning(true); setTimeout(() => { rerunMC(); setRunning(false); }, 600); };

  const { bandData, histArr, finals, median, mean, pBuyZone, pMid, pBull, pNear, pDanger } = mc;

  const outcomes = [
    { emoji:"🎯", title:"SOL drops to your buy zone", sub:"Price reaches $55–80 → you start buying", pct:pBuyZone, c:T.green,
      meaning:`${Math.round(pBuyZone)} out of 100 simulations show SOL reaching your buy zone ($55–$80) within 12 months. This is when your DCA plan kicks in.` },
    { emoji:"🚀", title:"Strong recovery — profitable", sub:"Price reaches $150+", pct:pBull, c:T.blue,
      meaning:`${Math.round(pBull)} out of 100 simulations reach $150 or higher — more than doubling your $${cfg.avgEntry} entry price. Your base‑case exit strategy works here.` },
    { emoji:"📊", title:"Stuck in the middle", sub:"Price stays $80–$150 → no entry possible", pct:pMid, c:T.gold,
      meaning:`${Math.round(pMid)} out of 100 simulations show SOL above $80 but below $150. You never get to buy at your target, and capital earns USDC yield instead.` },
    { emoji:"⚠️", title:"Overshoots — below $55", sub:"Price falls below your target zone", pct:pNear, c:T.orange,
      meaning:`${Math.round(pNear)} out of 100 simulations show SOL overshooting below $55. You could still buy at an even lower price, but it signals a deeper market problem.` },
    { emoji:"🔴", title:"Major crash", sub:"SOL falls below $40", pct:pDanger, c:T.red,
      meaning:`${Math.round(pDanger)} out of 100 simulations show SOL below $40. Pause all buying if this happens. Your loan payments continue regardless.` },
  ];

  // Custom tooltip for band chart
  const BandTooltip = ({ active, payload, label }) => {
    if (!active || !payload?.length) return null;
    const d = bandData[label];
    if (!d) return null;
    return (
      <div style={{ background:T.tooltip, border:`1px solid ${T.border2}`, borderRadius:6, padding:"8px 12px", boxShadow:"0 4px 20px rgba(0,0,0,.3)" }}>
        <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4, marginBottom:5 }}>
          {label === 0 ? "Current price" : `Month ${label} from now`}
        </div>
        <div style={{ fontFamily:"JetBrains Mono", fontSize:13, fontWeight:700, color:T.blue }}>Median: ${f0(d.p50)}</div>
        <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4, marginTop:3 }}>70% range: ${f0(d.p25)} – ${f0(d.p75)}</div>
        <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4 }}>90% range: ${f0(d.p5)} – ${f0(d.p95)}</div>
      </div>
    );
  };

  return (
    <div className="grid2" style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10 }}>

      {/* Band chart — full width */}
      <div style={{ gridColumn:"1/-1" }}>
        <Panel T={T} title={`SOL PRICE SIMULATION — NEXT ${MC_MONTHS} MONTHS · ${MC_PATHS} PATHS`} accent={T.blue} icon="∿"
          action={<button onClick={handleRerun} disabled={running} style={{ padding:"5px 14px", background:T.bg3, border:`1px solid ${T.border2}`, borderRadius:5, fontFamily:"JetBrains Mono", fontSize:9, fontWeight:700, color:T.blue, cursor:"pointer", letterSpacing:1 }}>{running?"RUNNING…":"↻ NEW SIMULATION"}</button>}>
          <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text3, marginBottom:12, lineHeight:1.7 }}>
            Every line = one possible future for SOL, simulated using the same model used by professional options traders.
            <span style={{ color:T.blue, fontWeight:700 }}> Blue band</span> = where 70% of outcomes land.
            <span style={{ color:T.green, fontWeight:700 }}> Green line</span> = your ${cfg.avgEntry} buy target.
            <span style={{ color:T.gold, fontWeight:700 }}> Yellow line</span> = ${cfg.noDeployAbove} no-buy threshold.
          </div>

          {/* Stats row */}
          <div className="mc-stats" style={{ display:"grid", gridTemplateColumns:"repeat(5,1fr)", gap:8, marginBottom:14 }}>
            <MCCard T={T} label="Most likely price at month 12" value={`$${f0(median)}`} color={T.blue} note="Median of all simulations"/>
            <MCCard T={T} label="Average across all paths" value={`$${f0(mean)}`} color={T.purple} note="Mean of 600 paths"/>
            <MCCard T={T} label="Reaches buy zone" value={`${Math.round(pBuyZone)} / 100`} color={T.green} note="SOL hits $55–80"/>
            <MCCard T={T} label="Strong recovery" value={`${Math.round(pBull)} / 100`} color={T.gold} note="SOL reaches $150+"/>
            <MCCard T={T} label="Crash risk" value={`${Math.round(pDanger)} / 100`} color={T.red} note="SOL falls below $40"/>
          </div>

          {/* Band chart using stacked Areas — NO inline data props */}
          <div style={{ height:280 }}>
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={bandData} margin={{ top:5, right:80, bottom:0, left:0 }}>
                <CartesianGrid strokeDasharray="2 5" stroke={T.grid} vertical={false}/>
                <XAxis dataKey="m" type="number" domain={[0, MC_MONTHS]}
                  ticks={[0,1,2,3,4,5,6,7,8,9,10,11,12]}
                  tick={{ fill:T.text4, fontSize:9, fontFamily:"JetBrains Mono" }}
                  tickFormatter={v => v === 0 ? "Now" : `M${v}`}/>
                <YAxis tick={{ fill:T.text4, fontSize:9, fontFamily:"JetBrains Mono" }} tickFormatter={v=>`$${f0(v)}`} width={54}/>
                <Tooltip content={<BandTooltip/>}/>
                <ReferenceLine y={cfg.avgEntry} stroke={T.green} strokeDasharray="6 4" strokeWidth={1.5}
                  label={{ value:`Buy target $${cfg.avgEntry}`, fill:T.green, fontSize:9, fontFamily:"JetBrains Mono", position:"insideRight", offset:5 }}/>
                <ReferenceLine y={cfg.noDeployAbove} stroke={T.gold} strokeDasharray="6 4" strokeWidth={1.5}
                  label={{ value:`No-buy $${cfg.noDeployAbove}`, fill:T.gold, fontSize:9, fontFamily:"JetBrains Mono", position:"insideRight", offset:5 }}/>
                <ReferenceLine y={150} stroke={T.blue} strokeDasharray="3 6" strokeWidth={1}
                  label={{ value:"$150 target", fill:T.blue, fontSize:9, fontFamily:"JetBrains Mono", position:"insideRight", offset:5 }}/>

                {/* Outer band: transparent base + colored delta */}
                <Area type="monotone" dataKey="base_outer" stackId="outer" stroke="none" fill="transparent" legendType="none" isAnimationActive={false}/>
                <Area type="monotone" dataKey="delta_outer" stackId="outer" stroke="none" fill={T.rangeBand+".07)"} legendType="none" isAnimationActive={false}/>

                {/* Inner band: transparent base + colored delta */}
                <Area type="monotone" dataKey="base_inner" stackId="inner" stroke="none" fill="transparent" legendType="none" isAnimationActive={false}/>
                <Area type="monotone" dataKey="delta_inner" stackId="inner" stroke="none" fill={T.rangeBand+".18)"} legendType="none" isAnimationActive={false}/>

                {/* Median line */}
                <Line type="monotone" dataKey="p50" stroke={T.blue} strokeWidth={2.5} dot={false} isAnimationActive={false}/>
              </ComposedChart>
            </ResponsiveContainer>
          </div>

          <div style={{ display:"flex", gap:16, marginTop:8, flexWrap:"wrap" }}>
            {[
              [T.rangeBand+".08)","90% confidence band"],
              [T.rangeBand+".20)","70% confidence band"],
              [T.blue,"Median path","line"],
              [T.green,"Buy target","dashed"],
              [T.gold,"No-buy threshold","dashed"],
            ].map(([c,l,type]) => (
              <div key={l} style={{ display:"flex", alignItems:"center", gap:5, fontSize:9, color:T.text4, fontFamily:"JetBrains Mono" }}>
                {type==="line"
                  ? <div style={{ width:18,height:2,background:c,borderRadius:1 }}/>
                  : type==="dashed"
                  ? <div style={{ width:18,height:0,borderTop:`2px dashed ${c}` }}/>
                  : <div style={{ width:18,height:8,background:c,borderRadius:2 }}/>}
                {l}
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {/* Outcome cards */}
      <div style={{ gridColumn:"1/-1" }}>
        <Panel T={T} title="WHAT DO THESE SIMULATIONS MEAN FOR YOU?" accent={T.green} icon="?">
          <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text3, marginBottom:12, lineHeight:1.7 }}>
            Based on {MC_PATHS} simulated price paths, here is what each possible outcome means in plain English:
          </div>
          <div className="outcome-grid" style={{ display:"grid", gridTemplateColumns:"repeat(5,1fr)", gap:10 }}>
            {outcomes.map(o => (
              <div key={o.title} style={{ padding:"14px", borderRadius:7, background:T.bg4, border:`1px solid ${o.c}22`, borderTop:`3px solid ${o.c}` }}>
                <div style={{ fontSize:22, marginBottom:6 }}>{o.emoji}</div>
                <div style={{ fontFamily:"JetBrains Mono", fontSize:11, fontWeight:700, color:T.text, marginBottom:3, lineHeight:1.4 }}>{o.title}</div>
                <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:o.c, marginBottom:8, fontWeight:700 }}>{o.sub}</div>
                <div style={{ fontFamily:"JetBrains Mono", fontSize:24, fontWeight:900, color:o.c, marginBottom:6 }}>
                  {Math.round(o.pct)}<span style={{ fontSize:12 }}> / 100</span>
                </div>
                <div style={{ background:T.border, borderRadius:3, height:4, overflow:"hidden", marginBottom:8 }}>
                  <div style={{ width:`${Math.min(o.pct,100)}%`, height:"100%", background:o.c, borderRadius:3, transition:"width .8s ease" }}/>
                </div>
                <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4, lineHeight:1.6 }}>{o.meaning}</div>
              </div>
            ))}
          </div>
        </Panel>
      </div>

      {/* Histogram */}
      <Panel T={T} title="DISTRIBUTION OF PRICES AT MONTH 12" accent={T.purple} icon="∥">
        <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text3, marginBottom:8, lineHeight:1.5 }}>
          Taller bars = more simulations ended at that price. Green zone = your buy range. Blue = strong profit zone.
        </div>
        <div style={{ height:200 }}>
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={histArr} margin={{ top:5,right:10,bottom:0,left:-20 }}>
              <CartesianGrid strokeDasharray="2 5" stroke={T.grid} vertical={false}/>
              <XAxis dataKey="p" tick={{ fill:T.text4,fontSize:8,fontFamily:"JetBrains Mono" }} tickFormatter={v=>`$${v}`} interval={3}/>
              <YAxis tick={{ fill:T.text4,fontSize:8,fontFamily:"JetBrains Mono" }}/>
              <ReferenceLine x={55}  stroke={T.green} strokeDasharray="3 4" strokeWidth={1}/>
              <ReferenceLine x={80}  stroke={T.gold}  strokeDasharray="3 4" strokeWidth={1}/>
              <ReferenceLine x={150} stroke={T.blue}  strokeDasharray="3 4" strokeWidth={1}/>
              <Tooltip content={({ active, payload }) => active && payload?.length ? (
                <div style={{ background:T.tooltip, border:`1px solid ${T.border2}`, borderRadius:5, padding:"8px 12px" }}>
                  <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4 }}>{payload[0]?.value} paths near ${payload[0]?.payload?.p}</div>
                  <div style={{ fontFamily:"JetBrains Mono", fontSize:12, fontWeight:700, color:T.text }}>{payload[0]?.payload?.pct}% of all simulations</div>
                </div>
              ) : null}/>
              <Bar dataKey="n" radius={[2,2,0,0]}>
                {histArr.map((d,i) => (
                  <Cell key={i}
                    fill={d.p>=55&&d.p<=80?T.green+"45":d.p>=150?T.blue+"45":d.p<40?T.red+"45":T.border2}
                    stroke={d.p>=55&&d.p<=80?T.green:d.p>=150?T.blue:d.p<40?T.red:"transparent"}
                    strokeWidth={.8}/>
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </Panel>

      {/* Percentile table */}
      <Panel T={T} title="SCENARIO PERCENTILE TABLE" accent={T.gold} icon="pct">
        <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text3, marginBottom:10, lineHeight:1.6 }}>
          "P10" means 90% of simulations ended higher than this. Read as: there's only a 10% chance SOL is this low after 12 months.
        </div>
        {[
          { q:5,  label:"Only 5% of paths end lower — very bearish" },
          { q:10, label:"10th percentile — bad scenario" },
          { q:25, label:"Below average outcome" },
          { q:50, label:"Most likely price (half above, half below)" },
          { q:75, label:"Above average — solid recovery" },
          { q:90, label:"Bullish — top 10% of outcomes" },
          { q:95, label:"Very bullish — top 5%" },
        ].map(({ q, label }) => {
          const v    = finals[Math.min(Math.floor(q / 100 * MC_PATHS), MC_PATHS-1)];
          const pnlAED = (v * fi.solQty - fi.solCap) * fi.AED_USD;
          return (
            <div key={q} style={{ display:"flex", gap:10, alignItems:"center", padding:"6px 0", borderBottom:`1px solid ${T.border}` }}>
              <span style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4, minWidth:24, fontWeight:700 }}>P{q}</span>
              <span style={{ fontFamily:"JetBrains Mono", fontSize:14, fontWeight:800, minWidth:58,
                color:v>=150?T.green:v>=80?T.blue:v>=55?T.gold:T.red }}>${f0(v)}</span>
              <span style={{ fontFamily:"JetBrains Mono", fontSize:9, minWidth:90, color:pnlAED>=0?T.green:T.red }}>
                {pnlAED>=0?"+":""}{fAED(pnlAED)}
              </span>
              <span style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4, flex:1 }}>{label}</span>
            </div>
          );
        })}
      </Panel>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════
   TAB 2 · EXIT BUILDER
══════════════════════════════════════════════════════════════ */
function ExitTab({ exits, entries, toggleExit, toggleEntry, setExitPct, setExitPrice, setEntryPct, pnl, fi, T }) {
  const exEnabled = exits.filter(e => e.enabled);
  const exTotal   = exEnabled.reduce((a, e) => a + e.pct, 0) || 100;
  const enEnabled = entries.filter(e => e.enabled);
  const enTotal   = enEnabled.reduce((a, e) => a + e.pct, 0) || 100;
  const wavg      = enEnabled.reduce((a, e) => a + e.price * (e.pct / enTotal), 0) || fi.solCap / fi.solQty;

  function exitPnL(exit) {
    if (!exit.enabled) return null;
    const exitPrice = exit.id === "run" ? 300 : exit.price;
    const norm  = exit.pct / exTotal;
    const sold  = fi.solQty * norm;
    const rev   = sold * exitPrice;
    const cost  = fi.solCap * norm;
    return { qty:sold, rev, cost, pnlAED:(rev-cost)*fi.AED_USD, roi:(rev-cost)/cost*100 };
  }

  const chartData = exits.filter(e => e.enabled && e.id !== "run").map(e => {
    const ep = exitPnL(e);
    return { price:e.price, pnlAED:ep?.pnlAED/1000, roi:ep?.roi, label:e.label, color:e.color };
  }).sort((a,b) => a.price - b.price);

  return (
    <div className="grid2" style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:10 }}>

      <Panel T={T} title="SELL STRATEGY — WHEN & HOW MUCH TO SELL" accent={T.green} icon="⇑"
        action={<span style={{ fontFamily:"JetBrains Mono", fontSize:9, color: exTotal===100?T.green:T.gold }}>TOTAL: {exTotal}%</span>}>
        <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text3, marginBottom:10, lineHeight:1.6 }}>
          Toggle exits on/off. Adjust the slider to change what % of SOL you sell at each price. P&L updates live.
        </div>
        {exits.map(exit => {
          const ep    = exitPnL(exit);
          const isRun = exit.id === "run";
          const mult  = exit.price ? (exit.price / wavg) : null;
          return (
            <div key={exit.id} style={{ marginBottom:8, padding:"11px 13px", background:T.bg3, borderRadius:7,
              border:`1px solid ${exit.enabled?T.border2:T.border}`,
              borderLeft:`4px solid ${exit.enabled?exit.color:T.border}`,
              opacity:exit.enabled?1:0.45, transition:"all .2s" }}>
              <div style={{ display:"flex", alignItems:"center", gap:10, marginBottom:exit.enabled?9:0 }}>
                <Toggle on={exit.enabled} color={exit.color} onToggle={()=>toggleExit(exit.id)} T={T}/>
                <span style={{ fontFamily:"JetBrains Mono", fontSize:10, fontWeight:800, color:exit.color,
                  background:`${exit.color}18`, padding:"2px 7px", borderRadius:4 }}>{exit.label}</span>
                {isRun ? (
                  <div style={{ flex:1, display:"flex", alignItems:"baseline", gap:6 }}>
                    <span style={{ fontFamily:"JetBrains Mono", fontSize:17, fontWeight:800, color:exit.color }}>LET IT RUN</span>
                    <span style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4 }}>assumed ~$300</span>
                  </div>
                ) : (
                  <div style={{ flex:1, display:"flex", alignItems:"baseline", gap:4 }}>
                    <span style={{ fontFamily:"JetBrains Mono", fontSize:10, color:T.text4 }}>Sell at $</span>
                    <input type="number" value={exit.price} onChange={e => setExitPrice(exit.id, e.target.value)}
                      style={{ width:55, fontFamily:"JetBrains Mono", fontSize:18, fontWeight:800,
                        color:exit.enabled?exit.color:T.text4, background:"transparent", border:"none", outline:"none", padding:0 }}/>
                    {mult && <span style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4 }}>= {mult.toFixed(1)}× entry</span>}
                  </div>
                )}
                <div style={{ textAlign:"right", minWidth:58 }}>
                  <div style={{ fontFamily:"JetBrains Mono", fontSize:15, fontWeight:800, color:exit.enabled?exit.color:T.text4 }}>{exit.pct}%</div>
                  <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4 }}>{fUSD(fi.solCap*exit.pct/100)}</div>
                </div>
              </div>
              {exit.enabled && (
                <>
                  <input type="range" min={5} max={75} value={exit.pct} onChange={e => setExitPct(exit.id, e.target.value)}
                    style={{ width:"100%", marginBottom:7, background:`linear-gradient(to right, ${exit.color}90 ${exit.pct}%, ${T.border2} ${exit.pct}%)` }}/>
                  <div style={{ display:"flex", justifyContent:"space-between" }}>
                    <span style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4 }}>{exit.note}</span>
                    {ep && <span style={{ fontFamily:"JetBrains Mono", fontSize:10, fontWeight:700, color:ep.pnlAED>=0?T.green:T.red }}>{ep.pnlAED>=0?"+":""}{fAED(ep.pnlAED)}</span>}
                  </div>
                </>
              )}
            </div>
          );
        })}
      </Panel>

      <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
        {/* Entry ladder */}
        <Panel T={T} title="BUY PLAN — ADJUST ENTRY LEVELS" accent={T.purple} icon="⇓"
          action={<span style={{ fontFamily:"JetBrains Mono", fontSize:9, fontWeight:700, color:T.purple }}>WAVG: ${wavg.toFixed(2)}</span>}>
          <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text3, marginBottom:10, lineHeight:1.5 }}>
            Toggle off any entry level you don't want to use. Adjust sliders to reweight.
          </div>
          {entries.map((entry, i) => {
            const enTotalLocal = enEnabled.reduce((a,e)=>a+e.pct,0)||100;
            return (
              <div key={entry.id} style={{ marginBottom:6, padding:"9px 12px", background:T.bg3, borderRadius:7,
                border:`1px solid ${entry.enabled?T.border2:T.border}`,
                borderLeft:`4px solid ${entry.enabled?entry.color:T.border}`,
                opacity:entry.enabled?1:0.4, transition:"all .2s" }}>
                <div style={{ display:"flex", alignItems:"center", gap:8, marginBottom:entry.enabled?7:0 }}>
                  <Toggle on={entry.enabled} color={entry.color} onToggle={()=>toggleEntry(entry.id)} T={T}/>
                  <span style={{ fontFamily:"JetBrains Mono", fontSize:9, fontWeight:800, color:entry.color, background:`${entry.color}18`, padding:"1px 5px", borderRadius:4 }}>#{i+1}</span>
                  <span style={{ fontFamily:"JetBrains Mono", fontSize:15, fontWeight:800, color:entry.enabled?entry.color:T.text4 }}>Buy at ${entry.price}</span>
                  <div style={{ flex:1 }}/>
                  <span style={{ fontFamily:"JetBrains Mono", fontSize:13, fontWeight:700, color:entry.enabled?entry.color:T.text4 }}>{entry.pct}%</span>
                </div>
                {entry.enabled && (
                  <>
                    <input type="range" min={5} max={60} value={entry.pct} onChange={e => setEntryPct(entry.id, e.target.value)}
                      style={{ width:"100%", background:`linear-gradient(to right, ${entry.color}90 ${entry.pct*100/60}%, ${T.border2} ${entry.pct*100/60}%)` }}/>
                    <div style={{ display:"flex", justifyContent:"space-between", marginTop:4, fontFamily:"JetBrains Mono", fontSize:9, color:T.text4 }}>
                      <span>Budget: {fUSD(fi.solCap*entry.pct/100)}</span>
                      <span>{(fi.solCap*entry.pct/100/entry.price).toFixed(1)} SOL</span>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </Panel>

        {/* Live Summary */}
        <Panel T={T} title="LIVE PROFIT ESTIMATE" accent={T.green} icon="Σ">
          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:8, marginBottom:12 }}>
            <div style={{ padding:"11px 12px", background:T.bg4, borderRadius:6, border:`1px solid ${T.green}22` }}>
              <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, marginBottom:3 }}>AVG BUY PRICE</div>
              <div style={{ fontFamily:"JetBrains Mono", fontSize:20, fontWeight:900, color:T.green }}>${wavg.toFixed(2)}</div>
            </div>
            <div style={{ padding:"11px 12px", background:T.bg4, borderRadius:6, border:`1px solid ${T.blue}22` }}>
              <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, marginBottom:3 }}>ACTIVE EXITS</div>
              <div style={{ fontFamily:"JetBrains Mono", fontSize:20, fontWeight:900, color:T.blue }}>{exEnabled.length} / {exits.length}</div>
            </div>
            <div style={{ padding:"11px 12px", background:T.bg4, borderRadius:6, border:`1px solid ${(pnl.netAED>=0?T.green:T.red)}22`, gridColumn:"1/-1" }}>
              <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, marginBottom:3 }}>EST. NET PROFIT (after loan cost)</div>
              <div style={{ fontFamily:"JetBrains Mono", fontSize:22, fontWeight:900, color:pnl.netAED>=0?T.green:T.red }}>
                {pnl.netAED>=0?"+":""}{fAED(pnl.netAED)}
              </div>
            </div>
          </div>
          <div style={{ height:120 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={chartData} margin={{ top:5,right:10,bottom:0,left:-10 }}>
                <CartesianGrid strokeDasharray="2 5" stroke={T.grid} vertical={false}/>
                <XAxis dataKey="price" tick={{ fill:T.text4,fontSize:9,fontFamily:"JetBrains Mono" }} tickFormatter={v=>`$${v}`}/>
                <YAxis tick={{ fill:T.text4,fontSize:9,fontFamily:"JetBrains Mono" }} tickFormatter={v=>`${v}k`}/>
                <ReferenceLine y={0} stroke={T.border2} strokeWidth={1}/>
                <Tooltip content={({ active, payload }) => active && payload?.length ? (
                  <div style={{ background:T.tooltip, border:`1px solid ${T.border2}`, borderRadius:5, padding:"8px 12px" }}>
                    <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4 }}>Exit @${payload[0]?.payload?.price}</div>
                    <div style={{ fontFamily:"JetBrains Mono", fontSize:12, fontWeight:700, color:payload[0]?.value>=0?T.green:T.red }}>
                      {payload[0]?.value>=0?"+":""}{payload[0]?.value?.toFixed(0)}k AED
                    </div>
                  </div>
                ) : null}/>
                <Bar dataKey="pnlAED" radius={[3,3,0,0]}>
                  {chartData.map((d,i) => <Cell key={i} fill={d.color}/>)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════
   TAB 3 · STRATEGY
══════════════════════════════════════════════════════════════ */
function StrategyTab({ mc, pnl, fi, cfg, T }) {
  const scenarios = [
    { l:"DEEP BEAR",  p:12, sol:30,  g:5200, c:T.red,    icon:"▼▼", desc:"Market crash, tests lows" },
    { l:"BEAR",       p:20, sol:65,  g:6000, c:T.orange,  icon:"▼",  desc:"Slow recovery, near entry" },
    { l:"BASE CASE",  p:38, sol:165, g:7200, c:T.blue,    icon:"→",  desc:"Normal cycle recovery" },
    { l:"BULL",       p:22, sol:265, g:8000, c:T.green,   icon:"▲",  desc:"Strong rally, near ATH" },
    { l:"ULTRA BULL", p:8,  sol:420, g:9000, c:T.purple,  icon:"▲▲", desc:"New all-time high" },
  ];
  const [sel, setSel] = useState(2);
  const ss = scenarios[sel];
  const sp = (() => {
    const sv = fi.solQty * ss.sol, gv = fi.goldOz * ss.g;
    const netAED = (sv + gv - fi.investUSD) * fi.AED_USD - fi.totalProfit;
    return { sv, gv, tot:sv+gv, netAED, roi:(sv+gv-fi.investUSD)/fi.investUSD*100 };
  })();
  const ev = scenarios.reduce((acc, s) => {
    const net = (fi.solQty*s.sol + fi.goldOz*s.g - fi.investUSD)*fi.AED_USD - fi.totalProfit;
    return acc + net * s.p / 100;
  }, 0);
  const SEASON = [
    {m:"JAN",r:-14.2},{m:"FEB",r:18.4},{m:"MAR",r:7.8},{m:"APR",r:21.3},
    {m:"MAY",r:-13.6},{m:"JUN",r:-10.2},{m:"JUL",r:5.1},{m:"AUG",r:8.7},
    {m:"SEP",r:-7.4},{m:"OCT",r:24.8},{m:"NOV",r:29.1},{m:"DEC",r:4.3},
  ];

  return (
    <div className="grid2" style={{ display:"grid", gridTemplateColumns:"1.4fr 1fr", gap:10 }}>
      <div style={{ display:"flex", flexDirection:"column", gap:10 }}>

        <Panel T={T} title="WHAT IF? — 5 OUTCOMES AT END OF LOAN (48M)" accent={T.blue} icon="◈">
          <div className="scenario-row" style={{ display:"flex", gap:6, marginBottom:14, flexWrap:"wrap" }}>
            {scenarios.map((s, i) => {
              const net = (fi.solQty*s.sol + fi.goldOz*s.g - fi.investUSD)*fi.AED_USD - fi.totalProfit;
              return (
                <button key={s.l} className="scenario-btn-m" onClick={() => setSel(i)} style={{
                  flex:1, minWidth:0, padding:"11px 8px", background:sel===i?T.bg3:T.bg4,
                  border:`1px solid ${sel===i?s.c:T.border}`, borderTop:`3px solid ${sel===i?s.c:"transparent"}`,
                  borderRadius:6, cursor:"pointer", textAlign:"left", transition:"all .15s" }}>
                  <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:s.c, fontWeight:700, marginBottom:3 }}>{s.icon} {s.l}</div>
                  <div style={{ fontFamily:"JetBrains Mono", fontSize:15, fontWeight:900, color:T.text }}>SOL ${s.sol}</div>
                  <div style={{ fontFamily:"JetBrains Mono", fontSize:10, fontWeight:700, color:net>=0?T.green:T.red, marginTop:2 }}>{net>=0?"+":""}{fAED(net)}</div>
                  <div style={{ background:T.border, borderRadius:2, height:2, marginTop:6 }}>
                    <div style={{ width:`${s.p*3.5}%`, height:"100%", background:s.c }}/>
                  </div>
                  <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, marginTop:3 }}>{s.p}% prob</div>
                </button>
              );
            })}
          </div>
          <div style={{ padding:"12px 14px", background:T.bg4, borderRadius:7, border:`1px solid ${ss.c}22`, borderLeft:`4px solid ${ss.c}` }}>
            <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:ss.c, fontWeight:700, marginBottom:10 }}>{ss.l} · SOL exits at ${ss.sol} · Gold at ${f0(ss.g)}/oz</div>
            <div style={{ display:"grid", gridTemplateColumns:"repeat(3,1fr)", gap:8 }}>
              {[
                { l:"SOL proceeds", v:fUSD(sp.sv), c:T.green },
                { l:"Gold value",   v:fUSD(sp.gv), c:T.gold },
                { l:"Total",        v:fUSD(sp.tot),c:T.blue },
                { l:"Loan cost",    v:`-${fAED(fi.totalProfit)}`, c:T.red },
                { l:"NET (AED)",    v:(sp.netAED>=0?"+":"")+fAED(sp.netAED), c:sp.netAED>=0?T.green:T.red },
                { l:"ROI",          v:fp(sp.roi), c:sp.roi>=0?T.green:T.red },
              ].map(({l,v,c}) => (
                <div key={l} style={{ padding:"8px 10px", background:T.bg2, borderRadius:5, border:`1px solid ${T.border}` }}>
                  <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, marginBottom:3 }}>{l}</div>
                  <div style={{ fontFamily:"JetBrains Mono", fontSize:13, fontWeight:700, color:c }}>{v}</div>
                </div>
              ))}
            </div>
          </div>
        </Panel>

        <Panel T={T} title="PROFIT COMPARISON ACROSS ALL SCENARIOS" accent={T.purple} icon="Σ">
          <div style={{ height:150 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={scenarios.map(s => ({...s, net:(fi.solQty*s.sol+fi.goldOz*s.g-fi.investUSD)*fi.AED_USD/1000-fi.totalProfit/1000}))} margin={{ top:5,right:10,bottom:0,left:-10 }}>
                <CartesianGrid strokeDasharray="2 5" stroke={T.grid} vertical={false}/>
                <XAxis dataKey="l" tick={{ fill:T.text4,fontSize:9,fontFamily:"JetBrains Mono" }}/>
                <YAxis tick={{ fill:T.text4,fontSize:9,fontFamily:"JetBrains Mono" }} tickFormatter={v=>`${v}k`}/>
                <ReferenceLine y={0} stroke={T.border2} strokeWidth={1.5}/>
                <Tooltip content={({ active, payload }) => active && payload?.length ? (
                  <div style={{ background:T.tooltip, border:`1px solid ${T.border2}`, borderRadius:5, padding:"8px 12px" }}>
                    <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4 }}>{payload[0]?.payload?.l}</div>
                    <div style={{ fontFamily:"JetBrains Mono", fontSize:13, fontWeight:700, color:payload[0]?.value>=0?T.green:T.red }}>
                      {payload[0]?.value>=0?"+":""}{payload[0]?.value?.toFixed(0)}k AED
                    </div>
                  </div>
                ) : null}/>
                <Bar dataKey="net" radius={[3,3,0,0]}>
                  {scenarios.map((s,i) => <Cell key={i} fill={s.c}/>)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
          <div style={{ marginTop:10, padding:"10px 12px", background:T.bg4, borderRadius:5, border:`1px solid ${T.border}`, display:"flex", justifyContent:"space-between", alignItems:"center" }}>
            <div>
              <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4 }}>PROBABILITY-WEIGHTED EXPECTED NET PROFIT</div>
              <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, marginTop:2 }}>Weighted avg across all 5 scenarios</div>
            </div>
            <div style={{ fontFamily:"JetBrains Mono", fontSize:22, fontWeight:900, color:ev>=0?T.green:T.red }}>{ev>=0?"+":""}{fAED(ev)}</div>
          </div>
        </Panel>

        <Panel T={T} title="BEST MONTHS TO BUY SOL — HISTORICAL AVERAGE" accent={T.gold} icon="∼">
          <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text3, marginBottom:8, lineHeight:1.5 }}>
            May–Jul and Sep historically are SOL's weakest months — ideal DCA windows.
          </div>
          <div style={{ height:110 }}>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={SEASON} margin={{ top:5,right:5,bottom:0,left:-20 }}>
                <CartesianGrid strokeDasharray="2 5" stroke={T.grid} vertical={false}/>
                <XAxis dataKey="m" tick={{ fill:T.text3,fontSize:9,fontFamily:"JetBrains Mono" }}/>
                <YAxis tick={{ fill:T.text4,fontSize:8,fontFamily:"JetBrains Mono" }} tickFormatter={v=>`${v}%`}/>
                <ReferenceLine y={0} stroke={T.border2} strokeWidth={1}/>
                <Tooltip content={({ active, payload }) => active && payload?.length ? (
                  <div style={{ background:T.tooltip, border:`1px solid ${T.border2}`, borderRadius:5, padding:"8px 12px" }}>
                    <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4 }}>{payload[0]?.payload?.m}</div>
                    <div style={{ fontFamily:"JetBrains Mono", fontSize:12, fontWeight:700, color:payload[0]?.value>=0?T.green:T.red }}>Avg: {payload[0]?.value>=0?"+":""}{payload[0]?.value?.toFixed(1)}%</div>
                  </div>
                ) : null}/>
                <Bar dataKey="r" radius={[2,2,0,0]}>
                  {SEASON.map((d,i) => <Cell key={i} fill={d.r>=0?T.green+"55":T.red+"55"} stroke={d.r>=0?T.green:T.red} strokeWidth={.8}/>)}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Panel>
      </div>

      <div style={{ display:"flex", flexDirection:"column", gap:10 }}>
        {/* Verdict */}
        <div style={{ background:T.bg2, border:`1px solid ${T.border}`, borderRadius:8, padding:"20px 18px", borderTop:`4px solid ${T.green}` }}>
          <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, letterSpacing:2, marginBottom:10 }}>QUANT DESK · MARCH 2026</div>
          <div style={{ fontFamily:"JetBrains Mono", fontSize:10, color:T.text4, marginBottom:5 }}>RECOMMENDATION</div>
          <div style={{ fontFamily:"JetBrains Mono", fontSize:30, fontWeight:900, lineHeight:1.1, marginBottom:12 }}>
            <span style={{ color:T.green }}>YES</span>
            <span style={{ color:T.border2 }}> / </span>
            <span style={{ color:T.gold, fontSize:16 }}>WITH CONDITIONS</span>
          </div>
          <div style={{ display:"flex", gap:3, marginBottom:12, alignItems:"center" }}>
            {Array.from({length:10},(_,i) => <div key={i} style={{ flex:1, height:5, borderRadius:2, background:i<7?T.green:T.border }}/>)}
            <span style={{ fontFamily:"JetBrains Mono", fontSize:13, fontWeight:800, color:T.green, marginLeft:8 }}>72/100</span>
          </div>
          <div style={{ fontFamily:"JetBrains Mono", fontSize:10, color:T.text3, lineHeight:1.8 }}>
            Strong asymmetric upside confirmed. DCA at $57.50 is well-calibrated. Gold at 20% is correct sizing. 48-month term aligns with full crypto cycle. Probability-weighted EV:{" "}
            <span style={{ color:T.green, fontWeight:700 }}>{fAED(ev)}</span>.
          </div>
        </div>

        <Panel T={T} title="CONDITIONS TO EXECUTE" accent={T.red} icon="⚑">
          {[
            { sev:"MUST DO",       c:T.red,    title:"Salary covers monthly payment",         desc:`AED ${f0(fi.emiAED)}/mo from Month ${cfg.holidayMonths+1}. Cannot come from crypto. Confirm before taking the loan.` },
            { sev:"DO THIS WEEK",  c:T.red,    title:"Buy gold immediately",                  desc:`Deploy ${fUSD(fi.goldCap)} into gold now. 7 consecutive monthly gains. Don't wait.` },
            { sev:"WHILE WAITING", c:T.gold,   title:"Put SOL budget in USDC savings",        desc:`Earn ≈4.5% APY on the AED 160K SOL budget while waiting for entry (Coinbase/Kraken).` },
            { sev:"RULE",          c:T.gold,   title:"Never buy SOL above $${cfg.noDeployAbove}", desc:"The single most important discipline rule. No exceptions." },
            { sev:"SAFEGUARD",     c:T.purple, title:"Keep 3× EMI in savings always",         desc:`AED ${f0(fi.emiAED*3)} cash buffer so you're never forced to sell at a loss to pay EMI.` },
            { sev:"RISK",          c:T.purple, title:"Pause buying if SOL falls below $40",   desc:"Below $40 signals possible capitulation. Stop, reassess, protect remaining capital." },
          ].map((r,i) => (
            <div key={i} style={{ padding:"9px 11px", borderLeft:`3px solid ${r.c}`, marginBottom:6, background:T.bg4, borderRadius:"0 5px 5px 0" }}>
              <div style={{ display:"flex", alignItems:"center", gap:6, marginBottom:3 }}>
                <span style={{ fontFamily:"JetBrains Mono", fontSize:8, fontWeight:800, color:r.c, background:`${r.c}18`, padding:"1px 5px", borderRadius:3 }}>{r.sev}</span>
                <span style={{ fontFamily:"JetBrains Mono", fontSize:11, fontWeight:700, color:T.text }}>{r.title}</span>
              </div>
              <div style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text3, lineHeight:1.5 }}>{r.desc}</div>
            </div>
          ))}
        </Panel>

        <Panel T={T} title="SCORECARD" accent={T.blue} icon="◎">
          <div className="score-grid" style={{ display:"grid", gridTemplateColumns:"1fr 1fr", gap:6 }}>
            {[
              { l:"Entry Quality",      s:80, c:T.green,  note:"$57.50 well-calibrated" },
              { l:"Loan Cost",          s:72, c:T.green,  note:"3.3% flat manageable" },
              { l:"Gold Sizing",        s:82, c:T.green,  note:"20% correct for bull mkt" },
              { l:"Exit Planning",      s:72, c:T.gold,   note:"4 exits + runner" },
              { l:"Timing Discipline",  s:70, c:T.gold,   note:"$80 rule is key test" },
              { l:"Downside Protection",s:60, c:T.orange, note:"Needs hard stop at $40" },
            ].map(({ l, s, c, note }) => (
              <div key={l} style={{ background:T.bg4, borderRadius:6, padding:"10px 11px", border:`1px solid ${T.border}` }}>
                <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, marginBottom:3 }}>{l}</div>
                <div style={{ fontFamily:"JetBrains Mono", fontSize:22, fontWeight:900, color:c }}>{s}</div>
                <div style={{ background:T.border, borderRadius:2, height:3, marginTop:4, overflow:"hidden" }}>
                  <div style={{ width:`${s}%`, height:"100%", background:c, borderRadius:2 }}/>
                </div>
                <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, marginTop:3 }}>{note}</div>
              </div>
            ))}
          </div>
        </Panel>
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════════════
   SHARED COMPONENTS
══════════════════════════════════════════════════════════════ */
function Panel({ children, title, accent, icon, action, T, style:extra={} }) {
  return (
    <div style={{ background:T.bg2, border:`1px solid ${T.border}`, borderRadius:8, padding:"14px 16px", ...extra }}>
      <div style={{ display:"flex", justifyContent:"space-between", alignItems:"center", marginBottom:10, paddingBottom:8, borderBottom:`1px solid ${T.border}` }}>
        <div style={{ display:"flex", alignItems:"center", gap:7 }}>
          <span style={{ color:accent, fontSize:13, fontFamily:"JetBrains Mono", fontWeight:700 }}>{icon}</span>
          <span style={{ fontFamily:"JetBrains Mono", fontSize:10, fontWeight:700, color:T.text2, letterSpacing:.8 }}>{title}</span>
        </div>
        {action}
      </div>
      {children}
    </div>
  );
}

function TickerCell({ symbol, price, change, flash, decimals, color, T, isGold }) {
  return (
    <div style={{ padding:"0 16px", display:"flex", flexDirection:"column", gap:2 }}>
      <span style={{ fontFamily:"JetBrains Mono", fontSize:9, color:T.text4, letterSpacing:1 }}>{symbol}</span>
      <span className={flash==="up"?"fup":flash==="down"?"fdown":""}
        style={{ fontFamily:"JetBrains Mono", fontSize:15, fontWeight:700, color:flash==="up"?color:flash==="down"?T.red:T.text, padding:"0 2px", borderRadius:3, transition:"color .2s" }}>
        {decimals===0 ? `$${f0(price)}` : `$${f2(price)}`}
      </span>
      <span style={{ fontFamily:"JetBrains Mono", fontSize:10, fontWeight:600, color:change>0?T.green:T.red }}>
        {change>0?"+":""}{change}%
      </span>
    </div>
  );
}

function KV({ label, value, color, T }) {
  return (
    <div style={{ display:"flex", flexDirection:"column", gap:2 }}>
      <span style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, letterSpacing:.8 }}>{label}</span>
      <span style={{ fontFamily:"JetBrains Mono", fontSize:12, fontWeight:700, color:color||T.text2 }}>{value}</span>
    </div>
  );
}

function SGrid({ items, T }) {
  return (
    <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr", borderTop:`1px solid ${T.border}`, paddingTop:8 }}>
      {items.map(({ l, v, c, blink }) => (
        <div key={l} style={{ padding:"5px 0" }}>
          <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, letterSpacing:.4, marginBottom:2 }}>{l}</div>
          <div className={blink?"blink":""} style={{ fontFamily:"JetBrains Mono", fontSize:11, fontWeight:700, color:c||T.text2 }}>{v}</div>
        </div>
      ))}
    </div>
  );
}

function Toggle({ on, color, onToggle, T }) {
  return (
    <button onClick={onToggle} style={{ width:32, height:16, borderRadius:8, border:`1px solid ${on?color:T.border2}`, background:on?`${color}20`:T.bg4, cursor:"pointer", position:"relative", flexShrink:0, transition:"all .2s", padding:0 }}>
      <div style={{ position:"absolute", top:3, left:on?16:3, width:8, height:8, borderRadius:"50%", background:on?color:T.text4, transition:"left .2s" }}/>
    </button>
  );
}

function MCCard({ label, value, color, note, T }) {
  return (
    <div style={{ background:T.bg4, borderRadius:6, padding:"10px 12px", border:`1px solid ${color}18`, textAlign:"center" }}>
      <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, marginBottom:4, lineHeight:1.4 }}>{label}</div>
      <div style={{ fontFamily:"JetBrains Mono", fontSize:20, fontWeight:900, color, marginBottom:3 }}>{value}</div>
      <div style={{ fontFamily:"JetBrains Mono", fontSize:8, color:T.text4, lineHeight:1.3 }}>{note}</div>
    </div>
  );
}

function MCMini({ mc, fi, cfg, T }) {
  return (
    <div style={{ height:130 }}>
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart data={mc.bandData} margin={{ top:4, right:55, bottom:0, left:-10 }}>
          <CartesianGrid strokeDasharray="2 5" stroke={T.grid} vertical={false}/>
          <XAxis dataKey="m" type="number" domain={[0, MC_MONTHS]}
            ticks={[0,3,6,9,12]} tick={{ fill:T.text4, fontSize:8, fontFamily:"JetBrains Mono" }}
            tickFormatter={v => v===0?"Now":`M${v}`}/>
          <YAxis tick={{ fill:T.text4, fontSize:8, fontFamily:"JetBrains Mono" }} tickFormatter={v=>`$${f0(v)}`} width={44}/>
          <ReferenceLine y={cfg.avgEntry} stroke={T.green} strokeDasharray="4 4" strokeWidth={1.2}
            label={{ value:`$${cfg.avgEntry}`, fill:T.green, fontSize:8, fontFamily:"JetBrains Mono", position:"insideRight" }}/>
          <ReferenceLine y={cfg.noDeployAbove} stroke={T.gold} strokeDasharray="4 4" strokeWidth={1.2}
            label={{ value:`$${cfg.noDeployAbove}`, fill:T.gold, fontSize:8, fontFamily:"JetBrains Mono", position:"insideRight" }}/>
          <Area type="monotone" dataKey="base_inner" stackId="b" stroke="none" fill="transparent" isAnimationActive={false}/>
          <Area type="monotone" dataKey="delta_inner" stackId="b" stroke="none" fill={T.rangeBand+".18)"} isAnimationActive={false}/>
          <Line type="monotone" dataKey="p50" stroke={T.blue} strokeWidth={2} dot={false} isAnimationActive={false}/>
        </ComposedChart>
      </ResponsiveContainer>
    </div>
  );
}