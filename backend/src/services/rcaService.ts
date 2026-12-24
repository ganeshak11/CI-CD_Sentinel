/**
 * rcaService.ts — Root Cause Analysis Engine
 *
 * Analyzes CI/CD log text to identify error patterns and classify failures.
 * Uses the pattern library from errorPatterns.ts (never hardcodes patterns).
 *
 * Key behavior:
 *  - Returns ErrorPattern[] ordered by confidence DESC
 *  - Deduplicates: only the highest-confidence match per pattern type is kept
 *  - Severity is determined by the pattern definition, not the log content
 */

import {
  ALL_PATTERNS,
  matchLine,
  PatternMatch,
} from '../utils/errorPatterns';
import { DeploymentWithRCA, ErrorPattern, RcaStatus } from '../types/deployment.types';

/**
 * Analyze log text and return detected error patterns ordered by confidence DESC.
 *
 * Algorithm:
 *  1. Split log text into individual lines
 *  2. For each line, test against all 8 pattern definitions
 *  3. For each pattern type, keep only the highest-confidence match
 *  4. Sort results by confidence DESC
 *
 * @param logText — the raw log text
 * @param changedPaths — files changed by the deployment, to link errors to
 * @returns Array of detected error patterns (without id/detectedAt — those are added by graphService)
 */
export function analyzeLog(
  logText: string,
  changedPaths: string[] = []
): Omit<ErrorPattern, 'id' | 'detectedAt'>[] {
  if (!logText || logText.trim().length === 0) {
    return [];
  }

  const lines = logText.split('\n');

  // Map: patternType → best match (highest confidence)
  const bestMatches = new Map<string, PatternMatch>();
  const matchedLines = new Map<string, number[]>();

  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue; // skip empty lines

    for (const pattern of ALL_PATTERNS) {
      const match = matchLine(line, pattern);
      if (match) {
        matchedLines.set(match.type, [...(matchedLines.get(match.type) ?? []), index]);
        const existing = bestMatches.get(match.type);
        // Keep the match with higher confidence, or replace if equal (latest line wins)
        if (!existing || match.confidence >= existing.confidence) {
          bestMatches.set(match.type, match);
        }
      }
    }
  }

  // Convert to ErrorPattern format (without id/detectedAt) and sort by confidence DESC
  const results: Omit<ErrorPattern, 'id' | 'detectedAt'>[] = [];

  for (const match of bestMatches.values()) {
    results.push({
      type: match.type as ErrorPattern['type'],
      message: match.message,
      severity: match.severity,
      confidence: match.confidence,
      count: matchedLines.get(match.type)!.length,
      relatedFiles: findRelatedFiles(lines, matchedLines.get(match.type)!, changedPaths),
    });
  }

  // Sort by confidence descending, then by severity priority
  results.sort((a, b) => {
    if (b.confidence !== a.confidence) {
      return b.confidence - a.confidence;
    }
    // Tie-breaker: critical > warning > info
    return severityRank(b.severity) - severityRank(a.severity);
  });

  return results;
}

/** Lines after an error that still belong to it (stack traces, code frames). */
const CONTEXT_LINES = 10;

/**
 * Changed files that the log mentions at, or just below, the matched lines.
 * Logs of a monorepo package show paths relative to that package, so the last
 * two path segments are enough to count as a mention.
 */
function findRelatedFiles(lines: string[], matched: number[], paths: string[]): string[] {
  if (!paths.length) return [];
  const context = new Set<string>();
  for (const index of matched) {
    for (const line of lines.slice(index, index + CONTEXT_LINES + 1)) context.add(line);
  }
  const text = [...context].join('\n');

  return paths.filter((path) => {
    const tail = path.split('/').slice(-2).join('/').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp(`(^|[^\\w.-])${tail}($|[^\\w-])`, 'm').test(text);
  });
}

const SUGGESTED_ACTIONS: Record<ErrorPattern['type'], string> = {
  build_failure: 'Check the imports and syntax of the changed files, and that new packages are in package.json.',
  test_failure: 'Run the failing test locally and compare it with the changed files.',
  oom_kill: 'Raise the memory limit, or look for a leak in the changed files.',
  timeout: 'Check that the service the job waits for is reachable, or raise the timeout.',
  missing_secret: 'Add the missing secret to the repository or environment settings on GitHub.',
  network_error: 'Check the host, port and connection URL in the deployment environment.',
  dependency_conflict: 'Align the conflicting package versions and update the lockfile.',
  lint_error: 'Run the linter locally and fix the reported lines.',
};

export interface RCASummary {
  status: RcaStatus | null; // null: nothing to analyze, the run did not fail
  confidence: number | null; // 0–100
  recommendation: 'rollback' | 'fix' | null;
  suggestedAction: string | null;
}

/** The error to act on: the most severe one, then the most certain. */
export function mainError(errors: ErrorPattern[]): ErrorPattern | undefined {
  return [...errors].sort(
    (a, b) => severityRank(b.severity) - severityRank(a.severity) || b.confidence - a.confidence
  )[0];
}

/** Condense an RCA into one recommendation, based on the most serious error. */
export function summarizeRCA(rca: DeploymentWithRCA): RCASummary {
  const top = mainError(rca.errorPatterns);
  // Deployments analyzed before rcaStatus existed have errors but no status
  const status = rca.deployment.rcaStatus ?? (top ? 'complete' : null);
  if (!top) return { status, confidence: null, recommendation: null, suggestedAction: null };

  return {
    status,
    confidence: Math.round(top.confidence * 100),
    recommendation: top.severity === 'critical' ? 'rollback' : 'fix',
    suggestedAction: SUGGESTED_ACTIONS[top.type] ?? null,
  };
}

/**
 * Numeric rank for severity sorting (higher = more severe).
 */
function severityRank(severity: string): number {
  switch (severity) {
    case 'critical':
      return 3;
    case 'warning':
      return 2;
    case 'info':
      return 1;
    default:
      return 0;
  }
}
