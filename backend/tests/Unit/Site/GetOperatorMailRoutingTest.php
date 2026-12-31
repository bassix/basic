<?php

declare(strict_types=1);

namespace App\Tests\Unit\Site;

use App\Core\Shared\Application\MailConfiguration;
use App\Core\Site\Application\GetOperatorMailRouting;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Domain\Settings;
use App\Tests\Support\CanaryOperator;
use App\Tests\Support\OperatorEdit;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;

#[Group('critical')]
final class GetOperatorMailRoutingTest extends TestCase
{
    public function testOperatorAddressesWinAndRecipientsComeFromTheOperator(): void
    {
        $operator = CanaryOperator::create()->operator;
        $routing = (new GetOperatorMailRouting($this->repository($operator), $this->environment('env-bounce@example.org', 'env-reply@example.org')))();
        self::assertNotNull($routing);
        self::assertSame($operator->contactRecipients, $routing->contactRecipients);
        self::assertSame($operator->systemRecipients, $routing->systemRecipients);
        self::assertSame($operator->moderationRecipients, $routing->moderationRecipients);
        self::assertSame($operator->fromAddress, $routing->fromAddress);
        self::assertSame($operator->bounceAddress, $routing->bounceAddress);
        self::assertSame($operator->publicReplyAddress, $routing->publicReplyAddress);
    }

    public function testEnvironmentFillsEmptyOperatorFieldsAndEmptyRolesFallBackToTheSender(): void
    {
        $operator = CanaryOperator::create()->operator;
        OperatorEdit::plant($operator, 'fromAddress', '');
        OperatorEdit::plant($operator, 'bounceAddress', ' ');
        OperatorEdit::plant($operator, 'publicReplyAddress', '');

        $filled = (new GetOperatorMailRouting($this->repository($operator), $this->environment('env-bounce@example.org', '')))();
        self::assertNotNull($filled);
        self::assertSame('env-from@example.org', $filled->fromAddress);
        self::assertSame('env-bounce@example.org', $filled->bounceAddress);
        self::assertSame('env-from@example.org', $filled->publicReplyAddress, 'An empty public reply address is the sender.');

        OperatorEdit::plant($operator, 'fromAddress', 'operator-from@example.org');
        $own = (new GetOperatorMailRouting($this->repository($operator), $this->environment('', '')))();
        self::assertNotNull($own);
        self::assertSame('operator-from@example.org', $own->bounceAddress, 'An empty bounce address is the resolved sender, not the environment sender.');
        self::assertSame('operator-from@example.org', $own->publicReplyAddress);
    }

    public function testWithoutAnOperatorThereIsNoRouting(): void
    {
        self::assertNull((new GetOperatorMailRouting($this->repository(null), $this->environment('', '')))());
    }

    private function environment(string $bounce, string $reply): MailConfiguration
    {
        return new MailConfiguration('smtp://mailer:1025', 'env-from@example.org', $bounce, $reply, 600);
    }

    private function repository(?Operator $operator): SiteRepository
    {
        return new readonly class($operator) implements SiteRepository {
            public function __construct(private ?Operator $operator)
            {
            }

            public function operator(): ?Operator
            {
                return $this->operator;
            }

            public function settings(bool $fresh = false, bool $withPreferences = true): ?Settings
            {
                return null;
            }

            public function saveSettings(Settings $settings): void
            {
                throw new \LogicException('Read only.');
            }

            public function saveOperator(Operator $operator): void
            {
                throw new \LogicException('Read only.');
            }
        };
    }
}
