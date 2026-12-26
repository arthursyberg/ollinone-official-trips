//! Turns `data/` into one file that is searched where it lies: nothing is read
//! at start, and only the parts in use take memory. `src/list.rs` reads it.

use std::{
    collections::{BTreeMap, HashMap},
    env, fs,
    path::Path,
};

#[allow(dead_code)]
#[path = "src/words.rs"]
mod words;

#[derive(Default)]
struct Texts {
    bytes: Vec<u8>,
    at: HashMap<String, u32>,
}

impl Texts {
    /// Where the text begins. Its length is in front of it.
    fn add(&mut self, text: &str) -> u32 {
        *self.at.entry(text.to_owned()).or_insert_with(|| {
            let at = self.bytes.len() as u32;
            self.bytes
                .push(u8::try_from(text.len()).expect("a name of at most 255 bytes"));
            self.bytes.extend(text.as_bytes());
            at
        })
    }
}

/// Names, and the numbers each of them stands for.
type Names = BTreeMap<String, Vec<u32>>;

/// The names as an FST. Its value is where the numbers begin in the other
/// part, in which the first says how many follow.
fn index(names: Names) -> (Vec<u8>, Vec<u8>) {
    let mut tree = fst::MapBuilder::memory();
    let mut numbers: Vec<u32> = vec![];
    for (name, mut stands_for) in names {
        stands_for.sort_unstable();
        // The same name twice for one place: the better one counts.
        stands_for.dedup_by_key(|number| *number >> 1);
        tree.insert(name, numbers.len() as u64).expect("names in order");
        numbers.push(stands_for.len() as u32);
        numbers.extend(stands_for);
    }
    let numbers = numbers.iter().flat_map(|number| number.to_le_bytes()).collect();
    (tree.into_inner().expect("an index"), numbers)
}

fn rows(file: &str) -> Vec<Vec<String>> {
    println!("cargo:rerun-if-changed=data/{file}");
    fs::read_to_string(Path::new("data").join(file))
        .unwrap_or_else(|error| panic!("data/{file}: {error}"))
        .lines()
        .map(|line| line.split('\t').map(str::to_owned).collect())
        .collect()
}

fn main() {
    println!("cargo:rerun-if-changed=build.rs");
    println!("cargo:rerun-if-changed=src/words.rs");
    let mut texts = Texts::default();
    let nothing = texts.add("");

    // Countries, then regions, then counties, all in one table.
    let mut areas: Vec<u8> = vec![];
    let mut area_names = Names::new();
    let mut numbered: HashMap<String, u32> = HashMap::new();
    for (level, file) in ["countries.tsv", "regions.tsv", "counties.tsv"].iter().enumerate() {
        for row in rows(file) {
            let number = numbered.len() as u32 + 1;
            areas.extend(texts.add(&row[1]).to_le_bytes());
            areas.extend(texts.add(&row[0]).to_le_bytes());
            for (i, name) in std::iter::once(row[1].as_str()).chain(row[2].split('|')).enumerate() {
                let name = words::plain(name);
                // Other short ones for countries are rare, and codes of somewhere else: `RU` for the United Kingdom.
                let is_code = level == 0 && name.is_ascii() && name.len() < 4;
                if !name.is_empty() && (!is_code || ["usa", "uk", "uae"].contains(&name.as_str())) {
                    area_names.entry(name).or_default().push(number << 1 | u32::from(i > 0));
                }
            }
            // Codes are written too, as in `Portland, ME` and `Firenze FI`.
            let code = row[0].rsplit('.').next().unwrap();
            if code.len() <= 3
                && code.chars().all(|c| c.is_ascii_uppercase())
                && !(level == 2 && !row[0].starts_with("IT"))
            {
                area_names.entry(code.to_lowercase()).or_default().push(number << 1 | 1);
            }
            numbered.insert(row[0].clone(), number);
        }
    }

    let mut towns: Vec<u8> = vec![];
    let mut town_names = Names::new();
    for (number, row) in rows("towns.tsv").iter().enumerate() {
        let [
            id,
            name,
            local,
            country,
            region,
            county,
            lat,
            lon,
            people,
            part,
            zone,
            others,
        ] = &row[..]
        else {
            panic!("a town with too few columns: {row:?}")
        };
        let degrees = |text: &String| (text.parse::<f64>().expect("degrees") * 1e4).round() as i32;
        let area = |code: String| numbered.get(&code).copied().unwrap_or(0);
        towns.extend(id.parse::<u32>().expect("an id").to_le_bytes());
        towns.extend(degrees(lat).to_le_bytes());
        towns.extend(degrees(lon).to_le_bytes());
        towns.extend(people.parse::<u32>().expect("a number of people").to_le_bytes());
        towns.extend(texts.add(name).to_le_bytes());
        towns.extend(if local.is_empty() { nothing } else { texts.add(local) }.to_le_bytes());
        towns.extend(texts.add(zone).to_le_bytes());
        // The county's number leaves room for whether it is only a part of a town.
        towns.extend((area(country.clone()) as u16).to_le_bytes());
        towns.extend((area(format!("{country}.{region}")) as u16).to_le_bytes());
        towns.extend((area(format!("{country}.{region}.{county}")) << 1 | u32::from(!part.is_empty())).to_le_bytes());
        for (i, name) in [name, local]
            .into_iter()
            .map(String::as_str)
            .chain(others.split('|'))
            .enumerate()
        {
            let name = words::plain(name);
            if !name.is_empty() {
                town_names
                    .entry(name)
                    .or_default()
                    .push((number as u32) << 1 | u32::from(i > 1));
            }
        }
    }

    let mut postcodes = BTreeMap::new();
    for row in rows("postcodes.tsv") {
        let coarse = |text: &str, from: f64| ((text.parse::<f64>().expect("degrees") + from) * 100.0).round() as u64;
        let reach = row[4].parse::<u64>().expect("kilometers").min(0xffff);
        postcodes.insert(
            row[0].to_lowercase() + &row[1].to_lowercase(),
            row[5].parse::<u64>().expect("a length") << 48
                | coarse(&row[2], 90.0) << 32
                | coarse(&row[3], 180.0) << 16
                | reach,
        );
    }
    let postcodes = fst::Map::from_iter(postcodes)
        .expect("postcodes in order")
        .into_fst()
        .into_inner();

    let (town_tree, town_numbers) = index(town_names);
    let (area_tree, area_numbers) = index(area_names);
    let parts = [
        towns,
        areas,
        texts.bytes,
        town_tree,
        town_numbers,
        area_tree,
        area_numbers,
        postcodes,
    ];
    // First the length of each part, then the parts.
    let mut file: Vec<u8> = parts
        .iter()
        .flat_map(|part| (part.len() as u32).to_le_bytes())
        .collect();
    file.extend(parts.iter().flatten());
    fs::write(Path::new(&env::var("OUT_DIR").unwrap()).join("towns.bin"), file).expect("writing the list");
}
