//! SQLite: file `tiemvang.db`.

use crate::settings::{PrintSettings, Shop};
use rusqlite::{params, Connection, OptionalExtension};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::path::Path;

pub fn open(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.execute_batch(
        "PRAGMA journal_mode = WAL;
         PRAGMA foreign_keys = ON;
         CREATE TABLE IF NOT EXISTS items (
            id             INTEGER PRIMARY KEY AUTOINCREMENT,
            ma             TEXT NOT NULL UNIQUE,
            ten            TEXT NOT NULL DEFAULT '',
            loai           TEXT NOT NULL DEFAULT '',
            tong_milli_chi INTEGER NOT NULL DEFAULT 0,
            da_milli_chi   INTEGER NOT NULL DEFAULT 0,
            cong_vnd       INTEGER NOT NULL DEFAULT 0,
            ncc            TEXT NOT NULL DEFAULT '',
            so_tem         INTEGER NOT NULL DEFAULT 1,
            extra_json     TEXT NOT NULL DEFAULT '{}',
            printed_at     TEXT NULL,
            created_at     TEXT NOT NULL
         );
         CREATE TABLE IF NOT EXISTS print_log (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            item_id    INTEGER NOT NULL,
            printed_at TEXT NOT NULL,
            copies     INTEGER NOT NULL
         );
         CREATE INDEX IF NOT EXISTS print_log_item ON print_log(item_id);
         CREATE TABLE IF NOT EXISTS settings (
            key        TEXT PRIMARY KEY,
            value_json TEXT NOT NULL
         );",
    )?;
    seed_template(&conn)?;
    Ok(conn)
}

/// Mẫu tem có sẵn của app (seed.json): máy mới cài là có ngay mẫu này làm mặc định.
/// Máy đã cài mà mẫu vẫn y như mẫu gốc của bản cũ (chưa sửa) thì cũng được đổi sang mẫu này.
/// Mẫu người dùng đã tự soạn thì không đụng tới.
fn seed_template(c: &Connection) -> rusqlite::Result<()> {
    use crate::settings::{Tag, TplDef};
    let old = get_setting_raw(c, "tag")?;
    let mut tag: Tag = match &old {
        Some(v) => match serde_json::from_value(v.clone()) {
            Ok(t) => t,
            Err(_) => return Ok(()),
        },
        None => Tag::default(),
    };
    let js = |v: &Vec<crate::settings::Line>| serde_json::to_value(v).unwrap();
    let org = Tag::default();
    let same = |l, r| js(l) == js(&org.left) && js(r) == js(&org.right);
    let untouched = tag.builder
        && match tag.tpls.as_slice() {
            [] => same(&tag.left, &tag.right),
            [t] => same(&t.left, &t.right),
            _ => false,
        };
    if old.is_some() && !untouched {
        return Ok(());
    }

    let mut seed: Value = serde_json::from_str(include_str!("seed.json")).expect("seed.json");
    let seed_cols = seed["cols"].as_array().cloned().unwrap_or_default();
    // Tiền công của mẫu này gõ tự do; đã có món nhập bằng số tiền thì giữ kiểu Tiền.
    let has_money: bool = c.query_row("SELECT EXISTS(SELECT 1 FROM items WHERE cong_vnd > 0)", [], |r| r.get(0))?;
    if has_money {
        for seg in seed["left"].as_array_mut().into_iter().flatten().flat_map(|l| l["segs"].as_array_mut().into_iter().flatten()) {
            if seg["k"] == "cong" {
                seg["f"] = "k".into();
            }
        }
    }
    let cols = match get_setting_raw(c, "cols")? {
        Some(Value::Array(mut cur)) => {
            for s in &seed_cols {
                match cur.iter_mut().find(|x| x["k"] == s["k"]) {
                    Some(x) if s["k"] == "cong" && !has_money => x["t"] = s["t"].clone(),
                    Some(_) => {}
                    None => cur.push(s.clone()),
                }
            }
            cur
        }
        _ => {
            let mut v = seed_cols;
            if has_money {
                for x in v.iter_mut().filter(|x| x["k"] == "cong") {
                    x["t"] = "money".into();
                }
            }
            v
        }
    };

    tag.left = serde_json::from_value(seed["left"].take()).expect("seed.json left");
    tag.right = serde_json::from_value(seed["right"].take()).expect("seed.json right");
    tag.tpls = vec![TplDef {
        id: "t1".into(),
        name: "Mẫu của tiệm".into(),
        left: tag.left.clone(),
        right: tag.right.clone(),
        ..Default::default()
    }];
    tag.active = "t1".into();
    if tag.size == 1.0 {
        tag.size = 0.85;
    }
    put_setting(c, "tag", &serde_json::to_value(&tag).unwrap())?;
    put_setting(c, "cols", &Value::Array(cols))
}

