import ts from "typescript";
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
  ["atomic", /\batomic/i],
  ["token", /(?<!API )\btoken\b/i],
  ["Something went wrong.", /something went wrong/i],
  [
    "marquee as the actor",
    /\bmarquee (will|cannot|can[’']t|stops|has|keeps|searches|chooses|answered|sent|tries)\b|(refused|rate-limiting) marquee/i,
  ],
];

const isCode = (s: string) => {
  const words = s.split(" ");
  if (words.length === 1 && /^[a-z0-9_.:/{}#$@-]+$/.test(s)) return true;
  return words.every((w) => /[-_./:{}]/.test(w));
};

const files = import.meta.glob<string>(
  [
    "./**/*.{ts,tsx}",
    "!./**/*.test.*",
    "!./**/*.d.ts",
    "!./{fixtures,testkit,test-setup}.*",
  ],
  { query: "?raw", import: "default", eager: true },
);

function texts(file: string, source: string): { line: number; text: string }[] {
  const sf = ts.createSourceFile(
    file,
    source,
    ts.ScriptTarget.Latest,
    true,
    file.endsWith("x") ? ts.ScriptKind.TSX : ts.ScriptKind.TS,
  );
  const out: { line: number; text: string }[] = [];
  const visit = (n: ts.Node) => {
    if (
      ts.isImportDeclaration(n) ||
      ts.isExportDeclaration(n) ||
      ts.isPropertyAccessExpression(n)
    )
      return;
    if (
      ts.isStringLiteral(n) ||
      ts.isNoSubstitutionTemplateLiteral(n) ||
      ts.isJsxText(n) ||
      ts.isTemplateHead(n) ||
      ts.isTemplateMiddle(n) ||
      ts.isTemplateTail(n)
    ) {
      const text = n.text.replace(/\s+/g, " ").trim();
      if (text && !isCode(text))
        out.push({
          line: sf.getLineAndCharacterOfPosition(n.getStart()).line + 1,
          text,
        });
    }
    ts.forEachChild(n, visit);
  };
  visit(sf);
  return out;
}

test("no retired word from the glossary is shown to users", () => {
  expect(Object.keys(files).length).toBeGreaterThan(40);
  const found: string[] = [];
  for (const [file, source] of Object.entries(files))
    for (const { line, text } of texts(file, source))
      for (const [name, re] of RETIRED)
        if (re.test(text)) found.push(`${file}:${line} [${name}] ${text}`);
  expect(found).toEqual([]);
});
