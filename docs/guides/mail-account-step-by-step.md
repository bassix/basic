# Set up the mail account, step by step

This guide is for a person who has never configured e-mail for a website. It explains how the application gets one mail account (the address it sends from, for example `info@your-company.example`), how you check that the account works, and how you practise the whole procedure safely on a development installation before you do it for real. Reference details for developers are in [communication-mail-account.md](../communication-mail-account.md) and [docker.md](../docker.md#persona-mailboxes-1668).

Five words you will meet:

- **SMTP** is the way a program *sends* mail. The application talks to the SMTP server of your mail provider to hand over every mail.
- **IMAP** is the way a program *reads and files* mail in a mailbox. The application uses it to put a copy of every sent mail into your **Sent** folder and to read replies and delivery reports from your **INBOX**.
- A **port** is the numbered door of a server. The same server answers SMTP on one port (often 587 or 465) and IMAP on another (often 993).
- **Encryption** (in the application: *Connection security*) protects the password and the mail on the way. **TLS** encrypts from the first byte (SMTP port 465, IMAP port 993). **STARTTLS** starts without encryption and switches it on at once (SMTP port 587). **NONE** means no encryption; it is allowed only on the development mail catcher described in Part C.
- An **app password** is a separate password that some providers (Google, Microsoft, Apple, many web hosts with two-factor sign-in) make you create for programs. Your normal sign-in password is then refused for SMTP and IMAP.

## Part A: what you need before you start

Ask your mail provider (or look at its help page, usually titled "Set up mail in Outlook / Thunderbird / an e-mail program" or "SMTP and IMAP settings") for these five facts:

1. The **mail address** the website sends from, for example `info@your-company.example`. It must be a real mailbox at the provider.
2. Its **password**, or an **app password** if the provider requires one.
3. The **SMTP server**: host name, port and encryption.
4. The **IMAP server**: host name, port and encryption.
5. The name of the **Sent folder** (often `Sent`, sometimes `Sent Items`, `Sent Messages`, `INBOX.Sent` or `Gesendet`). The application lists the folders for you in step 9 of Part B, so you only need to recognise the right one.

Typical values (always check your provider's page; these are examples, not promises):

| Provider type | SMTP host, port, encryption | IMAP host, port, encryption | Login |
| --- | --- | --- |
| Most web hosts | `mail.<your-domain>` or `smtp.<provider>`, 587 STARTTLS (or 465 TLS) | `mail.<your-domain>` or `imap.<provider>`, 993 TLS | the full mail address |
| Large providers (Google Workspace, Microsoft 365) | `smtp.<provider>`, 587 STARTTLS | `imap.<provider>`, 993 TLS | the full mail address and usually an app password, sometimes only after an administrator allows "SMTP AUTH" or "IMAP" |
| Development catcher of this project (a test mail server for practising, explained in Part C) | see the table in Part C | see the table in Part C | the address of a role account |

Who may do this: only an account with the profile **Administration** [de: **Administration**]. Accounts with only **Editorial** or **Contact service** do not see the screen. The screen is **E-mail › Settings** [de: **E-Mail › Einstellungen**] in the menu on the left of the admin area (address `/admin/email/settings`).

## Part B: set up the mail account in the application

Each step names what to click or type and what you should see. When you see something else, the box under the step tells you why. The quoted texts are the ones on the screen.

**Language of the screen.** The admin area opens in the language of your account, German on many installations. The guide quotes the English texts and gives the German text of the same place in square brackets after it, for example **Save** [de: **Speichern**]. You can switch the language at any time: on the sign-in page and in the header of the admin area there is a button labelled **Language** [de: **Sprache**] that shows the two letters of the current language (for example `DE`); click it and choose the language.

Part B serves two situations; step 2 tells you which one you are in:

- **A production installation** (or any installation whose account is still empty): you type your provider's values (steps 3 to 8) and then finish with steps 9 to 11.
- **A development installation set up by the starter** (your own computer or the Dev server): set-up has already filled in and verified the account with the Admin mailbox of the catcher (Part C). You check what is there and finish with steps 9 to 11; steps 3 to 8 explain what you see. ("The starter" is this project's own set-up, `make setup` or the Dev server's first deploy.)

1. **Sign in** [de: **Anmelden**] to the admin area (`/admin/`) with an account that has the profile **Administration**. You see the dashboard with the menu on the left. On a development installation the Admin account and the Admin mailbox of the mail catcher (Part C) share one e-mail address but have two different passwords: the **sign-in password** of the account, which you type here, and the separate **mailbox password**, which you may later type into the mail account form (steps 4 and 7). Use each password only where it belongs. Part C says where to read the address and the mailbox password. On a production installation the mailbox login is simply the one your mail provider gave you.
2. In the menu, click **E-mail** [de: **E-Mail**], then **Settings** [de: **Einstellungen**]. You see the page **E-mail settings** [de: **E-Mail-Einstellungen**]. Its first part is *Sender account* [de: *Absenderkonto*] with *Account identity* [de: *Kontokennung*], *Outgoing mail (SMTP)* [de: *Ausgehende Mail (SMTP)*], *SMTP verification* [de: *SMTP-Prüfung*], *Send a test message* [de: *Testnachricht senden*], *Sending and reply policy* [de: *Versand- und Antwortrichtlinie*] and the signatures. *Incoming mail* [de: *Eingehende Mail*] follows with *Incoming mail (IMAP)* [de: *Eingehende Mail (IMAP)*], *Verify IMAP and folders* [de: *IMAP und Ordner prüfen*] and *Sent copy* [de: *Gesendet-Kopie*]. *Sending limit* [de: *Versandgrenze*] is at the end. A blue box *Mail routing for this environment* [de: *E-Mail-Versand in dieser Umgebung*] says how mail leaves this installation: on a development installation *Mail is sent to the test inbox and is not delivered to recipients.* [de: *E-Mails gehen an das Testpostfach und werden nicht an Empfänger zugestellt.*] What else you see depends on the situation:
   - **Production, not yet set up**: the host, username and password fields are empty (the ports show the usual defaults), and the box at the top says *This account is not selected for outgoing mail. Verify and activate it after saving the settings.* [de: *Dieses Konto ist nicht für ausgehende E-Mails ausgewählt. Prüfen und aktivieren Sie es nach dem Speichern.*] Continue with step 3.
   - **Development, set up by the starter**: *Account label* [de: *Kontobezeichnung*] is `Development mail sink`; *Outgoing mail (SMTP)* shows host `mailer`, port `1025`, security `NONE` and the Admin address as **Username** [de: **Benutzername**], *Incoming mail (IMAP)* the same with port `1143`; under each section *Connection verified · Password stored* [de: *Verbindung geprüft · Passwort gespeichert*]. The green box at the top says *This account is verified and selected for outgoing mail.* [de: *Dieses Konto ist geprüft und für ausgehende E-Mails ausgewählt.*] Under *Verify IMAP and folders* you see *IMAP authentication and folder list verified.* [de: *IMAP-Anmeldung und Ordnerliste geprüft.*] and the note of step 8. Nothing needs to be typed: read steps 3 to 8 to understand the fields, then continue with step 9.
3. Under **Account identity** [de: **Kontokennung**], type a name for yourself into **Account label** [de: **Kontobezeichnung**] (for example "Main mailbox") and, if you like, the name recipients should see into **Sender name** [de: **Absendername**].
4. Under **Outgoing mail (SMTP)** [de: **Ausgehende Mail (SMTP)**], fill in:
   - **Server host** [de: **Server-Host**]: the SMTP host from Part A, without `smtp://` and without a port.
   - **Port** [de: **Port**]: the SMTP port, for example `587`.
   - **Connection security** [de: **Verbindungssicherheit**]: `STARTTLS` for port 587, `TLS` for port 465 (`NONE` only on the development catcher).
   - **Username** [de: **Benutzername**]: usually the full mail address.
   - **New password** [de: **Neues Passwort**]: the password or app password. After saving, the new password field clears. **Stored password** [de: **Gespeichertes Passwort**] shows the current value in plain text with a copy button. Keep this page out of screenshots and screen sharing. Leave the field empty later to keep the stored password.
5. Click **Save** [de: **Speichern**] at the end of the *Outgoing mail (SMTP)* section, then **Save** at the end of *Account identity*. Each section of the page has its own **Save** and keeps the unsaved changes of the other sections. Check that every section you changed says **No changes** [de: **Keine Änderungen**]: the verification in step 6 starts only when nothing is left unsaved. A blue box may say that the connection settings changed and must be verified again; that is expected.
6. Scroll to **SMTP verification** [de: **SMTP-Prüfung**] and click **Verify and activate SMTP** [de: **SMTP prüfen und aktivieren**]. After a few seconds a green box says **SMTP verification succeeded and this account is now selected.** [de: **Die SMTP-Prüfung war erfolgreich. Dieses Konto ist jetzt ausgewählt.**], followed by five lines: *Connect · passed* [de: *Verbindung · erfolgreich*], *SMTP greeting · passed* [de: *SMTP-Begrüßung · erfolgreich*], *TLS security · passed* [de: *TLS-Sicherheit · erfolgreich*] (*TLS security · skipped* [de: *TLS-Sicherheit · übersprungen*] with security `NONE`, as on the development catcher), *Authentication · passed* [de: *Anmeldung · erfolgreich*], *Session reset · passed* [de: *Sitzung zurücksetzen · erfolgreich*]. The box at the top of the page says **This account is verified and selected for outgoing mail.** [de: **Dieses Konto ist geprüft und für ausgehende E-Mails ausgewählt.**] No mail was sent; the check only signs in and leaves.

   | You see | Cause in plain words | What to do |
   | --- | --- | --- |
   | *The SMTP server rejected authentication.* [de: *Der SMTP-Server hat die Anmeldung abgelehnt.*] and *Authentication · failed* [de: *Anmeldung · fehlgeschlagen*] | Wrong username or password, or the provider wants an app password, or the provider has blocked program sign-ins | Type the password again in **New password** [de: **Neues Passwort**], save, verify again; create an app password; ask the provider to allow SMTP sign-in |
   | *Could not connect to the SMTP server.* [de: *Verbindung zum SMTP-Server fehlgeschlagen.*] | Wrong host or port, or a firewall blocks the port | Compare host and port with the provider's page |
   | *The secure SMTP connection could not be established.* [de: *Die sichere SMTP-Verbindung konnte nicht hergestellt werden.*] | Encryption does not fit the port (TLS on 587, STARTTLS on 465) or the server certificate is not valid for that host name | Use STARTTLS with 587 and TLS with 465; use the host name exactly as the provider writes it |
   | *SMTP verification could not be completed.* [de: *Die SMTP-Prüfung konnte nicht abgeschlossen werden.*] | On a development or test installation: the values are not the ones this installation allows (Part C); in production: a short outage | Development: use the values of the table in Part C exactly; production: try again in a minute |
   | *Complete the SMTP host, port, and security settings before verification.* [de: *Ergänzen Sie SMTP-Host, Port und Sicherheitseinstellungen vor der Prüfung.*] | A field is empty | Fill it in and save |

7. Under **Incoming mail (IMAP)** [de: **Eingehende Mail (IMAP)**], fill in **Server host** [de: **Server-Host**], **Port** [de: **Port**] (for example `993`), **Connection security** [de: **Verbindungssicherheit**] (`TLS` for 993), **Username** [de: **Benutzername**] and **New password** [de: **Neues Passwort**] the same way. Choose `TLS` and port `993`; `STARTTLS` is not supported for reading mail through IMAP. Click **Save** [de: **Speichern**] at the end of this section; it then says **No changes** [de: **Keine Änderungen**].
8. Scroll to **Verify IMAP and folders** [de: **IMAP und Ordner prüfen**] and click **Verify IMAP** [de: **IMAP prüfen**] (it can only be clicked when every change is saved). You see **IMAP authentication and folder list verified.** [de: **IMAP-Anmeldung und Ordnerliste geprüft.**] and below it *APPEND permission has not been tested. A saved copy is only proven when filing succeeds.* [de: *Die APPEND-Berechtigung wurde nicht geprüft. Eine gespeicherte Kopie ist erst bei erfolgreicher Ablage belegt.*] The check signs in and reads the list of folders; it does not change anything in the mailbox, so whether the application may put mail into the Sent folder ("APPEND") is only proven by the first copy that is really filed, *Copy saved* [de: *Kopie abgelegt*] in step 11.

   | You see | Cause | What to do |
   | --- | --- | --- |
   | *IMAP verification failed. Check the account and try again.* [de: *Die IMAP-Prüfung ist fehlgeschlagen. Konto prüfen und erneut versuchen.*] | Wrong IMAP password, host, port or encryption, or IMAP is switched off at the provider | Check the values, type the password again, save, verify again; switch IMAP on in the provider's settings |

9. Under **Sent copy** [de: **Gesendet-Kopie**], in the section **Incoming mail** [de: **Eingehende Mail**], you decide whether the application files a copy of every sent mail. The field **IMAP Sent folder** [de: **IMAP-Gesendet-Ordner**] that belongs to it is a list of folders only right after **Verify IMAP** [de: **IMAP prüfen**] was clicked on this visit of the page; otherwise (after a reload, or when you come back later) it is a greyed-out field that shows the stored folder or *Choose a verified folder* [de: *Geprüften Ordner wählen*]. **Verify IMAP** cannot be clicked while a change is unsaved. The order that always works:
   1. Make sure every section says **No changes** [de: **Keine Änderungen**] (click its **Save** [de: **Speichern**] if not).
   2. Click **Verify IMAP** (step 8).
   3. Open **Sent copy** and choose **File through IMAP** [de: **Über IMAP ablegen**]. The field **IMAP Sent folder** appears as a list of the folders the check found, with the stored or detected Sent folder chosen. Check it or choose the Sent folder (for example `Sent`), then click **Save**. If **File through IMAP** and the Sent folder are already selected after **Verify IMAP** and **Save** is greyed out, the choice is already stored: there is nothing to save, go on with step 10.

   After a reload the field is greyed out again and shows the stored folder; that is expected. To change the folder later, repeat 1 to 3. On a development installation set up by the starter the folder `Sent` is already stored, so after **Verify IMAP** both choices may already be selected and **Save** greyed out; then there is nothing to save. Choose **No automatic copy** [de: **Keine automatische Kopie**] if you do not want copies, or **Provider copy expected** [de: **Kopie beim Anbieter erwartet**] if your provider files sent mail by itself (then nothing is filed twice).

   If the folder you expect is missing, the provider names it differently; pick the one its help page names as the Sent folder. After every change of the IMAP connection (host, port, user, password), run **Verify IMAP** again and check the folder.

10. Scroll to **Send a test message** [de: **Testnachricht senden**]. Under **Recipient email** [de: **Empfänger-E-Mail**], choose one of the addresses offered. These are the internal addresses from **Website owner** [de: **Website-Inhaber**] in **Settings › Website** [de: **Einstellungen › Website**] (contact, system and moderation recipients); add one there first if the list is empty. Click **Send test message** [de: **Testnachricht senden**]. After a few seconds you see **SMTP accepted the test message.** [de: **Der SMTP-Server hat die Testnachricht angenommen.**] and *The SMTP server accepted the message. This does not confirm inbox delivery.* [de: *Der SMTP-Server hat die Nachricht angenommen. Das bestätigt nicht die Zustellung im Posteingang.*]

    | You see | Cause | What to do |
    | --- | --- | --- |
    | *Test mail is available after SMTP has been verified and activated.* [de: *Testmails sind verfügbar, sobald SMTP geprüft und aktiviert ist.*] | Step 6 did not succeed or a later change undid it | Repeat steps 5 and 6 |
    | *No internal test recipients are configured...* [de: *Es sind keine internen Testempfänger eingerichtet...*] | No internal recipient under Website owner | Add one under **Website owner** in **Settings › Website**, then come back |
    | *The message is still processing...* [de: *Die Nachricht wird noch verarbeitet...*] | The background worker is slow or stopped | Click **Refresh status** [de: **Status aktualisieren**]; if it stays, ask the person who runs the server to check the worker |
    | *Test message sending failed.* [de: *Senden der Testnachricht fehlgeschlagen.*] | The provider refused the mail (for example sender address not allowed) | Check that the sender address belongs to this mailbox |

11. Check the result in two places:
    - In the admin area, click **E-mail** [de: **E-Mail**], then **Outbox** [de: **Postausgang**], then the newest line of the type **Account test** [de: **Kontotest**]. On a development installation an orange box says *Test mode: this mail was not delivered* [de: *Testmodus: Diese E-Mail wurde nicht zugestellt*]; that is expected, the mail went to the catcher. Under **Delivery** [de: **Zustellung**] the steps are listed in the order they happened, each marked *Sending* [de: *Versand*] or *Copy in the Sent folder* [de: *Kopie im Gesendet-Ordner*]: *Put in the queue* [de: *In die Warteschlange gestellt*], *Sending started* [de: *Versand begonnen*] (it can appear more than once), *Taken by the mail server* [de: *Vom Mailserver angenommen*], and with **File through IMAP** [de: **Über IMAP ablegen**] from step 9 *Copy waits* [de: *Kopie wartet*] (also possibly more than once) and finally *Copy saved* [de: *Kopie abgelegt*]: the copy is in the Sent folder, which also proves the APPEND permission of step 8. *Copy not saved* [de: *Kopie nicht abgelegt*] means the copy failed; the page names the next step.
    - In the recipient's mailbox (or, on a development installation, in the catcher, Part C) the test message has arrived, and the account's **Sent** folder holds its copy.

## Part C: practise on a development installation

A development installation (your own computer or the Dev server) never delivers mail to the outside. A **mail catcher** (smtp4dev) takes every mail instead. When the persona mailboxes are switched on, the catcher behaves like a small mail provider with three mailboxes, one for each role account: **Admin**, **Editorial** and **Contact**. Each has its own address as login, its own password, an INBOX and a Sent folder. This lets you go through Part B exactly as with a real provider.

Differences to a real provider, on purpose: the servers are only reachable from the same computer (or through an SSH tunnel to the Dev server); there is no encryption (`NONE`) and no certificate; the addresses end in `example.invalid` and exist nowhere else; mail to any address that is not one of the three lands in the **Admin** mailbox (a "catch-all", so nothing is lost); and the catcher keeps mail only in memory, so a restart empties the mailboxes.

**How an installation gets the mailboxes.** A new local installation (`make setup`) and every new Dev installation start with them switched on (`MAIL_PERSONAS=1` in the `.env` file). An installation that existed before keeps its single anonymous catcher until somebody runs one command (an "opt-in"). On your own computer, in the project folder:

1. If `make up` complains about missing keys, run `bin/env-check.sh --sync` once.
2. Run `bin/mail-accounts.sh --operation provision --opt-in --environment local-docker --env-file "$PWD/.env" --accounts-file "$PWD/.accounts.json" --runtime docker:basic_php` (replace `basic` by the `APP_NAME` of your `.env` if it differs).
3. It worked when the output ends with `Persona mailboxes ready for local-docker: admin, editorial and contact passed SMTP AUTH and IMAP LOGIN/LIST and are registered. No credentials printed.`, a line about the operator routes, and a line about the mail account:
   - `Mail account set from the untouched anonymous sink account to the Admin persona login (SMTP verified, IMAP verified); ...` (or, on a new installation, `Mail account unchanged: the Admin persona login ...`): the application's mail account is ready, go on with **What you see after set-up** below;
   - `Mail account kept as it is: ...` (an operator created or changed it, or it is not this installation's starter account): set-up leaves it alone. Type the Admin values from the table below into it (Part B, steps 4 to 8).

   Anything else ends with `Account operation failed: ...` and changes nothing that matters; read the reason and run it again after fixing it.

A new Dev server is set up with the mailboxes and the mail account in five numbered steps: [Set up a Dev environment from scratch](../cd.md#set-up-a-dev-environment-from-scratch). On an existing Dev server the Product Owner runs the same command as above from the computer that holds the account registry, with `--environment dev --runtime docker:basic-dev_php --ssh <host> --stack-dir /home/<user>/services/basic-dev` instead of `--env-file`; the first run asks for a redeploy, the second run finishes (details in [docker.md](../docker.md#persona-mailboxes-1668)).

**What you see after set-up.** Open **E-mail › Settings** [de: **E-Mail › Einstellungen**]: the development case of Part B, step 2. The account is already filled in with the Admin mailbox of the table below, both connections show *Connection verified · Password stored* [de: *Verbindung geprüft · Passwort gespeichert*], and the green box says *This account is verified and selected for outgoing mail.* [de: *Dieses Konto ist geprüft und für ausgehende E-Mails ausgewählt.*] You do not need to type anything. To practise Part B, do steps 9 to 11: choose **File through IMAP** [de: **Über IMAP ablegen**] (the folder `Sent` is already stored; if **Save** [de: **Speichern**] is greyed out there is nothing to save), send a test message and find it in the catcher's `Default` / `INBOX` and its copy in `Default` / `Sent`. If you want to practise typing the values too, change the **Account label** [de: **Kontobezeichnung**], type the values of the table again and verify (steps 3 to 8); from then on the account is yours and set-up never changes it again.

**What to type in Part B** (step 4 and step 7, when you type the values yourself). The password is the mailbox password of the Admin persona; it is never written in a document. You find it in the QA account list (the ignored file `.accounts.json` in the project folder, entry *IMAP mailbox: admin*) or, on your own computer, in `.env` as `MAIL_PERSONA_ADMIN_PASSWORD`. This is the mailbox password, not the password you sign in to the admin area with (step 1); the address is the same for both.

| Installation | SMTP host / port / security | IMAP host / port / security |
| --- | --- | --- |
| Local Docker (`make dev`) | `mailer` / `1025` / `NONE` | `mailer` / `1143` / `NONE` |
| Native (`make dev-native`) | `127.0.0.1` / `10251` / `NONE` | `127.0.0.1` / `10254` / `NONE` |
| Dev server (`basic-dev`) | `mailer` / `1025` / `NONE` | `mailer` / `1143` / `NONE` |

**Username.** It is the e-mail address of the Admin role account, the same address you sign in to the admin area with. Read it in the `.env` of the installation as `MAIL_PERSONA_ADMIN` (on the native stack in `var/dev-native.personas`), or in the QA account list `.accounts.json` as the address of the entry `qa-admin-<environment>`. A fresh installation gets `qa-admin-<environment>@example.invalid` (`<environment>` is `local-docker`, `local-native` or `dev`); where an Admin account with another address already existed, set-up and provisioning keep that address. Always use the value you read, not the pattern.

`mailer` is the name of the catcher inside the installation; from your own browser or mail program you reach the same catcher on other ports (next paragraph). Only the Admin login belongs into the application: the installation has exactly one mail account. Editorial and Contact are separate mailboxes you can open in the catcher or in a mail program to see what they received.

**Look into the mailboxes.** Open the catcher's web page: `http://localhost:10225` (local Docker), `http://localhost:10250` (native), or on the Dev server after `ssh -L 10225:127.0.0.1:10225 <host>` also `http://localhost:10225`. At the top left of the message list are two selectors: the **mailbox** (`Default` is the Admin mailbox, then `Editorial`, `Contact`) and the **folder** (`INBOX`, `Sent`). After Part B, `Default` / `INBOX` holds the test message (its recipient is an internal address, which goes to the Admin catch-all) and `Default` / `Sent` holds its copy. A mail program can log in too: IMAP `127.0.0.1`, port `10227` (local Docker; through the tunnel on the Dev server), security none, with the persona's address and password.

**Undo.** Set `MAIL_PERSONAS=0` in `.env` (or put back the file `.env.bak-<time>` that the opt-in saved) and run `make up`; on the Dev server the Product Owner changes the host `.env` and redeploys. The catcher is anonymous again. If nobody changed the application's mail account, the next `make seed` (on the Dev server: the redeploy) sets it back to the anonymous catcher. An account you saved keeps the Admin login; empty **Username** [de: **Benutzername**], click **Clear stored password** [de: **Gespeichertes Passwort löschen**] and save if it should send anonymously again.

## Part D: what is different in production

- **A real provider instead of the catcher.** Production sends to the real recipients. Use the provider's values from Part A. The blue box *Mail routing for this environment* on the page **E-mail › Settings** says *Runtime: production.* and *Default mail delivery uses the selected mailbox account.* instead of *Mail is sent to the test inbox and is not delivered to recipients.*
- **Encryption is required.** Choose `STARTTLS` (port 587) or `TLS` (port 465) for SMTP and `TLS` (port 993) for IMAP; `NONE` is for the catcher only. Before the account is activated, production sends through the server's own setting `MAILER_DSN` in `.env`; it must carry encryption as well, for example `smtp://<user>:<password>@<smtp-host>:587?require_tls=1` (STARTTLS required) or `smtps://<user>:<password>@<smtp-host>:465`. Write special characters of the password URL-encoded (`@` as `%40`). Never write the password into a ticket or chat.
- **The sender domain needs three DNS records**, which tell other mail servers that your provider may send for your domain. Your provider or the company that hosts your domain explains the exact values; follow its instructions.
  - **SPF** lists the servers allowed to send mail for the domain.
  - **DKIM** publishes a key; your provider signs every mail with it, so recipients can see the mail was not changed.
  - **DMARC** tells recipients what to do with mail that fails SPF or DKIM and where to send reports.
  The page **E-mail › Delivery** [de: **E-Mail › Zustellung**] shows whether the three records (and MX, the domain's incoming mail servers) are present for the sender address. Present does not prove that signing works; send a test to an outside mailbox and look at its headers.
- **Bounces and delivery reports.** When a mail cannot be delivered, the provider sends a report to the INBOX of the account. Once a minute the application reads those reports through IMAP (it only reads, never deletes) and shows them on the mail in the **Outbox**. A second permanent failure of the same address within 7 days blocks the address; you can lift the block on the **Delivery** page. Many failures of newsletter mail pause the newsletter alone.
- **Limits.** Providers limit how many mails an account may send per hour or day; ask yours. The application has its own ceiling under **E-mail › Settings › Sending limit › Sent mails per hour** [de: **E-Mail › Einstellungen › Versandgrenze › Gesendete Mails pro Stunde**] (default 25); keep it below the provider's limit.

Before you send the first real newsletter:

1. SMTP and IMAP verified (Part B steps 6 and 8), Sent copy chosen (step 9).
2. A test message to an outside mailbox you can read arrived, not in spam, and its headers show SPF, DKIM and DMARC as *pass*.
3. **E-mail › Delivery** shows SPF, DKIM, DMARC and MX as found.
4. **Sent mails per hour** is below the provider's limit.
5. The sender name and the operator details (footer) under **Website owner** in **Settings › Website** are correct.

## Part E: when something does not work

| Symptom (exact text) | Likely cause | What to do |
| --- | --- | --- |
| *The SMTP server rejected authentication.* | Wrong username or password; app password required; program sign-in blocked | Re-enter the password, use an app password, ask the provider to allow SMTP AUTH |
| *Could not connect to the SMTP server.* | Wrong host or port; port blocked | Compare with the provider's page; try 587 instead of 465 or the other way round |
| *The secure SMTP connection could not be established.* | Encryption does not match the port; certificate for another host name | STARTTLS with 587, TLS with 465; use the exact host name |
| *SMTP verification could not be completed.* | Development or test installation: values not admitted there; production: temporary problem | Use the Part C table; try again later |
| *The saved SMTP credentials are unavailable. Re-enter the username and password, then save.* | The stored password cannot be read any more (the server key changed) | Type username and password again and save |
| *The account changed. Reload the latest settings before verification.* | Somebody saved the account in another window | Reload the page, check the values, verify again |
| *IMAP verification failed. Check the account and try again.* | Wrong IMAP values or password, IMAP switched off at the provider | Check the values; switch IMAP on at the provider |
| The Sent folder is missing in **IMAP Sent folder** | The provider calls it differently | Choose the folder its help page names; verify IMAP again after any IMAP change |
| *Test mail is available after SMTP has been verified and activated.* | SMTP not verified (again) | Steps 5 and 6 |
| Outbox shows *Copy not saved* | The copy could not be filed in Sent | E-mail › Settings: verify IMAP and check the folder, then click **Save the copy again** in the Outbox detail |
| Development only: `Account operation failed: persona provisioning or protocol checks failed` | The catcher is stopped or still runs with older settings | `make up`, then run the command again |
| Development only: `Account operation failed: the role accounts are not ready.` | The application refuses a role account; the lines below it name the role and the reason | Do what the line for the role says, then run the command again |
