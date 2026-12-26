//! `/api/trips/{trip}/photos`: adding a photo to the Journal, and looking at
//! it. What else is done with one is done with every entry, in `journal.rs`.
//!
//! A photo is two files in the Trip's folder: `<id>.jpg` and `<id>.small.jpg`,
//! with the id in the column `photo`.

use std::{sync::Arc, time::Duration};

use axum::{
    Json, Router,
    extract::{DefaultBodyLimit, FromRequest, Multipart, Request, State, multipart::Field},
    http::StatusCode,
    response::Response,
    routing::{get, post},
};
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::time;
use uuid::Uuid;

use crate::{
    access::{self, ToChange, ToSee},
    app::App,
    error::Error,
    files::{self, New},
    guard::SignedIn,
    photo::LARGEST_UPLOAD,
    routes::journal::{self, NewEntry, Photo, PhotoId, Place},
    town::Town,
};

const LARGE: &str = "jpg";
const SMALL: &str = "small.jpg";

/// How long an upload may stand still. Others may be waiting for it.
const PATIENCE: Duration = Duration::from_secs(20);

pub fn routes() -> Router<Arc<App>> {
    // Some room for what is around the photo.
    let largest = DefaultBodyLimit::max(LARGEST_UPLOAD + (64 << 10));
    Router::new()
        .route("/api/trips/{trip}/photos", post(add).layer(largest))
        .route("/api/trips/{trip}/photos/{photo}", get(large))
        .route("/api/trips/{trip}/photos/{photo}/small", get(small))
}

#[derive(Deserialize)]
struct NewPhoto {
    /// The page picks one, so that sending a photo again, because the answer
    /// was lost, doesn't add it twice.
    id: Option<Uuid>,
    #[serde(flatten)]
    place: Place,
    #[serde(default)]
    text: String,
    town: Option<Town>,
}

/// Takes a form with an `entry`, which is JSON, and then the `photo`, a JPEG.
async fn add(
    ToChange(trip): ToChange,
    SignedIn(user): SignedIn,
    State(app): State<Arc<App>>,
    request: Request,
) -> Result<(StatusCode, Json<Value>), Error> {
    let arriving = app.darkroom.arriving.acquire().await?;
    let mut form = Multipart::from_request(request, &app)
        .await
        .map_err(|_| Error::Invalid)?;
    let new = part(&mut form, "entry").await?;
    let new: NewPhoto = serde_json::from_slice(&new).map_err(|_| Error::Invalid)?;
    let text = journal::text(&new.text, true)?;
    let upload = part(&mut form, "photo").await?;
    drop(form);
    let remade = app.darkroom.remake(upload).await?;
    drop(arriving);

    // An upload takes a while, and this may have changed.
    access::may_still_change(&app, &user, trip).await?;
    let id = new.id.unwrap_or_else(Uuid::new_v4);
    let files = New::for_trip(&app, trip);
    let entry = NewEntry {
        id,
        author: &user.id,
        place: new.place,
        text,
        town: new.town,
        photo: Some(Photo {
            file: files.id,
            width: remade.width,
            height: remade.height,
        }),
    };
    if let Some(changes) = journal::insert(&app, trip, entry).await? {
        files.write(LARGE, &remade.large).await?;
        files.write(SMALL, &remade.small).await?;
        changes.commit().await?;
    }
    Ok((StatusCode::CREATED, Json(json!({ "id": id }))))
}

/// The next part of the form, which has to have this name.
async fn part(form: &mut Multipart, name: &str) -> Result<Vec<u8>, Error> {
    let next = time::timeout(PATIENCE, form.next_field()).await;
    let field = next.ok().and_then(Result::ok).flatten().ok_or(Error::Invalid)?;
    if field.name() != Some(name) {
        return Err(Error::Invalid);
    }
    read(field).await.ok_or(Error::Invalid)
}

/// All of a part, or none if it broke off, stood still or is too large.
async fn read(mut field: Field<'_>) -> Option<Vec<u8>> {
    let mut whole = Vec::new();
    while let Some(piece) = time::timeout(PATIENCE, field.chunk()).await.ok()?.ok()? {
        whole.extend_from_slice(&piece);
    }
    Some(whole)
}

async fn large(trip: ToSee, photo: PhotoId, app: State<Arc<App>>, request: Request) -> Result<Response, Error> {
    look_at(trip, photo, app, LARGE, request).await
}

async fn small(trip: ToSee, photo: PhotoId, app: State<Arc<App>>, request: Request) -> Result<Response, Error> {
    look_at(trip, photo, app, SMALL, request).await
}

async fn look_at(
    ToSee(trip): ToSee,
    PhotoId(photo): PhotoId,
    State(app): State<Arc<App>>,
    size: &str,
    request: Request,
) -> Result<Response, Error> {
    let file: Uuid =
        sqlx::query_scalar("SELECT photo FROM entries WHERE id = $1 AND trip_id = $2 AND photo IS NOT NULL")
            .bind(photo)
            .bind(trip)
            .fetch_optional(&app.database)
            .await?
            .ok_or(Error::NotFound)?;
    files::serve(&app, trip, file, size, request).await
}
