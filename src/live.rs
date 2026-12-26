//! Tells the pages that are open that something changed, and never what:
//! they ask for that through the normal routes.
//!
//! Whatever changes a Trip through a route with `{trip}` in its address is told
//! by itself, by [`changes`]. Anything else calls [`Live::anything_changed`].

use std::sync::{
    Arc,
    atomic::{AtomicBool, Ordering},
};

use axum::{
    RequestExt,
    extract::{RawPathParams, Request, State},
    middleware::Next,
    response::Response,
};
use tokio::sync::broadcast;
use uuid::Uuid;

use crate::{app::App, error::Error};

/// A stream that falls further behind than this only learns that it did.
const REMEMBERED: usize = 64;

pub struct Live {
    news: broadcast::Sender<News>,
    stopping: AtomicBool,
}

#[derive(Clone, Copy)]
pub enum News {
    /// Something in this Trip, or about who may see it.
    Trip(Uuid),
    /// Any number of Trips.
    Anything,
    /// No Trip, but maybe who may still listen.
    Listeners,
}

impl Live {
    pub fn new() -> Arc<Self> {
        Arc::new(Self {
            news: broadcast::Sender::new(REMEMBERED),
            stopping: AtomicBool::new(false),
        })
    }

    /// Everything that is told from now on.
    pub fn listen(&self) -> broadcast::Receiver<News> {
        self.news.subscribe()
    }

    /// For what changes Trips without naming one in its address, such as User
    /// Deletion or the job in `src/erasing.rs`. Call it once the change is saved.
    pub fn anything_changed(&self) {
        self.tell(News::Anything);
    }

    /// Has every open stream find out whether it may go on.
    pub fn check_listeners(&self) {
        self.tell(News::Listeners);
    }

    /// Ends every stream, so that Trips can stop.
    pub fn stop(&self) {
        self.stopping.store(true, Ordering::Release);
        self.check_listeners();
    }

    pub fn is_stopping(&self) -> bool {
        self.stopping.load(Ordering::Acquire)
    }

    fn tell(&self, news: News) {
        // It fails when nobody listens, which is fine.
        self.news.send(news).ok();
    }
}

/// What a route that changes nothing answers with, though it isn't a GET: `Extension(OnlyAsked)`.
#[derive(Clone, Copy)]
pub struct OnlyAsked;

/// Around every route: tells of each change to the Trip in the address.
pub async fn changes(State(app): State<Arc<App>>, mut request: Request, next: Next) -> Result<Response, Error> {
    if request.method().is_safe() {
        return Ok(next.run(request).await);
    }
    let trip = request.extract_parts::<RawPathParams>().await.ok().and_then(|path| {
        let (_, id) = path.iter().find(|(name, _)| *name == "trip")?;
        id.parse().ok()
    });
    let Some(trip) = trip else {
        return Ok(next.run(request).await);
    };
    // In a task of its own, because a browser that hangs up while its change is
    // being saved must not keep the others from hearing of it.
    let change = tokio::spawn(async move {
        let response = next.run(request).await;
        if response.status().is_success() && response.extensions().get::<OnlyAsked>().is_none() {
            app.live.tell(News::Trip(trip));
        }
        response
    });
    Ok(change.await?)
}
