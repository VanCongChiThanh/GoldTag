/* GoldTag – giao diện. Dữ liệu & in ấn do lõi Rust (lệnh Tauri) xử lý. */
(async () => {
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
const num = v => { const x = parseFloat(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return isFinite(x) ? x : 0 };
const money = v => v ? Math.round(v).toLocaleString('vi-VN') : '';
/* tiền công: gõ dưới 1.000 thì hiểu là nghìn đồng (120 → 120.000đ), vì không có tiền công vài trăm đồng */
const moneyIn = v => { const n = Math.max(0, Math.round(Number(String(v ?? '').replace(/[.,\s]/g, '').replace(/đ$/i, '')) || 0)); return n > 0 && n < 1000 ? n * 1000 : n };
const dec = (v, d = 1) => (+v).toFixed(d).replace('.', ',');

const invoke = window.__TAURI__?.core?.invoke;
async function call(cmd, args) {
  if (!invoke) throw 'Không chạy trong app GoldTag';
  try { return await invoke(cmd, args) } catch (e) { throw typeof e === 'string' ? e : (e?.message || String(e)) }
}

/* ---------- dữ liệu khởi đầu ---------- */
let boot;
try { boot = await call('init') } catch (e) { document.body.innerHTML = '<p style="padding:24px;font:16px sans-serif">Không khởi động được: ' + esc(e) + '</p>'; return }
const ROLLS = boot.rolls;
const S = boot.settings;
S.ui = Object.assign({ fs: 16, dens: 9, wfmt: 'cpl', tab: 'all', backup2: '', pageSize: 100 }, S.ui || {});
let printer = boot.printer;   // {name, driver, port, godex, offline} | null
let printers = [];

/* Lưu cài đặt: gộp các lần sửa liên tiếp, lưu sau 250 ms. Trả về promise khi đã lưu. */
const pend = {};
function persist(key) {
  const p = pend[key] || (pend[key] = { res: [] });
  clearTimeout(p.t);
  return new Promise(res => {
    p.res.push(res);
    p.t = setTimeout(async () => {
      delete pend[key];
      try { await call('setting_set', { key, value: S[key] }) } catch (e) { toast('Không lưu được cài đặt: ' + e) }
      p.res.forEach(r => r());
    }, 250);
  });
}

/* ---------- cài đặt tem ---------- */
/* Cuộn tem tự đo của tiệm (mm) – giống roll_for trong settings.rs. */
S.tag.cust = Object.assign({ h: 10, l: 72, head: 40, gap: 2 }, S.tag.cust || {});
const clamp = (v, a, b) => Math.min(b, Math.max(a, +v || 0));
function custRoll() {
  const c = S.tag.cust, L = clamp(c.l, 10, 200), half = clamp(c.head, 8, L) / 2;
  return { id: 'custom', name: 'Tem của tiệm (tự đo)', sub: 'Đo bằng thước, nhập kích thước', L, H: clamp(c.h, 4, 40), wl: half, wr: half, x2: half, gap: clamp(c.gap, 0, 15) };
}
const tpl = () => S.tag.roll === 'custom' ? custRoll() : ROLLS.find(r => r.id === S.tag.roll) || ROLLS[0];
const codeOf = n => S.shop.prefix + String(n).padStart(+S.shop.digits, '0');
/* Mẫu tem: mỗi mặt là danh sách dòng. Dòng chữ = các phần {pre: chữ đứng trước, k: thành phần, f: cách ghi};
   dòng mã = {code:'bar'|'qr', src: thành phần làm nội dung mã}. Giống settings.rs / layout.rs. */
S.tag.left ??= []; S.tag.right ??= []; S.tag.builder = true;
/* Tiệm có thể lưu nhiều mẫu; `active` là mẫu đang dùng, giữ nguyên tới khi đổi. left/right = dòng của mẫu đang dùng. */
if (!Array.isArray(S.tag.tpls) || !S.tag.tpls.length) S.tag.tpls = [{ id: 't1', name: 'Mẫu của tiệm', left: S.tag.left, right: S.tag.right }];
if (!S.tag.tpls.some(t => t.id === S.tag.active)) S.tag.active = S.tag.tpls[0].id;
/* act() = mẫu MẶC ĐỊNH (dùng để in, quyết định cột của bảng). edT() = mẫu đang mở để sửa trong Cài đặt. */
const act = () => S.tag.tpls.find(t => t.id === S.tag.active) || S.tag.tpls[0];
let edT = () => act();   // mẫu đang sửa trong popup (gán lại ở phần Cài đặt)
const syncTag = () => { const a = act(); S.tag.left = a.left; S.tag.right = a.right };
syncTag();
/* Thành phần mẫu đang dùng có in (để bảng nhập chỉ hiện đúng các ô đó). */
function usedKeys(tp = act()) {
  const u = new Set();
  for (const l of [...tp.left, ...tp.right]) { if (isCode(l)) u.add(l.src || 'ma'); for (const g of l.segs || []) if (g.k) u.add(g.k) }
  return u;
}
/* Mẫu in TL vàng mà không in TL tổng: gõ thẳng TL vàng (lưu thành TL tổng = TL vàng + TL đá). */
const vangDirect = () => { const u = usedKeys(); return u.has('vang') && !u.has('tong') && !altT('vang') };
const isCode = l => l.code === 'bar' || l.code === 'qr';
const tLine = (segs, bold = false, big = false) => ({ segs, bold, big, code: '', src: '' });
const cLine = (code, src = 'ma') => ({ segs: [], bold: false, big: false, code, src });
const sg = (pre, k = '', f = '') => ({ pre, k, f });
const lineLimit = t => t.H >= 15 ? 6 : t.H >= 12 ? 5 : 4;
const unitsOf = ls => ls.reduce((n, l) => n + (isCode(l) ? 2 : 1), 0);

/* ---------- trọng lượng (milli-chỉ, giống weight.rs) ---------- */
function fmtW(m, f = S.ui.wfmt) {
  if (f === 'raw') return String(m || 0);
  if (f === 'gon') { m = m || 0; const c = Math.floor(m / 1000), r = m % 1000; return c && !r ? c + ' chỉ' : c ? c + 'c' + String(r).padStart(3, '0') : Math.floor(m / 100) + 'p' + String(m % 100).padStart(2, '0') }
  if (!m) return '';
  const c = Math.floor(m / 1000), p = Math.floor(m % 1000 / 100), l = m % 100;
  const ls = l % 10 ? Math.floor(l / 10) + ',' + (l % 10) : String(l / 10);
  if (f === 'chi') return (m / 1000).toFixed(3).replace(/0+$/, '').replace(/\.$/, '').replace('.', ',') + ' chỉ';
  if (f === 'full') return [c ? c + ' chỉ' : '', p ? p + ' phân' : '', l ? ls + ' ly' : ''].filter(Boolean).join(' ') || '0 ly';
  return (c ? c + 'c ' : '') + (c || p ? p + 'p ' : '') + ls + 'li';
}
/* Trả về milli-chỉ, hoặc null nếu không hiểu. */
function parseW(input) {
  let s = String(input ?? '').replace(/\s/g, '').toLowerCase();
  if (!s) return 0;
  for (const [a, b] of [['chỉ','c'],['chi','c'],['phân','p'],['phan','p'],['ly','l'],['li','l']]) s = s.split(a).join(b);
  const pn = t => { if (!t || (t.match(/[.,]/g) || []).length > 1) return null; const v = Number(t.replace(',', '.')); return isFinite(v) && v >= 0 ? v : null };
  const ok = m => m >= 0 && m <= 1e7 ? m : null;
  if (!/[a-z]/.test(s)) { const v = pn(s); return v == null ? null : ok(Math.round(v * 1000)) }
  const U = { c: 1000, p: 100, l: 10 }, SM = { c: 'p', p: 'l' };
  let i = 0, tot = 0, last = null, used = '';
  while (i < s.length) {
    const m = s.slice(i).match(/^[0-9.,]+/); if (!m) return null;
    const v = pn(m[0]); if (v == null) return null; i += m[0].length;
    let u; if (i < s.length) { u = s[i]; i++ } else { u = last && SM[last]; if (!u) return null }
    if (!U[u] || used.includes(u)) return null;
    used += u; tot += v * U[u]; last = u;
  }
  return ok(Math.round(tot));
}
/* milli → chuỗi để đưa lên dòng nhập khi sửa: 1235 → "1,235" */
const wIn = m => m ? (m / 1000).toFixed(3).replace(/0+$/, '').replace(/\.$/, '').replace('.', ',') : '';

/* ---------- vẽ tem xem trước (10 px mỗi mm) ---------- */
function bars(code, w, h, x, y) {
  let seed = 7, out = '', pos = 0; const bits = [];
  for (const ch of (code || '0') + 'TV') { seed = (seed * 31 + ch.charCodeAt(0)) >>> 0; for (let i = 0; i < 4; i++) bits.push(1 + ((seed >> (i * 3)) & 1) + ((seed >> (i * 3 + 1)) & 1 & (i % 2))) }
  const tot = bits.reduce((a, b) => a + b, 0) + 8, k = w / tot; out += `<rect x="${x}" y="${y}" width="${2 * k}" height="${h}"/>`; pos = 3;
  bits.forEach((b, i) => { if (i % 2 === 0) out += `<rect x="${x + pos * k}" y="${y}" width="${b * k}" height="${h}"/>`; pos += b });
  return out + `<rect x="${x + (tot - 3) * k}" y="${y}" width="${2 * k}" height="${h}"/>`;
}
function qr(code, s, x, y) {
  const n = 21, c = s / n, str = code || '0'; let out = '', seed = 11;
  const fd = (i, j) => { for (const [a, b] of [[0, 0], [0, n - 7], [n - 7, 0]]) { const ii = i - a, jj = j - b; if (ii >= -1 && ii <= 7 && jj >= -1 && jj <= 7) { if (ii < 0 || jj < 0 || ii > 6 || jj > 6) return 0; return (ii === 0 || ii === 6 || jj === 0 || jj === 6 || (ii > 1 && ii < 5 && jj > 1 && jj < 5)) ? 1 : 0 } } return -1 };
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    const f = fd(i, j); seed = (seed * 1103515245 + 12345 + str.charCodeAt((i * n + j) % str.length)) >>> 0;
    if (f === 1 || (f === -1 && (seed >>> 16) & 1)) out += `<rect x="${x + j * c}" y="${y + i * c}" width="${c + .4}" height="${c + .4}"/>`;
  }
  return out;
}
/* Giá trị một thành phần trên tem (giống value_of trong layout.rs). d = món: {ma, ten, …, extra}. */
const money0 = v => Math.round(v || 0).toLocaleString('vi-VN');
const WF = new Set(['cpl', 'full', 'chi', 'raw', 'gon']);
function valueOf(k, f, d) {
  const w = m => f === 'raw' || f === 'gon' ? fmtW(m || 0, f) : m > 0 ? fmtW(m, f || 'cpl') : '0';
  switch (k) {
    case '': case 'txt': return '';
    case 'shop': return S.shop.name || ''; case 'sub': return S.shop.sub || '';
    case 'ma': return d.ma ?? '';
    case 'ten': case 'loai': case 'ncc': return typed(d[k], f, w);
    case 'tong': case 'da': case 'vang': if (altT(k)) return typed(d.extra?.[k], f, w); return k === 'vang' ? w(Math.max(0, (d.tong || 0) - (d.da || 0))) : w(d[k]);
    case 'cong': if (congTxt()) return typed(d.extra?.cong, f, w); return f === 'k' ? money0(Math.round((d.cong || 0) / 1000)) : money0(d.cong);
    case 'sl': return typed(String(d.sl ?? 1), f, w);
    default: {
      return typed(d.extra?.[k], f, w);
    }
  }
}
/* Định dạng chữ gõ vào theo kiểu thành phần (giống typed() trong layout.rs). */
function typed(v, f, w) {
  if (v == null || String(v).trim() === '') return '';
  if (WF.has(f)) { const m = parseW(v); return m == null ? String(v) : w(m) }
  if (f === 'vnd' || f === 'k') { const m = moneyIn(v); return f === 'k' ? money0(Math.round(m / 1000)) : money0(m) }
  return String(v);
}
const lineText = (segs, d) => segs.map(g => (g.pre || '') + valueOf(g.k, g.f, d) + (g.post || '')).join(''); /* không trim: dấu cách là cố ý */
const codeData = (l, d) => valueOf(l.src || 'ma', 'raw', d).trim() || d.ma || '';
/* Đo bề rộng chữ (px) bằng chính font hiển thị trên tem. */
const mctx = document.createElement('canvas').getContext('2d');
function textW(s, px, bold) { mctx.font = `${bold ? 700 : 500} ${px}px "Be Vietnam Pro", sans-serif`; return mctx.measureText(s).width }
function tagSVG(d, t, o = {}) {
  const k = 10, W0 = t.L * k, H = t.H * k, xA = t.wl * k, xB = (t.x2 ?? t.L - t.wr) * k, th = Math.max(20, H * .3), y1 = (H - th) / 2, y2 = y1 + th, r = Math.min(8, H / 6);
  const W = xB + t.wr * k, tail = Math.min(W0 - W, 100) > 1 ? Math.min(W0 - W, 100) : 0, d1 = H * .4, d2 = H * .6;
  const shape = `M${r},0H${xA - r}Q${xA},0 ${xA},${r}V${y1}H${xB}V${r}Q${xB},0 ${xB + r},0H${W - r}Q${W},0 ${W},${r}${tail ? `V${d1}H${W + tail}V${d2}H${W}` : ''}V${H - r}Q${W},${H} ${W - r},${H}H${xB + r}Q${xB},${H} ${xB},${H - r}V${y2}H${xA}V${H - r}Q${xA},${H} ${xA - r},${H}H${r}Q0,${H} 0,${H - r}V${r}Q0,0 ${r},0Z`;
  const c = S.tag, ox = 0, oy = 0, L = o.lines || { L: c.left, R: c.right };
  const wing = (side, x0, w) => {
    const ls = L[side] || []; if (!ls.length) return '';
    const pad = k * 1.3, fd = k * clamp(c.fold ?? 2.2, .3, 8), pl = side === 'L' || c.rot ? pad : fd, pr = side === 'L' || c.rot ? fd : pad, units = unitsOf(ls), u0 = (H - 2 * pad) / Math.max(units, 1), sz = Math.min(u0 * .82, 30) * c.size, u = Math.min(sz * 1.2, u0);
    let y = pad + ((H - 2 * pad) - u * units) / 2, out = '';
    for (const l of ls) {
      if (l.code === 'bar') { out += bars(codeData(l, d), w - pl - pr, u * 2 * .82, x0 + pl, y + u * .08); y += u * 2; continue }
      if (l.code === 'qr') { const s = Math.min(u * 2 * .92, w - pl - pr); out += qr(codeData(l, d), s, x0 + pl, y + u * .04); y += u * 2; continue }
      /* chữ dài tự thu nhỏ cho vừa cánh tem: đo bề rộng thật bằng font (giống bản in) */
      const s0 = lineText(l.segs || [], d), base = (l.big ? 1.15 : 1) * sz, tw = textW(s0, base, l.bold), avail = w - pl - pr;
      /* chữ dài: ép hẹp bề ngang trước (tới 55%), quá nữa mới thu nhỏ cả chữ — giống bản in */
      const ratio = tw > avail ? avail / tw * .98 : 1, sx = Math.max(ratio, .55), fit = base * ratio / sx, tx = x0 + pl, ty = y + u * .78;
      out += `<text x="${tx / sx}" y="${ty}" transform="scale(${sx} 1)" font-size="${fit}" font-weight="${l.bold ? 700 : 500}" style="white-space:pre">${esc(s0)}</text>`; y += u;
    }
    const rot = side === 'R' && c.rot ? ` transform="rotate(180 ${x0 + w / 2} ${H / 2})"` : '';
    return `<g clip-path="url(#c${side}${o.id || ''})"><g${rot}><g transform="translate(${side === 'R' && c.rot ? -ox : ox} ${side === 'R' && c.rot ? -oy : oy})">${out}</g></g></g>`;
  };
  return `<svg viewBox="-6 -6 ${W + tail + 12} ${H + 12}" role="img" aria-label="Xem trước tem ${esc(t.name)}">
  <defs><clipPath id="cL${o.id || ''}"><rect x="0" y="0" width="${xA}" height="${H}"/></clipPath><clipPath id="cR${o.id || ''}"><rect x="${xB}" y="0" width="${t.wr * k}" height="${H}"/></clipPath></defs>
  <path d="${shape}" fill="#fffdf7" stroke="#c9b993" stroke-width="1.5" style="filter:drop-shadow(0 3px 5px rgb(0 0 0/.18))"/>
  <line x1="${(xA + xB) / 2}" y1="${y1 + 3}" x2="${(xA + xB) / 2}" y2="${y2 - 3}" stroke="#c9b993" stroke-dasharray="3 4"/>
  <g fill="#14110d" font-family="Be Vietnam Pro,sans-serif">${wing('L', 0, xA)}${wing('R', xB, t.wr * k)}</g></svg>`;
}

/* ---------- bảng nhập ---------- */
const BASE = { ma: 1, ten: 1, loai: 1, tong: 1, da: 1, vang: 1, cong: 1, ncc: 1, sl: 1, gio: 1 };
const DEFCOLS = [
  { k: 'ma', l: 'Mã', w: 118, on: 1 }, { k: 'ten', l: 'Tên món', w: 210, on: 1, dl: 'dl-ten', ph: 'Gõ tên món…' }, { k: 'loai', l: 'Loại vàng', w: 96, on: 1, dl: 'dl-loai', ph: '610', keep: 1 },
  { k: 'tong', l: 'TL tổng (chỉ)', w: 120, on: 1, wt: 1, ph: '1.235' }, { k: 'da', l: 'TL đá (chỉ)', w: 110, on: 1, wt: 1, ph: '0' }, { k: 'vang', l: 'TL vàng', w: 120, on: 1, calc: 1 },
  { k: 'cong', l: 'Tiền công', w: 120, on: 1, money: 1, ph: '0', keep: 1 }, { k: 'ncc', l: 'Nhà cung cấp', w: 125, on: 1, keep: 1 }, { k: 'sl', l: 'Số tem', w: 84, on: 1, n: 1 },
  { k: 'gio', l: 'Giờ nhập', w: 90, on: 1, calc: 1, time: 1, pin: 1 }, { k: 'ghichu', l: 'Ghi chú', w: 180, on: 0 }];
const DEFW = Object.fromEntries(DEFCOLS.map(c => [c.k, c.w])), EXTRA = { chk: 44, tt: 124 };
/* Cột chữ (có gợi ý từ lịch sử). */
const isTextCol = c => !c.wt && !c.money && !c.n && !c.calc && c.k !== 'ma';
/* Loại của thành phần tự thêm: chữ (gõ tự do) | trọng lượng | tiền | số. */
/* Thành phần có sẵn được đổi kiểu dữ liệu (các cái khác do hệ thống cần nên cố định). */
const TYPED = { ten: 1, loai: 1, ncc: 1, cong: 1, tong: 1, da: 1, vang: 1, sl: 1 };
/* Kiểu gốc của thành phần có sẵn kiểu số. Đổi sang kiểu khác → giá trị gõ tự do lưu trong extra. */
const NATIVE = { tong: 'wt', da: 'wt', vang: 'wt', cong: 'money', sl: 'n' };
const typeFlags = t => ({ t: t || 'text', wt: t === 'wt' ? 1 : 0, money: t === 'money' ? 1 : 0, n: t === 'n' ? 1 : 0 });
/* Ghép cấu hình cột đã lưu (thứ tự, bật/tắt, độ rộng, tên tự đặt, giữ cho món sau, cột tự thêm) với cột mặc định.
   Mỗi cột là một "thành phần" dùng được trong mẫu tem. */
let cols = (() => {
  const saved = Array.isArray(S.cols) ? S.cols : [];
  const out = [];
  for (const s of saved) {
    const d = DEFCOLS.find(c => c.k === s.k);
    if (d) out.push({ ...d, w: s.w || d.w, on: s.on ? 1 : 0, l: s.lc && s.l ? s.l : d.l, lc: s.lc ? 1 : 0, keep: s.keep ?? d.keep ?? 0, req: s.req ?? d.req ?? 0, def: s.def || '', ...(TYPED[d.k] && s.t ? { ...typeFlags(s.t), ...(NATIVE[d.k] && s.t !== NATIVE[d.k] ? { ph: '', calc: 0 } : {}) } : {}) });
    else if (s.k && s.l) out.push({ k: s.k, l: s.l, w: s.w || 120, on: s.on ? 1 : 0, keep: s.keep ? 1 : 0, req: s.req ? 1 : 0, def: s.def || '', ...typeFlags(s.t) });
  }
  for (const d of DEFCOLS) if (!out.some(c => c.k === d.k)) out.push({ ...d });
  for (const c of out) if (isTextCol(c)) c.dl = 'dl-' + c.k;
  return out;
})();
const saveCols = () => { S.cols = cols.map(c => ({ k: c.k, l: c.l, w: c.w, on: c.on, lc: c.lc || 0, keep: c.keep ? 1 : 0, req: c.req ? 1 : 0, ...(c.t ? { t: c.t } : {}), ...(c.def ? { def: c.def } : {}) })); persist('cols') };
const colOf = k => cols.find(c => c.k === k);
/* Mẫu cũ có dòng chữ cố định "xx vnam" → đổi thành thành phần Xuất xứ (mặc định VIETNAM, sửa được khi nhập). */
{
  let hit = false;
  for (const t of S.tag.tpls) for (const l of [...t.left, ...t.right]) for (const g of l.segs || [])
    if (!g.k && /^\s*xx\s*:?\s*v(iet)?nam\s*$/i.test(g.pre || '')) { g.k = 'xxx'; g.pre = 'XX: '; g.f = ''; hit = true }
  if (hit) {
    if (!colOf('xxx')) cols.push({ k: 'xxx', l: 'Xuất xứ', w: 120, on: 1, keep: 1, def: 'VIETNAM', ...typeFlags('text'), dl: 'dl-xxx' });
    saveCols(); syncTag(); persist('tag');
  }
}
/* Tên thành phần: tên riêng của mẫu (nếu có), không thì tên chung của cột. Bảng nhập dùng tên của mẫu mặc định. */
const labelOf = (k, tp = act()) => tp.labels?.[k] || colOf(k)?.l || '';
/* Cách ghi trọng lượng trong bảng nhập (chọn trong mẫu tem, theo từng thành phần). */
const gfmt = (k, tp = act()) => tp.fmts?.[k] || 'full';
const isExtra = k => !BASE[k];
/* Tiền công kiểu "Chữ": gõ sao in vậy, lưu trong extra như thành phần tự thêm. */
const altT = k => { const t = colOf(k)?.t; return !!NATIVE[k] && !!t && t !== NATIVE[k] };
const congTxt = () => altT('cong');
const inExtra = c => isExtra(c.k) || (c.k !== 'sl' && altT(c.k));

let items = boot.items;
let sel = new Set(), filter = S.ui.tab, editing = null, editVals = null, lastNew = null, pv = null, hov = null, busy = false, page = 1;
const byId = id => items.find(i => i.id === id);
const isP = it => !!it.printed_at;
const val = (it, k) => isExtra(k) || (k !== 'sl' && altT(k)) ? (it.extra?.[k] ?? '') : it[k];
/* Cột luôn có: mã, TL tổng (bắt buộc khi lưu), số tem. */
/* Bảng nhập = Số tem (luôn có) + đúng các thông tin mẫu tem mặc định có in + cột tích thêm ở "Tuỳ chỉnh cột". Mã để trống thì tự sinh.
   Ô tích "Bắt buộc" phải gõ mới lưu được. */
const vis = () => { const u = usedKeys(), vd = vangDirect(); return cols.filter(c => c.k === 'sl' || c.pin || u.has(c.k)).map(c => vd && c.k === 'vang' ? { ...c, calc: 0, wt: 1, ph: '1.235' } : c) }, isNum = c => c.wt || c.money || c.n || c.calc;
/* Số của một ô: cột có sẵn lấy thẳng; cột tự thêm (lưu dạng chữ gõ vào) thì đọc lại. null = không đọc được. */
const numOf = (it, c) => { const v = val(it, c.k); return typeof v === 'number' ? v : c.wt ? parseW(v) : moneyIn(v) };
const show = (it, c) => {
  if (c.time) return timeOf(it);
  if (c.calc || (c.k === 'vang' && !altT('vang'))) return altT('tong') || altT('da') ? '' : fmtW(Math.max(0, it.tong - it.da), gfmt('vang')) || '—';
  if (c.wt) { const m = numOf(it, c); return m == null ? val(it, c.k) ?? '' : fmtW(m, gfmt(c.k)) || '—' }
  if (c.money) return money(numOf(it, c)) || '—';
  return val(it, c.k) ?? '';
};
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') };
const timeOf = it => { const t = it.created_at || ''; return t.slice(0, 10) === today() ? t.slice(11, 16) : t.slice(8, 10) + '/' + t.slice(5, 7) };
const tableWidth = () => EXTRA.chk + vis().reduce((s, c) => s + c.w, 0) + EXTRA.tt;

/* Cột Tên món giãn ra lấp chỗ trống khi màn hình rộng (chỉ hiển thị, không lưu). */
function applyWidths() {
  const avail = $('scroll').clientWidth - 34, extra = Math.max(0, Math.floor(avail - tableWidth()));
  for (const col of $('cg').querySelectorAll('col[data-k]')) {
    const c = cols.find(x => x.k === col.dataset.k); if (!c) continue;
    col.style.width = (c.w + (c.k === 'ten' ? extra : 0)) + 'px';
  }
  $('tbl').style.width = (tableWidth() + extra) + 'px';
}
window.addEventListener('resize', () => applyWidths());
function buildHead(keep) {
  const v = vis();
  $('cg').innerHTML = `<col style="width:${EXTRA.chk}px">` + v.map(c => `<col data-k="${c.k}" style="width:${c.w}px">`).join('') + `<col style="width:${EXTRA.tt}px">`;
  applyWidths();
  $('th').innerHTML = `<tr><th><input type="checkbox" id="all" aria-label="Chọn tất cả"></th>${v.map(c => `<th class="${isNum(c) ? 'n' : ''}">${esc(labelOf(c.k))}<span class="rz" data-k="${c.k}" title="Kéo để đổi độ rộng"></span></th>`).join('')}<th>Trạng thái</th></tr>
  <tr class="entry"><td class="lead">Mới</td>${v.map(c => `<td><input class="ein${isNum(c) ? ' n' : ''}" id="e-${c.k}" data-k="${c.k}"${c.calc ? ' readonly tabindex="-1"' : ''}${c.wt || c.money || c.n ? ' inputmode="decimal"' : ''}${c.dl ? ` list="${c.dl}"` : ''} placeholder="${esc(c.ph || '')}" aria-label="${esc(labelOf(c.k))}" autocomplete="off"></td>`).join('')}
  <td><button class="btn pri save" id="save" type="button">Lưu <kbd>Enter</kbd></button></td></tr>`;
  for (const c of v) {
    if (c.calc) continue;
    /* ô trống thì điền sẵn giá trị mặc định (cài trong Mẫu tem → thành phần), sửa tuỳ ý */
    const el = $('e-' + c.k), kv = keep?.[c.k]; el.value = kv != null && kv !== '' ? kv : c.def || '';
    el.addEventListener('input', () => { pv = null; upd() });
    el.addEventListener('focus', () => { if (pv) { pv = null; drawPv() } });
    el.addEventListener('keydown', ekey);
  }
  if ($('e-ma') && !$('e-ma').value) $('e-ma').value = codeOf(S.shop.next);
  if ($('e-sl') && !$('e-sl').value) $('e-sl').value = 1;
  $('save').onclick = () => save(false);
  $('all').onchange = e => { rowsF().forEach(i => e.target.checked ? sel.add(i.id) : sel.delete(i.id)); render() };
  const u = usedKeys();
  $('clist').innerHTML = cols.map((c, ix) => { const fixed = u.has(c.k) || c.k === 'sl'; return `<label><input type="checkbox" data-i="${ix}" ${fixed || c.pin ? 'checked' : ''} ${fixed ? 'disabled' : ''}>${esc(labelOf(c.k))}${u.has(c.k) ? ' <small>· in trên tem</small>' : c.k === 'sl' ? ' <small>· luôn có</small>' : ''}</label>` }).join('');
  upd();
}
const kept = r => { const o = { sl: 1 }; for (const c of cols) if (c.keep && r[c.k] != null) o[c.k] = r[c.k]; return o };
/* Giá trị thô đang gõ trên dòng nhập (giữ lại khi vẽ lại bảng). */
const raw = () => { const o = {}; for (const c of vis()) { const el = $('e-' + c.k); if (el && !c.calc) o[c.k] = el.value } return o };
const rawOf = (k, p = 'e') => ($(p + '-' + k)?.value ?? '').trim();
function read(p = 'e') {
  const r = k => rawOf(k, p);
  return {
    ma: r('ma'), ten: r('ten'), loai: r('loai'), ncc: r('ncc'),
    tong: vangDirect() ? (v => v == null ? null : v + (altT('da') ? 0 : parseW(r('da')) || 0))(parseW(r('vang'))) : altT('tong') ? 0 : parseW(r('tong')), da: altT('da') ? 0 : parseW(r('da')),
    cong: congTxt() ? 0 : moneyIn(r('cong')), sl: Math.max(1, parseInt(r('sl')) || 1),
  };
}
/* Kiểm tra trọng lượng trên dòng vàng (p='e') hoặc hàng đang sửa (p='r'), tô đỏ ô sai, ghi gợi ý. */
/* Dòng có gõ gì chưa (bỏ qua mã tự sinh, số tem, ô tự tính). */
/* con trỏ về ô đầu tiên gõ được của dòng nhập (ô Tên nếu có) */
const focusEntry = () => ($('e-ten') || document.querySelector('#th .ein:not([readonly]):not(#e-ma)') || $('e-ma'))?.focus();
const filled = p => vis().some(c => !c.calc && c.k !== 'ma' && c.k !== 'sl' && rawOf(c.k, p));
const needT = p => !!$(p + '-tong') && !!colOf('tong')?.req;
function check(p) {
  const ok = check0(p), miss = vis().filter(c => c.req && !c.calc && c.k !== 'ma' && c.k !== 'tong' && $(p + '-' + c.k) && !rawOf(c.k, p));
  for (const c of vis()) $(p + '-' + c.k)?.classList.toggle('need', !!c.req && !c.calc && c.k !== 'ma' && !rawOf(c.k, p));
  if (ok && miss.length) { $('hint').className = 'hint bad'; $('hint').textContent = 'Chưa nhập ' + miss.map(c => labelOf(c.k)).join(', '); return false }
  return ok;
}
function check0(p) {
  if (!needT(p)) { /* mẫu không in TL tổng: chỉ cần đã gõ gì đó */
    const o = read(p), badD = o.da === null || (vangDirect() && o.tong === null), ok = !badD && filled(p);
    $(p + '-da')?.classList.toggle('err', badD); $('hint').className = 'hint' + (badD ? ' bad' : '');
    $('hint').textContent = badD ? 'Không hiểu trọng lượng — gõ vd 1.235 hoặc 1c2p3,5' : p === 'r' ? 'Đang sửa ' + (o.ma || '') : ok ? 'Đang nhập món mới' : 'Đang nhập món mới: gõ thông tin vào dòng vàng.';
    return ok;
  }
  const o = read(p), tt = altT('tong'), t = o.tong, d = o.da, badT = t === null, badD = d === null, over = !tt && !badT && !badD && d > t;
  if ($(p + '-vang') && !altT('vang') && !vangDirect()) $(p + '-vang').value = !tt && t && !badD && !over ? fmtW(Math.max(0, t - (d || 0)), gfmt('vang')) : '';
  if (tt) { /* TL tổng gõ tự do: chỉ cần có chữ */
    const has = !!rawOf('tong', p); $('hint').className = 'hint' + (badD ? ' bad' : '');
    $('hint').textContent = badD ? 'Không hiểu TL đá — gõ vd 0.085 hoặc 8l' : has ? (p === 'r' ? 'Đang sửa ' + (o.ma || '') : 'Đang nhập món mới') : (p === 'r' ? 'Đang sửa: cần có TL tổng.' : 'Đang nhập món mới: gõ tên và TL tổng.');
    $(p + '-da')?.classList.toggle('err', badD); return !badD && has;
  }
  $(p + '-tong')?.classList.toggle('err', badT);
  $(p + '-da')?.classList.toggle('err', badD || over);
  const bad = badT || badD || over;
  $('hint').className = 'hint' + (bad ? ' bad' : '');
  $('hint').textContent = badT ? 'Không hiểu TL tổng — gõ vd 1.235 hoặc 1c2p3,5' : badD ? 'Không hiểu TL đá — gõ vd 0.085 hoặc 8l' : over ? 'TL đá lớn hơn TL tổng — kiểm tra lại.'
    : !t ? (p === 'r' ? 'Đang sửa: cần có TL tổng.' : 'Đang nhập món mới: gõ tên và TL tổng.') : (p === 'r' ? 'Đang sửa ' + (o.ma || '') + ': ' : '') + 'TL tổng ' + fmtW(t, gfmt('tong')) + (d ? ' · đá ' + fmtW(d, gfmt('da')) : '') + ' → vàng ' + fmtW(Math.max(0, t - d), gfmt('vang'));
  return !bad && t > 0;
}
function upd() { const ok = check('e'); drawPv(); return ok }
function entryData(p = 'e') { const o = read(p), extra = {}; for (const c of cols) if (inExtra(c) && $(p + '-' + c.k)) extra[c.k] = rawOf(c.k, p); return { extra, sl: o.sl, ...entryBase(o) } }
function entryBase(o) { return { ma: o.ma || '', ten: o.ten || 'Tên món', loai: o.loai || '—', tong: o.tong || 0, da: o.da || 0, cong: o.cong || 0, ncc: o.ncc || '' } }
function drawPv() {
  const id = hov ?? pv, it = id != null && byId(id);
  if (it && it.id === editing && $('rsave')) {
    $('pvl').textContent = 'Đang xem: ' + it.ma + ' (đang sửa)'; $('pvl').className = 'pvl row';
    $('stage').innerHTML = tagSVG(entryData('r'), tpl(), { id: 'm' }); for (const b of ['pvprint', 'pvedit', 'pvback']) $(b).classList.add('hide');
  } else if (!it) {
    $('pvl').textContent = 'Đang xem: món đang nhập'; $('pvl').className = 'pvl';
    $('stage').innerHTML = tagSVG(entryData(), tpl(), { id: 'm' }); for (const b of ['pvprint', 'pvedit', 'pvback']) $(b).classList.add('hide');
  } else {
    $('pvl').textContent = 'Đang xem: ' + it.ma + (isP(it) ? ' · đã in' : ' · chưa in'); $('pvl').className = 'pvl row';
    $('stage').innerHTML = tagSVG({ ...it, ten: it.ten || 'Tên món', loai: it.loai || '—' }, tpl(), { id: 'm' });
    for (const b of ['pvprint', 'pvedit', 'pvback']) $(b).classList.remove('hide'); $('pvprint').textContent = isP(it) ? 'In lại tem này' : 'In tem này';
  }
  document.querySelectorAll('#tb tr.pv').forEach(x => x.classList.remove('pv'));
  if (pv != null) document.querySelector(`#tb tr[data-id="${pv}"]`)?.classList.add('pv');
}
function lists() {
  /* gợi ý cho mọi cột chữ, lấy từ các món đã nhập */
  const u = k => [...new Set(items.map(i => isExtra(k) ? i.extra?.[k] : i[k]).filter(Boolean).map(String))].slice(0, 300);
  $('dls').innerHTML = cols.filter(isTextCol).map(c => `<datalist id="dl-${c.k}">${u(c.k).map(v => `<option value="${esc(v)}">`).join('')}</datalist>`).join('');
}
function rowsF() {
  const q = $('q').value.trim().toLowerCase();
  return items.filter(i => (filter === 'all' || (filter === 'yes') === isP(i)) && (!q || [i.ma, ...cols.map(c => show(i, c))].join(' ').toLowerCase().includes(q)));
}
const MODE0 = 'Dòng vàng là dòng nhập món mới';
/* Một hàng trong bảng; hàng đang sửa thì thành các ô nhập ngay tại chỗ. */
function rowHtml(i, v) {
  if (i.id === editing) return `<tr data-id="${i.id}" class="edit"><td class="lead">Sửa</td>
   ${v.map(c => `<td><input class="ein${isNum(c) ? ' n' : ''}" id="r-${c.k}" data-k="${c.k}"${c.calc ? ' readonly tabindex="-1"' : ''}${c.wt || c.money || c.n ? ' inputmode="decimal"' : ''}${c.dl ? ` list="${c.dl}"` : ''} aria-label="${esc(c.l)}" autocomplete="off" value="${esc(editVals?.[c.k] ?? '')}"></td>`).join('')}
   <td><div class="racts"><button class="btn pri" id="rsave" type="button" title="Enter">Lưu</button><button class="btn" id="rcancel" type="button" title="Esc">Huỷ</button></div></td></tr>`;
  return `<tr data-id="${i.id}" class="${sel.has(i.id) ? 'sel' : ''}${i.id === lastNew ? ' new' : ''}">
   <td><input type="checkbox" ${sel.has(i.id) ? 'checked' : ''} aria-label="Chọn ${esc(i.ma)}"></td>
   ${v.map(c => `<td class="${isNum(c) ? 'n' : ''}${c.k === 'loai' ? ' k' : ''}">${c.calc ? '<b>' + esc(show(i, c)) + '</b>' : esc(show(i, c))}</td>`).join('')}
   <td><span class="tag${isP(i) ? ' ok' : ''}">${isP(i) ? 'Đã in' : 'Chưa in'}</span></td></tr>`;
}
function render() {
  /* giữ chữ đang gõ và con trỏ của hàng đang sửa khi vẽ lại */
  const ae = document.activeElement, fk = ae?.id?.startsWith('r-') ? ae.id : null, caret = fk ? ae.selectionStart : null;
  if (editing && $('rsave')) editVals = { ...editVals, ...rawR() };
  const v = vis(), all = rowsF(), ps = +S.ui.pageSize || 100, pages = Math.max(1, Math.ceil(all.length / ps));
  page = Math.min(Math.max(1, page), pages);
  const rows = all.slice((page - 1) * ps, page * ps);
  $('pginfo').textContent = all.length ? `Trang ${page}/${pages} · ${(page - 1) * ps + 1}–${(page - 1) * ps + rows.length} / ${all.length} món` : 'Không có món';
  $('pgprev').disabled = page <= 1; $('pgnext').disabled = page >= pages; $('pgsize').value = String(ps);
  for (const b of $('seg').children) b.classList.toggle('on', b.dataset.v === filter);
  const np = items.filter(i => !isP(i)).length;
  $('c-all').textContent = items.length; $('c-no').textContent = np; $('c-yes').textContent = items.length - np;
  $('tb').innerHTML = rows.length ? rows.map(i => rowHtml(i, v)).join('')
    : `<tr><td colspan="${v.length + 2}" class="empty">${items.length ? 'Không có món nào khớp bộ lọc.' : 'Chưa có món nào. Gõ món đầu tiên vào dòng vàng phía trên.'}</td></tr>`;
  for (const id of [...sel]) if (!byId(id)) sel.delete(id);
  if (editing && $('rsave')) { wireEdit(); if (fk && $(fk)) { $(fk).focus(); try { $(fk).setSelectionRange(caret, caret) } catch { } } }
  foot(rows, np);
  if (pv != null && !byId(pv)) pv = null;
  drawPv();
}
/* Ô "chọn tất cả" + thanh dưới (không vẽ lại bảng, để bấm đúp vẫn ăn). */
function foot(rows, np) {
  rows ??= [...$('tb').querySelectorAll('tr[data-id]')].map(tr => byId(+tr.dataset.id)).filter(Boolean);
  np ??= items.filter(i => !isP(i)).length;
  const a = $('all'); if (a) a.checked = rows.length > 0 && rows.every(i => sel.has(i.id));
  const n = sel.size;
  $('selinfo').textContent = n ? 'Đã chọn ' + n + ' món' : 'Chưa chọn món nào'; $('mark').disabled = $('del').disabled = !n;
  disarmDel();
  $('print').textContent = n ? 'In ' + n + ' món đã chọn' : 'In tất cả chưa in (' + np + ')'; $('print').disabled = busy || (!n && !np);
}

/* kéo đổi độ rộng cột */
let drag = null;
$('th').addEventListener('pointerdown', e => {
  const h = e.target.closest('.rz'); if (!h) return; e.preventDefault(); const c = cols.find(x => x.k === h.dataset.k);
  drag = { c, x: e.clientX, w: c.w, h, col: $('cg').querySelector(`col[data-k="${c.k}"]`) }; h.classList.add('on'); h.setPointerCapture(e.pointerId);
});
$('th').addEventListener('pointermove', e => { if (!drag) return; drag.c.w = Math.max(60, Math.min(600, drag.w + e.clientX - drag.x)); applyWidths() });
const endDrag = () => { if (!drag) return; drag.h.classList.remove('on'); drag = null; saveCols() };
$('th').addEventListener('pointerup', endDrag); $('th').addEventListener('pointercancel', endDrag);
$('th').addEventListener('dblclick', e => { const h = e.target.closest('.rz'); if (!h) return; const c = cols.find(x => x.k === h.dataset.k); c.w = DEFW[c.k] || 120; buildHead(raw()); render(); saveCols() });

/* bảng: chọn, xem tem, sửa */
$('tb').onclick = e => {
  const tr = e.target.closest('tr[data-id]'); if (!tr || tr.classList.contains('edit')) return; const id = +tr.dataset.id;
  if (e.target.matches('input[type=checkbox]')) {
    sel.has(id) ? sel.delete(id) : sel.add(id);
    tr.classList.toggle('sel', sel.has(id)); foot(); return;
  }
  if (e.detail >= 2) { editItem(id); return }
  pv = id; drawPv();
};
let hovT;
const setHov = (id, ms) => { clearTimeout(hovT); hovT = setTimeout(() => { if (id !== hov) { hov = id; drawPv() } }, ms) };
$('tb').addEventListener('mouseover', e => { const v = e.target.closest('tr[data-id]')?.dataset.id; setHov(v ? +v : null, 120) });
$('tb').addEventListener('mouseleave', () => setHov(null, 200));
/* Sửa ngay trên hàng (bấm đúp hàng hoặc nút "Sửa món này"). Dòng vàng vẫn để nhập món mới. */
const rawR = () => { const o = {}; for (const c of vis()) { const el = $('r-' + c.k); if (el && !c.calc) o[c.k] = el.value } return o };
function editItem(id) {
  const it = byId(id); if (!it) return;
  editing = it.id; pv = id; hov = null; clearTimeout(hovT);
  editVals = { ma: it.ma, ten: it.ten, loai: it.loai, ncc: it.ncc, sl: it.sl, tong: altT('tong') ? it.extra?.tong ?? '' : wIn(it.tong), da: altT('da') ? it.extra?.da ?? '' : wIn(it.da), vang: altT('vang') ? it.extra?.vang ?? '' : vangDirect() ? wIn(Math.max(0, it.tong - it.da)) : undefined, cong: congTxt() ? (it.extra?.cong ?? '') : money(it.cong) };
  for (const c of cols) if (isExtra(c.k)) editVals[c.k] = it.extra?.[c.k] ?? '';
  $('mode').innerHTML = 'Đang sửa <b>' + esc(it.ma) + '</b> ngay trên hàng · Enter lưu · Esc huỷ · dòng vàng vẫn nhập món mới được';
  render();
  const el = $('r-ten') || $('r-tong'); if (el) { el.focus(); el.select() }
}
function wireEdit() {
  for (const c of vis()) {
    if (c.calc) continue;
    const el = $('r-' + c.k);
    el.addEventListener('input', () => { check('r'); drawPv() });
    el.addEventListener('focus', () => { check('r') });
    el.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); saveEdit(e.ctrlKey || e.metaKey) }
      if (e.key === 'Escape') { e.preventDefault(); cancelEdit() }
    });
  }
  $('rsave').onclick = () => saveEdit(false);
  $('rcancel').onclick = cancelEdit;
  check('r');
}
function cancelEdit() {
  editing = editVals = null; $('mode').textContent = MODE0; render(); upd();
  focusEntry();
}
async function saveEdit(andPrint) {
  if (busy || !editing) return;
  if (!check('r')) { toast($('hint').textContent.startsWith('Chưa nhập') ? $('hint').textContent : !needT('r') ? 'Chưa có thông tin gì để lưu' : read('r').tong ? 'Chưa lưu được — kiểm tra trọng lượng' : 'Chưa nhập TL tổng'); $('r-tong')?.focus(); return }
  const o = read('r'), it0 = byId(editing), extra = { ...(it0?.extra || {}) }, has = k => !!$('r-' + k);
  for (const c of cols) if (inExtra(c) && has(c.k)) extra[c.k] = rawOf(c.k, 'r');
  /* ô nào đang ẩn (mẫu tem không in) thì giữ nguyên giá trị cũ của món */
  const input = { id: editing, ma: has('ma') ? o.ma : it0.ma, ten: has('ten') ? o.ten : it0.ten, loai: has('loai') ? o.loai : it0.loai, tong: vangDirect() ? wIn(o.tong) : altT('tong') || !has('tong') ? wIn(it0.tong) : rawOf('tong', 'r'), da: !altT('da') && has('da') ? rawOf('da', 'r') : wIn(it0.da), cong: has('cong') && !altT('cong') ? o.cong : it0.cong, ncc: has('ncc') ? o.ncc : it0.ncc, sl: has('sl') ? o.sl : it0.sl, extra };
  busy = true;
  let res;
  try { res = await call('item_save', { input }) } catch (e) { busy = false; toast(e); return }
  busy = false;
  const it = res.item;
  items = items.map(x => x.id === it.id ? it : x);
  S.shop.next = res.next; lastNew = it.id; editing = editVals = null;
  $('mode').textContent = MODE0; lists(); render(); upd();
  focusEntry();
  if (andPrint) await printIds([it.id], 'Đã cập nhật ' + it.ma + ' và ');
  else toast('Đã cập nhật ' + it.ma);
}
$('pvprint').onclick = () => { if (pv != null) printIds([pv]) };
/* nút Xem to: phóng to dải xem trước tem (nhớ lựa chọn) */
/* bấm vào tem (hoặc nút góc) → xem to trong khung nổi; bấm bất kỳ đâu hoặc Esc để đóng */
function openZoom() { $('zstage').innerHTML = $('stage').innerHTML.replaceAll('cLm', 'cLz').replaceAll('cRm', 'cRz'); $('zdlg').showModal() }
$('pvzoom').onclick = openZoom; $('stage').onclick = openZoom;
$('zdlg').onclick = () => $('zdlg').close();
$('pvedit').onclick = () => { const id = hov ?? pv; if (id != null) editItem(id) };
$('pvback').onclick = () => { pv = hov = null; drawPv(); focusEntry() };
const toTop = () => { $('scroll').scrollTop = 0 };
$('seg').onclick = e => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.v; page = 1; toTop(); render() };
$('q').oninput = () => { page = 1; toTop(); render() };
$('pgprev').onclick = () => { page--; toTop(); render() };
$('pgnext').onclick = () => { page++; toTop(); render() };
$('pgsize').onchange = e => { S.ui.pageSize = +e.target.value; persist('ui'); page = 1; toTop(); render() };

