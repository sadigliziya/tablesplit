#!/usr/bin/env bash
# Installs the repo's git hooks (secret scanning on commit).
set -euo pipefail
git config core.hooksPath .githooks
echo "Hooks installed (core.hooksPath=.githooks)."
