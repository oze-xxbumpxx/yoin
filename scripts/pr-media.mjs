// prepare: CIのpr-screensで、E2Eが撮った画像をmainの画像と比べ、変わった画面とその前後の動きのGIFをそろえる。
// merge: 分けて動かしたE2Eの撮影を、prepareの前に1つにまとめる。
// publish: workflow_runの「PR media」で、そろえた画像を検査し、pr-mediaブランチに置いてPRにコメントする。
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const marker = "<!-- yoin-pr-media";
export const mediaBranch = "pr-media";
const screenPattern = /^\d{2,3}-[a-z0-9]+(?:-[a-z0-9]+)*\.png$/u;
const videoPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*\.gif$/u;
const maxFiles = 40;
const maxFileBytes = 10 * 1024 * 1024;
const maxTotalBytes = 40 * 1024 * 1024;
// summary.jsonの分として空けておく。
const maxSummaryBytes = 64 * 1024;
const summaryName = "summary.json";
const statuses = new Set(["changed", "new", "all"]);
// 文字のふちのにじみは変化に数えない。色の差と画素の数がこれを超えたら、変わった画面とする。
const colorThreshold = 24;
const minChangedPixels = 40;
const screenPrefixes = ["apps/web/", "pages/", "tests/e2e/", "tests/support/"];

const pngMagic = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const gifMagic = Buffer.from("GIF8");

/** 画面の画像や動作を変えうるファイルを触っていればtrue。 */
export function touchesScreens(files) {
  return files.some((file) =>
    screenPrefixes.some((prefix) => file.startsWith(prefix)),
  );
}

/** 文にPRが決めた名前を含まない、ログに出してよい例外。 */
class MediaError extends Error {
  constructor(message, safeMessage = message) {
    super(message);
    this.name = "MediaError";
    this.safeMessage = safeMessage;
  }
}

/**
 * PRのコードが作った成果物を信用しないで読む。名前、形式、大きさが外れたら例外にする。
 */
export function collectMedia(dir) {
  const screens = [];
  const videos = [];
  let summary = null;
  let total = 0;
  const entries = readdirSync(dir, { withFileTypes: true });
  if (entries.length > maxFiles)
    throw new MediaError(`too many PR media files: ${entries.length}`);
  for (const entry of entries) {
    if (!entry.isFile())
      throw new MediaError(
        `unexpected PR media entry: ${entry.name}`,
        "unexpected PR media entry",
      );
    const path = join(dir, entry.name);
    const size = statSync(path).size;
    if (size > maxFileBytes)
      throw new MediaError(
        `PR media file is too large: ${entry.name}`,
        "a PR media file is too large",
      );
    total += size;
    const head = readFileSync(path).subarray(0, 8);
    if (entry.name === summaryName && size <= maxSummaryBytes)
      summary = JSON.parse(readFileSync(path, "utf8"));
    else if (
      screenPattern.test(entry.name) &&
      head.subarray(0, 8).equals(pngMagic)
    )
      screens.push(entry.name);
    else if (
      videoPattern.test(entry.name) &&
      head.subarray(0, 4).equals(gifMagic)
    )
      videos.push(entry.name);
    else
      throw new MediaError(
        `unexpected PR media file: ${entry.name}`,
        "unexpected PR media file",
      );
  }
  if (total > maxTotalBytes)
    throw new MediaError("PR media files are too large in total");
  return {
    screens: screens.sort(),
    videos: videos.sort(),
    summary: summary === null ? null : checkSummary(summary, screens, videos),
  };
}

function checkSummary(summary, screens, videos) {
  const valid =
    typeof summary?.baseline === "boolean" &&
    [undefined, true, false].includes(summary.truncated) &&
    Array.isArray(summary.screens) &&
    summary.screens.every(
      (item) =>
        screens.includes(item?.file) &&
        statuses.has(item.status) &&
        (item.gif === null || videos.includes(item.gif)),
    );
  if (!valid) throw new MediaError("unexpected PR media summary");
  return {
    baseline: summary.baseline,
    truncated: summary.truncated === true,
    screens: summary.screens.map(({ file, status, gif }) => ({
      file,
      status,
      gif,
    })),
  };
}

