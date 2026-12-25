import {
  applyDecorators,
  type CallHandler,
  type ExecutionContext,
  Inject,
  Injectable,
  Logger,
  type NestInterceptor,
  Optional,
  SetMetadata,
  UseInterceptors,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { concatMap } from 'rxjs';

export type VolunteerMailingMutation = 'team-structure' | 'membership';
export const VOLUNTEER_MAILING_MUTATION_PUBLISHER = Symbol('VOLUNTEER_MAILING_MUTATION_PUBLISHER');
const mutationMetadata = Symbol('volunteer-mailing-mutation');

export interface VolunteerMailingMutationPublisher {
  /** Mark the organization dirty; only admit a notification here, never call Mailman inline. */
  markDirty(mutation: VolunteerMailingMutation): void | Promise<void>;
}

/** No publisher is registered in the app: these hooks are disabled by default. */
@Injectable()
export class VolunteerMailingMutationInterceptor implements NestInterceptor {
  private readonly logger = new Logger(VolunteerMailingMutationInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    @Optional()
    @Inject(VOLUNTEER_MAILING_MUTATION_PUBLISHER)
    private readonly publisher?: VolunteerMailingMutationPublisher,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler) {
    const publisher = this.publisher;
    const mutation = this.reflector.get<VolunteerMailingMutation>(
      mutationMetadata,
      context.getHandler(),
    );
    if (!publisher || !mutation) return next.handle();
    return next.handle().pipe(
      concatMap(async (response: unknown) => {
        try {
          // Handlers complete their database write before returning. Publish only the kind of
          // change: the eventual worker must reread the authorized snapshot and stable rules.
          await publisher.markDirty(mutation);
        } catch {
          // The mutation is already committed. Returning a failure would invite a duplicate write.
          // A future durable publisher/repair job must close any lost-notification gap.
          this.logger.warn(`Volunteer mailing notification unavailable (${mutation})`);
        }
        return response;
      }),
    );
  }
}

export function NotifyVolunteerMailingMutation(mutation: VolunteerMailingMutation) {
  return applyDecorators(
    SetMetadata(mutationMetadata, mutation),
    UseInterceptors(VolunteerMailingMutationInterceptor),
  );
}
