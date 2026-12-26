//! What the itinerary PDF says: the Days someone picked, with everything on
//! them in order. How it looks is in `itinerary.typ`, which gets this as data
//! and works nothing out, and `src/printer.rs` puts the two together.

use std::collections::HashSet;

use chrono::NaiveDate;
use serde::Serialize;
use unicode_segmentation::UnicodeSegmentation;
use uuid::Uuid;

use crate::{
    error::Error,
    input::TimeOfDay,
    look::Colors,
    plan::{Day, Item, Moment, Plan, Which},
    routes::{
        bookings::{Booking, Kind},
        stops::Stop,
    },
    town::Town,
};

#[derive(Serialize)]
pub struct Itinerary {
    pub name: Line,
    /// Such as `Days 3 and 4 of 6, for Nora and Theo`.
    about: Line,
    /// The two colors of the stripe.
    colors: [&'static str; 2],
    sections: Vec<Section>,
}

/// A Day, or the Bookings that are on none.
#[derive(Serialize)]
struct Section {
    title: String,
    /// The date of the Day and its Town.
    about: Option<Line>,
    entries: Vec<Entry>,
}

#[derive(Serialize)]
struct Entry {
    /// Or what stands in its place, such as `Any time`.
    time: String,
    name: Line,
    skipped: bool,
    lines: Vec<Line>,
    confirmation: Option<Line>,
    /// It may not fit on one page, so it goes on over the end of one.
    long: bool,
}

/// One line of the PDF, or more if it is too long for one.
#[derive(Clone, Serialize)]
pub struct Line {
    pub text: String,
    /// From right to left, by its first letter.
    backwards: bool,
    /// Which form of the letters that Chinese, Japanese and Korean share.
    han: Han,
    vietnamese: bool,
}

/// By the names of the Noto fonts.
#[derive(Clone, Copy, Serialize)]
#[serde(rename_all = "UPPERCASE")]
enum Han {
    Jp,
    Kr,
    Sc,
    Tc,
    Hk,
}

impl Han {
    fn in_town(town: Option<Town>) -> Option<Self> {
        Some(match town?.country()? {
            "Japan" => Self::Jp,
            "South Korea" | "North Korea" => Self::Kr,
            "China" | "Singapore" => Self::Sc,
            "Taiwan" => Self::Tc,
            "Hong Kong" | "Macao" => Self::Hk,
            _ => return None,
        })
    }
}

/// How long one PDF may get, in letters: this takes up to 400 MB while it is made. Each
/// thing on a Day takes some too, whatever it says.
const LONGEST: usize = 600_000;
const LETTERS_IN_AN_ENTRY: usize = 200;

/// A word with more letters than this gets places to break at, or it could run off the page.
const LONGEST_WORD: usize = 30;
const LONGEST_WORD_IN_NAME: usize = 18;

impl Line {
    fn new(text: &str, han: Han) -> Self {
        Self::with_words_of(LONGEST_WORD, text, han)
    }

