//! Máy in Windows: liệt kê và gửi lệnh thô (RAW) qua print spooler.

use serde::Serialize;

#[derive(Clone, Debug, Serialize)]
pub struct PrinterInfo {
    pub name: String,
    pub driver: String,
    pub port: String,
    /// Tên hoặc driver có chữ "godex".
    pub godex: bool,
    pub offline: bool,
}

/// Chọn máy in: máy đã cài trong cài đặt (nếu còn), không thì máy Godex đầu tiên.
pub fn pick(list: &[PrinterInfo], wanted: &str) -> Option<PrinterInfo> {
    if !wanted.is_empty() {
        if let Some(p) = list.iter().find(|p| p.name == wanted) {
            return Some(p.clone());
        }
    }
    list.iter().find(|p| p.godex).cloned()
}

#[cfg(windows)]
mod imp {
    use super::PrinterInfo;
    use windows::core::{HSTRING, PCWSTR, PWSTR};
    use windows::Win32::Graphics::Printing::*;

    const ATTR_WORK_OFFLINE: u32 = 0x0000_0400;
    const STATUS_OFFLINE: u32 = 0x0000_0080;

    unsafe fn wstr(p: PWSTR) -> String {
        if p.is_null() {
            String::new()
        } else {
            p.to_string().unwrap_or_default()
        }
    }

    pub fn list() -> Result<Vec<PrinterInfo>, String> {
        unsafe {
            let flags = PRINTER_ENUM_LOCAL | PRINTER_ENUM_CONNECTIONS;
            let mut needed = 0u32;
            let mut count = 0u32;
            let _ = EnumPrintersW(flags, PCWSTR::null(), 2, None, &mut needed, &mut count);
            if needed == 0 {
                return Ok(vec![]);
            }
            // Bộ đệm căn lề 8 byte cho PRINTER_INFO_2W.
            let mut buf = vec![0u64; (needed as usize).div_ceil(8)];
            let bytes = std::slice::from_raw_parts_mut(buf.as_mut_ptr() as *mut u8, buf.len() * 8);
            EnumPrintersW(
                flags,
                PCWSTR::null(),
                2,
                Some(bytes),
                &mut needed,
                &mut count,
            )
            .map_err(|e| format!("Không đọc được danh sách máy in: {e}"))?;
            let infos =
                std::slice::from_raw_parts(buf.as_ptr() as *const PRINTER_INFO_2W, count as usize);
            Ok(infos
                .iter()
                .map(|i| {
                    let name = wstr(i.pPrinterName);
                    let driver = wstr(i.pDriverName);
                    let port = wstr(i.pPortName);
                    let godex = name.to_lowercase().contains("godex")
                        || driver.to_lowercase().contains("godex");
                    let offline =
                        i.Attributes & ATTR_WORK_OFFLINE != 0 || i.Status & STATUS_OFFLINE != 0;
                    PrinterInfo {
                        name,
                        driver,
                        port,
                        godex,
                        offline,
                    }
                })
                .collect())
        }
    }

    pub fn send_raw(printer: &str, doc_name: &str, data: &[u8]) -> Result<(), String> {
        unsafe {
            let pname = HSTRING::from(printer);
            let mut h = PRINTER_HANDLE::default();
            OpenPrinterW(&pname, &mut h, None)
                .map_err(|e| format!("Không mở được máy in “{printer}”: {e}"))?;
            let res = (|| {
                let doc = HSTRING::from(doc_name);
                let dtype = HSTRING::from("RAW");
                let di = DOC_INFO_1W {
                    pDocName: PWSTR(doc.as_ptr() as *mut u16),
                    pOutputFile: PWSTR::null(),
                    pDatatype: PWSTR(dtype.as_ptr() as *mut u16),
                };
                if StartDocPrinterW(h, 1, &di) == 0 {
                    return Err(format!("Máy in “{printer}” không nhận lệnh in"));
                }
                let _ = StartPagePrinter(h);
                let mut written = 0u32;
                let ok = WritePrinter(
                    h,
                    data.as_ptr() as *const _,
                    data.len() as u32,
                    &mut written,
                )
                .as_bool();
                let _ = EndPagePrinter(h);
                let _ = EndDocPrinter(h);
                if !ok || written as usize != data.len() {
                    return Err("Gửi lệnh tới máy in bị lỗi giữa chừng".into());
                }
                Ok(())
            })();
            let _ = ClosePrinter(h);
            res
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::PrinterInfo;
    pub fn list() -> Result<Vec<PrinterInfo>, String> {
        Ok(vec![])
    }
    pub fn send_raw(_: &str, _: &str, _: &[u8]) -> Result<(), String> {
        Err("Chỉ in được trên Windows".into())
    }
}

pub use imp::{list, send_raw};

#[cfg(test)]
mod tests {
    use super::*;

    fn p(name: &str, godex: bool) -> PrinterInfo {
        PrinterInfo {
            name: name.into(),
            driver: String::new(),
            port: String::new(),
            godex,
            offline: false,
        }
    }

    #[test]
    fn pick_printer() {
        let l = vec![p("Microsoft Print to PDF", false), p("Godex G500", true)];
        assert_eq!(pick(&l, "").unwrap().name, "Godex G500");
        assert_eq!(
            pick(&l, "Microsoft Print to PDF").unwrap().name,
            "Microsoft Print to PDF"
        );
        assert_eq!(pick(&l, "Máy cũ").unwrap().name, "Godex G500");
        assert!(pick(&[p("X", false)], "").is_none());
    }

    #[test]
    fn list_does_not_crash() {
        let _ = list();
    }
}
