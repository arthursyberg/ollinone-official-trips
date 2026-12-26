//! Trips, an App for OllinOne Hubs. `app.rs` has the map of its routes.

mod access;
mod app;
mod bare;
mod bookings;
mod clock;
mod config;
mod database;
mod erasing;
mod error;
mod files;
mod guard;
mod hub;
mod input;
mod itinerary;
mod letters;
mod live;
mod look;
mod once;
mod order;
mod photo;
mod plan;
mod postcards;
mod printer;
mod route;
mod routes;
mod sessions;
mod today;
mod town;
mod users;

use std::{sync::Arc, time::Duration};

use anyhow::Context;
use tokio::{net::TcpListener, signal::unix, time};
use tracing_subscriber::EnvFilter;

use crate::{app::App, config::Config};

/// The Hub kills a container 10 seconds after asking it to stop.
const STOPPING: Duration = Duration::from_secs(8);

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let level = EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info"));
    tracing_subscriber::fmt().with_ansi(false).with_env_filter(level).init();

    let config = Config::from_environment()?;
    config.check_files()?;
    let listener = TcpListener::bind(("0.0.0.0", config.port)).await?;
    tracing::info!("listening on port {}", config.port);
    let app = Arc::new(App::new(config)?);

    // Answers at once, and is healthy once the database is up to date. If that
    // fails, exiting makes the Hub put the earlier version and its data back.
    let migrated = tokio::spawn({
        let app = app.clone();
        async move {
            database::migrate(app.clone()).await?;
            tokio::spawn(erasing::keep_erasing(app));
            anyhow::Ok(())
        }
    });
    let (stop, stopping) = tokio::sync::oneshot::channel();
    let server = axum::serve(listener, app::router(app.clone())).with_graceful_shutdown(async {
        stopping.await.ok();
    });
    let mut server = tokio::spawn(server.into_future());

    tokio::select! {
        result = &mut server => return Ok(result??),
        result = async { match migrated.await { Ok(Ok(())) => std::future::pending().await, failed => failed } } => {
            return result?.context("updating the database");
        }
        () = asked_to_stop() => {}
    }
    stop.send(()).ok();
    app.live.stop();
    // Whatever is still open by then is cut off.
    time::timeout(STOPPING, server).await.ok();
    Ok(())
}

async fn asked_to_stop() {
    let mut terminate = unix::signal(unix::SignalKind::terminate()).expect("listening for SIGTERM");
    tokio::select! {
        _ = terminate.recv() => {}
        _ = tokio::signal::ctrl_c() => {}
    }
}
