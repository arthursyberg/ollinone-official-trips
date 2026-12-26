//! `/api/trips/{trip}/days`: adding and removing the Days of a Trip.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{FromRequestParts, State},
    http::{StatusCode, request::Parts},
    routing::{delete, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use crate::{
    access::{ToChange, id_in_path},
    app::App,
    error::Error,
    input::Body,
    order,
};

/// So that nobody fills the Hub with Days. It is enough for a year.
pub const MOST_DAYS: i32 = 366;

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/trips/{trip}/days", post(add))
        .route("/api/trips/{trip}/days/{day}", delete(remove))
}

/// The `{day}` in the route's address. Whether the Trip has it is for the
/// route to find out.
pub struct DayId(pub Uuid);

impl FromRequestParts<Arc<App>> for DayId {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        id_in_path(parts, app, "day").await.map(Self)
    }
}

/// The Trip's Days in order, which no other request can change until
/// `changes` ends.
pub async fn lock(changes: &mut Transaction<'_, Postgres>, trip: Uuid) -> Result<Vec<(Uuid, i32)>, Error> {
    sqlx::query("SELECT FROM trips WHERE id = $1 FOR UPDATE")
        .bind(trip)
        .fetch_optional(&mut **changes)
        .await?
        .ok_or(Error::NotFound)?;
    let days = sqlx::query_as("SELECT id, position FROM days WHERE trip_id = $1 ORDER BY position")
        .bind(trip)
        .fetch_all(&mut **changes)
        .await?;
    Ok(days)
}

#[derive(Deserialize)]
struct NewDay {
    /// The Day it goes in front of, or none to put it at the end.
    before: Option<Uuid>,
}

async fn add(
    ToChange(trip): ToChange,
    State(app): State<Arc<App>>,
    Body(new): Body<NewDay>,
) -> Result<(StatusCode, Json<Value>), Error> {
    let mut changes = app.database.begin().await?;
    let days = lock(&mut changes, trip).await?;
    let position = match new.before {
        Some(before) => days.iter().find(|(id, _)| *id == before).ok_or(Error::NotFound)?.1,
        None => days.last().map_or(1, |(_, position)| position + 1),
    };
    if days.len() >= MOST_DAYS as usize {
        return Err(Error::Conflict("too_many_days"));
    }
    sqlx::query("UPDATE days SET position = position + 1 WHERE trip_id = $1 AND position >= $2")
        .bind(trip)
        .bind(position)
        .execute(&mut *changes)
        .await?;
    let day: Uuid = sqlx::query_scalar("INSERT INTO days (trip_id, position) VALUES ($1, $2) RETURNING id")
        .bind(trip)
        .bind(position)
        .fetch_one(&mut *changes)
        .await?;
    changes.commit().await?;
    Ok((StatusCode::CREATED, Json(json!({ "id": day }))))
}

async fn remove(ToChange(trip): ToChange, DayId(day): DayId, State(app): State<Arc<App>>) -> Result<StatusCode, Error> {
    let mut changes = app.database.begin().await?;
    let days = lock(&mut changes, trip).await?;
    if !days.iter().any(|(id, _)| *id == day) {
        return Err(Error::NotFound);
    }
    if days.len() == 1 {
        return Err(Error::Conflict("last_day"));
    }
    let entries: bool = sqlx::query_scalar("SELECT EXISTS (SELECT FROM entries WHERE day_id = $1)")
        .bind(day)
        .fetch_one(&mut *changes)
        .await?;
    if entries {
        return Err(Error::Conflict("day_has_entries"));
    }
    order::send_to_ideas(&mut changes, trip, day).await?;
    sqlx::query("DELETE FROM days WHERE id = $1")
        .bind(day)
        .execute(&mut *changes)
        .await?;
    changes.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
