<script lang="ts">
  import Page from "../parts/Page.svelte";

  let { title = "There’s nothing here" }: { title?: string } = $props();
</script>

<Page title="Not found">
  <h1>{title}</h1>
  <p>It may have been deleted, or you may not have access to it.</p>
  <p><a class="button" href="/">All trips</a></p>
</Page>
