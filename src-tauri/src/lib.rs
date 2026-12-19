//! GoldTag – lõi Rust: dữ liệu, cài đặt, sinh lệnh EZPL và gửi máy in.

pub mod backup;
pub mod db;
pub mod ezpl;
pub mod layout;
pub mod printer;
pub mod render;
pub mod settings;
pub mod weight;

use db::{db_err, Item, ItemInput, Saved};
use printer::PrinterInfo;
use rusqlite::Connection;
use serde::Serialize;
use serde_json::{Map, Value};
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{Manager, State};

pub struct AppState {
    pub db: Mutex<Connection>,
    pub data_dir: PathBuf,
}

type Res<T> = Result<T, String>;

/// Thư mục dữ liệu: %APPDATA%\GoldTag
fn data_dir() -> PathBuf {
    let base = std::env::var_os("APPDATA").map(PathBuf::from).unwrap_or_else(|| PathBuf::from("."));
    base.join("GoldTag")
}

fn second_backup_dir(c: &Connection) -> Option<PathBuf> {
    db::get_setting_raw(c, "ui")
        .ok()
        .flatten()
        .and_then(|v| v.get("backup2").and_then(|s| s.as_str()).map(|s| s.trim().to_string()))
        .filter(|s| !s.is_empty())
        .map(PathBuf::from)
}

#[derive(Serialize)]
struct Init {
    settings: Map<String, Value>,
    rolls: &'static [settings::Roll],
    items: Vec<Item>,
    data_dir: String,
    printer: Option<PrinterInfo>,
}

#[tauri::command]
fn init(st: State<AppState>) -> Res<Init> {
    let c = st.db.lock().unwrap();
    let prn: settings::Prn = db::get_setting(&c, "prn").map_err(db_err)?;
    let printer = printer::list().ok().and_then(|l| printer::pick(&l, &prn.name));
    Ok(Init {
        settings: db::all_settings(&c).map_err(db_err)?,
        rolls: settings::ROLLS,
        items: db::list_items(&c).map_err(db_err)?,
        data_dir: st.data_dir.display().to_string(),
        printer,
    })
}

#[tauri::command]
fn items_list(st: State<AppState>) -> Res<Vec<Item>> {
    db::list_items(&st.db.lock().unwrap()).map_err(db_err)
}

#[tauri::command]
fn item_save(st: State<AppState>, input: ItemInput) -> Res<Saved> {
    db::save_item(&mut st.db.lock().unwrap(), input)
}

#[tauri::command]
fn items_delete(st: State<AppState>, ids: Vec<i64>) -> Res<usize> {
    db::delete_items(&mut st.db.lock().unwrap(), &ids).map_err(db_err)
}

#[tauri::command]
fn items_mark(st: State<AppState>, ids: Vec<i64>) -> Res<String> {
    let list: Vec<(i64, Option<i64>)> = ids.into_iter().map(|i| (i, None)).collect();
    db::mark_printed(&mut st.db.lock().unwrap(), &list).map_err(db_err)
}

#[tauri::command]
fn setting_set(st: State<AppState>, key: String, value: Value) -> Res<()> {
    settings::validate(&key, &value)?;
    db::put_setting(&st.db.lock().unwrap(), &key, &value).map_err(db_err)
}

/// Kiểm tra trọng lượng (giao diện gọi khi cần chắc chắn giống lúc lưu).
#[tauri::command]
fn weight_parse(text: String) -> Res<i64> {
    weight::parse(&text)
}

fn resolve_printer(prn: &settings::Prn) -> Res<PrinterInfo> {
    let list = printer::list()?;
    printer::pick(&list, &prn.name).ok_or_else(|| {
        if prn.name.is_empty() {
            "Chưa thấy máy in Godex. Cắm máy rồi bấm “Tìm lại máy in” trong Cài đặt.".to_string()
        } else {
            format!("Không thấy máy in “{}”. Kiểm tra dây cắm và nguồn.", prn.name)
        }
    })
}

#[derive(Serialize)]
struct Printed {
    printer: String,
    labels: i64,
    items: Vec<i64>,
    printed_at: String,
}

#[tauri::command]
async fn print_items(st: State<'_, AppState>, ids: Vec<i64>) -> Res<Printed> {
    let mut c = st.db.lock().unwrap();
    let s = db::print_settings(&c).map_err(db_err)?;
    let items = db::get_items(&c, &ids).map_err(db_err)?;
    if items.is_empty() {
        return Err("Không có món nào để in".into());
    }
    let p = resolve_printer(&s.prn)?;
    let r = &settings::roll_for(&s.tag);
    let mut job = Vec::new();
    let mut labels = 0;
    for it in &items {
        let plan = layout::plan(it, &s);
        let copies = it.sl.clamp(1, 99);
        job.extend(ezpl::label(&plan, &s.prn, r, copies as u32, false));
        labels += copies;
    }
    printer::send_raw(&p.name, "GoldTag", &job)?;
    let list: Vec<(i64, Option<i64>)> = items.iter().map(|i| (i.id, Some(i.sl.clamp(1, 99)))).collect();
    let t = db::mark_printed(&mut c, &list).map_err(db_err)?;
    Ok(Printed { printer: p.name, labels, items: items.iter().map(|i| i.id).collect(), printed_at: t })
}

