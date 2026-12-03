process.env.MAX_DEVICES = process.env.MAX_DEVICES || '50'; // les tests ouvrent plusieurs connexions : pas de limite d'appareils
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');

process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-seo-'));
process.env.DASHBOARD_USER = 'laurent-test';
process.env.DASHBOARD_PASSWORD = 'mdp-de-test-123';
process.env.SESSION_SECRET = 'secret-de-test-0123456789abcdef';
process.env.SIMULATE = 'true';
process.env.WRITE_COOLDOWN_MS = '0';

const { bodyWords, setupReal } = require('./helpers');
const seo = require('../lib/seoCheck');
const ai = require('../lib/ai');
const rules = require('../lib/rules');
const wp = require('../lib/wp');
const server = require('../server');

const good = (kw) => `<p>Votre ${kw} compte. Suite du texte.</p><h2>Quelle ${kw} choisir ?</h2><h2>Comment poser une ${kw} ?</h2><h2>Autre question</h2>` +
  `<p>La ${kw} se prépare. Une ${kw} se compare. Votre ${kw} protège. ${Array.from({ length: 2 }, () => kw).join(' et ')} <a href="/choisir-alarme-sans-abonnement/systeme-dalarme-sans-abonnement/">alarme sans abonnement</a> <a href="/choisir-alarme-sans-abonnement/systeme-dalarme-avec-abonnement/">alarme avec abonnement</a> <a href="https://ajax.systems/">Ajax Systems</a></p>`;

test('contrôle SEO : tout bon, puis chaque défaut signalé en rouge', () => {
  const kw = 'alarme maison';
  const a = { title: 'Alarme maison : le guide', keyword: kw, focusKeyphrase: kw, htmlContent: good(kw) };
  const meta = { _yoast_wpseo_focuskw: kw, _yoast_wpseo_title: 'Alarme maison : le guide %%sep%% %%sitename%%', _yoast_wpseo_metadesc: 'Alarme maison à Chatou : les points à comparer avant de choisir votre installation. Appelez-nous ou demandez un devis, sans engagement ni pression.' };
  const r = seo.analyze(a, { slug: 'alarme-maison-guide', meta, content: a.htmlContent }, 'https://citylock.fr');
  assert.ok(meta._yoast_wpseo_metadesc.length >= 130 && meta._yoast_wpseo_metadesc.length <= 155, 'méta de test : ' + meta._yoast_wpseo_metadesc.length);
  assert.deepStrictEqual(r.items.filter((i) => !i.ok).map((i) => i.id), [], JSON.stringify(r.items.filter((i) => !i.ok)));
  assert.strictEqual(r.ok, true);
  // champs Yoast non renvoyés par le site : rouge avec la raison
  const r2 = seo.analyze(a, { slug: 'alarme-maison-guide', meta: null, content: a.htmlContent }, 'https://citylock.fr');
  assert.deepStrictEqual(r2.items.filter((i) => !i.ok).map((i) => i.id), ['keyword', 'seoTitle', 'meta']);
  assert.ok(r2.items[0].detail.includes('extrait de code Yoast absent'));
  // méta trop courte, slug sans mot-clé, pas assez de liens, un lien externe de trop, mot-clé trop rare
  const bad = { title: 'Guide complet', keyword: kw, htmlContent: '<p>Texte sans rien.</p><h2>Titre</h2><a href="https://a.fr/">a</a><a href="https://b.fr/">b</a><a href="https://c.fr/">c</a>' };
  const r3 = seo.analyze(bad, { slug: 'guide', meta: { _yoast_wpseo_focuskw: kw, _yoast_wpseo_title: 'x', _yoast_wpseo_metadesc: 'trop court' }, content: bad.htmlContent }, 'https://citylock.fr');
  const ko = r3.items.filter((i) => !i.ok).map((i) => i.id);
  for (const id of ['seoTitle', 'meta', 'slug', 'internal', 'external', 'occurrences', 'inTitle', 'intro', 'h2']) assert.ok(ko.includes(id), 'devrait être rouge : ' + id);
  assert.strictEqual(r3.items.find((i) => i.id === 'meta').value, 'trop court');
  assert.ok(r3.items.find((i) => i.id === 'meta').detail.includes('10 caractères'));
  // comptage des occurrences : sans accent, sans casse, mot entier
  assert.strictEqual(seo.countOccurrences('Alarme Maison, alarme maison. Des alarmes maisons. ALARME  MAISON', 'alarme maison'), 3);
});

test('format de réponse étendu : focusKeyphrase, seoTitle, imageAlt ; lien externe en nouvel onglet', () => {
  const art = ai.normalizeArticle({ title: 'T', focusKeyphrase: ' alarme maison ', seoTitle: 'Alarme maison : guide', metaDescription: 'D', slug: 'Alarme Maison', imageAlt: 'Une alarme maison', htmlContent: bodyWords(30) + '<p><a href="https://ajax.systems/" onclick="x()">Ajax</a> <a href="choisir/page/">i</a> <a href="//evil.fr">e</a></p>', faitsAVerifier: [] }, { min: 1, max: 9999 });
  assert.deepStrictEqual([art.focusKeyphrase, art.metaTitle, art.imageAlt, art.slug], ['alarme maison', 'Alarme maison : guide', 'Une alarme maison', 'alarme-maison']);
  assert.ok(art.htmlContent.includes('<a href="https://ajax.systems/" target="_blank" rel="noopener noreferrer">Ajax</a>'));
  assert.ok(art.htmlContent.includes('href="/choisir/page/"') && !art.htmlContent.includes('evil.fr') && !art.htmlContent.includes('onclick'));
});

test('mots interdits ajoutés : haut de gamme, performant, fiabilité, spécialiste, efficacement', () => {
  for (const t of ['un produit haut de gamme', 'des alarmes performantes', 'la fiabilité du système', 'un spécialiste', 'protège efficacement']) assert.strictEqual(rules.findForbidden(t).length, 1, t);
  assert.deepStrictEqual(rules.findForbidden('une alarme efficace et fiable'), []);
});

