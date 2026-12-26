//! `/api/trips`: a User's Trips, and one Trip with its Days.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, patch, put},
};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use sqlx::FromRow;
use uuid::Uuid;

use crate::{
    access::{Part, ToChange, ToSee},
    app::App,
    error::Error,
    guard::SignedIn,
    input::{self, Body, Rewrite},
    letters::{self, Letters},
    look::{Background, Colors, Look},
    once::{Added, Once},
    order,
    plan::{self, Plan},
    postcards::{self, Postcard},
    route::Route,
    routes::days::{self, MOST_DAYS},
    today::{self, Turn, Zone},
};

const LONGEST_NAME: usize = 80;

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/trips", get(list).post(make))
        .route("/api/trips/{trip}", get(read).patch(rename))
        .route("/api/trips/{trip}/start", put(start))
        .route("/api/trips/{trip}/look", patch(wear))
        .route("/api/trips/{trip}/letters", put(fill))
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
    #[serde(flatten)]
    #[sqlx(flatten)]
    part: Part,
    #[sqlx(skip)]
    letters: Letters,
}

#[derive(Serialize, FromRow)]
struct Listed {
    #[serde(flatten)]
    #[sqlx(flatten)]
    trip: Trip,
    /// How many.
    days: i64,
    #[sqlx(skip)]
    today: Vec<Turn>,
}

/// Every Trip this User can see, the last one made first.
async fn list(State(app): State<Arc<App>>, SignedIn(user): SignedIn, zone: Zone) -> Result<Json<Vec<Listed>>, Error> {
    let mut now = plan::at_one_moment(&app.database).await?;
    let mut trips: Vec<Listed> = sqlx::query_as(
        "SELECT trips.*, role, traveling, (SELECT count(*) FROM days WHERE trip_id = trips.id) AS days
         FROM trips JOIN trip_people ON trip_id = trips.id WHERE user_id = $1 ORDER BY made DESC",
    )
    .bind(&user.id)
    .fetch_all(&mut *now)
    .await?;
    for Listed { trip, days, today } in &mut trips {
        trip.letters = Letters::of(&mut now, trip.id, &trip.name).await?;
        let Some(first) = trip.starts_on else { continue };
        *today = if today::is_far(first, *days as usize, app.clock.now()) {
            today::from_afar(first, *days as usize, &zone)
        } else {
            let plan = Plan::read(&mut now, trip.id, trip.part.may_see_private()).await?;
            today::turns(&plan, trip.part.traveling.then_some(&*user.id), &zone)
        };
    }
    Ok(Json(trips))
}

#[derive(Serialize)]
struct Opened {
    #[serde(flatten)]
    trip: Trip,
    #[serde(flatten)]
    plan: Plan,
    route: Route,
    today: Vec<Turn>,
    postcards: Vec<Postcard>,
}

async fn read(
    ToSee(trip): ToSee,
    SignedIn(user): SignedIn,
    State(app): State<Arc<App>>,
    zone: Zone,
) -> Result<Json<Opened>, Error> {
    let mut now = plan::at_one_moment(&app.database).await?;
    let mut trip: Trip = sqlx::query_as(
        "SELECT trips.*, role, traveling FROM trips JOIN trip_people ON trip_id = trips.id
         WHERE trips.id = $1 AND user_id = $2",
    )
    .bind(trip)
    .bind(&user.id)
    .fetch_optional(&mut *now)
    .await?
    .ok_or(Error::NotFound)?;
    trip.letters = Letters::of(&mut now, trip.id, &trip.name).await?;
    let plan = Plan::read(&mut now, trip.id, trip.part.may_see_private()).await?;
    let route = Route::through(&plan);
    let today = today::turns(&plan, trip.part.traveling.then_some(&*user.id), &zone);
    let begun = today::begun(&today, app.clock.now());
    let postcards = postcards::of(&mut now, trip.id, &user.id, &plan, &route, begun).await?;
    Ok(Json(Opened {
        trip,
        plan,
        route,
        today,
        postcards,
    }))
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
    once: Once,
    State(app): State<Arc<App>>,
    Body(new): Body<NewTrip>,
) -> Result<Added, Error> {
    let name = input::line(&new.name, LONGEST_NAME)?;
    let days = new.days.unwrap_or(1);
    if !(1..=MOST_DAYS).contains(&days) || !new.starts_on.is_none_or(input::is_likely) {
        return Err(Error::Invalid);
    }
    let worn: Vec<Look> = sqlx::query_as("SELECT colors, background FROM trips WHERE owner_id = $1 ORDER BY made DESC")
        .bind(&user.id)
        .fetch_all(&app.database)
        .await?;
    let look = Look::surprise(&worn)?;
    let mut changes = app.database.begin().await?;
    let trip = Uuid::new_v4();
    if let Some(before) = once.added(&mut changes, None, trip).await? {
        return Ok(Added(before));
    }
    sqlx::query(
        "INSERT INTO trips (id, owner_id, name, starts_on, colors, background) VALUES ($1, $2, $3, $4, $5, $6)",
    )
    .bind(trip)
    .bind(&user.id)
    .bind(name)
    .bind(new.starts_on)
    .bind(look.colors)
    .bind(look.background)
    .execute(&mut *changes)
    .await?;
    sqlx::query("INSERT INTO days (trip_id, position) SELECT $1, generate_series(1, $2)")
        .bind(trip)
        .bind(days)
        .execute(&mut *changes)
        .await?;
    changes.commit().await?;
    Ok(Added(trip))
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

/// Every Day moves along, as its date is worked out from this one. Bookings
/// stay on their dates.
async fn start(
    ToChange(trip): ToChange,
    State(app): State<Arc<App>>,
    Body(Start { starts_on }): Body<Start>,
) -> Result<StatusCode, Error> {
    if !starts_on.is_none_or(input::is_likely) {
        return Err(Error::Invalid);
    }
    let mut changes = app.database.begin().await?;
    days::lock(&mut changes, trip).await?;
    // The first date a Trip gets is no move, so whatever waited for it is right.
    sqlx::query(
        "UPDATE bookings SET day_one = coalesce(day_one, $2), outside_is_right = false
         FROM trips WHERE trips.id = trip_id AND trip_id = $1 AND trips.starts_on IS DISTINCT FROM $2",
    )
    .bind(trip)
    .bind(starts_on)
    .execute(&mut *changes)
    .await?;
    sqlx::query("UPDATE trips SET starts_on = $2 WHERE id = $1")
        .bind(trip)
        .bind(starts_on)
        .execute(&mut *changes)
        .await?;
    order::follow_dates(&mut changes, trip).await?;
    changes.commit().await?;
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

#[derive(Deserialize)]
struct Chosen {
    /// The ids of their entries, in the order of the letters, or none to leave
    /// the choice to Trips.
    photos: Vec<Uuid>,
}

/// Chooses which photos fill the letters of the Trip's name.
async fn fill(
    ToChange(trip): ToChange,
    State(app): State<Arc<App>>,
    Body(Chosen { photos }): Body<Chosen>,
) -> Result<StatusCode, Error> {
    // No name has more letters.
    if photos.len() > LONGEST_NAME {
        return Err(Error::Invalid);
    }
    let mut changes = app.database.begin().await?;
    days::lock(&mut changes, trip).await?;
    letters::choose(&mut changes, trip, &photos).await?;
    changes.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
