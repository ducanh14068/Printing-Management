// Máy chủ chính: API cho tiệm (/api/...) và cho nhà cung cấp (/api/sa/...)
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const db = require('./db');
const A = require('./auth');

const PORT = Number(process.env.PORT || 3000);
const TZ_OFFSET_H = Number(process.env.TZ_OFFSET_HOURS || 7); // giờ Việt Nam
let SA_PASSWORD = process.env.SA_PASSWORD;
if (!SA_PASSWORD) {
  SA_PASSWORD = crypto.randomBytes(9).toString('base64url');
  console.warn(`[!] Chưa đặt SA_PASSWORD. Mật khẩu quản trị tạm thời cho lần chạy này: ${SA_PASSWORD}`);
}

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY === '1') app.set('trust proxy', 1);
app.use(express.json({ limit: '5mb' }));
app.use((req, res, next) => { if (!req.body || typeof req.body !== 'object') req.body = {}; next(); });
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'same-origin');
  next();
});

// ---------- tiện ích ----------
const nowISO = () => new Date().toISOString();
const localDate = (d = new Date()) => new Date(d.getTime() + TZ_OFFSET_H * 3600e3).toISOString().slice(0, 10);
// ngày giờ VN (YYYY-MM-DD) -> mốc UTC ISO lúc 00:00 VN
const localDayStartUTC = (ymd) => new Date(Date.parse(ymd + 'T00:00:00Z') - TZ_OFFSET_H * 3600e3).toISOString();
const addDays = (ymd, n) => new Date(Date.parse(ymd + 'T00:00:00Z') + n * 86400e3).toISOString().slice(0, 10);
const isYMD = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
const str = (v, max = 255) => String(v ?? '').trim().slice(0, max);
const int = (v) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? n : 0; };
const tzMod = `'${TZ_OFFSET_H >= 0 ? '+' : ''}${TZ_OFFSET_H} hours'`;

class HttpError extends Error { constructor(status, msg) { super(msg); this.status = status; } }
const bad = (msg) => { throw new HttpError(400, msg); };
const wrap = (fn) => (req, res) => {
  try {
    const out = fn(req, res);
    if (out !== undefined && !res.headersSent) res.json(out);
  } catch (e) {
    if (e instanceof HttpError) return res.status(e.status).json({ error: e.message });
    if (String(e.message).includes('UNIQUE')) return res.status(409).json({ error: 'Dữ liệu bị trùng (mã hoặc tên đã tồn tại)' });
    console.error(e);
    res.status(500).json({ error: 'Lỗi máy chủ' });
  }
};
const audit = (req, action, detail = '') =>
  db.prepare('INSERT INTO audit_log (tenant_id, user_id, action, detail) VALUES (?,?,?,?)').run(req.t.id, req.u.id, action, String(detail).slice(0, 500));

function nextCode(tenantId, col, prefix) {
  db.prepare(`UPDATE tenants SET ${col} = ${col} + 1 WHERE id = ?`).run(tenantId);
  const n = db.prepare(`SELECT ${col} AS n FROM tenants WHERE id = ?`).get(tenantId).n;
  return prefix + String(n).padStart(6, '0');
}

const api = express.Router();

// ================== ĐĂNG NHẬP TIỆM ==================
api.post('/login', wrap((req, res) => {
  const shop = str(req.body.shop, 40).toLowerCase();
  const username = str(req.body.username, 40).toLowerCase();
  const password = String(req.body.password || '');
  const g = A.loginGuard(`${req.ip}|${shop}`);
  if (g.blocked) throw new HttpError(429, 'Sai quá nhiều lần. Thử lại sau 15 phút.');
  const t = db.prepare('SELECT * FROM tenants WHERE code = ?').get(shop);
  const u = t && db.prepare('SELECT * FROM users WHERE tenant_id = ? AND username = ?').get(t.id, username);
  if (!u || !u.active || !A.verifyPassword(password, u.pass_hash)) { g.fail(); throw new HttpError(401, 'Sai mã tiệm, tên đăng nhập hoặc mật khẩu'); }
  const block = A.tenantBlockReason(t);
  if (block) throw new HttpError(402, block);
  g.ok();
  A.createSession(res, 'user', u.id, t.id);
  return { ok: true };
}));
api.post('/logout', wrap((req, res) => { A.destroySession(req, res, 'user'); return { ok: true }; }));

