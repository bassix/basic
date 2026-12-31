# The admin area

The admin area is where your team works. It is an application of its own under `/admin/`, uses the same design system as the website and is available in all seven languages. This chapter shows what it offers. The [operator handbook](../handbook/README.md) explains every task step by step, and it opens inside the admin area under **Help**.

## Getting in

The first account is created with a command on the server, `app:admin:create`. It prints the password once, or sends an invitation by e-mail. The name of the website, its languages and the details of its owner are entered under **Settings** afterwards.

After that an administrator invites people by e-mail. Everyone sets a password of their own, and nobody can register as staff. **Stay signed in** is a choice for one's own device. The profile lists the devices that are signed in, and each can be signed out there.

## Who may do what

| Profile | May do |
|---|---|
| Administrator | Everything, including accounts, modules, settings and sending a newsletter |
| Editorial | Write and publish pages and posts, manage media, moderate comments, prepare newsletters |
| Contact service | Read, assign and answer contact requests |
| Customer | Use an account on the website. This profile never opens the admin area |

An account can have several profiles. The menu shows only what an account may open, but the decision is made on the server for every single request. [Permissions](../permissions.md) lists each operation with the profiles that may use it.

## What the team works with

- **Dashboard.** Figures about content, messages and the state of the system. Almost every number leads to the list behind it.
- **Search and jump.** Ctrl K finds pages, posts, requests and settings, and starts actions such as inviting a person.
- **Editor.** Pages and posts consist of blocks. A preview shows them in the width of a phone, a tablet and a computer before they are public. Each language can be published by itself.
- **Media library.** Pictures and documents in folders, with a description per language. A picture is protected until someone releases it.
- **Lists.** Search, filters and actions for several entries at once work the same way everywhere.
- **Trash.** What someone removes goes to the trash first. Nothing in it is deleted by itself, and deleting for good asks for confirmation.
- **Modules.** One page shows the modules with their state. The optional ones have a switch. Before anything changes, a dialog says what will appear or disappear.
- **Settings.** Name, languages, owner, colours, legal texts, cookie notice and form protection.
- **Style guide.** All components, page blocks and e-mails in your colours.

## Where you extend it

| You want | Place |
|---|---|
| An area of your own with menu entry, pages and permissions | [Project modules](../extension-points/project-modules.md) |
| A form for a block of your own in the editor | [Block types](../extension-points/block-types.md) |
| Other words on the screen | [Translations](../extension-points/design-tokens-and-translations.md) |
| Your colours and typeface | [Design system](design-system.md) |

The menu, the search and the links to settings are built from the description each module brings. A new module therefore needs no change in the frame of the admin area.
