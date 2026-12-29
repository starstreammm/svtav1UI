#!/bin/sh
set -eu

identity="$SVT_WORKER_DATA/svt-worker.json"
if [ -f "$identity" ]; then
    exec svt-worker run
fi

# The manager and worker start together. Wait for the loopback API to be ready.
url=http://127.0.0.1:38888/web/devices/pair
invite=$(curl -fsS --noproxy '*' --retry 12 --retry-connrefused --retry-delay 1 \
    --json '{"alias":"This device"}' "$url")
id=$(printf '%s\n' "$invite" | jq -er '.id')
code=$(printf '%s\n' "$invite" | jq -er '.code')

# Keep the token out of the process list.
svt-worker pair - <<EOF &
${code}@127.0.0.1
EOF
worker=$!
unset invite code

# Tool discovery can take longer than the invitation's 13-second lifetime.
while [ ! -f "$identity" ] && kill -0 "$worker" 2>/dev/null; do
    sleep 1
    if status=$(curl -fsS --noproxy '*' --max-time 3 -X POST "$url/$id"); then
        [ "$(printf '%s\n' "$status" | jq -er '.status')" = waiting ] || break
    fi
done
wait "$worker"
