// Copyright (C) 2021-2026 Sourav K (souravkl11)
//
// Part of Raganork-MD, free software under version 3 of the GNU General Public
// License with additional terms. See the LICENSE and NOTICE files.

const context = require("./context");

const GAP_MS = 500;
const JOB_TIMEOUT_MS = 60 * 1000;
const tails = new Map();

// a send that never settles would otherwise hold up every later job of the account
function withTimeout(job) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error("paced send timed out")), JOB_TIMEOUT_MS);
  });
  return Promise.race([Promise.resolve().then(job), timeout]).finally(() => clearTimeout(timer));
}

// runs one account's jobs one at a time with a gap between them, so a burst of
// recovered deletes or view onces doesn't flood the chat
function paced(job) {
  const account = context.accountId() || "_";
  const run = (tails.get(account) || Promise.resolve()).then(() => withTimeout(job));
  const tail = run
    .catch(() => {})
    .then(() => new Promise((resolve) => setTimeout(resolve, GAP_MS)))
    .then(() => {
      if (tails.get(account) === tail) tails.delete(account);
    });
  tails.set(account, tail);
  return run;
}

module.exports = { paced };
