//! What a Trip wears. The names are also in web/src/look.ts, with the colors
//! and shapes themselves beside it.

use serde::{Deserialize, Serialize};
use sqlx::FromRow;

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[serde(rename_all = "lowercase")]
#[sqlx(type_name = "text", rename_all = "lowercase")]
pub enum Colors {
    Coral,
    Lagoon,
    Plum,
    Moss,
    Rose,
    Clay,
    Mint,
    Lilac,
}

impl Colors {
    const ALL: [Self; 8] = [
        Self::Coral,
        Self::Lagoon,
        Self::Plum,
        Self::Moss,
        Self::Rose,
        Self::Clay,
        Self::Mint,
        Self::Lilac,
    ];
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, Deserialize, sqlx::Type)]
#[serde(rename_all = "lowercase")]
#[sqlx(type_name = "text", rename_all = "lowercase")]
pub enum Background {
    Sun,
    Rays,
    Rings,
    Quarters,
    Triangles,
    Scallops,
    Stripes,
    Arches,
    Steps,
    Halves,
}

impl Background {
    const ALL: [Self; 10] = [
        Self::Sun,
        Self::Rays,
        Self::Rings,
        Self::Quarters,
        Self::Triangles,
        Self::Scallops,
        Self::Stripes,
        Self::Arches,
        Self::Steps,
        Self::Halves,
    ];
}

#[derive(Clone, Copy, PartialEq, Eq, Serialize, FromRow)]
pub struct Look {
    pub colors: Colors,
    pub background: Background,
}

/// How many of the latest Trips a new one shares neither colors nor
/// background with.
const LATEST: usize = 4;

impl Look {
    /// A Look for a new Trip, by chance. `worn` has those of its Owner's
    /// other Trips, the last one made first.
    pub fn surprise(worn: &[Self]) -> anyhow::Result<Self> {
        let latest = &worn[..worn.len().min(LATEST)];
        let mut fresh = Vec::new();
        for colors in Colors::ALL {
            for background in Background::ALL {
                if !latest
                    .iter()
                    .any(|look| look.colors == colors || look.background == background)
                {
                    fresh.push(Self { colors, background });
                }
            }
        }
        // Someone with many Trips may have worn all of these before.
        let unworn: Vec<Self> = fresh.iter().copied().filter(|look| !worn.contains(look)).collect();
        let choices = if unworn.is_empty() { fresh } else { unworn };
        Ok(choices[getrandom::u32()? as usize % choices.len()])
    }
}
