#!/usr/bin/env bash
# Idempotent provisioning, migration, secret setup, and deployment helper for the dedicated
# Elephant Cloudflare Worker (`apps/api/wrangler.elephant.jsonc`).
#
# NEVER touches `apps/api/wrangler.jsonc` (which deploys live Vision).
# NEVER hardcodes emails or secrets — pass identity values through environment variables.
#
# Prerequisites:
#   - `npx wrangler login` (or CLOUDFLARE_API_TOKEN set)
#   - `openssl`, `node`, `npm`
#
# Usage:
#   scripts/deploy-elephant.sh [--provision] [--migrate] [--secrets] [--deploy] [--all] [--allow-placeholders]
#
#   Without flags, runs `--all` (provision -> migrate -> secrets -> build & deploy).
#
# Environment variables for `--secrets` (all optional if already configured on the Worker):
#   BOOTSTRAP_ADMIN_EMAIL="owner@example.com"
#   ALLOWED_EMAILS="owner@example.com,partner1@example.com,partner2@example.com"
#   ADMIN_EMAILS="owner@example.com,partner1@example.com,partner2@example.com"
#   GTM_EDGE_HMAC_SECRET="..."        # optional: shared HMAC key for Rust gtm-core proxy
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "${SCRIPT_DIR}/.." && pwd)"
API_DIR="${REPO_ROOT}/apps/api"
CONFIG_NAME="wrangler.elephant.jsonc"
CONFIG_PATH="${API_DIR}/${CONFIG_NAME}"
PLACEHOLDER_DB_ID="00000000-0000-0000-0000-000000000000"

RUN_PROVISION=0
RUN_MIGRATE=0
RUN_SECRETS=0
RUN_DEPLOY=0
ALLOW_PLACEHOLDERS=0

