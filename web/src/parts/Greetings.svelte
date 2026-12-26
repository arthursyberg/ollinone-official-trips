<!--
  The picture side of a postcard: a Trip or Town in its Look, with its name in
  giant letters. It is as wide as where it stands, and wears its own colors.
-->
<script lang="ts">
  import type { Look } from "../look.ts";
  import Background from "./Background.svelte";
  import Lettering from "./Lettering.svelte";

  interface Props {
    look: Look;
    name: string;
    /** Addresses of the photos in the letters. */
    photos?: string[];
    /** The address of one photo that fills the card instead, with the name on top of it. */
    cover?: string;
  }
  let { look, name, photos = [], cover }: Props = $props();
  let failed = $state("");

  /** Whether the card is on the screen or about to be. A long list doesn't draw all of its letters and photos at once. */
  let near = $state(false);
  let card: HTMLElement;
  $effect(() => {
    const seen = new IntersectionObserver(([entry]) => (near ||= entry!.isIntersecting), { rootMargin: "50%" });
    seen.observe(card);
    return () => seen.disconnect();
  });
</script>

<div class="greetings-card" bind:this={card} data-colors={look.colors}>
  <div class={["art", { covered: cover }]}>
    {#if cover && cover !== failed}
      <img src={near ? cover : undefined} alt="" onerror={() => (failed = cover)} />
    {:else}
      <Background background={look.background} />
    {/if}
    <div class="name">
      {#if !near}
        <span class="spoken">{cover ? name : `Greetings from ${name}`}</span>
      {:else if cover}
        <Lettering {name} plain centered room={1} />
      {:else}
        <Lettering {name} {photos} above="Greetings from" centered room={1.5} />
      {/if}
    </div>
  </div>
</div>

<style>
  .greetings-card {
    padding: 2.5%;
    background: var(--light);
    box-shadow: var(--shadow);
    rotate: var(--tilt, 0deg);
  }

  .art {
    container-type: inline-size;
    position: relative;
    display: grid;
    align-items: center;
    overflow: hidden;
    aspect-ratio: 3 / 2;
  }

  .covered {
    align-items: end;
  }

  img {
    position: absolute;
    inset: 0;
    width: 100%;
    height: 100%;
    object-fit: cover;
  }

  .name {
    position: relative;
    width: 84%;
    margin-inline: auto;
    font-size: 28.75cqw;
  }

  .covered .name {
    margin-bottom: 6cqw;
    font-size: 18cqw;
  }
</style>
