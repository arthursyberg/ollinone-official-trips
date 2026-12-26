//! `/api/trips/{trip}/bookings/{booking}/files`: the tickets and other papers
//! of a Booking. Nobody but the Owner, Editors and Travelers gets any of it.
//!
//! What is in a file is somebody's, and may be hostile. So a browser is told
//! what it is by its contents, saves a PDF rather than showing it at Trips' own
//! address, and shows an image as a page that can do nothing.

use std::sync::Arc;

use axum::{
    Router,
    body::Body,
    extract::{FromRequestParts, Query, Request, State},
    http::{HeaderValue, StatusCode, header, request::Parts},
    response::Response,
    routing::{get, post},
};
use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, utf8_percent_encode};
use serde::Deserialize;
use uuid::Uuid;

use crate::{
    access::{self, ToChange, ToSeePrivate, id_in_path},
    app::App,
    error::Error,
    files::{self, Media},
    guard::SignedIn,
    once::{Added, Once},
    routes::{bookings::BookingId, days},
};

/// In bytes. web/src/pages/trip/BookingForm.svelte says it too.
const LARGEST: u64 = 25 * 1024 * 1024;
/// In the Trip's folder. What a file is, only its row says.
const ENDING: &str = "upload";
const LONGEST_NAME: usize = 150;
/// So that nobody fills the Hub with files.
const MOST_FILES: i64 = 20;

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/trips/{trip}/bookings/{booking}/files", post(add))
        .route(
            "/api/trips/{trip}/bookings/{booking}/files/{file}",
            get(read).delete(remove),
        )
}

struct FileId(Uuid);

impl FromRequestParts<Arc<App>> for FileId {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        id_in_path(parts, app, "file").await.map(Self)
    }
}

#[derive(Deserialize)]
struct Named {
    #[serde(default)]
    name: String,
}

/// Adds the file that the request carries, as it is.
async fn add(
    ToChange(trip): ToChange,
    BookingId(booking): BookingId,
    SignedIn(user): SignedIn,
    once: Once,
    State(app): State<Arc<App>>,
    Query(Named { name }): Query<Named>,
    body: Body,
) -> Result<Added, Error> {
    let (mut file, media, size) = files::receive(&app, trip, ENDING, body, LARGEST).await?;
    // An upload takes a while, and this may have changed.
    access::may_still_change(&app, &user, trip).await?;
    let mut changes = app.database.begin().await?;
    days::lock(&mut changes, trip).await?;
    if let Some(before) = once.added(&mut changes, Some(trip), file.id).await? {
        return Ok(Added(before));
    }
    let others: Option<i64> = sqlx::query_scalar(
        "SELECT (SELECT count(*) FROM booking_files WHERE booking_id = bookings.id)
         FROM bookings WHERE id = $1 AND trip_id = $2",
    )
    .bind(booking)
    .bind(trip)
    .fetch_optional(&mut *changes)
    .await?;
    if others.ok_or(Error::NotFound)? >= MOST_FILES {
        return Err(Error::Conflict("too_many_files"));
    }
    sqlx::query("INSERT INTO booking_files (id, booking_id, name, type, size) VALUES ($1, $2, $3, $4, $5)")
        .bind(file.id)
        .bind(booking)
        .bind(safe_name(&name, media))
        .bind(media.media_type())
        .bind(size as i64)
        .execute(&mut *changes)
        .await?;
    file.keep();
    changes.commit().await?;
    Ok(Added(file.id))
}

/// A name that says what the file is, so that it can't be saved as something
/// that runs, such as a web page.
fn safe_name(name: &str, media: Media) -> String {
    // Some characters turn the text around them, which can hide the ending.
    let hidden = |c: char| {
        c.is_control() || matches!(c, '\u{200E}' | '\u{200F}' | '\u{202A}'..='\u{202E}' | '\u{2066}'..='\u{2069}')
    };
    let name: String = name
        .chars()
        .filter(|c| !hidden(*c))
        .map(|c| if matches!(c, '/' | '\\') { '-' } else { c })
        .collect();
    let (stem, ending) = match name.trim().rsplit_once('.') {
        Some((stem, ending)) if media.endings().contains(&ending.to_ascii_lowercase().as_str()) => (stem, ending),
        _ => (name.trim(), media.endings()[0]),
    };
    let stem: String = stem.chars().take(LONGEST_NAME).collect();
    let stem = stem.trim().trim_start_matches('.');
    format!("{}.{ending}", if stem.is_empty() { "File" } else { stem })
}

/// What a header may carry as it is.
const PLAIN: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'.').remove(b'_');

async fn read(
    ToSeePrivate(trip): ToSeePrivate,
    BookingId(booking): BookingId,
    FileId(file): FileId,
    State(app): State<Arc<App>>,
    request: Request,
) -> Result<Response, Error> {
    let (name, media_type): (String, String) = sqlx::query_as(
        "SELECT booking_files.name, type FROM booking_files JOIN bookings ON bookings.id = booking_id
         WHERE booking_files.id = $1 AND booking_id = $2 AND trip_id = $3",
    )
    .bind(file)
    .bind(booking)
    .bind(trip)
    .fetch_optional(&app.database)
    .await?
    .ok_or(Error::NotFound)?;
    let mut response = files::serve(&app, trip, file, ENDING, request).await?;
    let how = if media_type == Media::Pdf.media_type() {
        "attachment"
    } else {
        "inline"
    };
    let name = utf8_percent_encode(&name, PLAIN);
    let headers = response.headers_mut();
    headers.insert(header::CONTENT_TYPE, HeaderValue::try_from(media_type)?);
    // Unlike a photo, it isn't kept on a computer that others use too.
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    headers.insert(
        header::CONTENT_DISPOSITION,
        HeaderValue::try_from(format!("{how}; filename*=UTF-8''{name}"))?,
    );
    // The style is the browser's own, for an image on a page.
    headers.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'none'; style-src 'unsafe-inline'; sandbox"),
    );
    // No other App on this domain may show it.
    headers.insert(
        header::HeaderName::from_static("cross-origin-resource-policy"),
        HeaderValue::from_static("same-origin"),
    );
    Ok(response)
}

async fn remove(
    ToChange(trip): ToChange,
    BookingId(booking): BookingId,
    FileId(file): FileId,
    State(app): State<Arc<App>>,
) -> Result<StatusCode, Error> {
    let removed = sqlx::query(
        "DELETE FROM booking_files USING bookings
         WHERE booking_files.id = $1 AND booking_id = $2 AND bookings.id = booking_id AND trip_id = $3",
    )
    .bind(file)
    .bind(booking)
    .bind(trip)
    .execute(&app.database)
    .await?;
    if removed.rows_affected() == 0 {
        return Err(Error::NotFound);
    }
    files::erase(&app, trip, [file]).await;
    Ok(StatusCode::NO_CONTENT)
}
