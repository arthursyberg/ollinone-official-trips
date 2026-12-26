//! `/api/trips/{trip}/stops`: the Stops on a Trip's Days, and its Ideas, which
//! are Stops without a Day.

use std::sync::Arc;

use axum::{
    Router,
    extract::{FromRequestParts, State},
    http::{StatusCode, request::Parts},
    routing::{patch, post, put},
};
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::{
    access::{ToChange, id_in_path},
    app::App,
    error::Error,
    input::{self, Body, Rewrite, TimeOfDay, given},
    once::{Added, Once},
    order::{self, Place},
    routes::days,
    town::{self, Town},
};

const LONGEST_NAME: usize = 120;
const LONGEST_NOTE: usize = 5000;
/// So that nobody fills the Hub with Stops.
const MOST_STOPS: i64 = 2000;

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/trips/{trip}/stops", post(add))
        .route("/api/trips/{trip}/stops/{stop}", patch(change).delete(remove))
        .route("/api/trips/{trip}/stops/{stop}/place", put(place))
}

/// The `{stop}` in the route's address. Whether the Trip has it is for the
/// route to find out.
pub struct StopId(pub Uuid);

impl FromRequestParts<Arc<App>> for StopId {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        id_in_path(parts, app, "stop").await.map(Self)
    }
}

/// A Stop as the pages get it, in the order of its Day.
#[derive(Serialize, FromRow)]
pub struct Stop {
    pub id: Uuid,
    #[serde(skip)]
    pub day_id: Option<Uuid>,
    #[serde(skip)]
    pub position: i32,
    pub name: String,
    pub time: Option<TimeOfDay>,
    pub address: String,
    pub town: Option<Town>,
    pub note: String,
    pub skipped: bool,
}

#[derive(Deserialize)]
struct NewStop {
    /// The Day it goes on, or `null` for an Idea.
    #[serde(deserialize_with = "Option::deserialize")]
    day: Option<Uuid>,
    name: String,
    time: Option<TimeOfDay>,
    #[serde(default)]
    address: String,
    /// `null` for none. If it doesn't say, Trips works it out from the address.
    #[serde(default, deserialize_with = "given")]
    town: Option<Option<Town>>,
    #[serde(default)]
    note: String,
}

async fn add(
    ToChange(trip): ToChange,
    once: Once,
    State(app): State<Arc<App>>,
    Body(new): Body<NewStop>,
) -> Result<Added, Error> {
    let name = input::line(&new.name, LONGEST_NAME)?;
    let note = input::text(&new.note, LONGEST_NOTE)?;
    let address = town::address(&new.address)?;
    let town = match new.town {
        Some(picked) => picked,
        None => town::guess(&app.database, trip, &address).await?.town.map(Town::from),
    };
    let mut changes = app.database.begin().await?;
    let days = days::lock(&mut changes, trip).await?;
    let stop = Uuid::new_v4();
    if let Some(before) = once.added(&mut changes, Some(trip), stop).await? {
        return Ok(Added(before));
    }
    has_day(&days, new.day)?;
    let stops: i64 = sqlx::query_scalar("SELECT count(*) FROM stops WHERE trip_id = $1")
        .bind(trip)
        .fetch_one(&mut *changes)
        .await?;
    if stops >= MOST_STOPS {
        return Err(Error::Conflict("too_many_stops"));
    }
    sqlx::query(
        "INSERT INTO stops (id, trip_id, day_id, position, name, time, note, address, town)
         VALUES ($1, $2, $3, 0, $4, $5, $6, $7, $8)",
    )
    .bind(stop)
    .bind(trip)
    .bind(new.day)
    .bind(name)
    .bind(new.time)
    .bind(note)
    .bind(address)
    .bind(town)
    .execute(&mut *changes)
    .await?;
    order::put(&mut changes, trip, new.day, stop, Place::End).await?;
    changes.commit().await?;
    Ok(Added(stop))
}

/// What changes about a Stop. The rest stays as it is.
#[derive(Deserialize)]
struct Changed {
    #[serde(default, deserialize_with = "given")]
    name: Option<Rewrite>,
    /// `null` for a Stop without a time.
    #[serde(default, deserialize_with = "given")]
    time: Option<Option<TimeOfDay>>,
    #[serde(default, deserialize_with = "given")]
    address: Option<Rewrite>,
    /// `null` for none. If only the address changes, Trips works it out from that.
    #[serde(default, deserialize_with = "given")]
    town: Option<Option<Town>>,
    #[serde(default, deserialize_with = "given")]
    note: Option<Rewrite>,
    #[serde(default, deserialize_with = "given")]
    skipped: Option<bool>,
}

