import { useState, useEffect, useRef, useCallback, useMemo } from "react";

// ─────────────────────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────────────────────
const APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbzq45DZhU5YMlDA4A-bFnqD-RLC5RY7vONH-LnQgPLUrMRmo24jXuSPzTj7pTCVCedV/exec";
const CLAUDE_API_URL  = "https://api.anthropic.com/v1/messages";
const TIME_PER_Q      = 45;
const MAX_TAB         = 3;
const ALLOW_RETRY     = false;

// ── Claude API Key ── admin/tutor sets this once; stored in sessionStorage
const getApiKey = () => (typeof sessionStorage !== "undefined" ? sessionStorage.getItem("eh_api_key") || "" : "");
const saveApiKey = (k) => { if (typeof sessionStorage !== "undefined") sessionStorage.setItem("eh_api_key", k); };

const CREDIT_EVENTS = {
  exam_complete_A: 50, exam_complete_B: 35, exam_complete_C: 20, exam_complete_F: 5,
  first_exam: 25, perfect_score: 100, streak_3: 30, profile_complete: 10,
};

// ─────────────────────────────────────────────────────────────
// UTILITIES
// ─────────────────────────────────────────────────────────────
const gradeShortAnswer = (u, c) => u.trim().toLowerCase() === c.trim().toLowerCase();

function calcScore(questions, answers) {
  return questions.reduce((s, q) => {
    const ans = answers[q.id] || "";
    const ok  = q.type === "mcq" ? ans === q.answer : gradeShortAnswer(ans, q.answer);
    return s + (ok ? Number(q.marks) : 0);
  }, 0);
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function fmtTime(s) {
  return `${Math.floor(s/60).toString().padStart(2,"0")}:${(s%60).toString().padStart(2,"0")}`;
}

function genPwd() {
  const u="ABCDEFGHJKLMNPQRSTUVWXYZ",l="abcdefghjkmnpqrstuvwxyz",d="23456789",sp="#$@!";
  const pick = s => s[Math.floor(Math.random()*s.length)];
  return [pick(u),pick(l),pick(d),pick(sp),...Array.from({length:4},()=>pick(u+l+d))].sort(()=>Math.random()-.5).join("");
}

function genUsername(name) {
  return name.split(" ")[0].toLowerCase().replace(/[^a-z]/g,"") + Math.floor(100+Math.random()*900);
}

const isPast = d => new Date(d) < new Date();
const daysLeft = d => Math.ceil((new Date(d)-new Date())/86400000);

function subjectMatchesStudent(subj, grade, syllabus) {
  const sg = subj.grades  ? subj.grades.split(",").map(x=>x.trim()).filter(Boolean)  : [];
  const ss = subj.syllabi ? subj.syllabi.split(",").map(x=>x.trim()).filter(Boolean) : [];
  return (sg.length===0||sg.includes(grade)) && (ss.length===0||ss.includes(syllabus));
}

function gradeColor(pct) {
  if (pct >= 90) return "#10d67c";
  if (pct >= 70) return "#3b6ef5";
  if (pct >= 50) return "#f0a742";
  return "#ff3d5a";
}

function gradeLetter(pct) {
  return pct>=90?"A":pct>=70?"B":pct>=50?"C":"F";
}

async function apiFetch(type) {
  const res  = await fetch(`${APPS_SCRIPT_URL}?type=${type}`);
  const data = await res.json();
  return data.data || [];
}

async function apiPost(payload) {
  const body = Object.entries(payload)
    .map(([k,v]) => {
      const val = Array.isArray(v) ? v.join(",") : v==null ? "" : String(v);
      return encodeURIComponent(k)+"="+encodeURIComponent(val);
    }).join("&");
  try {
    await fetch(APPS_SCRIPT_URL, { method:"POST", mode:"no-cors",
      headers:{"Content-Type":"application/x-www-form-urlencoded"}, body });
  } catch(err) { console.error("apiPost failed:",err); }
}

// ─────────────────────────────────────────────────────────────
// AI QUESTION GENERATION (Claude API via proxy)
// ─────────────────────────────────────────────────────────────
async function generateQuestionsWithAI({ prompt, subject, grade, syllabus, chapter, examType, count, difficulty, tutorName }) {
  const systemPrompt = `You are an expert exam question creator for Sri Lankan students.
Create ${count} exam questions for: Subject: ${subject}, Grade: ${grade}, Syllabus: ${syllabus}, Chapter/Topic: ${chapter||"general"}, Type: ${examType||"mixed"}, Difficulty: ${difficulty||"medium"}.
Tutor instruction: ${prompt}

CRITICAL: Return ONLY a valid JSON array with NO markdown, NO extra text. Format:
[{"type":"mcq","question":"...","option_a":"...","option_b":"...","option_c":"...","option_d":"...","answer":"exact option text","marks":2,"difficulty":"medium","chapter":"${chapter||""}"},
 {"type":"short","question":"...","answer":"...","marks":3,"difficulty":"medium","chapter":"${chapter||""}"}]

Rules:
- MCQ: 4 unique options, answer must exactly match one option
- Short: concise correct answer
- Vary difficulty: easy/medium/hard
- Relevant to ${grade} Sri Lankan curriculum
- No duplicate questions`;

  const apiKey = getApiKey();
  if (!apiKey) throw new Error("Claude API key not configured. Go to Settings tab to add your key.");
  const res = await fetch(CLAUDE_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-api-key": apiKey, "anthropic-version": "2023-06-01", "anthropic-dangerous-direct-browser-access": "true" },
    body: JSON.stringify({
      model: "claude-sonnet-4-20250514",
      max_tokens: 4000,
      system: systemPrompt,
      messages: [{ role: "user", content: `Generate ${count} questions now.` }]
    })
  });
  const data = await res.json();
  const text = data.content?.[0]?.text || "[]";
  const clean = text.replace(/```json|```/g,"").trim();
  return JSON.parse(clean);
}

async function generateFeedbackWithAI({ studentName, examTitle, subject, grade, score, total, questions, answers }) {
  const pct = Math.round(score/total*100);
  const wrongQs = questions.filter(q => {
    const ans = answers[q.id]||"";
    return !(q.type==="mcq" ? ans===q.answer : gradeShortAnswer(ans,q.answer));
  });
  const wrongSummary = wrongQs.slice(0,5).map(q=>`Q: ${q.question.slice(0,60)} | Correct: ${q.answer}`).join("\n");

  const apiKey2 = getApiKey();
  if (!apiKey2) throw new Error("Claude API key not configured.");
  const res = await fetch(CLAUDE_API_URL, {
    method:"POST",
    headers:{"Content-Type":"application/json","x-api-key":apiKey2,"anthropic-version":"2023-06-01","anthropic-dangerous-direct-browser-access":"true"},
    body: JSON.stringify({
      model:"claude-sonnet-4-20250514",
      max_tokens:800,
      messages:[{ role:"user", content:
        `Student: ${studentName}, Exam: ${examTitle}, Subject: ${subject}, Grade: ${grade}
Score: ${score}/${total} (${pct}%)
Missed questions:\n${wrongSummary||"None — perfect!"}

Write a warm, encouraging 3-paragraph feedback (150 words max):
1. Acknowledge performance with specific praise
2. Point out 2-3 weak areas to focus on (from wrong questions)
3. Give 2 actionable study tips

Be personal, motivating, Sri Lankan context-aware. No bullet points. Plain paragraphs only.`
      }]
    })
  });
  const data = await res.json();
  return data.content?.[0]?.text || "Great effort! Keep studying and you'll improve.";
}

// ─────────────────────────────────────────────────────────────
// GLOBAL STYLES
// ─────────────────────────────────────────────────────────────
const GS = () => (
  <style>{`
/* ================================================================
   EXAMHUB — PREMIUM MINIMALIST THEME
   Aesthetic: Editorial dark. Warm charcoal, aged ivory, single
   copper accent. Rooted in print tradition — Bodoni meets
   a modern instrument panel.
   Fonts: Playfair Display (display) · DM Sans (body) · IBM Plex Mono (mono)
   ================================================================ */

@import url('https://fonts.googleapis.com/css2?family=Playfair+Display:ital,wght@0,400;0,500;0,600;0,700;1,400;1,500&family=DM+Sans:wght@300;400;500;600&family=IBM+Plex+Mono:wght@400;500&display=swap');

/* ── TOKENS ──────────────────────────────────────────────────── */
:root {

  /* Base Backgrounds */
  --bg:       #0f172a;   /* deep academic navy */
  --surface:  #111827;   /* main cards */
  --surface2: #1f2937;   /* elevated panels */
  --surface3: #273449;   /* hover surfaces */
  --surface4: #334155;   /* strong surfaces */

  /* Borders */
  --border:   #1f2937;
  --border2:  #334155;
  --border3:  #475569;

  /* Typography */
  --text:     #f8fafc;   /* primary text */
  --text2:    #cbd5e1;   /* secondary */
  --text3:    #94a3b8;   /* muted */
  --text4:    #64748b;   /* disabled */

  /* Accent (Academic Gold) */
  --accent:       #fbbf24;
  --accent2:      #f59e0b;
  --accent-soft:  rgba(251, 191, 36, 0.12);
  --accent-dim:   #1f1a0a;
  --accent-b:     #7c5a00;

  /* Semantic Feedback */

  /* Success (marks, completed exams) */
  --green:     #22c55e;
  --green-dim: #052e16;
  --green-b:   #166534;

  /* Error (wrong answer / rejected) */
  --red:       #ef4444;
  --red-dim:   #2a0c0c;
  --red-b:     #7f1d1d;

  /* Warning (time running out) */
  --amber:     #f59e0b;

  /* Info */
  --indigo:    #6366f1;
  --violet:    #8b5cf6;
  --cyan:      #06b6d4;

  /* Role Colors */

  /* Tutor */
  --tutor:     #22d3ee;
  --tutor-dim: #062b33;
  --tutor-b:   #155e75;

  /* Radius */
  --r-xs: 3px;
  --r-sm: 6px;
  --r:    10px;
  --r-lg: 14px;

  /* Spacing unit */
  --sp: 8px;
}

/* ── RESET ───────────────────────────────────────────────────── */
*, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
html { scroll-behavior: smooth; }

body {
  font-family: 'DM Sans', sans-serif;
  background: var(--bg);
  color: var(--text);
  min-height: 100vh;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  /* Subtle warm vignette — like candlelight from above */
  background-image:
    radial-gradient(ellipse 100% 50% at 50% 0%,   rgba(200,146,74,.05) 0%, transparent 60%),
    radial-gradient(ellipse 60%  60% at 15% 80%,  rgba(14,12,9,.8)     0%, transparent 70%);
}

input, textarea, select, button { font-family: 'DM Sans', sans-serif; }
input:focus, textarea:focus, select:focus { outline: none; }

/* Fine hairline scrollbar */
::-webkit-scrollbar { width: 3px; height: 3px; }
::-webkit-scrollbar-track { background: transparent; }
::-webkit-scrollbar-thumb { background: var(--border2); border-radius: 2px; }
::-webkit-scrollbar-thumb:hover { background: var(--accent); }

/* ── ANIMATIONS ──────────────────────────────────────────────── */
@keyframes fadeUp   { from { opacity: 0; transform: translateY(12px); } to { opacity: 1; transform: translateY(0); } }
@keyframes slideIn  { from { opacity: 0; transform: translateX(14px); } to { opacity: 1; transform: translateX(0); } }
@keyframes spin     { to   { transform: rotate(360deg); } }
@keyframes shake    { 0%,100% { transform: translateX(0); } 30% { transform: translateX(-6px); } 70% { transform: translateX(6px); } }
@keyframes blink    { 0%,100% { opacity: 1; } 50% { opacity: 0.2; } }
@keyframes popIn    { from { opacity: 0; transform: scale(0.95); } to { opacity: 1; transform: scale(1); } }

/* Refined shimmer — more subtle than a neon sweep */
@keyframes shimmer  {
  from { background-position: -200% 0; }
  to   { background-position:  200% 0; }
}

/* Credit float */
@keyframes creditPop {
  0%   { opacity: 0; transform: translateY(6px)  scale(0.9); }
  40%  { opacity: 1; transform: translateY(-2px)  scale(1.04); }
  100% { opacity: 0; transform: translateY(-18px) scale(1); }
}

/* ── CARD ────────────────────────────────────────────────────── */
.card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--r);
  position: relative;
  overflow: hidden;
  transition: border-color .22s, box-shadow .22s;
}

/* Faint engraved top rule — like a letterpress indent */
.card::before {
  content: '';
  position: absolute;
  top: 0; left: 0; right: 0;
  height: 1px;
  background: linear-gradient(90deg,
    transparent 0%,
    rgba(200,146,74,.12) 30%,
    rgba(200,146,74,.22) 50%,
    rgba(200,146,74,.12) 70%,
    transparent 100%);
  pointer-events: none;
  z-index: 1;
}

.card-hover:hover {
  border-color: var(--border3);
  box-shadow: 0 6px 32px rgba(0,0,0,.55), 0 0 0 1px rgba(200,146,74,.06);
  transform: translateY(-1px);
}

/* ── BUTTONS ─────────────────────────────────────────────────── */

/* Primary — copper foil press */
.btn-primary {
  background: var(--accent);
  border: none;
  border-radius: var(--r-sm);
  color: #0e0d0b;
  font-weight: 600;
  font-size: 13px;
  letter-spacing: .025em;
  cursor: pointer;
  position: relative;
  overflow: hidden;
  transition: transform .12s, box-shadow .18s, background .18s;
  box-shadow:
    0 1px 8px  rgba(200,146,74,.30),
    0 1px 3px  rgba(0,0,0,.55),
    inset 0 1px 0 rgba(255,255,255,.18);
}

.btn-primary::after {
  content: '';
  position: absolute;
  inset: 0;
  background: linear-gradient(180deg, rgba(255,255,255,.12) 0%, transparent 55%);
  pointer-events: none;
}

.btn-primary:hover:not(:disabled) {
  background: var(--accent2);
  transform: translateY(-1px);
  box-shadow: 0 4px 18px rgba(200,146,74,.40), 0 2px 6px rgba(0,0,0,.55);
}
.btn-primary:active:not(:disabled) { transform: translateY(0); }
.btn-primary:disabled { opacity: .28; cursor: not-allowed; transform: none; box-shadow: none; }

/* Ghost — engraved border */
.btn-ghost {
  background: transparent;
  border: 1px solid var(--border2);
  border-radius: var(--r-sm);
  color: var(--text2);
  font-weight: 500;
  font-size: 13px;
  letter-spacing: .01em;
  cursor: pointer;
  transition: border-color .15s, color .15s, background .15s;
}
.btn-ghost:hover  { border-color: var(--accent); color: var(--accent); background: var(--accent-soft); }
.btn-ghost:active { background: rgba(200,146,74,.14); }

/* Tutor — teal pressed */
.btn-tutor {
  background: var(--tutor);
  border: none;
  border-radius: var(--r-sm);
  color: #060e10;
  font-weight: 600;
  font-size: 13px;
  cursor: pointer;
  transition: transform .12s, box-shadow .18s;
  box-shadow: 0 1px 8px rgba(106,180,184,.22), 0 1px 3px rgba(0,0,0,.55);
}
.btn-tutor:hover:not(:disabled) { transform: translateY(-1px); box-shadow: 0 4px 18px rgba(106,180,184,.32); }
.btn-tutor:disabled { opacity: .28; cursor: not-allowed; transform: none; }

/* Danger */
.btn-danger {
  background: transparent;
  border: 1px solid var(--red-b);
  border-radius: var(--r-sm);
  color: var(--red);
  font-weight: 500;
  font-size: 12px;
  cursor: pointer;
  transition: all .15s;
  padding: 5px 12px;
}
.btn-danger:hover { background: var(--red-dim); border-color: var(--red); }

/* ── TAGS ────────────────────────────────────────────────────── */
.tag {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  padding: 2px 7px;
  border-radius: var(--r-xs);
  font-size: 9.5px;
  font-weight: 500;
  font-family: 'IBM Plex Mono', monospace;
  text-transform: uppercase;
  letter-spacing: .09em;
}
.tag-ol       { background: #0a1208; color: var(--green);  border: 1px solid var(--green-b); }
.tag-al       { background: #0c0e1c; color: var(--indigo); border: 1px solid #202548; }
.tag-local    { background: #080e10; color: var(--cyan);   border: 1px solid #183438; }
.tag-edexcel  { background: #080e18; color: #8ab0d8;       border: 1px solid #1a2e50; }
.tag-cambridge{ background: #120808; color: #c89898;       border: 1px solid #3a1818; }
.tag-tutor    { background: var(--tutor-dim); color: var(--tutor); border: 1px solid var(--tutor-b); }
.tag-admin    { background: #100c1e; color: var(--violet); border: 1px solid #281848; }
.tag-ai       { background: #0a1208; color: #6ab58a;       border: 1px solid #1e4028; }

/* ── FORM CONTROLS ───────────────────────────────────────────── */
.input {
  width: 100%;
  padding: 10px 14px;
  background: var(--surface2);
  border: 1px solid var(--border);
  border-radius: var(--r-sm);
  color: var(--text);
  font-size: 13.5px;
  transition: border-color .16s, box-shadow .16s, background .16s;
}
.input::placeholder { color: var(--text4); }
.input:hover:not(:focus) { border-color: var(--border2); }
.input:focus {
  border-color: var(--accent);
  background: var(--surface3);
  box-shadow: 0 0 0 3px rgba(200,146,74,.10), inset 0 1px 3px rgba(0,0,0,.3);
}

.select {
  width: 100%;
  padding: 10px 34px 10px 14px;
  background: var(--surface2);
  border: 1px solid var(--border);
  border-radius: var(--r-sm);
  color: var(--text);
  font-size: 13.5px;
  cursor: pointer;
  -webkit-appearance: none;
  appearance: none;
  transition: border-color .16s, box-shadow .16s;
  /* Warm chevron */
  background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6'%3E%3Cpath d='M1 1l4 4 4-4' stroke='%235c5444' stroke-width='1.5' stroke-linecap='round' stroke-linejoin='round' fill='none'/%3E%3C/svg%3E");
  background-repeat: no-repeat;
  background-position: right 14px center;
}
.select:hover { border-color: var(--border2); }
.select:focus { border-color: var(--accent); box-shadow: 0 0 0 3px rgba(200,146,74,.10); }
.select option { background: var(--surface2); color: var(--text); }

/* Label — spaced mono caps, aged gold */
.label {
  display: block;
  color: var(--text3);
  font-size: 10px;
  font-weight: 500;
  font-family: 'IBM Plex Mono', monospace;
  margin-bottom: 6px;
  text-transform: uppercase;
  letter-spacing: .12em;
}

.field { display: flex; flex-direction: column; gap: 0; }

/* ── CREDIT POP ──────────────────────────────────────────────── */
.credit-pop {
  position: fixed;
  pointer-events: none;
  z-index: 9999;
  font-weight: 600;
  font-size: 16px;
  font-family: 'IBM Plex Mono', monospace;
  color: var(--accent);
  text-shadow: 0 0 16px rgba(200,146,74,.45);
  animation: creditPop 2s ease forwards;
}

/* ── TAB NAV ─────────────────────────────────────────────────── */
.tab-nav {
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  display: flex;
  overflow-x: auto;
  scrollbar-width: none;
  padding: 0 4px;
}
.tab-nav::-webkit-scrollbar { display: none; }

.tab-btn {
  flex-shrink: 0;
  position: relative;
  padding: 14px 18px;
  background: none;
  border: none;
  cursor: pointer;
  font-size: 11.5px;
  font-weight: 500;
  font-family: 'DM Sans', sans-serif;
  letter-spacing: .025em;
  transition: color .15s;
  white-space: nowrap;
}

/* Hairline underline grows from center */
.tab-btn::after {
  content: '';
  position: absolute;
  bottom: -1px;
  left: 50%; right: 50%;
  height: 1px;
  background: var(--accent);
  transition: left .2s ease, right .2s ease;
}
.tab-btn.active::after { left: 14px; right: 14px; }
.tab-btn.active         { color: var(--accent); font-weight: 600; }
.tab-btn:not(.active)   { color: var(--text3); }
.tab-btn:hover:not(.active) { color: var(--text2); }

/* ── APP HEADER ──────────────────────────────────────────────── */
.app-header {
  background: var(--surface);
  border-bottom: 1px solid var(--border);
  padding: 14px 28px;
  display: flex;
  justify-content: space-between;
  align-items: center;
  position: sticky;
  top: 0;
  z-index: 100;
  /* Subtle warmth bleeding down from header */
  box-shadow: 0 1px 0 var(--border), 0 4px 24px rgba(0,0,0,.45);
}

/* ── SECTION HEADING ─────────────────────────────────────────── */
.sec-title {
  font-family: 'Playfair Display', serif;
  font-size: 11px;
  font-weight: 400;
  font-style: italic;
  letter-spacing: .06em;
  text-transform: uppercase;
  color: var(--text3);
  margin-bottom: 16px;
}

/* ── STAT CARD ───────────────────────────────────────────────── */
.stat-card {
  background: var(--surface);
  border: 1px solid var(--border);
  border-radius: var(--r);
  padding: 20px 22px;
  transition: border-color .2s, box-shadow .2s;
  position: relative;
  overflow: hidden;
}
.stat-card::before {
  content: '';
  position: absolute;
  top: 0; left: 0; right: 0; height: 1px;
  background: linear-gradient(90deg, transparent, rgba(200,146,74,.15), transparent);
}
.stat-card:hover { border-color: var(--border3); box-shadow: 0 4px 24px rgba(0,0,0,.5); }

/* ── LEADERBOARD ROW ─────────────────────────────────────────── */
.lb-row {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 14px;
  border-radius: var(--r-sm);
  transition: background .15s;
}
.lb-row:hover { background: var(--surface3); }

/* ── AI SKELETON SHIMMER ─────────────────────────────────────── */
.ai-loading {
  background: linear-gradient(90deg,
    var(--surface)  25%,
    var(--surface3) 50%,
    var(--surface)  75%);
  background-size: 200% 100%;
  animation: shimmer 1.8s ease-in-out infinite;
  border-radius: var(--r-sm);
}

/* ── PROGRESS BAR ────────────────────────────────────────────── */
.prog-bar  { height: 4px; background: var(--border); border-radius: 2px; overflow: hidden; }
.prog-fill { height: 100%; border-radius: 2px; transition: width .9s cubic-bezier(.4,0,.2,1); }

/* ── NOTIFICATION DOT ────────────────────────────────────────── */
.notif-dot {
  width: 6px; height: 6px;
  background: var(--accent);
  border-radius: 50%;
  position: absolute;
  top: -2px; right: -2px;
  animation: blink 2.4s infinite;
}

/* ── INLINE EDIT DRAWER ──────────────────────────────────────── */
.drawer {
  background: var(--surface2);
  border: 1px solid var(--accent);
  border-top: none;
  border-radius: 0 0 var(--r) var(--r);
  padding: 20px 22px;
  animation: fadeUp .2s ease;
  /* Narrow strip of copper bleed at the seam */
  box-shadow: inset 0 2px 0 rgba(200,146,74,.08);
}

/* ── EMPTY STATE ─────────────────────────────────────────────── */
.empty         { padding: 56px 28px; text-align: center; }
.empty .ei     { font-size: 40px; margin-bottom: 16px; filter: grayscale(.5) brightness(.7); }
.empty h3      { font-family: 'Playfair Display', serif; font-size: 17px; font-style: italic; color: var(--text2); margin-bottom: 8px; }
.empty p       { font-size: 13px; color: var(--text3); line-height: 1.65; }

/* ── ROLE BADGES ─────────────────────────────────────────────── */
/* Shared structure */
.role-admin, .role-tutor, .role-student {
  border-radius: var(--r-xs);
  padding: 2px 8px;
  font-size: 9.5px;
  font-family: 'IBM Plex Mono', monospace;
  font-weight: 500;
  text-transform: uppercase;
  letter-spacing: .10em;
}
.role-admin   { background: #100c1e; color: var(--violet); border: 1px solid #281848; }
.role-tutor   { background: var(--tutor-dim); color: var(--tutor); border: 1px solid var(--tutor-b); }
.role-student { background: var(--green-dim); color: var(--green); border: 1px solid var(--green-b); }

/* ── TOOLTIP ─────────────────────────────────────────────────── */
.tooltip-wrap                      { position: relative; display: inline-flex; }
.tooltip-wrap:hover .tooltip-tip   { opacity: 1; transform: translateX(-50%) translateY(0); }
.tooltip-tip {
  position: absolute;
  bottom: calc(100% + 7px);
  left: 50%;
  transform: translateX(-50%) translateY(4px);
  background: var(--surface4);
  border: 1px solid var(--border2);
  border-radius: var(--r-sm);
  padding: 4px 10px;
  font-size: 11px;
  color: var(--text2);
  white-space: nowrap;
  pointer-events: none;
  opacity: 0;
  transition: opacity .14s, transform .14s;
  z-index: 200;
}

/* ── LOGO WORDMARK ───────────────────────────────────────────── */
/* Usage: <span class="logo-text">ExamHub</span>               */
.logo-text {
  font-family: 'Playfair Display', serif;
  font-style: italic;
  font-weight: 500;
  letter-spacing: -.01em;
  color: var(--text);
}
.logo-text span {
  color: var(--accent);
}

/* ── DECORATIVE DIVIDER ──────────────────────────────────────── */
/* A thin centered rule with a copper centre diamond             */
.divider {
  position: relative;
  height: 1px;
  background: var(--border);
  margin: 24px 0;
}
.divider::after {
  content: '◆';
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  font-size: 6px;
  color: var(--accent);
  background: var(--bg);
  padding: 0 8px;
  letter-spacing: 0;
}

  `}</style>
);

