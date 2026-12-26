#!/usr/bin/env bash
# Builds Trips' image and runs every test against it, which is what CI does.
#
#   scripts/test-image.sh                  # every test
#   scripts/test-image.sh sign-in          # extra arguments go to Playwright
#
# It builds two: the one that ships, and one whose clock the tests can set.
# DOCKER_BUILD_OPTIONS are passed on to `docker build`, for a proxy for example.
set -euo pipefail
cd "$(dirname "$0")/.."

export TRIPS_IMAGE="${TRIPS_IMAGE:-trips:test}" TRIPS_RELEASE_IMAGE="${TRIPS_RELEASE_IMAGE:-trips:release}"
build() {
  # shellcheck disable=SC2086 # several options in one variable
  docker build --platform linux/amd64 ${DOCKER_BUILD_OPTIONS:-} "$@" .
}
build --tag "$TRIPS_RELEASE_IMAGE"
build --tag "$TRIPS_IMAGE" --build-arg FEATURES=test-clock

npx playwright test "$@"
