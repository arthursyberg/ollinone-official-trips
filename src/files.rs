//! File storage: a folder for each Trip, named by its id, holds every file of
//! that Trip. A file is called `<id>.<ending>`, and a row in the database has
//! that id. The database can't delete files along with the rest, so a folder
//! without a Trip and a file without a row are what's left to erase, whatever
//! got in the way before.

use std::{
    collections::HashSet,
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::Mutex,
};

use axum::{
    body::Body,
    extract::Request,
    http::{HeaderValue, header},
    response::{IntoResponse, Response},
};
use tokio::{
    fs::{self, File},
    io::AsyncWriteExt,
};
use tower::ServiceExt;
use tower_http::services::ServeFile;
use uuid::Uuid;

use crate::{app::App, error::Error};

/// Where a Trip's files go. It may not be there yet. Only make it for a Trip
/// that is in the database already, or `sweep` takes it away.
pub fn folder(app: &App, trip: Uuid) -> PathBuf {
    app.config.files.join(trip.to_string())
}

fn path(app: &App, trip: Uuid, id: Uuid, ending: &str) -> PathBuf {
    folder(app, trip).join(format!("{id}.{ending}"))
}

/// The ids of files that are being written, whose row isn't saved yet.
pub type BeingWritten = Mutex<HashSet<Uuid>>;

/// Files for a Trip that get a row of their own. Hold it until that is saved:
/// from then on, `sweep` erases those that have none.
pub struct New<'a> {
    app: &'a App,
    trip: Uuid,
    pub id: Uuid,
}

impl<'a> New<'a> {
    pub fn for_trip(app: &'a App, trip: Uuid) -> Self {
        let id = Uuid::new_v4();
        app.being_written.lock().expect("no panic holds it").insert(id);
        Self { app, trip, id }
    }

    /// Writes one of them, and makes sure that it outlasts a power cut.
    pub async fn write(&self, ending: &str, contents: &[u8]) -> anyhow::Result<()> {
        fs::create_dir_all(folder(self.app, self.trip)).await?;
        let mut file = File::create_new(path(self.app, self.trip, self.id, ending)).await?;
        file.write_all(contents).await?;
        file.sync_all().await?;
        Ok(())
    }
}

impl Drop for New<'_> {
    fn drop(&mut self) {
        self.app
            .being_written
            .lock()
            .expect("no panic holds it")
            .remove(&self.id);
    }
}

/// Answers with a file, or with nothing if the browser has it already. Whoever
/// calls it has asked whether this User may have it. The browser may keep it,
/// but has to ask again each time, as that can change.
pub async fn serve(app: &App, trip: Uuid, id: Uuid, ending: &str, request: Request) -> Result<Response, Error> {
    let file = ServeFile::new(path(app, trip, id, ending));
    let mut response = file.oneshot(request).await?.map(Body::new).into_response();
    if response.status().is_client_error() {
        return Err(Error::NotFound);
    }
    let headers = response.headers_mut();
    headers.insert(header::CACHE_CONTROL, HeaderValue::from_static("private, no-cache"));
    Ok(response)
}

/// Erases every file with this id, once its row is gone. Whatever goes wrong,
/// `sweep` makes up for it.
pub async fn erase(app: &App, trip: Uuid, id: Uuid) {
    if let Err(error) = erase_all(&folder(app, trip), &HashSet::from([id])).await {
        tracing::error!("erasing files: {error:#}");
    }
}

/// Erases the files of Trips that are gone, and files without a row.
pub async fn sweep(app: &App) -> anyhow::Result<()> {
    let mut folders: Vec<Uuid> = Vec::new();
    let mut found = fs::read_dir(&app.config.files).await?;
    while let Some(entry) = found.next_entry().await? {
        folders.extend(entry.file_name().to_str().and_then(|name| name.parse::<Uuid>().ok()));
    }
    // Asked after looking: whatever has a folder by then was a Trip already.
    let gone: HashSet<Uuid> =
        sqlx::query_scalar("SELECT id FROM unnest($1) AS id WHERE id NOT IN (SELECT id FROM trips)")
            .bind(&folders)
            .fetch_all(&app.database)
            .await?
            .into_iter()
            .collect();
    for trip in folders {
        if !gone.contains(&trip) {
            sweep_folder(app, &folder(app, trip)).await?;
            continue;
        }
        match fs::remove_dir_all(folder(app, trip)).await {
            // Another sweep was quicker.
            Err(error) if error.kind() == ErrorKind::NotFound => {}
            result => result?,
        }
    }
    Ok(())
}

/// Erases what a crash or a full disk left in the folder of a Trip.
async fn sweep_folder(app: &App, folder: &Path) -> anyhow::Result<()> {
    let mut ids: HashSet<Uuid> = files_in(folder).await?.into_iter().map(|(id, _)| id).collect();
    if ids.is_empty() {
        return Ok(());
    }
    // In this order: what was being written and no longer is has its row by now.
    for id in app.being_written.lock().expect("no panic holds it").iter() {
        ids.remove(id);
    }
    // Every table with files belongs here.
    let known: Vec<Uuid> = sqlx::query_scalar("SELECT photo FROM entries WHERE photo = ANY($1)")
        .bind(ids.iter().copied().collect::<Vec<_>>())
        .fetch_all(&app.database)
        .await?;
    for id in known {
        ids.remove(&id);
    }
    erase_all(folder, &ids).await
}

async fn erase_all(folder: &Path, ids: &HashSet<Uuid>) -> anyhow::Result<()> {
    if ids.is_empty() {
        return Ok(());
    }
    for (id, file) in files_in(folder).await? {
        if ids.contains(&id) {
            match fs::remove_file(file).await {
                Err(error) if error.kind() == ErrorKind::NotFound => {}
                result => result?,
            }
        }
    }
    Ok(())
}

/// Every file in a folder, with the id in its name.
async fn files_in(folder: &Path) -> anyhow::Result<Vec<(Uuid, PathBuf)>> {
    let mut files = Vec::new();
    let mut found = match fs::read_dir(folder).await {
        // The Trip went, or never had any.
        Err(error) if error.kind() == ErrorKind::NotFound => return Ok(files),
        found => found?,
    };
    while let Some(entry) = found.next_entry().await? {
        let name = entry.file_name();
        let id = name.to_str().and_then(|name| name.split('.').next()?.parse().ok());
        files.extend(id.map(|id| (id, entry.path())));
    }
    Ok(files)
}
