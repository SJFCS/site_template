#!/usr/bin/env node

/**
 * 本地站点预览脚本，由 `mise preview` 调用。
 *
 * 配置来自 mise 加载的 .env：
 *   SOURCE_REPOSITORY / SOURCE_REF   站点源码仓库与分支、标签或提交
 *   PREVIEW_DIR                      预览目录，默认 .src
 *   其它环境变量（如可选的 CHROME_PATH）通过 process.env 原样传给 pnpm
 *
 * 整体流程：
 *   1. 预览目录不存在时用 git clone 检出站点源码；
 *   2. 用 5 个 Mutagen 会话把模板内容单向镜像为预览目录中的真实文件；
 *   3. 准备本地 keyring，然后在预览目录执行 pnpm install 与 dev/build。
 */

const fs = require("node:fs");
const path = require("node:path");
const crypto = require("node:crypto");
const { spawn, spawnSync } = require("node:child_process");

// 模板仓库根目录（当前文件位于 .github/scripts/ 下，向上两级）。
const ROOT = path.resolve(__dirname, "../..");
// 默认预览目录；模板仓库内部只允许使用这个目录。
const DEFAULT_DIR = path.join(ROOT, ".src");
// 实际预览目录；相对路径按模板仓库根目录解析，绝对路径可直接指向仓库外。
const PREVIEW = path.resolve(ROOT, process.env.PREVIEW_DIR || ".src");
// 预览目录中的内容目录；每次启动会先清空，再由 Mutagen 重新填充。
const CONTENT = path.join(PREVIEW, "content");
// 用预览目录路径生成短哈希，让不同预览目录拥有互不冲突的 Mutagen 会话。
const HASH = crypto.createHash("sha256").update(PREVIEW).digest("hex").slice(0, 12);
// 所有会话共用的标签；terminate 和 flush 都按此 selector 批量操作这 5 个会话。
const LABEL = `site-template-preview=${HASH}`;
// 会话名前缀；使用连字符格式，与 label 中的 "=" 写法区分开。
const NAME = `site-template-preview-${HASH}`;

// 统一处理同步抛出的错误：只输出简洁提示，并保留错误自带的退出码。
// process.exit() 会触发下面的 exit 钩子，确保 Mutagen 会话被清理。
process.on("uncaughtException", (error) => {
  process.stderr.write(`preview: ${error.message}\n`);
  process.exit(error.exitCode ?? 1);
});

const USAGE = `Usage: mise preview [--] [dev|build] [--skip-install]

Configure SOURCE_REPOSITORY, SOURCE_REF, and PREVIEW_DIR in .env; other variables are passed through to pnpm.`;

// 命令行只负责选择模式与跳过安装；仓库、分支、目录等配置统一走 .env。
const cli = process.argv.slice(2);
if (cli.includes("-h") || cli.includes("--help")) {
  process.stdout.write(`${USAGE}\n`);
  process.exit(0);
}
// 默认 dev；preview 是 dev 的别名；build 为一次性构建。
const commands = cli.filter((arg) => arg === "dev" || arg === "preview" || arg === "build");
const unknown = cli.find((arg) => !["dev", "preview", "build", "--skip-install"].includes(arg));
// 拒绝未知参数，避免用户误以为已删除的 --source 等旧参数仍然生效。
if (unknown) throw new Error(`Unknown argument: ${unknown}`);
if (commands.length > 1) throw new Error("Specify only one command: dev or build.");
const mode = commands[0] === "build" ? "build" : "dev";
const skipInstall = cli.includes("--skip-install");

// 目录保护：后续会删除 `<PREVIEW>/content`，因此不能让预览目录等于或位于
// 模板仓库内（默认 .src 除外），也不能让预览目录包含模板仓库或指向文件系统根目录。
const inside = PREVIEW === ROOT || PREVIEW.startsWith(ROOT + path.sep);
if (
  (inside && PREVIEW !== DEFAULT_DIR) || // 仓库内部只允许 .src
  ROOT.startsWith(PREVIEW + path.sep) || // 预览目录是模板仓库的祖先目录
  path.dirname(PREVIEW) === PREVIEW // 文件系统根目录
) {
  throw new Error(`Preview directory must be ${DEFAULT_DIR} or outside the template repository.`);
}

