//! `/api/trips/{trip}/bookings`: what is booked for a Trip. A Booking is on its
//! real dates whatever the Trip does, and `src/order.rs` finds the Days for
//! them. Its files are in [`booking_files`](super::booking_files).

use std::sync::Arc;

use axum::{
    Router,
    extract::State,
    http::StatusCode,
    routing::{patch, post, put},
};
use chrono::NaiveDate;
use serde::Deserialize;
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use crate::{
    access::{BookingId, ToChange},
    app::App,
    bookings::{Kind, Row, When},
    error::Error,
    files,
    input::{self, Body, Rewrite, TimeOfDay, given},
    once::{Added, Once},
    order::{self, Place},
    plan::Which,
    routes::days,
    town::{self, Town},
};

const LONGEST_NAME: usize = 120;
const LONGEST_CONFIRMATION: usize = 60;
/// So that nobody fills the Hub with Bookings.
const MOST_BOOKINGS: i64 = 500;

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/trips/{trip}/bookings", post(add))
        .route("/api/trips/{trip}/bookings/{booking}", patch(change).delete(remove))
        .route("/api/trips/{trip}/bookings/{booking}/right", put(is_right))
}

/// Puts both ends of a Booking where they belong, after its dates or times
/// were set.
async fn arrange(changes: &mut Transaction<'_, Postgres>, trip: Uuid, booking: Uuid, when: When) -> Result<(), Error> {
    let (start, end) = when.sorted_by();
    if when.ends_on.is_none() {
        sqlx::query("DELETE FROM moments WHERE booking_id = $1 AND which = 'end'")
            .bind(booking)
            .execute(&mut **changes)
            .await?;
    }
    let mut ends = vec![(Which::Start, start)];
    if when.ends_on.is_some() {
        ends.push((Which::End, end));
    }
    let mut placed: Vec<(Uuid, Option<Uuid>)> = Vec::new();
    for (which, time) in ends {
        let moment = sqlx::query_as(
            "INSERT INTO moments (trip_id, booking_id, which, time) VALUES ($1, $2, $3, $4)
             ON CONFLICT (booking_id, which) DO UPDATE SET time = excluded.time RETURNING id, day_id",
        )
        .bind(trip)
        .bind(booking)
        .bind(which)
        .bind(time)
        .fetch_one(&mut **changes)
        .await?;
        placed.push(moment);
    }
    // The end first: where the start is now can't keep it from its place.
    for (moment, day) in placed.into_iter().rev() {
        if day.is_some() {
            order::put(changes, trip, day, moment, Place::Here).await?;
        }
    }
    order::follow_dates(changes, trip).await
}

/// Sets whom a Booking is for. Whoever isn't a Traveler by now is left out.
async fn is_for(
    changes: &mut Transaction<'_, Postgres>,
    trip: Uuid,
    booking: Uuid,
    travelers: &[String],
) -> sqlx::Result<()> {
    sqlx::query("DELETE FROM booking_travelers WHERE booking_id = $1")
        .bind(booking)
        .execute(&mut **changes)
        .await?;
    sqlx::query(
        "INSERT INTO booking_travelers (booking_id, trip_id, user_id)
         SELECT $1, trip_id, user_id FROM travelers WHERE trip_id = $2 AND user_id = ANY($3)",
    )
    .bind(booking)
    .bind(trip)
    .bind(travelers)
    .execute(&mut **changes)
    .await?;
    Ok(())
}

