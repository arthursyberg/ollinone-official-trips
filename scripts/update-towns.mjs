#!/usr/bin/env node
// Makes towns/data from GeoNames (https://www.geonames.org, CC BY 4.0). Run it
// only to update the list, and commit what it writes: builds and tests use the
// files in the repository, because GeoNames changes daily.
//
//   node scripts/update-towns.mjs            # downloads about 670 MB
//   node scripts/update-towns.mjs <folder>   # keeps the downloads there, and uses those it finds
//
// If Node runs out of memory: node --max-old-space-size=8000 scripts/update-towns.mjs
//
// Needs curl and unzip. A Town that was in the list stays in it, because Stops
// and Bookings keep only its id.
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const data = fileURLToPath(new URL("../towns/data/", import.meta.url));
const downloads = process.argv[2] ?? mkdtempSync(join(tmpdir(), "geonames-"));
mkdirSync(downloads, { recursive: true });

/** One file of GeoNames, line by line and split at tabs. */
async function* rows(file, path = `dump/${file}`) {
  const here = join(downloads, path.replaceAll("/", "-"));
  if (!existsSync(here)) {
    const url = `https://download.geonames.org/export/${path}`;
    execFileSync("curl", ["--fail", "--silent", "--show-error", "--output", `${here}.part`, url], { stdio: "inherit" });
    renameSync(`${here}.part`, here);
  }
  const text = file.replace(".zip", ".txt");
  const source = file.endsWith(".zip") ? spawn("unzip", ["-p", here, text]) : spawn("cat", [here]);
  const ended = new Promise((resolve) => source.on("close", resolve));
  for await (const line of createInterface({ input: source.stdout, crlfDelay: Infinity }))
    if (line && !line.startsWith("#")) yield line.split("\t");
  if (await ended) throw new Error(`reading ${here}`);
}

// Not towns that are gone, abandoned, or were only ever a capital.
const GONE = new Set(["PPLCH", "PPLH", "PPLQ", "PPLW"]);
/** Here the first language isn't the one of every region, so a town's own name is the one GeoNames gives. */
const MANY_LANGUAGES = new Set("AF BE BO CA CH CM ER ET FI IN KE LK LU ML NG PG PK SG UG ZA ZW".split(" "));
/** For countries, which people write in their own language. */
const COMMON = "en fr de es pt it nl sv da no nb fi pl cs hu ro ru uk el tr ar he ja zh ko th vi id".split(" ");

/** Close to what towns/src/words.rs does, so that the list has no name twice. */
const plain = (name) =>
  name
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, " ")
    .trim();
const towns = new Map();
for await (const row of rows("cities500.zip")) {
  const [id, name, , , lat, lon, , kind, country, , region, county, , , population, , , zone] = row;
  if (GONE.has(kind)) continue;
  towns.set(id, { id, name, lat, lon, kind, country, region, county, population: +population || 0, zone });
}

// Those have 500 people or more, but many go to Hallstatt or Mackinac Island.
// So the list has smaller ones too: those with 200 people or names in several
// languages if they have a postcode, those with both, and municipalities.
const municipalities = new Map();
const small = [];
const remember = (places, key, place) => (places.has(key) ? places.get(key).push(place) : places.set(key, [place]));
for await (const row of rows("allCountries.zip")) {
  const [id, name, , names, lat, lon, area, kind, country, , region, county, , , population, , , zone] = row;
  if (area === "A" && /^ADM[2-5]$/.test(kind) && +population >= 200) {
    const own = plain(name)
      .replace(/^(resort town|town|city|village|township|municipality|commune|gemeinde|borough|district) of /, "")
      .replace(/ (municipality|commune|township|district|kommune)$/, "");
    remember(municipalities, country + own, { lat: +lat, lon: +lon, population: +population });
  } else if (area === "P" && !towns.has(id) && !GONE.has(kind) && kind !== "PPLX") {
    const signs = (+population >= 200) + (names.split(",").length >= 5);
    small.push({ id, name, lat, lon, kind, country, region, county, population: +population || 0, zone, signs });
  }
}
const posted = new Map();
for await (const row of rows("allCountries.zip", "zip/allCountries.zip"))
  if (row[9] && row[10]) remember(posted, row[0] + plain(row[2]), { lat: +row[9], lon: +row[10] });
/** The one with the same name, less than some 10 km away. */
const same = (places, { country, name, lat, lon }) =>
  places
    .get(country + plain(name))
    ?.find((place) => Math.hypot(place.lat - lat, (place.lon - lon) * Math.cos((lat * Math.PI) / 180)) < 0.1);
for (const { signs, ...town } of small) {
  const municipality = same(municipalities, town);
  if (!municipality && signs < 2 && !(signs && same(posted, town))) continue;
  towns.set(town.id, { ...town, population: town.population || (municipality?.population ?? 0) });
}

const languages = new Map();
const countries = new Map();
for await (const row of rows("countryInfo.txt")) {
  const [code, , , , name] = row;
  const spoken = row[15].split(",").map((language) => language.split("-")[0]);
  languages.set(code, spoken);
  countries.set(row[16], { code, name, spoken: [...COMMON, ...spoken], used: false });
}
const regions = new Map();
for await (const [code, name, , id] of rows("admin1CodesASCII.txt")) regions.set(id, { code, name });
const counties = new Map();
for await (const [code, name, , id] of rows("admin2Codes.txt")) counties.set(id, { code, name });

