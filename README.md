# agent-skills

Agent Skills for Claude Code and Codex. Each skill lives in `skills/<name>/` with its own README, example fixtures, recorded test runs and credits.

| Skill | What it does |
|---|---|
| [ai-look-check](skills/ai-look-check) | Flags the "AI default look" in websites, UI, images, video frames and text, from source files or a live URL. |
| [no-ai-writing](skills/no-ai-writing) | Text gate: flags the signs of machine-written copy (stock phrases, chatbot residue, tool traces, invisible characters) in 9 channels, plus a by-eye review. |
| [claude-token-bench](skills/claude-token-bench) | A tool, not a skill: compares Claude Code token usage across setups on your own repo and tasks. |

Related: [agent-process-factory](https://github.com/informramiz/agent-process-factory): a tool that turns a model of your team's delivery process into pictures, pages and short texts, and checks it against your own documents. It is a separate project, not a skill to install.

## Install

no-ai-writing runs on plain Node 22 or later (tested on 22, 24 and 26) and needs no packages.

Claude Code plugin:

```
claude plugin marketplace add informramiz/agent-skills
claude plugin install ai-look-check@informramiz-skills
claude plugin install no-ai-writing@informramiz-skills
```

Manual copy:

```
git clone https://github.com/informramiz/agent-skills
mkdir -p ~/.claude/skills && cp -r agent-skills/skills/ai-look-check agent-skills/skills/no-ai-writing ~/.claude/skills/   # Claude Code
mkdir -p ~/.agents/skills && cp -r agent-skills/skills/ai-look-check agent-skills/skills/no-ai-writing ~/.agents/skills/   # Codex
```

## Credits and license

Sources each skill learned from are in [CREDITS.md](CREDITS.md). MIT, see [LICENSE](LICENSE).