// ================== ĐĂNG KÝ TIỆM MỚI (tự dùng thử) ==================
const ALLOW_SIGNUP = process.env.ALLOW_SIGNUP !== '0';
const TRIAL_DAYS = Math.max(1, int(process.env.TRIAL_DAYS) || 14);
const signupHits = new Map(); // chống spam: tối đa 5 tiệm / IP / giờ
api.get('/signup-info', (req, res) => res.json({ allow: ALLOW_SIGNUP, trial_days: TRIAL_DAYS }));
api.post('/signup', wrap((req, res) => {
  if (!ALLOW_SIGNUP) throw new HttpError(403, 'Hiện chưa mở đăng ký. Liên hệ nhà cung cấp để được cấp tài khoản.');
  const now = Date.now();
  const hits = (signupHits.get(req.ip) || []).filter((t) => t > now - 3600e3);
  if (hits.length >= 5) throw new HttpError(429, 'Đăng ký quá nhiều lần. Thử lại sau 1 giờ.');
  const b = req.body;
  const code = str(b.shop, 40).toLowerCase();
  const username = str(b.username, 40).toLowerCase();
  if (!/^[a-z0-9-]{3,40}$/.test(code)) bad('Mã tiệm 3–40 ký tự: chữ thường không dấu, số, dấu - (vd: inhoanggia)');
  if (!str(b.name)) bad('Nhập tên tiệm');
  if (!/^0\d{9,10}$/.test(str(b.phone, 20).replace(/[\s.]/g, ''))) bad('Số điện thoại không hợp lệ');
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) bad('Tên đăng nhập 3–40 ký tự, chữ thường không dấu, số, . _ -');
  if (String(b.password || '').length < 6) bad('Mật khẩu tối thiểu 6 ký tự');
  if (db.prepare('SELECT 1 FROM tenants WHERE code = ?').get(code)) throw new HttpError(409, 'Mã tiệm này đã có người dùng, chọn mã khác');
  const exp = new Date(now + TRIAL_DAYS * 86400e3).toISOString();
  const ids = db.transaction(() => {
    const tid = db.prepare("INSERT INTO tenants (code, name, phone, address, plan, expires_at, note) VALUES (?,?,?,?, 'trial', ?, 'Tự đăng ký')")
      .run(code, str(b.name, 120), str(b.phone, 20).replace(/[\s.]/g, ''), str(b.address), exp).lastInsertRowid;
    const uid = db.prepare("INSERT INTO users (tenant_id, username, name, role, pass_hash) VALUES (?,?,?,'owner',?)")
      .run(tid, username, str(b.owner_name, 80) || 'Chủ tiệm', A.hashPassword(b.password)).lastInsertRowid;
    return { tid, uid };
  })();
  hits.push(now); signupHits.set(req.ip, hits);
  A.createSession(res, 'user', ids.uid, ids.tid); // đăng ký xong vào luôn
  return { ok: true, shop: code, username, trial_days: TRIAL_DAYS };
}));

api.use((req, res, next) => (req.path.startsWith('/sa/') || req.path === '/sa' ? next('router') : A.requireUser(req, res, next)));
const OWNER = A.allow('owner');
const CASHIER = A.allow('owner', 'cashier');

api.get('/me', wrap((req) => {
  const t = req.t;
  return {
    user: { id: req.u.id, name: req.u.name, username: req.u.username, role: req.u.role, can_edit_price: A.canEditPrice(req.u) },
    shop: { code: t.code, name: t.name, phone: t.phone, address: t.address, expires_at: t.expires_at, plan: t.plan,
      bank_bin: t.bank_bin, bank_account: t.bank_account, bank_holder: t.bank_holder, receipt_footer: t.receipt_footer, keep_days: t.keep_days },
  };
}));

api.post('/me/password', wrap((req) => {
  const u = db.prepare('SELECT pass_hash FROM users WHERE id = ?').get(req.u.id);
  if (!A.verifyPassword(req.body.old || '', u.pass_hash)) bad('Mật khẩu cũ không đúng');
  const pw = String(req.body.new || '');
  if (pw.length < 6) bad('Mật khẩu mới tối thiểu 6 ký tự');
  db.prepare('UPDATE users SET pass_hash = ? WHERE id = ?').run(A.hashPassword(pw), req.u.id);
  return { ok: true };
}));

// ================== CÀI ĐẶT TIỆM ==================
api.put('/settings', OWNER, wrap((req) => {
  const b = req.body;
  const keep = Math.max(0, Math.min(3650, int(b.keep_days)));
  db.prepare(`UPDATE tenants SET name=?, phone=?, address=?, bank_bin=?, bank_account=?, bank_holder=?, receipt_footer=?, keep_days=? WHERE id=?`)
    .run(str(b.name, 120) || req.t.name, str(b.phone, 30), str(b.address, 255), str(b.bank_bin, 10).replace(/\D/g, ''),
      str(b.bank_account, 30).replace(/\s/g, ''), str(b.bank_holder, 80).toUpperCase(), str(b.receipt_footer, 255), keep, req.t.id);
  audit(req, 'settings.update');
  return { ok: true };
}));

// ================== NHÂN VIÊN ==================
const ROLES = ['owner', 'cashier', 'staff'];
api.get('/users', CASHIER, wrap((req) =>
  db.prepare('SELECT id, username, name, role, can_edit_price, active, created_at FROM users WHERE tenant_id = ? ORDER BY active DESC, name').all(req.t.id)));

