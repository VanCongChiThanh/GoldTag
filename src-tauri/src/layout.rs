//! Bố cục con tem theo cài đặt Mẫu tem (giống bản xem trước trong giao diện).
//!
//! Toạ độ "tem": x theo chiều dài tem (trái → phải), y theo chiều cao (trên → dưới),
//! đơn vị điểm in (dots). Chữ được vẽ vào một ảnh; mã vạch / QR để máy in tự vẽ.

use crate::db::Item;
use crate::render::{draw_text, draw_text_sx, fonts, text_width, Bitmap};
use crate::settings::{roll_for, total_offset, Line, PrintSettings, Seg, Tag};
use crate::weight::{format as fmt_w, WFmt};

/// Mã vạch / QR trong toạ độ tem. (x, y, w, h) là khung nhìn thấy trên tem,
/// `rot` là hướng của mã: 0 = thẳng, 2 = lật ngược 180°.
#[derive(Clone, Debug, PartialEq)]
pub enum Code {
    Bar {
        x: i32,
        y: i32,
        w: i32,
        h: i32,
        narrow: u32,
        rot: u8,
        data: String,
    },
    Qr {
        x: i32,
        y: i32,
        size: i32,
        mul: u32,
        rot: u8,
        data: String,
    },
}

pub struct Plan {
    /// Kích thước tem (dots).
    pub w: usize,
    pub h: usize,
    /// Toàn bộ chữ của tem.
    pub text: Bitmap,
    pub codes: Vec<Code>,
}

pub const FIELDS: &[&str] = &[
    "shop", "sub", "ten", "loai", "tlv", "tl", "da", "cong", "ncc", "ma",
];

/// Mẫu cũ: chia thông tin ra 2 mặt. Trả về (trái, phải); mục "bar"/"qr" là mã.
pub fn sides(s: &PrintSettings, layout: &str) -> (Vec<String>, Vec<String>) {
    sides_of(&s.tag, layout)
}

pub fn sides_of(t: &Tag, layout: &str) -> (Vec<String>, Vec<String>) {
    let txt: Vec<String> = FIELDS
        .iter()
        .filter(|k| t.show.iter().any(|x| x == *k))
        .map(|k| k.to_string())
        .collect();
    let code: Vec<String> = if t.bar == "bar" || t.bar == "qr" {
        vec![t.bar.clone()]
    } else {
        vec![]
    };
    let no_ma: Vec<String> = txt.iter().filter(|k| *k != "ma").cloned().collect();
    let ma: Vec<String> = if txt.iter().any(|k| k == "ma") {
        vec!["ma".into()]
    } else {
        vec![]
    };
    match layout {
        "LR" => (no_ma, [code, ma].concat()),
        "RL" => ([code, ma].concat(), no_ma),
        "split" => {
            let h = txt.len().div_ceil(2);
            (txt[..h].to_vec(), [code, txt[h..].to_vec()].concat())
        }
        _ => ([txt, code].concat(), vec![]),
    }
}

/// Tiền: 350000 → "350.000"
pub fn money(v: i64) -> String {
    let s = v.abs().to_string();
    let mut out = String::new();
    for (i, ch) in s.chars().enumerate() {
        if i > 0 && (s.len() - i) % 3 == 0 {
            out.push('.');
        }
        out.push(ch);
    }
    if v < 0 {
        format!("-{out}")
    } else {
        out
    }
}