usage() {
  cat <<'EOF'
Usage: scripts/deploy-elephant.sh [options]

Options:
  --provision           Create EU D1 (`elephant`), EU R2 (`elephant-media`), and Vectorize (`elephant-chunks`) if missing.
  --migrate             Apply D1 migrations (0001..0039) to the remote `elephant` database.
  --secrets             Idempotently generate missing crypto secrets and set identity/lockdown secrets from env vars.
  --deploy              Build `@vision/web` and deploy Elephant via `wrangler deploy -c wrangler.elephant.jsonc`.
  --all                 Run all four stages in order (default when no stage flag is passed).
  --allow-placeholders  Allow deploying even if ACCESS_AUD_* placeholders are still in wrangler.elephant.jsonc.
  -h, --help            Show this help message.

Identity/lockdown environment variables (never hardcoded):
  BOOTSTRAP_ADMIN_EMAIL  Primary bootstrap admin email address
  ALLOWED_EMAILS         Comma-separated exact email allowlist (strict lockdown mode)
  ADMIN_EMAILS           Comma-separated exact emails granted role='admin' on first sign-in
  GTM_EDGE_HMAC_SECRET   Optional HMAC secret for Rust gtm-core (/api/v2/gtm/*)
EOF
}

if [[ $# -eq 0 ]]; then
  RUN_PROVISION=1
  RUN_MIGRATE=1
  RUN_SECRETS=1
  RUN_DEPLOY=1
else
  for arg in "$@"; do
    case "$arg" in
      --provision) RUN_PROVISION=1 ;;
      --migrate) RUN_MIGRATE=1 ;;
      --secrets) RUN_SECRETS=1 ;;
      --deploy) RUN_DEPLOY=1 ;;
      --all)
        RUN_PROVISION=1
        RUN_MIGRATE=1
        RUN_SECRETS=1
        RUN_DEPLOY=1
        ;;
      --allow-placeholders) ALLOW_PLACEHOLDERS=1 ;;
      -h|--help)
        usage
        exit 0
        ;;
      *)
        echo "Unknown option: $arg" >&2
        usage >&2
        exit 2
        ;;
    esac
  done
fi

if [[ ! -f "${CONFIG_PATH}" ]]; then
  echo "ERROR: ${CONFIG_PATH} not found." >&2
  exit 1
fi

W=(npx wrangler)
exists() { grep -q "$1" <<<"$2"; }

has_placeholder_db_id() {
  grep -q "${PLACEHOLDER_DB_ID}" "${CONFIG_PATH}"
}

has_placeholder_access_aud() {
  grep -q 'REPLACE_WITH_ELEPHANT_' "${CONFIG_PATH}"
}

provision() {
  echo "== [1/4] Provisioning dedicated Elephant Cloudflare resources"
  (
    cd "${API_DIR}"

    echo "-- D1 database: elephant (EU jurisdiction)"
    local d1_list
    d1_list="$("${W[@]}" d1 list 2>&1 || true)"
    if exists '│ elephant ' "${d1_list}"; then
      echo "D1 database 'elephant' already exists."
    else
      "${W[@]}" d1 create elephant --jurisdiction eu
      echo ""
      echo "ACTION REQUIRED: Copy the 'elephant' database_id printed above into apps/api/${CONFIG_NAME}."
    fi

    echo "-- R2 bucket: elephant-media (EU jurisdiction)"
    local r2_list
    r2_list="$("${W[@]}" r2 bucket list --jurisdiction eu 2>&1 || true)"
    if exists 'elephant-media' "${r2_list}"; then
      echo "R2 bucket 'elephant-media' already exists."
    else
      "${W[@]}" r2 bucket create elephant-media --jurisdiction eu
    fi

    echo "-- Vectorize index: elephant-chunks (1024 dimensions, cosine) + videoId metadata index"
    local vec_list
    vec_list="$("${W[@]}" vectorize list 2>&1 || true)"
    if exists 'elephant-chunks' "${vec_list}"; then
      echo "Vectorize index 'elephant-chunks' already exists."
    else
      "${W[@]}" vectorize create elephant-chunks --dimensions 1024 --metric cosine
    fi

    local meta_list
    meta_list="$("${W[@]}" vectorize list-metadata-index elephant-chunks 2>&1 || true)"
    if exists 'videoId' "${meta_list}"; then
      echo "Vectorize metadata index 'videoId' already exists."
    else
      "${W[@]}" vectorize create-metadata-index elephant-chunks --property-name videoId --type string
    fi
  )
}

migrate() {
  echo "== [2/4] Applying D1 migrations (0001..0039) to remote 'elephant' database"
  if has_placeholder_db_id; then
    echo "ERROR: apps/api/${CONFIG_NAME} still has the placeholder database_id (${PLACEHOLDER_DB_ID})." >&2
    echo "Run 'cd apps/api && npx wrangler d1 list', paste the real 'elephant' UUID into ${CONFIG_NAME}, then re-run." >&2
    exit 1
  fi
  (
    cd "${API_DIR}"
    CI=1 "${W[@]}" d1 migrations apply elephant --remote -c "${CONFIG_NAME}"
  )
}

configure_secrets() {
  echo "== [3/4] Configuring Elephant Worker secrets (idempotent; existing crypto secrets are preserved)"
  (
    cd "${API_DIR}"
    local existing_secrets=""
    if existing_secrets="$("${W[@]}" secret list -c "${CONFIG_NAME}" 2>/dev/null)"; then
      true
    else
      echo "Note: Worker 'elephant' may not exist yet; wrangler will prompt/create or run '--deploy' first, then '--secrets'."
      existing_secrets=""
    fi

    local crypto_secrets=(
      OTP_PEPPER
      SESSION_PEPPER
      PLAYBACK_SECRET
      MEDIA_SECRET
      MEDIA_TOKEN_SECRET
      SHARE_LINK_KEY
      MCP_CREDENTIAL_KEY
    )

    for name in "${crypto_secrets[@]}"; do
      if grep -q "\"name\": \"${name}\"" <<<"${existing_secrets}"; then
        echo "Secret ${name} is already set (leaving unchanged)."
      else
        echo "Generating and setting secret ${name}..."
        openssl rand -base64 48 | tr -d '\n' | "${W[@]}" secret put "${name}" -c "${CONFIG_NAME}"
      fi
    done

    local missing_identity=0
    local identity_secrets=(
      BOOTSTRAP_ADMIN_EMAIL
      ALLOWED_EMAILS
      ADMIN_EMAILS
    )

    for name in "${identity_secrets[@]}"; do
      local val="${!name:-}"
      if [[ -n "${val}" ]]; then
        echo "Setting secret ${name} from environment..."
        printf '%s' "${val}" | "${W[@]}" secret put "${name}" -c "${CONFIG_NAME}"
      elif grep -q "\"name\": \"${name}\"" <<<"${existing_secrets}"; then
        echo "Secret ${name} is already set on the Worker (leaving unchanged)."
      else
        echo "WARNING: Secret ${name} is not set on the Worker and env var ${name} is empty."
        missing_identity=1
      fi
    done

    if [[ -n "${GTM_EDGE_HMAC_SECRET:-}" ]]; then
      echo "Setting optional secret GTM_EDGE_HMAC_SECRET from environment..."
      printf '%s' "${GTM_EDGE_HMAC_SECRET}" | "${W[@]}" secret put GTM_EDGE_HMAC_SECRET -c "${CONFIG_NAME}"
    fi

    if [[ "${missing_identity}" -eq 1 ]]; then
      cat <<'EOF'

Set the remaining identity/lockdown secrets before going live (replace with your real addresses):
  BOOTSTRAP_ADMIN_EMAIL="owner@example.com" \
  ALLOWED_EMAILS="owner@example.com,partner1@example.com,partner2@example.com" \
  ADMIN_EMAILS="owner@example.com,partner1@example.com,partner2@example.com" \
  scripts/deploy-elephant.sh --secrets
EOF
    fi
  )
}

deploy() {
  echo "== [4/4] Building @vision/web and deploying Elephant Worker (${CONFIG_NAME})"
  if has_placeholder_db_id; then
    echo "ERROR: apps/api/${CONFIG_NAME} still has the placeholder database_id (${PLACEHOLDER_DB_ID})." >&2
    echo "Update database_id with the UUID from 'wrangler d1 list' before deploying." >&2
    exit 1
  fi
  if has_placeholder_access_aud && [[ "${ALLOW_PLACEHOLDERS}" -ne 1 ]]; then
    echo "WARNING: apps/api/${CONFIG_NAME} still has placeholder ACCESS_AUD_STAFF / ACCESS_AUD_VIEWER values." >&2
    echo "Create the Cloudflare Access app(s) for elephant.tony-walteur.workers.dev and update those AUD tags," >&2
    echo "or re-run with --allow-placeholders for an initial bootstrap deploy." >&2
    exit 1
  fi

  (
    cd "${REPO_ROOT}"
    npm run build -w @vision/web
  )
  (
    cd "${API_DIR}"
    "${W[@]}" deploy -c "${CONFIG_NAME}"
  )
  echo ""
  echo "Elephant deployed via apps/api/${CONFIG_NAME}. Live Vision (wrangler.jsonc) was untouched."
}

if [[ "${RUN_PROVISION}" -eq 1 ]]; then provision; fi
if [[ "${RUN_MIGRATE}" -eq 1 ]]; then migrate; fi
if [[ "${RUN_SECRETS}" -eq 1 ]]; then configure_secrets; fi
if [[ "${RUN_DEPLOY}" -eq 1 ]]; then deploy; fi
