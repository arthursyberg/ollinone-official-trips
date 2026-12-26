//! `/api/trips`: a User's Trips, and one Trip with its Days.

use std::{collections::HashMap, sync::Arc};

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, patch, put},
};
use chrono::{Datelike, Days, NaiveDate};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::FromRow;
use uuid::Uuid;

use crate::{
    access::{Role, ToChange, ToSee},
    app::App,
    error::Error,
    guard::SignedIn,
    input::{self, Body, Rewrite},
    look::{Background, Colors, Look},
    routes::{days::MOST_DAYS, stops::Stop},
};

const LONGEST_NAME: usize = 80;

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/trips", get(list).post(make))
        .route("/api/trips/{trip}", get(read).patch(rename))
        .route("/api/trips/{trip}/start", put(start))
        .route("/api/trips/{trip}/look", patch(wear))
}

#[derive(Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
struct Trip {
    id: Uuid,
    name: String,
    #[sqlx(flatten)]
    look: Look,
    starts_on: Option<NaiveDate>,
    /// What the User who asks is to it.
    role: Role,
}

#[derive(Serialize, FromRow)]
struct Listed {
    #[serde(flatten)]
    #[sqlx(flatten)]
    trip: Trip,
    /// How many.
    days: i64,
}

/// Every Trip this User can see, the last one made first.
async fn list(State(app): State<Arc<App>>, SignedIn(user): SignedIn) -> Result<Json<Vec<Listed>>, Error> {
    let trips = sqlx::query_as(
        "SELECT trips.*, role, (SELECT count(*) FROM days WHERE trip_id = trips.id) AS days
         FROM trips JOIN trip_people ON trip_id = trips.id WHERE user_id = $1 ORDER BY made DESC",
    )
    .bind(&user.id)
    .fetch_all(&app.database)
    .await?;
    Ok(Json(trips))
}

#[derive(Serialize)]
struct Opened {
    #[serde(flatten)]
    trip: Trip,
    days: Vec<Day>,
    ideas: Vec<Stop>,
}

#[derive(Serialize)]
struct Day {
    id: Uuid,
    /// From 1, by its place in the Trip.
    number: usize,
    date: Option<NaiveDate>,
    /// Everything on it, in one order.
    items: Vec<Stop>,
}

