use std::fs::{File, OpenOptions};
use std::io::Write;
use std::path::Path;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LockError {
  AlreadyRunning,
}

pub struct SingleInstanceLock {
  _file: File,
  #[cfg(windows)]
  mutex: isize,
}

impl SingleInstanceLock {
  pub fn acquire(app_data_dir: &Path, identifier: &str) -> Result<Self, LockError> {
    let lock_name = format!("Local\\{identifier}.instance.lock");
    Self::acquire_in_dir(app_data_dir, &lock_name)
  }

  pub fn acquire_in_dir(dir: &Path, mutex_name: &str) -> Result<Self, LockError> {
    let _ = std::fs::create_dir_all(dir);
    let lock_path = dir.join(".instance.lock");

    #[cfg(windows)]
    {
      use std::os::windows::fs::OpenOptionsExt;
      use windows_sys::Win32::Foundation::{
        CloseHandle, GetLastError, ERROR_ACCESS_DENIED, ERROR_ALREADY_EXISTS,
      };
      use windows_sys::Win32::System::Threading::CreateMutexW;

      let wide: Vec<u16> = mutex_name.encode_utf16().chain(Some(0)).collect();
      let handle = unsafe { CreateMutexW(std::ptr::null(), 1, wide.as_ptr()) };
      let err = unsafe { GetLastError() };
      if handle.is_null() {
        return Err(LockError::AlreadyRunning);
      }
      if err == ERROR_ALREADY_EXISTS || err == ERROR_ACCESS_DENIED {
        unsafe {
          CloseHandle(handle);
        }
        return Err(LockError::AlreadyRunning);
      }

      let file = match OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .share_mode(1)
        .open(&lock_path)
      {
        Ok(f) => f,
        Err(_) => {
          unsafe {
            windows_sys::Win32::System::Threading::ReleaseMutex(handle);
            CloseHandle(handle);
          }
          return Err(LockError::AlreadyRunning);
        }
      };

      let mut file = file;
      let _ = file.set_len(0);
      let _ = writeln!(file, "{}", std::process::id());
      let _ = file.flush();

      Ok(Self {
        _file: file,
        mutex: handle as isize,
      })
    }

    #[cfg(unix)]
    {
      let _ = mutex_name;
      use std::os::unix::io::AsRawFd;

      let mut file = OpenOptions::new()
        .read(true)
        .write(true)
        .create(true)
        .truncate(false)
        .open(&lock_path)
        .map_err(|_| LockError::AlreadyRunning)?;

      let rc = unsafe { libc::flock(file.as_raw_fd(), libc::LOCK_EX | libc::LOCK_NB) };
      if rc != 0 {
        return Err(LockError::AlreadyRunning);
      }

      let _ = file.set_len(0);
      let _ = writeln!(file, "{}", std::process::id());
      let _ = file.flush();

      Ok(Self { _file: file })
    }
  }
}

#[cfg(windows)]
impl Drop for SingleInstanceLock {
  fn drop(&mut self) {
    use windows_sys::Win32::Foundation::CloseHandle;
    use windows_sys::Win32::System::Threading::ReleaseMutex;

    if self.mutex != 0 {
      unsafe {
        ReleaseMutex(self.mutex as _);
        CloseHandle(self.mutex as _);
      }
      self.mutex = 0;
    }
  }
}

#[cfg(windows)]
pub fn focus_existing_window_windows(app_data_dir: &Path, identifier: &str) {
  use windows::core::{BOOL, HSTRING};
  use windows::Win32::Foundation::{HWND, LPARAM};
  use windows::Win32::UI::WindowsAndMessaging::{
    AllowSetForegroundWindow, EnumWindows, FindWindowW, GetClassNameW, GetWindowThreadProcessId,
    IsIconic, SetForegroundWindow, ShowWindow, SW_RESTORE, SW_SHOW,
  };

  struct EnumTarget {
    pid: u32,
    si_class: String,
    found: HWND,
  }

  unsafe extern "system" fn find_main_window_proc(hwnd: HWND, lparam: LPARAM) -> BOOL {
    let target = &mut *(lparam.0 as *mut EnumTarget);
    let mut win_pid: u32 = 0;
    GetWindowThreadProcessId(hwnd, Some(&mut win_pid));
    if win_pid != target.pid {
      return BOOL(1);
    }
    let mut buf = [0u16; 128];
    let len = GetClassNameW(hwnd, &mut buf);
    if len <= 0 {
      return BOOL(1);
    }
    let class_name = String::from_utf16_lossy(&buf[..len as usize]);
    if class_name == target.si_class || class_name != "Tauri Window" {
      return BOOL(1);
    }
    target.found = hwnd;
    BOOL(0)
  }

  unsafe {
    let si_class_str = format!("{identifier}-sic");
    let mut pid: u32 = std::fs::read_to_string(app_data_dir.join(".instance.lock"))
      .ok()
      .and_then(|s| s.trim().parse::<u32>().ok())
      .unwrap_or(0);

    if pid == 0 {
      let si_class = HSTRING::from(si_class_str.as_str());
      let si_title = HSTRING::from(format!("{identifier}-siw"));
      if let Ok(si_hwnd) = FindWindowW(&si_class, &si_title) {
        if !si_hwnd.is_invalid() {
          GetWindowThreadProcessId(si_hwnd, Some(&mut pid));
        }
      }
    }

    let mut hwnd = HWND::default();
    if pid != 0 {
      let mut target = EnumTarget {
        pid,
        si_class: si_class_str,
        found: HWND::default(),
      };
      let _ = EnumWindows(
        Some(find_main_window_proc),
        LPARAM(&mut target as *mut EnumTarget as isize),
      );
      hwnd = target.found;
    }

    if hwnd.is_invalid() {
      let tauri_class = HSTRING::from("Tauri Window");
      let main_title = HSTRING::from(crate::session_manager::APP_TITLE);
      hwnd = FindWindowW(&tauri_class, &main_title).unwrap_or_default();
      if !hwnd.is_invalid() && pid == 0 {
        GetWindowThreadProcessId(hwnd, Some(&mut pid));
      }
    }

    if !hwnd.is_invalid() {
      if pid != 0 {
        let _ = AllowSetForegroundWindow(pid);
      }
      let cmd = if IsIconic(hwnd).as_bool() {
        SW_RESTORE
      } else {
        SW_SHOW
      };
      let _ = ShowWindow(hwnd, cmd);
      let _ = SetForegroundWindow(hwnd);
    }
  }
}

#[cfg(test)]
mod tests {
  use super::*;

  #[test]
  fn single_instance_lock_enforces_exclusivity_and_releases_on_drop() {
    let dir = std::env::temp_dir().join(format!("strata-lock-test-{}", uuid::Uuid::new_v4()));
    let name = format!("Local\\strata-test-{}", uuid::Uuid::new_v4());

    let first = SingleInstanceLock::acquire_in_dir(&dir, &name).expect("first lock acquires");
    let pid_text = std::fs::read_to_string(dir.join(".instance.lock")).expect("pid file readable");
    assert_eq!(pid_text.trim(), std::process::id().to_string());

    assert_eq!(
      SingleInstanceLock::acquire_in_dir(&dir, &name).err(),
      Some(LockError::AlreadyRunning)
    );

    drop(first);
    let second = SingleInstanceLock::acquire_in_dir(&dir, &name).expect("re-acquire after drop");
    drop(second);

    let _ = std::fs::remove_dir_all(&dir);
  }
}
