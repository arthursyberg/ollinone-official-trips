//! `GET /healthz`, for the Hub. Anyone can read the answer, so it says
//! nothing, and it depends neither on the Hub nor on the database.

use std::sync::Arc;

use axum::{Router, routing::get};

use crate::app::App;

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/healthz", get(async || "ok"))
}
