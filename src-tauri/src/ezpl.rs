//! Sinh lệnh EZPL cho máy in Godex (G500/G530).
//!
//! ⚠ Cú pháp dưới đây theo "GoDEX EZPL Programming Manual" nhưng PHẢI in thử trên
//! máy thật để xác nhận, nhất là: lệnh ảnh `Q` (bit 0 hay 1 là chấm đen — có tuỳ
//! chọn `invert`), lệnh QR `W`, chế độ vạch đen của `^Q`, và gốc toạ độ khi xoay mã.
//! Mẹo: in một tem từ phần mềm cũ bằng "Print to file" để so các giá trị ^Q ^W ^E.

use crate::layout::{Code, Plan};
use crate::render::Bitmap;
use crate::settings::{Prn, Roll};

/// Lệnh tự dò tem (máy chạy vài con tem để đo chiều dài, khe hở).
pub const SENSOR: &[u8] = b"~S,SENSOR\r\n";

fn mm(v: f32) -> String {
    if (v - v.round()).abs() < 0.05 {
        format!("{}", v.round() as i64)
    } else {
        format!("{v:.1}")
    }
}

fn doc_mode(prn: &Prn) -> bool {
    prn.orient == "doc"
}

/// Phần đầu một tem: khổ, độ đậm, tốc độ, số bản…
pub fn header(prn: &Prn, r: &Roll, copies: u32) -> String {
    // "ngang": chiều dài tem nằm ngang đầu in → ^W = dài, ^Q = cao.
    let (width, length) = if doc_mode(prn) {
        (r.h, r.l)
    } else {
        // dời trái: khổ rộng thêm 2×|sx| → máy căn giữa nên gốc in lùi trái |sx|
        (r.l - 2.0 * r.sx, r.h)
    };
    let q = if prn.sensor == "mark" {
        // Vạch đen: thêm hậu tố B (kiểm tra lại với tài liệu EZPL của máy).
        format!("^Q{},{}B", mm(length), mm(r.gap))
    } else {
        format!("^Q{},{}", mm(length), mm(r.gap))
    };
    let mut s = String::new();
    for line in [
        q,
        format!("^W{}", mm(width)),
        format!("^H{}", prn.dark.clamp(0, 19)),
        format!("^P{}", copies.max(1)),
        format!("^S{}", prn.speed.clamp(1, 12)),
        "^AD".into(),
        "^C1".into(),
        format!("^R{}", prn.left),
        "~Q+0".into(),
        "^O0".into(),
        "^D0".into(),
        format!("^E{}", prn.stop),
        "^L".into(),
    ] {
        s.push_str(&line);
        s.push_str("\r\n");
    }
    s
}

/// Gốc toạ độ cho lệnh mã khi xoay (quy ước: máy xoay quanh điểm x,y theo chiều kim đồng hồ).
/// (x, y, w, h) là khung nhìn thấy trong toạ độ máy in.
pub fn origin(x: i32, y: i32, w: i32, h: i32, rot: u8) -> (i32, i32) {
    match rot % 4 {
        0 => (x, y),
        1 => (x + w, y),
        2 => (x + w, y + h),
        _ => (x, y + h),
    }
}

/// Đổi một khung từ toạ độ tem sang toạ độ máy in.
/// Chế độ "doc": tem xoay 90° theo chiều kim đồng hồ, (tx, ty) → (H − ty, tx).
fn to_printer(
    doc: bool,
    tag_h: i32,
    x: i32,
    y: i32,
    w: i32,
    h: i32,
    rot: u8,
) -> (i32, i32, i32, i32, u8) {
    if doc {
        (tag_h - y - h, x, h, w, (rot + 1) % 4)
    } else {
        (x, y, w, h, rot)
    }
}

fn code_cmd(c: &Code, doc: bool, tag_h: i32) -> Vec<u8> {
    match c {
        Code::Bar {
            x,
            y,
            w,
            h,
            narrow,
            rot,
            data,
        } => {
            let (px, py, pw, ph, pr) = to_printer(doc, tag_h, *x, *y, *w, *h, *rot);
            let (ox, oy) = origin(px, py, pw, ph, pr);
            // BQ = Code 128 tự chọn bộ mã: BQ,x,y,hẹp,rộng,cao,xoay,in_chữ,dữ_liệu
            format!(
                "BQ,{},{},{},{},{},{},0,{}\r\n",
                ox.max(0),
                oy.max(0),
                narrow,
                narrow * 2,
                h,
                pr,
                data
            )
            .into_bytes()
        }
        Code::Qr {
            x,
            y,
            size,
            mul,
            rot,
            data,
        } => {
            let (px, py, pw, ph, pr) = to_printer(doc, tag_h, *x, *y, *size, *size, *rot);
            let (ox, oy) = origin(px, py, pw, ph, pr);
            // W x,y,chế độ,kiểu,sửa lỗi,mask,độ lớn,độ dài,xoay rồi xuống dòng dữ liệu
            format!(
                "W{},{},2,2,M,8,{},{},{}\r\n{}\r\n",
                ox.max(0),
                oy.max(0),
                mul,
                data.len(),
                pr,
                data
            )
            .into_bytes()
        }
    }
}