async fn read(
    ToSee(trip): ToSee,
    SignedIn(user): SignedIn,
    State(app): State<Arc<App>>,
) -> Result<Json<Opened>, Error> {
    // All of it as it was at one moment, whatever changes meanwhile.
    let mut now = app
        .database
        .begin_with("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .await?;
    let days: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM days WHERE trip_id = $1 ORDER BY position")
        .bind(trip)
        .fetch_all(&mut *now)
        .await?;
    let stops: Vec<Stop> = sqlx::query_as("SELECT * FROM stops WHERE trip_id = $1 ORDER BY position")
        .bind(trip)
        .fetch_all(&mut *now)
        .await?;
    let trip: Trip = sqlx::query_as(
        "SELECT trips.*, role FROM trips JOIN trip_people ON trip_id = trips.id WHERE trips.id = $1 AND user_id = $2",
    )
    .bind(trip)
    .bind(&user.id)
    .fetch_optional(&mut *now)
    .await?
    .ok_or(Error::NotFound)?;
    now.commit().await?;

    let mut on_days: HashMap<Option<Uuid>, Vec<Stop>> = HashMap::new();
    for stop in stops {
        on_days.entry(stop.day_id).or_default().push(stop);
    }
    let days = days
        .into_iter()
        .enumerate()
        .map(|(i, id)| Day {
            id,
            number: i + 1,
            date: trip
                .starts_on
                .and_then(|start| start.checked_add_days(Days::new(i as u64))),
            items: on_days.remove(&Some(id)).unwrap_or_default(),
        })
        .collect();
    let ideas = on_days.remove(&None).unwrap_or_default();
    Ok(Json(Opened { trip, days, ideas }))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewTrip {
    name: String,
    /// One, if it doesn't say.
    days: Option<i32>,
    starts_on: Option<NaiveDate>,
}

async fn make(
    SignedIn(user): SignedIn,
    State(app): State<Arc<App>>,
    Body(new): Body<NewTrip>,
) -> Result<(StatusCode, Json<Value>), Error> {
    let name = input::line(&new.name, LONGEST_NAME)?;
    let days = new.days.unwrap_or(1);
    if !(1..=MOST_DAYS).contains(&days) || !new.starts_on.is_none_or(is_likely) {
        return Err(Error::Invalid);
    }
    let worn: Vec<Look> = sqlx::query_as("SELECT colors, background FROM trips WHERE owner_id = $1 ORDER BY made DESC")
        .bind(&user.id)
        .fetch_all(&app.database)
        .await?;
    let look = Look::surprise(&worn)?;
    let mut changes = app.database.begin().await?;
    let trip: Uuid = sqlx::query_scalar(
        "INSERT INTO trips (owner_id, name, starts_on, colors, background) VALUES ($1, $2, $3, $4, $5) RETURNING id",
    )
    .bind(&user.id)
    .bind(name)
    .bind(new.starts_on)
    .bind(look.colors)
    .bind(look.background)
    .fetch_one(&mut *changes)
    .await?;
    sqlx::query("INSERT INTO days (trip_id, position) SELECT $1, generate_series(1, $2)")
        .bind(trip)
        .bind(days)
        .execute(&mut *changes)
        .await?;
    changes.commit().await?;
    Ok((StatusCode::CREATED, Json(json!({ "id": trip }))))
}

#[derive(Deserialize)]
struct Renamed {
    name: Rewrite,
}

async fn rename(
    ToChange(trip): ToChange,
    State(app): State<Arc<App>>,
    Body(Renamed { name }): Body<Renamed>,
) -> Result<StatusCode, Error> {
    let mut changes = app.database.begin().await?;
    let now: String = sqlx::query_scalar("SELECT name FROM trips WHERE id = $1 FOR UPDATE")
        .bind(trip)
        .fetch_optional(&mut *changes)
        .await?
        .ok_or(Error::NotFound)?;
    sqlx::query("UPDATE trips SET name = $2 WHERE id = $1")
        .bind(trip)
        .bind(name.over(&now, |text| input::line(text, LONGEST_NAME))?)
        .execute(&mut *changes)
        .await?;
    changes.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Start {
    /// The date of Day 1, or `null` for a Trip without dates.
    #[serde(deserialize_with = "Option::deserialize")]
    starts_on: Option<NaiveDate>,
}

/// Every Day moves along, as its date is worked out from this one.
async fn start(
    ToChange(trip): ToChange,
    State(app): State<Arc<App>>,
    Body(Start { starts_on }): Body<Start>,
) -> Result<StatusCode, Error> {
    if !starts_on.is_none_or(is_likely) {
        return Err(Error::Invalid);
    }
    sqlx::query("UPDATE trips SET starts_on = $2 WHERE id = $1")
        .bind(trip)
        .bind(starts_on)
        .execute(&app.database)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct NewLook {
    colors: Option<Colors>,
    background: Option<Background>,
}

/// Changes the half of the Look that the request names, or both.
async fn wear(
    ToChange(trip): ToChange,
    State(app): State<Arc<App>>,
    Body(look): Body<NewLook>,
) -> Result<StatusCode, Error> {
    sqlx::query("UPDATE trips SET colors = coalesce($2, colors), background = coalesce($3, background) WHERE id = $1")
        .bind(trip)
        .bind(look.colors)
        .bind(look.background)
        .execute(&app.database)
        .await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Whether someone alive could have gone then, or may still. Year 26 is a typo.
fn is_likely(date: NaiveDate) -> bool {
    (1900..2200).contains(&date.year())
}
