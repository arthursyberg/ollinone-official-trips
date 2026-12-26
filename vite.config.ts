import { svelte } from "@sveltejs/vite-plugin-svelte";
import { defineConfig } from "vite";

export default defineConfig({
  root: "web",
  plugins: [svelte()],
  build: {
    // The content security policy allows no `data:` addresses.
    assetsInlineLimit: 0,
    emptyOutDir: true,
  },
});
