# Scan des genres sur GitHub Actions

Le scan s'exécute sur un runner GitHub, sans garder Reliure ouvert sur le téléphone ou dans le navigateur. Il est **manuel uniquement** : le workflow ne contient aucun déclencheur périodique ni déclencheur à chaque publication de code.

## Préparation unique : autoriser GitHub à accéder à Google Sheets

L'accès utilise Workload Identity Federation. Cela évite de stocker une clé privée de compte de service dans GitHub.

### 1. Créer l'accès technique Google

Utiliser exclusivement le projet Google Cloud **Reliure** : ID `reliure-518615`, numéro `633224297567`. Ne jamais choisir le projet Comfy Google sheet (`forward-walker-494022-f3`). L'identité de service est indépendante de la connexion Google utilisée par la version navigateur de Reliure.

Le plus simple est d'utiliser **Google Cloud Console → Cloud Shell** : gcloud y est déjà disponible et connecté au projet sélectionné. Le compte doit pouvoir créer un compte de service et gérer les pools d'identité ; la documentation Google cite notamment le rôle Workload Identity Pool Admin pour cette configuration. Si GitHub CLI (gh) est installé et connecté, le script ajoute automatiquement les variables au dépôt ; sinon, il affiche leurs valeurs pour une saisie manuelle. <https://cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines>

    git clone https://github.com/hugojacquet-cloud/Reliure.git
    cd Reliure
    bash scripts/setup-gcp-wif.sh reliure-518615 hugojacquet-cloud/Reliure

Le compte Google utilisé doit pouvoir activer les API, créer un compte de service et configurer Workload Identity Federation dans ce projet.

Le script active Google Sheets et Google Books, crée/vérifie le compte de service `reliure-github-sheets@reliure-518615.iam.gserviceaccount.com`, utilise le pool `github-reliure-v2` et le provider `github-actions`, puis limite l'identité fédérée au dépôt hugojacquet-cloud/Reliure et à la branche main. Il refuse tout autre projet et vérifie aussi le numéro `633224297567`. Il configure automatiquement les deux variables GitHub si gh est connecté au bon dépôt.

Sans GitHub CLI, ajouter manuellement dans le dépôt :

**Settings → Secrets and variables → Actions → Variables**

- GCP_WORKLOAD_IDENTITY_PROVIDER : ressource complète affichée par le script.
- GCP_SERVICE_ACCOUNT : adresse e-mail du compte de service affichée par le script.

### 2. Partager le classeur avec le compte de service

Dans Google Sheets, partager le classeur Reliure avec l'adresse e-mail du compte de service créée à l'étape précédente, en rôle **Éditeur**.

C'est une autorisation distincte des rôles IAM du projet Google Cloud : le partage direct du document est nécessaire pour donner accès à cette feuille.

### 3. Sources facultatives

- **BnF** : activée par défaut.
- **Google Books** : activée automatiquement si le secret GitHub `GOOGLE_BOOKS_API_KEYS` est présent. Ajouter les cinq clés API dans un seul secret, une par ligne, dans **Settings → Secrets and variables → Actions → Secrets**. Le moteur essaie les clés successivement. Lorsqu'une clé renvoie un quota journalier épuisé, elle est mise de côté ; si les cinq projets ont épuisé leur quota journalier, Google Books est désactivé pour le reste de l'exécution et BnF / Open Library continuent. L’ancien secret `GOOGLE_BOOKS_API_KEY` reste accepté comme solution de repli par le workflow si le nouveau secret est absent.
- **Open Library** : désactivée par défaut. Sa documentation déconseille les centaines de requêtes individuelles en traitement de masse. Ne l'activer que pour un lot limité, avec un e-mail de contact renseigné dans le secret GitHub OPENLIBRARY_CONTACT_EMAIL. Le scan applique une temporisation et identifie l'application dans les requêtes.

### Langue originale de l’œuvre

La catégorie de langue ne reprend plus la langue de l’édition ISBN. Elle est établie uniquement à partir de la zone UNIMARC 101 de la BnF :
- indicateur 1 = 0 : langue du texte original en sous-zone `$a` ;
- indicateur 1 = 1 (traduction) ou 2 (ouvrage contenant des traductions) : langue de l’œuvre originale en sous-zone `$c`.

