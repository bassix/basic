<?php

declare(strict_types=1);

namespace App\Tests\Functional\CustomerAccount;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Customers\Infrastructure\ContentSet\CustomerSection;
use App\Core\Customers\Infrastructure\ContentSet\SetQaCustomers;
use App\Core\Fixtures\QaVolumePlan;
use App\Core\Shared\Application\SetContext;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\FixedClock;
use App\Tests\Support\PersonKernel;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\HttpKernel\KernelInterface;

/**
 * A customer of a content set signs in only after an operator gave them a sign-in (issue 2868). No set brings a password:
 * the first two customers of the QA volume are the ones `app:customer:grant-account` is meant for, a private customer and
 * a company with one person. Where the customer area is not available the command answers `unavailable`
 * (CustomerAreaUnavailableTest).
 */
final class SetCustomerSignInTest extends ApiTestCase
{
    use CustomerAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    public function testTheFirstTwoCustomersOfTheQaVolumeSignInAfterTheGrantAndNotBefore(): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $client->disableReboot();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::customerAreaOn();
        $plan = new QaVolumePlan(new FixedClock()->now());
        $ctx = new SetContext(QaVolumePlan::OWNER, SetContext::QA_ACTIVITY, $plan->anchor, $plan->uuid(...));
        $firstTwo = \array_slice($plan->inventories()[SetQaCustomers::KIND], 0, 2);
        new CustomerSection(self::getContainer()->get(EntityManagerInterface::class))->load(new SetQaCustomers($firstTwo), $ctx);
        $db = self::getContainer()->get(Connection::class);
        self::assertSame([2, 0], [(int) $db->fetchOne('SELECT COUNT(*) FROM customer'), (int) $db->fetchOne('SELECT COUNT(*) FROM customer_account')]);
        // Made here and kept nowhere: no password of a customer stands in the repository.
        $password = bin2hex(random_bytes(16));

        foreach (['1', '2'] as $n) {
            $address = 'qa-volume-v1-customer-' . $n . '@example.invalid';
            self::assertSame(401, self::customerSignIn($client, $address, $password)->getStatusCode(), 'Nobody signs in before the grant.');
            self::assertSame([0, '{"status":"created"}'], self::grantAccount($address, $password));
            $signedIn = self::customerSignIn($client, $address, $password);
            self::assertSame(200, $signedIn->getStatusCode());
            self::assertStringStartsWith('{"authenticated":true,', $signedIn->getContent());
            self::customerSignOut($client);
        }
        self::assertSame(2, (int) $db->fetchOne("SELECT COUNT(*) FROM customer_account WHERE status = 'active'"));
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }
}
