//! Vẽ chữ tiếng Việt thành ảnh đen trắng (1 bit) để gửi bằng lệnh đồ hoạ EZPL.
//! Font trong máy in không đủ dấu nên chữ luôn được vẽ trong app.

use ab_glyph::{point, Font, FontRef, GlyphId, PxScale, ScaleFont};
use std::sync::OnceLock;

static MEDIUM: &[u8] = include_bytes!("../../src/fonts/BeVietnamPro-Medium.ttf");
static BOLD: &[u8] = include_bytes!("../../src/fonts/BeVietnamPro-Bold.ttf");

pub struct Fonts {
    pub medium: FontRef<'static>,
    pub bold: FontRef<'static>,
}

pub fn fonts() -> &'static Fonts {
    static F: OnceLock<Fonts> = OnceLock::new();
    F.get_or_init(|| Fonts {
        medium: FontRef::try_from_slice(MEDIUM).expect("font Medium hỏng"),
        bold: FontRef::try_from_slice(BOLD).expect("font Bold hỏng"),
    })
}

/// Ảnh 1 bit, mỗi điểm 1 byte (true = chấm đen). Gốc toạ độ ở góc trên trái.
#[derive(Clone, Debug, PartialEq)]
pub struct Bitmap {
    pub w: usize,
    pub h: usize,
    pub px: Vec<bool>,
}

impl Bitmap {
    pub fn new(w: usize, h: usize) -> Self {
        Bitmap {
            w,
            h,
            px: vec![false; w * h],
        }
    }

    pub fn get(&self, x: usize, y: usize) -> bool {
        self.px[y * self.w + x]
    }

    pub fn set(&mut self, x: i32, y: i32) {
        if x >= 0 && y >= 0 && (x as usize) < self.w && (y as usize) < self.h {
            self.px[y as usize * self.w + x as usize] = true;
        }
    }

    #[cfg(test)]
    pub fn is_blank(&self) -> bool {
        !self.px.iter().any(|&b| b)
    }

    /// Chép `src` vào vị trí (dx, dy), chỉ trong khung cắt [cx0, cx1) × [cy0, cy1).
    pub fn blit(&mut self, src: &Bitmap, dx: i32, dy: i32, clip: (i32, i32, i32, i32)) {
        let (cx0, cy0, cx1, cy1) = clip;
        for y in 0..src.h {
            for x in 0..src.w {
                if src.get(x, y) {
                    let tx = dx + x as i32;
                    let ty = dy + y as i32;
                    if tx >= cx0 && tx < cx1 && ty >= cy0 && ty < cy1 {
                        self.set(tx, ty);
                    }
                }
            }
        }
    }

    pub fn rotate180(&self) -> Bitmap {
        let mut px = self.px.clone();
        px.reverse();
        Bitmap {
            w: self.w,
            h: self.h,
            px,
        }
    }

    /// Xoay 90° theo chiều kim đồng hồ.
    pub fn rotate90cw(&self) -> Bitmap {
        let (nw, nh) = (self.h, self.w);
        let mut out = Bitmap::new(nw, nh);
        for ny in 0..nh {
            for nx in 0..nw {
                // điểm mới (nx, ny) lấy từ điểm cũ (x = ny, y = h - 1 - nx)
                if self.get(ny, self.h - 1 - nx) {
                    out.px[ny * nw + nx] = true;
                }
            }
        }
        out
    }

    /// Cắt bỏ phần trắng xung quanh. Trả về (x, y, ảnh đã cắt), None nếu trắng hết.
    pub fn trim(&self) -> Option<(usize, usize, Bitmap)> {
        let (mut x0, mut y0, mut x1, mut y1) = (usize::MAX, usize::MAX, 0, 0);
        for y in 0..self.h {
            for x in 0..self.w {
                if self.get(x, y) {
                    x0 = x0.min(x);
                    y0 = y0.min(y);
                    x1 = x1.max(x);
                    y1 = y1.max(y);
                }
            }
        }
        if x0 == usize::MAX {
            return None;
        }
        let (w, h) = (x1 - x0 + 1, y1 - y0 + 1);
        let mut out = Bitmap::new(w, h);
        for y in 0..h {
            for x in 0..w {
                out.px[y * w + x] = self.get(x0 + x, y0 + y);
            }
        }
        Some((x0, y0, out))
    }

