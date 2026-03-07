import { useState, useEffect, useRef, useCallback } from "react";

// ─────────────────────────────────────────────────────────────
// CONFIG
// ─────────────────────────────────────────────────────────────
const APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbzq45DZhU5YMlDA4A-bFnqD-RLC5RY7vONH-LnQgPLUrMRmo24jXuSPzTj7pTCVCedV/exec";

const TIME_PER_QUESTION   = 30;
const MAX_TAB_SWITCHES    = 3;
const ALLOW_MULTI_ATTEMPT = false;

const GRADES   = ["O/L", "A/L"];
const SYLLABI  = ["Local", "Edexcel", "Cambridge"];

// ─────────────────────────────────────────────────────────────
// UTILITIES
// ─────────────────────────────────────────────────────────────
function gradeShortAnswer(u, c) {
  return u.trim().toLowerCase() === c.trim().toLowerCase();
}

function calcScore(questions, answers) {
  return questions.reduce((s, q) => {
    const ans = answers[q.id] || "";
    const ok  = q.type === "mcq" ? ans === q.answer : gradeShortAnswer(ans, q.answer);
    return s + (ok ? Number(q.marks) : 0);
  }, 0);
}

function shuffleArray(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function formatTime(s) {
  return `${Math.floor(s / 60).toString().padStart(2, "0")}:${(s % 60).toString().padStart(2, "0")}`;
}

function genPassword() {
  const u = "ABCDEFGHJKLMNPQRSTUVWXYZ", l = "abcdefghjkmnpqrstuvwxyz", d = "23456789", sp = "#$@!";
  const pick = (s) => s[Math.floor(Math.random() * s.length)];
  return [pick(u), pick(l), pick(d), pick(sp), ...Array.from({length: 4}, () => pick(u + l + d))]
    .sort(() => Math.random() - 0.5).join("");
}

function genUsername(name) {
  return name.split(" ")[0].toLowerCase().replace(/[^a-z]/g, "") + Math.floor(100 + Math.random() * 900);
}

function isPast(deadline) { return new Date(deadline) < new Date(); }
function daysLeft(deadline) { return Math.ceil((new Date(deadline) - new Date()) / 86400000); }

async function apiFetch(type) {
  const res  = await fetch(`${APPS_SCRIPT_URL}?type=${type}`);
  const data = await res.json();
  return data.data || [];
}

// Write to Apps Script via GET with all data in URL params.
// Apps Script is deployed as "Execute as: Me, Access: Anyone".
// The redirect from /exec -> googleusercontent.com is followed automatically
// and that domain returns proper CORS headers, so fetch succeeds.
async function apiPost(payload) {
  const qs = Object.entries(payload)
    .map(([k, v]) => {
      const val = Array.isArray(v) ? v.join(",") : v == null ? "" : String(v);
      return encodeURIComponent(k) + "=" + encodeURIComponent(val);
    })
    .join("&");

  const url = APPS_SCRIPT_URL + "?" + qs;

  try {
    // redirect:"follow" — fetch will follow the 302 from /exec to googleusercontent.com
    // That domain serves CORS headers for Apps Script web apps, so this works.
    const res = await fetch(url, { method: "GET", redirect: "follow" });
    const text = await res.text();
    console.log("apiPost response:", text.slice(0, 120));
  } catch (err) {
    console.error("apiPost failed:", err);
  }
}

// ─────────────────────────────────────────────────────────────
// GLOBAL STYLES
// ─────────────────────────────────────────────────────────────
const GS = () => (
  <style>{`
    @import url('https://fonts.googleapis.com/css2?family=DM+Sans:wght@300;400;500;600;700;800&family=DM+Mono:wght@400;500&display=swap');
    *,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
    body{font-family:'DM Sans',sans-serif;background:#060a12;color:#e2e8f0}
    input,textarea,select,button{font-family:'DM Sans',sans-serif}
    input:focus,textarea:focus,select:focus{outline:none}
    ::-webkit-scrollbar{width:5px}
    ::-webkit-scrollbar-track{background:#0d1421}
    ::-webkit-scrollbar-thumb{background:#1e3a5f;border-radius:3px}
    @keyframes fadeUp{from{opacity:0;transform:translateY(16px)}to{opacity:1;transform:translateY(0)}}
    @keyframes spin{to{transform:rotate(360deg)}}
    @keyframes shake{0%,100%{transform:translateX(0)}25%{transform:translateX(-7px)}75%{transform:translateX(7px)}}
    @keyframes blink{0%,100%{opacity:1}50%{opacity:0.4}}
    @keyframes slideIn{from{opacity:0;transform:translateX(16px)}to{opacity:1;transform:translateX(0)}}
    .card{background:#0d1421;border:1px solid #1a2744;border-radius:16px}
    .btn-primary{background:linear-gradient(135deg,#2563eb,#7c3aed);border:none;border-radius:10px;color:#fff;font-weight:700;cursor:pointer;transition:opacity .15s}
    .btn-primary:hover{opacity:.88}
    .btn-primary:disabled{opacity:.45;cursor:not-allowed}
    .btn-ghost{background:#111827;border:1px solid #1e3a5f;border-radius:10px;color:#94a3b8;font-weight:600;cursor:pointer;transition:all .15s}
    .btn-ghost:hover{border-color:#2563eb;color:#93c5fd}
    .tag{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:6px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.4px}
    .tag-ol{background:#1a2a1a;color:#4ade80;border:1px solid #14532d}
    .tag-al{background:#1a1a2e;color:#818cf8;border:1px solid #312e81}
    .tag-local{background:#1a2a1a;color:#6ee7b7;border:1px solid #065f46}
    .tag-edexcel{background:#1a1f2e;color:#93c5fd;border:1px solid #1e3a8a}
    .tag-cambridge{background:#2a1a1a;color:#fca5a5;border:1px solid #7f1d1d}
    .input{width:100%;padding:10px 13px;background:#111827;border:1px solid #1e3a5f;border-radius:9px;color:#e2e8f0;font-size:14px;transition:border-color .2s}
    .input:focus{border-color:#2563eb}
    .select{width:100%;padding:10px 13px;background:#111827;border:1px solid #1e3a5f;border-radius:9px;color:#e2e8f0;font-size:14px;cursor:pointer}
    .label{display:block;color:#475569;font-size:11px;font-weight:600;margin-bottom:4px;text-transform:uppercase;letter-spacing:.4px}
  `}</style>
);

// ─────────────────────────────────────────────────────────────
// SUBJECT PICKER — multi-select pill grid
// ─────────────────────────────────────────────────────────────
function SubjectPicker({ selected = [], onChange, grade, allSubjects = [] }) {
  // Filter to subjects relevant to this grade
  const list = allSubjects.filter(s => !s.grade || s.grade === grade || s.grade === "Both")
                           .map(s => s.name);

  const toggle = (s) => {
    const next = selected.includes(s) ? selected.filter(x => x !== s) : [...selected, s];
    onChange(next);
  };

  if (list.length === 0) return (
    <div style={{ padding: "14px", background: "#111827", borderRadius: 9, border: "1px dashed #1e3a5f" }}>
      <p style={{ color: "#334155", fontSize: 12 }}>No subjects available for {grade}. Ask your admin to add subjects first.</p>
    </div>
  );

  return (
    <div>
      <div style={{ display: "flex", flexWrap: "wrap", gap: 7 }}>
        {list.map(s => {
          const on = selected.includes(s);
          return (
            <button key={s} type="button" onClick={() => toggle(s)}
              style={{
                padding: "5px 12px", borderRadius: 20, fontSize: 12, fontWeight: on ? 700 : 400,
                background: on ? "linear-gradient(135deg,#1e3a8a,#4c1d95)" : "#111827",
                border: `1.5px solid ${on ? "#3b82f6" : "#1e3a5f"}`,
                color: on ? "#c4b5fd" : "#475569", cursor: "pointer", transition: "all .15s",
              }}>
              {on ? "✓ " : ""}{s}
            </button>
          );
        })}
      </div>
      {selected.length === 0 && (
        <p style={{ color: "#334155", fontSize: 11, marginTop: 6 }}>No subjects selected — student cannot access any exams until subjects are assigned.</p>
      )}
      {selected.length > 0 && (
        <p style={{ color: "#475569", fontSize: 11, marginTop: 6 }}>{selected.length} subject{selected.length > 1 ? "s" : ""} selected</p>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// SMALL UI COMPONENTS
// ─────────────────────────────────────────────────────────────
function Spinner({ size = 36 }) {
  return (
    <div style={{ width: size, height: size, border: "3px solid #1a2744", borderTop: "3px solid #2563eb", borderRadius: "50%", animation: "spin .8s linear infinite", margin: "0 auto" }} />
  );
}

function GradeTag({ grade }) {
  return <span className={`tag ${grade === "O/L" ? "tag-ol" : "tag-al"}`}>{grade}</span>;
}

function SyllabusTag({ syllabus }) {
  const cls = { Local: "tag-local", Edexcel: "tag-edexcel", Cambridge: "tag-cambridge" }[syllabus] || "tag-local";
  return <span className={`tag ${cls}`}>{syllabus}</span>;
}

function CircleTimer({ seconds, total }) {
  const r = 22, circ = 2 * Math.PI * r;
  const color = seconds <= 10 ? "#ef4444" : seconds <= 20 ? "#f59e0b" : "#22c55e";
  return (
    <div style={{ position: "relative", width: 52, height: 52 }}>
      <svg width="52" height="52" style={{ transform: "rotate(-90deg)" }}>
        <circle cx="26" cy="26" r={r} fill="none" stroke="#1a2744" strokeWidth="4" />
        <circle cx="26" cy="26" r={r} fill="none" stroke={color} strokeWidth="4"
          strokeDasharray={`${circ * (seconds / total)} ${circ}`} strokeLinecap="round"
          style={{ transition: "stroke-dasharray .5s ease, stroke .3s" }} />
      </svg>
      <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "'DM Mono', monospace", fontWeight: 700, fontSize: 13, color }}>
        {seconds}
      </div>
    </div>
  );
}

function GlobalTimerBar({ sLeft, total }) {
  const pct = (sLeft / total) * 100;
  const crit = sLeft <= 60, urg = sLeft <= 300;
  const col = crit ? "#ef4444" : urg ? "#f59e0b" : "#2563eb";
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
      <span style={{ fontFamily: "'DM Mono',monospace", fontWeight: 700, fontSize: 13, color: col, animation: crit ? "blink 1s infinite" : "none", minWidth: 44 }}>
        {formatTime(sLeft)}
      </span>
      <div style={{ width: 60, height: 4, background: "#1a2744", borderRadius: 2, overflow: "hidden" }}>
        <div style={{ width: pct + "%", height: "100%", background: col, borderRadius: 2, transition: "width 1s linear, background .3s" }} />
      </div>
    </div>
  );
}

function TabWarning({ count, max }) {
  return (
    <div style={{ position: "fixed", top: 0, left: 0, right: 0, zIndex: 9999, background: "linear-gradient(135deg,#7f1d1d,#450a0a)", borderBottom: "2px solid #ef4444", padding: "10px 24px", display: "flex", alignItems: "center", justifyContent: "center", gap: 10, animation: "shake .4s ease" }}>
      <span style={{ fontSize: 18 }}>🚨</span>
      <div style={{ textAlign: "center" }}>
        <p style={{ color: "#fca5a5", fontWeight: 700, fontSize: 13 }}>Tab switch detected! Warning {count} of {max}</p>
        <p style={{ color: "#f87171", fontSize: 11, marginTop: 1 }}>
          {count >= max ? "Auto-submitting now!" : `${max - count} warning${max - count > 1 ? "s" : ""} remaining.`}
        </p>
      </div>
    </div>
  );
}

function DonutChart({ score, total }) {
  const pct = total > 0 ? score / total : 0;
  const r = 54, circ = 2 * Math.PI * r;
  const col = pct >= 0.7 ? "#22c55e" : pct >= 0.5 ? "#f59e0b" : "#ef4444";
  return (
    <div style={{ position: "relative", width: 140, height: 140, margin: "0 auto" }}>
      <svg width="140" height="140" style={{ transform: "rotate(-90deg)" }}>
        <circle cx="70" cy="70" r={r} fill="none" stroke="#1a2744" strokeWidth="12" />
        <circle cx="70" cy="70" r={r} fill="none" stroke={col} strokeWidth="12"
          strokeDasharray={`${circ * pct} ${circ}`} strokeLinecap="round" />
      </svg>
      <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
        <span style={{ fontSize: 26, fontWeight: 800, color: col, fontFamily: "'DM Mono',monospace" }}>{Math.round(pct * 100)}%</span>
        <span style={{ fontSize: 11, color: "#475569" }}>{score}/{total}</span>
      </div>
    </div>
  );
}

function BarChart({ results }) {
  const colors = ["#2563eb", "#7c3aed", "#0891b2", "#059669", "#d97706", "#dc2626"];
  if (!results.length) return <p style={{ color: "#475569", textAlign: "center", padding: 20 }}>No data yet.</p>;
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 10, height: 130, padding: "0 4px" }}>
      {results.map((r, i) => {
        const h   = Math.round((Number(r.score) / (Number(r.total) || 1)) * 110);
        const pct = Math.round((Number(r.score) / (Number(r.total) || 1)) * 100);
        return (
          <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 3, flex: 1 }}>
            <span style={{ fontSize: 9, color: "#94a3b8", fontWeight: 700 }}>{pct}%</span>
            <div title={r.name || r.username} style={{ width: "100%", height: Math.max(h, 3), background: colors[i % colors.length], borderRadius: "3px 3px 0 0", minWidth: 16 }} />
            <span style={{ fontSize: 8, color: "#475569", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", maxWidth: 36 }}>
              {(r.name || r.username || "").split(" ")[0]}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// LOADING SCREEN
// ─────────────────────────────────────────────────────────────
function LoadingScreen({ msg }) {
  return (
    <div style={{ minHeight: "100vh", background: "#060a12", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16 }}>
      <GS />
      <Spinner />
      <p style={{ color: "#475569", fontSize: 13 }}>{msg || "Loading…"}</p>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// ERROR SCREEN
// ─────────────────────────────────────────────────────────────
function ErrorScreen({ msg, onRetry }) {
  return (
    <div style={{ minHeight: "100vh", background: "#060a12", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16, padding: 24 }}>
      <GS />
      <div style={{ fontSize: 48 }}>⚠️</div>
      <h2 style={{ color: "#f1f5f9", fontSize: 18, fontWeight: 700 }}>Could not connect</h2>
      <p style={{ color: "#475569", fontSize: 13, textAlign: "center", maxWidth: 360 }}>{msg}</p>
      <button className="btn-primary" onClick={onRetry} style={{ padding: "11px 28px" }}>Retry</button>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// LOGIN SCREEN
// ─────────────────────────────────────────────────────────────
function LoginScreen({ onLogin, users }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error,    setError]    = useState("");
  const [loading,  setLoading]  = useState(false);

  const go = () => {
    if (!username.trim() || !password.trim()) { setError("Enter both fields"); return; }
    setLoading(true);
    setTimeout(() => {
      const u = users.find(u => u.username === username.trim() && u.password === password);
      if (u) { onLogin(u); }
      else { setError("Invalid username or password"); setLoading(false); }
    }, 500);
  };

  return (
    <div style={{ minHeight: "100vh", background: "#060a12", display: "flex", alignItems: "center", justifyContent: "center", padding: 20 }}>
      <GS />
      <div style={{ position: "fixed", top: "20%", left: "50%", transform: "translateX(-50%)", width: 400, height: 400, background: "radial-gradient(circle,#2563eb14,transparent 70%)", pointerEvents: "none" }} />
      <div style={{ width: "100%", maxWidth: 400, animation: "fadeUp .5s ease" }}>
        <div style={{ textAlign: "center", marginBottom: 36 }}>
          <div style={{ width: 60, height: 60, background: "linear-gradient(135deg,#1d4ed8,#7c3aed)", borderRadius: 16, margin: "0 auto 14px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 26 }}>📚</div>
          <h1 style={{ fontSize: 26, fontWeight: 800, letterSpacing: -1, color: "#f1f5f9" }}>ExamHub</h1>
          <p style={{ color: "#334155", fontSize: 13, marginTop: 4 }}>Online Assessment Platform</p>
        </div>
        <div className="card" style={{ padding: 28 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 20, color: "#e2e8f0" }}>Sign In</h2>
          <div style={{ marginBottom: 14 }}>
            <label className="label">Username</label>
            <input className="input" value={username} onChange={e => { setUsername(e.target.value); setError(""); }}
              onKeyDown={e => e.key === "Enter" && go()} placeholder="your username" />
          </div>
          <div style={{ marginBottom: 18 }}>
            <label className="label">Password</label>
            <input className="input" type="password" value={password} onChange={e => { setPassword(e.target.value); setError(""); }}
              onKeyDown={e => e.key === "Enter" && go()} placeholder="your password" />
          </div>
          {error && <div style={{ background: "#450a0a", border: "1px solid #7f1d1d", borderRadius: 8, padding: "9px 12px", color: "#fca5a5", fontSize: 12, marginBottom: 14 }}>⚠ {error}</div>}
          <button className="btn-primary" onClick={go} disabled={loading} style={{ width: "100%", padding: "12px" }}>
            {loading ? "Signing in…" : "Sign In →"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// STUDENT DASHBOARD
// ─────────────────────────────────────────────────────────────
function StudentDashboard({ user, exams, results, onStartExam, onLogout, onUpdateSubjects, allSubjects }) {
  const [tab, setTab] = useState("upcoming");
  const [mySubjects,  setMySubjects]  = useState(user.subjects || []);
  const [savingSubj,  setSavingSubj]  = useState(false);
  const [savedSubj,   setSavedSubj]   = useState(false);

  // Block all exams if no subjects assigned — admin must set subjects first
  const hasSubjects = mySubjects.length > 0;
  const myExams = hasSubjects ? exams.filter(e => {
    if (e.grade !== user.grade || e.syllabus !== user.syllabus || e.status !== "active") return false;
    if (e.subject && !mySubjects.includes(e.subject)) return false;
    return true;
  }) : [];
  const myResults = results.filter(r => r.username === user.username);
  const submittedIds = new Set(myResults.map(r => r.examId));

  const upcoming = myExams.filter(e => !isPast(e.deadline));
  const past     = myExams.filter(e => isPast(e.deadline));
  const pending  = upcoming.filter(e => !submittedIds.has(e.id));
  const done     = upcoming.filter(e => submittedIds.has(e.id));

  const saveSubjects = async () => {
    setSavingSubj(true);
    await apiPost({ type: "updateSubjects", username: user.username, subjects: mySubjects }); // array — Code.gs joins with comma
    onUpdateSubjects(mySubjects);
    setSavingSubj(false);
    setSavedSubj(true);
    setTimeout(() => setSavedSubj(false), 2500);
  };

  return (
    <div style={{ minHeight: "100vh", background: "#060a12" }}>
      <GS />
      {/* Header */}
      <div style={{ background: "#0d1421", borderBottom: "1px solid #1a2744", padding: "12px 24px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{ width: 32, height: 32, background: "linear-gradient(135deg,#1d4ed8,#7c3aed)", borderRadius: 9, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16 }}>📚</div>
          <div>
            <p style={{ fontWeight: 700, fontSize: 14, color: "#f1f5f9" }}>ExamHub</p>
            <p style={{ color: "#334155", fontSize: 10 }}>Student Portal</p>
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{ textAlign: "right" }}>
            <p style={{ fontWeight: 600, fontSize: 13, color: "#e2e8f0" }}>{user.name}</p>
            <div style={{ display: "flex", gap: 5, justifyContent: "flex-end", marginTop: 2 }}>
              <GradeTag grade={user.grade} /><SyllabusTag syllabus={user.syllabus} />
            </div>
          </div>
          <button className="btn-ghost" onClick={onLogout} style={{ padding: "7px 14px", fontSize: 12 }}>Sign Out</button>
        </div>
      </div>

      {/* Tabs */}
      <div style={{ borderBottom: "1px solid #1a2744", padding: "0 24px", display: "flex", gap: 2 }}>
        {[["upcoming", "📋 Upcoming"], ["done", "✅ Completed"], ["past", "📁 Past Exams"], ["profile", "⚙ My Profile"]].map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)}
            style={{ padding: "11px 16px", background: "none", border: "none", borderBottom: `2px solid ${tab === k ? "#2563eb" : "transparent"}`, color: tab === k ? "#60a5fa" : "#475569", cursor: "pointer", fontWeight: tab === k ? 700 : 400, fontSize: 13, transition: "all .2s" }}>
            {l}
            {k === "upcoming" && pending.length > 0 && (
              <span style={{ marginLeft: 6, background: "#dc2626", color: "#fff", fontSize: 10, fontWeight: 800, padding: "1px 6px", borderRadius: 10 }}>{pending.length}</span>
            )}
          </button>
        ))}
      </div>

      <div style={{ maxWidth: 800, margin: "0 auto", padding: "24px 20px" }}>

        {/* UPCOMING */}
        {tab === "upcoming" && (
          <div style={{ animation: "fadeUp .3s ease" }}>
            {!hasSubjects ? (
              <div className="card" style={{ padding: 48, textAlign: "center", borderColor: "#7c2d12" }}>
                <div style={{ fontSize: 52, marginBottom: 16 }}>🔒</div>
                <h3 style={{ fontSize: 18, fontWeight: 700, marginBottom: 8, color: "#f1f5f9" }}>No Subjects Assigned</h3>
                <p style={{ color: "#475569", fontSize: 14, lineHeight: 1.8 }}>
                  Your account doesn't have any subjects assigned yet.<br />
                  Please contact your <strong style={{ color: "#fca5a5" }}>professor or admin</strong> to<br />
                  assign your subjects before you can access exams.
                </p>
                <div style={{ marginTop: 24, padding: "14px 20px", background: "#150a0a", borderRadius: 12, border: "1px dashed #7f1d1d", display: "inline-block" }}>
                  <p style={{ color: "#f87171", fontSize: 12 }}>⚠ Subjects must be set by your admin — you cannot view or start any exams until then.</p>
                </div>
                <div style={{ marginTop: 12 }}>
                  <button className="btn-ghost" onClick={() => setTab("profile")} style={{ padding: "9px 20px", fontSize: 12 }}>
                    View My Profile →
                  </button>
                </div>
              </div>
            ) : pending.length === 0 && done.length === 0 ? (
              <div className="card" style={{ padding: 48, textAlign: "center" }}>
                <div style={{ fontSize: 52, marginBottom: 16 }}>🎓</div>
                <h3 style={{ fontSize: 18, fontWeight: 700, marginBottom: 8, color: "#f1f5f9" }}>No Exams Available Right Now</h3>
                <p style={{ color: "#475569", fontSize: 14, lineHeight: 1.7 }}>
                  There are no upcoming exams for<br />
                  <strong style={{ color: "#93c5fd" }}>{user.grade} · {user.syllabus}</strong> at the moment.<br />
                  Your professor will schedule exams soon — check back later!
                </p>
                <div style={{ marginTop: 24, padding: "14px 20px", background: "#0a1628", borderRadius: 12, border: "1px dashed #1e3a5f", display: "inline-block" }}>
                  <p style={{ color: "#334155", fontSize: 12 }}>💡 New exams will appear here once published by your professor.</p>
                </div>
              </div>
            ) : (
              <>
                {pending.length > 0 && (
                  <>
                    <h3 style={{ fontWeight: 700, fontSize: 15, marginBottom: 14, color: "#f1f5f9" }}>🔔 Pending Exams ({pending.length})</h3>
                    <div style={{ display: "grid", gap: 12, marginBottom: 24 }}>
                      {pending.map(e => {
                        const dl = daysLeft(e.deadline), urgent = dl <= 2;
                        return (
                          <div key={e.id} className="card" style={{ padding: 20, borderColor: urgent ? "#7c2d12" : "#1a2744", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
                            <div style={{ flex: 1, minWidth: 0 }}>
                              <div style={{ display: "flex", gap: 6, marginBottom: 6, flexWrap: "wrap" }}>
                                <GradeTag grade={e.grade} /><SyllabusTag syllabus={e.syllabus} />
                                <span className="tag" style={{ background: "#1a1f2e", color: "#c4b5fd", border: "1px solid #4c1d95" }}>{e.subject}</span>
                              </div>
                              <h4 style={{ fontWeight: 700, fontSize: 15, color: "#f1f5f9", marginBottom: 4 }}>{e.title}</h4>
                              <p style={{ color: urgent ? "#fca5a5" : "#475569", fontSize: 12 }}>
                                {urgent ? "⚠ " : "📅 "}Deadline: {e.deadline} · {urgent ? <strong>{dl} day{dl !== 1 ? "s" : ""} left!</strong> : `${dl} days left`} · {e.durationMins} min
                              </p>
                            </div>
                            <button className="btn-primary" onClick={() => onStartExam(e)} style={{ padding: "10px 20px", fontSize: 13, whiteSpace: "nowrap" }}>
                              Start Exam →
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
                {done.length > 0 && (
                  <>
                    <h3 style={{ fontWeight: 700, fontSize: 15, marginBottom: 14, color: "#64748b" }}>✅ Already Submitted</h3>
                    <div style={{ display: "grid", gap: 10 }}>
                      {done.map(e => {
                        const r = myResults.find(r => r.examId === e.id);
                        return (
                          <div key={e.id} className="card" style={{ padding: 16, display: "flex", justifyContent: "space-between", alignItems: "center", opacity: .65 }}>
                            <div>
                              <p style={{ fontWeight: 600, fontSize: 14, color: "#94a3b8" }}>{e.title}</p>
                              <p style={{ color: "#334155", fontSize: 12 }}>Submitted · Deadline: {e.deadline}</p>
                            </div>
                            {r && <span style={{ fontWeight: 800, fontSize: 16, color: "#22c55e" }}>{r.score}/{r.total}</span>}
                          </div>
                        );
                      })}
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        )}

        {/* COMPLETED */}
        {tab === "done" && (
          <div style={{ animation: "fadeUp .3s ease" }}>
            <h3 style={{ fontWeight: 700, fontSize: 15, marginBottom: 16, color: "#f1f5f9" }}>Your Results</h3>
            {myResults.length === 0 ? (
              <div className="card" style={{ padding: 40, textAlign: "center" }}>
                <p style={{ fontSize: 36, marginBottom: 12 }}>📭</p>
                <p style={{ color: "#475569" }}>You haven't completed any exams yet.</p>
              </div>
            ) : (
              <div style={{ display: "grid", gap: 12 }}>
                {myResults.map((r, i) => {
                  const pct  = Math.round(Number(r.score) / Number(r.total) * 100);
                  const g    = pct >= 90 ? "A" : pct >= 70 ? "B" : pct >= 50 ? "C" : "F";
                  const gc   = { A: "#22c55e", B: "#60a5fa", C: "#f59e0b", F: "#ef4444" }[g];
                  const auto = r.submittedBy && r.submittedBy !== "student";
                  return (
                    <div key={i} className="card" style={{ padding: 20, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16 }}>
                      <div>
                        <p style={{ fontWeight: 700, fontSize: 14, color: "#f1f5f9" }}>{r.examTitle || "Exam"}</p>
                        <p style={{ color: "#475569", fontSize: 12 }}>
                          📅 {r.date} · {auto ? <span style={{ color: "#fca5a5" }}>⚠ Auto-submitted</span> : "Submitted by you"}
                        </p>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                        <div style={{ textAlign: "center" }}>
                          <p style={{ fontWeight: 800, fontSize: 20, color: gc }}>{r.score}<span style={{ color: "#334155", fontSize: 13 }}>/{r.total}</span></p>
                          <p style={{ color: "#334155", fontSize: 10 }}>marks</p>
                        </div>
                        <div style={{ background: gc + "22", border: `2px solid ${gc}44`, borderRadius: 9, padding: "5px 12px", textAlign: "center" }}>
                          <p style={{ color: gc, fontWeight: 800, fontSize: 17 }}>{g}</p>
                          <p style={{ color: gc + "99", fontSize: 9 }}>{pct}%</p>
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
        {tab === "past" && (
          <div style={{ animation: "fadeUp .3s ease" }}>
            <h3 style={{ fontWeight: 700, fontSize: 15, marginBottom: 16, color: "#f1f5f9" }}>Past Exams Archive</h3>
            {past.length === 0 ? (
              <div className="card" style={{ padding: 40, textAlign: "center" }}>
                <p style={{ fontSize: 36, marginBottom: 12 }}>📁</p>
                <p style={{ color: "#475569" }}>No past exams yet.</p>
              </div>
            ) : (
              <div style={{ display: "grid", gap: 10 }}>
                {past.map(e => {
                  const r = myResults.find(r => r.examId === e.id);
                  return (
                    <div key={e.id} className="card" style={{ padding: 18, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, opacity: .75 }}>
                      <div>
                        <div style={{ display: "flex", gap: 5, marginBottom: 5 }}><GradeTag grade={e.grade} /><SyllabusTag syllabus={e.syllabus} /></div>
                        <p style={{ fontWeight: 600, fontSize: 14, color: "#94a3b8" }}>{e.title}</p>
                        <p style={{ color: "#334155", fontSize: 11 }}>Deadline was: {e.deadline}</p>
                      </div>
                      {r ? <span style={{ fontWeight: 700, fontSize: 14, color: "#22c55e" }}>✅ {r.score}/{r.total}</span>
                         : <span style={{ fontSize: 12, color: "#ef4444" }}>Not attempted</span>}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
        {/* PROFILE */}
        {tab === "profile" && (
          <div style={{ animation: "fadeUp .3s ease", maxWidth: 540 }}>
            <div className="card" style={{ padding: 26, marginBottom: 16 }}>
              <h3 style={{ fontWeight: 700, fontSize: 15, marginBottom: 4, color: "#f1f5f9" }}>👤 My Profile</h3>
              <p style={{ color: "#475569", fontSize: 12, marginBottom: 20 }}>Your account details set by your professor.</p>
              <div style={{ display: "grid", gap: 10 }}>
                {[["Full Name", user.name], ["Username", "@" + user.username], ["Grade", user.grade], ["Syllabus", user.syllabus]].map(([l, v]) => (
                  <div key={l} style={{ display: "flex", justifyContent: "space-between", padding: "9px 13px", background: "#111827", borderRadius: 9, border: "1px solid #1e3a5f" }}>
                    <span style={{ color: "#475569", fontSize: 12 }}>{l}</span>
                    <span style={{ color: "#e2e8f0", fontSize: 12, fontWeight: 600 }}>{v}</span>
                  </div>
                ))}
              </div>
            </div>

            <div className="card" style={{ padding: 26 }}>
              <h3 style={{ fontWeight: 700, fontSize: 15, marginBottom: 4, color: "#f1f5f9" }}>📚 My Subjects</h3>
              <p style={{ color: "#475569", fontSize: 12, marginBottom: 16 }}>
                Choose the subjects you're studying. You will only see exams once at least one subject is selected. Your admin may have already set these for you.
              </p>
              <SubjectPicker selected={mySubjects} onChange={setMySubjects} grade={user.grade} allSubjects={allSubjects} />
              <div style={{ marginTop: 18, display: "flex", alignItems: "center", gap: 12 }}>
                <button className="btn-primary" onClick={saveSubjects} disabled={savingSubj} style={{ padding: "10px 22px", fontSize: 13 }}>
                  {savingSubj ? "Saving…" : "Save Subjects"}
                </button>
                {savedSubj && <span style={{ color: "#4ade80", fontSize: 12, fontWeight: 600 }}>✓ Saved!</span>}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
// ─────────────────────────────────────────────────────────────
function AlreadyAttempted({ name, examTitle, onBack }) {
  return (
    <div style={{ minHeight: "100vh", background: "#060a12", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <GS />
      <div className="card" style={{ maxWidth: 400, width: "100%", padding: 40, textAlign: "center", animation: "fadeUp .5s ease" }}>
        <div style={{ fontSize: 52, marginBottom: 14 }}>🔒</div>
        <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 8, color: "#f1f5f9" }}>Already Submitted</h2>
        <p style={{ color: "#475569", fontSize: 13, lineHeight: 1.7, marginBottom: 24 }}>
          Hi <strong style={{ color: "#93c5fd" }}>{name}</strong>, you've already completed<br />
          <strong style={{ color: "#e2e8f0" }}>{examTitle}</strong>.<br />
          Only one attempt is allowed per exam.
        </p>
        <button className="btn-ghost" onClick={onBack} style={{ width: "100%", padding: "11px" }}>← Back to Dashboard</button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// EXAM SCREEN
// ─────────────────────────────────────────────────────────────
function ExamScreen({ user, exam, questions, onSubmit }) {
  const totalSecs = (Number(exam.durationMins) || 30) * 60;

  const [currentQ,   setCurrentQ]   = useState(0);
  const [answers,    setAnswers]     = useState({});
  const [perQTimer,  setPerQTimer]   = useState(TIME_PER_QUESTION);
  const [globalT,    setGlobalT]     = useState(totalSecs);
  const [phase,      setPhase]       = useState("exam");
  const [flagged,    setFlagged]     = useState(new Set());
  const [submitting, setSubmitting]  = useState(false);
  const [tabCount,   setTabCount]    = useState(0);
  const [showWarn,   setShowWarn]    = useState(false);
  const [autoReason, setAutoReason]  = useState(null);

  const perQRef    = useRef(null);
  const globalRef  = useRef(null);
  const submitRef  = useRef(null);
  const ansRef     = useRef(answers);

  useEffect(() => { ansRef.current = answers; }, [answers]);

  const q = questions[currentQ];

  const doSubmit = useCallback(async (ans, reason) => {
    clearInterval(perQRef.current);
    clearInterval(globalRef.current);
    setSubmitting(true);
    const score = calcScore(questions, ans);
    const total = questions.reduce((s, q) => s + Number(q.marks), 0);
    const res = {
      type:        "result",
      username:    user.username,
      name:        user.name,
      examId:      exam.id,
      examTitle:   exam.title,
      grade:       user.grade,
      syllabus:    user.syllabus,
      score:       String(score),
      total:       String(total),
      answers:     ans,                                       // object — kept for local ResultScreen display
      date:        new Date().toISOString().split("T")[0],
      submittedBy: reason || "student",
    };
    await apiPost({
      type:        "result",
      username:    user.username,
      name:        user.name,
      examId:      exam.id,
      examTitle:   exam.title,
      grade:       user.grade,
      syllabus:    user.syllabus,
      score:       String(score),
      total:       String(total),
      date:        new Date().toISOString().split("T")[0],
      submittedBy: reason || "student",
    });
    onSubmit(res);
  }, [questions, user, exam, onSubmit]);

  submitRef.current = doSubmit;

  // Tab detection
  useEffect(() => {
    const h = () => {
      if (document.hidden) {
        setTabCount(p => {
          const n = p + 1;
          setShowWarn(true);
          setTimeout(() => setShowWarn(false), 4000);
          if (n >= MAX_TAB_SWITCHES) {
            setAutoReason("tabswitch");
            setTimeout(() => submitRef.current(ansRef.current, "tabswitch"), 1500);
          }
          return n;
        });
      }
    };
    document.addEventListener("visibilitychange", h);
    return () => document.removeEventListener("visibilitychange", h);
  }, []);

  // Block right-click and copy
  useEffect(() => {
    const b = e => e.preventDefault();
    document.addEventListener("contextmenu", b);
    document.addEventListener("copy", b);
    document.addEventListener("cut", b);
    return () => {
      document.removeEventListener("contextmenu", b);
      document.removeEventListener("copy", b);
      document.removeEventListener("cut", b);
    };
  }, []);

  const goNext = useCallback(() => {
    if (currentQ < questions.length - 1) { setCurrentQ(c => c + 1); setPerQTimer(TIME_PER_QUESTION); }
    else setPhase("review");
  }, [currentQ, questions.length]);

  // Per-question timer
  useEffect(() => {
    if (phase !== "exam") return;
    clearInterval(perQRef.current);
    perQRef.current = setInterval(() => {
      setPerQTimer(t => { if (t <= 1) { clearInterval(perQRef.current); goNext(); return TIME_PER_QUESTION; } return t - 1; });
    }, 1000);
    return () => clearInterval(perQRef.current);
  }, [currentQ, phase, goNext]);

  // Global timer
  useEffect(() => {
    globalRef.current = setInterval(() => {
      setGlobalT(t => {
        if (t <= 1) {
          clearInterval(globalRef.current);
          setAutoReason("timeout");
          setTimeout(() => submitRef.current(ansRef.current, "timeout"), 500);
          return 0;
        }
        return t - 1;
      });
    }, 1000);
    return () => clearInterval(globalRef.current);
  }, []);

  // Auto-submit overlay
  if (autoReason) return (
    <div style={{ minHeight: "100vh", background: "#060a12", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <GS />
      <div className="card" style={{ maxWidth: 380, width: "100%", padding: 40, textAlign: "center", borderColor: autoReason === "tabswitch" ? "#7f1d1d" : "#1e3a5f" }}>
        <div style={{ fontSize: 52, marginBottom: 12 }}>{autoReason === "tabswitch" ? "🚨" : "⏰"}</div>
        <h2 style={{ fontSize: 19, fontWeight: 800, marginBottom: 8, color: "#f1f5f9" }}>{autoReason === "tabswitch" ? "Auto-Submitted" : "Time's Up!"}</h2>
        <p style={{ color: "#475569", fontSize: 13, lineHeight: 1.6 }}>
          {autoReason === "tabswitch" ? `Tab switched ${MAX_TAB_SWITCHES} times. Exam auto-submitted.` : "Time limit reached. Answers submitted."}
        </p>
        <div style={{ marginTop: 20 }}><Spinner size={28} /></div>
        <p style={{ color: "#334155", fontSize: 11, marginTop: 10 }}>Saving results…</p>
      </div>
    </div>
  );

  // No questions guard
  if (questions.length === 0) return (
    <div style={{ minHeight: "100vh", background: "#060a12", display: "flex", alignItems: "center", justifyContent: "center", padding: 24 }}>
      <GS />
      <div className="card" style={{ maxWidth: 400, width: "100%", padding: 40, textAlign: "center" }}>
        <div style={{ fontSize: 48, marginBottom: 12 }}>📭</div>
        <h2 style={{ fontSize: 18, fontWeight: 700, marginBottom: 8, color: "#f1f5f9" }}>No Questions Available</h2>
        <p style={{ color: "#475569", fontSize: 13, lineHeight: 1.6 }}>
          There are no questions added yet for<br />
          <strong style={{ color: "#93c5fd" }}>{exam.grade} · {exam.syllabus} · {exam.subject}</strong>.<br />
          Please contact your professor.
        </p>
      </div>
    </div>
  );

  // Review screen
  if (phase === "review") return (
    <div style={{ minHeight: "100vh", background: "#060a12", padding: 24, color: "#e2e8f0" }}>
      <GS />
      {showWarn && <TabWarning count={tabCount} max={MAX_TAB_SWITCHES} />}
      <div style={{ maxWidth: 680, margin: "0 auto" }}>
        <div className="card" style={{ padding: 28, marginBottom: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20, padding: "10px 14px", background: "#060a12", borderRadius: 10, border: "1px solid #1a2744" }}>
            <span style={{ color: "#475569", fontSize: 12 }}>⏱ Time remaining</span>
            <GlobalTimerBar sLeft={globalT} total={totalSecs} />
          </div>
          <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 6 }}>📋 Review Answers</h2>
          <p style={{ color: "#475569", marginBottom: 20, fontSize: 13 }}>Check before submitting.</p>
          <div style={{ display: "grid", gap: 8 }}>
            {questions.map((q, i) => (
              <div key={q.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "10px 14px", background: answers[q.id] ? "#0a1a2e" : "#150a0a", border: `1px solid ${answers[q.id] ? "#1e3a5f" : "#450a0a"}`, borderRadius: 9 }}>
                <div>
                  <span style={{ color: "#334155", fontSize: 11 }}>Q{i + 1} · {q.type === "mcq" ? "MCQ" : "Short"} · {q.marks}m</span>
                  <p style={{ fontSize: 12, color: "#94a3b8", marginTop: 2 }}>{q.question.length > 55 ? q.question.slice(0, 55) + "…" : q.question}</p>
                </div>
                <div style={{ textAlign: "right", minWidth: 90 }}>
                  {answers[q.id]
                    ? <span style={{ color: "#4ade80", fontSize: 12, fontWeight: 600 }}>{answers[q.id]}</span>
                    : <span style={{ color: "#ef4444", fontSize: 11 }}>Not answered</span>}
                </div>
              </div>
            ))}
          </div>
        </div>
        {tabCount > 0 && (
          <div style={{ background: "#431407", border: "1px solid #7c2d12", borderRadius: 10, padding: "10px 14px", marginBottom: 14, fontSize: 12, color: "#fdba74" }}>
            ⚠ {tabCount} tab switch{tabCount > 1 ? "es" : ""} recorded.
          </div>
        )}
        <div style={{ display: "flex", gap: 12 }}>
          <button className="btn-ghost" onClick={() => { setPhase("exam"); setCurrentQ(0); setPerQTimer(TIME_PER_QUESTION); }} style={{ flex: 1, padding: 13 }}>← Back</button>
          <button className="btn-primary" onClick={() => doSubmit(answers, "student")} disabled={submitting} style={{ flex: 2, padding: 13, fontSize: 14 }}>
            {submitting ? "Submitting…" : "Submit Exam ✓"}
          </button>
        </div>
      </div>
    </div>
  );

  // Exam question view
  return (
    <div style={{ minHeight: "100vh", background: "#060a12", color: "#e2e8f0" }}>
      <GS />
      {showWarn && <TabWarning count={tabCount} max={MAX_TAB_SWITCHES} />}

      {/* Header */}
      <div style={{ background: "#0d1421", borderBottom: "1px solid #1a2744", padding: "9px 18px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <div style={{ minWidth: 0 }}>
          <span style={{ color: "#334155", fontSize: 11 }}>{user.name} · </span>
          <span style={{ color: "#60a5fa", fontSize: 11, fontWeight: 600 }}>{exam.title}</span>
          {tabCount > 0 && <span style={{ marginLeft: 8, background: "#7c2d12", color: "#fca5a5", fontSize: 10, fontWeight: 700, padding: "1px 5px", borderRadius: 4 }}>⚠ {tabCount}</span>}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, flexShrink: 0 }}>
          <GlobalTimerBar sLeft={globalT} total={totalSecs} />
          <div style={{ display: "flex", gap: 3, flexWrap: "wrap", maxWidth: 150 }}>
            {questions.map((_, i) => (
              <div key={i} style={{ width: 7, height: 7, borderRadius: 1.5, flexShrink: 0, background: i < currentQ ? "#2563eb" : i === currentQ ? "#60a5fa" : "#1a2744" }} />
            ))}
          </div>
          <span style={{ color: "#334155", fontSize: 11, whiteSpace: "nowrap" }}>{currentQ + 1}/{questions.length}</span>
          <CircleTimer seconds={perQTimer} total={TIME_PER_QUESTION} />
        </div>
      </div>

      {/* Question card */}
      <div style={{ maxWidth: 660, margin: "28px auto", padding: "0 18px" }}>
        <div key={currentQ} className="card" style={{ padding: 26, animation: "slideIn .25s ease" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
            <span style={{ background: "#1a2744", color: "#93c5fd", padding: "3px 11px", borderRadius: 20, fontSize: 11, fontWeight: 700 }}>
              {q.type === "mcq" ? "🔘 MCQ" : "✏️ Short"} · {q.marks} mark{Number(q.marks) > 1 ? "s" : ""}
            </span>
            <button onClick={() => setFlagged(f => { const n = new Set(f); n.has(q.id) ? n.delete(q.id) : n.add(q.id); return n; })}
              style={{ background: flagged.has(q.id) ? "#7c2d12" : "#111827", border: `1px solid ${flagged.has(q.id) ? "#dc2626" : "#1e3a5f"}`, borderRadius: 7, padding: "3px 9px", color: flagged.has(q.id) ? "#fbbf24" : "#475569", cursor: "pointer", fontSize: 11 }}>
              {flagged.has(q.id) ? "🚩 Flagged" : "⚑ Flag"}
            </button>
          </div>

          <h2 style={{ fontSize: 18, fontWeight: 700, lineHeight: 1.55, marginBottom: 22, color: "#f1f5f9" }}>{q.question}</h2>

          {q.type === "mcq" ? (
            <div style={{ display: "grid", gap: 9 }}>
              {q.options.map((opt, i) => {
                const sel = answers[q.id] === opt;
                return (
                  <button key={i} onClick={() => setAnswers(a => ({ ...a, [q.id]: opt }))}
                    style={{ width: "100%", padding: "12px 15px", background: sel ? "linear-gradient(135deg,#1e3a8a,#4c1d95)" : "#111827", border: `2px solid ${sel ? "#3b82f6" : "#1e3a5f"}`, borderRadius: 11, color: sel ? "#fff" : "#94a3b8", textAlign: "left", cursor: "pointer", fontWeight: sel ? 700 : 400, transition: "all .15s", fontSize: 13, display: "flex", alignItems: "center", gap: 11 }}>
                    <span style={{ width: 22, height: 22, borderRadius: "50%", border: `2px solid ${sel ? "#60a5fa" : "#334155"}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 10, flexShrink: 0, background: sel ? "#2563eb" : "transparent", color: sel ? "#fff" : "#475569", fontWeight: 700 }}>
                      {String.fromCharCode(65 + i)}
                    </span>
                    {opt}
                  </button>
                );
              })}
            </div>
          ) : (
            <textarea value={answers[q.id] || ""} onChange={e => setAnswers(a => ({ ...a, [q.id]: e.target.value }))}
              placeholder="Type your answer here…" rows={3}
              style={{ width: "100%", padding: 13, background: "#111827", border: "2px solid #1e3a5f", borderRadius: 11, color: "#e2e8f0", fontSize: 14, resize: "vertical", fontFamily: "inherit" }}
              onFocus={e => e.target.style.borderColor = "#2563eb"}
              onBlur={e => e.target.style.borderColor = "#1e3a5f"} />
          )}

          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 20 }}>
            <button className="btn-ghost" onClick={() => { if (currentQ > 0) { setCurrentQ(c => c - 1); setPerQTimer(TIME_PER_QUESTION); } }}
              disabled={currentQ === 0} style={{ padding: "10px 16px", fontSize: 13, opacity: currentQ === 0 ? .3 : 1 }}>← Prev</button>
            <button className="btn-primary" onClick={goNext} style={{ padding: "10px 20px", fontSize: 13 }}>
              {currentQ < questions.length - 1 ? "Next →" : "Review →"}
            </button>
          </div>
        </div>

        {/* Navigator */}
        <div className="card" style={{ marginTop: 14, padding: 13 }}>
          <p style={{ color: "#334155", fontSize: 10, fontWeight: 600, marginBottom: 7, textTransform: "uppercase" }}>Quick Nav</p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
            {questions.map((qq, i) => (
              <button key={i} onClick={() => { setCurrentQ(i); setPerQTimer(TIME_PER_QUESTION); }}
                style={{ width: 28, height: 28, borderRadius: 6, border: `2px solid ${i === currentQ ? "#2563eb" : answers[qq.id] ? "#14532d" : "#1a2744"}`, background: i === currentQ ? "#2563eb" : answers[qq.id] ? "#052e16" : "#111827", color: i === currentQ ? "#fff" : answers[qq.id] ? "#4ade80" : "#475569", fontWeight: 700, fontSize: 11, cursor: "pointer", position: "relative" }}>
                {i + 1}
                {flagged.has(qq.id) && <span style={{ position: "absolute", top: -3, right: -3, width: 6, height: 6, background: "#f59e0b", borderRadius: "50%" }} />}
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
  const pct   = result.total > 0 ? result.score / result.total : 0;
  const grade = pct >= 0.9 ? "A" : pct >= 0.7 ? "B" : pct >= 0.5 ? "C" : "F";
  const gc    = { A: "#22c55e", B: "#60a5fa", C: "#f59e0b", F: "#ef4444" }[grade];
  const auto  = result.submittedBy && result.submittedBy !== "student";

  return (
    <div style={{ minHeight: "100vh", background: "#060a12", padding: 24, color: "#e2e8f0" }}>
      <GS />
      <div style={{ maxWidth: 660, margin: "0 auto" }}>
        {auto && (
          <div style={{ background: "#431407", border: "1px solid #7c2d12", borderRadius: 10, padding: "10px 14px", marginBottom: 14, fontSize: 12, color: "#fdba74" }}>
            ⚠ Auto-submitted: {result.submittedBy === "tabswitch" ? "tab switching detected" : "time ran out"}.
          </div>
        )}
        <div className="card" style={{ padding: 30, textAlign: "center", marginBottom: 16, animation: "fadeUp .5s ease" }}>
          <div style={{ fontSize: 44, marginBottom: 10 }}>🎓</div>
          <h1 style={{ fontSize: 22, fontWeight: 800, marginBottom: 3, color: "#f1f5f9" }}>Exam Complete!</h1>
          <p style={{ color: "#334155", marginBottom: 22, fontSize: 13 }}>{result.examTitle}</p>
          <DonutChart score={result.score} total={result.total} />
          <div style={{ marginTop: 18, display: "inline-block", background: gc + "22", border: `2px solid ${gc}44`, borderRadius: 10, padding: "6px 20px" }}>
            <span style={{ color: gc, fontSize: 18, fontWeight: 800 }}>Grade: {grade}</span>
          </div>
          <p style={{ color: "#334155", marginTop: 10, fontSize: 13 }}>{result.score} / {result.total} marks</p>
        </div>

        <div className="card" style={{ padding: 22, marginBottom: 14 }}>
          <h3 style={{ fontWeight: 700, marginBottom: 14, fontSize: 14 }}>Answer Review</h3>
          <div style={{ display: "grid", gap: 7 }}>
            {questions.map((q, i) => {
              const ua = result.answers[q.id] || "";
              const ok = q.type === "mcq" ? ua === q.answer : gradeShortAnswer(ua, q.answer);
              return (
                <div key={q.id} style={{ padding: "10px 13px", background: ok ? "#052e16" : "#450a0a", border: `1px solid ${ok ? "#14532d" : "#7f1d1d"}`, borderRadius: 9 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", gap: 10 }}>
                    <div style={{ flex: 1 }}>
                      <span style={{ color: "#334155", fontSize: 10 }}>Q{i + 1}</span>
                      <p style={{ fontSize: 12, color: "#94a3b8", marginTop: 1 }}>{q.question}</p>
                      <p style={{ fontSize: 11, color: "#64748b", marginTop: 3 }}>Your: <span style={{ color: ok ? "#4ade80" : "#f87171", fontWeight: 600 }}>{ua || "—"}</span></p>
                      {!ok && <p style={{ fontSize: 11, color: "#86efac", marginTop: 2 }}>Correct: <span style={{ fontWeight: 600 }}>{q.answer}</span></p>}
                    </div>
                    <span style={{ fontSize: 16 }}>{ok ? "✅" : "❌"}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
        <button className="btn-ghost" onClick={onBack} style={{ width: "100%", padding: 13 }}>← Back to Dashboard</button>
      </div>
    </div>
  );
}

// ─────────────────────────────────────────────────────────────
// ADMIN PANEL
// ─────────────────────────────────────────────────────────────
function AdminPanel({ onLogout, onNewStudent, initQuestions, initUsers, initExams, initResults, initSubjects }) {
  const [tab,       setTab]       = useState("overview");
  const [questions, setQuestions] = useState(initQuestions);
  const [students,  setStudents]  = useState(initUsers.filter(u => u.role === "student"));
  const [exams,     setExams]     = useState(initExams);
  const [results,   setResults]   = useState(initResults);

  const [subjects,  setSubjects]  = useState(initSubjects);
  const [filterGrade,    setFilterGrade]    = useState("");
  const [filterSyllabus, setFilterSyllabus] = useState("");
  const [filterSubjGrade, setFilterSubjGrade] = useState("");

  // New subject form
  const [newSubjName,  setNewSubjName]  = useState("");
  const [newSubjGrade, setNewSubjGrade] = useState("Both");
  const [subjMsg,      setSubjMsg]      = useState("");

  // New student form
  const [ns, setNs] = useState({ name: "", grade: "O/L", syllabus: "Local", subjects: [] });
  const [newCreds,  setNewCreds]  = useState(null);
  const [editStudent, setEditStudent] = useState(null);   // student object being edited
  const [editForm,    setEditForm]    = useState({});     // live edits
  const [editSaving,  setEditSaving]  = useState(false);
  const [editMsg,     setEditMsg]     = useState("");

  // New question form
  const [nq, setNq] = useState({ type: "mcq", grade: "O/L", syllabus: "Local", subject: "Mathematics", question: "", options: ["", "", "", ""], answer: "", marks: 2 });

  // New exam form
  const [ne, setNe] = useState({ title: "", grade: "O/L", syllabus: "Local", subject: "Mathematics", deadline: "", durationMins: 30 });

  // Connection test
  const [connStatus, setConnStatus] = useState(null); // null | "testing" | "ok" | "fail"

  const [examSaving, setExamSaving] = useState(false);
  const [examSaved,  setExamSaved]  = useState(false);

  // Exam edit
  const [editExam,    setEditExam]    = useState(null);
  const [editExamForm,setEditExamForm]= useState({});
  const [editExamSaving, setEditExamSaving] = useState(false);
  const [editExamMsg, setEditExamMsg] = useState("");

  const avg      = results.length ? Math.round(results.reduce((s, r) => s + Number(r.score) / Number(r.total) * 100, 0) / results.length) : 0;
  const passed   = results.filter(r => Number(r.score) / Number(r.total) >= 0.5).length;
  const autoSubs = results.filter(r => r.submittedBy && r.submittedBy !== "student").length;

  const filteredQ = questions.filter(q => (!filterGrade || q.grade === filterGrade) && (!filterSyllabus || q.syllabus === filterSyllabus));
  const filteredR = results.filter(r => (!filterGrade || r.grade === filterGrade) && (!filterSyllabus || r.syllabus === filterSyllabus));

  const openEdit = (u) => {
    setEditStudent(u);
    setEditForm({ name: u.name, grade: u.grade, syllabus: u.syllabus, subjects: u.subjects || [] });
    setEditMsg("");
  };

  const cancelEdit = () => { setEditStudent(null); setEditForm({}); setEditMsg(""); };

  // ── Exam edit helpers ──
  const openEditExam = (exam) => {
    setEditExam(exam);
    setEditExamForm({
      title:       exam.title,
      grade:       exam.grade,
      syllabus:    exam.syllabus,
      subject:     exam.subject,
      deadline:    exam.deadline,
      durationMins:Number(exam.durationMins) || 30,
      status:      exam.status || "active",
    });
    setEditExamMsg("");
  };
  const cancelEditExam = () => { setEditExam(null); setEditExamForm({}); setEditExamMsg(""); };
  const saveEditExam = async () => {
    if (!editExamForm.title.trim() || !editExamForm.deadline) return;
    setEditExamSaving(true);
    const updated = { ...editExam, ...editExamForm };
    setExams(es => es.map(e => e.id === editExam.id ? updated : e));
    await apiPost({
      type:        "updateExam",
      id:          editExam.id,
      title:       editExamForm.title.trim(),
      grade:       editExamForm.grade,
      syllabus:    editExamForm.syllabus,
      subject:     editExamForm.subject || "",
      deadline:    editExamForm.deadline,
      durationMins:String(editExamForm.durationMins),
      status:      editExamForm.status,
    });
    setEditExamSaving(false);
    setEditExamMsg("✓ Saved!");
    setTimeout(() => { setEditExamMsg(""); cancelEditExam(); }, 1200);
  };
  const testConnection = async () => {
    setConnStatus("testing");
    try {
      const res = await fetch(`${APPS_SCRIPT_URL}?type=users`);
      const data = await res.json();
      setConnStatus(Array.isArray(data.data) ? "ok" : "fail");
    } catch {
      setConnStatus("fail");
    }
  };

  const deleteExam = async (exam) => {
    if (!window.confirm(`Delete "${exam.title}"? This cannot be undone.`)) return;
    setExams(es => es.filter(e => e.id !== exam.id));
    await apiPost({ type: "deleteExam", id: exam.id });
  };

  const saveEdit = async () => {
    if (!editForm.name.trim()) return;
    setEditSaving(true);
    const updated = { ...editStudent, ...editForm };
    // Update local state
    setStudents(ss => ss.map(s => s.username === editStudent.username ? updated : s));
    if (typeof onNewStudent === "function") onNewStudent(updated); // sync to root allUsers
    // Persist to sheet
    await apiPost({
      type:     "updateStudent",
      username: editStudent.username,
      name:     editForm.name.trim(),
      grade:    editForm.grade,
      syllabus: editForm.syllabus,
      subjects: editForm.subjects,   // array — Code.gs joins with comma
    });
    setEditSaving(false);
    setEditMsg("✓ Saved!");
    setTimeout(() => { setEditMsg(""); cancelEdit(); }, 1200);
  };

  const createStudent = async () => {
    if (!ns.name.trim()) return;
    const username      = genUsername(ns.name);
    const password      = genPassword();
    const subjectsStr   = ns.subjects.join(",");
    const student       = {
      username, password,
      name:     ns.name.trim(),
      role:     "student",
      grade:    ns.grade,
      syllabus: ns.syllabus,
      subjects: ns.subjects,       // array for local state
    };
    // Add to local state immediately so login works right away
    setStudents(u => [...u, student]);
    // Also push to the root allUsers so login check works without reload
    if (typeof onNewStudent === "function") onNewStudent(student);
    setNewCreds({ username, password, name: ns.name.trim(), grade: ns.grade, syllabus: ns.syllabus, subjects: ns.subjects });
    setNs({ name: "", grade: "O/L", syllabus: "Local", subjects: [] });
    // Save to Google Sheets
    await apiPost({
      type:     "newUser",
      username: username,
      password: password,
      name:     student.name,
      role:     "student",
      grade:    ns.grade,
      syllabus: ns.syllabus,
      subjects: ns.subjects,   // array — Code.gs joins with comma
    });
  };

  const createExam = async () => {
    if (!ne.title.trim() || !ne.deadline) return;
    // Capture ALL values NOW before any state reset
    const title       = ne.title.trim();
    const grade       = ne.grade;
    const syllabus    = ne.syllabus;
    const subject     = ne.subject || "";
    const deadline    = ne.deadline;
    const durationMins = String(ne.durationMins || 30);
    const id          = "exam_" + Date.now();
    const createdAt   = new Date().toISOString().split("T")[0];

    // Update UI
    setExams(e => [...e, { title, grade, syllabus, subject, deadline, durationMins: ne.durationMins || 30, id, status: "active", createdAt }]);
    setNe({ title: "", grade: "O/L", syllabus: "Local", subject: "", deadline: "", durationMins: 30 });
    setExamSaving(true);
    setExamSaved(false);

    // Save to sheet
    await apiPost({ type: "newExam", id, title, grade, syllabus, subject, deadline, durationMins, status: "active", createdAt });

    setExamSaving(false);
    setExamSaved(true);
    setTimeout(() => setExamSaved(false), 3000);
  };

  const addSubject = () => {
    const name = newSubjName.trim();
    if (!name) return;
    if (subjects.find(s => s.name.toLowerCase() === name.toLowerCase() && (s.grade === newSubjGrade || s.grade === "Both" || newSubjGrade === "Both"))) {
      setSubjMsg("Subject already exists for this grade."); return;
    }
    const entry = { id: "subj_" + Date.now(), name, grade: newSubjGrade };
    setSubjects(ss => [...ss, entry]);
    setNewSubjName("");
    setSubjMsg("✓ Subject added!");
    setTimeout(() => setSubjMsg(""), 2000);
    apiPost({ type: "newSubject", ...entry });
  };

  const removeSubject = (id) => {
    setSubjects(ss => ss.filter(s => s.id !== id));
    apiPost({ type: "deleteSubject", id });
  };

  const addQuestion = () => {
    if (!nq.question.trim() || !nq.answer.trim()) return;
    const entry = { ...nq, id: Date.now(), options: nq.type === "mcq" ? [...nq.options] : [] };
    setQuestions(qs => [...qs, entry]);
    setNq(q => ({ ...q, question: "", options: ["", "", "", ""], answer: "" }));
    apiPost({
      type:     "newQuestion",
      qtype:    entry.type,
      grade:    entry.grade,
      syllabus: entry.syllabus,
      subject:  entry.subject,
      question: entry.question,
      option_a: entry.options[0] || "",
      option_b: entry.options[1] || "",
      option_c: entry.options[2] || "",
      option_d: entry.options[3] || "",
      answer:   entry.answer,
      marks:    entry.marks,
    });
  };

  const TABS = [["overview", "📊 Overview"], ["students", "👥 Students"], ["exams", "📋 Exams"], ["questions", "❓ Questions"], ["subjects", "📚 Subjects"]];

  return (
    <div style={{ minHeight: "100vh", background: "#060a12", color: "#e2e8f0" }}>
      <GS />
      {/* Header */}
      <div style={{ background: "#0d1421", borderBottom: "1px solid #1a2744", padding: "12px 24px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ width: 34, height: 34, background: "linear-gradient(135deg,#1d4ed8,#7c3aed)", borderRadius: 9, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16 }}>📚</div>
          <div>
            <p style={{ fontWeight: 800, fontSize: 15, color: "#f1f5f9" }}>ExamHub Admin</p>
            <p style={{ color: "#334155", fontSize: 10 }}>Professor Dashboard</p>
          </div>
        </div>
        <button className="btn-ghost" onClick={onLogout} style={{ padding: "7px 14px", fontSize: 12 }}>Sign Out</button>
      </div>

      {/* Tabs */}
      <div style={{ borderBottom: "1px solid #1a2744", padding: "0 24px", display: "flex", gap: 2 }}>
        {TABS.map(([k, l]) => (
          <button key={k} onClick={() => setTab(k)}
            style={{ padding: "11px 14px", background: "none", border: "none", borderBottom: `2px solid ${tab === k ? "#2563eb" : "transparent"}`, color: tab === k ? "#60a5fa" : "#475569", cursor: "pointer", fontWeight: tab === k ? 700 : 400, fontSize: 12, transition: "all .2s" }}>
            {l}
          </button>
        ))}
      </div>

      <div style={{ padding: "22px 20px", maxWidth: 1000, margin: "0 auto" }}>

        {/* ── OVERVIEW ── */}
        {tab === "overview" && (
          <div style={{ animation: "fadeUp .3s ease" }}>

            {/* Google Sheets connection test */}
            <div style={{ background: "#0a1628", border: "1px solid #1a2744", borderRadius: 12, padding: "12px 16px", marginBottom: 18, display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
              <div style={{ flex: 1 }}>
                <p style={{ fontWeight: 700, fontSize: 12, color: "#94a3b8", marginBottom: 2 }}>🔌 Google Sheets Connection</p>
                <p style={{ fontSize: 11, color: "#334155", wordBreak: "break-all" }}>{APPS_SCRIPT_URL.slice(0, 60)}…</p>
              </div>
              <button onClick={testConnection} disabled={connStatus === "testing"}
                style={{ background: "#111827", border: "1px solid #1e3a5f", borderRadius: 8, padding: "7px 14px", color: "#60a5fa", cursor: "pointer", fontSize: 12, fontWeight: 600, whiteSpace: "nowrap" }}>
                {connStatus === "testing" ? "Testing…" : "Test Connection"}
              </button>
              {connStatus === "ok"   && <span style={{ color: "#4ade80", fontWeight: 700, fontSize: 13 }}>✅ Connected</span>}
              {connStatus === "fail" && <span style={{ color: "#f87171", fontWeight: 700, fontSize: 13 }}>❌ Failed — check Apps Script URL & deployment</span>}
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(140px,1fr))", gap: 12, marginBottom: 22 }}>
              {[["👥", "Students", students.length, "#60a5fa"], ["📝", "Results", results.length, "#34d399"], ["📈", "Avg Score", avg + "%", "#a78bfa"], ["✅", "Pass Rate", results.length ? Math.round(passed / results.length * 100) + "%" : "—", "#22c55e"], ["🚨", "Auto-Sub", autoSubs, "#f87171"], ["❓", "Questions", questions.length, "#fbbf24"]].map(([ic, lb, val, col], i) => (
                <div key={i} className="card" style={{ padding: 16 }}>
                  <div style={{ fontSize: 20, marginBottom: 5 }}>{ic}</div>
                  <div style={{ fontSize: 22, fontWeight: 800, color: col }}>{val}</div>
                  <div style={{ color: "#334155", fontSize: 10, marginTop: 2 }}>{lb}</div>
                </div>
              ))}
            </div>

            {/* Filter */}
            <div style={{ display: "flex", gap: 10, marginBottom: 16 }}>
              <select className="select" value={filterGrade} onChange={e => setFilterGrade(e.target.value)} style={{ maxWidth: 130 }}>
                <option value="">All Grades</option>
                {GRADES.map(g => <option key={g}>{g}</option>)}
              </select>
              <select className="select" value={filterSyllabus} onChange={e => setFilterSyllabus(e.target.value)} style={{ maxWidth: 150 }}>
                <option value="">All Syllabi</option>
                {SYLLABI.map(s => <option key={s}>{s}</option>)}
              </select>
            </div>

            {filteredR.length > 0 ? (
              <>
                <div className="card" style={{ padding: 22, marginBottom: 16 }}>
                  <h3 style={{ fontWeight: 700, marginBottom: 18, fontSize: 14 }}>Performance Chart</h3>
                  <BarChart results={filteredR} />
                </div>
                <div className="card" style={{ padding: 22 }}>
                  <h3 style={{ fontWeight: 700, marginBottom: 14, fontSize: 14 }}>Score Breakdown</h3>
                  {filteredR.map((r, i) => {
                    const pct = Math.round(Number(r.score) / Number(r.total) * 100);
                    const col = pct >= 70 ? "#22c55e" : pct >= 50 ? "#f59e0b" : "#ef4444";
                    return (
                      <div key={i} style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                        <span style={{ width: 100, fontSize: 12, color: "#94a3b8", flexShrink: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                          {(r.name || r.username || "").split(" ")[0]}
                          {r.submittedBy && r.submittedBy !== "student" && <span style={{ marginLeft: 4, color: "#f59e0b", fontSize: 10 }}>⚠</span>}
                        </span>
                        <div style={{ flex: 1, height: 7, background: "#1a2744", borderRadius: 3, overflow: "hidden" }}>
                          <div style={{ width: pct + "%", height: "100%", background: col, borderRadius: 3, transition: "width .8s ease" }} />
                        </div>
                        <span style={{ width: 36, fontSize: 11, color: col, fontWeight: 700, textAlign: "right" }}>{pct}%</span>
                      </div>
                    );
                  })}
                </div>
              </>
            ) : (
              <div className="card" style={{ padding: 40, textAlign: "center" }}>
                <p style={{ fontSize: 32, marginBottom: 10 }}>📭</p>
                <p style={{ color: "#475569" }}>No results yet.</p>
              </div>
            )}
          </div>
        )}

        {/* ── STUDENTS ── */}
        {tab === "students" && (
          <div style={{ animation: "fadeUp .3s ease" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginBottom: 22 }}>
              {/* Create form */}
              <div className="card" style={{ padding: 22 }}>
                <h3 style={{ fontWeight: 700, marginBottom: 16, fontSize: 14, color: "#60a5fa" }}>➕ Create Student Account</h3>
                <div style={{ display: "grid", gap: 10 }}>
                  <div>
                    <label className="label">Full Name</label>
                    <input className="input" value={ns.name} onChange={e => setNs(n => ({ ...n, name: e.target.value }))} placeholder="e.g. Kavya Perera" />
                  </div>
                  <div>
                    <label className="label">Grade</label>
                    <select className="select" value={ns.grade} onChange={e => setNs(n => ({ ...n, grade: e.target.value }))}>
                      {GRADES.map(g => <option key={g}>{g}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="label">Syllabus</label>
                    <select className="select" value={ns.syllabus} onChange={e => setNs(n => ({ ...n, syllabus: e.target.value }))}>
                      {SYLLABI.map(s => <option key={s}>{s}</option>)}
                    </select>
                  </div>
                  <div>
                    <label className="label" style={{ marginBottom: 8 }}>Subjects <span style={{ color: "#334155", textTransform: "none", fontWeight: 400 }}>(optional)</span></label>
                    <SubjectPicker selected={ns.subjects} onChange={v => setNs(n => ({ ...n, subjects: v }))} grade={ns.grade} allSubjects={subjects} />
                  </div>
                  <button className="btn-primary" onClick={createStudent} style={{ padding: "11px", marginTop: 4 }} disabled={!ns.name.trim()}>
                    Create & Generate Password
                  </button>
                </div>

                {/* Generated credentials */}
                {newCreds && (
                  <div style={{ marginTop: 16, background: "#052e16", border: "1px solid #14532d", borderRadius: 10, padding: 14 }}>
                    <p style={{ color: "#4ade80", fontWeight: 700, fontSize: 12, marginBottom: 8 }}>✅ Share these with the student:</p>
                    <div style={{ display: "grid", gap: 5 }}>
                      <p style={{ fontSize: 12, color: "#86efac" }}>👤 <strong>Name:</strong> {newCreds.name}</p>
                      <p style={{ fontSize: 12, color: "#86efac" }}>🆔 <strong>Username:</strong>
                        <code style={{ marginLeft: 6, background: "#0a2218", padding: "1px 7px", borderRadius: 4, fontFamily: "'DM Mono',monospace" }}>{newCreds.username}</code>
                      </p>
                      <p style={{ fontSize: 12, color: "#86efac" }}>🔑 <strong>Password:</strong>
                        <code style={{ marginLeft: 6, background: "#0a2218", padding: "1px 7px", borderRadius: 4, fontFamily: "'DM Mono',monospace" }}>{newCreds.password}</code>
                      </p>
                      <div style={{ display: "flex", gap: 6, marginTop: 4 }}>
                        <GradeTag grade={newCreds.grade} /><SyllabusTag syllabus={newCreds.syllabus} />
                      </div>
                      {newCreds.subjects && newCreds.subjects.length > 0 && (
                        <p style={{ fontSize: 11, color: "#6ee7b7", marginTop: 5 }}>
                          📚 Subjects: {newCreds.subjects.join(", ")}
                        </p>
                      )}
                    </div>
                    <button onClick={() => setNewCreds(null)} style={{ marginTop: 10, background: "none", border: "none", color: "#475569", fontSize: 11, cursor: "pointer" }}>Dismiss ✕</button>
                  </div>
                )}
              </div>

              {/* Group stats */}
              <div className="card" style={{ padding: 22 }}>
                <h3 style={{ fontWeight: 700, marginBottom: 14, fontSize: 14, color: "#94a3b8" }}>Students by Group</h3>
                {[...new Set(students.map(u => `${u.grade}·${u.syllabus}`))].map(key => {
                  const [g, s] = key.split("·");
                  const count = students.filter(u => u.grade === g && u.syllabus === s).length;
                  return (
                    <div key={key} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "8px 0", borderBottom: "1px solid #1a2744" }}>
                      <div style={{ display: "flex", gap: 6 }}><GradeTag grade={g} /><SyllabusTag syllabus={s} /></div>
                      <span style={{ color: "#60a5fa", fontWeight: 700, fontSize: 14 }}>{count}</span>
                    </div>
                  );
                })}
                {students.length === 0 && <p style={{ color: "#334155", fontSize: 12 }}>No students yet.</p>}
              </div>
            </div>

            {/* Student list */}
            <h3 style={{ fontWeight: 700, marginBottom: 12, fontSize: 14, color: "#f1f5f9" }}>All Students ({students.length})</h3>
            <div style={{ display: "grid", gap: 8 }}>
              {students.map((u, i) => {
                const isEditing = editStudent && editStudent.username === u.username;
                const examCount = results.filter(r => r.username === u.username).length;
                return (
                  <div key={i}>
                    {/* ── Student card row ── */}
                    <div className="card" style={{ padding: "13px 18px", display: "flex", justifyContent: "space-between", alignItems: "center", borderColor: isEditing ? "#2563eb" : "#1a2744", transition: "border-color .2s" }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 12, minWidth: 0 }}>
                        <div style={{ width: 36, height: 36, borderRadius: 9, background: "linear-gradient(135deg,#1e3a8a44,#4c1d9544)", border: "1px solid #312e81", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: 15, color: "#818cf8", flexShrink: 0 }}>
                          {u.name[0].toUpperCase()}
                        </div>
                        <div style={{ minWidth: 0 }}>
                          <p style={{ fontWeight: 600, fontSize: 13, color: "#e2e8f0" }}>{u.name}</p>
                          <p style={{ color: "#334155", fontSize: 11 }}>@{u.username}</p>
                        </div>
                      </div>
                      <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap", flex: 1, justifyContent: "flex-end", marginLeft: 12 }}>
                        <GradeTag grade={u.grade} /><SyllabusTag syllabus={u.syllabus} />
                        {u.subjects && u.subjects.length > 0
                          ? u.subjects.slice(0, 3).map(s => (
                              <span key={s} className="tag" style={{ background: "#1a1f2e", color: "#c4b5fd", border: "1px solid #4c1d95" }}>{s}</span>
                            ))
                          : <span style={{ color: "#7f1d1d", fontSize: 11, background: "#1c0a0a", border: "1px solid #7f1d1d", borderRadius: 5, padding: "1px 7px" }}>⚠ No subjects</span>
                        }
                        {u.subjects && u.subjects.length > 3 && (
                          <span style={{ color: "#475569", fontSize: 11 }}>+{u.subjects.length - 3} more</span>
                        )}
                        <span style={{ color: "#334155", fontSize: 11 }}>· {examCount} exam{examCount !== 1 ? "s" : ""}</span>
                        <button
                          onClick={() => isEditing ? cancelEdit() : openEdit(u)}
                          style={{ background: isEditing ? "#1a2744" : "#111827", border: `1px solid ${isEditing ? "#2563eb" : "#1e3a5f"}`, borderRadius: 8, padding: "5px 13px", color: isEditing ? "#60a5fa" : "#94a3b8", cursor: "pointer", fontSize: 12, fontWeight: 600, marginLeft: 4 }}>
                          {isEditing ? "✕ Cancel" : "✏ Edit"}
                        </button>
                      </div>
                    </div>

                    {/* ── Inline edit drawer ── */}
                    {isEditing && (
                      <div style={{ background: "#0a1628", border: "1px solid #2563eb", borderTop: "none", borderRadius: "0 0 16px 16px", padding: 20, animation: "fadeUp .2s ease" }}>
                        <p style={{ color: "#60a5fa", fontSize: 12, fontWeight: 700, marginBottom: 14 }}>✏ Editing: @{editStudent.username}</p>
                        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 12, marginBottom: 14 }}>
                          <div>
                            <label className="label">Full Name</label>
                            <input className="input" value={editForm.name}
                              onChange={e => setEditForm(f => ({ ...f, name: e.target.value }))}
                              placeholder="Full name" />
                          </div>
                          <div>
                            <label className="label">Grade</label>
                            <select className="select" value={editForm.grade}
                              onChange={e => setEditForm(f => ({ ...f, grade: e.target.value, subjects: [] }))}>
                              {GRADES.map(g => <option key={g}>{g}</option>)}
                            </select>
                          </div>
                          <div>
                            <label className="label">Syllabus</label>
                            <select className="select" value={editForm.syllabus}
                              onChange={e => setEditForm(f => ({ ...f, syllabus: e.target.value }))}>
                              {SYLLABI.map(s => <option key={s}>{s}</option>)}
                            </select>
                          </div>
                        </div>
                        <div style={{ marginBottom: 16 }}>
                          <label className="label" style={{ marginBottom: 8 }}>Subjects</label>
                          <SubjectPicker
                            selected={editForm.subjects}
                            onChange={v => setEditForm(f => ({ ...f, subjects: v }))}
                            grade={editForm.grade}
                            allSubjects={subjects}
                          />
                        </div>
                        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                          <button className="btn-primary" onClick={saveEdit} disabled={editSaving || !editForm.name.trim()} style={{ padding: "9px 22px", fontSize: 13 }}>
                            {editSaving ? "Saving…" : "Save Changes"}
                          </button>
                          <button className="btn-ghost" onClick={cancelEdit} style={{ padding: "9px 16px", fontSize: 13 }}>Cancel</button>
                          {editMsg && <span style={{ color: "#4ade80", fontSize: 12, fontWeight: 600 }}>{editMsg}</span>}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ── EXAMS ── */}
        {tab === "exams" && (
          <div style={{ animation: "fadeUp .3s ease" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginBottom: 22 }}>
              {/* Create exam */}
              <div className="card" style={{ padding: 22 }}>
                <h3 style={{ fontWeight: 700, marginBottom: 16, fontSize: 14, color: "#60a5fa" }}>➕ Create New Exam</h3>
                <div style={{ display: "grid", gap: 10 }}>
                  <input className="input" value={ne.title} onChange={e => setNe(n => ({ ...n, title: e.target.value }))} placeholder="Exam title…" />
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <select className="select" value={ne.grade} onChange={e => setNe(n => ({ ...n, grade: e.target.value }))}>
                      {GRADES.map(g => <option key={g}>{g}</option>)}
                    </select>
                    <select className="select" value={ne.syllabus} onChange={e => setNe(n => ({ ...n, syllabus: e.target.value }))}>
                      {SYLLABI.map(s => <option key={s}>{s}</option>)}
                    </select>
                  </div>
                  <select className="select" value={ne.subject} onChange={e => setNe(n => ({ ...n, subject: e.target.value }))}>
                    {subjects.filter(s => s.grade === ne.grade || s.grade === "Both").map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
                  </select>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                    <div>
                      <label className="label">Deadline</label>
                      <input className="input" type="date" value={ne.deadline} onChange={e => setNe(n => ({ ...n, deadline: e.target.value }))} />
                    </div>
                    <div>
                      <label className="label">Duration (min)</label>
                      <input className="input" type="number" value={ne.durationMins} min={5} max={180} onChange={e => setNe(n => ({ ...n, durationMins: parseInt(e.target.value) || 30 }))} />
                    </div>
                  </div>
                  <button className="btn-primary" onClick={createExam} style={{ padding: "11px" }} disabled={examSaving || !ne.title.trim() || !ne.deadline}>
                    {examSaving ? "Saving…" : "Publish Exam"}
                  </button>
                  {examSaved && <p style={{ color: "#4ade80", fontSize: 12, fontWeight: 600, marginTop: 4 }}>✅ Exam saved to Google Sheets!</p>}
                </div>
              </div>

              {/* Active exam stats */}
              <div className="card" style={{ padding: 22 }}>
                <h3 style={{ fontWeight: 700, marginBottom: 14, fontSize: 14, color: "#94a3b8" }}>Active Exams</h3>
                {exams.filter(e => e.status === "active" && !isPast(e.deadline)).length === 0
                  ? <p style={{ color: "#334155", fontSize: 12 }}>No active exams.</p>
                  : exams.filter(e => e.status === "active" && !isPast(e.deadline)).map((e, i) => {
                    const subs = results.filter(r => r.examId === e.id).length;
                    const rel  = students.filter(u => u.grade === e.grade && u.syllabus === e.syllabus).length;
                    return (
                      <div key={i} style={{ padding: "8px 0", borderBottom: "1px solid #1a2744" }}>
                        <p style={{ fontWeight: 600, fontSize: 12, color: "#e2e8f0", marginBottom: 3 }}>{e.title}</p>
                        <div style={{ display: "flex", gap: 6, alignItems: "center", flexWrap: "wrap" }}>
                          <GradeTag grade={e.grade} /><SyllabusTag syllabus={e.syllabus} />
                          <span style={{ color: "#475569", fontSize: 10 }}>· {subs}/{rel} submitted · {daysLeft(e.deadline)}d left</span>
                        </div>
                      </div>
                    );
                  })}
              </div>
            </div>

            {/* All exams */}
            <h3 style={{ fontWeight: 700, marginBottom: 12, fontSize: 14, color: "#f1f5f9" }}>All Exams ({exams.length})</h3>
            <div style={{ display: "grid", gap: 9 }}>
              {exams.map((ex, i) => {
                const done      = isPast(ex.deadline);
                const dl        = daysLeft(ex.deadline);
                const subCount  = results.filter(r => r.examId === ex.id).length;
                const isEditing = editExam && editExam.id === ex.id;
                return (
                  <div key={ex.id || i}>
                    {/* ── Exam card row ── */}
                    <div className="card" style={{ padding: "14px 18px", display: "flex", justifyContent: "space-between", alignItems: "center", gap: 12, opacity: done ? .7 : 1, borderColor: isEditing ? "#2563eb" : "#1a2744", transition:"border-color .2s" }}>
                      <div style={{ flex: 1, minWidth: 0 }}>
                        <div style={{ display: "flex", gap: 5, marginBottom: 5, flexWrap: "wrap" }}>
                          <GradeTag grade={ex.grade} /><SyllabusTag syllabus={ex.syllabus} />
                          <span className="tag" style={{ background: "#1a1f2e", color: "#c4b5fd", border: "1px solid #4c1d95" }}>{ex.subject}</span>
                          {done && <span style={{ fontSize: 10, color: "#94a3b8", background:"#1a2744", border:"1px solid #334155", borderRadius:5, padding:"1px 6px" }}>Expired</span>}
                        </div>
                        <p style={{ fontWeight: 600, fontSize: 13, color: "#e2e8f0" }}>{ex.title}</p>
                        <p style={{ color: "#334155", fontSize: 11 }}>Deadline: {ex.deadline} · {ex.durationMins} min{!done && dl <= 2 ? ` · ⚠ ${dl}d left` : ""}</p>
                      </div>
                      <div style={{ display:"flex", alignItems:"center", gap:10, flexShrink:0 }}>
                        <div style={{ textAlign: "right" }}>
                          <p style={{ fontWeight: 700, fontSize: 14, color: "#60a5fa" }}>{subCount}</p>
                          <p style={{ color: "#334155", fontSize: 10 }}>submissions</p>
                        </div>
                        <button onClick={() => isEditing ? cancelEditExam() : openEditExam(ex)}
                          style={{ background: isEditing ? "#1a2744" : "#111827", border:`1px solid ${isEditing?"#2563eb":"#1e3a5f"}`, borderRadius:8, padding:"5px 12px", color: isEditing?"#60a5fa":"#94a3b8", cursor:"pointer", fontSize:12, fontWeight:600 }}>
                          {isEditing ? "✕" : "✏"}
                        </button>
                        <button onClick={() => deleteExam(ex)}
                          style={{ background:"#150a0a", border:"1px solid #7f1d1d", borderRadius:8, padding:"5px 12px", color:"#f87171", cursor:"pointer", fontSize:12, fontWeight:600 }}>
                          🗑
                        </button>
                      </div>
                    </div>

                    {/* ── Inline exam edit drawer ── */}
                    {isEditing && (
                      <div style={{ background:"#0a1628", border:"1px solid #2563eb", borderTop:"none", borderRadius:"0 0 16px 16px", padding:20, animation:"fadeUp .2s ease" }}>
                        <p style={{ color:"#60a5fa", fontSize:12, fontWeight:700, marginBottom:14 }}>✏ Editing Exam</p>
                        <div style={{ display:"grid", gap:10 }}>
                          <div>
                            <label className="label">Title</label>
                            <input className="input" value={editExamForm.title}
                              onChange={e => setEditExamForm(f => ({ ...f, title: e.target.value }))}
                              placeholder="Exam title" />
                          </div>
                          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:8 }}>
                            <div>
                              <label className="label">Grade</label>
                              <select className="select" value={editExamForm.grade}
                                onChange={e => setEditExamForm(f => ({ ...f, grade: e.target.value, subject: "" }))}>
                                {GRADES.map(g => <option key={g}>{g}</option>)}
                              </select>
                            </div>
                            <div>
                              <label className="label">Syllabus</label>
                              <select className="select" value={editExamForm.syllabus}
                                onChange={e => setEditExamForm(f => ({ ...f, syllabus: e.target.value }))}>
                                {SYLLABI.map(s => <option key={s}>{s}</option>)}
                              </select>
                            </div>
                            <div>
                              <label className="label">Subject</label>
                              <select className="select" value={editExamForm.subject}
                                onChange={e => setEditExamForm(f => ({ ...f, subject: e.target.value }))}>
                                {subjects.filter(s => s.grade === editExamForm.grade || s.grade === "Both").map(s => (
                                  <option key={s.id} value={s.name}>{s.name}</option>
                                ))}
                              </select>
                            </div>
                          </div>
                          <div style={{ display:"grid", gridTemplateColumns:"1fr 1fr 1fr", gap:8 }}>
                            <div>
                              <label className="label">Deadline</label>
                              <input className="input" type="date" value={editExamForm.deadline}
                                onChange={e => setEditExamForm(f => ({ ...f, deadline: e.target.value }))} />
                            </div>
                            <div>
                              <label className="label">Duration (min)</label>
                              <input className="input" type="number" value={editExamForm.durationMins} min={5} max={180}
                                onChange={e => setEditExamForm(f => ({ ...f, durationMins: parseInt(e.target.value) || 30 }))} />
                            </div>
                            <div>
                              <label className="label">Status</label>
                              <select className="select" value={editExamForm.status}
                                onChange={e => setEditExamForm(f => ({ ...f, status: e.target.value }))}>
                                <option value="active">Active</option>
                                <option value="draft">Draft</option>
                                <option value="closed">Closed</option>
                              </select>
                            </div>
                          </div>
                          <div style={{ display:"flex", gap:10, alignItems:"center", marginTop:4 }}>
                            <button className="btn-primary" onClick={saveEditExam}
                              disabled={editExamSaving || !editExamForm.title.trim() || !editExamForm.deadline}
                              style={{ padding:"9px 22px", fontSize:13 }}>
                              {editExamSaving ? "Saving…" : "Save Changes"}
                            </button>
                            <button className="btn-ghost" onClick={cancelEditExam} style={{ padding:"9px 16px", fontSize:13 }}>Cancel</button>
                            {editExamMsg && <span style={{ color:"#4ade80", fontSize:12, fontWeight:600 }}>{editExamMsg}</span>}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
              {exams.length === 0 && (
                <div className="card" style={{ padding:36, textAlign:"center" }}>
                  <p style={{ fontSize:32, marginBottom:10 }}>📋</p>
                  <p style={{ color:"#475569", fontSize:13 }}>No exams yet. Create one above.</p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── QUESTIONS ── */}
        {tab === "questions" && (
          <div style={{ animation: "fadeUp .3s ease" }}>
            <div className="card" style={{ padding: 22, marginBottom: 20 }}>
              <h3 style={{ fontWeight: 700, marginBottom: 16, fontSize: 14, color: "#60a5fa" }}>➕ Add Question</h3>
              <div style={{ display: "grid", gap: 10 }}>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 60px", gap: 8 }}>
                  <select className="select" value={nq.grade} onChange={e => setNq(q => ({ ...q, grade: e.target.value }))}>
                    {GRADES.map(g => <option key={g}>{g}</option>)}
                  </select>
                  <select className="select" value={nq.syllabus} onChange={e => setNq(q => ({ ...q, syllabus: e.target.value }))}>
                    {SYLLABI.map(s => <option key={s}>{s}</option>)}
                  </select>
                  <select className="select" value={nq.type} onChange={e => setNq(q => ({ ...q, type: e.target.value }))}>
                    <option value="mcq">MCQ</option>
                    <option value="short">Short</option>
                  </select>
                  <input className="input" type="number" value={nq.marks} min={1} max={10}
                    onChange={e => setNq(q => ({ ...q, marks: parseInt(e.target.value) || 1 }))} placeholder="Mk" />
                </div>
                <select className="select" value={nq.subject} onChange={e => setNq(q => ({ ...q, subject: e.target.value }))}>
                  {subjects.filter(s => s.grade === nq.grade || s.grade === "Both").map(s => <option key={s.id} value={s.name}>{s.name}</option>)}
                </select>
                <input className="input" value={nq.question} onChange={e => setNq(q => ({ ...q, question: e.target.value }))} placeholder="Question text…" />
                {nq.type === "mcq" && nq.options.map((opt, i) => (
                  <input key={i} className="input" value={opt}
                    onChange={e => setNq(q => ({ ...q, options: q.options.map((o, j) => j === i ? e.target.value : o) }))}
                    placeholder={`Option ${String.fromCharCode(65 + i)}`} />
                ))}
                <input className="input" value={nq.answer} onChange={e => setNq(q => ({ ...q, answer: e.target.value }))}
                  placeholder="Correct answer…" style={{ borderColor: "#14532d", color: "#4ade80" }} />
                <button className="btn-primary" onClick={addQuestion} style={{ padding: "10px" }}
                  disabled={!nq.question.trim() || !nq.answer.trim()}>
                  Add Question
                </button>
              </div>
            </div>

            {/* Filter */}
            <div style={{ display: "flex", gap: 10, marginBottom: 14, alignItems: "center", flexWrap: "wrap" }}>
              <select className="select" value={filterGrade} onChange={e => setFilterGrade(e.target.value)} style={{ maxWidth: 130 }}>
                <option value="">All Grades</option>
                {GRADES.map(g => <option key={g}>{g}</option>)}
              </select>
              <select className="select" value={filterSyllabus} onChange={e => setFilterSyllabus(e.target.value)} style={{ maxWidth: 150 }}>
                <option value="">All Syllabi</option>
                {SYLLABI.map(s => <option key={s}>{s}</option>)}
              </select>
              <span style={{ color: "#475569", fontSize: 12 }}>{filteredQ.length} question{filteredQ.length !== 1 ? "s" : ""}</span>
            </div>

            <div style={{ display: "grid", gap: 8 }}>
              {filteredQ.map((q, i) => (
                <div key={q.id} className="card" style={{ padding: "12px 15px", display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: "flex", gap: 5, marginBottom: 5, flexWrap: "wrap" }}>
                      <GradeTag grade={q.grade} /><SyllabusTag syllabus={q.syllabus} />
                      <span className="tag" style={{ background: "#1a1f2e", color: "#c4b5fd", border: "1px solid #4c1d95" }}>{q.subject}</span>
                      <span className="tag" style={{ background: q.type === "mcq" ? "#1e1b4b" : "#0c2a1a", color: q.type === "mcq" ? "#818cf8" : "#4ade80" }}>{q.type === "mcq" ? "MCQ" : "Short"}</span>
                      <span style={{ color: "#334155", fontSize: 11, alignSelf: "center" }}>{q.marks}m</span>
                    </div>
                    <p style={{ color: "#e2e8f0", fontSize: 12 }}>Q{i + 1}. {q.question}</p>
                    <p style={{ color: "#4ade80", fontSize: 11, marginTop: 3 }}>✓ {q.answer}</p>
                  </div>
                  <button onClick={() => setQuestions(qs => qs.filter(qq => qq.id !== q.id))}
                    style={{ background: "none", border: "none", color: "#334155", cursor: "pointer", fontSize: 16, padding: 3, marginLeft: 8 }}>✕</button>
                </div>
              ))}
              {filteredQ.length === 0 && (
                <div className="card" style={{ padding: 32, textAlign: "center" }}>
                  <p style={{ color: "#334155", fontSize: 13 }}>No questions match the current filter.</p>
                </div>
              )}
            </div>
          </div>
        )}

        {/* ── SUBJECTS ── */}
        {tab === "subjects" && (
          <div style={{ animation: "fadeUp .3s ease" }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 20, marginBottom: 22 }}>
              {/* Add subject form */}
              <div className="card" style={{ padding: 22 }}>
                <h3 style={{ fontWeight: 700, marginBottom: 16, fontSize: 14, color: "#60a5fa" }}>➕ Add New Subject</h3>
                <div style={{ display: "grid", gap: 10 }}>
                  <div>
                    <label className="label">Subject Name</label>
                    <input className="input" value={newSubjName}
                      onChange={e => { setNewSubjName(e.target.value); setSubjMsg(""); }}
                      onKeyDown={e => e.key === "Enter" && addSubject()}
                      placeholder="e.g. Business Studies" />
                  </div>
                  <div>
                    <label className="label">Available For</label>
                    <select className="select" value={newSubjGrade} onChange={e => setNewSubjGrade(e.target.value)}>
                      <option value="Both">Both O/L & A/L</option>
                      {GRADES.map(g => <option key={g} value={g}>{g} only</option>)}
                    </select>
                  </div>
                  <button className="btn-primary" onClick={addSubject} style={{ padding: "11px" }} disabled={!newSubjName.trim()}>
                    Add Subject
                  </button>
                  {subjMsg && (
                    <p style={{ fontSize: 12, color: subjMsg.startsWith("✓") ? "#4ade80" : "#f87171", fontWeight: 600 }}>{subjMsg}</p>
                  )}
                </div>
              </div>

              {/* Stats */}
              <div className="card" style={{ padding: 22 }}>
                <h3 style={{ fontWeight: 700, marginBottom: 14, fontSize: 14, color: "#94a3b8" }}>Subject Summary</h3>
                {[["Both", subjects.filter(s => s.grade === "Both").length],
                  ["O/L",  subjects.filter(s => s.grade === "O/L").length],
                  ["A/L",  subjects.filter(s => s.grade === "A/L").length]].map(([g, c]) => (
                  <div key={g} style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid #1a2744" }}>
                    <span style={{ color: "#94a3b8", fontSize: 13 }}>{g === "Both" ? "All grades" : `${g} only`}</span>
                    <span style={{ color: "#60a5fa", fontWeight: 700, fontSize: 14 }}>{c}</span>
                  </div>
                ))}
                <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", marginTop: 4 }}>
                  <span style={{ color: "#475569", fontSize: 12 }}>Total subjects</span>
                  <span style={{ color: "#f1f5f9", fontWeight: 800, fontSize: 15 }}>{subjects.length}</span>
                </div>
              </div>
            </div>

            {/* Filter + subject list */}
            <div style={{ display: "flex", gap: 10, marginBottom: 14, alignItems: "center" }}>
              <select className="select" value={filterSubjGrade} onChange={e => setFilterSubjGrade(e.target.value)} style={{ maxWidth: 160 }}>
                <option value="">All Grades</option>
                <option value="Both">Both O/L & A/L</option>
                {GRADES.map(g => <option key={g} value={g}>{g} only</option>)}
              </select>
              <span style={{ color: "#475569", fontSize: 12 }}>
                {subjects.filter(s => !filterSubjGrade || s.grade === filterSubjGrade).length} subject{subjects.length !== 1 ? "s" : ""}
              </span>
            </div>

            <div style={{ display: "grid", gap: 8 }}>
              {subjects
                .filter(s => !filterSubjGrade || s.grade === filterSubjGrade)
                .map((s) => (
                  <div key={s.id} className="card" style={{ padding: "12px 16px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                      <div style={{ width: 34, height: 34, borderRadius: 9, background: "#111827", border: "1px solid #1e3a5f", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 16 }}>📖</div>
                      <div>
                        <p style={{ fontWeight: 600, fontSize: 13, color: "#e2e8f0" }}>{s.name}</p>
                        <div style={{ marginTop: 3 }}>
                          {s.grade === "Both"
                            ? <><GradeTag grade="O/L" /><span style={{ marginLeft: 4 }}></span><GradeTag grade="A/L" /></>
                            : <GradeTag grade={s.grade} />
                          }
                        </div>
                      </div>
                    </div>
                    <button onClick={() => removeSubject(s.id)}
                      style={{ background: "#150a0a", border: "1px solid #7f1d1d", borderRadius: 8, padding: "5px 12px", color: "#f87171", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
                      Remove
                    </button>
                  </div>
                ))}
              {subjects.filter(s => !filterSubjGrade || s.grade === filterSubjGrade).length === 0 && (
                <div className="card" style={{ padding: 36, textAlign: "center" }}>
                  <p style={{ fontSize: 32, marginBottom: 10 }}>📭</p>
                  <p style={{ color: "#475569", fontSize: 13 }}>No subjects yet. Add some above to get started.</p>
                </div>
              )}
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
  const [screen,     setScreen]     = useState("loading");
  const [loadMsg,    setLoadMsg]    = useState("Connecting to ExamHub…");
  const [loadError,  setLoadError]  = useState(null);

  const [user,       setUser]       = useState(null);
  const [allUsers,   setAllUsers]   = useState([]);
  const [questions,  setQuestions]  = useState([]);
  const [exams,      setExams]      = useState([]);
  const [results,    setResults]    = useState([]);

  const [allSubjects, setAllSubjects] = useState([]);
  const [activeExam, setActiveExam] = useState(null);
  const [examQs,     setExamQs]     = useState([]);
  const [examResult, setExamResult] = useState(null);

  const loadAll = useCallback(() => {
    setScreen("loading");
    setLoadError(null);
    setLoadMsg("Loading data from Google Sheets…");

    Promise.all([
      apiFetch("users"),
      apiFetch("questions"),
      apiFetch("exams"),
      apiFetch("results"),
      apiFetch("subjects"),
    ]).then(([u, q, e, r, s]) => {
      const parsedQ = q.map(item => ({
        ...item,
        id:      Number(item.id) || item.id,
        marks:   Number(item.marks) || 1,
        options: item.type === "mcq"
          ? [item.option_a, item.option_b, item.option_c, item.option_d].filter(x => x && x.trim() !== "")
          : [],
      }));

      const parsedE = e.map(item => ({
        ...item,
        durationMins: Number(item.durationMins) || 30,
      }));

      setAllUsers(u.map(usr => ({
        ...usr,
        subjects: usr.subjects ? usr.subjects.split(",").map(s => s.trim()).filter(Boolean) : [],
      })));
      setQuestions(parsedQ);
      setExams(parsedE);
      setResults(r);
      setAllSubjects(s.map(item => ({ id: item.id || "subj_" + item.name, name: item.name, grade: item.grade || "Both" })));
      setScreen("login");
    }).catch(err => {
      console.error(err);
      setLoadError("Could not reach Google Sheets. Check your Apps Script URL and make sure it's deployed as a Web App accessible to Anyone.");
      setScreen("error");
    });
  }, []);

  useEffect(() => { loadAll(); }, [loadAll]);

  const handleLogin = (u) => {
    setUser(u);
    setScreen(u.role === "admin" ? "admin" : "dashboard");
  };

  const handleStartExam = (exam) => {
    if (!ALLOW_MULTI_ATTEMPT) {
      const already = results.some(r => r.username === user.username && r.examId === exam.id);
      if (already) { setActiveExam(exam); setScreen("attempted"); return; }
    }
    const relevant = questions.filter(q =>
      q.grade === exam.grade &&
      q.syllabus === exam.syllabus &&
      (!exam.subject || q.subject === exam.subject)
    );
    setActiveExam(exam);
    setExamQs(shuffleArray(relevant));
    setScreen("exam");
  };

  const handleSubmit = (res) => {
    setResults(r => [...r, res]);
    setExamResult(res);
    setScreen("result");
  };

  const handleNewStudent = (student) => {
    // Upsert: update existing or add new — keeps login working immediately
    setAllUsers(us => {
      const exists = us.find(u => u.username === student.username);
      if (exists) return us.map(u => u.username === student.username ? { ...u, ...student } : u);
      return [...us, student];
    });
  };

  const handleUpdateSubjects = (subjects) => {
    setUser(u => ({ ...u, subjects }));
    setAllUsers(us => us.map(u => u.username === user.username ? { ...u, subjects } : u));
  };

  const handleLogout = () => {
    setUser(null); setActiveExam(null); setExamQs([]); setExamResult(null);
    setScreen("login");
  };

  const backToDash = () => {
    setActiveExam(null); setExamQs([]); setExamResult(null);
    setScreen("dashboard");
  };

  if (screen === "loading")   return <LoadingScreen msg={loadMsg} />;
  if (screen === "error")     return <ErrorScreen msg={loadError} onRetry={loadAll} />;
  if (screen === "login")     return <LoginScreen onLogin={handleLogin} users={allUsers} />;
  if (screen === "dashboard") return <StudentDashboard user={user} exams={exams} results={results} onStartExam={handleStartExam} onLogout={handleLogout} onUpdateSubjects={handleUpdateSubjects} allSubjects={allSubjects} />;
  if (screen === "attempted") return <AlreadyAttempted name={user?.name} examTitle={activeExam?.title} onBack={backToDash} />;
  if (screen === "exam")      return <ExamScreen user={user} exam={activeExam} questions={examQs} onSubmit={handleSubmit} />;
  if (screen === "result")    return <ResultScreen result={examResult} questions={examQs} onBack={backToDash} />;
  if (screen === "admin")     return <AdminPanel onLogout={handleLogout} onNewStudent={handleNewStudent} initQuestions={questions} initUsers={allUsers} initExams={exams} initResults={results} initSubjects={allSubjects} />;
}