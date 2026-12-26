<!--
  One Postcard as large as fits, to turn over, and the others one step away
  with the buttons or the arrow keys. Escape and the cross close it.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { fromWhom, type ShownPostcard } from "../postcards.ts";
  import { daysInWords } from "../words.ts";
  import Icon from "./Icon.svelte";
  import Postcard from "./Postcard.svelte";

  interface Props {
    cards: ShownPostcard[];
    /** The `key` of the card that is open, or `undefined` for none. */
    shown: string | undefined;
    /** What can be done with the open one. */
    actions: Snippet<[ShownPostcard]>;
  }
  let { cards, shown = $bindable(), actions }: Props = $props();

  let turned = $state(false);
  let dialog = $state<HTMLDialogElement>();

  /** Not state, as it only matters once the card is gone. */
  let last: ShownPostcard | undefined;
  /** If someone removes it or writes on it meanwhile, its Town still has a card. */
  const card = $derived.by(() => {
    if (!shown) return undefined;
    const same = ({ trip, town }: ShownPostcard) => trip.id === last?.trip.id && town.id === last.town.id;
    return cards.find(({ key }) => key === shown) ?? cards.find(same);
  });
  $effect(() => {
    if (card) last = card;
    if (shown && card?.key !== shown) shown = card?.key;
  });
  const index = $derived(card ? cards.indexOf(card) : -1);
  const isOpen = $derived(!!card);

  $effect(() => {
    if (!isOpen || !dialog) return;
    dialog.showModal();
    turned = false;
    // The keyboard goes on from the card that was looked at last.
    return () => document.getElementById(`postcard-${last?.key}`)?.focus();
  });

  /** Also for `cancel`, as `close` comes only after someone may have opened a card again. */
  const close = () => (shown = undefined);
  function step(by: -1 | 1) {
    const next = cards[index + by];
    if (next) [shown, turned] = [next.key, false];
  }
</script>

{#if card}
  <!-- svelte-ignore a11y_no_noninteractive_element_interactions (the buttons do the same) -->
  <dialog
    bind:this={dialog}
    aria-label="Postcard from {card.town.name}"
    data-colors={card.trip.look.colors}
    oncancel={close}
    onclose={close}
    onkeydown={({ key }) => {
      if (key === "ArrowRight") step(1);
      if (key === "ArrowLeft") step(-1);
    }}
  >
    <button class="bare close" aria-label="Close" onclick={close}><Icon name="close" /></button>
    <div class="viewed">
      {#key card.key}<Postcard {card} bind:turned />{/key}
    </div>
    <div class="buttons">
      <button onclick={() => (turned = !turned)}>{turned ? "See the front" : "Turn it over"}</button>
      {@render actions(card)}
    </div>
    <div class="steps">
      <button class="bare" aria-label="Previous postcard" aria-disabled={index === 0} onclick={() => step(-1)}>
        <Icon name="left" />
      </button>
      <p>
        <strong>{card.town.name}</strong>{[fromWhom(card), daysInWords(card.days).toLowerCase()]
          .filter(Boolean)
          .map((words) => `, ${words}`)
          .join("")}
      </p>
      <button
        class="bare"
        aria-label="Next postcard"
        aria-disabled={index === cards.length - 1}
        onclick={() => step(1)}
      >
        <Icon name="right" />
      </button>
    </div>
  </dialog>
{/if}

<style>
  dialog {
    width: 100vw;
    max-width: none;
    height: 100dvh;
    max-height: none;
    padding: 3.5rem 1rem 1rem;
    border: 0;
    background: var(--ground);
    color: var(--on-ground);
    overflow-x: hidden;
  }

  dialog:open {
    display: grid;
    grid-template-rows: auto auto auto;
    gap: 1.25rem;
    align-content: safe center;
    justify-items: center;
  }

  /* As large as the screen, but never so small that its back can't be read. */
  .viewed {
    width: min(100%, 48rem, max(24rem, (100dvh - 15rem) * 1.45));
    padding: 0.5rem;
  }

  .buttons {
    justify-content: center;
  }

  .steps {
    display: flex;
    align-items: center;
    gap: 0.5rem;
    max-width: 100%;
  }

  .steps button {
    flex: none;
    font-size: 1.3rem;
  }

  [aria-disabled="true"] {
    opacity: 0.4;
    cursor: default;
  }

  p {
    min-width: 0;
    margin: 0;
    overflow-wrap: anywhere;
    text-align: center;
  }

  .close {
    position: fixed;
    z-index: 1;
    top: 0.75rem;
    right: 0.75rem;
    padding: 0.5rem;
    background: var(--ground);
  }
</style>
