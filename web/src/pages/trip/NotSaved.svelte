<!--
  For a form about a Trip: says why what is typed in it wasn't saved or can't
  be. The form writes what is only about itself, and leaves the rest to this.
-->
<script lang="ts">
  import type { Attempt } from "../../attempt.svelte.ts";
  import Problem from "../../parts/Problem.svelte";
  import { mayChange, type OpenTrip } from "../../trip.svelte.ts";
  import { typed } from "../../typed.svelte.ts";

  let { saving, open }: { saving: Attempt; open: OpenTrip } = $props();
</script>

{#if open.gone}
  <Problem>
    This trip is gone, or isn’t shared with you any more. What you typed is still here, so you can copy it.
  </Problem>
{:else if !mayChange(open.trip!)}
  <Problem>
    This can’t be saved, because you can only look at this trip now. What you typed is still here, so you can copy it.
  </Problem>
{:else if saving.failed && !typed.signedOut}
  <Problem retry={saving.again}>This wasn’t saved. What you typed is still here.</Problem>
{/if}
