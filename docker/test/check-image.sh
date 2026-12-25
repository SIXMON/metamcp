#!/bin/bash
# Starts a MetaMCP image on an empty database, and checks that it works and
# that a malicious STDIO server cannot reach MetaMCP's secrets, with each way
# to isolate servers and without any. Then goes through the interface in Chrome
# (CHROME_PATH says where it is, if it is not found).
# Usage: docker/test/check-image.sh <image>
set -euo pipefail

image=${1:?usage: check-image.sh <image>}
here=$(cd "$(dirname "$0")" && pwd)
name=metamcp-check-$$
port=${CHECK_PORT:-12019}
work=$(mktemp -d)
openssl rand -base64 32 >"$work/test-key"
chmod 644 "$work/test-key"
# A kernel without Landlock: its system calls are unknown (ENOSYS)
cat >"$work/no-landlock.json" <<'JSON'
{
  "defaultAction": "SCMP_ACT_ALLOW",
  "syscalls": [
    {
      "names": ["landlock_create_ruleset", "landlock_add_rule", "landlock_restrict_self"],
      "action": "SCMP_ACT_ERRNO",
      "errnoRet": 38
    }
  ]
}
JSON

docker network create "$name" >/dev/null

# Called by the trap below
# shellcheck disable=SC2329
cleanup() {
    docker ps -aq --filter "name=^$name-" | xargs -r docker rm -f >/dev/null 2>&1 || true
    docker network rm "$name" >/dev/null 2>&1 || true
    rm -rf "$work"
}
trap cleanup EXIT

# <number> <isolation setting> [docker run options...]
# `method`, when set, is how servers must be isolated; `script` is what to run
# against it
check() {
    local app="$name-app$1" db="$name-db$1" port=$((port + $1)) isolation=$2
    shift 2
    docker run -d --name "$db" --network "$name" --tmpfs /var/lib/postgresql/data \
        -e POSTGRES_USER=metamcp -e POSTGRES_PASSWORD=test -e POSTGRES_DB=metamcp postgres:16-alpine >/dev/null
    docker run -d --name "$app" --network "$name" -p "127.0.0.1:$port:12008" \
        --health-interval=1s -v "$here:/test:ro" -v "$work/test-key:/run/secrets/test-key:ro" \
        -e POSTGRES_HOST="$db" -e POSTGRES_PORT=5432 -e POSTGRES_USER=metamcp -e POSTGRES_PASSWORD=test \
        -e DATABASE_URL="postgresql://metamcp:test@$db:5432/metamcp" \
        -e APP_URL="http://localhost:$port" -e NEXT_PUBLIC_APP_URL="http://localhost:$port" \
        -e BETTER_AUTH_SECRET="$(openssl rand -base64 32)" -e SECRETS_ENCRYPTION_KEY="$(openssl rand -base64 32)" \
        -e MCP_UPDATE_CHECK_INTERVAL_HOURS=0 -e MCP_PROCESS_ISOLATION="$isolation" "$@" "$image" >/dev/null

    for _ in $(seq 90); do
        [ "$(docker inspect -f '{{.State.Health.Status}}' "$app")" = healthy ] && break
        sleep 1
    done
    local isolated=false logs
    # Not piped to grep -q, which would interrupt docker logs
    logs=$(docker logs "$app" 2>&1)
    [[ "$logs" == *"are isolated from each other (${method:-}"* ]] && isolated=true
    if [ -n "${method:-}" ] && [ "$isolated" = false ]; then
        echo "servers are not isolated by: $method"
        echo "$logs" | tail -40
        return 1
    fi
    echo "MCP_PROCESS_ISOLATION=$isolation $* (servers isolated from each other: $isolated)"
    if ! node "$here/${script:-check-image.mjs}" "http://localhost:$port" "$isolated"; then
        docker logs "$app" 2>&1 | tail -40
        return 1
    fi
    docker stop -t 20 "$app" >/dev/null
    if [ "$(docker inspect -f '{{.State.ExitCode}}' "$app")" != 0 ]; then
        echo "the container did not stop cleanly"
        return 1
    fi
}

# The container must not start, and say why
refused() { # <expected message> [docker run options...]
    local message=$1 output
    shift
    if output=$(timeout 60 docker run --rm --name "$name-refused" "$@" "$image" 2>&1); then
        output="it started: $output"
    fi
    echo "$*: ${output##*$'\n'}"
    [[ "$output" != "it started"* && "$output" == *"$message"* ]]
}

# MetaMCP's own processes stay hidden even where servers are not isolated
check 0 false >"$work/log0" 2>&1 &
checks=($!)
check 1 true >"$work/log1" 2>&1 &
checks+=($!)
# The restrictions of deploy/kubernetes
check 2 true --cap-drop=ALL --security-opt=no-new-privileges --read-only \
    --tmpfs /tmp --tmpfs /home/nextjs:uid=1001,gid=1001 \
    --tmpfs /app/apps/frontend/.next/cache:uid=1001,gid=1001 >"$work/log2" 2>&1 &
checks+=($!)

method="one Linux user per server" check 3 true --user root \
    --security-opt seccomp="$work/no-landlock.json" >"$work/log3" 2>&1 &
checks+=($!)
script=check-browser.mjs check 4 true >"$work/log4" 2>&1 &
checks+=($!)

failed=0
for number in "${!checks[@]}"; do
    wait "${checks[$number]}" || failed=1
    cat "$work/log$number"
done
no_landlock=(--user root --security-opt seccomp="$work/no-landlock.json")
refused "add them back" "${no_landlock[@]}" --cap-drop=ALL || failed=1
refused "Remove one of the two settings" "${no_landlock[@]}" -e MCP_PROCESS_ISOLATION=false || failed=1
if grep -q "servers isolated from each other: true" "$work/log1"; then
    refused "Remove 'user: root'" --user root || failed=1
fi
[ "$failed" = 0 ] && echo "Image checks passed"
exit "$failed"
