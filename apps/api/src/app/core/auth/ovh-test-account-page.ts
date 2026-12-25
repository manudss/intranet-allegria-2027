const base = '/api/auth/test-account';

function form(action: 'signup' | 'login', title: string) {
  return `<section><h2>${title}</h2><form method="post" action="${base}/${action}">
<label>Adresse de recette <input name="email" type="email" autocomplete="username" size="36" required maxlength="254"></label><br>
<label>Mot de passe <input name="password" type="password" autocomplete="${action === 'signup' ? 'new-password' : 'current-password'}" minlength="8" maxlength="128" required></label><br>
<button type="submit">${title}</button></form></section>`;
}

export function testAccountPage(verified: boolean, checkMail: boolean): string {
  return `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Recette Alegria</title></head>
<body><main><h1>Compte de recette Alegria</h1>
${verified ? `<p>Connecté avec un compte de test vérifié. Vous pouvez ouvrir l’accueil et consulter votre propre profil. Aucun accès aux données métier ni à l’administration.</p>
<p><a href="/accueil">Ouvrir l’accueil Alegria</a></p><form method="post" action="${base}/logout"><button type="submit">Se déconnecter</button></form>` :
`${checkMail ? '<p>Ouvrez le lien de vérification dans la boîte de capture de la recette, puis connectez-vous.</p>' : '<p>Utilisez uniquement une adresse fictive qui commence par recette- et utilise le domaine fourni pour cette recette.</p>'}
${form('signup', 'Créer un compte de test')}${form('login', 'Se connecter')}`}</main></body></html>`;
}
