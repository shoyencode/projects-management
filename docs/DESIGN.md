# Design

The owner approved the first plan on December 27, 2026. This document describes what was built from it and what is left. The original plan, in French, is in the Git history (`docs/PLAN.md`, commit 416c9fc). When this document and the other files disagree, the other files are right.

## What was decided with the owner

- One main Project coordinates, and each project has its own Claude Project. A project only has a repository if it needs one.
- After a one-time setup, the owner only talks to the coordinator. One action is left elsewhere: creating empty Projects for the reserve.
- The owner and the coordinator speak French. Everything else is in English.
- The tool improves itself, including its way of improving: full audit and watch every week, ideas of the owner at any time. Nothing changes without their agreement.
- It works with Pro, Max or Ultra, and starts again on its own when the quota comes back.
- No maximum pace. The owner sets it by starting, pausing, resuming or closing projects.
- Only low-risk code changes merge without the owner. In a new project, they do so from the first pull request (decided on December 28, 2026).
- The agents have their own GitHub account. They never approve or merge. On this repository only, they turn on GitHub's auto-merge for their own pull requests, so that the owner's "Approve" also merges (decided on December 28, 2026).

## Organization

```text
The owner, on their phone
└─ Main Project « Gestion Projets »: their only contact
   ├─ Project « Amélioration »: audit of the tool and watch
   ├─ Dedicated Project A, with a repository: an application, for example
   ├─ Dedicated Project B, without a repository: research, content, organization
   └─ Reserve: empty Projects, ready to be given out
```

Claude cannot create a Project: no command or documented API allows it. The owner created a few empty ones in advance, and the main Project takes one for each new project. The report of Monday warns when only one is left.

A project is `ready`, `active`, `paused` or `closed`. Closing deletes nothing. Deleting an application or its database is a separate request, confirmed from the owner's GitHub account. No copy is kept: Cloudflare can bring a deleted database back for 7 days.

| | With a repository | Without a repository |
|---|---|---|
| Missions | GitHub issues | List kept in the memory of the Project |
| Delivery | Merged pull request, then staging | File in the Context tab |
| Done when | The gate has merged | Every criterion has its proof, checked by a second agent |
| Approval of the owner | Sensitive change, release to production | Anything sent, published or paid for outside |

Without a repository, no technical lock stops an agent: these rules are instructions, weaker than the merge gate.

## Who decides

| Decision | Who |
|---|---|
| Outline of a project, start, pause, resume, closing | The owner, in the conversation |
| Change of the tool: rules, checks, models, hosting, audit method | The owner, in the conversation, then with a click or "Approve" in GitHub |
| Sensitive code (sign-in, data, money, migrations, dependencies, outline of the project, rules of the agents, files shared by the acceptance tests, an acceptance test deleted or renamed) and release to production | The owner, with a click in the conversation or "Approve" in GitHub |
| Deleting an online application or its data | The owner, with a label from their GitHub account |
| Anything sent, published or paid for outside | The owner, in the conversation |
| Sensitive code of a project without hosting listed in `withoutApproval` (`settings.json`) | The agents, under the rules of the gate |
| A change made only of the free files named below, in a project listed in `testsWithoutApproval` (`settings.json`) | The agents, under the rules of the gate. A deleted or renamed test still waits for the owner |
| Everything else, staging included | The agents, under the rules of the gate |

For code, GitHub only counts an "Approve" from the owner's account. It comes from the owner, or from the workflow `approve`, which sends it after their click on a card.

**What a click proves.** Only the main Project should start this workflow, but this is an instruction: all agents share one GitHub account, so GitHub cannot refuse the others. **A tricked agent could approve in the owner's place, this tool included, and nothing would stop it before the merge.** The owner chose this on December 29, 2026: no page, no GitHub, and no 24-hour delay, because clicks are for extreme subjects only. What is left:
- a click approves one exact commit, and the checks and rules stay the same. If `main` is then merged into the branch, GitHub moves the approval to the new commit (seen on December 29, 2026). The gate of a project refuses it and asks again. On this tool GitHub merges without a new click. This is accepted for a merge without conflict, which leaves the approved change as it was. After a conflict or an edit by hand, the agents dismiss the approval and ask for a new click: this is an instruction. GitHub cancelled the approval when a merge also changed a file, seen once, but it does not document how it compares, and a moved or reindented line may escape it. A commit that the owner refused in GitHub cannot be approved by a click;
- its token is weaker than the one of the factory, and only `main` can use it;
- GitHub writes to the owner without going through an agent. The email often comes after the merge: it helps to undo, not to prevent;
- at most 100 clicks in 24 hours, refused ones included, until the owner answers the review of January 13, 2027. The first limit, 40, stopped a click of the owner on December 30, 2026. The busiest 24 hours had 75 approvals: 100 leaves room above that, and is not a measure of what is safe. The run, the notice and the review in the pull request keep the record. Agents can delete the run, not the two others.

