//! The one order of everything on a Day, and of the Ideas. Only what is here
//! sets a position, so that what has a time on a Day is always in order of time.
//! It is also what puts the two ends of a Booking on the Days with their dates.
//!
//! The caller holds the Trip with [`days::lock`](crate::routes::days::lock).

use std::collections::{HashMap, HashSet};

use chrono::NaiveDate;
use sqlx::{FromRow, Postgres, Transaction};
use uuid::Uuid;

use crate::{error::Error, input::TimeOfDay};

/// Where something should go.
pub enum Place {
    /// Where it is now.
    Here,
    /// In front of something else on the same Day.
    Before(Uuid),
    End,
}

/// Something on a Day, a Stop or one end of a Booking, or an Idea.
type Item = (Uuid, Option<TimeOfDay>);

fn find(items: &[Item], id: Uuid) -> Result<usize, Error> {
    items.iter().position(|item| item.0 == id).ok_or(Error::NotFound)
}

/// Puts it as near to this place on a Day as the times there allow.
fn insert(items: &mut Vec<Item>, item: Item, mut index: usize) {
    if let Some(time) = item.1 {
        let earlier = |other: &Item| other.1.is_some_and(|other| other < time);
        let later = |other: &Item| other.1.is_some_and(|other| other > time);
        let first = items.iter().rposition(earlier).map_or(0, |last| last + 1);
        let last = items.iter().position(later).unwrap_or(items.len());
        index = index.max(first).min(last);
    }
    items.insert(index, item);
}

/// Numbers what is on each of these Days, or the Ideas, in the order it has here.
async fn number(changes: &mut Transaction<'_, Postgres>, orders: Vec<Vec<Item>>) -> sqlx::Result<()> {
    let (ids, positions): (Vec<Uuid>, Vec<i32>) = orders
        .iter()
        .flat_map(|items| items.iter().zip(1..).map(|((id, _), position)| (*id, position)))
        .unzip();
    for update in [
        "UPDATE stops SET position = placed.position FROM unnest($1::uuid[], $2::int[]) AS placed (id, position)
         WHERE stops.id = placed.id AND stops.position <> placed.position",
        "UPDATE moments SET position = placed.position FROM unnest($1::uuid[], $2::int[]) AS placed (id, position)
         WHERE moments.id = placed.id AND moments.position <> placed.position",
    ] {
        sqlx::query(update)
            .bind(&ids)
            .bind(&positions)
            .execute(&mut **changes)
            .await?;
    }
    Ok(())
}

/// Puts what is on this Day, or an Idea if there is none, in its place there.
/// Only that one moves. If it has a time, it goes to the nearest place that
/// keeps the times on that Day in order.
pub async fn put(
    changes: &mut Transaction<'_, Postgres>,
    trip: Uuid,
    day: Option<Uuid>,
    id: Uuid,
    place: Place,
) -> Result<(), Error> {
    let mut items: Vec<Item> = sqlx::query_as(
        "SELECT id, time FROM (
             SELECT id, time, position FROM stops WHERE trip_id = $1 AND day_id IS NOT DISTINCT FROM $2
             UNION ALL
             SELECT id, time, position FROM moments WHERE trip_id = $1 AND day_id = $2
         ) AS items ORDER BY position",
    )
    .bind(trip)
    .bind(day)
    .fetch_all(&mut **changes)
    .await?;
    let now = find(&items, id)?;
    let item = items.remove(now);
    let index = match place {
        Place::Here => now,
        Place::Before(other) => find(&items, other)?,
        Place::End => items.len(),
    };
    if day.is_some() {
        insert(&mut items, item, index);
    } else {
        items.insert(index, item);
    }
    Ok(number(changes, vec![items]).await?)
}

/// Puts everything on a Day behind the Ideas, in the order it has. No Booking
/// may be on it.
pub async fn send_to_ideas(changes: &mut Transaction<'_, Postgres>, trip: Uuid, day: Uuid) -> sqlx::Result<()> {
    sqlx::query(
        "UPDATE stops SET day_id = NULL, skipped = false, position = position
             + (SELECT coalesce(max(position), 0) FROM stops WHERE trip_id = $1 AND day_id IS NULL)
         WHERE trip_id = $1 AND day_id = $2",
    )
    .bind(trip)
    .bind(day)
    .execute(&mut **changes)
    .await?;
    Ok(())
}