    /// Đóng gói thành byte: mỗi hàng ceil(w/8) byte, bit cao = điểm bên trái.
    /// `black_is_one` = true: bit 1 là chấm đen.
    pub fn pack(&self, black_is_one: bool) -> (usize, Vec<u8>) {
        let wb = self.w.div_ceil(8);
        let mut out = vec![0u8; wb * self.h];
        for y in 0..self.h {
            for x in 0..self.w {
                if self.get(x, y) {
                    out[y * wb + x / 8] |= 0x80 >> (x % 8);
                }
            }
        }
        if !black_is_one {
            for b in out.iter_mut() {
                *b = !*b;
            }
            // bit thừa cuối hàng để trắng
            let pad = wb * 8 - self.w;
            if pad > 0 {
                let mask = (1u8 << pad) - 1;
                for y in 0..self.h {
                    out[y * wb + wb - 1] |= mask;
                }
            }
        }
        (wb, out)
    }
}

/// Đổi cỡ chữ "em" (giống font-size CSS) sang PxScale của ab_glyph.
fn scale_for(font: &FontRef, em_px: f32) -> PxScale {
    let upem = font.units_per_em().unwrap_or(1000.0);
    PxScale::from(em_px * font.height_unscaled() / upem)
}

/// Bề rộng chuỗi (điểm ảnh) khi in với cỡ chữ em_px.
pub fn text_width(font: &FontRef, em_px: f32, s: &str) -> f32 {
    let sf = font.as_scaled(scale_for(font, em_px));
    let mut w = 0.0;
    let mut prev: Option<GlyphId> = None;
    for ch in s.chars() {
        let g = sf.glyph_id(ch);
        if let Some(p) = prev {
            w += sf.kern(p, g);
        }
        w += sf.h_advance(g);
        prev = Some(g);
    }
    w
}

/// Vẽ chuỗi, `baseline` là toạ độ y của đường chân chữ.
pub fn draw_text(bm: &mut Bitmap, font: &FontRef, em_px: f32, x: f32, baseline: f32, s: &str) {
    draw_text_sx(bm, font, em_px, 1.0, x, baseline, s)
}

/// Như `draw_text`, nhưng ép bề ngang chữ theo tỉ lệ `sx` (chữ dài mà vẫn giữ chiều cao).
pub fn draw_text_sx(bm: &mut Bitmap, font: &FontRef, em_px: f32, sx: f32, x: f32, baseline: f32, s: &str) {
    let mut scale = scale_for(font, em_px);
    scale.x *= sx;
    let sf = font.as_scaled(scale);
    let mut caret = x;
    let mut prev: Option<GlyphId> = None;
    for ch in s.chars() {
        let gid = sf.glyph_id(ch);
        if let Some(p) = prev {
            caret += sf.kern(p, gid);
        }
        let glyph = gid.with_scale_and_position(scale, point(caret, baseline));
        caret += sf.h_advance(gid);
        prev = Some(gid);
        if let Some(o) = font.outline_glyph(glyph) {
            let b = o.px_bounds();
            o.draw(|gx, gy, c| {
                if c >= 0.5 {
                    bm.set(b.min.x as i32 + gx as i32, b.min.y as i32 + gy as i32);
                }
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn draws_vietnamese_text() {
        let f = fonts();
        let mut bm = Bitmap::new(200, 40);
        draw_text(&mut bm, &f.bold, 24.0, 2.0, 30.0, "Nhẫn vàng 610 – đá");
        assert!(!bm.is_blank());
        let w = text_width(&f.bold, 24.0, "Nhẫn vàng");
        assert!(w > 50.0 && w < 200.0, "w={w}");
        // Có glyph cho chữ có dấu
        assert_ne!(f.bold.glyph_id('ẫ').0, 0);
        assert_ne!(f.medium.glyph_id('ự').0, 0);
    }

    #[test]
    fn pack_bits() {
        let mut bm = Bitmap::new(10, 2);
        bm.set(0, 0);
        bm.set(9, 1);
        let (wb, d) = bm.pack(true);
        assert_eq!(wb, 2);
        assert_eq!(d, vec![0x80, 0x00, 0x00, 0x40]);
        let (_, d) = bm.pack(false);
        assert_eq!(d, vec![0x7F, 0xFF, 0xFF, 0xBF]);
    }

    #[test]
    fn rotations_and_trim() {
        let mut bm = Bitmap::new(3, 2);
        bm.set(0, 0);
        let r = bm.rotate180();
        assert!(r.get(2, 1));
        let c = bm.rotate90cw();
        assert_eq!((c.w, c.h), (2, 3));
        assert!(c.get(1, 0));
        let mut t = Bitmap::new(10, 10);
        t.set(3, 4);
        t.set(5, 6);
        let (x, y, tb) = t.trim().unwrap();
        assert_eq!((x, y, tb.w, tb.h), (3, 4, 3, 3));
        assert!(Bitmap::new(4, 4).trim().is_none());
    }
}
