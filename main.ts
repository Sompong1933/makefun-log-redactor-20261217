// Fastest Log Secret Redactor: mask API keys, emails and card numbers.
//
// Semantics are exactly the brief's three sequential replacements, in order:
//   (1) /(sk|pk|mfk)_[A-Za-z0-9_-]{12,}/g            -> [KEY]
//   (2) /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g -> [EMAIL]
//   (3) /\b(?:\d{4}[- ]?){3}\d{4}\b/g                -> [CARD]
// each pass seeing the text the previous pass wrote.
//
// Speed choices, all byte-preserving on the valid UTF-8 input:
// - The file is read and written as latin1, so every byte is one code unit
//   and round-trips unchanged. Every character the patterns name is ASCII,
//   and bytes >= 0x80 (every byte of a multi-byte UTF-8 character) are
//   non-word, non-matching characters in latin1 exactly as the decoded
//   characters are, so the result is identical to decoding as UTF-8 while
//   skipping the decode/encode work.
// - Keys and cards use V8's regex engine (the unrolled card pattern is the
//   brief's pattern with its {3} written out, which matches identically).
// - Emails use an '@'-anchored scan instead of the regex: indexOf('@')
//   jumps between candidates, the local part is the maximal run of local
//   characters ending at the '@' (the regex's leftmost start), and the
//   domain end is the rightmost dot in the domain run that has at least
//   two letters after it, taking all of those letters -- exactly where
//   the regex's greedy domain part backtracks to. This avoids the regex
//   trying (and backtracking) at every position of every long word that
//   holds no '@' at all.

import { readFileSync, writeFileSync, readdirSync, mkdirSync } from 'node:fs';

// The capturing group is the brief's own spelling; it also happens to be
// the spelling V8's regex engine runs fastest here.
const KEY_RE = /(sk|pk|mfk)_[A-Za-z0-9_-]{12,}/g;
const CARD_RE = /\b\d{4}[- ]?\d{4}[- ]?\d{4}[- ]?\d{4}\b/g;

// Character-class tables for the email scan (ASCII; latin1 codes >= 128
// are in no class, matching the regexes on decoded text).
const LOCAL = new Uint8Array(256);
const DOMAIN = new Uint8Array(256);
const LETTER = new Uint8Array(256);
for (let c = 48; c <= 57; c++) LOCAL[c] = DOMAIN[c] = 1; // 0-9
for (let c = 65; c <= 90; c++) LOCAL[c] = DOMAIN[c] = LETTER[c] = 1; // A-Z
for (let c = 97; c <= 122; c++) LOCAL[c] = DOMAIN[c] = LETTER[c] = 1; // a-z
for (const ch of '._%+-') LOCAL[ch.charCodeAt(0)] = 1;
DOMAIN[46] = 1; // .
DOMAIN[45] = 1; // -

function redactEmails(s) {
  let at = s.indexOf('@');
  if (at < 0) return s;
  const n = s.length;
  let parts = null;
  let last = 0; // end of the previous match; a match may not start before it
  while (at >= 0) {
    // Local part: maximal run of local characters ending just before '@',
    // not crossing the previous match. Empty means no match at this '@'.
    let start = at;
    while (start > last && LOCAL[s.charCodeAt(start - 1)]) start--;
    if (start === at) {
      at = s.indexOf('@', at + 1);
      continue;
    }
    // Domain run: maximal run of domain characters after '@'.
    let dEnd = at + 1;
    while (dEnd < n && DOMAIN[s.charCodeAt(dEnd)]) dEnd++;
    // Rightmost dot with at least one domain character before it and at
    // least two letters after it; the match takes every letter after it.
    let end = -1;
    for (let p = dEnd - 3; p >= at + 2; p--) {
      if (
        s.charCodeAt(p) === 46 && // .
        LETTER[s.charCodeAt(p + 1)] &&
        LETTER[s.charCodeAt(p + 2)]
      ) {
        end = p + 3;
        while (end < n && LETTER[s.charCodeAt(end)]) end++;
        break;
      }
    }
    if (end < 0) {
      // No '@' hides inside the domain run, so jump straight past it.
      at = s.indexOf('@', dEnd);
      continue;
    }
    if (parts === null) parts = [];
    parts.push(s.slice(last, start), '[EMAIL]');
    last = end;
    at = s.indexOf('@', last);
  }
  if (parts === null) return s;
  parts.push(s.slice(last));
  return parts.join('');
}

function redact(s) {
  if (s.indexOf('_') >= 0) s = s.replace(KEY_RE, '[KEY]');
  s = redactEmails(s);
  s = s.replace(CARD_RE, '[CARD]');
  return s;
}

// Grading: the only file in /input is read, /output/<id>.out is written.
// The brief's sample check pipes stdin instead, so fall back to that when
// /input holds nothing.
let input = null;
let outPath = null;
try {
  const files = readdirSync('/input');
  const f = files.find((x) => x.endsWith('.in')) || files[0];
  if (f) {
    input = readFileSync('/input/' + f, 'latin1');
    outPath = '/output/' + f.replace(/\.in$/, '') + '.out';
  }
} catch {
  // No /input: use stdin below.
}
if (input === null) {
  process.stdout.write(redact(readFileSync(0, 'latin1')), 'latin1');
} else {
  const out = redact(input);
  try {
    writeFileSync(outPath, out, 'latin1');
  } catch {
    mkdirSync('/output', { recursive: true });
    writeFileSync(outPath, out, 'latin1');
  }
}
