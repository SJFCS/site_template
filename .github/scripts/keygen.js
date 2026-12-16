#!/usr/bin/env node

const { randomBytes } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");

const CONTENT_ROOT = path.resolve(__dirname, "../..");
const DEFAULT_OUTPUT = path.resolve(__dirname, "../../keys.json");
const PAGE_ID_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const KEY_PATTERN = /^[A-Za-z0-9_-]{43}$/;
const MARKDOWN_EXTENSIONS = new Set([".md", ".mdx"]);

const USAGE = `Usage: node .github/scripts/keygen.js [options] [list]

Scan documentation content and generate missing encryption keys.

Options:
  --content <dir>  Documentation root to scan (default: ../..)
  --out <file>     Keyring output path (default: ../../keys.json)
  --import <file>  Merge keys from an existing keyring file
  --import-base64 <value>
                   Merge an existing keyring from base64 (use - for stdin)
  --list           Print encrypted routes and existing keys grouped by id
  --replace        Rotate keys for every discovered encrypted id
  --base64         Output single-line base64 without writing the keyring file
  --dry-run        Print planned changes without writing keys.json
  -h, --help       Show this help
`;

function parseArguments(argv) {
  const options = {
    contentRoot: CONTENT_ROOT,
    outputPath: DEFAULT_OUTPUT,
    importPath: null,
    importBase64: null,
    list: false,
    replace: false,
    base64: false,
    dryRun: false,
    help: false,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];

    if (argument === "-h" || argument === "--help") {
      options.help = true;
    } else if (argument === "--list" || argument === "list") {
      options.list = true;
    } else if (argument === "--replace") {
      options.replace = true;
    } else if (argument === "--base64") {
      options.base64 = true;
    } else if (argument === "--dry-run") {
      options.dryRun = true;
    } else if (argument === "--import-base64") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error(`Missing value for ${argument}.`);
      }
      index += 1;
      options.importBase64 = value;
    } else if (argument.startsWith("--import-base64=")) {
      const value = argument.slice("--import-base64=".length);
      if (!value) throw new Error("Missing value for --import-base64.");
      options.importBase64 = value;
    } else if (argument === "--content" || argument === "--out" || argument === "--import") {
      const value = argv[index + 1];
      if (!value || value.startsWith("--")) {
        throw new Error(`Missing value for ${argument}.`);
      }
      index += 1;
      assignPathOption(options, argument, value);
    } else if (
      argument.startsWith("--content=") ||
      argument.startsWith("--out=") ||
      argument.startsWith("--import=")
    ) {
      const separator = argument.indexOf("=");
      const name = argument.slice(0, separator);
      const value = argument.slice(separator + 1);
      if (!value) throw new Error(`Missing value for ${name}.`);
      assignPathOption(options, name, value);
    } else {
      throw new Error(`Unknown argument: ${argument}`);
    }
  }

  return options;
}

function assignPathOption(options, name, value) {
  if (name === "--content") {
    options.contentRoot = path.resolve(value);
  } else if (name === "--out") {
    options.outputPath = path.resolve(value);
  } else if (name === "--import") {
    options.importPath = path.resolve(value);
  }
}

function isPlainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function assertPageId(pageId, sourceLabel) {
  if (typeof pageId !== "string" || !PAGE_ID_PATTERN.test(pageId)) {
    throw new Error(
      `${sourceLabel}: invalid encrypted.id ${JSON.stringify(pageId)}. Use 1-63 lowercase ASCII letters, digits, or inner hyphens.`,
    );
  }
  return pageId;
}

function isValidKey(value) {
  if (typeof value !== "string" || !KEY_PATTERN.test(value)) return false;
  const bytes = Buffer.from(value, "base64url");
  return bytes.byteLength === 32 && bytes.toString("base64url") === value;
}

function parseKeyring(text, label, sourceLabel) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`${label} is not valid JSON: ${sourceLabel}`);
  }

  if (parsed?.version !== 1 || !isPlainObject(parsed.keys)) {
    throw new Error(`${label} has an unsupported format: ${sourceLabel}`);
  }

  const keys = {};
  for (const [pageId, key] of Object.entries(parsed.keys)) {
    assertPageId(pageId, `${label} (${sourceLabel})`);
    if (!isValidKey(key)) {
      throw new Error(`${label} contains an invalid key for "${pageId}".`);
    }
    keys[pageId] = key;
  }
  return { version: 1, keys };
}

