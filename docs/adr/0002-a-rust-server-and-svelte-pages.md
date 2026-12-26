# A Rust server and Svelte pages

The server is Rust (Axum, Tokio and SQLx on the Hub's PostgreSQL) and makes the itinerary PDF itself with Typst. The pages are Svelte 5 with TypeScript, built by Vite. We wanted a fast, current stack that sends little to the browser and runs light on a household machine. The cost is that Trips shares no code with the Hub, which is Go and React, or with Calendar, which is TypeScript and React.

## Considered Options

- **Calendar's stack: TypeScript, Hono and React.** Rejected: the same small page weighed 69 KB compressed in React and 25 KB in Svelte.
- **A Go server, like the Hub.** It would have shared the Hub's sign-in library. Rejected in favour of Rust, which also has Typst for the PDF.
- **Rust pages too, with Leptos or another WebAssembly framework.** Rejected: maps, drag and drop and photo handling lean on browser features and JavaScript libraries, and Rust in the browser would reach them only through JavaScript anyway.
