<script module lang="ts">
  /** Lines on a square of 24. */
  const icons = {
    up: "m6 15 6-6 6 6",
    down: "m6 9 6 6 6-6",
    left: "m15 6-6 6 6 6",
    right: "m9 6 6 6-6 6",
    more: "M5 12h.01M12 12h.01M19 12h.01",
    grip: "M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01",
    close: "m6 6 12 12M18 6 6 18",
    plus: "M12 5v14M5 12h14",
    minus: "M5 12h14",
    out: "M7 17 17 7M8 7h9v9",
    file: "M6 3h8l4 4v14H6zM14 3v4h4",
    today: "M4 6h16M4 12h10M4 18h13",
    plan: "M4 6h16v14H4zM4 11h16M8 3v4M16 3v4",
    ticket: "M4 7h16v3.5a1.5 1.5 0 0 0 0 3V17H4v-3.5a1.5 1.5 0 0 0 0-3zM14 7v10",
    pencil: "m4 20 1-5L16 4l4 4L9 19z",
    map: "m3 6 6-2 6 2 6-2v14l-6 2-6-2-6 2zM9 4v14M15 6v14",
    postcard: "M3 5h18v14H3zM12 9v6M16 8h2v3h-2z",
  };
</script>

<!-- A small picture of what a button does. The button says it in words too, or has an `aria-label`. -->
<script lang="ts">
  let { name }: { name: keyof typeof icons } = $props();
</script>

<svg aria-hidden="true" viewBox="0 0 24 24" class={{ dots: name === "more" || name === "grip" }}>
  <path d={icons[name]} />
</svg>

<style>
  svg {
    flex: none;
    width: 1.35em;
    height: 1.35em;
    fill: none;
    stroke: currentColor;
    stroke-width: 2;
    stroke-linecap: round;
    stroke-linejoin: round;
  }

  .dots {
    stroke-width: 3;
  }
</style>
