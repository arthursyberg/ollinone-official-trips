# Working on Trips

## Commands

You need Rust, Node.js 22 or later and Docker. Go is only for the App Package check and the real Hub.

| What | Command |
|---|---|
| Install | `npm ci && npx playwright install chromium` |
| Tests, quick | `npm test` builds Trips with Cargo and Vite and runs that binary. `npx playwright test sign-in` runs one file, and `-g "two tabs"` one test |
| Tests, as in CI | `npm run test:image` builds the image and runs every test against its container, in the Hub's sandbox |
| Formats, types and lints | `npm run format`, then `npm run check`, `cargo fmt --all --check` and `cargo clippy --features test-clock -- -D warnings` |
| App Package check | `scripts/check-package.sh` |
| Tests on a real Hub | `scripts/seam2.sh` clones OllinOne and installs Trips on it. `-run TestName` runs one |

Both kinds of test run reach Trips the same way, over HTTP, with a real PostgreSQL that they start in Docker. Behind a proxy, pass what `docker build` needs in `DOCKER_BUILD_OPTIONS`.

## Layout

- `src/`: the server. `app.rs` says which routes need a session, `guard.rs` enforces it, and `routes/` has one module for each group of routes.
- `fonts/`: the fonts of the itinerary PDF. The pages have theirs from npm.
- `towns/`: the list of Towns and how one is found, as a crate of its own, so that its slow build runs again only when it changes.
- `map/`: the map of the world, as one file that the server hands out in tiles.
- `migrations/`: the database, in SQL. They run at start, before the first answer.
- `web/`: the pages. `App.svelte` lists them, `parts/` holds what they share, and `test/` has pages that only a test build includes.
- `test/`: the tests. `test/harness/` starts Trips and plays the Hub, and `test/seam2/` runs it on a real one.
- `apps/trips/`: the App Package.

## Adding things

**A route.** Write it in a module in `src/routes/`, and merge its `routes()` into `signed_in` in `src/app.rs`. Take `SignedIn(user)` to know who asks. `?` turns any failure into a 500 that tells the browser nothing; return an `Error` for a refusal. Take what the page sends as `Body<T>` from `src/input.rs`. Put its path under `/api/`, or a browser without a session gets a redirect and not a 401. Then add its line to `test/permissions.spec.ts`, which fails until you do.