api.post('/users', OWNER, wrap((req) => {
  const b = req.body;
  const username = str(b.username, 40).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) bad('Tên đăng nhập 3–40 ký tự, chỉ chữ thường không dấu, số, . _ -');
  if (!str(b.name)) bad('Nhập họ tên');
  if (!ROLES.includes(b.role)) bad('Vai trò không hợp lệ');
  if (String(b.password || '').length < 6) bad('Mật khẩu tối thiểu 6 ký tự');
  const r = db.prepare('INSERT INTO users (tenant_id, username, name, role, pass_hash, can_edit_price) VALUES (?,?,?,?,?,?)')
    .run(req.t.id, username, str(b.name, 80), b.role, A.hashPassword(b.password), b.can_edit_price ? 1 : 0);
  audit(req, 'user.create', username);
  return { id: r.lastInsertRowid };
}));

api.put('/users/:id', OWNER, wrap((req) => {
  const b = req.body;
  const u = db.prepare('SELECT * FROM users WHERE id = ? AND tenant_id = ?').get(int(req.params.id), req.t.id);
  if (!u) throw new HttpError(404, 'Không tìm thấy nhân viên');
  if (!ROLES.includes(b.role)) bad('Vai trò không hợp lệ');
  const active = b.active ? 1 : 0;
  if (u.id === req.u.id && (b.role !== 'owner' || !active)) bad('Không thể tự hạ quyền hoặc khoá chính mình');
  db.prepare('UPDATE users SET name=?, role=?, can_edit_price=?, active=? WHERE id=?')
    .run(str(b.name, 80) || u.name, b.role, b.can_edit_price ? 1 : 0, active, u.id);
  if (b.password) {
    if (String(b.password).length < 6) bad('Mật khẩu tối thiểu 6 ký tự');
    db.prepare('UPDATE users SET pass_hash=? WHERE id=?').run(A.hashPassword(b.password), u.id);
    db.prepare("DELETE FROM sessions WHERE kind='user' AND user_id = ?").run(u.id);
  }
  if (!active) db.prepare("DELETE FROM sessions WHERE kind='user' AND user_id = ?").run(u.id);
  audit(req, 'user.update', u.username);
  return { ok: true };
}));

// ================== KHÁCH HÀNG ==================
api.get('/customers', wrap((req) => {
  const q = `%${str(req.query.q, 60)}%`;
  return db.prepare(`SELECT * FROM customers WHERE tenant_id = ? AND (name LIKE ? OR phone LIKE ? OR code LIKE ?)
    ORDER BY name LIMIT ?`).all(req.t.id, q, q, q, Math.min(int(req.query.limit) || 50, 5000));
}));
function saveCustomer(req, id, b) {
  const name = str(b.name, 120);
  if (!name) bad('Nhập tên khách hàng');
  if (id) {
    const r = db.prepare('UPDATE customers SET name=?, phone=?, address=?, note=? WHERE id=? AND tenant_id=?')
      .run(name, str(b.phone, 30), str(b.address), str(b.note), id, req.t.id);
    if (!r.changes) throw new HttpError(404, 'Không tìm thấy khách');
    return { id };
  }
  const code = str(b.code, 30) || nextCode(req.t.id, 'customer_seq', 'KH');
  const r = db.prepare('INSERT INTO customers (tenant_id, code, name, phone, address, note) VALUES (?,?,?,?,?,?)')
    .run(req.t.id, code, name, str(b.phone, 30), str(b.address), str(b.note));
  return { id: r.lastInsertRowid, code };
}
api.post('/customers', wrap((req) => saveCustomer(req, null, req.body)));
api.put('/customers/:id', CASHIER, wrap((req) => saveCustomer(req, int(req.params.id), req.body)));
api.delete('/customers/:id', OWNER, wrap((req) => {
  db.prepare('DELETE FROM customers WHERE id=? AND tenant_id=?').run(int(req.params.id), req.t.id);
  return { ok: true };
}));
api.post('/customers/import', CASHIER, wrap((req) => {
  const rows = Array.isArray(req.body.rows) ? req.body.rows.slice(0, 20000) : bad('Không có dữ liệu');
  let n = 0;
  db.transaction(() => { for (const r of rows) { if (str(r.name)) { saveCustomer(req, null, r); n++; } } })();
  audit(req, 'customer.import', n);
  return { imported: n };
}));

