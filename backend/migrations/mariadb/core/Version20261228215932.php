<?php

declare(strict_types=1);

namespace DoctrineMigrations\Core;

use App\Core\Insights\Infrastructure\Persistence\StoredPersonPaths;
use App\Core\Shared\Infrastructure\Persistence\StreamingMigration;
use Doctrine\DBAL\Schema\Schema;

final class Version20261228215932 extends StreamingMigration
{
    public function getDescription(): string
    {
        return 'Merge newsletter access links into clean statistics paths (#2972).';
    }

    public function up(Schema $schema): void
    {
        $this->stream('insights_daily', new StoredPersonPaths($this->connection)->statements($this->releasePage(...)));
    }

    public function down(Schema $schema): void
    {
        // The schema is unchanged. Restoring credentials would undo the privacy fix.
    }
}
