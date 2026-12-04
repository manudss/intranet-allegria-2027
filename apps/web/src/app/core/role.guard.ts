import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { map, of, switchMap } from 'rxjs';
import { AuthService } from './auth.service';
import { MyAccessService } from './my-access.service';
import { moduleOfPath } from './route-modules';

/**
 * Autorise si le compte a l'un des rôles de la route OU le droit « Voir » sur le module de la page
 * (matrice + exceptions individuelles). Sans cela, une exception accordée par un admin ne
 * débloquerait pas l'écran. Refus : page « Accès refusé » avec la page demandée en mémoire.
 */
export const roleGuard: CanActivateFn = (route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const myAccess = inject(MyAccessService);
  const roles = (route.data?.['roles'] as string[] | undefined) ?? [];
  const denied = () => router.createUrlTree(['/unauthorized'], { queryParams: { from: state.url } });
  return auth.restoreSession().pipe(
    switchMap((ok) => {
      if (!ok) return of(denied());
      if (auth.hasAnyRole(roles)) return of(true);
      const module = moduleOfPath(state.url);
      if (!module) return of(denied());
      return myAccess.whenLoaded().pipe(map((loaded) => (loaded && myAccess.can(module, 'VIEW')) || denied()));
    }),
  );
};
