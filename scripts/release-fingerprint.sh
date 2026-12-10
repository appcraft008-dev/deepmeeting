#!/usr/bin/env bash
set -euo pipefail

paths=()
while IFS= read -r path; do paths+=("$path"); done < deployment/deepmeeting/release-paths.txt
git ls-tree -r "${1:-HEAD}" -- "${paths[@]}" |
  openssl dgst -sha256 -r | cut -d ' ' -f 1
