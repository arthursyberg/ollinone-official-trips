<!--
  A page over the page, for one thing to fill in or decide. It fills a phone,
  and stands in the middle of anything larger. Escape and the cross close it.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { typed as unsaved } from "../typed.svelte.ts";
  import Busy from "./Busy.svelte";
  import Icon from "./Icon.svelte";
  import Problem from "./Problem.svelte";

  interface Props {
    title: string;
    open: boolean;
    /** Called when Enter or a button of type `submit` sends the form. */
    onsubmit?: () => void;
    /** Whether something is typed that isn't saved. The page then stays as long as the dialog does. */
    typed?: boolean;
    /** Whether what it does is under way, which it says if that takes long. */
    busy?: boolean;
    children: Snippet;
    /** The buttons at the bottom, the one that matters most last. Each needs its `type`. */
    actions?: Snippet;
  }
  let { title, open = $bindable(), onsubmit, typed = false, busy = false, children, actions }: Props = $props();

  unsaved.hold(() => open && typed);

  const id = $props.id();
  let dialog = $state<HTMLDialogElement>();
  $effect(() => {
    if (!open || !dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    // The first field, rather than the cross. For pictures and words to choose from, the one chosen.
    dialog.querySelector<HTMLElement>("form :is(input:not([type=radio]), input:checked, select, textarea)")?.focus();
    return () => (opener as HTMLElement | null)?.focus();
  });

  // The browser gives the focus back at once, but tells of `close` only later. Whoever pressed the
  // button again in between would find `open` still set, so `cancel` and the cross clear it first.
  const closed = (event: Event) => {
    // Not a file field that is canceled, nor a dialog that was opened again since.
    if (event.target === dialog) open = false;
  };
</script>

{#if open}
  <dialog bind:this={dialog} aria-labelledby={id} oncancel={closed} onclose={closed}>
    <header>
      <h2 {id}>{title}</h2>
      <button type="button" class="bare" aria-label="Close" onclick={() => (open = false)}>
        <Icon name="close" />
      </button>
    </header>
    <form
      onsubmit={(event) => {
        event.preventDefault();
        onsubmit?.();
      }}
    >
      <div class="body">
        {#if typed && unsaved.signedOut}
          <Problem>
            You’re signed out of Trips, so this can’t be saved. What you typed is still here:
            <a href="/auth/sign-in" target="_blank">sign in in another tab</a>, then come back and save it.
          </Problem>
        {/if}
        {@render children()}
      </div>
      <div class="busy"><Busy {busy} /></div>
      {#if actions}<div class="actions">{@render actions()}</div>{/if}
    </form>
  </dialog>
{/if}

<style>
  dialog {
    width: min(34rem, 100vw - 2rem);
    max-width: none;
    max-height: calc(100dvh - 2rem);
    margin: auto;
    padding: 0;
    border: 0;
    border-radius: 0.6rem;
    background: var(--light);
    color: var(--deep);
    box-shadow: var(--shadow);
  }

  dialog:open {
    display: flex;
    flex-direction: column;
  }

  dialog::backdrop {
    background: color-mix(in srgb, var(--deep) 65%, transparent);
  }

  header {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 0.75rem 0.75rem 0.75rem 1.25rem;
    background: var(--ground);
    color: var(--on-ground);
  }

  h2 {
    min-width: 0;
    margin: 0;
    font-size: 1.5rem;
  }

  form {
    display: flex;
    flex: 1;
    flex-direction: column;
    min-height: 0;
  }

  .body {
    flex: 1;
    overflow-y: auto;
    padding: 1.25rem;
    background: var(--light);
  }

  .busy {
    flex: none;
    padding-inline: 1.25rem;
  }

  .actions {
    display: flex;
    flex: none;
    flex-wrap: wrap;
    gap: 0.6rem;
    padding: 1rem 1.25rem 1.25rem;
  }

  .actions > :global(*) {
    flex: 1 1 8rem;
  }

  @media (max-width: 34rem), (max-height: 26rem) {
    dialog {
      width: 100vw;
      height: 100dvh;
      max-height: none;
      border-radius: 0;
    }
  }
</style>
