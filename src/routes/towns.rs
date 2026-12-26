//! `/api/trips/{trip}/towns`: finding a Town, by an address or by its name.
//! Both are POST, so that no address ends up in a log of addresses asked for.

use std::sync::Arc;

use axum::{Json, Router, extract::State, routing::post};
use serde::Deserialize;

use crate::{access::ToChange, app::App, error::Error, input::Body, town};

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/trips/{trip}/towns/guess", post(guess))
        .route("/api/trips/{trip}/towns/search", post(search))
}

#[derive(Deserialize)]
struct Written {
    address: String,
}

/// The Town in an address, and others it could be.
async fn guess(
    ToChange(trip): ToChange,
    State(app): State<Arc<App>>,
    Body(Written { address }): Body<Written>,
) -> Result<Json<towns::Guess>, Error> {
    let address = town::address(&address)?;
    Ok(Json(town::guess(&app.database, trip, &address).await?))
}

#[derive(Deserialize)]
struct Named {
    /// How its name starts. A region or country may follow.
    name: String,
}

async fn search(
    ToChange(trip): ToChange,
    State(app): State<Arc<App>>,
    Body(Named { name }): Body<Named>,
) -> Result<Json<Vec<towns::Town>>, Error> {
    let name = town::address(&name)?;
    Ok(Json(towns::named(&name, &town::of(&app.database, trip).await?)))
}
