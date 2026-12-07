---
name: ClaudeX
description: The turf owner's phone app, built around one strip of the operating day.
colors:
  navy: "#0d1b34"
  on-navy: "#ffffff"
  on-navy-muted: "#b8c3d9"
  ground: "#f2f4f8"
  card: "#ffffff"
  line: "#e2e6ee"
  line-strong: "#d3d9e4"
  ink: "#0f1b33"
  ink-secondary: "#44506a"
  ink-muted: "#5c6781"
  cloudex-blue: "#1f6feb"
  cloudex-blue-ink: "#1558c9"
  cloudex-blue-soft: "#e8f0fe"
  emerald: "#0e9f6e"
  emerald-ink: "#046c4a"
  emerald-button: "#0b7a55"
  emerald-soft: "#e1f5ec"
  amber: "#f5a524"
  amber-ink: "#7d4a00"
  amber-soft: "#fff2d9"
  red: "#d93636"
  red-ink: "#b42323"
  red-soft: "#fdecec"
  grey-fill: "#8792a8"
  grey-soft: "#eceff4"
  played-green: "#5f9e86"
typography:
  display:
    fontFamily: "Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "26px"
    fontWeight: 700
    lineHeight: 1.1
    letterSpacing: "-0.02em"
    fontFeature: "'tnum', 'cv11', 'ss01'"
  headline:
    fontFamily: "Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "22px"
    fontWeight: 700
    lineHeight: 1.2
    letterSpacing: "-0.02em"
  title:
    fontFamily: "Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "17px"
    fontWeight: 650
    lineHeight: 1.3
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "15px"
    fontWeight: 400
    lineHeight: 1.45
    fontFeature: "'cv11', 'ss01'"
  label:
    fontFamily: "Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "13px"
    fontWeight: 500
    lineHeight: 1.4
  caption:
    fontFamily: "Inter, system-ui, -apple-system, Segoe UI, Roboto, sans-serif"
    fontSize: "12px"
    fontWeight: 500
    lineHeight: 1.4
rounded:
  cell: "4px"
  sm: "8px"
  control: "12px"
  card: "14px"
  sheet: "20px"
  pill: "999px"
spacing:
  hairline: "2px"
  xs: "6px"
  sm: "10px"
  md: "16px"
  lg: "20px"
components:
  button-primary:
    backgroundColor: "{colors.cloudex-blue}"
    textColor: "{colors.on-navy}"
    typography: "{typography.body}"
    rounded: "{rounded.control}"
    padding: "0 18px"
    height: "48px"
  button-primary-hover:
    backgroundColor: "{colors.cloudex-blue-ink}"
  button-money:
    backgroundColor: "{colors.emerald-button}"
    textColor: "{colors.on-navy}"
    rounded: "{rounded.control}"
    padding: "0 18px"
    height: "48px"
  button-secondary:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0 18px"
    height: "48px"
  button-danger:
    backgroundColor: "{colors.card}"
    textColor: "{colors.red-ink}"
    rounded: "{rounded.control}"
    height: "48px"
  button-danger-solid:
    backgroundColor: "{colors.red}"
    textColor: "{colors.on-navy}"
    rounded: "{rounded.control}"
    height: "48px"
  button-small:
    rounded: "10px"
    padding: "0 14px"
    height: "38px"
  fab:
    backgroundColor: "{colors.cloudex-blue}"
    textColor: "{colors.on-navy}"
    rounded: "{rounded.pill}"
    padding: "0 20px 0 16px"
    height: "54px"
  card:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.card}"
    padding: "16px"
  stat-card-attention:
    backgroundColor: "{colors.amber-soft}"
    textColor: "{colors.amber-ink}"
    rounded: "{rounded.card}"
    padding: "14px"
  input:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink}"
    rounded: "{rounded.control}"
    padding: "0 14px"
    height: "48px"
  pill-neutral:
    backgroundColor: "{colors.grey-soft}"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.pill}"
    padding: "0 9px"
    height: "24px"
  pill-paid:
    backgroundColor: "{colors.emerald-soft}"
    textColor: "{colors.emerald-ink}"
  pill-owner-action:
    backgroundColor: "{colors.amber-soft}"
    textColor: "{colors.amber-ink}"
  pill-cancelled:
    backgroundColor: "{colors.red-soft}"
    textColor: "{colors.red-ink}"
  chip:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink-secondary}"
    rounded: "{rounded.pill}"
    padding: "0 14px"
    height: "36px"
  chip-selected:
    backgroundColor: "{colors.navy}"
    textColor: "{colors.on-navy}"
  topbar:
    backgroundColor: "{colors.navy}"
    textColor: "{colors.on-navy}"
    padding: "14px 16px 16px"
  tabbar:
    backgroundColor: "{colors.card}"
    textColor: "{colors.ink-muted}"
    height: "64px"
  tab-active:
    textColor: "{colors.cloudex-blue-ink}"
  toast:
    backgroundColor: "{colors.navy}"
    textColor: "{colors.on-navy}"
    rounded: "{rounded.control}"
    padding: "12px 16px"
