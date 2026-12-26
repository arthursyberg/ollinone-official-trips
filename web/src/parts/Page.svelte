<!--
  What every page stands in: its title, the bar on top, and for a Trip its name
  in giant letters on its background, with buttons and tabs. The whole page
  wears the Look, and Coral without one.

  Inside, `name` is the page's <h1>. A page without it writes its own.
-->
<script module lang="ts">
  /** The page that dressed <html> last. */
  let dresser: object;
</script>

<script lang="ts">
  import type { Snippet } from "svelte";
  import { outsideTrips, type Look } from "../look.ts";
  import { came } from "../router.svelte.ts";
  import { places as everywhere, type Link } from "../places.ts";
  import Background from "./Background.svelte";
  import Header from "./Header.svelte";
  import Lettering from "./Lettering.svelte";
  import Tabs from "./Tabs.svelte";

  interface Props {
    /** For the browser's tab. */
    title: string;
    look?: Look;
    name?: string;
    photos?: string[];
    /** Written over the name, such as "Today in". */
    above?: string;
    /** For a phone in one hand: the tabs are at the bottom, and the name is plain and takes less room. */
    low?: boolean;
    /** For a Keepsake: the name is as large as the page is wide, and the page under it is dark. */
    grand?: boolean;
    /** What the tabs belong to, if that isn't the name. */
    tabsOf?: string;
    /** Beside the name, or in the bar on top if there is none. */
    actions?: Snippet;
    tabs?: Link[];
    places?: Link[];
    children: Snippet;
  }
  let {
    title,
    look = outsideTrips,
    name,
    photos,
    above,
    low = false,
    grand = false,
    tabsOf = name,
    actions,
    tabs,
    places = everywhere,
    children,
  }: Props = $props();

  let main: HTMLElement;
  // The link that led here is gone with its page. A screen reader goes on from here, and so does the keyboard.
  $effect(() => {
    if (came.byLink && document.activeElement === document.body) main.focus({ preventScroll: true });
  });

  // On <html>, so that dialogs and the space around the page wear it too.
  $effect.pre(() => {
    const me = (dresser = {});
    document.documentElement.dataset.colors = look.colors;
    return () => {
      // The next page may be here before this one goes.
      if (dresser === me) document.documentElement.dataset.colors = outsideTrips.colors;
    };
  });
</script>

<svelte:head><title>{title === "Trips" ? title : `${title} · Trips`}</title></svelte:head>

<Header {places} action={name ? undefined : actions} />
<main id="content" tabindex="-1" aria-label={title} class={{ grand }} bind:this={main}>
  {#if name}
    <div class="banner">
      <Background background={look.background} />
      <div class="front">
        <h1>
          <Lettering {name} {photos} {above} plain={low} centered={grand} room={low ? 2.4 : grand ? 1.3 : undefined} />
        </h1>
        {#if actions}<div class="buttons">{@render actions()}</div>{/if}
      </div>
      {#if tabs}<Tabs label={tabsOf!} {tabs} {low} />{/if}
    </div>
  {/if}
  <div class={["content", { deep: grand }]}>{@render children()}</div>
</main>

<style>
  main {
    outline: none;
  }

  .banner {
    position: relative;
    overflow: hidden;
  }

  .front {
    position: relative;
    display: flex;
    flex-wrap: wrap;
    align-items: end;
    gap: 1rem 2rem;
    padding: 0.25rem var(--edge) 0.6rem;
  }

  h1 {
    flex: 1 1 24rem;
    min-width: 0;
    margin: 0;
    font-size: clamp(6rem, 8vw, 7.5rem);
  }

  .content {
    padding: 2rem var(--edge) 4rem;
  }

  @media (max-width: 34rem) {
    h1 {
      flex-basis: 100%;
    }
  }

  .grand {
    /* The open tab joins the page under it. */
    --page: var(--deep);
    --on-page: var(--light);
  }

  .grand .front {
    display: block;
    padding-block: clamp(0.5rem, 3vw, 3.5rem) clamp(1.75rem, 5vw, 5.5rem);
  }

  .grand h1 {
    width: min(100%, 70rem + 10vw);
    margin-inline: auto;
    font-size: clamp(5rem, min(27vw, 42svh), 9rem + 10vw);
  }

  /* So that nothing light shows under a short one. */
  :global(:root:has(main.grand)) {
    background: var(--deep);
  }
</style>