test('contrôle SEO sur le site, publication directe, planning par nombre d\'articles (faux WordPress)', async () => {
  const r = await setupReal(server);
  const { call, fake, store } = r;
  try {
    wp._resetYoast();
    fake.state.yoast = true;
    store.saveSettings({ ...store.getSettings(), topics: [{ id: 't1', keyword: 'alarme maison', city: 'Chatou' }] });
    // article envoyé en brouillon : relu sur le site
    const a = r.add(r.make({ keyword: 'alarme maison', title: 'Alarme maison : le guide', metaTitle: 'Alarme maison : le guide', metaDescription: 'Alarme maison à Chatou : les points à comparer avant de choisir votre installation. Appelez-nous ou demandez un devis, sans engagement ni pression.', slug: 'alarme-maison-guide', htmlContent: good('alarme maison') + bodyWords(750) }));
    const sent = await call('POST', `/api/articles/${a.id}/send`);
    assert.strictEqual(sent.status, 200);
    const rep = (await call('GET', `/api/articles/${a.id}/seo`)).json;
    assert.strictEqual(rep.source, 'site');
    assert.deepStrictEqual(rep.items.find((i) => i.id === 'keyword').value, 'alarme maison');
    assert.strictEqual(rep.items.find((i) => i.id === 'meta').ok, true);
    assert.strictEqual(rep.items.find((i) => i.id === 'internal').value, '2');
    // sans l'extrait Yoast : rouge
    fake.state.yoast = false; wp._resetYoast();
    const b = r.add(r.make({ keyword: 'alarme maison' }));
    await call('POST', `/api/articles/${b.id}/send`);
    const repB = (await call('GET', `/api/articles/${b.id}/seo`)).json;
    assert.strictEqual(repB.source, 'site');
    assert.ok(repB.items.find((i) => i.id === 'keyword').ok === false && repB.missing >= 3);
    // article pas encore envoyé : contrôle local
    const c = r.add(r.make());
    assert.strictEqual((await call('GET', `/api/articles/${c.id}/seo`)).json.source, 'local');

    // publication directe d'un article pas encore envoyé : créé puis publié
    const d = r.add(r.make({ keyword: 'alarme garage' }));
    const before = fake.wpPosts.size;
    const pub = await call('POST', `/api/articles/${d.id}/publish`, { validated: true });
    assert.deepStrictEqual([pub.status, pub.json.status, fake.wpPosts.size], [200, 'publie', before + 1]);
    assert.strictEqual(fake.wpPosts.get(pub.json.wpId).status, 'publish');
    // ...mais pas avec un marqueur de source, ni sans validation
    const e = r.add(r.make({ htmlContent: bodyWords(750) + '<p>[SOURCE A VERIFIER]</p>' }));
    assert.strictEqual((await call('POST', `/api/articles/${e.id}/publish`, { validated: true })).json.code, 'marker');
    assert.strictEqual((await call('POST', `/api/articles/${e.id}/publish`, {})).status, 400);
    assert.strictEqual(fake.wpPosts.size, before + 1);

    // planning par nombre d'articles : 5 articles, un tous les 3 jours, 1 sujet enregistré
    const future = new Date(Date.now() + 2 * 86400000).toISOString().slice(0, 10);
    const plan = (await call('POST', '/api/write/plan', { count: 5, spacingDays: 3, startDate: future })).json;
    assert.strictEqual(plan.items.length, 5);
    assert.deepStrictEqual([plan.items[0].keyword, plan.items[1].keyword, plan.missing], ['alarme maison', '', 4]);
    assert.strictEqual(new Date(plan.items[4].plannedDate + 'T00:00:00Z') - new Date(plan.items[0].plannedDate + 'T00:00:00Z'), 12 * 86400000);
    assert.strictEqual((await call('POST', '/api/write/plan', { count: 21, startDate: future })).status, 400);
    assert.strictEqual((await call('POST', '/api/write/plan', { count: 0, startDate: future })).status, 400);

    // programmation à 10 h (heure de Paris) par défaut
    const f = r.add(r.make());
    const sr = await call('POST', `/api/articles/${f.id}/schedule`, { date: future });
    assert.strictEqual(sr.status, 200, JSON.stringify(sr.json));
    const s = sr.json;
    const h = parseInt(new Intl.DateTimeFormat('fr-FR', { timeZone: 'Europe/Paris', hour: '2-digit', hourCycle: 'h23' }).format(new Date(s.scheduledAt)), 10);
    assert.strictEqual(h, 10);
  } finally { r.stop(); }
});

test('limite de réponse très large, et message clair si le modèle répond sans texte', async () => {
  const http = require('http');
  assert.ok(ai.GENERATION_MAX_TOKENS >= 32000);
  const seen = [];
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => { seen.push(JSON.parse(b)); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ choices: [{ finish_reason: 'length', message: { content: '' } }] })); });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const saved = { ...process.env };
  try {
    Object.assign(process.env, { SIMULATE: 'false', OPENROUTER_BASE_URL: `http://127.0.0.1:${srv.address().port}`, OPENROUTER_API_KEY: 'cle-test-0000' });
    await assert.rejects(() => ai.generateArticle({ keyword: 'alarme' }, { brandName: 'C', zone: 'Z', aiModel: 'test/sonnet', systemPrompt: require('../lib/defaultRules') }, []), /test\/sonnet.*sans texte.*length.*La clé fonctionne/);
    assert.ok(seen[0].max_tokens >= 32000);
  } finally { Object.assign(process.env, saved); process.env.SIMULATE = 'true'; delete process.env.OPENROUTER_BASE_URL; srv.close(); }
});

test('correction par l\'IA : consigne, modèle Haiku par défaut, historique, retour arrière, SEO avant/après, site mis à jour', async () => {
  const r = await setupReal(server);
  const { call, fake, store, orState } = r;
  try {
    wp._resetYoast(); fake.state.yoast = true;
    const a = r.add(r.make({ keyword: 'alarme maison', title: 'Titre initial', slug: 'alarme-maison-guide', htmlContent: good('alarme maison') + bodyWords(750) }));
    const sent = await call('POST', `/api/articles/${a.id}/send`);
    assert.strictEqual(sent.status, 200);
    // consigne trop courte ; clé OpenRouter manquante géré ailleurs
    assert.strictEqual((await call('POST', `/api/articles/${a.id}/ai-edit`, { instruction: 'x' })).status, 400);
    assert.strictEqual((await call('POST', '/api/articles/inconnu/ai-edit', { instruction: 'Raccourcis l\'introduction.' })).status, 404);

    const n0 = orState.requests.length;
    const e = await call('POST', `/api/articles/${a.id}/ai-edit`, { instruction: 'Raccourcis l\'introduction et ajoute une phrase sur les capteurs.' });
    assert.strictEqual(e.status, 200, JSON.stringify(e.json));
    const req = orState.requests[n0];
    assert.strictEqual(req.model, 'anthropic/claude-haiku-5.5');                       // Haiku par défaut pour la correction
    assert.strictEqual(req.messages[0].content, store.getSettings().editPrompt.trim());  // le prompt de correction des réglages, rien d'ajouté
    assert.ok(req.messages[1].content.includes('MOTCLE : alarme maison') && req.messages[1].content.includes('Raccourcis l\'introduction') && req.messages[1].content.includes('Titre initial'));
    assert.ok(req.max_tokens >= 32000);
    assert.ok(req.messages[0].content.includes('Exactement un lien externe') && req.messages[0].content.includes('La forme exacte de MOTCLE'), 'le prompt de correction garde les critères SEO');
    assert.strictEqual(e.json.model, 'anthropic/claude-haiku-5.5');
    assert.ok(e.json.article.title.startsWith('Titre généré'));
    assert.strictEqual(e.json.article.keyword, 'alarme maison');                       // le mot-clé ne change jamais
    assert.strictEqual(e.json.article.slug, 'alarme-maison-guide');                    // l'adresse d'un article déjà sur le site ne change pas
    assert.strictEqual(e.json.siteUpdated, true);
    assert.ok(fake.wpPosts.get(sent.json.wpId).title.startsWith('Titre généré'), 'le site a été mis à jour');
    assert.ok(Array.isArray(e.json.seo.worse) && typeof e.json.seo.before.missing === 'number' && typeof e.json.seo.after.missing === 'number');
    assert.ok(e.json.seo.worse.length > 0 || e.json.seo.after.missing >= 0);
    assert.strictEqual(e.json.article.versionsCount, 1);
    // retour arrière : l'ancien texte revient (et le site aussi)
    const back = await call('POST', `/api/articles/${a.id}/revert`, {});
    assert.strictEqual(back.status, 200, JSON.stringify(back.json));
    assert.strictEqual(back.json.article.title, 'Titre initial');
    assert.strictEqual(fake.wpPosts.get(sent.json.wpId).title, 'Titre initial');
    // article pas encore sur le site : l'adresse proposée par l'IA est appliquée ; article publié : refusé
    const b = r.add(r.make({ slug: 'ancienne-adresse' }));
    const eb = await call('POST', `/api/articles/${b.id}/ai-edit`, { instruction: 'Change le titre.' });
    assert.strictEqual(eb.status, 200);
    assert.ok(eb.json.article.slug.startsWith('titre-'), eb.json.article.slug);
    const c = r.add(r.make({ status: 'publie' }));
    assert.strictEqual((await call('POST', `/api/articles/${c.id}/ai-edit`, { instruction: 'Change le titre.' })).status, 409);
    // même modèle de test et limite journalière
    process.env.WRITES_PER_DAY = '1';
    assert.strictEqual((await call('POST', `/api/articles/${b.id}/ai-edit`, { instruction: 'Change le titre encore.' })).status, 429);
    delete process.env.WRITES_PER_DAY;

    // réglages : prompt de correction (validation) et modèle de correction (testé avant activation)
    assert.strictEqual((await call('PUT', '/api/settings', { editPrompt: 'court' })).status, 400);
    assert.strictEqual((await call('PUT', '/api/settings', { editPrompt: 'x'.repeat(20001) })).status, 400);
    const ok = await call('PUT', '/api/settings', { editPrompt: 'Prompt de correction personnalisé, répond en JSON avec title et htmlContent. '.repeat(2) });
    assert.strictEqual(ok.status, 200);
    assert.deepStrictEqual(ok.json.editPromptProblems, []);
    assert.strictEqual((await call('PUT', '/api/settings', { editPrompt: 'Prompt sans le format demandé du tout. '.repeat(4) })).json.editPromptProblems.length, 3);
    const defs = (await call('GET', '/api/ai/defaults')).json;
    assert.deepStrictEqual([defs.activeEditModel, defs.editPrompt.includes('FORMAT DE RÉPONSE')], ['anthropic/claude-haiku-5.5', true]);
    await new Promise((x) => setTimeout(x, 2100));
    const m = await call('POST', '/api/ai/model', { model: 'autre/modele-correction', target: 'edit' });
    assert.deepStrictEqual([m.json.ok, store.getSettings().editModel, store.getSettings().aiModel], [true, 'autre/modele-correction', 'test/modele']);
    assert.strictEqual((await call('GET', '/api/ai/defaults')).json.activeEditModel, 'autre/modele-correction');
  } finally { delete process.env.WRITES_PER_DAY; const st = r.store.getSettings(); st.editModel = ''; r.store.saveSettings(st); r.stop(); }
});

