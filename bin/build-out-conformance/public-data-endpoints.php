<?php

declare(strict_types=1);

use App\Core\Contact\Application\ContactAttachmentPolicy;
use App\Core\Shared\Application\CustomerRegistrationMode;
use App\Core\Shared\Application\ModuleGate;
use App\Core\Shared\Application\NewsletterAvailability;
use App\Kernel;
use Symfony\Component\DependencyInjection\ContainerBuilder;
use Symfony\Component\Dotenv\Dotenv;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Routing\RouteCollection;
use Symfony\Component\Routing\RouterInterface;

/**
 * Source-reviewed classification: route discovery cannot tell whether an operation takes personal data.
 * Every other router operation is reported as requiring review, including new project routes.
 * Offered means enabled; normal tokens, authentication, validation and admission still apply.
 * No requests are submitted, and only method, template, purpose and effective exposure leave this process.
 *
 * @return list<array{string, string, string, string}>
 */
function publicDataEndpoints(RouteCollection $routes, ModuleGate $modules, NewsletterAvailability $newsletter, CustomerRegistrationMode $registration, ContactAttachmentPolicy $attachments): array
{
    // Keep in sync with the public Contact, Comment and Identity resources/handlers and Newsletter privacy exceptions.
    $classified = [
        ['POST', '/api/contact', 'Contact message and reply address', 'contact'],
        ['POST', '/contact', 'HTML contact message and reply address', 'contact'],
        ['POST', '/api/contact/attachments', 'Contact attachment upload', 'attachments'],
        ['POST', '/api/newsletter/subscribe', 'New newsletter signup', 'newsletter'],
        ['GET', '/api/newsletter/lists', 'Newsletter list discovery (no intake)', 'newsletter'],
        ['HEAD', '/api/newsletter/lists', 'Newsletter list discovery (no intake)', 'newsletter'],
        ['POST', '/api/newsletter/confirm', 'Existing subscriber confirmation', 'privacy'],
        ['POST', '/api/newsletter/preferences/read', 'Existing subscriber access', 'privacy'],
        ['POST', '/api/newsletter/preferences', 'Existing subscriber preferences', 'privacy'],
        ['POST', '/api/newsletter/unsubscribe', 'Existing subscriber withdrawal', 'privacy'],
        ['POST', '/newsletter/unsubscribe/{token}', 'One-click subscriber withdrawal', 'privacy'],
        ['POST', '/api/comments/submissions', 'Comment submission (comment policy applies)', 'comments'],
        ['POST', '/api/account/register', 'Customer registration address and name', 'registration'],
        ['POST', '/api/account/confirm/check', 'Account confirmation link check', 'account'],
        ['POST', '/api/account/confirm', 'Account confirmation and password', 'account'],
        ['POST', '/api/login', 'Sign-in credentials', 'identity'],
        ['POST', '/api/login/confirm', 'Fresh password confirmation (sign-in required)', 'identity'],
        ['POST', '/api/password/forgot', 'Password recovery address', 'identity'],
        ['POST', '/api/password/check', 'Password recovery link check', 'identity'],
        ['POST', '/api/password/reset', 'Password recovery and new password', 'identity'],
        ['POST', '/api/invitations/check', 'Invitation link check', 'identity'],
        ['POST', '/api/invitations/accept', 'Invitation acceptance and password', 'identity'],
        ['PATCH', '/api/me', 'Own profile (sign-in required)', 'identity'],
        ['POST', '/api/me/email', 'Own email change (sign-in required)', 'identity'],
        ['POST', '/api/me/change-password', 'Own password change (sign-in required)', 'identity'],
        ['POST', '/api/account/email/{entry}/check', 'Existing email-change link check', 'privacy'],
        ['POST', '/api/account/email/{entry}/confirm', 'Existing email-change confirmation', 'privacy'],
        ['GET', '/api/account/export', 'Own data access (sign-in required)', 'account'],
        ['POST', '/api/account/close', 'Own account closure (sign-in required)', 'account'],
    ];
    $operations = [];

    foreach ($routes as $name => $route) {
        // API Platform may append its optional format suffix; it is not part of the intake template.
        $path = str_replace(['.{_format}', '{._format}'], '', $route->getPath());

        $methods = $route->getMethods();

        foreach ([] === $methods ? ['ANY'] : $methods as $method) {
            $operations[$method . ' ' . $path][$name] = true;

            if ('GET' === $method) {
                $operations['HEAD ' . $path][$name] = true;
            }
        }
    }
    $report = [];

    foreach ($classified as [$method, $path, $purpose, $kind]) {
        if (!isset($operations[$method . ' ' . $path])) {
            throw new RuntimeException('Classified public route missing: ' . $method . ' ' . $path);
        }
        $allowed = $modules->allowsPath(str_replace('{entry}', 'account', $path), $method);
        $allowed = $allowed && match ($kind) {
            'newsletter'   => $newsletter->canSend(),
            'registration' => 'open' === $registration->current(),
            'attachments'  => $attachments->enabled,
            default        => true,
        };
        $report[] = [$method, $path, $purpose, !$allowed ? 'disabled' : ('privacy' === $kind ? 'retained privacy duty' : 'offered')];

        // The classification describes the endpoint, not which handler wins route resolution.
        // With multiple matching routes, every handler still needs source review.
        if (1 === \count($operations[$method . ' ' . $path])) {
            unset($operations[$method . ' ' . $path]);
        }
    }

    // Neither a path prefix nor route discovery proves authentication or the absence of personal data.
    // Keep unclassified routes visible rather than silently treating them as safe or offered.
    foreach ($operations as $operation => $names) {
        [$method, $path] = explode(' ', $operation, 2);

        foreach (array_keys($names) as $name) {
            $purpose = \count($names) > 1 ? 'Ambiguous route ' . $name : 'Unclassified route';
            $report[] = [$method, $path, $purpose . ': review personal-data handling and access', 'review required'];
        }
    }

    return $report;
}

