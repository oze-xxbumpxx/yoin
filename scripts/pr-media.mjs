// PRに画面の画像と動画を貼る。
// prepare: CIのQualityで、E2Eが撮った画像をそろえ、動画をGIFにする。
// publish: workflow_runの「PR media」で、そろえた画像を検査し、pr-mediaブランチに置いてPRにコメントする。
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const marker = "<!-- yoin-pr-media";
export const mediaBranch = "pr-media";
const screenPattern = /^\d{2}-[a-z0-9]+(?:-[a-z0-9]+)*\.png$/u;
const videoPattern = /^[a-z0-9]+(?:-[a-z0-9]+)*\.gif$/u;
const maxFiles = 40;
const maxFileBytes = 10 * 1024 * 1024;
const maxTotalBytes = 40 * 1024 * 1024;
const screenPrefixes = ["apps/web/", "pages/", "tests/e2e/", "tests/support/"];

function startsWithBytes(buffer, bytes) {
  return bytes.every((byte, index) => buffer[index] === byte);
}

const pngMagic = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const gifMagic = [0x47, 0x49, 0x46, 0x38];

/** 画面の画像や動作を変えうるファイルを触っていればtrue。 */
export function touchesScreens(files) {
  return files.some((file) =>
    screenPrefixes.some((prefix) => file.startsWith(prefix)),
  );
}

/**
 * PRのコードが作った成果物を信用しないで読む。名前、形式、大きさが外れたら例外にする。
 * @returns {{ screens: string[], videos: string[] }} 並べ替えた名前
 */
export function collectMedia(dir) {
  const screens = [];
  const videos = [];
  let total = 0;
  const entries = readdirSync(dir, { withFileTypes: true });
  if (entries.length > maxFiles)
    throw new Error(`too many PR media files: ${entries.length}`);
  for (const entry of entries) {
    if (!entry.isFile())
      throw new Error(`unexpected PR media entry: ${entry.name}`);
    const path = join(dir, entry.name);
    const size = statSync(path).size;
    if (size > maxFileBytes)
      throw new Error(`PR media file is too large: ${entry.name}`);
    total += size;
    const head = readFileSync(path).subarray(0, 8);
    if (screenPattern.test(entry.name) && startsWithBytes(head, pngMagic))
      screens.push(entry.name);
    else if (videoPattern.test(entry.name) && startsWithBytes(head, gifMagic))
      videos.push(entry.name);
    else throw new Error(`unexpected PR media file: ${entry.name}`);
  }
  if (total > maxTotalBytes)
    throw new Error("PR media files are too large in total");
  return { screens: screens.sort(), videos: videos.sort() };
}

