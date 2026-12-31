# Crisis Hub

**A live globe of the world's most severe humanitarian emergencies, with UN figures updated nightly and direct ways to help.**

Live at [crisis-hub.vercel.app](https://crisis-hub.vercel.app).

I started this because every time a crisis was in the news, the people around
me wanted to help and did not know where to start, and by the time they found a
charity they trusted the news had moved on. Crisis Hub keeps all of it in one
place: what is happening, who is doing real work on the ground, and three
things you can do today.

![The globe stage](docs/screenshots/globe-stage.jpg)

![The Sudan dossier](docs/screenshots/sudan-dossier.jpg)

## What it does

- **Globe stage.** The home page is a full-screen WebGL Earth on black, drawn with an 8K NASA Blue Marble map and a custom shader for the day and night sides, city lights and clouds. Each crisis is a marker. Selecting one zooms in, outlines the affected area and opens a dossier.
- **Dossier.** A glass panel over the globe with the brief, two headline figures, the main ways to help, photographs and the latest UN reporting. Every view has its own link (`/#v=sudan`), and the browser's Back button returns to the globe. Press Cmd+K (or Ctrl+K) to search.
- **Figures that stay current.** The headline figures come from OCHA's Humanitarian API whenever it has a value from the last 18 months, each shown with its source and month. Hand-checked statistics fill the gaps.
- **Descent.** For Sudan, "See the place from above" flies from orbit down to Zamzam camp in North Darfur, over dated Copernicus Sentinel-2 scenes and 1 m Esri imagery.
- **Crisis briefings.** Each crisis has a page with background, sourced statistics, vetted organizations to support, ways to raise awareness and steps to press for policy change.

## Which crises are included

Crisis Hub covers 29 humanitarian emergencies. Each one is tracked by the UN with national data (OCHA, IOM or the IPC publish figures for it on the Humanitarian Data Exchange), and each situation gets exactly one page. Regional groupings that repeat country pages are left out, and so are long-running human rights situations that have no UN humanitarian response. The [methodology page](https://crisis-hub.vercel.app/methodology) has the details.

## How the data stays fresh

Two GitHub Actions run every night:

| Workflow | What it does |
| --- | --- |
| `update-data.yml` | Pulls the latest ReliefWeb reports for each crisis and the UN indicators (people in need, internally displaced, IPC Phase 3+ food insecurity) from HDX HAPI, then commits `src/data/reliefweb.json` and `src/data/live-stats.json`. Vercel redeploys on the commit. |
| `check-links.yml` | Opens every donate link and source link. The run fails, and GitHub sends a notification, when a page is gone (404 or 410) or a domain no longer resolves. Sites that block automated requests are listed as unverified for a manual check. |

## Tech stack

- **Framework:** Next.js 14 (App Router), TypeScript, static generation
- **3D:** Three.js through @react-three/fiber and drei, custom GLSL shaders
- **Styling:** Tailwind CSS
- **Data:** one JSON file per crisis, plus the two nightly feeds
- **Hosting:** Vercel

## Running it locally

```bash
npm ci
npm run dev                 # http://localhost:3000
npx tsc --noEmit -p .       # type check
npm run build               # production build
```

Refresh the automated data or check links by hand:

```bash
node scripts/update-reliefweb.mjs     # ReliefWeb reports
node scripts/update-live-stats.mjs    # UN indicators from HDX HAPI
node scripts/check-links.mjs          # donate and source links
```

Optional: request a free ReliefWeb appname (apidoc.reliefweb.int) and add it as the `RELIEFWEB_APPNAME` repository secret to use the official API from GitHub's servers.

## Project structure

```
crisis-hub/
├── .github/workflows/
│   ├── update-data.yml          # Nightly ReliefWeb + HDX refresh
│   └── check-links.yml          # Nightly link check
├── scripts/                     # Data refresh, link check, outlines, evidence imagery
├── public/
│   ├── textures/                # NASA Blue Marble maps
│   ├── geo/outlines.json        # Crisis outlines drawn on the globe
│   ├── evidence/                # Dated Sentinel-2 scenes for the descent
│   └── images/crises/           # Photography (Wikimedia Commons, credited)
└── src/
    ├── app/                     # Home, crisis pages, take action, resources, methodology, about
    ├── components/
    │   ├── explorer/            # Globe stage, dossier, search, cursor
    │   ├── cinematic/           # Globe, Earth shader, markers, outlines
    │   ├── descent/             # Fly-down scene for a crisis
    │   └── evidence/            # Before-and-after satellite views
    ├── data/
    │   ├── crises/*.json        # One file per crisis
    │   ├── reliefweb.json       # Nightly reports
    │   └── live-stats.json      # Nightly UN indicators
    └── lib/                     # Crisis loading, live figures, status colors
```

## Adding a crisis

1. Check that it meets the inclusion rule above.
2. Create `src/data/crises/<slug>.json` following `src/types/crisis.ts`, with coordinates, sourced statistics, context and three to five vetted organizations.
3. Add its country code to `ISO3` in `scripts/update-live-stats.mjs` if the UN publishes national figures for it.
4. Add an outline in `scripts/build-outlines.py` and regenerate `public/geo/outlines.json`.

The page, the sitemap entry and the globe marker are generated from the JSON file.

## Content principles

- Cite everything, preferring UN OCHA, UNHCR, IOM, the IPC, WHO and UNICEF.
- Never sensationalize. State the facts and their dates.
- Prioritize local journalists and organizations.
- Vet every organization through Charity Navigator, GiveWell, audits and presence on the ground.
- Credit every photograph with its photographer and license where it appears.

---

*Built and maintained by Arman Chaudhury.*
