<?php

declare(strict_types=1);

// A mail server on the loopback address for ImapSilentServerTest; prints its port. Argument 1 says how it behaves:
// `once`   the first client gets a TLS session and a login, every later one never hears anything in the TLS handshake
// `refuse` no TLS, and every login is refused
// `list`   no TLS; it has the folders that argument 3 names, with commas between them
// `opened` no TLS; after the login it never answers again
// Argument 2: file with certificate and key, for `once`. Argument 4: file that gets a line for each connection and each command.
[, $mode] = $_SERVER['argv'] + [1 => ''];
$server = stream_socket_server('tcp://127.0.0.1:0', $code, $message, STREAM_SERVER_BIND|STREAM_SERVER_LISTEN, stream_context_create(['ssl' => ['local_cert' => $_SERVER['argv'][2] ?? '']]));

if (false === $server) {
    exit(1);
}
echo substr((string) strrchr((string) stream_socket_get_name($server, false), ':'), 1), "\n";
$clients = [];
$record = static fn (string $line): mixed => '' === ($_SERVER['argv'][4] ?? '') ? null : file_put_contents($_SERVER['argv'][4], $line . "\n", FILE_APPEND);

while (is_resource($client = @stream_socket_accept($server, 60))) {
    $clients[] = $client;
    $record('connection');

    if ('once' === $mode && (1 < count($clients) || true !== stream_socket_enable_crypto($client, true, STREAM_CRYPTO_METHOD_TLS_SERVER))) {
        continue;
    }
    fwrite($client, "* OK ready\r\n");

    while (is_string($line = fgets($client))) {
        [$tag, $command] = explode(' ', trim($line), 3) + [1 => ''];
        $record($command);

        if ('opened' === $mode && 'LIST' === $command) {
            continue;
        }
        $folders = 'list' === $mode && 'LIST' === $command ? explode(',', $_SERVER['argv'][3] ?? '') : [];
        fwrite($client, implode('', array_map(static fn (string $name): string => '* LIST (\HasNoChildren) "/" "' . $name . "\"\r\n", $folders)) . match (true) {
            'CAPABILITY' === $command                                          => "* CAPABILITY IMAP4rev1\r\n" . $tag . " OK done\r\n",
            'LOGIN' === $command && 'refuse' === $mode                         => $tag . " NO This mailbox has a new password\r\n",
            'SELECT' === $command                                              => "* 0 EXISTS\r\n* 0 RECENT\r\n* OK [UIDVALIDITY 7] ok\r\n" . $tag . " OK done\r\n",
            'LOGOUT' === $command                                              => "* BYE\r\n" . $tag . " OK done\r\n",
            default                                                            => $tag . " OK done\r\n",
        });
    }
}
