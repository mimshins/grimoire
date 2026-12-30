/**
 * `pnpm check:content` — enforces the handbook's contracts:
 *
 * - entries and the chapters of booklets follow `docs/authoring.md`
 *   (frontmatter, sections, sources);
 * - figures follow `docs/figures.md` (caption, valid spec, text alternative);
 * - every experiment script that a page names exists;
 * - every index lists its children, and every relative link resolves;
 * - every learning path in `content/paths.yaml` names entries that exist;
 * - the AI layer in `.ai/` is well-formed and its adapters point into it.
 *
 * Exits non-zero on any error. Warnings (stale entries) do not fail the check.
 */
import { execFileSync } from "node:child_process";
import { lstat, readdir, readFile, readlink, stat } from "node:fs/promises";
import path from "node:path";

import { PATHS_FILE } from "../site/lib/atlas.ts";
import {
  CONTENT_DIR,
  listFigures,
  loadPaths,
  ROOT,
} from "../site/lib/build.ts";
import {
  extractLinks,
  loadContent,
  parseSource,
  resolveLink,
} from "../site/lib/content.ts";
import type { Page } from "../site/lib/types.ts";
import { isExternal } from "../site/lib/urls.ts";
import { RESERVED_FILES } from "./lib/contract.ts";
import {
  anchors,
  checkBooklet,
  checkChapter,
  checkEntry,
  checkExperiments,
  checkFigures,
  checkNameOwners,
  checkPageBasics,
  checkReferences,
  findRequireCycle,
  type Issue,
  scan,
} from "./lib/rules.ts";

const SKIP_DIRS = new Set(["node_modules", "dist", ".git", "content"]);
const ADAPTERS = {
  ".claude/skills": "../.ai/skills",
  ".claude/agents": "../.ai/agents",
  ".omp/skills": "../.ai/skills",
  ".omp/agents": "../.ai/agents",
  ".opencode/skills": "../.ai/skills",
  ".opencode/agents": "../.ai/agents",
  ".agents/skills": "../.ai/skills",
};
const TOOL_SETTINGS = ".claude/settings.json";

const issues: Required<Issue & { file: string }>[] = [];
const report = (
  file: string,
  { line = 1, message, level = "error" }: Partial<Issue> & { message: string },
) => issues.push({ file, line, message, level });

const exists = (file: string) =>
  stat(file).then(
    () => true,
    () => false,
  );

async function markdownFiles(dir: string, base = ""): Promise<string[]> {
  const out: string[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) {
        out.push(...(await markdownFiles(path.join(dir, entry.name), rel)));
      }
    } else if (entry.name.endsWith(".md")) {
      out.push(rel);
    }
  }
  return out;
}