test('délai de génération : 5 minutes, message clair si le délai est dépassé', () => {
  const src = require('fs').readFileSync(require('path').join(__dirname, '..', 'lib', 'ai.js'), 'utf8');
  assert.ok(/const TIMEOUT_MS = 300000;/.test(src), 'le délai doit laisser 5 minutes à un modèle qui réfléchit');
  assert.ok(src.includes('OpenRouter a mis trop de temps à envoyer la réponse'), 'le délai dépassé pendant la lecture de la réponse est nommé clairement');
});

test('texte autour du JSON : l\'article est quand même lu ; erreur inattendue en français', async () => {
  const http = require('http');
  const art = { title: 'Titre', metaTitle: 'M', metaDescription: 'D', slug: 't', htmlContent: bodyWords(750), internalLinkSuggestions: [], faitsAVerifier: [] };
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'Voici votre article :\n```json\n' + JSON.stringify(art) + '\n```\nBonne lecture !' } }] })); });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const saved = { ...process.env };
  try {
    Object.assign(process.env, { SIMULATE: 'false', OPENROUTER_BASE_URL: `http://127.0.0.1:${srv.address().port}`, OPENROUTER_API_KEY: 'cle-test-0000' });
    const out = await ai.generateArticle({ keyword: 'alarme' }, { brandName: 'C', zone: 'Z', aiModel: 'test/m', systemPrompt: require('../lib/defaultRules') }, []);
    assert.strictEqual(out.title, 'Titre');
  } finally { Object.assign(process.env, saved); delete process.env.OPENROUTER_BASE_URL; srv.close(); }
});

test('bilan du mois et retour en brouillon d\'un article publié (faux WordPress)', async () => {
  const r = await setupReal(server);
  const { call, fake, store } = r;
  try {
    const m0 = (await call('GET', '/api/month')).json;
    assert.strictEqual(m0.published, 0);
    const pub = r.add(r.make({ keyword: 'alarme maison', htmlContent: good('alarme maison') + bodyWords(750) }));
    const p = await call('POST', `/api/articles/${pub.id}/publish`, { validated: true });
    assert.strictEqual(p.status, 200, JSON.stringify(p.json));
    const m1 = (await call('GET', '/api/month')).json;
    assert.strictEqual(m1.published, 1, 'publié ce mois-ci compté');
    // refusé sans confirmation, puis remis en brouillon sur le site
    assert.strictEqual((await call('POST', `/api/articles/${pub.id}/unpublish`, {})).status, 400);
    const back = await call('POST', `/api/articles/${pub.id}/unpublish`, { confirmed: true });
    assert.strictEqual(back.status, 200, JSON.stringify(back.json));
    assert.strictEqual(back.json.status, 'brouillon_wp');
    assert.strictEqual(fake.wpPosts.get(p.json.wpId).status, 'draft', 'le site repasse en brouillon');
    assert.strictEqual((await call('POST', `/api/articles/${pub.id}/unpublish`, { confirmed: true })).status, 409);
    assert.strictEqual((await call('GET', '/api/month')).json.published, 0);
    // le journal garde la trace
    assert.ok((await call('GET', '/api/publications')).json.some((e) => e.kind === 'annulation'));
  } finally { r.stop(); }
});

test('JSON de l\'IA : retours à la ligne et virgules en trop réparés, une seule relance si illisible, aucune relance si coupé', async () => {
  const http = require('http');
  const art = { title: 'Titre', metaTitle: 'M', metaDescription: 'D', slug: 't', htmlContent: bodyWords(750), internalLinkSuggestions: [], faitsAVerifier: [] };
  let mode = 'newline', calls = 0;
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => {
      calls += 1;
      const send = (content, fr = 'stop') => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ choices: [{ finish_reason: fr, message: { content } }] })); };
      if (mode === 'newline') return send(JSON.stringify(art).replace('"title":"Titre"', '"title":"Ti\ntre"').replace(/}$/, ',}'));   // retour à la ligne dans un texte + virgule en trop
      if (mode === 'retry') return send(calls === 1 ? '{"title": "coupé net...' : JSON.stringify(art));
      if (mode === 'never') return send('pas du json du tout');
      if (mode === 'cut') return send('{"title":"Coupé","htmlContent":"<p>début', 'length');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const saved = { ...process.env };
  const gen = () => ai.generateArticle({ keyword: 'alarme' }, { brandName: 'C', zone: 'Z', aiModel: 'test/m', systemPrompt: require('../lib/defaultRules') }, []);
  try {
    Object.assign(process.env, { SIMULATE: 'false', OPENROUTER_BASE_URL: `http://127.0.0.1:${srv.address().port}`, OPENROUTER_API_KEY: 'cle-test-0000' });
    calls = 0; mode = 'newline'; assert.ok((await gen()).title.startsWith('Ti'), 'réparé'); assert.strictEqual(calls, 1, 'réparé sans relance');
    calls = 0; mode = 'retry'; assert.strictEqual((await gen()).title, 'Titre'); assert.strictEqual(calls, 2, 'une seule relance');
    calls = 0; mode = 'never'; await assert.rejects(() => gen(), /pas au format attendu/); assert.strictEqual(calls, 2, 'jamais plus d\'une relance');
    calls = 0; mode = 'cut'; await assert.rejects(() => gen(), /coupée avant la fin/); assert.strictEqual(calls, 1, 'pas de relance quand la réponse est coupée');
  } finally { Object.assign(process.env, saved); process.env.SIMULATE = 'true'; delete process.env.OPENROUTER_BASE_URL; srv.close(); }
});

