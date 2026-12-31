<?php

declare(strict_types=1);

namespace App\Tests\Integration\Media;

use App\Core\Blog\Application\LanguageStateStore;
use App\Core\Blog\Domain\BlogContent;
use App\Core\Blog\Domain\LanguageState;
use App\Core\Blog\Domain\LanguageStatus;
use App\Core\Blog\Domain\Post;
use App\Core\Blog\Domain\PostTranslation;
use App\Core\Blog\Domain\Snapshot;
use App\Core\Content\Application\Blocks\BlockStore;
use App\Core\Content\Domain\Block;
use App\Core\Media\Application\MediaRelease;
use App\Core\Media\Application\PublicMediaUses;
use App\Core\Media\Application\ReleaseInventory;
use App\Core\Media\Domain\MediaAsset;
use App\Core\Media\Infrastructure\NoPublicMediaUses;
use App\Core\Shared\Application\Clock;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Bundle\FrameworkBundle\Test\KernelTestCase;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;
use Symfony\Component\Yaml\Yaml;

final class ReleaseInventoryTest extends KernelTestCase
{
    private string $storage = '';

    /** @var list<string> */
    private array $directories = [];

    protected function setUp(): void
    {
        $this->storage = realpath(sys_get_temp_dir()) . '/basic-848-inventory-' . Uuid::v7()->toRfc4122();
        new Filesystem()->mkdir($this->storage);
    }

    protected function tearDown(): void
    {
        new Filesystem()->remove($this->storage);
        parent::tearDown();
    }

    public function testBlogSwitchKeepsPageEvidenceAndBothFiles(): void
    {
        $page = $this->asset();
        $post = $this->asset();
        $this->post($page, 'published', '2020-01-01', kind: 'page');
        $this->post($post, 'published', '2020-01-01');
        $uses = self::getContainer()->get(PublicMediaUses::class);
        $gate = self::getContainer()->get(\App\Core\Shared\Application\ModuleGate::class);
        $now = self::getContainer()->get(Clock::class)->now();
        $before = $uses->at($now);
        $revision = $uses->revision();
        self::assertEqualsCanonicalizing([$page, $post], array_column($before, 'assetId'));
        $gate->change(\App\Core\Shared\Module\ModuleRegistry::BLOG, false, cascade: true);
        self::assertSame([$page], array_column($uses->at($now), 'assetId'));
        self::assertNotSame($revision, $uses->revision());

        foreach ($this->directories as $directory) {
            self::assertFileExists($directory . '/8.webp');
        }
        $gate->change(\App\Core\Shared\Module\ModuleRegistry::BLOG, true);
        self::assertSame($revision, $uses->revision());
        self::assertSame($before, $uses->at($now));
    }

    public function testDemoPublicUsesKeepTheirRevisionAndOrder(): void
    {
        // Freeze the demo clock and generated identifiers so the ordered evidence is reproducible.
        $now = new \DateTimeImmutable('2026-12-01T12:00:00Z');
        $directory = __DIR__ . '/../../../../fixtures/demo';
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $uuid = static fn (string $key): string => Uuid::v5(Uuid::fromString(Uuid::NAMESPACE_URL), $key)->toRfc4122();

        /** @var array<string, array{daysAgo: int, image?: string, status?: string}> $posts */
        $posts = Yaml::parseFile($directory . '/blog.yaml')['posts'];

        foreach ($posts as $key => $row) {
            $id = $uuid($key);
            $published = $now->modify(sprintf('%+d days', -$row['daysAgo']));
            $em->persist(new Post($id, [], $row['status'] ?? 'published', $published, isset($row['image']) ? $uuid($row['image']) : null));

            foreach (BlogContent::LOCALES as $locale) {
                $text = (string) file_get_contents($directory . '/blog/' . $key . '.' . $locale . '.md');
                $body = str_replace('{{eventDate}}', $published->modify('+14 days')->format('Y-m-d'), trim(explode("\n---\n", $text, 2)[1]));
                $em->persist(new PostTranslation($uuid($key . '.' . $locale), $id, $locale, $key, $key, '', $body));
            }
        }
        $em->flush();
        $uses = self::getContainer()->get(PublicMediaUses::class);
        self::assertSame([
            // Document links changed BodyMediaBlocks and PublicBlocks (#2636), both hashed by CurrentBlogImages.
            // The second hash still pins the same ordered demo uses.
            'a8100e6c88f4297964551bbc9fc549af05977c6ee2552b0bd28da2bdfc22c58a',
            '3c6e89f8f978264db58013f2754f39c2a3dfc5816a83533eb5b715c22bd98ad5',
        ], [$uses->revision(), hash('sha256', json_encode($uses->at($now), JSON_THROW_ON_ERROR))]);
    }

