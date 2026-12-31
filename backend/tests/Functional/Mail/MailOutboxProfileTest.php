<?php

declare(strict_types=1);

namespace App\Tests\Functional\Mail;

use ApiPlatform\Symfony\Bundle\Test\ApiTestCase;
use App\Core\Fixtures\DemoActivity;
use App\Core\Fixtures\DemoSet;
use App\Core\Identity\Domain\Profile;
use App\Core\Mail\Application\MailIntents;
use App\Core\Mail\Domain\MailIntent;
use App\Core\Shared\Application\ModuleStates;
use App\Core\Shared\Module\ModuleRegistry;
use App\Tests\Support\StaffAccounts;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Component\Uid\Uuid;

#[Group('critical')]
final class MailOutboxProfileTest extends ApiTestCase
{
    use StaffAccounts;

    #[\Override]
    protected static ?bool $alwaysBootKernel = true;

    /** @return iterable<string, array{Profile, list<string>}> */
    public static function profiles(): iterable
    {
        $catalogue = json_decode((string) file_get_contents(__DIR__ . '/../../Fixtures/mail-kinds.json'), true, flags: JSON_THROW_ON_ERROR);

        yield 'Admin' => [Profile::Admin, array_values(array_diff($catalogue, ['system-notice']))];

        yield 'Contact' => [Profile::Contact, ['contact-operator', 'contact-confirmation', 'contact-reply']];

        yield 'Editorial' => [Profile::Editorial, ['comment-notification']];

        yield 'Customer' => [Profile::Customer, []];
    }

    /** @param list<string> $kinds */
    #[DataProvider('profiles')]
    public function testHistoryByProfile(Profile $profile, array $kinds): void
    {
        $client = self::createClient([], ['base_uri' => 'https://localhost', 'headers' => ['Accept' => 'application/json']]);
        $container = self::getContainer();
        $container->get(DemoActivity::class)->load(DemoSet::read(__DIR__ . '/../../../../fixtures/demo', 'web-agency'));

        foreach (['contact-operator', 'comment-notification'] as $kind) {
            $container->get(MailIntents::class)->add(MailIntent::queue($kind, Uuid::v7()->toRfc4122(), 'operator', 'anonymized:erased', [], new \DateTimeImmutable('2031-03-01')));
        }
        self::signInAs($client, self::staff('history@example.invalid', profiles: [$profile]));
        $rows = self::db()->fetchAllAssociative('SELECT id, occasion, address FROM mail_intent');
        $path = '/api/admin/outbox';
        $modules = [ModuleRegistry::NEWSLETTER, ModuleRegistry::CONTACT, ModuleRegistry::COMMENTS];

        foreach ([null, ...$modules] as $disabled) {
            foreach ($modules as $module) {
                self::getContainer()->get(ModuleStates::class)->save($module, $module !== $disabled);
            }
            $response = $client->request('GET', $path . '?limit=100');

            if ([] === $kinds) {
                self::assertSame(403, $response->getStatusCode());
                self::assertArrayNotHasKey('counts', $response->toArray(false));
                self::assertSame(403, $client->request('GET', $path . '/' . $rows[0]['id'])->getStatusCode());

                continue;
            }

            $page = $response->toArray();
            self::assertEqualsCanonicalizing($kinds, array_values(array_unique(array_column($page['items'], 'kind'))));
            $ids = array_column($page['items'], 'id');
            self::assertSame(\count($ids), $page['total']);
            self::assertSame($page['total'], $page['counts']['all']);

            foreach ($rows as $row) {
                $visible = \in_array($row['occasion'], $kinds, true) && (Profile::Admin === $profile || !str_starts_with($row['address'], 'anonymized:'));

                // Campaign deliveries appear as aggregate rows in the admin list.
                if (Profile::Admin !== $profile || 'newsletter' !== $row['occasion']) {
                    self::assertSame($visible, \in_array($row['id'], $ids, true), $row['occasion']);
                }
                $detail = $client->request('GET', $path . '/' . $row['id']);
                self::assertSame($visible ? 200 : 404, $detail->getStatusCode(), $row['occasion']);
            }
        }
    }
}
