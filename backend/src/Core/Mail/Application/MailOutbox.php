<?php

declare(strict_types=1);

namespace App\Core\Mail\Application;

interface MailOutbox
{
    /** @param array{page:int,limit:int,kind:?string,view?:string,sending:?string,filing:?string,from:?\DateTimeImmutable,to:?\DateTimeImmutable,q:?string} $filter
     * @return array{items:list<array<string,mixed>>,total:int,page:int,pages:int,counts:array<string,int>}
     */
    public function list(array $filter, string $scope): array;

    /** @return array{items:list<array{name:?string,address?:string,recipientRole?:string}>,total:int,page:int,pages:int}|null */
    public function recipients(string $id, int $page, int $limit): ?array;

    /** @return array<string,mixed>|null */
    public function detail(string $id, string $scope): ?array;
}
