<!-- A confirmation number that is copied with one tap. -->
<script lang="ts">
  let { number, dark = false }: { number: string; dark?: boolean } = $props();

  let copied = $state(false);
  let failed = $state(false);
  let waiting: ReturnType<typeof setTimeout> | undefined;
  $effect(() => () => clearTimeout(waiting));

  async function copy() {
    clearTimeout(waiting);
    copied = false;
    try {
      await navigator.clipboard.writeText(number);
      copied = true;
      waiting = setTimeout(() => (copied = false), 2500);
    } catch {
      // The browser doesn't let us, so it becomes a text to select.
      failed = true;
    }
  }
</script>

<span class="number">
  {#if failed}
    <strong>{number}</strong>
  {:else}
    <button type="button" class={{ soft: !dark }} onclick={copy}>
      <span class="spoken">Copy the confirmation number</span>
      {number}
    </button>
  {/if}
  <span role="status">{copied ? "Copied" : failed ? "Hold it to copy" : ""}</span>
</span>

<style>
  .number {
    display: inline-flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.6rem;
    max-width: 100%;
  }

  button {
    /* Its words are also read out, so they stand still. */
    position: relative;
    min-width: 0;
    padding-inline: 1rem;
    overflow-wrap: anywhere;
  }

  strong {
    overflow-wrap: anywhere;
    user-select: all;
    -webkit-user-select: all;
  }

  [role="status"]:empty {
    display: none;
  }
</style>
