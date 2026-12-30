# projects-management

The tool that runs all the projects of the owner: instructions of the Claude Projects, repository factory, merge gate, hosting and watch. `README.md` explains how to use it, `docs/DESIGN.md` how it is designed.

## What is where

- `projects/`: `main.md`, `dedicated.md` and `improvement.md` hold a message to paste in a Claude Project, the line `=====`, then the instructions of that Project (16,000 characters at most). `follow-up.md` and `report.md` are the texts of the scheduled tasks.
- `factory/`: creates the repository of a project and applies its state. Started by a label on an issue (`.github/workflows/factory.yml`). `key-protection.mjs` runs after each merge (`stable.yml`): it checks that the keys are for `main` only, and writes an issue if not.
- `template/`: the first files of every new repository. The words between double braces are filled in by `factory/template.mjs`.
- `gate/`: the merge gate, in three steps. `prepare.mjs`: fixed rules. Then the job "verify" of `project-gate.yml` runs the conditions of the project (`conditions.json`), without any secret. `decide.mjs`: review by Claude (`reviewer.md`), then the merge with the key of the gate, the only one that can change `main`.
- `approval/`: sends the approval that the owner gave with a click in the chat, for one exact commit (`.github/workflows/approve.yml`).
- `hosting/`: one file per host, with the same operations. The job that builds a project has no secret, and the one with the secrets runs nothing of the project. `cloudflare-build.mjs` lists what a build may ask for. `package.json` fixes the version of `cf`, installed by the deployment only.
- `.github/workflows/project-*.yml`: checks shared by the repositories of all projects.
- `watch/collect.mjs`: collects the sources, without AI. The result is published in the branch `data`, file `watch/latest.md`.
- `chain/`: what would decide on the changes of this repository. It only watches: `chain-watch.yml`, started by hand, writes on the pull request what it would have done. `chain/rules.mjs` gives the form of the report that it asks for.
- `improvement/secret-rule/`: trial of a new wording of `gate/reviewer.md`, started by hand (`compare-reviews.yml`). Its cases never change after the first run.
- `improvement/second-review/`: trial of a second reviewer on known faults, started by hand, one stage at a time (`second-review.yml`). Its reviewer and its cases never change after the first run.
- `improvement/chain-measure/`: measure of `chain/` on past changes, started by hand (`chain-measure.yml`). Its expected answers never change, and nothing it reads changes between two runs.
- `settings.json`: what must be able to change without touching the code.
- `setup.ps1`: one-time setup, run by the owner on Windows.

## Checking

- `npm test` runs every test. There is no dependency to install: the one of `hosting/` is only for deployments.
- After a change in `template/`: render it in a temporary folder with `readTemplate`, then run `npm install` and `npm run check` there.
- `npm run watch` shows a real collection. In a cloud session, the network blocks some of the sources: this is normal.

## Rules

- Everything is in English: code, comments, file names, branches, commit messages (`type(scope): summary`), pull requests, issues, labels, documents. The only exception is what the owner and the main coordinator say to each other, in French.
- One pull request = one subject, under 400 lines. Every change waits for the owner's approval: a click in the main Project, or "Approve" in GitHub. Never start `approve.yml`: only the main Project does, after that click.
- Turn auto-merge on (squash) for a pull request that you open here, right after opening it and before asking for the approval. This is the only step towards a merge that you may take: never approve, never merge, never push to `main`. First read `rules/branches/main` with `gh api`: without a required approval of the code owner, a new one after a push, and the check `ci`, leave auto-merge off and report it.
- If GitHub refuses to turn auto-merge on, leave the merge to the owner and say so.
- If the owner asks for changes, or if you push after their approval, nothing merges until they approve the last commit. After their approval, only update the branch with GitHub's `update-branch`. If it meets a conflict, or before any other change, dismiss that approval first, then ask for a new one. Otherwise never dismiss their review, except an approval that they take back with « annule ». Auto-merge can stay on.
- The projects use the tag `stable`, which follows `main` after each merge: a mistake merged here affects every project.
- A rule and what measures it never change in the same pull request.
- A word in brackets (`[PAUSE]`…) added to or removed from a file of `projects/` also changes in the others. A test checks it.
- Texts read by the owner are short and in plain words.
- No dependency when Node is enough. No code "just in case".
- `setup.ps1` stays compatible with Windows PowerShell 5.1, so it is saved in UTF-8 with a byte order mark.
