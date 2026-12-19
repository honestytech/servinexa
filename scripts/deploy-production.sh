#!/usr/bin/env bash
set -euo pipefail

fail() { printf 'ERROR: %s\n' "$1" >&2; exit 1; }
usage() {
  cat <<'EOF'
Usage: bash scripts/deploy-production.sh status|deploy|rollback [OPTIONS]
  --env-file PATH       Protected production configuration (default: .env.servinexa)
  --version TAG         Unique retained image tag; required for all actions
  --confirm-project ID  Explicit approval of the selected Compose project
  --backup-confirmed    Attest that a fresh backup has actually been restored
  --public-homepage     Require public UI without Basic auth and protected APIs
  --whatsapp-review-config PATH  Explicitly enable the operator review tool with a protected file
  --meta-review-config PATH      Explicitly enable the isolated password review sandbox
  --meta-webhook-config PATH     Enable callback verification only; message ingress stays inactive
  --meta-webhook-ingress-config PATH  Enable the approved durable own/partner inbox; no sends
  --meta-workflow-config PATH    Separately enable governed Studio execution and Meta replies
  --meta-number-transfers        Enforce separately provisioned immutable number-transfer history
  --native-http-secrets PATH     Owner-only raw action-secret environment file (Compose 2.30+)
  --scoped-activation-policy PATH  Enable independently governed grants using the shared approved catalog
  --managed-meta-config PATH      Enable indexed customer Meta routes using the shared app/pin template
  --meta-onboarding               Separately enable approved customer Embedded Signup
  --dry-run             Validate configuration and print commands without mutations

Production-only: Google authentication, retained images and existing storage.
No Python/legacy application stack, simulation credentials, builds, provisioning or migrations.
Host Python 3 standard-library support is required for file and lock supervision.
Live deployment resources require volatile /run; dry-run fixtures may use an explicit owner-private TMPDIR.
The existing database container must be running; storage cutover is a separate operation.
EOF
}
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
deployment_lock_directory=""
deployment_lock_pid=""
deployment_supervisor_pid=""
action="${1:-}"
if [[ "$action" == --help || "$action" == -h ]]; then usage; exit 0; fi
[[ $# -gt 0 ]] || { usage; exit 1; }
shift
env_file="$root/.env.servinexa" version="" confirmation="" review_config="" meta_review_config="" meta_webhook_config="" meta_webhook_ingress_config="" meta_workflow_config=""
scoped_policy="" managed_meta_config="" meta_onboarding=false
meta_number_transfers=false native_http_secrets=""
backup=false dry_run=false public_homepage=false
while [[ $# -gt 0 ]]; do
  case "$1" in
    --env-file|--version|--confirm-project|--whatsapp-review-config|--meta-review-config|--meta-webhook-config|--meta-webhook-ingress-config|--meta-workflow-config|--scoped-activation-policy|--managed-meta-config|--native-http-secrets)
      [[ $# -ge 2 && -n "$2" && "$2" != --* ]] || fail "Missing option value."
      case "$1" in
        --env-file) env_file="$2" ;;
        --version) version="$2" ;;
        --confirm-project) confirmation="$2" ;;
        --whatsapp-review-config) review_config="$2" ;;
        --meta-review-config) meta_review_config="$2" ;;
        --meta-webhook-config) meta_webhook_config="$2" ;;
        --meta-webhook-ingress-config) meta_webhook_ingress_config="$2" ;;
        --meta-workflow-config) meta_workflow_config="$2" ;;
        --scoped-activation-policy) scoped_policy="$2" ;;
        --managed-meta-config) managed_meta_config="$2" ;;
        --native-http-secrets) native_http_secrets="$2" ;;
      esac
      shift 2 ;;
    --backup-confirmed) backup=true; shift ;;
    --meta-onboarding) meta_onboarding=true; shift ;;
    --meta-number-transfers) meta_number_transfers=true; shift ;;
    --public-homepage) public_homepage=true; shift ;;
    --dry-run) dry_run=true; shift ;;
    *) fail "Unknown production option." ;;
  esac
done
case "$action" in status|deploy|rollback) ;; *) fail "Production supports status, deploy and rollback only." ;; esac
[[ "$public_homepage" == false || "$action" == deploy ]] ||
  fail "Public homepage acceptance applies to a new deployment only."
