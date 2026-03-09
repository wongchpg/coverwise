import { useState, useRef, useCallback, useEffect } from "react";

// ── PDF.js loaded from CDN via script tag (injected once)
let pdfjsLib = null;
function loadPdfJs() {
  return new Promise((resolve) => {
    if (pdfjsLib) return resolve(pdfjsLib);
    if (window.pdfjsLib) { pdfjsLib = window.pdfjsLib; return resolve(pdfjsLib); }
    const s = document.createElement("script");
    s.src = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js";
    s.onload = () => {
      pdfjsLib = window.pdfjsLib;
      pdfjsLib.GlobalWorkerOptions.workerSrc =
        "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
      resolve(pdfjsLib);
    };
    document.head.appendChild(s);
  });
}

const API = "https://api.anthropic.com/v1/messages";
const STORE_KEY = "coverwise_policies_v3";

// ── LocalStorage helpers (store summaries only, not raw PDFs)
function loadStored() {
  try { return JSON.parse(localStorage.getItem(STORE_KEY) || "[]"); } catch { return []; }
}
function saveStored(policies) {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(policies)); } catch {}
}

async function callClaude({ system, messages, maxTokens = 1500 }) {
  const res = await fetch(API, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: "claude-sonnet-4-20250514", max_tokens: maxTokens, system, messages }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message || "API error");
  return data.content.map((b) => b.text || "").join("");
}

// Convert file → base64
const toBase64 = (file) =>
  new Promise((res, rej) => {
    const r = new FileReader();
    r.onload = () => res(r.result.split(",")[1]);
    r.onerror = rej;
    r.readAsDataURL(file);
  });

// ArrayBuffer → base64
function arrayBufferToBase64(buffer) {
  let binary = "";
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.byteLength; i++) binary += String.fromCharCode(bytes[i]);
  return btoa(binary);
}

// Check if a PDF is password-protected
async function getPdfProtectionStatus(arrayBuffer) {
  const pdfjs = await loadPdfJs();
  const copy = arrayBuffer.slice(0);
  return new Promise((resolve) => {
    const task = pdfjs.getDocument({ data: copy });
    task.promise.then(() => resolve("none")).catch((err) => {
      resolve(err.name === "PasswordException" ? "password_needed" : "none");
    });
  });
}

// Validate password only — throws WRONG_PASSWORD if incorrect
async function validatePdfPassword(arrayBuffer, password) {
  const pdfjs = await loadPdfJs();
  const copy = arrayBuffer.slice(0);
  return new Promise((resolve, reject) => {
    const task = pdfjs.getDocument({ data: copy, password });
    task.promise.then(() => resolve(true)).catch((err) => {
      if (err.name === "PasswordException") reject(new Error("WRONG_PASSWORD"));
      else reject(err);
    });
  });
}

// Render PDF pages to JPEG base64 images via canvas — works for open & password-protected PDFs
async function pdfToImages(arrayBuffer, password) {
  const pdfjs = await loadPdfJs();
  const copy = arrayBuffer.slice(0);
  const loadArgs = password ? { data: copy, password } : { data: copy };
  const pdf = await pdfjs.getDocument(loadArgs).promise;
  const images = [];
  for (let i = 1; i <= Math.min(pdf.numPages, 10); i++) {
    const page = await pdf.getPage(i);
    const viewport = page.getViewport({ scale: 2.0 });
    const canvas = document.createElement("canvas");
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    const ctx = canvas.getContext("2d");
    await page.render({ canvasContext: ctx, viewport }).promise;
    images.push(canvas.toDataURL("image/jpeg", 0.92).split(",")[1]);
  }
  return images; // array of base64 JPEG strings
}

// ── Days until a date
function daysUntil(dateStr) {
  if (!dateStr) return null;
  const diff = new Date(dateStr) - new Date();
  return Math.ceil(diff / (1000 * 60 * 60 * 24));
}