/** PRに付けるコメントの本文。同じ印のコメントを書き換えて使う。 */
export function buildComment({ repo, sha, folder, screens, videos, summary }) {
  const base = `https://raw.githubusercontent.com/${repo}/${mediaBranch}/${folder}`;
  const lines = [`${marker} sha=${sha} -->`, "## 画面の記録", ""];
  if (summary?.baseline === true) {
    lines.push(
      `mainとこのPR（head \`${sha.slice(0, 7)}\`）で同じE2E（\`tests/e2e/\`）を動かし、見た目が変わった画面だけを載せます。赤い枠が変わった所です。`,
      "日付や時刻など、撮るたびに変わる文字は比べていません。pushのたびに撮り直します。",
      "",
    );
    if (summary.screens.length === 0)
      lines.push("見た目が変わった画面はありません。", "");
    else {
      lines.push("| 画面 | そこまでの動き |", "| --- | --- |");
      for (const { file, status, gif } of summary.screens) {
        const label = file.replace(/\.png$/u, "");
        const kind = status === "new" ? "新しい画面" : "変わった画面";
        const move =
          gif === null
            ? "動画なし"
            : `<img src="${base}/${gif}" width="400" alt="${label}までの動き">`;
        lines.push(
          `| <img src="${base}/${file}" width="400" alt="${label}"><br>\`${label}\`（${kind}） | ${move} |`,
        );
      }
      lines.push("");
    }
    if (summary.truncated)
      lines.push(
        `大きさか枚数の上限を超えたので、一部（${summary.screens.length}枚を掲載）だけを載せています。`,
        "",
      );
    lines.push("Devinとレビューのボットは、このコメントに反応しません。");
    return lines.join("\n");
  }
  lines.push(
    `E2E（\`tests/e2e/\`）がhead \`${sha.slice(0, 7)}\`で撮った画面です。pushのたびに撮り直します。`,
    "mainの画面と比べられなかったので、撮った画面をすべて載せます。",
    "新しい画面や変えた画面がここに無いときは、E2Eで`capturePrScreen`を呼んでいません。",
    "",
  );
  if (videos.length > 0) {
    lines.push("### 動き", "");
    for (const name of videos) {
      const label = name.replace(/\.gif$/u, "");
      lines.push(
        `**${label}**`,
        "",
        `<img src="${base}/${name}" width="720" alt="${label}の動き">`,
        "",
      );
    }
  }
  if (screens.length > 0) {
    lines.push("### 画面", "", "| | |", "| --- | --- |");
    for (let index = 0; index < screens.length; index += 2) {
      const cells = screens.slice(index, index + 2).map((name) => {
        const label = name.replace(/\.png$/u, "");
        return `<img src="${base}/${name}" width="360" alt="${label}"><br>\`${label}\``;
      });
      while (cells.length < 2) cells.push(" ");
      lines.push(`| ${cells.join(" | ")} |`);
    }
    lines.push("");
  }
  if (summary?.truncated)
    lines.push("大きさか枚数の上限を超えたので、一部を省いています。", "");
  if (videos.length === 0 && screens.length === 0)
    lines.push("撮った画面はありません。", "");
  lines.push("Devinとレビューのボットは、このコメントに反応しません。");
  return lines.join("\n");
}

function run(cmd, args, options = {}) {
  return execFileSync(cmd, args, {
    encoding: "utf8",
    maxBuffer: 16 * 1024 * 1024,
    ...options,
  });
}

const gifFilter =
  "fps=8,scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4";

function readJsonLines(path) {
  if (!existsSync(path)) return [];
  return readFileSync(path, "utf8")
    .split("\n")
    .filter((line) => line !== "")
    .map((line) => JSON.parse(line));
}

function listScreens(dir) {
  return existsSync(dir)
    ? readdirSync(dir)
        .filter((name) => screenPattern.test(name))
        .sort((a, b) => parseInt(a, 10) - parseInt(b, 10) || (a < b ? -1 : 1))
    : [];
}

/**
 * 分けて動かしたE2Eの撮影を1つにまとめる。通し番号は分けた単位ごとに01から始まるので、振り直す。
 */
