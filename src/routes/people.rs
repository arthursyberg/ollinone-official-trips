//! Who can see a Trip, and in which role, under `/api/trips/{trip}/people`;
//! whether that is everyone; and which of them are going.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::State,
    http::StatusCode,
    routing::{get, put},
};
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, Postgres, Transaction};
use uuid::Uuid;

use crate::{
    access::{self, Role, ToChange, ToShare, UserId},
    app::App,
    error::Error,
    guard::SignedIn,
    input::Body,
};

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/api/trips/{trip}/people", get(list))
        .route("/api/trips/{trip}/people/{user}", put(share).delete(unshare))
        .route("/api/trips/{trip}/everyone", put(share_with_everyone))
        .route("/api/trips/{trip}/travelers/{user}", put(travel))
}

#[derive(Serialize)]
struct People {
    /// Everyone who can see the Trip: the Owner, then in the order they got access.
    people: Vec<Person>,
    /// For the Owner only.
    sharing: Option<Sharing>,
}

#[derive(Serialize, FromRow)]
struct Person {
    id: String,
    username: String,
    role: Role,
    /// Whether the Owner picked them, rather than everyone.
    named: bool,
    traveling: bool,
}

#[derive(Serialize)]
struct Sharing {
    everyone: bool,
    /// The Users who can't see the Trip.
    others: Vec<Other>,
}

#[derive(Serialize, FromRow)]
struct Other {
    id: String,
    username: String,
}

async fn list(
    ToChange(trip): ToChange,
    SignedIn(user): SignedIn,
    State(app): State<Arc<App>>,
) -> Result<Json<People>, Error> {
    let people = sqlx::query_as(
        "SELECT users.id, username, role, since IS NOT NULL AS named, traveling
         FROM trip_people JOIN users ON users.id = user_id WHERE trip_id = $1
         ORDER BY role <> 'owner', since, lower(username), users.id",
    )
    .bind(trip)
    .fetch_all(&app.database)
    .await?;
    let sharing = if access::part(&app.database, &user, trip)
        .await?
        .is_some_and(|part| part.role == Role::Owner)
    {
        let everyone = sqlx::query_scalar("SELECT shared_with_everyone FROM trips WHERE id = $1")
            .bind(trip)
            .fetch_one(&app.database)
            .await?;
        let others = sqlx::query_as(
            "SELECT id, username FROM users
             WHERE NOT EXISTS (SELECT FROM trip_people WHERE trip_id = $1 AND user_id = users.id)
             ORDER BY lower(username), id",
        )
        .bind(trip)
        .fetch_all(&app.database)
        .await?;
        Some(Sharing { everyone, others })
    } else {
        None
    };
    Ok(Json(People { people, sharing }))
}

/// Holds the Trip, so that who can see it changes one step at a time, and
/// gives its Owner.
async fn lock(changes: &mut Transaction<'_, Postgres>, trip: Uuid) -> Result<String, Error> {
    sqlx::query_scalar("SELECT owner_id FROM trips WHERE id = $1 AND deleted_at IS NULL FOR UPDATE")
        .bind(trip)
        .fetch_optional(&mut **changes)
        .await?
        .ok_or(Error::NotFound)
}

#[derive(Deserialize)]
struct NewRole {
    role: Shared,
}

/// The roles an Owner can give.
#[derive(Clone, Copy, Deserialize, sqlx::Type)]
#[serde(rename_all = "lowercase")]
#[sqlx(type_name = "text", rename_all = "lowercase")]
enum Shared {
    Editor,
    Viewer,
}

