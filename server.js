// Tableau de bord CityLock : serveur Express minimal.
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const cron = require('node-cron');

const log = require('./lib/log');
const store = require('./lib/store');
const auth = require('./lib/auth');
const ai = require('./lib/ai');
const wp = require('./lib/wp');
const audit = require('./lib/audit');
const secrets = require('./lib/secrets');
const { isSimulated } = require('./lib/config');
const rules = require('./lib/rules');
const arts = require('./lib/articles');
const dates = require('./lib/dates');
const journal = require('./lib/journal');
const seoCheck = require('./lib/seoCheck');
const places = require('./lib/places');
const docs = require('./lib/docs');
const activity = require('./lib/activity');
const version = require('./lib/version');
const act = (src, kind, summary, details) => activity.log(src, kind, summary, details);

// --- Configuration obligatoire ---
if (!process.env.DASHBOARD_USER || !process.env.DASHBOARD_PASSWORD || !process.env.SESSION_SECRET || process.env.SESSION_SECRET.length < 16) {
  console.error('DASHBOARD_USER, DASHBOARD_PASSWORD et SESSION_SECRET (16 caractères minimum) sont obligatoires. Voir .env.example.');
  process.exit(1);
}

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
// Les envois de photos (/api/media) ont leur propre lecteur, plus large, et passent après la connexion.
const BIG_BODY = new Set(['/api/media', '/api/write/one', '/api/write/preview', '/api/files/extract']); // corps plus gros : lecteur dédié, après la connexion
app.use((req, res, next) => (BIG_BODY.has(req.path) ? next() : express.json({ limit: '100kb' })(req, res, next)));

// Réponse minimale pour les « pings » (réveil de l'hébergement, surveillance). Aucune donnée.
app.get('/healthz', (req, res) => res.type('text').send('ok'));

app.use((req, res, next) => {
  res.set({
    'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cache-Control': 'no-store',
  });
  next();
});

// Protection CSRF simple : toute requête qui modifie quelque chose doit porter cet en-tête.
app.use('/api', (req, res, next) => {
  if (req.method !== 'GET' && req.get('X-Requested-With') !== 'citylock') return res.status(403).json({ error: 'Requête refusée.' });
  next();
});

app.use(express.static(path.join(__dirname, 'public')));

const wrap = (fn) => (req, res) => Promise.resolve().then(() => fn(req, res)).catch((e) => {
  log.error(`${req.method} ${req.path}`, e);
  // Erreur prévue (httpStatus) : son message français part tel quel. Erreur inattendue : message générique, le détail reste dans les journaux.
  res.status(e.httpStatus || 500).json({ error: e.httpStatus ? e.message : 'Une erreur inattendue est survenue. Réessayez ; si elle revient, le détail est dans les journaux du serveur.', ...(e.code ? { code: e.code } : {}) });
});
const fail = (status, message, code) => Object.assign(new Error(message), { httpStatus: status, ...(code ? { code } : {}) });

// --- Session ---
app.get('/api/session', (req, res) => { const ses = auth.sessionOf(req); res.json({ authenticated: !!ses, name: ses ? ses.name : '', simulate: isSimulated() }); });
app.post('/api/login', (req, res) => {
  const b = req.body || {};
  const r = auth.login(req, res, b.username, b.password, b.remember === true, b.name);
  if (!r.ok) {
    if (r.refused) act({ name: r.name, device: auth.deviceLabel(req.headers['user-agent']) }, 'connexion_echec', `Connexion refusée : ${auth.maxDevices()} appareils sont déjà connectés`, { connectes: r.connected });
    else if (r.status === 401) act({ name: 'Inconnu', device: auth.deviceLabel(req.headers['user-agent']) }, 'connexion_echec', `Tentative de connexion refusée (identifiant « ${activity.short(b.username, 40)} », mot de passe incorrect)`);
    return res.status(r.status).json({ error: r.error, ...(r.connected ? { connected: r.connected } : {}) });
  }
  act(r.session, 'connexion', `s'est connecté·e (${r.session.device})`);
  res.json({ ok: true, name: r.session.name });
});
app.post('/api/logout', (req, res) => { const c = auth.logout(req, res); if (c) act({ name: c.name, device: '' }, 'deconnexion', 's\'est déconnecté·e'); res.json({ ok: true }); });

app.use('/api', auth.requireAuth);

// Journal des actions sur les articles : un middleware les note toutes après coup (seulement si l'action a réussi).
const quote = (t) => `« ${activity.short(t, 80)} »`;
const blocksText = (html) => String(html || '').replace(/<\/(p|h2|h3|li|ul|ol|table|tr|blockquote)>/gi, '</$1>\n').split('\n').map((l) => rules.htmlToText(l)).filter(Boolean).join('\n');
const ARTICLE_ACTIONS = [
  ['POST', /^\/([^/]+)\/send$/, 'article_envoye', (t) => `a envoyé ${t} en brouillon sur WordPress`],
  ['POST', /^\/([^/]+)\/schedule$/, 'article_programme', (t, r) => `a programmé ${t} pour le ${r.body && r.body.date ? r.body.date : '?'} à ${(r.body && r.body.time) || '10:00'} (heure de Paris)`],
  ['POST', /^\/schedule-all$/, 'article_programme', () => 'a programmé tous les articles datés'],
  ['POST', /^\/([^/]+)\/unschedule$/, 'article_programme', (t) => `a annulé la programmation de ${t} (retour en brouillon)`],
  ['POST', /^\/([^/]+)\/publish$/, 'article_publie', (t) => `a publié ${t}`],
  ['POST', /^\/([^/]+)\/unpublish$/, 'article_brouillon', (t) => `a remis ${t} en brouillon sur WordPress`],
  ['DELETE', /^\/([^/]+)$/, 'article_supprime', (t) => `a supprimé ${t}`],
  ['POST', /^\/([^/]+)\/regenerate$/, 'article_genere', (t) => `a régénéré ${t}`],
  ['POST', /^\/([^/]+)\/revert$/, 'article_version', (t) => `a restauré une version précédente de ${t}`],
  ['PUT', /^\/([^/]+)\/planned$/, 'article_date', (t, r) => `a ${r.body && r.body.plannedDate ? `fixé la date prévue de ${t} au ${r.body.plannedDate}` : `retiré la date prévue de ${t}`}`],
  ['POST', /^\/import$/, 'import', () => 'a récupéré les brouillons et articles programmés depuis WordPress'],
  ['POST', /^\/purge-demo$/, 'article_supprime', () => 'a supprimé les articles de démonstration'],
  ['POST', /^\/([^/]+)\/ai-edit$/, 'article_ia', (t, r) => `a demandé à l'IA de corriger ${t}`],
  ['PUT', /^\/([^/]+)$/, 'article_modifie', (t) => `a modifié ${t}`],
];
app.use('/api/articles', (req, res, next) => {
  if (req.method === 'GET') return next();
  const hit = ARTICLE_ACTIONS.find(([m, re]) => m === req.method && re.test(req.path));
  if (!hit) return next();
  const id = (hit[1].exec(req.path) || [])[1];
  const a = id && id !== 'import' ? store.getArticles().find((x) => x.id === id) : null;
  const before = a ? { title: a.title, metaTitle: a.metaTitle, metaDescription: a.metaDescription, keyword: a.keyword, html: a.htmlContent } : null;
  const body = req.body || {};
  const who = { name: req.session.name, device: req.session.device };
  res.on('finish', () => {
    if (res.statusCode >= 400) return;
    const t = before ? quote(before.title) : '';
    let summary = hit[3](t, { body });
    let details;
    if (hit[2] === 'article_modifie' && before) {
      const now = store.getArticles().find((x) => x.id === id);
      if (now) {
        const changed = ['title', 'metaTitle', 'metaDescription', 'keyword'].filter((k) => before[k] !== now[k]);
        const wb = rules.countWords(before.html), wa = rules.countWords(now.htmlContent);
        const labels = { title: 'titre', metaTitle: 'titre Google', metaDescription: 'description Google', keyword: 'mot-clé' };
        const parts = [...changed.map((k) => labels[k]), ...(before.html !== now.htmlContent ? [`texte (${wb} puis ${wa} mots)`] : [])];
        if (!parts.length) return; // enregistrement sans aucun changement
        summary = `a modifié ${t} : ${parts.join(', ')}`;
        details = { ...activity.lineDiff(blocksText(before.html), blocksText(now.htmlContent)), champs: Object.fromEntries(changed.map((k) => [labels[k], { avant: before[k], apres: now[k] }])) };
        if (before.title !== now.title) summary = summary.replace(t, `${t} (devenu ${quote(now.title)})`);
      }
    }
    if (hit[2] === 'article_ia') details = { consigne: activity.short(body.instruction, 1000) };
    act(who, hit[2], summary, details);
  });
  next();
});

