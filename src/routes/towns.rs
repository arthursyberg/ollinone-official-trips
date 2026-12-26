//! `/api/trips/{trip}/towns`: finding a Town, by an address, by its
//! name, or by where a photo was taken. All are POST, so that none of that ends
//! up in a log of addresses asked for.

use std::sync::Arc;

use axum::{Extension, Json, Router, extract::State, routing::post};
use serde::Deserialize;

use crate::{access::ToChange, app::App, error::Error, input::Body, live::OnlyAsked, town};

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/trips/{trip}/towns/guess", post(guess))
        .route("/api/trips/{trip}/towns/nearest", post(nearest))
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
) -> Result<(Extension<OnlyAsked>, Json<towns::Guess>), Error> {
    let address = town::address(&address)?;
    let guess = town::guess(&app.database, trip, &address).await?;
    Ok((Extension(OnlyAsked), Json(guess)))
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
) -> Result<(Extension<OnlyAsked>, Json<Vec<towns::Town>>), Error> {
    let name = town::address(&name)?;
    let towns = towns::named(&name, &town::of(&app.database, trip).await?);
    Ok((Extension(OnlyAsked), Json(towns)))
}

/// Where a photo was taken. Only the Town leaves here: the point itself is
/// never kept, nor written to the log.
#[derive(Deserialize)]
struct Point {
    lat: f64,
    lon: f64,
}

async fn nearest(
    ToChange(_): ToChange,
    Body(Point { lat, lon }): Body<Point>,
) -> Result<(Extension<OnlyAsked>, Json<Option<towns::Town>>), Error> {
    if !(-90.0..=90.0).contains(&lat) || !(-180.0..=180.0).contains(&lon) {
        return Err(Error::Invalid);
    }
    Ok((Extension(OnlyAsked), Json(towns::nearest(lat, lon))))
}
