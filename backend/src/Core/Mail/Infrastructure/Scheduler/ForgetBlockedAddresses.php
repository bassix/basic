<?php

declare(strict_types=1);

namespace App\Core\Mail\Infrastructure\Scheduler;

use App\Core\Mail\Application\ForgetMailRecords;
use App\Core\Mail\Application\MailLeftovers;
use App\Core\Mail\Application\MailSuppressions;
use App\Core\Mail\Application\NameBlockedAddresses;
use App\Core\Mail\Application\SweepLeftovers;
use Symfony\Component\Scheduler\Attribute\AsPeriodicTask;

/** Takes the address out of every block that has no reason to name it any more, also out of a lifted one (#2827). No entry goes. */
#[AsPeriodicTask(frequency: '1 day', schedule: 'default')]
final readonly class ForgetBlockedAddresses implements MailLeftovers
{
    private const int BATCH_SIZE = 500;

    public function __construct(private MailSuppressions $blocks, private NameBlockedAddresses $names, private ForgetMailRecords $mails, private SweepLeftovers $sweep)
    {
    }

    public function __invoke(): void
    {
        $blocks = $this->blocks->named();
        $forget = [];

        foreach (array_chunk(array_values(array_unique($blocks)), self::BATCH_SIZE) as $addresses) {
            array_push($forget, ...$this->names->withoutReason($addresses));
        }
        // By the id of the block: an address has no place in a log.
        $this->sweep->each('blocked address', array_map(strval(...), array_keys(array_intersect($blocks, $forget))), function (string $id) use ($blocks): void {
            $this->blocks->unlinkLifted($blocks[$id]);
            $this->mails->forgetAddressesWithoutReason([$blocks[$id]]);
        });
    }
}
