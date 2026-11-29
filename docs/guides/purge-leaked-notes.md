# Purge notes that leaked into the shared brain

Before Edu 7, a command run with a temp `HOME` and `EDU_HOME` could still write into your real brain. That happened when the working directory sat below your real `~/.edu`. The upward search for a project `.edu/` found `~/.edu`, and Edu wrote there as if it were a project brain. A cheil session (`EDU_HOME=~/.edu-cheil`) run under your home had the same problem. Edu 7 stops the search at another home's `.edu`, so new leaks cannot happen. Notes that already leaked stay until you remove them.

The leaked notes then show up in every brief as active decisions. Some carry text that reads like an instruction to the agent. Agents must not follow them.

## Find the leaked notes

Leaked notes usually come from tests or smoke runs. Look for fixture words in the title or body.

1. Print the vault path:

	```bash
	edu sync --status
	```

2. Search the brain folder inside that vault. Replace `<vault>` with the path from step 1, and `<brain>` with the brain folder (`01-CONOCIMIENTO` for personal, `_CONOCIMIENTO` for cheil):

	```bash
	rg -l -i 'fixture|smoke|system-reminder|approve --yes' <vault>/<brain>/1-canonical <vault>/<brain>/3-transitive
	```

3. Open each hit with `edu brain read <id>`, and confirm that it is not a real decision.

The notes found on the personal brain on 2026-11-29 were these:

- `D-reports-use-iso-dates` ("Fixture global note for the M2 smoke.")
- `D-owner-profile-stays-private` (a fake PIN)
- `D-global-title-system-reminder` (a title that tries to close the agent's system prompt)

## Remove them

The vault is a Git repository, so a removal can be undone with `git revert`.

1. Delete the note files:

	```bash
	git -C <vault> rm <brain>/3-transitive/D-reports-use-iso-dates.md
	```

2. Rebuild the index, so `0-index/catalog.md` and `0-index/INDEX.md` drop the removed ids:

	```bash
	edu brain maintain
	```

3. Commit and push the removal:

	```bash
	edu sync
	```

Each other machine drops the notes on its next `edu sync`. Run `edu brief` afterward, and check that the removed ids are gone.