export function merge(outDir, inDirs) {
  const total = inDirs.reduce(
    (sum, dir) => sum + listScreens(join(dir, "screens")).length,
    0,
  );
  const width = Math.max(2, String(total).length);
  const captures = [];
  const starts = [];
  let count = 0;
  mkdirSync(join(outDir, "screens"), { recursive: true });
  for (const dir of inDirs) {
    const renamed = new Map();
    for (const file of listScreens(join(dir, "screens"))) {
      count += 1;
      const name = file.replace(/^\d+/u, String(count).padStart(width, "0"));
      renamed.set(file, name);
      copyFileSync(join(dir, "screens", file), join(outDir, "screens", name));
    }
    for (const capture of readJsonLines(join(dir, "captures.jsonl")))
      if (renamed.has(capture.file))
        captures.push({ ...capture, file: renamed.get(capture.file) });
    starts.push(...readJsonLines(join(dir, "videos.jsonl")));
    for (const videos of ["raw-videos", "videos"])
      if (existsSync(join(dir, videos)))
        cpSync(join(dir, videos), join(outDir, videos), { recursive: true });
  }
  const write = (name, rows) =>
    writeFileSync(
      join(outDir, name),
      rows.map((row) => `${JSON.stringify(row)}\n`).join(""),
    );
  write("captures.jsonl", captures);
  write("videos.jsonl", starts);
}

/** 通し番号はPRで画面が増えるとずれるので、画面の名前と何回目かで突き合わせる。 */
export function screenKeys(files) {
  const seen = new Map();
  return files.map((file) => {
    const name = file.replace(/^\d{2,3}-/u, "").replace(/\.png$/u, "");
    const count = (seen.get(name) ?? 0) + 1;
    seen.set(name, count);
    return { file, key: `${name}#${count}` };
  });
}

function readPixels(path) {
  const [width, height] = run("ffprobe", [
    "-v",
    "error",
    "-select_streams",
    "v:0",
    "-show_entries",
    "stream=width,height",
    "-of",
    "csv=p=0",
    path,
  ])
    .trim()
    .split(",")
    .map(Number);
  const data = execFileSync(
    "ffmpeg",
    [
      "-loglevel",
      "error",
      "-i",
      path,
      "-f",
      "rawvideo",
      "-pix_fmt",
      "rgb24",
      "-",
    ],
    { maxBuffer: 64 * 1024 * 1024 },
  );
  return { width, height, data };
}

