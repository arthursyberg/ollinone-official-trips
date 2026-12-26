//! The Route of a Trip: its Towns in the order they are visited, and the line
//! that joins them. The one place that works it out, for the map and for
//! whatever else goes from Town to Town, such as Postcards.

use std::collections::HashMap;

use serde::Serialize;
use uuid::Uuid;

use crate::{
    plan::{Item, Moment, Plan, Which},
    routes::bookings::{Booking, Kind},
    town::Town,
};

#[derive(Default, Serialize)]
pub struct Route {
    /// Each once, by when the Trip first comes there.
    pub towns: Vec<Visited>,
    /// In the order they are traveled. Each starts where the last one ended,
    /// unless people fly in from different places.
    pub legs: Vec<Leg>,
}

#[derive(Serialize)]
pub struct Visited {
    pub town: Town,
    /// The numbers of the Days on which something happens there, nights
    /// included, in order. There is at least one.
    pub days: Vec<usize>,
}

/// From one of [`Route::towns`] to another, by their place in it.
#[derive(Clone, Copy, PartialEq, Eq, Serialize)]
pub struct Leg {
    pub from: usize,
    pub to: usize,
    pub flight: bool,
}

impl Route {
    /// It follows everything that is on a Day and has a Town, but for skipped Stops.
    pub fn through(plan: &Plan) -> Self {
        let mut journey = Journey::default();
        let flights: HashMap<Uuid, &Booking> = plan
            .bookings
            .iter()
            .filter(|booking| booking.kind == Kind::Flight)
            .map(|booking| (booking.id, booking))
            .collect();
        // Those that leave on a Day of the Trip and haven't yet.
        let mut waiting: HashMap<Uuid, Option<Town>> = plan
            .days
            .iter()
            .flat_map(|day| &day.items)
            .filter_map(|item| match item {
                Item::Moment(moment) if moment.moment == Which::Start && flights.contains_key(&moment.booking) => {
                    Some((moment.booking, moment.town))
                }
                _ => None,
            })
            .collect();

        for day in &plan.days {
            for item in &day.items {
                let town = match item {
                    Item::Stop(stop) if stop.skipped => continue,
                    Item::Stop(stop) => stop.town,
                    Item::Moment(moment) => moment.town,
                };
                match item {
                    Item::Moment(Moment { booking, moment, .. }) if flights.contains_key(booking) => match moment {
                        Which::Start => {
                            // Unless it has landed: over the date line, that can be on an earlier Day.
                            if waiting.remove(booking).is_some() {
                                journey.take_off(*booking, town);
                            }
                        }
                        _ => {
                            if let Some(from) = waiting.remove(booking) {
                                journey.take_off(*booking, from);
                            }
                            journey.land(*booking, town);
                        }
                    },
                    _ => journey.visit(town),
                }
                if let Some(town) = town {
                    let at = journey.number(town);
                    let days = &mut journey.route.towns[at].days;
                    if days.last() != Some(&day.number) {
                        days.push(day.number);
                    }
                }
            }
        }
        journey.route
    }
}

/// Where the travelers are while the plan is followed.
#[derive(Default)]
struct Journey {
    route: Route,
    numbers: HashMap<Town, usize>,
    here: Option<usize>,
    /// The flights that are in the air, and where each was last on the ground.
    aloft: Vec<(Uuid, Option<usize>)>,
    /// A flight landed in no Town that anyone gave, so the next one is where it went.
    flown: bool,
}

impl Journey {
    /// The place of a Town in the Route, which it gets when it is first asked for.
    fn number(&mut self, town: Town) -> usize {
        *self.numbers.entry(town).or_insert_with(|| {
            self.route.towns.push(Visited { town, days: vec![] });
            self.route.towns.len() - 1
        })
    }

    fn visit(&mut self, town: Option<Town>) {
        let Some(town) = town else { return };
        let to = self.number(town);
        let flight = self.flown || !self.aloft.is_empty();
        if let Some(from) = self.here.filter(|from| *from != to) {
            let leg = Leg { from, to, flight };
            // Two who fly together may have a Booking each.
            if self.route.legs.last() != Some(&leg) {
                self.route.legs.push(leg);
            }
        }
        self.flown = false;
        self.here = Some(to);
        // Between its two ends, a flight only stops over.
        if let Some((_, from)) = self.aloft.last_mut() {
            *from = Some(to);
        }
    }

    fn take_off(&mut self, flight: Uuid, town: Option<Town>) {
        if self.aloft.is_empty() {
            self.visit(town);
        } else if let Some(town) = town {
            // Nobody takes off twice, so this is someone else, who comes from elsewhere.
            self.here = Some(self.number(town));
        }
        self.aloft.push((flight, self.here));
    }

    fn land(&mut self, flight: Uuid, town: Option<Town>) {
        if let Some(at) = self.aloft.iter().position(|(aloft, _)| *aloft == flight) {
            // Only this one lands here, wherever the others are.
            let (_, from) = self.aloft.remove(at);
            let others = std::mem::take(&mut self.aloft);
            (self.here, self.flown) = (from, true);
            self.visit(town);
            self.aloft = others;
        } else {
            self.visit(town);
        }
    }
}
