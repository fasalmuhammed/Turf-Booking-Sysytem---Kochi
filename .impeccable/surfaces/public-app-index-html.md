---
version: 1
slug: "public-app-index-html"
primary_target: "public/app/index.html"
related_targets: ["public/app/app.css"]
---

# Owner app (PWA) — /app/

Scope: the turf owner's phone app. Mode: Operate. Audience: non-technical turf owners and staff, on a phone at the turf. Job: see today, verify UPI payments, block or unblock slots, add walk-in bookings, collect balances, adjust settings. Constraints: five fixed bottom tabs (Home, Bookings, Slots, Payments, Settings), the client's design system (pinned), no sidebars, gradients, tables or excess charts. Build path: code-led (Operate surface, no image tools).

## Direction contract

THESIS: The owner's day as one strip of time. Every screen hangs off the operating day. The category default (a dashboard of KPI tiles over a data table) is refused: the numbers are a quick read, and the day itself is the main object.

OWN-WORLD: Deep navy shell (#0D1B34) as a committed header band, light grey-blue ground (#F2F4F8), white cards with 14px radius and a single soft shadow. Cloudex blue (#1F6FEB) only for primary actions, selection and live "now"; emerald for paid/confirmed, amber for waiting-on-owner, red only for destructive actions. Inter, one family, a tight 1.2 scale, tabular numerals for money and times. 1.75px line icons, drawn as SVG.

STORY: Open the app, see today's state in one look, act on whatever needs the owner (amber), and go back to the turf. Everything is reachable within two taps.

FIRST VIEWPORT: (Home, 390×844) The navy band holds the business name, today's date, the bell with an unread count and, under them, the Day Strip: a full-width ribbon of today's slots colored by state, with a blue now-marker. Below it on the grey ground: a 2×2 grid of stat cards (bookings, collected ₹, free slots, payments to verify; the last turns amber when it is above zero), then a "Needs you" row for payments to verify, then Upcoming. The New booking button sits bottom-right above the five-tab bar.

FORM: Brief-pinned client design system, standard mobile app shell; signature move is the Day Strip (Home and Slots; tap a cell to jump to that slot). The roll ran (seed reference recorded); the client-pinned system beats it per the pin rule, so no dealt challenger was adopted. seed:b1366b460d481594

FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance
