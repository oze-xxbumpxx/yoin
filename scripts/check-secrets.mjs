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

export function filesWithSecrets(files) {
  const hits = [];
  for (const file of files) {
    const kinds = secretKinds(file.text);
    if (kinds.length > 0) hits.push({ path: file.path, kinds });
  }
  return hits;
}

function trackedTextFiles() {
  const list = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" });
  const paths = list.split("\0").filter((path) => path !== "");
  const files = [];
  for (const path of paths) {
    let text;
    try {
      text = readFileSync(path);
    } catch {
      continue;
    }
    if (text.includes(0)) continue;
    files.push({ path, text: text.toString("utf8") });
  }
  return files;
}

function main() {
  const hits = filesWithSecrets(trackedTextFiles());
  if (hits.length === 0) {
    console.log("秘密の値の形は見つからなかった");
    return;
  }
  for (const hit of hits) console.error(`${hit.path}: ${hit.kinds.join(",")}`);
  process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main();
