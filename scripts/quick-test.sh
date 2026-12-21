#!/bin/sh
set -eu
find . \
  -path './node_modules' -prune -o \
  -path './.git' -prune -o \
  -path './temp' -prune -o \
  -type f -name '*.js' -print0 |
  xargs -0 -r -n 1 node --check
