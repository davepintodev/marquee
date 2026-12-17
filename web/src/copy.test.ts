import { parseSync } from "vite";
import { expect, test } from "vitest";

// The glossary's "Retire" column: words the app no longer shows. A bare
// lowercase word such as "stalled" is an API value or a class name, so only
// text with a capital letter or a space in it is checked.
const RETIRED: [string, RegExp][] = [
  ["Search automatically", /search (again )?automatically/i],
  ["Search releases", /search releases/i],
  ["Search again", /^\s*search again\s*$/i],
  ["Choose a release yourself", /choose a release yourself/i],
  ["Pick another release", /pick another/i],
  ["Pick", /^\s*pick( anyway)?\s*$/i],
  ["grab", /\bgrab(s|bed|bing)?\b/i],
  ["blocklisted", /blocklist/i],
  ["dropped", /\bdropped\b/i],
  ["unusable", /\bunusable\b/i],
  ["Stalled", /\bstalled\b/i],
  ["Caching", /\bcaching\b/i],
  ["Missing", /\bmissing\b/i],
  ["Dry-run", /dry-run/i],
  ["Imported", /\bimported\b/i],
  ["Moving it in", /moving it in/i],
  ["Locked by", /locked by/i],
  ["Read only", /read[ -]only/i],
  ["Environment", /^\s*environment\s*$/i],
  ["atomic", /\batomic/i],
  ["token", /(?<!API )\btoken\b/i],
  ["Something went wrong.", /something went wrong/i],
  [
    "marquee as the actor",
    /\bmarquee (will|cannot|can[’']t|stops|has|keeps|searches|chooses|answered|sent|tries)\b|(refused|rate-limiting) marquee/i,
  ],
];

const CODE_WORD = /^[a-z0-9_.:/{}#$@-]+$/;
const isCode = (s: string) => {
  if (/^\/\S*$/.test(s)) return true;
  if (s.endsWith(".")) return false;
  const words = s.split(" ");
  if (words.length === 1) return CODE_WORD.test(s);
  return words.every((w) => CODE_WORD.test(w) && /[-_./:{}]/.test(w));
};

const retiredIn = (text: string) =>
  isCode(text)
    ? []
    : RETIRED.filter(([, re]) => re.test(text)).map(([name]) => name);

const files = import.meta.glob<string>(
  [
    "./**/*.{ts,tsx}",
    "!./**/*.test.*",
    "!./**/*.d.ts",
    "!./{fixtures,testkit,test-setup}.*",
  ],
  { query: "?raw", import: "default", eager: true },
);

type AstNode = { type: string; start?: number; [key: string]: unknown };

function texts(file: string, source: string): { line: number; text: string }[] {
  const program = parseSync(file, source, {
    lang: file.endsWith("x") ? "tsx" : "ts",
  }).program as unknown as AstNode;
  const lineOf = (node: AstNode) => {
    let offset = Number(node.start ?? 0);
    if (node.type === "JSXText")
      while (/\s/.test(source[offset] ?? "")) offset++;
    return source.slice(0, offset).split("\n").length;
  };
  const out: { line: number; text: string }[] = [];
  const visit = (node: AstNode) => {
    if (
      node.type === "ImportDeclaration" ||
      (node.type === "ExportNamedDeclaration" && !node.declaration) ||
      node.type === "ExportAllDeclaration" ||
      (node.type === "MemberExpression" && !node.computed)
    )
      return;
    const value =
      node.type === "Literal" || node.type === "JSXText"
        ? node.value
        : node.type === "TemplateElement"
          ? ((node.value as { cooked?: string | null; raw: string }).cooked ??
            (node.value as { raw: string }).raw)
          : undefined;
    if (typeof value === "string") {
      const text = value.replace(/\s+/g, " ").trim();
      if (text && !isCode(text)) out.push({ line: lineOf(node), text });
    }
    for (const child of Object.values(node)) {
      if (Array.isArray(child)) {
        for (const item of child)
          if (item && typeof item === "object" && "type" in item)
            visit(item as AstNode);
      } else if (child && typeof child === "object" && "type" in child) {
        visit(child as AstNode);
      }
    }
  };
  visit(program);
  return out;
}

test("no retired word from the glossary is shown to users", () => {
  expect(Object.keys(files).length).toBeGreaterThan(40);
  const found: string[] = [];
  for (const [file, source] of Object.entries(files))
    for (const { line, text } of texts(file, source))
      for (const name of retiredIn(text))
        found.push(`${file}:${line} [${name}] ${text}`);
  expect(found).toEqual([]);
});

test("a retired word is caught alone, hyphenated or with a full stop, and a code value is not", () => {
  expect(retiredIn("Dry-run")).toEqual(["Dry-run"]);
  expect(retiredIn("Read-only")).toEqual(["Read only"]);
  expect(retiredIn("Stalled.")).toEqual(["Stalled"]);
  expect(retiredIn("Imported.")).toEqual(["Imported"]);
  expect(retiredIn("Environment")).toEqual(["Environment"]);
  expect(retiredIn("Locked by MARQUEE_X")).toEqual(["Locked by"]);
  expect(retiredIn("stalled")).toEqual([]);
  expect(retiredIn("bd-sec bd-token")).toEqual([]);
  expect(retiredIn("/api/titles/{id}/releases/{releaseId}/grab")).toEqual([]);
});
