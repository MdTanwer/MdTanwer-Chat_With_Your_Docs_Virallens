#!/usr/bin/env bash
# Deploy private vLLM (Qwen/Qwen3-8B) service to Google Cloud Run (L4 GPU)
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

GCP_PROJECT_ID="${GCP_PROJECT_ID:?GCP_PROJECT_ID is required}"
GCP_REGION="${GCP_REGION:-us-central1}"
GAR_REPO="${GAR_REPO:-chatdocs}"
SERVICE_NAME="${SERVICE_NAME:-chatdocs-vllm}"
IMAGE_TAG="${IMAGE_TAG:-latest}"
MIN_INSTANCES="${MIN_INSTANCES:-0}"
MAX_INSTANCES="${MAX_INSTANCES:-2}"
IMAGE_URI="${IMAGE_URI:-${GCP_REGION}-docker.pkg.dev/${GCP_PROJECT_ID}/${GAR_REPO}/vllm:${IMAGE_TAG}}"

if [[ "${SKIP_BUILD:-false}" != "true" ]]; then
  echo "Building and pushing ${IMAGE_URI}..."
  docker build -t "${IMAGE_URI}" -f "${SCRIPT_DIR}/Dockerfile" "${SCRIPT_DIR}"
  docker push "${IMAGE_URI}"
fi

echo "Deploying ${SERVICE_NAME} to Cloud Run (${GCP_REGION})..."
gcloud run deploy "${SERVICE_NAME}" \
  --project="${GCP_PROJECT_ID}" \
  --region="${GCP_REGION}" \
  --image="${IMAGE_URI}" \
  --platform=managed \
  --no-allow-unauthenticated \
  --port=8000 \
  --cpu=8 \
  --memory=32Gi \
  --gpu=1 \
  --gpu-type=nvidia-l4 \
  --no-cpu-throttling \
  --concurrency=16 \
  --min-instances="${MIN_INSTANCES}" \
  --max-instances="${MAX_INSTANCES}" \
  --timeout=300
