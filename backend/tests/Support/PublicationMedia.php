<?php

declare(strict_types=1);

namespace App\Tests\Support;

use App\Core\Media\Domain\MediaAsset;
use Doctrine\ORM\EntityManagerInterface;
use Symfony\Component\Filesystem\Filesystem;
use Symfony\Component\Uid\Uuid;

/** Real verified files for atomic publication tests; each fixture owns and removes its storage directories. */
trait PublicationMedia
{
    /** @var list<string> */
    private array $mediaDirectories = [];

    /** @param array<string, string> $alt */
    private function readyImage(array $alt = ['en' => 'Mountain'], ?string $origin = null): MediaAsset
    {
        $id = Uuid::v7()->toRfc4122();
        $storage = self::getContainer()->getParameter('app.media_dir');
        $original = $storage . '/private/' . $id . '/original';
        $this->mediaDirectories[] = dirname($original);
        new Filesystem()->mkdir(dirname($original));
        $image = imagecreatetruecolor(8, 8);
        self::assertNotFalse($image);
        imagepng($image, $original);
        $hash = hash_file('sha256', $original);
        self::assertIsString($hash);
        $directory = $storage . '/public/' . $id;
        $this->mediaDirectories[] = $directory;
        new Filesystem()->mkdir($directory . '/v1-' . $hash);
        $file = $directory . '/v1-' . $hash . '/8.webp';
        imagewebp($image, $file);
        $asset = new MediaAsset($id, $hash, origin: $origin);
        $asset->alt = $alt;
        $asset->addVariant(8, 8, (int) filesize($file));
        $asset->markReady();
        $em = self::getContainer()->get(EntityManagerInterface::class);
        $em->persist($asset);
        $em->flush();

        return $asset;
    }

    private function cleanPublicationMedia(): void
    {
        new Filesystem()->remove($this->mediaDirectories);
    }
}
