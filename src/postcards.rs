//! The Postcards of a Trip: those that someone changed, and an untouched one
//! for every other Town, which is made up here from the Route and the Journal
//! each time someone looks. The first change to it stores it.

use std::collections::HashMap;

use chrono::NaiveDate;
use serde::Serialize;
use sqlx::{FromRow, Postgres, Transaction};
use uuid::Uuid;

use crate::{
    letters::{self, Photo},
    plan::{Item, Plan},
    route::{Route, Visited},
    town::Town,
};

#[derive(Serialize, FromRow)]
pub struct Postcard {
    /// None for an untouched one.
    id: Option<Uuid>,
    town: Town,
    /// The numbers of the Days spent there, in order. None if the Trip no
    /// longer goes there.
    #[sqlx(skip)]
    days: Vec<usize>,
    /// Of the first of those Days, if the Trip has dates.
    #[sqlx(skip)]
    date: Option<NaiveDate>,
    /// The username of whoever it is from, or none if it is untouched or they `left`.
    author: Option<String>,
    /// As for an entry in the Journal.
    left: Option<String>,
    mine: bool,
    message: String,
    #[sqlx(rename = "addressee")]
    to: String,
    /// The ids of their entries, in order.
    photos: Vec<Uuid>,
    /// What they show, as far as someone described them.
    shows: Vec<String>,
}

/// Every Postcard of a Trip, by Town in the order of the Route, and then those
/// from Towns it no longer goes to. `begun` is how many of its Days have
/// ([`today::begun`](crate::today::begun)): a Town has a card from the first Day there,
/// and at once on a Trip without dates.
pub async fn of(
    now: &mut Transaction<'_, Postgres>,
    trip: Uuid,
    user: &str,
    plan: &Plan,
    route: &Route,
    begun: usize,
) -> sqlx::Result<Vec<Postcard>> {
    let dated = plan.days.first().is_some_and(|day| day.date.is_some());
    let is_due = |visited: &Visited| !dated || visited.days[0] <= begun;
    let stored: Vec<Postcard> = sqlx::query_as(
        "SELECT postcards.id, town, message, addressee,
             username AS author,
             CASE WHEN author_id IS NULL THEN 'hub' WHEN username IS NULL THEN 'trip' END AS left,
             author_id IS NOT DISTINCT FROM $2 AS mine,
             ARRAY(SELECT entry_id FROM postcard_photos WHERE postcard_id = postcards.id ORDER BY place) AS photos,
             ARRAY(SELECT text FROM postcard_photos JOIN entries ON entries.id = entry_id
                 WHERE postcard_id = postcards.id AND text <> '' ORDER BY place) AS shows
         FROM postcards
         LEFT JOIN trip_people ON trip_people.trip_id = postcards.trip_id AND user_id = author_id
         LEFT JOIN users ON users.id = user_id
         WHERE postcards.trip_id = $1
         ORDER BY made",
    )
    .bind(trip)
    .bind(user)
    .fetch_all(&mut **now)
    .await?;

    let mut by_town: HashMap<Town, Vec<Postcard>> = HashMap::new();
    let mut left_out = Vec::new();
    for card in stored {
        if route.towns.iter().any(|visited| visited.town == card.town) {
            by_town.entry(card.town).or_default().push(card);
        } else {
            left_out.push(card);
        }
    }
    let untouched = |visited: &&Visited| !by_town.contains_key(&visited.town) && is_due(visited);
    let photos = if route.towns.iter().any(|visited| untouched(&visited)) {
        photos_by_town(now, trip, plan).await?
    } else {
        HashMap::new()
    };
    let mut cards = Vec::new();
    for visited in &route.towns {
        let mut from_here = match by_town.remove(&visited.town) {
            Some(cards) => cards,
            None if is_due(visited) => {
                let there = photos.get(&visited.town).map_or(&[][..], Vec::as_slice);
                vec![untouched_from(visited, there)]
            }
            None => continue,
        };
        for card in &mut from_here {
            card.days = visited.days.clone();
            card.date = plan.days[visited.days[0] - 1].date;
        }
        cards.append(&mut from_here);
    }
    cards.append(&mut left_out);
    Ok(cards)
}