/* tuỳ chỉnh cột: chọn thêm cột hiện trong bảng */
$('clist').onchange = e => { const i = e.target.dataset.i; if (i == null) return; const keep = raw(); cols[i].pin = e.target.checked ? 1 : 0; buildHead(keep); render(); saveCols() };

/* lưu dòng nhập */
async function save(andPrint) {
  if (busy) return;
  if (!upd()) { toast($('hint').textContent.startsWith('Chưa nhập') ? $('hint').textContent : !needT('e') ? 'Gõ thông tin món vào dòng vàng trước' : read().tong ? 'Chưa lưu được — kiểm tra trọng lượng' : 'Chưa nhập TL tổng'); ($('e-tong') || document.querySelector('#th .ein:not([readonly])'))?.focus(); return }
  const o = read(), extra = {};
  for (const c of cols) if (inExtra(c) && $('e-' + c.k)) extra[c.k] = rawOf(c.k);
  const input = { id: null, ma: o.ma, ten: o.ten, loai: o.loai, tong: vangDirect() ? wIn(o.tong) : altT('tong') ? '' : rawOf('tong'), da: altT('da') ? '' : rawOf('da'), cong: o.cong, ncc: o.ncc, sl: o.sl, extra };
  busy = true;
  let res;
  try { res = await call('item_save', { input }) } catch (e) { busy = false; toast(e); return }
  busy = false;
  const it = res.item;
  items.unshift(it); page = 1; toTop();
  S.shop.next = res.next; lastNew = it.id; lists();
  /* giữ lại các thành phần có đánh dấu "Giữ cho món sau" (mặc định: loại vàng, NCC, tiền công) */
  buildHead(kept(raw()));
  render(); focusEntry();
  if (andPrint) await printIds([it.id], 'Đã lưu ' + it.ma + ' và ');
  else toast('Đã lưu ' + it.ma + ' vào danh sách chưa in');
}
function ekey(e) {
  if (e.key === 'Enter') { e.preventDefault(); save(e.ctrlKey || e.metaKey) }
  if (e.key === 'Escape') {
    buildHead(kept(raw())); focusEntry();
  }
}

