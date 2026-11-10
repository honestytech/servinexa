import os
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
SCRIPT = ROOT / "scripts" / "deploy-gcp.sh"


@pytest.fixture
def deployment(tmp_path):
    log = tmp_path / "commands"
    binary = tmp_path / "bin"
    binary.mkdir()
    docker = binary / "docker"
    docker.write_text(
        "#!/usr/bin/env bash\n"
        'printf "%s\\n" "$*" >> "$COMMAND_LOG"\n'
        'case "$*" in\n'
        '  "compose version") exit 0 ;;\n'
        '  "context inspect "*) echo unix:///var/run/docker.sock; exit 0 ;;\n'
        '  *"config --quiet") exit 0 ;;\n'
        '  *) echo "unexpected Docker operation" >&2; exit 90 ;;\n'
        "esac\n"
    )
    docker.chmod(0o700)
    config = tmp_path / ".env.gcp.development"
    config.write_text(
        "DEPLOY_ENVIRONMENT=development\n"
        "DEPLOY_ID=test-development\n"
        f"DEPLOY_HOSTNAME={os.uname().nodename}\n"
        "CUSTOMER_DOMAIN=portal.test\nOPERATOR_DOMAIN=admin.test\n"
        "GATEWAY_DOMAIN=gateway.test\nPOSTGRES_HOST=database.test\n"
        "POSTGRES_PORT=5432\nPOSTGRES_DB=test\nPOSTGRES_USER=test\n"
        "POSTGRES_PASSWORD='sentinel-password'\nPGSSLMODE=require\n"
        "USSD_API_TOKEN=sentinel-token\nOIDC_ISSUER_URL=https://identity.test\n"
        "OIDC_CLIENT_ID=customer\nOIDC_REDIRECT_URI=https://portal.test/\n"
        "OPERATOR_OIDC_CLIENT_ID=operator\n"
        "OPERATOR_OIDC_REDIRECT_URI=https://admin.test/\n"
        "OIDC_OPERATOR_SUBJECTS=test-subject\nOIDC_OPERATOR_EMAIL_DOMAINS=test\n"
        "DOCUMENT_GCS_BUCKET=test-private-bucket\n"
    )
    config.chmod(0o600)
    environment = {
        **os.environ,
        "PATH": f"{binary}{os.pathsep}{os.environ['PATH']}",
        "COMMAND_LOG": str(log),
        "DOCKER_HOST": "unix:///var/run/docker.sock",
        "DOCKER_CONTEXT": "",
    }
    return config, log, environment


def invoke(deployment, action="deploy", *options):
    config, _, environment = deployment
    return subprocess.run(
        [
            "bash",
            str(SCRIPT),
            action,
            "--environment",
            "development",
            "--env-file",
            str(config),
            "--version",
            "test-v1",
            "--stack",
            "legacy",
            *options,
        ],
        capture_output=True,
        text=True,
        env=environment,
        check=False,
    )


@pytest.mark.parametrize("action", ["build", "deploy", "migrate", "rollback", "status"])
def test_dry_run_never_executes_daemon_commands(deployment, action):
    result = invoke(deployment, action, "--dry-run")
    assert result.returncode == 0, result.stderr
    assert "SUCCESS: Dry run complete" in result.stdout
    assert "sentinel-password" not in result.stdout + result.stderr
    assert "sentinel-token" not in result.stdout + result.stderr
    calls = deployment[1].read_text().splitlines()
    assert all(
        call == "compose version" or call.endswith("config --quiet") for call in calls
    )
    if action in {"deploy", "rollback"}:
        assert "--no-deps --no-build --pull never" in result.stdout
        assert "alembic upgrade" not in result.stdout
    if action == "rollback":
        assert " build " not in result.stdout
        assert "database schema was not changed" in result.stdout


def test_nginx_api_only_dry_run_uses_existing_override(deployment):
    result = invoke(deployment, "deploy", "--dry-run", "--nginx", "--services", "api")
    assert result.returncode == 0, result.stderr
    assert "-f compose.gcp.nginx.yml" in result.stdout
    assert "build backend\n" in result.stdout
    assert "dashboard" not in result.stdout
    assert "docker network inspect signalstudio-app" in result.stdout