fn confirmation(text: &str) -> Result<String, Error> {
    input::line_or_none(text, LONGEST_CONFIRMATION)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct NewBooking {
    kind: Kind,
    name: String,
    starts_on: NaiveDate,
    start_time: Option<TimeOfDay>,
    ends_on: Option<NaiveDate>,
    end_time: Option<TimeOfDay>,
    #[serde(default)]
    address: String,
    /// `null` for none. If it doesn't say, Trips works it out from the address.
    #[serde(default, deserialize_with = "given")]
    town: Option<Option<Town>>,
    #[serde(default)]
    end_address: String,
    #[serde(default, deserialize_with = "given")]
    end_town: Option<Option<Town>>,
    #[serde(default)]
    confirmation: String,
    /// The ids of the Travelers it is for.
    #[serde(default)]
    travelers: Vec<String>,
}

async fn add(
    ToChange(trip): ToChange,
    once: Once,
    State(app): State<Arc<App>>,
    Body(new): Body<NewBooking>,
) -> Result<Added, Error> {
    let kind = new.kind;
    let name = input::line(&new.name, LONGEST_NAME)?;
    let address = town::address(&new.address)?;
    let (town, picked) = town::of_new(&app.database, trip, new.town, &address).await?;
    let (end_address, (end_town, end_picked)) = if kind.ends_elsewhere() {
        let address = town::address(&new.end_address)?;
        let town = town::of_new(&app.database, trip, new.end_town, &address).await?;
        (address, town)
    } else {
        (String::new(), (None, false))
    };
    let when = When {
        starts_on: new.starts_on,
        start_time: new.start_time,
        ends_on: new.ends_on,
        end_time: new.end_time,
    }
    .checked(kind, town, end_town)?;
    let confirmation = confirmation(&new.confirmation)?;

    let mut changes = app.database.begin().await?;
    days::lock(&mut changes, trip).await?;
    let booking = Uuid::new_v4();
    if let Some(before) = once.added(&mut changes, Some(trip), booking).await? {
        return Ok(Added(before));
    }
    let bookings: i64 = sqlx::query_scalar("SELECT count(*) FROM bookings WHERE trip_id = $1")
        .bind(trip)
        .fetch_one(&mut *changes)
        .await?;
    if bookings >= MOST_BOOKINGS {
        return Err(Error::Conflict("too_many_bookings"));
    }
    sqlx::query(
        "INSERT INTO bookings (id, trip_id, kind, name, starts_on, start_time, ends_on, end_time,
             address, town, town_picked, end_address, end_town, end_town_picked, confirmation, day_one)
         SELECT $1, id, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, starts_on FROM trips WHERE id = $2",
    )
    .bind(booking)
    .bind(trip)
    .bind(kind)
    .bind(name)
    .bind(when.starts_on)
    .bind(when.start_time)
    .bind(when.ends_on)
    .bind(when.end_time)
    .bind(address)
    .bind(town)
    .bind(picked)
    .bind(end_address)
    .bind(end_town)
    .bind(end_picked)
    .bind(confirmation)
    .execute(&mut *changes)
    .await?;
    is_for(&mut changes, trip, booking, &new.travelers).await?;
    arrange(&mut changes, trip, booking, when).await?;
    changes.commit().await?;
    Ok(Added(booking))
}

/// What changes about a Booking. The rest stays as it is.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Changed {
    #[serde(default, deserialize_with = "given")]
    kind: Option<Kind>,
    #[serde(default, deserialize_with = "given")]
    name: Option<Rewrite>,
    #[serde(default, deserialize_with = "given")]
    starts_on: Option<NaiveDate>,
    #[serde(default, deserialize_with = "given")]
    start_time: Option<Option<TimeOfDay>>,
    #[serde(default, deserialize_with = "given")]
    ends_on: Option<Option<NaiveDate>>,
    #[serde(default, deserialize_with = "given")]
    end_time: Option<Option<TimeOfDay>>,
    #[serde(default, deserialize_with = "given")]
    address: Option<Rewrite>,
    /// `null` for none. If only the address changes, Trips works it out from that, unless someone picked it.
    #[serde(default, deserialize_with = "given")]
    town: Option<Option<Town>>,
    #[serde(default, deserialize_with = "given")]
    end_address: Option<Rewrite>,
    #[serde(default, deserialize_with = "given")]
    end_town: Option<Option<Town>>,
    #[serde(default, deserialize_with = "given")]
    confirmation: Option<Rewrite>,
    #[serde(default, deserialize_with = "given")]
    travelers: Option<Vec<String>>,
}

