//! File storage: a folder for each Trip, named by its id, holds every file of
//! that Trip. The database can't delete files along with the rest, so a folder
//! without a Trip is what's left to erase, whatever got in the way before.

use std::{io::ErrorKind, path::PathBuf};

use tokio::fs;
use uuid::Uuid;

use crate::app::App;

/// Where a Trip's files go. It may not be there yet. Only make it for a Trip
/// that is in the database already, or `sweep` takes it away.
pub fn folder(app: &App, trip: Uuid) -> PathBuf {
    app.config.files.join(trip.to_string())
}

/// Erases the files of Trips that are gone.
pub async fn sweep(app: &App) -> anyhow::Result<()> {
    let mut folders: Vec<Uuid> = Vec::new();
    let mut found = fs::read_dir(&app.config.files).await?;
    while let Some(entry) = found.next_entry().await? {
        folders.extend(entry.file_name().to_str().and_then(|name| name.parse::<Uuid>().ok()));
    }
    // Asked after looking: whatever has a folder by then was a Trip already.
    let gone: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM unnest($1) AS id WHERE id NOT IN (SELECT id FROM trips)")
        .bind(folders)
        .fetch_all(&app.database)
        .await?;
    for trip in gone {
        match fs::remove_dir_all(folder(app, trip)).await {
            // Another sweep was quicker.
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            result => result?,
        }
    }
    Ok(())
}
