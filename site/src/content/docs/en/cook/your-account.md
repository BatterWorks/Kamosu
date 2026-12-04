---
title: Your account
description: Change your name or password, sign in with a passkey, see where you are signed in, and sign out.
describes:
  - src/core/passkeys.rs
  - ui/src/routes/settings/account/
  - ui/src/routes/settings/name/
  - ui/src/routes/settings/signing-in/
  - ui/src/routes/settings/security/
  - ui/src/routes/settings/language/
sidebar:
  order: 11
---

Your account is your name, your password, and the devices you are signed in
on. This page goes through each, from **Settings**.

## Open Settings

Tap **Settings** at the top right. Your name is at the top, and the part
called **You** holds your account.

![Settings on a phone: your name, Language, then People you cook with, then You with Signing in, Keys, Calendar, This device and Sign-in history](../pictures/your-account/settings.png)

## Change your name

Tap your name at the top of **Settings**. Type the new one under
**Your name** and tap **Change my name**.

![Your name: the box with the name, On every Version you saved, and the name you sign in with, and Change my name](../pictures/your-account/name.png)

Every version you ever saved shows the new name. Sign in with it from now on.

## Change your password

Under **You**, tap **Signing in**, then **Change your password**. Type your
**Current password**, then the **New password** twice: at least 15
characters. A few words in a row is easiest to remember.

![Change your password: Current password, New password, At least 15 characters, New password again, Sign out my other devices, End my Access Keys too, Change the password and Keep the old one](../pictures/your-account/password.png)

**Sign out my other devices** comes ticked, which signs out every phone and
computer but this one: untick it to stay signed in on them. Tap
**Change the password**. This device stays signed in.

> [!NOTE]
> Forgot your password? Kamosu sends no email. Ask the person who runs your
> Kamosu for a recovery link: it opens **Choose a new password**, and works
> once.

## Sign in with a passkey

A passkey lets you sign in with your face, your fingerprint or your phone's
lock, instead of typing your password. Under **Passkeys**, tap
**Add a passkey**, type your password, and tap **Continue**. Your phone asks
for your face, fingerprint or lock.

Next time, on the sign-in screen, tap **Log in with a passkey**.

Passkeys work only at your Kamosu's usual address, and only when it starts
with `https://`. If you opened Kamosu at another address, **Passkeys** says
which one to open instead. If they cannot work on yours at all, it says so,
and your password works as before.

## See where you are signed in

**Signing in** lists every device signed in as you, under
**Devices signed in**, with when each was last used. *This device* marks the
one in your hand.

**Rename** gives a device a name you will recognise: type it under
**Call it** and tap **Save**. **Sign out** beside a
device signs it out from here: use it for a phone you lost.

**Sign-in history**, under **You** in **Settings**, lists every sign-in of the
last 90 days, and how it was made. Something that wasn't you? Sign that device out
under **Signing in**, and change your password.

![Sign-in history: The last 90 days. Something that wasn't you? End it under Signing in, then each sign-in by day](../pictures/your-account/history.png)

## Sign out

At the foot of **Settings**, tap **Sign out**. Kamosu asks first, because
signing out removes the recipes kept on this phone for when you have no
connection. They come back when you sign in again. Tap **Sign out**.

![Sign out on this device? The recipes kept here for offline use are removed. They come back when you sign in again, then Sign out and Cancel](../pictures/your-account/sign-out.png)

## Next

[Using it offline](/en/cook/using-it-offline/) is the page after this one.
