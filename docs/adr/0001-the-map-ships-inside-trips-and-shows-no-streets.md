# The map ships inside Trips and shows no streets

Trips draws its map from public domain Natural Earth data included in the App, and finds towns in a list that is also included, so it never contacts a map or place search service. Where a household travels stays on its own Hub, and the download stays small. The cost is that the map stops at main roads and towns: for streets, a User opens the address in their own map app, which learns that one address only when they tap it.

## Considered Options

- **Load map tiles from a public service.** Rejected: every browser would send the service its internet address and every area it looks at.
- **Have Trips download a street map for each trip.** Rejected: the Hub would depend on an outside server, which would learn roughly where the household is going.
- **Let a User upload a street map file.** Rejected: it is hundreds of megabytes for a small country, and someone has to find and download it.
- **Host the world's street map and place search on the Hub.** Rejected: together they take over 200 GB and more memory than a household machine has.
