import { Component, computed, inject, signal } from '@angular/core';
import { form, FormField, required, email, submit } from '@angular/forms/signals';
import { ActivatedRoute, Router } from '@angular/router';
import { TuiButton, TuiError, TuiInput, TuiTextfield, TuiIcon } from '@taiga-ui/core';
import { finalize } from 'rxjs';
import { AuthApiService } from '../../services/api.services';
import { AuthService } from '../../core/auth.service';
import { TuiPassword } from "@taiga-ui/kit";

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [FormField, TuiButton, TuiError, TuiTextfield, TuiInput, TuiPassword, TuiIcon],
  templateUrl: './login.html',
  styleUrls: ['./login.scss'],
})
export class LoginComponent {
  private readonly auth = inject(AuthService);
  private readonly authApi = inject(AuthApiService);
  private readonly router = inject(Router);
  private readonly route = inject(ActivatedRoute);
  readonly model = signal({ email: '', password: '' });
  readonly loginForm = form(this.model, (p) => {
    required(p.email);
    email(p.email);
    required(p.password);
  });
  /** Erreur affichée (et annoncée aux lecteurs d'écran) seulement après interaction ou envoi. */
  readonly emailInvalid = computed(() => this.loginForm.email().touched() && this.loginForm.email().invalid());
  readonly passwordInvalid = computed(
    () => this.loginForm.password().touched() && this.loginForm.password().invalid(),
  );
  readonly loading = signal(false);
  readonly error = signal('');
  readonly mailEnabled = signal(false);
  readonly mailMode = signal<'login' | 'forgot' | 'magic' | 'reset'>('login');
  readonly mailEmail = signal('');
  readonly nextPassword = signal('');
  readonly confirmPassword = signal('');
  readonly mailError = signal('');
  readonly mailNotice = signal('');
  readonly mailBusy = signal(false);
  readonly heading = computed(() => ({ login: 'Connexion', forgot: 'Mot de passe oublié',
    magic: 'Connexion par lien', reset: 'Nouveau mot de passe' }[this.mailMode()]));

  constructor() {
    const result = this.route.snapshot.queryParamMap.get('auth');
    this.authApi.emailOptions().subscribe({
      next: ({ enabled }) => {
        this.mailEnabled.set(enabled);
        if (!enabled) return;
        if (result === 'reset') this.mailMode.set('reset');
        if (result === 'reset-error') this.mailError.set('Ce lien est invalide ou a expiré. Demandez un nouveau lien.');
        if (result === 'magic-error') this.mailError.set('Impossible d’utiliser ce lien. Demandez-en un nouveau dans ce navigateur.');
      },
      error: () => this.mailEnabled.set(false),
    });
  }

  showMailMode(mode: 'login' | 'forgot' | 'magic') {
    this.mailMode.set(mode);
    this.mailEmail.set(this.model().email);
    this.nextPassword.set('');
    this.confirmPassword.set('');
    this.mailError.set('');
    this.mailNotice.set('');
    this.error.set('');
    if (this.route.snapshot.queryParamMap.has('auth')) {
      void this.router.navigate([], { relativeTo: this.route, queryParams: { auth: null }, queryParamsHandling: 'merge', replaceUrl: true });
    }
  }

  submitMail(event: Event) {
    event.preventDefault();
    if (!this.mailEnabled() || this.mailBusy()) return;
    this.mailNotice.set('');
    this.mailError.set('');
    const mode = this.mailMode();
    if (mode === 'reset') {
      const password = this.nextPassword();
      if (password.length < 8 || password.length > 128 || password !== this.confirmPassword()) {
        this.mailError.set('Saisissez deux fois le même mot de passe, de 8 à 128 caractères.');
        return;
      }
      this.mailBusy.set(true);
      this.authApi.completePasswordReset(password).pipe(finalize(() => this.mailBusy.set(false))).subscribe({
        next: () => {
          this.showMailMode('login');
          this.model.update(({ email }) => ({ email, password: '' }));
          this.mailNotice.set('Mot de passe modifié. Connectez-vous avec votre nouveau mot de passe.');
        },
        error: ({ status }) => this.mailError.set(status === 400
          ? 'Ce lien est invalide ou a expiré. Demandez un nouveau lien.' : 'La réinitialisation est indisponible. Réessayez.'),
      });
    } else if (mode === 'magic' || mode === 'forgot') {
      const email = this.mailEmail().trim();
      if (email.length > 254 || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
        this.mailError.set('Saisissez une adresse e-mail valide.');
        return;
      }
      this.mailBusy.set(true);
      this.authApi.requestAuthMail(mode === 'magic' ? 'magic-link' : 'password-reset', email, 'web')
        .pipe(finalize(() => this.mailBusy.set(false))).subscribe({
          next: () => this.mailNotice.set('Si ce compte est actif, un lien arrive dans la boîte de test de la preview.'),
          error: ({ status }) => this.mailError.set(status === 429
            ? 'Trop de demandes. Réessayez dans quelques minutes.' : 'La demande est indisponible. Réessayez.'),
        });
    }
  }

  onSubmit(event: Event) {
    event.preventDefault();
    submit(this.loginForm, async () => {
      this.loading.set(true);
      this.error.set('');
      this.auth
        .login(this.model())
        .pipe(finalize(() => this.loading.set(false)))
        .subscribe({
          next: () =>
            void this.router.navigateByUrl(
              this.route.snapshot.queryParamMap.get('returnUrl') ?? '/accueil',
            ),
          error: (error) => this.error.set(error.status === 401 ? 'Email ou mot de passe invalide' : 'La connexion est indisponible. Réessayez.'),
        });
    });
  }
}
