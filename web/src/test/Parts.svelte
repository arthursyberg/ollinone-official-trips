<!--
  Every part on one page, in the name, photos and Look its address asks for:
  /parts?name=Maine&photos=/photos/a.jpg,/photos/b.jpg&colors=plum&background=rays
-->
<script lang="ts">
  import { backgrounds, colorSets, type Look } from "../look.ts";
  import Background from "../parts/Background.svelte";
  import ChoosePhotos from "../parts/ChoosePhotos.svelte";
  import Choices from "../parts/Choices.svelte";
  import Dialog from "../parts/Dialog.svelte";
  import Empty from "../parts/Empty.svelte";
  import Field from "../parts/Field.svelte";
  import Greetings from "../parts/Greetings.svelte";
  import Icon from "../parts/Icon.svelte";
  import Loading from "../parts/Loading.svelte";
  import Menu from "../parts/Menu.svelte";
  import Page from "../parts/Page.svelte";
  import Problem from "../parts/Problem.svelte";
  import { at } from "../router.svelte.ts";

  const asked = new URLSearchParams(at.query);
  const name = asked.get("name") ?? "Maine";
  const photos = asked.get("photos")?.split(",").filter(Boolean) ?? [];
  const look = $state({
    colors: asked.get("colors") ?? "coral",
    background: asked.get("background") ?? "sun",
  } as Look);

  const tabs = ["Plan", "Bookings", "Map", "Journal", "Postcards"].map((label, i) => ({
    href: i ? `/parts/${label.toLowerCase()}` : "/parts",
    label,
  }));
  const places = [
    { href: "/", label: "Trips" },
    { href: "/postcards", label: "Postcards" },
  ];

  let choosing = $state(false);
  let kind = $state<"flight" | "train" | "stay" | "car" | "restaurant" | "ticket">("stay");
  let stay = $state({ name: "Harbor inn", town: "", note: "", role: "viewer" });
  let last = $state("nothing yet");
  let chosen = $state<string[]>([]);
</script>