/* in */
async function printIds(ids, prefix = '') {
  if (busy || !ids.length) return;
  busy = true; $('print').disabled = true;
  try {
    const r = await call('print_items', { ids });
    for (const id of r.items) { const it = byId(id); if (it) it.printed_at = r.printed_at }
    for (const id of r.items) sel.delete(id);
    toast(prefix + (prefix ? 'gửi ' : 'Đã gửi ') + r.labels + ' tem (' + r.items.length + ' món) tới ' + r.printer);
  } catch (e) { toast((prefix ? prefix.replace(/ và $/, '') + ', nhưng chưa in được: ' : 'Chưa in được: ') + e) }
  busy = false; render();
}
$('print').onclick = () => {
  const list = sel.size ? items.filter(i => sel.has(i.id)) : items.filter(i => !isP(i));
  printIds(list.map(i => i.id));
};
$('mark').onclick = async () => {
  const ids = [...sel];
  try { const t = await call('items_mark', { ids }); ids.forEach(id => { const it = byId(id); if (it) it.printed_at = t }); toast('Đã đánh dấu ' + ids.length + ' món là đã in'); sel.clear(); render() }
  catch (e) { toast(e) }
};
/* xoá: bấm 2 lần */
let delArm = null;
function disarmDel() { if (!delArm) return; clearTimeout(delArm); delArm = null; $('del').textContent = 'Xoá'; $('del').classList.remove('armed') }
$('del').onclick = async () => {
  if (!delArm) {
    $('del').textContent = 'Bấm lần nữa để xoá ' + sel.size + ' món'; $('del').classList.add('armed');
    delArm = setTimeout(disarmDel, 4000); return;
  }
  disarmDel();
  const ids = [...sel];
  try {
    const n = await call('items_delete', { ids });
    items = items.filter(i => !sel.has(i.id)); if (ids.includes(editing)) { editing = editVals = null; $('mode').textContent = MODE0 }
    sel.clear(); lists(); render(); toast('Đã xoá ' + n + ' món');
  } catch (e) { toast(e) }
};

