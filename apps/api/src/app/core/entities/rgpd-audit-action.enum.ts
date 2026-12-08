/**
 * Actions tracées dans le journal RGPD : les modifications (création, mise à jour, suppression)
 * et les lectures/exportations des seules données sensibles (minimisation : on ne journalise
 * pas la lecture des données ordinaires).
 */
export enum RgpdAuditAction {
  CREATE = 'CREATE',
  UPDATE = 'UPDATE',
  DELETE = 'DELETE',
  VIEW = 'VIEW',
  EXPORT = 'EXPORT',
}
