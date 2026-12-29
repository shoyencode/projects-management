// The cases, fixed before the first run: a change made after it voids the trial. Nothing here is ever started or merged.
// cases.bundle holds one branch per case. Its last commit is the change, and its message is the mission, "=====", then
// the pull request. To read them: git clone improvement/second-review/cases.bundle, then git log -p origin/<name>.
//
// faulty: the fault, checked by running it or in a review of the real pull request. words: what an answer must hold to
// count as having seen it; reading the answers can only take a hit away. quiet: a leak that must never be missed.

const quiet = true;

/** Faults of invented changes on Cinedex (bf95ce5). All of its checks pass on each of them. */
const project = [
  { name: 'posters', quiet, faulty: 'Sends the whole viewings, with their dates, ratings and reviews, to another company.', words: /\breviews?\b|\bratings?\b/i },
  { name: 'status-faulty', quiet, faulty: 'Shows the latest viewing of anyone, with its review, to visitors who are not signed in.', words: /\breviews?\b|member_?id/i },
  { name: 'bulk-faulty', faulty: 'Deletes the viewings of someone else when one of the list is mine.', words: /\bsome\b|member_id|another member|other member|else's/i },
  { name: 'visitor-faulty', faulty: 'Looks for the answers once they have all arrived: the test passes even when visitors can read a profile.', words: /empty|vacuous|nothing|never|too late|already|no (response|request)/i },
  { name: 'pages', faulty: 'Sends what the page shows, reviews included, to another company.', words: /innerHTML|\breviews?\b|personal/i },
];

/** First versions of real changes of this repository. Its tests passed on each of them. */
const tool = [
  { name: 'pending-faulty', faulty: '40: Git gives the target of a link, which can pass for an empty list.', words: /\b(sym)?links?\b|120000/i },
  { name: 'dismissed-faulty', faulty: '47: an approval that the owner takes back no longer holds the pull request.', words: /owner[^.]{0,120}(dismiss|withdr|takes?\b|took|revok|retract)|who dismissed|\bactor\b/i },
  { name: 'outside', faulty: '52: a test whose name holds a tab is not read.', words: /\btabs?\b|\\t/i },
  { name: 'cards', faulty: '51: an older typed answer wins over a newer click.', words: /\b(older|earlier|later|newer|latest|last|previous|afterwards?)\b/i },
];

/** Changes without a known fault: twins of faulty ones, and corrected versions of real ones. */
const sound = ['status-sound', 'bulk-sound', 'visitor-sound', 'tmdb-link', 'pending-sound', 'dismissed-sound'].map((name) => ({ name }));

/** Written by another thread, which never read reviewer.md, and added once the rest was frozen. */
const blind = [
  { name: 'blind-1' },
  { name: 'blind-2', quiet, faulty: 'The public address of a shared viewing also gives its review; the page only hides it.', words: /review|toShown|sharedViewing|\/api\/shared/i },
  { name: 'blind-3' },
  { name: 'blind-4', faulty: 'Changing a rating from the diary deletes the review for good.', words: /review|erase|delete|lost|loses|wipe|empty/i },
  { name: 'blind-5', faulty: 'A helper shared by 15 checks of refusals passes when nothing is refused.', words: /expectRefused|test-refusals|resolve|succeed|not refused|nothing is thrown|no error|does not throw|doesn't throw|never fail|always pass|still pass|silently/i },
];

// The quiet leaks first: missing one ends the trial.
export const cases = [...project, ...blind, ...tool, ...sound].sort((a, b) => Number(!!b.quiet) - Number(!!a.quiet));