/* ---------- màn hình cài đặt ---------- */
let sec = 'shop';
const SAMPLE = () => byId(pv) || items[0] || { ma: codeOf(S.shop.next), ten: 'Nhẫn nữ đính đá CZ', loai: '610', tong: 1300, da: 85, cong: 350000, ncc: 'KH', sl: 1, extra: {} };
function drawSet() {
  const t = tpl(), s = SAMPLE();
  const e = act();
  $('sstage').innerHTML = tagSVG(s, t, { id: 's' });
  $('spvl').textContent = '★ Mẫu mặc định “' + e.name + '” · ' + t.name;
  const lim = lineLimit(t), over = [['trái', e.left], ['phải', e.right]].filter(([, ls]) => unitsOf(ls) > lim).map(x => x[0]);
  $('sdesc').innerHTML = over.length ? '<b style="color:var(--red)">Mặt ' + over.join(' và ') + ' có nhiều dòng quá, chữ in ra sẽ rất nhỏ.</b> Bớt dòng hoặc chuyển bớt sang mặt kia.' : 'Đang dùng dữ liệu của món ' + esc(s.ma) + ' để xem thử.';
  $('bname').textContent = S.shop.name; document.title = (S.shop.name ? S.shop.name + ' – ' : '') + 'GoldTag';
  $('s-codeprev').value = codeOf(S.shop.next);
}
const SHOPKEY = { shop: 'name', sub: 'sub', prefix: 'prefix', next: 'next', digits: 'digits' };
function fillShop() { for (const k in SHOPKEY) $('s-' + k).value = S.shop[SHOPKEY[k]] }
document.querySelectorAll('[data-b]').forEach(el => el.addEventListener('input', () => {
  const k = SHOPKEY[el.dataset.b];
  S.shop[k] = k === 'next' ? Math.max(1, parseInt(el.value) || 1) : k === 'digits' ? +el.value : el.value;
  persist('shop'); drawSet();
  if ($('e-ma')) $('e-ma').value = codeOf(S.shop.next);
  drawPv(); if (sec === 'prn') refreshEzpl();
}));
const segOn = (id, v) => { for (const b of $(id).children) b.classList.toggle('on', b.dataset.v === String(v)) };

