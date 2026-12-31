<?php

declare(strict_types=1);

use App\Core\Mail\Infrastructure\Imap\ImapFolderSession;

// Standalone child of ImapFolderCheck: no framework, no database and no secret except the access it reads from standard input.
require __DIR__ . '/../../../../../vendor/autoload.php';

ImapFolderSession::serve(STDIN, STDOUT, $argv[1] ?? '');
