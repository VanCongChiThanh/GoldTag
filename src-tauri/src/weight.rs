//! Trọng lượng vàng.
//!
//! Lưu nội bộ bằng số nguyên **phần nghìn chỉ** (milli-chỉ): 1 chỉ = 1000,
//! 1 phân = 100, 1 ly = 10. Ví dụ 1,235 chỉ = 1235.

/// Giới hạn trên hợp lý cho một món (tránh gõ nhầm số khổng lồ): 10.000 chỉ.
const MAX_MILLI: i64 = 10_000_000;

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum WFmt {
    /// `1c 2p 3,5li`
    Cpl,
    /// `1 chỉ 2 phân 3,5 ly`
    Full,
    /// `1,235 chỉ`
    Chi,
    /// Số thô theo phần nghìn chỉ: `522`, `1108`
    Raw,
    /// Kiểu ghi gọn trên tem tiệm: `3p87` (dưới 1 chỉ), `1c136`, `5 chỉ`
    Gon,
}

impl WFmt {
    pub fn from_key(s: &str) -> WFmt {
        match s {
            "full" => WFmt::Full,
            "chi" => WFmt::Chi,
            "raw" => WFmt::Raw,
            "gon" => WFmt::Gon,
            _ => WFmt::Cpl,
        }
    }
}

/// Đọc chuỗi người dùng gõ ra số milli-chỉ.
///
/// Chấp nhận: `1.235`, `1,235`, `1c2p3,5`, `1c2p3,5li`, `2p`, `8l`,
/// `1 chỉ 2 phân 3,5 ly`, `1c5` (số đứng sau đơn vị mà không có đơn vị
/// thì hiểu là đơn vị nhỏ hơn kế tiếp). Chuỗi rỗng = 0.
pub fn parse(input: &str) -> Result<i64, String> {
    let mut s: String = input
        .chars()
        .filter(|c| !c.is_whitespace())
        .collect::<String>()
        .to_lowercase();
    if s.is_empty() {
        return Ok(0);
    }
    // Chuẩn hoá tên đơn vị về 1 chữ cái. Thứ tự quan trọng ("phân" trước "p").
    for (from, to) in [
        ("chỉ", "c"),
        ("chi", "c"),
        ("phân", "p"),
        ("phan", "p"),
        ("ly", "l"),
        ("li", "l"),
    ] {
        s = s.replace(from, to);
    }

    let bad = || format!("Không hiểu trọng lượng “{}”", input.trim());

    // Chỉ là số: hiểu theo chỉ.
    if !s.chars().any(|c| c.is_ascii_alphabetic()) {
        let v = parse_num(&s).ok_or_else(bad)?;
        return to_milli(v).ok_or_else(bad);
    }

    // Có đơn vị: chuỗi các cặp <số><đơn vị?>.
    let unit_val = |u: char| match u {
        'c' => Some(1000.0),
        'p' => Some(100.0),
        'l' => Some(10.0),
        _ => None,
    };
    let smaller = |u: char| match u {
        'c' => Some('p'),
        'p' => Some('l'),
        _ => None,
    };

    let chars: Vec<char> = s.chars().collect();
    let mut i = 0;
    let mut total = 0.0f64;
    let mut last_unit: Option<char> = None;
    let mut used = String::new();
    while i < chars.len() {
        let start = i;
        while i < chars.len() && (chars[i].is_ascii_digit() || chars[i] == '.' || chars[i] == ',') {
            i += 1;
        }
        if start == i {
            return Err(bad());
        }
        let numtxt: String = chars[start..i].iter().collect();
        let v = parse_num(&numtxt).ok_or_else(bad)?;
        let unit = if i < chars.len() {
            let u = chars[i];
            i += 1;
            u
        } else {
            // Số cuối không có đơn vị: lấy đơn vị nhỏ hơn đơn vị trước đó.
            match last_unit.and_then(smaller) {
                Some(u) => u,
                None => return Err(bad()),
            }
        };
        let mul = unit_val(unit).ok_or_else(bad)?;
        if used.contains(unit) {
            return Err(bad());
        }
        used.push(unit);
        total += v * mul;
        last_unit = Some(unit);
    }
    let m = total.round() as i64;
    if !(0..=MAX_MILLI).contains(&m) {
        return Err(bad());
    }
    Ok(m)
}

fn parse_num(s: &str) -> Option<f64> {
    if s.is_empty() || s.matches(['.', ',']).count() > 1 {
        return None;
    }
    let v: f64 = s.replace(',', ".").parse().ok()?;
    if v.is_finite() && v >= 0.0 {
        Some(v)
    } else {
        None
    }
}

fn to_milli(chi: f64) -> Option<i64> {
    let m = (chi * 1000.0).round() as i64;
    (0..=MAX_MILLI).contains(&m).then_some(m)
}

/// Số ly có thể lẻ 0,5: 35 milli → "3,5".
fn ly_text(milli_rem: i64) -> String {
    let whole = milli_rem / 10;
    let frac = milli_rem % 10;
    if frac == 0 {
        whole.to_string()
    } else {
        format!("{whole},{frac}")
    }
}

