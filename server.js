"use strict";

const express = require("express");
const path = require("path");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const multer = require("multer");
const { pool, initDB } = require("./db");

const PORT = process.env.PORT || 3000;
const JWT_SECRET =
  process.env.JWT_SECRET || "nts-dev-secret-change-in-production";

const app = express();
app.use(express.json());
app.use(express.static(__dirname));

app.get("/", (req, res) => {
  res.sendFile(path.join(__dirname, "index.html"));
});

let dbReady = false;
async function ensureReady(req, res, next) {
  try {
    if (!dbReady) {
      await initDB();
      const { rows: admins } = await pool.query(
        "SELECT 1 FROM users WHERE role='admin' LIMIT 1",
      );
      if (admins.length === 0) {
        await pool.query(
          `INSERT INTO users (roll_no, name, password, role)
           VALUES ($1, $2, $3, 'admin')
           ON CONFLICT (roll_no) DO NOTHING`,
          ["admin", "Admin", bcrypt.hashSync("admin@789", 10)],
        );
      }
      dbReady = true;
    }
    next();
  } catch (err) {
    console.error("DB init error:", err);
    res.status(500).json({ error: "Database initialization failed." });
  }
}
app.use(ensureReady);

function auth(req, res, next) {
  const h = req.headers.authorization || "";
  const t = h.startsWith("Bearer ") ? h.slice(7) : req.query.token || null;
  if (!t) return res.status(401).json({ error: "Not authenticated." });
  try {
    req.user = jwt.verify(t, JWT_SECRET);
    next();
  } catch {
    res.status(401).json({ error: "Token invalid or expired." });
  }
}

function adminOnly(req, res, next) {
  if (req.user?.role !== "admin")
    return res.status(403).json({ error: "Admin only." });
  next();
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
});

const today = () => new Date().toISOString().slice(0, 10);

function shuffle(arr) {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function elapsedMinutes(startVal) {
  return (Date.now() - new Date(startVal).getTime()) / 60000;
}

function parseJsonField(val, fallback) {
  if (val == null) return fallback;
  if (typeof val === "object") return val;
  try {
    return JSON.parse(val);
  } catch {
    return fallback;
  }
}

function parseCSVLine(line) {
  const fields = [];
  let cur = "",
    inQ = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQ) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') inQ = false;
      else cur += ch;
    } else if (ch === '"') inQ = true;
    else if (ch === ",") {
      fields.push(cur);
      cur = "";
    } else cur += ch;
  }
  fields.push(cur);
  return fields.map((f) => f.trim());
}

async function getConfig() {
  const { rows } = await pool.query("SELECT * FROM test_config WHERE id=1");
  return rows[0];
}

async function getMcqCount() {
  const { rows } = await pool.query("SELECT COUNT(*)::int AS n FROM mcqs");
  return Number(rows[0]?.n ?? 0);
}

async function scoreAttempt(attemptId) {
  const { rows: attRows } = await pool.query(
    "SELECT * FROM attempts WHERE id=$1",
    [attemptId],
  );
  const attempt = attRows[0];
  if (!attempt) return null;

  const parsedOrder = parseJsonField(attempt.mcq_order, []);
  const intOrder = Array.isArray(parsedOrder)
    ? parsedOrder.map((x) => Number(x)).filter((x) => Number.isInteger(x))
    : [];
  const total = intOrder.length;

  const { rows: ansRows } = await pool.query(
    "SELECT mcq_id, chosen FROM answers WHERE attempt_id=$1",
    [attemptId],
  );
  const chosenMap = new Map(
    ansRows.map((a) => [Number(a.mcq_id), Number(a.chosen)]),
  );

  let correct = 0,
    wrong = 0,
    unattempted = 0;

  if (intOrder.length > 0) {
    const { rows: mcqRows } = await pool.query(
      "SELECT id, answer FROM mcqs WHERE id = ANY($1::int[])",
      [intOrder],
    );
    const ansKey = new Map(
      mcqRows.map((m) => [Number(m.id), Number(m.answer)]),
    );

    for (const qid of intOrder) {
      if (!chosenMap.has(qid)) {
        unattempted++;
      } else if (ansKey.has(qid) && chosenMap.get(qid) === ansKey.get(qid)) {
        correct++;
      } else {
        wrong++;
      }
    }
  }

  const score = correct;
  const pct = total > 0 ? Number(((correct / total) * 100).toFixed(2)) : 0;

  const { rows: updated } = await pool.query(
    `UPDATE attempts
     SET score=$1, total=$2, pct=$3, correct=$4, wrong=$5, unattempted=$6
     WHERE id=$7 RETURNING *`,
    [score, total, pct, correct, wrong, unattempted, attemptId],
  );
  return buildResult(updated[0]);
}

