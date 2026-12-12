/**
 * NTS Mock Test – Backend Server  v3
 * Stack : Node.js (v22.5+) + Express + node:sqlite (zero native deps)
 * Run   : node server.js
 * Env   : PORT (default 3000)  |  JWT_SECRET (change in production!)
 */
"use strict";

const { DatabaseSync } = require("node:sqlite");
const express  = require("express");
const path     = require("path");
const bcrypt   = require("bcryptjs");
const jwt      = require("jsonwebtoken");
const multer   = require("multer");

/* ─── Config ─────────────────────────────────────────────────────────────── */
const PORT       = process.env.PORT || 3000;
const JWT_SECRET = process.env.JWT_SECRET || "nts-dev-secret-change-in-production";

/* ─── Database ───────────────────────────────────────────────────────────── */
const db = new DatabaseSync(path.join(__dirname, "nts.db"));
db.exec("PRAGMA journal_mode=WAL");
db.exec("PRAGMA foreign_keys=ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    roll_no    TEXT    UNIQUE NOT NULL COLLATE NOCASE,
    name       TEXT    NOT NULL,
    password   TEXT    NOT NULL,
    role       TEXT    NOT NULL DEFAULT 'student' CHECK(role IN ('student','admin')),
    created_at TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
  );

  CREATE TABLE IF NOT EXISTS subjects (
    id   INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT UNIQUE NOT NULL,
    ord  INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS test_config (
    id           INTEGER PRIMARY KEY DEFAULT 1,
    title        TEXT    NOT NULL DEFAULT 'NTS General Mock Test',
    total_q      INTEGER NOT NULL DEFAULT 100,
    duration_min INTEGER NOT NULL DEFAULT 90,
    per_subject  TEXT    NOT NULL DEFAULT '{}',
    updated_at   TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
  );

  CREATE TABLE IF NOT EXISTS mcqs (
    id       INTEGER PRIMARY KEY AUTOINCREMENT,
    subject  TEXT NOT NULL,
    question TEXT NOT NULL,
    opt_a    TEXT NOT NULL,
    opt_b    TEXT NOT NULL,
    opt_c    TEXT NOT NULL,
    opt_d    TEXT NOT NULL,
    answer   INTEGER NOT NULL CHECK(answer IN (0,1,2,3))
  );

  CREATE TABLE IF NOT EXISTS attempts (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       INTEGER NOT NULL REFERENCES users(id),
    test_date     TEXT    NOT NULL,
    start_time    TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    end_time      TEXT,
    status        TEXT    NOT NULL DEFAULT 'active' CHECK(status IN ('active','submitted')),
    submit_reason TEXT,
    score         INTEGER,
    total         INTEGER,
    pct           REAL,
    correct       INTEGER,
    wrong         INTEGER,
    unattempted   INTEGER,
    mcq_order     TEXT,
    UNIQUE(user_id, test_date)
  );

  CREATE TABLE IF NOT EXISTS answers (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    attempt_id INTEGER NOT NULL REFERENCES attempts(id),
    mcq_id     INTEGER NOT NULL REFERENCES mcqs(id),
    chosen     INTEGER NOT NULL CHECK(chosen IN (0,1,2,3)),
    locked_at  TEXT    NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    UNIQUE(attempt_id, mcq_id)
  );
`);

/* ─── Seed: admin (only if no admin exists) ──────────────────────────────── */
if (!db.prepare("SELECT 1 FROM users WHERE role='admin' LIMIT 1").get()) {
  db.prepare("INSERT OR IGNORE INTO users (roll_no,name,password,role) VALUES (?,?,?,?)")
    .run("admin", "Admin", bcrypt.hashSync("admin@789", 10), "admin");
  console.log("Default admin created: roll_no=admin  password=admin@789");
}

/* ─── Seed: test_config row ──────────────────────────────────────────────── */
if (!db.prepare("SELECT 1 FROM test_config WHERE id=1").get())
  db.prepare("INSERT INTO test_config (id) VALUES (1)").run();

/* ─── Seed: default subjects ─────────────────────────────────────────────── */
if (db.prepare("SELECT COUNT(*) AS n FROM subjects").get().n === 0) {
  const ins = db.prepare("INSERT OR IGNORE INTO subjects (name,ord) VALUES (?,?)");
  ["Mathematics","English Comprehension","Computer","Communication Skills",
   "IQ Level","Islamiyat","Geography","Everyday Science","Pak Studies"]
    .forEach((s,i) => ins.run(s, i));
}

/* ─── Express ────────────────────────────────────────────────────────────── */
const app = express();
app.use(express.json());
app.use(express.static(__dirname));

/* ─── Middleware ─────────────────────────────────────────────────────────── */
function auth(req, res, next) {
  const h = req.headers.authorization || "";
  // Also accept ?token= query param (used for browser file downloads)
  const t = h.startsWith("Bearer ") ? h.slice(7) : (req.query.token || null);
  if (!t) return res.status(401).json({ error: "Not authenticated." });
  try { req.user = jwt.verify(t, JWT_SECRET); next(); }
  catch { res.status(401).json({ error: "Token invalid or expired." }); }
}
function adminOnly(req, res, next) {
  if (req.user?.role !== "admin") return res.status(403).json({ error: "Admin only." });
  next();
}
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 5*1024*1024 } });

/* ─── Helpers ────────────────────────────────────────────────────────────── */
const today = () => new Date().toISOString().slice(0, 10);

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function elapsedMinutes(iso) {
  return (Date.now() - new Date(iso).getTime()) / 60000;
}

function parseCSVLine(line) {
  const fields = []; let cur = "", inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i+1] === '"') { cur += '"'; i++; }
      else if (ch === '"') inQ = false;
      else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ',') { fields.push(cur); cur = ""; }
    else cur += ch;
  }
  fields.push(cur);
  return fields.map(f => f.trim());
}

const getConfig = () => db.prepare("SELECT * FROM test_config WHERE id=1").get();

/* ══════════════════════════════════════════════════════════════════════════
   AUTH
══════════════════════════════════════════════════════════════════════════ */

app.post("/api/login", (req, res) => {
  const { roll_no, password } = req.body;
  if (!roll_no || !password)
    return res.status(400).json({ error: "Roll no. and password required." });
  const user = db.prepare("SELECT * FROM users WHERE roll_no=?").get(roll_no.trim());
  if (!user || !bcrypt.compareSync(password, user.password))
    return res.status(401).json({ error: "Roll no. or password is incorrect." });
  const token = jwt.sign(
    { id: user.id, roll_no: user.roll_no, name: user.name, role: user.role },
    JWT_SECRET, { expiresIn: "8h" }
  );
  res.json({ token, roll_no: user.roll_no, name: user.name, role: user.role });
});

/* ── Anyone can change their own password (student or admin) ── */
app.post("/api/change-password", auth, (req, res) => {
  const { current_password, new_password } = req.body;
  if (!current_password || !new_password)
    return res.status(400).json({ error: "current_password and new_password required." });
  if (new_password.length < 4)
    return res.status(400).json({ error: "New password must be at least 4 characters." });
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.user.id);
  if (!bcrypt.compareSync(current_password, user.password))
    return res.status(401).json({ error: "Current password is wrong." });
  db.prepare("UPDATE users SET password=? WHERE id=?")
    .run(bcrypt.hashSync(new_password, 10), req.user.id);
  res.json({ success: true });
});

/* ── Admin: force-reset any user's password (no current password needed) ── */
app.post("/api/admin/reset-password", auth, adminOnly, (req, res) => {
  const { user_id, new_password } = req.body;
  if (!user_id || !new_password)
    return res.status(400).json({ error: "user_id and new_password required." });
  if (new_password.length < 4)
    return res.status(400).json({ error: "Password must be at least 4 characters." });
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(user_id);
  if (!user) return res.status(404).json({ error: "User not found." });
  db.prepare("UPDATE users SET password=? WHERE id=?")
    .run(bcrypt.hashSync(new_password, 10), user_id);
  res.json({ success: true });
});

/* ══════════════════════════════════════════════════════════════════════════
   TEST CONFIG
══════════════════════════════════════════════════════════════════════════ */

app.get("/api/config", (req, res) => {
  const cfg = getConfig();
  res.json({
    title:        cfg.title,
    total_q:      cfg.total_q,
    duration_min: cfg.duration_min,
    per_subject:  JSON.parse(cfg.per_subject)
  });
});

app.put("/api/admin/config", auth, adminOnly, (req, res) => {
  const { title, total_q, duration_min, per_subject } = req.body;
  const cur = getConfig();
  db.prepare(`UPDATE test_config SET title=?,total_q=?,duration_min=?,per_subject=?,
    updated_at=strftime('%Y-%m-%dT%H:%M:%SZ','now') WHERE id=1`).run(
    title        ?? cur.title,
    total_q      ?? cur.total_q,
    duration_min ?? cur.duration_min,
    JSON.stringify(per_subject ?? JSON.parse(cur.per_subject))
  );
  res.json({ success: true });
});

/* ══════════════════════════════════════════════════════════════════════════
   SUBJECTS
══════════════════════════════════════════════════════════════════════════ */

app.get("/api/subjects", (req, res) => {
  res.json(db.prepare("SELECT * FROM subjects ORDER BY ord,name").all());
});

app.post("/api/admin/subjects", auth, adminOnly, (req, res) => {
  const { name } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: "Subject name required." });
  try {
    const maxOrd = db.prepare("SELECT MAX(ord) AS m FROM subjects").get().m ?? 0;
    const info = db.prepare("INSERT INTO subjects (name,ord) VALUES (?,?)").run(name.trim(), maxOrd+1);
    res.json({ id: info.lastInsertRowid });
  } catch(e) {
    if (e.message.includes("UNIQUE")) return res.status(409).json({ error: "Subject already exists." });
    throw e;
  }
});

app.put("/api/admin/subjects/:id", auth, adminOnly, (req, res) => {
  const { name } = req.body;
  if (!name?.trim()) return res.status(400).json({ error: "New name required." });
  const existing = db.prepare("SELECT * FROM subjects WHERE id=?").get(req.params.id);
  if (!existing) return res.status(404).json({ error: "Subject not found." });
  try {
    db.prepare("UPDATE subjects SET name=? WHERE id=?").run(name.trim(), req.params.id);
    db.prepare("UPDATE mcqs SET subject=? WHERE subject=?").run(name.trim(), existing.name);
    res.json({ success: true });
  } catch(e) {
    if (e.message.includes("UNIQUE")) return res.status(409).json({ error: "Name already in use." });
    throw e;
  }
});

app.delete("/api/admin/subjects/:id", auth, adminOnly, (req, res) => {
  const sub = db.prepare("SELECT * FROM subjects WHERE id=?").get(req.params.id);
  if (!sub) return res.status(404).json({ error: "Subject not found." });
  const inUse = db.prepare("SELECT COUNT(*) AS n FROM mcqs WHERE subject=?").get(sub.name).n;
  if (inUse > 0)
    return res.status(409).json({ error: `Cannot delete — ${inUse} MCQ(s) still use this subject.` });
  db.prepare("DELETE FROM subjects WHERE id=?").run(req.params.id);
  res.json({ success: true });
});

/* ══════════════════════════════════════════════════════════════════════════
   ATTEMPT
══════════════════════════════════════════════════════════════════════════ */

app.get("/api/attempt/status", auth, (req, res) => {
  const attempt = db.prepare("SELECT * FROM attempts WHERE user_id=? AND test_date=?")
    .get(req.user.id, today());
  if (!attempt) return res.json({ status: "none" });
  if (attempt.status === "submitted")
    return res.json({ status: "submitted", attempt_id: attempt.id });
  const cfg = getConfig();
  if (elapsedMinutes(attempt.start_time) >= cfg.duration_min) {
    db.prepare("UPDATE attempts SET status='submitted',end_time=strftime('%Y-%m-%dT%H:%M:%SZ','now'),submit_reason='Time ran out (server)' WHERE id=?")
      .run(attempt.id);
    scoreAttempt(attempt.id);
    return res.json({ status: "submitted", attempt_id: attempt.id });
  }
  res.json({ status: "active", attempt_id: attempt.id });
});

app.post("/api/attempt/start", auth, (req, res) => {
  if (req.user.role === "admin") return res.status(403).json({ error: "Admins cannot take tests." });
  const cfg = getConfig();
  const existing = db.prepare("SELECT * FROM attempts WHERE user_id=? AND test_date=?")
    .get(req.user.id, today());

  if (existing) {
    if (existing.status === "submitted")
      return res.status(409).json({ error: "You have already submitted today's test.", attempt_id: existing.id });
    const secondsLeft = Math.max(0, (cfg.duration_min*60) - Math.floor(elapsedMinutes(existing.start_time)*60));
    const order = JSON.parse(existing.mcq_order);
    const ph = order.map(()=>"?").join(",");
    const rows = db.prepare(`SELECT id,subject,question,opt_a,opt_b,opt_c,opt_d FROM mcqs WHERE id IN (${ph})`).all(...order);
    const map = Object.fromEntries(rows.map(m=>[m.id,m]));
    const questions = order.map(id=>map[id]).filter(Boolean);
    const locked = db.prepare("SELECT mcq_id,chosen FROM answers WHERE attempt_id=?").all(existing.id);
    const lockedMap = Object.fromEntries(locked.map(a=>[a.mcq_id,a.chosen]));
    return res.json({ attempt_id: existing.id, seconds_left: secondsLeft, questions, locked_answers: lockedMap, cfg: { title: cfg.title, duration_min: cfg.duration_min } });
  }

  const perSubject = JSON.parse(cfg.per_subject);
  let pool = [];
  if (Object.keys(perSubject).length > 0) {
    for (const [subj, count] of Object.entries(perSubject)) {
      const qs = db.prepare("SELECT id,subject,question,opt_a,opt_b,opt_c,opt_d FROM mcqs WHERE subject=?").all(subj);
      pool = pool.concat(shuffle(qs).slice(0, count));
    }
  } else {
    const all = db.prepare("SELECT id,subject,question,opt_a,opt_b,opt_c,opt_d FROM mcqs").all();
    pool = shuffle(all).slice(0, cfg.total_q);
  }
  if (!pool.length) return res.status(400).json({ error: "No questions in the database yet." });

  const finalQ = shuffle(pool);
  const order = finalQ.map(m=>m.id);
  db.prepare("INSERT INTO attempts (user_id,test_date,start_time,mcq_order) VALUES (?,?,strftime('%Y-%m-%dT%H:%M:%SZ','now'),?)")
    .run(req.user.id, today(), JSON.stringify(order));
  const attempt = db.prepare("SELECT * FROM attempts WHERE user_id=? AND test_date=?").get(req.user.id, today());
  res.json({ attempt_id: attempt.id, seconds_left: cfg.duration_min*60, questions: finalQ, locked_answers: {}, cfg: { title: cfg.title, duration_min: cfg.duration_min } });
});

app.post("/api/attempt/answer", auth, (req, res) => {
  const { attempt_id, mcq_id, chosen } = req.body;
  if (attempt_id==null||mcq_id==null||chosen==null)
    return res.status(400).json({ error: "attempt_id, mcq_id, chosen required." });
  if (![0,1,2,3].includes(Number(chosen)))
    return res.status(400).json({ error: "chosen must be 0–3." });
  const attempt = db.prepare("SELECT * FROM attempts WHERE id=? AND user_id=?").get(attempt_id, req.user.id);
  if (!attempt) return res.status(404).json({ error: "Attempt not found." });
  if (attempt.status==="submitted") return res.status(409).json({ error: "Test already submitted." });
  const cfg = getConfig();
  if (elapsedMinutes(attempt.start_time) >= cfg.duration_min)
    return res.status(410).json({ error: "Time is up. Answer not accepted." });
  try {
    db.prepare("INSERT INTO answers (attempt_id,mcq_id,chosen) VALUES (?,?,?)").run(attempt_id, mcq_id, Number(chosen));
    res.json({ locked: true });
  } catch(e) {
    if (e.message.includes("UNIQUE constraint"))
      return res.status(409).json({ error: "Already answered and locked." });
    throw e;
  }
});

app.post("/api/attempt/submit", auth, (req, res) => {
  const { attempt_id, reason } = req.body;
  const attempt = db.prepare("SELECT * FROM attempts WHERE id=? AND user_id=?").get(attempt_id, req.user.id);
  if (!attempt) return res.status(404).json({ error: "Attempt not found." });
  if (attempt.status==="submitted") return res.json(buildResult(attempt));
  db.prepare("UPDATE attempts SET status='submitted',end_time=strftime('%Y-%m-%dT%H:%M:%SZ','now'),submit_reason=? WHERE id=?")
    .run(reason||"Submitted", attempt_id);
  res.json(scoreAttempt(attempt_id));
});

app.get("/api/result/:id", auth, (req, res) => {
  const attempt = db.prepare("SELECT * FROM attempts WHERE id=?").get(req.params.id);
  if (!attempt) return res.status(404).json({ error: "Result not found." });
  if (req.user.role!=="admin" && attempt.user_id!==req.user.id)
    return res.status(403).json({ error: "Access denied." });
  res.json(buildResult(attempt));
});

/* ══════════════════════════════════════════════════════════════════════════
   ADMIN – STUDENTS
══════════════════════════════════════════════════════════════════════════ */

app.get("/api/admin/students", auth, adminOnly, (req, res) => {
  res.json(db.prepare("SELECT id,roll_no,name,role,created_at FROM users ORDER BY id DESC").all());
});

app.post("/api/admin/students", auth, adminOnly, (req, res) => {
  const { roll_no, name, password } = req.body;
  if (!roll_no||!name||!password) return res.status(400).json({ error: "roll_no, name, password required." });
  try {
    db.prepare("INSERT INTO users (roll_no,name,password,role) VALUES (?,?,?,'student')")
      .run(roll_no.trim(), name.trim(), bcrypt.hashSync(password, 10));
    res.json({ success: true });
  } catch(e) {
    if (e.message.includes("UNIQUE")) return res.status(409).json({ error: "Roll no. already exists." });
    throw e;
  }
});

app.put("/api/admin/students/:id", auth, adminOnly, (req, res) => {
  const { name, roll_no, password } = req.body;
  const user = db.prepare("SELECT * FROM users WHERE id=?").get(req.params.id);
  if (!user) return res.status(404).json({ error: "User not found." });
  const newName   = name?.trim()    || user.name;
  const newRollNo = roll_no?.trim() || user.roll_no;
  const newPwHash = password ? bcrypt.hashSync(password, 10) : user.password;
  try {
    db.prepare("UPDATE users SET name=?,roll_no=?,password=? WHERE id=?")
      .run(newName, newRollNo, newPwHash, req.params.id);
    res.json({ success: true });
  } catch(e) {
    if (e.message.includes("UNIQUE")) return res.status(409).json({ error: "Roll no. already in use." });
    throw e;
  }
});

app.delete("/api/admin/students/:id", auth, adminOnly, (req, res) => {
  db.prepare("DELETE FROM users WHERE id=? AND role='student'").run(req.params.id);
  res.json({ success: true });
});

app.post("/api/admin/students/csv", auth, adminOnly, upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded." });
  const lines = req.file.buffer.toString("utf8").split(/\r?\n/).filter(l=>l.trim());
  const ins = db.prepare("INSERT OR IGNORE INTO users (roll_no,name,password,role) VALUES (?,?,?,'student')");
  let inserted=0, skipped=0;
  for (const line of lines) {
    const [roll_no,name,password] = parseCSVLine(line);
    if (!roll_no||!name||!password){skipped++;continue;}
    if (roll_no.toLowerCase()==="roll_no") continue;
    const info = ins.run(roll_no.trim(), name.trim(), bcrypt.hashSync(password, 10));
    info.changes ? inserted++ : skipped++;
  }
  res.json({ inserted, skipped });
});

/* ══════════════════════════════════════════════════════════════════════════
   ADMIN – MCQs
══════════════════════════════════════════════════════════════════════════ */

app.get("/api/admin/mcqs", auth, adminOnly, (req, res) => {
  res.json(db.prepare("SELECT * FROM mcqs ORDER BY subject,id").all());
});

app.post("/api/admin/mcqs", auth, adminOnly, (req, res) => {
  const { subject,question,opt_a,opt_b,opt_c,opt_d,answer } = req.body;
  if (!subject||!question||!opt_a||!opt_b||!opt_c||!opt_d||answer==null)
    return res.status(400).json({ error: "All fields required." });
  if (![0,1,2,3].includes(Number(answer)))
    return res.status(400).json({ error: "answer must be 0–3." });
  const info = db.prepare("INSERT INTO mcqs (subject,question,opt_a,opt_b,opt_c,opt_d,answer) VALUES (?,?,?,?,?,?,?)")
    .run(subject,question,opt_a,opt_b,opt_c,opt_d,Number(answer));
  res.json({ id: info.lastInsertRowid });
});

app.delete("/api/admin/mcqs/:id", auth, adminOnly, (req, res) => {
  db.prepare("DELETE FROM mcqs WHERE id=?").run(req.params.id);
  res.json({ success: true });
});

app.post("/api/admin/mcqs/csv", auth, adminOnly, upload.single("file"), (req, res) => {
  if (!req.file) return res.status(400).json({ error: "No file uploaded." });
  const lines = req.file.buffer.toString("utf8").split(/\r?\n/).filter(l=>l.trim());
  const ins = db.prepare("INSERT INTO mcqs (subject,question,opt_a,opt_b,opt_c,opt_d,answer) VALUES (?,?,?,?,?,?,?)");
  let inserted=0, skipped=0;
  for (const line of lines) {
    const cols = parseCSVLine(line);
    if (cols.length<7){skipped++;continue;}
    const [subject,question,opt_a,opt_b,opt_c,opt_d,ansLetter]=cols;
    if (!subject||!question||!opt_a||!opt_b||!opt_c||!opt_d){skipped++;continue;}
    if (subject.toLowerCase()==="subject") continue;
    const ansNum="ABCD".indexOf(ansLetter.toUpperCase());
    if (ansNum<0){skipped++;continue;}
    ins.run(subject,question,opt_a,opt_b,opt_c,opt_d,ansNum);
    inserted++;
  }
  res.json({ inserted, skipped });
});

/* ══════════════════════════════════════════════════════════════════════════
   ADMIN – RESULTS
══════════════════════════════════════════════════════════════════════════ */

app.get("/api/admin/results", auth, adminOnly, (req, res) => {
  res.json(db.prepare(`
    SELECT a.*,u.roll_no,u.name FROM attempts a
    JOIN users u ON a.user_id=u.id ORDER BY a.id DESC
  `).all());
});

/* GET /api/admin/backup  – full JSON export (students, mcqs, subjects, config, results) */
app.get("/api/admin/backup", auth, adminOnly, (req, res) => {
  const students = db.prepare("SELECT id,roll_no,name,role,created_at FROM users ORDER BY id").all();
  const mcqs     = db.prepare("SELECT * FROM mcqs ORDER BY id").all();
  const subjects = db.prepare("SELECT * FROM subjects ORDER BY ord,name").all();
  const cfg      = getConfig();
  const results  = db.prepare(`
    SELECT a.id,a.test_date,a.start_time,a.end_time,a.status,a.submit_reason,
           a.score,a.total,a.pct,a.correct,a.wrong,a.unattempted,
           u.roll_no,u.name
    FROM attempts a JOIN users u ON a.user_id=u.id ORDER BY a.id
  `).all();

  const backup = {
    exported_at: new Date().toISOString(),
    test_config: {
      title:        cfg.title,
      total_q:      cfg.total_q,
      duration_min: cfg.duration_min,
      per_subject:  JSON.parse(cfg.per_subject)
    },
    subjects: subjects.map(s => ({ name: s.name })),
    students: students.map(s => ({ roll_no: s.roll_no, name: s.name, role: s.role, created_at: s.created_at })),
    mcqs: mcqs.map(m => ({
      subject:  m.subject,
      question: m.question,
      opt_a:    m.opt_a,
      opt_b:    m.opt_b,
      opt_c:    m.opt_c,
      opt_d:    m.opt_d,
      answer:   ["A","B","C","D"][m.answer]
    })),
    results: results.map(r => ({
      roll_no:       r.roll_no,
      name:          r.name,
      test_date:     r.test_date,
      score:         r.score,
      total:         r.total,
      pct:           r.pct,
      correct:       r.correct,
      wrong:         r.wrong,
      unattempted:   r.unattempted,
      status:        r.status,
      submit_reason: r.submit_reason,
      start_time:    r.start_time,
      end_time:      r.end_time
    }))
  };

  const date = new Date().toISOString().slice(0,10);
  res.setHeader("Content-Disposition", `attachment; filename="nts-backup-${date}.json"`);
  res.setHeader("Content-Type", "application/json");
  res.send(JSON.stringify(backup, null, 2));
});

/* GET /api/admin/results/csv  – results only as CSV */
app.get("/api/admin/results/csv", auth, adminOnly, (req, res) => {
  const rows = db.prepare(`
    SELECT a.test_date,a.start_time,a.status,a.submit_reason,
           a.score,a.total,a.pct,a.correct,a.wrong,a.unattempted,
           u.roll_no,u.name
    FROM attempts a JOIN users u ON a.user_id=u.id ORDER BY a.test_date DESC, u.roll_no
  `).all();

  const esc_csv = v => {
    const s = String(v ?? "");
    return s.includes(",") || s.includes('"') || s.includes("\n")
      ? `"${s.replace(/"/g, '""')}"` : s;
  };

  const header = ["Roll No","Name","Test Date","Score","Total","Percentage","Correct","Wrong","Skipped","Status","Reason","Start Time"];
  const lines  = [header.join(",")];
  for (const r of rows) {
    lines.push([
      r.roll_no, r.name, r.test_date,
      r.score??0, r.total??0, r.pct??0,
      r.correct??0, r.wrong??0, r.unattempted??0,
      r.status, r.submit_reason||"", r.start_time||""
    ].map(esc_csv).join(","));
  }

  const date = new Date().toISOString().slice(0,10);
  res.setHeader("Content-Disposition", `attachment; filename="nts-results-${date}.csv"`);
  res.setHeader("Content-Type", "text/csv");
  res.send(lines.join("\r\n"));
});