// Présence : l'interface dit toutes les 20 s où en est la personne ; la liste des appareils connectés et le journal sont lisibles par les deux.
app.post('/api/presence', (req, res) => { const b = req.body || {}; auth.setPresence(req.session, b.view, b.detail); res.json({ ok: true }); });
app.get('/api/activity', wrap((req, res) => {
  const all = store.getActivity();
  const who = typeof req.query.who === 'string' ? req.query.who : '';
  const kind = typeof req.query.kind === 'string' ? req.query.kind : '';
  const limit = Math.min(500, Math.max(1, Number(req.query.limit) || 100));
  let list = all;
  if (who) list = list.filter((e) => e.who === who);
  if (kind) list = list.filter((e) => e.kind === kind || e.kind.startsWith(kind + '_'));
  res.json({
    version: version.info(), maxDevices: auth.maxDevices(), devices: auth.presenceList(req.session.sid),
    people: [...new Set(all.map((e) => e.who))], kinds: activity.KINDS, total: list.length,
    entries: list.slice(-limit).reverse(),
  });
}));
// Déconnecter un autre appareil (libère une place sur les 2).
app.post('/api/activity/disconnect', wrap((req, res) => {
  const sid = req.body && req.body.sid;
  if (typeof sid !== 'string') throw fail(400, 'Appareil inconnu.');
  if (sid === req.session.sid) throw fail(400, 'C\'est votre propre appareil : utilisez « Se déconnecter ».');
  const gone = auth.disconnect(sid);
  if (!gone) throw fail(404, 'Cet appareil n\'est plus connecté.');
  act(req, 'appareil', `a déconnecté l'appareil de ${gone.name} (${gone.device})`);
  res.json({ ok: true });
}));

// --- Etat de configuration (jamais les valeurs) ---
app.get('/api/status', (req, res) => {
  const st = secrets.status();
  const set = store.getSettings();
  res.json({
    simulate: isSimulated(),
    simulateFromSettings: typeof set.simulate === 'boolean',
    openrouter: !!(secrets.get('openrouterKey') && ai.effectiveModel(set)),
    wordpress: wp.configured(),
    wpUserFromServer: !!process.env.WP_USER,
    pagespeed: st.pagespeedKey.set,
    siteUrl: process.env.WP_BASE_URL || '',
    supportContact: process.env.SUPPORT_CONTACT || '',
  });
});

// --- Réglages ---
// Ce que le navigateur reçoit : jamais les clés, seulement leur état.
function publicSettings(s = store.getSettings()) {
  const { secrets: _hidden, ...rest } = s;
  return { ...rest, wpUser: (s.wpUser || '').trim(), secrets: secrets.status(), promptProblems: ai.promptProblems(s.systemPrompt), editPromptProblems: ai.promptProblems(s.editPrompt, ['title', 'htmlContent']) };
}

const clean = (v, max) => (typeof v === 'string' ? v.replace(/[\u0000-\u001f\u007f<>]/g, '').trim().slice(0, max) : '');

app.get('/api/settings', (req, res) => res.json(publicSettings()));

app.put('/api/settings', wrap((req, res) => {
  const b = req.body || {};
  const s = store.getSettings();
  const before = { systemPrompt: s.systemPrompt, editPrompt: s.editPrompt, minWords: s.minWords, maxWords: s.maxWords, zone: s.zone, brandName: s.brandName, autoDraft: s.autoDraft, simulate: s.simulate };
  const zone = b.zone !== undefined ? clean(b.zone, 80) : s.zone;
  const brandName = b.brandName !== undefined ? clean(b.brandName, 60) : s.brandName;
  if (!zone || !brandName) throw fail(400, 'La zone desservie et le nom commercial sont obligatoires.');
  if (b.simulate !== undefined && typeof b.simulate !== 'boolean') throw fail(400, 'Réglage invalide.');
  // Le modèle n'est PAS modifiable ici : il passe par POST /api/ai/model (test avant activation).
  if (b.systemPrompt !== undefined) {
    if (typeof b.systemPrompt !== 'string') throw fail(400, 'Instructions invalides.');
    const p = b.systemPrompt.replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
    if (p.length > ai.MAX_RULES_LENGTH) throw fail(400, `Le prompt est trop long (maximum ${ai.MAX_RULES_LENGTH} caractères).`);
    if (p.length < 80) throw fail(400, 'Le prompt est trop court pour être utile (80 caractères minimum). Utilisez « Rétablir le texte d\'origine » pour repartir du texte fourni.');
    s.systemPrompt = p;
  }
  if (b.editPrompt !== undefined) {
    if (typeof b.editPrompt !== 'string') throw fail(400, 'Prompt de correction invalide.');
    const p = b.editPrompt.replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
    if (p.length > ai.MAX_RULES_LENGTH) throw fail(400, `Le prompt de correction est trop long (maximum ${ai.MAX_RULES_LENGTH} caractères).`);
    if (p.length < 80) throw fail(400, 'Le prompt de correction est trop court (80 caractères minimum). Utilisez « Rétablir le texte d\'origine » pour repartir du texte fourni.');
    s.editPrompt = p;
  }
  const lim = (v, label) => { if (!Number.isInteger(v) || v < 50 || v > 3000) throw fail(400, `${label} : un nombre entier entre 50 et 3000.`); return v; };
  const minWords = b.minWords !== undefined ? lim(b.minWords, 'Longueur minimale') : s.minWords;
  const maxWords = b.maxWords !== undefined ? lim(b.maxWords, 'Longueur maximale') : s.maxWords;
  if (minWords > maxWords) throw fail(400, 'La longueur minimale ne peut pas dépasser la longueur maximale.');
  Object.assign(s, { zone, brandName, minWords, maxWords });
  if (typeof b.simulate === 'boolean') s.simulate = b.simulate;
  if (typeof b.autoDraft === 'boolean') s.autoDraft = b.autoDraft;
  store.saveSettings(s);
  // Journal : un enregistrement par changement, avec le détail des lignes ajoutées et retirées pour les prompts.
  if (s.systemPrompt !== before.systemPrompt) act(req, 'prompt', `a modifié le prompt de rédaction (${before.systemPrompt.length} puis ${s.systemPrompt.length} caractères)`, activity.lineDiff(before.systemPrompt, s.systemPrompt));
  if (s.editPrompt !== before.editPrompt) act(req, 'prompt_correction', `a modifié le prompt de correction par l'IA (${(before.editPrompt || '').length} puis ${s.editPrompt.length} caractères)`, activity.lineDiff(before.editPrompt, s.editPrompt));
  if (s.minWords !== before.minWords || s.maxWords !== before.maxWords) act(req, 'reglages', `a changé la longueur contrôlée : ${before.minWords} à ${before.maxWords} mots, puis ${s.minWords} à ${s.maxWords} mots`);
  if (s.zone !== before.zone) act(req, 'reglages', `a changé la zone desservie : « ${before.zone} » puis « ${s.zone} »`);
  if (s.brandName !== before.brandName) act(req, 'reglages', `a changé le nom commercial : « ${before.brandName} » puis « ${s.brandName} »`);
  if (s.autoDraft !== before.autoDraft) act(req, 'reglages', `a ${s.autoDraft ? 'activé' : 'désactivé'} le brouillon automatique sur WordPress`);
  if (s.simulate !== before.simulate) act(req, 'reglages', `a ${s.simulate ? 'activé' : 'désactivé'} le mode démonstration`);
  res.json(publicSettings(s));
}));

app.post('/api/topics', wrap((req, res) => {
  const keyword = clean(req.body && req.body.keyword, 100);
  const city = clean(req.body && req.body.city, 60);
  if (!keyword) throw fail(400, 'Le mot-clé principal est obligatoire.');
  const s = store.getSettings();
  if (s.topics.length >= 50) throw fail(400, 'Maximum 50 sujets.');
  if (s.topics.some((t) => t.keyword.toLowerCase() === keyword.toLowerCase() && (t.city || '').toLowerCase() === city.toLowerCase())) throw fail(409, 'Ce sujet existe déjà.');
  s.topics.push({ id: crypto.randomUUID(), keyword, city });
  store.saveSettings(s);
  act(req, 'sujets', `a ajouté le sujet « ${keyword} »${city ? ` (ville : ${city})` : ''}`);
  res.status(201).json(publicSettings(s));
}));

app.delete('/api/topics/:id', wrap((req, res) => {
  const s = store.getSettings();
  const gone = s.topics.find((t) => t.id === req.params.id);
  s.topics = s.topics.filter((t) => t.id !== req.params.id);
  store.saveSettings(s);
  if (gone) act(req, 'sujets', `a supprimé le sujet « ${gone.keyword} »${gone.city ? ` (ville : ${gone.city})` : ''}`);
  res.json(publicSettings(s));
}));