/// Giá trị một thành phần của món (chưa có chữ đứng trước).
pub fn value_of(k: &str, f: &str, it: &Item, s: &PrintSettings) -> String {
    let w = |m: i64| match f {
        "raw" | "gon" => fmt_w(m, WFmt::from_key(f)),
        _ if m <= 0 => "0".into(),
        _ => fmt_w(m, WFmt::from_key(f)),
    };
    match k {
        "" | "txt" => String::new(),
        "shop" => s.shop.name.clone(),
        "sub" => s.shop.sub.clone(),
        "ma" => it.ma.clone(),
        // thành phần có sẵn kiểu chữ: định dạng theo kiểu đã chọn (f) như thành phần tự thêm
        "ten" => typed(it.ten.clone(), f, &w),
        "loai" => typed(it.loai.clone(), f, &w),
        "ncc" => typed(it.ncc.clone(), f, &w),
        // thành phần đổi sang kiểu khác thì giá trị gõ tự do nằm trong extra
        "tong" | "da" | "vang" if !matches!(f, "cpl" | "full" | "chi" | "raw" | "gon") && alt(it, k).is_some() => typed(alt(it, k).unwrap(), f, &w),
        "tong" => w(it.tong),
        "da" => w(it.da),
        "vang" => w(it.vang()),
        // tiền công kiểu "Chữ": gõ sao in vậy (lưu trong extra)
        // tiền công kiểu khác "Tiền": lưu dạng chữ trong extra
        "cong" if !matches!(f, "vnd" | "k") && alt(it, k).is_some() => typed(alt(it, k).unwrap(), f, &w),
        "cong" if f == "k" => money((it.cong + 500) / 1000),
        "cong" => money(it.cong),
        "sl" => typed(it.sl.to_string(), f, &w),
        k => {
            let raw = match it.extra.get(k) {
                Some(serde_json::Value::String(x)) => x.clone(),
                Some(serde_json::Value::Null) | None => String::new(),
                Some(v) => v.to_string(),
            };
            typed(raw, f, &w)
        }
    }
}

/// Giá trị gõ tự do của thành phần có sẵn (khi người dùng đổi kiểu nó), lưu trong extra.
fn alt(it: &Item, k: &str) -> Option<String> {
    it.extra.get(k).and_then(|v| v.as_str()).map(|x| x.trim().to_string()).filter(|x| !x.is_empty())
}

/// Định dạng chữ gõ vào theo kiểu của thành phần: cách ghi (f) cho biết kiểu
/// (trọng lượng / tiền); kiểu chữ, số thì giữ nguyên.
fn typed(raw: String, f: &str, w: &dyn Fn(i64) -> String) -> String {
    match f {
        _ if raw.trim().is_empty() => String::new(),
        "cpl" | "full" | "chi" | "raw" | "gon" => match crate::weight::parse(&raw) {
            Ok(m) => w(m),
            Err(_) => raw,
        },
        "vnd" | "k" => {
            let mut v: i64 = raw.chars().filter(|c| c.is_ascii_digit()).collect::<String>().parse().unwrap_or(0);
            if v > 0 && v < 1000 {
                v *= 1000; // gõ dưới 1.000 là nghìn đồng
            }
            if f == "k" {
                money((v + 500) / 1000)
            } else {
                money(v)
            }
        }
        _ => raw,
    }
}

/// Chữ của một dòng: ghép các phần (chữ đứng trước + giá trị).
pub fn line_text(segs: &[Seg], it: &Item, s: &PrintSettings) -> String {
    segs.iter()
        .map(|g| format!("{}{}{}", g.pre, value_of(&g.k, &g.f, it, s), g.post))
        .collect::<String>() // không trim: dấu cách người dùng gõ là cố ý
}

/// Nội dung mã vạch / QR của một dòng mã (mặc định là mã hàng).
pub fn code_data(l: &Line, it: &Item, s: &PrintSettings) -> String {
    let src = if l.src.is_empty() { "ma" } else { l.src.as_str() };
    let v = value_of(src, "raw", it, s);
    if v.trim().is_empty() {
        it.ma.clone()
    } else {
        v.trim().to_string()
    }
}

/// Số "module" của mã vạch Code 128 (máy in tự chọn bộ C cho chuỗi số chẵn).
pub fn code128_modules(data: &str) -> u32 {
    let n = data.chars().count() as u32;
    let all_digits = !data.is_empty() && data.chars().all(|c| c.is_ascii_digit());
    let chars = if all_digits && n % 2 == 0 && n >= 4 {
        n / 2
    } else {
        n
    };
    11 * (chars + 2) + 13
}

/// Số dòng tối đa nên có trên một mặt trước khi chữ quá nhỏ.
pub fn line_limit(h_mm: f32) -> usize {
    if h_mm >= 15.0 {
        6
    } else if h_mm >= 12.0 {
        5
    } else {
        4
    }
}

/// Bố cục để in (độ phân giải theo máy in).
pub fn plan(it: &Item, s: &PrintSettings) -> Plan {
    plan_with(it, s, s.prn.dots_per_mm())
}

