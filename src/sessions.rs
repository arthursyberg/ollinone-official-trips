//! Who is signed in to Trips, in which browser. Each session stands only as
//! long as the Hub keeps renewing it, at most 15 minutes at a time.

use std::{
    collections::HashMap,
    sync::{Arc, Mutex},
};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{DateTime, Utc};
use futures_util::{
    FutureExt,
    future::{BoxFuture, Shared},
};
use sha2::{Digest, Sha256};
use sqlx::PgPool;

use crate::{
    clock::Clock,
    hub::{Hub, NotRenewed, SIGN_IN_LASTS, Tokens},
    live::Live,
    users::{self, User},
};

pub struct Sessions {
    database: PgPool,
    hub: Arc<Hub>,
    clock: Arc<Clock>,
    live: Arc<Live>,
    renewing: Mutex<HashMap<Id, Shared<BoxFuture<'static, Renewal>>>>,
}

/// SHA-256 of the cookie, so that the database holds nothing a browser could use.
type Id = [u8; 32];

/// What a browser's cookie turned out to be worth.
pub enum Standing {
    /// Signed in. If the session was renewed just now, its cookie has to be too.
    SignedIn { user: User, renewed: bool },
    /// There is no such session, or not any more.
    SignedOut,
    /// The Hub refused to renew it just now, so it's over.
    Refused,
    /// It's due for renewal, and the Hub gives no answer. It may still stand.
    HubUnavailable,
}

#[derive(Clone, Copy)]
enum Renewal {
    Done,
    SignedOut,
    Refused,
    Unavailable,
}

impl Sessions {
    pub fn new(database: PgPool, hub: Arc<Hub>, clock: Arc<Clock>, live: Arc<Live>) -> Arc<Self> {
        Arc::new(Self {
            database,
            hub,
            clock,
            live,
            renewing: Mutex::default(),
        })
    }

    /// Starts a session for someone the Hub just signed in, and gives the
    /// cookie that opens it.
    pub async fn start(&self, user: &User, tokens: &Tokens) -> anyhow::Result<String> {
        users::opened_trips(&self.database, &self.clock, user).await?;
        let cookie = secret()?;
        let now = self.clock.now();
        sqlx::query(
            "INSERT INTO sessions (id, user_id, refresh_token, id_token, renew_at)
             VALUES ($1, $2, $3, $4, $5)",
        )
        .bind(id(&cookie))
        .bind(&user.id)
        .bind(&tokens.refresh_token)
        .bind(&tokens.id_token)
        .bind(tokens.renew_at(now))
        .execute(&self.database)
        .await?;

        // Sessions nobody came back to, which the Hub wouldn't renew any more.
        sqlx::query("DELETE FROM sessions WHERE renew_at < $1")
            .bind(now - SIGN_IN_LASTS)
            .execute(&self.database)
            .await?;
        Ok(cookie)
    }

    /// Finds whose session a cookie opens, and when it is due for renewal.
    pub async fn find(&self, cookie: &str) -> sqlx::Result<Option<(User, DateTime<Utc>)>> {
        let found: Option<(String, String, DateTime<Utc>)> = sqlx::query_as(
            "SELECT users.id, users.username, sessions.renew_at
             FROM sessions JOIN users ON users.id = sessions.user_id
             WHERE sessions.id = $1",
        )
        .bind(id(cookie))
        .fetch_optional(&self.database)
        .await?;
        Ok(found.map(|(id, username, renew_at)| (User { id, username }, renew_at)))
    }

    /// Finds whose session a cookie opens, renewing it at the Hub if it's due.
    pub async fn check(self: &Arc<Self>, cookie: &str) -> anyhow::Result<Standing> {
        let Some((user, renew_at)) = self.find(cookie).await? else {
            return Ok(Standing::SignedOut);
        };
        if self.clock.now() < renew_at {
            return Ok(Standing::SignedIn { user, renewed: false });
        }
        Ok(match self.renew(id(cookie)).await {
            Renewal::Done => Standing::SignedIn { user, renewed: true },
            Renewal::SignedOut => Standing::SignedOut,
            Renewal::Refused => Standing::Refused,
            Renewal::Unavailable => Standing::HubUnavailable,
        })
    }

