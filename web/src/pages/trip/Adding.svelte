<!-- The photos being added to the Journal: where they go, how far they are, and what went wrong. -->
<script lang="ts">
  import type { AddingPhotos, Group, NewPhoto } from "../../adding.svelte.ts";
  import { dayAndMonth } from "../../dates.svelte.ts";
  import Icon from "../../parts/Icon.svelte";
  import Problem from "../../parts/Problem.svelte";
  import { stopsOn, type Trip } from "../../trip.svelte.ts";
  import { typed } from "../../typed.svelte.ts";
  import { plural } from "../../words.ts";
  import ChangeWhere from "./ChangeWhere.svelte";

  let { trip, adding }: { trip: Trip; adding: AddingPhotos } = $props();

  const all = $derived(adding.photos.filter(({ state }) => state !== "unreadable"));
  const added = $derived(all.filter(({ state }) => state === "added").length);
  const many = (photos: number) => plural(photos, "photo");
  const full = $derived(adding.failed.some(({ why }) => why === "too_many_entries"));

  /** What is being sent elsewhere than suggested. */
  let changing = $state<Group>();
  let heading = $state<HTMLElement>();

  function why({ photos, date, where, chosen, fits }: Group): string {
    const [these, they, go] = photos.length === 1 ? ["This was", "it", "goes"] : ["These were", "they", "go"];
    if (chosen) return "";
    const near = where.town ? ` near ${where.town.name}` : "";
    if (!date)
      return `${these} taken${near || " some time"}, but the date isn’t in the file. Check where ${they} ${go}:`;
    const taken = `${these} taken on ${dayAndMonth(date)}${near}`;
    if (fits) return `${taken}, so ${they} ${go} here:`;
    const odd = trip.startsOn ? "which isn’t a day of this trip" : "and this trip has no dates";
    return `${taken}, ${odd}. Check where ${they} ${go}:`;
  }

  function whereOf({ where: { day, stop, town } }: Group): string {
    const found = trip.days.find(({ id }) => id === day)!;
    const about = stopsOn(found).find(({ id }) => id === stop)?.name;
    return [`Day ${found.number}`, about, town?.name].filter(Boolean).join(", ");
  }

  function leaveOut(photo: NewPhoto) {
    adding.leaveOut(photo);
    heading?.focus();
  }
</script>

<section class="panel deep" aria-labelledby="adding">
  <h2 id="adding" tabindex="-1" bind:this={heading}>
    {all.length ? `Adding ${many(all.length)}` : "Not added"}
  </h2>
  {#if typed.signedOut}
    <Problem>
      You’re signed out of Trips. The photos are still here:
      <a href="/auth/sign-in" target="_blank">sign in in another tab</a>, then come back and add them.
    </Problem>
  {:else if full}
    <Problem>This trip’s journal is full.</Problem>
  {:else if adding.failed.length && !adding.sending}
    <Problem retry={() => adding.send()}>{many(adding.failed.length)} didn’t make it.</Problem>
  {/if}
  {#each adding.unreadable as photo (photo.id)}
    <div class="unreadable">
      <p role="alert">
        <strong>{photo.name}</strong> can’t be opened in this browser. JPEG, PNG, WebP, GIF and AVIF work. HEIC photos work
        in Safari on Apple devices, and anywhere once they are saved as JPEG.
      </p>
      <button class="bare" aria-label="Dismiss {photo.name}" onclick={() => leaveOut(photo)}>
        <Icon name="close" />
      </button>
    </div>
  {/each}
  {#each adding.groups as group (group.key)}
    <div class="group">
      <ul>
        {#each group.photos as photo (photo.id)}
          <li class={photo.state}>
            <img src={photo.preview} alt={photo.name} />
            {#if photo.state === "sending" || photo.state === "added"}
              <progress max="1" value={photo.state === "added" ? 1 : photo.done} aria-label="Sending {photo.name}"
              ></progress>
            {:else if !adding.sending}
              <button aria-label="Leave out {photo.name}" onclick={() => leaveOut(photo)}><Icon name="close" /></button>
            {/if}
            {#if photo.state === "failed"}<strong>Not added</strong>{/if}
          </li>
        {/each}
      </ul>
      {#if why(group)}<p>{why(group)}</p>{/if}
      <div class="where">
        <strong>{whereOf(group)}</strong>
        <button class="soft" disabled={adding.sending} onclick={() => (changing = group)}>
          Change<span class="spoken"> where {many(group.photos.length)} of {whereOf(group)} go</span>
        </button>
      </div>
    </div>
  {/each}
  {#if all.length}
    <p class="quiet">Trips removes the location from the photos before keeping them.</p>
    <button class="soft wide" disabled={adding.sending || adding.waiting > 0} onclick={() => adding.send()}>
      {#if adding.sending}
        Adding {added + 1 > all.length ? all.length : added + 1} of {all.length}…
      {:else if adding.waiting}
        Getting {many(adding.waiting)} ready…
      {:else}
        Add to the journal
      {/if}
    </button>
  {/if}
</section>

{#if changing}
  <ChangeWhere {trip} {adding} group={changing} onclose={() => (changing = undefined)} />
{/if}

<style>
  section {
    display: grid;
    gap: 1rem;
  }

  h2,
  p {
    margin: 0;
  }

  section > :global(.warning) {
    margin: 0;
  }

  .group {
    display: grid;
    gap: 0.75rem;
  }

  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(6rem, 1fr));
    gap: 0.6rem;
    max-height: 24rem;
    margin: 0;
    padding: 0;
    overflow-y: auto;
    list-style: none;
  }

  li {
    position: relative;
    overflow: hidden;
    border-radius: 0.3rem;
    aspect-ratio: 1;
  }

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  progress,
  li strong {
    position: absolute;
    inset: auto 0.4rem 0.4rem;
    width: calc(100% - 0.8rem);
  }

  li strong {
    padding: 0 0.4rem;
    border-radius: 0.2rem;
    background: var(--light);
    color: var(--accent);
    font-size: 0.9rem;
    text-align: center;
  }

  progress {
    height: 0.8rem;
    accent-color: var(--accent);
  }

  li button {
    position: absolute;
    top: 0;
    right: 0;
    padding: 0.5rem;
  }

  .where {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.4rem 1rem;
    padding: 0.4rem 0.4rem 0.4rem 1rem;
    border-radius: var(--round);
    background: var(--light);
    color: var(--deep);
  }

  .where strong {
    flex: 1 1 8rem;
    min-width: 0;
  }

  .unreadable {
    display: flex;
    align-items: start;
    gap: 0.5rem;
  }

  .unreadable p {
    flex: 1;
    min-width: 0;
    overflow-wrap: anywhere;
  }
</style>
