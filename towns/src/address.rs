//! Reads an address for the names in it, and weighs what speaks for each town
//! that has one of them.
//!
//! The weights are rough: about 1 for a hint, 3 for something that rarely
//! misleads. `test/addresses.ts` measures them, so run that after a change.

use std::{
    collections::{HashMap, HashSet},
    sync::LazyLock,
};

use fst::{IntoStreamer, Streamer};

use crate::{
    Guess, Town,
    list::{Entry, LIST, Names, Point},
    nearest_to, words,
};

/// Less than this, and it is more likely that no name was meant as a town's.
const ENOUGH: f64 = 2.0;
/// Less than this isn't worth offering, unless it has the same name as the likeliest.
const UNLIKELY: f64 = -2.0;
/// How many others a guess comes with.
const OTHERS: usize = 6;
/// How many towns a search finds.
const FOUND: usize = 12;
/// Coordinates further from every town than this are at sea or in a desert.
const FAR: f64 = 100.0;

/// Words that say what the name beside them is of. They are compared as `words::plain` writes them.
struct Beside {
    streets_before: HashSet<String>,
    streets_behind: HashSet<String>,
    town_before: Vec<String>,
    town_behind: Vec<String>,
    /// Of something larger than a town, or a part of one.
    area_before: Vec<String>,
    area_behind: Vec<String>,
}

static BESIDE: LazyLock<Beside> = LazyLock::new(|| {
    let words = |text: &str| text.split_whitespace().map(words::plain).collect();
    let phrases = |all: &[&str]| all.iter().map(|text| words::plain(text)).collect();
    Beside {
        streets_before: words(
            "rue avenue av boulevard bd place quai chemin allée impasse route cours esplanade
            via viale piazza piazzale corso largo vicolo calle c avenida avda plaza paseo camino carrera carretera ronda
            rua travessa praça estrada rodovia alameda carrer plaça ulica ul al aleja plac pl ulitsa prospekt
            strada str bulevardul piața jalan jl lebuh lorong đường phố chợ улица ул вул проспект пр пл площадь бул
            triq náměstí námestie leoforos λεωφόρος οδός πλατεία שדרות רחוב شارع hotel musée museum museo museu",
        ),
        streets_behind: words(
            "street st road rd avenue ave av boulevard blvd lane ln drive dr way square sq highway hwy
            terrace court crescent parade place pl quay wharf dock row walk bridge gate garden gardens park pier
            house hotel inn lodge
            straße str platz weg allee gasse ring ufer damm straat laan plein gracht kade steenweg
            gatan gate vei veien vej gade väg vägen katu tie aukio utca út tér caddesi cad cd sokak sok sk bulvarı meydanı
            улица ул проспект площадь пл наб sadak marg nagar",
        ),
        town_before: phrases(&[
            "г", "город", "гр", "град", "м", "місто", "thành phố", "tp", "thị xã", "อำเภอ", "อ", "gemeente", "stadt",
            "municipio de", "município de", "comune di", "ville de", "city of", "town of",
        ]),
        town_behind: phrases(&["市", "町", "村", "镇", "鎮", "시", "군"]),
        area_before: phrases(&[
            "จังหวัด", "จ", "เขต", "แขวง", "ตำบล", "ต", "tỉnh", "quận", "phường", "provincia di", "provincia de", "province of", "province de",
            "county", "co", "district of", "kabupaten",
        ]),
        area_behind: phrases(&["区", "區", "県", "省", "府", "道", "구", "도", "province", "prefecture", "county", "district", "область", "обл", "край"]),
    }
});

/// A part of the address between commas, brackets or line ends.
struct Part {
    text: String,
    /// Whether a number stands in it that may be a house's.
    house: bool,
}

/// A name found in the address, by where it stands.
#[derive(Clone, Copy, PartialEq)]
struct Found {
    part: usize,
    from: usize,
    to: usize,
    value: u64,
}

