<?php

declare(strict_types=1);

namespace App\Core\Identity\Application;

use Symfony\Component\DependencyInjection\Attribute\AutoconfigureTag;
use Symfony\Component\Security\Core\User\UserInterface;

/**
 * A kind of signed-in principal that holds actions without a staff profile (plan 31, R-31-13): the customer account.
 * `ActionVoter` stays the one voter of the action catalog and asks these sources for every principal that is no staff
 * account; a source answers only for its own kind of principal.
 */
#[AutoconfigureTag(self::TAG)]
interface PrincipalActions
{
    public const string TAG = 'app.principal_actions';

    /** The name of this kind of principal in the permission dump, for example "customer account". */
    public function principal(): string;

    /** @return list<string> every action a principal of this kind can hold */
    public function declared(): array;

    /** @return list<string>|null the actions this principal holds now; null when it is not of this kind */
    public function actionsOf(UserInterface $principal): ?array;
}
