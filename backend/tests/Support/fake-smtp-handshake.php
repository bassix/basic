<?php

declare(strict_types=1);

$authFail = 'auth-fail' === ($argv[1] ?? '');
$authOk = 'auth-ok' === ($argv[1] ?? '');
$tls = 'self-signed-tls' === ($argv[1] ?? '');
$captureData = 'capture-data' === ($argv[1] ?? '');
$capturePath = $captureData && \is_string($argv[2] ?? null) ? $argv[2] : null;

if ($captureData && (null === $capturePath || !\is_file($capturePath))) {
    exit(3);
}
$context = stream_context_create();

if ($tls) {
    $key = openssl_pkey_new(['private_key_bits' => 2048]);
    $request = false === $key ? false : openssl_csr_new(['commonName' => 'localhost'], $key);
    $certificate = !$request instanceof OpenSSLCertificateSigningRequest || false === $key ? false : openssl_csr_sign($request, null, $key, 1);

    if (false === $key || false === $certificate || !openssl_pkey_export($key, $privateKey) || !openssl_x509_export($certificate, $certificatePem)) {
        exit(3);
    }
    $certificateFile = tempnam(sys_get_temp_dir(), 'basic-smtp-tls-');

    if (false === $certificateFile) {
        exit(3);
    }
    chmod($certificateFile, 0600);
    file_put_contents($certificateFile, $certificatePem . $privateKey);
    register_shutdown_function(static function () use ($certificateFile): void { unlink($certificateFile); });
    stream_context_set_option($context, 'ssl', 'local_cert', $certificateFile);
}
$server = stream_socket_server('tcp://127.0.0.1:0', $errno, $error, STREAM_SERVER_BIND|STREAM_SERVER_LISTEN, $context);

if (false === $server) {
    exit(1);
}
$address = (string) stream_socket_get_name($server, false);
fwrite(STDOUT, 'PORT=' . substr($address, (int) strrpos($address, ':') + 1) . "\n");
fflush(STDOUT);
$client = stream_socket_accept($server, 10);

if (false === $client) {
    exit(2);
}

if ($tls && true !== @stream_socket_enable_crypto($client, true, STREAM_CRYPTO_METHOD_TLS_SERVER)) {
    fclose($client);
    fclose($server);
    fwrite(STDOUT, "TLS=failed\nCOMMANDS=\n");

    exit(0);
}
fwrite($client, "220 local test server\r\n");
$commands = [];
$inData = false;
$captured = '';

while (false !== ($line = fgets($client))) {
    if ($inData) {
        if (".\r\n" === $line) {
            $saved = \is_string($capturePath) && \strlen($captured) === @file_put_contents($capturePath, $captured, LOCK_EX);
            fwrite($client, $saved ? "250 Accepted\r\n" : "451 Capture unavailable\r\n");
            $inData = false;

            continue;
        }
        $captured .= str_starts_with($line, '..') ? substr($line, 1) : $line;

        continue;
    }
    $rawCommand = strtok($line, " \r\n");
    $command = strtoupper(false === $rawCommand ? '' : $rawCommand);
    $commands[] = $command;

    if ('EHLO' === $command) {
        fwrite($client, $authFail || $authOk ? "250-local\r\n250-AUTH PLAIN\r\n250 8BITMIME\r\n" : "250-local\r\n250 8BITMIME\r\n");
    } elseif ('AUTH' === $command && $authFail) {
        fwrite($client, "535 Authentication failed\r\n");
    } elseif ('AUTH' === $command && $authOk) {
        fwrite($client, "235 Authentication succeeded\r\n");
    } elseif ('DATA' === $command && $captureData) {
        $inData = true;
        fwrite($client, "354 End data with <CRLF>.<CRLF>\r\n");
    } elseif ('QUIT' === $command) {
        fwrite($client, "221 Bye\r\n");

        break;
    } else {
        fwrite($client, "250 OK\r\n");
    }
}
fclose($client);
fclose($server);
fwrite(STDOUT, 'COMMANDS=' . implode(',', $commands) . "\n");
