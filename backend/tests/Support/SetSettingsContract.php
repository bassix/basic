<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Fixtures\DemoSet;
use App\Core\Fixtures\SetDemo;
use App\Core\Site\Application\SiteRepository;
use App\Core\Site\Domain\Settings;
use App\Core\Site\Infrastructure\Persistence\SettingsSeeder;
use Doctrine\DBAL\Connection;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Filesystem\Filesystem;

/** Both writers must persist the same set preferences and preserve everything the set did not declare. */
trait SetSettingsContract
{
    private string $directory = '';
    private bool $shareFixture = false;

    /** @var list<string> */
    private array $shareMedia = [];

    protected function setUp(): void
    {
        self::bootKernel();
        self::getContainer()->get(SettingsSeeder::class)->seed();
        $this->directory = __DIR__ . '/../../var/tmp-codex/set-settings-' . bin2hex(random_bytes(6));
        new Filesystem()->mkdir($this->directory . '/mini/content');
        $head = ['title' => 'About', 'slug' => 'about', 'excerpt' => 'About the studio', 'imageAlt' => ''];
        file_put_contents(
            $this->directory . '/mini/content/about.en.md',
            "---\n" . json_encode($head, \JSON_THROW_ON_ERROR)
            . "\n---\nA small studio.\n",
        );
    }

    protected function tearDown(): void
    {
        $storage = self::getContainer()->getParameter('app.media_dir');

        foreach ($this->shareMedia as $id) {
            new Filesystem()->remove([$storage . '/private/' . $id, $storage . '/public/' . $id]);
        }
        new Filesystem()->remove($this->directory);
        parent::tearDown();
    }

    public function testSameSetShareImageFirstLoadOverwriteClearAndInvalidRecovery(): void
    {
        $this->shareFixture = true;
        $this->shareImageFile(1600, 900, 20);
        $this->manifest(['defaultShareImage' => 'og-default']);

        try {
            self::assertSame('loaded', $this->load(false));
            self::assertSame('og-default', $this->storedSettings()['defaultShareImage']);
            $reference = self::getContainer()->get(\App\Core\Media\Application\MediaReferences::class);
            $first = $reference->publicImageByKey('og-default', 'de');
            self::assertNotNull($first);
            self::assertSame('Public share image', $first['alt']);
            self::assertNotEmpty(array_filter($first['variants'], static fn (array $variant): bool => $variant['width'] >= 1200 && $variant['height'] >= 630));

            $this->shareImageFile(1600, 900, 90);
            self::assertSame('replaced', $this->load(true));
            $replacement = $reference->publicImageByKey('og-default', 'de');
            self::assertNotNull($replacement);
            self::assertNotSame($first, $replacement);
            self::assertSame('og-default', $this->storedSettings()['defaultShareImage']);

            $this->shareImageFile(1600, 900, 140);
            $this->manifest();
            self::assertSame('replaced', $this->load(true));
            self::assertSame('og-default', $this->storedSettings()['defaultShareImage']);
            $this->manifest(['defaultShareImage' => null]);
            self::assertSame('replaced', $this->load(true));
            self::assertNull($this->storedSettings()['defaultShareImage']);

            $this->manifest(['defaultShareImage' => 'og-default']);
            $this->shareImageFile(400, 200, 30);
            $this->assertRefusedWithoutWrites(true, 'defaultShareImage');
            $this->shareFixture = false;
            $this->manifest(['defaultShareImage' => 'missing-share-image']);
            $this->assertRefusedWithoutWrites(true, 'defaultShareImage');
        } finally {
            $this->shareMedia = self::getContainer()->get(Connection::class)->fetchFirstColumn("SELECT id FROM media_asset WHERE filename = 'share.jpg'");
        }
    }

    public function testFirstLoadReloadAndOverwriteApplyOnlyDeclaredPreferences(): void
    {
        $declared = [
            'contactConfirmation'     => true,
            'contactNotifyOperator'   => false,
            'legalTerms'              => true,
            'legalShowTemplateNotice' => false,
            'accountHeaderLink'       => false,
            'fontPreset'              => 'serif',
            'cookieNoticeEnabled'     => true,
        ];
        $before = $this->storedSettings();
        $this->manifest($declared);
        self::assertSame('loaded', $this->load(false));
        $loaded = $this->storedSettings();
        self::assertSame([...$before, ...$declared], $loaded);

        $settings = $this->settings();
        $settings->changeContent(false, true, 67, false, true, 'list');
        $settings->changeCookieNotice(false, ['en' => 'An operator-owned notice.']);
        $settings->changeIdentity('Operator name', 'en', ['en'], '#123456', null, null, 'system', true);
        self::getContainer()->get(SiteRepository::class)->saveSettings($settings);
        $edited = $this->storedSettings();

        self::assertSame('unchanged', $this->load(false));
        self::assertSame($edited, $this->storedSettings());
        self::assertSame('replaced', $this->load(true));
        self::assertSame([...$edited, ...$declared], $this->storedSettings());

        $this->manifest(['fontPreset' => null]);
        self::assertSame('replaced', $this->load(true));
        self::assertSame([...$edited, ...$declared, 'fontPreset' => null], $this->storedSettings());
    }

