import 'dotenv/config';
import dataSource from '../typeorm.config';
import { seedCommissionTree } from './commission-tree-seed';

/**
 * Execution du seed des commissions de recette sur une base existante.
 *
 * Le seed ecrit des donnees : il refuse de tourner sans --confirm. Il ne touche ni aux
 * comptes existants hors des adresses qu'il cree, ni aux droits.
 */
async function main(): Promise<void> {
  if (!process.argv.includes('--confirm')) {
    throw new Error('Refus : relancer avec --confirm pour ecrire les commissions de recette.');
  }
  const domain = (process.env.ALEGRIA_RECETTE_DOMAIN ?? 'test.alegria2027.fr').trim();

  await dataSource.initialize();
  try {
    const report = await seedCommissionTree(dataSource, domain);
    console.log(JSON.stringify({ domain, ...report }));
  } finally {
    await dataSource.destroy();
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