test('retrouver ses articles sur WordPress après une réinitialisation ; articles importés protégés', async () => {
  const r = await setupReal(server);
  const { call, fake, store } = r;
  try {
    // trois articles présents sur le site : un fait par l'outil (texte simple), un avec image et mise en page, un programmé
    const toolText = ai.sanitizeHtml(good('alarme maison') + bodyWords(750)); // texte tel que l'outil l'envoie (déjà nettoyé)
    const put = (o) => { const id = 500 + fake.wpPosts.size; fake.wpPosts.set(id, { id, link: `http://x/?p=${id}`, status: 'draft', slug: 's' + id, ...o }); return id; };
    const idA = put({ title: 'Alarme maison : le guide', content: toolText, meta: { _yoast_wpseo_focuskw: 'alarme maison', _yoast_wpseo_title: 'Alarme maison : guide %%sep%% %%sitename%%', _yoast_wpseo_metadesc: 'Description' } });
    const richHtml = '<div class="av-section"><img src="/x.jpg"><p>Texte avec une image et une mise en page.</p></div>';
    const idB = put({ title: 'Page de Laurent', content: richHtml });
    const idC = put({ title: 'Article programmé', status: 'future', date_gmt: '2027-01-15T09:00:00', content: bodyWords(750) });
    store.saveArticles([]); // le tableau de bord vient d'être réinitialisé
    const imp = await call('POST', '/api/articles/import');
    assert.deepStrictEqual([imp.status, imp.json.added, imp.json.found], [200, 3, 3]);
    const list = (await call('GET', '/api/articles')).json;
    const a = list.find((x) => x.wpId === idA), b = list.find((x) => x.wpId === idB), c = list.find((x) => x.wpId === idC);
    assert.deepStrictEqual([a.status, a.keyword, a.metaTitle, a.imported], ['brouillon_wp', 'alarme maison', 'Alarme maison : guide', false]);  // texte de l'outil : modifiable
    assert.strictEqual(b.imported, true);                                                                                                  // image et mise en page : protégé
    assert.deepStrictEqual([c.status, c.scheduledAt], ['programme', '2027-01-15T09:00:00.000Z']);
    // une deuxième récupération n'ajoute rien (pas de doublon)
    assert.deepStrictEqual([(await call('POST', '/api/articles/import')).json.added, (await call('GET', '/api/articles')).json.length], [0, 3]);
    // WordPress change le statut : l'outil s'aligne
    fake.wpPosts.get(idA).status = 'future'; fake.wpPosts.get(idA).date_gmt = '2027-02-01T09:00:00';
    assert.strictEqual((await call('POST', '/api/articles/import')).json.updated, 1);
    assert.strictEqual((await call('GET', `/api/articles/${a.id}`)).json.status, 'programme');
    // article importé protégé : ni modification, ni régénération, ni correction par l'IA
    assert.strictEqual((await call('PUT', `/api/articles/${b.id}`, { title: 'Nouveau titre' })).status, 409);
    assert.strictEqual((await call('POST', `/api/articles/${b.id}/regenerate`, {})).status, 409);
    assert.strictEqual((await call('POST', `/api/articles/${b.id}/ai-edit`, { instruction: 'Raccourcis le texte.' })).status, 409);
    // ...mais on peut le programmer, et son texte sur WordPress n'est PAS réécrit (images conservées)
    const future = new Date(Date.now() + 5 * 86400000).toISOString().slice(0, 10);
    const sc = await call('POST', `/api/articles/${b.id}/schedule`, { date: future, confirmOutOfRange: true, confirmIssues: true });
    assert.strictEqual(sc.status, 200, JSON.stringify(sc.json));
    assert.strictEqual(fake.wpPosts.get(idB).content, richHtml, 'le texte avec image n\'a pas été touché');
    assert.strictEqual(fake.wpPosts.get(idB).status, 'future');
    assert.strictEqual(fake.wpPosts.get(idB).title, 'Page de Laurent');
  } finally { r.stop(); }
});

test('brouillon automatique : chaque article rédigé arrive sur WordPress ; relance des articles en échec', async () => {
  const r = await setupReal(server);
  const { call, fake, store } = r;
  process.env.WRITE_COOLDOWN_MS = '0';
  const orig = ai.generateArticle;
  try {
    const st = store.getSettings(); st.autoDraft = true; store.saveSettings(st);
    const one = await call('POST', '/api/write/one', { keyword: 'alarme cave' });
    assert.strictEqual(one.status, 200);
    assert.strictEqual(one.json.article.status, 'brouillon_wp');
    assert.strictEqual(fake.wpPosts.get(one.json.article.wpId).status, 'draft');
    const n0 = fake.wpPosts.size;
    // désactivé : rien ne part sur le site
    assert.strictEqual((await call('PUT', '/api/settings', { autoDraft: false })).json.autoDraft, false);
    const two = await call('POST', '/api/write/one', { keyword: 'alarme toit' });
    assert.deepStrictEqual([two.json.article.status, fake.wpPosts.size], ['a_relire', n0]);
    await call('PUT', '/api/settings', { autoDraft: true });
    // lot dont un article échoue : les autres sont rédigés, l'échec est listé et relançable
    let n = 0;
    ai.generateArticle = async (topic, ...rest) => { n += 1; if (topic.keyword === 'alarme panne') throw new Error('Réponse illisible simulée.'); return orig(topic, ...rest); };
    const future = new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10);
    const items = ['alarme a', 'alarme panne', 'alarme c'].map((keyword) => ({ keyword, city: '', plannedDate: future }));
    assert.strictEqual((await call('POST', '/api/write/batch', { items })).status, 202);
    for (let i = 0; i < 60; i++) { if (!(await call('GET', '/api/write/status')).json.running) break; await new Promise((x) => setTimeout(x, 100)); }
    const stt = (await call('GET', '/api/write/status')).json;
    assert.deepStrictEqual([stt.total, stt.done, stt.errors.length, stt.failed], [3, 3, 1, [{ keyword: 'alarme panne', city: '', plannedDate: future }]]);
    assert.strictEqual(n, 3);
    const arts = (await call('GET', '/api/articles')).json;
    assert.strictEqual(arts.filter((x) => x.keyword === 'alarme a' || x.keyword === 'alarme c').length, 2);
    assert.ok(arts.filter((x) => x.keyword === 'alarme a' || x.keyword === 'alarme c').every((x) => x.status === 'brouillon_wp' && x.plannedDate === future));
    // relance du seul article en échec
    ai.generateArticle = orig;
    assert.strictEqual((await call('POST', '/api/write/batch', { items: stt.failed })).status, 202);
    for (let i = 0; i < 60; i++) { if (!(await call('GET', '/api/write/status')).json.running) break; await new Promise((x) => setTimeout(x, 100)); }
    assert.deepStrictEqual([(await call('GET', '/api/write/status')).json.failed.length, (await call('GET', '/api/articles')).json.some((x) => x.keyword === 'alarme panne')], [0, true]);
  } finally { ai.generateArticle = orig; delete process.env.WRITE_COOLDOWN_MS; r.stop(); }
});