    public function testAbsentOrEmptySettingsPreserveSavedPreferences(): void
    {
        $settings = $this->settings();
        $settings->changeContent(true, false, 67, true, false, 'list');
        self::getContainer()->get(SiteRepository::class)->saveSettings($settings);
        $before = $this->storedSettings();
        $this->manifest();
        self::assertSame('loaded', $this->load(false));
        self::assertSame($before, $this->storedSettings());
        self::assertSame('replaced', $this->load(true));
        self::assertSame($before, $this->storedSettings());
        $this->manifest(new \stdClass());
        self::assertSame('replaced', $this->load(true));
        self::assertSame($before, $this->storedSettings());
    }

    public function testInvalidSettingsPreventInitialAndOverwriteWrites(): void
    {
        $this->manifest(['contactConfirmation' => true, 'siteName' => 'Private canary']);
        $this->assertRefusedWithoutWrites(false, 'siteName');
        $this->manifest(['fontPreset' => 'system']);
        self::assertSame('loaded', $this->load(false));
        self::assertSame('system', $this->storedSettings()['fontPreset']);
        $this->manifest(['contactConfirmation' => 'false']);
        $this->assertRefusedWithoutWrites(true, 'contactConfirmation');
    }

    private function shareImageFile(int $width, int $height, int $color): void
    {
        if ($width < 1 || $height < 1 || $color < 0 || $color > 255) {
            self::fail('Share image dimensions must be positive and color must be between 0 and 255.');
        }
        new Filesystem()->mkdir($this->directory . '/mini/media');
        $image = imagecreatetruecolor($width, $height);
        self::assertNotFalse($image);
        $fill = imagecolorallocate($image, $color, $color, $color);
        self::assertNotFalse($fill);
        imagefill($image, 0, 0, $fill);
        imagejpeg($image, $this->directory . '/mini/media/share.jpg');
        file_put_contents($this->directory . '/mini/media/share.jpg.json', json_encode(
            ['metadata' => ['alt' => array_fill_keys(Settings::LOCALES, 'Public share image')]],
            \JSON_THROW_ON_ERROR,
        ));
    }

    private function assertRefusedWithoutWrites(bool $overwrite, string $key): void
    {
        $before = $this->databaseRows();

        try {
            $this->load($overwrite);
            self::fail('Invalid settings must refuse the set.');
        } catch (\InvalidArgumentException $error) {
            self::assertStringContainsString('Set "mini"', $error->getMessage());
            self::assertStringContainsString('key "' . $key . '"', $error->getMessage());
        }
        self::assertSame($before, $this->databaseRows(), 'Refusal must not change any database row.');
    }

    /** @return array<string, list<array<string, mixed>>> */
    private function databaseRows(): array
    {
        return TableSnapshot::database(self::getContainer()->get(Connection::class));
    }

    private function settings(): Settings
    {
        $settings = self::getContainer()->get(SiteRepository::class)->settings();
        self::assertInstanceOf(Settings::class, $settings);

        return $settings;
    }

    /** @return array<string, mixed> */
    private function storedSettings(): array
    {
        $settings = $this->settings();
        self::getContainer()->get(EntityManagerInterface::class)->refresh($settings);

        return get_object_vars($settings);
    }

    private function load(bool $overwrite): string
    {
        $set = DemoSet::read($this->directory, 'mini');

        return self::getContainer()->get(SetDemo::class)->loadSet($set, $overwrite);
    }

    /** @param array<string, mixed>|\stdClass|null $settings */
    private function manifest(array|\stdClass|null $settings = null): void
    {
        $data = [
            'name'     => 'mini',
            'receipt'  => 'demo-mini-settings-v1',
            'contents' => [['id' => 'about', 'kind' => 'page', 'status' => 'published', 'daysAgo' => 1]],
            'header'   => [['id' => 'about', 'type' => 'page', 'content' => 'about', 'labels' => ['en' => 'About']]],
        ];

        if ($this->shareFixture) {
            $data['gallery'] = [['id' => 'share', 'key' => 'og-default']];
        }

        if (null !== $settings) {
            $data['settings'] = $settings;
        }
        file_put_contents($this->directory . '/mini/set.json', json_encode($data, \JSON_THROW_ON_ERROR));
    }
}