impl Found {
    fn is_inside(&self, other: &Self) -> bool {
        self.part == other.part
            && other.from <= self.from
            && self.to <= other.to
            && other.to - other.from > self.to - self.from
    }

    fn touches(&self, other: &Self) -> bool {
        self.part == other.part && self.from < other.to && other.from < self.to
    }
}

struct Postcode {
    part: usize,
    from: usize,
    to: usize,
    /// Its letters and digits, and with those of the words behind it.
    lengths: Vec<usize>,
    start: String,
    whole: String,
}

struct Address {
    parts: Vec<Part>,
    /// Words written in capitals, as codes such as `ME` are.
    capitals: HashSet<String>,
    postcodes: Vec<Postcode>,
    /// The areas it names: countries, regions and counties.
    areas: Vec<(Found, HashSet<u32>)>,
    /// Countries whose language or letters it is written in.
    written_in: &'static [&'static str],
}

pub fn guess(address: &str, near: &[Point]) -> Guess {
    if let Some(point) = coordinates(address) {
        let mut close = nearest_to(point, OTHERS).into_iter();
        let is_close = |town: &Town| {
            point.to(Point {
                lat: town.lat,
                lon: town.lon,
            }) < FAR
        };
        return Guess {
            town: close.next().filter(is_close),
            others: close.filter(is_close).collect(),
        };
    }
    let address = Address::read(address);
    let names = &LIST.town_names;
    let all: Vec<Found> = address.names(names).collect();
    let mut weights: HashMap<u32, f64> = HashMap::new();
    for found in &all {
        for named in names.of(found.value) {
            let town = LIST.town(named.number);
            let weight = address.weigh(found, &all, &town, named.other) + closeness(&town, near);
            let best = weights.entry(named.number).or_insert(f64::MIN);
            *best = best.max(weight);
        }
    }
    let mut likely = by_weight(weights);
    let name = |number: u32| LIST.name(&LIST.town(number));
    if let Some(likeliest) = likely.first().map(|(_, number)| name(*number)) {
        likely.retain(|(weight, number)| *weight > UNLIKELY || name(*number) == likeliest);
    }
    let sure = likely.first().is_some_and(|(weight, _)| *weight >= ENOUGH);
    if let Some(city) = city_around(&likely) {
        let city = likely.remove(city);
        likely.insert(0, city);
    }
    let mut likely = likely
        .into_iter()
        .map(|(_, number)| LIST.town(number).into())
        .take(OTHERS + 1);
    let town = if sure { likely.next() } else { None };
    let mut others: Vec<Town> = likely.take(OTHERS).collect();
    if town.is_none() {
        // The town isn't in the list or is spelled in another way, but its postcode says where it is.
        others.splice(0..0, address.around_postcode());
        let mut seen = HashSet::new();
        others.retain(|town| seen.insert(town.id));
        others.truncate(OTHERS);
    }
    Guess { town, others }
}

/// The city that the likeliest town is a district of, if the address names that too, as in
/// `Hoàn Kiếm, Hà Nội`.
fn city_around(likely: &[(f64, u32)]) -> Option<usize> {
    let district = LIST.town(likely.first()?.1);
    likely.iter().position(|(weight, number)| {
        let city = LIST.town(*number);
        *weight >= ENOUGH
            && city.region == district.region
            && city.people / 5 >= district.people
            && city.at.to(district.at) < 15.0
            && (LIST.area(city.region).starts_with(LIST.name(&city))
                || LIST.name(&city).starts_with(LIST.area(city.region)))
    })
}

fn by_weight(weights: HashMap<u32, f64>) -> Vec<(f64, u32)> {
    let mut all: Vec<_> = weights.into_iter().map(|(number, weight)| (weight, number)).collect();
    all.sort_unstable_by(|a, b| b.0.total_cmp(&a.0).then(a.1.cmp(&b.1)));
    all
}

