<!-- Postcards side by side, each a button that opens it, with a caption under it. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { fromWhom, frontOf, type ShownPostcard } from "../postcards.ts";
  import Greetings from "./Greetings.svelte";

  interface Props {
    cards: ShownPostcard[];
    onopen: (card: ShownPostcard) => void;
    caption: Snippet<[ShownPostcard]>;
    /** For where there is much else on the page: more of them fit beside each other. */
    small?: boolean;
  }
  let { cards, onopen, caption, small = false }: Props = $props();
</script>

<ul class={["greetings", { small, few: cards.length < 4 }]}>
  {#each cards as card (card.key)}
    <li>
      <button id="postcard-{card.key}" onclick={() => onopen(card)}>
        <span class="spoken">Postcard from {card.town.name}{card.id ? `, ${fromWhom(card)}` : ""}</span>
        <div aria-hidden="true"><Greetings {...frontOf(card)} /></div>
      </button>
      <div class="caption">{@render caption(card)}</div>
    </li>
  {/each}
</ul>

<style>
  button {
    display: block;
    width: 100%;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: none;
  }

  .caption {
    margin-top: 1rem;
  }

  .few {
    grid-template-columns: repeat(auto-fill, minmax(min(100%, 24rem), 1fr));
  }

  .small {
    /* Four beside each other, or two on a phone. */
    grid-template-columns: repeat(auto-fill, minmax(max(7.5rem, (100% - 6rem) / 4), 1fr));
    gap: 1.5rem 1.75rem;
  }

  .small .caption {
    font-weight: 500;
    text-align: center;
  }
</style>
