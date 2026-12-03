// Contrôle SEO d'un article : ce que contient réellement le site (ou, avant l'envoi, le texte local).
// Fonction pure : testée sans réseau.
const cheerio = require('cheerio');
const rules = require('./rules');

const norm = (t) => String(t || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();

function countOccurrences(text, keyword) {
  const k = norm(keyword);
  if (!k) return 0;
  const t = ` ${norm(text)} `;
  let n = 0, i = 0;
  while ((i = t.indexOf(` ${k} `, i)) !== -1) { n += 1; i += k.length + 1; }
  return n;
}

// Compte les liens : internes (adresse du site ou commençant par « / »), externes (autre site).
function linkCounts(html, siteUrl) {
  const $ = cheerio.load(`<div>${html || ''}</div>`, null, false);
  const host = (() => { try { return new URL(siteUrl).host; } catch { return ''; } })();
  let internal = 0, external = 0;
  $('a[href]').each((_, el) => {
    const h = String($(el).attr('href') || '').trim();
    if (h.startsWith('/') && !h.startsWith('//')) internal += 1;
    else if (/^https?:\/\//i.test(h)) { let hh = ''; try { hh = new URL(h).host; } catch { /* lien invalide */ } if (host && hh === host) internal += 1; else external += 1; }
  });
  return { internal, external };
}

// Les mots du mot-clé comptent, pas la phrase exacte : le prompt demande des formes correctes en français
// (« remplacer son alarme X » pour « remplacement alarme X »). On compare donc des racines de mots, sans les petits mots.
const STOP = new Set(['le', 'la', 'les', 'l', 'un', 'une', 'des', 'du', 'de', 'd', 'au', 'aux', 'a', 'et', 'en', 'pour', 'sur', 'dans', 'par', 'avec', 'quel', 'quelle', 'quels', 'quelles', 'votre', 'son', 'sa', 'ses', 'mon', 'ma', 'mes', 'ce', 'cette', 'ces', 'qui', 'que', 'comment']);
const stemOf = (w) => (w.length >= 7 ? w.slice(0, 6) : w); // remplacement / remplacer -> rempla ; alarmes -> alarme (préfixe)
const tokensOf = (t) => norm(t).split(' ').filter(Boolean);
const keyStems = (kw) => [...new Set(tokensOf(kw).filter((w) => w.length >= 2 && !STOP.has(w)).map(stemOf))];
const presentStems = (text, kw) => { const toks = tokensOf(text); return keyStems(kw).filter((st) => toks.some((t) => t.startsWith(st))); };
const hasWords = (text, kw) => { const k = keyStems(kw); return k.length > 0 && presentStems(text, kw).length === k.length; };
const wordRatio = (text, kw) => { const k = keyStems(kw); return k.length ? presentStems(text, kw).length / k.length : 0; };

// expected = l'article de l'outil ; live = { slug, meta (ou null si le site ne l'expose pas), content } ; siteUrl = adresse du site.
function analyze(expected, live, siteUrl) {
  const keyword = expected.focusKeyphrase || expected.keyword || '';
  const html = live.content || expected.htmlContent || '';
  const text = rules.htmlToText(html);
  const items = [];
  const add = (id, label, value, ok, detail) => items.push({ id, label, value: value === '' || value == null ? 'manquant' : String(value), ok: !!ok, detail: detail || '' });
  const yn = (b) => (b ? 'oui' : 'non');

  const metaReadable = live.meta !== null && live.meta !== undefined;
  const yk = metaReadable ? String(live.meta._yoast_wpseo_focuskw || '') : '';
  const yt = metaReadable ? String(live.meta._yoast_wpseo_title || '') : '';
  const yd = metaReadable ? String(live.meta._yoast_wpseo_metadesc || '') : '';
  const unreadable = 'Le site ne renvoie pas les champs Yoast : extrait de code Yoast absent (Réglages, Connexions).';

  add('keyword', 'Mot-clé principal (Yoast)', yk, metaReadable && !!yk && norm(yk) === norm(keyword), metaReadable ? (yk ? (norm(yk) === norm(keyword) ? '' : `Attendu : « ${keyword} ».`) : 'Aucun mot-clé principal dans Yoast.') : unreadable);
  const seoBase = (yt || '').replace(/\s*%%sep%%\s*%%sitename%%\s*$/, '');
  add('seoTitle', 'Titre SEO (Yoast)', yt, metaReadable && !!yt && seoBase.length <= 60 && hasWords(seoBase, keyword), metaReadable ? (yt ? `${seoBase.length} caractères hors nom du site (50 conseillés, 60 maximum) ; les mots du mot-clé y sont : ${yn(hasWords(seoBase, keyword))}.` : 'Aucun titre SEO dans Yoast.') : unreadable);
  add('meta', 'Méta description (Yoast)', yd, metaReadable && yd.length >= 120 && yd.length <= 160 && hasWords(yd, keyword), metaReadable ? (yd ? `${yd.length} caractères (130 à 155 conseillés, 120 à 160 acceptés) ; les mots du mot-clé y sont : ${yn(hasWords(yd, keyword))}.` : 'Aucune méta description dans Yoast.') : unreadable);
  const slugWords = String(live.slug || '').replace(/-/g, ' ');
  add('slug', 'Adresse de la page (slug)', live.slug, !!live.slug && wordRatio(slugWords, keyword) >= 0.6, live.slug ? (wordRatio(slugWords, keyword) >= 0.6 ? '' : 'L\'adresse reprend peu des mots du mot-clé.') : 'Adresse manquante.');

  const lc = linkCounts(html, siteUrl);
  add('internal', 'Liens internes', lc.internal, lc.internal >= 2, lc.internal >= 2 ? '' : '2 liens internes au minimum.');
  add('external', 'Liens externes', lc.external, lc.external >= 1 && lc.external <= 2, lc.external >= 1 && lc.external <= 2 ? '' : 'Un lien externe est attendu (site du fabricant).');

  // Passages (phrases) qui contiennent tous les mots du mot-clé, quelle que soit la forme ; la forme exacte est comptée à part.
  const sentences = String(text).split(/[.!?:;]+/).filter((x) => x.trim());
  const passages = sentences.filter((x) => hasWords(x, keyword)).length;
  const exact = countOccurrences(text, keyword);
  const occOk = passages >= 5 && passages <= 18 && exact <= 8;
  add('occurrences', 'Le mot-clé dans le texte', `${passages} ${passages > 1 ? 'phrases' : 'phrase'} avec ses mots ; forme exacte : ${exact} ${exact > 1 ? 'fois' : 'fois'}`, occOk, occOk ? '' : (passages < 5 ? 'Les mots du mot-clé reviennent trop peu (5 phrases au moins ; le prompt en demande 8).' : exact > 8 ? 'Le mot-clé exact est répété trop souvent (8 fois au plus).' : 'Les mots du mot-clé reviennent trop souvent.'));

  add('inTitle', 'Mots du mot-clé dans le titre', yn(hasWords(expected.title, keyword)), hasWords(expected.title, keyword), `Titre : ${String(expected.title || '').length} caractères (60 maximum) ; commence par le mot-clé exact : ${yn(norm(expected.title).startsWith(norm(keyword)))} (conseillé).`);
  const $p = cheerio.load(`<div>${html}</div>`, null, false);
  const firstP = $p('p').first().text() || '';
  const firstSentence = firstP.split(/(?<=[.!?])\s/)[0] || '';
  add('intro', 'Mots du mot-clé dans la première phrase', yn(hasWords(firstSentence, keyword)), hasWords(firstSentence, keyword), '');
  const h2 = $p('h2').map((_, e) => $p(e).text()).get();
  const h2k = h2.filter((t) => hasWords(t, keyword)).length;
  add('h2', 'Intertitres (H2) avec les mots du mot-clé', `${h2k} sur ${h2.length}`, h2.length >= 3 && h2.length <= 5 && h2k * 2 >= h2.length, '3 à 5 H2, dont la moitié reprennent les mots du mot-clé.');

  const bad = items.filter((i) => !i.ok);
  return { items, ok: bad.length === 0, missing: bad.length, keyword };
}

module.exports = { analyze, countOccurrences, linkCounts, norm };
