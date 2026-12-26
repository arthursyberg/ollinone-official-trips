<!-- The Postcards of one Trip, with everything that is done with them: the tab for them and the Keepsake both show this. -->
<script lang="ts">
  import PostcardList from "../../parts/PostcardList.svelte";
  import PostcardViewer from "../../parts/PostcardViewer.svelte";
  import { fromWhom, shownFrom, type Postcard } from "../../postcards.ts";
  import { mayChange } from "../../trip.svelte.ts";
  import { typed } from "../../typed.svelte.ts";
  import { daysInWords } from "../../words.ts";
  import PostcardForm from "./PostcardForm.svelte";
  import RemovePostcard from "./RemovePostcard.svelte";
  import type { TabProps } from "./tabs.ts";

  let { trip, open, small = false }: TabProps & { small?: boolean } = $props();

  const cards = $derived(shownFrom(trip, trip.postcards));
  const several = (card: Postcard) => cards.filter(({ town }) => town.id === card.town.id).length > 1;

  let shown = $state<string>();
  /** The card that is written on: an untouched one, one's own, or one more for a Town. */
  let writing = $state.raw<{ card: Postcard; another?: boolean }>();
  let removing = $state.raw<Postcard>();
</script>

<PostcardList {cards} {small} onopen={({ key }) => (shown = key)}>
  {#snippet caption(card)}
    {#if !small}<strong>{card.town.name}</strong><br />{/if}
    {card.days.length ? daysInWords(card.days) : "No longer on the route"}{several(card) ? `, ${fromWhom(card)}` : ""}
    {#if !card.photos.length && mayChange(trip) && (!card.id || card.mine)}
      <button class="bare" onclick={() => (writing = { card })}>
        Add a photo<span class="spoken"> to the postcard from {card.town.name}</span>
      </button>
    {/if}
  {/snippet}
</PostcardList>

<PostcardViewer {cards} bind:shown>
  {#snippet actions(card)}
    {#if mayChange(trip)}
      {#if !card.id}
        <button onclick={() => (writing = { card })}>Write this postcard</button>
      {:else}
        {#if card.mine}<button onclick={() => (writing = { card })}>Edit</button>{/if}
        <button onclick={() => (writing = { card, another: true })}>
          {card.mine ? "Write another" : "Write your own"}
        </button>
        {#if card.mine || trip.role === "owner"}<button onclick={() => (removing = card)}>Remove</button>{/if}
      {/if}
    {/if}
  {/snippet}
</PostcardViewer>

{#if writing && (mayChange(trip) || typed.any)}
  <PostcardForm
    {open}
    {...writing}
    onclose={(saved) => {
      writing = undefined;
      if (saved && shown) shown = saved;
    }}
  />
{/if}
{#if removing && mayChange(trip)}
  <RemovePostcard {open} card={removing} onclose={() => (removing = undefined)} />
{/if}

<style>
  .bare {
    display: inline-flex;
    margin-block: -0.5rem;
    text-decoration: underline;
    text-underline-offset: 0.2em;
  }
</style>
