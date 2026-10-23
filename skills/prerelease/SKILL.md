---
name: prerelease
description: Create a GitHub pre-release from the head of main/master with a collected changelog. Infers the next vX.Y.Z-rc.N tag from conventional commits, previews the notes, and creates the tag and pre-release after confirmation. Use when the user says "/prerelease", "cut a pre-release", "cut an RC", or "tag a release candidate".
---

1. From the target repo, run `scripts/prerelease.sh` (pass `--bump patch|minor|major` if the user names one). It is a dry run: it checks that the remote default branch head has no failed checks, picks the tag, and prints the generated release notes.
2. Show the user the tag, the target commit and the notes. Creating a tag and release is visible to everyone with repo access and may trigger tag builds in Jenkins, so get an explicit yes.
3. Run `scripts/prerelease.sh --yes` with the same arguments. It creates the tag on the exact remote commit (not local HEAD) and a GitHub pre-release with notes generated since the last stable tag.
4. Post the release URL to the review channel with the Slack connector (fallback: `../ticket/scripts/notify.sh`), then report the tag and URL.

The changelog comes from merged PR titles via GitHub's generated notes, grouped by `.github/release.yml` when the repo has one. Squash-merged conventional PR titles keep it readable.
