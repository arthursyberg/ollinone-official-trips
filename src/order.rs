//! The one order of everything on a Day, and of the Ideas. Only what is here
//! sets a position, so that what has a time on a Day is always in order of time.
//!
//! The caller holds the Trip with [`days::lock`](crate::routes::days::lock).

use sqlx::{Postgres, Transaction};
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
    let mut items: Vec<(Uuid, Option<TimeOfDay>)> = sqlx::query_as(
        "SELECT id, time FROM stops WHERE trip_id = $1 AND day_id IS NOT DISTINCT FROM $2 ORDER BY position",
    )
    .bind(trip)
    .bind(day)
    .fetch_all(&mut **changes)
    .await?;
    let find = |items: &[(Uuid, _)], id| items.iter().position(|item| item.0 == id).ok_or(Error::NotFound);
    let now = find(&items, id)?;
    let item = items.remove(now);
    let mut index = match place {
        Place::Here => now,
        Place::Before(other) => find(&items, other)?,
        Place::End => items.len(),
    };
    if let (Some(_), Some(time)) = (day, item.1) {
        let earlier = |other: &(Uuid, Option<TimeOfDay>)| other.1.is_some_and(|other| other < time);
        let later = |other: &(Uuid, Option<TimeOfDay>)| other.1.is_some_and(|other| other > time);
        let first = items.iter().rposition(earlier).map_or(0, |last| last + 1);
        let last = items.iter().position(later).unwrap_or(items.len());
        index = index.max(first).min(last);
    }
    items.insert(index, item);
    let ids: Vec<Uuid> = items.into_iter().map(|(id, _)| id).collect();
    sqlx::query(
        "UPDATE stops SET position = placed.position
         FROM unnest($1::uuid[]) WITH ORDINALITY AS placed (id, position)
         WHERE stops.id = placed.id AND stops.position <> placed.position",
    )
    .bind(ids)
    .execute(&mut **changes)
    .await?;
    Ok(())
}

/// Puts everything on a Day behind the Ideas, in the order it has.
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
