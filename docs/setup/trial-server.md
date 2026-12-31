# A trial server in a virtual machine, step by step

You want to see how a website built with basic goes live, but you have no server to risk. This guide gives you an empty Linux server on your own computer. You can practise on it, put it back to empty within a minute, and remove it at the end.

- **Sections 1 to 6** give you the empty server.
- **Sections 7 to 9** bring a website onto it and then a new release.
- **Sections 10 and 11** show what happens when something goes wrong, and how you use a backup.
- **Sections 12 and 13** add a second website and practise production, with a copy of the backup on another machine and the way to a new server.
- **Sections 14 to 16** take you back to a saved state, switch the machine off, and remove everything.

The server is a **virtual machine**: a computer that exists only as a program and a large file on your real computer. If you break something inside it, your real computer keeps working.

You need no knowledge of servers. You do need these things:

- a **terminal**, the window in which you type commands and press Enter
- a computer with Linux, on which the trial server runs. You do not have to sit at it: you can work on it from a Mac ([From a second computer](#from-a-second-computer))
- only for the exercise with the encrypted copy in section 13: PHP 8 on the computer with the folder of your website (on a Mac with Homebrew `brew install php`, on Ubuntu `sudo apt-get install php-cli`, both **not tried**)
- from section 7 on, the folder of your website and a Git server on which you may create a repository, a user and a token. The website is best built with basic v3.9.0 or newer, because this guide shows what that version does

In our own run the empty server was ready two minutes after the first command. The programs that section 1 checks for were already on that computer; if you have to install them first, allow more time. You can stop after any section and continue another day.

## What we tried, and what we did not

We ran this guide on 24 December 2026, on one computer with Ubuntu 26.10 and with other names for the machine and the websites. An operator did it with lines prepared beforehand. Nobody has yet followed the printed guide alone from the first line to the last, so take your time and compare what you see.

**Tried:**

- making the empty server, taking snapshots and going back to them
- a test website: the first deployment, new releases, the first account
- stage beside it, and the requests that the server has to refuse
- production on an empty server: the first deployment, updates, going back to the previous release
- faults on purpose: an unhealthy release, a broken connection, a deployment stopped in the middle, a full disk, a power cut, a failed change of the database
- putting a backup back, and moving the website to a new server after the old one was gone (with an earlier form of the encrypted copy)

**Not tried:**

- the website in a visible browser window: the warning about the certificate, and production by its name
- filling in the form of the website owner by hand
- the copy of the backup on a real network share. We used a second disk
- installing the programs of section 1, because they were there
- the lines with `git push` and `git tag` as they stand here. In our run the versions and the tags were sent with other lines. We tried the ones of this guide in throwaway repositories on one computer, without a Git server
- the lines with `ssh` and `scp` with a list of known servers of the trial's own (from section 5 on), and the browser window of its own with Firefox. We signed in without the first, and a program used such a window with Chrome
- the fingerprint of the server on the console and its comparison at the first sign-in (sections 4 and 5)
- the signature of the image (section 2), the reservation of the address (section 4), and the comparison of the certificate in the browser (sections 8, 12 and 13)
- the checks that the names are free (section 2), and the checks before the second disk is formatted (section 13). We added them afterwards
- removing everything (section 16)

Three things belong to a real server and are not part of this guide: a real mail provider, a public address with its certificate, and the approval of a release on the Git server.

What we did not run is marked **Not tried** at its place as well.

## How to read this guide

- **Where to type.** Every block of commands belongs either to *your computer* or to the *trial server*. The sentence above the block says which. In sections 1 to 6 *your computer* is the Linux computer on which the trial server runs. From section 7 on it is the computer with the folder of your website. If you work with two computers, read [From a second computer](#from-a-second-computer) first: it says which of the two is meant.
- **How to copy.** Copy one line, press Enter, look at the result, then take the next line. If a line ends with `\`, the command continues on the next line: copy all its lines together. The same goes for a block in curly brackets `{ … }`.
- **What you see.** Below each block you find what comes back. Our computer answered in German, so for longer messages the English wording is our translation and can differ by a word. File names, numbers and `OK` are as they were. **Otherwise** lists the usual mistakes and what to do about them; most of them did not happen to us.
- **Placeholders.** `<vm-address>` stands for the address of your trial server, which you find out in section 4. Type the address without the angle brackets. Other placeholders are explained where they first appear.
- **Fixed names.** The machine is called `trial-server`, its account `ops`, its first snapshot `clean`, the first website on it `acme-dev`. Keep these names and you can copy the commands as they are. Section 2 checks first that they are free on your computer.
- **What you store.** If you put a password, a token or a key of the trial into a password manager, give the entry a name that begins with `trial-server`. Look first that no entry there begins like this; otherwise take another beginning. In section 16 you delete exactly these entries.
- **What was there before stays.** Everything that the trial leaves on your computers has a name of its own, and you look whether this name is free before you use it. Your own list of known servers, your everyday browser and your other files are not changed, so nothing in them has to be cleaned up.
- **When to go on.** **You see** names what we saw ourselves. **You should see** names what we expect, because nobody has looked at it yet. Go to the next step only when you have it in front of you. If you see something else, look at **Otherwise** first.

## What you have to keep outside the server

A server can be lost with everything on it. Then you need the copy of the backup that is kept on another machine ([section 13](#now-make-the-copy-on-another-machine)) and four more things, listed here in the order in which you would miss them:

1. **The settings file `.env` of the website.** It holds the address, the ports and the passwords. Without it you have to write a new one, and some things are lost, for example the stored password of the mail account.
2. **The private key of the copy.** The copy is encrypted. Without this key nobody can open it, not even you.
3. **The line for the restore.** When the server writes a copy, it also prints the line with which the copy is put back. The name of the copy and its checksum are already in it, so you do not have to type them. The checksum shows that the copy is yours: the restore refuses any other.
4. **The access to the repository.** The new server fetches the website from the Git server and needs a user and a token for it.

Keep them in a password manager or on an encrypted disk, and not beside the copy. You have them safe when you can open all four on a computer that is not the server. For the trial you need them only for the exercise with [the new server](#the-server-is-gone) in section 13. Apart from that you can always start again.

## 1. What your computer needs

This guide needs **Linux with KVM**, the part of Linux that runs virtual machines at nearly full speed. It does not work on a Mac or on a Windows computer. If you have one of those, find a Linux computer that you may use and read [From a second computer](#from-a-second-computer) first.

Go through the seven checks. Type each command on your computer. If a check fails, note it and carry on; [Install what is missing](#install-what-is-missing) comes after the checks.

**Check 1: type and size.** The trial server takes 8 GB of memory while it runs. Its disk starts with about 2 GB and can grow to 60 GB. **Not tried** in this form:

```bash
uname -m
free -h
df -h /var/lib
```

- **You see:** `x86_64`; in the line `Mem:` at least `10Gi` in the last column, `available`; and at least `80G` in the column `Avail`. The two sizes are our estimate.
- **Otherwise:** `aarch64` means another type of processor. The image in section 2 does not fit it, so stop here. If memory is short, close other programs. If disk space is short, make room first.

**Check 2: KVM.**

```bash
ls /dev/kvm
```

- **You see:** `/dev/kvm`.
- **Otherwise:** "No such file or directory" usually means that support for virtual machines is switched off in the settings that your computer offers before Linux starts (BIOS or UEFI). You usually reach them by pressing F2 or Del right after switching on. Look there for "Virtualization", "VT-x", "AMD-V" or "SVM" and switch it on. If this computer is itself a rented or virtual server, it may not be possible at all.

**Check 3: the programs.**

```bash
command -v virsh virt-install qemu-img xorriso curl gpg
virt-install --version
```

(**Not tried** in this form: we asked for the programs one after the other.)

- **You should see:** six lines, one path for each program, for example `/usr/bin/virsh`, and then a version. Ours was `5.1.0`.
- **Otherwise:** a program without a line is missing. Install it.

What they are for: `virsh` controls virtual machines, `virt-install` creates one, `qemu-img` prepares its disk, `xorriso` packs the first settings for it, `curl` downloads files, `gpg` checks who has signed them.

**Check 4: your groups.** Linux lets only members of certain groups manage virtual machines.

```bash
id -nG
```

- **You see:** a list of words that contains `libvirt` and `kvm`.
- **Otherwise:** you are not a member yet. The command is under [Install what is missing](#install-what-is-missing).

**Check 5: libvirt.** libvirt is the background service that runs the machines, and `virsh` only passes your commands on to it. Every command contains `-c qemu:///system`, which means "the virtual machines of this whole computer".

```bash
virsh -c qemu:///system version
```

- **You see:** a few lines with versions, among them one for libvirt and one for QEMU, the program that plays the computer. Ours were `12.6.0` and `11.0.3`.
- **Otherwise:** "Permission denied" points to the groups of check 4. "Failed to connect" with "No such file or directory" means that libvirt is not installed or not running.

**Check 6: a place for disks.** libvirt keeps the disks of its machines in a **storage pool**, a folder that it manages.

```bash
virsh -c qemu:///system pool-list --all
```

- **You see:** a table with a line `images`, state active, autostart yes.
- **Otherwise:** if your table shows a pool with another name, often `default`, use it and type its name wherever this guide says `images` in a command. If the table is empty, create the pool as described below.

**Check 7: the network.** The trial server uses a **NAT** network: it reaches the internet through your computer, but nobody outside can reach the server.

```bash
virsh -c qemu:///system net-list --all
```

- **You see:** a table with a line `default`, state active, autostart yes.
- **Otherwise:** if `default` is there but inactive, start it as described below. If it is not in the table at all, search for "libvirt default network" and the name of your Linux; this guide has no command for it.

### Install what is missing

**Not tried.** On our computer everything was there. Do only the parts whose check failed, then repeat all checks.

**The programs, on Ubuntu.** These package names come from the installation of an Ubuntu 26.10 computer in December 2026, where they were part of a longer list:

```bash
sudo apt-get update
sudo apt-get install qemu-system-x86 qemu-utils libvirt-daemon-system libvirt-clients libvirt-daemon-driver-qemu virtinst dnsmasq-base ovmf curl
```

- **You should see:** many lines, the last ones about setting up the packages, and no line that begins with `E:`.
- **Otherwise:** "Unable to locate package" names a package that has another name in your version. Search for it in the documentation of your system and repeat the line with the right name.

`sudo` runs a command as administrator and asks for your password. While you type it, nothing appears on the screen. `xorriso` is not in this list; if check 3 still does not find it, search for the package that contains it. If check 5 cannot connect although the programs are there, start the service with `sudo systemctl enable --now libvirtd`.

**The programs, on Fedora and other systems.** We have not checked the names of the packages, so we do not give any. Search the documentation of your system for "libvirt" and "virt-install" and come back when the checks pass.

**The groups:**

```bash
sudo usermod -aG libvirt,kvm "$USER"
```

- **You should see:** nothing. Sign out of your computer and in again; the change takes effect only then.
- **Otherwise:** "group 'libvirt' does not exist" means that the programs are not installed yet. Do that first.

**The storage pool**, only if the table of check 6 was empty. After a new installation on Ubuntu that is normal:

```bash
virsh -c qemu:///system pool-define-as images dir --target /var/lib/libvirt/images
virsh -c qemu:///system pool-start images
virsh -c qemu:///system pool-autostart images
```

- **You should see:** one message for each line: the pool is defined, started, and marked for automatic start.
- **Otherwise:** if the first line says that the pool exists already, the table was not empty. Go back to check 6 and use the pool that is there.

If the pool was in the table but inactive, leave out the first line. If the folder already held disks of other machines, they show up in the pool now. They are not part of this trial; leave them alone.

**The network**, only if `default` was inactive:

```bash
virsh -c qemu:///system net-start default
virsh -c qemu:///system net-autostart default
```

- **You should see:** one message for each line: the network is started, and marked for automatic start.
- **Otherwise:** "already active" is fine. If it says that the network is already in use, another program on your computer uses the same addresses. This guide has no command for that; ask somebody who knows the computer.

Do not go on before all seven checks pass.

## 2. Download the system

You do not install Linux yourself. The makers of Ubuntu offer an **image**, a file with a complete, ready-made system. This guide uses Ubuntu 26.04 LTS.

### Check that the names are free

This guide makes a machine, two disks and a folder, and at the end you remove them again by their names. So nothing on your computer may have these names yet. If you use a pool with another name than `images`, type that name. On your computer (**Not tried** in this form):

```bash
virsh -c qemu:///system list --all --name
virsh -c qemu:///system vol-list images
ls -d ~/trial-server
```

- **You should see:** no `trial-server` in the first list, which can be empty; no `trial-server.qcow2` and no `trial-backup.qcow2` in the second; and "No such file or directory" after the third line.
- **Otherwise:** one of the names is taken. **Stop, and do not delete or overwrite anything.** The name alone does not tell you whose it is. Take another name, for example `trial-two`, check it in the same way, and type it wherever this guide has the old one: `trial-two` for the machine, `trial-two.qcow2` and `trial-two-backup.qcow2` for the disks, `~/trial-two` for the folder. Write the new names down: section 16 needs them again. If it is your own trial from an earlier day and you want to go on with it, do not make a new one. Go to [section 14](#14-go-back-to-a-snapshot).

Now make the folder:

```bash
mkdir ~/trial-server
```

- **You should see:** nothing. The folder is new and empty, and everything in it will come from this guide.
- **Otherwise:** "File exists" means that there is a folder or a file with this name. Stop, and take another name as above.

### Get the image

Download the image, the list of its checksums and the signature of this list. A **checksum** is a long number calculated from a file. If a single character of the file changes, the number changes too.

```bash
cd ~/trial-server
curl -fsS --proto '=https' --proto-redir '=https' -L \
  -o ubuntu-26.04-server-cloudimg-amd64.img \
  https://cloud-images.ubuntu.com/releases/resolute/release/ubuntu-26.04-server-cloudimg-amd64.img
curl -fsS --proto '=https' --proto-redir '=https' -L -o SHA256SUMS \
  https://cloud-images.ubuntu.com/releases/resolute/release/SHA256SUMS
curl -fsS --proto '=https' --proto-redir '=https' -L -o SHA256SUMS.gpg \
  https://cloud-images.ubuntu.com/releases/resolute/release/SHA256SUMS.gpg
```

- **You see:** nothing. `curl` stays silent here, even while it works. The image is about 800 MB, so the first download can take several minutes. It is finished when you can type again.
- **Otherwise:** a line that begins with `curl:` is an error. With `404` the address is out of date: open <https://cloud-images.ubuntu.com/releases/> in a browser and look for the folder of version 26.04, then use its address in all three commands. With any other message check your internet connection and repeat the command.

**Is the list really from Ubuntu?** Image and list come from the same address. Whoever could exchange both there would also make the checksum fit. That is why the makers of Ubuntu sign the list. `gpg` checks the signature with their public key. It gets a folder of its own for this, so nothing is left in your own keys. (**Not tried** in the rehearsal. On a Mac we tried the check with an invented key, without the server that has the keys.)

```bash
mkdir -m 700 ~/trial-server/gnupg
gpg --homedir ~/trial-server/gnupg --keyserver hkp://keyserver.ubuntu.com --recv-keys D2EB44626FDDC30B513D5BB71A5D6C4C7DB87C81
gpg --homedir ~/trial-server/gnupg --fingerprint
```

- **You should see:** at the end one single key with the name `UEC Image Automatic Signing Key <cdimage@ubuntu.com>` and the fingerprint `D2EB 4462 6FDD C30B 513D  5BB7 1A5D 6C4C 7DB8 7C81`. Compare all ten groups. Ubuntu names the same fingerprint on [its page about this check](https://documentation.ubuntu.com/public-images/public-images-how-to/verify-image-checksum/).
- **Otherwise:** if the fingerprint differs, **stop**. If the server with the keys cannot be reached, an Ubuntu computer has the key already: type `gpg --homedir ~/trial-server/gnupg --import /usr/share/keyrings/ubuntu-cloudimage-keyring.gpg` and repeat the last line. "command not found" means that `gpg` is missing; on Ubuntu the package is called `gnupg`.

```bash
gpg --homedir ~/trial-server/gnupg --verify SHA256SUMS.gpg SHA256SUMS
```

- **You should see:** `Good signature from "UEC Image Automatic Signing Key <cdimage@ubuntu.com>"`. After it comes a warning that the key is not certified with a trusted signature. That is expected: `gpg` does not know that you have just compared the fingerprint yourself.
- **Otherwise:** `BAD signature` means that this list is not the one that Ubuntu signed. Delete both files with `rm SHA256SUMS SHA256SUMS.gpg`, download both again with the second and the third `curl` command, and repeat this line. Do not go on before it says `Good signature`. If `BAD signature` comes again, **stop** and do not use this image.

Now compare the image with its checksum:

```bash
grep ' \*\?ubuntu-26.04-server-cloudimg-amd64.img$' SHA256SUMS | sha256sum -c -
```

- **You see:** `ubuntu-26.04-server-cloudimg-amd64.img: OK`. The file arrived complete.
- **Otherwise:** with `FAILED` the image does not fit the signed list. Delete it with `rm ubuntu-26.04-server-cloudimg-amd64.img`, download it again with the first `curl` command and repeat this line. With any other message the list is missing or incomplete. Delete it together with its signature, `rm SHA256SUMS SHA256SUMS.gpg`, download both again, and **check the signature once more with `gpg` as above** before you repeat this line. A new list counts only with a `Good signature` of its own. Never go on with an image that is not `OK`.

The folder for `gpg` is not needed any more:

```bash
gpgconf --homedir ~/trial-server/gnupg --kill all
rm -r ~/trial-server/gnupg
```

- **You should see:** nothing.
- **Otherwise:** "No such file or directory" means that the folder is gone already.

## 3. Prepare your access

You will sign in to the trial server with an **SSH key** instead of a password. A key is a pair of files: the private one stays with you, the public one (it ends in `.pub`) goes to every server that should let you in.

The machine gets its first settings from a small file. **cloud-init**, a program inside the image, reads it at the first start, creates your account and stores your public key. On your computer, collect your public keys first. The second line looks difficult, but it only copies every public key it finds into the file `keys.txt` and leaves out duplicates:

```bash
cd ~/trial-server
{ cat ~/.ssh/authorized_keys; cat ~/.ssh/*.pub; } | grep -E '^(ssh-|ecdsa-|sk-)' | awk '!seen[$2]++' > keys.txt
wc -l keys.txt
```

- **You see:** a number and `keys.txt`. The number says how many keys were found. It must be 1 or more. A line that says `authorized_keys: No such file or directory` is harmless: nobody signs in to your computer with a key yet. The same message for `*.pub` means that this computer has no key of its own. That is harmless too, as long as the number is 1 or more.
- **Otherwise:** `0 keys.txt` means that you have no key. Create one with `ssh-keygen -t ed25519` (**Not tried** in our run). Press Enter when it asks for the file. If it asks whether to overwrite one, type `n`: there is a key already, and it must not get lost. Otherwise choose a passphrase that you can remember (nothing appears while you type it), and repeat the block.

If your computer already lets other people in with their keys, these keys are in `keys.txt` as well, and their owners could sign in to the trial server. Open the file in a text editor and delete the lines that you do not want.

You can sign in only from a computer that has the private half of one of these keys. For the keys in your own folder `~/.ssh` that is this computer. A key that came from `authorized_keys` belongs to the computer from which somebody signs in to this one, for example your Mac.

Now write the settings. Copy the whole block at once:

```bash
{
  printf '#cloud-config\nhostname: trial-server\nmanage_etc_hosts: true\nusers:\n  - name: ops\n    gecos: Trial operator\n    groups: [sudo]\n    shell: /bin/bash\n    sudo: "ALL=(ALL) NOPASSWD:ALL"\n    lock_passwd: true\n    ssh_authorized_keys:\n'
  while IFS= read -r k; do printf '      - "%s"\n' "$k"; done < keys.txt
  printf 'ssh_pwauth: false\npackage_update: false\npackage_upgrade: false\n'
} > user-data
chmod 600 user-data keys.txt
wc -l keys.txt user-data
```

- **You see:** three lines with numbers. With one key they are `1 keys.txt`, `15 user-data` and `16 total`. Each further key adds one to both files.
- **Otherwise:** if `user-data` has fewer than 15 lines, part of the block is missing. Copy it again from the first `{`.

The file now says: the machine is called `trial-server`; it has one account, `ops`, that may do everything an administrator may do; and this account opens only with one of your keys, never with a password.

## 4. Create the machine

First its disk. On your computer:

```bash
cd ~/trial-server
qemu-img convert -O qcow2 ubuntu-26.04-server-cloudimg-amd64.img base.qcow2
qemu-img resize -q base.qcow2 60G
virsh -c qemu:///system vol-create-as images trial-server.qcow2 60G --format qcow2
```

- **You see:** nothing after the first three lines, then "Vol trial-server.qcow2 created".
- **Otherwise:** "exists already" means that a disk with this name is there. If this same line answered "created" a moment ago, the disk is yours, and you can go on. If not, **stop here.** The next block would overwrite that disk. Do not delete it. Take another name, as in [section 2](#check-that-the-names-are-free), and repeat the last line with it.

Copy the system onto the new disk and look at it:

```bash
virsh -c qemu:///system vol-upload --pool images trial-server.qcow2 base.qcow2 && rm -f base.qcow2
virsh -c qemu:///system vol-info --pool images trial-server.qcow2
```

- **You see:** nothing after the first line. The second one shows a capacity of 60 GiB, the size the disk may reach, and an allocation of about 2 GiB, the space it takes now.
- **Otherwise:** if the allocation is far below 2 GiB, the copy did not work. Check the free space on your computer and repeat the first line. If it complains that `base.qcow2` is missing, repeat the two `qemu-img` lines before.

Create the machine, start it, and watch its first start. This is one command, so copy all its lines together (**Not tried** in this form: we made the machine without the last line):

```bash
virt-install --connect qemu:///system --name trial-server --osinfo ubuntu26.04 \
  --vcpus 4 --memory 8192 --import \
  --disk vol=images/trial-server.qcow2,bus=virtio,cache=none,discard=unmap \
  --network network=default,model=virtio --graphics none --console pty,target.type=serial \
  --noautoconsole --cloud-init user-data=$HOME/trial-server/user-data \
  && virsh -c qemu:///system console trial-server
```

- **You see:** "Creating domain..." and a note that the domain is still running. *Domain* is libvirt's word for a virtual machine. The note is good news: the machine is on.
- **You should see:** after that the *console*, the screen of the machine. Many lines run past. After about a minute no new ones come, and one of the last contains `login:`. You cannot sign in there, because the account has no password.
- **Otherwise:** "Unknown OS name" means that your `virt-install` is older than this version of Ubuntu. Replace `--osinfo ubuntu26.04` with `--osinfo detect=on,require=off` and repeat the command (**Not tried**). If it says that the name is already in use, there is a machine called `trial-server`. Stop, and take another name as in section 2.

**Take down the fingerprint of the server.** Its *fingerprint* is a short form of the key by which a server proves who it is. At its very first start the machine prints it on the console, and only then. The console comes straight from libvirt on this computer and not through the network, so nobody can exchange the fingerprint on the way. Wait until no new lines come, then look near the end for the line `-----BEGIN SSH HOST KEY FINGERPRINTS-----`, and scroll up if you do not see it (**Not tried**: we did not look at it):

- **You should see:** below it one line for each key of the server. Take the one that ends with `(ED25519)`. It looks like `256 SHA256:… root@trial-server (ED25519)`. The part that begins with `SHA256:` is the fingerprint.
- **Otherwise:** a table further up also has values with `SHA256:`. They belong to your own keys; do not take one of them. If the line with `BEGIN` is not there, the first start was over before the console opened. There is nothing on the machine yet: remove it, with the part [The machine](#the-machine) of section 16 alone, and repeat the guide from section 2.

Copy the fingerprint. Leave the console with `Ctrl` and `]`; if your keyboard has no key of its own for `]`, try `Ctrl` and `5`. Then store it, because you need it again and again until the end:

```bash
nano ~/trial-server/fingerprint.txt
```

- **You should see:** the editor with an empty file. Paste the fingerprint, save with `Ctrl` and `O` and Enter, and leave with `Ctrl` and `X`.
- **Otherwise:** "command not found" means that this computer has no nano. Use any other text editor.

This machine keeps its fingerprint as long as it exists, also after you have gone back to a snapshot and when it has another address.

Now ask for the address of the machine:

```bash
virsh -c qemu:///system domifaddr trial-server
```

- **You see:** a line with `ipv4` and an address such as `192.168.122.57/24`. The part before the slash is your `<vm-address>`. Write it down.
- **Otherwise:** if there is no such line, wait 30 seconds and repeat. If it stays empty, open the console again with `virsh -c qemu:///system console trial-server`, press Enter and read whether it reports an error. Leave it as before. If there are two lines with `ipv4`, the machine has asked twice while it started. Take the address that answers to `ping -c 1 <address>`.

### Reserve the address

Later on the settings of your websites contain this address, so it must not change. Without a reservation it can: in our run the server had another one three times after we had gone back to a snapshot. With it libvirt always gives this address to this machine, and to no other. (**Not tried**: we helped ourselves in another way.)

The network `default` belongs to your whole computer, and other machines may use it. So look first. On your computer:

```bash
virsh -c qemu:///system domiflist trial-server
virsh -c qemu:///system net-dhcp-leases default
virsh -c qemu:///system net-dumpxml default
```

- **You should see:** in the first table one line with `default`. At its end stands the *MAC address*, the number of the network card, for example `52:54:00:12:34:56`. In the second table `<vm-address>` stands only beside this MAC address. In the third output no line that begins with `<host` has this address or this MAC address.
- **Otherwise:** **stop** if the address stands beside another MAC address or in a line with `<host`. Then another machine uses it. Leave that entry as it is, and ask somebody who knows this computer.

Write the reservation into a file. With the same file you remove it again in section 16. In the second line type your own address:

```bash
mac=$(virsh -c qemu:///system domiflist trial-server | awk '$3 == "default" {print $5}')
address=<vm-address>
printf "<host mac='%s' ip='%s'/>\n" "${mac:?}" "${address:?}" > ~/trial-server/reservation.xml
cat ~/trial-server/reservation.xml
```

- **You should see:** one line such as `<host mac='52:54:00:12:34:56' ip='192.168.122.57'/>`, with the MAC address from the table and your address.
- **Otherwise:** if one of them is missing or wrong, repeat the block. Do not go on before the line is right.

Then make the reservation. It adds this one line to the network and changes nothing else:

```bash
virsh -c qemu:///system net-update default add ip-dhcp-host ~/trial-server/reservation.xml --live --config
virsh -c qemu:///system net-dumpxml default | grep '<host '
```

- **You should see:** a message that the network `default` was updated, and then the line from the file. Lines of other machines can stand beside it.
- **Otherwise:** a message about an existing entry means that the address or the machine has a reservation already, and nothing was changed. If you have typed the block twice, it is your own; go on. If not, stop as above.

## 5. Sign in for the first time

`ssh` remembers every server in a file, normally `~/.ssh/known_hosts`. The trial gets a file of its own, `~/.ssh/trial_hosts`. An earlier machine can have had the same address as your trial server; its entry in your own file then neither gets in the way nor gets lost, and at the end you delete only the file of the trial. Look first whether this name is free. If you sit at a second computer, do that there, because you sign in from it:

```bash
ls ~/.ssh/trial_hosts
```

- **You should see:** "No such file or directory".
- **Otherwise:** there is a file with this name. If you have not made it in this trial, leave it as it is and take another name, for example `trial_hosts_2`, in every line that contains it.

Now sign in, with your own `<vm-address>`. If you sit at a second computer, type the line from [From a second computer](#from-a-second-computer) there instead, because your private key is on that computer:

```bash
ssh -o UserKnownHostsFile=~/.ssh/trial_hosts ops@<vm-address>
```

**Every line of this guide that begins with `ssh` or `scp` and ends at the trial server has this `-o UserKnownHostsFile=…`.** Do not leave it out. (**Not tried** with a real sign-in: we signed in without it. On a Mac we tried that `ssh` then writes only into this file, also when the own file has an older entry for the same address.)

This short form works if your key has a standard name such as `id_ed25519`, the one that `ssh-keygen` proposes (**Not tried**). Our key has a name of its own, and the short form answered "Permission denied (publickey)". If yours does the same, say which key to use. `<key>` is the path of the private key, the file without `.pub`:

```bash
ssh -o UserKnownHostsFile=~/.ssh/trial_hosts -i <key> ops@<vm-address>
```

Your computer meets this server for the first time. So `ssh` shows a line with `ED25519 key fingerprint is` and asks whether you want to go on. **Do not type `yes`. Paste the fingerprint from `fingerprint.txt` instead** and press Enter. `ssh` then compares the two itself and goes on only if they are the same. (**Not tried** on the trial server, where we typed `yes`. We tried it on a Mac with an invented server: `ssh` accepted the right fingerprint and refused another one.)

- **You see:** then the line in which you type begins with `ops@trial-server`. **From here on everything you type happens on the trial server**, until you type `exit`.
- **Otherwise:** "Connection refused" or "Session open refused" means that the machine is still starting. Wait 20 seconds and try again. "Permission denied (publickey)" means that the machine does not accept your key. Look in `~/trial-server/keys.txt`. If your key is there, use the second form with `-i`, on the computer that has its private half. If it is not, remove the machine that you have just made, with the part [The machine](#the-machine) of section 16 alone, and repeat the guide from section 2.

**When the fingerprint does not fit.** Two messages mean that perhaps another computer answers at this address:

- "Please type 'yes', 'no' or the fingerprint" comes when the one that you pasted is not the one of this server. Compare the two, sign by sign. If a part was missing when you copied it, paste it again. If they differ, type `no` and **stop**.
- "REMOTE HOST IDENTIFICATION HAS CHANGED" has only one good reason: you have removed the machine and made it again since the last sign-in. Then put the new fingerprint into `fingerprint.txt`, delete the file of the trial with `rm ~/.ssh/trial_hosts`, sign in and compare as above. If you have not made the machine again, **stop** and do not delete the file.

Send nothing to a server that you have not recognised, no settings file, no key and no token. Ask first with `domifaddr` from section 4 which address the trial server has now: the old one can belong to another machine by now ([If the address has changed](#if-the-address-has-changed)).

On the trial server, wait until the first settings are finished:

```bash
cloud-init status --wait
```

- **You see:** `status: done`. After a later start it says `status: disabled`; that is fine too, because the settings are needed only once.
- **Otherwise:** with `status: error` a setting was not applied, most likely because `user-data` is not complete. Remove the machine that you have just made, with the part [The machine](#the-machine) of section 16 alone, and repeat the guide from section 2.

You now have an empty server with Ubuntu 26.04, four processors, 8 GB of memory and a disk of 60 GB. Type `exit` to return to your computer.

## 6. Take a snapshot

A **snapshot** is a saved state of the machine to which you can return at any time. Take the first one now, while the server is empty. Switch the machine off first, so that only the disk is saved. On your computer:

```bash
virsh -c qemu:///system shutdown trial-server
virsh -c qemu:///system domstate trial-server
```

- **You see:** a message that the machine is being shut down, then its state. Repeat the second line until it says "shut off". Ours needed two seconds.
- **Otherwise:** if it still says "running" after a minute, switch it off with `virsh -c qemu:///system destroy trial-server`. The word sounds worse than it is: it works like pulling the plug and deletes nothing.

```bash
virsh -c qemu:///system snapshot-create-as trial-server clean "Empty server after the first start" --atomic
virsh -c qemu:///system snapshot-list trial-server
```

The text in quotation marks is only a description for you; ours was another one.

- **You see:** "Domain snapshot clean created", then a table with the line `clean` and the state `shutoff`.
- **Otherwise:** the state `running` means that the machine was still on. The snapshot works, but it also holds the 8 GB of memory. "Already exists" means that you have taken this snapshot before; nothing has changed.

Switch the machine on again:

```bash
virsh -c qemu:///system start trial-server
```

- **You see:** a message that `trial-server` started. After about half a minute you can sign in again. The address stays the same, because you have reserved it.
- **Otherwise:** "already active" means that it is running. Go on.

## 7. Prepare the server

From here on you follow the same guides as for a real server. They use example names, and so does this guide: the website on the server is called `acme-dev`, the account for deployments `deploy-acme`, the folder of the scripts `example-deploy`. A *deployment* brings a version of the website onto the server.

### Step 1: make a test repository

Practise with a copy of your website, so that nothing you try touches the real project.

1. On your Git server create a new, empty, private repository, for example `trial`.

   - **You should see:** its page, without any files.
   - **Otherwise:** if the name is taken, choose another one. Never use a repository that already exists. If you may not create one, ask the person who runs the Git server.

2. Switch off **Actions**, so that no pipeline starts when you send something there. A *pipeline* is the work that a Git server does automatically. In Gitea open the settings of the repository. In the menu on the left choose the entry for Actions and below it the general page. Clear the box that enables Actions for this repository, and save with the button below it. (We looked this up in Gitea 28.5. In our run a program did it through the interface of Gitea, so by hand it is **not tried**.)

   The names of the entries can differ with the version and the language.

   - **You should see:** the tab **Actions** is gone from the page of the repository.
   - **Otherwise:** if the tab is still there, open it after number 3 below. Its list must be empty; then no pipeline has started.

3. On the computer with the folder of your website, open a terminal in that folder. Send the newest version to the two branches `main` and `develop` of the new repository. `<trial-repository>` is the address of that repository, the one its page shows for cloning:

   First make sure that this is the new, empty repository and not your real project. This line only looks (**Not tried** in the rehearsal, only in a throwaway repository). If Git asks for a name and a password, read what stands below the next block:

   ```bash
   git ls-remote <trial-repository>
   ```

   - **You should see:** nothing.
   - **Otherwise:** if any lines come, the repository is not empty. **Stop:** it is another one, perhaps your real project, and the next line would change it. Compare the address with the page of the new repository. Only if you have sent the version a moment ago yourself are the lines yours.

   Then send the version:

   ```bash
   git fetch origin
   git push <trial-repository> origin/develop:refs/heads/main origin/develop:refs/heads/develop
   ```

   If Git asks for a name and a password, type your user name on the Git server. For the password paste an *access token* that may write to repositories, instead of your own password. You make the token in the settings of your account there. Git may remember it. After you have withdrawn it in section 16 it is worth nothing, and Git asks again. If your project has no branch `develop`, type `origin/main` wherever this guide says `origin/develop`.

   (**Not tried** in this form. In our run the two branches were sent with other lines; these two worked in a throwaway repository.)

   - **You should see:** two lines that end with `main` and `develop`.
   - **Otherwise:** "Permission denied" or "not found" means that the address is wrong or that you may not write there. `[rejected]` means that the repository is not empty. Stop: it may be the wrong one. Compare the address with the page of the new repository, and never add `--force`.

### Step 2: install Docker

**Docker** is the program that runs the parts of basic, each in a closed box of its own, a *container*. The image from section 2 does not contain it. These commands come from [Docker's own guide for Ubuntu](https://docs.docker.com/engine/install/ubuntu/) and took less than a minute.

Sign in to the trial server as in section 5. First tell it where Docker's packages are and how to recognise them:

```bash
sudo apt-get update
sudo apt-get install -y ca-certificates curl
sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc
gpg --show-keys --with-fingerprint /etc/apt/keyrings/docker.asc
```

- **You see:** many lines from `apt-get`, nothing from the three lines after them, and at the end the fingerprint of Docker's key: `9DC8 5822 9FC7 DD38 854A  E2D8 8D81 803C 0EBF CD88`. Compare it with yours.
- **Otherwise:** if the fingerprint differs, stop here, because the packages would not come from Docker. "Unable to locate package" means that the first line was left out: a new server does not know any packages yet.

Then install Docker and test it. The first line is long; copy all of it:

```bash
echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}") stable" | sudo tee /etc/apt/sources.list.d/docker.list > /dev/null
sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
docker --version; docker compose version; systemctl is-active docker; systemctl is-enabled docker
sudo docker run --rm hello-world
```

- **You see:** in the output of `apt-get update` lines with `download.docker.com`; after the installation two versions (ours were Docker 29.10.2 and Compose v5.8.1), `active` and `enabled`; at the end "Hello from Docker!".
- **Otherwise:** an error `404` for `download.docker.com` means that Docker has no packages for this version of Ubuntu yet. Do not use the ones for another version.

If you type `docker ps` without `sudo`, it answers "permission denied". That is intentional: whoever may use Docker controls the whole server, and the guide for step 4 below decides who that is. Write `sudo` in front.

### Step 3: give the server more memory

A server that builds its websites itself needs a lot of memory for a short time. A **swap file** is a part of the disk that Linux uses when the memory is full. Make one before the first deployment. Without it our trial server with 8 GB was down to 215 MiB of free memory while it built a release. With it 784 MiB stayed free at the lowest point, and up to 950 MiB of the file were in use.

Look first whether the server has one already and whether the name is free. On the trial server, one line at a time. The first line makes you the administrator (**Not tried**):

```bash
sudo -i
swapon --show
ls -ld /swapfile
grep -i swap /etc/fstab
```

- **You should see:** nothing after `swapon --show`, "No such file or directory" after the third line, and nothing after the last one.
- **Otherwise:** **stop, and leave out the next block.** If `swapon --show` names a file or a disk, the server has swap already. If only the name `/swapfile` is taken, also by a link, the next block would have to destroy what is there. On an empty trial server there is neither; look whether you are on the right one, and whether you have done this step before. Type `exit` to stop being the administrator.

Then make the file. This is one command, so copy all its lines together. Each part runs only if the one before it has worked (**Not tried** in this form: we typed the same commands one after the other):

```bash
(umask 077; set -o noclobber; : > /swapfile) &&
  fallocate -l 4G /swapfile &&
  mkswap /swapfile &&
  swapon /swapfile &&
  { grep -q '^/swapfile ' /etc/fstab || printf '%s\n' '/swapfile none swap sw 0 0' >> /etc/fstab; }
```

It makes a file that only the administrator can read, gives it 4 GB, prepares it and switches it on. The last line makes sure that it is switched on again after every restart. Look at the result, then stop being the administrator (**Not tried**):

```bash
free -h
exit
```

- **You should see:** in the line `Swap:` the size `4.0Gi`.
- **Otherwise:** if the line shows `0B`, the file is not in use, and the message before it says why. "cannot overwrite existing file" means that the name is taken; leave that file alone. With any other message the file is the one that you have just made: remove it with `rm /swapfile` and repeat the block when the cause is gone.

**Now take a snapshot with the name `docker`.** Section 13 goes back to exactly this state: Docker, the swap file and nothing else. Type `exit` if you are still signed in. On your computer, as in section 6 (**Not tried** in this order: we took ours before the swap file):

```bash
virsh -c qemu:///system shutdown trial-server
virsh -c qemu:///system domstate trial-server
```

- **You see:** after the second line "shut off". Repeat it until it says so.
- **Otherwise:** as in [section 6](#6-take-a-snapshot).

```bash
virsh -c qemu:///system snapshot-create-as trial-server docker "Docker and the swap file" --atomic
virsh -c qemu:///system snapshot-list trial-server
virsh -c qemu:///system start trial-server
```

- **You should see:** a table with the lines `clean` and `docker`, both with the state `shutoff`, and then that `trial-server` started. After about half a minute you can sign in again.
- **Otherwise:** if `docker` is not in the table, repeat the first line while the machine is off.

### Step 4: prepare the server for deployments

Now you follow steps 1 to 9 of the [host set-up](../deploy-host-setup.md). That guide is written for administrators and says less at each step than this one. Keep both pages open. For each of its steps this page says where you type it and what is different. Stop after step 9. Its step 10 needs the pipeline, and [section 8](#8-the-first-deployment) takes its place.

- You are the administrator of the host in that guide, and the repository in it is your test repository. The table [below](#what-the-names-in-these-guides-mean-for-you) says what *the host* and *your machine* mean here.
- Some lines below contain `-J <you>@<linux-computer>`. They are for somebody who sits at a second computer. `<you>` is your account on the Linux computer, `<linux-computer>` its name or address. If the trial server runs on the computer you sit at, leave these words out.
- Apart from Docker, the image from section 2 already has what that guide asks for. Only Node.js is missing, and only the test mailboxes need it.

**An editor in the terminal.** Several steps open an *editor*, a program in which you change a text file. On the image from section 2 this is **nano**, and a Mac has it too. Type or paste the text. To save it, press `Ctrl` and `O` together and then Enter. To leave, press `Ctrl` and `X` together. (**Not tried** by hand: we used prepared files.)

- **You should see:** while you write, a list of shortcuts at the bottom of the window. After you have left, the line in which you type commands.
- **Otherwise:** without this list another editor has opened. If it is `vi`, press `Esc`, type `:q!` and press Enter to leave it without changes. Then type `export SUDO_EDITOR=nano` and open the file again.

#### Its step 1: the account

Type its block on the trial server, as it stands there.

- **You see:** after the last line `deploy-acme` and its groups. `users` may be among them, `sudo` and `docker` must not.
- **Otherwise:** a message that the user already exists means that you have typed the block before; the last line alone shows the groups. If `sudo` or `docker` is among them, the server is not empty. Go back to the snapshot `clean` ([section 14](#14-go-back-to-a-snapshot)) and begin section 7 again on the server.

#### Its step 2: the scripts

The scripts come from "a checkout of the starter", a folder with the files of basic itself at one fixed version. If your website has already adopted v3.9.0, use the folder of your website. Otherwise make a fresh copy of the starter (**Not tried**). Use the address of the starter that your organisation uses. In the folder of your website `git remote get-url upstream` shows it:

```bash
git clone --branch v3.9.0 https://git.example.org/<owner>/<repo>.git basic-starter
```

- **You should see:** some lines about the download, and then a new folder `basic-starter`.
- **Otherwise:** `Remote branch v3.9.0 not found` means that the tag is not there; read the next sentence. "already exists and is not an empty directory" means that a folder with this name is there. Take another name at the end of the line.

As long as the tag `v3.9.0` does not exist, take one fixed commit of the starter's `develop` or `main`, as that guide says, and write its number down.

Type the first three lines of the first block of step 2 on your computer, in this folder. Instead of its last two lines type these:

```bash
ssh -o UserKnownHostsFile=~/.ssh/trial_hosts -J <you>@<linux-computer> ops@<vm-address> 'umask 077 && mkdir ~/deploy-install'
scp -o UserKnownHostsFile=~/.ssh/trial_hosts -J <you>@<linux-computer> bin/deploy-receive.sh bin/deploy-root.sh bin/deploy-admin.sh bin/lib/deploy-alphabets.sh bin/lib/deploy-target.sh bin/lib/env-value.sh bin/lib/fs-probe.sh bin/lib/deploy-root-config.sh ops@<vm-address>:deploy-install/
```

- **You should see:** two long numbers, the checksums, then nothing after the line with `ssh`, and one line for each of the eight files after the line with `scp`.
- **Otherwise:** "File exists" after the line with `ssh` means that you have typed it before; go on. "No such file or directory" after the line with `scp` means that you are not in the folder with the files of basic.

Then type the second block on the trial server.

- **You see:** after its second and third line the same two checksums as on your computer.
- **Otherwise:** if one differs, do not go on. A file did not arrive as it was. Repeat the line with `scp`, then this block.

#### Its step 3: what the account may deploy

On the trial server. `sudoedit` followed by the path of a file opens that file as administrator:

```bash
sudoedit /etc/example-deploy/deploy-acme/dev.conf
```

Paste the lines from that guide and change three of them: in `URL` write your `<vm-address>` instead of `192.0.2.10`, in `REPOSITORY_URL` the `https` address of your test repository, and in `REPOSITORY` its owner and name. Save, leave, and type the line with `chmod` from that guide.

- **You see:** a line that begins with `-rw-r--r--` and ends with `dev.conf`.
- **Otherwise:** "No such file" means that the editor did not save. Open the file again. If the line begins with other letters, repeat the line with `chmod`.

#### Its step 4: the token

First on your Git server: make a user that may only read the test repository, and for this user a token with the right `read:repository`, as that guide says.

Then on the trial server, one line at a time. In the second line write the name of the new user instead of `<name of the user>`, press Enter, paste the token and press Enter again. The token is not shown (**Not tried** in this form: a script wrote the file in our run):

```bash
sudo install -o root -g root -m 600 /dev/null /etc/example-deploy/acme.credentials
IFS= read -rs token && printf 'username=%s\npassword=%s\n' '<name of the user>' "$token" | sudo tee /etc/example-deploy/acme.credentials >/dev/null; unset token
```

Then open `dev.conf` again as in step 3, add this as the last line, save and leave:

```ini
CREDENTIALS=/etc/example-deploy/acme.credentials
```

- **You should see:** nothing after the two commands. Step 9 shows whether the token works.
- **Otherwise:** "No such file or directory" means that step 2 is not complete, because it makes the folder. If you have pasted the wrong thing, repeat both lines; they write the file anew.

#### Its step 5: the settings file

You make this file on the computer with the folder of your website. It goes into the folder `~/private`, which you may have already. So look first whether the names are free there (**Not tried** in this form):

```bash
mkdir -p -m 700 ~/private
ls ~/private
```

- **You should see:** no name that begins with `acme-dev`, `acme-stage`, `acme-prod`, `acme-ci`, `trial-backup` or `trial-restore`. If the folder is new, you see nothing.
- **Otherwise:** a file with such a name is there and may belong to something else. Do not overwrite it. Use another folder, for example `~/trial-private`, wherever this guide says `~/private`.

Then make the file, in the folder of your website, and open it. `install -m 600` copies it so that only you can read the copy:

```bash
install -m 600 .env.dist ~/private/acme-dev.env
nano ~/private/acme-dev.env
```

- **You should see:** a long file in the editor.
- **Otherwise:** "No such file or directory" for `.env.dist` means that you are not in the folder of your website.

The file is long. Only these ten settings change, and each of them is already in the file once. **Change what stands after the `=`, and do not add a second line with the same name.** To find a setting in nano, press `Ctrl` and `W` together, type its name and press Enter.

```ini
APP_NAME=acme-dev
IMAGE_REPOSITORY=acme-dev
DOCKER_MODE=staging
NGINX_PORT=10300
CADDY_PORT=10310
CADDY_BIND=0.0.0.0
CADDY_SITE_ADDRESS="localhost:8443, 127.0.0.1:8443, <vm-address>:8443"
CADDY_DEFAULT_SNI=<vm-address>
NG_ALLOWED_HOSTS=localhost,127.0.0.1,nginx,node,<vm-address>
APP_PUBLIC_BASE_URL=https://<vm-address>:10310
```

The `8443` stays as it is. Then let two scripts fill in the passwords and check the file:

```bash
DOCKER_ENV_FILE=~/private/acme-dev.env PERSONA_ENVIRONMENT=dev bin/setup.sh --secrets-only
bin/env-check.sh ~/private/acme-dev.env
```

- **You see:** nothing. Both are silent when all is well. They need nothing that a Mac does not already have; we tried them on one with macOS 27.
- **Otherwise:** "Environment keys differ" comes with a list. A line with one `-` in front names a setting that is missing or in the wrong place, one with a single `+` a setting that is there twice or does not belong there. Correct it and repeat the second line. It does not look at the values, so compare them with the ten lines yourself.

Bring the file to the server. It holds passwords, and this way nobody else can read it there, not even for a moment:

```bash
ssh -o UserKnownHostsFile=~/.ssh/trial_hosts -J <you>@<linux-computer> ops@<vm-address> 'umask 077 && cat > ~/acme-dev.env' < ~/private/acme-dev.env
```

- **You see:** nothing.
- **Otherwise:** "No such file or directory" means that the file is not in `~/private` on this computer. "Permission denied (publickey)" means that `ssh` needs your key: put `-i <key>` after `ssh`, as in section 5.

Then on the trial server put it in its place and delete the copy:

```bash
sudo install -d -o root -g root -m 750 /srv/example-deploy/acme-dev
sudo install -o root -g root -m 600 ~/acme-dev.env /srv/example-deploy/acme-dev/.env
rm ~/acme-dev.env
```

- **You see:** nothing.
- **Otherwise:** "No such file" means that the file did not arrive. Repeat the line with `ssh`.

#### Its step 6: what the account may do as administrator

Type its lines on the trial server, as they stand there. The line with `visudo` opens the editor. Paste the two lines, save and leave, then type the three lines after them.

- **You see:** `parsed OK`, and at the end one single program, `/usr/local/lib/example-deploy/deploy-root.sh ""`.
- **Otherwise:** if `visudo` reports a mistake when you leave the editor, press `e` to open the file again (**not tried**), and compare every character. The `""` at the end belongs to it.

#### Its step 7: how the account signs in

These lines tell the server where it finds the key of the account, and that this account gets no terminal. On the trial server. **Keep this window open until the end of the step.** If something is wrong, you can still repair it here. The first line is long; copy all of it, and type it only once:

```bash
printf '%s\n' '' 'PermitUserEnvironment no' '' 'Match User deploy-acme' '    AuthorizedKeysFile /etc/example-deploy/authorized_keys/%u' '    PasswordAuthentication no' '    KbdInteractiveAuthentication no' '    DisableForwarding yes' '    PermitTTY no' '    PermitUserRC no' | sudo tee -a /etc/ssh/sshd_config > /dev/null
sudo sshd -t && sudo systemctl reload ssh
sudo sshd -T -C user=deploy-acme,host=runner.example.test,addr=192.168.122.1 | grep -E '^(permituserrc|permituserenvironment|disableforwarding|permittty|authorizedkeysfile|passwordauthentication) '
```

- **You see:** nothing after the first two lines. The third one prints six lines: `permituserrc no`, `permituserenvironment no`, `disableforwarding yes`, `permittty no`, `passwordauthentication no`, and `authorizedkeysfile` with the path `/etc/example-deploy/authorized_keys/%u`. Their order does not matter.
- **Otherwise:** if the second line prints a message, the server has not taken over the new lines and works as before. Open the file with `sudoedit /etc/ssh/sshd_config`, compare the last ten lines with the first line above, and repeat the second and third line. The part that begins with `Match` has to be the last one in the file, because it takes in every line that follows. On Ubuntu the service is called `ssh`; some other systems call it `sshd`.

Now sign in to the trial server from a second terminal window, as in section 5.

- **You see:** the line that begins with `ops@trial-server`, as always. Then you may close the first window.
- **Otherwise:** leave the first window open. Open the file there with `sudoedit /etc/ssh/sshd_config`, delete the lines that you have added, and repeat the second line of the block. Then you can sign in as before and begin this step again (**Not tried**).

#### Its step 8: the key for deployments

First make the key, on the computer from which you will send the deployments, in the folder `~/private`:

```bash
mkdir -p ~/private && cd ~/private
ssh-keygen -t ed25519 -N '' -C 'acme-ci' -f ./acme-ci
```

- **You see:** some lines about the new key and a small picture made of characters. Your private key is now `~/private/acme-ci`, the public one `~/private/acme-ci.pub`.
- **Otherwise:** if it asks whether to overwrite a file, type `n`: there is already a key with this name. If you have not made it in this step yourself, do not use it. Take another name wherever this guide says `acme-ci`, also in section 16.

The key should work from one address only, the one from which the server sees your requests come. In libvirt's standard network this is `192.168.122.1`, also for a computer that goes through the Linux computer. If your `<vm-address>` begins with other numbers, sign in to the trial server from the computer that has the key and look (**Not tried**):

```bash
echo $SSH_CONNECTION
```

- **You should see:** four values in one line. The first one is the address you need. Write it instead of `192.168.122.1` in the next command. In the check of step 7 the address does not matter.
- **Otherwise:** an empty line means that you did not come in through `ssh`. Sign in as in section 5 and repeat it.

Now give the public key to the server, together with the rule that it may only send deployments. On the same computer, in one line:

```bash
ssh -o UserKnownHostsFile=~/.ssh/trial_hosts -J <you>@<linux-computer> ops@<vm-address> "printf '%s\n' 'restrict,from=\"192.168.122.1\",command=\"/usr/local/lib/example-deploy/deploy-receive.sh\" $(cat ~/private/acme-ci.pub)' | sudo tee /etc/example-deploy/authorized_keys/deploy-acme > /dev/null"
```

- **You see:** nothing.
- **Otherwise:** "No such file or directory" with `acme-ci.pub` means that the key is not in `~/private`. Make it first, then repeat this line.

Then on the trial server:

```bash
sudo chown root:root /etc/example-deploy/authorized_keys/deploy-acme
sudo chmod 644 /etc/example-deploy/authorized_keys/deploy-acme
ls -l /etc/example-deploy/authorized_keys/
```

- **You see:** a line that begins with `-rw-r--r--`, names `root` twice and ends with `deploy-acme`.
- **Otherwise:** "No such file" means that the line before did not reach the server. Repeat it, then this block.

**Keep the private key.** That guide tells you to store it on the Git server and to delete your own copy. Here you send the deployments yourself.

#### Its step 9: the test

On the computer that has the key:

```bash
ssh -o UserKnownHostsFile=~/.ssh/trial_hosts -J <you>@<linux-computer> -i ~/private/acme-ci deploy-acme@<vm-address> hello
ssh -o UserKnownHostsFile=~/.ssh/trial_hosts -J <you>@<linux-computer> -i ~/private/acme-ci deploy-acme@<vm-address> id
ssh -o UserKnownHostsFile=~/.ssh/trial_hosts -J <you>@<linux-computer> -i ~/private/acme-ci deploy-acme@<vm-address> "deploy dev $(printf 'a%.0s' $(seq 1 40))"
```

- **You see:** after the first line `basic-deploy-receive protocol=2`, then `bound env=dev stack=acme-dev`, then `files-sha256` with the first checksum from step 2. The other two lines are answered with `refused`, and that is right: the account may do nothing else, and there is no version with this number.
- **Otherwise:** "Permission denied (publickey)" points to step 7 or 8. `cannot fetch from the Git server` after the third line points to the token in step 4 or to the address in step 3. Do not send a deployment before this test is right.

### What the names in these guides mean for you

| In the guides | Here |
|---|---|
| the host, `<host>`, `host.example.test`, the LAN address | `<vm-address>` |
| the administrator of the host, `admin@host.example.test` | `ops@<vm-address>` |
| your machine, the operator machine | the computer with the folder of your website |
| a checkout | the folder of your website. Only in step 2 of the host set-up is it the starter at `v3.9.0`, as described above |
| the runner network, the address in `from="…"`: where deployments are started from | the address of the NAT network itself, because the trial server sees every connection from your computer, or through it, as coming from there. In libvirt's standard network it is `192.168.122.1`. Step 4 shows how to look it up |

**Use only passwords and tokens that you made for this trial.** They are stored on the machine and in every snapshot you take afterwards.

### When another snapshot is worth it

Take it as in section 6, with the machine switched off and another name instead of `clean`.

| After this step | Name | What it saves you |
|---|---|---|
| Steps 2 and 3 are done | `docker` | You have this one already. You can set up the host again, or practise production, without repeating these two steps |
| The test in step 9 of the host set-up passed | `host-setup` | You can repeat the first deployment without setting up the host again |
| The website opens in section 8 | `first-release` | You can try everything in sections 9 to 11 and then return to a working website. We did not take this one (**Not tried**) |

## 8. The first deployment

One line starts it, and the server does the rest. You send the line yourself, because your pipeline cannot reach the trial server, neither from another computer nor from a container on your own.

The times in sections 8 to 12 were measured on 24 December 2026 on our trial server with four processors and 8 GB of memory. Yours can differ: ours was a virtual machine on a computer with a fast disk.

### Send the line

1. Find out which version to send. Every version has a **commit**, a number of 40 characters. On your computer, in the folder of your website:

   ```bash
   git rev-parse origin/develop
   ```

   (**Not tried** in this form, only in a throwaway repository.)

   - **You should see:** one line with 40 characters. This is your `<commit>`.
   - **Otherwise:** "not a git repository" means that you are in another folder. "unknown revision" means that your project has no branch `develop`: type `origin/main`.

2. Send the line from the same computer. The key is the one from step 8 of the host set-up:

   ```bash
   ssh -o UserKnownHostsFile=~/.ssh/trial_hosts -i ~/private/acme-ci deploy-acme@<vm-address> "deploy dev <commit>"
   ```

   From a second computer put `-J <you>@<linux-computer>` after `ssh`, here and in every line like this one. `<you>` is your account on the Linux computer, `<linux-computer>` its name or address.

3. Wait, and leave the terminal open.

   - **You see:** a few thousand lines run past. The word `WARNING` appears in many of them; ours had 89, and the deployment was fine. Only the end matters. The last line is `Deployed <commit> (sha-…, version=develop, commit=…)`.
   - **Otherwise:** if the last lines contain `refused`, `cannot fetch` or `failed`, look at [section 10](#10-when-something-goes-wrong). A first deployment that fails leaves no website running. Remove the cause and send the same line again (**Not tried**).

Ours took 3 minutes and 40 seconds. A good 2 minutes of that went into building the website, 22 seconds into downloading the database and other ready-made parts, and 22 seconds into setting up the database.

**If the connection breaks,** the server carries on without you. We cut the connection on purpose after half a minute, and the new version arrived all the same. Wait a few minutes and send the same line again. If the deployment has finished, the answer is `already running: <commit> (develop); nothing was done. An administrator can repeat the deployment with deploy-admin.sh`.

### Ask the website how it is

The website has an address that reports its state. Sign in to the trial server as in section 5 and ask it from there.

1. Copy the certificate of the website into your folder on the trial server. A **certificate** is how a website proves who it is; [The warning about the certificate](#the-warning-about-the-certificate) says why this one is special:

   ```bash
   sudo docker cp acme-dev_caddy:/data/caddy/pki/authorities/local/root.crt ./caddy-ca.crt
   sudo chmod 644 caddy-ca.crt
   ```

   (**Not tried** in this form: we copied the same file with another line.)

   - **You should see:** nothing, or one line that says that the file was copied.
   - **Otherwise:** "No such container" means that the website is not there. Look at the end of the deployment once more.

2. Ask for the state:

   ```bash
   curl --cacert caddy-ca.crt https://localhost:10310/api/health
   ```

   Type `localhost` here and not `127.0.0.1`. With `127.0.0.1` the server shows the certificate of another address, and the check fails. The `10310` after the colon is a *port*, a numbered door of the server. This website answers at this one.

   - **You see:** `"status":"ok"`, `"version":"develop"`, and after `"commit"` the first 12 characters of your commit.
   - **Otherwise:** "Connection refused" means that the website is not running. Look at `sudo docker ps`: eight lines should say `healthy`.

### Open the website in the browser

**Not tried** by hand. A program loaded the start page and the sign-in form in Chrome, through a tunnel like the one below, but nobody has looked at a window yet.

**The trial gets a browser window of its own.** Everything that it remembers lies in one folder, `~/trial-browser`: the certificates that you accept, the sign-ins, the passwords and the network settings. At the end you delete this folder. Your everyday browser is not used and stays as it is.

First make the folder, on the computer you sit at and only the first time:

```bash
mkdir ~/trial-browser
```

- **You should see:** nothing.
- **Otherwise:** "File exists" means that there is something with this name. If you did not make it with this guide, take another name, here, in the lines below and in section 16.

**If the trial server runs on the computer you sit at,** open the window with Firefox:

```bash
firefox --new-instance --profile "$HOME/trial-browser" https://<vm-address>:10310
```

- **You should see:** a new window without your bookmarks. It shows the warning about the certificate. Read [the next part](#the-warning-about-the-certificate) before you go on.
- **Otherwise:** "command not found" means that Firefox is not installed. With Chrome type `google-chrome --user-data-dir="$HOME/trial-browser" https://<vm-address>:10310` instead. If your bookmarks are there, this is your everyday window. Close it and compare the line.

**If you sit at a second computer, for example a Mac,** your browser cannot reach the trial server, but the Linux computer can. So you open a *tunnel*, which carries everything through your `ssh` connection, and the window of the trial uses it.

1. On the Mac open a new terminal window and start the tunnel:

   ```bash
   ssh -N -D 127.0.0.1:1080 <you>@<linux-computer>
   ```

   - **You see:** nothing, and the line in which you type does not come back. The tunnel stays open as long as this window does. The `127.0.0.1` in the line makes sure that only programs on your own computer can use it.
   - **Otherwise:** "Address already in use" means that another program is already using port 1080. Press `Ctrl` and `C`, and use 1081 in this line and in the next one.

2. In a second terminal window open the browser. This is one line:

   ```bash
   open -na "Google Chrome" --args --user-data-dir="$HOME/trial-browser" --proxy-server="socks5://127.0.0.1:1080" https://<vm-address>:10310
   ```

   - **You should see:** a new Chrome window without your bookmarks. It shows the warning about the certificate. Read [the next part](#the-warning-about-the-certificate) before you go on; after it comes the start page of your website. Chrome may first ask what it asks after every new installation.
   - **Otherwise:** if it says that the page or the proxy cannot be reached, the tunnel is closed. Start it again and reload the page. If you have no Chrome, take Firefox: `open -na Firefox --args --new-instance --profile "$HOME/trial-browser"`. In this window choose under **Settings**, **Network Settings** the manual configuration, enter `127.0.0.1` with port `1080` as SOCKS v5 host, and type the address.

3. When you are done, click into the window of the trial and press `Cmd` and `Q`. Then press `Ctrl` and `C` in the window of the tunnel.

   - **You should see:** the browser window is gone, and in the window of the tunnel you can type again.
   - **Otherwise:** if the window of the tunnel does not react, close it. That ends the tunnel as well.

Use only this window for the trial, also in sections 12 and 13, and always the same program for the same folder.

Do not use `ssh -L`, the kind of tunnel that shows the website under `localhost`: the admin area checks where a sign-in comes from and accepts only the address in the settings file.

### The warning about the certificate

Before the start page your browser shows a page of its own that warns you about the certificate; the wording differs from browser to browser. Here that is expected. The connection is encrypted, but the trial server wrote its own certificate. For a real website a public authority signs the certificate after it has checked the address, and no authority can check an address that exists only on your computer.

**Compare the certificate before you go on.** The warning alone does not tell you whether this is your server. Like the server itself, the certificate has a fingerprint. Ask for it on the trial server, over the `ssh` connection that you trust already:

```bash
openssl s_client -connect 127.0.0.1:10310 -noservername < /dev/null 2> /dev/null | openssl x509 -noout -fingerprint -sha256 | tee /dev/stderr | tr -d ':' | tr 'A-F' 'a-f'
```

- **You should see:** the same fingerprint twice, once with colons and capital letters and once in small letters without colons, because browsers show it in different ways. (**Not tried** on the trial server. On a Mac we tried the line with an invented certificate.)
- **Otherwise:** a message that no certificate could be read means that the website is not running. Look at `sudo docker ps`.

Then look at the fingerprint in the browser (**Not tried**, and the names differ with the version). In Firefox choose **Advanced…** on the warning page, then **View Certificate**, and look for **SHA-256** under **Fingerprints**. In Chrome click **Not secure** beside the address and then the line about the certificate. The one that counts is the SHA-256 fingerprint of the *certificate*; the one of the *public key* is something else.

- **You should see:** the fingerprint from the server. Then you may go on: open the further details on the warning page and choose the way that leads on to the website.
- **Otherwise:** the server renews its certificate several times a day, so ask for the fingerprint once more, reload the page and compare again. If the two still differ, **stop** and do not sign in: somebody else answers at this address.

When the warning comes back later, compare again before you go on. For stage and production the command is a little different; sections 12 and 13 say how.

**Never go on after such a warning on a website on the internet.** There you cannot ask the server itself, and the warning can mean that somebody has put themselves between you and the website. Your permission counts only in the window of the trial.

### Sign in to the admin area

The website has no account yet. Make one for yourself:

1. On the trial server type this, with your own e-mail address:

   ```bash
   sudo docker exec acme-dev_php php bin/console app:admin:create <your-email>
   ```

   - **You see:** two lines. The first is `Admin account created. Password (shown only now, store it in a password manager):`, the second is the password. It is shown only this once, so store it before you go on, under a name that begins with `trial-server`.
   - **Otherwise:** `An account with this e-mail address already exists.` means that you have done this before. Nothing was changed, and the old password is still valid.

2. In the browser window of the trial open `https://<vm-address>:10310/admin/` and sign in with your e-mail address and the password.

   - **You should see:** the dashboard of the admin area. We tried this sign-in with a program and not by hand.
   - **Otherwise:** if the sign-in is refused, compare the address in the browser with `APP_PUBLIC_BASE_URL` in the settings file; they have to be the same. Then type the password again, without a space at the end.

## 9. An ordinary release

A *release* is a new version of the website. You bring it onto the server with the same line as the first one.

1. Make a new version. A small change that visitors never see is enough, for example one more line at the end of the file `README.md`. (**Not tried** in the rehearsal, only in a throwaway repository.)

   **Look first, every time,** also when you come back on another day. On your computer, in the folder of your website:

   ```bash
   git status --short
   git branch --show-current
   ```

   - **You should see:** nothing after the first line, and the name of a branch after the second. The first time, write this name down: this is `<your-branch>`, to which you go back in section 16.
   - **Otherwise:** if the first line names files, **stop:** there are unfinished changes in the folder, and they do not belong in the trial. Finish them or put them aside first. If the second line prints nothing, the folder does not stand on a branch. Go to the branch on which you usually work first.

   Then go to a branch of its own, so that your real project stays as it is. The first time you make it:

   ```bash
   git switch --no-track -c trial-release origin/develop
   ```

   For every later version it is there already, and you only go to it with `git switch trial-release`. Look where you are:

   ```bash
   git branch --show-current
   ```

   - **You should see:** `trial-release`.
   - **Otherwise:** **do not go on on any other branch,** because the next lines would change your real project. `a branch named 'trial-release' already exists` after the line before means that you have made it before, or somebody else has. If it is not from this trial, take another name, for example `trial-release-2`, here and in section 16.

   Now make the change. The second line takes only this one file into the new version:

   ```bash
   printf '\nA line for the trial.\n' >> README.md
   git commit -m 'A line for the trial' README.md
   git --no-pager show --stat --oneline HEAD
   git rev-parse HEAD
   ```

   - **You should see:** after the third line `README.md` and no other file. The last line prints 40 characters: this is your new `<commit>`.
   - **Otherwise:** if another file is named, do not send this version. Look again at the first lines of this number.

2. Send this version to the test repository, never to your real project:

   ```bash
   git push <trial-repository> <commit>:refs/heads/develop
   ```

   (**Not tried** in this form, only in a throwaway repository.)

   - **You should see:** a line that ends with `develop`.
   - **Otherwise:** `[rejected]` with `non-fast-forward` means that the test repository already has a newer version than this one. Compare the number with the last line of number 1. Do not add `--force`. "Permission denied" or "not found" points to the address, as in section 7.

3. Send the line to the server:

   ```bash
   ssh -o UserKnownHostsFile=~/.ssh/trial_hosts -i ~/private/acme-ci deploy-acme@<vm-address> "deploy dev <commit>"
   ```

   - **You see:** as at the first deployment, `Deployed <commit> …` at the end. It usually took between one and a half and two minutes.
   - **Otherwise:** see [section 10](#10-when-something-goes-wrong).

**What a visitor sees meanwhile.** Most of the time the old website, because the server builds the new one beside it, makes a backup and prepares the database. Then it switches. For about 8 to 11 seconds a visitor sees a page with the title "Back in a moment", which reloads on its own. After that the new website is there. We asked the website several times a second during a release, and it answered every time.

**What somebody working in the admin area sees.** While the server makes the backup, saving or uploading can be refused for a moment. A message says so, and the text stays in the form.

**Send the same line twice** and nothing bad happens. The server answers `already running` and does nothing. If you send an older version, it answers `skipped: newer deploy exists`.

**Watch the memory.** Building a release beside the running website needs almost everything a server with 8 GB has. If a build stops for no visible reason, check whether you made the swap file from [section 7](#step-3-give-the-server-more-memory).

## 10. When something goes wrong

Look at the last lines in the terminal and find the heading below that fits. In most cases the previous website is there without your help. Only after a failed change of the database, the last heading, does the server keep the website closed and wait for you.

### A new release is unhealthy

The new version starts, but it does not answer as it should. After the switch the server asks the new website for its state. If the answer is an error, the server brings the previous version back on its own.

- **You see:** `curl: (22) The requested URL returned error: 500` several times, then `Deployment failed; rolling back`, and at the end `Rollback restored` with the commit of the previous version. The whole deployment took between two and three minutes.
- **Otherwise:** if `Rollback restored` does not come, ask the server for its state with the line under [The power goes out](#the-power-goes-out), and read the end of the log as described below.
- **A visitor sees:** the unhealthy version for a short time, between 37 and 48 seconds in our runs, and the page "Back in a moment" for about ten seconds before and after it. Then the previous website is back.
- **You do:** nothing on the server. Get the fault fixed and send the fixed version as an ordinary release.

The lines above `Deployment failed` name the cause. The server also keeps the whole log. On the trial server:

```bash
sudo ls -t /srv/example-deploy/acme-dev/logs
```

- **You should see:** a list of names that begin with a date and end with `.log`.
- **Otherwise:** "No such file or directory" means that this server has no website called `acme-dev`. Look at the name in `/srv/example-deploy`.

The first name in the list is the newest log. Open it with `sudo less /srv/example-deploy/acme-dev/logs/<name>` and leave it with `q` (**Not tried** in this form).

A version can also be healthy for the server and still wrong for you, for example with the wrong text on every page. Then [go back to the previous release](../cd.md#go-back-to-the-previous-release) yourself. The server lists the versions you can return to and asks for a number and then for the version. When we did this, a visitor saw the page "Back in a moment" for 11 seconds. Afterwards the server refuses the version that you left, so send the fixed one as the next release.

### You stop a deployment in the middle

You have sent the wrong version and want to stop it. On the trial server, in a second terminal window:

```bash
sudo pkill -TERM -f '/srv/example-deploy/acme-dev/releases/.*/bin/deploy-host.sh'
```

Type it once and wait. We did this at the worst moment, while the server was switching to the new version, and once more while it was on the way back. If the server is in the middle of a change of the database that closes the website, the website stays closed after the stop, and the last heading of this section applies.

- **You see:** in the window of the deployment `Deployment failed; rolling back` and then `Rollback restored` with the commit of the previous version.
- **Otherwise:** if the window goes on as if nothing had happened, the deployment was not at the point at which this line finds it, or it was already over. Wait for its last line. Do not type the line a second time while it is on the way back.
- **A visitor sees:** the page "Back in a moment" for about ten seconds, then the previous website.
- **You do:** nothing more. When we sent the same line again afterwards, it deployed the version without a fault.

Closing the window or a broken connection does not stop a deployment. What `Ctrl` and `C` do in this window we have **not tried**.

### A request is refused

A request is the line you send. The server checks every one before it does anything, and if it refuses one, nothing on the server has changed. The refusals came within a second or two.

| The answer contains | What it means | What you do |
|---|---|---|
| `the commit is not the head of develop` | This is not the newest version in `develop` of the test repository | Send the version there first (section 9, step 2), or use the right commit |
| `the commit is not on main` | For stage and production: the version is not in `main` of the test repository | Send it to `main` first, as in section 12, step 5 |
| `the commit does not contain the running release (a step back is not a deployment)` | For stage and production: this version is older than the one that runs | Use the newest version |
| `the requested tag does not name this commit` | For stage and production: the tag and the commit in your line do not belong together | Compare both with the lines you typed when you set the tag |
| `the approved tag is not annotated; set a release with git tag -a` | For production: the tag was set without `-a` | Set a new tag with a higher number and with `-a` |
| `an administrator went back from this release; deploy the next one` | Somebody has gone back from this version by hand | Send the next version |
| `the approved tag is not the newest project tag` | For production: there is a tag with a higher number | Use the newest tag. An older one is never deployed |
| `production needs an account and a key of its own`, or `this host also has a target for dev or stage` | For production: a test website is set up on the same server | Give production a server of its own ([section 13](#a-machine-of-its-own)) |
| `this host also carries the stack … for dev or stage` | For production: there is a second website on the server, perhaps from trying a backup | Remove it, see [section 11](#11-a-backup-and-putting-it-back) |
| `cannot fetch from the Git server` | The server cannot read the repository. Most likely the token is wrong or was withdrawn | Put a valid token into the file from step 4 of the host set-up, then send the line again |
| `skipped: newer deploy exists` | The server already runs a newer version | Nothing |
| `already running` | The server already runs exactly this version | Nothing |
| `Permission denied (publickey)` | The server does not know the key, or not from this computer | Check the path after `-i`, and the address in `from="…"` in step 8 of the host set-up |

### A request says nothing for a minute

You have sent a line and the terminal stays empty. The server is still busy with the previous request, and yours waits until that one has finished.

- **You see:** nothing at first, for 55 seconds in our run. Then the usual lines appear on their own.
- **Otherwise:** `another deployment holds the lock` comes after a minute, if the previous request is still not finished. Yours has given up then, and nothing has changed. Send it again when the previous one has ended (**Not tried**).
- **You do:** wait, and do not send the line again.

### The disk is full

Every build leaves files behind, and one day the disk is full. Check **before** a deployment, on the trial server (**Not tried** in this form):

```bash
df -h /
```

- **You should see:** one line under the headings, with at least `10G` below `Avail`. This number is our estimate; the first deployment took 5.5 GB.
- **If the disk is full already:** the deployment ends with `no space left on device` and `The deployment stopped before the migration; the release … was not touched`. The website keeps running, but the failed build has used up almost all the space that was left. In our run 16 MB remained.
- **You do:** remove the files of old builds, and answer the question with `y` (**Not tried** in this form):

  ```bash
  sudo docker builder prune
  ```

  **You should see** a last line with the space that is free again. **Otherwise,** if that is not enough, look for files that you have put on the server yourself. Do not delete anything in `/srv` or in Docker's volumes: the website and its backups are there.

  Check with `df -h /` again. Go on when at least `10G` are free, and send the same line once more. Once our disk had space again, the deployment went through.

### The power goes out

Switch the machine on again: a real server with its button or in the menu of the provider, the trial server with the last command of [section 15](#15-switch-it-off-and-on).

- **You see:** about 20 seconds later the website is back on its own.
- **Otherwise:** if it is not back after two minutes, sign in and look at `sudo docker ps`. The parts that are not `healthy` are the cause; `sudo docker logs <name>` shows what they say (**Not tried**).
- **You do:** check the state once, on the trial server:

  ```bash
  sudo /usr/local/lib/example-deploy/deploy-admin.sh dev acme-dev status
  ```

  **You should see** at least four lines, which begin with `Stack`, `Runs`, `Backups` and `Workers`. **Otherwise,** a line that begins with `Notice` or `CLOSED` says what is wrong and what to type.

  For production type `prod acme-prod` instead of `dev acme-dev`. If the power went out during a backup, the two *workers*, which send the mail and prepare the pictures, stay stopped. The website looks healthy all the same, but its mail waits. The answer then has a line with `a stopped worker lets mails and pictures wait: docker start …`. Type the command from that line with `sudo` in front.

- **If a deployment was running:** send the same line again. If the page "Back in a moment" stays and the answer ends with the box `the site is closed and needs a decision`, the power went out during a change of the database. Read the next part and take way 2 there. Afterwards we could send the same version again, and it went through.

### A list of deletions is damaged, or a restore was not finished

The server keeps lists of what was deleted for good, for example contact requests, so that a backup does not bring it back. A power cut can damage such a list. Then the server stops a deployment before it touches the database, because its backup could not be put back. (**Not tried** on our server.)

- **You should see:** `The migration did not start: a list of erasures is damaged`. The website keeps running as before.
- **Otherwise:** with another message look for it under the other headings of this section.
- **You do:** repair the list with the command under [A damaged list of erasures](../operations.md#a-damaged-list-of-erasures). On the trial server type `sudo -i` first, and write `acme-dev` where the command names `acme-prod`. Then send the line of the deployment again. The setting `BACKUP_LISTS_REQUIRED` in the settings file can switch this check off. Leave it empty.

A similar message is `A restore of this stack was not finished`. It means that somebody began to put a backup back and did not reach the end. [A restore was not finished](../operations.md#a-restore-was-not-finished) says how you find out what to do.

### A change of the database fails

Some releases remove or rename something in the database. From that moment the previous version could no longer work with it, so the server closes the website first and opens it again when the new version has passed its check. When all goes well, the page "Back in a moment" is up for about 21 seconds. If the change fails partway, the website **stays closed**.

- **You see:** `Maintenance page on: visitors get 503 until the health check has passed`, then an error, and at the end a box with the line `acme-dev: the site is closed and needs a decision`. It names two ways and the backup that belongs to it.
- **Otherwise:** if the deployment failed and there is no such box, the change of the database had not begun. The website is open; look under the other headings.
- **A visitor sees:** the page "Back in a moment", for as long as it takes. Nobody gets an error.
- **You do:** take your time. Nothing gets worse while the website is closed. Mail and pictures wait. Choose one of the two ways.

**Way 1, the better one: go on.** Get the change fixed and send the fixed version as an ordinary release.

- **You see:** `The site is closed since the deployment of …; this deployment continues from there`, later `Maintenance page off` and `Deployed`.
- **Otherwise:** if the box comes again, this change of the database has failed as well. The website stays closed, and the backup is still there. Get it fixed again, or take way 2.
- The website opens on its own, and nothing is lost. Both times we tried it, this took about two minutes, building included.

**Way 2: put the backup back.** Take it only if you need the previous website at once and cannot wait for a fix. **Everything that was entered after the backup is lost.** Follow [After a failed migration: put the backup back](../operations.md#after-a-failed-migration-put-the-backup-back). The guide there has every line. Its lines name `acme-prod`; for the test website type `acme-dev` there. It begins with a variable of the pipeline. The trial has no pipeline, so skip that, and send no deployment until you are done.

The restore needs the small program `jq` on the server. Look for it first, on the trial server:

```bash
command -v jq
```

- **You see:** one line with a path that ends in `jq`. The image from section 2 contains it.
- **Otherwise:** if nothing comes back, install it with `sudo apt-get install -y jq` (**Not tried**).

Then follow the guide:

- **You should see:** at the end of its step 1 a line that begins with `locked`.
- **Otherwise:** if it begins with `STOP`, something is missing, and the line names it. Do not go on before that is solved.
- **You see:** after the restore `restore: OK`, and at the end `Maintenance page off` and `Deployed` with the commit of the **previous** version. Before that the server asks for the name of the backup. Type it exactly as the question shows it.
- **Otherwise:** without `restore: OK` do not go on to the next step. Leave the website closed and delete nothing: the backup and the failed state are both still there. Read the message, and ask for help if it does not tell you what to do.
- We went this way twice, and both times the previous website came back. The second time the restore took 14 seconds, with a small website, and with the lines prepared the whole thing was less than two minutes of work. The picture, the account and the contact requests were there again.
- **One case is not tried.** The first time nobody had ever deleted a contact request on the server, as on every new one. One line stopped there, and we helped by hand. It has been repaired since, and an automatic test (`bin/tests/guide-put-back.test.sh`) proves the repair with a stand-in for Docker. On a real new server it has not run yet. The first steps have also been given more checks since our two runs. So on a new server take way 1 if you can.

## 11. A backup, and putting it back

A **backup** is a copy of the database, the pictures and the mail. A snapshot is not a backup: it exists only here, on your computer, and a real server may not have one.

**The server makes a backup on its own** before every deployment. You do not have to do anything.

**You can make one by hand** whenever you like. On the trial server, one line at a time:

```bash
sudo -i
cd /srv/example-deploy/acme-dev/current
export DOCKER_ENV_FILE=/srv/example-deploy/acme-dev/.env
bin/backup.sh --container
exit
```

- **You see:** at the end a line that begins with `backup: wrote` and names the backup.
- **Otherwise:** `environment file not found` means that the third line is missing. What a backup contains and where it lies is described in [Backup before every migration](../operations.md#backup-before-every-migration-r-23-25-r-94-06).
- With 2 GB of data it took a little over 2 minutes.
- Visitors notice nothing. Somebody who uploads a picture meanwhile gets the message that the website is being backed up. Contact requests are accepted, and the mail about them goes out when the backup has finished.
- If a deployment is running, the backup waits for it, and the other way round. Your terminal says so. A deployment waits up to 15 minutes, a backup up to an hour. After the wait we saw nothing new for about a minute, and nothing was wrong.

**A trial server keeps the five newest backups and one more.** It counts backups and not days: the sixth backup after an old one removes it, even if all six are made in one afternoon. Each backup lists the ones that the next backup will remove, so you still have time to act. If you want to keep more, set `BACKUP_KEEP` to a higher number, in the settings file on the server (`sudoedit /srv/example-deploy/acme-dev/.env`), or copy the backup somewhere else.

Production keeps more: the 14 newest, every backup of the last 14 days, and one more. While a website is closed after a failed change of the database, no backup is removed at all.

**Putting a backup back** has two cases:

- The website is closed after a failed change of the database: [way 2 in section 10](#a-change-of-the-database-fails).
- You want to see whether a backup is good. Restore it into a second, empty website: [Restore into an empty, isolated stack](../operations.md#restore-into-an-empty-isolated-stack-p40-e9). Do this once before you rely on your backups. It needs `jq`, as in way 2. In our run it took 17 seconds. The pictures were the same, the old password worked, and a contact request that we had deleted for good stayed deleted.

Do not leave such a second website on the server of production. As long as it is there, even when it is stopped, the server refuses every deployment of production. `sudo docker compose -p <name of the second website> down` removes its containers, and then production can be deployed again.

### If the server itself is lost

The backup is on the same server as the website, so if the server is lost, both are lost. That is why the server can also write an **encrypted copy** to another machine, and with this copy you bring the website to a new server. For a real website this is a must, for the trial it is an exercise.

**You do this later.** The exercise needs production, and that does not exist yet. Section 13 sets it up and then takes you to [the copy on another machine](#now-make-the-copy-on-another-machine) and to [the new server](#the-server-is-gone).

## 12. A second website on the same server: stage

`acme-dev` shows the newest state of the work. Many projects have a second website beside it, **stage**: the last look at a version before it goes live. Both fit on one server. The guides call each of them a *stack*.

1. **Make room.** Building the second website beside the running first one needs more memory than 8 GB can safely give. Stop the first one for now. On the trial server:

   ```bash
   sudo docker stop acme-dev_caddy acme-dev_nginx acme-dev_node acme-dev_worker acme-dev_media-worker acme-dev_php acme-dev_mailer acme-dev_mariadb
   ```

   - **You see:** the eight names, one after the other. Nothing is deleted.
   - **Otherwise:** "No such container" names one that is spelled differently. `sudo docker ps` shows the right names.

2. **Make the settings file** as for `acme-dev` in section 7, step 4, with the name `acme-stage` and other ports, because no two websites can share a port. Besides the ten settings from section 7 it needs three more. They belong to the mail catcher, the program that keeps all the mail of a test website. These numbers have to differ:

   | Setting | `acme-dev` | `acme-stage` |
   |---|---|---|
   | `NGINX_PORT` | 10300 | 10500 |
   | `CADDY_PORT` | 10310 | 10510 |
   | `APP_PUBLIC_BASE_URL` | `https://<vm-address>:10310` | `https://<vm-address>:10510` |
   | `MAILER_WEB_PORT` | 10225 | 10525 |
   | `MAILER_SMTP_PORT` | 10226 | 10526 |
   | `MAILER_IMAP_PORT` | 10227 | 10527 |

   The file is made with `install -m 600 .env.dist ~/private/acme-stage.env`. Where the command that writes the passwords has `PERSONA_ENVIRONMENT=dev`, type `PERSONA_ENVIRONMENT=stage`.

   - **You see:** nothing after this command. The file now holds new passwords of its own.
   - **Otherwise:** a message names the setting that is wrong. Correct it in the file, as in section 7, and repeat the command.

3. **Tell the server about it.** Repeat steps 3 and 5 of the host set-up, as in [section 7](#step-4-prepare-the-server-for-deployments), with a file `stage.conf` beside `dev.conf`. `stage.conf` also needs the line `CREDENTIALS=…` from step 4. In `stage.conf` write `stage` and `acme-stage` where `dev.conf` has `dev` and `acme-dev`, and the ports of stage from the table. The account, the key and the token stay the same.

   - **You should see:** at the end of step 3 of that guide two files, `dev.conf` and `stage.conf`.
   - **Otherwise:** if `stage.conf` is missing, the editor did not save. Open it again.

4. **Test it** with the first line of step 9 there.

   - **You see:** two lines that begin with `bound`, one for dev and one for stage.
   - **Otherwise:** if the line for stage is missing or a message comes instead, there is a mistake in `stage.conf`. Compare it with `dev.conf`, line by line.

5. **Give the version a tag.** A *tag* is a name for one commit. Stage takes only a version that has one and that is in `main`. `<commit>` is the version that you sent last, from section 9, or from section 8 if you left section 9 out.

   **Warning: send this tag only to the test repository, never to your real project.** There it could start a real release. This is easy to do by mistake if the folder is a copy of the real project. So type the address of the test repository in every line with `git push`, never use `git push --tags`, and do not leave out the last part. It removes the tag from your folder again.

   All of this happens on your computer, in the folder of your website. (**Not tried** in this form: in the rehearsal the tags were sent with other lines. These ones worked in a throwaway repository, and so did the refusals below.)

   First look whether the name `v9.0.0` is free, in your folder and in the test repository:

   ```bash
   git tag -l v9.0.0
   git ls-remote --tags <trial-repository> v9.0.0
   ```

   - **You should see:** nothing after both lines.
   - **Otherwise:** the tag exists. Do not delete it and do not replace it. Take the next free number, for example `v9.0.1`, in every line from here on. If you have made the tag yourself a moment ago, in this part, go on where you stopped.

   Then make the tag and send the version:

   ```bash
   git tag -a v9.0.0 <commit> -m 'Trial 9.0.0'
   git push <trial-repository> <commit>:refs/heads/main
   git push <trial-repository> v9.0.0
   ```

   - **You should see:** nothing after the first line, a line that ends with `main` after the second, and `v9.0.0 -> v9.0.0` after the third.
   - **Otherwise:** `tag 'v9.0.0' already exists` after the first line: see above. `[rejected]` after the second line, with `non-fast-forward`, means that `main` there has a newer version than yours: use the newest commit, and never add `--force`. `[rejected]` after the third line, with `already exists`, means that the test repository has another tag with this name: take the next free number. "Permission denied" or "not found" points to the address. **As long as one of the lines was refused, do not delete the tag in your folder.** Remove the cause and repeat the line that was refused.

   Look whether the tag has arrived, and only then remove it from your folder:

   ```bash
   git ls-remote --tags <trial-repository> v9.0.0
   git tag -d v9.0.0
   ```

   - **You should see:** after the first line a long number and `refs/tags/v9.0.0`, after the second that the tag was deleted. It stays in the test repository.
   - **Otherwise:** if nothing comes after the first line, the tag is not there. Leave out the second line and send the tag again.

6. **Send the line,** with the tag at the end:

   ```bash
   ssh -o UserKnownHostsFile=~/.ssh/trial_hosts -i ~/private/acme-ci deploy-acme@<vm-address> "deploy stage <commit> v9.0.0"
   ```

   - **You see:** at the end `Deployed <commit> (sha-…, version=9.0.0, commit=…)`. It took 2 minutes and 16 seconds.
   - **Otherwise:** `the commit is not on main` means that step 5 is not complete. `the commit does not contain the running release` means that the version is older than the one on stage.

7. **Open it** as in section 8, with the port `10510`. Compare the certificate first, with `127.0.0.1:10510` in [the command](#the-warning-about-the-certificate). The container with the certificate is `acme-stage_caddy`.

   - **You should see:** the start page. The state at `/api/health` names the version `9.0.0`.
   - **Otherwise:** look at `sudo docker ps`: eight containers with `acme-stage` in their name should say `healthy`. If they do, compare the port in the address with the table.

8. **Start the first website again** when you want it back, in this order:

   ```bash
   sudo docker start acme-dev_mariadb acme-dev_mailer
   sudo docker start acme-dev_php acme-dev_node
   sudo docker start acme-dev_nginx acme-dev_worker acme-dev_media-worker
   sudo docker start acme-dev_caddy
   ```

   - **You see:** the names again. After about half a minute `sudo docker ps` shows them as `healthy`.
   - **Otherwise:** if one of them is not `healthy` after two minutes, `sudo docker logs <name>` shows what it says (**Not tried**).

**Production does not belong beside them.** Production is the website for real visitors. Whoever may change `develop` decides what runs on a server with dev, and so controls the whole server. A production website beside it would be only as safe as the test website. So the server refuses to run both, and production gets a machine of its own.

## 13. Practise for production

We did this on 24 December 2026 as well, on an empty trial server. What we did not run is marked **Not tried**.

### A machine of its own

1. If you want to keep dev and stage, take a snapshot of the present state first, as in section 6 and with a name of its own.

   - **You should see:** the new name in the table of the snapshots.
   - **Otherwise:** do not go on to the next step. Without the snapshot it deletes dev and stage for good.

2. Go back to the snapshot `docker` ([section 14](#14-go-back-to-a-snapshot)). The machine then has Docker and the swap file and nothing else. If you did not take that snapshot, go back to `clean` and repeat steps 2 and 3 of section 7.

   - **You see:** on the trial server `sudo docker ps` shows a table without a single line under the headings.
   - **Otherwise:** if you cannot sign in, see [If the address has changed](#if-the-address-has-changed).

3. On your Git server make a new token for production, and withdraw the one that the test websites used. If you return to dev later, dev needs a new one. Keep the new token until the end of this section: you may need it once more.

   - **You should see:** only the new token in the list on the Git server.
   - **Otherwise:** if the old one is still there, it was not withdrawn. Do it again before you go on.

**Production alone on its server.** We also tried to put a test website beside production. The server then refuses production, and nothing changes:

- With the same account for both: `deploy-root: refused: production needs an account and a key of its own`
- With an account of its own for the test website: `deploy-root: refused: this host also has a target for dev or stage (…); production needs a host of its own, …`

### A name for the website

Production needs a name, and an address made of numbers alone is not enough. At the end of a deployment the server opens the website at its public address. If that is a bare numeric address, the server shows the certificate of another address, and the check fails.

For practice use the name `rehearsal.test`. Names that end in `.test` are made for this and never exist on the internet. The trial server learns the name from a line in its own address book, the file `/etc/hosts`. On the trial server:

```bash
sudo -i
printf '%s\n' '<vm-address> rehearsal.test' >> /etc/hosts
exit
```

- **You see:** nothing. From now on the trial server knows the name, and no other computer does.
- **Otherwise:** look at the line with `tail -n 1 /etc/hosts`. If it is wrong, correct it with `sudoedit /etc/hosts` (**Not tried**).
- **Good to know:** the line stays when the server restarts. A deployment works without it. You need it when you ask the website from the trial server, and for the browser.

### A stand-in for the mail provider

Production sends real mail through a mail provider and does not accept an empty setting for it. For the trial a mail catcher takes the provider's place. It accepts every e-mail and sends none on. It runs beside the website and is not part of it.

On the trial server. This is one command, so copy all its lines together:

```bash
sudo docker run -d --name trial-mail --restart unless-stopped --user 1654:1654 \
  --read-only --tmpfs /tmp:size=32m,mode=1777 --cap-drop ALL \
  --security-opt no-new-privileges:true --memory 256m \
  -e 'SERVEROPTIONS__URLS=http://*:8025' -e ServerOptions__Port=1025 \
  -e ServerOptions__ImapPort=1143 -e ServerOptions__Pop3Port= -e ServerOptions__Database= \
  -p <vm-address>:10425:1025 -p 127.0.0.1:10426:8025 \
  rnwood/smtp4dev:3.15.0@sha256:25c434c1900a9c5b61e17ead0a774d9e81b80554d05cf64719d69e5ea8c66537
```

- **You see:** some lines about the download, and at the end a long number. The mail catcher runs.
- **Otherwise:** "already in use" with the name `trial-mail` means that you have typed the command before; `sudo docker ps` shows whether it runs. An error about the address means that `<vm-address>` is not the one of this server. Remove what is left with `sudo docker rm trial-mail` and type the command with the right one (**Not tried**).

To read the mail, open a tunnel on your computer, then `http://localhost:10426` in the browser window of the trial (**Not tried** in this form):

```bash
ssh -o UserKnownHostsFile=~/.ssh/trial_hosts -N -L 127.0.0.1:10426:127.0.0.1:10426 ops@<vm-address>
```

- **You should see:** the page of the mail catcher with an empty list.
- **Otherwise:** if the page cannot be reached, the tunnel is closed, or `trial-mail` is not in the list of `sudo docker ps`.

The mail catcher forgets all mail when it stops.

### The settings that are different

Make the settings file as in number 2 of [Set it up once](../cd.md#set-it-up-once), with the name `acme-prod`. Type its block on the computer with the folder of your website, in that folder, one line at a time:

- Before its first line type `mkdir -p -m 700 ~/private && install -m 600 /dev/null ~/private/acme-prod.env`. It makes an empty file that only you can read, and the block then fills it (**Not tried** in this form).
- In the line with `git show` write `origin/develop` instead of `site-v1.0.0`, because that tag does not exist yet.
- The line that begins with `#` is a note for you and no command. Do not type it. Open the file `~/private/acme-prod.env` in a text editor at this point and change the settings in the table below.
- Then type the last two lines.

[The host environment](../cd.md#the-host-environment) explains the settings. These are the ones to change:

| Setting | Write | Why |
|---|---|---|
| `APP_NAME`, `IMAGE_REPOSITORY` | `acme-prod` | |
| `DOCKER_MODE` | `prod` | It switches the mail catcher and the test mailboxes off |
| `NGINX_PORT`, `CADDY_PORT` | `10400`, `10410` | |
| `CADDY_BIND` | `0.0.0.0` | Otherwise only the trial server itself reaches the website |
| `APP_PUBLIC_BASE_URL` | `https://rehearsal.test:10410` | The public address, with the name. Do not use your real domain for a trial |
| `NG_ALLOWED_HOSTS` | `localhost,127.0.0.1,nginx,node,rehearsal.test` | The website answers only to these names |
| `MEDIA_VOLUME_PATH` | `/srv/example-deploy/acme-prod/docker-data/media` | |
| `MAIL_VOLUME_PATH` | `/srv/example-deploy/acme-prod/docker-data/mail` | |
| `MAILER_DSN` | `smtp://<vm-address>:10425` | The mail catcher from above |
| `MAIL_FROM_ADDRESS` | `noreply@rehearsal.test` | On a real website use an address of your own domain. The production check now refuses the default `noreply@example.com` and gives a notice for `.test` |
| `MAIL_INITIAL_CONTACT_RECIPIENT` | `contact@rehearsal.test` | First deployment only. Choose a monitored mailbox on a real site |
| `MAIL_INITIAL_SYSTEM_RECIPIENT` | `security@rehearsal.test` | First deployment only. Choose a trusted mailbox for security notices on a real site |
| `MAIL_PERSONAS` | `0` (**Not tried**) | The file comes with `1`, which is for the test mailboxes of dev and stage. Production setup now skips these mailboxes even with the switch on |
| `HSTS_POLICY` | `off` (**Not tried**) | Otherwise the website tells every browser to remember for a year that it may open this name only with a certificate it trusts. That is right for a real website. A name for practice should leave nothing like that behind |

The last command in that guide, `bin/env-check.sh`, checks the file.

- **You see:** nothing. `bin/setup.sh` and `bin/env-check.sh` are both silent when all is well.
- **Otherwise:** "Environment keys differ" comes with a list. A line with one `-` in front names a setting that is missing or in the wrong place. Correct it before you go on. The command does not look at the values, so compare them with the table yourself.

That guide tells you to remove the file from your computer once it is on the server. In the trial leave it in `~/private`: the next part brings it to the server, and it is the first of the four things that you [have to keep outside the server](#what-you-have-to-keep-outside-the-server). Section 16 removes it.

### The first production deployment

1. Follow steps 1 to 9 of the [host set-up](../deploy-host-setup.md) once more, as in [section 7](#step-4-prepare-the-server-for-deployments). These things are different:

   - The file is `prod.conf` instead of `dev.conf`, and in it `ENV` is `prod`.
   - Write `acme-prod` wherever that guide and the blocks in section 7 say `acme-dev`.
   - Write `deploy-acme-prod` wherever they say `deploy-acme`, also in the paths (**Not tried**: our server was empty, and we used the same name as before). An account that deploys dev is never used for production.
   - Leave out step 5 up to the line with `ssh`: you have made the settings file already.
   - The ports are `10400` and `10410`.
   - In `prod.conf` the `URL` is `https://127.0.0.1:10410`. Use the numeric address here and not the name, because this is the address at which the server asks itself.
   - Production gets a key of its own. In steps 8 and 9 write `acme-prod-ci` wherever `acme-ci` stands. Otherwise you would overwrite the key of dev.
   - In step 9 leave out the third line. It asks for dev, which this server does not have. The first deployment shows whether the token works.

   - **You see:** in the test of step 9 the line `bound env=prod stack=acme-prod`.
   - **Otherwise:** if this line is missing, there is a mistake in `prod.conf`, or the line of the key names another account. Compare both with that guide. Do not send a deployment before the test is right.

2. Give the version a tag that begins with `site-v`, and send it to the test repository. `<commit>` is again the version that you sent last. The warning about tags in [section 12](#12-a-second-website-on-the-same-server-stage) applies here too: in the real project a tag like this one asks for a release of your real website. On your computer, in the folder of your website, look first whether the name is free (**Not tried** in this form):

   ```bash
   git tag -l site-v9.0.0
   git ls-remote --tags <trial-repository> site-v9.0.0
   ```

   - **You should see:** nothing after both lines.
   - **Otherwise:** the tag exists. Do not delete it and do not replace it. Take the next free number, for example `site-v9.0.1`, in every line from here on.

   Then make it and send it (**Not tried** in this form, as in section 12; there it says what the refusals mean):

   ```bash
   git tag -a site-v9.0.0 <commit> -m 'Trial release 9.0.0'
   git push <trial-repository> <commit>:refs/heads/main
   git push <trial-repository> site-v9.0.0
   ```

   The `-a` matters. The server refuses a tag that was set without it. The number is one that your real project does not have, and it is high, because production takes only the newest tag. We measured with another one, `site-v1.0.0`.

   - **You should see:** after the second line `main` or `Everything up-to-date`, after the third `site-v9.0.0`.
   - **Otherwise:** see [section 12](#12-a-second-website-on-the-same-server-stage), number 5.

   When the first line here shows the tag in the test repository, remove it from your folder with the second (**Not tried** in this form):

   ```bash
   git ls-remote --tags <trial-repository> site-v9.0.0
   git tag -d site-v9.0.0
   ```

   - **You should see:** a long number with `refs/tags/site-v9.0.0`, then that the tag was deleted.
   - **Otherwise:** if nothing comes after the first line, leave out the second one and send the tag again.

3. Send the line, with the key of production:

   ```bash
   ssh -o UserKnownHostsFile=~/.ssh/trial_hosts -i ~/private/acme-prod-ci deploy-acme-prod@<vm-address> "deploy prod <commit> site-v9.0.0"
   ```

   - **You see:** near the beginning a line that starts with `Transport security:` and says what browsers will remember, and at the end `Deployed <commit> (sha-…, version=site-v9.0.0, commit=…)`. The first page was there 3 minutes and 18 seconds after we sent the line.
   - **Otherwise:** see [section 10](#10-when-something-goes-wrong).

4. Make the first account as in [section 8](#sign-in-to-the-admin-area), with `acme-prod_php` instead of `acme-dev_php`.

   - **You see:** the same two lines, with a new password.
   - **Otherwise:** "No such container" means that the name is not right or that the deployment did not reach its end. `sudo docker ps` shows the names.

5. Ask the website how it is, also as in section 8. The name of the container is `acme-prod_caddy`, the address `https://localhost:10410/api/health`.

   - **You see:** `"status":"ok"` and the version `site-v9.0.0`.
   - **Otherwise:** as in section 8, look at `sudo docker ps` for a container that is not `healthy`.

**Open it in the browser** (**Not tried**). Only the trial server knows the name `rehearsal.test`, so the tunnel has to end there. Use this line instead of the one in section 8, and from a second computer put `-J <you>@<linux-computer>` after `ssh`:

```bash
ssh -o UserKnownHostsFile=~/.ssh/trial_hosts -N -D 127.0.0.1:1080 ops@<vm-address>
```

Close the browser window of the trial if it is still open, because an open one does not take over new settings. Then open it with one of these lines, the one for the browser that you took in section 8. All three use the folder of the trial.

Chrome on a Mac:

```bash
open -na "Google Chrome" --args --user-data-dir="$HOME/trial-browser" --proxy-server="socks5://127.0.0.1:1080" https://rehearsal.test:10410
```

Chrome on Linux:

```bash
google-chrome --user-data-dir="$HOME/trial-browser" --proxy-server="socks5://127.0.0.1:1080" https://rehearsal.test:10410
```

Firefox on Linux; on a Mac write `open -na Firefox --args` instead of `firefox`:

```bash
firefox --new-instance --profile "$HOME/trial-browser"
```

Firefox takes the tunnel from its settings. In this window choose under **Settings**, **Network Settings** the manual configuration, enter `127.0.0.1` with port `1080` as SOCKS v5 host, tick that names are looked up through the proxy, and type `https://rehearsal.test:10410`.

The browser warns you about the certificate. Compare it as in [section 8](#the-warning-about-the-certificate). Production shows it only to somebody who asks for its name, so the command on the trial server is this one (**Not tried**):

```bash
openssl s_client -connect 127.0.0.1:10410 -servername rehearsal.test < /dev/null 2> /dev/null | openssl x509 -noout -fingerprint -sha256 | tee /dev/stderr | tr -d ':' | tr 'A-F' 'a-f'
```

- **You should see:** the same fingerprint in the browser, and after you have gone on the start page.
- **Otherwise:** if the two differ, ask once more and reload the page. If they still differ, stop. If the browser cannot find the name, the tunnel is closed or ends at the wrong computer, or the line in `/etc/hosts` is missing.

From the trial server itself we asked the website by its name. It answered, and a program could sign in.

### Before the first visitor: say who gets the mail

A new website knows neither its name nor its owner. The start data contain an invented company with invented addresses, and these take precedence over the sender address in the settings file.

**If you forget this step,** nobody hears about a contact request. The e-mail about it goes to an address that does not exist, and a real mail provider refuses it. The contact request itself is not lost: you find it in the admin area under **Contact › Contact requests**.

We sent these values to the website with a program. The path through the menu comes from the [handbook](../handbook/website.md) (**Not tried** by hand). For practice `office@rehearsal.test` and `noreply@rehearsal.test` will do as addresses.

1. Sign in to the admin area and open **Settings › Website**.

   - **You should see:** a page with the section **Site** and further down **Website owner**.
   - **Otherwise:** if the entry is missing in the menu, you are not signed in with the first account. Sign in with the one from the server.

2. In the section **Site** change **Site name** and choose **Save**. The name also appears in the subject of every e-mail.

   - **You should see:** "The settings were saved."
   - **Otherwise:** "Please check the marked fields." shows what is wrong. Correct it and save again.

3. Scroll to **Website owner**, to the part **Internal recipients**. Put an address whose mail you read into each of the three lists:
   - **Recipients of contact requests**
   - **Recipients of system notices**
   - **Recipients of moderation notices**, for comments that wait for a decision
4. In the part **Mail transport** fill in three addresses of your own domain:
   - **Sender address**
   - **Bounce address**, where mail that could not be delivered comes back
   - **Reply address**, where replies to the website's mail go
5. Choose **Save**.

   - **You should see:** "The operator details were saved."
   - **Otherwise:** "Please check the marked fields." names what is missing. Fill it in and save again.

The other parts of **Website owner**, for example **Company** and **Address**, are invented too. They appear in the footer and in the legal notice. Change them before a real website opens.

**Then test it.** Open the contact page of the website as a visitor would, and send a contact request.

- **You see:** in the mail catcher an e-mail with the subject "New contact request" and the name of your website, sent to the address from the first list. Ours was there after one second. The visitor gets no mail; that is the normal setting.
- **Otherwise:** if no e-mail comes, check the address in the first list. The contact request is under **Contact › Contact requests** in any case.

### An update of production

Make a new version with number 1 of [section 9](#9-an-ordinary-release), from its beginning: look whether the folder is clean, go to the branch `trial-release`, look at its name, and only then make the change. Then give it a higher tag, for example `site-v9.1.0`, and send it exactly like the first one, with numbers 2 and 3 of [the first production deployment](#the-first-production-deployment).

- **You see:** at the end `Deployed <commit> (sha-…, version=site-v9.1.0, commit=…)`.
- **Otherwise:** a refusal is in the table of [section 10](#a-request-is-refused). With another error the previous version keeps running.

In our run this took 1 minute and 46 seconds, and visitors saw the page "Back in a moment" for about 10 seconds. A picture, the account and the contact requests that we had entered before were all there afterwards. A contact request that we had deleted for good stayed deleted.

### Now make the copy on another machine

Production is running now, and it has contents. This is the moment for the **encrypted copy** from [section 11](#if-the-server-itself-is-lost): the server writes its backup to another machine as well. [A copy outside the host](../operations.md#a-copy-outside-the-host-2626) describes it for a real server.

We tried this with a second disk in the trial server and **not** with a real network share. The disk plays the part of the other machine.

First make sure that everything the next steps use is there. On the trial server:

```bash
sudo /usr/local/lib/example-deploy/deploy-admin.sh prod acme-prod status
sudo ls -l /srv/example-deploy/acme-prod/current/bin/backup-copy.sh
```

- **You should see:** a line that begins with `Stack` and names `acme-prod`, one that begins with `Runs` and names the version that you deployed last, and after the second line the path of the file.
- **Otherwise:** without `Stack` and `Runs` production is not there. Go back to [the first production deployment](#the-first-production-deployment). "No such file or directory" after the second line means that your website is built with a version of basic before v3.9.0. It cannot make such a copy; leave out this part and the next one.

1. **Make the disk.** On your computer:

   ```bash
   virsh -c qemu:///system vol-create-as images trial-backup.qcow2 5G --format qcow2
   virsh -c qemu:///system vol-path --pool images trial-backup.qcow2
   ```

   - **You see:** a message that the volume was created. **You should see** after the second line (**Not tried**) its path, which ends with `/trial-backup.qcow2`.
   - **Otherwise:** "exists already" means that there is a disk with this name that you have not made just now. **Stop, do not connect it and do not delete it.** Take another name, for example `trial-backup-2.qcow2`, here and in every line below.

2. **Connect it,** while the trial server is running. The first line asks libvirt once more where the disk lies and keeps the answer, so nobody types a path by hand. `--serial` gives the disk a serial number, `trial-backup`, by which you will recognise it on the server. On your computer, all four lines in the same terminal window (**Not tried** in this form: we typed the path and gave no serial number):

   ```bash
   backup_disk=$(virsh -c qemu:///system vol-path --pool images trial-backup.qcow2); echo "$backup_disk"
   virsh -c qemu:///system domblklist trial-server
   virsh -c qemu:///system attach-disk trial-server "${backup_disk:?}" vdb --driver qemu --subdriver qcow2 --serial trial-backup --persistent
   virsh -c qemu:///system domblklist trial-server
   ```

   - **You should see:** the same path as in number 1; a table with `vda` and without `vdb`; a message that the disk was attached; and the table again, now with `vdb` and exactly this path behind it. A line `sda` with nothing behind it is normal.
   - **Otherwise:** if `vdb` is in the first table already, another disk is connected. Stop before the third line. If the path in the last table is another one, do not go on: the next numbers would work with a wrong disk. Take it off again with `virsh -c qemu:///system detach-disk trial-server vdb --persistent` and begin again with the first line of this number.

3. **Check that it is the right disk.** The next number empties a disk for good, so make sure first. These lines only look and change nothing. On the trial server (**Not tried** in this form):

   ```bash
   lsblk -o NAME,SIZE,TYPE,SERIAL
   lsblk -f
   ls -l /dev/disk/by-id/virtio-trial-backup
   sudo wipefs --no-act /dev/disk/by-id/virtio-trial-backup
   ```

   - **You should see:** all four of these:
     - in the first table a line `vdb` with the size `5G`, the type `disk` and the serial number `trial-backup`, and no line such as `vdb1` below it, because that would be a partition
     - in the second table nothing behind `vdb`, so there is no file system on it
     - after the third line a name that ends with `-> ../../vdb`
     - after the fourth line nothing
   - **Otherwise:** **Stop if a single one of them is different, and do not format.** The disk is then another one, or something is already on it. Compare the path in number 2 with the one in number 1. If you prepared this disk yourself on an earlier day, leave out number 4 and go on with number 5.

4. **Prepare the disk. This empties it.** The line names the disk by its serial number, so it can only reach the disk that you have just checked. On the trial server (**Not tried** in this form):

   ```bash
   sudo mkfs.ext4 -q -L backup-copy /dev/disk/by-id/virtio-trial-backup
   ```

   - **You should see:** nothing.
   - **Otherwise:** if it asks whether to proceed because the disk contains something, type `n` and go back to number 3. "No such file or directory" means that no disk with this serial number is connected; go back to number 2.

5. **Mount it.** *Mounting* makes a disk visible as a folder. On the trial server, one line at a time:

   ```bash
   sudo -i
   mkdir -p /mnt/backup/acme-prod
   grep -q '^LABEL=backup-copy ' /etc/fstab || printf '%s\n' 'LABEL=backup-copy /mnt/backup/acme-prod ext4 defaults,nofail,nodev,noexec,nosymfollow 0 2' >> /etc/fstab
   mount /mnt/backup/acme-prod
   findmnt -T /mnt/backup/acme-prod
   exit
   ```

   - **You see:** after the line with `findmnt` the name `/dev/vdb`.
   - **Otherwise:** if another name stands there, the disk is not mounted, and a copy would land on the disk of the system. Read what the line with `mount` said. "can't find LABEL=backup-copy" means that number 4 is missing.

6. **Make the two keys of the copy.** On the computer with the folder of your website, in that folder. The key of the trial has a file of its own, so that it cannot be mistaken for the key of a real website:

   ```bash
   bin/backup-copy.sh keygen ~/private/trial-backup.key
   ```

   - **You see:** the name of this file with the private key, and a line for the settings file that begins with `BACKUP_PUBLIC_KEY=`. We tried it on a Mac with the PHP of Homebrew.
   - **Otherwise:** `exists; nothing is overwritten` means that there is a key with this name. If you have not made it just now, **do not use it and do not delete it:** a real copy may need it. Take another name and write it down for section 16. `PHP 8 with sodium is missing here` means that the computer has no PHP 8. Install it, on Ubuntu with `sudo apt-get install php-cli`, on a Mac with `brew install php` (both **not tried**), and repeat the line.

7. **Tell production where the copy goes.** Go on with [A copy outside the host](../operations.md#a-copy-outside-the-host-2626), at its step 4. You have done its steps 1 to 3 already: the keys are from number 6, and the disk takes the place of the other machine. Do not type the command for the keys there, because it names another file.

   - Its step 4 wants to see another machine under `SOURCE`. Here `/dev/vdb` stands there, which is right for the trial and wrong for a real server.
   - For its step 5 open the settings file on the trial server with `sudoedit /srv/example-deploy/acme-prod/.env`. `BACKUP_TARGET=` and `BACKUP_PUBLIC_KEY=` are in it already, with nothing after the `=`. Change the first one to `BACKUP_TARGET=/mnt/backup/acme-prod`. Replace the second one with the whole line from number 6.
   - Change the same two lines in `~/private/acme-prod.env` on your computer. The new server gets this file in the next part.

   - **You should see:** after the line with `findmnt` the name `/dev/vdb`, and in both files the same two lines.
   - **Otherwise:** if `findmnt` names another disk, go back to number 5.

8. **Make the copy** with step 6 there. Leave out its step 7, the timer. Its step 8 is the next part here.

   - **You should see:** a line with `backup-copy: wrote`, then a line with `a restore on another machine needs this line`, and at the end that the copy is good. Store the second line on your computer: open a new file with `nano ~/private/trial-restore.txt`, paste it and save. It is the third of the [four things to keep](#what-you-have-to-keep-outside-the-server).
   - **Otherwise:** `no share is mounted` means that the disk is not mounted, see number 5. Nothing was written then.

The name of a copy is the name of the backup, then 16 characters, then `.sealed`. Do not rename a copy: the 16 characters are the beginning of its checksum, and the restore compares them. A new copy never replaces an older one.

**From now on every deployment of production makes a copy too,** and it stops before the change of the database if the disk is not there.

### The server is gone

With the copy and the four things from [the beginning of this guide](#what-you-have-to-keep-outside-the-server) you bring the website to a new, empty server. [The host is gone](../operations.md#the-host-is-gone) has the steps for a real one. In the trial the same machine plays both parts. You put it back to its empty state and begin again.

**What is missing afterwards:** everything that was entered after the last copy. **What comes back:** contact requests that were deleted after the last copy. Delete them again.

**Before you begin, look whether you have all of this,** because everything on the trial server will be lost, except the second disk:

| What | Where it is from |
|---|---|
| the copy on the second disk, and the line for the restore in `~/private/trial-restore.txt` | the part before, number 8 |
| `~/private/acme-prod.env` with the two lines for the copy | the part before, number 7 |
| `~/private/trial-backup.key` | the part before, number 6 |
| `~/private/acme-prod-ci`, the key for deployments | [the first production deployment](#the-first-production-deployment), number 1 |
| the user and the token that may read the test repository | [a machine of its own](#a-machine-of-its-own), number 3. If you have not kept the token, make a new one |
| the `<commit>` and the tag that you deployed last | [the update](#an-update-of-production), or the first deployment if you left the update out |

1. Switch the machine off and look at what is there. On your computer:

   ```bash
   virsh -c qemu:///system shutdown trial-server
   virsh -c qemu:///system domstate trial-server
   virsh -c qemu:///system domblklist trial-server
   virsh -c qemu:///system snapshot-list trial-server
   ```

   - **You see:** after the second line "shut off"; repeat it until it says so. **You should see** in the table of the disks `vda` with `trial-server.qcow2` and `vdb` with `trial-backup.qcow2`, and in the table of the snapshots `docker`.
   - **Otherwise:** without the snapshot `docker` type `clean` in number 2, and repeat steps 2 and 3 of section 7 afterwards. If another disk stands behind `vdb`, stop.

2. Go back to the empty server and connect the disk again, one line at a time and in the same terminal window (**Not tried** in this form: we typed the path and gave no serial number):

   ```bash
   backup_disk=$(virsh -c qemu:///system vol-path --pool images trial-backup.qcow2); echo "$backup_disk"
   virsh -c qemu:///system detach-disk trial-server vdb --config
   virsh -c qemu:///system snapshot-revert trial-server docker
   virsh -c qemu:///system attach-disk trial-server "${backup_disk:?}" vdb --driver qemu --subdriver qcow2 --serial trial-backup --config
   virsh -c qemu:///system domblklist trial-server
   virsh -c qemu:///system start trial-server
   ```

   - **You see:** a message after each line; the table before the last one shows `vdb` with the path from the first line. At the end you have an empty server and the disk with the copy.
   - **Otherwise:** if a line reports an error, do not type the next one. If you cannot sign in at the end, see [If the address has changed](#if-the-address-has-changed).

   It is still the same machine, so it has the same fingerprint as before. A really new server has a new one: take it from the console or the menu of the provider before you sign in.

3. Prepare the empty server for production, in this order:

   - Look with `domifaddr` whether it has its address from before, because the settings file names it. If not, read [If the address has changed](#if-the-address-has-changed) before you go on.
   - Type the line for [the name](#a-name-for-the-website) and start [the stand-in for the mail provider](#a-stand-in-for-the-mail-provider) again.
   - Follow steps 1 to 9 of the [host set-up](../deploy-host-setup.md), with the differences from number 1 of [the first production deployment](#the-first-production-deployment). In step 8 leave out the line with `ssh-keygen`, because you have the key already.
   - Mount the disk as in number 5 of the part above, and **leave out number 4, the one with `mkfs.ext4`**. It would delete your copy.

   - **You should see:** in the test of step 9 the line `bound env=prod stack=acme-prod`, and after the line with `findmnt` the name `/dev/vdb`.
   - **Otherwise:** do not go on before both are right. `sudo ls /mnt/backup/acme-prod` has to show the copy, a name that ends with `.sealed`.

4. Now follow [The host is gone](../operations.md#the-host-is-gone) on the trial server, its steps 3, 4 and 5. Its step 1 is for the pipeline, which you do not have, and you have just done its step 2. In its step 3 write the tag that you deployed last instead of `<tag of step 1>`, and the `https` address of your test repository, the one in `prod.conf`, instead of `<address of the repository>`. For its step 4 open `~/private/trial-restore.txt` on your computer: it has the line with the name and the checksum of the copy.

   The command then asks for the private key. Nobody has to see it. On a Mac type `pbcopy < ~/private/trial-backup.key`, which copies it without showing it, paste it into the terminal of the trial server and press Enter. The terminal shows nothing while you paste; that is right. Afterwards empty the clipboard with `pbcopy < /dev/null`. On a Linux computer open the file in an editor, copy its only line, and close the editor again. (**Not tried** in this form.)

   - **You see:** after the restore `restore: OK`.
   - **Otherwise:** if the restore refuses the checksum, this is not the copy that belongs to your line. Compare the name in the line with the names on the disk, and do not go on with a copy that you cannot explain.

5. Its step 6 is for the pipeline. Send the line of the deployment yourself instead, from your computer, with the commit and the tag that you deployed last:

   ```bash
   ssh -o UserKnownHostsFile=~/.ssh/trial_hosts -i ~/private/acme-prod-ci deploy-acme-prod@<vm-address> "deploy prod <commit> <tag>"
   ```

   - **You see:** at the end `Deployed` with your commit.
   - **Otherwise:** see [section 10](#a-request-is-refused).

6. Do its step 7. Leave out step 8, the timer.

   - **You see:** your website with its pictures, accounts and contact requests. The old passwords work.
   - **Otherwise:** if something is missing that was there before the copy, keep the disk as it is and read the output of the restore once more.

In our run it took about ten minutes from an empty server to the first page, with prepared lines. By hand it takes longer. Since then the copies have longer names, and the restore asks for the checksum. In this form the whole way is **not tried** yet.

### What you cannot practise here

In a real project nobody types these lines. There a person approves the tag on the Git server, and the pipeline sends it. The pipeline cannot reach the trial server. You cannot practise a public address with its certificate either, because nobody outside can reach the trial server. [Put a build-out into production](../go-live.md) has both, and everything else that belongs to a real start. A *build-out* is a website made with basic.

## 14. Go back to a snapshot

**Everything that happened on the machine since the snapshot is lost.** The first line switches the machine off, as `destroy` did in section 6. On your computer:

```bash
virsh -c qemu:///system destroy trial-server
virsh -c qemu:///system snapshot-revert trial-server clean
virsh -c qemu:///system start trial-server
```

- **You see:** one message for each line: destroyed, reverted, started. After about half a minute you can sign in again. We had put a file on the machine before; afterwards it was gone.
- **Otherwise:** "domain is not running" after the first line only means that the machine was already off. Go on with the second line. "Session open refused" when you sign in means that it is still starting. If you still cannot sign in after a minute, read [If the address has changed](#if-the-address-has-changed).

For another snapshot type its name instead of `clean`. We also went back to `docker` like this.

**If you have added the second disk from [section 13](#now-make-the-copy-on-another-machine):**

- **Before you take a snapshot** switch the machine off and detach the disk with `virsh -c qemu:///system detach-disk trial-server vdb --config`. Otherwise there is an error about the disk `vdb`, and no snapshot is taken.
- **Look for the new snapshot in the table before you go back to another one.** We once did not, and the state that we wanted to keep was lost.
- **After you have gone back** the disk is no longer connected. What is on it stays. While the machine is off, connect it again with the first line of number 2 under [The server is gone](#the-server-is-gone) and the line there that contains `attach-disk`.

### If the address has changed

This should not happen, because you reserved the address in [section 4](#reserve-the-address). If you cannot sign in, look at it. On your computer:

```bash
virsh -c qemu:///system domifaddr trial-server
cat ~/trial-server/reservation.xml
virsh -c qemu:///system net-dumpxml default | grep '<host '
```

- **You should see:** the same address three times, and the line from the file again in the last output. Then the address is right, and the reason lies somewhere else.
- **Otherwise:**
  - If the first line shows no `ipv4`, the server is still starting. Wait 30 seconds and repeat.
  - If the first line shows another address although the reservation is there, switch the server off and on ([section 15](#15-switch-it-off-and-on)).
  - If the reservation is missing in the last output, look as in section 4 whether another machine has the address now. If none has it, make the reservation again and switch the server off and on.
  - **If another machine has the address, stop.** Do not give it to the trial server by hand: two machines with one address get in each other's way, and your passwords could reach the wrong one. Remove the trial server, with the part [The machine](#the-machine) of section 16 alone, and begin again with section 2.

## 15. Switch it off and on

The trial server uses memory as long as it runs, so switch it off when you take a break. It does not start on its own when you restart your computer. On your computer:

```bash
virsh -c qemu:///system shutdown trial-server
virsh -c qemu:///system list --all
```

- **You see:** after a few seconds the table shows `trial-server` as "shut off". Repeat the second line if it still says "running".
- **Otherwise:** if it hangs for more than a minute, use `virsh -c qemu:///system destroy trial-server`.

To switch it on again:

```bash
virsh -c qemu:///system start trial-server
```

- **You see:** a message that `trial-server` started. The websites on it come back on their own about 20 seconds later.
- **Otherwise:** "already active" means that it is running. If a website does not come back, see [The power goes out](#the-power-goes-out).

## 16. Remove everything

**Not tried:** our own trial server still stands, because we need it for another exercise. So nobody has run the lines of this section yet, and you compare each result with what you should see. Only one part we know: after a token was withdrawn, the server could no longer fetch a new version, and the website kept running.

**Remove only what this guide has made.** Each part shows you first what is there. If you see something that you do not know, stop: leave it where it is and find out whose it is. **If you took another name anywhere in this guide, type it in every line of this section,** for the machine, the disks, the folders, the files, the keys, the branch and the tags. The name that is printed here then belongs to something else.

Remove things in this order. The passwords and tokens come first, because then nothing that is still lying around can be used.

### On your Git server

1. Withdraw every token that you made for the trial server.
2. Delete the user that you made for these tokens.
3. Delete the test repository. Read its name twice before you confirm: there is no way back.

- **You should see:** no token and no user of the trial in the lists, and "not found" at the address of the repository.
- **Otherwise:** what is still in a list was not confirmed. Do it again. If you are not sure whether a token belongs to the trial, look at its name and the day on which it was made. Leave it if you still do not know. If the page of the repository still opens, compare its name with the one from section 7 before you try again.

### The machine

This deletes the machine, its disks and all its snapshots for good. If you want to keep something from the server, copy it first.

1. **Look at what will go.** On your computer:

   ```bash
   virsh -c qemu:///system domblklist trial-server
   virsh -c qemu:///system snapshot-list trial-server
   virsh -c qemu:///system vol-list images
   virsh -c qemu:///system net-dumpxml default | grep '<host '
   ls -A ~/trial-server
   ```

   - **You should see:** in the first table `vda` with a path that ends with `/trial-server.qcow2`, and `vdb` with `/trial-backup.qcow2` if you have connected the second disk; a line `sda` with nothing behind it is normal. In the second table only snapshots that you have taken. In the third `trial-server.qcow2`, `trial-backup.qcow2` if you have made it, and perhaps others that are not yours to touch. Then the line of the reservation with `<vm-address>`, perhaps beside others. In the folder `SHA256SUMS`, `SHA256SUMS.gpg`, `fingerprint.txt`, `keys.txt`, `reservation.xml`, `ubuntu-26.04-server-cloudimg-amd64.img` and `user-data`.
   - **Otherwise:** **Stop if the machine has another disk, or if you do not know a snapshot.** Then this is not the machine that you have made, or somebody else uses it too. "Failed to get domain" means that there is no machine with this name. Then leave out number 2.

2. **Remove the machine.** The disks stay for the moment. Type the name that you gave it in section 2, and read it in each line before you press Enter:

   ```bash
   virsh -c qemu:///system destroy trial-server
   virsh -c qemu:///system undefine trial-server --snapshots-metadata
   ```

   - **You should see:** a message that the machine is destroyed, which means switched off, and one that it is undefined, which means forgotten by libvirt.
   - **Otherwise:** "Domain is not running" after the first line only means that the machine was already off. If the second line complains about `nvram`, nothing was removed yet. Repeat it with `--nvram` at the end; that also removes the small file with the start settings of this machine.

3. **Give the address back.** The file from section 4 names exactly the line that you added. Look at it once more:

   ```bash
   cat ~/trial-server/reservation.xml
   ```

   - **You should see:** the same line as in number 1, with `<vm-address>`.
   - **Otherwise:** if number 1 showed no such line, there is no reservation. Leave out the next block.

   ```bash
   virsh -c qemu:///system net-update default delete ip-dhcp-host ~/trial-server/reservation.xml --live --config
   virsh -c qemu:///system net-dumpxml default | grep '<host '
   ```

   - **You should see:** a message that the network `default` was updated. After it this line is gone, and all others are still there.
   - **Otherwise:** a message that no matching entry was found means that it is gone already. Nothing was changed. Never remove a line that is not in the file.

4. **Remove its disks,** one by one and by name. Type the names that you made; number 1 showed them. Leave out the second line if you have not made the second disk:

   ```bash
   virsh -c qemu:///system vol-delete --pool images trial-server.qcow2
   virsh -c qemu:///system vol-delete --pool images trial-backup.qcow2
   ```

   - **You should see:** for each line a message that the volume was deleted.
   - **Otherwise:** "Storage volume not found" means that there is no disk with this name, so there is nothing to do. With any other message the disk is still there; repeat the line when number 2 is done.

5. **Remove the files,** also by name, and then the empty folder. Type the folder that you made in section 2:

   ```bash
   cd ~
   rm ~/trial-server/ubuntu-26.04-server-cloudimg-amd64.img ~/trial-server/SHA256SUMS ~/trial-server/SHA256SUMS.gpg ~/trial-server/fingerprint.txt ~/trial-server/keys.txt ~/trial-server/reservation.xml ~/trial-server/user-data
   rmdir ~/trial-server
   ```

   - **You should see:** nothing.
   - **Otherwise:** `rmdir` removes only an empty folder. "Directory not empty" means that something is left; `ls -A ~/trial-server` shows it. `base.qcow2` is from section 4, and you can remove it with `rm ~/trial-server/base.qcow2`. `gnupg` is the folder from section 2; the lines at the end of that section remove it. Anything else does not come from this guide: move it to another place, and repeat the last line.

The storage pool, the network and the programs stay, also if you have set them up with section 1, because other machines may use them.

### On the computer from which you deployed

If you worked from a Mac, these things are on it.

1. Look first which files are there. If you used another folder than `~/private`, type that one, here and in number 2:

   ```bash
   ls -l ~/private
   ```

   - **You should see:** `acme-dev.env`, `acme-ci` and `acme-ci.pub`. If you went that far, also `acme-stage.env`, `acme-prod.env`, `acme-prod-ci`, `acme-prod-ci.pub`, `trial-backup.key` and `trial-restore.txt`. The date of each is a day of your trial.
   - **Otherwise:** **a file that is older than your trial is not from this guide. Leave it,** also if it has one of these names. Leave every file with another name as well, for example `acme-backup.key`: without its key a real copy can never be read again.

2. Remove them, one line at a time, and only the ones that you have just recognised. The first three hold passwords, the next four are the keys for deployments, and the last two are the key of the copy and the line for the restore from section 13:

   ```bash
   rm ~/private/acme-dev.env
   rm ~/private/acme-stage.env
   rm ~/private/acme-prod.env
   rm ~/private/acme-ci
   rm ~/private/acme-ci.pub
   rm ~/private/acme-prod-ci
   rm ~/private/acme-prod-ci.pub
   rm ~/private/trial-backup.key
   rm ~/private/trial-restore.txt
   ```

   - **You should see:** nothing. **Keep your own SSH key** from section 3, because you use it for other things too. If the folder `~/private` was new for the trial, `rmdir ~/private` removes it; it does so only when the folder is empty.
   - **Otherwise:** "No such file or directory" means that you did not make this file, or that it is on another computer, the one from which you sent the deployments.

3. What `ssh` remembers about the trial server, on every computer from which you signed in to it. It is all in the file that you made in section 5:

   ```bash
   cat ~/.ssh/trial_hosts
   ```

   - **You should see:** a few lines. On a Mac they begin with `<vm-address>`. On Ubuntu they begin with `|1|`, because `ssh` hides the addresses there.
   - **Otherwise:** if the address or the name of another server is in it, do not delete the file. "No such file or directory" means that you did not sign in from this computer.

   ```bash
   rm ~/.ssh/trial_hosts
   ```

   - **You should see:** nothing. There is nothing to do in your own file `~/.ssh/known_hosts`: the trial did not use it. If it has an entry with this address, that one is from another machine, or you left out the `-o` once. It does no harm; leave it.
   - **Otherwise:** if you took another name in section 5, type that one.

4. The browser of the trial, on the computer at which you sat. Close its window first, then look into its folder:

   ```bash
   ls -A ~/trial-browser
   ```

   - **You should see:** files and folders of the browser: with Chrome among them `Default` and `Local State`, with Firefox `prefs.js` and `places.sqlite`.
   - **Otherwise:** if there is something else in it, do not type the next line. Look first whether you made this folder in section 8.

   Then delete the folder that you made in section 8:

   ```bash
   rm -r ~/trial-browser
   ```

   - **You should see:** nothing. The certificates, the sign-ins and the settings of dev, stage and production were all in this folder.
   - **Otherwise:** a message about a file that is in use means that the window is still open. Close it and repeat the line.

5. The branch from section 9, in the folder of your website. These lines show whether something is unfinished, and what is only on this branch:

   ```bash
   git status --short
   git log --oneline origin/develop..trial-release
   ```

   - **You should see:** nothing after the first line, and after the second only versions that you have made for the trial, such as "A line for the trial".
   - **Otherwise:** if there is anything else, stop here. Unfinished changes would move to your branch, and the next lines would delete the versions.

   Then leave the branch and delete it:

   ```bash
   git switch <your-branch>
   git branch -D trial-release
   ```

   `<your-branch>` is the one that you wrote down in section 9.

   - **You should see:** that you are on your branch again, and that the branch of the trial was deleted.
   - **Otherwise:** "Cannot delete branch" means that you are still on it: the first line did not work.

   If you made the folder `basic-starter` in section 7, or one with another name in its place, delete that one as well.

6. The tags from sections 12 and 13, in the same folder. You looked before that their names were free, and they should have left your folder already. One that is still there could reach your real project later. Type the names that you made:

   ```bash
   git tag -n -l v9.0.0 site-v9.0.0 site-v9.1.0
   ```

   - **You should see:** nothing.
   - **Otherwise:** a tag that you made in the trial, with the text that you gave it, for example "Trial 9.0.0", goes with `git tag -d` and its name. Leave every other one.

7. The entries in your password manager whose names begin with `trial-server`: the passwords of the first accounts, the tokens, the line for the restore, and copies of the settings file and of `trial-backup.key`.

   - **You should see:** no entry that begins like this any more.
   - **Otherwise:** leave every entry of which you do not know that you made it for the trial.

8. Close all terminal windows of the trial: the ones with the tunnels, and the one in which you made the settings for production, because it still points to them.

### The proof that nothing is left

On the computer where the machine was:

```bash
virsh -c qemu:///system list --all
virsh -c qemu:///system vol-list images
virsh -c qemu:///system net-dumpxml default | grep '<host '
ls ~/trial-server
```

- **You should see:** nothing with the names that you made: no `trial-server` in the first table, no `trial-server.qcow2` and no `trial-backup.qcow2` in the second, no line with `<vm-address>` after the third command, and "No such file or directory" for the folder.
- **Otherwise:** what is still there names the number to repeat under [The machine](#the-machine): number 2 for the machine, number 3 for the reservation, number 4 for a disk, number 5 for the folder. Other machines, disks and reservations are not from this guide.

On every computer that you used for the trial, the Linux computer as well as a second one:

```bash
ls ~/private
ls -d ~/trial-browser ~/.ssh/trial_hosts
```

- **You should see:** no file of the trial in the first list, and "No such file or directory" for the folder of the browser and for the file of `ssh`.
- **Otherwise:** what is left goes with the part above: a file in `~/private` with number 2, after the look in number 1, the file of `ssh` with number 3, the folder of the browser with number 4.

In the folder of your website:

```bash
git branch --list trial-release
git tag -l v9.0.0 site-v9.0.0 site-v9.1.0
```

- **You should see:** nothing.
- **Otherwise:** repeat number 5 for the branch and number 6 for a tag.

This proof looks only for what the guide has made. If you meet the address of the trial server or the name `rehearsal.test` anywhere else, for example in your own `~/.ssh/known_hosts` or in the hosts file of your computer, it is not from this guide. Leave it.

The programs of section 1 stay installed. They do no harm, and you need them for the next trial. On your Git server look once more at the lists from the beginning of this section.

## From a second computer

You can sit at another computer, for example a Mac, and use the Linux computer from there. This is how we did it. You need to be able to sign in to the Linux computer with `ssh` and a key. This guide does not explain how to set that up.

- **Before section 3:** the public key of the second computer has to be in the file `~/.ssh/authorized_keys` on the Linux computer. If you sign in there with this key, it already is. Section 3 then gives it to the trial server as well.
- **Commands that begin with `virsh`, and everything in sections 1 to 6,** are typed on the Linux computer: sign in to it with `ssh <you>@<linux-computer>` first. `<you>` is your account there, `<linux-computer>` its name or address. The one exception is the sign-in in section 5, which you type on the second computer.
- **Commands with `git`, and the lines that begin with `ssh -i`,** are typed on the computer that has the folder of your website, here the Mac.
- **Signing in to the trial server** works in one step from the second computer:

  ```bash
  ssh -o UserKnownHostsFile=~/.ssh/trial_hosts -J <you>@<linux-computer> ops@<vm-address>
  ```

  - **You see:** the line that begins with `ops@trial-server`.
  - **Otherwise:** "Permission denied" names the computer that has refused you. If it is the Linux computer, sign in to it alone first. If it is the trial server, see section 5.

  `-J` means "jump": the connection goes through the Linux computer, because only that one reaches the trial server. The first `ssh` line of the trial asks whether you trust the trial server. Paste its fingerprint as in section 5; `ssh <you>@<linux-computer> cat trial-server/fingerprint.txt` shows it, over a connection that you know already. Never type `yes` only because the line has a jump in it: the Linux computer passes everything on and does not check who answers behind it. The `-o UserKnownHostsFile=…` counts only for the trial server. Put the same `-J <you>@<linux-computer>` after `ssh` in every other line that ends at the trial server.

## What is different on a real server

A rented server already has Linux and an address on the internet, and the provider tells you how to sign in. Compare the fingerprint there as well before the first sign-in: many providers show it in their menu or on the console of the server. You can skip sections 1 to 6. Many providers offer snapshots in their own menu. From section 7 on the steps are the same, with one difference: visitors can reach that server, so work through [Put a build-out into production](../go-live.md) and [say who gets the mail](#before-the-first-visitor-say-who-gets-the-mail) before you let them in.
