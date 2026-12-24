import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { Observable, catchError, throwError } from 'rxjs';
import { AuthService } from './auth.service';

export const httpErrorInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);
  const router = inject(Router);

  return next(req).pipe(
    catchError((error: HttpErrorResponse): Observable<never> => {
      if (error.status === 401 && !/(\/auth\/(login|logout)|\/users\/me)$/.test(req.url)) auth.sessionExpired();
      // Health circuit closed on this environment: the page explains it, no "Accès refusé".
      const healthClosed =
        error.status === 403 && String(error.error?.message ?? '').startsWith('Collecte sanitaire');
      if (error.status === 403 && !healthClosed)
        void router.navigate(['/unauthorized'], { queryParams: { from: router.url } });
      return throwError(() => error);
    }),
  );
};