/* ----- trình soạn mẫu tem (trong popup): các dòng trên từng mặt ----- */
const WFMTS = [['cpl', '1c 3p 1li', '1c3p'], ['full', '1 chỉ 3 phân 1 ly', 'chỉ phân ly'], ['chi', '1,31 chỉ', 'số chỉ'], ['raw', 'Số thô: 1310 · 522', 'số thô'], ['gon', 'Gọn: 1c310 · 3p87 · 5 chỉ', 'gọn']];
const CFMTS = [['vnd', 'Đầy đủ: 350.000', ''], ['k', 'Theo nghìn: 350', 'nghìn']];
const isW = k => NATIVE[k] === 'wt' ? !altT(k) : !!colOf(k)?.wt;
const fmtList = k => isW(k) ? WFMTS : colOf(k)?.money ? CFMTS : null;
/* cách ghi hợp lệ cho thành phần k (giữ cái cũ nếu còn hợp) */
const fitF = (k, f) => { const fl = fmtList(k); return !fl ? '' : fl.some(x => x[0] === f) ? f : fl[0][0] };
const compName = k => k === 'shop' ? 'Tên tiệm' : k === 'sub' ? 'Dòng phụ của tiệm' : colOf(k) ? labelOf(k, edT()) : '(đã xoá)';
const compOpts = (cur, withShop) => (withShop ? `<option value=""${cur ? '' : ' selected'}>(Chỉ có chữ)</option>` : '')
  + `<optgroup label="Thông tin món">${cols.filter(c => c.k !== 'gio').map(c => `<option value="${c.k}"${c.k === cur ? ' selected' : ''}>${esc(labelOf(c.k, edT()))}</option>`).join('')}</optgroup>`
  + (withShop ? `<optgroup label="Của tiệm">${[['shop', 'Tên tiệm'], ['sub', 'Dòng phụ của tiệm']].map(([k, l]) => `<option value="${k}"${k === cur ? ' selected' : ''}>${l}</option>`).join('')}</optgroup>` : '');