    public function testOnlyCurrentParsedPublicEvidenceAndExactOperatorSetAuthorize(): void
    {
        $current = $this->asset();
        $draft = $this->asset();
        $scheduled = $this->asset();
        $unusedKey = $this->asset();
        $this->post($current, 'published', '2000-01-01', "```bx-image\n{\"id\":\"" . $current . "\"}\n```");
        $this->post($draft, 'draft', '2000-01-01');
        $this->post($scheduled, 'published', '2040-01-01');
        $this->post(null, 'published', '2000-01-01', 'Plain ID: ' . $unusedKey . "\n\n![untrusted](/media/" . $unusedKey . ")\n\n```text\n" . $unusedKey . "\n```");
        self::getContainer()->get(EntityManagerInterface::class)->getConnection()->update('media_asset', ['title' => '{"en":"Working note, do not publish"}', 'alt' => '{"en":"Our logo"}'], ['id' => $current]);
        $port = $this->inventory();
        $time = self::getContainer()->get(Clock::class)->now();
        $report = $port->report($time);
        self::assertSame($report, $port->report($time));
        self::assertSame([$current], array_column($report['candidates'], 'id'));
        self::assertSame([$scheduled], array_unique(array_column($report['scheduled'], 'assetId')));
        self::assertCount(2, $report['candidates'][0]['evidence']);
        self::assertStringNotContainsString('PRIVATE-BODY-CANARY', json_encode($report, JSON_THROW_ON_ERROR));
        self::assertNull($this->row($current)->releasedProfile);
        self::assertSame(['released' => 1, 'unchanged' => 0], $port->apply($report, $report['digest'], [$current], 'operator-test', 'approval-848'));
        self::assertSame(['released' => 0, 'unchanged' => 1], $port->apply($report, $report['digest'], [$current], 'operator-test', 'approval-848'));
        self::assertSame(2, $this->row($current)->version);
        // The inventory shows no name before the release, so it gives none: the image is public under the plain address (#2596).
        self::assertNull($this->row($current)->publicName);
        self::assertSame($this->row($current)->variants[0]['url'], $this->row($current)->toItem()['publicUrl']);
        self::assertNull($this->row($draft)->publicName);
        self::assertNull($this->row($draft)->releasedProfile);
        self::assertNull($this->row($scheduled)->releasedProfile);
        self::assertNull($this->row($unusedKey)->releasedProfile);
        self::assertSame($report['digest'], $this->row($current)->releaseEvidence['decision']['reportDigest'] ?? null);
    }