impl Address {
    fn read(address: &str) -> Self {
        let parts: Vec<Part> = address
            .replace(" - ", ",")
            .replace(" – ", ",")
            .split([
                ',', ';', '\n', '(', ')', '/', '|', '·', '•', '、', '،', '，', '（', '）',
            ])
            .map(words::plain)
            .filter(|text| !text.is_empty())
            .map(|text| Part {
                house: text
                    .split(' ')
                    .any(|word| word.len() < 5 && word.starts_with(|c: char| c.is_numeric())),
                text,
            })
            .collect();
        let capitals = address
            .split(|c: char| !c.is_alphanumeric())
            .filter(|word| word.len() > 1 && word.chars().all(char::is_uppercase))
            .map(words::plain)
            .collect();
        let mut read = Self {
            postcodes: postcodes(&parts),
            written_in: written_in(address),
            parts,
            capitals,
            areas: vec![],
        };
        let names = &LIST.area_names;
        let all: Vec<Found> = read.names(names).collect();
        read.areas = all
            .iter()
            // New Zealand isn't Zealand.
            .filter(|found| !all.iter().any(|longer| found.is_inside(longer)))
            // `me` and `in` are words, but `ME` and `IN` are codes.
            .filter(|found| {
                let name = &read.parts[found.part].text[found.from..found.to];
                name.len() > 3 || !name.is_ascii() || read.capitals.contains(name)
            })
            .map(|found| (*found, names.of(found.value).map(|named| named.number).collect()))
            .collect();
        read
    }

    /// Every place where one of the names stands, whole words only.
    fn names(&self, names: &Names) -> impl Iterator<Item = Found> {
        let tree = names.tree.as_fst();
        self.parts
            .iter()
            .enumerate()
            .flat_map(move |(part, Part { text, .. })| {
                let mut found = vec![];
                for (from, _) in text.char_indices().filter(|(at, _)| starts_word(text, *at)) {
                    let mut node = tree.root();
                    let mut value = fst::raw::Output::zero();
                    for (at, byte) in text.bytes().enumerate().skip(from) {
                        let Some(next) = node.find_input(byte) else { break };
                        let next = node.transition(next);
                        value = value.cat(next.out);
                        node = tree.node(next.addr);
                        if node.is_final() && text.is_char_boundary(at + 1) && ends_word(text, at + 1) {
                            let value = value.cat(node.final_output()).value();
                            found.push(Found {
                                part,
                                from,
                                to: at + 1,
                                value,
                            });
                        }
                    }
                }
                found
            })
    }

    /// The towns around its postcode, if it says in which country that is.
    fn around_postcode(&self) -> Vec<Town> {
        let countries: HashSet<&str> = self
            .areas
            .iter()
            .flat_map(|(_, stands_for)| stands_for)
            .map(|area| LIST.code(*area))
            .filter(|code| code.split('.').count() < 3)
            .map(|code| &code[..2])
            .collect();
        let there = self
            .postcodes
            .iter()
            .flat_map(|code| countries.iter().filter_map(|country| code.of(country)));
        there
            .min_by(|a, b| a.reach.total_cmp(&b.reach))
            .map_or(vec![], |there| nearest_to(there.at, OTHERS))
    }

