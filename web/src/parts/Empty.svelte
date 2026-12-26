<!-- Stands where a list has nothing in it yet: what will be here, and the button that starts it. -->
<script lang="ts">
  import type { Snippet } from "svelte";

  let { title, children }: { title: string; children?: Snippet } = $props();
</script>

<div>
  <p class="title">{title}</p>
  {@render children?.()}
</div>

<style>
  div {
    display: grid;
    justify-items: center;
    padding: 2.5rem 1.25rem;
    border: 2px dashed var(--edge-line);
    border-radius: 0.6rem;
    text-align: center;
  }

  .title {
    margin: 0;
    font-size: 1.2rem;
    font-weight: 700;
  }

  div > :global(* + *) {
    margin: 0.5rem 0 0;
  }
</style>