pub fn now() -> String {
    chrono::Local::now().format("%Y-%m-%d %H:%M:%S").to_string()
}

/// Một món hàng, gửi qua lại với giao diện.
#[derive(Clone, Debug, Serialize)]
pub struct Item {
    pub id: i64,
    pub ma: String,
    pub ten: String,
    pub loai: String,
    /// milli-chỉ
    pub tong: i64,
    /// milli-chỉ
    pub da: i64,
    /// đồng
    pub cong: i64,
    pub ncc: String,
    /// số tem
    pub sl: i64,
    /// Cột thêm của người dùng + ghi chú.
    pub extra: Map<String, Value>,
    pub printed_at: Option<String>,
    pub created_at: String,
}

impl Item {
    pub fn vang(&self) -> i64 {
        (self.tong - self.da).max(0)
    }
}

/// Dữ liệu dòng nhập gửi lên để lưu. Trọng lượng là chuỗi người dùng gõ.
#[derive(Clone, Debug, Deserialize)]
pub struct ItemInput {
    pub id: Option<i64>,
    #[serde(default)]
    pub ma: String,
    #[serde(default)]
    pub ten: String,
    #[serde(default)]
    pub loai: String,
    #[serde(default)]
    pub tong: String,
    #[serde(default)]
    pub da: String,
    #[serde(default)]
    pub cong: i64,
    #[serde(default)]
    pub ncc: String,
    #[serde(default)]
    pub sl: i64,
    #[serde(default)]
    pub extra: Map<String, Value>,
}

const ITEM_COLS: &str =
    "id, ma, ten, loai, tong_milli_chi, da_milli_chi, cong_vnd, ncc, so_tem, extra_json, printed_at, created_at";

fn row_item(r: &rusqlite::Row) -> rusqlite::Result<Item> {
    let extra: String = r.get(9)?;
    Ok(Item {
        id: r.get(0)?,
        ma: r.get(1)?,
        ten: r.get(2)?,
        loai: r.get(3)?,
        tong: r.get(4)?,
        da: r.get(5)?,
        cong: r.get(6)?,
        ncc: r.get(7)?,
        sl: r.get(8)?,
        extra: serde_json::from_str(&extra).unwrap_or_default(),
        printed_at: r.get(10)?,
        created_at: r.get(11)?,
    })
}

pub fn list_items(c: &Connection) -> rusqlite::Result<Vec<Item>> {
    let mut st = c.prepare(&format!("SELECT {ITEM_COLS} FROM items ORDER BY id DESC"))?;
    let rows = st.query_map([], row_item)?;
    rows.collect()
}

pub fn get_item(c: &Connection, id: i64) -> rusqlite::Result<Option<Item>> {
    c.query_row(
        &format!("SELECT {ITEM_COLS} FROM items WHERE id = ?1"),
        [id],
        row_item,
    )
    .optional()
}

pub fn get_items(c: &Connection, ids: &[i64]) -> rusqlite::Result<Vec<Item>> {
    let mut out = Vec::with_capacity(ids.len());
    for &id in ids {
        if let Some(it) = get_item(c, id)? {
            out.push(it);
        }
    }
    Ok(out)
}

