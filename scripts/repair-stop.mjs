export const REPAIR_LABEL = "repair-stop";

export function repairStop({
  attempts,
  previous,
  current,
  lines,
  originalLines,
  newLines = lines,
}) {
  const reasons = [];
  if (attempts >= 3) reasons.push("attempt-3");
  if (
    previous &&
    previous.check === current.check &&
    previous.message === current.message &&
    previous.path === current.path &&
    previous.line === current.line
  ) {
    reasons.push("same-failure");
  }
  // 400行は品質確認と同じく新しく書いた行で、2倍は足した行と消した行の合計で見る。
  if (newLines > 400) reasons.push("over-400");
  if (Number(originalLines) > 0 && lines > originalLines * 2)
    reasons.push("over-double");
  return {
    stop: reasons.length > 0,
    reasons,
    label: reasons.length > 0 ? REPAIR_LABEL : null,
  };
}

export function renderRepairComment({
  json,
  lines,
  originalLines,
  stop,
  reasons,
}) {
  const marker = `<!-- repair-failure-json lines=${lines} original=${originalLines} -->`;
  const body = [marker, "```json", JSON.stringify(json), "```"];
  if (stop) {
    body.push(`stop: ${REPAIR_LABEL}`);
    body.push(`reason: ${reasons.join(",")}`);
  }
  return `${body.join("\n")}\n`;
}

export function readRepairComments(bodies) {
  const records = [];
  for (const body of bodies) {
    if (!String(body).includes("repair-failure-json")) continue;
    const jsonText = String(body).match(/```json\n([\s\S]*?)\n```/);
    if (!jsonText) continue;
    records.push({
      json: JSON.parse(jsonText[1]),
      lines: numberAfter(body, "lines"),
      originalLines: numberAfter(body, "original"),
    });
  }
  return records;
}

function numberAfter(body, name) {
  const match = String(body).match(new RegExp(`${name}=(\\d+)`));
  return match ? Number(match[1]) : 0;
}
