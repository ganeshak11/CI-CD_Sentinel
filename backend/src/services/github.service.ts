import axios from 'axios';
import { File } from '../types/deployment.types';
import { withRetry } from '../utils/retry';

const API = 'https://api.github.com';

/** Map GitHub's file status onto the three change types Sentinel tracks. */
function toChangeType(status: string): File['changeType'] {
  if (status === 'added' || status === 'copied') return 'added';
  if (status === 'removed') return 'deleted';
  return 'modified'; // modified, renamed, changed
}

function requestConfig() {
  const token = process.env.GITHUB_TOKEN;
  return {
    headers: {
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': 'CI-CD-Sentinel-Backend',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    timeout: 10000,
  };
}

interface GitHubFile {
  filename: string;
  status: string;
  additions?: number;
  deletions?: number;
  patch?: string; // missing for binary and very large files
}

const toFile = (f: GitHubFile): File => ({
  path: f.filename,
  changeType: toChangeType(f.status),
  additions: f.additions,
  deletions: f.deletions,
});

/**
 * Fetch the list of changed files for a specific commit SHA using the GitHub REST API.
 * GET /repos/{owner}/{repo}/commits/{sha}
 *
 * @param repoFullName E.g. "acme/payment-service"
 * @param sha Git commit SHA
 */
export async function getChangedFiles(repoFullName: string, sha: string): Promise<File[]> {
  try {
    const response = await withRetry(() =>
      axios.get(`${API}/repos/${repoFullName}/commits/${sha}`, requestConfig())
    );
    return (response.data.files || []).map(toFile);
  } catch (error: any) {
    console.error(
      `[github.service] Failed to fetch changed files for ${repoFullName}@${sha}:`,
      error.response?.data || error.message
    );
    throw new Error(`Failed to fetch commit details from GitHub API: ${error.message}`, { cause: error });
  }
}

export interface Repository {
  fullName: string;
  description: string | null;
  private: boolean;
}

const REPOS_PER_PAGE = 100;
const MAX_REPO_PAGES = 5;

/**
 * Repositories that GITHUB_TOKEN can see, most recently pushed first. Archived
 * ones are left out: nothing is deployed from them.
 * GET /user/repos
 */
export async function listRepositories(): Promise<Repository[]> {
  const found: Repository[] = [];
  for (let page = 1; page <= MAX_REPO_PAGES; page++) {
    const { data } = await withRetry(
      () => axios.get(`${API}/user/repos?sort=pushed&per_page=${REPOS_PER_PAGE}&page=${page}`, requestConfig()),
      [500, 1500] // someone is waiting for this page
    );
    for (const repo of data) {
      if (!repo.archived) {
        found.push({ fullName: repo.full_name, description: repo.description, private: repo.private });
      }
    }
    if (data.length < REPOS_PER_PAGE) break;
  }
  return found;
}

export type FileDiff = File & { patch: string | null };

/**
 * Diff two commits: what changed going from `base` to `head`.
 * GET /repos/{owner}/{repo}/compare/{base}...{head} (at most 300 files)
 */
export async function compareCommits(
  repoFullName: string,
  base: string,
  head: string
): Promise<FileDiff[]> {
  // Someone is waiting for this page, so retry only briefly
  const response = await withRetry(
    () => axios.get(`${API}/repos/${repoFullName}/compare/${base}...${head}`, requestConfig()),
    [500, 1500]
  );
  return (response.data.files || []).map((f: GitHubFile) => ({ ...toFile(f), patch: f.patch ?? null }));
}

/**
 * Comment on the pull request a commit came from.
 *
 * @returns false if the commit belongs to no pull request (e.g. a direct push)
 */
export async function commentOnPullRequest(
  repoFullName: string,
  sha: string,
  body: string
): Promise<boolean> {
  const repo = `${API}/repos/${repoFullName}`;
  const { data: pulls } = await withRetry(() =>
    axios.get(`${repo}/commits/${sha}/pulls`, requestConfig())
  );
  const pull = pulls.find((p: { merged_at: string | null }) => p.merged_at) ?? pulls[0];
  if (!pull) return false;

  await withRetry(() =>
    axios.post(`${repo}/issues/${pull.number}/comments`, { body }, requestConfig())
  );
  return true;
}
