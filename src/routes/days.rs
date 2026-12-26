//! `/api/trips/{trip}/days`: adding and removing the Days of a Trip.

use std::sync::Arc;

use axum::{
    Router,
    extract::{FromRequestParts, State},
    http::{StatusCode, request::Parts},
    routing::{delete, post},
};
use serde::Deserialize;
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use crate::{
    access::{ToChange, id_in_path},
    app::App,
    error::Error,
    input::Body,
    once::{Added, Once},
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
    once: Once,
    State(app): State<Arc<App>>,
    Body(new): Body<NewDay>,
) -> Result<Added, Error> {
    let mut changes = app.database.begin().await?;
    let days = lock(&mut changes, trip).await?;
    let day = Uuid::new_v4();
    if let Some(before) = once.added(&mut changes, Some(trip), day).await? {
        return Ok(Added(before));
    }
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
    sqlx::query("INSERT INTO days (id, trip_id, position) VALUES ($1, $2, $3)")
        .bind(day)
        .bind(trip)
        .bind(position)
        .execute(&mut *changes)
        .await?;
    if new.before.is_some() {
        // The Days from here on are a day later now, and Bookings are not.
        sqlx::query(
            "UPDATE bookings SET day_one = day_one - 1 FROM trips
             WHERE trips.id = trip_id AND trip_id = $1
                 AND bookings.starts_on < trips.starts_on + $3
                 AND coalesce(ends_on, bookings.starts_on) >= trips.starts_on + $2",
        )
        .bind(trip)
        .bind(days.iter().filter(|(_, other)| *other < position).count() as i32)
        .bind(days.len() as i32)
        .execute(&mut *changes)
        .await?;
    }
    order::follow_dates(&mut changes, trip).await?;
    changes.commit().await?;
    Ok(Added(day))
}

async fn remove(ToChange(trip): ToChange, DayId(day): DayId, State(app): State<Arc<App>>) -> Result<StatusCode, Error> {
    let mut changes = app.database.begin().await?;
    let days = lock(&mut changes, trip).await?;
    let index = days.iter().position(|(id, _)| *id == day).ok_or(Error::NotFound)? as i32;
    if days.len() == 1 {
        return Err(Error::Conflict("last_day"));
    }
    // A stay is also on the nights between its ends.
    let booked: bool = sqlx::query_scalar(
        "SELECT EXISTS (
             SELECT FROM bookings JOIN trips ON trips.id = trip_id
             WHERE trip_id = $1 AND (
                 trips.starts_on + $2 IN (bookings.starts_on, ends_on)
                 OR kind = 'stay' AND trips.starts_on + $2 BETWEEN bookings.starts_on AND ends_on
             )
         )",
    )
    .bind(trip)
    .bind(index)
    .fetch_one(&mut *changes)
    .await?;
    let entries: bool = sqlx::query_scalar("SELECT EXISTS (SELECT FROM entries WHERE day_id = $1)")
        .bind(day)
        .fetch_one(&mut *changes)
        .await?;
    if booked || entries {
        return Err(Error::Conflict("day_in_use"));
    }
    // The Days after it are a day earlier now, and Bookings are not. One that
    // was inside the Trip's dates may be outside now.
    sqlx::query(
        "UPDATE bookings SET
             day_one = CASE WHEN coalesce(ends_on, bookings.starts_on) > trips.starts_on + $2
                 THEN day_one + 1 ELSE day_one END,
             outside_is_right = outside_is_right AND NOT (bookings.starts_on >= trips.starts_on
                 AND coalesce(ends_on, bookings.starts_on) < trips.starts_on + $3)
         FROM trips
         WHERE trips.id = trip_id AND trip_id = $1 AND bookings.starts_on < trips.starts_on + $3",
    )
    .bind(trip)
    .bind(index)
    .bind(days.len() as i32)
    .execute(&mut *changes)
    .await?;
    order::send_to_ideas(&mut changes, trip, day).await?;
    sqlx::query("DELETE FROM days WHERE id = $1")
        .bind(day)
        .execute(&mut *changes)
        .await?;
    order::follow_dates(&mut changes, trip).await?;
    changes.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
