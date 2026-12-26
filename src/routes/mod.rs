//! One module for each group of routes. Each has a `routes()` that `app.rs`
//! puts behind the session. Every route also gets a line in
//! test/permissions.spec.ts, which fails without it.

pub mod auth;
pub mod booking_files;
pub mod bookings;
pub mod days;
pub mod deleted;
pub mod events;
pub mod health;
pub mod itinerary;
pub mod journal;
pub mod map;
pub mod me;
pub mod notices;
pub mod pages;
pub mod people;
pub mod photos;
pub mod postcards;
pub mod stops;
#[cfg(feature = "test-clock")]
pub mod test_clock;
#[cfg(feature = "test-clock")]
pub mod test_files;
pub mod towns;
pub mod trips;
