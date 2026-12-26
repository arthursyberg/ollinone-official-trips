<!-- One Booking, with everything about it that this User may see. -->
<script lang="ts">
  import { Attempt } from "../../attempt.svelte.ts";
  import { clock, ends, kinds, question, whoFor } from "../../booking.ts";
  import { short } from "../../dates.svelte.ts";
  import Busy from "../../parts/Busy.svelte";
  import CopyNumber from "../../parts/CopyNumber.svelte";
  import Icon from "../../parts/Icon.svelte";
  import Menu from "../../parts/Menu.svelte";
  import Problem from "../../parts/Problem.svelte";
  import { mayChange, type Booking } from "../../trip.svelte.ts";
  import type { TabProps } from "./tabs.ts";
  import Where from "./Where.svelte";

  interface Props extends TabProps {
    booking: Booking;
    onedit: () => void;
    ondelete: () => void;
  }
  let { trip, open, booking, onedit, ondelete }: Props = $props();

  const names = $derived(ends[booking.kind]);
  const whom = $derived(whoFor(trip, booking));
  /** Its start, and its end if it has one. */
  const moments = $derived.by(() => {
    const { address, town, endAddress, endTown } = booking;
    const start = { name: names?.start, date: booking.startsOn, time: booking.startTime, address, town };
    const end = { name: names?.end, date: booking.endsOn, time: booking.endTime, address: endAddress, town: endTown };
    return [start, end].flatMap(({ date, ...rest }) =>
      date
        ? [{ ...rest, zone: clock(booking, rest.town), when: [rest.name, short(date)].filter(Boolean).join(" ") }]
        : [],
    );
  });

  const settling = new Attempt();
  let title: HTMLElement;
  const settle = () =>
    settling.make(async () => {
      await open.change("PUT", `/bookings/${booking.id}/right`, { moved: booking.check!.moved });
      // The button that did it is gone.
      title.focus({ preventScroll: true });
    });
</script>

<article class="card" aria-labelledby="booking-{booking.id}">
  {#if booking.check}
    <div class="warning">
      <span>{question(booking.check)}</span>
      {#if mayChange(trip)}
        <button onclick={settle}>It’s right<span class="spoken">: {booking.name}</span></button>
      {/if}
    </div>
  {/if}
  <div class="sides">
    <p class="kind deep">{kinds[booking.kind]}</p>
    <div class="body">
      {#if !booking.check}
        <!-- It was saved after all, or by someone else. -->
      {:else if settling.failed === "moved_again"}
        <Problem>Someone moved the trip again meanwhile, so please look once more.</Problem>
      {:else if settling.failed}
        <Problem retry={settle}>That wasn’t saved.</Problem>
      {/if}
      <Busy busy={settling.busy} />
      <header>
        <h3 id="booking-{booking.id}" tabindex="-1" bind:this={title}>{booking.name}</h3>
        {#if mayChange(trip)}
          <Menu label="More for {booking.name}">
            <button onclick={onedit}>Edit</button>
            <button onclick={ondelete}>Delete this booking</button>
          </Menu>
        {/if}
      </header>
      <div class="moments">
        {#each moments as { when, zone, time, address, town }}
          <div>
            {#if time}<p class="time"><time datetime={time}>{time}</time></p>{/if}
            <p class="quiet">
              {when}{zone ? `, ${zone}` : ""}
            </p>
            <Where stop={{ address, town: zone ? null : town }} />
          </div>
        {/each}
      </div>
      {#if booking.private && (booking.private.confirmation || booking.private.files.length || whom)}
        <div class="private">
          {#if booking.private.confirmation}<CopyNumber number={booking.private.confirmation} />{/if}
          {#each booking.private.files as { id, name, type } (id)}
            <!-- An image opens beside Trips. A PDF is saved, so it needs no tab. -->
            <a
              href="/api/trips/{trip.id}/bookings/{booking.id}/files/{id}"
              target={type.startsWith("image/") ? "_blank" : undefined}
            >
              <Icon name="file" /><span>{name}</span>
            </a>
          {/each}
          {#if whom}<p class="quiet">{whom[0]!.toUpperCase() + whom.slice(1)}</p>{/if}
        </div>
      {/if}
    </div>
  </div>
</article>

<style>
  .card {
    padding: 0;
  }

  .sides {
    display: flex;
  }

  .kind {
    flex: 0 0 8.5rem;
    padding: 1.1rem 1rem;
    color: var(--soft);
    font-weight: 700;
  }

  .body {
    flex: 1;
    min-width: 0;
    padding: 1.1rem 1.25rem;
  }

  header {
    display: flex;
    align-items: start;
    justify-content: space-between;
    gap: 0.5rem;
  }

  h3 {
    min-width: 0;
    margin: 0;
    padding: 0.4rem 0;
  }

  .moments {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(min(100%, 14rem), 1fr));
    gap: 0.75rem 1.5rem;
  }

  p {
    margin: 0;
  }

  .time {
    font-size: 1.2rem;
    font-weight: 700;
  }

  .private {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.5rem 1.5rem;
    margin-top: 0.75rem;
  }

  .private a {
    display: inline-flex;
    align-items: center;
    gap: 0.4rem;
    max-width: 100%;
    min-height: 2.75rem;
  }

  .private a span {
    min-width: 0;
    overflow-wrap: anywhere;
  }

  @media (max-width: 40rem) {
    .sides {
      flex-direction: column;
    }

    .kind {
      flex: none;
      padding-block: 0.5rem;
      padding-inline: 1.25rem;
    }
  }
</style>