function chipLabel(g) {
  const fl = fmtList(g.k), fs = fl && (fl.find(x => x[0] === g.f) || fl[0])[2];
  const pre = g.pre ? `<span class="pre">${esc(g.pre)}</span>` : '', kv = g.k ? `<span class="kv">${esc(compName(g.k))}${fs ? ' <i>' + fs + '</i>' : ''}</span>` : '';
  const post = g.post ? `<span class="pre">${esc(g.post)}</span>` : '';
  return pre + kv + post || '<span class="pre">(trống – bấm để chọn)</span>';
}
/* draft = bản nháp của mẫu đang sửa trong popup; chỉ ghi vào cài đặt khi bấm "Lưu mẫu". */
let draft = null, dirty = false, selc = null, stashR = null;
edT = () => draft || act();
const sideArr = sd => sd === 'L' ? edT().left : edT().right;
function segEditor(sd, i, j, g) {
  const fl = fmtList(g.k), n = sideArr(sd)[i].segs.length;
  return `<div class="segedit" data-side="${sd}" data-i="${i}">
    <label>Chữ đứng trước<input data-a="pre" value="${esc(g.pre)}" placeholder="vd: TTL: " autocomplete="off" spellcheck="false"></label>
    <label>Thông tin<select data-a="k">${compOpts(g.k, true)}</select></label>
    <label>Chữ đứng sau<input data-a="post" value="${esc(g.post || '')}" placeholder="vd:  chỉ" autocomplete="off" spellcheck="false"></label>
    ${fl ? `<label>Cách ghi<select data-a="f">${fl.map(([v, l]) => `<option value="${v}"${v === (g.f || fl[0][0]) ? ' selected' : ''}>${l}</option>`).join('')}</select></label>` : ''}
    <div class="segbtns"><button class="btn sm" data-a="segl" type="button"${j ? '' : ' disabled'}>← Đổi chỗ</button><button class="btn sm" data-a="segr" type="button"${j < n - 1 ? '' : ' disabled'}>Đổi chỗ →</button><button class="btn sm" data-a="segdel" type="button">Xoá ô này</button><button class="btn sm pri" data-a="segdone" type="button">Xong</button></div>
    <small>Cần khoảng trắng giữa 2 thông tin thì gõ dấu cách vào “Chữ đứng trước”. Muốn một dòng chữ cố định (vd “xx vnam”) thì chọn “(Chỉ có chữ)”.</small>
  </div>`;
}
function lnHtml(sd, l, i, n) {
  const on = selc && selc.side === sd && selc.i === i;
  const body = isCode(l)
    ? `<span class="cbadge">${l.code === 'bar' ? '▮▮ Mã vạch' : '▦ Mã QR'}</span><span class="cfrom">theo</span><select class="mini" data-a="src">${compOpts(l.src || 'ma', false)}</select>`
    : l.segs.map((g, j) => `<button class="chip${on && selc.j === j ? ' on' : ''}" data-a="chip" data-j="${j}" type="button">${chipLabel(g)}</button>`).join('') + `<button class="chip add" data-a="addseg" type="button" title="Ghép thêm thông tin vào dòng này">+</button>`;
  const tools = (isCode(l) ? '' : `<button class="tg${l.bold ? ' on' : ''}" data-a="bold" title="Chữ đậm" type="button"><b>Đậm</b></button><button class="tg${l.big ? ' on' : ''}" data-a="big" title="Chữ to hơn các dòng khác" type="button">To</button>`)
    + `<button class="tg" data-a="up"${i ? '' : ' disabled'} title="Đưa dòng lên" type="button">↑</button><button class="tg" data-a="down"${i < n - 1 ? '' : ' disabled'} title="Đưa dòng xuống" type="button">↓</button><button class="tg del" data-a="del" title="Xoá dòng" type="button">✕</button>`;
  return `<div class="ln${on ? ' on' : ''}" data-side="${sd}" data-i="${i}"><span class="no">${i + 1}</span><div class="chips">${body}</div><div class="tools">${tools}</div></div>`
    + (on && !isCode(l) && l.segs[selc.j] ? segEditor(sd, i, selc.j, l.segs[selc.j]) : '');
}
function drawSides() {
  const one = !edT().right.length, lim = lineLimit(tpl());
  segOn('t-sides', one ? '1' : '2');
  const side = (sd, name, ls) => `<div class="side"><div class="sideh"><b>${name}</b><span>${unitsOf(ls)}/${lim} dòng${unitsOf(ls) > lim ? ' · <em>nhiều quá, chữ sẽ rất nhỏ</em>' : ''}</span></div>
    <div class="lns">${ls.map((l, i) => lnHtml(sd, l, i, ls.length)).join('') || '<p class="none">Chưa có dòng nào.</p>'}</div>
    <div class="addl" data-side="${sd}"><button class="btn sm" data-add="text" type="button">+ Dòng chữ</button><button class="btn sm" data-add="bar" type="button">+ Mã vạch</button><button class="btn sm" data-add="qr" type="button">+ Mã QR</button></div></div>`;
  $('sides').innerHTML = side('L', one ? 'Tem 1 mặt' : 'Mặt trái', edT().left) + (one ? '' : side('R', 'Mặt phải', edT().right));
  $('sides').classList.toggle('one', one);
}
const tagChanged = () => { syncTag(); const w = persist('tag'); drawSet(); drawPv(); return w };
/* Sửa trong popup: chỉ đổi bản nháp + vẽ lại xem trước. */
const linesChanged = redraw => { dirty = true; drawDlgPv(); if (redraw) { drawSides(); drawComps() } };
/* nút xoá / huỷ cần bấm 2 lần */
function armed(b, label) {
  if (b.classList.contains('armed')) return true;
  const old = b.innerHTML; b.classList.add('armed'); b.innerHTML = label;
  setTimeout(() => { if (b.isConnected) { b.classList.remove('armed'); b.innerHTML = old } }, 3000);
  return false;
}
$('sides').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.add) {
    const sd = b.closest('[data-side]').dataset.side, arr = sideArr(sd);
    if (b.dataset.add === 'text') { arr.push(tLine([sg('', '')])); selc = { side: sd, i: arr.length - 1, j: 0 } } else { arr.push(cLine(b.dataset.add)); selc = null }
    return linesChanged(true);
  }
  const a = b.dataset.a, box = b.closest('[data-side]'); if (!a || !box) return;
  const sd = box.dataset.side, i = +box.dataset.i, arr = sideArr(sd), l = arr[i]; if (!l) return;
  switch (a) {
    case 'chip': { const j = +b.dataset.j; selc = selc && selc.side === sd && selc.i === i && selc.j === j ? null : { side: sd, i, j }; break }
    case 'addseg': l.segs.push(sg(l.segs.length ? ' ' : '', '')); selc = { side: sd, i, j: l.segs.length - 1 }; break;
    case 'bold': l.bold = !l.bold; break;
    case 'big': l.big = !l.big; break;
    case 'up': [arr[i - 1], arr[i]] = [arr[i], arr[i - 1]]; selc = null; break;
    case 'down': [arr[i + 1], arr[i]] = [arr[i], arr[i + 1]]; selc = null; break;
    case 'del': if (!armed(b, 'Xoá?')) return; arr.splice(i, 1); selc = null; break;
    case 'segl': case 'segr': { const j = selc.j, j2 = a === 'segl' ? j - 1 : j + 1; if (j2 < 0 || j2 >= l.segs.length) return; [l.segs[j], l.segs[j2]] = [l.segs[j2], l.segs[j]]; selc.j = j2; break }
    case 'segdel': l.segs.splice(selc.j, 1); if (!l.segs.length) arr.splice(i, 1); selc = null; break;
    case 'segdone': selc = null; break;
    default: return;
  }
  linesChanged(true);
};
$('sides').oninput = e => {
  const el = e.target, a = el.dataset.a; if ((a !== 'pre' && a !== 'post') || !selc) return;
  const g = sideArr(selc.side)[selc.i]?.segs[selc.j]; if (!g) return; g[a] = el.value;
  const chip = $('sides').querySelector(`.ln[data-side="${selc.side}"][data-i="${selc.i}"] .chip[data-j="${selc.j}"]`); if (chip) chip.innerHTML = chipLabel(g);
  linesChanged(false);
};
$('sides').onchange = e => {
  const el = e.target, a = el.dataset.a, box = el.closest('[data-side]'); if (!box || !a) return;
  const l = sideArr(box.dataset.side)[+box.dataset.i]; if (!l) return;
  if (a === 'src') { l.src = el.value; return linesChanged(false) }
  const g = selc && l.segs[selc.j]; if (!g) return;
  if (a === 'k') { g.k = el.value; g.f = fitF(g.k, g.f); return linesChanged(true) }
  if (a === 'f') { g.f = el.value; return linesChanged(true) }
};
$('t-sides').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  if (b.dataset.v === '1' && edT().right.length) { stashR = edT().right; edT().right = []; selc = null; toast('Tem chỉ in 1 mặt. Bấm “In 2 mặt” để lấy lại mặt phải.') }
  else if (b.dataset.v === '2' && !edT().right.length) edT().right = stashR?.length ? stashR : [tLine([sg('', 'ten')])];
  linesChanged(true);
};

/* ----- kiểu có sẵn khi tạo mẫu mới ----- */
function ensureComp(k, l) { if (!colOf(k)) { cols.push({ k, l, w: 150, on: 1, keep: 0, dl: 'dl-' + k, ...(k === 'xxx' ? { def: 'VIETNAM' } : {}) }); saveCols() } }
const PRESETS = [
  ['trong', 'Mẫu trống (tự soạn từ đầu)', () => ({ L: [tLine([sg('', 'shop')], true)], R: [tLine([sg('', 'ten')])] })],
  ['co_ban', 'Chữ trái · mã vạch phải', () => ({ L: [tLine([sg('', 'shop')], true), tLine([sg('', 'ten')]), tLine([sg('', 'loai')], true, true), tLine([sg('TLV: ', 'vang', 'cpl')], true), tLine([sg('TL: ', 'tong', 'cpl')])], R: [cLine('bar'), tLine([sg('', 'ma')], true)] })],
  ['qr', 'Chữ trái · mã QR phải', () => ({ L: [tLine([sg('', 'shop')], true), tLine([sg('', 'ten')]), tLine([sg('', 'loai')], true, true), tLine([sg('TLV: ', 'vang', 'cpl')], true), tLine([sg('TL: ', 'tong', 'cpl')])], R: [cLine('qr'), tLine([sg('', 'ma')], true)] })],
  ['nsx', 'Chữ cả 2 mặt (có NSX, địa chỉ NSX)', () => ({ L: [tLine([sg('', 'shop')], true), tLine([sg('NSX: ', 'xnsx')]), tLine([sg('', 'xdc')]), tLine([sg('', 'loai'), sg('   C: ', 'cong', 'k')], true)], R: [tLine([sg('', 'ten')], true), tLine([sg('TTL: ', 'tong', 'raw'), sg(' h', 'da', 'raw')], true), tLine([sg('TLV: ', 'vang', 'gon')], true), tLine([sg('XX: ', 'xxx')])] }), [['xnsx', 'NSX'], ['xdc', 'Địa chỉ NSX'], ['xxx', 'Xuất xứ']]],
  ['mot', 'Chỉ 1 mặt: chữ + mã vạch', () => ({ L: [tLine([sg('', 'shop')], true), tLine([sg('', 'ten'), sg(' · ', 'loai')]), tLine([sg('TLV: ', 'vang', 'cpl')], true), cLine('bar')], R: [] })],
];
const newId = () => 't' + Date.now().toString(36);
const uniqName = name => { let n = name, i = 2; while (S.tag.tpls.some(t => t.name === n)) n = name + ' ' + i++; return n };
const demoItem = () => { const s = SAMPLE(); return { ...s, extra: { xnsx: 'DN Kim Thành', xdc: '12 Lê Lợi Q1', ...(s.extra || {}) } } };

/* ----- trang Mẫu tem: danh sách mẫu ----- */
function drawTpls() {
  const s = demoItem(), t = tpl(), many = S.tag.tpls.length > 1;
  $('tpls').innerHTML = S.tag.tpls.map(tp => { const def = tp.id === S.tag.active; return `<div class="tcard${def ? ' def' : ''}" data-t="${tp.id}">
    <button class="tthumb" data-a="edit" type="button" title="Sửa mẫu này">${tagSVG(s, t, { id: 'u' + tp.id, lines: { L: tp.left, R: tp.right } })}</button>
    <div class="tname">${def ? '<em class="defb">★ Mặc định</em>' : ''}<b>${esc(tp.name)}</b></div>
    <div class="tacts">${def ? '' : '<button class="btn sm" data-a="def" type="button">★ Đặt mặc định</button>'}<button class="btn sm" data-a="edit" type="button">Sửa</button><button class="btn sm" data-a="dup" type="button">Nhân bản</button>${many ? '<button class="btn sm" data-a="del" type="button">Xoá</button>' : ''}</div></div>` }).join('')
    + `<button class="tcard add" data-a="new" type="button"><span>+</span>Tạo mẫu mới</button>`;
}
$('tpls').onclick = e => {
  const b = e.target.closest('[data-a]'); if (!b) return;
  if (b.dataset.a === 'new') return openDlg(null);
  const tp = S.tag.tpls.find(t => t.id === b.closest('[data-t]')?.dataset.t); if (!tp) return;
  switch (b.dataset.a) {
    case 'edit': return openDlg(tp);
    case 'def': S.tag.active = tp.id; tagChanged(); drawTpls(); toast('Mẫu mặc định: “' + tp.name + '”. In và nhập sẽ dùng mẫu này cho tới khi bạn đổi.'); break;
    case 'dup': S.tag.tpls.push({ ...structuredClone(tp), id: newId(), name: uniqName(tp.name + ' (bản sao)') }); tagChanged(); drawTpls(); toast('Đã nhân bản mẫu “' + tp.name + '”'); break;
    case 'del': {
      if (!armed(b, 'Bấm lần nữa')) return;
      S.tag.tpls = S.tag.tpls.filter(t => t.id !== tp.id); const wasDef = tp.id === S.tag.active; if (wasDef) S.tag.active = S.tag.tpls[0].id;
      tagChanged(); drawTpls(); toast('Đã xoá mẫu “' + tp.name + '”.' + (wasDef ? ' Mẫu mặc định giờ là “' + act().name + '”.' : ''));
    }
  }
};

