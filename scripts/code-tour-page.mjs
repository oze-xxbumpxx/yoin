// コードツアーのMarkdownと、PRの変更ファイルの一覧から、PRのArtifactsタブに載せるHTMLを作る。
// ページはスクリプトを使わず、HTMLとCSSだけで描く。Artifactsタブの中で動かない心配をしないため。

import { createHash } from "node:crypto";

/**
 * 変更の種類。並びは、人が先に見るべき順。
 * risk=true の種類は、AGENTS.mdの「人が見るファイル」に当たる。
 * @type {{ id: string, label: string, color: string, soft: string, risk: boolean, test: (path: string) => boolean }[]}
 */
export const KINDS = [
  {
    id: "auth",
    label: "認証と権限",
    color: "#d1344b",
    soft: "#fde8ec",
    risk: true,
    test: (p) =>
      /(^|\/)auth[^/]*\.ts$/.test(p) ||
      /(^|\/)(session|passkey|membership|invitation)[^/]*$/i.test(p) ||
      /^routes\/api\/_group\.ts$/.test(p) ||
      /^src\/contexts\/group\//.test(p),
  },
  {
    id: "db",
    label: "DBの構造",
    color: "#7a3fd1",
    soft: "#efe7fb",
    risk: true,
    test: (p) =>
      /^db\/migrations\//.test(p) ||
      /\.sql$/.test(p) ||
      /\/infrastructure\/[^/]*schema[^/]*\.ts$/.test(p),
  },
  {
    id: "delete",
    label: "データを消す処理",
    color: "#c2410c",
    soft: "#fdebdd",
    risk: true,
    test: (p) =>
      !/^(tests|apps\/web\/tests)\//.test(p) &&
      /(disband|withdraw|remove-member|purge|cleanup|deletion)/i.test(p),
  },
  {
    id: "secret",
    label: "秘密の値と配置",
    color: "#b45309",
    soft: "#fdf2d8",
    risk: true,
    test: (p) =>
      /^(env|void\.config)\.ts$/.test(p) ||
      /wrangler/.test(p) ||
      /^\.github\/workflows\//.test(p) ||
      /(secret|vapid)/i.test(p),
  },
  {
    id: "api",
    label: "外に開いたAPI",
    color: "#e2681a",
    soft: "#fdeee2",
    risk: true,
    test: (p) => /^routes\//.test(p),
  },
  {
    id: "remind",
    label: "リマインドの送信",
    color: "#0f7d8c",
    soft: "#dff4f6",
    risk: true,
    test: (p) =>
      !/^(tests|apps\/web\/tests)\//.test(p) &&
      (/^crons\//.test(p) || /(remind|notification\/)/i.test(p)),
  },
  {
    id: "harness",
    label: "検査とハーネス",
    color: "#4b5563",
    soft: "#eceef1",
    risk: true,
    test: (p) =>
      /^(\.claude|\.agents)\//.test(p) ||
      /^(AGENTS|REVIEW|CLAUDE)\.md$/.test(p) ||
      /^docs\/tests\//.test(p),
  },
  {
    id: "test",
    label: "試験",
    color: "#15803d",
    soft: "#e3f5e8",
    risk: false,
    test: (p) =>
      /^(tests|apps\/web\/tests)\//.test(p) ||
      /\.(test|spec)\.[cm]?[jt]sx?$/.test(p),
  },
  {
    id: "screen",
    label: "画面",
    color: "#2563eb",
    soft: "#e3ecfd",
    risk: false,
    test: (p) => /^apps\/web\//.test(p) || /^pages\//.test(p),
  },
  {
    id: "docs",
    label: "文書",
    color: "#6b7280",
    soft: "#f1f2f4",
    risk: false,
    test: (p) => /\.md$/.test(p) || /^docs\//.test(p) || /^logs\//.test(p),
  },
  {
    id: "app",
    label: "アプリの処理",
    color: "#0e7490",
    soft: "#e0f2f6",
    risk: false,
    test: () => true,
  },
];

/**
 * @param {string} path
 * @returns {(typeof KINDS)[number]}
 */
export function classifyFile(path) {
  return KINDS.find((kind) => kind.test(path)) ?? KINDS[KINDS.length - 1];
}

/**
 * コードの囲みの開き閉じを追う。閉じるのは、開きと同じ記号が同じ数以上並び、後ろが空白だけの行。
 * 返す関数に行を順に渡すと、その行がコードの一部（開き、中、閉じ）かを返す。
 * @returns {(line: string) => boolean}
 */
export function fenceTracker() {
  /** @type {{ marker: string, length: number } | null} */
  let open = null;
  return (line) => {
    const match = line.match(/^\s*(`{3,}|~{3,})(.*)$/);
    if (open === null) {
      if (!match) return false;
      if (match[1][0] === "`" && match[2].includes("`")) return false;
      open = { marker: match[1][0], length: match[1].length };
      return true;
    }
    if (
      match &&
      match[1][0] === open.marker &&
      match[1].length >= open.length &&
      match[2].trim() === ""
    ) {
      open = null;
    }
    return true;
  };
}

/**
 * ツアーのMarkdownを、見出し2ごとの節に分ける。コードの中の見出しは節にしない。
 * @param {string} markdown
 * @returns {{ title: string, lines: string[] }[]}
 */
export function splitSections(markdown) {
  /** @type {{ title: string, lines: string[] }[]} */
  const sections = [];
  let current = null;
  const inCode = fenceTracker();
  for (const raw of markdown.replace(/\r\n/g, "\n").split("\n")) {
    const code = inCode(raw);
    const heading = !code && raw.match(/^##\s+(.+?)\s*#*\s*$/);
    if (heading) {
      current = { title: heading[1], lines: [] };
      sections.push(current);
      continue;
    }
    if (!code && /^#\s/.test(raw)) continue;
    if (current) current.lines.push(raw);
  }
  return sections;
}

/**
 * 節の中の箇条書き（-、*、+、番号つき）を取り出す。項目の下に字下げして書いた行（続きの文、表、コード）は、その項目の中身にする。
 * 箇条書きの外の行は、rest にそのまま残す。
 * @param {string[]} lines
 * @returns {{ items: string[], extras: string[][], rest: string[], prose: string[] }}
 */
export function listItems(lines) {
  /** @type {string[]} */
  const items = [];
  /** @type {string[][]} */
  const extras = [];
  /** @type {string[]} */
  const rest = [];
  let inItem = false;
  const inCode = fenceTracker();
  // 項目の中身の字下げ。最初の中身の行で決め、どの行からもその数だけ除く。
  let indent = 0;
  for (const line of lines) {
    const code = inCode(line);
    const bullet = !code && line.match(/^\s{0,1}(?:[-*+]|\d+[.)])\s+(.*)$/);
    if (bullet) {
      items.push(bullet[1]);
      extras.push([]);
      inItem = true;
      indent = 0;
      continue;
    }
    if (inItem && (line.trim() === "" || /^\s{2,}\S/.test(line) || code)) {
      const extra = extras[extras.length - 1];
      if (indent === 0 && line.trim() !== "") {
        indent = (line.match(/^\s*/) ?? [""])[0].length;
      }
      const lead = (line.match(/^\s*/) ?? [""])[0].length;
      const dedented = line.slice(Math.min(lead, indent));
      if (
        !code &&
        extra.length === 0 &&
        line.trim() !== "" &&
        !/^\|/.test(dedented)
      ) {
        items[items.length - 1] += ` ${line.trim()}`;
        continue;
      }
      extra.push(dedented);
      continue;
    }
    inItem = false;
    rest.push(line);
  }
  const prose = rest.map((line) => line.trim()).filter((line) => line !== "");
  return { items, extras, rest, prose };
}

/**
 * 段落、箇条書き、表、コードを描く。```diff は足した行と消した行に色を付ける。
 * mermaidの図はスクリプトなしでは描けないので、文字のまま見せる。
 * @param {string[]} lines
 * @returns {string}
 */
export function renderBlocks(lines) {
  /** @type {string[]} */
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    // 開きの判定はfenceTrackerとそろえる。後ろにバッククォートがある行は文のまま。
    const fence = line.match(/^\s*(`{3,}(?![^`]*`)|~{3,})\s*([\w-]*)/);
    if (fence) {
      const lang = fence[2];
      const marker = fence[1][0];
      const length = fence[1].length;
      const body = [];
      i += 1;
      while (i < lines.length) {
        const close = lines[i].match(/^\s*(`{3,}|~{3,})\s*$/);
        if (close && close[1][0] === marker && close[1].length >= length) break;
        body.push(lines[i]);
        i += 1;
      }
      i += 1;
      if (lang === "diff") {
        out.push(
          `<pre class="diff">${body
            .map((row) => {
              const cls = /^\+/.test(row)
                ? "d-add"
                : /^-/.test(row)
                  ? "d-del"
                  : /^@@/.test(row)
                    ? "d-hunk"
                    : "d-ctx";
              return `<span class="${cls}">${escapeHtml(row) || " "}</span>`;
            })
            .join("")}</pre>`,
        );
      } else {
        const label = lang
          ? `<span class="lang">${escapeHtml(lang)}</span>`
          : "";
        out.push(
          `<pre class="code">${label}${escapeHtml(body.join("\n"))}</pre>`,
        );
      }
      continue;
    }
    if (/^\s*\|/.test(line)) {
      const rows = [];
      while (i < lines.length && /^\s*\|/.test(lines[i])) {
        rows.push(lines[i]);
        i += 1;
      }
      out.push(renderTable(rows));
      continue;
    }
    if (/^\s*[-*+]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
        i += 1;
      }
      out.push(
        `<ul>${items.map((item) => `<li>${inline(item)}</li>`).join("")}</ul>`,
      );
      continue;
    }
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ""));
        i += 1;
      }
      out.push(
        `<ol>${items.map((item) => `<li>${inline(item)}</li>`).join("")}</ol>`,
      );
      continue;
    }
    const heading = line.match(/^\s*#+\s*(.*)$/);
    if (heading) {
      out.push(`<h3>${inline(heading[1])}</h3>`);
      i += 1;
      continue;
    }
    if (line.trim() === "") {
      i += 1;
      continue;
    }
    // 段落の最初の行は必ず取り込む。どの形にも当たらない行で止まらないため。
    const para = [line.trim()];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() !== "" &&
      !/^\s*(```|~~~|\||[-*+]\s|\d+[.)]\s|#)/.test(lines[i])
    ) {
      para.push(lines[i].trim());
      i += 1;
    }
    out.push(`<p>${inline(para.join(" "))}</p>`);
  }
  return out.join("\n");
}

/**
 * @param {string[]} rows
 * @returns {string}
 */
function renderTable(rows) {
  const cells = (/** @type {string} */ row) =>
    row
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());
  const isRule = (/** @type {string} */ row) => /^\s*\|?\s*:?-{2,}/.test(row);
  const header = cells(rows[0]);
  const body = rows.slice(isRule(rows[1] ?? "") ? 2 : 1).map(cells);
  return `<div class="table"><table><thead><tr>${header
    .map((cell) => `<th>${inline(cell)}</th>`)
    .join("")}</tr></thead><tbody>${body
    .map(
      (row) =>
        `<tr>${row.map((cell) => `<td>${inline(cell)}</td>`).join("")}</tr>`,
    )
    .join("")}</tbody></table></div>`;
}

/**
 * 「どこを見るか」の1項目を、パス・行・理由に分ける。
 * @param {string} item
 * @returns {{ path: string | null, start: number | null, end: number | null, reason: string }}
 */
export function parseSpot(item) {
  const match = item.match(/^`([^`]+)`\s*[:：]\s*(.*)$/);
  if (!match) return { path: null, start: null, end: null, reason: item };
  const target = match[1];
  const lines = target.match(/^(.+?):(\d+)(?:-(\d+))?$/);
  if (lines) {
    return {
      path: lines[1],
      start: Number(lines[2]),
      end: lines[3] ? Number(lines[3]) : null,
      reason: match[2],
    };
  }
  return { path: target, start: null, end: null, reason: match[2] };
}

/**
 * 「確かめたこと」の1項目から、結果の種類を読む。
 * @param {string} item
 * @returns {"fail" | "unknown" | "pass"}
 */
export function checkResult(item) {
  // 先頭のコマンドだけを除く。結果の`unknown`や`FAIL`は読む。
  const text = item.replace(/^\s*`[^`]*`/, "").replaceAll("`", "");
  const rest = text.replace(/\b0 failed\b|失敗なし|失敗は無い?/gi, "");
  if (/(FAIL|失敗|落ち|failed|エラー)/i.test(rest)) return "fail";
  if (
    /(unknown|未実行|実行していない|動かしていない|対象外|未確認)/i.test(text)
  ) {
    return "unknown";
  }
  if (text.replace(/[\s:：。、]/g, "") === "") return "unknown";
  return "pass";
}

/**
 * @param {string} text
 * @returns {string}
 */
export function escapeHtml(text) {
  return String(text)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")
    .replace(/\[/g, "&#91;")
    .replace(/\]/g, "&#93;")
    .replace(/!/g, "&#33;");
}

/**
 * インラインコードと太字だけを描く。ほかの記法は文字のまま出す。
 * @param {string} text
 * @returns {string}
 */
export function inline(text) {
  const parts = String(text).split(/(`[^`]+`)/);
  return parts
    .map((part) => {
      if (/^`[^`]+`$/.test(part)) {
        return `<code>${escapeHtml(part.slice(1, -1))}</code>`;
      }
      return escapeHtml(part).replace(
        /\*\*([^*]+)\*\*/g,
        "<strong>$1</strong>",
      );
    })
    .join("");
}

/**
 * GitHubの「Files changed」で、そのファイルへ飛ぶリンク。
 * @param {string} repo
 * @param {number | string} number
 * @param {string} path
 * @param {number | null} [line]
 * @returns {string}
 */
export function diffUrl(repo, number, path, line = null) {
  const hash = createHash("sha256").update(path).digest("hex");
  const suffix = line ? `R${line}` : "";
  return `https://github.com/${repo}/pull/${number}/files#diff-${hash}${suffix}`;
}

/**
 * GitHubの差分（patch）を行に分ける。
 * @param {string | null | undefined} patch
 * `at`は新しい版での位置。消した行は、そのすぐあとに残る行の番号にする。
 * @returns {{ type: "add" | "del" | "ctx" | "hunk", oldNo: number | null, newNo: number | null, at: number, text: string }[]}
 */
export function parsePatch(patch) {
  if (!patch) return [];
  /** @type {{ type: "add" | "del" | "ctx" | "hunk", oldNo: number | null, newNo: number | null, at: number, text: string }[]} */
  const rows = [];
  let oldNo = 0;
  let newNo = 0;
  for (const line of patch.split("\n")) {
    const hunk = line.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@(.*)$/);
    if (hunk) {
      oldNo = Number(hunk[1]);
      newNo = Number(hunk[2]);
      rows.push({
        type: "hunk",
        oldNo: null,
        newNo: null,
        at: newNo,
        text: hunk[3].trim(),
      });
      continue;
    }
    if (line.startsWith("\\")) continue;
    if (line.startsWith("+")) {
      rows.push({
        type: "add",
        oldNo: null,
        newNo,
        at: newNo,
        text: line.slice(1),
      });
      newNo += 1;
    } else if (line.startsWith("-")) {
      rows.push({
        type: "del",
        oldNo,
        newNo: null,
        at: newNo,
        text: line.slice(1),
      });
      oldNo += 1;
    } else {
      rows.push({ type: "ctx", oldNo, newNo, at: newNo, text: line.slice(1) });
      oldNo += 1;
      newNo += 1;
    }
  }
  return rows;
}

