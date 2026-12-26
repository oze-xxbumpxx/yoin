import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

const PRIVATE_KEY_KINDS = [
  "PRIVATE KEY",
  "RSA PRIVATE KEY",
  "OPENSSH PRIVATE KEY",
  "EC PRIVATE KEY",
];

// AWSのアクセスキーID。AKIAは長期、ASIAは一時。前後が英数字なら、単語の途中とみなして見ない。
const AWS_ACCESS_KEY_ID =
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/;

// テンプレートの.envは公開してよい。guard-dangerous.mjsと同じ除外にする。
const ENV_TEMPLATE_NAMES = new Set([
  ".env.example",
  ".env.sample",
  ".env.template",
  ".env.dist",
]);

export function secretKinds(text) {
  const kinds = [];
  for (const kind of PRIVATE_KEY_KINDS) {
    if (text.includes(`-----BEGIN ${kind}-----`)) kinds.push("private-key");
  }
  if (
    /ghp_[A-Za-z0-9]{36}/.test(text) ||
    /github_pat_[A-Za-z0-9_]{22,}/.test(text)
  ) {
    kinds.push("github-token");
  }
  if (AWS_ACCESS_KEY_ID.test(text)) kinds.push("aws-access-key-id");
  return [...new Set(kinds)];
}

export function secretFileKinds(path) {
  if (typeof path !== "string" || path === "") return [];
  const base = path.replaceAll("\\", "/").split("/").pop() ?? "";
  const name = base.toLowerCase();
  if (ENV_TEMPLATE_NAMES.has(name)) return [];
  if (name === ".env" || name.startsWith(".env.")) return ["secret-file"];
  if (name.endsWith(".pem")) return ["secret-file"];
  // denyはid_rsaだけだが、guard-dangerous.mjsは公開鍵も止める。
  if (name === "id_rsa" || name === "id_rsa.pub") return ["secret-file"];
  return [];
}

export function filesWithSecrets(files) {
  const hits = [];
  for (const file of files) {
    const kinds = [
      ...secretFileKinds(file.path),
      ...secretKinds(typeof file.text === "string" ? file.text : ""),
    ];
    const unique = [...new Set(kinds)];
    if (unique.length > 0) hits.push({ path: file.path, kinds: unique });
  }
  return hits;
}

function trackedFiles() {
  const list = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" });
  const paths = list.split("\0").filter((path) => path !== "");
  const files = [];
  for (const path of paths) {
    let buf;
    try {
      buf = readFileSync(path);
    } catch {
      // 読めなくても、追跡されている名前は見る。
      files.push({ path, text: "" });
      continue;
    }
    // バイナリは中身を見ない。*.pem などは名前で落とす。
    if (buf.includes(0)) {
      files.push({ path, text: "" });
      continue;
    }
    files.push({ path, text: buf.toString("utf8") });
  }
  return files;
}

function main() {
  const hits = filesWithSecrets(trackedFiles());
  if (hits.length === 0) {
    console.log("秘密の値の形は見つからなかった");
    return;
  }
  for (const hit of hits) console.error(`${hit.path}: ${hit.kinds.join(",")}`);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