/* ----- popup sửa / tạo mẫu ----- */
function drawDlgPv() {
  if (!draft) return;
  const t = tpl(), lim = lineLimit(t), over = [['trái', draft.left], ['phải', draft.right]].filter(([, ls]) => unitsOf(ls) > lim).map(x => x[0]);
  $('td-stage').innerHTML = tagSVG(demoItem(), t, { id: 'd', lines: { L: draft.left, R: draft.right } });
  $('td-warn').innerHTML = over.length ? '<b>Mặt ' + over.join(' và ') + ' có nhiều dòng quá, chữ in ra sẽ rất nhỏ.</b>' : 'Xem trước với dữ liệu mẫu · cuộn ' + esc(t.name);
}
function showEdit() {
  $('td-pick').hidden = true; $('td-edit').hidden = false; $('td-save').disabled = false; $('t-name').hidden = false;
  $('t-name').value = draft.name; selc = null; stashR = null;
  const isDef = draft.id === S.tag.active; $('td-def').checked = isDef; $('td-def').disabled = isDef;
  drawDlgPv(); drawSides(); drawComps();
}
function openDlg(tp) {
  dirty = false; $('td-msg').textContent = '';
  if (tp) { draft = { ...structuredClone(tp), labels: structuredClone(tp.labels || {}) }; $('td-title').textContent = 'Sửa mẫu'; showEdit() }
  else {
    draft = null; $('td-title').textContent = 'Tạo mẫu mới'; $('td-pick').hidden = false; $('td-edit').hidden = true; $('td-save').disabled = true; $('t-name').hidden = true;
    $('td-def').checked = false; $('td-def').disabled = true;
    const s = demoItem(), t = tpl();
    $('presets').innerHTML = PRESETS.map(([id, name, mk]) => `<button class="lay" data-p="${id}" type="button">${tagSVG(s, t, { id: 'p' + id, lines: mk() })}<span>${name}</span></button>`).join('');
  }
  $('tdlg').showModal();
}
$('presets').onclick = e => {
  const b = e.target.closest('.lay'); if (!b) return;
  const p = PRESETS.find(x => x[0] === b.dataset.p); if (!p) return;
  for (const [k, l] of p[3] || []) ensureComp(k, l);
  const m = p[2]();
  for (const l of [...m.L, ...m.R]) for (const g of l.segs) if (g.k) g.f = fitF(g.k, g.f);
  draft = { id: newId(), name: uniqName(p[0] === 'trong' ? 'Mẫu mới' : p[1]), left: m.L, right: m.R, labels: {}, isNew: true };
  dirty = true; showEdit(); $('t-name').focus(); $('t-name').select();
};
$('t-name').oninput = e => { if (draft && e.target.value.trim()) { draft.name = e.target.value.trim(); dirty = true } };
function closeDlg() { draft = null; dirty = false; selc = null; $('tdlg').close(); drawTpls() }
$('td-save').onclick = () => {
  if (!draft) return;
  if (!$('t-name').value.trim()) { $('t-name').focus(); toast('Đặt tên cho mẫu trước khi lưu'); return }
  const { isNew, ...tp } = draft; tp.name = $('t-name').value.trim();
  if (isNew) S.tag.tpls.push(tp); else { const i = S.tag.tpls.findIndex(t => t.id === tp.id); if (i < 0) S.tag.tpls.push(tp); else S.tag.tpls[i] = tp }
  if ($('td-def').checked) S.tag.active = tp.id;
  closeDlg(); tagChanged();
  toast('Đã lưu mẫu “' + tp.name + '”' + (tp.id === S.tag.active ? ' — đang là mẫu mặc định.' : '.'));
};
/* Huỷ / Esc: có sửa thì phải bấm 2 lần cho khỏi mất công */
$('td-cancel').onclick = () => { if (dirty && !armed($('td-cancel'), 'Bấm lần nữa để bỏ thay đổi')) return; closeDlg() };
$('td-x').onclick = () => $('td-cancel').click();
$('tdlg').addEventListener('cancel', e => { e.preventDefault(); $('td-cancel').click() });

/* ----- thành phần (trong popup) ----- */
const TYPES = [['text', 'Chữ (gõ tự do)'], ['wt', 'Trọng lượng'], ['money', 'Tiền'], ['n', 'Số']];
/* Kiểu dữ liệu: mọi thành phần dùng chung 1 danh sách. Vài thành phần hệ thống cần kiểu cố định thì khoá lại, ghi lý do. */
const LOCK = { ma: ['text', 'Mã tự sinh'], gio: ['text', 'Tự ghi giờ nhập'] };
const curType = c => LOCK[c.k]?.[0] || c.t || NATIVE[c.k] || (c.wt ? 'wt' : c.money ? 'money' : c.n ? 'n' : 'text');
const typeSel = c => `<select class="mini" data-a="ty" aria-label="Kiểu dữ liệu"${LOCK[c.k] ? ` disabled title="${LOCK[c.k][1]} nên kiểu cố định"` : ''}>${TYPES.map(([v, l]) => `<option value="${v}"${curType(c) === v ? ' selected' : ''}>${l}</option>`).join('')}</select>`;
const typeName = c => c.k === 'ma' ? 'Tự sinh' : c.k === 'gio' ? 'Tự ghi giờ' : c.calc ? 'Tự tính' : c.wt ? 'Trọng lượng' : c.money ? 'Tiền' : c.n ? 'Số' : 'Chữ';
function addComp(n) { const k = 'x' + Date.now().toString(36); cols.push({ k, l: n, w: 120, on: 1, keep: 0, dl: 'dl-' + k }); saveCols(); return k }
function drawComps() {
  const u = usedKeys(edT()), tp = edT();
  $('comps').innerHTML = cols.map(c => `<div class="comp" data-k="${c.k}">
    <input data-a="l" value="${esc(labelOf(c.k, tp))}" aria-label="Tên thành phần" autocomplete="off">
    ${typeSel(c)}
    ${isW(c.k) ? `<select class="mini" data-a="gf" title="Cách ghi trong bảng nhập">${WFMTS.map(([v, l]) => `<option value="${v}"${gfmt(c.k, tp) === v ? ' selected' : ''}>Bảng: ${l}</option>`).join('')}</select>` : '<span></span>'}
    ${c.calc || LOCK[c.k] ? '<span></span>' : `<input data-a="def" value="${esc(c.def || '')}" placeholder="Mặc định" title="Khi nhập món mới, ô này tự điền sẵn giá trị này (sửa được)" autocomplete="off">`}
    <span class="cuse${u.has(c.k) ? ' on' : ''}">${u.has(c.k) ? 'Có in trên mẫu' : 'Không in'}</span>
    ${c.calc || c.k === 'ma' || !u.has(c.k) ? '<span></span>' : `<label class="chk" title="Tích thì phải gõ ô này mới lưu được món"><input type="checkbox" data-a="req"${c.req ? ' checked' : ''}> Bắt buộc</label>`}
    ${c.calc || c.k === 'ma' ? '<span></span>' : `<label class="chk"><input type="checkbox" data-a="keep"${c.keep ? ' checked' : ''}> Giữ cho món sau</label>`}
    ${isExtra(c.k) ? '<button class="btn sm" data-a="del" type="button">Xoá</button>' : '<span></span>'}</div>`).join('');
}
$('comps').oninput = e => {
  const el = e.target, c = colOf(el.closest('.comp')?.dataset.k); if (!c || el.dataset.a !== 'l' || !el.value.trim()) return;
  (edT().labels ??= {})[c.k] = el.value.trim(); dirty = true; drawSides();
};
$('comps').onchange = e => {
  const el = e.target, c = colOf(el.closest('.comp')?.dataset.k); if (!c) return;
  if (el.dataset.a === 'l' && !el.value.trim()) { delete edT().labels?.[c.k]; el.value = labelOf(c.k, edT()); drawSides() }
  if (el.dataset.a === 'req') { c.req = el.checked ? 1 : 0; saveCols() }
  if (el.dataset.a === 'gf') { (edT().fmts ??= {})[c.k] = el.value; dirty = true }
  if (el.dataset.a === 'ty') {
    Object.assign(c, typeFlags(el.value)); if (NATIVE[c.k]) { const nat = c.t === NATIVE[c.k]; c.ph = nat ? (DEFCOLS.find(d => d.k === c.k)?.ph ?? '') : ''; if (c.k === 'vang') c.calc = nat ? 1 : 0 } c.dl = isTextCol(c) ? 'dl-' + c.k : undefined; saveCols();
    /* đổi loại → sửa lại cách ghi của ô đó trên mọi mẫu */
    for (const l of [...S.tag.tpls, ...(draft ? [draft] : [])].flatMap(t => [...t.left, ...t.right])) for (const g of l.segs || []) if (g.k === c.k) g.f = fitF(c.k, g.f);
    tagChanged(); linesChanged(true);
  }
  if (el.dataset.a === 'keep') { c.keep = el.checked ? 1 : 0; saveCols() }
  if (el.dataset.a === 'def') { c.def = el.value.trim(); saveCols(); toast(c.def ? 'Món mới sẽ tự điền “' + c.def + '” ở ô ' + labelOf(c.k) : 'Đã bỏ giá trị mặc định của ô ' + labelOf(c.k)) }
};
$('comps').onclick = e => {
  const b = e.target.closest('button[data-a="del"]'); if (!b) return; const k = b.closest('.comp').dataset.k, c = colOf(k);
  if (!armed(b, 'Bấm lần nữa')) return;
  cols = cols.filter(x => x.k !== k); saveCols();
  /* thành phần là chung cho mọi mẫu → bỏ khỏi tất cả các mẫu */
  for (const arr of [...S.tag.tpls, ...(draft ? [draft] : [])].flatMap(t => [t.left, t.right])) {
    for (const l of arr) { l.segs = (l.segs || []).filter(g => g.k !== k); if (l.src === k) l.src = 'ma' }
    for (let i = arr.length - 1; i >= 0; i--) if (!isCode(arr[i]) && !arr[i].segs.length) arr.splice(i, 1);
  }
  tagChanged(); selc = null; linesChanged(true); toast('Đã xoá thành phần “' + c.l + '” khỏi mọi mẫu. Dữ liệu cũ của các món vẫn còn.');
};
$('c-add').onclick = () => {
  const n = $('c-new').value.trim(); if (!n) { $('c-new').focus(); return }
  if (cols.some(c => labelOf(c.k, edT()).toLowerCase() === n.toLowerCase())) { toast('Đã có thành phần “' + n + '”'); return }
  addComp(n); $('c-new').value = ''; drawComps(); drawSides(); toast('Đã thêm “' + n + '”. Bấm + ở một dòng để đưa nó lên tem.');
};
$('c-new').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('c-add').click() } };

function fillTpl() {
  const c = S.tag;
  $('rolls').innerHTML = [...ROLLS, custRoll()].map(r => `<button class="tpl${r.id === c.roll ? ' on' : ''}" data-id="${r.id}"><b>${esc(r.name)}</b><span>${esc(r.sub)}${S.prn.sensed?.[r.id] ? ' · đã dò' : ''}</span></button>`).join('');
  $('custbox').hidden = c.roll !== 'custom';
  for (const k of ['h', 'l', 'head', 'gap']) if (document.activeElement !== $('cu-' + k)) $('cu-' + k).value = String(c.cust[k]).replace('.', ',');
  segOn('t-size', c.size); $('t-rot').checked = !!c.rot;
  $('t-fold').textContent = dec(S.tag.fold ?? 2.2) + ' mm';
  posInfo(); drawTpls();
}
function posInfo() {
  const c = S.tag, p = [];
  for (const k of ['ox', 'oy']) if (document.activeElement !== $('t-' + k)) $('t-' + k).value = String(c[k]).replace('.', ',');
  if (c.ox) p.push((c.ox > 0 ? 'sang phải ' : 'sang trái ') + dec(Math.abs(c.ox)) + ' mm');
  if (c.oy) p.push((c.oy > 0 ? 'xuống ' : 'lên ') + dec(Math.abs(c.oy)) + ' mm');
  $('posr').innerHTML = p.length ? 'Đã dời chữ <b>' + esc(p.join(', ')) + '</b>' : 'Chữ đang ở vị trí chuẩn';
}
$('rolls').onclick = e => { const b = e.target.closest('.tpl'); if (!b) return; S.tag.roll = b.dataset.id; tagChanged(); fillTpl(); fillPrn(); toast('Đang dùng cuộn “' + tpl().name + '”') };
$('fold').onclick = e => {
  const b = e.target.closest('button'); if (!b) return;
  S.tag.fold = Math.round(clamp((S.tag.fold ?? 2.2) + +b.dataset.d, .3, 8) * 10) / 10;
  $('t-fold').textContent = dec(S.tag.fold) + ' mm'; tagChanged();
};
$('t-size').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.tag.size = +b.dataset.v; segOn('t-size', S.tag.size); tagChanged() };
$('t-rot').onchange = e => { S.tag.rot = e.target.checked; tagChanged() };
$('pad').onclick = e => {
  const b = e.target.closest('button'); if (!b || !b.dataset.d) return; const [dx, dy] = b.dataset.d.split(',').map(Number);
  S.tag.ox = Math.round((S.tag.ox + dx * .2) * 10) / 10; S.tag.oy = Math.round((S.tag.oy + dy * .2) * 10) / 10; posInfo(); tagChanged();
};
$('preset').onclick = () => { S.tag.ox = S.tag.oy = 0; posInfo(); tagChanged() };
/* gõ thẳng số mm cho nhanh (dời nhiều) */
for (const k of ['ox', 'oy']) $('t-' + k).oninput = e => { S.tag[k] = Math.round(clamp(String(e.target.value).replace(',', '.'), -30, 30) * 10) / 10; posInfo(); tagChanged() };
/* kích thước cuộn tự đo */
for (const k of ['h', 'l', 'head', 'gap']) $('cu-' + k).oninput = e => {
  const v = parseFloat(String(e.target.value).replace(',', '.')); if (!isFinite(v)) return;
  S.tag.cust[k] = v; tagChanged(); drawTpls(); fillPrn();
};
$('pframe').onclick = async () => {
  const b = $('pframe'); b.disabled = true;
  await Promise.all(['tag', 'prn', 'shop'].map(k => pend[k] ? persist(k) : null));
  try { const name = await call('print_frame'); toast('Đã in tem căn chỉnh ra ' + name + '. So 2 khung với 2 cánh tem thật.') } catch (e) { toast('Chưa in được: ' + e) }
  b.disabled = false;
};
$('prule').onclick = async () => {
  const b = $('prule'); b.disabled = true;
  await Promise.all(['tag', 'prn', 'shop'].map(k => pend[k] ? persist(k) : null));
  try { const name = await call('print_ruler'); toast('Đã in thước đo ra ' + name + '. Đọc 2 số rồi gõ vào ô bên dưới.') } catch (e) { toast('Chưa in được: ' + e) }
  b.disabled = false;
};
$('r-ok').onclick = () => {
  const num = id => parseFloat(String($(id).value).replace(',', '.'));
  const m = num('r-mid'), e = num('r-end');
  if (!isFinite(m) || !isFinite(e)) return toast('Gõ đủ 2 số đọc trên thước');
  if (e <= m) return toast('Số ở mép phải đầu tem phải lớn hơn số ở khe giữa');
  const wing = e - m, t = tpl();
  if (S.tag.roll !== 'custom') Object.assign(S.tag.cust, { l: t.L, h: t.H, gap: t.gap });
  S.tag.roll = 'custom';
  S.tag.cust.head = Math.round(wing * 2 * 10) / 10;
  S.tag.ox = Math.round((m - wing) * 10) / 10;
  tagChanged(); fillTpl(); fillPrn();
  toast('Đã căn: mỗi cánh ' + dec(wing) + ' mm, dời ngang ' + dec(S.tag.ox) + ' mm. Bấm In khung căn chỉnh để xem lại.');
};
$('ptest').onclick = async () => {
  const b = $('ptest'); b.disabled = true;
  await Promise.all(['tag', 'prn', 'shop'].map(k => pend[k] ? persist(k) : null));
  try { const name = await call('print_test'); toast('Đã in 1 tem thử ra ' + name) } catch (e) { toast('Chưa in được: ' + e) }
  b.disabled = false;
};

