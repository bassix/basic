<?php

// Seeds one released public preview for the live nginx check (nginx-php-recreate.test.sh): a tiny WebP below
// var/media/public and a ready, released media_asset row. Test fixture only; prints the public path, which carries the
// public name of the row (#2596). The address stored in `variants` is the identity of the previews and has no name.
// Usage: php seed-public-preview.php <sqlite file> <storage dir>
declare(strict_types=1);

[, $db, $storage] = $argv;
$id = '11111111-1111-4111-8111-111111111111';
$hash = hash('sha256', 'seeded-original');
$directory = $storage . '/public/' . $id . '/v1-' . $hash;
mkdir($directory, 0o755, true);
$image = imagecreatetruecolor(8, 8);
imagewebp($image, $directory . '/8.webp');
$bytes = (int) filesize($directory . '/8.webp');
$variant = ['name' => 'w8', 'mime' => 'image/webp', 'width' => 8, 'height' => 8, 'bytes' => $bytes, 'url' => '/media/' . $id . '/v1-' . $hash . '/8.webp'];
$released = [['name' => 'w8', 'mime' => 'image/webp', 'width' => 8, 'height' => 8, 'bytes' => $bytes, 'checksum' => hash_file('sha256', $directory . '/8.webp')]];
$pdo = new PDO('sqlite:' . $db);
$pdo->prepare('INSERT INTO media_asset (id, kind, alt, title, caption, status, width, height, variants, version, hash, search_text, name_sort, released_profile, released_variants, release_revision, public_name) VALUES (?, ?, ?, ?, ?, ?, 8, 8, ?, 1, ?, ?, ?, ?, ?, 1, ?)')
    ->execute([$id, 'image', '{}', '{}', '{}', 'ready', json_encode([$variant]), $hash, '', '', 'v1-' . $hash, json_encode($released), 'seeded-preview']);
echo '/media/' . $id . '/v1-' . $hash . "/seeded-preview-8.webp\n";
