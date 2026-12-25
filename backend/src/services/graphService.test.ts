import neo4j from 'neo4j-driver';
import { v4 as uuidv4 } from 'uuid';
import {
  createService,
  findServicesByRepo,
  bulkCreateServices,
  createDeployment,
  createHealthCheck,
  getHealthHistory,
  createErrorPattern,
  createFileChange,
  getLastHealthyDeployment,
  createRollback,
  getDeploymentWithRCA,
  getDeploymentChain,
} from './graphService';
import { driver, executeQuery } from '../db/index';

jest.mock('../db/index', () => ({
  driver: {
    session: jest.fn(),
    verifyConnectivity: jest.fn(),
    close: jest.fn(),
  },
  executeQuery: jest.fn(),
}));

jest.mock('uuid', () => ({
  v4: jest.fn(),
}));

describe('Graph Service', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  describe('createService', () => {
    it('should create a service successfully', async () => {
      (uuidv4 as jest.Mock).mockReturnValue('mock-uuid-123');
      const mockResult = {
        records: [
          {
            get: jest.fn().mockReturnValue({
              properties: { id: 'mock-uuid-123', name: 'test-service' },
            }),
          },
        ],
      };
      (executeQuery as jest.Mock).mockResolvedValue(mockResult);

      const result = await createService({
        name: 'test-service',
        repoUrl: 'org/repo',
        healthEndpoint: 'http://health',
      });

      expect(executeQuery).toHaveBeenCalledTimes(1);
      expect(result).toEqual({ id: 'mock-uuid-123', name: 'test-service' });
    });

    it('should create a service with dependencies', async () => {
      (uuidv4 as jest.Mock).mockReturnValue('mock-uuid-123');
      const mockResult = {
        records: [
          {
            get: jest.fn().mockReturnValue({
              properties: { id: 'mock-uuid-123', name: 'test-service' },
            }),
          },
        ],
      };
      (executeQuery as jest.Mock).mockResolvedValue(mockResult);

      const result = await createService({
        name: 'test-service',
        repoUrl: 'org/repo',
        healthEndpoint: 'http://health',
        dependencies: ['dep-1', 'dep-2'],
      });

      expect(executeQuery).toHaveBeenCalledTimes(3);
      expect(result).toEqual({ id: 'mock-uuid-123', name: 'test-service' });
    });
  });

  describe('findServicesByRepo', () => {
    it('should return services by repo full name', async () => {
      const mockResult = {
        records: [
          { get: jest.fn().mockReturnValue({ properties: { id: '1', name: 's1' } }) },
          { get: jest.fn().mockReturnValue({ properties: { id: '2', name: 's2' } }) },
        ],
      };
      (executeQuery as jest.Mock).mockResolvedValue(mockResult);

      const result = await findServicesByRepo('org/repo');

      expect(executeQuery).toHaveBeenCalledWith(expect.any(String), { repoFullName: 'org/repo' });
      expect(result).toHaveLength(2);
      expect(result[0]).toEqual({ id: '1', name: 's1' });
    });
  });

  describe('bulkCreateServices', () => {
    it('counts what it saved and reports missing dependencies', async () => {
      const rows = (list: object[]) => ({ records: list.map((o: any) => ({ get: (k: string) => o[k] })) });
      const run = jest.fn()
        .mockResolvedValueOnce(rows([{ isNew: true }, { isNew: false }]))
        .mockResolvedValueOnce(rows([
          { service: 'a', dependency: 'b', found: true }, { service: 'a', dependency: 'nope', found: false },
        ]));
      const session = { executeWrite: jest.fn((work) => work({ run })), close: jest.fn() };
      (driver.session as jest.Mock).mockReturnValue(session);

      const base = { repo: 'org/repo', health_url: 'http://health' };
      await expect(bulkCreateServices([
        { ...base, name: 'a', dependencies: ['b', 'nope'] }, { ...base, name: 'b' },
      ])).resolves.toEqual({
        created: 1, updated: 1, dependenciesLinked: 1,
        errors: [{ service: 'a', error: 'Dependency nope is not a registered service' }],
      });
      expect(session.close).toHaveBeenCalledTimes(1);
    });
  });

  describe('createDeployment', () => {
    const baseInput = {
      workflowRunId: 42,
      workflowName: 'CI',
      branch: 'main',
      status: 'completed' as const,
      conclusion: 'success' as const,
      triggeredBy: 'tester',
      startedAt: '2026-01-01T00:00:00.000Z',
      completedAt: '2026-01-01T00:01:00.000Z',
      commitSha: 'abc',
    };

    beforeEach(() => {
      (uuidv4 as jest.Mock).mockReturnValue('mock-uuid-dep');
      (executeQuery as jest.Mock).mockResolvedValue({
        records: [{ get: jest.fn().mockReturnValue({ properties: { id: 'mock-uuid-dep' } }) }],
      });
    });

    it('merges on workflowRunId AND serviceId so monorepo services get separate deployments', async () => {
      await createDeployment({ ...baseInput, serviceId: 'svc-a' });
      await createDeployment({ ...baseInput, serviceId: 'svc-b' });

      const [queryA, paramsA] = (executeQuery as jest.Mock).mock.calls[0];
      const [, paramsB] = (executeQuery as jest.Mock).mock.calls[1];

      expect(queryA).toMatch(
        /MERGE \(d:Deployment \{ workflowRunId: \$workflowRunId, serviceId: \$serviceId \}\)/
      );
      expect(paramsA.serviceId).toBe('svc-a');
      expect(paramsB.serviceId).toBe('svc-b');
      expect(paramsA.workflowRunId.toNumber()).toBe(42);
    });

    it('computes duration in seconds', async () => {
      await createDeployment({ ...baseInput, serviceId: 'svc-a' });
      const [, params] = (executeQuery as jest.Mock).mock.calls[0];
      expect(params.duration.toNumber()).toBe(60);
    });
  });

  describe('HealthCheck functions', () => {
    it('should create a health check record', async () => {
      const mockResult = {
        records: [
          {
            get: jest.fn().mockReturnValue({
              properties: {
                id: 'health-1',
                serviceId: 'svc-1',
                status: 'healthy',
                statusCode: 200,
                responseTimeMs: 123,
                error: null,
                checkedAt: '2026-06-06T00:00:00.000Z',
              },
            }),
          },
        ],
      };
      (executeQuery as jest.Mock).mockResolvedValue(mockResult);

      const result = await createHealthCheck('svc-1', 'healthy', 200, 123, null);

      expect(executeQuery).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
        serviceId: 'svc-1',
        status: 'healthy',
        statusCode: neo4j.int(200),
      }));
      expect(result).toEqual({
        id: 'health-1',
        serviceId: 'svc-1',
        status: 'healthy',
        statusCode: 200,
        responseTimeMs: 123,
        error: null,
        checkedAt: '2026-06-06T00:00:00.000Z',
      });
    });

    it('should return health history for a service', async () => {
      const mockResult = {
        records: [
          { get: jest.fn().mockReturnValue({ properties: { id: 'health-1', serviceId: 'svc-1' } }) },
          { get: jest.fn().mockReturnValue({ properties: { id: 'health-2', serviceId: 'svc-1' } }) },
        ],
      };
      (executeQuery as jest.Mock).mockResolvedValue(mockResult);

      const result = await getHealthHistory('svc-1', 10);

      expect(executeQuery).toHaveBeenCalledWith(expect.any(String), { serviceId: 'svc-1', limit: 10 });
      expect(result).toHaveLength(2);
      expect(result[0]).toEqual({ id: 'health-1', serviceId: 'svc-1' });
    });
  });

  describe('V2: Graph Intelligence Queries', () => {
    it('should create an error pattern', async () => {
      (uuidv4 as jest.Mock).mockReturnValue('mock-uuid-error');
      const mockResult = {
        records: [
          {
            get: jest.fn().mockReturnValue({
              properties: { id: 'mock-uuid-error', type: 'oom_kill', message: 'Out of memory' },
            }),
          },
        ],
      };
      (executeQuery as jest.Mock).mockResolvedValue(mockResult);

      const result = await createErrorPattern('dep-123', {
        type: 'oom_kill',
        message: 'Out of memory',
        severity: 'critical',
        confidence: 0.9,
      });

      expect(executeQuery).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
        deploymentId: 'dep-123',
        type: 'oom_kill',
        severity: 'critical',
      }));
      expect(result).toEqual({ id: 'mock-uuid-error', type: 'oom_kill', message: 'Out of memory' });
    });

    it('should create a file change', async () => {
      const mockResult = {
        records: [
          {
            get: jest.fn().mockReturnValue({ path: 'src/index.ts', changeType: 'modified' }),
          },
        ],
      };
      (executeQuery as jest.Mock).mockResolvedValue(mockResult);

      const result = await createFileChange('commit-sha-123', 'src/index.ts', 'modified');

      expect(executeQuery).toHaveBeenCalledWith(expect.any(String), {
        commitSha: 'commit-sha-123',
        filePath: 'src/index.ts',
        changeType: 'modified',
        additions: null,
        deletions: null,
      });
      expect(result).toEqual({ path: 'src/index.ts', changeType: 'modified' });
    });

    it('should get the last healthy deployment', async () => {
      const mockResult = {
        records: [
          {
            get: jest.fn().mockReturnValue({
              properties: { id: 'dep-456', conclusion: 'success' },
            }),
          },
        ],
      };
      (executeQuery as jest.Mock).mockResolvedValue(mockResult);

      const result = await getLastHealthyDeployment('svc-123');

      expect(executeQuery).toHaveBeenCalledWith(expect.any(String), { serviceId: 'svc-123' });
      expect(result).toEqual({ id: 'dep-456', conclusion: 'success' });
    });

    it('should return null if no healthy deployment found', async () => {
      (executeQuery as jest.Mock).mockResolvedValue({ records: [] });
      const result = await getLastHealthyDeployment('svc-123');
      expect(result).toBeNull();
    });

    it('should create a rollback', async () => {
      (uuidv4 as jest.Mock).mockReturnValue('mock-uuid-rollback');
      const mockResult = {
        records: [
          {
            get: jest.fn().mockReturnValue({
              properties: { id: 'mock-uuid-rollback', targetDeploymentId: 'dep-123', trigger: 'manual' },
            }),
          },
        ],
      };
      (executeQuery as jest.Mock).mockResolvedValue(mockResult);

      const result = await createRollback({
        deploymentId: 'dep-456',
        targetDeploymentId: 'dep-123',
        trigger: 'manual',
        strategy: 'rerun',
        status: 'failed',
      });

      expect(executeQuery).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({
        deploymentId: 'dep-456',
        targetDeploymentId: 'dep-123',
        trigger: 'manual',
        strategy: 'rerun',
        status: 'failed',
      }));
      expect(result).toEqual({ id: 'mock-uuid-rollback', targetDeploymentId: 'dep-123', trigger: 'manual' });
    });

    it('should get a deployment with RCA', async () => {
      const mockResult = {
        records: [
          {
            get: jest.fn().mockImplementation((key: string) => {
              if (key === 'd') return { properties: { id: 'dep-123' } };
              if (key === 'commit') return { properties: { sha: 'abc' } };
              if (key === 'errorPatterns') return [{ type: 'timeout', confidence: 0.6 }, { type: 'oom_kill', confidence: 0.9 }];
              if (key === 'changedFiles') return [{ path: 'src/main.ts', changeType: 'added' }];
              return null;
            }),
          },
        ],
      };
      (executeQuery as jest.Mock).mockResolvedValue(mockResult);

      const result = await getDeploymentWithRCA('dep-123');

      expect(executeQuery).toHaveBeenCalledWith(expect.any(String), { deploymentId: 'dep-123' });
      expect(result).toEqual({
        deployment: { id: 'dep-123' },
        commit: { sha: 'abc' },
        errorPatterns: [{ type: 'oom_kill', confidence: 0.9 }, { type: 'timeout', confidence: 0.6 }],
        changedFiles: [{ path: 'src/main.ts', changeType: 'added' }],
      });
    });

    it('should get deployment chain', async () => {
      const mockResult = {
        records: [
          { get: jest.fn().mockReturnValue({ properties: { id: 'dep-1' } }) },
          { get: jest.fn().mockReturnValue({ properties: { id: 'dep-2' } }) },
        ],
      };
      (executeQuery as jest.Mock).mockResolvedValue(mockResult);

      const result = await getDeploymentChain('svc-1', 5);

      expect(executeQuery).toHaveBeenCalledWith(expect.any(String), { serviceId: 'svc-1', limit: 5 });
      expect(result).toHaveLength(2);
      expect(result[0]).toEqual({ id: 'dep-1' });
    });
  });
});
