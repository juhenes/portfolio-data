// Resume layout. Data comes from generated/resume-data.json (pnpm resume);
// metrics mirror the reference PDF: US Letter, 36pt x / 30pt y margins,
// Times-metric serif at 9.49pt body.
#let data = json(sys.inputs.at("data", default: "/generated/resume-data.json"))

#let body-size = 9.49pt
#let wrap-leading = 2.62pt // 11.25pt baseline-to-baseline inside a paragraph
#let item-gap = 3.92pt // 12.55pt between list items
#let line-gap = 3.97pt // 12.6pt between single-line rows (skills, certifications)
#let entry-gap = 6.37pt // 15pt from an entry's last line to the next entry
#let bullet-indent = 15pt

#set document(title: data.title, author: data.header.name)
#set page(paper: "us-letter", margin: (x: 36pt, y: 30pt), fill: white)
#set text(
  font: "Liberation Serif",
  fallback: false,
  size: body-size,
  fill: black,
  top-edge: "ascender",
  bottom-edge: "descender",
  hyphenate: false,
  lang: "en",
)
#set par(leading: wrap-leading, spacing: item-gap, justify: false)
#set block(spacing: item-gap)
#show link: set text(fill: black)

// Ordinal suffixes (97th, 2nd) as raised, 0.833em superscripts.
#let ordinals(body) = {
  show regex("\d+(st|nd|rd|th)\b"): it => {
    let digits = it.text.slice(0, -2)
    let suffix = it.text.slice(-2)
    digits + box(baseline: -0.412em, text(size: 0.833em, suffix))
  }
  body
}

// Plain strings where **double asterisks** mark bold runs.
#let rich(s) = s.split("**").enumerate().map(((i, part)) => if calc.odd(i) { strong(part) } else { part }).join()

// One line with a bold right-aligned date; a shared baseline even when the
// left side carries superscripts.
#let row(left, right) = block[#left#h(1fr)#strong(right)]

#let bullets(items) = for item in items {
  grid(
    columns: (bullet-indent, 1fr),
    place(dx: 4.5pt, dy: 2.83pt, circle(radius: 1.5pt, fill: black, stroke: none)),
    rich(item),
  )
}

// Entries keep together; the gap below wins over the next item's gap above.
#let entry(body) = block(breakable: false, above: item-gap, below: entry-gap, body)

// Title row plus optional italic subtitle, which sits at wrap spacing.
#let heading-row(left, right, subtitle: none) = block[
  #left#h(1fr)#strong(right)
  #if subtitle != none [\ #emph(subtitle)]
]

#let section(title, body) = {
  block(above: 8.8pt, below: 5.93pt, sticky: true, {
    set block(spacing: 0pt)
    text(size: 10pt, weight: "bold", tracking: 0.375pt, upper(title))
    v(1.97pt)
    line(length: 100%, stroke: 0.75pt + black)
  })
  body
}

// Header
#{
  set align(center)
  block(inset: (top: 3.76pt), below: 4.53pt, text(
    size: 15.49pt,
    weight: "bold",
    tracking: 0.195pt,
    data.header.name,
  ))
  block(above: 0pt, below: 9.24pt, {
    set text(size: 9.19pt)
    set par(leading: 3.65pt)
    let contact(c) = if c.at("url", default: none) == none { c.text } else { link(c.url, c.text) }
    data.header.rows.map(r => r.map(contact).join(" | ")).join(linebreak())
  })
}

#section("Education")[
  #for e in data.education {
    entry[
      #heading-row(strong(e.institution), e.date, subtitle: e.degree)
      #bullets(e.bullets)
    ]
  }
]

#section("Technical Skills")[
  #set block(spacing: line-gap)
  #for s in data.skills {
    block[#strong(s.label + ":") #s.text]
  }
]

#section("Experience")[
  #for e in data.experience {
    entry[
      #heading-row(strong(e.role), e.date, subtitle: e.subtitle)
      #bullets(e.bullets)
    ]
  }
]

#section("Key Development Projects")[
  #for p in data.projects {
    entry[
      #strong(p.title) (#p.technologies)
      #bullets(p.bullets)
    ]
  }
]

#section("Achievements")[
  #ordinals[
    #for a in data.awards {
      row([#strong(a.headline) | #a.detail], a.date)
    }
  ]
]

#section("Leadership")[
  #for l in data.leadership {
    entry[
      #row([#strong(l.role) | #l.organization], l.date)
      #bullets(l.bullets)
    ]
  }
]

#section("License and Certifications")[
  #set block(spacing: line-gap)
  #for c in data.certifications {
    row([#h(4pt)• #rich(c.name)], c.date)
  }
]

#context assert.eq(
  counter(page).final().first(),
  data.pages,
  message: "resume must be exactly " + str(data.pages) + " pages, got " + str(counter(page).final().first()),
)
