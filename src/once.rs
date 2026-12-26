//! Adds something once, however often a page sends it. A page can't know
//! whether what it sent arrived if only the answer got lost, so it sends it
//! again with the same `Idempotency-Key`, and whatever adds something asks
//! [`Once`] first. That remembers what each User added, and nothing about it
//! shows to anyone else.

use std::sync::Arc;

use axum::{
    Json,
    extract::FromRequestParts,
    http::{StatusCode, request::Parts},
    response::{IntoResponse, Response},
};
use chrono::{DateTime, Utc};
use serde_json::json;
use sqlx::{Postgres, Transaction};
use uuid::Uuid;

use crate::{app::App, error::Error, guard::SignedIn};

const HEADER: &str = "idempotency-key";

/// Who sends something new, where to, and under which key. A route takes it
/// after what asks for access.
pub struct Once {
    user: String,
    address: String,
    /// None from whoever doesn't mean to send it again.
    key: Option<Uuid>,
    now: DateTime<Utc>,
}

impl FromRequestParts<Arc<App>> for Once {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        let SignedIn(user) = SignedIn::from_request_parts(parts, app).await?;
        let key = match parts.headers.get(HEADER) {
            Some(key) => Some(Uuid::try_parse_ascii(key.as_bytes()).map_err(|_| Error::Invalid)?),
            None => None,
        };
        Ok(Self {
            user: user.id,
            address: parts.uri.path().to_owned(),
            key,
            now: app.clock.now(),
        })
    }
}

impl Once {
    /// What this request added before, if it did: then answer with that, and
    /// change nothing. Else it is `new` from now on, if `changes` are saved.
    ///
    /// Ask before anything that may refuse, as things may have changed since,
    /// but once `changes` holds the Trip (`days::lock`), or two requests could
    /// wait for each other.
    pub async fn added(
        &self,
        changes: &mut Transaction<'_, Postgres>,
        trip: Option<Uuid>,
        new: Uuid,
    ) -> sqlx::Result<Option<Uuid>> {
        let Some(key) = self.key else { return Ok(None) };
        // If the first one is still being saved, this waits for it.
        let is_new = sqlx::query(
            "INSERT INTO once (user_id, address, key, trip_id, added, sent_at) VALUES ($1, $2, $3, $4, $5, $6)
             ON CONFLICT DO NOTHING",
        )
        .bind(&self.user)
        .bind(&self.address)
        .bind(key)
        .bind(trip)
        .bind(new)
        .bind(self.now)
        .execute(&mut **changes)
        .await?
        .rows_affected()
            > 0;
        if is_new {
            return Ok(None);
        }
        sqlx::query_scalar("SELECT added FROM once WHERE user_id = $1 AND address = $2 AND key = $3")
            .bind(&self.user)
            .bind(&self.address)
            .bind(key)
            .fetch_optional(&mut **changes)
            .await
    }
}

/// The answer to whoever added something: its id.
pub struct Added(pub Uuid);

impl IntoResponse for Added {
    fn into_response(self) -> Response {
        (StatusCode::CREATED, Json(json!({ "id": self.0 }))).into_response()
    }
}
