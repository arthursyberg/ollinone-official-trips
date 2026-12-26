//! What happens on each Day of a Trip, in order: the one place that answers
//! that, for the pages and for whatever else shows or follows the plan.

use std::collections::HashMap;

use chrono::{Days, NaiveDate};
use serde::Serialize;
use sqlx::{FromRow, PgPool, Postgres, Transaction};
use uuid::Uuid;

use crate::{
    bookings::{self, Booking},
    error::Error,
    input::TimeOfDay,
    town::Town,
};

#[derive(Serialize)]
pub struct Plan {
    pub days: Vec<Day>,
    /// The Stops without a Day.
    pub ideas: Vec<Stop>,
    /// Every Booking in order of its date, whether or not the Trip has that.
    pub bookings: Vec<Booking>,
    /// Who is going, for those who may see whom a Booking is for.
    pub travelers: Option<Vec<bookings::Traveler>>,
}

#[derive(Serialize)]
pub struct Day {
    pub id: Uuid,
    /// From 1, by its place in the Trip.
    pub number: usize,
    pub date: Option<NaiveDate>,
    /// Everything on it, in one order. The stays it is a night of come last.
    pub items: Vec<Item>,
}

/// A Stop as the pages get it, in the order of its Day.
#[derive(Serialize, FromRow)]
#[serde(rename_all = "camelCase")]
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
    /// Whether someone picked it, or that there is none. Then the address doesn't change it.
    pub town_picked: bool,
    pub note: String,
    pub skipped: bool,
}

#[derive(Serialize)]
#[serde(untagged)]
pub enum Item {
    Stop(Stop),
    Moment(Moment),
}

impl Item {
    /// The Town that it brings the Trip to. A Stop that was skipped brings it nowhere.
    pub fn town(&self) -> Option<Town> {
        match self {
            Self::Stop(stop) => stop.town.filter(|_| !stop.skipped),
            Self::Moment(moment) => moment.town,
        }
    }
}

/// What of a Booking happens on a Day.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Moment {
    /// For a night, that of the Booking.
    pub id: Uuid,
    /// The id of the Booking, which is in [`Plan::bookings`].
    pub booking: Uuid,
    pub moment: Which,
    pub time: Option<TimeOfDay>,
    /// What it is sorted by, which is the time unless it lands earlier by the
    /// clock than it left.
    pub sorted_by: Option<TimeOfDay>,
    pub address: String,
    pub town: Option<Town>,
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, sqlx::Type)]
#[serde(rename_all = "lowercase")]
#[sqlx(type_name = "text", rename_all = "lowercase")]
pub enum Which {
    /// It leaves, or someone checks in, picks up a car or sits down.
    Start,
    /// A night between checking in and checking out.
    Night,
    /// It arrives, or someone checks out or returns the car.
    End,
}

/// Begins to read a Trip as it is at one moment, whatever changes meanwhile.
pub async fn at_one_moment(database: &PgPool) -> sqlx::Result<Transaction<'static, Postgres>> {
    database
        .begin_with("BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY")
        .await
}

type Placed = (Uuid, Uuid, Which, Uuid, i32, Option<TimeOfDay>);

impl Plan {
    /// `private` is [`Part::may_see_private`](crate::access::Part::may_see_private)
    /// of the User who gets to see it.
    pub async fn read(now: &mut Transaction<'_, Postgres>, trip: Uuid, private: bool) -> Result<Self, Error> {
        let starts_on: Option<NaiveDate> = sqlx::query_scalar("SELECT starts_on FROM trips WHERE id = $1")
            .bind(trip)
            .fetch_one(&mut **now)
            .await?;
        let days: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM days WHERE trip_id = $1 ORDER BY position")
            .bind(trip)
            .fetch_all(&mut **now)
            .await?;
        let stops: Vec<Stop> = sqlx::query_as("SELECT * FROM stops WHERE trip_id = $1 ORDER BY position")
            .bind(trip)
            .fetch_all(&mut **now)
            .await?;
        let placed: Vec<Placed> = sqlx::query_as(
            "SELECT id, booking_id, which, day_id, position, time FROM moments
             WHERE trip_id = $1 AND day_id IS NOT NULL",
        )
        .bind(trip)
        .fetch_all(&mut **now)
        .await?;
        let dates = starts_on.map(|first| (first, days.len()));
        let bookings = bookings::of(now, trip, dates, private).await?;
        let travelers = if private {
            Some(bookings::travelers(now, trip).await?)
        } else {
            None
        };

        let mut ideas = Vec::new();
        let mut on_days: HashMap<Uuid, Vec<(i32, Item)>> = HashMap::new();
        for stop in stops {
            match stop.day_id {
                Some(day) => on_days.entry(day).or_default().push((stop.position, Item::Stop(stop))),
                None => ideas.push(stop),
            }
        }
        let by_id: HashMap<Uuid, &Booking> = bookings.iter().map(|booking| (booking.id, booking)).collect();
        for (id, booking, which, day, position, sorted_by) in placed {
            let Some(booking) = by_id.get(&booking) else { continue };
            let moment = booking.moment(id, which, sorted_by);
            on_days.entry(day).or_default().push((position, Item::Moment(moment)));
        }
        let days = days
            .into_iter()
            .enumerate()
            .map(|(i, id)| {
                let date = starts_on.and_then(|start| start.checked_add_days(Days::new(i as u64)));
                let mut items = on_days.remove(&id).unwrap_or_default();
                items.sort_by_key(|(position, _)| *position);
                let nights = bookings
                    .iter()
                    .filter(|booking| date.is_some_and(|date| booking.has_night(date)))
                    .map(|booking| Item::Moment(booking.moment(booking.id, Which::Night, None)));
                Day {
                    id,
                    number: i + 1,
                    date,
                    items: items.into_iter().map(|(_, item)| item).chain(nights).collect(),
                }
            })
            .collect();
        Ok(Self {
            days,
            ideas,
            bookings,
            travelers,
        })
    }

    /// The Town a photo in the Journal was taken in: the one it has of its own,
    /// or else that of its Stop, or that of its Day if there is only one.
    pub fn taken_in(&self, own: Option<Town>, stop: Option<Uuid>, day: Uuid) -> Option<Town> {
        let day = self.days.iter().find(|found| found.id == day)?;
        let of_stop = || {
            day.items.iter().find_map(|item| match item {
                Item::Stop(found) if Some(found.id) == stop => found.town,
                _ => None,
            })
        };
        let of_day = || {
            let mut towns = day.items.iter().filter_map(Item::town);
            let first = towns.next()?;
            towns.all(|town| town == first).then_some(first)
        };
        own.or_else(of_stop).or_else(of_day)
    }
}
