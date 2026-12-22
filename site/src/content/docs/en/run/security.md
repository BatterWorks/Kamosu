---
title: Security and the Security Record
description: Running Kamosu safely, what its Security Record notes for 90 days, and how to watch its log lines.
describes:
  - src/core/security_record.rs
  - ui/src/routes/settings/instance-security/
sidebar:
  order: 13
---

This page is for the Operator who wants to know what Kamosu defends, what it
leaves to you, and how to see what happened at its doors. Nothing here needs
installing. The full list of what Kamosu defends and does not is
[SECURITY.md](https://github.com/BatterWorks/Kamosu/blob/main/SECURITY.md),
which also says how to report a vulnerability. Kamosu has not been audited by
anyone.

## Running it safely

- **Put it behind HTTPS.** Kamosu speaks plain HTTP. Sign-in cookies travel
  only over HTTPS, and the proxy must pass the `Host` header as the browser
  sent it. See [HTTPS and a reverse proxy](/en/run/https/).
- **Set it up straight after the first start.** Until the first account
  exists, whoever reaches the setup page becomes the Operator. If the first
  page you see says *Welcome back*, someone did: start again from an empty
  folder, as [the install page](/en/run/install/#5-create-the-first-account)
  says.
- **Give agents read-only keys** unless they need to write, and an Operator
  key only to an agent that looks after the instance. An agent reads text
  other people wrote, and that text can carry instructions. See
  [Connecting an agent](/en/run/agents/#what-a-key-can-do).
- **Copy a Backup off the machine.** Kamosu never sends one anywhere. See
  [Backups and where the data lives](/en/run/backups/).
- **Keep Kamosu current.** Security fixes go to the latest release alone. See
  [Upgrading](/en/run/upgrading/).
- **Read the Security Record now and then**, or have something watch its log
  lines, below.

## What Kamosu holds to

- Who may do what is decided in one place, by who you signed in as, the same
  for a person in a browser and an agent at the MCP address.
- Every secret, a Session, an Access Key, a Runner Key, an invite, a recovery
  link, a Share Link, can be ended on its own, and none expires on a clock.
  All but a Share Link are 256 random bits, stored only as a hash and shown
  once. A Share Link's starts with its recipe's name and gives one recipe to
  read.
- Passwords need at least 15 characters, and wrong ones are slowed down.
- A link Kamosu fetches for you reaches public internet addresses only, so a
  recipe link cannot make it read your router or another app on your network.
- The container runs as an unprivileged user, holds one program and no shell.

**Whoever holds the disk holds everything.** An Operator can't see another
person's cookings or shopping list in Kamosu, but anyone who can read the
data folder or a Backup can.

## The Security Record

Kamosu notes what happens at its doors, keeps it 90 days, and sends it
nowhere.

- **Settings › Sign-in history** is each person's own: every sign-in and how
  it was made, a run of wrong passwords at their name as one entry, their
  passkeys, password changes, Access Keys and signed-in devices ended.
- **Settings › Instance security record** is every Operator's: changes to the
  House Notes and the public address, who was made an Operator or stood
  down, accounts disabled, enabled again or deleted, Operator keys and Runner
  Keys made or revoked, Backups downloaded, invites and recovery links
  revoked, and a crowd of sign-ins refused at once.

Each entry says who did it and through what: which device's Session, or which
key.

From a terminal, with a Session opened as
[The first account and inviting people](/en/run/first-account/#1-from-a-terminal)
shows, `list_security_record` reads your own and `list_instance_security_record`
the instance's:

```sh
curl -s -b ~/kamosu-session.txt -X POST http://localhost:5266/api/op/list_security_record \
  -H 'Content-Type: application/json' -d '{}'
```

**You should see** each event with when it happened and through what, newest
first. The instance's record stays empty until an Operator changes something.

> [!CAUTION]
> A change made through an Operator key that nobody remembers making may be
> an agent tricked by text it read. End that key in **Settings › Keys**.

## Its log lines

Each event is also written as one line of Kamosu's log, so a log watcher can
send you a message when one appears. Every line starts with
`kamosu-security ` and has the same seven fields in the same order:

```text
kamosu-security event=signed_in at=2026-10-20T09:15:02.123Z person=p_3f2a9c0d1e4b5a6f subject=- credential=session credential_name="Safari on iPhone" count=1
```

| Field | What it holds |
| --- | --- |
| `event` | What happened, such as `signed_in`, `sign_in_failed` or `house_notes_changed` |
| `at` | When, in UTC |
| `person` | The id of the account it happened to, or of who changed the instance. `-` when none |
| `subject` | The id of the account acted on, such as one made an Operator. `-` otherwise |
| `credential` | The kind of secret involved: `session`, `access_key`, `operator_key`, `job_key` or `passkey`. `-` when none |
| `credential_name` | Its name, in quotes. `-` when none |
| `count` | How many so far, above 1 only for wrong passwords and a crowd at the sign-in |

A line never holds an IP address, a secret, a password or a name someone
typed at the sign-in. A person is named by id: `list_accounts`, as
[The first account and inviting people](/en/run/first-account/#2-check-they-arrived)
shows, says who an id is.

### Every event

A Person's own record:

| Event | When |
| --- | --- |
| `signed_in` | A Session was made: by password, passkey, Invite, recovery link or at setup. `credential_name` is the new Session's. A recovery link's says how many Sessions, Access Keys, Runner Keys and passkeys it ended. |
| `sign_in_failed` | A wrong password at this Person's name, at the sign-in or where their own password is asked again. One run of them is one row, ended by the Person's next sign-in of any kind or an hour with none; each wrong password writes a line with the run's `count` so far. A name nobody holds writes nothing. |
| `passkey_added`, `passkey_removed` | |
| `password_changed` | `credential_name` is the Session that changed it. |
| `access_key_minted`, `access_key_ended` | `credential` is `operator_key` for an Operator key. |
| `session_ended` | `credential_name` is the Session ended. |
| `calendar_link_made`, `calendar_link_ended` | The Person's Calendar Link, which a calendar app reads their Meal Plan with. `credential_name` is the Session that made or ended it. A link made while one was live says `replaced`, since making one ends the one before. |

Every Operator's record:

| Event | When |
| --- | --- |
| `house_notes_changed`, `public_address_changed` | The address is noted whether it was set in Settings or with an Operator's first Share Link. |
| `operator_raised`, `operator_stood_down` | `subject` is the Person. A Person who joins through an Operator Invite is noted as raised, with no `person`. |
| `account_disabled`, `account_enabled`, `account_deleted` | `subject` is the Person. Enabling an account already enabled notes nothing. |
| `operator_key_minted` | Recorded beside its Person's `access_key_minted`, which is the one line written. The row names the Session that minted it. |
| `sign_in_crowd` | Sign-ins refused because too many passwords were waiting to be checked at once: most likely a crowd of guesses at made-up names. One row while it lasts, ended by an hour with none. A line is written when it starts, then once a minute with the count so far while refusals keep coming, the last within a minute of the final refusal. A restart loses the refusals of its last minute. |
| `runner_key_minted`, `runner_key_revoked` | A Runner Key a recovery link ended is `runner_key_revoked` by the recovered Person, through the Session the link opened (#378). One that ended because its maker stood down, or their account was disabled or deleted, is `runner_key_revoked` by whoever did that (#858). One ended by the upgrade that brought this in has no `person`, and no line. |
| `backup_fetched` | A Backup's archive was downloaded. It holds every password hash on the instance. |
| `backups_resumed` | An Operator said a restore was settled, so the Backups carry on and the newer ones go as fresh ones replace them. See [Backups and where the data lives](/en/run/backups/#after-restoring). |
| `invite_revoked` | An Invite that makes an account was revoked before it was used. It says whether it would have made an Operator. One that ended because the Operator who made it stood down, or their account was disabled or deleted, is noted as revoked by whoever did that (#897). When its maker's account is recovered, it ends too, noted as revoked by the recovered Person through the Session the recovery link opened (#913). |
| `recovery_link_revoked` | A recovery link was revoked before it was used. `subject` is the Person whose account it opened. One that ended with the Operator who made it is noted as an Invite is (#897). Nothing is noted when a link ends with the account it opened, or because that account got a newer link, was recovered or changed its password. |

For the Operators' events, `person` and `credential` say who made the change
and through what. A change made through an Operator key that nobody remembers
making may be an agent tricked by text it read: end that key.

### Watching them

Follow only these lines (`podman` for `docker` if that is your engine):

```sh
docker logs -f kamosu 2>&1 | grep --line-buffered '^kamosu-security '
```

Lines worth a message the moment they appear:

```sh
grep -E '^kamosu-security event=(sign_in_crowd|house_notes_changed|operator_raised|backup_fetched) '
grep -E '^kamosu-security event=sign_in_failed .* count=([5-9]|[1-9][0-9]+)$'
```

The second catches guesses made one after another. Guesses fired in a burst
are turned away before Kamosu checks them, with *try again in a few seconds*,
and those are not counted as wrong passwords: the first line's `sign_in_crowd`
is the one that catches a crowd.

Since a line carries no address, a tool that bans addresses, such as
fail2ban, has nothing to ban from it. Ban at the reverse proxy instead, which
sees the address: a failed sign-in is a `401` answer to `POST /auth/login`.

## What next

[Troubleshooting](/en/run/troubleshooting/).
