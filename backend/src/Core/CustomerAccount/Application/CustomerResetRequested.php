<?php

declare(strict_types=1);

namespace App\Core\CustomerAccount\Application;

use Symfony\Component\DependencyInjection\Attribute\Exclude;

/**
 * Queue message on the transport `async`: somebody asked for a new password of a customer (plan 31, R-31-56). It is
 * queued for every address, known or not, with the id of an account or the id that never exists. It holds no address,
 * only the keyed hash the limits use, so that the worker can tell whether the account still has the address.
 */
#[Exclude]
final readonly class CustomerResetRequested
{
    public const string NO_ACCOUNT = '00000000-0000-0000-0000-000000000000';

    /**
     * @param string $requestId    becomes the id of the link, so a message that is delivered again is recognised
     * @param string $addressKey   the keyed hash of the address somebody asked for
     * @param int    $requestedAt  Unix time; an old request is not worth a mail any more
     * @param ?int   $noticeWindow the start of the day window when the free requests of the address are used up
     */
    public function __construct(public string $requestId, public string $accountId, public string $addressKey, public int $requestedAt, public ?int $noticeWindow)
    {
    }
}
