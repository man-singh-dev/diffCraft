import 'server-only';

import type { ColorToken, DiffHunk, DiffLine } from '@diffcraft/shared';
import { createHighlighterCore, type HighlighterCore, type LanguageInput } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import { EncodedTokenMetadata, INITIAL, type StateStack } from 'shiki/textmate';

export const HIGHLIGHT_MAX_FILE_LINES = 5_000;
export const HIGHLIGHT_MAX_LINE_CHARS = 1_000;
/** Per line. Past it, the rest of the line is shown plain. */
export const HIGHLIGHT_TIME_LIMIT_MS = 2_000;

export const HIGHLIGHT_THEME = 'github-dark';

// The allow-list. Static import() paths let the bundler and file tracing see every grammar that may be needed.
const LANGUAGE_LOADERS = {
  c: () => import('shiki/langs/c.mjs'),
  cpp: () => import('shiki/langs/cpp.mjs'),
  csharp: () => import('shiki/langs/csharp.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  docker: () => import('shiki/langs/docker.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  graphql: () => import('shiki/langs/graphql.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  jsx: () => import('shiki/langs/jsx.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'),
  markdown: () => import('shiki/langs/markdown.mjs'),
  php: () => import('shiki/langs/php.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  ruby: () => import('shiki/langs/ruby.mjs'),
  rust: () => import('shiki/langs/rust.mjs'),
  scss: () => import('shiki/langs/scss.mjs'),
  shellscript: () => import('shiki/langs/shellscript.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  svelte: () => import('shiki/langs/svelte.mjs'),
  swift: () => import('shiki/langs/swift.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  vue: () => import('shiki/langs/vue.mjs'),
  xml: () => import('shiki/langs/xml.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
} satisfies Record<string, () => LanguageInput>;

export type HighlightLanguage = keyof typeof LANGUAGE_LOADERS;
export const HIGHLIGHT_LANGUAGES = Object.keys(LANGUAGE_LOADERS) as HighlightLanguage[];

const LANGUAGE_BY_EXTENSION: Record<string, HighlightLanguage> = {
  ts: 'typescript',
  mts: 'typescript',
  cts: 'typescript',
  tsx: 'tsx',
  js: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  jsx: 'jsx',
  json: 'json',
  md: 'markdown',
  markdown: 'markdown',
  css: 'css',
  scss: 'scss',
  html: 'html',
  htm: 'html',
  vue: 'vue',
  svelte: 'svelte',
  py: 'python',
  go: 'go',
  rs: 'rust',
  java: 'java',
  kt: 'kotlin',
  kts: 'kotlin',
  c: 'c',
  h: 'c',
  cpp: 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  hh: 'cpp',
  cs: 'csharp',
  php: 'php',
  rb: 'ruby',
  swift: 'swift',
  sql: 'sql',
  yaml: 'yaml',
  yml: 'yaml',
  toml: 'toml',
  sh: 'shellscript',
  bash: 'shellscript',
  zsh: 'shellscript',
  dockerfile: 'docker',
  xml: 'xml',
  svg: 'xml',
  graphql: 'graphql',
  gql: 'graphql',
};

export function languageForPath(path: string): HighlightLanguage | null {
  const name = (path.split('/').at(-1) ?? '').toLowerCase();
  if (name === 'dockerfile' || name.startsWith('dockerfile.')) return 'docker';
  const dot = name.lastIndexOf('.');
  if (dot <= 0) return null;
  return LANGUAGE_BY_EXTENSION[name.slice(dot + 1)] ?? null;
}

let highlighterPromise: Promise<HighlighterCore> | null = null;
const languagePromises = new Map<HighlightLanguage, Promise<void>>();

function getHighlighter(): Promise<HighlighterCore> {
  // The JavaScript engine avoids loading Oniguruma's WASM, so local and Vercel behave the same.
  highlighterPromise ??= createHighlighterCore({
    themes: [import('shiki/themes/github-dark.mjs')],
    langs: [],
    engine: createJavaScriptRegexEngine(),
  }).catch((error: unknown) => {
    highlighterPromise = null; // let the next request try again
    throw error;
  });
  return highlighterPromise;
}

async function loadLanguage(highlighter: HighlighterCore, language: HighlightLanguage) {
  let promise = languagePromises.get(language);
  if (!promise) {
    promise = highlighter.loadLanguage(LANGUAGE_LOADERS[language]()).catch((error: unknown) => {
      languagePromises.delete(language);
      throw error;
    });
    languagePromises.set(language, promise);
  }
  await promise;
}

export interface HunkTokens {
  old: Map<number, ColorToken[]>;
  new: Map<number, ColorToken[]>;
}

const plainTokens = (content: string): ColorToken[] =>
  content === '' ? [] : [{ text: content, color: null }];

const oldSide = (hunk: DiffHunk) => hunk.lines.filter((l) => l.type !== 'add');
const newSide = (hunk: DiffHunk) => hunk.lines.filter((l) => l.type !== 'del');

function plainSide(lines: DiffLine[], number: (line: DiffLine) => number | null) {
  const map = new Map<number, ColorToken[]>();
  for (const line of lines) {
    const n = number(line);
    if (n !== null) map.set(n, plainTokens(line.content));
  }
  return map;
}

function plainHunks(hunks: DiffHunk[]): HunkTokens[] {
  return hunks.map((hunk) => ({
    old: plainSide(oldSide(hunk), (l) => l.oldNumber),
    new: plainSide(newSide(hunk), (l) => l.newNumber),
  }));
}

// Grammars are regexes: a pathological line could otherwise hold the server's event loop indefinitely.
function tokenizeLines(
  highlighter: HighlighterCore,
  language: HighlightLanguage,
  lines: string[],
): ColorToken[][] {
  const grammar = highlighter.getLanguage(language);
  const { colorMap } = highlighter.setTheme(HIGHLIGHT_THEME);
  let state: StateStack = INITIAL;
  return lines.map((line) => {
    if (line === '') return [];
    const result = grammar.tokenizeLine2(line, state, HIGHLIGHT_TIME_LIMIT_MS);
    state = result.ruleStack;
    const count = result.tokens.length / 2;
    const tokens: ColorToken[] = [];
    for (let i = 0; i < count; i++) {
      const start = result.tokens[2 * i]!;
      const end = i + 1 < count ? result.tokens[2 * i + 2]! : line.length;
      if (start === end) continue;
      const unscanned = result.stoppedEarly && i === count - 1;
      const foreground = EncodedTokenMetadata.getForeground(result.tokens[2 * i + 1]!);
      tokens.push({
        text: line.slice(start, end),
        color: unscanned ? null : (colorMap[foreground] ?? null),
      });
    }
    return tokens;
  });
}

function highlightSide(
  highlighter: HighlighterCore,
  language: HighlightLanguage,
  lines: DiffLine[],
  number: (line: DiffLine) => number | null,
): Map<number, ColorToken[]> {
  const tooLong = (line: DiffLine) => line.content.length > HIGHLIGHT_MAX_LINE_CHARS;
  // A too-long line becomes an empty line, so the following lines keep their positions.
  const tokenLines = tokenizeLines(
    highlighter,
    language,
    lines.map((l) => (tooLong(l) ? '' : l.content)),
  );

  const map = new Map<number, ColorToken[]>();
  lines.forEach((line, i) => {
    const n = number(line);
    if (n === null) return;
    const tokens = tokenLines[i] ?? [];
    const matches = tokens.map((t) => t.text).join('') === line.content;
    map.set(n, !tooLong(line) && matches ? tokens : plainTokens(line.content));
  });
  return map;
}

// Old and new text are highlighted as separate blocks, so multi-line constructs read as they do on that side.
export async function highlightHunks(path: string, hunks: DiffHunk[]): Promise<HunkTokens[]> {
  const language = languageForPath(path);
  const totalLines = hunks.reduce((sum, h) => sum + h.lines.length, 0);
  if (language === null || totalLines === 0 || totalLines > HIGHLIGHT_MAX_FILE_LINES) {
    return plainHunks(hunks);
  }

  try {
    const highlighter = await getHighlighter();
    await loadLanguage(highlighter, language);
    return hunks.map((hunk) => ({
      old: highlightSide(highlighter, language, oldSide(hunk), (l) => l.oldNumber),
      new: highlightSide(highlighter, language, newSide(hunk), (l) => l.newNumber),
    }));
  } catch (error) {
    console.error(`[highlight] failed for ${path} (${language}); showing it plain`, error);
    return plainHunks(hunks);
  }
}

export function lineTokens(
  tokens: HunkTokens | undefined,
  side: 'old' | 'new',
  number: number | null,
  content: string,
): ColorToken[] {
  const found = number === null ? undefined : tokens?.[side].get(number);
  return found ?? plainTokens(content);
}
