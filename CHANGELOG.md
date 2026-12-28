# Changelog

All notable changes to this project are documented here.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

## [0.3.0] - 2026-12-28

### Added

- Each reply names the model that wrote it and its effort level, for example
  `Opus 5.6 · high effort`.
- Messages from before you installed When get their line too (Claude Code 2.1.334
  or newer).
- Claude is also told when its last reply ended. Before, it knew only when you
  sent each prompt, so it could not tell how long a reply took.
- A notice from a background task and a message from another agent get their line.

### Fixed

- A reply that came in while its session was not on screen had no time. Now it
  has its real one.
- In the terminal, the last reply of a turn often had no time.
- An old message could show the wrong time: the moment it was drawn, not the
  moment it was written.
- In the desktop app, a prompt that had to wait for Claude showed when Claude took
  it. Now it shows when you sent it.

### Changed

- A reply's time is now when Claude finished writing it, not when it started.
- The hidden note tells Claude when a prompt was received, not when it was sent.
  The two differ when a prompt had to wait.
- When reads the open session's transcript and keeps no file of its own. The times
  that 0.2.0 saved stay on your computer, but they are not used any more.
- Use Claude Code 2.1.334 or newer. With an older version, older messages, a prompt
  that had to wait for Claude, and replies in the desktop app and VS Code get no
  line.

## [0.2.0] - 2026-11-21

### Added

- Times are saved between sessions, for the last 20,000 messages. A resumed
  session shows the times of messages sent after When was installed.
- It works in the Claude Code terminal and in the VS Code panel. A message's time is taken when it is sent,
  so it is there the first time the message is drawn. The terminal never redraws
  a message, so a time added later would not show.

### Known limits

- On the Claude mobile app the time line is not drawn. Claude still gets the send time
  of each message.

### Changed

- The mod is simpler: a time is decided the first time a message is drawn. It no
  longer reads the transcript.
- The time on your message and the time in the hidden note for Claude are now
  the same value.

## [0.1.1] - 2026-11-21

### Fixed

- The first message of a new session now gets a time. Before, only later
  messages did.

## [0.1.0] - 2026-11-21

### Added

- A dim date and time line above each message you send and each reply from
  Claude, in your local time. A reply's time is when Claude started writing it.
- A hidden note with each prompt's send time, so Claude can answer "how long did
  that take?" from real times.
