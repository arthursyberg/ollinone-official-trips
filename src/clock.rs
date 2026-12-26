//! The one clock. Nothing else may ask for the time, in Rust or in SQL, or
//! tests can't move it.

use chrono::{DateTime, Utc};

#[derive(Default)]
pub struct Clock {
    #[cfg(feature = "test-clock")]
    fixed: std::sync::RwLock<Option<DateTime<Utc>>>,
}

impl Clock {
    pub fn now(&self) -> DateTime<Utc> {
        #[cfg(feature = "test-clock")]
        if let Some(fixed) = *self.fixed.read().unwrap() {
            return fixed;
        }
        Utc::now()
    }

    /// Stops the clock at `now`.
    #[cfg(feature = "test-clock")]
    pub fn set(&self, now: DateTime<Utc>) {
        *self.fixed.write().unwrap() = Some(now);
    }
}