/// Lệnh ảnh: Qx,y,số_byte_mỗi_hàng,số_hàng rồi dữ liệu nhị phân.
fn bitmap_cmd(x: usize, y: usize, bm: &Bitmap, prn: &Prn, preview: bool) -> Vec<u8> {
    let (wb, data) = bm.pack(!prn.invert);
    let mut out = format!("Q{},{},{},{}\r\n", x, y, wb, bm.h).into_bytes();
    if preview {
        out.extend_from_slice(
            format!(
                "… {} byte ảnh chữ ({}×{} chấm) …\r\n",
                data.len(),
                bm.w,
                bm.h
            )
            .as_bytes(),
        );
    } else {
        out.extend_from_slice(&data);
        out.extend_from_slice(b"\r\n");
    }
    out
}

/// Toàn bộ lệnh cho một món (một mẫu tem, in `copies` bản).
/// `preview` = true thì thay dữ liệu ảnh bằng dòng mô tả để hiện cho người dùng xem.
pub fn label(plan: &Plan, prn: &Prn, r: &Roll, copies: u32, preview: bool) -> Vec<u8> {
    let doc = doc_mode(prn);
    let mut out = header(prn, r, copies).into_bytes();
    let text = if doc {
        plan.text.rotate90cw()
    } else {
        plan.text.clone()
    };
    if let Some((x, y, bm)) = text.trim() {
        out.extend(bitmap_cmd(x, y, &bm, prn, preview));
    }
    for c in &plan.codes {
        out.extend(code_cmd(c, doc, plan.h as i32));
    }
    out.extend_from_slice(b"E\r\n");
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::settings::{roll, PrintSettings};

    #[test]
    fn header_default() {
        let prn = Prn::default();
        let h = header(&prn, roll("r1"), 2);
        assert!(h.starts_with("^Q12,3\r\n^W72\r\n^H10\r\n^P2\r\n^S3\r\n"));
        assert!(h.contains("^E12\r\n"));
        assert!(h.ends_with("^L\r\n"));
    }

    #[test]
    fn header_doc_and_mark() {
        let prn = Prn {
            orient: "doc".into(),
            sensor: "mark".into(),
            dark: 25,
            ..Default::default()
        };
        let h = header(&prn, roll("r3"), 0);
        assert!(h.starts_with("^Q90,3B\r\n^W15\r\n^H19\r\n^P1\r\n"), "{h}");
    }

    #[test]
    fn origins() {
        assert_eq!(origin(10, 20, 100, 30, 0), (10, 20));
        assert_eq!(origin(10, 20, 100, 30, 1), (110, 20));
        assert_eq!(origin(10, 20, 100, 30, 2), (110, 50));
        assert_eq!(origin(10, 20, 100, 30, 3), (10, 50));
    }

    #[test]
    fn doc_transform() {
        // tem cao 96: khung (0,0,10,20) → x = 96-0-20 = 76, y = 0, w=20, h=10, xoay 1
        assert_eq!(to_printer(true, 96, 0, 0, 10, 20, 0), (76, 0, 20, 10, 1));
        assert_eq!(to_printer(true, 96, 5, 6, 10, 20, 2).4, 3);
        assert_eq!(to_printer(false, 96, 5, 6, 10, 20, 2), (5, 6, 10, 20, 2));
    }

    #[test]
    fn full_label() {
        let s = PrintSettings::default();
        let it = crate::layout::sample_item("000124");
        let p = crate::layout::plan(&it, &s);
        let r = &crate::settings::roll_for(&s.tag);
        let bytes = label(&p, &s.prn, r, 1, false);
        let txt = String::from_utf8_lossy(&bytes);
        assert!(txt.starts_with("^Q12,3"));
        assert!(txt.contains("\r\n^L\r\nQ"));
        assert!(txt.contains("BQ,"));
        assert!(txt.contains(",0,000124\r\n"));
        assert!(txt.ends_with("E\r\n"));

        let prev = String::from_utf8(label(&p, &s.prn, r, 1, true)).unwrap();
        assert!(prev.contains("byte ảnh chữ"));
    }

    #[test]
    fn qr_label() {
        let mut s = PrintSettings::default();
        s.tag.right[0] = crate::settings::Line::code("qr", "ma");
        let it = crate::layout::sample_item("000124");
        let p = crate::layout::plan(&it, &s);
        let prev = String::from_utf8(label(&p, &s.prn, roll("r1"), 1, true)).unwrap();
        assert!(prev.contains(",2,2,M,8,"), "{prev}");
        assert!(prev.contains("\r\n000124\r\n"));
    }
}
