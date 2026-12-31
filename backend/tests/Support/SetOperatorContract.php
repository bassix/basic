<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\DemoSetReport;
use App\Core\Fixtures\SetDemo;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Site\Application\AdministerOperator;
use App\Core\Site\Domain\Operator;
use App\Core\Site\Infrastructure\Persistence\OperatorSeeder;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Filesystem\Filesystem;

/** SQLite contract shared by both content models: refusal is read-only and replacement carries no previous values. */
trait SetOperatorContract
{
    private string $directory = '';

    protected function setUp(): void
    {
        self::bootKernel();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        self::getContainer()->get(OperatorSeeder::class)->seed();
        $this->directory = __DIR__ . '/../../var/tmp-codex/set-operator-' . bin2hex(random_bytes(6));
        new Filesystem()->mkdir($this->directory . '/mini/content');
        $head = ['title' => 'About', 'slug' => 'about', 'excerpt' => '', 'imageAlt' => ''];
        file_put_contents(
            $this->directory . '/mini/content/about.en.md',
            "---\n" . json_encode($head, \JSON_THROW_ON_ERROR) . "\n---\nA small studio.\n",
        );
    }

    protected function tearDown(): void
    {
        $entities = self::getContainer()->get(EntityManagerInterface::class);

        foreach ($entities->getRepository(MediaAsset::class)->findBy(['key' => ['demo-mini-picture', 'demo-mini-added', 'demo-mini-example']]) as $asset) {
            new Filesystem()->remove([
                WorkerStorage::media() . '/private/' . $asset->id,
                WorkerStorage::media() . '/public/' . $asset->id,
                WorkerStorage::media() . '/protected/' . $asset->id,
            ]);
        }
        new Filesystem()->remove($this->directory);
        parent::tearDown();
    }

    public function testMissingRequiredKeysRefuseFirstLoadAndOverwriteWithoutWrites(): void
    {
        $record = SetOperatorFixture::record();
        unset($record['street'], $record['publicPhone'], $record['registerNumber']);
        $this->manifest($record);
        $this->assertRefused(false, 'missing required keys: street, publicPhone, registerNumber');
        $this->manifest(SetOperatorFixture::record());
        self::assertSame('loaded', $this->load(false));
        $this->manifest($record);
        $this->assertRefused(true, 'missing required keys: street, publicPhone, registerNumber');
    }

    public function testLoadOverDemoAndSecondOverwriteClearOmittedOptionalKeys(): void
    {
        self::assertNotNull($this->stored()['mobile']);
        self::assertNotNull($this->stored()['vatId']);
        $this->manifest(SetOperatorFixture::record());
        self::assertSame('loaded', $this->load(false));
        $this->assertReplacement();
        $notices = $this->notices();
        self::assertCount(1, $notices);
        self::assertStringStartsWith('Operator optional keys cleared:', $notices[0]);
        self::assertStringContainsString('mobile', $notices[0]);
        self::assertStringNotContainsString('developerCompany', $notices[0], 'The seeded developer company was already empty.');
        self::assertStringNotContainsString('mini.example', $notices[0]);

        $this->operator()->replace([
            ...$this->stored(),
            'mobile'           => '+49 30 5550199',
            'developerCompany' => 'Previous Developer',
            'vatId'            => 'PREVIOUS-VAT',
        ]);
        self::assertSame('unchanged', $this->load(false));
        self::assertSame('PREVIOUS-VAT', $this->stored()['vatId']);
        self::assertSame([], $this->notices());
        self::assertSame('replaced', $this->load(true));
        $this->assertReplacement();
        self::assertSame(['Operator optional keys cleared: mobile, vatId, developerCompany.'], $this->notices());
        self::assertSame('replaced', $this->load(true));
        $this->assertReplacement();
        self::assertSame([], $this->notices(), 'Already empty keys are not reported as cleared again.');
    }

    public function testAbsentOperatorPreservesRecordButEmptyAndMalformedOperatorsRefuse(): void
    {
        $before = $this->stored();
        $this->manifest();
        self::assertSame('loaded', $this->load(false));
        self::assertSame('replaced', $this->load(true));
        self::assertSame($before, $this->stored());
        self::assertSame([], $this->notices());

        foreach ([new \stdClass(), null, [], 'invalid'] as $operator) {
            $this->manifest($operator);
            $this->assertRefused(true, $operator instanceof \stdClass ? 'missing required keys:' : 'must be an object');
        }
    }

