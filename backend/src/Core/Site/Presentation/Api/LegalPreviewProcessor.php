<?php

declare(strict_types=1);

namespace App\Core\Site\Presentation\Api;

use ApiPlatform\Metadata\Operation;
use ApiPlatform\State\ProcessorInterface;
use App\Core\Shared\Application\Rejected;
use App\Core\Shared\Application\Rejection;
use App\Core\Site\Application\AdministerOperator;
use App\Core\Site\Application\GetLegalPage;
use App\Core\Site\Application\GetPublicOperator;
use App\Core\Site\Presentation\Api\Resource\LegalPreview;
use Symfony\Component\HttpKernel\Exception\NotFoundHttpException;

/**
 * `POST /api/admin/legal/preview` (R-32-21): checks the draft like a save without the required fields, then renders
 * it through the public mapper and the legal notice template. Nothing is stored.
 *
 * @implements ProcessorInterface<mixed, LegalPreview>
 */
final readonly class LegalPreviewProcessor implements ProcessorInterface
{
    private const string SLUG = 'legal-notice';

    public function __construct(private AdministerOperator $operator, private GetPublicOperator $public, private GetLegalPage $legal)
    {
    }

    public function process(mixed $data, Operation $operation, array $uriVariables = [], array $context = []): LegalPreview
    {
        $body = OperatorAdminState::body($context);

        if ([] !== array_diff(array_keys($body), ['locale', 'operator']) || !\is_string($body['locale'] ?? null) || !\is_array($body['operator'] ?? null)) {
            throw new Rejected(Rejection::InvalidRequest);
        }
        $draft = $this->operator->draft($body['operator']);
        $operator = ($this->public)($draft) ?? throw new NotFoundHttpException();
        $notice = ($this->legal)($body['locale'], self::SLUG, $draft) ?? throw new NotFoundHttpException();

        return new LegalPreview([...$operator, 'contacts' => new \ArrayObject($operator['contacts'])], $notice);
    }
}
