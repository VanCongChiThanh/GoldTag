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
    /// Từ mép trái tem tới mép trái cánh phải.
    pub x2: f32,
    /// Khe hở giữa 2 con tem trên cuộn.
    pub gap: f32,
    /// Dời sang trái ở phía máy in (mm, ≤ 0): báo khổ ^W rộng hơn để gốc in lùi sang trái
    /// (máy Godex căn giữa tem theo ^W). Lấy từ "Dời ngang" khi số âm.
    pub sx: f32,
    /// Độ dời có sẵn của loại cuộn (mm), đo trên máy thật. "Dời ngang/dọc" cộng thêm vào.
    pub dx: f32,
    pub dy: f32,
}

pub const ROLLS: &[Roll] = &[
    Roll {
        id: "r1",
        name: "Tem 72 × 12",
        sub: "Nhẫn, bông tai",
        l: 72.0,
        h: 12.0,
        wl: 20.0,
        wr: 20.0,
        x2: 20.0,
        gap: 3.0,
        sx: 0.0,
        dx: -5.0,
        dy: -1.0,
    },
    Roll {
        id: "r2",
        name: "Tem 60 × 10",
        sub: "Nhẫn nhỏ, mặt dây",
        l: 60.0,
        h: 10.0,
        wl: 17.0,
        wr: 17.0,
        x2: 17.0,
        gap: 2.0,
        sx: 0.0,
        dx: 0.0,
        dy: 0.0,
    },
    Roll {
        id: "r3",
        name: "Tem 90 × 15",
        sub: "Dây chuyền, vòng, lắc",
        l: 90.0,
        h: 15.0,
        wl: 25.0,
        wr: 25.0,
        x2: 25.0,
        gap: 3.0,
        sx: 0.0,
        dx: 0.0,
        dy: 0.0,
    },
];

pub fn roll(id: &str) -> &'static Roll {
    ROLLS.iter().find(|r| r.id == id).unwrap_or(&ROLLS[0])
}

/// Cuộn tem của tiệm, tự đo bằng thước (mm). Dùng khi `tag.roll == "custom"`.
#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct CustomRoll {
    /// Chiều cao tem.
    pub h: f32,
    /// Chiều dài cả con tem, tính cả đuôi (máy in cần để căn giữa đúng).
    pub l: f32,
    /// Chiều dài phần đầu tem (chỗ in chữ). Gập đôi: nửa trái + nửa phải.
    pub head: f32,
    /// Khe hở giữa 2 con tem trên cuộn.
    pub gap: f32,
}

impl Default for CustomRoll {
    fn default() -> Self {
        CustomRoll { h: 10.0, l: 72.0, head: 40.0, gap: 2.0 }
    }
}

/// Kích thước cuộn đang dùng (cuộn cài sẵn, hoặc cuộn tự đo của tiệm).
/// Cuộn tự đo: phần đầu tem chia đôi thành cánh trái / cánh phải, đuôi không in.
pub fn roll_for(t: &Tag) -> Roll {
    if t.roll != "custom" {
        let r = roll(&t.roll);
        return Roll { sx: (r.dx + t.ox).clamp(-30.0, 0.0), ..r.clone() };
    }
    let sx = t.ox.clamp(-30.0, 0.0);
    let c = &t.cust;
    let l = c.l.clamp(10.0, 200.0);
    let half = c.head.clamp(8.0, l) / 2.0;
    Roll {
        id: "custom",
        name: "Tem của tiệm (tự đo)",
        sub: "",
        l,
        h: c.h.clamp(4.0, 40.0),
        wl: half,
        wr: half,
        x2: half,
        gap: c.gap.clamp(0.0, 15.0),
        sx,
        dx: 0.0,
        dy: 0.0,
    }
}

