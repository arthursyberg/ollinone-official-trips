//! What pages send, checked before anything uses it.

use std::fmt;

use axum::{
    Json,
    extract::{FromRequest, Request},
};
use chrono::{Datelike, NaiveDate, NaiveTime};
use serde::{
    Deserialize, Deserializer, Serialize, Serializer,
    de::{DeserializeOwned, Error as _},
};

use crate::error::Error;

/// The JSON a request carries. Anything that doesn't fit `T` is refused as
/// `invalid`. It has to be the route's last argument.
pub struct Body<T>(pub T);

impl<T: DeserializeOwned, S: Send + Sync> FromRequest<S> for Body<T> {
    type Rejection = Error;

    async fn from_request(request: Request, state: &S) -> Result<Self, Error> {
        match Json::from_request(request, state).await {
            Ok(Json(body)) => Ok(Self(body)),
            Err(_) => Err(Error::Invalid),
        }
    }
}

/// A text that has to say something on one line, such as a name, without the
/// spaces around it.
pub fn line(text: &str, longest: usize) -> Result<String, Error> {
    let text = text.trim();
    if text.is_empty() || text.chars().count() > longest || text.contains(char::is_control) {
        return Err(Error::Invalid);
    }
    Ok(text.to_owned())
}

/// A text of any number of lines, or none, without the space around it.
pub fn text(text: &str, longest: usize) -> Result<String, Error> {
    let text = text.trim().replace("\r\n", "\n");
    if text.chars().count() > longest || text.contains(|c: char| c.is_control() && c != '\n' && c != '\t') {
        return Err(Error::Invalid);
    }
    Ok(text)
}

/// A text on one line, or none, without the spaces around it.
pub fn line_or_none(text: &str, longest: usize) -> Result<String, Error> {
    if text.trim().is_empty() {
        Ok(String::new())
    } else {
        line(text, longest)
    }
}

/// Whether someone alive could have gone then, or may still. Year 26 is a typo.
pub fn is_likely(date: NaiveDate) -> bool {
    (1900..2200).contains(&date.year())
}

/// A text that someone rewrote, as `{"was": "Lighthouse", "now": "Pemaquid"}`,
/// where `was` is the text they started from. Every text that more than one
/// page may change arrives like this.
#[derive(Deserialize)]
pub struct Rewrite {
    was: String,
    now: String,
}

impl Rewrite {
    /// What was written, before anything is checked.
    pub fn now(&self) -> &str {
        &self.now
    }

    /// The new text, as `checked` gives it. Refuses with `text_changed` if
    /// someone else rewrote it meanwhile, so that no words are overwritten.
    /// `current` is what is stored, in a row this transaction holds.
    pub fn over(self, current: &str, checked: impl Fn(&str) -> Result<String, Error>) -> Result<String, Error> {
        let now = checked(&self.now)?;
        // The same text twice is one save whose answer got lost.
        if current == self.was || current == now {
            Ok(now)
        } else {
            Err(Error::Conflict("text_changed"))
        }
    }
}

/// For a part of a change that may be left out, with
/// `#[serde(default, deserialize_with = "given")]` on an `Option`. A `null`
/// that is there has to fit `T`, and isn't taken for one that isn't.
pub fn given<'de, T: Deserialize<'de>, D: Deserializer<'de>>(from: D) -> Result<Option<T>, D::Error> {
    T::deserialize(from).map(Some)
}

/// A time as the clocks there show it, which pages write as `09:30`.
#[derive(Clone, Copy, PartialEq, PartialOrd, sqlx::Type)]
#[sqlx(transparent)]
pub struct TimeOfDay(NaiveTime);

impl TimeOfDay {
    const HOW: &str = "%H:%M";
}

impl fmt::Display for TimeOfDay {
    fn fmt(&self, to: &mut fmt::Formatter) -> fmt::Result {
        self.0.format(Self::HOW).fmt(to)
    }
}

impl From<TimeOfDay> for NaiveTime {
    fn from(time: TimeOfDay) -> Self {
        time.0
    }
}

impl Serialize for TimeOfDay {
    fn serialize<S: Serializer>(&self, to: S) -> Result<S::Ok, S::Error> {
        to.collect_str(self)
    }
}

impl<'de> Deserialize<'de> for TimeOfDay {
    fn deserialize<D: Deserializer<'de>>(from: D) -> Result<Self, D::Error> {
        let time = String::deserialize(from)?;
        NaiveTime::parse_from_str(&time, Self::HOW)
            .map(Self)
            .map_err(D::Error::custom)
    }
}