// ── Icons
const Ico = ({ d, size = 20, sw = 1.8 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round">
    {(Array.isArray(d) ? d : [d]).map((p, i) => <path key={i} d={p} />)}
  </svg>
);
const IShield = (p) => <Ico {...p} d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />;
const IUpload = (p) => <Ico {...p} d={["M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4","M17 8l-5-5-5 5","M12 3v12"]} />;
const IFile = (p) => <Ico {...p} d={["M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z","M14 2v6h6"]} />;
const IChat = (p) => <Ico {...p} d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />;
const IGrid = (p) => <Ico {...p} d={["M3 3h7v7H3z","M14 3h7v7h-7z","M14 14h7v7h-7z","M3 14h7v7H3z"]} />;
const ICompare = (p) => <Ico {...p} d={["M18 20V10","M12 20V4","M6 20v-6"]} />;
const ISend = (p) => <Ico {...p} d={["M22 2L11 13","M22 2l-7 20-4-9-9-4 20-7"]} />;
const IX = (p) => <Ico {...p} sw={2} d={["M18 6L6 18","M6 6l12 12"]} />;
const IBell = (p) => <Ico {...p} d={["M18 8A6 6 0 0 0 6 8c0 7-3 9-3 9h18s-3-2-3-9","M13.73 21a2 2 0 0 1-3.46 0"]} />;
const ILock = (p) => <Ico {...p} d={["M19 11H5a2 2 0 0 0-2 2v7a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7a2 2 0 0 0-2-2z","M7 11V7a5 5 0 0 1 10 0v4"]} />;
const IEye = (p) => <Ico {...p} d={["M1 12s4-8 11-8 11 8 11 8","M1 12s4 8 11 8 11-8 11-8","M12 9 A3 3 0 0 1 12 15 A3 3 0 0 1 12 9"]} />;
const ICheck = (p) => <Ico {...p} sw={2.5} d="M20 6L9 17l-5-5" />;
const ITrash = (p) => <Ico {...p} d={["M3 6h18","M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"]} />;
const IInfo = (p) => <Ico {...p} d={["M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10z","M12 8v4","M12 16h.01"]} />;

// ── CSS
const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;600&family=DM+Sans:wght@300;400;500&display=swap');
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
:root{
  --bg:#f7f5f0;--surface:#fff;--border:#e8e4dd;
  --ink:#18181f;--ink2:#5c5c70;--ink3:#a0a0b0;
  --teal:#1e7b6e;--teal2:#155a51;--teal-pale:#eaf4f2;--teal-mid:#c2e0db;
  --amber:#b8712a;--amber-pale:#fdf5e8;--amber-mid:#f0c878;
  --red:#c03030;--red-pale:#fdeaea;
  --green:#1a7a48;--green-pale:#eaf5ef;
  --purple:#6a3fa0;--purple-pale:#f3eeff;
  --shadow:rgba(24,24,31,.08);
}
body{font-family:'DM Sans',sans-serif;background:var(--bg);color:var(--ink);-webkit-font-smoothing:antialiased}
.app{display:flex;flex-direction:column;height:100vh;overflow:hidden}

/* Header */
.hdr{background:var(--ink);color:#fff;display:flex;align-items:center;gap:.6rem;padding:.85rem 1.4rem;flex-shrink:0}
.hdr-logo{color:var(--amber-mid);display:flex}
.hdr-title{font-family:'Playfair Display',serif;font-size:1.25rem;font-weight:600;letter-spacing:-.01em}
.hdr-sub{font-size:.65rem;color:rgba(255,255,255,.45);margin-left:.2rem;margin-top:2px}
.hdr-nav{margin-left:auto;display:flex;gap:.25rem}
.nav-btn{background:transparent;border:1px solid rgba(255,255,255,.12);color:rgba(255,255,255,.55);border-radius:8px;padding:.38rem .85rem;font-size:.73rem;font-family:'DM Sans',sans-serif;cursor:pointer;display:flex;align-items:center;gap:.4rem;transition:all .15s;white-space:nowrap}
.nav-btn:hover{background:rgba(255,255,255,.1);color:#fff}
.nav-btn.active{background:var(--teal);border-color:var(--teal);color:#fff}
.notif-dot{width:7px;height:7px;background:#f06060;border-radius:50%;margin-left:.1rem}

/* Layout */
.body{display:flex;flex:1;min-height:0}

/* Sidebar */
.side{width:268px;background:var(--surface);border-right:1px solid var(--border);display:flex;flex-direction:column;flex-shrink:0;overflow:hidden}
.side-hd{padding:.9rem 1rem .75rem;border-bottom:1px solid var(--border)}
.side-lbl{font-size:.58rem;font-weight:500;letter-spacing:.1em;text-transform:uppercase;color:var(--teal);margin-bottom:.65rem}

/* Drop zone */
.drop{border:2px dashed var(--border);border-radius:10px;padding:1rem .75rem;text-align:center;cursor:pointer;transition:all .2s;background:var(--bg)}
.drop:hover,.drop.on{border-color:var(--teal);background:var(--teal-pale)}
.drop p{font-size:.72rem;color:var(--ink2);line-height:1.45;margin-top:.35rem}
.drop input{display:none}
.drop .hint{font-size:.63rem;color:var(--ink3);margin-top:.2rem}

/* Doc list */
.doclist{flex:1;overflow-y:auto;padding:.6rem}
.doc-item{display:flex;align-items:center;gap:.55rem;padding:.55rem .65rem;border-radius:9px;border:1px solid var(--border);background:var(--bg);margin-bottom:.35rem;cursor:pointer;transition:border-color .15s}
.doc-item:hover{border-color:var(--teal-mid)}
.doc-item.active-doc{border-color:var(--teal);background:var(--teal-pale)}
.doc-item.expiring{border-color:var(--amber);background:var(--amber-pale)}
.doc-item.expired{border-color:var(--red);background:var(--red-pale)}
.doc-icon{flex-shrink:0;color:var(--teal)}
.doc-inf{flex:1;min-width:0}
.doc-name{font-size:.75rem;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.doc-meta{font-size:.63rem;color:var(--ink3);margin-top:1px}
.doc-expiry{font-size:.62rem;margin-top:1px}
.doc-expiry.ok{color:var(--green)}
.doc-expiry.warn{color:var(--amber)}
.doc-expiry.danger{color:var(--red);font-weight:500}
.doc-rm{background:none;border:none;cursor:pointer;color:var(--ink3);padding:2px;line-height:0;transition:color .15s;flex-shrink:0}
.doc-rm:hover{color:var(--red)}
@keyframes spin{to{transform:rotate(360deg)}}
.spin{width:13px;height:13px;border:2px solid var(--amber-mid);border-top-color:var(--amber);border-radius:50%;animation:spin .7s linear infinite;flex-shrink:0}

/* Main panel */
.panel{flex:1;display:flex;flex-direction:column;min-height:0;overflow:hidden}

/* ── DASHBOARD ── */
.dash{flex:1;overflow-y:auto;padding:1.25rem}
.dash-top{display:flex;gap:.75rem;margin-bottom:1rem}
.stat-card{flex:1;background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:.9rem 1rem}
.stat-num{font-family:'Playfair Display',serif;font-size:1.8rem;font-weight:600;line-height:1}
.stat-lbl{font-size:.68rem;color:var(--ink2);margin-top:.25rem}
.stat-card.warn .stat-num{color:var(--amber)}
.stat-card.danger .stat-num{color:var(--red)}
.stat-card.ok .stat-num{color:var(--teal)}

.dash-section{margin-bottom:1.25rem}
.dash-sh{font-size:.62rem;font-weight:500;letter-spacing:.09em;text-transform:uppercase;color:var(--ink3);margin-bottom:.6rem;display:flex;align-items:center;gap:.4rem}

/* Policy cards */
.policy-cards{display:flex;flex-direction:column;gap:.6rem}
.policy-card{background:var(--surface);border:1px solid var(--border);border-radius:12px;padding:1rem 1.1rem;display:flex;gap:1rem;align-items:flex-start;transition:box-shadow .15s}
.policy-card:hover{box-shadow:0 4px 16px var(--shadow)}
.policy-card.expiring{border-left:4px solid var(--amber)}
.policy-card.expired{border-left:4px solid var(--red)}
.policy-card.ok{border-left:4px solid var(--teal)}
.pc-icon{width:38px;height:38px;border-radius:10px;display:flex;align-items:center;justify-content:center;flex-shrink:0;font-size:1.1rem}
.pc-icon.health{background:#fce8e8}
.pc-icon.auto{background:#e8f0fc}
.pc-icon.home{background:#e8fce8}
.pc-icon.life{background:#fce8fc}
.pc-icon.travel{background:#fcf8e8}
.pc-icon.other{background:var(--bg)}
.pc-body{flex:1;min-width:0}
.pc-name{font-size:.85rem;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.pc-type{font-size:.65rem;color:var(--ink3);margin-top:1px;text-transform:uppercase;letter-spacing:.06em}
.pc-meta{display:flex;flex-wrap:wrap;gap:.4rem;margin-top:.5rem}
.pc-tag{font-size:.67rem;padding:.18rem .55rem;border-radius:6px;background:var(--bg);color:var(--ink2);border:1px solid var(--border)}
.pc-tag.expiry-ok{background:var(--green-pale);color:var(--green);border-color:#a8d8bc}
.pc-tag.expiry-warn{background:var(--amber-pale);color:var(--amber);border-color:var(--amber-mid)}
.pc-tag.expiry-danger{background:var(--red-pale);color:var(--red);border-color:#f0a0a0;font-weight:500}
.pc-right{display:flex;flex-direction:column;align-items:flex-end;gap:.4rem;flex-shrink:0}

/* Reminder banner */
.reminder-banner{background:linear-gradient(135deg,#3a1a00,#6b3a10);color:#fff;border-radius:12px;padding:1rem 1.1rem;margin-bottom:1rem;display:flex;gap:.75rem;align-items:flex-start}
.rb-icon{color:var(--amber-mid);flex-shrink:0;margin-top:1px}
.rb-title{font-family:'Playfair Display',serif;font-size:.9rem;margin-bottom:.35rem;color:var(--amber-mid)}
.rb-items{display:flex;flex-direction:column;gap:.25rem}
.rb-item{font-size:.75rem;color:rgba(255,255,255,.8);display:flex;align-items:center;gap:.4rem}

/* ── ADVISOR ── */
.chat-wrap{flex:1;overflow-y:auto;padding:1.1rem;display:flex;flex-direction:column;gap:.8rem}
.welcome{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:2rem;text-align:center}
.welcome-ico{width:56px;height:56px;background:linear-gradient(135deg,var(--teal),var(--teal2));border-radius:16px;display:flex;align-items:center;justify-content:center;color:#fff;margin-bottom:1.1rem;box-shadow:0 8px 20px rgba(30,123,110,.2)}
.welcome h2{font-family:'Playfair Display',serif;font-size:1.5rem;margin-bottom:.35rem}
.welcome p{color:var(--ink2);font-size:.82rem;max-width:340px;line-height:1.6}
.chips{display:flex;flex-wrap:wrap;gap:.35rem;justify-content:center;margin-top:1.1rem}
.chip{background:var(--surface);border:1px solid var(--border);border-radius:20px;padding:.32rem .75rem;font-size:.71rem;color:var(--teal2);cursor:pointer;transition:all .15s}
.chip:hover{background:var(--teal);color:#fff;border-color:var(--teal)}
.msg{display:flex;gap:.55rem;max-width:84%}
.msg.user{align-self:flex-end;flex-direction:row-reverse}
.msg.assistant{align-self:flex-start}
.msg-av{width:28px;height:28px;border-radius:8px;display:flex;align-items:center;justify-content:center;font-size:.6rem;font-weight:600;flex-shrink:0}
.msg.user .msg-av{background:var(--ink);color:var(--amber-mid)}
.msg.assistant .msg-av{background:var(--teal);color:#fff}
.msg-bub{padding:.7rem .9rem;border-radius:11px;font-size:.8rem;line-height:1.65;white-space:pre-wrap}
.msg.user .msg-bub{background:var(--ink);color:#f5f2ec;border-bottom-right-radius:3px}
.msg.assistant .msg-bub{background:var(--surface);color:var(--ink);border:1px solid var(--border);border-bottom-left-radius:3px;box-shadow:0 2px 8px var(--shadow)}
@keyframes bounce{0%,80%,100%{transform:translateY(0)}40%{transform:translateY(-5px)}}
.typing{display:flex;align-items:center;gap:3px;padding:.25rem 0}
.typing span{width:5px;height:5px;background:var(--teal);border-radius:50%;animation:bounce 1.1s infinite}
.typing span:nth-child(2){animation-delay:.15s}
.typing span:nth-child(3){animation-delay:.3s}
.input-bar{padding:.9rem 1.1rem;background:var(--surface);border-top:1px solid var(--border);flex-shrink:0}
.input-row{display:flex;gap:.55rem;align-items:flex-end;background:var(--bg);border:1.5px solid var(--border);border-radius:11px;padding:.45rem .6rem;transition:border-color .2s}
.input-row:focus-within{border-color:var(--teal)}
.input-row textarea{flex:1;background:none;border:none;outline:none;resize:none;font-family:'DM Sans',sans-serif;font-size:.8rem;line-height:1.5;color:var(--ink);max-height:90px;overflow-y:auto;padding-top:2px}
.input-row textarea::placeholder{color:var(--ink3)}
.send-btn{background:var(--teal);color:#fff;border:none;border-radius:8px;width:32px;height:32px;display:flex;align-items:center;justify-content:center;cursor:pointer;transition:background .15s;flex-shrink:0}
.send-btn:hover{background:var(--teal2)}
.send-btn:disabled{background:var(--border);cursor:not-allowed}

/* ── COMPARE ── */
.compare-shell{flex:1;display:flex;flex-direction:column;overflow:hidden}
.cmp-setup{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;padding:2rem;gap:1rem;text-align:center}
.cmp-setup h2{font-family:'Playfair Display',serif;font-size:1.4rem}
.cmp-setup p{font-size:.8rem;color:var(--ink2);max-width:360px;line-height:1.6}
.cmp-slot-row{display:flex;gap:1rem;width:100%;max-width:500px}
.cmp-slot{flex:1;border:2px dashed var(--border);border-radius:12px;padding:1rem;cursor:pointer;transition:all .2s;background:var(--bg);min-height:90px;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:.4rem;text-align:center}
.cmp-slot:hover{border-color:var(--teal);background:var(--teal-pale)}
.cmp-slot.filled-a{border-color:var(--purple);background:var(--purple-pale);border-style:solid}
.cmp-slot.filled-b{border-color:var(--teal);background:var(--teal-pale);border-style:solid}
.cmp-slot-lbl{font-size:.65rem;font-weight:500;text-transform:uppercase;letter-spacing:.08em}
.cmp-slot-lbl.a{color:var(--purple)}
.cmp-slot-lbl.b{color:var(--teal)}
.cmp-slot-name{font-size:.75rem;font-weight:500}
.cmp-slot-st{font-size:.65rem;color:var(--ink3)}
.cmp-slot input{display:none}
.run-cmp-btn{background:var(--teal);color:#fff;border:none;border-radius:10px;padding:.65rem 1.5rem;font-family:'DM Sans',sans-serif;font-size:.8rem;font-weight:500;cursor:pointer;transition:background .15s;display:flex;align-items:center;gap:.4rem}
.run-cmp-btn:hover{background:var(--teal2)}
.run-cmp-btn:disabled{background:var(--border);color:var(--ink3);cursor:not-allowed}
.cmp-results{flex:1;overflow-y:auto;padding:1.1rem;display:flex;flex-direction:column;gap:.9rem}
.cmp-hdr-row{display:flex;gap:.6rem}
.cmp-col-h{flex:1;padding:.6rem .9rem;border-radius:9px;font-size:.68rem;font-weight:500;text-transform:uppercase;letter-spacing:.07em}
.cmp-col-h.a{background:var(--purple-pale);color:var(--purple);border:1.5px solid #c9a8ef}
.cmp-col-h.b{background:var(--teal-pale);color:var(--teal);border:1.5px solid var(--teal-mid)}
.cmp-col-h .cf{font-size:.68rem;font-weight:400;opacity:.65;text-transform:none;margin-top:.1rem;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.cmp-sec{background:var(--surface);border:1px solid var(--border);border-radius:11px;overflow:hidden}
.cmp-sec-t{padding:.55rem .9rem;background:var(--bg);border-bottom:1px solid var(--border);font-size:.65rem;font-weight:600;text-transform:uppercase;letter-spacing:.08em;color:var(--ink2)}
.cmp-row{display:flex;border-bottom:1px solid var(--border)}
.cmp-row:last-child{border-bottom:none}
.cmp-cell{flex:1;padding:.65rem .9rem;font-size:.76rem;line-height:1.55;color:var(--ink)}
.cmp-cell:first-child{border-right:1px solid var(--border)}
.cmp-cell.ch-a{background:#faf5ff}
.cmp-cell.ch-b{background:#f0fbf8}
.cmp-rl{font-size:.58rem;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--ink3);margin-bottom:.2rem}
.badge{display:inline-flex;align-items:center;gap:.25rem;font-size:.6rem;font-weight:600;padding:.13rem .4rem;border-radius:8px;margin-bottom:.25rem;text-transform:uppercase}
.badge.changed{background:var(--amber-pale);color:var(--amber)}
.badge.added{background:var(--green-pale);color:var(--green)}
.badge.removed{background:var(--red-pale);color:var(--red)}
.verdict-box{background:linear-gradient(135deg,var(--ink),#2a3050);color:#fff;border-radius:12px;padding:1.1rem;font-size:.8rem;line-height:1.65}
.vt{font-family:'Playfair Display',serif;font-size:.95rem;color:var(--amber-mid);margin-bottom:.6rem}
.vbody{color:#c8d0e0}
.vtags{display:flex;flex-wrap:wrap;gap:.35rem;margin-top:.75rem}
.vtag{background:rgba(255,255,255,.07);border:1px solid rgba(255,255,255,.14);border-radius:6px;padding:.2rem .55rem;font-size:.67rem;color:rgba(255,255,255,.7)}
.vtag.good{border-color:#4a9e6a;color:#7ed4a4;background:rgba(74,158,106,.1)}
.vtag.bad{border-color:#9e4a4a;color:#e08080;background:rgba(158,74,74,.1)}
.cmp-running{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1rem}
.cmp-running p{font-size:.82rem;color:var(--ink2)}
@keyframes pulse{0%,100%{opacity:.35;transform:scale(.93)}50%{opacity:1;transform:scale(1)}}
.pulse-ring{width:60px;height:60px;border-radius:50%;border:3px solid var(--teal);animation:pulse 1.5s ease-in-out infinite;display:flex;align-items:center;justify-content:center;color:var(--teal)}

/* Password modal */
.modal-bg{position:fixed;inset:0;background:rgba(0,0,0,.55);display:flex;align-items:center;justify-content:center;z-index:200;backdrop-filter:blur(2px)}
.modal{background:var(--surface);border-radius:16px;padding:1.75rem;width:360px;box-shadow:0 20px 60px rgba(0,0,0,.25)}
.modal h3{font-family:'Playfair Display',serif;font-size:1.1rem;margin-bottom:.4rem;display:flex;align-items:center;gap:.5rem}
.modal p{font-size:.78rem;color:var(--ink2);margin-bottom:1.1rem;line-height:1.55}
.modal input[type=text],.modal input[type=password]{width:100%;border:1.5px solid var(--border);border-radius:9px;padding:.6rem .8rem;font-family:'DM Sans',sans-serif;font-size:.82rem;color:var(--ink);outline:none;transition:border-color .2s;margin-bottom:.5rem;background:var(--bg)}
.modal input:focus{border-color:var(--teal)}
.modal-err{font-size:.72rem;color:var(--red);margin-bottom:.5rem}
.modal-btns{display:flex;gap:.5rem}
.btn-primary{flex:1;background:var(--teal);color:#fff;border:none;border-radius:9px;padding:.6rem;font-family:'DM Sans',sans-serif;font-size:.8rem;font-weight:500;cursor:pointer;transition:background .15s}
.btn-primary:hover{background:var(--teal2)}
.btn-primary:disabled{background:var(--border);cursor:not-allowed;color:var(--ink3)}
.btn-secondary{background:var(--bg);color:var(--ink2);border:1px solid var(--border);border-radius:9px;padding:.6rem 1rem;font-family:'DM Sans',sans-serif;font-size:.8rem;cursor:pointer}
.pw-toggle{background:none;border:none;cursor:pointer;color:var(--ink3);position:absolute;right:.7rem;top:.55rem;line-height:0}
.pw-wrap{position:relative}
.pw-wrap input{padding-right:2.5rem}

/* Disclaimer footer */
.disclaimer{background:var(--ink);color:rgba(255,255,255,.5);font-size:.63rem;padding:.55rem 1.4rem;line-height:1.5;flex-shrink:0;display:flex;align-items:center;gap:.5rem;border-top:1px solid rgba(255,255,255,.05)}
.disclaimer a{color:rgba(255,255,255,.55);text-decoration:underline;cursor:pointer}

/* Scrollbar */
::-webkit-scrollbar{width:4px}
::-webkit-scrollbar-thumb{background:#d0d0d8;border-radius:10px}
`;

const SUMMARY_PROMPT = `You are an insurance policy analyst. Extract ONLY these fields from the document as JSON (no markdown, no backticks):
{
  "policyType": "health|auto|home|life|travel|other",
  "insurerName": "...",
  "policyNumber": "...",
  "holderName": "...",
  "coverageStart": "YYYY-MM-DD or null",
  "coverageEnd": "YYYY-MM-DD or null",
  "premiumAmount": "e.g. SGD 1,200/year or null",
  "sumInsured": "e.g. SGD 500,000 or null",
  "deductible": "...",
  "keyCoverages": ["...", "..."],
  "keyExclusions": ["...", "..."],
  "claimsContact": "...",
  "summaryText": "3-5 sentence plain-language summary of this policy"
}
Return ONLY valid JSON. If not an insurance doc, return {"policyType":"other","summaryText":"This does not appear to be an insurance document."}.`;

const COMPARE_PROMPT = (nA, nB) => `Compare these two insurance policy summaries. Return ONLY valid JSON:
{
  "sections":[{"title":"...","rows":[{"label":"...","old":"...","new":"...","status":"same|changed|added|removed"}]}],
  "verdict":"2-3 sentence overall assessment",
  "improvements":["..."],
  "regressions":["..."]
}
Sections: Coverage Basics, Coverage Limits, Costs & Deductibles, Exclusions, Claims.
Policy A = "${nA}" (old). Policy B = "${nB}" (new). Keep cell values under 12 words.`;

const TYPE_EMOJI = { health: "🏥", auto: "🚗", home: "🏠", life: "💚", travel: "✈️", other: "📄" };
const TYPE_CLASS = { health: "health", auto: "auto", home: "home", life: "life", travel: "travel", other: "other" };

export default function CoverWise() {
  const [tab, setTab] = useState("dashboard");
  const [policies, setPolicies] = useState(() => loadStored());
  const [activePolicyId, setActivePolicyId] = useState(null);
  const [messages, setMessages] = useState([]);
  const [input, setInput] = useState("");
  const [typing, setTyping] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [showDisclaimer, setShowDisclaimer] = useState(false);

  // Password modal state
  const [pwModal, setPwModal] = useState(null); // { arrayBuffer, filename, resolve, reject }
  const [pwValue, setPwValue] = useState("");
  const [pwShow, setPwShow] = useState(false);
  const [pwError, setPwError] = useState("");
  const [pwLoading, setPwLoading] = useState(false);

  // Compare state
  const [cmpA, setCmpA] = useState(null);
  const [cmpB, setCmpB] = useState(null);
  const [cmpRunning, setCmpRunning] = useState(false);
  const [cmpResult, setCmpResult] = useState(null);
  const slotARef = useRef();
  const slotBRef = useRef();

  const fileRef = useRef();
  const msgsEnd = useRef();

  // Persist on change
  useEffect(() => { saveStored(policies); }, [policies]);

  // ── Password modal helpers
  const askForPassword = (arrayBuffer, filename) =>
    new Promise((resolve, reject) => {
      setPwModal({ arrayBuffer, filename, resolve, reject });
      setPwValue(""); setPwError(""); setPwShow(false);
    });

  const handlePwSubmit = async () => {
    if (!pwModal) return;
    setPwLoading(true); setPwError("");
    try {
      await validatePdfPassword(pwModal.arrayBuffer, pwValue);
      pwModal.resolve({ buffer: pwModal.arrayBuffer, password: pwValue });
      setPwModal(null);
    } catch (e) {
      if (e.message === "WRONG_PASSWORD") setPwError("Incorrect password. Please try again.");
      else setPwError("Could not unlock PDF. " + e.message);
    } finally { setPwLoading(false); }
  };

  const handlePwCancel = () => {
    pwModal?.reject(new Error("CANCELLED"));
    setPwModal(null);
  };

  // ── File processing
  const processFile = useCallback(async (file, forCompare = null) => {
    if (!file) return;
    const isPdf = file.type === "application/pdf";
    const isImage = file.type.startsWith("image/");
    if (!isPdf && !isImage) { alert("Please upload a PDF or image."); return; }

    // contentBlocks: array of Claude content blocks to send
    let contentBlocks = [];

    if (isPdf) {
      const arrayBuffer = await file.arrayBuffer();
      let password = "";

      try {
        const status = await getPdfProtectionStatus(arrayBuffer);
        if (status === "password_needed") {
          try {
            const result = await askForPassword(arrayBuffer, file.name);
            password = result.password;
          } catch (e) {
            if (e.message === "CANCELLED") return;
            throw e;
          }
        }
      } catch { /* proceed without password if check fails */ }

      // Render PDF pages to images via canvas — works for both open and password-protected PDFs
      const pageImages = await pdfToImages(arrayBuffer, password);
      contentBlocks = pageImages.map(b64 => ({
        type: "image",
        source: { type: "base64", media_type: "image/jpeg", data: b64 },
      }));
    } else {
      const b64 = await toBase64(file);
      contentBlocks = [{ type: "image", source: { type: "base64", media_type: file.type, data: b64 } }];
    }

    if (forCompare) {
      const entry = { name: file.name, status: "processing" };
      forCompare === "A" ? setCmpA(entry) : setCmpB(entry);
      try {
        const raw = await callClaude({
          system: "Return ONLY valid JSON, no markdown. " + SUMMARY_PROMPT,
          messages: [{ role: "user", content: [...contentBlocks, { type: "text", text: "Analyse this insurance document." }] }],
        });
        const parsed = JSON.parse(raw.replace(/```json|```/g, "").trim());
        const ready = { name: file.name, status: "ready", parsed, summaryText: parsed.summaryText };
        forCompare === "A" ? setCmpA(ready) : setCmpB(ready);
      } catch { forCompare === "A" ? setCmpA({ name: file.name, status: "error" }) : setCmpB({ name: file.name, status: "error" }); }
      return;
    }

    // Advisor mode — add to list
    const id = `pol_${Date.now()}`;
    const tempEntry = { id, name: file.name, status: "processing", addedAt: new Date().toISOString() };
    setPolicies(p => [...p, tempEntry]);
    if (tab !== "advisor") setTab("advisor");

    try {
      const raw = await callClaude({
        system: "Return ONLY valid JSON, no markdown. " + SUMMARY_PROMPT,
        messages: [{ role: "user", content: [...contentBlocks, { type: "text", text: "Analyse this insurance document." }] }],
        maxTokens: 1200,
      });
      const parsed = JSON.parse(raw.replace(/```json|```/g, "").trim());
      const ready = { ...tempEntry, status: "ready", parsed, summaryText: parsed.summaryText };
      setPolicies(p => p.map(x => x.id === id ? ready : x));
    } catch (e) {
      setPolicies(p => p.map(x => x.id === id ? { ...x, status: "error" } : x));
    }
  }, [tab]);

  const removePolicy = (id) => {
    setPolicies(p => p.filter(x => x.id !== id));
    if (activePolicyId === id) setActivePolicyId(null);
  };

  // ── Chat
  const sendMsg = async (text) => {
    const t = text || input.trim();
    if (!t) return;
    setInput("");
    const updated = [...messages, { role: "user", content: t }];
    setMessages(updated);
    setTyping(true);
    setTimeout(() => msgsEnd.current?.scrollIntoView({ behavior: "smooth" }), 50);

    const readyPolicies = policies.filter(p => p.status === "ready");
    const context = readyPolicies.map(p => `[${p.name}]\n${p.summaryText}`).join("\n\n---\n\n");
    const sys = readyPolicies.length
      ? `You are an expert insurance advisor. The user has ${readyPolicies.length} insurance policy/policies on file. Answer based ONLY on these summaries:\n\n${context}\n\nBe specific, cite policy names, and flag if something is unclear.`
      : "You are a helpful insurance advisor. No policies uploaded yet — encourage the user to upload their documents.";

    try {
      const reply = await callClaude({ system: sys, messages: updated });
      setMessages(p => [...p, { role: "assistant", content: reply }]);
    } catch {
      setMessages(p => [...p, { role: "assistant", content: "Sorry, something went wrong. Please try again." }]);
    } finally {
      setTyping(false);
      setTimeout(() => msgsEnd.current?.scrollIntoView({ behavior: "smooth" }), 50);
    }
  };

  // ── Compare
  const runCompare = async () => {
    if (!cmpA?.summaryText || !cmpB?.summaryText) return;
    setCmpRunning(true); setCmpResult(null);
    try {
      const raw = await callClaude({
        system: "Return ONLY valid JSON, no markdown.",
        messages: [{ role: "user", content: `${COMPARE_PROMPT(cmpA.name, cmpB.name)}\n\nPolicy A:\n${JSON.stringify(cmpA.parsed)}\n\nPolicy B:\n${JSON.stringify(cmpB.parsed)}` }],
        maxTokens: 2000,
      });
      setCmpResult(JSON.parse(raw.replace(/```json|```/g, "").trim()));
    } catch { setCmpResult({ error: true }); }
    finally { setCmpRunning(false); }
  };

  // ── Dashboard helpers
  const readyPolicies = policies.filter(p => p.status === "ready");
  const expiringPolicies = readyPolicies.filter(p => {
    const d = daysUntil(p.parsed?.coverageEnd);
    return d !== null && d >= 0 && d <= 60;
  });
  const expiredPolicies = readyPolicies.filter(p => {
    const d = daysUntil(p.parsed?.coverageEnd);
    return d !== null && d < 0;
  });

  const expiryTag = (policy) => {
    const d = daysUntil(policy.parsed?.coverageEnd);
    if (d === null) return <span className="pc-tag">No expiry date</span>;
    if (d < 0) return <span className="pc-tag expiry-danger">⚠ Expired {Math.abs(d)}d ago</span>;
    if (d <= 30) return <span className="pc-tag expiry-danger">⚠ Expires in {d}d</span>;
    if (d <= 60) return <span className="pc-tag expiry-warn">Expires in {d}d</span>;
    return <span className="pc-tag expiry-ok">Valid until {policy.parsed.coverageEnd}</span>;
  };

  const hasReminders = expiringPolicies.length > 0 || expiredPolicies.length > 0;

  return (
    <>
      <style>{CSS}</style>

      {/* Password modal */}
      {pwModal && (
        <div className="modal-bg">
          <div className="modal">
            <h3><ILock size={18} /> Password-Protected PDF</h3>
            <p>This PDF is password-protected. Please enter the password to unlock it.</p>

            <div className="pw-wrap">
              <input
                type={pwShow ? "text" : "password"}
                placeholder="Enter PDF password…"
                value={pwValue}
                onChange={e => setPwValue(e.target.value)}
                onKeyDown={e => e.key === "Enter" && handlePwSubmit()}
                autoFocus
              />
              <button className="pw-toggle" onClick={() => setPwShow(s => !s)}><IEye size={15} /></button>
            </div>
            {pwError && <div className="modal-err">{pwError}</div>}
            <div className="modal-btns">
              <button className="btn-secondary" onClick={handlePwCancel}>Cancel</button>
              <button className="btn-primary" onClick={handlePwSubmit} disabled={!pwValue || pwLoading}>
                {pwLoading ? "Unlocking…" : "Unlock & Analyse"}
              </button>
            </div>
          </div>
        </div>
      )}

      <div className="app">
        {/* Header */}
        <header className="hdr">
          <span className="hdr-logo"><IShield size={22} /></span>
          <span className="hdr-title">CoverWise</span>
          <span className="hdr-sub">v3</span>
          <nav className="hdr-nav">
            <button className={`nav-btn ${tab === "dashboard" ? "active" : ""}`} onClick={() => setTab("dashboard")}>
              <IGrid size={14} /> Dashboard {hasReminders && <span className="notif-dot" />}
            </button>
            <button className={`nav-btn ${tab === "advisor" ? "active" : ""}`} onClick={() => setTab("advisor")}>
              <IChat size={14} /> Advisor
            </button>
            <button className={`nav-btn ${tab === "compare" ? "active" : ""}`} onClick={() => setTab("compare")}>
              <ICompare size={14} /> Compare
            </button>
          </nav>
        </header>

        <div className="body">
          {/* Sidebar */}
          <aside className="side">
            <div className="side-hd">
              <div className="side-lbl">My Policies ({readyPolicies.length})</div>
              <div
                className={`drop ${dragOver ? "on" : ""}`}
                onClick={() => fileRef.current.click()}
                onDragOver={e => { e.preventDefault(); setDragOver(true); }}
                onDragLeave={() => setDragOver(false)}
                onDrop={e => { e.preventDefault(); setDragOver(false); Array.from(e.dataTransfer.files).forEach(f => processFile(f)); }}
              >
                <IUpload size={20} />
                <p><strong>Drop or click</strong> to upload</p>
                <p className="hint">PDF (incl. password-protected) or image</p>
                <input type="file" ref={fileRef} accept=".pdf,image/*" multiple onChange={e => { Array.from(e.target.files).forEach(f => processFile(f)); e.target.value = ""; }} />
              </div>
            </div>
            <div className="doclist">
              {policies.length === 0 && (
                <div style={{ textAlign: "center", padding: "2rem 1rem", color: "var(--ink3)", fontSize: ".73rem" }}>
                  <IFile size={26} /><p style={{ marginTop: ".5rem" }}>No policies saved yet</p>
                  <p style={{ marginTop: ".3rem", fontSize: ".65rem" }}>Policies are saved in your browser</p>
                </div>
              )}
              {policies.map(p => {
                const d = daysUntil(p.parsed?.coverageEnd);
                const isExpiring = d !== null && d >= 0 && d <= 60;
                const isExpired = d !== null && d < 0;
                return (
                  <div
                    key={p.id}
                    className={`doc-item ${activePolicyId === p.id ? "active-doc" : ""} ${isExpiring ? "expiring" : ""} ${isExpired ? "expired" : ""}`}
                    onClick={() => { setActivePolicyId(p.id); setTab("advisor"); }}
                  >
                    <span className="doc-icon"><IFile size={15} /></span>
                    <div className="doc-inf">
                      <div className="doc-name" title={p.name}>{p.parsed?.policyType ? `${TYPE_EMOJI[p.parsed.policyType] || "📄"} ` : ""}{p.name}</div>
                      <div className="doc-meta">{p.parsed?.insurerName || (p.status === "processing" ? "Analysing…" : p.status === "error" ? "Error" : "—")}</div>
                      {p.status === "ready" && p.parsed?.coverageEnd && (
                        <div className={`doc-expiry ${isExpired ? "danger" : isExpiring ? "warn" : "ok"}`}>
                          {isExpired ? `⚠ Expired` : isExpiring ? `⚠ ${d}d left` : `✓ Valid`}
                        </div>
                      )}
                    </div>
                    {p.status === "processing"
                      ? <div className="spin" />
                      : <button className="doc-rm" onClick={e => { e.stopPropagation(); removePolicy(p.id); }}><ITrash size={13} /></button>}
                  </div>
                );
              })}
            </div>
            {policies.length > 0 && (
              <div style={{ padding: ".65rem 1rem", borderTop: "1px solid var(--border)", fontSize: ".62rem", color: "var(--ink3)", lineHeight: 1.45 }}>
                <IInfo size={11} style={{ display: "inline", marginRight: "3px" }} /> Policies are saved in your browser's local storage. They persist across refreshes but are device-specific.
              </div>
            )}
          </aside>

          {/* Main */}
          <div className="panel">
            {/* ── DASHBOARD ── */}
            {tab === "dashboard" && (
              <div className="dash">
                {/* Reminder banner */}
                {hasReminders && (
                  <div className="reminder-banner">
                    <span className="rb-icon"><IBell size={20} /></span>
                    <div>
                      <div className="rb-title">Policy Renewal Reminders</div>
                      <div className="rb-items">
                        {expiredPolicies.map(p => (
                          <div key={p.id} className="rb-item">
                            ⛔ <strong>{p.name}</strong> — expired {Math.abs(daysUntil(p.parsed?.coverageEnd))} days ago
                          </div>
                        ))}
                        {expiringPolicies.map(p => (
                          <div key={p.id} className="rb-item">
                            🔔 <strong>{p.name}</strong> — expires in {daysUntil(p.parsed?.coverageEnd)} days ({p.parsed?.coverageEnd})
                          </div>
                        ))}
                      </div>
                    </div>
                  </div>
                )}

                {/* Stats */}
                <div className="dash-top">
                  <div className="stat-card ok">
                    <div className="stat-num">{readyPolicies.length}</div>
                    <div className="stat-lbl">Active Policies</div>
                  </div>
                  <div className={`stat-card ${expiringPolicies.length > 0 ? "warn" : "ok"}`}>
                    <div className="stat-num">{expiringPolicies.length}</div>
                    <div className="stat-lbl">Expiring Soon (60d)</div>
                  </div>
                  <div className={`stat-card ${expiredPolicies.length > 0 ? "danger" : "ok"}`}>
                    <div className="stat-num">{expiredPolicies.length}</div>
                    <div className="stat-lbl">Expired</div>
                  </div>
                </div>

                {readyPolicies.length === 0 ? (
                  <div style={{ textAlign: "center", padding: "4rem 2rem", color: "var(--ink3)" }}>
                    <IShield size={40} />
                    <p style={{ marginTop: "1rem", fontFamily: "'Playfair Display',serif", fontSize: "1.1rem", color: "var(--ink2)" }}>No policies uploaded yet</p>
                    <p style={{ fontSize: ".8rem", marginTop: ".4rem" }}>Upload your insurance documents using the sidebar to get started.</p>
                  </div>
                ) : (
                  <>
                    {/* Expiring/expired first */}
                    {hasReminders && (
                      <div className="dash-section">
                        <div className="dash-sh"><IBell size={13} /> Needs Attention</div>
                        <div className="policy-cards">
                          {[...expiredPolicies, ...expiringPolicies].map(p => <PolicyCard key={p.id} p={p} expiryTag={expiryTag} />)}
                        </div>
                      </div>
                    )}
                    <div className="dash-section">
                      <div className="dash-sh"><ICheck size={13} /> All Policies</div>
                      <div className="policy-cards">
                        {readyPolicies.map(p => <PolicyCard key={p.id} p={p} expiryTag={expiryTag} />)}
                      </div>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* ── ADVISOR ── */}
            {tab === "advisor" && (
              <>
                {messages.length === 0 ? (
                  <div className="chat-wrap">
                    <div className="welcome">
                      <div className="welcome-ico"><IChat size={22} /></div>
                      <h2>Ask about your coverage</h2>
                      <p>Your {readyPolicies.length} saved {readyPolicies.length === 1 ? "policy is" : "policies are"} loaded automatically — no need to re-upload.</p>
                      {readyPolicies.length > 0 && (
                        <div className="chips">
                          {["What are all my policies?", "Which policies expire soonest?", "Am I covered for hospitalisation?", "What's my total annual premium?", "What are my main exclusions?"].map(s => (
                            <button key={s} className="chip" onClick={() => sendMsg(s)}>{s}</button>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="chat-wrap">
                    {messages.map((m, i) => (
                      <div key={i} className={`msg ${m.role}`}>
                        <div className="msg-av">{m.role === "user" ? "You" : "AI"}</div>
                        <div className="msg-bub">{m.content}</div>
                      </div>
                    ))}
                    {typing && (
                      <div className="msg assistant">
                        <div className="msg-av">AI</div>
                        <div className="msg-bub"><div className="typing"><span /><span /><span /></div></div>
                      </div>
                    )}
                    <div ref={msgsEnd} />
                  </div>
                )}
                <div className="input-bar">
                  <div className="input-row">
                    <textarea
                      rows={1} value={input}
                      placeholder={readyPolicies.length > 0 ? `Ask about your ${readyPolicies.length} saved policies…` : "Upload a policy first…"}
                      onChange={e => setInput(e.target.value)}
                      onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); sendMsg(); } }}
                    />
                    <button className="send-btn" onClick={() => sendMsg()} disabled={!input.trim() || typing}><ISend size={14} /></button>
                  </div>
                </div>
              </>
            )}

            {/* ── COMPARE ── */}
            {tab === "compare" && (
              <div className="compare-shell">
                {!cmpRunning && !cmpResult && (
                  <div className="cmp-setup">
                    <h2>Policy Comparison</h2>
                    <p>Upload or select two policies for a detailed side-by-side breakdown of changes.</p>
                    <div className="cmp-slot-row">
                      <div className={`cmp-slot ${cmpA?.status === "ready" ? "filled-a" : ""}`} onClick={() => slotARef.current.click()}>
                        <span className="cmp-slot-lbl a">① Old Policy</span>
                        {cmpA ? <><span className="cmp-slot-name">{cmpA.name}</span><span className="cmp-slot-st">{cmpA.status === "processing" ? "Analysing…" : cmpA.status === "ready" ? "✓ Ready" : "Error"}</span></> : <span style={{ fontSize: ".72rem", color: "var(--ink3)" }}>Click to upload</span>}
                        <input type="file" ref={slotARef} accept=".pdf,image/*" onChange={e => { if (e.target.files[0]) processFile(e.target.files[0], "A"); e.target.value = ""; }} />
                      </div>
                      <div className={`cmp-slot ${cmpB?.status === "ready" ? "filled-b" : ""}`} onClick={() => slotBRef.current.click()}>
                        <span className="cmp-slot-lbl b">② New Policy</span>
                        {cmpB ? <><span className="cmp-slot-name">{cmpB.name}</span><span className="cmp-slot-st">{cmpB.status === "processing" ? "Analysing…" : cmpB.status === "ready" ? "✓ Ready" : "Error"}</span></> : <span style={{ fontSize: ".72rem", color: "var(--ink3)" }}>Click to upload</span>}
                        <input type="file" ref={slotBRef} accept=".pdf,image/*" onChange={e => { if (e.target.files[0]) processFile(e.target.files[0], "B"); e.target.value = ""; }} />
                      </div>
                    </div>
                    <button className="run-cmp-btn" onClick={runCompare} disabled={cmpA?.status !== "ready" || cmpB?.status !== "ready"}>
                      <ICompare size={15} /> Run Comparison
                    </button>
                    {(cmpA || cmpB) && <button onClick={() => { setCmpA(null); setCmpB(null); setCmpResult(null); }} style={{ background: "none", border: "none", fontSize: ".72rem", color: "var(--ink3)", cursor: "pointer" }}>Clear</button>}
                  </div>
                )}
                {cmpRunning && (
                  <div className="cmp-running">
                    <div className="pulse-ring"><ICompare size={22} /></div>
                    <p>Comparing policies…</p>
                  </div>
                )}
                {cmpResult && !cmpRunning && (
                  <div className="cmp-results">
                    <div style={{ display: "flex", justifyContent: "flex-end" }}>
                      <button onClick={() => { setCmpResult(null); setCmpA(null); setCmpB(null); }} style={{ background: "none", border: "1px solid var(--border)", borderRadius: "8px", padding: ".3rem .75rem", fontSize: ".72rem", color: "var(--ink2)", cursor: "pointer" }}>← New comparison</button>
                    </div>
                    <div className="cmp-hdr-row">
                      <div className="cmp-col-h a"><div>① Old Policy</div><div className="cf">{cmpA?.name}</div></div>
                      <div className="cmp-col-h b"><div>② New Policy</div><div className="cf">{cmpB?.name}</div></div>
                    </div>
                    {cmpResult.sections?.map((sec, si) => (
                      <div key={si} className="cmp-sec">
                        <div className="cmp-sec-t">{sec.title}</div>
                        {sec.rows?.map((row, ri) => (
                          <div key={ri} className="cmp-row">
                            <div className={`cmp-cell ${row.status !== "same" ? "ch-a" : ""}`}>
                              <div className="cmp-rl">{row.label}</div>
                              {row.status !== "same" && <span className={`badge ${row.status === "added" ? "removed" : row.status}`}>{row.status === "added" ? "removed" : row.status}</span>}
                              <div>{row.old}</div>
                            </div>
                            <div className={`cmp-cell ${row.status !== "same" ? "ch-b" : ""}`}>
                              <div className="cmp-rl">{row.label}</div>
                              {row.status !== "same" && <span className={`badge ${row.status}`}>{row.status}</span>}
                              <div>{row.new}</div>
                            </div>
                          </div>
                        ))}
                      </div>
                    ))}
                    <div className="verdict-box">
                      <div className="vt">Overall Assessment</div>
                      <div className="vbody">{cmpResult.verdict}</div>
                      <div className="vtags">
                        {cmpResult.improvements?.map((x, i) => <span key={i} className="vtag good">✓ {x}</span>)}
                        {cmpResult.regressions?.map((x, i) => <span key={i} className="vtag bad">✗ {x}</span>)}
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Disclaimer footer */}
        <footer className="disclaimer">
          <IInfo size={11} />
          <span>
            <strong style={{ color: "rgba(255,255,255,.7)" }}>Data & Privacy:</strong> Your policy documents are sent directly to the Anthropic API for analysis. Only the extracted text summary is stored — in your browser's local storage only, never on any external server. Raw document files are not retained. API interactions are subject to{" "}
            <a href="https://www.anthropic.com/legal/privacy" target="_blank" rel="noopener noreferrer">Anthropic's Privacy Policy</a>
            {" "}(API logs retained for 7 days, never used for model training).
            All advice is informational only — always verify coverage with your insurer.{" "}
            <span style={{ cursor: "pointer", textDecoration: "underline" }} onClick={() => setShowDisclaimer(s => !s)}>
              {showDisclaimer ? "Hide details ▲" : "Learn more ▼"}
            </span>
          </span>
        </footer>

        {showDisclaimer && (
          <div style={{ background: "#111118", color: "rgba(255,255,255,.55)", fontSize: ".62rem", padding: ".75rem 1.4rem 1rem", lineHeight: 1.65, borderTop: "1px solid rgba(255,255,255,.05)", flexShrink: 0 }}>
            <strong style={{ color: "rgba(255,255,255,.7)", display: "block", marginBottom: ".35rem" }}>Full Data Handling Disclosure</strong>
            <p style={{ marginBottom: ".3rem" }}>① <strong style={{ color: "rgba(255,255,255,.6)" }}>What is sent to Anthropic:</strong> When you upload a document, its contents (as base64-encoded data) are transmitted to Anthropic's API endpoint (<code style={{ background: "rgba(255,255,255,.08)", padding: "1px 4px", borderRadius: "3px" }}>api.anthropic.com</code>) for analysis. This is a direct browser-to-API call — no intermediary server is involved.</p>
            <p style={{ marginBottom: ".3rem" }}>② <strong style={{ color: "rgba(255,255,255,.6)" }}>What is stored locally:</strong> Only the AI-extracted text summary (policy type, dates, coverage details) is saved in your browser's localStorage. The original document binary is never stored. You can clear this data at any time by clicking the delete icon next to any policy, or clearing your browser's local storage.</p>
            <p style={{ marginBottom: ".3rem" }}>③ <strong style={{ color: "rgba(255,255,255,.6)" }}>Anthropic API data policy:</strong> Per Anthropic's commercial API terms, API inputs and outputs are retained for 7 days for abuse monitoring, then permanently deleted. Your data is never used to train AI models. For enterprise zero-data-retention options, visit anthropic.com.</p>
            <p style={{ marginBottom: ".3rem" }}>④ <strong style={{ color: "rgba(255,255,255,.6)" }}>Password-protected PDFs:</strong> PDF passwords are used locally in your browser via the PDF.js library to decrypt the file before sending. Your password is never transmitted to any server.</p>
            <p>⑤ <strong style={{ color: "rgba(255,255,255,.6)" }}>Limitation of liability:</strong> CoverWise is an AI-assisted tool for informational purposes only. It does not constitute financial, legal, or insurance advice. Always refer to your official policy documents and consult your insurer or a licensed financial adviser for coverage decisions.</p>
          </div>
        )}
      </div>
    </>
  );
}

function PolicyCard({ p, expiryTag }) {
  const d = daysUntil(p.parsed?.coverageEnd);
  const isExpired = d !== null && d < 0;
  const isExpiring = d !== null && d >= 0 && d <= 60;
  const cls = isExpired ? "expired" : isExpiring ? "expiring" : "ok";
  const typeKey = p.parsed?.policyType || "other";
  return (
    <div className={`policy-card ${cls}`}>
      <div className={`pc-icon ${TYPE_CLASS[typeKey] || "other"}`}>{TYPE_EMOJI[typeKey] || "📄"}</div>
      <div className="pc-body">
        <div className="pc-name">{p.name}</div>
        <div className="pc-type">{p.parsed?.insurerName || "—"} · {p.parsed?.policyType || "unknown"}</div>
        <div className="pc-meta">
          {p.parsed?.policyNumber && <span className="pc-tag">#{p.parsed.policyNumber}</span>}
          {p.parsed?.premiumAmount && <span className="pc-tag">{p.parsed.premiumAmount}</span>}
          {p.parsed?.sumInsured && <span className="pc-tag">Sum: {p.parsed.sumInsured}</span>}
          {expiryTag(p)}
        </div>
        {p.parsed?.summaryText && (
          <div style={{ fontSize: ".72rem", color: "var(--ink2)", marginTop: ".5rem", lineHeight: 1.55 }}>
            {p.parsed.summaryText.slice(0, 160)}{p.parsed.summaryText.length > 160 ? "…" : ""}
          </div>
        )}
      </div>
    </div>
  );
}
