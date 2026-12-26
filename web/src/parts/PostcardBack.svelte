<!--
  The back of a Postcard: a message, whom it is to, and a stamp and postmark
  that fill themselves in. It is as wide as where it stands, and grows for a
  message that needs more room. On a narrow one, everything is in one column.
-->
<script lang="ts">
  import { dayAndMonth } from "../dates.svelte.ts";
  import type { ShownPostcard } from "../postcards.ts";
  import { count } from "../words.ts";
  import Background from "./Background.svelte";

  let { card }: { card: ShownPostcard } = $props();
  const id = $props.id();

  const name = $derived(card.town.name);
  /** Such as `15 SEP` over `2026`, or `DAY 4` for a Trip without dates. */
  const stamped = $derived.by((): [string, string] => {
    if (!card.date) return card.days.length ? [`DAY ${card.days[0]}`, ""] : ["", ""];
    const [year, , day] = card.date.split("-");
    const short = new Date(card.date).toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
    return [`${Number(day)} ${short.toUpperCase()}`, year!];
  });
  const spoken = $derived(
    [
      `Postmark: ${name}`,
      card.date && `${dayAndMonth(card.date)} ${stamped[1]}`.replace(/( \d{4})\1$/, "$1"),
      !card.date && card.days.length && `day ${card.days[0]}`,
      card.days.length && `${count(card.days.length, "day").toLowerCase()} there`,
    ]
      .filter(Boolean)
      .join(", "),
  );

  // Nanum Pen Script has neither accents nor other alphabets. One odd letter in a word stands out, so
  // a card that needs any is written in the other hand altogether.
  const hand = $derived(
    /^[\s -~¢£¥§©°±¶×÷‘’“”•…–—™\p{Script=Hangul}\p{Extended_Pictographic}\u200d\ufe0f]*$/u.test(card.message + card.to)
      ? "pen"
      : "any",
  );
  /** A longer message is written smaller. A line that isn't full counts as one. */
  const lines = $derived(
    card.message.split("\n").reduce((lines, line) => lines + Math.ceil((line.length + 1) / 26), 0),
  );
  const size = $derived(lines <= 8 ? "large" : lines <= 12 ? "medium" : "small");
</script>

