//! Only the bundled Particle/Dance Studio can be launched, from the local Dance page.
//! Never accept a path, shell command, arbitrary flag or remote URL from the webview.
use serde::Deserialize;
use std::{
    io::Write,
    process::Command,
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::WebviewWindow;
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons};

#[derive(Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
pub enum Panel {
    Studio,
    Lab,
    Zao,
}

static ACTIVE: AtomicBool = AtomicBool::new(false);
struct Session;
impl Drop for Session {
    fn drop(&mut self) {
        ACTIVE.store(false, Ordering::Release);
    }
}

fn program() -> Result<std::path::PathBuf, String> {
    let name = if cfg!(windows) {
        "particle-dance.exe"
    } else {
        "particle-dance"
    };
    let path = std::env::current_exe()
        .map_err(|e| e.to_string())?
        .with_file_name(name);
    if !path.is_file() {
        return Err("missing-sidecar".into());
    }
    Ok(path)
}

fn local_page(url: &tauri::Url) -> bool {
    matches!(
        (url.scheme(), url.host_str()),
        ("tauri", Some("localhost")) | ("http" | "https", Some("tauri.localhost"))
    ) && url.port().is_none()
        && matches!(url.path(), "/dance/index.html" | "/dance/")
}

#[tauri::command]
pub async fn open_dance(
    window: WebviewWindow,
    panel: Panel,
    english: bool,
    yaml: String,
) -> Result<bool, String> {
    if window.label() != "main" || !local_page(&window.url().map_err(|e| e.to_string())?) {
        return Err("wrong-page".into());
    }
    if yaml.len() > 128 * 1024 || (panel != Panel::Zao && yaml.trim().is_empty()) {
        return Err("invalid-yaml".into());
    }
    if ACTIVE.swap(true, Ordering::AcqRel) {
        return Err("busy".into());
    }
    let session = Session;
    tauri::async_runtime::spawn_blocking(move || {
        let path = program()?;
        let prompt = if english {
            "Open the bundled Particle/Dance v0.12.0 in a separate window?"
        } else {
            "在单独窗口打开内置的 Particle/Dance v0.12.0？"
        };
        if !window
            .dialog()
            .message(prompt)
            .title("MolAstria")
            .buttons(MessageDialogButtons::OkCancel)
            .blocking_show()
        {
            return Ok(false);
        }
        let mut cmd = Command::new(path);
        cmd.args(["gui", "--lang", if english { "en" } else { "zh" }]);
        let config = if panel == Panel::Zao {
            cmd.arg("--zao");
            None
        } else {
            if panel == Panel::Lab {
                cmd.arg("--lab");
            }
            let mut file = tempfile::Builder::new()
                .prefix("molastria-")
                .suffix(".yml")
                .tempfile()
                .map_err(|e| e.to_string())?;
            file.write_all(yaml.as_bytes()).map_err(|e| e.to_string())?;
            let temp = file.into_temp_path();
            cmd.arg(&temp);
            Some(temp)
        };
        #[cfg(windows)]
        {
            use std::os::windows::process::CommandExt;
            cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW: no extra console
        }
        let mut child = cmd.spawn().map_err(|e| e.to_string())?;
        std::thread::spawn(move || {
            let _ = child.wait();
            drop(config);
            drop(session);
        });
        Ok(true)
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn only_local_dance_pages() {
        for s in [
            "tauri://localhost/dance/index.html?lang=en",
            "http://tauri.localhost/dance/",
        ] {
            assert!(local_page(&s.parse().unwrap()));
        }
        for s in [
            "https://molastria.com/dance/",
            "http://localhost/dance/",
            "http://tauri.localhost:8080/dance/",
            "tauri://localhost/particles/",
        ] {
            assert!(!local_page(&s.parse().unwrap()));
        }
        assert!(serde_json::from_str::<Panel>("\"run\"").is_err());
    }
}
