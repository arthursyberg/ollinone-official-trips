<script lang="ts">
  import Notice from "../parts/Notice.svelte";
  import { at } from "../router.svelte.ts";

  const query = $derived(new URLSearchParams(at.query));
  const problem = $derived(query.get("problem"));
  const signIn = $derived(`/auth/sign-in?${new URLSearchParams({ to: query.get("to") ?? "/" })}`);
</script>

{#if problem === "hub"}
  <Notice title="Your Hub isn’t answering">
    <p>Trips signs you in through your Hub, which may be restarting. Wait a moment, then try again.</p>
    <p><a class="button" href={signIn}>Try again</a></p>
  </Notice>
{:else if problem === "sign-in"}
  <Notice title="That sign-in didn’t work">
    <p>It may have taken too long. You can start again.</p>
    <p><a class="button" href={signIn}>Sign in again</a></p>
  </Notice>
{:else}
  <Notice title="You’re signed out of Trips">
    <p>You’re still signed in to your Hub. On a shared computer, sign out there too.</p>
    <p><a class="button" href={signIn}>Sign in again</a></p>
  </Notice>
{/if}