function readKeyring(filePath, label, allowMissing = false) {
  if (!fs.existsSync(filePath)) {
    if (allowMissing) return { version: 1, keys: {} };
    throw new Error(`${label} does not exist: ${filePath}`);
  }
  return parseKeyring(fs.readFileSync(filePath, "utf8"), label, filePath);
}

function readKeyringBase64(rawValue, label) {
  const source = rawValue === "-" ? fs.readFileSync(0, "utf8") : rawValue;
  const compact = source.replace(/\s+/g, "");

  if (!compact || !/^[A-Za-z0-9+/]+={0,2}$/.test(compact) || compact.length % 4 !== 0) {
    throw new Error(`${label} is not valid base64.`);
  }

  const decoded = Buffer.from(compact, "base64");
  if (decoded.toString("base64") !== compact) {
    throw new Error(`${label} is not valid base64.`);
  }

  return parseKeyring(decoded.toString("utf8"), label, "base64 input");
}

function walkMarkdownFiles(directory, files) {
  if (!fs.existsSync(directory)) return;

  const entries = fs
    .readdirSync(directory, { withFileTypes: true })
    .sort((left, right) => left.name.localeCompare(right.name));

  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name === ".git") continue;
    const fullPath = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      walkMarkdownFiles(fullPath, files);
    } else if (entry.isFile() && MARKDOWN_EXTENSIONS.has(path.extname(entry.name).toLowerCase())) {
      files.push(fullPath);
    }
  }
}

function extractFrontmatter(source, sourceLabel) {
  const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
  if (lines[0]?.trim() !== "---") return null;

  for (let index = 1; index < lines.length; index += 1) {
    const marker = lines[index].trim();
    if (marker === "---" || marker === "...") {
      return lines.slice(1, index);
    }
  }

  throw new Error(`${sourceLabel}: frontmatter starts with --- but has no closing delimiter.`);
}

function parseYamlScalar(rawValue) {
  const value = rawValue.trim();
  if (!value) return "";

  if (value.startsWith('"')) {
    let end = -1;
    for (let index = 1; index < value.length; index += 1) {
      if (value[index] === "\\") {
        index += 1;
      } else if (value[index] === '"') {
        end = index;
        break;
      }
    }
    if (end !== -1) {
      try {
        return JSON.parse(value.slice(0, end + 1));
      } catch {
        return value.slice(1, end);
      }
    }
  }

  if (value.startsWith("'")) {
    let end = -1;
    for (let index = 1; index < value.length; index += 1) {
      if (value[index] === "'") {
        if (value[index + 1] === "'") {
          index += 1;
        } else {
          end = index;
          break;
        }
      }
    }
    if (end !== -1) {
      return value.slice(1, end).replace(/''/g, "'");
    }
  }

  const commentIndex = value.search(/\s#/);
  return (commentIndex === -1 ? value : value.slice(0, commentIndex)).trim();
}

function findEncryptedId(yamlLines, sourceLabel) {
  let present = false;
  let inEncrypted = false;
  let childIndent = null;

  for (const rawLine of yamlLines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const indent = rawLine.length - rawLine.trimStart().length;

    if (!inEncrypted) {
      if (indent !== 0) continue;
      const match = trimmed.match(/^encrypted\s*:\s*(.*)$/);
      if (!match) continue;

      present = true;
      const rest = match[1].trim();
      if (rest && !rest.startsWith("#")) {
        if (rest.startsWith("{")) {
          const inlineBody = rest.slice(1, rest.endsWith("}") ? -1 : undefined);
          const inlineMatch = inlineBody.match(/(?:^|,)\s*id\s*:\s*([^,}]+)/);
          if (!inlineMatch) {
            throw new Error(`${sourceLabel}: encrypted.id is missing.`);
          }
          return { present: true, id: parseYamlScalar(inlineMatch[1]) };
        }
        throw new Error(`${sourceLabel}: encrypted must be a mapping with an id.`);
      }

      inEncrypted = true;
      childIndent = null;
      continue;
    }

    if (indent === 0) break;
    if (childIndent === null) childIndent = indent;

    if (indent === childIndent) {
      const idMatch = trimmed.match(/^id\s*:\s*(.*)$/);
      if (idMatch) {
        return { present: true, id: parseYamlScalar(idMatch[1]) };
      }
    }
  }

  if (present) {
    throw new Error(`${sourceLabel}: encrypted.id is missing.`);
  }
  return { present: false, id: null };
}