/**
 * 差分から、見る行の範囲（前後2行を足す）を抜き出す。範囲が無ければ、差分の先頭から抜く。
 * @param {ReturnType<typeof parsePatch>} rows
 * @param {number | null} start
 * @param {number | null} end
 * @param {number} [limit]
 * @returns {{ rows: ReturnType<typeof parsePatch>, truncated: boolean }}
 */
export function excerptPatch(rows, start, end, limit = 40) {
  if (rows.length === 0) return { rows: [], truncated: false };
  /** @type {ReturnType<typeof parsePatch>} */
  let picked;
  if (start !== null) {
    const last = end ?? start;
    const from = start - 2;
    const to = last + 2;
    picked = rows.filter(
      (row) => row.type !== "hunk" && row.at >= from && row.at <= to,
    );
  } else {
    picked = rows;
  }
  const truncated = picked.length > limit;
  return { rows: picked.slice(0, limit), truncated };
}

/**
 * 抜き出した差分を、行番号つきの表にする。
 * @param {ReturnType<typeof parsePatch>} rows
 * @returns {string}
 */
function renderExcerpt(rows) {
  return `<table class="dtable"><tbody>${rows
    .map((row) => {
      if (row.type === "hunk") {
        return `<tr class="d-hunk"><td class="ln"></td><td class="ln"></td><td class="code">${escapeHtml(row.text) || "…"}</td></tr>`;
      }
      const sign = row.type === "add" ? "+" : row.type === "del" ? "−" : " ";
      return `<tr class="d-${row.type}"><td class="ln">${row.oldNo ?? ""}</td><td class="ln">${row.newNo ?? ""}</td><td class="code"><span class="sign">${sign}</span>${escapeHtml(row.text) || " "}</td></tr>`;
    })
    .join("")}</tbody></table>`;
}

