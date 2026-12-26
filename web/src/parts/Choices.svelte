<!-- One out of a few, all in sight: words in a row, or pictures drawn by `picture`. -->
<script lang="ts" generics="Value extends string">
  import type { Snippet } from "svelte";

  interface Props {
    label: string;
    /** What each value is called. */
    options: Record<Value, string>;
    value: Value;
    /** Draws a value. Its name is then for screen readers only. */
    picture?: Snippet<[Value]>;
  }
  let { label, options, value = $bindable(), picture }: Props = $props();

  const id = $props.id();
</script>

<div class="choices" role="radiogroup" aria-labelledby={id}>
  <p {id}>{label}</p>
  <div class={picture ? "pictures" : "words"}>
    {#each Object.entries(options) as [option, name] (option)}
      <label>
        <input type="radio" name={id} value={option} bind:group={value} />
        {#if picture}
          <span class="spoken">{name}</span>
          <span class="picture">{@render picture(option as Value)}</span>
        {:else}
          <span class="word">{name}</span>
        {/if}
      </label>
    {/each}
  </div>
</div>

<style>
  .choices {
    margin-bottom: 1.1rem;
  }

  p {
    margin-bottom: 0.35rem;
    font-size: 1rem;
    font-weight: 600;
  }

  .words {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .pictures {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(3.4rem, 1fr));
    gap: 0.6rem;
  }

  label {
    position: relative;
    cursor: pointer;
  }

  /* Over the whole choice, so that touching it anywhere is touching the button. */
  input {
    position: absolute;
    z-index: 1;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: pointer;
  }

  .word {
    display: grid;
    place-items: center;
    min-width: 2.75rem;
    min-height: 2.75rem;
    padding: 0.4rem 0.8rem;
    border: 2px solid var(--deep);
    border-radius: var(--round);
    font-size: 1rem;
    font-weight: 600;
  }

  input:checked + .word {
    background: var(--deep);
    color: var(--light);
  }

  .picture {
    position: relative;
    display: block;
    overflow: hidden;
    height: 100%;
    min-height: 3.4rem;
    border: 3px solid var(--paper);
    border-radius: var(--round);
    box-shadow: 0 0 0 1px var(--line);
  }

  input:checked ~ .picture {
    border-color: var(--deep);
    box-shadow: inset 0 0 0 2px var(--light);
  }

  input:focus-visible ~ :is(.word, .picture) {
    outline: 3px solid var(--deep);
    outline-offset: 2px;
  }
</style>