@pytest.mark.parametrize(
    ("old", "new", "message"),
    [
        (
            "DEPLOY_ENVIRONMENT=development",
            "DEPLOY_ENVIRONMENT=production",
            "does not match",
        ),
        (
            "POSTGRES_PASSWORD='sentinel-password'",
            "POSTGRES_PASSWORD=CHANGE_ME",
            "placeholder",
        ),
        ("POSTGRES_PORT=5432", "POSTGRES_PORT=0", "out of range"),
        ("PGSSLMODE=require", "PGSSLMODE=disable", "TLS"),
        (
            "CUSTOMER_DOMAIN=portal.test",
            "CUSTOMER_DOMAIN=portal.example.com",
            "example domain",
        ),
        (
            "OIDC_ISSUER_URL=https://identity.test",
            "OIDC_ISSUER_URL=http://identity.test",
            "HTTPS",
        ),
        (
            "OIDC_REDIRECT_URI=https://portal.test/",
            "OIDC_REDIRECT_URI=https://another-environment.test/",
            "does not match",
        ),
    ],
)
def test_invalid_configuration_is_rejected_before_docker(deployment, old, new, message):
    config, log, _ = deployment
    config.write_text(config.read_text().replace(old, new))
    result = invoke(deployment, "deploy", "--dry-run")
    assert result.returncode != 0
    assert message in result.stderr
    assert not log.exists()


def test_wrong_host_and_readable_secrets_are_rejected(deployment):
    config, log, _ = deployment
    config.write_text(
        config.read_text().replace(os.uname().nodename, "not-the-selected-host")
    )
    result = invoke(deployment, "deploy", "--dry-run")
    assert "different host" in result.stderr
    assert not log.exists()
    config.chmod(0o644)
    result = invoke(deployment, "deploy", "--dry-run")
    assert "owner-only" in result.stderr


def test_real_production_changes_require_matching_confirmation(deployment):
    config, log, environment = deployment
    config.write_text(
        config.read_text().replace(
            "DEPLOY_ENVIRONMENT=development", "DEPLOY_ENVIRONMENT=production"
        )
    )
    result = subprocess.run(
        [
            "bash",
            str(SCRIPT),
            "deploy",
            "--environment",
            "production",
            "--stack",
            "legacy",
            "--env-file",
            str(config),
            "--version",
            "v1",
        ],
        capture_output=True,
        text=True,
        env=environment,
        check=False,
    )
    assert result.returncode != 0
    assert "--confirm-production" in result.stderr
    assert not log.exists()


def test_real_migration_requires_confirmation_and_backup(deployment):
    result = invoke(deployment, "migrate")
    assert result.returncode != 0
    assert "--backup-confirmed" in result.stderr
    assert not deployment[1].exists()


def test_remote_daemon_is_rejected_even_in_dry_run(deployment):
    deployment[2]["DOCKER_HOST"] = "ssh://some-other-host"
    result = invoke(deployment, "deploy", "--dry-run")
    assert result.returncode != 0
    assert "remote daemon" in result.stderr
    assert "SUCCESS" not in result.stdout


def test_environment_file_is_not_executed(deployment, tmp_path):
    config, _, _ = deployment
    sentinel = tmp_path / "should-not-exist"
    config.write_text(config.read_text() + f"\ntouch {sentinel}\n")
    result = invoke(deployment, "deploy", "--dry-run")
    assert result.returncode == 0, result.stderr
    assert not sentinel.exists()


@pytest.fixture
def private_demo(deployment):
    config, _, _ = deployment
    config.write_text(
        "DEPLOY_ENVIRONMENT=development\nDEPLOY_ID=servinexa-demo-fixture\n"
        f"DEPLOY_HOSTNAME={os.uname().nodename}\n"
        "GCP_PROJECT_ID=verified-test-project\n"
        "DEMO_PLATFORM=linux/amd64\n"
        "DEMO_HOST=servinexa.honestytech.cd\n"
        "DEMO_API_PORT=8120\nDEMO_STUDIO_PORT=3120\nDEMO_OPERATOR_PORT=3122\n"
        "NODE_ENV=development\nSERVINEXA_MODE=private_demo\n"
        "POSTGRES_HOST=database\nPOSTGRES_PORT=5432\nPOSTGRES_DB=servinexa_demo\nPOSTGRES_USER=servinexa_demo\n"
        f"POSTGRES_PASSWORD=demo-database-{'1' * 64}\n"
        f"DEMO_ADMIN_TOKEN=demo-admin-{'2' * 64}\n"
        f"DEMO_OPERATOR_TOKEN=demo-operator-{'3' * 64}\n"
        f"DEMO_CHAT_TOKEN=demo-chat-{'4' * 64}\n"
        f"DEMO_CARRIER_TOKEN=demo-carrier-{'5' * 64}\n"
        f"DEMO_EXECUTION_KEY={'6' * 64}\nDEMO_WHATSAPP_KEY={'7' * 64}\n"
    )
    return deployment


