// Băm mật khẩu, phiên đăng nhập (cookie), middleware phân quyền.
const crypto = require('crypto');
const db = require('./db');

const SESSION_DAYS = 7;
const COOKIE_SECURE = process.env.COOKIE_SECURE === '1';

function hashPassword(pw) {
  const salt = crypto.randomBytes(16).toString('hex');
  const hash = crypto.scryptSync(String(pw), salt, 64).toString('hex');
  return `${salt}:${hash}`;
}
function verifyPassword(pw, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const test = crypto.scryptSync(String(pw), salt, 64);
  const orig = Buffer.from(hash, 'hex');
  return orig.length === test.length && crypto.timingSafeEqual(orig, test);
}
const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

function parseCookies(req) {
  const out = {};
  (req.headers.cookie || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}
function setCookie(res, name, value, maxAgeSec) {
  const parts = [`${name}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax', `Max-Age=${maxAgeSec}`];
  if (COOKIE_SECURE) parts.push('Secure');
  const prev = res.getHeader('Set-Cookie');
  res.setHeader('Set-Cookie', [].concat(prev || [], parts.join('; ')));
}

function createSession(res, kind, userId, tenantId) {
  const token = crypto.randomBytes(32).toString('hex');
  const exp = Date.now() + SESSION_DAYS * 86400e3;
  db.prepare('INSERT INTO sessions (token_hash, kind, user_id, tenant_id, expires_at) VALUES (?,?,?,?,?)')
    .run(sha(token), kind, userId, tenantId, exp);
  setCookie(res, kind === 'sa' ? 'said' : 'sid', token, SESSION_DAYS * 86400);
}
function destroySession(req, res, kind) {
  const name = kind === 'sa' ? 'said' : 'sid';
  const tok = parseCookies(req)[name];
  if (tok) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha(tok));
  setCookie(res, name, '', 0);
}
function getSession(req, kind) {
  const tok = parseCookies(req)[kind === 'sa' ? 'said' : 'sid'];
  if (!tok) return null;
  const s = db.prepare('SELECT * FROM sessions WHERE token_hash = ? AND kind = ?').get(sha(tok), kind);
  if (!s) return null;
  if (s.expires_at < Date.now()) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(s.token_hash);
    return null;
  }
  return s;
}

function tenantBlockReason(t) {
  if (!t) return 'Tiệm không tồn tại';
  if (!t.active) return 'Tài khoản tiệm đang bị khoá. Liên hệ nhà cung cấp.';
  if (new Date(t.expires_at).getTime() < Date.now()) return 'Gói thuê đã hết hạn. Liên hệ nhà cung cấp để gia hạn.';
  return null;
}

// Middleware: bắt buộc đăng nhập tài khoản tiệm. Gắn req.u và req.t
function requireUser(req, res, next) {
  const s = getSession(req, 'user');
  if (!s) return res.status(401).json({ error: 'Chưa đăng nhập' });
  const u = db.prepare('SELECT id, tenant_id, username, name, role, can_edit_price, active FROM users WHERE id = ?').get(s.user_id);
  if (!u || !u.active || u.tenant_id !== s.tenant_id) return res.status(401).json({ error: 'Tài khoản không hợp lệ' });
  const t = db.prepare('SELECT * FROM tenants WHERE id = ?').get(u.tenant_id);
  const block = tenantBlockReason(t);
  if (block) return res.status(402).json({ error: block });
  req.u = u;
  req.t = t;
  next();
}
const allow = (...roles) => (req, res, next) =>
  roles.includes(req.u.role) ? next() : res.status(403).json({ error: 'Bạn không có quyền làm việc này' });

const canEditPrice = (u) => u.role === 'owner' || !!u.can_edit_price;

function requireSA(req, res, next) {
  if (!getSession(req, 'sa')) return res.status(401).json({ error: 'Chưa đăng nhập quản trị' });
  next();
}

// Chống dò mật khẩu: tối đa 10 lần sai / 15 phút cho mỗi IP + khoá
const attempts = new Map();
function loginGuard(key) {
  const now = Date.now();
  const a = attempts.get(key) || { n: 0, until: now + 15 * 60e3 };
  if (a.until < now) { a.n = 0; a.until = now + 15 * 60e3; }
  attempts.set(key, a);
  return {
    blocked: a.n >= 10,
    fail: () => { a.n++; },
    ok: () => attempts.delete(key),
  };
}

module.exports = {
  hashPassword, verifyPassword, createSession, destroySession, getSession,
  requireUser, requireSA, allow, canEditPrice, tenantBlockReason, loginGuard,
};
