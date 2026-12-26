//! What Trips is made of, and which of its routes need a session.

use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

use axum::{Router, middleware};
use sqlx::{PgPool, postgres::PgPoolOptions};
use tower_http::compression::CompressionLayer;

use crate::{
    clock::Clock,
    config::Config,
    files::BeingWritten,
    guard,
    hub::Hub,
    live::{self, Live},
    photo::Darkroom,
    printer::Printer,
    routes,
    sessions::Sessions,
};

/// Everything a route may need.
pub struct App {
    pub config: Config,
    pub clock: Arc<Clock>,
    pub database: PgPool,
    pub darkroom: Darkroom,
    pub printer: Printer,
    pub being_written: BeingWritten,
    pub hub: Arc<Hub>,
    pub live: Arc<Live>,
    pub sessions: Arc<Sessions>,
    started: AtomicBool,
}

impl App {
    pub fn new(config: Config) -> anyhow::Result<Self> {
        // Connects when first used: the database may start later than Trips.
        let database = PgPoolOptions::new()
            .max_connections(10)
            .connect_lazy(&config.database_url)?;
        let clock = Arc::new(Clock::default());
        let hub = Arc::new(Hub::new(&config)?);
        let live = Live::new();
        Ok(Self {
            sessions: Sessions::new(database.clone(), hub.clone(), clock.clone(), live.clone()),
            printer: Printer::new(&config.fonts),
            config,
            clock,
            database,
            darkroom: Darkroom::default(),
            being_written: BeingWritten::default(),
            hub,
            live,
            started: AtomicBool::new(false),
        })
    }

    pub fn started(&self) {
        self.started.store(true, Ordering::Release);
    }

    pub fn has_started(&self) -> bool {
        self.started.load(Ordering::Acquire)
    }
}

pub fn router(app: Arc<App>) -> Router {
    let changes = middleware::from_fn_with_state(app.clone(), live::changes);
    let session = middleware::from_fn_with_state(app.clone(), guard::session);
    let own_pages = middleware::from_fn_with_state(app.clone(), guard::own_pages);
    let started = middleware::from_fn_with_state(app.clone(), guard::started);

    // A new route goes here, behind the session.
    let signed_in = Router::new()
        .merge(routes::me::routes())
        .merge(routes::booking_files::routes())
        .merge(routes::bookings::routes())
        .merge(routes::days::routes())
        .merge(routes::deleted::routes())
        .merge(routes::events::routes())
        .merge(routes::itinerary::routes())
        .merge(routes::journal::routes())
        .merge(routes::map::routes())
        .merge(routes::pages::routes())
        .merge(routes::people::routes())
        .merge(routes::photos::routes())
        .merge(routes::postcards::routes())
        .merge(routes::stops::routes())
        .merge(routes::towns::routes())
        .merge(routes::trips::routes())
        .layer(changes)
        .layer(session);

    // Anyone on the internet reaches these. The spec has the whole list, so
    // ask the maintainer before adding one.
    let open = Router::new()
        .merge(routes::auth::routes())
        .merge(routes::pages::open_routes(&app.config));

    // These aren't for browsers, so they don't come from a page.
    let machines = Router::new()
        .merge(routes::health::routes())
        .merge(routes::notices::routes());
    #[cfg(feature = "test-clock")]
    let machines = machines
        .merge(routes::test_clock::routes())
        .merge(routes::test_files::routes());

    signed_in
        .merge(open)
        .layer(own_pages)
        .merge(machines)
        .layer(started)
        .layer(middleware::from_fn(guard::headers))
        .layer(CompressionLayer::new())
        .with_state(app)
}
