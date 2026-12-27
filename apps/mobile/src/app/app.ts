import { AppearanceService, AppearanceToggle } from '@mej-allegria/appearance';
import { Component, inject } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { TuiRoot } from '@taiga-ui/core';
import { EmailVerificationBannerComponent } from './features/auth/email-verification-banner';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, TuiRoot, AppearanceToggle, EmailVerificationBannerComponent],
  templateUrl: './app.html',
  styleUrl: './app.scss',
})
export class App { readonly appearance = inject(AppearanceService); }