<div class="postcard-back {hand} {size}" data-colors={card.trip.look.colors}>
  <div class="sides">
    <div class="message">
      {#if card.message}<p>{card.message}</p>{/if}
    </div>
    <div class="postage">
      <p class="spoken">{spoken}.</p>
      <!-- Everything that is drawn stays inside this box. -->
      <svg class="postmark" aria-hidden="true" viewBox="0 0 180 100">
        <g transform="rotate(-6 50 50)">
          <circle cx="50" cy="50" r="46" stroke-width="2.6" />
          <circle cx="50" cy="50" r="28" stroke-width="1.8" />
          <path id="{id}-arc" d="M19.8 62.8a32.8 32.8 0 1 1 60.4 0" stroke="none" />
          <text class="town" font-size={Math.min(10.5, 112 / name.length)}>
            <textPath href="#{id}-arc" startOffset="50%">{name.toUpperCase()}</textPath>
          </text>
          <text x="50" y={stamped[1] ? 48.5 : 54}>{stamped[0]}</text>
          <text x="50" y="61">{stamped[1]}</text>
        </g>
        <g stroke-width="2.4">
          {#each [26, 36.5, 47, 57.5, 68] as y, i}
            <path d="M{[95, 98, 99, 98, 95][i]} {y}q11-9 21 0t21 0t21 0t18-3" />
          {/each}
        </g>
      </svg>
      <div class="shadow" aria-hidden="true">
        <div class="stamp">
          <div class="picture">
            <Background background={card.trip.look.background} />
            <span class="number">{card.days.length || ""}</span>
          </div>
          <span class={["name", { long: name.length > 11 }]}>{name}</span>
        </div>
      </div>
    </div>
    <p class="to">
      {#if card.to}<span class="spoken">To: </span>{card.to}{/if}
    </p>
  </div>
</div>

<style>
  .postcard-back {
    /* What is written is large enough to read on any card, and grows with a large one. */
    --written: max(1.35rem, 5.4cqw);

    container-type: inline-size;
    display: grid;
    aspect-ratio: 1.46;
    background: var(--light);
    color: var(--deep);
    box-shadow: var(--shadow);
  }

  .sides {
    display: grid;
    grid-template: "message postage" auto "message to" 1fr / 1fr 0.82fr;
    column-gap: 8cqw;
    min-width: 0;
    padding: 5.5cqw;
  }

  p {
    margin: 0;
    font-family: var(--hand);
    font-size: var(--written);
    white-space: pre-line;
    overflow-wrap: anywhere;
  }

  .message {
    position: relative;
    grid-area: message;
  }

  /* The line down the middle. */
  .message::after {
    content: "";
    position: absolute;
    inset: 0 -4cqw 0 auto;
    border-right: 2px solid var(--rule);
  }

  .message p {
    line-height: 1.32;
  }

  .sides {
    --rule: color-mix(in srgb, var(--ground) 45%, var(--light));
  }

  .medium .message p {
    font-size: max(1.25rem, 4.3cqw);
  }

  .small .message p {
    font-size: max(1.2rem, 3.6cqw);
    line-height: 1.22;
  }

  /* It is wider and taller than the pen's. */
  .any p {
    font-family: var(--any-hand);
    font-size: calc(var(--written) * 0.7);
    line-height: 1.6;
  }

  .any.medium .message p {
    font-size: max(0.9rem, 3.1cqw);
  }

  .any.small .message p {
    font-size: max(0.85rem, 2.5cqw);
    line-height: 1.5;
  }

  .postage {
    position: relative;
    grid-area: postage;
    display: flex;
    justify-content: end;
    align-items: start;
    min-height: 19cqw;
  }

  .postmark {
    position: relative;
    z-index: 1;
    flex: none;
    width: 27.5cqw;
    margin: 2.6cqw -7.4cqw 0 0;
    fill: none;
    stroke: var(--deep);
    stroke-linecap: round;
  }

  .postmark text {
    fill: var(--deep);
    stroke: none;
    font: 700 10.5px var(--text);
    text-anchor: middle;
  }

  .postmark .town {
    font-size: inherit;
    letter-spacing: 0.08em;
  }

  .shadow {
    filter: drop-shadow(0 1px 2px rgb(0 0 0 / 0.35));
  }

  .stamp {
    --tooth: 1.8cqw;

    display: grid;
    grid-template-rows: auto 1fr;
    width: calc(8 * var(--tooth));
    height: calc(10 * var(--tooth));
    padding: 1.35cqw 1.35cqw 0.9cqw;
    background: #fff;
    text-align: center;
    /* Holes along every edge, as many as fit. */
    mask:
      radial-gradient(circle, transparent 32%, #000 34%) calc(var(--tooth) / -2) calc(var(--tooth) / -2) / var(--tooth)
        var(--tooth),
      linear-gradient(#000 0 0) center / calc(100% - var(--tooth)) calc(100% - var(--tooth)) no-repeat;
  }

  .picture {
    position: relative;
    display: grid;
    place-items: center;
    overflow: hidden;
    aspect-ratio: 1;
  }

  .number {
    position: relative;
    display: grid;
    place-items: center;
    width: 7.2cqw;
    height: 7.2cqw;
    border-radius: 50%;
    background: var(--shape);
    font: 4.4cqw / 1 var(--lettering);
  }

  .name {
    display: grid;
    align-items: center;
    font: 1.95cqw / 1.05 var(--lettering);
    overflow-wrap: anywhere;
  }

  .name.long {
    font-size: 1.4cqw;
  }

  .to {
    --line: 1.62em;

    grid-area: to;
    align-self: end;
    min-height: calc(3 * var(--line));
    /* A line under each, however many there are. */
    background: repeating-linear-gradient(
      transparent 0 calc(var(--line) - 2px),
      var(--rule) calc(var(--line) - 2px) var(--line)
    );
    line-height: var(--line);
  }

  .any .to {
    line-height: var(--line);
  }

  @container (max-width: 27rem) {
    .sides {
      grid-template: "postage" "message" 1fr "to" / 1fr;
      row-gap: 1rem;
      padding: 1rem;
    }

    .message::after {
      display: none;
    }

    .postage {
      zoom: 1.7;
    }
  }
</style>
