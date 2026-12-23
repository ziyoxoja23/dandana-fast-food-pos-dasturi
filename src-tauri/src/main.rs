#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use tauri::{WebviewUrl, WebviewWindowBuilder, async_runtime};

const PORT: u16 = 8793;

fn start() -> Result<(), Box<dyn std::error::Error + Send + Sync>> {
    let dir = dandana_server::data_dir();
    let app = dandana_server::router(&dir)?;
    let l = dandana_server::listen(&dir, PORT)?;
    async_runtime::spawn(async move {
        if let Err(e) = dandana_server::serve(l, app).await {
            eprintln!("Server to'xtadi: {e}");
        }
    });
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .setup(|app| {
            let (url, err) = match start() {
                Ok(()) => (WebviewUrl::External(format!("http://127.0.0.1:{PORT}").parse()?), String::new()),
                Err(e) => (WebviewUrl::App("index.html".into()), e.to_string()),
            };
            WebviewWindowBuilder::new(app, "main", url)
                .title("Dandana POS")
                .inner_size(1280.0, 800.0)
                .min_inner_size(1000.0, 640.0)
                .maximized(true)
                .initialization_script(format!("window.__ERR__ = {err:?};"))
                .build()?;
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("Tauri oynasi ochilmadi");
}