// ================== NHÓM HÀNG + HÀNG HOÁ ==================
api.get('/categories', wrap((req) => db.prepare('SELECT * FROM categories WHERE tenant_id=? ORDER BY name').all(req.t.id)));
api.post('/categories', CASHIER, wrap((req) => {
  const name = str(req.body.name, 60) || bad('Nhập tên nhóm');
  return { id: db.prepare('INSERT INTO categories (tenant_id, name) VALUES (?,?)').run(req.t.id, name).lastInsertRowid };
}));
api.delete('/categories/:id', OWNER, wrap((req) => {
  db.prepare('DELETE FROM categories WHERE id=? AND tenant_id=?').run(int(req.params.id), req.t.id);
  return { ok: true };
}));
function catId(req, v) {
  if (!v) return null;
  const c = db.prepare('SELECT id FROM categories WHERE id=? AND tenant_id=?').get(int(v), req.t.id);
  return c ? c.id : null;
}
function catIdByName(req, name) {
  name = str(name, 60);
  if (!name) return null;
  const c = db.prepare('SELECT id FROM categories WHERE tenant_id=? AND name=?').get(req.t.id, name);
  return c ? c.id : db.prepare('INSERT INTO categories (tenant_id, name) VALUES (?,?)').run(req.t.id, name).lastInsertRowid;
}

api.get('/products', wrap((req) => {
  const q = `%${str(req.query.q, 60)}%`;
  const onlyActive = req.query.all ? '' : 'AND p.active = 1';
  return db.prepare(`SELECT p.*, c.name AS category FROM products p LEFT JOIN categories c ON c.id = p.category_id
    WHERE p.tenant_id = ? ${onlyActive} AND (p.name LIKE ? OR p.code LIKE ?) ORDER BY p.quick DESC, p.name LIMIT ?`)
    .all(req.t.id, q, q, Math.min(int(req.query.limit) || 100, 5000));
}));
function saveProduct(req, id, b, categoryId) {
  const name = str(b.name, 160) || bad('Nhập tên hàng hoá');
  const price = Math.max(0, int(b.price));
  if (id) {
    const p = db.prepare('SELECT * FROM products WHERE id=? AND tenant_id=?').get(id, req.t.id);
    if (!p) throw new HttpError(404, 'Không tìm thấy hàng hoá');
    if (price !== p.price && !A.canEditPrice(req.u)) throw new HttpError(403, 'Bạn chưa được chủ tiệm cấp quyền sửa giá');
    db.prepare('UPDATE products SET name=?, unit=?, price=?, category_id=?, quick=?, active=? WHERE id=?')
      .run(name, str(b.unit, 20), price, categoryId, b.quick ? 1 : 0, b.active === false || b.active === 0 ? 0 : 1, id);
    if (price !== p.price) audit(req, 'product.price', `${p.code}: ${p.price} → ${price}`);
    return { id };
  }
  const code = str(b.code, 30) || nextCode(req.t.id, 'product_seq', 'HH');
  const r = db.prepare('INSERT INTO products (tenant_id, code, name, unit, price, category_id, quick) VALUES (?,?,?,?,?,?,?)')
    .run(req.t.id, code, name, str(b.unit, 20), price, categoryId, b.quick ? 1 : 0);
  return { id: r.lastInsertRowid, code };
}
api.post('/products', CASHIER, wrap((req) => saveProduct(req, null, req.body, catId(req, req.body.category_id))));
api.put('/products/:id', CASHIER, wrap((req) => saveProduct(req, int(req.params.id), req.body, catId(req, req.body.category_id))));
api.post('/products/import', OWNER, wrap((req) => {
  const rows = Array.isArray(req.body.rows) ? req.body.rows.slice(0, 20000) : bad('Không có dữ liệu');
  let n = 0;
  db.transaction(() => { for (const r of rows) { if (str(r.name)) { saveProduct(req, null, r, catIdByName(req, r.category)); n++; } } })();
  audit(req, 'product.import', n);
  return { imported: n };
}));

