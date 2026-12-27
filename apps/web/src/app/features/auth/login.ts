import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { form, FormField, required, email, submit } from '@angular/forms/signals';
import { ActivatedRoute, Router } from '@angular/router';
import { TuiButton, TuiError, TuiInput, TuiTextfield, TuiIcon } from '@taiga-ui/core';
import { finalize } from 'rxjs';
import { AuthService } from '../../core/auth.service';
import { TuiPassword } from "@taiga-ui/kit";

/** Étape affichée : mot de passe, demande de lien, demande de réinitialisation, nouveau mot de passe. */
type Step = 'password' | 'magic' | 'reset' | 'new-password';

const UNIFORM = 'Si un compte existe pour cette adresse, un lien vient d’être envoyé. Vérifiez votre boîte de réception et vos indésirables.';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [FormField, TuiButton, TuiError, TuiTextfield, TuiInput, TuiPassword, TuiIcon],
  templateUrl: './login.html',
  styleUrls: ['./login.scss'],
})
export class LoginComponent implements OnInit {
  private readonly auth = inject(AuthService);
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

  /** Méthodes réellement disponibles, telles que le serveur les annonce. */
  readonly methods = this.auth.methods;
  readonly step = signal<Step>('password');
  readonly notice = signal('');
  readonly noticeIsError = signal(false);

  /** Demande de lien (connexion ou réinitialisation) : une seule adresse suffit. */
  readonly mailModel = signal({ email: '' });
  readonly mailForm = form(this.mailModel, (p) => {
    required(p.email);
    email(p.email);
  });
  readonly mailInvalid = computed(() => this.mailForm.email().touched() && this.mailForm.email().invalid());

  /** Nouveau mot de passe, choisi après retour du lien de réinitialisation. */
  readonly resetModel = signal({ password: '', confirmation: '' });
  readonly resetForm = form(this.resetModel, (p) => {
    required(p.password);
    required(p.confirmation);
  });
  readonly resetMismatch = computed(
    () => !!this.resetModel().confirmation && this.resetModel().password !== this.resetModel().confirmation,
  );

  ngOnInit(): void {
    this.auth.loadMethods().subscribe();
    const state = this.route.snapshot.queryParamMap.get('auth');
    if (state === 'reset') {
      this.step.set('new-password');
    } else if (state === 'reset-error') {
      this.noticeIsError.set(true);
      this.notice.set('Ce lien de réinitialisation n’est plus valide. Demandez-en un nouveau.');
    } else if (state === 'magic-error') {
      this.noticeIsError.set(true);
      this.notice.set('Ce lien de connexion n’est plus valide. Demandez-en un nouveau.');
    } else if (state === 'google-error') {
      this.noticeIsError.set(true);
      this.notice.set('La connexion Google n’a pas abouti. Utilisez le mot de passe ou le lien par e-mail.');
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
          error: () => this.error.set('Email ou mot de passe invalide'),
        });
    });
  }

  /** Envoi de la demande : la réponse est toujours la même, le compte existe ou non. */
  onRequestLink(event: Event) {
    event.preventDefault();
    const kind = this.step() === 'reset' ? 'reset' : 'magic';
    submit(this.mailForm, async () => {
      this.loading.set(true);
      this.noticeIsError.set(false);
      const email = this.mailModel().email.trim();
      const request = kind === 'magic' ? this.auth.requestMagicLink(email) : this.auth.requestPasswordReset(email);
      request.pipe(finalize(() => this.loading.set(false))).subscribe({
        next: () => {
          this.notice.set(UNIFORM);
          this.step.set('password');
        },
        error: () => {
          this.noticeIsError.set(true);
          this.notice.set('La demande n’a pas pu aboutir. Réessayez dans quelques minutes.');
        },
      });
    });
  }

  onCompleteReset(event: Event) {
    event.preventDefault();
    submit(this.resetForm, async () => {
      if (this.resetMismatch()) return;
      this.loading.set(true);
      this.noticeIsError.set(false);
      this.auth.completePasswordReset(this.resetModel().password).pipe(finalize(() => this.loading.set(false))).subscribe({
        next: () => {
          this.notice.set('Mot de passe modifié. Connectez-vous avec votre nouveau mot de passe.');
          this.model.set({ email: this.model().email, password: '' });
          this.step.set('password');
        },
        error: () => {
          this.noticeIsError.set(true);
          this.notice.set('Ce lien n’est plus valide. Demandez un nouveau lien.');
        },
      });
    });
  }

  /** Redirection vers le fournisseur : la session revient par /api/auth/social/callback. */
  startGoogle() {
    this.notice.set('');
    this.noticeIsError.set(false);
    this.auth.startGoogle().subscribe({
      next: ({ url }) => globalThis.location.assign(url),
      error: () => {
        this.noticeIsError.set(true);
        this.notice.set('La connexion Google est momentanément indisponible.');
      },
    });
  }

  show(step: Step) {
    this.notice.set('');
    this.noticeIsError.set(false);
    this.step.set(step);
  }
}
