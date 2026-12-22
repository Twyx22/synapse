# Synapse brand system

## Identity

**Independent intelligence. Collective execution.**

Synapse is an independent, open-source collaborative agent runtime for OpenCode. It is built by [Matthieu Simon (Twyx22)](https://github.com/Twyx22), from a conviction that better AI engineering comes from combining the right capabilities, not from asking a single model to do everything.

The brand reflects an infrastructure mindset: explicit contracts, observable execution, measured resource use, local ownership and human approval. The ambition is to make collaboration between agents useful, not fashionable.

### Voice and positioning

- Product name: **Synapse** (title case in prose; `synapse-opencode` for the package; `synapse_*` for tools).
- Primary line: **Independent intelligence. Collective execution.**
- Descriptor: Collaborative agent runtime for OpenCode.
- Product promise: Coordinate independent agents. Review their work. Keep control.
- Attribution: Built by Twyx22. Independent of the OpenCode project.
- Do not use the project as an endorsement by OpenCode or a model provider.

## The junction

![Synapse brand lockup](../assets/brand/banner.svg)

The two angular routes form an abstract S without drawing a literal brain. They represent distinct agent paths and meet at a separate diamond, the coordination and review junction. Terminal dots represent independent endpoints. The custom drawn wordmark echoes the same routing geometry; no proprietary typeface or font file is required for the logo.

The junction is a conceptual symbol, not a diagram of the actual scheduler or a claim that every run is reviewed. The README architecture diagram remains the technical reference.

| Asset | Purpose |
| --- | --- |
| [Dark lockup](../assets/brand/logo-dark.svg) | On Deep Space or other dark backgrounds |
| [Light lockup](../assets/brand/logo-light.svg) | On white or light neutral backgrounds |
| [Black monochrome](../assets/brand/logo-mono-dark.svg) | Print and single-ink use on light surfaces |
| [White monochrome](../assets/brand/logo-mono-light.svg) | Single-ink use on dark surfaces |
| [Junction mark](../assets/brand/mark.svg) | Small applications on dark backgrounds |
| [Project icon SVG](../assets/brand/icon.svg) / [PNG](../assets/brand/icon.png) | Avatars and app-style square crops |
| [Repository banner](../assets/brand/banner.svg) | README, 1280 × 480 |
| [Social preview SVG](../assets/brand/social-preview.svg) / [PNG](../assets/brand/social-preview.png) | Open Graph / GitHub custom social image, 1280 × 640 |

Use a minimum of one diamond width of clear space around the artwork. Use the mark alone below 160 px lockup width; avoid displaying the mark below 24 px. Keep proportions unchanged. Never add bevels, glows, gradients to the mark itself, shadows, unofficial color variations or partner/provider logos inside it.

## Color

| Token | Hex | Role |
| --- | --- | --- |
| Deep Space | `#0B1018` | Main dark canvas |
| Signal Mint | `#66E5CE` | Routes, primary action, accent |
| Evidence Violet | `#A79BFF` | Coordination / review accent |
| Paper | `#EAF0F6` | Primary dark-theme text |
| Telemetry | `#9BAFC1` | Secondary labels on dark surfaces |
| Trace | `#263748` | Subtle separators / decorative grid |
| Light Signal | `#087F70` | Accent on light surfaces |
| Light Evidence | `#6553BE` | Review accent on light surfaces |
| Light Ink | `#132433` | Text on light surfaces |

Use high-contrast ink for instructions and metrics. Trace is decorative, not a text color. Do not rely on color alone for run status; add a text label. Mint does not mean success and violet does not mean approval: reserve explicit status words for actual engine states.

## Typography and layout

- Wordmark: only the supplied vector paths; do not typeset a substitute.
- Editorial text: system sans-serif (Inter if already installed, otherwise DejaVu Sans / Arial / system-ui).
- Code and telemetry: system monospace (JetBrains Mono if already installed, otherwise monospace).
- Layout: generous breathing room, left-aligned text, sparse grid accents, visible hierarchy.
- Diagrams: angular dependency routes; label direction and meaning. Prefer actual system diagrams to generic AI illustrations.
- Avoid robots, glowing brains, decorative binary, excessive badges and hype.

## Terminal

The compact ASCII junction is `>--<>--<`. It prefixes human-facing interactive headings; cyan is an approximation of Signal Mint in a standard terminal. Respect `NO_COLOR`, `TERM=dumb` and non-TTY output. Plain redirected output stays readable, structured JSON stays untouched, and status is always conveyed in words. Do not introduce branding into protocol messages, stored events, tool names, error messages or machine-readable reports.

## Reproducing raster assets

SVG is the source of truth. With librsvg installed, from the repository root:

```sh
rsvg-convert assets/brand/social-preview.svg -o assets/brand/social-preview.png
rsvg-convert -w 512 -h 512 assets/brand/icon.svg -o assets/brand/icon.png
```

Banner text uses available system fonts; DejaVu Sans is preferred for predictable rendering. The wordmark and icon are font-independent. For GitHub's social preview use the provided PNG through repository settings after approval; the draft does not change settings.

Read [the communications guide](COMMUNICATION.md) before publishing.
