'use strict';
/* ============================================================
   QUẢN LÝ TIỆM IN – giao diện cho tiệm (chủ tiệm / thu ngân / nhân viên)
   ============================================================ */

// ---------- tiện ích chung ----------
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = (n) => (Math.round(Number(n) || 0)).toLocaleString('vi-VN');
const parseMoney = (s) => Number(String(s ?? '').replace(/[^\d]/g, '')) || 0;
const parseQty = (s) => { const n = Number(String(s ?? '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const norm = (s) => String(s ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'd').toLowerCase();
const pad = (n) => String(n).padStart(2, '0');
const fmtDT = (iso) => { if (!iso) return ''; const d = new Date(iso); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()} ${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const fmtT = (iso) => { if (!iso) return ''; const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const ymd = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ymdLabel = (s) => s.split('-').reverse().join('/');
const toLocalInput = (iso) => { if (!iso) return ''; const d = new Date(iso); return `${ymd(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`; };
const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };
const ROLE_NAME = { owner: 'Chủ tiệm', cashier: 'Thu ngân', staff: 'Nhân viên' };
const STATUS_NAME = { pending: 'Chờ thu tiền', paid: 'Đã thu', cancelled: 'Đã huỷ' };
const METHOD_NAME = { cash: 'Tiền mặt', transfer: 'Chuyển khoản' };
const BANKS = [
  ['970436', 'Vietcombank'], ['970415', 'VietinBank'], ['970418', 'BIDV'], ['970405', 'Agribank'], ['970422', 'MB Bank'],
  ['970407', 'Techcombank'], ['970416', 'ACB'], ['970432', 'VPBank'], ['970423', 'TPBank'], ['970403', 'Sacombank'],
  ['970441', 'VIB'], ['970437', 'HDBank'], ['970443', 'SHB'], ['970448', 'OCB'], ['970426', 'MSB'], ['970440', 'SeABank'],
  ['970431', 'Eximbank'], ['970449', 'LPBank'], ['970428', 'Nam A Bank'],
];

function toast(msg, type = '') {
  const d = document.createElement('div');
  d.className = type; d.textContent = msg;
  $('#toast').appendChild(d);
  setTimeout(() => d.remove(), type === 'e' ? 4500 : 2500);
}

async function api(path, opts = {}) {
  const o = { method: opts.method || 'GET', headers: {}, credentials: 'same-origin' };
  if (opts.body !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(opts.body); }
  const res = await fetch('/api' + path, o);
  let data = null;
  try { data = await res.json(); } catch { /* bỏ qua */ }
  if (res.status === 401 && path !== '/login') { showLogin(); throw new Error('Phiên đăng nhập đã hết'); }
  if (res.status === 402) { showLogin(data && data.error); throw new Error(data && data.error); }
  if (!res.ok) throw new Error((data && data.error) || 'Lỗi ' + res.status);
  return data;
}
const post = (p, body = {}) => api(p, { method: 'POST', body });
const put = (p, body = {}) => api(p, { method: 'PUT', body });
const del = (p) => api(p, { method: 'DELETE' });
const fail = (e) => toast(e.message, 'e');

// ---------- modal ----------
let modalStack = [];
function modal({ title, body, foot = '', wide = false, onClose }) {
  const mask = document.createElement('div');
  mask.className = 'mask';
  mask.innerHTML = `<div class="modal ${wide ? 'wide' : ''}"><div class="hd"><h3>${esc(title)}</h3><button class="x" data-x>&times;</button></div>
    <div class="bd">${body}</div>${foot ? `<div class="ft">${foot}</div>` : ''}</div>`;
  document.body.appendChild(mask);
  const m = { el: mask, close() { mask.remove(); modalStack = modalStack.filter((x) => x !== m); onClose && onClose(); } };
  mask.addEventListener('mousedown', (e) => { if (e.target === mask) m.close(); });
  $('[data-x]', mask).onclick = () => m.close();
  modalStack.push(m);
  const first = $('input:not([type=hidden]):not([readonly]):not([disabled]),select,textarea', mask);
  if (first) setTimeout(() => first.focus(), 30);
  return m;
}
function confirmBox(text, okLabel = 'Đồng ý', danger = false) {
  return new Promise((resolve) => {
    let done = false;
    const m = modal({ title: 'Xác nhận', body: `<p style="margin:0">${esc(text)}</p>`,
      foot: `<button class="btn" data-no>Không</button><button class="btn ${danger ? 'danger' : 'pri'}" data-ok>${esc(okLabel)}</button>`,
      onClose: () => { if (!done) resolve(false); } });
    $('[data-no]', m.el).onclick = () => m.close();
    $('[data-ok]', m.el).onclick = () => { done = true; m.close(); resolve(true); };
    setTimeout(() => $('[data-ok]', m.el).focus(), 40);
  });
}

// ---------- Excel ----------
function readExcel(file) {
  return new Promise((resolve, reject) => {
    if (!window.XLSX) return reject(new Error('Chưa tải được thư viện Excel, kiểm tra mạng'));
    const r = new FileReader();
    r.onload = () => {
      try {
        const wb = XLSX.read(r.result, { type: 'array' });
        resolve(XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { header: 1, defval: '' }));
      } catch (e) { reject(new Error('Không đọc được file Excel')); }
    };
    r.onerror = () => reject(new Error('Không đọc được file'));
    r.readAsArrayBuffer(file);
  });
}
// Dò dòng tiêu đề và cột theo luật đặt tên (MISA, KiotViet hay file tự làm đều được)
function mapSheet(rows, rules) {
  for (let h = 0; h < Math.min(rows.length, 15); h++) {
    const head = rows[h].map(norm);
    const cols = {};
    for (const [key, test] of Object.entries(rules)) {
      const i = head.findIndex((c, idx) => c && test(c) && !Object.values(cols).includes(idx));
      if (i >= 0) cols[key] = i;
    }
    if (cols.name !== undefined) {
      return rows.slice(h + 1).map((r) => {
        const o = {};
        for (const [k, i] of Object.entries(cols)) o[k] = String(r[i] ?? '').trim();
        return o;
      }).filter((o) => o.name);
    }
  }
  return null;
}
function exportExcel(filename, header, rows) {
  if (!window.XLSX) return toast('Chưa tải được thư viện Excel', 'e');
  const ws = XLSX.utils.aoa_to_sheet([header, ...rows]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Data');
  XLSX.writeFile(wb, filename);
}
function pickFile(accept, cb) {
  const i = document.createElement('input');
  i.type = 'file'; i.accept = accept;
  i.onchange = () => i.files[0] && cb(i.files[0]);
  i.click();
}

// ---------- in hoá đơn khổ 80mm ----------
function printReceipt(inv) {
  const s = ME.shop;
  const rows = inv.items.map((it) => `<tr><td colspan="3">${esc(it.name)}</td></tr>
    <tr><td>${Number(it.qty).toLocaleString('vi-VN')} ${esc(it.unit || '')} x ${money(it.price)}</td><td></td><td class="r">${money(it.amount)}</td></tr>`).join('');
  const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
    @page{size:80mm auto;margin:0}
    body{width:72mm;margin:0 auto;padding:3mm 0;font:12px/1.35 Arial,sans-serif;color:#000}
    h2{font-size:15px;margin:0;text-align:center} .c{text-align:center} .r{text-align:right}
    table{width:100%;border-collapse:collapse} td{padding:1px 0;vertical-align:top}
    hr{border:0;border-top:1px dashed #000;margin:5px 0} .tot td{font-size:14px;font-weight:bold}
  </style></head><body>
    <h2>${esc(s.name)}</h2>
    ${s.address ? `<div class="c">${esc(s.address)}</div>` : ''}${s.phone ? `<div class="c">ĐT: ${esc(s.phone)}</div>` : ''}
    <hr><div class="c"><b>HOÁ ĐƠN BÁN HÀNG</b><br>Số: ${esc(inv.code)} – ${fmtDT(inv.paid_at || inv.created_at)}</div>
    <div>Khách: ${esc(inv.customer_name)}</div>
    <div>Thu ngân: ${esc(inv.paid_by_name || inv.created_by_name || ME.user.name)}</div>
    <hr><table>${rows}</table><hr>
    <table>
      <tr><td>Tổng tiền hàng</td><td class="r">${money(inv.subtotal)}</td></tr>
      ${inv.discount ? `<tr><td>Giảm giá</td><td class="r">-${money(inv.discount)}</td></tr>` : ''}
      <tr class="tot"><td>Tổng thanh toán</td><td class="r">${money(inv.total)}</td></tr>
      ${inv.status === 'paid' ? `<tr><td>Hình thức</td><td class="r">${METHOD_NAME[inv.pay_method] || ''}</td></tr>` : '<tr><td colspan="2" class="c"><b>CHƯA THANH TOÁN</b></td></tr>'}
      ${inv.pay_method === 'cash' && inv.cash_given ? `<tr><td>Khách đưa</td><td class="r">${money(inv.cash_given)}</td></tr><tr><td>Trả lại</td><td class="r">${money(Math.max(0, inv.cash_given - inv.total))}</td></tr>` : ''}
    </table>
    ${inv.note ? `<hr><div>Ghi chú: ${esc(inv.note)}</div>` : ''}
    <hr><div class="c">${esc(s.receipt_footer || '')}</div>
  </body></html>`;
  let f = $('#printFrame');
  if (f) f.remove();
  f = document.createElement('iframe');
  f.id = 'printFrame';
  f.style.cssText = 'position:fixed;width:0;height:0;border:0;right:0;bottom:0';
  document.body.appendChild(f);
  f.contentDocument.open(); f.contentDocument.write(html); f.contentDocument.close();
  setTimeout(() => { f.contentWindow.focus(); f.contentWindow.print(); }, 250);
}
const qrUrl = (amount, info) => {
  const s = ME.shop;
  if (!s.bank_bin || !s.bank_account) return '';
  return `https://img.vietqr.io/image/${encodeURIComponent(s.bank_bin)}-${encodeURIComponent(s.bank_account)}-compact2.png?amount=${Math.round(amount)}&addInfo=${encodeURIComponent(info)}&accountName=${encodeURIComponent(s.bank_holder || '')}`;
};

/* Hộp thu tiền dùng chung.
   getCode(): async, trả về mã hoá đơn (lưu tạm trước nếu cần) để ghi nội dung chuyển khoản.
   onPay({method, cash_given}, printIt): async, thực hiện thu tiền. */
function openPay({ total, code, getCode, onPay }) {
  let method = 'cash';
  const qs = [...new Set([total, Math.ceil(total / 10000) * 10000, Math.ceil(total / 50000) * 50000, Math.ceil(total / 100000) * 100000, 200000, 500000])]
    .filter((v) => v >= total).sort((a, b) => a - b).slice(0, 5);
  const m = modal({
    title: 'Thanh toán',
    body: `<div class="paybox">
      <div class="totals"><div class="line"><span>Khách cần trả</span><span class="big">${money(total)}</span></div></div>
      <div class="seg"><button data-m="cash" class="on">Tiền mặt</button><button data-m="transfer">Chuyển khoản</button></div>
      <div data-cash>
        <label class="f"><span>Khách đưa</span><input class="inp num" id="pGiven" value="${money(total)}" inputmode="numeric"></label>
        <div class="cashq">${qs.map((v) => `<button class="btn sm" data-q="${v}">${money(v)}</button>`).join('')}</div>
        <div class="line row"><span class="grow">Tiền thừa trả khách</span><b id="pChange">0</b></div>
      </div>
      <div data-tr class="hidden qr"><div id="pQr" class="mute">Đang tạo mã QR…</div></div>
      <label class="row" style="margin-top:12px"><input type="checkbox" id="pPrint" checked> In hoá đơn sau khi thu</label>
    </div>`,
    foot: `<button class="btn" data-x2>Đóng</button><button class="btn acc lg" id="pOk">Xác nhận đã thu <span class="kbd">Enter</span></button>`,
  });
  const el = m.el, given = $('#pGiven', el);
  const upd = () => { $('#pChange', el).textContent = money(Math.max(0, parseMoney(given.value) - total)); };
  given.oninput = () => { const v = parseMoney(given.value); given.value = v ? money(v) : ''; upd(); };
  given.onfocus = () => given.select();
  $$('[data-q]', el).forEach((b) => (b.onclick = () => { given.value = money(b.dataset.q); upd(); $('#pOk', el).focus(); }));
  $('[data-x2]', el).onclick = () => m.close();
  $$('[data-m]', el).forEach((b) => (b.onclick = async () => {
    method = b.dataset.m;
    $$('[data-m]', el).forEach((x) => x.classList.toggle('on', x === b));
    $('[data-cash]', el).classList.toggle('hidden', method !== 'cash');
    $('[data-tr]', el).classList.toggle('hidden', method !== 'transfer');
    if (method === 'transfer') {
      if (!ME.shop.bank_account) { $('#pQr', el).innerHTML = 'Chưa cài tài khoản ngân hàng (Cài đặt → Ngân hàng). Vẫn có thể xác nhận đã nhận chuyển khoản.'; return; }
      try {
        const c = code || (getCode && (code = await getCode()));
        const url = qrUrl(total, `${ME.shop.code} ${c || ''}`.trim());
        $('#pQr', el).innerHTML = `<img src="${esc(url)}" alt="QR chuyển khoản"><div class="mute" style="margin-top:6px">Nội dung: <b>${esc(ME.shop.code)} ${esc(c || '')}</b></div>`;
      } catch (e) { $('#pQr', el).textContent = e.message; }
    }
  }));
  upd();
  const ok = async () => {
    const btn = $('#pOk', el);
    if (btn.disabled) return;
    if (method === 'cash' && parseMoney(given.value) && parseMoney(given.value) < total) return toast('Khách đưa chưa đủ tiền', 'e');
    btn.disabled = true;
    try {
      await onPay({ method, cash_given: method === 'cash' ? parseMoney(given.value) : 0 }, $('#pPrint', el).checked);
      m.close();
    } catch (e) { fail(e); btn.disabled = false; }
  };
  $('#pOk', el).onclick = ok;
  el.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') { e.preventDefault(); ok(); } });
  setTimeout(() => given.focus(), 40);
  return m;
}

/* ============================================================
   KHỞI ĐỘNG / ĐĂNG NHẬP / ĐIỀU HƯỚNG
   ============================================================ */
let ME = null;
let current = null; // view đang mở: { onKey, destroy }

function showLogin(msg) {
  ME = null;
  $('#app').classList.add('hidden');
  $('#login').classList.remove('hidden');
  modalStack.slice().forEach((m) => m.close());
  $('#signupForm').classList.add('hidden');
  $('#loginForm').classList.remove('hidden');
  const f = $('#loginForm');
  f.shop.value = localStorage.getItem('shop') || '';
  f.username.value = localStorage.getItem('username') || '';
  $('#loginErr').textContent = msg || '';
  (f.shop.value ? (f.username.value ? f.password : f.username) : f.shop).focus();
}
$('#loginForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target;
  $('#loginErr').textContent = '';
  try {
    await post('/login', { shop: f.shop.value.trim(), username: f.username.value.trim(), password: f.password.value });
    localStorage.setItem('shop', f.shop.value.trim().toLowerCase());
    localStorage.setItem('username', f.username.value.trim().toLowerCase());
    f.password.value = '';
    await boot();
  } catch (err) { $('#loginErr').textContent = err.message; }
});

// ---------- đăng ký tiệm mới ----------
const showForm = (signup) => {
  $('#loginForm').classList.toggle('hidden', signup);
  $('#signupForm').classList.toggle('hidden', !signup);
  const shown = $(signup ? '#signupForm' : '#loginForm');
  shown.classList.remove('swap'); void shown.offsetWidth; shown.classList.add('swap');
  $(signup ? '#signupForm input[name=name]' : '#loginForm input[name=shop]').focus();
};
api('/signup-info').then((i) => {
  if (!i.allow) return;
  $('#toSignup').classList.remove('hidden');
  $('#trialNote').textContent = `Dùng thử miễn phí ${i.trial_days} ngày, đầy đủ chức năng`;
}).catch(() => {});
$('#goSignup').onclick = (e) => { e.preventDefault(); showForm(true); };
$('#goLogin').onclick = (e) => { e.preventDefault(); showForm(false); };
// tự gợi ý mã tiệm từ tên tiệm (bỏ dấu, nối bằng -)
$('#signupForm').name.addEventListener('input', (e) => {
  const f = e.target.form;
  if (f.shop.dataset.touched) return;
  f.shop.value = norm(e.target.value).replace(/[^a-z0-9]+/g, '').slice(0, 40);
});
$('#signupForm').shop.addEventListener('input', (e) => { e.target.dataset.touched = '1'; e.target.value = norm(e.target.value).replace(/[^a-z0-9-]/g, ''); });
$('#signupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, btn = $('button', f);
  $('#signupErr').textContent = '';
  btn.disabled = true;
  try {
    const r = await post('/signup', Object.fromEntries(new FormData(f)));
    localStorage.setItem('shop', r.shop);
    localStorage.setItem('username', r.username);
    f.reset(); showForm(false);
    await boot();
    modal({ title: 'Tạo tiệm thành công', body: `<p style="margin-top:0">Ghi nhớ thông tin đăng nhập:</p>
      <p>Mã tiệm: <b>${esc(r.shop)}</b><br>Tên đăng nhập: <b>${esc(r.username)}</b></p>
      <p class="mute">Bước tiếp theo: vào <b>Hàng hoá</b> thêm bảng giá, <b>Cài đặt</b> nhập tài khoản ngân hàng để có QR, <b>Nhân viên</b> tạo tài khoản thu ngân.</p>` });
  } catch (err) { $('#signupErr').textContent = err.message; }
  btn.disabled = false;
});

const svg = (p) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`;
const ICONS = {
  'ban-hang': svg('<circle cx="9" cy="21" r="1"/><circle cx="20" cy="21" r="1"/><path d="M1 1h4l2.7 13.4a2 2 0 0 0 2 1.6h9.7a2 2 0 0 0 2-1.6L23 6H6"/>'),
  'hoa-don': svg('<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M16 13H8M16 17H8M10 9H8"/>'),
  'khach-hang': svg('<path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/>'),
  'hang-hoa': svg('<path d="M21 16V8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16z"/><path d="M3.27 6.96 12 12.01l8.73-5.05M12 22.08V12"/>'),
  'nhan-vien': svg('<path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/>'),
  'cham-cong': svg('<circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/>'),
  'thong-ke': svg('<path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/>'),
  'cai-dat': svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>'),
};
const ROUTES = {
  'ban-hang': { label: 'Bán hàng', roles: ['owner', 'cashier', 'staff'], view: viewSale },
  'hoa-don': { label: 'Hoá đơn', roles: ['owner', 'cashier', 'staff'], view: viewInvoices },
  'khach-hang': { label: 'Khách hàng', roles: ['owner', 'cashier', 'staff'], view: viewCustomers },
  'hang-hoa': { label: 'Hàng hoá', roles: ['owner', 'cashier', 'staff'], view: viewProducts },
  'nhan-vien': { label: 'Nhân viên', roles: ['owner'], view: viewUsers },
  'cham-cong': { label: 'Chấm công', roles: ['owner', 'cashier', 'staff'], view: viewAttendance },
  'thong-ke': { label: 'Thống kê', roles: ['owner'], view: viewStats },
  'cai-dat': { label: 'Cài đặt', roles: ['owner', 'cashier', 'staff'], view: viewSettings },
};
const homeRoute = () => (ME.user.role === 'owner' ? 'thong-ke' : 'ban-hang');

async function boot() {
  try { ME = await api('/me'); } catch { return; }
  $('#login').classList.add('hidden');
  $('#app').classList.remove('hidden');
  $('#brand').innerHTML = `${esc(ME.shop.name)}<small>${esc(ME.shop.code)}</small>`;
  $('#who').textContent = `${ME.user.name} · ${ROLE_NAME[ME.user.role]}`;
  $('#menu').innerHTML = Object.entries(ROUTES).filter(([, r]) => r.roles.includes(ME.user.role))
    .map(([k, r], i) => `<a href="#/${k}" data-r="${k}" title="${r.label}" style="--i:${i}"><span class="ic">${ICONS[k]}</span><span class="lb">${r.label}</span></a>`).join('');
  $('#avatar').textContent = (ME.user.name || '?').trim().split(/\s+/).pop().charAt(0).toUpperCase();
  const daysLeft = Math.ceil((Date.parse(ME.shop.expires_at) - Date.now()) / 86400e3);
  const ex = $('#expire');
  if (daysLeft <= 7) { ex.textContent = `Gói thuê còn ${daysLeft} ngày (hết hạn ${fmtDT(ME.shop.expires_at)}). Liên hệ nhà cung cấp để gia hạn.`; ex.classList.remove('hidden'); }
  else ex.classList.add('hidden');
  refreshCheckBtn();
  route();
}
function route() {
  if (!ME) return;
  let key = (location.hash.match(/^#\/([\w-]+)/) || [])[1];
  if (!ROUTES[key] || !ROUTES[key].roles.includes(ME.user.role)) {
    key = homeRoute();
    history.replaceState(null, '', '#/' + key);
  }
  $$('#menu a').forEach((a) => a.classList.toggle('on', a.dataset.r === key));
  $('#crumb').innerHTML = `<span class="ic">${ICONS[key]}</span>${ROUTES[key].label}`;
  $('#app').classList.remove('open');
  if (current && current.destroy) current.destroy();
  current = {};
  const el = $('#view');
  el.innerHTML = '';
  el.classList.remove('enter'); void el.offsetWidth; el.classList.add('enter');
  ROUTES[key].view(el, current);
}
window.addEventListener('hashchange', route);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && modalStack.length) { modalStack[modalStack.length - 1].close(); return; }
  if (!modalStack.length && current && current.onKey) current.onKey(e);
});
$('#btnLogout').onclick = async () => { try { await post('/logout'); } catch { /* */ } showLogin(); };

// ---------- giao diện: sáng/tối, sidebar, hiệu ứng ----------
const isDark = () => document.documentElement.dataset.theme === 'dark';
$$('[data-theme-toggle]').forEach((b) => (b.onclick = () => {
  const t = isDark() ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
  localStorage.setItem('theme', t);
  if (current && current.onTheme) current.onTheme();
}));
if (localStorage.getItem('sideMini') === '1') $('#app').classList.add('mini');
$('#btnCollapse').onclick = () => { const m = $('#app').classList.toggle('mini'); localStorage.setItem('sideMini', m ? '1' : '0'); };
$('#btnMenu').onclick = () => $('#app').classList.toggle('open');
$('#sideMask').onclick = () => $('#app').classList.remove('open');
$$('.eye').forEach((b) => (b.onclick = () => { const i = b.parentElement.querySelector('input'); i.type = i.type === 'password' ? 'text' : 'password'; i.focus(); }));
document.addEventListener('pointerdown', (e) => {
  const b = e.target.closest('.btn.pri,.btn.acc');
  if (!b || b.disabled) return;
  const r = b.getBoundingClientRect(), d = Math.max(r.width, r.height);
  const s = document.createElement('span');
  s.className = 'ripple';
  s.style.cssText = `width:${d}px;height:${d}px;left:${e.clientX - r.left - d / 2}px;top:${e.clientY - r.top - d / 2}px`;
  b.appendChild(s); setTimeout(() => s.remove(), 650);
});
const tickClock = () => { const d = new Date(); $('#clock').textContent = `${pad(d.getHours())}:${pad(d.getMinutes())} · ${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; };
tickClock(); setInterval(tickClock, 15000);
// số liệu chạy từ 0 lên giá trị thật
function countUp(node, to, fmt, ms = 900) {
  const t0 = performance.now();
  const step = (t) => {
    const p = Math.min(1, (t - t0) / ms), e = 1 - Math.pow(1 - p, 3);
    node.textContent = fmt(to * e);
    if (p < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

async function refreshCheckBtn() {
  try {
    const rows = await api('/attendance/today');
    const open = rows.length && !rows[rows.length - 1].check_out;
    const b = $('#btnCheck');
    b.textContent = open ? `Ra ca (vào ${fmtT(rows[rows.length - 1].check_in)})` : 'Vào ca';
    b.classList.toggle('in', !!open);
  } catch { /* */ }
}
$('#btnCheck').onclick = async () => {
  try {
    const r = await post('/attendance/check');
    toast(r.state === 'in' ? 'Đã chấm công vào ca' : 'Đã chấm công ra ca', 'o');
    refreshCheckBtn();
    if (location.hash.startsWith('#/cham-cong')) route();
  } catch (e) { fail(e); }
};

/* ============================================================
   BÁN HÀNG (kiểu MISA: chọn hàng → con trỏ nhảy ngay vào ô số lượng)
   ============================================================ */
const sale = { id: null, code: null, customer: { id: null, name: 'Khách lẻ' }, items: [], discount: 0, note: '' };
const resetSale = () => Object.assign(sale, { id: null, code: null, customer: { id: null, name: 'Khách lẻ' }, items: [], discount: 0, note: '' });
function loadInvoiceIntoSale(inv) {
  Object.assign(sale, {
    id: inv.id, code: inv.code, customer: { id: inv.customer_id, name: inv.customer_name },
    items: inv.items.map((i) => ({ product_id: i.product_id, name: i.name, unit: i.unit, qty: i.qty, price: i.price })),
    discount: inv.discount, note: inv.note || '',
  });
}

async function viewSale(el, cur) {
  const canPrice = ME.user.can_edit_price;
  const canPay = ME.user.role !== 'staff';
  el.innerHTML = `<div class="sale">
    <div class="left">
      <div class="row sale-top">
        <div class="search grow"><input class="inp" id="gs" placeholder="Tìm hàng hoá theo tên / mã (F3)" autocomplete="off"><div class="dd hidden" id="gsDD"></div></div>
        <div class="search cust"><input class="inp" id="cs" placeholder="Khách hàng (F4)" autocomplete="off"><div class="dd hidden" id="csDD"></div></div>
        <button class="btn" id="cAdd" title="Thêm khách mới">+ Khách</button>
      </div>
      <div id="editing"></div>
      <div class="cart"><table class="t"><thead><tr><th style="width:36px">#</th><th>Tên hàng</th><th style="width:70px">ĐVT</th><th class="r">Số lượng</th><th class="r">Đơn giá</th><th class="r" style="width:120px">Thành tiền</th><th style="width:34px"></th></tr></thead>
        <tbody id="cartBody"></tbody></table>
        ${canPrice ? '<div style="padding:8px"><button class="btn sm" id="addFree">+ Dòng tự nhập</button></div>' : ''}
      </div>
    </div>
    <div class="right">
      <div class="card" style="padding:10px"><div class="quick" id="quick"><div class="mute">Đang tải hàng hoá…</div></div></div>
      <div class="card totals">
        <div class="line"><span>Tổng tiền hàng</span><b id="tSub">0</b></div>
        <div class="line"><span>Giảm giá</span><input class="inp num" id="tDisc" style="width:130px" ${canPrice ? '' : 'disabled title="Cần quyền sửa giá"'} inputmode="numeric"></div>
        <div class="line"><span>Khách cần trả</span><span class="big" id="tTotal">0</span></div>
        <textarea class="inp" id="tNote" rows="2" placeholder="Ghi chú hoá đơn"></textarea>
      </div>
      <div class="row sale-act">
        <button class="btn" id="bNew" title="Hoá đơn mới">Mới <span class="kbd">F2</span></button>
        <button class="btn grow" id="bSave">Lưu tạm <span class="kbd">F9</span></button>
        ${canPay ? '<button class="btn acc grow lg" id="bPay">Thanh toán <span class="kbd">F10</span></button>' : ''}
      </div>
    </div></div>`;

  let products = [], customers = [];
  const gs = $('#gs', el), gsDD = $('#gsDD', el), cs = $('#cs', el), csDD = $('#csDD', el);

  // ---- giỏ hàng ----
  const totals = () => {
    const sub = sale.items.reduce((s, i) => s + Math.round(i.qty * i.price), 0);
    sale.discount = Math.min(sale.discount, sub);
    $('#tSub', el).textContent = money(sub);
    $('#tTotal', el).textContent = money(sub - sale.discount);
    return sub - sale.discount;
  };
  function renderCart(focusIdx) {
    const tb = $('#cartBody', el);
    tb.innerHTML = sale.items.length ? sale.items.map((it, i) => `<tr>
      <td class="mute">${i + 1}</td>
      <td>${it.product_id ? esc(it.name) : `<input class="inp" data-f="name" data-i="${i}" value="${esc(it.name)}" placeholder="Tên dịch vụ">`}</td>
      <td>${it.product_id ? esc(it.unit) : `<input class="inp" data-f="unit" data-i="${i}" value="${esc(it.unit)}">`}</td>
      <td class="qty"><input class="inp num" data-f="qty" data-i="${i}" value="${it.qty}" inputmode="decimal"></td>
      <td class="price"><input class="inp num" data-f="price" data-i="${i}" value="${money(it.price)}" ${canPrice ? '' : 'readonly tabindex="-1"'} inputmode="numeric"></td>
      <td class="r b" data-amt="${i}">${money(it.qty * it.price)}</td>
      <td><button class="x" data-del="${i}" title="Xoá dòng">&times;</button></td></tr>`).join('')
      : '<tr><td colspan="7" class="empty">Chọn hàng hoá bên trên hoặc bấm ô hàng nhanh bên phải</td></tr>';
    $$('input[data-f]', tb).forEach((inp) => {
      const i = +inp.dataset.i, f = inp.dataset.f;
      inp.onfocus = () => inp.select();
      inp.oninput = () => {
        const it = sale.items[i];
        if (f === 'qty') it.qty = parseQty(inp.value);
        else if (f === 'price') { it.price = parseMoney(inp.value); inp.value = it.price ? money(it.price) : ''; }
        else it[f] = inp.value;
        $(`[data-amt="${i}"]`, tb).textContent = money(it.qty * it.price);
        totals();
      };
      inp.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); gs.focus(); } };
    });
    $$('[data-del]', tb).forEach((b) => (b.onclick = () => { sale.items.splice(+b.dataset.del, 1); renderCart(); gs.focus(); }));
    totals();
    if (focusIdx !== undefined) {
      const q = $(`input[data-f="${sale.items[focusIdx] && !sale.items[focusIdx].product_id ? 'name' : 'qty'}"][data-i="${focusIdx}"]`, tb);
      if (q) { q.focus(); q.select(); q.scrollIntoView({ block: 'nearest' }); }
    }
  }
  function addProduct(p) {
    let idx = sale.items.findIndex((i) => i.product_id === p.id);
    if (idx >= 0) sale.items[idx].qty = Math.round((sale.items[idx].qty + 1) * 1000) / 1000;
    else { sale.items.push({ product_id: p.id, name: p.name, unit: p.unit, qty: 1, price: p.price }); idx = sale.items.length - 1; }
    gs.value = ''; gsDD.classList.add('hidden');
    renderCart(idx); // con trỏ nhảy thẳng vào ô số lượng của dòng vừa chọn
  }
  const renderEditing = () => { $('#editing', el).innerHTML = sale.id ? `<div class="editing">Đang sửa hoá đơn lưu tạm <b>${esc(sale.code)}</b> – bấm “Mới” để bỏ qua.</div>` : ''; };
  function renderHeader() {
    renderEditing();
    cs.value = sale.customer.id || sale.customer.name !== 'Khách lẻ' ? sale.customer.name : '';
    $('#tDisc', el).value = sale.discount ? money(sale.discount) : '';
    $('#tNote', el).value = sale.note;
  }
  $('#tDisc', el).oninput = (e) => { sale.discount = parseMoney(e.target.value); e.target.value = sale.discount ? money(sale.discount) : ''; totals(); };
  $('#tNote', el).oninput = (e) => { sale.note = e.target.value; };
  if (canPrice) $('#addFree', el).onclick = () => { sale.items.push({ product_id: null, name: '', unit: '', qty: 1, price: 0 }); renderCart(sale.items.length - 1); };

  // ---- ô tìm có danh sách gợi ý, điều khiển bằng ↑ ↓ Enter ----
  function dropdown(input, dd, search, render, pick) {
    let list = [], on = 0;
    const draw = () => {
      if (!list.length) { dd.innerHTML = '<div class="mute">Không tìm thấy</div>'; return; }
      dd.innerHTML = list.map((x, i) => `<div data-k="${i}" class="${i === on ? 'on' : ''}">${render(x)}</div>`).join('');
      $$('[data-k]', dd).forEach((d) => (d.onmousedown = (e) => { e.preventDefault(); pick(list[+d.dataset.k]); }));
      const a = $('.on', dd); if (a) a.scrollIntoView({ block: 'nearest' });
    };
    input.addEventListener('input', () => { list = search(input.value); on = 0; dd.classList.remove('hidden'); draw(); });
    input.addEventListener('focus', () => { if (input.value) { list = search(input.value); on = 0; dd.classList.remove('hidden'); draw(); } });
    input.addEventListener('blur', () => setTimeout(() => dd.classList.add('hidden'), 120));
    input.addEventListener('keydown', (e) => {
      if (dd.classList.contains('hidden')) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); on = Math.min(on + 1, list.length - 1); draw(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); on = Math.max(on - 1, 0); draw(); }
      else if (e.key === 'Enter') { e.preventDefault(); if (list[on]) pick(list[on]); }
    });
  }
  const findIn = (arr, q, fields) => {
    const words = norm(q).split(/\s+/).filter(Boolean);
    if (!words.length) return arr.slice(0, 30);
    // ưu tiên: từ khoá nằm trong tên càng nhiều càng lên trước, rồi tới tên bắt đầu bằng từ khoá; khớp nhờ mã/SĐT xếp sau
    const scored = [];
    for (const x of arr) {
      const n = norm(x[fields[0]]), h = n + ' ' + fields.slice(1).map((f) => norm(x[f])).join(' ');
      if (!words.every((w) => h.includes(w))) continue;
      scored.push([words.filter((w) => !n.includes(w)).length * 2 + (n.startsWith(words[0]) ? 0 : 1), x]);
    }
    return scored.sort((a, b) => a[0] - b[0]).slice(0, 30).map((s) => s[1]);
  };
  dropdown(gs, gsDD, (q) => findIn(products, q, ['name', 'code']),
    (p) => `<span>${esc(p.name)} <small>${esc(p.code)}${p.unit ? ' · ' + esc(p.unit) : ''}</small></span><b>${money(p.price)}</b>`, addProduct);
  dropdown(cs, csDD, (q) => findIn(customers, q, ['name', 'phone', 'code']),
    (c) => `<span>${esc(c.name)} <small>${esc(c.code)}</small></span><small>${esc(c.phone || '')}</small>`,
    (c) => { sale.customer = { id: c.id, name: c.name }; cs.value = c.name; csDD.classList.add('hidden'); gs.focus(); });
  cs.addEventListener('change', () => {
    if (!cs.value.trim()) sale.customer = { id: null, name: 'Khách lẻ' };
    else if (cs.value !== sale.customer.name) sale.customer = { id: null, name: cs.value.trim() };
  });
  $('#cAdd', el).onclick = () => editCustomer(null, (c) => { customers.unshift(c); sale.customer = { id: c.id, name: c.name }; cs.value = c.name; gs.focus(); }, cs.value);

  // ---- lưu / thanh toán ----
  const payload = (action, payment) => ({
    customer_id: sale.customer.id, customer_name: sale.customer.name, items: sale.items, discount: sale.discount, note: sale.note, action, payment,
  });
  const validate = () => {
    if (!sale.items.length) { toast('Hoá đơn chưa có hàng', 'e'); gs.focus(); return false; }
    if (sale.items.some((i) => !(i.qty > 0))) { toast('Có dòng số lượng bằng 0', 'e'); return false; }
    if (sale.items.some((i) => !i.product_id && !String(i.name).trim())) { toast('Dòng tự nhập chưa có tên', 'e'); return false; }
    return true;
  };
  async function saveDraft(silent) {
    const inv = sale.id ? await put('/invoices/' + sale.id, payload('save')) : await post('/invoices', payload('save'));
    sale.id = inv.id; sale.code = inv.code;
    if (!silent) { toast(`Đã lưu tạm ${inv.code}`, 'o'); newSale(); }
    return inv;
  }
  function newSale() { resetSale(); renderHeader(); renderCart(); gs.focus(); }
  const doSave = () => { if (validate()) saveDraft().catch(fail); };
  function doPay() {
    if (!canPay || !validate()) return;
    const total = totals();
    openPay({
      total, code: sale.code,
      getCode: async () => { const c = (await saveDraft(true)).code; renderEditing(); return c; },
      onPay: async (payment, printIt) => {
        const inv = sale.id ? await put('/invoices/' + sale.id, payload('pay', payment)) : await post('/invoices', payload('pay', payment));
        toast(`Đã thu ${money(inv.total)} – ${inv.code}`, 'o');
        if (printIt) printReceipt(inv);
        newSale();
      },
    });
  }
  $('#bNew', el).onclick = newSale;
  $('#bSave', el).onclick = doSave;
  if (canPay) $('#bPay', el).onclick = doPay;
  cur.onKey = (e) => {
    if (e.key === 'F2') { e.preventDefault(); newSale(); }
    else if (e.key === 'F3') { e.preventDefault(); gs.focus(); }
    else if (e.key === 'F4') { e.preventDefault(); cs.focus(); }
    else if (e.key === 'F9') { e.preventDefault(); doSave(); }
    else if (e.key === 'F10') { e.preventDefault(); doPay(); }
  };

  renderHeader(); renderCart(); gs.focus();
  try {
    [products, customers] = await Promise.all([api('/products?limit=5000'), api('/customers?limit=5000')]);
    const quick = products.filter((p) => p.quick);
    $('#quick', el).innerHTML = quick.length ? quick.map((p) => `<button data-p="${p.id}"><b>${esc(p.name)}</b><small>${money(p.price)}</small></button>`).join('')
      : '<div class="mute">Chưa có hàng bấm nhanh. Vào Hàng hoá → tick “Hiện ô bán nhanh”.</div>';
    $$('[data-p]', el).forEach((b) => (b.onclick = () => addProduct(products.find((p) => p.id === +b.dataset.p))));
  } catch (e) { fail(e); }
}

/* ============================================================
   HOÁ ĐƠN
   ============================================================ */
function viewInvoices(el) {
  const st = { status: 'pending', from: ymd(new Date(Date.now() - 6 * 86400e3)), to: ymd(), q: '' };
  el.innerHTML = `<div class="toolbar"><h2>Hoá đơn</h2>
    <div class="tabs" id="iTabs">${[['pending', 'Chờ thu tiền'], ['paid', 'Đã thu'], ['cancelled', 'Đã huỷ'], ['', 'Tất cả']]
      .map(([k, l]) => `<button data-s="${k}" class="${k === st.status ? 'on' : ''}">${l}</button>`).join('')}</div>
    <input type="date" class="inp" id="iFrom" style="width:150px" value="${st.from}"> – <input type="date" class="inp" id="iTo" style="width:150px" value="${st.to}">
    <input class="inp" id="iQ" placeholder="Mã HĐ, khách, ghi chú" style="width:220px">
    <span class="grow"></span><span id="iSum" class="mute"></span>
    <button class="btn" id="iExp">Xuất Excel</button>
    ${ME.user.role === 'owner' ? '<button class="btn danger" id="iPurge">Xoá HĐ cũ</button>' : ''}
  </div><div class="tablewrap"><table class="t"><thead><tr><th>Mã HĐ</th><th>Thời gian</th><th>Khách hàng</th><th>Ghi chú</th><th>Người tạo</th><th>Thu ngân</th><th>Hình thức</th><th class="r">Tổng tiền</th><th>Trạng thái</th></tr></thead><tbody id="iBody"></tbody></table></div>`;
  let rows = [];
  async function load() {
    const p = new URLSearchParams({ status: st.status, from: st.from, to: st.to, q: st.q });
    try { rows = await api('/invoices?' + p); } catch (e) { return fail(e); }
    $('#iBody', el).innerHTML = rows.length ? rows.map((r) => `<tr class="click" data-id="${r.id}">
      <td class="b">${esc(r.code)}</td><td>${fmtDT(r.created_at)}</td><td>${esc(r.customer_name)}</td><td class="mute">${esc(r.note)}</td>
      <td>${esc(r.created_by_name || '')}</td><td>${esc(r.paid_by_name || '')}</td><td>${METHOD_NAME[r.pay_method] || ''}</td>
      <td class="r b">${money(r.total)}</td><td><span class="tag ${r.status}">${STATUS_NAME[r.status]}</span></td></tr>`).join('')
      : '<tr><td colspan="9" class="empty">Không có hoá đơn</td></tr>';
    $('#iSum', el).textContent = `${rows.length} HĐ · ${money(rows.filter((r) => r.status !== 'cancelled').reduce((s, r) => s + r.total, 0))} đ`;
    $$('[data-id]', el).forEach((tr) => (tr.onclick = () => openInvoice(+tr.dataset.id, load)));
  }
  $$('#iTabs button', el).forEach((b) => (b.onclick = () => { st.status = b.dataset.s; $$('#iTabs button', el).forEach((x) => x.classList.toggle('on', x === b)); load(); }));
  $('#iFrom', el).onchange = (e) => { st.from = e.target.value; load(); };
  $('#iTo', el).onchange = (e) => { st.to = e.target.value; load(); };
  $('#iQ', el).oninput = debounce((e) => { st.q = e.target.value.trim(); load(); }, 300);
  $('#iExp', el).onclick = () => exportExcel(`hoa-don-${st.from}-${st.to}.xlsx`,
    ['Mã HĐ', 'Thời gian', 'Khách hàng', 'Ghi chú', 'Người tạo', 'Thu ngân', 'Hình thức', 'Tổng tiền', 'Trạng thái'],
    rows.map((r) => [r.code, fmtDT(r.created_at), r.customer_name, r.note, r.created_by_name, r.paid_by_name, METHOD_NAME[r.pay_method] || '', r.total, STATUS_NAME[r.status]]));
  if ($('#iPurge', el)) $('#iPurge', el).onclick = async () => {
    const d = prompt('Xoá vĩnh viễn hoá đơn ĐÃ THU / ĐÃ HUỶ cũ hơn bao nhiêu ngày? (doanh thu thống kê của các HĐ này cũng mất)', '30');
    if (!d) return;
    try { const r = await post('/invoices/purge', { older_than_days: +d }); toast(`Đã xoá ${r.deleted} hoá đơn`, 'o'); load(); } catch (e) { fail(e); }
  };
  load();
}

async function openInvoice(id, reload) {
  let inv;
  try { inv = await api('/invoices/' + id); } catch (e) { return fail(e); }
  const canCashier = ME.user.role !== 'staff';
  const canCancel = canCashier && (inv.status === 'pending' || (inv.status === 'paid' && ME.user.role === 'owner'));
  const m = modal({
    title: `Hoá đơn ${inv.code}`, wide: true,
    body: `<div class="grid2">
        <div>Khách: <b>${esc(inv.customer_name)}</b></div><div>Trạng thái: <span class="tag ${inv.status}">${STATUS_NAME[inv.status]}</span></div>
        <div>Tạo: ${fmtDT(inv.created_at)} – ${esc(inv.created_by_name || '')}</div>
        <div>${inv.paid_at ? `Thu: ${fmtDT(inv.paid_at)} – ${esc(inv.paid_by_name || '')} (${METHOD_NAME[inv.pay_method]})` : ''}</div>
      </div>
      ${inv.note ? `<p>Ghi chú: ${esc(inv.note)}</p>` : ''}
      <table class="t" style="margin-top:10px"><thead><tr><th>Tên hàng</th><th>ĐVT</th><th class="r">SL</th><th class="r">Đơn giá</th><th class="r">Thành tiền</th></tr></thead>
      <tbody>${inv.items.map((i) => `<tr><td>${esc(i.name)}</td><td>${esc(i.unit)}</td><td class="r">${Number(i.qty).toLocaleString('vi-VN')}</td><td class="r">${money(i.price)}</td><td class="r">${money(i.amount)}</td></tr>`).join('')}</tbody></table>
      <div class="totals" style="margin-top:10px;max-width:300px;margin-left:auto">
        <div class="line"><span>Tổng tiền hàng</span><b>${money(inv.subtotal)}</b></div>
        ${inv.discount ? `<div class="line"><span>Giảm giá</span><b>-${money(inv.discount)}</b></div>` : ''}
        <div class="line"><span>Tổng thanh toán</span><span class="big">${money(inv.total)}</span></div></div>`,
    foot: `${canCancel ? '<button class="btn danger" data-a="cancel">Huỷ hoá đơn</button>' : ''}<span class="grow"></span>
      <button class="btn" data-a="print">In</button>
      ${inv.status === 'pending' ? '<button class="btn" data-a="edit">Mở ở màn bán hàng</button>' : ''}
      ${inv.status === 'pending' && canCashier ? '<button class="btn acc" data-a="pay">Thu tiền</button>' : ''}`,
  });
  const act = (a, fn) => { const b = $(`[data-a="${a}"]`, m.el); if (b) b.onclick = fn; };
  act('print', () => printReceipt(inv));
  act('edit', () => { loadInvoiceIntoSale(inv); m.close(); if (location.hash === '#/ban-hang') route(); else location.hash = '#/ban-hang'; });
  act('pay', () => openPay({
    total: inv.total, code: inv.code,
    onPay: async (payment, printIt) => {
      const r = await post(`/invoices/${inv.id}/pay`, payment);
      toast(`Đã thu ${money(r.total)} – ${r.code}`, 'o');
      if (printIt) printReceipt(r);
      m.close(); reload && reload();
    },
  }));
  act('cancel', async () => {
    if (!(await confirmBox(`Huỷ hoá đơn ${inv.code}?${inv.status === 'paid' ? ' Hoá đơn này ĐÃ THU TIỀN, doanh thu sẽ bị trừ.' : ''}`, 'Huỷ hoá đơn', true))) return;
    try { await post(`/invoices/${inv.id}/cancel`); toast('Đã huỷ', 'o'); m.close(); reload && reload(); } catch (e) { fail(e); }
  });
}

/* ============================================================
   KHÁCH HÀNG
   ============================================================ */
function editCustomer(c, onSaved, presetName = '') {
  const isNew = !c;
  c = c || { name: presetName, phone: '', address: '', note: '', code: '' };
  const canDel = !isNew && ME.user.role === 'owner';
  const m = modal({
    title: isNew ? 'Thêm khách hàng' : `Sửa khách ${c.code}`,
    body: `<form id="cf"><div class="grid2">
      <label class="f"><span>Tên khách hàng *</span><input class="inp" name="name" value="${esc(c.name)}" required></label>
      <label class="f"><span>Điện thoại</span><input class="inp" name="phone" value="${esc(c.phone)}"></label></div>
      <label class="f"><span>Địa chỉ</span><input class="inp" name="address" value="${esc(c.address)}"></label>
      <label class="f"><span>Ghi chú</span><input class="inp" name="note" value="${esc(c.note)}"></label>
      ${isNew ? '<label class="f"><span>Mã khách (bỏ trống để tự sinh)</span><input class="inp" name="code"></label>' : ''}
      <button class="hidden"></button></form>`,
    foot: `${canDel ? '<button class="btn danger" data-del>Xoá</button><span class="grow"></span>' : ''}<button class="btn" data-c>Huỷ</button><button class="btn pri" data-s>Lưu</button>`,
  });
  const f = $('#cf', m.el);
  const save = async (e) => {
    e && e.preventDefault();
    const b = Object.fromEntries(new FormData(f));
    if (!b.name.trim()) return toast('Nhập tên khách', 'e');
    try {
      const r = isNew ? await post('/customers', b) : await put('/customers/' + c.id, b);
      m.close(); toast('Đã lưu', 'o');
      onSaved && onSaved({ ...c, ...b, id: r.id || c.id, code: r.code || c.code });
    } catch (err) { fail(err); }
  };
  f.onsubmit = save;
  $('[data-s]', m.el).onclick = save;
  $('[data-c]', m.el).onclick = () => m.close();
  if (canDel) $('[data-del]', m.el).onclick = async () => {
    if (!(await confirmBox(`Xoá khách "${c.name}"? Hoá đơn cũ vẫn giữ tên khách.`, 'Xoá', true))) return;
    try { await del('/customers/' + c.id); m.close(); toast('Đã xoá', 'o'); onSaved && onSaved(null); } catch (err) { fail(err); }
  };
}

function viewCustomers(el) {
  const canEdit = ME.user.role !== 'staff';
  el.innerHTML = `<div class="toolbar"><h2>Khách hàng</h2>
    <input class="inp" id="kQ" placeholder="Tìm tên, SĐT, mã" style="width:260px"><span class="grow"></span><span class="mute" id="kN"></span>
    ${canEdit ? '<button class="btn" id="kImp">Nhập từ Excel</button>' : ''}<button class="btn" id="kExp">Xuất Excel</button>
    <button class="btn pri" id="kAdd">+ Thêm khách</button></div>
    <div class="tablewrap"><table class="t"><thead><tr><th>Mã</th><th>Tên khách hàng</th><th>Điện thoại</th><th>Địa chỉ</th><th>Ghi chú</th></tr></thead><tbody id="kBody"></tbody></table></div>`;
  let all = [];
  const draw = () => {
    const words = norm($('#kQ', el).value).split(/\s+/).filter(Boolean);
    const list = all.filter((c) => { const h = norm(`${c.name} ${c.phone} ${c.code}`); return words.every((w) => h.includes(w)); });
    $('#kN', el).textContent = `${list.length} khách`;
    $('#kBody', el).innerHTML = list.slice(0, 1000).map((c) => `<tr class="${canEdit ? 'click' : ''}" data-id="${c.id}"><td class="mute">${esc(c.code)}</td><td class="b">${esc(c.name)}</td><td>${esc(c.phone)}</td><td>${esc(c.address)}</td><td class="mute">${esc(c.note)}</td></tr>`).join('')
      || '<tr><td colspan="5" class="empty">Chưa có khách hàng</td></tr>';
    if (canEdit) $$('[data-id]', el).forEach((tr) => (tr.onclick = () => editCustomer(all.find((c) => c.id === +tr.dataset.id), load)));
  };
  const load = async () => { try { all = await api('/customers?limit=5000'); draw(); } catch (e) { fail(e); } };
  $('#kQ', el).oninput = debounce(draw, 150);
  $('#kAdd', el).onclick = () => editCustomer(null, load);
  $('#kExp', el).onclick = () => exportExcel('khach-hang.xlsx', ['Mã khách hàng', 'Tên khách hàng', 'Điện thoại', 'Địa chỉ', 'Ghi chú'], all.map((c) => [c.code, c.name, c.phone, c.address, c.note]));
  if (canEdit) $('#kImp', el).onclick = () => pickFile('.xlsx,.xls,.csv', async (file) => {
    try {
      const rows = mapSheet(await readExcel(file), {
        name: (c) => c.startsWith('ten'), code: (c) => c.startsWith('ma'), phone: (c) => /dien thoai|sdt|so dt|phone|di dong/.test(c),
        address: (c) => c.includes('dia chi'), note: (c) => c.includes('ghi chu'),
      });
      if (!rows || !rows.length) return toast('Không thấy cột “Tên khách hàng” trong file', 'e');
      const exist = new Set(all.map((c) => c.code));
      const fresh = rows.filter((r) => !r.code || !exist.has(r.code));
      if (!(await confirmBox(`Tìm thấy ${rows.length} khách, ${rows.length - fresh.length} trùng mã sẽ bỏ qua. Nhập ${fresh.length} khách?`, 'Nhập'))) return;
      const r = await post('/customers/import', { rows: fresh });
      toast(`Đã nhập ${r.imported} khách`, 'o'); load();
    } catch (e) { fail(e); }
  });
  load();
}

/* ============================================================
   HÀNG HOÁ
   ============================================================ */
function viewProducts(el) {
  const canEdit = ME.user.role !== 'staff';
  el.innerHTML = `<div class="toolbar"><h2>Hàng hoá / dịch vụ</h2>
    <input class="inp" id="hQ" placeholder="Tìm tên, mã" style="width:240px">
    <select class="inp" id="hCat" style="width:180px"><option value="">Tất cả nhóm</option></select>
    <label class="row"><input type="checkbox" id="hOff"> Cả hàng ngừng bán</label>
    <span class="grow"></span><span class="mute" id="hN"></span>
    ${canEdit ? '<button class="btn" id="hCats">Nhóm hàng</button>' : ''}
    ${ME.user.role === 'owner' ? '<button class="btn" id="hImp">Nhập từ Excel</button>' : ''}<button class="btn" id="hExp">Xuất Excel</button>
    ${canEdit ? '<button class="btn pri" id="hAdd">+ Thêm hàng</button>' : ''}</div>
    ${!ME.user.can_edit_price && canEdit ? '<p class="mute" style="margin-top:-4px">Bạn được thêm hàng mới, nhưng sửa giá hàng đã có cần chủ tiệm cấp quyền.</p>' : ''}
    <div class="tablewrap"><table class="t"><thead><tr><th>Mã</th><th>Tên hàng hoá</th><th>ĐVT</th><th class="r">Giá bán</th><th>Nhóm</th><th class="c">Bán nhanh</th><th>Trạng thái</th></tr></thead><tbody id="hBody"></tbody></table></div>`;
  let all = [], cats = [];
  const draw = () => {
    const words = norm($('#hQ', el).value).split(/\s+/).filter(Boolean);
    const cat = $('#hCat', el).value, off = $('#hOff', el).checked;
    const list = all.filter((p) => (off || p.active) && (!cat || String(p.category_id) === cat) && words.every((w) => norm(`${p.name} ${p.code}`).includes(w)));
    $('#hN', el).textContent = `${list.length} mặt hàng`;
    $('#hBody', el).innerHTML = list.map((p) => `<tr class="${canEdit ? 'click' : ''}" data-id="${p.id}"><td class="mute">${esc(p.code)}</td><td class="b">${esc(p.name)}</td><td>${esc(p.unit)}</td>
      <td class="r b">${money(p.price)}</td><td>${esc(p.category || '')}</td><td class="c">${p.quick ? '✓' : ''}</td><td>${p.active ? '' : '<span class="tag cancelled">Ngừng bán</span>'}</td></tr>`).join('')
      || '<tr><td colspan="7" class="empty">Chưa có hàng hoá</td></tr>';
    if (canEdit) $$('[data-id]', el).forEach((tr) => (tr.onclick = () => editProduct(all.find((p) => p.id === +tr.dataset.id))));
  };
  const load = async () => {
    try {
      [all, cats] = await Promise.all([api('/products?all=1&limit=5000'), api('/categories')]);
      const sel = $('#hCat', el), v = sel.value;
      sel.innerHTML = '<option value="">Tất cả nhóm</option>' + cats.map((c) => `<option value="${c.id}">${esc(c.name)}</option>`).join('');
      sel.value = v; draw();
    } catch (e) { fail(e); }
  };
  function editProduct(p) {
    const isNew = !p;
    p = p || { name: '', unit: '', price: 0, category_id: '', quick: 0, active: 1 };
    const lockPrice = !isNew && !ME.user.can_edit_price;
    const m = modal({
      title: isNew ? 'Thêm hàng hoá' : `Sửa ${p.code}`,
      body: `<form id="pf"><label class="f"><span>Tên hàng hoá / dịch vụ *</span><input class="inp" name="name" value="${esc(p.name)}" required></label>
        <div class="grid2"><label class="f"><span>Đơn vị tính</span><input class="inp" name="unit" value="${esc(p.unit)}" placeholder="trang, tờ, cuốn…"></label>
        <label class="f"><span>Giá bán${lockPrice ? ' (cần quyền sửa giá)' : ''}</span><input class="inp num" name="price" value="${money(p.price)}" ${lockPrice ? 'readonly' : ''} inputmode="numeric"></label>
        <label class="f"><span>Nhóm hàng</span><select class="inp" name="category_id"><option value="">—</option>${cats.map((c) => `<option value="${c.id}" ${c.id === p.category_id ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>
        ${isNew ? '<label class="f"><span>Mã hàng (bỏ trống để tự sinh)</span><input class="inp" name="code"></label>' : '<div></div>'}</div>
        <label class="row"><input type="checkbox" name="quick" ${p.quick ? 'checked' : ''}> Hiện ô bán nhanh ở màn bán hàng</label>
        ${isNew ? '' : `<label class="row" style="margin-top:6px"><input type="checkbox" name="active" ${p.active ? 'checked' : ''}> Đang bán</label>`}
        <button class="hidden"></button></form>`,
      foot: '<button class="btn" data-c>Huỷ</button><button class="btn pri" data-s>Lưu</button>',
    });
    const f = $('#pf', m.el);
    f.price.oninput = () => { const v = parseMoney(f.price.value); f.price.value = v ? money(v) : ''; };
    const save = async (e) => {
      e && e.preventDefault();
      const b = { name: f.name.value, unit: f.unit.value, price: parseMoney(f.price.value), category_id: f.category_id.value || null,
        quick: f.quick.checked, active: isNew ? true : f.active.checked, code: isNew ? f.code.value : undefined };
      if (!b.name.trim()) return toast('Nhập tên hàng', 'e');
      try { isNew ? await post('/products', b) : await put('/products/' + p.id, b); m.close(); toast('Đã lưu', 'o'); load(); } catch (err) { fail(err); }
    };
    f.onsubmit = save;
    $('[data-s]', m.el).onclick = save;
    $('[data-c]', m.el).onclick = () => m.close();
  }
  function manageCats() {
    const m = modal({ title: 'Nhóm hàng', body: `<div class="row" style="margin-bottom:10px"><input class="inp" id="nc" placeholder="Tên nhóm mới"><button class="btn pri" id="ncAdd">Thêm</button></div><div id="cl"></div>` });
    const draw2 = () => {
      $('#cl', m.el).innerHTML = cats.map((c) => `<div class="row" style="padding:5px 0;border-bottom:1px solid var(--line)"><span class="grow">${esc(c.name)}</span>${ME.user.role === 'owner' ? `<button class="btn sm danger" data-d="${c.id}">Xoá</button>` : ''}</div>`).join('') || '<p class="mute">Chưa có nhóm</p>';
      $$('[data-d]', m.el).forEach((b) => (b.onclick = async () => { try { await del('/categories/' + b.dataset.d); cats = await api('/categories'); draw2(); load(); } catch (e) { fail(e); } }));
    };
    const add = async () => {
      const n = $('#nc', m.el).value.trim(); if (!n) return;
      try { await post('/categories', { name: n }); $('#nc', m.el).value = ''; cats = await api('/categories'); draw2(); load(); } catch (e) { fail(e); }
    };
    $('#ncAdd', m.el).onclick = add;
    $('#nc', m.el).onkeydown = (e) => { if (e.key === 'Enter') add(); };
    draw2();
  }
  $('#hQ', el).oninput = debounce(draw, 150);
  $('#hCat', el).onchange = draw;
  $('#hOff', el).onchange = draw;
  if (canEdit) { $('#hAdd', el).onclick = () => editProduct(null); $('#hCats', el).onclick = manageCats; }
  $('#hExp', el).onclick = () => exportExcel('hang-hoa.xlsx', ['Mã hàng', 'Tên hàng', 'Đơn vị tính', 'Giá bán', 'Nhóm hàng', 'Bán nhanh', 'Đang bán'],
    all.map((p) => [p.code, p.name, p.unit, p.price, p.category || '', p.quick ? 1 : 0, p.active ? 1 : 0]));
  if ($('#hImp', el)) $('#hImp', el).onclick = () => pickFile('.xlsx,.xls,.csv', async (file) => {
    try {
      const rows = mapSheet(await readExcel(file), {
        name: (c) => c.startsWith('ten'), code: (c) => c.startsWith('ma'), unit: (c) => /don vi|dvt/.test(c),
        price: (c) => c.includes('gia ban') || c === 'gia' || c.startsWith('don gia'), category: (c) => c.includes('nhom'),
      });
      if (!rows || !rows.length) return toast('Không thấy cột “Tên hàng” trong file', 'e');
      const exist = new Set(all.map((p) => p.code));
      const fresh = rows.filter((r) => !r.code || !exist.has(r.code)).map((r) => ({ ...r, price: parseMoney(r.price) }));
      if (!(await confirmBox(`Tìm thấy ${rows.length} mặt hàng, ${rows.length - fresh.length} trùng mã sẽ bỏ qua. Nhập ${fresh.length} mặt hàng?`, 'Nhập'))) return;
      const r = await post('/products/import', { rows: fresh });
      toast(`Đã nhập ${r.imported} mặt hàng`, 'o'); load();
    } catch (e) { fail(e); }
  });
  load();
}

/* ============================================================
   NHÂN VIÊN (chủ tiệm)
   ============================================================ */
function viewUsers(el) {
  el.innerHTML = `<div class="toolbar"><h2>Nhân viên</h2><span class="grow"></span><button class="btn pri" id="uAdd">+ Thêm nhân viên</button></div>
    <p class="mute" style="margin-top:-4px">Chủ tiệm: toàn quyền. Thu ngân: bán hàng, thu tiền, thêm khách/hàng. Nhân viên: chỉ lưu tạm hoá đơn, không thu tiền.</p>
    <div class="tablewrap"><table class="t"><thead><tr><th>Họ tên</th><th>Tên đăng nhập</th><th>Vai trò</th><th class="c">Sửa giá</th><th>Trạng thái</th><th>Ngày tạo</th></tr></thead><tbody id="uBody"></tbody></table></div>`;
  let all = [];
  const load = async () => {
    try { all = await api('/users'); } catch (e) { return fail(e); }
    $('#uBody', el).innerHTML = all.map((u) => `<tr class="click" data-id="${u.id}"><td class="b">${esc(u.name)}</td><td>${esc(u.username)}</td>
      <td><span class="tag ${u.role}">${ROLE_NAME[u.role]}</span></td><td class="c">${u.role === 'owner' || u.can_edit_price ? '✓' : ''}</td>
      <td>${u.active ? 'Đang làm' : '<span class="tag cancelled">Đã khoá</span>'}</td><td class="mute">${fmtDT(u.created_at)}</td></tr>`).join('');
    $$('[data-id]', el).forEach((tr) => (tr.onclick = () => edit(all.find((u) => u.id === +tr.dataset.id))));
  };
  function edit(u) {
    const isNew = !u;
    u = u || { name: '', username: '', role: 'staff', can_edit_price: 0, active: 1 };
    const m = modal({
      title: isNew ? 'Thêm nhân viên' : `Sửa ${u.name}`,
      body: `<form id="uf"><div class="grid2">
        <label class="f"><span>Họ tên *</span><input class="inp" name="name" value="${esc(u.name)}"></label>
        <label class="f"><span>Tên đăng nhập *</span><input class="inp" name="username" value="${esc(u.username)}" ${isNew ? '' : 'disabled'} placeholder="vd: lan.tn"></label>
        <label class="f"><span>Vai trò</span><select class="inp" name="role">${Object.entries(ROLE_NAME).map(([k, v]) => `<option value="${k}" ${k === u.role ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
        <label class="f"><span>${isNew ? 'Mật khẩu * (≥ 6 ký tự)' : 'Đặt lại mật khẩu (bỏ trống nếu giữ)'}</span><input class="inp" name="password" type="text" autocomplete="off"></label></div>
        <label class="row"><input type="checkbox" name="can_edit_price" ${u.can_edit_price ? 'checked' : ''}> Cho phép sửa giá, giảm giá, thêm dòng tự nhập giá</label>
        ${isNew ? '' : `<label class="row" style="margin-top:6px"><input type="checkbox" name="active" ${u.active ? 'checked' : ''}> Đang làm việc (bỏ tick để khoá đăng nhập)</label>`}
        <button class="hidden"></button></form>`,
      foot: '<button class="btn" data-c>Huỷ</button><button class="btn pri" data-s>Lưu</button>',
    });
    const f = $('#uf', m.el);
    const save = async (e) => {
      e && e.preventDefault();
      const b = { name: f.name.value, username: f.username.value, role: f.role.value, password: f.password.value, can_edit_price: f.can_edit_price.checked, active: isNew ? true : f.active.checked };
      try { isNew ? await post('/users', b) : await put('/users/' + u.id, b); m.close(); toast('Đã lưu', 'o'); load(); } catch (err) { fail(err); }
    };
    f.onsubmit = save;
    $('[data-s]', m.el).onclick = save;
    $('[data-c]', m.el).onclick = () => m.close();
  }
  $('#uAdd', el).onclick = () => edit(null);
  load();
}

/* ============================================================
   CHẤM CÔNG
   ============================================================ */
async function viewAttendance(el) {
  const owner = ME.user.role === 'owner';
  el.innerHTML = `<div class="toolbar"><h2>Chấm công</h2>
    <input type="month" class="inp" id="aM" style="width:170px" value="${ymd().slice(0, 7)}">
    ${owner ? '<select class="inp" id="aU" style="width:200px"><option value="">Tất cả nhân viên</option></select>' : ''}
    <span class="grow"></span><button class="btn" id="aExp">Xuất Excel</button><button class="btn acc" id="aChk">Chấm công</button></div>
    <div class="kpis" id="aSum"></div>
    <div class="tablewrap"><table class="t"><thead><tr><th>Ngày</th><th>Nhân viên</th><th>Giờ vào</th><th>Giờ ra</th><th class="r">Số giờ</th></tr></thead><tbody id="aBody"></tbody></table></div>`;
  if (owner) {
    try { const us = await api('/users'); $('#aU', el).innerHTML += us.map((u) => `<option value="${u.id}">${esc(u.name)}</option>`).join(''); } catch { /* */ }
  }
  let rows = [];
  const hours = (r) => (r.check_out ? (Date.parse(r.check_out) - Date.parse(r.check_in)) / 3600e3 : 0);
  const load = async () => {
    const p = new URLSearchParams({ month: $('#aM', el).value });
    if (owner && $('#aU', el).value) p.set('user_id', $('#aU', el).value);
    try { rows = await api('/attendance?' + p); } catch (e) { return fail(e); }
    const by = {};
    rows.forEach((r) => { const b = (by[r.user_name] = by[r.user_name] || { days: new Set(), h: 0 }); b.days.add(r.work_date); b.h += hours(r); });
    $('#aSum', el).innerHTML = Object.entries(by).map(([n, b]) => `<div class="kpi"><span>${esc(n)}</span><b>${b.days.size} ngày · ${b.h.toFixed(1)} giờ</b></div>`).join('') || '';
    $('#aBody', el).innerHTML = rows.map((r) => `<tr class="${owner ? 'click' : ''}" data-id="${r.id}"><td>${ymdLabel(r.work_date)}</td><td>${esc(r.user_name)}</td>
      <td>${fmtT(r.check_in)}</td><td>${r.check_out ? fmtT(r.check_out) : '<span class="tag pending">Đang làm</span>'}</td><td class="r">${r.check_out ? hours(r).toFixed(2) : ''}</td></tr>`).join('')
      || '<tr><td colspan="5" class="empty">Chưa có dữ liệu chấm công tháng này</td></tr>';
    if (owner) $$('[data-id]', el).forEach((tr) => (tr.onclick = () => editRow(rows.find((r) => r.id === +tr.dataset.id))));
  };
  function editRow(r) {
    const m = modal({
      title: `Sửa chấm công – ${r.user_name}`,
      body: `<label class="f"><span>Giờ vào</span><input class="inp" type="datetime-local" id="eIn" value="${toLocalInput(r.check_in)}"></label>
        <label class="f"><span>Giờ ra (bỏ trống nếu đang làm)</span><input class="inp" type="datetime-local" id="eOut" value="${toLocalInput(r.check_out)}"></label>`,
      foot: '<button class="btn" data-c>Huỷ</button><button class="btn pri" data-s>Lưu</button>',
    });
    $('[data-c]', m.el).onclick = () => m.close();
    $('[data-s]', m.el).onclick = async () => {
      const i = $('#eIn', m.el).value, o = $('#eOut', m.el).value;
      if (!i) return toast('Nhập giờ vào', 'e');
      try { await put('/attendance/' + r.id, { check_in: new Date(i).toISOString(), check_out: o ? new Date(o).toISOString() : null }); m.close(); toast('Đã sửa', 'o'); load(); } catch (e) { fail(e); }
    };
  }
  $('#aM', el).onchange = load;
  if (owner) $('#aU', el).onchange = load;
  $('#aChk', el).onclick = () => $('#btnCheck').click();
  $('#aExp', el).onclick = () => exportExcel(`cham-cong-${$('#aM', el).value}.xlsx`, ['Ngày', 'Nhân viên', 'Giờ vào', 'Giờ ra', 'Số giờ'],
    rows.map((r) => [ymdLabel(r.work_date), r.user_name, fmtT(r.check_in), fmtT(r.check_out), r.check_out ? +hours(r).toFixed(2) : '']));
  load();
}

/* ============================================================
   THỐNG KÊ (chủ tiệm)
   ============================================================ */
function viewStats(el, cur) {
  const charts = [];
  cur.destroy = () => charts.forEach((c) => c.destroy());
  const t = new Date();
  const presets = {
    'Hôm nay': [ymd(), ymd(), 'day'],
    '7 ngày': [ymd(new Date(Date.now() - 6 * 86400e3)), ymd(), 'day'],
    '30 ngày': [ymd(new Date(Date.now() - 29 * 86400e3)), ymd(), 'day'],
    'Tháng này': [ymd(new Date(t.getFullYear(), t.getMonth(), 1)), ymd(), 'day'],
    'Năm nay': [`${t.getFullYear()}-01-01`, ymd(), 'month'],
    'Tất cả': ['2020-01-01', ymd(), 'year'],
  };
  el.innerHTML = `<div class="toolbar"><h2>Thống kê doanh thu</h2>
    <div class="tabs" id="sP">${Object.keys(presets).map((k) => `<button data-k="${k}" class="${k === '30 ngày' ? 'on' : ''}">${k}</button>`).join('')}</div>
    <input type="date" class="inp" id="sFrom" style="width:150px"> – <input type="date" class="inp" id="sTo" style="width:150px">
    <select class="inp" id="sG" style="width:130px"><option value="day">Theo ngày</option><option value="month">Theo tháng</option><option value="year">Theo năm</option></select></div>
    <div class="kpis" id="sK"></div>
    <div class="charts"><div class="card"><h4>Doanh thu</h4><canvas id="c1"></canvas></div><div class="card"><h4>Hình thức thanh toán</h4><canvas id="c2"></canvas></div></div>
    <div class="charts"><div class="card"><h4>Doanh thu theo nhân viên lập hoá đơn</h4><canvas id="c3"></canvas></div>
      <div class="card"><h4>Theo thu ngân</h4><table class="t"><thead><tr><th>Thu ngân</th><th class="r">HĐ</th><th class="r">Tiền</th></tr></thead><tbody id="sCash"></tbody></table></div></div>
    <div class="card"><h4>Top 10 hàng bán chạy (theo doanh thu)</h4><table class="t"><thead><tr><th>#</th><th>Tên hàng</th><th class="r">Số lượng</th><th class="r">Doanh thu</th></tr></thead><tbody id="sTop"></tbody></table></div>`;
  const setRange = ([f, to, g]) => { $('#sFrom', el).value = f; $('#sTo', el).value = to; $('#sG', el).value = g; };
  setRange(presets['30 ngày']);
  let last = null;
  cur.onTheme = () => last && drawCharts(last);
  cur.destroy = () => { charts.forEach((c) => c.destroy()); charts.length = 0; };
  async function load() {
    let d;
    try { d = await api('/stats?' + new URLSearchParams({ from: $('#sFrom', el).value, to: $('#sTo', el).value, group: $('#sG', el).value })); } catch (e) { return fail(e); }
    const s = d.summary;
    const kp = [
      ['Doanh thu kỳ này', s.revenue, ' đ'], ['Số hoá đơn', s.bills, ''], ['Trung bình / HĐ', s.bills ? s.revenue / s.bills : 0, ' đ'],
      ['Hôm nay', d.today.v, ' đ · ' + d.today.n + ' HĐ'], ['Đang chờ thu', d.pending.total, ' đ · ' + d.pending.n + ' HĐ'], ['Đã giảm giá', s.discount, ' đ'],
    ];
    $('#sK', el).innerHTML = kp.map(([k, , u]) => { const [unit, sub] = u.split(' · '); return `<div class="kpi"><span>${k}</span><b>0</b>${sub ? `<small>${sub}</small>` : ''}</div>`; }).join('');
    $$('#sK .kpi b', el).forEach((b, i) => countUp(b, kp[i][1], (v) => money(v) + kp[i][2].split(' · ')[0]));
    last = d;
    drawCharts(d);
    $('#sCash', el).innerHTML = d.byCashier.map((x) => `<tr><td>${esc(x.name)}</td><td class="r">${x.bills}</td><td class="r b">${money(x.revenue)}</td></tr>`).join('') || '<tr><td colspan="3" class="empty">Chưa có</td></tr>';
    $('#sTop', el).innerHTML = d.topProducts.map((x, i) => `<tr><td>${i + 1}</td><td>${esc(x.name)}</td><td class="r">${Number(x.qty).toLocaleString('vi-VN')}</td><td class="r b">${money(x.amount)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">Chưa có</td></tr>';
  }
  function drawCharts(d) {
    const s = d.summary;
    // lấp các ngày/tháng không có doanh thu để biểu đồ liền mạch
    const series = fillSeries(d.series, d.from, d.to, d.group);
    charts.forEach((c) => c.destroy()); charts.length = 0;
    if (!window.Chart) { toast('Chưa tải được thư viện biểu đồ, kiểm tra mạng', 'e'); }
    else {
      const dark = isDark(), txt = dark ? '#8b96b3' : '#64748b', grid = dark ? 'rgba(255,255,255,.06)' : 'rgba(15,23,42,.06)';
      Chart.defaults.color = txt; Chart.defaults.borderColor = grid;
      Chart.defaults.font.family = getComputedStyle(document.body).fontFamily;
      const tip = { backgroundColor: dark ? '#1e293b' : '#0f172a', padding: 12, cornerRadius: 10, titleFont: { weight: '600' }, displayColors: false };
      const vGrad = (ctx, a, b) => { const { chart } = ctx; const { ctx: c, chartArea: ar } = chart; if (!ar) return a; const g = c.createLinearGradient(0, ar.bottom, 0, ar.top); g.addColorStop(0, b); g.addColorStop(1, a); return g; };
      const hGrad = (ctx, a, b) => { const { chart } = ctx; const { ctx: c, chartArea: ar } = chart; if (!ar) return a; const g = c.createLinearGradient(ar.left, 0, ar.right, 0); g.addColorStop(0, a); g.addColorStop(1, b); return g; };
      const anim = { duration: 1100, easing: 'easeOutQuart' };
      const fmtK = (v) => (v >= 1e6 ? (v / 1e6).toLocaleString('vi-VN', { maximumFractionDigits: 1 }) + 'tr' : v >= 1e3 ? Math.round(v / 1e3) + 'k' : v);
      charts.push(new Chart($('#c1', el), {
        type: series.length > 1 ? 'line' : 'bar',
        data: { labels: series.map((x) => x.label), datasets: [{ label: 'Doanh thu', data: series.map((x) => x.revenue), fill: true, tension: .4, cubicInterpolationMode: 'monotone', borderWidth: 3, borderRadius: 8,
          borderColor: (c) => hGrad(c, '#3b82f6', '#a855f7'),
          backgroundColor: (c) => series.length > 1 ? vGrad(c, 'rgba(124,58,237,.35)', 'rgba(59,130,246,0)') : vGrad(c, '#7c3aed', '#3b82f6'),
          pointRadius: series.length > 40 ? 0 : 3, pointHoverRadius: 7, pointBackgroundColor: '#fff', pointBorderColor: '#7c3aed', pointBorderWidth: 2 }] },
        options: { animation: anim, interaction: { mode: 'index', intersect: false },
          plugins: { legend: { display: false }, tooltip: { ...tip, callbacks: { label: (c) => money(c.raw) + ' đ' } } },
          scales: { x: { grid: { display: false } }, y: { beginAtZero: true, border: { display: false }, ticks: { callback: fmtK } } } },
      }));
      charts.push(new Chart($('#c2', el), {
        type: 'doughnut',
        data: { labels: ['Tiền mặt', 'Chuyển khoản'], datasets: [{ data: [s.cash, s.transfer], backgroundColor: ['#f97316', '#6366f1'], hoverOffset: 12, borderWidth: 0, borderRadius: 6, spacing: 3 }] },
        options: { cutout: '68%', animation: { animateRotate: true, duration: 1300, easing: 'easeOutQuart' },
          plugins: { legend: { position: 'bottom', labels: { usePointStyle: true, pointStyle: 'circle', padding: 16 } }, tooltip: { ...tip, callbacks: { label: (c) => `${c.label}: ${money(c.raw)} đ` } } } },
      }));
      charts.push(new Chart($('#c3', el), {
        type: 'bar',
        data: { labels: d.byStaff.map((x) => x.name), datasets: [{ data: d.byStaff.map((x) => x.revenue), backgroundColor: (c) => hGrad(c, '#f97316', '#f43f5e'), borderRadius: 8, borderSkipped: false, barThickness: 22 }] },
        options: { indexAxis: 'y', animation: anim, plugins: { legend: { display: false }, tooltip: { ...tip, callbacks: { label: (c) => money(c.raw) + ' đ' } } },
          scales: { x: { beginAtZero: true, border: { display: false }, ticks: { callback: fmtK } }, y: { grid: { display: false } } } },
      }));
    }

  }
  function fillSeries(rows, from, to, group) {
    const map = Object.fromEntries(rows.map((r) => [r.k, r.revenue]));
    const out = [];
    if (group === 'day') {
      if (Date.parse(to) - Date.parse(from) > 400 * 86400e3) return rows.map((r) => ({ label: r.k, revenue: r.revenue }));
      for (let d = new Date(from + 'T00:00:00'); ymd(d) <= to; d.setDate(d.getDate() + 1)) { const k = ymd(d); out.push({ label: k.slice(8) + '/' + k.slice(5, 7), revenue: map[k] || 0 }); }
    } else if (group === 'month') {
      for (let d = new Date(from.slice(0, 7) + '-01T00:00:00'); ymd(d).slice(0, 7) <= to.slice(0, 7); d.setMonth(d.getMonth() + 1)) { const k = ymd(d).slice(0, 7); out.push({ label: k.slice(5) + '/' + k.slice(0, 4), revenue: map[k] || 0 }); }
    } else {
      const ys = rows.map((r) => +r.k); const y0 = ys.length ? Math.min(...ys) : +to.slice(0, 4);
      for (let y = y0; y <= +to.slice(0, 4); y++) out.push({ label: String(y), revenue: map[y] || 0 });
    }
    return out;
  }
  $$('#sP button', el).forEach((b) => (b.onclick = () => { $$('#sP button', el).forEach((x) => x.classList.toggle('on', x === b)); setRange(presets[b.dataset.k]); load(); }));
  const manual = () => { $$('#sP button', el).forEach((x) => x.classList.remove('on')); load(); };
  $('#sFrom', el).onchange = manual; $('#sTo', el).onchange = manual; $('#sG', el).onchange = load;
  load();
}

/* ============================================================
   CÀI ĐẶT
   ============================================================ */
function viewSettings(el) {
  const owner = ME.user.role === 'owner';
  const s = ME.shop;
  el.innerHTML = `<div class="toolbar"><h2>Cài đặt</h2></div>
    <div class="charts" style="grid-template-columns:${owner ? '2fr 1fr' : '1fr'}">
    ${owner ? `<form class="card" id="sf"><h4>Thông tin tiệm (in trên hoá đơn)</h4>
      <div class="grid2"><label class="f"><span>Tên tiệm</span><input class="inp" name="name" value="${esc(s.name)}"></label>
      <label class="f"><span>Điện thoại</span><input class="inp" name="phone" value="${esc(s.phone)}"></label></div>
      <label class="f"><span>Địa chỉ</span><input class="inp" name="address" value="${esc(s.address)}"></label>
      <label class="f"><span>Lời cảm ơn cuối hoá đơn</span><input class="inp" name="receipt_footer" value="${esc(s.receipt_footer)}"></label>
      <h4 style="margin-top:16px">Ngân hàng nhận chuyển khoản (tạo QR VietQR)</h4>
      <div class="grid2"><label class="f"><span>Ngân hàng</span><select class="inp" name="bank_bin"><option value="">— chọn —</option>${BANKS.map(([b, n]) => `<option value="${b}" ${b === s.bank_bin ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
      <label class="f"><span>Số tài khoản</span><input class="inp" name="bank_account" value="${esc(s.bank_account)}"></label></div>
      <label class="f"><span>Tên chủ tài khoản (không dấu)</span><input class="inp" name="bank_holder" value="${esc(s.bank_holder)}"></label>
      <h4 style="margin-top:16px">Lưu trữ hoá đơn</h4>
      <label class="f"><span>Tự xoá hoá đơn đã thu / đã huỷ sau bao nhiêu ngày (0 = giữ mãi). Xoá thì thống kê kỳ đó cũng mất.</span><input class="inp" type="number" min="0" name="keep_days" value="${s.keep_days}" style="width:140px"></label>
      <button class="btn pri">Lưu cài đặt</button></form>` : ''}
    <div><form class="card" id="pwf"><h4>Đổi mật khẩu của tôi</h4>
      <label class="f"><span>Mật khẩu hiện tại</span><input class="inp" type="password" name="old" autocomplete="current-password"></label>
      <label class="f"><span>Mật khẩu mới (≥ 6 ký tự)</span><input class="inp" type="password" name="new" autocomplete="new-password"></label>
      <label class="f"><span>Nhập lại mật khẩu mới</span><input class="inp" type="password" name="new2" autocomplete="new-password"></label>
      <button class="btn pri">Đổi mật khẩu</button></form>
      <div class="card" style="margin-top:12px"><h4>Gói thuê</h4><p style="margin:0">Mã tiệm: <b>${esc(s.code)}</b><br>Gói: ${esc(s.plan)}<br>Hết hạn: <b>${fmtDT(s.expires_at)}</b></p>
      ${owner ? '<button class="btn" id="audit" style="margin-top:10px">Nhật ký thao tác</button>' : ''}</div></div></div>`;
  if (owner) $('#sf', el).onsubmit = async (e) => {
    e.preventDefault();
    try { await put('/settings', Object.fromEntries(new FormData(e.target))); ME = await api('/me'); $('#brand').innerHTML = `${esc(ME.shop.name)}<small>${esc(ME.shop.code)}</small>`; toast('Đã lưu cài đặt', 'o'); } catch (err) { fail(err); }
  };
  $('#pwf', el).onsubmit = async (e) => {
    e.preventDefault();
    const f = e.target;
    if (f.new.value !== f.new2.value) return toast('Hai lần nhập mật khẩu mới không khớp', 'e');
    try { await post('/me/password', { old: f.old.value, new: f.new.value }); f.reset(); toast('Đã đổi mật khẩu', 'o'); } catch (err) { fail(err); }
  };
  if (owner) $('#audit', el).onclick = async () => {
    try {
      const rows = await api('/audit');
      modal({ title: 'Nhật ký thao tác (300 dòng gần nhất)', wide: true,
        body: `<table class="t"><thead><tr><th>Thời gian</th><th>Người</th><th>Thao tác</th><th>Chi tiết</th></tr></thead><tbody>${rows.map((r) => `<tr><td>${fmtDT(r.created_at)}</td><td>${esc(r.user_name || '')}</td><td>${esc(r.action)}</td><td class="mute">${esc(r.detail)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">Trống</td></tr>'}</tbody></table>` });
    } catch (err) { fail(err); }
  };
}

boot();