fn ma_taken(c: &Connection, ma: &str, except_id: Option<i64>) -> rusqlite::Result<bool> {
    let id: Option<i64> = c
        .query_row("SELECT id FROM items WHERE ma = ?1", [ma], |r| r.get(0))
        .optional()?;
    Ok(matches!(id, Some(x) if Some(x) != except_id))
}

/// Kết quả lưu: món đã lưu + số mã kế tiếp (có thể đã tăng).
#[derive(Serialize)]
pub struct Saved {
    pub item: Item,
    pub next: i64,
}

/// Thêm mới hoặc sửa một món. Kiểm tra trọng lượng, mã trùng.
/// Mã để trống thì tự sinh. Khi thêm mới đúng mã kế tiếp thì tăng số tiếp theo.
pub fn save_item(c: &mut Connection, inp: ItemInput) -> Result<Saved, String> {
    let tong = crate::weight::parse(&inp.tong)?;
    let da = crate::weight::parse(&inp.da)?;
    // TL tổng không bắt buộc ở đây: mẫu tem có in thì giao diện đã bắt nhập.
    // TL tổng kiểu khác "Trọng lượng" (gõ tự do, nằm trong extra) thì không so với TL đá.
    let tong_txt = inp.extra.get("tong").and_then(|v| v.as_str()).is_some_and(|x| !x.trim().is_empty());
    if !tong_txt && tong > 0 && da > tong {
        return Err("TL đá lớn hơn TL tổng".into());
    }
    if inp.cong < 0 {
        return Err("Tiền công không được âm".into());
    }
    let mut shop: Shop = get_setting(c, "shop").map_err(db_err)?;
    let sl = inp.sl.clamp(1, 99);
    let extra = serde_json::to_string(&inp.extra).unwrap_or_else(|_| "{}".into());

    let tx = c.transaction().map_err(db_err)?;
    let id = match inp.id {
        Some(id) => {
            let ma = inp.ma.trim().to_string();
            if ma.is_empty() {
                return Err("Mã hàng không được để trống".into());
            }
            if ma_taken(&tx, &ma, Some(id)).map_err(db_err)? {
                return Err(format!("Mã {ma} đã có, đổi mã khác"));
            }
            let n = tx
                .execute(
                    "UPDATE items SET ma=?1, ten=?2, loai=?3, tong_milli_chi=?4, da_milli_chi=?5,
                     cong_vnd=?6, ncc=?7, so_tem=?8, extra_json=?9 WHERE id=?10",
                    params![
                        ma,
                        inp.ten.trim(),
                        inp.loai.trim(),
                        tong,
                        da,
                        inp.cong,
                        inp.ncc.trim(),
                        sl,
                        extra,
                        id
                    ],
                )
                .map_err(db_err)?;
            if n == 0 {
                return Err("Không tìm thấy món cần sửa".into());
            }
            id
        }
        None => {
            let auto = shop.code_of(shop.next);
            let ma = if inp.ma.trim().is_empty() {
                auto.clone()
            } else {
                inp.ma.trim().to_string()
            };
            if ma_taken(&tx, &ma, None).map_err(db_err)? {
                return Err(format!("Mã {ma} đã có, đổi mã khác"));
            }
            tx.execute(
                "INSERT INTO items (ma, ten, loai, tong_milli_chi, da_milli_chi, cong_vnd, ncc, so_tem, extra_json, created_at)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)",
                params![ma, inp.ten.trim(), inp.loai.trim(), tong, da, inp.cong, inp.ncc.trim(), sl, extra, now()],
            )
            .map_err(db_err)?;
            // Lấy id ngay: put_setting bên dưới cũng có thể INSERT và làm đổi last_insert_rowid.
            let id = tx.last_insert_rowid();
            if ma == auto {
                shop.next += 1;
                // Bỏ qua các mã đã bị dùng tay.
                while ma_taken(&tx, &shop.code_of(shop.next), None).map_err(db_err)? {
                    shop.next += 1;
                }
                put_setting(&tx, "shop", &serde_json::to_value(&shop).unwrap()).map_err(db_err)?;
            }
            id
        }
    };
    tx.commit().map_err(db_err)?;
    let item = get_item(c, id)
        .map_err(db_err)?
        .ok_or("Không đọc lại được món vừa lưu")?;
    Ok(Saved {
        item,
        next: shop.next,
    })
}