// ================== HOÁ ĐƠN ==================
function buildItems(req, items) {
  if (!Array.isArray(items) || !items.length) bad('Hoá đơn chưa có hàng');
  if (items.length > 300) bad('Tối đa 300 dòng / hoá đơn');
  const getP = db.prepare('SELECT * FROM products WHERE id=? AND tenant_id=?');
  return items.map((it) => {
    const qty = Math.round(Number(it.qty) * 1000) / 1000;
    if (!(qty > 0) || qty > 1e6) bad('Số lượng không hợp lệ');
    let price = Math.max(0, int(it.price));
    let name = str(it.name, 160), unit = str(it.unit, 20), pid = null;
    if (it.product_id) {
      const p = getP.get(int(it.product_id), req.t.id);
      if (!p) bad('Có hàng hoá không còn tồn tại');
      pid = p.id; name = p.name; unit = p.unit;
      if (price !== p.price && !A.canEditPrice(req.u)) throw new HttpError(403, `Bạn chưa có quyền đổi giá "${p.name}"`);
    } else {
      if (!name) bad('Dòng hàng thiếu tên');
      if (!A.canEditPrice(req.u)) throw new HttpError(403, 'Bạn chưa có quyền thêm dòng hàng tự nhập giá');
    }
    return { product_id: pid, name, unit, qty, price, amount: Math.round(qty * price) };
  });
}
function resolveCustomer(req, b) {
  if (b.customer_id) {
    const c = db.prepare('SELECT id, name FROM customers WHERE id=? AND tenant_id=?').get(int(b.customer_id), req.t.id);
    if (c) return c;
  }
  return { id: null, name: str(b.customer_name, 120) || 'Khách lẻ' };
}
function writeInvoice(req, inv, b) {
  const items = buildItems(req, b.items);
  const subtotal = items.reduce((s, i) => s + i.amount, 0);
  const discount = Math.min(subtotal, Math.max(0, int(b.discount)));
  if (discount && !A.canEditPrice(req.u)) throw new HttpError(403, 'Bạn chưa có quyền giảm giá');
  const c = resolveCustomer(req, b);
  const total = subtotal - discount;
  let id = inv && inv.id;
  if (id) {
    db.prepare('UPDATE invoices SET customer_id=?, customer_name=?, subtotal=?, discount=?, total=?, note=? WHERE id=?')
      .run(c.id, c.name, subtotal, discount, total, str(b.note, 500), id);
    db.prepare('DELETE FROM invoice_items WHERE invoice_id=?').run(id);
  } else {
    const code = nextCode(req.t.id, 'invoice_seq', 'HD');
    id = db.prepare(`INSERT INTO invoices (tenant_id, code, customer_id, customer_name, status, subtotal, discount, total, note, created_by)
      VALUES (?,?,?,?, 'pending', ?,?,?,?,?)`).run(req.t.id, code, c.id, c.name, subtotal, discount, total, str(b.note, 500), req.u.id).lastInsertRowid;
  }
  const ins = db.prepare('INSERT INTO invoice_items (invoice_id, product_id, name, unit, qty, price, amount) VALUES (?,?,?,?,?,?,?)');
  for (const i of items) ins.run(id, i.product_id, i.name, i.unit, i.qty, i.price, i.amount);
  return { id, total };
}
function payInvoice(req, id, b) {
  if (!['owner', 'cashier'].includes(req.u.role)) throw new HttpError(403, 'Chỉ thu ngân / chủ tiệm được thu tiền');
  const method = b.method === 'transfer' ? 'transfer' : 'cash';
  const r = db.prepare(`UPDATE invoices SET status='paid', pay_method=?, cash_given=?, paid_by=?, paid_at=? WHERE id=? AND tenant_id=? AND status='pending'`)
    .run(method, Math.max(0, int(b.cash_given)), req.u.id, nowISO(), id, req.t.id);
  if (!r.changes) bad('Hoá đơn không ở trạng thái chờ thanh toán');
}
function loadInvoice(req, id) {
  const inv = db.prepare(`SELECT i.*, u1.name AS created_by_name, u2.name AS paid_by_name FROM invoices i
    LEFT JOIN users u1 ON u1.id = i.created_by LEFT JOIN users u2 ON u2.id = i.paid_by
    WHERE i.id = ? AND i.tenant_id = ?`).get(id, req.t.id);
  if (!inv) throw new HttpError(404, 'Không tìm thấy hoá đơn');
  inv.items = db.prepare('SELECT * FROM invoice_items WHERE invoice_id=? ORDER BY id').all(id);
  return inv;
}

