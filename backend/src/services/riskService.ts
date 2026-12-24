/**
 * riskService.ts — Deployment Risk Scoring
 *
 * Layer 1 (heuristic) looks only at the change itself, so it works on a fresh
 * install. Layer 2 (graph-enhanced) adds the service's own history once it has
 * at least 10 finished deployments.
 */

import * as graphService from './graphService';
import { RiskHistory } from './graphService';
import { Deployment, File, RiskLevel } from '../types/deployment.types';

export const LAYER_2_MIN_DEPLOYMENTS = 10;

const HIGH_RISK_PATHS: [string, RegExp][] = [
  ['auth', /(^|\/)auth\//i],
  ['config', /(^|\/)config\//i],
  ['database', /database/i],
  ['schema', /schema/i],
  ['migration', /migration/i],
  ['.env', /(^|\/)\.env/i],
];

export interface Risk {
  riskScore: number;
  riskLevel: RiskLevel;
  riskMethod: 'heuristic' | 'graph-enhanced';
  riskFactors: string[];
}

/** Score a deployment from 0.0 to 1.0. `startedAt` is judged in UTC. */
export function scoreRisk(files: File[], startedAt: string, history: RiskHistory): Risk {
  let score = 0;
  const riskFactors: string[] = [];
  const add = (points: number, factor: string) => {
    score += points;
    riskFactors.push(factor);
  };

  if (files.length) {
    add(Math.min(files.length * 0.02, 0.3), `${files.length} file${files.length === 1 ? '' : 's'} changed`);
  }

  const lines = files.reduce((sum, f) => sum + (f.additions ?? 0) + (f.deletions ?? 0), 0);
  if (lines > 200) add(0.15, `Large diff (${lines} lines)`);

  for (const [name, pattern] of HIGH_RISK_PATHS) {
    if (files.some((f) => pattern.test(f.path))) add(0.2, `Touches ${name} files`);
  }

  const date = new Date(startedAt);
  const day = date.getUTCDay();
  if (day === 5 && date.getUTCHours() >= 16) add(0.1, 'Friday evening deployment');
  if (day === 0 || day === 6) add(0.05, 'Weekend deployment');

  const useHistory = history.deployments >= LAYER_2_MIN_DEPLOYMENTS;
  if (useHistory) {
    for (const path of history.fragileFiles) add(0.1, `${path} was in several failed deployments`);
    if (history.recentFailure) add(0.1, 'This service failed recently');
  }

  const riskScore = Math.min(Math.round(score * 100) / 100, 1);
  return {
    riskScore,
    riskLevel: riskScore >= 0.7 ? 'high' : riskScore >= 0.3 ? 'medium' : 'low',
    riskMethod: useHistory ? 'graph-enhanced' : 'heuristic',
    riskFactors,
  };
}

/** Score a deployment and store the result on it. */
export async function assessDeployment(deployment: Deployment, files: File[]): Promise<Risk> {
  const history = await graphService.getRiskHistory(deployment, files.map((f) => f.path));
  const risk = scoreRisk(files, deployment.startedAt, history);
  await graphService.updateDeployment(deployment.id, { ...risk });
  return risk;
}
