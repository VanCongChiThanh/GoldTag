//! Sao lưu `tiemvang.db` sang `backup/tiemvang-YYYY-MM-DD.db`, giữ 30 bản mới nhất.
//! Có thể chép thêm sang thư mục thứ 2 (USB / OneDrive).

use rusqlite::Connection;
use std::path::{Path, PathBuf};

pub const KEEP: usize = 30;

fn file_name(date: &str) -> String {
    format!("tiemvang-{date}.db")
}

fn today() -> String {
    chrono::Local::now().format("%Y-%m-%d").to_string()
}

/// Xoá bớt bản cũ, chỉ giữ `keep` bản mới nhất (tên có ngày nên sắp theo tên).
pub fn prune(dir: &Path, keep: usize) -> std::io::Result<()> {
    let mut files: Vec<PathBuf> = std::fs::read_dir(dir)?
        .filter_map(|e| e.ok().map(|e| e.path()))
        .filter(|p| {
            let n = p.file_name().and_then(|n| n.to_str()).unwrap_or("");
            n.starts_with("tiemvang-") && n.ends_with(".db")
        })
        .collect();
    files.sort();
    if files.len() > keep {
        for f in &files[..files.len() - keep] {
            let _ = std::fs::remove_file(f);
        }
    }
    Ok(())
}

/// Sao lưu ngay (ghi đè bản của hôm nay). Trả về đường dẫn file sao lưu.
pub fn run(conn: &Connection, data_dir: &Path, second: Option<&Path>) -> Result<PathBuf, String> {
    let dir = data_dir.join("backup");
    std::fs::create_dir_all(&dir).map_err(|e| format!("Không tạo được thư mục sao lưu: {e}"))?;
    let path = dir.join(file_name(&today()));
    let tmp = dir.join("tiemvang-dang-chep.tmp");
    let _ = std::fs::remove_file(&tmp);
    // VACUUM INTO tạo bản sao nhất quán kể cả khi đang dùng WAL.
    conn.execute("VACUUM INTO ?1", [tmp.to_string_lossy().as_ref()])
        .map_err(|e| format!("Sao lưu lỗi: {e}"))?;
    std::fs::rename(&tmp, &path)
        .or_else(|_| {
            std::fs::copy(&tmp, &path)
                .map(|_| ())
                .and_then(|_| std::fs::remove_file(&tmp))
        })
        .map_err(|e| format!("Sao lưu lỗi: {e}"))?;
    let _ = prune(&dir, KEEP);

    if let Some(d2) = second.filter(|d| !d.as_os_str().is_empty()) {
        std::fs::create_dir_all(d2)
            .and_then(|_| std::fs::copy(&path, d2.join(path.file_name().unwrap())))
            .map_err(|e| {
                format!(
                    "Đã sao lưu trong máy, nhưng không chép được sang {}: {e}",
                    d2.display()
                )
            })?;
        let _ = prune(d2, KEEP);
    }
    Ok(path)
}

/// Gọi khi mở app: nếu hôm nay chưa có bản sao lưu thì tạo.
pub fn daily(conn: &Connection, data_dir: &Path, second: Option<&Path>) -> Result<(), String> {
    if !data_dir.join("backup").join(file_name(&today())).exists() {
        run(conn, data_dir, second)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn backup_and_prune() {
        let dir = std::env::temp_dir().join(format!("tv-bk-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(dir.join("backup")).unwrap();
        for d in 1..=33 {
            std::fs::write(
                dir.join("backup")
                    .join(format!("tiemvang-2020-01-{d:02}.db")),
                b"x",
            )
            .unwrap();
        }
        let conn = crate::db::open(&dir.join("tiemvang.db")).unwrap();
        let second = dir.join("usb");
        let p = run(&conn, &dir, Some(&second)).unwrap();
        assert!(p.exists());
        assert!(second.join(p.file_name().unwrap()).exists());
        let n = std::fs::read_dir(dir.join("backup")).unwrap().count();
        assert_eq!(n, KEEP);
        // chạy lại cùng ngày: ghi đè được
        run(&conn, &dir, None).unwrap();
        drop(conn);
        let _ = std::fs::remove_dir_all(&dir);
    }
}