/// Shares the Trip with a User, or changes the role they have.
async fn share(
    ToShare(trip): ToShare,
    UserId(user): UserId,
    State(app): State<Arc<App>>,
    Body(NewRole { role }): Body<NewRole>,
) -> Result<StatusCode, Error> {
    let mut changes = app.database.begin().await?;
    if lock(&mut changes, trip).await? == user {
        return Err(Error::Conflict("is_owner"));
    }
    let shared = sqlx::query(
        "INSERT INTO shares (trip_id, user_id, role, since, role_since)
         SELECT $1, id, $3, $4, $4 FROM users WHERE id = $2 FOR KEY SHARE
         ON CONFLICT (trip_id, user_id) DO UPDATE SET role = excluded.role,
             role_since = CASE WHEN shares.role = excluded.role THEN shares.role_since ELSE excluded.role_since END",
    )
    .bind(trip)
    .bind(&user)
    .bind(role)
    .bind(app.clock.now())
    .execute(&mut *changes)
    .await?;
    if shared.rows_affected() == 0 {
        return Err(Error::NotFound);
    }
    changes.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Takes away the role a User was given. On a Trip that everyone sees, they
/// can still look.
async fn unshare(
    ToShare(trip): ToShare,
    UserId(user): UserId,
    State(app): State<Arc<App>>,
) -> Result<StatusCode, Error> {
    let mut changes = app.database.begin().await?;
    if lock(&mut changes, trip).await? == user {
        return Err(Error::Conflict("is_owner"));
    }
    let unshared = sqlx::query("DELETE FROM shares WHERE trip_id = $1 AND user_id = $2")
        .bind(trip)
        .bind(&user)
        .execute(&mut *changes)
        .await?;
    if unshared.rows_affected() == 0 {
        return Err(Error::NotFound);
    }
    only_who_sees_it_goes(&mut changes, trip).await?;
    changes.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
struct WithEveryone {
    everyone: bool,
}

/// Lets everyone on the Hub look at the Trip, or only those the Owner named.
async fn share_with_everyone(
    ToShare(trip): ToShare,
    State(app): State<Arc<App>>,
    Body(WithEveryone { everyone }): Body<WithEveryone>,
) -> Result<StatusCode, Error> {
    let mut changes = app.database.begin().await?;
    lock(&mut changes, trip).await?;
    sqlx::query("UPDATE trips SET shared_with_everyone = $2 WHERE id = $1")
        .bind(trip)
        .bind(everyone)
        .execute(&mut *changes)
        .await?;
    only_who_sees_it_goes(&mut changes, trip).await?;
    changes.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Whoever lost access is no Traveler any more. Call it after anything that
/// takes access away.
async fn only_who_sees_it_goes(changes: &mut Transaction<'_, Postgres>, trip: Uuid) -> Result<(), Error> {
    sqlx::query(
        "DELETE FROM travelers WHERE trip_id = $1
         AND user_id NOT IN (SELECT user_id FROM trip_people WHERE trip_id = $1)",
    )
    .bind(trip)
    .execute(&mut **changes)
    .await?;
    Ok(())
}

#[derive(Deserialize)]
struct Travel {
    traveling: bool,
}

/// Makes someone who can see the Trip a Traveler, or no longer.
async fn travel(
    ToChange(trip): ToChange,
    UserId(user): UserId,
    State(app): State<Arc<App>>,
    Body(Travel { traveling }): Body<Travel>,
) -> Result<StatusCode, Error> {
    let mut changes = app.database.begin().await?;
    lock(&mut changes, trip).await?;
    let sees: Option<String> =
        sqlx::query_scalar("SELECT user_id FROM trip_people WHERE trip_id = $1 AND user_id = $2")
            .bind(trip)
            .bind(&user)
            .fetch_optional(&mut *changes)
            .await?;
    let user = sees.ok_or(Error::NotFound)?;
    let change = if traveling {
        "INSERT INTO travelers (trip_id, user_id) VALUES ($1, $2) ON CONFLICT DO NOTHING"
    } else {
        "DELETE FROM travelers WHERE trip_id = $1 AND user_id = $2"
    };
    sqlx::query(change).bind(trip).bind(user).execute(&mut *changes).await?;
    changes.commit().await?;
    Ok(StatusCode::NO_CONTENT)
}
