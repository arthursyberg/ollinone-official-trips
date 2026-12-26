//! Which Day of a Trip is today, and with that whether it is still to come,
//! happening or over: the one place that works it out. A Day lasts until
//! midnight where it is spent, so this follows the clocks along the way.
//!
//! The answer is all the moments at which "today" changes, and not what is
//! today now, so that a page stays right however long it is open.

use axum::{extract::FromRequestParts, http::request::Parts};
use chrono::{DateTime, Days, NaiveDate, NaiveTime, TimeDelta, TimeZone, Utc};
use chrono_tz::Tz;
use serde::Serialize;
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use crate::{
    access::Part,
    bookings::Booking,
    error::Error,
    plan::{Item, Moment, Plan, Which},
    town::Town,
    users::User,
};

/// No flight takes longer, nor most trains. One that does has a wrong date.
const LONGEST_RIDE: TimeDelta = TimeDelta::days(8);

/// From this moment on, this Day is today.
#[derive(Serialize)]
pub struct Turn {
    pub from: DateTime<Utc>,
    /// Its number, or `None` once the Trip is over.
    pub day: Option<usize>,
    /// The name of the Town it is spent in, as far as someone said so.
    pub town: Option<&'static str>,
}

/// The time zone of the browser that asks, which every page says in a header.
/// It counts only for Days with no Town.
pub struct Zone(Tz);

impl<S: Sync> FromRequestParts<S> for Zone {
    type Rejection = std::convert::Infallible;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, Self::Rejection> {
        let named = parts.headers.get("time-zone").and_then(|zone| zone.to_str().ok());
        Ok(Self(named.and_then(|zone| zone.parse().ok()).unwrap_or(Tz::UTC)))
    }
}

/// Who asks about several Trips at once, and when.
pub struct Asking<'a> {
    pub user: &'a User,
    pub zone: &'a Zone,
    pub at: DateTime<Utc>,
}

impl Asking<'_> {
    /// The [`turns`] of one of these Trips, which starts on this date and has so
    /// many Days, and its plan if it had to be read for them.
    pub async fn turns(
        &self,
        now: &mut Transaction<'_, Postgres>,
        trip: Uuid,
        (starts_on, days): (Option<NaiveDate>, i64),
        part: Part,
    ) -> Result<(Vec<Turn>, Option<Plan>), Error> {
        let Some(first) = starts_on else {
            return Ok((Vec::new(), None));
        };
        if is_far(first, days as usize, self.at) {
            return Ok((from_afar(first, days as usize, self.zone), None));
        }
        let plan = Plan::read(now, trip, part.may_see_private()).await?;
        Ok((turns(&plan, part, self.user, self.zone), Some(plan)))
    }
}

/// Whether a Trip is so far from its dates that no clock anywhere matters. Its
/// plan needn't be read to say that it is still to come or over.
fn is_far(first: NaiveDate, days: usize, now: DateTime<Utc>) -> bool {
    let from_first = (now.date_naive() - first).num_days();
    from_first < -2 || from_first > days as i64 + 2
}

/// When a Trip starts and when it is over, for one that [`is_far`].
fn from_afar(first: NaiveDate, days: usize, Zone(zone): &Zone) -> Vec<Turn> {
    let turn = |date, day| Turn {
        from: midnight(date, *zone),
        day,
        town: None,
    };
    vec![turn(first, Some(1)), turn(first + Days::new(days as u64), None)]
}

/// Every change of "today" on a Trip, in order. A Trip without dates has none.
/// `part` is that of the User who asks: if they are a Traveler, Bookings that are
/// only for others don't say where they are.
pub fn turns(plan: &Plan, part: Part, user: &User, Zone(zone): &Zone) -> Vec<Turn> {
    let traveler = part.traveling.then_some(&*user.id);
    match plan.days.first().and_then(|day| day.date) {
        Some(first) => Way::of(plan, first, traveler, *zone).turns(),
        None => Vec::new(),
    }
}

/// How many Days of a Trip have begun by now: none before it, and more than any
/// Trip has once it is over. Flying back over the date line ends none of them.
pub fn begun(turns: &[Turn], now: DateTime<Utc>) -> usize {
    let past = turns.iter().take_while(|turn| turn.from <= now);
    past.map(|turn| turn.day.unwrap_or(usize::MAX)).max().unwrap_or(0)
}

/// Where a Trip goes, as far as it matters for the clocks.
struct Way {
    first: NaiveDate,
    /// When Day 1 begins, where it begins.
    starts: DateTime<Utc>,
    /// For each Day the Town it is spent in, and midnight there.
    days: Vec<(Option<Town>, DateTime<Utc>)>,
    /// In order of departure.
    rides: Vec<Ride>,
}

/// A flight or train of which both ends are known. From the morning it leaves
/// until the night after it arrives, it says better than the plan of a Day
/// where someone is.
struct Ride {
    from: DateTime<Utc>,
    leaves: DateTime<Utc>,
    arrives: DateTime<Utc>,
    until: DateTime<Utc>,
    here: Town,
    zones: (Tz, Tz),
}

impl Way {
    fn of(plan: &Plan, first: NaiveDate, traveler: Option<&str>, browser: Tz) -> Self {
        let concerns = |booking: &&Booking| match (traveler, &booking.private) {
            (Some(id), Some(private)) => {
                private.travelers.is_empty() || private.travelers.iter().any(|traveler| traveler == id)
            }
            _ => true,
        };
        let bookings: Vec<&Booking> = plan.bookings.iter().filter(concerns).collect();
        let place = |item: &Item| match item {
            Item::Moment(moment) => place_of(moment, &bookings),
            Item::Stop(_) => item.town(),
        };
        let mut last = None;
        let mut days = Vec::with_capacity(plan.days.len());
        for (day, next) in plan.days.iter().zip(1..) {
            // Without a Town of its own, it is spent where the one before was.
            last = day.items.iter().filter_map(place).next_back().or(last);
            let zone = last.and_then(zone_of).unwrap_or(browser);
            days.push((last, midnight(first + Days::new(next), zone)));
        }
        let begins = plan.days[0].items.iter().find_map(place).and_then(zone_of);
        let mut rides: Vec<Ride> = bookings.iter().filter_map(|booking| Ride::of(booking)).collect();
        rides.sort_by_key(|ride| ride.leaves);
        for i in 1..rides.len() {
            let before = rides[..i].iter().map(|ride| ride.arrives);
            // Until the one before has arrived, that one counts.
            if let Some(arrived) = before.filter(|&arrives| arrives <= rides[i].leaves).max() {
                rides[i].from = rides[i].from.max(arrived);
            }
        }
        Self {
            first,
            starts: midnight(first, begins.unwrap_or(browser)),
            days,
            rides,
        }
    }

    fn turns(&self) -> Vec<Turn> {
        let mut moments = vec![self.starts];
        moments.extend(self.days.iter().map(|&(_, over)| over));
        for ride in &self.rides {
            moments.extend([ride.from, ride.arrives, ride.until]);
            let left = ride.leaves.with_timezone(&ride.zones.0).date_naive();
            let nights = left.iter_days().skip(1).map(|date| midnight(date, ride.zones.0));
            moments.extend(nights.take_while(|&night| night < ride.arrives));
        }
        moments.sort();
        let mut turns: Vec<Turn> = Vec::new();
        for from in moments {
            let (day, town) = match self.day_at(from) {
                At::Before => continue,
                At::Day(day, town) => (Some(day + 1), town.and_then(Town::name)),
                At::After => (None, None),
            };
            if turns.last().is_none_or(|last| (last.day, last.town) != (day, town)) {
                turns.push(Turn { from, day, town });
            }
        }
        turns
    }

    fn day_at(&self, now: DateTime<Utc>) -> At {
        let mut riding = self.rides.iter().filter(|ride| ride.from <= now && now < ride.until);
        let next = riding.clone().find(|ride| now < ride.arrives);
        if let Some(ride) = next.or_else(|| riding.next_back()) {
            let on_the_way = now < ride.arrives;
            let zone = if on_the_way { ride.zones.0 } else { ride.zones.1 };
            if let Some(day) = self.day_of(now.with_timezone(&zone).date_naive()) {
                return At::Day(day, if on_the_way { Some(ride.here) } else { self.days[day].0 });
            }
        }
        if now < self.starts {
            return At::Before;
        }
        // Whoever has arrived on a Day doesn't go back to one before it, even
        // if that still lasts where they came from.
        let arrived = self.rides.iter().filter(|ride| ride.until <= now);
        let reached = arrived
            .filter_map(|ride| self.day_of(ride.arrives.with_timezone(&ride.zones.1).date_naive()))
            .max()
            .unwrap_or(0);
        // The first that isn't over. Between two, as when flying west without a
        // known time, that is the one that comes.
        let days = self.days.iter().enumerate().skip(reached);
        match days.into_iter().find(|&(_, &(_, over))| now < over) {
            Some((day, &(town, _))) => At::Day(day, town),
            None => At::After,
        }
    }

    /// The Day with this date, counted from 0.
    fn day_of(&self, date: NaiveDate) -> Option<usize> {
        let day = usize::try_from((date - self.first).num_days()).ok()?;
        (day < self.days.len()).then_some(day)
    }
}

enum At {
    Before,
    Day(usize, Option<Town>),
    After,
}

impl Ride {
    fn of(booking: &Booking) -> Option<Self> {
        if !booking.kind.travels() {
            return None;
        }
        let (here, there) = (booking.town?, booking.end_town?);
        let zones = (zone_of(here)?, zone_of(there)?);
        let (left, arrived) = (booking.when.starts_on, booking.when.ends_on?);
        let leaves = moment(left, booking.when.start_time?.into(), zones.0);
        let arrives = moment(arrived, booking.when.end_time?.into(), zones.1);
        (leaves < arrives && arrives - leaves < LONGEST_RIDE).then(|| Self {
            from: midnight(left, zones.0),
            leaves,
            arrives,
            until: midnight(arrived + Days::new(1), zones.1),
            here,
            zones,
        })
    }
}

/// Where someone is after this, if it concerns them.
fn place_of(moment: &Moment, bookings: &[&Booking]) -> Option<Town> {
    let booking = bookings.iter().find(|booking| booking.id == moment.booking)?;
    let when = &booking.when;
    // Over the date line it can arrive the day before it left, so on the Day it leaves they are there.
    if moment.moment == Which::Start && when.ends_on.is_some_and(|ends_on| ends_on < when.starts_on) {
        return booking.end_town;
    }
    moment.town
}

fn zone_of(town: Town) -> Option<Tz> {
    town.zone()?.parse().ok()
}

/// When a date begins there.
fn midnight(date: NaiveDate, zone: Tz) -> DateTime<Utc> {
    moment(date, NaiveTime::MIN, zone)
}

/// When the clocks there show this. If they skip it, when they go on.
fn moment(date: NaiveDate, time: NaiveTime, zone: Tz) -> DateTime<Utc> {
    let wanted = date.and_time(time);
    let quarters = (0..=4 * 24).map(|quarter| wanted + TimeDelta::minutes(15 * quarter));
    let found = quarters
        .into_iter()
        .find_map(|local| zone.from_local_datetime(&local).earliest());
    found.map_or_else(|| wanted.and_utc(), |found| found.to_utc())
}