    /// How likely it is that a name found in the address means this town.
    fn weigh(&self, found: &Found, all: &[Found], town: &Entry, other: bool) -> f64 {
        let part = &self.parts[found.part];
        let name = &part.text[found.from..found.to];
        let mut weight = 0.7 * (f64::from(town.people) + 300.0).log10() - 1.7;
        if other {
            weight -= 0.5;
        }
        if town.part {
            weight -= 1.5;
        }
        if name.len() < 4 && self.areas.iter().any(|(area, _)| area.touches(found)) {
            // `ME` is Maine, and not a village in Vietnam.
            weight -= 6.0;
        }
        if name.chars().count() < 4 && name.is_ascii() {
            weight -= if other || name.len() < 3 { 3.0 } else { 0.7 };
        }

        // Where it stands. An address goes from small to large, or the other way in East Asia.
        let before = part.text[..found.from].trim_end();
        let behind = part.text[found.to..].trim_start();
        let is_first = found.part == 0 && self.parts.len() > 1;
        let bare = |text: &str| {
            text.split(' ').all(|word| {
                word.is_empty() || word.contains(char::is_numeric) || self.capitals.contains(word) && word.len() < 4
            })
        };
        if bare(before) && bare(behind) {
            weight += 1.5;
        }
        if is_first {
            weight -= if part.house { 1.5 } else { 0.5 };
        }
        let first_behind = behind.split(' ').next().unwrap_or_default();
        let ends = |all: &[String]| {
            all.iter().any(|word| {
                let rest = before.strip_suffix(word.as_str());
                rest.is_some_and(|rest| starts_word(before, rest.len()))
            })
        };
        let begins = |all: &[String]| {
            // `広島市` may be in the list with or without its last letter.
            let is =
                |word: &String| word == first_behind || word.contains(is_unspaced) && behind.starts_with(word.as_str());
            all.iter()
                .any(|word| is(word) || word.contains(is_unspaced) && name.ends_with(word.as_str()))
        };
        if ends(&BESIDE.town_before) || begins(&BESIDE.town_behind) {
            weight += 1.5;
        } else if ends(&BESIDE.area_before) || begins(&BESIDE.area_behind) {
            weight -= 6.0;
        } else {
            if BESIDE.streets_behind.contains(first_behind) {
                weight -= 3.0;
            }
            if before.split(' ').any(|word| BESIDE.streets_before.contains(word)) {
                weight -= 2.5;
            }
        }
        if all.iter().any(|longer| found.is_inside(longer)) {
            weight -= 2.5;
        }

        // The country and region it names.
        let mut countries = false;
        let mut regions = false;
        let mut elsewhere = false;
        let mut right = [false; 3];
        for (area, stands_for) in self.areas.iter().filter(|(area, _)| !area.touches(found)) {
            let level = |area: &u32| LIST.code(*area).split('.').count();
            let is_last = area.part + 1 == self.parts.len();
            countries |= is_last && stands_for.iter().any(|area| level(area) == 1);
            // `Hotel Lisboa, Porto` isn't in Lisboa: what is larger comes later, at least in Latin letters.
            let is_later = !part.text.is_ascii() || (area.part, area.from) > (found.part, found.from);
            let mut named = stands_for.iter().filter(|area| level(area) == 2).peekable();
            elsewhere |= is_later && named.peek().is_some();
            regions |= is_later && named.any(|area| LIST.code(*area)[..2] == LIST.code(town.country)[..2]);
            for (i, own) in [town.country, town.region, town.county].into_iter().enumerate() {
                right[i] |= own != 0 && (is_later || i == 0) && stands_for.contains(&own);
            }
        }
        weight += match right[0] {
            true => 3.0,
            false if countries && !right[1] => -3.0,
            false => 0.0,
        };
        weight += match right[1] {
            true => 2.5,
            false if regions => -2.5,
            false if elsewhere => -1.0,
            false => 0.0,
        };
        if right[2] {
            weight += 2.5;
        }
        let country = LIST.code(town.country);
        if !self.written_in.is_empty() {
            weight += if self.written_in.contains(&country) { 2.0 } else { -2.0 };
        }

        // Whether it is where the postcode is, and beside it.
        let mut close: f64 = 0.0;
        for code in &self.postcodes {
            let Some(there) = code.of(country) else { continue };
            let away = there.at.to(town.at);
            if away <= there.reach + 10.0 {
                close = close.max(3.5);
            } else if away <= 2.0 * there.reach + 40.0 {
                close = close.max(1.0);
            }
            let is_beside = code.part == found.part && (code.to + 1 == found.from || found.to + 1 == code.from);
            if is_beside && close > 0.0 {
                weight += 1.0;
            }
        }
        weight + close
    }
}

