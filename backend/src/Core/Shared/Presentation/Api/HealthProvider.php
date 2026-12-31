<?php

declare(strict_types=1);

namespace App\Core\Shared\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Shared\Application\AntiSpam\AntiSpamSettings;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\QueueBacklog;
use Doctrine\DBAL\Connection;
use Doctrine\DBAL\Types\Types;
use Psr\Log\LoggerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\Messenger\Bridge\Doctrine\Transport\PostgreSqlConnection;

/**
 * @implements ProviderInterface<Health>
 */
final readonly class HealthProvider implements ProviderInterface
{
    private const int MAX_WAIT_MINUTES = 5;

    public function __construct(
        private Clock $clock,
        #[Autowire('%app.messenger_redeliver_timeout%')]
        private int $mailLease,
        #[Autowire('%app.media_queue_name%')]
        private string $mediaQueue,
        #[Autowire('%app.media_redeliver_timeout%')]
        private int $mediaLease,
        private PublicOrigin $publicOrigin,
        private Connection $connection,
        private LoggerInterface $logger,
        private QueueBacklog $queue,
        private AntiSpamSettings $settings,
        #[Autowire('%env(APP_VERSION)%')]
        private string $version,
        #[Autowire('%env(APP_COMMIT)%')]
        private string $commit,
        #[Autowire('%kernel.environment%')]
        private string $environment = 'prod',
        #[Autowire('%kernel.project_dir%')]
        private string $projectDir = '',
        #[Autowire('%env(MESSENGER_TRANSPORT_DSN)%')]
        private string $mailDsn = 'doctrine://default',
    ) {
    }

    public function provide(Operation $operation, array $uriVariables = [], array $context = []): Health
    {
        try {
            $this->connection->executeQuery('SELECT 1')->fetchOne();
            $database = Health::OK;
        } catch (\Throwable $exception) {
            // Only the class of the failure is logged: exception messages of drivers can carry host names or credentials,
            // and the response never exposes connection details either.
            $this->logger->error('Health check: database unreachable.', ['exception_class' => $exception::class]);
            $database = Health::FAILED;
        }

        $error = null === $this->publicOrigin->value ? 'APP_PUBLIC_BASE_URL' : null;
        $status = null === $error ? $database : Health::FAILED;

        if (Health::OK !== $status) {
            $request = $context['request'] ?? null;

            if ($request instanceof Request) {
                $request->attributes->set('_api_response_status', Response::HTTP_SERVICE_UNAVAILABLE);
            }
        }

        return new Health($status, $this->version, $this->commit(), $database, Health::OK === $database ? $this->queue() : Health::DEGRADED, $error);
    }

    /**
     * Prod reports the build commit. In dev with the checkout mounted, the git HEAD of that checkout (read from
     * `.git/HEAD` and the ref file, no shell), so a local stack can be compared with the current commit; otherwise `dev`.
     */
    private function commit(): string
    {
        if ('dev' !== $this->environment || 'dev' !== $this->commit) {
            return $this->commit;
        }

        foreach ([$this->projectDir . '/../.git', $this->projectDir . '/.git'] as $git) {
            $head = @file_get_contents($git . '/HEAD');

            if (false === $head) {
                continue;
            }

            $head = trim($head);

            if (1 === preg_match('/^ref: (refs\/[A-Za-z0-9._\/-]+)$/', $head, $match) && !str_contains($match[1], '..')) {
                $ref = @file_get_contents($git . '/' . $match[1]);
                $head = false === $ref ? '' : trim($ref);
            }

            if (1 === preg_match('/^[0-9a-f]{40}$/', $head)) {
                return substr($head, 0, 12);
            }
        }

        return $this->commit;
    }

    /** Queued mail intents against the queue budget of the settings (R-95-18); a failed read is degraded, never fatal. */
    private function queue(): string
    {
        try {
            if ($this->queue->queued() >= $this->settings->queueMax()) {
                return Health::DEGRADED;
            }

            // Doctrine Messenger stores UTC seconds. Delayed retries wait only from availability.
            $now = $this->clock->now()->setTimezone(new \DateTimeZone('UTC'));
            $cutoff = $now->modify('-' . self::MAX_WAIT_MINUTES . ' minutes');

            // DoctrineTransportFactory uses this parser on every engine. DSN options take precedence.
            $mail = PostgreSqlConnection::buildConfiguration($this->mailDsn, ['redeliver_timeout' => $this->mailLease]);

            if (!\is_string($mail['queue_name']) || !\is_int($mail['redeliver_timeout'])) {
                return Health::DEGRADED;
            }

            // Messenger uses unquoted table names. Only interpolate ordinary identifiers, optionally schema qualified.
            if (!\is_string($mail['table_name']) || 1 !== preg_match('/\A[a-zA-Z_][a-zA-Z0-9_]*(?:\.[a-zA-Z_][a-zA-Z0-9_]*)?\z/', $mail['table_name'])) {
                return Health::DEGRADED;
            }

            $queues = [
                [$mail['table_name'], $mail['queue_name'], $mail['redeliver_timeout']],
                ['messenger_messages', $this->mediaQueue, $this->mediaLease],
            ];

            foreach ($queues as [$table, $name, $lease]) {
                if (false !== $this->connection->fetchOne(
                    'SELECT 1 FROM ' . $table . ' WHERE queue_name = ? AND available_at < ? AND (delivered_at IS NULL OR delivered_at < ?) LIMIT 1',
                    [$name, $cutoff, $now->modify("-$lease seconds")],
                    [Types::STRING, Types::DATETIME_IMMUTABLE, Types::DATETIME_IMMUTABLE],
                )) {
                    return Health::DEGRADED;
                }
            }

            return Health::OK;
        } catch (\Throwable $exception) {
            $this->logger->warning('Health check: queue backlog unreadable.', ['exception_class' => $exception::class]);

            return Health::DEGRADED;
        }
    }
}
