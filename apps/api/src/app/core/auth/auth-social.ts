import { managedProfile } from './prod-managed-auth';

/**
 * Connexion par fournisseur social.
 *
 * Fermée par défaut : sans `ALEGRIA_PROD_AUTH_GOOGLE_ENABLED=true` et sans profil
 * d'identité attesté, aucune route sociale n'existe. Le fournisseur doit utiliser
 * les clés propres du projet, jamais les clés partagées de Neon.
 */
export function googleEnabled(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ALEGRIA_PROD_AUTH_GOOGLE_ENABLED === 'true' && !!managedProfile(env);
}

/**
 * Rattachement d'un compte existant à une identité Google.
 *
 * Décision produit distincte, donc fermée par défaut : quand le fournisseur déclare
 * l'adresse vérifiée et qu'un compte Alegria actif porte la même adresse sans être
 * déjà rattaché, l'identité est rattachée à ce compte. Jamais l'inverse : une
 * identité sans compte Alegria ne reçoit aucun droit.
 */
export function googleLinkVerifiedEmail(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.ALEGRIA_PROD_AUTH_GOOGLE_LINK_EMAIL === 'true' && googleEnabled(env);
}