/// Bố cục ở độ phân giải `k` chấm/mm.
pub fn plan_with(it: &Item, s: &PrintSettings, k: f32) -> Plan {
    let r = &roll_for(&s.tag);
    let w = (r.l * k).round() as usize;
    let h = (r.h * k).round() as usize;
    let hf = h as f32;
    let mut text = Bitmap::new(w, h);
    let mut codes = vec![];
    let (left, right) = s.tag.lines();
    let units_of = |v: &[Line]| v.iter().map(|x| if x.is_code() { 2 } else { 1 }).sum::<usize>();
    let f = fonts();
    let (tx, ty) = total_offset(&s.tag);
    let ox = tx.max(0.0) * k; // số âm: dời ở phía máy in (Roll::sx)
    let oy = ty * k;

    for (is_right, fields, x0_mm, w_mm) in
        [(false, &left, 0.0, r.wl), (true, &right, r.x2, r.wr)]
    {
        if fields.is_empty() {
            continue;
        }
        let ww = (w_mm * k).round() as usize;
        let wwf = ww as f32;
        let mut wing = Bitmap::new(ww, h);
        let mut local: Vec<Code> = vec![];

        // lề an toàn: khuôn tem lệch chút ít vẫn không mất chữ
        let pad = 1.3 * k;
        // chừa thêm lề phía chỗ gập để 2 mặt không sát nhau
        let fold = s.tag.fold.clamp(0.3, 8.0) * k;
        let (pl, pr) = match (is_right, s.tag.rot) {
            (false, _) => (pad, fold),
            (true, false) => (fold, pad),
            (true, true) => (pad, fold), // xoay 180° thì lề này quay về phía gập
        };
        let avail = wwf - pl - pr;
        let units = units_of(fields);
        // Tự xếp dòng trong khung chữ (đã trừ lề): cỡ chữ vừa chia đều chiều cao,
        // khoảng cách dòng theo cỡ chữ (1,2 lần) nên ít dòng thì không bị giãn, khối chữ nằm giữa.
        let u0 = (hf - 2.0 * pad) / units.max(1) as f32;
        let sz = (u0 * 0.82).min(3.0 * k) * s.tag.size;
        let u = (sz * 1.2).min(u0);
        let mut y = pad + ((hf - 2.0 * pad) - u * units as f32) / 2.0;

        for line in fields.iter() {
            match line.code.as_str() {
                "bar" => {
                    let data = code_data(line, it, s);
                    let modules = code128_modules(&data);
                    let narrow = ((avail / modules as f32).floor() as u32).clamp(1, 3);
                    local.push(Code::Bar {
                        x: pl.round() as i32,
                        y: (y + u * 0.08).round() as i32,
                        w: (modules * narrow) as i32,
                        h: (u * 2.0 * 0.82).round().max(8.0) as i32,
                        narrow,
                        rot: 0,
                        data,
                    });
                    y += u * 2.0;
                }
                "qr" => {
                    let side = (u * 2.0 * 0.92).min(avail);
                    let mul = ((side / 21.0).floor() as u32).max(1);
                    local.push(Code::Qr {
                        x: pl.round() as i32,
                        y: (y + u * 0.04).round() as i32,
                        size: (21 * mul) as i32,
                        mul,
                        rot: 0,
                        data: code_data(line, it, s),
                    });
                    y += u * 2.0;
                }
                _ => {
                    let font = if line.bold { &f.bold } else { &f.medium };
                    let s0 = line_text(&line.segs, it, s);
                    let mut em = if line.big { sz * 1.15 } else { sz };
                    // Chữ dài: ép hẹp bề ngang trước (tới 55%), quá nữa mới thu nhỏ cả chữ.
                    let tw = text_width(font, em, &s0);
                    let mut sx = 1.0;
                    if tw > avail && tw > 0.0 {
                        let ratio = avail / tw;
                        sx = ratio.max(0.55);
                        em *= ratio / sx;
                    }
                    draw_text_sx(&mut wing, font, em, sx, pl, y + u * 0.78, &s0);
                    y += u;
                }
            }
        }

        if is_right && s.tag.rot {
            wing = wing.rotate180();
            for c in local.iter_mut() {
                match c {
                    Code::Bar {
                        x,
                        y,
                        w,
                        h: bh,
                        rot,
                        ..
                    } => {
                        *x = ww as i32 - *x - *w;
                        *y = h as i32 - *y - *bh;
                        *rot = 2;
                    }
                    Code::Qr {
                        x, y, size, rot, ..
                    } => {
                        *x = ww as i32 - *x - *size;
                        *y = h as i32 - *y - *size;
                        *rot = 2;
                    }
                }
            }
        }

        let x0 = (x0_mm * k).round() as i32;
        let dx = x0 + ox.round() as i32;
        let dy = oy.round() as i32;
        text.blit(&wing, dx, dy, (x0, 0, x0 + ww as i32, h as i32));
        for mut c in local {
            match &mut c {
                Code::Bar { x, y, .. } | Code::Qr { x, y, .. } => {
                    *x = (*x + dx).max(0);
                    *y = (*y + dy).max(0);
                }
            }
            codes.push(c);
        }
    }
    Plan { w, h, text, codes }
}

