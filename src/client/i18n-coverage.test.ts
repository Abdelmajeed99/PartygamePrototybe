import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';

/**
 * Static i18n coverage guard for the React client.
 *
 * It parses every `.tsx` component with the TypeScript compiler API and fails
 * when user-facing text is hardcoded instead of coming from `t()`:
 *   - JSX text containing letters (`<p>Hello</p>`)
 *   - user-facing attributes (`placeholder`, `title`, `alt`, `aria-label`, …)
 *     whose literal value is not produced by `t()`
 *   - strings rendered from JSX expressions / ternaries / concatenations / templates
 *   - strings passed to toast / error setters (`notify('Done')`, `setFormError('…')`)
 *   - literal text assigned to DOM text properties (`el.title = '…'`)
 *
 * Technical literals (protocol ids, class names, i18n keys, `dir`/`lang`,
 * ARIA tokens, CSS values) are never in a rendered-text position, so they pass.
 */

const CLIENT_DIR = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(CLIENT_DIR, '../..');

export interface Finding {
  file: string;
  line: number;
  column: number;
  message: string;
  snippet: string;
}

/** Attributes whose text humans read or hear. */
const USER_FACING_ATTRIBUTES = new Set([
  'alt',
  'aria-description',
  'aria-label',
  'aria-placeholder',
  'aria-roledescription',
  'aria-valuetext',
  'label',
  'placeholder',
  'title',
]);

/** Functions that surface text directly to a person (toasts, errors, alerts). */
const NOTIFY_FUNCTIONS = new Set([
  'alert',
  'confirm',
  'notify',
  'setClosedMessage',
  'setError',
  'setFormError',
  'setToast',
  'show',
  'showToast',
]);

/** DOM / element properties whose assignment becomes visible text. */
const DOM_TEXT_PROPERTIES = new Set(['innerText', 'placeholder', 'textContent', 'title']);

