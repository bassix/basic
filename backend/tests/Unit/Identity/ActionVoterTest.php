<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Application\Account;
use App\Core\Identity\Application\CorePermissionCatalog;
use App\Core\Identity\Presentation\Security\ActionVoter;
use App\Core\Identity\Presentation\Security\StaffUser;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Security\Core\Authentication\Token\NullToken;
use Symfony\Component\Security\Core\Authentication\Token\UsernamePasswordToken;
use Symfony\Component\Security\Core\Authorization\Voter\VoterInterface;
use Symfony\Component\Security\Core\User\InMemoryUser;

/** R-95-35a: status `active`, catalogued profile/action pairs only, default deny. */
#[Group('critical')]
final class ActionVoterTest extends TestCase
{
    private const array ACTIONS = [
        'media.read', 'media.update', 'media.delete',
        'blog.read', 'blog.write', 'blog.publish', 'blog.delete',
        'me.read', 'me.update', 'me.password',
        'users.read', 'users.invite', 'users.profiles', 'users.deactivate', 'users.delete', 'users.revoke',
        'operator.read', 'operator.write',
        'settings.identity.read', 'settings.identity.write', 'settings.security.read', 'settings.security.write',
        'settings.content.read', 'settings.content.write',
        'contact.read', 'contact.reply', 'contact.status', 'contact.delete', 'contact.release',
        'media.upload',
        'mail.outbox.read', 'mail.outbox.manage', 'mail.status.read.editorial', 'mail.status.read.service',
        // Not in the v0.3.0 catalog: locked for every profile until their rows exist.
        'news.read',
    ];

    /** What each profile may do, written out independently of the catalog class. */
    private const array GRANTED = [
        'ROLE_ADMIN' => [
            'media.read', 'media.update', 'media.delete',
            'blog.read', 'blog.write', 'blog.publish', 'blog.delete',
            'me.read', 'me.update', 'me.password',
            'users.read', 'users.invite', 'users.profiles', 'users.deactivate', 'users.delete', 'users.revoke',
            'operator.read', 'operator.write',
            'settings.identity.read', 'settings.identity.write', 'settings.security.read', 'settings.security.write',
            'settings.content.read', 'settings.content.write',
            'contact.read', 'contact.reply', 'contact.status', 'contact.delete', 'contact.release',
            'media.upload',
            'mail.outbox.read', 'mail.outbox.manage', 'mail.status.read.editorial', 'mail.status.read.service',
        ],
        'ROLE_EDITORIAL' => ['media.read', 'media.upload', 'media.update', 'media.delete', 'blog.read', 'blog.write', 'blog.publish', 'blog.delete', 'me.read', 'me.update', 'me.password', 'mail.outbox.read', 'mail.status.read.editorial'],
        'ROLE_CONTACT'   => ['me.read', 'me.update', 'me.password', 'contact.read', 'contact.reply', 'contact.status', 'mail.outbox.read', 'mail.status.read.service'],
    ];

    /** @return iterable<string, array{string, string, int}> */
    public static function pairs(): iterable
    {
        foreach (self::GRANTED as $profile => $granted) {
            foreach (self::ACTIONS as $action) {
                yield $profile . ' ' . $action => [$profile, $action, \in_array($action, $granted, true) ? VoterInterface::ACCESS_GRANTED : VoterInterface::ACCESS_DENIED];
            }
        }
    }

    #[DataProvider('pairs')]
    public function testAnActiveProfileHoldsExactlyItsCatalogRow(string $profile, string $action, int $expected): void
    {
        self::assertSame($expected, $this->vote($this->staff([$profile], true), $action));
    }

    public function testCombinedProfilesHoldTheUnion(): void
    {
        $user = $this->staff(['ROLE_EDITORIAL', 'ROLE_CONTACT'], true);

        self::assertSame(VoterInterface::ACCESS_GRANTED, $this->vote($user, 'contact.status'));
        self::assertSame(VoterInterface::ACCESS_DENIED, $this->vote($user, 'contact.release'));
    }

    public function testAnAccountThatIsNotActiveIsDeniedEvenWithAValidSessionObject(): void
    {
        // Account::of() maps `pending` and `deactivated` to active = false.
        $user = $this->staff(['ROLE_ADMIN'], false);

        foreach (self::GRANTED['ROLE_ADMIN'] as $action) {
            self::assertSame(VoterInterface::ACCESS_DENIED, $this->vote($user, $action), $action);
        }
    }

    public function testNoStaffUserNoGrant(): void
    {
        $voter = new ActionVoter(new CorePermissionCatalog());

        self::assertSame(VoterInterface::ACCESS_DENIED, $voter->vote(new NullToken(), null, ['me.read']));
        self::assertSame(VoterInterface::ACCESS_DENIED, $voter->vote(new UsernamePasswordToken(new InMemoryUser('x', null, ['ROLE_ADMIN']), 'staff', ['ROLE_ADMIN']), null, ['me.read']));
        self::assertSame(VoterInterface::ACCESS_DENIED, $this->vote($this->staff(['ROLE_SUPERUSER'], true), 'me.read'), 'A role that is no profile grants nothing.');
    }

    public function testAttributesThatAreNoActionAreLeftToOtherVoters(): void
    {
        foreach (['ROLE_ADMIN', 'IS_AUTHENTICATED', 'users', '.read', 'Users.Read'] as $attribute) {
            self::assertSame(VoterInterface::ACCESS_ABSTAIN, $this->vote($this->staff(['ROLE_ADMIN'], true), $attribute), $attribute);
        }
    }

    /** @param list<string> $profiles */
    private function staff(array $profiles, bool $active): StaffUser
    {
        return StaffUser::of(new Account('0193d7a0-0000-7000-8000-000000000001', 'anna@example.org', '', 'de', $profiles, [], 1, $active));
    }

    private function vote(StaffUser $user, string $action): int
    {
        return new ActionVoter(new CorePermissionCatalog())->vote(new UsernamePasswordToken($user, 'staff', $user->getRoles()), null, [$action]);
    }
}