**A project without approval.** On December 30, 2026, the owner asked that nothing in Pendula waits for them, except its published versions. The list `withoutApproval` is in this repository, so a project cannot add itself. It only counts for a project without hosting (`HOSTING` is `none`): with one, a version could go online without the owner. Without that variable, the ordinary rules come back, but a version merged meanwhile is on `main`, ready to ship: `README.md` says what to do before giving the hosting back. For a project of the list:
- what would wait merges once the checks and the review are green: reserved files, outline, deleted test, long change, subject that the reviewer finds sensitive. "Request changes" of the owner and `autoMerge: false` still wait;
- after 3 reviews that asked for a fix, the work stops: it starts again as a smaller mission;
- the gate refuses any change to `.github/`, `.mcp.json`, `conditions.json`, `docs/LEARNINGS.md`, `.gitleaks.toml`, `.gitleaksignore`, and `.claude/`, `CLAUDE.md` or `AGENTS.md` in any folder. Only a workflow of `main` reaches a key. The files of gitleaks can turn the search for secrets off. The rest is obeyed or started by agents whose account reaches every project. To change one of these files, take the project off the list, then put it back: its `CODEOWNERS` counts again meanwhile. A check that began before still merges: to stop one at once, choose "Request changes".

What is lost: only the review stands between an agent and the checks themselves (`scripts/`, `package.json`), the outline, the licence, the dependencies and the most sensitive code. A file such as `.ignore` can also hide others from the search of the reviewer (issue 87). A check weakened once stays weak for every later change. Do not list a project with users, personal data or money.

**Tests without approval.** On December 30, 2026, the owner chose that changes of tests alone no longer wait in Project Monitor, which only they read (`testsWithoutApproval`, in this repository too). Free: `specs/*.spec.ts`, `specs/pending.json`, `specs/fixtures/github.json`, and with them `docs/*.md`, except `SECURITY`, `PRODUCT`, `LEARNINGS`, `GITHUB_KEY` and the rules of the agents. A single other file, or documents alone, bring every rule back. Neither the size of the change nor a subject that the reviewer finds sensitive makes it wait. A deleted or renamed test, a file that its `CODEOWNERS` reserves, "Request changes", `autoMerge: false` and a fourth review still do.

What is lost: a test made weaker under the same title, an existing test listed again in `specs/pending.json`, or test data that hides a mistake, is stopped by the review only. A wrong figure can then reach the owner's screen.

## From a request to production

1. **Factory.** The label `new-repo` on an issue creates a public repository from `template/`, with its rules, its labels, its environments, its hosting and the invitation of the agents. With the line `Hosting: none`, the project gets no key of the host and nothing is ever deployed. With the line `Visibility: private`, the repository is private, but its sheet here stays public. The choice only counts at the creation: the factory never changes the visibility of a repository that exists. A public one starts empty and closed to strangers: pull requests, comments and issues for collaborators only, the search for secrets on, and a policy that lets its gate start. The limit on comments and issues lasts 6 months, or as long as the one that the owner set for the whole account. GitHub's API offers no way to set two others, so the answer of the factory names them. The labels of a project sheet apply its state.
2. **Missions.** Tests first, in their own pull request, listed in `specs/pending.json` as long as they fail. Then the code, which cannot touch those tests.
3. **Gate.** Always read from `main`. It only handles pull requests opened by the owner, the agents or Dependabot, recognized by their account number: in a public repository anyone can open one, even from a branch of the agents. Fixed rules, then the commands of `conditions.json` run by the gate itself without any secret, then a review by Claude that can only read, 3 rounds at most without the owner (see below). The changed files and the difference to review come from the exact commits to merge, because the branch and the target of a pull request can change during a run. So does the copy of the code given to the reviewer, whole whatever a `.gitattributes` of the project says. Only a file named as an image, a font, a sound, a video or a PDF can count no line and show no content: anything else counts as text. A program that keeps such a name still hides its content, and only the code that loads it shows. A pull request once found sensitive, or on which the owner asked for changes, waits for their "Approve" on its last commit. The commit approved is read from the run that the approval started, because GitHub moves the review itself to a new commit after a plain merge of `main`: any new commit needs a new "Approve", and so does a change of the target branch.
4. **Merge.** With a key that only the gate holds. A rule refuses every other way to write to `main`, even for the owner.
5. **Deployment.** Staging at every merge, production when a version is approved. A first job builds the project without any secret. A second one checks this build, then puts it online without running anything of the project. The result is announced in the pull request, then by the coordinator.

