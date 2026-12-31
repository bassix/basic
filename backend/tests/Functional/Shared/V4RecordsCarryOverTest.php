<?php

declare(strict_types=1);

namespace App\Tests\Functional\Shared;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Fixtures\DemoBackup;
use App\Tests\Support\CarryOver;
use App\Tests\Support\ContentV4Kernel;
use App\Tests\Support\FixtureMedia;
use App\Tests\Support\RecordingDemoBackup;
use App\Tests\Support\StaffAccounts;
use Doctrine\DBAL\ParameterType;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Console\Application;
use Symfony\Component\Console\Tester\CommandTester;
use Symfony\Component\HttpKernel\KernelInterface;

#[Group('content-v4')]
final class V4RecordsCarryOverTest extends ApiTestCase
{
    use CarryOver;
    use FixtureMedia;
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = false;

    public function testCommentThreadFollowsTheMatchingPublishedStarterPost(): void
    {
        $this->assertFixtureMedia();
        $this->empty();
        $db = self::db();
        $path = 'insights/why-accessibility-matters-the-european-accessibility-act';
        $old = $this->page('post', $path, ['former/reader'], locale: 'en');
        $guest = ['post_id' => $old, 'locale' => 'en', 'account_id' => null, 'author_kind' => 'guest'];
        $first = self::sample($db, 'post_comment', $guest + ['parent_id' => null, 'message' => 'Reader', 'status' => 'approved']);
        self::sample($db, 'post_comment', $guest + ['parent_id' => $first['id'], 'message' => 'Reply', 'status' => 'pending']);
        $query = 'SELECT * FROM post_comment ORDER BY id';
        $expected = $db->fetchAllAssociative($query);
        self::assertCount(2, $expected);

        $file = (string) $this->export()->path;
        $this->empty();
        $container = self::getContainer();
        $container->set(DemoBackup::class, new RecordingDemoBackup());
        $app = new Application(self::$kernel ?? throw new \LogicException('No kernel.'));

        foreach (['app:seed' => [], 'app:fixtures' => ['set' => 'web-agency', '--force' => true, '--no-activity' => true]] as $name => $args) {
            $cmd = new CommandTester($app->find($name));
            self::assertSame(0, $cmd->execute($args), $cmd->getDisplay());
        }
        self::assertSame([], $db->fetchAllAssociative($query));

        $lookup = "SELECT r.page_id FROM page_path r JOIN page p ON p.id = r.page_id JOIN page_language_state s ON s.page_id = p.id AND s.locale = r.locale WHERE p.type = 'post' AND s.state = 'published' AND r.locale = 'en' AND r.current = TRUE AND r.path = ?";
        $new = $db->fetchOne($lookup, [$path], [ParameterType::STRING]);
        self::assertIsString($new);
        self::assertNotSame($old, $new);

        $this->import($file);
        self::assertSame($new, $db->fetchOne($lookup, [$path], [ParameterType::STRING]));
        self::assertSame($new, $db->fetchOne("SELECT page_id FROM page_path WHERE locale = 'en' AND path = 'former/reader' AND current = FALSE"));

        foreach (array_keys($expected) as $index) {
            $expected[$index]['post_id'] = $new;
        }
        self::assertSame($expected, $db->fetchAllAssociative($query));
    }

    /** @param array<array-key,mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new ContentV4Kernel('test', true);
    }
}