/* máy in */
function printerText() {
  if (!printer) return 'Chưa thấy máy in Godex — cắm máy rồi bấm “Tìm lại máy in”';
  return 'Đã nhận ' + printer.name + (printer.port ? ' · cổng ' + printer.port : '') + (printer.offline ? ' · đang tắt / mất kết nối' : '');
}
function drawPrinterStatus() {
  const ok = printer && !printer.offline;
  $('pname').textContent = printerText(); $('pinfo').classList.toggle('bad', !ok); $('pdot').classList.toggle('bad', !ok);
  $('sprn').innerHTML = `<span class="dot${ok ? '' : ' bad'}"></span>Máy in: ` + esc(printer ? printer.name + (printer.offline ? ' · mất kết nối' : ' · sẵn sàng') : 'chưa có');
}
function fillPrinterSelect() {
  const opts = [`<option value="">Tự chọn máy Godex</option>`].concat(printers.map(p => `<option value="${esc(p.name)}">${esc(p.name)}${p.godex ? ' (Godex)' : ''}</option>`));
  if (S.prn.name && !printers.some(p => p.name === S.prn.name)) opts.push(`<option value="${esc(S.prn.name)}">${esc(S.prn.name)} (không thấy)</option>`);
  $('p-name').innerHTML = opts.join(''); $('p-name').value = S.prn.name || '';
}
const pickPrinter = () => (S.prn.name && printers.find(p => p.name === S.prn.name)) || printers.find(p => p.godex) || null;
async function findPrinters(quiet) {
  $('pname').textContent = 'Đang tìm máy in…';
  try { printers = await call('printers_list'); printer = pickPrinter() } catch (e) { toast(e) }
  fillPrinterSelect(); drawPrinterStatus();
  if (!quiet) toast(printer ? 'Đã nhận ' + printer.name : 'Không thấy máy in Godex nào');
}
$('pfind').onclick = () => findPrinters(false);
$('p-name').onchange = e => { S.prn.name = e.target.value; printer = pickPrinter(); drawPrinterStatus(); persist('prn') };

let ezT;
function refreshEzpl() {
  clearTimeout(ezT);
  ezT = setTimeout(async () => {
    await Promise.all(['tag', 'prn', 'shop'].map(k => pend[k] ? persist(k) : null));
    try { $('ezpl').textContent = await call('ezpl_preview') } catch (e) { $('ezpl').textContent = String(e) }
  }, 300);
}
function fillPrn() {
  const p = S.prn, t = tpl(); segOn('sensor', p.sensor);
  $('p-dark').value = p.dark; $('p-darkv').textContent = p.dark; $('p-speed').value = p.speed; $('p-speedv').textContent = p.speed;
  $('p-dpi').value = String(p.dpi); $('p-orient').value = p.orient; $('p-stop').value = p.stop; $('p-left').value = p.left; $('p-inv').checked = !!p.invert;
  const r = p.sensed?.[t.id]; $('sres').className = 'res' + (r ? ' ok' : '');
  $('sres').textContent = r ? 'Đã dò cuộn “' + t.name + '”. Máy đã biết chiều dài và khe hở tem.' : 'Chưa dò cuộn “' + t.name + '”. Máy sẽ chạy giấy 2–3 con tem để tự đo.';
  drawPrinterStatus(); refreshEzpl();
}
const prnChanged = () => { persist('prn'); fillPrn() };
$('sensor').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.prn.sensor = b.dataset.v; prnChanged() };
for (const id of ['dark', 'speed']) $('p-' + id).oninput = e => { S.prn[id] = +e.target.value; prnChanged() };
$('p-dpi').onchange = e => { S.prn.dpi = +e.target.value; prnChanged() };
$('p-orient').onchange = e => { S.prn.orient = e.target.value; prnChanged() };
$('p-stop').oninput = e => { S.prn.stop = Math.max(0, parseInt(e.target.value) || 0); persist('prn'); refreshEzpl() };
$('p-left').oninput = e => { S.prn.left = Math.max(0, parseInt(e.target.value) || 0); persist('prn'); refreshEzpl() };
$('p-inv').onchange = e => { S.prn.invert = e.target.checked; prnChanged() };
$('sense').onclick = async () => {
  const b = $('sense'), pg = $('prog'), bar = pg.firstElementChild; b.disabled = true; pg.hidden = false; bar.style.width = '0';
  $('sres').className = 'res'; $('sres').textContent = 'Đang gửi lệnh dò tem…';
  if (pend.prn) await persist('prn');
  if (pend.tag) await persist('tag');
  try {
    const prn = await call('printer_sensor');
    S.prn = prn;
    /* máy tự chạy giấy vài giây; thanh tiến độ chỉ để người dùng chờ */
    let p = 0; await new Promise(res => { const tm = setInterval(() => { p += 10; bar.style.width = Math.min(100, p) + '%'; if (p >= 100) { clearInterval(tm); res() } }, 250) });
    fillPrn(); fillTpl(); toast('Đã gửi lệnh dò tem. Đợi máy chạy giấy xong rồi in thử.');
  } catch (e) { $('sres').textContent = 'Chưa dò được: ' + e; toast('Chưa dò được: ' + e) }
  b.disabled = false; setTimeout(() => pg.hidden = true, 400);
};

/* giao diện */
function fillUi() {
  $('u-fs').value = S.ui.fs; $('u-fsv').textContent = S.ui.fs; $('u-tab').value = S.ui.tab; drawBk2();
  for (const b of $('u-dens').children) b.classList.toggle('on', +b.dataset.v === +S.ui.dens);
  $('bkdir').textContent = boot.data_dir + '\\backup';
}
function applyUi() { document.documentElement.style.setProperty('--fs', S.ui.fs + 'px'); document.documentElement.style.setProperty('--rowpad', S.ui.dens + 'px') }
$('u-fs').oninput = e => { S.ui.fs = +e.target.value; persist('ui'); applyUi(); fillUi() };
$('u-dens').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.ui.dens = +b.dataset.v; persist('ui'); applyUi(); fillUi() };
$('u-tab').onchange = e => { S.ui.tab = e.target.value; persist('ui') };
function drawBk2() {
  const p = S.ui.backup2 || '';
  $('u-bk2').textContent = p || 'Chưa chọn – chỉ sao lưu trong máy'; $('u-bk2').classList.toggle('none', !p);
  $('u-bkclear').hidden = !p; $('u-bkpick').textContent = p ? 'Đổi thư mục…' : 'Chọn thư mục…';
}
$('u-bkpick').onclick = async () => {
  let p;
  try { p = await call('pick_folder', { current: S.ui.backup2 || null }) } catch (e) { toast(e); return }
  if (!p) return; // bấm Huỷ
  S.ui.backup2 = p; drawBk2(); await persist('ui');
  /* sao lưu thử ngay để chắc thư mục ghi được */
  try { await call('backup_now'); toast('Đã chọn ' + p + ' và sao lưu thử thành công') } catch (e) { toast(e) }
};
$('u-bkclear').onclick = () => { S.ui.backup2 = ''; drawBk2(); persist('ui'); toast('Đã bỏ thư mục sao lưu thứ 2') };
$('u-bknow').onclick = async () => {
  if (pend.ui) await persist('ui');
  try { toast('Đã sao lưu: ' + await call('backup_now')) } catch (e) { toast(e) }
};
$('u-reset').onclick = () => { cols.forEach(c => c.w = DEFW[c.k] || 120); buildHead(raw()); render(); saveCols(); toast('Đã đặt lại độ rộng cột') };

/* điều hướng */
$('snav').onclick = e => {
  const b = e.target.closest('button'); if (!b) return; sec = b.dataset.s;
  for (const x of $('snav').children) x.classList.toggle('on', x === b);
  document.querySelectorAll('.sec').forEach(s => s.hidden = s.dataset.s !== sec);
  if (sec === 'prn') fillPrn(); drawSet();
};
$('nav').onclick = e => {
  const b = e.target.closest('button'); if (!b) return; const v = b.dataset.v;
  for (const x of $('nav').children) x.classList.toggle('on', x === b); $('v-work').hidden = v !== 'work'; $('v-set').hidden = v !== 'set';
  if (v === 'set') { fillShop(); fillTpl(); fillPrn(); fillUi(); drawSet() } else { lists(); buildHead(raw()); render(); focusEntry() }
};

let tt;
function toast(m) {
  /* popup đang mở thì thông báo hiện trong popup (toast thường bị popup che) */
  if ($('tdlg').open) { $('td-msg').textContent = m; clearTimeout(toast.d); toast.d = setTimeout(() => $('td-msg').textContent = '', Math.max(3000, String(m).length * 60)); return } $('toast').textContent = m; $('toast').classList.add('on'); clearTimeout(tt); tt = setTimeout(() => $('toast').classList.remove('on'), Math.max(2400, String(m).length * 60)) }
document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && !$('v-work').hidden) { e.preventDefault(); $('q').focus(); $('q').select() } });
document.addEventListener('click', e => { if (!$('cols').contains(e.target)) $('cols').open = false });
/* Chặn menu chuột phải và phím tải lại trang của trình duyệt (dễ bấm nhầm ở quầy). */
document.addEventListener('contextmenu', e => { if (!e.target.closest('input,textarea,pre')) e.preventDefault() });
document.addEventListener('keydown', e => { if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r')) e.preventDefault() });


applyUi(); lists(); drawSet(); drawPrinterStatus();
buildHead({}); render(); $('e-ten')?.focus();
findPrinters(true);
/* font tải xong thì vẽ lại tem xem trước để đo chữ cho đúng */
document.fonts?.ready.then(() => { drawPv(); drawSet(); if (!$('v-set').hidden && sec === 'tpl') drawTpls() });
})();
