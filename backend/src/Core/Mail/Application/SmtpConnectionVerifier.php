<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

interface SmtpConnectionVerifier
{
    /** @return array{stages:list<array{name:string,status:string}>,errorCode:?string} */
    public function verify(string $host, int $port, string $encryption, string $username, string $password): array;
}
