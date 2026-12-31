<?php

declare(strict_types=1);

namespace App\Tests\Unit\Identity;

use App\Core\Identity\Application\CorePermissionCatalog;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\UnknownProfile;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class PermissionCatalogTest extends TestCase
{
    private const array ADMIN = [
        'account.access', 'account.export', 'admin.access',
        'blog.delete', 'blog.publish', 'blog.read', 'blog.write',
        'contact.delete', 'contact.read', 'contact.release', 'contact.reply', 'contact.status',
        'content.language.manage', 'content.publish',
        'customers.delete', 'customers.invite', 'customers.read', 'customers.write',
        'insights.visitors',
        'legal.publish', 'legal.read', 'legal.write',
        'mail.accounts.read', 'mail.accounts.write', 'mail.outbox.manage', 'mail.outbox.read', 'mail.status.read.editorial', 'mail.status.read.service',
        'me.email', 'me.password', 'me.read', 'me.update',
        'media.delete', 'media.publish', 'media.read', 'media.update', 'media.upload',
        'modules.read', 'modules.write',
        'navigation.write',
        'newsletter.campaigns.read', 'newsletter.campaigns.send', 'newsletter.campaigns.write', 'newsletter.erase', 'newsletter.export', 'newsletter.import', 'newsletter.import.confirmed', 'newsletter.subscribers.read', 'newsletter.subscribers.write',
        'operator.read', 'operator.write',
        'settings.content.read', 'settings.content.write', 'settings.identity.read', 'settings.identity.write',
        'settings.security.read', 'settings.security.write',
        'users.deactivate', 'users.delete', 'users.invite', 'users.profiles', 'users.read', 'users.revoke',
    ];

    public function testAdminHoldsEveryActionOfTheRelease(): void
    {
        self::assertSame($this->includingComments(self::ADMIN), new CorePermissionCatalog()->actionsFor(Profile::Admin));
        self::assertSame($this->includingComments(self::ADMIN), new CorePermissionCatalog()->actionsFor('ROLE_ADMIN'));
    }

    public function testContactServiceReadsAndSetsTheStatusOfContactRequestsOnly(): void
    {
        self::assertSame([
            'account.access', 'account.export', 'admin.access',
            'contact.read', 'contact.reply', 'contact.status',
            'mail.outbox.read', 'mail.status.read.service',
            'me.email', 'me.password', 'me.read', 'me.update',
        ], new CorePermissionCatalog()->actionsFor(Profile::Contact));
    }

    public function testEditorialHoldsItsOwnAccountLegalDocumentsAndBlog(): void
    {
        self::assertSame($this->includingComments([
            'account.access', 'account.export', 'admin.access',
            'blog.delete', 'blog.publish', 'blog.read', 'blog.write',
            'content.language.manage', 'content.publish',
            'insights.visitors',
            'legal.publish', 'legal.read', 'legal.write',
            'mail.outbox.read', 'mail.status.read.editorial',
            'me.email', 'me.password', 'me.read', 'me.update',
            'media.delete', 'media.publish', 'media.read', 'media.update', 'media.upload',
            'newsletter.campaigns.read', 'newsletter.campaigns.write',
        ]), new CorePermissionCatalog()->actionsFor(Profile::Editorial));
    }

    public function testCustomerHasOnlySelfServiceAndOwnAccountActions(): void
    {
        self::assertSame([
            'account.access', 'account.close', 'account.export',
            'me.email', 'me.password', 'me.read', 'me.update',
        ], new CorePermissionCatalog()->actionsFor(Profile::Customer));
    }

    public function testCombinedProfilesAreTheUnionWithoutInheritance(): void
    {
        $catalog = new CorePermissionCatalog();

        self::assertSame($this->includingComments([
            'account.access', 'account.export', 'admin.access',
            'blog.delete', 'blog.publish', 'blog.read', 'blog.write',
            'contact.read', 'contact.reply', 'contact.status',
            'content.language.manage', 'content.publish',
            'insights.visitors',
            'legal.publish', 'legal.read', 'legal.write',
            'mail.outbox.read', 'mail.status.read.editorial', 'mail.status.read.service',
            'me.email', 'me.password', 'me.read', 'me.update',
            'media.delete', 'media.publish', 'media.read', 'media.update', 'media.upload',
            'newsletter.campaigns.read', 'newsletter.campaigns.write',
        ]), $catalog->actionsFor(Profile::Editorial, 'ROLE_CONTACT', Profile::Contact));
        self::assertSame($this->includingComments(self::ADMIN), $catalog->actionsFor(Profile::Editorial, Profile::Admin));
        self::assertSame([], $catalog->actionsFor());
    }

    public function testAnUnknownProfileNameIsRejected(): void
    {
        $this->expectException(UnknownProfile::class);

        new CorePermissionCatalog()->actionsFor(Profile::Editorial, 'ROLE_SUPERUSER');
    }

    public function testProfileNamesAreCaseSensitive(): void
    {
        $this->expectException(UnknownProfile::class);

        Profile::fromName('role_admin');
    }

    /**
     * @param list<string> $actions
     *
     * @return list<string>
     */
    private function includingComments(array $actions): array
    {
        $actions = [...$actions, 'comments.read', 'comments.moderate', 'comments.delete'];
        sort($actions);

        return $actions;
    }
}