/* ══════════════════════════════════════════════════════════════════════════
   SCORING
══════════════════════════════════════════════════════════════════════════ */

function scoreAttempt(attempt_id) {
  const attempt = db.prepare("SELECT * FROM attempts WHERE id=?").get(attempt_id);
  const order   = JSON.parse(attempt.mcq_order);
  const ph      = order.map(()=>"?").join(",");
  const mcqs    = db.prepare(`SELECT id,answer FROM mcqs WHERE id IN (${ph})`).all(...order);
  const mcqMap  = Object.fromEntries(mcqs.map(m=>[m.id,m]));
  const answers = db.prepare("SELECT mcq_id,chosen FROM answers WHERE attempt_id=?").all(attempt_id);
  const ansMap  = Object.fromEntries(answers.map(a=>[a.mcq_id,a.chosen]));
  let correct=0,wrong=0,unattempted=0;
  for (const id of order) {
    const mcq=mcqMap[id]; if(!mcq) continue;
    if(ansMap[id]===undefined){unattempted++;continue;}
    ansMap[id]===mcq.answer ? correct++ : wrong++;
  }
  const total=order.length;
  const pct=total?Math.round(correct/total*1000)/10:0;
  db.prepare("UPDATE attempts SET score=?,total=?,pct=?,correct=?,wrong=?,unattempted=? WHERE id=?")
    .run(correct,total,pct,correct,wrong,unattempted,attempt_id);
  return buildResult(db.prepare("SELECT * FROM attempts WHERE id=?").get(attempt_id));
}