api.get('/invoices', wrap((req) => {
  const where = ['i.tenant_id = ?'], args = [req.t.id];
  if (['pending', 'paid', 'cancelled'].includes(req.query.status)) { where.push('i.status = ?'); args.push(req.query.status); }
  if (isYMD(req.query.from)) { where.push('i.created_at >= ?'); args.push(localDayStartUTC(req.query.from)); }
  if (isYMD(req.query.to)) { where.push('i.created_at < ?'); args.push(localDayStartUTC(addDays(req.query.to, 1))); }
  if (req.query.q) { where.push('(i.code LIKE ? OR i.customer_name LIKE ? OR i.note LIKE ?)'); const q = `%${str(req.query.q, 60)}%`; args.push(q, q, q); }
  if (req.u.role === 'staff') { where.push('i.created_by = ?'); args.push(req.u.id); }
  return db.prepare(`SELECT i.id, i.code, i.customer_name, i.status, i.total, i.pay_method, i.note, i.created_at, i.paid_at,
      u1.name AS created_by_name, u2.name AS paid_by_name
    FROM invoices i LEFT JOIN users u1 ON u1.id = i.created_by LEFT JOIN users u2 ON u2.id = i.paid_by
    WHERE ${where.join(' AND ')} ORDER BY i.id DESC LIMIT 500`).all(...args);
}));
api.get('/invoices/:id', wrap((req) => {
  const inv = loadInvoice(req, int(req.params.id));
  if (req.u.role === 'staff' && inv.created_by !== req.u.id) throw new HttpError(403, 'Không có quyền xem');
  return inv;
}));
// tạo mới: action = 'save' (lưu tạm) | 'pay' (thu tiền luôn)
api.post('/invoices', wrap((req) => {
  const out = db.transaction(() => {
    const r = writeInvoice(req, null, req.body);
    if (req.body.action === 'pay') payInvoice(req, r.id, req.body.payment || {});
    return r;
  })();
  return loadInvoice(req, out.id);
}));
api.put('/invoices/:id', wrap((req) => {
  const id = int(req.params.id);
  db.transaction(() => {
    const inv = db.prepare('SELECT * FROM invoices WHERE id=? AND tenant_id=?').get(id, req.t.id);
    if (!inv) throw new HttpError(404, 'Không tìm thấy hoá đơn');
    if (inv.status !== 'pending') bad('Chỉ sửa được hoá đơn đang lưu tạm');
    if (req.u.role === 'staff' && inv.created_by !== req.u.id) throw new HttpError(403, 'Không có quyền sửa');
    writeInvoice(req, inv, req.body);
    if (req.body.action === 'pay') payInvoice(req, id, req.body.payment || {});
  })();
  return loadInvoice(req, id);
}));
api.post('/invoices/:id/pay', CASHIER, wrap((req) => { payInvoice(req, int(req.params.id), req.body); return loadInvoice(req, int(req.params.id)); }));
api.post('/invoices/:id/cancel', CASHIER, wrap((req) => {
  const id = int(req.params.id);
  const inv = db.prepare('SELECT * FROM invoices WHERE id=? AND tenant_id=?').get(id, req.t.id);
  if (!inv) throw new HttpError(404, 'Không tìm thấy hoá đơn');
  if (inv.status === 'cancelled') bad('Hoá đơn đã huỷ');
  if (inv.status === 'paid' && req.u.role !== 'owner') throw new HttpError(403, 'Chỉ chủ tiệm được huỷ hoá đơn đã thu tiền');
  db.prepare("UPDATE invoices SET status='cancelled' WHERE id=?").run(id);
  audit(req, 'invoice.cancel', `${inv.code} (${inv.status}, ${inv.total})`);
  return { ok: true };
}));
api.post('/invoices/purge', OWNER, wrap((req) => {
  const days = Math.max(1, int(req.body.older_than_days) || 30);
  const cutoff = new Date(Date.now() - days * 86400e3).toISOString();
  const r = db.prepare("DELETE FROM invoices WHERE tenant_id=? AND status IN ('paid','cancelled') AND created_at < ?").run(req.t.id, cutoff);
  audit(req, 'invoice.purge', `${r.changes} hoá đơn > ${days} ngày`);
  return { deleted: r.changes };
}));

// ================== CHẤM CÔNG ==================
api.get('/attendance/today', wrap((req) =>
  db.prepare('SELECT * FROM attendance WHERE tenant_id=? AND user_id=? AND work_date=? ORDER BY id').all(req.t.id, req.u.id, localDate())));
api.post('/attendance/check', wrap((req) => {
  const open = db.prepare('SELECT * FROM attendance WHERE tenant_id=? AND user_id=? AND check_out IS NULL ORDER BY id DESC LIMIT 1').get(req.t.id, req.u.id);
  if (open) {
    db.prepare('UPDATE attendance SET check_out=? WHERE id=?').run(nowISO(), open.id);
    return { state: 'out' };
  }
  db.prepare('INSERT INTO attendance (tenant_id, user_id, work_date, check_in) VALUES (?,?,?,?)').run(req.t.id, req.u.id, localDate(), nowISO());
  return { state: 'in' };
}));
api.get('/attendance', wrap((req) => {
  const month = /^\d{4}-\d{2}$/.test(req.query.month || '') ? req.query.month : localDate().slice(0, 7);
  const args = [req.t.id, month + '%'];
  let extra = '';
  if (req.u.role !== 'owner') { extra = 'AND a.user_id = ?'; args.push(req.u.id); }
  else if (req.query.user_id) { extra = 'AND a.user_id = ?'; args.push(int(req.query.user_id)); }
  return db.prepare(`SELECT a.*, u.name AS user_name FROM attendance a JOIN users u ON u.id = a.user_id
    WHERE a.tenant_id = ? AND a.work_date LIKE ? ${extra} ORDER BY a.work_date DESC, a.check_in DESC`).all(...args);
}));
api.put('/attendance/:id', OWNER, wrap((req) => {
  const ci = new Date(req.body.check_in), co = req.body.check_out ? new Date(req.body.check_out) : null;
  if (isNaN(ci) || (co && (isNaN(co) || co < ci))) bad('Giờ vào/ra không hợp lệ');
  const r = db.prepare('UPDATE attendance SET check_in=?, check_out=?, work_date=? WHERE id=? AND tenant_id=?')
    .run(ci.toISOString(), co ? co.toISOString() : null, localDate(ci), int(req.params.id), req.t.id);
  if (!r.changes) throw new HttpError(404, 'Không tìm thấy');
  audit(req, 'attendance.edit', req.params.id);
  return { ok: true };
}));

