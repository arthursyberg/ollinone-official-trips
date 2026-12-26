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

  let { address }: { address: string } = $props();

  const href = $derived(map(address));
  // Android asks which app to use, which a new tab would only be in the way of.
  const target = $derived(href.startsWith("geo:") ? undefined : "_blank");
</script>

<a {href} {target} rel="noreferrer" referrerpolicy="no-referrer">
  <span>{address}</span><span class="spoken">, open in a map</span>
  <Icon name="out" />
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

  a :global(svg) {
    width: 1.1em;
    height: 1.1em;
  }
</style>
