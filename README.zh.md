# Site Template

简体中文 | [English](./README.md)

站点内容与部署模板仓库：写完内容后推送到 `main`，GitHub Actions 会自动构建并发布到 Cloudflare Pages。

## 快速上手

按下面 4 步配置一次，之后每次推送都会自动发布。

开始前请确保本机已安装 `mise`、`pnpm` 和 `wrangler`。

### 1. 安装工具

```bash
mise run setup
```

### 2. 创建 Cloudflare Pages 项目

```bash
wrangler login
wrangler pages project create "my_site" --production-branch main
```

默认项目名是 `my_site`。如果改用其他名称（例如 `my-site`），需要把 `CLOUDFLARE_PAGES_PROJECT` 设为同一个名称，见[可选配置](#可选配置)。不要在 Cloudflare 中为该 Pages 项目连接 Git 自动部署，否则会与 GitHub Actions 重复发布。

### 3. 配置 GitHub Secrets

先在本地生成密钥：

```bash
mise keygen -- --base64
```

复制终端输出的整行 base64，并备份仓库根目录生成的 `keys.json`。

然后进入 GitHub 仓库的 `Settings → Environments`，新建 `prod` 环境，并添加以下 Environment Secrets：

| 名称                       | 类型           | 必填 | 填写内容                                                            |
| -------------------------- | -------------- | ---- | ------------------------------------------------------------------- |
| `SEALED_PAGES_KEYRING_B64` | 密钥（Secret） | 是   | 运行 `mise keygen -- --base64` 后输出的整行 base64                  |
| `CLOUDFLARE_API_TOKEN`     | 密钥（Secret） | 是   | Cloudflare API Token，至少包含 `Pages → Edit` 权限                  |
| `CLOUDFLARE_ACCOUNT_ID`    | 密钥（Secret） | 是   | Cloudflare 账户 ID                                                  |
| `SOURCE_REPO_TOKEN`        | 密钥（Secret） | 否   | 仅私有源码仓库需要，需具备读取权限；未设置时使用默认 `GITHUB_TOKEN` |

### 4. 推送到 main

编辑任意文档后推送：

```bash
git add .
git commit -m "first deploy"
git push
```

推送后，在 GitHub 的 `Actions` 页面看到 `Deploy to Cloudflare Pages` 运行成功，即部署完成。也可以在 Actions 页面手动触发。

## 日常使用

本地预览：

```bash
cp .env.example .env
mise preview
```

本地完整构建：

```bash
mise keygen
mise preview -- build
```

运行 `mise preview -- --help` 可查看全部参数；依赖已安装时，可加 `--skip-install` 跳过安装。

## 可选配置

### GitHub Environment Variables（`prod`）

以下均为可选变量（Variable），请填写到 `prod` 环境的 Environment Variables 中，不要填到 Secrets。如果未配置 `prod` 环境，也可以放在仓库级 `Settings → Secrets and variables → Actions`。GitHub Actions 不会读取本地 `.env` 文件。

| 名称                       | 类型             | 默认值                                | 说明                                                                  |
| -------------------------- | ---------------- | ------------------------------------- | --------------------------------------------------------------------- |
| `CLOUDFLARE_PAGES_PROJECT` | 变量（Variable） | `my_site`                             | Cloudflare Pages 项目名，不是绑定的自定义域名                         |
| `SOURCE_REPOSITORY`        | 变量（Variable） | `SJFCS/cloudnative.love`              | 站点源码仓库，格式为 `owner/repository`                               |
| `SOURCE_REF`               | 变量（Variable） | `main`                                | 站点源码的分支、标签或提交                                            |
| `CLOUDFLARE_PAGES_BRANCH`  | 变量（Variable） | `main`                                | Wrangler 部署分支，应与 Pages 项目的生产分支一致                      |
| `CLOUDFLARE_ZONE`          | 变量（Variable） | 空                                    | 清理缓存的 Zone ID 或域名；留空时跳过缓存清理                         |
| `NEXT_PUBLIC_SITE_URL`     | 变量（Variable） | `.config/config.yaml` 中的 `site.url` | 覆盖站点公开地址，必须是完整的 `http(s)` 地址                         |
| `NEXT_PUBLIC_NOINDEX`      | 变量（Variable） | `false`                               | 设为 `true` 时禁止搜索引擎收录站点                                    |
| `NEXT_TELEMETRY_DISABLED`  | 变量（Variable） | `1`                                   | `1` 关闭 Next.js 遥测，`0` 开启                                       |
| `CF_SEND_TELEMETRY`        | 变量（Variable） | `false`                               | `false` 关闭 Cloudflare CLI 遥测，`true` 开启；仅 GitHub Actions 使用 |

### Cloudflare API Token 权限

按最小权限创建 API Token，并将资源范围限制到目标账户及对应 Zone：

| 权限                         | 何时需要                                  |
| ---------------------------- | ----------------------------------------- |
| `Pages → Edit`               | 部署 Pages（必需）                        |
| `Zone → Cache Purge → Purge` | 配置 `CLOUDFLARE_ZONE` 清理 CDN 缓存时    |
| `Zone → Zone → Read`         | `CLOUDFLARE_ZONE` 填写域名而非 Zone ID 时 |

### Keyring 管理

keyring 用于加密正文和 PDF，必须在多次构建之间保持一致。`mise keygen` 会扫描 `docs/`、`blog/` 及 `.config/certificates.yaml` 中声明的 `encrypted.id`，为缺失项生成 32 字节随机密钥，并写入仓库根目录的 `keys.json`。

#### 生成 keyring

```bash
mise keygen # 生成 keys.json
mise keygen -- --base64 # 输出完整 keyring 的单行 base64
```

将输出的完整单行 base64 配置为 GitHub Secret `SEALED_PAGES_KEYRING_B64`，并妥善备份。后续访问加密内容依赖这份 keyring；更换后，旧的 `#key=` 分享链接将无法解密新构建的内容。

#### 查看 keyring

```bash
mise keygen -- --list # 查看默认 keys.json 中的密钥与加密路由
mise keygen -- --list --import path/to/keys.json # 合并查看指定 keyring
mise keygen -- --list --import-base64 "<base64>" # 合并查看 base64 keyring
```

#### 更新 keyring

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