test('ville facultative : sans ville aucun lieu n\'est envoyé ; avec ville, seulement celle-là', () => {
  const none = ai.buildUserPrompt({ keyword: 'alarme maison', city: '' }, { brandName: 'CITYLOCK', zone: 'Chatou, Yvelines' }, []);
  assert.ok(!none.includes('Zone desservie') && !none.includes('Chatou, Yvelines'), 'la zone desservie ne part pas sans ville');
  assert.ok(none.includes('Ville ciblée : aucune') && none.includes('N\'écris aucun nom de ville'));
  const withCity = ai.buildUserPrompt({ keyword: 'alarme maison', city: 'Sartrouville' }, { brandName: 'CITYLOCK', zone: 'Chatou, Yvelines' }, []);
  assert.ok(withCity.includes('Ville ciblée : Sartrouville') && withCity.includes('Zone desservie : Chatou, Yvelines'));
  const p = require('../lib/defaultRules');
  assert.ok(p.includes('UNIQUEMENT s\'il figure dans la demande') && p.includes('Ville ciblée : aucune') && p.includes('Pas de tableau par défaut') && p.includes('au moins 2 options') && p.includes('3 critères'));
  assert.ok(p.includes('Apporte de la valeur') && p.length < ai.MAX_RULES_LENGTH);
  assert.ok(!/si le sujet s'y prête/.test(p), 'plus de tableau systématique');
  assert.ok(require('../lib/defaultEditRules').includes('Ne cite aucune ville'));
});

test('éditeur : le HTML d\'un éditeur visuel est nettoyé (gras, italique, paragraphes, photos)', () => {
  const out = ai.sanitizeHtml('<div>Texte <b>gras</b> et <i>italique</i> <span style="color:red">span</span></div><div><br></div><div><h2>Titre</h2></div><p><img src="https://citylock.fr/a.jpg" alt="Une alarme" onerror="x()"></p><img src="javascript:alert(1)"><img src="//evil.fr/x.png"><p><a href="https://ajax.systems/" style="x">Ajax</a></p>');
  assert.ok(out.includes('<p>Texte <strong>gras</strong> et <em>italique</em> span</p>'), out);
  assert.ok(out.includes('<h2>Titre</h2>') && !out.includes('<div') && !out.includes('<span') && !out.includes('style=') && !out.includes('onerror'));
  assert.ok(out.includes('<img src="https://citylock.fr/a.jpg" alt="Une alarme">'));
  assert.ok(!out.includes('javascript:') && !out.includes('evil.fr'), 'photos étrangères ou dangereuses retirées');
  assert.ok(!/<p><br><\/p>|<p><\/p>/.test(out), 'plus de paragraphe vide');
});

test('anti-veille : /healthz sans connexion ; envoi de photos contrôlé (faux WordPress)', async () => {
  const r = await setupReal(server);
  const { call, fake } = r;
  try {
    // /healthz répond sans connexion et ne donne aucune information
    const base = `http://127.0.0.1:${(await new Promise((res) => { const s2 = require('http').createServer(server); s2.listen(0, '127.0.0.1', () => res(s2)); }).then((s2) => { global.__s2 = s2; return s2.address(); })).port}`;
    const hz = await fetch(base + '/healthz');
    assert.deepStrictEqual([hz.status, await hz.text()], [200, 'ok']);
    const noAuth = await fetch(base + '/api/media', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Requested-With': 'citylock' }, body: JSON.stringify({ data: 'AAAA' }) });
    assert.strictEqual(noAuth.status, 401);
    global.__s2.close();

    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(200, 1)]);
    const ok = await call('POST', '/api/media', { data: png.toString('base64'), name: 'Ma Photo Alarme.PNG', alt: 'Une alarme maison' });
    assert.strictEqual(ok.status, 200, JSON.stringify(ok.json));
    assert.strictEqual(ok.json.url, 'https://x/uploads/ma-photo-alarme.png');
    const m = fake.media[0];
    assert.deepStrictEqual([m.mime, m.bytes, m.alt_text], ['image/png', png.length, 'Une alarme maison']);
    // pas une photo (même avec un nom en .jpg), vide, trop lourde
    assert.strictEqual((await call('POST', '/api/media', { data: Buffer.from('<?php echo 1;').toString('base64'), name: 'x.jpg' })).status, 400);
    assert.strictEqual((await call('POST', '/api/media', { data: '', name: 'x.jpg' })).status, 400);
    const big = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(8 * 1024 * 1024 + 10)]);
    assert.strictEqual((await call('POST', '/api/media', { data: big.toString('base64'), name: 'x.jpg' })).status, 400);
    assert.strictEqual(fake.media.length, 1, 'rien d\'autre n\'a été envoyé au site');
    // le texte avec photo est conservé à l'enregistrement (adresse https), et la photo dangereuse est retirée
    const a = r.add(r.make({ keyword: 'alarme maison' }));
    const html = bodyWords(750) + '<p><img src="https://x/uploads/ma-photo-alarme.png" alt="x"></p>';
    const put = await call('PUT', `/api/articles/${a.id}`, { htmlContent: bodyWords(750) + '<p><img src="https://citylock.fr/p.jpg" alt="Une alarme"></p><img src="javascript:1">' });
    assert.strictEqual(put.status, 200);
    assert.ok(put.json.article.htmlContent.includes('<img src="https://citylock.fr/p.jpg" alt="Une alarme">') && !put.json.article.htmlContent.includes('javascript:'), html.length > 0 ? put.json.article.htmlContent.slice(-200) : '');
  } finally { r.stop(); }
});

test('mot-clé avec lieu : phrases en français correct, forme corrigée dans le H1 et le SEO', () => {
  const p = require('../lib/defaultRules');
  assert.ok(p.includes('au Vésinet') && p.includes('MOTS-CLÉS : COMMENT LES UTILISER'));
  assert.ok(p.includes('jamais « Pourquoi envisager un remplacement alarme X ? »') && p.includes('focusKeyphrase'));
  assert.ok(require('../lib/defaultEditRules').includes('« au Vésinet »'));
});

test('consignes facultatives d\'un article : ajoutées à la demande, sans pouvoir remplacer le format, et gardées sur l\'article', async () => {
  const u = ai.buildUserPrompt({ keyword: 'alarme maison', city: '', instructions: 'Explique la résiliation du contrat Verisure.' }, { brandName: 'C', zone: 'Z' }, []);
  assert.ok(u.includes('CONSIGNES SUPPLÉMENTAIRES DE L\'UTILISATEUR') && u.includes('Explique la résiliation du contrat Verisure.') && u.includes('RAPPEL PRIORITAIRE') && u.includes('le format JSON'));
  const plain = ai.buildUserPrompt({ keyword: 'alarme maison', city: '' }, { brandName: 'C', zone: 'Z' }, []);
  assert.ok(!plain.includes('CONSIGNES SUPPLÉMENTAIRES') && !plain.includes('RAPPEL PRIORITAIRE'));
  const r = await setupReal(server);
  const { call, fake } = r;
  try {
    const o = await call('POST', '/api/write/one', { keyword: 'alarme sans fil', city: '', instructions: 'Parle des voisins.<script>x</script>' });
    assert.strictEqual(o.status, 200, JSON.stringify(o.json));
    assert.strictEqual(o.json.article.briefing, 'Parle des voisins.script>x/script>'.replace('script>x/script>', 'scriptx/script'), o.json.article.briefing);
    assert.ok(r.orState.requests.at(-1).messages[1].content.includes('Parle des voisins'), 'les consignes partent à l\'IA');
    const long = await call('POST', '/api/write/one', { keyword: 'alarme cave', instructions: 'x'.repeat(9000) });
    assert.strictEqual(long.json.article.briefing.length, 8000, 'limite des consignes : 8 000 caractères');
    const again = await call('POST', `/api/articles/${o.json.article.id}/regenerate`, {});
    assert.strictEqual(again.status, 200, JSON.stringify(again.json));
    assert.ok(r.orState.requests.at(-1).messages[1].content.includes('Parle des voisins'), 'la régénération garde les consignes');
  } finally { r.stop(); }
});

