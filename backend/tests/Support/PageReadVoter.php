<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Identity\Presentation\Security\ActionVoter;
use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Security\Core\Authorization\Voter\Vote;
use Symfony\Component\Security\Core\Authorization\Voter\VoterInterface;

/** A build-out can narrow the catalog vote for a particular page. */
final readonly class PageReadVoter implements VoterInterface
{
    public function __construct(private ActionVoter $catalog, private ContentV4Kernel $kernel)
    {
    }

    public function vote(TokenInterface $token, mixed $subject, array $attributes, ?Vote $vote = null): int
    {
        $decision = $this->catalog->vote($token, $subject, $attributes, $vote);

        if (self::ACCESS_GRANTED === $decision && null !== $this->kernel->deniedPage && $subject === $this->kernel->deniedPage && ['page.read'] === $attributes) {
            return self::ACCESS_DENIED;
        }

        return $decision;
    }
}
