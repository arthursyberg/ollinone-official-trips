//! The one place that answers "what may this User do with this Trip?". Every
//! route with `{trip}` in its address takes [`ToSee`], [`ToSeePrivate`],
//! [`ToChange`] or [`ToShare`], as its first argument, and what isn't a request
//! to a Trip's own address asks [`part`]. To a deleted Trip nobody is anything, and only
//! [`ToBringBack`] finds it. A query about several Trips or Users joins the view
//! `trip_people`, which says who has which role.
//!
//! Someone with no role gets the answer for a Trip that doesn't exist, and
//! someone whose role isn't enough a refusal, before anything else about the
//! request is looked at. What only an author may do with what they added comes
//! on top of that, in [`may_rewrite`] and [`may_remove`].

use std::sync::Arc;

use axum::{
    extract::{FromRequestParts, RawPathParams},
    http::request::Parts,
};
use serde::Serialize;
use sqlx::{FromRow, PgExecutor};
use uuid::Uuid;

use crate::{app::App, erasing::KEPT, error::Error, guard::SignedIn, users::User};

/// What a User is to a Trip. Those who have no role may not know it exists.
#[derive(Clone, Copy, PartialEq, Eq, Serialize, sqlx::Type)]
#[serde(rename_all = "lowercase")]
#[sqlx(type_name = "text", rename_all = "lowercase")]
pub enum Role {
    Owner,
    Editor,
    Viewer,
}

/// A User's part in a Trip: their role, and whether they are a Traveler.
#[derive(Clone, Copy, Serialize, FromRow)]
pub struct Part {
    pub role: Role,
    pub traveling: bool,
}

impl Part {
    fn may_change(self) -> bool {
        matches!(self.role, Role::Owner | Role::Editor)
    }

    /// Whether they are the Owner, who also deletes the Trip.
    pub fn may_share(self) -> bool {
        self.role == Role::Owner
    }

    /// Whether they get the confirmation numbers and files of Bookings, and
    /// whom each is for.
    pub fn may_see_private(self) -> bool {
        self.may_change() || self.traveling
    }
}

pub async fn part(database: impl PgExecutor<'_>, user: &User, trip: Uuid) -> sqlx::Result<Option<Part>> {
    sqlx::query_as("SELECT role, traveling FROM trip_people WHERE trip_id = $1 AND user_id = $2")
        .bind(trip)
        .bind(&user.id)
        .fetch_optional(database)
        .await
}

/// The Trip in the route's address, which this User may look at.
pub struct ToSee(pub Uuid);

/// The Trip in the route's address, whose confirmation numbers and Booking
/// files this User may see.
pub struct ToSeePrivate(pub Uuid);

/// The Trip in the route's address, whose plan this User may change.
pub struct ToChange(pub Uuid);

/// The Trip in the route's address, which this User may share or delete.
pub struct ToShare(pub Uuid);

impl FromRequestParts<Arc<App>> for ToSee {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        trip_for(parts, app, |_| true).await.map(Self)
    }
}

impl FromRequestParts<Arc<App>> for ToSeePrivate {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        trip_for(parts, app, Part::may_see_private).await.map(Self)
    }
}

impl FromRequestParts<Arc<App>> for ToChange {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        trip_for(parts, app, Part::may_change).await.map(Self)
    }
}

impl FromRequestParts<Arc<App>> for ToShare {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        trip_for(parts, app, Part::may_share).await.map(Self)
    }
}

/// The Trip in the route's address, which this User deleted and may bring back.
/// To anyone else, or once its time is up, it doesn't exist.
pub struct ToBringBack(pub Uuid);

impl FromRequestParts<Arc<App>> for ToBringBack {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        let SignedIn(user) = SignedIn::from_request_parts(parts, app).await?;
        let trip = id_in_path(parts, app, "trip").await?;
        sqlx::query_scalar("SELECT id FROM trips WHERE id = $1 AND owner_id = $2 AND deleted_at > $3")
            .bind(trip)
            .bind(&user.id)
            .bind(app.clock.now() - KEPT)
            .fetch_optional(&app.database)
            .await?
            .map(Self)
            .ok_or(Error::NotFound)
    }
}

async fn trip_for(parts: &mut Parts, app: &Arc<App>, may: fn(Part) -> bool) -> Result<Uuid, Error> {
    let SignedIn(user) = SignedIn::from_request_parts(parts, app).await?;
    let trip = id_in_path(parts, app, "trip").await?;
    ask(app, &user, trip, may).await?;
    Ok(trip)
}

async fn ask(app: &App, user: &User, trip: Uuid, may: fn(Part) -> bool) -> Result<(), Error> {
    match part(&app.database, user, trip).await? {
        None => Err(Error::NotFound),
        Some(part) if may(part) => Ok(()),
        Some(_) => Err(Error::Forbidden),
    }
}

/// For what someone added to a Trip, such as an entry in the Journal or a
/// Postcard: nobody but its author changes what it says. `author` is their id,
/// or none once the Hub deleted them.
pub fn may_rewrite(user: &User, author: Option<&str>) -> Result<(), Error> {
    if author == Some(&user.id) {
        Ok(())
    } else {
        Err(Error::Forbidden)
    }
}

/// The same for moving or removing it, which the Trip's Owner may as well.
pub async fn may_remove(now: impl PgExecutor<'_>, user: &User, trip: Uuid, author: Option<&str>) -> Result<(), Error> {
    match may_rewrite(user, author) {
        Err(refused) if !part(now, user, trip).await?.is_some_and(Part::may_share) => Err(refused),
        _ => Ok(()),
    }
}

/// Asks [`ToChange`] again, for a request that takes long, such as an upload.
pub async fn may_still_change(app: &App, user: &User, trip: Uuid) -> Result<(), Error> {
    ask(app, user, trip, Part::may_change).await
}

/// The id in the route's address under this name. What isn't an id is the id
/// of nothing.
async fn id_in_path(parts: &mut Parts, app: &Arc<App>, name: &str) -> Result<Uuid, Error> {
    in_path(parts, app, name).await?.parse().map_err(|_| Error::NotFound)
}

/// Whatever else of a Trip has an id in a route's address, such as `{stop}`.
/// Whether the Trip has it is for the route to find out.
macro_rules! ids {
    ($($name:ident: $in_path:literal),+ $(,)?) => {$(
        pub struct $name(pub Uuid);

        impl FromRequestParts<Arc<App>> for $name {
            type Rejection = Error;

            async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
                id_in_path(parts, app, $in_path).await.map(Self)
            }
        }
    )+};
}

ids! {
    DayId: "day",
    StopId: "stop",
    BookingId: "booking",
    FileId: "file",
    EntryId: "entry",
    PhotoId: "photo",
    PostcardId: "postcard",
}

/// The `{user}` in the route's address. Whether there is such a User is for
/// the route to find out.
pub struct UserId(pub String);

impl FromRequestParts<Arc<App>> for UserId {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, app: &Arc<App>) -> Result<Self, Error> {
        let id = in_path(parts, app, "user").await?;
        // The database can't even look for this one.
        if id.contains('\0') {
            Err(Error::NotFound)
        } else {
            Ok(Self(id))
        }
    }
}

async fn in_path(parts: &mut Parts, app: &Arc<App>, name: &str) -> Result<String, Error> {
    let path = RawPathParams::from_request_parts(parts, app)
        .await
        .map_err(|_| Error::NotFound)?;
    path.iter()
        .find(|(found, _)| *found == name)
        .map(|(_, value)| value.to_owned())
        .ok_or(Error::NotFound)
}