**A route about a Trip.** Its address starts with `/api/trips/{trip}`, and its first argument is `ToSee(trip)`, `ToSeePrivate(trip)` (all but a Viewer who isn't a Traveler), `ToChange(trip)` (Owner and Editors) or `ToShare(trip)` (Owner only) from `src/access.rs`. That is the one place that knows what a User may do with a Trip: whoever may not see it gets the 404 of a Trip that doesn't exist, and whoever may only see it a 403, whatever else is wrong with the request. To a deleted Trip nobody has a role, so it needs no thought elsewhere. What only an author may do with what they added, such as a Journal entry or a Postcard, asks `may_rewrite` or `may_remove` there, once the row is held. A query about several Trips or Users joins the view `trip_people`, which has a row for everyone who can see a Trip. After anything that takes access away, end their being a Traveler too, as `src/routes/people.rs` does.

**Its line in the permission tests.** `"PUT /api/trips/{trip}/start": toChange(204, { startsOn: "2026-09-12" })` says who the route is for, the status they get and what they send. If it names something in what it sends, or doesn't send JSON, write that as `(ids) => ({ data: { day: ids["{day}"] } })`. There are `signedIn`, `toSee`, `toSeePrivate`, `toChange`, `toShare` and `toBringBack`, and `{ ...toSee(200), Viewer: 403 }` makes an exception. What else the address names, such as `{day}` or `{stop}`, gets a real one in `prepare`.

**A change that other pages show.** There is nothing to do for a route that changes something and has `{trip}` in its address: once it succeeds, every open page of that Trip is told and loads the Trip again. What changes Trips in another way, such as the hourly job in `src/erasing.rs`, calls `app.live.anything_changed()` after it has saved. If a tab loads more than the Trip itself, wrap that in `latest()` and do it again when `open.loaded` changes, as `People.svelte` does. A route that only asks, though it is a `POST`, answers with `Extension(OnlyAsked)` as well, and nobody is told. An event never says what changed.

**Something that can be added.** An answer can get lost, and whoever tries again must not have it twice. So a route that adds something takes `once: Once` from `src/once.rs`, a key that the page makes up, and asks `once.added(&mut changes, Some(trip), id)` in the transaction that holds the Trip, before anything may refuse. If that gives an id, the User sent the key to that address before: answer with it as `Added`, and change nothing. A key says nothing about anyone else's, and is kept for 30 days. The server alone makes ids. In a form, a `Draft` from `web/src/once.svelte.ts` holds the key and knows whether to add or change; for anything else, such as a file, use a `Once`. Add the route to `test/once.spec.ts`.

**A text that more than one page may change.** Nobody's words may be overwritten, so a save says what the text was:

1. On the server, take it as `note: Option<Rewrite>` and store what `new.over(&note, |text| input::text(text, LONGEST_NOTE))?` gives, where `&note` is what is stored now, in a row or Trip that this transaction holds. It refuses with `text_changed` if the two don't fit.
2. In the form, keep the texts in `new Texts(was, latest)` from `web/src/texts.svelte.ts`, bind the fields to `texts.now.note`, and save in `texts.save((rewrites) => open.write("PATCH", path, rewrites))`. If it gives `false`, the form stays open.
3. Show `<BothVersions {texts} labels={{ note: "Note" }} />` in place of the fields while there are `texts.clashes`.

**A form with something typed in it.** Say so with `<Dialog typed={texts.typed}>`. The page then keeps the form when the session ends, the role changes or the Trip goes. Save with `open.write`, which throws whatever the reason, and show `<NotSaved {saving} {open} />` from `web/src/pages/trip/`. Keep the form in the page with `{#if writing && (planner.allowed || typed.any)}`, as `Plan.svelte` does. If someone else can delete what the form is about, say so in it and offer to add what is typed as a new one. `StopForm.svelte` has all of this.

**What only some may see.** Confirmation numbers, files and whom a Booking is for are only in its `private`, which is `null` for a Viewer who isn't a Traveler. `Part::may_see_private` in `src/access.rs` says who gets it. Whatever else shows them, such as the PDF, asks the same.

**What happens on a Day.** `Plan::read` in `src/plan.rs` gives every Day with all that is on it, in order: Stops, and the `Moment`s of Bookings, which are their start, their end and the nights of a stay, each with its time and Town. Read it in `plan::at_one_moment`, and don't put the parts together again elsewhere. `Item::town`, and `doneOn(day)` in a page, leave out the Stops that were skipped. What a Booking and its ends are called is in `src/bookings.rs` for the PDF and in `web/src/booking.ts` for the pages, and a test holds them together.

**The Route.** `Route::through(&plan)` in `src/route.rs` gives the Towns of a Trip in the order it first comes to them, each with the numbers of its Days, and the legs between them. It is in the Trip's answer as `route`. Whatever goes from Town to Town uses it: the first of `days` is the first Day there, and their number how many. It leaves out skipped Stops, Ideas, and Bookings that aren't on a Day.

**A map.** `<RouteMap {route} label="..." />` fills the box it stands in, which needs a height. With `still` it is a picture without buttons, for where it is small. Whatever it shows has to be in words beside it. In `web/src/map/`, `tiles.ts` loads the map, `draw.ts` draws it, `markers.ts` finds room for the names, and `view.ts` has the arithmetic, also for going around the world.

**Something on a Day.** Everything on a Day is in one order, which only `src/order.rs` sets: it moves one thing at a time, and keeps what has a time in order of time. Bookings are on real dates, so call `order::follow_dates` after anything that changes the date of a Day; it puts them on the right ones. In `web/src/pages/trip/`, `planner.svelte.ts` moves things for the page, and `Rows.svelte` draws the order of a Day and of the Ideas.

**A table.** Add `migrations/000N_what.sql`, and never change one that has been released. What belongs to a Trip references `trips`, or something else in it, with `ON DELETE CASCADE`, so that it goes with the Trip. What a User alone owns references `users` the same way, so that User Deletion erases it; what stays without them, such as a Journal entry, has `ON DELETE SET NULL`. Add one to `fullTrip` in `test/harness/index.ts`, and the tests of deleting a Trip and of User Deletion cover it. Raise `dataVersion` in `apps/trips/ollinone.yaml` when a migration changes the shape of data that a release has written.

**A file.** `src/files.rs` keeps the files of a Trip in one folder, each named by the id that its row has. `receive` streams what a request carries to there, and refuses what is too large or isn't a PDF, JPEG, PNG or WebP by its contents. For what the server makes itself, make a `New::for_trip` and `write` it. Either gives a `New`: hold it until the row is committed, and call `keep()` right before, or the file is erased again. A Trip's files go with the Trip, and a file without a row is erased at start and each hour, so **add your table to the query in `sweep_folder`**. Hand a file out with `serve`, once the route has asked who may have it, and `erase` it after its row is deleted. What a User uploaded may be hostile: unless the server made it anew, as it does with photos, send the headers of `src/routes/booking_files.rs` with it. `receive` also takes out of an image who took it, when and where, in `src/bare.rs`, which copies only what a picture needs to be shown. The page sends a file with `open.send(path, file, key)`. Upload one in `fullTrip` too.

**An entry in the Journal.** `src/routes/journal.rs` has all that is the same for notes and photos. An entry is always on a Day, and may be about a Stop there: the database moves it along with the Stop, and leaves it on the Day when the Stop is deleted. In a page, `web/src/journal.ts` says whom an entry is credited to, what a photo is called for who can't see it, and its address. Which Town a photo was taken in, and with that whose Postcard it is for, only `Plan::taken_in` works out; pages get it as `takenIn`. Whoever added an entry changes it; the Owner may also move or remove it. `web/src/pages/trip/Entries.svelte` shows the entries, for the Journal's tab and for the Keepsake.

**The photos in the letters of a name.** `src/letters.rs` says which ones: those that someone chose, or else some from the whole Journal. Pages get them as the Trip's `letters`, and `inLettersOf(trip)` in `web/src/journal.ts` has their addresses for `photos` of a `<Page>` or `<Greetings>`. A chosen one is a mark on its entry, so it is gone when the entry is, and leaves no hole.

**A Postcard.** `src/postcards.rs` says which ones a Trip has. An untouched one is never stored: it is made up each time for a Town of the Route from the first Day there, or at once on a Trip without dates, with the photos that the Journal has of it, and only while nobody has one from that Town. The first change is a `POST` that makes it the author's, and every later one a `PATCH`. The table keeps the Town and not the Day, so a card stays when its Town leaves the Trip, and only what is stamped on it changes. In a page, `web/src/postcards.ts` has the front of a card for `<Greetings>` and whom it is from, `<Postcard>` turns one over, and `TripPostcards.svelte` shows a Trip's, for their tab and for the Keepsake. Nanum Pen Script has only plain letters, so `PostcardBack.svelte` writes a card with any others in Playpen Sans.

**A photo.** `src/photo.rs` decodes what was uploaded and writes the pixels to new files, so that nothing else in it is kept, and never puts the upload itself in file storage. It takes one at a time, however many arrive. The browser shrinks photos in `web/src/shrink.ts`, reads when and where they were taken in `taken.ts`, and `adding.svelte.ts` sends them. Only the Town that `POST /towns/nearest` answers goes on from there, never the location. `test/photos` has photos with everything in them that must not be kept.

**Something with an address or a Town.** Store `address text` and `town integer`, as `stops` does, and use `Town` and `address()` from `src/town.rs`. In a form, `<AddressAndTown>` asks for both, or without an `address` for the Town only. Bind its `picked` too, and send the Town only if someone picked one. On the server `town::of_new` and `town::Change` say which Town that gives, and `town_picked` beside it keeps a picked one when the address changes later, as `src/routes/stops.rs` does. `<AddressLink>` opens an address in a map. Add what you store to `town::of`, whose Towns make a guess prefer what is near them. `towns::nearest(lat, lon)` gives the Town of a place.

**The itinerary PDF.** `src/itinerary.rs` says what is in it, from the `Plan` that the User may see, and `src/itinerary.typ` how that looks. `src/printer.rs` runs Typst, one PDF at a time, which has no way to other files or addresses. What someone typed reaches the template as data only: never build Typst code from it, and never give it to `eval`. Its fonts are in `fonts/`, apart from those of the pages. In a test, `readPdf` from `test/harness/pdf.ts` gives the lines on each page, and fails if something is outside of it. Text in Arabic and Thai can't be read back, so look at such pages: `pdftoppm -png itinerary.pdf page`.

**The time.** Ask `app.clock.now()`, and bind it in queries: never `now()` in SQL, or tests can't move it.

**Which Day is today.** `src/today.rs` is the one place that works out whether a Trip is still to come, happening or over, and on which Day it is. It follows the clocks in its Towns: a Day lasts until midnight in the last Town on it, a Day without one is where the Day before was, and on a day with a flight or train the clocks change when that arrives. Only a Trip with no Town so far goes by the browser, whose time zone `api()` sends as `time-zone`. The Trip's `today` has every moment at which the answer changes, and in a page `at(trip)` from `web/src/today.ts` gives the one for now: `{ phase, day, town }`. It changes by itself while the page is open, so whatever is being typed has to survive that. Never compare a Day's date with the browser's.

**A page.** Write it in `web/src/pages/`, in a `<Page title="...">` from `web/src/parts/`, and add it to `pages` in `web/src/App.svelte`. A pattern such as `/trips/:trip` passes `params.trip`. No page shows before its fonts are here, for at most 3 seconds, so that nothing moves under someone's finger later: see `web/src/lettering.svelte.ts`. Ask the server through `api()` in `web/src/api.ts`. The content security policy in `src/guard.rs` allows no `style="..."` in markup; use classes, or `style:name={value}`.

**A tab of a Trip.** Write it as a file in `web/src/pages/trip/`, and add it to `tabs.ts` there, which also says which tab a Trip opens on before, during and after. It gets the `trip` and `open`, whose `change("POST", "/days", {...})` changes something under the Trip's address and shows the Trip as it is then. Show what changes something only `{#if mayChange(trip)}`, so that a Viewer sees nothing they can't use. Make each change in an `Attempt` from `web/src/attempt.svelte.ts`, which remembers it so that a `<Problem>` can try again. Hand its `busy` to the `<Dialog>`, or to a `<Busy>`, which says "One moment…" if it takes long. No request waits longer than 20 seconds, except for a file while it still moves.

**How a page looks.** Every screen is made of the same parts, and `web/src/test/Parts.svelte` shows how to use all of them:

| For | Use |
|---|---|
| The bar on top, a Trip's name, buttons and tabs, in its Look | `<Page title look name photos actions tabs>` |
| A name in giant letters | `<Lettering>` in a heading, as large as its `font-size` |
| The same with the Town as its name and the tabs at the bottom of a phone, as on Today | `<Page above low tabsOf>` |
| The name as large as the page is wide, over a dark page, as on the Keepsake | `<Page above grand>` |
| Some photos out of many, in an order | `<ChoosePhotos>` |
| A Trip or Postcard as a card | `<Greetings>` in `<ul class="greetings">` |
| One of the 10 backgrounds | `<Background>`, as the first thing in a box with `position: relative` |
| Postcards beside each other, and one to turn over | `<PostcardList>`, `<PostcardViewer>` |
| Forms | `<Field>`, `<Choices>`, `<label class="check">` |
| Something over the page | `<Dialog>`, `<Menu>`, `<PhotoViewer>` |
| The question before something is deleted or removed | `<Confirm>` |
| Nothing there yet, something under way, or something wrong | `<Loading>`, `<Empty>`, `<Busy>`, `<Problem>` |
| Buttons, panels, cards, rows and the rest | the classes in `web/src/app.css` |

Take colors only from the variables in `web/src/looks.css`, so that a page works in all 8 color sets. A few there are the same in every set, such as `--paper` and `--warning`. `data-colors="plum"` on an element makes everything in it wear that set. On top of a background goes only lettering, or something with a color of its own behind it.

**A test.** Import `test` and `expect` from `test/harness/index.ts`, whose fixtures give each test a Trips of its own:

```ts
test("what a User sees", async ({ signIn, open, clock, hub }) => {
  const ana = await signIn("ana");
  await ana.api.post("/api/something", { data: { name: "Maine" } });
  await clock.pass(15);
  const page = await open(ana, "/trips/1");
  await fitsEveryScreen(page);
});
```

An open page asks for the Trip again whenever something changes, also after its own change, and its stream of events is a request too. So a test that loses or holds back a `GET` names its exact address. `listen` in `test/harness/events.ts` hears what a page hears.

`open` fails the test if the page asks any other address for anything. `lose(page, "POST")` loses the page's next request of that kind, to test what it says then. `test/harness/pictures.ts` tells which colors and fonts a part of a page is really drawn with. Every new page gets a `fitsEveryScreen` test, and its main task one with touch alone and one with the keyboard alone, as in `test/screens.spec.ts`.

`test/whole.spec.ts` opens every page and dialog, full of long names, with a Viewer's and an empty one beside it, at every size, zoomed to 200% and in every color set. **Add a new page or dialog to `sights` in `test/harness/world.ts`**, with what opens it. Then also look at it yourself on a small phone: a test doesn't see that something is ugly.

## The list of Towns

`towns/data/` holds about 321,000 Towns and 31,000 starts of postcodes, made from GeoNames by `scripts/update-towns.mjs`. Builds and tests use only these files. To update them, run the script (it downloads about 670 MB) and commit what it writes. A Town that was once in the list stays in it, because the database keeps only its id. `towns/build.rs` packs them into the binary, where they are searched in place, so only the parts in use take memory.

`test/addresses.tsv` holds addresses and their Towns, each with the page it was found on; a new one needs its source too. `test/addresses-unverified.tsv` holds older ones that nobody looked up, only to notice when the matching gets worse. For both, a test fails if fewer are found than before. Raise its number when the matching gets better, and never lower it. Change the matching in `towns/src/address.rs` for a kind of address, never for one in the table, and try it on addresses that were never tried before.

## The map of the world

`map/world.bin` (5.5 MB) is made from [Natural Earth](https://www.naturalearthdata.com) by `scripts/update-map.mjs`, which says how the file is laid out and what is on the map from which zoom. Builds and tests use only this file. To change the map, run the script (it downloads about 170 MB) and commit what it writes: the file and its version, which is in the address of every tile, so that browsers may keep them.

Trips doesn't decide whose a border is. Every line that Natural Earth doesn't call a plain international boundary is dashed, for everyone alike, and no country is named or colored.

## Releasing

Publish a GitHub release with the tag `vX.Y.Z`, the `version` in `apps/trips/ollinone.yaml`. The release workflow builds the image, pushes it to `ghcr.io`, and attaches the App Package with the image's digest filled in.

After the first release, make the `ollinone-trips` package public in its settings on GitHub, or no Hub can download it.
