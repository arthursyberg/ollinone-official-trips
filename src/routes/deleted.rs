//! Deleting a Trip, and `/api/recently-deleted`, from where its Owner can
//! bring it back until `src/erasing.rs` erases it.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{delete, get, post},
};
use chrono::{DateTime, Utc};
use serde::Serialize;
use sqlx::FromRow;
use uuid::Uuid;

use crate::{
    access::{ToBringBack, ToShare},
    app::App,
    erasing::KEPT,
    error::Error,
    guard::SignedIn,
    look::Look,
};

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/trips/{trip}", delete(remove))
        .route("/api/recently-deleted", get(list))
        .route("/api/recently-deleted/{trip}/restore", post(restore))
}

/// Hides the Trip from everyone at once. Everything about it stays as it is.
async fn remove(ToShare(trip): ToShare, State(app): State<Arc<App>>) -> Result<StatusCode, Error> {
    sqlx::query("UPDATE trips SET deleted_at = $2 WHERE id = $1 AND deleted_at IS NULL")
        .bind(trip)
        .bind(app.clock.now())
        .execute(&app.database)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
struct Deleted {
    id: Uuid,
    name: String,
    #[sqlx(flatten)]
    look: Look,
    /// Until when it can be brought back.
    gone_at: DateTime<Utc>,
}

/// The Trips this User can bring back, the last one deleted first.
async fn list(State(app): State<Arc<App>>, SignedIn(user): SignedIn) -> Result<Json<Vec<Deleted>>, Error> {
    let trips = sqlx::query_as(
        "SELECT *, deleted_at + $3 AS gone_at FROM trips
         WHERE owner_id = $1 AND deleted_at + $3 > $2 ORDER BY deleted_at DESC, made DESC",
    )
    .bind(&user.id)
    .bind(app.clock.now())
    .bind(KEPT)
    .fetch_all(&app.database)
    .await?;
    Ok(Json(trips))
}

async fn restore(ToBringBack(trip): ToBringBack, State(app): State<Arc<App>>) -> Result<StatusCode, Error> {
    let restored = sqlx::query("UPDATE trips SET deleted_at = NULL WHERE id = $1")
        .bind(trip)
        .execute(&app.database)
        .await?;
    // It was erased since the last look.
    if restored.rows_affected() == 0 {
        return Err(Error::NotFound);
    }
    Ok(StatusCode::NO_CONTENT)
}