async function buildResult(attempt) {
  const { rows: uRows } = await pool.query(
    "SELECT roll_no, name FROM users WHERE id=$1",
    [attempt.user_id],
  );

  const parsedOrder = parseJsonField(attempt.mcq_order, []);
  const order = Array.isArray(parsedOrder)
    ? parsedOrder.map((x) => Number(x)).filter((x) => Number.isInteger(x))
    : [];

  const { rows: ansRows } = await pool.query(
    "SELECT mcq_id, chosen FROM answers WHERE attempt_id=$1",
    [attempt.id],
  );
  const chosenMap = new Map(
    ansRows.map((a) => [Number(a.mcq_id), Number(a.chosen)]),
  );

  const by = {};
  if (order.length > 0) {
    const { rows: mcqRows } = await pool.query(
      "SELECT id, subject, answer FROM mcqs WHERE id = ANY($1::int[])",
      [order],
    );
    const mcqMap = new Map(mcqRows.map((m) => [Number(m.id), m]));

    for (const qid of order) {
      const m = mcqMap.get(qid);
      const subj = m?.subject || "General";
      if (!by[subj]) by[subj] = { c: 0, w: 0, t: 0 };
      by[subj].t++;

      if (chosenMap.has(qid) && m) {
        if (chosenMap.get(qid) === Number(m.answer)) by[subj].c++;
        else by[subj].w++;
      }
    }
  }

  const total = Number(attempt.total ?? order.length ?? 0);
  const correct = Number(attempt.correct ?? 0);
  const wrong = Number(attempt.wrong ?? 0);
  const unattempted = Number(attempt.unattempted ?? 0);
  const pct = Number(attempt.pct ?? 0);
  const reasonText = attempt.submit_reason || "Submitted";

  return {
    id: attempt.id,
    attempt_id: attempt.id,
    roll_no: uRows[0]?.roll_no || "",
    name: uRows[0]?.name || "",
    test_date: attempt.test_date,
    status: attempt.status,
    reason: reasonText,
    submit_reason: reasonText,
    score: Number(attempt.score ?? correct),
    total,
    attempted: correct + wrong,
    pct,
    percentage: pct,
    correct,
    wrong,
    unattempted,
    by,
  };
}

/* ── AUTH ── */
app.post("/api/login", async (req, res) => {
  const { roll_no, password } = req.body;
  if (!roll_no || !password)
    return res.status(400).json({ error: "Roll no. and password required." });
  const { rows } = await pool.query(
    "SELECT * FROM users WHERE LOWER(roll_no)=LOWER($1)",
    [roll_no.trim()],
  );
  const user = rows[0];
  if (!user || !bcrypt.compareSync(password, user.password))
    return res
      .status(401)
      .json({ error: "Roll no. or password is incorrect." });
  const token = jwt.sign(
    { id: user.id, roll_no: user.roll_no, name: user.name, role: user.role },
    JWT_SECRET,
    { expiresIn: "8h" },
  );
  res.json({ token, roll_no: user.roll_no, name: user.name, role: user.role });
});

