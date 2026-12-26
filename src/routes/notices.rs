//! `POST /ollinone/notices`: what the Hub tells every App. Anyone can send
//! something here, so only the Hub's signature counts.

use std::sync::Arc;

use axum::{
    Router,
    body::Bytes,
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::post,
};
use base64::{Engine, engine::general_purpose::STANDARD};
use ed25519_dalek::Signature;
use serde::Deserialize;

use crate::{app::App, erasing, error::Error};

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/ollinone/notices", post(notice))
}

#[derive(Deserialize)]
struct Notice {
    #[serde(rename = "type")]
    kind: String,
    app: String,
    subject: Option<String>,
}

async fn notice(State(app): State<Arc<App>>, headers: HeaderMap, body: Bytes) -> Result<StatusCode, Error> {
    if !signed_by_the_hub(&app, &headers, &body) {
        return Ok(StatusCode::UNAUTHORIZED);
    }
    let Ok(notice) = serde_json::from_slice::<Notice>(&body) else {
        return Ok(StatusCode::BAD_REQUEST);
    };
    if notice.app != app.config.client_id {
        return Ok(StatusCode::FORBIDDEN);
    }
    if notice.kind == "user.deleted" {
        let Some(subject) = notice.subject else {
            return Ok(StatusCode::BAD_REQUEST);
        };
        let erased = erasing::user(&app, &subject).await;
        // Also if it failed: the Trips may be passed on, and only files left.
        app.live.anything_changed();
        erased?;
        tracing::info!("erased a User the Hub deleted");
    }
    // Confirms a kind that Trips doesn't know too, or the Hub would keep sending it.
    Ok(StatusCode::NO_CONTENT)
}

fn signed_by_the_hub(app: &App, headers: &HeaderMap, body: &[u8]) -> bool {
    let signature = headers
        .get("ollinone-signature")
        .and_then(|text| STANDARD.decode(text).ok())
        .and_then(|bytes| Signature::from_slice(&bytes).ok());
    signature.is_some_and(|signature| app.config.notice_key.verify_strict(body, &signature).is_ok())
}
