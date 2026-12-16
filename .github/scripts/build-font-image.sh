#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
GITHUB_DIR="$REPO_ROOT/.github"
FONT_SCRIPT="$GITHUB_DIR/scripts/getfont-mac.sh"
FONT_DIR="$GITHUB_DIR/fonts"
BASE_DOCKERFILE="$GITHUB_DIR/Dockerfile.base"
BUILD_CONTEXT="$GITHUB_DIR"

if [[ -n "${FORCE_COLOR:-}" ]] ||
  [[ -t 1 && -z "${NO_COLOR:-}" && "${TERM:-}" != "dumb" ]]; then
  C_RESET=$'\033[0m'
  C_BOLD=$'\033[1m'
  C_CYAN=$'\033[36m'
  C_GREEN=$'\033[32m'
  C_YELLOW=$'\033[33m'
  C_RED=$'\033[31m'
else
  C_RESET=""
  C_BOLD=""
  C_CYAN=""
  C_GREEN=""
  C_YELLOW=""
  C_RED=""
fi

info() {
  printf '%s➜%s %s%s%s\n' "$C_BOLD$C_CYAN" "$C_RESET" "$C_BOLD" "$*" "$C_RESET"
}

success() {
  printf '%s✔%s %s\n' "$C_GREEN" "$C_RESET" "$*"
}

warn() {
  printf '%s!%s %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2
}

die() {
  printf '%s✖%s %s\n' "$C_RED" "$C_RESET" "$*" >&2
  exit 1
}

REMOTE="origin"
TAG="latest"
IMAGE=""
PLATFORMS="linux/amd64,linux/arm64"
DRY_RUN=0
NO_LOGIN=0

