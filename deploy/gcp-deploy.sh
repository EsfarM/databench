#!/usr/bin/env bash
set -euo pipefail

# Deploy DataBench to Google Cloud Run (us-east1) backed by Neon PostgreSQL.
# Required environment variables:
#   GCP_PROJECT_ID   - Google Cloud project ID
#   DATABASE_URL     - PostgreSQL connection string (e.g. Neon with ?sslmode=require)
# Optional environment variables:
#   SERVICE_NAME     - Cloud Run service name (default: databench)
#   REGION           - Cloud Run region (default: us-east1)

GCP_PROJECT_ID="${GCP_PROJECT_ID:?Set GCP_PROJECT_ID before running this script}"
DATABASE_URL="${DATABASE_URL:?Set DATABASE_URL (Neon PostgreSQL URL) before running this script}"
SERVICE_NAME="${SERVICE_NAME:-databench}"
REGION="${REGION:-us-east1}"

echo "Deploying ${SERVICE_NAME} to Cloud Run (${REGION}) in project ${GCP_PROJECT_ID}..."

gcloud config set project "${GCP_PROJECT_ID}"

gcloud run deploy "${SERVICE_NAME}" \
  --source . \
  --region "${REGION}" \
  --platform managed \
  --allow-unauthenticated \
  --port 8080 \
  --memory 512Mi \
  --cpu 1 \
  --min-instances 0 \
  --max-instances 3 \
  --timeout 60 \
  --set-env-vars "NODE_ENV=production,DATABASE_URL=${DATABASE_URL}"

echo "Deployment complete. Service URL:"
gcloud run services describe "${SERVICE_NAME}" --region "${REGION}" --format "value(status.url)"