/** RGBの画素の並び2つで、違う所を囲む枠を返す。ignoreの四角の中は比べない。違いが小さければnull。 */
export function changedBox(a, b, ignore = []) {
  if (a.width !== b.width || a.height !== b.height)
    return { x: 0, y: 0, width: b.width, height: b.height };
  const skip = new Uint8Array(a.width * a.height);
  for (const rect of ignore) {
    const x0 = Math.max(0, Math.floor(rect.x) - 2);
    const y0 = Math.max(0, Math.floor(rect.y) - 2);
    const x1 = Math.min(a.width, Math.ceil(rect.x + rect.width) + 2);
    const y1 = Math.min(a.height, Math.ceil(rect.y + rect.height) + 2);
    for (let y = y0; y < y1; y += 1)
      skip.fill(1, y * a.width + x0, y * a.width + x1);
  }
  let count = 0;
  let [left, top, right, bottom] = [a.width, a.height, -1, -1];
  for (let index = 0; index < a.data.length; index += 3) {
    const differs = [0, 1, 2].some(
      (channel) =>
        Math.abs(a.data[index + channel] - b.data[index + channel]) >
        colorThreshold,
    );
    const pixel = index / 3;
    if (!differs || skip[pixel] === 1) continue;
    count += 1;
    const x = pixel % a.width;
    const y = (pixel - x) / a.width;
    [left, top] = [Math.min(left, x), Math.min(top, y)];
    [right, bottom] = [Math.max(right, x), Math.max(bottom, y)];
  }
  if (count < minChangedPixels) return null;
  return { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

function writeScreen(from, to, box, size) {
  if (box === null) return copyFileSync(from, to);
  const pad = 6;
  const x = Math.max(0, box.x - pad);
  const y = Math.max(0, box.y - pad);
  const width = Math.min(size.width - x, box.width + pad * 2);
  const height = Math.min(size.height - y, box.height + pad * 2);
  run("ffmpeg", [
    "-loglevel",
    "error",
    "-y",
    "-i",
    from,
    "-vf",
    `drawbox=x=${x}:y=${y}:w=${width}:h=${height}:color=red@0.9:t=4`,
    to,
  ]);
}

/** この画面を撮るまでの6秒の動きを、動画から切り出してGIFにする。 */
function writeClip(inDir, capture, starts, to) {
  const video = capture?.video;
  const start = starts.get(video);
  if (typeof video !== "string" || !/^(?:page@)?[0-9a-f]+\.webm$/u.test(video))
    return false;
  const source = join(inDir, "raw-videos", video);
  if (typeof start !== "number" || !existsSync(source)) return false;
  // 動画は、記録した始まりより少し前から撮られている。終わりを1秒のばして、撮った画面まで入れる。
  const end = (capture.at - start) / 1000 + 1;
  const from = Math.max(0, end - 7);
  try {
    run("ffmpeg", [
      "-loglevel",
      "error",
      "-y",
      "-ss",
      from.toFixed(2),
      "-t",
      (end - from).toFixed(2),
      "-i",
      source,
      "-vf",
      gifFilter,
      to,
    ]);
    return true;
  } catch {
    return false;
  }
}

/** 公開前の検査の上限に収まるファイルだけを残す。超える分は消す。 */
function mediaBudget() {
  // summary.jsonの1件を先に数える。
  let files = 1;
  let bytes = maxSummaryBytes;
  return {
    full: () => files >= maxFiles,
    keep(path) {
      const { size } = statSync(path);
      if (
        files >= maxFiles ||
        size > maxFileBytes ||
        bytes + size > maxTotalBytes
      ) {
        rmSync(path);
        return false;
      }
      files += 1;
      bytes += size;
      return true;
    },
  };
}

function prepareAll(inDir, outDir) {
  const budget = mediaBudget();
  let truncated = false;
  const screensDir = join(inDir, "screens");
  const screens = listScreens(screensDir);
  const kept = screens.filter((name) => {
    copyFileSync(join(screensDir, name), join(outDir, name));
    const fits = budget.keep(join(outDir, name));
    truncated ||= !fits;
    return fits;
  });
  const videosDir = join(inDir, "videos");
  if (existsSync(videosDir)) {
    for (const name of readdirSync(videosDir)) {
      const label = name.replace(/\.webm$/u, "");
      if (!name.endsWith(".webm") || !videoPattern.test(`${label}.gif`))
        continue;
      run("ffmpeg", [
        "-loglevel",
        "error",
        "-y",
        "-i",
        join(videosDir, name),
        "-vf",
        gifFilter,
        join(outDir, `${label}.gif`),
      ]);
      truncated = !budget.keep(join(outDir, `${label}.gif`)) || truncated;
    }
  }
  const items = kept.map((file) => ({ file, status: "all", gif: null }));
  writeFileSync(
    join(outDir, summaryName),
    JSON.stringify({ baseline: false, truncated, screens: items }),
  );
}

/**
 * E2Eの出力を、PRに貼る形（PNGとGIFとsummary.jsonだけの1つのディレクトリ）にそろえる。
 * baseDirにmainで撮った画面があれば、変わった画面だけを残す。無ければ全部を残す。
 */
export function prepare(inDir, outDir, baseDir = null) {
  mkdirSync(outDir, { recursive: true });
  const baseLog = baseDir === null ? null : join(baseDir, "captures.jsonl");
  if (baseLog === null || !existsSync(baseLog))
    return prepareAll(inDir, outDir);
  const masks = (captures) =>
    new Map(captures.map((c) => [c.file, Array.isArray(c.mask) ? c.mask : []]));
  const baseMasks = masks(readJsonLines(baseLog));
  const base = new Map(
    screenKeys(listScreens(join(baseDir, "screens"))).map(({ file, key }) => [
      key,
      file,
    ]),
  );
  const captures = readJsonLines(join(inDir, "captures.jsonl"));
  const prMasks = masks(captures);
  const starts = new Map(
    readJsonLines(join(inDir, "videos.jsonl"))
      .filter((v) => typeof v.start === "number")
      .map((v) => [v.video, v.start]),
  );
  const budget = mediaBudget();
  const items = [];
  let truncated = false;
  for (const { file, key } of screenKeys(listScreens(join(inDir, "screens")))) {
    const screen = join(inDir, "screens", file);
    const baseFile = base.get(key);
    let box = null;
    let size = null;
    if (baseFile !== undefined) {
      size = readPixels(screen);
      const ignore = [
        ...(baseMasks.get(baseFile) ?? []),
        ...(prMasks.get(file) ?? []),
      ];
      box = changedBox(
        readPixels(join(baseDir, "screens", baseFile)),
        size,
        ignore,
      );
      if (box === null) continue;
    }
    if (budget.full()) {
      truncated = true;
      break;
    }
    writeScreen(screen, join(outDir, file), box, size);
    if (!budget.keep(join(outDir, file))) {
      truncated = true;
      continue;
    }
    const status = baseFile === undefined ? "new" : "changed";
    items.push({ file, status, gif: null });
  }
  // GIFは、画像を全部置いたあとで、上限に収まる分だけ作る。
  for (const item of items) {
    if (budget.full()) break;
    const gif = item.file.replace(/\.png$/u, ".gif");
    const capture = captures.find((c) => c.file === item.file);
    if (!writeClip(inDir, capture, starts, join(outDir, gif))) continue;
    if (budget.keep(join(outDir, gif))) item.gif = gif;
    else truncated = true;
  }
  writeFileSync(
    join(outDir, summaryName),
    JSON.stringify({ baseline: true, truncated, screens: items }),
  );
}

/**
 * 通信そのものの失敗（fetchのTypeError）は、読み取りと上書きだけやり直す。
 * 時間のかかる同期のgitのあとは、切れた接続を使い回して最初の1回が失敗することがある。
 * POSTは二重に投稿しうるので、やり直さない。
 */
export async function fetchWithRetry(url, init = {}, wait = 1000) {
  const retriable = (init.method ?? "GET") !== "POST";
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await fetch(url, init);
    } catch (error) {
      if (!retriable || error?.name !== "TypeError" || attempt >= 3)
        throw error;
      await new Promise((resolve) => setTimeout(resolve, attempt * wait));
    }
  }
}

