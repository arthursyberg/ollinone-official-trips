# Trips

Trips is an App for the OllinOne Hub: a household plans a trip together, then keeps it as a lasting memory. The spec is [issue 1](https://github.com/arthursyberg/ollinone-official-trips/issues/1), and the tickets are its sub-issues.

**No building starts until the maintainer says so.**

## Room to change

The spec, tickets and designs are a starting point, not a contract. If you are a subagent, this applies to you too. If you start subagents, pass it on to them.

**Decide yourself, without asking,** when it makes Trips simpler, faster, clearer or more reliable:

- how the inside works: modules, tables, routes, libraries and how tests are laid out
- the smaller parts of a design: spacing, sizes, wording, where a control sits, and any state that isn't drawn
- how tickets are split, joined or ordered
- a detail in the spec that turns out to be wrong, contradicts another, or is worse than something you found, as long as the user stories still hold

**Ask the maintainer first** before changing:

- who can see or do what
- anything that would leave the Hub, or any outside service
- what is kept, erased or can be brought back
- which features exist: adding, dropping or replacing a user story
- the stack or the map, which ADRs 0001 and 0002 settle
- the Greetings look as a whole, or the rule that nothing is drawn for a particular place
- the App Package guide's rules, including that every feature works from 320 to 3840 pixels wide, with touch alone and with mouse and keyboard

When you change something, say what and why in the pull request under "Changed from the spec", and update the spec, ticket or glossary so they stay true. Record an ADR if it would be hard to undo. If you are unsure which list something is on, ask.

## Every ticket

- Tests reach Trips only through its address, as the spec's "Testing Decisions" says.
- A new route joins the permission tests. Anything new stored about a User or Trip joins the tests for User Deletion and for deleting a Trip.
- New screens keep the screen rule from the start.
- No page asks any other address for anything.

## Where things are

- Commands, layout, and how to add a route, table, page or test: `docs/development.md`
- Words: `GLOSSARY.md`. Use its terms, and avoid the ones it says to avoid.
- Decisions: `docs/adr/`
- Designs: `docs/design/`
- App rules: [the App Package guide](https://github.com/arthursyberg/OllinOne/blob/main/docs/app-package.md)
- Issues live in GitHub Issues. Labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human` and `wontfix`.
