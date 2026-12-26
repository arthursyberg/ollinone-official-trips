<!-- Whose work Trips is made with, as their licenses ask. -->
<script lang="ts">
  import Page from "../parts/Page.svelte";

  /** Each license comes with the font's package, and is loaded once someone opens it. */
  const fonts = [
    {
      name: "Bowlby One",
      by: "Vernon Adams",
      license: "SIL Open Font License 1.1",
      text: () => import("@fontsource/bowlby-one/LICENSE?raw"),
    },
    {
      name: "Yellowtail",
      by: "Astigmatic",
      license: "Apache License 2.0",
      text: () => import("@fontsource/yellowtail/LICENSE?raw"),
    },
    {
      name: "Figtree",
      by: "the Figtree Project Authors",
      license: "SIL Open Font License 1.1",
      text: () => import("@fontsource-variable/figtree/LICENSE?raw"),
    },
    {
      name: "Be Vietnam Pro",
      by: "the Be Vietnam Pro Project Authors",
      license: "SIL Open Font License 1.1",
      text: () => import("@fontsource/be-vietnam-pro/LICENSE?raw"),
    },
    {
      name: "Nanum Pen Script",
      by: "NHN Corporation",
      license: "SIL Open Font License 1.1",
      text: () => import("@fontsource/nanum-pen-script/LICENSE?raw"),
    },
    {
      name: "Playpen Sans",
      by: "the Playpen Sans Project Authors",
      license: "SIL Open Font License 1.1",
      text: () => import("@fontsource/playpen-sans/LICENSE?raw"),
    },
  ];
  /** Those of the itinerary PDF only, which come from fonts/. */
  const pdfFonts = [
    {
      name: "Noto Sans and Noto Emoji",
      by: "Google, Adobe and the Noto Project Authors",
      license: "SIL Open Font License 1.1",
      text: () => import("../../../fonts/licenses/Noto.txt?raw"),
    },
  ];
  let opened = $state<Record<string, string>>({});
</script>

<Page title="About Trips">
  <div class="about">
    <h1>About Trips</h1>
    <p>
      Trips keeps everything on this Hub and asks no other address for anything. When you tap an address, your map app
      learns that one address, and nothing else.
    </p>

    <h2>Towns</h2>
    <p>
      The list of towns and postcodes is made from data by
      <a href="https://www.geonames.org" target="_blank" rel="noreferrer">GeoNames</a>, licensed under
      <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noreferrer">CC BY 4.0</a>. It was
      shortened to what Trips needs.
    </p>

    <h2>Map</h2>
    <p>
      Made with <a href="https://www.naturalearthdata.com" target="_blank" rel="noreferrer">Natural Earth</a>: its
      coastlines, borders, roads, railways, rivers and lakes, which are free for everyone.
    </p>

    <h2>Itinerary PDF</h2>
    <p>
      Set with <a href="https://typst.app/open-source/" target="_blank" rel="noreferrer">Typst</a>, licensed under
      <a href="https://www.apache.org/licenses/LICENSE-2.0" target="_blank" rel="noreferrer">Apache License 2.0</a>. It
      runs inside Trips, on this Hub.
    </p>

    <h2>Fonts</h2>
    <ul class="rows">
      {#each [...fonts, ...pdfFonts] as { name, by, license, text } (name)}
        <li>
          <strong>{name}</strong> by {by}
          <details
            ontoggle={async ({ currentTarget }) => {
              if (currentTarget.open) opened[name] ??= (await text()).default;
            }}
          >
            <summary>{license}<span class="spoken"> of {name}</span></summary>
            <!-- svelte-ignore a11y_no_noninteractive_tabindex (so that the keyboard can scroll it) -->
            <pre tabindex="0" role="region" aria-label="License of {name}">{opened[name] ?? ""}</pre>
          </details>
        </li>
      {/each}
    </ul>
  </div>
</Page>

<style>
  .about {
    max-width: 44rem;
  }

  h2 {
    margin-top: 2rem;
  }

  p a {
    /* Room for a finger, without pulling the lines apart. */
    padding-block: 0.6rem;
  }

  summary {
    display: list-item;
    min-height: 2.75rem;
    padding-block: 0.6rem;
    cursor: pointer;
  }

  pre {
    overflow: auto;
    max-height: 24rem;
    margin: 0;
    padding: 1rem;
    border-radius: var(--round);
    background: var(--panel);
    font: 0.9rem / 1.5 var(--text);
    white-space: pre-wrap;
  }
</style>
