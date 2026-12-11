# portfolio-data

Content, assets, schemas, and the static bundle builder behind the portfolio UIs. Content is authored as JSON, validated against versioned JSON Schemas, and published to Cloudflare Pages at `https://data.deogenesmaranan.dev`.

## Layout

```
content/profile.json              singleton
content/<collection>/<slug>.json  one file per entry
schemas/v1/<name>.schema.json     schema per singleton/collection
schemas/v1/_defs.schema.json      shared definitions
assets/                           optimized, committed media
assets-src/                       raw originals (gitignored)
content/resume.json               resume selector (canonical ids + whitelisted overrides)
templates/resume.typ              Typst resume layout
fonts/                            Liberation Serif (OFL) for deterministic resume builds
tests/fixtures/                   reference resume PDF for pnpm resume:diff
scripts/                          validate, build, optimize-assets, resume
```

## Commands

```sh
pnpm install
pnpm validate   # schema + id/slug, date order, asset existence checks
pnpm build      # writes dist/
pnpm optimize   # assets-src/ -> assets/ (add -- --force to redo all)
pnpm check      # validate + prettier check
pnpm resume     # generated/documents/resume.pdf via Typst 0.15.1
pnpm resume:diff # page-count check + text/position diff and PNGs vs the reference PDF
```

`CDN_BASE_URL` overrides the default `https://data.deogenesmaranan.dev`.

`RESUME_SOURCE=generated` (default) builds the Typst resume and publishes it in place of `assets/documents/resume.pdf`; `RESUME_SOURCE=reference` publishes the committed `assets/documents/resume.pdf` as is. Resume builds use only `fonts/` and `SOURCE_DATE_EPOCH` (default: last commit time), so output is byte-identical across machines. `pnpm resume:diff` needs poppler-utils.

## Output

| Path                          | Notes                                                             |
| ----------------------------- | ----------------------------------------------------------------- |
| `/v1/portfolio.json`          | Everything, deterministic (no timestamps); asset URLs absolute    |
| `/v1/<name>.json`             | `{ schemaVersion, data }` per singleton/collection                |
| `/v1/manifest.json`           | `version`, sha-256 `hash`, `generatedAt`, per-unit hashes, assets |
| `/llms.txt`                   | Generated from the same data                                      |
| `/assets/<path>.<hash>.<ext>` | Content-hashed, `immutable`                                       |
| `/static/<path>`              | Stable copies of `documents/` and `og/`, 1 hour cache             |
| `/schemas/v1/*`               | Published schemas (match each `$id`)                              |

## Conventions

- **Adding an entry:** create `content/<collection>/<slug>.json`. `id` must equal `<slug>`. Dated collections are sorted newest first at build time (ongoing `endDate: null` first, then latest `endDate`/`startDate`; single-date items by `date`, or the latest year in `displayDate` when `date` is `null`). Optional `order` only breaks same-date ties; `skills` sorts by its required `order`. The build emits sequential `order` (1..N) in `dist/`.
- **Adding a collection:** create `content/<name>/` and `schemas/v1/<name>.schema.json`. No script changes; it appears in `portfolio.json`, `/v1/<name>.json`, the manifest, and `llms.txt` (generic section unless a renderer is added in `scripts/lib/llms.mjs`).
- **Schema evolution:** `v1` is additive only (new optional fields). Breaking changes go in `schemas/v2/`. Every item accepts a free-form `meta: {}` for extensions.
- **Raw values:** full `https://` URLs; `startDate`/`endDate` as `YYYY-MM` (`endDate: null` means present) with optional `displayDate`; numeric ratings (`{ "value": 90.96, "scale": 100 }`); semantic `icon` keys (`github`, `cpu`, `shield`, ...) mapped to icon sets by each UI; E.164 phone numbers.
- **Assets:** reference as paths relative to `assets/` (e.g. `images/projects/ngiml.webp`) in any field typed `assetRef`; the build rewrites them to hashed CDN URLs.
- **Project media:** `media: [{ type, src, alt, poster?, caption? }]` where `type` selects a UI renderer (`image`, `video`, ...); `highlights: [{ title, detail, icon? }]`.

## Publishing

`.github/workflows/publish.yml` validates on pull requests. On push to `main` it builds, deploys `dist/` to Cloudflare Pages, and POSTs to each URL in `UI_DEPLOY_HOOKS` (comma- or newline-separated; skipped if empty).

Secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `UI_DEPLOY_HOOKS`. Optional variables: `CDN_BASE_URL`, `CF_PAGES_PROJECT`.
