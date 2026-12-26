<!-- Says that something takes longer than usual, for as long as it does. -->
<script lang="ts">
  let { busy }: { busy: boolean } = $props();

  /** Most things are done by then, in milliseconds, and nothing flickers. */
  const USUAL = 700;
  let long = $state(false);
  $effect(() => {
    if (!busy) return;
    const timer = setTimeout(() => (long = true), USUAL);
    return () => {
      clearTimeout(timer);
      long = false;
    };
  });
</script>

<!-- Always there, or a screen reader wouldn't say what comes into it. -->
<p aria-live="polite">{long ? "One moment…" : ""}</p>

<style>
  p {
    margin: 0;
    font-weight: 600;
  }
</style>
