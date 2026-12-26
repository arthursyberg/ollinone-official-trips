//! What Trips erases for good: Trips deleted long ago, and what was only a
//! deleted User's. Whatever belongs to a
//! Trip goes with it: rows by `ON DELETE CASCADE`, and files with the Trip's
//! folder in `src/files.rs`.

use std::{sync::Arc, time::Duration};

use chrono::TimeDelta;
use tokio::time;

use crate::{app::App, files};

/// How long a deleted Trip can be brought back.
pub const KEPT: TimeDelta = TimeDelta::days(30);

/// Asking is cheap, and this way a Trip is gone within the hour, and a
/// failure soon made up for.
const EVERY: Duration = Duration::from_secs(60 * 60);

/// Erases what is due, now and from now on.
pub async fn keep_erasing(app: Arc<App>) {
    loop {
        if let Err(error) = old_trips(&app).await {
            tracing::error!("erasing deleted Trips: {error:#}");
        }
        if let Err(error) = old_keys(&app).await {
            tracing::error!("erasing old keys: {error:#}");
        }
        tokio::select! {
            () = time::sleep(EVERY) => {}
            () = app.clock.moved() => {}
        }
    }
}

/// User Deletion: passes on the Trips that someone else can see, and erases
/// everything else of this User's. Until it succeeds nothing has changed, but
/// for files that may be left over, and the Hub sends the notice again. For
/// someone who is already gone it succeeds.
pub async fn user(app: &App, id: &str) -> anyhow::Result<()> {
    let mut changes = app.database.begin().await?;
    // One at a time, or a Trip could pass to someone being erased just then.
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext('User Deletion'))")
        .execute(&mut *changes)
        .await?;
    // Nobody may change who sees these Trips meanwhile.
    sqlx::query("SELECT FROM trips WHERE owner_id = $1 ORDER BY id FOR UPDATE")
        .bind(id)
        .execute(&mut *changes)
        .await?;
    // To the longest-standing Editor, else the longest-standing Viewer the
    // Owner named, else whoever first opened Trips. Nobody is in the view for
    // a deleted Trip.
    sqlx::query(
        "WITH heirs AS (
             SELECT DISTINCT ON (trip_id) trip_id, user_id
             FROM trip_people JOIN users ON users.id = user_id JOIN trips ON trips.id = trip_id
             WHERE owner_id = $1 AND user_id <> $1
             ORDER BY trip_id, role = 'editor' DESC, role_since NULLS LAST, since, first_opened_at, user_id
         ), named AS (
             DELETE FROM shares USING heirs WHERE shares.trip_id = heirs.trip_id AND shares.user_id = heirs.user_id
         )
         UPDATE trips SET owner_id = user_id FROM heirs WHERE id = trip_id",
    )
    .bind(id)
    .execute(&mut *changes)
    .await?;
    sqlx::query("DELETE FROM trips WHERE owner_id = $1")
        .bind(id)
        .execute(&mut *changes)
        .await?;
    // Their username, sessions and part in others' Trips go with this.
    sqlx::query("DELETE FROM users WHERE id = $1")
        .bind(id)
        .execute(&mut *changes)
        .await?;
    changes.commit().await?;
    files::sweep(app).await
}

/// Erases by which keys pages sent something, once none sends it again.
async fn old_keys(app: &App) -> sqlx::Result<()> {
    sqlx::query("DELETE FROM once WHERE sent_at <= $1")
        .bind(app.clock.now() - KEPT)
        .execute(&app.database)
        .await?;
    Ok(())
}

async fn old_trips(app: &App) -> anyhow::Result<()> {
    let erased = sqlx::query("DELETE FROM trips WHERE deleted_at <= $1")
        .bind(app.clock.now() - KEPT)
        .execute(&app.database)
        .await?
        .rows_affected();
    if erased > 0 {
        app.live.anything_changed();
        tracing::info!("erased {erased} Trips deleted 30 days ago");
    }
    files::sweep(app).await
}
