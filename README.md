# Site Template

English | [简体中文](./README.zh.md)

Site content and deployment template repository: `assets/`, `blog/`, and `docs/` hold content, `.config/` holds site configuration, and `.github/` holds the deployment pipeline. During deployment, GitHub Actions checks out the site source repository, replaces its `content/` and `lib/i18n.ts` with this repository's content and configuration, then runs the static build, generates encrypted PDFs, and deploys to Cloudflare Pages.

## Quick Start

### 1. Initialize the Project

```bash
mise run setup
```

### 2. Create a Cloudflare Pages Project

The default project name is `my_site`, and it can be overridden with the `CLOUDFLARE_PAGES_PROJECT` Repository Variable. Sign in to the target Cloudflare account and create a Direct Upload project:

```bash
wrangler login
wrangler pages project create "my_site" --production-branch main
```

You can also create the project under `Workers & Pages` in the Cloudflare Dashboard. The project name must match `CLOUDFLARE_PAGES_PROJECT`; if `my_site` does not satisfy Cloudflare's project naming rules, use a valid name such as `my-site` and override the variable accordingly. Do not connect Git auto-deploy to the same Pages project, otherwise it will publish alongside GitHub Actions.

### 3. Configure GitHub Variables and Secrets

Open `Settings → Secrets and variables → Actions` in the repository and configure Repository Variables and Repository Secrets. GitHub Actions does not read the local `.env` file.

#### Repository Variables

| Name                       | Default                  | Required | Description                                                                                |
| -------------------------- | ------------------------ | -------- | ------------------------------------------------------------------------------------------ |
| `CLOUDFLARE_PAGES_PROJECT` | `my_site`                | No       | Cloudflare Pages Direct Upload project name.                                               |
| `SOURCE_REPOSITORY`        | `SJFCS/cloudnative.love` | No       | Site source repository in `owner/repository` format.                                       |
| `SOURCE_REF`               | `main`                   | No       | Branch, tag, or commit of the site source repository.                                      |
| `CLOUDFLARE_PAGES_BRANCH`  | `main`                   | No       | Wrangler deployment branch; should match the Pages project's production branch.            |
| `CLOUDFLARE_ZONE`          | Empty                    | No       | Zone ID or domain used for cache purging; skip cache purging when empty.                   |
| `NEXT_PUBLIC_NOINDEX`      | `false`                  | No       | Set to `true` to disallow search engine indexing.                                          |
| `NEXT_TELEMETRY_DISABLED`  | `1`                      | No       | `1` disables Next.js telemetry; `0` enables it.                                            |
| `CF_SEND_TELEMETRY`        | `false`                  | No       | `false` disables Cloudflare CLI telemetry; `true` enables it. Used only by GitHub Actions. |

#### Repository Secrets

| Name                       | Default | Required | Description                                                                                              |
| -------------------------- | ------- | -------- | -------------------------------------------------------------------------------------------------------- |
| `SEALED_PAGES_KEYRING_B64` | None    | Yes      | Complete single-line base64 representation of `keys.json`; obtain it with `mise keygen -- --base64`.     |
| `CLOUDFLARE_API_TOKEN`     | None    | Yes      | API Token for the target Cloudflare account.                                                             |
| `CLOUDFLARE_ACCOUNT_ID`    | None    | Yes      | Target Cloudflare account ID.                                                                            |
| `SOURCE_REPO_TOKEN`        | None    | No       | Required only for private site source repositories, with read access; `GITHUB_TOKEN` is used when unset. |

`CLOUDFLARE_PAGES_PROJECT` defaults to `my_site` when unset. The public site URL is read from `site.url` in `.config/config.yaml`. `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` are required, and an empty `SEALED_PAGES_KEYRING_B64` stops the build at the `Restore keyring` step.

#### Cloudflare API Token Permissions

Create the API Token with least privilege and scope it to the target account and relevant Zone:

| Permission                   | When it is needed                                              |
| ---------------------------- | -------------------------------------------------------------- |
| `Pages → Edit`               | Deploying Pages (required).                                    |
| `Zone → Cache Purge → Purge` | Purging the CDN cache when `CLOUDFLARE_ZONE` is configured.    |
| `Zone → Zone → Read`         | When `CLOUDFLARE_ZONE` is a domain name rather than a Zone ID. |

### 4. Commit and Trigger Deployment

Pushing to the `main` branch runs `Deploy to Cloudflare Pages` automatically; you can also trigger it manually from the Actions page.

## Keyring Management

