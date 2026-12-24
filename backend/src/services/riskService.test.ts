jest.mock('./graphService');
import { scoreRisk } from './riskService';

const none = { deployments: 0, recentFailure: false, fragileFiles: [] };
const file = (path: string, additions = 1) => ({ path, changeType: 'modified' as const, additions, deletions: 0 });
const TUESDAY = '2026-01-06T12:00:00Z';

describe('scoreRisk', () => {
  it('rates a small change low', () => {
    expect(scoreRisk([file('src/a.ts')], TUESDAY, none)).toEqual({
      riskScore: 0.02, riskLevel: 'low', riskMethod: 'heuristic', riskFactors: ['1 file(s) changed'],
    });
  });

  it('adds up size, sensitive paths and timing, and stops at 1', () => {
    const files = [file('src/auth/login.ts', 201), file('config/app.ts')];
    expect(scoreRisk(files, '2026-01-09T17:00:00Z', none)).toMatchObject({ riskScore: 0.69, riskLevel: 'medium' });
    const many = [...files, ...Array.from({ length: 50 }, (_, i) => file(`db/migration/database-schema-${i}.ts`))];
    expect(scoreRisk(many, TUESDAY, none)).toMatchObject({ riskScore: 1, riskLevel: 'high' });
  });

  it('uses the history only from 10 deployments on', () => {
    const history = { deployments: 9, recentFailure: true, fragileFiles: ['src/a.ts'] };
    expect(scoreRisk([file('src/a.ts')], TUESDAY, history)).toMatchObject({ riskScore: 0.02, riskMethod: 'heuristic' });
    expect(scoreRisk([file('src/a.ts')], TUESDAY, { ...history, deployments: 10 })).toMatchObject({
      riskScore: 0.22, riskMethod: 'graph-enhanced',
    });
  });
});