@pytest.mark.parametrize("action", ["build", "deploy", "migrate", "rollback", "status"])
def test_private_demo_dry_runs_use_only_isolated_typescript_stack(private_demo, action):
    result = invoke(private_demo, action, "--stack", "servinexa-demo", "--dry-run", "--nginx")
    assert result.returncode == 0, result.stderr
    assert "compose.gcp.demo.yml" in result.stdout
    assert "compose.gcp.meta-pilot.yml" not in result.stdout
    assert "signalstudio-app" not in result.stdout
    assert "alembic" not in result.stdout
    assert "python" not in result.stdout
    assert "demo-admin-" + "2" * 64 not in result.stdout + result.stderr
    assert all(call == "compose version" or call.endswith("config --quiet")
               for call in private_demo[1].read_text().splitlines())
    if action == "migrate":
        assert "DEMO_SCHEMA_APPROVED=servinexa-demo-fixture" in result.stdout
        migration = next(line for line in result.stdout.splitlines()
                         if " run --rm " in line)
        assert "--pull" not in migration
    if action == "rollback":
        assert " build " not in result.stdout


def test_default_deployment_is_typescript_not_python(private_demo):
    config, _, environment = private_demo
    result = subprocess.run(
        ["bash", str(SCRIPT), "deploy", "--environment", "development",
         "--env-file", str(config), "--version", "default-typescript-test", "--dry-run"],
        capture_output=True, text=True, env=environment, check=False,
    )
    assert result.returncode == 0, result.stderr
    assert "compose.gcp.demo.yml" in result.stdout
    assert "alembic" not in result.stdout


@pytest.mark.parametrize(("old", "new"), [
    ("NODE_ENV=development", "NODE_ENV=production"),
    ("POSTGRES_HOST=database", "POSTGRES_HOST=existing-live-db"),
    ("DEPLOY_ID=servinexa-demo-fixture", "DEPLOY_ID=existing-honestytech"),
    ("DEMO_STUDIO_PORT=3120", "DEMO_STUDIO_PORT=8120"),
    ("GCP_PROJECT_ID=verified-test-project", "GCP_PROJECT_ID=honestytech.cd"),
    ("DEMO_PLATFORM=linux/amd64", "DEMO_PLATFORM=unverified"),
    ("DEMO_HOST=servinexa.honestytech.cd", "DEMO_HOST=https://servinexa.honestytech.cd/admin"),
    ("DEMO_WHATSAPP_KEY=" + "7" * 64, "DEMO_WHATSAPP_KEY=" + "6" * 64),
])
def test_private_demo_rejects_unsafe_configuration_before_docker(private_demo, old, new):
    config, log, _ = private_demo
    config.write_text(config.read_text().replace(old, new))
    result = invoke(private_demo, "deploy", "--stack", "servinexa-demo", "--dry-run")
    assert result.returncode != 0
    assert not log.exists()


def test_private_demo_changes_require_explicit_approval_before_any_remote_access(private_demo):
    result = invoke(private_demo, "deploy", "--stack", "servinexa-demo")
    assert result.returncode != 0
    assert "--confirm-demo" in result.stderr
    assert not private_demo[1].exists()


