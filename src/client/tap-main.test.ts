import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * RTL alignment guard for `.tap-main` rows.
 *
 * A `.tap-main` span must always start at the inline-start edge (right in
 * Arabic, left in English), whatever script the player's name uses. `dir="auto"`
 * on the span made Arabic names right-align inside an English UI (and Latin
 * names left-align inside an Arabic UI), so no `.tap-main` may carry it.
 */

const CLIENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const STYLES_PATH = path.join(CLIENT_DIR, 'styles.css');

function collectTsxFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...collectTsxFiles(fullPath));
    else if (entry.isFile() && entry.name.endsWith('.tsx')) files.push(fullPath);
  }
  return files.sort();
}

function classNameLiteral(attribute: ts.JsxAttribute): string | null {
  if (!attribute.initializer) return null;
  if (ts.isStringLiteral(attribute.initializer)) return attribute.initializer.text;
  if (
    ts.isJsxExpression(attribute.initializer) &&
    attribute.initializer.expression &&
    ts.isStringLiteral(attribute.initializer.expression)
  ) {
    return attribute.initializer.expression.text;
  }
  return null;
}

/** Returns every JSX opening element whose static className includes `tap-main`. */
export function findTapMainElements(
  fileName: string,
  source: string,
): { line: number; hasDir: boolean; snippet: string }[] {
  const sourceFile = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const found: { line: number; hasDir: boolean; snippet: string }[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const classAttr = node.attributes.properties.find(
        (prop): prop is ts.JsxAttribute =>
          ts.isJsxAttribute(prop) && prop.name.getText(sourceFile) === 'className',
      );
      const classes = classAttr ? classNameLiteral(classAttr) : null;
      if (classes && classes.split(/\s+/).includes('tap-main')) {
        const hasDir = node.attributes.properties.some(
          (prop) => ts.isJsxAttribute(prop) && prop.name.getText(sourceFile) === 'dir',
        );
        const { line } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
        found.push({
          line: line + 1,
          hasDir,
          snippet: node.getText(sourceFile).replace(/\s+/g, ' ').slice(0, 120),
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return found;
}

describe('RTL alignment of .tap-main rows', () => {
  it('never puts dir="auto" (or any dir) on a .tap-main element', () => {
    const files = collectTsxFiles(CLIENT_DIR);
    const offenders: string[] = [];
    let total = 0;
    for (const file of files) {
      const rel = path.relative(CLIENT_DIR, file).replace(/\\/g, '/');
      for (const found of findTapMainElements(rel, fs.readFileSync(file, 'utf8'))) {
        total += 1;
        if (found.hasDir) offenders.push(`${rel}:${found.line} ${found.snippet}`);
      }
    }
    expect(total, 'expected .tap-main elements in the client').toBeGreaterThanOrEqual(5);
    expect(offenders).toEqual([]);
  });

  it('also catches the regression on a synthetic row', () => {
    const bad = findTapMainElements(
      'Bad.tsx',
      'export const Row = ({ name }: { name: string }) => <span className="tap-main" dir="auto">{name}</span>;',
    );
    expect(bad).toHaveLength(1);
    expect(bad[0]!.hasDir).toBe(true);
  });

  it('gives .tap-main flex: 1 and text-align: start so rows follow the document direction', () => {
    const css = fs.readFileSync(STYLES_PATH, 'utf8');
    const match = css.match(/(^|\n)\.tap-main\s*\{([^}]*)\}/);
    expect(match, 'styles.css must define a .tap-main rule').not.toBeNull();
    const body = match![2]!;
    expect(body).toMatch(/flex\s*:\s*1\s*;/);
    expect(body).toMatch(/text-align\s*:\s*start\s*;/);
    // The document direction decides the start edge; no hardcoded left/right.
    expect(body).not.toMatch(/text-align\s*:\s*(left|right)\s*;/);
  });

  it('honours prefers-reduced-motion globally for every animation and transition', () => {
    const css = fs.readFileSync(STYLES_PATH, 'utf8');
    const block = css.match(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{([\s\S]*?)\n\}/);
    expect(block, 'expected a prefers-reduced-motion block').not.toBeNull();
    expect(block![1]).toMatch(/animation-duration:\s*0\.01ms\s*!important/);
    expect(block![1]).toMatch(/transition-duration:\s*0\.01ms\s*!important/);
  });
});