function buildResult(attempt) {
  const user    = db.prepare("SELECT roll_no,name FROM users WHERE id=?").get(attempt.user_id);
  const order   = JSON.parse(attempt.mcq_order);
  const ph      = order.map(()=>"?").join(",");
  const mcqs    = db.prepare(`SELECT id,subject,answer FROM mcqs WHERE id IN (${ph})`).all(...order);
  const mcqMap  = Object.fromEntries(mcqs.map(m=>[m.id,m]));
  const answers = db.prepare("SELECT mcq_id,chosen FROM answers WHERE attempt_id=?").all(attempt.id);
  const ansMap  = Object.fromEntries(answers.map(a=>[a.mcq_id,a.chosen]));
  const by={};
  for (const id of order) {
    const mcq=mcqMap[id]; if(!mcq) continue;
    const b=by[mcq.subject]=by[mcq.subject]||{c:0,w:0,t:0};
    b.t++;
    if(ansMap[id]===undefined) continue;
    ansMap[id]===mcq.answer ? b.c++ : b.w++;
  }
  return {
    attempt_id:  attempt.id,
    roll_no:     user?.roll_no ?? "—",
    name:        user?.name    ?? "—",
    score:       attempt.score   ?? 0,
    total:       attempt.total   ?? order.length,
    correct:     attempt.correct ?? 0,
    wrong:       attempt.wrong   ?? 0,
    unattempted: attempt.unattempted ?? order.length,
    pct:         attempt.pct    ?? 0,
    reason:      attempt.submit_reason || "Submitted",
    date:        attempt.start_time,
    by
  };
}

/* ─── Start ──────────────────────────────────────────────────────────────── */
app.listen(PORT, () => {
  console.log(`\n✅  NTS Mock Test  →  http://localhost:${PORT}`);
  console.log(`    Admin:  roll_no=admin  password=admin@789\n`);
});
