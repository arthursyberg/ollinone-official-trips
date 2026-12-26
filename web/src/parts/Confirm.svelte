<!--
  Asks whether someone means it, before something goes that others see too.
  What is inside says what comes of it. The dialog stays until `onconfirm` is
  done, and says so if that didn't work.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { Attempt } from "../attempt.svelte.ts";
  import Dialog from "./Dialog.svelte";
  import Problem from "./Problem.svelte";

  interface Props {
    title: string;
    /** What the button does: `Delete` or `Remove`. */
    verb: "Delete" | "Remove";
    /** What to say if it didn't work, such as `The trip wasn’t deleted.` */
    failure: string;
    /** Does it, and closes the dialog. */
    onconfirm: () => Promise<unknown>;
    /** Closes the dialog, as nothing is to happen. */
    onclose: () => void;
    children: Snippet;
  }
  let { title, verb, failure, onconfirm, onclose, children }: Props = $props();

  const trying = new Attempt();
</script>

<Dialog {title} bind:open={() => true, onclose} onsubmit={() => trying.make(onconfirm)} busy={trying.busy}>
  {#if trying.failed}<Problem retry={trying.again}>{failure}</Problem>{/if}
  {@render children()}
  {#snippet actions()}
    <button type="button" class="soft" onclick={onclose}>Keep it</button>
    <button type="submit" class="accent">{verb} it</button>
  {/snippet}
</Dialog>