app.post("/api/change-password", auth, async (req, res) => {
  const { current_password, new_password } = req.body;
  if (!current_password || !new_password)
    return res
      .status(400)
      .json({ error: "current_password and new_password required." });
  if (new_password.length < 4)
    return res
      .status(400)
      .json({ error: "New password must be at least 4 characters." });
  const { rows } = await pool.query("SELECT * FROM users WHERE id=$1", [
    req.user.id,
  ]);
  const user = rows[0];
  if (!bcrypt.compareSync(current_password, user.password))
    return res.status(401).json({ error: "Current password is wrong." });
  await pool.query("UPDATE users SET password=$1 WHERE id=$2", [
    bcrypt.hashSync(new_password, 10),
    req.user.id,
  ]);
  res.json({ success: true });
});

app.post("/api/admin/reset-password", auth, adminOnly, async (req, res) => {
  const { user_id, new_password } = req.body;
  if (!user_id || !new_password)
    return res
      .status(400)
      .json({ error: "user_id and new_password required." });
  if (new_password.length < 4)
    return res
      .status(400)
      .json({ error: "Password must be at least 4 characters." });
  const { rows } = await pool.query("SELECT id FROM users WHERE id=$1", [
    user_id,
  ]);
  if (!rows[0]) return res.status(404).json({ error: "User not found." });
  await pool.query("UPDATE users SET password=$1 WHERE id=$2", [
    bcrypt.hashSync(new_password, 10),
    user_id,
  ]);
  res.json({ success: true });
});

/* ── CONFIG & SUBJECTS ── */
app.get("/api/config", async (req, res) => {
  try {
    const cfg = await getConfig();
    const actualCount = await getMcqCount();
    const perSubject = parseJsonField(cfg?.per_subject, {});
    res.json({
      title: cfg?.title || "NTS Mock Test",
      total_q: actualCount,
      duration_min: cfg?.duration_min || 60,
      per_subject: perSubject,
    });
  } catch (err) {
    console.error("GET /api/config error:", err);
    res.status(500).json({ error: "Failed to load test configuration." });
  }
});

app.put("/api/admin/config", auth, adminOnly, async (req, res) => {
  try {
    const { title, total_q, duration_min, per_subject } = req.body || {};
    const cur = await getConfig();
    const currentSubjects = parseJsonField(cur?.per_subject, {});
    const nextSubjects =
      per_subject && typeof per_subject === "object"
        ? per_subject
        : currentSubjects;

    const actualCount = await getMcqCount();
    const nextTotal =
      actualCount > 0 ? actualCount : (total_q ?? cur?.total_q ?? 0);

    await pool.query(
      `UPDATE test_config
       SET title=$1, total_q=$2, duration_min=$3, per_subject=$4, updated_at=CURRENT_TIMESTAMP
       WHERE id=1`,
      [
        title ?? cur?.title ?? "NTS Mock Test",
        Number(nextTotal),
        Number(duration_min ?? cur?.duration_min ?? 60),
        JSON.stringify(nextSubjects),
      ],
    );

    const updated = await getConfig();
    res.json({
      ok: true,
      success: true,
      config: {
        title: updated.title,
        total_q: actualCount,
        duration_min: updated.duration_min,
        per_subject: parseJsonField(updated.per_subject, {}),
      },
    });
  } catch (err) {
    console.error("PUT /api/admin/config error:", err);
    res.status(500).json({ error: "Failed to update test configuration." });
  }
});

app.get("/api/subjects", async (req, res) => {
  const { rows } = await pool.query(
    "SELECT * FROM subjects ORDER BY ord, name",
  );
  res.json(rows);
});

app.post("/api/admin/subjects", auth, adminOnly, async (req, res) => {
  const { name } = req.body;
  if (!name?.trim())
    return res.status(400).json({ error: "Subject name required." });
  try {
    const { rows: maxRows } = await pool.query(
      "SELECT COALESCE(MAX(ord), 0)::int AS m FROM subjects",
    );
    const { rows } = await pool.query(
      "INSERT INTO subjects (name, ord) VALUES ($1, $2) RETURNING id",
      [name.trim(), maxRows[0].m + 1],
    );
    res.json({ id: rows[0].id });
  } catch (e) {
    if (e.code === "23505")
      return res.status(409).json({ error: "Subject already exists." });
    throw e;
  }
});

