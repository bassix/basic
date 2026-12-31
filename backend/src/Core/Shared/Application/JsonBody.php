<?php

declare(strict_types=1);

namespace App\Core\Shared\Application;

use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\BadRequestHttpException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Symfony\Component\HttpKernel\Exception\UnsupportedMediaTypeHttpException;

final class JsonBody
{
    public const int MAX_BYTES = 4096;

    /**
     * Only the outer object becomes a field map. Nested objects, even {} and {"0":"billing"}, stay objects.
     * Pass members when unknown fields mean invalid_request. Some routes validate later or give field errors.
     *
     * @param list<string>|null $members
     *
     * @return array<array-key, mixed>
     */
    public static function object(mixed $request, int $maxBytes = self::MAX_BYTES, ?array $members = null, bool $requireJson = false, bool $strictNames = false): array
    {
        if (!$request instanceof Request) {
            throw new BadRequestHttpException();
        }

        if ($requireJson && 1 !== preg_match('~^application/json\s*(?:;|$)~i', trim((string) $request->headers->get('Content-Type')))) {
            throw new UnsupportedMediaTypeHttpException();
        }
        $value = self::objectOrList($request, $maxBytes, $strictNames);

        if (!$value instanceof \stdClass) {
            throw new BadRequestHttpException();
        }
        $fields = (array) $value;

        if (null !== $members && [] !== array_diff(array_keys($fields), $members)) {
            throw new Rejected(Rejection::InvalidRequest);
        }

        return $fields;
    }

    /**
     * Login also passes a top level list to its existing credential checks.
     *
     * @return array<array-key, mixed>|\stdClass
     */
    public static function objectOrList(Request $request, int $maxBytes, bool $strictNames = false): array|\stdClass
    {
        $raw = $request->getContent();

        if (\strlen($raw) > $maxBytes) {
            throw new HttpException(Response::HTTP_REQUEST_ENTITY_TOO_LARGE);
        }

        try {
            $value = self::decode($raw, $strictNames);
        } catch (\JsonException) {
            throw new BadRequestHttpException();
        }

        return $value instanceof \stdClass || \is_array($value) ? $value : throw new BadRequestHttpException();
    }

    private static function decode(string $raw, bool $strictNames): mixed
    {
        try {
            // JSON_THROW_ON_ERROR also rejects invalid UTF-8.
            return json_decode($raw, false, 4, \JSON_THROW_ON_ERROR);
        } catch (\JsonException $error) {
            if ($strictNames || \JSON_ERROR_INVALID_PROPERTY_NAME !== $error->getCode()) {
                throw $error;
            }

            // PHP cannot put a leading NUL in a property name. The former array readers treated such
            // keys as unknown fields. Prefix only those keys, never values, and keep decoding as objects.
            $raw = preg_replace('~"\\\\u0000(?=(?:[^"\\\\]++|\\\\.)*+"\s*:)~', '"_\\u0000', $raw) ?? $raw;

            return json_decode($raw, false, 4, \JSON_THROW_ON_ERROR);
        }
    }
}
