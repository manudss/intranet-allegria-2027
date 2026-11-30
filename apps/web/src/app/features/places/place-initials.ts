/** Initiales d'un lieu (pastille) : une seule règle pour la liste, la carte et la fiche. « Grande salle (exemple) » → GS. */
export function placeInitials(name: string): string {
  return name
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}]/gu, ''))
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join('');
}
