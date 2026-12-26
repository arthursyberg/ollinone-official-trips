//! `GET /api/trips/{trip}/events`: the stream of events that every open page of
//! a Trip listens to. It says `changed` at first and after each change, and
//! `beat` now and then, so that a page notices when the connection is dead.
//!
//! It ends as soon as the User may no longer see the Trip or the session is
//! over, and also when the session is due for renewal. The page then asks for
//! it again, which goes past everything that guards a route.

use std::{convert::Infallible, mem, sync::Arc, time::Duration};

use axum::{
    Router,
    extract::State,
    http::HeaderMap,
    response::sse::{Event, Sse},
    routing::get,
};
use chrono::{DateTime, Utc};
use futures_util::{Stream, stream};
use tokio::{
    sync::broadcast::{
        Receiver,
        error::{RecvError, TryRecvError},
    },
    time::{self, Instant, Interval, MissedTickBehavior},
};
use uuid::Uuid;

use crate::{
    access::{self, ToSee},
    app::App,
    error::Error,
    guard,
    live::News,
};

/// web/src/live.ts takes a longer silence for a dead connection.
const BEAT: Duration = Duration::from_secs(20);

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/api/trips/{trip}/events", get(events))
}

async fn events(
    ToSee(trip): ToSee,
    State(app): State<Arc<App>>,
    headers: HeaderMap,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, Error> {
    let mut beat = time::interval_at(Instant::now() + BEAT, BEAT);
    beat.set_missed_tick_behavior(MissedTickBehavior::Delay);
    let listener = Listener {
        cookie: guard::session_cookie(&headers).ok_or(Error::SignedOut)?,
        trip,
        news: app.live.listen(),
        beat,
        started: false,
        renew_at: DateTime::UNIX_EPOCH,
        app,
    };
    Ok(Sse::new(stream::unfold(listener, async |mut listener| {
        let event = listener.next().await.unwrap_or_else(|error| {
            tracing::error!("telling a page of changes: {error:#}");
            None
        })?;
        Some((Ok(Event::default().data(event)), listener))
    })))
}

/// One open page. While nothing changes it costs a timer, and no queries.
struct Listener {
    app: Arc<App>,
    cookie: String,
    trip: Uuid,
    news: Receiver<News>,
    beat: Interval,
    started: bool,
    renew_at: DateTime<Utc>,
}

impl Listener {
    /// Waits for the next event, or for the end of the stream.
    async fn next(&mut self) -> anyhow::Result<Option<&'static str>> {
        // Whatever changed before this listened may have been missed.
        if !mem::replace(&mut self.started, true) {
            return self.if_allowed("changed").await;
        }
        loop {
            tokio::select! {
                news = self.news.recv() => match news {
                    Ok(News::Trip(trip)) if trip != self.trip => {}
                    Ok(News::Trip(_) | News::Anything) | Err(RecvError::Lagged(_)) => {
                        return self.if_allowed("changed").await;
                    }
                    Ok(News::Listeners) => {
                        if !self.may_go_on().await? {
                            return Ok(None);
                        }
                    }
                    Err(RecvError::Closed) => return Ok(None),
                },
                _ = self.beat.tick() => {
                    return if self.app.clock.now() < self.renew_at {
                        Ok(Some("beat"))
                    } else {
                        self.if_allowed("beat").await
                    };
                }
            }
        }
    }

    async fn if_allowed(&mut self, event: &'static str) -> anyhow::Result<Option<&'static str>> {
        if event == "changed" {
            // One event is enough for everything until now.
            while !matches!(self.news.try_recv(), Err(TryRecvError::Empty | TryRecvError::Closed)) {}
        }
        Ok(self.may_go_on().await?.then_some(event))
    }

    async fn may_go_on(&mut self) -> anyhow::Result<bool> {
        if self.app.live.is_stopping() {
            return Ok(false);
        }
        let Some((user, renew_at)) = self.app.sessions.find(&self.cookie).await? else {
            return Ok(false);
        };
        self.renew_at = renew_at;
        Ok(self.app.clock.now() < renew_at && access::part(&self.app.database, &user, self.trip).await?.is_some())
    }
}
