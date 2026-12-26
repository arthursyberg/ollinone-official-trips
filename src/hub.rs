//! The Hub's OpenID Connect Provider, as OllinOne's docs/app-package.md
//! describes it. Trips calls it over plain HTTP inside the Core.

use std::time::Duration;

use anyhow::{Context, anyhow, bail, ensure};
use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use chrono::{DateTime, TimeDelta, Utc};
use jsonwebtoken::{Algorithm, DecodingKey, Validation, jwk::JwkSet};
use reqwest::Client;
use serde::Deserialize;
use sha2::{Digest, Sha256};
use tokio::sync::OnceCell;
use url::Url;

use crate::{config::Config, users::User};

pub const CALLBACK: &str = "/auth/callback";

/// How long the Hub's refresh tokens last from their last use.
pub const SIGN_IN_LASTS: TimeDelta = TimeDelta::days(30);

/// How long the Hub's access tokens last, at most.
const ACCESS_LASTS: i64 = 15 * 60;

/// How far the Hub's clock may be off.
const CLOCKS_DIFFER: TimeDelta = TimeDelta::minutes(1);

pub struct Hub {
    http: Client,
    issuer: String,
    discovery_url: String,
    client_id: String,
    client_secret: String,
    callback: String,
    after_sign_out: String,
    /// Asked for at the first sign-in: the Hub may start later than Trips.
    endpoints: OnceCell<Endpoints>,
}

#[derive(Deserialize)]
struct Endpoints {
    issuer: String,
    authorization_endpoint: Url,
    end_session_endpoint: Url,
    token_endpoint: Url,
    revocation_endpoint: Url,
    jwks_uri: Url,
}

/// What Trips keeps between sending a browser to the Hub and its return.
pub struct SignIn {
    pub state: String,
    pub nonce: String,
    /// The PKCE secret, which only the server that asked can know.
    pub verifier: String,
}

#[derive(Deserialize)]
pub struct Tokens {
    pub refresh_token: String,
    pub id_token: String,
    #[serde(default)]
    expires_in: Option<i64>,
}

impl Tokens {
    /// When the access token runs out, if it was handed out at `now`.
    pub fn renew_at(&self, now: DateTime<Utc>) -> DateTime<Utc> {
        now + TimeDelta::seconds(self.expires_in.unwrap_or(ACCESS_LASTS).clamp(0, ACCESS_LASTS))
    }
}

#[derive(Deserialize)]
struct IdToken {
    sub: String,
    preferred_username: String,
    nonce: Option<String>,
    exp: i64,
}

/// Why the Hub gave no new tokens.
pub enum NotRenewed {
    /// It no longer accepts the refresh token, nearly always because it
    /// refuses the User.
    Refused,
    /// Anything else, which says nothing about the User.
    Unavailable(anyhow::Error),
}

impl Hub {
    pub fn new(config: &Config) -> anyhow::Result<Self> {
        Ok(Self {
            // Never through a proxy: the Hub is on the same machine.
            http: Client::builder().no_proxy().timeout(Duration::from_secs(10)).build()?,
            issuer: config.issuer.clone(),
            discovery_url: config.discovery_url.clone(),
            client_id: config.client_id.clone(),
            client_secret: config.client_secret.clone(),
            callback: config.app_url.join(CALLBACK)?.into(),
            after_sign_out: config.app_url.join("/")?.into(),
            endpoints: OnceCell::new(),
        })
    }

    async fn endpoints(&self) -> anyhow::Result<&Endpoints> {
        self.endpoints
            .get_or_try_init(async || {
                let response = self.http.get(&self.discovery_url).send().await?;
                let found: Endpoints = response.error_for_status()?.json().await?;
                ensure!(found.issuer == self.issuer, "the Hub names another issuer");
                Ok(found)
            })
            .await
            .context("asking the Hub for its endpoints")
    }

    /// Where to send a browser to be signed in.
    pub async fn sign_in_url(&self, sign_in: &SignIn) -> anyhow::Result<Url> {
        let mut url = self.endpoints().await?.authorization_endpoint.clone();
        let challenge = URL_SAFE_NO_PAD.encode(Sha256::digest(&sign_in.verifier));
        url.query_pairs_mut()
            .append_pair("response_type", "code")
            .append_pair("client_id", &self.client_id)
            .append_pair("redirect_uri", &self.callback)
            .append_pair("scope", "openid profile offline_access")
            .append_pair("state", &sign_in.state)
            .append_pair("nonce", &sign_in.nonce)
            .append_pair("code_challenge", &challenge)
            .append_pair("code_challenge_method", "S256");
        Ok(url)
    }

