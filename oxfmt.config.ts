import { defineConfig } from "oxfmt";

export default defineConfig({
  printWidth: 80,
  insertFinalNewline: true,
  proseWrap: "always",
  semi: true,
  singleQuote: false,
  arrowParens: "avoid",
  trailingComma: "all",
  tabWidth: 2,
  bracketSpacing: true,
  endOfLine: "lf",
  sortImports: true,
  sortPackageJson: false,
  ignorePatterns: [
    "dist",
    "**/node_modules",
    "pnpm-lock.*",
    "**/OFL.txt",
    // Agent and skill files keep single-line frontmatter descriptions, which
    // some agent tools require; the formatter would wrap them.
    ".ai/agents/*.md",
    ".ai/skills/*/SKILL.md",
    // Chapter 14 prints commit hashes and checksums that depend on its bytes.
    "content/booklets/*/code/lessons/release/lab/CHANGELOG.md",
  ],
});
