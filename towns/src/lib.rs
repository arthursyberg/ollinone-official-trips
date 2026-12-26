//! The Towns of the world, from GeoNames: which one an address is in, which one
//! a name means, and which one is nearest. It asks nobody and keeps nothing.

mod address;
mod list;
mod words;

use serde::Serialize;

use crate::list::{Entry, LIST, Point};

#[derive(Clone, Copy, Debug, PartialEq, Serialize)]
pub struct Town {
    /// From GeoNames. It stays the same in every version of the list.
    pub id: u32,
    /// In English.
    pub name: &'static str,
    /// What it is called there, if that is something else.
    pub local: Option<&'static str>,
    pub county: Option<&'static str>,
    pub region: Option<&'static str>,
    pub country: &'static str,
    pub lat: f64,
    pub lon: f64,
    /// Its time zone, such as `America/New_York`.
    pub zone: &'static str,
}

impl From<Entry> for Town {
    fn from(town: Entry) -> Self {
        let some = |text: &'static str| Some(text).filter(|text| !text.is_empty());
        Self {
            id: town.id,
            name: LIST.name(&town),
            local: some(LIST.local(&town)),
            county: some(LIST.area(town.county)),
            region: some(LIST.area(town.region)),
            country: LIST.area(town.country),
            lat: town.at.lat,
            lon: town.at.lon,
            zone: LIST.zone(&town),
        }
    }
}

pub fn town(id: u32) -> Option<Town> {
    LIST.with_id(id).map(Town::from)
}

/// The Town that is probably meant, if any, and others it could be.
#[derive(Debug, Default, Serialize)]
pub struct Guess {
    pub town: Option<Town>,
    pub others: Vec<Town>,
}

/// Works out the Town in an address, or in a place's coordinates. `near` has
/// the ids of Towns that it is probably close to.
pub fn in_address(address: &str, near: &[u32]) -> Guess {
    address::guess(address, &points(near))
}

/// The Towns with a name that starts like this, the likeliest first. A region
/// or country may follow, as in `Portland, Maine`.
pub fn named(name: &str, near: &[u32]) -> Vec<Town> {
    address::search(name, &points(near))
}

/// The Town nearest to a point.
pub fn nearest(lat: f64, lon: f64) -> Option<Town> {
    nearest_to(Point { lat, lon }, 1).pop()
}

fn nearest_to(point: Point, how_many: usize) -> Vec<Town> {
    // One look at every town takes a few milliseconds, less than an index would be worth.
    let mut found: Vec<(f64, u32)> = vec![];
    for number in 0..LIST.len() {
        let town = LIST.town(number);
        // Most are out of the question without the exact distance.
        if found.len() == how_many && (town.at.lat - point.lat).abs() * 111.0 > found[how_many - 1].0 || town.part {
            continue;
        }
        let away = town.at.to(point);
        let place = found.partition_point(|(nearer, _)| *nearer <= away);
        found.insert(place, (away, number));
        found.truncate(how_many);
    }
    found.into_iter().map(|(_, number)| LIST.town(number).into()).collect()
}

fn points(ids: &[u32]) -> Vec<Point> {
    ids.iter()
        .filter_map(|id| LIST.with_id(*id))
        .map(|town| town.at)
        .collect()
}