impl Postcode {
    /// Where it is, if it can be a postcode of this country.
    fn of(&self, country: &str) -> Option<crate::list::Postcodes> {
        let start = if country == "GB" { &self.whole } else { &self.start };
        LIST.postcodes(country, start)
            .filter(|there| country == "GB" || self.lengths.contains(&there.length))
    }
}

/// Everything that may be a postcode in some country.
fn postcodes(parts: &[Part]) -> Vec<Postcode> {
    let mut found = vec![];
    for (part, Part { text, .. }) in parts.iter().enumerate() {
        let mut from = 0;
        let words: Vec<(usize, &str)> = text
            .split(' ')
            .map(|word| {
                from += word.len() + 1;
                (from - word.len() - 1, word)
            })
            .collect();
        for (i, (from, word)) in words.iter().enumerate() {
            // `LV-1050` is one postcode, and so is `EH1 2NG`.
            let code = |word: &str| word.is_ascii() && (word.len() < 3 || word.contains(|c: char| c.is_ascii_digit()));
            let mut whole = String::new();
            let mut lengths = vec![];
            let mut to = *from;
            for (at, word) in words[i..].iter().take(3).take_while(|(_, word)| code(word)) {
                whole.push_str(word);
                lengths.push(whole.len());
                to = at + word.len();
            }
            if whole.len() >= 3 && whole[..3].contains(|c: char| c.is_ascii_digit())
                || word.len() == 3 && whole.len() > 3
            {
                let start = whole[..3].to_owned();
                found.push(Postcode {
                    part,
                    from: *from,
                    to,
                    lengths,
                    start,
                    whole: (*word).to_owned(),
                });
            }
        }
    }
    found
}

/// Scripts that only a few countries use.
fn written_in(address: &str) -> &'static [&'static str] {
    let has = |from: char, to: char| address.contains(|c: char| (from..=to).contains(&c));
    match () {
        () if has('\u{3040}', '\u{30ff}') => &["JP"],
        () if has('\u{ac00}', '\u{d7a3}') => &["KR", "KP"],
        () if has('\u{4e00}', '\u{9fff}') => &["CN", "TW", "JP", "HK", "MO", "SG"],
        () if has('\u{e00}', '\u{e7f}') => &["TH"],
        () if has('\u{590}', '\u{5ff}') => &["IL", "PS"],
        () if has('\u{370}', '\u{3ff}') => &["GR", "CY"],
        () if has('\u{10a0}', '\u{10ff}') => &["GE"],
        () if has('\u{530}', '\u{58f}') => &["AM"],
        () => &[],
    }
}

/// Chinese, Japanese, Thai, Lao, Khmer and Burmese put no spaces between words.
fn is_unspaced(c: char) -> bool {
    matches!(c, '\u{e00}'..='\u{eff}' | '\u{1000}'..='\u{109f}' | '\u{1780}'..='\u{17ff}'
        | '\u{3040}'..='\u{30ff}' | '\u{3400}'..='\u{9fff}' | '々')
}

fn starts_word(text: &str, at: usize) -> bool {
    let here = text[at..].chars().next();
    let before = text[..at].chars().next_back();
    here.is_some_and(|c| c != ' ' && !is_vowel(c))
        && before.is_none_or(|c| c == ' ' || is_unspaced(c) || here.is_some_and(is_unspaced))
}

fn ends_word(text: &str, at: usize) -> bool {
    /// What Korean adds to the names of towns, cities and provinces.
    const KOREAN: [&str; 9] = [
        "시",
        "군",
        "구",
        "읍",
        "면",
        "특별시",
        "광역시",
        "특별자치시",
        "특별자치도",
    ];
    let last = text[..at].chars().next_back();
    let Some(next) = text[at..].chars().next() else {
        return true;
    };
    let rest = || text[at..].split(' ').next().unwrap_or_default();
    next == ' '
        || is_unspaced(next) && !is_vowel(next)
        || last.is_some_and(is_unspaced) && !is_vowel(next)
        || KOREAN.contains(&rest())
}

