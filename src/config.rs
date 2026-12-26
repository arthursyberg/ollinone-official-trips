//! What the Hub and the image tell Trips, read once at start.

use std::{env, fs, path::PathBuf};

use anyhow::{Context, anyhow};
use base64::{Engine, engine::general_purpose::STANDARD};
use ed25519_dalek::VerifyingKey;
use url::Url;

pub struct Config {
    pub port: u16,
    /// Where browsers reach Trips, with no path. It changes when the Hub's
    /// domain does, so never store it or anything built from it.
    pub app_url: Url,
    pub database_url: String,
    pub client_id: String,
    pub client_secret: String,
    pub issuer: String,
    pub discovery_url: String,
    /// The Hub signs notices with the other half of this key.
    pub notice_key: VerifyingKey,
    /// The folder of the built pages.
    pub pages: PathBuf,
    /// The folder of the itinerary PDF's fonts.
    pub fonts: PathBuf,
    /// File storage, which is App Data.
    pub files: PathBuf,
}

impl Config {
    pub fn from_environment() -> anyhow::Result<Self> {
        Ok(Self {
            port: or("PORT", "8080").parse().context("PORT")?,
            app_url: need("OLLINONE_APP_URL")?.parse().context("OLLINONE_APP_URL")?,
            database_url: need("OLLINONE_POSTGRES_MAIN_URL")?,
            client_id: need("OLLINONE_OIDC_CLIENT_ID")?,
            client_secret: need("OLLINONE_OIDC_CLIENT_SECRET")?,
            issuer: need("OLLINONE_OIDC_ISSUER")?,
            discovery_url: need("OLLINONE_OIDC_DISCOVERY_URL")?,
            notice_key: key(&need("OLLINONE_NOTICE_KEY")?).context("OLLINONE_NOTICE_KEY")?,
            pages: or("TRIPS_PAGES", "web/dist").into(),
            fonts: or("TRIPS_FONTS", "fonts").into(),
            files: or("TRIPS_FILES", "/var/lib/trips/files").into(),
        })
    }

    /// Finds out at install, and not at someone's first upload, that file
    /// storage can't be written to.
    pub fn check_files(&self) -> anyhow::Result<()> {
        let probe = self.files.join(".writable");
        fs::write(&probe, "")
            .and_then(|()| fs::remove_file(&probe))
            .with_context(|| format!("writing to file storage at {}", self.files.display()))
    }
}

fn need(name: &str) -> anyhow::Result<String> {
    env::var(name).map_err(|_| anyhow!("{name} is not set"))
}

fn or(name: &str, default: &str) -> String {
    env::var(name).unwrap_or_else(|_| default.into())
}

fn key(text: &str) -> anyhow::Result<VerifyingKey> {
    let bytes: [u8; 32] = STANDARD
        .decode(text)?
        .try_into()
        .map_err(|_| anyhow!("not 32 bytes long"))?;
    Ok(VerifyingKey::from_bytes(&bytes)?)
}
