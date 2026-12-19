# Site Template

English | [简体中文](./README.zh.md)

Site content and deployment template: edit your content, push to `main`, and GitHub Actions builds and deploys the site to Cloudflare Pages automatically.

## Quick Start

Complete these four steps once; every push after that deploys automatically.

Before you begin, make sure `mise`, `pnpm`, and `wrangler` are installed locally.

### 1. Install Tools

```bash
mise run setup
```

### 2. Create a Cloudflare Pages Project

```bash
wrangler login
wrangler pages project create "my_site" --production-branch main
```

The default project name is `my_site`. If you use another name (for example, `my-site`), set `CLOUDFLARE_PAGES_PROJECT` to the same name; see [Optional Configuration](#optional-configuration). Do not connect this Pages project to Git auto-deploy in Cloudflare, or it will deploy in addition to GitHub Actions.

### 3. Configure GitHub Secrets

First, generate a keyring locally:

```bash
mise keygen -- --base64
```

Copy the complete single-line base64 output and back up `keys.json` generated in the repository root.

Then open `Settings → Environments` in your GitHub repository, create the `prod` environment, and add the following Environment Secrets:

| Name                       | Type   | Required | Value                                                                 |
| -------------------------- | ------ | -------- | --------------------------------------------------------------------- |
| `SEALED_PAGES_KEYRING_B64` | Secret | Yes      | The complete single-line base64 output from `mise keygen -- --base64` |
| `CLOUDFLARE_API_TOKEN`     | Secret | Yes      | Cloudflare API Token with at least `Pages → Edit` permission          |
| `CLOUDFLARE_ACCOUNT_ID`    | Secret | Yes      | Cloudflare account ID                                                 |

### 4. Push to main

Edit any document, then push:

```bash
git add .
git commit -m "first deploy"
git push
```

After pushing, open the `Actions` tab in your GitHub repository. Once `Deploy to Cloudflare Pages` succeeds, the deployment is complete. You can also trigger it manually from the Actions page.

## Daily Use

Local preview:

```bash
cp .env.example .env
mise preview
```

Local full build:

```bash
mise keygen
mise preview -- build
```

Run `mise preview -- --help` to see all options. If dependencies are already installed, add `--skip-install` to skip installation.

## Optional Configuration

### GitHub Environment Variables (`prod`)

All entries below are optional variables. Add them under Environment Variables in the `prod` environment, not under Secrets. If the `prod` environment is not configured, you can add them at the repository level under `Settings → Secrets and variables → Actions`. GitHub Actions does not read the local `.env` file.

| Name                       | Type     | Default                             | Description                                                                                                 |
| -------------------------- | -------- | ----------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_PAGES_PROJECT` | Variable | `my_site`                           | Cloudflare Pages project name, not an attached custom domain                                                |
| `SOURCE_REPOSITORY`        | Variable | `SJFCS/cloudnative.love`            | Site source repository in `owner/repository` format                                                         |
| `SOURCE_REF`               | Variable | `main`                              | Branch, tag, or commit of the site source repository                                                        |
| `CLOUDFLARE_PAGES_BRANCH`  | Variable | `main`                              | Wrangler deployment branch; should match the production branch of the Pages project                         |
| `CLOUDFLARE_ZONE`          | Variable | Empty                               | Zone ID or domain used for cache purging; skip cache purging when empty                                     |
| `NEXT_PUBLIC_SITE_URL`     | Variable | `site.url` in `.config/config.yaml` | Overrides the public site URL; must be a full `http(s)` URL                                                 |
| `NEXT_PUBLIC_NOINDEX`      | Variable | `false`                             | Set to `true` to prevent search engines from indexing the site                                              |
| `NEXT_TELEMETRY_DISABLED`  | Variable | `1`                                 | `1` disables Next.js telemetry; `0` enables it                                                              |
| `CF_SEND_TELEMETRY`        | Variable | `false`                             | `false` disables Cloudflare CLI telemetry; `true` enables it. Used only by GitHub Actions                   |
| `SOURCE_REPO_TOKEN`        | Secret   | No                                  | Required only for private source repositories, with read access; uses the default `GITHUB_TOKEN` when unset |

### Cloudflare API Token Permissions

Create the API Token with least privilege and scope it to the target account and relevant Zone:

| Permission                   | When it is needed                                             |
| ---------------------------- | ------------------------------------------------------------- |
| `Pages → Edit`               | Deploying Pages (required)                                    |
| `Zone → Cache Purge → Purge` | Purging the CDN cache when `CLOUDFLARE_ZONE` is configured    |
| `Zone → Zone → Read`         | When `CLOUDFLARE_ZONE` is a domain name rather than a Zone ID |

### Keyring Management

The keyring encrypts content and PDFs and must remain consistent across builds. `mise keygen` scans the `encrypted.id` declarations in `docs/`, `blog/`, and `.config/certificates.yaml`, generates a 32-byte random key for each missing entry, and writes the keys to `keys.json` in the repository root.

#### Generate the Keyring

```bash
mise keygen # generate keys.json
mise keygen -- --base64 # print the complete keyring as single-line base64
```

Configure the complete single-line base64 output as the GitHub Secret `SEALED_PAGES_KEYRING_B64` and back it up. Access to encrypted content depends on this keyring; if it is replaced, existing `#key=` share links cannot decrypt newly built content.

#### Inspect the Keyring

```bash
mise keygen -- --list # inspect keys and encrypted routes in the default keys.json
mise keygen -- --list --import path/to/keys.json # merge and inspect the specified keyring
mise keygen -- --list --import-base64 "<base64>" # merge and inspect a base64 keyring
```

#### Update the Keyring

After adding encrypted content, import the existing keyring before generating missing keys:

```bash
# When keys.json exists locally, add missing keys in place
mise keygen

# When the old keyring only exists in GitHub Secrets, import it and print the new base64
mise keygen -- --base64 --import-base64 "<base64>"

# Or import from a file
mise keygen -- --base64 --import path/to/keys.json
```

Without `--base64`, the merged result is written to `keys.json` in the repository root (use `--out <file>` to specify another path). Back up both `keys.json` and the complete base64 value stored in the Secret. When updating, always import the existing keyring first with `--import` or `--import-base64` to avoid losing historical keys.
