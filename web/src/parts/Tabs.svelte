<!--
  The parts of a Trip, side by side. The one that is open joins the page under
  it. With `low`, they are at the bottom of a phone, in reach of a thumb.
-->
<script lang="ts">
  import type { Link } from "../places.ts";
  import { at } from "../router.svelte.ts";
  import Icon from "./Icon.svelte";

  let { label, tabs, low = false }: { label: string; tabs: Link[]; low?: boolean } = $props();

  let nav: HTMLElement;
  let width = $state(0);
  // Where they don't all fit, they scroll sideways. A phone may be turned meanwhile.
  $effect(() => {
    void [at.path, tabs, width];
    const current = nav.querySelector<HTMLElement>("[aria-current]");
    if (current) nav.scrollLeft = current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2;
  });
</script>

<nav aria-label={label} class={{ low }} bind:this={nav} bind:clientWidth={width}>
  {#each tabs as { href, label, icon, current }}
    <a {href} aria-current={(current ?? at.path === href) ? "page" : undefined}>
      {#if low && icon}<span class="icon"><Icon name={icon} /></span>{/if}
      {label}
    </a>
  {/each}
</nav>

<style>
  nav {
    position: relative;
    display: flex;
    gap: 0.25rem;
    overflow-x: auto;
    padding: 1rem var(--edge) 0;
    background: var(--second);
    color: var(--on-second);
    scrollbar-width: none;
  }

  a {
    display: grid;
    flex: none;
    align-items: center;
    min-height: 3rem;
    padding: 0.5rem 1.1rem;
    border-radius: var(--round) var(--round) 0 0;
    font-size: 1rem;
    font-weight: 600;
    text-decoration: none;
  }

  a[aria-current] {
    background: var(--page, var(--light));
    color: var(--on-page, var(--deep));
  }

  a:focus-visible {
    outline-color: currentColor;
    outline-offset: -5px;
    box-shadow: none;
  }

  .icon {
    display: none;
  }

  @media (max-width: 34rem) {
    nav {
      gap: 0;
    }

    a {
      padding-inline: 0.45rem;
      font-size: 0.9375rem;
    }
  }

  @media (max-width: 22rem) {
    a {
      padding-inline: 0.35rem;
      font-size: 0.875rem;
    }
  }

  @media (max-width: 34rem) {
    .low {
      position: fixed;
      z-index: 1;
      inset: auto 0 0;
      padding: 0.5rem 0.5rem calc(0.5rem + env(safe-area-inset-bottom));
      background: var(--deep);
      color: var(--light);
    }

    .low a {
      flex: 1 0 auto;
      justify-items: center;
      min-width: 3.25rem;
      min-height: 3.5rem;
      padding: 0.35rem 0.25rem;
      border-radius: var(--round);
      font-size: 0.8125rem;
      line-height: 1.2;
    }

    .low a[aria-current] {
      background: var(--soft);
      color: var(--deep);
    }

    .low .icon {
      display: block;
      font-size: 1.1rem;
      line-height: 0;
    }

    /* So that nothing stays behind the bar. */
    :global(:root:has(nav.low)) {
      scroll-padding-bottom: 6rem;
    }

    :global(main:has(nav.low)) {
      padding-bottom: 4.5rem;
    }
  }
</style>
