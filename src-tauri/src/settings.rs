//! Cài đặt app. Lưu trong bảng `settings(key, value_json)`, mỗi mục một key:
//! `shop`, `tag`, `prn` (phần Rust cần để in) và `ui`, `cols` (chỉ giao diện dùng).

use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;

/// Loại cuộn tem cài sẵn. Kích thước tính bằng mm.
#[derive(Clone, Debug, Serialize)]
pub struct Roll {
    pub id: &'static str,
    pub name: &'static str,
    pub sub: &'static str,
    /// Chiều dài cả con tem (2 cánh + đuôi).
    #[serde(rename = "L")]
    pub l: f32,
    /// Chiều cao tem.
    #[serde(rename = "H")]
    pub h: f32,
    /// Bề rộng cánh trái / cánh phải (phần in được).
    pub wl: f32,
    pub wr: f32,
    /// Khe hở giữa 2 con tem trên cuộn.
    pub gap: f32,
}

pub const ROLLS: &[Roll] = &[
    Roll {
        id: "r1",
        name: "Đuôi chuột 72 × 12",
        sub: "Nhẫn, bông tai",
        l: 72.0,
        h: 12.0,
        wl: 30.0,
        wr: 30.0,
        gap: 3.0,
    },
    Roll {
        id: "r2",
        name: "Tem nhẫn nhỏ 60 × 10",
        sub: "Nhẫn nhỏ, mặt dây",
        l: 60.0,
        h: 10.0,
        wl: 25.0,
        wr: 25.0,
        gap: 2.0,
    },
    Roll {
        id: "r3",
        name: "Tem lớn 90 × 15",
        sub: "Dây chuyền, vòng, lắc",
        l: 90.0,
        h: 15.0,
        wl: 38.0,
        wr: 38.0,
        gap: 3.0,
    },
];

pub fn roll(id: &str) -> &'static Roll {
    ROLLS.iter().find(|r| r.id == id).unwrap_or(&ROLLS[0])
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Shop {
    pub name: String,
    pub sub: String,
    pub prefix: String,
    pub next: i64,
    pub digits: u32,
}

impl Default for Shop {
    fn default() -> Self {
        Shop {
            name: "TIỆM VÀNG".into(),
            sub: String::new(),
            prefix: String::new(),
            next: 1,
            digits: 6,
        }
    }
}