// Clés et identifiants : on peut les remplacer ou les effacer (chaîne vide), jamais les relire.
const SECRET_LIMITS = { openrouterKey: 400, wpAppPassword: 120, pagespeedKey: 200 };
app.put('/api/secrets', wrap((req, res) => {
  const b = req.body || {};
  const clean1 = (v, max, label) => {
    if (typeof v !== 'string') throw fail(400, `${label} : valeur invalide.`);
    const t = v.trim();
    if (t.length > max) throw fail(400, `${label} : valeur trop longue.`);
    if (/[\u0000-\u001f\u007f]/.test(t)) throw fail(400, `${label} : caractères non autorisés (ne collez que la clé, sans retour à la ligne).`);
    return t;
  };
  const labels = { openrouterKey: 'Clé OpenRouter', wpAppPassword: 'Mot de passe d\'application', pagespeedKey: 'Clé PageSpeed' };
  const updates = {};
  for (const name of Object.keys(SECRET_LIMITS)) if (b[name] !== undefined) updates[name] = clean1(b[name], SECRET_LIMITS[name], labels[name]);
  let wpUser;
  if (b.wpUser !== undefined) wpUser = clean1(b.wpUser, 100, 'Identifiant WordPress');
  if (!Object.keys(updates).length && wpUser === undefined) throw fail(400, 'Rien à enregistrer.');
  for (const [name, v] of Object.entries(updates)) secrets.set(name, v);
  if (wpUser !== undefined) { const s = store.getSettings(); s.wpUser = wpUser; store.saveSettings(s); }
  log.info('Clés ou identifiants modifiés depuis l\'interface (valeurs non journalisées)');
  act(req, 'cles', `a modifié : ${[...Object.entries(updates).map(([n, v]) => `${labels[n]} (${v ? 'enregistrée' : 'effacée'})`), ...(wpUser !== undefined ? ['identifiant WordPress'] : [])].join(', ')} (valeurs non journalisées)`);
  res.json(publicSettings());
}));

// Sauvegarde des réglages en un fichier (prompts, longueurs, sujets, entreprise). Jamais les clés ni les identifiants.
const EXPORTABLE = ['systemPrompt', 'editPrompt', 'minWords', 'maxWords', 'zone', 'brandName', 'autoDraft', 'topics'];
app.get('/api/settings/export', (req, res) => {
  const s = store.getSettings();
  const data = { app: 'citylock-reglages', version: 1, exportedAt: new Date().toISOString(), settings: Object.fromEntries(EXPORTABLE.map((k) => [k, s[k]])) };
  act(req, 'sauvegarde', 'a téléchargé une sauvegarde des réglages');
  res.set({ 'Content-Type': 'application/json; charset=utf-8', 'Content-Disposition': 'attachment; filename="reglages-citylock.json"' });
  res.send(JSON.stringify(data, null, 2));
});
// Restauration d'une sauvegarde : seuls les champs connus sont lus, chacun validé comme dans les réglages.
app.post('/api/settings/import', express.json({ limit: '2mb' }), wrap((req, res) => {
  const b = req.body || {};
  if (b.app !== 'citylock-reglages' || !b.settings || typeof b.settings !== 'object') throw fail(400, 'Ce fichier n\'est pas une sauvegarde des réglages CityLock.');
  const src = b.settings;
  const s = store.getSettings();
  const prevPrompt = s.systemPrompt;
  if (typeof src.systemPrompt === 'string') {
    const p = src.systemPrompt.replace(/\r\n/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim();
    if (p.length < 80 || p.length > ai.MAX_RULES_LENGTH) throw fail(400, 'Le prompt de la sauvegarde n\'a pas une longueur valide.');
    s.systemPrompt = p;
  }
  if (typeof src.editPrompt === 'string' && src.editPrompt.trim().length >= 80) s.editPrompt = src.editPrompt.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, ai.MAX_RULES_LENGTH);
  if (Number.isInteger(src.minWords) && Number.isInteger(src.maxWords) && src.minWords >= 50 && src.maxWords <= 3000 && src.minWords <= src.maxWords) { s.minWords = src.minWords; s.maxWords = src.maxWords; }
  if (typeof src.zone === 'string' && src.zone.trim()) s.zone = clean(src.zone, 80);
  if (typeof src.brandName === 'string' && src.brandName.trim()) s.brandName = clean(src.brandName, 60);
  if (typeof src.autoDraft === 'boolean') s.autoDraft = src.autoDraft;
  if (Array.isArray(src.topics)) s.topics = src.topics.slice(0, 50).filter((t) => t && typeof t.keyword === 'string' && t.keyword.trim()).map((t) => ({ id: crypto.randomUUID(), keyword: clean(t.keyword, 100), city: places.canonicalCity(t.city) }));
  act(req, 'sauvegarde', 'a restauré une sauvegarde des réglages (prompt, longueurs, sujets, entreprise)', activity.lineDiff(prevPrompt, s.systemPrompt));
  store.saveSettings(s);
  res.json(publicSettings(s));
}));

app.get('/api/ai/defaults', (req, res) => {
  const set = store.getSettings();
  res.json({ systemPrompt: ai.DEFAULT_RULES, maxLength: ai.MAX_RULES_LENGTH, minWords: rules.MIN_WORDS, maxWords: rules.MAX_WORDS, envModel: process.env.OPENROUTER_MODEL || '', activeModel: ai.effectiveModel(set), previousModel: set.aiModelPrevious || '', editPrompt: ai.DEFAULT_EDIT_RULES, activeEditModel: ai.editModelOf(set), presets: ai.models.PRESETS });
});

let lastAiTest = 0;
const aiCooldown = () => { if (Date.now() - lastAiTest < 2000) throw fail(429, 'Patientez quelques secondes avant de retester.'); lastAiTest = Date.now(); };

app.post('/api/ai/test', wrap(async (req, res) => {
  aiCooldown();
  res.json(await ai.testModel(store.getSettings()));
}));

// Changer de modèle : on le TESTE d'abord, et on ne l'active que si le test réussit.
// En cas d'échec, le modèle actuel est conservé (l'application ne reste jamais sans modèle).
app.post('/api/ai/model', wrap(async (req, res) => {
  const b = req.body || {};
  if (typeof b.model !== 'string') throw fail(400, 'Modèle invalide.');
  const candidate = ai.models.normalizeModelId(b.model);
  if (candidate && !ai.MODEL_PATTERN.test(candidate)) throw fail(400, 'Identifiant de modèle invalide. Copiez-le tel quel depuis openrouter.ai/models (exemple : openai/gpt-4.1-mini), sans espace.');
  const s = store.getSettings();
  const forEdit = b.target === 'edit'; // modèle de la correction par l'IA (sinon : modèle de rédaction)
  const current = forEdit ? ai.editModelOf(s) : ai.effectiveModel(s);
  if (isSimulated()) {
    return res.json({ ok: false, simulated: true, active: current, message: 'Mode démonstration : aucun test réel n\'est fait, le modèle n\'a pas été changé. Désactivez le mode démonstration (Réglages, Connexions) pour tester et activer un modèle.' });
  }
  aiCooldown();
  let tested;
  try { tested = await ai.testModel(s, forEdit && !candidate ? ai.DEFAULT_EDIT_MODEL : candidate); } catch (e) {
    const reason = e.simple || e.message;
    log.warn(`Test du modèle « ${candidate || '(modèle du serveur)'} » échoué : ${reason}`);
    return res.json({ ok: false, active: current, reason, message: `Ce modèle n'a pas répondu : ${reason}. Le modèle actuel est conservé : ${current || 'aucun'}.` });
  }
  if (forEdit) { if (candidate !== (s.editModel || '')) { s.editModel = candidate; store.saveSettings(s); } }
  else if (candidate !== (s.aiModel || '')) { s.aiModelPrevious = s.aiModel || ''; s.aiModel = candidate; store.saveSettings(s); }
  log.info(`Modèle ${forEdit ? 'de correction ' : ''}activé : ${tested.model}`);
  act(req, 'modele', `a activé le modèle ${tested.model}${forEdit ? ' pour la correction par l\'IA' : ' pour la rédaction'}`);
  res.json({ ok: true, model: tested.model, active: tested.model, message: `Modèle activé : ${tested.model}` });
}));

app.get('/api/wp/test', wrap(async (req, res) => res.json(await wp.testConnection())));

// Yoast : les champs (mot-clé, titre SEO, description) ne sont acceptés par WordPress que si le site les déclare.
app.get('/api/wp/yoast', wrap(async (req, res) => res.json(await wp.yoastStatus())));

app.post('/api/category/ensure', wrap(async (req, res) => {
  const id = await wp.ensureBlogCategory();
  const s = store.getSettings();
  s.blogCategoryId = id;
  store.saveSettings(s);
  res.json({ id });
}));

// --- Articles ---
const batch = { running: false, total: 0, done: 0, errors: [], notes: [], failed: [] };
const limitsNow = () => { const s = store.getSettings(); return { min: s.minWords || rules.MIN_WORDS, max: s.maxWords || rules.MAX_WORDS }; };
// Article importé de WordPress avec des éléments que l'outil ne sait pas afficher : on ne le modifie pas d'ici.
const assertEditable = (a) => { if (a.imported) throw fail(409, 'Cet article vient de WordPress et contient des éléments (images, mises en page) que l\'outil ne sait pas reproduire. Modifiez-le directement dans WordPress ; ici vous pouvez le programmer, le publier ou le remettre en brouillon.'); };
const checkArt = (a) => rules.checkArticle(a, limitsNow());
const articleView = (a) => arts.view(a, limitsNow());