app.put("/api/admin/subjects/:id", auth, adminOnly, async (req, res) => {
  const { name } = req.body;
  if (!name?.trim())
    return res.status(400).json({ error: "New name required." });
  const { rows } = await pool.query("SELECT * FROM subjects WHERE id=$1", [
    req.params.id,
  ]);
  const existing = rows[0];
  if (!existing) return res.status(404).json({ error: "Subject not found." });
  try {
    await pool.query("UPDATE subjects SET name=$1 WHERE id=$2", [
      name.trim(),
      req.params.id,
    ]);
    await pool.query("UPDATE mcqs SET subject=$1 WHERE subject=$2", [
      name.trim(),
      existing.name,
    ]);
    res.json({ success: true });
  } catch (e) {
    if (e.code === "23505")
      return res.status(409).json({ error: "Name already in use." });
    throw e;
  }
});

app.delete("/api/admin/subjects/:id", auth, adminOnly, async (req, res) => {
  const { rows } = await pool.query("SELECT * FROM subjects WHERE id=$1", [
    req.params.id,
  ]);
  const sub = rows[0];
  if (!sub) return res.status(404).json({ error: "Subject not found." });
  const { rows: cnt } = await pool.query(
    "SELECT COUNT(*)::int AS n FROM mcqs WHERE subject=$1",
    [sub.name],
  );
  if (cnt[0].n > 0)
    return res.status(409).json({
      error: `Cannot delete — ${cnt[0].n} MCQ(s) still use this subject.`,
    });
  await pool.query("DELETE FROM subjects WHERE id=$1", [req.params.id]);
  res.json({ success: true });
});

/* ── ATTEMPT ── */
app.get("/api/attempt/status", auth, async (req, res) => {
  const { rows } = await pool.query(
    "SELECT * FROM attempts WHERE user_id=$1 AND test_date=$2",
    [req.user.id, today()],
  );
  const attempt = rows[0];
  if (!attempt) return res.json({ status: "none" });
  if (attempt.status === "submitted")
    return res.json({ status: "submitted", attempt_id: attempt.id });
  const cfg = await getConfig();
  if (elapsedMinutes(attempt.start_time) >= cfg.duration_min) {
    await pool.query(
      "UPDATE attempts SET status='submitted', end_time=CURRENT_TIMESTAMP, submit_reason='Time ran out (server)' WHERE id=$1",
      [attempt.id],
    );
    await scoreAttempt(attempt.id);
    return res.json({ status: "submitted", attempt_id: attempt.id });
  }
  res.json({ status: "active", attempt_id: attempt.id });
});

