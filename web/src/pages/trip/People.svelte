<!--
  Who can see a Trip and who of them is going. The Owner also shares it here;
  Editors see the same list without that.
-->
<script lang="ts">
  import { tick } from "svelte";
  import { api, Refused } from "../../api.ts";
  import { Attempt } from "../../attempt.svelte.ts";
  import Choices from "../../parts/Choices.svelte";
  import Dialog from "../../parts/Dialog.svelte";
  import Field from "../../parts/Field.svelte";
  import Icon from "../../parts/Icon.svelte";
  import Loading from "../../parts/Loading.svelte";
  import Menu from "../../parts/Menu.svelte";
  import Problem from "../../parts/Problem.svelte";
  import { latest } from "../../latest.ts";
  import type { Role } from "../../trip.svelte.ts";
  import { inWords } from "../../words.ts";
  import type { TabProps } from "./tabs.ts";

  let { trip, open, shown = $bindable() }: TabProps & { shown: boolean } = $props();

  interface User {
    id: string;
    username: string;
  }
  interface Person extends User {
    role: Role;
    /** The Owner picked them. The rest see the Trip because everyone does. */
    named: boolean;
    traveling: boolean;
  }
  interface People {
    people: Person[];
    /** For the Owner only. */
    sharing: { everyone: boolean; others: User[] } | null;
  }

  const roles = { owner: "Owner", editor: "Editor", viewer: "Viewer" };

  let found = $state<People>();
  const sharing = $derived(found?.sharing);
  const load = latest(async () => void (found = await api<People>("GET", `/api/trips/${trip.id}/people`)));
  const loading = new Attempt();
  void loading.make(load);
  // Someone else may have changed it too. What is here stays if that can't be loaded.
  // svelte-ignore state_referenced_locally (that much is loaded already)
  const first = open.loaded;
  $effect(() => {
    if (open.loaded > first)
      load().catch((error) => {
        if (!(error instanceof Refused)) throw error;
      });
  });

  const saving = new Attempt();
  let last = Promise.resolve();
  /** Changes one thing after the other, so that none is lost when they are pressed quickly. */
  function change(method: string, path: string, body?: unknown, then?: () => void) {
    last = last.then(() =>
      saving.make(async () => {
        await open.change(method, path, body);
        await load();
        then?.();
      }),
    );
    return last;
  }

  const userPath = (what: string, { id }: User) => `/${what}/${encodeURIComponent(id)}`;

  async function travel(person: Person, box: HTMLInputElement) {
    await change("PUT", userPath("travelers", person), { traveling: box.checked });
    // Shows what is so, if it wasn't saved.
    box.checked = found?.people.find(({ id }) => id === person.id)?.traveling ?? false;
  }

  const give = (user: User, role: Role, then?: () => void) => change("PUT", userPath("people", user), { role }, then);

  let rows = $state<HTMLElement>();
  let adder = $state<HTMLElement>();
  let adding = $state(false);
  let who = $state("");
  let role = $state<"viewer" | "editor">("viewer");

  /** The button that was pressed is gone, so the keyboard goes on from here. */
  async function focus(place: () => HTMLElement | null | undefined) {
    await tick();
    place()?.focus();
  }

  function startAdding() {
    who = "";
    role = "viewer";
    adding = true;
    void focus(() => adder?.querySelector("select"));
  }

  function add() {
    const user = sharing?.others.find(({ id }) => id === who);
    if (!adding || !user) return;
    void give(user, role, () => {
      adding = false;
      void focus(() => rows?.querySelector<HTMLElement>(`[data-person="${CSS.escape(user.id)}"] button`));
    });
  }

  const remove = (person: Person) =>
    change("DELETE", userPath("people", person), undefined, () => {
      void focus(() => adder?.querySelector<HTMLElement>("select, button"));
    });

  /** Such as "you, Theo and June". */
  const keepers = $derived(
    inWords(["you", ...(found?.people ?? []).filter(({ named }) => named).map(({ username }) => username)]),
  );
</script>