const modeName = (sim) => (sim ? 'démonstration' : 'réel');
function assertSameMode(a, action) {
  if (!!a.simulated !== isSimulated()) throw fail(409, `Cet article a été créé en mode ${modeName(!!a.simulated)}. Repassez en mode ${modeName(!!a.simulated)} (Réglages, Connexions) pour le ${action}, ou supprimez-le.`);
}
const lastAuditPages = () => { const a = store.getAudits(); const l = a[a.length - 1]; return l && l.sitemapUrls ? l.sitemapUrls.slice(0, 40) : []; };
const makeRecord = (topic, art, extra = {}) => ({
  id: crypto.randomUUID(), topicId: topic.id || null, keyword: topic.keyword, city: topic.city || '',
  createdAt: new Date().toISOString(), status: 'a_relire', wpId: null, wpLink: null, simulated: isSimulated(),
  versionAt: new Date().toISOString(), versionLabel: 'Texte généré', ...art, ...extra,
});
const confirmLength = (a, flags) => {
  const c = checkArt(a);
  if (!c.inRange && !(flags && flags.confirmOutOfRange === true)) {
    throw fail(409, `Cet article compte ${c.words} mots (attendu ${c.limits.min} à ${c.limits.max}). Confirmez pour continuer quand même, ou régénérez-le.`, 'out_of_range');
  }
};
// Envoi en brouillon : crée l'article sur le site et note ce que WordPress contient réellement.
async function pushDraft(a) {
  const s = store.getSettings();
  let cat = s.blogCategoryId;
  if (!cat) { cat = await wp.ensureBlogCategory(); s.blogCategoryId = cat; store.saveSettings(s); }
  const post = await wp.createDraft(a, cat);
  Object.assign(a, { status: 'brouillon_wp', wpId: post.id, wpLink: post.link, yoast: !!post.yoast, wpSentAt: new Date().toISOString(), siteDirty: false });
  a.wpSyncHash = await liveHash(a);
}
// Empreinte du texte tel que WordPress l'a enregistré (au besoin celle de notre texte).
async function liveHash(a) {
  try { return arts.hashContent(a.simulated || isSimulated() ? a.htmlContent : await wp.getContent(a.wpId)); } catch { return arts.hashContent(a.htmlContent); }
}
// Le texte a-t-il été modifié directement dans WordPress depuis le dernier envoi ? Retourne un message si le site ne répond pas.
async function assertNoSiteConflict(a, force) {
  if (force || !a.wpSyncHash) return '';
  try {
    if (arts.hashContent(await wp.getContent(a.wpId)) !== a.wpSyncHash) {
      throw fail(409, 'Le texte a été modifié directement dans WordPress depuis le dernier envoi. Enregistrer ici écraserait ces changements. Confirmez pour les écraser.', 'wp_changed');
    }
  } catch (e) { if (e.code === 'wp_changed') throw e; return e.message; }
  return '';
}
const saveArticle = store.saveArticle; // enregistre UN article sur la liste la plus récente (voir lib/store.js)
const findArticle = (id) => {
  const list = store.getArticles();
  const a = list.find((x) => x.id === id);
  if (!a) throw fail(404, 'Article introuvable.');
  return { list, a };
};

// Articles programmés : on demande à WordPress s'il les a publiés (au plus toutes les 2 minutes).
let lastSync = 0;
async function syncScheduled() {
  if (isSimulated() || Date.now() - lastSync < Number(process.env.SYNC_MIN_INTERVAL_MS ?? 120000)) return;
  const due = store.getArticles().filter((a) => a.status === 'programme' && !a.simulated && a.wpId && a.scheduledAt && Date.now() > new Date(a.scheduledAt).getTime() + 2 * 60000);
  if (!due.length) return;
  lastSync = Date.now();
  for (const x of due) {
    try {
      const r = await wp.getStatus(x.wpId);
      const a = store.getArticles().find((y) => y.id === x.id);
      if (!a || a.status !== 'programme') continue;
      if (r.status === 'publish') {
        Object.assign(a, { status: 'publie', publishedAt: a.scheduledAt, wpLink: r.link || a.wpLink, publishedBy: 'programmation' });
        saveArticle(a); journal.logEvent(a, 'publication', { by: 'programmation' }, new Date(a.scheduledAt));
      } else if (r.status === 'draft') { a.status = 'brouillon_wp'; delete a.scheduledAt; saveArticle(a); }
    } catch (e) { log.warn('Suivi d\'un article programmé impossible', e); }
  }
}

app.get('/api/places', (req, res) => res.json({ places: places.PLACES, departments: places.DEPARTMENTS.map(([name, phrase]) => ({ name, phrase })) }));

app.get('/api/month', wrap((req, res) => {
  // Bilan du mois en cours (heure de Paris) : publiés, programmés, à relire, et les 5 prochaines publications.
  const month = dates.todayParis().slice(0, 7);
  const mine = store.getArticles().filter((a) => !!a.simulated === isSimulated());
  const inMonth = (iso) => iso && new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(new Date(iso)).slice(0, 7) === month;
  const published = mine.filter((a) => a.status === 'publie' && inMonth(a.publishedAt));
  const next = mine.filter((a) => a.status === 'programme' && a.scheduledAt).sort((x, y) => x.scheduledAt.localeCompare(y.scheduledAt)).slice(0, 5).map((a) => ({ id: a.id, title: a.title, at: a.scheduledAt }));
  res.json({ month, published: published.length, scheduled: mine.filter((a) => a.status === 'programme').length, toReview: mine.filter((a) => ['a_relire', 'brouillon_wp'].includes(a.status)).length, next });
}));

app.get('/api/articles', wrap(async (req, res) => { await syncScheduled(); res.json(store.getArticles().map(articleView).reverse()); }));

// Retrouve les brouillons et articles programmés présents sur WordPress (après une réinitialisation du tableau de bord, par exemple).
// WordPress est la source de vérité : on n'ajoute que ce qui manque, et on aligne le statut de ce qui existe déjà.
const norm = (h) => arts.hashContent(h);
async function importFromWp() {
  if (isSimulated()) throw fail(400, 'Mode démonstration : aucune récupération depuis WordPress.');
  if (!wp.configured()) throw fail(400, 'WordPress n\'est pas configuré (Réglages, Connexions).');
  let posts;
  try { posts = await wp.listPosts(); } catch (e) { throw fail(502, 'Impossible de lire les articles de WordPress : ' + e.message); }
  const list = store.getArticles();
  let added = 0, updated = 0;
  for (const p of posts) {
    const status = p.status === 'future' ? 'programme' : 'brouillon_wp';
    const scheduledAt = p.status === 'future' && p.date_gmt ? new Date(p.date_gmt + 'Z').toISOString() : undefined;
    const known = list.find((a) => a.wpId === p.id && !a.simulated);
    if (known) {
      if (known.status !== status || (scheduledAt && known.scheduledAt !== scheduledAt)) { known.status = status; if (scheduledAt) known.scheduledAt = scheduledAt; else delete known.scheduledAt; updated += 1; }
      continue;
    }
    const raw = (p.content && (p.content.raw || p.content.rendered)) || '';
    const meta = p.meta && typeof p.meta === 'object' && !Array.isArray(p.meta) ? p.meta : {};
    const title = ((p.title && (p.title.raw || p.title.rendered)) || '').trim() || '(sans titre)';
    const html = ai.sanitizeHtml(raw);
    const kw = String(meta._yoast_wpseo_focuskw || '').trim() || title;
    // Brouillon : date_gmt = date de création. Programmé : date_gmt est la date future, on prend la dernière modification.
    const wpDate = (p.status === 'future' ? p.modified_gmt : p.date_gmt) || '';
    const created = wpDate && !isNaN(new Date(wpDate + 'Z')) ? new Date(wpDate + 'Z').toISOString() : new Date().toISOString();
    list.push({
      id: crypto.randomUUID(), topicId: null, keyword: kw, focusKeyphrase: kw, city: '', createdAt: created, status, wpId: p.id, wpLink: p.link, simulated: false,
      title, metaTitle: String(meta._yoast_wpseo_title || '').replace(/\s*%%sep%%\s*%%sitename%%\s*$/, '') || title, metaDescription: String(meta._yoast_wpseo_metadesc || ''),
      slug: p.slug || ai.slugify(title), htmlContent: html, internalLinkSuggestions: [], faitsAVerifier: [], warnings: [], wordCount: rules.countWords(html),
      versionAt: new Date().toISOString(), versionLabel: 'Récupéré depuis WordPress', yoast: !!meta._yoast_wpseo_focuskw,
      wpSyncHash: arts.hashContent(raw), imported: norm(html) !== norm(raw), ...(scheduledAt ? { scheduledAt } : {}),
    });
    added += 1;
  }
  if (added || updated) store.saveArticles(list);
  return { added, updated, found: posts.length };
}
app.post('/api/articles/import', wrap(async (req, res) => res.json(await importFromWp())));

// Supprime les articles de démonstration (localement seulement : ils n'existent pas vraiment sur le site).
app.post('/api/articles/purge-demo', wrap((req, res) => {
  const list = store.getArticles();
  const keep = list.filter((a) => !a.simulated);
  store.saveArticles(keep);
  res.json({ removed: list.length - keep.length });
}));

app.get('/api/publications', (req, res) => res.json(journal.getLog().slice(-100).reverse()));

