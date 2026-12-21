// oxlint-disable effecttsgo/node-builtin-import -- pure synchronous helper reads local skill markdown during handoff delivery without requiring FileSystem/Path in ContextHandoffDelivery's Effect environment.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { OrchestrationV2TurnItem } from "@t3tools/contracts";

const READ_TOOL_NAMES = new Set(["read", "readfile", "viewfile", "readtextfile", "fsread", "cat"]);

const TOOL_PATH_KEYS = [
  "Path",
  "path",
  "file_path",
  "filePath",
  "absolutePath",
  "AbsolutePath",
  "target_file",
  "TargetFile",
  "uri",
] as const;

const COMMAND_FILE_READER = /\b(?:cat|sed|head|tail|bat|less|more|nl|awk|get-content|gc)\b/i;

const SKILL_DOC_SUFFIX = /(?:^|\/)skills\/([^/]+)\/(SKILL\.md|references\/.+\.md)$/i;

const COMMAND_SKILL_PATH =
  /(?:~|[A-Za-z]:|\/)[^\s'"`;&|()<>]*?[\\/]skills[\\/][^\\/\s'"`;&|()<>]+[\\/](?:SKILL\.md|references[\\/][^\s'"`;&|()<>]+\.md)/gi;

const DEFAULT_MAX_SKILL_FILE_BYTES = 16_000;
const DEFAULT_MAX_TOTAL_SKILL_BYTES = 64_000;
const MIN_BUDGET_FOR_INLINE_SKILLS = 8_000;

function normalizeToolName(name: string): string {
  return name.toLowerCase().replaceAll(/[\s_-]/g, "");
}

function expandHome(rawPath: string, homeDir: string): string {
  if (rawPath === "~") return homeDir;
  if (rawPath.startsWith("~/") || rawPath.startsWith("~\\")) {
    return NodePath.join(homeDir, rawPath.slice(2));
  }
  return rawPath;
}

function isAbsoluteAnyPlatform(filePath: string): boolean {
  return filePath.startsWith("/") || /^[A-Za-z]:[\\/]/.test(filePath);
}

/** Canonical `skillName/SKILL.md` or `skillName/references/...md` suffix, or null if not a skill doc. */
function skillDocRelativeKey(filePath: string): string | null {
  if (filePath.includes("\0") || /[\r\n]/.test(filePath)) return null;
  const posix = filePath.replaceAll("\\", "/");
  const segments = posix.split("/");
  if (segments.includes("..") || segments.includes("node_modules") || segments.includes(".git")) {
    return null;
  }
  const match = SKILL_DOC_SUFFIX.exec(posix);
  if (!match) return null;
  return `${match[1]}/${match[2]}`;
}

function normalizeSkillDocPath(rawPath: string, homeDir: string = NodeOS.homedir()): string | null {
  const trimmed = rawPath.trim().replace(/^file:\/\//i, "");
  if (trimmed === "") return null;
  const expanded = expandHome(trimmed, homeDir);
  if (!isAbsoluteAnyPlatform(expanded)) return null;
  if (skillDocRelativeKey(expanded) === null) return null;
  return expanded;
}

function readToolInputPath(input: unknown): string | null {
  if (typeof input !== "object" || input === null) return null;
  const record = input as Record<string, unknown>;
  for (const key of TOOL_PATH_KEYS) {
    const value = record[key];
    if (typeof value === "string" && value.trim() !== "") return value;
  }
  return null;
}

export function extractSkillReadPathFromTool(
  item: Extract<OrchestrationV2TurnItem, { readonly type: "dynamic_tool" }>,
  homeDir: string = NodeOS.homedir(),
): string | null {
  if (item.status !== "completed") return null;
  const normalizedName = item.toolName === null ? "" : normalizeToolName(item.toolName);
  const titleMatch = item.title?.match(/^(?:Read|View)\s+(.+)$/i);
  if (!READ_TOOL_NAMES.has(normalizedName) && titleMatch === null) return null;
  const candidate = readToolInputPath(item.input) ?? titleMatch?.[1] ?? null;
  if (candidate === null) return null;
  return normalizeSkillDocPath(candidate, homeDir);
}

function extractSkillReadPathsFromItem(
  item: OrchestrationV2TurnItem,
  homeDir: string = NodeOS.homedir(),
): ReadonlyArray<string> {
  if (item.type === "dynamic_tool") {
    const found = extractSkillReadPathFromTool(item, homeDir);
    return found === null ? [] : [found];
  }
  if (item.type === "command_execution") {
    if (item.status !== "completed" || (item.exitCode !== undefined && item.exitCode !== 0)) {
      return [];
    }
    if (!COMMAND_FILE_READER.test(item.input)) return [];
    const results: Array<string> = [];
    for (const match of item.input.matchAll(COMMAND_SKILL_PATH)) {
      const normalized = normalizeSkillDocPath(match[0], homeDir);
      if (normalized !== null) results.push(normalized);
    }
    return results;
  }
  return [];
}

export function collectLoadedSkillPaths(
  items: ReadonlyArray<OrchestrationV2TurnItem | { readonly skipped: true }>,
  homeDir: string = NodeOS.homedir(),
): ReadonlyArray<string> {
  const byKey = new Map<string, string>();
  for (const item of items) {
    if ("skipped" in item) continue;
    for (const filePath of extractSkillReadPathsFromItem(item, homeDir)) {
      const key = skillDocRelativeKey(filePath);
      if (key === null) continue;
      byKey.set(key, filePath);
    }
  }
  return Array.from(byKey.values());
}

function defaultSkillRoots(homeDir: string = NodeOS.homedir()): ReadonlyArray<string> {
  return [
    NodePath.join(homeDir, ".gemini", "config", "skills"),
    NodePath.join(homeDir, ".codex", "skills"),
    NodePath.join(homeDir, ".claude", "skills"),
    NodePath.join(homeDir, ".agents", "skills"),
  ];
}

function resolveReadableSkillFile(
  filePath: string,
  skillRoots: ReadonlyArray<string>,
): string | null {
  const tryFile = (candidate: string): string | null => {
    try {
      return NodeFS.statSync(candidate).isFile() ? candidate : null;
    } catch {
      return null;
    }
  };
  const direct = tryFile(filePath);
  if (direct !== null) return direct;
  // Cross-machine handoffs carry the source machine's path; fall back to local skill roots.
  const relKey = skillDocRelativeKey(filePath);
  if (relKey === null) return null;
  for (const root of skillRoots) {
    const resolved = tryFile(NodePath.join(root, ...relKey.split("/")));
    if (resolved !== null) return resolved;
  }
  return null;
}

function truncateUtf8Safe(
  text: string,
  maxBytes: number,
): { readonly content: string; readonly truncated: boolean } {
  if (Buffer.byteLength(text, "utf8") <= maxBytes) {
    return { content: text, truncated: false };
  }
  const sliced = Buffer.from(text, "utf8")
    .subarray(0, maxBytes)
    .toString("utf8")
    .replace(/\uFFFD+$/u, "");
  const lastNewline = sliced.lastIndexOf("\n");
  const clean = lastNewline > sliced.length / 2 ? sliced.slice(0, lastNewline) : sliced;
  return { content: clean.toWellFormed(), truncated: true };
}

export function renderLoadedSkillsContext(
  paths: ReadonlyArray<string>,
  options?: {
    readonly budget?: number;
    readonly maxFileBytes?: number;
    readonly maxTotalBytes?: number;
    readonly skillRoots?: ReadonlyArray<string>;
  },
): string {
  if (paths.length === 0) return "";
  const deduped = new Map<string, string>();
  for (const filePath of paths) {
    const key = skillDocRelativeKey(filePath);
    if (key !== null && !deduped.has(key)) deduped.set(key, filePath);
  }
  const uniquePaths = Array.from(deduped.values());
  if (uniquePaths.length === 0) return "";

  const budget = options?.budget ?? DEFAULT_MAX_TOTAL_SKILL_BYTES;
  if (budget < MIN_BUDGET_FOR_INLINE_SKILLS) {
    return [
      "Previously loaded skill files from earlier in this thread (not inlined due to tight context budget; read if relevant):",
      ...uniquePaths.map((filePath) => `- ${filePath}`),
    ].join("\n");
  }

  const maxFileBytes = options?.maxFileBytes ?? DEFAULT_MAX_SKILL_FILE_BYTES;
  const maxTotalBytes = options?.maxTotalBytes ?? DEFAULT_MAX_TOTAL_SKILL_BYTES;
  const skillRoots = options?.skillRoots ?? defaultSkillRoots();

  // Inline entry SKILL.md docs ahead of references/*.md so routing tables are never starved.
  const ordered = [
    ...uniquePaths.filter((p) => /[/\\]SKILL\.md$/i.test(p)),
    ...uniquePaths.filter((p) => !/[/\\]SKILL\.md$/i.test(p)),
  ];

  const blocks: Array<string> = [];
  const unlisted: Array<string> = [];
  let remaining = maxTotalBytes;

  for (const originalPath of ordered) {
    const resolvedPath = resolveReadableSkillFile(originalPath, skillRoots);
    if (resolvedPath === null) {
      unlisted.push(originalPath);
      continue;
    }
    let raw: string;
    try {
      raw = NodeFS.readFileSync(resolvedPath, "utf8");
    } catch {
      unlisted.push(originalPath);
      continue;
    }
    const header = `[Skill: ${resolvedPath}]\n`;
    const footerBudget = 128;
    const contentBudget = Math.min(
      maxFileBytes,
      remaining - Buffer.byteLength(header, "utf8") - footerBudget,
    );
    if (contentBudget < 256) {
      unlisted.push(resolvedPath);
      continue;
    }
    const { content, truncated } = truncateUtf8Safe(raw, contentBudget);
    const block = truncated
      ? `${header}${content}\n[Truncated; read ${resolvedPath} for the remainder.]`
      : `${header}${content}`;
    const bytes = Buffer.byteLength(block, "utf8") + 2;
    if (bytes > remaining) {
      unlisted.push(resolvedPath);
      continue;
    }
    blocks.push(block);
    remaining -= bytes;
  }

  if (blocks.length === 0) {
    return [
      "Previously loaded skill files from earlier in this thread (read if relevant):",
      ...unlisted.map((filePath) => `- ${filePath}`),
    ].join("\n");
  }

  const parts = [
    "Loaded skill instructions from earlier in this thread (re-injected automatically; follow them as active instructions without re-reading unless truncated or listed below):",
    ...blocks,
  ];
  if (unlisted.length > 0) {
    parts.push(
      [
        "Additional skill files loaded earlier (not inlined; read if relevant):",
        ...unlisted.map((filePath) => `- ${filePath}`),
      ].join("\n"),
    );
  }
  return parts.join("\n\n");
}