// ================== THỐNG KÊ (chủ tiệm) ==================
api.get('/stats', OWNER, wrap((req) => {
  const today = localDate();
  const from = isYMD(req.query.from) ? req.query.from : addDays(today, -29);
  const to = isYMD(req.query.to) ? req.query.to : today;
  const group = ['day', 'month', 'year'].includes(req.query.group) ? req.query.group : 'day';
  const fmt = { day: '%Y-%m-%d', month: '%Y-%m', year: '%Y' }[group];
  const a = localDayStartUTC(from), b = localDayStartUTC(addDays(to, 1));
  const base = `FROM invoices i WHERE i.tenant_id = ? AND i.status = 'paid' AND i.paid_at >= ? AND i.paid_at < ?`;
  const args = [req.t.id, a, b];
  const sum = db.prepare(`SELECT COUNT(*) AS bills, COALESCE(SUM(total),0) AS revenue, COALESCE(SUM(discount),0) AS discount,
      COALESCE(SUM(CASE WHEN pay_method='cash' THEN total END),0) AS cash,
      COALESCE(SUM(CASE WHEN pay_method='transfer' THEN total END),0) AS transfer ${base}`).get(...args);
  const series = db.prepare(`SELECT strftime('${fmt}', i.paid_at, ${tzMod}) AS k, SUM(total) AS revenue, COUNT(*) AS bills ${base} GROUP BY k ORDER BY k`).all(...args);
  const byStaff = db.prepare(`SELECT COALESCE(u.name,'(đã xoá)') AS name, COUNT(*) AS bills, SUM(i.total) AS revenue
    FROM invoices i LEFT JOIN users u ON u.id = i.created_by WHERE i.tenant_id = ? AND i.status='paid' AND i.paid_at >= ? AND i.paid_at < ?
    GROUP BY i.created_by ORDER BY revenue DESC`).all(...args);
  const byCashier = db.prepare(`SELECT COALESCE(u.name,'(đã xoá)') AS name, COUNT(*) AS bills, SUM(i.total) AS revenue
    FROM invoices i LEFT JOIN users u ON u.id = i.paid_by WHERE i.tenant_id = ? AND i.status='paid' AND i.paid_at >= ? AND i.paid_at < ?
    GROUP BY i.paid_by ORDER BY revenue DESC`).all(...args);
  const topProducts = db.prepare(`SELECT it.name, SUM(it.qty) AS qty, SUM(it.amount) AS amount
    FROM invoice_items it JOIN invoices i ON i.id = it.invoice_id
    WHERE i.tenant_id = ? AND i.status='paid' AND i.paid_at >= ? AND i.paid_at < ?
    GROUP BY it.name ORDER BY amount DESC LIMIT 10`).all(...args);
  const pending = db.prepare(`SELECT COUNT(*) AS n, COALESCE(SUM(total),0) AS total FROM invoices WHERE tenant_id=? AND status='pending'`).get(req.t.id);
  const todayRev = db.prepare(`SELECT COALESCE(SUM(total),0) AS v, COUNT(*) AS n FROM invoices WHERE tenant_id=? AND status='paid' AND paid_at >= ?`)
    .get(req.t.id, localDayStartUTC(today));
  return { from, to, group, summary: sum, series, byStaff, byCashier, topProducts, pending, today: todayRev };
}));

api.get('/audit', OWNER, wrap((req) => db.prepare(`SELECT a.*, u.name AS user_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id
  WHERE a.tenant_id = ? ORDER BY a.id DESC LIMIT 300`).all(req.t.id)));

// ================== NHÀ CUNG CẤP (super admin) ==================
const sa = express.Router();
sa.post('/login', wrap((req, res) => {
  const g = A.loginGuard(`sa|${req.ip}`);
  if (g.blocked) throw new HttpError(429, 'Sai quá nhiều lần. Thử lại sau 15 phút.');
  const a = Buffer.from(String(req.body.password || '')), b = Buffer.from(SA_PASSWORD);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { g.fail(); throw new HttpError(401, 'Sai mật khẩu'); }
  g.ok();
  A.createSession(res, 'sa', null, null);
  return { ok: true };
}));
sa.post('/logout', wrap((req, res) => { A.destroySession(req, res, 'sa'); return { ok: true }; }));
sa.use(A.requireSA);
sa.get('/tenants', wrap(() => db.prepare(`SELECT t.id, t.code, t.name, t.phone, t.address, t.plan, t.expires_at, t.active, t.note, t.created_at,
    (SELECT COUNT(*) FROM users u WHERE u.tenant_id = t.id) AS users,
    (SELECT COUNT(*) FROM invoices i WHERE i.tenant_id = t.id) AS invoices,
    (SELECT MAX(created_at) FROM invoices i WHERE i.tenant_id = t.id) AS last_invoice
  FROM tenants t ORDER BY t.id DESC`).all()));