fn sample_for(c: &Connection, s: &settings::PrintSettings) -> Item {
    db::list_items(c)
        .ok()
        .and_then(|l| l.into_iter().next())
        .unwrap_or_else(|| layout::sample_item(&s.shop.code_of(s.shop.next)))
}

#[tauri::command]
async fn print_test(st: State<'_, AppState>) -> Res<String> {
    let c = st.db.lock().unwrap();
    let s = db::print_settings(&c).map_err(db_err)?;
    let p = resolve_printer(&s.prn)?;
    let it = sample_for(&c, &s);
    let plan = layout::plan(&it, &s);
    let job = ezpl::label(&plan, &s.prn, &settings::roll_for(&s.tag), 1, false);
    printer::send_raw(&p.name, "GoldTag - in thu", &job)?;
    Ok(p.name)
}

/// In 1 tem căn chỉnh: khung viền 2 cánh, để so với tem thật.
#[tauri::command]
async fn print_frame(st: State<'_, AppState>) -> Res<String> {
    let c = st.db.lock().unwrap();
    let s = db::print_settings(&c).map_err(db_err)?;
    let p = resolve_printer(&s.prn)?;
    let plan = layout::frame_plan(&s);
    let job = ezpl::label(&plan, &s.prn, &settings::roll_for(&s.tag), 1, false);
    printer::send_raw(&p.name, "GoldTag - can chinh", &job)?;
    Ok(p.name)
}

/// In thước đo (mm) để tự căn: không dời, khổ đúng như cuộn.
#[tauri::command]
async fn print_ruler(st: State<'_, AppState>) -> Res<String> {
    let c = st.db.lock().unwrap();
    let s = db::print_settings(&c).map_err(db_err)?;
    let p = resolve_printer(&s.prn)?;
    let plan = layout::ruler_plan(&s);
    let r = settings::Roll { sx: 0.0, ..settings::roll_for(&s.tag) };
    let job = ezpl::label(&plan, &s.prn, &r, 1, false);
    printer::send_raw(&p.name, "GoldTag - thuoc do", &job)?;
    Ok(p.name)
}

/// Lệnh EZPL sẽ gửi cho món mẫu (phần ảnh chữ được rút gọn) – mục "Nâng cao".
#[tauri::command]
fn ezpl_preview(st: State<AppState>) -> Res<String> {
    let c = st.db.lock().unwrap();
    let s = db::print_settings(&c).map_err(db_err)?;
    let it = sample_for(&c, &s);
    let plan = layout::plan(&it, &s);
    let bytes = ezpl::label(&plan, &s.prn, &settings::roll_for(&s.tag), it.sl.clamp(1, 99) as u32, true);
    Ok(String::from_utf8_lossy(&bytes).replace("\r\n", "\n"))
}

#[tauri::command]
async fn printers_list() -> Res<Vec<PrinterInfo>> {
    printer::list()
}

#[tauri::command]
async fn printer_sensor(st: State<'_, AppState>) -> Res<Value> {
    let c = st.db.lock().unwrap();
    let mut s = db::print_settings(&c).map_err(db_err)?;
    let p = resolve_printer(&s.prn)?;
    printer::send_raw(&p.name, "GoldTag - do tem", ezpl::SENSOR)?;
    s.prn.sensed.insert(s.tag.roll.clone(), true);
    let v = serde_json::to_value(&s.prn).unwrap();
    db::put_setting(&c, "prn", &v).map_err(db_err)?;
    Ok(v)
}

/// Mở hộp chọn thư mục của Windows (cho thư mục sao lưu thứ 2). None = người dùng bấm Huỷ.
#[tauri::command]
async fn pick_folder(app: tauri::AppHandle, current: Option<String>) -> Res<Option<String>> {
    use tauri_plugin_dialog::DialogExt;
    let mut d = app.dialog().file().set_title("Chọn thư mục sao lưu thứ 2 (USB, OneDrive…)");
    if let Some(c) = current.filter(|c| std::path::Path::new(c).is_dir()) {
        d = d.set_directory(c);
    }
    Ok(d.blocking_pick_folder().and_then(|p| p.into_path().ok()).map(|p| p.display().to_string()))
}

#[tauri::command]
async fn backup_now(st: State<'_, AppState>) -> Res<String> {
    let c = st.db.lock().unwrap();
    let second = second_backup_dir(&c);
    backup::run(&c, &st.data_dir, second.as_deref()).map(|p| p.display().to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let dir = data_dir();
    std::fs::create_dir_all(&dir).expect(r"Không tạo được thư mục dữ liệu %APPDATA%\GoldTag");
    let conn = db::open(&dir.join("tiemvang.db")).expect("Không mở được tiemvang.db");
    let _ = backup::daily(&conn, &dir, second_backup_dir(&conn).as_deref());

    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(AppState { db: Mutex::new(conn), data_dir: dir })
        .invoke_handler(tauri::generate_handler![
            init,
            items_list,
            item_save,
            items_delete,
            items_mark,
            setting_set,
            weight_parse,
            print_items,
            print_test,
            print_frame,
            print_ruler,
            ezpl_preview,
            printers_list,
            printer_sensor,
            backup_now,
            pick_folder,
        ])
        .build(tauri::generate_context!())
        .expect("Lỗi khi khởi động GoldTag")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                // Sao lưu khi đóng app.
                let st = app.state::<AppState>();
                let c = st.db.lock().unwrap();
                let second = second_backup_dir(&c);
                let _ = backup::run(&c, &st.data_dir, second.as_deref());
            }
        });
}
