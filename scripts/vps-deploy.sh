#!/usr/bin/env bash
set -euo pipefail
export GIT_TERMINAL_PROMPT=0
export GIT_SSH_COMMAND="$(git -C /srv/apps/precursor-legacy config --get core.sshCommand || printf ssh) -o BatchMode=yes"

fail() {
  printf '%s\n' "$*" >&2
  exit 1
}

request="${SSH_ORIGINAL_COMMAND:-}"
if [[ "$request" != verify && ! "$request" =~ ^deploy\ [a-f0-9]{40}$ ]]; then
  fail "Expected verify or deploy followed by a commit SHA."
fi

repo=/srv/apps/precursor-legacy
cd /srv/infra/vps-managed/precursor
compose=(sudo -n docker compose -p vps_precursor -f compose.yaml -f baileys.override.yaml)
service=app
expected_files=/srv/infra/vps-managed/precursor/compose.yaml,/srv/infra/vps-managed/precursor/baileys.override.yaml

if [[ "$request" != verify ]]; then
  exec 9>"$HOME/.deploy-precursor.lock"
  flock -w 120 9 || fail "Another deployment is running."
fi

[[ "$(git -C "$repo" symbolic-ref --short HEAD)" == main ]] || fail "Checkout must be on main."
[[ -z "$(git --no-optional-locks -C "$repo" status --porcelain --untracked-files=no)" ]] ||
  fail "Checkout has tracked changes."
"${compose[@]}" config --quiet >/dev/null 2>&1 || fail "Compose validation failed."
container=$("${compose[@]}" ps --all -q "$service")
[[ -n "$container" ]] || fail "Expected an existing $service container."
active_files=$(sudo -n docker inspect --format '{{ index .Config.Labels "com.docker.compose.project.config_files" }}' "$container")
[[ "$active_files" == "$expected_files" ]] || fail "Running container uses different Compose files."

if [[ "$request" == verify ]]; then
  [[ "$(sudo -n docker inspect --format '{{.State.Running}}' "$container")" == true ]] ||
    fail "Expected $service to be running."
  git -C "$repo" ls-remote --exit-code origin refs/heads/main >/dev/null 2>&1 ||
    fail "Unable to read origin/main from the VPS."
  printf '%s\n' "Git, Compose and the running service passed verification."
  exit 0
fi

target="${request#deploy }"
git -C "$repo" fetch --no-tags origin refs/heads/main >/dev/null 2>&1 ||
  fail "Unable to fetch origin/main."
[[ "$(git -C "$repo" rev-parse FETCH_HEAD)" == "$target" ]] ||
  fail "Requested commit is no longer the tip of origin/main."
git -C "$repo" merge --ff-only --no-overwrite-ignore "$target"
printf 'Building %s at %s\n' "$service" "$target"
"${compose[@]}" build "$service"
"${compose[@]}" up -d --no-deps --no-build --wait --wait-timeout 120 "$service"
printf 'Deployed %s at %s\n' "$service" "$target"