    fn with_words_of(longest: usize, text: &str, han: Han) -> Self {
        let within = |from: char, to: char| text.contains(|c| (from..=to).contains(&c));
        let han = if within('\u{3040}', '\u{30FF}') {
            Han::Jp
        } else if within('\u{AC00}', '\u{D7AF}') {
            Han::Kr
        } else {
            han
        };
        Self {
            backwards: text.chars().find(|c| c.is_alphabetic()).is_some_and(
                |c| matches!(c, '\u{590}'..='\u{8FF}' | '\u{FB1D}'..='\u{FDFF}' | '\u{FE70}'..='\u{FEFF}'),
            ),
            han,
            vietnamese: within('\u{1EA0}', '\u{1EF9}'),
            text: with_breaks(text, longest),
        }
    }
}

/// Lets a long word break anywhere. The PDF breaks a web address by itself, and
/// a script that has no spaces between words.
fn with_breaks(text: &str, longest: usize) -> String {
    let mut broken = String::with_capacity(text.len());
    for word in text.split_inclusive(char::is_whitespace) {
        let spaceless = |c: char| {
            matches!(c, '\u{E00}'..='\u{EFF}' | '\u{1000}'..='\u{109F}' | '\u{1780}'..='\u{17FF}'
                | '\u{2E80}'..='\u{9FFF}' | '\u{AC00}'..='\u{D7AF}' | '\u{F900}'..='\u{FAFF}' | '\u{FF00}'..='\u{FFEF}')
        };
        let letters = word.graphemes(true).count();
        if letters <= longest || (word.contains("://") && word.is_ascii()) || word.contains(spaceless) {
            broken.push_str(word);
        } else {
            for letter in word.graphemes(true) {
                broken.push_str(letter);
                broken.push('\u{200B}');
            }
        }
    }
    broken
}

/// The lines of a text, with one empty line at most between two others.
fn lines(text: &str, han: Han) -> Vec<Line> {
    let mut lines: Vec<Line> = Vec::new();
    for line in text.lines().map(str::trim) {
        if !line.is_empty() || lines.last().is_some_and(|last| !last.text.is_empty()) {
            lines.push(Line::new(&line.replace('\t', " "), han));
        }
    }
    lines
}

impl Itinerary {
    /// `chosen` has the ids of the Days in it, or is none for the whole Trip.
    /// What a User may not see isn't in `plan`, so it can't get in here.
    pub fn new(
        name: &str,
        colors: Colors,
        plan: &Plan,
        chosen: Option<&[Uuid]>,
        confirmations: bool,
    ) -> Result<Self, Error> {
        let days: Vec<&Day> = match chosen {
            None => plan.days.iter().collect(),
            Some(chosen) => {
                if !chosen.iter().all(|id| plan.days.iter().any(|day| day.id == *id)) {
                    return Err(Error::NotFound);
                }
                plan.days.iter().filter(|day| chosen.contains(&day.id)).collect()
            }
        };
        let towns = || plan.days.iter().flat_map(|day| &day.items).map(town_of);
        let mut writer = Writer {
            plan,
            confirmations,
            han: towns().find_map(Han::in_town).unwrap_or(Han::Sc),
            told: HashSet::new(),
            addresses: HashSet::new(),
        };
        let mut sections: Vec<Section> = days.iter().map(|day| writer.day(day)).collect();
        if chosen.is_none() {
            sections.extend(writer.others());
        }
        let entries = sections.iter().flat_map(|section| &section.entries);
        if entries.map(Entry::letters).sum::<usize>() > LONGEST {
            return Err(Error::Conflict("itinerary_too_long"));
        }
        let travelers = plan
            .travelers
            .iter()
            .flatten()
            .map(|traveler| traveler.username.as_str());
        let about = [which(&days, plan.days.len()), whom(travelers)].into_iter().flatten();
        Ok(Self {
            name: Line::with_words_of(LONGEST_WORD_IN_NAME, name, writer.han),
            about: Line::new(&about.collect::<Vec<_>>().join(", "), writer.han),
            colors: colors.stripe(),
            sections,
        })
    }
}

/// Writes the Days one after the other, and what is known of a Booking where
/// it first comes up.
struct Writer<'a> {
    plan: &'a Plan,
    confirmations: bool,
    /// Where nothing nearer says which.
    han: Han,
    /// The Bookings that came up.
    told: HashSet<Uuid>,
    /// The addresses of each that were given.
    addresses: HashSet<(Uuid, String)>,
}

