//! `/api/trips/{trip}/bookings`: what is booked for a Trip. A Booking is on its
//! real dates whatever the Trip does, and `src/order.rs` finds the Days for
//! them. Its files are in [`booking_files`](super::booking_files).

use std::sync::Arc;

use axum::{
    Router,
    extract::{FromRequestParts, State},
    http::{StatusCode, request::Parts},
    routing::{patch, post, put},
};
use chrono::{Days, NaiveDate, TimeDelta};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, Postgres, Transaction, types};
use uuid::Uuid;

use crate::{
    access::{ToChange, id_in_path},
    app::App,
    error::Error,
    files,
    input::{self, Body, Rewrite, TimeOfDay, given},
    once::{Added, Once},
    order::{self, Place},
    plan::{Moment, Which},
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

/// The `{booking}` in the route's address. Whether the Trip has it is for the
/// route to find out.
pub struct BookingId(pub Uuid);

impl FromRequestParts<Arc<App>> for BookingId {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        id_in_path(parts, app, "booking").await.map(Self)
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[serde(rename_all = "lowercase")]
#[sqlx(type_name = "text", rename_all = "lowercase")]
pub enum Kind {
    Flight,
    Train,
    Stay,
    Car,
    Restaurant,
    Ticket,
}

impl Kind {
    pub fn name(self) -> &'static str {
        match self {
            Self::Flight => "Flight",
            Self::Train => "Train",
            Self::Stay => "Stay",
            Self::Car => "Car",
            Self::Restaurant => "Restaurant",
            Self::Ticket => "Ticket",
        }
    }

    /// What its start or its end is called, as in web/src/booking.ts. Those
    /// without an end are only what they are.
    pub fn name_of(self, which: Which) -> Option<&'static str> {
        let (start, end) = match self {
            Self::Flight | Self::Train => ("Departure", "Arrival"),
            Self::Stay => ("Check in", "Check out"),
            Self::Car => ("Pick up", "Return"),
            Self::Restaurant | Self::Ticket => return None,
        };
        match which {
            Which::Start => Some(start),
            Which::Night => None,
            Which::End => Some(end),
        }
    }

    /// Whether it takes someone from one place to another.
    pub fn travels(self) -> bool {
        matches!(self, Self::Flight | Self::Train)
    }

    fn has_end(self) -> bool {
        !matches!(self, Self::Restaurant | Self::Ticket)
    }

    fn ends_elsewhere(self) -> bool {
        self.travels() || self == Self::Car
    }
}

/// A Booking as the pages get it.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Booking {
    pub id: Uuid,
    pub kind: Kind,
    pub name: String,
    #[serde(flatten)]
    pub when: When,
    pub address: String,
    pub town: Option<Town>,
    /// Where a flight or train arrives, or a car is returned.
    pub end_address: String,
    pub end_town: Option<Town>,
    /// Why someone should look whether it is still right. None once they said so.
    pub check: Option<Check>,
    /// Not there for a Viewer who isn't a Traveler.
    pub private: Option<Private>,
}

/// Real dates, and times as the clocks there show them.
#[derive(Clone, Copy, PartialEq, Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
pub struct When {
    pub starts_on: NaiveDate,
    pub start_time: Option<TimeOfDay>,
    pub ends_on: Option<NaiveDate>,
    pub end_time: Option<TimeOfDay>,
}

#[derive(Serialize)]
pub struct Check {
    /// By how many days the plan moved since someone last said it is right,
    /// or 0. Later is more.
    pub moved: i64,
    /// Whether it has a date outside the Trip's.
    pub outside: bool,
}

#[derive(Serialize)]
pub struct Private {
    pub confirmation: String,
    /// The ids of the Travelers it is for.
    pub travelers: Vec<String>,
    pub files: Vec<File>,
}

#[derive(Serialize, Deserialize)]
pub struct File {
    pub id: Uuid,
    pub name: String,
    #[serde(rename = "type")]
    pub media_type: String,
    pub size: i64,
}

#[derive(Serialize, FromRow)]
pub struct Traveler {
    pub id: String,
    pub username: String,
}