    public function testInvalidOptionalValueRefusesBeforeAnyWritesWithoutEchoingTheValue(): void
    {
        $this->manifest([...SetOperatorFixture::record(), 'developerEmail' => 'private-canary-invalid']);
        $this->assertRefused(false, 'invalid keys: developerEmail');
        $this->manifest([...SetOperatorFixture::record(), 'private-canary-invalid' => 'value']);
        $this->assertRefused(false, 'unknown keys');
    }

    public function testCompleteRecordAlsoCreatesAMissingOperator(): void
    {
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $stored = $entities->find(Operator::class, 1);
        self::assertInstanceOf(Operator::class, $stored);
        $entities->remove($stored);
        $entities->flush();
        $this->manifest(SetOperatorFixture::record());
        self::assertSame('loaded', $this->load(false));
        $this->assertReplacement();
        self::assertSame([], $this->notices(), 'Creating an operator clears no previous values.');
    }

    public function testNonDemoOperatorIsExplicitlyPreservedUntilOverwrite(): void
    {
        $this->operator()->replace([...SetOperatorFixture::record(), 'legalName' => 'Edited Operator']);
        $this->manifest(SetOperatorFixture::record());
        self::assertSame('loaded', $this->load(false));
        self::assertSame('Edited Operator', $this->stored()['legalName']);
        self::assertSame(['Operator preserved: existing non-demo record; use --overwrite to replace it.'], $this->notices());
        self::assertSame('replaced', $this->load(true));
        $this->assertReplacement();
        self::assertSame([], $this->notices(), 'Replacing a record whose omitted keys were empty clears no values.');
    }

    public function testFirstMediaLoadAndRepeatedOverwriteReportNoEmptyKeysAsCleared(): void
    {
        new Filesystem()->mkdir($this->directory . '/mini/media');
        copy(__DIR__ . '/../../../fixtures/demo/web-agency/media/start.jpg', $this->directory . '/mini/media/picture.jpg');
        file_put_contents(
            $this->directory . '/mini/media/picture.jpg.json',
            '{"metadata":{"title":{"en":"Current title"},"alt":{"en":"Current alternative"}}}',
        );
        $this->manifest();
        $path = $this->directory . '/mini/set.json';
        $data = json_decode((string) file_get_contents($path), true, 32, \JSON_THROW_ON_ERROR);
        $data['gallery'] = [['id' => 'picture']];
        $data['archives'] = [['id' => 'example', 'titles' => array_fill_keys(['en', 'de', 'pl', 'fr', 'es', 'nl', 'it'], 'Example')]];
        new Filesystem()->dumpFile($this->directory . '/mini/examples/example/readme.md', 'Small valid archive.');
        file_put_contents($path, json_encode($data, \JSON_THROW_ON_ERROR));
        self::assertSame('loaded', $this->load(false));
        self::assertSame([], $this->notices());
        self::assertSame('replaced', $this->load(true));
        self::assertSame([], $this->notices());
    }