// ─────────────────────────────────────────────────────────────
// SMALL COMPONENTS
// ─────────────────────────────────────────────────────────────
function Spinner({ size=36, color="#3b6ef5" }) {
  const t = Math.max(2, size/14);
  return <div style={{ width:size, height:size, border:`${t}px solid #141c2e`, borderTop:`${t}px solid ${color}`, borderRadius:"50%", animation:"spin .7s cubic-bezier(.5,0,.5,1) infinite", margin:"0 auto" }} />;
}

function GradeTag({ grade }) {
  return <span className={`tag ${grade==="O/L"?"tag-ol":"tag-al"}`}>{grade}</span>;
}
function SyllabusTag({ syllabus }) {
  const cls={Local:"tag-local",Edexcel:"tag-edexcel",Cambridge:"tag-cambridge"}[syllabus]||"tag-local";
  return <span className={`tag ${cls}`}>{syllabus}</span>;
}
function RoleTag({ role }) {
  return <span className={`role-${role}`}>{role}</span>;
}

function CircleTimer({ seconds, total }) {
  const r=22, circ=2*Math.PI*r;
  const col=seconds<=10?"#ff3d5a":seconds<=20?"#f0a742":"#10d67c";
  return (
    <div style={{ position:"relative",width:52,height:52 }}>
      <svg width="52" height="52" style={{ transform:"rotate(-90deg)" }}>
        <circle cx="26" cy="26" r={r} fill="none" stroke="#141c2e" strokeWidth="4"/>
        <circle cx="26" cy="26" r={r} fill="none" stroke={col} strokeWidth="4"
          strokeDasharray={`${circ*(seconds/total)} ${circ}`} strokeLinecap="round"
          style={{ transition:"stroke-dasharray .5s ease,stroke .3s" }}/>
      </svg>
      <div style={{ position:"absolute",inset:0,display:"flex",alignItems:"center",justifyContent:"center",fontFamily:"'JetBrains Mono',monospace",fontWeight:700,fontSize:13,color:col }}>
        {seconds}
      </div>
    </div>
  );
}

function GlobalTimerBar({ sLeft, total }) {
  const pct=(sLeft/total)*100;
  const crit=sLeft<=60,urg=sLeft<=300;
  const col=crit?"#ff3d5a":urg?"#f0a742":"#3b6ef5";
  return (
    <div style={{ display:"flex",alignItems:"center",gap:8 }}>
      <span style={{ fontFamily:"'JetBrains Mono',monospace",fontWeight:700,fontSize:13,color:col,animation:crit?"blink 1s infinite":"none",minWidth:44 }}>
        {fmtTime(sLeft)}
      </span>
      <div style={{ width:60,height:4,background:"#141c2e",borderRadius:2,overflow:"hidden" }}>
        <div style={{ width:pct+"%",height:"100%",background:col,borderRadius:2,transition:"width 1s linear,background .3s" }}/>
      </div>
    </div>
  );
}

