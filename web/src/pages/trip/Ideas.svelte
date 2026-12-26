<!-- The Stops that have no Day yet. -->
<script lang="ts">
  import Menu from "../../parts/Menu.svelte";
  import type { Stop } from "../../trip.svelte.ts";
  import Grip from "./Grip.svelte";
  import type { Planner } from "./planner.svelte.ts";
  import Rows from "./Rows.svelte";
  import Where from "./Where.svelte";

  let { ideas, planner }: { ideas: Stop[]; planner: Planner } = $props();
</script>

<section class="panel" aria-labelledby="ideas" data-day="">
  <h2 id="ideas" tabindex="-1">Ideas</h2>
  <Rows
    items={ideas}
    day={null}
    {planner}
    empty={planner.allowed ? "Keep what you might do here, until you know the day." : "No ideas yet"}
  >
    {#snippet row(idea)}
      <div class="idea">
        <div class="what">
          <h3>{idea.name}</h3>
          {#if idea.time}<p class="quiet">{idea.time}</p>{/if}
          <Where stop={idea} />
          {#if idea.note}<p class="quiet note">{idea.note}</p>{/if}
        </div>
        {#if planner.allowed}<div class="actions">
            <Grip stop={idea} {planner} />
            <Menu label="More for {idea.name}">
              <button onclick={() => (planner.writing = { stop: idea })}>Edit</button>
              <button onclick={() => (planner.deleting = idea)}>Delete this idea</button>
            </Menu>
            <button class="soft" onclick={() => (planner.choosing = idea)}>
              Add to a day<span class="spoken">: {idea.name}</span>
            </button>
          </div>{/if}
      </div>
    {/snippet}
  </Rows>
  {#if planner.allowed}
    <button class="wide" onclick={() => (planner.writing = { day: null })}>Add an idea</button>
  {/if}
</section>

<style>
  h2 {
    margin-bottom: 0.5rem;
  }

  .idea {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.25rem 0.75rem;
  }

  .what {
    flex: 1 1 10rem;
    min-width: 0;
  }

  h3,
  p {
    margin: 0;
  }

  h3 {
    font-size: 1.1rem;
  }

  .note {
    white-space: pre-line;
  }

  .actions {
    display: flex;
    align-items: center;
    margin-left: auto;
  }

  .actions .soft {
    /* Its words are also read out, so they stand still. */
    position: relative;
    padding-inline: 0.9rem;
  }
</style>
