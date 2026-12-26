//! What pages send, checked before anything uses it.

use axum::{
    Json,
    extract::{FromRequest, Request},
};
use serde::de::DeserializeOwned;

use crate::error::Error;

/// The JSON a request carries. Anything that doesn't fit `T` is refused as
/// `invalid`. It has to be the route's last argument.
pub struct Body<T>(pub T);

impl<T: DeserializeOwned, S: Send + Sync> FromRequest<S> for Body<T> {
    type Rejection = Error;

    async fn from_request(request: Request, state: &S) -> Result<Self, Error> {
        match Json::from_request(request, state).await {
            Ok(Json(body)) => Ok(Self(body)),
            Err(_) => Err(Error::Invalid),
        }
    }
}

/// A text that has to say something on one line, such as a name, without the
/// spaces around it.
pub fn line(text: &str, longest: usize) -> Result<String, Error> {
    let text = text.trim();
    if text.is_empty() || text.chars().count() > longest || text.contains(char::is_control) {
        return Err(Error::Invalid);
    }
    Ok(text.to_owned())
}
