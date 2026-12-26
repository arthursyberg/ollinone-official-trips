# Trips' one image ("web" in apps/trips/ollinone.yaml). The Hub runs it as
# this USER with a read-only root, /tmp in memory, every capability dropped,
# and kills it 10 s after SIGTERM.

FROM node:22-alpine AS pages
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci
COPY vite.config.ts ./
COPY apps apps
COPY web web
# The About page shows them.
COPY fonts/licenses fonts/licenses
ARG FEATURES=""
RUN npm run build -- ${FEATURES:+--mode test}

FROM rust:1.100-alpine AS server
WORKDIR /src
COPY Cargo.toml Cargo.lock build.rs ./
# The list of towns, which changes rarely too.
COPY towns towns
# Only the dependencies, so that a change to Trips doesn't build them again.
RUN mkdir src migrations && echo 'fn main() {}' > src/main.rs && cargo build --release --locked && rm -r src
COPY migrations migrations
COPY map map
COPY src src
# Test images only: `test-clock` lets anyone set the clock, and the pages above
# then include web/src/test. Empty in every released image.
ARG FEATURES=""
RUN touch build.rs src/main.rs && cargo build --release --locked --features "$FEATURES"

# With the time of the checkout on them, they would be a new layer in each release.
FROM alpine:3.24 AS fonts
COPY fonts /fonts
RUN find /fonts -exec touch -d @0 {} +

FROM alpine:3.24
# For the itinerary PDF. A layer that is the same in every release, so that an
# update doesn't download these 34 MB again: in /app it would have its time.
COPY --from=fonts /fonts /fonts
WORKDIR /app
ENV PORT=8080 TRIPS_PAGES=/app/pages TRIPS_FONTS=/fonts TRIPS_FILES=/var/lib/trips/files
COPY --from=server /src/target/release/trips ./
COPY --from=pages /src/web/dist pages
# The Hub's file storage starts as a copy of this folder, owner included.
RUN install -d -o 65534 -g 65534 -m 700 /var/lib/trips/files
USER 65534:65534
EXPOSE 8080
CMD ["/app/trips"]
