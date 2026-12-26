//! Users of the Hub who have opened Trips.

use sqlx::{FromRow, PgPool};

use crate::clock::Clock;

#[derive(Clone, FromRow)]
pub struct User {
    /// The Hub's id for them. Everything of theirs is kept under it.
    pub id: String,
    /// For display only: it can change, and pass to someone else.
    pub username: String,
}

/// Notes that a User signed in, with the username they have now.
pub async fn opened_trips(database: &PgPool, clock: &Clock, user: &User) -> sqlx::Result<()> {
    sqlx::query(
        "INSERT INTO users (id, username, first_opened_at) VALUES ($1, $2, $3)
         ON CONFLICT (id) DO UPDATE SET username = excluded.username",
    )
    .bind(&user.id)
    .bind(&user.username)
    .bind(clock.now())
    .execute(database)
    .await?;
    Ok(())
}