/// Định dạng milli-chỉ để hiển thị / in.
pub fn format(m: i64, f: WFmt) -> String {
    let m = m.max(0);
    let c = m / 1000;
    let p = (m % 1000) / 100;
    let l = m % 100;
    match f {
        WFmt::Raw => m.to_string(),
        WFmt::Gon => {
            let r = m % 1000;
            if c > 0 && r == 0 {
                format!("{c} chỉ")
            } else if c > 0 {
                format!("{c}c{r:03}")
            } else {
                format!("{p}p{:02}", m % 100)
            }
        }
        WFmt::Chi => {
            let mut s = format!("{}.{:03}", c, m % 1000);
            while s.ends_with('0') {
                s.pop();
            }
            if s.ends_with('.') {
                s.pop();
            }
            format!("{} chỉ", s.replace('.', ","))
        }
        WFmt::Full => {
            let mut parts = vec![];
            if c > 0 {
                parts.push(format!("{c} chỉ"));
            }
            if p > 0 {
                parts.push(format!("{p} phân"));
            }
            if l > 0 {
                parts.push(format!("{} ly", ly_text(l)));
            }
            if parts.is_empty() {
                "0 ly".into()
            } else {
                parts.join(" ")
            }
        }
        WFmt::Cpl => {
            let mut s = String::new();
            if c > 0 {
                s += &format!("{c}c ");
            }
            if c > 0 || p > 0 {
                s += &format!("{p}p ");
            }
            s += &format!("{}li", ly_text(l));
            s
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_plain_numbers() {
        assert_eq!(parse("1.235"), Ok(1235));
        assert_eq!(parse("1,235"), Ok(1235));
        assert_eq!(parse(" 2 "), Ok(2000));
        assert_eq!(parse("0,5"), Ok(500));
        assert_eq!(parse("0.085"), Ok(85));
        assert_eq!(parse(""), Ok(0));
        assert_eq!(parse("   "), Ok(0));
    }

    #[test]
    fn parse_units() {
        assert_eq!(parse("1c2p3,5"), Ok(1235));
        assert_eq!(parse("1c2p3,5li"), Ok(1235));
        assert_eq!(parse("1c2p3.5ly"), Ok(1235));
        assert_eq!(parse("2p"), Ok(200));
        assert_eq!(parse("8l"), Ok(80));
        assert_eq!(parse("8li"), Ok(80));
        assert_eq!(parse("1C 2P"), Ok(1200));
        assert_eq!(parse("1 chỉ 2 phân 3,5 ly"), Ok(1235));
        assert_eq!(parse("1chi2phan"), Ok(1200));
        assert_eq!(parse("1c5"), Ok(1500));
        assert_eq!(parse("2p5"), Ok(250));
        assert_eq!(parse("1,5c"), Ok(1500));
    }

    #[test]
    fn parse_errors() {
        assert!(parse("abc").is_err());
        assert!(parse("1.2.3").is_err());
        assert!(parse("1x").is_err());
        assert!(parse("1c2c").is_err());
        assert!(parse("1l5").is_err());
        assert!(parse("-1").is_err());
        assert!(parse("c").is_err());
        assert!(parse("99999999").is_err());
    }

    #[test]
    fn format_cpl() {
        assert_eq!(format(1235, WFmt::Cpl), "1c 2p 3,5li");
        assert_eq!(format(1300, WFmt::Cpl), "1c 3p 0li");
        assert_eq!(format(2000, WFmt::Cpl), "2c 0p 0li");
        assert_eq!(format(85, WFmt::Cpl), "8,5li");
        assert_eq!(format(200, WFmt::Cpl), "2p 0li");
        assert_eq!(format(80, WFmt::Cpl), "8li");
        assert_eq!(format(0, WFmt::Cpl), "0li");
    }

    #[test]
    fn format_full() {
        assert_eq!(format(1235, WFmt::Full), "1 chỉ 2 phân 3,5 ly");
        assert_eq!(format(1030, WFmt::Full), "1 chỉ 3 ly");
        assert_eq!(format(2000, WFmt::Full), "2 chỉ");
        assert_eq!(format(0, WFmt::Full), "0 ly");
    }

    #[test]
    fn format_chi() {
        assert_eq!(format(1235, WFmt::Chi), "1,235 chỉ");
        assert_eq!(format(1300, WFmt::Chi), "1,3 chỉ");
        assert_eq!(format(2000, WFmt::Chi), "2 chỉ");
        assert_eq!(format(85, WFmt::Chi), "0,085 chỉ");
        assert_eq!(format(0, WFmt::Chi), "0 chỉ");
    }

    #[test]
    fn roundtrip_parse_format() {
        for m in [0, 5, 80, 85, 200, 1235, 1300, 2000, 99_995] {
            for f in [WFmt::Cpl, WFmt::Full, WFmt::Chi] {
                assert_eq!(parse(&format(m, f)), Ok(m), "m={m} f={f:?}");
            }
        }
    }

    #[test]
    fn shop_formats() {
        assert_eq!(format(522, WFmt::Raw), "522");
        assert_eq!(format(0, WFmt::Raw), "0");
        assert_eq!(format(387, WFmt::Gon), "3p87");
        assert_eq!(format(598, WFmt::Gon), "5p98");
        assert_eq!(format(85, WFmt::Gon), "0p85");
        assert_eq!(format(1136, WFmt::Gon), "1c136");
        assert_eq!(format(1048, WFmt::Gon), "1c048");
        assert_eq!(format(5000, WFmt::Gon), "5 chỉ");
        assert_eq!(WFmt::from_key("gon"), WFmt::Gon);
    }
}