    public function testMediaOverwriteClearsOmittedMetadataLanguagesAndFolder(): void
    {
        new Filesystem()->mkdir($this->directory . '/mini/media');
        $image = $this->directory . '/mini/media/picture.jpg';
        copy(__DIR__ . '/../../../fixtures/demo/web-agency/media/start.jpg', $image);
        $this->manifest();
        $manifest = json_decode((string) file_get_contents($this->directory . '/mini/set.json'), true, 32, \JSON_THROW_ON_ERROR);
        $manifest['gallery'] = [['id' => 'picture', 'folder' => 'Previous folder']];
        file_put_contents($this->directory . '/mini/set.json', json_encode($manifest, \JSON_THROW_ON_ERROR));
        file_put_contents($image . '.json', json_encode(['metadata' => [
            'title'   => ['en' => 'Previous title', 'de' => 'Alter Titel'],
            'alt'     => ['en' => 'Previous alternative', 'de' => 'Alte Alternative'],
            'caption' => ['en' => 'Previous caption'],
        ]], \JSON_THROW_ON_ERROR));
        self::assertSame('loaded', $this->load(false));
        $original = $this->image();
        self::assertNotNull($original->folder);
        self::assertSame('Previous caption', $original->caption['en']);
        $id = $original->id;

        unset($manifest['gallery'][0]['folder']);
        file_put_contents($this->directory . '/mini/set.json', json_encode($manifest, \JSON_THROW_ON_ERROR));
        file_put_contents($image . '.json', '{"metadata":{"title":{"en":"Current title"}}}');
        self::assertSame('replaced', $this->load(true));
        $replaced = $this->image();
        self::assertSame($id, $replaced->id, 'Unchanged image bytes keep the asset identity.');
        self::assertSame(['en' => 'Current title'], $replaced->title);
        self::assertSame([], $replaced->caption);
        self::assertArrayNotHasKey('de', $replaced->alt);
        self::assertNotContains('Previous alternative', $replaced->alt);
        self::assertNull($replaced->folder);
        self::assertCount(1, $this->notices());
        self::assertStringContainsString('Media picture optional keys cleared: folder,', $this->notices()[0]);
        self::assertStringContainsString('title.de', $this->notices()[0]);
        self::assertStringContainsString('caption', $this->notices()[0]);
    }

    private function image(): MediaAsset
    {
        $entities = self::getContainer()->get(EntityManagerInterface::class);
        $entities->clear();
        $asset = $entities->getRepository(MediaAsset::class)->findOneBy(['key' => 'demo-mini-picture']);

        return $asset instanceof MediaAsset ? $asset : throw new \LogicException('The set imported its image.');
    }

    private function assertReplacement(): void
    {
        $stored = $this->stored();

        foreach (SetOperatorFixture::record() as $key => $value) {
            self::assertSame($value, $stored[$key], $key);
        }

        foreach (['mobile', 'whatsapp', 'vatId', 'economicId', 'developerCompany', 'responsiblePerson'] as $key) {
            self::assertNull($stored[$key], $key);
        }
        self::assertSame([], $stored['representatives']);
        self::assertSame([], $stored['moderationRecipients']);
    }

    private function assertRefused(bool $overwrite, string $reason): void
    {
        $before = $this->databaseRows();

        try {
            $this->load($overwrite);
            self::fail('An invalid operator must refuse the whole set.');
        } catch (\RuntimeException $error) {
            self::assertStringContainsString('Set "mini" operator', $error->getMessage());
            self::assertStringContainsString($reason, $error->getMessage());
            self::assertStringNotContainsString('private-canary-invalid', $error->getMessage());
        }
        self::assertSame($before, $this->databaseRows());
    }

    /** @return array<string, list<array<string, mixed>>> */
    private function databaseRows(): array
    {
        return TableSnapshot::database(self::getContainer()->get(Connection::class));
    }

    /** @return array<string, mixed> */
    private function stored(): array
    {
        self::getContainer()->get(EntityManagerInterface::class)->clear();

        return $this->operator()->record() ?? throw new \LogicException('The test seeded an operator.');
    }

    private function operator(): AdministerOperator
    {
        return self::getContainer()->get(AdministerOperator::class);
    }

    /** @return list<string> */
    private function notices(): array
    {
        return self::getContainer()->get(DemoSetReport::class)->notices('mini');
    }

    private function load(bool $overwrite): string
    {
        $set = DemoSet::read($this->directory, 'mini');

        return self::getContainer()->get(SetDemo::class)->loadSet($set, $overwrite);
    }

    private function manifest(mixed ...$operator): void
    {
        $data = [
            'name'     => 'mini',
            'receipt'  => 'project-mini-operator',
            'contents' => [['id' => 'about', 'kind' => 'page', 'status' => 'published', 'daysAgo' => 1]],
            'header'   => [['id' => 'about', 'type' => 'page', 'content' => 'about', 'labels' => ['en' => 'About']]],
        ];

        if ([] !== $operator) {
            $data['operator'] = $operator[0];
        }
        file_put_contents($this->directory . '/mini/set.json', json_encode($data, \JSON_THROW_ON_ERROR));
    }
}
