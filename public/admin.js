'use strict';
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const pad = (n) => String(n).padStart(2, '0');
const fmtD = (iso) => { if (!iso) return ''; const d = new Date(iso); return `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}`; };
const toast = (m, t = '') => { const d = document.createElement('div'); d.className = t; d.textContent = m; $('#toast').appendChild(d); setTimeout(() => d.remove(), 3500); };

async function api(path, method = 'GET', body) {
  const res = await fetch('/api/sa' + path, { method, credentials: 'same-origin', headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  let data = null; try { data = await res.json(); } catch { /* */ }
  if (res.status === 401 && path !== '/login') { show(false); throw new Error('Hết phiên'); }
  if (!res.ok) throw new Error((data && data.error) || 'Lỗi ' + res.status);
  return data;
}
function show(logged) {
  $('#login').classList.toggle('hidden', logged);
  $('#app').classList.toggle('hidden', !logged);
  if (!logged) $('#lf').password.focus();
}
$('#lf').onsubmit = async (e) => {
  e.preventDefault();
  try { await api('/login', 'POST', { password: e.target.password.value }); e.target.reset(); show(true); load(); } catch (err) { $('#le').textContent = err.message; }
};
$('#out').onclick = async () => { await api('/logout', 'POST').catch(() => {}); show(false); };

let all = [];
async function load() {
  try { all = await api('/tenants'); } catch { return; }
  show(true);
  const now = Date.now();
  const live = all.filter((t) => t.active && Date.parse(t.expires_at) > now);
  const soon = live.filter((t) => Date.parse(t.expires_at) - now < 7 * 86400e3);
  $('#k').innerHTML = [['Tổng số tiệm', all.length], ['Đang hoạt động', live.length], ['Sắp hết hạn (≤ 7 ngày)', soon.length], ['Hết hạn / khoá', all.length - live.length]]
    .map(([a, b]) => `<div class="kpi"><span>${a}</span><b>${b}</b></div>`).join('');
  draw();
}
function draw() {
  const q = $('#q').value.toLowerCase();
  const list = all.filter((t) => `${t.code} ${t.name} ${t.phone}`.toLowerCase().includes(q));
  $('#n').textContent = `${list.length} tiệm`;
  const now = Date.now();
  $('#b').innerHTML = list.map((t) => {
    const exp = Date.parse(t.expires_at), days = Math.ceil((exp - now) / 86400e3);
    const st = !t.active ? '<span class="tag cancelled">Đã khoá</span>' : days <= 0 ? '<span class="tag cancelled">Hết hạn</span>'
      : days <= 7 ? `<span class="tag pending">Còn ${days} ngày</span>` : '<span class="tag paid">Hoạt động</span>';
    return `<tr class="click" data-id="${t.id}"><td class="b">${esc(t.code)}</td><td>${esc(t.name)}</td><td>${esc(t.phone)}</td><td>${esc(t.plan)}</td>
      <td>${fmtD(t.expires_at)}</td><td class="r">${t.users}</td><td class="r">${t.invoices}</td><td class="mute">${fmtD(t.last_invoice)}</td><td>${st}</td></tr>`;
  }).join('') || '<tr><td colspan="9" class="empty">Chưa có tiệm nào</td></tr>';
  $$('[data-id]').forEach((tr) => (tr.onclick = () => edit(all.find((t) => t.id === +tr.dataset.id))));
}
$('#q').oninput = draw;

function modal(title, body, foot) {
  const m = document.createElement('div');
  m.className = 'mask';
  m.innerHTML = `<div class="modal"><div class="hd"><h3>${esc(title)}</h3><button class="x">&times;</button></div><div class="bd">${body}</div><div class="ft">${foot}</div></div>`;
  document.body.appendChild(m);
  const close = () => m.remove();
  $('.x', m).onclick = close;
  m.addEventListener('mousedown', (e) => { if (e.target === m) close(); });
  setTimeout(() => { const i = $('input', m); i && i.focus(); }, 30);
  return { el: m, close };
}
const randPw = () => Math.random().toString(36).slice(2, 10);

$('#add').onclick = () => {
  const pw = randPw();
  const m = modal('Tạo tiệm mới', `<form id="f"><div class="grid2">
    <label class="f"><span>Mã tiệm * (khách dùng khi đăng nhập)</span><input class="inp" name="code" placeholder="vd: inhoanggia"></label>
    <label class="f"><span>Tên tiệm *</span><input class="inp" name="name"></label>
    <label class="f"><span>SĐT</span><input class="inp" name="phone"></label>
    <label class="f"><span>Gói</span><select class="inp" name="plan"><option value="basic">Cơ bản</option><option value="pro">Chuyên nghiệp</option><option value="trial">Dùng thử</option></select></label>
    <label class="f"><span>Thời hạn</span><select class="inp" name="months"><option value="0">Dùng thử 14 ngày</option><option value="1">1 tháng</option><option value="3">3 tháng</option><option value="6">6 tháng</option><option value="12">12 tháng</option></select></label>
    <label class="f"><span>Địa chỉ</span><input class="inp" name="address"></label>
    <label class="f"><span>Tên đăng nhập chủ tiệm</span><input class="inp" name="owner_username" value="admin"></label>
    <label class="f"><span>Mật khẩu chủ tiệm</span><input class="inp" name="owner_password" value="${pw}"></label></div>
    <label class="f"><span>Ghi chú nội bộ</span><input class="inp" name="note"></label></form>`,
    '<button class="btn" data-c>Huỷ</button><button class="btn pri" data-s>Tạo tiệm</button>');
  $('[data-c]', m.el).onclick = m.close;
  $('[data-s]', m.el).onclick = async () => {
    const b = Object.fromEntries(new FormData($('#f', m.el)));
    b.months = +b.months;
    try {
      await api('/tenants', 'POST', b);
      m.close();
      const info = `Mã tiệm: ${b.code.toLowerCase()}\nTên đăng nhập: ${b.owner_username.toLowerCase()}\nMật khẩu: ${b.owner_password}\nĐăng nhập tại: ${location.origin}`;
      const m2 = modal('Đã tạo tiệm – gửi thông tin này cho khách', `<textarea class="inp" rows="5" readonly>${esc(info)}</textarea>`, '<button class="btn" data-cp>Sao chép</button><button class="btn pri" data-ok>Xong</button>');
      $('[data-cp]', m2.el).onclick = () => navigator.clipboard.writeText(info).then(() => toast('Đã sao chép', 'o'));
      $('[data-ok]', m2.el).onclick = m2.close;
      load();
    } catch (e) { toast(e.message, 'e'); }
  };
};

function edit(t) {
  const m = modal(`Tiệm ${t.code}`, `<div class="grid2">
    <label class="f"><span>Tên tiệm</span><input class="inp" id="eName" value="${esc(t.name)}"></label>
    <label class="f"><span>SĐT</span><input class="inp" id="ePhone" value="${esc(t.phone)}"></label>
    <label class="f"><span>Gói</span><select class="inp" id="ePlan">${['basic', 'pro', 'trial'].map((p) => `<option ${p === t.plan ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
    <label class="f"><span>Hết hạn (hiện tại: ${fmtD(t.expires_at)})</span><input class="inp" type="date" id="eExp" value="${t.expires_at.slice(0, 10)}"></label></div>
    <div class="row wrap" style="margin-bottom:12px"><span class="mute">Gia hạn nhanh (cộng từ ngày hết hạn hoặc hôm nay):</span>
      ${[1, 3, 6, 12].map((n) => `<button class="btn sm" data-ext="${n}">+${n} tháng</button>`).join('')}</div>
    <label class="row"><input type="checkbox" id="eAct" ${t.active ? 'checked' : ''}> Cho phép hoạt động (bỏ tick = khoá tiệm)</label>
    <label class="f" style="margin-top:10px"><span>Ghi chú nội bộ</span><input class="inp" id="eNote" value="${esc(t.note)}"></label>
    <label class="f"><span>Đặt lại mật khẩu chủ tiệm (bỏ trống nếu giữ)</span><input class="inp" id="ePw" autocomplete="off"></label>`,
    '<button class="btn" data-c>Huỷ</button><button class="btn pri" data-s>Lưu</button>');
  $('[data-c]', m.el).onclick = m.close;
  $$('[data-ext]', m.el).forEach((b) => (b.onclick = async () => {
    try { const r = await api('/tenants/' + t.id, 'PUT', { extend_months: +b.dataset.ext }); toast(`Đã gia hạn đến ${fmtD(r.expires_at)}`, 'o'); m.close(); load(); } catch (e) { toast(e.message, 'e'); }
  }));
  $('[data-s]', m.el).onclick = async () => {
    const body = { name: $('#eName', m.el).value, phone: $('#ePhone', m.el).value, plan: $('#ePlan', m.el).value, active: $('#eAct', m.el).checked, note: $('#eNote', m.el).value };
    const exp = $('#eExp', m.el).value;
    if (exp && exp !== t.expires_at.slice(0, 10)) body.expires_at = exp + 'T23:59:59+07:00';
    if ($('#ePw', m.el).value) body.reset_owner_password = $('#ePw', m.el).value;
    try { await api('/tenants/' + t.id, 'PUT', body); toast('Đã lưu', 'o'); m.close(); load(); } catch (e) { toast(e.message, 'e'); }
  };
}

load();
