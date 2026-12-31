<?php

declare(strict_types=1);

namespace App\Core\Media\Presentation\Api;

use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;

final class MediaInput
{
    /** @return array<string, mixed> */
    public static function body(Request $request, bool $patch = false): array
    {
        if (($patch ? 'application/merge-patch+json' : 'application/json') !== strtolower(trim(explode(';', $request->headers->get('Content-Type', ''))[0]))) {
            throw new HttpException(415);
        }

        if (strlen($request->getContent()) > 32000) {
            throw new HttpException(413);
        }

        try {
            $body = json_decode($request->getContent(), false, 5, JSON_THROW_ON_ERROR);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        return $body instanceof \stdClass ? get_object_vars($body) : throw new BadRequestHttpException();
    }

    public static function number(Request $request, string $key, string $default = ''): int
    {
        $raw = $request->query->getString($key, $default);

        if (1 !== preg_match('/^[1-9][0-9]{0,8}$/D', $raw)) {
            throw new BadRequestHttpException();
        }

        return (int) $raw;
    }
}
