#!/bin/bash
# Starts a MetaMCP image on an empty database, and checks that it works and
# that a malicious STDIO server cannot reach MetaMCP's secrets.
# Usage: docker/test/check-image.sh <image>
set -euo pipefail

image=${1:?usage: check-image.sh <image>}
here=$(cd "$(dirname "$0")" && pwd)
name=metamcp-check-$$
port=${CHECK_PORT:-12019}
work=$(mktemp -d)
openssl rand -base64 32 >"$work/test-key"
chmod 644 "$work/test-key"

docker network create "$name" >/dev/null

# Called by the trap below
# shellcheck disable=SC2329
cleanup() {
    docker ps -aq --filter "name=^$name-" | xargs -r docker rm -f >/dev/null 2>&1 || true
    docker network rm "$name" >/dev/null 2>&1 || true
    rm -rf "$work"
}
trap cleanup EXIT

check() { # <number> <isolation setting> [docker run options...]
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
    local isolated=false
    # Not piped to grep -q, which would interrupt docker logs
    [[ "$(docker logs "$app" 2>&1)" == *"isolated from each other (Landlock)"* ]] && isolated=true
    echo "MCP_PROCESS_ISOLATION=$isolation $* (servers isolated from each other: $isolated)"
    if ! node "$here/check-image.mjs" "http://localhost:$port" "$isolated"; then
        docker logs "$app" 2>&1 | tail -40
        return 1
    fi
    docker stop -t 20 "$app" >/dev/null
    if [ "$(docker inspect -f '{{.State.ExitCode}}' "$app")" != 0 ]; then
        echo "the container did not stop cleanly"
        return 1
    fi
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

failed=0
for number in "${!checks[@]}"; do
    wait "${checks[$number]}" || failed=1
    cat "$work/log$number"
done
[ "$failed" = 0 ] && echo "Image checks passed"
exit "$failed"
