//! What stands between the internet and the routes.

use std::sync::Arc;

use axum::{
    extract::{FromRequestParts, Request, State},
    http::{HeaderMap, HeaderValue, Method, StatusCode, header, request::Parts},
    middleware::Next,
    response::{IntoResponse, Redirect, Response},
};
use url::form_urlencoded;

use crate::{app::App, error::Error, routes::pages, sessions::Standing, users::User};

/// Holds the session's secret. A browser sends a `__Host-` cookie to this
/// address only, and no other App on the domain can set it.
const COOKIE: &str = "__Host-trips";

/// Nothing may come from any other address, or go to one. Loosen it only for
/// something a page makes itself, such as `blob:`.
const CONTENT_SECURITY_POLICY: &str = "default-src 'none'; script-src 'self'; style-src 'self'; \
    img-src 'self' blob:; font-src 'self'; connect-src 'self'; manifest-src 'self'; \
    form-action 'self'; base-uri 'none'; frame-ancestors 'none'";

/// The User a request comes from. A route that takes this can't be reached
/// without a session.
pub struct SignedIn(pub User);

impl<S: Sync> FromRequestParts<S> for SignedIn {
    type Rejection = Error;

    async fn from_request_parts(parts: &mut Parts, _: &S) -> Result<Self, Error> {
        parts.extensions.get().cloned().map(SignedIn).ok_or(Error::SignedOut)
    }
}

/// Lets only signed-in Users through. It is around every route that `app.rs`
/// doesn't list as open, including those that don't exist.
pub async fn session(State(app): State<Arc<App>>, mut request: Request, next: Next) -> Result<Response, Error> {
    let path = request
        .uri()
        .path_and_query()
        .map_or("/", |path| path.as_str())
        .to_owned();
    let page = request.method() == Method::GET && !path.starts_with("/api/");

    let Some(cookie) = session_cookie(request.headers()) else {
        // Never signed in here: the Hub does it without asking anything.
        return if page {
            Ok(to("/auth/sign-in", &path))
        } else {
            Err(Error::SignedOut)
        };
    };
    match app.sessions.check(&cookie).await? {
        Standing::SignedIn { user, renewed } => {
            request.extensions_mut().insert(user);
            let mut response = next.run(request).await;
            if renewed {
                keep_session_cookie(&mut response, &cookie);
            }
            Ok(response)
        }
        // Signed out on purpose, here or in another browser. Going straight to
        // the Hub would sign them in again at once.
        Standing::SignedOut if page => Ok(to("/signed-out", &path)),
        Standing::SignedOut => Err(Error::SignedOut),
        Standing::Refused => {
            let mut response = if page {
                to("/auth/sign-in", &path)
            } else {
                Error::SignedOut.into_response()
            };
            drop_session_cookie(&mut response);
            Ok(response)
        }
        // The page finds out from its first request, says so and tries again.
        Standing::HubUnavailable if page => {
            Ok((StatusCode::SERVICE_UNAVAILABLE, pages::shell(&app).await?).into_response())
        }
        Standing::HubUnavailable => Err(Error::HubUnavailable),
    }
}

fn to(place: &str, back_to: &str) -> Response {
    let query = form_urlencoded::Serializer::new(String::new())
        .append_pair("to", back_to)
        .finish();
    Redirect::to(&format!("{place}?{query}")).into_response()
}

/// Lets a request change something only if one of Trips' own pages sent it.
/// Other Apps are on the same site, so the cookie alone wouldn't stop them.
pub async fn own_pages(State(app): State<Arc<App>>, request: Request, next: Next) -> Result<Response, Error> {
    if request.method().is_safe() || from_own_page(&app, request.headers()) {
        Ok(next.run(request).await)
    } else {
        Err(Error::NotOurPage)
    }
}

fn from_own_page(app: &App, headers: &HeaderMap) -> bool {
    let header = |name| headers.get(name).and_then(|value| value.to_str().ok());
    match header("sec-fetch-site") {
        Some(site) => site == "same-origin",
        None => header("origin") == Some(&app.config.app_url.origin().ascii_serialization()),
    }
}

/// Adds what every answer needs. A route may set its own `Cache-Control`, and
/// a stricter content security policy.
pub async fn headers(request: Request, next: Next) -> Response {
    let mut response = next.run(request).await;
    let headers = response.headers_mut();
    let mut set = |name, value| headers.insert(name, HeaderValue::from_static(value));
    set(header::X_CONTENT_TYPE_OPTIONS, "nosniff");
    set(header::REFERRER_POLICY, "same-origin");
    headers
        .entry(header::CONTENT_SECURITY_POLICY)
        .or_insert(HeaderValue::from_static(CONTENT_SECURITY_POLICY));
    headers
        .entry(header::CACHE_CONTROL)
        .or_insert(HeaderValue::from_static("no-store"));
    response
}

/// Answers nothing until the database is up to date.
pub async fn started(State(app): State<Arc<App>>, request: Request, next: Next) -> Response {
    if app.has_started() {
        next.run(request).await
    } else {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            [(header::RETRY_AFTER, "1")],
            "starting",
        )
            .into_response()
    }
}

pub fn session_cookie(headers: &HeaderMap) -> Option<String> {
    cookie(headers, COOKIE)
}

pub fn cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|line| line.to_str().ok())
        .flat_map(|line| line.split("; "))
        .filter_map(|pair| pair.split_once('='))
        .find(|(found, _)| *found == name)
        .map(|(_, value)| value.to_owned())
}

/// Lasts as long as the Hub would renew the session without being asked to.
pub fn keep_session_cookie(response: &mut Response, value: &str) {
    set_cookie(response, COOKIE, value, crate::hub::SIGN_IN_LASTS.num_seconds());
}

fn drop_session_cookie(response: &mut Response) {
    set_cookie(response, COOKIE, "", 0);
}

/// Sets a cookie that pages can't read. `value` must need no quoting.
pub fn set_cookie(response: &mut Response, name: &str, value: &str, seconds: i64) {
    let cookie = format!("{name}={value}; Path=/; Max-Age={seconds}; Secure; HttpOnly; SameSite=Lax");
    let cookie = HeaderValue::try_from(cookie).expect("a cookie of plain text");
    response.headers_mut().append(header::SET_COOKIE, cookie);
}
