<!-- Gives a Trip another name. -->
<script lang="ts">
  import { Attempt } from "../../attempt.svelte.ts";
  import BothVersions from "../../parts/BothVersions.svelte";
  import Dialog from "../../parts/Dialog.svelte";
  import Field from "../../parts/Field.svelte";
  import Problem from "../../parts/Problem.svelte";
  import { Texts } from "../../texts.svelte.ts";
  import NotSaved from "./NotSaved.svelte";
  import type { TabProps } from "./tabs.ts";

  let { trip, open, shown = $bindable() }: TabProps & { shown: boolean } = $props();

  // svelte-ignore state_referenced_locally (someone else's change leaves alone what is typed here)
  const texts = new Texts({ name: trip.name }, () => ({ name: trip.name }));

  const saving = new Attempt();
  const save = () =>
    saving.make(async () => {
      const saved = await texts.save(async (rewrites) => {
        if (rewrites.name) await open.write("PATCH", "", rewrites);
      });
      if (saved) shown = false;
    });
</script>

<Dialog title="Rename this trip" bind:open={shown} onsubmit={save} typed={texts.typed} busy={saving.busy}>
  {#if saving.failed === "invalid"}
    <Problem>It needs a name, on one line.</Problem>
  {:else}
    <NotSaved {saving} {open} />
  {/if}
  {#if texts.clashes.length}
    <BothVersions {texts} labels={{ name: "Name" }} />
  {:else}
    <Field label="Name" bind:value={texts.now.name} required maxlength={80} autocomplete="off" />
  {/if}
  {#snippet actions()}
    <button type="submit" class="accent">{texts.clashes.length ? "Keep this" : "Save"}</button>
  {/snippet}
</Dialog>
