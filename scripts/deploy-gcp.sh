#!/usr/bin/env bash
set -euo pipefail

fail() { printf 'ERROR: %s\n' "$1" >&2; exit 1; }
trap 'printf "ERROR: Operation failed; no automatic rollback was attempted.\n" >&2' ERR

usage() {
  cat <<'EOF'
Usage: bash scripts/deploy-gcp.sh ACTION --environment development|production [OPTIONS]

Historical/reference and private-simulation helper.
The live production entry point is scripts/deploy-production.sh.

Actions: build, deploy, migrate, rollback, status
Options:
  --env-file PATH             Defaults to .env.servinexa-demo (legacy: .env.gcp*)
  --version TAG               Required except for status; use a unique release tag
  --services all|api|web      Defaults to all; migrations always use the API image
  --nginx                    Use the existing Nginx override instead of Caddy
  --no-build                 Deploy retained images without rebuilding
  --dry-run                  Validate locally and print commands; never contact a daemon
  --confirm-production ID    Confirm the DEPLOY_ID before production changes
  --confirm-migration ID     Confirm the DEPLOY_ID before explicit migration
  --backup-confirmed         Attest that a suitable database backup has been verified
  --stack legacy|servinexa-demo Defaults to servinexa-demo; legacy requires explicit selection
  --confirm-demo ID          Required before any non-dry-run demo changes
  --meta-config PATH         Explicit restricted pilot overlay; API-only retained-image rollout
  --meta-secrets PATH        Owner-only pilot secret directory (no secret values)
  --confirm-meta ID          Approved 32-character connection ID; does not activate its DB record
  --google-config PATH       Explicit owner-only Google SSO overlay; migrate provisions only its additive schema
  --production-web-chat      Explicit capability-free production composition; requires Google, retained images and production confirmation
  --public-website-chat      Explicit anonymous website adapter; requires --production-web-chat and its separate additive schema
  --help

Run on the intended VM, with a local Docker daemon. No SSH, gcloud or GitHub is used.
Rollback changes application images only; it never downgrades the database.
EOF
}

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
action="${1:-}"
if [[ "$action" == "--help" || "$action" == "-h" ]]; then usage; exit 0; fi
[[ $# -gt 0 ]] || { usage; exit 1; }
shift
environment="" env_file="" version="" selection="all"
nginx=false no_build=false dry_run=false backup=false
production_confirmation="" migration_confirmation="" demo_confirmation="" stack="servinexa-demo"
meta_config="" meta_secrets="" meta_confirmation=""
google_config="" production_web_chat=false public_website_chat=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --environment|--env-file|--version|--services|--confirm-production|--confirm-migration|--confirm-demo|--stack|--meta-config|--meta-secrets|--confirm-meta|--google-config)
      [[ $# -ge 2 && -n "$2" && "$2" != --* ]] || fail "Missing option value."
      case "$1" in
        --environment) environment="$2" ;;
        --env-file) env_file="$2" ;;
        --version) version="$2" ;;
        --services) selection="$2" ;;
        --confirm-production) production_confirmation="$2" ;;
        --confirm-migration) migration_confirmation="$2" ;;
        --confirm-demo) demo_confirmation="$2" ;;
        --stack) stack="$2" ;;
        --meta-config) meta_config="$2" ;;
        --meta-secrets) meta_secrets="$2" ;;
        --confirm-meta) meta_confirmation="$2" ;;
        --google-config) google_config="$2" ;;
      esac
      shift 2 ;;
    --nginx) nginx=true; shift ;;
    --no-build) no_build=true; shift ;;
    --dry-run) dry_run=true; shift ;;
    --backup-confirmed) backup=true; shift ;;
    --production-web-chat) production_web_chat=true; shift ;;
    --public-website-chat) public_website_chat=true; shift ;;
    --help) usage; exit 0 ;;
    *) fail "Unknown option." ;;
  esac
done
case "$action" in build|deploy|migrate|rollback|status) ;; *) fail "Unknown action." ;; esac
case "$environment" in development|production) ;; *) fail "Select an explicit environment." ;; esac
case "$selection" in all|api|web) ;; *) fail "Invalid service selection." ;; esac
case "$stack" in legacy|servinexa-demo) ;; *) fail "Invalid deployment stack." ;; esac
[[ "$public_website_chat" == false || "$production_web_chat" == true ]] ||
  fail "Public website chat requires the explicit production composition."
