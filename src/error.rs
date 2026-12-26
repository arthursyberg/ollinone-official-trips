//! How a route refuses. The pages get `{"error": "<code>"}`, and nothing that
//! tells more than they may know.

use axum::{
    Json,
    http::StatusCode,
    response::{IntoResponse, Response},
};
use serde_json::json;

pub enum Error {
    /// It doesn't exist, or this User may not know that it does.
    NotFound,
    /// This User may see the Trip, but not do this with it.
    Forbidden,
    /// The request asks for something that can't be, such as a Trip without a name.
    Invalid,
    /// It makes sense, but not as things are now. The code says why.
    Conflict(&'static str),
    /// The browser has no session.
    SignedOut,
    /// The Hub gave no answer, so nobody knows whether the session still stands.
    HubUnavailable,
    /// The request came from a page that isn't one of Trips' own.
    NotOurPage,
    /// Trips' own fault. The cause goes to the log only.
    Internal(anyhow::Error),
}

impl IntoResponse for Error {
    fn into_response(self) -> Response {
        let (status, code) = match self {
            Self::NotFound => (StatusCode::NOT_FOUND, "not_found"),
            Self::Forbidden => (StatusCode::FORBIDDEN, "forbidden"),
            Self::Invalid => (StatusCode::BAD_REQUEST, "invalid"),
            Self::Conflict(code) => (StatusCode::CONFLICT, code),
            Self::SignedOut => (StatusCode::UNAUTHORIZED, "signed_out"),
            Self::HubUnavailable => (StatusCode::SERVICE_UNAVAILABLE, "hub_unavailable"),
            Self::NotOurPage => (StatusCode::FORBIDDEN, "not_our_page"),
            Self::Internal(cause) => {
                tracing::error!("{cause:#}");
                (StatusCode::INTERNAL_SERVER_ERROR, "internal")
            }
        };
        (status, Json(json!({ "error": code }))).into_response()
    }
}

/// Lets a route use `?` on anything that can only go wrong inside Trips.
impl<E: Into<anyhow::Error>> From<E> for Error {
    fn from(cause: E) -> Self {
        Self::Internal(cause.into())
    }
}
