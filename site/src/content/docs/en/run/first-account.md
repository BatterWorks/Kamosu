---
title: The first account and inviting people
description: What the Operator's account can do, how to invite the people you cook with, and how to look after their accounts.
describes:
  - ui/src/routes/settings/people/
  - ui/src/routes/operator/
  - ui/src/routes/recover/
  - src/core/accounts.rs
sidebar:
  order: 3
---

Kamosu has no sign-up page. The first account is made when Kamosu first runs,
and every other account starts from an invite link an Operator makes. This
page makes invite links, from Settings and from a terminal, and covers what
comes after: more Operators, a forgotten password, an account to close.

## What you need

- **Kamosu running, with its first account made**, as
  [Install with Docker or Podman](/en/run/install/) leaves it.
- **HTTPS and a public address**, as
  [HTTPS and a reverse proxy](/en/run/https/) sets up, before you send a link
  to someone on a phone. Without a public address, an invite carries whatever
  address your own browser had open, which may not open for them.

## The Operator

**The first account is an Operator**: it runs this Kamosu. An Operator cooks
like everyone else, and also invites people, makes other Operators, sets the
public address, takes Backups and sets up a Runner. An Operator does not see
another person's cookings or shopping list.

Kamosu can have several Operators. The last one cannot be stood down,
disabled or deleted, so an instance always has someone to run it.

Everyone else is a cook. Settings shows the Operator's card as
*Runs this Kamosu*, and a cook's as *Cook*.

## 1. Make an invite link

In Kamosu, open **Settings › People**. Under **Invite someone new**:

1. Under **Their Kitchen**, choose one of your Kitchens for them to arrive in,
   or leave it at **None**. A Kitchen is the people who cook from each
   other's recipes.
2. Tick **They run this Kamosu too** only for someone who will be an Operator
   with you.
3. Press **Make the invite link**, then **Copy the link**.

Send the link to that person however you like. **It works once, for the first
person who opens it, until you cancel it.** It does not expire on a clock.

They open it on their phone, read a few screens about Kamosu, then choose
their name and a password of at least 15 characters. They arrive signed in,
in the Kitchen you chose.

**Links not opened yet**, further down **Settings › People**, lists every
invite and recovery link nobody has used, with **Revoke** to stop one.

## 1, from a terminal

An agent, or anyone working over SSH, makes the same link with two requests:
one to sign in, one to make the invite. Signing in keeps a Session in a
file, as a browser keeps a cookie. Keep that file to yourself: it opens your
account.

```sh
install -m 600 /dev/null ~/kamosu-session.txt
read -rs password
printf '{"name":"%s","password":"%s","session_name":"terminal"}' "Your name" "$password" \
  | curl -s -c ~/kamosu-session.txt -X POST http://localhost:5266/auth/login \
    -H 'Content-Type: application/json' --data-binary @-
unset password
```

Put the account's name in place of `Your name`. `read -rs` takes the password
as you type it, without showing it and without it landing in your shell's
history. Type it and press Enter. A password holding `"` or `\` needs a `\`
before each.

**You should see** an answer such as
`{"ok":true,"result":{"person_id":"p_fdbce8113ea27066","session_id":"s_fc37b3eecc03ec85"}}`.
Note the `session_id`: you end the Session with it at the end. **If you see**
`that name and password do not match`, one of the two is wrong.

An agent asks the person for their name and password. With no keyboard to
type into `read -rs`, it sends the same request in one command, the password
in the `printf` in place of `$password`: a command run over SSH, as an agent
runs them, lands in no shell history.

```sh
curl -s -b ~/kamosu-session.txt -X POST http://localhost:5266/api/op/mint_invite \
  -H 'Content-Type: application/json' -d '{}'
```

**You should see** an answer such as:

```json
{"ok":true,"result":{"id":"al_88a0654ac1580bf7","link":"/invite/46ce8a…","url":"https://recipes.example.com/invite/46ce8a…"}}
```

`url` is the whole link to send. It is `null` until a public address is set,
and then the link is your Kamosu's address followed by `link`.
`{"is_operator":true}` in place of `{}` makes an invite for an Operator.

## 2. Check they arrived

Once they have opened the link, **Settings › People** lists them under
**Everyone**, as a *Cook* or as *Runs this Kamosu*. From a terminal,
`list_accounts` answers the same list:

```sh
curl -s -b ~/kamosu-session.txt -X POST http://localhost:5266/api/op/list_accounts \
  -H 'Content-Type: application/json' -d '{}'
