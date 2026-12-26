<!-- A button that picks photos and has `adding` take them. -->
<script lang="ts">
  import type { AddingPhotos } from "../../adding.svelte.ts";

  let { adding }: { adding: AddingPhotos } = $props();

  let input: HTMLInputElement;
</script>

<button onclick={() => input.click()}>Add photos</button>
<input
  bind:this={input}
  type="file"
  accept="image/*"
  multiple
  hidden
  aria-label="Photos"
  onchange={() => {
    adding.pick(input.files ?? []);
    // So that the same file can be picked again.
    input.value = "";
  }}
/>
