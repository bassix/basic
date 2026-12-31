<?php

declare(strict_types=1);

namespace App\Core\Contact\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProviderInterface;
use App\Core\Contact\Application\ReadContactReplies;
use App\Core\Contact\Application\UnknownContactRequest;
use App\Core\Contact\Presentation\Api\Resource\ContactReplyPage;
use App\Core\Contact\Presentation\Api\Resource\ContactReplyResult;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use Symfony\Component\HttpFoundation\Request;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/** @implements ProviderInterface<ContactReplyPage> */
final readonly class ContactReplyProvider implements ProviderInterface
{
    public function __construct(private ReadContactReplies $read)
    {
    }
    public function provide(Operation $operation, array $uriVariables = [], array $context = []): ContactReplyPage
    {
        $request = $context['request'] ?? null;
        $query = $request instanceof Request ? $request->query->all() : [];
        $number = static function (string $key, int $default) use ($query): int {
            $value = $query[$key] ?? (string) $default;

            if (!\is_string($value) || 1 !== preg_match('/^-?\d{1,6}$/', $value)) {
                throw new Rejected(Rejection::Validation, violations: [['field' => $key, 'code' => 'invalid']]);
            }

            return (int) $value;
        };

        try {
            $result = $this->read->page((string) ($uriVariables['id'] ?? ''), $number('page', 1), $number('limit', 20));

            return new ContactReplyPage(array_map(ContactReplyResult::of(...), $result['items']), $result['total'], $result['page'], $result['pages']);
        } catch (UnknownContactRequest) {
            throw new NotFoundHttpException();
        }
    }
}
