/* GoldTag – giao diện. Dữ liệu & in ấn do lõi Rust (lệnh Tauri) xử lý. */
(async () => {
const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, m => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]));
const num = v => { const x = parseFloat(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return isFinite(x) ? x : 0 };
const money = v => v ? Math.round(v).toLocaleString('vi-VN') : '';
const moneyIn = v => Math.max(0, Math.round(Number(String(v ?? '').replace(/[.,\s]/g, '').replace(/đ$/i, '')) || 0));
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
S.ui = Object.assign({ fs: 16, dens: 9, wfmt: 'cpl', tab: 'all', backup2: '' }, S.ui || {});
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
const FIELDS = { shop:'Tên tiệm', sub:'Địa chỉ / SĐT', ten:'Tên món', loai:'Loại vàng', tlv:'TL vàng', tl:'TL tổng', da:'TL đá', cong:'Tiền công', ncc:'NCC', ma:'Mã hàng' };
const ORDER = Object.keys(FIELDS);
const LAYS = [['LR','Chữ bên trái · mã bên phải'],['RL','Mã bên trái · chữ bên phải'],['split','Chia đều chữ 2 bên'],['one','Chỉ in 1 bên']];
const tpl = () => ROLLS.find(r => r.id === S.tag.roll) || ROLLS[0];
const codeOf = n => S.shop.prefix + String(n).padStart(+S.shop.digits, '0');
function sides(layout = S.tag.layout) {
  const c = S.tag, txt = ORDER.filter(k => c.show.includes(k)), code = c.bar !== 'none' ? [c.bar] : [];
  const noMa = txt.filter(k => k !== 'ma'), ma = txt.includes('ma') ? ['ma'] : [];
  if (layout === 'LR') return { L: noMa, R: [...code, ...ma] };
  if (layout === 'RL') return { L: [...code, ...ma], R: noMa };
  if (layout === 'split') { const h = Math.ceil(txt.length / 2); return { L: txt.slice(0, h), R: [...code, ...txt.slice(h)] } }
  return { L: [...txt, ...code], R: [] };
}

/* ---------- trọng lượng (milli-chỉ, giống weight.rs) ---------- */
function fmtW(m, f = S.ui.wfmt) {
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
function tagSVG(d, t, o = {}) {
  const k = 10, W = t.L * k, H = t.H * k, xA = t.wl * k, xB = W - t.wr * k, th = Math.max(20, H * .3), y1 = (H - th) / 2, y2 = y1 + th, r = Math.min(8, H / 6);
  const shape = `M${r},0H${xA - r}Q${xA},0 ${xA},${r}V${y1}H${xB}V${r}Q${xB},0 ${xB + r},0H${W - r}Q${W},0 ${W},${r}V${H - r}Q${W},${H} ${W - r},${H}H${xB + r}Q${xB},${H} ${xB},${H - r}V${y2}H${xA}V${H - r}Q${xA},${H} ${xA - r},${H}H${r}Q0,${H} 0,${H - r}V${r}Q0,0 ${r},0Z`;
  const c = S.tag, ox = c.ox * k, oy = c.oy * k, f = c.wfmt, sd = sides(o.layout);
  const txt = key => ({ shop: S.shop.name, sub: S.shop.sub, ten: d.ten, loai: d.loai, tlv: 'TLV: ' + (fmtW(Math.max(0, d.tong - d.da), f) || '—'), tl: 'TL: ' + (fmtW(d.tong, f) || '—'), da: 'Đá: ' + (fmtW(d.da, f) || '0'), cong: 'Công: ' + (money(d.cong) || '0'), ncc: 'NCC: ' + (d.ncc || ''), ma: d.ma }[key]);
  const wing = (side, x0, w) => {
    const fs = sd[side]; if (!fs.length) return '';
    const pad = k * .9, units = fs.reduce((s, x) => s + (x === 'bar' || x === 'qr' ? 2 : 1), 0), u = (H - 2 * pad) / Math.max(units, 3), sz = Math.min(u * .8, 34) * c.size;
    let y = pad + ((H - 2 * pad) - u * units) / 2, out = '';
    for (const x of fs) {
      if (x === 'bar') { out += bars(d.ma, w - 2 * pad, u * 2 * .82, x0 + pad, y + u * .08); y += u * 2; continue }
      if (x === 'qr') { const s = Math.min(u * 2 * .92, w - 2 * pad); out += qr(d.ma, s, x0 + pad, y + u * .04); y += u * 2; continue }
      const bold = ['shop', 'loai', 'tlv', 'ma'].includes(x), s0 = String(txt(x) ?? ''), fit = Math.min((x === 'loai' ? 1.1 : 1) * sz, (w - 2 * pad) / Math.max(1, s0.length * (bold ? .6 : .56)));
      out += `<text x="${x0 + pad}" y="${y + u * .78}" font-size="${fit}" font-weight="${bold ? 700 : 500}"${x === 'shop' ? ' fill="#8c1018"' : ''}>${esc(s0)}</text>`; y += u;
    }
    const rot = side === 'R' && c.rot ? ` transform="rotate(180 ${x0 + w / 2} ${H / 2})"` : '';
    return `<g clip-path="url(#c${side}${o.id || ''})"><g${rot}><g transform="translate(${side === 'R' && c.rot ? -ox : ox} ${side === 'R' && c.rot ? -oy : oy})">${out}</g></g></g>`;
  };
  return `<svg viewBox="-6 -6 ${W + 12} ${H + 12}" role="img" aria-label="Xem trước tem ${esc(t.name)}">
  <defs><clipPath id="cL${o.id || ''}"><rect x="0" y="0" width="${xA}" height="${H}"/></clipPath><clipPath id="cR${o.id || ''}"><rect x="${xB}" y="0" width="${t.wr * k}" height="${H}"/></clipPath></defs>
  <path d="${shape}" fill="#fffdf7" stroke="#c9b993" stroke-width="1.5" style="filter:drop-shadow(0 3px 5px rgb(0 0 0/.18))"/>
  <line x1="${(xA + xB) / 2}" y1="${y1 + 3}" x2="${(xA + xB) / 2}" y2="${y2 - 3}" stroke="#c9b993" stroke-dasharray="3 4"/>
  <g fill="#14110d" font-family="Be Vietnam Pro,sans-serif">${wing('L', 0, xA)}${wing('R', xB, t.wr * k)}</g></svg>`;
}

/* ---------- bảng nhập ---------- */
const BASE = { ma: 1, ten: 1, loai: 1, tong: 1, da: 1, vang: 1, cong: 1, ncc: 1, sl: 1 };
const DEFCOLS = [
  { k: 'ma', l: 'Mã', w: 118, on: 1 }, { k: 'ten', l: 'Tên món', w: 210, on: 1, dl: 'dl-ten', ph: 'Gõ tên món…' }, { k: 'loai', l: 'Loại vàng', w: 96, on: 1, dl: 'dl-loai', ph: '610' },
  { k: 'tong', l: 'TL tổng (chỉ)', w: 120, on: 1, wt: 1, ph: '1.235' }, { k: 'da', l: 'TL đá (chỉ)', w: 110, on: 1, wt: 1, ph: '0' }, { k: 'vang', l: 'TL vàng', w: 120, on: 1, calc: 1 },
  { k: 'cong', l: 'Tiền công', w: 120, on: 1, money: 1, ph: '0' }, { k: 'ncc', l: 'NCC', w: 80, on: 1 }, { k: 'sl', l: 'Số tem', w: 84, on: 1, n: 1 }, { k: 'ghichu', l: 'Ghi chú', w: 180, on: 0 }];
const DEFW = Object.fromEntries(DEFCOLS.map(c => [c.k, c.w])), EXTRA = { chk: 44, gio: 74, tt: 100 };
/* Ghép cấu hình cột đã lưu (thứ tự, bật/tắt, độ rộng, cột tự thêm) với cột mặc định. */
let cols = (() => {
  const saved = Array.isArray(S.cols) ? S.cols : null;
  if (!saved) return DEFCOLS.map(c => ({ ...c }));
  const out = [];
  for (const s of saved) {
    const d = DEFCOLS.find(c => c.k === s.k);
    if (d) out.push({ ...d, w: s.w || d.w, on: s.on ? 1 : 0 });
    else if (s.k && s.l) out.push({ k: s.k, l: s.l, w: s.w || 120, on: s.on ? 1 : 0 });
  }
  for (const d of DEFCOLS) if (!out.some(c => c.k === d.k)) out.push({ ...d });
  return out;
})();
const saveCols = () => { S.cols = cols.map(c => ({ k: c.k, l: c.l, w: c.w, on: c.on })); persist('cols') };
const isExtra = k => !BASE[k];

let items = boot.items;
let sel = new Set(), filter = S.ui.tab, editing = null, lastNew = null, pv = null, hov = null, busy = false;
const byId = id => items.find(i => i.id === id);
const isP = it => !!it.printed_at;
const val = (it, k) => isExtra(k) ? (it.extra?.[k] ?? '') : it[k];
const vis = () => cols.filter(c => c.on), isNum = c => c.wt || c.money || c.n || c.calc;
const show = (it, c) => c.calc ? fmtW(Math.max(0, it.tong - it.da)) || '—' : c.wt ? fmtW(it[c.k]) || '—' : c.money ? money(it[c.k]) || '—' : val(it, c.k) ?? '';
const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') };
const timeOf = it => { const t = it.created_at || ''; return t.slice(0, 10) === today() ? t.slice(11, 16) : t.slice(8, 10) + '/' + t.slice(5, 7) };
const tableWidth = () => EXTRA.chk + vis().reduce((s, c) => s + c.w, 0) + EXTRA.gio + EXTRA.tt;

function buildHead(keep) {
  const v = vis();
  $('cg').innerHTML = `<col style="width:${EXTRA.chk}px">` + v.map(c => `<col data-k="${c.k}" style="width:${c.w}px">`).join('') + `<col style="width:${EXTRA.gio}px"><col style="width:${EXTRA.tt}px">`;
  $('tbl').style.width = tableWidth() + 'px';
  $('th').innerHTML = `<tr><th><input type="checkbox" id="all" aria-label="Chọn tất cả"></th>${v.map(c => `<th class="${isNum(c) ? 'n' : ''}">${esc(c.l)}<span class="rz" data-k="${c.k}" title="Kéo để đổi độ rộng"></span></th>`).join('')}<th>Giờ</th><th>Trạng thái</th></tr>
  <tr class="entry"><td class="lead">${editing ? 'Sửa' : 'Mới'}</td>${v.map(c => `<td><input class="ein${isNum(c) ? ' n' : ''}" id="e-${c.k}" data-k="${c.k}"${c.calc ? ' readonly tabindex="-1"' : ''}${c.wt || c.money || c.n ? ' inputmode="decimal"' : ''}${c.dl ? ` list="${c.dl}"` : ''} placeholder="${esc(c.ph || '')}" aria-label="${esc(c.l)}" autocomplete="off"></td>`).join('')}
  <td colspan="2"><button class="btn pri save" id="save" type="button">Lưu <kbd>Enter</kbd></button></td></tr>`;
  for (const c of v) {
    if (c.calc) continue;
    const el = $('e-' + c.k); el.value = keep?.[c.k] ?? '';
    el.addEventListener('input', () => { pv = null; upd() });
    el.addEventListener('focus', () => { if (pv) { pv = null; drawPv() } });
    el.addEventListener('keydown', ekey);
  }
  if ($('e-ma') && !$('e-ma').value && !editing) $('e-ma').value = codeOf(S.shop.next);
  if ($('e-sl') && !$('e-sl').value) $('e-sl').value = 1;
  $('save').onclick = () => save(false);
  $('all').onchange = e => { rowsF().forEach(i => e.target.checked ? sel.add(i.id) : sel.delete(i.id)); render() };
  $('clist').innerHTML = cols.map((c, ix) => `<label><input type="checkbox" data-i="${ix}" ${c.on ? 'checked' : ''} ${c.k === 'tong' || c.k === 'ma' ? 'disabled' : ''}>${esc(c.l)}</label>`).join('');
  upd();
}
/* Giá trị thô đang gõ trên dòng nhập (giữ lại khi vẽ lại bảng). */
const raw = () => { const o = {}; for (const c of cols) { const el = $('e-' + c.k); if (el && !c.calc) o[c.k] = el.value } return o };
const rawOf = k => ($('e-' + k)?.value ?? '').trim();
function read() {
  return {
    ma: rawOf('ma'), ten: rawOf('ten'), loai: rawOf('loai'), ncc: rawOf('ncc'),
    tong: parseW(rawOf('tong')), da: parseW(rawOf('da')),
    cong: moneyIn(rawOf('cong')), sl: Math.max(1, parseInt(rawOf('sl')) || 1),
  };
}
function upd() {
  const o = read(), t = o.tong, d = o.da, badT = t === null, badD = d === null, over = !badT && !badD && d > t;
  if ($('e-vang')) $('e-vang').value = t && !badD && !over ? fmtW(Math.max(0, t - (d || 0))) : '';
  $('e-tong')?.classList.toggle('err', badT);
  $('e-da')?.classList.toggle('err', badD || over);
  const bad = badT || badD || over;
  $('hint').className = 'hint' + (bad ? ' bad' : '');
  $('hint').textContent = badT ? 'Không hiểu TL tổng — gõ vd 1.235 hoặc 1c2p3,5' : badD ? 'Không hiểu TL đá — gõ vd 0.085 hoặc 8l' : over ? 'TL đá lớn hơn TL tổng — kiểm tra lại.'
    : !t ? 'Đang nhập món mới: gõ tên và TL tổng.' : 'TL tổng ' + fmtW(t) + (d ? ' · đá ' + fmtW(d) : '') + ' → vàng ' + fmtW(Math.max(0, t - d));
  drawPv();
  return !bad && t > 0;
}
function entryData() { const o = read(); return { ma: o.ma || '', ten: o.ten || 'Tên món', loai: o.loai || '—', tong: o.tong || 0, da: o.da || 0, cong: o.cong || 0, ncc: o.ncc || '' } }
function drawPv() {
  const id = hov ?? pv, it = id != null && byId(id);
  if (!it) {
    $('pvl').textContent = editing ? 'Đang xem: dòng đang sửa ' + (byId(editing)?.ma || '') : 'Đang xem: món đang nhập'; $('pvl').className = 'pvl';
    $('stage').innerHTML = tagSVG(entryData(), tpl(), { id: 'm' }); $('pvprint').hidden = $('pvback').hidden = true;
  } else {
    $('pvl').textContent = 'Đang xem: ' + it.ma + (isP(it) ? ' · đã in' : ' · chưa in'); $('pvl').className = 'pvl row';
    $('stage').innerHTML = tagSVG({ ...it, ten: it.ten || 'Tên món', loai: it.loai || '—' }, tpl(), { id: 'm' });
    $('pvprint').hidden = $('pvback').hidden = false; $('pvprint').textContent = isP(it) ? 'In lại tem này' : 'In tem này';
  }
  document.querySelectorAll('#tb tr.pv').forEach(x => x.classList.remove('pv'));
  if (pv != null) document.querySelector(`#tb tr[data-id="${pv}"]`)?.classList.add('pv');
}
function lists() {
  const u = k => [...new Set(items.map(i => i[k]).filter(Boolean))].slice(0, 300);
  $('dl-loai').innerHTML = u('loai').map(v => `<option value="${esc(v)}">`).join('');
  $('dl-ten').innerHTML = u('ten').map(v => `<option value="${esc(v)}">`).join('');
}
function rowsF() {
  const q = $('q').value.trim().toLowerCase();
  return items.filter(i => (filter === 'all' || (filter === 'yes') === isP(i)) && (!q || [i.ma, ...cols.map(c => show(i, c))].join(' ').toLowerCase().includes(q)));
}
const MAXROWS = 1500;
function render() {
  const v = vis(), all = rowsF(), rows = all.slice(0, MAXROWS);
  for (const b of $('seg').children) b.classList.toggle('on', b.dataset.v === filter);
  const np = items.filter(i => !isP(i)).length;
  $('c-all').textContent = items.length; $('c-no').textContent = np; $('c-yes').textContent = items.length - np;
  $('tb').innerHTML = rows.length ? rows.map(i => `<tr data-id="${i.id}" class="${sel.has(i.id) ? 'sel' : ''}${i.id === lastNew ? ' new' : ''}">
   <td><input type="checkbox" ${sel.has(i.id) ? 'checked' : ''} aria-label="Chọn ${esc(i.ma)}"></td>
   ${v.map(c => `<td class="${isNum(c) ? 'n' : ''}${c.k === 'loai' ? ' k' : ''}">${c.calc ? '<b>' + esc(show(i, c)) + '</b>' : esc(show(i, c))}</td>`).join('')}
   <td>${esc(timeOf(i))}</td><td><span class="tag${isP(i) ? ' ok' : ''}">${isP(i) ? 'Đã in' : 'Chưa in'}</span></td></tr>`).join('')
    + (all.length > rows.length ? `<tr><td colspan="${v.length + 3}" class="empty">Còn ${all.length - rows.length} món nữa — gõ vào ô lọc để tìm.</td></tr>` : '')
    : `<tr><td colspan="${v.length + 3}" class="empty">${items.length ? 'Không có món nào khớp bộ lọc.' : 'Chưa có món nào. Gõ món đầu tiên vào dòng vàng phía trên.'}</td></tr>`;
  const a = $('all'); if (a) a.checked = rows.length > 0 && rows.every(i => sel.has(i.id));
  for (const id of [...sel]) if (!byId(id)) sel.delete(id);
  const n = sel.size;
  $('selinfo').textContent = n ? 'Đã chọn ' + n + ' món' : 'Chưa chọn món nào'; $('mark').disabled = $('del').disabled = !n;
  disarmDel();
  $('print').textContent = n ? 'In ' + n + ' món đã chọn' : 'In tất cả chưa in (' + np + ')'; $('print').disabled = busy || (!n && !np);
  if (pv != null && !byId(pv)) pv = null;
  drawPv();
}

/* kéo đổi độ rộng cột */
let drag = null;
$('th').addEventListener('pointerdown', e => {
  const h = e.target.closest('.rz'); if (!h) return; e.preventDefault(); const c = cols.find(x => x.k === h.dataset.k);
  drag = { c, x: e.clientX, w: c.w, h, col: $('cg').querySelector(`col[data-k="${c.k}"]`) }; h.classList.add('on'); h.setPointerCapture(e.pointerId);
});
$('th').addEventListener('pointermove', e => { if (!drag) return; drag.c.w = Math.max(60, Math.min(600, drag.w + e.clientX - drag.x)); drag.col.style.width = drag.c.w + 'px'; $('tbl').style.width = tableWidth() + 'px' });
const endDrag = () => { if (!drag) return; drag.h.classList.remove('on'); drag = null; saveCols() };
$('th').addEventListener('pointerup', endDrag); $('th').addEventListener('pointercancel', endDrag);
$('th').addEventListener('dblclick', e => { const h = e.target.closest('.rz'); if (!h) return; const c = cols.find(x => x.k === h.dataset.k); c.w = DEFW[c.k] || 120; buildHead(raw()); render(); saveCols() });

/* bảng: chọn, xem tem, sửa */
$('tb').onclick = e => {
  const tr = e.target.closest('tr[data-id]'); if (!tr) return; const id = +tr.dataset.id;
  if (e.target.matches('input[type=checkbox]')) sel.has(id) ? sel.delete(id) : sel.add(id); else pv = id;
  render();
};
$('tb').addEventListener('mouseover', e => { const v = e.target.closest('tr[data-id]')?.dataset.id; const id = v ? +v : null; if (id !== hov) { hov = id; drawPv() } });
$('tb').addEventListener('mouseleave', () => { hov = null; drawPv() });
$('tb').ondblclick = e => {
  const tr = e.target.closest('tr[data-id]'); if (!tr) return; const it = byId(+tr.dataset.id); if (!it) return;
  editing = it.id; pv = null;
  const keep = { ma: it.ma, ten: it.ten, loai: it.loai, ncc: it.ncc, sl: it.sl, tong: wIn(it.tong), da: wIn(it.da), cong: money(it.cong) };
  for (const c of cols) if (isExtra(c.k)) keep[c.k] = it.extra?.[c.k] ?? '';
  buildHead(keep);
  $('mode').innerHTML = 'Đang sửa <b>' + esc(it.ma) + '</b> trên dòng vàng · Enter để lưu · Esc để huỷ'; $('e-ten')?.focus();
};
$('pvprint').onclick = () => { if (pv != null) printIds([pv]) };
$('pvback').onclick = () => { pv = hov = null; drawPv(); ($('e-ten') || $('e-tong')).focus() };
$('seg').onclick = e => { const b = e.target.closest('button'); if (!b) return; filter = b.dataset.v; render() };
$('q').oninput = render;

/* tuỳ chỉnh cột */
$('clist').onchange = e => { const i = e.target.dataset.i; if (i == null) return; const keep = raw(); cols[i].on = e.target.checked ? 1 : 0; buildHead(keep); render(); saveCols() };
$('addcol').onclick = () => {
  const n = $('newcol').value.trim(); if (!n) return;
  if (cols.some(c => c.l.toLowerCase() === n.toLowerCase())) { toast('Đã có cột “' + n + '”'); return }
  const keep = raw(); cols.push({ k: 'x' + Date.now().toString(36), l: n, w: 120, on: 1 }); $('newcol').value = '';
  buildHead(keep); render(); saveCols(); toast('Đã thêm cột “' + n + '”');
};
$('newcol').onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); $('addcol').click() } };

