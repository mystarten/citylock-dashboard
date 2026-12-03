# Tableau de bord CityLock

Outil interne pour rédiger des articles de blog SEO (un article ou un planning de plusieurs mois, brouillons et publications programmées sur WordPress) et suivre un score SEO hebdomadaire de citylock.fr. Node.js + Express, sans base de données, sans framework front.

## Installation locale

Prérequis : Node.js 20.6 ou plus.

```bash
npm install
cp .env.example .env
```

Remplissez `.env` (voir plus bas), puis :

```bash
npm run dev
```

Ouvrez http://localhost:3000. Pour tester sans aucun appel externe (ni OpenRouter, ni WordPress), mettez `SIMULATE=true` dans `.env` : un bandeau « Mode simulation » s'affiche. L'audit SEO, lui, interroge toujours le vrai site.

Tests automatiques :

```bash
npm test
```

## Variables d'environnement

| Variable | Obligatoire | Rôle |
|---|---|---|
| `DASHBOARD_USER` | oui | Identifiant de connexion (choisi par vous) |
| `DASHBOARD_PASSWORD` | oui | Mot de passe de connexion |
| `SESSION_SECRET` | oui | Signe le cookie de session (32 caractères aléatoires : `openssl rand -hex 32`) |
| `OPENROUTER_API_KEY` | non | Clé OpenRouter de secours. Elle se saisit plutôt dans Réglages, Rédaction |
| `OPENROUTER_MODEL` | non | Modèle par défaut. Il se change ensuite dans Réglages, Rédaction, sans redéployer |
| `WP_BASE_URL` | oui | `https://citylock.fr`. Fixée sur le serveur : volontairement non modifiable depuis l'interface (voir Sécurité) |
| `WP_USER`, `WP_APP_PASSWORD` | non | Identifiant et mot de passe d'application de secours. Ils se saisissent plutôt dans Réglages, Connexions |
| `PAGESPEED_API_KEY` | non | De secours. Sans clé, le critère vitesse est « non mesuré » |
| `SUPPORT_CONTACT` | non | Contact affiché dans l'aide |
| `SIMULATE` | non | `true` : mode démonstration au démarrage. Se change ensuite dans Réglages, Connexions |
| `PORT`, `DATA_DIR` | non | Port (3000) et dossier de données (`./data`) |

Identifiant et mot de passe de connexion ne sont jamais dans le code : ils se saisissent dans l'hébergeur (onglet Environment), ou dans `.env` en local. Aucune clé n'est envoyée au navigateur. Les journaux masquent les valeurs secrètes. `.env` et `data/` sont exclus de git.

## Déploiement sur Render

1. Poussez le dépôt sur GitHub (sans `.env`).
2. Render : New > Web Service, build `npm install`, start `npm start`.
3. Onglet Environment : saisissez les variables demandées (Render les réclame à la création, grâce à `render.yaml`).
4. **Disque persistant** : `render.yaml` en crée un (1 Go, `/var/data`). Sans lui, les réglages, l'historique et les articles sont effacés à chaque redéploiement. Les disques sont payants sur Render, et le plan `starter` aussi.
5. **Hébergement gratuit** : le service s'endort sans trafic, donc l'audit du lundi 8 h ne se lance pas. Utilisez une offre qui reste active, ou relancez l'audit avec le bouton.

