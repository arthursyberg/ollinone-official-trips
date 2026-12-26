//! `/api/postcards`: the Postcards of every Trip a User can see, and
//! `/api/trips/{trip}/postcards`: writing one. Those of one Trip are in the
//! Trip itself.
//!
//! Only its author changes a Postcard, and the author or the Trip's Owner
//! removes it, as long as they may change the Trip at all.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{FromRequestParts, State},
    http::{StatusCode, request::Parts},
    routing::{get, patch, post},
};
use chrono::NaiveDate;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::FromRow;
use uuid::Uuid;

use crate::{
    access::{Part, ToChange, id_in_path},
    app::App,
    error::Error,
    guard::SignedIn,
    input::{self, Body, Rewrite, given},
    look::Look,
    plan::{self, Plan},
    postcards::{self, Postcard},
    route::Route,
    routes::{days, journal::is_owner},
    today::{self, Zone},
    town::Town,
};

const LONGEST_MESSAGE: usize = 400;
const LONGEST_ADDRESSEE: usize = 120;
/// No name of a Town has more letters.
const MOST_PHOTOS: usize = 100;
/// So that nobody fills the Hub with Postcards.
const MOST_POSTCARDS: i64 = 500;

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/postcards", get(all))
        .route("/api/trips/{trip}/postcards", post(write))
        .route("/api/trips/{trip}/postcards/{postcard}", patch(change).delete(remove))
}

struct PostcardId(Uuid);

impl FromRequestParts<Arc<App>> for PostcardId {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        id_in_path(parts, app, "postcard").await.map(Self)
    }
}

/// A Trip that has Postcards, with only what its heading and their fronts need.
#[derive(Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
struct FromTrip {
    id: Uuid,
    name: String,
    #[sqlx(flatten)]
    look: Look,
    starts_on: Option<NaiveDate>,
    #[serde(skip)]
    #[sqlx(flatten)]
    part: Part,
    #[serde(skip)]
    days: i64,
    #[serde(skip)]
    has_cards: bool,
    #[sqlx(skip)]
    postcards: Vec<Postcard>,
}

/// The latest Trip first, and those without dates last.
async fn all(State(app): State<Arc<App>>, SignedIn(user): SignedIn, zone: Zone) -> Result<Json<Vec<FromTrip>>, Error> {
    let mut now = plan::at_one_moment(&app.database).await?;
    let trips: Vec<FromTrip> = sqlx::query_as(
        "SELECT trips.*, role, traveling, (SELECT count(*) FROM days WHERE trip_id = trips.id) AS days,
             EXISTS (SELECT FROM postcards WHERE trip_id = trips.id) AS has_cards
         FROM trips JOIN trip_people ON trip_id = trips.id WHERE user_id = $1
         ORDER BY starts_on DESC NULLS LAST, made DESC",
    )
    .bind(&user.id)
    .fetch_all(&mut *now)
    .await?;
    let mut found = Vec::new();
    for mut trip in trips {
        let far = trip
            .starts_on
            .filter(|&first| today::is_far(first, trip.days as usize, app.clock.now()))
            .map(|first| today::from_afar(first, trip.days as usize, &zone));
        let begun = far.as_ref().map(|turns| today::begun(turns, app.clock.now()));
        // No Day has come, so there is nothing but what someone made.
        if !trip.has_cards && (trip.starts_on.is_none() || begun == Some(0)) {
            continue;
        }
        let plan = Plan::read(&mut now, trip.id, trip.part.may_see_private()).await?;
        let begun = begun.unwrap_or_else(|| {
            let turns = today::turns(&plan, trip.part.traveling.then_some(&*user.id), &zone);
            today::begun(&turns, app.clock.now())
        });
        trip.postcards = postcards::of(&mut now, trip.id, &user.id, &plan, &Route::through(&plan), begun).await?;
        if !trip.postcards.is_empty() {
            found.push(trip);
        }
    }
    Ok(Json(found))
}

/// What someone wrote on a Town's untouched card, or on one more from there.
/// Two who change the untouched one at once each get a card of their own.
#[derive(Deserialize)]
struct NewPostcard {
    /// The page picks it, so that sending the card again, because the answer
    /// was lost, doesn't make two.
    id: Uuid,
    /// The Trip may have stopped going there while this was written, which is
    /// no reason to lose it.
    town: Town,
    message: String,
    to: String,
    photos: Vec<Uuid>,
}