La langue renvoyée par Google Books ou Open Library pour une édition n’est pas utilisée pour classer le livre. Si la BnF ne fournit pas une langue originale unique et explicite, aucune catégorie de langue n’est ajoutée. Cela évite de classer une traduction française ou espagnole comme langue d’origine.

### Thèmes personnalisés dans l’application

Dans la fiche d’un livre, les genres et thèmes se choisissent désormais dans une liste repliable à cases à cocher. Elle rassemble la taxonomie standard et les thèmes déjà présents dans le catalogue. Le bouton « Ajouter » permet d’ajouter un thème personnalisé au livre ; ces thèmes sont ensuite proposés dans le sélecteur et les filtres tant qu’au moins un livre les utilise. Les thèmes personnalisés sont conservés par les scans automatiques, même lorsque les sources externes ne les renvoient pas.

Les libellés sont harmonisés vers une taxonomie française et hiérarchique. Les genres et thèmes sont organisés en catégories principales et sous-catégories : par exemple, « 1939–1945 », « 1800–1815 », « Guerres napoléoniennes » et « Guerre mondiale » sont rattachés à « Histoire ». « Arthurian romances » devient « Légende arthurienne », rattachée à « Contes et légendes ». « Nouvelles » reste un thème distinct rattaché à « Fiction ». Les sous-catégories entraînent automatiquement l'ajout de leur catégorie parente, ce qui permet de retrouver tous les livres d'une catégorie en filtrant sur celle-ci. Les langues restent des métadonnées séparées des genres. Les thèmes personnalisés non reconnus restent inchangés.

### Gérer la taxonomie depuis l'application

Dans « Ma bibliothèque », le panneau « Genres et caractéristiques » est replié par défaut. Une fois ouvert, les catégories principales se déploient pour afficher leurs sous-catégories. Le bouton **Gérer les genres** ouvre le gestionnaire :
- chaque libellé peut être renommé ;
- chaque sous-catégorie peut être déplacée vers un autre genre principal ou devenir une catégorie indépendante ;
- de nouveaux genres et sous-genres peuvent être ajoutés ;
- une modification de libellé est propagée aux livres déjà enregistrés.

La configuration est partagée dans l'onglet « Reliure - Données », sous la clé `__genre_taxonomy_v1`. Le gestionnaire réécrit les champs de genre en colonnes D, U et W des onglets « Bibliothèque » et « A TRIER ». Il conserve les autres données de chaque livre. La configuration partagée est ensuite relue par le script GitHub Actions au démarrage : les futurs scans respectent les renommages et les parentés définis dans l'application. Connecter Google Sheets est nécessaire pour modifier la taxonomie.

### Marqueur de scan : ne traiter que les nouveaux livres

Le marqueur individuel est conservé dans la colonne **AP** des onglets « Bibliothèque » et « A TRIER ». Cette colonne est créée automatiquement si nécessaire, avec l'en-tête « Scan genres effectué », puis masquée. La valeur TRUE signifie que le livre a déjà été traité par un scan des genres.

Après le déploiement de cette version, la première initialisation se fait une seule fois dans Reliure :
1. Connecter Google Sheets.
2. Ouvrir **Entretien de la bibliothèque** → **1. Reclassifier tous les genres**.
3. Cliquer sur **Marquer tous les livres actuels comme déjà scannés** et confirmer.

Cette action ne lance aucune recherche : elle marque simplement les livres déjà couverts par le scan global effectué précédemment. Elle est proposée une seule fois et sa validation est partagée entre les comptes Reliure.

Ensuite :
- les livres ajoutés à la bibliothèque ont une cellule AP vide ;
- les scans lancés depuis l'application ou GitHub Actions ne sélectionnent que les livres sans marqueur ;
- un livre est marqué après une recherche terminée sans erreur technique, même si aucune notice bibliographique n'a été trouvée ;
- un livre dont la recherche a rencontré une erreur technique reste sans marqueur et sera automatiquement proposé au prochain scan ;
- un scan limité par « Nombre maximal » marque chaque lot au fur et à mesure ; le lancement suivant continue donc sur les livres toujours sans marqueur.

Le marqueur est indépendant du point de reprise technique : AP est la référence pour savoir quels livres ont déjà été analysés. Une simulation GitHub ne modifie ni les genres ni les marqueurs.

