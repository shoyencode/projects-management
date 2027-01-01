# Projects Management

A team of Claude Code agents that keeps your projects moving, in the cloud. You talk to a single contact: the Claude Project « Gestion Projets ».

You and the coordinator speak French. Everything else is in English: code, branches, commits, pull requests, issues, labels, messages between Projects and documents.

## Progress

| Step | State |
|---|---|
| 1. Preparation: instructions of the Projects, watch, guided setup | Done |
| 2. One-time setup | Done |
| 3. Trial of the connections between the Projects, GitHub and Claude | Done |
| 4. Factory, merge gate and hosting, needed by projects with code | Done |
| 5. Pilot project | **Your turn**: give your idea to the coordinator |
| 6. Audit and improvement every week | To come |

The details are in [docs/DESIGN.md](docs/DESIGN.md).

## Setup

Only once, in a PowerShell terminal opened in this folder:

```powershell
.\setup.ps1
```

The script guides you through 6 steps and picks up where you stopped. `-Status` shows what is done, `-Step 3` runs one step again.

## What you can tell the coordinator

In French, in your own words. For example:

| You say | What happens |
|---|---|
| « Nouveau projet : … » | It asks its questions, then proposes an outline to validate |
| « Démarre X » | A Project of the reserve takes over and the agents start |
| « Mets X en pause » | The agents save their work and stop |
| « Redémarre X » | It takes stock, then the agents go on |
| « Clôture X » | Final report, repository read-only. The application and its database stay online |
| « X a besoin de code » | The project gets a public repository, with its protections and its hosting. Say « dépôt privé » if you want it private |
| « Mets tout en pause » | Every project stops, improvement included |
| « Où en sont mes projets ? » | A table: state, current work, what waits for your answer |
| An idea to improve this tool | It has the idea studied and comes back with a change ready to approve, or with a question |

The interface of an application is in English, unless you choose another language when you validate the outline.

## What happens to code

1. Every piece of work arrives in a pull request. The gate applies its rules, checks the conditions of success of the project itself, then Claude reviews.
2. An ordinary change merges on its own and goes to staging. The link appears in the pull request.
3. A sensitive change (sign-in, data, money, dependencies, outline of the project, rules of the agents, files shared by the acceptance tests, an acceptance test deleted or renamed, more than 400 lines) waits for your approval. So does a new version for production. After each approval, the coordinator confirms the merge, then the release with its version number and its link.
4. Pendula is the exception (`withoutApproval` in `settings.json`): nothing waits for your approval there, except what you asked to change. This only holds as long as it has no hosting (`Hosting: none`), so nothing goes to production from there. Its workflows, its conditions and the rules of its agents cannot change at all. To change one of them, take Pendula off this list for a while: its changes then wait for you like the others.
5. In Project Monitor, a change of tests alone (`testsWithoutApproval` in `settings.json`) does not wait for you either, whatever its size, unless it deletes or renames a test. This only covers the files that `docs/DESIGN.md` names as free. With any other file in the change, such as `specs/support.ts` or the code, the ordinary rules apply.
6. A new project works this way from its first pull request. To approve everything in a project, ask the coordinator: the change waits for your "Approve". Projects created before this became the default keep their own setting.

## Approving with a click

The coordinator shows you a card with the change, its risk and its exact commit. Your click approves this commit, for a project or for this tool: **it merges at once**, as soon as the checks are green. If the commit changes before your click, a new card is needed. After it, for this tool, your approval stays if the branch only receives the main branch without a conflict. Anything else needs a new card. GitHub sends you an email for every click. At most 100 count in 24 hours (`settings.json`), until you answer the review of January 13, 2027. If a click cannot be passed on, the same card comes back once: click the new one. Your "Approve" button in GitHub always works too.

**To go back**, tell the coordinator « annule ». Before the merge, your approval is cancelled and the pull request is closed. After it, a new pull request undoes the change, with a card if it must wait for you. This gives back neither lost data nor a secret that leaked, and a version already in production needs a new release.

