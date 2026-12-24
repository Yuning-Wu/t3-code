// oxlint-disable effecttsgo/node-builtin-import -- pure synchronous helper reads local skill markdown during handoff delivery without requiring FileSystem/Path in ContextHandoffDelivery's Effect environment.
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import type { OrchestrationV2TurnItem } from "@t3tools/contracts/orchestrationV2";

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

const SKILL_DOC_SUFFIX = /(?:^|\/)(?:agent-)?skills\/([^/]+)\/(SKILL\.md|references\/.+\.md)$/i;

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
  if (trimmed === "" || trimmed.split(/[\\/]/).includes("..")) return null;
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

type SkillRead = { readonly path: string; readonly partial?: true };

export function extractSkillReadFromTool(
  item: Extract<OrchestrationV2TurnItem, { readonly type: "dynamic_tool" }>,
  homeDir: string = NodeOS.homedir(),
): SkillRead | null {
  if (item.status !== "completed") return null;
  const normalizedName = item.toolName === null ? "" : normalizeToolName(item.toolName);
  const titleMatch = item.title?.match(/^(?:Read|View)\s+(.+)$/i);
  if (!READ_TOOL_NAMES.has(normalizedName) && !titleMatch) return null;
  const candidate = readToolInputPath(item.input) ?? titleMatch?.[1];
  if (!candidate) return null;
  const path = normalizeSkillDocPath(candidate, homeDir);
  if (!path) return null;
  const input = item.input;
  const partial =
    typeof input === "object" &&
    input !== null &&
    Object.keys(input).some((key) =>
      /^(?:partial|offset|limit|start_?line|end_?line|view_?range|range)$/i.test(key),
    );
  return partial ? { path, partial: true } : { path };
}

function literalPath(arg: string, cwd: string | undefined, home: string): string | undefined {
  if (/[\0\r\n*?$<>]/.test(arg) || arg.split(/[\\/]/).includes("..")) return undefined;
  const path = expandHome(arg, home);
  if (isAbsoluteAnyPlatform(path)) return path;
  if (!cwd) return undefined;
  return (/^[A-Za-z]:[\\/]/.test(cwd) ? NodePath.win32 : NodePath.posix).join(cwd, path);
}