// Every name of all of those, in the languages of its country and in English.
const kept = [towns, regions, counties, countries];
for (const [id, place] of kept.flatMap((places) => [...places])) {
  place.names = [];
  place.short = [];
  const country = place.country ?? place.code.split(".")[0];
  place.spoken = new Set(["en", "", "abbr", ...(place.spoken ?? languages.get(country) ?? [])]);
}
for await (const row of rows("alternateNamesV2.zip")) {
  const [, id, language, name, preferred, short, colloquial, historic] = row;
  if (colloquial === "1" || historic === "1") continue;
  for (const places of kept) {
    const place = places.get(id);
    if (!place?.spoken.has(language.split("-")[0])) continue;
    if (language === "abbr") place.short.push(name);
    else
      place.names.push({ name, language: language.split("-")[0], preferred: preferred === "1", short: short === "1" });
  }
}

const clean = (name) => name.replace(/[\t\n|]/g, " ").trim();
/** All the names but those that say the same as one before. */
function others({ names, short = [] }, ...shown) {
  const seen = new Set(shown.map(plain));
  const add = (name) => !seen.has(plain(name)) && plain(name) && seen.add(plain(name));
  return [...names.map(({ name }) => name), ...short].map(clean).filter(add);
}
const best = (names, language) => {
  const spoken = names.filter((name) => name.language === language);
  return (spoken.find((name) => name.preferred) ?? spoken[0])?.name;
};

/** What it is called in English, and there if that is something else. */
function shown({ name, names, country }) {
  const english = names.filter(({ language }) => language === "en");
  const chosen =
    english.find((one) => one.preferred && !one.short)?.name ??
    (english.some((one) => one.name === name) ? name : (english.find((one) => !one.short)?.name ?? name));
  const [first] = languages.get(country) ?? [];
  let local = name;
  if (!MANY_LANGUAGES.has(country) && first !== "en") {
    const own = names.filter(({ language }) => language === first);
    local = own.some((one) => one.name === name) && name !== chosen ? name : (best(names, first) ?? name);
  }
  return [clean(chosen), local === chosen ? "" : clean(local)];
}

const byCode = (a, b) => (a.code < b.code ? -1 : 1);
const write = (file, lines) => writeFileSync(join(data, file), lines.map((line) => `${line.join("\t")}\n`).join(""));

const list = new Map();
for (const town of towns.values()) {
  const [name, local] = shown(town);
  const names = others(town, name, local);
  if (
    !["", plain(name), plain(local)].includes(plain(town.name)) &&
    !names.some((one) => plain(one) === plain(town.name))
  )
    names.push(clean(town.name));
  const place = [town.country, town.region, town.county, (+town.lat).toFixed(4), (+town.lon).toFixed(4)];
  const part = town.kind === "PPLX" ? "part" : "";
  list.set(town.id, [town.id, name, local, ...place, town.population, part, town.zone, names.join("|")]);
}
if (existsSync(join(data, "towns.tsv")))
  for (const line of readFileSync(join(data, "towns.tsv"), "utf8").split("\n")) {
    const row = line.split("\t");
    if (row[0] && !list.has(row[0])) list.set(row[0], row);
  }
write(
  "towns.tsv",
  [...list.values()].sort((a, b) => a[0] - b[0]),
);

const used = new Set(
  [...list.values()].flatMap((row) => [row[3], `${row[3]}.${row[4]}`, `${row[3]}.${row[4]}.${row[5]}`]),
);
for (const [file, places] of Object.entries({ countries, regions, counties }))
  write(
    `${file}.tsv`,
    [...places.values()]
      .filter(({ code }) => used.has(code))
      .sort(byCode)
      .map((place) => {
        const english = place.names.find((one) => one.language === "en" && one.preferred && !one.short);
        const name = clean(file === "countries" ? place.name : (english?.name ?? place.name));
        return [
          place.code,
          name,
          others({ names: [{ name: place.name }, ...place.names], short: place.short }, name).join("|"),
        ];
      }),
  );

// Where the postcodes that start the same way are: the middle, how far from it
// most of them reach, and how long the country's postcodes are.
const starts = new Map();
const lengths = {};
for await (const row of rows("allCountries.zip", "zip/allCountries.zip")) {
  const [country, code] = row;
  const [lat, lon] = [+row[9], +row[10]];
  if (!row[9] || !row[10]) continue;
  // Of British ones, GeoNames gives only the first half, which is an area by itself.
  const bare = code.replace(/[^A-Za-z0-9]/g, "").toUpperCase();
  lengths[country] ??= {};
  lengths[country][bare.length] = (lengths[country][bare.length] ?? 0) + 1;
  const key = `${country}\t${country === "GB" ? bare : bare.slice(0, 3)}`;
  if (!starts.has(key)) starts.set(key, []);
  starts.get(key).push([lat, lon]);
}
const middle = (numbers) => numbers.sort((a, b) => a - b)[numbers.length >> 1];
write(
  "postcodes.tsv",
  [...starts]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, places]) => {
      const lat = middle(places.map(([lat]) => lat));
      const lon = middle(places.map(([, lon]) => lon));
      const away = places
        .map((place) => 111 * Math.hypot(place[0] - lat, (place[1] - lon) * Math.cos((lat * Math.PI) / 180)))
        .sort((a, b) => a - b);
      const [[length]] = Object.entries(lengths[key.slice(0, 2)]).sort(([, a], [, b]) => b - a);
      return [key, lat.toFixed(2), lon.toFixed(2), Math.ceil(away[Math.floor(away.length * 0.9)]), length];
    }),
);
console.log(`${list.size} towns, ${starts.size} starts of postcodes`);