    /// Finishes a sign-in with the code the browser came back with.
    pub async fn finish_sign_in(
        &self,
        code: &str,
        sign_in: &SignIn,
        now: DateTime<Utc>,
    ) -> anyhow::Result<(User, Tokens)> {
        let endpoints = self.endpoints().await?;
        let response = self
            .http
            .post(endpoints.token_endpoint.clone())
            .basic_auth(&self.client_id, Some(&self.client_secret))
            .form(&[
                ("grant_type", "authorization_code"),
                ("code", code),
                ("redirect_uri", &self.callback),
                ("code_verifier", &sign_in.verifier),
            ])
            .send()
            .await?;
        let tokens: Tokens = response.error_for_status()?.json().await?;

        // Fetched each time, so that a new key at the Hub just works.
        let keys = self.http.get(endpoints.jwks_uri.clone()).send().await?;
        let keys: JwkSet = keys.error_for_status()?.json().await?;
        let claims = self.read_id_token(&tokens.id_token, &keys)?;
        ensure!(
            claims.nonce.as_ref() == Some(&sign_in.nonce),
            "the ID token is for another sign-in"
        );
        let expires = DateTime::from_timestamp(claims.exp, 0).context("the ID token's expiry")?;
        ensure!(expires + CLOCKS_DIFFER > now, "the ID token has expired");

        let user = User {
            id: claims.sub,
            username: claims.preferred_username,
        };
        Ok((user, tokens))
    }

    fn read_id_token(&self, token: &str, keys: &JwkSet) -> anyhow::Result<IdToken> {
        let id = jsonwebtoken::decode_header(token)?.kid;
        let key = match id {
            Some(id) => keys.find(&id),
            None => keys.keys.first(),
        };
        let key = DecodingKey::from_jwk(key.ok_or_else(|| anyhow!("the ID token's key is unknown"))?)?;
        let mut rules = Validation::new(Algorithm::RS256);
        rules.set_issuer(&[&self.issuer]);
        rules.set_audience(&[&self.client_id]);
        rules.set_required_spec_claims(&["iss", "aud", "sub", "exp"]);
        // Checked by the caller, against Trips' own clock.
        rules.validate_exp = false;
        Ok(jsonwebtoken::decode(token, &key, &rules)?.claims)
    }

    /// Trades a refresh token for new tokens. It works once.
    pub async fn renew(&self, refresh_token: &str) -> Result<Tokens, NotRenewed> {
        self.try_renew(refresh_token)
            .await
            .map_err(NotRenewed::Unavailable)?
            .ok_or(NotRenewed::Refused)
    }

    async fn try_renew(&self, refresh_token: &str) -> anyhow::Result<Option<Tokens>> {
        let response = self
            .http
            .post(self.endpoints().await?.token_endpoint.clone())
            .basic_auth(&self.client_id, Some(&self.client_secret))
            .form(&[("grant_type", "refresh_token"), ("refresh_token", refresh_token)])
            .send()
            .await?;
        if response.status().is_success() {
            return Ok(Some(response.json().await?));
        }

        // The `error` decides, not the status (docs/app-package.md).
        #[derive(Deserialize)]
        struct Refusal {
            error: String,
        }
        let status = response.status();
        match response.json::<Refusal>().await {
            Ok(refusal) if refusal.error == "invalid_grant" => Ok(None),
            Ok(refusal) => bail!("the Hub answered {status} {}", refusal.error),
            Err(_) => bail!("the Hub answered {status}"),
        }
    }

    /// Tells the Hub that a refresh token won't be used again.
    pub async fn revoke(&self, refresh_token: &str) -> anyhow::Result<()> {
        self.http
            .post(self.endpoints().await?.revocation_endpoint.clone())
            .basic_auth(&self.client_id, Some(&self.client_secret))
            .form(&[("token", refresh_token), ("token_type_hint", "refresh_token")])
            .send()
            .await?
            .error_for_status()?;
        Ok(())
    }

    /// Where to send a browser so that the Hub ends every sign-in of this
    /// User in Trips. It comes back to `/`.
    pub async fn sign_out_everywhere_url(&self, id_token: &str) -> anyhow::Result<Url> {
        let mut url = self.endpoints().await?.end_session_endpoint.clone();
        url.query_pairs_mut()
            .append_pair("id_token_hint", id_token)
            .append_pair("post_logout_redirect_uri", &self.after_sign_out);
        Ok(url)
    }
}