// ---------- Rédiger : un article, ou plusieurs ----------
// Un appel payant à la demande : 1 toutes les 3 secondes, 40 articles par jour (garde-fou contre les erreurs et les boucles).
const writeCount = { day: '', n: 0 };
let lastWriteAt = 0;
const writesPerDay = () => Number(process.env.WRITES_PER_DAY) || 40;
const writeCooldown = () => (process.env.WRITE_COOLDOWN_MS !== undefined ? Number(process.env.WRITE_COOLDOWN_MS) : 3000);
const parisDay = () => new Intl.DateTimeFormat('fr-CA', { timeZone: 'Europe/Paris' }).format(new Date());
function takeWriteSlot(n = 1) {
  if (Date.now() - lastWriteAt < writeCooldown()) throw fail(429, 'Patientez quelques secondes avant une nouvelle rédaction.');
  const day = parisDay();
  if (writeCount.day !== day) { writeCount.day = day; writeCount.n = 0; }
  if (writeCount.n + n > writesPerDay()) throw fail(429, `Limite de ${writesPerDay()} articles rédigés par jour atteinte (pour limiter les appels payants).${n > 1 ? ` Vous en demandez ${n}, il en reste ${Math.max(0, writesPerDay() - writeCount.n)}.` : ''} Réessayez demain.`);
  lastWriteAt = Date.now();
  writeCount.n += n;
}
function assertWriteReady(s) {
  if (isSimulated()) return;
  if (!secrets.get('openrouterKey')) throw fail(400, 'La clé OpenRouter n\'est pas configurée. Saisissez-la dans Réglages, Connexions.');
  if (!ai.effectiveModel(s)) throw fail(400, 'Aucun modèle OpenRouter choisi. Indiquez-en un dans Réglages, Rédaction.');
}
function resolveTopic(b, s) {
  if (b.topicId) {
    const t = s.topics.find((x) => x.id === b.topicId);
    if (!t) throw fail(404, 'Sujet introuvable : il a peut-être été supprimé.');
    return { ...t, instructions: briefing(b.instructions), documents: docs.cleanDocuments(b.documents) };
  }
  const keyword = clean(b.keyword, 100);
  if (!keyword) throw fail(400, 'Choisissez un sujet de la liste ou saisissez un mot-clé.');
  return { id: null, keyword, city: places.canonicalCity(b.city), instructions: briefing(b.instructions), documents: docs.cleanDocuments(b.documents) };
}

// Consignes facultatives de l'utilisateur pour UN article (complément du prompt). Texte brut, longueur limitée.
function briefing(v) {
  if (typeof v !== 'string') return '';
  return v.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f<>]/g, '').replace(/\s+\n/g, '\n').trim().slice(0, MAX_BRIEFING);
}
const MAX_BRIEFING = 8000; // consignes supplémentaires : 8 000 caractères (1 000 auparavant)
// Les derniers titres du blog (hors l'article donné) : le nouvel article ne doit pas leur ressembler.
const recentTitles = (exceptId) => store.getArticles().filter((x) => x.id !== exceptId && !!x.simulated === isSimulated()).sort((x, y) => String(y.createdAt).localeCompare(String(x.createdAt))).slice(0, 8).map((x) => activity.short(x.title, 120));

// Brouillon automatique : chaque article rédigé est aussitôt mis en brouillon sur WordPress (invisible du public), pour ne jamais être
// perdu si le tableau de bord est réinitialisé. Un échec n'annule pas l'article : il reste ici « en attente ».
async function autoDraftIfWanted(rec, s) {
  if (s.autoDraft === false || isSimulated() || !wp.configured()) return '';
  try { await pushDraft(rec); saveArticle(rec); return ''; } catch (e) { log.warn('Brouillon automatique impossible', e); return e.message; }
}

// Mode « Un article » : rédigé, rangé dans « Articles » (en attente), prêt à être modifié, envoyé ou programmé.
app.post('/api/write/one', express.json({ limit: '3mb' }), wrap(async (req, res) => {
  const s = store.getSettings();
  const topic = resolveTopic(req.body || {}, s);
  topic.recentTitles = recentTitles();
  assertWriteReady(s);
  takeWriteSlot(1);
  const art = await ai.generateArticle(topic, s, lastAuditPages());
  const rec = makeRecord(topic, art, { ...(topic.instructions ? { briefing: topic.instructions } : {}), ...(topic.documents.length ? { briefingDocs: topic.documents } : {}) });
  store.saveArticles([...store.getArticles(), rec]);
  const draftErr = await autoDraftIfWanted(rec, s);
  act(req, 'article_genere', `a rédigé « ${rec.title} » (mot-clé : ${rec.keyword}${rec.city ? `, ville : ${rec.city}` : ''}) · ${rules.countWords(rec.htmlContent)} mots · modèle ${rec.modelUsed}`, { keyword: rec.keyword, city: rec.city || '', consignes: activity.short(rec.briefing || '', 600), documents: (topic.documents || []).map((d) => `${d.name} (${d.text.length} caractères)`), modele: rec.modelUsed });
  res.json({ article: articleView(rec), ...(draftErr ? { draftError: draftErr } : {}) });
}));

// Ce qui serait envoyé à l'IA pour ce sujet (pour vérifier que le sujet et la ville sont bien pris en compte).
app.post('/api/write/preview', express.json({ limit: '3mb' }), wrap((req, res) => {
  const s = store.getSettings();
  const topic = resolveTopic(req.body || {}, s);
  topic.recentTitles = recentTitles();
  res.json({ sent: ai.previewPrompt(topic, s, lastAuditPages()), problems: ai.promptProblems(s.systemPrompt) });
}));

// Mode « Plusieurs articles » : propose un planning. Soit `count` articles (1 à 20), espacés de `spacingDays` jours,
// soit `months` mois à `perMonth` articles par mois. Les sujets de la liste sont pris dans l'ordre.
app.post('/api/write/plan', wrap((req, res) => {
  const b = req.body || {};
  if (!dates.isDate(b.startDate)) throw fail(400, 'Choisissez la date du premier article.');
  if (b.startDate < dates.todayParis()) throw fail(400, 'La date du premier article doit être aujourd\'hui ou plus tard.');
  const topics = store.getSettings().topics;
  let items;
  if (b.count !== undefined) {
    const count = Number(b.count), spacing = b.spacingDays === undefined ? 7 : Number(b.spacingDays);
    if (!Number.isInteger(count) || count < 1 || count > 20) throw fail(400, 'Le nombre d\'articles doit être entre 1 et 20.');
    if (!Number.isInteger(spacing) || spacing < 0 || spacing > 60) throw fail(400, 'L\'écart entre deux articles doit être entre 0 et 60 jours.');
    items = dates.buildPlanCount({ count, spacingDays: spacing, startDate: b.startDate, topics });
  } else {
    const months = Number(b.months), perMonth = Number(b.perMonth);
    if (!Number.isInteger(months) || months < 1 || months > 6) throw fail(400, 'Le nombre de mois doit être entre 1 et 6.');
    if (!Number.isInteger(perMonth) || perMonth < 1 || perMonth > 3) throw fail(400, 'Le nombre d\'articles par mois doit être entre 1 et 3.');
    items = dates.buildPlan({ months, perMonth, startDate: b.startDate, topics });
  }
  res.json({ items, missing: items.filter((i) => !i.topicId).length });
}));

// Rédige tous les articles du planning, en arrière-plan, en brouillons à relire (rien n'est envoyé sur le site).
app.post('/api/write/batch', wrap((req, res) => {
  if (batch.running) throw fail(409, 'Une rédaction est déjà en cours.');
  const s = store.getSettings();
  const items = Array.isArray(req.body && req.body.items) ? req.body.items : [];
  if (!items.length || items.length > 20) throw fail(400, 'Le planning doit contenir de 1 à 20 articles.');
  const today = dates.todayParis(), limit = dates.addDays(today, 400);
  const todo = items.map((it) => {
    const topic = resolveTopic(it || {}, s);
    if (!dates.isDate(it.plannedDate) || it.plannedDate < today || it.plannedDate > limit) throw fail(400, `Date invalide pour « ${topic.keyword} » : choisissez une date entre aujourd'hui et dans 400 jours.`);
    return { topic, plannedDate: it.plannedDate };
  });
  assertWriteReady(s);
  takeWriteSlot(todo.length);
  Object.assign(batch, { running: true, total: todo.length, done: 0, errors: [], notes: [], failed: [] });
  const who = { name: req.session.name, device: req.session.device };
  act(who, 'lot', `a lancé la rédaction de ${todo.length} article${todo.length > 1 ? 's' : ''} : ${todo.map((t) => t.topic.keyword).join(' ; ')}`);
  res.status(202).json({ started: todo.length });

  (async () => {
    const pages = lastAuditPages();
    for (const { topic, plannedDate } of todo) {
      try {
        topic.recentTitles = recentTitles();
        const art = await ai.generateArticle(topic, s, pages);
        const rec = makeRecord(topic, art, { plannedDate });
        store.saveArticles([...store.getArticles(), rec]);
        const draftErr = await autoDraftIfWanted(rec, s);
        act(who, 'article_genere', `« ${rec.title} » rédigé dans le lot (mot-clé : ${rec.keyword}${rec.city ? `, ville : ${rec.city}` : ''}, date prévue ${plannedDate}) · ${rules.countWords(rec.htmlContent)} mots · modèle ${rec.modelUsed}`, { keyword: rec.keyword, city: rec.city || '', modele: rec.modelUsed });
        if (draftErr) batch.notes.push(`« ${topic.keyword} » : rédigé, mais pas encore mis en brouillon sur WordPress (${draftErr}). Il reste ici ; utilisez « Envoyer en brouillon ».`);
        const c = checkArt(rec);
        if (!c.inRange) batch.notes.push(`« ${topic.keyword} » : ${c.words} mots (attendu ${c.limits.min} à ${c.limits.max}). À régénérer ou à corriger avant de le programmer.`);
      } catch (e) {
        log.error(`Rédaction échouée pour « ${topic.keyword} »`, e);
        batch.errors.push(`${topic.keyword} : ${e.message}`);
        act(who, 'lot', `Échec de la rédaction de « ${topic.keyword} » : ${e.message}`);
        batch.failed.push({ keyword: topic.keyword, city: topic.city || '', plannedDate }); // pour le bouton « Relancer »
      }
      batch.done += 1;
    }
    batch.running = false;
  })().catch((e) => { log.error('Rédaction en lot en échec', e); batch.running = false; });
}));

