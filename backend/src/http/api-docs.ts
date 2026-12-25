import { Router } from 'express';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import swaggerUi from 'swagger-ui-express';
import { parse } from 'yaml';

const CONTRACT = join(import.meta.dirname, '../../../docs/api/openapi.yaml');

/** Serves the committed contract as a file and as a page. */
export function apiDocs(): Router {
  const contract = readFileSync(CONTRACT, 'utf8');
  const router = Router();
  router.get('/openapi.yaml', (_request, response) => {
    response.type('application/yaml').send(contract);
  });
  router.use('/docs', swaggerUi.serve, swaggerUi.setup(parse(contract) as object));
  return router;
}
