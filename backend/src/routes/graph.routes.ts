/**
 * graph.routes.ts — data for the graph page (V3)
 *
 * GET /api/graph/service-dependencies  — services, what they depend on, and who
 *                                        is affected when one fails
 * GET /api/graph/deployment-chain/:id  — a service's deployments and rollbacks
 * GET /api/graph/failure-chain/:id     — from a deployment's changed files, over
 *                                        its errors, to its rollbacks
 */

import { Router } from 'express';
import {
  Dependency,
  getAllServices,
  getDependencies,
  getDependentServices,
  getDeploymentById,
  getDeployments,
  getDeploymentWithRCA,
  getRollbacks,
  getServiceById,
} from '../services/graphService';

const router = Router();

const DEFAULT_CHAIN_LENGTH = 15;
const MAX_CHAIN_LENGTH = 50;

/** Everything that depends on `id`, at any distance. Safe with cycles. */
export function affectedBy(id: string, dependencies: Dependency[]): string[] {
  const found = new Set<string>();
  const queue = [id];
  while (queue.length) {
    const current = queue.shift();
    for (const { serviceId, dependsOn } of dependencies) {
      if (dependsOn === current && serviceId !== id && !found.has(serviceId)) {
        found.add(serviceId);
        queue.push(serviceId);
      }
    }
  }
  return [...found];
}

router.get('/service-dependencies', async (_req, res) => {
  try {
    const [services, dependencies] = await Promise.all([getAllServices(), getDependencies()]);
    res.json({
      data: {
        services: services.map((s) => ({
          id: s.id,
          name: s.name,
          environment: s.environment,
          health: s.latestHealth?.status ?? null,
          affects: affectedBy(s.id, dependencies),
        })),
        dependencies,
      },
    });
  } catch (err) {
    console.error('[graph.routes] GET /service-dependencies error:', err);
    res.status(500).json({ error: 'Failed to load the service graph' });
  }
});

router.get('/deployment-chain/:id', async (req, res) => {
  try {
    const limit = Math.min(Math.max(parseInt(String(req.query.limit)) || DEFAULT_CHAIN_LENGTH, 1), MAX_CHAIN_LENGTH);
    const service = await getServiceById(req.params.id);
    if (!service) return res.status(404).json({ error: 'Service not found' });

    const [deployments, rollbacks] = await Promise.all([
      getDeployments(service.id, limit),
      getRollbacks(service.id),
    ]);
    res.json({
      data: {
        service: { id: service.id, name: service.name },
        deployments: deployments.reverse(), // oldest first, as a chain reads
        rollbacks,
      },
    });
  } catch (err) {
    console.error('[graph.routes] GET /deployment-chain/:id error:', err);
    res.status(500).json({ error: 'Failed to load the deployment chain' });
  }
});

router.get('/failure-chain/:id', async (req, res) => {
  try {
    const rca = await getDeploymentWithRCA(req.params.id);
    if (!rca) return res.status(404).json({ error: 'Deployment not found' });

    const { id, serviceId } = rca.deployment;
    const [all, affected] = await Promise.all([getRollbacks(serviceId), getDependentServices(serviceId)]);
    const rollbacks = await Promise.all(
      all
        .filter((r) => r.deploymentId === id)
        .map(async (r) => ({ ...r, target: await getDeploymentById(r.targetDeploymentId) }))
    );
    res.json({
      data: { ...rca, rollbacks, affectedServices: affected.map((s) => ({ id: s.id, name: s.name })) },
    });
  } catch (err) {
    console.error('[graph.routes] GET /failure-chain/:id error:', err);
    res.status(500).json({ error: 'Failed to load the failure chain' });
  }
});

export default router;