async function github(path, token, init = {}) {
  const response = await fetchWithRetry(`https://api.github.com${path}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
      "content-type": "application/json",
    },
  });
  if (!response.ok)
    throw new MediaError(
      `GitHub API ${init.method ?? "GET"} ${path}: HTTP ${response.status}`,
    );
  return response.status === 204 ? null : await response.json();
}

async function changedFiles(repo, number, token) {
  const files = [];
  for (let page = 1; page <= 30; page += 1) {
    const batch = await github(
      `/repos/${repo}/pulls/${number}/files?per_page=100&page=${page}`,
      token,
    );
    files.push(...batch.flatMap((f) => [f.filename, f.previous_filename]));
    if (batch.length < 100) break;
  }
  return files.filter((file) => typeof file === "string");
}

/**
 * pr-mediaブランチは画像がたまって大きいので、過去の画像は取らずに積む。
 * コミットと木だけを取り、作業ツリーを作らずに、索引に足して直接コミットする。
 */
export function pushMedia({
  repo,
  token,
  folder,
  dir,
  names,
  sha,
  url = `https://github.com/${repo}.git`,
}) {
  const work = mkdtempSync(join(tmpdir(), "pr-media-"));
  const auth = Buffer.from(`x-access-token:${token}`).toString("base64");
  // 鍵は引数に入れない。execFileSyncの例外の文に引数が出て、ログに残るため。
  const env = {
    ...process.env,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.extraheader",
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${auth}`,
  };
  const git = (args) => run("git", args, { cwd: work, env }).trim();
  git(["init", "--quiet"]);
  git(["config", "user.name", "github-actions[bot]"]);
  git([
    "config",
    "user.email",
    "41898282+github-actions[bot]@users.noreply.github.com",
  ]);
  git(["remote", "add", "origin", url]);
  // 別のPRの発行と同時にpushすると拒まれる。取り直して積み直す。
  for (let attempt = 1; ; attempt += 1) {
    let parent = null;
    try {
      git([
        "fetch",
        "--quiet",
        "--depth=1",
        "--filter=blob:none",
        "origin",
        mediaBranch,
      ]);
      parent = git(["rev-parse", "FETCH_HEAD"]);
    } catch {
      parent = null;
    }
    // 既存の木を読めないときは例外で止める。空の索引で積むと過去の画像が消える。
    git(["read-tree", parent ?? "--empty"]);
    for (const name of names) {
      const blob = git(["hash-object", "-w", join(dir, name)]);
      git([
        "update-index",
        "--add",
        "--cacheinfo",
        `100644,${blob},${folder}/${name}`,
      ]);
    }
    // 取っていない過去の画像があるので、--missing-okで木を作る。
    const tree = git(["write-tree", "--missing-ok"]);
    if (parent !== null && tree === git(["rev-parse", `${parent}^{tree}`]))
      return;
    const commit = git([
      "commit-tree",
      tree,
      ...(parent === null ? [] : ["-p", parent]),
      "-m",
      `PRの画面の記録 ${folder} (${sha.slice(0, 7)})`,
    ]);
    try {
      git(["push", "--quiet", "origin", `${commit}:refs/heads/${mediaBranch}`]);
      return;
    } catch (error) {
      if (attempt >= 5) throw error;
      execFileSync("sleep", [String(attempt * 2)]);
    }
  }
}

async function upsertComment(repo, number, token, body, create = true) {
  for (let page = 1; page <= 30; page += 1) {
    const comments = await github(
      `/repos/${repo}/issues/${number}/comments?per_page=100&page=${page}`,
      token,
    );
    const mine = comments.find(
      (comment) =>
        comment.user?.login === "github-actions[bot]" &&
        comment.body?.startsWith(marker),
    );
    if (mine !== undefined) {
      await github(`/repos/${repo}/issues/comments/${mine.id}`, token, {
        method: "PATCH",
        body: JSON.stringify({ body }),
      });
      return;
    }
    if (comments.length < 100) break;
  }
  if (!create) return;
  await github(`/repos/${repo}/issues/${number}/comments`, token, {
    method: "POST",
    body: JSON.stringify({ body }),
  });
}

/** workflow_runから呼ぶ。PR番号とheadは、PRの今の状態とGitHub APIで突き合わせる。 */
export async function publish({ dir, repo, number, sha, token }) {
  if (!/^\d+$/u.test(number ?? "") || !/^[0-9a-f]{40}$/u.test(sha ?? ""))
    throw new Error("invalid PR number or head SHA");
  const pull = await github(`/repos/${repo}/pulls/${number}`, token);
  if (
    pull.state !== "open" ||
    pull.head.sha !== sha ||
    pull.head.repo?.full_name !== repo
  ) {
    console.log(
      "PR media skipped: the PR is closed, moved on, or comes from a fork",
    );
    return;
  }
  if (!touchesScreens(await changedFiles(repo, number, token))) {
    // 前のheadで貼った画像が残らないよう、既にあるコメントだけを書き換える。
    const body = `${marker} sha=${sha} -->\n## 画面の記録\n\nhead \`${sha.slice(0, 7)}\`は画面とE2Eを触っていないので、画面を撮っていません。`;
    await upsertComment(repo, number, token, body, false);
    console.log("PR media skipped: the PR does not touch screens or E2E");
    return;
  }
  const { screens, videos, summary } = existsSync(dir)
    ? collectMedia(dir)
    : { screens: [], videos: [], summary: null };
  const folder = `pr-${number}/${sha}`;
  if (screens.length + videos.length > 0)
    pushMedia({
      repo,
      token,
      folder,
      dir,
      names: [...videos, ...screens],
      sha,
    });
  await upsertComment(
    repo,
    number,
    token,
    buildComment({ repo, sha, folder, screens, videos, summary }),
  );
  console.log(
    `PR media posted: ${screens.length} screens, ${videos.length} videos`,
  );
}

async function main([command, ...args], env) {
  if (command === "merge" && args.length >= 2)
    return merge(args[0], args.slice(1));
  if (command === "prepare" && (args.length === 2 || args.length === 3))
    return prepare(args[0], args[1], args[2] ?? null);
  if (command !== "publish" || args.length !== 1) throw new Error("usage");
  const { REPO: repo, PR_NUMBER: number, HEAD_SHA: sha, GH_TOKEN: token } = env;
  await publish({ dir: args[0], repo, number, sha, token });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  // 例外の文にはPRが決めたファイル名やパスが入りうるので、公開ログには決まった文と符号だけを出す。
  main(process.argv.slice(2), process.env).catch((error) => {
    const detail = error?.safeMessage ?? error?.cause?.code;
    console.error(
      `PR media failed: ${error?.name ?? "unknown"}${detail ? ` (${detail})` : ""}`,
    );
    process.exit(1);
  });
}
