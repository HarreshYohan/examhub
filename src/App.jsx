import { useState, useEffect, useRef, useCallback } from "react";

// ============================================================
// YOUR GOOGLE APPS SCRIPT URL — paste yours here
// ============================================================
const APPS_SCRIPT_URL = "https://script.google.com/macros/s/AKfycbzq45DZhU5YMlDA4A-bFnqD-RLC5RY7vONH-LnQgPLUrMRmo24jXuSPzTj7pTCVCedV/exec";

const TIME_PER_QUESTION = 30; // seconds per question

// ============================================================
// FALLBACK DATA (used if Google Sheets fails / for testing)
// ============================================================
const FALLBACK_QUESTIONS = [
  { id: 1, type: "mcq", question: "What is the capital of France?", options: ["London", "Berlin", "Paris", "Madrid"], answer: "Paris", marks: 2 },
  { id: 2, type: "mcq", question: "Which planet is closest to the Sun?", options: ["Venus", "Mercury", "Earth", "Mars"], answer: "Mercury", marks: 2 },
  { id: 3, type: "short", question: "What is 15 × 8?", answer: "120", marks: 3 },
  { id: 4, type: "mcq", question: "Who wrote 'Romeo and Juliet'?", options: ["Charles Dickens", "William Shakespeare", "Jane Austen", "Mark Twain"], answer: "William Shakespeare", marks: 2 },
  { id: 5, type: "short", question: "What is the chemical symbol for water?", answer: "H2O", marks: 3 },
];

const FALLBACK_USERS = [
  { username: "student1", password: "pass123", name: "Alice Johnson", role: "student" },
  { username: "student2", password: "pass123", name: "Bob Smith", role: "student" },
  { username: "admin", password: "admin123", name: "Professor", role: "admin" },
];

// ============================================================
// UTILITIES
// ============================================================
function gradeShortAnswer(userAnswer, correctAnswer) {
  return userAnswer.trim().toLowerCase() === correctAnswer.trim().toLowerCase();
}

function calcScore(questions, answers) {
  let score = 0;
  questions.forEach((q) => {
    const ans = answers[q.id] || "";
    const correct = q.type === "mcq" ? ans === q.answer : gradeShortAnswer(ans, q.answer);
    if (correct) score += q.marks;
  });
  return score;
}

// ============================================================
// CIRCLE TIMER
// ============================================================
function CircleTimer({ seconds, total }) {
  const pct = seconds / total;
  const r = 22;
  const circ = 2 * Math.PI * r;
  const dash = circ * pct;
  const color = seconds <= 10 ? "#ef4444" : seconds <= 20 ? "#f59e0b" : "#22c55e";
  return (
    <div style={{ position: "relative", width: 64, height: 64 }}>
      <svg width="64" height="64" style={{ transform: "rotate(-90deg)" }}>
        <circle cx="32" cy="32" r={r} fill="none" stroke="#1e293b" strokeWidth="5" />
        <circle cx="32" cy="32" r={r} fill="none" stroke={color} strokeWidth="5"
          strokeDasharray={`${dash} ${circ}`} strokeLinecap="round"
          style={{ transition: "stroke-dasharray 0.5s ease, stroke 0.3s" }} />
      </svg>
      <div style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", fontFamily: "monospace", fontWeight: 700, fontSize: 16, color }}>
        {seconds}
      </div>
    </div>
  );
}

// ============================================================
// PROGRESS DOTS
// ============================================================
function ProgressBar({ current, total }) {
  return (
    <div style={{ display: "flex", gap: 4, flexWrap: "wrap" }}>
      {Array.from({ length: total }).map((_, i) => (
        <div key={i} style={{
          width: 10, height: 10, borderRadius: 2,
          background: i < current ? "#6366f1" : i === current ? "#818cf8" : "#1e293b",
          transition: "background 0.3s"
        }} />
      ))}
    </div>
  );
}

// ============================================================
// BAR CHART (admin)
// ============================================================
function BarChart({ results }) {
  const colors = ["#6366f1", "#8b5cf6", "#06b6d4", "#10b981", "#f59e0b", "#ef4444"];
  return (
    <div style={{ display: "flex", alignItems: "flex-end", gap: 12, height: 140, padding: "0 8px" }}>
      {results.map((r, i) => {
        const h = Math.round((r.score / (r.total || 1)) * 120);
        const pct = Math.round((r.score / (r.total || 1)) * 100);
        return (
          <div key={i} style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 4, flex: 1 }}>
            <span style={{ fontSize: 11, color: "#94a3b8", fontWeight: 700 }}>{pct}%</span>
            <div style={{ width: "100%", height: h, background: colors[i % colors.length], borderRadius: "4px 4px 0 0", transition: "height 0.6s ease", minWidth: 24 }} />
            <span style={{ fontSize: 10, color: "#64748b", textAlign: "center", maxWidth: 48, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {r.name ? r.name.split(" ")[0] : r.username}
            </span>
          </div>
        );
      })}
    </div>
  );
}

