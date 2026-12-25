/**
 * deployment.routes.ts
 *
 * REST endpoints for deployment history, detail, RCA, logs, and rollback.
 *
 * GET /api/deployments           — paginated deployment list
 * GET /api/deployments/:id       — single deployment + commit detail
 * GET /api/deployments/:id/rca   — deployment RCA analysis (V2)
 * GET /api/deployments/:id/logs  — cached workflow run logs (V2)
 * GET /api/deployments/:id/compare/:prevId   — side-by-side comparison (V2)
 * GET /api/deployments/:id/rollback-preview — rollback target, dependents, risk (V2)
 * POST /api/deployments/:id/rollback        — trigger manual rollback (V2)
 * POST /api/deployments/:id/redeploy        — re-run the same deployment (V2)
 */

import { Router, Response } from 'express';
import { getDeployments, getDeploymentById, getDeploymentWithRCA } from '../services/graphService';
import { getCachedLogs } from '../services/logFetchJob';
import * as rollbackService from '../services/rollbackService';
import { compareDeployments } from '../services/compareService';
import { summarizeRCA } from '../services/rcaService';

const router = Router();

// GET /api/deployments?serviceId=xxx&limit=50&offset=0&failed=true
router.get('/', async (req, res) => {
  try {
    const { serviceId, limit, offset, failed } = req.query;
    const deployments = await getDeployments(
      serviceId as string | undefined,
      limit ? parseInt(limit as string) : 50,
      offset ? parseInt(offset as string) : 0,
      failed === 'true'
    );
    res.json({ data: deployments, count: deployments.length });
  } catch (err) {
    console.error('[deployment.routes] GET /deployments error:', err);
    res.status(500).json({ error: 'Failed to fetch deployments' });
  }
});

// GET /api/deployments/:id
router.get('/:id', async (req, res) => {
  try {
    const deployment = await getDeploymentById(req.params.id);
    if (!deployment) {
      return res.status(404).json({ error: 'Deployment not found' });
    }
    res.json({ data: deployment });
  } catch (err) {
    console.error('[deployment.routes] GET /deployments/:id error:', err);
    res.status(500).json({ error: 'Failed to fetch deployment' });
  }
});

// GET /api/deployments/:id/rca — V2: Root Cause Analysis
router.get('/:id/rca', async (req, res) => {
  try {
    const result = await getDeploymentWithRCA(req.params.id);
    if (!result) {
      return res.status(404).json({ error: 'Deployment not found' });
    }
    res.json({ data: { ...result, summary: summarizeRCA(result) } });
  } catch (err) {
    console.error('[deployment.routes] GET /deployments/:id/rca error:', err);
    res.status(500).json({ error: 'Failed to fetch RCA data' });
  }
});

// GET /api/deployments/:id/logs — V2: Cached Workflow Logs
router.get('/:id/logs', async (req, res) => {
  try {
    // First get the deployment to find the workflowRunId
    const deployment = await getDeploymentById(req.params.id);
    if (!deployment) {
      return res.status(404).json({ error: 'Deployment not found' });
    }

    const workflowRunId = deployment.workflowRunId;
    const logText = await getCachedLogs(
      typeof workflowRunId === 'object' && 'toNumber' in workflowRunId
        ? (workflowRunId as any).toNumber()
        : workflowRunId
    );

    if (!logText) {
      return res.json({ data: { lines: [], message: 'No cached logs available. Logs expire after 1 hour.' } });
    }

    const lines = logText.split('\n').filter((line: string) => line.trim().length > 0);
    res.json({ data: { lines, count: lines.length } });
  } catch (err) {
    console.error('[deployment.routes] GET /deployments/:id/logs error:', err);
    res.status(500).json({ error: 'Failed to fetch logs' });
  }
});

// Expected failures carry their own status; anything else is a 500
function sendRollbackError(res: Response, action: string, err: unknown) {
  if (err instanceof rollbackService.RollbackError) {
    return res.status(err.statusCode).json({ error: err.message });
  }
  console.error(`[deployment.routes] ${action} error:`, err);
  return res.status(500).json({ error: `Failed to ${action}` });
}

// GET /api/deployments/:id/compare/:prevId — V2. prevId may be 'last-working'
router.get('/:id/compare/:prevId', async (req, res) => {
  try {
    res.json({ data: await compareDeployments(req.params.id, req.params.prevId) });
  } catch (err) {
    sendRollbackError(res, 'compare deployments', err);
  }
});

// GET /api/deployments/:id/rollback-preview — V2: target, dependents, risk
router.get('/:id/rollback-preview', async (req, res) => {
  try {
    res.json({ data: await rollbackService.getRollbackPreview(req.params.id) });
  } catch (err) {
    sendRollbackError(res, 'generate rollback preview', err);
  }
});

// POST /api/deployments/:id/rollback — V2: restore the previous healthy deployment
router.post('/:id/rollback', async (req, res) => {
  try {
    const rollback = await rollbackService.triggerManualRollback(
      req.params.id, `Requested by ${res.locals.user.login}`
    );
    if (rollback.status === 'failed') {
      return res.status(502).json({ error: 'The rollback could not be started on GitHub. Try again.', data: rollback });
    }
    res.json({ data: rollback, message: 'Rollback triggered successfully' });
  } catch (err) {
    sendRollbackError(res, 'trigger rollback', err);
  }
});

// POST /api/deployments/:id/redeploy — V2: re-run the exact same workflow run
router.post('/:id/redeploy', async (req, res) => {
  try {
    const redeploy = await rollbackService.triggerRedeploy(req.params.id);
    res.json({ data: redeploy, message: 'Redeploy triggered successfully' });
  } catch (err) {
    sendRollbackError(res, 'redeploy', err);
  }
});

export default router;
