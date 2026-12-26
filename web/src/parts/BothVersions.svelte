<!--
  Shows both versions of each text that someone else rewrote while it was being
  written here, to choose one. It stands in the form in place of its fields, so
  that the form's own button saves what was chosen.
-->
<script lang="ts" generics="Name extends string">
  import type { Texts } from "../texts.svelte.ts";
  import Problem from "./Problem.svelte";

  let { texts, labels }: { texts: Texts<Name>; labels: Record<Name, string> } = $props();

  const id = $props.id();
</script>

<Problem>Someone else changed this while you were writing. Nothing is lost: choose what to keep.</Problem>
{#each texts.clashes as clash (clash.name)}
  <fieldset>
    <legend>{labels[clash.name]}</legend>
    {#each [["theirs", "Theirs"], ["yours", "Yours"]] as const as [version, title] (version)}
      <label class="panel">
        <input type="radio" name="{id}-{clash.name}" value={version} required bind:group={clash.keep} />
        <span class="version">
          <strong>{title}</strong>
          {#if clash[version]}<span class="text">{clash[version]}</span>{:else}<em>Nothing</em>{/if}
        </span>
      </label>
    {/each}
  </fieldset>
{/each}

<style>
  fieldset {
    display: grid;
    gap: 0.6rem;
    min-width: 0;
    margin: 0 0 1.1rem;
    padding: 0;
    border: 0;
  }

  legend {
    margin-bottom: 0.35rem;
    font-weight: 600;
  }

  label {
    display: flex;
    align-items: start;
    gap: 0.75rem;
    border: 2px solid transparent;
    cursor: pointer;
  }

  label:has(:checked) {
    border-color: var(--deep);
  }

  input {
    flex: none;
    width: 1.4rem;
    height: 1.4rem;
    margin: 0;
  }

  .version {
    flex: 1;
    min-width: 0;
  }

  .text {
    display: block;
    overflow-wrap: anywhere;
    white-space: pre-line;
  }

  em {
    display: block;
    color: var(--quiet);
  }
</style>