// ============================================================
// DONUT CHART (result screen)
// ============================================================
function DonutChart({ score, total }) {
  const pct = total > 0 ? score / total : 0;
  const r = 54, circ = 2 * Math.PI * r;
  const dash = circ * pct;
  const color = pct >= 0.7 ? "#22c55e" : pct >= 0.5 ? "#f59e0b" : "#ef4444";
  return (
    <div style={{ position: "relative", width: 140, height: 140, margin: "0 auto" }}>
      <svg width="140" height="140" style={{ transform: "rotate(-90deg)" }}>
        <circle cx="70" cy="70" r={r} fill="none" stroke="#1e293b" strokeWidth="12" />
        <circle cx="70" cy="70" r={r} fill="none" stroke={color} strokeWidth="12"
          strokeDasharray={`${dash} ${circ}`} strokeLinecap="round" />
      </svg>
      <div style={{ position: "absolute", inset: 0, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center" }}>
        <span style={{ fontSize: 28, fontWeight: 800, color, fontFamily: "monospace" }}>{Math.round(pct * 100)}%</span>
        <span style={{ fontSize: 12, color: "#64748b" }}>{score}/{total}</span>
      </div>
    </div>
  );
}

// ============================================================
// GLOBAL STYLES (injected once)
// ============================================================
const GlobalStyles = () => (
  <style>{`
    @import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=JetBrains+Mono:wght@400;700&display=swap');
    *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
    body { font-family: 'Inter', sans-serif; background: #020617; }
    input, textarea, select, button { font-family: 'Inter', sans-serif; }
    input:focus, textarea:focus, select:focus { outline: none; }
    ::-webkit-scrollbar { width: 6px; }
    ::-webkit-scrollbar-track { background: #0f172a; }
    ::-webkit-scrollbar-thumb { background: #334155; border-radius: 3px; }
    @keyframes fadeUp { from { opacity: 0; transform: translateY(20px); } to { opacity: 1; transform: translateY(0); } }
    @keyframes spin { to { transform: rotate(360deg); } }
  `}</style>
);

// ============================================================
// LOADING SCREEN
// ============================================================
function LoadingScreen({ message }) {
  return (
    <div style={{ minHeight: "100vh", background: "#020617", display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 16 }}>
      <GlobalStyles />
      <div style={{ width: 40, height: 40, border: "3px solid #1e293b", borderTop: "3px solid #6366f1", borderRadius: "50%", animation: "spin 0.8s linear infinite" }} />
      <p style={{ color: "#475569", fontSize: 14 }}>{message || "Loading..."}</p>
    </div>
  );
}

// ============================================================
// LOGIN SCREEN
// ============================================================
function LoginScreen({ onLogin, users }) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const handleLogin = () => {
    if (!username || !password) { setError("Please enter both username and password"); return; }
    setLoading(true);
    setTimeout(() => {
      const u = users.find(u => u.username === username && u.password === password);
      if (u) {
        onLogin(u);
      } else {
        setError("Invalid username or password");
        setLoading(false);
      }
    }, 500);
  };

  return (
    <div style={{ minHeight: "100vh", background: "#020617", display: "flex", alignItems: "center", justifyContent: "center" }}>
      <GlobalStyles />
      <div style={{ animation: "fadeUp 0.6s ease", width: "100%", maxWidth: 420, padding: 16 }}>
        {/* Logo */}
        <div style={{ textAlign: "center", marginBottom: 40 }}>
          <div style={{ width: 64, height: 64, background: "linear-gradient(135deg, #6366f1, #8b5cf6)", borderRadius: 18, margin: "0 auto 16px", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 28 }}>📝</div>
          <h1 style={{ color: "#f1f5f9", fontSize: 28, fontWeight: 800, letterSpacing: -1 }}>ExamHub</h1>
          <p style={{ color: "#475569", fontSize: 14, marginTop: 4 }}>Online Assessment Platform</p>
        </div>

        {/* Card */}
        <div style={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 20, padding: 32 }}>
          <h2 style={{ color: "#f1f5f9", fontSize: 18, fontWeight: 700, marginBottom: 24 }}>Sign In</h2>

          <div style={{ marginBottom: 16 }}>
            <label style={{ display: "block", color: "#94a3b8", fontSize: 12, fontWeight: 600, marginBottom: 6, textTransform: "uppercase", letterSpacing: 0.5 }}>Username</label>
            <input
              value={username}
              onChange={e => { setUsername(e.target.value); setError(""); }}
              onKeyDown={e => e.key === "Enter" && handleLogin()}
              placeholder="Enter your username"
              style={{ width: "100%", padding: "12px 14px", background: "#1e293b", border: "1px solid #334155", borderRadius: 10, color: "#f1f5f9", fontSize: 14 }}
              onFocus={e => e.target.style.borderColor = "#6366f1"}
              onBlur={e => e.target.style.borderColor = "#334155"}
            />
          </div>

          <div style={{ marginBottom: 20 }}>
            <label style={{ display: "block", color: "#94a3b8", fontSize: 12, fontWeight: 600, marginBottom: 6, textTransform: "uppercase", letterSpacing: 0.5 }}>Password</label>
            <input
              type="password"
              value={password}
              onChange={e => { setPassword(e.target.value); setError(""); }}
              onKeyDown={e => e.key === "Enter" && handleLogin()}
              placeholder="Enter your password"
              style={{ width: "100%", padding: "12px 14px", background: "#1e293b", border: "1px solid #334155", borderRadius: 10, color: "#f1f5f9", fontSize: 14 }}
              onFocus={e => e.target.style.borderColor = "#6366f1"}
              onBlur={e => e.target.style.borderColor = "#334155"}
            />
          </div>

          {error && (
            <div style={{ background: "#450a0a", border: "1px solid #7f1d1d", borderRadius: 8, padding: "10px 12px", color: "#fca5a5", fontSize: 13, marginBottom: 16 }}>
              ⚠️ {error}
            </div>
          )}

          <button
            onClick={handleLogin}
            disabled={loading}
            style={{ width: "100%", padding: "13px", background: loading ? "#4338ca" : "linear-gradient(135deg, #6366f1, #8b5cf6)", border: "none", borderRadius: 10, color: "white", fontWeight: 700, fontSize: 15, cursor: loading ? "wait" : "pointer", transition: "opacity 0.2s" }}
          >
            {loading ? "Signing in..." : "Sign In →"}
          </button>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// EXAM SCREEN
// ============================================================
function ExamScreen({ user, questions, onSubmit }) {
  const [currentQ, setCurrentQ] = useState(0);
  const [answers, setAnswers] = useState({});
  const [timeLeft, setTimeLeft] = useState(TIME_PER_QUESTION);
  const [phase, setPhase] = useState("exam"); // "exam" | "review"
  const [flagged, setFlagged] = useState(new Set());
  const [submitting, setSubmitting] = useState(false);
  const timerRef = useRef(null);

  const q = questions[currentQ];

  const goNext = useCallback(() => {
    if (currentQ < questions.length - 1) {
      setCurrentQ(c => c + 1);
      setTimeLeft(TIME_PER_QUESTION);
    } else {
      setPhase("review");
    }
  }, [currentQ, questions.length]);

  useEffect(() => {
    if (phase !== "exam") return;
    clearInterval(timerRef.current);
    timerRef.current = setInterval(() => {
      setTimeLeft(t => {
        if (t <= 1) { clearInterval(timerRef.current); goNext(); return TIME_PER_QUESTION; }
        return t - 1;
      });
    }, 1000);
    return () => clearInterval(timerRef.current);
  }, [currentQ, phase, goNext]);

  const handleAnswer = (val) => setAnswers(a => ({ ...a, [q.id]: val }));

  const handleFinalSubmit = async () => {
    setSubmitting(true);
    clearInterval(timerRef.current);
    const score = calcScore(questions, answers);
    const total = questions.reduce((s, q) => s + q.marks, 0);
    const res = {
      username: user.username,
      name: user.name,
      score,
      total,
      answers,
      date: new Date().toISOString().split("T")[0],
    };
    // Save to Google Sheets
    try {
      await fetch(APPS_SCRIPT_URL, {
        method: "POST",
        mode: "no-cors",
        body: JSON.stringify(res),
        headers: { "Content-Type": "application/json" },
      });
    } catch (e) {
      console.warn("Could not save to Google Sheets:", e);
    }
    onSubmit(res);
  };

  // REVIEW SCREEN
  if (phase === "review") {
    return (
      <div style={{ minHeight: "100vh", background: "#020617", color: "#f1f5f9", padding: 24 }}>
        <GlobalStyles />
        <div style={{ maxWidth: 700, margin: "0 auto" }}>
          <div style={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 20, padding: 32, marginBottom: 20 }}>
            <h2 style={{ fontSize: 22, fontWeight: 800, marginBottom: 8 }}>📋 Review Your Answers</h2>
            <p style={{ color: "#64748b", marginBottom: 24 }}>Check everything before final submission.</p>
            <div style={{ display: "grid", gap: 10 }}>
              {questions.map((q, i) => (
                <div key={q.id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "12px 16px", background: answers[q.id] ? "#0c1a2e" : "#1a0a0a", border: `1px solid ${answers[q.id] ? "#1e3a5f" : "#450a0a"}`, borderRadius: 10 }}>
                  <div>
                    <span style={{ color: "#475569", fontSize: 12 }}>Q{i + 1} · {q.type === "mcq" ? "MCQ" : "Short Answer"} · {q.marks} mark{q.marks > 1 ? "s" : ""}</span>
                    <p style={{ fontSize: 13, color: "#cbd5e1", marginTop: 2 }}>{q.question.length > 60 ? q.question.slice(0, 60) + "…" : q.question}</p>
                  </div>
                  <div style={{ textAlign: "right", minWidth: 100 }}>
                    {answers[q.id]
                      ? <span style={{ color: "#22c55e", fontSize: 13, fontWeight: 600 }}>{answers[q.id]}</span>
                      : <span style={{ color: "#ef4444", fontSize: 12 }}>Not answered</span>}
                  </div>
                </div>
              ))}
            </div>
          </div>
          <div style={{ display: "flex", gap: 12 }}>
            <button
              onClick={() => { setPhase("exam"); setCurrentQ(0); setTimeLeft(TIME_PER_QUESTION); }}
              style={{ flex: 1, padding: 14, background: "#1e293b", border: "1px solid #334155", borderRadius: 12, color: "#94a3b8", fontWeight: 600, cursor: "pointer" }}>
              ← Go Back
            </button>
            <button
              onClick={handleFinalSubmit}
              disabled={submitting}
              style={{ flex: 2, padding: 14, background: submitting ? "#4338ca" : "linear-gradient(135deg, #6366f1, #8b5cf6)", border: "none", borderRadius: 12, color: "white", fontWeight: 700, fontSize: 15, cursor: submitting ? "wait" : "pointer" }}>
              {submitting ? "Submitting..." : "Submit Exam ✓"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // EXAM SCREEN
  return (
    <div style={{ minHeight: "100vh", background: "#020617", color: "#f1f5f9" }}>
      <GlobalStyles />
      {/* Header */}
      <div style={{ background: "#0f172a", borderBottom: "1px solid #1e293b", padding: "12px 24px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <div>
          <span style={{ color: "#475569", fontSize: 12 }}>Logged in as </span>
          <span style={{ color: "#818cf8", fontWeight: 600, fontSize: 13 }}>{user.name}</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 16 }}>
          <ProgressBar current={currentQ} total={questions.length} />
          <span style={{ color: "#475569", fontSize: 12 }}>{currentQ + 1}/{questions.length}</span>
        </div>
        <CircleTimer seconds={timeLeft} total={TIME_PER_QUESTION} />
      </div>

      {/* Question Card */}
      <div style={{ maxWidth: 680, margin: "40px auto", padding: "0 24px" }}>
        <div style={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 20, padding: 32, animation: "fadeUp 0.3s ease" }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 20 }}>
            <span style={{ background: "#1e293b", color: "#818cf8", padding: "4px 12px", borderRadius: 20, fontSize: 12, fontWeight: 700 }}>
              {q.type === "mcq" ? "🔘 Multiple Choice" : "✏️ Short Answer"} · {q.marks} mark{q.marks > 1 ? "s" : ""}
            </span>
            <button
              onClick={() => setFlagged(f => { const n = new Set(f); n.has(q.id) ? n.delete(q.id) : n.add(q.id); return n; })}
              style={{ background: flagged.has(q.id) ? "#7c2d12" : "#1e293b", border: "none", borderRadius: 8, padding: "4px 10px", color: flagged.has(q.id) ? "#fbbf24" : "#475569", cursor: "pointer", fontSize: 12 }}>
              {flagged.has(q.id) ? "🚩 Flagged" : "⚑ Flag"}
            </button>
          </div>

          <h2 style={{ fontSize: 20, fontWeight: 700, lineHeight: 1.5, marginBottom: 28, color: "#f1f5f9" }}>{q.question}</h2>

          {q.type === "mcq" ? (
            <div style={{ display: "grid", gap: 10 }}>
              {q.options.map((opt, i) => {
                const selected = answers[q.id] === opt;
                return (
                  <button key={i} onClick={() => handleAnswer(opt)}
                    style={{ width: "100%", padding: "14px 18px", background: selected ? "linear-gradient(135deg, #3730a3, #5b21b6)" : "#1e293b", border: `2px solid ${selected ? "#6366f1" : "#334155"}`, borderRadius: 12, color: selected ? "white" : "#94a3b8", textAlign: "left", cursor: "pointer", fontWeight: selected ? 700 : 400, transition: "all 0.15s", fontSize: 14, display: "flex", alignItems: "center", gap: 12 }}>
                    <span style={{ width: 24, height: 24, borderRadius: "50%", border: `2px solid ${selected ? "#818cf8" : "#475569"}`, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 11, flexShrink: 0, background: selected ? "#6366f1" : "transparent", color: selected ? "white" : "#64748b", fontWeight: 700 }}>
                      {String.fromCharCode(65 + i)}
                    </span>
                    {opt}
                  </button>
                );
              })}
            </div>
          ) : (
            <textarea
              value={answers[q.id] || ""}
              onChange={e => handleAnswer(e.target.value)}
              placeholder="Type your answer here..."
              rows={4}
              style={{ width: "100%", padding: 16, background: "#1e293b", border: "2px solid #334155", borderRadius: 12, color: "#f1f5f9", fontSize: 15, resize: "vertical", fontFamily: "inherit" }}
              onFocus={e => e.target.style.borderColor = "#6366f1"}
              onBlur={e => e.target.style.borderColor = "#334155"}
            />
          )}

          <div style={{ display: "flex", justifyContent: "space-between", marginTop: 28 }}>
            <button
              onClick={() => { if (currentQ > 0) { setCurrentQ(c => c - 1); setTimeLeft(TIME_PER_QUESTION); } }}
              disabled={currentQ === 0}
              style={{ padding: "12px 20px", background: "#1e293b", border: "1px solid #334155", borderRadius: 10, color: currentQ === 0 ? "#334155" : "#94a3b8", cursor: currentQ === 0 ? "default" : "pointer", fontWeight: 600, fontSize: 14 }}>
              ← Previous
            </button>
            <button
              onClick={goNext}
              style={{ padding: "12px 24px", background: "linear-gradient(135deg, #6366f1, #8b5cf6)", border: "none", borderRadius: 10, color: "white", fontWeight: 700, fontSize: 14, cursor: "pointer" }}>
              {currentQ < questions.length - 1 ? "Next →" : "Review Answers →"}
            </button>
          </div>
        </div>

        {/* Quick navigator */}
        <div style={{ marginTop: 20, background: "#0f172a", border: "1px solid #1e293b", borderRadius: 14, padding: 16 }}>
          <p style={{ color: "#475569", fontSize: 11, fontWeight: 600, marginBottom: 10, textTransform: "uppercase" }}>Quick Navigation</p>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {questions.map((qq, i) => (
              <button key={i}
                onClick={() => { setCurrentQ(i); setTimeLeft(TIME_PER_QUESTION); }}
                style={{ width: 32, height: 32, borderRadius: 8, border: `2px solid ${i === currentQ ? "#6366f1" : answers[qq.id] ? "#22c55e33" : "#1e293b"}`, background: i === currentQ ? "#6366f1" : answers[qq.id] ? "#052e16" : "#1e293b", color: i === currentQ ? "white" : answers[qq.id] ? "#4ade80" : "#475569", fontWeight: 700, fontSize: 12, cursor: "pointer", position: "relative" }}>
                {i + 1}
                {flagged.has(qq.id) && <span style={{ position: "absolute", top: -4, right: -4, width: 8, height: 8, background: "#f59e0b", borderRadius: "50%" }} />}
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

// ============================================================
// RESULT SCREEN
// ============================================================
function ResultScreen({ result, questions, onLogout }) {
  const pct = result.total > 0 ? result.score / result.total : 0;
  const grade = pct >= 0.9 ? "A" : pct >= 0.7 ? "B" : pct >= 0.5 ? "C" : "F";
  const gradeColor = { A: "#22c55e", B: "#6366f1", C: "#f59e0b", F: "#ef4444" }[grade];

  return (
    <div style={{ minHeight: "100vh", background: "#020617", color: "#f1f5f9", padding: 24 }}>
      <GlobalStyles />
      <div style={{ maxWidth: 680, margin: "0 auto" }}>
        {/* Score card */}
        <div style={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 20, padding: 32, textAlign: "center", marginBottom: 20, animation: "fadeUp 0.5s ease" }}>
          <div style={{ fontSize: 48, marginBottom: 12 }}>🎓</div>
          <h1 style={{ fontSize: 26, fontWeight: 800, marginBottom: 4 }}>Exam Complete!</h1>
          <p style={{ color: "#64748b", marginBottom: 28 }}>Well done, {result.name.split(" ")[0]}!</p>
          <DonutChart score={result.score} total={result.total} />
          <div style={{ marginTop: 20, display: "inline-block", background: gradeColor + "22", border: `2px solid ${gradeColor}`, borderRadius: 12, padding: "8px 24px" }}>
            <span style={{ color: gradeColor, fontSize: 20, fontWeight: 800 }}>Grade: {grade}</span>
          </div>
          <p style={{ color: "#475569", marginTop: 12, fontSize: 14 }}>{result.score} out of {result.total} marks</p>
        </div>

        {/* Answer review */}
        <div style={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 20, padding: 24, marginBottom: 16 }}>
          <h3 style={{ fontWeight: 700, marginBottom: 16, fontSize: 15 }}>Answer Review</h3>
          <div style={{ display: "grid", gap: 8 }}>
            {questions.map((q, i) => {
              const userAns = result.answers[q.id] || "";
              const correct = q.type === "mcq" ? userAns === q.answer : gradeShortAnswer(userAns, q.answer);
              return (
                <div key={q.id} style={{ padding: "12px 14px", background: correct ? "#052e16" : "#450a0a", border: `1px solid ${correct ? "#14532d" : "#7f1d1d"}`, borderRadius: 10 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", gap: 12 }}>
                    <div style={{ flex: 1 }}>
                      <span style={{ color: "#475569", fontSize: 11 }}>Q{i + 1}</span>
                      <p style={{ fontSize: 13, color: "#cbd5e1", marginTop: 2 }}>{q.question}</p>
                      <p style={{ fontSize: 12, color: "#94a3b8", marginTop: 4 }}>
                        Your answer: <span style={{ color: correct ? "#4ade80" : "#f87171", fontWeight: 600 }}>{userAns || "—"}</span>
                      </p>
                      {!correct && <p style={{ fontSize: 12, color: "#86efac", marginTop: 2 }}>Correct: <span style={{ fontWeight: 600 }}>{q.answer}</span></p>}
                    </div>
                    <span style={{ fontSize: 18 }}>{correct ? "✅" : "❌"}</span>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <button onClick={onLogout} style={{ width: "100%", padding: 14, background: "#1e293b", border: "1px solid #334155", borderRadius: 12, color: "#94a3b8", fontWeight: 600, cursor: "pointer", fontSize: 14 }}>
          Sign Out
        </button>
      </div>
    </div>
  );
}

// ============================================================
// ADMIN PANEL
// ============================================================
function AdminPanel({ onLogout }) {
  const [results, setResults] = useState([]);
  const [questions, setQuestions] = useState([]);
  const [activeTab, setActiveTab] = useState("overview");
  const [loadingData, setLoadingData] = useState(true);
  const [newQ, setNewQ] = useState({ type: "mcq", question: "", options: ["", "", "", ""], answer: "", marks: 2 });

  // Load results and questions from Google Sheets
  useEffect(() => {
    Promise.all([
      fetch(`${APPS_SCRIPT_URL}?type=results`).then(r => r.json()).catch(() => ({ data: [] })),
      fetch(`${APPS_SCRIPT_URL}?type=questions`).then(r => r.json()).catch(() => ({ data: FALLBACK_QUESTIONS })),
    ]).then(([rData, qData]) => {
      setResults(rData.data || []);
      const qs = (qData.data || FALLBACK_QUESTIONS).map(q => ({
        ...q,
        id: Number(q.id),
        marks: Number(q.marks),
        options: q.type === "mcq" ? [q.option_a, q.option_b, q.option_c, q.option_d].filter(Boolean) : undefined,
      }));
      setQuestions(qs);
      setLoadingData(false);
    });
  }, []);

  const avg = results.length ? Math.round(results.reduce((s, r) => s + (Number(r.score) / Number(r.total) * 100), 0) / results.length) : 0;
  const passed = results.filter(r => Number(r.score) / Number(r.total) >= 0.5).length;

  const tabs = ["overview", "students", "questions"];

  return (
    <div style={{ minHeight: "100vh", background: "#020617", color: "#f1f5f9" }}>
      <GlobalStyles />
      {/* Header */}
      <div style={{ background: "#0f172a", borderBottom: "1px solid #1e293b", padding: "14px 28px", display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
          <div style={{ width: 36, height: 36, background: "linear-gradient(135deg, #6366f1, #8b5cf6)", borderRadius: 10, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 18 }}>📝</div>
          <div>
            <h1 style={{ fontWeight: 800, fontSize: 16 }}>ExamHub Admin</h1>
            <p style={{ color: "#475569", fontSize: 11 }}>Professor Dashboard</p>
          </div>
        </div>
        <button onClick={onLogout} style={{ padding: "8px 16px", background: "#1e293b", border: "1px solid #334155", borderRadius: 8, color: "#94a3b8", fontSize: 13, cursor: "pointer" }}>
          Sign Out
        </button>
      </div>

      {/* Tabs */}
      <div style={{ borderBottom: "1px solid #1e293b", padding: "0 28px", display: "flex", gap: 4 }}>
        {tabs.map(t => (
          <button key={t} onClick={() => setActiveTab(t)}
            style={{ padding: "12px 16px", background: "none", border: "none", borderBottom: `2px solid ${activeTab === t ? "#6366f1" : "transparent"}`, color: activeTab === t ? "#818cf8" : "#475569", cursor: "pointer", fontWeight: activeTab === t ? 700 : 400, fontSize: 13, textTransform: "capitalize", transition: "all 0.2s" }}>
            {t === "overview" ? "📊 Overview" : t === "students" ? "👥 Students" : "❓ Questions"}
          </button>
        ))}
      </div>

      <div style={{ padding: 28, maxWidth: 1000, margin: "0 auto" }}>
        {loadingData && <p style={{ color: "#475569", textAlign: "center", padding: 40 }}>Loading data from Google Sheets...</p>}

        {/* OVERVIEW */}
        {!loadingData && activeTab === "overview" && (
          <div style={{ animation: "fadeUp 0.3s ease" }}>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))", gap: 16, marginBottom: 28 }}>
              {[
                { label: "Total Students", value: results.length, icon: "👥", color: "#6366f1" },
                { label: "Average Score", value: avg + "%", icon: "📈", color: "#06b6d4" },
                { label: "Pass Rate", value: results.length ? Math.round(passed / results.length * 100) + "%" : "—", icon: "✅", color: "#22c55e" },
                { label: "Questions", value: questions.length, icon: "❓", color: "#f59e0b" },
              ].map((s, i) => (
                <div key={i} style={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 14, padding: 20 }}>
                  <div style={{ fontSize: 24, marginBottom: 8 }}>{s.icon}</div>
                  <div style={{ fontSize: 26, fontWeight: 800, color: s.color }}>{s.value}</div>
                  <div style={{ color: "#475569", fontSize: 12, marginTop: 2 }}>{s.label}</div>
                </div>
              ))}
            </div>

            {results.length > 0 && (
              <>
                <div style={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 16, padding: 24, marginBottom: 20 }}>
                  <h3 style={{ fontWeight: 700, marginBottom: 20, fontSize: 15 }}>Student Performance Chart</h3>
                  <BarChart results={results.map(r => ({ ...r, score: Number(r.score), total: Number(r.total) }))} />
                </div>

                <div style={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 16, padding: 24 }}>
                  <h3 style={{ fontWeight: 700, marginBottom: 16, fontSize: 15 }}>Score Breakdown</h3>
                  {results.map((r, i) => {
                    const pct = Math.round(Number(r.score) / Number(r.total) * 100);
                    const color = pct >= 70 ? "#22c55e" : pct >= 50 ? "#f59e0b" : "#ef4444";
                    return (
                      <div key={i} style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 12 }}>
                        <span style={{ width: 110, fontSize: 13, color: "#94a3b8", flexShrink: 0 }}>{r.name ? r.name.split(" ")[0] : r.username}</span>
                        <div style={{ flex: 1, height: 8, background: "#1e293b", borderRadius: 4, overflow: "hidden" }}>
                          <div style={{ width: pct + "%", height: "100%", background: color, borderRadius: 4, transition: "width 0.8s ease" }} />
                        </div>
                        <span style={{ width: 40, fontSize: 12, color, fontWeight: 700, textAlign: "right" }}>{pct}%</span>
                      </div>
                    );
                  })}
                </div>
              </>
            )}

            {results.length === 0 && (
              <div style={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 16, padding: 40, textAlign: "center" }}>
                <p style={{ fontSize: 32, marginBottom: 12 }}>📭</p>
                <p style={{ color: "#475569" }}>No exam results yet. Students haven't taken the exam.</p>
              </div>
            )}
          </div>
        )}

        {/* STUDENTS */}
        {!loadingData && activeTab === "students" && (
          <div style={{ animation: "fadeUp 0.3s ease" }}>
            <h2 style={{ fontWeight: 700, marginBottom: 20 }}>Student Results ({results.length})</h2>
            {results.length === 0 ? (
              <div style={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 16, padding: 40, textAlign: "center" }}>
                <p style={{ color: "#475569" }}>No results yet.</p>
              </div>
            ) : (
              <div style={{ display: "grid", gap: 12 }}>
                {results.map((r, i) => {
                  const pct = Math.round(Number(r.score) / Number(r.total) * 100);
                  const grade = pct >= 90 ? "A" : pct >= 70 ? "B" : pct >= 50 ? "C" : "F";
                  const gc = { A: "#22c55e", B: "#6366f1", C: "#f59e0b", F: "#ef4444" }[grade];
                  return (
                    <div key={i} style={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 14, padding: 20, display: "flex", justifyContent: "space-between", alignItems: "center", gap: 16 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 14 }}>
                        <div style={{ width: 44, height: 44, borderRadius: 12, background: `linear-gradient(135deg, ${gc}44, ${gc}22)`, border: `2px solid ${gc}44`, display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 800, fontSize: 18, color: gc }}>
                          {(r.name || r.username || "?")[0].toUpperCase()}
                        </div>
                        <div>
                          <p style={{ fontWeight: 700, fontSize: 14 }}>{r.name || r.username}</p>
                          <p style={{ color: "#475569", fontSize: 12 }}>@{r.username} · {r.date}</p>
                        </div>
                      </div>
                      <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
                        <div style={{ textAlign: "center" }}>
                          <p style={{ fontWeight: 800, fontSize: 20, color: gc }}>{r.score}<span style={{ color: "#475569", fontSize: 13 }}>/{r.total}</span></p>
                          <p style={{ color: "#475569", fontSize: 11 }}>marks</p>
                        </div>
                        <div style={{ background: gc + "22", border: `2px solid ${gc}44`, borderRadius: 10, padding: "6px 14px", textAlign: "center" }}>
                          <p style={{ color: gc, fontWeight: 800, fontSize: 18 }}>{grade}</p>
                          <p style={{ color: gc + "99", fontSize: 10 }}>{pct}%</p>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* QUESTIONS */}
        {!loadingData && activeTab === "questions" && (
          <div style={{ animation: "fadeUp 0.3s ease" }}>
            <h2 style={{ fontWeight: 700, marginBottom: 20 }}>Question Bank ({questions.length} questions)</h2>

            {/* Add question form */}
            <div style={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 16, padding: 24, marginBottom: 24 }}>
              <h3 style={{ fontWeight: 700, marginBottom: 16, fontSize: 14, color: "#818cf8" }}>➕ Add New Question</h3>
              <div style={{ display: "grid", gap: 12 }}>
                <div style={{ display: "flex", gap: 12 }}>
                  <select value={newQ.type} onChange={e => setNewQ(q => ({ ...q, type: e.target.value }))}
                    style={{ flex: 1, padding: "10px 12px", background: "#1e293b", border: "1px solid #334155", borderRadius: 8, color: "#f1f5f9", fontSize: 13 }}>
                    <option value="mcq">Multiple Choice</option>
                    <option value="short">Short Answer</option>
                  </select>
                  <input type="number" value={newQ.marks} min={1} max={10}
                    onChange={e => setNewQ(q => ({ ...q, marks: parseInt(e.target.value) || 1 }))}
                    placeholder="Marks"
                    style={{ width: 80, padding: "10px 12px", background: "#1e293b", border: "1px solid #334155", borderRadius: 8, color: "#f1f5f9", fontSize: 13 }} />
                </div>
                <input value={newQ.question} onChange={e => setNewQ(q => ({ ...q, question: e.target.value }))}
                  placeholder="Question text..."
                  style={{ width: "100%", padding: "10px 12px", background: "#1e293b", border: "1px solid #334155", borderRadius: 8, color: "#f1f5f9", fontSize: 13 }} />
                {newQ.type === "mcq" && newQ.options.map((opt, i) => (
                  <input key={i} value={opt}
                    onChange={e => setNewQ(q => ({ ...q, options: q.options.map((o, j) => j === i ? e.target.value : o) }))}
                    placeholder={`Option ${String.fromCharCode(65 + i)}`}
                    style={{ width: "100%", padding: "9px 12px", background: "#1e293b", border: "1px solid #334155", borderRadius: 8, color: "#f1f5f9", fontSize: 13 }} />
                ))}
                <input value={newQ.answer} onChange={e => setNewQ(q => ({ ...q, answer: e.target.value }))}
                  placeholder="Correct answer (must match exactly)..."
                  style={{ width: "100%", padding: "10px 12px", background: "#0d2218", border: "1px solid #14532d", borderRadius: 8, color: "#4ade80", fontSize: 13, fontWeight: 600 }} />
                <button
                  onClick={() => {
                    if (!newQ.question.trim() || !newQ.answer.trim()) return;
                    const entry = { ...newQ, id: Date.now(), options: newQ.type === "mcq" ? [...newQ.options] : undefined };
                    setQuestions(qs => [...qs, entry]);
                    setNewQ({ type: "mcq", question: "", options: ["", "", "", ""], answer: "", marks: 2 });
                  }}
                  style={{ padding: "11px", background: "linear-gradient(135deg, #6366f1, #8b5cf6)", border: "none", borderRadius: 8, color: "white", fontWeight: 700, cursor: "pointer", fontSize: 14 }}>
                  Add Question
                </button>
              </div>
            </div>

            {/* Question list */}
            <div style={{ display: "grid", gap: 10 }}>
              {questions.map((q, i) => (
                <div key={q.id} style={{ background: "#0f172a", border: "1px solid #1e293b", borderRadius: 12, padding: 16, display: "flex", justifyContent: "space-between", alignItems: "flex-start" }}>
                  <div style={{ flex: 1 }}>
                    <div style={{ display: "flex", gap: 8, marginBottom: 6 }}>
                      <span style={{ background: q.type === "mcq" ? "#1e1b4b" : "#0c2a1a", color: q.type === "mcq" ? "#818cf8" : "#4ade80", padding: "2px 8px", borderRadius: 4, fontSize: 11, fontWeight: 600 }}>
                        {q.type === "mcq" ? "MCQ" : "Short"}
                      </span>
                      <span style={{ color: "#475569", fontSize: 11 }}>{q.marks} mark{q.marks > 1 ? "s" : ""}</span>
                    </div>
                    <p style={{ color: "#e2e8f0", fontSize: 13 }}>Q{i + 1}. {q.question}</p>
                    <p style={{ color: "#4ade80", fontSize: 12, marginTop: 4 }}>✓ {q.answer}</p>
                  </div>
                  <button onClick={() => setQuestions(qs => qs.filter(qq => qq.id !== q.id))}
                    style={{ background: "none", border: "none", color: "#475569", cursor: "pointer", fontSize: 18, padding: 4, lineHeight: 1 }}>✕</button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ============================================================
// ROOT APP — all state lives here
// ============================================================
export default function App() {
  const [screen, setScreen] = useState("loading"); // loading | login | exam | result | admin
  const [user, setUser] = useState(null);
  const [result, setResult] = useState(null);
  const [questions, setQuestions] = useState([]);
  const [users, setUsers] = useState([]);

  // Load users + questions from Google Sheets on startup
  useEffect(() => {
    Promise.all([
      fetch(`${APPS_SCRIPT_URL}?type=users`).then(r => r.json()).catch(() => ({ data: FALLBACK_USERS })),
      fetch(`${APPS_SCRIPT_URL}?type=questions`).then(r => r.json()).catch(() => ({ data: FALLBACK_QUESTIONS })),
    ]).then(([uData, qData]) => {
      const loadedUsers = (uData.data && uData.data.length > 0) ? uData.data : FALLBACK_USERS;
      const loadedQuestions = (qData.data && qData.data.length > 0)
        ? qData.data.map(q => ({
            ...q,
            id: Number(q.id),
            marks: Number(q.marks),
            options: q.type === "mcq" ? [q.option_a, q.option_b, q.option_c, q.option_d].filter(Boolean) : undefined,
          }))
        : FALLBACK_QUESTIONS;
      setUsers(loadedUsers);
      setQuestions(loadedQuestions);
      setScreen("login");
    });
  }, []);

  const handleLogin = (u) => {
    setUser(u);
    setScreen(u.role === "admin" ? "admin" : "exam");
  };

  const handleSubmit = (res) => {
    setResult(res);
    setScreen("result");
  };

  const handleLogout = () => {
    setUser(null);
    setResult(null);
    setScreen("login");
  };

  if (screen === "loading") return <LoadingScreen message="Connecting to ExamHub..." />;
  if (screen === "login")   return <LoginScreen onLogin={handleLogin} users={users} />;
  if (screen === "exam")    return <ExamScreen user={user} questions={questions} onSubmit={handleSubmit} />;
  if (screen === "result")  return <ResultScreen result={result} questions={questions} onLogout={handleLogout} />;
  if (screen === "admin")   return <AdminPanel onLogout={handleLogout} />;
}