const LETTER = /\p{L}/u;
const HTML_ENTITY = /&[a-zA-Z0-9#]+;/g;

function hasLetters(text: string): boolean {
  return LETTER.test(text);
}

export function scanSource(fileName: string, source: string): Finding[] {
  const sourceFile = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const findings: Finding[] = [];

  const report = (node: ts.Node, message: string): void => {
    const { line, character } = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile));
    findings.push({
      file: fileName,
      line: line + 1,
      column: character + 1,
      message,
      snippet: node.getText(sourceFile).replace(/\s+/g, ' ').slice(0, 100),
    });
  };

  const unwrap = (input: ts.Expression): ts.Expression => {
    let node = input;
    while (
      ts.isParenthesizedExpression(node) ||
      ts.isAsExpression(node) ||
      ts.isNonNullExpression(node) ||
      ts.isSatisfiesExpression(node) ||
      ts.isTypeAssertionExpression(node)
    ) {
      node = node.expression;
    }
    return node;
  };

  const isTranslateCall = (node: ts.Expression): boolean => {
    const inner = unwrap(node);
    return (
      ts.isCallExpression(inner) &&
      ts.isIdentifier(inner.expression) &&
      inner.expression.text === 't'
    );
  };

  const checkTextLiteral = (text: string, node: ts.Node, message: string): void => {
    if (hasLetters(text)) report(node, message);
  };

  /**
   * Text in a JSX child/attribute position. Dynamic values (identifiers, `t()`
   * calls) are fine; literal text, concatenated literals and ternaries that
   * resolve to literal text are not.
   */
  const checkRenderedExpression = (input: ts.Expression): void => {
    const node = unwrap(input);

    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      checkTextLiteral(node.text, node, 'hardcoded text rendered in JSX');
      return;
    }
    if (ts.isTemplateExpression(node)) {
      checkTextLiteral(node.head.text, node.head, 'hardcoded text in a rendered template literal');
      for (const span of node.templateSpans) {
        checkTextLiteral(
          span.literal.text,
          span.literal,
          'hardcoded text in a rendered template literal',
        );
        checkRenderedExpression(span.expression);
      }
      return;
    }
    if (ts.isConditionalExpression(node)) {
      checkRenderedExpression(node.whenTrue);
      checkRenderedExpression(node.whenFalse);
      return;
    }
    if (ts.isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      if (
        kind === ts.SyntaxKind.PlusToken ||
        kind === ts.SyntaxKind.QuestionQuestionToken ||
        kind === ts.SyntaxKind.BarBarToken ||
        kind === ts.SyntaxKind.AmpersandAmpersandToken
      ) {
        checkRenderedExpression(node.left);
        checkRenderedExpression(node.right);
      }
      return;
    }
    if (ts.isArrayLiteralExpression(node)) {
      for (const element of node.elements) {
        if (!ts.isSpreadElement(element) && !ts.isOmittedExpression(element)) {
          checkRenderedExpression(element);
        }
      }
      return;
    }
    if (ts.isCallExpression(node)) {
      if (isTranslateCall(node)) return;
      // e.g. labels.join(' and ') — separators must come through t() too.
      for (const argument of node.arguments) checkCallArgument(argument);
      return;
    }
    // JSX elements are checked by the tree walk; identifiers/property access are dynamic.
  };

  /** Literal text handed to a non-`t()` call inside a rendered expression. */
  const checkCallArgument = (input: ts.Expression): void => {
    const node = unwrap(input);
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      checkTextLiteral(node.text, node, 'hardcoded text passed to a render/format call');
      return;
    }
    if (ts.isTemplateExpression(node)) {
      checkTextLiteral(node.head.text, node.head, 'hardcoded text in a template passed to a call');
      for (const span of node.templateSpans) {
        checkTextLiteral(
          span.literal.text,
          span.literal,
          'hardcoded text in a template passed to a call',
        );
        checkCallArgument(span.expression);
      }
      return;
    }
    if (ts.isConditionalExpression(node)) {
      checkCallArgument(node.whenTrue);
      checkCallArgument(node.whenFalse);
      return;
    }
    if (ts.isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      if (
        kind === ts.SyntaxKind.PlusToken ||
        kind === ts.SyntaxKind.QuestionQuestionToken ||
        kind === ts.SyntaxKind.BarBarToken ||
        kind === ts.SyntaxKind.AmpersandAmpersandToken
      ) {
        checkCallArgument(node.left);
        checkCallArgument(node.right);
      }
      return;
    }
    if (ts.isCallExpression(node)) {
      if (isTranslateCall(node)) return;
      for (const argument of node.arguments) checkCallArgument(argument);
    }
    // Identifiers, property accesses, arrow functions and nested JSX are handled elsewhere.
  };

  /** Text that flows straight to a toast/error/alert or a DOM text property. */
  const checkUserFacingArgument = (input: ts.Expression, context: string): void => {
    const node = unwrap(input);
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      checkTextLiteral(node.text, node, context);
      return;
    }
    if (ts.isTemplateExpression(node)) {
      checkTextLiteral(node.head.text, node.head, context);
      for (const span of node.templateSpans) {
        checkTextLiteral(span.literal.text, span.literal, context);
        checkUserFacingArgument(span.expression, context);
      }
      return;
    }
    if (ts.isConditionalExpression(node)) {
      checkUserFacingArgument(node.whenTrue, context);
      checkUserFacingArgument(node.whenFalse, context);
      return;
    }
    if (ts.isBinaryExpression(node)) {
      const kind = node.operatorToken.kind;
      if (
        kind === ts.SyntaxKind.PlusToken ||
        kind === ts.SyntaxKind.QuestionQuestionToken ||
        kind === ts.SyntaxKind.BarBarToken ||
        kind === ts.SyntaxKind.AmpersandAmpersandToken
      ) {
        checkUserFacingArgument(node.left, context);
        checkUserFacingArgument(node.right, context);
      }
      return;
    }
    if (ts.isCallExpression(node)) {
      if (isTranslateCall(node)) return;
      for (const argument of node.arguments) checkUserFacingArgument(argument, context);
    }
  };

  const visit = (node: ts.Node): void => {
    if (ts.isJsxText(node)) {
      const text = node.text.replace(HTML_ENTITY, '');
      if (hasLetters(text)) {
        report(node, 'hardcoded JSX text');
      }
    } else if (ts.isJsxAttribute(node)) {
      const attributeName = node.name.getText(sourceFile);
      if (USER_FACING_ATTRIBUTES.has(attributeName) && node.initializer) {
        if (ts.isStringLiteral(node.initializer)) {
          checkTextLiteral(
            node.initializer.text,
            node.initializer,
            `hardcoded user-facing "${attributeName}" attribute`,
          );
        } else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
          checkRenderedExpression(node.initializer.expression);
        }
      }
    } else if (
      ts.isJsxExpression(node) &&
      node.expression &&
      node.parent &&
      (ts.isJsxElement(node.parent) || ts.isJsxFragment(node.parent))
    ) {
      // Only expressions that are direct children of an element/fragment are rendered.
      checkRenderedExpression(node.expression);
    } else if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
      const name = node.expression.text;
      if (NOTIFY_FUNCTIONS.has(name)) {
        for (const argument of node.arguments) {
          checkUserFacingArgument(argument, `hardcoded string passed to ${name}()`);
        }
      }
    } else if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      ts.isPropertyAccessExpression(node.left) &&
      DOM_TEXT_PROPERTIES.has(node.left.name.text)
    ) {
      checkUserFacingArgument(
        node.right,
        `hardcoded string assigned to .${node.left.name.text}`,
      );
    }

    ts.forEachChild(node, visit);
  };

  visit(sourceFile);
  return findings;
}

