<!--
  A Postcard to look at from both sides. Touching or clicking it turns it over,
  and so must a button beside it, for the keyboard and screen readers.
-->
<script lang="ts">
  import { frontOf, type ShownPostcard } from "../postcards.ts";
  import Greetings from "./Greetings.svelte";
  import PostcardBack from "./PostcardBack.svelte";

  let { card, turned = $bindable() }: { card: ShownPostcard; turned: boolean } = $props();

  /** Whoever marks some words to copy them doesn't mean to turn it. */
  const turn = () => {
    if (getSelection()?.isCollapsed ?? true) turned = !turned;
  };
</script>

<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (the button does the same) -->
<div class={["postcard", { turned }]} onclick={turn}>
  <div class="front">
    <Greetings {...frontOf(card, "large")} />
    {#if card.shows.length}<p class="spoken">The photos show: {card.shows.join("; ")}</p>{/if}
  </div>
  <div class="back"><PostcardBack {card} /></div>
</div>

<style>
  /* Both sides are in one place, back to back. */
  .postcard {
    display: grid;
    align-items: center;
    cursor: pointer;
    perspective: 90rem;
  }

  .front,
  .back {
    grid-area: 1 / 1;
    min-width: 0;
    backface-visibility: hidden;
    transition:
      transform 0.55s ease-in-out,
      visibility 0s;
  }

  .front {
    transform: rotate(-1deg);
  }

  /* On a phone held sideways, the front would be out of sight in the middle of a long back. */
  @media (max-height: 30rem) {
    .postcard {
      align-items: start;
    }
  }

  /* The side that is away is there for nobody, not for screen readers either. */
  .turned .front {
    visibility: hidden;
    transform: rotateY(180deg) rotate(-1deg);
    transition-delay: 0s, 0.55s;
  }

  .back {
    visibility: hidden;
    transform: rotateY(-180deg) rotate(1deg);
    transition-delay: 0s, 0.55s;
  }

  .turned .back {
    visibility: visible;
    transform: rotate(1deg);
    transition-delay: 0s;
  }
</style>