pub fn delete_items(c: &mut Connection, ids: &[i64]) -> rusqlite::Result<usize> {
    let tx = c.transaction()?;
    let mut n = 0;
    for id in ids {
        n += tx.execute("DELETE FROM items WHERE id = ?1", [id])?;
        tx.execute("DELETE FROM print_log WHERE item_id = ?1", [id])?;
    }
    tx.commit()?;
    Ok(n)
}

/// Đánh dấu đã in. `copies` = Some(n) thì ghi thêm nhật ký in.
pub fn mark_printed(c: &mut Connection, items: &[(i64, Option<i64>)]) -> rusqlite::Result<String> {
    let t = now();
    let tx = c.transaction()?;
    for (id, copies) in items {
        tx.execute(
            "UPDATE items SET printed_at = ?1 WHERE id = ?2",
            params![t, id],
        )?;
        if let Some(n) = copies {
            tx.execute(
                "INSERT INTO print_log (item_id, printed_at, copies) VALUES (?1, ?2, ?3)",
                params![id, t, n],
            )?;
        }
    }
    tx.commit()?;
    Ok(t)
}

// ---------- settings ----------

pub fn get_setting_raw(c: &Connection, key: &str) -> rusqlite::Result<Option<Value>> {
    let s: Option<String> = c
        .query_row(
            "SELECT value_json FROM settings WHERE key = ?1",
            [key],
            |r| r.get(0),
        )
        .optional()?;
    Ok(s.and_then(|s| serde_json::from_str(&s).ok()))
}

pub fn get_setting<T: serde::de::DeserializeOwned + Default>(
    c: &Connection,
    key: &str,
) -> rusqlite::Result<T> {
    Ok(get_setting_raw(c, key)?
        .and_then(|v| serde_json::from_value(v).ok())
        .unwrap_or_default())
}

pub fn put_setting(c: &Connection, key: &str, v: &Value) -> rusqlite::Result<()> {
    c.execute(
        "INSERT INTO settings (key, value_json) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json",
        params![key, v.to_string()],
    )?;
    Ok(())
}

/// Tất cả cài đặt dạng JSON cho giao diện (mục nào chưa có thì lấy mặc định).
pub fn all_settings(c: &Connection) -> rusqlite::Result<Map<String, Value>> {
    use crate::settings::{Prn, Tag};
    let mut m = Map::new();
    m.insert("shop".into(), serde_json::to_value(get_setting::<Shop>(c, "shop")?).unwrap());
    // Mẫu tem cũ (tích ô + xếp 2 mặt) được đổi sang dạng từng dòng cho trình soạn mẫu.
    let mut tag = get_setting::<Tag>(c, "tag")?;
    if !tag.builder {
        let (l, r) = tag.lines();
        tag.left = l;
        tag.right = r;
        tag.builder = true;
    }
    m.insert("tag".into(), serde_json::to_value(tag).unwrap());
    m.insert("prn".into(), serde_json::to_value(get_setting::<Prn>(c, "prn")?).unwrap());
    m.insert("ui".into(), get_setting_raw(c, "ui")?.unwrap_or(Value::Object(Map::new())));
    m.insert("cols".into(), get_setting_raw(c, "cols")?.unwrap_or(Value::Null));
    Ok(m)
}

pub fn print_settings(c: &Connection) -> rusqlite::Result<PrintSettings> {
    Ok(PrintSettings {
        shop: get_setting(c, "shop")?,
        tag: get_setting(c, "tag")?,
        prn: get_setting(c, "prn")?,
    })
}