function collectTsxFiles(directory: string): string[] {
  const files: string[] = [];
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTsxFiles(fullPath));
    } else if (entry.isFile() && entry.name.endsWith('.tsx')) {
      files.push(fullPath);
    }
  }
  return files.sort();
}

describe('client i18n coverage', () => {
  it('scans every component file and finds no hardcoded user-facing strings', () => {
    const files = collectTsxFiles(CLIENT_DIR);
    const scanned = files.map((file) => path.relative(CLIENT_DIR, file).replace(/\\/g, '/'));
    expect(scanned).toEqual(
      expect.arrayContaining([
        'HostApp.tsx',
        'PlayerApp.tsx',
        'ui.tsx',
        'host/BluffHostBoard.tsx',
        'host/SignalLostHostBoard.tsx',
        'player/BluffPlayerScreen.tsx',
        'player/SignalPlayerScreen.tsx',
      ]),
    );
    expect(scanned.length).toBeGreaterThanOrEqual(8);

    const findings = files.flatMap((file) =>
      scanSource(
        path.relative(PROJECT_ROOT, file).replace(/\\/g, '/'),
        fs.readFileSync(file, 'utf8'),
      ),
    );
    expect(
      findings,
      `Hardcoded user-facing strings found:\n${findings
        .map((f) => `  ${f.file}:${f.line}:${f.column} ${f.message} -> ${f.snippet}`)
        .join('\n')}`,
    ).toEqual([]);
  });

  it('flags JSX text, user-facing attributes and expression literals', () => {
    const cases: [string, string][] = [
      ['JSX text', 'export const A = () => <div><p>Hello world</p></div>;'],
      ['placeholder attribute', 'export const A = () => <input placeholder="Your name" />;'],
      ['title attribute', 'export const A = () => <button title="Close">x</button>;'],
      ['alt attribute', 'export const A = () => <img alt="Join QR code" src={qr} />;'],
      ['aria-label attribute', 'export const A = () => <select aria-label={"Language"} />;'],
      ['attribute expression', 'export const A = () => <input placeholder={ok ? "Name" : "اسم"} />;'],
      ['ternary child', 'export const A = ({ ok }: { ok: boolean }) => <p>{ok ? "Yes" : t("k")}</p>;'],
      ['concatenated child', 'export const A = ({ name }: { name: string }) => <p>{"Hello " + name}</p>;'],
      ['template child', 'export const A = ({ n }: { n: number }) => <p>{`Round ${n} done`}</p>;'],
      ['logical child', 'export const A = ({ ok }: { ok: boolean }) => <p>{ok && "Ready"}</p>;'],
      ['string literal child', 'export const A = () => <p>{"Waiting…"}</p>;'],
      ['strong element text', 'export const A = () => <div><strong>Score</strong></div>;'],
      ['notify call', 'notify("Saved!");'],
      ['toast call', 'showToast("Something went wrong");'],
      ['setter call', 'setFormError("Enter a code");'],
      ['conditional notify', 'notify(ok ? t("a") : "No");'],
      ['template notify', 'showToast(`Round ${round}`);'],
      ['call argument separator', 'export const A = ({ labels }: { labels: string[] }) => <p>{labels.join(" and ")}</p>;'],
      ['DOM title assignment', 'el.title = "Tooltip";'],
    ];
    for (const [label, source] of cases) {
      const findings = scanSource(`${label}.tsx`, source);
      expect(findings.length, `scanner should flag: ${label}\n${source}`).toBeGreaterThan(0);
    }
  });

  it('accepts translated strings, dynamic data and symbol-only punctuation', () => {
    const good = `
      import { useLocale } from '../i18n';
      export function Screen({ ok, name, count, labels, title }: Props) {
        const { t, n } = useLocale();
        notify(t('err.code'));
        showToast(message.message);
        setFormError(t(count === 1 ? 'one' : 'other', { count }));
        const joined = labels.join(t('common.partSeparator'));
        return (
          <div className="screen" dir="auto" aria-hidden title={t('panel.title')}>
            <input placeholder={t('form.placeholder')} dir="auto" autoComplete="off" />
            <img alt={t('qr.alt', { code })} src={qr} />
            <h1 title={title}><bdi>{name}</bdi></h1>
            <p>{t('hello', { name, count })}</p>
            <p>{ok ? t('yes') : t('no')}</p>
            <p>{ok ? '✓ ' : '… '}{' '}{n(count)} / {n(count)}</p>
            <p>{ok && t('ready')}</p>
            <p>{joined}</p>
            <p>{String.fromCharCode(65 + count)}</p>
            <ul>{labels.map((value) => <li key={value}>{value}</li>)}</ul>
          </div>
        );
      }
    `;
    expect(scanSource('Good.tsx', good)).toEqual([]);
  });
});
