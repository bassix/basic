<?php

declare(strict_types=1);

namespace App\Tests\Unit\Shared;

use App\Core\Shared\Application\StoragePath;
use App\Tests\Support\StorageUsers;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

/** Every user of the media and the mail storage takes its paths from StoragePath (R-95-44). What it refuses is in StorageObjectsTest. */
#[Group('critical')]
final class StorageUsersTest extends TestCase
{
    /** These get a root and open nothing below it themselves; the class that does is the value. */
    private const array DELEGATES = [
        \App\Core\Media\Infrastructure\DoctrineMediaAdmin::class                               => 'MediaRecords::removeFiles(',
        \App\Core\Media\Infrastructure\OriginalMetadataBackfill::class                         => 'OriginalFile::',
        \App\Core\Media\Presentation\Console\ReleaseInventoryCommand::class                    => 'ReleaseInventory ',
        \App\Core\Identity\Infrastructure\Retention\FilesystemAccountErasureLedger::class      => 'FilesystemErasureLedger(',
        \App\Core\Newsletter\Infrastructure\Retention\FilesystemNewsletterErasureLedger::class => 'FilesystemErasureLedger(',
    ];

    public function testNoUserOfAStorageRootBuildsAPathItself(): void
    {
        $users = StorageUsers::classes();
        self::assertGreaterThan(15, \count($users), 'The search finds the users.');

        foreach ($users as $class => $names) {
            $code = (string) file_get_contents((string) new \ReflectionClass($class)->getFileName());
            self::assertStringContainsString(self::DELEGATES[$class] ?? 'StoragePath::', $code, $class);

            foreach ($names as $name) {
                self::assertDoesNotMatchRegularExpression('/\$this->' . $name . '\s*\.\s*[\'"]|\{\$this->' . $name . '\}/', $code, $class . ' builds a path of $' . $name . ' without the check.');
            }
        }
    }

    public function testAPathNeverLeavesItsRoot(): void
    {
        self::assertSame('/srv/media/private/a', StoragePath::file('/srv/media/', 'private', 'a'));

        foreach (['..', '../a', 'a/../../b', '', '/a', 'a//b', '.', "a\0b"] as $part) {
            try {
                StoragePath::entry('/srv/media', 'private', $part);
                self::fail('Accepted: ' . $part);
            } catch (\InvalidArgumentException) {
                $this->addToAssertionCount(1);
            }
        }
    }
}
