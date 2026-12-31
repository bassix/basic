<?php

declare(strict_types=1);

namespace App\Core\Fixtures;

use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\Term;
use App\Core\Identity\Domain\Profile;
use App\Core\Identity\Domain\User;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Shared\Domain\FixtureLoad;
use App\Core\Site\Domain\LegalRevision;
use App\Core\Site\Domain\ManagedPage;
use Doctrine\DBAL\Platforms\AbstractMySQLPlatform;
use Doctrine\DBAL\Platforms\PostgreSQLPlatform;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\DependencyInjection\Attribute\Autowire;

final readonly class FixtureSafety
{
    public function __construct(
        private EntityManagerInterface $entities,
        #[Autowire('%kernel.environment%')]
        private string $environment,
        #[Autowire('%app.content_model%')]
        private string $contentModel = 'v3',
    ) {
    }

    /** @return array{environment: string, database: string, engine: string, counts: array<string, int>, backupRequired: bool} */
    public function inspect(): array
    {
        $counts = ['managed_page' => 0, 'blog_post' => 0, 'blog_term' => 0, 'media_asset' => 0, 'legal_revision' => 0, 'contact_request' => 0, 'customer' => 0, 'customer_number' => 0, 'customer_number_change' => 0, 'customer_registration' => 0, 'app_user' => 0, 'fixture_load' => 0];

        foreach (['managed_page' => ManagedPage::class, 'blog_post' => Post::class, 'blog_term' => Term::class, 'media_asset' => MediaAsset::class, 'legal_revision' => LegalRevision::class, 'app_user' => User::class, 'fixture_load' => FixtureLoad::class] as $name => $class) {
            $counts[$name] = $this->entities->getRepository($class)->count([]);
        }

        // Count independent records even when their module is inactive. A reply, delivery or erasure
        // can outlive its original record. FixtureSafetyTablesTest checks the whole migrated schema.
        foreach ([
            'contact_request', 'contact_activity', 'contact_attachment', 'contact_deletion', 'contact_reply',
            'customer', 'customer_number', 'customer_number_change', 'customer_registration', 'insights_daily', 'operators', 'post_comment', 'settings',
            'mail_account', 'mail_archive', 'mail_content_erasure', 'mail_delivery_report', 'mail_event', 'mail_intent', 'mail_suppression',
            'newsletter_campaign', 'newsletter_campaign_recipient', 'newsletter_consent', 'newsletter_erasure',
            'newsletter_list', 'newsletter_list_member', 'newsletter_segment', 'newsletter_subscriber',
        ] as $table) {
            $counts[$table] = (int) $this->entities->getConnection()->fetchOne('SELECT COUNT(*) FROM ' . $table);
        }

        if ('v4' === $this->contentModel) {
            foreach (['page', 'content'] as $table) {
                $counts[$table] = (int) $this->entities->getConnection()->fetchOne('SELECT COUNT(*) FROM ' . $table);
            }
        }
        // The earliest account is the console-created initial admin; every additional account counts as content.
        $first = $this->entities->getRepository(User::class)->findOneBy([], ['createdAt' => 'ASC', 'id' => 'ASC']);

        if (null !== $first && \in_array(Profile::Admin, $first->profiles(), true)) {
            --$counts['app_user'];
        }
        $connection = $this->entities->getConnection();
        $platform = $connection->getDatabasePlatform();
        $engine = match (true) {
            $platform instanceof AbstractMySQLPlatform => 'mariadb',
            $platform instanceof PostgreSQLPlatform    => 'postgres',
            default                                    => 'sqlite',
        };

        $parameters = $connection->getParams();
        $database = 'sqlite' === $engine && isset($parameters['path']) ? $parameters['path'] : $connection->getDatabase() ?? '';

        return ['environment' => $this->environment, 'database' => $database, 'engine' => $engine, 'counts' => $counts, 'backupRequired' => 0 < array_sum($counts)];
    }

}