/// Tổng độ dời (mm) = độ dời có sẵn của cuộn + "Dời ngang/dọc" người dùng chỉnh thêm.
pub fn total_offset(t: &Tag) -> (f32, f32) {
    let r = roll_for(t);
    (r.dx + t.ox, r.dy + t.oy)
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

/// Một phần trong dòng chữ của tem: chữ đứng trước + giá trị một thành phần.
#[derive(Clone, Debug, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct Seg {
    /// Khoá thành phần: ma, ten, loai, tong, da, vang, cong, ncc, sl, shop, sub,
    /// khoá cột tự thêm (trong `extra`), hoặc rỗng = chỉ có chữ.
    pub k: String,
    /// Chữ đứng trước giá trị, vd "TTL: ". Giữ nguyên dấu cách.
    pub pre: String,
    /// Chữ đứng sau giá trị, vd " chỉ". Giữ nguyên dấu cách.
    pub post: String,
    /// Cách ghi: trọng lượng cpl|full|chi|raw|gon; tiền vnd|k (tiền công: khác "k" = đầy đủ).
    pub f: String,
}

/// Một dòng trên một mặt tem: dòng chữ (ghép nhiều phần) hoặc mã vạch / QR.
#[derive(Clone, Debug, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct Line {
    pub segs: Vec<Seg>,
    pub bold: bool,
    /// Chữ to hơn các dòng khác một chút.
    pub big: bool,
    /// "" = dòng chữ, "bar" = mã vạch, "qr" = mã QR.
    pub code: String,
    /// Thành phần dùng làm nội dung mã (mặc định: mã hàng).
    pub src: String,
}

impl Line {
    pub fn text(segs: Vec<Seg>, bold: bool, big: bool) -> Line {
        Line { segs, bold, big, ..Default::default() }
    }
    pub fn code(kind: &str, src: &str) -> Line {
        Line { code: kind.into(), src: src.into(), ..Default::default() }
    }
    pub fn is_code(&self) -> bool {
        self.code == "bar" || self.code == "qr"
    }
}

/// Một mẫu tem đã lưu (tiệm có thể có nhiều mẫu, chọn một mẫu đang dùng).
#[derive(Clone, Debug, Serialize, Deserialize, Default, PartialEq)]
#[serde(default)]
pub struct TplDef {
    pub id: String,
    pub name: String,
    pub left: Vec<Line>,
    pub right: Vec<Line>,
    /// Tên thành phần riêng của mẫu (vd tong → "TTL"); không có thì dùng tên chung của cột.
    pub labels: BTreeMap<String, String>,
    /// Cách ghi trọng lượng trong bảng nhập theo từng thành phần (chỉ giao diện dùng).
    pub fmts: BTreeMap<String, String>,
}

pub fn seg(pre: &str, k: &str, f: &str) -> Seg {
    Seg { k: k.into(), pre: pre.into(), f: f.into(), post: String::new() }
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
    /// Lề chữ mỗi mặt phía chỗ gập (mm) → khoảng cách giữa chữ 2 mặt = 2 lần số này.
    pub fold: f32,

    /// Cách ghi trọng lượng trên tem: cpl | full | chi
    pub wfmt: String,
    /// Dời chữ (mm), dương = sang phải / xuống.
    pub ox: f32,
    pub oy: f32,
    /// true = dùng mẫu tự soạn (`left`/`right`). false = mẫu cũ (show/layout/bar).
    /// Cài đặt cũ không có các trường này → đọc ra false/rỗng (giữ nguyên mẫu cũ).
    #[serde(default)]
    pub builder: bool,
    /// Các dòng mặt trái / mặt phải.
    #[serde(default)]
    pub left: Vec<Line>,
    #[serde(default)]
    pub right: Vec<Line>,
    /// Các mẫu đã lưu và mẫu đang dùng (giữ nguyên cho tới khi người dùng đổi).
    #[serde(default)]
    pub tpls: Vec<TplDef>,
    /// Kích thước cuộn tự đo (khi roll = "custom").
    #[serde(default)]
    pub cust: CustomRoll,
    #[serde(default)]
    pub active: String,
}

