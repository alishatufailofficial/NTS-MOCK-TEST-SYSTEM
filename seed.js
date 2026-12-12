/**
 * seed.js – Populates the database with sample students and MCQs.
 * Run once:  node seed.js
 */

"use strict";

const path   = require("path");
const bcrypt = require("bcryptjs");
const { DatabaseSync } = require("node:sqlite");

const db = new DatabaseSync(path.join(__dirname, "nts.db"));
db.exec("PRAGMA journal_mode=WAL");
db.exec("PRAGMA foreign_keys=ON");

/* Ensure tables exist (safe to run even after server.js has created them) */
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    roll_no TEXT UNIQUE NOT NULL COLLATE NOCASE,
    name TEXT NOT NULL,
    password TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'student',
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
  );
  CREATE TABLE IF NOT EXISTS mcqs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    subject TEXT NOT NULL, question TEXT NOT NULL,
    opt_a TEXT NOT NULL, opt_b TEXT NOT NULL, opt_c TEXT NOT NULL, opt_d TEXT NOT NULL,
    answer INTEGER NOT NULL
  );
  CREATE TABLE IF NOT EXISTS attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL,
    test_date TEXT NOT NULL, start_time TEXT NOT NULL, end_time TEXT,
    status TEXT NOT NULL DEFAULT 'active', submit_reason TEXT,
    score INTEGER, total INTEGER, pct REAL, correct INTEGER, wrong INTEGER, unattempted INTEGER,
    mcq_order TEXT, UNIQUE(user_id, test_date)
  );
  CREATE TABLE IF NOT EXISTS answers (
    id INTEGER PRIMARY KEY AUTOINCREMENT, attempt_id INTEGER NOT NULL,
    mcq_id INTEGER NOT NULL, chosen INTEGER NOT NULL,
    locked_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
    UNIQUE(attempt_id, mcq_id)
  );
