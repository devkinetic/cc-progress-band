# progress-band

Progress bars for long-running jobs, drawn in a band above the Claude Code prompt. Any script in any language can report to it: write a small JSON file, and the band picks it up within two seconds.

```
Jira export   ████████████████░░░░░░░░ 67% 13700/20423 ~4m left
Repo clones   ████████████████████████ ✓ 84/84 took 38m
```

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install progress-band --marketplace devkinetic/cc-progress-band
```

Answer `y` to add the marketplace, then pick a scope. From a shell:

```
claude plugin install progress-band --marketplace devkinetic/cc-progress-band
```

## Reporting progress

Write one file per job to `~/.claude/progress/<id>.json`:

```json
{ "label": "Repo clones", "done": 56, "total": 84, "note": "8.2G" }
```

Rewrite it as the job advances; write to a temp file and `mv` it into place so the band never reads half a file. Delete it to remove the bar.

The plugin also ships a helper, `bin/progress`, which does the same from a shell:

```
progress <id> <done> <total> [label] [note]
progress <id> --clear
```

Treat reporting as optional: a script should keep running if the folder or the helper is missing.

## How bars behave

- **Running:** cyan bar with an ETA from the job's recent pace.
- **Finished** (`done >= total`): green ✓ with how long it took, shown for 45 seconds, then hidden. The file is deleted after an hour.
- **Stalled:** yellow once the count hasn't moved for 6x its usual update gap (at least 90 seconds); hidden after 20 minutes, file deleted after 6 hours.
- Files left over from an earlier session are judged by their modification time, so old finished jobs never reappear.

The timings are constants at the top of `hooks/register.tsx`.

## Telling Claude to use it

Add a line like this to `~/.claude/CLAUDE.md` so every session reports long jobs:

> For any script or job that runs longer than a minute, report progress by writing `{"label","done","total","note"}` to `~/.claude/progress/<id>.json` as it goes. Treat it as optional.
