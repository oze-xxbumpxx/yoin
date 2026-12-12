export type SetlistPasteItem = {
  title: string;
  note: string | null;
};

export type SetlistPasteResult = {
  items: SetlistPasteItem[];
  truncatedCount: number;
};

const itemLimit = 100;
const encoreNote = "アンコール";

function normalizeWidth(value: string) {
  return value.replace(/[０-９！-／：-＠［-｀｛-｝]/gu, (character) =>
    String.fromCharCode(character.charCodeAt(0) - 0xfee0)
  );
}

function withoutPrefix(line: string, normalized: string, pattern: RegExp) {
  const match = normalized.match(pattern);
  if (match === null) return null;
  return line.slice(match[0].length).trim();
}

function parseLine(rawLine: string): SetlistPasteItem | null {
  const line = rawLine.trim();
  if (line === "") return null;
  const normalized = normalizeWidth(line);

  if (/^MC$/u.test(normalized) || /^--\s*MC\s*--$/u.test(normalized)) {
    return { title: "MC", note: null };
  }

  const encore = withoutPrefix(line, normalized, /^(?:EN\d+\.?|EN\.|Encore\s+\d+\.?|アンコール)\s*/iu);
  if (encore !== null) {
    return encore === "" ? null : { title: encore, note: encoreNote };
  }

  const numbered = withoutPrefix(line, normalized, /^M-?\d+\.?\s*/u) ??
    withoutPrefix(line, normalized, /^\d+[.)]\s*/u);
  if (numbered !== null) {
    return numbered === "" ? null : { title: numbered, note: null };
  }

  return { title: line, note: null };
}

/**
 * 貼り付けた文を曲目へ分ける。結果は先頭100件までで、残りは`truncatedCount`に数だけ入れる。
 */
export function parseSetlistPaste(text: string): SetlistPasteResult {
  const items: SetlistPasteItem[] = [];
  let truncatedCount = 0;

  for (const rawLine of text.split(/\r\n|\n|\r/u)) {
    const item = parseLine(rawLine);
    if (item === null) continue;
    if (items.length < itemLimit) {
      items.push(item);
    } else {
      truncatedCount += 1;
    }
  }

  return { items, truncatedCount };
}
