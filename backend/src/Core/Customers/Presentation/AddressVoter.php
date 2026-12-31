<?php

declare(strict_types=1);

namespace App\Core\Customers\Presentation;

use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Security\Core\Authorization\Voter\Vote;
use Symfony\Component\Security\Core\Authorization\Voter\Voter;

/** @extends Voter<string,string> */
final class AddressVoter extends Voter
{
    protected function supports(string $attribute, mixed $subject): bool
    {
        return 'OWN_ADDRESS' === $attribute && is_string($subject);
    }

    protected function voteOnAttribute(string $attribute, mixed $subject, TokenInterface $token, ?Vote $vote = null): bool
    {
        return $token->getUser()?->getUserIdentifier() === $subject && in_array('ROLE_CUSTOMER', $token->getRoleNames(), true);
    }
}
