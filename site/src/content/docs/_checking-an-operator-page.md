# Checking an Operator page

An Operator page is done when an agent that knows nothing of Kamosu, handed
only the page's plain-text copy, ends with Kamosu running as the page says, on
a clean machine, once with Docker and once with rootless Podman, and each
machine is removed afterwards (#791, decision 11). The maintainer agreed to
these agent runs when the plan was settled, so a ticket need not ask again.
This file is not a page of the site: Starlight leaves out a file whose name
starts with `_`.

This is how *Install with Docker or Podman* was checked on #793.

## 1. The page where the agent can read it

Serve the site with `just site-preview`, so the agent reads the plain-text
copy at its preview address, `http://<LAN address>:5267/en/run/<page>.md`.
Each run reads the page as it stands then: rebuild the preview after every
fix, before the next run.

## 2. A clean machine per run

A throwaway virtual machine, made for the run and destroyed after it: a
fresh install of a common distribution (#793 used Debian 13's cloud image),
2 cores, 2 GB of memory and 12 GB of disk, an ordinary user with
passwordless `sudo` that the agent reaches over SSH with a key made for these
runs alone, and nothing else installed. Containers on the development machine
are no substitute: Docker inside Docker needs a privileged container, and the
maintainer chose virtual machines.

One machine per run, never shared, and a fresh one for every run again: a
machine one run touched is no longer clean. Wait for its first boot to finish
(`cloud-init status --wait` on a cloud image) before handing it over.

Where the machines are made, and the rules for making and destroying them, are
the host's business: a host that runs these says so in its `AGENTS.local.md`.

## 3. The agent

One agent per machine: a fresh subagent with its model pinned and no other
context. Its brief says:

- what the person asked. For one run, only the line a reader pastes:
  "Read <the page's plain-text address> and install Kamosu for me." For the
  other, the page's address and the engine to use;
- the one SSH command that reaches its machine, the machine's address, and
  that `hostname` must print the machine's name before anything else, or it
  stops. Without this an agent once installed onto the other run's machine;
- to run nothing on its own machine but `ssh`, `curl` for the page and the
  web-fetch tool for pages the page links to, and to read no local file;
- the name and password to give when the page says to ask the person;
- for rootless Podman, to reboot the machine once and check, the page's way,
  whether Kamosu came back, changing nothing to make it;
- to report: whether it ended with Kamosu answering and the first account
  created, with the last `instance_status` answer; each step's commands and
  whether the output matched the page's *You should see*; where it guessed;
  what was wrong or missing.

## 4. Fix and run again

Fix the page from each report, rebuild the preview, and run again on a fresh
machine until a run passes with no change to the page but the wording of
what a command prints. The run that passes is
the one the pull request reports. On #793 the first Podman run on a clean
machine found that Podman's restart service brings back only containers
started with `--restart always`, which no earlier review had caught.

## 5. Clean up

Destroy each machine, as the host's rules say, and delete the SSH key made
for the runs. Record in the ticket what
each run found and what changed.