impl Shop {
    pub fn code_of(&self, n: i64) -> String {
        format!("{}{:0width$}", self.prefix, n, width = self.digits as usize)
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Tag {
    pub roll: String,
    /// "bar" | "qr" | "none"
    pub bar: String,
    /// Các thông tin in: shop, sub, ten, loai, tlv, tl, da, cong, ncc, ma
    pub show: Vec<String>,
    /// "LR" | "RL" | "split" | "one"
    pub layout: String,
    /// Lật ngược (180°) mặt phải.
    pub rot: bool,
    /// Hệ số cỡ chữ: 0.85 / 1 / 1.15
    pub size: f32,
    /// Cách ghi trọng lượng trên tem: cpl | full | chi
    pub wfmt: String,
    /// Dời chữ (mm), dương = sang phải / xuống.
    pub ox: f32,
    pub oy: f32,
}

impl Default for Tag {
    fn default() -> Self {
        Tag {
            roll: "r1".into(),
            bar: "bar".into(),
            show: ["shop", "ten", "loai", "tlv", "tl", "ma"]
                .map(String::from)
                .to_vec(),
            layout: "LR".into(),
            rot: false,
            size: 1.0,
            wfmt: "cpl".into(),
            ox: 0.0,
            oy: 0.0,
        }
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Prn {
    /// Tên máy in trong Windows. Rỗng = tự chọn máy Godex đầu tiên.
    pub name: String,
    /// "gap" (khe hở) | "mark" (vạch đen)
    pub sensor: String,
    /// Độ đậm ^H 1–19
    pub dark: u32,
    /// Tốc độ ^S 2–6
    pub speed: u32,
    /// Cuộn nào đã dò tem.
    pub sensed: BTreeMap<String, bool>,
    /// 203 hoặc 300
    pub dpi: u32,
    /// "ngang": chiều dài tem nằm ngang đầu in (^W = dài, ^Q = cao).
    /// "doc": chiều dài tem chạy theo hướng giấy (^Q = dài, ^W = cao), nội dung xoay 90°.
    pub orient: String,
    /// Đảo bit ảnh (EZPL lệnh Q: tuỳ đời máy 0 hay 1 là chấm đen).
    pub invert: bool,
    /// Vị trí dừng ^E (mm).
    pub stop: u32,
    /// Lề trái ^R (dots).
    pub left: u32,
}

impl Default for Prn {
    fn default() -> Self {
        Prn {
            name: String::new(),
            sensor: "gap".into(),
            dark: 10,
            speed: 3,
            sensed: BTreeMap::new(),
            dpi: 203,
            orient: "ngang".into(),
            invert: false,
            stop: 12,
            left: 0,
        }
    }
}

impl Prn {
    pub fn dots_per_mm(&self) -> f32 {
        if self.dpi >= 300 {
            12.0
        } else {
            8.0
        }
    }
}

/// Một cột của bảng nhập.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
pub struct ColCfg {
    pub k: String,
    pub l: String,
    pub w: f32,
    pub on: bool,
}

/// Cột mặc định: (khoá, tên, độ rộng, bật).
pub const DEFAULT_COLS: &[(&str, &str, f32, bool)] = &[
    ("ma", "Mã", 118.0, true),
    ("ten", "Tên món", 175.0, true),
    ("loai", "Loại vàng", 95.0, true),
    ("tong", "TL tổng (chỉ)", 120.0, true),
    ("da", "TL đá (chỉ)", 105.0, true),
    ("vang", "TL vàng", 115.0, true),
    ("cong", "Tiền công", 115.0, true),
    ("ncc", "NCC", 75.0, true),
    ("sl", "Số tem", 72.0, true),
    ("ghichu", "Ghi chú", 190.0, false),
];

pub fn default_col_width(k: &str) -> f32 {
    DEFAULT_COLS
        .iter()
        .find(|c| c.0 == k)
        .map(|c| c.2)
        .unwrap_or(130.0)
}

/// Cài đặt giao diện.
#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default)]
pub struct Ui {
    /// Cỡ chữ 13–24
    pub fs: f32,
    /// Độ cao dòng: "gon" | "vua" | "rong"
    pub dens: String,
    /// Cách ghi trọng lượng trong bảng
    pub wfmt: String,
    /// Bộ lọc khi mở app: all | no | yes
    pub tab: String,
    /// Thư mục sao lưu thứ 2
    pub backup2: String,
    pub cols: Vec<ColCfg>,
}

impl Default for Ui {
    fn default() -> Self {
        Ui {
            fs: 17.0,
            dens: "vua".into(),
            wfmt: "cpl".into(),
            tab: "all".into(),
            backup2: String::new(),
            cols: vec![],
        }
    }
}

impl Ui {
    /// Ghép cột đã lưu với cột mặc định (cột mới thêm vào bản sau vẫn hiện ra).
    pub fn normalized_cols(&self) -> Vec<ColCfg> {
        let mut out: Vec<ColCfg> = vec![];
        for c in &self.cols {
            if c.k.is_empty() || out.iter().any(|o| o.k == c.k) {
                continue;
            }
            let mut c = c.clone();
            if c.k == "ma" || c.k == "tong" {
                c.on = true;
            }
            c.w = c.w.clamp(60.0, 600.0);
            out.push(c);
        }
        for (k, l, w, on) in DEFAULT_COLS {
            if !out.iter().any(|o| o.k == *k) {
                out.push(ColCfg {
                    k: k.to_string(),
                    l: l.to_string(),
                    w: *w,
                    on: *on,
                });
            }
        }
        out
    }
}

/// Toàn bộ cài đặt phần Rust dùng tới.
#[derive(Clone, Debug, Default)]
pub struct PrintSettings {
    pub shop: Shop,
    pub tag: Tag,
    pub prn: Prn,
}

/// Các khoá cài đặt được phép lưu. `ui` và `cols` do giao diện quản lý.
pub const KNOWN_KEYS: &[&str] = &["shop", "tag", "prn", "ui", "cols"];

/// Kiểm tra giá trị hợp lệ trước khi lưu (với các key Rust dùng).
pub fn validate(key: &str, v: &serde_json::Value) -> Result<(), String> {
    let r = match key {
        "shop" => serde_json::from_value::<Shop>(v.clone()).map(|_| ()),
        "tag" => serde_json::from_value::<Tag>(v.clone()).map(|_| ()),
        "prn" => serde_json::from_value::<Prn>(v.clone()).map(|_| ()),
        "ui" | "cols" => Ok(()),
        _ => return Err(format!("Cài đặt không hợp lệ: {key}")),
    };
    r.map_err(|e| format!("Cài đặt “{key}” sai dạng: {e}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn code_generation() {
        let s = Shop {
            prefix: "KH-".into(),
            next: 125,
            digits: 6,
            ..Default::default()
        };
        assert_eq!(s.code_of(125), "KH-000125");
        let s = Shop {
            prefix: "".into(),
            digits: 4,
            ..Default::default()
        };
        assert_eq!(s.code_of(7), "0007");
        assert_eq!(s.code_of(123456), "123456");
    }

    #[test]
    fn partial_json_gets_defaults() {
        let t: Tag = serde_json::from_str(r#"{"layout":"RL"}"#).unwrap();
        assert_eq!(t.layout, "RL");
        assert_eq!(t.bar, "bar");
        assert!(!t.rot);
    }

    #[test]
    fn validate_keys() {
        assert!(validate("tag", &serde_json::json!({"layout": "RL"})).is_ok());
        assert!(validate("tag", &serde_json::json!({"rot": "x"})).is_err());
        assert!(validate("ui", &serde_json::json!({"fs": 16})).is_ok());
        assert!(validate("khac", &serde_json::json!(1)).is_err());
        assert_eq!(KNOWN_KEYS.len(), 5);
    }

    #[test]
    fn cols_merge_defaults() {
        let u = Ui {
            cols: vec![
                ColCfg {
                    k: "ten".into(),
                    l: "Tên".into(),
                    w: 999.0,
                    on: true,
                },
                ColCfg {
                    k: "ma".into(),
                    l: "Mã".into(),
                    w: 100.0,
                    on: false,
                },
                ColCfg {
                    k: "xsize".into(),
                    l: "Size".into(),
                    w: 80.0,
                    on: true,
                },
            ],
            ..Default::default()
        };
        let c = u.normalized_cols();
        assert_eq!(c[0].k, "ten");
        assert_eq!(c[0].w, 600.0);
        assert!(c[1].on, "cột Mã luôn bật");
        assert_eq!(c[2].k, "xsize");
        assert_eq!(c.len(), 3 + DEFAULT_COLS.len() - 2);
    }
}
