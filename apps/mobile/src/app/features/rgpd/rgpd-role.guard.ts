import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from '../../core/auth.service';

export const rgpdRoleGuard: CanActivateFn = () => {
  const auth = inject(AuthService);
  return auth.hasAnyRole(['ADMIN', 'COORDINATOR']) || inject(Router).createUrlTree(['/']);
};
