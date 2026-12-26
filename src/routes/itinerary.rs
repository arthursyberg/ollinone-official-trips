//! `/api/trips/{trip}/itinerary.pdf`: the whole Trip or some of its Days, to
//! carry where there's no signal. It is made anew each time, and not kept.

use std::sync::Arc;

use axum::{
    Router,
    extract::{Query, State},
    http::{HeaderValue, header},
    response::{IntoResponse, Response},
    routing::get,
};
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use serde::Deserialize;
use uuid::Uuid;

use crate::{
    access::{Part, ToSee},
    app::App,
    error::Error,
    guard::SignedIn,
    itinerary::Itinerary,
    look::Colors,
    plan::{self, Plan},
};

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/api/trips/{trip}/itinerary.pdf", get(print))
}

#[derive(Deserialize)]
struct Options {
    /// The ids of the Days, with commas between them. Without it, all of them.
    days: Option<String>,
    /// Whether confirmation numbers go in, for those who may see them.
    #[serde(default)]
    confirmations: bool,
}

async fn print(
    ToSee(trip): ToSee,
    SignedIn(user): SignedIn,
    State(app): State<Arc<App>>,
    Query(options): Query<Options>,
) -> Result<Response, Error> {
    let days: Option<Vec<Uuid>> = match options.days {
        None => None,
        Some(days) => {
            let ids = days.split(',').map(str::parse).collect::<Result<_, _>>();
            Some(ids.map_err(|_| Error::Invalid)?)
        }
    };
    let turn = app.printer.turn().await?;
    let mut now = plan::at_one_moment(&app.database).await?;
    // Asks again who they are to the Trip, as the wait may have been long.
    let (name, colors, role, traveling) = sqlx::query_as(
        "SELECT name, colors, role, traveling FROM trips JOIN trip_people ON trip_id = trips.id
         WHERE trips.id = $1 AND user_id = $2",
    )
    .bind(trip)
    .bind(&user.id)
    .fetch_optional(&mut *now)
    .await?
    .ok_or(Error::NotFound)?;
    let (name, colors): (String, Colors) = (name, colors);
    let plan = Plan::read(&mut now, trip, Part { role, traveling }.may_see_private()).await?;
    drop(now);
    let itinerary = Itinerary::new(&name, colors, &plan, days.as_deref(), options.confirmations)?;
    drop(plan);
    let pdf = turn.print(itinerary).await?;
    let name = utf8_percent_encode(&name, NON_ALPHANUMERIC);
    let named = HeaderValue::try_from(format!("attachment; filename*=UTF-8''{name}.pdf"))?;
    let kind = HeaderValue::from_static("application/pdf");
    Ok((
        [(header::CONTENT_TYPE, kind), (header::CONTENT_DISPOSITION, named)],
        pdf,
    )
        .into_response())
}
