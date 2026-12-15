# dotfiles

## New machine setup

```bash
# Install mise
curl -fsSL https://mise.run | sh
export PATH="$HOME/.local/bin:$PATH"

# Clone the repository and submodules under the configured ghq root
GHQ_ROOT="$HOME/repo" mise exec ghq@latest -- ghq get https://github.com/rokuosan/dotfiles

# Change to the dotfiles directory and initialize the skills
cd ~/repo/github.com/rokuosan/dotfiles
git submodule update --init --recursive

# macOS
mise -E macos trust
mise -E macos dot apply --dry-run
mise -E macos dot apply
```

The ghq root is `~/repo`, matching `config/git/config`. After loading the zsh
configuration, press `Ctrl-G` to select a repository with ghq and peco.

### Ubuntu and Debian

From the dotfiles checkout, preview the deployment, install the system
packages and link the dotfiles, then install the mise tools:

```sh
mise -E linux trust
mise -E linux bootstrap --only packages,dotfiles --dry-run
mise -E linux bootstrap --only packages,dotfiles
mise -E linux install
```

If an existing `~/.config/mise/config.toml` conflicts, back it up before
applying the dotfiles. Keep machine-specific tool or settings overrides in
`~/.config/mise/config.local.toml`.

Start a login shell with `zsh -l` to check the configuration, then use
`chsh -s "$(command -v zsh)"` to make future SSH logins start in zsh. The
mise shims are also on PATH for commands run with `ssh host command`.

The Linux profile keeps GitHub CLI authentication in the host's own
`~/.config/gh`. Git signs with OpenSSH using the configured public key.
To sign from an SSH session, make that key available to the remote session
through your SSH agent. The `encrypt`, `sign`, and `verify` tasks also need
an authenticated 1Password CLI session on the machine where they run.

On Linux, `.zshenv` publishes the forwarded agent at
`~/.ssh/agent-forwarded.sock` and exports that stable path. Each new SSH
connection updates the link before Herdr attaches, so existing processes using
that path can sign after reconnecting. This also runs for non-interactive SSH
commands. The most recent connection supplying a socket becomes the target;
disconnecting it requires another SSH connection to refresh the link.
Panes or agents that still hold a raw socket path need to be recreated once.
Check forwarding with `ssh-add -l`; keep Git commit signing enabled if it fails.

## Existing installations

Links that already point to the declared sources are left unchanged. Preview
with `mise -E <profile> dot apply --dry-run` before applying. Existing regular files and
directories conflict; inspect and remove or move only those targets yourself,
then rerun. Links to other sources, including broken links, are repointed.
No automatic backup is configured.

Codex settings use a regular file. `mise dot apply` merges the keys declared in
`config/codex/config.toml`, preserving local project trust, hooks, and application
state. Removing a shared key does not remove its local value. Claude settings
are seeded only when missing, so application-generated settings can remain local.

To apply only the dotfiles from outside this repository:

```sh
mise -C ~/repo/github.com/rokuosan/dotfiles -E linux dot apply  # use -E macos on macOS
```

## Pi extension development

From the repository root, use Node.js 22.18 or later to install the development
dependencies, type-check the extensions, and run the tests:

```sh
npm --prefix config/pi ci --ignore-scripts
npm --prefix config/pi run typecheck
npm --prefix config/pi test
```

Tests live in `config/pi/tests/` and run without Pi, Rex, or API credentials.
Keep extension entry points in `config/pi/extensions/` and their internal
modules and scripts alongside them in the corresponding extension directory.

Open files under `config/pi/extensions/` so the TypeScript language server
picks up `config/pi/tsconfig.json`. Keep the Pi SDK dev dependencies in
`config/pi/package.json` aligned with the installed Pi version. Pi itself
supplies these libraries at runtime.

The compact tool renderer limits collapsed Codemode calls to three terminal rows,
shell tool calls to two rows, and both result previews to four rows. Expand with
`Ctrl+O` (by default) to see the original rendering. Manually entered `!` /
`!!` commands are rendered separately by Pi and are not affected.

## Homebrew packages and applications

Install Homebrew if needed, then install formulae and casks from `Brewfile`:

```sh
mise run setup:brew
```

Existing Homebrew installations are reused, including when `brew` is not on
`PATH` but is in a standard installation location. Installed packages are not
upgraded, and packages outside `Brewfile` are not removed. Use `brew upgrade`
separately when you want to update them.

## Utility tasks

Task scripts live in `scripts/tasks/`. Dotfile deployment links this directory
at `~/.config/mise/tasks` and links `config/mise/config.toml` separately.
When migrating an existing `~/.config/mise` directory symlink, remove only that
symlink before running `mise dot apply`; keep regular directories and files.

`brewup`, `encrypt`, `sign`, and `verify` are shell aliases for their mise tasks. Reload
the mise shell environment after applying the configuration to use them.
Outside an interactive shell, use `mise run --quiet encrypt -- [options] [file]`
(and similarly for `sign` and `verify`). The separator forwards options such as
`--help` to the script. Each task uses the calling directory and requests the
latest Perl through mise; `mise upgrade perl` updates the installed version.

`git-wtclean2` keeps a launcher in `bin/` for use as `git wtclean2`; its Perl
implementation is also a mise task. `update` is in `scripts/tasks/` as well.

Shared process helpers live in `scripts/tasks/lib/Dotfiles/Process.pm`. Modules
have no execute permission, so mise does not list them as tasks. Scripts resolve
this library relative to their real location, including through symlinks.

Perl tasks use `.pl` filenames and declare their command aliases in `#MISE`
comments. Run `mise run format:perl` to format them and `mise run lint:perl` to
check syntax, formatting, and Perl::Critic policies (severity 4 and 5).
The repository's Perl installation hook installs Perl::Tidy and Perl::Critic.
For an already installed Perl, bootstrap these modules with:

```sh
env -u NO_COLOR mise exec perl -- cpanm --mirror https://cpan.metacpan.org --mirror-only Perl::Tidy Perl::Critic
```

## Skills and generated integrations

Repository skills are linked individually into `~/.agents/skills` and
`~/.claude/skills`, leaving externally installed skills in place. Gist skills
and third-party skill repositories under `vendor/` are submodules pinned to a
commit; after cloning without `--recurse-submodules`, run
`git submodule update --init --recursive` before applying dotfiles.

To update the Agent Skills submodules to their upstream revisions, run
`mise update:skills` from the dotfiles repository. Commit the resulting
submodule pointer changes to record the new revisions in dotfiles.

Install or refresh Cloudflare and cosense skills for Codex and Claude Code:

```sh
mise run setup:skills
```

Claude settings are copied only when missing. Existing settings, including
Herdr-generated hooks, stay local. After installing Herdr, generate its
integration rather than copying the generated hook script:

```sh
mise run setup:herdr:claude
```