app.get('/api/write/status', (req, res) => res.json(batch));

// Doit rester APRÈS les routes fixes de /api/articles/... : « :id » intercepterait leur nom.
// Contrôle SEO : on relit l'article sur le site (champs Yoast, adresse, texte) ; sans site (démonstration, pas encore envoyé), on contrôle le texte local.
app.get('/api/articles/:id/seo', wrap(async (req, res) => {
  const { a } = findArticle(req.params.id);
  const siteUrl = process.env.WP_BASE_URL || '';
  const local = { slug: a.slug, meta: { _yoast_wpseo_focuskw: a.focusKeyphrase || a.keyword, _yoast_wpseo_title: `${a.metaTitle || a.title} %%sep%% %%sitename%%`, _yoast_wpseo_metadesc: a.metaDescription }, content: a.htmlContent };
  if (!a.wpId || a.simulated || isSimulated() || !!a.simulated !== isSimulated()) return res.json({ source: 'local', ...seoCheck.analyze(a, local, siteUrl) });
  let live;
  try { live = await wp.readBack(a.wpId); } catch (e) { throw fail(502, 'Impossible de relire l\'article sur le site : ' + e.message); }
  res.json({ source: 'site', siteStatus: live.status, ...seoCheck.analyze(a, live, siteUrl) });
}));

app.get('/api/articles/:id', wrap((req, res) => res.json(articleView(findArticle(req.params.id).a))));

// ---------- Modification manuelle, historique, régénération ----------
const lines = (v) => (Array.isArray(v) ? v : String(v || '').split(/\r?\n/)).map((x) => clean(String(x), 300)).filter(Boolean).slice(0, 30);

// Valide les champs reçus. Seuls les champs présents sont retournés.
function cleanEditFields(b) {
  const f = {};
  if (b.title !== undefined) { f.title = clean(b.title, 200); if (!f.title) throw fail(400, 'Le titre est obligatoire.'); }
  if (b.metaTitle !== undefined) f.metaTitle = clean(b.metaTitle, 300);
  if (b.metaDescription !== undefined) f.metaDescription = clean(b.metaDescription, 500);
  if (b.keyword !== undefined) { f.keyword = clean(b.keyword, 100); if (!f.keyword) throw fail(400, 'Le mot-clé principal est obligatoire.'); }
  if (b.slug !== undefined) f.slug = ai.slugify(String(b.slug)).slice(0, 80);
  if (b.htmlContent !== undefined) {
    if (typeof b.htmlContent !== 'string') throw fail(400, 'Texte invalide.');
    if (b.htmlContent.length > 60000) throw fail(400, 'Le texte est trop long (60 000 caractères maximum).');
    f.htmlContent = ai.sanitizeHtml(b.htmlContent.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, ''));
    if (!f.htmlContent) throw fail(400, 'Le texte est vide.');
  }
  if (b.faitsAVerifier !== undefined) f.faitsAVerifier = lines(b.faitsAVerifier);
  if (f.slug === '' && f.title) f.slug = ai.slugify(f.title).slice(0, 80);
  return f;
}

// Enregistre un changement (modification, retour arrière, régénération) et, si l'article est déjà un brouillon
// sur le site, met aussi ce brouillon à jour. Sans cela, publier enverrait l'ancien texte.
async function commitEdit(list, a, fields, label, { force = false } = {}) {
  const onSite = ['brouillon_wp', 'programme'].includes(a.status) && !!a.wpId && !a.simulated;
  if (onSite) assertSameMode(a, 'modifier');
  const checkError = onSite ? await assertNoSiteConflict(a, force) : '';
  if (fields) arts.applyFields(a, fields, label, limitsNow());
  let syncError = '';
  if (onSite) {
    if (checkError) { a.siteDirty = true; syncError = checkError; }
    else {
      try { const u = await wp.updateDraft(a.wpId, a); a.yoast = !!u.yoast; a.wpSyncHash = await liveHash(a); a.siteDirty = false; } catch (e) { a.siteDirty = true; syncError = e.message; log.error('Mise à jour du brouillon sur le site échouée', e); }
    }
  }
  saveArticle(a);
  return { article: articleView(a), syncError, siteUpdated: onSite && !syncError };
}

app.put('/api/articles/:id', wrap(async (req, res) => {
  const { list, a } = findArticle(req.params.id);
  assertEditable(a);
  if (a.status === 'publie') throw fail(409, 'Cet article est publié : modifiez-le directement dans WordPress.');
  const fields = cleanEditFields(req.body || {});
  const changed = !arts.sameFields(a, fields);
  if (!changed && !a.siteDirty) return res.json({ article: articleView(a), unchanged: true });
  res.json(await commitEdit(list, a, changed ? fields : null, 'Modification manuelle', { force: !!(req.body && req.body.force) }));
}));

// Correction par l'IA : l'utilisateur dit quoi changer, l'IA renvoie l'article corrigé. L'ancien texte est gardé dans l'historique
// (retour arrière en un clic) et le contrôle SEO avant/après dit si la correction a dégradé quelque chose.
const localLive = (a) => ({ slug: a.slug, meta: { _yoast_wpseo_focuskw: a.focusKeyphrase || a.keyword, _yoast_wpseo_title: `${a.metaTitle || a.title} %%sep%% %%sitename%%`, _yoast_wpseo_metadesc: a.metaDescription }, content: a.htmlContent });
app.post('/api/articles/:id/ai-edit', wrap(async (req, res) => {
  const { list, a } = findArticle(req.params.id);
  assertEditable(a);
  if (a.status === 'publie') throw fail(409, 'Cet article est publié : modifiez-le directement dans WordPress.');
  const b = req.body || {};
  const instruction = typeof b.instruction === 'string' ? b.instruction.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '').trim().slice(0, 2000) : '';
  if (instruction.length < 5) throw fail(400, 'Expliquez ce qu\'il faut changer (quelques mots au minimum).');
  const s = store.getSettings();
  if (!isSimulated() && !secrets.get('openrouterKey')) throw fail(400, 'La clé OpenRouter n\'est pas configurée. Saisissez-la dans Réglages, Connexions.');
  takeWriteSlot(1);
  const siteUrl = process.env.WP_BASE_URL || '';
  const before = seoCheck.analyze(a, localLive(a), siteUrl);
  const edited = await ai.editArticle(a, instruction, s);
  // Le mot-clé ne change jamais ; l'adresse de la page non plus si l'article est déjà sur le site (le lien publié ne doit pas casser).
  const fields = { title: edited.title, metaTitle: edited.metaTitle || a.metaTitle, metaDescription: edited.metaDescription || a.metaDescription, htmlContent: edited.htmlContent, faitsAVerifier: edited.faitsAVerifier };
  if (!a.wpId) fields.slug = edited.slug || a.slug;
  a.lastEditModel = edited.modelUsed;
  const result = await commitEdit(list, a, fields, 'Correction par l\'IA', { force: b.force === true });
  const after = seoCheck.analyze(a, localLive(a), siteUrl);
  const summarize = (r) => ({ missing: r.missing, ko: r.items.filter((i) => !i.ok).map((i) => i.label) });
  const worse = after.items.filter((i, k) => before.items[k].ok && !i.ok).map((i) => i.label);
  res.json({ ...result, model: edited.modelUsed, seo: { before: summarize(before), after: summarize(after), worse } });
}));

app.put('/api/articles/:id/planned', wrap((req, res) => {
  const { a } = findArticle(req.params.id);
  if (a.status === 'publie') throw fail(409, 'Cet article est déjà publié.');
  const d = req.body && req.body.plannedDate;
  if (d !== '' && !dates.isDate(d)) throw fail(400, 'Date invalide.');
  a.plannedDate = d || undefined;
  saveArticle(a);
  res.json(articleView(a));
}));