@pytest.mark.parametrize("action", ["build", "deploy", "migrate", "rollback", "status"])
def test_neutral_configuration_preserves_the_existing_deployment(private_demo, action):
    config, _, environment = private_demo
    content = config.read_text()
    for old, new in [
        ("DEMO_HOST", "SERVINEXA_HOST"), ("DEMO_PLATFORM", "TARGET_PLATFORM"),
        ("DEMO_API_PORT", "API_PORT"), ("DEMO_STUDIO_PORT", "STUDIO_PORT"),
        ("DEMO_OPERATOR_PORT", "OPERATOR_PORT"),
    ]:
        content = content.replace(old + "=", new + "=")
    config.write_text(content)
    environment["API_PORT"] = "9999"
    result = invoke(private_demo, action, "--stack", "servinexa-demo", "--dry-run")
    assert result.returncode == 0, result.stderr
    assert "--project-name servinexa-demo-fixture" in result.stdout
    if action == "migrate":
        assert "DEMO_SCHEMA_APPROVED=servinexa-demo-fixture" in result.stdout


@pytest.mark.parametrize(("name", "value"), [
    ("SERVINEXA_HOST", "another.test"), ("TARGET_PLATFORM", "linux/arm64"),
    ("API_PORT", "8121"), ("STUDIO_PORT", "3121"), ("OPERATOR_PORT", "3123"),
    ("API_PORT", ""),
])
def test_contradictory_aliases_fail_before_docker(private_demo, name, value):
    config, log, _ = private_demo
    config.write_text(config.read_text() + f"\n{name}={value}\n")
    result = invoke(private_demo, "deploy", "--stack", "servinexa-demo", "--dry-run")
    assert result.returncode != 0
    assert "Contradictory deployment configuration" in result.stderr
    assert not log.exists()


def test_matching_aliases_are_accepted(private_demo):
    config, _, _ = private_demo
    config.write_text(config.read_text() + "\nAPI_PORT=8120\n")
    result = invoke(private_demo, "deploy", "--stack", "servinexa-demo", "--dry-run")
    assert result.returncode == 0, result.stderr


@pytest.mark.parametrize("action", ["deploy", "rollback", "status"])
def test_native_meta_overlay_requires_explicit_api_only_opt_in(private_demo, tmp_path, action):
    protected = tmp_path / "meta.json"
    protected.write_text("{}")
    protected.chmod(0o600)
    secrets = tmp_path / "meta-secrets"
    secrets.mkdir(mode=0o700)
    original = private_demo[0].read_bytes()
    result = invoke(
        private_demo, action, "--stack", "servinexa-demo", "--services", "api",
        "--no-build", "--dry-run", "--meta-config", str(protected),
        "--meta-secrets", str(secrets), "--confirm-meta", "a" * 32,
    )
    assert result.returncode == 0, result.stderr
    assert "-f compose.gcp.meta-pilot.yml" in result.stdout
    assert private_demo[0].read_bytes() == original
    assert "provision" not in result.stdout
    if action != "status":
        assert "--no-deps --no-build --pull never api" in result.stdout


@pytest.mark.parametrize("change", ["all-services", "build", "missing-approval", "readable-config"])
def test_native_meta_overlay_rejects_unsafe_use_before_docker(private_demo, tmp_path, change):
    protected = tmp_path / "meta.json"
    protected.write_text("{}")
    protected.chmod(0o644 if change == "readable-config" else 0o600)
    secrets = tmp_path / "meta-secrets"
    secrets.mkdir(mode=0o700)
    options = [
        "--stack", "servinexa-demo", "--services", "all" if change == "all-services" else "api",
        "--dry-run", "--meta-config", str(protected), "--meta-secrets", str(secrets),
    ]
    if change != "missing-approval":
        options += ["--confirm-meta", "a" * 32]
    if change != "build":
        options += ["--no-build"]
    result = invoke(private_demo, "deploy", *options)
    assert result.returncode != 0
    assert not private_demo[1].exists()


def test_selected_remote_context_cannot_hide_behind_local_host(deployment):
    binary = Path(deployment[2]["PATH"].split(os.pathsep)[0]) / "docker"
    binary.write_text(
        binary.read_text().replace(
            "echo unix:///var/run/docker.sock", "echo ssh://remote-context"
        )
    )
    deployment[2]["DOCKER_CONTEXT"] = "remote-context"
    result = invoke(deployment, "deploy", "--dry-run")
    assert result.returncode != 0
    assert "remote daemon" in result.stderr