// Recognize literal reads, never evaluate the shell or infer a working directory across calls.
function commandSkillReads(input: string, home: string): SkillRead[] {
  if (!/\.md\b/i.test(input) || !/skills/i.test(input)) return [];
  const wrapper = /^(?:\S*[\\/])?(?:ba|z|fi)?sh\s+-[a-z]*c\s+(['"])([\s\S]*)\1$/i.exec(
    input.trim(),
  );
  const command = wrapper ? wrapper[2]!.replaceAll("'\\''", "'") : input;
  const results: SkillRead[] = [];
  let cwd: string | undefined;
  let args: string[] = [];
  const tokens = command.match(/"[^"]*"|'[^']*'|&&|\|\||[;|&\n<>]|[^\s"';&|<>]+/g) ?? [];
  for (const token of [...tokens, ";"]) {
    if (!/^[;|&\n<>]/.test(token)) {
      args.push(/^["']/.test(token) ? token.slice(1, -1) : token);
      continue;
    }
    const [executable, ...operands] = args;
    args = [];
    if (!executable) continue;
    const reader = executable.split(/[\\/]/).at(-1)!.toLowerCase();
    if (reader === "cd" || reader === "set-location") {
      cwd = literalPath(operands.at(-1) ?? "", cwd, home);
      continue;
    }
    if (
      !/^(?:cat|bat|nl|more|less|gc|get-content|head|tail|sed|awk|rg|grep|select-string)$/.test(
        reader,
      )
    )
      continue;
    const partial =
      !/^(?:cat|bat|nl|gc|get-content)$/.test(reader) ||
      token === "|" ||
      token === ">" ||
      operands.some((arg) =>
        /^(?:-(?:first|tail|totalcount|last|r)|--line-range)(?:$|[=:])/i.test(arg),
      );
    for (const operand of operands) {
      if (!/\.md$/i.test(operand)) continue;
      const path = literalPath(operand, cwd, home);
      if (path && skillDocRelativeKey(path))
        results.push(partial ? { path, partial: true } : { path });
    }
  }
  return results;
}

export function collectSkillReads(
  items: ReadonlyArray<OrchestrationV2TurnItem | { readonly skipped: true }>,
  homeDir: string = NodeOS.homedir(),
) {
  const byKey = new Map<string, SkillRead>();
  for (const item of items) {
    if ("skipped" in item || item.status !== "completed") continue;
    const reads: SkillRead[] = [];
    if (item.type === "dynamic_tool") {
      const read = extractSkillReadFromTool(item, homeDir);
      if (read) reads.push(read);
    } else if (
      item.type === "command_execution" &&
      !item.outputIndicatesFailure &&
      (item.exitCode === undefined || item.exitCode === 0)
    ) {
      reads.push(...commandSkillReads(item.input, homeDir));
    }
    for (const read of reads) {
      const key = skillDocRelativeKey(read.path);
      if (key && (!read.partial || !byKey.has(key))) byKey.set(key, read);
    }
  }
  const loadedSkillPaths: string[] = [];
  const referencedSkillPaths: string[] = [];
  for (const read of byKey.values()) {
    (read.partial ? referencedSkillPaths : loadedSkillPaths).push(read.path);
  }
  return {
    ...(loadedSkillPaths.length ? { loadedSkillPaths } : {}),
    ...(referencedSkillPaths.length ? { referencedSkillPaths } : {}),
  };
}

function defaultSkillRoots(homeDir: string = NodeOS.homedir()): ReadonlyArray<string> {
  return [
    NodePath.join(homeDir, ".gemini", "config", "skills"),
    NodePath.join(homeDir, ".codex", "skills"),
    NodePath.join(homeDir, ".claude", "skills"),
    NodePath.join(homeDir, ".agents", "skills"),
  ];
}

// A path recorded by another host is a lookup key, never permission to read an arbitrary local file.
function installedSkillFile(key: string, roots: ReadonlyArray<string>, maxBytes: number) {
  const skill = key.split("/")[0]!;
  for (const root of roots) {
    const path = NodePath.join(root, key);
    try {
      const dir = NodeFS.realpathSync(NodePath.join(root, skill));
      const real = NodeFS.realpathSync(path);
      const relative = NodePath.relative(dir, real);
      if (relative.startsWith("..") || NodePath.isAbsolute(relative) || !/\.md$/i.test(real))
        continue;
      const stat = NodeFS.statSync(real);
      if (!stat.isFile()) continue;
      return {
        path,
        content: maxBytes > 0 && stat.size <= maxBytes ? NodeFS.readFileSync(real, "utf8") : null,
      };
    } catch {
      continue;
    }
  }
  return null;
}

export function renderLoadedSkillsContext(
  paths: ReadonlyArray<string>,
  options?: {
    readonly referenced?: ReadonlyArray<string>;
    readonly budget?: number;
    readonly maxFileBytes?: number;
    readonly maxTotalBytes?: number;
    readonly skillRoots?: ReadonlyArray<string>;
    readonly quote?: (text: string) => string;
  },
): string {
  const budget = Math.min(
    options?.budget ?? Infinity,
    options?.maxTotalBytes ?? DEFAULT_MAX_TOTAL_SKILL_BYTES,
  );
  if (budget <= 0) return "";
  const roots = options?.skillRoots ?? defaultSkillRoots();
  const unique = new Map<string, SkillRead>();
  for (const path of paths) {
    const key = skillDocRelativeKey(path);
    if (key) unique.set(key, { path });
  }
  for (const path of options?.referenced ?? []) {
    const key = skillDocRelativeKey(path);
    if (key && !unique.has(key)) unique.set(key, { path, partial: true });
  }
  const blocks: string[] = [];
  let remaining = budget;
  function append(text: string) {
    const quoted = options?.quote?.(text) ?? text;
    // The transport escapes both the payload and the blank line separating blocks.
    const bytes = Buffer.byteLength(JSON.stringify(quoted)) - 2 + (blocks.length ? 4 : 0);
    if (bytes > remaining) return false;
    remaining -= bytes;
    blocks.push(quoted);
    return true;
  }
  const hints: string[] = [];
  const entries = Array.from(unique.entries())
    .toReversed()
    .toSorted(([a], [b]) => Number(b.endsWith("/SKILL.md")) - Number(a.endsWith("/SKILL.md")));
  for (const [key, read] of entries) {
    if (remaining < 64) break;
    const inline = !read.partial && budget >= MIN_BUDGET_FOR_INLINE_SKILLS && remaining > 256;
    const file = installedSkillFile(
      key,
      roots,
      inline ? Math.min(remaining, options?.maxFileBytes ?? DEFAULT_MAX_SKILL_FILE_BYTES) : 0,
    );
    if (file && file.content !== null && append(`[Skill: ${file.path}]\n${file.content}`)) continue;
    hints.push(file?.path ?? read.path);
  }
  let listed = false;
  for (const path of hints) {
    const heading = listed ? "" : "Skill files referenced earlier (read if relevant):\n";
    if (append(`${heading}- ${path}`)) listed = true;
  }
  return blocks.join("\n\n");
}