app.get('/api/articles/:id/versions', wrap((req, res) => res.json({ versions: arts.versionList(findArticle(req.params.id).a) })));

// Revenir à une version précédente (par défaut la dernière). L'état actuel est gardé dans l'historique : rien n'est perdu.
app.post('/api/articles/:id/revert', wrap(async (req, res) => {
  const { list, a } = findArticle(req.params.id);
  if (a.status === 'publie') throw fail(409, 'Cet article est publié : modifiez-le directement dans WordPress.');
  const versions = a.versions || [];
  if (!versions.length) throw fail(409, 'Il n\'y a pas de version précédente.');
  const idx = req.body && req.body.index !== undefined ? Number(req.body.index) : versions.length - 1;
  if (!Number.isInteger(idx) || idx < 0 || idx >= versions.length) throw fail(400, 'Version introuvable.');
  const v = versions[idx];
  a.versions = versions.filter((_, i) => i !== idx);
  const fields = { title: v.title, metaTitle: v.metaTitle, metaDescription: v.metaDescription, slug: v.slug, keyword: v.keyword, htmlContent: v.htmlContent, faitsAVerifier: [...v.faitsAVerifier] };
  res.json(await commitEdit(list, a, fields, 'Version restaurée', { force: !!(req.body && req.body.force) }));
}));

// Régénérer : un nouvel article pour le même sujet. L'ancien texte reste dans l'historique.
app.post('/api/articles/:id/regenerate', wrap(async (req, res) => {
  const { list, a } = findArticle(req.params.id);
  assertEditable(a);
  if (a.status === 'publie') throw fail(409, 'Cet article est publié : il ne peut plus être régénéré ici.');
  assertSameMode(a, 'régénérer');
  const s = store.getSettings();
  if (!isSimulated()) {
    if (!secrets.get('openrouterKey')) throw fail(400, 'La clé OpenRouter n\'est pas configurée. Saisissez-la dans Réglages, Connexions.');
    if (!ai.effectiveModel(s)) throw fail(400, 'Aucun modèle OpenRouter choisi. Indiquez-en un dans Réglages, Rédaction.');
  }
  takeWriteSlot(1);
  const art = await ai.generateArticle({ keyword: a.keyword, city: a.city, instructions: a.briefing || '', documents: a.briefingDocs || [], recentTitles: recentTitles(a.id) }, s, lastAuditPages());
  a.modelUsed = art.modelUsed;
  a.internalLinkSuggestions = art.internalLinkSuggestions;
  a.focusKeyphrase = art.focusKeyphrase || a.keyword; a.imageAlt = art.imageAlt;
  const fields = { title: art.title, metaTitle: art.metaTitle, metaDescription: art.metaDescription, slug: art.slug, htmlContent: art.htmlContent, faitsAVerifier: art.faitsAVerifier };
  res.json(await commitEdit(list, a, fields, 'Régénération', { force: !!(req.body && req.body.force) }));
}));

// Aperçu et contrôle d'un texte en cours d'écriture (rien n'est enregistré).
app.post('/api/preview', wrap((req, res) => {
  const b = req.body || {};
  if (b.htmlContent !== undefined && typeof b.htmlContent !== 'string') throw fail(400, 'Texte invalide.');
  const html = ai.sanitizeHtml(String(b.htmlContent || '').slice(0, 60000));
  const check = checkArt({ title: clean(b.title, 200), metaTitle: clean(b.metaTitle, 300), metaDescription: clean(b.metaDescription, 500), htmlContent: html, faitsAVerifier: lines(b.faitsAVerifier) });
  res.json({ html, check });
}));

app.post('/api/articles/:id/send', wrap(async (req, res) => {
  const { a } = findArticle(req.params.id);
  if (a.status !== 'a_relire') throw fail(409, 'Cet article est déjà sur le site.');
  assertSameMode(a, 'envoyer');
  confirmLength(a, req.body);
  await pushDraft(a);
  saveArticle(a);
  res.json(articleView(a));
}));

// ---------- Programmer : WordPress publie l'article tout seul à la date choisie ----------
const MARKER_MSG = 'Le texte contient encore « [SOURCE A VERIFIER] ». Remplacez ce marqueur par une vraie source (ou supprimez la phrase), puis réessayez.';
function whenOf(body) {
  const b = body || {};
  if (!dates.isDate(b.date)) throw fail(400, 'Choisissez une date de publication.');
  const [hh, mm] = /^\d{2}:\d{2}$/.test(b.time || '') ? b.time.split(':').map(Number) : [10, 0];
  const when = dates.parisToUtc(b.date, hh, mm);
  if (when.getTime() < Date.now() + 5 * 60000) throw fail(400, 'La date de publication doit être dans le futur (au moins 5 minutes).');
  if (when.getTime() > Date.now() + 400 * 86400000) throw fail(400, 'La date de publication est trop lointaine (400 jours au maximum).');
  return when;
}
async function scheduleOne(a, when, flags = {}) {
  if (!['a_relire', 'brouillon_wp', 'programme'].includes(a.status)) throw fail(409, 'Cet article ne peut pas être programmé.');
  assertSameMode(a, 'programmer');
  if (a.siteDirty) throw fail(409, 'Vos dernières modifications ne sont pas encore envoyées sur le site. Ouvrez « Modifier » et enregistrez à nouveau pour réessayer.', 'site_dirty');
  if (a.htmlContent.includes(rules.MARKER)) throw fail(409, MARKER_MSG, 'marker');
  confirmLength(a, flags);
  const others = checkArt(a).issues.filter((i) => i.blocking && i.code !== 'length');
  if (others.length && flags.confirmIssues !== true) throw fail(409, `Cet article a des points à vérifier : ${others.map((i) => i.message).join(' ')} Confirmez pour le programmer quand même.`, 'issues');
  if (a.wpId && !a.simulated) {
    const err = await assertNoSiteConflict(a, flags.force === true);
    if (err) throw new Error(err);
    if (!isSimulated() && (await wp.getContent(a.wpId)).includes(rules.MARKER)) throw fail(409, MARKER_MSG, 'marker');
  }
  const s = store.getSettings();
  let cat = s.blogCategoryId;
  if (!cat && !a.wpId) { cat = await wp.ensureBlogCategory(); s.blogCategoryId = cat; store.saveSettings(s); }
  const post = await wp.schedule(a, when, cat);
  Object.assign(a, { status: 'programme', wpId: post.id, wpLink: post.link, yoast: !!post.yoast, scheduledAt: when.toISOString(), wpSentAt: a.wpSentAt || new Date().toISOString(), siteDirty: false });
  a.wpSyncHash = await liveHash(a);
  saveArticle(a);
  journal.logEvent(a, 'programmation', { forAt: a.scheduledAt });
}

app.post('/api/articles/:id/schedule', wrap(async (req, res) => {
  const { a } = findArticle(req.params.id);
  await scheduleOne(a, whenOf(req.body), req.body || {});
  res.json(articleView(a));
}));

// Programme d'un coup tous les articles prêts qui ont une date prévue. Aucun point à vérifier n'est ignoré :
// un article avec un souci (longueur, mot interdit, source, fait à vérifier) est laissé de côté, avec la raison.
app.post('/api/articles/schedule-all', wrap(async (req, res) => {
  const out = { scheduled: [], skipped: [] };
  const acceptFacts = !!(req.body && req.body.acceptFacts === true);
  const todo = store.getArticles().filter((a) => ['a_relire', 'brouillon_wp'].includes(a.status) && a.plannedDate && !!a.simulated === isSimulated()).sort((x, y) => x.plannedDate.localeCompare(y.plannedDate));
  for (const x of todo) {
    const a = store.getArticles().find((y) => y.id === x.id);
    if (!a) continue;
    // Longueur, mot interdit et marqueur de source : jamais ignorés. Les « faits à vérifier » ne le sont que si vous l'avez confirmé.
    const reasons = checkArt(a).issues.filter((i) => i.blocking && (i.code !== 'facts' || !acceptFacts)).map((i) => i.message);
    if (reasons.length) { out.skipped.push({ id: a.id, title: a.title, reasons }); continue; }
    try {
      await scheduleOne(a, whenOf({ date: a.plannedDate }), { confirmIssues: acceptFacts });
      out.scheduled.push({ id: a.id, title: a.title, at: a.scheduledAt });
    } catch (e) { out.skipped.push({ id: a.id, title: a.title, reasons: [e.message] }); }
  }
  res.json(out);
}));

app.post('/api/articles/:id/unschedule', wrap(async (req, res) => {
  const { a } = findArticle(req.params.id);
  if (a.status !== 'programme') throw fail(409, 'Cet article n\'est pas programmé.');
  assertSameMode(a, 'annuler la programmation');
  if (!a.simulated) await wp.unschedule(a.wpId);
  a.status = 'brouillon_wp'; delete a.scheduledAt;
  saveArticle(a);
  journal.logEvent(a, 'annulation');
  res.json(articleView(a));
}));