impl Booking {
    pub fn has_night(&self, date: NaiveDate) -> bool {
        self.kind == Kind::Stay && self.when.starts_on < date && self.when.ends_on.is_some_and(|end| date < end)
    }

    /// One of the things that happen on a Day because of it.
    pub fn moment(&self, id: Uuid, moment: Which, sorted_by: Option<TimeOfDay>) -> Moment {
        // Without another place, it ends where it started, unless it travels.
        let there = self.end_town.is_some() || !self.end_address.is_empty() || self.kind.travels();
        let (address, town) = if moment == Which::End && there {
            (&self.end_address, self.end_town)
        } else {
            (&self.address, self.town)
        };
        Moment {
            id,
            booking: self.id,
            moment,
            time: match moment {
                Which::Start => self.when.start_time,
                Which::Night => None,
                Which::End => self.when.end_time,
            },
            sorted_by,
            address: address.clone(),
            town,
        }
    }
}

#[derive(FromRow)]
struct Row {
    id: Uuid,
    kind: Kind,
    name: String,
    #[sqlx(flatten)]
    when: When,
    address: String,
    town: Option<Town>,
    end_address: String,
    end_town: Option<Town>,
    confirmation: String,
    day_one: Option<NaiveDate>,
    outside_is_right: bool,
    travelers: Vec<String>,
    files: types::Json<Vec<File>>,
}

/// The Bookings of a Trip in order of time. `dates` is the date of Day 1 and
/// how many Days there are, if it has dates.
pub async fn of(
    now: &mut Transaction<'_, Postgres>,
    trip: Uuid,
    dates: Option<(NaiveDate, usize)>,
    private: bool,
) -> Result<Vec<Booking>, Error> {
    let rows: Vec<Row> = sqlx::query_as(
        "SELECT *,
             ARRAY(
                 SELECT user_id FROM booking_travelers JOIN users ON users.id = user_id
                 WHERE booking_id = bookings.id ORDER BY lower(username), user_id
             ) AS travelers,
             (
                 SELECT coalesce(json_agg(json_build_object('id', id, 'name', name, 'type', type, 'size', size)
                     ORDER BY added), '[]')
                 FROM booking_files WHERE booking_id = bookings.id
             ) AS files
         FROM bookings WHERE trip_id = $1 ORDER BY starts_on, start_time NULLS LAST, made",
    )
    .bind(trip)
    .fetch_all(&mut **now)
    .await?;
    let bookings = rows.into_iter().map(|row| {
        let check = dates.and_then(|(first, days)| {
            let moved = row.day_one.map_or(0, |then| (first - then).num_days());
            let past = first + Days::new(days as u64);
            let outside = !row.outside_is_right
                && (row.when.starts_on < first || row.when.ends_on.unwrap_or(row.when.starts_on) >= past);
            (moved != 0 || outside).then_some(Check { moved, outside })
        });
        Booking {
            id: row.id,
            kind: row.kind,
            name: row.name,
            when: row.when,
            address: row.address,
            town: row.town,
            end_address: row.end_address,
            end_town: row.end_town,
            check,
            private: private.then_some(Private {
                confirmation: row.confirmation,
                travelers: row.travelers,
                files: row.files.0,
            }),
        }
    });
    Ok(bookings.collect())
}

pub async fn travelers(now: &mut Transaction<'_, Postgres>, trip: Uuid) -> sqlx::Result<Vec<Traveler>> {
    sqlx::query_as(
        "SELECT id, username FROM travelers JOIN users ON id = user_id
         WHERE trip_id = $1 ORDER BY lower(username), id",
    )
    .bind(trip)
    .fetch_all(&mut **now)
    .await
}

