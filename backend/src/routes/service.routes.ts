/**
 * service.routes.ts
 *
 * REST endpoints for the Service Registry.
 *
 * GET  /api/services           — list all tracked services
 * GET  /api/services/discover  — GitHub repositories that could be added
 * GET  /api/services/:id       — single service + latest deployment & health
 * POST /api/services           — register a new service
 * POST /api/services/import    — bulk import from sentinel-services.yml
 * PUT  /api/services/:id/dependencies — replace what it depends on
 * DELETE /api/services/:id     — remove a service
 */

import { Router, Request, Response } from 'express';
import multer from 'multer';
import yaml from 'js-yaml';
import { z } from 'zod';
import {
  createService,
  getAllServices,
  getServiceById,
  bulkCreateServices,
  deleteService,
  setDependencies,
} from '../services/graphService';
import { listRepositories } from '../services/github.service';
import { BulkServiceConfig } from '../types/deployment.types';

const router = Router();

// Multer config — store uploaded YAML in memory (small files only)
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024 } });

// ─── Validation Schemas ──────────────────────────────────────────────────────

const createServiceSchema = z.object({
  name: z.string().min(1, 'Service name is required'),
  repoUrl: z
    .string()
    .min(1, 'Repository URL is required')
    .regex(/^[^/]+\/[^/]+$/, 'Must be in org/repo format (e.g. "ganeshak11/CI-CD_Sentinel")'),
  healthEndpoint: z.string().url('Health endpoint must be a valid URL'),
  environment: z.enum(['production', 'staging', 'development']).optional(),
  pathFilter: z.string().optional(),
  dependencies: z.array(z.string()).optional(),
  rollbackStrategy: z.enum(['rerun', 'workflow_dispatch']).optional(),
});

const bulkServiceSchema = z.object({
  services: z.array(
    z.object({
      name: z.string().min(1),
      repo: z.string().min(1).regex(/^[^/]+\/[^/]+$/),
      health_url: z.string().url(),
      environment: z.string().optional(),
      path_filter: z.string().optional(),
      dependencies: z.array(z.string()).optional(),
      rollback_strategy: z.enum(['rerun', 'workflow_dispatch']).optional(),
    })
  ),
});

// ─── GET /api/services ───────────────────────────────────────────────────────

router.get('/', async (_req: Request, res: Response) => {
  try {
    const services = await getAllServices();
    res.json({ data: services, count: services.length });
  } catch (err) {
    console.error('[service.routes] GET /services error:', err);
    res.status(500).json({ error: 'Failed to fetch services' });
  }
});

// ─── GET /api/services/discover ──────────────────────────────────────────────

router.get('/discover', async (_req: Request, res: Response) => {
  if (!process.env.GITHUB_TOKEN) {
    return res.status(503).json({ error: 'GITHUB_TOKEN is not set, so repositories cannot be listed' });
  }
  try {
    const [repositories, services] = await Promise.all([listRepositories(), getAllServices()]);
    const tracked = new Set(services.map((s) => s.repoUrl.toLowerCase()));
    res.json({
      data: repositories.map((r) => ({ ...r, tracked: tracked.has(r.fullName.toLowerCase()) })),
    });
  } catch (err) {
    console.error('[service.routes] GET /services/discover error:', err instanceof Error ? err.message : err);
    res.status(502).json({ error: 'GitHub did not return the list of repositories. Try again.' });
  }
});

// ─── GET /api/services/:id ───────────────────────────────────────────────────

router.get('/:id', async (req: Request, res: Response) => {
  try {
    const service = await getServiceById(req.params.id);
    if (!service) {
      return res.status(404).json({ error: 'Service not found' });
    }
    res.json({ data: service });
  } catch (err) {
    console.error('[service.routes] GET /services/:id error:', err);
    res.status(500).json({ error: 'Failed to fetch service' });
  }
});

// ─── POST /api/services ──────────────────────────────────────────────────────

router.post('/', async (req: Request, res: Response) => {
  try {
    const parsed = createServiceSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Validation failed',
        details: parsed.error.flatten().fieldErrors,
      });
    }

    const service = await createService(parsed.data);
    res.status(201).json({ data: service });
  } catch (err) {
    console.error('[service.routes] POST /services error:', err);
    res.status(500).json({ error: 'Failed to create service' });
  }
});

// ─── POST /api/services/import ───────────────────────────────────────────────

router.post('/import', upload.single('file'), async (req: Request, res: Response) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded. Send a YAML file in the "file" field.' });
    }

    // Parse YAML from the uploaded buffer
    const yamlContent = req.file.buffer.toString('utf8');
    let parsed: unknown;
    try {
      parsed = yaml.load(yamlContent);
    } catch (yamlErr: any) {
      return res.status(400).json({ error: `Invalid YAML: ${yamlErr.message}` });
    }

    // Validate structure
    const validated = bulkServiceSchema.safeParse(parsed);
    if (!validated.success) {
      return res.status(400).json({
        error: 'YAML validation failed',
        details: validated.error.flatten().fieldErrors,
      });
    }

    const result = await bulkCreateServices(validated.data.services as BulkServiceConfig[]);

    res.status(201).json({
      message: 'Bulk import completed',
      ...result,
    });
  } catch (err) {
    console.error('[service.routes] POST /services/import error:', err);
    res.status(500).json({ error: 'Failed to import services' });
  }
});

// ─── PUT /api/services/:id/dependencies ──────────────────────────────────────

const dependenciesSchema = z.object({ dependsOn: z.array(z.string()).max(200) });

router.put('/:id/dependencies', async (req: Request, res: Response) => {
  const parsed = dependenciesSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'dependsOn must be a list of service ids' });
  }
  try {
    const dependsOn = await setDependencies(req.params.id, parsed.data.dependsOn);
    if (!dependsOn) return res.status(404).json({ error: 'Service not found' });
    res.json({ data: { dependsOn } });
  } catch (err) {
    console.error('[service.routes] PUT /services/:id/dependencies error:', err);
    res.status(500).json({ error: 'Failed to save the dependencies' });
  }
});

// ─── DELETE /api/services/:id ────────────────────────────────────────────────

router.delete('/:id', async (req: Request, res: Response) => {
  try {
    const deleted = await deleteService(req.params.id);
    if (!deleted) {
      return res.status(404).json({ error: 'Service not found' });
    }
    res.json({ message: 'Service deleted' });
  } catch (err) {
    console.error('[service.routes] DELETE /services/:id error:', err);
    res.status(500).json({ error: 'Failed to delete service' });
  }
});

export default router;
