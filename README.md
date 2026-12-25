<div align="center">

# When

### Every message. With its time.

**The date and time above every message in Claude Code, and the model that wrote each reply.**

![Latest version](https://img.shields.io/github/v/release/PiniShv/claude-when?label=version)
![Works in the desktop app, the terminal and VS Code](https://img.shields.io/badge/works%20in-desktop%20%C2%B7%20terminal%20%C2%B7%20VS%20Code-111)
![No dependencies](https://img.shields.io/badge/dependencies-none-2FB344)
![Apache-2.0 licence](https://img.shields.io/badge/license-Apache--2.0-2E7DF6)

[Website](https://claude-when.pinishv.com) · [Install](#install) · [How it works](#how-it-works) · [Good to know](#good-to-know) · [Changelog](CHANGELOG.md)

```bash
claude plugin install when --marketplace PiniShv/claude-when
```

<a href="https://claude-when.pinishv.com"><img src="docs/media/social.png" alt="When: a chat in which every message has its date and time above it" width="760"></a>

</div>

In a long session it is hard to tell when you asked something, how long a step
took, or which model answered. When adds a quiet line above each message that
says so:

```
2026-11-21 19:19:38 · Opus 5.6 · high effort
```

## What it does

- **Your messages show when you sent them.** Date and time, in your local time
  zone.
- **Claude's replies show when they were finished, and by which model.** So you
  can see when Claude Code switched to another model or effort level.
- **You do not have to be looking.** A reply that came in while you were in
  another session has its real time when you open it. So do messages from before
  you installed When.
- **Claude knows the times too.** Each prompt carries a hidden note: when it came
  in and, unless Claude is still working, when its last reply ended. Ask "how
  long did that take?" and Claude can work it out.

![When showing a line above each message: the date and time, and the model on each reply](docs/media/demo.gif)

## Install

**Desktop app**

1. Click `+` next to the prompt box, then **Plugins**.
2. Choose **Add marketplace** and enter `PiniShv/claude-when`.
3. Choose **Add plugin**.

**Terminal session**

```
/plugin install when --marketplace PiniShv/claude-when
```

**Shell**

```bash
claude plugin install when --marketplace PiniShv/claude-when
```

To update or remove it:

```bash
claude plugin update when@claude-when
```

```bash
claude plugin uninstall when@claude-when
```

## Nothing to trust

- One TypeScript file, about 240 lines. Read it: [hooks/register.tsx](hooks/register.tsx).
- No dependencies.
- No network calls, no telemetry, no account.
- It reads your computer's clock, your prompts and Claude's replies, and the
  transcript: the file in which Claude Code saves the open session on your
  computer. It writes no files.

## Good to know

- **Where it works:** the Claude Code desktop app, the terminal and the VS Code
  panel. VS Code draws the line in a small card labelled with the plugin's name.
- **VS Code has message times of its own.** If you do not want both, turn off
  **Claude Code: Show Message Timestamps** in the VS Code settings.
- **Mobile:** the Claude mobile app does not ask the mod to draw, so you see no
  line there. Claude still gets the times.
- **What gets a line:** every message in the main chat that Claude Code lets a mod
  draw on. It leaves out a message that is only an image (desktop app and VS Code),
  a summary between two tool calls (desktop app), and a `/` or `!` command
  (terminal). A prompt that has to wait gets its line when Claude takes it.
- **Which model:** the one that answered, also when you had chosen another one.
- **Version:** use Claude Code 2.1.334 or newer. When also runs on older versions,
  from 2.1.316 on, but there some messages get no line: older ones, a prompt that
  had to wait for Claude, and replies in the desktop app and VS Code.

## How it works

When is a mod: a small plugin that draws on Claude Code's own message rows.

1. Claude Code saves each message in the session's transcript with its time, and
   a reply also with its model and effort level.
2. When a message is drawn, When finds it there and puts that on a dim line above
   it. So it does not matter when you look.
3. A new message is often drawn before it is saved. Until then, When uses what
   Claude Code tells it about the message. If the saved time is another one, When
   draws the line again.

When reads the transcript and never edits it. The line is drawn on screen only.
The hidden note is part of your prompt, so Claude Code saves it with the prompt.

The format of the transcript belongs to Claude Code and can change. If it does,
older messages lose their line until When is updated. Most new messages keep
theirs, and nothing else breaks.

## Develop

```bash
claude plugin validate .
```

```bash
claude plugin test .
```

The tests need Claude Code 2.1.334 or newer.

## More

[Contributing](CONTRIBUTING.md) · [Security policy](SECURITY.md) · [Changelog](CHANGELOG.md) · [Code of conduct](CODE_OF_CONDUCT.md)

## License

[Apache License 2.0](LICENSE) © 2026 Pini Shvartsman

When is an independent project. It is not made by or affiliated with Anthropic.
