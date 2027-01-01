# Setup notes

`.github/workflows/update-profile.yml` is the only scheduled workflow. Once a
day (00:17 UTC, though GitHub may start it late) it runs
`scripts/update-readme.mjs`, which fetches live data from the GitHub API and
commits the result. To refresh immediately: Actions → Update profile → Run
workflow.

If a run fails, nothing is committed and the last good version stays up.

## What to edit

| File | What it is | Edit by hand? |
|---|---|---|
| `README.md` | The profile page | Yes, except between `<!-- AUTO:… -->` markers |
| `data/projects.json` | Projects listed under "Things I've built"; uses `name`, `repo` and `objective` | Yes |
| `assets/art/*.svg` | Banner, illustration and icons | Yes |
| `assets/cards/*.svg` | Stat cards | No, regenerated daily |

## Run it locally

Needs Node 18+ and a GitHub token. There is nothing to install.

```bash
GITHUB_TOKEN=$(gh auth token) node scripts/update-readme.mjs
```

Private repositories are left out of the repo lists and language cards.
Totals such as commits and contributions use GitHub's own counts, which can
differ between a personal token and the one used by Actions.

## Permissions

The workflow uses the automatic `GITHUB_TOKEN`, so there are no secrets to
create. `Settings → Actions → General → Workflow permissions` must allow read
and write.

## Inactive files

The previous "Developer OS" profile is still here but no longer scheduled: the
other workflows (manual trigger only), `scripts/generate-os.mjs`,
`scripts/daily-ops.mjs`, `scripts/generate-icons.mjs`, the SVGs directly in
`assets/`, `assets/icons/`, and the other files in `data/`.