test('villes de la zone : formule française correcte dans la demande, jamais « le Vésinet » ; ville normalisée à l\'enregistrement', async () => {
  const places = require('../lib/places');
  assert.deepStrictEqual([places.PLACES.length, places.locative('le vesinet'), places.locative('Chatou'), places.locative('La Celle-Saint-Cloud'), places.locative("L'Étang-la-Ville"), places.locative('Yvelines'), places.locative('Paris 7e arrondissement')],
    [49, 'au Vésinet', 'à Chatou', 'à La Celle-Saint-Cloud', "à L'Étang-la-Ville", 'dans les Yvelines', 'à Paris, dans le 7e arrondissement']);
  const u = ai.buildUserPrompt({ keyword: 'alarme sans abonnement', city: 'Le Vésinet' }, { brandName: 'C', zone: 'Chatou, Yvelines' }, []);
  assert.ok(u.includes('« au Vésinet »') && u.includes('N\'écris jamais le nom brut'), u);
  const r = await setupReal(server);
  try {
    const o = await r.call('POST', '/api/write/one', { keyword: 'alarme sans abonnement', city: 'le vesinet' });
    assert.strictEqual(o.json.article.city, 'Le Vésinet');
    assert.ok(r.orState.requests.at(-1).messages[1].content.includes('« au Vésinet »'));
    const pl = (await r.call('GET', '/api/places')).json;
    assert.strictEqual(pl.places.length, 49);
  } finally { r.stop(); }
});

test('sauvegarde des réglages : export sans clés, restauration validée', async () => {
  const r = await setupReal(server);
  try {
    const ex = await r.call('GET', '/api/settings/export');
    assert.strictEqual(ex.status, 200);
    assert.ok(ex.json.settings.systemPrompt.length > 80 && !JSON.stringify(ex.json).includes('abcd efgh') && !JSON.stringify(ex.json).includes('cle-test'), 'aucune clé dans la sauvegarde');
    const mine = 'Mon prompt personnalisé sauvegardé, qui parle en JSON avec title et htmlContent. '.repeat(2);
    const back = await r.call('POST', '/api/settings/import', { app: 'citylock-reglages', version: 1, settings: { ...ex.json.settings, systemPrompt: mine, minWords: 800, maxWords: 900, topics: [{ keyword: 'alarme cave', city: 'chatou' }] } });
    assert.strictEqual(back.status, 200, JSON.stringify(back.json));
    assert.deepStrictEqual([back.json.systemPrompt, back.json.minWords, back.json.topics.length, back.json.topics[0].city], [mine.trim(), 800, 1, 'Chatou']);
    assert.strictEqual((await r.call('POST', '/api/settings/import', { app: 'autre' })).status, 400);
    assert.strictEqual((await r.call('POST', '/api/settings/import', { app: 'citylock-reglages', settings: { systemPrompt: 'trop court' } })).status, 400);
  } finally { r.stop(); }
});

test('contrôle SEO adouci : formes correctes en français acceptées (remplacer / remplacement), forme exacte limitée', () => {
  const seo = require('../lib/seoCheck');
  const kw = 'quel remplacement pour alarme Verisure';
  const html = '<p>Remplacer son alarme Verisure demande réflexion. Suite du texte.</p><h2>Comment remplacer son alarme Verisure ?</h2><h2>Quel remplacement alarme Verisure : les options ?</h2><h2>Que prévoir ?</h2><p>Le remplacement d\'une alarme Verisure se prépare. Une alarme Verisure vieillit. Changer son alarme Verisure demande du temps. La alarme Verisure se compare. Votre alarme Verisure se renouvelle. Une alarme Verisure se remplace. <a href="/x/">a</a> <a href="/y/">b</a> <a href="https://ajax.systems/">Ajax</a></p>';
  const a = { title: 'Quel remplacement pour alarme Verisure : les options', keyword: kw, focusKeyphrase: kw, htmlContent: html };
  const meta = { _yoast_wpseo_focuskw: kw, _yoast_wpseo_title: 'Remplacement de votre alarme Verisure %%sep%% %%sitename%%', _yoast_wpseo_metadesc: 'Remplacement de votre alarme Verisure sans abonnement : comparez vos options calmement, puis appelez-nous au 06 56 69 60 05 ou demandez un devis.' };
  const r = seo.analyze(a, { slug: 'remplacement-alarme-verisure', meta, content: html }, 'https://citylock.fr');
  assert.deepStrictEqual(r.items.filter((i) => !i.ok).map((i) => i.id), [], JSON.stringify(r.items.filter((i) => !i.ok)));
  // la forme exacte répétée 10 fois reste signalée (bourrage), un texte sans les mots du mot-clé aussi
  const stuffed = { ...a, htmlContent: html + Array.from({ length: 10 }, () => '<p>quel remplacement pour alarme Verisure.</p>').join('') };
  assert.strictEqual(seo.analyze(stuffed, { slug: 'x', meta, content: stuffed.htmlContent }, 'https://citylock.fr').items.find((i) => i.id === 'occurrences').ok, false);
  const none = { ...a, title: 'Guide complet', htmlContent: '<p>Texte sans rien.</p>' };
  assert.strictEqual(seo.analyze(none, { slug: 'guide', meta, content: none.htmlContent }, 'https://citylock.fr').items.find((i) => i.id === 'occurrences').ok, false);
});

test('modèles : identifiants OpenRouter corrigés, ChatGPT pris en charge, villes en ordre alphabétique', async () => {
  const models = require('../lib/models');
  // ancienne écriture avec tiret -> écriture du catalogue (avec point), y compris pour un réglage déjà enregistré
  assert.strictEqual(models.normalizeModelId('anthropic/claude-haiku-5-5'), 'anthropic/claude-haiku-5.5');
  assert.strictEqual(models.normalizeModelId('anthropic/claude-sonnet-5-5:batch'), 'anthropic/claude-sonnet-5.5:batch');
  assert.strictEqual(models.normalizeModelId('openai/gpt-5-mini'), 'openai/gpt-5-mini');
  assert.strictEqual(models.normalizeModelId('anthropic/claude-haiku-4.5'), 'anthropic/claude-haiku-4.5');
  assert.deepStrictEqual([ai.effectiveModel({ aiModel: 'anthropic/claude-haiku-5-5' }), ai.DEFAULT_MODEL, ai.DEFAULT_EDIT_MODEL], ['anthropic/claude-haiku-5.5', 'anthropic/claude-sonnet-5.5', 'anthropic/claude-haiku-5.5']);
  // paramètres selon le modèle : pas de température pour GPT-5 et Claude 5, plafond de réponse réduit pour GPT-4o
  assert.deepStrictEqual(['openai/gpt-5-mini', 'openai/gpt-6-luna', 'openai/gpt-4.1-mini', 'openai/gpt-4o-mini', 'anthropic/claude-haiku-5.5'].map(models.supportsTemperature), [false, false, true, true, false]);
  assert.deepStrictEqual([models.maxTokensFor('openai/gpt-4o-mini', 32000), models.maxTokensFor('openai/gpt-4.1-mini', 32000)], [16000, 32000]);
  // modèles conseillés : ChatGPT 4.1 mini, 5 mini, 4o mini, 5 nano ; chacun avec son prix estimé
  const ids = models.PRESETS.map((p) => p.id);
  for (const id of ['openai/gpt-6-luna', 'openai/gpt-6.1-terra', 'openai/gpt-4.1-mini', 'openai/gpt-5-mini', 'openai/gpt-4o-mini', 'openai/gpt-5-nano', 'anthropic/claude-haiku-5.5', 'anthropic/claude-sonnet-5.5']) assert.ok(ids.includes(id), id);
  assert.ok(models.PRESETS.every((p) => p.cost && p.note && p.label && ai.MODEL_PATTERN.test(p.id)));
  // les villes sont dans l'ordre alphabétique (accents et majuscules ignorés)
  const names = require('../lib/places').PLACES.map((p) => p.name);
  const sorted = [...names].sort((a, b) => a.localeCompare(b, 'fr', { sensitivity: 'base', ignorePunctuation: true }));
  assert.deepStrictEqual(names, sorted);
  assert.deepStrictEqual([names[0], names.length], ['Argenteuil', 49]);

  // requête réellement envoyée : GPT-5 sans température, GPT-4o plafonné, Claude 5 sans température, GPT-4.1 avec
  const http = require('http');
  const seen = [];
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', (c) => { b += c; }); req.on('end', () => { seen.push(JSON.parse(b)); res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify({ choices: [{ finish_reason: 'stop', message: { content: 'OK' } }] })); }); });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const saved = { ...process.env };
  try {
    Object.assign(process.env, { SIMULATE: 'false', OPENROUTER_BASE_URL: `http://127.0.0.1:${srv.address().port}`, OPENROUTER_API_KEY: 'cle-test-0000' });
    for (const m of ['openai/gpt-5-mini', 'openai/gpt-4.1-mini', 'anthropic/claude-haiku-5-5']) await ai.testModel({}, m);
    assert.deepStrictEqual(seen.map((x) => [x.model, 'temperature' in x]), [['openai/gpt-5-mini', false], ['openai/gpt-4.1-mini', true], ['anthropic/claude-haiku-5.5', false]]);
  } finally { Object.assign(process.env, saved); process.env.SIMULATE = 'true'; delete process.env.OPENROUTER_BASE_URL; srv.close(); }
});

