---
title: HTTPS and a reverse proxy
description: Put Kamosu behind a reverse proxy that serves HTTPS, so people stay signed in on their phones and can cook offline.
describes:
  - src/admission.rs
  - src/browser_policy.rs
  - ui/src/routes/settings/address/
sidebar:
  order: 2
---

Kamosu serves plain HTTP and never handles a certificate. A **reverse
proxy** in front of it does: a program such as Caddy, nginx or Traefik that
answers browsers over HTTPS and passes each request on to Kamosu. This page
puts Caddy in front of Kamosu, says what any other proxy must do, and tells
Kamosu the address it is reached at.

## Why HTTPS is needed

- **Signing in.** Kamosu's sign-in cookie is only ever sent over HTTPS. Over
  plain `http://` from another device, you land back on the sign-in page
  after every sign-in.
- **Offline cooking.** A phone keeps recipes for cooking with no signal
  through a service worker, and browsers run one only over HTTPS.
- **Passkeys** work only at an `https://` address.

`http://localhost:5266`, on the machine that runs Kamosu, works without it,
because browsers treat `localhost` as secure.

## What you need

- **Kamosu running** and answering on port 5266, as
  [Install with Docker or Podman](/en/run/install/) leaves it.
- **A name for it**, such as `recipes.example.com`, from a domain you own,
  pointing at the machine that will run the proxy. Point it with an `A` record
  at your DNS provider, or with your router's or DNS server's own names on a
  network nobody reaches from outside.
- **Ports 80 and 443 free** on that machine. The proxy listens on them.
- To reach Kamosu from outside your home, those two ports forwarded to the
  machine by your router. Kamosu needs nothing else open.

## 1. Install Caddy

Caddy gets and renews its certificate by itself. On Debian and Ubuntu:

```sh
sudo apt-get install -y caddy
```

For other systems, follow [Caddy's install page](https://caddyserver.com/docs/install).

```sh
caddy version
```

**You should see** a version line, such as `2.6.2`. Installing it starts
Caddy at once, answering on port 80 with a page of its own until step 2
gives it Kamosu.

## 2. Tell Caddy about Kamosu

Write Caddy's settings file, `/etc/caddy/Caddyfile`, with your own name in
place of `recipes.example.com`:

```sh
sudo tee /etc/caddy/Caddyfile <<'EOF'
recipes.example.com {
	reverse_proxy localhost:5266
}
EOF
sudo systemctl reload caddy
```

**You should see** the file printed back, and nothing from `systemctl`.

That is the whole of it when the name is reachable from the internet: Caddy
asks Let's Encrypt for a certificate the first time someone opens the address,
and renews it.

### On a network nobody reaches from outside

Let's Encrypt cannot check a name it cannot reach. Two ways round it:

- **Your DNS provider's API.** Caddy can prove the name is yours through it,
  with a plugin for that provider. [Caddy's DNS challenge
  page](https://caddyserver.com/docs/automatic-https#dns-challenge) says how.
  Every device then trusts the certificate as it is.
- **Caddy's own certificates.** Caddy signs its own certificate, and each
  device, this machine's browser included, must be told to trust Caddy's root
  certificate once. Phones make this
  a few screens of settings. Use it to try things out. The file is then:

  ```sh
  sudo tee /etc/caddy/Caddyfile <<'EOF'
  recipes.example.com {
  	reverse_proxy localhost:5266
  	tls internal
  }
  EOF
  sudo systemctl reload caddy
  ```

  The root certificate is readable by Caddy alone. Copy it where you can read
  it, to hand to `curl` below or to a device:

  ```sh
  sudo cp /var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt ~/caddy-root.crt
  sudo chown "$USER" ~/caddy-root.crt
  ```

## 3. Check it answers over HTTPS

From any machine that can reach the name:

```sh
curl -s -X POST https://recipes.example.com/api/op/instance_status \
  -H 'Content-Type: application/json' -d '{}'
```

With `tls internal`, add `--cacert ~/caddy-root.crt`, the copy from step 2,
on each machine you check from.

**You should see** the same answer as on the install page, now holding
`"setup_complete":true`.

**If you see something else:**

| What you see | What it means | What to do |
| --- | --- | --- |
| `Could not resolve host` | The name does not point anywhere yet | Check the `A` record, or your network's own names, with `getent hosts recipes.example.com` |
| `Connection refused` | Caddy is not running, or the router does not forward 443 | `systemctl status caddy`, and check the router |
| `SSL certificate problem` | Caddy has no certificate the machine trusts | `journalctl -u caddy` says why Caddy could not get one. With `tls internal`, pass `--cacert` |
| `502 Bad Gateway` | Caddy cannot reach Kamosu | Check Kamosu answers on `http://localhost:5266` as on the install page |

## 4. Tell Kamosu its address

Kamosu builds every link it gives out, an invite, a Share Link, a recovery
link, on its *public address*, and passkeys work only there. Only an Operator
sets it, and until one has, nobody else can make a Share Link. Set it once.

Open Kamosu at its new `https://` address, sign in, and go to
**Settings › Public address**. Type the address, such as
`https://recipes.example.com`, and press **Change the address**.

From a terminal, the same is one request with a Session, as
[The first account and inviting people](/en/run/first-account/) shows how to
open:

```sh
curl -s -b ~/kamosu-session.txt -X POST http://localhost:5266/api/op/set_public_address \
  -H 'Content-Type: application/json' -d '{"public_address":"https://recipes.example.com"}'
```

**You should see** `{"ok":true,"result":{"public_address":"https://recipes.example.com"}}`.
Asking `instance_status` now answers `"passkey_origin":"https://recipes.example.com"`:
passkeys work there.

> [!CAUTION]
> Changing the public address later stops every passkey made at the old one.
> Their owners sign in with their password and add a new passkey.

## Another proxy than Caddy

Any reverse proxy works when it does three things:

- **Passes the `Host` header as the browser sent it.** Kamosu turns away a
  request that changes something when it comes from a page on another
  address, and the `Host` is how it knows its own. Caddy and Traefik do this
  as they are. nginx needs `proxy_set_header Host $host;`.
- **Speaks HTTP/1.1 to Kamosu**, never HTTP/2 in the clear. Kamosu speaks
  HTTP/1.1 only.
- **Adds nothing Kamosu has to trust.** Kamosu reads no forwarded header,
  such as `X-Forwarded-For`, and trusts nothing a proxy adds. Its Security
  Record names no address for that reason.

For nginx, inside the `server` block that serves your name over HTTPS:

```nginx
location / {
    proxy_pass http://127.0.0.1:5266;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    client_max_body_size 0;
}
```

`client_max_body_size 0` lets through a photograph or a whole export from
another app, which nginx's default of 1 MB refuses. Kamosu holds each upload to
its own limits.

## What next

Invite the people you cook with:
[The first account and inviting people](/en/run/first-account/).
