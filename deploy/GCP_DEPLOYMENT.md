# Deploying DataBench on Google Cloud Run + Neon PostgreSQL

DataBench ships as a single multi-stage Docker container that serves both the compiled React frontend and the Express API on `$PORT` (default `8080`). It pairs cleanly with Neon free-tier PostgreSQL and Cloud Run scale-to-zero hosting.

## Prerequisites

1. A Google Cloud project with Billing enabled and the following APIs enabled:
   - `run.googleapis.com`
   - `cloudbuild.googleapis.com`
   - `artifactregistry.googleapis.com`
2. The `gcloud` CLI authenticated (`gcloud auth login`).
3. A Neon PostgreSQL database (free tier is sufficient; the ~236,000-row synthetic warehouse uses roughly 35 MB on disk).

## Step 1: Prepare Neon PostgreSQL

1. Create a new project and database in Neon (recommended region: `aws-us-east-1` to stay close to Cloud Run `us-east1`).
2. Copy the direct (non-pooled) PostgreSQL connection string with `?sslmode=require`:
   ```text
   postgresql://<user>:<password>@<host>.us-east-1.aws.neon.tech/<db>?sslmode=require
   ```
   A direct connection is recommended because DataBench uses `SET LOCAL` inside read-only transactions and session-level advisory locks during allowlisted index toggles.

## Step 2: Deploy to Cloud Run

Run the included deployment script from the repository root:

```bash
export GCP_PROJECT_ID="your-gcp-project-id"
export DATABASE_URL="postgresql://user:pass@host.us-east-1.aws.neon.tech/neondb?sslmode=require"
chmod +x deploy/gcp-deploy.sh
./deploy/gcp-deploy.sh
```

Default Cloud Run sizing in `deploy/gcp-deploy.sh`:
- Region: `us-east1`
- Memory: `512Mi`
- Scaling: `--min-instances=0 --max-instances=3`
- Port: `8080`

On first cold start, DataBench automatically runs migrations, deterministically seeds the ~236,000-row `warehouse` schema in a few seconds, and runs `VACUUM ANALYZE`. Subsequent startups detect the existing data and skip seeding immediately.

## Production Security Recommendations

- Store `DATABASE_URL` in Google Secret Manager and mount it via `--set-secrets="DATABASE_URL=databench-db-url:latest"` for production setups instead of plain env vars.
- Keep `DISABLE_RATE_LIMIT` unset (false) so built-in rate limits protect Neon free-tier compute.
