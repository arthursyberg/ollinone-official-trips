// How the itinerary PDF looks. All it says comes from src/itinerary.rs, as data.
// What someone typed is only ever a string here, which Typst takes as it is:
// never give one to `eval`.
#let trip = json("itinerary.json")
#let ink = rgb("#1f2d2a")

// src/itinerary.rs marks the places where a long word may break. They become
// spaces too narrow to see, so that a word copied out of the PDF is still whole.
#let gap = "\u{200B}"
#let breaking(text) = text.split(gap).join(h(0.001pt))

// One line, which src/itinerary.rs says how to set.
#let families(line) = {
  // Figtree has no Vietnamese, and squashes its accents to make up for it.
  let latin = if line.vietnamese { () } else { ("Figtree",) }
  let others = ("Arabic", "Hebrew", "Thai", "Georgian", "Armenian", "Bengali", "Tamil", "Khmer", "Devanagari")
  (..latin, "Noto Sans", ..others.map(script => "Noto Sans " + script), "Noto Sans CJK " + line.han, "Noto Emoji")
}
#let said(line, ..style) = text(font: families(line), dir: if line.backwards { rtl } else { ltr }, ..style, breaking(line.text))
#let lettering = "Bowlby One"

#set document(title: trip.name.text.replace(gap, ""), date: none)
#set page(
  paper: "a4",
  margin: (x: 45pt, top: 45pt, bottom: 63pt),
  footer: context text(9.5pt)[
    All times are local #h(1fr) Page #counter(page).display() of #counter(page).final().first()
  ],
)
#set text(
  font: ("Figtree", "Noto Sans"),
  size: 11pt,
  fill: ink,
  lang: "en",
  number-type: "lining",
  // Or it would put spaces around the numbers in a Chinese or Japanese address.
  cjk-latin-spacing: none,
  // The same for every font, so that lines are equally far apart.
  top-edge: 0.7em,
  bottom-edge: 0em,
)
// Every line starts on the left as in the design, also those that read from right to left.
#set align(left)
#set par(leading: 0.8em, spacing: 0.8em)
#show heading: set block(above: 0pt, below: 0pt)
#show heading: set text(weight: "regular")

#heading(level: 1, layout(room => {
  let name(size, body) = text(
    size,
    body,
    font: if trip.lettered { lettering } else { families(trip.name) },
    weight: if trip.lettered { "regular" } else { "black" },
    dir: if trip.name.backwards { rtl } else { ltr },
  )
  // As large as its longest word allows.
  let widest = calc.max(1pt, ..trip.name.text.split(" ").filter(word => gap not in word).map(word => measure(name(33pt, word)).width))
  let long = gap in trip.name.text
  set par(leading: 0.45em)
  name(calc.max(18pt, calc.min(if long { 18pt } else { 33pt }, 33pt * (room.width / widest))), breaking(trip.name.text))
}))
#v(15pt, weak: true)
#said(trip.about, size: 12.5pt)
#v(16pt, weak: true)
#grid(columns: (3fr, 2fr), rows: 6pt, ..trip.colors.map(color => grid.cell(fill: rgb(color))[]))

#let entry(entry) = block(breakable: entry.long, width: 100%, above: 10pt, below: 10pt, grid(
  columns: (63pt, 1fr),
  text(weight: "bold", entry.time),
  block(width: 100%, stroke: (bottom: 0.6pt + rgb("#c9beb4")), inset: (bottom: 12pt), {
    let name = said(entry.name, weight: "bold")
    block(sticky: true, if entry.skipped { strike(name) } else { name })
    if entry.skipped { par[Skipped] }
    for line in entry.lines {
      if line.text == "" { v(0.4em) } else { par(said(line)) }
    }
    if entry.confirmation != none { par[Confirmation number: #said(entry.confirmation, weight: "bold")] }
  }),
))

#for section in trip.sections {
  block(sticky: true, above: 27pt, below: 18pt, heading(level: 2, {
    text(font: lettering, size: 16.5pt, section.title)
    if section.about != none {
      h(9pt)
      said(section.about, size: 12.5pt, weight: "medium")
    }
  }))
  for item in section.entries { entry(item) }
  if section.entries.len() == 0 [Nothing planned yet]
}
