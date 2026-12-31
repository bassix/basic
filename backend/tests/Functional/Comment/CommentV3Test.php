<?php

declare(strict_types=1);

namespace App\Tests\Functional\Comment;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\ModuleStates;
use App\Tests\Support\StarterModules;
use Doctrine\DBAL\Connection;
use PHPUnit\Framework\Attributes\Group;
use Psr\Log\NullLogger;

#[Group('critical')]
final class CommentV3Test extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testEvenAnEnabledModuleCannotReadOrSubmitOnV3(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        $definitions = StarterModules::effective();

        $comments = $definitions['comments'] ?? self::fail('The comments module must be defined.');
        $definitions['comments'] = [...$comments, 'available' => true, 'default' => true];
        $container = self::getContainer();
        $container->set(ModuleGate::class, new ModuleGate($definitions, $container->get(ModuleStates::class), new NullLogger(), 'v3'));
        self::assertSame(404, $client->request('GET', '/api/comments?post=unknown&locale=en')->getStatusCode());
        self::assertSame(404, $client->request('POST', '/api/comments/submissions', [
            'json' => ['post' => 'unknown', 'locale' => 'en', 'hp' => 'filled'],
        ])->getStatusCode());
        self::assertSame(404, $client->request('POST', '/api/account/comments', [
            'json' => ['post' => 'unknown', 'locale' => 'en', 'hp' => 'filled'],
        ])->getStatusCode());
        self::assertSame(0, (int) $container->get(Connection::class)->fetchOne('SELECT COUNT(*) FROM post_comment'));
    }
}
