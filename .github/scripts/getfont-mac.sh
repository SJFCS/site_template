#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
LIST_FILE="$SCRIPT_DIR/fonts.list"
OUT_DIR="$SCRIPT_DIR/fonts"
CHECK_ONLY=0
CLEAN=0
VERBOSE=0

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

warn() {
  printf '%s!%s %s\n' "$C_YELLOW" "$C_RESET" "$*" >&2
}

die() {
  printf '%s✖%s %s\n' "$C_RED" "$C_RESET" "$*" >&2
  exit 1
}

usage() {
  printf '%s%s用法:%s %s [选项]\n\n' "$C_BOLD" "$C_CYAN" "$C_RESET" "$0"
  cat <<EOF
按字体族清单精确匹配本机字体文件，并导出到目录供 Dockerfile 复制进镜像。

选项:
  --list FILE    字体族清单（默认: $SCRIPT_DIR/fonts.list）
  --out DIR      输出目录（默认: $SCRIPT_DIR/fonts）
  --check        只检查匹配结果，不复制文件
  --clean        复制前清空输出目录里的非隐藏文件
  --verbose, -v  显示每个字体族匹配到的文件
  -h, --help     显示帮助

清单格式:
  每行一个字体族名（与 macOS 字体菜单中的名称一致），空行和 # 开头的行会忽略。

依赖:
  fontconfig 的 fc-list（macOS 可执行 brew install fontconfig）。
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --list)
      [[ $# -ge 2 ]] || { warn "缺少参数: --list"; exit 2; }
      LIST_FILE="$2"
      shift 2
      ;;
    --out)
      [[ $# -ge 2 ]] || { warn "缺少参数: --out"; exit 2; }
      OUT_DIR="$2"
      shift 2
      ;;
    --check)
      CHECK_ONLY=1
      shift
      ;;
    --clean)
      CLEAN=1
      shift
      ;;
    --verbose|-v)
      VERBOSE=1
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

if ! command -v fc-list >/dev/null 2>&1; then
  die "未找到 fc-list，请先安装 fontconfig（macOS: brew install fontconfig）。"
fi

if [[ ! -f "$LIST_FILE" ]]; then
  die "字体清单不存在: $LIST_FILE"
fi

TMP_DIR="$(mktemp -d)"
trap 'rm -rf "$TMP_DIR"' EXIT
MAP_FILE="$TMP_DIR/fc-list.tsv"
RESULT_FILE="$TMP_DIR/result.tsv"

fc-list --format='%{file}\t%{family}\n' > "$MAP_FILE"
if [[ ! -s "$MAP_FILE" ]]; then
  die "fc-list 没有返回任何字体，请检查 fontconfig 配置。"
fi

LIST_FILE="$LIST_FILE" awk -F '\t' '
BEGIN {
  list = ENVIRON["LIST_FILE"]
  while ((getline line < list) > 0) {
    sub(/\r$/, "", line)
    sub(/^[ \t]+/, "", line)
    sub(/[ \t]+$/, "", line)
    if (line == "" || substr(line, 1, 1) == "#") continue
    if (!(line in wanted)) {
      wanted[line] = 1
      order[++n] = line
    }
  }
  close(list)
}
{
  file = $1
  family_count = split($2, families, ",")
  for (i = 1; i <= family_count; i++) {
    family = families[i]
    sub(/^[ \t]+/, "", family)
    sub(/[ \t]+$/, "", family)
    key = family SUBSEP file
    if ((family in wanted) && !(key in seen)) {
      seen[key] = 1
      matches[family]++
      files[file] = 1
    }
  }
}
END {
  for (i = 1; i <= n; i++) {
    family = order[i]
    if (matches[family] > 0) {
      print "MATCH\t" family "\t" matches[family]
      for (file in files) {
        if ((family SUBSEP file) in seen) {
          print "FAMILY_FILE\t" family "\t" file
        }
      }
    } else {
      print "MISSING\t" family "\t0"
    }
  }
  for (file in files) {
    base = file
    sub(/^.*\//, "", base)
    if ((base in base_source) && base_source[base] != file) {
      print "CONFLICT\t" base "\t" file
    } else {
      base_source[base] = file
      print "COPY\t" base "\t" file
    }
  }
}
' "$MAP_FILE" > "$RESULT_FILE"

if grep -q '^CONFLICT' "$RESULT_FILE"; then
  awk -F '\t' '$1 == "CONFLICT" { print "文件名冲突，无法平铺导出: " $2 " <- " $3 }' \
    "$RESULT_FILE" >&2
  die "字体文件名冲突，无法平铺导出。"
fi

if [[ $CHECK_ONLY -eq 0 ]]; then
  mkdir -p "$OUT_DIR"
  OUT_DIR="$(cd "$OUT_DIR" && pwd)"
  if [[ $CLEAN -eq 1 ]]; then
    find "$OUT_DIR" -maxdepth 1 -type f ! -name '.*' -delete
  fi
fi

matched=0
missing=0
copied=0

while IFS=$'\t' read -r kind name value; do
  case "$kind" in
    MATCH)
      matched=$((matched + 1))
      if [[ $VERBOSE -eq 1 ]]; then
        printf '%s✔%s %s%s%s (%s 个文件)\n' \
          "$C_GREEN" "$C_RESET" "$C_BOLD" "$name" "$C_RESET" "$value"
      fi
      ;;
    FAMILY_FILE)
      if [[ $VERBOSE -eq 1 ]]; then
        printf '  %s%s%s\n' "$C_CYAN" "$value" "$C_RESET"
      fi
      ;;
    MISSING)
      missing=$((missing + 1))
      printf '%s✖%s 缺失字体: %s%s%s\n' \
        "$C_RED" "$C_RESET" "$C_BOLD" "$name" "$C_RESET" >&2
      ;;
    COPY)
      copied=$((copied + 1))
      if [[ $CHECK_ONLY -eq 0 ]]; then
        cp -f "$value" "$OUT_DIR/$name"
      fi
      ;;
  esac
done < "$RESULT_FILE"

total=$((matched + missing))
if [[ $CHECK_ONLY -eq 1 ]]; then
  if [[ $missing -eq 0 ]]; then
    printf '%s✔%s 检查完成: 匹配 %s/%s 个字体族，缺失 %s 个，预计导出 %s 个文件。\n' \
      "$C_GREEN" "$C_RESET" "$matched" "$total" "$missing" "$copied"
  else
    printf '%s!%s 检查完成: 匹配 %s/%s 个字体族，缺失 %s 个，预计导出 %s 个文件。\n' \
      "$C_YELLOW" "$C_RESET" "$matched" "$total" "$missing" "$copied"
  fi
else
  if [[ $missing -eq 0 ]]; then
    printf '%s✔%s 导出完成: 匹配 %s/%s 个字体族，缺失 %s 个，已复制 %s 个文件到 %s%s%s。\n' \
      "$C_GREEN" "$C_RESET" "$matched" "$total" "$missing" "$copied" \
      "$C_BOLD" "$OUT_DIR" "$C_RESET"
  else
    printf '%s!%s 导出完成: 匹配 %s/%s 个字体族，缺失 %s 个，已复制 %s 个文件到 %s%s%s。\n' \
      "$C_YELLOW" "$C_RESET" "$matched" "$total" "$missing" "$copied" \
      "$C_BOLD" "$OUT_DIR" "$C_RESET"
  fi
fi

[[ $missing -eq 0 ]]