function findSlug(yamlLines) {
  for (const rawLine of yamlLines) {
    const trimmed = rawLine.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const indent = rawLine.length - rawLine.trimStart().length;
    if (indent !== 0) continue;

    const match = trimmed.match(/^slug\s*:\s*(.*)$/);
    if (!match) continue;

    const value = parseYamlScalar(match[1]).replace(/^\/+|\/+$/g, "");
    return value || null;
  }
  return null;
}

function buildMarkdownRoute(sourceLabel, slug) {
  const segments = sourceLabel.split(path.sep);
  const collection = segments.shift();
  const relativePath = segments.join("/");
  const extension = path.posix.extname(relativePath);
  const stemWithLocale = extension ? relativePath.slice(0, -extension.length) : relativePath;
  const isEnglish = stemWithLocale.endsWith(".en");
  const stem = isEnglish ? stemWithLocale.slice(0, -".en".length) : stemWithLocale;
  const pathSegments = stem.split("/").filter(Boolean);

  if (pathSegments.at(-1)?.toLowerCase() === "readme") {
    pathSegments.pop();
  }

  const routeSlug = slug || pathSegments.join("/");
  const localePrefix = isEnglish ? "/en" : "";
  const suffix = routeSlug ? `${routeSlug}/` : "";
  return `${localePrefix}/${collection}/${suffix}`;
}

function scanContent(contentRoot) {
  const entries = [];
  for (const collection of ["docs", "blog"]) {
    const markdownFiles = [];
    walkMarkdownFiles(path.join(contentRoot, collection), markdownFiles);

    for (const filePath of markdownFiles) {
      const sourceLabel = path.relative(contentRoot, filePath);
      const frontmatter = extractFrontmatter(fs.readFileSync(filePath, "utf8"), sourceLabel);
      entries.push({
        sourceLabel,
        route: buildMarkdownRoute(sourceLabel, frontmatter ? findSlug(frontmatter) : null),
        result: frontmatter ? findEncryptedId(frontmatter, sourceLabel) : null,
      });
    }
  }

  const certificatesPaths = [
    path.join(contentRoot, "certificates.yaml"),
    path.join(contentRoot, ".config", "certificates.yaml"),
  ].filter((filePath) => fs.existsSync(filePath));

  for (const certificatesPath of certificatesPaths) {
    const sourceLabel = path.relative(contentRoot, certificatesPath);
    const lines = fs
      .readFileSync(certificatesPath, "utf8")
      .replace(/^\uFEFF/, "")
      .split(/\r?\n/);
    entries.push({
      sourceLabel,
      route: "/resume/",
      result: findEncryptedId(lines, sourceLabel),
    });
  }

  const files = [];
  const ids = new Map();
  for (const { sourceLabel, route, result } of entries) {
    if (!result?.present) {
      files.push({ sourceLabel, pageId: null, route: null });
      continue;
    }

    const pageId = assertPageId(result.id, sourceLabel);
    files.push({ sourceLabel, pageId, route });
    if (!ids.has(pageId)) ids.set(pageId, []);
    ids.get(pageId).push({ sourceLabel, route });
  }

  return { files, ids };
}

function generateKey() {
  return randomBytes(32).toString("base64url");
}

function serializeKeyring(keys) {
  const sortedEntries = Object.entries(keys).sort(([left], [right]) =>
    left < right ? -1 : left > right ? 1 : 0,
  );
  return `${JSON.stringify({ version: 1, keys: Object.fromEntries(sortedEntries) }, null, 2)}\n`;
}

