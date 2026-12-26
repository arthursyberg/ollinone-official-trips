<!-- All 80 Looks, by themselves. -->
<script lang="ts">
  import { backgrounds, colorSets, type Look } from "../look.ts";
  import Background from "../parts/Background.svelte";
</script>

<svelte:head><title>Looks</title></svelte:head>

<div class="looks">
  {#each Object.entries(colorSets) as [colors, set]}
    {#each Object.entries(backgrounds) as [background, name]}
      <div data-colors={colors} role="img" aria-label="{set}, {name}">
        <Background background={background as Look["background"]} />
      </div>
    {/each}
  {/each}
</div>

<style>
  .looks {
    display: grid;
    grid-template-columns: repeat(10, 1fr);
    gap: 6px;
    width: 1400px;
    padding: 10px;
  }

  .looks div {
    position: relative;
    overflow: hidden;
    aspect-ratio: 3 / 2;
  }
</style>
