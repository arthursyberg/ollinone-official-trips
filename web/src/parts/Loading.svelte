<!-- Stands where something will be. It shows nothing at first, because most things come at once. -->
<p role="status">Loading…</p>

<style>
  p {
    padding: 2rem 0;
    color: var(--quiet);
    animation: appear 0.2s 0.6s both;
  }

  @keyframes appear {
    from {
      visibility: hidden;
      opacity: 0;
    }
  }
</style>
