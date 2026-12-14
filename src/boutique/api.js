/**
 * Accès réseau du site des boutiques.
 *
 * Pas d'axios ici, contrairement aux dashboards : ces routes sont publiques,
 * il n'y a ni jeton à porter, ni session à prolonger, ni file d'attente de
 * rafraîchissement. `fetch` suffit, et c'est une dépendance de moins dans un
 * bundle que des clients téléchargent sur un forfait mobile.
 */

// En développement, Vite proxifie /saambiz vers localhost:5000 : le
// navigateur ne voit qu'une seule origine et il n'y a aucun CORS à régler.
// En production, VITE_API_BASE_URL porte l'adresse réelle de l'API.
const BASE = `${(import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '')}/saambiz/v1`;

/**
 * Erreur portant le message du serveur.
 *
 * L'API répond `{ success, message }` sur toute la chaîne d'erreur : c'est ce
 * message, écrit en français et sans jargon, qu'on montre au client. Inventer
 * un texte côté front reviendrait à masquer « Stock insuffisant pour "Boubou
 * brodé" (reste 2) » derrière un « une erreur est survenue » inutile.
 */
export class ErreurApi extends Error {
  constructor(message, statut) {
    super(message);
    this.name = 'ErreurApi';
    this.statut = statut;
  }
}

async function appeler(chemin, options = {}) {
  let reponse;
  try {
    reponse = await fetch(`${BASE}${chemin}`, {
      headers: { 'Content-Type': 'application/json' },
      ...options,
    });
  } catch {
    // Panne réseau : le fetch a échoué avant d'obtenir un statut. Fréquent
    // sur une connexion mobile qui décroche entre deux quartiers.
    throw new ErreurApi('Connexion impossible. Vérifiez votre réseau et réessayez.', 0);
  }

  // Une réponse sans corps JSON (204, passerelle en panne, HTML d'erreur)
  // n'est pas une anomalie : `corps` reste nul et le statut tranche.
  let corps = null;
  try {
    corps = await reponse.json();
  } catch { /* corps illisible — déjà nul */ }

  if (!reponse.ok || (corps && corps.success === false)) {
    throw new ErreurApi(
      (corps && corps.message) || 'Une erreur est survenue.',
      reponse.status
    );
  }

  // Format unique de l'API : { success, message, data }.
  return corps ? corps.data : null;
}

const CLE_APERCU = 'saambiz.apercu';

/**
 * Le vendeur qui ouvre son propre site depuis l'application arrive avec
 * `?apercu` : ses passages ne doivent compter ni comme des visites ni comme
 * des vues de produits. Le paramètre disparaît dès la première navigation
 * interne, d'où sa mémoire dans l'onglet (sessionStorage) : un client, dans
 * son propre onglet, ne l'a jamais.
 */
export function modeApercu() {
  try {
    if (new URLSearchParams(window.location.search).has('apercu')) {
      window.sessionStorage.setItem(CLE_APERCU, '1');
      return true;
    }
    return window.sessionStorage.getItem(CLE_APERCU) === '1';
  } catch {
    // Stockage refusé (navigation privée stricte) : on compte, faute de mieux.
    return false;
  }
}

const suffixeApercu = () => (modeApercu() ? '?apercu=1' : '');

/** Page d'accueil : boutique, thème, catégories, produits et avis. */
export const chargerBoutique = (slug) =>
  appeler(`/vitrine/${encodeURIComponent(slug)}${suffixeApercu()}`);

/** Catalogue paginé, filtré, trié. */
export const chargerProduits = (slug, params = {}) => {
  const q = new URLSearchParams(
    Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '')
  );
  return appeler(`/vitrine/${encodeURIComponent(slug)}/produits?${q}`);
};

/** Fiche d'un produit + produits similaires de la même boutique. */
export const chargerProduit = (slug, produitId) =>
  appeler(
    `/vitrine/${encodeURIComponent(slug)}/produits/${encodeURIComponent(produitId)}${suffixeApercu()}`
  );

/** Passage en caisse — aucun compte requis. */
export const envoyerCommande = (slug, corps) =>
  appeler(`/vitrine/${encodeURIComponent(slug)}/commande`, {
    method: 'POST',
    body: JSON.stringify(corps),
  });

/** Message laissé sur la page Contact : il arrive dans « Messages » chez le vendeur. */
export const envoyerMessage = (slug, corps) =>
  appeler(`/vitrine/${encodeURIComponent(slug)}/message`, {
    method: 'POST',
    body: JSON.stringify(corps),
  });

/** Suivi d'une commande par sa référence et le numéro qui l'a passée. */
export const suivreCommande = (reference, telephone) =>
  appeler(
    `/vitrine/commande/${encodeURIComponent(reference)}?telephone=${encodeURIComponent(telephone)}`
  );

/**
 * Suivi par lien unique : le client n'a ni compte ni référence à retenir, il
 * revient par le lien reçu par email.
 *
 * Le statut compte autant que le corps ici — 410 veut dire « le lien a
 * expiré », 404 « il n'a jamais existé ». `ErreurApi` porte déjà le statut,
 * l'écran s'en sert pour dire au client ce qu'il peut faire.
 */
export const suivreParLien = (jeton) =>
  appeler(`/vitrine/suivi/${encodeURIComponent(jeton)}`);

/** « J'ai perdu mon lien » : le serveur en renvoie un à cette adresse. */
export const demanderLienSuivi = (email) =>
  appeler('/vitrine/suivi/demander-lien', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });

/** Formatage des montants — le franc CFA n'a pas de décimales. */
export const formaterMontant = (montant) =>
  Math.round(Number(montant) || 0).toLocaleString('fr-FR');

export const formaterPrix = (montant) => `${formaterMontant(montant)} FCFA`;

/**
 * Un prix d'affichage dans une autre devise : « 22,50 € », « 25 $ ».
 *
 * Les décimales ne s'écrivent que si elles existent — un prix rond ne gagne
 * rien à traîner « ,00 ». L'espace avant le symbole est insécable, pour que
 * « 125 000 ₦ » ne se brise pas en fin de ligne.
 */
export const formaterDevise = ({ prix, devise, symbole }) => {
  const montant = Number(prix) || 0;
  const entier = Number.isInteger(montant);
  const nombre = montant.toLocaleString('fr-FR', {
    minimumFractionDigits: entier ? 0 : 2,
    maximumFractionDigits: 2,
  });
  return `${nombre}\u00A0${symbole || devise}`;
};