function publicDataReportKernel(): Kernel
{
    // Only the reporting kernel exposes these ports. Application services/configuration remain unchanged.
    return new class('dev', false) extends Kernel {
        private ?string $cacheDirectory = null;

        public function getProjectDir(): string
        {
            $directory = getcwd();

            return false !== $directory ? $directory : throw new RuntimeException('Missing build-out directory.');
        }

        public function getCacheDir(): string
        {
            // A non-debug kernel trusts an existing container even after service wiring changes.
            return $this->cacheDirectory ??= $this->getProjectDir() . '/var/cache/conformance-public-data-' . bin2hex(random_bytes(12));
        }

        protected function build(ContainerBuilder $container): void
        {
            parent::build($container);

            foreach ([ModuleGate::class, NewsletterAvailability::class, CustomerRegistrationMode::class, ContactAttachmentPolicy::class] as $port) {
                $container->setAlias('conformance.' . $port, $port)->setPublic(true);
            }
        }
    };
}

/**
 * @template T of object
 *
 * @param class-string<T> $type
 *
 * @return T
 */
function publicDataReportPort(Kernel $kernel, string $type): object
{
    $service = $kernel->getContainer()->get('conformance.' . $type);

    if (!$service instanceof $type) {
        throw new RuntimeException('Invalid report service.');
    }

    return $service;
}

// Requiring the classifier in the self-test must not boot a kernel or read any environment file.
if (__FILE__ !== realpath($_SERVER['SCRIPT_FILENAME'] ?? '')) {
    return;
}

require getcwd() . '/vendor/autoload.php';

try {
    new Dotenv()->bootEnv(getcwd() . '/.env');

    if ('dev' !== ($_SERVER['APP_ENV'] ?? '') || 'sqlite' !== ($_SERVER['DB'] ?? getenv('DB'))) {
        throw new RuntimeException('The report requires the disposable dev SQLite environment.');
    }
    $kernel = publicDataReportKernel();

    try {
        $kernel->boot();
        $router = $kernel->getContainer()->get('router');

        if (!$router instanceof RouterInterface) {
            throw new RuntimeException('Invalid report router.');
        }
        $report = publicDataEndpoints(
            $router->getRouteCollection(),
            publicDataReportPort($kernel, ModuleGate::class),
            publicDataReportPort($kernel, NewsletterAvailability::class),
            publicDataReportPort($kernel, CustomerRegistrationMode::class),
            publicDataReportPort($kernel, ContactAttachmentPolicy::class),
        );
    } finally {
        $kernel->shutdown();
        new Filesystem()->remove($kernel->getCacheDir());
    }
    echo "Public personal-data endpoints (offered routes retain normal authentication, token and admission checks):\n";
    echo "Unclassified router operations require source review; ANY means the route has no method restriction.\n";
    echo "METHOD | ROUTE TEMPLATE | PURPOSE | EFFECTIVE STATE\n";

    foreach ($report as $row) {
        echo implode(' | ', $row) . "\n";
    }
} catch (Throwable) {
    // Never echo exception messages: connection errors may carry credentials or database URLs.
    fwrite(\STDERR, "FAIL public personal-data endpoint report; verify the disposable schema, router and project configuration.\n");

    exit(1);
}
