# sveltia-cms-auth

A Cloudflare Worker for GitHub sign in from a CMS page. This repo is a fork of `sveltia/sveltia-cms-auth`. Never push to the original project.

- The code is `src/index.js` and the tests are `test/index.test.js`.
- Run the tests with `pnpm test` (`node --test`). Run the checks with `pnpm check`, which does not run the tests.
- CI in `.github/workflows/ci.yml` runs the tests and the checks on every pull request and on `main`. It never deploys.
- The list of sites that may sign in is `ALLOWED_DOMAINS` in `wrangler.toml`.
- An agent must never deploy the Worker, and must never create or change anything on Cloudflare or in GitHub settings.

## State

- The Worker is live since 2026-12-26, with its GitHub OAuth app. The CMS form on `registry.opensensor.space` signs people in with it, so treat every change here as a change to a live sign in.
- A merge does not deploy. The owner deploys `main` by hand with the [README runbook](README.md#deploy), so the live version can be older than `main`, and the next deploy takes everything on `main` live.
- The owner's open steps are in `walkthru-earth/opensensor-space-firmware` issue 333.
- The old sign in worker is switched off and its repo is archived, so sign in on the admin page of `opensensor.space` is off until that page uses this Worker.
- Draft pull request 14 on `walkthru-earth/opensensor-space` moves that admin page to Sveltia. It must stay a draft until its `base_url` points here.
- Work here goes through a branch, a pull request, a review by a different agent, a green `test` check and a squash merge.

## Ecosystem

This repo is one part of OpenSensor. Read this before a change that crosses a repo boundary.

```mermaid
flowchart LR
  FW["opensensor-space-firmware<br/>boards write Parquet and STAC"] --> STORE[("object store<br/>one prefix per Thing")]
  APP["opensensor-space-mobile<br/>setup, sync, upload target"] --> FW
  SPEC["stac-opensensor<br/>the contract"] -.-> FW
  SPEC -.-> VAL
  SPEC -.-> REG
  STORE --> REG["opensensor-registry<br/>one file per Thing, daily Catalog and page"]
  VAL["opensensor-validator<br/>checks a store"] --> REG
  APP -. "registration form" .-> INTAKE["intake Worker<br/>in opensensor-registry"]
  INTAKE --> REG
  AUTH["sveltia-cms-auth<br/>sign in for the CMS form"] --> REG
  REG --> BROWSE["Portolan browser<br/>outside tool, explores the Catalog"]
  REG --> DASH["opensensor-space<br/>analysis and reports"]
```

| Repo | Role | Depends on |
| --- | --- | --- |
| `opensensor-space-firmware` | Boards write `thing=<uuid>/year=/month=/day=/data_HHMM` Parquet, a STAC File Item per file and one Collection per Thing | `stac-opensensor` |
| `opensensor-space-mobile` | Phone app, and a web app that only shows public readings and settings. The phone app sets up a Thing, syncs files, sets the upload target, opens the registration form | firmware wire contract, intake API |
| `stac-opensensor` | The spec, schemas and column list. Always use a pinned commit, the published schema pages can be older | none |
| `opensensor-registry` | `things/<uuid>.yaml` entries, the entry check, the daily build of the Catalog and page, the Sveltia form under `admin/`, the no-account intake under `intake/` | spec, validator, sign in worker |
| `opensensor-validator` | Checks STAC documents, links and Parquet footers of a store. Rules have the prefix `OST-` | spec |
| `sveltia-cms-auth` | Cloudflare Worker for GitHub sign in from the CMS form | none |
| `opensensor-space` | Public site for analysis, reports and blog posts. The dashboard there today is old and will be replaced | registry output |

Rules that hold in every repo.

- Providers are GitHub, the Cloudflare free tier and the object store. Add no other service.
- One scheduled run a day on GitHub runners.
- The spec is the contract. A change that another repo can observe starts there.
- No backward compatibility yet. Change a contract in all its consumers together.
- Each part has one job. The app is for setup, collecting and quick insights, the registry for the list and the checks, the Portolan browser for exploring, and `opensensor-space` for analysis.
- Text for people is in English and Egyptian Arabic, right to left and in the Cairo font, and more languages can be added. The CoreS3 screen stays in English. Machine output, logs and docs for developers stay in English. The plan is `opensensor-registry` issue 27.
- No secret values, no real email addresses and no detail about a weakness of a live service in any repo, issue or pull request.
- Every change is a branch and a pull request. The owner's open tasks are in `opensensor-space-firmware` issue 333.
- No long dashes, colons or semicolons in prose. Plain words.
