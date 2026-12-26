//! `/api/trips/{trip}/journal`: the notes and photos on a Trip's Days and
//! Stops. Photos are added in `photos.rs`, and are entries like any other
//! afterwards.
//!
//! Only its author changes an entry, and the author or the Trip's Owner moves or
//! removes it, as long as they may change the Trip at all.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{FromRequestParts, State},
    http::{StatusCode, request::Parts},
    routing::{get, patch},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sqlx::{FromRow, Postgres, Transaction};
use uuid::Uuid;

use crate::{
    access::{Role, ToChange, ToSee, id_in_path, part},
    app::App,
    error::Error,
    files,
    guard::SignedIn,
    input::{self, Body, Rewrite, given},
    routes::days,
    town::Town,
    users::User,
};

const LONGEST_NOTE: usize = 5000;
const LONGEST_DESCRIPTION: usize = 1000;
/// So that nobody fills the Hub with entries.
const MOST_ENTRIES: i64 = 5000;

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/trips/{trip}/journal", get(read).post(add))
        .route("/api/trips/{trip}/journal/{entry}", patch(change).delete(remove))
}

/// The `{entry}` in the route's address. Whether the Trip has it is for the
/// route to find out.
pub struct EntryId(pub Uuid);

impl FromRequestParts<Arc<App>> for EntryId {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        id_in_path(parts, app, "entry").await.map(Self)
    }
}

/// The `{photo}` in the route's address, which is the id of its entry.
pub struct PhotoId(pub Uuid);

impl FromRequestParts<Arc<App>> for PhotoId {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        id_in_path(parts, app, "photo").await.map(Self)
    }
}

#[derive(Serialize, FromRow)]
struct Entry {
    id: Uuid,
    #[sqlx(rename = "day_id")]
    day: Uuid,
    #[sqlx(rename = "stop_id")]
    stop: Option<Uuid>,
    /// The username of whoever added it, or none if they `left`.
    author: Option<String>,
    /// `trip` for someone who can't see the Trip any more, and `hub` for
    /// someone the Hub deleted. Nothing else is told about them.
    left: Option<String>,
    mine: bool,
    text: String,
    town: Option<Town>,
    /// Its pixels, or `null` for a note.
    #[sqlx(json(nullable))]
    photo: Option<Value>,
}

/// Every entry, by Day, and on a Day in the order they were added.
async fn read(
    ToSee(trip): ToSee,
    SignedIn(user): SignedIn,
    State(app): State<Arc<App>>,
) -> Result<Json<Vec<Entry>>, Error> {
    let entries = sqlx::query_as(
        "SELECT entries.id, day_id, stop_id, text, town,
             username AS author,
             CASE WHEN author_id IS NULL THEN 'hub' WHEN username IS NULL THEN 'trip' END AS left,
             author_id IS NOT DISTINCT FROM $2 AS mine,
             CASE WHEN photo IS NOT NULL THEN jsonb_build_object('width', width, 'height', height) END AS photo
         FROM entries
         JOIN days ON days.id = day_id
         LEFT JOIN trip_people ON trip_people.trip_id = entries.trip_id AND user_id = author_id
         LEFT JOIN users ON users.id = user_id
         WHERE entries.trip_id = $1
         ORDER BY days.position, made",
    )
    .bind(trip)
    .bind(&user.id)
    .fetch_all(&app.database)
    .await?;
    Ok(Json(entries))
}

/// The Day and the Stop an entry is for.
#[derive(Clone, Copy, Deserialize)]
pub struct Place {
    day: Uuid,
    stop: Option<Uuid>,
}

impl Place {
    /// Where an entry really goes, on a Trip that `changes` holds. Someone may
    /// have moved the Stop since the page was loaded, or made it an Idea, or
    /// deleted it. Then it goes where it would be if it had been there already:
    /// along with the Stop, or on the Day without it.
    pub async fn now(
        self,
        changes: &mut Transaction<'_, Postgres>,
        trip: Uuid,
        days: &[(Uuid, i32)],
    ) -> Result<Self, Error> {
        let of_stop: Option<Uuid> =
            sqlx::query_scalar("SELECT day_id FROM stops WHERE id = $1 AND trip_id = $2 AND day_id IS NOT NULL")
                .bind(self.stop)
                .bind(trip)
                .fetch_optional(&mut **changes)
                .await?;
        match of_stop {
            Some(day) => Ok(Self { day, stop: self.stop }),
            None if days.iter().any(|(id, _)| *id == self.day) => Ok(Self { stop: None, ..self }),
            None => Err(Error::NotFound),
        }
    }
}

/// A photo in file storage.
pub struct Photo {
    pub file: Uuid,
    pub width: u16,
    pub height: u16,
}

/// An entry to add. `text` is checked already.
pub struct NewEntry<'a> {
    pub id: Uuid,
    pub author: &'a str,
    pub place: Place,
    pub text: String,
    pub town: Option<Town>,
    pub photo: Option<Photo>,
}

