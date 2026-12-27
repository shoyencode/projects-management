#!/usr/bin/env bash
# Publishes one file on the "donnees" branch, which holds generated data and shares no history with main.
# Usage: scripts/publier-donnees.sh <file> <path on the branch>
set -euo pipefail

file=$(realpath "$1")
path=$2
branch=donnees
folder=$(mktemp -d)/$branch

if git ls-remote --exit-code --heads origin "$branch" >/dev/null; then
  git fetch --quiet --depth=1 origin "$branch"
  git worktree add --quiet --detach "$folder" FETCH_HEAD
else
  git worktree add --quiet --orphan -b "$branch" "$folder"
fi
trap 'git worktree remove --force "$folder"' EXIT

mkdir -p "$(dirname "$folder/$path")"
cp "$file" "$folder/$path"
git -C "$folder" add --all
if git -C "$folder" diff --cached --quiet; then
  echo "$path has not changed."
  exit 0
fi

git -C "$folder" \
  -c user.name='github-actions[bot]' \
  -c user.email='41898282+github-actions[bot]@users.noreply.github.com' \
  commit --quiet --message "data: update $path"
# No --force: if someone else published meanwhile, fail instead of erasing their data.
git push --quiet origin "$(git -C "$folder" rev-parse HEAD):refs/heads/$branch"
echo "$path published on $branch."