`);

/* ─── Sample students ────────────────────────────────────────────────────── */
const students = [
  { roll_no: "NTS-001", name: "Ali Raza",      password: "student123" },
  { roll_no: "NTS-002", name: "Sara Khan",     password: "student123" },
  { roll_no: "NTS-003", name: "Bilal Ahmed",   password: "student123" },
  { roll_no: "NTS-004", name: "Fatima Malik",  password: "student123" },
  { roll_no: "NTS-005", name: "Usman Tariq",   password: "student123" },
];

const insertUser = db.prepare(
  "INSERT OR IGNORE INTO users (roll_no,name,password,role) VALUES (?,?,?,'student')"
);
console.log("\n📚 Seeding students…");
for (const s of students) {
  const hash = bcrypt.hashSync(s.password, 10);
  const info = insertUser.run(s.roll_no, s.name, hash);
  console.log(info.changes ? `  + Student ${s.roll_no} – ${s.name}` : `  ~ Skipped ${s.roll_no} (already exists)`);
}

/* ─── Sample MCQs ────────────────────────────────────────────────────────── */
const mcqs = [
  // Mathematics (20 questions)
  { subject:"Mathematics", question:"If 3x + 7 = 25, what is the value of x?", opt_a:"5", opt_b:"6", opt_c:"7", opt_d:"8", answer:1 },
  { subject:"Mathematics", question:"What is 15% of 240?", opt_a:"30", opt_b:"34", opt_c:"36", opt_d:"40", answer:2 },
  { subject:"Mathematics", question:"The LCM of 12 and 18 is:", opt_a:"6", opt_b:"24", opt_c:"36", opt_d:"72", answer:2 },
  { subject:"Mathematics", question:"If a = 4, b = 3, then √(a² + b²) = ?", opt_a:"5", opt_b:"6", opt_c:"7", opt_d:"25", answer:0 },
  { subject:"Mathematics", question:"A train travels 360 km in 4 hours. What is its speed?", opt_a:"80 km/h", opt_b:"90 km/h", opt_c:"100 km/h", opt_d:"72 km/h", answer:1 },
  { subject:"Mathematics", question:"What is the value of 2³ × 2²?", opt_a:"10", opt_b:"16", opt_c:"32", opt_d:"64", answer:2 },
  { subject:"Mathematics", question:"The area of a rectangle is 48 cm². If its width is 6 cm, its length is:", opt_a:"6 cm", opt_b:"8 cm", opt_c:"10 cm", opt_d:"12 cm", answer:1 },
  { subject:"Mathematics", question:"Which of these is a prime number?", opt_a:"51", opt_b:"57", opt_c:"59", opt_d:"63", answer:2 },
  { subject:"Mathematics", question:"0.25 × 0.4 = ?", opt_a:"0.01", opt_b:"0.1", opt_c:"1", opt_d:"10", answer:1 },
  { subject:"Mathematics", question:"A shopkeeper earns a profit of 20% on a cost price of Rs 500. The selling price is:", opt_a:"Rs 520", opt_b:"Rs 550", opt_c:"Rs 600", opt_d:"Rs 620", answer:2 },
  // English Comprehension (10)
  { subject:"English Comprehension", question:"Choose the synonym of 'abundant'.", opt_a:"Scarce", opt_b:"Plentiful", opt_c:"Tiny", opt_d:"Rare", answer:1 },
  { subject:"English Comprehension", question:"Choose the antonym of 'ancient'.", opt_a:"Old", opt_b:"Primitive", opt_c:"Modern", opt_d:"Historical", answer:2 },
  { subject:"English Comprehension", question:"She ___ her homework before dinner every day.", opt_a:"do", opt_b:"does", opt_c:"did", opt_d:"done", answer:1 },
  { subject:"English Comprehension", question:"The plural of 'child' is:", opt_a:"Childs", opt_b:"Childes", opt_c:"Children", opt_d:"Childern", answer:2 },
  { subject:"English Comprehension", question:"Which sentence is grammatically correct?", opt_a:"He don't like tea.", opt_b:"He doesn't likes tea.", opt_c:"He doesn't like tea.", opt_d:"He not like tea.", answer:2 },
  // Computer (10)
  { subject:"Computer", question:"Which part is known as the brain of the computer?", opt_a:"RAM", opt_b:"CPU", opt_c:"Monitor", opt_d:"Mouse", answer:1 },
  { subject:"Computer", question:"What does 'HTTP' stand for?", opt_a:"HyperText Transfer Protocol", opt_b:"HyperText Transfer Page", opt_c:"High Transfer Text Protocol", opt_d:"Hyper Transfer Text Page", answer:0 },
  { subject:"Computer", question:"Which of the following is an example of an Operating System?", opt_a:"MS Word", opt_b:"Google Chrome", opt_c:"Windows 11", opt_d:"Adobe Photoshop", answer:2 },
  { subject:"Computer", question:"1 Gigabyte is equal to how many Megabytes?", opt_a:"100", opt_b:"256", opt_c:"512", opt_d:"1024", answer:3 },
  { subject:"Computer", question:"Which memory is volatile?", opt_a:"ROM", opt_b:"Hard Disk", opt_c:"RAM", opt_d:"Flash Drive", answer:2 },
  // Communication Skills (10)
  { subject:"Communication Skills", question:"A formal letter to an unknown recipient starts with:", opt_a:"Dear Friend", opt_b:"Dear Sir/Madam", opt_c:"Hey", opt_d:"Hi there", answer:1 },
  { subject:"Communication Skills", question:"Which of these is a barrier to effective communication?", opt_a:"Clarity", opt_b:"Noise", opt_c:"Feedback", opt_d:"Empathy", answer:1 },
  { subject:"Communication Skills", question:"Non-verbal communication includes:", opt_a:"Emails", opt_b:"Phone calls", opt_c:"Body language", opt_d:"Text messages", answer:2 },
  // IQ Level (10)
  { subject:"IQ Level", question:"If APPLE = 50, MANGO = 55, then GRAPE = ?", opt_a:"44", opt_b:"46", opt_c:"48", opt_d:"52", answer:1 },
  { subject:"IQ Level", question:"Which number comes next: 2, 6, 12, 20, 30, ?", opt_a:"40", opt_b:"42", opt_c:"44", opt_d:"46", answer:1 },
  { subject:"IQ Level", question:"If 5 workers build a wall in 10 days, 2 workers will take:", opt_a:"20 days", opt_b:"25 days", opt_c:"4 days", opt_d:"8 days", answer:1 },
  { subject:"IQ Level", question:"Mirror image: DOCTOR → ?", opt_a:"ROTCOD", opt_b:"ROCTOD", opt_c:"DOCROT", opt_d:"ODCROT", answer:0 },
  // Islamiyat (10)
  { subject:"Islamiyat", question:"How many Surahs are in the Holy Quran?", opt_a:"110", opt_b:"112", opt_c:"114", opt_d:"116", answer:2 },
  { subject:"Islamiyat", question:"The first revelation of the Holy Quran was in:", opt_a:"Madina", opt_b:"Makkah", opt_c:"Jerusalem", opt_d:"Baghdad", answer:1 },
  { subject:"Islamiyat", question:"Zakat is Farz on a Muslim who has wealth above:", opt_a:"Nisaab", opt_b:"Fidya", opt_c:"Jizya", opt_d:"Khums", answer:0 },
  // Geography (10)
  { subject:"Geography", question:"Which is the longest river of Pakistan?", opt_a:"Indus", opt_b:"Jhelum", opt_c:"Chenab", opt_d:"Ravi", answer:0 },
  { subject:"Geography", question:"Which is the highest peak in Pakistan?", opt_a:"Nanga Parbat", opt_b:"K2", opt_c:"Rakaposhi", opt_d:"Tirich Mir", answer:1 },
  { subject:"Geography", question:"The Tropic of Cancer passes through which continent?", opt_a:"Europe", opt_b:"South America", opt_c:"Africa", opt_d:"Australia", answer:2 },
  // Everyday Science (10)
  { subject:"Everyday Science", question:"Which gas makes up most of Earth's atmosphere?", opt_a:"Oxygen", opt_b:"Nitrogen", opt_c:"Carbon dioxide", opt_d:"Argon", answer:1 },
  { subject:"Everyday Science", question:"The unit of electric current is:", opt_a:"Volt", opt_b:"Watt", opt_c:"Ampere", opt_d:"Ohm", answer:2 },
  { subject:"Everyday Science", question:"Which planet is known as the Red Planet?", opt_a:"Venus", opt_b:"Jupiter", opt_c:"Saturn", opt_d:"Mars", answer:3 },
  // Pak Studies (10)
  { subject:"Pak Studies", question:"In which year was the Lahore Resolution passed?", opt_a:"1930", opt_b:"1940", opt_c:"1947", opt_d:"1935", answer:1 },
  { subject:"Pak Studies", question:"Who presented the idea of a separate Muslim state in his 1930 Allahabad Address?", opt_a:"Quaid-e-Azam", opt_b:"Allama Iqbal", opt_c:"Liaquat Ali Khan", opt_d:"Sir Syed Ahmad Khan", answer:1 },
  { subject:"Pak Studies", question:"The capital of Pakistan is:", opt_a:"Lahore", opt_b:"Karachi", opt_c:"Islamabad", opt_d:"Peshawar", answer:2 },
];

const insertMcq = db.prepare(
  "INSERT INTO mcqs (subject,question,opt_a,opt_b,opt_c,opt_d,answer) VALUES (?,?,?,?,?,?,?)"
);

const existing = db.prepare("SELECT COUNT(*) AS n FROM mcqs").get().n;
if (existing === 0) {
  console.log("\n📝 Seeding MCQs…");
  for (const m of mcqs)
    insertMcq.run(m.subject, m.question, m.opt_a, m.opt_b, m.opt_c, m.opt_d, m.answer);
  console.log(`  + ${mcqs.length} MCQs added.`);
} else {
  console.log(`\n📝 MCQs already seeded (${existing} exist). Skipping.`);
}

console.log("\n✅ Seed complete!\n");