@pytest.mark.parametrize("version", ["latest", "local", "bad/tag", "--privileged"])
def test_unsafe_or_mutable_versions_are_rejected(deployment, version):
    result = invoke(deployment, "deploy", "--version", version, "--dry-run")
    assert result.returncode != 0
    assert not deployment[1].exists()


def test_missing_compose_and_invalid_compose_fail_without_secret_output(deployment):
    binary = Path(deployment[2]["PATH"].split(os.pathsep)[0]) / "docker"
    contents = binary.read_text()
    binary.write_text(
        contents.replace('"compose version") exit 0', '"compose version") exit 1')
    )
    result = invoke(deployment, "deploy", "--dry-run")
    assert "plugin is unavailable" in result.stderr
    binary.write_text(
        contents.replace(
            '*"config --quiet") exit 0',
            '*"config --quiet") echo sentinel-password >&2; exit 1',
        )
    )
    result = invoke(deployment, "deploy", "--dry-run")
    assert result.returncode != 0
    assert "Compose configuration is invalid" in result.stderr
    assert "sentinel-password" not in result.stdout + result.stderr


def test_application_rollback_health_path_with_simulated_docker(deployment):
    binary = Path(deployment[2]["PATH"].split(os.pathsep)[0]) / "docker"
    binary.write_text(
        "#!/usr/bin/env bash\n"
        'printf "%s\\n" "$*" >> "$COMMAND_LOG"\n'
        'case "$*" in\n'
        ' *"config --quiet"|"compose version"|"info"|"image inspect "*|*" up "*|*" exec "*) exit 0 ;;\n'
        ' *" ps -q "*) echo test-container ;;\n'
        ' "inspect "*".State.Status"*) echo running ;;\n'
        ' "inspect "*".State.Health"*) echo healthy ;;\n'
        " *) exit 91 ;;\n"
        "esac\n"
    )
    result = invoke(deployment, "rollback")
    assert result.returncode == 0, result.stderr
    calls = deployment[1].read_text()
    assert "--no-deps --no-build --pull never" in calls
    assert " exec -T dashboard node " in calls
    assert " exec -T operator-dashboard node " in calls
    assert " build " not in calls
    assert "alembic" not in calls


def test_confirmed_migration_only_runs_preflight_and_upgrade_in_simulator(deployment):
    binary = Path(deployment[2]["PATH"].split(os.pathsep)[0]) / "docker"
    binary.write_text(
        '#!/usr/bin/env bash\nprintf "%s\\n" "$*" >> "$COMMAND_LOG"\nexit 0\n'
    )
    result = invoke(
        deployment,
        "migrate",
        "--confirm-migration",
        "test-development",
        "--backup-confirmed",
    )
    assert result.returncode == 0, result.stderr
    calls = deployment[1].read_text()
    assert "alembic current" in calls
    assert "alembic upgrade head" in calls
    assert "downgrade" not in calls
    assert " up " not in calls
    assert " build " not in calls


@pytest.mark.parametrize("public", [False, True])
def test_website_adapter_requires_explicit_opt_in_and_separate_migration(private_demo, tmp_path, public):
    protected = tmp_path / "synthetic-google.json"
    protected.write_text("{}")
    protected.chmod(0o600)
    private_demo[2]["SERVINEXA_WEBSITE_CHAT"] = "public"
    private_demo[2]["EXPECTED_WEBSITE_MODE"] = "public" if public else "disabled"
    binary = Path(private_demo[2]["PATH"].split(os.pathsep)[0]) / "docker"
    binary.write_text(binary.read_text().replace(
        '*"config --quiet") exit 0',
        '*"config --quiet") [[ "$SERVINEXA_WEBSITE_CHAT" == "$EXPECTED_WEBSITE_MODE" ]]; exit $?'
    ))
    options = [
        "--stack", "servinexa-demo", "--dry-run",
        "--google-config", str(protected), "--production-web-chat",
    ]
    if public:
        options.append("--public-website-chat")
    result = invoke(private_demo, "migrate", *options)
    assert result.returncode == 0, result.stderr
    assert "provision-documents.js" in result.stdout
    assert ("provision-website-chat.js" in result.stdout) is public
    assert ("SERVINEXA_WEBSITE_SCHEMA_APPROVED=servinexa-demo-fixture" in result.stdout) is public
    assert "tenants_activated" not in result.stdout
