<!--
  The part of a form that asks where something is: its address, and the Town
  that Trips works out from it. The Town is always shown, and can be changed or
  picked without an address. For Stops and Bookings, and without an address for
  photos.
-->
<script lang="ts">
  import { tick } from "svelte";
  import { api, Refused } from "../api.ts";
  import { whereIs, type Town } from "../town.ts";
  import Field from "./Field.svelte";
  import Problem from "./Problem.svelte";

  interface Props {
    /** The id of the Trip, whose other Towns are likelier. */
    trip: string;
    /** Leave it out to ask for the Town only. */
    address?: string;
    /** `undefined` until the server has worked it out. Then leave it out when saving, and the server does it. */
    town: Town | null | undefined;
  }
  let { trip, address = $bindable(), town = $bindable() }: Props = $props();

  /** Someone picked the Town, so an address no longer changes it. So does one that was there without an address. */
  // svelte-ignore state_referenced_locally (only how it was when the form opened counts)
  let picked = $state(!!town && !address);
  let others = $state<Town[]>([]);

  let picking = $state(false);
  let name = $state("");
  /** None while nothing is typed. */
  let found = $state<Town[]>();
  let failed = $state(false);
  const offered = $derived(found ?? others.filter((other) => other.id !== town?.id));

  let part = $state<HTMLElement>();
  let waiting: ReturnType<typeof setTimeout> | undefined;
  let asked = 0;
  $effect(() => () => clearTimeout(waiting));

  /** Asks once someone stops typing. Only the answer to the latest question counts. */
  function ask<Answer>(path: string, body: unknown, answered: (answer: Answer) => void, after = 250) {
    clearTimeout(waiting);
    const mine = ++asked;
    waiting = setTimeout(async () => {
      try {
        const answer = await api<Answer>("POST", `/api/trips/${trip}/towns/${path}`, body);
        if (mine === asked) [failed] = [false, answered(answer)];
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        if (mine === asked) failed = true;
      }
    }, after);
  }

  function guess(after?: number) {
    if (!picked) town = address?.trim() ? undefined : null;
    if (!address?.trim()) {
      others = [];
      clearTimeout(waiting);
      asked++;
      return;
    }
    type Guess = { town: Town | null; others: Town[] };
    const take = (guess: Guess) => {
      others = guess.town ? [guess.town, ...guess.others] : guess.others;
      if (!picked) town = guess.town;
    };
    ask("guess", { address }, take, after);
  }

  function search() {
    if (name.trim()) ask<Town[]>("search", { name }, (towns) => (found = towns));
    else {
      found = undefined;
      clearTimeout(waiting);
      asked++;
    }
  }

  async function change() {
    [picking, name, found] = [true, "", undefined];
    if (address?.trim() && !others.length) guess(0);
    await tick();
    part?.querySelector<HTMLInputElement>("input")?.focus();
  }

  async function pick(chosen: Town | null) {
    [town, picked, picking] = [chosen, true, false];
    await tick();
    part?.querySelector<HTMLButtonElement>(".town button")?.focus();
  }
</script>

<div class="place">
  {#if address !== undefined}
    <Field label="Address" rows={2} maxlength={300} autocomplete="off" bind:value={address} oninput={() => guess()} />
  {/if}
  <div bind:this={part}>
    <div class="town deep">
      <p role="status">
        Town:
        {#if town}
          <strong>{town.name}</strong>, {whereIs(town)}
        {:else if town === undefined}
          {failed ? "worked out when you save" : "…"}
        {:else}
          {address?.trim() && !picked ? "none found" : "none"}
        {/if}
      </p>
      {#if picking}
        <button type="button" class="soft" onclick={() => (picking = false)}>Keep it</button>
      {:else}
        <button type="button" class="soft" onclick={change}>{town ? "Change" : "Pick a town"}</button>
      {/if}
    </div>
    {#if picking}
      <div class="picking" role="group" aria-label="Pick a town">
        <Field
          label="Find a town"
          type="search"
          autocomplete="off"
          maxlength={100}
          hint="A region or country can follow, as in Portland, Maine."
          bind:value={name}
          oninput={search}
          onkeydown={(event: KeyboardEvent) => {
            // Enter would send the form around it.
            if (event.key === "Enter") event.preventDefault();
          }}
        />
        {#if failed}
          <Problem retry={() => (name.trim() ? search() : guess(0))}>The list of towns didn’t answer.</Problem>
        {/if}
        {#if offered.length}
          <ul aria-label="Towns">
            {#each offered as one (one.id)}
              <li>
                <button type="button" class="outline" onclick={() => pick(one)}>
                  <span>
                    <strong>{one.name}</strong>
                    {#if one.local}<span lang="">({one.local})</span>{/if}
                    <span class="quiet">{[one.county, whereIs(one)].filter(Boolean).join(", ")}</span>
                  </span>
                </button>
              </li>
            {/each}
          </ul>
        {:else if found}
          <p role="status">No town is called that.</p>
        {/if}
        {#if town}
          <button type="button" class="soft" onclick={() => pick(null)}>No town</button>
        {/if}
      </div>
    {/if}
  </div>
</div>

<style>
  .place {
    margin-bottom: 1.1rem;
  }

  .place > :global(.field) {
    margin-bottom: 0.5rem;
  }

  .town {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: space-between;
    gap: 0.25rem 1rem;
    min-height: 3.5rem;
    padding: 0.4rem 0.4rem 0.4rem 0.9rem;
    border-radius: var(--round);
  }

  .town p {
    flex: 1 1 10rem;
    min-width: 0;
    margin: 0;
  }

  .picking {
    margin-top: 0.75rem;
  }

  ul {
    display: grid;
    gap: 0.4rem;
    margin: 0 0 0.6rem;
    padding: 0;
    list-style: none;
  }

  li button {
    justify-content: flex-start;
    width: 100%;
    padding-inline: 0.9rem;
    font-weight: 400;
    text-align: start;
  }

  li button > span {
    min-width: 0;
  }

  .quiet {
    display: block;
  }
</style>
