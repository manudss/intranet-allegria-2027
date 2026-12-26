const base = '/api/auth/test-account';

function form(action: 'signup' | 'login', title: string) {
  return `<section><h2>${title}</h2><form method="post" action="${base}/${action}">
<label>Adresse de recette <input name="email" type="email" autocomplete="username" size="36" required maxlength="254"></label><br>
<label>Mot de passe <input name="password" type="password" autocomplete="${action === 'signup' ? 'new-password' : 'current-password'}" minlength="8" maxlength="128" required></label><br>
<button type="submit">${title}</button></form></section>`;
}

export function testAccountPage(verified: boolean, checkMail: boolean, usesOtp = false, otpConfirmed = false, wholeDomain = false): string {
  const instructions = otpConfirmed ? '<p>Adresse vérifiée. Vous pouvez vous connecter.</p>' : checkMail ? (usesOtp ?
    '<p>Relevez le code à six chiffres dans la boîte de capture de la recette.</p>' :
    '<p>Ouvrez le lien de vérification dans la boîte de capture de la recette, puis connectez-vous.</p>') :
    wholeDomain ? '<p>Utilisez une adresse en @test.alegria2027.fr. Le code arrive dans Mailpit, pas dans une boîte externe.</p>' :
    '<p>Utilisez uniquement une adresse fictive qui commence par recette- et utilise le domaine fourni pour cette recette.</p>';
  const verify = usesOtp ? `<section><h2>Vérifier mon adresse</h2><form method="post" action="${base}/verify">
<label>Adresse de recette <input name="email" type="email" autocomplete="username" maxlength="254" required></label><br>
<label>Code de vérification <input name="otp" inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6}" maxlength="6" required></label><br>
<button type="submit">Vérifier</button></form></section>` : '';
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Recette Alegria</title></head>
<body><main><h1>Compte de recette Alegria</h1>
${verified ? `<p>Connecté avec un compte de test vérifié. Vous pouvez ouvrir l’accueil et consulter votre propre profil. Aucun accès aux données métier ni à l’administration.</p>
<p><a href="/accueil">Ouvrir l’accueil Alegria</a></p><form method="post" action="${base}/logout"><button type="submit">Se déconnecter</button></form>` :
`${instructions}
${form('signup', 'Créer un compte de test')}${verify}${form('login', 'Se connecter')}`}</main></body></html>`;
}