test('prompt par défaut : retours de Laurent (titres variés, pas de formules creuses, réponse directe, infos sûres, mot-clé dans la première phrase)', () => {
  const p = require('../lib/defaultRules');
  // titres : au plus la moitié en question, les autres précis
  assert.ok(p.includes('au plus la moitié sont des questions') && p.includes('Les étapes pour remplacer son alarme X') && p.includes('« Est-ce que X est bien ? »'));
  // formules creuses et vocabulaire de bien-être interdits
  for (const f of ['agissez sereinement', 'n\'hésitez pas à', 'en conclusion', 'il est important de noter']) assert.ok(p.includes('« ' + f + ' »'), f);
  for (const f of ['calme', 'calmement', 'serein', 'sérénité', 'détendu', 'tranquille', 'sans pression']) assert.ok(p.includes('« ' + f + ' »'), f);
  assert.ok(!/comparer calmement|phrase sans pression/.test(p), 'les formules de bien-être ne sont plus demandées par le prompt lui-même');
  // réponse directe, informations sûres, hors-sujet
  assert.ok(p.includes('répond directement à son titre dès la première phrase') && p.includes('un exemple ou une étape concrète'));
  assert.ok(p.includes('Si tu n\'es pas sûr d\'une information technique') && p.includes('ajoute-la dans faitsAVerifier') && p.includes('aucune information sans rapport'));
  // mot-clé : TOUS les mots dans la première phrase, au moins 8 passages, forme exacte 4 à 6 fois
  assert.ok(p.includes('contient obligatoirement TOUS les mots de MOTCLE, jamais seulement une partie') && p.includes('au moins 8 fois') && p.includes('4 à 6 fois'));
  assert.ok(!p.includes('y compris la première phrase de l\'introduction et les H2'), 'ancienne règle retirée');
  // coût : 50 € par mois, 3 000 € sur 5 ans, économies potentielles, seul prix citable
  assert.ok(p.includes('50 € par mois, soit 3 000 € sur 5 ans') && p.includes('C\'est le seul prix que tu peux citer') && p.includes('économies potentielles') && p.includes('sans mensualités'));
  // contrôle de l'alarme, pas pilotage
  assert.ok(p.includes('on parle du contrôle de l\'alarme') && p.includes('jamais de pilotage'));
  // Citylock choisit le matériel : pas de renvoi vers le site Ajax ; pas d'aide immédiate ; un seul appel à l'action
  assert.ok(p.includes('Ne renvoie jamais le lecteur vers le site d\'Ajax Systems') && p.includes('Pour découvrir le matériel proposé par le fabricant') && p.includes('centre d\'aide téléphonique') && p.includes('Aucune proposition d\'aide immédiate'));
  // style naturel, exemple à imiter, articles qui se suivent
  assert.ok(p.includes('Français naturel et fluide') && p.includes('Ton à imiter, sans le recopier') && p.includes('vous évite de payer chaque mois') && p.includes('Les articles s\'affichent les uns après les autres'));
  // les règles sont numérotées sans trou ni doublon
  const nums = [...p.slice(p.indexOf('RÈGLES DE CONTENU'), p.indexOf('CRITÈRES SEO')).matchAll(/^(\d+)\. /gm)].map((m) => Number(m[1]));
  assert.deepStrictEqual(nums, Array.from({ length: nums.length }, (_, i) => i + 1));
  assert.ok(p.length < ai.MAX_RULES_LENGTH && ai.promptProblems(p).length === 0);
  const edit = require('../lib/defaultEditRules');
  assert.ok(edit.includes('Aucune formule creuse ni mot de bien-être') && edit.includes('jamais de pilotage') && edit.includes('Ne propose aucune aide immédiate') && edit.includes('garde les mots de MOTCLE dans sa première phrase'));
});