/* lưu dòng nhập */
async function save(andPrint) {
  if (busy) return;
  if (!upd()) { toast(read().tong ? 'Chưa lưu được — kiểm tra trọng lượng' : 'Chưa nhập TL tổng'); ($('e-tong')).focus(); return }
  const o = read(), extra = {};
  if (editing) Object.assign(extra, byId(editing)?.extra || {});
  for (const c of cols) if (isExtra(c.k) && $('e-' + c.k)) extra[c.k] = rawOf(c.k);
  const input = { id: editing, ma: o.ma, ten: o.ten, loai: o.loai, tong: rawOf('tong'), da: rawOf('da'), cong: o.cong, ncc: o.ncc, sl: o.sl, extra };
  busy = true;
  let res;
  try { res = await call('item_save', { input }) } catch (e) { busy = false; toast(e); return }
  busy = false;
  const it = res.item, wasEdit = !!editing;
  if (wasEdit) items = items.map(x => x.id === it.id ? it : x); else items.unshift(it);
  S.shop.next = res.next; lastNew = it.id; editing = null;
  $('mode').textContent = 'Dòng vàng là dòng nhập món mới'; lists();
  /* giữ lại loại vàng, NCC, tiền công cho món tiếp theo */
  buildHead({ loai: o.loai, ncc: o.ncc, cong: money(o.cong), sl: 1 });
  render(); ($('e-ten') || $('e-tong')).focus();
  if (andPrint) await printIds([it.id], wasEdit ? 'Đã cập nhật ' + it.ma + ' và ' : 'Đã lưu ' + it.ma + ' và ');
  else toast(wasEdit ? 'Đã cập nhật ' + it.ma : 'Đã lưu ' + it.ma + ' vào danh sách chưa in');
}
function ekey(e) {
  if (e.key === 'Enter') { e.preventDefault(); save(e.ctrlKey || e.metaKey) }
  if (e.key === 'Escape') {
    const k = raw(); editing = null; $('mode').textContent = 'Dòng vàng là dòng nhập món mới';
    buildHead({ loai: k.loai, ncc: k.ncc, sl: 1 }); ($('e-ten') || $('e-tong')).focus();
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
    items = items.filter(i => !sel.has(i.id)); if (ids.includes(editing)) { editing = null; buildHead({}) }
    sel.clear(); lists(); render(); toast('Đã xoá ' + n + ' món');
  } catch (e) { toast(e) }
};

