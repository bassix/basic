<?php

declare(strict_types=1);

namespace App\Tests\Unit\Comment;

use App\Core\Content\Application\ContentModel;
use App\Core\Content\Application\EditorTaxonomy;
use App\Core\Content\Infrastructure\Persistence\PublishedPosts;
use App\Core\Content\Infrastructure\Persistence\PublishedTypes;
use App\Core\Media\Application\MediaReferences;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Application\SiteLanguages;
use App\Tests\Support\FixedClock;
use Doctrine\DBAL\DriverManager;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Psr\Log\NullLogger;

#[Group('critical')]
final class PublishedCommentPostsTest extends TestCase
{
    public function testV3DoesNotReadTheV4Tables(): void
    {
        $db = DriverManager::getConnection(['driver' => 'pdo_sqlite', 'memory' => true]);
        $posts = new PublishedPosts(
            $db,
            new FixedClock(),
            new SiteLanguages(),
            new ModuleGate([], self::createStub(ModuleStates::class), new NullLogger()),
            new PublishedTypes([]),
            self::createStub(MediaReferences::class),
            self::createStub(EditorTaxonomy::class),
            new ContentModel('v3'),
        );

        self::assertNull($posts->find('unknown-post', 'en'));
        $db->close();
    }
}