```

**You should see** each account by name, with `"is_operator"` true or false:

```json
{"ok":true,"result":{"accounts":[{"created_at":"2026-12-03T20:42:55.612Z","disabled":false,"is_operator":true,"is_you":true,"name":"Sam"}, …]}}
```

## 3. End the terminal's Session

If you signed in from a terminal, end that Session so the file opens nothing, with the
`session_id` the sign-in answered:

```sh
curl -s -b ~/kamosu-session.txt -X POST http://localhost:5266/api/op/revoke_session \
  -H 'Content-Type: application/json' -d '{"session_id":"s_fc37b3eecc03ec85"}'
rm ~/kamosu-session.txt
```

**You should see** an answer starting `{"ok":true`.

## Looking after accounts

Each person under **Everyone** in **Settings › People** opens to these:

| To do this | Press | What happens |
| --- | --- | --- |
| Make them an Operator | **Make an Operator** | They run this Kamosu with you |
| Stop them being one | **Stand down** | They are a cook again. Every Runner Key they made ends, and so does every recovery link and invite for a new account they made that nobody has used |
| Send a new password link | **Recovery link**, on an account that is not disabled | A link, good once, where they choose a new password. Copy it and send it. Enable a disabled account first |
| Stop them signing in | **Disable** | Their devices and keys stop at once, the Runner Keys they made among them. So do the recovery links, Kitchen invites, Cookbook invites and invites for a new account they made that nobody has used. The account stays, marked *disabled* |
| Let them sign in again | **Enable**, on a disabled account | Their password and passkeys work again, and an Operator is one again. The devices, keys, Runner Keys, calendar link, recovery links, Kitchen invites, Cookbook invites and invites for a new account the disable stopped stay stopped |
| Close the account | **Delete** | The same, for good. Their name stays on every version they wrote |

> [!NOTE]
> Standing down, disabling or deleting an Operator also ends every Runner Key
> made before Kamosu noted who makes them, since it may be theirs. If the
> Runner stops, make it a new key, as the first step under *Afterwards* below
> says.

> [!NOTE]
> Kamosu began noting who makes an invite for a new account or a recovery link in the release
> after v0.7.0. One made before that does not end with its maker, nor when
> their account is recovered: look under
> **Links not opened yet** and press **Revoke** on any you do not know.

A recovery link, once used, signs that person out of every device, ends
their keys and removes their passkeys. Kamosu does this because whoever held
the old password may have made those, so it reaches what an agent or a Runner
holds too:

- **Every Runner Key the person made ends**, and when they are an Operator,
  every Runner Key made before Kamosu noted who makes them. A Runner holding
  one is refused. When no Runner Key is left, Kamosu works as one with no
  AI agent: **Add a recipe** no longer offers the AI agent's ways in, and
  photos, text and PDFs cannot be read.
- **Every invite and recovery link the person made that nobody has used
  ends**, since whoever held the old password could come back through one, or
  see what they cook from: invites for a new account, Kitchen invites and
  Cookbook invites.
- **What their phone's Shortcut sent that was still waiting or being read
  is cancelled**, because the Shortcut's key ended with the rest. Kamosu
  cannot ask for it again.

Afterwards:

1. If a Runner's key ended, an Operator makes a new one, as
   [Set up a Runner](/en/run/runner/) says in step 1, puts it in the
   Runner's file in place of the old line, and starts the Runner again.
2. The person makes their keys again, in **Settings › Keys** for an agent and
   **Settings › Save from your phone** for the Shortcut, and gives each to
   what held the old one. Their passkeys are added again in
   **Settings › Signing in**.
3. The person shares again from their phone what the Shortcut was still
   sending. **Settings › Sent to the AI agent** lists what went to the
   AI agent, and says which of it stopped because the phone's key ended. A
   link Kamosu was reading by itself is not in that list.
4. An Operator makes again the recovery links and the invites for a new
   account people were still waiting to open, and sends them. The person makes
   again their Kitchen invites and Cookbook invites.

### When you forgot your own password

If you are the only Operator, nobody can send you a recovery link. Ask
Kamosu itself for one, on the machine that runs it, with your account's name:

```sh
docker exec kamosu /app/kamosu recover "Your name"
```

With Podman, write `podman` for `docker`. With Docker, put `sudo` in front if
your user may not run it, as on the install page. **You should see** one line, a path
starting `/recover/`. Open your Kamosu's address followed by that path, such
as `https://recipes.example.com/recover/…`, and choose a new password.

**If you see** `NotFound: no active Person`, the name is spelt differently
from the account's, or the account is disabled: another Operator enables it
first. Only the newest recovery link works.

Choosing the new password does all that a recovery link does, above: your
devices, keys, passkeys and Runner Keys end, and the Shortcut's waiting sends
are cancelled. Every invite and recovery link you made
that nobody has used ends too. Follow *Afterwards* above for your own account.

## What next

Keep the instance current: [Upgrading](/en/run/upgrading/).
