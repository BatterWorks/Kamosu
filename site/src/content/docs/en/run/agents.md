---
title: Connecting an agent, and what a key can do
description: Give an AI agent an Access Key and connect it to Kamosu's MCP address, with Claude Code, Codex or Hermes, and know what each kind of key reaches.
describes:
  - src/mcp_door.rs
  - ui/src/routes/settings/keys/
  - ui/src/routes/settings/agent/
sidebar:
  order: 8
---

Everything a person can do in Kamosu, an AI agent can do over MCP, the Model
Context Protocol, because both are built from the same list of operations.
An agent signs in with an *Access Key*: a long secret a person makes for it,
which acts as that person. This page makes one and connects an agent with it.

## What you need

- **An account on a Kamosu**, reached at an `https://` address from where the
  agent runs, as [HTTPS and a reverse proxy](/en/run/https/) sets up.
  `https://recipes.example.com` below stands for yours. On the machine that
  runs Kamosu, `http://localhost:5266` works too.
- **An MCP client that speaks revision 2026-07-28**, the only one Kamosu
  speaks. Claude Code and Hermes do. Codex does behind a switch, below.

## 1. Make an Access Key

In Kamosu, open **Settings › Keys**. Under **Make a key**:

1. Give it a **Name** that says which agent holds it, such as `laptop claude`.
2. Tick **Read-only** if the agent only needs to look things up.
3. An Operator chooses what **It acts as**: **You, a cook**, or **You, and an
   Operator too**. Leave it at a cook unless the agent looks after the
   instance.
4. Press **Make the key**, then **Copy**. **Kamosu shows it once.** If you
   lose it, end it and make another.

Keep it out of files the agent shares and out of shell history. Put it in an
environment variable, `KAMOSU_ACCESS_KEY` below, in the environment the agent
starts in. In a shell, paste it into:

```sh
read -rs KAMOSU_ACCESS_KEY && export KAMOSU_ACCESS_KEY
```

An agent starts with what the shell that starts it exports, so run this in
that shell, or in the file your shell reads at start, kept to you alone.

### From a terminal

A key is made from a Session, never from another key, so an agent cannot
make itself more. Sign in first, as
[The first account and inviting people](/en/run/first-account/#1-from-a-terminal)
shows, then:

```sh
curl -s -b ~/kamosu-session.txt -X POST http://localhost:5266/api/op/mint_access_key \
  -H 'Content-Type: application/json' -d '{"name":"laptop claude","read_only":true}'
```

**You should see** an answer holding `"secret":"…"`: the key, in plain text.
Copy it from there, and keep that answer out of logs. Leave out
`"read_only":true` for a key that may change things, and add
`"operator":true` for an Operator key.

## 2. Check the key works

```sh
curl -s -X POST https://recipes.example.com/api/op/get_person \
  -H "Authorization: Bearer $KAMOSU_ACCESS_KEY" \
  -H 'Content-Type: application/json' -d '{}'
```

**You should see** `{"ok":true,"result":{…,"name":"Your name",…}}`.
**If you see** `this Credential does not name anyone`, the key is mistyped,
or was ended.

The MCP address answers the same key. This asks it for its list of tools, as
an agent does when it connects:

```sh
curl -s -X POST https://recipes.example.com/mcp \
  -H "Authorization: Bearer $KAMOSU_ACCESS_KEY" -H 'Content-Type: application/json' \
  -H 'Accept: application/json, text/event-stream' \
  -H 'MCP-Protocol-Version: 2026-07-28' -H 'Mcp-Method: tools/list' \
  -d '{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{"_meta":{"io.modelcontextprotocol/protocolVersion":"2026-07-28","io.modelcontextprotocol/clientCapabilities":{}}}}'
```

**You should see** an answer starting
`{"id":1,"jsonrpc":"2.0","result":{"_meta":{"io.modelcontextprotocol/serverInfo":{"name":"kamosu"`,
then the tools.

## 3. Connect your agent

Kamosu's MCP address is your Kamosu's address followed by `/mcp`, such as
`https://recipes.example.com/mcp`. The key goes in the `Authorization`
header, as `Bearer` and the key.

### Claude Code

Create `.mcp.json` in your project, or add `kamosu` to the `mcpServers` it
already has:

```json
{
  "mcpServers": {
    "kamosu": {
      "type": "http",
      "url": "https://recipes.example.com/mcp",
      "headers": {
        "Authorization": "Bearer ${KAMOSU_ACCESS_KEY}"
      }
    }
  }
}
```

**You should see** `kamosu` connected when you type `/mcp` inside Claude Code.

### Codex

Codex reaches revision 2026-07-28 through an experimental switch, and that
switch can cut Codex off from other MCP servers that do not speak it yet.
Keep it to a profile of its own, in `~/.codex/kamosu.config.toml`:

```toml
[features]
mcp_2026_07_28 = true

[mcp_servers.kamosu]
url = "https://recipes.example.com/mcp"
bearer_token_env_var = "KAMOSU_ACCESS_KEY"
```

Start Codex with `codex -p kamosu` when you want Kamosu. Plain `codex` is
unchanged.

### Hermes

In `~/.hermes/config.yaml`, add `kamosu` under the `mcp_servers` the file
already has, or the whole block if it has none:

```yaml
mcp_servers:
  kamosu:
    url: "https://recipes.example.com/mcp"
    headers:
      Authorization: "Bearer ${KAMOSU_ACCESS_KEY}"
```

Set `KAMOSU_ACCESS_KEY` in your shell or in `~/.hermes/.env`. Hermes needs no
switch.

### Another client

Any MCP client that speaks revision 2026-07-28 over HTTP works, with the
address and the header above. A client that opens with an `initialize`
handshake speaks an older revision, and Kamosu refuses it.

## What a key can do

| Key | Made in | What it reaches |
| --- | --- | --- |
| Access Key | **Settings › Keys** | Acts as you, in your Cookbook and every Kitchen you cook in. It cannot make another key, change your password or invite a new account |
| Read-only Access Key | The same, with **Read-only** ticked | Reads what you can read, and changes nothing |
| Operator key | The same, an Operator choosing **You, and an Operator too** | Everything an Operator does too, such as the House Notes every agent reads, or a Backup. Give one only to an agent that looks after the instance |
| Add-only key | **Settings › Save from your phone** | Adds recipes, for the iPhone Shortcut, and nothing else |
| Runner Key | **Settings › Runner and House Notes** | Lets a Runner ask for work, and reaches no recipe. It still belongs to whoever made it: it ends when their password is recovered, when they stand down as an Operator, and when their account is disabled or deleted. See [Set up a Runner](/en/run/runner/) |

Keys never expire on their own. **Settings › Keys** lists each with when it
was last used, and **End** stops one at once, and cancels what it had asked
Kamosu's AI agent to read that was not finished. A recovery link, once used,
ends every key its account held, its Runner Keys too, and cancels what its
phone's Shortcut was still sending. Make each key again and give it to the
agent, the Runner or the Shortcut that held the old one, as
[Looking after accounts](/en/run/first-account/#looking-after-accounts) says.

> [!CAUTION]
> An agent that reads a web page or someone else's recipe can be given
> instructions by that text. A read-only key limits what that can cost. A
> change made through an Operator key that nobody remembers making may be an
> agent tricked that way: end that key, and read the
> [Security Record](/en/run/security/).

## What next

[Set up a Runner](/en/run/runner/), so an agent reads what Kamosu cannot read
alone.
