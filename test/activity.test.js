const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-act-'));
process.env.DASHBOARD_USER = 'laurent-test';
process.env.DASHBOARD_PASSWORD = 'mdp-de-test-123';
process.env.SESSION_SECRET = 'secret-de-test-0123456789abcdef';
process.env.SIMULATE = 'true';
process.env.WRITE_COOLDOWN_MS = '0';
delete process.env.MAX_DEVICES; // limite par défaut : 2 appareils

const server = require('../server');
const auth = require('../lib/auth');
const version = require('../lib/version');
const listen = (app) => new Promise((r) => { const s = app.listen(0, '127.0.0.1', () => r(s)); });

// Un « appareil » : son propre cookie et son propre navigateur.
function device(srv, ua) {
  const base = `http://127.0.0.1:${srv.address().port}`;
  let cookie = '';
  const call = async (method, p, body) => {
    const res = await fetch(base + p, { method, headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'citylock', 'User-Agent': ua, ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    let json = null; try { json = await res.json(); } catch { /* */ }
    return { status: res.status, json };
  };
  const login = (name, pass = 'mdp-de-test-123') => call('POST', '/api/login', { username: 'laurent-test', password: pass, name });
  return { call, login };
}
const CHROME_WIN = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36';
const SAFARI_IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';
const FIREFOX_MAC = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:132.0) Gecko/20100101 Firefox/132.0';

test('appareils : 2 au maximum, appareil identifié, reconnexion sans doublon, déconnexion à distance', async () => {
  auth._reset();
  const srv = await listen(server);
  try {
    const mats = device(srv, CHROME_WIN), laurent = device(srv, SAFARI_IPHONE), troisieme = device(srv, FIREFOX_MAC);
    assert.strictEqual((await mats.login('Mats', 'faux')).status, 401);
    assert.strictEqual((await mats.login('Mats')).status, 200);
    assert.strictEqual((await mats.login('Mats')).status, 200, 'le même appareil se reconnecte sans prendre une 2e place');
    assert.strictEqual((await laurent.login('Laurent')).json.name, 'Laurent');
    const refus = await troisieme.login('Quelqu\'un');
    assert.strictEqual(refus.status, 409);
    assert.ok(refus.json.error.includes('Mats, Chrome sur Windows') && refus.json.error.includes('Laurent, Safari sur iPhone') && refus.json.error.includes('2 appareils'), refus.json.error);
    assert.strictEqual((await troisieme.call('GET', '/api/activity')).status, 401, 'refusé : pas d\'accès');

    // présence : ce que chacun fait, visible par les deux
    await mats.call('POST', '/api/presence', { view: 'article', detail: 'modifie « Alarme maison »' });
    await laurent.call('POST', '/api/presence', { view: 'write', detail: 'prépare un article' });
    const a = (await mats.call('GET', '/api/activity')).json;
    assert.deepStrictEqual([a.devices.length, a.maxDevices], [2, 2]);
    const dm = a.devices.find((d) => d.name === 'Mats'), dl = a.devices.find((d) => d.name === 'Laurent');
    assert.deepStrictEqual([dm.me, dm.device, dm.detail], [true, 'Chrome sur Windows', 'modifie « Alarme maison »']);
    assert.deepStrictEqual([dl.me, dl.device, dl.detail], [false, 'Safari sur iPhone', 'prépare un article']);
    assert.ok(!JSON.stringify(a.devices).includes('127.0.0.1'), 'aucune adresse IP exposée');

    // se déconnecter soi-même est refusé par cette route ; déconnecter l'autre libère une place
    assert.strictEqual((await mats.call('POST', '/api/activity/disconnect', { sid: dm.sid })).status, 400);
    assert.strictEqual((await mats.call('POST', '/api/activity/disconnect', { sid: dl.sid })).status, 200);
    assert.strictEqual((await laurent.call('GET', '/api/settings')).status, 401, 'l\'appareil déconnecté perd l\'accès');
    assert.strictEqual((await troisieme.login('Quelqu\'un')).status, 200, 'une place est libre');
    assert.strictEqual((await mats.call('POST', '/api/activity/disconnect', { sid: 'inconnu' })).status, 404);
    // déconnexion normale
    assert.strictEqual((await troisieme.call('POST', '/api/logout')).status, 200);
    assert.strictEqual((await troisieme.call('GET', '/api/settings')).status, 401);
    const j = (await mats.call('GET', '/api/activity')).json.entries.map((e) => e.kind);
    for (const k of ['connexion', 'connexion_echec', 'appareil', 'deconnexion']) assert.ok(j.includes(k), 'journal : ' + k);
  } finally { srv.close(); auth._reset(); }
});

test('journal : prompts avec le détail, articles, réglages, clés sans valeurs, version', async () => {
  auth._reset();
  const srv = await listen(server);
  try {
    const mats = device(srv, CHROME_WIN);
    assert.strictEqual((await mats.login('Mats')).status, 200);
    const log = async (q = '') => (await mats.call('GET', '/api/activity' + q)).json;

    // version
    const v = (await log()).version;
    assert.deepStrictEqual([v.label, v.version], ['v21', '21.0.0']);
    assert.ok(v.changelog.length >= 5 && v.changelog[0].v === 21);

    // prompt : ce qui est ajouté et retiré, qui, et combien de caractères
    const cur = (await mats.call('GET', '/api/settings')).json.systemPrompt;
    const modif = cur.replace('Chaque article doit être prêt à publier', 'Chaque article doit être clair et prêt à publier') + '\nLigne ajoutée par un test.';
    assert.strictEqual((await mats.call('PUT', '/api/settings', { systemPrompt: modif })).status, 200);
    let e = (await log()).entries.find((x) => x.kind === 'prompt');
    assert.strictEqual(e.who, 'Mats');
    assert.ok(e.summary.includes('a modifié le prompt de rédaction') && e.details.added.includes('Ligne ajoutée par un test.') && e.details.removed.some((l) => l.includes('prêt à publier')) && e.details.lengthAfter > e.details.lengthBefore);
    // un enregistrement sans changement ne crée pas d'entrée
    const n = (await log()).total;
    await mats.call('PUT', '/api/settings', { systemPrompt: modif });
    assert.strictEqual((await log()).total, n);

    // longueur, sujets
    await mats.call('PUT', '/api/settings', { minWords: 600, maxWords: 800 });
    assert.ok((await log()).entries.some((x) => x.kind === 'reglages' && x.summary.includes('700 à 900 mots, puis 600 à 800')));
    await mats.call('POST', '/api/topics', { keyword: 'alarme cave', city: 'Chatou' });
    assert.ok((await log()).entries.some((x) => x.kind === 'sujets' && x.summary.includes('« alarme cave » (ville : Chatou)')));

    // clés : seuls les noms sont journalisés
    await mats.call('PUT', '/api/secrets', { openrouterKey: 'cle-secrete-ne-doit-pas-apparaitre', wpUser: 'laurent' });
    const all = JSON.stringify(await log());
    assert.ok(!all.includes('cle-secrete-ne-doit-pas-apparaitre'), 'aucune clé dans le journal');
    assert.ok((await log()).entries.some((x) => x.kind === 'cles' && x.summary.includes('Clé OpenRouter (enregistrée)') && x.summary.includes('identifiant WordPress')));
    await mats.call('PUT', '/api/secrets', { openrouterKey: '' });

    // article : rédigé, modifié (détail du texte), corrigé par l'IA, programmé, publié, remis en brouillon, supprimé
    const w = await mats.call('POST', '/api/write/one', { keyword: 'alarme maison', city: 'le vesinet', instructions: 'Parle des voisins.' });
    assert.strictEqual(w.status, 200, JSON.stringify(w.json));
    const art = w.json.article;
    e = (await log()).entries.find((x) => x.kind === 'article_genere');
    assert.ok(e.summary.includes('a rédigé') && e.summary.includes('ville : Le Vésinet') && e.details.consignes === 'Parle des voisins.');
    const html = art.htmlContent + '<p>Phrase ajoutée à la main.</p>';
    assert.strictEqual((await mats.call('PUT', `/api/articles/${art.id}`, { htmlContent: html, title: 'Nouveau titre de test' })).status, 200);
    e = (await log()).entries.find((x) => x.kind === 'article_modifie');
    assert.ok(e.summary.includes('titre') && e.summary.includes('texte (') && e.summary.includes('devenu « Nouveau titre de test »'), e.summary);
    assert.ok(e.details.added.some((l) => l.includes('Phrase ajoutée à la main.')) && e.details.champs.titre.apres === 'Nouveau titre de test');
    const n2 = (await log()).total;
    await mats.call('PUT', `/api/articles/${art.id}`, { htmlContent: html, title: 'Nouveau titre de test' });
    assert.strictEqual((await log()).total, n2, 'aucun changement : rien dans le journal');
    await mats.call('POST', `/api/articles/${art.id}/ai-edit`, { instruction: 'Raccourcis l\'introduction.' });
    assert.ok((await log()).entries.some((x) => x.kind === 'article_ia' && x.details.consigne === 'Raccourcis l\'introduction.'));
    const future = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    // la démonstration a un marqueur de source : on le retire avant de programmer
    await mats.call('PUT', `/api/articles/${art.id}`, { htmlContent: '<p>Texte propre.</p>' + 'mot '.repeat(10), faitsAVerifier: [] });
    assert.strictEqual((await mats.call('POST', `/api/articles/${art.id}/schedule`, { date: future, confirmOutOfRange: true, confirmIssues: true })).status, 200);
    assert.ok((await log()).entries.some((x) => x.kind === 'article_programme' && x.summary.includes(`pour le ${future} à 10:00`)));
    await mats.call('POST', `/api/articles/${art.id}/unschedule`);
    assert.strictEqual((await mats.call('POST', `/api/articles/${art.id}/publish`, { validated: true, confirmOutOfRange: true, confirmIssues: true })).status, 200);
    await mats.call('POST', `/api/articles/${art.id}/unpublish`, { confirmed: true });
    assert.strictEqual((await mats.call('DELETE', `/api/articles/${art.id}`)).status, 200);
    const kinds = (await log()).entries.map((x) => x.kind);
    for (const k of ['article_publie', 'article_brouillon', 'article_supprime']) assert.ok(kinds.includes(k), 'journal : ' + k);
    // les actions refusées (erreur) ne sont pas journalisées
    const before = (await log()).total;
    await mats.call('POST', `/api/articles/${art.id}/publish`, { validated: true });
    assert.strictEqual((await log()).total, before);
    // filtres
    assert.ok((await log('?kind=article')).entries.every((x) => x.kind.startsWith('article')));
    assert.ok((await log('?who=Mats')).entries.every((x) => x.who === 'Mats'));
    assert.strictEqual((await log('?who=Personne')).total, 0);
    assert.ok((await log()).people.includes('Mats'));
  } finally { srv.close(); auth._reset(); }
});
