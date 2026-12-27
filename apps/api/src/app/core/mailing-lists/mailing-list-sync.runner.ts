import {
  Injectable,
  Logger,
  type OnApplicationBootstrap,
  type OnModuleDestroy,
} from '@nestjs/common';
import { MailingListsService } from './mailing-lists.service';

const DEFAULT_INTERVAL_SECONDS = 60;
const MINIMUM_INTERVAL_SECONDS = 15;

/**
 * Boucle de synchronisation dans le processus API.
 *
 * Elle tourne dans l'API parce que le noyau Mailman n'est joignable que depuis le réseau
 * interne du serveur : un runner externe devrait passer par SSH ou un tunnel, ce que la règle
 * d'Emmanuel interdit. Rien ne démarre sans `ALEGRIA_MAILMAN_SYNC_ENABLED=true`.
 */
@Injectable()
export class MailingListSyncRunner implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(MailingListSyncRunner.name);
  private timer?: ReturnType<typeof setInterval>;

  constructor(private readonly mailingLists: MailingListsService) {}

  /** Rattrapage au démarrage : un redémarrage ne doit pas laisser une liste muette. */
  async onApplicationBootstrap(): Promise<void> {
    if (!this.enabled()) return;
    await this.pass();
    this.timer = setInterval(() => void this.pass(), this.intervalSeconds() * 1000);
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = undefined;
  }

  private enabled(): boolean {
    return process.env.ALEGRIA_MAILMAN_SYNC_ENABLED === 'true';
  }

  private intervalSeconds(): number {
    const configured = Number(process.env.ALEGRIA_MAILMAN_SYNC_INTERVAL_SECONDS);
    return Number.isFinite(configured) && configured >= MINIMUM_INTERVAL_SECONDS
      ? configured
      : DEFAULT_INTERVAL_SECONDS;
  }

  private async pass(): Promise<void> {
    try {
      await this.mailingLists.runSyncPass();
    } catch {
      // Un passage raté ne tue pas la boucle : le battement restera en échec et l'écran le dira.
      this.logger.warn('Passage de synchronisation des listes en échec');
    }
  }
}