/**
 * 同步执行外部命令，并把子进程的标准输入/输出直接继承到当前终端。
 * git、mutagen 以及安装/构建阶段的 pnpm 都通过这里执行。
 */
function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  // 命令不存在或无法启动等错误，保留原始错误信息。
  if (result.error) throw result.error;
  // 被信号终止时转换为常见的 130/143 退出码；process.exit 会触发 exit 钩子清理会话。
  if (result.signal) process.exit(result.signal === "SIGINT" ? 130 : 143);
  // 非零退出码包装成带 exitCode 的错误，交由顶层 uncaughtException 输出并退出。
  if (result.status !== 0) {
    const error = new Error(`${command} ${args.join(" ")} failed (exit ${result.status}).`);
    error.exitCode = result.status || 1;
    throw error;
  }
}

// ---- 1. 克隆站点源码 ----
// 预览目录已存在时直接复用；SOURCE_REPOSITORY 与 SOURCE_REF 只在首次克隆时生效。
if (!fs.existsSync(PREVIEW)) {
  let source = process.env.SOURCE_REPOSITORY || "SJFCS/cloudnative.love";
  // 本地路径先转为绝对路径，避免 git clone 按当前 shell 的工作目录解析。
  if (fs.existsSync(source)) source = path.resolve(source);
  // 将 owner/repo 简写补全为 GitHub HTTPS 地址；URL、git@、.git 结尾的写法保持不变。
  else if (!source.includes(":") && !source.endsWith(".git") && /^[^/\s]+\/[^/\s]+$/.test(source)) {
    source = `https://github.com/${source}.git`;
  }
  // --branch 同时支持分支和标签；未配置 SOURCE_REF 时使用仓库默认分支。
  const ref = process.env.SOURCE_REF ? ["--branch", process.env.SOURCE_REF] : [];
  run("git", ["clone", ...ref, source, PREVIEW]);
}

// ---- 生命周期与清理 ----
// 仅 dev 模式会持有 pnpm dev 子进程；build 模式全程使用同步命令。
let child = null;
// 终止当前预览目录对应的全部 Mutagen 会话；清理失败不影响退出。
// 这里使用 spawnSync，是因为下面的 exit 钩子中不能执行异步操作。
const stopSync = () =>
  spawnSync("mutagen", ["sync", "terminate", "--label-selector", LABEL], { stdio: "ignore" });
// 正常结束、异常退出或显式 process.exit() 都会触发 exit 钩子，保证不留后台同步。
process.on("exit", stopSync);
// Ctrl+C / kill 时先向 dev 子进程所在进程组转发信号，再退出并触发上面的清理。
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.once(signal, () => {
    if (child?.pid) {
      try {
        // dev 子进程以 detached 启动，拥有独立进程组；负 PID 可连同 Next.js 子进程一起结束。
        process.kill(process.platform === "win32" ? child.pid : -child.pid, signal);
      } catch {}
    }
    // 130 = 128 + SIGINT；143 = 128 + SIGTERM。
    process.exit(signal === "SIGINT" ? 130 : 143);
  });
}