async fn change(
    ToChange(trip): ToChange,
    BookingId(booking): BookingId,
    State(app): State<Arc<App>>,
    Body(new): Body<Changed>,
) -> Result<StatusCode, Error> {
    let town = town::Change::read(&app.database, trip, new.town, new.address.as_ref()).await?;
    let end_town = town::Change::read(&app.database, trip, new.end_town, new.end_address.as_ref()).await?;
    let mut changes = app.database.begin().await?;
    days::lock(&mut changes, trip).await?;
    let is: Row = sqlx::query_as(
        "SELECT *, ARRAY[]::text[] AS travelers, '[]'::json AS files FROM bookings WHERE id = $1 AND trip_id = $2",
    )
    .bind(booking)
    .bind(trip)
    .fetch_optional(&mut *changes)
    .await?
    .ok_or(Error::NotFound)?;

    let kind = new.kind.unwrap_or(is.kind);
    let (town, picked) = town.over((is.town, is.town_picked));
    let (mut end_town, mut end_picked) = end_town.over((is.end_town, is.end_town_picked));
    let text = |new: Option<Rewrite>, is: String, checked: fn(&str) -> Result<String, Error>| match new {
        Some(new) => new.over(&is, checked),
        None => Ok(is),
    };
    let name = text(new.name, is.name, |text| input::line(text, LONGEST_NAME))?;
    let address = text(new.address, is.address, town::address)?;
    let mut end_address = text(new.end_address, is.end_address, town::address)?;
    let confirmation = text(new.confirmation, is.confirmation, confirmation)?;
    if !kind.ends_elsewhere() {
        (end_address, end_town, end_picked) = (String::new(), None, false);
    }
    let when = When {
        starts_on: new.starts_on.unwrap_or(is.when.starts_on),
        start_time: new.start_time.unwrap_or(is.when.start_time),
        ends_on: new.ends_on.unwrap_or(is.when.ends_on),
        end_time: new.end_time.unwrap_or(is.when.end_time),
    }
    .checked(kind, town, end_town)?;
    // Whoever sets its dates has looked at them, so it moved from here on.
    let dated = (when.starts_on, when.ends_on) != (is.when.starts_on, is.when.ends_on);
    sqlx::query(
        "UPDATE bookings SET kind = $2, name = $3, starts_on = $4, start_time = $5, ends_on = $6, end_time = $7,
             address = $8, town = $9, town_picked = $10, end_address = $11, end_town = $12, end_town_picked = $13,
             confirmation = $14, day_one = CASE WHEN $15 THEN coalesce(trips.starts_on, day_one) ELSE day_one END,
             outside_is_right = outside_is_right AND NOT $15
         FROM trips WHERE bookings.id = $1 AND trips.id = trip_id",
    )
    .bind(booking)
    .bind(kind)
    .bind(name)
    .bind(when.starts_on)
    .bind(when.start_time)
    .bind(when.ends_on)
    .bind(when.end_time)
    .bind(address)
    .bind(town)
    .bind(picked)
    .bind(end_address)
    .bind(end_town)
    .bind(end_picked)
    .bind(confirmation)
    .bind(dated)
    .execute(&mut *changes)
    .await?;
    if let Some(travelers) = new.travelers {
        is_for(&mut changes, trip, booking, &travelers).await?;
    }
    if when != is.when {
        arrange(&mut changes, trip, booking, when).await?;
    }
    changes.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct Seen {
    /// How far the plan had moved for whoever says so.
    moved: i64,
}

/// Someone looked at a Booking that was flagged, and it is right.
async fn is_right(
    ToChange(trip): ToChange,
    BookingId(booking): BookingId,
    State(app): State<Arc<App>>,
    Body(Seen { moved }): Body<Seen>,
) -> Result<StatusCode, Error> {
    let mut changes = app.database.begin().await?;
    days::lock(&mut changes, trip).await?;
    let now: i32 = sqlx::query_scalar(
        "SELECT coalesce(trips.starts_on - day_one, 0) FROM bookings JOIN trips ON trips.id = trip_id
         WHERE bookings.id = $1 AND trip_id = $2",
    )
    .bind(booking)
    .bind(trip)
    .fetch_optional(&mut *changes)
    .await?
    .ok_or(Error::NotFound)?;
    if i64::from(now) != moved {
        return Err(Error::Conflict("moved_again"));
    }
    sqlx::query(
        "UPDATE bookings SET day_one = coalesce(trips.starts_on, day_one), outside_is_right = true
         FROM trips WHERE bookings.id = $1 AND trips.id = trip_id",
    )
    .bind(booking)
    .execute(&mut *changes)
    .await?;
    changes.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Deletes a Booking for good, with its files.
async fn remove(
    ToChange(trip): ToChange,
    BookingId(booking): BookingId,
    State(app): State<Arc<App>>,
) -> Result<StatusCode, Error> {
    let mut changes = app.database.begin().await?;
    days::lock(&mut changes, trip).await?;
    let stored: Vec<Uuid> = sqlx::query_scalar(
        "SELECT booking_files.id FROM booking_files JOIN bookings ON bookings.id = booking_id
         WHERE booking_id = $1 AND trip_id = $2",
    )
    .bind(booking)
    .bind(trip)
    .fetch_all(&mut *changes)
    .await?;
    let deleted = sqlx::query("DELETE FROM bookings WHERE id = $1 AND trip_id = $2")
        .bind(booking)
        .bind(trip)
        .execute(&mut *changes)
        .await?;
    if deleted.rows_affected() == 0 {
        return Err(Error::NotFound);
    }
    changes.commit().await?;
    files::erase(&app, trip, stored).await;
    Ok(StatusCode::NO_CONTENT)
}
