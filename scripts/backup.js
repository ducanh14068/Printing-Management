// Sao lưu CSDL an toàn khi app đang chạy: node scripts/backup.js [thư-mục-đích]
// Giữ 30 bản gần nhất. Nên cài cron chạy mỗi đêm.
const path = require('path');
const fs = require('fs');
const Database = require('better-sqlite3');

const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
const OUT = process.argv[2] || process.env.BACKUP_DIR || path.join(DATA_DIR, 'backups');
fs.mkdirSync(OUT, { recursive: true });

const stamp = new Date(Date.now() + 7 * 3600e3).toISOString().slice(0, 16).replace(/[-:T]/g, '');
const file = path.join(OUT, `app-${stamp}.db`);
const db = new Database(path.join(DATA_DIR, 'app.db'), { readonly: true });
db.backup(file)
  .then(() => {
    db.close();
    const old = fs.readdirSync(OUT).filter((f) => /^app-\d+\.db$/.test(f)).sort().reverse().slice(30);
    old.forEach((f) => fs.unlinkSync(path.join(OUT, f)));
    console.log('Đã sao lưu:', file);
  })
  .catch((e) => { console.error('Sao lưu lỗi:', e.message); process.exit(1); });
