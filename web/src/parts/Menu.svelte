<!--
  A button that opens a short list of buttons and links, which closes when one
  is used. What is in it needs no classes.
-->
<script lang="ts">
  import type { Snippet } from "svelte";
  import Icon from "./Icon.svelte";

  interface Props {
    /** What the button is for, in words. */
    label: string;
    /** What the button shows, if not three dots. */
    button?: Snippet;
    children: Snippet;
  }
  let { label, button, children }: Props = $props();

  const id = $props.id();
  let opener: HTMLElement;
  let list: HTMLElement;
  let open = $state(false);
  let place = $state({ left: 0, top: 0 });

  /** Puts the list under the button, or over it if there is more room, and never off the screen. */
  function follow() {
    if (!open) return;
    const [at, size] = [opener.getBoundingClientRect(), list.getBoundingClientRect()];
    const { clientWidth, clientHeight } = document.documentElement;
    const left = Math.max(8, Math.min(at.right - size.width, clientWidth - size.width - 8));
    const over = at.bottom + size.height + 8 > clientHeight && at.top > clientHeight - at.bottom;
    const top = over ? Math.max(8, at.top - size.height - 6) : at.bottom + 6;
    place = { left, top };
  }
</script>

<svelte:window onresize={follow} onscrollcapture={follow} />

<button type="button" bind:this={opener} class={button ? "opener" : "bare"} aria-label={label} popovertarget={id}>
  {#if button}{@render button()}{:else}<Icon name="more" />{/if}
</button>
<!-- svelte-ignore a11y_click_events_have_key_events, a11y_no_static_element_interactions (the buttons in it have both) -->
<div
  {id}
  bind:this={list}
  popover
  class={{ open }}
  style:left="{place.left}px"
  style:top="{place.top}px"
  ontoggle={(event) => {
    open = event.newState === "open";
    follow();
  }}
  onclick={(event) => {
    if ((event.target as Element).closest("button, a")) list.hidePopover();
  }}
>
  {@render children()}
</div>

<style>
  div {
    position: fixed;
    inset: auto;
    visibility: hidden;
    min-width: 12rem;
    max-width: calc(100vw - 1rem);
    margin: 0;
    padding: 0.4rem;
    border: 2px solid var(--deep);
    border-radius: var(--round);
    background: var(--light);
    color: var(--deep);
    box-shadow: var(--shadow);
    font-size: 1rem;
  }

  /* Shown once it is in its place. */
  .open {
    visibility: visible;
  }

  div :global(:is(button, a)) {
    display: flex;
    justify-content: flex-start;
    width: 100%;
    min-height: 2.75rem;
    padding: 0.6rem 0.8rem;
    border: 0;
    border-radius: 0.3rem;
    background: transparent;
    color: inherit;
    font-weight: 600;
    text-align: start;
    text-decoration: none;
  }

  div :global(:is(button, a):hover) {
    background: var(--panel);
  }
</style>