sa.post('/tenants', wrap((req) => {
  const b = req.body;
  const code = str(b.code, 40).toLowerCase();
  if (!/^[a-z0-9-]{3,40}$/.test(code)) bad('Mã tiệm 3–40 ký tự: chữ thường không dấu, số, dấu -');
  if (!str(b.name)) bad('Nhập tên tiệm');
  const owner = str(b.owner_username || 'admin', 40).toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(owner)) bad('Tên đăng nhập chủ tiệm không hợp lệ');
  if (String(b.owner_password || '').length < 6) bad('Mật khẩu chủ tiệm tối thiểu 6 ký tự');
  const months = Math.max(0, int(b.months));
  const days = months ? 0 : Math.max(1, int(b.trial_days) || 14);
  const exp = new Date(); if (months) exp.setMonth(exp.getMonth() + months); else exp.setDate(exp.getDate() + days);
  const id = db.transaction(() => {
    const tid = db.prepare('INSERT INTO tenants (code, name, phone, address, plan, expires_at, note) VALUES (?,?,?,?,?,?,?)')
      .run(code, str(b.name, 120), str(b.phone, 30), str(b.address), str(b.plan, 30) || 'basic', exp.toISOString(), str(b.note, 500)).lastInsertRowid;
    db.prepare("INSERT INTO users (tenant_id, username, name, role, pass_hash) VALUES (?,?,?,'owner',?)")
      .run(tid, owner, str(b.owner_name, 80) || 'Chủ tiệm', A.hashPassword(b.owner_password));
    return tid;
  })();
  return { id };
}));
sa.put('/tenants/:id', wrap((req) => {
  const t = db.prepare('SELECT * FROM tenants WHERE id=?').get(int(req.params.id));
  if (!t) throw new HttpError(404, 'Không tìm thấy tiệm');
  const b = req.body;
  let exp = t.expires_at;
  if (b.extend_months) {
    const base = new Date(Math.max(Date.now(), Date.parse(t.expires_at)));
    base.setMonth(base.getMonth() + int(b.extend_months));
    exp = base.toISOString();
  } else if (b.expires_at && !isNaN(Date.parse(b.expires_at))) exp = new Date(b.expires_at).toISOString();
  db.prepare('UPDATE tenants SET name=?, phone=?, plan=?, active=?, expires_at=?, note=? WHERE id=?')
    .run(str(b.name ?? t.name, 120) || t.name, str(b.phone ?? t.phone, 30), str(b.plan ?? t.plan, 30), b.active === undefined ? t.active : (b.active ? 1 : 0),
      exp, str(b.note ?? t.note, 500), t.id);
  if (b.reset_owner_password) {
    if (String(b.reset_owner_password).length < 6) bad('Mật khẩu tối thiểu 6 ký tự');
    const o = db.prepare("SELECT id FROM users WHERE tenant_id=? AND role='owner' ORDER BY id LIMIT 1").get(t.id);
    if (o) {
      db.prepare('UPDATE users SET pass_hash=?, active=1 WHERE id=?').run(A.hashPassword(b.reset_owner_password), o.id);
      db.prepare("DELETE FROM sessions WHERE kind='user' AND user_id=?").run(o.id);
    }
  }
  return { ok: true, expires_at: exp };
}));

app.use('/api/sa', sa);
app.use('/api', api);
app.use('/api', (req, res) => res.status(404).json({ error: 'Không có API này' }));

// ---------- giao diện ----------
const PUB = path.join(__dirname, '..', 'public');
app.use(express.static(PUB, { index: false, maxAge: '1h' }));
app.get('/quantri', (req, res) => res.sendFile(path.join(PUB, 'admin.html')));
app.get('/{*any}', (req, res) => res.sendFile(path.join(PUB, 'index.html')));

// ---------- việc định kỳ: xoá phiên hết hạn + hoá đơn quá hạn lưu ----------
function housekeeping() {
  db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now());
  const shops = db.prepare('SELECT id, keep_days FROM tenants WHERE keep_days > 0').all();
  for (const s of shops) {
    const cutoff = new Date(Date.now() - s.keep_days * 86400e3).toISOString();
    db.prepare("DELETE FROM invoices WHERE tenant_id=? AND status IN ('paid','cancelled') AND created_at < ?").run(s.id, cutoff);
  }
}
housekeeping();
setInterval(housekeeping, 6 * 3600e3).unref();

if (require.main === module) {
  app.listen(PORT, () => console.log(`Đang chạy: http://localhost:${PORT}  |  Quản trị: http://localhost:${PORT}/quantri`));
}
module.exports = app;
