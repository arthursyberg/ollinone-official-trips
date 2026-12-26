<script lang="ts">
  import { api } from "../api.ts";
  import { me } from "../me.svelte.ts";

  let failed = $state(false);

  async function signOut(everywhere: boolean) {
    failed = false;
    try {
      const { next } = await api<{ next: string }>("POST", "/auth/sign-out", { everywhere });
      location.assign(next);
    } catch {
      failed = true;
    }
  }
</script>

<header>
  <a class="name" href="/">Trips</a>
  <button class="account" popovertarget="account">{me.username}</button>
  <div id="account" popover>
    <button onclick={() => signOut(false)}>Sign out</button>
    <button onclick={() => signOut(true)}>Sign out in every browser</button>
    {#if failed}<p role="alert">That didn’t work. Try again.</p>{/if}
  </div>
</header>

<style>
  header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding: 1rem var(--edge);
    background: var(--ground);
    color: var(--on-ground);
  }

  .name {
    color: inherit;
    font: 1.6rem var(--lettering);
    text-decoration: none;
  }

  .account {
    overflow: hidden;
    max-width: 60%;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Opens under the button, at the top right of the page. */
  #account {
    position: absolute;
    inset: 4.75rem var(--edge) auto auto;
    max-width: calc(100vw - 2 * var(--edge));
    padding: 0.5rem;
    border: 2px solid var(--deep);
    border-radius: 0.5rem;
    background: var(--light);
    color: var(--deep);
  }

  #account:popover-open {
    display: grid;
    gap: 0.5rem;
  }

  p {
    margin: 0 0.5rem;
  }
</style>
