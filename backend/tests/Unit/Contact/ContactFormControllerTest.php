<?php

declare(strict_types=1);

namespace App\Tests\Unit\Contact;

use App\Core\Contact\Application\SubmitContactRequest;
use App\Core\Contact\Presentation\Web\ContactFormController;
use App\Core\Contact\Presentation\Web\ReadContactFormSite;
use App\Core\Shared\Application\FormTokens;
use App\Core\Shared\Application\NonceSource;
use PHPUnit\Framework\Attributes\Group;
use PHPUnit\Framework\TestCase;
use Symfony\Component\Security\Csrf\CsrfTokenManagerInterface;
use Twig\Environment;

/** The adapter delegates (R-31-11): its ports render the form and call the use case; the acknowledgement boolean selects its control, with no limiter, validator or chain. */
#[Group('critical')]
final class ContactFormControllerTest extends TestCase
{
    public function testTheControllerDependsOnTheUseCaseAndNotOnTheChecksItRuns(): void
    {
        $types = array_map(static fn (\ReflectionParameter $parameter): string => (string) $parameter->getType(), new \ReflectionClass(ContactFormController::class)->getConstructor()?->getParameters() ?? []);

        self::assertSame([SubmitContactRequest::class, FormTokens::class, CsrfTokenManagerInterface::class, ReadContactFormSite::class, NonceSource::class, Environment::class, 'bool'], $types);
        $source = (string) file_get_contents((string) new \ReflectionClass(ContactFormController::class)->getFileName());

        foreach (['RateLimiter', 'AntiSpamInterface', 'AntiSpamChain', 'SpamCheck', 'FormTokens::verify', 'ContactRequests', 'EntityManager'] as $forbidden) {
            self::assertStringNotContainsString($forbidden, $source, $forbidden);
        }
    }
}