impl Writer<'_> {
    fn day(&mut self, day: &Day) -> Section {
        // The one it is spent in.
        let town = day.items.iter().filter_map(town_of).next_back();
        let before = self.han;
        self.han = Han::in_town(town).unwrap_or(before);
        let about: Vec<String> = [day.date.map(written), town.and_then(Town::name).map(str::to_owned)]
            .into_iter()
            .flatten()
            .collect();
        let entries = day.items.iter().filter_map(|item| match item {
            Item::Stop(stop) => Some(self.stop(stop)),
            Item::Moment(moment) => self.moment(moment, day.date),
        });
        let section = Section {
            entries: entries.collect(),
            title: format!("Day {}", day.number),
            about: (!about.is_empty()).then(|| Line::new(&about.join(", "), before)),
        };
        self.han = before;
        section
    }

    fn stop(&self, stop: &Stop) -> Entry {
        let han = Han::in_town(stop.town).unwrap_or(self.han);
        let mut below = place(&stop.address, stop.town, han);
        below.extend(lines(&stop.note, han));
        Entry::new(
            time(stop.time, "Any time"),
            Line::new(&stop.name, han),
            stop.skipped,
            below,
            None,
        )
    }

    fn moment(&mut self, moment: &Moment, date: Option<NaiveDate>) -> Option<Entry> {
        let booking = self.plan.bookings.iter().find(|booking| booking.id == moment.booking)?;
        let han = Han::in_town(moment.town).unwrap_or(self.han);
        let first = self.told.insert(booking.id);
        let what = match moment.moment {
            Which::Night => None,
            which => booking.kind.name_of(which),
        };
        let name = match what {
            Some(what) => format!("{}, {}", booking.name, what.to_lowercase()),
            None => booking.name.clone(),
        };
        let about = match (booking.kind, moment.moment) {
            (_, Which::Night) => date.map(|date| {
                let night = (date - booking.when.starts_on).num_days() + 1;
                format!("Night {night} of {}", nights(booking))
            }),
            (Kind::Stay, Which::Start) => Some(count(nights(booking), "night")),
            (Kind::Stay, Which::End) => None,
            (kind, _) => Some(kind.name().to_owned()),
        };
        let zone = clock(booking.kind, moment.town);
        let mut below = Vec::new();
        if self.addresses.insert((booking.id, moment.address.clone())) {
            let town = if zone.is_some() { None } else { moment.town };
            below.extend(place(&moment.address, town, han));
        }
        let whom = if first { self.whom(booking) } else { None };
        below.extend(details([about, zone, whom], han));
        let confirmation = if first { self.confirmation(booking, han) } else { None };
        let instead = if moment.moment == Which::Night {
            "Night"
        } else {
            "Any time"
        };
        Some(Entry::new(
            time(moment.time, instead),
            Line::new(&name, han),
            false,
            below,
            confirmation,
        ))
    }

    /// The Bookings that no Day has: all of a Trip without dates, or those on
    /// other dates than the Trip's.
    fn others(&self) -> Option<Section> {
        let others = self
            .plan
            .bookings
            .iter()
            .filter(|booking| !self.told.contains(&booking.id));
        let entries: Vec<Entry> = others.map(|booking| self.other(booking)).collect();
        (!entries.is_empty()).then(|| Section {
            title: "Other bookings".to_owned(),
            about: None,
            entries,
        })
    }

    fn other(&self, booking: &Booking) -> Entry {
        let han = Han::in_town(booking.town).unwrap_or(self.han);
        let about = match booking.kind {
            Kind::Stay => count(nights(booking), "night"),
            kind => kind.name().to_owned(),
        };
        let mut below = Vec::from_iter(details([Some(about), self.whom(booking), None], han));
        let mut before = None;
        for (which, date) in [
            (Which::Start, Some(booking.when.starts_on)),
            (Which::End, booking.when.ends_on),
        ] {
            let Some(date) = date else { continue };
            let end = booking.moment(booking.id, which, None);
            let zone = clock(booking.kind, end.town);
            let at = end.time.map(|time| time.to_string());
            let when: Vec<String> = [Some(written(date)), at, zone.clone()].into_iter().flatten().collect();
            let when = when.join(", ");
            let when = booking
                .kind
                .name_of(which)
                .map_or(when.clone(), |name| format!("{name}: {when}"));
            below.push(Line::new(&when, han));
            if before.as_ref() != Some(&end.address) {
                let town = if zone.is_some() { None } else { end.town };
                below.extend(place(&end.address, town, Han::in_town(end.town).unwrap_or(han)));
            }
            before = Some(end.address);
        }
        Entry::new(
            booking.when.starts_on.format("%-d %b").to_string(),
            Line::new(&booking.name, han),
            false,
            below,
            self.confirmation(booking, han),
        )
    }

    fn confirmation(&self, booking: &Booking, han: Han) -> Option<Line> {
        let private = booking.private.as_ref().filter(|_| self.confirmations)?;
        (!private.confirmation.is_empty()).then(|| Line::new(&private.confirmation, han))
    }

    /// Such as `for Nora and Theo`, or none if it is for nobody in particular.
    fn whom(&self, booking: &Booking) -> Option<String> {
        let ids = &booking.private.as_ref()?.travelers;
        let travelers = self.plan.travelers.iter().flatten();
        whom(
            travelers
                .filter(|traveler| ids.contains(&traveler.id))
                .map(|traveler| traveler.username.as_str()),
        )
    }
}

