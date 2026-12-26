//! Which photos fill the giant letters of a Trip's name. The Owner and Editors
//! may choose them; until they do, Trips takes some from the whole Journal.

use std::collections::HashSet;

use serde::Serialize;
use sqlx::{FromRow, Postgres, Transaction};
use uuid::Uuid;

#[derive(Default, Serialize)]
pub struct Letters {
    /// The ids of their entries, in the order in which the letters take turns
    /// with them. None leaves the letters plain.
    photos: Vec<Uuid>,
    /// Whether someone chose them.
    chosen: bool,
}

#[derive(Clone, Copy, FromRow)]
struct Photo {
    id: Uuid,
    day_id: Uuid,
    in_letters: Option<i32>,
}

impl Letters {
    /// What fills the letters of this Trip, which has this name.
    pub async fn of(now: &mut Transaction<'_, Postgres>, trip: Uuid, name: &str) -> sqlx::Result<Self> {
        let mut photos: Vec<Photo> = sqlx::query_as(
            "SELECT entries.id, day_id, in_letters FROM entries JOIN days ON days.id = day_id
             WHERE entries.trip_id = $1 AND photo IS NOT NULL ORDER BY in_letters, days.position, made",
        )
        .bind(trip)
        .fetch_all(&mut **now)
        .await?;
        // Those that were chosen come first.
        let chosen = photos.iter().take_while(|photo| photo.in_letters.is_some()).count();
        if chosen > 0 {
            photos.truncate(chosen);
        } else {
            let letters = name.chars().filter(|letter| !letter.is_whitespace()).count();
            photos = some_of(&photos, letters);
        }
        Ok(Self {
            photos: photos.iter().map(|photo| photo.id).collect(),
            chosen: chosen > 0,
        })
    }
}

/// So many photos from the whole Trip, in its order: the first of each Day, and
/// more from between them if there are fewer Days.
fn some_of(photos: &[Photo], wanted: usize) -> Vec<Photo> {
    let mut days = HashSet::new();
    let (first, rest): (Vec<_>, Vec<_>) = photos.iter().copied().partition(|photo| days.insert(photo.day_id));
    let mut taken: HashSet<Uuid> = evenly(&first, wanted).collect();
    taken.extend(evenly(&rest, wanted - taken.len()));
    photos
        .iter()
        .copied()
        .filter(|photo| taken.contains(&photo.id))
        .collect()
}

/// So many of them, or all there are, as far apart as they can be.
fn evenly(photos: &[Photo], wanted: usize) -> impl Iterator<Item = Uuid> {
    let taken = wanted.min(photos.len());
    (0..taken).map(move |i| photos[(2 * i + 1) * photos.len() / (2 * taken)].id)
}

/// Fills the letters with these photos, in this order, or leaves it to Trips
/// again if there are none. What isn't a photo of this Trip is left out, as
/// someone may just have removed it.
pub async fn choose(changes: &mut Transaction<'_, Postgres>, trip: Uuid, photos: &[Uuid]) -> sqlx::Result<()> {
    sqlx::query(
        "UPDATE entries SET in_letters = array_position($2, id)
         WHERE trip_id = $1 AND photo IS NOT NULL AND (in_letters IS NOT NULL OR id = ANY($2))",
    )
    .bind(trip)
    .bind(photos)
    .execute(&mut **changes)
    .await?;
    Ok(())
}