Pour relancer un scan global volontairement, afficher la colonne masquée AP dans les deux onglets, effacer les valeurs de AP2 vers le bas **sans supprimer l'en-tête AP1**, puis remasquer la colonne. Le prochain scan reprendra alors tous les livres.

Le runner installe automatiquement la bibliothèque officielle `google-auth-library` et utilise le fichier WIF créé par l'étape d'authentification GitHub. Aucun Google Cloud CLI n'est nécessaire pendant le scan.

Aucune clé de compte de service ni aucun jeton Google utilisateur ne doivent être ajoutés au dépôt.

## Lancer le scan à la demande

1. Ouvrir https://github.com/hugojacquet-cloud/Reliure/actions
2. Choisir **Scan des genres Reliure** dans la colonne de gauche.
3. Cliquer sur **Run workflow** et sélectionner la branche main.
4. Régler les paramètres puis lancer le workflow.

Paramètres :

| Paramètre | Valeur |
|---|---|
| Position de départ | 0 sélectionne tous les livres sans marqueur ; une valeur positive définit la position dans cette liste. Les livres précédents sont marqués comme déjà traités. |
| Nombre maximal | 0 traite tous les livres sans marqueur restants ; une valeur positive limite cette exécution. |
| Simulation | Activée par défaut : aucune écriture dans Sheets. |
| Open Library | Désactivé par défaut. |

Pour un premier essai prudent : position 0, maximum 20, simulation activée. Ensuite, relancer en désactivant la simulation. Laisser la position à 0 pour traiter tous les livres sans marqueur. Les erreurs techniques restent automatiquement non marquées et seront reprises au lancement suivant.

## Progression, sécurité et reprise

- Le marqueur AP est la référence principale pour savoir quels livres ont été analysés. Le point technique de reprise dans « Reliure - Données » sert surtout à conserver les mises à jour temporaires du scan navigateur et les détails de session.
- Les livres sont identifiés par leur ID Reliure, pas uniquement par leur numéro de ligne.
- Les mises à jour des livres sont envoyées par lots ; le point de reprise n'avance qu'après l'enregistrement du lot dans Sheets.
- Une interruption peut faire recalculer le dernier lot, mais ne doit pas faire sauter les livres.
- Le scan écrit le genre principal en D et U, la liste normalisée des genres en W, l'ID manquant en Q et le marqueur AP uniquement lorsque la recherche est terminée sans erreur technique. Les autres colonnes ne sont pas modifiées.
- Les journaux GitHub n'affichent ni titres, ni auteurs, ni ISBN.
- Le compteur « Erreurs techniques » indique le nombre de livres ayant rencontré au moins une erreur de source pendant cette exécution. « Sans notice vérifiée » indique les livres pour lesquels au moins une source a répondu, mais aucune notice n'a été validée. Les détails d'erreur sont conservés dans le checkpoint, associés à l'identifiant interne et à la position du livre, sans métadonnées bibliographiques. Pour un point de reprise déjà existant, le compteur « Sans notice vérifiée » ne peut pas être reconstitué pour les livres traités avant cette mise à jour : il ne comptabilise que les résultats observés ensuite.
- Le verrou GitHub empêche deux scans serveur de tourner en parallèle. Ne pas lancer simultanément le scan navigateur et le scan GitHub.
- Le job GitHub est limité à six heures. Le script s'arrête environ 25 minutes avant cette limite, sauvegarde son point de reprise et attend un nouveau lancement manuel.

Après un scan complet, tous les livres traités portent le marqueur AP. Pour un recalcul intégral volontaire, effacer les marqueurs AP2:AP des deux onglets comme indiqué plus haut ; ne pas utiliser la position de départ 1, qui marque volontairement les premiers livres comme déjà traités.

## Diagnostic

- **Variables Google absentes** : refaire le script de configuration ou renseigner les deux variables de dépôt.
- **403 sur Google Sheets** : vérifier que le classeur est partagé avec le compte de service en Éditeur.
- **Erreur Workload Identity** : vérifier le provider, la condition sur le dépôt et la branche main, ainsi que les permissions id-token: write.
- **Erreur technique sur une source** : le livre reste sans marqueur AP et sera automatiquement repris au prochain lancement.
- **Scan interrompu** : relancer le même workflow avec position 0 ; il utilisera le point de reprise enregistré.

Le workflow est volontairement déclenché uniquement depuis l'onglet Actions. Aucun lancement nocturne ou périodique n'est programmé.