In step 5, the deployment also closes the ways for any file of the server to read the secrets by itself (`disallow_importable_env`). This is not a wall: the code that receives `env`, or that replaces a function used on a secret, still reads it. Only a second application that alone holds the secret would stop that. To study before the first secret with high stakes, such as payments.

Step 5 also turns off the address that Cloudflare gives to each version (`previewUrls: false`). Otherwise an earlier version stays online on the current data, with the flaws fixed since. The deployment reads the setting back. It fails if Cloudflare says that it is still on, and only warns, on the pull request, if Cloudflare gives no clear answer.

In step 3, the rounds are the reviews that asked for a fix. Those of the other pull requests that never reached `main` count too, open or closed, if they name the same mission or hold a commit already reviewed there: opening a new one gives nothing back. After the third, each "Approve" of the owner allows one review, of the commit that they approved. It is also their approval of that commit: if the review finds nothing to fix, it merges, even if that review is the first to find it sensitive. A closed pull request counts for its mission for good, even once another one of that mission has merged: otherwise a small merged change would clear the count. This only counts what agents do in good faith: the same work under a new issue, with rewritten commits, starts again from zero.

Also in step 3, the acceptance tests run before the unit tests, whose code can change any file on that machine. They only use packages, `app.json` and files of `specs/`: the gate refuses the others by name, but it only sees a relative path written out in full. It also compares the titles of the tests before and after the merge, as they are written in the `*.spec.ts` files: one that is no longer there, is skipped (`test.skip('title')`) or is in a comment waits for the owner. A changed title waits too, because it looks the same as a deletion. Moving a test to another `*.spec.ts` file does not wait. The rest is left to the review by Claude: a test changed or emptied under the same title, skipped from the inside or with its whole group, made unreachable, declared under another name than `test`, or removed from the list that a loop goes through.

A release to production does not copy the database, because the releases of a public repository can be downloaded by anyone. Going back relies on [Time Travel](https://developers.cloudflare.com/d1/reference/time-travel/) of Cloudflare D1: any minute of the last 7 days on the free plan, 30 days on the paid one. For the same reason, closing a project or deleting an application makes no copy either.

The host and the database are replaceable modules, chosen in `settings.json`. Changing the kind of database would still be real work: this separation reduces it, it does not remove it.

## The chain of the tool, watching only

The owner wants to click only for extreme subjects, and chose to let a review judge almost everything. `chain/` says what would then happen to a change of this repository. **Today it decides nothing:** every change still waits for the owner.

1. A second thread attacks the change, and writes a report on its exact commit. Without it, nothing starts.
2. Fixed rules (`chain/rules.mjs`) make a change wait whatever the review says: the files that decide or that set the rights of the projects, a line about a key or a right, a link or a content that is not text, more than 400 lines.
3. Claude (`chain/judge.md`) looks for faults, says whether the change has one of six effects, and clears one by one the lines of the programs and of the instructions. A doubt or a missing answer waits. It can only add a wait.

The six effects: a key or a right added or widened, a check loosened, more things that count as the agreement of the owner, data lost or leaked, a first release without a click, a change of this list.

**What the owner gives up once it decides:** a mistake of the review could change what counts as their agreement, or let a hidden leak through, and every project follows at once. The report cannot be trusted alone either: all agents write with the same account.

**Not there yet, and needed before it decides:** the key that merges, the reading of the owner's approval, signed answers, tests that cannot reach each other, a subject for new behaviour (a change of the tool can be built without asking, so only the owner's click stops a new behaviour), and the step that takes the projects back to the version before. They come together, with their own approval, after the measure.

## A tool that improves itself

| Level | What improves | From what |
|---|---|---|
| 1. The projects | Each application or deliverable | Audit of the project, product agent, feedback of the owner |
| 2. The tool | Everything that runs the projects | What the projects revealed, the watch, ideas of the owner |
| 3. The improvement itself | Audit method, measures, sources, way of choosing and testing a change | Its own results |

Example with a bug that reached production: the bug is fixed in the project, the tool gets a check that prevents this kind of bug everywhere, and the audit looks for why it had not seen it.

A change of the tool follows a path: study with a predicted effect, code, a second agent that tries to prove it wrong, approval of the finished change by the owner, trial on a single project, review on a planned date. If the effect is there, it extends to every project. Otherwise it is undone. The owner is asked once, on the exact commit. A question comes before the code only for a plan of several changes, an expense, something that only they can do, or an idea of theirs that the study advises against: its answer approves no pull request. The price: a "no" throws away finished work, and two unanswered cards stop what follows.