function DonutChart({ score, total }) {
  const pct=total>0?score/total:0;
  const r=54,circ=2*Math.PI*r;
  const col=gradeColor(Math.round(pct*100));
  return (
    <div style={{ position:"relative",width:140,height:140,margin:"0 auto" }}>
      <svg width="140" height="140" style={{ transform:"rotate(-90deg)" }}>
        <circle cx="70" cy="70" r={r} fill="none" stroke="#141c2e" strokeWidth="12"/>
        <circle cx="70" cy="70" r={r} fill="none" stroke={col} strokeWidth="12"
          strokeDasharray={`${circ*pct} ${circ}`} strokeLinecap="round"/>
      </svg>
      <div style={{ position:"absolute",inset:0,display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center" }}>
        <span style={{ fontSize:26,fontWeight:800,color:col,fontFamily:"'JetBrains Mono',monospace" }}>{Math.round(pct*100)}%</span>
        <span style={{ fontSize:11,color:"#4a5f7a" }}>{score}/{total}</span>
      </div>
    </div>
  );
}

function BarChart({ results }) {
  const colors=["#3b6ef5","#7c56f0","#0891b2","#059669","#d97706","#dc2626"];
  if (!results.length) return <p style={{ color:"#4a5f7a",textAlign:"center",padding:20 }}>No data yet.</p>;
  return (
    <div style={{ display:"flex",alignItems:"flex-end",gap:10,height:130,padding:"0 4px" }}>
      {results.map((r,i) => {
        const h=Math.round((Number(r.score)/(Number(r.total)||1))*110);
        const pct=Math.round((Number(r.score)/(Number(r.total)||1))*100);
        return (
          <div key={i} style={{ display:"flex",flexDirection:"column",alignItems:"center",gap:3,flex:1 }}>
            <span style={{ fontSize:9,color:"#7a8fad",fontWeight:700 }}>{pct}%</span>
            <div title={r.name||r.username} style={{ width:"100%",height:Math.max(h,3),background:colors[i%colors.length],borderRadius:"3px 3px 0 0",minWidth:16 }}/>
            <span style={{ fontSize:8,color:"#4a5f7a",overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap",maxWidth:36 }}>
              {(r.name||r.username||"").split(" ")[0]}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function CreditBadge({ credits }) {
  return (
    <div style={{ display:"flex",alignItems:"center",gap:5,background:"linear-gradient(135deg,#1a1004,#0a0c04)",border:"1px solid #4a3a08",borderRadius:20,padding:"3px 10px" }}>
      <span style={{ fontSize:13 }}>⭐</span>
      <span style={{ fontFamily:"'JetBrains Mono',monospace",fontWeight:700,fontSize:12,color:"#f0a742" }}>{credits}</span>
      <span style={{ fontSize:10,color:"#4a3a08",fontWeight:600 }}>pts</span>
    </div>
  );
}

function SubjectPicker({ selected=[], onChange, grade, syllabus, allSubjects=[], required=false }) {
  const list = allSubjects.filter(s=>subjectMatchesStudent(s,grade,syllabus)).map(s=>s.name);
  const toggle = s => onChange(selected.includes(s)?selected.filter(x=>x!==s):[...selected,s]);

  if (list.length===0) return (
    <div style={{ padding:14,background:"#0f1422",borderRadius:"var(--r-sm)",border:"1px dashed #1c2a44" }}>
      <p style={{ color:"#384c66",fontSize:12 }}>No subjects for {grade}/{syllabus}. Add subjects in the Subjects tab first.</p>
    </div>
  );
  return (
    <div>
      <div style={{ display:"flex",flexWrap:"wrap",gap:7 }}>
        {list.map(s => {
          const on=selected.includes(s);
          return (
            <button key={s} type="button" onClick={()=>toggle(s)}
              style={{ padding:"5px 12px",borderRadius:20,fontSize:12,fontWeight:on?700:400,cursor:"pointer",transition:"all .15s",
                background:on?"linear-gradient(135deg,#1e3a8a,#4c1d95)":"#0f1422",
                border:`1.5px solid ${on?"#3b6ef5":"#1c2a44"}`,color:on?"#c4b5fd":"#4a5f7a" }}>
              {on?"✓ ":""}{s}
            </button>
          );
        })}
      </div>
      {selected.length===0 && required && (
        <p style={{ color:"#c0402a",fontSize:11,marginTop:6,display:"flex",alignItems:"center",gap:4 }}>
          <span>⚠</span> At least one subject is required
        </p>
      )}
      {selected.length>0 && (
        <p style={{ color:"#4a5f7a",fontSize:11,marginTop:6 }}>{selected.length} subject{selected.length>1?"s":""} selected</p>
      )}
    </div>
  );
}

function TabWarning({ count, max }) {
  return (
    <div style={{ position:"fixed",top:0,left:0,right:0,zIndex:9999,background:"linear-gradient(135deg,#5c0016,#300008)",borderBottom:"2px solid #ff3d5a",padding:"10px 24px",display:"flex",alignItems:"center",justifyContent:"center",gap:10,animation:"shake .4s ease",boxShadow:"0 4px 30px rgba(255,61,90,.3)" }}>
      <span style={{ fontSize:18 }}>🚨</span>
      <div style={{ textAlign:"center" }}>
        <p style={{ color:"#fca5a5",fontWeight:700,fontSize:13 }}>Tab switch detected! Warning {count}/{max}</p>
        <p style={{ color:"#f87171",fontSize:11,marginTop:1 }}>
          {count>=max?"Auto-submitting now!":`${max-count} warning${max-count>1?"s":""} remaining.`}
        </p>
      </div>
    </div>
  );
}

function LoadingScreen({ msg }) {
  return (
    <div style={{ minHeight:"100vh",background:"#030609",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:18 }}>
      <GS/>
      <div style={{ width:60,height:60,background:"linear-gradient(135deg,#1e46c8,#5c38d0)",borderRadius:16,display:"flex",alignItems:"center",justifyContent:"center",fontSize:26,boxShadow:"0 4px 28px rgba(59,110,245,.4)" }}>📚</div>
      <Spinner/>
      <p style={{ color:"#384c66",fontSize:12,fontFamily:"'JetBrains Mono',monospace",letterSpacing:".08em" }}>{msg||"Loading…"}</p>
    </div>
  );
}

function ErrorScreen({ msg, onRetry }) {
  return (
    <div style={{ minHeight:"100vh",background:"#030609",display:"flex",flexDirection:"column",alignItems:"center",justifyContent:"center",gap:16,padding:24 }}>
      <GS/>
      <div style={{ fontSize:48 }}>⚠️</div>
      <h2 style={{ color:"#eef3ff",fontSize:18,fontWeight:700 }}>Could not connect</h2>
      <p style={{ color:"#4a5f7a",fontSize:13,textAlign:"center",maxWidth:360 }}>{msg}</p>
      <button className="btn-primary" onClick={onRetry} style={{ padding:"11px 28px" }}>Retry</button>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// LOGIN SCREEN
// ─────────────────────────────────────────────────────────────
function LoginScreen({ onLogin, users }) {
  const [uname, setUname] = useState("");
  const [pass,  setPass]  = useState("");
  const [err,   setErr]   = useState("");
  const [busy,  setBusy]  = useState(false);
  const [showPass, setShowPass] = useState(false);

  const go = () => {
    if (!uname.trim()||!pass.trim()) { setErr("Enter both fields"); return; }
    setBusy(true);
    setTimeout(() => {
      const u = users.find(u=>u.username===uname.trim()&&u.password===pass);
      if (u) { onLogin(u); } else { setErr("Invalid username or password"); setBusy(false); }
    }, 500);
  };

  return (
    <div style={{ minHeight:"100vh",background:"#030609",display:"flex",alignItems:"center",justifyContent:"center",padding:20 }}>
      <GS/>
      <div style={{ position:"fixed",top:"20%",left:"50%",transform:"translateX(-50%)",width:500,height:500,background:"radial-gradient(circle,rgba(59,110,245,.07),transparent 70%)",pointerEvents:"none" }}/>
      <div style={{ width:"100%",maxWidth:400,animation:"fadeUp .5s ease" }}>
        <div style={{ textAlign:"center",marginBottom:36 }}>
          <div style={{ width:68,height:68,background:"linear-gradient(135deg,#1e46c8,#5c38d0)",borderRadius:20,margin:"0 auto 18px",display:"flex",alignItems:"center",justifyContent:"center",fontSize:30,boxShadow:"0 4px 30px rgba(59,110,245,.4),0 1px 4px rgba(0,0,0,.6)" }}>📚</div>
          <h1 style={{ fontSize:30,fontWeight:800,fontFamily:"'Syne',sans-serif",letterSpacing:"-.04em",background:"linear-gradient(135deg,#fff 0%,#9dc8ff 55%,#b09aff 100%)",WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent" }}>ExamHub</h1>
          <p style={{ color:"#2d3e56",fontSize:11,marginTop:5,fontFamily:"'JetBrains Mono',monospace",letterSpacing:".12em",textTransform:"uppercase" }}>Online Assessment Platform · Sri Lanka</p>
        </div>
        <div className="card" style={{ padding:28 }}>
          <h2 style={{ fontSize:16,fontWeight:700,marginBottom:20,color:"#e8edf8" }}>Sign In</h2>
          <div style={{ display:"grid",gap:14 }}>
            <div className="field">
              <label className="label">Username</label>
              <input className="input" value={uname} onChange={e=>{setUname(e.target.value);setErr("")}} onKeyDown={e=>e.key==="Enter"&&go()} placeholder="your username" autoComplete="username"/>
            </div>
            <div className="field">
              <label className="label">Password</label>
              <div style={{ position:"relative" }}>
                <input className="input" type={showPass?"text":"password"} value={pass} onChange={e=>{setPass(e.target.value);setErr("")}} onKeyDown={e=>e.key==="Enter"&&go()} placeholder="your password" autoComplete="current-password" style={{ paddingRight:40 }}/>
                <button type="button" onClick={()=>setShowPass(p=>!p)} style={{ position:"absolute",right:12,top:"50%",transform:"translateY(-50%)",background:"none",border:"none",color:"#384c66",cursor:"pointer",fontSize:16,padding:0 }}>{showPass?"🙈":"👁"}</button>
              </div>
            </div>
          </div>
          {err && <div style={{ marginTop:12,background:"#200408",border:"1px solid #4d0e18",borderRadius:8,padding:"9px 12px",color:"#ff99aa",fontSize:12 }}>⚠ {err}</div>}
          <button className="btn-primary" onClick={go} disabled={busy} style={{ width:"100%",padding:12,marginTop:18 }}>
            {busy?"Signing in…":"Sign In →"}
          </button>
        </div>
        <p style={{ textAlign:"center",color:"#2d3e56",fontSize:11,marginTop:20 }}>
          Contact your admin or tutor if you need access.
        </p>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// STUDENT DASHBOARD
// ─────────────────────────────────────────────────────────────
function StudentDashboard({ user, exams, results, onStartExam, onLogout, onUpdateSubjects, allSubjects, allResults, credits, notifications }) {
  const [tab, setTab] = useState("upcoming");
  const [mySubj, setMySubj] = useState(user.subjects||[]);
  const [saving, setSaving] = useState(false);
  const [saved,  setSaved]  = useState(false);

  const myCredits = Number(user.credits)||0;
  const myResults = results.filter(r=>r.username===user.username);
  const submittedIds = new Set(myResults.map(r=>r.examId));

  const hasSubj = mySubj.length>0;
  const myExams = hasSubj ? exams.filter(e=>{
    if (e.grade!==user.grade||e.syllabus!==user.syllabus||e.status!=="active") return false;
    if (e.subject&&!mySubj.includes(e.subject)) return false;
    return true;
  }) : [];

  const upcoming = myExams.filter(e=>!isPast(e.deadline));
  const past     = myExams.filter(e=>isPast(e.deadline));
  const pending  = upcoming.filter(e=>!submittedIds.has(e.id));
  const done     = upcoming.filter(e=>submittedIds.has(e.id));

  // Credit leaderboard
  const lb = [...allResults.reduce((m,r)=>{
    const k=r.username;
    if(!m.has(k))m.set(k,{name:r.name,username:r.username,total:0,count:0});
    m.get(k).total+=Number(r.score); m.get(k).count++;
    return m;
  },new Map()).values()].sort((a,b)=>b.total-a.total).slice(0,10);

  const saveSubj = async()=>{
    setSaving(true);
    await apiPost({type:"updateSubjects",username:user.username,subjects:mySubj});
    onUpdateSubjects(mySubj);
    setSaving(false); setSaved(true); setTimeout(()=>setSaved(false),2500);
  };

  const unread = (notifications||[]).filter(n=>n.to===user.username&&n.read!=="true").length;

  const TABS=[
    ["upcoming","📋 Upcoming"],
    ["done","✅ Completed"],
    ["past","📁 Past"],
    ["feedback","💡 Feedback"],
    ["credits","⭐ Credits"],
    ["profile","⚙ Profile"],
  ];

  return (
    <div style={{ minHeight:"100vh",background:"#030609" }}>
      <GS/>
      {/* Header */}
      <div className="app-header">
        <div style={{ display:"flex",alignItems:"center",gap:12 }}>
          <div style={{ width:36,height:36,background:"linear-gradient(135deg,#1e46c8,#5c38d0)",borderRadius:10,display:"flex",alignItems:"center",justifyContent:"center",fontSize:17,boxShadow:"0 2px 10px rgba(59,110,245,.28)" }}>📚</div>
          <div>
            <p style={{ fontWeight:800,fontSize:14,fontFamily:"'Syne',sans-serif",letterSpacing:"-.02em",background:"linear-gradient(135deg,#fff,#9dc8ff)",WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent" }}>ExamHub</p>
            <p style={{ color:"#2d3e56",fontSize:10,fontFamily:"'JetBrains Mono',monospace",letterSpacing:".05em" }}>STUDENT PORTAL</p>
          </div>
        </div>
        <div style={{ display:"flex",alignItems:"center",gap:10 }}>
          <CreditBadge credits={myCredits}/>
          <div style={{ textAlign:"right" }}>
            <p style={{ fontWeight:600,fontSize:13,color:"#e8edf8" }}>{user.name}</p>
            <div style={{ display:"flex",gap:5,justifyContent:"flex-end",marginTop:2 }}>
              <GradeTag grade={user.grade}/><SyllabusTag syllabus={user.syllabus}/>
            </div>
          </div>
          <button className="btn-ghost" onClick={onLogout} style={{ padding:"7px 14px",fontSize:12 }}>Sign Out</button>
        </div>
      </div>

      {/* Tab nav */}
      <div className="tab-nav" style={{ padding:"0 24px" }}>
        {TABS.map(([k,l])=>(
          <button key={k} onClick={()=>setTab(k)} className={`tab-btn${tab===k?" active":""}`}>
            {l}
            {k==="upcoming"&&pending.length>0&&<span style={{ marginLeft:5,background:"#ff3d5a",color:"#fff",fontSize:10,fontWeight:800,padding:"1px 5px",borderRadius:10 }}>{pending.length}</span>}
            {k==="credits"&&<span style={{ marginLeft:5,color:"#f0a742",fontSize:10,fontWeight:700 }}>{myCredits}</span>}
          </button>
        ))}
      </div>

      <div style={{ maxWidth:820,margin:"0 auto",padding:"24px 20px" }}>

        {/* UPCOMING */}
        {tab==="upcoming"&&(
          <div style={{ animation:"fadeUp .3s ease" }}>
            {!hasSubj?(
              <div className="card" style={{ padding:52,textAlign:"center",borderColor:"#3d0f1a" }}>
                <div style={{ fontSize:52,marginBottom:16 }}>🔒</div>
                <h3 style={{ fontSize:18,fontWeight:700,marginBottom:8,color:"#eef3ff",fontFamily:"'Syne',sans-serif" }}>No Subjects Assigned</h3>
                <p style={{ color:"#4a5f7a",fontSize:14,lineHeight:1.8 }}>
                  Your account doesn't have subjects assigned yet.<br/>
                  Contact your <strong style={{ color:"#fca5a5" }}>tutor or admin</strong> to assign subjects.
                </p>
                <button className="btn-ghost" onClick={()=>setTab("profile")} style={{ marginTop:20,padding:"9px 20px",fontSize:12 }}>View My Profile →</button>
              </div>
            ):pending.length===0&&done.length===0?(
              <div className="card" style={{ padding:52,textAlign:"center" }}>
                <div style={{ fontSize:52,marginBottom:16 }}>🎓</div>
                <h3 style={{ fontSize:18,fontWeight:700,marginBottom:8,color:"#eef3ff",fontFamily:"'Syne',sans-serif" }}>No Upcoming Exams</h3>
                <p style={{ color:"#4a5f7a",fontSize:14,lineHeight:1.7 }}>
                  No exams scheduled for <strong style={{ color:"#9dc8ff" }}>{user.grade} · {user.syllabus}</strong> yet.<br/>Check back soon!
                </p>
              </div>
            ):(
              <>
                {pending.length>0&&(<>
                  <h3 style={{ fontWeight:700,fontSize:15,marginBottom:14,color:"#eef3ff",fontFamily:"'Syne',sans-serif" }}>🔔 Pending ({pending.length})</h3>
                  <div style={{ display:"grid",gap:12,marginBottom:24 }}>
                    {pending.map(e=>{
                      const dl=daysLeft(e.deadline),urgent=dl<=2;
                      return (
                        <div key={e.id} className="card card-hover" style={{ padding:20,borderColor:urgent?"#4d0e18":"#141c2e",display:"flex",justifyContent:"space-between",alignItems:"center",gap:16,flexWrap:"wrap" }}>
                          <div style={{ flex:1,minWidth:0 }}>
                            <div style={{ display:"flex",gap:6,marginBottom:6,flexWrap:"wrap" }}>
                              <GradeTag grade={e.grade}/><SyllabusTag syllabus={e.syllabus}/>
                              <span className="tag" style={{ background:"#0d0a22",color:"#b09aff",border:"1px solid #3a1578" }}>{e.subject}</span>
                              {e.examType&&e.examType!=="general"&&<span className="tag tag-ai">{e.examType}</span>}
                            </div>
                            <h4 style={{ fontWeight:700,fontSize:15,color:"#eef3ff",marginBottom:4 }}>{e.title}</h4>
                            <p style={{ color:urgent?"#fca5a5":"#4a5f7a",fontSize:12 }}>
                              {urgent?"⚠ ":"📅 "}Deadline: {e.deadline} · {urgent?<strong>{dl}d left!</strong>:`${dl} days left`} · {e.durationMins} min
                            </p>
                          </div>
                          <button className="btn-primary" onClick={()=>onStartExam(e)} style={{ padding:"10px 20px",fontSize:13,whiteSpace:"nowrap" }}>
                            Start Exam →
                          </button>
                        </div>
                      );
                    })}
                  </div>
                </>)}
                {done.length>0&&(<>
                  <h3 style={{ fontWeight:700,fontSize:15,marginBottom:14,color:"#4a5f7a" }}>✅ Already Submitted</h3>
                  <div style={{ display:"grid",gap:10 }}>
                    {done.map(e=>{
                      const r=myResults.find(r=>r.examId===e.id);
                      return (
                        <div key={e.id} className="card" style={{ padding:16,display:"flex",justifyContent:"space-between",alignItems:"center",opacity:.65 }}>
                          <div>
                            <p style={{ fontWeight:600,fontSize:14,color:"#7a8fad" }}>{e.title}</p>
                            <p style={{ color:"#2d3e56",fontSize:12 }}>Submitted · Deadline: {e.deadline}</p>
                          </div>
                          {r&&<span style={{ fontWeight:800,fontSize:16,color:"#10d67c" }}>{r.score}/{r.total}</span>}
                        </div>
                      );
                    })}
                  </div>
                </>)}
              </>
            )}
          </div>
        )}

        {/* COMPLETED */}
        {tab==="done"&&(
          <div style={{ animation:"fadeUp .3s ease" }}>
            <h3 className="sec-title">Your Results</h3>
            {myResults.length===0?(
              <div className="card empty"><div className="ei">📭</div><h3>No Results Yet</h3><p>Complete your first exam to see results here.</p></div>
            ):(
              <div style={{ display:"grid",gap:12 }}>
                {myResults.map((r,i)=>{
                  const pct=Math.round(Number(r.score)/Number(r.total)*100);
                  const g=gradeLetter(pct),gc=gradeColor(pct);
                  const auto=r.submittedBy&&r.submittedBy!=="student";
                  return (
                    <div key={i} className="card card-hover" style={{ padding:20,display:"flex",justifyContent:"space-between",alignItems:"center",gap:16 }}>
                      <div style={{ flex:1 }}>
                        <p style={{ fontWeight:700,fontSize:14,color:"#eef3ff" }}>{r.examTitle||"Exam"}</p>
                        <p style={{ color:"#4a5f7a",fontSize:12,marginTop:2 }}>
                          📅 {r.date}{auto&&<span style={{ color:"#fca5a5",marginLeft:6 }}>⚠ Auto-submitted</span>}
                        </p>
                        {r.aiFeedback&&<p style={{ color:"#10d67c",fontSize:11,marginTop:4 }}>💡 AI Feedback available</p>}
                      </div>
                      <div style={{ display:"flex",alignItems:"center",gap:14 }}>
                        <div style={{ textAlign:"center" }}>
                          <p style={{ fontWeight:800,fontSize:20,color:gc }}>{r.score}<span style={{ color:"#2d3e56",fontSize:13 }}>/{r.total}</span></p>
                          <p style={{ color:"#2d3e56",fontSize:10 }}>marks</p>
                        </div>
                        <div style={{ background:gc+"22",border:`2px solid ${gc}44`,borderRadius:9,padding:"5px 12px",textAlign:"center" }}>
                          <p style={{ color:gc,fontWeight:800,fontSize:17 }}>{g}</p>
                          <p style={{ color:gc+"99",fontSize:9 }}>{pct}%</p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* PAST EXAMS */}
        {tab==="past"&&(
          <div style={{ animation:"fadeUp .3s ease" }}>
            <h3 className="sec-title">Past Exams Archive</h3>
            {past.length===0?(
              <div className="card empty"><div className="ei">📁</div><h3>No Past Exams</h3><p>Expired exams will appear here.</p></div>
            ):(
              <div style={{ display:"grid",gap:10 }}>
                {past.map(e=>{
                  const r=myResults.find(r=>r.examId===e.id);
                  return (
                    <div key={e.id} className="card" style={{ padding:18,display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,opacity:.75 }}>
                      <div>
                        <div style={{ display:"flex",gap:5,marginBottom:5 }}><GradeTag grade={e.grade}/><SyllabusTag syllabus={e.syllabus}/></div>
                        <p style={{ fontWeight:600,fontSize:14,color:"#7a8fad" }}>{e.title}</p>
                        <p style={{ color:"#2d3e56",fontSize:11 }}>Deadline was: {e.deadline}</p>
                      </div>
                      {r?<span style={{ fontWeight:700,fontSize:14,color:"#10d67c" }}>✅ {r.score}/{r.total}</span>
                        :<span style={{ fontSize:12,color:"#ff3d5a" }}>Not attempted</span>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* AI FEEDBACK */}
        {tab==="feedback"&&(
          <div style={{ animation:"fadeUp .3s ease" }}>
            <h3 className="sec-title">💡 AI-Powered Feedback</h3>
            {myResults.filter(r=>r.aiFeedback).length===0?(
              <div className="card empty">
                <div className="ei">🤖</div>
                <h3>No AI Feedback Yet</h3>
                <p>Complete exams and request AI feedback to get personalised study advice here.</p>
              </div>
            ):(
              <div style={{ display:"grid",gap:14 }}>
                {myResults.filter(r=>r.aiFeedback).map((r,i)=>{
                  const pct=Math.round(Number(r.score)/Number(r.total)*100);
                  const col=gradeColor(pct);
                  return (
                    <div key={i} className="card" style={{ padding:24 }}>
                      <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14 }}>
                        <div>
                          <p style={{ fontWeight:700,fontSize:14,color:"#eef3ff" }}>{r.examTitle}</p>
                          <p style={{ color:"#4a5f7a",fontSize:12 }}>{r.date} · Score: <span style={{ color:col,fontWeight:700 }}>{r.score}/{r.total} ({pct}%)</span></p>
                        </div>
                        <span className="tag tag-ai">AI Feedback</span>
                      </div>
                      <div style={{ background:"linear-gradient(135deg,#031810,#04140a)",border:"1px solid #0a4030",borderRadius:10,padding:16 }}>
                        <p style={{ color:"#86efac",fontSize:13,lineHeight:1.75 }}>{r.aiFeedback}</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* CREDITS & LEADERBOARD */}
        {tab==="credits"&&(
          <div style={{ animation:"fadeUp .3s ease" }}>
            <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:16,marginBottom:20 }}>
              {/* My credits */}
              <div className="card" style={{ padding:24 }}>
                <h3 className="sec-title">⭐ My Credits</h3>
                <div style={{ textAlign:"center",marginBottom:16 }}>
                  <p style={{ fontFamily:"'Syne',sans-serif",fontSize:48,fontWeight:800,color:"#f0a742" }}>{myCredits}</p>
                  <p style={{ color:"#4a5f7a",fontSize:12 }}>total points earned</p>
                </div>
                <div style={{ display:"grid",gap:8 }}>
                  {[["🏆 A Grade Exam",50],["📝 B Grade Exam",35],["✅ C Grade Exam",20],["📚 First Exam",25],["💯 Perfect Score",100]].map(([ev,pts])=>(
                    <div key={ev} style={{ display:"flex",justifyContent:"space-between",padding:"6px 10px",background:"#0f1422",borderRadius:8 }}>
                      <span style={{ fontSize:12,color:"#7a8fad" }}>{ev}</span>
                      <span style={{ fontSize:12,fontWeight:700,color:"#f0a742",fontFamily:"'JetBrains Mono',monospace" }}>+{pts}</span>
                    </div>
                  ))}
                </div>
              </div>
              {/* Leaderboard */}
              <div className="card" style={{ padding:24 }}>
                <h3 className="sec-title">🏅 Leaderboard</h3>
                <div style={{ display:"grid",gap:4 }}>
                  {lb.map((s,i)=>{
                    const isMe=s.username===user.username;
                    const medal=i===0?"🥇":i===1?"🥈":i===2?"🥉":"";
                    return (
                      <div key={s.username} className="lb-row" style={{ background:isMe?"linear-gradient(135deg,#0c1830,#0a0e20)":"transparent",border:isMe?"1px solid #1c2a44":"1px solid transparent",borderRadius:8 }}>
                        <span style={{ width:28,fontFamily:"'JetBrains Mono',monospace",fontSize:12,color:"#384c66",fontWeight:700 }}>{medal||`#${i+1}`}</span>
                        <span style={{ flex:1,fontSize:13,color:isMe?"#9dc8ff":"#7a8fad",fontWeight:isMe?700:400 }}>{s.name.split(" ")[0]}{isMe?" (You)":""}</span>
                        <span style={{ fontFamily:"'JetBrains Mono',monospace",fontSize:12,color:"#f0a742",fontWeight:700 }}>{s.total}m</span>
                      </div>
                    );
                  })}
                  {lb.length===0&&<p style={{ color:"#384c66",fontSize:12,textAlign:"center",padding:20 }}>No data yet.</p>}
                </div>
              </div>
            </div>
            {/* Credit history */}
            <div className="card" style={{ padding:24 }}>
              <h3 className="sec-title">Credit History</h3>
              <div style={{ display:"grid",gap:6 }}>
                {(credits||[]).filter(c=>c.username===user.username).slice(-10).reverse().map((c,i)=>(
                  <div key={i} style={{ display:"flex",justifyContent:"space-between",alignItems:"center",padding:"8px 12px",background:"#0f1422",borderRadius:8,border:"1px solid #141c2e" }}>
                    <span style={{ fontSize:12,color:"#7a8fad" }}>{c.description}</span>
                    <span style={{ fontFamily:"'JetBrains Mono',monospace",fontSize:13,color:"#f0a742",fontWeight:700 }}>+{c.points}</span>
                  </div>
                ))}
                {(credits||[]).filter(c=>c.username===user.username).length===0&&<p style={{ color:"#384c66",fontSize:12,textAlign:"center",padding:20 }}>No credits earned yet. Complete exams to earn points!</p>}
              </div>
            </div>
          </div>
        )}

        {/* PROFILE */}
        {tab==="profile"&&(
          <div style={{ animation:"fadeUp .3s ease",maxWidth:540 }}>
            <div className="card" style={{ padding:26,marginBottom:16 }}>
              <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,fontSize:15,marginBottom:4,color:"#eef3ff" }}>👤 My Profile</h3>
              <p style={{ color:"#4a5f7a",fontSize:12,marginBottom:20 }}>Your account details managed by your tutor/admin.</p>
              <div style={{ display:"grid",gap:10 }}>
                {[["Full Name",user.name],["Username","@"+user.username],["Role","Student"],["Grade",user.grade],["Syllabus",user.syllabus],["Credits",myCredits+" points"]].map(([l,v])=>(
                  <div key={l} style={{ display:"flex",justifyContent:"space-between",padding:"9px 13px",background:"#0f1422",borderRadius:9,border:"1px solid #141c2e" }}>
                    <span style={{ color:"#4a5f7a",fontSize:12 }}>{l}</span>
                    <span style={{ color:"#e8edf8",fontSize:12,fontWeight:600 }}>{v}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="card" style={{ padding:26 }}>
              <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,fontSize:15,marginBottom:4,color:"#eef3ff" }}>📚 My Subjects</h3>
              <p style={{ color:"#4a5f7a",fontSize:12,marginBottom:16 }}>Subjects you're studying. Your tutor may manage these for you.</p>
              <SubjectPicker selected={mySubj} onChange={setMySubj} grade={user.grade} syllabus={user.syllabus} allSubjects={allSubjects} required={true}/>
              <div style={{ marginTop:18,display:"flex",alignItems:"center",gap:12 }}>
                <button className="btn-primary" onClick={saveSubj} disabled={saving||mySubj.length===0} style={{ padding:"10px 22px",fontSize:13 }}>
                  {saving?"Saving…":"Save Subjects"}
                </button>
                {saved&&<span style={{ color:"#10d67c",fontSize:12,fontWeight:600 }}>✓ Saved!</span>}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// ALREADY ATTEMPTED
// ─────────────────────────────────────────────────────────────
function AlreadyAttempted({ name, examTitle, onBack }) {
  return (
    <div style={{ minHeight:"100vh",background:"#030609",display:"flex",alignItems:"center",justifyContent:"center",padding:24 }}>
      <GS/>
      <div className="card" style={{ maxWidth:400,width:"100%",padding:40,textAlign:"center",animation:"fadeUp .5s ease" }}>
        <div style={{ fontSize:52,marginBottom:14 }}>🔒</div>
        <h2 style={{ fontSize:20,fontWeight:800,marginBottom:8,color:"#eef3ff",fontFamily:"'Syne',sans-serif" }}>Already Submitted</h2>
        <p style={{ color:"#4a5f7a",fontSize:13,lineHeight:1.7,marginBottom:24 }}>
          Hi <strong style={{ color:"#9dc8ff" }}>{name}</strong>, you've already completed<br/>
          <strong style={{ color:"#e8edf8" }}>{examTitle}</strong>.<br/>
          Only one attempt is allowed per exam.
        </p>
        <button className="btn-ghost" onClick={onBack} style={{ width:"100%",padding:11 }}>← Back to Dashboard</button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// EXAM SCREEN
// ─────────────────────────────────────────────────────────────
function ExamScreen({ user, exam, questions, onSubmit }) {
  const totalSecs=(Number(exam.durationMins)||30)*60;
  const [curQ,   setCurQ]   = useState(0);
  const [ans,    setAns]    = useState({});
  const [perQt,  setPerQt]  = useState(TIME_PER_Q);
  const [globalT,setGlobalT]= useState(totalSecs);
  const [phase,  setPhase]  = useState("exam");
  const [flagged,setFlagged]= useState(new Set());
  const [submitting,setSubmitting]=useState(false);
  const [tabCount,setTabCount]=useState(0);
  const [showWarn,setShowWarn]=useState(false);
  const [autoReason,setAutoReason]=useState(null);
  const [startTime]=useState(Date.now());

  const perQRef=useRef(null),globalRef=useRef(null),submitRef=useRef(null),ansRef=useRef(ans);
  useEffect(()=>{ansRef.current=ans;},[ans]);

  const q=questions[curQ];

  const doSubmit=useCallback(async(a,reason)=>{
    clearInterval(perQRef.current);clearInterval(globalRef.current);
    setSubmitting(true);
    const score=calcScore(questions,a);
    const total=questions.reduce((s,q)=>s+Number(q.marks),0);
    const timeTaken=Math.round((Date.now()-startTime)/1000);
    const res={ type:"result",username:user.username,name:user.name,examId:exam.id,examTitle:exam.title,
      grade:user.grade,syllabus:user.syllabus,score:String(score),total:String(total),
      date:new Date().toISOString().split("T")[0],submittedBy:reason||"student",timeTaken:String(timeTaken) };
    await apiPost(res);
    onSubmit({ ...res,score,total,answers:a,timeTaken });
  },[questions,user,exam,onSubmit,startTime]);

  submitRef.current=doSubmit;

  useEffect(()=>{
    const h=()=>{
      if(document.hidden){
        setTabCount(p=>{
          const n=p+1;
          setShowWarn(true);setTimeout(()=>setShowWarn(false),4000);
          if(n>=MAX_TAB){setAutoReason("tabswitch");setTimeout(()=>submitRef.current(ansRef.current,"tabswitch"),1500);}
          return n;
        });
      }
    };
    document.addEventListener("visibilitychange",h);
    return()=>document.removeEventListener("visibilitychange",h);
  },[]);

  useEffect(()=>{
    const b=e=>e.preventDefault();
    document.addEventListener("contextmenu",b);document.addEventListener("copy",b);document.addEventListener("cut",b);
    return()=>{document.removeEventListener("contextmenu",b);document.removeEventListener("copy",b);document.removeEventListener("cut",b);}
  },[]);

  const goNext=useCallback(()=>{
    if(curQ<questions.length-1){setCurQ(c=>c+1);setPerQt(TIME_PER_Q);}else setPhase("review");
  },[curQ,questions.length]);

  useEffect(()=>{
    if(phase!=="exam")return;
    clearInterval(perQRef.current);
    perQRef.current=setInterval(()=>{
      setPerQt(t=>{if(t<=1){clearInterval(perQRef.current);goNext();return TIME_PER_Q;}return t-1;});
    },1000);
    return()=>clearInterval(perQRef.current);
  },[curQ,phase,goNext]);

  useEffect(()=>{
    globalRef.current=setInterval(()=>{
      setGlobalT(t=>{
        if(t<=1){clearInterval(globalRef.current);setAutoReason("timeout");setTimeout(()=>submitRef.current(ansRef.current,"timeout"),500);return 0;}
        return t-1;
      });
    },1000);
    return()=>clearInterval(globalRef.current);
  },[]);

  if(autoReason) return (
    <div style={{ minHeight:"100vh",background:"#030609",display:"flex",alignItems:"center",justifyContent:"center",padding:24 }}>
      <GS/><div className="card" style={{ maxWidth:380,width:"100%",padding:40,textAlign:"center",borderColor:autoReason==="tabswitch"?"#4d0e18":"#1c2a44" }}>
        <div style={{ fontSize:52,marginBottom:12 }}>{autoReason==="tabswitch"?"🚨":"⏰"}</div>
        <h2 style={{ fontSize:19,fontWeight:800,marginBottom:8,color:"#eef3ff",fontFamily:"'Syne',sans-serif" }}>{autoReason==="tabswitch"?"Auto-Submitted":"Time's Up!"}</h2>
        <p style={{ color:"#4a5f7a",fontSize:13,lineHeight:1.6 }}>{autoReason==="tabswitch"?`Tab switched ${MAX_TAB} times. Exam auto-submitted.`:"Time limit reached. Answers submitted."}</p>
        <div style={{ marginTop:20 }}><Spinner size={28}/></div>
        <p style={{ color:"#2d3e56",fontSize:11,marginTop:10 }}>Saving results…</p>
      </div>
    </div>
  );

  if(questions.length===0) return (
    <div style={{ minHeight:"100vh",background:"#030609",display:"flex",alignItems:"center",justifyContent:"center",padding:24 }}>
      <GS/><div className="card" style={{ maxWidth:400,width:"100%",padding:40,textAlign:"center" }}>
        <div style={{ fontSize:48,marginBottom:12 }}>📭</div>
        <h2 style={{ fontSize:18,fontWeight:700,marginBottom:8,color:"#eef3ff" }}>No Questions Available</h2>
        <p style={{ color:"#4a5f7a",fontSize:13,lineHeight:1.6 }}>No questions added yet for<br/><strong style={{ color:"#9dc8ff" }}>{exam.grade} · {exam.syllabus} · {exam.subject}</strong>.</p>
      </div>
    </div>
  );

  // Review screen
  if(phase==="review") return (
    <div style={{ minHeight:"100vh",background:"#030609",padding:24,color:"#e8edf8" }}>
      <GS/>{showWarn&&<TabWarning count={tabCount} max={MAX_TAB}/>}
      <div style={{ maxWidth:680,margin:"0 auto" }}>
        <div className="card" style={{ padding:28,marginBottom:16 }}>
          <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:20,padding:"10px 14px",background:"#060810",borderRadius:10,border:"1px solid #141c2e" }}>
            <span style={{ color:"#4a5f7a",fontSize:12 }}>⏱ Time remaining</span>
            <GlobalTimerBar sLeft={globalT} total={totalSecs}/>
          </div>
          <h2 style={{ fontSize:20,fontWeight:800,marginBottom:6,fontFamily:"'Syne',sans-serif" }}>📋 Review Answers</h2>
          <p style={{ color:"#4a5f7a",marginBottom:20,fontSize:13 }}>Check your answers before submitting.</p>
          <div style={{ display:"grid",gap:8 }}>
            {questions.map((q,i)=>(
              <div key={q.id} style={{ display:"flex",justifyContent:"space-between",alignItems:"center",padding:"10px 14px",background:ans[q.id]?"#090d1a":"#110206",border:`1px solid ${ans[q.id]?"#1c2a44":"#2c0810"}`,borderRadius:9 }}>
                <div>
                  <span style={{ color:"#2d3e56",fontSize:11 }}>Q{i+1} · {q.type==="mcq"?"MCQ":"Short"} · {q.marks}m</span>
                  <p style={{ fontSize:12,color:"#7a8fad",marginTop:2 }}>{q.question.length>55?q.question.slice(0,55)+"…":q.question}</p>
                </div>
                <div style={{ textAlign:"right",minWidth:90 }}>
                  {ans[q.id]?<span style={{ color:"#10d67c",fontSize:12,fontWeight:600 }}>{ans[q.id]}</span>
                    :<span style={{ color:"#ff3d5a",fontSize:11 }}>Not answered</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
        {tabCount>0&&<div style={{ background:"#200408",border:"1px solid #4d0e18",borderRadius:10,padding:"10px 14px",marginBottom:14,fontSize:12,color:"#f0a742" }}>⚠ {tabCount} tab switch{tabCount>1?"es":""} recorded.</div>}
        <div style={{ display:"flex",gap:12 }}>
          <button className="btn-ghost" onClick={()=>{setPhase("exam");setCurQ(0);setPerQt(TIME_PER_Q);}} style={{ flex:1,padding:13 }}>← Back</button>
          <button className="btn-primary" onClick={()=>doSubmit(ans,"student")} disabled={submitting} style={{ flex:2,padding:13,fontSize:14 }}>
            {submitting?"Submitting…":"Submit Exam ✓"}
          </button>
        </div>
      </div>
    </div>
  );

  // Exam question view
  return (
    <div style={{ minHeight:"100vh",background:"#030609",color:"#e8edf8" }}>
      <GS/>{showWarn&&<TabWarning count={tabCount} max={MAX_TAB}/>}
      <div style={{ background:"#07090f",borderBottom:"1px solid #141c2e",padding:"9px 18px",display:"flex",alignItems:"center",justifyContent:"space-between",gap:10 }}>
        <div style={{ minWidth:0 }}>
          <span style={{ color:"#2d3e56",fontSize:11 }}>{user.name} · </span>
          <span style={{ color:"#6eaaff",fontSize:11,fontWeight:600 }}>{exam.title}</span>
          {tabCount>0&&<span style={{ marginLeft:8,background:"#4d0e18",color:"#fca5a5",fontSize:10,fontWeight:700,padding:"1px 5px",borderRadius:4 }}>⚠ {tabCount}</span>}
        </div>
        <div style={{ display:"flex",alignItems:"center",gap:10,flexShrink:0 }}>
          <GlobalTimerBar sLeft={globalT} total={totalSecs}/>
          <div style={{ display:"flex",gap:3,flexWrap:"wrap",maxWidth:150 }}>
            {questions.map((_,i)=>(
              <div key={i} style={{ width:7,height:7,borderRadius:1.5,flexShrink:0,background:i<curQ?"#3b6ef5":i===curQ?"#6eaaff":"#0f1422" }}/>
            ))}
          </div>
          <span style={{ color:"#2d3e56",fontSize:11,whiteSpace:"nowrap" }}>{curQ+1}/{questions.length}</span>
          <CircleTimer seconds={perQt} total={TIME_PER_Q}/>
        </div>
      </div>

      <div style={{ maxWidth:660,margin:"28px auto",padding:"0 18px" }}>
        <div key={curQ} className="card" style={{ padding:26,animation:"slideIn .25s ease" }}>
          <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:16 }}>
            <span style={{ background:"#1c2a44",color:"#9dc8ff",padding:"3px 11px",borderRadius:20,fontSize:11,fontWeight:700 }}>
              {q.type==="mcq"?"🔘 MCQ":"✏️ Short"} · {q.marks} mark{Number(q.marks)>1?"s":""}
            </span>
            <button onClick={()=>setFlagged(f=>{const n=new Set(f);n.has(q.id)?n.delete(q.id):n.add(q.id);return n;})}
              style={{ background:flagged.has(q.id)?"#200408":"#0f1422",border:`1px solid ${flagged.has(q.id)?"#ff3d5a":"#1c2a44"}`,borderRadius:7,padding:"3px 9px",color:flagged.has(q.id)?"#f0a742":"#4a5f7a",cursor:"pointer",fontSize:11 }}>
              {flagged.has(q.id)?"🚩 Flagged":"⚑ Flag"}
            </button>
          </div>
          <h2 style={{ fontSize:18,fontWeight:700,lineHeight:1.55,marginBottom:22,color:"#eef3ff" }}>{q.question}</h2>

          {q.type==="mcq"?(
            <div style={{ display:"grid",gap:9 }}>
              {q.options.map((opt,i)=>{
                const sel=ans[q.id]===opt;
                return (
                  <button key={i} onClick={()=>setAns(a=>({...a,[q.id]:opt}))}
                    style={{ width:"100%",padding:"13px 16px",background:sel?"linear-gradient(135deg,#0c1e52,#180a4a)":"#0b0e18",border:`1.5px solid ${sel?"#3b6ef5":"#141c2e"}`,borderRadius:10,color:sel?"#e8edf8":"#6a7f99",textAlign:"left",cursor:"pointer",fontWeight:sel?600:400,transition:"all .14s",fontSize:13.5,display:"flex",alignItems:"center",gap:12,boxShadow:sel?"0 0 0 3px rgba(59,110,245,.12)":"none" }}>
                    <span style={{ width:24,height:24,borderRadius:"50%",border:`1.5px solid ${sel?"#6eaaff":"#1c2a44"}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:10,flexShrink:0,background:sel?"linear-gradient(135deg,#3b6ef5,#6c44e0)":"transparent",color:sel?"#fff":"#384c66",fontWeight:700,fontFamily:"'JetBrains Mono',monospace" }}>
                      {String.fromCharCode(65+i)}
                    </span>
                    {opt}
                  </button>
                );
              })}
            </div>
          ):(
            <textarea value={ans[q.id]||""} onChange={e=>setAns(a=>({...a,[q.id]:e.target.value}))}
              placeholder="Type your answer here…" rows={3}
              style={{ width:"100%",padding:13,background:"#0f1422",border:"2px solid #1c2a44",borderRadius:11,color:"#e8edf8",fontSize:14,resize:"vertical",fontFamily:"inherit" }}
              onFocus={e=>e.target.style.borderColor="#3b6ef5"} onBlur={e=>e.target.style.borderColor="#1c2a44"}/>
          )}

          <div style={{ display:"flex",justifyContent:"space-between",marginTop:20 }}>
            <button className="btn-ghost" onClick={()=>{if(curQ>0){setCurQ(c=>c-1);setPerQt(TIME_PER_Q);}}} disabled={curQ===0} style={{ padding:"10px 16px",fontSize:13,opacity:curQ===0?.3:1 }}>← Prev</button>
            <button className="btn-primary" onClick={goNext} style={{ padding:"10px 20px",fontSize:13 }}>
              {curQ<questions.length-1?"Next →":"Review →"}
            </button>
          </div>
        </div>

        <div className="card" style={{ marginTop:14,padding:13 }}>
          <p style={{ color:"#2d3e56",fontSize:10,fontWeight:600,marginBottom:7,textTransform:"uppercase",letterSpacing:".07em" }}>Quick Nav</p>
          <div style={{ display:"flex",flexWrap:"wrap",gap:5 }}>
            {questions.map((qq,i)=>(
              <button key={i} onClick={()=>{setCurQ(i);setPerQt(TIME_PER_Q);}}
                style={{ width:28,height:28,borderRadius:6,border:`1.5px solid ${i===curQ?"#3b6ef5":ans[qq.id]?"#0a4d30":"#141c2e"}`,background:i===curQ?"linear-gradient(135deg,#2652cc,#5430b8)":ans[qq.id]?"#031810":"#0b0e18",color:i===curQ?"#fff":ans[qq.id]?"#10d67c":"#384c66",fontWeight:700,fontSize:11,cursor:"pointer",position:"relative" }}>
                {i+1}
                {flagged.has(qq.id)&&<span style={{ position:"absolute",top:-3,right:-3,width:6,height:6,background:"#f0a742",borderRadius:"50%" }}/>}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// RESULT SCREEN
// ─────────────────────────────────────────────────────────────
function ResultScreen({ result, questions, onBack }) {
  const pct=result.total>0?result.score/result.total:0;
  const pctRnd=Math.round(pct*100);
  const grade=gradeLetter(pctRnd),gc=gradeColor(pctRnd);
  const auto=result.submittedBy&&result.submittedBy!=="student";
  const [aiFeedback,setAiFeedback]=useState("");
  const [loadingFb, setLoadingFb] =useState(false);
  const [fbSaved,   setFbSaved]   =useState(false);
  const creditsEarned = pctRnd>=90?50:pctRnd>=70?35:pctRnd>=50?20:5;

  const getFeedback=async()=>{
    setLoadingFb(true);
    try {
      const fb=await generateFeedbackWithAI({
        studentName:result.name, examTitle:result.examTitle,
        subject:result.examTitle, grade:result.grade,
        score:result.score, total:result.total,
        questions, answers:result.answers||{}
      });
      setAiFeedback(fb);
      setFbSaved(true);
    } catch(e) { setAiFeedback("Could not generate feedback. Please try again later."); }
    setLoadingFb(false);
  };

  return (
    <div style={{ minHeight:"100vh",background:"#030609",padding:24,color:"#e8edf8" }}>
      <GS/>
      <div style={{ maxWidth:660,margin:"0 auto" }}>
        {auto&&<div style={{ background:"#200408",border:"1px solid #4d0e18",borderRadius:10,padding:"10px 14px",marginBottom:14,fontSize:12,color:"#f0a742" }}>⚠ Auto-submitted: {result.submittedBy==="tabswitch"?"tab switching detected":"time ran out"}.</div>}

        <div className="card" style={{ padding:30,textAlign:"center",marginBottom:16,animation:"fadeUp .5s ease" }}>
          <div style={{ fontSize:44,marginBottom:10 }}>🎓</div>
          <h1 style={{ fontSize:22,fontWeight:800,marginBottom:3,color:"#eef3ff",fontFamily:"'Syne',sans-serif" }}>Exam Complete!</h1>
          <p style={{ color:"#2d3e56",marginBottom:22,fontSize:13 }}>{result.examTitle}</p>
          <DonutChart score={result.score} total={result.total}/>
          <div style={{ marginTop:18,display:"inline-block",background:gc+"22",border:`2px solid ${gc}44`,borderRadius:10,padding:"6px 20px" }}>
            <span style={{ color:gc,fontSize:18,fontWeight:800 }}>Grade: {grade}</span>
          </div>
          <p style={{ color:"#2d3e56",marginTop:10,fontSize:13 }}>{result.score}/{result.total} marks</p>
          <div style={{ marginTop:14,display:"inline-flex",alignItems:"center",gap:8,background:"linear-gradient(135deg,#1a1004,#0a0c04)",border:"1px solid #4a3a08",borderRadius:20,padding:"6px 16px" }}>
            <span style={{ fontSize:16 }}>⭐</span>
            <span style={{ fontFamily:"'JetBrains Mono',monospace",fontWeight:700,fontSize:14,color:"#f0a742" }}>+{creditsEarned} credits earned!</span>
          </div>
        </div>

        {/* AI Feedback */}
        <div className="card" style={{ padding:22,marginBottom:14 }}>
          <div style={{ display:"flex",justifyContent:"space-between",alignItems:"center",marginBottom:14 }}>
            <h3 style={{ fontWeight:700,fontSize:14,fontFamily:"'Syne',sans-serif" }}>💡 AI Personalised Feedback</h3>
            {!aiFeedback&&<button className="btn-tutor" onClick={getFeedback} disabled={loadingFb} style={{ padding:"8px 16px",fontSize:12 }}>
              {loadingFb?"Generating…":"Get AI Feedback"}
            </button>}
          </div>
          {loadingFb&&<div className="ai-loading" style={{ height:80 }}/>}
          {aiFeedback&&(
            <div style={{ background:"linear-gradient(135deg,#031810,#04140a)",border:"1px solid #0a4030",borderRadius:10,padding:16 }}>
              <p style={{ color:"#86efac",fontSize:13,lineHeight:1.75 }}>{aiFeedback}</p>
            </div>
          )}
          {!aiFeedback&&!loadingFb&&<p style={{ color:"#384c66",fontSize:13 }}>Click the button above to get personalised AI feedback based on your performance.</p>}
        </div>

        <div className="card" style={{ padding:22,marginBottom:14 }}>
          <h3 style={{ fontWeight:700,marginBottom:14,fontSize:14,fontFamily:"'Syne',sans-serif" }}>Answer Review</h3>
          <div style={{ display:"grid",gap:7 }}>
            {questions.map((q,i)=>{
              const ua=result.answers?.[q.id]||"";
              const ok=q.type==="mcq"?ua===q.answer:gradeShortAnswer(ua,q.answer);
              return (
                <div key={q.id} style={{ padding:"10px 13px",background:ok?"#031810":"#180308",border:`1px solid ${ok?"#0a4020":"#40080e"}`,borderRadius:9 }}>
                  <div style={{ display:"flex",justifyContent:"space-between",gap:10 }}>
                    <div style={{ flex:1 }}>
                      <span style={{ color:"#2d3e56",fontSize:10 }}>Q{i+1}</span>
                      <p style={{ fontSize:12,color:"#7a8fad",marginTop:1 }}>{q.question}</p>
                      <p style={{ fontSize:11,color:"#4f637d",marginTop:3 }}>Your: <span style={{ color:ok?"#10d67c":"#f87171",fontWeight:600 }}>{ua||"—"}</span></p>
                      {!ok&&<p style={{ fontSize:11,color:"#86efac",marginTop:2 }}>Correct: <span style={{ fontWeight:600 }}>{q.answer}</span></p>}
                    </div>
                    <span style={{ fontSize:16 }}>{ok?"✅":"❌"}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <button className="btn-ghost" onClick={onBack} style={{ width:"100%",padding:13 }}>← Back to Dashboard</button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// TUTOR PANEL
// ─────────────────────────────────────────────────────────────
// ─────────────────────────────────────────────────────────────
// API KEY SETTINGS COMPONENT
// ─────────────────────────────────────────────────────────────
function ApiKeySettings() {
  const [key,    setKey]    = useState(getApiKey);
  const [saved,  setSaved]  = useState(false);
  const [show,   setShow]   = useState(false);

  const save = () => {
    saveApiKey(key.trim());
    setSaved(true);
    setTimeout(()=>setSaved(false), 2500);
  };

  return (
    <div style={{ display:"grid",gap:12 }}>
      <div>
        <label className="label">Claude API Key</label>
        <div style={{ display:"flex",gap:8 }}>
          <input
            className="input"
            type={show?"text":"password"}
            value={key}
            onChange={e=>setKey(e.target.value)}
            placeholder="sk-ant-api03-..."
            style={{ flex:1 }}
          />
          <button onClick={()=>setShow(s=>!s)}
            style={{ background:"var(--surface3)",border:"1px solid var(--border2)",borderRadius:"var(--r-sm)",padding:"8px 13px",color:"var(--text2)",cursor:"pointer",fontSize:12 }}>
            {show?"🙈":"👁"}
          </button>
        </div>
      </div>
      {key && (
        <div style={{ padding:"9px 13px",background:"#031810",border:"1px solid #0a4d30",borderRadius:8,fontSize:11,color:"#10d67c" }}>
          ✓ Key loaded — {key.length} characters
        </div>
      )}
      <div style={{ display:"flex",gap:10,alignItems:"center" }}>
        <button className="btn-primary" onClick={save} disabled={!key.trim()} style={{ padding:"10px 22px",fontSize:13 }}>
          Save Key
        </button>
        {saved&&<span style={{ color:"#10d67c",fontSize:12,fontWeight:600 }}>✓ Saved to session!</span>}
      </div>
      <p style={{ color:"var(--text3)",fontSize:11,lineHeight:1.5 }}>
        ⚠ Key is stored in your browser session only and never sent to our servers.<br/>
        You'll need to re-enter it after closing the tab.
      </p>
    </div>
  );
}


function TutorPanel({ user, onLogout, initQuestions, initUsers, initExams, initResults, initSubjects, initGrades, initSyllabi, initTutorSubjects, onNewStudent }) {
  const [tab,       setTab]       = useState("dashboard");
  const [questions, setQuestions] = useState(initQuestions);
  const [students,  setStudents]  = useState(initUsers.filter(u=>u.role==="student"&&u.tutorId===user.username));
  const [allStudents]             = useState(initUsers.filter(u=>u.role==="student"));
  const [exams,     setExams]     = useState(initExams.filter(e=>e.createdBy===user.username));
  const [results,   setResults]   = useState(initResults);
  const [subjects]                = useState(initSubjects);
  const [grades]                  = useState(initGrades);
  const [syllabi]                 = useState(initSyllabi);

  // My registered subjects (approved)
  const [mySubjs, setMySubjs] = useState(
    initTutorSubjects.filter(ts=>ts.tutorId===user.username&&ts.approved==="approved")
  );
  const pendingSubjs = initTutorSubjects.filter(ts=>ts.tutorId===user.username&&ts.approved==="pending");

  // New exam form
  const [ne, setNe] = useState({ title:"",grade:grades[0]||"",syllabus:syllabi[0]||"",subject:"",deadline:"",durationMins:30,examType:"chapter",chapter:"" });
  const [examSaving,setExamSaving]=useState(false);
  const [examSaved, setExamSaved] =useState(false);

  // New question form
  const [nq, setNq] = useState({ type:"mcq",grade:grades[0]||"",syllabus:syllabi[0]||"",subject:"",question:"",options:["","","",""],answerIndex:0,answer:"",marks:2,difficulty:"medium",chapter:"" });
  const [qErr, setQErr] = useState("");

  // AI question generation
  const [aiPrompt, setAiPrompt] = useState("");
  const [aiCount,  setAiCount]  = useState(5);
  const [aiDiff,   setAiDiff]   = useState("medium");
  const [aiChapter,setAiChapter]= useState("");
  const [aiExamType,setAiExamType]=useState("chapter");
  const [aiLoading,setAiLoading]=useState(false);
  const [aiMsg,    setAiMsg]    = useState("");
  const [aiSubject,setAiSubject]=useState(mySubjs[0]?.subjectName||"");
  const [aiGrade,  setAiGrade]  = useState(mySubjs[0]?.grade||grades[0]||"");
  const [aiSyllabus,setAiSyllabus]=useState(mySubjs[0]?.syllabus||syllabi[0]||"");

  // New student
  const [ns, setNs] = useState({ name:"",grade:grades[0]||"",syllabus:syllabi[0]||"",subjects:[] });
  const [newCreds,  setNewCreds]  = useState(null);
  const [nsErr,     setNsErr]     = useState("");

  // Subject registration
  const [regSubj, setRegSubj] = useState("");
  const [regGrade, setRegGrade] = useState(grades[0]||"");
  const [regSyllabus, setRegSyllabus] = useState(syllabi[0]||"");
  const [regMsg,   setRegMsg]  = useState("");

  // My stats
  const myStudentNames = new Set(students.map(s=>s.username));
  const myResults = results.filter(r=>myStudentNames.has(r.username));
  const avg = myResults.length?Math.round(myResults.reduce((s,r)=>s+Number(r.score)/Number(r.total)*100,0)/myResults.length):0;
  const passed = myResults.filter(r=>Number(r.score)/Number(r.total)>=0.5).length;

  const validateQ = ()=>{
    if(!nq.question.trim()) return "Question text is required.";
    if(nq.type==="mcq"){
      const opts=nq.options.map(o=>o.trim());
      if(opts.some(o=>!o)) return "All 4 options must be filled in.";
      if(new Set(opts).size!==opts.length) return "All options must be unique.";
    } else { if(!nq.answer.trim()) return "Correct answer is required."; }
    return null;
  };

  const addQuestion=()=>{
    const err=validateQ();
    if(err){setQErr(err);return;} setQErr("");
    const answer=nq.type==="mcq"?nq.options[nq.answerIndex].trim():nq.answer.trim();
    const entry={...nq,id:"q_"+Date.now(),answer,options:nq.type==="mcq"?[...nq.options]:[]};
    setQuestions(qs=>[...qs,entry]);
    setNq(q=>({...q,question:"",options:["","","",""],answer:"",answerIndex:0}));
    apiPost({ type:"newQuestion",qtype:entry.type,grade:entry.grade,syllabus:entry.syllabus,subject:entry.subject,question:entry.question,option_a:entry.options[0]||"",option_b:entry.options[1]||"",option_c:entry.options[2]||"",option_d:entry.options[3]||"",answer,marks:entry.marks,createdBy:user.username,difficulty:entry.difficulty,chapter:entry.chapter });
  };

  const createExam=async()=>{
    if(!ne.title.trim()||!ne.deadline) return;
    const id="exam_"+Date.now();
    const title=ne.title.trim(),grade=ne.grade,syllabus=ne.syllabus,subject=ne.subject||"",deadline=ne.deadline,durationMins=String(ne.durationMins||30),examType=ne.examType,chapter=ne.chapter;
    setExams(e=>[...e,{id,title,grade,syllabus,subject,deadline,durationMins:ne.durationMins||30,status:"active",createdBy:user.username,examType,chapter,createdAt:new Date().toISOString().split("T")[0]}]);
    setNe({title:"",grade:grades[0]||"",syllabus:syllabi[0]||"",subject:"",deadline:"",durationMins:30,examType:"chapter",chapter:""});
    setExamSaving(true);
    await apiPost({type:"newExam",id,title,grade,syllabus,subject,deadline,durationMins,status:"active",createdBy:user.username,examType,chapter,createdAt:new Date().toISOString().split("T")[0]});
    setExamSaving(false);setExamSaved(true);setTimeout(()=>setExamSaved(false),3000);
  };

  const createStudent=async()=>{
    if(!ns.name.trim()){setNsErr("Name is required.");return;}
    if(ns.subjects.length===0){setNsErr("At least one subject is required.");return;}
    setNsErr("");
    const username=genUsername(ns.name),password=genPwd();
    const student={username,password,name:ns.name.trim(),role:"student",grade:ns.grade,syllabus:ns.syllabus,subjects:ns.subjects,tutorId:user.username,credits:"0"};
    setStudents(s=>[...s,student]);
    if(typeof onNewStudent==="function") onNewStudent(student);
    setNewCreds({username,password,name:ns.name.trim(),grade:ns.grade,syllabus:ns.syllabus});
    setNs({name:"",grade:grades[0]||"",syllabus:syllabi[0]||"",subjects:[]});
    await apiPost({type:"newUser",username,password,name:student.name,role:"student",grade:ns.grade,syllabus:ns.syllabus,subjects:ns.subjects,tutorId:user.username,credits:"0"});
  };

  const registerSubject=async()=>{
    if(!regSubj.trim()){setRegMsg("Select a subject.");return;}
    const existing=initTutorSubjects.find(ts=>ts.tutorId===user.username&&ts.subjectName===regSubj&&ts.grade===regGrade);
    if(existing){setRegMsg("Already registered for this subject.");return;}
    const subj=subjects.find(s=>s.name===regSubj);
    await apiPost({type:"registerTutorSubject",tutorId:user.username,subjectId:subj?.id||"subj_"+Date.now(),subjectName:regSubj,grade:regGrade,syllabus:regSyllabus,approved:"pending"});
    setRegMsg("✓ Registration submitted! Awaiting admin approval.");
    setTimeout(()=>setRegMsg(""),4000);
  };

  const generateAI=async()=>{
    if(!aiPrompt.trim()&&!aiSubject){setAiMsg("Enter a prompt or topic.");return;}
    setAiLoading(true);setAiMsg("");
    try {
      const qs=await generateQuestionsWithAI({
        prompt:aiPrompt||`Generate ${aiCount} questions for ${aiSubject}`,
        subject:aiSubject,grade:aiGrade,syllabus:aiSyllabus,
        chapter:aiChapter,examType:aiExamType,count:aiCount,
        difficulty:aiDiff,tutorName:user.name
      });
      if(!Array.isArray(qs)||qs.length===0){setAiMsg("AI returned no questions. Try rephrasing your prompt.");setAiLoading(false);return;}
      const parsed=qs.map(q=>({
        ...q, id:"q_ai_"+Date.now()+"_"+Math.random(),
        options:q.type==="mcq"?[q.option_a,q.option_b,q.option_c,q.option_d].filter(Boolean):[],
        grade:aiGrade,syllabus:aiSyllabus,subject:aiSubject,marks:Number(q.marks)||2,
      }));
      setQuestions(prev=>[...prev,...parsed]);
      await apiPost({type:"bulkAddQuestions",questions:JSON.stringify(qs),grade:aiGrade,syllabus:aiSyllabus,subject:aiSubject,chapter:aiChapter,createdBy:user.username});
      setAiMsg(`✓ ${parsed.length} questions generated and saved!`);
      setAiPrompt("");
    } catch(e){setAiMsg("Error: "+e.message);}
    setAiLoading(false);
  };

  const myFilteredQ=questions.filter(q=>q.createdBy===user.username||mySubjs.some(ts=>ts.subjectName===q.subject&&ts.grade===q.grade));

  const TABS=[["dashboard","📊 Dashboard"],["students","👥 Students"],["exams","📋 Exams"],["questions","❓ Questions"],["ai","🤖 AI Assistant"],["register","📚 My Subjects"],["settings","⚙ Settings"]];

  return (
    <div style={{ minHeight:"100vh",background:"#030609",color:"#e8edf8" }}>
      <GS/>
      <div className="app-header">
        <div style={{ display:"flex",alignItems:"center",gap:12 }}>
          <div style={{ width:36,height:36,background:"linear-gradient(135deg,#0c7f9f,#065f7a)",borderRadius:10,display:"flex",alignItems:"center",justifyContent:"center",fontSize:17,boxShadow:"0 2px 10px rgba(8,145,178,.3)" }}>🧑‍🏫</div>
          <div>
            <p style={{ fontWeight:800,fontSize:14,fontFamily:"'Syne',sans-serif",letterSpacing:"-.02em",background:"linear-gradient(135deg,#fff,#7ae8f8)",WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent" }}>ExamHub</p>
            <p style={{ color:"#2d3e56",fontSize:10,fontFamily:"'JetBrains Mono',monospace",letterSpacing:".05em" }}>TUTOR: {user.name.split(" ")[0].toUpperCase()}</p>
          </div>
        </div>
        <div style={{ display:"flex",alignItems:"center",gap:10 }}>
          <span className="role-tutor">Tutor</span>
          <button className="btn-ghost" onClick={onLogout} style={{ padding:"7px 14px",fontSize:12 }}>Sign Out</button>
        </div>
      </div>

      <div className="tab-nav" style={{ padding:"0 24px" }}>
        {TABS.map(([k,l])=>(
          <button key={k} onClick={()=>setTab(k)} className={`tab-btn${tab===k?" active":""}`}>{l}</button>
        ))}
      </div>

      <div style={{ padding:"22px 20px",maxWidth:1000,margin:"0 auto" }}>

        {/* DASHBOARD */}
        {tab==="dashboard"&&(
          <div style={{ animation:"fadeUp .3s ease" }}>
            <div style={{ display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:12,marginBottom:22 }}>
              {[["👥","Students",students.length,"#6eaaff"],["📝","Results",myResults.length,"#10d67c"],["📈","Avg Score",avg+"%","#b09aff"],["✅","Pass Rate",myResults.length?Math.round(passed/myResults.length*100)+"%":"—","#10d67c"],["📋","Exams",exams.length,"#f0a742"],["❓","Questions",myFilteredQ.length,"#fbbf24"]].map(([ic,lb,val,col],i)=>(
                <div key={i} className="stat-card">
                  <div style={{ fontSize:20,marginBottom:5 }}>{ic}</div>
                  <div style={{ fontSize:22,fontWeight:800,color:col,fontFamily:"'Syne',sans-serif" }}>{val}</div>
                  <div style={{ color:"#2d3e56",fontSize:10,marginTop:2,fontFamily:"'JetBrains Mono',monospace",textTransform:"uppercase",letterSpacing:".05em" }}>{lb}</div>
                </div>
              ))}
            </div>
            {pendingSubjs.length>0&&(
              <div style={{ background:"linear-gradient(135deg,#031820,#041424)",border:"1px solid #0c454e",borderRadius:"var(--r)",padding:16,marginBottom:16 }}>
                <p style={{ color:"#1ec8e0",fontWeight:700,fontSize:13,marginBottom:4 }}>⏳ Pending Subject Approvals ({pendingSubjs.length})</p>
                <p style={{ color:"#2d3e56",fontSize:12 }}>Your subject registrations are awaiting admin approval: {pendingSubjs.map(s=>s.subjectName).join(", ")}</p>
              </div>
            )}
            {mySubjs.length>0&&(
              <div className="card" style={{ padding:22,marginBottom:16 }}>
                <h3 className="sec-title">My Approved Subjects</h3>
                <div style={{ display:"flex",flexWrap:"wrap",gap:8 }}>
                  {mySubjs.map(ts=>(
                    <div key={ts.subjectId} style={{ display:"flex",alignItems:"center",gap:8,background:"var(--tutor-dim)",border:"1px solid var(--tutor-b)",borderRadius:10,padding:"8px 14px" }}>
                      <span style={{ fontSize:13,color:"var(--tutor)",fontWeight:600 }}>{ts.subjectName}</span>
                      <GradeTag grade={ts.grade}/><SyllabusTag syllabus={ts.syllabus}/>
                    </div>
                  ))}
                </div>
              </div>
            )}
            {myResults.length>0&&(
              <div className="card" style={{ padding:22 }}>
                <h3 className="sec-title">Student Performance</h3>
                <BarChart results={myResults.slice(-8)}/>
              </div>
            )}
          </div>
        )}

        {/* STUDENTS */}
        {tab==="students"&&(
          <div style={{ animation:"fadeUp .3s ease" }}>
            <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:20,marginBottom:22 }}>
              <div className="card" style={{ padding:22 }}>
                <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,marginBottom:16,fontSize:14,color:"#6eaaff" }}>➕ Create Student</h3>
                <div style={{ display:"grid",gap:10 }}>
                  <div className="field">
                    <label className="label">Full Name</label>
                    <input className="input" value={ns.name} onChange={e=>setNs(n=>({...n,name:e.target.value}))} placeholder="e.g. Kavya Perera"/>
                  </div>
                  <div className="field">
                    <label className="label">Grade</label>
                    <select className="select" value={ns.grade} onChange={e=>setNs(n=>({...n,grade:e.target.value,subjects:[]}))}>
                      {grades.map(g=><option key={g}>{g}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label className="label">Syllabus</label>
                    <select className="select" value={ns.syllabus} onChange={e=>setNs(n=>({...n,syllabus:e.target.value,subjects:[]}))}>
                      {syllabi.map(s=><option key={s}>{s}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label className="label">Subjects <span style={{ color:"#ff3d5a",fontFamily:"normal" }}>*</span></label>
                    <SubjectPicker selected={ns.subjects} onChange={v=>setNs(n=>({...n,subjects:v}))} grade={ns.grade} syllabus={ns.syllabus} allSubjects={subjects} required={true}/>
                  </div>
                  {nsErr&&<p style={{ color:"#ff3d5a",fontSize:12 }}>⚠ {nsErr}</p>}
                  <button className="btn-tutor" onClick={createStudent} disabled={!ns.name.trim()||ns.subjects.length===0} style={{ padding:11 }}>
                    Create & Generate Credentials
                  </button>
                </div>
                {newCreds&&(
                  <div style={{ marginTop:16,background:"linear-gradient(135deg,#021a0c,#031220)",border:"1px solid var(--green-b)",borderRadius:10,padding:14 }}>
                    <p style={{ color:"#10d67c",fontWeight:700,fontSize:12,marginBottom:8 }}>✅ Share with student:</p>
                    <p style={{ fontSize:12,color:"#86efac" }}>👤 <b>{newCreds.name}</b></p>
                    <p style={{ fontSize:12,color:"#86efac" }}>🆔 Username: <code style={{ marginLeft:4,background:"#031810",padding:"1px 7px",borderRadius:4,fontFamily:"'JetBrains Mono',monospace" }}>{newCreds.username}</code></p>
                    <p style={{ fontSize:12,color:"#86efac" }}>🔑 Password: <code style={{ marginLeft:4,background:"#031810",padding:"1px 7px",borderRadius:4,fontFamily:"'JetBrains Mono',monospace" }}>{newCreds.password}</code></p>
                    <button onClick={()=>setNewCreds(null)} style={{ marginTop:8,background:"none",border:"none",color:"#384c66",fontSize:11,cursor:"pointer" }}>Dismiss ✕</button>
                  </div>
                )}
              </div>
              <div className="card" style={{ padding:22 }}>
                <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,marginBottom:14,fontSize:14,color:"#7a8fad" }}>My Students ({students.length})</h3>
                <div style={{ display:"grid",gap:8 }}>
                  {students.map((u,i)=>(
                    <div key={i} className="card" style={{ padding:"12px 16px",display:"flex",alignItems:"center",gap:10 }}>
                      <div style={{ width:34,height:34,borderRadius:9,background:"linear-gradient(135deg,#031820,#041830)",border:"1px solid var(--tutor-b)",display:"flex",alignItems:"center",justifyContent:"center",fontWeight:800,fontSize:14,color:"var(--tutor)",flexShrink:0 }}>{u.name[0]?.toUpperCase()}</div>
                      <div style={{ minWidth:0 }}>
                        <p style={{ fontWeight:600,fontSize:13,color:"#e8edf8" }}>{u.name}</p>
                        <div style={{ display:"flex",gap:4,marginTop:2,flexWrap:"wrap" }}>
                          <GradeTag grade={u.grade}/><SyllabusTag syllabus={u.syllabus}/>
                          <span style={{ color:"#384c66",fontSize:10 }}>{myResults.filter(r=>r.username===u.username).length} exams</span>
                        </div>
                      </div>
                    </div>
                  ))}
                  {students.length===0&&<p style={{ color:"#384c66",fontSize:12,textAlign:"center",padding:20 }}>No students assigned yet. Create students above.</p>}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* EXAMS */}
        {tab==="exams"&&(
          <div style={{ animation:"fadeUp .3s ease" }}>
            <div className="card" style={{ padding:22,marginBottom:20 }}>
              <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,marginBottom:16,fontSize:14,color:"#6eaaff" }}>➕ Schedule New Exam</h3>
              <div style={{ display:"grid",gap:10 }}>
                <input className="input" value={ne.title} onChange={e=>setNe(n=>({...n,title:e.target.value}))} placeholder="Exam title…"/>
                <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8 }}>
                  <select className="select" value={ne.grade} onChange={e=>setNe(n=>({...n,grade:e.target.value}))}>
                    {grades.map(g=><option key={g}>{g}</option>)}
                  </select>
                  <select className="select" value={ne.syllabus} onChange={e=>setNe(n=>({...n,syllabus:e.target.value}))}>
                    {syllabi.map(s=><option key={s}>{s}</option>)}
                  </select>
                  <select className="select" value={ne.subject} onChange={e=>setNe(n=>({...n,subject:e.target.value}))}>
                    <option value="">-- Subject --</option>
                    {mySubjs.filter(ts=>ts.grade===ne.grade&&ts.syllabus===ne.syllabus).map(ts=><option key={ts.subjectId} value={ts.subjectName}>{ts.subjectName}</option>)}
                  </select>
                </div>
                <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8 }}>
                  <div className="field">
                    <label className="label">Exam Type</label>
                    <select className="select" value={ne.examType} onChange={e=>setNe(n=>({...n,examType:e.target.value}))}>
                      <option value="chapter">Chapter Revision</option>
                      <option value="term">Term Exam</option>
                      <option value="final">Final Exam</option>
                      <option value="mock">Mock Exam</option>
                      <option value="general">General</option>
                    </select>
                  </div>
                  <div className="field">
                    <label className="label">Chapter / Topic</label>
                    <input className="input" value={ne.chapter} onChange={e=>setNe(n=>({...n,chapter:e.target.value}))} placeholder="e.g. Chapter 3"/>
                  </div>
                  <div className="field">
                    <label className="label">Duration (min)</label>
                    <input className="input" type="number" value={ne.durationMins} min={5} max={180} onChange={e=>setNe(n=>({...n,durationMins:parseInt(e.target.value)||30}))}/>
                  </div>
                </div>
                <div className="field">
                  <label className="label">Deadline</label>
                  <input className="input" type="date" value={ne.deadline} onChange={e=>setNe(n=>({...n,deadline:e.target.value}))}/>
                </div>
                <button className="btn-tutor" onClick={createExam} disabled={examSaving||!ne.title.trim()||!ne.deadline||!ne.subject} style={{ padding:11 }}>
                  {examSaving?"Saving…":"Publish Exam"}
                </button>
                {examSaved&&<p style={{ color:"#10d67c",fontSize:12,fontWeight:600 }}>✅ Exam saved!</p>}
                {!ne.subject&&<p style={{ color:"#f0a742",fontSize:11 }}>⚠ You must register for a subject first (My Subjects tab) to create exams for it.</p>}
              </div>
            </div>
            <h3 className="sec-title">My Exams ({exams.length})</h3>
            <div style={{ display:"grid",gap:9 }}>
              {exams.map((ex,i)=>{
                const done=isPast(ex.deadline),subs=results.filter(r=>r.examId===ex.id).length;
                return (
                  <div key={ex.id||i} className="card card-hover" style={{ padding:"14px 18px",display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,opacity:done?.7:1 }}>
                    <div style={{ flex:1,minWidth:0 }}>
                      <div style={{ display:"flex",gap:5,marginBottom:5,flexWrap:"wrap" }}>
                        <GradeTag grade={ex.grade}/><SyllabusTag syllabus={ex.syllabus}/>
                        <span className="tag" style={{ background:"#0d0a22",color:"#b09aff",border:"1px solid #3a1578" }}>{ex.subject}</span>
                        <span className="tag tag-ai">{ex.examType||"general"}</span>
                        {done&&<span style={{ fontSize:10,color:"#7a8fad",background:"#1c2a44",border:"1px solid #283d60",borderRadius:5,padding:"1px 6px" }}>Expired</span>}
                      </div>
                      <p style={{ fontWeight:600,fontSize:13,color:"#e8edf8" }}>{ex.title}</p>
                      <p style={{ color:"#2d3e56",fontSize:11 }}>Deadline: {ex.deadline} · {ex.durationMins} min{ex.chapter?" · "+ex.chapter:""}</p>
                    </div>
                    <div style={{ textAlign:"right",flexShrink:0 }}>
                      <p style={{ fontWeight:700,fontSize:14,color:"#6eaaff" }}>{subs}</p>
                      <p style={{ color:"#2d3e56",fontSize:10 }}>submissions</p>
                    </div>
                  </div>
                );
              })}
              {exams.length===0&&<div className="card empty"><div className="ei">📋</div><h3>No Exams Yet</h3><p>Create your first exam above.</p></div>}
            </div>
          </div>
        )}

        {/* QUESTIONS */}
        {tab==="questions"&&(
          <div style={{ animation:"fadeUp .3s ease" }}>
            <div className="card" style={{ padding:22,marginBottom:20 }}>
              <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,marginBottom:16,fontSize:14,color:"#6eaaff" }}>➕ Add Question Manually</h3>
              <div style={{ display:"grid",gap:10 }}>
                <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr 1fr 60px",gap:8 }}>
                  <select className="select" value={nq.grade} onChange={e=>setNq(q=>({...q,grade:e.target.value}))}>{grades.map(g=><option key={g}>{g}</option>)}</select>
                  <select className="select" value={nq.syllabus} onChange={e=>setNq(q=>({...q,syllabus:e.target.value}))}>{syllabi.map(s=><option key={s}>{s}</option>)}</select>
                  <select className="select" value={nq.type} onChange={e=>setNq(q=>({...q,type:e.target.value}))}><option value="mcq">MCQ</option><option value="short">Short</option></select>
                  <input className="input" type="number" value={nq.marks} min={1} max={10} onChange={e=>setNq(q=>({...q,marks:parseInt(e.target.value)||1}))} placeholder="Mk"/>
                </div>
                <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:8 }}>
                  <select className="select" value={nq.subject} onChange={e=>setNq(q=>({...q,subject:e.target.value}))}>
                    <option value="">-- Subject --</option>
                    {mySubjs.filter(ts=>ts.grade===nq.grade&&ts.syllabus===nq.syllabus).map(ts=><option key={ts.subjectId} value={ts.subjectName}>{ts.subjectName}</option>)}
                  </select>
                  <input className="input" value={nq.chapter} onChange={e=>setNq(q=>({...q,chapter:e.target.value}))} placeholder="Chapter / Topic"/>
                </div>
                <select className="select" value={nq.difficulty} onChange={e=>setNq(q=>({...q,difficulty:e.target.value}))}><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option></select>
                <input className="input" value={nq.question} onChange={e=>setNq(q=>({...q,question:e.target.value}))} placeholder="Question text…"/>
                {nq.type==="mcq"?(
                  <div style={{ display:"grid",gap:7 }}>
                    <p style={{ color:"#4a5f7a",fontSize:11,marginBottom:2 }}>Fill all 4 options, then click the circle to mark the correct answer:</p>
                    {nq.options.map((opt,i)=>{
                      const correct=nq.answerIndex===i,label=String.fromCharCode(65+i);
                      return (
                        <div key={i} style={{ display:"flex",gap:8,alignItems:"center" }}>
                          <button type="button" onClick={()=>setNq(q=>({...q,answerIndex:i}))}
                            style={{ width:30,height:30,borderRadius:"50%",flexShrink:0,background:correct?"linear-gradient(135deg,#0a4030,#0c5038)":"#0f1422",border:`2px solid ${correct?"#10d67c":"#1c2a44"}`,color:correct?"#10d67c":"#2d3e56",cursor:"pointer",fontSize:13,fontWeight:800,display:"flex",alignItems:"center",justifyContent:"center",transition:"all .15s" }}>
                            {correct?"✓":label}
                          </button>
                          <input className="input" value={opt} style={{ flex:1,borderColor:correct?"#0a4030":undefined }}
                            onChange={e=>setNq(q=>({...q,options:q.options.map((o,j)=>j===i?e.target.value:o)}))}
                            placeholder={`Option ${label}`}/>
                        </div>
                      );
                    })}
                    {nq.options[nq.answerIndex]?.trim()&&<p style={{ color:"#10d67c",fontSize:11 }}>✓ Correct: <strong>Option {String.fromCharCode(65+nq.answerIndex)}</strong> — "{nq.options[nq.answerIndex].trim()}"</p>}
                  </div>
                ):(
                  <input className="input" value={nq.answer} onChange={e=>setNq(q=>({...q,answer:e.target.value}))} placeholder="Correct answer…" style={{ borderColor:"#0a4030",color:"#10d67c" }}/>
                )}
                {qErr&&<p style={{ color:"#ff3d5a",fontSize:12,fontWeight:600 }}>⚠ {qErr}</p>}
                <button className="btn-tutor" onClick={addQuestion} style={{ padding:10 }}>Add Question</button>
              </div>
            </div>
            <h3 className="sec-title">My Questions ({myFilteredQ.length})</h3>
            <div style={{ display:"grid",gap:8 }}>
              {myFilteredQ.slice(-20).reverse().map((q,i)=>(
                <div key={q.id} className="card" style={{ padding:"12px 15px",display:"flex",justifyContent:"space-between",alignItems:"flex-start" }}>
                  <div style={{ flex:1 }}>
                    <div style={{ display:"flex",gap:5,marginBottom:5,flexWrap:"wrap" }}>
                      <GradeTag grade={q.grade}/><SyllabusTag syllabus={q.syllabus}/>
                      <span className="tag" style={{ background:"#0d0a22",color:"#b09aff",border:"1px solid #3a1578" }}>{q.subject}</span>
                      <span className="tag" style={{ background:q.type==="mcq"?"#0e0c3a":"#031308",color:q.type==="mcq"?"#8a96f8":"#10d67c" }}>{q.type}</span>
                      <span style={{ color:"#2d3e56",fontSize:11,alignSelf:"center" }}>{q.marks}m</span>
                      {q.chapter&&<span style={{ color:"#384c66",fontSize:10 }}>{q.chapter}</span>}
                    </div>
                    <p style={{ color:"#e8edf8",fontSize:12 }}>{q.question}</p>
                    <p style={{ color:"#10d67c",fontSize:11,marginTop:3 }}>✓ {q.answer}</p>
                  </div>
                  <button onClick={()=>setQuestions(qs=>qs.filter(qq=>qq.id!==q.id))} style={{ background:"none",border:"none",color:"#2d3e56",cursor:"pointer",fontSize:16,padding:3,marginLeft:8 }}>✕</button>
                </div>
              ))}
              {myFilteredQ.length===0&&<div className="card empty"><div className="ei">❓</div><h3>No Questions Yet</h3><p>Add questions manually or use AI Assistant.</p></div>}
            </div>
          </div>
        )}

        {/* AI ASSISTANT */}
        {tab==="ai"&&(
          <div style={{ animation:"fadeUp .3s ease" }}>
            <div className="card" style={{ padding:26,marginBottom:20,border:"1px solid var(--tutor-b)",background:"linear-gradient(135deg,#030e16,#030c18)" }}>
              <div style={{ display:"flex",alignItems:"center",gap:10,marginBottom:20 }}>
                <span style={{ fontSize:28 }}>🤖</span>
                <div>
                  <h2 style={{ fontFamily:"'Syne',sans-serif",fontSize:18,fontWeight:800,color:"#e8edf8" }}>AI Question Generator</h2>
                  <p style={{ color:"#2d3e56",fontSize:12 }}>Generate exam questions from your instructions or past paper topics</p>
                </div>
              </div>
              <div style={{ display:"grid",gap:12 }}>
                <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8 }}>
                  <div className="field">
                    <label className="label">Subject</label>
                    <select className="select" value={aiSubject} onChange={e=>setAiSubject(e.target.value)}>
                      <option value="">-- Select Subject --</option>
                      {mySubjs.map(ts=><option key={ts.subjectId} value={ts.subjectName}>{ts.subjectName}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label className="label">Grade</label>
                    <select className="select" value={aiGrade} onChange={e=>setAiGrade(e.target.value)}>{grades.map(g=><option key={g}>{g}</option>)}</select>
                  </div>
                  <div className="field">
                    <label className="label">Syllabus</label>
                    <select className="select" value={aiSyllabus} onChange={e=>setAiSyllabus(e.target.value)}>{syllabi.map(s=><option key={s}>{s}</option>)}</select>
                  </div>
                </div>
                <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8 }}>
                  <div className="field">
                    <label className="label">Exam Type</label>
                    <select className="select" value={aiExamType} onChange={e=>setAiExamType(e.target.value)}>
                      <option value="chapter">Chapter Revision</option>
                      <option value="term">Term Exam</option>
                      <option value="final">Final OL/AL</option>
                      <option value="mock">Mock Exam</option>
                    </select>
                  </div>
                  <div className="field">
                    <label className="label">Chapter / Topic</label>
                    <input className="input" value={aiChapter} onChange={e=>setAiChapter(e.target.value)} placeholder="e.g. Photosynthesis"/>
                  </div>
                  <div className="field">
                    <label className="label">Difficulty</label>
                    <select className="select" value={aiDiff} onChange={e=>setAiDiff(e.target.value)}><option value="easy">Easy</option><option value="medium">Medium</option><option value="hard">Hard</option><option value="mixed">Mixed</option></select>
                  </div>
                </div>
                <div className="field">
                  <label className="label">No. of Questions</label>
                  <input className="input" type="number" value={aiCount} min={1} max={20} onChange={e=>setAiCount(parseInt(e.target.value)||5)} style={{ maxWidth:120 }}/>
                </div>
                <div className="field">
                  <label className="label">Your Instructions (optional)</label>
                  <textarea className="input" value={aiPrompt} onChange={e=>setAiPrompt(e.target.value)} rows={4}
                    placeholder={`Examples:\n• "Focus on human body systems — digestive and circulatory, mix MCQ and short answers"\n• "Past paper style questions for Chapter 5 — Forces and Motion"\n• "Hard level algebra questions similar to Cambridge OL 2023"`}
                    style={{ resize:"vertical" }}/>
                </div>
                <button className="btn-tutor" onClick={generateAI} disabled={aiLoading||!aiSubject} style={{ padding:"12px",fontSize:14,fontWeight:700 }}>
                  {aiLoading?"🔄 Generating Questions…":"🚀 Generate Questions with AI"}
                </button>
                {aiLoading&&<div className="ai-loading" style={{ height:60 }}/>}
                {aiMsg&&<p style={{ fontSize:12,fontWeight:600,color:aiMsg.startsWith("✓")?"#10d67c":"#ff3d5a" }}>{aiMsg}</p>}
                {!aiSubject&&<p style={{ color:"#f0a742",fontSize:11 }}>⚠ Register for a subject first (My Subjects tab) to use AI generation.</p>}
              </div>
            </div>
            <div style={{ background:"#031820",border:"1px solid #0c454e",borderRadius:"var(--r)",padding:16 }}>
              <p style={{ color:"#1ec8e0",fontWeight:700,fontSize:13,marginBottom:6 }}>💡 Pro Tips for Better AI Results</p>
              <div style={{ display:"grid",gap:4 }}>
                {[
                  "Be specific about topics: 'Chapter 3 — Algebra: quadratic equations and factoring'",
                  "Mention question style: 'Past paper style', 'application-based', 'theory questions'",
                  "Specify context: 'Sri Lankan O/L Biology', 'Cambridge A/L Physics'",
                  "For final exams: 'Cover all major topics from the full syllabus'",
                ].map((t,i)=>(
                  <p key={i} style={{ fontSize:12,color:"#2d3e56" }}>• {t}</p>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* MY SUBJECTS */}
        {tab==="register"&&(
          <div style={{ animation:"fadeUp .3s ease" }}>
            <div className="card" style={{ padding:22,marginBottom:16 }}>
              <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,marginBottom:16,fontSize:14,color:"#6eaaff" }}>📚 Register for a Subject</h3>
              <p style={{ color:"#4a5f7a",fontSize:13,marginBottom:16,lineHeight:1.6 }}>
                Register for the subjects you teach. Once approved by admin, you can create exams and questions for that subject.
              </p>
              <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8,marginBottom:10 }}>
                <select className="select" value={regGrade} onChange={e=>setRegGrade(e.target.value)}>{grades.map(g=><option key={g}>{g}</option>)}</select>
                <select className="select" value={regSyllabus} onChange={e=>setRegSyllabus(e.target.value)}>{syllabi.map(s=><option key={s}>{s}</option>)}</select>
                <select className="select" value={regSubj} onChange={e=>setRegSubj(e.target.value)}>
                  <option value="">-- Subject --</option>
                  {subjects.filter(s=>subjectMatchesStudent(s,regGrade,regSyllabus)).map(s=><option key={s.id} value={s.name}>{s.name}</option>)}
                </select>
              </div>
              <button className="btn-tutor" onClick={registerSubject} disabled={!regSubj} style={{ padding:"10px 20px",fontSize:13 }}>Request Registration</button>
              {regMsg&&<p style={{ color:regMsg.startsWith("✓")?"#10d67c":"#ff3d5a",fontSize:12,marginTop:8,fontWeight:600 }}>{regMsg}</p>}
            </div>
            <h3 className="sec-title">My Registered Subjects</h3>
            <div style={{ display:"grid",gap:8 }}>
              {[...mySubjs,...pendingSubjs].map((ts,i)=>(
                <div key={i} className="card" style={{ padding:"12px 16px",display:"flex",justifyContent:"space-between",alignItems:"center" }}>
                  <div style={{ display:"flex",gap:10,alignItems:"center" }}>
                    <div style={{ width:36,height:36,borderRadius:9,background:ts.approved==="approved"?"var(--tutor-dim)":"#1a1004",border:`1px solid ${ts.approved==="approved"?"var(--tutor-b)":"#4a3a08"}`,display:"flex",alignItems:"center",justifyContent:"center",fontSize:16 }}>📖</div>
                    <div>
                      <p style={{ fontWeight:600,fontSize:13,color:"#e8edf8" }}>{ts.subjectName}</p>
                      <div style={{ display:"flex",gap:5,marginTop:2 }}><GradeTag grade={ts.grade}/><SyllabusTag syllabus={ts.syllabus}/></div>
                    </div>
                  </div>
                  <span style={{ fontSize:11,fontFamily:"'JetBrains Mono',monospace",fontWeight:700,color:ts.approved==="approved"?"#10d67c":ts.approved==="rejected"?"#ff3d5a":"#f0a742" }}>
                    {ts.approved==="approved"?"✓ APPROVED":ts.approved==="rejected"?"✗ REJECTED":"⏳ PENDING"}
                  </span>
                </div>
              ))}
              {mySubjs.length===0&&pendingSubjs.length===0&&<div className="card empty"><div className="ei">📚</div><h3>No Subjects Registered</h3><p>Register for the subjects you teach to get started.</p></div>}
            </div>
          </div>
        )}

        {tab==="settings"&&(
          <div style={{ animation:"fadeUp .3s ease", maxWidth:540 }}>
            <div className="card" style={{ padding:26,marginBottom:16 }}>
              <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,fontSize:15,marginBottom:6,color:"#e8edf8" }}>🤖 AI Configuration</h3>
              <p style={{ color:"#4a5f7a",fontSize:13,lineHeight:1.6,marginBottom:18 }}>
                Enter your Claude API key to enable AI question generation and personalised student feedback.<br/>
                Get your key at <strong style={{color:"#6eaaff"}}>console.anthropic.com</strong>.
              </p>
              <ApiKeySettings/>
            </div>
            <div className="card" style={{ padding:26 }}>
              <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,fontSize:15,marginBottom:14,color:"#e8edf8" }}>ℹ️ Your Account</h3>
              <div style={{ display:"grid",gap:8 }}>
                {[["Name",user.name],["Role","Tutor"],["Username","@"+user.username],["Platform","ExamHub v2.0"]].map(([l,v])=>(
                  <div key={l} style={{ display:"flex",justifyContent:"space-between",padding:"9px 13px",background:"var(--surface3)",borderRadius:9,border:"1px solid var(--border)" }}>
                    <span style={{ color:"var(--text3)",fontSize:12 }}>{l}</span>
                    <span style={{ color:"var(--text)",fontSize:12,fontWeight:600 }}>{v}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// ADMIN PANEL
// ─────────────────────────────────────────────────────────────
function AdminPanel({ onLogout, onNewStudent, initQuestions, initUsers, initExams, initResults, initSubjects, initGrades, initSyllabi, initTutorSubjects }) {
  const [tab,       setTab]       = useState("overview");
  const [questions, setQuestions] = useState(initQuestions);
  const [students,  setStudents]  = useState(initUsers.filter(u=>u.role==="student"));
  const [tutors,    setTutors]    = useState(initUsers.filter(u=>u.role==="tutor"));
  const [exams,     setExams]     = useState(initExams);
  const [results,   setResults]   = useState(initResults);
  const [subjects,  setSubjects]  = useState(initSubjects);
  const [grades,    setGrades]    = useState(initGrades);
  const [syllabi,   setSyllabi]   = useState(initSyllabi);
  const [tutorSubjs,setTutorSubjs]= useState(initTutorSubjects);
  const [filterGrade,setFG]=useState("");
  const [filterSyl,  setFS]=useState("");
  const [filterSubjGrade,setFSG]=useState("");
  const [connStatus,setConnStatus]=useState(null);

  // New tutor form
  const [nt, setNt]=useState({name:"",grades:[],syllabi:[],subjects:[]});
  const [ntCreds,setNtCreds]=useState(null);
  const [ntErr,  setNtErr] =useState("");

  // New student form
  const [ns, setNs]=useState({name:"",grade:"",syllabus:"",subjects:[],tutorId:""});
  const [newCreds,setNewCreds]=useState(null);
  const [nsErr,  setNsErr] =useState("");

  // Edit student
  const [editSt,   setEditSt]  =useState(null);
  const [editForm, setEditForm]=useState({});
  const [editSaving,setEditSaving]=useState(false);
  const [editMsg,  setEditMsg] =useState("");

  // Grades / Syllabi
  const [newGrade,setNewGrade]=useState(""),  [gradeMsg,setGradeMsg]=useState("");
  const [newSyl,  setNewSyl]  =useState(""),  [sylMsg,  setSylMsg]  =useState("");

  // Subjects
  const [newSubjName,setNewSubjName]=useState("");
  const [newSubjGrades,setNewSubjGrades]=useState([]);
  const [newSubjSyl,   setNewSubjSyl]   =useState([]);
  const [subjMsg,      setSubjMsg]      =useState("");

  // New question form (admin)
  const [nq, setNq]=useState({type:"mcq",grade:grades[0]||"",syllabus:syllabi[0]||"",subject:"",question:"",options:["","","",""],answerIndex:0,answer:"",marks:2,difficulty:"medium",chapter:""});
  const [qErr, setQErr]=useState("");

  // Exam edit
  const [editExam,   setEditExam]   =useState(null);
  const [editExamF,  setEditExamF]  =useState({});
  const [editExamSav,setEditExamSav]=useState(false);
  const [editExamMsg,setEditExamMsg]=useState("");

  const avg=results.length?Math.round(results.reduce((s,r)=>s+Number(r.score)/Number(r.total)*100,0)/results.length):0;
  const passed=results.filter(r=>Number(r.score)/Number(r.total)>=0.5).length;
  const autoSubs=results.filter(r=>r.submittedBy&&r.submittedBy!=="student").length;
  const pendingTs=tutorSubjs.filter(ts=>ts.approved==="pending");

  const filtQ=questions.filter(q=>(!filterGrade||q.grade===filterGrade)&&(!filterSyl||q.syllabus===filterSyl));
  const filtR=results.filter(r=>(!filterGrade||r.grade===filterGrade)&&(!filterSyl||r.syllabus===filterSyl));

  const createTutor=async()=>{
  if(!nt.name.trim()){setNtErr("Name required.");return;}
  if(nt.grades.length===0){setNtErr("Select at least one grade.");return;}
  if(nt.syllabi.length===0){setNtErr("Select at least one syllabus.");return;}
  if(nt.subjects.length===0){setNtErr("Select at least one subject.");return;}
  setNtErr("");
  const username=genUsername(nt.name),password=genPwd();
  const t={username,password,name:nt.name.trim(),role:"tutor",grades:nt.grades,syllabi:nt.syllabi,subjects:nt.subjects,tutorId:"",credits:"0"};
  setTutors(ts=>[...ts,t]);
  if(typeof onNewStudent==="function") onNewStudent(t);
  setNtCreds({username,password,name:nt.name.trim(),grades:nt.grades,syllabi:nt.syllabi,subjects:nt.subjects});
  setNt({name:"",grades:[],syllabi:[],subjects:[]});
  await apiPost({type:"newUser",username,password,name:t.name,role:"tutor",grade:nt.grades.join(","),syllabus:nt.syllabi.join(","),subjects:nt.subjects.join(","),tutorId:"",credits:"0"});
  };

  const createStudent=async()=>{
    if(!ns.name.trim()){setNsErr("Name required.");return;}
    if(ns.subjects.length===0){setNsErr("At least one subject required.");return;}
    setNsErr("");
    const username=genUsername(ns.name),password=genPwd();
    const s={username,password,name:ns.name.trim(),role:"student",grade:ns.grade,syllabus:ns.syllabus,subjects:ns.subjects,tutorId:ns.tutorId||"",credits:"0"};
    setStudents(ss=>[...ss,s]);
    if(typeof onNewStudent==="function") onNewStudent(s);
    setNewCreds({username,password,name:ns.name.trim(),grade:ns.grade,syllabus:ns.syllabus,subjects:ns.subjects});
    setNs({name:"",grade:grades[0]||"",syllabus:syllabi[0]||"",subjects:[],tutorId:""});
    await apiPost({type:"newUser",username,password,name:s.name,role:"student",grade:ns.grade,syllabus:ns.syllabus,subjects:ns.subjects,tutorId:ns.tutorId||"",credits:"0"});
  };

  const openEdit=u=>{setEditSt(u);setEditForm({name:u.name,grade:u.grade,syllabus:u.syllabus,subjects:u.subjects||[],tutorId:u.tutorId||""});setEditMsg("");};
  const cancelEdit=()=>{setEditSt(null);setEditForm({});setEditMsg("");};
  const saveEdit=async()=>{
    if(!editForm.name.trim()){return;}
    if(editForm.subjects.length===0){setEditMsg("⚠ At least one subject required.");return;}
    setEditSaving(true);
    const updated={...editSt,...editForm};
    setStudents(ss=>ss.map(s=>s.username===editSt.username?updated:s));
    if(typeof onNewStudent==="function") onNewStudent(updated);
    await apiPost({type:"updateStudent",username:editSt.username,name:editForm.name.trim(),grade:editForm.grade,syllabus:editForm.syllabus,subjects:editForm.subjects,tutorId:editForm.tutorId||""});
    setEditSaving(false);setEditMsg("✓ Saved!");setTimeout(()=>{setEditMsg("");cancelEdit();},1200);
  };

  const approveTutor=async(ts,approved)=>{
    setTutorSubjs(prev=>prev.map(x=>x.tutorId===ts.tutorId&&x.subjectId===ts.subjectId?{...x,approved}:x));
    await apiPost({type:"updateTutorSubjectApproval",tutorId:ts.tutorId,subjectId:ts.subjectId,approved});
  };

  const addGrade=()=>{
    const n=newGrade.trim();if(!n)return;
    if(grades.includes(n)){setGradeMsg("Already exists.");return;}
    setGrades(g=>[...g,n]);setNewGrade("");setGradeMsg("✓ Added!");setTimeout(()=>setGradeMsg(""),2000);
    apiPost({type:"newGrade",name:n});
  };
  const rmGrade=n=>{setGrades(g=>g.filter(x=>x!==n));apiPost({type:"deleteGrade",name:n});};
  const addSyl=()=>{
    const n=newSyl.trim();if(!n)return;
    if(syllabi.includes(n)){setSylMsg("Already exists.");return;}
    setSyllabi(s=>[...s,n]);setNewSyl("");setSylMsg("✓ Added!");setTimeout(()=>setSylMsg(""),2000);
    apiPost({type:"newSyllabus",name:n});
  };
  const rmSyl=n=>{setSyllabi(s=>s.filter(x=>x!==n));apiPost({type:"deleteSyllabus",name:n});};

  const addSubject=()=>{
    const name=newSubjName.trim();
    if(!name){setSubjMsg("Enter a name.");return;}
    if(newSubjGrades.length===0){setSubjMsg("Select at least one grade.");return;}
    if(newSubjSyl.length===0){setSubjMsg("Select at least one syllabus.");return;}
    if(subjects.find(s=>s.name.toLowerCase()===name.toLowerCase())){setSubjMsg("Already exists.");return;}
    const entry={id:"subj_"+Date.now(),name,grades:newSubjGrades.join(","),syllabi:newSubjSyl.join(",")};
    setSubjects(ss=>[...ss,entry]);
    setNewSubjName("");setNewSubjGrades([]);setNewSubjSyl([]);
    setSubjMsg("✓ Subject added!");setTimeout(()=>setSubjMsg(""),2500);
    apiPost({type:"newSubject",id:entry.id,name,grades:entry.grades,syllabi:entry.syllabi});
  };
  const rmSubject=id=>{setSubjects(ss=>ss.filter(s=>s.id!==id));apiPost({type:"deleteSubject",id});};

  const validateQ=()=>{
    if(!nq.question.trim()) return "Question text required.";
    if(nq.type==="mcq"){
      const opts=nq.options.map(o=>o.trim());
      if(opts.some(o=>!o)) return "All 4 options must be filled.";
      if(new Set(opts).size!==opts.length) return "All options must be unique.";
    } else { if(!nq.answer.trim()) return "Correct answer required."; }
    return null;
  };
  const addQuestion=()=>{
    const err=validateQ();if(err){setQErr(err);return;}setQErr("");
    const answer=nq.type==="mcq"?nq.options[nq.answerIndex].trim():nq.answer.trim();
    const entry={...nq,id:"q_"+Date.now(),answer,options:nq.type==="mcq"?[...nq.options]:[]};
    setQuestions(qs=>[...qs,entry]);
    setNq(q=>({...q,question:"",options:["","","",""],answer:"",answerIndex:0}));
    apiPost({type:"newQuestion",qtype:entry.type,grade:entry.grade,syllabus:entry.syllabus,subject:entry.subject,question:entry.question,option_a:entry.options[0]||"",option_b:entry.options[1]||"",option_c:entry.options[2]||"",option_d:entry.options[3]||"",answer,marks:entry.marks,createdBy:"admin",difficulty:entry.difficulty,chapter:entry.chapter});
  };

  const openEditExam=ex=>{setEditExam(ex);setEditExamF({title:ex.title,grade:ex.grade,syllabus:ex.syllabus,subject:ex.subject,deadline:ex.deadline,durationMins:Number(ex.durationMins)||30,status:ex.status||"active",examType:ex.examType||"general",chapter:ex.chapter||""});setEditExamMsg("");};
  const cancelEditExam=()=>{setEditExam(null);setEditExamF({});setEditExamMsg("");};
  const saveEditExam=async()=>{
    if(!editExamF.title.trim()||!editExamF.deadline)return;
    setEditExamSav(true);
    const updated={...editExam,...editExamF};
    setExams(es=>es.map(e=>e.id===editExam.id?updated:e));
    await apiPost({type:"updateExam",id:editExam.id,...editExamF,durationMins:String(editExamF.durationMins)});
    setEditExamSav(false);setEditExamMsg("✓ Saved!");setTimeout(()=>{setEditExamMsg("");cancelEditExam();},1200);
  };
  const deleteExam=async ex=>{
    if(!window.confirm(`Delete "${ex.title}"?`))return;
    setExams(es=>es.filter(e=>e.id!==ex.id));
    await apiPost({type:"deleteExam",id:ex.id});
  };

  const TABS=[["overview","📊 Overview"],["students","👥 Students"],["tutors","🧑‍🏫 Tutors"],["exams","📋 Exams"],["questions","❓ Questions"],["subjects","📚 Subjects"],["settings","⚙ Settings"]];

  return (
    <div style={{ minHeight:"100vh",background:"#030609",color:"#e8edf8" }}>
      <GS/>
      <div className="app-header">
        <div style={{ display:"flex",alignItems:"center",gap:12 }}>
          <div style={{ width:36,height:36,background:"linear-gradient(135deg,#1e46c8,#5c38d0)",borderRadius:10,display:"flex",alignItems:"center",justifyContent:"center",fontSize:17,boxShadow:"0 2px 10px rgba(59,110,245,.28)" }}>📚</div>
          <div>
            <p style={{ fontWeight:800,fontSize:14,fontFamily:"'Syne',sans-serif",letterSpacing:"-.02em",background:"linear-gradient(135deg,#fff,#9dc8ff,#b09aff)",WebkitBackgroundClip:"text",WebkitTextFillColor:"transparent" }}>ExamHub</p>
            <p style={{ color:"#2d3e56",fontSize:10,fontFamily:"'JetBrains Mono',monospace",letterSpacing:".05em" }}>ADMIN · FULL ACCESS</p>
          </div>
        </div>
        <div style={{ display:"flex",alignItems:"center",gap:10 }}>
          {pendingTs.length>0&&<div style={{ background:"#1a1004",border:"1px solid #4a3a08",borderRadius:8,padding:"4px 10px",fontSize:11,color:"#f0a742",fontWeight:700 }}>⏳ {pendingTs.length} pending approvals</div>}
          <span className="role-admin">Admin</span>
          <button className="btn-ghost" onClick={onLogout} style={{ padding:"7px 14px",fontSize:12 }}>Sign Out</button>
        </div>
      </div>

      <div className="tab-nav" style={{ padding:"0 24px" }}>
        {TABS.map(([k,l])=>(
          <button key={k} onClick={()=>setTab(k)} className={`tab-btn${tab===k?" active":""}`}>
            {l}
            {k==="tutors"&&pendingTs.length>0&&<span style={{ marginLeft:5,background:"#f0a742",color:"#030609",fontSize:10,fontWeight:800,padding:"1px 5px",borderRadius:10 }}>{pendingTs.length}</span>}
          </button>
        ))}
      </div>

      <div style={{ padding:"22px 20px",maxWidth:1000,margin:"0 auto" }}>

        {/* OVERVIEW */}
        {tab==="overview"&&(
          <div style={{ animation:"fadeUp .3s ease" }}>
            <div style={{ background:"#060f1e",border:"1px solid #141c2e",borderRadius:"var(--r)",padding:"12px 18px",marginBottom:18,display:"flex",alignItems:"center",gap:14,flexWrap:"wrap" }}>
              <div style={{ flex:1 }}>
                <p style={{ fontWeight:700,fontSize:12,color:"#7a8fad",marginBottom:2 }}>🔌 Google Sheets Connection</p>
                <p style={{ fontSize:11,color:"#2d3e56",wordBreak:"break-all" }}>{APPS_SCRIPT_URL.slice(0,60)}…</p>
              </div>
              <button onClick={async()=>{setConnStatus("testing");try{const r=await fetch(`${APPS_SCRIPT_URL}?type=users`);const d=await r.json();setConnStatus(Array.isArray(d.data)?"ok":"fail");}catch{setConnStatus("fail");}}}
                disabled={connStatus==="testing"} style={{ background:"#0f1422",border:"1px solid #1c2a44",borderRadius:8,padding:"7px 14px",color:"#6eaaff",cursor:"pointer",fontSize:12,fontWeight:600,whiteSpace:"nowrap" }}>
                {connStatus==="testing"?"Testing…":"Test Connection"}
              </button>
              {connStatus==="ok"&&<span style={{ color:"#10d67c",fontWeight:700,fontSize:13 }}>✅ Connected</span>}
              {connStatus==="fail"&&<span style={{ color:"#ff3d5a",fontWeight:700,fontSize:13 }}>❌ Failed</span>}
            </div>

            <div style={{ display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(140px,1fr))",gap:12,marginBottom:22 }}>
              {[["👥","Students",students.length,"#6eaaff"],["🧑‍🏫","Tutors",tutors.length,"var(--tutor)"],["📝","Results",results.length,"#10d67c"],["📈","Avg Score",avg+"%","#b09aff"],["✅","Pass Rate",results.length?Math.round(passed/results.length*100)+"%":"—","#10d67c"],["🚨","Auto-Sub",autoSubs,"#ff3d5a"],["❓","Questions",questions.length,"#f0a742"],["📋","Exams",exams.length,"#8a96f8"]].map(([ic,lb,val,col],i)=>(
                <div key={i} className="stat-card">
                  <div style={{ fontSize:20,marginBottom:5 }}>{ic}</div>
                  <div style={{ fontSize:22,fontWeight:800,color:col,fontFamily:"'Syne',sans-serif" }}>{val}</div>
                  <div style={{ color:"#2d3e56",fontSize:10,marginTop:2,fontFamily:"'JetBrains Mono',monospace",textTransform:"uppercase",letterSpacing:".05em" }}>{lb}</div>
                </div>
              ))}
            </div>

            <div style={{ display:"flex",gap:10,marginBottom:16,flexWrap:"wrap" }}>
              <select className="select" value={filterGrade} onChange={e=>setFG(e.target.value)} style={{ maxWidth:130 }}>
                <option value="">All Grades</option>{grades.map(g=><option key={g}>{g}</option>)}
              </select>
              <select className="select" value={filterSyl} onChange={e=>setFS(e.target.value)} style={{ maxWidth:150 }}>
                <option value="">All Syllabi</option>{syllabi.map(s=><option key={s}>{s}</option>)}
              </select>
            </div>

            {filtR.length>0?(
              <>
                <div className="card" style={{ padding:22,marginBottom:16 }}>
                  <h3 className="sec-title">Performance Chart</h3>
                  <BarChart results={filtR}/>
                </div>
                <div className="card" style={{ padding:22 }}>
                  <h3 className="sec-title">Score Breakdown</h3>
                  {filtR.map((r,i)=>{
                    const pct=Math.round(Number(r.score)/Number(r.total)*100);
                    const col=gradeColor(pct);
                    return (
                      <div key={i} style={{ display:"flex",alignItems:"center",gap:10,marginBottom:10 }}>
                        <span style={{ width:100,fontSize:12,color:"#7a8fad",flexShrink:0,overflow:"hidden",textOverflow:"ellipsis",whiteSpace:"nowrap" }}>
                          {(r.name||r.username||"").split(" ")[0]}
                          {r.submittedBy&&r.submittedBy!=="student"&&<span style={{ marginLeft:4,color:"#f0a742",fontSize:10 }}>⚠</span>}
                        </span>
                        <div className="prog-bar" style={{ flex:1 }}><div className="prog-fill" style={{ width:pct+"%",background:col }}/></div>
                        <span style={{ width:36,fontSize:11,color:col,fontWeight:700,textAlign:"right",fontFamily:"'JetBrains Mono',monospace" }}>{pct}%</span>
                      </div>
                    );
                  })}
                </div>
              </>
            ):(
              <div className="card empty"><div className="ei">📭</div><h3>No Results Yet</h3><p>Results will appear here as students complete exams.</p></div>
            )}
          </div>
        )}

        {/* STUDENTS */}
        {tab==="students"&&(
          <div style={{ animation:"fadeUp .3s ease" }}>
            <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:20,marginBottom:22 }}>
              <div className="card" style={{ padding:22 }}>
                <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,marginBottom:16,fontSize:14,color:"#6eaaff" }}>➕ Create Student</h3>
                <div style={{ display:"grid",gap:10 }}>
                  <input className="input" value={ns.name} onChange={e=>setNs(n=>({...n,name:e.target.value}))} placeholder="Full Name"/>
                  <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:8 }}>
                    <select className="select" value={ns.grade} onChange={e=>setNs(n=>({...n,grade:e.target.value,subjects:[]}))}>
                      {grades.map(g=><option key={g}>{g}</option>)}
                    </select>
                    <select className="select" value={ns.syllabus} onChange={e=>setNs(n=>({...n,syllabus:e.target.value,subjects:[]}))}>
                      {syllabi.map(s=><option key={s}>{s}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label className="label">Assign to Tutor (optional)</label>
                    <select className="select" value={ns.tutorId} onChange={e=>setNs(n=>({...n,tutorId:e.target.value}))}>
                      <option value="">No tutor</option>
                      {tutors.map(t=><option key={t.username} value={t.username}>{t.name}</option>)}
                    </select>
                  </div>
                  <div className="field">
                    <label className="label">Subjects <span style={{ color:"#ff3d5a" }}>*</span></label>
                    <SubjectPicker selected={ns.subjects} onChange={v=>setNs(n=>({...n,subjects:v}))} grade={ns.grade} syllabus={ns.syllabus} allSubjects={subjects} required={true}/>
                  </div>
                  {nsErr&&<p style={{ color:"#ff3d5a",fontSize:12 }}>⚠ {nsErr}</p>}
                  <button className="btn-primary" onClick={createStudent} disabled={!ns.name.trim()||ns.subjects.length===0} style={{ padding:11 }}>
                    Create & Generate Password
                  </button>
                </div>
                {newCreds&&(
                  <div style={{ marginTop:16,background:"linear-gradient(135deg,#021a0c,#031220)",border:"1px solid var(--green-b)",borderRadius:10,padding:14 }}>
                    <p style={{ color:"#10d67c",fontWeight:700,fontSize:12,marginBottom:8 }}>✅ Share with student:</p>
                    <p style={{ fontSize:12,color:"#86efac" }}>👤 <b>{newCreds.name}</b></p>
                    <p style={{ fontSize:12,color:"#86efac" }}>🆔 Username: <code style={{ marginLeft:4,background:"#031810",padding:"1px 7px",borderRadius:4,fontFamily:"'JetBrains Mono',monospace" }}>{newCreds.username}</code></p>
                    <p style={{ fontSize:12,color:"#86efac" }}>🔑 Password: <code style={{ marginLeft:4,background:"#031810",padding:"1px 7px",borderRadius:4,fontFamily:"'JetBrains Mono',monospace" }}>{newCreds.password}</code></p>
                    <button onClick={()=>setNewCreds(null)} style={{ marginTop:8,background:"none",border:"none",color:"#384c66",fontSize:11,cursor:"pointer" }}>Dismiss ✕</button>
                  </div>
                )}
              </div>
              <div className="card" style={{ padding:22 }}>
                <h3 className="sec-title">By Group</h3>
                {[...new Set(students.map(u=>`${u.grade}·${u.syllabus}`))].map(key=>{
                  const [g,s]=key.split("·"),count=students.filter(u=>u.grade===g&&u.syllabus===s).length;
                  return (
                    <div key={key} style={{ display:"flex",justifyContent:"space-between",alignItems:"center",padding:"8px 0",borderBottom:"1px solid #141c2e" }}>
                      <div style={{ display:"flex",gap:6 }}><GradeTag grade={g}/><SyllabusTag syllabus={s}/></div>
                      <span style={{ color:"#6eaaff",fontWeight:700,fontSize:14,fontFamily:"'JetBrains Mono',monospace" }}>{count}</span>
                    </div>
                  );
                })}
                {students.length===0&&<p style={{ color:"#2d3e56",fontSize:12 }}>No students yet.</p>}
              </div>
            </div>
            <h3 className="sec-title">All Students ({students.length})</h3>
            <div style={{ display:"grid",gap:8 }}>
              {students.map((u,i)=>{
                const isEditing=editSt&&editSt.username===u.username;
                const ec=results.filter(r=>r.username===u.username).length;
                const tName=tutors.find(t=>t.username===u.tutorId)?.name;
                return (
                  <div key={i}>
                    <div className="card" style={{ padding:"13px 18px",display:"flex",justifyContent:"space-between",alignItems:"center",borderColor:isEditing?"#3b6ef5":"#141c2e",transition:"border-color .2s" }}>
                      <div style={{ display:"flex",alignItems:"center",gap:12,minWidth:0 }}>
                        <div style={{ width:36,height:36,borderRadius:9,background:"linear-gradient(135deg,#0c1830,#0a0e20)",border:"1px solid #1c2a44",display:"flex",alignItems:"center",justifyContent:"center",fontWeight:800,fontSize:15,color:"#8a96f8",flexShrink:0 }}>
                          {u.name[0]?.toUpperCase()}
                        </div>
                        <div style={{ minWidth:0 }}>
                          <p style={{ fontWeight:600,fontSize:13,color:"#e8edf8" }}>{u.name}</p>
                          <p style={{ color:"#2d3e56",fontSize:11 }}>@{u.username}{tName&&<span style={{ color:"var(--tutor)",marginLeft:6 }}>· {tName}</span>}</p>
                        </div>
                      </div>
                      <div style={{ display:"flex",gap:5,alignItems:"center",flex:1,justifyContent:"flex-end",marginLeft:12,flexWrap:"wrap" }}>
                        <GradeTag grade={u.grade}/><SyllabusTag syllabus={u.syllabus}/>
                        {u.subjects&&u.subjects.length>0
                          ?u.subjects.slice(0,2).map(s=><span key={s} className="tag" style={{ background:"#0d0a22",color:"#b09aff",border:"1px solid #3a1578" }}>{s}</span>)
                          :<span style={{ color:"#4d0e18",fontSize:11,background:"#0f0408",border:"1px solid #4d0e18",borderRadius:5,padding:"1px 7px" }}>⚠ No subjects</span>}
                        {u.subjects&&u.subjects.length>2&&<span style={{ color:"#4a5f7a",fontSize:11 }}>+{u.subjects.length-2}</span>}
                        <span style={{ color:"#2d3e56",fontSize:11 }}>{ec} exams</span>
                        <button onClick={()=>isEditing?cancelEdit():openEdit(u)}
                          style={{ background:isEditing?"#0f1422":"#0b0e18",border:`1px solid ${isEditing?"#3b6ef5":"#1c2a44"}`,borderRadius:8,padding:"5px 13px",color:isEditing?"#6eaaff":"#7a8fad",cursor:"pointer",fontSize:12,fontWeight:600,marginLeft:4 }}>
                          {isEditing?"✕ Cancel":"✏ Edit"}
                        </button>
                      </div>
                    </div>
                    {isEditing&&(
                      <div className="drawer">
                        <p style={{ color:"#6eaaff",fontSize:12,fontWeight:700,marginBottom:14 }}>✏ Editing: @{editSt.username}</p>
                        <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:10,marginBottom:12 }}>
                          <div className="field"><label className="label">Name</label><input className="input" value={editForm.name} onChange={e=>setEditForm(f=>({...f,name:e.target.value}))}/></div>
                          <div className="field"><label className="label">Grade</label><select className="select" value={editForm.grade} onChange={e=>setEditForm(f=>({...f,grade:e.target.value,subjects:[]}))}>{grades.map(g=><option key={g}>{g}</option>)}</select></div>
                          <div className="field"><label className="label">Syllabus</label><select className="select" value={editForm.syllabus} onChange={e=>setEditForm(f=>({...f,syllabus:e.target.value,subjects:[]}))}>{syllabi.map(s=><option key={s}>{s}</option>)}</select></div>
                        </div>
                        <div className="field" style={{ marginBottom:12 }}>
                          <label className="label">Tutor</label>
                          <select className="select" value={editForm.tutorId||""} onChange={e=>setEditForm(f=>({...f,tutorId:e.target.value}))}>
                            <option value="">No tutor</option>
                            {tutors.map(t=><option key={t.username} value={t.username}>{t.name}</option>)}
                          </select>
                        </div>
                        <div style={{ marginBottom:14 }}>
                          <label className="label" style={{ marginBottom:8 }}>Subjects <span style={{ color:"#ff3d5a" }}>*</span></label>
                          <SubjectPicker selected={editForm.subjects} onChange={v=>setEditForm(f=>({...f,subjects:v}))} grade={editForm.grade} syllabus={editForm.syllabus} allSubjects={subjects} required={true}/>
                        </div>
                        <div style={{ display:"flex",gap:10,alignItems:"center" }}>
                          <button className="btn-primary" onClick={saveEdit} disabled={editSaving||!editForm.name.trim()||editForm.subjects.length===0} style={{ padding:"9px 22px",fontSize:13 }}>
                            {editSaving?"Saving…":"Save Changes"}
                          </button>
                          <button className="btn-ghost" onClick={cancelEdit} style={{ padding:"9px 16px",fontSize:13 }}>Cancel</button>
                          {editMsg&&<span style={{ color:editMsg.startsWith("✓")?"#10d67c":"#ff3d5a",fontSize:12,fontWeight:600 }}>{editMsg}</span>}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* TUTORS */}
        {tab==="tutors"&&(
          <div style={{ animation:"fadeUp .3s ease" }}>
            <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:20,marginBottom:22 }}>
              <div className="card" style={{ padding:22 }}>
                <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,marginBottom:16,fontSize:14,color:"var(--tutor)" }}>➕ Create Tutor Account</h3>
                <div style={{ display:"grid",gap:12 }}>
                  <input className="input" value={nt.name} onChange={e=>setNt(n=>({...n,name:e.target.value}))} placeholder="Full Name"/>

                  <div>
                    <label className="label">Grades (select all that apply)</label>
                    <div style={{ display:"flex",flexWrap:"wrap",gap:7,marginTop:4 }}>
                      {grades.map(g=>{const on=nt.grades.includes(g);return(
                        <button key={g} type="button" onClick={()=>setNt(n=>({...n,grades:on?n.grades.filter(x=>x!==g):[...n.grades,g]}))}
                          style={{ padding:"5px 13px",borderRadius:20,fontSize:12,cursor:"pointer",transition:"all .15s",
                            background:on?"var(--accent)":"var(--surface3)",border:`1.5px solid ${on?"var(--accent)":"var(--border)"}`,
                            color:on?"#0e0d0b":"var(--text2)",fontWeight:on?600:400 }}>
                          {on?"✓ ":""}{g}
                        </button>
                      );})}
                    </div>
                    {nt.grades.length===0&&<p style={{ color:"var(--red)",fontSize:11,marginTop:5 }}>⚠ At least one grade required</p>}
                  </div>

                  <div>
                    <label className="label">Syllabi (select all that apply)</label>
                    <div style={{ display:"flex",flexWrap:"wrap",gap:7,marginTop:4 }}>
                      {syllabi.map(s=>{const on=nt.syllabi.includes(s);return(
                        <button key={s} type="button" onClick={()=>setNt(n=>({...n,syllabi:on?n.syllabi.filter(x=>x!==s):[...n.syllabi,s]}))}
                          style={{ padding:"5px 13px",borderRadius:20,fontSize:12,cursor:"pointer",transition:"all .15s",
                            background:on?"var(--tutor)":"var(--surface3)",border:`1.5px solid ${on?"var(--tutor)":"var(--border)"}`,
                            color:on?"#060e10":"var(--text2)",fontWeight:on?600:400 }}>
                          {on?"✓ ":""}{s}
                        </button>
                      );})}
                    </div>
                    {nt.syllabi.length===0&&<p style={{ color:"var(--red)",fontSize:11,marginTop:5 }}>⚠ At least one syllabus required</p>}
                  </div>

                  <div>
                    <label className="label">Subjects (select all that apply)</label>
                    <div style={{ display:"flex",flexWrap:"wrap",gap:7,marginTop:4 }}>
                      {subjects.filter(s=>nt.grades.length===0||nt.grades.some(g=>subjectMatchesStudent(s,g,nt.syllabi[0]||""))).map(s=>{
                        const on=nt.subjects.includes(s.name);return(
                        <button key={s.id} type="button" onClick={()=>setNt(n=>({...n,subjects:on?n.subjects.filter(x=>x!==s.name):[...n.subjects,s.name]}))}
                          style={{ padding:"5px 13px",borderRadius:20,fontSize:12,cursor:"pointer",transition:"all .15s",
                            background:on?"linear-gradient(135deg,#1e3a2a,#0a2a1a)":"var(--surface3)",
                            border:`1.5px solid ${on?"var(--green-b)":"var(--border)"}`,
                            color:on?"var(--green)":"var(--text2)",fontWeight:on?600:400 }}>
                          {on?"✓ ":""}{s.name}
                        </button>
                      );})}
                    </div>
                    {nt.subjects.length===0&&<p style={{ color:"var(--red)",fontSize:11,marginTop:5 }}>⚠ At least one subject required</p>}
                  </div>

                  {ntErr&&<p style={{ color:"var(--red)",fontSize:12,fontWeight:600 }}>⚠ {ntErr}</p>}
                  <button className="btn-tutor" onClick={createTutor}
                    disabled={!nt.name.trim()||nt.grades.length===0||nt.syllabi.length===0||nt.subjects.length===0}
                    style={{ padding:11 }}>
                    Create Tutor Account
                  </button>
                </div>
                {ntCreds&&(
                  <div style={{ marginTop:14,background:"var(--tutor-dim)",border:"1px solid var(--tutor-b)",borderRadius:10,padding:14 }}>
                    <p style={{ color:"var(--tutor)",fontWeight:700,fontSize:12,marginBottom:8 }}>✅ Share with tutor:</p>
                    <p style={{ fontSize:12,color:"#86e8ef" }}>👤 <b>{ntCreds.name}</b></p>
                    <p style={{ fontSize:12,color:"#86e8ef" }}>🆔 <code style={{ background:"#031820",padding:"1px 7px",borderRadius:4,fontFamily:"'JetBrains Mono',monospace" }}>{ntCreds.username}</code></p>
                    <p style={{ fontSize:12,color:"#86e8ef" }}>🔑 <code style={{ background:"#031820",padding:"1px 7px",borderRadius:4,fontFamily:"'JetBrains Mono',monospace" }}>{ntCreds.password}</code></p>
                    <button onClick={()=>setNtCreds(null)} style={{ marginTop:8,background:"none",border:"none",color:"#384c66",fontSize:11,cursor:"pointer" }}>Dismiss ✕</button>
                  </div>
                )}
              </div>
              <div className="card" style={{ padding:22 }}>
                <h3 className="sec-title">All Tutors ({tutors.length})</h3>
                {tutors.map((t,i)=>{
                  const tStudents=students.filter(s=>s.tutorId===t.username).length;
                  const tExams=exams.filter(e=>e.createdBy===t.username).length;
                  return (
                    <div key={i} style={{ display:"flex",alignItems:"center",gap:10,padding:"10px 0",borderBottom:"1px solid #141c2e" }}>
                      <div style={{ width:34,height:34,borderRadius:9,background:"var(--tutor-dim)",border:"1px solid var(--tutor-b)",display:"flex",alignItems:"center",justifyContent:"center",fontWeight:800,fontSize:14,color:"var(--tutor)",flexShrink:0 }}>{t.name[0]?.toUpperCase()}</div>
                      <div style={{ flex:1 }}>
                        <p style={{ fontWeight:600,fontSize:13,color:"#e8edf8" }}>{t.name}</p>
                        <p style={{ color:"#384c66",fontSize:11 }}>@{t.username} · {tStudents} students · {tExams} exams</p>
                      </div>
                    </div>
                  );
                })}
                {tutors.length===0&&<p style={{ color:"#2d3e56",fontSize:12 }}>No tutors yet.</p>}
              </div>
            </div>

            {/* Pending subject approvals */}
            {pendingTs.length>0&&(
              <div className="card" style={{ padding:22,marginBottom:16,borderColor:"#4a3a08" }}>
                <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,marginBottom:14,fontSize:14,color:"#f0a742" }}>⏳ Pending Subject Registrations ({pendingTs.length})</h3>
                <div style={{ display:"grid",gap:8 }}>
                  {pendingTs.map((ts,i)=>{
                    const tName=tutors.find(t=>t.username===ts.tutorId)?.name||ts.tutorId;
                    return (
                      <div key={i} style={{ display:"flex",justifyContent:"space-between",alignItems:"center",padding:"11px 15px",background:"#0a0c14",border:"1px solid #1c2a44",borderRadius:10 }}>
                        <div>
                          <p style={{ fontWeight:600,fontSize:13,color:"#e8edf8" }}>{tName} — <span style={{ color:"#b09aff" }}>{ts.subjectName}</span></p>
                          <div style={{ display:"flex",gap:5,marginTop:4 }}><GradeTag grade={ts.grade}/><SyllabusTag syllabus={ts.syllabus}/></div>
                        </div>
                        <div style={{ display:"flex",gap:8 }}>
                          <button className="btn-tutor" onClick={()=>approveTutor(ts,"approved")} style={{ padding:"6px 14px",fontSize:12 }}>✓ Approve</button>
                          <button className="btn-danger" onClick={()=>approveTutor(ts,"rejected")}>✗ Reject</button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* All tutor subjects */}
            <h3 className="sec-title">All Tutor Subject Registrations</h3>
            <div style={{ display:"grid",gap:8 }}>
              {tutorSubjs.map((ts,i)=>{
                const tName=tutors.find(t=>t.username===ts.tutorId)?.name||ts.tutorId;
                return (
                  <div key={i} className="card" style={{ padding:"11px 16px",display:"flex",justifyContent:"space-between",alignItems:"center" }}>
                    <div>
                      <p style={{ fontSize:13,color:"#e8edf8",fontWeight:600 }}>{tName} — <span style={{ color:"#b09aff" }}>{ts.subjectName}</span></p>
                      <div style={{ display:"flex",gap:5,marginTop:3 }}><GradeTag grade={ts.grade}/><SyllabusTag syllabus={ts.syllabus}/></div>
                    </div>
                    <span style={{ fontSize:11,fontFamily:"'JetBrains Mono',monospace",fontWeight:700,color:ts.approved==="approved"?"#10d67c":ts.approved==="rejected"?"#ff3d5a":"#f0a742" }}>
                      {ts.approved==="approved"?"✓ APPROVED":ts.approved==="rejected"?"✗ REJECTED":"⏳ PENDING"}
                    </span>
                  </div>
                );
              })}
              {tutorSubjs.length===0&&<div className="card empty"><div className="ei">🧑‍🏫</div><h3>No Registrations Yet</h3><p>Tutors will register for subjects here.</p></div>}
            </div>
          </div>
        )}

        {/* EXAMS */}
        {tab==="exams"&&(
          <div style={{ animation:"fadeUp .3s ease" }}>
            <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:20,marginBottom:22 }}>
              <div className="card" style={{ padding:22 }}>
                <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,marginBottom:16,fontSize:14,color:"#6eaaff" }}>➕ Create Exam (Admin)</h3>
                <div style={{ display:"grid",gap:10 }}>
                  <input className="input" value={""} readOnly placeholder="Use Tutor's exam panel or quick create below" style={{ color:"#384c66" }}/>
                  <p style={{ color:"#4a5f7a",fontSize:12 }}>Tutors create exams from their panel. Admin can also create exams visible to all students regardless of tutor assignment.</p>
                </div>
              </div>
              <div className="card" style={{ padding:22 }}>
                <h3 className="sec-title">Active Exams</h3>
                {exams.filter(e=>e.status==="active"&&!isPast(e.deadline)).length===0
                  ?<p style={{ color:"#2d3e56",fontSize:12 }}>No active exams.</p>
                  :exams.filter(e=>e.status==="active"&&!isPast(e.deadline)).map((e,i)=>{
                    const subs=results.filter(r=>r.examId===e.id).length;
                    const rel=students.filter(u=>u.grade===e.grade&&u.syllabus===e.syllabus).length;
                    return (
                      <div key={i} style={{ padding:"8px 0",borderBottom:"1px solid #141c2e" }}>
                        <p style={{ fontWeight:600,fontSize:12,color:"#e8edf8",marginBottom:3 }}>{e.title}</p>
                        <div style={{ display:"flex",gap:5,alignItems:"center",flexWrap:"wrap" }}>
                          <GradeTag grade={e.grade}/><SyllabusTag syllabus={e.syllabus}/>
                          <span style={{ color:"#4a5f7a",fontSize:10 }}>· {subs}/{rel} submitted · {daysLeft(e.deadline)}d left</span>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>
            <h3 className="sec-title">All Exams ({exams.length})</h3>
            <div style={{ display:"grid",gap:9 }}>
              {exams.map((ex,i)=>{
                const done=isPast(ex.deadline),dl=daysLeft(ex.deadline),subCount=results.filter(r=>r.examId===ex.id).length;
                const isEditing=editExam&&editExam.id===ex.id;
                return (
                  <div key={ex.id||i}>
                    <div className="card" style={{ padding:"14px 18px",display:"flex",justifyContent:"space-between",alignItems:"center",gap:12,opacity:done?.7:1,borderColor:isEditing?"#3b6ef5":"#141c2e",transition:"border-color .2s" }}>
                      <div style={{ flex:1,minWidth:0 }}>
                        <div style={{ display:"flex",gap:5,marginBottom:5,flexWrap:"wrap" }}>
                          <GradeTag grade={ex.grade}/><SyllabusTag syllabus={ex.syllabus}/>
                          <span className="tag" style={{ background:"#0d0a22",color:"#b09aff",border:"1px solid #3a1578" }}>{ex.subject}</span>
                          {ex.examType&&<span className="tag tag-ai">{ex.examType}</span>}
                          {done&&<span style={{ fontSize:10,color:"#7a8fad",background:"#1c2a44",border:"1px solid #283d60",borderRadius:5,padding:"1px 6px" }}>Expired</span>}
                        </div>
                        <p style={{ fontWeight:600,fontSize:13,color:"#e8edf8" }}>{ex.title}</p>
                        <p style={{ color:"#2d3e56",fontSize:11 }}>
                          Deadline: {ex.deadline} · {ex.durationMins} min
                          {ex.createdBy&&ex.createdBy!=="admin"&&<span style={{ color:"var(--tutor)",marginLeft:6 }}>· By {tutors.find(t=>t.username===ex.createdBy)?.name||ex.createdBy}</span>}
                        </p>
                      </div>
                      <div style={{ display:"flex",alignItems:"center",gap:8,flexShrink:0 }}>
                        <div style={{ textAlign:"right" }}>
                          <p style={{ fontWeight:700,fontSize:14,color:"#6eaaff",fontFamily:"'JetBrains Mono',monospace" }}>{subCount}</p>
                          <p style={{ color:"#2d3e56",fontSize:10 }}>submissions</p>
                        </div>
                        <button onClick={()=>isEditing?cancelEditExam():openEditExam(ex)} style={{ background:isEditing?"#0f1422":"#0b0e18",border:`1px solid ${isEditing?"#3b6ef5":"#1c2a44"}`,borderRadius:8,padding:"5px 12px",color:isEditing?"#6eaaff":"#7a8fad",cursor:"pointer",fontSize:12,fontWeight:600 }}>
                          {isEditing?"✕":"✏"}
                        </button>
                        <button className="btn-danger" onClick={()=>deleteExam(ex)}>🗑</button>
                      </div>
                    </div>
                    {isEditing&&(
                      <div className="drawer">
                        <p style={{ color:"#6eaaff",fontSize:12,fontWeight:700,marginBottom:14 }}>✏ Editing Exam</p>
                        <div style={{ display:"grid",gap:10 }}>
                          <input className="input" value={editExamF.title} onChange={e=>setEditExamF(f=>({...f,title:e.target.value}))} placeholder="Title"/>
                          <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8 }}>
                            <div className="field"><label className="label">Grade</label><select className="select" value={editExamF.grade} onChange={e=>setEditExamF(f=>({...f,grade:e.target.value}))}>{grades.map(g=><option key={g}>{g}</option>)}</select></div>
                            <div className="field"><label className="label">Syllabus</label><select className="select" value={editExamF.syllabus} onChange={e=>setEditExamF(f=>({...f,syllabus:e.target.value}))}>{syllabi.map(s=><option key={s}>{s}</option>)}</select></div>
                            <div className="field"><label className="label">Subject</label><select className="select" value={editExamF.subject} onChange={e=>setEditExamF(f=>({...f,subject:e.target.value}))}>{subjects.filter(s=>subjectMatchesStudent(s,editExamF.grade,editExamF.syllabus)).map(s=><option key={s.id} value={s.name}>{s.name}</option>)}</select></div>
                          </div>
                          <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr 1fr",gap:8 }}>
                            <div className="field"><label className="label">Deadline</label><input className="input" type="date" value={editExamF.deadline} onChange={e=>setEditExamF(f=>({...f,deadline:e.target.value}))}/></div>
                            <div className="field"><label className="label">Duration (min)</label><input className="input" type="number" value={editExamF.durationMins} min={5} max={180} onChange={e=>setEditExamF(f=>({...f,durationMins:parseInt(e.target.value)||30}))}/></div>
                            <div className="field"><label className="label">Status</label><select className="select" value={editExamF.status} onChange={e=>setEditExamF(f=>({...f,status:e.target.value}))}><option value="active">Active</option><option value="draft">Draft</option><option value="closed">Closed</option></select></div>
                          </div>
                          <div style={{ display:"flex",gap:10,alignItems:"center" }}>
                            <button className="btn-primary" onClick={saveEditExam} disabled={editExamSav||!editExamF.title.trim()||!editExamF.deadline} style={{ padding:"9px 22px",fontSize:13 }}>
                              {editExamSav?"Saving…":"Save Changes"}
                            </button>
                            <button className="btn-ghost" onClick={cancelEditExam} style={{ padding:"9px 16px",fontSize:13 }}>Cancel</button>
                            {editExamMsg&&<span style={{ color:"#10d67c",fontSize:12,fontWeight:600 }}>{editExamMsg}</span>}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              {exams.length===0&&<div className="card empty"><div className="ei">📋</div><h3>No Exams Yet</h3><p>Tutors create exams from their panel.</p></div>}
            </div>
          </div>
        )}

        {/* QUESTIONS */}
        {tab==="questions"&&(
          <div style={{ animation:"fadeUp .3s ease" }}>
            <div className="card" style={{ padding:22,marginBottom:20 }}>
              <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,marginBottom:16,fontSize:14,color:"#6eaaff" }}>➕ Add Question</h3>
              <div style={{ display:"grid",gap:10 }}>
                <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr 1fr 60px",gap:8 }}>
                  <select className="select" value={nq.grade} onChange={e=>setNq(q=>({...q,grade:e.target.value}))}>{grades.map(g=><option key={g}>{g}</option>)}</select>
                  <select className="select" value={nq.syllabus} onChange={e=>setNq(q=>({...q,syllabus:e.target.value}))}>{syllabi.map(s=><option key={s}>{s}</option>)}</select>
                  <select className="select" value={nq.type} onChange={e=>setNq(q=>({...q,type:e.target.value}))}><option value="mcq">MCQ</option><option value="short">Short</option></select>
                  <input className="input" type="number" value={nq.marks} min={1} max={10} onChange={e=>setNq(q=>({...q,marks:parseInt(e.target.value)||1}))} placeholder="Mk"/>
                </div>
                <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:8 }}>
                  <select className="select" value={nq.subject} onChange={e=>setNq(q=>({...q,subject:e.target.value}))}>
                    <option value="">-- Subject --</option>
                    {subjects.filter(s=>subjectMatchesStudent(s,nq.grade,nq.syllabus)).map(s=><option key={s.id} value={s.name}>{s.name}</option>)}
                  </select>
                  <input className="input" value={nq.chapter} onChange={e=>setNq(q=>({...q,chapter:e.target.value}))} placeholder="Chapter / Topic"/>
                </div>
                <input className="input" value={nq.question} onChange={e=>setNq(q=>({...q,question:e.target.value}))} placeholder="Question text…"/>
                {nq.type==="mcq"?(
                  <div style={{ display:"grid",gap:7 }}>
                    <p style={{ color:"#4a5f7a",fontSize:11 }}>Fill all 4 options, then click the circle to mark the correct answer:</p>
                    {nq.options.map((opt,i)=>{
                      const correct=nq.answerIndex===i,label=String.fromCharCode(65+i);
                      return (
                        <div key={i} style={{ display:"flex",gap:8,alignItems:"center" }}>
                          <button type="button" onClick={()=>setNq(q=>({...q,answerIndex:i}))}
                            style={{ width:30,height:30,borderRadius:"50%",flexShrink:0,background:correct?"linear-gradient(135deg,#0a4030,#0c5038)":"#0f1422",border:`2px solid ${correct?"#10d67c":"#1c2a44"}`,color:correct?"#10d67c":"#2d3e56",cursor:"pointer",fontSize:13,fontWeight:800,display:"flex",alignItems:"center",justifyContent:"center",transition:"all .15s" }}>
                            {correct?"✓":label}
                          </button>
                          <input className="input" value={opt} style={{ flex:1,borderColor:correct?"#0a4030":undefined }}
                            onChange={e=>setNq(q=>({...q,options:q.options.map((o,j)=>j===i?e.target.value:o)}))}
                            placeholder={`Option ${label}`}/>
                        </div>
                      );
                    })}
                    {nq.options[nq.answerIndex]?.trim()&&<p style={{ color:"#10d67c",fontSize:11 }}>✓ Correct: Option {String.fromCharCode(65+nq.answerIndex)} — "{nq.options[nq.answerIndex].trim()}"</p>}
                  </div>
                ):(
                  <input className="input" value={nq.answer} onChange={e=>setNq(q=>({...q,answer:e.target.value}))} placeholder="Correct answer…" style={{ borderColor:"#0a4030",color:"#10d67c" }}/>
                )}
                {qErr&&<p style={{ color:"#ff3d5a",fontSize:12,fontWeight:600 }}>⚠ {qErr}</p>}
                <button className="btn-primary" onClick={addQuestion} style={{ padding:10 }}>Add Question</button>
              </div>
            </div>
            <div style={{ display:"flex",gap:10,marginBottom:14,flexWrap:"wrap" }}>
              <select className="select" value={filterGrade} onChange={e=>setFG(e.target.value)} style={{ maxWidth:130 }}><option value="">All Grades</option>{grades.map(g=><option key={g}>{g}</option>)}</select>
              <select className="select" value={filterSyl} onChange={e=>setFS(e.target.value)} style={{ maxWidth:150 }}><option value="">All Syllabi</option>{syllabi.map(s=><option key={s}>{s}</option>)}</select>
              <span style={{ color:"#4a5f7a",fontSize:12,alignSelf:"center" }}>{filtQ.length} question{filtQ.length!==1?"s":""}</span>
            </div>
            <div style={{ display:"grid",gap:8 }}>
              {filtQ.map((q,i)=>(
                <div key={q.id} className="card" style={{ padding:"12px 15px",display:"flex",justifyContent:"space-between",alignItems:"flex-start" }}>
                  <div style={{ flex:1 }}>
                    <div style={{ display:"flex",gap:5,marginBottom:5,flexWrap:"wrap" }}>
                      <GradeTag grade={q.grade}/><SyllabusTag syllabus={q.syllabus}/>
                      <span className="tag" style={{ background:"#0d0a22",color:"#b09aff",border:"1px solid #3a1578" }}>{q.subject}</span>
                      <span className="tag" style={{ background:q.type==="mcq"?"#0e0c3a":"#031308",color:q.type==="mcq"?"#8a96f8":"#10d67c" }}>{q.type}</span>
                      <span style={{ color:"#2d3e56",fontSize:11,alignSelf:"center" }}>{q.marks}m</span>
                      {q.chapter&&<span style={{ color:"#384c66",fontSize:10 }}>{q.chapter}</span>}
                    </div>
                    <p style={{ color:"#e8edf8",fontSize:12 }}>Q{i+1}. {q.question}</p>
                    <p style={{ color:"#10d67c",fontSize:11,marginTop:3 }}>✓ {q.answer}</p>
                  </div>
                  <button onClick={()=>setQuestions(qs=>qs.filter(qq=>qq.id!==q.id))} style={{ background:"none",border:"none",color:"#2d3e56",cursor:"pointer",fontSize:16,padding:3,marginLeft:8 }}>✕</button>
                </div>
              ))}
              {filtQ.length===0&&<div className="card empty"><div className="ei">❓</div><h3>No Questions</h3><p>No questions match the current filter.</p></div>}
            </div>
          </div>
        )}

        {/* SUBJECTS */}
        {tab==="subjects"&&(
          <div style={{ animation:"fadeUp .3s ease" }}>
            <div style={{ display:"grid",gridTemplateColumns:"1fr 1fr",gap:16,marginBottom:16 }}>
              <div className="card" style={{ padding:18 }}>
                <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,marginBottom:12,fontSize:13,color:"#6eaaff" }}>🎓 Grades</h3>
                <div style={{ display:"flex",gap:8,marginBottom:10 }}>
                  <input className="input" value={newGrade} onChange={e=>{setNewGrade(e.target.value);setGradeMsg("");}} onKeyDown={e=>e.key==="Enter"&&addGrade()} placeholder="e.g. O/L" style={{ flex:1 }}/>
                  <button className="btn-primary" onClick={addGrade} style={{ padding:"8px 14px",fontSize:12 }} disabled={!newGrade.trim()}>Add</button>
                </div>
                {gradeMsg&&<p style={{ fontSize:11,color:gradeMsg.startsWith("✓")?"#10d67c":"#ff3d5a",marginBottom:8 }}>{gradeMsg}</p>}
                <div style={{ display:"flex",flexWrap:"wrap",gap:6 }}>
                  {grades.map(g=>(
                    <div key={g} style={{ display:"flex",alignItems:"center",gap:4,background:"#0f1422",border:"1px solid #1c2a44",borderRadius:8,padding:"3px 8px 3px 10px" }}>
                      <span style={{ fontSize:12,color:"#6eaaff",fontWeight:600 }}>{g}</span>
                      <button onClick={()=>rmGrade(g)} style={{ background:"none",border:"none",color:"#4a5f7a",cursor:"pointer",fontSize:13,padding:"0 2px",lineHeight:1 }}>✕</button>
                    </div>
                  ))}
                  {grades.length===0&&<p style={{ color:"#2d3e56",fontSize:12 }}>No grades yet.</p>}
                </div>
              </div>
              <div className="card" style={{ padding:18 }}>
                <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,marginBottom:12,fontSize:13,color:"#b09aff" }}>📘 Syllabi</h3>
                <div style={{ display:"flex",gap:8,marginBottom:10 }}>
                  <input className="input" value={newSyl} onChange={e=>{setNewSyl(e.target.value);setSylMsg("");}} onKeyDown={e=>e.key==="Enter"&&addSyl()} placeholder="e.g. Cambridge" style={{ flex:1 }}/>
                  <button className="btn-primary" onClick={addSyl} style={{ padding:"8px 14px",fontSize:12 }} disabled={!newSyl.trim()}>Add</button>
                </div>
                {sylMsg&&<p style={{ fontSize:11,color:sylMsg.startsWith("✓")?"#10d67c":"#ff3d5a",marginBottom:8 }}>{sylMsg}</p>}
                <div style={{ display:"flex",flexWrap:"wrap",gap:6 }}>
                  {syllabi.map(s=>(
                    <div key={s} style={{ display:"flex",alignItems:"center",gap:4,background:"#0f1422",border:"1px solid #2e1065",borderRadius:8,padding:"3px 8px 3px 10px" }}>
                      <span style={{ fontSize:12,color:"#b09aff",fontWeight:600 }}>{s}</span>
                      <button onClick={()=>rmSyl(s)} style={{ background:"none",border:"none",color:"#4a5f7a",cursor:"pointer",fontSize:13,padding:"0 2px",lineHeight:1 }}>✕</button>
                    </div>
                  ))}
                  {syllabi.length===0&&<p style={{ color:"#2d3e56",fontSize:12 }}>No syllabi yet.</p>}
                </div>
              </div>
            </div>

            <div className="card" style={{ padding:22,marginBottom:16 }}>
              <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,marginBottom:16,fontSize:14,color:"#6eaaff" }}>➕ Add New Subject</h3>
              <p style={{ color:"#4a5f7a",fontSize:12,marginBottom:14 }}>Subjects require at least one grade and one syllabus to be assigned.</p>
              <div style={{ display:"grid",gap:12 }}>
                <div className="field"><label className="label">Subject Name <span style={{ color:"#ff3d5a" }}>*</span></label><input className="input" value={newSubjName} onChange={e=>{setNewSubjName(e.target.value);setSubjMsg("");}} placeholder="e.g. Business Studies"/></div>
                <div>
                  <label className="label" style={{ marginBottom:8 }}>Available for Grades <span style={{ color:"#ff3d5a" }}>*</span></label>
                  <div style={{ display:"flex",flexWrap:"wrap",gap:7 }}>
                    {grades.map(g=>{const on=newSubjGrades.includes(g);return(
                      <button key={g} type="button" onClick={()=>setNewSubjGrades(p=>on?p.filter(x=>x!==g):[...p,g])}
                        style={{ padding:"5px 14px",borderRadius:20,fontSize:12,fontWeight:on?700:400,cursor:"pointer",transition:"all .15s",background:on?"linear-gradient(135deg,#1e46c8,#1c3a8a)":"#0f1422",border:`1.5px solid ${on?"#3b6ef5":"#1c2a44"}`,color:on?"#9dc8ff":"#4a5f7a" }}>
                        {on?"✓ ":""}{g}
                      </button>
                    );})}
                  </div>
                  {newSubjGrades.length===0&&<p style={{ color:"#ff3d5a",fontSize:11,marginTop:4 }}>⚠ Select at least one grade</p>}
                </div>
                <div>
                  <label className="label" style={{ marginBottom:8 }}>Available for Syllabi <span style={{ color:"#ff3d5a" }}>*</span></label>
                  <div style={{ display:"flex",flexWrap:"wrap",gap:7 }}>
                    {syllabi.map(s=>{const on=newSubjSyl.includes(s);return(
                      <button key={s} type="button" onClick={()=>setNewSubjSyl(p=>on?p.filter(x=>x!==s):[...p,s])}
                        style={{ padding:"5px 14px",borderRadius:20,fontSize:12,fontWeight:on?700:400,cursor:"pointer",transition:"all .15s",background:on?"linear-gradient(135deg,#4c1d95,#5b21b6)":"#0f1422",border:`1.5px solid ${on?"#8b5cf6":"#1c2a44"}`,color:on?"#c4b5fd":"#4a5f7a" }}>
                        {on?"✓ ":""}{s}
                      </button>
                    );})}
                  </div>
                  {newSubjSyl.length===0&&<p style={{ color:"#ff3d5a",fontSize:11,marginTop:4 }}>⚠ Select at least one syllabus</p>}
                </div>
                <button className="btn-primary" onClick={addSubject} style={{ padding:11 }} disabled={!newSubjName.trim()||newSubjGrades.length===0||newSubjSyl.length===0}>
                  Add Subject
                </button>
                {subjMsg&&<p style={{ fontSize:12,color:subjMsg.startsWith("✓")?"#10d67c":"#ff3d5a",fontWeight:600 }}>{subjMsg}</p>}
              </div>
            </div>

            <div style={{ display:"flex",gap:10,marginBottom:14,alignItems:"center",flexWrap:"wrap" }}>
              <select className="select" value={filterSubjGrade} onChange={e=>setFSG(e.target.value)} style={{ maxWidth:160 }}>
                <option value="">All Grades</option>{grades.map(g=><option key={g} value={g}>{g}</option>)}
              </select>
              <span style={{ color:"#4a5f7a",fontSize:12 }}>
                {subjects.filter(s=>!filterSubjGrade||(s.grades||"").split(",").map(x=>x.trim()).filter(Boolean).includes(filterSubjGrade)||(!(s.grades||"").trim())).length} subjects
              </span>
            </div>
            <div style={{ display:"grid",gap:8 }}>
              {subjects.filter(s=>!filterSubjGrade||(s.grades||"").split(",").map(x=>x.trim()).filter(Boolean).includes(filterSubjGrade)||(!(s.grades||"").trim())).map(s=>{
                const sG=(s.grades||"").split(",").map(x=>x.trim()).filter(Boolean);
                const sS=(s.syllabi||"").split(",").map(x=>x.trim()).filter(Boolean);
                return (
                  <div key={s.id} className="card" style={{ padding:"12px 16px",display:"flex",justifyContent:"space-between",alignItems:"center",gap:12 }}>
                    <div style={{ display:"flex",alignItems:"center",gap:12,flex:1,minWidth:0 }}>
                      <div style={{ width:34,height:34,borderRadius:9,background:"#0f1422",border:"1px solid #1c2a44",display:"flex",alignItems:"center",justifyContent:"center",fontSize:16,flexShrink:0 }}>📖</div>
                      <div style={{ minWidth:0 }}>
                        <p style={{ fontWeight:600,fontSize:13,color:"#e8edf8",marginBottom:5 }}>{s.name}</p>
                        <div style={{ display:"flex",gap:5,flexWrap:"wrap" }}>
                          {sG.length===0?<span className="tag" style={{ background:"#060f1e",color:"#6eaaff",border:"1px solid #1c2a44" }}>All Grades</span>:sG.map(g=><GradeTag key={g} grade={g}/>)}
                          {sS.length===0?<span className="tag" style={{ background:"#060f1e",color:"#b09aff",border:"1px solid #2e1065" }}>All Syllabi</span>:sS.map(sy=><SyllabusTag key={sy} syllabus={sy}/>)}
                        </div>
                      </div>
                    </div>
                    <button className="btn-danger" onClick={()=>rmSubject(s.id)}>Remove</button>
                  </div>
                );
              })}
              {subjects.length===0&&<div className="card empty"><div className="ei">📭</div><h3>No Subjects Yet</h3><p>Add subjects above. Grades and syllabi must be selected.</p></div>}
            </div>
          </div>
        )}

        {tab==="settings"&&(
          <div style={{ animation:"fadeUp .3s ease", maxWidth:540 }}>
            <div className="card" style={{ padding:26,marginBottom:16 }}>
              <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,fontSize:15,marginBottom:6,color:"#e8edf8" }}>🤖 AI Configuration</h3>
              <p style={{ color:"#4a5f7a",fontSize:13,lineHeight:1.6,marginBottom:18 }}>
                Enter your Claude API key to enable AI question generation and student feedback. Get your key from <strong style={{color:"#6eaaff"}}>console.anthropic.com</strong>.
              </p>
              <ApiKeySettings/>
            </div>
            <div className="card" style={{ padding:26,marginBottom:16 }}>
              <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,fontSize:15,marginBottom:6,color:"#e8edf8" }}>🔗 Google Sheets Connection</h3>
              <p style={{ color:"#4a5f7a",fontSize:12,lineHeight:1.6,marginBottom:14,wordBreak:"break-all" }}>
                Apps Script URL: <code style={{color:"#6eaaff",fontSize:11}}>{APPS_SCRIPT_URL.slice(0,70)}…</code>
              </p>
              <button onClick={testConnection} disabled={connStatus==="testing"}
                style={{ background:"var(--surface3)",border:"1px solid var(--border2)",borderRadius:"var(--r-sm)",padding:"9px 18px",color:"#6eaaff",cursor:"pointer",fontSize:13,fontWeight:600 }}>
                {connStatus==="testing"?"Testing…":"🔌 Test Connection"}
              </button>
              {connStatus==="ok"&&<span style={{ marginLeft:12,color:"#10d67c",fontWeight:700,fontSize:13 }}>✅ Connected</span>}
              {connStatus==="fail"&&<span style={{ marginLeft:12,color:"#ff3d5a",fontWeight:700,fontSize:12 }}>❌ Failed — check Apps Script deployment</span>}
            </div>
            <div className="card" style={{ padding:26 }}>
              <h3 style={{ fontFamily:"'Syne',sans-serif",fontWeight:700,fontSize:15,marginBottom:14,color:"#e8edf8" }}>ℹ️ Platform Info</h3>
              <div style={{ display:"grid",gap:8 }}>
                {[["Platform","ExamHub v2.0"],["Your Role","Admin"],["Sheet Tabs","Users · Questions · Exams · Results · Subjects · Grades · Syllabi · TutorSubjects · Credits · Notifications"],["Support","examhub.support@gmail.com"]].map(([l,v])=>(
                  <div key={l} style={{ display:"flex",justifyContent:"space-between",padding:"9px 13px",background:"var(--surface3)",borderRadius:9,border:"1px solid var(--border)",gap:12 }}>
                    <span style={{ color:"var(--text3)",fontSize:12,flexShrink:0 }}>{l}</span>
                    <span style={{ color:"var(--text)",fontSize:11,fontWeight:600,textAlign:"right" }}>{v}</span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// ROOT APP
// ─────────────────────────────────────────────────────────────
export default function App() {
  const [screen,    setScreen]    = useState("loading");
  const [loadMsg,   setLoadMsg]   = useState("Connecting to ExamHub…");
  const [loadError, setLoadError] = useState(null);
  const [user,      setUser]      = useState(null);
  const [allUsers,  setAllUsers]  = useState([]);
  const [questions, setQuestions] = useState([]);
  const [exams,     setExams]     = useState([]);
  const [results,   setResults]   = useState([]);
  const [allSubjects, setAllSubjects] = useState([]);
  const [allGrades,   setAllGrades]   = useState([]);
  const [allSyllabi,  setAllSyllabi]  = useState([]);
  const [tutorSubjects,setTutorSubjects]=useState([]);
  const [credits,   setCredits]   = useState([]);
  const [notifications,setNotifications]=useState([]);
  const [activeExam,setActiveExam]=useState(null);
  const [examQs,    setExamQs]    = useState([]);
  const [examResult,setExamResult]=useState(null);

  const loadAll=useCallback(()=>{
    setScreen("loading");setLoadError(null);setLoadMsg("Loading data…");
    Promise.all([
      apiFetch("users"),apiFetch("questions"),apiFetch("exams"),apiFetch("results"),
      apiFetch("subjects"),apiFetch("grades"),apiFetch("syllabi"),
      apiFetch("tutorSubjects"),apiFetch("credits"),apiFetch("notifications"),
    ]).then(([u,q,e,r,s,g,sy,ts,cr,notif])=>{
      const parsedQ=q.map(item=>({
        ...item,id:item.id||String(Date.now()),marks:Number(item.marks)||1,
        options:item.type==="mcq"?[item.option_a,item.option_b,item.option_c,item.option_d].filter(x=>x&&x.trim()!==""):[],
      }));
      setAllUsers(u.map(usr=>({
        ...usr,
        subjects:usr.subjects?usr.subjects.split(",").map(s=>s.trim()).filter(Boolean):[],
        credits:usr.credits||"0",
      })));
      setQuestions(parsedQ);
      setExams(e.map(item=>({...item,durationMins:Number(item.durationMins)||30})));
      setResults(r);
      setAllSubjects(s.map(item=>({id:item.id||"subj_"+item.name,name:item.name,grades:item.grades||"",syllabi:item.syllabi||""})));
      setAllGrades(g.map(item=>item.name||"").filter(Boolean));
      setAllSyllabi(sy.map(item=>item.name||"").filter(Boolean));
      setTutorSubjects(ts||[]);
      setCredits(cr||[]);
      setNotifications(notif||[]);
      setScreen("login");
    }).catch(err=>{
      console.error(err);
      setLoadError("Could not reach Google Sheets. Check your Apps Script URL and deployment settings.");
      setScreen("error");
    });
  },[]);

  useEffect(()=>{loadAll();},[loadAll]);

  const handleLogin=u=>{
    setUser(u);
    const role=u.role||"student";
    setScreen(role==="admin"?"admin":role==="tutor"?"tutor":"dashboard");
  };

  const handleStartExam=exam=>{
    if(!ALLOW_RETRY){
      const already=results.some(r=>r.username===user.username&&r.examId===exam.id);
      if(already){setActiveExam(exam);setScreen("attempted");return;}
    }
    const relevant=questions.filter(q=>q.grade===exam.grade&&q.syllabus===exam.syllabus&&(!exam.subject||q.subject===exam.subject));
    setActiveExam(exam);setExamQs(shuffle(relevant));setScreen("exam");
  };

  const handleSubmit=res=>{
    setResults(r=>[...r,res]);setExamResult(res);setScreen("result");
  };

  const handleNewStudent=student=>{
    setAllUsers(us=>{
      const exists=us.find(u=>u.username===student.username);
      if(exists) return us.map(u=>u.username===student.username?{...u,...student}:u);
      return [...us,student];
    });
  };

  const handleUpdateSubjects=subjects=>{
    setUser(u=>({...u,subjects}));
    setAllUsers(us=>us.map(u=>u.username===user.username?{...u,subjects}:u));
  };

  const handleLogout=()=>{
    setUser(null);setActiveExam(null);setExamQs([]);setExamResult(null);setScreen("login");
  };

  const backToDash=()=>{
    setActiveExam(null);setExamQs([]);setExamResult(null);
    setScreen(user?.role==="tutor"?"tutor":user?.role==="admin"?"admin":"dashboard");
  };

  if(screen==="loading")   return <LoadingScreen msg={loadMsg}/>;
  if(screen==="error")     return <ErrorScreen msg={loadError} onRetry={loadAll}/>;
  if(screen==="login")     return <LoginScreen onLogin={handleLogin} users={allUsers}/>;
  if(screen==="dashboard") return (
    <StudentDashboard user={user} exams={exams} results={results.filter(r=>r.username===user?.username)}
      onStartExam={handleStartExam} onLogout={handleLogout} onUpdateSubjects={handleUpdateSubjects}
      allSubjects={allSubjects} allResults={results} credits={credits} notifications={notifications}/>
  );
  if(screen==="attempted") return <AlreadyAttempted name={user?.name} examTitle={activeExam?.title} onBack={backToDash}/>;
  if(screen==="exam")      return <ExamScreen user={user} exam={activeExam} questions={examQs} onSubmit={handleSubmit}/>;
  if(screen==="result")    return <ResultScreen result={examResult} questions={examQs} onBack={backToDash}/>;
  if(screen==="tutor")     return (
    <TutorPanel user={user} onLogout={handleLogout} onNewStudent={handleNewStudent}
      initQuestions={questions} initUsers={allUsers} initExams={exams} initResults={results}
      initSubjects={allSubjects} initGrades={allGrades} initSyllabi={allSyllabi}
      initTutorSubjects={tutorSubjects}/>
  );
  if(screen==="admin")     return (
    <AdminPanel onLogout={handleLogout} onNewStudent={handleNewStudent}
      initQuestions={questions} initUsers={allUsers} initExams={exams} initResults={results}
      initSubjects={allSubjects} initGrades={allGrades} initSyllabi={allSyllabi}
      initTutorSubjects={tutorSubjects}/>
  );
}