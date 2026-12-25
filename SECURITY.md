# Security Policy

## Reporting a vulnerability

Use **Report a vulnerability** on the repository's
[Security tab](https://github.com/PiniShv/claude-when/security). It opens a
private report that only the maintainer can read.

Do not open a public issue for something that lets one person's code or data
reach another's.

Include:

- what you did, in steps anyone can repeat
- what happened, and what you expected instead
- your When version (`claude plugin list`) and Claude Code version

Expect an answer within a few days. This is a one-person project with no bug
bounty and no formal deadline. Please give me a reasonable time to ship a fix
before you publish. You get credit in the changelog if you want it.

## Trust model

Read this before deciding whether a finding is a bug.

- **When runs inside Claude Code, with your permissions.** It is a mod: one
  TypeScript file, about 240 lines. It has no server, no background process and
  no helper program.
- **It makes no network calls.** No telemetry, no analytics, no update check.
- **It reads your computer's clock and one file.** The file is the transcript, in
  which Claude Code saves the open session on your computer. When takes the ids,
  times, model names and effort levels from it. It keeps them in memory only and
  writes no files.
- **It sees each prompt as you send it, and each reply and its thinking as Claude
  writes them**, to note the time and the model. It keeps the text of the last
  reply in memory, to know it again when an app draws it. Each piece of a reply is
  passed on first, unchanged, so a failure in When cannot cost you a part of it.
- **It adds one hidden note to each prompt**, for Claude: when the prompt came in
  and, unless Claude is still working, when its last reply ended. Claude Code
  saves the note with your prompt. When itself never edits the transcript, and the
  line above a message is drawn on screen only.

## In scope

- a way to make When send data anywhere, write a file, or read a file other than
  the transcript of the open session
- a way to make the hidden note carry anything but times
- a way to make When break or block a prompt or a turn, or change a reply

## Out of scope

- bugs in Claude Code itself
- a wrong or missing time or model on a message (open a normal issue)
- anything that needs access to your computer first
