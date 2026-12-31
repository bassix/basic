<?php

declare(strict_types=1);

namespace App\Tests\Functional\Site;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Tests\Support\CanaryOperator;
use Doctrine\ORM\EntityManagerInterface;
use PHPUnit\Framework\Attributes\Group;

/** Conditional operator details are published only when the validation matrix `config/operator-rules.yaml` releases them (data contract 92). */
#[Group('critical')]
final class OperatorReleaseTest extends ApiTestCase
{
    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testValuesSetOnTheEntityButNotReleasedAreAbsentFromTheResponse(): void
    {
        $canary = CanaryOperator::create('sole_proprietor', 'company');
        $body = $this->operatorBody($canary);
        $data = json_decode($body, true, 512, \JSON_THROW_ON_ERROR);

        self::assertNotEmpty($canary->operator->registerCourt);
        self::assertNull($data['details']['registerCourt']);
        self::assertNull($data['details']['registerNumber']);
        self::assertNull($data['details']['responsibleAddress']);
        self::assertNull($data['responsiblePerson']);

        foreach ($canary->hidden as $hidden) {
            self::assertStringNotContainsString($hidden, $body);
        }

        foreach ($canary->visible as $visible) {
            self::assertStringContainsString($visible, $body);
        }
    }

    public function testReleasedConditionalDetailsArePresent(): void
    {
        $canary = CanaryOperator::create('gmbh', 'editorial');
        $data = json_decode($this->operatorBody($canary), true, 512, \JSON_THROW_ON_ERROR);

        self::assertSame($canary->operator->registerCourt, $data['details']['registerCourt']);
        self::assertSame($canary->operator->registerNumber, $data['details']['registerNumber']);
        self::assertSame($canary->operator->responsibleAddress, $data['details']['responsibleAddress']);
        self::assertSame($canary->operator->responsiblePerson['name'] ?? null, $data['responsiblePerson']);
        self::assertSame('gmbh', $data['legalForm']);
    }

    private function operatorBody(CanaryOperator $canary): string
    {
        $client = self::createClient();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($canary->operator);
        $em->flush();
        $response = $client->request('GET', '/api/operator', ['headers' => ['Accept' => 'application/json']]);
        self::assertResponseStatusCodeSame(200);

        return $response->getContent();
    }
}