app.post("/api/attempt/start", auth, async (req, res) => {
  if (req.user.role === "admin")
    return res.status(403).json({ error: "Admins cannot take tests." });
  const cfg = await getConfig();
  const { rows: exRows } = await pool.query(
    "SELECT * FROM attempts WHERE user_id=$1 AND test_date=$2",
    [req.user.id, today()],
  );
  const existing = exRows[0];

  if (existing) {
    if (existing.status === "submitted")
      return res.status(409).json({
        error: "You have already submitted today's test.",
        attempt_id: existing.id,
      });
    const secondsLeft = Math.max(
      0,
      cfg.duration_min * 60 -
        Math.floor(elapsedMinutes(existing.start_time) * 60),
    );
    const parsedOrder = parseJsonField(existing.mcq_order, []);
    const order = Array.isArray(parsedOrder)
      ? parsedOrder.map((x) => Number(x)).filter((x) => Number.isInteger(x))
      : [];
    const { rows } = await pool.query(
      "SELECT id, subject, question, opt_a, opt_b, opt_c, opt_d FROM mcqs WHERE id = ANY($1::int[])",
      [order],
    );
    const map = new Map(rows.map((m) => [Number(m.id), m]));
    const questions = order.map((id) => map.get(id)).filter(Boolean);
    const { rows: locked } = await pool.query(
      "SELECT mcq_id, chosen FROM answers WHERE attempt_id=$1",
      [existing.id],
    );
    const lockedMap = Object.fromEntries(
      locked.map((a) => [Number(a.mcq_id), Number(a.chosen)]),
    );
    return res.json({
      attempt_id: existing.id,
      seconds_left: secondsLeft,
      questions,
      locked_answers: lockedMap,
      cfg: { title: cfg.title, duration_min: cfg.duration_min },
    });
  }

  const perSubject = parseJsonField(cfg?.per_subject, {});
  let poolQs = [];
  if (perSubject && Object.keys(perSubject).length > 0) {
    for (const [subj, count] of Object.entries(perSubject)) {
      const { rows } = await pool.query(
        "SELECT id, subject, question, opt_a, opt_b, opt_c, opt_d FROM mcqs WHERE subject=$1",
        [subj],
      );
      poolQs = poolQs.concat(shuffle(rows).slice(0, Number(count)));
    }
  } else {
    const actualCount = await getMcqCount();
    const { rows } = await pool.query(
      "SELECT id, subject, question, opt_a, opt_b, opt_c, opt_d FROM mcqs",
    );
    poolQs = shuffle(rows).slice(0, actualCount || cfg.total_q);
  }
  if (!poolQs.length)
    return res.status(400).json({ error: "No questions in the database yet." });

  const finalQ = shuffle(poolQs);
  const order = finalQ.map((m) => Number(m.id));
  const { rows: insRows } = await pool.query(
    `INSERT INTO attempts (user_id, test_date, start_time, mcq_order)
     VALUES ($1, $2, CURRENT_TIMESTAMP, $3) RETURNING *`,
    [req.user.id, today(), JSON.stringify(order)],
  );
  res.json({
    attempt_id: insRows[0].id,
    seconds_left: cfg.duration_min * 60,
    questions: finalQ,
    locked_answers: {},
    cfg: { title: cfg.title, duration_min: cfg.duration_min },
  });
});

app.post("/api/attempt/answer", auth, async (req, res) => {
  const { attempt_id, mcq_id, chosen } = req.body;
  if (attempt_id == null || mcq_id == null || chosen == null)
    return res
      .status(400)
      .json({ error: "attempt_id, mcq_id, chosen required." });
  if (![0, 1, 2, 3].includes(Number(chosen)))
    return res.status(400).json({ error: "chosen must be 0–3." });

  const { rows } = await pool.query(
    "SELECT * FROM attempts WHERE id=$1 AND user_id=$2",
    [attempt_id, req.user.id],
  );
  const attempt = rows[0];
  if (!attempt) return res.status(404).json({ error: "Attempt not found." });
  if (attempt.status === "submitted")
    return res.status(409).json({ error: "Test already submitted." });

  const cfg = await getConfig();
  if (elapsedMinutes(attempt.start_time) >= cfg.duration_min)
    return res.status(410).json({ error: "Time is up. Answer not accepted." });

  try {
    await pool.query(
      "INSERT INTO answers (attempt_id, mcq_id, chosen) VALUES ($1, $2, $3)",
      [attempt_id, mcq_id, Number(chosen)],
    );
    res.json({ locked: true });
  } catch (e) {
    if (e.code === "23505")
      return res.status(409).json({ error: "Already answered and locked." });
    throw e;
  }
});

app.post("/api/attempt/submit", auth, async (req, res) => {
  try {
    const attemptId = Number(req.body?.attempt_id);
    if (!Number.isInteger(attemptId) || attemptId <= 0) {
      return res.status(400).json({ error: "Valid attempt_id is required." });
    }

    const { rows } = await pool.query(
      "SELECT * FROM attempts WHERE id=$1 AND user_id=$2",
      [attemptId, req.user.id],
    );
    const attempt = rows[0];
    if (!attempt) return res.status(404).json({ error: "Attempt not found." });

    if (attempt.status === "submitted") {
      if (attempt.score == null || attempt.total == null) {
        return res.json(await scoreAttempt(attemptId));
      }
      return res.json(await buildResult(attempt));
    }

    await pool.query(
      `UPDATE attempts
       SET status='submitted', end_time=CURRENT_TIMESTAMP, submit_reason=$1
       WHERE id=$2`,
      [req.body?.reason || "Submitted", attemptId],
    );

    const result = await scoreAttempt(attemptId);
    return res.json(result);
  } catch (err) {
    console.error("Submit error:", err);
    return res
      .status(500)
      .json({ error: err.message || "Failed to submit test." });
  }
});

