type Res = Result<(), Box<dyn std::error::Error + Send + Sync>>;

async fn run() -> Res {
    let port = std::env::var("DANDANA_PORT").ok().and_then(|p| p.parse().ok()).unwrap_or(8793);
    let dir = dandana_server::data_dir();
    let app = dandana_server::router(&dir)?;
    let l = dandana_server::listen(&dir, port)?;
    println!("Dandana POS: http://127.0.0.1:{port}  (ma'lumotlar: {})", dir.display());
    dandana_server::serve(l, app).await?;
    Ok(())
}

#[tokio::main]
async fn main() {
    if let Err(e) = run().await {
        eprintln!("Ishga tushmadi: {e}");
        std::process::exit(1);
    }
}
