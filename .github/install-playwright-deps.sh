#!/usr/bin/env bash
# The system packages Playwright's Chromium needs, fonts mostly. Usually 10 to
# 25 s, but a slow package mirror has taken seven minutes: past 90 s, start
# again, which often gets another mirror. What is already downloaded is kept.
# The last try has the time it needs.
set -u
for limit in 90 90 480; do
  # As root as a whole, so that the time limit reaches the package manager
  if sudo env "PATH=$PATH" timeout --kill-after=10 "$limit" npx playwright install-deps chromium; then
    exit 0
  fi
  sudo dpkg --configure -a
done
exit 1