A loop that changes itself can learn to give itself good marks instead of making progress. Three locks prevent it:
- **The agreement of the owner is required.** No agent can change the tool, or the way it improves, without their approval. A false click could: see "What a click proves".
- **A change never touches what measures it.** Changing a measure is a separate change.
- **Some of the reference cases stay hidden from the agents.** They only see the total score, so they cannot adapt to them.

These locks can change too, but only if the owner asks for it.

## What is left

**5. Pilot.** The owner gives an idea to the coordinator. The first plan turned on automatic merges only after the owner had approved 10 pull requests and agreed with the gate at least 9 times out of 10. On December 28, 2026, the owner made them the default for new projects: this threshold no longer applies.

**6. Continuous improvement.** Starts with the first missions of the pilot:
- `improvement/audit-method.md`, measures collected by a script without AI, reference cases, and `improvement/JOURNAL.md`;
- a second tag, `trial`, followed by the project that tries a change, while the others stay on `stable`.

*Done when:* an improvement proposed by the owner goes through study, recommendation, trial, extension and way back; the host of a test project changes with a single setting; and the audit, given a flaw it had missed, proposes a change of its own method that finds another flaw of the same kind.

**7. Product agent.** Started as the "Product owner" of `projects/dedicated.md`, asked for by the owner on December 29, 2026. It works from the outline, the owner's answers and proven failures, on a first project only, then on the others if its first 6 missions are useful. Once an application has real users and a free measure of its use, every proposal will also name a signal, a cost and a condition for giving up.

**8. Other projects.** The factory will also be able to adopt an existing repository.

## Limits

- **Claude quota.** Without a maximum pace, the agents can use all of it. The owner's own sessions then stop too. Pausing projects keeps some of it.
- **GitHub minutes.** About 2 cents per pull request, around 30 pull requests a day within the included allowance, shared with the owner's other private repositories. Public repositories use none of it.
- **Same family of models.** Claude reviews Claude, with the same blind spots. Hence the priority given to automatic checks.
- **Separation of the projects.** It covers memory and instructions, not rights: all agents share the same GitHub account and the same cloud environment. No production secret is stored there.
- **Factory token.** The most sensitive secret, because it creates and sets up repositories. Only the workflows of `main` can use it. After each merge, `factory/key-protection.mjs` checks that this is still true, here and in the projects. It puts the limit of `factory`, `gate`, `staging` and `production` back by itself, after writing an issue that names the keys to replace. It only reports the rest, such as another environment that holds a key. It cannot see a gap opened and closed between two merges, a key already read, the keys of Dependabot, or its own workflow turned off or skipped. If a repair of `factory` failed three times between its two calls, no workflow could use these keys, this check included, until the owner adds `main` by hand, as its issue says.
- **Approval token.** Sends the approval of the owner after a click, in every repository. It can approve, refuse and edit pull requests, and read code and issues. It cannot push, change a rule or read a secret. Kept in the same environment as the factory token.
- **Cloudflare token.** The same one deploys every project, and opens all the applications and databases of the account. It stays out of reach of the code of the projects, but not of whoever controls the deployment job, `cf` or its dependencies. Only separate Cloudflare accounts would limit that.
- **Recent features.** Projects are in beta and scheduled tasks in preview. Their behavior can change: the watch keeps an eye on them.

## What we learned while building

- On a personal repository, GitHub Actions cannot get around a rule, but a deploy key can. Any workflow of any branch can speak as `github-actions[bot]`: the gate signs its verdicts.
- In cloud sessions, `gh issue` and `gh pr` do not work, because GraphQL is blocked. Use `gh api`.
- A message between Projects can only carry the owner's message when the owner started the turn.
- Production ships the merge commit, which the gate checked, not the branch of the agent.
- The runners of GitHub only read ed25519 keys in OpenSSH's own format. Vite refuses a mode named `local`.

## Sources

- Claude Projects: https://code.claude.com/docs/en/claude-projects
- Scheduled tasks: https://code.claude.com/docs/en/routines
- Cloud sessions and environments: https://code.claude.com/docs/en/claude-code-on-the-web and https://code.claude.com/docs/en/cloud-environments
- Development with agents, guide by Anthropic: https://claude.com/resources/articles/the-ai-native-sdlc-playbook
- Agent tools that improve themselves: https://arxiv.org/abs/2604.25850 (each change carries a prediction), https://arxiv.org/abs/2606.09498 (small changes, accepted after non-regression tests) and https://sakana.ai/dgm/ (observed drift)
- GitHub Actions billing: https://docs.github.com/en/billing/concepts/product-billing/github-actions
- Workflows shared between private repositories: https://docs.github.com/en/actions/how-tos/reuse-automations/share-across-private-repositories