function writeKeyring(outputPath, serialized, dryRun) {
  if (dryRun) return;

  const outputDirectory = path.dirname(outputPath);
  fs.mkdirSync(outputDirectory, { recursive: true, mode: 0o700 });
  const temporaryPath = path.join(
    outputDirectory,
    `.${path.basename(outputPath)}.${randomBytes(6).toString("hex")}.tmp`,
  );

  try {
    fs.writeFileSync(temporaryPath, serialized, { mode: 0o600 });
    fs.chmodSync(temporaryPath, 0o600);
    fs.renameSync(temporaryPath, outputPath);
  } catch (error) {
    try {
      fs.unlinkSync(temporaryPath);
    } catch {}
    throw error;
  }
}

function createPainter(stream) {
  const forceColor = process.env.FORCE_COLOR;
  const enabled =
    forceColor !== undefined
      ? forceColor !== "0"
      : process.env.NO_COLOR === undefined && Boolean(stream.isTTY);
  const colors = {
    reset: "\x1b[0m",
    bold: "\x1b[1m",
    dim: "\x1b[2m",
    cyan: "\x1b[36m",
    green: "\x1b[32m",
    yellow: "\x1b[33m",
    blue: "\x1b[34m",
    heading: "\x1b[1;36m",
    id: "\x1b[1;33m",
  };

  return (color, value) => {
    const text = String(value);
    if (!enabled) return text;
    return `${colors[color]}${text}${colors.reset}`;
  };
}

function formatSummary({
  files,
  discoveredIds,
  generated,
  imported,
  preserved,
  totalKeys,
  options,
}) {
  const stream = options.base64 ? process.stderr : process.stdout;
  const paint = createPainter(stream);
  const lines = [];

  if (!options.base64) {
    lines.push(`${paint("bold", "Scanned")} ${paint("cyan", `${files.length} file(s)`)}:`);

    for (const { sourceLabel, pageId } of files) {
      if (pageId) {
        lines.push(
          `  ${paint("green", "✓")} ${paint("cyan", sourceLabel)} ${paint("dim", "->")} ${paint(
            "yellow",
            pageId,
          )}`,
        );
      } else {
        lines.push(`  ${paint("dim", `· ${sourceLabel}`)}`);
      }
    }
    lines.push("");
  }

  const keyList =
    discoveredIds.length > 0
      ? discoveredIds.map((pageId) => paint("yellow", pageId)).join(paint("dim", ", "))
      : paint("dim", "(none)");
  lines.push(
    `${paint("bold", "Found")} ${paint("yellow", `${discoveredIds.length} encrypted id(s)`)}: ${keyList}`,
    `${paint("bold", "Generated:")} ${paint("green", generated)}, ${paint(
      "bold",
      "imported:",
    )} ${paint("blue", imported)}, ${paint("bold", "preserved:")} ${paint(
      "cyan",
      preserved,
    )}; ${paint("bold", "total keys:")} ${paint("green", totalKeys)}.`,
  );

  if (!options.base64) {
    const action = options.dryRun ? "Would write" : "Wrote";
    lines.push(`${paint("bold", action)} ${paint("cyan", options.outputPath)}`);
  }

  lines.push("");
  return lines.join("\n");
}

function formatRouteList(ids, keys, missingIds) {
  const paint = createPainter(process.stdout);
  const pageIds = [...ids.keys()].sort();
  if (pageIds.length === 0) {
    return `${paint("heading", "Encrypted routes")}: ${paint("dim", "(none)")}\n`;
  }

  const lines = [paint("heading", "Encrypted routes and keys by encrypted.id"), ""];
  for (const pageId of pageIds) {
    const key = keys[pageId];
    lines.push(
      paint("id", pageId),
      `  ${paint("bold", "key:")} ${key ? paint("green", key) : paint("yellow", "(missing)")}`,
    );
    const routes = new Map();
    for (const { sourceLabel, route } of ids.get(pageId)) {
      if (!routes.has(route)) routes.set(route, []);
      routes.get(route).push(sourceLabel);
    }

    for (const route of [...routes.keys()].sort()) {
      const sources = routes.get(route).sort().join(", ");
      lines.push(
        `  ${paint("green", "→")} ${paint("cyan", route)} ${paint("dim", `(${sources})`)}`,
      );
    }
    lines.push("");
  }

  if (missingIds.length > 0) {
    lines.push(
      `${paint("yellow", "Missing keys:")} ${missingIds.map((pageId) => paint("yellow", pageId)).join(paint("dim", ", "))}`,
      `${paint("yellow", "Run first:")} ${paint("cyan", "mise keygen")} ${paint("dim", "to generate missing keys")}`,
      "",
    );
  }

  return lines.join("\n");
}

