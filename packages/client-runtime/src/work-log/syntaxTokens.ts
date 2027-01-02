// Token helpers that need no shell parser, so a view can lay out tokens without loading one.

export interface SyntaxToken {
  readonly content: string;
  readonly offset: number;
  readonly color?: string;
  readonly fontStyle?: number;
}

/** Restore CRLF from source; the highlighter strips both line-ending forms. */
export function keyedLines<Token extends SyntaxToken>(
  code: string,
  lines: ReadonlyArray<ReadonlyArray<Token>>,
) {
  const endings = code.match(/\r?\n/gu) ?? [];
  let lineStart = 0;
  return lines.map((tokens, index) => {
    const text = tokens.map((token) => token.content).join("");
    const key = `${lineStart}:${text}`;
    const ending = endings[index] ?? "";
    lineStart += text.length + ending.length;
    return { key, tokens, ending };
  });
}

interface TokenWord {
  readonly key: string;
  readonly pieces: Array<{ key: string; text: string; token: SyntaxToken }>;
}

/** Groups a line's tokens into whitespace-separated words, each piece keeping its own token. */
export function wordsOf(tokens: ReadonlyArray<SyntaxToken>): Array<string | TokenWord> {
  const parts: Array<string | TokenWord> = [];
  let word: TokenWord | null = null;
  for (const token of tokens) {
    let offset = token.offset;
    for (const text of token.content.split(/(\s+)/u)) {
      if (text === "") continue;
      if (/^\s/u.test(text)) {
        parts.push(text);
        word = null;
      } else {
        if (!word) {
          word = { key: String(offset), pieces: [] };
          parts.push(word);
        }
        word.pieces.push({ key: String(offset), text, token });
      }
      offset += text.length;
    }
  }
  return parts;
}

/** starts[i]..ends[i] spans the original spelling of text[i], including escapes. */
export interface EmbeddedScript {
  readonly language: string;
  readonly text: string;
  readonly starts: ReadonlyArray<number>;
  readonly ends: ReadonlyArray<number>;
}

type TokenLines = ReadonlyArray<ReadonlyArray<SyntaxToken>>;

export function withEmbeddedScripts(
  code: string,
  lines: TokenLines,
  embedded: ReadonlyArray<EmbeddedScript>,
  tokenize: (text: string, language: string) => TokenLines,
): TokenLines {
  if (embedded.length === 0) return lines;
  const styles = Array.from<SyntaxToken | undefined>({ length: code.length });
  for (const token of lines.flat()) {
    styles.fill(token, token.offset, token.offset + token.content.length);
  }
  for (const script of embedded) {
    let scriptLines: TokenLines;
    try {
      scriptLines = tokenize(script.text, script.language);
    } catch {
      continue;
    }
    for (const token of scriptLines.flat()) {
      if (token.content === "") continue;
      const last = token.offset + token.content.length - 1;
      styles.fill(token, script.starts[token.offset], script.ends[last]);
    }
  }
  return restyledLines(code, styles);
}

function restyledLines(
  code: string,
  styles: ReadonlyArray<SyntaxToken | undefined>,
): SyntaxToken[][] {
  const lines: SyntaxToken[][] = [];
  let start = 0;
  for (const lineBreak of [...code.matchAll(/\r?\n/gu), undefined]) {
    const end = lineBreak?.index ?? code.length;
    const tokens: SyntaxToken[] = [];
    for (let index = start; index < end;) {
      const style = styles[index];
      let next = index + 1;
      while (
        next < end &&
        styles[next]?.color === style?.color &&
        styles[next]?.fontStyle === style?.fontStyle
      ) {
        next += 1;
      }
      tokens.push({
        content: code.slice(index, next),
        offset: index,
        ...(style?.color ? { color: style.color } : {}),
        ...(style?.fontStyle ? { fontStyle: style.fontStyle } : {}),
      });
      index = next;
    }
    lines.push(tokens);
    if (lineBreak) start = lineBreak.index + lineBreak[0].length;
  }
  return lines;
}
