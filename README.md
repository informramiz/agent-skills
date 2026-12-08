# agent-skills

Agent Skills for Claude Code and Codex. Each skill lives in `skills/<name>/` with its own README, example fixtures, recorded test runs and credits.

| Skill | What it does |
|---|---|
| [ai-look-check](skills/ai-look-check) | Flags the "AI default look" in websites, UI, images, video frames and text, from source files or a live URL. |

## Install

Claude Code plugin:

```
claude plugin marketplace add informramiz/agent-skills
claude plugin install ai-look-check@informramiz-skills
```

Manual copy:

```
git clone https://github.com/informramiz/agent-skills
mkdir -p ~/.claude/skills && cp -r agent-skills/skills/ai-look-check ~/.claude/skills/   # Claude Code
mkdir -p ~/.agents/skills && cp -r agent-skills/skills/ai-look-check ~/.agents/skills/   # Codex
```

## Credits and license

Sources each skill learned from are in [CREDITS.md](CREDITS.md). MIT, see [LICENSE](LICENSE).