app.get("/api/result/:id", auth, async (req, res) => {
  try {
    const attemptId = Number(req.params.id);
    if (!Number.isInteger(attemptId) || attemptId <= 0) {
      return res.status(400).json({ error: "Invalid result ID." });
    }

    const { rows } = await pool.query("SELECT * FROM attempts WHERE id=$1", [
      attemptId,
    ]);
    const attempt = rows[0];
    if (!attempt) return res.status(404).json({ error: "Result not found." });
    if (req.user.role !== "admin" && attempt.user_id !== req.user.id) {
      return res.status(403).json({ error: "Access denied." });
    }

    if (
      attempt.status === "submitted" &&
      (attempt.score == null || attempt.total == null)
    ) {
      return res.json(await scoreAttempt(attemptId));
    }

    return res.json(await buildResult(attempt));
  } catch (err) {
    console.error("Result fetch error:", err);
    return res
      .status(500)
      .json({ error: err.message || "Failed to load result." });
  }
});

/* ── ADMIN – STUDENTS, MCQs, RESULTS, BACKUP ── */
app.get("/api/admin/students", auth, adminOnly, async (req, res) => {
  const { rows } = await pool.query(
    "SELECT id, roll_no, name, role, created_at FROM users ORDER BY id DESC",
  );
  res.json(rows);
});

app.post("/api/admin/students", auth, adminOnly, async (req, res) => {
  const { roll_no, name, password } = req.body;
  if (!roll_no || !name || !password)
    return res.status(400).json({ error: "roll_no, name, password required." });
  try {
    await pool.query(
      "INSERT INTO users (roll_no, name, password, role) VALUES ($1, $2, $3, 'student')",
      [roll_no.trim(), name.trim(), bcrypt.hashSync(password, 10)],
    );
    res.json({ success: true });
  } catch (e) {
    if (e.code === "23505")
      return res.status(409).json({ error: "Roll no. already exists." });
    throw e;
  }
});

app.put("/api/admin/students/:id", auth, adminOnly, async (req, res) => {
  const { name, roll_no, password } = req.body;
  const { rows } = await pool.query("SELECT * FROM users WHERE id=$1", [
    req.params.id,
  ]);
  const user = rows[0];
  if (!user) return res.status(404).json({ error: "User not found." });
  try {
    await pool.query(
      "UPDATE users SET name=$1, roll_no=$2, password=$3 WHERE id=$4",
      [
        name?.trim() || user.name,
        roll_no?.trim() || user.roll_no,
        password ? bcrypt.hashSync(password, 10) : user.password,
        req.params.id,
      ],
    );
    res.json({ success: true });
  } catch (e) {
    if (e.code === "23505")
      return res.status(409).json({ error: "Roll no. already in use." });
    throw e;
  }
});

app.delete("/api/admin/students/:id", auth, adminOnly, async (req, res) => {
  await pool.query("DELETE FROM users WHERE id=$1 AND role='student'", [
    req.params.id,
  ]);
  res.json({ success: true });
});

app.post(
  "/api/admin/students/csv",
  auth,
  adminOnly,
  upload.single("file"),
  async (req, res) => {
    if (!req.file) return res.status(400).json({ error: "No file uploaded." });
    const lines = req.file.buffer
      .toString("utf8")
      .split(/\r?\n/)
      .filter((l) => l.trim());
    let inserted = 0,
      skipped = 0;
    for (const line of lines) {
      const [roll_no, name, password] = parseCSVLine(line);
      if (!roll_no || !name || !password) {
        skipped++;
        continue;
      }
      if (roll_no.toLowerCase() === "roll_no") continue;
      const r = await pool.query(
        `INSERT INTO users (roll_no, name, password, role)
       VALUES ($1, $2, $3, 'student')
       ON CONFLICT (roll_no) DO NOTHING`,
        [roll_no.trim(), name.trim(), bcrypt.hashSync(password, 10)],
      );
      r.rowCount ? inserted++ : skipped++;
    }
    res.json({ inserted, skipped });
  },
);