---

# Design System: ClaudeX

> Platform note: the owner app is now React Native (Expo + NativeWind) in `owner-app/`. Tokens live in `owner-app/tailwind.config.js` and `owner-app/components/theme.ts`. Sections below that describe web-only details (hover, CSS focus rings, the PWA tab bar) apply to the WhatsApp simulator page and to the Expo web preview.

## Overview

**Creative North Star: "The Day Strip"**

The owner's operating day is the main object of every screen. A deep navy header band holds the business, the date and, on Home and Slots, a full-width ribbon of the day's slots coloured by state with a blue marker at the current time. Everything else sits below on a light grey-blue ground as white, softly rounded cards. The numbers are a quick read; the day itself is the thing being run.

The system is plain and dense in the way a good operations tool is: one typeface, a tight scale, tabular numerals on every time and rupee amount, line icons drawn as SVG, and colour that always means something. Colour is a vocabulary of exactly four meanings (act, paid, owner must act, destroy), and the rest of the interface is navy, white and grey. It is built for one thumb, outdoors, on a low-end Android phone: 44px minimum targets, 48px controls, no hover-dependent affordances.

The client's design system is binding (PRODUCT.md): deep navy, ClaudeX blue, emerald, amber, white and light grey, Inter, rounded cards, minimal shadows, line icons. No sidebars, no gradients, no tables, no excess charts.

**Key Characteristics:**
- Navy header band over a grey-blue ground; white cards with one soft shadow.
- The Day Strip as the signature view of time.
- Four-meaning colour: blue acts, emerald is paid, amber needs the owner, red destroys.
- Inter only, tabular numerals for money and times.
- 1.75px-stroke line icons, inline SVG.
- Five fixed bottom tabs; a blue floating New booking button above them.

## Colors

A navy-and-white operating palette where every saturated colour carries one fixed meaning.

### Primary
- **ClaudeX Blue** (cloudex-blue): primary actions (default button, the New booking FAB), selection (picked slot button, selected slot rows and their check, the active tab bar indicator), links and the Day Strip now-marker. Its darker **ClaudeX Blue Ink** (cloudex-blue-ink) is the hover state and the text colour for links, ghost buttons and the active tab label; **ClaudeX Blue Soft** (cloudex-blue-soft) tints selected rows, information notes and avatars.

### Secondary
- **Emerald** (emerald): the paid / confirmed state. Confirmed cells on the Day Strip, the "on" state of switches, and the primary button for actions that produce the paid or confirmed state (Verify, Record payment, Save payment, Mark completed). **Emerald Ink** and **Emerald Soft** form the paid pill and the WhatsApp contact button.
- **Played Green** (played-green): a dulled emerald for completed slots on the Day Strip, so finished play reads as past.