#[derive(FromRow)]
struct Moment {
    id: Uuid,
    booking_id: Uuid,
    is_end: bool,
    is_stay: bool,
    day_id: Option<Uuid>,
    time: Option<TimeOfDay>,
    date: NaiveDate,
}

/// Puts each end of every Booking on the Day that has its date, or on none.
/// Those that are there already stay in their place. Call it after anything
/// that changes the date of a Day or of a Booking.
pub async fn follow_dates(changes: &mut Transaction<'_, Postgres>, trip: Uuid) -> Result<(), Error> {
    let moments: Vec<Moment> = sqlx::query_as(
        "SELECT moments.id, booking_id, which = 'end' AS is_end, kind = 'stay' AS is_stay, day_id, time,
             CASE which WHEN 'start' THEN starts_on ELSE ends_on END AS date
         FROM moments JOIN bookings ON bookings.id = booking_id
         WHERE moments.trip_id = $1 ORDER BY made, which DESC",
    )
    .bind(trip)
    .fetch_all(&mut **changes)
    .await?;
    if moments.is_empty() {
        return Ok(());
    }
    let first: Option<NaiveDate> = sqlx::query_scalar("SELECT starts_on FROM trips WHERE id = $1")
        .bind(trip)
        .fetch_one(&mut **changes)
        .await?;
    let days: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM days WHERE trip_id = $1 ORDER BY position")
        .bind(trip)
        .fetch_all(&mut **changes)
        .await?;
    let day_of = |date: NaiveDate| -> Option<Uuid> {
        let index = usize::try_from((date - first?).num_days()).ok()?;
        days.get(index).copied()
    };
    let found: Vec<(Uuid, Uuid, Option<TimeOfDay>)> = sqlx::query_as(
        "SELECT day_id, id, time FROM (
             SELECT day_id, id, time, position FROM stops WHERE trip_id = $1 AND day_id IS NOT NULL
             UNION ALL
             SELECT day_id, id, time, position FROM moments WHERE trip_id = $1 AND day_id IS NOT NULL
         ) AS items ORDER BY position",
    )
    .bind(trip)
    .fetch_all(&mut **changes)
    .await?;
    let mut on_days: HashMap<Uuid, Vec<Item>> = HashMap::new();
    for (day, id, time) in found {
        on_days.entry(day).or_default().push((id, time));
    }

    let mut changed: HashSet<Uuid> = HashSet::new();
    let (mut moved, mut to): (Vec<Uuid>, Vec<Option<Uuid>>) = Default::default();
    // `moments` has the start of each Booking right before its end.
    let mut start: Option<&Moment> = None;
    for moment in &moments {
        let day = day_of(moment.date);
        if day != moment.day_id {
            moved.push(moment.id);
            to.push(day);
            if let Some(from) = moment.day_id {
                on_days.entry(from).or_default().retain(|(id, _)| *id != moment.id);
                changed.insert(from);
            }
            if let Some(day) = day {
                let items = on_days.entry(day).or_default();
                // Without a time, one leaves a stay before anything else and does the rest last.
                let index = if moment.is_stay && moment.is_end {
                    0
                } else {
                    items.len()
                };
                insert(items, (moment.id, moment.time), index);
                changed.insert(day);
            }
        }
        if !moment.is_end {
            start = Some(moment);
        } else if let (Some(day), Some(start)) = (day, start)
            && start.booking_id == moment.booking_id
        {
            // On one Day, a Booking ends after it starts.
            let items = on_days.entry(day).or_default();
            let end = find(items, moment.id)?;
            if items[end..].iter().any(|(id, _)| *id == start.id) {
                let item = items.remove(end);
                let after = find(items, start.id)? + 1;
                insert(items, item, after);
                changed.insert(day);
            }
        }
    }
    sqlx::query(
        "UPDATE moments SET day_id = placed.day_id FROM unnest($1::uuid[], $2::uuid[]) AS placed (id, day_id)
         WHERE moments.id = placed.id",
    )
    .bind(moved)
    .bind(to)
    .execute(&mut **changes)
    .await?;
    Ok(number(changes, changed.iter().filter_map(|day| on_days.remove(day)).collect()).await?)
}
