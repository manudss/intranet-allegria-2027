import { Component, computed, inject, signal } from '@angular/core';
import { TuiButton } from '@taiga-ui/core';
import { AuthService } from '../../core/auth.service';

/**
 * Bandeau de validation d'adresse.
 *
 * Il ne bloque rien : il rappelle une seule fois par session, propose de renvoyer
 * le lien (limité côté serveur) et disparaît dès que le fournisseur atteste
 * l'adresse. Les envois ne partent que vers le compte connecté.
 */
@Component({
  selector: 'app-email-verification-banner',
  standalone: true,
  imports: [TuiButton],
  template: `
    @if (visible()) {
      <div class="verify-banner" role="status">
        <span>
          Votre adresse e-mail n’est pas encore validée. Validez-la pour être sûr de recevoir nos messages.
        </span>
        @if (sent()) {
          <span class="verify-sent">Lien envoyé. Vérifiez votre boîte et vos indésirables.</span>
        } @else {
          <button tuiButton size="s" appearance="secondary" type="button" [disabled]="sending()" (click)="resend()">
            {{ sending() ? 'Envoi…' : 'Renvoyer l’e-mail de validation' }}
          </button>
        }
        <button tuiButton size="s" appearance="flat" type="button" (click)="dismiss()">Plus tard</button>
      </div>
    }
  `,
  styles: [`
    .verify-banner {
      display: flex;
      flex-wrap: wrap;
      gap: 0.5rem;
      align-items: center;
      justify-content: center;
      padding: 0.5rem 1rem;
      background: var(--allegria-primary);
      color: #fff;
      font-size: 0.9rem;
    }
    .verify-sent { font-weight: 600; }
  `],
})
export class EmailVerificationBannerComponent {
  private readonly auth = inject(AuthService);
  readonly sending = signal(false);
  readonly sent = signal(false);
  readonly hidden = signal(false);
  readonly visible = computed(
    () => !this.hidden() && this.auth.isAuthenticated() && this.auth.currentUser()?.emailVerified === false,
  );

  resend() {
    this.sending.set(true);
    this.auth.resendVerification().subscribe({
      next: () => {
        this.sending.set(false);
        this.sent.set(true);
      },
      error: () => this.sending.set(false),
    });
  }

  dismiss() {
    this.hidden.set(true);
  }
}
