//! Brings the database up to date at start, from any earlier version.

use std::{sync::Arc, time::Duration};

use sqlx::migrate::MigrateError;
use tokio::time;

use crate::app::App;

/// Waits for the database, which may start later than Trips, and runs the
/// migrations in `migrations/`. Fails only if one of them does.
pub async fn migrate(app: Arc<App>) -> anyhow::Result<()> {
    loop {
        match sqlx::migrate!().run(&app.database).await {
            Ok(()) => break,
            Err(MigrateError::Execute(error)) if is_away(&error) => {
                tracing::warn!("waiting for the database: {error}");
                time::sleep(Duration::from_secs(1)).await;
            }
            Err(error) => return Err(error.into()),
        }
    }
    app.started();
    tracing::info!("the database is up to date");
    Ok(())
}

fn is_away(error: &sqlx::Error) -> bool {
    match error {
        sqlx::Error::Io(_) | sqlx::Error::PoolTimedOut => true,
        // cannot_connect_now: PostgreSQL is still starting.
        sqlx::Error::Database(error) => error.code().as_deref() == Some("57P03"),
        _ => false,
    }
}