async fn change(
    ToChange(trip): ToChange,
    StopId(stop): StopId,
    State(app): State<Arc<App>>,
    Body(new): Body<Changed>,
) -> Result<StatusCode, Error> {
    let town = match (new.town, &new.address) {
        (None, Some(address)) => {
            let address = town::address(address.now())?;
            Some(town::guess(&app.database, trip, &address).await?.town.map(Town::from))
        }
        (picked, _) => picked,
    };
    let mut changes = app.database.begin().await?;
    days::lock(&mut changes, trip).await?;
    let (day, name, address, note): (Option<Uuid>, String, String, String) =
        sqlx::query_as("SELECT day_id, name, address, note FROM stops WHERE id = $1 AND trip_id = $2")
            .bind(stop)
            .bind(trip)
            .fetch_optional(&mut *changes)
            .await?
            .ok_or(Error::NotFound)?;
    let name = new
        .name
        .map(|new| new.over(&name, |text| input::line(text, LONGEST_NAME)));
    let address = new.address.map(|new| new.over(&address, town::address));
    let note = new
        .note
        .map(|new| new.over(&note, |text| input::text(text, LONGEST_NOTE)));
    if day.is_none() && new.skipped == Some(true) {
        return Err(Error::Conflict("no_day"));
    }
    sqlx::query(
        "UPDATE stops SET name = coalesce($2, name), time = CASE WHEN $3 THEN $4 ELSE time END,
             note = coalesce($5, note), skipped = coalesce($6, skipped),
             address = coalesce($7, address), town = CASE WHEN $8 THEN $9 ELSE town END
         WHERE id = $1",
    )
    .bind(stop)
    .bind(name.transpose()?)
    .bind(new.time.is_some())
    .bind(new.time.flatten())
    .bind(note.transpose()?)
    .bind(new.skipped)
    .bind(address.transpose()?)
    .bind(town.is_some())
    .bind(town.flatten())
    .execute(&mut *changes)
    .await?;
    if new.time.is_some() {
        order::put(&mut changes, trip, day, stop, Place::Here).await?;
    }
    changes.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct NewPlace {
    /// The Day it goes on, or `null` for the Ideas.
    #[serde(deserialize_with = "Option::deserialize")]
    day: Option<Uuid>,
    /// What it goes in front of there, or none to put it at the end.
    before: Option<Uuid>,
}

async fn place(
    ToChange(trip): ToChange,
    StopId(stop): StopId,
    State(app): State<Arc<App>>,
    Body(NewPlace { day, before }): Body<NewPlace>,
) -> Result<StatusCode, Error> {
    let mut changes = app.database.begin().await?;
    let days = days::lock(&mut changes, trip).await?;
    has_day(&days, day)?;
    if day.is_none() {
        // An Idea has no Day, so what was written about it stays on this one.
        sqlx::query("UPDATE entries SET stop_id = NULL WHERE stop_id = $1 AND trip_id = $2")
            .bind(stop)
            .bind(trip)
            .execute(&mut *changes)
            .await?;
    }
    // Its entries go along to another Day. An Idea is still open, so one that was skipped no longer is.
    sqlx::query("UPDATE stops SET day_id = $3, skipped = skipped AND $3 IS NOT NULL WHERE id = $1 AND trip_id = $2")
        .bind(stop)
        .bind(trip)
        .bind(day)
        .execute(&mut *changes)
        .await?;
    order::put(&mut changes, trip, day, stop, before.map_or(Place::End, Place::Before)).await?;
    changes.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Deletes a Stop or an Idea for good. Its entries stay on the Day.
async fn remove(
    ToChange(trip): ToChange,
    StopId(stop): StopId,
    State(app): State<Arc<App>>,
) -> Result<StatusCode, Error> {
    let mut changes = app.database.begin().await?;
    days::lock(&mut changes, trip).await?;
    let deleted = sqlx::query("DELETE FROM stops WHERE id = $1 AND trip_id = $2")
        .bind(stop)
        .bind(trip)
        .execute(&mut *changes)
        .await?;
    if deleted.rows_affected() == 0 {
        return Err(Error::NotFound);
    }
    changes.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Refuses a Day that isn't one of these. The Ideas are always there.
fn has_day(days: &[(Uuid, i32)], day: Option<Uuid>) -> Result<(), Error> {
    if day.is_none_or(|day| days.iter().any(|(id, _)| *id == day)) {
        Ok(())
    } else {
        Err(Error::NotFound)
    }
}
