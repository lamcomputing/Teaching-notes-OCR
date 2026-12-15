import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'fs';
import path from 'path';

const rulesContent = fs.readFileSync(path.resolve(process.cwd(), 'firestore.rules'), 'utf8');
const blueprint = JSON.parse(
  fs.readFileSync(path.resolve(process.cwd(), 'firebase-blueprint.json'), 'utf8')
) as { firestore: Record<string, unknown> };

test('firestore.rules starts with default-deny catch-all and enforces rules_version 2', () => {
  assert.match(rulesContent, /rules_version\s*=\s*'2'/);
  assert.match(rulesContent, /match \/\{document=\*\*\}\s*\{\s*allow read, write: if false;\s*\}/);
});

test('every collection in firebase-blueprint.json has an explicit match block in firestore.rules', () => {
  for (const collectionPath of Object.keys(blueprint.firestore)) {
    const clean = collectionPath.replace(/^\//, '');
    assert.ok(
      rulesContent.includes(`match /${clean}`),
      `Missing match block for blueprint path ${collectionPath}`
    );
  }
});

test('rules enforce email_verified, no blanket list reads, and terminal approved-report guard', () => {
  assert.match(rulesContent, /request\.auth\.token\.email_verified == true/);
  assert.doesNotMatch(rulesContent, /allow list:\s*if\s*isSignedIn\(\)\s*;/);
  assert.match(rulesContent, /existing\(\)\.status != 'approved'/);
  assert.match(rulesContent, /existing\(\)\.status == 'approved'/);
  assert.match(rulesContent, /incoming\(\)\.createdAt == request\.time/);
  assert.match(rulesContent, /incoming\(\)\.updatedAt == request\.time/);
});