[[ "$stack" != servinexa-demo || "$environment" == development ]] ||
  fail "The private demo must never select production."
if [[ -n "$google_config" ]]; then
  [[ "$stack" == servinexa-demo && "$google_config" == /* &&
     -f "$google_config" && ! -L "$google_config" &&
     ( "$action" == status || "$action" == migrate ||
       ( ( "$action" == deploy || "$action" == rollback ) && "$no_build" == true ) ) ]] ||
    fail "Google SSO requires an existing absolute configuration and retained-image private rollout."
  google_mode="$(stat -c '%a' "$google_config" 2>/dev/null || stat -f '%Lp' "$google_config")"
  [[ "$google_mode" == 600 || "$google_mode" == 400 ]] ||
    fail "Google configuration must be owner-only."
fi
if [[ "$production_web_chat" == true ]]; then
  [[ "$stack" == servinexa-demo && -n "$google_config" && -z "$meta_config$meta_secrets$meta_confirmation" &&
     ( "$action" == status || "$action" == migrate ||
       ( ( "$action" == deploy || "$action" == rollback ) && "$no_build" == true ) ) ]] ||
    fail "Production Web Chat requires explicit Google configuration and a retained-image rollout without Meta."
fi
if [[ -n "$meta_config$meta_secrets$meta_confirmation" ]]; then
  [[ "$stack" == servinexa-demo && "$selection" == api &&
     ( "$action" == deploy || "$action" == rollback || "$action" == status ) &&
     ( "$action" == status || "$no_build" == true ) ]] ||
    fail "Meta pilot requires an API-only retained-image private rollout."
  [[ "$meta_confirmation" =~ ^[a-f0-9]{32}$ && "$meta_config" == /* &&
     "$meta_secrets" == /* && -f "$meta_config" && ! -L "$meta_config" &&
     -d "$meta_secrets" && ! -L "$meta_secrets" ]] ||
    fail "Explicit connection approval and existing absolute protected paths required."
  meta_mode="$(stat -c '%a' "$meta_config" 2>/dev/null || stat -f '%Lp' "$meta_config")"
  secret_mode="$(stat -c '%a' "$meta_secrets" 2>/dev/null || stat -f '%Lp' "$meta_secrets")"
  [[ ( "$meta_mode" == 600 || "$meta_mode" == 400 ) && "$secret_mode" == 700 ]] ||
    fail "Meta configuration and secret directory must be owner-only."
fi
if [[ "$action" != status ]]; then
  [[ "$version" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*$ && ${#version} -le 128 ]] ||
    fail "Supply a valid image version tag."
  [[ "$version" != local && "$version" != latest ]] || fail "Use a unique retained version, not local/latest."
else
  version="${version:-local}"
  [[ "$version" =~ ^[A-Za-z0-9_][A-Za-z0-9_.-]*$ && ${#version} -le 128 ]] ||
    fail "Invalid image version tag."
fi
if [[ -z "$env_file" ]]; then
  env_file="$root/.env.gcp"
  [[ "$environment" != development ]] || env_file="$root/.env.gcp.development"
  [[ "$stack" != servinexa-demo ]] || env_file="$root/.env.servinexa-demo"
elif [[ "$env_file" != /* ]]; then
  env_file="$root/$env_file"
fi
[[ -f "$env_file" && -r "$env_file" ]] || fail "Selected environment file is missing or unreadable."
mode="$(stat -c '%a' "$env_file" 2>/dev/null || stat -f '%Lp' "$env_file")"
[[ "$mode" == 600 || "$mode" == 400 ]] || fail "Environment file must have owner-only permissions (chmod 600)."

# Read literal dotenv values without sourcing or evaluating configuration.
read_literal() {
  local key="$1" line value=""
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    if [[ "$line" == "$key="* ]]; then
      value="${line#*=}"
      case "$value" in
        \"*\") value="${value:1:${#value}-2}" ;;
        \'*\') value="${value:1:${#value}-2}" ;;
      esac
    fi
  done < "$env_file"
  [[ "$value" != *'${'* ]] || fail "Use literal configuration values, not variable interpolation."
  printf '%s' "$value"
}
has_key() {
  local line
  while IFS= read -r line || [[ -n "$line" ]]; do
    [[ "$line" != "$1="* ]] || return 0
  done < "$env_file"
  return 1
}
read_value() {
  local key="$1" legacy="" value old
  case "$key" in
    SERVINEXA_HOST) legacy=DEMO_HOST ;;
    API_PORT) legacy=DEMO_API_PORT ;;
    STUDIO_PORT) legacy=DEMO_STUDIO_PORT ;;
    OPERATOR_PORT) legacy=DEMO_OPERATOR_PORT ;;
    TARGET_PLATFORM) legacy=DEMO_PLATFORM ;;
  esac
  value="$(read_literal "$key")"
  if [[ -n "$legacy" ]]; then
    old="$(read_literal "$legacy")"
    if has_key "$key" && has_key "$legacy" && [[ "$value" != "$old" ]]; then
      fail "Contradictory deployment configuration: $key/$legacy"
    fi
    if ! has_key "$key"; then value="$old"; fi
  fi
  printf '%s' "$value"
}
required=(
  DEPLOY_ENVIRONMENT DEPLOY_ID DEPLOY_HOSTNAME
  CUSTOMER_DOMAIN OPERATOR_DOMAIN GATEWAY_DOMAIN
  POSTGRES_HOST POSTGRES_PORT POSTGRES_DB POSTGRES_USER POSTGRES_PASSWORD PGSSLMODE
  USSD_API_TOKEN OIDC_ISSUER_URL OIDC_CLIENT_ID OIDC_REDIRECT_URI
  OPERATOR_OIDC_CLIENT_ID OPERATOR_OIDC_REDIRECT_URI
  OIDC_OPERATOR_SUBJECTS OIDC_OPERATOR_EMAIL_DOMAINS DOCUMENT_GCS_BUCKET
)
if [[ "$stack" == servinexa-demo ]]; then
  required=(DEPLOY_ENVIRONMENT DEPLOY_ID DEPLOY_HOSTNAME GCP_PROJECT_ID TARGET_PLATFORM
    SERVINEXA_HOST API_PORT STUDIO_PORT OPERATOR_PORT
    NODE_ENV SERVINEXA_MODE POSTGRES_HOST POSTGRES_PORT POSTGRES_DB POSTGRES_USER POSTGRES_PASSWORD
    DEMO_ADMIN_TOKEN DEMO_OPERATOR_TOKEN DEMO_CHAT_TOKEN DEMO_CARRIER_TOKEN DEMO_EXECUTION_KEY DEMO_WHATSAPP_KEY)
fi
for key in "${required[@]}"; do
  value="$(read_value "$key")"
  case "$value" in ""|CHANGE_ME|YOUR_*) fail "Required configuration is missing or a placeholder: $key" ;; esac
done
domains=(CUSTOMER_DOMAIN OPERATOR_DOMAIN GATEWAY_DOMAIN)
[[ "$stack" != servinexa-demo ]] || domains=(SERVINEXA_HOST)
for key in "${domains[@]}"; do
  value="$(read_value "$key")"
  [[ "$value" =~ ^[A-Za-z0-9][A-Za-z0-9.-]*[A-Za-z0-9]$ && "$value" == *.* ]] ||
    fail "Configure a domain name without URL, port or credentials: $key"
  case "$value" in example.com|*.example.com) fail "Replace the example domain: $key" ;; esac
done
if [[ "$stack" == servinexa-demo ]]; then
  [[ "$(read_value NODE_ENV)" == development && "$(read_value SERVINEXA_MODE)" == private_demo ]] ||
    fail "Explicit non-production demo mode required."
  [[ "$(read_value POSTGRES_HOST)" == database && "$(read_value POSTGRES_PORT)" == 5432 &&
     "$(read_value POSTGRES_DB)" == servinexa_demo && "$(read_value POSTGRES_USER)" == servinexa_demo ]] ||
    fail "Only the isolated Compose demo database is permitted."
  [[ "$(read_value GCP_PROJECT_ID)" =~ ^[a-z][a-z0-9-]{4,28}[a-z0-9]$ ]] ||
    fail "Supply the verified GCP Project ID, not a domain."
  case "$(read_value TARGET_PLATFORM)" in linux/amd64|linux/arm64) ;; *) fail "Select the verified VM architecture." ;; esac
  previous=""
  for key in API_PORT STUDIO_PORT OPERATOR_PORT; do
    value="$(read_value "$key")"
    [[ "$value" =~ ^[0-9]{4,5}$ && $((10#$value)) -ge 1024 && $((10#$value)) -le 65535 ]] ||
      fail "Select an unprivileged loopback port: $key"
    [[ " $previous " != *" $value "* ]] || fail "Demo ports must be distinct."
    previous="$previous $value"
  done
  for key in DEMO_ADMIN_TOKEN DEMO_OPERATOR_TOKEN DEMO_CHAT_TOKEN DEMO_CARRIER_TOKEN POSTGRES_PASSWORD; do
    value="$(read_value "$key")"
    case "$key" in
      DEMO_ADMIN_TOKEN) prefix=demo-admin- ;;
      DEMO_OPERATOR_TOKEN) prefix=demo-operator- ;;
      DEMO_CHAT_TOKEN) prefix=demo-chat- ;;
      DEMO_CARRIER_TOKEN) prefix=demo-carrier- ;;
      POSTGRES_PASSWORD) prefix=demo-database- ;;
    esac
    [[ "$value" =~ ^${prefix}[a-f0-9]{64}$ ]] || fail "Generate synthetic demo credentials: $key"
  done
  for key in DEMO_EXECUTION_KEY DEMO_WHATSAPP_KEY; do
    [[ "$(read_value "$key")" =~ ^[a-f0-9]{64}$ ]] || fail "Generate a durable synthetic key: $key"
  done
  fingerprints=""
  for key in DEMO_ADMIN_TOKEN DEMO_OPERATOR_TOKEN DEMO_CHAT_TOKEN DEMO_CARRIER_TOKEN POSTGRES_PASSWORD DEMO_EXECUTION_KEY DEMO_WHATSAPP_KEY; do
    value="$(read_value "$key")"; fingerprint="${value: -64}"
    [[ " $fingerprints " != *" $fingerprint "* ]] || fail "Demo credentials must be independent."
    fingerprints="$fingerprints $fingerprint"
  done
  for key in GOOGLE_APPLICATION_CREDENTIALS OPENAI_API_KEY OIDC_CLIENT_SECRET OPERATOR_OIDC_CLIENT_SECRET WHATSAPP_ACCESS_TOKEN USSD_API_TOKEN; do
    [[ -z "$(read_value "$key")" ]] || fail "Provider/production credentials are forbidden in the demo."
  done
else
for key in OIDC_ISSUER_URL OIDC_REDIRECT_URI OPERATOR_OIDC_REDIRECT_URI; do
  value="$(read_value "$key")"
  [[ "$value" == https://* && "$value" != *"@"* && "$value" != *" "* ]] ||
    fail "Configure an HTTPS URL without embedded credentials: $key"
done
redirect="$(read_value OIDC_REDIRECT_URI)"
origin="https://$(read_value CUSTOMER_DOMAIN)"
[[ "$redirect" == "$origin" || "$redirect" == "$origin/"* ]] ||
  fail "Customer redirect does not match the selected customer domain."
redirect="$(read_value OPERATOR_OIDC_REDIRECT_URI)"
origin="https://$(read_value OPERATOR_DOMAIN)"
[[ "$redirect" == "$origin" || "$redirect" == "$origin/"* ]] ||
  fail "Operator redirect does not match the selected operator domain."
fi
[[ "$(read_value DEPLOY_ENVIRONMENT)" == "$environment" ]] || fail "Environment selection does not match the file."
project="$(read_value DEPLOY_ID)"
[[ "$project" =~ ^[a-z0-9][a-z0-9_-]*$ && ${#project} -le 64 ]] || fail "Invalid DEPLOY_ID."
[[ "$stack" != servinexa-demo || "$project" =~ ^servinexa-demo-[a-z0-9-]{1,32}$ ]] ||
  fail "Use a dedicated servinexa-demo-* Compose project."
[[ "$(read_value DEPLOY_HOSTNAME)" == "$(hostname)" ]] || fail "Selected configuration belongs to a different host."
[[ "$(read_value POSTGRES_PORT)" =~ ^[0-9]+$ ]] || fail "POSTGRES_PORT must be numeric."
port="$(read_value POSTGRES_PORT)"
[[ ${#port} -le 5 && $((10#$port)) -ge 1 && $((10#$port)) -le 65535 ]] || fail "POSTGRES_PORT is out of range."
if [[ "$stack" == legacy ]]; then
  case "$(read_value PGSSLMODE)" in require|verify-ca|verify-full) ;; *) fail "Database TLS must be enabled." ;; esac
fi
if [[ "$stack" == servinexa-demo && "$action" != status && "$dry_run" == false ]]; then
  [[ "$demo_confirmation" == "$project" ]] || fail "Demo changes require --confirm-demo DEPLOY_ID after approval."
fi
if [[ "$environment" == production && "$action" != status && "$dry_run" == false ]]; then
  [[ "$production_confirmation" == "$project" ]] || fail "Production requires --confirm-production DEPLOY_ID."
fi
if [[ "$production_web_chat" == true && "$action" != status && "$dry_run" == false ]]; then
  [[ "$production_confirmation" == "$project" && "$backup" == true ]] ||
    fail "Production Web Chat requires --confirm-production DEPLOY_ID and --backup-confirmed."
fi
if [[ "$action" == migrate && "$dry_run" == false ]]; then
  [[ "$migration_confirmation" == "$project" && "$backup" == true ]] ||
    fail "Migration requires --confirm-migration DEPLOY_ID and --backup-confirmed."
fi
if [[ "$stack" == servinexa-demo && "$dry_run" == false ]]; then
  actual_project="$(curl --fail --silent --show-error --noproxy '*' --connect-timeout 2 --max-time 5 \
    -H 'Metadata-Flavor: Google' http://metadata.google.internal/computeMetadata/v1/project/project-id)" ||
    fail "Cannot verify the selected VM's GCP project."
  [[ "$actual_project" == "$(read_value GCP_PROJECT_ID)" ]] || fail "The VM belongs to a different GCP project."
  case "$(uname -m)" in x86_64) actual_platform=linux/amd64 ;; aarch64|arm64) actual_platform=linux/arm64 ;; *) fail "Unsupported VM architecture." ;; esac
  [[ "$actual_platform" == "$(read_value TARGET_PLATFORM)" ]] || fail "Images target a different VM architecture."
fi
command -v docker >/dev/null 2>&1 || fail "Docker is not installed."
docker compose version >/dev/null 2>&1 || fail "Docker Compose plugin is unavailable."
endpoint="${DOCKER_HOST:-}"
if [[ -n "${DOCKER_CONTEXT:-}" ]]; then
  endpoint="$(docker context inspect "$DOCKER_CONTEXT" --format '{{.Endpoints.docker.Host}}' 2>/dev/null)" ||
    fail "Cannot inspect the selected Docker context."
elif [[ -z "$endpoint" ]]; then
  endpoint="$(docker context inspect --format '{{.Endpoints.docker.Host}}' 2>/dev/null)" ||
    fail "Cannot inspect the local Docker context."
fi
[[ "$endpoint" == unix://* ]] || fail "Use a local Docker socket on the intended VM, not a remote daemon."

# File values, not an ambient shell's interpolation overrides, select the deployment.
unset CUSTOMER_DOMAIN OPERATOR_DOMAIN GATEWAY_DOMAIN OPERATOR_OIDC_CLIENT_ID
unset OPERATOR_OIDC_CLIENT_SECRET OPERATOR_OIDC_REDIRECT_URI OIDC_OPERATOR_EMAIL_DOMAINS
export GCP_ENV_FILE="$env_file" APP_VERSION="$version"
cd "$root"
compose_file=compose.gcp.yml
if [[ "$stack" == servinexa-demo ]]; then
  compose_file=compose.gcp.demo.yml
  unset DEPLOY_ID POSTGRES_PASSWORD DEMO_ADMIN_TOKEN DEMO_OPERATOR_TOKEN DEMO_CHAT_TOKEN DEMO_CARRIER_TOKEN
  unset DEMO_EXECUTION_KEY DEMO_WHATSAPP_KEY API_PORT STUDIO_PORT OPERATOR_PORT DEMO_SCHEMA_APPROVED
  unset TARGET_PLATFORM
  unset DEMO_HOST DEMO_API_PORT DEMO_STUDIO_PORT DEMO_OPERATOR_PORT DEMO_PLATFORM
  unset SERVINEXA_HOST API_PORT STUDIO_PORT OPERATOR_PORT
  export TARGET_PLATFORM="$(read_value TARGET_PLATFORM)"
  export SERVINEXA_HOST="$(read_value SERVINEXA_HOST)"
  export API_PORT="$(read_value API_PORT)"
  export STUDIO_PORT="$(read_value STUDIO_PORT)"
  export OPERATOR_PORT="$(read_value OPERATOR_PORT)"
fi
compose=(docker compose --project-name "$project" --env-file "$env_file" -f "$compose_file")
unset SERVINEXA_META_CONFIG_HOST SERVINEXA_META_SECRETS_HOST SERVINEXA_META_CONNECTION_ID
if [[ -n "$meta_config" ]]; then
  export SERVINEXA_META_CONFIG_HOST="$meta_config" SERVINEXA_META_SECRETS_HOST="$meta_secrets"
  export SERVINEXA_META_CONNECTION_ID="$meta_confirmation"
  compose+=(-f compose.gcp.meta-pilot.yml)
fi
unset SERVINEXA_GOOGLE_CONFIG_HOST
if [[ -n "$google_config" ]]; then
  export SERVINEXA_GOOGLE_CONFIG_HOST="$google_config"
  compose+=(-f compose.gcp.google-auth.yml)
fi
unset SERVINEXA_PRODUCTION_SCHEMA_APPROVED SERVINEXA_DOCUMENT_SCHEMA_APPROVED SERVINEXA_WEBSITE_SCHEMA_APPROVED SERVINEXA_EXECUTION_KEY SERVINEXA_WHATSAPP_KEY SERVINEXA_WEBSITE_CHAT
export SERVINEXA_WEBSITE_CHAT=disabled
if [[ "$public_website_chat" == true ]]; then export SERVINEXA_WEBSITE_CHAT=public; fi
if [[ "$production_web_chat" == true ]]; then compose+=(-f compose.gcp.production.yml); fi
if [[ "$nginx" == true && "$stack" == legacy ]]; then compose+=(-f compose.gcp.nginx.yml); fi
"${compose[@]}" config --quiet >/dev/null 2>&1 || fail "Compose configuration is invalid; inspect it privately."
if [[ "$dry_run" == false ]]; then
  docker info >/dev/null 2>&1 || fail "Local Docker daemon is unavailable."
fi

services=() builds=() images=()
if [[ "$stack" == servinexa-demo ]]; then
  if [[ "$selection" != web || "$action" == migrate ]]; then
    services+=(api); builds+=(api); images+=("servinexa-demo-api:$version")
  fi
  if [[ "$selection" != api && "$action" != migrate ]]; then
    services+=(studio operator); builds+=(studio operator)
    images+=("servinexa-demo-studio:$version" "servinexa-demo-operator:$version")
  fi
else
if [[ "$selection" != web || "$action" == migrate ]]; then
  services+=(backend operator-api)
  builds+=(backend)
  images+=("signalstudio-api:$version")
fi
if [[ "$selection" != api && "$action" != migrate ]]; then
  services+=(dashboard operator-dashboard)
  builds+=(dashboard operator-dashboard)
  images+=("signalstudio-customer-web:$version" "signalstudio-operator-web:$version")
fi
if [[ "$selection" == all && "$nginx" == false && "$action" != migrate ]]; then services+=(proxy); fi
fi

run() {
  if [[ "$dry_run" == true ]]; then
    printf '[dry-run]'
    printf ' %q' "$@"
    printf '\n'
  else
    "$@" >/dev/null 2>&1 || fail "Command failed; output suppressed to protect credentials."
  fi
}
retained_images() {
  for image in "${images[@]}"; do run docker image inspect "$image"; done
}
build_images() {
  if [[ "$dry_run" == false ]]; then
    for image in "${images[@]}"; do
      if docker image inspect "$image" >/dev/null 2>&1; then
        fail "Version already exists; choose a new tag or deploy with --no-build."
      fi
    done
  fi
  printf 'Building selected application images.\n'
  for service in "${builds[@]}"; do run "${compose[@]}" build "$service"; done
}
verify_health() {
  if [[ "$dry_run" == true ]]; then
    printf '[dry-run] Verify selected containers running, API health and portal HTTP readiness.\n'
    return
  fi
  local service cid state health deadline
  for service in "${services[@]}"; do
    deadline=$((SECONDS + 120))
    while true; do
      cid="$("${compose[@]}" ps -q "$service" 2>/dev/null)" || cid=""
      state="" health=""
      if [[ -n "$cid" ]]; then
        state="$(docker inspect --format '{{.State.Status}}' "$cid" 2>/dev/null)" || state=""
        health="$(docker inspect --format '{{if .State.Health}}{{.State.Health.Status}}{{else}}none{{end}}' "$cid" 2>/dev/null)" || health=""
      fi
      if [[ "$state" == running && ( "$health" == healthy || "$health" == none ) ]]; then
        case "$service" in
          dashboard|operator-dashboard|studio|operator)
            local web_port=3000
            local web_path=/
            [[ "$service" != operator-dashboard && "$service" != operator ]] || web_port=3002
            [[ "$service" != studio ]] || web_path=/studio
            [[ "$service" != operator ]] || web_path=/admin
            if "${compose[@]}" exec -T "$service" node -e \
              "fetch('http://127.0.0.1:$web_port$web_path', {signal: AbortSignal.timeout(3000)}).then(r => process.exit(r.status < 400 ? 0 : 1)).catch(() => process.exit(1))" >/dev/null 2>&1; then break; fi ;;
          *) break ;;
        esac
      fi
      [[ $SECONDS -lt $deadline ]] || fail "Health verification timed out for $service; inspect privately. No automatic rollback."
      sleep 2
    done
  done
}

demo_preflight() {
  [[ "$stack" == servinexa-demo && "$dry_run" == false && "$action" != status ]] || return 0
  if [[ "$selection" != web && ( "$action" == deploy || "$action" == rollback ) ]]; then
    active_api="$("${compose[@]}" ps --all -q api)"
    if [[ -n "$active_api" ]]; then
      active_google="$(docker inspect --format '{{range .Config.Env}}{{if eq . "SERVINEXA_AUTH_MODE=google"}}google{{end}}{{end}}' "$active_api")"
      [[ "$active_google" != google || -n "$google_config" ]] ||
        fail "Google-authenticated API replacement requires --google-config; development fallback is forbidden."
      active_production="$(docker inspect --format '{{range .Config.Env}}{{if eq . "SERVINEXA_MODE=production"}}production{{end}}{{end}}' "$active_api")"
      [[ "$active_production" != production || "$production_web_chat" == true ]] ||
        fail "Production API replacement requires --production-web-chat; sandbox fallback is forbidden."
      active_website="$(docker inspect --format '{{range .Config.Env}}{{if eq . "SERVINEXA_WEBSITE_CHAT=public"}}public{{end}}{{end}}' "$active_api")"
      [[ "$active_website" != public || "$public_website_chat" == true ]] ||
        fail "Anonymous website API replacement requires --public-website-chat."
    fi
  fi
  [[ -r /proc/meminfo ]] || fail "Verify demo capacity on the intended Linux VM."
  available="$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)"
  minimum=3145728
  [[ "$action" != build && ( "$action" != deploy || "$no_build" == true ) ]] || minimum=6291456
  [[ "$available" =~ ^[0-9]+$ && "$available" -ge "$minimum" ]] ||
    fail "Insufficient spare RAM; do not risk existing services. Build elsewhere or approve capacity separately."
  free_disk="$(df -Pk "$root" | awk 'NR==2 {print $4}')"
  [[ "$free_disk" =~ ^[0-9]+$ && "$free_disk" -ge 8388608 ]] ||
    fail "At least 8 GiB spare deployment disk required."
  if docker volume inspect "${project}_demo-postgres" >/dev/null 2>&1; then
    owner="$(docker volume inspect --format '{{index .Labels "com.docker.compose.project"}}' "${project}_demo-postgres")"
    [[ "$owner" == "$project" ]] || fail "Existing volume does not belong to this demo."
  fi
  if [[ "$action" == deploy || "$action" == rollback ]]; then
    command -v ss >/dev/null 2>&1 || fail "Read-only host port inspection with ss is required."
    for entry in api:API_PORT studio:STUDIO_PORT operator:OPERATOR_PORT; do
      service="${entry%%:*}"; key="${entry#*:}"; port="$(read_value "$key")"
      if ss -H -ltn | awk '{print $4}' | grep -Eq ":${port}$"; then
        cid="$("${compose[@]}" ps -q "$service")"
        [[ -n "$cid" ]] || fail "A selected loopback port is occupied by another service."
        bindings="$(docker inspect --format '{{range $p,$bindings := .NetworkSettings.Ports}}{{range $bindings}}{{.HostIp}}:{{.HostPort}} {{end}}{{end}}' "$cid")"
        [[ " $bindings " == *" 127.0.0.1:$port "* ]] || fail "A selected port belongs to another deployment."
      fi
    done
  fi
}

printf 'Target: %s / %s; action: %s; image tag: %s\n' "$environment" "$project" "$action" "$version"
demo_preflight
if [[ ( "$action" == deploy || "$action" == rollback ) && "$nginx" == true && "$stack" == legacy ]]; then
  run docker network inspect signalstudio-app
fi
case "$action" in
  build) build_images ;;
  deploy|rollback)
    if [[ "$selection" == all && "$nginx" == false && "$stack" == legacy ]]; then run docker image inspect caddy:2-alpine; fi
    if [[ "$action" == deploy && "$no_build" == false ]]; then build_images; else retained_images; fi
    if [[ -n "$google_config" && "$selection" != web ]]; then
      run docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
        --entrypoint node "servinexa-demo-api:$version" \
        -e "require('node:fs').accessSync('/app/dist/bootstrap/google-schema.js')"
    fi
    if [[ "$production_web_chat" == true && "$selection" != web ]]; then
      run "${compose[@]}" run --rm -T --no-deps --pull never api node --input-type=module -e \
        "import {Pool} from 'pg';import {productionConfig,productionKeyDigest} from './dist/config/production.js';import {verifyDeploymentSchema} from './dist/bootstrap/schema.js';import {verifyGoogleSchema} from './dist/bootstrap/google-schema.js';import {verifyProductionSchema} from './dist/bootstrap/production-schema.js';const c=productionConfig(process.env),p=new Pool(c.database);try{if(process.env.SERVINEXA_DOCUMENTS==='private_postgres'&&!c.documents)throw new Error('Document adapter missing');if(process.env.SERVINEXA_WEBSITE_CHAT==='public'&&c.websiteChat!==true)throw new Error('Website adapter missing');await verifyDeploymentSchema(p,c.deployment,productionKeyDigest(c));await verifyGoogleSchema(p);await verifyProductionSchema(p);if(c.documents)await(await import('./dist/bootstrap/document-schema.js')).verifyDocumentSchema(p);if(c.websiteChat)await(await import('./dist/bootstrap/website-schema.js')).verifyWebsiteSchema(p)}finally{await p.end()}"
    fi
    # --no-deps prevents the existing migrate dependency from running implicitly.
    run "${compose[@]}" up -d --no-deps --no-build --pull never "${services[@]}"
    verify_health
    [[ "$action" != rollback ]] || printf 'Rollback targets retained application images; database schema was not changed.\n' ;;
  migrate)
    retained_images
    printf 'Explicit migration only. Review DDL and verify a restorable backup before execution.\n'
    if [[ "$stack" == servinexa-demo ]]; then
      if [[ "$production_web_chat" == true ]]; then
        run "${compose[@]}" run --rm -T --no-deps --pull never \
          -e "SERVINEXA_PRODUCTION_SCHEMA_APPROVED=$project" api node dist/bootstrap/provision-production.js
         run "${compose[@]}" run --rm -T --no-deps --pull never \
          -e "SERVINEXA_DOCUMENT_SCHEMA_APPROVED=$project" api node dist/bootstrap/provision-documents.js
         if [[ "$public_website_chat" == true ]]; then
          run "${compose[@]}" run --rm -T --no-deps --pull never \
            -e "SERVINEXA_WEBSITE_SCHEMA_APPROVED=$project" api node dist/bootstrap/provision-website-chat.js
         fi
      elif [[ -n "$google_config" ]]; then
        run "${compose[@]}" run --rm -T --no-deps --pull never \
          -e SERVINEXA_GOOGLE_SCHEMA_APPROVED=true api node dist/bootstrap/google-provision.js
      else
      run docker image inspect postgres:16-alpine
      run "${compose[@]}" up -d --no-deps --no-build --pull never database
      if [[ "$dry_run" == true ]]; then
        printf '[dry-run] Wait for the isolated demo database health check.\n'
      else
        deadline=$((SECONDS + 60))
        while true; do
          cid="$("${compose[@]}" ps -q database)"
          health="$(docker inspect --format '{{.State.Health.Status}}' "$cid" 2>/dev/null)" || health=""
          [[ "$health" != healthy ]] || break
          [[ $SECONDS -lt $deadline ]] || fail "Demo database readiness timed out."
          sleep 2
        done
      fi
      run "${compose[@]}" run --rm -T --no-deps -e "DEMO_SCHEMA_APPROVED=$project" migrate
      fi
    else
      run "${compose[@]}" run --rm -T --no-deps --pull never migrate python -m alembic current
      run "${compose[@]}" run --rm -T --no-deps --pull never migrate python -m alembic upgrade head
    fi ;;
  status)
    run "${compose[@]}" ps "${services[@]}"
    verify_health ;;
esac
if [[ "$dry_run" == true ]]; then
  printf 'SUCCESS: Dry run complete; no images, containers, databases or cloud resources changed.\n'
else
  printf 'SUCCESS: %s completed for %s.\n' "$action" "$project"
fi
