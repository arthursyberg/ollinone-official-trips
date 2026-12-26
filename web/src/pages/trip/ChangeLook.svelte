<!-- Tries on colors and a background, and wears them once they are chosen. -->
<script lang="ts">
  import { Attempt } from "../../attempt.svelte.ts";
  import { backgrounds, colorSets, type Look } from "../../look.ts";
  import { inLettersOf } from "../../journal.ts";
  import Background from "../../parts/Background.svelte";
  import Choices from "../../parts/Choices.svelte";
  import Dialog from "../../parts/Dialog.svelte";
  import Greetings from "../../parts/Greetings.svelte";
  import Problem from "../../parts/Problem.svelte";
  import type { TabProps } from "./tabs.ts";

  let { trip, open, shown = $bindable() }: TabProps & { shown: boolean } = $props();

  // svelte-ignore state_referenced_locally (someone else's change leaves alone what is chosen here)
  const before = { ...trip.look };
  const look = $state<Look>({ ...before });

  /** Any but the one there is now. */
  function another<Value extends string>(all: Record<Value, string>, now: Value): Value {
    const others = (Object.keys(all) as Value[]).filter((value) => value !== now);
    return others[Math.floor(Math.random() * others.length)]!;
  }

  function surprise() {
    look.colors = another(colorSets, look.colors);
    look.background = another(backgrounds, look.background);
  }

  const saving = new Attempt();
  const save = () =>
    saving.make(async () => {
      // Only what was changed here, so that someone else's change to the other half stays.
      const colors = look.colors === before.colors ? undefined : look.colors;
      const background = look.background === before.background ? undefined : look.background;
      if (colors || background) await open.change("PATCH", "/look", { colors, background });
      shown = false;
    });
</script>

<Dialog title="Change the look" bind:open={shown} onsubmit={save} busy={saving.busy}>
  {#if saving.failed}<Problem retry={saving.again}>The look wasn’t saved.</Problem>{/if}
  <figure aria-label="Preview"><Greetings {look} name={trip.name} photos={inLettersOf(trip)} /></figure>
  <Choices label="Colors" options={colorSets} bind:value={look.colors}>
    {#snippet picture(colors)}<span class="swatch" data-colors={colors}></span>{/snippet}
  </Choices>
  <Choices label="Background" options={backgrounds} bind:value={look.background}>
    {#snippet picture(background)}
      <span class="worn" data-colors={look.colors}><Background {background} /></span>
    {/snippet}
  </Choices>
  {#snippet actions()}
    <button type="button" class="soft" onclick={surprise}>Surprise me</button>
    <button type="submit" class="accent">Use this look</button>
  {/snippet}
</Dialog>

<style>
  figure {
    --tilt: -1deg;

    max-width: 24rem;
    margin: 0.5rem auto 1.75rem;
  }

  .swatch {
    position: absolute;
    inset: 0;
    background: linear-gradient(90deg, var(--ground) 50%, var(--second) 50% 75%, var(--shape) 75%);
  }

  /* Only passes its colors on. */
  .worn {
    display: contents;
  }
</style>
