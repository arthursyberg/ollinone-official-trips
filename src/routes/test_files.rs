//! `/test/files` stands in for what goes wrong with uploads: `POST /test/files/{trip}` leaves a file
//! for a Trip that nothing knows of, as a crash can, and `GET` counts all there are. Only test builds have it.

use std::{fs, io::ErrorKind, path::Path, sync::Arc};

use axum::{
    Router,
    extract::{self, State},
    routing::{get, post},
};
use uuid::Uuid;

use crate::{app::App, error::Error, files};

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/test/files", get(count))
        .route("/test/files/{trip}", post(add))
}

async fn add(State(app): State<Arc<App>>, extract::Path(trip): extract::Path<Uuid>) -> Result<(), Error> {
    let folder = files::folder(&app, trip);
    fs::create_dir_all(&folder)?;
    Ok(fs::write(folder.join(format!("{}.pdf", Uuid::new_v4())), "a file")?)
}

async fn count(State(app): State<Arc<App>>) -> Result<String, Error> {
    Ok(files_in(&app.config.files)?.to_string())
}

fn files_in(folder: &Path) -> std::io::Result<usize> {
    fs::read_dir(folder)?.try_fold(0, |count, entry| {
        let entry = entry?;
        let more = if entry.file_type()?.is_dir() {
            match files_in(&entry.path()) {
                // Erased while this counts.
                Err(error) if error.kind() == ErrorKind::NotFound => 0,
                found => found?,
            }
        } else {
            1
        };
        Ok(count + more)
    })
}
