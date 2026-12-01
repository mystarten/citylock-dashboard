// Journal d'activité : qui a fait quoi et quand (connexions, prompts, réglages, articles...). Jamais de mot de passe ni de clé.
const crypto = require('crypto');
const store = require('./store');
const logger = require('./log');

const MAX_ENTRIES = 3000;
const short = (t, n) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim().slice(0, n);

// `src` : la requête (req.session), une session, ou { name, device }. Ne lève jamais d'erreur : le journal ne doit pas bloquer l'action.
function log(src, kind, summary, details) {
  try {
    const s = src && src.session ? src.session : src;
    const entry = { id: crypto.randomUUID(), at: new Date().toISOString(), who: (s && s.name) || 'Système', device: (s && s.device) || '', kind, summary: short(summary, 400) };
    if (details && Object.keys(details).length) entry.details = details;
    store.saveActivity([...store.getActivity(), entry].slice(-MAX_ENTRIES));
    return entry;
  } catch (e) { logger.warn('Journal d\'activité : écriture impossible', e); return null; }
}

// Différence ligne à ligne entre deux textes (prompts) : ce qui a été ajouté et retiré.
function lineDiff(before, after) {
  const a = String(before || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const b = String(after || '').split('\n').map((l) => l.trim()).filter(Boolean);
  const sa = new Set(a), sb = new Set(b);
  const cap = (arr) => arr.slice(0, 60).map((l) => (l.length > 500 ? l.slice(0, 500) + '…' : l));
  return { removed: cap(a.filter((l) => !sb.has(l))), added: cap(b.filter((l) => !sa.has(l))), lengthBefore: String(before || '').length, lengthAfter: String(after || '').length };
}

// Les libellés affichés pour chaque type d'action.
const KINDS = {
  connexion: 'Connexion', deconnexion: 'Déconnexion', connexion_echec: 'Connexion refusée', appareil: 'Appareil déconnecté',
  prompt: 'Prompt de rédaction', prompt_correction: 'Prompt de correction', reglages: 'Réglages', modele: 'Modèle d\'IA', cles: 'Clés et identifiants', sujets: 'Sujets', sauvegarde: 'Sauvegarde des réglages',
  article_genere: 'Article rédigé', article_modifie: 'Article modifié', article_ia: 'Correction par l\'IA', article_envoye: 'Envoi sur WordPress', article_programme: 'Programmation', article_publie: 'Publication', article_brouillon: 'Remise en brouillon', article_supprime: 'Suppression', article_date: 'Date prévue', article_version: 'Version restaurée', import: 'Récupération WordPress', photo: 'Photo', lot: 'Rédaction en lot',
};

module.exports = { log, lineDiff, KINDS, short };
