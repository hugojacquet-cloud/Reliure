# Google Cloud — configuration officielle de Reliure

Ce document fixe les ressources Google autorisées pour Reliure. Toutes les ressources Google propres à l'application doivent appartenir au projet **Reliure** :

- ID : **reliure-518615**
- Numéro : **633224297567**

Le projet **Comfy Google sheet** (ID `forward-walker-494022-f3`, numéro `321621199281`) est indépendant. Il ne doit être référencé ni par l'application Reliure, ni par ses workflows GitHub.

## 1. Architecture cible

| Fonction | Ressource cible |
|---|---|
| Application OAuth navigateur | Client Web créé dans le projet Reliure |
| Consentement OAuth | Google Auth Platform du projet Reliure |
| Accès utilisateur à Google Sheets | OAuth avec la portée spreadsheets |
| Accès automatisé GitHub Actions | Workload Identity Federation du projet Reliure |
| Compte de service GitHub | reliure-github-sheets@reliure-518615.iam.gserviceaccount.com |
| Pool WIF | github-reliure-v2 |
| Provider WIF | github-actions |
| Google Books | API activée et clés API créées dans le projet Reliure |
| Classeur | ID 1UP7IRpCP5YMMM1rmhXBl25dFwCPftAE3LOm6fXnWH0Q |

## 2. OAuth de l'application web

Ouvrir [Google Auth Platform — Reliure](https://console.cloud.google.com/auth/overview?project=reliure-518615) et vérifier que le projet sélectionné est bien Reliure.

### Branding / Présentation

Configurer :
- Nom de l'application : **Reliure**
- Adresse e-mail d'assistance : ton compte Google
- Adresse de contact développeur : ton adresse de contact
- Audience : **Externe**, pour autoriser le compte Gmail de ta compagne.

### Audience

Tant que l'application reste en test, ajouter explicitement les comptes autorisés dans **Utilisateurs tests** : ton compte Google et celui de ta compagne. Cela permet un usage privé limité sans demander la validation publique de Google.

### Accès aux données

Déclarer la portée Google Sheets utilisée par le code :

    https://www.googleapis.com/auth/spreadsheets

L'application demande aussi les portées standards openid, email et profile pour identifier le compte connecté.

### Client OAuth

Dans **Clients > Créer un client**, choisir **Application Web** :
- Nom : **Reliure — GitHub Pages**
- Origines JavaScript autorisées : `https://hugojacquet-cloud.github.io`
- URI de redirection autorisées : aucune à ajouter pour le flux JavaScript actuel de Reliure, qui utilise Google Identity Services et initTokenClient.

Copier uniquement l'**ID client** se terminant par `.apps.googleusercontent.com`. Ne jamais mettre de secret client dans le code navigateur. Une fois cet ID créé dans Reliure, il faudra remplacer l'ancien ID dans CONFIG.GOOGLE_CLIENT_ID du fichier index.html, puis publier une nouvelle version du cache PWA.

Documentation officielle : [OAuth côté client JavaScript](https://developers.google.com/identity/protocols/oauth2/javascript-implicit-flow?hl=fr).

## 3. API Google Books et clés API

Activer [Google Books API dans le projet Reliure](https://console.cloud.google.com/apis/library/books.googleapis.com?project=reliure-518615).

Créer les clés exclusivement dans [API et services > Identifiants — projet Reliure](https://console.cloud.google.com/apis/credentials?project=reliure-518615). Prévoir deux clés, toutes deux rattachées au projet Reliure :

1. **Clé navigateur Reliure** : restriction d'application Sites Web, référent `https://hugojacquet-cloud.github.io/*`, restriction API à Google Books API. La saisir dans les réglages Google Books de Reliure sur chaque appareil utilisé.
2. **Clé GitHub Actions** : restriction API à Google Books API, sans restriction de référent HTTP puisque les appels viennent des runners GitHub. La stocker uniquement dans GitHub > Settings > Secrets and variables > Actions sous `GOOGLE_BOOKS_API_KEYS`.

Ne pas réutiliser de clé issue d'un autre projet. Ne jamais coller de clé dans le dépôt ou dans une conversation. Les clés d'un même projet partagent le quota du projet : multiplier les clés du même projet ne crée pas de quota Google Books supplémentaire.

Documentation Google : [API Keys](https://docs.cloud.google.com/api-keys/docs/overview) et [restrictions des clés](https://docs.cloud.google.com/api-keys/docs/add-restrictions-api-keys).

## 4. GitHub Actions et Google Sheets

Depuis Cloud Shell connecté au projet Reliure, exécuter :

~~~bash
git clone https://github.com/hugojacquet-cloud/Reliure.git
cd Reliure
bash scripts/setup-gcp-wif.sh reliure-518615 hugojacquet-cloud/Reliure
~~~

Le script est verrouillé sur l'ID et le numéro du projet Reliure. Il configure le compte de service, le pool WIF, le provider et les deux variables GitHub :

- `GCP_WORKLOAD_IDENTITY_PROVIDER=projects/633224297567/locations/global/workloadIdentityPools/github-reliure-v2/providers/github-actions`
- `GCP_SERVICE_ACCOUNT=reliure-github-sheets@reliure-518615.iam.gserviceaccount.com`

Le classeur Google Sheets doit être partagé avec ce compte de service en rôle **Éditeur**. Cette autorisation du fichier est distincte des rôles IAM du projet.

Les workflows vérifient maintenant ces deux valeurs exactes et s'arrêtent avant l'authentification si une variable pointe vers un autre projet.

## 5. Contrôle de séparation

- Reliure ne doit plus utiliser l'ID client OAuth `321621199281-…` de Comfy Google sheet.
- Aucun compte de service, pool WIF, provider ou clé API Comfy ne doit être configuré dans les workflows Reliure.
- Le code ne doit contenir aucun secret OAuth ni clé Google Books en clair.
- Le remplacement de l'ID OAuth dans index.html reste nécessaire après la création du nouveau client dans le projet Reliure.