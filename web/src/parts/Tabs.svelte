<!-- The parts of a Trip, side by side. The one that is open joins the page under it. -->
<script lang="ts">
  import type { Link } from "../places.ts";
  import { at } from "../router.svelte.ts";

  let { label, tabs }: { label: string; tabs: Link[] } = $props();

  let nav: HTMLElement;
  // Where they don't all fit, they scroll sideways.
  $effect(() => {
    void at.path;
    const current = nav.querySelector<HTMLElement>("[aria-current]");
    if (current) nav.scrollLeft = current.offsetLeft - (nav.clientWidth - current.offsetWidth) / 2;
  });
</script>

<nav aria-label={label} bind:this={nav}>
  {#each tabs as { href, label }}
    <a {href} aria-current={at.path === href ? "page" : undefined}>{label}</a>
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
    background: var(--light);
    color: var(--deep);
  }

  a:focus-visible {
    outline-color: currentColor;
    outline-offset: -5px;
    box-shadow: none;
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
</style>
