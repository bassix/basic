<?php

declare(strict_types=1);

namespace App\Tests\Integration\Fixtures;

use App\Core\Fixtures\ContentSetSections;
use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\SetDemo;
use App\Core\Newsletter\Infrastructure\ContentSet\SetActivity;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use Doctrine\DBAL\Connection;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;

final class OptionalSectionTest extends KernelTestCase
{
    public function testLoadWithoutRegisteredSectionsKeepsIndependentActivity(): void
    {
        $container = self::getContainer();
        $container->set(ContentSetSections::class, new ContentSetSections([]));
        $container->get(SettingsSeeder::class)->seed();
        $root = __DIR__ . '/../../../var/optional-section-' . bin2hex(random_bytes(6));
        $files = new Filesystem();

        try {
            $files->dumpFile($root . '/mini/set.json', '{"name":"mini","receipt":"demo-mini-v1"}');
            $files->dumpFile($root . '/mini/lists.json', '{"lists":[{"id":"news","names":{"en":"News"},"public":true}]}');
            $files->dumpFile($root . '/mini/activity.json', json_encode(['contacts' => [[
                'id'      => 'sample', 'name' => 'Example', 'email' => 'sample@example.invalid', 'locale' => 'en',
                'subject' => 'Sample', 'message' => 'Example request', 'status' => 'new',
            ]]], \JSON_THROW_ON_ERROR));
            $set = DemoSet::read($root, 'mini');
            self::assertInstanceOf(SetActivity::class, $set->parts['newsletter']);
            self::assertCount(1, $set->parts['newsletter']->lists);
            self::assertSame('loaded', $container->get(SetDemo::class)->loadSet($set, false));
            $db = $container->get(Connection::class);
            self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM contact_request'));
            self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM newsletter_list'));
            self::assertSame(0, (int) $db->fetchOne('SELECT COUNT(*) FROM messenger_messages'));
        } finally {
            $files->remove($root);
        }
    }
}
