# Fonts, towns and map data live in this repository

The fonts for the itinerary PDF, the list of Towns and the map data are files in this repository, made or fetched by hand with a script when they need an update. Building Trips then needs no other site than the package registries, the same commit always gives the same App, and Trips can still be built if one of those sites is gone. The cost is about 80 MB that every clone carries, and that stays in the history even if the files are removed later.

## Considered Options

- **Download them while the image is built.** Rejected: GeoNames changes its files every day and keeps no old versions, so the same commit would give different Apps. Fonts and map data could be pinned to a version, but then three sites could each stop a build.
- **Git LFS.** Rejected: it has a monthly limit on downloads, and anyone who clones without it gets files that don't work.
- **Fewer scripts in the PDF.** Chinese, Japanese and Korean are 40 MB of the 45 MB of fonts. Rejected: an itinerary for Tokyo must show its addresses.