app.post('/api/articles/:id/publish', wrap(async (req, res) => {
  const { a } = findArticle(req.params.id);
  if (!req.body || req.body.validated !== true) throw fail(400, 'Vous devez confirmer « J\'ai relu et validé ».');
  if (!['a_relire', 'brouillon_wp', 'programme'].includes(a.status)) throw fail(409, 'Cet article est déjà publié.');
  assertSameMode(a, 'publier');
  if (a.siteDirty) throw fail(409, 'Vos dernières modifications ne sont pas encore envoyées sur le site. Ouvrez « Modifier » et enregistrez à nouveau pour réessayer.', 'site_dirty');
  confirmLength(a, req.body);
  // Publication directe d'un article pas encore envoyé : on le crée d'abord sur le site, puis on le publie.
  if (a.status === 'a_relire') {
    if (a.htmlContent.includes(rules.MARKER)) throw fail(409, MARKER_MSG, 'marker');
    await pushDraft(a);
    saveArticle(a);
  }
  // Garde-fou : on relit le texte réellement présent dans WordPress (il a pu être corrigé là-bas).
  if (!isSimulated() && (await wp.getContent(a.wpId)).includes(rules.MARKER)) throw fail(409, MARKER_MSG, 'marker');
  const r = await wp.publish(a.wpId, { resetDate: a.status === 'programme' });
  Object.assign(a, { status: 'publie', wpLink: r.link || a.wpLink, publishedAt: new Date().toISOString(), publishedBy: 'manuel' });
  delete a.scheduledAt;
  saveArticle(a);
  journal.logEvent(a, 'publication', { by: 'manuel' });
  res.json(articleView(a));
}));

// Article publié par erreur : on le remet en brouillon sur WordPress (invisible du public, réversible).
app.post('/api/articles/:id/unpublish', wrap(async (req, res) => {
  const { a } = findArticle(req.params.id);
  if (a.status !== 'publie') throw fail(409, 'Cet article n\'est pas publié.');
  if (!req.body || req.body.confirmed !== true) throw fail(400, 'Confirmez le retour en brouillon.');
  assertSameMode(a, 'remettre en brouillon');
  if (!a.simulated) await wp.unschedule(a.wpId);
  a.status = 'brouillon_wp'; a.publishedAt = undefined; a.publishedBy = undefined; a.unpublishedAt = new Date().toISOString();
  saveArticle(a);
  journal.logEvent(a, 'annulation', { by: 'retour en brouillon' });
  res.json(articleView(a));
}));

app.delete('/api/articles/:id', wrap(async (req, res) => {
  const { a } = findArticle(req.params.id);
  if (a.status === 'publie') throw fail(409, 'Cet article est publié : supprimez-le directement dans WordPress.');
  // Un article de démonstration n'existe pas sur le site : on ne touche jamais à WordPress pour lui.
  if (['brouillon_wp', 'programme'].includes(a.status) && a.wpId && !a.simulated) { assertSameMode(a, 'supprimer sur le site'); await wp.deleteDraft(a.wpId); }
  store.saveArticles(store.getArticles().filter((x) => x.id !== a.id));
  res.json({ ok: true });
}));

// --- Documents joints (consignes d'un article) ---
// On en extrait le texte et on ne garde aucun fichier. Formats : .txt .md .csv .json .html .docx (pas de PDF).
app.post('/api/files/extract', express.json({ limit: '8mb' }), wrap((req, res) => {
  const b = req.body || {};
  if (typeof b.data !== 'string' || !b.data) throw fail(400, 'Aucun fichier reçu.');
  let r;
  try { r = docs.extractText(String(b.name || ''), Buffer.from(b.data, 'base64')); } catch (e) { throw fail(400, e.message); }
  res.json({ name: String(b.name || 'document').replace(/[\u0000-\u001f\u007f<>]/g, '').slice(0, 80), text: r.text, truncated: r.truncated, chars: r.text.length, max: docs.MAX_FILE_CHARS });
}));

// --- Photos ---
// Envoi d'une photo (JPEG, PNG, WebP ou GIF, 8 Mo max) dans la médiathèque WordPress. Le type est vérifié sur le contenu, pas sur le nom.
const IMAGE_TYPES = [['image/jpeg', 'jpg', (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff], ['image/png', 'png', (b) => b.slice(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))], ['image/gif', 'gif', (b) => b.slice(0, 4).toString() === 'GIF8'], ['image/webp', 'webp', (b) => b.slice(0, 4).toString() === 'RIFF' && b.slice(8, 12).toString() === 'WEBP']];
app.post('/api/media', express.json({ limit: '12mb' }), wrap(async (req, res) => {
  const b = req.body || {};
  if (typeof b.data !== 'string' || !b.data) throw fail(400, 'Aucune photo reçue.');
  const buf = Buffer.from(b.data, 'base64');
  if (!buf.length) throw fail(400, 'La photo est vide.');
  if (buf.length > 8 * 1024 * 1024) throw fail(400, 'La photo est trop lourde (8 Mo maximum). Réduisez-la avant de l\'envoyer.');
  const kind = IMAGE_TYPES.find(([, , ok]) => ok(buf));
  if (!kind) throw fail(400, 'Ce fichier n\'est pas une photo reconnue (JPEG, PNG, WebP ou GIF).');
  if (isSimulated()) throw fail(400, 'Mode démonstration : l\'envoi de photos n\'est pas disponible. Collez plutôt l\'adresse d\'une photo.');
  const base = ai.slugify(String(b.name || 'photo').replace(/\.[a-z0-9]+$/i, '')) || 'photo';
  const alt = clean(b.alt, 300);
  let out;
  try { out = await wp.uploadMedia(buf, `${base}.${kind[1]}`, kind[0], alt); } catch (e) { throw fail(502, 'La photo n\'a pas pu être envoyée sur WordPress : ' + e.message); }
  act(req, 'photo', `a envoyé une photo (${kind[1]}, ${Math.round(buf.length / 1024)} Ko)${alt ? ` : « ${alt} »` : ''}`);
  res.json(out);
}));

// --- Audit ---
app.get('/api/audits', (req, res) => {
  const audits = store.getAudits();
  const latest = audits[audits.length - 1] || null;
  const previous = audits.length > 1 ? audits[audits.length - 2] : null;
  res.json({
    latest,
    previous: previous ? { id: previous.id, date: previous.date, score: previous.score, criteria: previous.criteria.map((c) => ({ id: c.id, points: c.points, max: c.max })) } : null,
    history: audits.map((a) => ({ id: a.id, date: a.date, score: a.score, trigger: a.trigger })),
    status: audit.status(),
  });
});

// Export de l'historique : pour garder une trace durable même sans disque persistant.
app.get('/api/audits/export.csv', (req, res) => {
  const audits = store.getAudits();
  const ids = audits.length ? audits[audits.length - 1].criteria.map((c) => c.id) : [];
  const rows = [['date', 'score_sur_100', 'lancement', 'pages_analysees', ...ids]];
  for (const a of audits) rows.push([a.date, a.score, a.trigger, a.pagesCount, ...ids.map((id) => { const c = a.criteria.find((x) => x.id === id); return c ? (c.points == null ? 'non_mesure' : c.points) : ''; })]);
  res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="historique-score-seo.csv"' });
  res.send('\ufeff' + rows.map((r) => r.join(';')).join('\n') + '\n');
});

app.post('/api/audit/run', wrap((req, res) => {
  if (audit.status().running) throw fail(409, 'Un audit est déjà en cours.');
  audit.runAudit('manuel').catch(() => {});
  res.status(202).json({ started: true });
}));

// --- Démarrage ---
const port = Number(process.env.PORT) || 3000;
if (require.main === module) {
  // Anti-veille (Render gratuit s'endort après 15 min sans visite) : tant que le serveur est réveillé, il se « visite » lui-même
  // toutes les 10 minutes par son adresse publique. Render fournit RENDER_EXTERNAL_URL ; KEEP_ALIVE=false désactive.
  const selfUrl = (process.env.RENDER_EXTERNAL_URL || process.env.KEEP_ALIVE_URL || '').replace(/\/+$/, '');
  if (selfUrl && process.env.KEEP_ALIVE !== 'false') {
    const ping = () => fetch(`${selfUrl}/healthz`, { signal: AbortSignal.timeout(20000) }).catch((e) => log.warn('Ping anti-veille échoué', e));
    setInterval(ping, Number(process.env.KEEP_ALIVE_MS) || 10 * 60 * 1000).unref(); // 10 minutes (Render s'endort à 15)
    log.info(`Anti-veille actif : ${selfUrl}/healthz toutes les 10 minutes`);
  }
  // Articles programmés : on vérifie chaque heure que WordPress les a bien publiés.
  cron.schedule('5 * * * *', () => { syncScheduled().catch((e) => log.error('Suivi des articles programmés échoué', e)); }, { timezone: 'Europe/Paris' });
  // Tâche planifiée : lundi 8 h, Europe/Paris.
  cron.schedule('0 8 * * 1', () => { audit.runAudit('hebdomadaire').catch(() => {}); }, { timezone: 'Europe/Paris' });
  app.listen(port, () => log.info(`Tableau de bord CityLock sur le port ${port}${isSimulated() ? ' (MODE SIMULATION)' : ''}`));
}
module.exports = app;