<Dialog
  title={trip.role === "owner" ? `Share ${trip.name}` : "Who’s going"}
  bind:open={shown}
  onsubmit={add}
  busy={saving.busy}
>
  {#if saving.failed}
    <div class="problem"><Problem retry={saving.again}>That change wasn’t saved.</Problem></div>
  {/if}
  {#if loading.failed && !found}
    <Problem retry={loading.again}>The list of people couldn’t be loaded.</Problem>
  {:else if !found}
    <Loading />
  {:else}
    <ul class="rows" bind:this={rows}>
      {#each found.people as person (person.id)}
        <li data-person={person.id}>
          <div class="person">
            <strong>{person.username}</strong>
            {#if sharing && person.role !== "owner"}
              <Menu label="Role of {person.username}: {roles[person.role]}">
                {#snippet button()}{roles[person.role]} <Icon name="down" />{/snippet}
                {#if person.role === "viewer"}
                  <button type="button" onclick={() => give(person, "editor")}>Make {person.username} an editor</button>
                {:else}
                  <button type="button" onclick={() => give(person, "viewer")}>Make {person.username} a viewer</button>
                {/if}
                <!-- While everyone can look, it would remove nobody. -->
                {#if !sharing.everyone}
                  <button type="button" onclick={() => remove(person)}>Remove {person.username}</button>
                {/if}
              </Menu>
            {:else}
              <span>{roles[person.role]}</span>
            {/if}
          </div>
          <label class="check">
            <input
              type="checkbox"
              checked={person.traveling}
              onchange={(event) => travel(person, event.currentTarget)}
            />
            <span><span class="spoken">{person.username}: </span>Going on this trip</span>
          </label>
        </li>
      {/each}
    </ul>
    <p class="quiet private">Whoever is going sees the confirmation numbers and files of bookings, even a viewer.</p>

    {#if sharing}
      <div class="adder" bind:this={adder}>
        {#if adding && sharing.others.length}
          <div class="panel">
            <Field label="Who" required bind:value={who}>
              <option value="">Choose someone</option>
              {#each sharing.others as { id, username } (id)}<option value={id}>{username}</option>{/each}
            </Field>
            <Choices label="Role" options={{ viewer: "Viewer", editor: "Editor" }} bind:value={role} />
            <p class="quiet">Viewers only look. Editors change the plan and say who is going.</p>
            <button type="submit" class="wide">Add</button>
          </div>
        {:else if sharing.others.length}
          <button type="button" class="wide" onclick={startAdding}>Add someone</button>
        {/if}
        <p>Someone missing? Ask them to open Trips once, then they’ll be on the list.</p>
      </div>

      <section class="panel" aria-labelledby="everyone">
        <h3 id="everyone">{sharing.everyone ? "Shared with everyone" : "Share with everyone"}</h3>
        <p>Everyone on this Hub can look, including people who join later.</p>
        {#if sharing.everyone}<p>If you stop, only {keepers} keep access.</p>{/if}
        <button
          type="button"
          class="soft outlined wide"
          onclick={() => change("PUT", "/everyone", { everyone: !sharing.everyone })}
        >
          {sharing.everyone ? "Stop sharing with everyone" : "Share with everyone"}
        </button>
      </section>
    {/if}
  {/if}
</Dialog>

<style>
  /* In sight wherever the list is scrolled to. */
  .problem {
    position: sticky;
    z-index: 1;
    top: 0;
  }

  .person {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    min-height: 2.75rem;
  }

  strong {
    min-width: 0;
    overflow-wrap: anywhere;
    font-size: 1.15rem;
  }

  .person :global(.opener) {
    flex: none;
    border-color: currentColor;
    background: transparent;
    color: inherit;
  }

  .private {
    margin: 0.6rem 0 0;
  }

  .adder {
    margin: 1.1rem 0;
  }

  .adder > p {
    margin: 0.6rem 0 0;
  }

  h3 {
    margin-bottom: 0.35rem;
  }

  .outlined {
    border-color: currentColor;
  }
</style>
