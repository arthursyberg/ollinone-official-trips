//! What is booked for a Trip: what a Booking is, and what is known of each.
//! `routes/bookings.rs` changes them.

use chrono::{Days, NaiveDate, TimeDelta};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, Postgres, Transaction, types};
use uuid::Uuid;

use crate::{
    error::Error,
    input::{self, TimeOfDay},
    plan::{Moment, Which},
    town::Town,
};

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

    /// Whether it can end in another place than it starts.
    pub fn ends_elsewhere(self) -> bool {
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
    /// Whether someone picked it, or that there is none. Then the address doesn't change it.
    pub town_picked: bool,
    /// Where a flight or train arrives, or a car is returned.
    pub end_address: String,
    pub end_town: Option<Town>,
    pub end_town_picked: bool,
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

/// A Booking as it is stored, with whom it is for and its files.
#[derive(FromRow)]
pub struct Row {
    pub id: Uuid,
    pub kind: Kind,
    pub name: String,
    #[sqlx(flatten)]
    pub when: When,
    pub address: String,
    pub town: Option<Town>,
    pub town_picked: bool,
    pub end_address: String,
    pub end_town: Option<Town>,
    pub end_town_picked: bool,
    pub confirmation: String,
    pub day_one: Option<NaiveDate>,
    pub outside_is_right: bool,
    pub travelers: Vec<String>,
    pub files: types::Json<Vec<File>>,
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
            town_picked: row.town_picked,
            end_address: row.end_address,
            end_town: row.end_town,
            end_town_picked: row.end_town_picked,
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
    pub fn checked(mut self, kind: Kind, town: Option<Town>, end_town: Option<Town>) -> Result<Self, Error> {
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
    pub fn sorted_by(self) -> (Option<TimeOfDay>, Option<TimeOfDay>) {
        if self.ends_on != Some(self.starts_on) {
            return (self.start_time, self.end_time);
        }
        match (self.start_time, self.end_time) {
            (Some(start), Some(end)) if end < start => (Some(start), Some(start)),
            (start, end) => (start.or(end), end.or(start)),
        }
    }
}