[[ "$version" =~ ^20[0-9]{6}T[0-9]{6}Z-[a-z-]+$ ]] || fail "Select a unique retained release tag."
[[ "$env_file" == /* ]] || env_file="$root/$env_file"
protected() {
  [[ -f "$1" && ! -L "$1" && -r "$1" ]] || fail "Protected configuration must be an existing regular file."
  local mode
  mode="$(stat -c '%a' "$1" 2>/dev/null || stat -f '%Lp' "$1")"
  [[ "$mode" == 400 || "$mode" == 600 ]] || fail "Configuration must be owner-only."
}
initialize_deployment_resources() {
  [[ -z "${deployment_lock_directory:-}" ]] || return 0
  command -v python3 >/dev/null 2>&1 ||
    fail "Python 3 standard-library support is required for private snapshots and supervised deployment."
  deployment_lock_directory="$(python3 - "$dry_run" <<'SERVINEXA_DEPLOYMENT_RUNTIME'
import os
import secrets
import stat
import sys

descriptors = []
created = None
try:
    fixture = sys.argv[1] == "true" and "TMPDIR" in os.environ
    runtime = os.environ["TMPDIR"] if fixture else "/run"
    if not os.path.isabs(runtime) or os.path.normpath(runtime) != runtime:
        raise ValueError()
    if not fixture:
        if sys.platform != "linux":
            raise ValueError()
        mounts = []
        with open("/proc/self/mountinfo", encoding="ascii") as source:
            for line in source:
                before, after = line.rstrip("\n").split(" - ", 1)
                mount = before.split()[4]
                if runtime == mount or runtime.startswith(mount.rstrip("/") + "/"):
                    mounts.append((len(mount), int(before.split()[0]), after.split()[0]))
        if not mounts or max(mounts)[2] != "tmpfs":
            raise ValueError()
    flags = os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW
    directory = os.open("/", flags)
    descriptors.append(directory)
    for part in runtime.split("/")[1:]:
        if not part or part in (".", ".."):
            raise ValueError()
        directory = os.open(part, flags, dir_fd=directory)
        descriptors.append(directory)
    for descriptor in descriptors:
        info = os.fstat(descriptor)
        if not stat.S_ISDIR(info.st_mode) or info.st_uid not in (0, os.geteuid()) or info.st_mode & 0o022:
            raise ValueError()
    if fixture and (os.fstat(directory).st_uid != os.geteuid() or os.fstat(directory).st_mode & 0o077):
        raise ValueError()
    os.umask(0o077)
    for attempt in range(10):
        name = "servinexa-production-" + secrets.token_hex(16)
        try:
            os.mkdir(name, 0o700, dir_fd=directory)
            created = name
            break
        except FileExistsError:
            pass
    if created is None:
        raise ValueError()
    result = os.path.join(runtime, created)
    held, named = os.fstat(directory), os.stat(runtime, follow_symlinks=False)
    if (held.st_dev, held.st_ino) != (named.st_dev, named.st_ino):
        raise ValueError()
    print(result)
except (OSError, ValueError):
    if created is not None:
        os.rmdir(created, dir_fd=directory)
    sys.exit(1)
finally:
    for descriptor in reversed(descriptors):
        os.close(descriptor)
SERVINEXA_DEPLOYMENT_RUNTIME
  )" || fail "Secure volatile /run runtime storage is required; dry-run fixtures require an explicit private TMPDIR."
  deployment_lock_pid=""
  deployment_supervisor_pid=""
  trap cleanup_deployment_resources EXIT
  trap 'exit 130' INT
  trap 'exit 143' TERM
}
cleanup_deployment_resources() {
  local result=$? attempt
  trap - EXIT
  trap '' INT TERM
  if [[ -n "${deployment_supervisor_pid:-}" ]]; then
    if jobs -pr | grep -Fxq "$deployment_supervisor_pid"; then
      kill -TERM "$deployment_supervisor_pid" 2>/dev/null || true
    fi
    for attempt in 1 2 3 4 5 6 7 8 9 10 11 12 13 14 15 16 17 18 19 20; do
      kill -0 "$deployment_supervisor_pid" 2>/dev/null || break
      sleep 0.1
    done
    if jobs -pr | grep -Fxq "$deployment_supervisor_pid"; then
      kill -KILL "$deployment_supervisor_pid" 2>/dev/null || true
    fi
    wait "$deployment_supervisor_pid" 2>/dev/null || true
  fi
  if [[ -n "${deployment_lock_pid:-}" ]]; then
    python3 - 3>&3 >/dev/null 2>&1 <<'SERVINEXA_RELEASE_LOCK' || true
import os
try:
    os.set_blocking(3, False)
    os.write(3, b"SELECT pg_advisory_unlock(hashtextextended('meta.number-transfer.deployment',770621));\n\\q\n")
except OSError:
    pass
SERVINEXA_RELEASE_LOCK
    exec 3>&-
    for attempt in 1 2 3 4 5 6 7 8 9 10; do
      kill -0 "$deployment_lock_pid" 2>/dev/null || break
      sleep 0.1
    done
    if jobs -pr | grep -Fxq "$deployment_lock_pid"; then
      kill -TERM "$deployment_lock_pid" 2>/dev/null || true
      sleep 0.1
      if jobs -pr | grep -Fxq "$deployment_lock_pid"; then
        kill -KILL "$deployment_lock_pid" 2>/dev/null || true
      fi
    fi
    wait "$deployment_lock_pid" 2>/dev/null || true
  fi
  if [[ -n "${deployment_lock_directory:-}" ]]; then
    rm -f -- "$deployment_lock_directory/input" "$deployment_lock_directory/output" \
      "$deployment_lock_directory/error" "$deployment_lock_directory/native-http.env" "$deployment_lock_directory/captured.output"
    rmdir -- "$deployment_lock_directory"
  fi
  return "$result"
}
snapshot_native_http_secrets() {
  initialize_deployment_resources
  python3 - "$native_http_secrets" "$deployment_lock_directory" "$env_file" "$root" <<'SERVINEXA_NATIVE_SECRET_SNAPSHOT'
import os
import re
import stat
import sys

def snapshot():
    source, destination, configuration, root = sys.argv[1:]
    trusted = {0, os.geteuid(), os.stat(root, follow_symlinks=False).st_uid}
    if os.geteuid() == 0 and os.environ.get("SUDO_UID", "").isdigit():
        trusted.add(int(os.environ["SUDO_UID"]))
    descriptors = []
    def opened(path, flags, parent=None, mode=0o600):
        fd = os.open(path, flags | os.O_NOFOLLOW | os.O_CLOEXEC, mode, dir_fd=parent)
        descriptors.append(fd)
        return fd
    def identity(info):
        return (info.st_dev, info.st_ino, info.st_uid, info.st_mode, info.st_nlink,
                info.st_size, info.st_mtime_ns, info.st_ctime_ns)
    try:
        if not os.path.isabs(source) or os.path.normpath(source) != source:
            raise ValueError()
        parts = source.split("/")[1:]
        parent = opened("/", os.O_RDONLY | os.O_DIRECTORY)
        for component in parts[:-1]:
            parent = opened(component, os.O_RDONLY | os.O_DIRECTORY, parent)
            info = os.fstat(parent)
            if info.st_uid not in trusted or info.st_mode & 0o022:
                raise ValueError()
        info = os.fstat(parent)
        if info.st_mode & 0o077 or not info.st_mode & 0o100:
            raise ValueError()
        before = os.stat(parts[-1], dir_fd=parent, follow_symlinks=False)
        fd = opened(parts[-1], os.O_RDONLY | os.O_NONBLOCK, parent)
        info = os.fstat(fd)
        if (identity(before) != identity(info) or not stat.S_ISREG(info.st_mode) or
                info.st_uid not in trusted or stat.S_IMODE(info.st_mode) not in (0o400, 0o600) or
                info.st_nlink != 1 or info.st_size < 1 or info.st_size > 65536):
            raise ValueError()
        data = bytearray()
        while len(data) <= 65536:
            chunk = os.read(fd, min(8192, 65537 - len(data)))
            if not chunk:
                break
            data.extend(chunk)
        if (len(data) != info.st_size or identity(os.fstat(fd)) != identity(info) or
                identity(os.stat(parts[-1], dir_fd=parent, follow_symlinks=False)) != identity(info)):
            raise ValueError()
        text = data.decode("ascii")
        if any(ord(char) < 32 and char != "\n" or ord(char) > 126 for char in text):
            raise ValueError()
        with open(configuration, encoding="utf-8") as stream:
            configured = {line.split("=", 1)[0] for line in stream}
        names = set()
        for line in text.split("\n"):
            if not line:
                continue
            entry = re.fullmatch(r"(SERVINEXA_OPERATION_SECRET_[A-Z0-9_]{1,100})=(.+)", line)
            if not entry or len(entry[2]) > 4096 or entry[1] in names or entry[1] in configured:
                raise ValueError()
            names.add(entry[1])
        if not names or len(names) > 32:
            raise ValueError()
        target = opened(destination, os.O_RDONLY | os.O_DIRECTORY)
        info = os.fstat(target)
        if info.st_uid != os.geteuid() or stat.S_IMODE(info.st_mode) != 0o700:
            raise ValueError()
        output = opened("native-http.env", os.O_WRONLY | os.O_CREAT | os.O_EXCL, target)
        with os.fdopen(os.dup(output), "wb") as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
        os.fchmod(output, 0o400)
    finally:
        for fd in reversed(descriptors):
            os.close(fd)

try:
    snapshot()
except Exception:
    print("Native action secrets require a stable trusted owner-private file, private parent and bounded literal values.", file=sys.stderr)
    sys.exit(1)
SERVINEXA_NATIVE_SECRET_SNAPSHOT
}
protected "$env_file"
read_value() {
  local line value="" count=0
  while IFS= read -r line || [[ -n "$line" ]]; do
    line="${line%$'\r'}"
    if [[ "$line" == "$1="* ]]; then
      value="${line#*=}"; count=$((count + 1))
    fi
  done < "$env_file"
  [[ "$count" == 1 && -n "$value" && "$value" != *'${'* && "$value" != *'$('* &&
     "$value" != *'`'* && "$value" != YOUR_* && "$value" != RETAIN_* ]] ||
    fail "Use one explicit literal value for $1."
  printf '%s' "$value"
}
keys=(COMPOSE_PROJECT_NAME DEPLOY_HOSTNAME GCP_PROJECT_ID TARGET_PLATFORM DEPLOY_ID
  POSTGRES_DB POSTGRES_USER POSTGRES_VOLUME POSTGRES_PASSWORD
  SERVINEXA_EXECUTION_KEY SERVINEXA_WHATSAPP_KEY SERVINEXA_GOOGLE_CONFIG_HOST
  API_PORT STUDIO_PORT OPERATOR_PORT)
for key in "${keys[@]}"; do
  value="$(read_value "$key")"
  export "$key=$value"
done
project="$COMPOSE_PROJECT_NAME"
[[ "$project" =~ ^servinexa-[a-z0-9-]{1,32}$ && "$project" != servinexa-demo-* ]] ||
  fail "Select a neutral dedicated servinexa-* Compose project."
[[ "$DEPLOY_HOSTNAME" == "$(hostname)" ]] || fail "Configuration belongs to another host."
[[ "$TARGET_PLATFORM" == linux/amd64 || "$TARGET_PLATFORM" == linux/arm64 ]] || fail "Unsupported target architecture."
[[ "$POSTGRES_VOLUME" =~ ^[a-zA-Z0-9][a-zA-Z0-9_.-]*$ ]] || fail "Invalid existing volume name."
[[ "$DEPLOY_ID" =~ ^servinexa-demo-[a-z0-9-]{1,32}$ &&
   "$POSTGRES_DB" == servinexa_demo && "$POSTGRES_USER" == servinexa_demo ]] ||
  fail "Retain the existing immutable storage identity; new-store provisioning is not supported."
[[ "${#POSTGRES_PASSWORD}" -ge 24 && "$SERVINEXA_EXECUTION_KEY" =~ ^[a-f0-9]{64}$ &&
   "$SERVINEXA_WHATSAPP_KEY" =~ ^[a-f0-9]{64}$ &&
   "$SERVINEXA_EXECUTION_KEY" != "$SERVINEXA_WHATSAPP_KEY" ]] || fail "Retain valid independent production keys."
ports=""
for key in API_PORT STUDIO_PORT OPERATOR_PORT; do
  value="$(read_value "$key")"
  [[ "$value" =~ ^[0-9]{4,5}$ && $((10#$value)) -ge 1024 && $((10#$value)) -le 65535 &&
     " $ports " != *" $value "* ]] || fail "Select distinct unprivileged loopback ports."
  ports="$ports $value"
done
protected "$SERVINEXA_GOOGLE_CONFIG_HOST"
[[ "$action" == status || "$dry_run" == true ||
   ( "$confirmation" == "$project" && "$backup" == true ) ]] ||
  fail "Production changes require matching --confirm-project and --backup-confirmed."
endpoint="${DOCKER_HOST:-}"
if [[ -n "${DOCKER_CONTEXT:-}" ]]; then
  endpoint="$(docker context inspect "$DOCKER_CONTEXT" --format '{{.Endpoints.docker.Host}}')"
elif [[ -z "$endpoint" ]]; then
  endpoint="$(docker context inspect --format '{{.Endpoints.docker.Host}}')"
fi
[[ "$endpoint" == unix://* ]] || fail "Use a local Docker socket on the approved VM."
export APP_VERSION="$version"
compose=(docker compose --project-name "$project" --env-file "$env_file" -f "$root/compose.gcp.servinexa.yml")
if [[ -n "$review_config" ]]; then
  [[ "$review_config" == /* ]] || fail "Select an absolute protected review configuration."
  protected "$review_config"
  export SERVINEXA_WHATSAPP_REVIEW_CONFIG_HOST="$review_config"
  compose+=(-f "$root/compose.gcp.whatsapp-review.yml")
fi
if [[ -n "$meta_review_config" ]]; then
  [[ -n "$review_config" && "$meta_review_config" == /* ]] ||
    fail "The review sandbox requires explicit protected sender and sandbox configurations."
  protected "$meta_review_config"
  export SERVINEXA_META_REVIEW_CONFIG_HOST="$meta_review_config"
  compose+=(-f "$root/compose.gcp.meta-review.yml")
fi
if [[ -n "$meta_webhook_config" ]]; then
  [[ -z "$meta_webhook_ingress_config" ]] || fail "Choose one Meta webhook mode."
  [[ "$meta_webhook_config" == /* ]] || fail "Select an absolute protected webhook configuration."
  protected "$meta_webhook_config"
  export SERVINEXA_META_WEBHOOK_CONFIG_HOST="$meta_webhook_config"
  compose+=(-f "$root/compose.gcp.meta-webhook.yml")
fi
if [[ -n "$meta_webhook_ingress_config" ]]; then
  [[ "$meta_webhook_ingress_config" == /* ]] || fail "Select an absolute protected shared webhook configuration."
  protected "$meta_webhook_ingress_config"
  export SERVINEXA_META_WEBHOOK_CONFIG_HOST="$meta_webhook_ingress_config"
  compose+=(-f "$root/compose.gcp.meta-webhook-ingress.yml")
fi
if [[ -n "$meta_workflow_config" ]]; then
  [[ -n "$meta_webhook_ingress_config" && "$meta_workflow_config" == /* ]] ||
    fail "Meta workflow execution requires shared ingress and an absolute protected configuration."
  protected "$meta_workflow_config"
  export SERVINEXA_META_WORKFLOW_CONFIG_HOST="$meta_workflow_config"
  compose+=(-f "$root/compose.gcp.meta-workflow.yml")
fi
if [[ "$meta_number_transfers" == true ]]; then
  [[ -n "$meta_webhook_ingress_config" ]] || fail "Number transfers require explicit durable shared ingress."
  compose+=(-f "$root/compose.gcp.meta-number-transfers.yml")
fi
if [[ -n "$native_http_secrets" ]]; then
  [[ -n "$meta_workflow_config" && "$native_http_secrets" == /* ]] ||
    fail "Native action secrets require a protected absolute file and explicit Meta workflow configuration."
  compose_version="$(docker compose version --short)"
  [[ "$compose_version" =~ ^v?([0-9]+)\.([0-9]+)\.([0-9]+)([-+].*)?$ ]] ||
    fail "Cannot verify Compose raw environment-file support."
  [[ "${BASH_REMATCH[1]}" -gt 2 ||
     ( "${BASH_REMATCH[1]}" -eq 2 && "${BASH_REMATCH[2]}" -ge 30 ) ]] ||
    fail "Native action secrets require Compose 2.30 or later."
  snapshot_native_http_secrets || fail "Native action secret snapshot rejected."
  export SERVINEXA_NATIVE_HTTP_SECRETS_HOST="$deployment_lock_directory/native-http.env"
  compose+=(-f "$root/compose.gcp.native-http-secrets.yml")
fi
if [[ -n "$scoped_policy" ]]; then
  [[ "$scoped_policy" == /* ]] || fail "Select an absolute protected reusable policy catalog."
  protected "$scoped_policy"
  export SERVINEXA_PRODUCTION_MARKET_CONFIG_HOST="$scoped_policy"
  compose+=(-f "$root/compose.gcp.scoped-activation.yml")
fi
if [[ -n "$managed_meta_config" ]]; then
  [[ -n "$scoped_policy" && -n "$meta_workflow_config" && "$managed_meta_config" == /* ]] ||
    fail "Managed Meta requires scoped policy approval, durable ingress and workflow execution."
  protected "$managed_meta_config"
  export SERVINEXA_MANAGED_META_CONFIG_HOST="$managed_meta_config"
  compose+=(-f "$root/compose.gcp.managed-meta.yml")
fi
if [[ "$meta_onboarding" == true ]]; then
  [[ -n "$managed_meta_config" ]] || fail "Embedded Signup requires explicitly managed Meta routing."
  for key in SERVINEXA_META_ONBOARDING_APPROVAL_REFERENCE SERVINEXA_META_ONBOARDING_APP_ID \
    SERVINEXA_META_ONBOARDING_LOGIN_CONFIGURATION_ID SERVINEXA_META_ONBOARDING_APP_SECRET \
    SERVINEXA_META_ONBOARDING_DEBUG_TOKEN SERVINEXA_META_ONBOARDING_GRAPH_VERSION \
    SERVINEXA_META_ONBOARDING_GRAPH_ADDRESSES SERVINEXA_META_ONBOARDING_STUDIO_ORIGIN; do
    value="$(read_value "$key")"
    export "$key=$value"
  done
  compose+=(-f "$root/compose.gcp.meta-onboarding.yml")
fi
"${compose[@]}" config --quiet >/dev/null 2>&1 || fail "Invalid production composition."
supervise_deployment_command() {
  # The Python harness owns stdin; supervised commands must not read from it.
  python3 - "$deployment_lock_pid" "$deployment_lock_directory/output" \
    "$deployment_backend_pid" "$deployment_lock_nonce" "$@" 3>&3 <<'SERVINEXA_DEPLOYMENT_SUPERVISOR' &
import os
import re
import secrets
import signal
import subprocess
import sys
import time

client, output, backend, owner = sys.argv[1:5]
command = sys.argv[5:]
child = None
class LostSession(Exception):
    pass
def interrupted(signum, frame):
    raise LostSession()
signal.signal(signal.SIGTERM, interrupted)
signal.signal(signal.SIGINT, interrupted)
def stop_command():
    if child is None or child.poll() is not None:
        return
    try:
        os.killpg(child.pid, signal.SIGTERM)
    except ProcessLookupError:
        pass
    try:
        child.wait(timeout=1)
    except subprocess.TimeoutExpired:
        pass
    try:
        os.killpg(child.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    child.wait()
def heartbeat():
    marker = "servinexa-deployment-heartbeat:" + secrets.token_hex(16)
    with open(output, "rb") as stream:
        stream.seek(0, os.SEEK_END)
        query = (
            "WITH k AS (SELECT hashtextextended('meta.number-transfer.deployment',770621) value) "
            "SELECT '" + marker + "' FROM k WHERE pg_backend_pid()=" + backend +
            " AND current_setting('servinexa.deployment_owner',true)='" + owner + "'"
            " AND EXISTS(SELECT 1 FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='advisory'"
            " AND classid=((k.value>>32)&4294967295)::oid AND objid=(k.value&4294967295)::oid"
            " AND objsubid=1 AND mode='ExclusiveLock' AND granted);\n"
        ).encode("ascii")
        try:
            os.kill(int(client), 0)
            os.set_blocking(3, False)
            if os.write(3, query) != len(query):
                raise LostSession()
        except OSError:
            raise LostSession() from None
        deadline = time.monotonic() + 2
        received = b""
        while time.monotonic() < deadline:
            received += stream.read(4096)
            if marker.encode("ascii") in received.splitlines():
                return
            if len(received) > 65536:
                raise LostSession()
            time.sleep(0.05)
    raise LostSession()
try:
    if not backend.isdigit() or not re.fullmatch(r"[a-z0-9-]+", owner):
        raise LostSession()
    heartbeat()
    if command:
        child = subprocess.Popen(command, start_new_session=True, close_fds=True)
        checked = time.monotonic()
        while child.poll() is None:
            if time.monotonic() - checked >= 0.5:
                heartbeat()
                checked = time.monotonic()
            time.sleep(0.05)
        heartbeat()
        sys.exit(child.returncode if child.returncode >= 0 else 128 - child.returncode)
except (LostSession, OSError):
    stop_command()
    sys.exit(76)
finally:
    if child is not None and child.poll() is None:
        stop_command()
SERVINEXA_DEPLOYMENT_SUPERVISOR
  deployment_supervisor_pid=$!
  local result=0
  wait "$deployment_supervisor_pid" || result=$?
  deployment_supervisor_pid=""
  return "$result"
}
assert_deployment_lock() {
  if [[ -n "${deployment_lock_pid:-}" ]]; then
    supervise_deployment_command >/dev/null 2>&1 ||
      fail "Production deployment lock lost; inspect privately. No automatic rollback."
  fi
}
capture() {
  if [[ -z "${deployment_lock_pid:-}" ]]; then "$@"; return; fi
  local result=0
  supervise_deployment_command "$@" || result=$?
  if [[ "$result" == 76 ]]; then
    printf 'ERROR: Production deployment lock lost; inspect privately. No automatic rollback.\n' >&2
  fi
  return "$result"
}
capture_into() {
  local destination="$1" result=0 mask
  shift
  initialize_deployment_resources
  mask="$(umask)"
  umask 077
  : > "$deployment_lock_directory/captured.output"
  umask "$mask"
  capture "$@" > "$deployment_lock_directory/captured.output" || result=$?
  if [[ "$result" == 0 ]]; then
    printf -v "$destination" '%s' "$(< "$deployment_lock_directory/captured.output")"
  fi
  rm -f -- "$deployment_lock_directory/captured.output"
  return "$result"
}
run() {
  assert_deployment_lock
  if [[ "$dry_run" == true ]]; then printf '[dry-run]'; printf ' %q' "$@"; printf '\n'
  else
    local result=0
    capture "$@" >/dev/null 2>&1 || result=$?
    [[ "$result" != 76 ]] ||
      fail "Production deployment lock lost; inspect privately. No automatic rollback."
    [[ "$result" == 0 ]] || fail "Operation failed; inspect privately. No automatic rollback."
  fi
}
if [[ "$action" == status ]]; then "${compose[@]}" ps; exit; fi
if [[ "$dry_run" == false ]]; then
  [[ "$(awk '/^MemAvailable:/ {print $2}' /proc/meminfo)" -ge 3145728 ]] ||
    fail "Insufficient spare memory for a production rollout."
  [[ "$(df -Pk "$root" | awk 'NR==2 {print $4}')" -ge 8388608 ]] ||
    fail "At least 8 GiB spare deployment disk required."
  case "$(uname -m)" in x86_64) actual=linux/amd64 ;; arm64|aarch64) actual=linux/arm64 ;; *) fail "Unsupported host."; esac
  [[ "$actual" == "$TARGET_PLATFORM" ]] || fail "Target architecture does not match the host."
  actual_project="$(curl --fail --silent --show-error --noproxy '*' --connect-timeout 2 --max-time 5 \
    -H 'Metadata-Flavor: Google' http://metadata.google.internal/computeMetadata/v1/project/project-id)" ||
    fail "Cannot verify the approved GCP project."
  [[ "$actual_project" == "$GCP_PROJECT_ID" ]] || fail "GCP project does not match."
  database="$("${compose[@]}" ps -q database)"
  [[ -n "$database" && "$(docker inspect --format '{{.State.Health.Status}}' "$database")" == healthy ]] ||
    fail "The existing dedicated database must already be healthy."
  [[ "$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Name}}{{end}}{{end}}' "$database")" == "$POSTGRES_VOLUME" ]] ||
    fail "Database volume does not match the approved existing storage."
fi
run docker volume inspect "$POSTGRES_VOLUME"
for service in api studio operator; do run docker image inspect "servinexa-$service:$version"; done
acquire_deployment_lock() {
  initialize_deployment_resources
  deployment_lock_nonce="servinexa-$$-$RANDOM-$RANDOM"
  mkfifo "$deployment_lock_directory/input"
  docker exec -i "$database" psql -X -qAt -v ON_ERROR_STOP=1 \
    -U "$POSTGRES_USER" -d "$POSTGRES_DB" \
    < "$deployment_lock_directory/input" > "$deployment_lock_directory/output" \
    2> "$deployment_lock_directory/error" &
  deployment_lock_pid=$!
  exec 3>"$deployment_lock_directory/input"
  printf "%s\n" "SET statement_timeout='30s'; SELECT pg_advisory_lock(hashtextextended('meta.number-transfer.deployment',770621)); SELECT set_config('servinexa.deployment_owner','$deployment_lock_nonce',false); SET statement_timeout='2s'; SELECT 'servinexa-deployment-locked:'||pg_backend_pid();" >&3
  local deadline=$((SECONDS + 35))
  until grep -Eq '^servinexa-deployment-locked:[0-9]+$' "$deployment_lock_directory/output" 2>/dev/null; do
    [[ "$SECONDS" -lt "$deadline" ]] && kill -0 "$deployment_lock_pid" 2>/dev/null ||
      fail "Cannot acquire the production deployment/number-transfer lock."
    sleep 0.1
  done
  deployment_backend_pid="$(sed -n 's/^servinexa-deployment-locked:\([0-9][0-9]*\)$/\1/p' "$deployment_lock_directory/output")"
  assert_deployment_lock
}
if [[ "$dry_run" == false ]]; then acquire_deployment_lock; fi
current_authority=unknown
if [[ "$dry_run" == false ]]; then
  capture_into current_api "${compose[@]}" ps -q api ||
    fail "Cannot inspect the current API authority."
  current_authority=disabled
  if [[ -n "$current_api" ]]; then
    [[ "$current_api" != *$'\n'* ]] || fail "Expected one current API container."
    capture_into current_authority docker exec "$current_api" node --input-type=module -e \
      "import{productionConfig}from'./dist/config/production.js';const c=productionConfig(process.env);process.stdout.write([c.scopedActivation,c.managedMeta,c.metaOnboarding].some(Boolean)?'enabled':'disabled')" 2>/dev/null ||
      fail "Cannot inspect the current API authority."
    [[ "$current_authority" == enabled || "$current_authority" == disabled ]] ||
      fail "Invalid current API authority inspection."
  fi
fi
activation_preflight="$(cat <<'SERVINEXA_ACTIVATION_PREFLIGHT'
import { statSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { Pool } from 'pg';
import { productionConfig } from './dist/config/production.js';
const selected = process.argv.slice(1);
if (selected.length !== 4 || selected.slice(0, 3).some(value => value !== 'true' && value !== 'false') ||
    !['enabled', 'disabled'].includes(selected[3]))
  throw new Error('Explicit activation preflight requirements required');
const config = productionConfig(process.env);
const fields = ['scopedActivation', 'managedMeta', 'metaOnboarding'];
const modes = ['SERVINEXA_SCOPED_ACTIVATION', 'SERVINEXA_MANAGED_META', 'SERVINEXA_META_ONBOARDING'];
const requested = fields.map((field, index) => selected[index] === 'true' ||
  (process.env[modes[index]] ?? 'disabled') !== 'disabled' || Boolean(config[field]));
requested[0] ||= Boolean(process.env.SERVINEXA_SCOPED_ACTIVATION_APPROVED);
requested[1] ||= Boolean(process.env.SERVINEXA_MANAGED_META_APPROVED || process.env.SERVINEXA_MANAGED_META_CONFIG_FILE);
requested[2] ||= Object.entries(process.env).some(([key, value]) =>
  key.startsWith('SERVINEXA_META_ONBOARDING_') && key !== 'SERVINEXA_META_ONBOARDING_SCHEMA_APPROVED' && Boolean(value));
if (requested[2]) requested[1] = true;
if (requested[1]) requested[0] = true;
const verifierUrl = pathToFileURL(resolve('dist/bootstrap/production-activation-schema.js'));
const verifierFile = statSync(verifierUrl, { throwIfNoEntry: false });
const supported = verifierFile !== undefined;
if (supported && !verifierFile.isFile())
  throw new Error('Target activation schema verifier is not a regular file');
if (requested.some(Boolean) && (!supported || fields.some((field, index) => requested[index] && !config[field])))
  throw new Error('Target image cannot qualify the requested production authority');
if (selected[3] === 'enabled' && (!supported || !config.scopedActivation))
  throw new Error('Current API authority must be quiesced before selecting a non-enforcing target');
const pool = new Pool({ ...config.database, max: 1, connectionTimeoutMillis: 3000, statement_timeout: 10000, query_timeout: 10000 });
try {
  const transferTable = (await pool.query("SELECT to_regclass('servinexa_meta_number_transfers') transfers")).rows[0].transfers;
  const hasTransfers = transferTable &&
    (await pool.query('SELECT 1 FROM servinexa_meta_number_transfers LIMIT 1')).rows.length > 0;
  const transferRequested = (process.env.SERVINEXA_META_NUMBER_TRANSFERS ?? 'disabled') !== 'disabled' ||
    Boolean(process.env.SERVINEXA_META_NUMBER_TRANSFERS_APPROVED) || Boolean(config.metaNumberTransfers);
  const transferUrl = pathToFileURL(resolve('dist/infrastructure/meta-number-transfer.js'));
  const transferFile = statSync(transferUrl, { throwIfNoEntry: false });
  if ((hasTransfers || transferRequested) &&
      (!transferFile?.isFile() || !config.metaNumberTransfers || !config.metaWebhookIngress))
    throw new Error('Persisted number transfers require an enforcing target image and exact ingress configuration');
  if (transferFile?.isFile()) {
    const target = await import(transferUrl.href);
    if (config.metaNumberTransfers) {
      await target.verifyMetaNumberTransferSchema(pool, config.executionKey);
      await new target.PostgresMetaNumberTransfers(pool, config.executionKey, () => Date.now() / 1000)
        .verifyConfiguration(config.metaWebhookIngress);
    } else await target.assertMetaNumberTransfersDisabled(pool);
  }
  if (!config.scopedActivation) {
    const grants = (await pool.query("SELECT to_regclass('servinexa_production_scoped_grants') grants")).rows[0].grants;
    if (grants && (await pool.query('SELECT 1 FROM servinexa_production_scoped_grants LIMIT 1')).rows.length)
      throw new Error('Persisted scoped authority cannot be bypassed by the target image');
    const suspensions = (await pool.query("SELECT to_regclass('servinexa_production_workspace_suspensions') suspensions")).rows[0].suspensions;
    if (suspensions && (await pool.query("SELECT 1 FROM servinexa_production_workspace_suspensions WHERE state='suspended' LIMIT 1")).rows.length)
      throw new Error('A suspended workspace requires its scoped authority gate');
  }
  if (supported) {
    const target = await import(verifierUrl.href);
    if (typeof target.verifyProductionActivationSchemas !== 'function')
      throw new Error('Target activation schema verifier is invalid');
    await target.verifyProductionActivationSchemas(pool, config);
  }
} finally { await pool.end(); }
SERVINEXA_ACTIVATION_PREFLIGHT
)"
scoped_required=false managed_required=false
[[ -z "$scoped_policy" ]] || scoped_required=true
[[ -z "$managed_meta_config" ]] || managed_required=true
run "${compose[@]}" run --rm -T --no-deps --pull never api node --input-type=module -e \
  "$activation_preflight" "$scoped_required" "$managed_required" "$meta_onboarding" "$current_authority"
if [[ -n "$meta_webhook_ingress_config" ]]; then
  run "${compose[@]}" run --rm -T --no-deps --pull never api node --input-type=module -e \
    "import{Pool}from'pg';import{productionConfig}from'./dist/config/production.js';import{verifyProviderSchema}from'./dist/bootstrap/provider-schema.js';import{verifyMetaWebhookSchema}from'./dist/infrastructure/meta-webhook-ingress.js';const c=productionConfig(process.env),p=new Pool(c.database);try{await verifyProviderSchema(p,c.executionKey);await verifyMetaWebhookSchema(p,c.executionKey)}finally{await p.end()}"
fi
if [[ -n "$meta_workflow_config" ]]; then
  run "${compose[@]}" run --rm -T --no-deps --pull never api node --input-type=module -e \
    "import{Pool}from'pg';import{productionConfig}from'./dist/config/production.js';import{verifyMetaWorkflowSchema}from'./dist/infrastructure/meta-workflow-schema.js';const c=productionConfig(process.env),p=new Pool(c.database);try{await verifyMetaWorkflowSchema(p,c.executionKey)}finally{await p.end()}"
fi
run "${compose[@]}" run --rm -T --no-deps --pull never api node --input-type=module -e \
  "import{Pool}from'pg';import{productionConfig,productionKeyDigest}from'./dist/config/production.js';import{verifyDeploymentSchema}from'./dist/bootstrap/schema.js';import{verifyGoogleSchema}from'./dist/bootstrap/google-schema.js';import{verifyProductionSchema}from'./dist/bootstrap/production-schema.js';const c=productionConfig(process.env),p=new Pool(c.database);try{await verifyDeploymentSchema(p,c.deployment,productionKeyDigest(c));await verifyGoogleSchema(p);await verifyProductionSchema(p);if(c.sandboxLimits)await(await import('./dist/bootstrap/sandbox-schema.js')).verifySandboxSchema(p);if(c.runtimeIndexesRequired)await(await import('./dist/bootstrap/runtime-index-schema.js')).verifyRuntimeIndexSchema(p);if(c.phoneVerification)await(await import('./dist/bootstrap/phone-verification-schema.js')).verifyPhoneVerificationSchema(p,c.executionKey);if(c.billing)await(await import('./dist/bootstrap/billing-schema.js')).verifyBillingSchema(p);if(c.commercialOnboarding)await(await import('./dist/infrastructure/commercial-onboarding-schema.js')).verifyCommercialOnboardingSchema(p);if(c.whatsAppReview)await(await import('./dist/bootstrap/whatsapp-review-schema.js')).verifyWhatsAppReviewSchema(p);if(c.metaReview)await(await import('./dist/bootstrap/meta-review-schema.js')).verifyMetaReviewSchema(p)}finally{await p.end()}"
run "${compose[@]}" up -d --no-deps --no-build --pull never api studio operator
if [[ "$dry_run" == false ]]; then
  for service in api studio operator; do
    deadline=$((SECONDS + 120))
    while true; do
      assert_deployment_lock
      capture_into health docker inspect --format '{{.State.Health.Status}}' "$project-$service-1" 2>/dev/null || health=unknown
      assert_deployment_lock
      [[ "$health" != healthy ]] || break
      [[ "$SECONDS" -lt "$deadline" ]] || fail "Application health timed out; no automatic rollback."
      run sleep 2
    done
  done
fi
if [[ "$public_homepage" == true ]]; then
  run bash "$root/scripts/check-public-origin.sh"
fi
assert_deployment_lock
printf 'Production %s accepted for %s; database, schema and storage identity unchanged.\n' "$action" "$project"
