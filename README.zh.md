# Site Template

简体中文 | [English](./README.md)

站点内容与部署模板仓库：`assets/`、`blog/`、`docs/` 存放内容，`.config/` 存放站点配置，`.github/` 存放部署流水线。部署时，GitHub Actions 会检出站点源码仓库，用本仓库的内容与配置替换其 `content/` 与 `lib/i18n.ts`，随后执行静态构建、生成加密 PDF，并发布到 Cloudflare Pages。

## 快速开始

### 1. 初始化项目

```bash
mise run setup
```

### 2. 创建 Cloudflare Pages 项目

默认项目名为 `my_site`，可通过 `CLOUDFLARE_PAGES_PROJECT` 变量覆盖。先登录目标 Cloudflare 账户，再创建 Direct Upload 项目：

```bash
wrangler login
wrangler pages project create "my_site" --production-branch main
```

也可以在 Cloudflare Dashboard 的 `Workers & Pages` 中创建。项目名需与 `CLOUDFLARE_PAGES_PROJECT` 保持一致；如果 `my_site` 不符合 Cloudflare 项目命名规则，可改用 `my-site` 等名称并同步覆盖该变量。`CLOUDFLARE_PAGES_PROJECT` 应填写 Cloudflare Pages 项目名本身，而不是绑定的自定义域名。不要为同一个 Pages 项目连接 Git 自动部署，否则会与 GitHub Actions 重复发布。

### 3. 配置 GitHub Environment（prod）的 Variables 和 Secrets

进入仓库的 `Settings → Environments → prod`，配置 Environment Variables 与 Environment Secrets。工作流 `.github/workflows/deploy-cloudflare-pages.yml` 的 `deploy` 任务通过 `environment: prod` 指定该环境，因此 CI 优先读取 `prod` 环境中的变量和 Secrets；如果 `prod` 环境未配置，则会回退到仓库级 `Settings → Secrets and variables → Actions` 配置。GitHub Actions 不会读取本地的 `.env` 文件。

#### Environment Secrets（prod）

| 名称                       | 默认值 | 必填 | 说明                                                                 |
| -------------------------- | ------ | ---- | -------------------------------------------------------------------- |
| `SEALED_PAGES_KEYRING_B64` | 无     | 是   | `keys.json` 的完整单行 base64，可通过 `mise keygen -- --base64` 获取 |
| `CLOUDFLARE_API_TOKEN`     | 无     | 是   | 目标 Cloudflare 账户的 API Token                                     |
| `CLOUDFLARE_ACCOUNT_ID`    | 无     | 是   | 目标 Cloudflare 账户 ID                                              |
| `SOURCE_REPO_TOKEN`        | 无     | 否   | 仅私有源码仓库需要，需具备读取权限；未设置时使用默认 `GITHUB_TOKEN`  |

#### Environment Variables（prod）

| 变量名                     | 默认值                   | 必填 | 说明                                                                  |
| -------------------------- | ------------------------ | ---- | --------------------------------------------------------------------- |
| `CLOUDFLARE_PAGES_PROJECT` | `my_site`                | 否   | Cloudflare Pages Direct Upload 项目名                                 |
| `SOURCE_REPOSITORY`        | `SJFCS/cloudnative.love` | 否   | 站点源码仓库，格式为 `owner/repository`                               |
| `SOURCE_REF`               | `main`                   | 否   | 站点源码的分支、标签或提交                                            |
| `CLOUDFLARE_PAGES_BRANCH`  | `main`                   | 否   | Wrangler 部署分支，应与 Pages 项目的生产分支一致                      |
| `CLOUDFLARE_ZONE`          | 空                       | 否   | 清理缓存的 Zone ID 或域名；留空时跳过缓存清理                         |
| `NEXT_PUBLIC_NOINDEX`      | `false`                  | 否   | 设为 `true` 时禁止搜索引擎收录站点                                    |
| `NEXT_TELEMETRY_DISABLED`  | `1`                      | 否   | `1` 关闭 Next.js 遥测，`0` 开启                                       |
| `CF_SEND_TELEMETRY`        | `false`                  | 否   | `false` 关闭 Cloudflare CLI 遥测，`true` 开启；仅 GitHub Actions 使用 |

#### Cloudflare API Token 权限

按最小权限创建 API Token，并将资源范围限制到目标账户及对应 Zone：

| 权限                         | 何时需要                                  |
| ---------------------------- | ----------------------------------------- |
| `Pages → Edit`               | 部署 Pages（必需）                        |
| `Zone → Cache Purge → Purge` | 配置 `CLOUDFLARE_ZONE` 清理 CDN 缓存时    |
| `Zone → Zone → Read`         | `CLOUDFLARE_ZONE` 填写域名而非 Zone ID 时 |

### 4. 提交并触发部署

推送到 `main` 分支后，GitHub Actions 会自动运行 `Deploy to Cloudflare Pages`；也可以在 Actions 页面手动触发。

## Keyring 管理

keyring 用于加密正文和 PDF，必须在多次构建之间保持一致。`mise keygen` 会扫描 `docs/`、`blog/` 及 `.config/certificates.yaml` 中声明的 `encrypted.id`，为缺失项生成 32 字节随机密钥，并写入仓库根目录的 `keys.json`。

### 生成 keyring

```bash
mise keygen # 生成 keys.json
mise keygen -- --base64 # 输出完整 keyring 的单行 base64
```

将输出的完整单行 base64 配置为 GitHub Secret `SEALED_PAGES_KEYRING_B64`，并妥善备份。后续访问加密内容依赖这份 keyring；更换后，旧的 `#key=` 分享链接将无法解密新构建的内容。

### 查看 keyring

```bash
mise keygen -- --list # 查看默认 keys.json 中的密钥与加密路由
mise keygen -- --list --import path/to/keys.json # 合并查看指定 keyring
mise keygen -- --list --import-base64 "<base64>" # 合并查看 base64 keyring
```

### 更新 keyring

新增加密内容后，需要先导入旧 keyring，再补齐缺失密钥：

```bash
# 本地已有 keys.json 时，直接在原文件上补齐缺失密钥
mise keygen

# 旧 keyring 只保存在 GitHub Secret 时，导入旧密钥并输出完整的新 base64
mise keygen -- --base64 --import-base64 "<base64>"

# 也可以从文件导入
mise keygen -- --base64 --import path/to/keys.json
```

不带 `--base64` 时，合并结果会写回根目录的 `keys.json`（可用 `--out <file>` 指定其他位置）。请同时备份 `keys.json` 和填入 Secret 的完整 base64；更新时务必先用 `--import` 或 `--import-base64` 导入旧 keyring，避免丢失历史密钥。

## 本地预览和构建

运行 `mise run setup` 安装所需工具。

```bash
# 启动开发预览：首次克隆 .src，通过 Mutagen 同步内容并运行 pnpm dev
mise preview

# 本地完整构建：同步后执行 pnpm build 与 pnpm verify:static
mise keygen
mise preview -- build

# 已有依赖时跳过 pnpm install --frozen-lockfile
mise preview -- --skip-install

# 查看命令参数
mise preview -- --help
```