function buildOutputKeys(existingKeyring, importedKeyrings) {
  const outputKeys = { ...existingKeyring.keys };
  const existingIds = new Set(Object.keys(existingKeyring.keys));
  const importedIds = new Set();

  for (const source of importedKeyrings) {
    for (const [pageId, key] of Object.entries(source.keys)) {
      if (!outputKeys[pageId]) {
        outputKeys[pageId] = key;
        importedIds.add(pageId);
      }
    }
  }

  return { outputKeys, existingIds, importedIds };
}

function resolveKeys(existingKeyring, importedKeyrings, discoveredIds, replace) {
  const { outputKeys, existingIds, importedIds } = buildOutputKeys(
    existingKeyring,
    importedKeyrings,
  );

  let generated = 0;
  let imported = 0;
  let preserved = 0;

  for (const pageId of discoveredIds) {
    if (replace) {
      outputKeys[pageId] = generateKey();
      generated += 1;
      continue;
    }

    if (outputKeys[pageId]) {
      if (existingIds.has(pageId)) {
        preserved += 1;
      } else if (importedIds.has(pageId)) {
        imported += 1;
      }
      continue;
    }

    outputKeys[pageId] = generateKey();
    generated += 1;
  }

  return { outputKeys, generated, imported, preserved };
}

function main() {
  const options = parseArguments(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(USAGE);
    return;
  }

  if (!fs.existsSync(options.contentRoot) || !fs.statSync(options.contentRoot).isDirectory()) {
    throw new Error(`Content root does not exist or is not a directory: ${options.contentRoot}`);
  }

  const { files, ids } = scanContent(options.contentRoot);
  const existingKeyring = readKeyring(options.outputPath, "Output keyring", true);
  const importedFileKeyring = options.importPath
    ? readKeyring(options.importPath, "Imported keyring")
    : { version: 1, keys: {} };
  const importedBase64Keyring =
    options.importBase64 !== null
      ? readKeyringBase64(options.importBase64, "Imported base64 keyring")
      : { version: 1, keys: {} };

  const discoveredIds = [...ids.keys()].sort();
  const importedKeyrings = [importedFileKeyring, importedBase64Keyring];

  if (options.list) {
    if (options.base64 || options.replace) {
      throw new Error("--list cannot be combined with key generation options.");
    }
    const { outputKeys } = buildOutputKeys(existingKeyring, importedKeyrings);
    const missingIds = discoveredIds.filter((pageId) => !outputKeys[pageId]);
    process.stdout.write(formatRouteList(ids, outputKeys, missingIds));
    return;
  }

  const { outputKeys, generated, imported, preserved } = resolveKeys(
    existingKeyring,
    importedKeyrings,
    discoveredIds,
    options.replace,
  );

  const serialized = serializeKeyring(outputKeys);
  writeKeyring(options.outputPath, serialized, options.dryRun || options.base64);

  const base64Output = Buffer.from(serialized, "utf8").toString("base64");
  if (options.base64) {
    process.stdout.write(`${base64Output}\n`);
    return;
  }

  const totalKeys = Object.keys(outputKeys).length;
  const summary = formatSummary({
    files,
    discoveredIds,
    generated,
    imported,
    preserved,
    totalKeys,
    options,
  });
  process.stdout.write(summary);
}

try {
  main();
} catch (error) {
  process.stderr.write(`keygen: ${error instanceof Error ? error.message : String(error)}\n`);
  process.exitCode = 1;
}