app.get("/api/admin/mcqs", auth, adminOnly, async (req, res) => {
  const { rows } = await pool.query("SELECT * FROM mcqs ORDER BY subject, id");
  res.json(rows);
});

app.post("/api/admin/mcqs", auth, adminOnly, async (req, res) => {
  const { subject, question, opt_a, opt_b, opt_c, opt_d, answer } = req.body;
  if (
    !subject ||
    !question ||
    !opt_a ||
    !opt_b ||
    !opt_c ||
    !opt_d ||
    answer == null
  )
    return res.status(400).json({ error: "All fields required." });
  if (![0, 1, 2, 3].includes(Number(answer)))
    return res.status(400).json({ error: "answer must be 0–3." });
  const { rows } = await pool.query(
    `INSERT INTO mcqs (subject, question, opt_a, opt_b, opt_c, opt_d, answer)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [subject, question, opt_a, opt_b, opt_c, opt_d, Number(answer)],
  );
  res.json({ id: rows[0].id });
});

app.delete("/api/admin/mcqs/:id", auth, adminOnly, async (req, res) => {
  await pool.query("DELETE FROM mcqs WHERE id=$1", [req.params.id]);
  res.json({ success: true });
});

app.post(
  "/api/admin/mcqs/csv",
  auth,
  adminOnly,
  upload.single("file"),
  async (req, res) => {
    if (!req.file) return res.status(400).json({ error: "No file uploaded." });
    const lines = req.file.buffer
      .toString("utf8")
      .split(/\r?\n/)
      .filter((l) => l.trim());
    let inserted = 0,
      skipped = 0;
    for (const line of lines) {
      const cols = parseCSVLine(line);
      if (cols.length < 7) {
        skipped++;
        continue;
      }
      const [subject, question, opt_a, opt_b, opt_c, opt_d, ansLetter] = cols;
      if (!subject || !question || !opt_a || !opt_b || !opt_c || !opt_d) {
        skipped++;
        continue;
      }
      if (subject.toLowerCase() === "subject") continue;
      const ansNum = "ABCD".indexOf(ansLetter.toUpperCase());
      if (ansNum < 0) {
        skipped++;
        continue;
      }
      await pool.query(
        `INSERT INTO mcqs (subject, question, opt_a, opt_b, opt_c, opt_d, answer)
       VALUES ($1, $2, $3, $4, $5, $6, $7)`,
        [subject, question, opt_a, opt_b, opt_c, opt_d, ansNum],
      );
      inserted++;
    }
    res.json({ inserted, skipped });
  },
);

app.get("/api/admin/results", auth, adminOnly, async (req, res) => {
  const { rows } = await pool.query(`
    SELECT a.*, u.roll_no, u.name
    FROM attempts a
    JOIN users u ON a.user_id = u.id
    ORDER BY a.id DESC
  `);
  res.json(rows);
});

app.get("/api/admin/backup", auth, adminOnly, async (req, res) => {
  const [students, mcqs, subjects, config, results] = await Promise.all([
    pool.query(
      "SELECT id, roll_no, name, role, created_at FROM users ORDER BY id",
    ),
    pool.query("SELECT * FROM mcqs ORDER BY id"),
    pool.query("SELECT * FROM subjects ORDER BY ord, name"),
    pool.query("SELECT * FROM test_config WHERE id=1"),
    pool.query("SELECT * FROM attempts ORDER BY id"),
  ]);
  res.json({
    exported_at: new Date().toISOString(),
    students: students.rows,
    mcqs: mcqs.rows,
    subjects: subjects.rows,
    config: config.rows[0] || null,
    results: results.rows,
  });
});

if (require.main === module) {
  app.listen(PORT, () => {
    console.log(`NTS Mock Test server running on http://localhost:${PORT}`);
  });
}

module.exports = app;