Railway : même principe (variables dans l'onglet Variables, volume monté et `DATA_DIR` pointant dessus).

Le service doit tourner en une seule instance (les données sont dans des fichiers locaux).

## Créer le mot de passe d'application WordPress

À faire par un administrateur du site, sans jamais communiquer le mot de passe du compte :

1. Se connecter à WordPress, puis Utilisateurs > Profil (ou modifier l'utilisateur dédié).
2. Conseillé : créer un utilisateur dédié « Tableau de bord » avec le rôle Éditeur (peut créer et publier des articles, pas administrer le site).
3. Descendre à la section « Mots de passe d'application ».
4. Nom : `Tableau de bord CityLock`, cliquer « Ajouter un mot de passe d'application ».
5. Copier le mot de passe affiché (il n'est montré qu'une fois) dans `WP_APP_PASSWORD`, et l'identifiant dans `WP_USER`.

Si la section est absente : le site doit être en HTTPS, et une extension de sécurité peut désactiver l'API REST ou ces mots de passe.

## Comment ça marche : deux façons de rédiger

Menu **Rédiger** :

1. **Un seul article** : vous choisissez un sujet (de la liste, ou un mot-clé tapé à la main) et une ville facultative. L'article arrive dans **Articles**, en attente. Vous en faites ce que vous voulez : le relire, le **modifier à la main**, l'envoyer en brouillon sur le site, le **programmer** à une date, le publier tout de suite, le supprimer.
2. **Plusieurs articles** : vous choisissez le **nombre d'articles** (1 à 20), la date du premier et l'écart entre deux articles (même jour, tous les jours, 3 jours, semaine, 15 jours, mois). L'outil affiche une ligne par article : une **date** (modifiable), le **mot-clé** et la ville. Les mots-clés de votre liste de sujets sont déjà remplis, vous écrivez les autres. Vous lancez : tous les articles sont rédigés en arrière-plan et rangés dans **Articles**. **Rien n'est envoyé sur le site à ce stade.** Dans **Articles**, le **calendrier de publication** liste chaque article avec un champ date (ouvre un calendrier) et un bouton **« Programmer à 10 h »**, ou **« Programmer les N articles datés »** pour tous d'un coup : WordPress publie chaque article tout seul à **10 h (heure de Paris)** le jour choisi, même si l'outil est fermé.

Si vous avez moins de sujets enregistrés que d'articles demandés, les lignes en trop restent vides : vous tapez le mot-clé vous-même (deux articles sur le même mot-clé se font concurrence sur Google).

### Programmer, annuler, publier

- **Programmer** : une date et une heure (10 h par défaut, heure de Paris, heure d'été et d'hiver gérées). La date doit être dans le futur (5 minutes minimum, 400 jours maximum).
- **Annuler la programmation** : l'article redevient un brouillon sur le site.
- **Publier maintenant** : demande de cocher « J'ai relu et validé ». Un article programmé garde sa date future dans WordPress : l'outil la ramène à maintenant avant de publier, sinon WordPress le reprogrammerait.
- Le tableau de bord vérifie (au plus toutes les 2 minutes quand vous consultez la liste, et toutes les heures) que WordPress a bien publié les articles programmés, et le note dans l'**historique des publications**.
- « Programmer tous les articles prêts » laisse de côté, **avec la raison**, tout article dont la longueur est hors plage, qui contient un mot interdit ou le marqueur `[SOURCE A VERIFIER]`, ou dont le texte a été modifié sur le site depuis l'envoi. Pour les « faits à vérifier » encore listés, une question vous est posée : les programmer quand même (vous avez vérifié) ou les laisser de côté.
- Un article de démonstration ne touche jamais WordPress ; un vrai article ne peut être ni publié, ni programmé, ni supprimé en mode démonstration.
- Garde-fous de coût : 1 rédaction toutes les 3 secondes, **40 articles par jour** au maximum (une liste de 18 articles compte pour 18).

## Les réglages : deux onglets

- **Rédaction** : le prompt, le contrôle de longueur, le modèle d'IA, les sujets, l'entreprise.
- **Connexions** : mise en route, mode démonstration, WordPress, **Yoast SEO**, clé OpenRouter, PageSpeed.

### Le prompt : un seul, dans les réglages

Le texte envoyé à l'IA est **uniquement** celui de **Réglages, Rédaction, Prompt de rédaction** (c'est le message « système »). Rien n'est caché dans le code : ni longueur, ni format, ni règle. Seul le message « utilisateur » est ajouté par l'outil : nom de l'entreprise, zone, mot-clé, ville, et la liste des pages du site (si un audit a été fait), puis « Rédige l'article. ».

- Le texte d'origine (écrit avec Laurent) est enregistré dans les réglages au premier lancement. Il contient la **longueur** (« Longueur : 700 à 900 mots »), les **critères SEO** (MOTCLE dans le titre, la première phrase, la moitié des intertitres, 6 à 10 fois dans le texte, un lien externe vers Ajax, deux liens internes, mots interdits) et le **format de réponse JSON** (`title`, `focusKeyphrase`, `seoTitle`, `metaDescription`, `slug`, `imageAlt`, `htmlContent`, `internalLinkSuggestions`, `faitsAVerifier`). Le message envoyé avec chaque demande contient « MOTCLE : le mot-clé du sujet » : c'est ce mot que le prompt appelle MOTCLE.
- **Rétablir le texte d'origine** remet ce texte.
- Le prompt ne peut pas être vide (80 caractères au minimum, 20 000 au maximum). Si vous retirez le mot « JSON » ou les clés `title` / `htmlContent`, ou si aucune longueur n'est demandée, **un avertissement rouge s'affiche** sous le texte, et la rédaction refuse de partir sans « JSON » (OpenRouter renvoie sinon une erreur 400 avec certains modèles).
- **Il n'y a aucun nouvel essai automatique** si l'IA écrit trop court : l'article est signalé (alerte de longueur) et ne part pas sur le site sans votre confirmation. Vous le régénérez ou vous changez de modèle.
- **Contrôle de la longueur** (minimum et maximum, 700 et 900 par défaut) : ces deux nombres servent seulement à **vérifier** le résultat. Ils doivent rester cohérents avec ce que le prompt demande.
- Sur Render gratuit sans disque, les réglages peuvent être effacés à un redémarrage : gardez une copie de votre prompt. Au redémarrage, le texte d'origine est remis automatiquement.
- Si vous aviez une ancienne version personnalisée du prompt (sans le format JSON), elle est conservée : l'avertissement vous le dit. Cliquez alors sur « Rétablir le texte d'origine » ou ajoutez la partie format.

### Changer de modèle d'intelligence artificielle

Réglages, Rédaction, **Modèle** : collez l'identifiant copié depuis openrouter.ai/models (sans espace). **Modèle par défaut : `anthropic/claude-sonnet-5.5`**, utilisé tant que vous n'en avez pas choisi un autre ni défini `OPENROUTER_MODEL` (l'identifiant exact n'a pas pu être vérifié contre OpenRouter depuis l'environnement de développement : le bouton de test le confirme), puis **Tester et activer le modèle**. Le modèle n'est utilisé que si un petit test réussit ; sinon l'ancien est conservé et le message donne la raison (identifiant inconnu, clé refusée, crédit épuisé, délai dépassé). Chaque article garde le nom du modèle qui l'a rédigé.

### Modifier un article à la main

Ouvrir l'article, puis **Modifier** : titre, mot-clé principal, titre et description pour Google, adresse de la page, texte (HTML simple, aperçu en direct), faits à vérifier. **Insérer un lien** ajoute un lien à l'endroit du curseur. Chaque enregistrement garde la version d'avant (20 versions), avec **Revenir à la version précédente**. Si l'article est déjà sur le site (brouillon ou programmé), la version du site est mise à jour en même temps ; si le texte a été modifié directement dans WordPress depuis le dernier envoi, une confirmation est demandée avant de l'écraser.

### Les liens du texte

Le prompt demande des liens internes du type `/choisir-alarme-sans-abonnement/systeme-dalarme-avec-abonnement/`. Ce sont des adresses **de votre site** : dans WordPress, ils fonctionnent. Dans l'aperçu du tableau de bord, ils s'ouvraient auparavant sur le tableau de bord lui-même (« Cannot GET ... ») ; ils s'ouvrent maintenant sur `WP_BASE_URL` (citylock.fr), dans un nouvel onglet. Chaque article a une carte **« Liens dans le texte »** qui liste où chaque lien mène. Un lien écrit sans « / » initial (`choisir-alarme.../`) est complété automatiquement ; un lien étranger ou invalide est retiré.

### Yoast SEO : mot-clé, titre SEO, description

Avant, l'outil n'envoyait à Yoast **ni** mot-clé principal, **ni** titre SEO, **ni** méta description : Yoast était donc rouge partout. Désormais chaque envoi (brouillon, programmation, modification) transmet `_yoast_wpseo_focuskw` (le mot-clé de l'article), `_yoast_wpseo_title` (titre SEO suivi des variables Yoast `%%sep%% %%sitename%%`) et `_yoast_wpseo_metadesc` (description). WordPress n'accepte ces champs par l'API que si un petit extrait de code les déclare. **À installer une fois** (Réglages, Connexions, carte Yoast SEO, bouton « Copier le code ») :

```php
add_action('init', function () {
    foreach (['_yoast_wpseo_focuskw', '_yoast_wpseo_title', '_yoast_wpseo_metadesc'] as $key) {
        register_post_meta('post', $key, [
            'show_in_rest'  => true,
            'single'        => true,
            'type'          => 'string',
            'auth_callback' => function () { return current_user_can('edit_posts'); },
        ]);
    }
});
```

1. Dans WordPress : installer l'extension gratuite **WPCode** (ou Code Snippets).
2. Nouvel extrait de type **PHP**, coller le code, activer.
3. Dans le tableau de bord : **Vérifier**. Pour un article déjà envoyé : Modifier, Enregistrer.

Tant que l'extrait n'est pas installé, les articles partent **sans** erreur mais sans champs Yoast (la carte de l'article le dit). **Ce que cela corrige, et ce que cela ne corrige pas** : les voyants « pas de mot-clé principal » et « pas de méta description » passent ; les autres voyants de Yoast (longueur du texte, mot-clé dans l'introduction et les intertitres, liens sortants, lisibilité) dépendent du texte rédigé par l'IA et ne sont pas garantis.

### Corriger un article avec l'IA

Sur la fiche d'un article (pas encore publié), la carte **Corriger avec l'IA** : vous écrivez ce qu'il faut changer et où (« raccourcis l'introduction », « ajoute une phrase sur les capteurs dans la section 2 »...), l'IA réécrit l'article et le range à la place de l'ancien. Garde-fous pour le SEO :
- Elle a **son propre prompt** (Réglages, Rédaction, « Correction par l'IA », modifiable, bouton « Rétablir ») qui lui impose de ne changer que ce qui est demandé et de garder les critères SEO (MOTCLE, 6 à 10 occurrences, 700 à 900 mots, 1 lien externe, 2 liens internes, mots interdits, titre et méta).
- **Modèle par défaut : `anthropic/claude-haiku-5.5`**, réglable et testé avant activation (Réglages, Rédaction).
- Le **mot-clé principal ne change jamais**, et l'adresse de la page (slug) d'un article déjà sur le site non plus (le lien ne doit pas casser).
- Le résultat affiche les **points SEO hors critères avant et après** ; si la correction a dégradé un point, il est nommé en rouge.
- L'ancien texte est gardé dans l'historique : **« Annuler cette correction »** le restaure (et met le site à jour si l'article y est déjà).
- Si l'article est déjà un brouillon ou programmé sur le site, la version du site est mise à jour (confirmation avant d'écraser une modification faite dans WordPress). Une correction compte dans les 40 rédactions par jour.

### Bilan du mois et retour en brouillon

- **Accueil, « Ce mois-ci »** : articles publiés depuis le 1er du mois (heure de Paris), programmés, à relire, et les 5 prochaines publications, avec un bouton pour ouvrir chacune.
- **Remettre en brouillon** : sur un article publié, le bouton (après confirmation) repasse l'article en brouillon sur WordPress. Il n'est plus visible du public, et tu peux le republier. Le journal garde la trace.
- **Limite connue** : le bilan est lu dans la liste des articles de l'outil. Sur Render gratuit, cette liste est effacée au redémarrage (voir « Hébergement »).

### Éditeur de texte intégré

Le texte d'un article (pas encore publié) s'affiche **dans un vrai éditeur** : on clique, on écrit, on efface, sans voir de HTML.
- Barre d'outils : gras, italique, titre, sous-titre, texte normal, listes, lien, photo, annuler et rétablir. Titre de l'article éditable en haut ; mot-clé, titre et description pour Google dans la zone dépliable sous le texte.
- **Lien** : on surligne des mots, un bouton « Insérer un lien » apparaît à la fin de la sélection, on colle l'adresse (page du site `/page/`, ou `https://...`) ; deux boutons préremplissent les pages « alarme sans abonnement » et « alarme avec abonnement ». Un clic sur un lien existant permet de le modifier ou de le retirer. Une adresse invalide est refusée.
- **Photo** : fichier de l'ordinateur (JPEG, PNG, WebP, GIF, 8 Mo max, type vérifié sur le contenu) envoyé dans la médiathèque WordPress avec sa description, ou adresse `https://`. Un clic sur une photo permet de changer sa description ou de la supprimer. En mode démonstration, seul le collage d'une adresse fonctionne.
- **Enregistrer** : tant que ce n'est pas fait, l'état affiche « Modifications non enregistrées » ; quitter la page demande confirmation, et envoyer, programmer, publier, régénérer ou corriger avec l'IA sont refusés. Le texte collé est du texte simple (pas de mise en forme de Word).
- Le HTML produit par le navigateur est nettoyé à l'enregistrement : gras et italique restent, les `div` deviennent des paragraphes, styles et scripts sont retirés, les photos ne sont gardées qu'en `https://` ou depuis le site. L'ancien écran HTML reste disponible sous « Code HTML (avancé) ».
- Les panneaux de droite (actions, contrôle SEO...) **défilent avec la page** : ils ne sont plus collés à l'écran, donc ne se superposent plus.

### Villes, tableaux et contenu (prompt par défaut)

- **Ville facultative** : sans ville, l'article ne cible aucun lieu. Le message envoyé à l'IA ne contient alors **ni la zone desservie, ni aucun nom de lieu** et dit « Ville ciblée : aucune. N'écris aucun nom de ville, de département ni de région ». Avec une ville, c'est la seule citée (en plus de celles du mot-clé). Le prompt par défaut contient une règle « LIEUX » prioritaire, et le correcteur IA ne peut pas non plus en ajouter.
- **Tableau seulement si utile** : pas de tableau par défaut ; un seul, uniquement quand le sujet compare au moins 2 options sur au moins 3 critères (par exemple avec ou sans abonnement).
- **Contenu utile** : règle contre le remplissage (exemples concrets, erreurs fréquentes, étapes, angle propre à chaque article, plans et formules non répétés d'un article à l'autre).
- Après la mise à jour, **cliquez sur « Rétablir le texte d'origine »** (Réglages, Rédaction) pour que vos réglages enregistrés prennent le nouveau prompt.
- Non vérifié : seul un vrai modèle montrera s'il respecte ces consignes (pas de ville, pas de tableau superflu, variété des articles).

### Anti-veille (hébergement gratuit)

Render gratuit endort le serveur après 15 minutes sans visite. Le serveur se **visite lui-même toutes les 10 minutes** (`/healthz`, qui répond « ok » sans aucune donnée) par son adresse publique `RENDER_EXTERNAL_URL`, fournie par Render ; `KEEP_ALIVE=false` désactive. Vérifié en local : le serveur appelle bien l'adresse toutes les `KEEP_ALIVE_MS`. **Non vérifié sur Render** : tant que le serveur est réveillé, ces visites passent par le réseau public de Render et comptent comme du trafic. Limites : le serveur se réveille avec un redéploiement (et perd alors ses fichiers) ; Render gratuit offre environ 750 heures par mois, assez pour un service allumé en continu mais pas pour deux. Filet de sécurité conseillé : un service gratuit de surveillance (UptimeRobot, cron-job.org) qui appelle `https://votre-site.onrender.com/healthz` toutes les 5 minutes.

### Hébergement gratuit : ce qui survit à une réinitialisation

Render gratuit met le serveur en veille après 15 minutes sans visite, et **efface le dossier de données à chaque redémarrage ou redéploiement**.
- **Articles programmés** : ils sont enregistrés sur WordPress (statut « programmé »). **C'est WordPress qui les publie à l'heure**, serveur Render endormi ou non. Seule condition : WordPress doit déclencher ses tâches planifiées (WP-Cron), ce qui se fait à chaque visite du site ; sur un site très peu visité, la publication peut avoir quelques minutes de retard.
- **Brouillons automatiques** (Réglages, Rédaction, « Ne jamais perdre un article », activé par défaut) : chaque article rédigé est aussitôt mis en brouillon sur WordPress (invisible du public). Si le tableau de bord est réinitialisé, rien n'est perdu.
- **Récupération** : à la connexion, si la liste est vide, l'outil retrouve seul les brouillons et articles programmés de WordPress ; le bouton **« Récupérer mes brouillons WordPress »** (page Articles) le refait à la demande, sans doublon, et aligne les statuts.
- **Articles importés** : un article dont le texte contient des images ou des mises en page que l'outil ne sait pas reproduire est marqué « vient de WordPress » : on peut le programmer, le publier ou le remettre en brouillon, mais pas le modifier ni le régénérer d'ici, et l'outil **ne réécrit jamais son texte** sur le site.
- **Perdus à la réinitialisation** : les sujets enregistrés, les réglages (prompt personnalisé, modèle choisi, longueurs) et l'historique des versions. Les clés fournies dans Render (Environment) ne sont pas perdues. Pour tout conserver : disque persistant Render (payant).

### Lecture du JSON de l'IA

Les défauts courants (retours à la ligne dans un texte, virgule en trop, texte autour du JSON) sont réparés. Si la réponse reste illisible et n'a pas été coupée, **une seule relance** est faite en redonnant sa réponse au modèle. Une réponse coupée n'est jamais relancée. Dans un lot, un article en échec est listé avec sa raison et un bouton **« Relancer »** le refait seul.

### Villes de la zone

Les 49 communes de la zone (Yvelines, Hauts-de-Seine, Val-d'Oise, Paris 7e, 8e, 16e, 17e) sont proposées dans une liste. Une ville choisie ou tapée est normalisée (« le vesinet » devient « Le Vésinet ») et chaque lieu a sa formule française : **au Vésinet, à Chatou, à La Celle-Saint-Cloud, dans les Yvelines, à Paris, dans le 7e arrondissement**. La demande à l'IA donne cette formule toute faite et interdit le nom brut après une préposition. Les étiquettes des sujets disent « alarme sans abonnement · Le Vésinet » au lieu de « à le Vésinet ». Une ville hors de la liste reste acceptée, mais sans formule garantie.

### Sauvegarde des réglages

Réglages, Rédaction, carte « Sauvegarde de mes réglages » : **Télécharger une sauvegarde** enregistre un fichier JSON (prompt, prompt de correction, longueurs, nom de l'entreprise, zone, brouillon automatique, sujets). **Restaurer une sauvegarde** le relit et remplace ces réglages. Aucune clé ni identifiant n'est inclus. Le modèle n'est pas restauré : il doit être testé à nouveau.

**Où sont enregistrés les réglages ?** Dans le dossier de données du serveur. Sur Render gratuit, ce dossier est effacé à chaque redémarrage ou redéploiement. La mise en veille seule ne devrait pas l'effacer, mais je ne l'ai pas vérifié sur Render. Dans tous les cas, le prompt personnalisé peut être perdu : téléchargez une sauvegarde après chaque modification importante. Sans sauvegarde, au démarrage vide, le prompt d'origine est réinstallé : **le code ne remplace jamais un prompt existant** (il ne réécrit le prompt d'origine que si le champ est vide). Solution durable : un disque persistant Render (payant).

### Onglet Activité : version, connectés, journal

- **Version du logiciel** : numéro (par exemple v21), commit déployé (fourni par Render, `RENDER_GIT_COMMIT`), heure de démarrage du serveur, et nouveautés des dernières versions.
- **Qui est connecté** : à la connexion, chacun indique son **prénom** (facultatif, repris par défaut de l'identifiant). La liste montre chaque appareil connecté (« Chrome sur Windows », « Safari sur iPhone »), ce que la personne fait (« modifie « Alarme maison » », « prépare un article », « est dans les réglages ») et son dernier signe de vie. Les deux personnes voient la même liste. L'adresse IP n'est ni affichée ni conservée.
- **2 appareils au maximum** (`MAX_DEVICES`, 2 par défaut). Un troisième est refusé avec un message qui dit qui est connecté. Un appareil compte comme connecté tant que sa page est ouverte et disparaît 90 secondes après sa fermeture. Le bouton **Déconnecter** libère une place (l'appareil déconnecté doit se reconnecter).
- **Deux comptes** (facultatif) : en plus de `DASHBOARD_USER` / `DASHBOARD_PASSWORD`, on peut définir `DASHBOARD_USER2` / `DASHBOARD_PASSWORD2` pour que chacun ait ses propres identifiants. Sans cela, les deux utilisent les mêmes identifiants et se distinguent par le prénom saisi.
- **Journal des modifications**, filtrable par personne et par type : connexions (réussies, refusées, déconnexions), **prompts** (lignes ajoutées et retirées, nombre de caractères), prompt de correction, longueurs, zone, nom commercial, mode démonstration, brouillon automatique, modèles d'IA, **clés** (leur nom seulement, jamais la valeur), sujets, sauvegardes, articles rédigés (mot-clé, ville, consignes, modèle), modifiés (champs changés et lignes de texte ajoutées ou retirées), corrigés par l'IA (avec la consigne), envoyés, programmés, publiés, remis en brouillon, supprimés, photos, récupérations WordPress, rédactions en lot. Seules les actions réussies sont notées ; un enregistrement sans changement n'est pas noté.
- **Limites** : le journal garde les 3 000 dernières entrées et, sur Render gratuit, il est effacé à un redémarrage (comme les autres fichiers). Les connexions en cours sont aussi oubliées à un redémarrage : après un redémarrage, les appareils dont le cookie est encore valide se ré-enregistrent à leur prochaine action, dans la limite des 2 places.

### Contrôle SEO adouci

Le prompt par défaut demande des formes **correctes en français** (« remplacer son alarme X ») et limite la forme exacte du mot-clé à 3 ou 4 fois. Le contrôle compare donc les **mots** du mot-clé (racines : « remplacer » et « remplacement » comptent, le pluriel aussi, les petits mots comme « pour », « le », « quel » sont ignorés), pas la phrase exacte : titre SEO (60 caractères au plus), méta description (120 à 160 caractères acceptés, 130 à 155 conseillés), adresse (60 % des mots), titre, première phrase, H2, et au moins 3 phrases qui reprennent les mots. Il ne signale en rouge la forme exacte que si elle est répétée plus de 8 fois. Un lien externe est attendu (1 ou 2).

### Retours de Laurent sur la qualité des articles (prompt par défaut)

Constat : phrases trop basiques (« Est-ce que l'alarme sans abonnement est bien ? »), formules creuses (« agissez sereinement »), informations fausses ou hors sujet. Le prompt par défaut impose maintenant :
- **Titres variés** : au plus la moitié des H2 sont des questions ; les autres sont des titres précis qui annoncent une information concrète. Les questions génériques sont déconseillées.
- **Formules creuses interdites** : « agissez sereinement », « n'hésitez pas à », « en conclusion », « dans un monde où », « il est important de noter », « de nos jours », « plus que jamais », et toute phrase de remplissage en fin de section.
- **Réponse directe** : chaque section répond à son titre dès la première phrase, puis donne un exemple ou une étape concrète.
- **Informations sûres** : une information technique incertaine sur le matériel est omise, ou écrite avec prudence et ajoutée à « faits à vérifier » ; aucune information sans rapport avec la requête.
- **Mot-clé dans la première phrase** (demande de Laurent, Yoast le vérifie) : la première phrase contient obligatoirement les mots du mot-clé, sous la forme exacte si elle reste correcte, sinon sous une forme correcte. La forme exacte est autorisée 3 à 5 fois dans l'article.
- **Limite** : un prompt n'empêche pas un petit modèle d'écrire pauvrement ni de se tromper ; le choix du modèle (Réglages, Rédaction) reste le levier principal, et la relecture reste indispensable. Seul un vrai modèle montrera si ces règles sont suivies.
- Pour appliquer le nouveau prompt à un prompt déjà enregistré : « Rétablir le texte d'origine » (télécharger d'abord une sauvegarde des réglages). Le prompt de correction par l'IA a aussi été complété.

### Modèles conseillés (dont ChatGPT) et prix

Réglages, Rédaction, carte « Modèle d'intelligence artificielle » : huit modèles conseillés, un clic **teste puis active** le modèle (le modèle actuel est gardé si le test échoue). Identifiants et prix relevés dans le catalogue public d'OpenRouter le **3 décembre 2026** ; le coût par article est une **estimation** (environ 3 000 jetons envoyés, 3 500 écrits, plus la réflexion pour les modèles qui raisonnent).

| Modèle | Identifiant | Prix OpenRouter (entrée / sortie, par million de jetons) | Coût estimé par article |
|---|---|---|---|
| Claude Haiku 5.5 | `anthropic/claude-haiku-5.5` | 0,10 $ / 0,50 $ | environ 0,5 centime |
| ChatGPT 6 Luna | `openai/gpt-6-luna` | 0,10 $ / 0,50 $ | environ 0,4 à 0,5 centime (réfléchit avant d'écrire) |
| ChatGPT 6.1 Terra | `openai/gpt-6.1-terra` | 1,00 $ / 5,00 $ | environ 2 à 4 centimes |
| ChatGPT 4.1 mini | `openai/gpt-4.1-mini` | 0,40 $ / 1,60 $ | environ 0,7 centime |
| ChatGPT 5 mini | `openai/gpt-5-mini` | 0,25 $ / 2,00 $ | environ 1 à 2 centimes (réfléchit avant d'écrire) |
| ChatGPT 4o mini | `openai/gpt-4o-mini` | 0,15 $ / 0,60 $ | environ 0,3 centime |
| ChatGPT 5 nano | `openai/gpt-5-nano` | 0,05 $ / 0,40 $ | environ 0,3 centime |
| Claude Sonnet 5.5 | `anthropic/claude-sonnet-5.5` | 2,00 $ / 10,00 $ | environ 5 à 8 centimes |

- **ChatGPT passe par OpenRouter** : la même clé OpenRouter suffit, aucun compte OpenAI à créer.
- **Identifiants Claude** : OpenRouter écrit `claude-haiku-5.5` avec un **point**. L'outil utilisait `5-5` (avec un tiret), absent du catalogue : c'est corrigé, et l'ancienne écriture saisie ou déjà enregistrée est convertie automatiquement.
- **Paramètres adaptés** : les modèles qui refusent `temperature` (GPT-5, Claude 5) ne la reçoivent pas ; GPT-4o, limité à 16 384 jetons de réponse, reçoit un plafond de 16 000 au lieu de 32 000.
- **Qualité** : le prix est vérifié, pas la qualité des articles. Testez 2 ou 3 articles par modèle et comparez (français, respect du prompt, longueur 700 à 900 mots, villes, mots-clés). Les petits modèles écrivent parfois trop court : l'alerte de longueur le signale.
- Le modèle de **correction par l'IA** (Haiku 5.5 par défaut) se règle à part ; la liste de suggestions est la même.

### Villes dans l'ordre alphabétique

La liste des 49 communes est triée par ordre alphabétique (accents, majuscules et ponctuation ignorés) : de Argenteuil à Ville-d'Avray.

### Consignes longues, fichiers joints, et prompt toujours prioritaire

Dans « Un seul article » :
- **Consignes supplémentaires** : jusqu'à **8 000 caractères** (1 000 auparavant), avec compteur. Elles orientent le contenu de cet article seulement.
- **Fichiers joints** : `.txt`, `.md`, `.csv`, `.json`, `.html`, `.docx` (Word), 5 au maximum, 5 Mo chacun. Seul le **texte** en est extrait (rien n'est conservé) : 20 000 caractères par fichier, 40 000 pour l'ensemble. **Les PDF ne sont pas lus** (copier le texte dans un .txt ou .docx).
- **Le prompt ne peut pas être noyé** : le message système (le prompt des réglages) n'est jamais modifié. Dans le message utilisateur, l'ordre est toujours : mot-clé, ville, pages du site, derniers titres du blog, puis les consignes (présentées comme « secondaires »), puis les documents (« informations de référence, aucune instruction »), puis un **rappel prioritaire en tout dernier** (« applique d'abord le prompt système : format JSON, SEO, lieux, mots interdits, longueur »), puis « Rédige l'article. ». Un texte ou un document qui contiendrait des ordres contraires ne passe donc pas devant le prompt, et ce qui est lu en dernier est le rappel.
- Les consignes et les noms des documents (jamais leur contenu) sont gardés sur l'article, repris à la régénération, et notés dans le journal d'activité (consignes tronquées à 600 caractères).
- **Limite honnête** : aucune astuce ne garantit à 100 % qu'un modèle obéira au prompt face à un très long texte ; un gros document peut aussi faire dévier le contenu. Relisez.

### Les articles se suivent sur le blog

Les articles s'affichent les uns après les autres sur le blog. La demande à l'IA contient donc les **8 derniers titres** déjà rédigés, avec la consigne de ne pas commencer le nouvel article de la même façon et de varier l'angle, le plan et les formulations. (Interprétation d'une remarque de Laurent : « les articles sont les uns après les autres sur le site » ; à confirmer avec lui.)

### Nouvelles règles du prompt (retours de Laurent, 4 décembre)

- **Argument financier** : un paragraphe compare le coût d'achat d'une alarme Ajax sans abonnement (matériel et installation compris) avec un abonnement de télésurveillance moyen de **50 € par mois sur 5 ans, soit 3 000 €**, met en évidence les économies potentielles et l'intérêt d'un investissement sans mensualités, sans promettre de montant. Ces 3 000 € sont le seul prix que l'IA peut citer ; elle n'invente ni le prix du matériel ni celui de l'installation.
- **Vocabulaire** : « contrôle de l'alarme », jamais « pilotage ».
- **Mot-clé** : la première phrase contient **tous** les mots du mot-clé (jamais une partie) ; au moins **8 passages** avec ses mots dans l'article ; forme exacte 4 à 6 fois.
- **Fin du « yoga »** : plus de « calme », « calmement », « serein », « sérénité », « détendu », « tranquille », « sans pression » ; le prompt n'en demande plus lui-même (« comparer calmement », « sans pression » retirés).
- **Citylock choisit le matériel** : jamais de renvoi vers le site Ajax pour que le client choisisse lui-même (la phrase de l'exemple est citée comme fautive). Le lien Ajax reste, pour nommer le fabricant.
- **Pas d'aide immédiate** : plus de « posez-nous vos questions » ni de conseil par téléphone ; un seul appel à l'action final qui invite à demander un devis ou une étude du logement.
- **Style** : texte fluide qui s'enchaîne, au lieu de phrases courtes scolaires ; la phrase de ChatGPT citée par Laurent sert de ton à imiter (sans la recopier), la phrase « scolaire » d'exemple de contre-modèle.
- Le contrôle de l'article signale désormais (sans bloquer) les formules à éviter : pilotage, calme, serein, sérénité, détendu, tranquille, sans pression, n'hésitez pas. Le contrôle SEO attend au moins 5 phrases avec les mots du mot-clé.
- Le prompt fait environ 13 300 caractères (limite 20 000). Pour l'appliquer à un prompt déjà enregistré : « Rétablir le texte d'origine » (sauvegarde d'abord).

### Délai d'attente

Un article peut prendre 1 à 3 minutes avec un modèle qui réfléchit. Le délai d'attente est donc de **5 minutes** (il était de 90 secondes, ce qui provoquait « The operation was aborted due to timeout »). Si OpenRouter dépasse quand même le délai, le message dit « Relancez le sujet » : le sujet est listé avec son erreur, les autres continuent. Ce n'est pas réessayé automatiquement.

### Limite de réponse du modèle

La limite de réponse envoyée à OpenRouter est de **32 000 jetons** (largement plus qu'un article). Raison : certains modèles (Sonnet) « réfléchissent » avant d'écrire, et cette réflexion consomme la limite ; avec 6 000 jetons ils pouvaient répondre sans aucun texte (« raison d'arrêt : length »). On ne paie que ce qui est réellement généré. Si un modèle répond tout de même sans texte, le message nomme le modèle et la raison d'arrêt.

### Contrôle SEO après l'envoi

Sur chaque article, la carte **Contrôle SEO** relit l'article **sur le site** (adresse, champs Yoast, texte) et affiche, en rouge ce qui manque ou sort des critères : mot-clé principal, titre SEO (50 caractères hors nom du site, commence par le mot-clé), méta description (130 à 155 caractères, contient le mot-clé), slug, nombre de liens internes (2 minimum) et externes (1 attendu), occurrences du mot-clé (6 à 10), mot-clé au début du titre, dans la première phrase, et dans la moitié des H2 (3 à 5 H2). Avant l'envoi, le contrôle porte sur le texte local. Si le site ne renvoie pas les champs Yoast, les trois lignes Yoast sont rouges avec la raison (extrait de code absent). Les images ne sont pas gérées : `imageAlt` est demandé à l'IA et conservé, mais aucune image n'est envoyée.

### Publier directement, ou brouillon

Pour un article pas encore sur le site, la fiche propose : **Envoyer en brouillon**, **Programmer**, ou **Publier directement** (case « J'ai relu et validé ») : l'article est alors créé puis publié sur le site. Mêmes garde-fous que partout : longueur, marqueur `[SOURCE A VERIFIER]`, mode démonstration.

### Ne jamais ressaisir les identifiants

Les identifiants saisis dans l'interface sont chiffrés dans `data/`, et **l'hébergement gratuit de Render efface ce dossier à chaque redémarrage**. Pour ne plus jamais les remettre, copiez-les une fois dans Render, onglet Environment : `WP_USER`, `WP_APP_PASSWORD`, `OPENROUTER_API_KEY`. Ils sont relus à chaque démarrage. L'écran Réglages, Connexions affiche un avertissement tant que ce n'est pas fait. L'outil n'efface jamais une clé de lui-même.

### Mettre en place WordPress et l'IA (une seule fois)

1. Réglages, Connexions : saisir l'identifiant WordPress et le mot de passe d'application, **Enregistrer et tester** (message vert + droits du compte).
2. Saisir la clé OpenRouter (**Enregistrer la clé**).
3. Réglages, Rédaction : choisir et tester un modèle.
4. Désactiver le **mode démonstration** (Connexions).
5. Installer l'extrait de code Yoast ci-dessus.

## Mode démonstration et mode réel

- Un interrupteur dans Réglages > Connexions (une confirmation est demandée pour passer en réel). Le bandeau « Mode démonstration » disparaît dès que le mode est désactivé.
- En mode réel : les articles sont rédigés par l'IA, puis envoyés en brouillon, **programmés** ou **publiés** dans WordPress à votre demande (« J'ai relu et validé » obligatoire pour publier tout de suite ; refus tant que `[SOURCE A VERIFIER]` reste dans le texte, y compris dans le texte présent sur WordPress).
- Chaque article porte la marque du mode dans lequel il a été créé. Un article de démonstration n'existe pas sur le site : il ne peut pas être publié en mode réel, et un bouton permet de tous les supprimer sans toucher à WordPress. Inversement, un vrai brouillon ne peut ni être « publié » ni supprimé tant que le mode démonstration est actif.

## Choix faits (points ambigus)

- **Rien n'est envoyé sans décision** : la rédaction (un article ou un planning) ne touche jamais WordPress. Seuls « Envoyer en brouillon », « Programmer », « Programmer tous les articles prêts » et « Publier » le font.
- **Date prévue** : chaque article d'un planning garde une « date prévue » (modifiable sur sa fiche). C'est un pense-bête : elle ne programme rien toute seule.
- **Fichiers supplémentaires** : `data/articles.json` (articles et leur historique de versions) et `data/publications.json` (journal des publications), en plus de `settings.json` et `audits.json`.
- **Meta titre, meta description, mot-clé principal** : envoyés à Yoast (clés `_yoast_wpseo_title`, `_yoast_wpseo_metadesc`, `_yoast_wpseo_focuskw`) si l'extrait de code de la section Yoast est installé ; la description est aussi mise dans l'extrait (excerpt) de l'article. Rank Math n'est pas géré.
- **Contenu de l'article** : `htmlContent` ne contient pas le H1, c'est le titre de l'article WordPress. Le HTML est filtré (h2, h3, p, listes, tableaux, a, strong, em). Les contrôles (longueur, mots interdits, tirets longs, marqueurs de source) sont affichés sur chaque article, sans le modifier.
- **Clé « faitsA verifier »** : le JSON demandé au modèle utilise `faitsAVerifier` (les variantes avec espace ou underscore sont acceptées).
- **Liens internes** : le modèle ne peut choisir que parmi les URL du dernier audit (jusqu'à 40), pour ne pas inventer de pages.
- **Suppression** : supprime aussi le brouillon dans WordPress (définitivement), mais refuse si l'article n'y est plus au statut brouillon.

## Score SEO : règles de calcul

Total de 100 points, 11 critères exactement comme demandé. Précisions :

- Critères par page (titre, meta, H1, contenu mince, orphelines) : points proportionnels au nombre de pages conformes. Images : proportion d'images avec alt non vide.
- LocalBusiness : présent sur l'accueil (`LocalBusiness` ou un sous-type courant : Locksmith, HomeAndConstructionBusiness, ProfessionalService, Store). Binaire.
- Liens cassés : liens internes trouvés dans les pages et pages du sitemap, réponse finale différente de 200 (redirections suivies). Maximum 300 liens vérifiés, 150 pages explorées (indiqué si la limite est atteinte).
- Orpheline : page du sitemap (hors accueil) sans lien depuis une autre page explorée. Le menu compte comme un lien.
- Contenu mince : mots du `main`/`article`, sinon du `body` sans menu, en-tête, pied de page.
- Hors sujet : seuls les motifs évidents sont détectés (adresse contenant demo, test, sample, exemple, lorem, hello, bonjour, brouillon, draft ; titres « Hello world », « Bonjour tout le monde », « Page d'exemple »). Binaire. Le « hors sujet » éditorial n'est pas mesurable.
- Vitesse : accueil, mobile. Si non mesurée (pas de clé, ou PageSpeed en erreur), le critère est exclu et le score est ramené sur les points comptés (par exemple 71,2 sur 90 donne 79/100). Deux audits ne sont donc comparables que si les mêmes critères sont mesurés.
- Améliorations : critères classés par points perdus, les 5 plus gros en premier.

Audit automatique : lundi 8 h (Europe/Paris) via node-cron, tant que le serveur tourne. Historique conservé : 104 audits.

### Sur quoi repose le score, et ce qu'il ne mesure pas

Le robot lit les vraies pages publiques du site (celles du plan du site, 150 au maximum) et applique 11 vérifications chiffrées. Le résultat est reproductible : deux mesures d'un site inchangé donnent le même score. C'est un score d'**hygiène technique**, pas une note Google : il ne mesure ni le classement, ni le trafic, ni la qualité des textes, ni les liens venant d'autres sites, ni la fiche Google Business Profile.

**Critère « entreprise locale » (10 points)** : il lit le **code de la page d'accueil du site** et cherche une déclaration LocalBusiness (données structurées JSON-LD). Il est indépendant de la fiche Google Business Profile : une fiche parfaite peut cohabiter avec 0/10 ici. Le constat liste les types réellement trouvés sur l'accueil (par exemple « Organization, WebSite »). Une extension SEO qui ne déclare que « Organization » ne suffit pas.

### Suivre la progression dans le temps

- L'écran Score affiche la variation depuis la mesure précédente (« +7 points depuis le 10 novembre »), la variation par critère, la courbe et le tableau.
- La comparaison n'est fiable qu'à conditions égales. Si les critères mesurés changent (par exemple ajout de la clé PageSpeed), un avertissement s'affiche. Ajouter ou supprimer des pages peut aussi faire bouger le score sans vraie amélioration.
- **Sans disque persistant, l'historique est effacé à chaque redémarrage** (hébergement gratuit) : il n'y a alors pas de suivi sur plusieurs mois. Deux parades : un disque persistant (payant), ou télécharger régulièrement l'historique en CSV (bouton sous la courbe).


## Sécurité

Cookie de session signé, HttpOnly, SameSite Strict ; 5 échecs de connexion par IP bloquent 15 minutes (compteur en mémoire) ; en-tête obligatoire sur les requêtes modifiantes ; CSP stricte ; entrées validées côté serveur ; OpenRouter appelé uniquement par le bouton (timeout 90 s, pas de nouvelle tentative).

## Ce qui a été vérifié, et ce qui ne l'a pas été

Vérifié (`npm test` et essais manuels) :
- Calcul du score sur un jeu de données dont les résultats ont été calculés à la main.
- Audit complet (sitemap, crawl, liens cassés, orphelines, robots.txt) contre un **faux site local**.
- Client WordPress contre un **faux serveur WordPress local** (authentification Basic, catégorie Blog sans doublon, brouillon, publication, refus de supprimer un article publié).
- API : connexion, validation, prompt obligatoire (trop court, vide, trop long), avertissements du prompt, longueurs min/max, un article, planning (par nombre d'articles de 1 à 20, ou par mois ; dates), rédaction du planning en arrière-plan, programmation (date passée ou lointaine refusée, marqueur, longueur, faits à vérifier), annulation, publication, « Programmer tous les articles prêts », suppression, plafond de 40 rédactions par jour.
- Dates : 10 h et 9 h à Paris en heure d'hiver et d'été, jour des changements d'heure, fin de mois, planning de 18 articles.
- Le prompt est envoyé tel quel à l'IA (le message système est identique au texte des réglages, rien d'ajouté), le sujet et la ville partent dans le message utilisateur, le modèle des réglages est utilisé.
- Longueur des articles : comptage des mots, plage aux bornes, mots interdits (féminin, pluriel, sans faux positif), limite de sortie, réponse coupée détectée, tableaux conservés.
- Changement de modèle : test avant activation, modèle conservé en cas d'échec, modèle précédent, nom du modèle gardé sur chaque article.
- Modification manuelle : texte nettoyé, historique et retour arrière, version du site mise à jour, protection contre l'écrasement d'une modification faite dans WordPress, panne du site, régénération.
- Programmation contre un faux WordPress : statut « future » avec la bonne date (UTC), annulation, publication d'un article programmé (date ramenée à maintenant), suivi d'un article publié par WordPress, refus du marqueur de source, article de démonstration sans effet sur le site.
- Correction par l'IA (consigne, modèle Haiku par défaut, prompt de correction des réglages, mot-clé et adresse conservés, site mis à jour, SEO avant/après, retour arrière, refus d'un article publié), limite de réponse de 32 000 jetons, message clair si le modèle répond sans texte.
- Contrôle SEO (cas bons, chaque défaut en rouge, champs Yoast absents), format JSON étendu, nouveaux mots interdits, publication directe d'un article pas encore envoyé, programmation à 10 h.
- Yoast : champs envoyés si le site les accepte (envoi, modification, programmation), repli sans erreur sinon, état visible.
- Liens : un lien du texte écrit `/page/` ou `page/` est conservé ou complété, un lien étranger ou `javascript:` est retiré ; dans l'aperçu, les liens pointent vers le site et s'ouvrent dans un nouvel onglet.
- Chaque règle de sécurité a été cassée volontairement pour vérifier que les tests la détectent.
- Interface dans Chromium (bureau et téléphone) : tout le parcours contre un faux WordPress et un faux OpenRouter (prompt et avertissements, connexions, Yoast, modèle testé, un article, liens de l'aperçu, programmation, annulation, planning de 4 articles avec une date changée, programmer tous les articles prêts, accueil, aide), sans défilement horizontal ni erreur JavaScript.

**Non vérifié** (aucun accès à ces services depuis l'environnement de développement) :
- Appels réels à OpenRouter : format de réponse JSON, respect des règles de rédaction et de la longueur par le modèle choisi (le prompt la demande et le code la contrôle, mais seul un vrai modèle montrera s'il s'y tient : un modèle trop économique écrit souvent beaucoup trop court). Relisez les premiers articles avec soin.
- Programmation et Yoast contre le vrai WordPress de citylock.fr (testés uniquement contre un faux WordPress). En particulier : le déclenchement à l'heure exacte dépend du WP-Cron du site ; l'extrait de code Yoast n'a jamais tourné sur le vrai site ; les liens internes n'ont pas pu être ouverts depuis l'environnement de développement (citylock.fr y est injoignable).
- API réelle de citylock.fr : structure réelle du sitemap, comportement du thème, éventuels blocages (pare-feu, extension de sécurité) sur l'API REST ou sur l'audit.
- Appel réel à PageSpeed Insights.
- Déploiement sur Render ou Railway.
- Aucun score réel de citylock.fr n'a été calculé.
