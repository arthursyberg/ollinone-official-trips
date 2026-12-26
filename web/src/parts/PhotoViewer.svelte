<!--
  A photo as large as the screen, and the others one step away: with the
  buttons, the arrow keys or a swipe. Escape and the cross close it.
-->
<script module lang="ts">
  export interface ShownPhoto {
    id: string;
    src: string;
    /** What it shows, for someone who can't see it. */
    alt: string;
    /** What stands under it. */
    caption: string;
    width: number;
    height: number;
  }
</script>

<script lang="ts">
  import Icon from "./Icon.svelte";
  import Problem from "./Problem.svelte";

  /** `shown` is the id of the photo that is open, or `undefined` for none. */
  let { photos, shown = $bindable() }: { photos: ShownPhoto[]; shown: string | undefined } = $props();

  /** How far a finger moves for a swipe, in pixels. */
  const SWIPE = 48;

  let dialog = $state<HTMLDialogElement>();
  const index = $derived(photos.findIndex(({ id }) => id === shown));
  const photo = $derived(photos[index]);
  const isOpen = $derived(!!photo);

  $effect(() => {
    if (!isOpen || !dialog) return;
    const opener = document.activeElement;
    dialog.showModal();
    return () => (opener as HTMLElement | null)?.focus();
  });
  // Someone may remove the photo while it is open.
  $effect(() => {
    if (shown && !photo) shown = undefined;
  });
  // The next ones are there before anyone asks for them.
  $effect(() => {
    for (const near of [photos[index + 1], photos[index - 1]]) if (photo && near) new Image().src = near.src;
  });

  /** The photo that couldn't be loaded, if it is the one that is open. */
  let lost = $state("");

  /** Also for `cancel`, as `close` comes only after someone may have opened a photo again. */
  const close = () => (shown = undefined);
  const step = (by: -1 | 1) => (shown = photos[index + by]?.id ?? shown);

  let from: { id: number; x: number; y: number } | undefined;
  function swipe({ pointerId, clientX, clientY }: PointerEvent) {
    if (!from || from.id !== pointerId) return;
    const [x, y] = [clientX - from.x, clientY - from.y];
    from = undefined;
    // Someone who zoomed in is moving the photo.
    if (Math.abs(x) > SWIPE && Math.abs(x) > Math.abs(y) && (visualViewport?.scale ?? 1) < 1.05) step(x < 0 ? 1 : -1);
  }
</script>

<svelte:window
  onkeydown={({ key }) => {
    if (!photo) return;
    if (key === "ArrowRight") step(1);
    if (key === "ArrowLeft") step(-1);
  }}
/>

{#if photo}
  <dialog bind:this={dialog} aria-label="Photo {index + 1} of {photos.length}" oncancel={close} onclose={close}>
    <!-- svelte-ignore a11y_no_static_element_interactions (the buttons and keys do the same) -->
    <div
      class="photo-area"
      onpointerdown={({ pointerId, isPrimary, clientX, clientY }) =>
        (from = isPrimary ? { id: pointerId, x: clientX, y: clientY } : undefined)}
      onpointerup={swipe}
      onpointercancel={() => (from = undefined)}
    >
      {#if lost === photo.id}
        <div class="lost"><Problem retry={() => (lost = "")}>This photo couldn’t be loaded.</Problem></div>
      {:else}
        {#key photo.id}
          <img
            src={photo.src}
            alt={photo.alt}
            width={photo.width}
            height={photo.height}
            draggable="false"
            onerror={() => (lost = shown!)}
          />
        {/key}
      {/if}
    </div>
    <footer>
      <button class="bare" aria-label="Previous photo" aria-disabled={index === 0} onclick={() => step(-1)}>
        <Icon name="left" />
      </button>
      <div class="words">
        <p>{photo.caption}</p>
        <p role="status">{index + 1} of {photos.length}</p>
      </div>
      <button class="bare" aria-label="Next photo" aria-disabled={index === photos.length - 1} onclick={() => step(1)}>
        <Icon name="right" />
      </button>
    </footer>
    <button class="close" aria-label="Close" onclick={close}><Icon name="close" /></button>
  </dialog>
{/if}

<style>
  dialog {
    width: 100vw;
    max-width: none;
    height: 100dvh;
    max-height: none;
    padding: 0;
    border: 0;
    background: var(--deep);
    color: var(--light);
  }

  dialog:open {
    display: flex;
    flex-direction: column;
  }

  .photo-area {
    flex: 1;
    min-height: 0;
    touch-action: pan-y pinch-zoom;
    user-select: none;
  }

  img {
    display: block;
    width: 100%;
    height: 100%;
    object-fit: contain;
  }

  /* Below the cross. */
  .lost {
    padding: 5rem 1rem 1rem;
  }

  footer {
    display: flex;
    flex: none;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.4rem 0.75rem;
  }

  footer button {
    flex: none;
    font-size: 1.3rem;
  }

  [aria-disabled="true"] {
    opacity: 0.4;
    cursor: default;
  }

  .words {
    min-width: 0;
    text-align: center;
  }

  p {
    margin: 0;
    font-size: 1rem;
  }

  .close {
    position: absolute;
    top: 0.75rem;
    right: 0.75rem;
    padding: 0.5rem;
    border-color: var(--light);
  }

  :focus-visible {
    outline-color: var(--light);
    box-shadow: 0 0 0 2px var(--deep);
  }
</style>
