<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Identity\Application\Invitations;
use App\Core\Identity\Application\LinkTokens;
use App\Core\Identity\Application\Users;
use App\Core\Identity\Domain\Invitation;
use App\Core\Identity\Domain\LinkPurpose;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Shared\Domain\EmailAddress;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Uid\Uuid;

/**
 * Invited (`pending`) accounts with an open invitation for functional tests, built through the domain and the ports the
 * admin's invitation flow uses; the raw token is returned as the link would carry it. Creating invitations through the
 * API is the admin's job (R-32-31 steps 1 to 4).
 */
trait InvitedAccounts
{
    /**
     * @param non-empty-list<Profile> $profiles
     *
     * @return array{string, string} the account id and the raw link token
     */
    private static function invite(string $email, array $profiles = [Profile::Editorial], LinkPurpose $purpose = LinkPurpose::Invite): array
    {
        $container = self::getContainer();
        $now = new FixedClock()->now();
        $user = User::pending(Uuid::v7()->toRfc4122(), EmailAddress::fromString($email), $profiles, null, 'de', $now);
        $container->get(Users::class)->add($user);
        // A token of another purpose stands for a reset link offered to the invitation endpoint (purpose swap, R-95-35).
        $token = $container->get(LinkTokens::class)->issue($purpose, $now);
        $container->get(Invitations::class)->add(Invitation::issue(Uuid::v7()->toRfc4122(), $user, $token->hash, $now->modify('+48 hours'), null, $now));
        $em = $container->get(EntityManagerInterface::class);
        $em->flush();
        $em->clear();

        return [$user->id, $token->raw];
    }
}