usage() {
  printf '%s%s用法:%s %s [选项]\n\n' "$C_BOLD" "$C_CYAN" "$C_RESET" "$0"
  cat <<EOF
读取当前 Git 仓库的 remote 地址，运行 getfont-mac.sh 导出本机字体，
再构建只包含字体的基础镜像并推送到 GHCR。

选项:
  --remote NAME     Git remote 名称（默认: origin）
  --tag TAG         镜像标签（默认: latest）
  --image REF       覆盖完整镜像地址（默认: ghcr.io/<owner>/<repo>-fonts:<tag>）
  --platform LIST   buildx 目标平台（默认: linux/amd64,linux/arm64）
  --no-login        跳过自动使用 gh / GHCR_TOKEN 登录 ghcr.io
  --dry-run         只打印解析结果，不导出字体、不构建推送
  -h, --help        显示帮助

前置条件:
  已执行 gh auth login，或手动 docker login ghcr.io
  使用 gh 令牌时需包含 write:packages 与 read:packages：
    gh auth refresh -h github.com -s write:packages,read:packages
  也可设置环境变量 GHCR_TOKEN 与 GHCR_USER 覆盖 gh 令牌
  可用的 docker buildx builder；多架构构建报错时可先执行:
    docker buildx create --name multiarch --driver docker-container --use
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --remote)
      [[ $# -ge 2 ]] || { warn "缺少参数: --remote"; exit 2; }
      REMOTE="$2"
      shift 2
      ;;
    --tag)
      [[ $# -ge 2 ]] || { warn "缺少参数: --tag"; exit 2; }
      TAG="$2"
      shift 2
      ;;
    --image)
      [[ $# -ge 2 ]] || { warn "缺少参数: --image"; exit 2; }
      IMAGE="$2"
      shift 2
      ;;
    --platform)
      [[ $# -ge 2 ]] || { warn "缺少参数: --platform"; exit 2; }
      PLATFORMS="$2"
      shift 2
      ;;
    --no-login)
      NO_LOGIN=1
      shift
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      warn "未知参数: $1"
      usage >&2
      exit 2
      ;;
  esac
done

if [[ ! -x "$FONT_SCRIPT" ]]; then
  die "字体导出脚本不可执行或不存在: $FONT_SCRIPT"
fi

if [[ ! -f "$BASE_DOCKERFILE" ]]; then
  die "字体基础镜像 Dockerfile 不存在: $BASE_DOCKERFILE"
fi

remote_url="$(git -C "$REPO_ROOT" config --get "remote.${REMOTE}.url" || true)"
repo_slug=""

if [[ -n "$remote_url" ]]; then
  case "$remote_url" in
    *"://"*)
      repo_path="${remote_url#*://}"
      repo_path="${repo_path#*/}"
      ;;
    *:*)
      repo_path="${remote_url#*:}"
      ;;
    *)
      repo_path="$remote_url"
      ;;
  esac
  repo_path="${repo_path%/}"
  repo_path="${repo_path%.git}"

  if [[ "$repo_path" =~ ^[A-Za-z0-9._-]+/[A-Za-z0-9._-]+$ ]]; then
    repo_slug="$repo_path"
  elif [[ -z "$IMAGE" ]]; then
    die "无法从 remote.${REMOTE} 解析 owner/repo: $remote_url"
  fi
fi

if [[ -z "$repo_slug" && -z "$IMAGE" ]]; then
  die "未找到 remote.${REMOTE}，请先配置 Git remote 或使用 --image 指定镜像地址。"
fi

if [[ -z "$IMAGE" ]]; then
  repo_slug_lower="$(printf '%s' "$repo_slug" | tr '[:upper:]' '[:lower:]')"
  IMAGE="ghcr.io/${repo_slug_lower}-fonts:${TAG}"
fi

oci_source="https://github.com/${repo_slug:-SJFCS/site_template}"

if [[ $DRY_RUN -eq 1 ]]; then
  printf '%s仓库:%s %s\n' "$C_CYAN" "$C_RESET" "${repo_slug:-未解析}"
  printf '%s字体脚本:%s %s --out %s --clean --verbose\n' \
    "$C_CYAN" "$C_RESET" "$FONT_SCRIPT" "$FONT_DIR"
  printf '%s镜像:%s %s\n' "$C_CYAN" "$C_RESET" "$IMAGE"
  printf '%s平台:%s %s\n' "$C_CYAN" "$C_RESET" "$PLATFORMS"
  printf '%sDockerfile:%s %s\n' "$C_CYAN" "$C_RESET" "$BASE_DOCKERFILE"
  printf '%s构建上下文:%s %s\n' "$C_CYAN" "$C_RESET" "$BUILD_CONTEXT"
  printf '%sOCI source:%s %s\n' "$C_CYAN" "$C_RESET" "$oci_source"
  exit 0
fi

if ! command -v docker >/dev/null 2>&1; then
  die "未找到 docker 命令。"
fi

if ! docker buildx version >/dev/null 2>&1; then
  die "当前 Docker 未启用 buildx。"
fi

if ! docker info >/dev/null 2>&1; then
  die "无法连接 Docker daemon，请先启动 Docker 或 OrbStack。"
fi

if [[ $NO_LOGIN -eq 0 ]]; then
  login_token="${GHCR_TOKEN:-}"
  login_user="${GHCR_USER:-}"

  if [[ -z "$login_token" ]] && command -v gh >/dev/null 2>&1; then
    login_token="$(gh auth token --hostname github.com 2>/dev/null || true)"
  fi

  if [[ -n "$login_token" && -z "$login_user" ]] &&
    command -v gh >/dev/null 2>&1; then
    login_user="$(gh api user --jq .login 2>/dev/null || true)"
  fi

  if [[ -z "${GHCR_TOKEN:-}" ]] && command -v gh >/dev/null 2>&1; then
    gh_scopes="$(gh auth status --hostname github.com --json hosts \
      --jq '.hosts["github.com"][] | select(.active) | .scopes // empty' \
      2>/dev/null || true)"
    if [[ -n "$gh_scopes" && "$gh_scopes" != *write:packages* ]]; then
      die "当前 gh 令牌作用域为 [$gh_scopes]，缺少 write:packages。请先执行:
  gh auth refresh -h github.com -s write:packages,read:packages"
    fi
  fi

  if [[ -n "$login_token" && -n "$login_user" ]]; then
    info "使用 $login_user 的令牌登录 ghcr.io"
    if ! printf '%s' "$login_token" |
      docker login ghcr.io --username "$login_user" --password-stdin >/dev/null 2>&1; then
      die "ghcr.io 登录失败。请重新授权：gh auth refresh -h github.com -s write:packages,read:packages"
    fi
  elif [[ -n "$login_token" ]]; then
    warn "无法确定 GHCR 用户名，跳过自动登录。请设置 GHCR_USER 或手动 docker login ghcr.io。"
  else
    warn "未获取到 gh / GHCR_TOKEN 令牌，将尝试使用现有 Docker 凭据。"
  fi
fi

info "导出字体到 $FONT_DIR"
"$FONT_SCRIPT" --out "$FONT_DIR" --clean --verbose

exported_font="$(find "$FONT_DIR" -maxdepth 1 -type f ! -name '.*' -print -quit)"
if [[ -z "$exported_font" ]]; then
  die "字体导出目录为空: $FONT_DIR"
fi

info "构建并推送 $IMAGE ($PLATFORMS)"
if ! docker buildx build \
  --platform "$PLATFORMS" \
  --file "$BASE_DOCKERFILE" \
  --tag "$IMAGE" \
  --build-arg "OCI_SOURCE=$oci_source" \
  --push \
  "$BUILD_CONTEXT"; then
  die "构建或推送失败。若提示 permission_denied / token scopes，请执行:
  gh auth refresh -h github.com -s write:packages,read:packages
并确认当前账号对目标仓库命名空间有 packages 写入权限。"
fi

success "字体基础镜像已推送: $IMAGE"
printf '%s下一步:%s 手动运行部署工作流并勾选 %sRebuild and push the CI build image%s。\n' \
  "$C_CYAN" "$C_RESET" "$C_BOLD" "$C_RESET"
