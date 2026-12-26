//! File storage: a folder for each Trip, named by its id, holds every file of
//! that Trip, each named by an id that the database has. The database can't
//! delete files along with the rest, so what it doesn't know is what's left to
//! erase, whatever got in the way before.

use std::{
    collections::HashSet,
    io::ErrorKind,
    path::PathBuf,
    sync::{Arc, Mutex},
};

use axum::body::Body;
use futures_util::StreamExt;
use tokio::{fs, io::AsyncWriteExt};
use uuid::Uuid;

use crate::{app::App, error::Error};

/// The files that are being stored, and that the database doesn't know yet.
#[derive(Default)]
pub struct Arriving(Mutex<HashSet<Uuid>>);

/// Where a Trip's files go. It may not be there yet. Only make it for a Trip
/// that is in the database already, or `sweep` takes it away.
pub fn folder(app: &App, trip: Uuid) -> PathBuf {
    app.config.files.join(trip.to_string())
}

pub fn path(app: &App, trip: Uuid, file: Uuid) -> PathBuf {
    folder(app, trip).join(file.to_string())
}

/// A file that is being stored. It is erased again unless someone calls
/// [`keep`](Self::keep), so whatever goes wrong before leaves nothing.
pub struct NewFile {
    app: Arc<App>,
    pub id: Uuid,
    pub path: PathBuf,
    kept: bool,
}

impl NewFile {
    /// Makes room for a file of a Trip. Nothing is written yet.
    pub async fn new(app: &Arc<App>, trip: Uuid) -> Result<Self, Error> {
        let id = Uuid::new_v4();
        app.arriving.0.lock().unwrap().insert(id);
        let file = Self {
            app: app.clone(),
            id,
            path: path(app, trip, id),
            kept: false,
        };
        fs::create_dir_all(folder(app, trip)).await?;
        Ok(file)
    }

    /// For once the database knows it.
    pub fn keep(mut self) {
        self.kept = true;
    }
}

impl Drop for NewFile {
    fn drop(&mut self) {
        if !self.kept {
            // If this fails, a sweep does it.
            std::fs::remove_file(&self.path).ok();
        }
        self.app.arriving.0.lock().unwrap().remove(&self.id);
    }
}

/// What kinds of files Trips takes.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Media {
    Pdf,
    Jpeg,
    Png,
    Webp,
}

impl Media {
    /// How much of a file tells what it is.
    const HEAD: usize = 12;

    /// By what the file starts with, whatever anyone says it is.
    pub fn of(head: &[u8]) -> Option<Self> {
        if head.starts_with(b"%PDF-") {
            Some(Self::Pdf)
        } else if head.starts_with(b"\xFF\xD8\xFF") {
            Some(Self::Jpeg)
        } else if head.starts_with(b"\x89PNG\r\n\x1A\n") {
            Some(Self::Png)
        } else if head.starts_with(b"RIFF") && head.get(8..12) == Some(b"WEBP") {
            Some(Self::Webp)
        } else {
            None
        }
    }

    pub fn media_type(self) -> &'static str {
        match self {
            Self::Pdf => "application/pdf",
            Self::Jpeg => "image/jpeg",
            Self::Png => "image/png",
            Self::Webp => "image/webp",
        }
    }

    /// The endings its name may have, the usual one first.
    pub fn endings(self) -> &'static [&'static str] {
        match self {
            Self::Pdf => &["pdf"],
            Self::Jpeg => &["jpg", "jpeg"],
            Self::Png => &["png"],
            Self::Webp => &["webp"],
        }
    }
}

/// Stores what a request carries as it arrives, without holding it in memory
/// or in `/tmp`. Refuses one of more than `longest` bytes as `too_large`, and
/// anything that isn't a [`Media`] as `not_a_file_we_take`.
pub async fn receive(app: &Arc<App>, trip: Uuid, body: Body, longest: u64) -> Result<(NewFile, Media, u64), Error> {
    let file = NewFile::new(app, trip).await?;
    let mut out = fs::File::create_new(&file.path).await?;
    let mut head: Vec<u8> = Vec::with_capacity(Media::HEAD);
    let mut size = 0;
    let mut body = body.into_data_stream();
    while let Some(chunk) = body.next().await {
        // They hung up, or lost the connection.
        let chunk = chunk.map_err(|_| Error::Invalid)?;
        size += chunk.len() as u64;
        head.extend(chunk.iter().take(Media::HEAD - head.len()));
        let refused = size > longest || (head.len() == Media::HEAD && Media::of(&head).is_none());
        if !refused {
            out.write_all(&chunk).await?;
        } else if size > 2 * longest {
            // A browser only hears why once it has sent all, but there is a limit to that.
            break;
        }
    }
    if size > longest {
        return Err(Error::Conflict("too_large"));
    }
    let media = Media::of(&head).ok_or(Error::Conflict("not_a_file_we_take"))?;
    // Not only in memory, once the database says it is there.
    out.sync_all().await?;
    Ok((file, media, size))
}

/// Erases files that the database has forgotten. A sweep makes up for a failure.
pub async fn erase(app: &App, trip: Uuid, files: &[Uuid]) {
    for file in files {
        if let Err(error) = fs::remove_file(path(app, trip, *file)).await
            && error.kind() != ErrorKind::NotFound
        {
            tracing::error!("erasing a file: {error}");
        }
    }
}

/// Erases the files of Trips that are gone, and those in other Trips that
/// nothing there has, such as after a crash.
pub async fn sweep(app: &App) -> anyhow::Result<()> {
    let folders = ids_in(app.config.files.clone()).await?;
    // Asked after looking: whatever has a folder by then was a Trip already.
    let gone: Vec<Uuid> = sqlx::query_scalar("SELECT id FROM unnest($1) AS id WHERE id NOT IN (SELECT id FROM trips)")
        .bind(&folders)
        .fetch_all(&app.database)
        .await?;
    for trip in &gone {
        match fs::remove_dir_all(folder(app, *trip)).await {
            // Another sweep was quicker.
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            result => result?,
        }
    }
    for trip in folders.into_iter().filter(|trip| !gone.contains(trip)) {
        sweep_trip(app, trip).await?;
    }
    Ok(())
}

async fn sweep_trip(app: &App, trip: Uuid) -> anyhow::Result<()> {
    // In this order: what is there and no longer arriving is in the database
    // by the time that is asked, or was never kept.
    let mut there = ids_in(folder(app, trip)).await?;
    {
        let arriving = app.arriving.0.lock().unwrap();
        there.retain(|file| !arriving.contains(file));
    }
    // Every table that has files of Trips.
    let strays: Vec<Uuid> =
        sqlx::query_scalar("SELECT id FROM unnest($1) AS id WHERE id NOT IN (SELECT id FROM booking_files)")
            .bind(there)
            .fetch_all(&app.database)
            .await?;
    erase(app, trip, &strays).await;
    Ok(())
}

/// The ids that name something in a folder, if that is there.
async fn ids_in(folder: PathBuf) -> anyhow::Result<Vec<Uuid>> {
    let mut ids = Vec::new();
    let mut found = match fs::read_dir(folder).await {
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(ids),
        found => found?,
    };
    while let Some(entry) = found.next_entry().await? {
        ids.extend(entry.file_name().to_str().and_then(|name| name.parse::<Uuid>().ok()));
    }
    Ok(ids)
}