    /// Renews a session once, however many requests are waiting for it: a
    /// refresh token works once. It goes on in a task of its own, because a
    /// browser that hangs up meanwhile must not lose the new token.
    async fn renew(self: &Arc<Self>, id: Id) -> Renewal {
        let renewal = self
            .renewing
            .lock()
            .unwrap()
            .entry(id)
            .or_insert_with(|| {
                let sessions = self.clone();
                let task = tokio::spawn(async move {
                    let _done = Renewing(&sessions, id);
                    sessions.renew_now(id).await.unwrap_or_else(|error| {
                        tracing::error!("renewing a session: {error:#}");
                        Renewal::Unavailable
                    })
                });
                async { task.await.unwrap_or(Renewal::Unavailable) }.boxed().shared()
            })
            .clone();
        renewal.await
    }

    async fn renew_now(&self, id: Id) -> anyhow::Result<Renewal> {
        let found: Option<(String, DateTime<Utc>)> =
            sqlx::query_as("SELECT refresh_token, renew_at FROM sessions WHERE id = $1")
                .bind(id)
                .fetch_optional(&self.database)
                .await?;
        let Some((refresh_token, renew_at)) = found else {
            return Ok(Renewal::SignedOut);
        };
        if self.clock.now() < renew_at {
            // Another renewal finished since the caller looked.
            return Ok(Renewal::Done);
        }
        match self.hub.renew(&refresh_token).await {
            Ok(tokens) => {
                let kept =
                    sqlx::query("UPDATE sessions SET refresh_token = $2, id_token = $3, renew_at = $4 WHERE id = $1")
                        .bind(id)
                        .bind(&tokens.refresh_token)
                        .bind(&tokens.id_token)
                        .bind(tokens.renew_at(self.clock.now()))
                        .execute(&self.database)
                        .await?;
                if kept.rows_affected() == 0 {
                    // The User signed out meanwhile, and revoked only the old token.
                    self.hub.revoke(&tokens.refresh_token).await?;
                    return Ok(Renewal::SignedOut);
                }
                Ok(Renewal::Done)
            }
            Err(NotRenewed::Refused) => {
                sqlx::query("DELETE FROM sessions WHERE id = $1")
                    .bind(id)
                    .execute(&self.database)
                    .await?;
                self.live.check_listeners();
                Ok(Renewal::Refused)
            }
            Err(NotRenewed::Unavailable(error)) => {
                tracing::warn!("the Hub didn't renew a session: {error:#}");
                Ok(Renewal::Unavailable)
            }
        }
    }

    /// Ends the session of one browser, here and at the Hub.
    pub async fn end(&self, cookie: &str) -> anyhow::Result<()> {
        let ended: Option<(String,)> = sqlx::query_as("DELETE FROM sessions WHERE id = $1 RETURNING refresh_token")
            .bind(id(cookie))
            .fetch_optional(&self.database)
            .await?;
        if let Some((refresh_token,)) = ended {
            self.live.check_listeners();
            let hub = self.hub.clone();
            // The User is out already, and needn't wait for the Hub to hear of it.
            tokio::spawn(async move {
                if let Err(error) = hub.revoke(&refresh_token).await {
                    tracing::warn!("the Hub didn't revoke a token: {error:#}");
                }
            });
        }
        Ok(())
    }

    /// Ends every session of the User whose cookie this is, and gives that
    /// session's ID token, for the Hub to end them too.
    pub async fn end_all(&self, cookie: &str) -> anyhow::Result<Option<String>> {
        let id = id(cookie);
        let ended: Vec<(Vec<u8>, String)> = sqlx::query_as(
            "DELETE FROM sessions WHERE user_id = (SELECT user_id FROM sessions WHERE id = $1)
             RETURNING id, id_token",
        )
        .bind(id)
        .fetch_all(&self.database)
        .await?;
        self.live.check_listeners();
        Ok(ended
            .into_iter()
            .find(|(of, _)| *of == id)
            .map(|(_, id_token)| id_token))
    }
}

/// Takes a renewal off the list when it's over, even if it panicked.
struct Renewing<'a>(&'a Sessions, Id);

impl Drop for Renewing<'_> {
    fn drop(&mut self) {
        self.0.renewing.lock().unwrap().remove(&self.1);
    }
}

fn id(cookie: &str) -> Id {
    Sha256::digest(cookie).into()
}

/// 256 random bits, as text that fits in a cookie or an address.
pub fn secret() -> anyhow::Result<String> {
    let mut bytes = [0; 32];
    getrandom::fill(&mut bytes)?;
    Ok(URL_SAFE_NO_PAD.encode(bytes))
}