async function checkContent() {
  const content = await loadContent(CONTENT_DIR);
  const figures = await listFigures();
  const assets = new Set(content.assets);
  const scripts = new Set(
    await readdir(path.join(ROOT, "scripts", "experiments")),
  );
  const anchorCache = new Map<Page, Set<string>>();
  const anchorsOf = (page: Page) => {
    if (!anchorCache.has(page)) anchorCache.set(page, anchors(page.body));
    return anchorCache.get(page)!;
  };

  if (!content.root) {
    report("content/README.md", { message: "the home page is missing" });
  }

  for (const page of content.pages.values()) {
    const file = `content/${page.file}`;
    const scanned = scan(page.body, page.bodyLine - 1);
    const add = (issue: Parameters<typeof report>[1]) => report(file, issue);

    checkPageBasics(page, scanned).forEach(add);
    checkFigures(scanned, { figures }).forEach(add);
    checkExperiments(page.body, {
      scripts,
      offset: page.bodyLine - 1,
    }).forEach(add);
    if (page.kind === "booklet") checkBooklet(page, scanned).forEach(add);
    if (page.kind === "chapter") checkChapter(page, scanned).forEach(add);
    if (page.kind === "entry" || page.kind === "chapter") {
      checkEntry(page, scanned).forEach(add);
      checkReferences(page, {
        anchors: anchorsOf(page),
        resolve: href => resolveLink(content.pages, page, href),
      }).forEach(add);
    }
    if (RESERVED_FILES.includes(page.file)) {
      add({
        message: "this path belongs to a generated page; rename the file",
      });
    }

    for (const child of page.unlisted) {
      add({ message: `this index does not link to ${child}` });
    }

    for (const { line, text } of scanned.prose) {
      if (/!\[\s*\]\(/.test(text))
        add({ line, message: "an image needs alt text" });
    }

    for (const { href, line } of extractLinks(page.body)) {
      if (isExternal(href) || href.startsWith("#")) {
        if (href.startsWith("#") && !anchorsOf(page).has(href.slice(1))) {
          add({
            line: line + page.bodyLine - 1,
            message: `no heading for ${href}`,
          });
        }
        continue;
      }
      const at = line + page.bodyLine - 1;
      const [target, hash] = href.split("#");
      const resolved = path.posix.normalize(
        path.posix.join(path.posix.dirname(page.file), target),
      );
      if (resolved.startsWith("..")) {
        add({
          line: at,
          message: `content links stay inside content/: ${href}`,
        });
      } else if (content.pages.has(resolved)) {
        if (hash && !anchorsOf(content.pages.get(resolved)!).has(hash)) {
          add({ line: at, message: `no heading "#${hash}" in ${resolved}` });
        }
      } else if (!assets.has(resolved)) {
        add({ line: at, message: `broken link: ${href}` });
      }
    }
  }

  const entries = content.order.filter(page => page.kind === "entry");
  for (const { file, ...issue } of checkNameOwners(entries)) {
    report(`content/${file}`, issue);
  }
  for (const message of (await loadPaths(content)).errors) {
    report(`content/${PATHS_FILE}`, { message });
  }
  const cycle = findRequireCycle(entries);
  if (cycle) {
    report(`content/${cycle[0]}`, {
      message: `requires form a cycle: ${cycle.join(" → ")}`,
    });
  }
  return content.pages.size;
}

async function checkDocs() {
  const files = await markdownFiles(ROOT);
  for (const file of files) {
    const body = await readFile(path.join(ROOT, file), "utf8");
    for (const { href, line } of extractLinks(body)) {
      if (isExternal(href) || href.startsWith("#")) continue;
      const [target, hash] = href.split("#");
      const resolved = path.join(ROOT, path.dirname(file), target);
      if (!(await exists(resolved))) {
        report(file, { line, message: `broken link: ${href}` });
      } else if (hash && resolved.endsWith(".md")) {
        const targetBody = parseSource(await readFile(resolved, "utf8")).body;
        if (!anchors(targetBody).has(hash)) {
          report(file, { line, message: `no heading "#${hash}" in ${target}` });
        }
      }
    }
  }
  return files.length;
}

async function checkAiLayer() {
  const ai = path.join(ROOT, ".ai");
  const index = await readFile(path.join(ai, "README.md"), "utf8").catch(
    () => "",
  );
  const frontmatter = async (file: string): Promise<Record<string, unknown>> =>
    parseSource(await readFile(path.join(ROOT, file), "utf8")).data ?? {};
  const described = (
    file: string,
    data: Record<string, unknown>,
    name?: string,
  ) => {
    if (name !== undefined && data.name !== name) {
      report(file, { message: `frontmatter name must be "${name}"` });
    }
    if (typeof data.description !== "string" || !data.description.trim()) {
      report(file, { message: "frontmatter description is required" });
    }
  };
  const listed = (file: string, link: string) => {
    if (!index.includes(link)) {
      report(".ai/README.md", { message: `the index does not list ${file}` });
    }
  };

  for (const entry of await readdir(path.join(ai, "skills"), {
    withFileTypes: true,
  })) {
    if (!entry.isDirectory()) continue;
    const file = `.ai/skills/${entry.name}/SKILL.md`;
    if (!(await exists(path.join(ROOT, file)))) {
      report(file, { message: "a skill directory needs a SKILL.md" });
      continue;
    }
    described(file, await frontmatter(file), entry.name);
    listed(file, `./skills/${entry.name}/SKILL.md`);
  }

  for (const name of await readdir(path.join(ai, "agents"))) {
    if (!name.endsWith(".md")) continue;
    const file = `.ai/agents/${name}`;
    described(file, await frontmatter(file), name.slice(0, -3));
    listed(file, `./agents/${name}`);
  }

  for (const name of await readdir(path.join(ai, "memories"))) {
    if (!name.endsWith(".md")) continue;
    const file = `.ai/memories/${name}`;
    const data = await frontmatter(file);
    described(file, data);
    if (!data["last-verified"]) {
      report(file, { message: "frontmatter last-verified is required" });
    }
    listed(file, `./memories/${name}`);
  }

  for (const [link, target] of Object.entries(ADAPTERS)) {
    const info = await lstat(path.join(ROOT, link)).catch(() => null);
    if (!info?.isSymbolicLink()) {
      report(link, { message: `must be a symlink to ${target}` });
    } else if ((await readlink(path.join(ROOT, link))) !== target) {
      report(link, { message: `must point to ${target}` });
    }
  }

  const folders = new Set(
    Object.keys(ADAPTERS).map(link => path.dirname(link)),
  );
  const files = execFileSync(
    "git",
    ["ls-files", "-z", "-co", "--exclude-standard", "--", ...folders],
    { cwd: ROOT, encoding: "utf8" },
  );
  for (const file of new Set(files.split("\0").filter(Boolean))) {
    if (!(file in ADAPTERS) && file !== TOOL_SETTINGS) {
      report(file, { message: "tool folders only point into `.ai/`; move it" });
    }
  }

  const claude = await readFile(path.join(ROOT, "CLAUDE.md"), "utf8").catch(
    () => "",
  );
  if (claude.trim() !== "@AGENTS.md") {
    report("CLAUDE.md", { message: "must contain only `@AGENTS.md`" });
  }
}

const pages = await checkContent();
const docs = await checkDocs();
await checkAiLayer();

issues.sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
for (const { file, line, message, level } of issues) {
  console.log(`${file}:${line}  ${level}  ${message}`);
}
const errors = issues.filter(issue => issue.level === "error").length;
const warnings = issues.length - errors;
console.log(
  `${errors ? "\n" : ""}checked ${pages} content page(s) and ${docs} other Markdown file(s): ${errors} error(s), ${warnings} warning(s)`,
);
process.exit(errors ? 1 : 0);
