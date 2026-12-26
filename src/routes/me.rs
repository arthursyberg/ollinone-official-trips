//! `GET /api/me`: who is signed in, as `{"username": "ana"}`.

use std::sync::Arc;

use axum::{Json, Router, routing::get};
use serde::Serialize;

use crate::{app::App, guard::SignedIn};

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/api/me", get(me))
}

#[derive(Serialize)]
struct Me {
    username: String,
}

async fn me(SignedIn(user): SignedIn) -> Json<Me> {
    Json(Me {
        username: user.username,
    })
}
