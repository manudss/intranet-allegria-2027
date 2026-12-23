import { Injectable, computed, inject, signal } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, finalize, map, of, tap } from 'rxjs';
import { LoginCredentials, User } from '../models/models';
import { AuthApiService } from '../services/api.services';

/** Rôles ouvrant l'accès à « Mon espace » : miroir de READ_ROLES dans
 * apps/api/src/app/core/my-space/my-space.controller.ts (sinon 403 côté API). */
export const MY_SPACE_ROLES = ['ADMIN', 'COORDINATOR', 'HEALTH', 'VOLUNTEERS', 'LOGISTICS', 'VIEWER'];

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly api = inject(AuthApiService);
  private readonly router = inject(Router);
  private readonly userState = signal<User | null>(null);
  private readonly restoredState = signal(false);
  readonly currentUser = this.userState.asReadonly();
  readonly restored = this.restoredState.asReadonly();
  readonly isAuthenticated = computed(() => !!this.userState());
  login(credentials: LoginCredentials) {
    return this.api.login(credentials).pipe(
      tap(({ user }) => {
        this.setUser(user);
        this.restoredState.set(true);
      }),
    );
  }
  restoreSession() {
    if (this.restoredState()) return of(this.isAuthenticated());
    return this.api.getCurrentUser().pipe(
      tap((user) => this.setUser(user)),
      map(() => true),
      catchError(() => {
        this.clear();
        return of(false);
      }),
      finalize(() => this.restoredState.set(true)),
    );
  }
  logout(redirect = true) {
    this.api.logout().subscribe({
      next: () => this.sessionExpired(redirect),
      error: () => globalThis.alert('La déconnexion a échoué. Réessayez.'),
    });
  }
  sessionExpired(redirect = true) {
    void this.clearServiceWorkerDataCaches();
    this.clear();
    if (redirect) void this.router.navigateByUrl('/login');
  }
  hasRole(role: string) {
    return this.userState()?.roles.includes(role) ?? false;
  }
  hasAnyRole(roles: string[]) {
    return roles.some((role) => this.hasRole(role));
  }
  private setUser(user: User | null) {
    this.userState.set(user);
  }
  /**
   * Purge les caches de données du service worker (groupes api-*) : les réponses
   * API authentifiées (programme détaillé, profil) ne doivent pas survivre à une
   * déconnexion sur un appareil ensuite utilisé sans connexion.
   */
  private async clearServiceWorkerDataCaches(): Promise<void> {
    try {
      if (!('caches' in globalThis)) return;
      const keys = await caches.keys();
      await Promise.all(
        keys.filter((key) => key.includes(':data:') || key.includes('api-')).map((key) => caches.delete(key)),
      );
    } catch {
      // service worker absent ou caches inaccessibles : rien à purger
    }
  }

  private clear() {
    this.setUser(null);
  }
}
