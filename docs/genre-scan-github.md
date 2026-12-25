# Scan des genres sur GitHub Actions

Le scan s'exécute sur un runner GitHub, sans garder Reliure ouvert sur le téléphone ou dans le navigateur. Il est **manuel uniquement** : le workflow ne contient aucun déclencheur périodique ni déclencheur à chaque publication de code.

## Préparation unique : autoriser GitHub à accéder à Google Sheets

L'accès utilise Workload Identity Federation. Cela évite de stocker une clé privée de compte de service dans GitHub.

### 1. Créer l'accès technique Google

Dans Google Cloud, choisir un projet existant ou en créer un. L'identité de service est indépendante de la connexion Google utilisée par la version navigateur de Reliure.

Le plus simple est d'utiliser **Google Cloud Console → Cloud Shell** : gcloud y est déjà disponible et connecté au projet sélectionné. Le compte doit pouvoir créer un compte de service et gérer les pools d'identité ; la documentation Google cite notamment le rôle Workload Identity Pool Admin pour cette configuration. Si GitHub CLI (gh) est installé et connecté, le script ajoute automatiquement les variables au dépôt ; sinon, il affiche leurs valeurs pour une saisie manuelle. <https://cloud.google.com/iam/docs/workload-identity-federation-with-deployment-pipelines>

    git clone https://github.com/hugojacquet-cloud/Reliure.git
    cd Reliure
    bash scripts/setup-gcp-wif.sh ID_DU_PROJET_GOOGLE hugojacquet-cloud/Reliure

Le compte Google utilisé doit pouvoir activer les API, créer un compte de service et configurer Workload Identity Federation dans ce projet.

Le script active l'API Google Sheets, crée le compte de service et limite l'identité fédérée au dépôt hugojacquet-cloud/Reliure et à la branche main. Il configure automatiquement les deux variables GitHub si gh est connecté au bon dépôt.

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
| Position de départ | 0 reprend le point cloud existant ; 1 recommence au premier livre ; une autre valeur définit la prochaine position. |
| Nombre maximal | 0 traite tous les livres restants ; une valeur positive limite cette exécution. |
| Simulation | Activée par défaut : aucune écriture dans Sheets. |
| Reprendre les erreurs | Réintègre les livres en erreur technique ou sans notice vérifiée. |
| Open Library | Désactivé par défaut. |

Pour un premier essai prudent : position 1, maximum 20, simulation activée. Ensuite, relancer en désactivant la simulation. Pour poursuivre le catalogue sans revenir au début, laisser la position à 0.

## Progression, sécurité et reprise

- Le point de reprise est enregistré dans l'onglet technique Reliure - Données, avec la même clé que le scan navigateur ( __genre_scan_checkpoint_v4 ). Si le JSON dépasse 40 000 caractères, il est réparti sur plusieurs lignes (clé principale puis suffixes `_part_1`, `_part_2`, etc.) et reconstitué automatiquement par le scan serveur et l'application.
- Les livres sont identifiés par leur ID Reliure, pas uniquement par leur numéro de ligne.
- Les mises à jour des livres sont envoyées par lots ; le point de reprise n'avance qu'après l'enregistrement du lot dans Sheets.
- Une interruption peut faire recalculer le dernier lot, mais ne doit pas faire sauter les livres.
- Le scan écrit uniquement le genre principal en colonne D, l'ID manquant en Q, le genre principal en U et la liste normalisée des genres en W. Les autres colonnes ne sont pas modifiées.
- Les journaux GitHub n'affichent ni titres, ni auteurs, ni ISBN.
- Le compteur « Erreurs techniques » indique le nombre de livres ayant rencontré au moins une erreur de source pendant cette exécution. « Sans notice vérifiée » indique les livres pour lesquels au moins une source a répondu, mais aucune notice n'a été validée. Les détails d'erreur sont conservés dans le checkpoint, associés à l'identifiant interne et à la position du livre, sans métadonnées bibliographiques. Pour un point de reprise déjà existant, le compteur « Sans notice vérifiée » ne peut pas être reconstitué pour les livres traités avant cette mise à jour : il ne comptabilise que les résultats observés ensuite.
- Le verrou GitHub empêche deux scans serveur de tourner en parallèle. Ne pas lancer simultanément le scan navigateur et le scan GitHub.
- Le job GitHub est limité à six heures. Le script s'arrête environ 25 minutes avant cette limite, sauvegarde son point de reprise et attend un nouveau lancement manuel.

Après un scan complet, la progression est conservée à l'état terminé. Pour tout recalcul intégral volontaire, définir la position de départ à 1.

## Diagnostic

- **Variables Google absentes** : refaire le script de configuration ou renseigner les deux variables de dépôt.
- **403 sur Google Sheets** : vérifier que le classeur est partagé avec le compte de service en Éditeur.
- **Erreur Workload Identity** : vérifier le provider, la condition sur le dépôt et la branche main, ainsi que les permissions id-token: write.
- **BnF indisponible** : le lot est marqué en erreur et pourra être repris avec « Reprendre les erreurs ».
- **Scan interrompu** : relancer le même workflow avec position 0 ; il utilisera le point de reprise enregistré.

Le workflow est volontairement déclenché uniquement depuis l'onglet Actions. Aucun lancement nocturne ou périodique n'est programmé.
