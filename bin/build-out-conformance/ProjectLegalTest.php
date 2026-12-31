<?php

declare(strict_types=1);

namespace App\Tests\Project\Conformance;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Tests\Support\RepositoryContentKernel;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\HttpKernel\KernelInterface;

/** Proves the real project override wins through the public endpoint, beside the isolated starter-template contracts. */
final class ProjectLegalTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testTheGermanOnlySiteServesItsOwnLegalTexts(): void
    {
        $client = self::createClient([], ['headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist(new Settings('Acme Shop', 'de', ['de'], 'Europe/Berlin', legalTerms: true));
        $em->flush();

        $operator = $client->request('GET', '/api/operator')->toArray();
        self::assertIsString($operator['legalName']);
        self::assertNotSame('', $operator['legalName']);

        foreach (['legal-notice' => 'Eigenes Impressum', 'privacy' => 'Eigener Datenschutz', 'terms' => 'Eigene Bedingungen'] as $slug => $title) {
            $page = $client->request('GET', '/api/legal/de/' . $slug, ['headers' => ['Accept' => 'application/json']])->toArray();
            self::assertResponseIsSuccessful();
            self::assertSame('de', $page['locale']);
            self::assertSame($title, $page['title']);
            self::assertStringNotContainsString('bx_lang', $page['bodyHtml']);
            self::assertStringNotContainsString('{{', $page['bodyHtml']);

            if ('legal-notice' === $slug) {
                self::assertStringContainsString($operator['legalName'], $page['bodyHtml']);
            }
        }
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new RepositoryContentKernel('test', false);
    }
}