/// Puts an entry on a Trip, and gives the changes to commit. There are none if
/// the same author added one with this id already, as when a page tries again
/// because the answer was lost.
pub async fn insert(app: &App, trip: Uuid, new: NewEntry<'_>) -> Result<Option<Transaction<'static, Postgres>>, Error> {
    let mut changes = app.database.begin().await?;
    let days = days::lock(&mut changes, trip).await?;
    let place = new.place.now(&mut changes, trip, &days).await?;
    let entries: i64 = sqlx::query_scalar("SELECT count(*) FROM entries WHERE trip_id = $1")
        .bind(trip)
        .fetch_one(&mut *changes)
        .await?;
    if entries >= MOST_ENTRIES {
        return Err(Error::Conflict("too_many_entries"));
    }
    let added = sqlx::query(
        "INSERT INTO entries (id, trip_id, day_id, stop_id, author_id, text, town, photo, width, height)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) ON CONFLICT (id) DO NOTHING",
    )
    .bind(new.id)
    .bind(trip)
    .bind(place.day)
    .bind(place.stop)
    .bind(new.author)
    .bind(new.text)
    .bind(new.town)
    .bind(new.photo.as_ref().map(|photo| photo.file))
    .bind(new.photo.as_ref().map(|photo| i32::from(photo.width)))
    .bind(new.photo.as_ref().map(|photo| i32::from(photo.height)))
    .execute(&mut *changes)
    .await?
    .rows_affected()
        > 0;
    if !added {
        let theirs: bool =
            sqlx::query_scalar("SELECT EXISTS (SELECT FROM entries WHERE id = $1 AND trip_id = $2 AND author_id = $3)")
                .bind(new.id)
                .bind(trip)
                .bind(new.author)
                .fetch_one(&mut *changes)
                .await?;
        return if theirs { Ok(None) } else { Err(Error::Invalid) };
    }
    Ok(Some(changes))
}

/// What a note says, or a photo shows. Only a photo may go without words.
pub fn text(text: &str, is_photo: bool) -> Result<String, Error> {
    let text = input::text(text, if is_photo { LONGEST_DESCRIPTION } else { LONGEST_NOTE })?;
    if text.is_empty() && !is_photo {
        return Err(Error::Invalid);
    }
    Ok(text)
}

#[derive(Deserialize)]
struct NewNote {
    #[serde(flatten)]
    place: Place,
    text: String,
}

async fn add(
    ToChange(trip): ToChange,
    SignedIn(user): SignedIn,
    State(app): State<Arc<App>>,
    Body(new): Body<NewNote>,
) -> Result<(StatusCode, Json<Value>), Error> {
    let id = Uuid::new_v4();
    let note = NewEntry {
        id,
        author: &user.id,
        place: new.place,
        text: text(&new.text, false)?,
        town: None,
        photo: None,
    };
    if let Some(changes) = insert(&app, trip, note).await? {
        changes.commit().await?;
    }
    Ok((StatusCode::CREATED, Json(json!({ "id": id }))))
}

pub async fn is_owner(app: &App, user: &User, trip: Uuid) -> sqlx::Result<bool> {
    let part = part(&app.database, user, trip).await?;
    Ok(part.is_some_and(|part| part.role == Role::Owner))
}

/// What changes about an entry. The rest stays as it is.
#[derive(Deserialize)]
struct Changed {
    #[serde(default, deserialize_with = "given")]
    place: Option<Place>,
    #[serde(default, deserialize_with = "given")]
    text: Option<Rewrite>,
    /// `null` for none.
    #[serde(default, deserialize_with = "given")]
    town: Option<Option<Town>>,
}

async fn change(
    ToChange(trip): ToChange,
    EntryId(entry): EntryId,
    SignedIn(user): SignedIn,
    State(app): State<Arc<App>>,
    Body(new): Body<Changed>,
) -> Result<StatusCode, Error> {
    let only_moves = new.text.is_none() && new.town.is_none();
    let may_move = only_moves && is_owner(&app, &user, trip).await?;
    let mut changes = app.database.begin().await?;
    let days = days::lock(&mut changes, trip).await?;
    let (author, now, is_photo): (Option<String>, String, bool) =
        sqlx::query_as("SELECT author_id, text, photo IS NOT NULL FROM entries WHERE id = $1 AND trip_id = $2")
            .bind(entry)
            .bind(trip)
            .fetch_optional(&mut *changes)
            .await?
            .ok_or(Error::NotFound)?;
    if !may_move && author != Some(user.id) {
        return Err(Error::Forbidden);
    }
    let rewritten = new
        .text
        .map(|new| new.over(&now, |written| text(written, is_photo)))
        .transpose()?;
    let place = match new.place {
        Some(place) => Some(place.now(&mut changes, trip, &days).await?),
        None => None,
    };
    sqlx::query(
        "UPDATE entries SET text = coalesce($2, text), town = CASE WHEN $3 THEN $4 ELSE town END,
             day_id = coalesce($5, day_id), stop_id = CASE WHEN $5 IS NULL THEN stop_id ELSE $6 END
         WHERE id = $1",
    )
    .bind(entry)
    .bind(rewritten)
    .bind(new.town.is_some())
    .bind(new.town.flatten())
    .bind(place.map(|place| place.day))
    .bind(place.and_then(|place| place.stop))
    .execute(&mut *changes)
    .await?;
    changes.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Removes an entry for good, with its photo.
async fn remove(
    ToChange(trip): ToChange,
    EntryId(entry): EntryId,
    SignedIn(user): SignedIn,
    State(app): State<Arc<App>>,
) -> Result<StatusCode, Error> {
    let is_owner = is_owner(&app, &user, trip).await?;
    let mut changes = app.database.begin().await?;
    let (author, photo): (Option<String>, Option<Uuid>) =
        sqlx::query_as("SELECT author_id, photo FROM entries WHERE id = $1 AND trip_id = $2 FOR UPDATE")
            .bind(entry)
            .bind(trip)
            .fetch_optional(&mut *changes)
            .await?
            .ok_or(Error::NotFound)?;
    if !is_owner && author != Some(user.id) {
        return Err(Error::Forbidden);
    }
    sqlx::query("DELETE FROM entries WHERE id = $1")
        .bind(entry)
        .execute(&mut *changes)
        .await?;
    changes.commit().await?;
    if let Some(photo) = photo {
        files::erase(&app, trip, [photo]).await;
    }
    Ok(StatusCode::NO_CONTENT)
}
