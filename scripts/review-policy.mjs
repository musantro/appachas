import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// GitHub account IDs survive renames. Never trust a commit's author name or email.
const maintainers = new Set([13135993, 63466264]); // musantro, foxeProjects
export const trustedAuthor = (user) => user?.type === 'User' && maintainers.has(user.id);

export function trustedRelease(requests, sha) {
  const [pr] = requests;
  return requests.length === 1 && !!pr.merged_at && pr.base.ref === 'master'
    && pr.merge_commit_sha === sha && trustedAuthor(pr.user);
}

export async function evaluateRequests(requests, readReviews) {
  const result = new Map();
  for (const pr of requests) {
    const sha = pr.head.sha;
    const latest = new Map();
    // GitHub returns reviews in chronological order. Comments do not revoke a vote.
    for (const review of await readReviews(pr.number)) {
      if (trustedAuthor(review.user) && ['APPROVED', 'CHANGES_REQUESTED', 'DISMISSED'].includes(review.state)) {
        latest.set(review.user.id, review);
      }
    }
    const votes = [...latest.values()];
    const approved = trustedAuthor(pr.user) ||
      votes.some((vote) => vote.state === 'APPROVED' && vote.commit_id === sha);
    const blocked = votes.some((vote) => vote.state === 'CHANGES_REQUESTED');
    // Commit statuses are shared by PRs pointing at the same head.
    result.set(sha, approved && !blocked && result.get(sha) !== false);
  }
  return result;
}

function api(path, ...args) {
  return execFileSync('gh', ['api', 'repos/musantro/appachas/' + path,
    '-H', 'X-GitHub-Api-Version: 2022-11-28', ...args], { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
}

function list(path) {
  return JSON.parse(api(path, '--paginate', '--slurp')).flat();
}

async function main() {
  if (process.env.GITHUB_REPOSITORY !== 'musantro/appachas') throw new Error('Unexpected repository');
  if (process.argv[2] === 'release') {
    const sha = process.env.GITHUB_SHA;
    const trusted = process.env.GITHUB_EVENT_NAME === 'push' && process.env.GITHUB_REF === 'refs/heads/master'
      && trustedRelease(list(`commits/${sha}/pulls`), sha);
    console.log(`environment=${trusted ? 'production-maintainers' : 'production'}`);
    return;
  }
  const requests = list('pulls?state=open&base=master&per_page=100');
  const results = await evaluateRequests(requests, (n) => list(`pulls/${n}/reviews?per_page=100`));
  for (const [sha, allowed] of results) {
    const state = allowed ? 'success' : 'pending';
    const reason = allowed ? 'Author or current approval verified' : 'Waiting for a maintainer review of this revision';
    api(`statuses/${sha}`, '-X', 'POST', '-f', 'context=review-policy', '-f', `state=${state}`,
      '-f', `description=${reason}`, '--silent');
    console.log(sha.slice(0, 8), state);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