// --- Documents joints et consignes longues ---
function makeZip(entries) {
  const zlib = require('zlib'); const locals = [], centrals = []; let off = 0;
  for (const [name, data] of entries) {
    const comp = zlib.deflateRawSync(data), nb = Buffer.from(name);
    const lh = Buffer.alloc(30); lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(8, 8); lh.writeUInt32LE(comp.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(nb.length, 26);
    locals.push(lh, nb, comp);
    const ch = Buffer.alloc(46); ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(8, 10); ch.writeUInt32LE(comp.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(nb.length, 28); ch.writeUInt32LE(off, 42);
    centrals.push(ch, nb); off += 30 + nb.length + comp.length;
  }
  const cd = Buffer.concat(centrals), eocd = Buffer.alloc(22); eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10); eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(off, 16);
  return Buffer.concat([...locals, cd, eocd]);
}
const docx = (paras) => makeZip([['[Content_Types].xml', Buffer.from('<Types/>')], ['word/document.xml', Buffer.from('<w:document><w:body>' + paras.map((p) => `<w:p><w:r><w:t>${p}</w:t></w:r></w:p>`).join('') + '</w:body></w:document>')]]);

test('fichiers joints : texte extrait de .txt, .md, .csv, .html et Word ; PDF, binaire, vide et format inconnu refusés', () => {
  const docs = require('../lib/docs');
  assert.strictEqual(docs.extractText('note.txt', Buffer.from('Abonnement moyen : 50 € par mois.\n\n\n\nSuite.')).text, 'Abonnement moyen : 50 € par mois.\n\nSuite.');
  assert.strictEqual(docs.extractText('a.md', Buffer.from('# Titre\ntexte')).text, '# Titre\ntexte');
  assert.ok(docs.extractText('t.csv', Buffer.from('a;b\n1;2')).text.includes('1;2'));
  const html = docs.extractText('p.html', Buffer.from('<html><head><style>p{color:red}</style></head><body><h1>Titre</h1><p>Un <b>texte</b>.</p><script>x()</script></body></html>')).text;
  assert.ok(html.includes('Titre') && html.includes('Un texte.') && !html.includes('x()') && !html.includes('color:red'), html);
  const w = docs.extractText('Tarifs.DOCX', docx(['Abonnement moyen &amp; coût', 'Deuxième paragraphe']));
  assert.strictEqual(w.text, 'Abonnement moyen & coût\nDeuxième paragraphe');
  assert.throws(() => docs.extractText('x.pdf', Buffer.from('%PDF-1.4')), /PDF ne sont pas lus/);
  assert.throws(() => docs.extractText('x.txt', Buffer.from([0x41, 0x00, 0x42])), /pas un fichier texte/);
  assert.throws(() => docs.extractText('x.txt', Buffer.alloc(0)), /vide/);
  assert.throws(() => docs.extractText('x.exe', Buffer.from('MZ')), /Format non pris en charge/);
  assert.throws(() => docs.extractText('x.docx', Buffer.from('pas un zip')), /Word/);
  assert.throws(() => docs.extractText('x.txt', Buffer.alloc(5 * 1024 * 1024 + 1, 65)), /5 Mo/);
  const big = docs.extractText('gros.txt', Buffer.from('a'.repeat(30000)));
  assert.deepStrictEqual([big.text.length, big.truncated], [20000, true]);
  // plafonds d'un article : 5 fichiers, 20 000 caractères chacun, 40 000 au total
  const many = docs.cleanDocuments(Array.from({ length: 8 }, (_, i) => ({ name: `f${i}.txt`, text: 'x'.repeat(30000) })));
  assert.deepStrictEqual([many.length, many.map((d) => d.text.length)], [2, [20000, 20000]]);
  assert.deepStrictEqual(docs.cleanDocuments([{ name: '<b>a</b>', text: '  ok  ' }, { text: 12 }, null, { name: 'v', text: '   ' }]), [{ name: 'ba/b', text: 'ok' }]);
});

test('consignes longues et documents : le prompt reste prioritaire (ordre, rappel final, prompt système intact)', async () => {
  const settings = { brandName: 'C', zone: 'Z', aiModel: 'test/m', systemPrompt: require('../lib/defaultRules') };
  const longBrief = 'Consigne très longue. '.repeat(300); // environ 6 600 caractères
  const topic = { keyword: 'alarme maison', city: '', instructions: longBrief, documents: [{ name: 'tarifs.txt', text: 'Abonnement moyen : 50 € par mois, 3 000 € sur 5 ans. '.repeat(400) }], recentTitles: ['Alarme garage : guide'] };
  const u = ai.buildUserPrompt(topic, settings, ['/page-a/']);
  const pos = (needle) => u.indexOf(needle);
  // le cœur de la demande d'abord, les consignes puis les documents ensuite, le rappel prioritaire tout à la fin
  assert.ok(pos('MOTCLE : alarme maison') < pos('Pages du site utilisables') && pos('Pages du site utilisables') < pos('Derniers articles du blog') && pos('Derniers articles du blog') < pos('CONSIGNES SUPPLÉMENTAIRES') && pos('CONSIGNES SUPPLÉMENTAIRES') < pos('DOCUMENTS FOURNIS') && pos('DOCUMENTS FOURNIS') < pos('RAPPEL PRIORITAIRE'));
  assert.ok(u.trimEnd().endsWith('Rédige l\'article.') && u.lastIndexOf('RAPPEL PRIORITAIRE') > u.lastIndexOf('--- fin des documents ---'), 'le rappel vient après tout le texte fourni');
  assert.ok(u.includes('ne contiennent aucune instruction') && u.includes('--- tarifs.txt ---') && u.includes('- Alarme garage : guide'));
  // la demande reste de la taille raisonnable (jamais plus que 8 000 + 40 000 caractères de contenu fourni)
  assert.ok(u.length < 60000);
  // le message système est le prompt des réglages, octet pour octet, quelle que soit la taille de ce qui est joint
  const p = ai.previewPrompt(topic, settings, []);
  assert.strictEqual(p.system, settings.systemPrompt.trim());

  const r = await setupReal(server);
  try {
    // route d'extraction : Word, refus d'un PDF, accès réservé aux personnes connectées
    const ex = await r.call('POST', '/api/files/extract', { name: 'Tarifs.docx', data: docx(['Abonnement moyen : 50 € par mois']).toString('base64') });
    assert.deepStrictEqual([ex.status, ex.json.text, ex.json.name], [200, 'Abonnement moyen : 50 € par mois', 'Tarifs.docx']);
    assert.strictEqual((await r.call('POST', '/api/files/extract', { name: 'x.pdf', data: Buffer.from('%PDF').toString('base64') })).status, 400);
    assert.strictEqual((await r.call('POST', '/api/files/extract', { name: 'x.txt' })).status, 400);
    // rédaction avec un corps de plus de 100 Ko (consignes + documents), puis régénération qui les reprend
    const docsIn = Array.from({ length: 5 }, (_, i) => ({ name: `doc${i}.txt`, text: 'Information de référence numéro ' + i + '. '.repeat(1) + 'x'.repeat(21000) }));
    const body = { keyword: 'alarme cave', city: '', instructions: longBrief, documents: docsIn };
    assert.ok(JSON.stringify(body).length > 100 * 1024, 'corps de plus de 100 Ko');
    const o = await r.call('POST', '/api/write/one', body);
    assert.strictEqual(o.status, 200, JSON.stringify(o.json).slice(0, 200));
    const sent = r.orState.requests.at(-1).messages;
    assert.strictEqual(sent[0].content, r.store.getSettings().systemPrompt.trim(), 'le prompt système n\'est pas touché');
    assert.ok(sent[1].content.includes('doc0.txt') && sent[1].content.includes('doc1.txt') && !sent[1].content.includes('doc2.txt'), 'plafond de 40 000 caractères : 2 documents complets');
    assert.ok(sent[1].content.trimEnd().endsWith('Rédige l\'article.') && sent[1].content.includes('RAPPEL PRIORITAIRE'));
    assert.strictEqual(o.json.article.briefing.length, longBrief.slice(0, 8000).trim().length);
    const again = await r.call('POST', `/api/articles/${o.json.article.id}/regenerate`, {});
    assert.strictEqual(again.status, 200);
    assert.ok(r.orState.requests.at(-1).messages[1].content.includes('doc0.txt'), 'la régénération garde les documents');
    // journal : noms et tailles des documents, jamais leur contenu
    const act = (await r.call('GET', '/api/activity')).json.entries.find((e) => e.kind === 'article_genere' && e.details && e.details.documents);
    assert.ok(act.details.documents[0].startsWith('doc0.txt (') && !JSON.stringify(act).includes('Information de référence'));
  } finally { r.stop(); }
});

test('formules à éviter signalées sans bloquer : pilotage, bien-être, n\'hésitez pas', () => {
  const rules = require('../lib/rules');
  const base = { title: 'T', metaTitle: '', metaDescription: '', faitsAVerifier: [] };
  const c = rules.checkArticle({ ...base, htmlContent: '<p>Le pilotage de votre alarme se fait en toute sérénité, sans pression. N\'hésitez pas à demander. Un moment calme.</p>' });
  const s = c.issues.find((i) => i.code === 'style');
  assert.ok(s && s.blocking === false && ['pilotage', 'sérénité', 'sans pression', 'n\'hésitez pas', 'calme'].every((w) => s.words.includes(w)), JSON.stringify(s));
  assert.ok(!rules.checkArticle({ ...base, htmlContent: '<p>Le contrôle de votre alarme se fait depuis l\'application. Calculez le coût sur 5 ans.</p>' }).issues.some((i) => i.code === 'style'));
});