/**
 * @typedef {{ name: string, status?: string, conclusion?: string | null }} CheckRun
 */

/**
 * CIの結果を、通った・落ちた・待ちに分ける。
 * @param {CheckRun} run
 * @returns {"pass" | "fail" | "wait" | "skip"}
 */
export function checkRunState(run) {
  if (run.status && run.status !== "completed") return "wait";
  if (run.conclusion === "success") return "pass";
  if (run.conclusion === "skipped" || run.conclusion === "neutral")
    return "skip";
  return "fail";
}

/** 読む量の目安。1分に読める行数。 */
export const LINES_PER_MINUTE = 15;

/**
 * @typedef {{ filename: string, status?: string, additions?: number, deletions?: number, patch?: string | null }} PrFile
 * @typedef {{ number: number | string, title?: string, headSha: string, url?: string }} PrInfo
 */

/**
 * @param {{ markdown: string, repo: string, pr: PrInfo, files: PrFile[], checkRuns?: CheckRun[] | null }} input
 * @returns {string}
 */
export function renderCodeTourPage({
  markdown,
  repo,
  pr,
  files,
  checkRuns = null,
}) {
  const sections = splitSections(markdown);
  const find = (/** @type {RegExp} */ re) =>
    sections.find((section) => re.test(section.title)) ?? null;
  const what = find(/何が変わる/);
  const where = find(/どこを見る/);
  const checked = find(/確かめた/);
  const decide = find(/決めて/);
  const known = new Set([what, where, checked, decide]);
  const others = sections.filter((section) => !known.has(section));

  const spots = where
    ? listItems(where.lines)
    : { items: [], extras: [], rest: [], prose: [] };
  const parsedSpots = spots.items.map((item, index) => ({
    ...parseSpot(item),
    extra: spots.extras[index] ?? [],
  }));
  const spotPaths = new Set(
    parsedSpots.map((spot) => spot.path).filter((path) => path !== null),
  );

  const fileRows = files.map((file) => ({
    ...file,
    additions: file.additions ?? 0,
    deletions: file.deletions ?? 0,
    kind: classifyFile(file.filename),
  }));
  const totalAdd = fileRows.reduce((sum, file) => sum + file.additions, 0);
  const totalDel = fileRows.reduce((sum, file) => sum + file.deletions, 0);
  const kindOrder = new Map(KINDS.map((kind, index) => [kind.id, index]));
  fileRows.sort(
    (a, b) =>
      (kindOrder.get(a.kind.id) ?? 0) - (kindOrder.get(b.kind.id) ?? 0) ||
      b.additions + b.deletions - (a.additions + a.deletions),
  );

  const touchedKinds = KINDS.filter((kind) =>
    fileRows.some((file) => file.kind.id === kind.id),
  );
  // 公開APIも、変更の行数にかかわらず載っていなければ警告する（AGENTS.mdの「人が見るファイル」）。
  const missingAll = fileRows.filter(
    (file) => file.kind.risk && !spotPaths.has(file.filename),
  );

  const checks = checked
    ? listItems(checked.lines)
    : { items: [], extras: [], rest: [], prose: [] };
  const checkRows = checks.items.map((item, index) => ({
    item,
    extra: checks.extras[index] ?? [],
    result: checkResult(item),
  }));
  const counts = {
    pass: checkRows.filter((row) => row.result === "pass").length,
    fail: checkRows.filter((row) => row.result === "fail").length,
    unknown: checkRows.filter((row) => row.result === "unknown").length,
  };

  const maxSize = Math.max(
    1,
    ...fileRows.map((f) => f.additions + f.deletions),
  );
  const prUrl = pr.url ?? `https://github.com/${repo}/pull/${pr.number}`;
  const shortSha = pr.headSha.slice(0, 7);

  const spotCards = parsedSpots
    .map((spot, index) => {
      const kind = spot.path
        ? classifyFile(spot.path)
        : KINDS[KINDS.length - 1];
      const file = spot.path
        ? fileRows.find((row) => row.filename === spot.path)
        : null;
      const range = spot.start
        ? `${spot.start}${spot.end ? `〜${spot.end}` : ""}行`
        : "ファイル全体";
      const link = spot.path
        ? `<a href="${escapeHtml(diffUrl(repo, pr.number, spot.path, spot.start))}" class="path">${escapeHtml(spot.path)}</a>`
        : "";
      // 書き手が差分を抜き出していなければ、GitHubの差分から見る行を自動で抜く。
      const hasCode = spot.extra.some((line) => /^\s*(```|~~~)/.test(line));
      const excerpt =
        file && !hasCode
          ? excerptPatch(parsePatch(file.patch), spot.start, spot.end)
          : { rows: [], truncated: false };
      const excerptHtml = excerpt.rows.length
        ? `<details class="excerpt"${spot.start !== null ? " open" : ""}><summary>差分を見る（${excerpt.rows.length}行${excerpt.truncated ? "。続きは差分で" : ""}）</summary>${renderExcerpt(excerpt.rows)}${excerpt.truncated ? `<a href="${escapeHtml(diffUrl(repo, pr.number, spot.path ?? "", spot.start))}" class="more">続きを差分で開く</a>` : ""}</details>`
        : "";
      const size = file
        ? `<span class="size"><span class="add">+${file.additions}</span> <span class="del">−${file.deletions}</span></span>`
        : spot.path
          ? `<span class="size muted">差分の外</span>`
          : "";
      return `<li class="spot" style="--c:${kind.color};--s:${kind.soft}">
  <div class="num">${index + 1}</div>
  <div class="spot-body">
    <div class="spot-head"><span class="chip" style="background:${kind.soft};color:${kind.color}">${escapeHtml(kind.label)}</span>${link}<span class="range">${escapeHtml(range)}</span>${size}</div>
    <p>${inline(spot.reason)}</p>
    ${renderBlocks(spot.extra)}
    ${excerptHtml}
  </div>
</li>`;
    })
    .join("\n");

  const route = parsedSpots.length
    ? `<div class="route">${parsedSpots
        .map((spot, index) => {
          const kind = spot.path
            ? classifyFile(spot.path)
            : KINDS[KINDS.length - 1];
          const name = spot.path ? spot.path.split("/").pop() : "（パスなし）";
          return `<div class="stop" style="--c:${kind.color};--s:${kind.soft}"><span class="dot">${index + 1}</span><span class="stop-name">${escapeHtml(name)}</span><span class="stop-kind">${escapeHtml(kind.label)}</span></div>`;
        })
        .join('<div class="arrow" aria-hidden="true"></div>')}</div>`
    : "";

  // じっくり読むのは、注意が要る種類のファイルと「どこを見るか」に載ったファイル。
  // 試験は「どこを見るか」に載っていても、足しただけなら抜き出しで足りるので数えない。
  // 試験の行を消した・ファイルを消した変更は、assertを弱めたかを人が見るので、じっくり読む側に置く。
  const isDeep = (/** @type {(typeof fileRows)[number]} */ file) => {
    if (file.kind.risk) return true;
    if (file.kind.id === "test") {
      return file.deletions > 0 || file.status === "removed";
    }
    return spotPaths.has(file.filename);
  };
  const deepFiles = fileRows.filter(isDeep);
  const lightFiles = fileRows.filter((file) => !isDeep(file));
  const linesOf = (/** @type {typeof fileRows} */ list) =>
    list.reduce((sum, f) => sum + f.additions + f.deletions, 0);
  const deepLines = linesOf(deepFiles);
  const lightLines = linesOf(lightFiles);
  const deepMinutes = Math.max(1, Math.ceil(deepLines / LINES_PER_MINUTE));

  const fileRow = (/** @type {(typeof fileRows)[number]} */ file) => {
    const order = parsedSpots.findIndex((spot) => spot.path === file.filename);
    const addWidth = (file.additions / maxSize) * 100;
    const delWidth = (file.deletions / maxSize) * 100;
    const badge =
      order >= 0
        ? `<span class="badge" style="background:${file.kind.color}">${order + 1}</span>`
        : file.kind.risk && missingAll.includes(file)
          ? `<span class="badge warn" title="どこを見るかに無い">!</span>`
          : `<span class="badge empty"></span>`;
    const status =
      file.status === "added"
        ? '<span class="st">新規</span>'
        : file.status === "removed"
          ? '<span class="st del-st">削除</span>'
          : file.status === "renamed"
            ? '<span class="st">名前変更</span>'
            : "";
    return `<a href="${escapeHtml(diffUrl(repo, pr.number, file.filename))}" class="frow" style="--c:${file.kind.color};--s:${file.kind.soft}">
  ${badge}
  <span class="fname"><span class="kind-dot"></span>${escapeHtml(file.filename)}${status}</span>
  <span class="bar"><span class="b-add" style="width:${addWidth.toFixed(1)}%"></span><span class="b-del" style="width:${delWidth.toFixed(1)}%"></span></span>
  <span class="nums"><span class="add">+${file.additions}</span> <span class="del">−${file.deletions}</span></span>
</a>`;
  };
  const mapRows = `<div class="group"><div class="group-head deep">じっくり読む ${deepFiles.length}ファイル・${deepLines}行</div>${deepFiles.map(fileRow).join("\n") || '<p class="muted">なし</p>'}</div>
${
  lightFiles.length
    ? `<details class="group light"><summary class="group-head">要約で足りる ${lightFiles.length}ファイル・${lightLines}行（押すと開く）</summary>${lightFiles.map(fileRow).join("\n")}</details>`
    : ""
}`;

  const runs = checkRuns ?? [];
  const runStates = runs.map((run) => ({ run, state: checkRunState(run) }));
  const runCount = {
    pass: runStates.filter((r) => r.state === "pass").length,
    fail: runStates.filter((r) => r.state === "fail").length,
    wait: runStates.filter((r) => r.state === "wait").length,
  };
  const ciStat =
    checkRuns === null
      ? `<div class="stat"><div class="label">CI</div><div class="value muted"><small>読めなかった</small></div></div>`
      : `<div class="stat"><div class="label">CI（載せた時点）</div><div class="value">${runCount.pass}<small>通った</small>${runCount.fail ? ` <span class="del">${runCount.fail}</span><small>落ちた</small>` : ""}${runCount.wait ? ` ${runCount.wait}<small>待ち</small>` : ""}</div><div class="runs">${runStates
          .filter((r) => r.state !== "skip")
          .map(
            (r) =>
              `<span class="run ${r.state}">${escapeHtml(r.run.name)}</span>`,
          )
          .join("")}</div></div>`;

  const decideItems = decide ? listItems(decide.lines) : null;
  const decideHtml =
    decide && decideItems
      ? `<section class="card decide"><h2><span class="step q">?</span>決めてほしいこと<span class="hint">人の判断が要るところ。ここだけは差分より先に読む</span></h2>${
          decideItems.items.length
            ? `<ol class="decisions">${decideItems.items
                .map(
                  (item, index) =>
                    `<li><span class="qn">${index + 1}</span><div>${inline(item)}${renderBlocks(decideItems.extras[index] ?? [])}</div></li>`,
                )
                .join("")}</ol>`
            : ""
        }${renderBlocks(decideItems.rest)}</section>`
      : "";

  const kindSummary = touchedKinds
    .map((kind) => {
      const inKind = fileRows.filter((file) => file.kind.id === kind.id);
      const lines = inKind.reduce(
        (sum, f) => sum + f.additions + f.deletions,
        0,
      );
      return `<div class="kind${kind.risk ? " risk" : ""}" style="--c:${kind.color};--s:${kind.soft}">
  <span class="kind-label">${escapeHtml(kind.label)}</span>
  <span class="kind-num">${inKind.length}<small>ファイル</small></span>
  <span class="kind-lines">${lines}行</span>
</div>`;
    })
    .join("\n");

  const stack = touchedKinds
    .map((kind) => {
      const lines = fileRows
        .filter((file) => file.kind.id === kind.id)
        .reduce((sum, f) => sum + f.additions + f.deletions, 0);
      const width = (lines / Math.max(1, totalAdd + totalDel)) * 100;
      return `<span style="width:${width.toFixed(2)}%;background:${kind.color}" title="${escapeHtml(kind.label)} ${lines}行"></span>`;
    })
    .join("");

  const alert = missingAll.length
    ? `<div class="alert warn"><strong>「どこを見るか」に無い、注意が要るファイルが${missingAll.length}件ある。</strong>
<ul>${missingAll
        .map(
          (file) =>
            `<li><span class="chip" style="background:${file.kind.soft};color:${file.kind.color}">${escapeHtml(file.kind.label)}</span><a href="${escapeHtml(diffUrl(repo, pr.number, file.filename))}" class="plain">${escapeHtml(file.filename)}</a></li>`,
        )
        .join("")}</ul></div>`
    : `<div class="alert ok">注意が要る種類のファイルは、すべて「どこを見るか」に入っている。</div>`;

  const whatText = what
    ? renderBlocks(what.lines)
    : '<p class="muted">（この節が無い）</p>';

  const checkList = checkRows.length
    ? checkRows
        .map((row) => {
          const label = { pass: "通った", fail: "失敗", unknown: "未確認" }[
            row.result
          ];
          return `<li class="check ${row.result}"><span class="res">${label}</span><div class="check-body">${inline(row.item)}${renderBlocks(row.extra)}</div></li>`;
        })
        .join("\n")
    : '<li class="muted">（記録が無い）</li>';
  const checkRest = checked ? renderBlocks(checks.rest) : "";

  const otherHtml = others
    .map(
      (section) =>
        `<section class="card"><h2>${inline(section.title)}</h2>${renderBlocks(section.lines)}</section>`,
    )
    .join("\n");

  const meter = checkRows.length
    ? `<div class="meter">${["pass", "fail", "unknown"]
        .map((key) => {
          const n = counts[/** @type {"pass"|"fail"|"unknown"} */ (key)];
          return n ? `<span class="m-${key}" style="flex:${n}"></span>` : "";
        })
        .join("")}</div>`
    : "";

  return `<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>コードツアー #${escapeHtml(String(pr.number))}</title>
<style>
:root{--ink:#1d1b26;--sub:#5c5a6b;--line:#e6e3ee;--bg:#f7f6fb;--card:#fff;--add:#1a7f37;--del:#cf222e;--accent:#ff7a59}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.7 -apple-system,BlinkMacSystemFont,"Hiragino Sans","Noto Sans JP",sans-serif}
a{color:inherit}
code{font:13px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace;background:#f0eef6;padding:1px 5px;border-radius:5px}
.wrap{max-width:980px;margin:0 auto;padding:0 18px 48px}
.hero{background:linear-gradient(120deg,#ffb347 0%,#ff7a59 38%,#e0457b 72%,#7b3fbf 100%);color:#fff;padding:28px 0 72px}
.hero .eyebrow{font-size:12px;letter-spacing:.12em;opacity:.9}
.hero h1{margin:6px 0 10px;font-size:24px;line-height:1.4}
.hero .meta{display:flex;flex-wrap:wrap;gap:8px;font-size:13px}
.hero .meta span,.hero .meta a{background:rgba(255,255,255,.18);padding:3px 10px;border-radius:999px;text-decoration:none}
.summary{margin-top:-52px;display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px}
.loadbar{display:flex;height:8px;border-radius:99px;overflow:hidden;margin-top:8px}
.loadbar span:first-child{background:#e0457b}.loadbar span:last-child{background:#d9d5e6}
.runs{display:flex;flex-wrap:wrap;gap:4px;margin-top:8px}
.run{font-size:10.5px;padding:1px 7px;border-radius:999px;background:#e3f5e8;color:#14532d}
.run.fail{background:#ffe4e6;color:#9f1239}.run.wait{background:#fef3c7;color:#92400e}
.decide{border:2px solid #7b3fbf;background:linear-gradient(135deg,#f6f0ff,#fff 60%)}
h2 .step.q{background:#7b3fbf}
ol.decisions{list-style:none;margin:0;padding:0;display:grid;gap:8px}
ol.decisions li{display:flex;gap:10px;align-items:flex-start;background:#fff;border:1px solid #e2d5f5;border-radius:12px;padding:10px 12px}
.qn{flex:none;display:grid;place-items:center;width:24px;height:24px;border-radius:50%;background:#7b3fbf;color:#fff;font-size:12px;font-weight:700}
details.excerpt{margin-top:10px;border:1px solid var(--line);border-radius:10px;background:#fff;overflow:hidden}
details.excerpt summary{cursor:pointer;font-size:12.5px;font-weight:700;padding:7px 12px;background:#f6f4fb;color:#4b3f72}
.dtable{border-collapse:collapse;width:100%;font:12.5px/1.5 ui-monospace,SFMono-Regular,Menlo,monospace}
.dtable td{border:0;padding:0 8px;vertical-align:top}
.dtable td.ln{width:1%;white-space:nowrap;text-align:right;color:#9a96ab;user-select:none;background:rgba(0,0,0,.02)}
.dtable td.code{white-space:pre-wrap;word-break:break-all}
.dtable .sign{display:inline-block;width:1.2em;color:#9a96ab}
.dtable tr.d-add td{background:#e6ffec}.dtable tr.d-add td.ln{background:#ccffd8}
.dtable tr.d-del td{background:#ffebe9}.dtable tr.d-del td.ln{background:#ffd7d5}
.dtable tr.d-hunk td{background:#eef2ff;color:#4c51bf}
a.more{display:block;font-size:12px;padding:6px 12px;color:#1f4fd1}
.group{margin-top:6px}
.group-head{font-size:13px;font-weight:700;padding:6px 8px;border-radius:8px}
.group-head.deep{background:#fde8ec;color:#9f1239}
details.group.light{margin-top:10px}
details.group.light summary{background:#f1f2f4;color:#4b5563;cursor:pointer}
.stat{background:var(--card);border-radius:14px;padding:14px 16px;box-shadow:0 6px 18px rgba(40,20,80,.08)}
.stat .label{font-size:12px;color:var(--sub)}
.stat .value{font-size:26px;font-weight:700;line-height:1.3}
.stat .value small{font-size:13px;font-weight:500;color:var(--sub);margin-left:4px}
.stat .add{color:var(--add)}.stat .del{color:var(--del)}
.stack{display:flex;height:8px;border-radius:99px;overflow:hidden;margin-top:8px;background:var(--line)}
.meter{display:flex;height:8px;border-radius:99px;overflow:hidden;margin-top:8px;background:var(--line)}
.m-pass{background:#2da44e}.m-fail{background:#cf222e}.m-unknown{background:#a1a1aa}
.card{background:var(--card);border-radius:16px;padding:20px 22px;margin-top:16px;box-shadow:0 2px 10px rgba(40,20,80,.05)}
h2{font-size:17px;margin:0 0 12px;display:flex;align-items:center;gap:8px}
h2 .step{display:inline-grid;place-items:center;width:24px;height:24px;border-radius:50%;background:var(--ink);color:#fff;font-size:12px}
h2 .hint{font-size:12px;font-weight:400;color:var(--sub);margin-left:auto}
.what p{margin:0 0 8px;font-size:16px}
.alert{border-radius:12px;padding:12px 14px;font-size:14px;margin-bottom:14px}
.alert.ok{background:#e3f5e8;color:#14532d}
.alert.warn{background:#fff4d6;color:#713f12;border:1px solid #f5d27a}
.alert ul{margin:8px 0 0;padding:0;list-style:none;display:grid;gap:4px}
.alert li{display:flex;gap:8px;align-items:center;flex-wrap:wrap}
.route{display:flex;align-items:center;flex-wrap:wrap;gap:6px;margin-bottom:16px;padding:12px;background:#faf9fd;border-radius:12px}
.stop{display:flex;align-items:center;gap:6px;background:var(--s);border:1px solid var(--c);border-radius:999px;padding:4px 12px 4px 4px}
.stop .dot{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;background:var(--c);color:#fff;font-size:12px;font-weight:700}
.stop-name{font:600 13px ui-monospace,Menlo,monospace}
.stop-kind{font-size:11px;color:var(--c)}
.arrow{width:18px;height:2px;background:#c9c5d6;position:relative}
.arrow::after{content:"";position:absolute;right:-1px;top:-4px;border:5px solid transparent;border-left-color:#c9c5d6;border-right:0}
ol.spots{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:minmax(0,1fr);gap:10px}
.spot{display:flex;gap:12px;border:1px solid var(--line);border-left:5px solid var(--c);border-radius:12px;padding:12px 14px;background:linear-gradient(90deg,var(--s),#fff 40%)}
.spot .num{flex:none;display:grid;place-items:center;width:30px;height:30px;border-radius:50%;background:var(--c);color:#fff;font-weight:700}
.spot-body{min-width:0;flex:1}
.spot-head{display:flex;flex-wrap:wrap;align-items:center;gap:8px}
.spot p{margin:6px 0 0}
.path{font:600 13px ui-monospace,Menlo,monospace;color:#1f4fd1;word-break:break-all}
.range{font-size:12px;color:var(--sub);background:#f0eef6;padding:1px 8px;border-radius:999px}
.size{font-size:12px;margin-left:auto}
.chip{font-size:11px;font-weight:700;padding:2px 8px;border-radius:999px;white-space:nowrap}
.add{color:var(--add)}.del{color:var(--del)}.muted{color:var(--sub)}
.kinds{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin-bottom:14px}
.kind{background:var(--s);border-radius:12px;padding:10px 12px;display:grid;grid-template-columns:1fr auto;align-items:end;border:1px solid transparent}
.kind.risk{border-color:var(--c)}
.kind-label{grid-column:1/-1;font-size:12px;font-weight:700;color:var(--c)}
.kind-num{font-size:22px;font-weight:700}.kind-num small{font-size:11px;color:var(--sub);margin-left:3px}
.kind-lines{font-size:12px;color:var(--sub)}
.frow{display:grid;grid-template-columns:26px minmax(0,1fr) 180px 90px;align-items:center;gap:10px;padding:7px 8px;border-radius:8px;text-decoration:none}
.frow:hover{background:var(--s)}
.badge{display:inline-grid;place-items:center;width:22px;height:22px;border-radius:50%;color:#fff;font-size:12px;font-weight:700}
.badge.warn{background:#f59e0b}.badge.empty{background:transparent}
.fname{font:13px ui-monospace,Menlo,monospace;word-break:break-all;display:flex;align-items:center;gap:6px;flex-wrap:wrap}
.kind-dot{width:9px;height:9px;border-radius:3px;background:var(--c);flex:none}
.st{font:11px sans-serif;background:#eef6ff;color:#1f4fd1;border-radius:999px;padding:0 7px}
.st.del-st{background:#ffeef0;color:var(--del)}
.bar{display:flex;height:10px;background:#f2f0f7;border-radius:99px;overflow:hidden}
.b-add{background:#2da44e}.b-del{background:#cf222e}
.nums{font:12px ui-monospace,Menlo,monospace;text-align:right}
.legend{display:flex;flex-wrap:wrap;gap:12px;font-size:12px;color:var(--sub);margin-top:10px}
.legend span{display:inline-flex;align-items:center;gap:5px}
ul.checks{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:minmax(0,1fr);gap:8px}
.check{display:flex;gap:10px;align-items:flex-start;padding:10px 12px;border-radius:10px;background:#f7fbf8}
.check .res{flex:none;font-size:11px;font-weight:700;color:#fff;border-radius:999px;padding:2px 9px;margin-top:2px}
.check.pass .res{background:#2da44e}
.check.fail{background:#fff1f2}.check.fail .res{background:#cf222e}
.check.unknown{background:#f4f4f5}.check.unknown .res{background:#71717a}
.check-body{min-width:0;flex:1}
pre{margin:10px 0 0;padding:10px 12px;border-radius:10px;overflow:auto;font:12.5px/1.55 ui-monospace,SFMono-Regular,Menlo,monospace;background:#1f1d2b;color:#ecebf3;position:relative}
pre .lang{position:absolute;top:6px;right:10px;font-size:10px;color:#a09cb8}
pre.diff{background:#fbfbfd;color:var(--ink);border:1px solid var(--line);padding:6px 0}
pre.diff span{display:block;padding:0 12px;white-space:pre}
.d-add{background:#e6ffec;color:#116329}.d-del{background:#ffebe9;color:#a40e26}.d-hunk{background:#eef2ff;color:#4c51bf}
.table{overflow:auto;margin:10px 0}
table{border-collapse:collapse;width:100%;font-size:13.5px}
th{background:#f3f0fa;text-align:left;font-weight:700}
th,td{border-bottom:1px solid var(--line);padding:7px 10px;vertical-align:top}
tbody tr:nth-child(even) td{background:#fbfaff}
h3{font-size:15px;margin:14px 0 6px}
a.plain{font:13px ui-monospace,Menlo,monospace}
footer{margin-top:22px;font-size:12px;color:var(--sub);text-align:center}
@media (max-width:640px){h2 .hint{display:none}.frow{grid-template-columns:24px minmax(0,1fr) 80px}.frow .bar{display:none}.hero h1{font-size:20px}}
</style>
</head>
<body>
<header class="hero"><div class="wrap">
  <div class="eyebrow">コードツアー ・ PR #${escapeHtml(String(pr.number))}</div>
  <h1>${escapeHtml(pr.title ?? "")}</h1>
  <div class="meta"><a href="${escapeHtml(prUrl)}">PRを開く</a><a href="${escapeHtml(`${prUrl}/files`)}">差分を開く</a><span>コミット ${escapeHtml(shortSha)} の時点</span></div>
</div></header>
<main class="wrap">
  <div class="summary">
    <div class="stat"><div class="label">変わった行</div><div class="value"><span class="add">+${totalAdd}</span> <span class="del">−${totalDel}</span></div><div class="stack">${stack}</div></div>
    <div class="stat"><div class="label">先に見る場所</div><div class="value">${parsedSpots.length}<small>か所</small></div><div class="label">${missingAll.length ? `ほかに注意が要るファイル ${missingAll.length}件` : "注意が要るファイルはすべて載っている"}</div></div>
    <div class="stat load"><div class="label">読む量の目安</div><div class="value">${deepLines}<small>行を約${deepMinutes}分</small></div><div class="label">ほか${lightLines}行は要約で足りる</div><div class="loadbar"><span style="flex:${Math.max(deepLines, 0.01)}"></span><span style="flex:${Math.max(lightLines, 0.01)}"></span></div></div>
    ${ciStat}
    <div class="stat"><div class="label">確かめたこと</div><div class="value">${counts.pass}<small>通った</small>${counts.fail ? ` <span class="del">${counts.fail}</span><small>失敗</small>` : ""}${counts.unknown ? ` ${counts.unknown}<small>未確認</small>` : ""}</div>${meter}</div>
  </div>

  <section class="card what"><h2><span class="step">1</span>この変更で何が変わるか</h2>${whatText}</section>

  ${decideHtml}

  <section class="card"><h2><span class="step">2</span>どこを見るか<span class="hint">危険の高い順。パスを押すと差分へ飛ぶ</span></h2>
${alert}
${route}
<ol class="spots">
${spotCards || '<li class="muted">（この節に項目が無い）</li>'}
</ol>
${renderBlocks(spots.rest)}
  </section>

  <section class="card"><h2><span class="step">3</span>変更の地図<span class="hint">色は変更の種類。棒は行数。テストと文書などは畳んだ</span></h2>
<div class="kinds">${kindSummary}</div>
${mapRows}
<div class="legend"><span><span class="badge" style="background:#1d1b26;width:16px;height:16px;font-size:10px">1</span>先に見る順</span><span><span class="badge warn" style="width:16px;height:16px;font-size:10px">!</span>注意が要るのに載っていない</span><span><span class="b-add" style="display:inline-block;width:14px;height:8px;border-radius:4px"></span>足した行</span><span><span class="b-del" style="display:inline-block;width:14px;height:8px;border-radius:4px"></span>消した行</span></div>
  </section>

  <section class="card"><h2><span class="step">4</span>確かめたこと</h2>
<ul class="checks">
${checkList}
</ul>
${checkRest}
  </section>
${otherHtml}
  <footer>このページは<code>scripts/publish-code-tour.mjs</code>が、コードツアーのMarkdownと変更ファイルの一覧から作った。</footer>
</main>
</body>
</html>
`;
}