/* ---------- màn hình cài đặt ---------- */
let sec = 'shop';
const SAMPLE = () => byId(pv) || items[0] || { ma: codeOf(S.shop.next), ten: 'Nhẫn nữ đính đá CZ', loai: '610', tong: 1300, da: 85, cong: 350000, ncc: 'KH' };
function drawSet() {
  const t = tpl(), s = SAMPLE();
  $('sstage').innerHTML = tagSVG(s, t, { id: 's' });
  $('spvl').textContent = 'Tem mẫu · ' + t.name;
  const sd = sides(), cnt = x => x.reduce((n, k) => n + (k === 'bar' || k === 'qr' ? 2 : 1), 0), mx = Math.max(cnt(sd.L), cnt(sd.R)), lim = t.H >= 15 ? 6 : t.H >= 12 ? 5 : 4;
  $('sdesc').innerHTML = mx > lim ? '<b style="color:var(--red)">Một mặt đang có ' + mx + ' dòng, chữ in ra sẽ rất nhỏ.</b> Bỏ bớt thông tin hoặc chọn “Chia đều chữ 2 bên”.' : 'Đang dùng dữ liệu của món ' + esc(s.ma) + ' để xem thử.';
  $('bname').textContent = S.shop.name; document.title = (S.shop.name ? S.shop.name + ' – ' : '') + 'GoldTag';
  $('stpl').textContent = 'Cuộn tem: ' + t.name; $('s-codeprev').value = codeOf(S.shop.next);
  if (sec === 'tpl') drawLays();
}
const SHOPKEY = { shop: 'name', sub: 'sub', prefix: 'prefix', next: 'next', digits: 'digits' };
function fillShop() { for (const k in SHOPKEY) $('s-' + k).value = S.shop[SHOPKEY[k]] }
document.querySelectorAll('[data-b]').forEach(el => el.addEventListener('input', () => {
  const k = SHOPKEY[el.dataset.b];
  S.shop[k] = k === 'next' ? Math.max(1, parseInt(el.value) || 1) : k === 'digits' ? +el.value : el.value;
  persist('shop'); drawSet();
  if (!editing && $('e-ma')) $('e-ma').value = codeOf(S.shop.next);
  drawPv(); if (sec === 'prn') refreshEzpl();
}));
const segOn = (id, v) => { for (const b of $(id).children) b.classList.toggle('on', b.dataset.v === String(v)) };
function drawLays() {
  const s = SAMPLE(), t = tpl();
  $('lays').innerHTML = LAYS.map(([v, l]) => `<button class="lay${S.tag.layout === v ? ' on' : ''}" data-v="${v}">${tagSVG(s, t, { id: 'l' + v, layout: v })}<span>${l}</span></button>`).join('');
}
function fillTpl() {
  const c = S.tag;
  $('rolls').innerHTML = ROLLS.map(r => `<button class="tpl${r.id === c.roll ? ' on' : ''}" data-id="${r.id}"><b>${esc(r.name)}</b><span>${esc(r.sub)}${S.prn.sensed?.[r.id] ? ' · đã dò' : ''}</span></button>`).join('');
  segOn('t-bar', c.bar); segOn('t-size', c.size); $('t-wfmt').value = c.wfmt; $('t-rot').checked = !!c.rot;
  $('ticks').innerHTML = ORDER.map(k => `<label class="tick${c.show.includes(k) ? ' on' : ''}"><input type="checkbox" data-k="${k}" ${c.show.includes(k) ? 'checked' : ''}>${esc(FIELDS[k])}</label>`).join('');
  posInfo(); drawLays();
}
function posInfo() {
  const c = S.tag, p = [];
  if (c.ox) p.push((c.ox > 0 ? 'sang phải ' : 'sang trái ') + dec(Math.abs(c.ox)) + ' mm');
  if (c.oy) p.push((c.oy > 0 ? 'xuống ' : 'lên ') + dec(Math.abs(c.oy)) + ' mm');
  $('posr').innerHTML = p.length ? 'Đã dời chữ <b>' + esc(p.join(', ')) + '</b>' : 'Chữ đang ở vị trí chuẩn';
}
const tagChanged = () => { const w = persist('tag'); drawSet(); drawPv(); return w };
$('rolls').onclick = e => { const b = e.target.closest('.tpl'); if (!b) return; S.tag.roll = b.dataset.id; fillTpl(); tagChanged(); fillPrn(); toast('Đang dùng cuộn “' + tpl().name + '”') };
$('t-bar').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.tag.bar = b.dataset.v; segOn('t-bar', S.tag.bar); tagChanged() };
$('t-size').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.tag.size = +b.dataset.v; segOn('t-size', S.tag.size); tagChanged() };
$('t-wfmt').onchange = e => { S.tag.wfmt = e.target.value; tagChanged() };
$('t-rot').onchange = e => { S.tag.rot = e.target.checked; tagChanged() };
$('ticks').onchange = e => {
  const k = e.target.dataset.k; if (!k) return; const sh = S.tag.show;
  if (e.target.checked) { if (!sh.includes(k)) sh.push(k) } else sh.splice(sh.indexOf(k), 1);
  e.target.parentElement.classList.toggle('on', e.target.checked); tagChanged();
};
$('lays').onclick = e => { const b = e.target.closest('.lay'); if (!b) return; S.tag.layout = b.dataset.v; tagChanged() };
$('pad').onclick = e => {
  const b = e.target.closest('button'); if (!b || !b.dataset.d) return; const [dx, dy] = b.dataset.d.split(',').map(Number);
  S.tag.ox = Math.round((S.tag.ox + dx * .2) * 10) / 10; S.tag.oy = Math.round((S.tag.oy + dy * .2) * 10) / 10; posInfo(); tagChanged();
};
$('preset').onclick = () => { S.tag.ox = S.tag.oy = 0; posInfo(); tagChanged() };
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
  $('u-fs').value = S.ui.fs; $('u-fsv').textContent = S.ui.fs; $('u-wfmt').value = S.ui.wfmt; $('u-tab').value = S.ui.tab; $('u-bk2').value = S.ui.backup2 || '';
  for (const b of $('u-dens').children) b.classList.toggle('on', +b.dataset.v === +S.ui.dens);
  $('bkdir').textContent = boot.data_dir + '\\backup';
}
function applyUi() { document.documentElement.style.setProperty('--fs', S.ui.fs + 'px'); document.documentElement.style.setProperty('--rowpad', S.ui.dens + 'px') }
$('u-fs').oninput = e => { S.ui.fs = +e.target.value; persist('ui'); applyUi(); fillUi() };
$('u-dens').onclick = e => { const b = e.target.closest('button'); if (!b) return; S.ui.dens = +b.dataset.v; persist('ui'); applyUi(); fillUi() };
$('u-wfmt').onchange = e => { S.ui.wfmt = e.target.value; persist('ui'); upd(); render() };
$('u-tab').onchange = e => { S.ui.tab = e.target.value; persist('ui') };
$('u-bk2').oninput = e => { S.ui.backup2 = e.target.value.trim(); persist('ui') };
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
  if (v === 'set') { fillShop(); fillTpl(); fillPrn(); fillUi(); drawSet() } else { buildHead(raw()); render(); ($('e-ten') || $('e-tong')).focus() }
};

let tt;
function toast(m) { $('toast').textContent = m; $('toast').classList.add('on'); clearTimeout(tt); tt = setTimeout(() => $('toast').classList.remove('on'), Math.max(2400, String(m).length * 60)) }
document.addEventListener('keydown', e => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'f' && !$('v-work').hidden) { e.preventDefault(); $('q').focus(); $('q').select() } });
document.addEventListener('click', e => { if (!$('cols').contains(e.target)) $('cols').open = false });
/* Chặn menu chuột phải và phím tải lại trang của trình duyệt (dễ bấm nhầm ở quầy). */
document.addEventListener('contextmenu', e => { if (!e.target.closest('input,textarea,pre')) e.preventDefault() });
document.addEventListener('keydown', e => { if (e.key === 'F5' || ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'r')) e.preventDefault() });

$('sdb').textContent = 'Dữ liệu: tiemvang.db'; $('sdb').title = boot.data_dir + '\\tiemvang.db';
applyUi(); lists(); drawSet(); drawPrinterStatus();
buildHead({}); render(); $('e-ten')?.focus();
findPrinters(true);
})();