/// Tem căn chỉnh: khung viền 2 cánh đúng chỗ app sẽ in chữ (có tính cả phần dời chữ).
/// In ra rồi so với tem thật để chỉnh kích thước cuộn / dời chữ.
pub fn frame_plan(s: &PrintSettings) -> Plan {
    let k = s.prn.dots_per_mm();
    let r = &roll_for(&s.tag);
    let w = (r.l * k).round() as usize;
    let h = (r.h * k).round() as usize;
    let mut text = Bitmap::new(w, h);
    let (tx, ty) = total_offset(&s.tag);
    let ox = (tx.max(0.0) * k).round() as i32;
    let oy = (ty * k).round() as i32;
    let inset = (0.3 * k).round() as i32;
    let f = fonts();
    let mut rect = |x0: i32, x1: i32, label: &str| {
        let (x0, x1, y0, y1) = (x0 + inset + ox, x1 - inset + ox, inset + oy, h as i32 - inset + oy);
        for t in 0..2 {
            for x in x0..x1 {
                text.set(x, y0 + t);
                text.set(x, y1 - 1 - t);
            }
            for y in y0..y1 {
                text.set(x0 + t, y);
                text.set(x1 - 1 - t, y);
            }
        }
        let em = (r.h * k * 0.32).min(3.0 * k);
        let tw = text_width(&f.bold, em, label);
        let cx = (x0 + x1) as f32 / 2.0 - tw / 2.0;
        let mut b = Bitmap::new(w, h);
        draw_text(&mut b, &f.bold, em, cx, (y0 + y1) as f32 / 2.0 + em * 0.35, label);
        text.blit(&b, 0, 0, (0, 0, w as i32, h as i32));
    };
    rect(0, (r.wl * k).round() as i32, "TRÁI");
    if r.wr > 0.0 {
        rect((r.x2 * k).round() as i32, ((r.x2 + r.wr) * k).round() as i32, "PHẢI");
    }
    Plan { w, h, text, codes: vec![] }
}

/// Thước đo: vạch mỗi 1 mm, số mỗi 5 mm, đo từ gốc in (không dời).
/// Người dùng đọc số ở khe giữa 2 cánh và ở mép phải đầu tem → app tự tính.
pub fn ruler_plan(s: &PrintSettings) -> Plan {
    let k = s.prn.dots_per_mm();
    let r = &roll_for(&s.tag);
    let w = (r.l * k).round() as usize;
    let h = (r.h * k).round() as usize;
    let mut text = Bitmap::new(w, h);
    let f = fonts();
    let em = (r.h * k * 0.28).min(2.6 * k);
    let n = r.l.floor() as i32;
    for mm in 0..=n {
        let x = (mm as f32 * k).round() as i32;
        let len = if mm % 5 == 0 { 0.4 } else { 0.18 } * h as f32;
        for t in 0..2 {
            for y in 0..len as i32 {
                text.set(x + t, y);
                text.set(x + t, h as i32 - 1 - y); // cả mép dưới
            }
        }
        if mm % 5 == 0 && mm < n {
            let label = mm.to_string();
            let tw = text_width(&f.bold, em, &label);
            let mut b = Bitmap::new(w, h);
            draw_text(&mut b, &f.bold, em, x as f32 - tw / 2.0, h as f32 / 2.0 + em * 0.35, &label);
            text.blit(&b, 0, 0, (0, 0, w as i32, h as i32));
        }
    }
    Plan { w, h, text, codes: vec![] }
}

