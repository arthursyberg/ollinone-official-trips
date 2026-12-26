//! Towns as a Trip keeps them: only by their id. Everything else about one is
//! in the list that ships with Trips, which `towns/` has.

use serde::{Deserialize, Deserializer, Serialize, Serializer, de::Error as _};
use sqlx::PgPool;
use uuid::Uuid;

use crate::{
    error::Error,
    input::{self, Rewrite},
};

const LONGEST_ADDRESS: usize = 300;

/// A Town that a Stop or Booking is in. Pages send its id, and get all there is to know.
#[derive(Clone, Copy, PartialEq, Eq, Hash, sqlx::Type)]
#[sqlx(transparent)]
pub struct Town(i32);

impl From<towns::Town> for Town {
    fn from(town: towns::Town) -> Self {
        Self(town.id as i32)
    }
}

impl Serialize for Town {
    fn serialize<S: Serializer>(&self, to: S) -> Result<S::Ok, S::Error> {
        towns::town(self.0 as u32).serialize(to)
    }
}

impl<'de> Deserialize<'de> for Town {
    fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        let town = towns::town(u32::deserialize(from)?);
        town.map(Self::from).ok_or_else(|| D::Error::custom("no such town"))
    }
}

impl Town {
    /// In English.
    pub fn name(self) -> Option<&'static str> {
        towns::town(self.0 as u32).map(|town| town.name)
    }

    /// In English.
    pub fn country(self) -> Option<&'static str> {
        towns::town(self.0 as u32).map(|town| town.country)
    }

    /// Whether an address says its name, in English or as it is called there.
    pub fn is_named_in(self, address: &str) -> bool {
        let address = address.to_lowercase();
        towns::town(self.0 as u32).is_some_and(|town| {
            let names = [Some(town.name), town.local];
            names
                .into_iter()
                .flatten()
                .any(|name| address.contains(&name.to_lowercase()))
        })
    }

    /// The name of its time zone, such as `America/New_York`.
    pub fn zone(self) -> Option<&'static str> {
        towns::town(self.0 as u32).map(|town| town.zone)
    }
}

/// An address as someone wrote it, or an empty one.
pub fn address(text: &str) -> Result<String, Error> {
    input::text(text, LONGEST_ADDRESS)
}

/// Works out the Town in an address, for a Trip.
pub async fn guess(database: &PgPool, trip: Uuid, address: &str) -> Result<towns::Guess, Error> {
    if address.is_empty() {
        return Ok(towns::Guess::default());
    }
    Ok(towns::in_address(address, &of(database, trip).await?))
}

/// The Town that a new Stop or Booking is in, and whether someone picked it.
/// `picked` is what they say, if they say anything, which can be that it is in
/// none. Otherwise it is the one in the address.
pub async fn of_new(
    database: &PgPool,
    trip: Uuid,
    picked: Option<Option<Town>>,
    address: &str,
) -> Result<(Option<Town>, bool), Error> {
    match picked {
        Some(picked) => Ok((picked, true)),
        None => Ok((guess(database, trip, address).await?.town.map(Town::from), false)),
    }
}

/// What a change says about the Town of a Stop or Booking.
pub enum Change {
    Picked(Option<Town>),
    /// The address changed, and this Town is in it.
    Guessed(Option<Town>),
    Nothing,
}

impl Change {
    /// `picked` is as for a new one.
    pub async fn read(
        database: &PgPool,
        trip: Uuid,
        picked: Option<Option<Town>>,
        address: Option<&Rewrite>,
    ) -> Result<Self, Error> {
        match (picked, address) {
            (Some(picked), _) => Ok(Self::Picked(picked)),
            (None, Some(new)) => {
                let guess = guess(database, trip, &self::address(new.now())?).await?;
                Ok(Self::Guessed(guess.town.map(Town::from)))
            }
            (None, None) => Ok(Self::Nothing),
        }
    }

    /// What it makes of the Town that is stored. One that someone picked stays
    /// whatever the address says, as they know better.
    pub fn over(self, (town, picked): (Option<Town>, bool)) -> (Option<Town>, bool) {
        match self {
            Self::Picked(new) => (new, true),
            Self::Guessed(new) if !picked => (new, false),
            _ => (town, picked),
        }
    }
}

/// The ids of the Towns a Trip goes to.
pub async fn of(database: &PgPool, trip: Uuid) -> Result<Vec<u32>, Error> {
    let towns: Vec<i32> = sqlx::query_scalar(
        "SELECT town FROM (
             SELECT town FROM stops WHERE trip_id = $1
             UNION SELECT town FROM bookings WHERE trip_id = $1
             UNION SELECT town FROM entries WHERE trip_id = $1
             UNION SELECT end_town FROM bookings WHERE trip_id = $1
             UNION SELECT town FROM postcards WHERE trip_id = $1
         ) AS towns WHERE town IS NOT NULL",
    )
    .bind(trip)
    .fetch_all(database)
    .await?;
    Ok(towns.into_iter().map(|town| town as u32).collect())
}
