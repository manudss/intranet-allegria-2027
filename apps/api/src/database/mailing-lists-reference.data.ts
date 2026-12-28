/**
 * Configuration de référence des listes de diffusion : une liste par commission et par
 * sous-commission, plus la liste générale du COPIL.
 *
 * Cette liste est la seule source des listes créées par migration (et par l'action
 * « compléter le référentiel »). Les codes de nœud sont ceux de l'organigramme
 * (`reference-commissions.data.ts`) : un nœud absent n'est pas créé ici, il est
 * simplement ignoré, sans erreur.
 *
 * Une partie locale ne change plus ensuite : renommer un nœud ne renomme pas l'alias.
 */
export type ReferenceMailingListKind = 'COPIL' | 'COMMISSION' | 'SUB_COMMISSION';

export type ReferenceMailingList = {
  /** Code stable du nœud d'organigramme porteur de la liste. */
  teamCode: string;
  /** Partie locale de l'alias, dans l'espace `alegria-`. */
  localPart: string;
  kind: ReferenceMailingListKind;
  policy: 'team-discussion' | 'moderated-broadcast' | 'copil-broadcast';
  audience:
    | 'only-team'
    | 'team-and-descendants'
    | 'preparation-instance'
    | 'preparation-branch'
    | 'operational-branch'
    | 'all-volunteers';
  /** Nœud dont les membres gèrent la liste (propriété et modération). */
  managerTeamCode: string;
};

/** Écriture ouverte aux membres de la branche : commission, sous-commissions et équipes rattachées. */
const branch = (teamCode: string, localPart: string, kind: 'COMMISSION' | 'SUB_COMMISSION') => ({
  teamCode,
  localPart,
  kind,
  policy: 'moderated-broadcast' as const,
  audience: 'team-and-descendants' as const,
  managerTeamCode: teamCode,
});

export const REFERENCE_MAILING_LISTS: readonly ReferenceMailingList[] = [
  {
    teamCode: 'ORG_COPIL',
    localPart: 'alegria-copil',
    kind: 'COPIL',
    policy: 'copil-broadcast',
    audience: 'all-volunteers',
    managerTeamCode: 'ORG_COPIL',
  },
  branch('ORG_ANIMATION', 'alegria-animation', 'COMMISSION'),
  branch('ORG_ANIMATION_SPI', 'alegria-animation-spi', 'COMMISSION'),
  branch('ORG_COMMUNICATION', 'alegria-communication', 'COMMISSION'),
  branch('ORG_FINANCES', 'alegria-finances', 'COMMISSION'),
  branch('ORG_LIEN_EXTERNE', 'alegria-lien-externe', 'COMMISSION'),
  branch('ORG_LOGISTIQUE', 'alegria-logistique', 'COMMISSION'),
  branch('ORG_MUSIQUE', 'alegria-musique', 'COMMISSION'),
  branch('ORG_COM_GRAPHISME', 'alegria-communication-graphisme', 'SUB_COMMISSION'),
  branch('ORG_COM_NUMERIQUE', 'alegria-communication-numerique', 'SUB_COMMISSION'),
  branch('ORG_COM_PRESSE', 'alegria-communication-presse', 'SUB_COMMISSION'),
  branch('ORG_FIN_COMPTABILITE', 'alegria-finances-comptabilite', 'SUB_COMMISSION'),
  branch('ORG_LOG_INSCRIPTIONS', 'alegria-logistique-inscriptions', 'SUB_COMMISSION'),
  branch('ORG_LOG_LOGEMENT', 'alegria-logistique-hebergement', 'SUB_COMMISSION'),
  branch('ORG_LOG_MATERIEL', 'alegria-logistique-materiels', 'SUB_COMMISSION'),
  branch('ORG_LOG_REPAS', 'alegria-logistique-restauration', 'SUB_COMMISSION'),
  branch('ORG_LOG_SANTE', 'alegria-logistique-sante', 'SUB_COMMISSION'),
  branch('ORG_LOG_SECURITE', 'alegria-logistique-securite', 'SUB_COMMISSION'),
  branch('ORG_LOG_TRANSPORT', 'alegria-logistique-transport', 'SUB_COMMISSION'),
];
