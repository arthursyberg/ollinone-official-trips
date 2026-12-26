<!-- The bar on top of every page: where one can go, and who is signed in. -->
<script lang="ts">
  import type { Snippet } from "svelte";
  import { api } from "../api.ts";
  import { Attempt } from "../attempt.svelte.ts";
  import { me } from "../me.svelte.ts";
  import type { Link } from "../places.ts";
  import { at } from "../router.svelte.ts";
  import Busy from "./Busy.svelte";
  import Menu from "./Menu.svelte";
  import Problem from "./Problem.svelte";

  let { places, action }: { places: Link[]; action?: Snippet } = $props();

  // The front page stands for everything that no other place has.
  const here = $derived(places.findLast(({ href }) => at.path.startsWith(href))?.href);

  const leaving = new Attempt();
  const signOut = (everywhere: boolean) =>
    leaving.make(async () => {
      const { next } = await api<{ next: string }>("POST", "/auth/sign-out", { everywhere });
      location.assign(next);
    });
</script>

<header>
  <a class="skip" href="#content">Skip to the page</a>
  <a class="name" href="/">Trips</a>
  {#if places.length > 1}
    <nav aria-label="Trips">
      {#each places as { href, label }}
        <a {href} aria-current={href !== here ? undefined : at.path === href ? "page" : "true"}>{label}</a>
      {/each}
    </nav>
  {/if}
  {#if action}<div class="action">{@render action()}</div>{/if}
  <div class="account">
    <Menu label={me.username}>
      {#snippet button()}<span aria-hidden="true">{[...me.username][0]?.toUpperCase()}</span>{/snippet}
      <p>Signed in as <strong>{me.username}</strong></p>
      <a href="/about">About Trips</a>
      <button onclick={() => signOut(false)}>Sign out</button>
      <button onclick={() => signOut(true)}>Sign out in every browser</button>
    </Menu>
  </div>
</header>
<Busy busy={leaving.busy} />
{#if leaving.failed}
  <Problem retry={leaving.again}>You’re still signed in, because that didn’t work.</Problem>
{/if}

<style>
  header {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.75rem clamp(0.75rem, 2.4vw, 2.1rem);
    min-height: 5rem;
    padding: 0.75rem var(--edge);
    background: var(--ground);
    color: var(--on-ground);
  }

  /* For the keyboard: it shows once it has the focus. */
  .skip {
    position: absolute;
    z-index: 2;
    top: 0.5rem;
    left: 0.5rem;
    padding: 0.6rem 1rem;
    border-radius: var(--round);
    background: var(--light);
    color: var(--deep);
    font-weight: 600;
  }

  .skip:not(:focus) {
    clip-path: inset(50%);
    pointer-events: none;
  }

  .name {
    margin-right: auto;
    color: inherit;
    font: 1.6rem / 1.7 var(--lettering);
    text-decoration: none;
  }

  nav {
    display: flex;
    gap: inherit;
  }

  nav a {
    display: grid;
    align-items: center;
    min-height: 2.75rem;
    border-block: 3px solid transparent;
    font-size: 1rem;
    font-weight: 600;
    text-decoration: none;
  }

  nav a[aria-current] {
    border-bottom-color: currentColor;
  }

  .account :global(.opener) {
    width: 2.75rem;
    padding: 0;
    border: 2px solid currentColor;
    border-radius: 50%;
    background: transparent;
    color: inherit;
  }

  p {
    margin: 0;
    padding: 0.4rem 0.8rem;
  }

  @media (max-width: 40rem) {
    .action {
      order: 1;
      width: 100%;
    }

    .action > :global(*) {
      width: 100%;
    }
  }
</style>