impl Entry {
    fn letters(&self) -> usize {
        LETTERS_IN_AN_ENTRY + self.lines.iter().map(|line| line.text.chars().count()).sum::<usize>()
    }

    fn new(time: String, name: Line, skipped: bool, lines: Vec<Line>, confirmation: Option<Line>) -> Self {
        /// At the least, even if each is as wide as they get.
        const LETTERS_IN_A_LINE: usize = 35;
        /// About half a page.
        const MOST: usize = 20;
        let taken = |line: &Line| line.text.chars().count() / LETTERS_IN_A_LINE + 1;
        let long = taken(&name) + lines.iter().map(taken).sum::<usize>() > MOST;
        Self {
            time,
            name,
            skipped,
            lines,
            confirmation,
            long,
        }
    }
}

/// An address, and the Town if the address doesn't name it.
fn place(address: &str, town: Option<Town>, han: Han) -> Vec<Line> {
    let mut place = lines(address, han);
    if let Some(town) = town.filter(|town| !town.is_named_in(address)) {
        place.extend(town.name().map(|name| Line::new(name, han)));
    }
    place
}

fn town_of(item: &Item) -> Option<Town> {
    match item {
        Item::Stop(stop) => stop.town.filter(|_| !stop.skipped),
        Item::Moment(moment) => moment.town,
    }
}

/// Such as `Days 1 to 3 and 5 of 6`.
fn which(days: &[&Day], all: usize) -> Option<String> {
    if days.len() == all {
        return Some(count(all as i64, "day"));
    }
    let mut runs: Vec<(usize, usize)> = Vec::new();
    for day in days {
        match runs.last_mut() {
            Some((_, last)) if *last + 1 == day.number => *last = day.number,
            _ => runs.push((day.number, day.number)),
        }
    }
    let parts = runs.into_iter().flat_map(|(first, last)| match last - first {
        0 => vec![first.to_string()],
        1 => vec![first.to_string(), last.to_string()],
        _ => vec![format!("{first} to {last}")],
    });
    let parts: Vec<String> = parts.collect();
    let word = if days.len() == 1 { "Day" } else { "Days" };
    Some(format!("{word} {} of {all}", list(&parts)?))
}

fn whom<'a>(names: impl Iterator<Item = &'a str>) -> Option<String> {
    Some(format!("for {}", list(&names.collect::<Vec<_>>())?))
}

/// `Nora, Theo and June`
fn list<S: AsRef<str>>(parts: &[S]) -> Option<String> {
    let parts: Vec<&str> = parts.iter().map(AsRef::as_ref).collect();
    let (last, others) = parts.split_last()?;
    Some(if others.is_empty() {
        (*last).to_owned()
    } else {
        format!("{} and {last}", others.join(", "))
    })
}

/// `1 night`, `2 nights`
fn count(number: i64, what: &str) -> String {
    format!("{number} {what}{}", if number == 1 { "" } else { "s" })
}

fn nights(booking: &Booking) -> i64 {
    let ends_on = booking.when.ends_on.unwrap_or(booking.when.starts_on);
    (ends_on - booking.when.starts_on).num_days()
}

/// Such as `Chicago time`, for what doesn't start and end by the same clock.
fn clock(kind: Kind, town: Option<Town>) -> Option<String> {
    let name = town.filter(|_| kind.travels())?.name()?;
    Some(format!("{name} time"))
}

/// On one line, with a capital. Such as `Flight, Chicago time, for Nora`.
fn details(parts: [Option<String>; 3], han: Han) -> Option<Line> {
    let text = parts.into_iter().flatten().collect::<Vec<_>>().join(", ");
    let first = text.chars().next()?;
    let rest = &text[first.len_utf8()..];
    Some(Line::new(&format!("{}{rest}", first.to_uppercase()), han))
}

fn time(time: Option<TimeOfDay>, instead: &str) -> String {
    time.map_or_else(|| instead.to_owned(), |time| time.to_string())
}

/// `Monday 14 September 2026`
fn written(date: NaiveDate) -> String {
    date.format("%A %-d %B %Y").to_string()
}
