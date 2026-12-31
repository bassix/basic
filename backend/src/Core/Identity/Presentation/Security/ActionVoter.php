<?php

declare(strict_types=1);

namespace App\Core\Identity\Presentation\Security;

use App\Core\Identity\Application\PermissionCatalog;
use App\Core\Identity\Application\PrincipalActions;
use Symfony\Component\DependencyInjection\Attribute\AutowireIterator;
use Symfony\Component\Security\Core\Authentication\Token\TokenInterface;
use Symfony\Component\Security\Core\Authorization\Voter\Vote;
use Symfony\Component\Security\Core\Authorization\Voter\Voter;
use Symfony\Component\Security\Core\User\UserInterface;

/**
 * The one voter of the action catalog (R-32-23a, R-95-35a): it decides every attribute shaped like an action
 * (`area.verb`, `settings.identity.read`). Granted only to an account that is `active` and one of whose
 * profiles carries the action in the catalog; an action the catalog does not know is denied to everybody, so a new area
 * stays locked until its row exists. Object rules beyond the profile are not part of the v0.3.0 catalog. A principal
 * that is no staff account (a customer account) never reaches the catalog: it holds exactly what its `PrincipalActions`
 * source answers, and nothing when no source knows it (R-31-12, R-31-13).
 *
 * @extends Voter<string, mixed>
 */
final class ActionVoter extends Voter
{
    private const string ACTION = '/^[a-z][a-z0-9]*(?:\.[a-z][a-z0-9]*)+$/';

    /** @param iterable<PrincipalActions> $others the principals that hold actions without a staff profile (R-31-13) */
    public function __construct(
        private readonly PermissionCatalog $catalog,
        #[AutowireIterator(PrincipalActions::TAG)]
        private readonly iterable $others = [],
    ) {
    }

    #[\Override]
    public function supportsAttribute(string $attribute): bool
    {
        return 1 === preg_match(self::ACTION, $attribute);
    }

    #[\Override]
    protected function supports(string $attribute, mixed $subject): bool
    {
        return $this->supportsAttribute($attribute);
    }

    #[\Override]
    protected function voteOnAttribute(string $attribute, mixed $subject, TokenInterface $token, ?Vote $vote = null): bool
    {
        $user = $token->getUser();

        if ($user instanceof UserInterface && !$user instanceof AccountIdentity) {
            // Never the catalog: a principal that is no staff account holds no profile (R-31-12).
            return $this->heldByAnother($attribute, $user);
        }

        if (!$user instanceof AccountIdentity || !$user->isActive()) {
            return false;
        }

        try {
            return \in_array($attribute, $this->catalog->actionsFor(...$user->getRoles()), true);
        } catch (\InvalidArgumentException) {
            // A role that is no profile (UnknownProfile) grants nothing.
            return false;
        }
    }

    private function heldByAnother(string $action, UserInterface $principal): bool
    {
        foreach ($this->others as $source) {
            $held = $source->actionsOf($principal);

            if (null !== $held) {
                // Only what the source declares can be held, whatever it answers for one principal.
                return \in_array($action, $held, true) && \in_array($action, $source->declared(), true);
            }
        }

        return false;
    }
}
