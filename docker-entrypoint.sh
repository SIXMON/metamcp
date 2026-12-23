#!/bin/bash

set -e

# STDIO MCP servers run as the same user as MetaMCP: hide the processes that
# hold its secrets, this one included (see docker/hide-process.c).
HIDE_PROCESS=/usr/local/lib/metamcp/hide-process.so
if [ -f "$HIDE_PROCESS" ] && [[ " ${LD_PRELOAD:-} " != *" $HIDE_PROCESS "* ]]; then
    export LD_PRELOAD="$HIDE_PROCESS${LD_PRELOAD:+ $LD_PRELOAD}"
    exec "$0" "$@"
fi

# Started as root (`user: root`): only to give each STDIO server a Linux user
# of its own, on kernels that cannot isolate them otherwise. MetaMCP itself
# never runs as root: it goes on as nextjs, with the few capabilities it takes
# to start and stop programs as other users.
if [ "$(id -u)" = 0 ]; then
    refuse() {
        echo "❌ $1" >&2
        exit 1
    }
    if [ "${MCP_PROCESS_ISOLATION:-true}" = false ]; then
        refuse "MetaMCP only starts as root to isolate STDIO servers, which MCP_PROCESS_ISOLATION=false turns off. Remove one of the two settings."
    fi
    # What process-isolation.ts asks of Landlock
    if setpriv --no-new-privs --landlock-access fs:refer,read-file,make-block \
        --landlock-rule path-beneath:refer:/ --landlock-rule path-beneath:read-file:/ -- true 2>/dev/null; then
        refuse "This kernel isolates STDIO servers without any privilege (Landlock): MetaMCP does not start as root here. Remove 'user: root' from the container."
    fi

    server_homes=/var/lib/metamcp/servers
    capabilities=-all,+chown,+dac_override,+kill,+setgid,+setuid
    # Those the operator added (group_add) also serve the STDIO servers
    groups=$(id -G | tr ' ' '\n' | grep -vx 0 | paste -sd, - || true)
    if [ -n "$groups" ]; then groups="--groups=$groups"; else groups=--clear-groups; fi
    as_nextjs=(setpriv --reuid=1001 --regid=1001 "$groups" --inh-caps="$capabilities"
        --ambient-caps="$capabilities" --bounding-set="$capabilities" --)
    if ! { "${as_nextjs[@]}" true && chown 1001:1001 "$server_homes" && chmod 0711 "$server_homes"; }; then
        refuse "Giving each STDIO server its own user takes the capabilities Docker grants to root by default (CHOWN, DAC_OVERRIDE, FOWNER, KILL, SETGID, SETPCAP, SETUID): add them back if the container drops them."
    fi
    # Servers may be configured to work there; like /tmp, each keeps its files
    chmod 1777 /home/nextjs || true
    # Mounted secrets are often readable by everyone
    [ ! -d /run/secrets ] || chmod o-rwx /run/secrets || true
    mountpoint -q "$server_homes" ||
        echo "ℹ️ $server_homes is not on a volume: the packages of STDIO servers will be downloaded again when the container is recreated"

    # Servers can write in /home/nextjs: MetaMCP must not read its settings there
    export METAMCP_SERVER_USERS=true HOME=/var/lib/metamcp
    exec "${as_nextjs[@]}" "$0" "$@"
fi

# Runs a program without the capabilities above, which only the backend needs
unprivileged=()
if [ "${METAMCP_SERVER_USERS:-}" = true ]; then
    unprivileged=(setpriv --no-new-privs --inh-caps=-all --ambient-caps=-all --)
fi

echo "Starting MetaMCP services..."

# Function to wait for postgres
wait_for_postgres() {
    echo "Waiting for PostgreSQL to be ready..."
    until "${unprivileged[@]}" pg_isready -h "$POSTGRES_HOST" -p "$POSTGRES_PORT" -U "$POSTGRES_USER"; do
        echo "PostgreSQL is not ready - sleeping 2 seconds"
        sleep 2
    done
    echo "PostgreSQL is ready!"
}