/** PRに付けるコメントの本文。同じ印のコメントを書き換えて使う。 */
export function buildComment({ repo, sha, folder, screens, videos }) {
  const base = `https://raw.githubusercontent.com/${repo}/${mediaBranch}/${folder}`;
  const lines = [
    `${marker} sha=${sha} -->`,
    "## 画面の記録",
    "",
    `E2E（\`tests/e2e/\`）がhead \`${sha.slice(0, 7)}\`で撮った画面です。pushのたびに撮り直します。`,
    "新しい画面や変えた画面がここに無いときは、E2Eで`capturePrScreen`を呼んでいません。",
    "",
  ];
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

/** E2Eの出力を、PRに貼る形（PNGとGIFだけの1つのディレクトリ）にそろえる。 */
export function prepare(inDir, outDir) {
  mkdirSync(outDir, { recursive: true });
  const screensDir = join(inDir, "screens");
  if (existsSync(screensDir)) {
    for (const name of readdirSync(screensDir)) {
      if (screenPattern.test(name))
        copyFileSync(join(screensDir, name), join(outDir, name));
    }
  }
  const videosDir = join(inDir, "videos");
  if (existsSync(videosDir)) {
    for (const name of readdirSync(videosDir)) {
      const label = name.replace(/\.webm$/u, "");
      if (!name.endsWith(".webm") || !videoPattern.test(`${label}.gif`))
        continue;
      const filter =
        "fps=8,scale=720:-1:flags=lanczos,split[a][b];[a]palettegen=stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=4";
      run("ffmpeg", [
        "-loglevel",
        "error",
        "-y",
        "-i",
        join(videosDir, name),
        "-vf",
        filter,
        join(outDir, `${label}.gif`),
      ]);
    }
  }
}

async function github(path, token, init = {}) {
  const response = await fetch(`https://api.github.com${path}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
      ...(init.body === undefined
        ? {}
        : { "content-type": "application/json" }),
    },
  });
  if (!response.ok)
    throw new Error(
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
    files.push(
      ...batch.map((file) => file.filename),
      ...batch.map((file) => file.previous_filename ?? ""),
    );
    if (batch.length < 100) break;
  }
  return files.filter((file) => file !== "");
}

function pushMedia({ repo, token, folder, dir, names, sha }) {
  const work = mkdtempSync(join(tmpdir(), "pr-media-"));
  const auth = Buffer.from(`x-access-token:${token}`).toString("base64");
  // 鍵は引数に入れない。execFileSyncの例外の文に引数が出て、ログに残るため。
  const env = {
    ...process.env,
    GIT_CONFIG_COUNT: "1",
    GIT_CONFIG_KEY_0: "http.extraheader",
    GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${auth}`,
  };
  const git = (args) => run("git", args, { cwd: work, env });
  git(["init", "--quiet"]);
  git(["config", "user.name", "github-actions[bot]"]);
  git([
    "config",
    "user.email",
    "41898282+github-actions[bot]@users.noreply.github.com",
  ]);
  git(["remote", "add", "origin", `https://github.com/${repo}.git`]);
  // 別のPRの発行と同時にpushすると拒まれる。取り直して積み直す。
  for (let attempt = 1; ; attempt += 1) {
    const local = `work-${attempt}`;
    try {
      git(["fetch", "--quiet", "--depth=1", "origin", mediaBranch]);
      git(["checkout", "--quiet", "-f", "-B", local, "FETCH_HEAD"]);
    } catch {
      git(["checkout", "--quiet", "-f", "--orphan", local]);
      git(["rm", "-r", "-q", "--cached", "--ignore-unmatch", "."]);
    }
    mkdirSync(join(work, folder), { recursive: true });
    for (const name of names)
      copyFileSync(join(dir, name), join(work, folder, name));
    git(["add", "--", folder]);
    if (git(["status", "--porcelain", "--", folder]).trim() === "") return;
    git([
      "commit",
      "--quiet",
      "-m",
      `PRの画面の記録 ${folder} (${sha.slice(0, 7)})`,
    ]);
    try {
      git(["push", "--quiet", "origin", `HEAD:${mediaBranch}`]);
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
  if (!/^\d+$/u.test(number) || !/^[0-9a-f]{40}$/u.test(sha))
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
  const { screens, videos } = existsSync(dir)
    ? collectMedia(dir)
    : { screens: [], videos: [] };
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
    buildComment({ repo, sha, folder, screens, videos }),
  );
  console.log(
    `PR media posted: ${screens.length} screens, ${videos.length} videos`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  const [command, ...args] = process.argv.slice(2);
  if (command === "prepare" && args.length === 2) {
    prepare(args[0], args[1]);
  } else if (command === "publish" && args.length === 1) {
    const env = process.env;
    await publish({
      dir: args[0],
      repo: env.REPO ?? "",
      number: env.PR_NUMBER ?? "",
      sha: env.HEAD_SHA ?? "",
      token: env.GH_TOKEN ?? "",
    });
  } else {
    console.error(
      "usage: node scripts/pr-media.mjs prepare <in> <out> | publish <dir>",
    );
    process.exit(2);
  }
}