<Page title="Parts" {look} {name} {photos} {tabs} {places}>
  {#snippet actions()}
    <button onclick={() => (last = "Share")}>Share</button>
    <button onclick={() => (last = "Get the PDF")}>Get the PDF</button>
    <button onclick={() => (choosing = true)}>Change the look</button>
  {/snippet}

  <div class="columns">
    <section>
      <h2>Day 3</h2>
      <ul class="rows">
        <li class="stop">
          <strong class="time">09:30</strong>
          <span>
            <strong>Pemaquid Point Lighthouse</strong><br />
            <a class="quiet" href="/parts">3115 Bristol Rd, Bristol, ME 04554</a>
          </span>
          <Menu label="More for Pemaquid Point Lighthouse">
            <button onclick={() => (last = "Edit")}>Edit</button>
            <button onclick={() => (last = "Mark as skipped")}>Mark as skipped</button>
          </Menu>
        </li>
        <li class="stop">
          <strong class="time">Any time</strong>
          <span>
            <strong>Look for sea glass</strong><br /><span class="quiet">Nora says the small cove is best</span>
          </span>
          <span class="buttons">
            <button class="bare" aria-label="Move up"><Icon name="up" /></button>
            <button class="bare" aria-label="Move down" disabled><Icon name="down" /></button>
          </span>
        </li>
      </ul>
      <div class="panel deep stop">
        <strong>18:00</strong>
        <span>
          <strong>Room in Bristol, check in</strong><br /><span class="quiet">1 night, for Nora and Theo</span>
        </span>
        <button class="soft">HB4419</button>
      </div>
      <div class="buttons">
        <button class="soft">Add a stop</button>
        <button class="outline">Add a day</button>
        <button class="accent">Write the postcard</button>
        <a class="button" href="/parts/looks">All looks</a>
      </div>
      <p class="last">Last pressed: <output>{last}</output></p>

      <h3>Small car, Portland</h3>
      <div class="card">
        <strong>12:15</strong>
        <p class="quiet">Pick up Sat 12 Sep</p>
        <button class="soft">552-0917</button>
      </div>
      <Problem retry={() => (last = "Try again")}>That change wasn’t saved. What you typed is still here.</Problem>
      <Loading />
      <Empty title="No ideas yet">
        <p class="quiet">Keep what you might do here, until you know which day.</p>
        <button>Add an idea</button>
      </Empty>
    </section>

    <form class="panel" onsubmit={(event) => event.preventDefault()}>
      <h2>Add a booking</h2>
      <Choices
        label="Kind"
        options={{
          flight: "Flight",
          train: "Train",
          stay: "Stay",
          car: "Car",
          restaurant: "Restaurant",
          ticket: "Ticket",
        }}
        bind:value={kind}
      />
      <Field label="Name" bind:value={stay.name} required />
      <Field label="Town" bind:value={stay.town} error="Trips doesn’t know this town." hint="Such as Huế or Đà Nẵng" />
      <Field label="Check in" type="date" value="2026-09-17" />
      <Field label="Who can see it" bind:value={stay.role}>
        <option value="viewer">Viewer</option>
        <option value="editor">Editor</option>
      </Field>
      <Field label="Note" rows={3} bind:value={stay.note} />
      <label class="check"><input type="checkbox" checked /> Going on this trip</label>
      <p class="quiet">The confirmation number and files are visible to the owner, editors and travelers only.</p>
      <button class="accent wide">Save booking</button>
    </form>
  </div>

  <h2>Every trip</h2>
  <ul class="greetings">
    <li><a href="/parts"><Greetings {look} {name} {photos} /></a></li>
    <li><Greetings {look} {name} /></li>
    <li><Greetings {look} {name} cover={photos[0] ?? "/photos/none.jpg"} /></li>
    <li><Greetings look={{ colors: "lilac", background: "arches" }} name="Fez" /></li>
    <li><Greetings look={{ colors: "clay", background: "stripes" }} name="New Zealand" /></li>
    <li>
      <Greetings look={{ colors: "rose", background: "rays" }} name="Three weeks through Bavaria and the Tyrol" />
    </li>
  </ul>

  {#if photos.length}
    <ChoosePhotos
      label="Choose one or two"
      photos={photos.map((src, i) => ({ id: src, src, alt: `Photo ${i + 1}` }))}
      most={2}
      full="That is as many as fit."
      bind:chosen
    />
  {/if}

  <p class="hand">Eleven sails came round the point at once.</p>
</Page>

<Dialog title="Change the look" bind:open={choosing} onsubmit={() => (choosing = false)}>
  <Choices label="Colors" options={colorSets} bind:value={look.colors}>
    {#snippet picture(colors)}
      <span class="swatch" data-colors={colors}></span>
    {/snippet}
  </Choices>
  <Choices label="Background" options={backgrounds} bind:value={look.background}>
    {#snippet picture(background)}<Background {background} />{/snippet}
  </Choices>
  {#snippet actions()}
    <button type="button" class="soft" onclick={() => (look.colors = "plum")}>Surprise me</button>
    <button type="submit" class="accent">Use this look</button>
  {/snippet}
</Dialog>

<style>
  .columns {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 24rem), 1fr));
    gap: 2.5rem;
    align-items: start;
    margin-bottom: 2.5rem;
  }

  section {
    min-width: 0;
  }

  .stop {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1rem;
  }

  .stop > span:nth-child(2) {
    flex: 1 1 11rem;
  }

  .time {
    width: 4rem;
    color: var(--accent);
  }

  section > .panel,
  section > .card {
    margin: 0.75rem 0;
  }

  .last {
    margin-top: 1rem;
  }

  .swatch {
    position: absolute;
    inset: 0;
    background: linear-gradient(90deg, var(--ground) 50%, var(--second) 50% 75%, var(--shape) 75%);
  }

  .hand {
    margin-top: 2rem;
    font: 2rem var(--hand);
  }
</style>
