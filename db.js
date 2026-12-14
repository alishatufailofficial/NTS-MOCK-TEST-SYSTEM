"use strict";

const { Pool } = require("pg");

if (!process.env.DATABASE_URL) {
  console.warn("⚠️ DATABASE_URL is not set.");
}

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: { rejectUnauthorized: false },
});

async function initDB() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id         SERIAL PRIMARY KEY,
      roll_no    TEXT UNIQUE NOT NULL,
      name       TEXT NOT NULL,
      password   TEXT NOT NULL,
      role       TEXT NOT NULL DEFAULT 'student' CHECK(role IN ('student','admin')),
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS subjects (
      id   SERIAL PRIMARY KEY,
      name TEXT UNIQUE NOT NULL,
      ord  INTEGER NOT NULL DEFAULT 0
    );

    CREATE TABLE IF NOT EXISTS test_config (
      id           INTEGER PRIMARY KEY DEFAULT 1,
      title        TEXT NOT NULL DEFAULT 'NTS General Mock Test',
      total_q      INTEGER NOT NULL DEFAULT 100,
      duration_min INTEGER NOT NULL DEFAULT 90,
      per_subject  TEXT NOT NULL DEFAULT '{}',
      updated_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    );

    CREATE TABLE IF NOT EXISTS mcqs (
      id       SERIAL PRIMARY KEY,
      subject  TEXT NOT NULL,
      question TEXT NOT NULL,
      opt_a    TEXT NOT NULL,
      opt_b    TEXT NOT NULL,
      opt_c    TEXT NOT NULL,
      opt_d    TEXT NOT NULL,
      answer   INTEGER NOT NULL CHECK(answer IN (0,1,2,3))
    );

    CREATE TABLE IF NOT EXISTS attempts (
      id            SERIAL PRIMARY KEY,
      user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      test_date     TEXT NOT NULL,
      start_time    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      end_time      TIMESTAMP,
      status        TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','submitted')),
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
      id         SERIAL PRIMARY KEY,
      attempt_id INTEGER NOT NULL REFERENCES attempts(id) ON DELETE CASCADE,
      mcq_id     INTEGER NOT NULL REFERENCES mcqs(id) ON DELETE CASCADE,
      chosen     INTEGER NOT NULL CHECK(chosen IN (0,1,2,3)),
      locked_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(attempt_id, mcq_id)
    );
  `);

  await pool.query(`
    INSERT INTO test_config (id) VALUES (1)
    ON CONFLICT (id) DO NOTHING;
  `);

  const { rows: subjCount } = await pool.query(
    "SELECT COUNT(*)::int AS n FROM subjects",
  );
  if (subjCount[0].n === 0) {
    const defaults = [
      "Mathematics",
      "English Comprehension",
      "Computer",
      "Communication Skills",
      "IQ Level",
      "Islamiyat",
      "Geography",
      "Everyday Science",
      "Pak Studies",
    ];
    for (let i = 0; i < defaults.length; i++) {
      await pool.query(
        "INSERT INTO subjects (name, ord) VALUES ($1, $2) ON CONFLICT (name) DO NOTHING",
        [defaults[i], i],
      );
    }
  }
}

module.exports = { pool, initDB };