/// A photo, and what it shows.
type Described = (Photo, String);

fn untouched_from(visited: &Visited, there: &[Described]) -> Postcard {
    let all: Vec<Photo> = there.iter().map(|&(photo, _)| photo).collect();
    let letters = letters::count_in(visited.town.name().unwrap_or_default());
    let photos: Vec<Uuid> = letters::some_of(&all, letters).iter().map(|photo| photo.id).collect();
    let shows = there
        .iter()
        .filter(|(photo, text)| photos.contains(&photo.id) && !text.is_empty())
        .map(|(_, text)| text.clone())
        .collect();
    Postcard {
        id: None,
        town: visited.town,
        days: Vec::new(),
        date: None,
        author: None,
        left: None,
        mine: false,
        message: String::new(),
        to: String::new(),
        photos,
        shows,
    }
}

/// The photos in the Journal by where they were taken: the Town each has, or
/// else that of its Stop, or that of its Day if there is only one.
async fn photos_by_town(
    now: &mut Transaction<'_, Postgres>,
    trip: Uuid,
    plan: &Plan,
) -> sqlx::Result<HashMap<Town, Vec<Described>>> {
    let photos: Vec<(Uuid, Uuid, Option<Town>, String)> = sqlx::query_as(
        "SELECT entries.id, entries.day_id, coalesce(entries.town, stops.town), text
         FROM entries JOIN days ON days.id = entries.day_id LEFT JOIN stops ON stops.id = stop_id
         WHERE entries.trip_id = $1 AND photo IS NOT NULL ORDER BY days.position, entries.made",
    )
    .bind(trip)
    .fetch_all(&mut **now)
    .await?;
    let mut by_town: HashMap<Town, Vec<Described>> = HashMap::new();
    for (id, day, town, text) in photos {
        if let Some(town) = town.or_else(|| only_town_on(plan, day)) {
            by_town.entry(town).or_default().push((Photo { id, day }, text));
        }
    }
    Ok(by_town)
}

fn only_town_on(plan: &Plan, day: Uuid) -> Option<Town> {
    let day = plan.days.iter().find(|found| found.id == day)?;
    let mut towns = day.items.iter().filter_map(|item| match item {
        Item::Stop(stop) => stop.town.filter(|_| !stop.skipped),
        Item::Moment(moment) => moment.town,
    });
    let first = towns.next()?;
    towns.all(|town| town == first).then_some(first)
}

/// Puts these photos on a card, in this order, and takes off the others. What
/// isn't a photo of this Trip is left out, as someone may just have removed it.
pub async fn show(
    changes: &mut Transaction<'_, Postgres>,
    trip: Uuid,
    postcard: Uuid,
    photos: &[Uuid],
) -> sqlx::Result<()> {
    sqlx::query("DELETE FROM postcard_photos WHERE postcard_id = $1")
        .bind(postcard)
        .execute(&mut **changes)
        .await?;
    // Nobody removes one of them from the Journal in between.
    sqlx::query("SELECT FROM entries WHERE trip_id = $1 AND id = ANY($2) ORDER BY id FOR KEY SHARE")
        .bind(trip)
        .bind(photos)
        .execute(&mut **changes)
        .await?;
    sqlx::query(
        "INSERT INTO postcard_photos (postcard_id, entry_id, place)
         SELECT $1, id, array_position($3, id) FROM entries WHERE trip_id = $2 AND photo IS NOT NULL AND id = ANY($3)",
    )
    .bind(postcard)
    .bind(trip)
    .bind(photos)
    .execute(&mut **changes)
    .await?;
    Ok(())
}