async fn write(
    ToChange(trip): ToChange,
    SignedIn(user): SignedIn,
    State(app): State<Arc<App>>,
    Body(new): Body<NewPostcard>,
) -> Result<(StatusCode, Json<Value>), Error> {
    let (message, to) = (message(&new.message)?, addressee(&new.to)?);
    has_room_for(&new.photos)?;
    let mut changes = app.database.begin().await?;
    days::lock(&mut changes, trip).await?;
    let postcards: i64 = sqlx::query_scalar("SELECT count(*) FROM postcards WHERE trip_id = $1 AND id <> $2")
        .bind(trip)
        .bind(new.id)
        .fetch_one(&mut *changes)
        .await?;
    if postcards >= MOST_POSTCARDS {
        return Err(Error::Conflict("too_many_postcards"));
    }
    // Only the page that made it knows its id, and may have rewritten it before trying again.
    let written = sqlx::query(
        "INSERT INTO postcards (id, trip_id, town, author_id, message, addressee) VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (id) DO UPDATE SET message = $5, addressee = $6
             WHERE postcards.trip_id = $2 AND postcards.author_id = $4",
    )
    .bind(new.id)
    .bind(trip)
    .bind(new.town)
    .bind(&user.id)
    .bind(message)
    .bind(to)
    .execute(&mut *changes)
    .await?;
    if written.rows_affected() == 0 {
        return Err(Error::Invalid);
    }
    postcards::show(&mut changes, trip, new.id, &new.photos).await?;
    changes.commit().await?;
    Ok((StatusCode::CREATED, Json(json!({ "id": new.id }))))
}

/// What changes about a Postcard. The rest stays as it is.
#[derive(Deserialize)]
struct Changed {
    #[serde(default, deserialize_with = "given")]
    message: Option<Rewrite>,
    #[serde(default, deserialize_with = "given")]
    to: Option<Rewrite>,
    #[serde(default, deserialize_with = "given")]
    photos: Option<Vec<Uuid>>,
}

async fn change(
    ToChange(trip): ToChange,
    PostcardId(postcard): PostcardId,
    SignedIn(user): SignedIn,
    State(app): State<Arc<App>>,
    Body(new): Body<Changed>,
) -> Result<StatusCode, Error> {
    let mut changes = app.database.begin().await?;
    days::lock(&mut changes, trip).await?;
    let (author, was, to_was): (Option<String>, String, String) =
        sqlx::query_as("SELECT author_id, message, addressee FROM postcards WHERE id = $1 AND trip_id = $2 FOR UPDATE")
            .bind(postcard)
            .bind(trip)
            .fetch_optional(&mut *changes)
            .await?
            .ok_or(Error::NotFound)?;
    if author != Some(user.id) {
        return Err(Error::Forbidden);
    }
    sqlx::query(
        "UPDATE postcards SET message = coalesce($2, message), addressee = coalesce($3, addressee) WHERE id = $1",
    )
    .bind(postcard)
    .bind(new.message.map(|new| new.over(&was, message)).transpose()?)
    .bind(new.to.map(|new| new.over(&to_was, addressee)).transpose()?)
    .execute(&mut *changes)
    .await?;
    if let Some(photos) = new.photos {
        has_room_for(&photos)?;
        postcards::show(&mut changes, trip, postcard, &photos).await?;
    }
    changes.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Removes a Postcard for good. If it was the last one from its Town, that has
/// an untouched one again. Its photos stay in the Journal.
async fn remove(
    ToChange(trip): ToChange,
    PostcardId(postcard): PostcardId,
    SignedIn(user): SignedIn,
    State(app): State<Arc<App>>,
) -> Result<StatusCode, Error> {
    let is_owner = is_owner(&app, &user, trip).await?;
    let mut changes = app.database.begin().await?;
    let author: Option<String> =
        sqlx::query_scalar("SELECT author_id FROM postcards WHERE id = $1 AND trip_id = $2 FOR UPDATE")
            .bind(postcard)
            .bind(trip)
            .fetch_optional(&mut *changes)
            .await?
            .ok_or(Error::NotFound)?;
    if !is_owner && author != Some(user.id) {
        return Err(Error::Forbidden);
    }
    sqlx::query("DELETE FROM postcards WHERE id = $1")
        .bind(postcard)
        .execute(&mut *changes)
        .await?;
    changes.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

fn message(text: &str) -> Result<String, Error> {
    input::text(text, LONGEST_MESSAGE)
}

fn addressee(text: &str) -> Result<String, Error> {
    input::text(text, LONGEST_ADDRESSEE)
}

fn has_room_for(photos: &[Uuid]) -> Result<(), Error> {
    if photos.len() > MOST_PHOTOS {
        return Err(Error::Invalid);
    }
    Ok(())
}