impl When {
    /// Refuses what can't be, and drops an end that this kind doesn't have.
    fn checked(mut self, kind: Kind, town: Option<Town>, end_town: Option<Town>) -> Result<Self, Error> {
        if !kind.has_end() {
            (self.ends_on, self.end_time) = (None, None);
        }
        let Some(ends_on) = self.ends_on else {
            return if kind == Kind::Stay || self.end_time.is_some() || !input::is_likely(self.starts_on) {
                Err(Error::Invalid)
            } else {
                Ok(self)
            };
        };
        if !input::is_likely(self.starts_on) || !input::is_likely(ends_on) {
            return Err(Error::Invalid);
        }
        let zone = |town: Option<Town>| town.and_then(Town::zone);
        let backwards = if kind.travels() && (zone(town).is_none() || zone(town) != zone(end_town)) {
            // It may arrive earlier by the clock, and over the date line even the day before.
            ends_on < self.starts_on - TimeDelta::days(1)
        } else {
            let earlier = matches!((self.start_time, self.end_time), (Some(start), Some(end)) if end < start);
            ends_on < self.starts_on || (ends_on == self.starts_on && earlier)
        };
        if backwards {
            Err(Error::Conflict("ends_before_start"))
        } else {
            Ok(self)
        }
    }

    /// What its start and its end are sorted by. On one Day, the end never
    /// comes first, whatever the clocks say.
    fn sorted_by(self) -> (Option<TimeOfDay>, Option<TimeOfDay>) {
        if self.ends_on != Some(self.starts_on) {
            return (self.start_time, self.end_time);
        }
        match (self.start_time, self.end_time) {
            (Some(start), Some(end)) if end < start => (Some(start), Some(start)),
            (start, end) => (start.or(end), end.or(start)),
        }
    }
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

/// The Town someone picked, or else the one in the address.
async fn town_in(app: &App, trip: Uuid, picked: Option<Option<Town>>, address: &str) -> Result<Option<Town>, Error> {
    match picked {
        Some(picked) => Ok(picked),
        None => Ok(town::guess(&app.database, trip, address).await?.town.map(Town::from)),
    }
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
    let town = town_in(&app, trip, new.town, &address).await?;
    let (end_address, end_town) = if kind.ends_elsewhere() {
        let address = town::address(&new.end_address)?;
        let town = town_in(&app, trip, new.end_town, &address).await?;
        (address, town)
    } else {
        (String::new(), None)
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
             address, town, end_address, end_town, confirmation, day_one)
         SELECT $1, id, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, starts_on FROM trips WHERE id = $2",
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
    .bind(end_address)
    .bind(end_town)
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
    /// `null` for none. If only the address changes, Trips works it out from that.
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

/// The new Town, if there is one: picked, or in an address that changed.
async fn new_town(
    app: &App,
    trip: Uuid,
    picked: Option<Option<Town>>,
    address: Option<&Rewrite>,
) -> Result<Option<Option<Town>>, Error> {
    match (picked, address) {
        (None, Some(address)) => {
            let address = town::address(address.now())?;
            Ok(Some(town_in(app, trip, None, &address).await?))
        }
        (picked, _) => Ok(picked),
    }
}

async fn change(
    ToChange(trip): ToChange,
    BookingId(booking): BookingId,
    State(app): State<Arc<App>>,
    Body(new): Body<Changed>,
) -> Result<StatusCode, Error> {
    let town = new_town(&app, trip, new.town, new.address.as_ref()).await?;
    let end_town = new_town(&app, trip, new.end_town, new.end_address.as_ref()).await?;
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
    let town = town.unwrap_or(is.town);
    let mut end_town = end_town.unwrap_or(is.end_town);
    let text = |new: Option<Rewrite>, is: String, checked: fn(&str) -> Result<String, Error>| match new {
        Some(new) => new.over(&is, checked),
        None => Ok(is),
    };
    let name = text(new.name, is.name, |text| input::line(text, LONGEST_NAME))?;
    let address = text(new.address, is.address, town::address)?;
    let mut end_address = text(new.end_address, is.end_address, town::address)?;
    let confirmation = text(new.confirmation, is.confirmation, confirmation)?;
    if !kind.ends_elsewhere() {
        (end_address, end_town) = (String::new(), None);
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
             address = $8, town = $9, end_address = $10, end_town = $11, confirmation = $12,
             day_one = CASE WHEN $13 THEN coalesce(trips.starts_on, day_one) ELSE day_one END,
             outside_is_right = outside_is_right AND NOT $13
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
    .bind(end_address)
    .bind(end_town)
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