    /** No approval of a report releases a picture nobody described (#2598, R-35-30e). */
    public function testAnImageWithoutADescriptionStaysPrivateAndTheReportNamesIt(): void
    {
        $described = $this->asset();
        $empty = $this->asset([]);
        $blank = $this->asset(['en' => '  ']);
        $port = $this->inventory();
        $external = [$described => 'Approved preview', $empty => 'Approved preview', $blank => 'Approved preview'];
        $report = $port->report(self::getContainer()->get(Clock::class)->now(), $external);

        self::assertSame([$described], array_column($report['candidates'], 'id'));
        self::assertEqualsCanonicalizing([['id' => $empty, 'reason' => 'alt_missing'], ['id' => $blank, 'reason' => 'alt_missing']], $report['invalid']);

        try {
            $port->apply($report, $report['digest'], [$described, $empty], 'operator-test', 'approval-2598');
            self::fail('An undescribed image cannot be approved.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::Validation, $error->reason);
        }
        self::assertNull($this->row($empty)->releasedProfile);
        self::assertSame(['released' => 1, 'unchanged' => 0], $port->apply($report, $report['digest'], [$described], 'operator-test', 'approval-2598'));
        self::assertNull($this->row($empty)->releasedProfile);
        self::assertNull($this->row($blank)->releasedProfile);
    }

    public function testInterveningRevokeNeverReleasesAgainAndBytesArePreserved(): void
    {
        $id = $this->asset();
        $port = $this->inventory();
        $report = $port->report(self::getContainer()->get(Clock::class)->now(), [$id => 'Approved external campaign preview']);
        $port->apply($report, $report['digest'], [$id], 'operator-test', 'approval-848');
        self::getContainer()->get(MediaRelease::class)->change($id, ['version' => 2, 'released' => false], 'operator-test');

        try {
            $port->apply($report, $report['digest'], [$id], 'operator-test', 'approval-848');
            self::fail('A stale inventory must not undo revocation.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::VersionConflict, $error->reason);
        }
        self::assertNull($this->row($id)->releasedProfile);
        self::assertSame(3, $this->row($id)->version);
        self::assertFileExists($this->directories[0] . '/8.webp');
    }

    public function testChangedSourceOrClockBoundaryRejectsBeforeAnyGrant(): void
    {
        $id = $this->asset();
        $this->post($id, 'published', '2030-01-01');
        $port = $this->inventory();
        $report = $port->report(new \DateTimeImmutable('2029-01-01T00:00:00Z'), [$id => 'External approval does not waive the clock boundary']);

        try {
            $port->apply($report, $report['digest'], [$id], 'operator-test', 'approval-848');
            self::fail('The publication boundary needs a refreshed reviewed inventory.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::VersionConflict, $error->reason);
        }
        self::assertNull($this->row($id)->releasedProfile);
    }

    public function testRetainedOriginalBelongsToTheImageButUnrelatedBytesDoNot(): void
    {
        $id = $this->asset();
        $folder = $this->storage . '/private/' . $id;
        new Filesystem()->mkdir($folder);
        $old = 'original-' . hash('sha256', 'older') . '.png';
        $foreign = 'original-' . hash('sha256', 'other') . '.png';
        file_put_contents($folder . '/' . $old, 'older');
        file_put_contents($folder . '/' . $foreign, 'wrong');
        self::assertSame(['private/' . $id . '/' . $foreign], $this->inventory()->report(new \DateTimeImmutable())['orphanEntries']);
    }

    public function testTrashKeepsDiskOwnershipButCannotBeApprovedFromAnInventory(): void
    {
        $id = $this->asset();
        $port = $this->inventory();
        $time = self::getContainer()->get(Clock::class)->now();
        $report = $port->report($time, [$id => '1816-public-use-canary']);
        $image = $this->row($id);
        $image->trash(['kind' => 'trash']);
        self::getContainer()->get(EntityManagerInterface::class)->flush();
        $oldDirectory = $this->storage . '/public/' . $id . '/v0-' . str_repeat('b', 64);
        new Filesystem()->mkdir($oldDirectory);
        file_put_contents($oldDirectory . '/8.webp', 'retained-replaced-variant-canary');
        $fresh = $port->report($time, [$id => '1816-public-use-canary']);
        self::assertSame([], $fresh['candidates']);
        self::assertSame([], $fresh['unknown']);
        self::assertSame([], $fresh['orphanEntries']);
        self::assertFileExists($this->directories[0] . '/8.webp');

        try {
            $port->apply($report, $report['digest'], [$id], 'operator-test', 'approval-1816');
            self::fail('The pre-trash inventory must not republish trash.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::VersionConflict, $error->reason);
        }
        self::assertNull($this->row($id)->releasedProfile);
    }

    public function testUnexpectedSelectionsAndTamperedReportCannotWidenApproval(): void
    {
        $one = $this->asset();
        $two = $this->asset();
        $port = $this->inventory();
        $report = $port->report(self::getContainer()->get(Clock::class)->now(), [$one => 'Reviewed external use']);

        try {
            $port->apply($report, $report['digest'], [$one, $two], 'operator-test', 'approval-848');
            self::fail('An unknown candidate cannot be opportunistically released.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::Validation, $error->reason);
        }
        self::assertNull($this->row($one)->releasedProfile);
        self::assertNull($this->row($two)->releasedProfile);
        $report['external'][$two] = 'Forged use';

        try {
            $port->apply($report, $report['digest'], [$one, $two], 'operator-test', 'approval-848');
            self::fail('Modified report must fail its digest.');
        } catch (Rejected $error) {
            self::assertSame(Rejection::Validation, $error->reason);
        }
    }

    public function testActualParserDecodesEscapesAndIgnoresOrdinaryCode(): void
    {
        $id = $this->asset();
        $escaped = '\\u0030' . substr(strtoupper($id), 1);
        $this->post(null, 'published', '2000-01-01', "~~~bx-image\n{\"id\":\"" . $escaped . "\"}\n~~~\n\nPRIVATE-BODY-CANARY");
        $this->post(null, 'published', '2000-01-01', "````text\n```bx-image\n{\"id\":\"" . $id . "\"}\n```\n````");
        $evidence = self::getContainer()->get(PublicMediaUses::class)->at(self::getContainer()->get(Clock::class)->now());
        self::assertCount(1, $evidence);
        self::assertSame($id, $evidence[0]['assetId']);
        self::assertSame('body', $evidence[0]['placement']);
    }

    public function testAnImageUsedOnlyInAPublishedBlockIsEvidence(): void
    {
        $block = $this->asset();
        $hidden = $this->asset();
        $draftOnly = $this->asset();
        $published = $this->post(null, 'published', '2000-01-01');
        $draft = $this->post(null, 'draft', '2000-01-01');
        $store = self::getContainer()->get(BlockStore::class);
        $store->replace($published, [new Block(Uuid::v7()->toRfc4122(), 'image', 1, ['media' => $block, 'variant' => 'full'], []), new Block(Uuid::v7()->toRfc4122(), 'image', 1, ['media' => $hidden, 'variant' => 'full'], [], ['en'])]);
        $store->replace($draft, [new Block(Uuid::v7()->toRfc4122(), 'image', 1, ['media' => $draftOnly, 'variant' => 'full'], [])]);
        $evidence = self::getContainer()->get(PublicMediaUses::class)->at(self::getContainer()->get(Clock::class)->now());

        self::assertCount(1, $evidence, 'a block omitted in the language and the blocks of a draft are no public use');
        self::assertSame([$block, 'block', 'current'], [$evidence[0]['assetId'], $evidence[0]['placement'], $evidence[0]['state']]);
    }

    public function testOnlyPublishedLanguagesAndTheirPublishedSnapshotCount(): void
    {
        $live = $this->asset();
        $draftBody = $this->asset();
        $draftBlock = $this->asset();
        $post = $this->post(null, 'published', '2000-01-01');
        $states = self::getContainer()->get(LanguageStateStore::class);
        $snapshot = static fn (string $kind, string $locale, string $body, string $media): Snapshot => new Snapshot(Uuid::v7()->toRfc4122(), $post, $locale, $kind, [['id' => Uuid::v7()->toRfc4122(), 'type' => 'image', 'version' => 1, 'shared' => ['media' => $media, 'variant' => 'full'], 'translations' => [], 'omittedIn' => []]], 'T', 't-' . $locale, '', $body, null, null, false, false, null, new \DateTimeImmutable('2000-01-01'), null, hash('sha256', $kind . $locale));
        $published = $snapshot('published', 'en', '', $live);
        $draft = $snapshot('draft', 'de', "```bx-image\n{\"id\":\"" . $draftBody . "\"}\n```", $draftBlock);
        $states->addSnapshot($published);
        $states->addSnapshot($draft);
        $states->save(new LanguageState($post, 'en', LanguageStatus::Published, null, $published->id, null, new \DateTimeImmutable('2000-01-01')));
        $states->save(new LanguageState($post, 'de', LanguageStatus::Draft, $draft->id));
        $evidence = self::getContainer()->get(PublicMediaUses::class)->at(self::getContainer()->get(Clock::class)->now());

        self::assertSame([[$live, 'en', 'block']], array_map(static fn (array $row): array => [$row['assetId'], $row['locale'], $row['placement']], $evidence), 'an image only in a draft language is no public use');
    }

    public function testWithoutAProviderNoPublicUseAuthorizesRelease(): void
    {
        $this->post($this->asset(), 'published', '2000-01-01');
        $report = $this->inventory(new NoPublicMediaUses())->report(self::getContainer()->get(Clock::class)->now());

        self::assertSame(hash('sha256', ''), $report['sourceRevision']);
        self::assertSame([], $report['candidates']);
    }

    private function inventory(?PublicMediaUses $uses = null): ReleaseInventory
    {
        return new \App\Core\Media\Infrastructure\DoctrineReleaseInventory(self::getContainer()->get(EntityManagerInterface::class), $uses ?? self::getContainer()->get(PublicMediaUses::class), new \App\Core\Media\Infrastructure\VerifiedMediaFiles($this->storage), self::getContainer()->get(\App\Core\Media\Application\MediaWriteLock::class), self::getContainer()->get(Clock::class), self::getContainer()->get(\App\Core\Shared\Application\Transaction::class), $this->storage);
    }

    /** @param array<string, string> $alt */
    private function asset(array $alt = ['en' => 'Our logo']): string
    {
        $id = Uuid::v7()->toRfc4122();
        $hash = str_repeat('a', 64);
        $directory = $this->storage . '/public/' . $id . '/v1-' . $hash;
        $this->directories[] = $directory;
        new Filesystem()->mkdir($directory);
        $image = imagecreatetruecolor(8, 8);
        self::assertNotFalse($image);
        imagewebp($image, $directory . '/8.webp');
        $asset = new MediaAsset($id, $hash);
        $asset->key = 'logo-' . $id;
        $asset->alt = $alt;
        $asset->addVariant(8, 8, (int) filesize($directory . '/8.webp'));
        $asset->markReady();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($asset);
        $em->flush();

        return $id;
    }

    private function post(?string $id, string $status, string $at, string $body = 'PRIVATE-BODY-CANARY', string $kind = 'post'): string
    {
        $post = new Post(Uuid::v7()->toRfc4122(), [], $status, 'published' === $status ? new \DateTimeImmutable($at) : null, $id, kind: $kind);
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($post);
        $em->persist(new PostTranslation(Uuid::v7()->toRfc4122(), $post->id, 'en', 'Synthetic public title', 'post-' . $post->id, '', $body));
        $em->flush();

        return $post->id;
    }

    private function row(string $id): MediaAsset
    {
        $em = self::getContainer()->get(EntityManagerInterface::class);

        if (!$em->isOpen()) {
            $em = self::getContainer()->get('doctrine')->resetManager();
        }
        $asset = $em->find(MediaAsset::class, $id);
        self::assertInstanceOf(MediaAsset::class, $asset);
        $em->refresh($asset);

        return $asset;
    }
}
