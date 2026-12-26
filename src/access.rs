//! The one place that answers "what may this User do with this Trip?". Every
//! route with `{trip}` in its address takes [`ToSee`] or [`ToChange`], as its
//! first argument, and what isn't a request to a Trip's own address asks
//! [`role`].
//!
//! Someone with no role gets the answer for a Trip that doesn't exist, before
//! anything else about the request is looked at.

use std::sync::Arc;

use axum::{
    extract::{FromRequestParts, RawPathParams},
    http::request::Parts,
};
use sqlx::PgPool;
use uuid::Uuid;

use crate::{app::App, error::Error, guard::SignedIn, users::User};

/// What a User is to a Trip. Those who have no role may not know it exists.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Role {
    Owner,
}

impl Role {
    fn may_change(self) -> bool {
        match self {
            Self::Owner => true,
        }
    }
}

pub async fn role(database: &PgPool, user: &User, trip: Uuid) -> sqlx::Result<Option<Role>> {
    let owner: Option<String> = sqlx::query_scalar("SELECT owner_id FROM trips WHERE id = $1")
        .bind(trip)
        .fetch_optional(database)
        .await?;
    Ok(owner.filter(|owner| *owner == user.id).map(|_| Role::Owner))
}

/// The Trip in the route's address, which this User may look at.
pub struct ToSee(pub Uuid);

/// The Trip in the route's address, whose plan this User may change.
pub struct ToChange(pub Uuid);

impl FromRequestParts<Arc<App>> for ToSee {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        let (trip, _) = trip_and_role(parts, app).await?;
        Ok(Self(trip))
    }
}

impl FromRequestParts<Arc<App>> for ToChange {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        let (trip, role) = trip_and_role(parts, app).await?;
        if role.may_change() {
            Ok(Self(trip))
        } else {
            Err(Error::NotFound)
        }
    }
}

async fn trip_and_role(parts: &mut Parts, app: &Arc<App>) -> Result<(Uuid, Role), Error> {
    let SignedIn(user) = SignedIn::from_request_parts(parts, app).await?;
    let trip = id_in_path(parts, app, "trip").await?;
    let role = role(&app.database, &user, trip).await?.ok_or(Error::NotFound)?;
    Ok((trip, role))
}

/// The id in the route's address under this name. What isn't an id is the id
/// of nothing.
pub async fn id_in_path(parts: &mut Parts, app: &Arc<App>, name: &str) -> Result<Uuid, Error> {
    let path = RawPathParams::from_request_parts(parts, app)
        .await
        .map_err(|_| Error::NotFound)?;
    path.iter()
        .find(|(found, _)| *found == name)
        .and_then(|(_, id)| id.parse().ok())
        .ok_or(Error::NotFound)
}
