import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { readFileSync } from 'node:fs';
import { checkRenderReadiness, READ_RENDER_RELEASE, RENDER_IMAGE_REVISION_FILE } from './config/render-main-release';

@Injectable()
export class AppService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  getData(): { message: string } {
    return { message: 'Hello API' };
  }

  async getHealth(): Promise<{ status: 'ok'; environment: string; database: 'up'; revision?: string; seedMarker?: string }> {
    const healthy = { status: 'ok', environment: process.env.NODE_ENV ?? 'development', database: 'up' } as const;
    try {
      if (process.env.ALEGRIA_RENDER_MAIN_TEST !== undefined) {
        if (process.env.ALEGRIA_RENDER_MAIN_TEST !== 'closed-auth-v1' ||
            Object.keys(process.env).some(key => key.startsWith('NEON_AUTH_'))) throw new Error();
        return { ...healthy, ...checkRenderReadiness({
          built: readFileSync(RENDER_IMAGE_REVISION_FILE, 'utf8').trim(),
          expectedSource: process.env.ALEGRIA_RENDER_MAIN_SOURCE ?? '',
          expectedMarker: process.env.ALEGRIA_RENDER_MAIN_SEED_MARKER ?? '',
          expectedDb: process.env.ALEGRIA_RENDER_MAIN_DATABASE ?? '',
          expectedBranch: process.env.ALEGRIA_RENDER_MAIN_BRANCH ?? '',
          expectedEndpoint: process.env.ALEGRIA_RENDER_MAIN_ENDPOINT ?? '',
          rows: await this.dataSource.query(READ_RENDER_RELEASE),
        }) };
      }
      await this.dataSource.query('SELECT 1');
      return healthy;
    } catch {
      throw new ServiceUnavailableException(process.env.ALEGRIA_RENDER_MAIN_TEST === undefined
        ? 'Database connection is unavailable.' : 'Database generation is unavailable.');
    }
  }
}
