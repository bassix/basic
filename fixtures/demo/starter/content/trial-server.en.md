---
{"title": "A dry run before you go live", "slug": "a-dry-run-before-you-go-live", "excerpt": "You can practise putting a website online on a server you throw away afterwards. Our own dry run before version 3.9 turned up faults that would otherwise have shown only in real use.", "imageAlt": "A small, plain grey computer stands alone on a white table with a single orange network cable plugged in. Large server racks stand out of focus behind it."}
---
When a website goes live for the first time, the trouble tends to come from somewhere nobody thought to look. So before version 3.9 came out, we went through the whole process where a fault costs nothing: on a server you throw away afterwards.

## A server to throw away

The trial server is a virtual machine, a computer that exists only as a program on a Linux computer and can be put back to a saved state. You put your website online on it just as you would on a rented server, and then deliberately cause the kind of trouble a website runs into sooner or later, from a faulty update to the loss of the whole server. The steps are in the guide `docs/setup/trial-server.md`, which comes with basic.

## What our dry run found

We had a backup and couldn’t restore it. Docker, the software that runs the website on the server, now writes one of its messages in lower case, and basic was looking for a capital letter. That would have hit any server with this Docker version. Version 3.9 accepts both spellings.

When we sent a contact request as a test, the notification went to a made-up address from the data every new website starts with. A real mail provider would have rejected the message, and nobody would have heard about the request. The guides now make entering your own addresses a separate step, to be done before the first visitor arrives.

## How long it takes

With the server set up, getting the website online for the first time took 3 minutes and 40 seconds, and an ordinary update about a minute and a half. When the server was lost, it was just under ten minutes from an empty replacement to the first page of the old website, with the commands prepared in advance.