/// Món mẫu dùng cho in thử và xem trước.
pub fn sample_item(ma: &str) -> Item {
    Item {
        id: 0,
        ma: ma.into(),
        ten: "Nhẫn nữ đính đá CZ".into(),
        loai: "610".into(),
        tong: 1300,
        da: 85,
        cong: 350_000,
        ncc: "KH".into(),
        sl: 1,
        extra: serde_json::Map::new(),
        printed_at: None,
        created_at: String::new(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Item {
        sample_item("000124")
    }

    #[test]
    fn money_format() {
        assert_eq!(money(350000), "350.000");
        assert_eq!(money(0), "0");
        assert_eq!(money(1234567), "1.234.567");
    }

    #[test]
    fn sides_layouts() {
        let s = PrintSettings::default();
        let (l, r) = sides(&s, "LR");
        assert_eq!(l, vec!["shop", "ten", "loai", "tlv", "tl"]);
        assert_eq!(r, vec!["bar", "ma"]);
        let (l, r) = sides(&s, "RL");
        assert_eq!(l, vec!["bar", "ma"]);
        assert_eq!(r.len(), 5);
        let (l, r) = sides(&s, "split");
        assert_eq!(l, vec!["shop", "ten", "loai"]);
        assert_eq!(r, vec!["bar", "tlv", "tl", "ma"]);
        let (l, r) = sides(&s, "one");
        assert_eq!(l.last().unwrap(), "bar");
        assert!(r.is_empty());
    }

    #[test]
    fn line_values() {
        use crate::settings::seg;
        let s = PrintSettings::default();
        let mut it = sample();
        it.tong = 522;
        it.da = 135;
        it.cong = 280_000;
        it.extra.insert("xnsx".into(), "dn ttdanh".into());
        assert_eq!(line_text(&[seg("TTL: ", "tong", "raw"), seg(" h", "da", "raw")], &it, &s), "TTL: 522 h135");
        assert_eq!(line_text(&[seg("TLV: ", "vang", "gon")], &it, &s), "TLV: 3p87");
        assert_eq!(line_text(&[seg("", "loai", ""), seg("   C: ", "cong", "k")], &it, &s), "610   C: 280");
        assert_eq!(line_text(&[seg("NSX: ", "xnsx", "")], &it, &s), "NSX: dn ttdanh");
        assert_eq!(line_text(&[seg("xx vnam", "", "")], &it, &s), "xx vnam");
        // đổi kiểu sang chữ: in chữ đã gõ; đổi về kiểu gốc (f là cách ghi số): in lại số
        it.extra.insert("tong".into(), "hai chỉ".into());
        it.extra.insert("cong".into(), "miễn".into());
        assert_eq!(value_of("tong", "", &it, &s), "hai chỉ");
        assert_eq!(value_of("tong", "raw", &it, &s), "522");
        assert_eq!(value_of("cong", "", &it, &s), "miễn");
        assert_eq!(value_of("cong", "k", &it, &s), "280");
        assert_eq!(code_data(&Line::code("bar", "xnsx"), &it, &s), "dn ttdanh");
        assert_eq!(code_data(&Line::code("bar", "xkhong"), &it, &s), it.ma);
        it.extra.insert("xhot".into(), "0,135".into());
        it.extra.insert("xgia".into(), "1.250.000".into());
        assert_eq!(line_text(&[seg("Hột: ", "xhot", "gon")], &it, &s), "Hột: 1p35");
        assert_eq!(line_text(&[seg("", "xgia", "k")], &it, &s), "1.250");
        assert_eq!(line_text(&[seg("", "xgia", "vnd")], &it, &s), "1.250.000");
        assert_eq!(line_text(&[seg("", "xnsx", "chi")], &it, &s), "dn ttdanh", "chữ không đọc được thì in nguyên");
    }

    #[test]
    fn plan_text_only_two_sides() {
        use crate::settings::seg;
        let mut s = PrintSettings::default();
        s.tag.left = vec![Line::text(vec![seg("", "shop", "")], true, false)];
        s.tag.right = vec![Line::text(vec![seg("", "ten", "")], false, false)];
        let p = plan(&sample(), &s);
        assert!(p.codes.is_empty());
        assert!(!p.text.is_blank());
    }

    #[test]
    fn frame_is_drawn() {
        let mut s = PrintSettings::default();
        s.tag.roll = "custom".into();
        let p = frame_plan(&s);
        assert_eq!((p.w, p.h), (576, 80)); // cả tem 72 × 10 mm ở 8 chấm/mm
        assert!(p.text.get(165, 3)); // viền trên cánh phải (từ 20 mm)
        assert!(!p.text.get(400, 3)); // đuôi không in
        let r = ruler_plan(&s);
        assert!(r.text.get(40, 1)); // vạch 5 mm
        assert!(p.text.get(10, 3)); // viền trên cánh trái
    }

    #[test]
    fn code128_width() {
        assert_eq!(code128_modules("000124"), 11 * 5 + 13);
        assert_eq!(code128_modules("KH-01"), 11 * 7 + 13);
    }

    #[test]
    fn plan_default_tag() {
        let s = PrintSettings::default();
        let p = plan(&sample(), &s);
        assert_eq!((p.w, p.h), (576, 96)); // 72 × 12 mm ở 203 dpi
        assert!(!p.text.is_blank());
        assert_eq!(p.codes.len(), 1);
        match &p.codes[0] {
            Code::Bar {
                x, w, rot, narrow, ..
            } => {
                // mã vạch nằm trong cánh phải (20–40 mm = 160–320 dots)
                assert!(*x >= 160 && x + w <= 320, "x={x} w={w}");
                assert_eq!(*rot, 0);
                assert!(*narrow >= 1);
            }
            _ => panic!(),
        }
    }

    #[test]
    fn plan_rotated_right_wing() {
        let mut s = PrintSettings::default();
        s.tag.rot = true;
        let p = plan(&sample(), &s);
        match &p.codes[0] {
            Code::Bar { rot, x, w, .. } => {
                assert_eq!(*rot, 2);
                assert!(*x >= 160 && x + w <= 320);
            }
            _ => panic!(),
        }
    }

    #[test]
    fn line_limits() {
        assert_eq!(line_limit(12.0), 5);
        assert_eq!(line_limit(10.0), 4);
        assert_eq!(line_limit(15.0), 6);
    }
}

#[cfg(test)]
mod dump {
    /// `cargo test dump_tag -- --ignored`: ghi ảnh tem ra file PBM để xem bằng mắt.
    #[test]
    #[ignore]
    fn dump_tag() {
        use super::*;
        let dir =
            std::env::var("TV_DUMP").unwrap_or_else(|_| std::env::temp_dir().display().to_string());
        for (name, layout, rot, bar) in [
            ("lr", "LR", false, "bar"),
            ("split_rot", "split", true, "qr"),
        ] {
            let mut s = PrintSettings::default();
            s.shop.name = "TIỆM VÀNG KIM HÙNG".into();
            s.tag.builder = false;
            s.tag.layout = layout.into();
            s.tag.rot = rot;
            s.tag.bar = bar.into();
            let p = plan(&sample_item("000124"), &s);
            let mut out = format!("P1\n{} {}\n", p.w, p.h);
            for y in 0..p.h {
                for x in 0..p.w {
                    let code = p.codes.iter().any(|c| match c {
                        Code::Bar {
                            x: cx, y: cy, w, h, ..
                        } => {
                            (x as i32) >= *cx
                                && (x as i32) < cx + w
                                && (y as i32) >= *cy
                                && (y as i32) < cy + h
                        }
                        Code::Qr {
                            x: cx, y: cy, size, ..
                        } => {
                            (x as i32) >= *cx
                                && (x as i32) < cx + size
                                && (y as i32) >= *cy
                                && (y as i32) < cy + size
                        }
                    });
                    out.push(if p.text.get(x, y) || (code && (x + y) % 4 == 0) {
                        '1'
                    } else {
                        '0'
                    });
                }
                out.push('\n');
            }
            std::fs::write(format!("{dir}/tag-{name}.pbm"), out).unwrap();
        }
    }
}