The keyring encrypts content and PDFs and must stay consistent across builds. `mise keygen` scans the `encrypted.id` declarations in `docs/`, `blog/`, and `.config/certificates.yaml`, generates a 32-byte random key for each missing entry, and writes them to `keys.json` in the repository root.

### Generate the Keyring

```bash
mise keygen # generate keys.json
mise keygen -- --base64 # print the complete keyring as single-line base64
```

Configure the complete single-line base64 output as the GitHub Secret `SEALED_PAGES_KEYRING_B64` and back it up. Access to encrypted content depends on this keyring; replacing it invalidates existing `#key=` share links for newly built content.

### Inspect the Keyring

```bash
mise keygen -- --list # inspect keys and encrypted routes in the default keys.json
mise keygen -- --list --import path/to/keys.json # inspect with an additional keyring
mise keygen -- --list --import-base64 "<base64>" # inspect with an additional base64 keyring
```

### Update the Keyring

After adding encrypted content, import the existing keyring first and then generate missing keys:

```bash
# When keys.json exists locally, add missing keys in place
mise keygen

# When the old keyring only exists in GitHub Secrets, import it and print the new base64
mise keygen -- --base64 --import-base64 "<base64>"

# Or import from a file
mise keygen -- --base64 --import path/to/keys.json
```

Without `--base64`, the merged result is written back to `keys.json` in the repository root (use `--out <file>` for another path). Back up both `keys.json` and the complete base64 stored in the secret. Always import the existing keyring with `--import` or `--import-base64` before adding new encrypted content to avoid losing existing keys.

## Local Preview and Build

Run `mise run setup` to install the required tools.

```bash
# Start a development preview: clone .src on first run, sync content via Mutagen, and run pnpm dev
mise preview

# Run a complete local build: sync, then run pnpm build and pnpm verify:static
mise keygen
mise preview -- build

# Skip pnpm install --frozen-lockfile when dependencies are already installed
mise preview -- --skip-install

# Show command options
mise preview -- --help
```

### Behavior

- On first run, the site source is cloned to `.src`; an existing directory is reused as-is and is never pulled automatically. Update the source with `git -C .src pull`, or delete `.src` and run the command again to reset the entire preview environment.
- Mutagen synchronizes real files (no symlinks) through five `one-way-replica` sessions: `docs/`, `blog/`, and `assets/` sync to same-named directories under `.src/content/`; `.config/` syncs to `.src/content/` while ignoring `docs/`, `blog/`, and `assets/`; `.config/i18n.ts` syncs separately to `.src/lib/i18n.ts`.
- Edit content in `docs/`, `blog/`, `assets/`, and `.config/` in the template repository. Dev mode watches and syncs changes continuously and terminates the sessions on exit, `Ctrl+C`, or `SIGTERM`; build mode terminates them after the initial sync completes.
- Build output is written to `.src/out`. A build reuses `.src/.sealed/keys.json`, or copies `keys.json` generated by `mise keygen` in the template root if the preview keyring is missing; if neither exists, the build stops and asks you to generate one first. To switch keyrings, update or delete `.src/.sealed/keys.json` first.
- `.src` is ignored by `.gitignore` and contains the source checkout, dependencies, and generated `.sealed/`, `.next/`, and `out/` directories. Deleting `.src` resets the entire preview environment.

### Custom Source Repository

Copy `.env.example` to `.env` to configure the source repository used by local preview:

| Variable                  | Default                   | Description                                                                                                                                                                                   |
| ------------------------- | ------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SOURCE_REPOSITORY`       | `SJFCS/cloudnative.love`  | Site source repository; accepts `owner/repository`, a URL, or a local path.                                                                                                                   |
| `SOURCE_REF`              | Repository default branch | Branch, tag, or commit; applies only to the initial clone.                                                                                                                                    |
| `PREVIEW_DIR`             | `.src`                    | Preview directory, resolved relative to the template repository root. Inside the template repository only `.src` is allowed; use an absolute path outside the repository for other locations. |
| `NEXT_PUBLIC_NOINDEX`     | `false`                   | Set to `true` to disallow search engine indexing.                                                                                                                                             |
| `NEXT_TELEMETRY_DISABLED` | Unset                     | Set to `1` to disable Next.js telemetry. Dev mode does not set it automatically; the build script defaults to `1`.                                                                            |
| `CHROME_PATH`             | Auto-detected             | Optional override for the Chrome/Chromium executable used to export encrypted PDFs. When unset, common installation paths and `PATH` are searched.                                            |
