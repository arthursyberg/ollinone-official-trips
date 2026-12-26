# The list of Towns

Made by `scripts/update-towns.mjs` from [GeoNames](https://www.geonames.org), which is licensed under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). Changed: only populated places that people may travel to, with the names in English and in the languages of their country, and postcodes shortened to the area they share.

Don't edit these files. To update them, run the script and commit what it writes.

| File | Columns |
|---|---|
| `towns.tsv` | id, name in English, name there, country, region, county, latitude, longitude, people, `part` if only a part of a town, time zone, other names |
| `countries.tsv`, `regions.tsv`, `counties.tsv` | code, name, other names |
| `postcodes.tsv` | country, how the postcodes start, latitude, longitude, how far they reach in kilometers, their length |
