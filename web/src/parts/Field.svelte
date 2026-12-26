<!--
  A labeled field. Any attribute of an <input> goes on it, such as `type`,
  `required` or `autocomplete`. `rows` makes it a <textarea>, and <option>
  elements inside make it a <select>.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import type { HTMLInputAttributes } from "svelte/elements";

  interface Props extends Omit<HTMLInputAttributes, "value" | "children"> {
    label: string;
    value?: string;
    /** Shown under the field. */
    hint?: string;
    /** What is wrong with the value. */
    error?: string;
    rows?: number;
    children?: Snippet;
  }
  let { label, value = $bindable(""), hint, error, rows, children, ...rest }: Props = $props();

  const id = $props.id();
  const attributes = $derived({
    ...rest,
    id,
    "aria-invalid": error ? true : undefined,
    "aria-describedby": [error && `${id}-error`, hint && `${id}-hint`].filter(Boolean).join(" ") || undefined,
  }) as Record<string, unknown>;
</script>

<div class="field">
  <label for={id}>{label}</label>
  {#if children}
    <select bind:value {...attributes}>{@render children()}</select>
  {:else if rows}
    <textarea bind:value {rows} {...attributes}></textarea>
  {:else}
    <input bind:value {...attributes} />
  {/if}
  {#if error}<p id="{id}-error" class="error">{error}</p>{/if}
  {#if hint}<p id="{id}-hint" class="quiet">{hint}</p>{/if}
</div>

<style>
  .field {
    min-width: 0;
    margin-bottom: 1.1rem;
  }

  label {
    display: block;
    margin-bottom: 0.35rem;
    font-size: 1rem;
    font-weight: 600;
  }

  input,
  textarea,
  select {
    display: block;
    width: 100%;
    min-width: 0;
    min-height: 3rem;
    padding: 0.6rem 0.8rem;
    border: 2px solid var(--edge-line);
    border-radius: var(--round);
    background: var(--paper);
    color: var(--deep);
    font: inherit;
  }

  textarea {
    resize: vertical;
  }

  [aria-invalid] {
    border-color: var(--accent);
  }

  p {
    margin: 0.35rem 0 0;
  }

  .error {
    color: var(--accent);
    font-weight: 600;
  }
</style>
