<!--
  An address that opens in the reader's own map app. That app learns only this
  one address, and only once someone follows the link.
-->
<script module lang="ts">
  /** Apple Maps on Apple devices, whichever app opens addresses on Android, and OpenStreetMap elsewhere. */
  function map(address: string): string {
    const query = encodeURIComponent(address.replace(/\s*\n\s*/g, ", "));
    if (/iPhone|iPad|iPod|Macintosh/.test(navigator.userAgent)) return `https://maps.apple.com/?q=${query}`;
    if (/Android/.test(navigator.userAgent)) return `geo:0,0?q=${query}`;
    return `https://www.openstreetmap.org/search?query=${query}`;
  }
</script>

<script lang="ts">
  import Icon from "./Icon.svelte";

  /** With `wide`, a square at the end of the row says that it can be tapped, for a street and not a desk. */
  let { address, wide = false }: { address: string; wide?: boolean } = $props();

  const href = $derived(map(address));
  // Android asks which app to use, which a new tab would only be in the way of.
  const target = $derived(href.startsWith("geo:") ? undefined : "_blank");
</script>

<a class={{ wide }} {href} {target} rel="noreferrer" referrerpolicy="no-referrer">
  <span>{address}</span><span class="spoken">, open in a map</span>
  <span class="out"><Icon name="out" /></span>
</a>

<style>
  a {
    /* Its words are also read out, so they stand still. */
    position: relative;
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    max-width: 100%;
    /* Room for a finger. */
    min-height: 2.75rem;
  }

  span {
    min-width: 0;
    white-space: pre-line;
  }

  .out {
    display: grid;
    flex: none;
    place-items: center;
  }

  .wide {
    display: flex;
    justify-content: space-between;
    gap: 1rem;
    color: var(--quiet);
    text-decoration: none;
  }

  .wide .out {
    width: 2.75rem;
    height: 2.75rem;
    border-radius: var(--round);
    background: var(--soft);
    color: var(--deep);
  }

  a :global(svg) {
    width: 1.1em;
    height: 1.1em;
  }
</style>
