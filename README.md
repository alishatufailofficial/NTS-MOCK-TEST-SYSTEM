# NTS Mock Test – Full-Stack Backend

**Stack:** Node.js (v22.5+) · Express · `node:sqlite` (built-in, no native compilation) · JWT · bcrypt

## Quick start

```powershell
# 1. Install dependencies (Express, JWT, bcrypt, multer only – no native build)
npm install

# 2. Seed sample students and MCQs
node seed.js

# 3. Start the server (runs on http://localhost:3000)
node server.js
```

Open **http://localhost:3000** in your browser.

---

## Demo credentials

| Role    | Roll no. | Password    |
|---------|----------|-------------|
| Admin   | admin    | admin123    |
| Student | NTS-001  | student123  |
| Student | NTS-002  | student123  |
| Student | NTS-003  | student123  |
| Student | NTS-004  | student123  |
| Student | NTS-005  | student123  |

---

## Roll number format

The format is **NTS-001**, **NTS-002**, etc.  
You can change this to anything (e.g. `1001`, `PIEAS-24-001`) — the field is free-text in the database.

---

## Security features

| Feature | How it works |
|---------|-------------|
| **Single-attempt lock** | `UNIQUE(user_id, test_date)` in the `attempts` table. Even if the student clears cache or switches device, `POST /api/attempt/start` returns HTTP 409 after submission. |
| **Server-side timer** | `start_time` is recorded in the DB at start. Every answer submission checks elapsed time; `/api/attempt/answer` returns HTTP 410 if > 90 min. Status endpoint also auto-expires on reconnect. |
| **Shuffled questions** | Questions are shuffled with Fisher-Yates on the server for each student and the order is stored in `mcq_order` JSON. The student never sees answers or correct indices. |
| **Instant answer lock** | `POST /api/attempt/answer` inserts into `answers` with a `UNIQUE(attempt_id, mcq_id)` constraint — the first write wins, re-submits return HTTP 409. |
| **Auto-submit** | Frontend anti-cheat detects tab switch / window blur and immediately calls `POST /api/attempt/submit` with the reason (e.g. `"Auto-Submitted: Tab Switch"`), which is stored in `submit_reason`. |
| **JWT authentication** | 8-hour tokens signed with HS256. All test APIs require a valid Bearer token. |
| **Password hashing** | bcrypt with cost factor 10. Plain passwords are never stored. |

---

## API reference

### Auth
| Method | Path | Body | Description |
|--------|------|------|-------------|
| POST | `/api/login` | `{roll_no, password}` | Returns JWT token |

### Student
| Method | Path | Description |
|--------|------|-------------|
| GET  | `/api/attempt/status` | Has student attempted today? |
| POST | `/api/attempt/start`  | Start or resume today's test |
| POST | `/api/attempt/answer` | Lock a single answer `{attempt_id, mcq_id, chosen}` |
| POST | `/api/attempt/submit` | Final submit `{attempt_id, reason}` |
| GET  | `/api/result/:id`     | Fetch a scored result |

### Admin (require admin JWT)
| Method | Path | Description |
|--------|------|-------------|
| GET    | `/api/admin/students`      | List all students |
| POST   | `/api/admin/students`      | Create student `{roll_no, name, password}` |
| DELETE | `/api/admin/students/:id`  | Delete student |
| POST   | `/api/admin/students/csv`  | Bulk upload CSV (`roll_no,name,password`) |
| GET    | `/api/admin/mcqs`          | List all MCQs |
| POST   | `/api/admin/mcqs`          | Add MCQ |
| DELETE | `/api/admin/mcqs/:id`      | Delete MCQ |
| POST   | `/api/admin/mcqs/csv`      | Bulk upload MCQ CSV (`subject,question,A,B,C,D,answer`) |
| GET    | `/api/admin/results`       | All student results |

---

## Database schema

```
users        (id, roll_no, name, password, role, created_at)
mcqs         (id, subject, question, opt_a, opt_b, opt_c, opt_d, answer)
attempts     (id, user_id, test_date, start_time, end_time, status,
              submit_reason, score, total, pct, correct, wrong, unattempted, mcq_order)
answers      (id, attempt_id, mcq_id, chosen, locked_at)
```

---

## CSV formats

**Students CSV** (`roll_no,name,password`):
```
roll_no,name,password
NTS-006,Ahmad Ali,mypassword
NTS-007,Zainab Hussain,pass1234
```

**MCQs CSV** (`subject,question,A,B,C,D,answer`):
```
subject,question,A,B,C,D,answer
Mathematics,What is 2+2?,1,2,3,4,D
Pak Studies,Capital of Pakistan?,Lahore,Karachi,Islamabad,Peshawar,C
```

---

## Deployment

For production, set these environment variables before running `node server.js`:

```powershell
$env:JWT_SECRET = "your-long-random-secret-here"
$env:PORT       = "8080"
node server.js
```

The database file (`nts.db`) is created automatically in the same folder.  
To deploy on a VPS or cloud VM: copy the entire `nts-backend/` folder, run `npm install`, then `node server.js` (or use `pm2 start server.js`).
