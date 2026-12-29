// Hosts are interchangeable: each one is a file of this folder that offers the same operations.
//   secrets, variables        what the repository of a project needs to deploy
//   checkName(name)           fails when an application of that name already exists
//   address(name, target)     public address of the application
//   build(target)             builds the project of the current folder, and returns the folder of the result
//   deploy(name, target, { build, migrations })
//                             checks a build made elsewhere, puts it online, and returns its address
//   remove(name)              deletes the applications and their databases, and returns what was deleted, with the ids
//   undoRemoval               how to bring a deleted database back, for the owner

import * as cloudflare from './cloudflare.mjs';

const HOSTS = { cloudflare };

export function chooseHost(name, env) {
  if (!HOSTS[name]) throw new Error(`Unknown host: ${name}`);
  return HOSTS[name].create(env);
}