/// Thai and Lao signs that belong to the letter before them.
fn is_vowel(c: char) -> bool {
    matches!(c, '\u{e30}'..='\u{e3a}' | '\u{e45}'..='\u{e4e}' | '\u{eb0}'..='\u{ebd}' | '\u{ec8}'..='\u{ece}')
}

/// How much it speaks for a town that others of the Trip are near.
fn closeness(town: &Entry, near: &[Point]) -> f64 {
    let away = near.iter().map(|point| point.to(town.at)).fold(f64::INFINITY, f64::min);
    2.5 * (-away / 200.0).exp()
}

/// Reads `44.1562, -68.6667` and `44.1562° N, 68.6667° W`.
fn coordinates(address: &str) -> Option<Point> {
    let (lat, lon) = address.split_once(',')?;
    let degrees = |text: &str, minus: char, plus: char, most: f64| {
        let text = text.trim().to_ascii_uppercase();
        let sign = if text.ends_with(minus) { -1.0 } else { 1.0 };
        let number = text.trim_end_matches([minus, plus]).trim_end().trim_end_matches('°');
        // A house number and a postcode are no place on the globe.
        let number: f64 = number.contains('.').then(|| number.parse().ok())??;
        (number.abs() <= most).then_some(sign * number)
    };
    Some(Point {
        lat: degrees(lat, 'S', 'N', 90.0)?,
        lon: degrees(lon, 'W', 'E', 180.0)?,
    })
}

pub fn search(text: &str, near: &[Point]) -> Vec<Town> {
    let (name, area) = text.split_once(',').unwrap_or((text, ""));
    let (name, area) = (words::plain(name), words::plain(area));
    if !area.is_empty() {
        return search_in(&name, &area, near);
    }
    // `Portland Maine` is Portland in Maine, unless a town's name starts like that.
    let spaces = name.rmatch_indices(' ').map(|(at, _)| (&name[..at], &name[at + 1..]));
    std::iter::once((&name[..], ""))
        .chain(spaces)
        .map(|(name, area)| search_in(name, area, near))
        .find(|found| !found.is_empty())
        .unwrap_or_default()
}

/// The towns whose name starts like this, in areas whose name does.
fn search_in(name: &str, area: &str, near: &[Point]) -> Vec<Town> {
    if name.is_empty() {
        return vec![];
    }
    let mut areas: HashSet<u32> = HashSet::new();
    if !area.is_empty() {
        starting(&LIST.area_names, area, |_, value| {
            areas.extend(LIST.area_names.of(value).map(|named| named.number));
        });
    }
    let mut weights: HashMap<u32, f64> = HashMap::new();
    starting(&LIST.town_names, name, |found, value| {
        for named in LIST.town_names.of(value) {
            let town = LIST.town(named.number);
            if !area.is_empty()
                && ![town.country, town.region, town.county]
                    .iter()
                    .any(|own| areas.contains(own))
            {
                continue;
            }
            let whole = if found.len() == name.len() { 1.5 } else { 0.0 };
            let other = if named.other { 0.7 } else { 0.0 };
            let weight = f64::from(town.people + 100).log10() + whole - other + closeness(&town, near);
            let best = weights.entry(named.number).or_insert(f64::MIN);
            *best = best.max(weight);
        }
    });
    by_weight(weights)
        .into_iter()
        .take(FOUND)
        .map(|(_, number)| LIST.town(number).into())
        .collect()
}

/// Every name that starts with `start`, with its value.
fn starting(names: &Names, start: &str, mut each: impl FnMut(&[u8], u64)) {
    let mut found = names.tree.range().ge(start).into_stream();
    while let Some((name, value)) = found.next().filter(|(name, _)| name.starts_with(start.as_bytes())) {
        each(name, value);
    }
}
