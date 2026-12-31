import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateRequests, trustedAuthor, trustedRelease } from '../review-policy.mjs';

const owner = { type: 'User', id: 13135993, login: 'musantro' };
const writer = { type: 'User', id: 63466264, login: 'foxeProjects' };
const outsider = { type: 'User', id: 101, login: 'visitor' };
const head = 'a'.repeat(40);
const next = 'b'.repeat(40);
const request = (user, number = 1) => ({
  user, number, head: { sha: head }, base: { ref: 'master' },
});
const review = (user, state = 'APPROVED', commit_id = head) => ({ user, state, commit_id });
const cleared = async (user, reviews = []) =>
  (await evaluateRequests([request(user)], async () => reviews)).get(head);

test('both maintainer IDs can submit without review, regardless of the user performing the merge', async () => {
  for (const author of [owner, writer]) {
    assert.equal(await cleared(author), true);
    assert.equal(trustedAuthor({ ...author, login: 'renamed' }), true);
  }
  assert.equal(await cleared({ ...outsider, login: owner.login }), false);
  assert.equal(await cleared({ ...writer, type: 'Bot' }), false);
  assert.equal(await cleared(null), false);
});

test('other authors need an explicit maintainer approval for this exact revision', async () => {
  assert.equal(await cleared(outsider, [review(outsider)]), false);
  assert.equal(await cleared(outsider, [review(owner, 'APPROVED', next)]), false);
  assert.equal(await cleared(outsider, [review(writer), review(writer, 'COMMENTED')]), true);
  assert.equal(await cleared(outsider, [review(owner, 'DISMISSED')]), false);
  assert.equal(await cleared(outsider, [review(owner), review(owner, 'CHANGES_REQUESTED')]), false);
  assert.equal(await cleared(outsider, [review(owner, 'CHANGES_REQUESTED'), review(owner)]), true);
  assert.equal(await cleared(outsider, [review(writer, 'CHANGES_REQUESTED'), review(owner)]), false);
  assert.equal(await cleared(owner, [review(writer, 'CHANGES_REQUESTED')]), false);
});

test('a shared commit must satisfy every open PR using it', async () => {
  const requests = [request(outsider, 1), request(owner, 2)];
  const results = await evaluateRequests(requests, async () => []);
  assert.equal(results.get(head), false);
  const approved = await evaluateRequests(requests, async (n) => n === 1 ? [review(writer)] : []);
  assert.equal(approved.get(head), true);
});

test('only a single merged maintainer PR matching the master commit identifies a trusted release', () => {
  const pr = { ...request(writer), merged_at: '2026-12-30T00:00:00Z', merge_commit_sha: next };
  assert.equal(trustedRelease([pr], next), true);
  assert.equal(trustedRelease([{ ...pr, user: owner }], next), true);
  assert.equal(trustedRelease([{ ...pr, user: outsider, merged_by: owner }], next), false);
  assert.equal(trustedRelease([{ ...pr, merged_at: null }], next), false);
  assert.equal(trustedRelease([{ ...pr, base: { ref: 'other' } }], next), false);
  assert.equal(trustedRelease([pr], head), false);
  assert.equal(trustedRelease([], next), false);
  assert.equal(trustedRelease([pr, { ...pr, user: outsider }], next), false);
});
