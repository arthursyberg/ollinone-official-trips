//! The list as `build.rs` wrote it. It is part of the program, so the system
//! loads only the parts that are read, and can drop them again.

use std::sync::LazyLock;

static FILE: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/towns.bin"));
const PARTS: usize = 8;
const TOWN: usize = 36;
const AREA: usize = 8;

type Tree = fst::Map<&'static [u8]>;

pub struct List {
    towns: &'static [u8],
    areas: &'static [u8],
    texts: &'static [u8],
    pub town_names: Names,
    pub area_names: Names,
    postcodes: Tree,
}

/// Which towns, or which areas, have a name.
pub struct Names {
    pub tree: Tree,
    numbers: &'static [u8],
}

/// The number of a town in the list, and whether this is only one of its other names.
#[derive(Clone, Copy)]
pub struct Named {
    pub number: u32,
    pub other: bool,
}

/// What finding a town needs to know of it.
#[derive(Clone, Copy)]
pub struct Entry {
    pub id: u32,
    pub at: Point,
    pub people: u32,
    pub country: u32,
    pub region: u32,
    pub county: u32,
    /// Only a part of a town, such as Montmartre.
    pub part: bool,
    name: u32,
    local: u32,
    zone: u32,
}

#[derive(Clone, Copy)]
pub struct Point {
    pub lat: f64,
    pub lon: f64,
}

impl Point {
    /// In kilometers, as the crow flies.
    pub fn to(self, other: Self) -> f64 {
        let [a, b] = [self.lat.to_radians(), other.lat.to_radians()];
        let across = (other.lon - self.lon).to_radians();
        let half = ((b - a) / 2.0).sin().powi(2) + a.cos() * b.cos() * (across / 2.0).sin().powi(2);
        12742.0 * half.sqrt().min(1.0).asin()
    }
}

/// Where postcodes that start the same way are.
#[derive(Clone, Copy)]
pub struct Postcodes {
    pub at: Point,
    /// How far most of them are from there.
    pub reach: f64,
    /// How many letters and digits the country's postcodes have in the list.
    pub length: usize,
}

pub static LIST: LazyLock<List> = LazyLock::new(|| {
    let mut from = PARTS * 4;
    let mut parts = (0..PARTS).map(|part| {
        let length = number(FILE, part * 4) as usize;
        from += length;
        &FILE[from - length..from]
    });
    let mut next = || parts.next().expect("all parts");
    let tree = |bytes| Tree::new(bytes).expect("an index that build.rs made");
    List {
        towns: next(),
        areas: next(),
        texts: next(),
        town_names: Names {
            tree: tree(next()),
            numbers: next(),
        },
        area_names: Names {
            tree: tree(next()),
            numbers: next(),
        },
        postcodes: tree(next()),
    }
});

impl List {
    pub fn len(&self) -> u32 {
        (self.towns.len() / TOWN) as u32
    }

    pub fn town(&self, town: u32) -> Entry {
        let row = &self.towns[town as usize * TOWN..][..TOWN];
        let degrees = |at| f64::from(number(row, at) as i32) / 1e4;
        let county = number(row, 32);
        Entry {
            id: number(row, 0),
            at: Point {
                lat: degrees(4),
                lon: degrees(8),
            },
            people: number(row, 12),
            name: number(row, 16),
            local: number(row, 20),
            zone: number(row, 24),
            country: number(row, 28) & 0xffff,
            region: number(row, 28) >> 16,
            county: county >> 1,
            part: county & 1 == 1,
        }
    }

    /// The town with this id. They are in order of it.
    pub fn with_id(&self, id: u32) -> Option<Entry> {
        let (mut from, mut to) = (0, self.len());
        while from < to {
            let middle = (from + to) / 2;
            match number(self.towns, middle as usize * TOWN).cmp(&id) {
                std::cmp::Ordering::Equal => return Some(self.town(middle)),
                std::cmp::Ordering::Less => from = middle + 1,
                std::cmp::Ordering::Greater => to = middle,
            }
        }
        None
    }

    pub fn name(&self, town: &Entry) -> &'static str {
        self.text(town.name)
    }

    /// What the town is called there, or empty if it is called the same.
    pub fn local(&self, town: &Entry) -> &'static str {
        self.text(town.local)
    }

    pub fn zone(&self, town: &Entry) -> &'static str {
        self.text(town.zone)
    }

    /// The name of a country, region or county, or empty for none.
    pub fn area(&self, area: u32) -> &'static str {
        self.of_area(area, 0)
    }

    /// Its code, such as `US`, `US.ME` or `IT.16.FI`.
    pub fn code(&self, area: u32) -> &'static str {
        self.of_area(area, 4)
    }

    fn of_area(&self, area: u32, column: usize) -> &'static str {
        match area {
            0 => "",
            _ => self.text(number(self.areas, (area as usize - 1) * AREA + column)),
        }
    }

    fn text(&self, at: u32) -> &'static str {
        let at = at as usize;
        let length = self.texts[at] as usize;
        std::str::from_utf8(&self.texts[at + 1..][..length]).expect("text that build.rs wrote")
    }

    pub fn postcodes(&self, country: &str, start: &str) -> Option<Postcodes> {
        let found = self.postcodes.get(country.to_lowercase() + start)?;
        let degrees = |part: u64| (part & 0xffff) as f64 / 100.0;
        Some(Postcodes {
            at: Point {
                lat: degrees(found >> 32) - 90.0,
                lon: degrees(found >> 16) - 180.0,
            },
            reach: (found & 0xffff) as f64,
            length: (found >> 48) as usize,
        })
    }
}

impl Names {
    /// What a value of the tree stands for.
    pub fn of(&self, value: u64) -> impl Iterator<Item = Named> + use<> {
        let numbers = self.numbers;
        let at = value as usize * 4;
        (1..=number(numbers, at) as usize).map(move |i| {
            let named = number(numbers, at + i * 4);
            Named {
                number: named >> 1,
                other: named & 1 == 1,
            }
        })
    }
}

fn number(bytes: &[u8], at: usize) -> u32 {
    u32::from_le_bytes(bytes[at..at + 4].try_into().expect("four bytes"))
}
