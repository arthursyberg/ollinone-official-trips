<!--
  Some out of many photos, in the order they are chosen: each shows its place.
  The photos are small pictures, and those far down load once they are near.
-->
<script lang="ts">
  interface Props {
    label: string;
    photos: { id: string; src: string; alt: string }[];
    /** The ids of those that are chosen, in order. */
    chosen: string[];
    /** How many there is room for. */
    most?: number;
    /** What to say once there are that many. */
    full?: string;
  }
  let { label, photos, chosen = $bindable(), most = Infinity, full = "" }: Props = $props();

  const id = $props.id();
  /** Someone may have removed one meanwhile. */
  const there = $derived(chosen.filter((id) => photos.some((photo) => photo.id === id)));
  const isFull = $derived(there.length >= most);

  const toggle = (id: string) => (chosen = there.includes(id) ? there.filter((other) => other !== id) : [...there, id]);
</script>

<div role="group" aria-labelledby={id}>
  <p {id}>{label}</p>
  <p class="quiet" role="status">{isFull ? full : ""}</p>
  <ul>
    {#each photos.map((photo) => ({ ...photo, place: there.indexOf(photo.id) + 1 })) as { id, src, alt, place } (id)}
      <li>
        <label class={{ chosen: place, left: isFull && !place }}>
          <input type="checkbox" checked={place > 0} disabled={isFull && !place} onchange={() => toggle(id)} />
          <img {src} {alt} loading="lazy" />
          {#if place}<span class="place"><span class="spoken">Number </span>{place}</span>{/if}
        </label>
      </li>
    {/each}
  </ul>
</div>

<style>
  p {
    margin: 0 0 0.35rem;
    font-size: 1rem;
  }

  ul {
    display: grid;
    grid-template-columns: repeat(auto-fill, minmax(6rem, 1fr));
    gap: 0.6rem;
    margin: 0.6rem 0 0;
    padding: 0;
    list-style: none;
  }

  label {
    position: relative;
    display: block;
    cursor: pointer;
  }

  /* Over the whole photo, so that touching it anywhere is touching the box. */
  input {
    position: absolute;
    z-index: 1;
    inset: 0;
    width: 100%;
    height: 100%;
    margin: 0;
    opacity: 0;
    cursor: inherit;
  }

  img {
    display: block;
    width: 100%;
    aspect-ratio: 1;
    border: 3px solid var(--paper);
    border-radius: var(--round);
    box-shadow: 0 0 0 1px var(--line);
    background: var(--panel);
    object-fit: cover;
  }

  .chosen img {
    border-color: var(--deep);
  }

  .left {
    cursor: not-allowed;
  }

  .left img {
    opacity: 0.55;
  }

  .place {
    position: absolute;
    top: 0.4rem;
    right: 0.4rem;
    min-width: 1.75rem;
    padding: 0 0.4rem;
    border-radius: 1rem;
    background: var(--deep);
    color: var(--light);
    font-weight: 700;
    line-height: 1.75rem;
    text-align: center;
  }

  input:focus-visible ~ img {
    outline: 3px solid var(--deep);
    outline-offset: 2px;
  }
</style>