# Function to run migrations
run_migrations() {
    echo "Running database migrations..."
    cd /app/apps/backend
    
    # Check if migrations need to be run
    if [ -d "drizzle" ] && [ "$(ls -A drizzle/*.sql 2>/dev/null)" ]; then
        echo "Found migration files, running migrations..."
        # Use local drizzle-kit since env vars are available at system level in Docker
        if "${unprivileged[@]}" pnpm exec drizzle-kit migrate; then
            echo "Migrations completed successfully!"
        else
            echo "❌ Migration failed! Exiting..."
            exit 1
        fi
    else
        echo "No migrations found or directory empty"
    fi
    
    cd /app
}

# Set default values for postgres connection if not provided
POSTGRES_HOST=${POSTGRES_HOST:-postgres}
POSTGRES_PORT=${POSTGRES_PORT:-5432}
POSTGRES_USER=${POSTGRES_USER:-postgres}

# Wait for PostgreSQL
wait_for_postgres

# Run migrations
run_migrations

# V8 sizes its heaps from the host memory, not from what MetaMCP needs: an
# idle backend would hold ~350 MB. These caps stay well above the actual use;
# flags given in NODE_OPTIONS take precedence (the last one wins), and an
# empty value falls back to Node's own defaults.
BACKEND_NODE_OPTIONS=${BACKEND_NODE_OPTIONS---max-semi-space-size=4 --max-old-space-size=512}
FRONTEND_NODE_OPTIONS=${FRONTEND_NODE_OPTIONS---max-semi-space-size=2 --max-old-space-size=256}

# Start backend in the background
echo "Starting backend server..."
cd /app/apps/backend
NODE_OPTIONS="$BACKEND_NODE_OPTIONS ${NODE_OPTIONS:-}" PORT=12009 node dist/index.js &
BACKEND_PID=$!

# Wait a moment for backend to start
sleep 3

# Check if backend is still running
if ! kill -0 $BACKEND_PID 2>/dev/null; then
    echo "❌ Backend server died! Exiting..."
    exit 1
fi
echo "✅ Backend server started successfully (PID: $BACKEND_PID)"

# Start frontend
echo "Starting frontend server..."
cd /app/apps/frontend
# forwarded-for.cjs adds the client address to X-Forwarded-For (see the file).
# Next.js is started by node itself: through `pnpm start` a pnpm process
# (~100 MB) would stay alive for nothing.
(
    # The web server needs none of the secrets
    for name in $(compgen -e); do
        case "$name" in
            DATABASE_URL | SMTP_URL | BOOTSTRAP_* | *PASSWORD* | *SECRET* | *TOKEN* | *_KEY*) unset "$name" ;;
        esac
    done
    export NODE_OPTIONS="--require /app/apps/frontend/forwarded-for.cjs $FRONTEND_NODE_OPTIONS ${NODE_OPTIONS:-}"
    PORT=12008 exec "${unprivileged[@]}" node node_modules/next/dist/bin/next start
) &
FRONTEND_PID=$!

# Wait a moment for frontend to start
sleep 3

# Check if frontend is still running
if ! kill -0 $FRONTEND_PID 2>/dev/null; then
    echo "❌ Frontend server died! Exiting..."
    kill $BACKEND_PID 2>/dev/null
    exit 1
fi
echo "✅ Frontend server started successfully (PID: $FRONTEND_PID)"

# Function to cleanup on exit
cleanup() {
    echo "Shutting down services..."
    kill $BACKEND_PID 2>/dev/null || true
    kill $FRONTEND_PID 2>/dev/null || true
    wait $BACKEND_PID 2>/dev/null || true
    wait $FRONTEND_PID 2>/dev/null || true
    echo "Services stopped"
}

# Trap signals for graceful shutdown
trap 'cleanup; exit 0' TERM INT

echo "Services started successfully!"
echo "Backend running on port 12009"
echo "Frontend running on port 12008"

# Stop the container as soon as one of the servers exits (a crash, or a heap
# cap reached), so that the restart policy brings MetaMCP back instead of
# leaving the other one running alone
wait -n $BACKEND_PID $FRONTEND_PID || true
echo "❌ A MetaMCP server exited, stopping the container"
cleanup
exit 1 