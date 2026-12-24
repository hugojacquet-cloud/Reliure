#!/usr/bin/env bash
set -euo pipefail

PROJECT_ID="$1"
GITHUB_REPOSITORY="$2"

if [[ -z "$PROJECT_ID" || -z "$GITHUB_REPOSITORY" ]]; then
  echo "Usage: bash scripts/setup-gcp-wif.sh YOUR_GOOGLE_CLOUD_PROJECT_ID hugojacquet-cloud/Reliure"
  exit 2
fi

SA_ID="reliure-github-sheets"
POOL_ID="github-reliure"
PROVIDER_ID="github-actions"
SA_EMAIL="$SA_ID@$PROJECT_ID.iam.gserviceaccount.com"

echo "Projet Google Cloud : $PROJECT_ID"
echo "Dépôt GitHub autorisé : $GITHUB_REPOSITORY"

gcloud services enable \
  iam.googleapis.com \
  iamcredentials.googleapis.com \
  sts.googleapis.com \
  sheets.googleapis.com \
  cloudresourcemanager.googleapis.com \
  --project "$PROJECT_ID"

if ! gcloud iam service-accounts describe "$SA_EMAIL" --project "$PROJECT_ID" >/dev/null 2>&1; then
  gcloud iam service-accounts create "$SA_ID" \
    --project "$PROJECT_ID" \
    --display-name "Reliure GitHub Sheets"
fi

if ! gcloud iam workload-identity-pools describe "$POOL_ID" \
  --location global --project "$PROJECT_ID" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools create "$POOL_ID" \
    --location global \
    --project "$PROJECT_ID" \
    --display-name "GitHub Actions — Reliure"
fi

PROJECT_NUMBER="$(gcloud projects describe "$PROJECT_ID" --format='value(projectNumber)')"
PROVIDER_RESOURCE="projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$POOL_ID/providers/$PROVIDER_ID"
ATTRIBUTE_MAPPING="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref"
ATTRIBUTE_CONDITION="assertion.repository == '$GITHUB_REPOSITORY' && assertion.ref == 'refs/heads/main'"

if gcloud iam workload-identity-pools providers describe "$PROVIDER_ID" \
  --workload-identity-pool "$POOL_ID" \
  --location global --project "$PROJECT_ID" >/dev/null 2>&1; then
  gcloud iam workload-identity-pools providers update-oidc "$PROVIDER_ID" \
    --workload-identity-pool "$POOL_ID" \
    --location global \
    --project "$PROJECT_ID" \
    --issuer-uri "https://token.actions.githubusercontent.com" \
    --attribute-mapping "$ATTRIBUTE_MAPPING" \
    --attribute-condition "$ATTRIBUTE_CONDITION"
else
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER_ID" \
    --workload-identity-pool "$POOL_ID" \
    --location global \
    --project "$PROJECT_ID" \
    --display-name "GitHub — Reliure main" \
    --issuer-uri "https://token.actions.githubusercontent.com" \
    --attribute-mapping "$ATTRIBUTE_MAPPING" \
    --attribute-condition "$ATTRIBUTE_CONDITION"
fi

gcloud iam service-accounts add-iam-policy-binding "$SA_EMAIL" \
  --project "$PROJECT_ID" \
  --role "roles/iam.workloadIdentityUser" \
  --member "principalSet://iam.googleapis.com/projects/$PROJECT_NUMBER/locations/global/workloadIdentityPools/$POOL_ID/attribute.repository/$GITHUB_REPOSITORY"

echo
echo "Configuration Google créée."
echo "Compte technique : $SA_EMAIL"
echo "Provider WIF : $PROVIDER_RESOURCE"
echo
echo "Dans Google Sheets, partage le classeur avec $SA_EMAIL en tant qu’Éditeur."

if command -v gh >/dev/null 2>&1 && gh auth status --hostname github.com >/dev/null 2>&1; then
  gh variable set GCP_WORKLOAD_IDENTITY_PROVIDER --repo "$GITHUB_REPOSITORY" --body "$PROVIDER_RESOURCE"
  gh variable set GCP_SERVICE_ACCOUNT --repo "$GITHUB_REPOSITORY" --body "$SA_EMAIL"
  echo "Variables GitHub GCP_WORKLOAD_IDENTITY_PROVIDER et GCP_SERVICE_ACCOUNT configurées."
else
  echo "À configurer dans Settings > Secrets and variables > Actions > Variables :"
  echo "GCP_WORKLOAD_IDENTITY_PROVIDER=$PROVIDER_RESOURCE"
  echo "GCP_SERVICE_ACCOUNT=$SA_EMAIL"
fi
