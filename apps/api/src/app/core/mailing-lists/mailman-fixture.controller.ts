import {
  Controller, ForbiddenException, Get, Header, HttpCode, Inject, NotFoundException, Post, Req,
  ServiceUnavailableException, UseGuards,
} from '@nestjs/common';
import { ApiExcludeController } from '@nestjs/swagger';
import type { Request } from 'express';
import { createConnection } from 'node:net';
import { AuthTokenGuard } from '../auth/auth-token.guard';
import { RoleGuard } from '../auth/role.guard';
import { Roles } from '../auth/roles.decorator';

export const MAILMAN_FIXTURE_SOCKET = Symbol('MAILMAN_FIXTURE_SOCKET');
export const MAILMAN_FIXTURE_SOCKET_PATH = '/run/alegria-mailman-rehearsal/fixture.sock';
const states = ['ready', 'running', 'passed', 'failed'] as const;
type State = typeof states[number];
type RequestWithUser = Pick<Request, 'headers' | 'method' | 'body'> & { user?: { id: number } };

export function fixtureAccess(req: RequestWithUser, env = process.env, now = Date.now()) {
  const origin = env.ALEGRIA_OVH_MAILMAN_FIXTURE_ORIGIN;
  const operator = Number(env.ALEGRIA_OVH_MAILMAN_FIXTURE_OPERATOR);
  const expiry = Date.parse(env.ALEGRIA_OVH_MAILMAN_FIXTURE_EXPIRES ?? '');
  if (env.ALEGRIA_OVH_MAILMAN_FIXTURE !== 'true' || env.RENDER_SERVICE_NAME || env.PREVIEW_DEPLOYMENT === 'true' ||
      env.NEON_AUTH_DURABLE_CANARY === 'true' || env.FAMILY_MAIL_PROVIDER !== 'disabled' ||
      !origin || !/^https:\/\/mailman-recette\.[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(origin) ||
      env.NEON_AUTH_APP_ORIGIN !== origin || req.headers.host !== origin.slice(8) ||
      !Number.isSafeInteger(operator) || operator <= 0 || !Number.isFinite(expiry) ||
      expiry <= now || expiry - now > 4 * 60 * 60 * 1000) throw new NotFoundException();
  if (req.user?.id !== operator ||
      (req.method === 'POST' && (req.headers.origin !== origin || req.headers['transfer-encoding'] ||
        ![undefined, '0'].includes(req.headers['content-length']) || req.body && Object.keys(req.body).length))) {
    throw new ForbiddenException();
  }
}

export function fixtureCommand(command: 'status' | 'run', path: string): Promise<State> {
  return new Promise((resolve, reject) => {
    const socket = createConnection(path);
    let reply = '';
    const fail = () => {
      socket.destroy();
      reject(new ServiceUnavailableException('La recette fictive est indisponible.'));
    };
    const deadline = setTimeout(fail, 1500);
    socket.on('connect', () => socket.end(command + '\n'));
    socket.on('data', (bytes: Buffer) => {
      if (reply.length + bytes.length > 16) { fail(); return; }
      reply += bytes.toString('ascii');
    });
    socket.on('end', () => {
      if (!reply.endsWith('\n') || !(states as readonly string[]).includes(reply.slice(0, -1))) { fail(); return; }
      resolve(reply.slice(0, -1) as State);
    });
    socket.on('error', fail);
    socket.on('close', () => clearTimeout(deadline));
  });
}

@ApiExcludeController()
@Controller('mailman-recette')
@UseGuards(AuthTokenGuard, RoleGuard)
@Roles('ADMIN')
export class MailmanFixtureController {
  constructor(@Inject(MAILMAN_FIXTURE_SOCKET) private readonly socketPath: string) {}
  @Get()
  @Header('Cache-Control', 'private, no-store')
  async status(@Req() req: RequestWithUser) {
    fixtureAccess(req);
    return { state: await fixtureCommand('status', this.socketPath) };
  }

  @Post()
  @HttpCode(202)
  @Header('Cache-Control', 'private, no-store')
  async run(@Req() req: RequestWithUser) {
    fixtureAccess(req);
    return { state: await fixtureCommand('run', this.socketPath) };
  }
}