impl Tag {
    /// Các dòng thực sự in ra (mẫu cũ được đổi sang dạng dòng).
    pub fn lines(&self) -> (Vec<Line>, Vec<Line>) {
        if self.builder {
            if let Some(t) = self.tpls.iter().find(|t| t.id == self.active) {
                return (t.left.clone(), t.right.clone());
            }
            return (self.left.clone(), self.right.clone());
        }
        let f = self.wfmt.as_str();
        let conv = |v: Vec<String>| -> Vec<Line> {
            v.iter()
                .map(|k| match k.as_str() {
                    "bar" | "qr" => Line::code(k, "ma"),
                    "shop" => Line::text(vec![seg("", "shop", "")], true, false),
                    "sub" => Line::text(vec![seg("", "sub", "")], false, false),
                    "ten" => Line::text(vec![seg("", "ten", "")], false, false),
                    "loai" => Line::text(vec![seg("", "loai", "")], true, true),
                    "tlv" => Line::text(vec![seg("TLV: ", "vang", f)], true, false),
                    "tl" => Line::text(vec![seg("TL: ", "tong", f)], false, false),
                    "da" => Line::text(vec![seg("Đá: ", "da", f)], false, false),
                    "cong" => Line::text(vec![seg("Công: ", "cong", "full")], false, false),
                    "ncc" => Line::text(vec![seg("NCC: ", "ncc", "")], false, false),
                    "ma" => Line::text(vec![seg("", "ma", "")], true, false),
                    other => Line::text(vec![seg("", other, "")], false, false),
                })
                .collect()
        };
        let (l, r) = crate::layout::sides_of(self, &self.layout);
        (conv(l), conv(r))
    }
}

impl Default for Tag {
    fn default() -> Self {
        let mut t = Tag {
            roll: "r1".into(),
            bar: "bar".into(),
            show: ["shop", "ten", "loai", "tlv", "tl", "ma"]
                .map(String::from)
                .to_vec(),
            layout: "LR".into(),
            rot: false,
            size: 1.0,
            fold: 2.2,
            wfmt: "cpl".into(),
            ox: 0.0,
            oy: 0.0,
            builder: false,
            left: vec![],
            right: vec![],
            tpls: vec![],
            active: String::new(),
            cust: CustomRoll::default(),
        };
        let (l, r) = t.lines();
        t.left = l;
        t.right = r;
        t.builder = true;
        t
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
    fn old_tag_converts_to_lines() {
        let t: Tag = serde_json::from_str(r#"{"layout":"LR","show":["shop","tlv"],"bar":"qr"}"#).unwrap();
        assert!(!t.builder);
        let (l, r) = t.lines();
        assert_eq!(l.len(), 2);
        assert_eq!(l[1].segs[0], seg("TLV: ", "vang", "cpl"));
        assert_eq!(r, vec![Line::code("qr", "ma")]);
        let d = Tag::default();
        assert!(d.builder);
        assert_eq!(d.right[0], Line::code("bar", "ma"));
        assert_eq!(d.left.len(), 5);
    }

    #[test]
    fn custom_roll_size() {
        let mut t = Tag::default();
        assert_eq!(roll_for(&t).l, 72.0);
        t.roll = "custom".into();
        t.cust = CustomRoll { h: 10.0, l: 72.0, head: 40.0, gap: 2.0 };
        let r = roll_for(&t);
        // đầu tem 40 mm chia đôi: trái 0–20, phải 20–40; đuôi không in
        assert_eq!((r.l, r.h, r.wl, r.wr, r.x2), (72.0, 10.0, 20.0, 20.0, 20.0));
    }

    #[test]
    fn active_template_wins() {
        let mut t = Tag::default();
        let one = TplDef { id: "a".into(), name: "A".into(), left: vec![Line::code("qr", "ma")], ..Default::default() };
        t.tpls = vec![one.clone()];
        t.active = "a".into();
        assert_eq!(t.lines(), (one.left.clone(), vec![]));
        t.active = "khong-co".into();
        assert_eq!(t.lines().0.len(), 5, "không thấy mẫu thì dùng left/right");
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
