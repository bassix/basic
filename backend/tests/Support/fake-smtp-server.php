<?php

declare(strict_types=1);

// A one-shot SMTP server for the worker tests (FakeSmtpServer): prints its port, accepts one session that takes the
// message, answers QUIT, then greets the next connection with 554 and exits. Nothing is stored or sent anywhere.
$server = stream_socket_server('tcp://127.0.0.1:0', $errno, $errstr);

if (false === $server) {
    fwrite(\STDERR, "fake-smtp-server: {$errstr}\n");

    exit(1);
}
$name = (string) stream_socket_get_name($server, false);
fwrite(\STDOUT, 'PORT=' . substr($name, (int) strrpos($name, ':') + 1) . "\n");
fflush(\STDOUT);

$client = stream_socket_accept($server, 30);

if (false === $client) {
    exit(2);
}
fwrite($client, "220 fake ESMTP\r\n");
$inData = false;

while (false !== ($line = fgets($client))) {
    if ($inData) {
        if ('.' === rtrim($line, "\r\n")) {
            $inData = false;
            fwrite($client, "250 2.0.0 OK queued\r\n");
        }

        continue;
    }
    $command = strtoupper(substr($line, 0, 4));

    if ('EHLO' === $command || 'HELO' === $command) {
        fwrite($client, "250-fake\r\n250 8BITMIME\r\n");
    } elseif ('DATA' === $command) {
        $inData = true;
        fwrite($client, "354 End data with <CR><LF>.<CR><LF>\r\n");
    } elseif ('QUIT' === $command) {
        fwrite($client, "221 Bye\r\n");

        break;
    } else {
        fwrite($client, "250 OK\r\n");
    }
}
fclose($client);

$next = stream_socket_accept($server, 30);

if (false !== $next) {
    fwrite($next, "554 No SMTP service here\r\n");
    fclose($next);
}
fclose($server);
