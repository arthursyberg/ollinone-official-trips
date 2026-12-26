//! `/api/map`: the map of the world, in tiles. scripts/update-map.mjs makes it
//! from Natural Earth, and says how the file is laid out. It is part of the
//! binary, so only the tiles that someone looks at take memory.

use std::sync::Arc;

use axum::{
    Router,
    body::Bytes,
    extract::Path,
    http::{HeaderMap, HeaderValue, header},
    routing::get,
};

use crate::{app::App, error::Error};

static WORLD: &[u8] = include_bytes!("../../map/world.bin");
/// Another one for every change of the file, so that a tile stays the same for good.
const VERSION: &str = include_str!("../../map/version");
/// A level has 2 to the power of its number tiles side by side.
const LEVELS: [u32; 4] = [0, 2, 4, 6];
const TILES: usize = 1 + 4_usize.pow(2) + 4_usize.pow(4) + 4_usize.pow(6);
const STARTS: usize = "TRIPSMAP".len();

pub fn routes() -> Router<Arc<App>> {
    Router::new().route("/api/map/{version}/{level}/{x}/{y}", get(tile))
}

/// One tile, or nothing if it is all sea. It is packed already.
async fn tile(
    Path((version, level, x, y)): Path<(String, String, String, String)>,
) -> Result<(HeaderMap, Bytes), Error> {
    let number = |text: String| text.parse::<u32>().map_err(|_| Error::NotFound);
    let found = find(number(level)?, number(x)?, number(y)?).filter(|_| version == VERSION);
    let tile = found.ok_or(Error::NotFound)?;
    let mut headers = HeaderMap::new();
    let mut set = |name, value| headers.insert(name, HeaderValue::from_static(value));
    set(header::CONTENT_TYPE, "application/octet-stream");
    set(header::CACHE_CONTROL, "private, max-age=31536000, immutable");
    if !tile.is_empty() {
        set(header::CONTENT_ENCODING, "gzip");
    }
    Ok((headers, Bytes::from_static(tile)))
}

fn find(level: u32, x: u32, y: u32) -> Option<&'static [u8]> {
    let side = 1 << LEVELS.iter().find(|known| **known == level)?;
    if x >= side || y >= side {
        return None;
    }
    let before: usize = LEVELS
        .iter()
        .filter(|other| **other < level)
        .map(|other| 4_usize.pow(*other))
        .sum();
    let place = before + (y * side + x) as usize;
    let start = |place: usize| {
        let at = STARTS + place * 4;
        let bytes = WORLD.get(at..at + 4)?.try_into().ok()?;
        Some(STARTS + (TILES + 1) * 4 + u32::from_le_bytes(bytes) as usize)
    };
    WORLD.get(start(place)?..start(place + 1)?)
}
