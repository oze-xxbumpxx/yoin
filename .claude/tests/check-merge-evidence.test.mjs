import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeEvidenceIssue } from '../../scripts/check-merge-evidence.mjs';

const heading = '## マージに必要な証拠';

test('節が無いと missing、空とHTMLコメントだけは empty', () => {
  assert.equal(mergeEvidenceIssue('## 何をしたか\n\n直した。', []), 'missing');
  assert.equal(mergeEvidenceIssue(`${heading}\n`, []), 'empty');
  assert.equal(mergeEvidenceIssue(`${heading}\n\n<!-- 雛形 -->\n`, []), 'empty');
  assert.equal(mergeEvidenceIssue(null, []), 'missing');
});

test('結果か対象外の一文があれば通り、次の見出しは節に入れない', () => {
  assert.equal(mergeEvidenceIssue(`${heading}\n\n- テスト：pnpm test が成功\n`, []), null);
  assert.equal(mergeEvidenceIssue(`${heading}\n\n対象外。このPRは文書だけ。\n`, []), null);
  assert.equal(
    mergeEvidenceIssue(`${heading}\n\n<!-- コメント -->\n対象外。理由は文書だけ。\n## 次\n\n空にしたい本文\n`, []),
    null,
  );
  assert.equal(mergeEvidenceIssue(`${heading}\n\n## 次の節\n\nここは別\n`, []), 'empty');
});

test('自動で足される末尾は、空の証拠欄を埋めない', () => {
  const footer = [
    '<!-- CURSOR_AGENT_PR_BODY_END -->',
    '',
    '<div><a href="https://cursor.com/agents/example"><img alt="Open in Web" src="https://cursor.com/assets/images/open-in-web-dark.png"></a></div>',
  ].join('\n');
  assert.equal(mergeEvidenceIssue(`${heading}\n\n${footer}`, []), 'empty');
  assert.equal(mergeEvidenceIssue(`${heading}\n\n対象外。文書だけ。\n${footer}`, []), null);
  assert.equal(
    mergeEvidenceIssue(`${heading}\n\n<div><a href="https://cursor.com/agents/example">link</a></div>\n`, []),
    'empty',
  );
});

test('skip-merge-evidence があるときは節が無くても通る', () => {
  assert.equal(mergeEvidenceIssue('', ['skip-merge-evidence']), null);
  assert.equal(mergeEvidenceIssue(`${heading}\n`, [' skip-merge-evidence ']), null);
  assert.equal(mergeEvidenceIssue('', ['other']), 'missing');
});