**If you did not click**, an agent went wrong, and nothing stops it before the merge:
1. [Delete the token "Approval"](https://github.com/settings/personal-access-tokens): no click works any more.
2. Open the pull request from the email. If it is not merged, choose "Request changes".
3. Pause the Projects (see "Stopping everything at once"), then have the change undone. If it touched this tool or a secret, replace the tokens too.

## What happens to a change of this tool

Your approval is enough: GitHub then merges the pull request by itself, as soon as the checks are green, and every project gets the change. This needs "Allow auto-merge" in the [settings of this repository](https://github.com/shoyencode/projects-management/settings). Untick it to go back to two clicks.

You are asked once, when the change is ready. A question comes before only for a plan of several changes, an expense or something you must do yourself. The card can offer another choice: nothing merges then, and that choice comes back with its own card. You can also type no: the pull request is closed. Two cards without an answer stop the next changes of the tool.

If something must change first, choose "Request changes", not "Approve" with a remark: an approval merges even if a remark comes with it. Nothing merges until you approve the corrected version.

A chain also says, on a pull request, whether it would have merged it without you. It only watches: your "Approve" is still needed for everything.

## Conditions of success

Every repository has a file `conditions.json`: the commands that must succeed, the number of lines above which you are asked, whether merges are automatic, and whether the acceptance tests are split between two machines when they take too long. To add a condition, ask the coordinator, for example « exige que la page d'accueil de X se charge en moins de 2 secondes ». The change waits for your "Approve". In Pendula, it must first leave the list `withoutApproval`.

An agent can neither get around this file nor make up a result: the gate reads the version on `main`, runs the commands itself, and is the only one to hold the key that can change `main`.

**A limit to know about.** An agent can still write bad code, or a test that proves nothing. It can no longer hide it: everything goes through the review by Claude, which can be wrong.

## Deleting an application

Add the label `delete-app` to the sheet of the project yourself. The factory deletes the application and its databases, test site included, **without keeping a copy**. If it fails, remove the label, then add it back: "Re-run" in GitHub is refused.

For 7 days, Cloudflare can [bring a deleted database back](https://developers.cloudflare.com/api/resources/d1/subresources/database/methods/undelete/), with the id that the factory writes in the sheet. After that, the data is lost for good. To keep it, [export it](https://developers.cloudflare.com/d1/best-practices/import-export-data/) before adding the label, and never store it in a repository.

## Getting data back

The tool keeps no copy of any database, neither at a release to production nor when a project is closed. Cloudflare can take a database back to any minute of the last 7 days (free plan), but no further. Going back replaces the current data. The steps are in [the documentation of Cloudflare](https://developers.cloudflare.com/d1/reference/time-travel/).

## Who you talk to

Only the Project « Gestion Projets ». The others ask it their questions, and it passes them on to you. One action is left elsewhere: creating empty Projects for the reserve.

## Stopping everything at once

In each Claude Project concerned: settings, then "Advanced", then "Pause". To start again, "Resume" in the same place, then tell the coordinator.

## Refilling the reserve

Claude cannot create a Project itself: it takes one from a reserve of empty Projects. The coordinator warns you when only one is left.

1. Create a Project named « Réserve 4 », then 5, 6…
2. Paste the whole content of [projects/dedicated.md](projects/dedicated.md) in its conversation.
3. Tell the coordinator: « Réserve 4 est prête ». Answer "Always allow" when it writes to that Project.

## Replacing an expired token

The factory token, the approval token and the Claude token last one year. To replace them: `.\setup.ps1 -Step 3`.

Step 3 only changes the copy of the factory. Each project keeps the old value until the factory gives it the new one: on its `new-repo` request, already closed, remove the label `new-repo`, then add it back. The factory also renews the key of the merge gate, sets the project to active and puts the staging online again.

The same gesture takes the hosting away from a project that has no application: first add the line `Hosting: none` to the text of its request. Do it while no check of a pull request runs there: its merge would still start a deployment, which fails without the key and opens an issue. The factory then deletes the Cloudflare key of that repository, and merges start no deployment. An application already online stays there until the label `delete-app`. To give the hosting back, remove the line and add the label **yourself**: a version that you approved meanwhile can then go to production. In a project of the list `withoutApproval`, such as Pendula, versions merge without you: take it off the list and have its last version checked before you give the hosting back.

For the Cloudflare token, in this order: step 3, the label on the request of every project online, a successful deployment to staging, then delete the old token in Cloudflare.
