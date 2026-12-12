const { DatabaseSync } = require("node:sqlite");
const bcrypt = require("bcryptjs");
const path = require("path");

const db = new DatabaseSync(path.join(__dirname, "nts.db"));
const admin = db.prepare("SELECT id, roll_no FROM users WHERE role='admin'").get();
console.log("Admin found:", admin);
const hash = bcrypt.hashSync("admin@789", 10);
db.prepare("UPDATE users SET password=? WHERE id=?").run(hash, admin.id);
console.log("✅ Admin password updated to: admin@789");
