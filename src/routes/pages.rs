//! The pages: one HTML shell for all of them, and the files it loads. What a
//! page shows comes from `/api/`, so the shell and the files are the same for
//! everyone.

use std::sync::Arc;

use axum::{
    Router,
    extract::State,
    http::{HeaderValue, Method, header},
    response::Html,
    routing::{any, get},
};
use tower::ServiceBuilder;
use tower_http::{services::ServeDir, set_header::SetResponseHeaderLayer};

use crate::{app::App, config::Config, error::Error};

/// Every address that no other route has. The page itself says so if it
/// doesn't exist.
pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/{*rest}", any(async || Error::NotFound))
        .fallback(page)
}

pub fn open_routes(config: &Config) -> Router<Arc<App>> {
    // Vite puts a hash of the contents in the name of each file.
    let forever = HeaderValue::from_static("public, max-age=31536000, immutable");
    let assets = ServiceBuilder::new()
        .layer(SetResponseHeaderLayer::overriding(
            header::CACHE_CONTROL,
            move |response: &axum::http::Response<_>| response.status().is_success().then(|| forever.clone()),
        ))
        .service(ServeDir::new(config.pages.join("assets")));
    Router::new()
        .route("/signed-out", get(signed_out))
        .nest_service("/assets", assets)
}

async fn signed_out(State(app): State<Arc<App>>) -> Result<Html<String>, Error> {
    shell(&app).await
}

async fn page(State(app): State<Arc<App>>, method: Method) -> Result<Html<String>, Error> {
    if method.is_safe() {
        shell(&app).await
    } else {
        Err(Error::NotFound)
    }
}

pub async fn shell(app: &App) -> Result<Html<String>, Error> {
    Ok(Html(
        tokio::fs::read_to_string(app.config.pages.join("index.html")).await?,
    ))
}
