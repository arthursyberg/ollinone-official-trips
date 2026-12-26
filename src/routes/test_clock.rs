//! `POST /test/clock` with `{"now": "2026-06-15T09:00:00Z"}` stops Trips'
//! clock there. Only test builds have it.

use std::sync::Arc;

use axum::{Json, Router, extract::State, routing::post};
use chrono::{DateTime, Utc};
use serde::Deserialize;

use crate::app::App;

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/test/clock", post(set))
}

#[derive(Deserialize)]
struct Time {
    now: DateTime<Utc>,
}

async fn set(State(app): State<Arc<App>>, Json(time): Json<Time>) {
    app.clock.set(time.now);
    // They would notice at their next beat, which is too long for a test.
    app.live.check_listeners();
}