pub fn db_err(e: rusqlite::Error) -> String {
    format!("Lỗi dữ liệu: {e}")
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem() -> Connection {
        open(Path::new(":memory:")).unwrap()
    }

    #[test]
    fn seeds_default_template() {
        use crate::settings::Tag;
        let has = |t: &Tag, k: &str| t.left.iter().chain(&t.right).any(|l| l.segs.iter().any(|s| s.k == k));
        // máy mới: có sẵn mẫu và các cột của mẫu
        let c = mem();
        let t: Tag = get_setting(&c, "tag").unwrap();
        assert!(has(&t, "xnsx") && has(&t, "xdc") && t.tpls.len() == 1 && t.active == "t1");
        let cols = get_setting_raw(&c, "cols").unwrap().unwrap();
        assert!(cols.as_array().unwrap().iter().any(|x| x["k"] == "xnsx"));
        // bản cũ chưa sửa mẫu: đổi mẫu, giữ độ dời đã căn, giữ cột đang có
        let old = Tag { ox: 0.6, ..Tag::default() };
        put_setting(&c, "tag", &serde_json::to_value(&old).unwrap()).unwrap();
        put_setting(&c, "cols", &serde_json::json!([{"k": "ma", "w": 99}])).unwrap();
        seed_template(&c).unwrap();
        let t: Tag = get_setting(&c, "tag").unwrap();
        assert!(has(&t, "xnsx") && t.ox == 0.6);
        assert_eq!(get_setting_raw(&c, "cols").unwrap().unwrap()[0]["w"], 99);
        // mẫu tự soạn: giữ nguyên
        let mut mine = t.clone();
        mine.left.truncate(1);
        mine.tpls[0].left.truncate(1);
        let v = serde_json::to_value(&mine).unwrap();
        put_setting(&c, "tag", &v).unwrap();
        seed_template(&c).unwrap();
        assert_eq!(get_setting_raw(&c, "tag").unwrap().unwrap(), v);
    }

    fn input(ma: &str, tong: &str, da: &str) -> ItemInput {
        ItemInput {
            id: None,
            ma: ma.into(),
            ten: "Nhẫn".into(),
            loai: "610".into(),
            tong: tong.into(),
            da: da.into(),
            cong: 350_000,
            ncc: "KH".into(),
            sl: 1,
            extra: Map::new(),
        }
    }

    #[test]
    fn add_auto_code_and_increment() {
        let mut c = mem();
        let s = save_item(&mut c, input("", "1c2p3,5", "8l")).unwrap();
        assert_eq!(s.item.ma, "000001");
        assert_eq!(s.item.tong, 1235);
        assert_eq!(s.item.da, 80);
        assert_eq!(s.item.vang(), 1155);
        assert_eq!(s.next, 2);
        let s2 = save_item(&mut c, input("000002", "1", "")).unwrap();
        assert_eq!(s2.next, 3);
        // mã tay khác mã kế tiếp: không tăng
        let s3 = save_item(&mut c, input("ABC", "1", "")).unwrap();
        assert_eq!(s3.next, 3);
    }

    #[test]
    fn rejects_bad_weights_and_duplicates() {
        let mut c = mem();
        // TL tổng để trống vẫn lưu được (mẫu tem không in TL tổng)
        assert_eq!(save_item(&mut c, input("B", "", "")).unwrap().item.tong, 0);
        assert!(save_item(&mut c, input("A", "xyz", "")).is_err());
        save_item(&mut c, input("A", "1", "")).unwrap();
        assert!(save_item(&mut c, input("A", "1", "")).is_err());
    }

    #[test]
    fn edit_and_delete() {
        let mut c = mem();
        let s = save_item(&mut c, input("A", "1", "")).unwrap();
        let mut e = input("A", "2", "0,5");
        e.id = Some(s.item.id);
        let s2 = save_item(&mut c, e).unwrap();
        assert_eq!(s2.item.tong, 2000);
        assert_eq!(s2.item.da, 500);
        mark_printed(&mut c, &[(s.item.id, Some(2))]).unwrap();
        assert!(get_item(&c, s.item.id)
            .unwrap()
            .unwrap()
            .printed_at
            .is_some());
        assert_eq!(delete_items(&mut c, &[s.item.id]).unwrap(), 1);
        assert!(list_items(&c).unwrap().is_empty());
    }
}
