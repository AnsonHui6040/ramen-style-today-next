#!/bin/sh
# Linux stand-in for the macOS launcher used by tools/parity/shared/authoring.ts:
#   sandbox-exec -p '(version 1)(allow default)(deny network*)' <command...>
# It accepts only that exact deny-network profile and runs the command in a
# fresh user and network namespace (loopback only, down), so the legacy test
# suite and extraction run without any network access.
set -eu
profile='(version 1)(allow default)(deny network*)'
if [ "$#" -lt 3 ] || [ "$1" != '-p' ] || [ "$2" != "$profile" ]; then
  echo 'linux-network-sandbox: expected -p "<deny-network profile>" <command...>' >&2
  exit 64
fi
shift 2
exec /usr/bin/unshare --map-root-user --net -- "$@"
