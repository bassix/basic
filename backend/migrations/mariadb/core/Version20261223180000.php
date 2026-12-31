<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Insights\Infrastructure\Persistence\StoredPersonPaths;
use Doctrine\DBAL\ParameterType;
use Doctrine\DBAL\Schema\Schema;
use Doctrine\Migrations\AbstractMigration;

final class Version20261223180000 extends AbstractMigration
{
    public function getDescription(): string
    {
        return 'Statistics keeps no e-mail address and no telephone number of a path (#2654).';
    }

    public function up(Schema $schema): void
    {
        foreach (new StoredPersonPaths($this->connection)->statements() as [$sql, $parameters]) {
            // SQL: counts move to the masked path of the same day; nothing of the structure changes.
            $this->addSql($sql, $parameters, array_map(static fn (int|string $value): ParameterType => \is_int($value) ? ParameterType::INTEGER : ParameterType::STRING, $parameters));
        }
    }

    public function down(Schema $schema): void
    {
        // The addresses are gone on purpose.
    }
}
