<?php

declare(strict_types=1);

namespace App\Tests\Integration\CustomerAccount;

use App\Core\Identity\Application\Area\AccountDevices;
use App\Core\Shared\Application\Clock;
use App\Tests\Support\CustomerAccounts;
use App\Tests\Support\PersonKernel;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\ParameterType;
use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\Attributes\Group;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\HttpKernel\KernelInterface;
use Symfony\Component\Uid\Uuid;

/**
 * The one statement that keeps the device of a session through a change of its account (plan 31, R-31-39): it moves
 * the device to the new security version only while the device is a live row of this very account, of the customer
 * area, at the old version. Everything else is not kept, and then no device of the account is left.
 */
#[Group('critical')]
final class KeptDeviceTest extends KernelTestCase
{
    use CustomerAccounts;

    private Connection $db;

    private AccountDevices $devices;

    private int $now;

    private string $account;

    private string $other;

    protected function setUp(): void
    {
        self::bootKernel();
        $this->db = self::getContainer()->get(Connection::class);
        $this->devices = self::getContainer()->get(AccountDevices::class);
        $this->now = self::getContainer()->get(Clock::class)->now()->getTimestamp();
        $this->account = (string) self::customerWith('carla@example.org', 'invited')['account'];
        $this->other = (string) self::customerWith('dora@example.org', 'invited')['account'];
    }

    public function testTheKeptDeviceMovesToTheNewVersionWithoutItsRememberedSignIn(): void
    {
        $kept = $this->device($this->account, remembered: true);
        $this->device($this->account);
        $this->device($this->account, remembered: true);
        $foreign = $this->device($this->other, remembered: true);
        $staffEntry = $this->device($this->account, entry: 'admin');

        self::assertTrue($this->devices->endAllKeeping($this->account, $kept, 1, 2));

        self::assertSame(
            [['id' => $kept, 'security_version' => 2, 'series' => null, 'validator_hash' => null, 'previous_validator_hash' => null, 'token_used_at' => null, 'remember_until' => null, 'last_used_at' => $this->now, 'expires_at' => $this->now + 43200]],
            $this->rows("user_id = ? AND entry = 'account'", $this->account),
            'One device of the account is left: at the new version, as long as a session, with no "stay signed in".',
        );
        self::assertSame([1, 'series-of-' . $foreign], array_values(array_intersect_key($this->rows('id = ?', $foreign)[0], ['security_version' => 0, 'series' => 0])), 'Another account keeps its device as it was.');
        self::assertCount(1, $this->rows('id = ?', $staffEntry), 'A row of the staff entry is not this area\'s.');
        self::assertFalse($this->devices->endAllKeeping($this->account, $kept, 1, 2), 'The statement compares the version: a second change from the old version keeps nothing.');
        self::assertSame([], $this->rows("user_id = ? AND entry = 'account'", $this->account));
    }

    /** @return iterable<string, array{string}> */
    public static function gone(): iterable
    {
        yield 'no device is named' => ['none'];

        yield 'the device was removed, as a sign-out removes it' => ['removed'];

        yield 'the device belongs to another account' => ['foreign'];

        yield 'the device is a row of the staff entry' => ['staff'];

        yield 'the device is at another security version' => ['version'];

        yield 'the device has expired' => ['expired'];
    }

    #[DataProvider('gone')]
    public function testADeviceThatIsNotThereIsNotKeptAndNoDeviceOfTheAccountIsLeft(string $case): void
    {
        $this->device($this->account);
        $foreign = $this->device($this->other);
        $staffEntry = $this->device($this->account, entry: 'admin');
        $named = match ($case) {
            'none'    => null,
            'removed' => Uuid::v7()->toRfc4122(),
            'foreign' => $foreign,
            'staff'   => $staffEntry,
            'version' => $this->device($this->account, version: 7),
            'expired' => $this->device($this->account, expiresIn: 0),
            default   => throw new \LogicException('Unknown case.'),
        };
        $untouched = $this->rows('id IN (?, ?)', $foreign, $staffEntry);

        self::assertFalse($this->devices->endAllKeeping($this->account, $named, 1, 2));

        self::assertSame([], $this->rows("user_id = ? AND entry = 'account'", $this->account), 'No device of the account is left.');
        self::assertSame($untouched, $this->rows('id IN (?, ?)', $foreign, $staffEntry), 'Nothing of another account or another area was written.');
    }

    /** @param array<mixed> $options */
    #[\Override]
    protected static function createKernel(array $options = []): KernelInterface
    {
        return new PersonKernel('test', true);
    }

    private function device(string $account, string $entry = 'account', int $version = 1, int $expiresIn = 3600, bool $remembered = false): string
    {
        $id = Uuid::v7()->toRfc4122();
        $integer = ParameterType::INTEGER;
        $this->db->insert('remember_device', [
            'id'               => $id,
            'user_id'          => $account,
            'label'            => 'Browser',
            'entry'            => $entry,
            'created_at'       => $this->now - 600,
            'last_used_at'     => $this->now - 600,
            'expires_at'       => $this->now + $expiresIn,
            'security_version' => $version,
            'series'           => $remembered ? 'series-of-' . $id : null,
            'validator_hash'   => $remembered ? 'hash' : null,
            'token_used_at'    => $remembered ? $this->now - 600 : null,
            'remember_until'   => $remembered ? $this->now + 86400 : null,
        ], ['created_at' => $integer, 'last_used_at' => $integer, 'expires_at' => $integer, 'security_version' => $integer, 'token_used_at' => $integer, 'remember_until' => $integer]);

        return $id;
    }

    /** @return list<array<string, mixed>> the rows that match, with their numbers as numbers */
    private function rows(string $where, string ...$parameters): array
    {
        $columns = 'id, security_version, series, validator_hash, previous_validator_hash, token_used_at, remember_until, last_used_at, expires_at';
        $rows = $this->db->fetchAllAssociative('SELECT ' . $columns . ' FROM remember_device WHERE ' . $where . ' ORDER BY id', $parameters);

        return array_map(static fn (array $row): array => array_map(static fn (mixed $value): mixed => is_numeric($value) ? (int) $value : $value, $row), $rows);
    }
}