// ---- 2. 配置 Mutagen 单向镜像 ----
// 确保 daemon 已启动，并按 label 清掉同一预览目录可能残留的旧会话。
run("mutagen", ["daemon", "start"]);
run("mutagen", ["sync", "terminate", "--label-selector", LABEL]);
// 清空 content 后重建，确保其中只包含本次同步结果。
fs.rmSync(CONTENT, { recursive: true, force: true });
fs.mkdirSync(CONTENT, { recursive: true });
// Mutagen 一个会话只能描述一对源/目标路径，因此拆成 5 个会话：
//   [会话名后缀, 模板内源路径, 预览目录内目标路径, 忽略列表]
//   - docs / blog / assets 分别镜像到 content 下的同名目录；
//   - .config 下的配置文件和子目录镜像到 content 根目录；
//   - .config/i18n.ts 额外镜像到 lib/i18n.ts，供站点源码直接引用。
for (const [name, from, to, ignored = []] of [
  ["docs", "docs", "content/docs"],
  ["blog", "blog", "content/blog"],
  ["assets", "assets", "content/assets"],
  ["config", ".config", "content", ["assets", "blog", "docs"]],
  ["i18n", ".config/i18n.ts", "lib/i18n.ts"],
]) {
  const args = ["sync", "create", path.join(ROOT, from), path.join(PREVIEW, to)];
  args.push("--name", `${NAME}-${name}`, "--label", LABEL);
  // one-way-replica：alpha 单向覆盖 beta，会删除 beta 中多余的文件；
  // symlink-mode portable：跨平台保留软链接语义，而不是展开成普通文件；
  // no-global-configuration：忽略用户全局 Mutagen 配置，保证各机器行为一致。
  args.push("--mode", "one-way-replica", "--symlink-mode", "portable", "--no-global-configuration");
  // .config 会话的目标是 content 根目录，必须忽略由另外三个会话维护的目录，
  // 否则 one-way-replica 会把它们当作目标端多余内容而删除。
  for (const directory of ignored) args.push("--ignore", directory);
  run("mutagen", args);
}
// 等待 5 个会话完成首次同步后再启动 pnpm，避免读取到半同步的内容。
run("mutagen", ["sync", "flush", "--label-selector", LABEL]);

// ---- 3. 准备 keyring 并运行 pnpm ----
// 优先复用预览目录已有的 keyring；否则复制 mise keygen 在仓库根目录生成的 keys.json。
const sealedKeyring = path.join(PREVIEW, ".sealed", "keys.json");
if (!fs.existsSync(sealedKeyring) && fs.existsSync(path.join(ROOT, "keys.json"))) {
  fs.mkdirSync(path.dirname(sealedKeyring), { recursive: true, mode: 0o700 });
  fs.copyFileSync(path.join(ROOT, "keys.json"), sealedKeyring);
}
const hasKeyring = fs.existsSync(sealedKeyring);
// 新建 keyring 目录使用 0700、文件使用 0600，避免本机其他用户读取加密密钥。
if (hasKeyring) fs.chmodSync(sealedKeyring, 0o600);
// 构建加密页面时必须提供 keyring；dev 模式允许没有 keyring。
if (mode === "build" && !hasKeyring) {
  throw new Error('No keyring found. Run "mise keygen" before building.');
}

// 继承 mise 从 .env 注入的环境变量（如可选的 CHROME_PATH），原样传给 pnpm。
// 因为 pnpm 的 cwd 是 PREVIEW，所以 keyring 使用相对预览目录的路径。
const env = { ...process.env };
if (hasKeyring) env.SEALED_PAGES_KEYRING = ".sealed/keys.json";

// build 是一次性任务：首次 flush 完成后即可终止监听，随后执行构建。
if (mode === "build") stopSync();
// --skip-install 可跳过依赖安装；否则按 lockfile 做可复现安装。
if (!skipInstall) run("pnpm", ["install", "--frozen-lockfile"], { cwd: PREVIEW, env });

if (mode === "build") {
  // 与 CI 保持一致：先构建静态站，再执行静态产物校验。
  run("pnpm", ["build"], { cwd: PREVIEW, env });
  run("pnpm", ["verify:static"], { cwd: PREVIEW, env });
} else {
  // dev 模式保留 Mutagen 会话持续监听模板目录，并用 pnpm dev 启动开发服务器。
  // detached 让 pnpm 拥有独立进程组，便于信号处理时连同它启动的子进程一起终止。
  child = spawn("pnpm", ["dev"], {
    cwd: PREVIEW,
    env,
    stdio: "inherit",
    detached: process.platform !== "win32",
  });
  // pnpm dev 退出后透传退出码；随后进程结束并触发 exit 钩子停止 Mutagen 会话。
  child.once("close", (code) => {
    process.exitCode = code ?? 1;
  });
}