### Tertiary
- **Amber** (amber): "the owner must act", nothing else. Payment-to-verify cells and pills, the stat card for payments to verify when above zero, the Needs you note, the unread badge, the tab dot, and the offline banner. **Amber Ink** on **Amber Soft** is the readable pairing for text; dark text (#3a2300) sits on solid amber.
- **Red** (red, red-ink, red-soft): destructive actions and their outcomes only. The solid red button confirms a destructive sheet; the outlined danger button starts one; cancelled and rejected pills use the soft pairing; invalid fields get a 2px red inner ring.

### Neutral
- **Navy** (navy): the header band, the login screen, selected filter chips, toasts and the sheet backdrop tint.
- **On Navy / On Navy Muted** (on-navy, on-navy-muted): titles and secondary text inside the band.
- **Ground** (ground): the page under everything, and the background of bottom sheets.
- **Card** (card): cards, lists, inputs, the tab bar, sheet headers.
- **Line / Line Strong** (line, line-strong): row dividers; control outlines drawn as 1px inner rings.
- **Ink / Ink Secondary / Ink Muted** (ink, ink-secondary, ink-muted): primary text, supporting text, meta and labels.
- **Grey Fill / Grey Soft** (grey-fill, grey-soft): blocked slots on the strip; neutral pills, segmented-control track, disabled slot buttons.

### Named Rules
**The Four Meanings Rule.** Blue acts or selects. Emerald is paid or confirmed. Amber means the owner must act. Red destroys. A saturated colour that does not carry one of these four meanings does not belong on the screen.

**The Blue Is Not a Status Rule.** ClaudeX blue is reserved for primary actions, selection, links and the Day Strip now-marker. No booking, payment or slot status is ever blue.

**The Waiting Is Grey Rule.** States that wait on the customer (on hold, awaiting payment, unpaid, advance paid, expired, completed, refunded) are neutral grey. Amber is spent only when the next move is the owner's.

**The Money Button Rule.** The primary button of an action that produces the paid or confirmed state is emerald, not blue: Verify, Record payment, Save payment, Mark completed.

## Typography

**Display Font:** Inter (self-hosted variable, 100 to 900, with system-ui fallback)
**Body Font:** Inter
**Label/Mono Font:** Inter with tabular numerals; no second family.

**Character:** One family doing every job, separated by weight and size rather than by face. Headings tighten their tracking (-0.01em to -0.025em); everything numeric is tabular so times and rupees line up down a list. Character variants cv11 and ss01 are on globally.

### Hierarchy
- **Display** (700, 26px, 1.1, -0.02em): the big numbers: stat card values and the time on the booking detail band. The login headline steps up to 28px. Drops to 22px under 360px wide.
- **Headline** (700, 22px, 1.2, -0.02em): the screen title in the navy band; the payment amount on a payment card. Sheet titles sit just below at 18px.
- **Title** (650, 16 to 17px): section heads (17px), form-card heads, customer names on booking cards and contacts (16px). List-row titles are 600 at 15px.
- **Body** (400, 15px, 1.45): default text. Form inputs use 16px so mobile browsers do not zoom. Empty-state copy holds to 34ch.
- **Label** (500 to 600, 13px): stat labels, row meta, help text, booking codes, day labels, settings group heads.
- **Caption** (500 to 600, 12 to 12.5px): pills, Day Strip scale and legend, time sub-lines, tab labels (11.5px).

### Named Rules
**The Tabular Money Rule.** Every rupee amount, time, date number and booking code is set in tabular numerals.

**The Weight Not Case Rule.** Hierarchy comes from size and weight (400 / 500 / 600 / 650 / 700). No uppercase labels, no letter-spaced small caps above headings.

## Layout

A single phone column, max 560px wide, centred; on screens 600px and wider the column sits on a slightly darker ground (#e7ebf2) with a 1px outline. Screens are a navy top bar (14px plus safe area on top, 16px sides and bottom) followed by a content column with 16px padding and 20px gaps between sections. Inside a section, heads and content are 10px apart; cards in a stack are 10px apart; stat cards form a 2-column grid with 10px gaps; slot-picker buttons a 3-column grid with 8px gaps (2 columns under 360px).

The bottom tab bar is fixed at 64px plus the safe-area inset, five equal columns. The floating New booking button sits 16px above it, bottom-right, and collapses to a 54px circle once the page scrolls. Selection bars and sticky save bars dock just above the tab bar. Rows are at least 64px tall; every tappable control is at least 44px.

Filter and date chips scroll horizontally edge to edge (bleeding into the 16px gutter), never wrapping.

## Elevation & Depth

Depth is mostly tonal: the navy band against the grey ground, white cards on grey. Cards carry one soft, nearly invisible shadow; real lift is reserved for things that float over content. Outlines on controls are drawn as 1px inner rings (inset box-shadow), not borders, so they never change layout.

### Shadow Vocabulary
- **Card** (`box-shadow: 0 1px 2px rgba(13,27,52,0.06), 0 2px 8px rgba(13,27,52,0.04)`): every card, list, stat card, and the selected segment.
- **Bar up** (`box-shadow: 0 -1px 0 #e2e6ee, 0 -6px 20px rgba(13,27,52,0.05)`): the tab bar and the selection bar, casting upward.
- **Pop** (`box-shadow: 0 10px 30px rgba(13,27,52,0.16), 0 2px 6px rgba(13,27,52,0.08)`): bottom sheets and toasts.
- **FAB** (`box-shadow: 0 6px 16px rgba(13,27,52,0.22), 0 2px 4px rgba(13,27,52,0.12)`): the New booking button only.

### Named Rules
**The One Soft Shadow Rule.** A card at rest has exactly the Card shadow. Heavier shadows belong only to surfaces that float above the page: sheets, toasts, the FAB.

## Shapes

Softly rounded, never pill-shaped containers. Cards and lists are 14px; buttons, inputs, notes, toasts and slot buttons are 12px (10px for small buttons, 9px for segments inside a 12px track); icon tiles are 10px; sheets and the login card round only their top corners at 20px. Pills, chips and the FAB are fully round. Day Strip cells are 4px with 8px outer ends, so the whole strip reads as one rounded ribbon. Icons are 22px (18px small, 24px in the tab bar) line drawings on a 24px grid with a 1.75px round-capped stroke.

## Components

### Buttons
Solid, quiet and thumb-sized.
- **Shape:** gently rounded (12px), 48px tall, 600 weight at 15px; small variant is 38px, 10px radius, 14px text.
- **Primary:** deep navy with white text (Expo app; the earlier PWA used blue); press dims to 80%. Money-confirming actions (Verify, Book, Save) use the emerald button.
- **Money (success):** Emerald Button (#0b7a55) with white text (5.3:1, AA) for actions that produce paid or confirmed (see The Money Button Rule). The lighter Emerald (#0e9f6e) is for fills, dots and the Day Strip only; white text on it fails AA.
- **Secondary:** white with ink text and a 1px line-strong inner ring.
- **Danger:** white with red-ink text and a pale red ring to start a destructive flow; solid red to confirm it in the sheet.
- **Ghost:** transparent with blue-ink text, blue-soft on hover.
- **Busy / disabled:** 55% opacity, with an inline spinner while working.
- **FAB:** blue, 54px tall, fully round, icon plus "New booking"; collapses to an icon circle on scroll.

### Chips
- **Style:** white, 36px, fully round, ink-secondary 14px text, 1px line-strong ring; optional count at 75% opacity.
- **State:** selected chips turn solid navy with white text and drop the ring. Date chips are 52 by 58px tiles (14px radius) with weekday over day number.

### Pills (status)
- **Style:** 24px tall, fully round, 12.5px / 600, soft background with ink text in the same hue and a 6px leading dot in the text colour.
- **Tones:** emerald for confirmed / paid / received; amber for payment to verify; red for cancelled / rejected; grey for everything waiting on the customer or finished. Free slots use an outlined white pill with a hollow dot.

### Cards / Containers
- **Corner Style:** 14px.
- **Background:** white on the grey ground.
- **Shadow Strategy:** the Card shadow only (see Elevation & Depth).
- **Border:** none; internal dividers are 1px line.
- **Internal Padding:** 14 to 16px.
- **Stat card:** label with a 17px icon, a 26px value, a hint pinned to the bottom, min 96px tall. When it needs the owner it turns amber-soft with an amber inner ring and amber-ink text.
- **Booking card:** name and time on top with a status pill, then a divided footer with code, source and money.

### Inputs / Fields
- **Style:** white, 48px, 12px radius, 1px line-strong inner ring, 16px text; labels 14px / 600 above, help text 13px muted below. Rupee and phone prefixes sit inside the field.
- **Focus:** the ring thickens to 2px ClaudeX blue.
- **Error:** 2px red inner ring; form-level errors are a red-soft block with red-ink text.
- **Switch:** 48 by 28px grey track, emerald when on.
- **Segmented control:** grey-soft track, the pressed segment a white card with the Card shadow.

### Navigation
- **Top bar:** navy band, 22px / 700 white title with an optional muted sub-line, 44px icon buttons (back, bell with amber count badge ringed in navy). Sticky on list screens.
- **Tab bar:** white, five tabs with 24px icon over 11.5px label in ink-muted; the active tab turns blue-ink at 650 weight with a 28 by 3px blue bar at the top edge. An amber dot marks a tab that needs the owner.
- **Bottom sheets:** slide up from the bottom over a navy 45% backdrop, ground-coloured body, white head with a 36 by 4px grab handle.
- **Toasts:** navy, 12px radius, white 14.5px text, floating above the tab bar; errors on deep red (#5c1414).

### The Day Strip (signature)
A 34px-tall ribbon, full width inside the navy band, one button per slot with 2px gaps. Cells are coloured by slot state: free is an outlined transparent cell (1.5px white at 42%), on hold / awaiting payment is translucent white (neutral), payment to verify is amber, booked is emerald, played is played-green, blocked is grey-fill, past is a faint 8% white (booked past slots keep a 45% emerald). A 4px ClaudeX blue now-marker with a 1px white edge stands 5px proud above and below. Under it, a tabular time scale (start, middle, end) and a legend of only the states present. Tapping a cell jumps to that slot; cells compress vertically on press.

### Slot rows
Time column (84px, tabular, 650) then what and a status pill. Selected rows tint blue-soft and fill their check with blue. A row reached from the strip flashes blue-soft for 1.6s.

### Skeletons and empty states
Skeletons are flat #e4e8ef blocks that pulse in opacity (white at 10% inside the navy band), shaped like the content they replace. Empty states centre a 56px white icon tile, a 16px / 650 title, a 34ch muted line and, where there is a next step, a button.

### Motion
One easing curve, `cubic-bezier(0.22, 1, 0.36, 1)`: 120 to 260ms for presses, sheets, toasts and bars. Press feedback is a small scale-down. Reduced motion collapses all of it.

## Do's and Don'ts

### Do:
- **Do** keep the navy band at the top of every signed-in screen, and put the Day Strip in it on Home and Slots.
- **Do** use ClaudeX blue (#1f6feb) only for primary actions, selection, links and the Day Strip now-marker.
- **Do** make the primary button emerald for actions that produce the paid or confirmed state (Verify, Record payment, Save payment, Mark completed).
- **Do** show slot and booking state with a pill (soft tint, ink text, leading dot) and a text label, so status never relies on colour alone.
- **Do** keep waiting-on-customer states (on hold, awaiting payment) neutral grey.
- **Do** set every time, amount, date number and booking code in tabular numerals.
- **Do** draw icons as inline 24px-grid SVG with a 1.75px round stroke.
- **Do** give every tappable control at least 44px, and every form control 48px.
- **Do** give every empty list a title, a one-line explanation and the next action.

### Don't:
- **Don't** use blue for any booking, payment or slot status.
- **Don't** use amber for anything except "the owner must act".
- **Don't** mark slot or booking state with coloured side stripes on cards or rows; use pills.
- **Don't** use red except for destructive actions and their outcomes (cancelled, rejected, refund due).
- **Don't** add gradients, sidebars, data tables or decorative charts (client design system, PRODUCT.md).
- **Don't** stack a heavier shadow on a resting card; lift is for sheets, toasts and the FAB.
- **Don't** add uppercase eyebrow or kicker labels above headings; hierarchy comes from size and weight.
- **Don't** introduce a second typeface or icon font.
