import { INestApplication } from '@nestjs/common';
import * as compression from 'compression';

/**
 * Settings shared by the real server (main.ts) and the end-to-end tests, so tests exercise what production runs.
 *
 * Compression: JSON compresses ~15x (measured: the 500-employee list is 200 KB raw, 12 KB gzipped), which is the
 * difference between ~400 ms and ~100 ms on a typical 4G connection. Only responses of 1 KB or more are compressed.
 */
export function configureApp(app: INestApplication): void {
  app.use(compression({ threshold: 1024 }));
}
