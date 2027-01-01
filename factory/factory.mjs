#!/usr/bin/env node
// Entry point of the factory: reads the GitHub event, does the work, and answers in the issue.

import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { chooseHost } from '../hosting/index.mjs';
import { createRepo } from './create-repo.mjs';
import { connect } from './github.mjs';
import { STATES, changeState, deleteApp } from './project-state.mjs';

const NO_HOSTING = 'No hosting: merges put nothing online, and the repository holds no key of the host. An application already online stays there, without updates.';
const visibilityOf = (repo, closedUntil) =>
  closedUntil
    ? `Public. Only collaborators can write there, until ${closedUntil.slice(0, 10)}. Two settings are left to the owner, because the factory cannot make them: in https://github.com/${repo}/settings, "Issues" on "Collaborators only"; then, in "Moderation options", "Code review limits" on.`
    : 'Private.';
const MARKER = /<!-- factory: (\{.*?\}) -->/;

/** Reads "Name: value" lines, whatever the Markdown around them. */
export function readRequest(body) {
  const field = (label) => body.match(new RegExp(`^[\\s>*-]*${label}[\\s*]*:[\\s*]*(.+?)\\s*$`, 'im'))?.[1];
  const sheet = field('Sheet')?.match(/(?:#|\/issues\/)(\d+)/)?.[1];
  const name = field('Name')?.replaceAll('`', '');
  // The description lands in HTML and in React code.
  const description = field('Description')?.replace(/[<>{}"`&\\]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!sheet) throw new Error('The line "Sheet: #number" is missing.');
  if (!name || !/^[a-z][a-z0-9-]{1,38}[a-z0-9]$/.test(name)) {
    throw new Error('The line "Name: …" is missing, with 3 to 40 lowercase letters, digits or hyphens.');
  }
  if (!description || description.length > 200) throw new Error('The line "Description: …" is missing, with 200 characters at most.');
  // Optional, so a line that is not understood must stop here: ignored, it would give the key of the host.
  const hosting = body.match(/^[^a-z\n]*hosting(?![a-z])(.*)$/im)?.[1];
  if (hosting !== undefined && !/^[\s*`]*:[\s*`]*none[\s*`]*$/i.test(hosting)) {
    throw new Error('The line "Hosting: …" can only say "none". Leave it out for a project with an application.');
  }
  const visibility = readVisibility(body);
  return { sheet: Number(sheet), name, description, ...(hosting !== undefined && { hosting: 'none' }), ...(visibility && { visibility }) };
}

/** What was public once can have been copied, so any other mention of a private repository stops here. */
function readVisibility(body) {
  const isDescription = (line) => /^[^a-z]*description(?![a-z])/i.test(line);
  const mentions = body.split('\n').filter((line) => (isDescription(line) ? /visib\w*[\s*`]*:/i : /visib|privat|privé/i).test(line));
  if (!mentions.length) return undefined;
  const chosen = mentions[0].match(/^[^a-z]*visibility[\s*`]*:[\s*`]*(public|private)[\s*`]*$/i)?.[1];
  if (mentions.length > 1 || !chosen) throw new Error('Only one line can speak of the visibility, and only as "Visibility: private" or "Visibility: public". Without it, a new repository is public.');
  return chosen.toLowerCase();
}

export function readOutline(body) {
  return (body.match(/^#+ .*outline.*\n([\s\S]*?)(?=^#+ |$(?![\s\S]))/im)?.[1] ?? body).trim();
}

/** The factory only trusts its own comments to know which repository belongs to a sheet. */
export function readRepo(comments) {
  return comments
    .filter((comment) => comment.user.login === 'github-actions[bot]')
    .map((comment) => comment.body.match(MARKER)?.[1])
    .filter(Boolean)
    .map((json) => JSON.parse(json).repo)
    .at(-1);
}

export async function handle(event, tools, context) {
  const { issue, label } = event;
  const { local } = tools; // GitHub, limited to this repository.
  const here = `repos/${context.repository}`;
  const comment = (number, body) => local.api('POST', `${here}/issues/${number}/comments`, { body });

  if (label.name === 'new-repo') {
    const request = readRequest(issue.body ?? '');
    const sheet = local.api('GET', `${here}/issues/${request.sheet}`);
    if (!sheet.labels.some(({ name }) => name === 'project')) throw new Error(`Issue #${request.sheet} is not a project sheet.`);
    const { repo, closedUntil, staging } = await createRepo(tools, {
      ...context.creation,
      ...request,
      // Anyone who can write here can run an old event of the owner again: only a first run shows what they want now.
      byOwner: event.sender?.login === context.creation.owner && context.attempt === '1',
      sheetUrl: `https://github.com/${context.repository}/issues/${request.sheet}`,
      outline: readOutline(sheet.body ?? ''),
    });
    comment(request.sheet, `Repository of the project: https://github.com/${repo}\n${staging ? `Staging: ${staging}` : NO_HOSTING}\n\n<!-- factory: ${JSON.stringify({ repo })} -->`);
    comment(issue.number, `Repository ready: \`${repo}\`\n${visibilityOf(repo, closedUntil)}\n${staging ? `Staging: ${staging} (online in a few minutes)` : NO_HOSTING}`);
    local.api('PATCH', `${here}/issues/${issue.number}`, { state: 'closed' });
    return;
  }

  if (!issue.labels.some(({ name }) => name === 'project')) return;
  const repo = readRepo(local.api('GET', `${here}/issues/${issue.number}/comments?per_page=100`));
  if (!repo) return; // A project without a repository: nothing to do here.
  if (STATES.includes(label.name)) {
    comment(issue.number, await changeState(tools, { repo, state: label.name }));
  }
  if (label.name === 'delete-app') {
    if (event.sender.login !== context.creation.owner) throw new Error('Only the owner can ask for this deletion.');
    // Anyone who can write here can run an old event of the owner again: only a first run shows what they want now.
    if (context.attempt !== '1') throw new Error('This request was started again, and only a new one can delete an application.');
    const sheetUrl = `https://github.com/${context.repository}/issues/${issue.number}`;
    comment(issue.number, await deleteApp(tools, { owner: context.creation.owner, repo, sheetUrl }));
  }
}

async function main() {
  const { env } = process;
  const event = JSON.parse(await readFile(env.GITHUB_EVENT_PATH, 'utf8'));
  const settings = JSON.parse(await readFile(new URL('../settings.json', import.meta.url), 'utf8'));
  const local = connect(env.GITHUB_TOKEN);
  const host = chooseHost(settings.host, env);
  const context = {
    repository: env.GITHUB_REPOSITORY,
    attempt: env.GITHUB_RUN_ATTEMPT,
    creation: {
      owner: env.GITHUB_REPOSITORY_OWNER,
      agentsAccount: env.AGENTS_ACCOUNT,
      variables: { STATE: 'active', ...host.variables },
      secrets: {
        gate: { CLAUDE_CODE_OAUTH_TOKEN: env.CLAUDE_CODE_OAUTH_TOKEN },
        staging: host.secrets,
        production: host.secrets,
      },
    },
  };
  try {
    await handle(event, { local, github: connect(env.FACTORY_TOKEN), agents: connect(env.AGENTS_TOKEN), host }, context);
  } catch (error) {
    const message = `The factory could not finish.\n\n> ${error.message.replaceAll('\n', '\n> ')}\n\nTo try again once this is fixed: remove the label "${event.label.name}", then add it back.`;
    local.api('POST', `repos/${context.repository}/issues/${event.issue.number}/comments`, { body: message });
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
