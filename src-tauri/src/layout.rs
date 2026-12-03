//! Bố cục con tem theo cài đặt Mẫu tem (giống bản xem trước trong giao diện).
//!
//! Toạ độ "tem": x theo chiều dài tem (trái → phải), y theo chiều cao (trên → dưới),
//! đơn vị điểm in (dots). Chữ được vẽ vào một ảnh; mã vạch / QR để máy in tự vẽ.

use crate::db::Item;
use crate::render::{draw_text, fonts, text_width, Bitmap};
use crate::settings::{roll, PrintSettings};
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

/// Chia thông tin ra 2 mặt. Trả về (trái, phải); mục "bar"/"qr" là mã.
pub fn sides(s: &PrintSettings, layout: &str) -> (Vec<String>, Vec<String>) {
    let t = &s.tag;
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

fn field_text(key: &str, it: &Item, s: &PrintSettings) -> String {
    let f = WFmt::from_key(&s.tag.wfmt);
    let w = |m: i64, empty: &str| {
        if m > 0 {
            fmt_w(m, f)
        } else {
            empty.to_string()
        }
    };
    match key {
        "shop" => s.shop.name.clone(),
        "sub" => s.shop.sub.clone(),
        "ten" => it.ten.clone(),
        "loai" => it.loai.clone(),
        "tlv" => format!("TLV: {}", w(it.vang(), "—")),
        "tl" => format!("TL: {}", w(it.tong, "—")),
        "da" => format!("Đá: {}", w(it.da, "0")),
        "cong" => format!("Công: {}", money(it.cong)),
        "ncc" => format!("NCC: {}", it.ncc),
        "ma" => it.ma.clone(),
        _ => String::new(),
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
    plan_with(it, s, s.prn.dots_per_mm(), &s.tag.layout)
}

/// Bố cục ở độ phân giải `k` chấm/mm với cách xếp 2 mặt `layout` (dùng cho xem trước).
pub fn plan_with(it: &Item, s: &PrintSettings, k: f32, layout: &str) -> Plan {
    let r = roll(&s.tag.roll);
    let w = (r.l * k).round() as usize;
    let h = (r.h * k).round() as usize;
    let hf = h as f32;
    let mut text = Bitmap::new(w, h);
    let mut codes = vec![];
    let (left, right) = sides(s, layout);
    let units_of = |v: &[String]| {
        v.iter()
            .map(|x| if x == "bar" || x == "qr" { 2 } else { 1 })
            .sum::<usize>()
    };
    let f = fonts();
    let ox = s.tag.ox * k;
    let oy = s.tag.oy * k;

    for (is_right, fields, x0_mm, w_mm) in
        [(false, &left, 0.0, r.wl), (true, &right, r.l - r.wr, r.wr)]
    {
        if fields.is_empty() {
            continue;
        }
        let ww = (w_mm * k).round() as usize;
        let wwf = ww as f32;
        let mut wing = Bitmap::new(ww, h);
        let mut local: Vec<Code> = vec![];

        let pad = 0.9 * k;
        let avail = wwf - 2.0 * pad;
        let units = units_of(fields);
        let u = (hf - 2.0 * pad) / units.max(3) as f32;
        let sz = (u * 0.8).min(3.4 * k) * s.tag.size;
        let mut y = pad + ((hf - 2.0 * pad) - u * units as f32) / 2.0;

        for key in fields.iter() {
            match key.as_str() {
                "bar" => {
                    let modules = code128_modules(&it.ma);
                    let narrow = ((avail / modules as f32).floor() as u32).clamp(1, 3);
                    local.push(Code::Bar {
                        x: pad.round() as i32,
                        y: (y + u * 0.08).round() as i32,
                        w: (modules * narrow) as i32,
                        h: (u * 2.0 * 0.82).round().max(8.0) as i32,
                        narrow,
                        rot: 0,
                        data: it.ma.clone(),
                    });
                    y += u * 2.0;
                }
                "qr" => {
                    let side = (u * 2.0 * 0.92).min(avail);
                    let mul = ((side / 21.0).floor() as u32).max(1);
                    local.push(Code::Qr {
                        x: pad.round() as i32,
                        y: (y + u * 0.04).round() as i32,
                        size: (21 * mul) as i32,
                        mul,
                        rot: 0,
                        data: it.ma.clone(),
                    });
                    y += u * 2.0;
                }
                key => {
                    let bold = matches!(key, "shop" | "loai" | "tlv" | "ma");
                    let font = if bold { &f.bold } else { &f.medium };
                    let s0 = field_text(key, it, s);
                    let mut em = if key == "loai" { sz * 1.1 } else { sz };
                    // Chữ dài tự thu nhỏ cho vừa cánh tem.
                    let tw = text_width(font, em, &s0);
                    if tw > avail && tw > 0.0 {
                        em *= avail / tw;
                    }
                    draw_text(&mut wing, font, em, pad, y + u * 0.78, &s0);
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
                // mã vạch nằm trong cánh phải (từ 42 mm = 336 dots)
                assert!(*x >= 336 && x + w <= 576, "x={x} w={w}");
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
                assert!(*x >= 336 && x + w <= 576);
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
