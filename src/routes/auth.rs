//! Signing in through the Hub, and signing out.
//!
//! - `GET /auth/sign-in?to=/some/page` sends the browser to the Hub, which
//!   sends it back to `/auth/callback`, which opens `to`.
//! - `POST /auth/sign-out` with `{"everywhere": bool}` ends this browser's
//!   session, or all of the User's, and answers `{"next": "<address>"}`, where
//!   the page has to go.

use std::sync::Arc;

use anyhow::Context;
use axum::{
    Json, Router,
    extract::{Query, State},
    http::HeaderMap,
    response::{IntoResponse, Redirect, Response},
    routing::{get, post},
};
use serde::{Deserialize, Serialize};
use url::{Url, form_urlencoded};

use crate::{
    app::App,
    error::Error,
    guard,
    hub::{CALLBACK, SignIn},
    input::Body,
    sessions,
};

/// How long someone may take to sign in at the Hub, in seconds.
const SIGNING_IN_LASTS: i64 = 10 * 60;

/// Browsers refuse a cookie over 4096 bytes. No page of Trips has an address this long.
const LONGEST_TO: usize = 2048;

pub fn routes() -> Router<Arc<App>> {
    Router::new()
        .route("/auth/sign-in", get(sign_in))
        .route(CALLBACK, get(callback))
        .route("/auth/sign-out", post(sign_out))
}

#[derive(Deserialize)]
struct To {
    #[serde(default)]
    to: String,
}

async fn sign_in(State(app): State<Arc<App>>, Query(To { to }): Query<To>) -> Result<Response, Error> {
    let sign_in = SignIn {
        state: sessions::secret()?,
        nonce: sessions::secret()?,
        verifier: sessions::secret()?,
    };
    let url = match app.hub.sign_in_url(&sign_in).await {
        Ok(url) => url,
        Err(error) => return Ok(failed(&error, Problem::Hub, &to)),
    };
    let mut response = Redirect::to(url.as_str()).into_response();
    let mut to: String = form_urlencoded::byte_serialize(to.as_bytes()).collect();
    if to.len() > LONGEST_TO {
        to.clear();
    }
    let kept = format!("{}.{}.{to}", sign_in.nonce, sign_in.verifier);
    guard::set_cookie(&mut response, &signing_in(&sign_in.state), &kept, SIGNING_IN_LASTS);
    Ok(response)
}

/// The cookie that remembers one sign-in under way. Each has its own, so that
/// two tabs can sign in at once.
fn signing_in(state: &str) -> String {
    format!("__Host-trips-signing-in-{state}")
}

#[derive(Deserialize)]
struct Callback {
    #[serde(default)]
    state: String,
    code: Option<String>,
    error: Option<String>,
}

async fn callback(
    State(app): State<Arc<App>>,
    headers: HeaderMap,
    Query(callback): Query<Callback>,
) -> Result<Response, Error> {
    // Without the cookie, another browser started this sign-in, or it took too long.
    let started = guard::cookie(&headers, &signing_in(&callback.state)).and_then(|kept| {
        let mut parts = kept.splitn(3, '.').map(str::to_owned);
        let (nonce, verifier, to) = (parts.next()?, parts.next()?, parts.next()?);
        let (to, _) = form_urlencoded::parse(to.as_bytes()).next().unwrap_or_default();
        let state = callback.state.clone();
        Some((SignIn { state, nonce, verifier }, to.into_owned()))
    });
    let Some((sign_in, to)) = started else {
        return Ok(failed(&anyhow::anyhow!("no such sign-in"), Problem::SignIn, ""));
    };

    let mut response = match finish(&app, &callback, &sign_in).await {
        Ok(cookie) => {
            if let Some(old) = guard::session_cookie(&headers) {
                app.sessions.end(&old).await?;
            }
            let mut response = Redirect::to(inside(&app, &to).as_str()).into_response();
            guard::keep_session_cookie(&mut response, &cookie);
            response
        }
        Err(error) => failed(&error, Problem::SignIn, &to),
    };
    guard::set_cookie(&mut response, &signing_in(&sign_in.state), "", 0);
    Ok(response)
}

async fn finish(app: &App, callback: &Callback, sign_in: &SignIn) -> anyhow::Result<String> {
    let code = callback.code.as_ref().with_context(|| {
        let error = callback.error.as_deref().unwrap_or("nothing");
        format!("the Hub sent {error:?} instead of a code")
    })?;
    let (user, tokens) = app.hub.finish_sign_in(code, sign_in, app.clock.now()).await?;
    app.sessions.start(&user, &tokens).await
}

/// The page of Trips that `to` names, or the front page if it names anything else.
fn inside(app: &App, to: &str) -> Url {
    let home = &app.config.app_url;
    match home.join(to) {
        Ok(url) if url.origin() == home.origin() && !url.path().starts_with("/auth/") => url,
        _ => home.clone(),
    }
}

/// What the signed-out page says went wrong.
enum Problem {
    Hub,
    SignIn,
}

fn failed(error: &anyhow::Error, problem: Problem, to: &str) -> Response {
    tracing::warn!("signing someone in: {error:#}");
    let query = form_urlencoded::Serializer::new(String::new())
        .append_pair(
            "problem",
            match problem {
                Problem::Hub => "hub",
                Problem::SignIn => "sign-in",
            },
        )
        .append_pair("to", to)
        .finish();
    Redirect::to(&format!("/signed-out?{query}")).into_response()
}

#[derive(Deserialize)]
struct SignOut {
    everywhere: bool,
}

#[derive(Serialize)]
struct Next {
    next: String,
}

/// Works whether or not the session still stands or the Hub answers: nobody
/// has to stay signed in on a shared computer. The browser keeps its cookie,
/// now worth nothing, so that `/` knows not to sign it in again.
async fn sign_out(
    State(app): State<Arc<App>>,
    headers: HeaderMap,
    Body(SignOut { everywhere }): Body<SignOut>,
) -> Result<Json<Next>, Error> {
    let mut next = "/signed-out".to_owned();
    if let Some(cookie) = guard::session_cookie(&headers) {
        if !everywhere {
            app.sessions.end(&cookie).await?;
        } else if let Some(id_token) = app.sessions.end_all(&cookie).await? {
            match app.hub.sign_out_everywhere_url(&id_token).await {
                Ok(url) => next = url.into(),
                // Every session here has ended, which is what the User asked for.
                Err(error) => tracing::warn!("signing out at the Hub: {error:#}"),
            }
        }
    }
    Ok(Json(Next { next }))
}
